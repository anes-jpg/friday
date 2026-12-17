mod commands;
mod oauth;
#[cfg(test)]
pub(crate) mod tests;
mod transport;
use crate::{dsh_host_actions::foreground::ForegroundWork, memory::db::Database};
pub use commands::*;
pub use oauth::*;
use pmcp::shared::streamable_http::{
    StreamableHttpTransport, StreamableHttpTransportConfigBuilder,
};
use pmcp::{ClientBuilder, ClientCapabilities};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    sync::{Arc, Mutex, OnceLock},
    time::Duration,
};
use tokio::sync::{mpsc, oneshot};
use transport::{ChildTransport, HostTransport, HttpCleanup};

const KEY: &str = "mcp_connections_v1";
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Config {
    pub id: String,
    pub name: String,
    pub transport: String,
    #[serde(default)]
    pub url: String,
    #[serde(default)]
    pub program: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub source: String,
    #[serde(default)]
    pub version: String,
}
#[derive(Clone, Serialize, Deserialize)]
struct Stored {
    config: Config,
    credential: Option<String>,
}
#[derive(Default, Serialize, Deserialize)]
struct Saved {
    revision: u64,
    servers: Vec<Stored>,
}
#[derive(Default, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Secrets {
    pub bearer: Option<String>,
    #[serde(default)]
    pub env: BTreeMap<String, String>,
    #[serde(default)]
    pub headers: BTreeMap<String, String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub oauth: Option<oauth::Credential>,
}
#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub state: String,
    pub session_id: Option<String>,
    pub tools: Vec<Value>,
    pub error: Option<String>,
    pub server_version: Option<String>,
    pub protocol_version: Option<String>,
    pub capabilities: Option<Value>,
    pub resources: Vec<Value>,
    pub resource_templates: Vec<Value>,
    pub prompts: Vec<Value>,
    pub discovery_errors: BTreeMap<String, String>,
}
enum Operation {
    Tool {
        name: String,
        args: Value,
    },
    Resource {
        uri: String,
    },
    Prompt {
        name: String,
        args: HashMap<String, String>,
    },
}
#[derive(Clone, Copy)]
enum RequestKind {
    Tool,
    Resource,
    Prompt,
}
impl Operation {
    fn kind(&self) -> RequestKind {
        match self {
            Self::Tool { .. } => RequestKind::Tool,
            Self::Resource { .. } => RequestKind::Resource,
            Self::Prompt { .. } => RequestKind::Prompt,
        }
    }
}
struct RequestFailure {
    message: String,
    disconnect: bool,
    confirmed_terminal: bool,
}
impl RequestFailure {
    fn fatal(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            disconnect: true,
            confirmed_terminal: false,
        }
    }

    fn confirmed(mut self) -> Self {
        self.confirmed_terminal = true;
        self
    }
}
fn interrupted_request(kind: RequestKind) -> &'static str {
    match kind {
        RequestKind::Tool => "MCP call failed or timed out. Outcome may be unknown; no automatic retry. Reconnect to continue.",
        RequestKind::Resource => "MCP resource request failed or timed out. It was not retried; reconnect to continue.",
        RequestKind::Prompt => "MCP prompt request failed or timed out. It was not retried; reconnect to continue.",
    }
}
fn request_failure(kind: RequestKind, error: &pmcp::Error) -> RequestFailure {
    // Only definitive, read-only rejections can leave this session usable.
    // Peer error messages/data can contain secrets or instructions: use local prose.
    if let pmcp::Error::Protocol { code, .. } = error {
        let description = match (kind, code.0) {
            (RequestKind::Resource, -32601) => Some("Resource reads are unavailable on this server. Choose another source, or reconnect to refresh its catalog"),
            (RequestKind::Resource, -32602) => Some("The resource request was rejected. Check its URI or choose another discovered source"),
            (RequestKind::Resource, -32002) => Some("The resource is unavailable. Choose another discovered source, or reconnect to refresh its catalog"),
            (RequestKind::Prompt, -32601) => Some("Prompt requests are unavailable on this server. Choose another source, or reconnect to refresh its catalog"),
            (RequestKind::Prompt, -32602) => Some("The prompt request was rejected. Check its declared arguments or choose another prompt"),
            _ => None,
        };
        if let Some(description) = description {
            return RequestFailure {
                message: format!("{description} (MCP code {}). It was not retried.", code.0),
                disconnect: false,
                confirmed_terminal: false,
            };
        }
    }
    RequestFailure::fatal(interrupted_request(kind))
}
struct Job {
    operation: Operation,
    reply: oneshot::Sender<Result<Value, String>>,
    foreground: Option<ForegroundWork>,
}

#[derive(Default)]
struct ResponseIdentity {
    request_id: Option<pmcp::types::RequestId>,
    error_response: bool,
}

// pmcp::Error::parse is itself a Protocol error. Record a matched wire error
// response separately so local decoding/transport failures cannot prove join.
#[derive(Default)]
struct ResponseEvidence(Mutex<ResponseIdentity>);

impl ResponseEvidence {
    fn reset(&self) -> Result<(), String> {
        *self.0.lock().map_err(|error| error.to_string())? = ResponseIdentity::default();
        Ok(())
    }

    fn confirmed_error(&self) -> bool {
        self.0.lock().is_ok_and(|state| state.error_response)
    }
}

#[pmcp::async_trait]
impl pmcp::shared::AdvancedMiddleware for ResponseEvidence {
    async fn on_request_with_context(
        &self,
        request: &mut pmcp::types::JSONRPCRequest,
        _context: &pmcp::shared::MiddlewareContext,
    ) -> pmcp::Result<()> {
        let mut state = self
            .0
            .lock()
            .map_err(|_| pmcp::Error::Internal("MCP response ownership unavailable".into()))?;
        state.request_id = Some(request.id.clone());
        state.error_response = false;
        Ok(())
    }

    async fn on_response_with_context(
        &self,
        response: &mut pmcp::types::JSONRPCResponse,
        _context: &pmcp::shared::MiddlewareContext,
    ) -> pmcp::Result<()> {
        let mut state = self
            .0
            .lock()
            .map_err(|_| pmcp::Error::Internal("MCP response ownership unavailable".into()))?;
        if state.request_id.as_ref() == Some(&response.id) {
            state.error_response = matches!(
                response.payload,
                pmcp::types::jsonrpc::ResponsePayload::Error(_)
            );
        }
        Ok(())
    }
}

enum RequestWait {
    Completed(Result<Value, RequestFailure>),
    CallerClosed,
    Deadline,
}

async fn wait_request(
    request: impl std::future::Future<Output = Result<Value, RequestFailure>>,
    mut reply: oneshot::Sender<Result<Value, String>>,
    foreground: Option<ForegroundWork>,
    kind: RequestKind,
    caller_limit: Duration,
) -> Result<(), String> {
    tokio::pin!(request);
    let wait = tokio::select! {
        biased;
        result = &mut request => RequestWait::Completed(result),
        _ = reply.closed() => RequestWait::CallerClosed,
        _ = tokio::time::sleep(caller_limit) => RequestWait::Deadline,
    };
    let (result, reply) = match wait {
        RequestWait::Completed(result) => (result, Some(reply)),
        RequestWait::CallerClosed if foreground.is_some() => (request.await, None),
        RequestWait::Deadline if foreground.is_some() => {
            let _ = reply.send(Err("MCP request is still running. Outcome is unconfirmed; the same request remains retained and was not retried.".into()));
            // This is the SAME pinned pmcp future, not another request. A
            // caller deadline bounds only its reply; the worker owns execution.
            (request.await, None)
        }
        RequestWait::CallerClosed => {
            return Err(
                "Call cancelled; reconnect before calling again. Remote outcome may be unknown."
                    .into(),
            );
        }
        RequestWait::Deadline => {
            let message = interrupted_request(kind);
            let _ = reply.send(Err(message.into()));
            return Err(message.into());
        }
    };
    if let Some(work) = foreground {
        match &result {
            Ok(_) => work.finish()?,
            Err(error) if error.confirmed_terminal => work.finish()?,
            Err(_) => work.mark_unconfirmed(
                "MCP transport or decoding ended without an exact terminal response; remote cleanup is unconfirmed",
            ),
        }
    }
    match result {
        Ok(output) => {
            if let Some(reply) = reply {
                let _ = reply.send(Ok(output));
            }
            Ok(())
        }
        Err(error) => {
            if let Some(reply) = reply {
                let _ = reply.send(Err(error.message.clone()));
            }
            if error.disconnect {
                Err(error.message)
            } else {
                Ok(())
            }
        }
    }
}
struct Live {
    status: Status,
    sender: mpsc::Sender<Job>,
    abort: tokio::task::AbortHandle,
}
static LIVE: OnceLock<Mutex<HashMap<String, Live>>> = OnceLock::new();
fn live() -> &'static Mutex<HashMap<String, Live>> {
    LIVE.get_or_init(|| Mutex::new(HashMap::new()))
}
fn load(db: &Database) -> Result<Saved, String> {
    db.get_setting(KEY)
        .map_err(|e| e.to_string())?
        .map(|s| {
            serde_json::from_str(&s).map_err(|e| format!("MCP settings could not be read: {e}"))
        })
        .transpose()
        .map(|s| s.unwrap_or_default())
}
fn credential(id: &str) -> Result<keyring::Entry, String> {
    crate::credential_policy::require_credential_access()?;
    keyring::Entry::new("friday-assistant", &format!("mcp/{id}"))
        .map_err(|_| "Credential Manager unavailable".into())
}
fn read_secrets(id: &Option<String>) -> Result<Secrets, String> {
    match id {
        Some(id) => {
            serde_json::from_str(&credential(id)?.get_password().map_err(|_| {
                "MCP credentials unavailable. Edit this connection to replace them."
            })?)
            .map_err(|_| "MCP credentials are invalid".into())
        }
        None => Ok(Secrets::default()),
    }
}
fn validate(config: &Config) -> Result<(), String> {
    if config.id.is_empty()
        || config.id.len() > 100
        || !config
            .id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-')
        || config.name.trim().is_empty()
        || config.name.len() > 160
        || config.source.len() > 2000
        || config.version.len() > 100
    {
        return Err("Use a short connection name and valid ID".into());
    }
    match config.transport.as_str() {
        "http" => {
            let url = reqwest::Url::parse(&config.url).map_err(|_| "Enter a valid MCP URL")?;
            let local = matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
            if !(url.scheme() == "https" || (local && url.scheme() == "http"))
                || !url.username().is_empty()
                || url.password().is_some()
                || url.query().is_some()
                || url.fragment().is_some()
                || config.url.len() > 2000
            {
                return Err("Use HTTPS (or local HTTP), without URL credentials, query or fragment. Put tokens in the credential field.".into());
            }
        }
        "stdio" => {
            let program = config.program.trim();
            if program.is_empty()
                || program.len() > 2000
                || program.contains(['\n', '\r', '\0'])
                || config.args.len() > 64
                || config
                    .args
                    .iter()
                    .any(|a| a.len() > 4000 || a.contains('\0'))
            {
                return Err("Enter an executable and at most 64 separate arguments".into());
            }
            if program.to_ascii_lowercase().ends_with(".cmd")
                || program.to_ascii_lowercase().ends_with(".bat")
            {
                return Err("Choose the runtime executable (for example node.exe or uv.exe), not a shell wrapper. Pass its script as an argument.".into());
            }
        }
        _ => return Err("Supported transports: http and stdio".into()),
    }
    Ok(())
}
fn validate_secrets(secrets: &Secrets) -> Result<(), String> {
    validate_headers(&secrets.headers)?;
    if secrets
        .bearer
        .as_ref()
        .is_some_and(|s| s.len() > 8000 || s.contains(['\r', '\n', '\0']))
        || secrets.env.len() > 32
        || secrets.env.iter().any(|(k, v)| {
            k.is_empty()
                || k.len() > 100
                || !k.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
                || v.len() > 16000
                || v.contains('\0')
        })
    {
        return Err("Credential fields exceed supported limits".into());
    }
    if serde_json::to_vec(secrets)
        .map_err(|e| e.to_string())?
        .len()
        > 20000
    {
        return Err("Combined MCP credentials exceed 20 KB".into());
    }
    Ok(())
}
fn validate_headers(headers: &BTreeMap<String, String>) -> Result<(), String> {
    if headers.len() > 16 {
        return Err("Use at most sixteen custom MCP headers".into());
    }
    let mut names = HashSet::new();
    for (name, value) in headers {
        let lower = name.to_ascii_lowercase();
        if name.len() > 100
            || value.len() > 8000
            || value.chars().any(char::is_control)
            || reqwest::header::HeaderName::from_bytes(name.as_bytes()).is_err()
            || reqwest::header::HeaderValue::from_str(value).is_err()
            || !names.insert(lower.clone())
            || lower.starts_with("mcp-")
            || matches!(
                lower.as_str(),
                "authorization"
                    | "proxy-authorization"
                    | "host"
                    | "content-length"
                    | "content-type"
                    | "accept"
                    | "connection"
                    | "transfer-encoding"
                    | "te"
                    | "trailer"
                    | "upgrade"
                    | "keep-alive"
                    | "proxy-connection"
                    | "forwarded"
                    | "x-forwarded-host"
                    | "x-forwarded-proto"
                    | "x-forwarded-for"
                    | "origin"
                    | "referer"
            )
        {
            return Err("Custom headers must have unique valid names and bounded values; authorization, MCP protocol, routing and hop-by-hop headers are reserved".into());
        }
    }
    Ok(())
}
fn safe_schema(value: &Value, depth: usize) -> Result<(), String> {
    if depth > 40 {
        return Err("Tool schema is too deeply nested".into());
    }
    match value {
        Value::Object(map) => {
            for (key, v) in map {
                if ["$ref", "$dynamicRef", "$recursiveRef"].contains(&key.as_str())
                    && !v.as_str().is_some_and(|s| s.starts_with('#'))
                {
                    return Err("Remote schema references are not supported".into());
                }
                safe_schema(v, depth + 1)?;
            }
        }
        Value::Array(items) => {
            for v in items {
                safe_schema(v, depth + 1)?;
            }
        }
        _ => {}
    }
    Ok(())
}
fn update(id: &str, session: &str, change: impl FnOnce(&mut Status)) {
    if let Ok(mut all) = live().lock() {
        if let Some(entry) = all.get_mut(id) {
            if entry.status.session_id.as_deref() == Some(session) {
                change(&mut entry.status);
            }
        }
    }
}
pub fn tool_inventory() -> Result<Value, String> {
    let all = live().lock().map_err(|e| e.to_string())?;
    Ok(Value::Array(all.iter().filter(|(_, e)| e.status.state == "connected").map(|(id,e)| json!({"serverId":id,"sessionId":e.status.session_id,"tools":e.status.tools})).collect()))
}
pub fn resource_inventory() -> Result<Value, String> {
    let all = live().lock().map_err(|e| e.to_string())?;
    Ok(Value::Array(all.iter().filter(|(_, e)| e.status.state == "connected").map(|(id,e)| json!({"serverId":id,"sessionId":e.status.session_id,"resources":e.status.resources,"resourceTemplates":e.status.resource_templates})).collect()))
}
pub fn prompt_inventory() -> Result<Value, String> {
    let all = live().lock().map_err(|e| e.to_string())?;
    Ok(Value::Array(all.iter().filter(|(_, e)| e.status.state == "connected").map(|(id,e)| json!({"serverId":id,"sessionId":e.status.session_id,"prompts":e.status.prompts})).collect()))
}
fn connected<'a>(
    all: &'a HashMap<String, Live>,
    id: &str,
    session: &str,
) -> Result<&'a Live, String> {
    let entry = all.get(id).ok_or("Connect this MCP server first")?;
    if entry.status.state != "connected" || entry.status.session_id.as_deref() != Some(session) {
        return Err("MCP session changed. Discover sources and review again.".into());
    }
    Ok(entry)
}
async fn enqueue(sender: mpsc::Sender<Job>, operation: Operation) -> Result<Value, String> {
    let foreground = crate::agent::runs::current()
        .map(|context| crate::dsh_host_actions::foreground::invocation_admission(&context))
        .transpose()?
        .flatten();
    let (reply, receiver) = oneshot::channel();
    // Admission and the exact token transfer precede every await. A rejected
    // queue insertion proves the operation never reached the transport.
    if let Err(error) = sender.try_send(Job {
        operation,
        reply,
        foreground,
    }) {
        if let Some(work) = error.into_inner().foreground {
            work.finish()?;
        }
        return Err("MCP server is busy or disconnected".into());
    }
    receiver.await.map_err(|_| {
        "MCP request interrupted. Outcome may be unknown; it was not retried.".to_string()
    })?
}
fn validate_resource(status: &Status, uri: &str) -> Result<(), String> {
    if uri.is_empty() || uri.len() > 2000 || uri.chars().any(char::is_control) {
        return Err("Enter a bounded resource URI".into());
    }
    let listed = status
        .resources
        .iter()
        .any(|item| item["uri"].as_str() == Some(uri));
    let associated = status.tools.iter().any(|item| {
        [
            item["_meta"]["ui"]["resourceUri"].as_str(),
            item["_meta"]["ui/resourceUri"].as_str(),
            item["_meta"]["openai/outputTemplate"].as_str(),
        ]
        .contains(&Some(uri))
    });
    let templated = status
        .resource_templates
        .iter()
        .filter_map(|item| item["uriTemplate"].as_str())
        .any(|template| {
            pmcp::shared::uri_template::UriTemplate::new(template)
                .ok()
                .is_some_and(|template| template.match_uri(uri).is_some())
        });
    if listed || associated || templated {
        Ok(())
    } else {
        Err("Resource was not discovered in this MCP session".into())
    }
}
pub async fn read_resource(id: &str, session: &str, uri: &str) -> Result<Value, String> {
    let sender = {
        let all = live().lock().map_err(|e| e.to_string())?;
        let entry = connected(&all, id, session)?;
        validate_resource(&entry.status, uri)?;
        entry.sender.clone()
    };
    enqueue(sender, Operation::Resource { uri: uri.into() }).await
}
fn validate_prompt(
    status: &Status,
    name: &str,
    args: &Value,
) -> Result<HashMap<String, String>, String> {
    let prompt = status
        .prompts
        .iter()
        .find(|item| item["name"].as_str() == Some(name))
        .ok_or("Prompt was not discovered in this MCP session")?;
    let supplied = args
        .as_object()
        .ok_or("Prompt arguments must be a string object")?;
    if supplied.len() > 32 || serde_json::to_vec(args).map_err(|e| e.to_string())?.len() > 64_000 {
        return Err("Prompt arguments exceed supported limits".into());
    }
    let declared = prompt["arguments"].as_array().cloned().unwrap_or_default();
    let mut result = HashMap::new();
    for (key, value) in supplied {
        if !declared.iter().any(|arg| arg["name"].as_str() == Some(key)) {
            return Err("Prompt argument was not discovered in this session".into());
        }
        let value = value
            .as_str()
            .ok_or("Prompt argument values must be strings")?;
        if value.len() > 16_000 || value.contains('\0') {
            return Err("Prompt argument exceeds supported limits".into());
        }
        result.insert(key.clone(), value.into());
    }
    if declared.iter().any(|arg| {
        arg["required"].as_bool() == Some(true)
            && !supplied.contains_key(arg["name"].as_str().unwrap_or(""))
    }) {
        return Err("A required prompt argument is missing".into());
    }
    Ok(result)
}
pub async fn get_prompt(id: &str, session: &str, name: &str, args: Value) -> Result<Value, String> {
    let (sender, args) = {
        let all = live().lock().map_err(|e| e.to_string())?;
        let entry = connected(&all, id, session)?;
        (
            entry.sender.clone(),
            validate_prompt(&entry.status, name, &args)?,
        )
    };
    enqueue(
        sender,
        Operation::Prompt {
            name: name.into(),
            args,
        },
    )
    .await
}
pub async fn call(id: &str, session: &str, name: &str, args: Value) -> Result<Value, String> {
    if serde_json::to_vec(&args).map_err(|e| e.to_string())?.len() > 256_000 {
        return Err("MCP arguments exceed 256 KB".into());
    }
    let sender = {
        let all = live().lock().map_err(|e| e.to_string())?;
        let entry = connected(&all, id, session)?;
        let tool = entry
            .status
            .tools
            .iter()
            .find(|t| t["name"].as_str() == Some(name))
            .ok_or("Tool was not discovered in this session")?;
        crate::tools::validate_tool_args(&tool["inputSchema"], &args).map_err(|e| e.to_string())?;
        entry.sender.clone()
    };
    enqueue(
        sender,
        Operation::Tool {
            name: name.into(),
            args,
        },
    )
    .await
}
async fn run(
    config: Config,
    secrets: Secrets,
    session: String,
    mut jobs: mpsc::Receiver<Job>,
) -> Result<(), String> {
    validate_secrets(&secrets)?;
    let token_expires_at = secrets.oauth.as_ref().and_then(|auth| auth.expires_at);
    let (transport, http) = if config.transport == "http" {
        // pmcp's constructor expects native roots and can abort release builds.
        // Check the same store first; never fall back to accepting invalid TLS.
        let mut roots = rustls::RootCertStore::empty();
        for certificate in rustls_native_certs::load_native_certs().certs {
            let _ = roots.add(certificate);
        }
        if roots.is_empty() {
            return Err("Windows TLS certificates are unavailable. Restore certificate-store access before connecting.".into());
        }
        let url = reqwest::Url::parse(&config.url).map_err(|_| "Invalid MCP URL")?;
        let mut builder = StreamableHttpTransportConfigBuilder::new(url).enable_json_response();
        if let Some(token) = secrets.bearer.filter(|s| !s.is_empty()) {
            builder = builder.with_header("Authorization", format!("Bearer {token}"));
        }
        for (name, value) in secrets.headers {
            builder = builder.with_header(name, value);
        }
        let http =
            StreamableHttpTransport::new(builder.build()).with_max_collected_body_bytes(2_000_000);
        (HostTransport::Http(http.clone()), Some(http))
    } else {
        #[cfg(windows)]
        let tree = transport::OwnedTree(crate::better_tstack::ProcessTree::new()?);
        #[cfg(windows)]
        let mut command = tokio::process::Command::new(transport::bootstrap_program()?);
        #[cfg(windows)]
        command.arg("--mcp-stdio-child");
        #[cfg(not(windows))]
        let mut command = tokio::process::Command::new(&config.program);
        #[cfg(not(windows))]
        command.args(&config.args);
        command
            .env_clear()
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::null())
            .kill_on_drop(true);
        // Keep runtime essentials, but never inherit provider or API credentials.
        for key in [
            "PATH",
            "SystemRoot",
            "WINDIR",
            "TEMP",
            "TMP",
            "USERPROFILE",
            "APPDATA",
            "LOCALAPPDATA",
            "HOME",
        ] {
            if let Some(value) = std::env::var_os(key) {
                command.env(key, value);
            }
        }
        command.envs(secrets.env);
        #[cfg(windows)]
        command.creation_flags(0x08000000);
        let mut child = command
            .spawn()
            .map_err(|e| format!("MCP executable could not start: {e}"))?;
        #[cfg(windows)]
        tree.0.assign(&child)?;
        let mut input = child.stdin.take().ok_or("MCP stdin unavailable")?;
        #[cfg(windows)]
        {
            use tokio::io::AsyncWriteExt;
            let payload = transport::stdio_child::encode(&config.program, &config.args)?;
            input
                .write_all(&payload)
                .await
                .map_err(|_| "MCP owned launch gate could not open")?;
            input
                .flush()
                .await
                .map_err(|_| "MCP owned launch gate could not flush")?;
        }
        let output = child.stdout.take().ok_or("MCP stdout unavailable")?;
        (
            HostTransport::Stdio(ChildTransport {
                #[cfg(windows)]
                tree,
                child,
                input,
                output,
                partial: vec![],
            }),
            None,
        )
    };
    let _cleanup = HttpCleanup(http.clone());
    let response_evidence = Arc::new(ResponseEvidence::default());
    let mut client = ClientBuilder::new(transport)
        .with_protocol_middleware(response_evidence.clone())
        .build();
    let init = tokio::time::timeout(
        Duration::from_secs(20),
        client.initialize(ClientCapabilities::minimal()),
    )
    .await
    .map_err(|_| "MCP initialization timed out")?
    .map_err(|_| "MCP handshake failed. Check the endpoint, credentials and server protocol.")?;
    if let Some(http) = &http {
        http.set_protocol_version(Some(init.protocol_version.0.clone()));
    }
    let mut tools = vec![];
    let mut names = HashSet::new();
    if client
        .get_server_capabilities()
        .is_some_and(|c| c.tools.is_some())
    {
        let mut cursor = None;
        let mut pagination = CatalogPagination::default();
        loop {
            let page = tokio::time::timeout(Duration::from_secs(15), client.list_tools(cursor))
                .await
                .map_err(|_| "Tool discovery timed out")?
                .map_err(|_| "MCP tool discovery failed")?;
            for tool in page.tools {
                let tool = serde_json::to_value(tool).map_err(|e| e.to_string())?;
                let name = tool["name"].as_str().ok_or("Tool has no name")?;
                if name.is_empty()
                    || name.len() > 256
                    || name.chars().any(char::is_control)
                    || !names.insert(name.to_string())
                {
                    return Err("MCP returned an invalid or duplicate tool name".into());
                }
                safe_schema(&tool["inputSchema"], 0)?;
                if let Some(schema) = tool.get("outputSchema") {
                    safe_schema(schema, 0)?;
                }
                tools.push(tool);
            }
            if tools.len() > 256
                || serde_json::to_vec(&tools).map_err(|e| e.to_string())?.len() > 2_000_000
            {
                return Err("MCP tool catalog exceeds supported limits".into());
            }
            cursor = page.next_cursor;
            if !pagination.advance(cursor.as_deref())? {
                break;
            }
        }
    }
    let capabilities = client.get_server_capabilities().cloned();
    let mut resources = vec![];
    let mut resource_templates = vec![];
    let mut prompts = vec![];
    let mut discovery_errors = BTreeMap::new();
    for (kind, supported) in [
        (
            "resources",
            capabilities
                .as_ref()
                .is_some_and(|caps| caps.resources.is_some()),
        ),
        (
            "resourceTemplates",
            capabilities
                .as_ref()
                .is_some_and(|caps| caps.resources.is_some()),
        ),
        (
            "prompts",
            capabilities
                .as_ref()
                .is_some_and(|caps| caps.prompts.is_some()),
        ),
    ] {
        if !supported {
            continue;
        }
        let mut cursor = None;
        let mut pagination = CatalogPagination::default();
        let mut identifiers = HashSet::new();
        let target = match kind {
            "resources" => &mut resources,
            "resourceTemplates" => &mut resource_templates,
            _ => &mut prompts,
        };
        let discovered = async {
            loop {
                let request = async {
                    let page = match kind {
                        "resources" => serde_json::to_value(
                            client
                                .list_resources(cursor.clone())
                                .await
                                .map_err(|_| "MCP resource discovery failed")?,
                        ),
                        "resourceTemplates" => serde_json::to_value(
                            client
                                .list_resource_templates(cursor.clone())
                                .await
                                .map_err(|_| "MCP template discovery failed")?,
                        ),
                        _ => serde_json::to_value(
                            client
                                .list_prompts(cursor.clone())
                                .await
                                .map_err(|_| "MCP prompt discovery failed")?,
                        ),
                    };
                    page.map_err(|_| "MCP catalog could not be decoded".to_string())
                };
                let page = tokio::time::timeout(Duration::from_secs(15), request)
                    .await
                    .map_err(|_| "MCP source discovery timed out")??;
                append_catalog(target, &page, kind, &mut identifiers)?;
                cursor = page["nextCursor"].as_str().map(str::to_string);
                if !pagination.advance(cursor.as_deref())? {
                    break;
                }
            }
            Ok::<_, String>(())
        }
        .await;
        if let Err(error) = discovered {
            target.clear();
            discovery_errors.insert(kind.into(), error);
        }
    }
    if serde_json::to_vec(&json!({"tools":tools,"resources":resources,"resourceTemplates":resource_templates,"prompts":prompts})).map_err(|e| e.to_string())?.len() > 2_000_000 { return Err("Combined MCP catalog exceeds 2 MB".into()); }
    update(&config.id, &session, |s| {
        s.state = "connected".into();
        s.tools = tools;
        s.server_version = Some(format!(
            "{} {}",
            init.server_info.name, init.server_info.version
        ));
        s.protocol_version = Some(init.protocol_version.0.clone());
        s.capabilities = capabilities.and_then(|caps| serde_json::to_value(caps).ok());
        s.resources = resources;
        s.resource_templates = resource_templates;
        s.prompts = prompts;
        s.discovery_errors = discovery_errors;
    });
    loop {
        let mut job = tokio::select! {
            job = jobs.recv() => match job {Some(job) => job, None => break},
            _ = tokio::time::sleep(Duration::from_secs(30)) => {
                tokio::time::timeout(Duration::from_secs(10),client.ping()).await.map_err(|_|"MCP health check timed out")?.map_err(|_|"MCP server disconnected")?;
                continue;
            },
        };
        if job.reply.is_closed()
            || job
                .foreground
                .as_ref()
                .is_some_and(ForegroundWork::is_cancelled)
        {
            if let Some(work) = job.foreground.take() {
                work.finish()?;
            }
            let _ = job.reply.send(Err(
                "MCP request was revoked before dispatch; it was not sent or retried.".into(),
            ));
            continue;
        }
        if token_expires_at.is_some_and(|deadline| deadline <= chrono::Utc::now().timestamp()) {
            let message =
                "Sign-in expired. Reconnect to refresh before reviewing this tool call again.";
            if let Some(work) = job.foreground.take() {
                work.finish()?;
            }
            let _ = job.reply.send(Err(message.into()));
            return Err(message.into());
        }
        let kind = job.operation.kind();
        response_evidence.reset()?;
        let request = async {
            let result = match job.operation {
                Operation::Tool { name, args } => {
                    client.call_tool(name, args).await.map(serde_json::to_value)
                }
                Operation::Resource { uri } => {
                    client.read_resource(uri).await.map(serde_json::to_value)
                }
                Operation::Prompt { name, args } => client
                    .get_prompt(name, args)
                    .await
                    .map(serde_json::to_value),
            };
            let output = result
                .map_err(|error| {
                    let failure = request_failure(kind, &error);
                    if response_evidence.confirmed_error() {
                        failure.confirmed()
                    } else {
                        failure
                    }
                })?
                .map_err(|_| {
                    RequestFailure::fatal("MCP result could not be decoded; reconnect to continue")
                        .confirmed()
                })?;
            if serde_json::to_vec(&output)
                .map_err(|_| {
                    RequestFailure::fatal("MCP result could not be encoded; reconnect to continue")
                        .confirmed()
                })?
                .len()
                > 2_000_000
            {
                return Err(RequestFailure::fatal(
                    "MCP result exceeds 2 MB; reconnect to continue",
                )
                .confirmed());
            }
            Ok::<_, RequestFailure>(output)
        };
        wait_request(
            request,
            job.reply,
            job.foreground,
            kind,
            Duration::from_secs(60),
        )
        .await?;
    }
    Ok(())
}
#[derive(Default)]
struct CatalogPagination {
    pages: usize,
    cursors: HashSet<String>,
}
impl CatalogPagination {
    fn advance(&mut self, next: Option<&str>) -> Result<bool, String> {
        self.pages += 1;
        let Some(cursor) = next else {
            return Ok(false);
        };
        if cursor.len() > 2000 || self.pages >= 16 || !self.cursors.insert(cursor.into()) {
            return Err(
                "MCP returned repeated pagination or exceeded the 16-page/2 KB cursor limits"
                    .into(),
            );
        }
        Ok(true)
    }
}
fn append_catalog(
    target: &mut Vec<Value>,
    page: &Value,
    kind: &str,
    identifiers: &mut HashSet<String>,
) -> Result<(), String> {
    let key = match kind {
        "resources" => "uri",
        "resourceTemplates" => "uriTemplate",
        _ => "name",
    };
    let items = page[kind]
        .as_array()
        .ok_or("MCP returned an invalid source catalog")?;
    for item in items {
        let id = item[key].as_str().ok_or("MCP source has no identifier")?;
        if id.is_empty()
            || id.len() > 2000
            || id.chars().any(char::is_control)
            || !identifiers.insert(id.into())
        {
            return Err("MCP returned invalid or duplicate source identifiers".into());
        }
        if kind == "resourceTemplates" {
            pmcp::shared::uri_template::UriTemplate::new(id)
                .map_err(|_| "MCP returned an invalid URI template")?;
        }
        if kind == "prompts" {
            let mut args = HashSet::new();
            if let Some(arguments) = item["arguments"].as_array() {
                if arguments.len() > 32 {
                    return Err("MCP prompt declares too many arguments".into());
                }
                for argument in arguments {
                    let name = argument["name"]
                        .as_str()
                        .ok_or("MCP prompt argument has no name")?;
                    if name.is_empty()
                        || name.len() > 100
                        || name.chars().any(char::is_control)
                        || !args.insert(name)
                    {
                        return Err("MCP prompt declares invalid arguments".into());
                    }
                }
            }
        }
        target.push(item.clone());
    }
    if target.len() > 256
        || serde_json::to_vec(target).map_err(|e| e.to_string())?.len() > 2_000_000
    {
        return Err("MCP source catalog exceeds supported limits".into());
    }
    Ok(())
}
