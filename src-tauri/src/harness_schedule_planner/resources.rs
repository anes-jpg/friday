//! Exact independently pinned recurrence resources. Office activation and
//! system Node discovery are deliberately outside this trust boundary.
use super::{PlannerControl, PlannerHostError, DIALECT, PLANNER_IDENTITY, PROTOCOL_VERSION};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs::{self, File, OpenOptions},
    io::Read,
    path::{Component, Path, PathBuf},
};

const INVENTORY: &[u8] = include_bytes!("../../resources/harness-schedule-planner/inventory.json");
const INVENTORY_SHA256: &str = "0cc64489d72cc8d98edc7e6c89e431aa21e5cee803bb2af69116806a9dead558";
const NODE_BYTES: u64 = 87_077_704;
const NODE_SHA256: &str = "247e9693d316da9857e44990e5e11709f596f18112251b8026ec6eed80bdf38a";
const NODE_LICENSE_BYTES: u64 = 148_217;
const NODE_LICENSE_SHA256: &str =
    "8cc9bb466b19fc7e7cc99d03e9df1132021fda8b01eea2624c58bb372dbef576";
const PACKAGE_RESOURCE_PATH: &str = "resources/harness-schedule-planner";
const RUNTIME_RESOURCE_PATH: &str = "resources/harness-schedule-runtime/win-x64";
const MAX_FILES: usize = 128;
const MAX_PAYLOAD_FILE: u64 = 256 * 1024;
const MAX_PAYLOAD_TOTAL: u64 = 1024 * 1024;

/// Native resource resolution only. Never deserialize executable/module roots
/// from a request, schedule, provider, webview, or model-generated arguments.
#[derive(Clone, Debug)]
pub(crate) struct PlannerRoots {
    package_root: PathBuf,
    node: PathBuf,
    node_license: PathBuf,
}
impl PlannerRoots {
    pub(crate) fn new(package_root: PathBuf, node: PathBuf, node_license: PathBuf) -> Self {
        Self {
            package_root,
            node,
            node_license,
        }
    }

    /// Resolve only the two exact resource-local directories declared in
    /// tauri.conf.json. The caller supplies Tauri's native resource_dir; no
    /// Office activation/cache, PATH runtime or request-controlled fallback is
    /// consulted. These paths remain untrusted until verify retains their pins.
    pub(crate) fn from_resource_dir(resource_dir: &Path) -> Result<Self, PlannerHostError> {
        if !resource_dir.is_absolute() {
            return Err(PlannerHostError::Unavailable);
        }
        let runtime = resource_dir.join(RUNTIME_RESOURCE_PATH);
        Ok(Self::new(
            resource_dir.join(PACKAGE_RESOURCE_PATH),
            runtime.join("node.exe"),
            runtime.join("LICENSE"),
        ))
    }
}
pub(super) struct VerifiedPlannerRuntime {
    pub(super) node: PathBuf,
    pub(super) entry: PathBuf,
    pub(super) root: PathBuf,
    pub(super) system_root: PathBuf,
    // File sharing reservations remain live through complete child/tree/pipe
    // settlement; a marker or cached timestamp never substitutes for them.
    _locks: Vec<File>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Inventory {
    schema_version: u32,
    protocol_version: u32,
    planner_identity: String,
    dialect: String,
    files: Vec<InventoryFile>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct InventoryFile {
    relative_path: String,
    bytes: u64,
    sha256: String,
}

pub(super) fn verify(
    roots: &PlannerRoots,
    control: &PlannerControl,
) -> Result<VerifiedPlannerRuntime, PlannerHostError> {
    #[cfg(not(all(windows, target_arch = "x86_64")))]
    {
        let _ = (roots, control);
        Err(PlannerHostError::UnsupportedPlatform)
    }
    #[cfg(all(windows, target_arch = "x86_64"))]
    {
        control.check()?;
        let inventory = trusted_inventory()?;
        let (root, mut locks) = lock_ancestors(&roots.package_root, control)?;
        let mut expected = BTreeMap::new();
        let mut expected_dirs = BTreeSet::new();
        for file in &inventory.files {
            let relative = safe_relative(&file.relative_path)?;
            let mut parent = Path::new(&relative).parent();
            while let Some(path) = parent {
                if path.as_os_str().is_empty() {
                    break;
                }
                expected_dirs.insert(
                    path.to_str()
                        .ok_or(PlannerHostError::Integrity)?
                        .replace('\\', "/"),
                );
                parent = path.parent();
            }
            expected.insert(relative, file);
        }
        let mut actual_files = BTreeSet::new();
        let mut actual_dirs = BTreeSet::new();
        walk(
            &root,
            &root,
            &expected_dirs,
            &mut actual_files,
            &mut actual_dirs,
            &mut locks,
            control,
        )?;
        let mut required: BTreeSet<String> = expected.keys().cloned().collect();
        required.insert("inventory.json".into());
        if actual_files != required || actual_dirs != expected_dirs {
            return Err(PlannerHostError::Integrity);
        }
        let mut installed = open_locked(&root.join("inventory.json"), INVENTORY.len() as u64)?;
        let mut bytes = Vec::with_capacity(INVENTORY.len());
        (&mut installed)
            .take(INVENTORY.len() as u64 + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| PlannerHostError::Integrity)?;
        if bytes != INVENTORY {
            return Err(PlannerHostError::Integrity);
        }
        locks.push(installed);
        for (relative, file) in expected {
            control.check()?;
            locks.push(hash_locked(
                &root.join(relative),
                file.bytes,
                &file.sha256,
                control,
            )?);
        }
        let (node, mut node_locks) =
            lock_pinned_file(&roots.node, NODE_BYTES, NODE_SHA256, control)?;
        let (_, mut license_locks) = lock_pinned_file(
            &roots.node_license,
            NODE_LICENSE_BYTES,
            NODE_LICENSE_SHA256,
            control,
        )?;
        locks.append(&mut node_locks);
        locks.append(&mut license_locks);
        let system_root = std::env::var_os("SystemRoot")
            .map(PathBuf::from)
            .ok_or(PlannerHostError::Unavailable)?;
        let (system_root, mut system_locks) = lock_ancestors(&system_root, control)?;
        system_locks.push(open_directory(&system_root.join("System32"))?);
        locks.append(&mut system_locks);
        control.check()?;
        Ok(VerifiedPlannerRuntime {
            node,
            entry: root.join("index.mjs"),
            root,
            system_root,
            _locks: locks,
        })
    }
}

fn trusted_inventory() -> Result<Inventory, PlannerHostError> {
    if INVENTORY.len() > 16 * 1024 || digest(INVENTORY) != INVENTORY_SHA256 {
        return Err(PlannerHostError::Integrity);
    }
    let value = super::protocol::strict_json(INVENTORY).map_err(|_| PlannerHostError::Integrity)?;
    let inventory: Inventory =
        serde_json::from_value(value).map_err(|_| PlannerHostError::Integrity)?;
    if inventory.schema_version != 1
        || inventory.protocol_version != PROTOCOL_VERSION
        || inventory.planner_identity != PLANNER_IDENTITY
        || inventory.dialect != DIALECT
        || inventory.files.is_empty()
        || inventory.files.len() > MAX_FILES
    {
        return Err(PlannerHostError::Integrity);
    }
    let mut names = BTreeSet::new();
    let mut total = 0_u64;
    for file in &inventory.files {
        let relative = safe_relative(&file.relative_path)?;
        if relative == "inventory.json"
            || !names.insert(relative.to_ascii_lowercase())
            || file.bytes > MAX_PAYLOAD_FILE
            || file.sha256.len() != 64
            || !file
                .sha256
                .bytes()
                .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
        {
            return Err(PlannerHostError::Integrity);
        }
        total = total
            .checked_add(file.bytes)
            .ok_or(PlannerHostError::Integrity)?;
    }
    if total > MAX_PAYLOAD_TOTAL || !names.contains("index.mjs") {
        return Err(PlannerHostError::Integrity);
    }
    Ok(inventory)
}
fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn safe_relative(value: &str) -> Result<String, PlannerHostError> {
    if value.is_empty()
        || value.len() > 512
        || !value.is_ascii()
        || value.contains('\\')
        || value.contains(':')
        || value.starts_with('/')
        || value.ends_with('/')
    {
        return Err(PlannerHostError::Integrity);
    }
    for part in value.split('/') {
        if part.is_empty()
            || matches!(part, "." | "..")
            || part.ends_with(['.', ' '])
            || part
                .bytes()
                .any(|byte| byte < 32 || matches!(byte, b'<' | b'>' | b'"' | b'|' | b'?' | b'*'))
        {
            return Err(PlannerHostError::Integrity);
        }
        let stem = part
            .split('.')
            .next()
            .ok_or(PlannerHostError::Integrity)?
            .to_ascii_uppercase();
        let reserved = matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL" | "CLOCK$")
            || ["COM", "LPT"].iter().any(|prefix| {
                stem.strip_prefix(prefix).is_some_and(|tail| {
                    tail.len() == 1 && matches!(tail.as_bytes()[0], b'1'..=b'9')
                })
            });
        if reserved {
            return Err(PlannerHostError::Integrity);
        }
    }
    Ok(value.into())
}
fn no_link(path: &Path) -> Result<fs::Metadata, PlannerHostError> {
    let metadata = fs::symlink_metadata(path).map_err(|error| {
        if error.kind() == std::io::ErrorKind::NotFound {
            PlannerHostError::Unavailable
        } else {
            PlannerHostError::Integrity
        }
    })?;
    let mut linked = metadata.file_type().is_symlink();
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        linked |= metadata.file_attributes() & 0x400 != 0;
    }
    if linked {
        return Err(PlannerHostError::Integrity);
    }
    Ok(metadata)
}
fn open_directory(path: &Path) -> Result<File, PlannerHostError> {
    if !no_link(path)?.is_dir() {
        return Err(PlannerHostError::Integrity);
    }
    let mut options = OpenOptions::new();
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        options
            .access_mode(0x81)
            .share_mode(3)
            .custom_flags(0x0220_0000);
    }
    #[cfg(not(windows))]
    options.read(true);
    let file = options
        .open(path)
        .map_err(|_| PlannerHostError::Integrity)?;
    let metadata = file.metadata().map_err(|_| PlannerHostError::Integrity)?;
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if metadata.file_attributes() & 0x400 != 0 {
            return Err(PlannerHostError::Integrity);
        }
    }
    if !metadata.is_dir() || !no_link(path)?.is_dir() {
        return Err(PlannerHostError::Integrity);
    }
    Ok(file)
}
fn lock_ancestors(
    path: &Path,
    control: &PlannerControl,
) -> Result<(PathBuf, Vec<File>), PlannerHostError> {
    if !path.is_absolute()
        || path
            .components()
            .any(|part| matches!(part, Component::ParentDir | Component::CurDir))
    {
        return Err(PlannerHostError::Integrity);
    }
    let mut ancestors: Vec<_> = path.ancestors().collect();
    ancestors.reverse();
    let mut locks = Vec::with_capacity(ancestors.len());
    for ancestor in ancestors {
        control.check()?;
        locks.push(open_directory(ancestor)?);
    }
    let canonical = path
        .canonicalize()
        .map_err(|_| PlannerHostError::Integrity)?;
    Ok((canonical, locks))
}
fn open_locked(path: &Path, expected: u64) -> Result<File, PlannerHostError> {
    let metadata = no_link(path)?;
    if !metadata.is_file() || metadata.len() != expected {
        return Err(PlannerHostError::Integrity);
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
        .map_err(|_| PlannerHostError::Integrity)?;
    let metadata = file.metadata().map_err(|_| PlannerHostError::Integrity)?;
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if metadata.file_attributes() & 0x400 != 0 {
            return Err(PlannerHostError::Integrity);
        }
    }
    if !metadata.is_file() || metadata.len() != expected || !no_link(path)?.is_file() {
        return Err(PlannerHostError::Integrity);
    }
    Ok(file)
}
fn hash_locked(
    path: &Path,
    expected_bytes: u64,
    expected_sha256: &str,
    control: &PlannerControl,
) -> Result<File, PlannerHostError> {
    let mut file = open_locked(path, expected_bytes)?;
    let mut hasher = Sha256::new();
    let mut count = 0_u64;
    let mut buffer = [0_u8; 64 * 1024];
    loop {
        control.check()?;
        let read = file
            .read(&mut buffer)
            .map_err(|_| PlannerHostError::Integrity)?;
        if read == 0 {
            break;
        }
        count = count
            .checked_add(read as u64)
            .ok_or(PlannerHostError::Integrity)?;
        if count > expected_bytes {
            return Err(PlannerHostError::Integrity);
        }
        hasher.update(&buffer[..read]);
    }
    if count != expected_bytes || format!("{:x}", hasher.finalize()) != expected_sha256 {
        return Err(PlannerHostError::Integrity);
    }
    Ok(file)
}
fn lock_pinned_file(
    path: &Path,
    bytes: u64,
    sha256: &str,
    control: &PlannerControl,
) -> Result<(PathBuf, Vec<File>), PlannerHostError> {
    let parent = path.parent().ok_or(PlannerHostError::Integrity)?;
    let (parent, mut locks) = lock_ancestors(parent, control)?;
    let path = parent.join(path.file_name().ok_or(PlannerHostError::Integrity)?);
    locks.push(hash_locked(&path, bytes, sha256, control)?);
    Ok((path, locks))
}
fn walk(
    root: &Path,
    directory: &Path,
    expected_dirs: &BTreeSet<String>,
    files: &mut BTreeSet<String>,
    dirs: &mut BTreeSet<String>,
    locks: &mut Vec<File>,
    control: &PlannerControl,
) -> Result<(), PlannerHostError> {
    let entries = fs::read_dir(directory).map_err(|_| PlannerHostError::Integrity)?;
    let mut names = BTreeSet::new();
    for entry in entries {
        control.check()?;
        let entry = entry.map_err(|_| PlannerHostError::Integrity)?;
        let path = entry.path();
        let name = entry
            .file_name()
            .into_string()
            .map_err(|_| PlannerHostError::Integrity)?;
        safe_relative(&name)?;
        if !names.insert(name.to_ascii_lowercase()) {
            return Err(PlannerHostError::Integrity);
        }
        let relative = path
            .strip_prefix(root)
            .map_err(|_| PlannerHostError::Integrity)?
            .to_str()
            .ok_or(PlannerHostError::Integrity)?
            .replace('\\', "/");
        let metadata = no_link(&path)?;
        if metadata.is_dir() {
            if !expected_dirs.contains(&relative) || !dirs.insert(relative) {
                return Err(PlannerHostError::Integrity);
            }
            locks.push(open_directory(&path)?);
            walk(root, &path, expected_dirs, files, dirs, locks, control)?;
        } else if metadata.is_file() {
            if files.len() >= MAX_FILES + 1 || !files.insert(relative) {
                return Err(PlannerHostError::Integrity);
            }
        } else {
            return Err(PlannerHostError::Integrity);
        }
    }
    Ok(())
}

/// Synthetic producer fixture authority exists only in the native test build.
/// Production can construct a runtime only from the complete pinned inventory.
#[cfg(all(test, windows))]
pub(super) fn fixture_runtime(
    roots: &PlannerRoots,
    fixture_root: &Path,
    entry: &Path,
    control: &PlannerControl,
) -> Result<VerifiedPlannerRuntime, PlannerHostError> {
    let mut runtime = verify(roots, control)?;
    let (root, mut locks) = lock_ancestors(fixture_root, control)?;
    let entry = entry
        .canonicalize()
        .map_err(|_| PlannerHostError::Integrity)?;
    if entry.parent() != Some(root.as_path()) {
        return Err(PlannerHostError::Integrity);
    }
    let bytes = fs::read(&entry).map_err(|_| PlannerHostError::Integrity)?;
    locks.push(hash_locked(
        &entry,
        bytes.len() as u64,
        &digest(&bytes),
        control,
    )?);
    runtime._locks.append(&mut locks);
    runtime.root = root;
    runtime.entry = entry;
    Ok(runtime)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn bundle_roots_use_only_declared_resource_local_paths() {
        let root = std::env::temp_dir().join("friday-native-resource-root");
        let roots = PlannerRoots::from_resource_dir(&root).expect("absolute native resource root");
        assert_eq!(
            roots.package_root,
            root.join("resources/harness-schedule-planner")
        );
        assert_eq!(
            roots.node,
            root.join("resources/harness-schedule-runtime/win-x64/node.exe")
        );
        assert_eq!(
            roots.node_license,
            root.join("resources/harness-schedule-runtime/win-x64/LICENSE")
        );
        assert!(PlannerRoots::from_resource_dir(Path::new("relative-resource-root")).is_err());
    }

    #[test]
    fn embedded_inventory_is_pinned_and_complete() {
        let inventory = trusted_inventory().expect("compiled resource inventory");
        assert_eq!(inventory.files.len(), 26);
        assert_eq!(
            inventory.files.iter().map(|file| file.bytes).sum::<u64>() + INVENTORY.len() as u64,
            491_625
        );
    }
    #[test]
    fn resource_names_reject_windows_aliases_and_traversal() {
        for path in [
            "../a", "a//b", "a/./b", "a\\b", "C:/a", "/a", "a:b", "AUX.txt", "COM1.js", "LPT9",
            "a.", "a ", "a/../b", "a/", "é",
        ] {
            assert!(safe_relative(path).is_err(), "{path}");
        }
        for path in [
            "index.mjs",
            ".gitignore",
            "node_modules/@js-temporal/polyfill/package.json",
        ] {
            assert!(safe_relative(path).is_ok(), "{path}");
        }
    }
    #[test]
    fn hash_checks_exact_held_bytes_and_cancellation() {
        let root =
            std::env::temp_dir().join(format!("friday-planner-hash-{}", uuid::Uuid::now_v7()));
        fs::create_dir(&root).expect("fixture directory");
        let path = root.join("payload");
        fs::write(&path, b"trusted").expect("fixture bytes");
        let control = PlannerControl::new();
        assert!(hash_locked(&path, 7, &digest(b"trusted"), &control).is_ok());
        assert!(hash_locked(&path, 6, &digest(b"trusted"), &control).is_err());
        assert!(hash_locked(&path, 7, &digest(b"altered"), &control).is_err());
        control.cancel();
        assert!(matches!(
            hash_locked(&path, 7, &digest(b"trusted"), &control),
            Err(PlannerHostError::Cancelled)
        ));
        fs::remove_dir_all(root).expect("remove exact fixture");
    }

    #[cfg(windows)]
    #[test]
    fn package_verification_rejects_extra_missing_and_changed_payloads() {
        let root =
            std::env::temp_dir().join(format!("friday-planner-inventory-{}", uuid::Uuid::now_v7()));
        let source =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/harness-schedule-planner");
        fs::create_dir(&root).expect("unique inventory fixture");
        let inventory = trusted_inventory().expect("pinned inventory");
        for file in &inventory.files {
            let target = root.join(&file.relative_path);
            fs::create_dir_all(target.parent().expect("payload parent"))
                .expect("payload directory");
            fs::copy(source.join(&file.relative_path), target).expect("payload copy");
        }
        fs::write(root.join("inventory.json"), INVENTORY).expect("installed inventory");
        let roots = PlannerRoots::new(
            root.clone(),
            root.join("absent-node.exe"),
            root.join("absent-license"),
        );
        let control = PlannerControl::new();
        assert!(matches!(
            verify(&roots, &control),
            Err(PlannerHostError::Unavailable)
        ));
        fs::write(root.join("extra.mjs"), "unexpected").expect("extra payload");
        assert!(matches!(
            verify(&roots, &control),
            Err(PlannerHostError::Integrity)
        ));
        fs::remove_file(root.join("extra.mjs")).expect("remove exact extra fixture");
        let entry = root.join("index.mjs");
        let original = fs::read(&entry).expect("entry bytes");
        let mut changed = original.clone();
        changed[0] ^= 1;
        fs::write(&entry, changed).expect("same-size corruption");
        assert!(matches!(
            verify(&roots, &control),
            Err(PlannerHostError::Integrity)
        ));
        fs::write(&entry, original).expect("restore fixture entry");
        fs::remove_file(&entry).expect("missing payload");
        assert!(matches!(
            verify(&roots, &control),
            Err(PlannerHostError::Integrity)
        ));
        fs::remove_dir_all(root).expect("remove exact fixture tree");
    }

    #[cfg(windows)]
    #[test]
    fn retained_file_and_directory_handles_prevent_replacement() {
        let root = std::env::temp_dir().join(format!(
            "friday-planner-reservation-{}",
            uuid::Uuid::now_v7()
        ));
        fs::create_dir(&root).expect("reservation fixture");
        let entry = root.join("entry.mjs");
        fs::write(&entry, b"fixture").expect("fixture entry");
        let control = PlannerControl::new();
        let (_, directory_handles) =
            lock_ancestors(&root, &control).expect("directory reservation");
        let file = hash_locked(&entry, 7, &digest(b"fixture"), &control).expect("file reservation");
        assert!(fs::write(&entry, b"changed").is_err());
        assert!(fs::rename(&entry, root.join("renamed.mjs")).is_err());
        assert!(fs::rename(&root, root.with_extension("moved")).is_err());
        drop(file);
        drop(directory_handles);
        fs::write(&entry, b"changed").expect("released exact reservation");
        fs::remove_dir_all(root).expect("remove exact reservation fixture");
    }
}
