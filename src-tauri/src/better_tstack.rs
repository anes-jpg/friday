//! Reviewed official Better T Stack generation. No shell, overwrite, install of
//! generated dependencies, cloud provisioning, or implicit project selection.
use crate::{agent::runs::RunContext, memory::db::Database, AppState};
use rusqlite::{params, OptionalExtension};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    process::Stdio,
    time::Duration,
};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWriteExt};

const VERSION: &str = "3.49.0";
const MAX_JSON: u64 = 1_000_000;
const MAX_OUTPUT: usize = 128_000;
const MAX_FILES: usize = 4096;
// The child cannot load npm or the generator until its entire process tree is
// owned by a Windows Job Object. All paths/arguments arrive as JSON on stdin.
// Frameworks forward execArgv to descendants, including through NODE_OPTIONS.
// Remove only our bootstrap CLI flags; keep the caller's NODE_OPTIONS unchanged.
pub(crate) const NODE_GATE: &str = r#"let input='';process.stdin.setEncoding('utf8');process.stdin.on('data',s=>{input+=s;if(input.length>64000)process.exit(2)});process.stdin.on('end',async()=>{try{const p=JSON.parse(input);process.argv=[process.execPath,p.entry,...p.args];process.execArgv=[];await import(require('node:url').pathToFileURL(p.entry).href)}catch(e){console.error(e instanceof Error?e.message:'Generator failed');process.exitCode=1}});"#;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Options {
    name: String,
    preset: String,
    package_manager: String,
}

fn configuration(options: &Options) -> Result<Value, String> {
    crate::tools::scaffold::validate_folder_name(&options.name)?;
    if options.name.len() > 80
        || !options
            .name
            .as_bytes()
            .first()
            .is_some_and(u8::is_ascii_lowercase)
        || options
            .name
            .bytes()
            .any(|c| !(c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-'))
    {
        return Err("Use a lowercase website folder name starting with a letter, with only letters, digits and hyphens (80 characters maximum)".into());
    }
    if !["npm", "pnpm", "bun"].contains(&options.package_manager.as_str()) {
        return Err("Choose npm, pnpm or bun".into());
    }
    let (frontend, backend, runtime, database, orm, api, auth) = match options.preset.as_str() {
        "business" => ("next", "self", "none", "none", "none", "none", "none"),
        "portal" => (
            "next",
            "self",
            "none",
            "sqlite",
            "drizzle",
            "orpc",
            "better-auth",
        ),
        "dashboard" => (
            "tanstack-router",
            "hono",
            "node",
            "sqlite",
            "drizzle",
            "orpc",
            "better-auth",
        ),
        "content" => ("astro", "none", "none", "none", "none", "none", "none"),
        _ => return Err("Choose a supported website preset".into()),
    };
    Ok(
        json!({"projectName":options.name,"frontend":[frontend],"backend":backend,"runtime":runtime,"database":database,"orm":orm,"api":api,"auth":auth,
        "payments":"none","addons":["none"],"examples":[],"git":false,"install":false,"packageManager":options.package_manager,
        "dbSetup":"none","webDeploy":"none","serverDeploy":"none","directoryConflict":"error","disableAnalytics":true,"manualDb":true,"renderTitle":false}),
    )
}

fn reparse(metadata: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        metadata.file_attributes() & 0x400 != 0
    }
    #[cfg(not(windows))]
    {
        metadata.file_type().is_symlink()
    }
}

// Keep all existing ancestors open without FILE_SHARE_DELETE so a rename or
// junction replacement cannot redirect writes while the generator is running.
pub(crate) fn locked_directory(path: &Path) -> Result<(PathBuf, Vec<fs::File>), String> {
    if !path.is_absolute()
        || path
            .components()
            .any(|part| matches!(part, std::path::Component::ParentDir))
    {
        return Err("Choose an existing absolute parent folder without traversal".into());
    }
    let mut guards = vec![];
    let mut ancestors: Vec<_> = path.ancestors().collect();
    ancestors.reverse();
    for ancestor in ancestors {
        let metadata = fs::symlink_metadata(ancestor)
            .map_err(|e| format!("Cannot inspect website parent: {e}"))?;
        if !metadata.is_dir() || reparse(&metadata) {
            return Err("Website folders cannot pass through symbolic links or junctions".into());
        }
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            guards.push(
                fs::OpenOptions::new()
                    .access_mode(0x80)
                    .share_mode(3)
                    .custom_flags(0x02000000)
                    .open(ancestor)
                    .map_err(|e| {
                        format!("Cannot reserve website parent {}: {e}", ancestor.display())
                    })?,
            );
        }
        let checked = fs::symlink_metadata(ancestor).map_err(|e| e.to_string())?;
        if reparse(&checked) {
            return Err("Website parent changed during reservation".into());
        }
    }
    Ok((path.canonicalize().map_err(|e| e.to_string())?, guards))
}

fn new_file(path: &Path, bytes: &[u8]) -> Result<(), String> {
    fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
        .and_then(|mut f| f.write_all(bytes))
        .map_err(|e| format!("Cannot save creation evidence: {e}"))
}

// npm's directory walker cannot handle Windows verbatim drive roots. Keep
// canonical paths for ownership, but pass ordinary paths to external tools only
// after checking that Windows resolves them to the very same existing entry.
pub(crate) fn command_path(path: &Path) -> Result<String, String> {
    let canonical = path
        .canonicalize()
        .map_err(|e| format!("Cannot resolve tool path: {e}"))?;
    let raw = canonical
        .to_str()
        .ok_or("External tools require a Unicode path")?;
    let ordinary = if let Some(rest) = raw.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{rest}")
    } else if let Some(rest) = raw.strip_prefix(r"\\?\") {
        if rest.as_bytes().get(1) != Some(&b':') {
            return Err("Unsupported Windows tool path".into());
        }
        rest.to_string()
    } else {
        raw.to_string()
    };
    let resolved = Path::new(&ordinary)
        .canonicalize()
        .map_err(|e| format!("External tool path cannot address the reserved folder: {e}"))?;
    if resolved != canonical {
        return Err("External tool path resolves outside its reserved location".into());
    }
    Ok(ordinary)
}

fn normalize_jsonc(contents: &str) -> Result<String, String> {
    let bytes = contents.as_bytes();
    let mut clean = Vec::with_capacity(bytes.len());
    let (mut index, mut quoted, mut escaped) = (0, false, false);
    while index < bytes.len() {
        let byte = bytes[index];
        if quoted {
            clean.push(byte);
            if escaped {
                escaped = false;
            } else if byte == b'\\' {
                escaped = true;
            } else if byte == b'"' {
                quoted = false;
            }
        } else if byte == b'"' {
            quoted = true;
            clean.push(byte);
        } else if byte == b'/' && bytes.get(index + 1) == Some(&b'/') {
            index += 2;
            while index < bytes.len() && bytes[index] != b'\n' {
                index += 1;
            }
            clean.push(b' ');
            continue;
        } else if byte == b'/' && bytes.get(index + 1) == Some(&b'*') {
            index += 2;
            while index + 1 < bytes.len() && &bytes[index..index + 2] != b"*/" {
                index += 1;
            }
            if index + 1 >= bytes.len() {
                return Err("Generated JSONC has an unterminated comment".into());
            }
            index += 2;
            clean.push(b' ');
            continue;
        } else {
            clean.push(byte);
        }
        index += 1;
    }
    let mut output = Vec::with_capacity(clean.len());
    quoted = false;
    escaped = false;
    for (index, byte) in clean.iter().copied().enumerate() {
        if quoted {
            if escaped {
                escaped = false;
            } else if byte == b'\\' {
                escaped = true;
            } else if byte == b'"' {
                quoted = false;
            }
        } else if byte == b'"' {
            quoted = true;
        } else if byte == b',' {
            let next = clean[index + 1..]
                .iter()
                .find(|value| !value.is_ascii_whitespace());
            let previous = output
                .iter()
                .rfind(|value: &&u8| !value.is_ascii_whitespace());
            if matches!(next, Some(b'}' | b']'))
                && !matches!(previous, None | Some(b'[' | b'{' | b':' | b','))
            {
                continue;
            }
        }
        output.push(byte);
    }
    String::from_utf8(output).map_err(|e| format!("Generated JSONC is invalid: {e}"))
}

pub(crate) fn read_json(path: &Path, jsonc_header: bool) -> Result<Value, String> {
    let metadata = fs::symlink_metadata(path)
        .map_err(|e| format!("Generated file {} is missing: {e}", path.display()))?;
    if !metadata.is_file() || reparse(&metadata) || metadata.len() > MAX_JSON {
        return Err("Generated metadata is not a bounded regular file".into());
    }
    let contents = fs::read_to_string(path).map_err(|e| e.to_string())?;
    // Official v3.49.0's formatter emits trailing commas in bts.jsonc.
    let contents = if jsonc_header {
        normalize_jsonc(&contents)?
    } else {
        contents
    };
    serde_json::from_str(&contents).map_err(|e| format!("Generated metadata is invalid: {e}"))
}

fn inspect_tree(root: &Path) -> Result<Vec<String>, String> {
    let mut pending = vec![root.to_path_buf()];
    let mut files = vec![];
    let mut entries = 0;
    let mut bytes = 0u64;
    while let Some(path) = pending.pop() {
        let metadata = fs::symlink_metadata(&path).map_err(|e| e.to_string())?;
        if reparse(&metadata) {
            return Err("Generated project contains a symbolic link or junction".into());
        }
        entries += 1;
        if entries > MAX_FILES {
            return Err("Generated project exceeds the 4096-entry verification limit".into());
        }
        if metadata.is_dir() {
            for entry in fs::read_dir(&path).map_err(|e| e.to_string())? {
                pending.push(entry.map_err(|e| e.to_string())?.path());
            }
        } else if metadata.is_file() {
            bytes = bytes.saturating_add(metadata.len());
            if bytes > 128_000_000 {
                return Err("Generated project exceeds the 128 MB verification limit".into());
            }
            files.push(
                path.strip_prefix(root)
                    .map_err(|e| e.to_string())?
                    .to_string_lossy()
                    .replace('\\', "/"),
            );
        } else {
            return Err("Generated project contains a non-regular entry".into());
        }
    }
    files.sort();
    Ok(files)
}

struct Verified {
    config: Value,
    scripts: Value,
    files: Vec<String>,
}
const HONO_PORT: &str = "port: Number(process.env.PORT ?? 3000),";
const HONO_HOST: &str = "hostname: process.env.HOST ?? \"127.0.0.1\",";
const HONO_MARKER: &str = "// FRIDAY managed preview: captured port and loopback by default.";

fn hono_source(root: &Path) -> Result<(PathBuf, String), String> {
    let path = root.join("apps/server/src/index.ts");
    let metadata =
        fs::symlink_metadata(&path).map_err(|e| format!("Generated Hono entry is missing: {e}"))?;
    if reparse(&metadata) || !metadata.is_file() || metadata.len() > MAX_JSON {
        return Err("Generated Hono entry must be a bounded regular file".into());
    }
    let source = fs::read_to_string(&path).map_err(|e| e.to_string())?;
    Ok((path, source))
}

pub(crate) fn verify_hono_preview_adapter(root: &Path) -> Result<PathBuf, String> {
    let (path, source) = hono_source(root)?;
    if source.matches(HONO_PORT).count() != 1
        || source.matches(HONO_HOST).count() != 1
        || source.matches(HONO_MARKER).count() != 1
    {
        return Err("This Hono website lacks the reviewed loopback/port adapter. Generate a new dashboard or review that source change before managed preview.".into());
    }
    Ok(path)
}

fn adapt_hono(root: &Path, options: &Options) -> Result<Vec<Value>, String> {
    if options.preset != "dashboard" {
        return Ok(vec![]);
    }
    let (path, before) = hono_source(root)?;
    let original = "port: 3000,";
    if before.matches(original).count() != 1
        || !(before.contains("from \"@hono/node-server\"")
            || before.contains("from '@hono/node-server'"))
    {
        return Err("The official Hono template changed; its preview adapter requires review before creation can finish".into());
    }
    let at = before
        .find(original)
        .ok_or("Official Hono port field is missing")?;
    let call = before[..at]
        .rfind("serve(")
        .ok_or("Official Hono serve call is missing")?;
    let prefix: String = before[call..at]
        .chars()
        .filter(|c| !c.is_whitespace())
        .collect();
    if prefix != "serve({fetch:app.fetch,"
        || !before[at + original.len()..].trim_start().starts_with("},")
    {
        return Err(
            "The official Hono serve configuration changed; no source adaptation was applied"
                .into(),
        );
    }
    let line = before[..at].rfind('\n').map_or(0, |offset| offset + 1);
    let indent = &before[line..at];
    if !indent.chars().all(char::is_whitespace) {
        return Err("Unexpected official Hono source formatting".into());
    }
    let replacement = format!("{HONO_MARKER}\n{indent}{HONO_PORT}\n{indent}{HONO_HOST}");
    let after = before.replacen(original, &replacement, 1);
    fs::write(&path, &after)
        .map_err(|e| format!("Cannot adapt the newly generated Hono server: {e}"))?;
    verify_hono_preview_adapter(root)?;
    Ok(vec![
        json!({"path":"apps/server/src/index.ts","reason":"Managed preview reads its captured PORT and HOST; defaults to loopback.","before":before,"after":after}),
    ])
}

fn adapt_layout_width(root: &Path, options: &Options) -> Result<Vec<Value>, String> {
    let (relative, preceding, following) = match options.preset.as_str() {
        "business" | "portal" => ("apps/web/src/app/layout.tsx", "<Providers>", "<Header/>{children}</div></Providers>"),
        "dashboard" => ("apps/web/src/routes/__root.tsx", "<ThemeProviderattribute=\"class\"defaultTheme=\"dark\"disableTransitionOnChangestorageKey=\"vite-ui-theme\">", "<Header/><Outlet/></div><ToasterrichColors/></ThemeProvider>"),
        "content" => return Ok(vec![]),
        _ => return Err("Choose a supported website preset".into()),
    };
    let path = root.join(relative);
    let metadata =
        fs::symlink_metadata(&path).map_err(|e| format!("Generated web layout is missing: {e}"))?;
    if reparse(&metadata) || !metadata.is_file() || metadata.len() > MAX_JSON {
        return Err("Generated web layout must be a bounded regular file".into());
    }
    let before = fs::read_to_string(&path).map_err(|e| e.to_string())?;
    let original = "<div className=\"grid grid-rows-[auto_1fr] h-svh\">";
    let replacement = "<div className=\"grid grid-cols-1 grid-rows-[auto_1fr] h-svh\">";
    if before.matches(original).count() != 1 {
        return Err("The official web layout changed; its width adapter requires review before creation can finish".into());
    }
    let at = before
        .find(original)
        .ok_or("Official web layout grid is missing")?;
    let prefix: String = before[..at]
        .chars()
        .filter(|c| !c.is_whitespace())
        .collect();
    let suffix: String = before[at + original.len()..]
        .chars()
        .filter(|c| !c.is_whitespace())
        .collect();
    if !prefix.ends_with(preceding) || !suffix.starts_with(following) {
        return Err(
            "The official web layout structure changed; no width adaptation was applied".into(),
        );
    }
    let after = before.replacen(original, replacement, 1);
    fs::write(&path, &after)
        .map_err(|e| format!("Cannot contain the newly generated web layout: {e}"))?;
    Ok(vec![
        json!({"path":relative,"reason":"Use one minmax(0, 1fr) grid column so wide page content scrolls within the viewport.","before":before,"after":after}),
    ])
}

fn verify_generated(root: &Path, options: &Options) -> Result<Verified, String> {
    let files = inspect_tree(root)?;
    let actual = read_json(&root.join("bts.jsonc"), true)?;
    let expected = configuration(options)?;
    if actual["version"] != VERSION {
        return Err("Generated Better T Stack version does not match the reviewed version".into());
    }
    for key in [
        "frontend",
        "backend",
        "runtime",
        "database",
        "orm",
        "api",
        "auth",
        "payments",
        "examples",
        "packageManager",
        "dbSetup",
        "webDeploy",
        "serverDeploy",
    ] {
        if actual[key] != expected[key] {
            return Err(format!(
                "Generated configuration changed the reviewed {key} option"
            ));
        }
    }
    if actual["addons"] != json!([]) {
        return Err("Generator added an unreviewed addon".into());
    }
    if root.join("node_modules").exists() || root.join(".git").exists() {
        return Err(
            "Generated project unexpectedly contains installed dependencies or Git state".into(),
        );
    }
    let manifest = read_json(&root.join("package.json"), false)?;
    if manifest["name"] != options.name
        || !manifest["packageManager"]
            .as_str()
            .is_some_and(|s| s.starts_with(&format!("{}@", options.package_manager)))
    {
        return Err("Generated manifest does not match the reviewed website".into());
    }
    let scripts = manifest["scripts"]
        .as_object()
        .filter(|scripts| !scripts.is_empty())
        .ok_or("Generated project has no runnable scripts")?;
    if scripts.values().any(|value| {
        value
            .as_str()
            .is_none_or(|s| s.is_empty() || s.len() > 20_000 || s.chars().any(char::is_control))
    }) {
        return Err("Generated scripts are invalid".into());
    }
    for name in ["dev", "build", "check-types"] {
        if !scripts.contains_key(name) {
            return Err(format!("Generated project has no {name} script"));
        }
    }
    for path in files.iter().filter(|path| path.ends_with("package.json")) {
        read_json(&root.join(path), false)?;
    }
    let web = read_json(&root.join("apps/web/package.json"), false)?;
    if !web["scripts"].is_object() {
        return Err("Generated web application has no scripts".into());
    }
    if options.preset == "dashboard" {
        read_json(&root.join("apps/server/package.json"), false)?;
    }
    Ok(Verified {
        config: actual,
        scripts: Value::Object(scripts.clone()),
        files,
    })
}

#[cfg(windows)]
pub(crate) struct ProcessTree {
    job: std::os::windows::io::OwnedHandle,
    processes: std::sync::Mutex<std::collections::BTreeMap<u32, std::os::windows::io::OwnedHandle>>,
}
#[cfg(windows)]
impl ProcessTree {
    pub(crate) fn new() -> Result<Self, String> {
        use std::os::windows::io::FromRawHandle;
        use windows::Win32::System::JobObjects::*;
        // No inheritable name or handle; only this owner can keep the job alive.
        let handle = unsafe { CreateJobObjectW(None, windows::core::PCWSTR::null()) }
            .map_err(|e| e.to_string())?;
        let tree = Self {
            job: unsafe { std::os::windows::io::OwnedHandle::from_raw_handle(handle.0) },
            processes: std::sync::Mutex::new(std::collections::BTreeMap::new()),
        };
        let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        unsafe {
            SetInformationJobObject(
                handle,
                JobObjectExtendedLimitInformation,
                &info as *const _ as *const _,
                std::mem::size_of_val(&info) as u32,
            )
        }
        .map_err(|e| e.to_string())?;
        Ok(tree)
    }
    pub(crate) fn new_with_limits(
        process_memory_bytes: usize,
        job_memory_bytes: usize,
        active_process_limit: u32,
    ) -> Result<Self, String> {
        use std::os::windows::io::AsRawHandle;
        use windows::Win32::{Foundation::HANDLE, System::JobObjects::*};

        if process_memory_bytes == 0 || job_memory_bytes == 0 || active_process_limit == 0 {
            return Err("Owned process limits must be greater than zero".into());
        }
        let tree = Self::new()?;
        let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
            | JOB_OBJECT_LIMIT_PROCESS_MEMORY
            | JOB_OBJECT_LIMIT_JOB_MEMORY
            | JOB_OBJECT_LIMIT_ACTIVE_PROCESS;
        info.BasicLimitInformation.ActiveProcessLimit = active_process_limit;
        info.ProcessMemoryLimit = process_memory_bytes;
        info.JobMemoryLimit = job_memory_bytes;
        // Apply all bounds before a caller can assign or release a workload.
        unsafe {
            SetInformationJobObject(
                HANDLE(tree.job.as_raw_handle()),
                JobObjectExtendedLimitInformation,
                &info as *const _ as *const _,
                std::mem::size_of_val(&info) as u32,
            )
        }
        .map_err(|e| format!("Could not bound the owned process tree: {e}"))?;
        Ok(tree)
    }
    pub(crate) fn assign(&self, child: &tokio::process::Child) -> Result<(), String> {
        use std::os::windows::io::AsRawHandle;
        use windows::Win32::{Foundation::HANDLE, System::JobObjects::AssignProcessToJobObject};
        let process = child
            .raw_handle()
            .ok_or("Website generator exited before process ownership was established")?;
        unsafe { AssignProcessToJobObject(HANDLE(self.job.as_raw_handle()), HANDLE(process)) }
            .map_err(|e| format!("Could not own the generator process tree: {e}"))?;
        let pid = child
            .id()
            .ok_or("The owned process exited before its handle was retained")?;
        if !self.contains(pid)? {
            return Err("The process exited before ownership was retained".into());
        }
        Ok(())
    }
    /// ConPTY exposes an owned process handle instead of Tokio's Child.
    pub(crate) fn assign_pty(&self, child: &dyn portable_pty::Child) -> Result<(), String> {
        use std::os::windows::io::AsRawHandle;
        use windows::Win32::{Foundation::HANDLE, System::JobObjects::AssignProcessToJobObject};
        let process = child
            .as_raw_handle()
            .ok_or("Terminal shell has no owned process handle")?;
        let pid = child
            .process_id()
            .ok_or("Terminal shell exited before ownership was established")?;
        unsafe { AssignProcessToJobObject(HANDLE(self.job.as_raw_handle()), HANDLE(process)) }
            .map_err(|e| format!("Could not own the terminal process tree: {e}"))?;
        if !self.contains(pid)? {
            return Err("Terminal shell exited before ownership was retained".into());
        }
        Ok(())
    }
    pub(crate) fn contains(&self, pid: u32) -> Result<bool, String> {
        use std::os::windows::io::{AsRawHandle, FromRawHandle};
        use windows::Win32::{
            Foundation::{BOOL, ERROR_INVALID_PARAMETER, HANDLE, WAIT_OBJECT_0},
            System::{
                JobObjects::IsProcessInJob,
                Threading::{
                    OpenProcess, WaitForSingleObject, PROCESS_QUERY_LIMITED_INFORMATION,
                    PROCESS_SYNCHRONIZE,
                },
            },
        };
        let raw = match unsafe {
            OpenProcess(
                PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SYNCHRONIZE,
                false,
                pid,
            )
        } {
            Ok(raw) => raw,
            // A member may finish between enumeration and OpenProcess.
            Err(error)
                if error.code()
                    == windows::core::HRESULT::from_win32(ERROR_INVALID_PARAMETER.0) =>
            {
                return Ok(false)
            }
            Err(error) => return Err(format!("Cannot retain an owned process handle: {error}")),
        };
        let process = unsafe { std::os::windows::io::OwnedHandle::from_raw_handle(raw.0) };
        let mut inside = BOOL::default();
        unsafe {
            IsProcessInJob(
                HANDLE(process.as_raw_handle()),
                HANDLE(self.job.as_raw_handle()),
                &mut inside,
            )
        }
        .map_err(|e| e.to_string())?;
        if inside.as_bool() {
            let mut processes = self
                .processes
                .lock()
                .map_err(|_| "Owned process handles are unavailable")?;
            processes.retain(|_, handle| unsafe { WaitForSingleObject(HANDLE(handle.as_raw_handle()), 0) } != WAIT_OBJECT_0);
            if processes.len() >= 4096 && !processes.contains_key(&pid) {
                return Err("Owned process count exceeds its bound".into());
            }
            processes.insert(pid, process);
        }
        Ok(inside.as_bool())
    }
    fn retain_members(&self) -> Result<(), String> {
        use std::os::windows::io::AsRawHandle;
        use windows::Win32::{
            Foundation::HANDLE,
            System::JobObjects::{JobObjectBasicProcessIdList, QueryInformationJobObject},
        };
        // The API uses two DWORD counts followed by a variable ULONG_PTR array.
        #[repr(C)]
        struct ProcessIds {
            assigned: u32,
            count: u32,
            ids: [usize; 4096],
        }
        let mut info = ProcessIds {
            assigned: 0,
            count: 0,
            ids: [0; 4096],
        };
        unsafe {
            QueryInformationJobObject(
                HANDLE(self.job.as_raw_handle()),
                JobObjectBasicProcessIdList,
                &mut info as *mut _ as *mut _,
                std::mem::size_of_val(&info) as u32,
                None,
            )
        }
        .map_err(|e| format!("Cannot retain the owned process tree before termination: {e}"))?;
        if info.count as usize > info.ids.len() {
            return Err("Owned process list exceeds its bound".into());
        }
        for pid in &info.ids[..info.count as usize] {
            self.contains(u32::try_from(*pid).map_err(|_| "Invalid owned process identity")?)?;
        }
        Ok(())
    }
    pub(crate) fn terminate(&self) -> Result<(), String> {
        use std::os::windows::io::AsRawHandle;
        use windows::Win32::{Foundation::HANDLE, System::JobObjects::TerminateJobObject};
        // Windows removes terminating members from job accounting before their
        // handles signal or their sockets close. Retain identities first, even
        // when a concurrent caller is already waiting for shutdown.
        let retained = self.retain_members();
        let terminated = unsafe { TerminateJobObject(HANDLE(self.job.as_raw_handle()), 1) }
            .map_err(|e| format!("Could not terminate the owned process tree: {e}"));
        retained.and(terminated)
    }
    pub(crate) async fn terminate_and_wait(&self) -> Result<(), String> {
        use std::os::windows::io::AsRawHandle;
        use windows::Win32::{
            Foundation::{HANDLE, WAIT_OBJECT_0, WAIT_TIMEOUT},
            System::{
                JobObjects::{
                    JobObjectBasicAccountingInformation, QueryInformationJobObject,
                    JOBOBJECT_BASIC_ACCOUNTING_INFORMATION,
                },
                Threading::WaitForSingleObject,
            },
        };
        self.terminate()?;
        let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
        loop {
            let mut accounting = JOBOBJECT_BASIC_ACCOUNTING_INFORMATION::default();
            unsafe {
                QueryInformationJobObject(
                    HANDLE(self.job.as_raw_handle()),
                    JobObjectBasicAccountingInformation,
                    &mut accounting as *mut _ as *mut _,
                    std::mem::size_of_val(&accounting) as u32,
                    None,
                )
            }
            .map_err(|e| format!("Cannot confirm owned process termination: {e}"))?;
            let finished = {
                let processes = self
                    .processes
                    .lock()
                    .map_err(|_| "Owned process handles are unavailable")?;
                let mut finished = true;
                for process in processes.values() {
                    match unsafe { WaitForSingleObject(HANDLE(process.as_raw_handle()), 0) } {
                        WAIT_OBJECT_0 => {}
                        WAIT_TIMEOUT => finished = false,
                        _ => {
                            return Err(format!(
                                "Cannot wait for an owned process: {}",
                                std::io::Error::last_os_error()
                            ))
                        }
                    }
                }
                finished
            };
            if accounting.ActiveProcesses == 0 && finished {
                return Ok(());
            }
            if tokio::time::Instant::now() >= deadline {
                return Err(
                    "Owned processes have not finished terminating after five seconds".into(),
                );
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    }
}

pub(crate) async fn drain(mut pipe: impl AsyncRead + Unpin, path: PathBuf) -> Result<(), String> {
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
        .map_err(|e| e.to_string())?;
    let mut saved = 0usize;
    let mut buffer = [0u8; 8192];
    loop {
        let count = pipe.read(&mut buffer).await.map_err(|e| e.to_string())?;
        if count == 0 {
            return Ok(());
        }
        let keep = count.min(MAX_OUTPUT.saturating_sub(saved));
        if keep > 0 {
            file.write_all(&buffer[..keep]).map_err(|e| e.to_string())?;
            saved += keep;
        }
    }
}

#[cfg(windows)]
async fn run_phase(
    node: &str,
    entry: &str,
    args: Vec<String>,
    working: &Path,
    logs: &Path,
    phase: &str,
    context: &std::sync::Arc<RunContext>,
) -> Result<(), String> {
    context.check()?;
    let payload = json!({"entry":command_path(Path::new(entry))?,"args":args}).to_string();
    if payload.len() > 64_000 {
        return Err("Generator arguments exceed the bounded input limit".into());
    }
    let mut command = tokio::process::Command::new(node);
    command
        .args(["--input-type=commonjs", "--eval", NODE_GATE])
        .current_dir(working)
        .creation_flags(0x08000000);
    let output = crate::tools::owned_process::run(crate::tools::owned_process::Request {
        command,
        input: payload.into_bytes(),
        stdout_path: logs.join(format!("{phase}.stdout.log")),
        stderr_path: logs.join(format!("{phase}.stderr.log")),
        output_limit: MAX_OUTPUT,
        timeout: Duration::from_secs(300),
        context: Some(context.clone()),
        cancellation: None,
        label: format!("Website {phase}"),
        input_file: None,
    })
    .await?;
    if output.status.success() {
        Ok(())
    } else {
        Err(format!(
            "{phase} exited with code {}",
            output
                .status
                .code()
                .map(|code| code.to_string())
                .unwrap_or_else(|| "unknown".into())
        ))
    }
}

#[cfg(not(windows))]
async fn run_phase(
    _: &str,
    _: &str,
    _: Vec<String>,
    _: &Path,
    _: &Path,
    _: &str,
    _: &std::sync::Arc<RunContext>,
) -> Result<(), String> {
    Err("Official website creation requires the Windows desktop runtime".into())
}

fn promote(source: &Path, destination: &Path) -> Result<(), String> {
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        // MoveFileW (unlike a replace-capable rename) fails if any destination
        // entry exists, including an empty folder created after review.
        #[link(name = "kernel32")]
        extern "system" {
            fn MoveFileW(source: *const u16, destination: *const u16) -> i32;
        }
        let from: Vec<u16> = source.as_os_str().encode_wide().chain(Some(0)).collect();
        let to: Vec<u16> = destination
            .as_os_str()
            .encode_wide()
            .chain(Some(0))
            .collect();
        if unsafe { MoveFileW(from.as_ptr(), to.as_ptr()) } == 0 {
            return Err(format!(
                "Cannot promote generated website without overwriting: {}",
                std::io::Error::last_os_error()
            ));
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = (source, destination);
        Err("Website promotion requires Windows".into())
    }
}

pub async fn execute(args: &Value) -> Result<Value, String> {
    let options: Options = serde_json::from_value(args.clone())
        .map_err(|e| format!("Invalid website choices: {e}"))?;
    let config = configuration(&options)?;
    let context =
        crate::agent::runs::current().ok_or("Website creation requires a reviewed project run")?;
    context.check()?;
    let original = context
        .project
        .as_ref()
        .ok_or("Select the originating website project")?;
    let expected_parent = original["rootPath"]
        .as_str()
        .ok_or("Attach a parent folder before creating a website")?;
    let request = context
        .run
        .request_id
        .as_deref()
        .ok_or("Website creation requires a request ID")?;
    let captured = context
        .project_root
        .as_ref()
        .ok_or("Attach a parent folder before creating a website")?;
    let (parent, _guards) = locked_directory(captured)?;
    let destination = parent.join(&options.name);
    if fs::symlink_metadata(&destination).is_ok() {
        return Err(
            "That website folder already exists. Choose a new name; no files were changed.".into(),
        );
    }
    let runtimes = crate::mcp_runtime::mcp_runtime_inventory().await?;
    let node = runtimes
        .iter()
        .find(|runtime| runtime.kind == "npm" && runtime.package_runner.is_some())
        .ok_or("Install Node.js with npm in Connections setup before creating a website")?;
    let npm = node
        .package_runner
        .as_deref()
        .ok_or("The npm runtime is unavailable")?;
    context.check()?;
    let stage = parent.join(format!(".friday-bts-{}", uuid::Uuid::new_v4()));
    fs::create_dir(&stage)
        .map_err(|e| format!("Cannot reserve a private generation folder: {e}"))?;
    let (_stage_path, _stage_guard) = locked_directory(&stage)?;
    let tooling = stage.join("tooling");
    fs::create_dir(&tooling).map_err(|e| e.to_string())?;
    new_file(
        &tooling.join("package.json"),
        br#"{"name":"friday-website-generator","private":true}"#,
    )?;
    new_file(&stage.join("owner.json"), json!({"run_id":context.run.id,"request_id":request,"project_id":context.run.project_id,"expected_parent":expected_parent,"destination":destination,"config":config}).to_string().as_bytes())?;
    let result = async {
        run_phase(&node.program, npm, vec!["install".into(),"--prefix".into(),command_path(&tooling)?,"--prefer-offline".into(),"--registry=https://registry.npmjs.org".into(),"--ignore-scripts".into(),"--no-audit".into(),"--no-fund".into(),"--save-exact".into(),format!("create-better-t-stack@{VERSION}")], &stage, &stage, "download", &context).await?;
        context.check()?;
        let package = tooling.join("node_modules/create-better-t-stack");
        let installed = read_json(&package.join("package.json"), false)?;
        if installed["name"] != "create-better-t-stack" || installed["version"] != VERSION { return Err("Downloaded generator does not match the reviewed package and version".into()); }
        let entry = package.join("dist/cli.mjs");
        if !entry.is_file() { return Err("Official generator entry point is missing".into()); }
        run_phase(&node.program, &entry.to_string_lossy(), vec!["create-json".into(),"--json".into(),config.to_string()], &stage, &stage, "generate", &context).await?;
        context.check()?;
        let generated = stage.join(&options.name);
        let verified = verify_generated(&generated, &options)?;
        context.check()?;
        let mut adaptations = adapt_layout_width(&generated, &options)?;
        adaptations.extend(adapt_hono(&generated, &options)?);
        let receipt = json!({"tool":"project.better_tstack","status":"scaffolded","project_path":destination,"preset":options.preset,"package_manager":options.package_manager,"config":verified.config,"scripts":verified.scripts,"files":verified.files,
            "run_id":context.run.id,"request_id":request,"project_id":context.run.project_id,"expected_parent":expected_parent,"source_project":original,"evidence_path":stage,"generator_version":VERSION,"adaptations":adaptations});
        new_file(&stage.join("verified-receipt.json"), receipt.to_string().as_bytes())?;
        context.check()?;
        promote(&generated, &destination)?;
        let (_destination, _destination_guard) = locked_directory(&destination)?;
        verify_generated(&destination, &options)?;
        Ok(receipt)
    }.await;
    result.map_err(|error: String| {
        let _ = new_file(
            &stage.join("failure.json"),
            json!({"error":error,"partial_output":stage,"request_id":request})
                .to_string()
                .as_bytes(),
        );
        format!(
            "{error}. Partial output and bounded diagnostic logs are retained at {}",
            stage.display()
        )
    })
}

fn attach(
    db: &Database,
    project_id: &str,
    request_id: &str,
    expected_parent: &str,
) -> Result<Value, String> {
    let run = db
        .request_run(request_id)
        .map_err(|e| e.to_string())?
        .ok_or("Website creation receipt was not found")?;
    if run.project_id.as_deref() != Some(project_id) || run.status != "completed" {
        return Err("Only the originating completed website run can attach its folder".into());
    }
    let mut statement = db.conn.prepare("SELECT outcome FROM run_actions WHERE run_id=?1 AND tool_name='project.better_tstack' AND status='completed' AND reconcile_required=0").map_err(|e| e.to_string())?;
    let outcomes = statement
        .query_map(params![run.id], |row| row.get::<_, String>(0))
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    if outcomes.len() != 1 {
        return Err("Website run must have exactly one successful creation receipt".into());
    }
    let receipt: Value = serde_json::from_str(&outcomes[0]).map_err(|e| e.to_string())?;
    if receipt["tool"] != "project.better_tstack"
        || receipt["status"] != "scaffolded"
        || receipt["run_id"] != run.id
        || receipt["request_id"] != request_id
        || receipt["project_id"] != project_id
        || receipt["expected_parent"] != expected_parent
    {
        return Err(
            "Saved website receipt does not match the originating request and parent".into(),
        );
    }
    let raw: String = db
        .conn
        .query_row(
            "SELECT data FROM workspace_records WHERE kind='project' AND id=?1",
            params![project_id],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?
        .ok_or("The originating project was removed")?;
    let mut project: Value = serde_json::from_str(&raw).map_err(|e| e.to_string())?;
    let path = receipt["project_path"]
        .as_str()
        .ok_or("Saved website receipt has no folder")?;
    let (parent, _parent_guards) = locked_directory(Path::new(expected_parent))?;
    let (child, _child_guards) = locked_directory(Path::new(path))?;
    if child.parent() != Some(parent.as_path()) {
        return Err(
            "Saved generated folder is no longer directly beneath the reviewed parent".into(),
        );
    }
    if project["rootPath"] == path {
        return Ok(project);
    }
    if project != receipt["source_project"] || project["rootPath"] != expected_parent {
        return Err("The originating project changed after creation. Generated files were retained; review the project before attaching manually.".into());
    }
    project["rootPath"] = json!(path);
    // The caller holds the database mutex. A compare-and-set UPDATE also rejects
    // an external SQLite writer and can never recreate a concurrently removed
    // project. No active-selection setting is changed.
    let updated = db.conn.execute("UPDATE workspace_records SET data=?1,updated_at=unixepoch() WHERE kind='project' AND id=?2 AND data=?3", params![project.to_string(), project_id, raw]).map_err(|e| e.to_string())?;
    if updated != 1 {
        return Err("The originating project changed or was removed during attachment; generated files were retained".into());
    }
    Ok(project)
}

#[tauri::command]
pub fn attach_generated_website(
    project_id: String,
    request_id: String,
    expected_parent_root: String,
    state: tauri::State<'_, AppState>,
) -> Result<Value, String> {
    let db = state
        .agent
        .db
        .lock()
        .map_err(|_| "Website project storage is unavailable")?;
    attach(&db, &project_id, &request_id, &expected_parent_root)
}

#[cfg(test)]
#[path = "better_tstack_live_tests.rs"]
mod live_tests;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::memory::runs::{now_ms, RunRecord};
    fn scratch() -> PathBuf {
        let root = std::env::temp_dir().join(format!("friday-bts-test-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&root).unwrap();
        root
    }
    fn options(preset: &str) -> Options {
        Options {
            name: "sample-site".into(),
            preset: preset.into(),
            package_manager: "npm".into(),
        }
    }
    #[cfg(windows)]
    fn process_tree_limits(
        tree: &ProcessTree,
    ) -> windows::Win32::System::JobObjects::JOBOBJECT_EXTENDED_LIMIT_INFORMATION {
        use std::os::windows::io::AsRawHandle;
        use windows::Win32::{Foundation::HANDLE, System::JobObjects::*};
        let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        unsafe {
            QueryInformationJobObject(
                HANDLE(tree.job.as_raw_handle()),
                JobObjectExtendedLimitInformation,
                &mut info as *mut _ as *mut _,
                std::mem::size_of_val(&info) as u32,
                None,
            )
        }
        .expect("Read the actual Windows-owned limits");
        info
    }
    #[cfg(windows)]
    #[test]
    fn process_tree_limits_preserve_default_kill_on_close() {
        use windows::Win32::System::JobObjects::JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        let tree = ProcessTree::new().unwrap();
        let info = process_tree_limits(&tree);
        assert_eq!(
            info.BasicLimitInformation.LimitFlags,
            JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        );
        assert_eq!(info.BasicLimitInformation.ActiveProcessLimit, 0);
        assert_eq!(info.ProcessMemoryLimit, 0);
        assert_eq!(info.JobMemoryLimit, 0);
    }
    #[cfg(windows)]
    #[test]
    fn process_tree_limits_are_applied_by_windows_before_workload_admission() {
        use windows::Win32::System::JobObjects::*;
        let process_memory = 128 * 1024 * 1024;
        let job_memory = 256 * 1024 * 1024;
        let tree = ProcessTree::new_with_limits(process_memory, job_memory, 1).unwrap();
        let info = process_tree_limits(&tree);
        assert_eq!(
            info.BasicLimitInformation.LimitFlags,
            JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
                | JOB_OBJECT_LIMIT_PROCESS_MEMORY
                | JOB_OBJECT_LIMIT_JOB_MEMORY
                | JOB_OBJECT_LIMIT_ACTIVE_PROCESS
        );
        assert_eq!(info.BasicLimitInformation.ActiveProcessLimit, 1);
        assert_eq!(info.ProcessMemoryLimit, process_memory);
        assert_eq!(info.JobMemoryLimit, job_memory);
    }
    #[cfg(windows)]
    #[test]
    fn process_tree_limits_reject_zero_bounds() {
        for (process_memory, job_memory, process_count) in [(0, 256, 1), (128, 0, 1), (128, 256, 0)]
        {
            assert!(
                ProcessTree::new_with_limits(process_memory, job_memory, process_count).is_err()
            );
        }
    }
    #[cfg(windows)]
    #[tokio::test]
    async fn better_tstack_node_gate_waits_for_eof_and_preserves_options_without_leaking_bootstrap_flags(
    ) {
        let root = scratch();
        let entry = root.join("framework.mjs");
        fs::write(&entry, r#"import { fork } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const started = { args: process.argv.slice(2), execArgv: process.execArgv, nodeOptions: process.env.NODE_OPTIONS };
writeFileSync(new URL('./started.json', import.meta.url), JSON.stringify(started));
async function startChild(deriveOptions) {
  return await new Promise((resolve, reject) => {
    const options = { silent: true, env: { ...process.env } };
    if (deriveOptions) {
      options.execArgv = [];
      options.env.NODE_OPTIONS = [...process.execArgv.map(value => JSON.stringify(value)), process.env.NODE_OPTIONS].join(' ').trim();
    }
    const child = fork(fileURLToPath(new URL('./child.cjs', import.meta.url)), ['captured child argument'], options);
    let message; let errors = '';
    child.stdin.end();
    child.stderr.on('data', value => { errors += value; });
    child.on('message', value => { message = value; });
    child.once('error', reject);
    child.once('close', code => code === 0 && message ? resolve(message) : reject(new Error('Framework child failed: ' + code + ' ' + errors)));
  });
}
const derived = await startChild(true);
const inherited = await startChild(false);
writeFileSync(new URL('./children.json', import.meta.url), JSON.stringify({ derived, inherited }));
"#).unwrap();
        fs::write(root.join("child.cjs"), "process.send({args:process.argv.slice(2),execArgv:process.execArgv,nodeOptions:process.env.NODE_OPTIONS});process.disconnect();").unwrap();
        let node = crate::mcp_runtime::mcp_runtime_inventory()
            .await
            .unwrap()
            .into_iter()
            .find(|runtime| runtime.kind == "npm")
            .expect("Node runtime fixture prerequisite")
            .program;
        let tree = ProcessTree::new().unwrap();
        let mut child = tokio::process::Command::new(node)
            .args(["--input-type=commonjs", "--eval", NODE_GATE])
            .current_dir(&root)
            .env("NODE_OPTIONS", "--no-warnings")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .creation_flags(0x08000000)
            .kill_on_drop(true)
            .spawn()
            .unwrap();
        tree.assign(&child).unwrap();
        let mut input = child.stdin.take().unwrap();
        let payload =
            json!({"entry":command_path(&entry).unwrap(),"args":["captured entry argument"]})
                .to_string();
        input.write_all(payload.as_bytes()).await.unwrap();
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert!(
            !root.join("started.json").exists(),
            "The framework cannot load before the owned gate receives EOF"
        );
        assert!(child.try_wait().unwrap().is_none());
        input.shutdown().await.unwrap();
        drop(input);
        let output = tokio::time::timeout(Duration::from_secs(20), child.wait_with_output()).await;
        tree.terminate_and_wait().await.unwrap();
        let output = output
            .expect("Framework forks finish within the bound")
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        let started = read_json(&root.join("started.json"), false).unwrap();
        assert_eq!(
            started,
            json!({"args":["captured entry argument"],"execArgv":[],"nodeOptions":"--no-warnings"})
        );
        let children = read_json(&root.join("children.json"), false).unwrap();
        for kind in ["derived", "inherited"] {
            assert_eq!(
                children[kind],
                json!({"args":["captured child argument"],"execArgv":[],"nodeOptions":"--no-warnings"})
            );
        }
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn better_tstack_external_paths_keep_reserved_identity_with_spaces_and_unicode() {
        let root = scratch();
        let directory = root.join("Website assets café");
        fs::create_dir(&directory).unwrap();
        let canonical = directory.canonicalize().unwrap();
        let ordinary = command_path(&canonical).unwrap();
        assert!(!ordinary.starts_with(r"\\?\"));
        assert_eq!(Path::new(&ordinary).canonicalize().unwrap(), canonical);
        assert!(command_path(&directory.join("missing")).is_err());
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn better_tstack_reads_official_jsonc_without_changing_strings_or_accepting_bad_json() {
        let root = scratch();
        let path = root.join("bts.jsonc");
        fs::write(&path, r##"// Official header
{"version":"3.49.0","url":"https://example.test/a/*b*/", "text":"comma,} and quote\"//", /* note */ "frontend":["next",], "addons":[],}
"##).unwrap();
        let parsed = read_json(&path, true).unwrap();
        assert_eq!(parsed["url"], "https://example.test/a/*b*/");
        assert_eq!(parsed["text"], "comma,} and quote\"//");
        assert_eq!(parsed["frontend"], json!(["next"]));
        assert!(read_json(&path, false).is_err());
        for invalid in [
            r#"{"x":1/*note*/2}"#,
            r#"{"x":1,,}"#,
            "[,]",
            "{/* missing end",
            r#"{"text":"unterminated}"#,
        ] {
            fs::write(&path, invalid).unwrap();
            assert!(read_json(&path, true).is_err(), "{invalid}");
        }
        fs::remove_dir_all(root).unwrap();
    }
    // Deliberately synthetic metadata; this does not stand in for an official
    // generator smoke test or reproduce its templates.
    fn fixture(root: &Path, options: &Options) {
        fs::create_dir_all(root.join("apps/web")).unwrap();
        let mut config = configuration(options).unwrap();
        config["addons"] = json!([]);
        config["version"] = json!(VERSION);
        fs::write(
            root.join("bts.jsonc"),
            format!("// fixture metadata\n{config}"),
        )
        .unwrap();
        fs::write(root.join("package.json"), json!({"name":options.name,"packageManager":"npm@11.0.0","scripts":{"dev":"fixture dev","build":"fixture build","check-types":"fixture check"}}).to_string()).unwrap();
        fs::write(
            root.join("apps/web/package.json"),
            json!({"scripts":{"dev":"fixture dev"}}).to_string(),
        )
        .unwrap();
        if options.preset == "dashboard" {
            fs::create_dir(root.join("apps/server")).unwrap();
            fs::write(root.join("apps/server/package.json"), "{}").unwrap();
        }
    }
    #[test]
    fn better_tstack_presets_are_explicit_and_names_cannot_be_flags_or_paths() {
        for preset in ["business", "portal", "dashboard", "content"] {
            let config = configuration(&options(preset)).unwrap();
            assert_eq!(config["addons"], json!(["none"]));
            assert_eq!(config["install"], false);
            assert_eq!(config["git"], false);
            assert_eq!(config["disableAnalytics"], true);
            assert_eq!(config["directoryConflict"], "error");
            assert!(
                config.get("yes").is_none(),
                "Official create-json rejects --yes combined with explicit core stack flags"
            );
        }
        for name in [
            "../outside",
            "a/b",
            "--help",
            "CON",
            "a b",
            "UPPER",
            "n$()",
            "a.",
        ] {
            let mut input = options("business");
            input.name = name.into();
            assert!(configuration(&input).is_err(), "{name}");
        }
        assert!(configuration(&options("unknown")).is_err());
    }
    #[test]
    fn better_tstack_verifies_metadata_manifests_and_detects_unreviewed_output() {
        let root = scratch();
        for preset in ["business", "portal", "dashboard", "content"] {
            let directory = root.join(preset);
            fixture(&directory, &options(preset));
            let result = verify_generated(&directory, &options(preset)).unwrap();
            assert!(result.files.contains(&"apps/web/package.json".into()));
        }
        let business = root.join("business");
        let mut config = read_json(&business.join("bts.jsonc"), true).unwrap();
        config["addons"] = json!(["turborepo"]);
        fs::write(business.join("bts.jsonc"), config.to_string()).unwrap();
        assert!(verify_generated(&business, &options("business")).is_err());
        let content = root.join("content");
        fs::remove_file(content.join("apps/web/package.json")).unwrap();
        assert!(verify_generated(&content, &options("content")).is_err());
        fs::remove_dir_all(root).unwrap();
    }
    #[cfg(windows)]
    #[test]
    fn better_tstack_promotion_never_replaces_existing_directory() {
        let root = scratch();
        let source = root.join("source");
        let target = root.join("target");
        fs::create_dir(&source).unwrap();
        fs::write(source.join("generated"), "source").unwrap();
        fs::create_dir(&target).unwrap();
        assert!(promote(&source, &target).is_err());
        assert!(source.join("generated").exists());
        assert!(fs::read_dir(&target).unwrap().next().is_none());
        fs::remove_dir(&target).unwrap();
        promote(&source, &target).unwrap();
        assert_eq!(
            fs::read_to_string(target.join("generated")).unwrap(),
            "source"
        );
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn better_tstack_attachment_uses_durable_owner_and_preserves_concurrent_project() {
        let root = scratch();
        let generated = root.join("sample-site");
        fixture(&generated, &options("business"));
        let db = Database::open_in_memory().unwrap();
        db.init_workspace_schema().unwrap();
        db.init_run_schema().unwrap();
        let parent = root.to_string_lossy().into_owned();
        let path = generated.to_string_lossy().into_owned();
        let project =
            json!({"id":"project","name":"Website","rootPath":parent,"description":"original"});
        db.workspace_save("project", &project).unwrap();
        db.save_setting("workspace_active_id", "other-project")
            .unwrap();
        let run = RunRecord {
            id: "run".into(),
            request_id: Some("request".into()),
            thread_id: "thread-1".into(),
            project_id: Some("project".into()),
            provider_profile_id: None,
            utterance: "website".into(),
            status: "running".into(),
            created_at: now_ms(),
            updated_at: now_ms(),
        };
        db.create_run(&run).unwrap();
        let action = db
            .plan_action("run", "project.better_tstack", &json!({}), "Red")
            .unwrap();
        let receipt = json!({"tool":"project.better_tstack","status":"scaffolded","project_path":path,"expected_parent":parent,"source_project":project,"run_id":"run","request_id":"request","project_id":"project"});
        db.action_status(&action, "completed", Some(&receipt))
            .unwrap();
        assert!(attach(&db, "project", "request", &parent).is_err());
        db.conn
            .execute("UPDATE runs SET status='completed' WHERE id='run'", [])
            .unwrap();
        assert!(attach(&db, "other", "request", &parent).is_err());
        assert!(attach(&db, "project", "request", "C:/different").is_err());
        let mut edited = project.clone();
        edited["description"] = json!("new note");
        db.workspace_save("project", &edited).unwrap();
        assert!(attach(&db, "project", "request", &parent).is_err());
        assert_eq!(db.workspace_snapshot().unwrap().projects[0], edited);
        db.workspace_save("project", &project).unwrap();
        db.conn.execute_batch("CREATE TEMP TRIGGER reject_attachment BEFORE UPDATE ON workspace_records BEGIN SELECT RAISE(IGNORE); END;").unwrap();
        assert!(attach(&db, "project", "request", &parent).is_err());
        assert_eq!(db.workspace_snapshot().unwrap().projects[0], project);
        db.conn
            .execute_batch("DROP TRIGGER reject_attachment;")
            .unwrap();
        let attached = attach(&db, "project", "request", &parent).unwrap();
        assert_eq!(attached["rootPath"], path);
        assert_eq!(
            db.get_setting("workspace_active_id").unwrap().as_deref(),
            Some("other-project")
        );
        assert_eq!(
            attach(&db, "project", "request", &parent).unwrap(),
            attached
        );
        db.workspace_delete("project", "project").unwrap();
        assert!(attach(&db, "project", "request", &parent).is_err());
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn better_tstack_hono_adapter_only_changes_verified_generated_serve_fields() {
        let root = scratch();
        fs::create_dir_all(root.join("apps/server/src")).unwrap();
        let path = root.join("apps/server/src/index.ts");
        let original = "import { serve } from \"@hono/node-server\";\nserve(\n\t{\n\t\tfetch: app.fetch,\n\t\tport: 3000,\n\t},\n\t(info) => console.log(info.port),\n);\n";
        fs::write(&path, original).unwrap();
        let receipt = adapt_hono(&root, &options("dashboard")).unwrap();
        assert_eq!(receipt.len(), 1);
        assert_eq!(receipt[0]["before"], original);
        let changed = fs::read_to_string(&path).unwrap();
        assert_eq!(receipt[0]["after"], changed);
        assert!(changed.contains(HONO_PORT));
        assert!(changed.contains(HONO_HOST));
        assert!(verify_hono_preview_adapter(&root).is_ok());
        assert!(adapt_hono(&root, &options("dashboard")).is_err());
        let unexpected = original.replace("fetch: app.fetch,", "fetch: custom.fetch,");
        fs::write(&path, &unexpected).unwrap();
        assert!(adapt_hono(&root, &options("dashboard")).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), unexpected);
        assert!(adapt_hono(&root, &options("business")).unwrap().is_empty());
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn better_tstack_layout_width_adapter_records_only_the_known_grid_column_change() {
        let root = scratch();
        let original = "<div className=\"grid grid-rows-[auto_1fr] h-svh\">";
        let replacement = "<div className=\"grid grid-cols-1 grid-rows-[auto_1fr] h-svh\">";
        for preset in ["business", "portal", "dashboard"] {
            let (relative, before) = if preset == "dashboard" {
                ("apps/web/src/routes/__root.tsx", format!("// unchanged source\n<ThemeProvider\n  attribute=\"class\"\n  defaultTheme=\"dark\"\n  disableTransitionOnChange\n  storageKey=\"vite-ui-theme\"\n>\n  {original}\n    <Header />\n    <Outlet />\n  </div>\n  <Toaster richColors />\n</ThemeProvider>\n// unchanged tail\n"))
            } else {
                ("apps/web/src/app/layout.tsx", format!("// unchanged source\n<Providers>\n  {original}\n    <Header />\n    {{children}}\n  </div>\n</Providers>\n// unchanged tail\n"))
            };
            let directory = root.join(preset);
            let path = directory.join(relative);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(&path, &before).unwrap();
            let receipts = adapt_layout_width(&directory, &options(preset)).unwrap();
            let after = before.replacen(original, replacement, 1);
            assert_eq!(receipts.len(), 1);
            assert_eq!(receipts[0]["path"], relative);
            assert_eq!(receipts[0]["before"], before);
            assert_eq!(receipts[0]["after"], after);
            assert_eq!(fs::read_to_string(&path).unwrap(), after);
            assert!(adapt_layout_width(&directory, &options(preset)).is_err());
            assert_eq!(fs::read_to_string(&path).unwrap(), after);
            for unexpected in [
                before.replace("<Header />", "<CustomHeader />"),
                before.replace("grid-rows-[auto_1fr]", "grid-rows-2"),
                format!("{before}{original}"),
            ] {
                fs::write(&path, &unexpected).unwrap();
                assert!(adapt_layout_width(&directory, &options(preset)).is_err());
                assert_eq!(fs::read_to_string(&path).unwrap(), unexpected);
            }
        }
        let content = root.join("apps/web/src/layouts/Layout.astro");
        fs::create_dir_all(content.parent().unwrap()).unwrap();
        let astro =
            "<body class=\"min-h-screen bg-neutral-950 text-white\"><Header /><slot /></body>";
        fs::write(&content, astro).unwrap();
        assert!(adapt_layout_width(&root, &options("content"))
            .unwrap()
            .is_empty());
        assert_eq!(fs::read_to_string(content).unwrap(), astro);
        fs::remove_dir_all(root).unwrap();
    }
    #[tokio::test]
    async fn better_tstack_output_is_bounded_but_fully_drained() {
        let root = scratch();
        let (mut writer, reader) = tokio::io::duplex(2048);
        let task = tokio::spawn(async move {
            writer
                .write_all(&vec![b'x'; MAX_OUTPUT + 20_000])
                .await
                .unwrap();
        });
        drain(reader, root.join("output.log")).await.unwrap();
        task.await.unwrap();
        assert_eq!(
            fs::metadata(root.join("output.log")).unwrap().len(),
            MAX_OUTPUT as u64
        );
        fs::remove_dir_all(root).unwrap();
    }
}
