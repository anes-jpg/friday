//! The exact, reviewed single-file publication boundary for a retained artifact.
//! This module never runs an engine, grants approval, or regenerates its output.

use super::{
    confined_source, hash_reader, locked_directory, read_locked, safe_relative, OfficeArtifact,
    OfficeOperation, MAX_FILE, OFFICE_VERSION,
};
use crate::agent::runs::StagedAction;
use crate::memory::inverses::OfficeWriteInverse;
use crate::tools::RiskTier;
use serde_json::{json, Value};
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Component, Path, PathBuf, Prefix};
use std::sync::Mutex;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct FileIdentity {
    volume: u32,
    index: u64,
}

pub(crate) struct OfficePublished {
    pub receipt_id: String,
    pub output: Value,
    // Successful byte publication is not the end of destination ownership.
    // Keep every captured guard until its durable outcome has settled.
    _lease: OfficePublication,
}

impl OfficePublished {
    pub(crate) fn settle<T>(
        self,
        settle: impl FnOnce(&Self) -> Result<T, String>,
    ) -> Result<T, String> {
        let result = settle(&self);
        // Release only after both successful and interrupted/error settlement.
        drop(self);
        result
    }
}

pub(crate) struct OfficePublication {
    // Release our file handles before the artifact removes its private stage.
    destination_file: Option<Mutex<File>>,
    held_files: Vec<(File, FileIdentity)>,
    _directory_locks: Vec<File>,
    destination: PathBuf,
    parent: PathBuf,
    before: Option<Vec<u8>>,
    after: Vec<u8>,
    action_id: String,
    tool: String,
    args: Value,
    preview: Value,
    artifact: OfficeArtifact,
}

impl OfficePublication {
    pub(crate) fn capture(
        artifact: OfficeArtifact,
        action: &StagedAction,
        destination: &Path,
    ) -> Result<Self, String> {
        platform()?;
        artifact.check_fresh()?;
        let result = artifact.result();
        if result.files.len() != 1 {
            return Err("Office publication requires exactly one output. Review a single page, sheet or document; multi-file publication is not supported.".into());
        }
        super::valid_text(&action.id, 256)?;
        if action.definition.tier != RiskTier::Red
            || !operation_matches(&result.operation, &action.definition.name, &action.args)
        {
            return Err(
                "The staged Red Office action does not describe this exact artifact.".into(),
            );
        }
        if result.owner != artifact.prepared.owner
            || result.operation != artifact.prepared.operation
            || result.source_path != artifact.prepared.source
            || result.source_sha256 != artifact.prepared.source_sha256
        {
            return Err("Office artifact ownership or its captured source is inconsistent.".into());
        }
        let raw_source = action.args["source"]
            .as_str()
            .ok_or("Office publication needs the exact staged source.")?;
        validate_absolute_file_path(Path::new(raw_source))?;
        let raw_destination = action.args["destination"]
            .as_str()
            .ok_or("Office publication needs the exact staged destination.")?;
        if destination.to_str() != Some(raw_destination) {
            return Err("Office publication destination differs from the staged arguments.".into());
        }
        validate_absolute_file_path(destination)?;
        let (root, mut directory_locks) = locked_directory(&result.owner.root)?;
        if root != result.owner.root {
            return Err("Office's captured work folder changed before publication review.".into());
        }
        let (source, source_directories) = confined_source(&root, Path::new(raw_source))?;
        directory_locks.extend(source_directories);
        if source != result.source_path {
            return Err("The staged source differs from Office's captured source.".into());
        }
        let (parent, parent_locks) = locked_directory(
            destination
                .parent()
                .ok_or("Office destination has no parent folder.")?,
        )?;
        directory_locks.extend(parent_locks);
        if !parent.starts_with(&root) {
            return Err("Office destination is outside the captured work folder.".into());
        }
        let destination = parent.join(
            destination
                .file_name()
                .ok_or("Office publication needs a file destination.")?,
        );
        let canonical_destination = destination
            .to_str()
            .ok_or("Office's captured destination is not an exact Unicode path.")?;
        if super::extension(&destination)? != super::extension(&result.files[0].path)? {
            return Err(
                "Office destination extension does not match the reviewed output format.".into(),
            );
        }
        if destination == result.source_path || destination == result.files[0].path {
            return Err("Office publication cannot overwrite its source or private output.".into());
        }

        let after = artifact.read_output(0)?;
        let mut held_files = Vec::with_capacity(3);
        for path in [
            &result.source_path,
            &artifact.prepared.input,
            &result.files[0].path,
        ] {
            let (_, file) = read_locked(path, MAX_FILE)?;
            let identity = single_file_identity(&file)?;
            if held_files.iter().any(|(_, previous)| *previous == identity) {
                return Err("Office source, snapshot and output cannot alias one another.".into());
            }
            held_files.push((file, identity));
        }
        let (before, destination_file) = capture_destination(&destination)?;
        if let Some(file) = &destination_file {
            let identity = single_file_identity(file)?;
            if held_files.iter().any(|(_, previous)| *previous == identity) {
                return Err("Office destination aliases its source or private output.".into());
            }
        }
        let before_hash = before
            .as_ref()
            .map(|bytes| hash_reader(&mut bytes.as_slice(), MAX_FILE))
            .transpose()?;
        // Serialize an explicit public view. OfficeResult.files contains private
        // staging paths and must never become an approval or result payload.
        let preview = json!({
            "kind":"officePublication",
            "actionId":action.id,
            "tool":action.definition.name,
            "owner":result.owner,
            "operation":result.operation,
            "source":{
                "path":raw_source,
                "sha256":result.source_sha256
            },
            "destination":raw_destination,
            "publishedPath":canonical_destination,
            "bytes":after.len() as u64,
            "sha256":result.files[0].sha256,
            "mediaType":result.files[0].media_type,
            "preimage":{
                "exists":before.is_some(),
                "bytes":before.as_ref().map(Vec::len),
                "sha256":before_hash
            },
            "output":{
                "bytes":after.len(),
                "sha256":result.files[0].sha256,
                "mediaType":result.files[0].media_type,
                "page":result.files[0].page,
                "sheet":result.files[0].sheet,
                "range":result.files[0].range,
                "pageCount":result.page_count
            },
            "engine":{
                "resourceIdentity":result.resource_identity,
                "version":OFFICE_VERSION,
                "backend":result.backend,
                "rasterEngine":result.raster_engine
            },
            "missingFonts":result.missing_fonts,
            "limitation":result.limitation
        });
        let publication = Self {
            destination_file: destination_file.map(Mutex::new),
            held_files,
            _directory_locks: directory_locks,
            destination,
            parent,
            before,
            after,
            action_id: action.id.clone(),
            tool: action.definition.name.clone(),
            args: action.args.clone(),
            preview,
            artifact,
        };
        publication.check_fresh()?;
        Ok(publication)
    }

    pub(crate) fn preview(&self) -> Value {
        self.preview.clone()
    }

    /// The caller selects an owned captured publication, never an arbitrary path.
    pub(crate) fn read_preview(&self) -> Result<Vec<u8>, String> {
        self.check_fresh()?;
        Ok(self.after.clone())
    }

    pub(crate) fn check_fresh(&self) -> Result<(), String> {
        self.check_artifact()?;
        let (parent, _guards) = locked_directory(&self.parent)?;
        if parent != self.parent || !parent.starts_with(&self.artifact.result.owner.root) {
            return Err("Office's reviewed destination folder changed.".into());
        }
        match &self.destination_file {
            Some(file) => {
                let mut file = file
                    .lock()
                    .map_err(|_| "Office destination ownership is unavailable.")?;
                if Some(read_owned(&mut file)?) != self.before {
                    return Err("Office destination changed after its review snapshot.".into());
                }
            }
            None => require_absent(&self.destination)?,
        }
        self.require_action(false)?;
        // The authority may itself acquire the database: never call it while a
        // database guard is retained (the host uses state -> database ordering).
        self.artifact.check_fresh()
    }

    fn check_artifact(&self) -> Result<(), String> {
        self.artifact.check_fresh()?;
        for (file, expected) in &self.held_files {
            if single_file_identity(file)? != *expected {
                return Err("Office's retained source or output identity changed.".into());
            }
        }
        if self.artifact.read_output(0)? != self.after {
            return Err("Office's retained output differs from the reviewed bytes.".into());
        }
        Ok(())
    }

    /// Consuming self makes a captured publication single-use even on failure.
    pub(crate) fn publish(
        mut self,
        action_id: &str,
        tool: &str,
        args: &Value,
    ) -> Result<OfficePublished, String> {
        if action_id != self.action_id || tool != self.tool || args != &self.args {
            return Err(
                "Office publication does not match its exact approved action and arguments.".into(),
            );
        }
        self.check_fresh()?;
        self.require_action(true)?;
        self.artifact.check_fresh()?;
        let mut created_destination = None;
        let (receipt_id, output) = match &self.destination_file {
            Some(file) => {
                let mut file = file
                    .lock()
                    .map_err(|_| "Office destination ownership is unavailable.")?;
                if Some(read_owned(&mut file)?) != self.before {
                    return Err("Office destination preimage no longer matches its review.".into());
                }
                self.publish_owned(&mut file)
            }
            None => {
                require_absent(&self.destination)?;
                // A durable inverse must precede even create_new: creating an
                // empty destination is already a visible filesystem mutation.
                let receipt = self.reserve_inverse()?;
                self.artifact
                    .check_fresh()
                    .map_err(|error| uncertain(&receipt, &error))?;
                let mut file = exclusive_file(&self.destination, true)
                    .map_err(|error| uncertain(&receipt, &error))?;
                let result = self.write_and_finish(&mut file, &receipt);
                created_destination = Some(Mutex::new(file));
                result
            }
        }?;
        if let Some(file) = created_destination {
            self.destination_file = Some(file);
        }
        Ok(OfficePublished {
            receipt_id,
            output,
            _lease: self,
        })
    }

    fn publish_owned(&self, file: &mut File) -> Result<(String, Value), String> {
        let receipt = self.reserve_inverse()?;
        self.write_and_finish(file, &receipt)
    }

    fn reserve_inverse(&self) -> Result<String, String> {
        let context = &self.artifact.prepared.context;
        // This block contains no state/authority calls or filesystem work.
        let db = context
            .db
            .lock()
            .map_err(|_| "Office's inverse journal is unavailable.")?;
        db.prepare_office_write_inverse(OfficeWriteInverse {
            run_id: &context.run.id,
            action_id: &self.action_id,
            tool: &self.tool,
            args: &self.args,
            path: &self.destination,
            before: self.before.as_deref(),
            after: &self.after,
        })
    }

    fn write_and_finish(&self, file: &mut File, receipt: &str) -> Result<(String, Value), String> {
        let result: Result<(String, Value), String> = (|| {
            let identity = single_file_identity(file)?;
            if self.held_files.iter().any(|(_, input)| *input == identity) {
                return Err("Office destination aliases its source or output.".into());
            }
            let current = read_owned(file)?;
            if match &self.before {
                Some(before) => current != *before,
                None => !current.is_empty(),
            } {
                return Err("Office destination changed before the owned write.".into());
            }
            self.check_artifact()?;
            self.require_action(true)?;
            self.artifact.prepared.check()?;
            file.seek(SeekFrom::Start(0))
                .map_err(|_| "Cannot seek the owned Office destination.")?;
            file.write_all(&self.after)
                .map_err(|_| "Office's owned write may be incomplete.")?;
            file.set_len(self.after.len() as u64)
                .map_err(|_| "Office's owned destination could not be finalized.")?;
            file.sync_all()
                .map_err(|_| "Office's owned destination could not be synchronized.")?;
            if single_file_identity(file)? != identity || read_owned(file)? != self.after {
                return Err("Office's owned read-back differs from its reviewed bytes.".into());
            }
            self.check_artifact()?;
            {
                let context = &self.artifact.prepared.context;
                let db = context
                    .db
                    .lock()
                    .map_err(|_| "Office's inverse journal is unavailable.")?;
                db.finish_office_write_inverse(
                    &context.run.id,
                    &self.action_id,
                    &self.tool,
                    &self.args,
                    receipt,
                    &self.after,
                )?;
            }
            // Promotion is the handoff boundary. The supervised coordinator's
            // settlement path must retain this success evidence even if its
            // caller is cancelled now; do not discard it in a late check here.
            let mut output = self.preview.clone();
            if let Some(object) = output.as_object_mut() {
                object.insert("published".into(), Value::Bool(true));
                object.insert("verified".into(), Value::Bool(true));
                object.insert("bytes".into(), json!(self.after.len() as u64));
                object.insert("sha256".into(), json!(self.artifact.result.files[0].sha256));
                object.insert("receiptId".into(), Value::String(receipt.into()));
            }
            Ok((receipt.into(), output))
        })();
        result.map_err(|error| uncertain(receipt, &error))
    }

    fn require_action(&self, running: bool) -> Result<(), String> {
        let context = &self.artifact.prepared.context;
        let db = context
            .db
            .lock()
            .map_err(|_| "Office's reviewed action journal is unavailable.")?;
        let allowed: bool = db.conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM run_actions a JOIN runs r ON r.id=a.run_id WHERE a.id=?1 AND a.run_id=?2 AND a.tool_name=?3 AND a.args=?4 AND a.tier='Red' AND a.reconcile_required=0 AND ((?5=1 AND a.status='running' AND r.status='running') OR (?5=0 AND a.status IN ('queued','running') AND r.status IN ('running','awaiting_confirmation'))))",
            rusqlite::params![self.action_id,context.run.id,self.tool,self.args.to_string(),running],
            |row| row.get(0),
        ).map_err(|error| error.to_string())?;
        if !allowed {
            return Err("The exact reviewed Office action no longer owns publication.".into());
        }
        Ok(())
    }
}

fn uncertain(receipt: &str, reason: &str) -> String {
    format!("{reason} Office publication has saved inverse {receipt}; reconcile that action before retrying.")
}

fn platform() -> Result<(), String> {
    if cfg!(windows) {
        Ok(())
    } else {
        Err(
            "Owned Office publication requires Windows file identity and sharing guarantees."
                .into(),
        )
    }
}

fn operation_matches(operation: &OfficeOperation, tool: &str, args: &Value) -> bool {
    let optional = |key: &str, expected: Value| args.get(key).unwrap_or(&Value::Null) == &expected;
    match (operation, tool) {
        (OfficeOperation::Convert { format, sheet }, "office.convert") => {
            args["format"].as_str() == Some(format.as_str()) && optional("sheet", json!(sheet))
        }
        (OfficeOperation::Recalculate { format }, "office.recalculate") => {
            args["format"].as_str() == Some(format.as_str())
        }
        (
            OfficeOperation::Render {
                pages,
                sheet,
                range,
                dpi,
            },
            "office.render",
        ) => {
            optional("pages", json!(pages))
                && optional("sheet", json!(sheet))
                && optional("range", json!(range))
                && optional("dpi", json!(dpi))
        }
        _ => false,
    }
}

fn validate_absolute_file_path(path: &Path) -> Result<(), String> {
    let text = path
        .to_str()
        .ok_or("Office destination requires an exact Unicode path.")?;
    if !path.is_absolute()
        || text.len() > 32_767
        || text.ends_with(['/', '\\'])
        || text
            .split(['/', '\\'])
            .any(|part| part == "." || part == "..")
        || path.file_name().is_none()
    {
        return Err(
            "Office publication needs an absolute file path without traversal or rewriting.".into(),
        );
    }
    for component in path.components() {
        match component {
            Component::Normal(name) => {
                let name = name.to_str().ok_or("Office file names must be Unicode.")?;
                if name.encode_utf16().count() > 255 {
                    return Err("Office file name exceeds the Windows component bound.".into());
                }
                safe_relative(name)?;
            }
            Component::Prefix(prefix)
                if matches!(
                    prefix.kind(),
                    Prefix::Disk(_)
                        | Prefix::VerbatimDisk(_)
                        | Prefix::UNC(_, _)
                        | Prefix::VerbatimUNC(_, _)
                ) => {}
            Component::RootDir => {}
            _ => return Err("Office publication cannot use a device or traversing path.".into()),
        }
    }
    Ok(())
}

fn require_absent(path: &Path) -> Result<(), String> {
    match fs::symlink_metadata(path) {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Ok(_) => Err("Office's reviewed new destination is now occupied.".into()),
        Err(_) => Err("Office destination absence cannot be verified.".into()),
    }
}

fn capture_destination(path: &Path) -> Result<(Option<Vec<u8>>, Option<File>), String> {
    match fs::symlink_metadata(path) {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok((None, None)),
        Err(_) => Err("Office destination cannot be inspected.".into()),
        Ok(_) => {
            let metadata = super::no_link(path)?;
            if !metadata.is_file() || metadata.len() > MAX_FILE {
                return Err("Office destination is not a bounded regular file.".into());
            }
            let mut file = exclusive_file(path, false)?;
            let before = read_owned(&mut file)?;
            Ok((Some(before), Some(file)))
        }
    }
}

fn exclusive_file(path: &Path, create: bool) -> Result<File, String> {
    platform()?;
    let mut options = OpenOptions::new();
    options.read(true).write(true).create_new(create);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        // No sharing: keep the same read/write handle through preimage checks,
        // mutation, synchronization, read-back and durable receipt settlement.
        options.share_mode(0).custom_flags(0x0020_0000);
    }
    let file = options
        .open(path)
        .map_err(|_| "Cannot exclusively own the exact Office destination.")?;
    single_file_identity(&file)?;
    Ok(file)
}

fn read_owned(file: &mut File) -> Result<Vec<u8>, String> {
    let identity = single_file_identity(file)?;
    file.seek(SeekFrom::Start(0))
        .map_err(|_| "Cannot seek the owned Office file.")?;
    let mut bytes = Vec::new();
    Read::by_ref(file)
        .take(MAX_FILE + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "Cannot read the owned Office file.")?;
    if bytes.len() as u64 > MAX_FILE || single_file_identity(file)? != identity {
        return Err("Office's owned file changed or exceeded its byte bound.".into());
    }
    Ok(bytes)
}

fn single_file_identity(file: &File) -> Result<FileIdentity, String> {
    let metadata = file
        .metadata()
        .map_err(|_| "Cannot inspect an owned Office file.")?;
    if !metadata.is_file() || metadata.len() > MAX_FILE {
        return Err("Office publication requires a bounded regular file.".into());
    }
    #[cfg(windows)]
    {
        use std::os::windows::io::AsRawHandle;
        use windows::Win32::Foundation::HANDLE;
        use windows::Win32::Storage::FileSystem::{
            GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION,
        };
        let mut information = BY_HANDLE_FILE_INFORMATION::default();
        unsafe { GetFileInformationByHandle(HANDLE(file.as_raw_handle()), &mut information) }
            .map_err(|_| "Windows cannot verify the owned Office file identity.")?;
        if information.dwFileAttributes & (0x10 | 0x400) != 0 || information.nNumberOfLinks != 1 {
            return Err("Office publication refuses links, junctions and aliased files.".into());
        }
        Ok(FileIdentity {
            volume: information.dwVolumeSerialNumber,
            index: (u64::from(information.nFileIndexHigh) << 32)
                | u64::from(information.nFileIndexLow),
        })
    }
    #[cfg(not(windows))]
    {
        Err("Office file identity requires Windows.".into())
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use crate::agent::{runs::RequestContext, AgentCore};
    use crate::dsh_office::{
        inspect_output, OfficeAuthority, OfficeBinding, OfficeOwner, OfficeResult,
        PreparedOfficeRequest, OFFICE_IDENTITY,
    };
    use crate::memory::{db::Database, runs::RunStatus};
    use crate::providers::glm::GlmConfig;
    use crate::settings::ProviderProfile;
    use crate::tools::ToolExecutionResult;
    use std::sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    };

    struct FixtureAuthority {
        db: Arc<Mutex<Database>>,
        revoked: AtomicBool,
        reject_reserved: AtomicBool,
        // A test-only duplicate of our owned handle observes length without
        // opening another path or disturbing the shared file cursor.
        reject_length: Mutex<Option<(File, u64)>>,
    }

    impl OfficeAuthority for FixtureAuthority {
        fn check(&self, _: &OfficeOwner) -> Result<(), String> {
            let db = self
                .db
                .try_lock()
                .map_err(|_| "Authority was called while the database was locked.")?;
            let reserved: bool = db
                .conn
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM inverse_receipts WHERE status='prepared')",
                    [],
                    |row| row.get(0),
                )
                .map_err(|error| error.to_string())?;
            drop(db);
            if self.revoked.load(Ordering::Acquire)
                || (reserved && self.reject_reserved.load(Ordering::Acquire))
            {
                return Err("Fixture authority was revoked.".into());
            }
            let watched = self
                .reject_length
                .lock()
                .map_err(|error| error.to_string())?;
            if let Some((file, length)) = watched.as_ref() {
                if file.metadata().map_err(|error| error.to_string())?.len() == *length {
                    return Err("Fixture authority was revoked after the owned write.".into());
                }
            }
            Ok(())
        }
    }

    struct Fixture {
        root: PathBuf,
        work: PathBuf,
        staging: PathBuf,
        source: PathBuf,
        destination: PathBuf,
        _agent: AgentCore,
        context: Arc<crate::agent::runs::RunContext>,
        action: StagedAction,
        authority: Arc<FixtureAuthority>,
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            if let Ok(mut watched) = self.authority.reject_length.lock() {
                watched.take();
            }
            let _ = fs::remove_dir_all(&self.root);
        }
    }

    impl Fixture {
        async fn new(before: Option<&[u8]>) -> Self {
            let root = std::env::temp_dir().join(format!(
                "friday-office-publication-{}",
                uuid::Uuid::now_v7()
            ));
            fs::create_dir(&root).unwrap();
            let work = root.join("work");
            let staging = root.join("private");
            fs::create_dir(&work).unwrap();
            fs::create_dir(&staging).unwrap();
            let source = work.join("source.docx");
            let destination = work.join("reviewed.pdf");
            fs::write(&source, b"PK\x03\x04fixture source; no Office engine").unwrap();
            if let Some(before) = before {
                fs::write(&destination, before).unwrap();
            }
            let agent = AgentCore::new(
                Arc::new(Mutex::new(Database::open_in_memory().unwrap())),
                GlmConfig::default(),
            );
            agent.glm.lock().unwrap().isolated_credentials = true;
            let profile = ProviderProfile {
                request_headers: Vec::new(),
                id: "office-publication-fixture".into(),
                name: "Isolated Office publication fixture".into(),
                base_url: "http://127.0.0.1:1/v1".into(),
                model: "fixture-unused".into(),
                light_model: "fixture-unused".into(),
                api_mode: "chat".into(),
                has_key: false,
                fallback: false,
            };
            let mut model = crate::providers::models::get_default_models_fleet().remove(0);
            model.id = profile.id.clone();
            model.provider = format!("profile:{}", profile.id);
            model.name = profile.model.clone();
            model.base_url = profile.base_url.clone();
            model.api_key = None;
            agent.router.lock().unwrap().models = vec![model];
            {
                let db = agent.db.lock().unwrap();
                db.save_setting(
                    "desktop_settings_v2",
                    &json!({"profiles":[profile]}).to_string(),
                )
                .unwrap();
                db.workspace_save(
                    "project",
                    &json!({
                        "id":"office-publication-project", "name":"Office publication fixture",
                        "rootPath":work.to_str().unwrap()
                    }),
                )
                .unwrap();
            }
            // Obtain a real RunContext through ordinary native staging. This
            // fixture stops fs.write at Amber review; it never calls a model,
            // runs an Office engine, or mutates its suggested file.
            let turn = agent
                .execute_request(
                    "Office publication test fixture",
                    "command",
                    RequestContext {
                        request_id: Some(uuid::Uuid::now_v7().to_string()),
                        thread_id: Some("office-publication-thread".into()),
                        project_id: Some("office-publication-project".into()),
                        expected_project_root: Some(work.to_str().unwrap().into()),
                        provider_profile_id: Some("office-publication-fixture".into()),
                        tool_call: Some(json!({"name":"fs.write","args":{
                            "path":work.join("never-written.txt"),"content":"not executed"
                        }})),
                        ..Default::default()
                    },
                )
                .await
                .unwrap();
            assert!(turn.pending_plan.is_some());
            assert!(!work.join("never-written.txt").exists());
            let context = agent
                .runs
                .lock()
                .unwrap()
                .get(turn.run_id.as_ref().unwrap())
                .unwrap()
                .clone();
            let mut action = context.staged.lock().unwrap()[0].clone();
            action.definition.name = "office.convert".into();
            action.definition.tier = RiskTier::Red;
            action.args = json!({"source":source,"destination":destination,"format":"pdf"});
            context.db.lock().unwrap().conn.execute(
                "UPDATE run_actions SET tool_name=?1,args=?2,tier='Red',status='queued' WHERE id=?3",
                rusqlite::params![action.definition.name,action.args.to_string(),action.id],
            ).unwrap();
            let authority = Arc::new(FixtureAuthority {
                db: context.db.clone(),
                revoked: AtomicBool::new(false),
                reject_reserved: AtomicBool::new(false),
                reject_length: Mutex::new(None),
            });
            Self {
                root,
                work,
                staging,
                source,
                destination,
                _agent: agent,
                context,
                action,
                authority,
            }
        }

        fn artifact(&self, bytes: &[u8]) -> OfficeArtifact {
            let binding = OfficeBinding {
                root: self.work.clone(),
                runtime_id: "publication-fixture-runtime".into(),
                runtime_generation: "publication-fixture-generation".into(),
                session_id: "publication-fixture-session".into(),
                sdk_session_id: "publication-fixture-sdk-session".into(),
                project_id: self.context.run.project_id.clone(),
                provider_profile_id: self.context.run.provider_profile_id.clone().unwrap(),
                provider_fingerprint: "a".repeat(64),
            };
            let prepared = PreparedOfficeRequest::capture(
                self.context.clone(),
                self.authority.clone(),
                binding,
                &self.source,
                &self.staging,
                OfficeOperation::Convert {
                    format: "pdf".into(),
                    sheet: None,
                },
            )
            .unwrap();
            fs::write(&prepared.output, bytes).unwrap();
            let (output, output_lock) = inspect_output(
                &prepared.stage.root,
                &prepared.output,
                "pdf",
                None,
                None,
                None,
            )
            .unwrap();
            let result = OfficeResult {
                owner: prepared.owner.clone(),
                operation: prepared.operation.clone(),
                source_path: prepared.source.clone(),
                source_sha256: prepared.source_sha256.clone(),
                resource_identity: OFFICE_IDENTITY.into(),
                backend: "fixture; no engine invoked".into(),
                raster_engine: None,
                page_count: Some(1),
                missing_fonts: vec!["Fixture Missing Font".into()],
                files: vec![output],
                limitation: "Synthetic publication fixture; no rendering or engine validation."
                    .into(),
            };
            OfficeArtifact {
                output_locks: vec![output_lock],
                prepared,
                result,
            }
        }

        fn capture(&self, bytes: &[u8]) -> OfficePublication {
            OfficePublication::capture(self.artifact(bytes), &self.action, &self.destination)
                .unwrap()
        }

        fn reviewed_running(&self) {
            let db = self.context.db.lock().unwrap();
            db.run_event(
                &self.context.run.id,
                None,
                RunStatus::Running,
                json!({"message":"Fixture approved action state"}),
            )
            .unwrap();
            db.action_status(&self.action.id, "running", None).unwrap();
        }

        fn receipts(&self) -> Vec<(String, String)> {
            let db = self.context.db.lock().unwrap();
            let mut statement = db
                .conn
                .prepare("SELECT id,status FROM inverse_receipts ORDER BY rowid")
                .unwrap();
            let result = statement
                .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
                .unwrap()
                .collect::<rusqlite::Result<Vec<_>>>()
                .unwrap();
            result
        }
    }

    const AFTER: &[u8] = b"%PDF-1.7\nexact\0\xffreviewed fixture bytes\n";

    fn digest(bytes: &[u8]) -> String {
        let mut reader = bytes;
        hash_reader(&mut reader, MAX_FILE).unwrap()
    }

    fn assert_retained_ownership(fixture: &Fixture, published: &OfficePublished) {
        assert!(File::open(&fixture.destination).is_err());
        assert!(OpenOptions::new()
            .write(true)
            .open(&fixture.destination)
            .is_err());
        assert!(fs::rename(
            &fixture.destination,
            fixture.destination.with_extension("retargeted")
        )
        .is_err());
        assert!(fs::write(&fixture.source, b"external source overwrite").is_err());
        assert!(fs::rename(&fixture.source, fixture.source.with_extension("retargeted")).is_err());
        let output = &published._lease.artifact.prepared.output;
        assert!(fs::write(output, b"external output overwrite").is_err());
        assert!(fs::rename(output, output.with_extension("retargeted")).is_err());
        let stage = &published._lease.artifact.prepared.stage.root;
        assert!(fs::rename(stage, stage.with_extension("retargeted")).is_err());
        assert!(fs::rename(&fixture.work, fixture.root.join("retargeted-work")).is_err());
        let mut destination = published
            ._lease
            .destination_file
            .as_ref()
            .unwrap()
            .lock()
            .unwrap();
        assert_eq!(read_owned(&mut destination).unwrap(), AFTER);
    }

    async fn assert_settlement_ownership(cancelled: bool) {
        for before in [None, Some(b"existing binary preimage".as_slice())] {
            let fixture = Fixture::new(before).await;
            let publication = fixture.capture(AFTER);
            fixture.reviewed_running();
            let published = publication
                .publish(
                    &fixture.action.id,
                    &fixture.action.definition.name,
                    &fixture.action.args,
                )
                .unwrap();
            let receipt_id = published.receipt_id.clone();
            // This assertion is after publish has returned, covering both an
            // existing destination and the previously branch-local new file.
            assert_retained_ownership(&fixture, &published);
            fixture
                .context
                .cancelled
                .store(cancelled, Ordering::Release);
            let outcome = published.settle(|published| {
                assert_retained_ownership(&fixture, published);
                let result = ToolExecutionResult {
                    receipt_id: Some(published.receipt_id.clone()),
                    undoable: true,
                    tool_name: fixture.action.definition.name.clone(),
                    output: published.output.clone(),
                    duration_ms: 0,
                    tier: RiskTier::Red,
                    allowed: true,
                    args: fixture.action.args.clone(),
                };
                let settled = crate::dsh_office_settlement::settle(
                    &fixture.context,
                    &fixture.action.id,
                    &fixture.action.definition.name,
                    &fixture.action.args,
                    &result,
                );
                // Durable completion/reconciliation does not release ownership
                // until the supervised settlement callback has returned.
                assert_retained_ownership(&fixture, published);
                settled.map(|()| result)
            });
            if cancelled {
                assert!(outcome.err().unwrap().contains("was published"));
            } else {
                assert_eq!(outcome.unwrap().receipt_id, Some(receipt_id.clone()));
            }
            assert_eq!(
                fixture.receipts(),
                vec![(
                    receipt_id,
                    if cancelled {
                        "reconcile_required"
                    } else {
                        "valid"
                    }
                    .into()
                )]
            );
            assert_eq!(fs::read(&fixture.destination).unwrap(), AFTER);
            drop(
                OpenOptions::new()
                    .read(true)
                    .write(true)
                    .open(&fixture.destination)
                    .unwrap(),
            );
            let moved = fixture.destination.with_extension("released");
            fs::rename(&fixture.destination, &moved).unwrap();
            fs::rename(&moved, &fixture.destination).unwrap();
            drop(
                OpenOptions::new()
                    .write(true)
                    .open(&fixture.source)
                    .unwrap(),
            );
            let moved_work = fixture.root.join("released-work");
            fs::rename(&fixture.work, &moved_work).unwrap();
            fs::rename(&moved_work, &fixture.work).unwrap();
        }
    }

    #[tokio::test]
    async fn publication_retains_all_guards_until_successful_settlement_returns() {
        assert_settlement_ownership(false).await;
    }

    #[tokio::test]
    async fn publication_releases_all_guards_after_interrupted_settlement_error() {
        assert_settlement_ownership(true).await;
    }

    #[tokio::test]
    async fn publication_preview_and_read_use_retained_exact_bytes_without_private_paths() {
        let before = b"original\0\xffbinary";
        let fixture = Fixture::new(Some(before)).await;
        let publication = fixture.capture(AFTER);
        let preview = publication.preview();
        assert_eq!(preview["actionId"], fixture.action.id);
        assert_eq!(preview["tool"], "office.convert");
        assert_eq!(preview["destination"], fixture.action.args["destination"]);
        assert_eq!(
            preview["publishedPath"],
            json!(fixture.destination.canonicalize().unwrap())
        );
        assert_eq!(preview["bytes"], AFTER.len());
        assert_eq!(preview["sha256"], digest(AFTER));
        assert_eq!(preview["mediaType"], "application/pdf");
        assert_eq!(preview["preimage"]["exists"], true);
        assert_eq!(preview["preimage"]["sha256"], digest(before));
        assert_eq!(preview["missingFonts"][0], "Fixture Missing Font");
        assert!(preview["limitation"]
            .as_str()
            .unwrap()
            .contains("no rendering"));
        assert!(!preview.to_string().contains("private"));
        assert_eq!(publication.read_preview().unwrap(), AFTER);
        assert_eq!(publication.read_preview().unwrap(), AFTER);
        assert!(fixture.receipts().is_empty());
        assert!(fs::write(&fixture.destination, b"external overwrite").is_err());
        assert!(fs::rename(&fixture.work, fixture.root.join("retargeted")).is_err());
        drop(publication);
        assert_eq!(fs::read(&fixture.destination).unwrap(), before);
    }

    #[tokio::test]
    async fn publication_creates_exact_output_and_existing_receipt_undo_removes_only_it() {
        let fixture = Fixture::new(None).await;
        let publication = fixture.capture(AFTER);
        assert!(!fixture.destination.exists());
        fixture.reviewed_running();
        let published = publication
            .publish(
                &fixture.action.id,
                &fixture.action.definition.name,
                &fixture.action.args,
            )
            .unwrap();
        assert_eq!(published.output["receiptId"], published.receipt_id);
        assert_eq!(published.output["published"], true);
        assert_eq!(published.output["verified"], true);
        assert_eq!(published.output["bytes"], AFTER.len());
        assert_eq!(
            published.output["sha256"],
            published.output["output"]["sha256"]
        );
        assert_eq!(
            fixture.receipts(),
            vec![(published.receipt_id.clone(), "valid".into())]
        );
        let receipt_id = published.receipt_id.clone();
        drop(published);
        assert_eq!(fs::read(&fixture.destination).unwrap(), AFTER);
        let db = fixture.context.db.lock().unwrap();
        db.undo_receipt(Some(&receipt_id)).unwrap();
        assert!(!fixture.destination.exists());
        assert!(fixture.source.exists());
        assert!(db.undo_receipt(Some(&receipt_id)).is_err());
    }

    #[tokio::test]
    async fn publication_overwrites_and_truncates_the_owned_handle_then_undo_restores_binary() {
        let before = [0xff; 128];
        let fixture = Fixture::new(Some(&before)).await;
        let original = File::open(&fixture.destination).unwrap();
        let original_identity = single_file_identity(&original).unwrap();
        drop(original);
        let publication = fixture.capture(AFTER);
        fixture.reviewed_running();
        let published = publication
            .publish(
                &fixture.action.id,
                &fixture.action.definition.name,
                &fixture.action.args,
            )
            .unwrap();
        let receipt_id = published.receipt_id.clone();
        drop(published);
        let current = File::open(&fixture.destination).unwrap();
        assert_eq!(single_file_identity(&current).unwrap(), original_identity);
        drop(current);
        assert_eq!(fs::read(&fixture.destination).unwrap(), AFTER);
        fixture
            .context
            .db
            .lock()
            .unwrap()
            .undo_receipt(Some(&receipt_id))
            .unwrap();
        assert_eq!(fs::read(&fixture.destination).unwrap(), before);
    }

    #[tokio::test]
    async fn publication_rejects_multiple_outputs_before_review_or_receipt() {
        let fixture = Fixture::new(None).await;
        let mut artifact = fixture.artifact(AFTER);
        artifact.result.files.push(artifact.result.files[0].clone());
        let error = OfficePublication::capture(artifact, &fixture.action, &fixture.destination)
            .err()
            .unwrap();
        assert!(error.contains("exactly one"));
        assert!(fixture.receipts().is_empty());
        assert!(!fixture.destination.exists());
    }

    #[tokio::test]
    async fn publication_rejects_changed_source_operation_and_outside_destination() {
        let fixture = Fixture::new(None).await;
        let other_source = fixture.work.join("different.docx");
        fs::write(&other_source, b"PK\x03\x04different").unwrap();
        let mut action = fixture.action.clone();
        action.args["source"] = json!(other_source);
        assert!(
            OfficePublication::capture(fixture.artifact(AFTER), &action, &fixture.destination)
                .is_err()
        );
        action = fixture.action.clone();
        action.args["format"] = json!("txt");
        assert!(
            OfficePublication::capture(fixture.artifact(AFTER), &action, &fixture.destination)
                .is_err()
        );
        action = fixture.action.clone();
        let wrong_extension = fixture.work.join("wrong-format.docx");
        action.args["destination"] = json!(wrong_extension);
        let error = OfficePublication::capture(fixture.artifact(AFTER), &action, &wrong_extension)
            .err()
            .unwrap();
        assert!(error.contains("extension"));
        action = fixture.action.clone();
        let outside = fixture.root.join("outside.pdf");
        action.args["destination"] = json!(outside);
        assert!(OfficePublication::capture(fixture.artifact(AFTER), &action, &outside).is_err());
        assert!(fixture.receipts().is_empty());
        assert!(!outside.exists());
    }

    #[tokio::test]
    async fn publication_rejects_wrong_action_tool_and_full_arguments_without_mutation() {
        let fixture = Fixture::new(None).await;
        fixture.reviewed_running();
        let error = fixture
            .capture(AFTER)
            .publish(
                "different-action",
                &fixture.action.definition.name,
                &fixture.action.args,
            )
            .err()
            .unwrap();
        assert!(error.contains("exact approved action"));
        assert!(fixture
            .capture(AFTER)
            .publish(&fixture.action.id, "office.render", &fixture.action.args)
            .is_err());
        let mut changed = fixture.action.args.clone();
        changed["unusedExtra"] = json!(true);
        assert!(fixture
            .capture(AFTER)
            .publish(
                &fixture.action.id,
                &fixture.action.definition.name,
                &changed
            )
            .is_err());
        assert!(fixture.receipts().is_empty());
        assert!(!fixture.destination.exists());
    }

    #[tokio::test]
    async fn publication_refuses_occupied_new_destination_and_revoked_preview() {
        let fixture = Fixture::new(None).await;
        let publication = fixture.capture(AFTER);
        fs::write(&fixture.destination, b"external creation").unwrap();
        assert!(publication.check_fresh().is_err());
        assert!(publication.read_preview().is_err());
        fixture.reviewed_running();
        assert!(publication
            .publish(
                &fixture.action.id,
                &fixture.action.definition.name,
                &fixture.action.args
            )
            .is_err());
        assert_eq!(
            fs::read(&fixture.destination).unwrap(),
            b"external creation"
        );
        assert!(fixture.receipts().is_empty());
        fs::remove_file(&fixture.destination).unwrap();
        let publication = fixture.capture(AFTER);
        fixture.authority.revoked.store(true, Ordering::Release);
        assert!(publication.read_preview().is_err());
        assert!(publication
            .publish(
                &fixture.action.id,
                &fixture.action.definition.name,
                &fixture.action.args
            )
            .is_err());
        assert!(!fixture.destination.exists());
        assert!(fixture.receipts().is_empty());
    }

    #[tokio::test]
    async fn publication_retains_prepared_evidence_when_authority_dies_after_reservation() {
        let fixture = Fixture::new(None).await;
        let publication = fixture.capture(AFTER);
        fixture.reviewed_running();
        fixture
            .authority
            .reject_reserved
            .store(true, Ordering::Release);
        let error = publication
            .publish(
                &fixture.action.id,
                &fixture.action.definition.name,
                &fixture.action.args,
            )
            .err()
            .unwrap();
        assert!(error.contains("reconcile"));
        assert!(!fixture.destination.exists());
        let receipts = fixture.receipts();
        assert_eq!(receipts.len(), 1);
        assert_eq!(receipts[0].1, "prepared");
        let db = fixture.context.db.lock().unwrap();
        assert_eq!(db.valid_inverse(&fixture.context.run.id).unwrap(), None);
        assert!(db.undo_receipt(Some(&receipts[0].0)).is_err());
    }

    #[tokio::test]
    async fn publication_retains_prepared_exact_inverse_after_a_real_owned_write_then_revocation() {
        let before = [0xfe; 128];
        let fixture = Fixture::new(Some(&before)).await;
        let publication = fixture.capture(AFTER);
        let duplicate = publication
            .destination_file
            .as_ref()
            .unwrap()
            .lock()
            .unwrap()
            .try_clone()
            .unwrap();
        *fixture.authority.reject_length.lock().unwrap() = Some((duplicate, AFTER.len() as u64));
        fixture.reviewed_running();
        let error = publication
            .publish(
                &fixture.action.id,
                &fixture.action.definition.name,
                &fixture.action.args,
            )
            .err()
            .unwrap();
        assert!(error.contains("after the owned write"));
        fixture.authority.reject_length.lock().unwrap().take();
        assert_eq!(fs::read(&fixture.destination).unwrap(), AFTER);
        let receipts = fixture.receipts();
        assert_eq!(receipts.len(), 1);
        assert_eq!(receipts[0].1, "prepared");
        let db = fixture.context.db.lock().unwrap();
        let saved: (Vec<u8>, Vec<u8>) = db
            .conn
            .query_row(
                "SELECT before_bytes,after_bytes FROM inverse_receipts WHERE id=?1",
                rusqlite::params![receipts[0].0],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap();
        assert_eq!(saved, (before.to_vec(), AFTER.to_vec()));
        assert!(db.undo_receipt(Some(&receipts[0].0)).is_err());
    }

    #[tokio::test]
    async fn publication_rejects_source_and_destination_hardlinks_and_oversized_preimages() {
        let fixture = Fixture::new(None).await;
        let alias = fixture.work.join("source-alias.docx");
        fs::hard_link(&fixture.source, &alias).unwrap();
        assert!(OfficePublication::capture(
            fixture.artifact(AFTER),
            &fixture.action,
            &fixture.destination
        )
        .is_err());
        fs::remove_file(alias).unwrap();
        let outside = fixture.root.join("outside-existing.pdf");
        fs::write(&outside, b"existing outside file").unwrap();
        fs::hard_link(&outside, &fixture.destination).unwrap();
        assert!(OfficePublication::capture(
            fixture.artifact(AFTER),
            &fixture.action,
            &fixture.destination
        )
        .is_err());
        assert_eq!(fs::read(&outside).unwrap(), b"existing outside file");
        fs::remove_file(&fixture.destination).unwrap();
        let oversized = File::create(&fixture.destination).unwrap();
        oversized.set_len(MAX_FILE + 1).unwrap();
        drop(oversized);
        assert!(OfficePublication::capture(
            fixture.artifact(AFTER),
            &fixture.action,
            &fixture.destination
        )
        .is_err());
        assert_eq!(
            fs::metadata(&fixture.destination).unwrap().len(),
            MAX_FILE + 1
        );
        assert!(fixture.receipts().is_empty());
    }

    #[test]
    fn publication_path_rules_reject_traversal_ads_device_names_and_non_file_paths() {
        for path in [
            "relative.pdf",
            r"C:\work\..\outside.pdf",
            r"C:\work\.\result.pdf",
            r"C:\work\result.pdf:stream",
            r"C:\work\NUL.pdf",
            r"C:\work\com1.pdf",
            "C:\\work\\LPT\u{00b9}.pdf",
            r"C:\work\bad?.pdf",
            r"C:\work\trailing.\result.pdf",
            "C:\\work\\trailing \\result.pdf",
            "C:\\work\\result.pdf\\",
            r"\\.\pipe\office",
        ] {
            assert!(
                validate_absolute_file_path(Path::new(path)).is_err(),
                "{path}"
            );
        }
        for path in [r"C:\work\result.pdf", r"\\?\C:\work\result.pdf"] {
            assert!(
                validate_absolute_file_path(Path::new(path)).is_ok(),
                "{path}"
            );
        }
    }
}
