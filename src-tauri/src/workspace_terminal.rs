//! Reviewed, project-bound interactive shells. Direct IPC never starts a process.
use portable_pty::{Child, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use serde_json::{json, Value};
use std::{
    collections::{HashMap, VecDeque},
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{Arc, Mutex, OnceLock},
    time::Duration,
};

const OUTPUT_LIMIT: usize = 256 * 1024;
const INPUT_LIMIT: usize = 16 * 1024;
const READ_LIMIT: usize = 32 * 1024;
const MAX_ACTIVE: usize = 4;

#[derive(Clone, Serialize)]
pub struct TerminalInfo {
    session_id: String,
    project_id: String,
    project_root: String,
    run_id: String,
    state: String,
    started_at: String,
    exit_code: Option<u32>,
    error: Option<String>,
    evidence_path: String,
}
#[derive(Serialize)]
pub struct TerminalOutput {
    #[serde(flatten)]
    info: TerminalInfo,
    start_offset: u64,
    next_offset: u64,
    total_offset: u64,
    bytes: Vec<u8>,
    truncated: bool,
}
#[derive(Default)]
struct Output {
    bytes: VecDeque<u8>,
    end: u64,
}
impl Output {
    fn push(&mut self, bytes: &[u8]) {
        self.end = self.end.saturating_add(bytes.len() as u64);
        self.bytes.extend(bytes);
        let excess = self.bytes.len().saturating_sub(OUTPUT_LIMIT);
        self.bytes.drain(..excess);
    }
    fn read(&self, after: u64) -> (u64, u64, Vec<u8>, bool) {
        let first = self.end.saturating_sub(self.bytes.len() as u64);
        let start = after.max(first).min(self.end);
        let bytes: Vec<u8> = self
            .bytes
            .iter()
            .skip((start - first) as usize)
            .take(READ_LIMIT)
            .copied()
            .collect();
        (start, start + bytes.len() as u64, bytes, after < first)
    }
}
struct Session {
    info: Mutex<TerminalInfo>,
    output: Mutex<Output>,
    writer: Mutex<Option<Box<dyn Write + Send>>>,
    master: Mutex<Option<Box<dyn MasterPty + Send>>>,
    child: Mutex<Box<dyn Child + Send + Sync>>,
    #[cfg(windows)]
    tree: Arc<crate::better_tstack::ProcessTree>,
}
static SESSIONS: OnceLock<Mutex<HashMap<String, Arc<Session>>>> = OnceLock::new();
fn sessions() -> &'static Mutex<HashMap<String, Arc<Session>>> {
    SESSIONS.get_or_init(|| Mutex::new(HashMap::new()))
}
fn session(id: &str) -> Result<Arc<Session>, String> {
    if id.len() > 100 {
        return Err("Invalid terminal identity".into());
    }
    sessions().lock().map_err(|_| "Terminal sessions are unavailable")?.get(id).cloned().ok_or_else(|| "This terminal has ended or belongs to an earlier app session. Review a new terminal to continue.".into())
}
fn root_matches(
    db: &crate::memory::db::Database,
    project_id: &str,
    root: &Path,
) -> Result<(), String> {
    let saved = crate::agent::runs::saved_project_root(db, Some(project_id))?
        .canonicalize()
        .map_err(|e| e.to_string())?;
    if saved != root {
        return Err(
            "The terminal's project folder changed. Stop this session and review a new terminal."
                .into(),
        );
    }
    Ok(())
}
fn owned(id: &str, project_id: &str, state: &crate::AppState) -> Result<Arc<Session>, String> {
    let terminal = session(id)?;
    let info = terminal
        .info
        .lock()
        .map_err(|_| "Terminal state unavailable")?
        .clone();
    if info.project_id != project_id {
        return Err("This terminal belongs to a different project.".into());
    }
    let db = state.agent.db.lock().map_err(|e| e.to_string())?;
    root_matches(&db, project_id, Path::new(&info.project_root))?;
    Ok(terminal)
}
fn size(cols: u16, rows: u16) -> Result<PtySize, String> {
    if !(20..=240).contains(&cols) || !(6..=100).contains(&rows) {
        return Err("Terminal dimensions must be 20–240 columns and 6–100 rows.".into());
    }
    Ok(PtySize {
        cols,
        rows,
        pixel_width: 0,
        pixel_height: 0,
    })
}
fn running(terminal: &Session) -> Result<(), String> {
    if terminal
        .info
        .lock()
        .map_err(|_| "Terminal state unavailable")?
        .state
        != "running"
    {
        return Err(
            "This terminal has stopped. Review a new session before typing commands.".into(),
        );
    }
    Ok(())
}
fn terminate_sync(terminal: &Session, state: &str, error: Option<String>) {
    if let Ok(mut info) = terminal.info.lock() {
        info.state = state.into();
        info.error = error;
    }
    #[cfg(windows)]
    let _ = terminal.tree.terminate();
    if let Ok(mut child) = terminal.child.lock() {
        let _ = child.kill();
    }
    if let Ok(mut writer) = terminal.writer.lock() {
        writer.take();
    }
    // Closing ConPTY must follow process termination, while the reader is draining.
    if let Ok(mut master) = terminal.master.lock() {
        master.take();
    }
}

#[cfg(windows)]
fn start(
    context: Arc<crate::agent::runs::RunContext>,
    cols: u16,
    rows: u16,
) -> Result<TerminalInfo, String> {
    context.check()?;
    let project_id = context
        .run
        .project_id
        .clone()
        .ok_or("Select a project before starting its terminal")?;
    let root = context
        .project_root
        .as_ref()
        .ok_or("Attach a folder before starting a terminal")?
        .canonicalize()
        .map_err(|e| e.to_string())?;
    {
        let db = context.db.lock().map_err(|e| e.to_string())?;
        root_matches(&db, &project_id, &root)?;
    }
    let mut registry = sessions()
        .lock()
        .map_err(|_| "Terminal sessions unavailable")?;
    let active = registry
        .values()
        .filter(|entry| {
            entry
                .info
                .lock()
                .map(|info| info.state == "running")
                .unwrap_or(true)
        })
        .count();
    if active >= MAX_ACTIVE {
        return Err("Stop a terminal before opening more than four live sessions.".into());
    }
    if registry.len() >= 16 {
        let retired = registry.iter().find_map(|(id, terminal)| {
            terminal
                .info
                .lock()
                .ok()
                .filter(|info| info.state != "running")
                .map(|_| id.clone())
        });
        if let Some(id) = retired {
            registry.remove(&id);
        }
    }
    let pair = portable_pty::native_pty_system()
        .openpty(size(cols, rows)?)
        .map_err(|e| format!("Windows ConPTY could not open: {e}"))?;
    let reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let writer = pair.master.take_writer().map_err(|e| e.to_string())?;
    let system = std::env::var_os("SystemRoot")
        .map(PathBuf::from)
        .filter(|path| path.is_absolute())
        .ok_or("Windows system folder unavailable")?;
    let shell = system
        .join("System32/WindowsPowerShell/v1.0/powershell.exe")
        .canonicalize()
        .map_err(|e| e.to_string())?;
    // .NET/PowerShell startup cannot resolve its configuration from a verbatim
    // executable path. Keep canonical identity but launch the verified ordinary path.
    let mut command = CommandBuilder::new(crate::better_tstack::command_path(&shell)?);
    command.args(["-NoLogo", "-NoProfile"]);
    command.cwd(crate::better_tstack::command_path(&root)?);
    let tree = Arc::new(crate::better_tstack::ProcessTree::new()?);
    let mut child = pair
        .slave
        .spawn_command(command)
        .map_err(|e| format!("Terminal shell failed to start: {e}"))?;
    if let Err(error) = tree.assign_pty(child.as_ref()) {
        let _ = child.kill();
        return Err(error);
    }
    drop(pair.slave);
    context.check()?;
    let id = uuid::Uuid::new_v4().to_string();
    let logs = std::env::temp_dir().join(format!("friday-terminal-{id}"));
    fs::create_dir(&logs).map_err(|e| e.to_string())?;
    let file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(logs.join("output.log"))
        .map_err(|e| e.to_string())?;
    let info = TerminalInfo {
        session_id: id.clone(),
        project_id,
        project_root: root.to_string_lossy().into_owned(),
        run_id: context.run.id.clone(),
        state: "running".into(),
        started_at: chrono::Utc::now().to_rfc3339(),
        exit_code: None,
        error: None,
        evidence_path: logs.to_string_lossy().into_owned(),
    };
    let terminal = Arc::new(Session {
        info: Mutex::new(info.clone()),
        output: Mutex::new(Output::default()),
        writer: Mutex::new(Some(writer)),
        master: Mutex::new(Some(pair.master)),
        child: Mutex::new(child),
        tree,
    });
    registry.insert(id, terminal.clone());
    drop(registry);
    let read_terminal = terminal.clone();
    let monitor_project_id = info.project_id.clone();
    std::thread::spawn(move || {
        let mut reader = reader;
        let mut file = file;
        let mut saved = 0usize;
        let mut bytes = [0u8; 8192];
        loop {
            match reader.read(&mut bytes) {
                Ok(0) => break,
                Ok(count) => {
                    if let Ok(mut output) = read_terminal.output.lock() {
                        output.push(&bytes[..count]);
                    }
                    let keep = count.min(OUTPUT_LIMIT.saturating_sub(saved));
                    if keep > 0 {
                        if let Err(error) = file.write_all(&bytes[..keep]) {
                            if let Ok(mut info) = read_terminal.info.lock() {
                                info.error = Some(format!(
                                    "The terminal transcript could not be saved: {error}"
                                ));
                            }
                            // Keep draining ConPTY even when evidence storage fails.
                            saved = OUTPUT_LIMIT;
                        } else {
                            saved += keep;
                        }
                    }
                }
                Err(_) => break,
            }
        }
    });
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_millis(100));
        let active = terminal
            .info
            .lock()
            .map(|info| info.state == "running")
            .unwrap_or(false);
        if !active {
            break;
        }
        let owner = context
            .db
            .lock()
            .map_err(|e| e.to_string())
            .and_then(|db| root_matches(&db, &monitor_project_id, &root));
        if context.check().is_err() || owner.is_err() {
            terminate_sync(
                &terminal,
                "stopped",
                Some("Terminal ownership was cancelled or its project folder changed.".into()),
            );
            break;
        }
        let outcome = terminal
            .child
            .lock()
            .map_err(|_| "Terminal child unavailable".to_string())
            .and_then(|mut child| child.try_wait().map_err(|e| e.to_string()));
        match outcome {
            Ok(Some(status)) => {
                if let Ok(mut state) = terminal.info.lock() {
                    state.exit_code = Some(status.exit_code());
                }
                terminate_sync(&terminal, "exited", None);
                break;
            }
            Err(error) => {
                terminate_sync(&terminal, "failed", Some(error));
                break;
            }
            Ok(None) => {}
        }
    });
    Ok(info)
}

pub async fn execute(args: &Value) -> Result<Value, String> {
    let context =
        crate::agent::runs::current().ok_or("Terminal start requires a reviewed user run")?;
    context.check()?;
    let cols = u16::try_from(args["cols"].as_u64().ok_or("Missing terminal columns")?)
        .map_err(|e| e.to_string())?;
    let rows = u16::try_from(args["rows"].as_u64().ok_or("Missing terminal rows")?)
        .map_err(|e| e.to_string())?;
    size(cols, rows)?;
    #[cfg(windows)]
    {
        let info = tokio::task::spawn_blocking(move || start(context, cols, rows))
            .await
            .map_err(|e| e.to_string())??;
        Ok(
            json!({"tool":"project.terminal","terminal":info,"interactive_authority":"Typed terminal input executes directly in this reviewed shell. Stop closes its process tree."}),
        )
    }
    #[cfg(not(windows))]
    Err("Interactive terminals require the Windows app.".into())
}

#[tauri::command]
pub fn workspace_terminal_list(
    project_id: String,
    state: tauri::State<'_, crate::AppState>,
) -> Result<Vec<TerminalInfo>, String> {
    let db = state.agent.db.lock().map_err(|e| e.to_string())?;
    let root = crate::agent::runs::saved_project_root(&db, Some(&project_id))?
        .canonicalize()
        .map_err(|e| e.to_string())?;
    let registry = sessions()
        .lock()
        .map_err(|_| "Terminal sessions unavailable")?;
    let mut list = Vec::new();
    for terminal in registry.values() {
        let info = terminal
            .info
            .lock()
            .map_err(|_| "Terminal state unavailable")?;
        if info.project_id == project_id && Path::new(&info.project_root) == root {
            list.push(info.clone());
        }
    }
    list.sort_by(|a, b| b.started_at.cmp(&a.started_at));
    Ok(list)
}
#[tauri::command]
pub fn workspace_terminal_read(
    session_id: String,
    project_id: String,
    after: u64,
    state: tauri::State<'_, crate::AppState>,
) -> Result<TerminalOutput, String> {
    let terminal = owned(&session_id, &project_id, &state)?;
    let info = terminal
        .info
        .lock()
        .map_err(|_| "Terminal state unavailable")?
        .clone();
    let output = terminal
        .output
        .lock()
        .map_err(|_| "Terminal output unavailable")?;
    let (start_offset, next_offset, bytes, truncated) = output.read(after);
    Ok(TerminalOutput {
        info,
        start_offset,
        next_offset,
        total_offset: output.end,
        bytes,
        truncated,
    })
}
#[tauri::command]
pub async fn workspace_terminal_input(
    session_id: String,
    project_id: String,
    input: String,
    state: tauri::State<'_, crate::AppState>,
) -> Result<(), String> {
    if input.is_empty() || input.len() > INPUT_LIMIT {
        return Err("Terminal input must contain 1–16384 UTF-8 bytes.".into());
    }
    let terminal = owned(&session_id, &project_id, &state)?;
    tokio::task::spawn_blocking(move || {
        running(&terminal)?;
        let mut writer = terminal
            .writer
            .lock()
            .map_err(|_| "Terminal input unavailable")?;
        writer
            .as_mut()
            .ok_or("Terminal input has closed")?
            .write_all(input.as_bytes())
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn workspace_terminal_resize(
    session_id: String,
    project_id: String,
    cols: u16,
    rows: u16,
    state: tauri::State<'_, crate::AppState>,
) -> Result<(), String> {
    let size = size(cols, rows)?;
    let terminal = owned(&session_id, &project_id, &state)?;
    tokio::task::spawn_blocking(move || {
        running(&terminal)?;
        terminal
            .master
            .lock()
            .map_err(|_| "Terminal dimensions unavailable")?
            .as_ref()
            .ok_or("Terminal has closed")?
            .resize(size)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}
async fn stop(terminal: Arc<Session>) -> Result<(), String> {
    if let Ok(mut info) = terminal.info.lock() {
        if info.state != "running" {
            return Ok(());
        }
        info.state = "stopping".into();
    }
    #[cfg(windows)]
    let result = terminal.tree.terminate_and_wait().await;
    #[cfg(not(windows))]
    let result = Ok(());
    let error = result.as_ref().err().cloned();
    tokio::task::spawn_blocking(move || {
        terminate_sync(
            &terminal,
            if error.is_some() { "failed" } else { "stopped" },
            error,
        )
    })
    .await
    .map_err(|e| e.to_string())?;
    result
}
#[tauri::command]
pub async fn workspace_terminal_stop(session_id: String, project_id: String) -> Result<(), String> {
    // Stopping remains possible after a project is removed or its root is changed.
    let terminal = session(&session_id)?;
    if terminal
        .info
        .lock()
        .map_err(|_| "Terminal state unavailable")?
        .project_id
        != project_id
    {
        return Err("This terminal belongs to a different project.".into());
    }
    stop(terminal).await
}
pub async fn stop_all() -> (usize, Vec<String>) {
    let all = match sessions().lock() {
        Ok(registry) => registry.values().cloned().collect::<Vec<_>>(),
        Err(_) => return (0, vec!["Terminal sessions unavailable".into()]),
    };
    let mut count = 0;
    let mut errors = Vec::new();
    for terminal in all {
        if running(&terminal).is_ok() {
            match stop(terminal).await {
                Ok(()) => count += 1,
                Err(error) => errors.push(error),
            }
        }
    }
    (count, errors)
}
pub fn stop_on_exit() {
    if let Ok(all) = sessions().lock() {
        for terminal in all.values() {
            terminate_sync(terminal, "stopped", None);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn terminal_output_is_bounded_and_reports_missing_prefix() {
        let mut output = Output::default();
        output.push(&vec![b'x'; OUTPUT_LIMIT + 3]);
        assert_eq!(output.bytes.len(), OUTPUT_LIMIT);
        let (first, next, bytes, truncated) = output.read(0);
        assert_eq!(first, 3);
        assert_eq!(next, 3 + READ_LIMIT as u64);
        assert_eq!(bytes.len(), READ_LIMIT);
        assert!(truncated);
        assert!(output.read(u64::MAX).2.is_empty());
    }
    #[test]
    fn terminal_dimensions_are_bounded() {
        assert!(size(80, 24).is_ok());
        assert!(size(0, 24).is_err());
        assert!(size(240, 101).is_err());
    }
    #[tokio::test]
    async fn terminal_start_without_reviewed_run_is_rejected() {
        assert!(execute(&json!({"cols":80,"rows":24})).await.is_err());
    }
    #[cfg(windows)]
    #[tokio::test]
    #[ignore = "Starts reviewed PowerShell/ConPTY sessions with safe scratch commands and a sleeping owned child"]
    async fn terminal_live_review_state_prompts_ownership_and_stop_all() {
        use crate::{
            agent::{runs::RequestContext, AgentCore},
            memory::db::Database,
            providers::glm::GlmConfig,
        };
        use std::os::windows::io::{AsRawHandle, FromRawHandle};
        use windows::Win32::{
            Foundation::{HANDLE, WAIT_OBJECT_0},
            System::Threading::{OpenProcess, WaitForSingleObject, PROCESS_SYNCHRONIZE},
        };
        let root = Path::new(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .unwrap()
            .join("scratch/workspace-terminal-2026-11-11")
            .join(uuid::Uuid::new_v4().to_string());
        fs::create_dir_all(&root).unwrap();
        let root = root.canonicalize().unwrap();
        let project_id = uuid::Uuid::new_v4().to_string();
        let agent = AgentCore::new(
            Arc::new(Mutex::new(
                Database::open(root.join("terminal.sqlite")).unwrap(),
            )),
            GlmConfig::default(),
        );
        agent.db.lock().unwrap().workspace_save("project", &json!({"id":project_id,"name":"Scratch terminal","rootPath":root.to_string_lossy()})).unwrap();
        let prepare = || RequestContext {
            project_id: Some(project_id.clone()),
            expected_project_root: Some(root.to_string_lossy().into_owned()),
            tool_call: Some(json!({"name":"project.terminal","args":{"cols":80,"rows":24}})),
            ..Default::default()
        };
        let staged = agent
            .execute_request("Open scratch interactive terminal", "command", prepare())
            .await
            .unwrap();
        let plan = staged.pending_plan.unwrap();
        assert_eq!(plan.tier, crate::tools::RiskTier::Red);
        assert!(!sessions().lock().unwrap().values().any(|terminal| terminal
            .info
            .lock()
            .unwrap()
            .project_id
            == project_id));
        fs::write(
            root.join("approval.json"),
            serde_json::to_vec_pretty(&plan).unwrap(),
        )
        .unwrap();
        let (_, result) = agent.confirm_plan_explicit(&plan.id, true).await.unwrap();
        let id = result[0].output["terminal"]["session_id"]
            .as_str()
            .unwrap()
            .to_string();
        let terminal = session(&id).unwrap();
        fs::write(
            root.join("result.json"),
            serde_json::to_vec_pretty(&result).unwrap(),
        )
        .unwrap();
        let write = |value: &str| {
            terminal
                .writer
                .lock()
                .unwrap()
                .as_mut()
                .unwrap()
                .write_all(value.as_bytes())
                .unwrap();
        };
        let cursor_queries = Arc::new(Mutex::new(0usize));
        let wait_text = |value: &'static str| {
            let terminal = terminal.clone();
            let cursor_queries = cursor_queries.clone();
            async move {
                tokio::time::timeout(Duration::from_secs(12), async {
                    loop {
                        let bytes: Vec<u8> = terminal
                            .output
                            .lock()
                            .unwrap()
                            .bytes
                            .iter()
                            .copied()
                            .collect();
                        let text = String::from_utf8_lossy(&bytes);
                        // The native fixture supplies the cursor-position response
                        // that xterm sends for ConPTY's standard ESC[6n request.
                        let queries = text.matches("\u{1b}[6n").count();
                        let mut answered = cursor_queries.lock().unwrap();
                        while *answered < queries {
                            terminal
                                .writer
                                .lock()
                                .unwrap()
                                .as_mut()
                                .unwrap()
                                .write_all(b"\x1b[1;1R")
                                .unwrap();
                            *answered += 1;
                        }
                        drop(answered);
                        if text.contains(value) {
                            break;
                        }
                        tokio::time::sleep(Duration::from_millis(50)).await;
                    }
                })
                .await
                .unwrap_or_else(|error| {
                    panic!("Waiting for {value}: {error}; see retained terminal output")
                });
            }
        };
        wait_text("PS ").await;
        write("$fridayFixture = 'persisted'; [Console]::WriteLine('mark' + 'er-one')\r");
        wait_text("marker-one").await;
        write("[Console]::WriteLine('value:' + $fridayFixture)\r");
        wait_text("value:persisted").await;
        write("$fridayReply = Read-Host 'Fixture input'\r");
        wait_text("Fixture input:").await;
        write("hello-fixture\r");
        write("[Console]::WriteLine('reply:' + $fridayReply)\r");
        wait_text("reply:hello-fixture").await;
        terminal
            .master
            .lock()
            .unwrap()
            .as_ref()
            .unwrap()
            .resize(size(100, 30).unwrap())
            .unwrap();
        assert_eq!(
            terminal
                .master
                .lock()
                .unwrap()
                .as_ref()
                .unwrap()
                .get_size()
                .unwrap()
                .cols,
            100
        );
        write("$fridayStart = [Diagnostics.ProcessStartInfo]::new('powershell.exe', '-NoProfile -Command Start-Sleep -Seconds 60'); $fridayStart.CreateNoWindow = $true; $fridayStart.UseShellExecute = $false; $fridayChild = [Diagnostics.Process]::Start($fridayStart); Set-Content -LiteralPath 'descendant.pid' -Value $fridayChild.Id\r");
        tokio::time::timeout(Duration::from_secs(12), async {
            while !root.join("descendant.pid").is_file() {
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
        })
        .await
        .unwrap();
        let pid = fs::read_to_string(root.join("descendant.pid"))
            .unwrap()
            .trim()
            .parse::<u32>()
            .unwrap();
        assert!(terminal.tree.contains(pid).unwrap());
        let raw = unsafe { OpenProcess(PROCESS_SYNCHRONIZE, false, pid) }.unwrap();
        let descendant = unsafe { std::os::windows::io::OwnedHandle::from_raw_handle(raw.0) };
        let (count, errors) = stop_all().await;
        assert!(count >= 1);
        assert!(errors.is_empty(), "{errors:?}");
        assert_eq!(terminal.info.lock().unwrap().state, "stopped");
        assert_eq!(
            unsafe { WaitForSingleObject(HANDLE(descendant.as_raw_handle()), 0) },
            WAIT_OBJECT_0
        );
        // A changed saved root invalidates the original session; it can still be stopped.
        let staged = agent
            .execute_request("Open second scratch terminal", "command", prepare())
            .await
            .unwrap();
        let (_, result) = agent
            .confirm_plan_explicit(&staged.pending_plan.unwrap().id, true)
            .await
            .unwrap();
        let id2 = result[0].output["terminal"]["session_id"]
            .as_str()
            .unwrap()
            .to_string();
        let second = session(&id2).unwrap();
        agent.db.lock().unwrap().workspace_save("project", &json!({"id":project_id,"name":"Changed scratch root","rootPath":root.parent().unwrap().to_string_lossy()})).unwrap();
        tokio::time::timeout(Duration::from_secs(5), async {
            while running(&second).is_ok() {
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
        })
        .await
        .unwrap();
        assert!(root_matches(&agent.db.lock().unwrap(), &project_id, &root).is_err());
        workspace_terminal_stop(id2, project_id).await.unwrap();
        fs::write(root.join("verified.json"), json!({"red_review":true,"persistent_variables":true,"interactive_prompt":true,"resize":true,"descendant_stopped":true,"changed_root_stopped":true}).to_string()).unwrap();
        println!("Terminal evidence: {}", root.display());
    }
}
