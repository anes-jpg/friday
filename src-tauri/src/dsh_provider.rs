//! FRIDAY-owned provider composition for the pinned DeepSeek Harness runtime.
//!
//! Runtime 0.2.2rc2 bundles `dsh-llm-pi-ai`, but not its newer `/provider`
//! subpath. Its dormant provider dictionary is therefore configured by one
//! invocation-specific patch in FRIDAY's own SDK home. This never edits a user
//! profile or relabels a gateway as the built-in `deepseek-official` adapter.
//! Credentials are read natively and passed only through the child environment.

#[path = "dsh_runtime_config.rs"]
mod runtime_config;
pub use runtime_config::{canonical_runtime_config, validate_canonical_runtime_config, DshRuntimeConfig};

use crate::settings::ProviderProfile;
use crate::provider_headers::{self, HeaderValues};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::net::IpAddr;
use std::path::{Path, PathBuf};
use tokio::process::Command;

pub const UPSTREAM_PROFILE: &str = "sdk";
pub const PROVIDER_ROUTE: &str = "friday-workspace-v1";
// Version 1 used workspace-write; version 2 missed the actual Office row.
// Version 3 had no reviewed host bridge. Old compositions cannot gain new tools
// by resuming their saved runtime state. Preserve history, require a new binding:
// the pinned runtime cannot override restored permissions before publication,
// even when given the newer permissionMode.
pub const COMPOSITION_VERSION: u32 = 9;
pub const READ_ONLY_PRESET: &str = "friday-read-only";
pub const WORKING_CONTEXT_TOKENS: usize = 32_768;
pub const WORKING_OUTPUT_TOKENS: usize = 4_096;
pub const COMPACTION_HEADROOM_TOKENS: usize = 8_192;
pub const WORK_CONTEXT_BYTE_LIMIT: usize = 16_384;
const UNREVIEWED_EXECUTOR_ROWS: &[&str] = &[
    "tool-plugin-manager",
    "plugin-manager",
    "tool-cordis",
    "cordis-host-runner",
    "tool-document",
    "tool-office",
    "tool-workflow",
    "tool-registry-ptc",
    "tool-executor-ptc",
    "tool-bash",
    "tool-pwsh",
    "tool-jobs",
    "mcp-manager",
    "tool-schedule",
    "schedule",
    "tool-subagent",
    "tool-subagent-fork",
    "tool-subagent-control",
    "tool-agent-team",
    // Goal service and driver remain enabled. Their raw mutation entry points
    // are replaced by the owner-first FRIDAY trusted-host goal tools.
    "tool-goal",
    "command-goal",
];
const CREDENTIAL_ENV: &str = "FRIDAY_DSH_PROVIDER_API_KEY";
const HEADER_ENV: &str = "FRIDAY_DSH_PROVIDER_HEADERS";
// The pinned adapter emits this synchronous waterfall for every inference call,
// including compaction. Header secrets must never become provider config: its
// editable config can be persisted by Cordis. Capture them in a plugin closure.
const HEADER_PLUGIN: &str = r#"export const name = 'friday-private-gateway-headers';
export function apply(ctx, config) {
  const raw = process.env.FRIDAY_DSH_PROVIDER_HEADERS;
  delete process.env.FRIDAY_DSH_PROVIDER_HEADERS;
  const invalid = () => new Error('FRIDAY gateway headers are unavailable or malformed. Update provider credentials.');
  let values;
  try { values = JSON.parse(raw ?? 'null'); } catch { throw invalid(); }
  if (!values || Array.isArray(values) || typeof values !== 'object'
    || !Array.isArray(config.headerNames) || config.headerNames.length === 0
    || Object.keys(values).length !== config.headerNames.length) throw invalid();
  const prepared = new Headers();
  try {
    for (const name of config.headerNames) {
      const value = values[name];
      if (typeof value !== 'string' || value.trim().length === 0
        || value.length > 8192 || /[\x00-\x1f\x7f]/.test(value)) throw invalid();
      prepared.set(name, value);
    }
  } catch { throw invalid(); }
  values = undefined;
  const entries = [...prepared.entries()];
  ctx.on('llm-pi-ai/request-headers', (request, headers, next) => {
    if (request.provider !== config.provider) return next();
    if (request.model !== config.model || request.baseURL !== config.baseURL) {
      throw new Error('FRIDAY refused gateway headers for a changed provider route. Start a session with the saved provider.');
    }
    for (const [name, value] of entries) headers.set(name, value);
    return next();
  });
}
"#;
const LOCAL_KEYLESS_PLACEHOLDER: &str = "friday-loopback-no-key";
const MAX_ENDPOINT_BYTES: usize = 8_192;
const MAX_MODEL_BYTES: usize = 1_024;

/// Routing identity only: no key, provider display name, or credential-derived
/// fingerprint is persisted. Compare the complete identity before resuming a
/// session. A fingerprint is useful for storage, but is not an authorization.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DshProviderIdentity {
    pub composition_version: u32,
    pub profile_id: String,
    pub provider: String,
    pub model: String,
    pub api_mode: String,
    /// Canonical, complete inference URL, including the selected API suffix.
    pub endpoint: String,
    /// Names only. Omission preserves existing session identities/fingerprints;
    /// values may rotate without persisting a credential-derived identifier.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub request_header_names: Vec<String>,
    /// Missing means the exact v9 working limits; custom limits are immutable.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub runtime_config: Option<DshRuntimeConfig>,
}

impl DshProviderIdentity {
    /// Stable SHA-256 of the versioned, secret-free identity, not of a key.
    pub fn fingerprint(&self) -> Result<String, String> {
        self.validate()?;
        let bytes = serde_json::to_vec(self)
            .map_err(|_| "Cannot encode the Harness provider identity".to_string())?;
        sha256(&bytes)
    }

    /// Validate an identity restored from persistence before comparing it.
    pub fn validate(&self) -> Result<(), String> {
        if self.composition_version != COMPOSITION_VERSION || self.provider != PROVIDER_ROUTE {
            return Err("This Harness session uses an unsupported provider composition".into());
        }
        validate_canonical_runtime_config(self.runtime_config.as_ref())?;
        validate_profile_id(&self.profile_id)?;
        validate_model(&self.model)?;
        api_protocol(&self.api_mode)?;
        provider_headers::validate_names(&self.request_header_names)?;
        if !self.request_header_names.windows(2).all(|pair| pair[0] < pair[1]) {
            return Err("The saved Harness gateway header names are not canonical".into());
        }
        let endpoint = validated_endpoint(&self.endpoint)?;
        if endpoint.as_str() != self.endpoint
            || !endpoint.path().ends_with(api_suffix(&self.api_mode)?)
        {
            return Err(
                "The saved Harness provider endpoint is incompatible with its API mode".into(),
            );
        }
        Ok(())
    }

    pub fn matches_profile(&self, profile: &ProviderProfile) -> Result<bool, String> {
        self.validate()?;
        Ok(*self == identity_for_config(profile, self.runtime_config.as_ref())?)
    }
}

/// Deliberately neither Debug nor Serialize: this object must never cross IPC,
/// become a diagnostic, or be written to a manifest. The only consumer of its
/// credential is `configure_command`, immediately before native child spawn.
pub struct DshProviderBinding {
    pub identity: DshProviderIdentity,
    pub patch_path: PathBuf,
    credential: ChildCredential,
    header_values: ChildHeaderValues,
    #[cfg(test)]
    test_plugin_url: Option<String>,
}

struct ChildCredential(String);
struct ChildHeaderValues(String);

impl DshProviderBinding {
    /// `owned_home` must be the app-owned persistent Harness home selected by
    /// native lifecycle code, never a renderer-selected profile directory.
    pub fn prepare(profile: &ProviderProfile, owned_home: &Path) -> Result<Self, String> {
        Self::prepare_with_config(profile, owned_home, None)
    }

    pub fn prepare_with_config(
        profile: &ProviderProfile,
        owned_home: &Path,
        runtime_config: Option<&DshRuntimeConfig>,
    ) -> Result<Self, String> {
        let identity = identity_for_config(profile, runtime_config)?;
        let key = crate::settings::read_key(&profile.id)
            .map_err(|_| "FRIDAY could not read this provider's native credential. Unlock or repair the Windows credential store and try again.".to_string())?;
        let headers = if identity.request_header_names.is_empty() {
            HeaderValues::new()
        } else {
            provider_headers::read_values(&profile.id)?
        };
        Self::with_credentials(identity, owned_home, key, headers)
    }

    /// Offline bridge tests must never inspect the user's credential store.
    #[cfg(test)]
    pub(crate) fn prepare_keyless_for_test(
        profile: &ProviderProfile,
        owned_home: &Path,
    ) -> Result<Self, String> {
        Self::with_key(identity_for(profile)?, owned_home, None)
    }

    #[cfg(test)]
    fn with_key(
        identity: DshProviderIdentity,
        owned_home: &Path,
        key: Option<String>,
    ) -> Result<Self, String> {
        Self::with_credentials(identity, owned_home, key, HeaderValues::new())
    }

    fn with_credentials(
        identity: DshProviderIdentity,
        owned_home: &Path,
        key: Option<String>,
        headers: HeaderValues,
    ) -> Result<Self, String> {
        identity.validate()?;
        let headers = provider_headers::select_values(&identity.request_header_names, &headers)?;
        provider_headers::validate_values(&headers)?;
        let header_values = ChildHeaderValues(serde_json::to_string(&headers)
            .map_err(|_| "Cannot prepare private gateway headers".to_string())?);
        let credential = child_credential(&identity, key)?;
        let patch = composition_patch(&identity)?;
        let patch_path = write_owned_provider_patch(owned_home, &identity, &patch)?;
        Ok(Self {
            identity,
            patch_path,
            credential,
            header_values,
            #[cfg(test)]
            test_plugin_url: None,
        })
    }

    /// Native-only launch setup. Do not log this Command: its private child
    /// environment contains the provider key. No process-global env is changed.
    pub fn configure_command(&self, command: &mut Command) {
        command
            .arg("--patch")
            .arg(&self.patch_path)
            .env(CREDENTIAL_ENV, &self.credential.0)
            // Explicitly replace any inherited value, including key-only routes.
            .env(HEADER_ENV, &self.header_values.0);
    }

    /// Isolated opt-in fixtures may inject a local fault plugin without changing
    /// the exact embedded production host module or shipping a runtime backdoor.
    #[cfg(test)]
    pub(crate) fn enable_test_plugin(&mut self, module_url: &str) -> Result<(), String> {
        let url = reqwest::Url::parse(module_url).map_err(|_| "Invalid fixture plugin URL")?;
        if url.scheme() != "file" || url.query().is_some() || url.fragment().is_some() {
            return Err("Fixture plugins require an exact local module URL".into());
        }
        self.test_plugin_url = Some(module_url.to_owned());
        Ok(())
    }

    /// The host module is embedded FRIDAY code, resolved from its owned profile.
    /// Connection credentials stay in the child environment, never this patch.
    pub(crate) fn enable_host_tools(&mut self, owned_home: &Path, module_url: &str) -> Result<(), String> {
        let url = reqwest::Url::parse(module_url).map_err(|_| "Invalid owned Harness module URL")?;
        if url.scheme() != "file" { return Err("Harness host tools require an owned local module".into()); }
        let mut patch: Vec<serde_json::Value> = serde_json::from_slice(&composition_patch(&self.identity)?)
            .map_err(|_| "Cannot extend the owned Harness composition")?;
        let config = self.identity.runtime_config.as_ref()
            .map(|policy| json!({"runtimeConfig":policy})).unwrap_or_else(|| json!({}));
        patch.push(json!({"insert":[{"id":"friday-reviewed-host","name":module_url,"config":config}]}));
        #[cfg(test)]
        if let Some(test_plugin_url) = &self.test_plugin_url {
            patch.push(json!({"insert":[{"id":"friday-team-flush-fault-fixture","name":test_plugin_url,"config":{}}]}));
        }
        let bytes = serde_json::to_vec_pretty(&patch).map_err(|_| "Cannot encode the reviewed Harness composition")?;
        self.patch_path = write_owned_provider_patch(owned_home, &self.identity, &bytes)?;
        Ok(())
    }
}

/// Resolve routing without reading a key. Use this for session ownership checks
/// before every prompt/resume; cached `has_key`, fallback, and light-model fields
/// never alter the exact profile/model the session was created with.
pub fn identity_for(profile: &ProviderProfile) -> Result<DshProviderIdentity, String> {
    identity_for_config(profile, None)
}

pub fn identity_for_config(
    profile: &ProviderProfile,
    runtime_config: Option<&DshRuntimeConfig>,
) -> Result<DshProviderIdentity, String> {
    let runtime_config = canonical_runtime_config(runtime_config)?;
    validate_profile_id(&profile.id)?;
    validate_model(&profile.model)?;
    api_protocol(&profile.api_mode)?;
    validated_endpoint(&profile.base_url)?;
    let endpoint = validated_endpoint(&crate::settings::profile_url(profile))?;
    provider_headers::validate_names(&profile.request_headers)?;
    let mut request_header_names = profile.request_headers.clone();
    request_header_names.sort();
    let identity = DshProviderIdentity {
        composition_version: COMPOSITION_VERSION,
        profile_id: profile.id.clone(),
        provider: PROVIDER_ROUTE.to_string(),
        model: profile.model.clone(),
        api_mode: profile.api_mode.clone(),
        endpoint: endpoint.to_string(),
        request_header_names,
        runtime_config,
    };
    identity.validate()?;
    Ok(identity)
}

fn validate_profile_id(id: &str) -> Result<(), String> {
    if id.is_empty()
        || id.len() > 128
        || !id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.'))
    {
        return Err("Choose a saved FRIDAY provider profile with a valid identifier".into());
    }
    Ok(())
}

fn validate_model(model: &str) -> Result<(), String> {
    if model.is_empty()
        || model.len() > MAX_MODEL_BYTES
        || model.trim() != model
        || model.chars().any(char::is_control)
    {
        return Err(
            "Choose an exact provider model without surrounding whitespace or control characters"
                .into(),
        );
    }
    Ok(())
}

fn api_protocol(mode: &str) -> Result<&'static str, String> {
    match mode {
        "chat" => Ok("openai-completions"),
        "responses" => Ok("openai-responses"),
        _ => Err("This provider must use Chat Completions or Responses in FRIDAY Settings".into()),
    }
}

fn api_suffix(mode: &str) -> Result<&'static str, String> {
    match mode {
        "chat" => Ok("/chat/completions"),
        "responses" => Ok("/responses"),
        _ => Err("This provider must use Chat Completions or Responses in FRIDAY Settings".into()),
    }
}

fn validated_endpoint(value: &str) -> Result<reqwest::Url, String> {
    if value.is_empty()
        || value.len() > MAX_ENDPOINT_BYTES
        || value.trim() != value
        || value.chars().any(char::is_control)
    {
        return Err(
            "Enter a provider endpoint without surrounding whitespace or control characters".into(),
        );
    }
    // Parsing errors may contain the original text. Never forward them: the
    // rejected input might be an accidentally pasted credential.
    let url = reqwest::Url::parse(value)
        .map_err(|_| "Enter a complete HTTP or HTTPS provider endpoint".to_string())?;
    if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none() {
        return Err("The Harness provider endpoint must use HTTP or HTTPS and name a host".into());
    }
    if !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err("Provider credentials cannot appear in endpoint user information, query strings, or fragments. Store the API key in FRIDAY Settings.".into());
    }
    Ok(url)
}

fn is_loopback(url: &reqwest::Url) -> bool {
    let Some(host) = url.host_str() else {
        return false;
    };
    let host = host.trim_matches(['[', ']']).to_ascii_lowercase();
    host == "localhost"
        || host.ends_with(".localhost")
        || host
            .parse::<IpAddr>()
            .map(|ip| ip.is_loopback())
            .unwrap_or(false)
}

fn child_credential(
    identity: &DshProviderIdentity,
    key: Option<String>,
) -> Result<ChildCredential, String> {
    if let Some(key) = key {
        if key.is_empty() || key.trim() != key || key.chars().any(char::is_control) {
            return Err("This provider's saved API key is empty or malformed. Update it in FRIDAY Settings.".into());
        }
        return Ok(ChildCredential(key));
    }
    if is_loopback(&validated_endpoint(&identity.endpoint)?) {
        // The pinned pi-ai transport refuses absent keys even for local servers.
        // This explicit nonsecret placeholder was verified with both protocols.
        // It is not a fabricated remote credential, nor an ambient account key.
        return Ok(ChildCredential(LOCAL_KEYLESS_PLACEHOLDER.to_string()));
    }
    Err("This remote provider has no saved API key. Add its key in FRIDAY Settings; only loopback endpoints can currently run without a key.".into())
}

fn composition_patch(identity: &DshProviderIdentity) -> Result<Vec<u8>, String> {
    identity.validate()?;
    let config = identity.runtime_config.clone().unwrap_or_default();
    let limits = config.resolve()?;
    let base = identity
        .endpoint
        .strip_suffix(api_suffix(&identity.api_mode)?)
        .ok_or("Cannot derive the Harness provider API base")?;
    // JSON is valid YAML and keeps profile/model strings inert. The upstream
    // adapter's unknown-model capacity defaults (1M/128K) are unsuitable for a
    // generic gateway. These are explicit FRIDAY working budgets, not a claim
    // about the provider's physical model limits. Profiles currently declare no
    // vision/reasoning capabilities, so neither is invented here.
    let mut patch = vec![
        json!({
            "id": "llm-pi-ai",
            "config": { "providers": { PROVIDER_ROUTE: {
                "displayName": "FRIDAY provider",
                "apiKeyEnv": CREDENTIAL_ENV,
                "api": api_protocol(&identity.api_mode)?,
                "baseURL": base,
                "models": [{
                    "id": identity.model,
                    "contextWindow": limits.context_window_tokens,
                    "maxTokens": limits.max_output_tokens,
                    "reasoningEfforts": false
                }],
                "defaultInput": ["text"],
                "retryPolicy": { "mode": "normal", "maxRetries": 0 }
            }}}
        }),
        // Pinned 0.2.2rc2 compaction-basic otherwise reserves 65,536 tokens of
        // headroom and summary output, which cannot fit our declared window.
        // Its automatic measurement precedes admission of fresh inbox/context
        // text, so keep room for both and independently cap summary output.
        // The upstream transaction preserves the log, balanced tool pairs and
        // the system head; only the model-visible surface is summarized.
        json!({"id":"compaction-basic","config":{
            "auto":true,
            "thresholdRatio":config.compaction_threshold_percent as f64 / 100.0,
            "headroomTokens":runtime_config::HEADROOM_TOKENS,
            "retainRatio":config.retain_recent_percent as f64 / 100.0,
            "maxTokens":limits.summary_output_tokens,
            "compactionRetries":1,
            "maxOverflowRetries":1
        }}),
        // Disable frozen-profile executors and known alternate row ids. Merely
        // opting into SDK approval requests does not review in-workspace writes.
        // Office uses a private output store outside the filesystem service;
        // its actual row must be closed even with read-only fs-sandbox enabled.
        // Keep one closed preset and no unreviewed shell, plugin, MCP, Office,
        // schedule or child-agent execution surface until FRIDAY's adapter exists.
        json!({"id":"sandbox-policy","config":{"mode":"read-only"}}),
        json!({"id":"approval","config":{"policy":"never"}}),
        json!({"id":"permission","config":{
            "presets":{READ_ONLY_PRESET:{"sandbox":"read-only","approval":"never"}},
            "defaultPreset":READ_ONLY_PRESET
        }}),
    ];
    patch.extend(
        UNREVIEWED_EXECUTOR_ROWS
            .iter()
            .map(|id| json!({"id":id,"disabled":true})),
    );
    serde_json::to_vec_pretty(&patch)
        .map_err(|_| "Cannot encode the Harness provider composition".into())
}

fn owned_invocation(owned_home: &Path) -> Result<PathBuf, String> {
    if !owned_home.is_absolute() || !owned_home.is_dir() || is_reparse_or_symlink(owned_home)? {
        return Err("The Harness provider needs an existing app-owned home directory".into());
    }
    let home = owned_home
        .canonicalize()
        .map_err(|_| "Cannot resolve the app-owned Harness home".to_string())?;
    let compositions = home.join("friday-provider-compositions");
    ensure_owned_directory(&compositions)?;
    let version = compositions.join(format!("v{COMPOSITION_VERSION}"));
    ensure_owned_directory(&version)?;
    let invocation = version.join(uuid::Uuid::now_v7().to_string());
    fs::create_dir(&invocation)
        .map_err(|_| "Cannot create an isolated Harness provider composition".to_string())?;
    Ok(invocation)
}

fn write_owned_provider_patch(
    owned_home: &Path,
    identity: &DshProviderIdentity,
    bytes: &[u8],
) -> Result<PathBuf, String> {
    let invocation = owned_invocation(owned_home)?;
    let bytes = if identity.request_header_names.is_empty() {
        bytes.to_vec()
    } else {
        let module_path = invocation.join("private-gateway-headers.mjs");
        write_new_file(&module_path, HEADER_PLUGIN.as_bytes())?;
        // Canonical Windows paths may carry an extended-length prefix; Url's
        // file conversion handles the same owned paths used by the host plugin.
        let module_url = reqwest::Url::from_file_path(&module_path)
            .map_err(|_| "Cannot address the owned gateway header module".to_string())?;
        let base = identity.endpoint.strip_suffix(api_suffix(&identity.api_mode)?)
            .ok_or("Cannot derive the Harness provider API base")?;
        let mut patch: Vec<serde_json::Value> = serde_json::from_slice(bytes)
            .map_err(|_| "Cannot extend the private gateway composition".to_string())?;
        patch.push(json!({"insert":[{
            "id":"friday-private-gateway-headers",
            "name":module_url.as_str(),
            "config":{
                "provider":identity.provider,
                "model":identity.model,
                "baseURL":base,
                "headerNames":identity.request_header_names
            }
        }]}));
        serde_json::to_vec_pretty(&patch)
            .map_err(|_| "Cannot encode the private gateway composition".to_string())?
    };
    let path = invocation.join("provider.patch.yml");
    write_new_file(&path, &bytes)?;
    Ok(path)
}

#[cfg(test)]
fn write_owned_patch(owned_home: &Path, bytes: &[u8]) -> Result<PathBuf, String> {
    let path = owned_invocation(owned_home)?.join("provider.patch.yml");
    write_new_file(&path, bytes)?;
    Ok(path)
}

fn write_new_file(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
        .map_err(|_| "Cannot create the owned Harness provider patch".to_string())?;
    file.write_all(bytes)
        .and_then(|_| file.sync_all())
        .map_err(|_| "Cannot save the owned Harness provider patch".to_string())?;
    Ok(())
}

fn ensure_owned_directory(path: &Path) -> Result<(), String> {
    match fs::create_dir(path) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
            if !path.is_dir() || is_reparse_or_symlink(path)? {
                return Err(
                    "The Harness provider composition directory is not an owned folder".into(),
                );
            }
            Ok(())
        }
        Err(_) => Err("Cannot create the owned Harness provider composition directory".into()),
    }
}

fn is_reparse_or_symlink(path: &Path) -> Result<bool, String> {
    let metadata = fs::symlink_metadata(path)
        .map_err(|_| "Cannot inspect the owned Harness provider directory".to_string())?;
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        Ok(metadata.file_type().is_symlink() || metadata.file_attributes() & 0x400 != 0)
    }
    #[cfg(not(windows))]
    {
        Ok(metadata.file_type().is_symlink())
    }
}

fn sha256(bytes: &[u8]) -> Result<String, String> {
    #[cfg(windows)]
    {
        use windows::Win32::Security::Cryptography::{BCryptHash, BCRYPT_SHA256_ALG_HANDLE};
        let mut digest = [0_u8; 32];
        let status = unsafe { BCryptHash(BCRYPT_SHA256_ALG_HANDLE, None, bytes, &mut digest) };
        if status.0 < 0 {
            return Err("Cannot fingerprint the Harness provider identity".into());
        }
        Ok(digest.iter().map(|byte| format!("{byte:02x}")).collect())
    }
    #[cfg(not(windows))]
    {
        let _ = bytes;
        Err("Harness provider fingerprints require the Windows native runtime".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn profile() -> ProviderProfile {
        ProviderProfile {
            id: "test-profile".into(),
            name: "Test provider".into(),
            base_url: "http://127.0.0.1:8000/v1".into(),
            model: "owner/exact-model:Q4".into(),
            light_model: "unused-model".into(),
            api_mode: "chat".into(),
            has_key: true,
            fallback: false,
            request_headers: Vec::new(),
        }
    }

    fn temporary_home() -> PathBuf {
        let path =
            std::env::temp_dir().join(format!("friday-provider-test-{}", uuid::Uuid::now_v7()));
        fs::create_dir(&path).unwrap();
        path
    }

    #[test]
    fn exact_chat_route_has_no_profile_uuid_adapter_or_light_model() {
        let current = profile();
        let identity = identity_for(&current).unwrap();
        assert_eq!(identity.provider, PROVIDER_ROUTE);
        assert_ne!(identity.provider, current.id);
        assert_eq!(identity.model, current.model);
        assert_eq!(
            identity.endpoint,
            "http://127.0.0.1:8000/v1/chat/completions"
        );
        let patch: serde_json::Value =
            serde_json::from_slice(&composition_patch(&identity).unwrap()).unwrap();
        let route = &patch[0]["config"]["providers"][PROVIDER_ROUTE];
        assert_eq!(route["api"], "openai-completions");
        assert_eq!(route["baseURL"], current.base_url);
        assert_eq!(route["models"][0]["id"], current.model);
        assert!(route.get("provider").is_none());
        assert!(patch.to_string().find("unused-model").is_none());
    }

    #[test]
    fn responses_uses_friday_effective_url_and_preserves_gateway_path() {
        let mut current = profile();
        current.api_mode = "responses".into();
        current.base_url = "https://gateway.example/api/paas/v4/chat/completions/".into();
        let identity = identity_for(&current).unwrap();
        assert_eq!(
            identity.endpoint,
            "https://gateway.example/api/paas/v4/responses"
        );
        let patch: serde_json::Value =
            serde_json::from_slice(&composition_patch(&identity).unwrap()).unwrap();
        let route = &patch[0]["config"]["providers"][PROVIDER_ROUTE];
        assert_eq!(route["api"], "openai-responses");
        assert_eq!(route["baseURL"], "https://gateway.example/api/paas/v4");
    }

    #[test]
    fn composition_closes_default_mutation_and_alternate_executor_paths() {
        let identity = identity_for(&profile()).unwrap();
        let patch: Vec<serde_json::Value> =
            serde_json::from_slice(&composition_patch(&identity).unwrap()).unwrap();
        let row = |id: &str| {
            patch
                .iter()
                .find(|value| value["id"].as_str() == Some(id))
                .unwrap()
        };
        assert_eq!(row("sandbox-policy")["config"]["mode"], "read-only");
        assert_eq!(row("approval")["config"]["policy"], "never");
        let permission = &row("permission")["config"];
        assert_eq!(permission["defaultPreset"], READ_ONLY_PRESET);
        let presets = permission["presets"].as_object().unwrap();
        assert_eq!(presets.len(), 1);
        assert_eq!(presets[READ_ONLY_PRESET]["sandbox"], "read-only");
        assert_eq!(presets[READ_ONLY_PRESET]["approval"], "never");
        // Assert the actual frozen-profile ids independently of the list: the
        // older tool-document/tool-registry-ptc aliases do not close these rows.
        assert_eq!(row("tool-office")["disabled"], true);
        assert_eq!(row("tool-executor-ptc")["disabled"], true);
        assert_eq!(UNREVIEWED_EXECUTOR_ROWS.len(), 21);
        assert_eq!(row("tool-goal")["disabled"], true);
        assert_eq!(row("command-goal")["disabled"], true);
        for id in UNREVIEWED_EXECUTOR_ROWS {
            assert_eq!(row(id)["disabled"], true, "Unreviewed executor {id}");
        }
        assert_eq!(patch.len(), 5 + UNREVIEWED_EXECUTOR_ROWS.len());
    }

    #[test]
    fn automatic_compaction_fits_the_declared_working_window() {
        let patch: Vec<serde_json::Value> =
            serde_json::from_slice(&composition_patch(&identity_for(&profile()).unwrap()).unwrap())
                .unwrap();
        let config = &patch.iter().find(|row| row["id"] == "compaction-basic").unwrap()["config"];
        assert_eq!(config["auto"], true);
        assert_eq!(config["headroomTokens"], COMPACTION_HEADROOM_TOKENS);
        assert_eq!(config["maxTokens"], WORKING_OUTPUT_TOKENS);
        assert_eq!(config["thresholdRatio"], 0.8);
        assert_eq!(config["retainRatio"], 0.16);
        assert_eq!(config["compactionRetries"], 1);
        assert_eq!(config["maxOverflowRetries"], 1);
        let message_budget = WORKING_CONTEXT_TOKENS - WORKING_OUTPUT_TOKENS;
        let threshold = ((WORKING_CONTEXT_TOKENS as f64 * 0.8) as usize)
            .min(message_budget - COMPACTION_HEADROOM_TOKENS);
        let retained = (message_budget as f64 * 0.16) as usize;
        assert_eq!(threshold, 20_480);
        assert!(retained < threshold);
        assert!(WORK_CONTEXT_BYTE_LIMIT / 2 <= COMPACTION_HEADROOM_TOKENS);
    }

    #[test]
    fn loopback_can_run_without_a_saved_key_but_remote_cannot() {
        for base in [
            "http://localhost:1234/v1",
            "http://127.0.0.2:8000",
            "http://[::1]:8000/v1",
            "http://model.localhost:8000",
        ] {
            let mut current = profile();
            current.base_url = base.into();
            current.has_key = false;
            let identity = identity_for(&current).unwrap();
            assert_eq!(
                child_credential(&identity, None).unwrap().0,
                LOCAL_KEYLESS_PLACEHOLDER
            );
        }
        for base in [
            "https://gateway.example/v1",
            "http://127.evil.example/v1",
            "http://192.168.1.5:8000/v1",
        ] {
            let mut current = profile();
            current.base_url = base.into();
            let identity = identity_for(&current).unwrap();
            assert!(child_credential(&identity, None).is_err());
        }
    }

    #[test]
    fn credentials_enter_only_native_child_environment() {
        let home = temporary_home();
        let sentinel = "friday-test-native-secret-do-not-persist";
        let identity = identity_for(&profile()).unwrap();
        let binding = DshProviderBinding::with_key(identity, &home, Some(sentinel.into())).unwrap();
        let disk = fs::read_to_string(&binding.patch_path).unwrap();
        assert!(!disk.contains(sentinel));
        assert!(!serde_json::to_string(&binding.identity)
            .unwrap()
            .contains(sentinel));
        assert!(disk.contains(CREDENTIAL_ENV));
        let mut command = Command::new("nonexistent-provider-fixture");
        binding.configure_command(&mut command);
        let environment = command
            .as_std()
            .get_envs()
            .find(|(name, _)| *name == CREDENTIAL_ENV)
            .unwrap();
        assert_eq!(environment.1.unwrap(), sentinel);
        let arguments: Vec<_> = command.as_std().get_args().collect();
        assert_eq!(arguments[0], "--patch");
        assert_eq!(arguments[1], binding.patch_path.as_os_str());
        assert!(!arguments
            .iter()
            .any(|value| value.to_string_lossy().contains(sentinel)));
    }

    #[test]
    fn gateway_headers_remain_private_and_survive_host_composition() {
        let home = temporary_home();
        let mut current = profile();
        current.request_headers = vec!["x-openai-actor-authorization".into()];
        let sentinel = "friday-header-secret-do-not-persist";
        let values = HeaderValues::from([(
            current.request_headers[0].clone(), sentinel.to_string(),
        )]);
        let mut binding = DshProviderBinding::with_credentials(
            identity_for(&current).unwrap(), &home, None, values,
        ).unwrap();
        let first_patch = binding.patch_path.clone();
        binding.enable_host_tools(&home, "file:///C:/friday-fixture/host.mjs").unwrap();
        for patch_path in [first_patch, binding.patch_path.clone()] {
            let bytes = fs::read_to_string(&patch_path).unwrap();
            assert!(!bytes.contains(sentinel));
            let patch: Vec<serde_json::Value> = serde_json::from_str(&bytes).unwrap();
            let row = patch.iter().filter_map(|row| row.get("insert"))
                .flat_map(|rows| rows.as_array().unwrap())
                .find(|row| row["id"] == "friday-private-gateway-headers").unwrap();
            assert_eq!(row["config"]["headerNames"], json!(current.request_headers));
            assert_eq!(row["config"]["provider"], PROVIDER_ROUTE);
            assert_eq!(row["config"]["model"], current.model);
            assert_eq!(row["config"]["baseURL"], current.base_url);
            let module_path = reqwest::Url::parse(row["name"].as_str().unwrap())
                .unwrap().to_file_path().unwrap();
            assert_eq!(fs::read_to_string(&module_path).unwrap(), HEADER_PLUGIN);
            assert!(!HEADER_PLUGIN.contains(sentinel));
        }
        assert!(!serde_json::to_string(&binding.identity).unwrap().contains(sentinel));
        let mut command = Command::new("nonexistent-provider-fixture");
        command.env(HEADER_ENV, "inherited-value-must-be-replaced");
        binding.configure_command(&mut command);
        let value = command.as_std().get_envs()
            .find(|(name, _)| *name == HEADER_ENV).unwrap().1.unwrap();
        let delivered: HeaderValues = serde_json::from_str(value.to_str().unwrap()).unwrap();
        assert_eq!(delivered["x-openai-actor-authorization"], sentinel);
        assert!(!command.as_std().get_args()
            .any(|value| value.to_string_lossy().contains(sentinel)));
        let mut key_only = Command::new("nonexistent-provider-fixture");
        key_only.env(HEADER_ENV, sentinel);
        DshProviderBinding::with_key(identity_for(&profile()).unwrap(), &home, None)
            .unwrap().configure_command(&mut key_only);
        assert_eq!(key_only.as_std().get_envs()
            .find(|(name, _)| *name == HEADER_ENV).unwrap().1.unwrap(), "{}");
    }

    #[test]
    fn missing_gateway_headers_fail_before_writing_a_composition() {
        let home = temporary_home();
        let mut current = profile();
        current.request_headers = vec!["x-required-gateway".into()];
        for values in [HeaderValues::new(), HeaderValues::from([
            ("x-another-route".into(), "secret-for-another-route".into()),
        ])] {
            let result = DshProviderBinding::with_credentials(
                identity_for(&current).unwrap(), &home, None, values,
            );
            assert!(result.is_err());
            assert!(!result.err().unwrap().contains("secret-for-another-route"));
            assert!(!home.join("friday-provider-compositions").exists());
        }
    }

    #[test]
    fn gateway_header_names_are_canonical_owned_and_legacy_compatible() {
        let original = profile();
        let legacy = identity_for(&original).unwrap();
        let serialized = serde_json::to_string(&legacy).unwrap();
        assert!(!serialized.contains("requestHeaderNames"));
        let restored: DshProviderIdentity = serde_json::from_str(&serialized).unwrap();
        assert_eq!(restored, legacy);
        let mut current = original.clone();
        current.request_headers = vec!["x-second".into(), "x-first".into()];
        let identity = identity_for(&current).unwrap();
        assert_eq!(identity.request_header_names, ["x-first", "x-second"]);
        assert!(!identity.matches_profile(&original).unwrap());
        current.request_headers.reverse();
        assert!(identity.matches_profile(&current).unwrap());
        let mut invalid = identity;
        invalid.request_header_names.reverse();
        assert!(invalid.validate().is_err());
        for name in ["authorization", "host", "cookie", "X-Uppercase", "bad name"] {
            current.request_headers = vec![name.into()];
            assert!(identity_for(&current).is_err());
        }
        current.request_headers = vec!["x-duplicate".into(), "x-duplicate".into()];
        assert!(identity_for(&current).is_err());
        #[cfg(windows)]
        assert_eq!(legacy.fingerprint().unwrap(), restored.fingerprint().unwrap());
    }

    #[test]
    fn identity_detects_profile_model_endpoint_and_dialect_changes() {
        let original = profile();
        let identity = identity_for(&original).unwrap();
        assert!(identity.matches_profile(&original).unwrap());
        for change in 0..4 {
            let mut current = original.clone();
            match change {
                0 => current.id = "another-profile".into(),
                1 => current.model = "another-model".into(),
                2 => current.base_url = "http://localhost:9000/v1".into(),
                _ => current.api_mode = "responses".into(),
            }
            assert!(!identity.matches_profile(&current).unwrap());
            #[cfg(windows)]
            assert_ne!(
                identity.fingerprint().unwrap(),
                identity_for(&current).unwrap().fingerprint().unwrap()
            );
        }
        let mut current = original;
        current.light_model = "ignored".into();
        current.has_key = false;
        current.name = "Renamed".into();
        assert!(identity.matches_profile(&current).unwrap());
    }

    #[test]
    fn rejects_credential_bearing_urls_without_echoing_their_values() {
        let sentinel = "do-not-echo-this-secret";
        for endpoint in [
            format!("https://user:{sentinel}@gateway.example/v1"),
            format!("https://gateway.example/v1?key={sentinel}"),
            format!("https://gateway.example/v1#{sentinel}"),
            format!("not-a-url-{sentinel}"),
        ] {
            let mut current = profile();
            current.base_url = endpoint;
            let error = identity_for(&current).unwrap_err();
            assert!(!error.contains(sentinel));
        }
    }

    #[test]
    fn rejects_unsupported_or_malformed_provider_inputs() {
        let mut current = profile();
        current.api_mode = "anthropic".into();
        assert!(identity_for(&current).is_err());
        current = profile();
        current.model = " padded-model ".into();
        assert!(identity_for(&current).is_err());
        current = profile();
        current.base_url = "file:///C:/provider".into();
        assert!(identity_for(&current).is_err());
        current = profile();
        current.base_url.clear();
        assert!(identity_for(&current).is_err());
        current = profile();
        current.id = "../outside".into();
        assert!(identity_for(&current).is_err());
        let identity = identity_for(&profile()).unwrap();
        assert!(child_credential(&identity, Some("invalid\nkey".into())).is_err());
    }

    #[test]
    fn isolated_patches_never_replace_previous_compositions() {
        let home = temporary_home();
        let identity = identity_for(&profile()).unwrap();
        let first = DshProviderBinding::with_key(identity.clone(), &home, None).unwrap();
        let contents = fs::read(&first.patch_path).unwrap();
        let second = DshProviderBinding::with_key(identity, &home, None).unwrap();
        assert_ne!(first.patch_path, second.patch_path);
        assert!(first.patch_path.starts_with(home.canonicalize().unwrap()));
        assert_eq!(fs::read(&first.patch_path).unwrap(), contents);
        assert_eq!(fs::read(&second.patch_path).unwrap(), contents);
        assert!(write_owned_patch(Path::new("relative-home"), b"[]").is_err());
    }

    #[test]
    fn persisted_identity_cannot_change_route_version_or_protocol_suffix() {
        let identity = identity_for(&profile()).unwrap();
        assert_eq!(COMPOSITION_VERSION, 9);
        for old_version in [1, 2, 3, 4, 5, 6, 7, 8] {
            let mut invalid = identity.clone();
            invalid.composition_version = old_version;
            assert!(invalid.validate().is_err());
            assert!(invalid.fingerprint().is_err());
        }
        let mut invalid = identity.clone();
        invalid.composition_version += 1;
        assert!(invalid.validate().is_err());
        invalid = identity.clone();
        invalid.provider = "deepseek-official".into();
        assert!(invalid.validate().is_err());
        invalid = identity;
        invalid.endpoint = "http://localhost:8000/v1/responses".into();
        assert!(invalid.validate().is_err());
    }
    #[test]
    fn runtime_config_preserves_exact_v9_default_identity_bytes_and_fingerprint() {
        let legacy = r#"{"compositionVersion":9,"profileId":"test-profile","provider":"friday-workspace-v1","model":"owner/exact-model:Q4","apiMode":"chat","endpoint":"http://127.0.0.1:8000/v1/chat/completions"}"#;
        let identity = identity_for(&profile()).expect("Default identity");
        assert_eq!(serde_json::to_string(&identity).expect("Serialize default"), legacy);
        assert_eq!(identity.fingerprint().expect("Default SHA256"), "f2bcc33f7ad1313e94e3573e887fe030b699d0bcab55cdd531b5d6d1767d0890");
        let restored: DshProviderIdentity = serde_json::from_str(legacy).expect("Load v9 default");
        assert_eq!(restored, identity);
        let explicit = identity_for_config(&profile(), Some(&DshRuntimeConfig::default())).expect("Normalize explicit defaults");
        assert_eq!(explicit, identity);
        assert_eq!(composition_patch(&explicit).expect("Explicit patch"), composition_patch(&restored).expect("Legacy patch"));
    }

    #[test]
    fn custom_runtime_config_is_bound_to_identity_and_full_composition() {
        let policy = DshRuntimeConfig {
            context_window_tokens: 131_072, max_output_tokens: 8_192,
            compaction_threshold_percent: 75, retain_recent_percent: 20,
            ..DshRuntimeConfig::default()
        };
        let identity = identity_for_config(&profile(), Some(&policy)).expect("Custom identity");
        assert!(identity.matches_profile(&profile()).expect("Compare saved route"));
        assert_ne!(identity.fingerprint().expect("Custom fingerprint"), identity_for(&profile()).expect("Default").fingerprint().expect("Default fingerprint"));
        let patch: Vec<serde_json::Value> = serde_json::from_slice(&composition_patch(&identity).expect("Patch")).expect("JSON");
        let route = &patch[0]["config"]["providers"][PROVIDER_ROUTE]["models"][0];
        assert_eq!(route["contextWindow"], 131_072);
        assert_eq!(route["maxTokens"], 8_192);
        let compact = &patch.iter().find(|row| row["id"] == "compaction-basic").expect("Compaction row")["config"];
        assert_eq!(compact["thresholdRatio"], 0.75);
        assert_eq!(compact["retainRatio"], 0.2);
        assert_eq!(compact["headroomTokens"], 8_192);
        assert_eq!(compact["maxTokens"], 4_096);
        let mut changed = policy.clone(); changed.max_output_tokens = 4_096;
        assert_ne!(identity.fingerprint().expect("First"), identity_for_config(&profile(), Some(&changed)).expect("Changed").fingerprint().expect("Second"));
    }

    #[test]
    fn enabling_host_tools_regenerates_the_exact_custom_policy() {
        let home = temporary_home();
        let policy = DshRuntimeConfig { context_window_tokens: 65_536, ..DshRuntimeConfig::default() };
        let identity = identity_for_config(&profile(), Some(&policy)).expect("Custom identity");
        let mut binding = DshProviderBinding::with_key(identity.clone(), &home, None).expect("Keyless custom binding");
        binding.enable_host_tools(&home, "file:///C:/friday/owned-host.mjs").expect("Enable reviewed host");
        let patch: Vec<serde_json::Value> = serde_json::from_slice(&fs::read(&binding.patch_path).expect("Read regenerated patch")).expect("Parse patch");
        assert_eq!(binding.identity, identity);
        assert_eq!(patch[0]["config"]["providers"][PROVIDER_ROUTE]["models"][0]["contextWindow"], 65_536);
        let row = patch.iter().flat_map(|row| row["insert"].as_array().into_iter().flatten()).find(|row| row["id"] == "friday-reviewed-host").expect("Reviewed host row");
        assert_eq!(row["config"]["runtimeConfig"], serde_json::to_value(policy).expect("Saved policy JSON"));
        let mut noncanonical = identity_for(&profile()).expect("Default");
        noncanonical.runtime_config = Some(DshRuntimeConfig::default());
        assert!(noncanonical.validate().is_err());
    }

}
