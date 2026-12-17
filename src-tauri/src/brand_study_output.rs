//! Read-only handoff from an originating native producer run to explicit review.
//! Paths in assistant prose, directory scans and generic preview reads are never
//! authority. Every returned byte must still match that run's durable write.
use crate::memory::db::Database;
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::fs::{self, File, OpenOptions};
use std::io::Read;
use std::path::{Component, Path, PathBuf};

const MANIFEST_NAME: &str = "identity-study.json";
const MAX_MANIFEST: usize = 24_000;
const MAX_MASTER: usize = 1_000_000;
const MAX_ACTIONS: usize = 256;
const MAX_CANDIDATES: usize = 32;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProducedBrandStudyOwner {
    pub run_id: String,
    pub request_id: String,
    pub project_id: String,
    pub thread_id: String,
    pub provider_profile_id: Option<String>,
    pub project_root: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProducedBrandStudyRequest {
    #[serde(flatten)]
    pub owner: ProducedBrandStudyOwner,
    pub manifest_action_id: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProducedBrandStudyCandidate {
    pub manifest_action_id: String,
    pub relative_path: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProducedBrandStudyFile {
    pub name: String,
    pub mime: String,
    pub bytes: Vec<u8>,
    pub sha256: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProducedBrandStudy {
    #[serde(flatten)]
    pub owner: ProducedBrandStudyOwner,
    pub manifest_action_id: String,
    pub canonical_project_root: String,
    pub manifest_path: String,
    pub files: Vec<ProducedBrandStudyFile>,
}

struct OwnedRoot {
    canonical: PathBuf,
    // Windows directory handles disallow rename/delete while the read runs.
    _directories: Vec<File>,
}

struct RecordedWrite {
    action_id: String,
    argument_path: String,
    outcome_path: String,
    name: String,
    bytes: i64,
    receipt_id: String,
    receipt_path: String,
    receipt_bytes: i64,
    content_matches_receipt: bool,
}

fn identity(value: &str) -> Result<(), String> {
    if value.trim().is_empty() || value.len() > 200 || value.chars().any(char::is_control) {
        return Err("The originating study identity is invalid.".into());
    }
    Ok(())
}

fn plain_name(value: &str) -> Result<(), String> {
    let stem = value.split('.').next().unwrap_or("").to_ascii_lowercase();
    let device = matches!(stem.as_str(), "con" | "prn" | "aux" | "nul")
        || ["com", "lpt"].iter().any(|prefix| {
            stem.strip_prefix(prefix).is_some_and(|suffix| {
                matches!(suffix, "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9")
            })
        });
    if value.is_empty()
        || value.trim() != value
        || value.ends_with('.')
        || value
            .chars()
            .any(|ch| ch.is_control() || "/\\:*?\"<>|".contains(ch))
        || device
        || Path::new(value)
            .components()
            .any(|part| !matches!(part, Component::Normal(_)))
    {
        return Err(
            "Study paths must use plain names without traversal, streams or device aliases.".into(),
        );
    }
    Ok(())
}

fn checked_path(raw: &str, root: Option<&Path>) -> Result<PathBuf, String> {
    if raw.is_empty() || raw.len() > 8_192 || raw.chars().any(char::is_control) {
        return Err("The recorded study path is invalid.".into());
    }
    let path = Path::new(raw);
    for component in path.components() {
        match component {
            Component::ParentDir | Component::CurDir => {
                return Err("Study paths cannot contain traversal.".into());
            }
            Component::Normal(name) => {
                plain_name(name.to_str().ok_or("Study paths must be Unicode text.")?)?
            }
            _ => {}
        }
    }
    let result = if path.is_absolute() {
        path.to_path_buf()
    } else if let Some(root) = root {
        // Drive-relative and rooted-without-drive paths are not project-relative.
        if path.has_root()
            || path
                .components()
                .any(|part| matches!(part, Component::Prefix(_)))
        {
            return Err("Study paths must be absolute or project-relative.".into());
        }
        root.join(path)
    } else {
        return Err("The captured project folder must be absolute.".into());
    };
    Ok(result)
}

fn no_link(metadata: &fs::Metadata) -> Result<(), String> {
    let mut linked = metadata.file_type().is_symlink();
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        linked |= metadata.file_attributes() & 0x400 != 0;
    }
    if linked {
        return Err(
            "Produced studies cannot pass through links, junctions or reparse points.".into(),
        );
    }
    Ok(())
}

fn reserve_directories(path: &Path) -> Result<Vec<File>, String> {
    #[cfg(not(windows))]
    return Err(format!(
        "Produced-study path reservation requires Windows: {}",
        path.display()
    ));
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        let mut directories = Vec::new();
        for directory in path.ancestors().collect::<Vec<_>>().into_iter().rev() {
            let before =
                fs::symlink_metadata(directory).map_err(|_| "The study folder is unavailable.")?;
            no_link(&before)?;
            if !before.is_dir() {
                return Err("The study folder is not a directory.".into());
            }
            let file = OpenOptions::new()
                .access_mode(0x81)
                .share_mode(3)
                .custom_flags(0x0220_0000)
                .open(directory)
                .map_err(|_| "Cannot reserve the study folder against replacement.")?;
            let opened = file
                .metadata()
                .map_err(|_| "Cannot inspect the study folder handle.")?;
            no_link(&opened)?;
            if !opened.is_dir() {
                return Err("The study folder changed during reservation.".into());
            }
            directories.push(file);
        }
        Ok(directories)
    }
}

fn owned_root(db: &Database, owner: &ProducedBrandStudyOwner) -> Result<OwnedRoot, String> {
    for value in [
        &owner.run_id,
        &owner.request_id,
        &owner.project_id,
        &owner.thread_id,
    ] {
        identity(value)?;
    }
    if let Some(profile) = &owner.provider_profile_id {
        identity(profile)?;
    }
    let run = db
        .request_run(&owner.request_id)
        .map_err(|_| "Cannot inspect the originating study run.")?
        .ok_or("The originating study request has no recorded run.")?;
    if run.id != owner.run_id
        || run.request_id.as_deref() != Some(&owner.request_id)
        || run.project_id.as_deref() != Some(&owner.project_id)
        || run.thread_id != owner.thread_id
        || run.provider_profile_id != owner.provider_profile_id
    {
        return Err(
            "The produced study belongs to a different request, project, conversation or provider."
                .into(),
        );
    }
    if run.status != "completed" {
        return Err(
            "Wait for the originating study run to complete successfully before reviewing it."
                .into(),
        );
    }
    let thread: bool = db
        .conn
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM threads WHERE id=?1)",
            params![owner.thread_id],
            |row| row.get(0),
        )
        .map_err(|_| "Cannot inspect the originating conversation.")?;
    if !thread {
        return Err("The originating study conversation was removed.".into());
    }
    let project: Option<(Option<String>, String)> = db.conn.query_row(
        "SELECT project_id,data FROM workspace_records WHERE kind='project' AND id=?1 AND length(CAST(data AS BLOB))<=2000000",
        params![owner.project_id], |row| Ok((row.get(0)?, row.get(1)?)))
        .optional().map_err(|_| "Cannot inspect the study project.")?;
    let (parent, project) = project.ok_or("The originating study project is unavailable.")?;
    let project: Value =
        serde_json::from_str(&project).map_err(|_| "The study project is unreadable.")?;
    if parent.is_some() || project["id"].as_str() != Some(&owner.project_id) {
        return Err("The study project ownership is inconsistent.".into());
    }
    let captured: Vec<String> = {
        let mut statement = db.conn.prepare("SELECT detail FROM run_events WHERE run_id=?1 AND status='queued' AND json_type(detail,'$.heard')='text' AND length(CAST(detail AS BLOB))<=2000000 ORDER BY sequence LIMIT 2")
            .map_err(|_| "Cannot inspect the study's captured context.")?;
        let rows = statement
            .query_map(params![owner.run_id], |row| row.get(0))
            .map_err(|_| "Cannot inspect the study's captured context.")?;
        rows.collect::<rusqlite::Result<Vec<_>>>()
            .map_err(|_| "Cannot read the study's captured context.")?
    };
    if captured.len() != 1 {
        return Err("The study has no unambiguous captured originating context.".into());
    }
    let captured: Value = serde_json::from_str(&captured[0])
        .map_err(|_| "The study's captured context is unreadable.")?;
    if captured["request_id"].as_str() != Some(&owner.request_id)
        || captured["thread_id"].as_str() != Some(&owner.thread_id)
        || captured["project_id"].as_str() != Some(&owner.project_id)
        || captured["provider_profile_id"].as_str() != owner.provider_profile_id.as_deref()
        || captured["project"]["id"].as_str() != Some(&owner.project_id)
    {
        return Err("The study's captured context does not match its originating request.".into());
    }
    let requested = checked_path(&owner.project_root, None)?;
    let mut directories = reserve_directories(&requested)?;
    let canonical = requested
        .canonicalize()
        .map_err(|_| "The captured study folder is unavailable.")?;
    for raw in [
        project["rootPath"].as_str(),
        captured["project"]["rootPath"].as_str(),
    ] {
        let path = checked_path(
            raw.ok_or("The study project no longer has its captured folder.")?,
            None,
        )?;
        directories.extend(reserve_directories(&path)?);
        if path
            .canonicalize()
            .map_err(|_| "The study project folder is unavailable.")?
            != canonical
        {
            return Err("The study project folder changed after the request was captured.".into());
        }
    }
    Ok(OwnedRoot {
        canonical,
        _directories: directories,
    })
}

fn recorded_writes(db: &Database, run_id: &str) -> Result<Vec<RecordedWrite>, String> {
    let mut statement = db.conn.prepare(
        "SELECT a.id,json_extract(a.args,'$.path'),json_extract(a.outcome,'$.path'),json_extract(a.outcome,'$.name'),json_extract(a.outcome,'$.bytes'),r.id,r.path,length(r.after_bytes),CAST(json_extract(a.args,'$.content') AS BLOB)=r.after_bytes
         FROM run_actions a JOIN inverse_receipts r ON r.action_id=a.id AND r.run_id=a.run_id
         WHERE a.run_id=?1 AND a.tool_name='fs.write' AND a.status='completed' AND a.reconcile_required=0
           AND json_extract(a.outcome,'$.status')='written' AND COALESCE(json_extract(a.outcome,'$.isError'),0)=0
           AND r.status='valid' AND r.operation='write' AND r.source IS NULL
         ORDER BY a.rowid,r.rowid LIMIT 257")
        .map_err(|_| "Cannot inspect the recorded study writes.")?;
    let rows = statement
        .query_map(params![run_id], |row| {
            Ok(RecordedWrite {
                action_id: row.get(0)?,
                argument_path: row.get(1)?,
                outcome_path: row.get(2)?,
                name: row.get(3)?,
                bytes: row.get(4)?,
                receipt_id: row.get(5)?,
                receipt_path: row.get(6)?,
                receipt_bytes: row.get(7)?,
                content_matches_receipt: row.get(8)?,
            })
        })
        .map_err(|_| "The study write journal is unreadable.")?;
    let writes = rows
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|_| "The study write journal is inconsistent.")?;
    if writes.len() > MAX_ACTIONS {
        return Err("The originating run exceeds the study action inspection limit.".into());
    }
    let mut ids = HashSet::new();
    if writes.iter().any(|write| !ids.insert(&write.action_id)) {
        return Err("The study has ambiguous duplicate write receipts.".into());
    }
    Ok(writes)
}

fn write_path(write: &RecordedWrite, root: &Path) -> Result<PathBuf, String> {
    let receipt = checked_path(&write.receipt_path, None)?;
    let outcome = checked_path(&write.outcome_path, None)?;
    let argument = checked_path(write.argument_path.trim(), Some(root))?;
    if !receipt.starts_with(root)
        && receipt
            .canonicalize()
            .ok()
            .is_none_or(|path| !path.starts_with(root))
    {
        return Err("A recorded study write escapes the captured project folder.".into());
    }
    let mut directories = Vec::new();
    for recorded in [&receipt, &outcome, &argument] {
        let parent = recorded
            .parent()
            .ok_or("The recorded study file has no folder.")?;
        directories.extend(reserve_directories(parent)?);
        no_link(
            &fs::symlink_metadata(recorded).map_err(|_| "A recorded study file is unavailable.")?,
        )?;
    }
    let path = receipt
        .canonicalize()
        .map_err(|_| "A recorded study file is unavailable.")?;
    if !path.starts_with(root)
        || outcome.canonicalize().ok().as_ref() != Some(&path)
        || argument.canonicalize().ok().as_ref() != Some(&path)
        || path.file_name().and_then(|name| name.to_str()) != Some(&write.name)
    {
        return Err("The study's recorded path, result and receipt disagree.".into());
    }
    Ok(path)
}

/// List only journal-backed manifest candidates; no directory enumeration.
pub fn list_produced_brand_studies(
    db: &Database,
    owner: &ProducedBrandStudyOwner,
) -> Result<Vec<ProducedBrandStudyCandidate>, String> {
    let root = owned_root(db, owner)?;
    let writes = recorded_writes(db, &owner.run_id)?;
    let mut candidates = Vec::new();
    for write in writes.iter().filter(|write| write.name == MANIFEST_NAME) {
        if write.bytes <= 0
            || write.bytes as usize > MAX_MANIFEST
            || write.bytes != write.receipt_bytes
            || !write.content_matches_receipt
        {
            return Err(
                "The recorded identity manifest exceeds its bound or disagrees with its receipt."
                    .into(),
            );
        }
        let path = write_path(write, &root.canonical)?;
        candidates.push(ProducedBrandStudyCandidate {
            manifest_action_id: write.action_id.clone(),
            relative_path: path
                .strip_prefix(&root.canonical)
                .map_err(|_| "The study is outside its project.")?
                .to_string_lossy()
                .replace('\\', "/"),
        });
        if candidates.len() > MAX_CANDIDATES {
            return Err("This run has more than 32 produced identity studies; review a smaller originating run.".into());
        }
    }
    // Recheck native ownership after all path inspection, before returning data.
    let _ = owned_root(db, owner)?;
    Ok(candidates)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ManifestSet {
    background: String,
    symbol: String,
    wordmark: String,
    horizontal_lockup: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ManifestVariants {
    primary: ManifestSet,
    reverse: Option<ManifestSet>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ManifestProvenance {
    kind: String,
    source: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Manifest {
    format: String,
    version: u32,
    name: String,
    rationale: String,
    provenance: ManifestProvenance,
    variants: ManifestVariants,
}

fn master_names(bytes: &[u8]) -> Result<Vec<String>, String> {
    let manifest: Manifest = serde_json::from_slice(bytes)
        .map_err(|_| "The produced identity manifest has an unsupported or unreadable schema.")?;
    let bounded_text =
        |value: &str, max| !value.trim().is_empty() && value.trim().chars().count() <= max;
    if manifest.format != "friday-identity-study"
        || manifest.version != 1
        || !bounded_text(&manifest.name, 160)
        || !bounded_text(&manifest.rationale, 2000)
        || !matches!(manifest.provenance.kind.as_str(), "authored" | "generated")
        || !bounded_text(&manifest.provenance.source, 500)
    {
        return Err("The produced identity manifest has invalid metadata.".into());
    }
    let mut names = Vec::new();
    let mut unique = HashSet::new();
    let mut backgrounds = HashSet::new();
    for set in std::iter::once(&manifest.variants.primary).chain(manifest.variants.reverse.as_ref())
    {
        if set.background.len() != 7
            || !set.background.starts_with('#')
            || !set.background[1..].bytes().all(|ch| ch.is_ascii_hexdigit())
            || !backgrounds.insert(set.background.to_ascii_lowercase())
        {
            return Err(
                "The study needs distinct approved primary/reverse background colors.".into(),
            );
        }
        for name in [&set.symbol, &set.wordmark, &set.horizontal_lockup] {
            plain_name(name)?;
            if name.chars().count() < 5
                || name.chars().count() > 180
                || !name.to_ascii_lowercase().ends_with(".svg")
                || !unique.insert(name.to_lowercase())
            {
                return Err(
                    "Each study role requires a distinct plain SVG sibling filename.".into(),
                );
            }
            names.push(name.clone());
        }
    }
    Ok(names)
}

#[derive(Debug, PartialEq, Eq)]
struct FileIdentity {
    volume: u32,
    index: u64,
}

fn file_identity(file: &File) -> Result<FileIdentity, String> {
    #[cfg(windows)]
    {
        use std::os::windows::io::AsRawHandle;
        use windows::Win32::Foundation::HANDLE;
        use windows::Win32::Storage::FileSystem::{
            GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION,
        };
        let mut info = BY_HANDLE_FILE_INFORMATION::default();
        unsafe { GetFileInformationByHandle(HANDLE(file.as_raw_handle()), &mut info) }
            .map_err(|_| "Windows cannot verify the produced study file identity.")?;
        if info.dwFileAttributes & (0x10 | 0x400) != 0 || info.nNumberOfLinks != 1 {
            return Err("Produced studies cannot use linked, reparse or aliased files.".into());
        }
        Ok(FileIdentity {
            volume: info.dwVolumeSerialNumber,
            index: (u64::from(info.nFileIndexHigh) << 32) | u64::from(info.nFileIndexLow),
        })
    }
    #[cfg(not(windows))]
    {
        let _ = file;
        Err("Produced-study file identity requires Windows.".into())
    }
}

struct ReservedRead {
    file: File,
    _directories: Vec<File>,
    identity: FileIdentity,
    bytes: Vec<u8>,
}

fn read_written(
    db: &Database,
    write: &RecordedWrite,
    path: &Path,
    cap: usize,
) -> Result<ReservedRead, String> {
    if write.bytes <= 0
        || write.bytes as usize > cap
        || write.bytes != write.receipt_bytes
        || !write.content_matches_receipt
    {
        return Err(
            "A produced study file exceeds its byte bound or disagrees with its journal receipt."
                .into(),
        );
    }
    let directories = reserve_directories(path.parent().ok_or("The study file has no folder.")?)?;
    let metadata = fs::symlink_metadata(path).map_err(|_| "A produced study file is missing.")?;
    no_link(&metadata)?;
    if !metadata.is_file() || metadata.len() != write.bytes as u64 {
        return Err("A produced study file changed after its recorded write.".into());
    }
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        options.share_mode(1).custom_flags(0x0020_0000);
    }
    let mut file = options
        .open(path)
        .map_err(|_| "Cannot reserve the produced study file for read-only review.")?;
    let identity = file_identity(&file)?;
    let mut bytes = Vec::new();
    file.by_ref()
        .take(cap as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "Cannot read the produced study file.")?;
    let expected: Vec<u8> = db.conn.query_row("SELECT after_bytes FROM inverse_receipts WHERE id=?1 AND status='valid' AND operation='write' AND length(after_bytes)>0 AND length(after_bytes)<=?2", params![write.receipt_id, cap as i64], |row| row.get(0))
        .map_err(|_| "The produced study write receipt is unavailable or oversized.")?;
    if bytes.len() != write.bytes as usize || bytes != expected || file_identity(&file)? != identity
    {
        return Err(
            "A produced study file no longer matches the originating run's exact written bytes."
                .into(),
        );
    }
    Ok(ReservedRead {
        file,
        _directories: directories,
        identity,
        bytes,
    })
}

/// Resolve only the explicitly selected journal candidate, without adopting or writing.
pub fn resolve_produced_brand_study(
    db: &Database,
    request: &ProducedBrandStudyRequest,
) -> Result<ProducedBrandStudy, String> {
    identity(&request.manifest_action_id)?;
    let root = owned_root(db, &request.owner)?;
    let writes = recorded_writes(db, &request.owner.run_id)?;
    let manifest = writes
        .iter()
        .find(|write| write.action_id == request.manifest_action_id && write.name == MANIFEST_NAME)
        .ok_or("The selected study is not a successful recorded manifest write in this run.")?;
    let path = write_path(manifest, &root.canonical)?;
    let directory = path
        .parent()
        .ok_or("The produced study has no sibling folder.")?;
    let mut reads = vec![(
        MANIFEST_NAME.to_string(),
        "application/json",
        read_written(db, manifest, &path, MAX_MANIFEST)?,
    )];
    let names = master_names(&reads[0].2.bytes)?;
    for name in names {
        let target = directory.join(&name);
        let write = writes.iter().rev().find(|write| {
            write.name == name && checked_path(&write.receipt_path, None).ok().and_then(|path| path.canonicalize().ok()).as_ref() == Some(&target)
        }).ok_or("An identity master has no successful sibling write receipt from the originating run.")?;
        if write_path(write, &root.canonical)? != target {
            return Err("An identity master does not match its recorded sibling path.".into());
        }
        let read = read_written(db, write, &target, MAX_MASTER)?;
        if reads
            .iter()
            .any(|(_, _, previous)| previous.identity == read.identity)
        {
            return Err("Each identity master must have a distinct original file identity.".into());
        }
        reads.push((name, "image/svg+xml", read));
    }
    let _ = owned_root(db, &request.owner)?;
    let mut files = Vec::new();
    for (name, mime, read) in &reads {
        if file_identity(&read.file)? != read.identity {
            return Err("A produced study file changed while preparing its review.".into());
        }
        files.push(ProducedBrandStudyFile {
            name: name.clone(),
            mime: (*mime).into(),
            sha256: Sha256::digest(&read.bytes)
                .iter()
                .map(|byte| format!("{byte:02x}"))
                .collect(),
            bytes: read.bytes.clone(),
        });
    }
    Ok(ProducedBrandStudy {
        owner: request.owner.clone(),
        manifest_action_id: request.manifest_action_id.clone(),
        canonical_project_root: root.canonical.to_string_lossy().into_owned(),
        manifest_path: path.to_string_lossy().into_owned(),
        files,
    })
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use crate::memory::runs::{now_ms, RunRecord, RunStatus};
    use serde_json::json;

    const SVG: &str = "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 10 10\"><path d=\"M0 0h10v10H0z\"/></svg>";

    struct Fixture {
        db: Database,
        root: PathBuf,
        owner: ProducedBrandStudyOwner,
    }

    impl Fixture {
        fn new() -> Self {
            let root = std::env::temp_dir()
                .join(format!("friday-produced-study-{}", uuid::Uuid::now_v7()));
            fs::create_dir(&root).unwrap();
            let db = Database::open_in_memory().unwrap();
            db.ensure_thread_exists("study-thread", "Produced study fixture")
                .unwrap();
            let project = json!({"id":"study-project","name":"Study fixture","rootPath":root.to_string_lossy()});
            db.workspace_save("project", &project).unwrap();
            let owner = ProducedBrandStudyOwner {
                run_id: uuid::Uuid::now_v7().to_string(),
                request_id: uuid::Uuid::now_v7().to_string(),
                project_id: "study-project".into(),
                thread_id: "study-thread".into(),
                provider_profile_id: Some("local-fixture-profile".into()),
                project_root: root.to_string_lossy().into_owned(),
            };
            db.create_run(&RunRecord {
                id: owner.run_id.clone(),
                request_id: Some(owner.request_id.clone()),
                thread_id: owner.thread_id.clone(),
                project_id: Some(owner.project_id.clone()),
                provider_profile_id: owner.provider_profile_id.clone(),
                utterance: "Produce an identity study".into(),
                status: "queued".into(),
                created_at: now_ms(),
                updated_at: now_ms(),
            })
            .unwrap();
            db.run_event(&owner.run_id, None, RunStatus::Queued, json!({"heard":"Produce an identity study","request_id":owner.request_id,"thread_id":owner.thread_id,"project_id":owner.project_id,"provider_profile_id":owner.provider_profile_id,"project":project})).unwrap();
            Self { db, root, owner }
        }

        fn write(&self, relative: &str, content: &str) -> String {
            let path = self.root.join(relative);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            let args = json!({"path":path.to_string_lossy(),"content":content});
            let id = self
                .db
                .plan_action(&self.owner.run_id, "fs.write", &args, "Amber")
                .unwrap();
            self.db.action_status(&id, "running", None).unwrap();
            self.db
                .run_event(
                    &self.owner.run_id,
                    Some(&id),
                    RunStatus::Running,
                    json!({"tool":"fs.write"}),
                )
                .unwrap();
            let receipt = self
                .db
                .prepare_inverse(&self.owner.run_id, &id, "fs.write", &args)
                .unwrap()
                .unwrap();
            fs::write(&path, content).unwrap();
            self.db.finish_inverse(&receipt, true).unwrap();
            self.db.action_status(&id, "completed", Some(&json!({"status":"written","path":path.to_string_lossy(),"name":path.file_name().unwrap().to_string_lossy(),"bytes":content.len()}))).unwrap();
            id
        }

        fn complete(&self) {
            self.db
                .run_event(
                    &self.owner.run_id,
                    None,
                    RunStatus::Completed,
                    json!({"message":"Finished"}),
                )
                .unwrap();
        }

        fn study(&self, folder: &str, reverse: bool) -> ProducedBrandStudyRequest {
            let manifest = manifest(reverse);
            for name in master_names(manifest.to_string().as_bytes()).unwrap() {
                self.write(&format!("{folder}/{name}"), SVG);
            }
            let id = self.write(&format!("{folder}/{MANIFEST_NAME}"), &manifest.to_string());
            ProducedBrandStudyRequest {
                owner: self.owner.clone(),
                manifest_action_id: id,
            }
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            // This exact randomly allocated test directory is exclusively owned.
            let _ = fs::remove_dir_all(&self.root);
        }
    }

    fn manifest(reverse: bool) -> Value {
        let mut value = json!({"format":"friday-identity-study","version":1,"name":"Fixture","rationale":"One shared construction.","provenance":{"kind":"generated","source":"Local test producer"},"variants":{"primary":{"background":"#eeeeee","symbol":"primary-symbol.svg","wordmark":"primary-wordmark.svg","horizontalLockup":"primary-lockup.svg"}}});
        if reverse {
            value["variants"]["reverse"] = json!({"background":"#111111","symbol":"reverse-symbol.svg","wordmark":"reverse-wordmark.svg","horizontalLockup":"reverse-lockup.svg"});
        }
        value
    }

    #[test]
    fn produced_study_resolves_original_bytes_hashes_and_both_master_counts_without_writes() {
        for reverse in [false, true] {
            let fixture = Fixture::new();
            let request = fixture.study("output", reverse);
            fixture.complete();
            let changes = || {
                fixture
                    .db
                    .conn
                    .query_row("SELECT total_changes()", [], |row| row.get::<_, i64>(0))
                    .unwrap()
            };
            let before = changes();
            let candidates = list_produced_brand_studies(&fixture.db, &fixture.owner).unwrap();
            assert_eq!(candidates.len(), 1);
            assert_eq!(candidates[0].relative_path, "output/identity-study.json");
            let result = resolve_produced_brand_study(&fixture.db, &request).unwrap();
            assert_eq!(result.files.len(), if reverse { 7 } else { 4 });
            assert_eq!(
                result.files[0].bytes,
                manifest(reverse).to_string().as_bytes()
            );
            for file in &result.files {
                assert_eq!(
                    file.bytes,
                    fs::read(fixture.root.join("output").join(&file.name)).unwrap()
                );
                assert_eq!(file.sha256, format!("{:x}", Sha256::digest(&file.bytes)));
            }
            assert_eq!(changes(), before);
            let encoded = serde_json::to_value(&result).unwrap();
            assert_eq!(encoded["runId"], fixture.owner.run_id);
            assert!(encoded.get("owner").is_none());
            let decoded: ProducedBrandStudyRequest = serde_json::from_value(json!({"runId":fixture.owner.run_id,"requestId":fixture.owner.request_id,"projectId":fixture.owner.project_id,"threadId":fixture.owner.thread_id,"providerProfileId":fixture.owner.provider_profile_id,"projectRoot":fixture.owner.project_root,"manifestActionId":request.manifest_action_id})).unwrap();
            assert_eq!(decoded.manifest_action_id, request.manifest_action_id);
        }
    }

    #[test]
    fn produced_study_lists_only_journaled_manifests_and_requires_explicit_candidate() {
        let fixture = Fixture::new();
        let a = fixture.study("first", false);
        let b = fixture.study("second", true);
        fs::create_dir(fixture.root.join("unrecorded")).unwrap();
        fs::write(
            fixture.root.join("unrecorded/identity-study.json"),
            manifest(false).to_string(),
        )
        .unwrap();
        fixture.complete();
        assert_eq!(
            list_produced_brand_studies(&fixture.db, &fixture.owner)
                .unwrap()
                .len(),
            2
        );
        assert_eq!(
            resolve_produced_brand_study(&fixture.db, &a)
                .unwrap()
                .files
                .len(),
            4
        );
        assert_eq!(
            resolve_produced_brand_study(&fixture.db, &b)
                .unwrap()
                .files
                .len(),
            7
        );
        let mut invalid = a;
        invalid.manifest_action_id = "path-from-model-prose".into();
        assert!(resolve_produced_brand_study(&fixture.db, &invalid).is_err());
    }

    #[test]
    fn produced_study_rejects_every_foreign_owner_and_noncompleted_status() {
        let fixture = Fixture::new();
        let request = fixture.study("output", false);
        fixture.complete();
        for field in 0..6 {
            let mut wrong = request.clone();
            match field {
                0 => wrong.owner.run_id.push('x'),
                1 => wrong.owner.request_id.push('x'),
                2 => wrong.owner.project_id.push('x'),
                3 => wrong.owner.thread_id.push('x'),
                4 => wrong.owner.provider_profile_id = None,
                _ => {
                    wrong.owner.project_root = fixture
                        .root
                        .join("elsewhere")
                        .to_string_lossy()
                        .into_owned()
                }
            }
            assert!(list_produced_brand_studies(&fixture.db, &wrong.owner).is_err());
            assert!(resolve_produced_brand_study(&fixture.db, &wrong).is_err());
        }
        for status in [
            "queued",
            "running",
            "awaiting_confirmation",
            "cancelled",
            "failed",
            "interrupted",
        ] {
            fixture
                .db
                .conn
                .execute(
                    "UPDATE runs SET status=?1 WHERE id=?2",
                    params![status, fixture.owner.run_id],
                )
                .unwrap();
            assert!(list_produced_brand_studies(&fixture.db, &fixture.owner).is_err());
            assert!(resolve_produced_brand_study(&fixture.db, &request).is_err());
        }
    }

    #[test]
    fn produced_study_rejects_changed_project_capture_and_removed_conversation() {
        for change in 0..4 {
            let fixture = Fixture::new();
            let request = fixture.study("output", false);
            fixture.complete();
            match change {
                0 => {
                    fixture.db.workspace_save("project", &json!({"id":"study-project","name":"Moved","rootPath":std::env::temp_dir().to_string_lossy()})).unwrap();
                }
                1 => {
                    fixture.db.conn.execute("UPDATE run_events SET detail=json_set(detail,'$.project.rootPath',?1) WHERE run_id=?2 AND status='queued'", params![std::env::temp_dir().to_string_lossy(), fixture.owner.run_id]).unwrap();
                }
                2 => {
                    fixture.db.conn.execute("UPDATE run_events SET detail=json_set(detail,'$.request_id','different') WHERE run_id=?1 AND status='queued'", params![fixture.owner.run_id]).unwrap();
                }
                _ => {
                    fixture
                        .db
                        .conn
                        .execute(
                            "DELETE FROM threads WHERE id=?1",
                            params![fixture.owner.thread_id],
                        )
                        .unwrap();
                }
            }
            assert!(resolve_produced_brand_study(&fixture.db, &request).is_err());
        }
    }

    #[test]
    fn produced_study_rejects_failed_refused_interrupted_and_receiptless_writes() {
        for field in 0..6 {
            let fixture = Fixture::new();
            let request = fixture.study("output", false);
            fixture.complete();
            match field {
                0 => {
                    fixture
                        .db
                        .conn
                        .execute(
                            "UPDATE run_actions SET status='failed' WHERE id=?1",
                            params![request.manifest_action_id],
                        )
                        .unwrap();
                }
                1 => {
                    fixture
                        .db
                        .conn
                        .execute(
                            "UPDATE run_actions SET status='refused' WHERE id=?1",
                            params![request.manifest_action_id],
                        )
                        .unwrap();
                }
                2 => {
                    fixture
                        .db
                        .conn
                        .execute(
                            "UPDATE run_actions SET reconcile_required=1 WHERE id=?1",
                            params![request.manifest_action_id],
                        )
                        .unwrap();
                }
                3 => {
                    fixture
                        .db
                        .conn
                        .execute(
                            "UPDATE inverse_receipts SET status='undone' WHERE action_id=?1",
                            params![request.manifest_action_id],
                        )
                        .unwrap();
                }
                4 => {
                    fixture.db.conn.execute("UPDATE run_actions SET outcome=json_set(outcome,'$.status','failed') WHERE id=?1", params![request.manifest_action_id]).unwrap();
                }
                _ => {
                    fixture.db.conn.execute("UPDATE run_actions SET outcome=json_set(outcome,'$.isError',json('true')) WHERE id=?1", params![request.manifest_action_id]).unwrap();
                }
            }
            assert!(list_produced_brand_studies(&fixture.db, &fixture.owner)
                .unwrap()
                .is_empty());
            assert!(resolve_produced_brand_study(&fixture.db, &request).is_err());
        }
    }

    #[test]
    fn produced_study_requires_same_run_journal_receipts_for_every_sibling() {
        for change in 0..3 {
            let fixture = Fixture::new();
            let request = fixture.study("output", false);
            fixture.complete();
            match change {
                0 => {
                    fixture.db.conn.execute("UPDATE inverse_receipts SET status='failed' WHERE path LIKE '%primary-symbol.svg'", []).unwrap();
                }
                1 => {
                    fixture.db.conn.execute("UPDATE run_actions SET status='failed' WHERE json_extract(args,'$.path') LIKE '%primary-symbol.svg'", []).unwrap();
                }
                _ => {
                    fixture.db.conn.execute("UPDATE run_actions SET args=json_set(args,'$.content','tampered receipt source') WHERE json_extract(args,'$.path') LIKE '%primary-symbol.svg'", []).unwrap();
                }
            }
            assert!(resolve_produced_brand_study(&fixture.db, &request).is_err());
        }
    }

    #[test]
    fn produced_study_rejects_missing_and_same_length_tampered_bytes() {
        for name in [MANIFEST_NAME, "primary-symbol.svg"] {
            for missing in [false, true] {
                let fixture = Fixture::new();
                let request = fixture.study("output", false);
                fixture.complete();
                let path = fixture.root.join("output").join(name);
                if missing {
                    fs::remove_file(path).unwrap();
                } else {
                    let mut bytes = fs::read(&path).unwrap();
                    bytes[0] ^= 1;
                    fs::write(path, bytes).unwrap();
                }
                assert!(resolve_produced_brand_study(&fixture.db, &request).is_err());
            }
        }
    }

    #[test]
    fn produced_study_rejects_manifest_traversal_aliases_duplicates_and_partial_reverse() {
        for name in [
            "../outside.svg",
            "folder/source.svg",
            "C:\\outside.svg",
            "source.svg:stream",
            "source.svg.",
            "NUL.svg",
            "primary-wordmark.svg",
            "PRIMARY-WORDMARK.SVG",
        ] {
            let mut value = manifest(false);
            value["variants"]["primary"]["symbol"] = json!(name);
            assert!(
                master_names(value.to_string().as_bytes()).is_err(),
                "{name}"
            );
        }
        let mut value = manifest(true);
        value["variants"]["reverse"]
            .as_object_mut()
            .unwrap()
            .remove("wordmark");
        assert!(master_names(value.to_string().as_bytes()).is_err());
        assert!(checked_path(
            "output/../identity-study.json",
            Some(Path::new("C:/project"))
        )
        .is_err());
        assert!(checked_path("C:identity-study.json", Some(Path::new("C:/project"))).is_err());
    }

    #[test]
    fn produced_study_enforces_manifest_and_master_byte_bounds() {
        for (name, size) in [
            (MANIFEST_NAME, MAX_MANIFEST + 1),
            ("primary-symbol.svg", MAX_MASTER + 1),
        ] {
            let fixture = Fixture::new();
            let mut request = fixture.study("output", false);
            let replacement = fixture.write(&format!("output/{name}"), &"x".repeat(size));
            if name == MANIFEST_NAME {
                request.manifest_action_id = replacement;
            }
            fixture.complete();
            assert!(resolve_produced_brand_study(&fixture.db, &request).is_err());
        }
    }

    #[test]
    fn produced_study_bounds_candidates_and_rejects_duplicate_or_disagreeing_receipts() {
        let fixture = Fixture::new();
        for index in 0..=MAX_CANDIDATES {
            fixture.write(
                &format!("study-{index}/{MANIFEST_NAME}"),
                &manifest(false).to_string(),
            );
        }
        fixture.complete();
        assert!(list_produced_brand_studies(&fixture.db, &fixture.owner).is_err());
        for duplicate in [false, true] {
            let fixture = Fixture::new();
            let request = fixture.study("output", false);
            fixture.complete();
            if duplicate {
                fixture.db.conn.execute("INSERT INTO inverse_receipts SELECT ?1,run_id,action_id,operation,path,source,before_bytes,after_bytes,status FROM inverse_receipts WHERE action_id=?2", params![uuid::Uuid::now_v7().to_string(), request.manifest_action_id]).unwrap();
            } else {
                fixture
                    .db
                    .conn
                    .execute(
                        "UPDATE run_actions SET outcome=json_set(outcome,'$.path',?1) WHERE id=?2",
                        params![
                            fixture
                                .root
                                .join("output/primary-symbol.svg")
                                .to_string_lossy(),
                            request.manifest_action_id
                        ],
                    )
                    .unwrap();
            }
            assert!(resolve_produced_brand_study(&fixture.db, &request).is_err());
        }
    }

    #[test]
    fn produced_study_rejects_hardlinks_and_holds_read_reservations() {
        let fixture = Fixture::new();
        let request = fixture.study("output", false);
        fixture.complete();
        let target = fixture.root.join("output/primary-symbol.svg");
        fs::hard_link(&target, fixture.root.join("alias.svg")).unwrap();
        assert!(resolve_produced_brand_study(&fixture.db, &request).is_err());
        fs::remove_file(fixture.root.join("alias.svg")).unwrap();
        let writes = recorded_writes(&fixture.db, &fixture.owner.run_id).unwrap();
        let write = writes
            .iter()
            .find(|write| write.name == "primary-symbol.svg")
            .unwrap();
        let read = read_written(&fixture.db, write, &target, MAX_MASTER).unwrap();
        assert!(fs::write(&target, "blocked").is_err());
        assert!(fs::rename(target.parent().unwrap(), fixture.root.join("replaced")).is_err());
        drop(read);
        assert!(fs::write(&target, "now mutable").is_ok());
    }

    #[test]
    fn produced_study_rejects_directory_junctions_without_following_them() {
        use std::os::windows::fs::symlink_file;
        let fixture = Fixture::new();
        let request = fixture.study("output", false);
        fixture.complete();
        let original = fixture.root.join("output");
        let relocated = fixture.root.join("relocated");
        fs::rename(&original, &relocated).unwrap();
        let result = std::process::Command::new("cmd")
            .arg("/C")
            .arg("mklink")
            .arg("/J")
            .arg(&original)
            .arg(&relocated)
            .output()
            .unwrap();
        assert!(
            result.status.success(),
            "{}",
            String::from_utf8_lossy(&result.stderr)
        );
        assert!(resolve_produced_brand_study(&fixture.db, &request).is_err());
        fs::remove_dir(&original).unwrap();
        fs::rename(&relocated, &original).unwrap();
        // Symlink creation needs Developer Mode/admin; run it when supported.
        let target = original.join("primary-symbol.svg");
        fs::rename(&target, original.join("real-symbol.svg")).unwrap();
        if symlink_file(original.join("real-symbol.svg"), &target).is_ok() {
            assert!(resolve_produced_brand_study(&fixture.db, &request).is_err());
            fs::remove_file(&target).unwrap();
        }
    }

    #[test]
    fn produced_study_rejects_outside_project_manifest_even_with_valid_write_receipt() {
        let fixture = Fixture::new();
        let outside = Fixture::new();
        let request = fixture.study("output", false);
        fixture.complete();
        let outside_path = outside.root.join(MANIFEST_NAME);
        fs::write(&outside_path, manifest(false).to_string()).unwrap();
        fixture
            .db
            .conn
            .execute(
                "UPDATE inverse_receipts SET path=?1 WHERE action_id=?2",
                params![outside_path.to_string_lossy(), request.manifest_action_id],
            )
            .unwrap();
        fixture.db.conn.execute("UPDATE run_actions SET args=json_set(args,'$.path',?1),outcome=json_set(outcome,'$.path',?1) WHERE id=?2", params![outside_path.to_string_lossy(), request.manifest_action_id]).unwrap();
        assert!(list_produced_brand_studies(&fixture.db, &fixture.owner).is_err());
        assert!(resolve_produced_brand_study(&fixture.db, &request).is_err());
    }

    const PRODUCER_SOURCES: [(&str, &str); 7] = [
        (MANIFEST_NAME, include_str!("../../examples/brand-identity-studies/civic-assembly/import/identity-study.json")),
        ("primary-symbol.svg", include_str!("../../examples/brand-identity-studies/civic-assembly/import/primary-symbol.svg")),
        ("primary-wordmark.svg", include_str!("../../examples/brand-identity-studies/civic-assembly/import/primary-wordmark.svg")),
        ("primary-horizontal-lockup.svg", include_str!("../../examples/brand-identity-studies/civic-assembly/import/primary-horizontal-lockup.svg")),
        ("reverse-symbol.svg", include_str!("../../examples/brand-identity-studies/civic-assembly/import/reverse-symbol.svg")),
        ("reverse-wordmark.svg", include_str!("../../examples/brand-identity-studies/civic-assembly/import/reverse-wordmark.svg")),
        ("reverse-horizontal-lockup.svg", include_str!("../../examples/brand-identity-studies/civic-assembly/import/reverse-horizontal-lockup.svg")),
    ];

    fn configure_local_producer(root: &Path, agent: &crate::agent::AgentCore) {
        let steps = PRODUCER_SOURCES
            .iter()
            .map(|(name, content)| {
                json!({
                    "kind":"tool",
                    "tool":"fs.write",
                    "args":{"path":format!("produced/{name}"),"content":content}
                })
            })
            .collect::<Vec<_>>();
        let db = agent.db.lock().unwrap();
        db.workspace_save(
            "project",
            &json!({"id":"producer-project","name":"Actual local producer","rootPath":root.to_string_lossy()}),
        )
        .unwrap();
        db.workspace_save(
            "routine",
            &json!({"id":"producer-routine","name":"Write reviewed identity sources","projectId":"producer-project","steps":steps,"updatedAt":"2026-12-10T12:00:00Z"}),
        )
        .unwrap();
    }

    async fn dispatch_local_producer(
        agent: &crate::agent::AgentCore,
        root: &Path,
        request_id: &str,
    ) -> crate::agent::PendingPlan {
        use crate::agent::runs::RequestContext;

        agent
            .execute_request(
                "Produce the seven reviewed identity source files",
                "command",
                RequestContext {
                    request_id: Some(request_id.to_owned()),
                    thread_id: Some("producer-thread".into()),
                    project_id: Some("producer-project".into()),
                    expected_project_root: Some(root.to_string_lossy().into_owned()),
                    routine_id: Some("producer-routine".into()),
                    ..Default::default()
                },
            )
            .await
            .unwrap()
            .pending_plan
            .unwrap()
    }

    async fn confirm_local_producer(
        agent: &crate::agent::AgentCore,
        mut plan: crate::agent::PendingPlan,
    ) -> (crate::agent::PendingPlan, usize) {
        let mut confirmations = 0;
        loop {
            let (next, _) = agent.confirm_plan_explicit(&plan.id, true).await.unwrap();
            confirmations += 1;
            assert!(confirmations <= PRODUCER_SOURCES.len());
            plan = next;
            if plan.status != "awaiting_confirm" {
                return (plan, confirmations);
            }
        }
    }

    #[tokio::test]
    async fn produced_study_real_reviewed_local_producer_journals_and_resolves_exact_seven_files() {
        use crate::agent::AgentCore;
        use crate::providers::glm::GlmConfig;
        use std::sync::{Arc, Mutex};

        let scratch = Fixture::new();
        let agent = AgentCore::new(
            Arc::new(Mutex::new(Database::open_in_memory().unwrap())),
            GlmConfig::default(),
        );
        configure_local_producer(&scratch.root, &agent);
        let request_id = uuid::Uuid::now_v7().to_string();
        let plan = dispatch_local_producer(&agent, &scratch.root, &request_id).await;
        let (plan, confirmations) = confirm_local_producer(&agent, plan).await;
        assert_eq!(confirmations, PRODUCER_SOURCES.len());
        assert_eq!(plan.status, "done");

        let db = agent.db.lock().unwrap();
        let run = db.request_run(&request_id).unwrap().unwrap();
        assert_eq!(run.status, "completed");
        let owner = ProducedBrandStudyOwner {
            run_id: run.id,
            request_id,
            project_id: "producer-project".into(),
            thread_id: run.thread_id,
            provider_profile_id: run.provider_profile_id,
            project_root: scratch.root.to_string_lossy().into_owned(),
        };
        let candidates = list_produced_brand_studies(&db, &owner).unwrap();
        assert_eq!(candidates.len(), 1);
        let result = resolve_produced_brand_study(
            &db,
            &ProducedBrandStudyRequest {
                owner,
                manifest_action_id: candidates[0].manifest_action_id.clone(),
            },
        )
        .unwrap();
        assert_eq!(result.files.len(), PRODUCER_SOURCES.len());
        for (name, content) in PRODUCER_SOURCES {
            assert_eq!(
                result
                    .files
                    .iter()
                    .find(|file| file.name == name)
                    .unwrap()
                    .bytes,
                content.as_bytes()
            );
        }
        println!(
            "PRODUCED_STUDY_NATIVE_EVIDENCE {}",
            json!({
                "status":"passed", "producer":"AgentCore reviewed routine / actual fs.write",
                "confirmations":confirmations, "runStatus":run.status,
                "manifestActionId":result.manifest_action_id,
                "files":result.files.iter().map(|file| json!({"name":file.name,"bytes":file.bytes.len(),"sha256":file.sha256})).collect::<Vec<_>>()
            })
        );
        assert_eq!(
            db.conn
                .query_row(
                    "SELECT COUNT(*) FROM inverse_receipts WHERE run_id=?1 AND status='valid'",
                    params![result.owner.run_id],
                    |row| row.get::<_, usize>(0)
                )
                .unwrap(),
            PRODUCER_SOURCES.len()
        );
    }
}
