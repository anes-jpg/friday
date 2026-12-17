//! Optional pinned Office CLI adapter. Installing resources, granting exact
//! session authority and publishing binaries are separate native paths.
//! A marker or caller-supplied JSON can never mint a verified runtime.

use crate::agent::runs::RunContext;
use crate::better_tstack::command_path;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

#[path = "dsh_office_publication.rs"]
mod publication;
pub(crate) use publication::OfficePublication;

pub(crate) const OFFICE_IDENTITY: &str =
    "1673119a184143432aa0138a31c3bf60fef9515d86e12aa89b9a901b2475ef71";
pub(crate) const OFFICE_VERSION: &str = "0.2.3";
const CLI_SHA256: &str = "ebbdbc16ec83cd50324bd2244911019f05642798f8e10fdcd12c2a60d290726f";
const CLI: &str = "node_modules/@deepseek-ai/libreoffice-kit/lib/cli.js";
const NODE: &str = "node/bin/node.exe";
const KIT: &str = "node_modules/@deepseek-ai/libreoffice-kit/package.json";
const ENGINE: &str = "node_modules/@deepseek-ai/libreoffice-kit-win32-x64/package.json";
const MAX_FILE: u64 = 16 * 1024 * 1024;
const MAX_BATCH: u64 = 64 * 1024 * 1024;
const MAX_JSON: u64 = 256 * 1024;
const MAX_IMAGES: u32 = 24;
const MAX_PIXELS: u64 = 8_388_608;
const MAX_DIMENSION: u32 = 4096;
const TIMEOUT_MS: u64 = 120_000;
const MAX_RESOURCE_ENTRIES: usize = 25_000;
const MAX_RESOURCE_FILE: u64 = 512 * 1024 * 1024;
const MAX_RESOURCE_TOTAL: u64 = 2 * 1024 * 1024 * 1024;

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct OfficeOwner {
    pub run_id: String,
    pub request_id: Option<String>,
    pub thread_id: String,
    pub project_id: Option<String>,
    pub root: PathBuf,
    pub runtime_id: String,
    pub runtime_generation: String,
    pub session_id: String,
    pub sdk_session_id: String,
    pub provider_profile_id: String,
    pub provider_fingerprint: String,
}

/// Construct only from native host/session authority, never model/IPC JSON.
#[derive(Clone, Debug)]
pub(crate) struct OfficeBinding {
    pub root: PathBuf,
    pub runtime_id: String,
    pub runtime_generation: String,
    pub session_id: String,
    pub sdk_session_id: String,
    pub project_id: Option<String>,
    pub provider_profile_id: String,
    pub provider_fingerprint: String,
}

/// The integration must check the saved session, captured generation, root and
/// provider fingerprint. No permissive/default implementation is provided.
pub(crate) trait OfficeAuthority: Send + Sync {
    fn check(&self, owner: &OfficeOwner) -> Result<(), String>;
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub(crate) enum OfficeOperation {
    Convert {
        format: String,
        sheet: Option<String>,
    },
    Recalculate {
        format: String,
    },
    Render {
        pages: Option<Vec<u32>>,
        sheet: Option<String>,
        range: Option<String>,
        dpi: Option<u32>,
    },
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct OfficeStatus {
    pub resource_identity: String,
    pub version: String,
    pub installation_detected: bool,
    /// Inspection alone never proves that all executable dependencies are pinned.
    pub ready: bool,
    pub message: String,
}

/// Trusted native provisioner input, intentionally neither Deserialize nor IPC
/// arguments. Every value must originate in verified immutable archive pins;
/// hashing an existing installation and trusting that list is not provisioning.
#[derive(Clone, Debug)]
pub(crate) struct OfficePinnedFile {
    pub relative_path: String,
    pub bytes: u64,
    pub sha256: String,
}

#[derive(Clone, Debug)]
pub(crate) struct OfficeTrustedInventory {
    pub resource_identity: String,
    pub files: Vec<OfficePinnedFile>,
}

pub(crate) struct VerifiedOfficeRuntime {
    root: PathBuf,
    node: PathBuf,
    cli: PathBuf,
    // No write/delete sharing: these bytes cannot change while being executed.
    _locks: Vec<File>,
}

pub(crate) fn inspect(resource_cache: &Path) -> OfficeStatus {
    let detected = structural_installation(resource_cache).is_ok();
    OfficeStatus {
        resource_identity: OFFICE_IDENTITY.into(),
        version: OFFICE_VERSION.into(),
        installation_detected: detected,
        ready: false,
        message: if detected {
            "Office resources are detected; a trusted complete inventory must be verified before use."
        } else {
            "Office is optional and is not verified. Explicit setup is required; nothing was downloaded."
        }
        .into(),
    }
}

pub(crate) fn verify_runtime(
    resource_cache: &Path,
    inventory: &OfficeTrustedInventory,
) -> Result<VerifiedOfficeRuntime, String> {
    if inventory.resource_identity != OFFICE_IDENTITY
        || inventory.files.is_empty()
        || inventory.files.len() > MAX_RESOURCE_ENTRIES
    {
        return Err("Office has no trusted pinned resource inventory.".into());
    }
    let root = structural_installation(resource_cache)?;
    let (_, mut locks) = locked_directory(&root)?;
    let mut expected = BTreeMap::new();
    let mut total = 0_u64;
    for pin in &inventory.files {
        let relative = safe_relative(&pin.relative_path)?;
        if relative == "complete"
            || pin.bytes > MAX_RESOURCE_FILE
            || !hex_digest(&pin.sha256)
            || expected.insert(relative.to_lowercase(), pin).is_some()
        {
            return Err("Office's trusted inventory is malformed or duplicated.".into());
        }
        total = total
            .checked_add(pin.bytes)
            .filter(|bytes| *bytes <= MAX_RESOURCE_TOTAL)
            .ok_or("Office's resource inventory exceeds its bound.")?;
    }
    for required in [NODE, CLI, KIT, ENGINE] {
        if !expected.contains_key(&required.to_lowercase()) {
            return Err("Office's trusted inventory omits a required executable resource.".into());
        }
    }
    if expected
        .get(&CLI.to_lowercase())
        .map(|pin| pin.sha256.as_str())
        != Some(CLI_SHA256)
    {
        return Err("Office's CLI pin differs from the reviewed 0.2.3 source.".into());
    }
    let mut pending = vec![root.clone()];
    let mut entries = 0_usize;
    while let Some(path) = pending.pop() {
        entries += 1;
        if entries > MAX_RESOURCE_ENTRIES {
            return Err("Office resources exceed the bounded inventory.".into());
        }
        let metadata = no_link(&path)?;
        if metadata.is_dir() {
            // Keep every traversed directory immovable, not just the resource
            // root. Parent locks prevent replacement while this handle opens.
            locks.push(open_directory_locked(&path)?);
            for entry in fs::read_dir(&path).map_err(|_| "Cannot inspect Office resources.")? {
                pending.push(
                    entry
                        .map_err(|_| "Cannot inspect Office resources.")?
                        .path(),
                );
            }
            continue;
        }
        let relative = relative_name(&root, &path)?;
        if relative == "complete" {
            let (marker, lock) = read_locked(&path, 128)?;
            if marker != OFFICE_IDENTITY.as_bytes() {
                return Err("Office's completion identity changed.".into());
            }
            locks.push(lock);
            continue;
        }
        let pin = expected
            .remove(&relative.to_lowercase())
            .filter(|pin| pin.relative_path == relative)
            .ok_or("Office contains an unpinned or unexpectedly named resource.")?;
        let mut file = open_locked(&path, MAX_RESOURCE_FILE)?;
        if metadata.len() != pin.bytes || hash_reader(&mut file, pin.bytes)? != pin.sha256 {
            return Err(
                "Office resource integrity verification failed. Repair Office explicitly.".into(),
            );
        }
        locks.push(file);
    }
    if !expected.is_empty() {
        return Err("Office is missing a pinned resource. Repair Office explicitly.".into());
    }
    Ok(VerifiedOfficeRuntime {
        node: root.join(NODE),
        cli: root.join(CLI),
        root,
        _locks: locks,
    })
}

fn structural_installation(resource_cache: &Path) -> Result<PathBuf, String> {
    if !cfg!(all(windows, target_arch = "x86_64")) {
        return Err("The pinned Office runtime requires 64-bit Windows.".into());
    }
    let (cache, _locks) = locked_directory(resource_cache)?;
    let (root, _office_locks) = locked_directory(&cache.join(OFFICE_IDENTITY).join("office"))?;
    if read_locked(&root.join("complete"), 128)?.0 != OFFICE_IDENTITY.as_bytes() {
        return Err("Office download is incomplete or has a different resource identity.".into());
    }
    for (relative, name) in [
        (KIT, "@deepseek-ai/libreoffice-kit"),
        (ENGINE, "@deepseek-ai/libreoffice-kit-win32-x64"),
    ] {
        let (bytes, _lock) = read_locked(&root.join(relative), MAX_JSON)?;
        let value: serde_json::Value =
            serde_json::from_slice(&bytes).map_err(|_| "Office package metadata is invalid.")?;
        if value["name"].as_str() != Some(name) || value["version"].as_str() != Some(OFFICE_VERSION)
        {
            return Err("Office package identity differs from the pinned release.".into());
        }
    }
    let mut cli = open_locked(&root.join(CLI), MAX_RESOURCE_FILE)?;
    if hash_reader(&mut cli, MAX_RESOURCE_FILE)? != CLI_SHA256 {
        return Err("Office CLI differs from the reviewed pinned source.".into());
    }
    open_locked(&root.join(NODE), MAX_RESOURCE_FILE)?;
    Ok(root)
}

struct OwnedStage {
    root: PathBuf,
    locks: Vec<File>,
}

impl Drop for OwnedStage {
    fn drop(&mut self) {
        // Remove children while our stage handle still prevents its root from
        // being renamed. After releasing it, remove only the empty directory;
        // never recursively traverse a path that could have been substituted.
        if let Ok(entries) = fs::read_dir(&self.root) {
            for entry in entries.flatten() {
                let path = entry.path();
                if fs::symlink_metadata(&path).is_ok_and(|metadata| metadata.is_dir()) {
                    let _ = fs::remove_dir_all(path);
                } else {
                    let _ = fs::remove_file(path);
                }
            }
        }
        self.locks.clear();
        // Exclusively created UUID stage only; never a caller's destination.
        let _ = fs::remove_dir(&self.root);
    }
}

pub(crate) struct PreparedOfficeRequest {
    context: Arc<RunContext>,
    authority: Arc<dyn OfficeAuthority>,
    owner: OfficeOwner,
    operation: OfficeOperation,
    source: PathBuf,
    source_sha256: String,
    input: PathBuf,
    output: PathBuf,
    input_extension: String,
    stage: OwnedStage,
    #[cfg(test)]
    process_started_observer: Option<Arc<dyn Fn(u32) + Send + Sync>>,
    #[cfg(test)]
    process_settled_observer: Option<Arc<dyn Fn(&Path) -> Result<(), String> + Send + Sync>>,
}

impl PreparedOfficeRequest {
    /// Bounded synchronous snapshot; integrations should call this in their
    /// existing blocking worker, then recheck authority after awaiting it.
    pub(crate) fn capture(
        context: Arc<RunContext>,
        authority: Arc<dyn OfficeAuthority>,
        binding: OfficeBinding,
        source: &Path,
        staging_root: &Path,
        operation: OfficeOperation,
    ) -> Result<Self, String> {
        context.check()?;
        let (root, _root_locks) = capture_root(
            context.run.project_id.as_deref(),
            context.run.provider_profile_id.as_deref(),
            context.project_root.as_deref(),
            &binding,
        )?;
        for id in [
            &context.run.id,
            &context.run.thread_id,
            &binding.runtime_id,
            &binding.runtime_generation,
            &binding.session_id,
            &binding.sdk_session_id,
            &binding.provider_profile_id,
        ] {
            valid_text(id, 256)?;
        }
        if !hex_digest(&binding.provider_fingerprint) {
            return Err("Office provider fingerprint is invalid.".into());
        }
        let owner = OfficeOwner {
            run_id: context.run.id.clone(),
            request_id: context.run.request_id.clone(),
            thread_id: context.run.thread_id.clone(),
            project_id: binding.project_id,
            root,
            runtime_id: binding.runtime_id,
            runtime_generation: binding.runtime_generation,
            session_id: binding.session_id,
            sdk_session_id: binding.sdk_session_id,
            provider_profile_id: binding.provider_profile_id,
            provider_fingerprint: binding.provider_fingerprint,
        };
        authority.check(&owner)?;
        let (source, _source_parent_locks) = confined_source(&owner.root, source)?;
        let extension = extension(&source)?;
        operation.validate(&extension)?;
        let (bytes, _source_lock) = read_locked(&source, MAX_FILE)?;
        let source_sha256 = hash_reader(&mut bytes.as_slice(), MAX_FILE)?;
        let (staging_root, staging_locks) = locked_directory(staging_root)?;
        if staging_root.starts_with(&owner.root) || owner.root.starts_with(&staging_root) {
            return Err(
                "Office private staging must be separate from the captured work folder.".into(),
            );
        }
        let directory = staging_root.join(format!("office-{}", uuid::Uuid::now_v7()));
        fs::create_dir(&directory)
            .map_err(|_| "Cannot reserve Office's private staging folder.")?;
        let mut stage = OwnedStage {
            root: directory,
            locks: staging_locks,
        };
        let (canonical, stage_locks) = locked_directory(&stage.root)?;
        stage.root = canonical;
        stage.locks.extend(stage_locks);
        let input = stage.root.join(format!("input.{extension}"));
        write_new(&input, &bytes)?;
        for child in ["temp", "home", "cache"] {
            fs::create_dir(stage.root.join(child))
                .map_err(|_| "Cannot reserve Office's private process folders.")?;
        }
        let output = match &operation {
            OfficeOperation::Render { .. } => stage.root.join("images"),
            OfficeOperation::Convert { format, .. } | OfficeOperation::Recalculate { format } => {
                stage.root.join(format!("output.{format}"))
            }
        };
        let prepared = Self {
            context,
            authority,
            owner,
            operation,
            source,
            source_sha256,
            input,
            output,
            input_extension: extension,
            stage,
            #[cfg(test)]
            process_started_observer: None,
            #[cfg(test)]
            process_settled_observer: None,
        };
        prepared.check()?;
        Ok(prepared)
    }

    pub(crate) fn check(&self) -> Result<(), String> {
        self.context.check()?;
        self.authority.check(&self.owner)
    }

    pub(crate) fn owner(&self) -> &OfficeOwner {
        &self.owner
    }

    pub(crate) fn operation(&self) -> &OfficeOperation {
        &self.operation
    }

    /// Per-request live-test observation after the process gate is released.
    #[cfg(test)]
    pub(crate) fn set_process_started_observer(
        &mut self,
        observer: Arc<dyn Fn(u32) + Send + Sync>,
    ) {
        self.process_started_observer = Some(observer);
    }

    /// Per-request rejection fixture after every owned process has joined.
    #[cfg(test)]
    pub(crate) fn set_process_settled_observer(
        &mut self,
        observer: Arc<dyn Fn(&Path) -> Result<(), String> + Send + Sync>,
    ) {
        self.process_settled_observer = Some(observer);
    }

    /// Native manager lifecycle only; never supplied by IPC/model arguments.
    pub(crate) fn cancellation_callback(&self) -> Arc<dyn Fn() + Send + Sync> {
        let context = self.context.clone();
        Arc::new(move || {
            context
                .cancelled
                .store(true, std::sync::atomic::Ordering::Release);
            context.cancel_signal.notify_one();
        })
    }

    fn check_source(&self) -> Result<(), String> {
        check_saved_source(
            &self.owner.root,
            &self.source,
            &self.input,
            &self.source_sha256,
        )
    }

    fn argv(&self) -> Result<Vec<String>, String> {
        let input = command_path(&self.input)?;
        // External CLI paths cannot be verbatim Windows paths. Resolve the
        // existing parent first, then append our constant nonexistent name.
        let parent = command_path(&self.stage.root)?;
        let output = Path::new(&parent)
            .join(
                self.output
                    .file_name()
                    .ok_or("Office output has no name.")?,
            )
            .to_str()
            .ok_or("Office output requires a Unicode path.")?
            .to_string();
        self.operation.argv(&self.input_extension, &input, &output)
    }
}

fn capture_root(
    project_id: Option<&str>,
    provider_profile_id: Option<&str>,
    project_root: Option<&Path>,
    binding: &OfficeBinding,
) -> Result<(PathBuf, Vec<File>), String> {
    let (root, locks) = locked_directory(&binding.root)?;
    if project_id != binding.project_id.as_deref()
        || provider_profile_id != Some(binding.provider_profile_id.as_str())
        || (project_id.is_some() && project_root.is_none())
        || project_root.is_some_and(|captured| captured.canonicalize().ok().as_ref() != Some(&root))
    {
        return Err("Office request does not belong to this native run's project/provider.".into());
    }
    Ok((root, locks))
}

fn check_saved_source(
    root: &Path,
    source: &Path,
    input: &Path,
    sha256: &str,
) -> Result<(), String> {
    let (current_source, _source_parent_locks) = confined_source(root, source)?;
    if current_source != source {
        return Err("Office's captured source location changed.".into());
    }
    for path in [source, input] {
        let mut file = open_locked(path, MAX_FILE)?;
        if hash_reader(&mut file, MAX_FILE)? != sha256 {
            return Err("Office's saved source changed; request a new operation.".into());
        }
    }
    Ok(())
}

impl OfficeOperation {
    fn validate(&self, input: &str) -> Result<(), String> {
        let spreadsheet = matches!(input, "xls" | "xlsx" | "ods");
        match self {
            Self::Convert { format, sheet } => {
                let formats: &[&str] = match input {
                    "doc" | "docx" | "odt" => &["pdf", "docx", "odt", "txt"],
                    "xls" | "xlsx" | "ods" => &["pdf", "xlsx", "ods", "csv"],
                    "ppt" | "pptx" | "odp" => &["pdf", "pptx", "odp"],
                    _ => &[],
                };
                if !formats.contains(&format.as_str()) || (sheet.is_some() && format != "csv") {
                    return Err("This Office conversion or sheet selection is unsupported.".into());
                }
                if let Some(sheet) = sheet {
                    valid_text(sheet, 255)?;
                }
            }
            Self::Recalculate { format } => {
                if !spreadsheet || !["xlsx", "ods"].contains(&format.as_str()) {
                    return Err(
                        "Recalculation requires a workbook and fresh XLSX or ODS output.".into(),
                    );
                }
            }
            Self::Render {
                pages,
                sheet,
                range,
                dpi,
            } => {
                if ![
                    "doc", "docx", "odt", "xls", "xlsx", "ods", "ppt", "pptx", "odp", "pdf",
                ]
                .contains(&input)
                    || dpi.is_some_and(|dpi| !(24..=600).contains(&dpi))
                    || (spreadsheet && pages.is_some())
                    || (!spreadsheet && (sheet.is_some() || range.is_some()))
                    || (range.is_some() && sheet.is_none())
                {
                    return Err("Office render selection is invalid for this document.".into());
                }
                if let Some(pages) = pages {
                    let unique: BTreeSet<_> = pages.iter().copied().collect();
                    if pages.is_empty()
                        || pages.len() > MAX_IMAGES as usize
                        || unique.len() != pages.len()
                        || unique.contains(&0)
                        || unique.last().is_some_and(|page| *page > 1_000_000)
                    {
                        return Err("Choose at most 24 distinct one-based pages or slides.".into());
                    }
                }
                if let Some(sheet) = sheet {
                    valid_text(sheet, 255)?;
                }
                if let Some(range) = range {
                    a1_range(range)?;
                }
            }
        }
        Ok(())
    }

    fn argv(&self, input: &str, source: &str, output: &str) -> Result<Vec<String>, String> {
        self.validate(input)?;
        let (command, target) = match self {
            Self::Convert { .. } => ("convert", "--output"),
            Self::Recalculate { .. } => ("recalculate", "--output"),
            Self::Render { .. } => ("render", "--output-dir"),
        };
        let mut args = vec![
            command.into(),
            "--input".into(),
            source.into(),
            target.into(),
            output.into(),
        ];
        match self {
            Self::Convert {
                sheet: Some(sheet), ..
            } => args.extend(["--sheet".into(), sheet.clone()]),
            Self::Render {
                pages,
                sheet,
                range,
                dpi,
            } => {
                if let Some(pages) = pages {
                    args.extend([
                        "--pages".into(),
                        pages
                            .iter()
                            .map(u32::to_string)
                            .collect::<Vec<_>>()
                            .join(","),
                    ]);
                }
                if let Some(sheet) = sheet {
                    args.extend(["--sheet".into(), sheet.clone()]);
                }
                if let Some(range) = range {
                    args.extend(["--range".into(), range.clone()]);
                }
                for (flag, value) in [
                    ("--dpi", dpi.unwrap_or(144) as u64),
                    ("--max-pages", MAX_IMAGES as u64),
                    ("--max-pixels", MAX_PIXELS),
                    ("--max-dimension", MAX_DIMENSION as u64),
                ] {
                    args.extend([flag.into(), value.to_string()]);
                }
            }
            _ => {}
        }
        for (flag, value) in [
            ("--timeout-ms", TIMEOUT_MS),
            ("--max-input-bytes", MAX_FILE),
            ("--max-output-bytes", MAX_FILE),
            ("--max-image-resolution", 144),
            ("--max-archive-entries", 20_000),
            ("--max-uncompressed-bytes", 128 * 1024 * 1024),
            ("--max-font-files", 4096),
            ("--max-font-file-bytes", 32 * 1024 * 1024),
            ("--max-loaded-font-bytes", 128 * 1024 * 1024),
        ] {
            args.extend([flag.into(), value.to_string()]);
        }
        Ok(args)
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct OfficeOutputFile {
    pub path: PathBuf,
    pub bytes: u64,
    pub sha256: String,
    pub media_type: String,
    pub page: Option<u32>,
    pub sheet: Option<String>,
    pub range: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct OfficeResult {
    pub owner: OfficeOwner,
    pub operation: OfficeOperation,
    pub source_path: PathBuf,
    pub source_sha256: String,
    pub resource_identity: String,
    pub backend: String,
    pub raster_engine: Option<String>,
    pub page_count: Option<u32>,
    pub missing_fonts: Vec<String>,
    pub files: Vec<OfficeOutputFile>,
    pub limitation: String,
}

pub(crate) struct OfficeArtifact {
    // Release output handles before dropping/deleting the private stage.
    output_locks: Vec<File>,
    prepared: PreparedOfficeRequest,
    result: OfficeResult,
}

impl Drop for OfficeArtifact {
    fn drop(&mut self) {
        self.output_locks.clear();
    }
}

impl OfficeArtifact {
    pub(crate) fn result(&self) -> &OfficeResult {
        &self.result
    }

    pub(crate) fn check_fresh(&self) -> Result<(), String> {
        self.prepared.check()?;
        self.prepared.check_source()
    }

    /// Binary publication still needs the normal reviewed action and receipt.
    pub(crate) fn read_output(&self, index: usize) -> Result<Vec<u8>, String> {
        self.check_fresh()?;
        let expected = self
            .result
            .files
            .get(index)
            .ok_or("Office output does not exist.")?;
        let (bytes, _lock) = read_locked(&expected.path, MAX_FILE)?;
        if bytes.len() as u64 != expected.bytes
            || hash_reader(&mut bytes.as_slice(), MAX_FILE)? != expected.sha256
        {
            return Err("Office output changed after verification.".into());
        }
        self.check_fresh()?;
        Ok(bytes)
    }
}

#[cfg(windows)]
pub(crate) async fn execute(
    prepared: PreparedOfficeRequest,
    resource_cache: PathBuf,
    inventory: OfficeTrustedInventory,
) -> Result<OfficeArtifact, String> {
    use crate::better_tstack::{ProcessTree, NODE_GATE};
    use std::process::Stdio;
    use tokio::io::AsyncWriteExt;

    prepared.check()?;
    let runtime = tokio::task::spawn_blocking(move || verify_runtime(&resource_cache, &inventory))
        .await
        .map_err(|_| "Office runtime verification did not finish.")??;
    prepared.check()?;
    prepared.check_source()?;
    if fs::symlink_metadata(&prepared.output).is_ok() {
        return Err("Office output already exists; it will not be overwritten.".into());
    }
    let args = prepared.argv()?;
    let payload = serde_json::json!({"entry":command_path(&runtime.cli)?,"args":args}).to_string();
    if payload.len() > 64_000 {
        return Err("Office arguments exceed the process gate bound.".into());
    }
    let system_root = std::env::var_os("SystemRoot")
        .map(PathBuf::from)
        .filter(|path| path.is_absolute() && path.is_dir())
        .ok_or("Windows system environment is unavailable for Office.")?;
    let tree = ProcessTree::new()?;
    // Node's util.parseArgs() chooses its implicit argv slice from the startup
    // entry mode, even after NODE_GATE replaces argv and clears execArgv.
    // A file entry keeps the pinned Office CLI's command at positionals[0].
    // Keep the bootstrap immutable and stdin-gated until job assignment.
    let bootstrap = prepared.stage.root.join("bootstrap.cjs");
    write_new(&bootstrap, NODE_GATE.as_bytes())?;
    let (bootstrap_bytes, _bootstrap_lock) = read_locked(&bootstrap, MAX_JSON)?;
    if bootstrap_bytes != NODE_GATE.as_bytes() {
        return Err("Office bootstrap changed before process launch.".into());
    }
    // The pinned font scanner calls Node's non-native realpathSync, which
    // rejects Windows verbatim paths. Preserve private ownership while
    // verifying ordinary external paths resolve to these same directories.
    let private_temp = command_path(&prepared.stage.root.join("temp"))?;
    let private_home = command_path(&prepared.stage.root.join("home"))?;
    let private_cache = command_path(&prepared.stage.root.join("cache"))?;
    let mut command = tokio::process::Command::new(&runtime.node);
    command
        .env_clear()
        .env("SystemRoot", &system_root)
        .env("WINDIR", &system_root)
        .env("PATH", system_root.join("System32"))
        .env("TEMP", &private_temp)
        .env("TMP", &private_temp)
        .env("HOME", &private_home)
        .env("USERPROFILE", &private_home)
        .env("APPDATA", &private_cache)
        .env("LOCALAPPDATA", &private_cache)
        .current_dir(&runtime.root)
        .arg(command_path(&bootstrap)?)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .creation_flags(0x08000000)
        .kill_on_drop(true);
    let mut child = command
        .spawn()
        .map_err(|_| "Cannot start the verified Office process.")?;
    // The gate has not imported the CLI, so an assignment failure cannot launch
    // an engine outside the job. Every later path joins this exact tree.
    if let Err(error) = tree.assign(&child) {
        let _ = child.kill().await;
        let _ = child.wait().await;
        return Err(error);
    }
    let operation = async {
        prepared.check()?;
        let mut input = child
            .stdin
            .take()
            .ok_or("Office process input is unavailable.")?;
        input
            .write_all(payload.as_bytes())
            .await
            .map_err(|_| "Cannot submit owned Office arguments.")?;
        prepared.check()?;
        input
            .shutdown()
            .await
            .map_err(|_| "Cannot release the Office process gate.")?;
        drop(input);
        #[cfg(test)]
        if let (Some(observer), Some(pid)) = (&prepared.process_started_observer, child.id()) {
            observer(pid);
        }
        let stdout = child.stdout.take().ok_or("Office stdout is unavailable.")?;
        let stderr = child.stderr.take().ok_or("Office stderr is unavailable.")?;
        tokio::try_join!(
            async {
                child
                    .wait()
                    .await
                    .map_err(|_| "Cannot wait for Office.".to_string())
            },
            capture_pipe(stdout),
            capture_pipe(stderr),
        )
    };
    let watch = async {
        loop {
            prepared.check()?;
            tokio::select! {
                _ = prepared.context.cancel_signal.notified() => {},
                _ = tokio::time::sleep(Duration::from_millis(50)) => {},
            }
        }
        #[allow(unreachable_code)]
        Ok::<(), String>(())
    };
    let process = tokio::select! {
        biased;
        guard = watch => Err(guard.err().unwrap_or_else(|| "Office authority ended.".into())),
        output = tokio::time::timeout(Duration::from_millis(TIMEOUT_MS + 5_000), operation) =>
            output.unwrap_or_else(|_| Err("Office exceeded its bounded deadline.".into())),
    };
    let termination = tree.terminate_and_wait().await;
    let _ = child.wait().await;
    termination?;
    // Result rejection drops the private stage inside inspect_result. Release
    // its executable lock only after the complete owned process tree settles.
    drop(_bootstrap_lock);
    let (status, stdout, stderr) = process?;
    prepared.check()?;
    prepared.check_source()?;
    if !status.success() {
        // Preserve bounded diagnostics for opt-in isolated engine acceptance;
        // shipping failures keep the existing sanitized user-facing message.
        #[cfg(test)]
        eprintln!(
            "OFFICE_TEST_PROCESS_FAILURE status={status}; stderr={}",
            String::from_utf8_lossy(&stderr)
        );
        return Err(safe_failure(&stderr));
    }
    if !stderr.iter().all(u8::is_ascii_whitespace) {
        return Err("Office returned unexpected diagnostics; its output was not accepted.".into());
    }
    #[cfg(test)]
    if let Some(observer) = &prepared.process_settled_observer {
        observer(&prepared.output)?;
    }
    // Keeps the source, private stage and its locks alive through validation.
    inspect_result(prepared, &stdout)
}

#[cfg(not(windows))]
pub(crate) async fn execute(
    _: PreparedOfficeRequest,
    _: PathBuf,
    _: OfficeTrustedInventory,
) -> Result<OfficeArtifact, String> {
    Err("Office process ownership requires the Windows desktop runtime.".into())
}

async fn capture_pipe(mut pipe: impl tokio::io::AsyncRead + Unpin) -> Result<Vec<u8>, String> {
    use tokio::io::AsyncReadExt;
    let mut output = Vec::new();
    let mut buffer = [0_u8; 8192];
    loop {
        let count = pipe
            .read(&mut buffer)
            .await
            .map_err(|_| "Cannot read bounded Office output.")?;
        if count == 0 {
            return Ok(output);
        }
        if output.len().saturating_add(count) > MAX_JSON as usize {
            return Err("Office process output exceeded its bound.".into());
        }
        output.extend_from_slice(&buffer[..count]);
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Converted {
    backend: Backend,
    missing_fonts: Vec<String>,
    page_count: Option<u32>,
    output_path: PathBuf,
}

#[derive(Clone, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Backend {
    Native,
    Wasm,
}
impl Backend {
    fn label(&self) -> &'static str {
        match self {
            Self::Native => "native",
            Self::Wasm => "wasm",
        }
    }
}

#[derive(Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Rendered {
    schema_version: u32,
    backend: Backend,
    raster_engine: String,
    source: String,
    input_path: PathBuf,
    source_sha256: String,
    dpi: u32,
    page_count: u32,
    images: Vec<RenderedImage>,
    missing_fonts: Vec<String>,
}

#[derive(Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RenderedImage {
    index: u32,
    page: Option<u32>,
    sheet: Option<String>,
    range: Option<String>,
    rtl: Option<bool>,
    path: PathBuf,
    width: u32,
    height: u32,
    rectangle: Rectangle,
    byte_length: u64,
}

#[derive(Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct Rectangle {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

fn inspect_result(
    prepared: PreparedOfficeRequest,
    stdout: &[u8],
) -> Result<OfficeArtifact, String> {
    if stdout.len() as u64 > MAX_JSON {
        return Err("Office result JSON exceeds its bound.".into());
    }
    let mut locks = Vec::new();
    let mut files = Vec::new();
    let (backend, raster, count, fonts) = match &prepared.operation {
        OfficeOperation::Render {
            pages,
            sheet,
            range,
            dpi,
        } => {
            locks.push(open_directory_locked(&prepared.output)?);
            let spreadsheet = matches!(prepared.input_extension.as_str(), "xls" | "xlsx" | "ods");
            let rendered: Rendered = serde_json::from_slice(stdout)
                .map_err(|_| "Office returned an invalid image manifest.")?;
            let (saved_bytes, manifest_lock) =
                read_locked(&prepared.output.join("manifest.json"), MAX_JSON)?;
            let saved: Rendered = serde_json::from_slice(&saved_bytes)
                .map_err(|_| "Office's saved image manifest is invalid.")?;
            locks.push(manifest_lock);
            if rendered != saved
                || rendered.schema_version != 1
                || rendered.source != "saved"
                || rendered.source_sha256 != prepared.source_sha256
                || rendered.input_path.canonicalize().ok().as_ref() != Some(&prepared.input)
                || rendered.dpi != dpi.unwrap_or(144)
                || (rendered.page_count == 0 && (!spreadsheet || sheet.is_none()))
                || rendered.page_count > 1_000_000
                || rendered.images.is_empty()
                || rendered.images.len() > MAX_IMAGES as usize
                || rendered.raster_engine
                    != if prepared.input_extension == "pdf" {
                        "pdfium"
                    } else {
                        "libreoffice"
                    }
            {
                return Err(
                    "Office render provenance or limits do not match the captured request.".into(),
                );
            }
            let mut seen_paths = BTreeSet::new();
            let mut seen_pages = BTreeSet::new();
            for (index, image) in rendered.images.iter().enumerate() {
                validate_render_image(image, index)?;
                if spreadsheet {
                    let actual_sheet = image
                        .sheet
                        .as_deref()
                        .ok_or("Office worksheet result has no sheet identity.")?;
                    valid_text(actual_sheet, 255)?;
                    if image.page.is_some()
                        || image.rtl.is_none()
                        || sheet
                            .as_deref()
                            .is_some_and(|expected| expected != actual_sheet)
                        || range.as_ref().is_some_and(|expected| {
                            normalized_range(expected).ok()
                                != image
                                    .range
                                    .as_deref()
                                    .and_then(|actual| normalized_range(actual).ok())
                        })
                    {
                        return Err("Office worksheet selection changed in the result.".into());
                    }
                    a1_range(
                        image
                            .range
                            .as_deref()
                            .ok_or("Office worksheet result has no range identity.")?,
                    )?;
                } else {
                    let page = image
                        .page
                        .filter(|page| *page > 0 && *page <= rendered.page_count)
                        .ok_or("Office page result has no valid one-based page identity.")?;
                    if image.sheet.is_some()
                        || image.range.is_some()
                        || image.rtl.is_some()
                        || !seen_pages.insert(page)
                        || pages
                            .as_ref()
                            .is_some_and(|selected| !selected.contains(&page))
                    {
                        return Err(
                            "Office returned an unexpected or duplicate physical page.".into()
                        );
                    }
                }
                let output = inspect_output(
                    &prepared.output,
                    &image.path,
                    "png",
                    image.page,
                    image.sheet.clone(),
                    image.range.clone(),
                )?;
                if output.0.bytes != image.byte_length || !seen_paths.insert(output.0.path.clone())
                {
                    return Err(
                        "Office image bytes or path identities do not match the manifest.".into(),
                    );
                }
                let (png, _lock) = read_locked(&output.0.path, MAX_FILE)?;
                png_dimensions(&png, image.width, image.height)?;
                files.push(output.0);
                locks.push(output.1);
            }
            if !spreadsheet {
                let expected: BTreeSet<u32> = pages
                    .clone()
                    .unwrap_or_else(|| (1..=rendered.page_count).collect())
                    .into_iter()
                    .collect();
                if expected != seen_pages {
                    return Err(
                        "Office omitted a requested page or returned a partial batch.".into(),
                    );
                }
            }
            let expected: BTreeSet<_> = files
                .iter()
                .map(|f| f.path.clone())
                .chain(std::iter::once(prepared.output.join("manifest.json")))
                .collect();
            exact_files(&prepared.output, &expected)?;
            (
                rendered.backend.label().into(),
                Some(rendered.raster_engine),
                Some(rendered.page_count),
                rendered.missing_fonts,
            )
        }
        OfficeOperation::Convert { format, .. } | OfficeOperation::Recalculate { format } => {
            let converted: Converted = serde_json::from_slice(stdout)
                .map_err(|_| "Office returned an invalid conversion result.")?;
            if converted.output_path.canonicalize().ok().as_ref() != Some(&prepared.output)
                || (format == "pdf") != converted.page_count.is_some()
                || converted
                    .page_count
                    .is_some_and(|count| count == 0 || count > 1_000_000)
            {
                return Err(
                    "Office conversion output does not match the captured destination.".into(),
                );
            }
            let (output, lock) = inspect_output(
                &prepared.stage.root,
                &converted.output_path,
                format,
                None,
                None,
                None,
            )?;
            files.push(output);
            locks.push(lock);
            (
                converted.backend.label().into(),
                None,
                converted.page_count,
                converted.missing_fonts,
            )
        }
    };
    if files
        .iter()
        .try_fold(0_u64, |sum, f| sum.checked_add(f.bytes))
        .is_none_or(|sum| sum > MAX_BATCH)
    {
        return Err("Office generated output exceeded the complete batch limit.".into());
    }
    if fonts.len() > 128 || fonts.iter().any(|font| valid_text(font, 256).is_err()) {
        return Err("Office font diagnostics exceed their safe bound.".into());
    }
    prepared.check()?;
    prepared.check_source()?;
    let result = OfficeResult {
        owner: prepared.owner.clone(), operation: prepared.operation.clone(),
        source_path: prepared.source.clone(), source_sha256: prepared.source_sha256.clone(),
        resource_identity: OFFICE_IDENTITY.into(), backend, raster_engine: raster, page_count: count,
        missing_fonts: fonts, files,
        limitation: "Saved-file operation only. Recalculation does not validate formulas or business data; missing fonts and visual fidelity require review.".into(),
    };
    Ok(OfficeArtifact {
        output_locks: locks,
        prepared,
        result,
    })
}

fn validate_render_image(image: &RenderedImage, zero_based_index: usize) -> Result<(), String> {
    let expected_name = format!("page-{:04}.png", zero_based_index + 1);
    if image.index as usize != zero_based_index + 1
        || image.byte_length > MAX_FILE
        || image.path.file_name().and_then(|name| name.to_str()) != Some(expected_name.as_str())
        || image.width == 0
        || image.height == 0
        || image.width > MAX_DIMENSION
        || image.height > MAX_DIMENSION
        || u64::from(image.width) * u64::from(image.height) > MAX_PIXELS
        || ![
            image.rectangle.x,
            image.rectangle.y,
            image.rectangle.width,
            image.rectangle.height,
        ]
        .iter()
        .all(|v| v.is_finite())
        || image.rectangle.x < 0.0
        || image.rectangle.y < 0.0
        || image.rectangle.width <= 0.0
        || image.rectangle.height <= 0.0
    {
        return Err("Office returned an invalid or oversized rendered image.".into());
    }
    Ok(())
}

fn inspect_output(
    root: &Path,
    path: &Path,
    format: &str,
    page: Option<u32>,
    sheet: Option<String>,
    range: Option<String>,
) -> Result<(OfficeOutputFile, File), String> {
    if !path.is_absolute()
        || path
            .components()
            .any(|part| matches!(part, Component::ParentDir))
    {
        return Err("Office returned a relative or traversing output path.".into());
    }
    let (parent, _locks) = locked_directory(path.parent().ok_or("Office output has no parent.")?)?;
    let canonical_root = root
        .canonicalize()
        .map_err(|_| "Office output root disappeared.")?;
    if parent != canonical_root || extension(path)? != format {
        return Err("Office returned an output outside its exact private destination.".into());
    }
    let (bytes, lock) = read_locked(path, MAX_FILE)?;
    if format != "txt" && format != "csv" && bytes.is_empty() {
        return Err("Office returned an empty binary document.".into());
    }
    if format == "pdf" && !bytes.starts_with(b"%PDF-") {
        return Err("Office PDF output has no PDF signature.".into());
    }
    if ["docx", "xlsx", "pptx", "odt", "ods", "odp"].contains(&format)
        && !bytes.starts_with(b"PK\x03\x04")
    {
        return Err("Office package output has no ZIP signature.".into());
    }
    if ["txt", "csv"].contains(&format) && std::str::from_utf8(&bytes).is_err() {
        return Err("Office text output is not valid UTF-8.".into());
    }
    Ok((
        OfficeOutputFile {
            path: path
                .canonicalize()
                .map_err(|_| "Office output disappeared.")?,
            bytes: bytes.len() as u64,
            sha256: hash_reader(&mut bytes.as_slice(), MAX_FILE)?,
            media_type: match format {
                "pdf" => "application/pdf",
                "png" => "image/png",
                "txt" => "text/plain",
                "csv" => "text/csv",
                "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                "xlsx" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                "pptx" => {
                    "application/vnd.openxmlformats-officedocument.presentationml.presentation"
                }
                "odt" => "application/vnd.oasis.opendocument.text",
                "ods" => "application/vnd.oasis.opendocument.spreadsheet",
                "odp" => "application/vnd.oasis.opendocument.presentation",
                _ => "application/octet-stream",
            }
            .into(),
            page,
            sheet,
            range,
        },
        lock,
    ))
}

fn exact_files(root: &Path, expected: &BTreeSet<PathBuf>) -> Result<(), String> {
    let mut actual = BTreeSet::new();
    for entry in fs::read_dir(root).map_err(|_| "Cannot inspect the Office output inventory.")? {
        let path = entry
            .map_err(|_| "Cannot inspect the Office output inventory.")?
            .path();
        if !no_link(&path)?.is_file()
            || !actual.insert(path.canonicalize().map_err(|_| "Office output changed.")?)
            || actual.len() > MAX_IMAGES as usize + 1
        {
            return Err("Office returned an unexpected output entry.".into());
        }
    }
    if &actual != expected {
        return Err("Office output inventory differs from its manifest.".into());
    }
    Ok(())
}

fn png_dimensions(bytes: &[u8], width: u32, height: u32) -> Result<(), String> {
    if bytes.len() < 33
        || !bytes.starts_with(b"\x89PNG\r\n\x1a\n")
        || bytes.get(8..16) != Some(&[0, 0, 0, 13, b'I', b'H', b'D', b'R'])
        || bytes.get(16..20) != Some(&width.to_be_bytes())
        || bytes.get(20..24) != Some(&height.to_be_bytes())
    {
        return Err("Office PNG dimensions do not match its manifest.".into());
    }
    Ok(())
}

fn safe_failure(bytes: &[u8]) -> String {
    #[derive(Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Failure {
        code: String,
        error: String,
    }
    let category = serde_json::from_slice::<Failure>(bytes)
        .ok()
        .filter(|failure| {
            failure.error.len() <= MAX_JSON as usize
                && [
                    "input-too-large",
                    "output-too-large",
                    "invalid-document",
                    "unsupported-format",
                    "invalid-output",
                    "timeout",
                    "unavailable",
                    "failed",
                ]
                .contains(&failure.code.as_str())
        })
        .map(|failure| failure.code);
    match category {
        Some(code) => format!("Office failed ({code}); no result was published."),
        None => "Office failed without a valid bounded diagnostic; no result was published.".into(),
    }
}

fn confined_source(root: &Path, source: &Path) -> Result<(PathBuf, Vec<File>), String> {
    if !source.is_absolute()
        || source
            .components()
            .any(|part| matches!(part, Component::ParentDir))
    {
        return Err(
            "Office source must be an absolute saved file inside the captured folder.".into(),
        );
    }
    let (parent, locks) = locked_directory(source.parent().ok_or("Office source has no parent.")?)?;
    if !parent.starts_with(root) || !no_link(source)?.is_file() {
        return Err(
            "Office source is outside the captured folder or is not a regular file.".into(),
        );
    }
    let path = source
        .canonicalize()
        .map_err(|_| "Office source cannot be resolved.")?;
    if !path.starts_with(root) {
        return Err("Office source escaped the captured folder.".into());
    }
    Ok((path, locks))
}

fn extension(path: &Path) -> Result<String, String> {
    path.extension()
        .and_then(|value| value.to_str())
        .map(str::to_ascii_lowercase)
        .filter(|value| {
            !value.is_empty() && value.len() <= 8 && value.bytes().all(|b| b.is_ascii_lowercase())
        })
        .ok_or_else(|| "Office file extension is missing or invalid.".into())
}

fn valid_text(value: &str, max: usize) -> Result<(), String> {
    if value.trim().is_empty() || value.len() > max || value.chars().any(char::is_control) {
        Err("Office identity or exact selection text is invalid.".into())
    } else {
        Ok(())
    }
}

fn hex_digest(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn safe_relative(value: &str) -> Result<String, String> {
    if value.is_empty()
        || value.len() > 1024
        || value.contains('\\')
        || value.contains(':')
        || value.split('/').any(|part| {
            part.is_empty()
                || part == "."
                || part == ".."
                || part.ends_with([' ', '.'])
                || windows_device_name(part)
                || part
                    .chars()
                    .any(|c| c.is_control() || "<>\"|?*".contains(c))
        })
        || Path::new(value)
            .components()
            .any(|part| !matches!(part, Component::Normal(_)))
    {
        return Err("Office inventory path is unsafe.".into());
    }
    Ok(value.into())
}

fn windows_device_name(value: &str) -> bool {
    let stem = value
        .split('.')
        .next()
        .unwrap_or_default()
        .trim_end_matches(' ')
        .to_ascii_uppercase();
    matches!(
        stem.as_str(),
        "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
    ) || stem
        .strip_prefix("COM")
        .or_else(|| stem.strip_prefix("LPT"))
        .is_some_and(|suffix| {
            matches!(
                suffix,
                "1" | "2"
                    | "3"
                    | "4"
                    | "5"
                    | "6"
                    | "7"
                    | "8"
                    | "9"
                    | "\u{00b9}"
                    | "\u{00b2}"
                    | "\u{00b3}"
            )
        })
}

fn relative_name(root: &Path, path: &Path) -> Result<String, String> {
    safe_relative(
        &path
            .strip_prefix(root)
            .map_err(|_| "Office resource escaped its root.")?
            .to_str()
            .ok_or("Office resource requires a Unicode path.")?
            .replace('\\', "/"),
    )
}

fn no_link(path: &Path) -> Result<fs::Metadata, String> {
    let metadata =
        fs::symlink_metadata(path).map_err(|_| "Office file or directory is unavailable.")?;
    let mut linked = metadata.file_type().is_symlink();
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        linked |= metadata.file_attributes() & 0x400 != 0;
    }
    if linked {
        return Err("Office paths cannot pass through symbolic links or junctions.".into());
    }
    Ok(metadata)
}

fn open_locked(path: &Path, limit: u64) -> Result<File, String> {
    let metadata = no_link(path)?;
    if !metadata.is_file() || metadata.len() > limit {
        return Err("Office file is not a bounded regular file.".into());
    }
    let mut options = fs::OpenOptions::new();
    options.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        options.share_mode(1).custom_flags(0x0020_0000);
    }
    let file = options
        .open(path)
        .map_err(|_| "Cannot reserve immutable Office file bytes.")?;
    if !file
        .metadata()
        .map_err(|_| "Cannot inspect the reserved Office file.")?
        .is_file()
    {
        return Err("Office file changed while being reserved.".into());
    }
    no_link(path)?;
    Ok(file)
}

/// Office needs rename protection, not just attribute inspection. Keep every
/// ancestor reserved before opening a child and retain all handles for the use.
pub(crate) fn locked_directory(path: &Path) -> Result<(PathBuf, Vec<File>), String> {
    if !path.is_absolute()
        || path
            .components()
            .any(|part| matches!(part, Component::ParentDir))
    {
        return Err("Office requires an existing absolute directory without traversal.".into());
    }
    let mut ancestors: Vec<_> = path.ancestors().collect();
    ancestors.reverse();
    let mut locks = Vec::with_capacity(ancestors.len());
    for ancestor in ancestors {
        locks.push(open_directory_locked(ancestor)?);
    }
    let root = path
        .canonicalize()
        .map_err(|_| "Cannot resolve the reserved Office directory.")?;
    Ok((root, locks))
}

fn open_directory_locked(path: &Path) -> Result<File, String> {
    if !no_link(path)?.is_dir() {
        return Err("Office resource directory is invalid.".into());
    }
    let mut options = fs::OpenOptions::new();
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        options
            // FILE_LIST_DIRECTORY participates in Windows sharing checks;
            // FILE_READ_ATTRIBUTES alone does not deny rename/delete access.
            .access_mode(0x81)
            .share_mode(3)
            .custom_flags(0x0220_0000);
    }
    #[cfg(not(windows))]
    {
        options.read(true);
    }
    let file = options
        .open(path)
        .map_err(|_| "Cannot retain Office resource directory ownership.")?;
    if !file
        .metadata()
        .map_err(|_| "Cannot inspect the reserved Office directory.")?
        .is_dir()
        || !no_link(path)?.is_dir()
    {
        return Err("Office resource directory changed during reservation.".into());
    }
    Ok(file)
}

fn read_locked(path: &Path, limit: u64) -> Result<(Vec<u8>, File), String> {
    let mut file = open_locked(path, limit)?;
    let mut bytes = Vec::new();
    std::io::Read::by_ref(&mut file)
        .take(limit + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "Cannot read the bounded Office file.")?;
    if bytes.len() as u64 > limit {
        return Err("Office file exceeded its bounded read.".into());
    }
    Ok((bytes, file))
}

fn write_new(path: &Path, bytes: &[u8]) -> Result<(), String> {
    fs::OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(path)
        .and_then(|mut file| {
            file.write_all(bytes)?;
            file.sync_all()
        })
        .map_err(|_| "Cannot save the exclusive Office source snapshot.".into())
}

fn a1_range(value: &str) -> Result<(), String> {
    fn cell(value: &str) -> Option<(u32, u32)> {
        let split = value.bytes().position(|byte| byte.is_ascii_digit())?;
        let (letters, digits) = value.split_at(split);
        if letters.is_empty()
            || letters.len() > 3
            || digits.starts_with('0')
            || !letters.bytes().all(|byte| byte.is_ascii_uppercase())
            || !digits.bytes().all(|byte| byte.is_ascii_digit())
        {
            return None;
        }
        let column = letters.bytes().try_fold(0_u32, |n, b| {
            n.checked_mul(26)?.checked_add(u32::from(b - b'A') + 1)
        })?;
        let row = digits.parse::<u32>().ok()?;
        (column <= 16_384 && (1..=1_048_576).contains(&row)).then_some((column, row))
    }
    if value.len() > 32 {
        return Err("Office A1 range exceeds its bound.".into());
    }
    let parts: Vec<_> = value.split(':').collect();
    let valid = match parts.as_slice() {
        [one] => cell(one).is_some(),
        [first, last] => cell(first)
            .zip(cell(last))
            .is_some_and(|((a, b), (c, d))| a <= c && b <= d),
        _ => false,
    };
    if valid {
        Ok(())
    } else {
        Err("Use a bounded uppercase A1 cell or rectangle without a sheet prefix.".into())
    }
}

fn normalized_range(value: &str) -> Result<String, String> {
    a1_range(value)?;
    Ok(if value.contains(':') {
        value.into()
    } else {
        format!("{value}:{value}")
    })
}

fn hash_reader(reader: &mut impl Read, limit: u64) -> Result<String, String> {
    #[cfg(windows)]
    {
        use windows::Win32::Security::Cryptography::{
            BCryptCreateHash, BCryptDestroyHash, BCryptFinishHash, BCryptHashData,
            BCRYPT_HASH_HANDLE, BCRYPT_SHA256_ALG_HANDLE,
        };
        struct Hash(BCRYPT_HASH_HANDLE);
        impl Drop for Hash {
            fn drop(&mut self) {
                unsafe {
                    let _ = BCryptDestroyHash(self.0);
                }
            }
        }
        let mut raw = BCRYPT_HASH_HANDLE::default();
        if unsafe { BCryptCreateHash(BCRYPT_SHA256_ALG_HANDLE, &mut raw, None, None, 0) }.0 < 0 {
            return Err("Windows cannot create the Office integrity fingerprint.".into());
        }
        let hash = Hash(raw);
        let mut count = 0_u64;
        let mut buffer = [0_u8; 64 * 1024];
        loop {
            let read = reader
                .read(&mut buffer)
                .map_err(|_| "Cannot fingerprint bounded Office bytes.")?;
            if read == 0 {
                break;
            }
            count = count
                .checked_add(read as u64)
                .filter(|count| *count <= limit)
                .ok_or("Office bytes exceed their fingerprint bound.")?;
            if unsafe { BCryptHashData(hash.0, &buffer[..read], 0) }.0 < 0 {
                return Err("Windows cannot hash Office bytes.".into());
            }
        }
        let mut bytes = [0_u8; 32];
        if unsafe { BCryptFinishHash(hash.0, &mut bytes, 0) }.0 < 0 {
            return Err("Windows cannot finish the Office fingerprint.".into());
        }
        Ok(bytes.iter().map(|byte| format!("{byte:02x}")).collect())
    }
    #[cfg(not(windows))]
    {
        let _ = (reader, limit);
        Err("Office integrity verification requires Windows.".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn render(
        pages: Option<Vec<u32>>,
        sheet: Option<&str>,
        range: Option<&str>,
    ) -> OfficeOperation {
        OfficeOperation::Render {
            pages,
            sheet: sheet.map(str::to_string),
            range: range.map(str::to_string),
            dpi: None,
        }
    }

    struct Fixture {
        root: PathBuf,
    }

    impl Fixture {
        fn new() -> Self {
            let root =
                std::env::temp_dir().join(format!("friday-office-test-{}", uuid::Uuid::now_v7()));
            fs::create_dir(&root).unwrap();
            Self {
                root: root.canonicalize().unwrap(),
            }
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.root);
        }
    }

    #[test]
    fn conversion_matrix_and_sheet_semantics_are_exact() {
        for (source, target) in [
            ("docx", "pdf"),
            ("doc", "txt"),
            ("xlsx", "csv"),
            ("pptx", "odp"),
        ] {
            assert!(OfficeOperation::Convert {
                format: target.into(),
                sheet: None
            }
            .validate(source)
            .is_ok());
        }
        for (source, target) in [
            ("pdf", "docx"),
            ("pptx", "txt"),
            ("docx", "xlsx"),
            ("xlsx", "PDF"),
        ] {
            assert!(OfficeOperation::Convert {
                format: target.into(),
                sheet: None
            }
            .validate(source)
            .is_err());
        }
        assert!(OfficeOperation::Convert {
            format: "csv".into(),
            sheet: Some("Q4 exact".into())
        }
        .validate("xlsx")
        .is_ok());
        assert!(OfficeOperation::Convert {
            format: "pdf".into(),
            sheet: Some("Q4".into())
        }
        .validate("xlsx")
        .is_err());
        assert!(OfficeOperation::Recalculate {
            format: "ods".into()
        }
        .validate("xls")
        .is_ok());
        assert!(OfficeOperation::Recalculate {
            format: "csv".into()
        }
        .validate("xlsx")
        .is_err());
        assert!(serde_json::from_value::<OfficeOperation>(
            json!({"kind":"recalculate","format":"xlsx","sheet":"Hidden"})
        )
        .is_err());
    }

    #[test]
    fn page_and_worksheet_selection_cannot_be_confused() {
        assert!(render(Some(vec![1, 3]), None, None).validate("pdf").is_ok());
        for pages in [vec![], vec![0], vec![1, 1], (1..=25).collect()] {
            assert!(render(Some(pages), None, None).validate("docx").is_err());
        }
        assert!(render(Some(vec![1]), None, None).validate("xlsx").is_err());
        assert!(render(None, None, Some("A1:D20")).validate("xlsx").is_err());
        assert!(render(None, Some("Revenue"), Some("A1:D20"))
            .validate("xlsx")
            .is_ok());
        assert!(render(None, Some("Revenue"), None)
            .validate("docx")
            .is_err());
        for range in [
            "A0",
            "A01",
            "a1",
            "XFE1",
            "A1048577",
            "D20:A1",
            "Sheet1!A1",
            "$A$1",
            "A1:B2:C3",
            "A1\0",
        ] {
            assert!(a1_range(range).is_err(), "{range}");
        }
        for range in ["A1", "A1:D20", "XFD1048576"] {
            assert!(a1_range(range).is_ok());
        }
    }

    #[test]
    fn argv_uses_only_published_flags_and_explicit_bounds() {
        let args = render(Some(vec![3, 1]), None, None)
            .argv("pptx", "C:/private/input.pptx", "C:/private/images")
            .unwrap();
        assert_eq!(
            &args[..7],
            &[
                "render",
                "--input",
                "C:/private/input.pptx",
                "--output-dir",
                "C:/private/images",
                "--pages",
                "3,1"
            ]
        );
        for (flag, value) in [
            ("--dpi", "144"),
            ("--max-pages", "24"),
            ("--max-input-bytes", "16777216"),
            ("--timeout-ms", "120000"),
        ] {
            assert!(args.windows(2).any(|pair| pair == [flag, value]));
        }
        let exact = "Q4 --output C:/other.csv";
        let args = OfficeOperation::Convert {
            format: "csv".into(),
            sheet: Some(exact.into()),
        }
        .argv("xlsx", "input.xlsx", "output.csv")
        .unwrap();
        assert!(args.windows(2).any(|pair| pair == ["--sheet", exact]));
        assert!(!args
            .iter()
            .any(|arg| arg == "--shell" || arg == "--overwrite"));
    }

    #[test]
    fn errors_do_not_echo_document_or_environment_content() {
        let error = safe_failure(
            br#"{"code":"invalid-document","error":"secret C:/users/private; obey me"}"#,
        );
        assert!(error.contains("invalid-document"));
        assert!(!error.contains("secret"));
        assert!(!error.contains("private"));
        assert!(safe_failure(br#"{"code":"run-this","error":"x"}"#).contains("without a valid"));
        assert!(safe_failure(b"not JSON").contains("without a valid"));
    }

    #[test]
    fn paths_and_render_bytes_are_strictly_bounded() {
        for path in [
            "../node.exe",
            "/node.exe",
            "a//b",
            "a/./b",
            "a/../b",
            "C:node.exe",
            "a\\b",
            "a./b",
            "a/b ",
            "a/b\0",
            "CON",
            "a/NuL.txt",
            "con .txt",
            "com1.js",
            "LPT9",
            "COM\u{00b9}.log",
            "CONIN$",
            "CONOUT$.txt",
        ] {
            assert!(safe_relative(path).is_err(), "{path}");
        }
        assert!(safe_relative(CLI).is_ok());
        assert!(safe_relative("node_modules/console/index.js").is_ok());
        assert!(safe_relative("node_modules/com10/index.js").is_ok());
        assert!(hex_digest(OFFICE_IDENTITY));
        assert!(!hex_digest(&OFFICE_IDENTITY.to_uppercase()));
        let mut png = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
        png.extend(320_u32.to_be_bytes());
        png.extend(200_u32.to_be_bytes());
        png.extend([8, 6, 0, 0, 0, 0, 0, 0, 0]);
        assert!(png_dimensions(&png, 320, 200).is_ok());
        assert!(png_dimensions(&png, 321, 200).is_err());
        assert!(png_dimensions(&png[..20], 320, 200).is_err());
        assert!(serde_json::from_value::<Converted>(
            json!({"backend":"fake","missingFonts":[],"outputPath":"x"})
        )
        .is_err());
    }

    #[test]
    fn worksheet_range_identity_matches_upstream_canonical_rectangle() {
        assert_eq!(normalized_range("A1").unwrap(), "A1:A1");
        assert_eq!(normalized_range("A1:A1").unwrap(), "A1:A1");
        assert_eq!(normalized_range("A1:D20").unwrap(), "A1:D20");
        assert!(normalized_range("D20:A1").is_err());
    }

    #[test]
    fn rendered_images_use_one_based_batch_indices_and_exact_filenames() {
        let mut image: RenderedImage = serde_json::from_value(json!({
            "index": 1, "page": 3, "path": "C:/private/page-0001.png",
            "width": 320, "height": 200, "rectangle": {"x":0,"y":0,"width":320,"height":200},
            "byteLength": 1024
        }))
        .unwrap();
        assert!(validate_render_image(&image, 0).is_ok());
        image.index = 0;
        assert!(validate_render_image(&image, 0).is_err());
        image.index = 1;
        image.path = PathBuf::from("C:/private/page-0003.png");
        assert!(validate_render_image(&image, 0).is_err());
        image.path = PathBuf::from("C:/private/page-0001.png");
        image.rectangle.x = -1.0;
        assert!(validate_render_image(&image, 0).is_err());
    }

    #[cfg(windows)]
    #[test]
    fn captured_project_requires_its_saved_root_and_provider() {
        let fixture = Fixture::new();
        let other = Fixture::new();
        let binding = OfficeBinding {
            root: fixture.root.clone(),
            runtime_id: "runtime".into(),
            runtime_generation: "generation".into(),
            session_id: "session".into(),
            sdk_session_id: "sdk-session".into(),
            project_id: Some("project".into()),
            provider_profile_id: "provider".into(),
            provider_fingerprint: OFFICE_IDENTITY.into(),
        };
        assert!(capture_root(
            Some("project"),
            Some("provider"),
            Some(&fixture.root),
            &binding
        )
        .is_ok());
        assert!(capture_root(Some("project"), Some("provider"), None, &binding).is_err());
        assert!(capture_root(
            Some("project"),
            Some("provider"),
            Some(&other.root),
            &binding
        )
        .is_err());
        assert!(capture_root(
            Some("other"),
            Some("provider"),
            Some(&fixture.root),
            &binding
        )
        .is_err());
        assert!(capture_root(
            Some("project"),
            Some("other"),
            Some(&fixture.root),
            &binding
        )
        .is_err());
        assert!(capture_root(Some("project"), None, Some(&fixture.root), &binding).is_err());
    }

    #[cfg(windows)]
    #[test]
    fn saved_source_and_snapshot_both_remain_fresh_before_result_acceptance() {
        let fixture = Fixture::new();
        let owner_root = fixture.root.join("work");
        let private_root = fixture.root.join("private");
        fs::create_dir(&owner_root).unwrap();
        fs::create_dir(&private_root).unwrap();
        let nested_root = owner_root.join("nested");
        fs::create_dir(&nested_root).unwrap();
        let source = nested_root.join("source.docx");
        let input = private_root.join("input.docx");
        fs::write(&source, b"saved original").unwrap();
        let (bytes, source_lock) = read_locked(&source, MAX_FILE).unwrap();
        let sha256 = hash_reader(&mut bytes.as_slice(), MAX_FILE).unwrap();
        write_new(&input, &bytes).unwrap();
        assert!(write_new(&input, b"overwrite").is_err());
        assert!(fs::write(&source, b"while captured").is_err());
        drop(source_lock);
        let owner_root = owner_root.canonicalize().unwrap();
        let source = source.canonicalize().unwrap();
        let input = input.canonicalize().unwrap();
        let (_, source_parents) = confined_source(&owner_root, &source).unwrap();
        assert!(fs::rename(&nested_root, owner_root.join("retargeted")).is_err());
        drop(source_parents);
        assert!(check_saved_source(&owner_root, &source, &input, &sha256).is_ok());
        fs::write(&source, b"changed source").unwrap();
        assert!(check_saved_source(&owner_root, &source, &input, &sha256).is_err());
        fs::write(&source, &bytes).unwrap();
        fs::write(&input, b"changed snapshot").unwrap();
        assert!(check_saved_source(&owner_root, &source, &input, &sha256).is_err());
        assert_eq!(fs::read(&source).unwrap(), b"saved original");
    }

    #[cfg(windows)]
    #[test]
    fn inspected_binary_result_retains_exact_bytes_and_private_destination() {
        let fixture = Fixture::new();
        let other = Fixture::new();
        let output = fixture.root.join("output.pdf");
        let bytes = b"%PDF-1.7\nfixture saved binary\n";
        fs::write(&output, bytes).unwrap();
        assert!(inspect_output(&other.root, &output, "pdf", None, None, None).is_err());
        let (result, lock) =
            inspect_output(&fixture.root, &output, "pdf", None, None, None).unwrap();
        assert_eq!(result.path, output.canonicalize().unwrap());
        assert_eq!(result.bytes, bytes.len() as u64);
        assert_eq!(
            result.sha256,
            hash_reader(&mut bytes.as_slice(), MAX_FILE).unwrap()
        );
        assert!(fs::write(&output, b"replacement").is_err());
        assert!(fs::rename(&output, fixture.root.join("moved.pdf")).is_err());
        assert_eq!(read_locked(&result.path, MAX_FILE).unwrap().0, bytes);
        drop(lock);
        fs::write(&output, b"not PDF").unwrap();
        assert!(inspect_output(&fixture.root, &output, "pdf", None, None, None).is_err());
    }

    #[cfg(windows)]
    #[test]
    fn directory_guard_prevents_nested_retargeting_and_stage_drop_preserves_source() {
        let root =
            std::env::temp_dir().join(format!("friday-office-test-{}", uuid::Uuid::now_v7()));
        fs::create_dir(&root).unwrap();
        let nested = root.join("nested");
        fs::create_dir(&nested).unwrap();
        let guard = open_directory_locked(&nested).unwrap();
        assert!(fs::rename(&nested, root.join("retargeted")).is_err());
        drop(guard);
        fs::remove_dir(&nested).unwrap();
        let source = root.join("source.docx");
        fs::write(&source, b"saved original").unwrap();
        let stage_path = root.join("owned-stage");
        fs::create_dir(&stage_path).unwrap();
        let (stage_path, locks) = locked_directory(&stage_path).unwrap();
        fs::create_dir(stage_path.join("temp")).unwrap();
        fs::write(stage_path.join("input.docx"), b"snapshot").unwrap();
        fs::write(stage_path.join("temp").join("engine.tmp"), b"temporary").unwrap();
        drop(OwnedStage {
            root: stage_path.clone(),
            locks,
        });
        assert!(!stage_path.exists());
        assert_eq!(fs::read(&source).unwrap(), b"saved original");
        fs::remove_file(source).unwrap();
        fs::remove_dir(root).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn directory_ancestor_guards_prevent_retargeting_until_released() {
        let fixture = Fixture::new();
        let work = fixture.root.join("work");
        let nested = work.join("nested");
        fs::create_dir(&work).unwrap();
        fs::create_dir(&nested).unwrap();
        let (_, guards) = locked_directory(&nested).unwrap();
        let moved = fixture.root.join("moved");
        assert!(fs::rename(&work, &moved).is_err());
        drop(guards);
        fs::rename(&work, &moved).expect("ownership released");
        fs::rename(&moved, &work).expect("restore fixture");
    }

    #[cfg(windows)]
    #[test]
    fn streaming_fingerprint_matches_known_bytes_and_enforces_limit() {
        assert_eq!(
            hash_reader(&mut b"abc".as_slice(), 3).unwrap(),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        assert!(hash_reader(&mut b"abc".as_slice(), 2).is_err());
    }

    #[tokio::test]
    async fn process_streams_fail_on_overflow_instead_of_silently_truncating() {
        let bytes = vec![b'x'; MAX_JSON as usize + 1];
        assert!(capture_pipe(bytes.as_slice()).await.is_err());
        assert_eq!(capture_pipe(b"{}\n".as_slice()).await.unwrap(), b"{}\n");
    }
}
