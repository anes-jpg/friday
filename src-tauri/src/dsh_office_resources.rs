//! Explicit Office resource acquisition. Only embedded archive pins can mint an
//! inventory; installed files and adjacent JSON never establish trust.
//!
//! The caller must hold its exclusive setup/use gate across this module and
//! `dsh_office::verify_runtime`. Windows publication is a short locked sequence
//! of rename/backup/promote operations with rollback, not an atomic directory
//! replacement. Previous directories are retained after successful repair.

use crate::dsh_office::{
    self, locked_directory, OfficePinnedFile, OfficeTrustedInventory, OFFICE_IDENTITY,
};
use base64::Engine;
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256, Sha512};
use std::collections::{BTreeMap, BTreeSet};
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::Notify;
use zip::read::HasZipMetadata;

const MANIFEST: &str = include_str!("../resources/dsh-office-downloads-v1.json");
const SOURCE_MANIFEST_SHA256: &str =
    "c683efdf7ebe13946d58c9139f900f39a9c384f0465371fd33dddb01894ece23";
const NODE_SHA256: &str = "4a191082e9706866830379d577d2cc8a50c776fcd9436a8d061b063ed0d9a0e3";
const ARCHIVES: &str = "office-archives-v1";
const TOTAL_ARTIFACTS: u32 = 21;
const MAX_ARCHIVE: u64 = 512 * 1024 * 1024;
const MAX_ARCHIVES: u64 = 768 * 1024 * 1024;
const MAX_FILE: u64 = 512 * 1024 * 1024;
const MAX_OUTPUT: u64 = 2 * 1024 * 1024 * 1024;
const MAX_DECODED: u64 = 3 * 1024 * 1024 * 1024;
const MAX_ENTRIES: usize = 25_000;
const MAX_METADATA: u64 = 16 * 1024;

#[derive(Default)]
pub(crate) struct OfficeResourceControl {
    cancelled: AtomicBool,
    wake: Notify,
}

impl OfficeResourceControl {
    pub(crate) fn cancel(&self) {
        self.cancelled.store(true, Ordering::Release);
        // One sequential network wait exists; retain a permit across the
        // check-to-wait race instead of relying on notify_waiters.
        self.wake.notify_one();
    }

    fn check(&self) -> Result<(), String> {
        if self.cancelled.load(Ordering::Acquire) {
            Err("Office setup was cancelled; previous resources were preserved.".into())
        } else {
            Ok(())
        }
    }

    async fn cancelled(&self) {
        if !self.cancelled.load(Ordering::Acquire) {
            self.wake.notified().await;
        }
    }
}

#[derive(Clone, Copy, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum OfficeResourcePhase {
    Inspecting,
    Downloading,
    Verifying,
    Extracting,
    Publishing,
    Complete,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct OfficeResourceProgress {
    pub phase: OfficeResourcePhase,
    pub artifact: Option<String>,
    pub completed_artifacts: u32,
    pub total_artifacts: u32,
    pub downloaded_bytes: u64,
    pub extracted_bytes: u64,
    pub message: String,
}

pub(crate) type OfficeResourceProgressCallback = Arc<dyn Fn(OfficeResourceProgress) + Send + Sync>;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Manifest {
    schema_version: u32,
    resource_identity: String,
    target: String,
    source_manifest_sha256: String,
    office: Vec<NpmPin>,
    node: NodePin,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NpmPin {
    name: String,
    version: String,
    url: String,
    integrity: String,
    directory: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct NodePin {
    version: String,
    url: String,
    bytes: u64,
    sha256: String,
    archive_root: String,
    executable: String,
    license: String,
}

#[derive(Clone)]
enum ArtifactKind {
    Npm { directory: String },
    Node { root: String },
}

#[derive(Clone)]
struct Artifact {
    name: String,
    url: String,
    cache_name: String,
    sha512: Option<Vec<u8>>,
    sha256: Option<String>,
    bytes: Option<u64>,
    kind: ArtifactKind,
}

fn artifacts() -> Result<Vec<Artifact>, String> {
    let manifest: Manifest =
        serde_json::from_str(MANIFEST).map_err(|_| "The embedded Office pins are invalid.")?;
    if manifest.schema_version != 1
        || manifest.resource_identity != OFFICE_IDENTITY
        || manifest.target != "win-x64"
        || manifest.source_manifest_sha256 != SOURCE_MANIFEST_SHA256
        || manifest.office.len() != 20
        || manifest.node.version != "22.23.5"
        || manifest.node.url != "https://nodejs.org/dist/v22.23.5/node-v22.23.5-win-x64.zip"
        || manifest.node.bytes != 35_630_346
        || manifest.node.sha256 != NODE_SHA256
        || manifest.node.archive_root != "node-v22.23.5-win-x64"
        || manifest.node.executable != "node/bin/node.exe"
        || manifest.node.license != "node/LICENSE"
    {
        return Err("The embedded Office resource identity differs from the reviewed pins.".into());
    }
    let mut names = BTreeSet::new();
    let mut result = Vec::with_capacity(TOTAL_ARTIFACTS as usize);
    for (index, pin) in manifest.office.into_iter().enumerate() {
        if pin.version.is_empty()
            || pin.directory != format!("node_modules/{}", pin.name)
            || safe_relative(&pin.directory).is_err()
            || !names.insert(pin.directory.to_lowercase())
        {
            return Err("The embedded Office package destinations are invalid.".into());
        }
        let url = reqwest::Url::parse(&pin.url).map_err(|_| "Invalid Office archive URL.")?;
        if url.scheme() != "https"
            || url.host_str() != Some("registry.npmjs.org")
            || !url.username().is_empty()
            || url.password().is_some()
            || url.port().is_some()
            || url.query().is_some()
            || url.fragment().is_some()
            || !url.path().ends_with(".tgz")
        {
            return Err("Office archives must use the exact embedded npm HTTPS URLs.".into());
        }
        let digest = base64::engine::general_purpose::STANDARD
            .decode(
                pin.integrity
                    .strip_prefix("sha512-")
                    .ok_or("Office archive lacks SHA-512.")?,
            )
            .map_err(|_| "Invalid Office archive SHA-512.")?;
        if digest.len() != 64 {
            return Err("Invalid Office archive SHA-512 length.".into());
        }
        result.push(Artifact {
            name: format!("{}@{}", pin.name, pin.version),
            url: pin.url,
            cache_name: format!("npm-{index:02}.tgz"),
            sha512: Some(digest),
            sha256: None,
            bytes: None,
            kind: ArtifactKind::Npm {
                directory: pin.directory,
            },
        });
    }
    result.push(Artifact {
        name: format!("Node.js {} (FRIDAY pin)", manifest.node.version),
        url: manifest.node.url,
        cache_name: "node-win-x64.zip".into(),
        sha512: None,
        sha256: Some(manifest.node.sha256),
        bytes: Some(manifest.node.bytes),
        kind: ArtifactKind::Node {
            root: manifest.node.archive_root,
        },
    });
    Ok(result)
}

fn report(
    callback: &OfficeResourceProgressCallback,
    phase: OfficeResourcePhase,
    artifact: Option<&str>,
    completed: usize,
    downloaded: u64,
    extracted: u64,
    message: &str,
) {
    callback(OfficeResourceProgress {
        phase,
        artifact: artifact.map(str::to_owned),
        completed_artifacts: completed as u32,
        total_artifacts: TOTAL_ARTIFACTS,
        downloaded_bytes: downloaded,
        extracted_bytes: extracted,
        message: message.into(),
    });
}

/// Only an explicitly reviewed native setup/repair command may call this.
/// The caller serializes setup/use; inspect and normal execution never download.
pub(crate) async fn acquire(
    resource_cache: &Path,
    repair: bool,
    control: Arc<OfficeResourceControl>,
    progress: OfficeResourceProgressCallback,
) -> Result<OfficeTrustedInventory, String> {
    if !cfg!(all(windows, target_arch = "x86_64")) {
        return Err("Pinned Office setup requires 64-bit Windows.".into());
    }
    control.check()?;
    let pins = artifacts()?;
    let (cache, _cache_locks) = locked_directory(resource_cache)?;
    let identity = cache.join(OFFICE_IDENTITY);
    if !identity
        .try_exists()
        .map_err(|_| "Cannot inspect the Office cache.")?
    {
        fs::create_dir(&identity).map_err(|_| "Cannot create the native Office cache.")?;
    }
    let (identity, _identity_locks) = locked_directory(&identity)?;
    report(
        &progress,
        OfficeResourcePhase::Inspecting,
        None,
        0,
        0,
        0,
        "Inspecting pinned Office resources.",
    );
    if !repair
        && identity
            .join("office")
            .try_exists()
            .map_err(|_| "Cannot inspect Office resources.")?
    {
        // The offline path re-derives pins; a marker or installed-side manifest
        // never upgrades arbitrary installation bytes into trusted resources.
        let inventory = trusted_inventory(&cache, &control)?;
        drop(dsh_office::verify_runtime(&cache, &inventory)?);
        report(
            &progress,
            OfficeResourcePhase::Complete,
            None,
            pins.len(),
            0,
            inventory.files.iter().map(|file| file.bytes).sum(),
            "Existing Office resources passed offline archive and runtime verification.",
        );
        return Ok(inventory);
    }
    if !repair
        && identity
            .join(ARCHIVES)
            .try_exists()
            .map_err(|_| "Cannot inspect Office archives.")?
    {
        return Err(
            "Office setup is incomplete. Use explicit Repair; existing bytes were preserved."
                .into(),
        );
    }
    for existing in [identity.join("office"), identity.join(ARCHIVES)] {
        if existing
            .try_exists()
            .map_err(|_| "Cannot inspect prior Office resources.")?
        {
            no_link(&existing)?;
        }
    }
    let mut stage = OwnedStage::new(&cache)?;
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(20))
        .timeout(Duration::from_secs(300))
        .build()
        .map_err(|_| "Cannot initialize the Office download client.")?;
    let mut downloaded = 0_u64;
    let mut staged_bytes = 0_u64;
    for (index, pin) in pins.iter().enumerate() {
        control.check()?;
        report(
            &progress,
            OfficeResourcePhase::Verifying,
            Some(&pin.name),
            index,
            downloaded,
            0,
            "Checking the prior FRIDAY-owned archive against its whole embedded pin.",
        );
        let prior_archives = identity.join(ARCHIVES);
        let reuse_pin = pin.clone();
        let reuse_control = control.clone();
        // Keep the owner inside the worker until all source/output handles have
        // closed, including when the caller stops awaiting this blocking task.
        let (next_stage, reused, next_staged_bytes) = tokio::task::spawn_blocking(move || {
            let reused = reuse_archive(
                &prior_archives,
                &reuse_pin,
                &mut stage,
                &reuse_control,
                &mut staged_bytes,
            )?;
            Ok::<_, String>((stage, reused, staged_bytes))
        })
        .await
        .map_err(|_| "Office archive reuse could not finish.")??;
        stage = next_stage;
        staged_bytes = next_staged_bytes;
        control.check()?;
        if reused {
            report(
                &progress,
                OfficeResourcePhase::Verifying,
                Some(&pin.name),
                index + 1,
                downloaded,
                0,
                "Reused an exact pinned archive from the prior FRIDAY-owned tree.",
            );
            continue;
        }
        let file = stage.new_archive(&pin.cache_name)?;
        download(
            &client,
            pin,
            file,
            &control,
            &progress,
            index,
            &mut downloaded,
            &mut staged_bytes,
        )
        .await?;
    }
    let check_control = control.clone();
    let check_progress = progress.clone();
    let (mut stage, inventory) = tokio::task::spawn_blocking(move || {
        let archives = stage.archives.clone();
        let inventory = derive_inventory(
            &archives,
            Some(&mut stage),
            &check_control,
            &check_progress,
            downloaded,
        )?;
        check_control.check()?;
        stage.write_marker()?;
        // The exact production verifier must accept the staged tree before any
        // installed path moves. Its execution locks are dropped before rename.
        drop(dsh_office::verify_runtime(&stage.root, &inventory)?);
        Ok::<_, String>((stage, inventory))
    })
    .await
    .map_err(|_| "Office resource verification could not finish.")??;
    control.check()?;
    report(
        &progress,
        OfficeResourcePhase::Publishing,
        None,
        pins.len(),
        downloaded,
        inventory.files.iter().map(|file| file.bytes).sum(),
        "Publishing the verified Office tree; previous resources remain recoverable.",
    );
    control.check()?;
    // Cancellation is checked before this small rename/rollback boundary. Do
    // not interrupt the middle of publication and leave half of a generation.
    stage.publish(&identity, repair)?;
    report(
        &progress,
        OfficeResourcePhase::Complete,
        None,
        pins.len(),
        downloaded,
        inventory.files.iter().map(|file| file.bytes).sum(),
        "Office resources acquired. Runtime verification is required before use.",
    );
    Ok(inventory)
}

/// Only the previous FRIDAY-owned archive tree is eligible. Installation bytes,
/// arbitrary imports and package-manager caches never become an offline source.
/// A missing/corrupt regular archive is a cache miss; unsafe paths and failures
/// after the verified copy starts are fatal and leave the old generation alone.
fn reuse_archive(
    prior_archives: &Path,
    pin: &Artifact,
    stage: &mut OwnedStage,
    control: &OfficeResourceControl,
    staged_bytes: &mut u64,
) -> Result<bool, String> {
    control.check()?;
    match fs::symlink_metadata(prior_archives) {
        Ok(_) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(false),
        Err(_) => return Err("Cannot inspect the prior Office archive tree.".into()),
    }
    // These reservations, and the source file below, are scoped to this copy;
    // none survive into the later rename/rollback publication boundary.
    let (root, _source_locks) = locked_directory(prior_archives)?;
    let source_path = root.join(&pin.cache_name);
    let metadata = match fs::symlink_metadata(&source_path) {
        Ok(_) => no_link(&source_path)?,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(false),
        Err(_) => return Err("Cannot inspect the prior Office archive.".into()),
    };
    if !metadata.is_file() {
        return Err("Prior Office archive is not a regular file.".into());
    }
    if check_archive_size(pin, metadata.len(), &mut 0).is_err() {
        control.check()?;
        return Ok(false);
    }
    let mut input = open_read_locked(&source_path)?;
    let bytes = input
        .metadata()
        .map_err(|_| "Cannot inspect the reserved prior Office archive.")?
        .len();
    if check_archive_size(pin, bytes, &mut 0).is_err() {
        control.check()?;
        return Ok(false);
    }
    if !archive_integrity_matches(pin, &mut input, control)? {
        return Ok(false);
    }
    control.check()?;
    let mut next_staged_bytes = *staged_bytes;
    check_archive_size(pin, bytes, &mut next_staged_bytes)?;
    input
        .seek(SeekFrom::Start(0))
        .map_err(|_| "Cannot rewind the reserved prior Office archive.")?;
    let mut output = stage.new_archive(&pin.cache_name)?;
    copy_content(&mut input, bytes, Some(&mut output), control)?;
    output
        .sync_all()
        .map_err(|_| "Cannot finish saving the reused Office archive.")?;
    control.check()?;
    *staged_bytes = next_staged_bytes;
    Ok(true)
}

async fn download(
    client: &reqwest::Client,
    pin: &Artifact,
    mut file: File,
    control: &OfficeResourceControl,
    progress: &OfficeResourceProgressCallback,
    completed: usize,
    total: &mut u64,
    staged_bytes: &mut u64,
) -> Result<(), String> {
    report(
        progress,
        OfficeResourcePhase::Downloading,
        Some(&pin.name),
        completed,
        *total,
        0,
        "Downloading an exact pinned Office resource.",
    );
    let response = tokio::select! {
        biased;
        _ = control.cancelled() => return control.check(),
        response = client.get(&pin.url).header(reqwest::header::ACCEPT_ENCODING, "identity").send() => response.map_err(|_| "Office resource download failed.")?,
    };
    if response.status() != reqwest::StatusCode::OK
        || response.url().as_str() != pin.url
        || response
            .headers()
            .get(reqwest::header::CONTENT_ENCODING)
            .is_some_and(|value| value.as_bytes() != b"identity")
        || response.content_length().is_some_and(|bytes| {
            bytes > MAX_ARCHIVE || pin.bytes.is_some_and(|expected| expected != bytes)
        })
    {
        return Err(
            "The exact Office archive response was unavailable or changed; redirects are disabled."
                .into(),
        );
    }
    let mut stream = response.bytes_stream();
    let mut received = 0_u64;
    let mut last_report = *total;
    loop {
        let next = tokio::select! {
            biased;
            _ = control.cancelled() => return control.check(),
            chunk = stream.next() => chunk,
        };
        let Some(chunk) = next else { break };
        let chunk = chunk.map_err(|_| "Office resource download was interrupted.")?;
        for part in chunk.chunks(64 * 1024) {
            control.check()?;
            account_download_bytes(pin, part.len() as u64, &mut received, total, staged_bytes)?;
            file.write_all(part)
                .map_err(|_| "Cannot save the Office archive; check free disk space.")?;
        }
        if total.saturating_sub(last_report) >= 1024 * 1024 {
            report(
                progress,
                OfficeResourcePhase::Downloading,
                Some(&pin.name),
                completed,
                *total,
                0,
                "Downloading an exact pinned Office resource.",
            );
            last_report = *total;
        }
    }
    if received == 0 || pin.bytes.is_some_and(|bytes| received != bytes) {
        return Err("Office resource download was incomplete.".into());
    }
    file.sync_all()
        .map_err(|_| "Cannot finish saving the Office archive.")?;
    Ok(())
}

fn account_download_bytes(
    pin: &Artifact,
    bytes: u64,
    received: &mut u64,
    downloaded: &mut u64,
    staged: &mut u64,
) -> Result<(), String> {
    let next_received = received
        .checked_add(bytes)
        .ok_or("Office archive overflow.")?;
    let next_downloaded = downloaded
        .checked_add(bytes)
        .ok_or("Office download overflow.")?;
    let next_staged = staged
        .checked_add(bytes)
        .ok_or("Office staged archive overflow.")?;
    if next_received > MAX_ARCHIVE
        || next_received > pin.bytes.unwrap_or(MAX_ARCHIVE)
        || next_downloaded > MAX_ARCHIVES
        || next_staged > MAX_ARCHIVES
    {
        return Err("Office download exceeded its cumulative resource limit.".into());
    }
    *received = next_received;
    *downloaded = next_downloaded;
    *staged = next_staged;
    Ok(())
}

/// Offline revalidation always starts from whole cached artifacts hashed against
/// embedded pins, never from a JSON inventory beside an installed executable.
pub(crate) fn trusted_inventory(
    resource_cache: &Path,
    control: &OfficeResourceControl,
) -> Result<OfficeTrustedInventory, String> {
    control.check()?;
    let (cache, _cache_locks) = locked_directory(resource_cache)?;
    let (archives, _archive_locks) = locked_directory(&cache.join(OFFICE_IDENTITY).join(ARCHIVES))?;
    let noop: OfficeResourceProgressCallback = Arc::new(|_| {});
    derive_inventory(&archives, None, control, &noop, 0)
}

fn verified_archives(
    root: &Path,
    control: &OfficeResourceControl,
    progress: &OfficeResourceProgressCallback,
    downloaded: u64,
) -> Result<Vec<(Artifact, File)>, String> {
    let pins = artifacts()?;
    let expected: BTreeSet<_> = pins.iter().map(|pin| pin.cache_name.as_str()).collect();
    let mut found = BTreeSet::new();
    for entry in fs::read_dir(root).map_err(|_| "Cannot inspect pinned Office archives.")? {
        control.check()?;
        let entry = entry.map_err(|_| "Cannot inspect an Office archive entry.")?;
        let name = entry
            .file_name()
            .into_string()
            .map_err(|_| "Office archive name is invalid.")?;
        if !expected.contains(name.as_str()) || !found.insert(name) {
            return Err("Office archive cache contains an unpinned entry.".into());
        }
    }
    if found.len() != pins.len() {
        return Err(
            "Pinned Office source archives are missing; explicit Repair is required.".into(),
        );
    }
    let mut total = 0_u64;
    let mut result = Vec::with_capacity(pins.len());
    for (index, pin) in pins.into_iter().enumerate() {
        control.check()?;
        let mut file = open_read_locked(&root.join(&pin.cache_name))?;
        let bytes = file
            .metadata()
            .map_err(|_| "Cannot inspect a pinned Office archive.")?
            .len();
        check_archive_size(&pin, bytes, &mut total)?;
        report(
            progress,
            OfficeResourcePhase::Verifying,
            Some(&pin.name),
            index,
            downloaded,
            0,
            "Verifying the whole archive before decoding any entry.",
        );
        verify_archive_integrity(&pin, &mut file, control)?;
        file.seek(SeekFrom::Start(0))
            .map_err(|_| "Cannot rewind the verified Office archive.")?;
        result.push((pin, file));
    }
    Ok(result)
}

fn check_archive_size(pin: &Artifact, bytes: u64, total: &mut u64) -> Result<(), String> {
    *total = total
        .checked_add(bytes)
        .filter(|sum| *sum <= MAX_ARCHIVES)
        .ok_or("Office archive set exceeds its size bound.")?;
    if bytes == 0 || bytes > MAX_ARCHIVE || pin.bytes.is_some_and(|size| bytes != size) {
        return Err("Office archive size differs from its pin or bound.".into());
    }
    Ok(())
}

fn verify_archive_integrity(
    pin: &Artifact,
    input: &mut impl Read,
    control: &OfficeResourceControl,
) -> Result<(), String> {
    if !archive_integrity_matches(pin, input, control)? {
        return Err("Office archive integrity failed; no archive contents were trusted.".into());
    }
    Ok(())
}

/// Only a digest mismatch is a cache miss. Cancellation and read/reservation
/// failures remain errors, so an inaccessible source never triggers a download.
fn archive_integrity_matches(
    pin: &Artifact,
    input: &mut impl Read,
    control: &OfficeResourceControl,
) -> Result<bool, String> {
    let mut sha256 = Sha256::new();
    let mut sha512 = Sha512::new();
    let mut buffer = [0_u8; 64 * 1024];
    loop {
        control.check()?;
        let count = input
            .read(&mut buffer)
            .map_err(|_| "Cannot hash an Office archive.")?;
        if count == 0 {
            break;
        }
        sha256.update(&buffer[..count]);
        sha512.update(&buffer[..count]);
    }
    let differs = pin
        .sha256
        .as_ref()
        .is_some_and(|expected| hex(&sha256.finalize()) != *expected)
        || pin
            .sha512
            .as_ref()
            .is_some_and(|expected| sha512.finalize().as_slice() != expected.as_slice());
    Ok(!differs)
}

#[derive(Default)]
struct Ledger {
    nodes: BTreeMap<String, (String, bool, bool)>,
    files: Vec<OfficePinnedFile>,
    output: u64,
    decoded: u64,
    entries: usize,
}

impl Ledger {
    fn entry(&mut self) -> Result<(), String> {
        self.entries = self
            .entries
            .checked_add(1)
            .filter(|count| *count <= MAX_ENTRIES)
            .ok_or("Office archives contain too many entries.")?;
        Ok(())
    }

    fn path(&mut self, path: &str, directory: bool) -> Result<(), String> {
        safe_relative(path)?;
        let parts: Vec<_> = path.split('/').collect();
        for index in 1..=parts.len() {
            let current = parts[..index].join("/");
            let key = current.to_lowercase();
            let final_entry = index == parts.len();
            let dir = !final_entry || directory;
            match self.nodes.get_mut(&key) {
                Some((original, was_dir, explicit)) => {
                    if *original != current || !*was_dir || !dir || (final_entry && *explicit) {
                        return Err("Office archive has duplicate case aliases or file/directory conflicts.".into());
                    }
                    if final_entry {
                        *explicit = true;
                    }
                }
                None => {
                    self.nodes.insert(key, (current, dir, final_entry));
                }
            }
            // Production verification also counts the root and completion marker.
            if self.nodes.len() >= MAX_ENTRIES - 1 {
                return Err("Office output exceeds its entry bound.".into());
            }
        }
        Ok(())
    }
}

fn derive_inventory(
    archives: &Path,
    mut stage: Option<&mut OwnedStage>,
    control: &OfficeResourceControl,
    progress: &OfficeResourceProgressCallback,
    downloaded: u64,
) -> Result<OfficeTrustedInventory, String> {
    let mut inputs = verified_archives(archives, control, progress, downloaded)?;
    let mut ledger = Ledger::default();
    for (index, (pin, file)) in inputs.iter_mut().enumerate() {
        control.check()?;
        report(
            progress,
            OfficeResourcePhase::Extracting,
            Some(&pin.name),
            index,
            downloaded,
            ledger.output,
            "Reading bounded entries from a fully verified archive.",
        );
        match &pin.kind {
            ArtifactKind::Npm { directory } => {
                extract_npm(file, directory, &mut ledger, stage.as_deref_mut(), control)?
            }
            ArtifactKind::Node { root } => {
                extract_node(file, root, &mut ledger, stage.as_deref_mut(), control)?
            }
        }
        report(
            progress,
            OfficeResourcePhase::Extracting,
            Some(&pin.name),
            index + 1,
            downloaded,
            ledger.output,
            "Verified resource entries are complete.",
        );
    }
    ledger
        .files
        .sort_by(|left, right| left.relative_path.cmp(&right.relative_path));
    Ok(OfficeTrustedInventory {
        resource_identity: OFFICE_IDENTITY.into(),
        files: ledger.files,
    })
}

struct BoundedReader<'a, R> {
    reader: R,
    count: u64,
    limit: u64,
    control: &'a OfficeResourceControl,
}

impl<R: Read> Read for BoundedReader<'_, R> {
    fn read(&mut self, bytes: &mut [u8]) -> std::io::Result<usize> {
        self.control.check().map_err(std::io::Error::other)?;
        let count = self.reader.read(bytes)?;
        self.count = self
            .count
            .checked_add(count as u64)
            .filter(|count| *count <= self.limit)
            .ok_or_else(|| {
                std::io::Error::other("Office decompression exceeds its cumulative bound.")
            })?;
        Ok(count)
    }
}

fn extract_npm(
    file: &mut File,
    target: &str,
    ledger: &mut Ledger,
    mut stage: Option<&mut OwnedStage>,
    control: &OfficeResourceControl,
) -> Result<(), String> {
    let decoder = flate2::read::GzDecoder::new(file);
    let bounded = BoundedReader {
        reader: decoder,
        count: 0,
        limit: MAX_DECODED.saturating_sub(ledger.decoded),
        control,
    };
    let mut archive = tar::Archive::new(bounded);
    let mut source = Ledger::default();
    let mut pending_path: Option<String> = None;
    for entry in archive
        .entries()
        .map_err(|_| "Cannot read the verified npm archive.")?
        .raw(true)
    {
        control.check()?;
        ledger.entry()?;
        let mut entry = entry.map_err(|_| "Invalid npm archive entry.")?;
        let kind = entry.header().entry_type();
        if kind == tar::EntryType::GNULongName || kind == tar::EntryType::XHeader {
            if entry.size() > MAX_METADATA || pending_path.is_some() {
                return Err("Office archive pathname metadata is oversized or ambiguous.".into());
            }
            let mut bytes = Vec::new();
            entry
                .read_to_end(&mut bytes)
                .map_err(|_| "Cannot read bounded archive metadata.")?;
            pending_path = if kind == tar::EntryType::GNULongName {
                let value = bytes
                    .strip_suffix(&[0])
                    .ok_or("Invalid GNU pathname record.")?;
                Some(
                    std::str::from_utf8(value)
                        .map_err(|_| "Invalid archive pathname encoding.")?
                        .to_owned(),
                )
            } else {
                pax_path(&bytes)?
            };
            continue;
        }
        if kind != tar::EntryType::Regular && kind != tar::EntryType::Directory {
            return Err(
                "Office archives cannot contain links, sparse entries, devices or special files."
                    .into(),
            );
        }
        let header_name = entry.path_bytes();
        let header_name = std::str::from_utf8(&header_name)
            .map_err(|_| "Office archive pathname is not UTF-8.")?;
        let path = pending_path
            .take()
            .unwrap_or_else(|| header_name.to_owned());
        let path = path.strip_suffix('/').unwrap_or(&path);
        source.path(path, kind == tar::EntryType::Directory)?;
        let relative = if path == "package" {
            None
        } else {
            Some(
                path.strip_prefix("package/")
                    .ok_or("Office npm entries must remain inside package/.")?,
            )
        };
        if relative.is_none() && kind != tar::EntryType::Directory {
            return Err("Office npm package root is not a directory.".into());
        }
        let destination =
            relative.map_or_else(|| target.to_owned(), |path| format!("{target}/{path}"));
        ledger.path(&destination, kind == tar::EntryType::Directory)?;
        if kind == tar::EntryType::Directory {
            if entry.size() != 0 {
                return Err("Office archive directory has content bytes.".into());
            }
            if let Some(stage) = stage.as_deref_mut() {
                stage.ensure_output_dir(&destination)?;
            }
        } else {
            let size = entry.size();
            record_file(
                &mut entry,
                &destination,
                size,
                ledger,
                stage.as_deref_mut(),
                control,
            )?;
        }
    }
    if pending_path.is_some() {
        return Err("Office archive ended with an unused pathname override.".into());
    }
    let mut bounded = archive.into_inner();
    let mut buffer = [0_u8; 64 * 1024];
    loop {
        let count = bounded
            .read(&mut buffer)
            .map_err(|_| "Office compressed stream exceeded its bound or failed integrity.")?;
        if count == 0 {
            break;
        }
        if buffer[..count].iter().any(|byte| *byte != 0) {
            return Err("Office tar stream contains trailing payload after its end marker.".into());
        }
    }
    ledger.decoded = ledger
        .decoded
        .checked_add(bounded.count)
        .filter(|sum| *sum <= MAX_DECODED)
        .ok_or("Office decompression bound exceeded.")?;
    Ok(())
}

fn pax_path(bytes: &[u8]) -> Result<Option<String>, String> {
    let mut remaining = bytes;
    let mut path = None;
    let mut fields = BTreeSet::new();
    while !remaining.is_empty() {
        let split = remaining
            .iter()
            .position(|byte| *byte == b' ')
            .ok_or("Invalid PAX record.")?;
        let length: usize = std::str::from_utf8(&remaining[..split])
            .map_err(|_| "Invalid PAX length.")?
            .parse()
            .map_err(|_| "Invalid PAX length.")?;
        if length <= split + 2 || length > remaining.len() || remaining[length - 1] != b'\n' {
            return Err("Office PAX record exceeds its declared extent.".into());
        }
        let value = std::str::from_utf8(&remaining[split + 1..length - 1])
            .map_err(|_| "Invalid PAX encoding.")?;
        let (key, value) = value.split_once('=').ok_or("Invalid PAX attribute.")?;
        if !fields.insert(key.to_owned()) || fields.len() > 32 {
            return Err("Duplicate or oversized PAX metadata.".into());
        }
        match key {
            "path" => {
                safe_relative(value.trim_end_matches('/'))?;
                path = Some(value.into());
            }
            "mtime" | "atime" | "ctime" | "uid" | "gid" | "uname" | "gname" => {}
            _ => return Err("Office PAX metadata requests unsupported archive semantics.".into()),
        }
        remaining = &remaining[length..];
    }
    Ok(path)
}

fn extract_node(
    file: &mut File,
    root: &str,
    ledger: &mut Ledger,
    mut stage: Option<&mut OwnedStage>,
    control: &OfficeResourceControl,
) -> Result<(), String> {
    let mut archive = zip::ZipArchive::new(file).map_err(|_| "Invalid pinned Node ZIP.")?;
    if archive.len() > MAX_ENTRIES {
        return Err("Node ZIP exceeds its entry bound.".into());
    }
    let mut source = Ledger::default();
    let mut selected = BTreeSet::new();
    for index in 0..archive.len() {
        control.check()?;
        ledger.entry()?;
        let mut entry = archive
            .by_index(index)
            .map_err(|_| "Invalid Node ZIP entry.")?;
        let raw = std::str::from_utf8(entry.name_raw())
            .map_err(|_| "Node ZIP names must be UTF-8.")?
            .to_owned();
        let path = raw.strip_suffix('/').unwrap_or(&raw);
        let directory = entry.is_dir();
        let mode = entry.unix_mode().unwrap_or(0) & 0o170000;
        if entry.encrypted()
            || entry.is_symlink()
            || entry.get_metadata().external_attributes & 0x400 != 0
            || (mode != 0 && mode != if directory { 0o040000 } else { 0o100000 })
            || !matches!(
                entry.compression(),
                zip::CompressionMethod::Stored | zip::CompressionMethod::Deflated
            )
        {
            return Err("Node ZIP contains links, reparse metadata or unsupported entries.".into());
        }
        source.path(path, directory)?;
        if path != root && !path.starts_with(&format!("{root}/")) {
            return Err("Node ZIP entry escaped the pinned distribution root.".into());
        }
        let size = entry.size();
        if size > MAX_FILE || (directory && size != 0) {
            return Err("Node ZIP entry exceeds its size bound.".into());
        }
        ledger.decoded = ledger
            .decoded
            .checked_add(size)
            .filter(|sum| *sum <= MAX_DECODED)
            .ok_or("Office decompression bound exceeded.")?;
        let destination = if path == format!("{root}/node.exe") {
            Some("node/bin/node.exe")
        } else if path == format!("{root}/LICENSE") {
            Some("node/LICENSE")
        } else {
            None
        };
        if let Some(destination) = destination {
            if directory || !selected.insert(destination) {
                return Err("Node executable/license selection is invalid.".into());
            }
            ledger.path(destination, false)?;
            record_file(
                &mut entry,
                destination,
                size,
                ledger,
                stage.as_deref_mut(),
                control,
            )?;
        } else {
            // Fully decode even unselected regular entries to enforce cumulative
            // expansion and CRC bounds; no npm executable from Node is installed.
            copy_content(&mut entry, size, None, control)?;
        }
    }
    if selected.len() != 2 {
        return Err("Pinned Node ZIP omits node.exe or LICENSE.".into());
    }
    Ok(())
}

fn record_file(
    input: &mut impl Read,
    destination: &str,
    size: u64,
    ledger: &mut Ledger,
    stage: Option<&mut OwnedStage>,
    control: &OfficeResourceControl,
) -> Result<(), String> {
    if size > MAX_FILE {
        return Err("Office resource file exceeds its size bound.".into());
    }
    ledger.output = ledger
        .output
        .checked_add(size)
        .filter(|sum| *sum <= MAX_OUTPUT)
        .ok_or("Office resource output exceeds its cumulative bound.")?;
    let mut output = stage
        .map(|stage| stage.new_output(destination))
        .transpose()?;
    let sha256 = copy_content(input, size, output.as_mut(), control)?;
    if let Some(output) = output {
        output
            .sync_all()
            .map_err(|_| "Cannot finish saving an Office resource.")?;
    }
    ledger.files.push(OfficePinnedFile {
        relative_path: destination.into(),
        bytes: size,
        sha256,
    });
    Ok(())
}

fn copy_content(
    input: &mut impl Read,
    size: u64,
    mut output: Option<&mut File>,
    control: &OfficeResourceControl,
) -> Result<String, String> {
    let mut hash = Sha256::new();
    let mut remaining = size;
    let mut buffer = [0_u8; 64 * 1024];
    while remaining > 0 {
        control.check()?;
        let length = remaining.min(buffer.len() as u64) as usize;
        let count = input
            .read(&mut buffer[..length])
            .map_err(|_| "Office archive entry could not be read.")?;
        if count == 0 {
            return Err("Office archive entry ended before its declared size.".into());
        }
        if let Some(file) = output.as_deref_mut() {
            file.write_all(&buffer[..count])
                .map_err(|_| "Cannot extract Office resources; check free disk space.")?;
        }
        hash.update(&buffer[..count]);
        remaining -= count as u64;
    }
    control.check()?;
    if input
        .read(&mut buffer[..1])
        .map_err(|_| "Office archive entry integrity failed.")?
        != 0
    {
        return Err("Office archive entry exceeded its declared size.".into());
    }
    Ok(hex(&hash.finalize()))
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn safe_relative(value: &str) -> Result<(), String> {
    // Resource packages use ASCII paths. Reject Unicode aliases rather than
    // guessing at Windows' case-fold/normalization rules for executable trees.
    if value.is_empty()
        || value.len() > 1024
        || !value.is_ascii()
        || value.contains(['\\', ':'])
        || value.split('/').any(|part| {
            let stem = part
                .split('.')
                .next()
                .unwrap_or_default()
                .trim_end_matches(' ')
                .to_ascii_uppercase();
            part.is_empty()
                || matches!(part, "." | "..")
                || part.ends_with([' ', '.'])
                || part
                    .chars()
                    .any(|character| character.is_control() || "<>\"|?*".contains(character))
                || matches!(
                    stem.as_str(),
                    "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
                )
                || stem
                    .strip_prefix("COM")
                    .or_else(|| stem.strip_prefix("LPT"))
                    .is_some_and(|suffix| {
                        matches!(suffix, "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9")
                    })
        })
        || Path::new(value)
            .components()
            .any(|part| !matches!(part, Component::Normal(_)))
    {
        return Err("Office archive path is unsafe or aliases a Windows device.".into());
    }
    Ok(())
}

fn no_link(path: &Path) -> Result<fs::Metadata, String> {
    let metadata =
        fs::symlink_metadata(path).map_err(|_| "Office resource path is unavailable.")?;
    let mut linked = metadata.file_type().is_symlink();
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        linked |= metadata.file_attributes() & 0x400 != 0;
    }
    if linked {
        return Err("Office resources cannot pass through links or reparse points.".into());
    }
    Ok(metadata)
}

fn open_read_locked(path: &Path) -> Result<File, String> {
    let metadata = no_link(path)?;
    if !metadata.is_file() || metadata.len() > MAX_ARCHIVE {
        return Err("Office archive is not a bounded regular file.".into());
    }
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        options.share_mode(1).custom_flags(0x0020_0000);
    }
    let file = options
        .open(path)
        .map_err(|_| "Cannot reserve immutable Office archive bytes.")?;
    if !file
        .metadata()
        .map_err(|_| "Cannot inspect an Office archive handle.")?
        .is_file()
        || !no_link(path)?.is_file()
    {
        return Err("Office archive changed during reservation.".into());
    }
    Ok(file)
}

fn open_directory(path: &Path) -> Result<File, String> {
    if !no_link(path)?.is_dir() {
        return Err("Office stage path is not a directory.".into());
    }
    let mut options = OpenOptions::new();
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        options
            // FILE_LIST_DIRECTORY participates in Windows rename sharing;
            // FILE_READ_ATTRIBUTES alone does not reserve directory identity.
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
        .map_err(|_| "Cannot reserve the native Office stage.")?;
    if !no_link(path)?.is_dir() {
        return Err("Office stage changed during reservation.".into());
    }
    Ok(file)
}

struct OwnedStage {
    root: PathBuf,
    identity: PathBuf,
    office: PathBuf,
    archives: PathBuf,
    directories: BTreeMap<PathBuf, File>,
    created_dirs: Vec<PathBuf>,
    created_files: Vec<PathBuf>,
}

impl OwnedStage {
    fn new(cache: &Path) -> Result<Self, String> {
        let root = cache.join(format!(".office-stage-{}", uuid::Uuid::now_v7()));
        fs::create_dir(&root).map_err(|_| "Cannot create an exclusive Office stage.")?;
        let mut stage = Self {
            identity: root.join(OFFICE_IDENTITY),
            office: root.join(OFFICE_IDENTITY).join("office"),
            archives: root.join(OFFICE_IDENTITY).join(ARCHIVES),
            root: root.clone(),
            directories: BTreeMap::new(),
            created_dirs: vec![root.clone()],
            created_files: Vec::new(),
        };
        stage
            .directories
            .insert(root.clone(), open_directory(&root)?);
        for path in [
            stage.identity.clone(),
            stage.office.clone(),
            stage.archives.clone(),
        ] {
            stage.mkdir(&path)?;
        }
        Ok(stage)
    }

    fn mkdir(&mut self, path: &Path) -> Result<(), String> {
        if self.directories.contains_key(path) {
            return Ok(());
        }
        fs::create_dir(path)
            .map_err(|_| "Office extraction directory conflicts with an existing entry.")?;
        self.created_dirs.push(path.to_owned());
        self.directories
            .insert(path.to_owned(), open_directory(path)?);
        Ok(())
    }

    fn ensure_output_dir(&mut self, relative: &str) -> Result<(), String> {
        safe_relative(relative)?;
        let mut path = self.office.clone();
        for part in relative.split('/') {
            path.push(part);
            self.mkdir(&path)?;
        }
        Ok(())
    }

    fn new_output(&mut self, relative: &str) -> Result<File, String> {
        safe_relative(relative)?;
        if let Some((parent, _)) = relative.rsplit_once('/') {
            self.ensure_output_dir(parent)?;
        }
        self.new_file(self.office.join(relative))
    }

    fn new_archive(&mut self, name: &str) -> Result<File, String> {
        self.new_file(self.archives.join(name))
    }

    fn new_file(&mut self, path: PathBuf) -> Result<File, String> {
        let mut options = OpenOptions::new();
        options.create_new(true).write(true);
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            options.share_mode(0).custom_flags(0x0020_0000);
        }
        let file = options
            .open(&path)
            .map_err(|_| "Office extraction file conflicts with an existing entry.")?;
        self.created_files.push(path);
        Ok(file)
    }

    fn write_marker(&mut self) -> Result<(), String> {
        let mut file = self.new_output("complete")?;
        file.write_all(OFFICE_IDENTITY.as_bytes())
            .and_then(|_| file.sync_all())
            .map_err(|_| "Cannot finish the verified Office stage.".into())
    }

    fn publish(&mut self, target: &Path, repair: bool) -> Result<(), String> {
        let office = target.join("office");
        let archives = target.join(ARCHIVES);
        let suffix = uuid::Uuid::now_v7().to_string();
        let mut operations = Vec::new();
        for (path, name) in [(&office, "office"), (&archives, ARCHIVES)] {
            if path
                .try_exists()
                .map_err(|_| "Cannot inspect Office publication destination.")?
            {
                if !repair {
                    return Err(
                        "Office resources appeared during setup; nothing was replaced.".into(),
                    );
                }
                if !no_link(path)?.is_dir() {
                    return Err("Office repair found a conflicting non-directory; preserve it for recovery.".into());
                }
                operations.push((
                    path.clone(),
                    target.join(format!("{name}-previous-{suffix}")),
                ));
            }
        }
        operations.push((self.archives.clone(), archives));
        operations.push((self.office.clone(), office));
        // Keep the native-owned stage and its identity parent reserved, but
        // release payload directory handles for Windows directory rename.
        self.directories
            .retain(|path, _| path == &self.root || path == &self.identity);
        let mut applied: Vec<(PathBuf, PathBuf)> = Vec::new();
        for (from, to) in operations {
            // Any failure after the first move must enter rollback, including
            // inability to inspect a later destination.
            let conflict = to.try_exists().unwrap_or(true);
            if conflict || fs::rename(&from, &to).is_err() {
                let mut recovered = true;
                for (original, moved) in applied.iter().rev() {
                    if original.try_exists().unwrap_or(true) || fs::rename(moved, original).is_err()
                    {
                        recovered = false;
                    }
                }
                return Err(if recovered { "Office publication failed; the previous installation was restored." } else { "Office publication and rollback could not finish. Preserved previous-* directories require explicit recovery; do not reinstall over them." }.into());
            }
            applied.push((from, to));
        }
        Ok(())
    }
}

impl Drop for OwnedStage {
    fn drop(&mut self) {
        // Only remove individually recorded entries we exclusively created.
        // Never recursively follow or delete an untrusted/substituted tree.
        for path in self.created_files.iter().rev() {
            let _ = fs::remove_file(path);
        }
        let root_lock = self.directories.remove(&self.root);
        self.directories.clear();
        for path in self
            .created_dirs
            .iter()
            .rev()
            .filter(|path| *path != &self.root)
        {
            let _ = fs::remove_dir(path);
        }
        drop(root_lock);
        let _ = fs::remove_dir(&self.root);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn embedded_office_pins_are_exact_and_complete() {
        let pins = artifacts().expect("reviewed embedded manifest");
        assert_eq!(pins.len(), 21);
        assert_eq!(
            pins.iter()
                .filter(|pin| pin.sha512.as_ref().is_some_and(|hash| hash.len() == 64))
                .count(),
            20
        );
        assert_eq!(
            pins.last().and_then(|pin| pin.sha256.as_deref()),
            Some(NODE_SHA256)
        );
    }

    #[test]
    fn resource_names_reject_traversal_devices_aliases_and_unicode() {
        for path in [
            "../file",
            "/absolute",
            "C:/file",
            "file\\child",
            "a//b",
            "a/./b",
            "a/../b",
            "a. /x",
            "a./x",
            "a /x",
            "CON",
            "nul.txt",
            "COM1.js",
            "Lpt9/x",
            "a\0b",
            "résumé.js",
        ] {
            assert!(safe_relative(path).is_err(), "{path:?}");
        }
        assert!(safe_relative("node_modules/@deepseek-ai/libreoffice-kit/lib/cli.js").is_ok());
    }

    #[test]
    fn output_ledger_rejects_duplicates_case_and_file_directory_conflicts() {
        let mut ledger = Ledger::default();
        ledger.path("package/lib/a.js", false).expect("file");
        ledger
            .path("package/lib", true)
            .expect("explicit parent after child");
        assert!(ledger.path("package/lib/a.js", false).is_err());
        assert!(ledger.path("package/Lib/b.js", false).is_err());
        assert!(ledger.path("package/lib/a.js/child", false).is_err());
        assert!(ledger.path("package/lib", false).is_err());
    }

    #[test]
    fn pax_overrides_are_bounded_and_cannot_add_link_or_size_semantics() {
        fn record(key: &str, value: &str) -> Vec<u8> {
            let body = format!(" {key}={value}\n");
            let mut length = body.len() + 1;
            loop {
                let encoded = format!("{length}{body}");
                if encoded.len() == length {
                    return encoded.into_bytes();
                }
                length = encoded.len();
            }
        }
        assert_eq!(
            pax_path(&record("path", "package/a.js")).expect("valid metadata"),
            Some("package/a.js".into())
        );
        assert!(pax_path(&record("size", "100")).is_err());
        assert!(pax_path(&record("linkpath", "../evil")).is_err());
        assert!(pax_path(&record("path", "package/../a")).is_err());
        let mut repeated = record("path", "package/a");
        repeated.extend(record("path", "package/b"));
        assert!(pax_path(&repeated).is_err());
    }

    #[test]
    fn cancellation_is_checked_before_copying_or_deriving_trust() {
        let control = OfficeResourceControl::default();
        control.cancel();
        let mut input = std::io::Cursor::new(b"data");
        assert!(copy_content(&mut input, 4, None, &control).is_err());
        assert!(trusted_inventory(Path::new("does-not-exist"), &control).is_err());
    }

    fn archive_file(bytes: &[u8]) -> (OwnedStage, File) {
        let mut stage = OwnedStage::new(&std::env::temp_dir()).expect("native-owned test stage");
        let mut file = stage.new_archive("fixture").expect("new archive");
        file.write_all(bytes).expect("fixture bytes");
        file.sync_all().expect("saved fixture");
        drop(file);
        let file = File::open(stage.archives.join("fixture")).expect("read fixture");
        (stage, file)
    }

    fn tar_bytes(entries: &[(&str, tar::EntryType, &[u8])]) -> Vec<u8> {
        let encoder = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
        let mut builder = tar::Builder::new(encoder);
        for (name, kind, bytes) in entries {
            let mut header = tar::Header::new_gnu();
            header.set_size(bytes.len() as u64);
            header.set_mode(0o644);
            header.set_entry_type(*kind);
            header.set_cksum();
            builder
                .append_data(&mut header, name, *bytes)
                .expect("tar fixture");
        }
        builder
            .into_inner()
            .expect("finished tar")
            .finish()
            .expect("finished gzip")
    }

    #[test]
    fn npm_extraction_preserves_licenses_and_rejects_case_duplicates_and_links() {
        let control = OfficeResourceControl::default();
        let bytes = tar_bytes(&[
            ("package/LICENSE", tar::EntryType::Regular, b"license"),
            ("package/lib/a.js", tar::EntryType::Regular, b"source"),
        ]);
        let (_stage, mut file) = archive_file(&bytes);
        let mut ledger = Ledger::default();
        extract_npm(
            &mut file,
            "node_modules/example",
            &mut ledger,
            None,
            &control,
        )
        .expect("regular entries");
        assert!(ledger
            .files
            .iter()
            .any(|file| file.relative_path == "node_modules/example/LICENSE"
                && file.sha256 == hex(&Sha256::digest(b"license"))));
        for entries in [
            vec![
                ("package/A.js", tar::EntryType::Regular, &b"a"[..]),
                ("package/a.js", tar::EntryType::Regular, &b"b"[..]),
            ],
            vec![("package/link", tar::EntryType::Symlink, &b""[..])],
        ] {
            let bytes = tar_bytes(&entries);
            let (_stage, mut file) = archive_file(&bytes);
            assert!(extract_npm(
                &mut file,
                "node_modules/example",
                &mut Ledger::default(),
                None,
                &control
            )
            .is_err());
        }
    }

    #[test]
    fn node_zip_extracts_only_node_and_license_and_rejects_traversal() {
        fn zip_bytes(names: &[&str]) -> Vec<u8> {
            let mut writer = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
            let options = zip::write::SimpleFileOptions::default()
                .compression_method(zip::CompressionMethod::Stored);
            for name in names {
                writer.start_file(*name, options).expect("zip entry");
                writer.write_all(b"fixture").expect("zip content");
            }
            writer.finish().expect("finished zip").into_inner()
        }
        let root = "node-v22.23.5-win-x64";
        let bytes = zip_bytes(&[
            "node-v22.23.5-win-x64/node.exe",
            "node-v22.23.5-win-x64/LICENSE",
            "node-v22.23.5-win-x64/npm.cmd",
        ]);
        let (_stage, mut file) = archive_file(&bytes);
        let mut ledger = Ledger::default();
        extract_node(
            &mut file,
            root,
            &mut ledger,
            None,
            &OfficeResourceControl::default(),
        )
        .expect("bounded Node selection");
        assert_eq!(ledger.files.len(), 2);
        assert!(ledger.files.iter().all(
            |file| ["node/bin/node.exe", "node/LICENSE"].contains(&file.relative_path.as_str())
        ));
        let bytes = zip_bytes(&["node-v22.23.5-win-x64/../escape"]);
        let (_stage, mut file) = archive_file(&bytes);
        assert!(extract_node(
            &mut file,
            root,
            &mut Ledger::default(),
            None,
            &OfficeResourceControl::default()
        )
        .is_err());
    }

    fn write_fixture(mut file: File, bytes: &[u8]) {
        file.write_all(bytes).expect("fixture bytes");
        file.sync_all().expect("saved fixture");
    }

    fn publication_fixture() -> (OwnedStage, OwnedStage) {
        let mut installed =
            OwnedStage::new(&std::env::temp_dir()).expect("isolated installed fixture");
        write_fixture(
            installed
                .new_output("generation.txt")
                .expect("prior Office"),
            b"old-office",
        );
        write_fixture(
            installed.new_archive("source.tgz").expect("prior archives"),
            b"old-archives",
        );
        let mut replacement = OwnedStage::new(&installed.root).expect("replacement fixture");
        write_fixture(
            replacement
                .new_output("generation.txt")
                .expect("new Office"),
            b"new-office",
        );
        write_fixture(
            replacement.new_archive("source.tgz").expect("new archives"),
            b"new-archives",
        );
        // The caller's production runtime locks are released before publication.
        let root = installed.root.clone();
        let identity = installed.identity.clone();
        installed
            .directories
            .retain(|path, _| path == &root || path == &identity);
        (installed, replacement)
    }

    fn assert_generation(identity: &Path, office: &[u8], archives: &[u8]) {
        assert_eq!(
            fs::read(identity.join("office/generation.txt")).expect("Office bytes"),
            office,
        );
        assert_eq!(
            fs::read(identity.join(ARCHIVES).join("source.tgz")).expect("archive bytes"),
            archives,
        );
    }

    fn previous_directories(identity: &Path) -> Vec<PathBuf> {
        fs::read_dir(identity)
            .expect("publication directory")
            .map(|entry| entry.expect("publication entry").path())
            .filter(|path| {
                path.file_name()
                    .is_some_and(|name| name.to_string_lossy().contains("-previous-"))
            })
            .collect()
    }

    #[test]
    fn publication_without_repair_preserves_existing_and_staged_bytes() {
        let (installed, mut replacement) = publication_fixture();
        let error = replacement
            .publish(&installed.identity, false)
            .expect_err("setup cannot replace an existing generation");
        assert!(error.contains("nothing was replaced"));
        assert_generation(&installed.identity, b"old-office", b"old-archives");
        assert_generation(&replacement.identity, b"new-office", b"new-archives");
        assert!(previous_directories(&installed.identity).is_empty());
        drop(replacement);
        assert_generation(&installed.identity, b"old-office", b"old-archives");
    }

    #[test]
    fn publication_repair_retains_previous_generations_after_stage_cleanup() {
        let (mut installed, mut replacement) = publication_fixture();
        let replacement_root = replacement.root.clone();
        replacement
            .publish(&installed.identity, true)
            .expect("repair publishes both verified payload directories");
        let backups = previous_directories(&installed.identity);
        // Register only the exact fixture paths moved by this test for cleanup.
        for path in &backups {
            installed.created_dirs.push(path.clone());
            let name = path.file_name().expect("backup name").to_string_lossy();
            let (file, expected) = if name.starts_with("office-previous-") {
                ("generation.txt", &b"old-office"[..])
            } else {
                assert!(name.starts_with(&format!("{ARCHIVES}-previous-")));
                ("source.tgz", &b"old-archives"[..])
            };
            installed.created_files.push(path.join(file));
            assert_eq!(
                fs::read(path.join(file)).expect("retained backup"),
                expected
            );
        }
        assert_eq!(backups.len(), 2);
        assert_generation(&installed.identity, b"new-office", b"new-archives");
        drop(replacement);
        assert!(
            !replacement_root.exists(),
            "only the empty stage is cleaned"
        );
        assert_generation(&installed.identity, b"new-office", b"new-archives");
        assert!(backups.iter().all(|path| path.is_dir()));
    }

    #[test]
    fn publication_final_promotion_failure_restores_both_previous_trees() {
        let (installed, mut replacement) = publication_fixture();
        // Fail the final source rename, after both backups and the new archive
        // directory have moved. No races, permissions or external process needed.
        replacement.directories.remove(&replacement.office);
        fs::remove_file(replacement.office.join("generation.txt")).expect("remove staged file");
        fs::remove_dir(&replacement.office).expect("remove final staged source");
        let error = replacement
            .publish(&installed.identity, true)
            .expect_err("the missing final source must roll back earlier moves");
        assert!(error.contains("previous installation was restored"));
        assert_generation(&installed.identity, b"old-office", b"old-archives");
        assert_eq!(
            fs::read(replacement.archives.join("source.tgz")).expect("new archives rolled back"),
            b"new-archives",
        );
        assert!(previous_directories(&installed.identity).is_empty());
        drop(replacement);
        assert_generation(&installed.identity, b"old-office", b"old-archives");
    }

    #[cfg(windows)]
    #[test]
    fn stage_directory_handle_blocks_rename_until_released() {
        let mut stage = OwnedStage::new(&std::env::temp_dir()).expect("isolated owned stage");
        let office = stage.office.clone();
        let renamed = stage.identity.join("office-renamed");
        let error =
            fs::rename(&office, &renamed).expect_err("held resource directory must reject rename");
        assert_eq!(error.raw_os_error(), Some(32));
        assert!(office.is_dir());
        assert!(!renamed.exists());
        drop(
            stage
                .directories
                .remove(&office)
                .expect("resource stage owns the directory handle"),
        );
        fs::rename(&office, &renamed).expect("rename succeeds after ownership is released");
        assert!(!office.exists());
        assert!(renamed.is_dir());
        fs::rename(&renamed, &office).expect("restore the exact tracked fixture directory");
    }

    #[test]
    fn stage_cleanup_preserves_untracked_entries() {
        let mut stage = OwnedStage::new(&std::env::temp_dir()).expect("isolated owned stage");
        write_fixture(
            stage.new_output("owned.txt").expect("owned output"),
            b"owned",
        );
        let root = stage.root.clone();
        let identity = stage.identity.clone();
        let office = stage.office.clone();
        let foreign = office.join("untracked.txt");
        fs::write(&foreign, b"preserve this file").expect("foreign fixture");
        drop(stage);
        assert_eq!(
            fs::read(&foreign).expect("untracked file survived"),
            b"preserve this file"
        );
        assert!(!office.join("owned.txt").exists());
        // The test owns this extra file; production cleanup must never infer it.
        fs::remove_file(foreign).expect("remove exact foreign fixture");
        for directory in [office, identity, root] {
            fs::remove_dir(directory).expect("remove empty fixture directory");
        }
    }

    fn fixture_artifact(bytes: &[u8]) -> Artifact {
        Artifact {
            name: "integrity-fixture".into(),
            url: "https://example.invalid/fixture.tgz".into(),
            cache_name: "fixture.tgz".into(),
            sha512: Some(Sha512::digest(bytes).to_vec()),
            sha256: None,
            bytes: Some(bytes.len() as u64),
            kind: ArtifactKind::Npm {
                directory: "node_modules/fixture".into(),
            },
        }
    }

    #[test]
    fn cached_archive_reuse_verifies_sha256_and_sha512_before_copying() {
        let original = b"the exact prior archive";
        for sha256_only in [false, true] {
            let mut pin = fixture_artifact(original);
            if sha256_only {
                pin.sha512 = None;
                pin.sha256 = Some(hex(&Sha256::digest(original)));
            }
            let mut prior = OwnedStage::new(&std::env::temp_dir()).expect("prior archive tree");
            write_fixture(
                prior.new_archive(&pin.cache_name).expect("prior file"),
                original,
            );
            let mut replacement = OwnedStage::new(&prior.root).expect("replacement tree");
            let mut staged_bytes = 7;
            assert!(reuse_archive(
                &prior.archives,
                &pin,
                &mut replacement,
                &OfficeResourceControl::default(),
                &mut staged_bytes,
            )
            .expect("exact pinned archive is reusable"));
            assert_eq!(staged_bytes, 7 + original.len() as u64);
            assert_eq!(
                fs::read(replacement.archives.join(&pin.cache_name)).expect("copied archive"),
                original,
            );
            assert_eq!(
                fs::read(prior.archives.join(&pin.cache_name)).expect("preserved prior archive"),
                original,
            );
            // Drop the fixture's own directory reservation, then prove no
            // reservation from reuse survived the copy/publication boundary.
            prior.directories.remove(&prior.archives);
            let renamed = prior.identity.join("archives-renamed");
            fs::rename(&prior.archives, &renamed).expect("reuse released source tree locks");
            fs::rename(&renamed, &prior.archives).expect("restore exact tracked fixture tree");
        }
    }

    #[test]
    fn cached_archive_reuse_missing_tree_or_file_creates_no_output() {
        let prior = OwnedStage::new(&std::env::temp_dir()).expect("prior archive tree");
        let mut replacement = OwnedStage::new(&prior.root).expect("replacement tree");
        let pin = fixture_artifact(b"pinned");
        let mut staged_bytes = 11;
        for path in [
            prior.identity.join("missing-archives"),
            prior.archives.clone(),
        ] {
            assert!(!reuse_archive(
                &path,
                &pin,
                &mut replacement,
                &OfficeResourceControl::default(),
                &mut staged_bytes,
            )
            .expect("missing source is a cache miss"));
        }
        assert_eq!(staged_bytes, 11);
        assert_eq!(
            fs::read_dir(&replacement.archives)
                .expect("stage archives")
                .count(),
            0
        );
    }

    #[test]
    fn cached_archive_reuse_corrupt_regular_files_remain_untouched() {
        let original = b"pinned archive";
        let pin = fixture_artifact(original);
        let mut changed = original.to_vec();
        changed[0] ^= 1;
        for damaged in [changed, b"short".to_vec(), Vec::new()] {
            let mut prior = OwnedStage::new(&std::env::temp_dir()).expect("prior archive tree");
            write_fixture(
                prior.new_archive(&pin.cache_name).expect("prior file"),
                &damaged,
            );
            let mut replacement = OwnedStage::new(&prior.root).expect("replacement tree");
            let mut staged_bytes = 19;
            assert!(!reuse_archive(
                &prior.archives,
                &pin,
                &mut replacement,
                &OfficeResourceControl::default(),
                &mut staged_bytes,
            )
            .expect("corrupt regular source is a cache miss"));
            assert_eq!(staged_bytes, 19);
            assert!(!replacement.archives.join(&pin.cache_name).exists());
            assert_eq!(
                fs::read(prior.archives.join(&pin.cache_name)).expect("prior bytes preserved"),
                damaged,
            );
        }
    }

    #[test]
    fn cached_archive_reuse_cancellation_and_nonregular_paths_fail_closed() {
        let mut prior = OwnedStage::new(&std::env::temp_dir()).expect("prior archive tree");
        let mut replacement = OwnedStage::new(&prior.root).expect("replacement tree");
        let pin = fixture_artifact(b"pinned");
        let cancelled = OfficeResourceControl::default();
        cancelled.cancel();
        let mut staged_bytes = 23;
        let error = reuse_archive(
            &prior.identity.join("missing"),
            &pin,
            &mut replacement,
            &cancelled,
            &mut staged_bytes,
        )
        .expect_err("cancellation cannot become a missing-source download fallback");
        assert!(error.contains("cancelled"));
        let root_file = prior.office.join("not-a-directory");
        write_fixture(
            prior
                .new_output("not-a-directory")
                .expect("regular root fixture"),
            b"x",
        );
        let directory_file = prior.archives.join(&pin.cache_name);
        prior
            .mkdir(&directory_file)
            .expect("nonregular archive fixture");
        for path in [&root_file, &prior.archives] {
            assert!(reuse_archive(
                path,
                &pin,
                &mut replacement,
                &OfficeResourceControl::default(),
                &mut staged_bytes,
            )
            .is_err());
        }
        assert_eq!(staged_bytes, 23);
        assert_eq!(
            fs::read_dir(&replacement.archives)
                .expect("stage archives")
                .count(),
            0
        );
    }

    #[cfg(windows)]
    #[test]
    fn cached_archive_reuse_refuses_junction_roots_and_entries() {
        use std::os::windows::process::CommandExt;

        let original = b"an exact archive outside the eligible prior tree";
        let pin = fixture_artifact(original);
        let prior = OwnedStage::new(&std::env::temp_dir()).expect("prior archive tree");
        let mut outside = OwnedStage::new(&std::env::temp_dir()).expect("outside archive tree");
        write_fixture(
            outside.new_archive(&pin.cache_name).expect("outside file"),
            original,
        );
        let mut replacement = OwnedStage::new(&prior.root).expect("replacement tree");
        let mut staged_bytes = 23;
        for linked_root in [true, false] {
            let junction = if linked_root {
                prior.identity.join("linked-archives")
            } else {
                prior.archives.join(&pin.cache_name)
            };
            let output = std::process::Command::new("cmd.exe")
                .args(["/c", "mklink", "/J"])
                .arg(&junction)
                .arg(&outside.archives)
                .creation_flags(0x08000000)
                .output()
                .expect("junction command");
            assert!(
                output.status.success(),
                "junction fixture must actually exist: {}",
                String::from_utf8_lossy(&output.stderr),
            );
            let source = if linked_root {
                &junction
            } else {
                &prior.archives
            };
            let result = reuse_archive(
                source,
                &pin,
                &mut replacement,
                &OfficeResourceControl::default(),
                &mut staged_bytes,
            );
            // Remove only the exact test-created junction, never its target.
            fs::remove_dir(&junction).expect("unlink the exact fixture junction");
            let error = result.expect_err("a prior root or entry junction must fail closed");
            assert!(error.contains("links") || error.contains("junctions"));
            assert_eq!(staged_bytes, 23);
            assert_eq!(
                fs::read_dir(&replacement.archives)
                    .expect("stage archives")
                    .count(),
                0,
            );
            assert_eq!(
                fs::read(outside.archives.join(&pin.cache_name)).expect("outside bytes preserved"),
                original,
            );
        }
    }

    #[test]
    fn cached_archive_reuse_enforces_total_before_creating_output() {
        let bytes = b"four";
        let pin = fixture_artifact(bytes);
        let mut prior = OwnedStage::new(&std::env::temp_dir()).expect("prior archive tree");
        write_fixture(
            prior.new_archive(&pin.cache_name).expect("prior file"),
            bytes,
        );
        let mut replacement = OwnedStage::new(&prior.root).expect("replacement tree");
        let mut staged_bytes = MAX_ARCHIVES - 3;
        assert!(reuse_archive(
            &prior.archives,
            &pin,
            &mut replacement,
            &OfficeResourceControl::default(),
            &mut staged_bytes,
        )
        .is_err());
        assert_eq!(staged_bytes, MAX_ARCHIVES - 3);
        assert!(!replacement.archives.join(&pin.cache_name).exists());
    }

    #[test]
    fn archive_integrity_read_errors_do_not_become_cache_misses() {
        struct Unreadable;
        impl Read for Unreadable {
            fn read(&mut self, _bytes: &mut [u8]) -> std::io::Result<usize> {
                Err(std::io::Error::other("unreadable fixture"))
            }
        }
        let error = archive_integrity_matches(
            &fixture_artifact(b"pinned"),
            &mut Unreadable,
            &OfficeResourceControl::default(),
        )
        .expect_err("a read failure must stop setup");
        assert!(error.contains("Cannot hash"));
    }

    #[test]
    fn archive_hash_cancellation_is_fatal_after_reading_begins() {
        struct CancellingReader<'a> {
            input: std::io::Cursor<Vec<u8>>,
            control: &'a OfficeResourceControl,
        }
        impl Read for CancellingReader<'_> {
            fn read(&mut self, bytes: &mut [u8]) -> std::io::Result<usize> {
                let count = self.input.read(bytes)?;
                self.control.cancel();
                Ok(count)
            }
        }
        let bytes = vec![b'x'; 128 * 1024];
        let pin = fixture_artifact(&bytes);
        let control = OfficeResourceControl::default();
        let mut input = CancellingReader {
            input: std::io::Cursor::new(bytes),
            control: &control,
        };
        let error = archive_integrity_matches(&pin, &mut input, &control)
            .expect_err("mid-hash cancellation must stop setup instead of downloading");
        assert!(error.contains("cancelled"));
        assert_eq!(input.input.position(), 64 * 1024);
    }

    #[test]
    fn archive_copy_cancellation_stops_and_cleans_owned_stage() {
        struct CancellingReader<'a> {
            input: std::io::Cursor<Vec<u8>>,
            control: &'a OfficeResourceControl,
        }
        impl Read for CancellingReader<'_> {
            fn read(&mut self, bytes: &mut [u8]) -> std::io::Result<usize> {
                let count = self.input.read(bytes)?;
                self.control.cancel();
                Ok(count)
            }
        }
        let control = OfficeResourceControl::default();
        let mut input = CancellingReader {
            input: std::io::Cursor::new(vec![b'x'; 128 * 1024]),
            control: &control,
        };
        let mut stage = OwnedStage::new(&std::env::temp_dir()).expect("owned stage");
        let root = stage.root.clone();
        let mut output = stage.new_archive("cancelled.tgz").expect("owned output");
        let error = copy_content(&mut input, 128 * 1024, Some(&mut output), &control)
            .expect_err("copy stops after cancellation");
        assert!(error.contains("cancelled"));
        assert_eq!(input.input.position(), 64 * 1024);
        drop(output);
        drop(stage);
        assert!(!root.exists());
    }

    #[cfg(windows)]
    #[test]
    fn cached_archive_reuse_reservation_errors_are_fatal() {
        use std::os::windows::fs::OpenOptionsExt;
        let bytes = b"pinned";
        let pin = fixture_artifact(bytes);
        let mut prior = OwnedStage::new(&std::env::temp_dir()).expect("prior archive tree");
        write_fixture(
            prior.new_archive(&pin.cache_name).expect("prior file"),
            bytes,
        );
        let mut replacement = OwnedStage::new(&prior.root).expect("replacement tree");
        let _exclusive = OpenOptions::new()
            .write(true)
            .share_mode(0)
            .open(prior.archives.join(&pin.cache_name))
            .expect("exclusive source handle");
        let mut staged_bytes = 0;
        assert!(reuse_archive(
            &prior.archives,
            &pin,
            &mut replacement,
            &OfficeResourceControl::default(),
            &mut staged_bytes,
        )
        .is_err());
        assert_eq!(staged_bytes, 0);
        assert!(!replacement.archives.join(&pin.cache_name).exists());
    }

    #[test]
    fn download_accounting_bounds_reused_plus_network_bytes_separately() {
        let pin = fixture_artifact(b"four");
        let mut received = 0;
        let mut downloaded = 17;
        let mut staged = MAX_ARCHIVES - 4;
        account_download_bytes(&pin, 4, &mut received, &mut downloaded, &mut staged)
            .expect("inclusive combined archive limit");
        assert_eq!((received, downloaded, staged), (4, 21, MAX_ARCHIVES));
        for values in [
            (0, 21, MAX_ARCHIVES),
            (4, 21, 25),
            (0, u64::MAX, 0),
            (0, 0, u64::MAX),
        ] {
            let (mut received, mut downloaded, mut staged) = values;
            assert!(
                account_download_bytes(&pin, 1, &mut received, &mut downloaded, &mut staged)
                    .is_err()
            );
            assert_eq!(
                (received, downloaded, staged),
                values,
                "failed accounting leaves counters intact"
            );
        }
    }

    #[test]
    fn archive_integrity_rejects_tampered_truncated_and_appended_bytes() {
        let original = b"pinned archive fixture";
        let control = OfficeResourceControl::default();
        for sha256_only in [false, true] {
            let mut pin = fixture_artifact(original);
            if sha256_only {
                pin.sha512 = None;
                pin.sha256 = Some(hex(&Sha256::digest(original)));
            }
            verify_archive_integrity(&pin, &mut std::io::Cursor::new(original), &control)
                .expect("the exact artifact matches its digest");
            let mut changed = original.to_vec();
            changed[0] ^= 1;
            let mut appended = original.to_vec();
            appended.push(b'!');
            for bytes in [changed, original[..original.len() - 1].to_vec(), appended] {
                let error =
                    verify_archive_integrity(&pin, &mut std::io::Cursor::new(bytes), &control)
                        .expect_err("a modified complete artifact must fail before decoding");
                assert!(error.contains("integrity failed"));
            }
        }
    }

    #[test]
    fn cached_artifact_integrity_fails_before_extraction() {
        let mut cache = OwnedStage::new(&std::env::temp_dir()).expect("isolated archive cache");
        for pin in artifacts().expect("embedded pins") {
            write_fixture(
                cache
                    .new_archive(&pin.cache_name)
                    .expect("expected archive name"),
                b"untrusted bytes, deliberately not an archive",
            );
        }
        let mut output = OwnedStage::new(&cache.root).expect("isolated extraction stage");
        for downloaded in [0, 137] {
            let updates = Arc::new(std::sync::Mutex::new(Vec::new()));
            let observed = updates.clone();
            let progress: OfficeResourceProgressCallback = Arc::new(move |update| {
                observed.lock().expect("progress lock").push(update);
            });
            let error = derive_inventory(
                &cache.archives,
                Some(&mut output),
                &OfficeResourceControl::default(),
                &progress,
                downloaded,
            )
            .err()
            .expect("untrusted cached bytes cannot mint an inventory");
            assert!(error.contains("integrity failed"));
            assert_eq!(
                fs::read_dir(&output.office)
                    .expect("output directory")
                    .count(),
                0
            );
            let updates = updates.lock().expect("observed progress");
            assert!(updates
                .iter()
                .any(|update| matches!(update.phase, OfficeResourcePhase::Verifying)));
            assert!(!updates
                .iter()
                .any(|update| matches!(update.phase, OfficeResourcePhase::Extracting)));
            assert!(updates
                .iter()
                .all(|update| update.downloaded_bytes == downloaded));
        }
    }

    #[test]
    fn archive_size_guards_reject_empty_oversized_mismatched_and_cumulative_bytes() {
        let mut pin = fixture_artifact(b"four");
        pin.bytes = None;
        for bytes in [0, MAX_ARCHIVE + 1] {
            assert!(check_archive_size(&pin, bytes, &mut 0).is_err());
        }
        let mut total = MAX_ARCHIVES - MAX_ARCHIVE;
        check_archive_size(&pin, MAX_ARCHIVE, &mut total).expect("inclusive archive limits");
        assert_eq!(total, MAX_ARCHIVES);
        assert!(check_archive_size(&pin, 1, &mut total).is_err());
        assert_eq!(total, MAX_ARCHIVES);
        let mut overflowing_total = u64::MAX;
        assert!(check_archive_size(&pin, 1, &mut overflowing_total).is_err());
        pin.bytes = Some(4);
        check_archive_size(&pin, 4, &mut 0).expect("exact pinned byte count");
        assert!(check_archive_size(&pin, 3, &mut 0).is_err());
        assert!(check_archive_size(&pin, 5, &mut 0).is_err());
    }

    #[test]
    fn output_size_guards_fail_before_reading_or_recording_untrusted_files() {
        let control = OfficeResourceControl::default();
        let mut input = std::io::Cursor::new(b"unread");
        let mut ledger = Ledger::default();
        assert!(record_file(
            &mut input,
            "fixture",
            MAX_FILE + 1,
            &mut ledger,
            None,
            &control
        )
        .is_err());
        assert_eq!(input.position(), 0);
        assert_eq!(ledger.output, 0);
        assert!(ledger.files.is_empty());
        ledger.output = MAX_OUTPUT - 4;
        record_file(
            &mut std::io::Cursor::new(b"four"),
            "boundary",
            4,
            &mut ledger,
            None,
            &control,
        )
        .expect("inclusive cumulative output limit");
        assert_eq!(ledger.output, MAX_OUTPUT);
        let mut input = std::io::Cursor::new(b"x");
        assert!(record_file(&mut input, "overflow", 1, &mut ledger, None, &control).is_err());
        assert_eq!(input.position(), 0);
        assert_eq!(ledger.output, MAX_OUTPUT);
        assert_eq!(ledger.files.len(), 1);
        for declared in [3, 5] {
            let mut ledger = Ledger::default();
            assert!(record_file(
                &mut std::io::Cursor::new(b"four"),
                "wrong-length",
                declared,
                &mut ledger,
                None,
                &control,
            )
            .is_err());
            assert!(
                ledger.files.is_empty(),
                "a failed copy never becomes trusted output"
            );
        }
    }

    #[test]
    fn bounded_decoding_enforces_exact_cumulative_limit_and_overflow() {
        let control = OfficeResourceControl::default();
        let mut input = BoundedReader {
            reader: std::io::Cursor::new(b"xy"),
            count: MAX_DECODED - 1,
            limit: MAX_DECODED,
            control: &control,
        };
        let mut byte = [0_u8; 1];
        assert_eq!(input.read(&mut byte).expect("inclusive decoding bound"), 1);
        assert_eq!(input.count, MAX_DECODED);
        assert!(input.read(&mut byte).is_err());
        let mut input = BoundedReader {
            reader: std::io::Cursor::new(b"x"),
            count: u64::MAX,
            limit: u64::MAX,
            control: &control,
        };
        assert!(input.read(&mut byte).is_err());
    }

    #[test]
    fn archive_entry_counter_rejects_cumulative_excess_and_overflow() {
        let mut ledger = Ledger {
            entries: MAX_ENTRIES - 1,
            ..Ledger::default()
        };
        ledger.entry().expect("inclusive archive entry limit");
        assert_eq!(ledger.entries, MAX_ENTRIES);
        assert!(ledger.entry().is_err());
        assert_eq!(ledger.entries, MAX_ENTRIES);
        ledger.entries = usize::MAX;
        assert!(ledger.entry().is_err());
    }

    #[test]
    fn npm_pathname_metadata_limit_is_checked_before_content() {
        let metadata = vec![b'a'; MAX_METADATA as usize + 1];
        let bytes = tar_bytes(&[(
            "package/metadata",
            tar::EntryType::GNULongName,
            metadata.as_slice(),
        )]);
        let (_stage, mut file) = archive_file(&bytes);
        let mut ledger = Ledger::default();
        let error = extract_npm(
            &mut file,
            "node_modules/fixture",
            &mut ledger,
            None,
            &OfficeResourceControl::default(),
        )
        .expect_err("oversized pathname metadata is rejected without trusting it");
        assert!(error.contains("pathname metadata is oversized"));
        assert!(ledger.files.is_empty());
        assert_eq!(ledger.output, 0);
    }
}
