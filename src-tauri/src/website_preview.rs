//! Project-bound managed loopback preview for installed official website apps.
use crate::better_tstack::{command_path, locked_directory, read_json};
use serde::Serialize;
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, HashMap},
    fs,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, OnceLock},
    time::Duration,
};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

#[derive(Clone, Serialize)]
pub struct PreviewStatus {
    tool: &'static str,
    preview_id: String,
    project_id: String,
    project_root: String,
    run_id: String,
    request_id: String,
    state: String,
    url: Option<String>,
    port: u16,
    backend_port: Option<u16>,
    error: Option<String>,
    evidence_path: String,
}
struct Preview {
    status: PreviewStatus,
    worker: Option<tokio::task::JoinHandle<()>>,
    started_at: i64,
    #[cfg(windows)]
    tree: Arc<crate::better_tstack::ProcessTree>,
}
static PREVIEWS: OnceLock<Mutex<HashMap<String, Preview>>> = OnceLock::new();
fn previews() -> &'static Mutex<HashMap<String, Preview>> {
    PREVIEWS.get_or_init(|| Mutex::new(HashMap::new()))
}
fn saved_project_root(
    db: &crate::memory::db::Database,
    project_id: &str,
) -> Result<Option<String>, String> {
    let snapshot = db.workspace_snapshot().map_err(|e| e.to_string())?;
    Ok(snapshot
        .projects
        .iter()
        .find(|project| project["id"].as_str() == Some(project_id))
        .and_then(|project| project["rootPath"].as_str())
        .map(str::to_string))
}
fn update(id: &str, state: &str, url: Option<String>, error: Option<String>) {
    if let Ok(mut all) = previews().lock() {
        if let Some(preview) = all.get_mut(id) {
            if !matches!(preview.status.state.as_str(), "stopped" | "stopping") {
                preview.status.state = state.into();
                preview.status.url = url;
                preview.status.error = error;
            }
        }
    }
}
struct WorkerGuard(String);
impl Drop for WorkerGuard {
    fn drop(&mut self) {
        if let Ok(mut all) = previews().lock() {
            if let Some(preview) = all.get_mut(&self.0) {
                if matches!(preview.status.state.as_str(), "starting" | "ready") {
                    preview.status.state = "failed".into();
                    preview.status.url = None;
                    preview.status.error = Some("The owned preview process stopped. See the retained output and start again.".into());
                }
            }
        }
    }
}
struct PendingWorker {
    abort: tokio::task::AbortHandle,
    armed: bool,
    id: String,
}
impl Drop for PendingWorker {
    fn drop(&mut self) {
        if self.armed {
            if let Ok(mut all) = previews().lock() {
                if let Some(preview) = all.get_mut(&self.id) {
                    if matches!(preview.status.state.as_str(), "starting" | "ready") {
                        preview.status.state = "failed".into();
                        preview.status.url = None;
                        preview.status.error = Some("Preview start was cancelled".into());
                    }
                }
            }
            self.abort.abort();
        }
    }
}

struct ProcessLaunch {
    name: &'static str,
    working: PathBuf,
    entry: PathBuf,
    args: Vec<String>,
    env: BTreeMap<String, String>,
    port: u16,
}
impl ProcessLaunch {
    fn payload(&self) -> Result<String, String> {
        let payload = json!({"entry":command_path(&self.entry)?,"args":self.args}).to_string();
        if payload.len() > 64_000 {
            return Err("Preview arguments exceed their bound".into());
        }
        Ok(payload)
    }
}
struct Launch {
    processes: Vec<ProcessLaunch>,
}
#[derive(Debug)]
enum PreviewLaunchError {
    NeedsInstall(String),
    Unavailable(String),
}
impl From<String> for PreviewLaunchError {
    fn from(message: String) -> Self {
        Self::Unavailable(message)
    }
}
impl From<&str> for PreviewLaunchError {
    fn from(message: &str) -> Self {
        Self::Unavailable(message.into())
    }
}
impl std::fmt::Display for PreviewLaunchError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::NeedsInstall(message) | Self::Unavailable(message) => {
                formatter.write_str(message)
            }
        }
    }
}
#[derive(Serialize)]
#[serde(rename_all = "snake_case")]
enum PreviewSetupState {
    Ready,
    NeedsInstall,
    Unavailable,
}
#[derive(Serialize)]
struct PreviewSetup {
    state: PreviewSetupState,
    message: Option<String>,
}
fn installed_cli(root: &Path, web: &Path, package: &str) -> Result<PathBuf, PreviewLaunchError> {
    for base in [
        web.join("node_modules").join(package),
        root.join("node_modules").join(package),
    ] {
        let Ok(directory) = base.canonicalize() else {
            continue;
        };
        if !directory.starts_with(root) {
            return Err("Installed preview dependencies point outside the website folder".into());
        }
        let manifest = read_json(&directory.join("package.json"), false)?;
        if manifest["name"] != package {
            return Err("Installed preview package identity does not match its framework".into());
        }
        let bin = manifest["bin"]
            .as_str()
            .or_else(|| manifest["bin"][package].as_str())
            .ok_or("Installed framework has no supported command entry point")?;
        let relative = Path::new(bin);
        if relative.is_absolute()
            || relative.components().any(|component| {
                matches!(
                    component,
                    std::path::Component::ParentDir | std::path::Component::Prefix(_)
                )
            })
        {
            return Err("Installed framework command leaves its package".into());
        }
        let entry = directory.join(relative).canonicalize().map_err(|_| PreviewLaunchError::NeedsInstall("Installed framework command is missing. Install this website's dependencies, then start preview again.".into()))?;
        if !entry.starts_with(&directory) || !entry.is_file() {
            return Err("Installed framework command is outside its package".into());
        }
        return Ok(entry);
    }
    Err(PreviewLaunchError::NeedsInstall(format!("Install this website's dependencies before previewing; the installed {package} command was not found")))
}
fn launch(root: &Path, port: u16, server_port: u16) -> Result<Launch, PreviewLaunchError> {
    let config = read_json(&root.join("bts.jsonc"), true)?;
    let surface = config["frontend"]
        .as_array()
        .filter(|list| list.len() == 1)
        .and_then(|list| list[0].as_str())
        .ok_or("Preview needs one recognized Better T Stack web application")?;
    let package = match surface {
        "next" => "next",
        "tanstack-router" => "vite",
        "astro" => "astro",
        _ => return Err("This generated web framework has no managed preview adapter".into()),
    };
    let backend = config["backend"]
        .as_str()
        .ok_or("Generated configuration has no backend choice")?;
    let separate_server =
        backend == "hono" && surface == "tanstack-router" && config["runtime"] == "node";
    if !separate_server && !matches!((surface, backend), ("next", "self") | ("astro", "none")) {
        return Err("This generated backend has no managed preview adapter".into());
    }
    let web_origin = format!("http://127.0.0.1:{port}");
    let server_origin = format!("http://127.0.0.1:{server_port}");
    let web = root.join("apps/web");
    let manifest = read_json(&web.join("package.json"), false)?;
    if manifest["dependencies"].get(package).is_none()
        && manifest["devDependencies"].get(package).is_none()
    {
        return Err("The web manifest does not declare its expected preview framework".into());
    }
    let entry = installed_cli(root, &web, package)?;
    let args = if package == "next" {
        vec![
            "dev".into(),
            "--hostname".into(),
            "127.0.0.1".into(),
            "--port".into(),
            port.to_string(),
        ]
    } else {
        let mut args = vec![
            "dev".into(),
            "--host".into(),
            "127.0.0.1".into(),
            "--port".into(),
            port.to_string(),
        ];
        if package == "vite" {
            args.push("--strictPort".into());
        }
        args
    };
    let mut web_env = BTreeMap::new();
    if config["auth"] == "better-auth" && backend == "self" {
        web_env.insert("BETTER_AUTH_URL".into(), web_origin.clone());
    }
    let mut processes = vec![];
    if separate_server {
        let server = root.join("apps/server");
        let server_manifest = read_json(&server.join("package.json"), false)?;
        if server_manifest["dependencies"].get("hono").is_none()
            || server_manifest["dependencies"]
                .get("@hono/node-server")
                .is_none()
            || server_manifest["devDependencies"].get("tsx").is_none()
        {
            return Err("The generated Node backend is missing its Hono/tsx dependencies; review its manifest and install dependencies first".into());
        }
        let server_entry = crate::better_tstack::verify_hono_preview_adapter(root)?;
        let tsx = installed_cli(root, &server, "tsx")?;
        let env = BTreeMap::from([
            ("PORT".into(), server_port.to_string()),
            ("HOST".into(), "127.0.0.1".into()),
            ("CORS_ORIGIN".into(), web_origin.clone()),
            ("BETTER_AUTH_URL".into(), server_origin.clone()),
        ]);
        processes.push(ProcessLaunch {
            name: "server",
            working: server,
            entry: tsx,
            args: vec!["watch".into(), command_path(&server_entry)?],
            env,
            port: server_port,
        });
        web_env.insert("VITE_SERVER_URL".into(), server_origin);
    }
    processes.push(ProcessLaunch {
        name: "web",
        working: web,
        entry,
        args,
        env: web_env,
        port,
    });
    Ok(Launch { processes })
}

// Validate the same installed entry points used at launch without running code,
// allocating a listener, or installing anything. Execution still rechecks after
// the owning Red approval; this readiness hint is never an execution receipt.
fn preview_setup(root: &Path, node_available: bool) -> PreviewSetup {
    if !node_available {
        return PreviewSetup {
            state: PreviewSetupState::Unavailable,
            message: Some("Install Node.js before starting this website's local preview.".into()),
        };
    }
    let validation: Result<Launch, PreviewLaunchError> = (|| {
        let (root, mut guards) = locked_directory(root)?;
        let (_, web_guards) = locked_directory(&root.join("apps/web"))?;
        guards.extend(web_guards);
        let plan = launch(&root, 0, 0)?;
        if plan
            .processes
            .iter()
            .any(|process| process.name == "server")
        {
            let (_, server_guards) = locked_directory(&root.join("apps/server/src"))?;
            guards.extend(server_guards);
        }
        Ok(plan)
    })();
    match validation {
        Ok(_) => PreviewSetup {
            state: PreviewSetupState::Ready,
            message: None,
        },
        Err(PreviewLaunchError::NeedsInstall(message)) => PreviewSetup {
            state: PreviewSetupState::NeedsInstall,
            message: Some(message),
        },
        Err(PreviewLaunchError::Unavailable(message)) => PreviewSetup {
            state: PreviewSetupState::Unavailable,
            message: Some(message),
        },
    }
}

// Windows' IPv4 listener table identifies the process that actually owns the
// requested port. A successful HTTP response alone could belong to another app.
#[cfg(windows)]
fn listener_owners(port: u16) -> Result<Vec<(u32, u32)>, String> {
    #[link(name = "iphlpapi")]
    extern "system" {
        fn GetExtendedTcpTable(
            table: *mut std::ffi::c_void,
            size: *mut u32,
            order: i32,
            family: u32,
            class: i32,
            reserved: u32,
        ) -> u32;
    }
    let mut bytes = 0u32;
    let first = unsafe { GetExtendedTcpTable(std::ptr::null_mut(), &mut bytes, 0, 2, 3, 0) };
    if first != 122 && first != 0 {
        return Err("Cannot inspect the loopback listener owner".into());
    }
    for _ in 0..3 {
        if bytes > 4_000_000 {
            return Err("Listener ownership table exceeds its bound".into());
        }
        let mut buffer = vec![0u32; (bytes as usize).div_ceil(4).max(1)];
        let code =
            unsafe { GetExtendedTcpTable(buffer.as_mut_ptr().cast(), &mut bytes, 0, 2, 3, 0) };
        if code == 122 {
            continue;
        }
        if code != 0 {
            return Err("Cannot inspect the loopback listener owner".into());
        }
        let count = buffer[0] as usize;
        if count > buffer.len().saturating_sub(1) / 6 {
            return Err("Invalid listener ownership table".into());
        }
        return Ok(buffer[1..1 + count * 6]
            .chunks_exact(6)
            .filter(|row| u16::from_be(row[2] as u16) == port)
            .map(|row| (row[1], row[5]))
            .collect());
    }
    Err("Listener ownership changed repeatedly; start preview again".into())
}
#[cfg(windows)]
fn owns_listener(tree: &crate::better_tstack::ProcessTree, port: u16) -> Result<bool, String> {
    let owners = listener_owners(port)?;
    if owners.is_empty() {
        return Ok(false);
    }
    for (address, pid) in owners {
        if address != u32::from_ne_bytes([127, 0, 0, 1]) || !tree.contains(pid)? {
            return Err("The selected port is not a loopback listener owned by this preview. No other process was stopped.".into());
        }
    }
    Ok(true)
}
async fn http_ready(port: u16) -> bool {
    tokio::time::timeout(Duration::from_secs(3), async {
        let mut socket = tokio::net::TcpStream::connect((std::net::Ipv4Addr::LOCALHOST, port))
            .await
            .ok()?;
        socket
            .write_all(
                format!("GET / HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n")
                    .as_bytes(),
            )
            .await
            .ok()?;
        let mut bytes = Vec::new();
        while bytes.len() < 1024 {
            let byte = socket.read_u8().await.ok()?;
            bytes.push(byte);
            if bytes.ends_with(b"\r\n") {
                break;
            }
        }
        let line = std::str::from_utf8(&bytes).ok()?;
        let code: u16 = line.split_ascii_whitespace().nth(1)?.parse().ok()?;
        Some(line.starts_with("HTTP/") && (200..400).contains(&code))
    })
    .await
    .ok()
    .flatten()
    .unwrap_or(false)
}

#[cfg(windows)]
async fn worker(
    status: PreviewStatus,
    launch: Launch,
    node: String,
    tree: Arc<crate::better_tstack::ProcessTree>,
    guards: Vec<fs::File>,
    start: tokio::sync::oneshot::Receiver<()>,
    ready: tokio::sync::oneshot::Sender<Result<PreviewStatus, String>>,
) {
    use crate::better_tstack::{drain, ProcessTree, NODE_GATE};
    use std::process::Stdio;
    let _status_guard = WorkerGuard(status.preview_id.clone());
    struct TerminateOnDrop(Arc<ProcessTree>);
    impl Drop for TerminateOnDrop {
        fn drop(&mut self) {
            let _ = self.0.terminate();
        }
    }
    let _tree_guard = TerminateOnDrop(tree.clone());
    let _directory_guards = guards;
    let mut ready = Some(ready);
    struct Readers(
        tokio::task::JoinHandle<Result<(), String>>,
        tokio::task::JoinHandle<Result<(), String>>,
    );
    impl Drop for Readers {
        fn drop(&mut self) {
            self.0.abort();
            self.1.abort();
        }
    }
    struct ManagedProcess {
        name: &'static str,
        port: u16,
        child: tokio::process::Child,
        readers: Readers,
    }
    // Keep child handles alive until tree cleanup has captured all members.
    let mut processes = vec![];
    let operation: Result<(), String> = async {
        if start.await.is_err() { return Err("Preview start was cancelled".into()); }
        let logs = Path::new(&status.evidence_path);
        for process in launch.processes {
            let payload = process.payload()?;
            let mut child = tokio::process::Command::new(&node).args(["--input-type=commonjs", "--eval", NODE_GATE]).current_dir(&process.working).envs(process.env)
                .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).creation_flags(0x08000000).kill_on_drop(true).spawn().map_err(|e| format!("Cannot start {} preview: {e}", process.name))?;
            tree.assign(&child)?;
            let mut stdin = child.stdin.take().ok_or("Preview input pipe unavailable")?;
            stdin.write_all(payload.as_bytes()).await.map_err(|e| e.to_string())?; stdin.shutdown().await.map_err(|e| e.to_string())?; drop(stdin);
            let stdout = child.stdout.take().ok_or("Preview output pipe unavailable")?;
            let stderr = child.stderr.take().ok_or("Preview error pipe unavailable")?;
            let readers = Readers(tokio::spawn(drain(stdout, logs.join(format!("{}.stdout.log", process.name)))), tokio::spawn(drain(stderr, logs.join(format!("{}.stderr.log", process.name)))));
            processes.push(ManagedProcess { name:process.name, port:process.port, child, readers });
        }
        let deadline = tokio::time::Instant::now() + Duration::from_secs(120);
        loop {
            let mut all_ready = true;
            for process in &mut processes {
                if let Some(exit) = process.child.try_wait().map_err(|e| e.to_string())? { return Err(format!("The {} preview exited before readiness ({exit}); inspect the retained logs", process.name)); }
                if !owns_listener(&tree, process.port)? || !http_ready(process.port).await || !owns_listener(&tree, process.port)? { all_ready = false; }
                if process.child.try_wait().map_err(|e| e.to_string())?.is_some() { return Err(format!("The {} preview exited during readiness", process.name)); }
            }
            if all_ready { break; }
            if tokio::time::Instant::now() >= deadline { return Err("The preview web app and required backend did not both serve a successful response within two minutes; inspect their retained logs".into()); }
            tokio::time::sleep(Duration::from_millis(300)).await;
        }
        let url = format!("http://127.0.0.1:{}/", status.port);
        update(&status.preview_id, "ready", Some(url.clone()), None);
        let mut confirmed = status.clone(); confirmed.state = "ready".into(); confirmed.url = Some(url);
        if let Some(sender) = ready.take() { sender.send(Ok(confirmed)).map_err(|_| "Preview request was cancelled before readiness")?; }
        loop {
            tokio::time::sleep(Duration::from_secs(1)).await;
            for process in &mut processes {
                if let Some(exit) = process.child.try_wait().map_err(|e| e.to_string())? { return Err(format!("The {} preview process exited ({exit}); inspect the retained logs", process.name)); }
                if process.readers.0.is_finished() || process.readers.1.is_finished() { return Err(format!("The {} preview output capture ended unexpectedly", process.name)); }
                if !owns_listener(&tree, process.port)? { return Err(format!("The owned {} preview stopped listening", process.name)); }
            }
        }
    }.await;
    let termination = tree.terminate_and_wait().await;
    if let Err(error) = operation.and(termination) {
        update(&status.preview_id, "failed", None, Some(error.clone()));
        if let Some(sender) = ready {
            let _ = sender.send(Err(format!("{error}. Logs: {}", status.evidence_path)));
        }
    }
}

#[cfg(windows)]
pub async fn execute(args: &Value) -> Result<Value, String> {
    if args.as_object().is_none_or(|object| !object.is_empty()) {
        return Err("Managed preview takes no custom commands or paths".into());
    }
    let context =
        crate::agent::runs::current().ok_or("Start preview through a reviewed project run")?;
    context.check()?;
    let project_id = context
        .run
        .project_id
        .clone()
        .ok_or("Select the website project")?;
    let captured = context
        .project_root
        .as_ref()
        .ok_or("Attach the generated website folder")?;
    let expected = captured.to_string_lossy().into_owned();
    let current_root = {
        let db = context
            .db
            .lock()
            .map_err(|_| "Project storage is unavailable")?;
        saved_project_root(&db, &project_id)?
    };
    if current_root.as_deref() != Some(expected.as_str()) {
        return Err(
            "The website project folder changed. Review its current folder before starting preview"
                .into(),
        );
    }
    stop_mismatched_roots(&project_id, &expected).await?;
    context.check()?;
    let (root, mut guards) = locked_directory(captured)?;
    let (_, web_guards) = locked_directory(&root.join("apps/web"))?;
    guards.extend(web_guards);
    let reservation = tokio::net::TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0))
        .await
        .map_err(|e| e.to_string())?;
    let port = reservation.local_addr().map_err(|e| e.to_string())?.port();
    let server_reservation = tokio::net::TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0))
        .await
        .map_err(|e| e.to_string())?;
    let server_port = server_reservation
        .local_addr()
        .map_err(|e| e.to_string())?
        .port();
    let launch = launch(&root, port, server_port).map_err(|error| error.to_string())?;
    let backend_port = launch
        .processes
        .iter()
        .find(|process| process.name == "server")
        .map(|process| process.port);
    if backend_port.is_some() {
        let (_, server_guards) = locked_directory(&root.join("apps/server/src"))?;
        guards.extend(server_guards);
    }
    let runtime = crate::mcp_runtime::mcp_runtime_inventory()
        .await?
        .into_iter()
        .find(|runtime| runtime.kind == "npm")
        .ok_or("Install Node.js before starting preview")?;
    context.check()?;
    let id = uuid::Uuid::new_v4().to_string();
    let logs = std::env::temp_dir().join(format!("friday-website-preview-{id}"));
    fs::create_dir(&logs).map_err(|e| e.to_string())?;
    let status = PreviewStatus {
        tool: "project.website_preview",
        preview_id: id.clone(),
        project_id,
        project_root: expected,
        run_id: context.run.id.clone(),
        request_id: context
            .run
            .request_id
            .clone()
            .ok_or("Preview requires a request ID")?,
        state: "starting".into(),
        url: None,
        port,
        backend_port,
        error: None,
        evidence_path: logs.to_string_lossy().into_owned(),
    };
    let (start, start_wait) = tokio::sync::oneshot::channel();
    let (ready, ready_wait) = tokio::sync::oneshot::channel();
    let tree = Arc::new(crate::better_tstack::ProcessTree::new()?);
    let abort = {
        let mut all = previews()
            .lock()
            .map_err(|_| "Preview state is unavailable")?;
        context.check()?;
        if all.values().any(|preview| {
            preview.status.project_id == status.project_id
                && matches!(
                    preview.status.state.as_str(),
                    "starting" | "ready" | "stopping"
                )
        }) {
            return Err("Stop this project's existing preview before starting another".into());
        }
        all.retain(|_, preview| {
            matches!(
                preview.status.state.as_str(),
                "starting" | "ready" | "stopping"
            ) || preview
                .worker
                .as_ref()
                .is_some_and(|task| !task.is_finished())
        });
        if all.len() >= 8 {
            return Err("Stop an existing managed preview before starting another".into());
        }
        let task = tokio::spawn(worker(
            status.clone(),
            launch,
            runtime.program,
            tree.clone(),
            guards,
            start_wait,
            ready,
        ));
        let abort = task.abort_handle();
        all.insert(
            id.clone(),
            Preview {
                status,
                worker: Some(task),
                started_at: crate::memory::runs::now_ms(),
                tree,
            },
        );
        abort
    };
    let mut pending = PendingWorker {
        abort,
        armed: true,
        id,
    };
    drop(reservation);
    drop(server_reservation);
    let _ = start.send(());
    let result = tokio::select! {
        result = ready_wait => result.map_err(|_| "Preview worker stopped before readiness")??,
        _ = context.cancel_signal.notified() => return Err("Preview start was cancelled".into()),
    };
    context.check()?;
    pending.armed = false;
    serde_json::to_value(result).map_err(|e| e.to_string())
}
#[cfg(not(windows))]
pub async fn execute(_: &Value) -> Result<Value, String> {
    Err("Managed website preview requires Windows".into())
}

fn snapshot_status(project_id: String, expected_root: String) -> Result<Value, String> {
    let all = previews()
        .lock()
        .map_err(|_| "Preview state is unavailable")?;
    let status = all
        .values()
        .filter(|preview| {
            preview.status.project_id == project_id && preview.status.project_root == expected_root
        })
        .max_by_key(|preview| preview.started_at);
    match status {
        Some(preview) => serde_json::to_value(&preview.status).map_err(|e| e.to_string()),
        None => Ok(json!({"state":"stopped"})),
    }
}
#[tauri::command]
pub async fn website_preview_status(
    project_id: String,
    expected_root: String,
    state: tauri::State<'_, crate::AppState>,
) -> Result<Value, String> {
    let current_root = {
        let db = state
            .agent
            .db
            .lock()
            .map_err(|_| "Project storage is unavailable")?;
        saved_project_root(&db, &project_id)?
    };
    // A stale window may ask about an old root; only saved project state can
    // decide which process is obsolete, never the caller's expected root.
    stop_mismatched_roots(&project_id, current_root.as_deref().unwrap_or("")).await?;
    let mut status = snapshot_status(project_id, expected_root.clone())?;
    let setup = if current_root.as_deref() == Some(expected_root.as_str()) {
        let node_available = crate::mcp_runtime::mcp_runtime_inventory()
            .await?
            .iter()
            .any(|runtime| runtime.kind == "npm");
        preview_setup(Path::new(&expected_root), node_available)
    } else {
        PreviewSetup {
            state: PreviewSetupState::Unavailable,
            message: Some(
                "The website project folder changed. Reopen the website before continuing.".into(),
            ),
        }
    };
    status["setup"] = serde_json::to_value(setup).map_err(|error| error.to_string())?;
    Ok(status)
}
#[tauri::command]
#[cfg(windows)]
pub async fn website_preview_stop(preview_id: String) -> Result<(), String> {
    let (worker, tree) = {
        let mut all = previews()
            .lock()
            .map_err(|_| "Preview state is unavailable")?;
        let Some(preview) = all.get_mut(&preview_id) else {
            return Ok(());
        };
        preview.status.state = "stopping".into();
        preview.status.url = None;
        preview.status.error = None;
        (preview.worker.take(), preview.tree.clone())
    };
    let terminate = tree.terminate();
    if let Some(worker) = worker {
        worker.abort();
        let _ = worker.await;
    }
    let result = terminate.and(tree.terminate_and_wait().await);
    let mut all = previews()
        .lock()
        .map_err(|_| "Preview state is unavailable")?;
    if let Some(preview) = all.get_mut(&preview_id) {
        preview.status.state = if result.is_ok() { "stopped" } else { "failed" }.into();
        preview.status.error = result.as_ref().err().cloned();
    }
    result
}
#[tauri::command]
#[cfg(not(windows))]
pub async fn website_preview_stop(preview_id: String) -> Result<(), String> {
    let _ = preview_id;
    Ok(())
}

async fn stop_mismatched_roots(project_id: &str, expected_root: &str) -> Result<(), String> {
    let ids: Vec<_> = previews()
        .lock()
        .map_err(|_| "Preview state is unavailable")?
        .values()
        .filter(|preview| {
            preview.status.project_id == project_id
                && preview.status.project_root != expected_root
                && preview.status.state != "stopped"
        })
        .map(|preview| preview.status.preview_id.clone())
        .collect();
    for id in ids {
        website_preview_stop(id).await?;
    }
    Ok(())
}

pub async fn stop_all_previews() -> (usize, Vec<String>) {
    let ids: Vec<_> = match previews().lock() {
        Ok(all) => all
            .values()
            .filter(|preview| preview.status.state != "stopped")
            .map(|preview| preview.status.preview_id.clone())
            .collect(),
        Err(_) => return (0, vec!["Preview state is unavailable".into()]),
    };
    let mut count = 0;
    let mut errors = vec![];
    for id in ids {
        match website_preview_stop(id).await {
            Ok(()) => count += 1,
            Err(error) => errors.push(error),
        }
    }
    (count, errors)
}

#[cfg(test)]
mod tests {
    use super::*;
    static WORKER_TESTS: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    fn scratch() -> PathBuf {
        let root =
            std::env::temp_dir().join(format!("friday-preview-test-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&root).unwrap();
        root.canonicalize().unwrap()
    }
    fn fake_framework(root: &Path, frontend: &str, package: &str) {
        fs::create_dir_all(root.join("apps/web")).unwrap();
        fs::create_dir_all(root.join("node_modules").join(package).join("bin")).unwrap();
        fs::write(root.join("bts.jsonc"), json!({"frontend":[frontend],"backend":if frontend=="tanstack-router" {"hono"} else if frontend=="next" {"self"} else {"none"},"runtime":if frontend=="tanstack-router" {"node"} else {"none"},"auth":"better-auth"}).to_string()).unwrap();
        fs::write(
            root.join("apps/web/package.json"),
            json!({"devDependencies":{package:"fixture"}}).to_string(),
        )
        .unwrap();
        fs::write(
            root.join("node_modules").join(package).join("package.json"),
            json!({"name":package,"bin":{package:"bin/entry.mjs"}}).to_string(),
        )
        .unwrap();
        fs::write(
            root.join("node_modules")
                .join(package)
                .join("bin/entry.mjs"),
            "// not executed",
        )
        .unwrap();
        if frontend == "tanstack-router" {
            fs::create_dir_all(root.join("apps/server/src")).unwrap();
            fs::create_dir_all(root.join("node_modules/tsx/dist")).unwrap();
            fs::write(root.join("apps/server/package.json"), json!({"dependencies":{"hono":"fixture","@hono/node-server":"fixture"},"devDependencies":{"tsx":"fixture"}}).to_string()).unwrap();
            fs::write(
                root.join("node_modules/tsx/package.json"),
                json!({"name":"tsx","bin":"dist/cli.mjs"}).to_string(),
            )
            .unwrap();
            fs::write(
                root.join("node_modules/tsx/dist/cli.mjs"),
                "// not executed",
            )
            .unwrap();
            fs::write(root.join("apps/server/src/index.ts"), "// FRIDAY managed preview: captured port and loopback by default.\nserve({ port: Number(process.env.PORT ?? 3000), hostname: process.env.HOST ?? \"127.0.0.1\", });").unwrap();
        }
    }
    #[test]
    fn website_preview_selects_only_declared_installed_framework_and_loopback_arguments() {
        let root = scratch();
        for (frontend, package) in [
            ("next", "next"),
            ("tanstack-router", "vite"),
            ("astro", "astro"),
        ] {
            let fixture = root.join(frontend);
            fake_framework(&fixture, frontend, package);
            let plan = launch(&fixture, 43123, 43124).unwrap();
            let web = plan
                .processes
                .iter()
                .find(|process| process.name == "web")
                .unwrap();
            assert!(web.entry.starts_with(&fixture));
            assert!(web.args.contains(&"127.0.0.1".into()));
            assert!(web.args.contains(&"43123".into()));
            assert_eq!(web.args.contains(&"--strictPort".into()), package == "vite");
            if frontend == "next" {
                assert_eq!(
                    web.env.get("BETTER_AUTH_URL").unwrap(),
                    "http://127.0.0.1:43123"
                );
            }
            if frontend == "tanstack-router" {
                assert_eq!(plan.processes.len(), 2);
                let server = &plan.processes[0];
                assert_eq!(server.name, "server");
                assert_eq!(server.port, 43124);
                assert_eq!(server.env.get("HOST").unwrap(), "127.0.0.1");
                assert_eq!(server.env.get("PORT").unwrap(), "43124");
                assert_eq!(
                    server.env.get("CORS_ORIGIN").unwrap(),
                    "http://127.0.0.1:43123"
                );
                assert_eq!(
                    server.env.get("BETTER_AUTH_URL").unwrap(),
                    "http://127.0.0.1:43124"
                );
                assert_eq!(
                    web.env.get("VITE_SERVER_URL").unwrap(),
                    "http://127.0.0.1:43124"
                );
                assert_eq!(server.args[0], "watch");
                assert!(server.args[1].ends_with("index.ts"));
            } else {
                assert_eq!(plan.processes.len(), 1);
            }
        }
        let next = root.join("next");
        fs::write(
            next.join("node_modules/next/package.json"),
            json!({"name":"next","bin":"../../outside.mjs"}).to_string(),
        )
        .unwrap();
        assert!(launch(&next, 43123, 43124).is_err());
        fs::write(
            next.join("bts.jsonc"),
            json!({"frontend":["unrecognized"]}).to_string(),
        )
        .unwrap();
        assert!(launch(&next, 43123, 43124).is_err());
        let dashboard = root.join("tanstack-router");
        fs::write(
            dashboard.join("apps/server/src/index.ts"),
            "serve({ port: 3000 });",
        )
        .unwrap();
        assert!(launch(&dashboard, 43123, 43124)
            .err()
            .unwrap()
            .to_string()
            .contains("adapter"));
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn website_preview_setup_reports_missing_dependencies_without_starting_or_installing() {
        let root = scratch();
        let fixture = root.join("business website");
        fake_framework(&fixture, "next", "next");
        let config = fs::read(fixture.join("bts.jsonc")).unwrap();
        let manifest = fs::read(fixture.join("apps/web/package.json")).unwrap();
        fs::remove_dir_all(fixture.join("node_modules")).unwrap();
        let setup = serde_json::to_value(preview_setup(&fixture, true)).unwrap();
        assert_eq!(setup["state"], "needs_install");
        assert!(setup["message"]
            .as_str()
            .unwrap()
            .contains("installed next command was not found"));
        assert!(
            !fixture.join("node_modules").exists(),
            "A readiness check must never install dependencies"
        );
        assert_eq!(fs::read(fixture.join("bts.jsonc")).unwrap(), config);
        assert_eq!(
            fs::read(fixture.join("apps/web/package.json")).unwrap(),
            manifest
        );
        assert_eq!(
            snapshot_status(
                "unstarted-setup-fixture".into(),
                fixture.to_string_lossy().into()
            )
            .unwrap()["state"],
            "stopped"
        );
        fake_framework(&fixture, "next", "next");
        let setup = serde_json::to_value(preview_setup(&fixture, true)).unwrap();
        assert_eq!(setup, json!({"state":"ready", "message":null}));
        fs::remove_file(fixture.join("node_modules/next/bin/entry.mjs")).unwrap();
        assert_eq!(
            serde_json::to_value(preview_setup(&fixture, true)).unwrap()["state"],
            "needs_install"
        );
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn website_preview_setup_separates_invalid_projects_and_missing_runtime_from_installation() {
        let root = scratch();
        let fixture = root.join("invalid website");
        fake_framework(&fixture, "next", "next");
        let setup = serde_json::to_value(preview_setup(&fixture, false)).unwrap();
        assert_eq!(setup["state"], "unavailable");
        assert!(setup["message"].as_str().unwrap().contains("Node.js"));
        fs::write(
            fixture.join("node_modules/next/package.json"),
            json!({"name":"next","bin":"../../outside.mjs"}).to_string(),
        )
        .unwrap();
        let setup = serde_json::to_value(preview_setup(&fixture, true)).unwrap();
        assert_eq!(setup["state"], "unavailable");
        assert!(setup["message"]
            .as_str()
            .unwrap()
            .contains("leaves its package"));
        fs::write(
            fixture.join("bts.jsonc"),
            json!({"frontend":["unrecognized"]}).to_string(),
        )
        .unwrap();
        assert_eq!(
            serde_json::to_value(preview_setup(&fixture, true)).unwrap()["state"],
            "unavailable"
        );
        fs::remove_dir_all(root).unwrap();
    }
    #[cfg(windows)]
    #[test]
    fn website_preview_external_paths_preserve_reserved_identity_without_verbatim_prefixes() {
        let root = scratch();
        for (frontend, package) in [
            ("next", "next"),
            ("tanstack-router", "vite"),
            ("astro", "astro"),
        ] {
            let fixture = root.join(format!("{frontend} website café"));
            fake_framework(&fixture, frontend, package);
            let plan = launch(&fixture, 43123, 43124).unwrap();
            for process in &plan.processes {
                assert!(process.entry.starts_with(&fixture));
                assert!(process.working.starts_with(&fixture));
                let payload: Value = serde_json::from_str(&process.payload().unwrap()).unwrap();
                let entry = payload["entry"].as_str().unwrap();
                assert!(!entry.starts_with(r"\\?\"));
                assert_eq!(
                    Path::new(entry).canonicalize().unwrap(),
                    process.entry.canonicalize().unwrap()
                );
                if process.name == "server" {
                    assert_eq!(payload["args"][0], "watch");
                    let source = payload["args"][1].as_str().unwrap();
                    assert!(!source.starts_with(r"\\?\"));
                    assert_eq!(
                        Path::new(source).canonicalize().unwrap(),
                        fixture
                            .join("apps/server/src/index.ts")
                            .canonicalize()
                            .unwrap()
                    );
                }
            }
            let web = plan
                .processes
                .iter()
                .find(|process| process.name == "web")
                .unwrap();
            fs::remove_file(&web.entry).unwrap();
            assert!(
                web.payload().is_err(),
                "An unresolved framework entry must never be sent through the gate"
            );
        }
        fs::remove_dir_all(root).unwrap();
    }
    #[cfg(windows)]
    #[tokio::test]
    async fn website_preview_does_not_mistake_another_listener_for_its_process() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let tree = crate::better_tstack::ProcessTree::new().unwrap();
        assert!(listener_owners(port)
            .unwrap()
            .iter()
            .any(|(_, pid)| *pid == std::process::id()));
        assert!(owns_listener(&tree, port)
            .unwrap_err()
            .contains("not a loopback listener owned"));
        assert!(
            tokio::net::TcpStream::connect((std::net::Ipv4Addr::LOCALHOST, port))
                .await
                .is_ok()
        );
    }
    #[cfg(windows)]
    async fn incomplete_backend_fixture(exits: bool, stop: &str) {
        let _serial = WORKER_TESTS.lock().await;
        use std::os::windows::io::{AsRawHandle, FromRawHandle};
        use windows::Win32::{
            Foundation::HANDLE,
            System::Threading::{OpenProcess, WaitForSingleObject, PROCESS_SYNCHRONIZE},
        };
        let root = scratch();
        let node = crate::mcp_runtime::mcp_runtime_inventory()
            .await
            .unwrap()
            .into_iter()
            .find(|runtime| runtime.kind == "npm")
            .expect("Node runtime fixture prerequisite")
            .program;
        let web_reservation = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = web_reservation.local_addr().unwrap().port();
        let server_reservation = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let server_port = server_reservation.local_addr().unwrap().port();
        let unrelated = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let unrelated_port = unrelated.local_addr().unwrap().port();
        let web = root.join("web.mjs");
        let backend = root.join("backend.mjs");
        fs::write(&web, "import {createServer} from 'node:http';import {writeFileSync} from 'node:fs';writeFileSync('web.pid',String(process.pid));createServer((_q,r)=>r.end('web is ready')).listen(Number(process.argv[2]),'127.0.0.1');").unwrap();
        fs::write(&backend, format!("import {{writeFileSync}} from 'node:fs';writeFileSync('backend.pid',String(process.pid));{}", if exits { "setTimeout(()=>process.exit(2),250);" } else { "setInterval(()=>{},1000);" })).unwrap();
        let id = uuid::Uuid::new_v4().to_string();
        let status = PreviewStatus {
            tool: "project.website_preview",
            preview_id: id.clone(),
            project_id: id.clone(),
            project_root: root.to_string_lossy().into_owned(),
            run_id: "incomplete-run".into(),
            request_id: "incomplete-request".into(),
            state: "starting".into(),
            url: None,
            port,
            backend_port: Some(server_port),
            error: None,
            evidence_path: root.to_string_lossy().into_owned(),
        };
        let (start, start_wait) = tokio::sync::oneshot::channel();
        let (ready, mut result) = tokio::sync::oneshot::channel();
        let plan = Launch {
            processes: vec![
                ProcessLaunch {
                    name: "server",
                    working: root.clone(),
                    entry: backend,
                    args: vec![],
                    env: BTreeMap::new(),
                    port: server_port,
                },
                ProcessLaunch {
                    name: "web",
                    working: root.clone(),
                    entry: web,
                    args: vec![port.to_string()],
                    env: BTreeMap::new(),
                    port,
                },
            ],
        };
        let tree = Arc::new(crate::better_tstack::ProcessTree::new().unwrap());
        let task = tokio::spawn(worker(
            status.clone(),
            plan,
            node,
            tree.clone(),
            vec![],
            start_wait,
            ready,
        ));
        let _cleanup = PendingWorker {
            abort: task.abort_handle(),
            armed: true,
            id: id.clone(),
        };
        previews().lock().unwrap().insert(
            id.clone(),
            Preview {
                status: status.clone(),
                worker: Some(task),
                started_at: crate::memory::runs::now_ms(),
                tree: tree.clone(),
            },
        );
        drop(web_reservation);
        drop(server_reservation);
        start.send(()).unwrap();
        if exits {
            let error = tokio::time::timeout(Duration::from_secs(10), &mut result)
                .await
                .unwrap()
                .unwrap()
                .err()
                .unwrap();
            assert!(error.contains("server") && error.contains("readiness"));
            assert_eq!(
                snapshot_status(id.clone(), status.project_root.clone()).unwrap()["state"],
                "failed"
            );
        } else {
            tokio::time::timeout(Duration::from_secs(10), async {
                while !http_ready(port).await {
                    tokio::time::sleep(Duration::from_millis(50)).await;
                }
            })
            .await
            .unwrap();
            assert!(
                tokio::time::timeout(Duration::from_millis(600), &mut result)
                    .await
                    .is_err(),
                "A ready web app must not hide an unready backend"
            );
            assert_eq!(
                snapshot_status(id.clone(), status.project_root.clone()).unwrap()["state"],
                "starting"
            );
        }
        let pids: Vec<_> = ["web", "backend"]
            .iter()
            .map(|role| {
                fs::read_to_string(root.join(format!("{role}.pid")))
                    .unwrap()
                    .parse::<u32>()
                    .unwrap()
            })
            .collect();
        let handles: Vec<_> = pids
            .iter()
            .filter_map(|pid| {
                unsafe { OpenProcess(PROCESS_SYNCHRONIZE, false, *pid) }
                    .ok()
                    .map(|raw| unsafe { std::os::windows::io::OwnedHandle::from_raw_handle(raw.0) })
            })
            .collect();
        if stop == "root-change" {
            let db = crate::memory::db::Database::open_in_memory().unwrap();
            db.init_workspace_schema().unwrap();
            db.workspace_save(
                "project",
                &json!({"id":id,"name":"Changed root","rootPath":"C:/new-project-folder"}),
            )
            .unwrap();
            let current = saved_project_root(&db, &id).unwrap().unwrap();
            stop_mismatched_roots(&id, &current).await.unwrap();
            assert_eq!(
                snapshot_status(id.clone(), status.project_root.clone()).unwrap()["state"],
                "stopped"
            );
        } else if stop == "all" {
            let (count, errors) = stop_all_previews().await;
            assert!(count >= 1);
            assert!(errors.is_empty());
        } else {
            website_preview_stop(id.clone()).await.unwrap();
        }
        if !exits {
            assert!(result.await.is_err());
        }
        for handle in &handles {
            assert_eq!(
                unsafe { WaitForSingleObject(HANDLE(handle.as_raw_handle()), 0) },
                windows::Win32::Foundation::WAIT_OBJECT_0,
                "Stop returned before the owned process finished terminating"
            );
        }
        assert!(
            tokio::net::TcpStream::connect((std::net::Ipv4Addr::LOCALHOST, port))
                .await
                .is_err()
        );
        assert!(
            tokio::net::TcpStream::connect((std::net::Ipv4Addr::LOCALHOST, server_port))
                .await
                .is_err()
        );
        assert!(
            tokio::net::TcpStream::connect((std::net::Ipv4Addr::LOCALHOST, unrelated_port))
                .await
                .is_ok()
        );
        previews().lock().unwrap().remove(&id);
        fs::remove_dir_all(root).unwrap();
    }
    #[cfg(windows)]
    #[tokio::test]
    async fn website_preview_needs_backend_readiness_and_cancels_both_pending_processes() {
        incomplete_backend_fixture(false, "explicit").await;
    }
    #[cfg(windows)]
    #[tokio::test]
    async fn website_preview_backend_failure_stops_the_web_process() {
        incomplete_backend_fixture(true, "explicit").await;
    }
    #[cfg(windows)]
    #[tokio::test]
    async fn website_preview_root_change_reaps_the_old_owned_processes() {
        incomplete_backend_fixture(false, "root-change").await;
    }
    #[cfg(windows)]
    #[tokio::test]
    async fn website_preview_stop_all_reaps_owned_processes_and_preserves_unrelated_listener() {
        incomplete_backend_fixture(false, "all").await;
    }
    #[cfg(windows)]
    #[tokio::test]
    async fn website_preview_web_and_backend_are_owned_ready_scoped_and_stop_descendants() {
        let _serial = WORKER_TESTS.lock().await;
        use std::os::windows::io::{AsRawHandle, FromRawHandle};
        use windows::Win32::{
            Foundation::{HANDLE, WAIT_OBJECT_0},
            System::Threading::{OpenProcess, WaitForSingleObject, PROCESS_SYNCHRONIZE},
        };
        let root = scratch();
        let node = crate::mcp_runtime::mcp_runtime_inventory()
            .await
            .unwrap()
            .into_iter()
            .find(|runtime| runtime.kind == "npm")
            .expect("Node runtime fixture prerequisite")
            .program;
        let reservation = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = reservation.local_addr().unwrap().port();
        let server_reservation = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let server_port = server_reservation.local_addr().unwrap().port();
        let other = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let other_port = other.local_addr().unwrap().port();
        let module = root.join("server.mjs");
        fs::write(&module, "import {createServer} from 'node:http';import {spawn} from 'node:child_process';import {writeFileSync} from 'node:fs';const role=process.env.MOCK_ROLE;const child=spawn(process.execPath,['--eval','setInterval(()=>{},1000)'],{stdio:'ignore'});writeFileSync(role+'.pid',String(child.pid));writeFileSync(role+'.env.json',JSON.stringify({PORT:process.env.PORT,HOST:process.env.HOST,CORS_ORIGIN:process.env.CORS_ORIGIN,BETTER_AUTH_URL:process.env.BETTER_AUTH_URL,VITE_SERVER_URL:process.env.VITE_SERVER_URL}));createServer((_q,r)=>r.end('mock fixture')).listen(Number(process.env.PORT),process.env.HOST);").unwrap();
        let id = uuid::Uuid::new_v4().to_string();
        let status = PreviewStatus {
            tool: "project.website_preview",
            preview_id: id.clone(),
            project_id: id.clone(),
            project_root: root.to_string_lossy().into_owned(),
            run_id: "mock-run".into(),
            request_id: "mock-request".into(),
            state: "starting".into(),
            url: None,
            port,
            backend_port: Some(server_port),
            error: None,
            evidence_path: root.to_string_lossy().into_owned(),
        };
        let (start, start_wait) = tokio::sync::oneshot::channel();
        let (ready, result) = tokio::sync::oneshot::channel();
        let web_origin = format!("http://127.0.0.1:{port}");
        let server_origin = format!("http://127.0.0.1:{server_port}");
        let plan = Launch {
            processes: vec![
                ProcessLaunch {
                    name: "server",
                    working: root.clone(),
                    entry: module.clone(),
                    args: vec![],
                    port: server_port,
                    env: BTreeMap::from([
                        ("MOCK_ROLE".into(), "server".into()),
                        ("PORT".into(), server_port.to_string()),
                        ("HOST".into(), "127.0.0.1".into()),
                        ("CORS_ORIGIN".into(), web_origin.clone()),
                        ("BETTER_AUTH_URL".into(), server_origin.clone()),
                    ]),
                },
                ProcessLaunch {
                    name: "web",
                    working: root.clone(),
                    entry: module,
                    args: vec![],
                    port,
                    env: BTreeMap::from([
                        ("MOCK_ROLE".into(), "web".into()),
                        ("PORT".into(), port.to_string()),
                        ("HOST".into(), "127.0.0.1".into()),
                        ("VITE_SERVER_URL".into(), server_origin.clone()),
                    ]),
                },
            ],
        };
        let tree = Arc::new(crate::better_tstack::ProcessTree::new().unwrap());
        let task = tokio::spawn(worker(
            status.clone(),
            plan,
            node,
            tree.clone(),
            vec![],
            start_wait,
            ready,
        ));
        let abort = task.abort_handle();
        // This guard also reaps the owned tree if any test assertion fails.
        let _cleanup = PendingWorker {
            abort,
            armed: true,
            id: id.clone(),
        };
        previews().lock().unwrap().insert(
            id.clone(),
            Preview {
                status: status.clone(),
                worker: Some(task),
                started_at: crate::memory::runs::now_ms(),
                tree,
            },
        );
        drop(reservation);
        drop(server_reservation);
        start.send(()).unwrap();
        let ready = tokio::time::timeout(Duration::from_secs(15), result)
            .await
            .unwrap()
            .unwrap()
            .unwrap();
        assert_eq!(ready.state, "ready");
        assert_eq!(
            ready.url.as_deref(),
            Some(format!("http://127.0.0.1:{port}/").as_str())
        );
        assert_eq!(ready.backend_port, Some(server_port));
        assert!(http_ready(server_port).await);
        assert!(http_ready(port).await);
        let server_env = read_json(&root.join("server.env.json"), false).unwrap();
        let web_env = read_json(&root.join("web.env.json"), false).unwrap();
        assert_eq!(server_env["CORS_ORIGIN"], web_origin);
        assert_eq!(server_env["BETTER_AUTH_URL"], server_origin);
        assert_eq!(web_env["VITE_SERVER_URL"], server_origin);
        assert_eq!(
            snapshot_status(id.clone(), "another-root".into()).unwrap()["state"],
            "stopped"
        );
        assert_eq!(
            snapshot_status(id.clone(), status.project_root.clone()).unwrap()["preview_id"],
            id
        );
        let descendants: Vec<_> = ["server", "web"]
            .iter()
            .map(|role| {
                let pid = fs::read_to_string(root.join(format!("{role}.pid")))
                    .unwrap()
                    .parse::<u32>()
                    .unwrap();
                let raw = unsafe { OpenProcess(PROCESS_SYNCHRONIZE, false, pid) }.unwrap();
                unsafe { std::os::windows::io::OwnedHandle::from_raw_handle(raw.0) }
            })
            .collect();
        website_preview_stop(id.clone()).await.unwrap();
        for process in descendants {
            assert_eq!(
                unsafe { WaitForSingleObject(HANDLE(process.as_raw_handle()), 0) },
                WAIT_OBJECT_0,
                "Stop returned before an owned descendant finished terminating"
            );
        }
        assert_eq!(
            snapshot_status(id.clone(), status.project_root).unwrap()["state"],
            "stopped"
        );
        assert!(
            tokio::net::TcpStream::connect((std::net::Ipv4Addr::LOCALHOST, other_port))
                .await
                .is_ok()
        );
        assert!(
            tokio::net::TcpStream::connect((std::net::Ipv4Addr::LOCALHOST, port))
                .await
                .is_err()
        );
        assert!(
            tokio::net::TcpStream::connect((std::net::Ipv4Addr::LOCALHOST, server_port))
                .await
                .is_err()
        );
        previews().lock().unwrap().remove(&id);
        tokio::task::yield_now().await;
        fs::remove_dir_all(root).unwrap();
    }
}
