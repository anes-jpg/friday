//! Pinned, FRIDAY-owned delivery of the official Windows Harness SDK runtime.
//! Installation never discovers a global Harness home or downloads optional tools.

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;
use tauri::Manager;
use tokio::io::AsyncWriteExt;

pub const RUNTIME_VERSION: &str = "0.2.2rc2";
pub const ARCHIVE_SHA256: &str = "a791af95a97be205a73354c6819e95b5fe2ff40a57ef8a78d53c188ee33e9aea";
const ARCHIVE_SIZE: u64 = 86_959_936;
const ARCHIVE_URL: &str = "https://files.pythonhosted.org/packages/4e/87/cc1080f32f3835637d93d265ff94d2b24a1ec6b96780894a7e7eeb0a0b5a/deepseek_harness_runtime_bin-0.2.2rc2-py3-none-win_amd64.whl";
const EXECUTABLE: &str =
    "deepseek_harness_runtime/runtime/deepseek-harness-sdk-runtime-win-x64.exe";
const INSTALL_MANIFEST: &str = ".friday-install.json";
const RECORD_LIMIT: u64 = 4096;

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum DshRuntimePhase {
    NotInstalled,
    Installed,
    Downloading,
    Verifying,
    Extracting,
    Ready,
    Error,
    Unavailable,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DshRuntimeStatus {
    pub phase: DshRuntimePhase,
    pub version: String,
    pub installed: bool,
    pub integrity_verified: bool,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub message: String,
}

#[derive(Clone, Debug)]
pub struct DshRuntimePaths {
    pub executable: PathBuf,
    pub home: PathBuf,
    pub version: String,
    pub archive_sha256: String,
}

#[derive(Default)]
pub struct DshRuntimeManager {
    operation: tokio::sync::Mutex<()>,
    progress: Mutex<Option<DshRuntimeStatus>>,
    verification: Mutex<Option<VerificationSnapshot>>,
}

#[derive(PartialEq, Eq)]
struct VerificationSnapshot {
    record: InstallRecord,
    files: Vec<(u64, Option<std::time::SystemTime>)>,
}

#[derive(Clone)]
struct RuntimeRoots {
    cache: PathBuf,
    home: PathBuf,
}

#[derive(Clone)]
struct PinnedFile {
    path: String,
    size: u64,
    sha256: String,
}

#[derive(Clone)]
struct Artifact {
    version: String,
    size: u64,
    sha256: String,
    url: String,
    executable: String,
    files: Vec<PinnedFile>,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct InstallRecord {
    format: u32,
    install_id: String,
    version: String,
    archive_sha256: String,
}

impl RuntimeRoots {
    fn for_app(app: &tauri::AppHandle) -> Result<Self, String> {
        Ok(Self {
            cache: app
                .path()
                .app_cache_dir()
                .map_err(|_| "FRIDAY's runtime cache is unavailable.")?
                .join("deepseek-harness"),
            home: app
                .path()
                .app_data_dir()
                .map_err(|_| "FRIDAY's Harness data directory is unavailable.")?
                .join("harness/deepseek"),
        })
    }

    fn active(&self) -> PathBuf {
        self.cache.join("active.json")
    }

    fn installation(&self, record: &InstallRecord) -> PathBuf {
        self.cache.join("installs").join(&record.install_id)
    }
}

fn pinned_artifact() -> Artifact {
    let files = [
        (
            "deepseek_harness_runtime/__init__.py",
            9344,
            "c08af0295d997d8960fa70a4ee69db763b738954f4c13c410ceb924924f42abb",
        ),
        (
            "deepseek_harness_runtime/_resources.py",
            6168,
            "c0994b7588113ba238fc3f086f4e6e9a202c2336296561897a3edaff30a68f6d",
        ),
        (
            "deepseek_harness_runtime/deepseek-harness-runtime.json",
            62,
            "ec73c74ade71bd942dc9937ef927bcb44240ee22041bf76237ac78824ce63ede",
        ),
        (
            "deepseek_harness_runtime/runtime/deepseek-harness-sdk-runtime-win-x64-rg.exe",
            5_429_760,
            "f9dde63498b3193f098355dbec97af99dc4f6b8fa0df5ed04114a03012c042cb",
        ),
        (
            EXECUTABLE,
            147_907_584,
            "a3a56fad32059c85e520d892821e50ce5fe4ebcc88eac2c48839f4207efc8e39",
        ),
        (
            "deepseek_harness_runtime/runtime/win-x64/downloads.json",
            6630,
            "c683efdf7ebe13946d58c9139f900f39a9c384f0465371fd33dddb01894ece23",
        ),
        (
            "deepseek_harness_runtime_bin-0.2.2rc2.dist-info/METADATA",
            11580,
            "23e0dd8eaf3d10beb9feca48a113483b9039180932aa0823e61da14e5842c461",
        ),
        (
            "deepseek_harness_runtime_bin-0.2.2rc2.dist-info/WHEEL",
            94,
            "380fa012059b2e78744dfe89acb38c151e2f39663841b04c499b8dea8b32f90d",
        ),
        (
            "deepseek_harness_runtime_bin-0.2.2rc2.dist-info/entry_points.txt",
            54,
            "24203f9e7f8569b83343ea0ca088c2c3990ed0707d27a88ba6f7b04cacd45a7e",
        ),
        (
            "deepseek_harness_runtime_bin-0.2.2rc2.dist-info/licenses/LICENSE",
            1065,
            "ebb4f09972aee8608be255debaf78451a68e95c290f55c240dec2ecfa16ea6be",
        ),
        (
            "deepseek_harness_runtime_bin-0.2.2rc2.dist-info/licenses/THIRD_PARTY_NOTICES.md",
            26763,
            "4bd8832885ca31daf3e480fb950b9e849446438c0089b05fab67d6c2673fa2ef",
        ),
        (
            "deepseek_harness_runtime_bin-0.2.2rc2.dist-info/RECORD",
            1336,
            "22a184af54cdeb552e6e8218c06c1e7ec2d4528240ca77367ab1e610ff5a282e",
        ),
    ]
    .into_iter()
    .map(|(path, size, sha256)| PinnedFile {
        path: path.to_string(),
        size,
        sha256: sha256.to_string(),
    })
    .collect();
    Artifact {
        version: RUNTIME_VERSION.to_string(),
        size: ARCHIVE_SIZE,
        sha256: ARCHIVE_SHA256.to_string(),
        url: ARCHIVE_URL.to_string(),
        executable: EXECUTABLE.to_string(),
        files,
    }
}

impl DshRuntimeManager {
    /// Lightweight polling. `installed` means structurally present; only a full
    /// install/launch verification sets `integrityVerified` in this process.
    pub fn status(&self, app: &tauri::AppHandle) -> Result<DshRuntimeStatus, String> {
        self.status_in(&RuntimeRoots::for_app(app)?, &pinned_artifact())
    }

    pub async fn install(
        &self,
        app: &tauri::AppHandle,
        repair: bool,
    ) -> Result<DshRuntimeStatus, String> {
        if !cfg!(all(windows, target_arch = "x86_64")) {
            return Err("The pinned Harness runtime requires 64-bit Windows.".into());
        }
        self.install_in(RuntimeRoots::for_app(app)?, pinned_artifact(), repair, None)
            .await
    }

    /// Rechecks all pinned files immediately before the caller starts a process.
    /// The caller must still supply `--profile sdk` and this explicit DSH_HOME.
    pub async fn verified_paths(&self, app: &tauri::AppHandle) -> Result<DshRuntimePaths, String> {
        let _operation = self.operation.lock().await;
        let roots = RuntimeRoots::for_app(app)?;
        let artifact = pinned_artifact();
        let verify_roots = roots.clone();
        let verify_artifact = artifact.clone();
        let outcome = blocking(move || verify_install(&verify_roots, &verify_artifact)).await;
        match outcome {
            Ok(record) => {
                ensure_directory(&roots.home)?;
                self.report(
                    &roots,
                    &artifact,
                    DshRuntimePhase::Ready,
                    artifact.size,
                    "Harness runtime verified.",
                    true,
                )?;
                Ok(DshRuntimePaths {
                    executable: roots.installation(&record).join(&artifact.executable),
                    home: roots.home,
                    version: artifact.version,
                    archive_sha256: artifact.sha256,
                })
            }
            Err(error) => {
                self.report(&roots, &artifact, DshRuntimePhase::Error, 0, &error, false)?;
                Err(error)
            }
        }
    }

    fn status_in(
        &self,
        roots: &RuntimeRoots,
        artifact: &Artifact,
    ) -> Result<DshRuntimeStatus, String> {
        let progress = self
            .progress
            .lock()
            .map_err(|_| "Runtime status is unavailable.")?
            .clone();
        let installed = structurally_installed(roots, artifact);
        if let Some(mut status) = progress {
            status.installed = installed;
            let was_verified = status.integrity_verified;
            status.integrity_verified &= installed;
            if was_verified {
                let snapshot = verification_snapshot(roots, artifact).ok();
                let verified = self
                    .verification
                    .lock()
                    .map_err(|_| "Runtime status is unavailable.")?;
                if !installed || snapshot.is_none() || snapshot.as_ref() != verified.as_ref() {
                    status.integrity_verified = false;
                    status.phase = if installed {
                        DshRuntimePhase::Installed
                    } else {
                        DshRuntimePhase::Error
                    };
                    status.message =
                        "Runtime files changed; integrity must be rechecked before starting."
                            .to_string();
                }
            }
            return Ok(status);
        }
        let invalid = roots.active().exists() && !installed;
        Ok(DshRuntimeStatus {
            phase: if invalid {
                DshRuntimePhase::Error
            } else if installed {
                DshRuntimePhase::Installed
            } else {
                DshRuntimePhase::NotInstalled
            },
            version: artifact.version.clone(),
            installed,
            integrity_verified: false,
            downloaded_bytes: 0,
            total_bytes: artifact.size,
            message: if invalid {
                "Runtime files are incomplete. Repair the Harness runtime."
            } else if installed {
                "Runtime installed; integrity is checked before starting."
            } else {
                "Install the official Harness runtime to start a session."
            }
            .to_string(),
        })
    }

    fn report(
        &self,
        roots: &RuntimeRoots,
        artifact: &Artifact,
        phase: DshRuntimePhase,
        downloaded_bytes: u64,
        message: &str,
        verified: bool,
    ) -> Result<(), String> {
        *self
            .verification
            .lock()
            .map_err(|_| "Runtime status is unavailable.")? = if verified {
            Some(verification_snapshot(roots, artifact)?)
        } else {
            None
        };
        *self
            .progress
            .lock()
            .map_err(|_| "Runtime status is unavailable.")? = Some(DshRuntimeStatus {
            phase,
            version: artifact.version.clone(),
            installed: structurally_installed(roots, artifact),
            integrity_verified: verified,
            downloaded_bytes,
            total_bytes: artifact.size,
            message: message.to_string(),
        });
        Ok(())
    }

    async fn install_in(
        &self,
        roots: RuntimeRoots,
        artifact: Artifact,
        repair: bool,
        local_archive: Option<PathBuf>,
    ) -> Result<DshRuntimeStatus, String> {
        let _operation = self.operation.lock().await;
        let outcome = self
            .perform_install(&roots, &artifact, repair, local_archive)
            .await;
        if let Err(error) = outcome {
            self.report(&roots, &artifact, DshRuntimePhase::Error, 0, &error, false)?;
            return Err(error);
        }
        self.report(
            &roots,
            &artifact,
            DshRuntimePhase::Ready,
            artifact.size,
            "Official Harness runtime installed and verified.",
            true,
        )?;
        self.status_in(&roots, &artifact)
    }

    async fn perform_install(
        &self,
        roots: &RuntimeRoots,
        artifact: &Artifact,
        repair: bool,
        local_archive: Option<PathBuf>,
    ) -> Result<(), String> {
        ensure_directory(&roots.cache)?;
        if roots.active().exists() && !repair {
            let check_roots = roots.clone();
            let check_artifact = artifact.clone();
            blocking(move || verify_install(&check_roots, &check_artifact)).await?;
            return Ok(());
        }
        let staging_parent = roots.cache.join("staging");
        let installs = roots.cache.join("installs");
        ensure_directory(&staging_parent)?;
        ensure_directory(&installs)?;
        let staging = staging_parent.join(uuid::Uuid::now_v7().to_string());
        std::fs::create_dir(&staging).map_err(|_| "Could not reserve runtime staging space.")?;
        let _staging_guard = StagingDirectory(staging.clone());
        let archive = staging.join("runtime.whl");
        self.report(
            roots,
            artifact,
            DshRuntimePhase::Downloading,
            0,
            "Downloading the pinned official Harness runtime.",
            false,
        )?;
        if let Some(source) = local_archive {
            // Only tests supply this internal input; the public installer always
            // uses the pinned official URL and never reads an arbitrary package.
            tokio::fs::copy(source, &archive)
                .await
                .map_err(|_| "Could not read the runtime installation fixture.")?;
        } else {
            self.download(roots, artifact, &archive).await?;
        }
        self.report(
            roots,
            artifact,
            DshRuntimePhase::Verifying,
            artifact.size,
            "Checking the runtime package identity and SHA-256.",
            false,
        )?;
        let check_archive = archive.clone();
        let check_artifact = artifact.clone();
        blocking(move || verify_file(&check_archive, check_artifact.size, &check_artifact.sha256))
            .await?;
        let extracted = staging.join("extracted");
        self.report(
            roots,
            artifact,
            DshRuntimePhase::Extracting,
            artifact.size,
            "Extracting verified runtime resources and license notices.",
            false,
        )?;
        extract_archive(&archive, &extracted).await?;
        let check_extracted = extracted.clone();
        let check_artifact = artifact.clone();
        blocking(move || verify_directory(&check_extracted, &check_artifact, false)).await?;
        let record = InstallRecord {
            format: 1,
            install_id: format!("{}-{}", artifact.version, uuid::Uuid::now_v7()),
            version: artifact.version.clone(),
            archive_sha256: artifact.sha256.clone(),
        };
        let manifest =
            serde_json::to_vec(&record).map_err(|_| "Could not encode runtime install record.")?;
        write_new_file(&extracted.join(INSTALL_MANIFEST), &manifest)?;
        let installed = roots.installation(&record);
        std::fs::rename(&extracted, &installed)
            .map_err(|_| "Could not promote the verified runtime.")?;
        // Atomic small-file replacement: a failed repair never removes the old
        // active pointer, old installation, or persistent Harness home.
        replace_active_record(roots, &manifest)?;
        Ok(())
    }

    async fn download(
        &self,
        roots: &RuntimeRoots,
        artifact: &Artifact,
        destination: &Path,
    ) -> Result<(), String> {
        let client = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(20))
            .timeout(Duration::from_secs(300))
            .build()
            .map_err(|_| "Could not initialize the runtime download.")?;
        let response = client
            .get(&artifact.url)
            .send()
            .await
            .map_err(|_| "Runtime download failed. Check your connection and retry.")?;
        if !response.status().is_success() {
            return Err("The official runtime download is unavailable. Retry later.".into());
        }
        if response
            .content_length()
            .is_some_and(|size| size != artifact.size)
        {
            return Err("The runtime package length does not match the pinned release.".into());
        }
        let mut file = tokio::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(destination)
            .await
            .map_err(|_| "Could not create the runtime download file.")?;
        let mut stream = response.bytes_stream();
        let mut received = 0_u64;
        let mut reported = 0_u64;
        while let Some(chunk) = stream.next().await {
            let chunk =
                chunk.map_err(|_| "The runtime download was interrupted. Retry installation.")?;
            received = received
                .checked_add(chunk.len() as u64)
                .ok_or("Runtime download exceeded its size limit.")?;
            if received > artifact.size {
                return Err("Runtime download exceeded its size limit.".into());
            }
            file.write_all(&chunk)
                .await
                .map_err(|_| "Could not save the runtime download. Check free disk space.")?;
            if received.saturating_sub(reported) >= 1024 * 1024 {
                self.report(
                    roots,
                    artifact,
                    DshRuntimePhase::Downloading,
                    received,
                    "Downloading the pinned official Harness runtime.",
                    false,
                )?;
                reported = received;
            }
        }
        if received != artifact.size {
            return Err("The runtime download is incomplete. Retry installation.".into());
        }
        file.sync_all()
            .await
            .map_err(|_| "Could not finish saving the runtime package.")?;
        Ok(())
    }
}

struct StagingDirectory(PathBuf);
impl Drop for StagingDirectory {
    fn drop(&mut self) {
        // This exact UUID directory was exclusively created by this operation.
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

async fn blocking<T: Send + 'static>(
    operation: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tokio::task::spawn_blocking(operation)
        .await
        .map_err(|_| "Runtime verification could not finish.")?
}

fn reject_link(path: &Path) -> Result<std::fs::Metadata, String> {
    let metadata = std::fs::symlink_metadata(path)
        .map_err(|_| "Runtime files are missing. Repair the Harness runtime.")?;
    let mut linked = metadata.file_type().is_symlink();
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        linked |= metadata.file_attributes() & 0x400 != 0;
    }
    if linked {
        return Err("Runtime links are not supported. Repair the Harness runtime.".into());
    }
    Ok(metadata)
}

fn ensure_directory(path: &Path) -> Result<(), String> {
    std::fs::create_dir_all(path).map_err(|_| "Could not create FRIDAY's runtime directory.")?;
    if !reject_link(path)?.is_dir() {
        return Err("Runtime storage is not a directory.".into());
    }
    Ok(())
}

fn read_record(path: &Path, artifact: &Artifact) -> Result<InstallRecord, String> {
    if !reject_link(path)?.is_file() {
        return Err("Runtime installation record is invalid. Repair the runtime.".into());
    }
    let mut bytes = Vec::new();
    std::fs::File::open(path)
        .map_err(|_| "Runtime installation record is unavailable.")?
        .take(RECORD_LIMIT + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "Runtime installation record is unavailable.")?;
    if bytes.len() as u64 > RECORD_LIMIT {
        return Err("Runtime installation record is invalid. Repair the runtime.".into());
    }
    let record: InstallRecord = serde_json::from_slice(&bytes)
        .map_err(|_| "Runtime installation record is invalid. Repair the runtime.")?;
    let suffix = record
        .install_id
        .strip_prefix(&format!("{}-", artifact.version));
    if record.format != 1
        || record.version != artifact.version
        || record.archive_sha256 != artifact.sha256
        || !suffix
            .is_some_and(|id| uuid::Uuid::parse_str(id).is_ok_and(|uuid| uuid.to_string() == id))
    {
        return Err("Runtime installation identity is invalid. Repair the runtime.".into());
    }
    Ok(record)
}

fn structurally_installed(roots: &RuntimeRoots, artifact: &Artifact) -> bool {
    let Ok(record) = read_record(&roots.active(), artifact) else {
        return false;
    };
    let root = roots.installation(&record);
    artifact
        .files
        .iter()
        .all(|file| root.join(&file.path).is_file())
        && root.join(INSTALL_MANIFEST).is_file()
}

fn verification_snapshot(
    roots: &RuntimeRoots,
    artifact: &Artifact,
) -> Result<VerificationSnapshot, String> {
    reject_link(&roots.cache)?;
    reject_link(&roots.cache.join("installs"))?;
    let record = read_record(&roots.active(), artifact)?;
    let directory = roots.installation(&record);
    reject_link(&directory)?;
    if read_record(&directory.join(INSTALL_MANIFEST), artifact)? != record {
        return Err("Runtime installation records disagree. Repair the runtime.".into());
    }
    let mut files = Vec::with_capacity(artifact.files.len());
    for file in &artifact.files {
        let metadata = reject_link(&directory.join(&file.path))?;
        if !metadata.is_file() || metadata.len() != file.size {
            return Err("Runtime resources changed. Repair the runtime.".into());
        }
        files.push((metadata.len(), metadata.modified().ok()));
    }
    Ok(VerificationSnapshot { record, files })
}

fn verify_install(roots: &RuntimeRoots, artifact: &Artifact) -> Result<InstallRecord, String> {
    reject_link(&roots.cache)?;
    reject_link(&roots.cache.join("installs"))?;
    let record = read_record(&roots.active(), artifact)?;
    let directory = roots.installation(&record);
    if read_record(&directory.join(INSTALL_MANIFEST), artifact)? != record {
        return Err("Runtime installation records disagree. Repair the runtime.".into());
    }
    verify_directory(&directory, artifact, true)?;
    Ok(record)
}

fn verify_directory(
    directory: &Path,
    artifact: &Artifact,
    allow_manifest: bool,
) -> Result<(), String> {
    let mut expected: HashSet<String> = artifact
        .files
        .iter()
        .map(|file| file.path.clone())
        .collect();
    if allow_manifest {
        expected.insert(INSTALL_MANIFEST.to_string());
    }
    let mut directories = vec![directory.to_path_buf()];
    let mut seen = 0_usize;
    while let Some(parent) = directories.pop() {
        if !reject_link(&parent)?.is_dir() {
            return Err("Runtime resource directory is invalid.".into());
        }
        let entries =
            std::fs::read_dir(&parent).map_err(|_| "Could not inspect runtime resources.")?;
        for entry in entries {
            let path = entry
                .map_err(|_| "Could not inspect runtime resources.")?
                .path();
            seen += 1;
            if seen > 128 {
                return Err("Runtime resources exceed the pinned inventory.".into());
            }
            let metadata = reject_link(&path)?;
            if metadata.is_dir() {
                directories.push(path);
                continue;
            }
            let relative = path
                .strip_prefix(directory)
                .map_err(|_| "Runtime resource path is invalid.")?
                .to_str()
                .ok_or("Runtime resource path is invalid.")?
                .replace('\\', "/");
            if !metadata.is_file() || !expected.remove(&relative) {
                return Err("Runtime contains unexpected resources. Repair the runtime.".into());
            }
        }
    }
    if !expected.is_empty() {
        return Err("Runtime resources are incomplete. Repair the runtime.".into());
    }
    for file in &artifact.files {
        verify_file(&directory.join(&file.path), file.size, &file.sha256)?;
    }
    Ok(())
}

fn verify_file(path: &Path, expected_size: u64, expected_hash: &str) -> Result<(), String> {
    let metadata = reject_link(path)?;
    if !metadata.is_file() || metadata.len() != expected_size {
        return Err("Runtime package or resource length does not match the pinned release.".into());
    }
    let mut bytes = Vec::new();
    std::fs::File::open(path)
        .map_err(|_| "Could not open a runtime resource.")?
        .take(expected_size + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "Could not verify a runtime resource.")?;
    if bytes.len() as u64 != expected_size || sha256(&bytes)? != expected_hash {
        return Err(
            "Runtime SHA-256 does not match the pinned release. Repair the runtime.".into(),
        );
    }
    Ok(())
}

fn sha256(bytes: &[u8]) -> Result<String, String> {
    #[cfg(windows)]
    {
        use windows::Win32::Security::Cryptography::{BCryptHash, BCRYPT_SHA256_ALG_HANDLE};
        let mut digest = [0_u8; 32];
        let status = unsafe { BCryptHash(BCRYPT_SHA256_ALG_HANDLE, None, bytes, &mut digest) };
        if status.0 < 0 {
            return Err("Windows could not verify the runtime fingerprint.".into());
        }
        Ok(digest.iter().map(|byte| format!("{byte:02x}")).collect())
    }
    #[cfg(not(windows))]
    {
        let _ = bytes;
        Err("Runtime fingerprint verification requires Windows.".into())
    }
}

fn write_new_file(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
        .map_err(|_| "Could not reserve the runtime installation record.")?;
    file.write_all(bytes)
        .and_then(|_| file.sync_all())
        .map_err(|_| "Could not save the runtime installation record.".to_string())
}

fn replace_active_record(roots: &RuntimeRoots, bytes: &[u8]) -> Result<(), String> {
    let temporary = roots
        .cache
        .join(format!("active-{}.tmp", uuid::Uuid::now_v7()));
    write_new_file(&temporary, bytes)?;
    let result = std::fs::rename(&temporary, roots.active()).map_err(|_| {
        "Could not activate the verified runtime; the previous install was retained.".to_string()
    });
    if result.is_err() {
        let _ = std::fs::remove_file(temporary);
    }
    result
}

// Fixed program; archive and destination paths are environment data, never
// interpolated into shell source. Validate the ENTIRE directory before writing.
const EXTRACT_SCRIPT: &str = r#"
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
try {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $archive = [IO.Compression.ZipFile]::OpenRead($env:FRIDAY_DSH_ARCHIVE)
    try {
        if ($archive.Entries.Count -gt 64) { throw 'count' }
        $seen = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
        $files = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
        $expanded = [long]0
        $root = [IO.Path]::GetFullPath($env:FRIDAY_DSH_DESTINATION).TrimEnd('\') + '\'
        foreach ($entry in $archive.Entries) {
            $name = $entry.FullName
            if ([string]::IsNullOrEmpty($name) -or $name.Contains('\') -or $name.StartsWith('/') -or $name -match '[^\x20-\x7e]|[:<>"|?*]') { throw 'name' }
            $relative = $name.TrimEnd('/')
            if (-not $seen.Add($relative)) { throw 'duplicate' }
            foreach ($segment in $relative.Split('/')) {
                if ($segment -eq '' -or $segment -eq '.' -or $segment -eq '..' -or $segment.EndsWith('.') -or $segment.EndsWith(' ') -or $segment -match '^(?i:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[1-9]|LPT[1-9])(\..*)?$') { throw 'segment' }
            }
            $unixType = ($entry.ExternalAttributes -shr 16) -band 0xF000
            if ($unixType -eq 0xA000 -or (($entry.ExternalAttributes -band 0x400) -ne 0)) { throw 'link' }
            $target = [IO.Path]::GetFullPath([IO.Path]::Combine($root, $relative.Replace('/', '\')))
            if (-not $target.StartsWith($root, [StringComparison]::OrdinalIgnoreCase)) { throw 'escape' }
            if ($entry.Length -gt 167772160 -or $entry.Length -lt 0) { throw 'size' }
            $expanded += $entry.Length
            if ($expanded -gt 209715200) { throw 'expanded' }
            if (-not $name.EndsWith('/')) { [void]$files.Add($relative) }
        }
        foreach ($relative in $seen) {
            $parts = $relative.Split('/')
            for ($i = 1; $i -lt $parts.Length; $i++) {
                if ($files.Contains(($parts[0..($i - 1)] -join '/'))) { throw 'conflict' }
            }
        }
        if ([IO.Directory]::Exists($root)) { throw 'destination' }
        [void][IO.Directory]::CreateDirectory($root)
        foreach ($entry in $archive.Entries) {
            $target = [IO.Path]::GetFullPath([IO.Path]::Combine($root, $entry.FullName.TrimEnd('/').Replace('/', '\')))
            if ($entry.FullName.EndsWith('/')) { [void][IO.Directory]::CreateDirectory($target); continue }
            [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($target))
            $source = $entry.Open()
            try {
                $destination = [IO.File]::Open($target, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
                try {
                    $buffer = [byte[]]::new(65536)
                    $written = [long]0
                    while (($read = $source.Read($buffer, 0, $buffer.Length)) -gt 0) {
                        $written += $read
                        if ($written -gt $entry.Length) { throw 'length' }
                        $destination.Write($buffer, 0, $read)
                    }
                    if ($written -ne $entry.Length) { throw 'length' }
                    $destination.Flush($true)
                } finally { $destination.Dispose() }
            } finally { $source.Dispose() }
        }
    } finally { $archive.Dispose() }
} catch { [Console]::Error.WriteLine('DSH_ARCHIVE_REJECTED'); exit 1 }
"#;

async fn extract_archive(archive: &Path, destination: &Path) -> Result<(), String> {
    let system_root =
        std::env::var_os("SystemRoot").ok_or("Windows runtime extraction is unavailable.")?;
    let powershell =
        PathBuf::from(&system_root).join("System32/WindowsPowerShell/v1.0/powershell.exe");
    let mut command = tokio::process::Command::new(powershell);
    command
        .env_clear()
        .env("SystemRoot", &system_root)
        .env("WINDIR", &system_root)
        .env("FRIDAY_DSH_ARCHIVE", archive)
        .env("FRIDAY_DSH_DESTINATION", destination)
        .args([
            "-NoLogo",
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            EXTRACT_SCRIPT,
        ])
        .kill_on_drop(true);
    #[cfg(windows)]
    command.creation_flags(0x08000000);
    let output = tokio::time::timeout(Duration::from_secs(120), command.output())
        .await
        .map_err(|_| "Runtime extraction timed out. Retry installation.")?
        .map_err(|_| "Windows PowerShell could not extract the runtime package.")?;
    if !output.status.success() {
        return Err(
            "The runtime archive could not be safely extracted. Retry installation.".into(),
        );
    }
    Ok(())
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use std::sync::Arc;

    struct Fixture {
        root: PathBuf,
    }
    impl Fixture {
        fn new() -> Self {
            let root = std::env::current_dir()
                .unwrap()
                .join("scratch/dsh-runtime-provision-tests")
                .join(uuid::Uuid::now_v7().to_string());
            std::fs::create_dir_all(&root).unwrap();
            Self { root }
        }
        fn roots(&self) -> RuntimeRoots {
            RuntimeRoots {
                cache: self.root.join("cache"),
                home: self.root.join("home"),
            }
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.root);
        }
    }

    struct ZipEntry<'a> {
        name: &'a str,
        data: &'a [u8],
        declared: Option<u32>,
        attributes: u32,
    }
    fn entry<'a>(name: &'a str, data: &'a [u8]) -> ZipEntry<'a> {
        ZipEntry {
            name,
            data,
            declared: None,
            attributes: 0,
        }
    }
    fn word(bytes: &mut Vec<u8>, value: u16) {
        bytes.extend(value.to_le_bytes());
    }
    fn dword(bytes: &mut Vec<u8>, value: u32) {
        bytes.extend(value.to_le_bytes());
    }
    fn crc32(bytes: &[u8]) -> u32 {
        let mut crc = !0_u32;
        for byte in bytes {
            crc ^= *byte as u32;
            for _ in 0..8 {
                crc = (crc >> 1) ^ (0xedb88320_u32 & 0_u32.wrapping_sub(crc & 1));
            }
        }
        !crc
    }
    /// Small stored-ZIP fixture builder; production extraction remains .NET.
    fn zip(path: &Path, entries: &[ZipEntry<'_>]) -> Vec<u8> {
        let mut bytes = Vec::new();
        let mut central = Vec::new();
        for item in entries {
            let offset = bytes.len() as u32;
            let size = item.data.len() as u32;
            let declared = item.declared.unwrap_or(size);
            dword(&mut bytes, 0x04034b50);
            word(&mut bytes, 20);
            word(&mut bytes, 0);
            word(&mut bytes, 0);
            word(&mut bytes, 0);
            word(&mut bytes, 0);
            dword(&mut bytes, crc32(item.data));
            dword(&mut bytes, size);
            dword(&mut bytes, declared);
            word(&mut bytes, item.name.len() as u16);
            word(&mut bytes, 0);
            bytes.extend(item.name.as_bytes());
            bytes.extend(item.data);
            dword(&mut central, 0x02014b50);
            word(&mut central, 0x0314);
            word(&mut central, 20);
            word(&mut central, 0);
            word(&mut central, 0);
            word(&mut central, 0);
            word(&mut central, 0);
            dword(&mut central, crc32(item.data));
            dword(&mut central, size);
            dword(&mut central, declared);
            word(&mut central, item.name.len() as u16);
            word(&mut central, 0);
            word(&mut central, 0);
            word(&mut central, 0);
            word(&mut central, 0);
            dword(&mut central, item.attributes);
            dword(&mut central, offset);
            central.extend(item.name.as_bytes());
        }
        let start = bytes.len() as u32;
        let central_len = central.len() as u32;
        bytes.extend(central);
        dword(&mut bytes, 0x06054b50);
        word(&mut bytes, 0);
        word(&mut bytes, 0);
        word(&mut bytes, entries.len() as u16);
        word(&mut bytes, entries.len() as u16);
        dword(&mut bytes, central_len);
        dword(&mut bytes, start);
        word(&mut bytes, 0);
        std::fs::write(path, &bytes).unwrap();
        bytes
    }
    fn artifact(path: &Path) -> Artifact {
        let entries = [
            entry("runtime/runtime.exe", b"runtime fixture"),
            entry("runtime/rg.exe", b"sidecar fixture"),
            entry("licenses/LICENSE", b"MIT fixture"),
        ];
        let bytes = zip(path, &entries);
        Artifact {
            version: "test-1".to_string(),
            size: bytes.len() as u64,
            sha256: sha256(&bytes).unwrap(),
            url: "http://127.0.0.1:1/never".to_string(),
            executable: entries[0].name.to_string(),
            files: entries
                .iter()
                .map(|item| PinnedFile {
                    path: item.name.to_string(),
                    size: item.data.len() as u64,
                    sha256: sha256(item.data).unwrap(),
                })
                .collect(),
        }
    }

    #[test]
    fn frozen_identity_and_inventory_are_explicit() {
        let pinned = pinned_artifact();
        assert_eq!(pinned.version, "0.2.2rc2");
        assert_eq!(pinned.size, 86_959_936);
        assert_eq!(pinned.files.len(), 12);
        assert_eq!(
            pinned
                .files
                .iter()
                .map(|file| &file.path)
                .collect::<HashSet<_>>()
                .len(),
            12
        );
        assert!(pinned
            .files
            .iter()
            .any(|file| file.path.ends_with("THIRD_PARTY_NOTICES.md")));
        assert!(pinned
            .files
            .iter()
            .any(|file| file.path.ends_with("-rg.exe")));
        assert_eq!(
            sha256(b"abc").unwrap(),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[test]
    fn rejects_wrong_archive_length_and_digest() {
        let fixture = Fixture::new();
        let path = fixture.root.join("fixture.whl");
        let pinned = artifact(&path);
        assert!(verify_file(&path, pinned.size + 1, &pinned.sha256).is_err());
        assert!(verify_file(&path, pinned.size, &"0".repeat(64)).is_err());
        assert!(verify_file(&path, pinned.size, &pinned.sha256).is_ok());
    }

    #[tokio::test]
    async fn installs_idempotently_verifies_and_repairs_corruption() {
        let fixture = Fixture::new();
        let archive = fixture.root.join("fixture.whl");
        let pinned = artifact(&archive);
        let roots = fixture.roots();
        ensure_directory(&roots.home).unwrap();
        std::fs::write(roots.home.join("keep.txt"), b"persistent").unwrap();
        let manager = DshRuntimeManager::default();
        assert_eq!(
            manager.status_in(&roots, &pinned).unwrap().phase,
            DshRuntimePhase::NotInstalled
        );
        let result = manager
            .install_in(roots.clone(), pinned.clone(), false, Some(archive.clone()))
            .await
            .unwrap();
        assert!(result.installed && result.integrity_verified);
        let original = verify_install(&roots, &pinned).unwrap();
        manager
            .install_in(roots.clone(), pinned.clone(), false, Some(archive.clone()))
            .await
            .unwrap();
        assert_eq!(original, verify_install(&roots, &pinned).unwrap());
        let cold = DshRuntimeManager::default()
            .status_in(&roots, &pinned)
            .unwrap();
        assert_eq!(cold.phase, DshRuntimePhase::Installed);
        assert!(!cold.integrity_verified);
        std::fs::write(
            roots.installation(&original).join(&pinned.executable),
            b"corrupt fixture",
        )
        .unwrap();
        assert!(verify_install(&roots, &pinned).is_err());
        assert!(
            !manager
                .status_in(&roots, &pinned)
                .unwrap()
                .integrity_verified
        );
        assert!(manager
            .install_in(roots.clone(), pinned.clone(), false, Some(archive.clone()))
            .await
            .is_err());
        manager
            .install_in(roots.clone(), pinned.clone(), true, Some(archive))
            .await
            .unwrap();
        assert_ne!(original, verify_install(&roots, &pinned).unwrap());
        assert!(roots.installation(&original).is_dir());
        assert_eq!(
            std::fs::read(roots.home.join("keep.txt")).unwrap(),
            b"persistent"
        );
        assert_eq!(
            std::fs::read_dir(roots.cache.join("staging"))
                .unwrap()
                .count(),
            0
        );
    }

    #[tokio::test]
    async fn failed_repair_retains_usable_prior_installation() {
        let fixture = Fixture::new();
        let archive = fixture.root.join("fixture.whl");
        let pinned = artifact(&archive);
        let roots = fixture.roots();
        let manager = DshRuntimeManager::default();
        manager
            .install_in(roots.clone(), pinned.clone(), false, Some(archive.clone()))
            .await
            .unwrap();
        let original = std::fs::read(roots.active()).unwrap();
        std::fs::write(&archive, b"corrupted").unwrap();
        assert!(manager
            .install_in(roots.clone(), pinned.clone(), true, Some(archive))
            .await
            .is_err());
        assert_eq!(original, std::fs::read(roots.active()).unwrap());
        assert!(verify_install(&roots, &pinned).is_ok());
        let status = manager.status_in(&roots, &pinned).unwrap();
        assert!(status.installed);
        assert_eq!(status.phase, DshRuntimePhase::Error);
        assert!(!status
            .message
            .contains(&fixture.root.to_string_lossy().to_string()));
    }

    #[tokio::test]
    async fn offline_install_is_actionable_and_preserves_active_pointer() {
        let fixture = Fixture::new();
        let archive = fixture.root.join("fixture.whl");
        let mut pinned = artifact(&archive);
        let roots = fixture.roots();
        let manager = DshRuntimeManager::default();
        manager
            .install_in(roots.clone(), pinned.clone(), false, Some(archive))
            .await
            .unwrap();
        let old = std::fs::read(roots.active()).unwrap();
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        pinned.url = format!("http://{}/runtime", listener.local_addr().unwrap());
        drop(listener);
        let error = manager
            .install_in(roots.clone(), pinned.clone(), true, None)
            .await
            .unwrap_err();
        assert!(error.contains("connection"));
        assert_eq!(old, std::fs::read(roots.active()).unwrap());
        assert!(verify_install(&roots, &pinned).is_ok());
    }

    #[tokio::test]
    async fn serializes_install_operations() {
        let fixture = Fixture::new();
        let archive = fixture.root.join("fixture.whl");
        let pinned = artifact(&archive);
        let roots = fixture.roots();
        let manager = Arc::new(DshRuntimeManager::default());
        let guard = manager.operation.lock().await;
        let task_manager = manager.clone();
        let task_roots = roots.clone();
        let task_pinned = pinned.clone();
        let task = tokio::spawn(async move {
            task_manager
                .install_in(task_roots, task_pinned, false, Some(archive))
                .await
        });
        tokio::time::sleep(Duration::from_millis(50)).await;
        assert!(!task.is_finished());
        assert!(!roots.active().exists());
        drop(guard);
        let installed = task.await.expect("The serialized install task should join");
        assert!(
            installed.is_ok(),
            "The serialized runtime installation failed: {installed:?}"
        );
        assert!(verify_install(&roots, &pinned).is_ok());
    }

    #[tokio::test]
    async fn extraction_preflight_rejects_unsafe_archives_before_writing() {
        let fixture = Fixture::new();
        let names = [
            "../escape",
            "/rooted",
            "C:/rooted",
            "safe\\escape",
            "safe/NUL.txt",
            "safe/CONIN$",
            "safe/CONOUT$.txt",
            "safe/x:ads",
            "safe/..",
            "safe/name.",
            "safe/name ",
            "safe//empty",
            "safe/question?",
            "safe/\u{1}control",
            "safe/\u{e9}",
        ];
        for (index, name) in names.iter().enumerate() {
            let archive = fixture.root.join(format!("bad-{index}.zip"));
            let destination = fixture.root.join(format!("out-{index}"));
            zip(
                &archive,
                &[entry("safe/file", b"valid"), entry(name, b"bad")],
            );
            assert!(
                extract_archive(&archive, &destination).await.is_err(),
                "accepted {name}"
            );
            assert!(!destination.exists(), "wrote before validation for {name}");
        }
    }

    #[tokio::test]
    async fn extraction_rejects_duplicates_links_conflicts_and_resource_bounds() {
        let fixture = Fixture::new();
        let cases = [
            vec![entry("same", b"a"), entry("SAME", b"b")],
            vec![entry("parent", b"a"), entry("parent/child", b"b")],
            vec![entry("parent", b"a"), entry("parent/empty/", b"")],
            vec![ZipEntry {
                attributes: 0xa0000000,
                ..entry("symbolic", b"target")
            }],
            vec![ZipEntry {
                attributes: 0x400,
                ..entry("reparse", b"target")
            }],
            vec![ZipEntry {
                declared: Some(167_772_161),
                ..entry("huge", b"x")
            }],
            vec![
                ZipEntry {
                    declared: Some(150_000_000),
                    ..entry("one", b"x")
                },
                ZipEntry {
                    declared: Some(150_000_000),
                    ..entry("two", b"x")
                },
            ],
        ];
        for (index, entries) in cases.iter().enumerate() {
            let archive = fixture.root.join(format!("case-{index}.zip"));
            let destination = fixture.root.join(format!("out-{index}"));
            zip(&archive, entries);
            assert!(
                extract_archive(&archive, &destination).await.is_err(),
                "accepted case {index}"
            );
            assert!(!destination.exists());
        }
        let names: Vec<String> = (0..65).map(|index| format!("file-{index}")).collect();
        let entries: Vec<ZipEntry<'_>> = names.iter().map(|name| entry(name, b"x")).collect();
        let archive = fixture.root.join("many.zip");
        let destination = fixture.root.join("many-out");
        zip(&archive, &entries);
        assert!(extract_archive(&archive, &destination).await.is_err());
        assert!(!destination.exists());
    }

    #[tokio::test]
    async fn rejects_inventory_changes_and_escaping_install_record() {
        let fixture = Fixture::new();
        let archive = fixture.root.join("fixture.whl");
        let pinned = artifact(&archive);
        let roots = fixture.roots();
        let manager = DshRuntimeManager::default();
        manager
            .install_in(roots.clone(), pinned.clone(), false, Some(archive))
            .await
            .unwrap();
        let record = verify_install(&roots, &pinned).unwrap();
        let extra = roots.installation(&record).join("injected.js");
        std::fs::write(&extra, b"unexpected").unwrap();
        assert!(verify_install(&roots, &pinned).is_err());
        std::fs::remove_file(extra).unwrap();
        let mut escaped = record;
        escaped.install_id = "../outside".to_string();
        std::fs::write(roots.active(), serde_json::to_vec(&escaped).unwrap()).unwrap();
        assert!(verify_install(&roots, &pinned).is_err());
        assert!(!manager.status_in(&roots, &pinned).unwrap().installed);
    }

    #[tokio::test]
    async fn failed_pointer_promotion_keeps_previous_record() {
        use std::os::windows::fs::OpenOptionsExt;
        let fixture = Fixture::new();
        let archive = fixture.root.join("fixture.whl");
        let pinned = artifact(&archive);
        let roots = fixture.roots();
        let manager = DshRuntimeManager::default();
        manager
            .install_in(roots.clone(), pinned.clone(), false, Some(archive.clone()))
            .await
            .unwrap();
        let original = std::fs::read(roots.active()).unwrap();
        let lock = std::fs::OpenOptions::new()
            .read(true)
            .share_mode(1)
            .open(roots.active())
            .unwrap();
        assert!(manager
            .install_in(roots.clone(), pinned.clone(), true, Some(archive))
            .await
            .is_err());
        assert_eq!(original, std::fs::read(roots.active()).unwrap());
        drop(lock);
        assert!(verify_install(&roots, &pinned).is_ok());
    }

    #[tokio::test]
    #[ignore = "Requires the exact locally acquired official Windows wheel; no download or launch"]
    async fn pinned_official_archive_roundtrip() {
        let fixture = Fixture::new();
        let archive = std::env::var_os("FRIDAY_DSH_TEST_WHEEL")
            .map(PathBuf::from)
            .expect("Set FRIDAY_DSH_TEST_WHEEL to the pinned official wheel");
        let roots = fixture.roots();
        let manager = DshRuntimeManager::default();
        let pinned = pinned_artifact();
        let status = manager
            .install_in(roots.clone(), pinned.clone(), false, Some(archive))
            .await
            .unwrap();
        assert!(status.installed && status.integrity_verified);
        let record = verify_install(&roots, &pinned).unwrap();
        assert_eq!(record.version, RUNTIME_VERSION);
        assert!(roots
            .installation(&record)
            .join("deepseek_harness_runtime/runtime/deepseek-harness-sdk-runtime-win-x64-rg.exe")
            .is_file());
        assert!(roots
            .installation(&record)
            .join("deepseek_harness_runtime_bin-0.2.2rc2.dist-info/licenses/THIRD_PARTY_NOTICES.md")
            .is_file());
        assert!(
            !roots.home.exists(),
            "Installation must not acquire or initialize provider state"
        );
    }
}
