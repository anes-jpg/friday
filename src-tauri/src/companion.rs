//! Managed, opt-in phone gateway. Only the child process can reach the executor.
use crate::agent::{runs::RequestContext, AgentCore};
use crate::memory::runs::{RunEvent, RunStatus};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    process::Stdio,
    sync::{Arc, Mutex},
};
use tauri::{AppHandle, State};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    process::{Child, ChildStdin, Command},
    sync::{Mutex as AsyncMutex, Notify},
};

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[serde(default)]
pub struct CompanionStatus {
    pub running: bool,
    pub address: String,
    pub local_address: String,
    pub tailscale_address: Option<String>,
    pub tailscale_https_address: Option<String>,
    pub tailscale_message: String,
    pub pin: String,
    pub pin_expires_at: f64,
    pub devices: Vec<CompanionDevice>,
    pub error: Option<String>,
}
#[derive(Clone, Serialize, Deserialize)]
pub struct CompanionDevice {
    pub id: String,
    pub name: String,
}
#[derive(Clone)]
struct RemoteRun {
    device: String,
    request: String,
    key: String,
    thread: String,
    sequence: i64,
    finished: bool,
    cancel: Arc<Notify>,
}
type Input = Arc<AsyncMutex<ChildStdin>>;
struct Gateway {
    child: Child,
    input: Input,
    tasks: Vec<tokio::task::JoinHandle<()>>,
}
#[derive(Default)]
pub struct CompanionManager {
    pub(crate) setup: AsyncMutex<()>,
    gateway: AsyncMutex<Option<Gateway>>,
    status: Arc<Mutex<CompanionStatus>>,
    runs: Arc<Mutex<HashMap<String, RemoteRun>>>,
}

async fn send(input: &Input, value: Value) -> Result<(), String> {
    let mut bytes = serde_json::to_vec(&value).map_err(|e| e.to_string())?;
    bytes.push(b'\n');
    let mut writer = input.lock().await;
    writer.write_all(&bytes).await.map_err(|e| e.to_string())?;
    writer.flush().await.map_err(|e| e.to_string())
}
fn run_id(agent: &AgentCore, run: &RemoteRun) -> Result<Option<String>, String> {
    let db = agent.db.lock().map_err(|e| e.to_string())?;
    Ok(db
        .run_history(None, Some(&run.thread))
        .map_err(|e| e.to_string())?
        .into_iter()
        .find(|record| record.request_id.as_deref() == Some(&run.key))
        .map(|record| record.id))
}
async fn report_error(input: &Input, run: &RemoteRun, error: &str) {
    let _ = send(
        input,
        json!({"type":"error","device_id":run.device,"request_id":run.request,"error":error}),
    )
    .await;
}
fn cancel_device(
    agent: &AgentCore,
    runs: &Mutex<HashMap<String, RemoteRun>>,
    device: &str,
) -> Result<(), String> {
    let run = runs.lock().map_err(|e| e.to_string())?.remove(device);
    if let Some(run) = run {
        run.cancel.notify_one();
        if let Some(id) = run_id(agent, &run)? {
            // A completed run no longer has an active AgentCore context.
            let _ = agent.cancel_run(&id);
        }
    }
    Ok(())
}
async fn apply_control(
    agent: &AgentCore,
    run: &RemoteRun,
    message: &Value,
) -> Result<Option<Value>, String> {
    let id = run_id(agent, run)?.ok_or("Desktop run is not ready; try again shortly")?;
    match message["type"].as_str() {
        Some("cancel") => agent.cancel_run(&id).map(|_| None),
        Some("confirm") => {
            let plan = message["confirmation_id"]
                .as_str()
                .ok_or("Missing approval")?;
            let owner = agent
                .db
                .lock()
                .map_err(|e| e.to_string())?
                .approval_plan(plan)
                .map_err(|e| e.to_string())?
                .ok_or("Approval expired")?
                .0;
            if owner != id {
                return Err("Approval belongs to another request".into());
            }
            let confirmation = message["confirmation"]
                .as_str()
                .ok_or("Missing confirmation")?;
            if confirmation != "confirm" && confirmation != "go ahead" {
                return Err("Explicit confirmation required".into());
            }
            agent
                .confirm_plan_explicit(plan, confirmation == "confirm")
                .await
                .map(|_| None)
        }
        Some("undo") => {
            let receipt = message["receipt_id"]
                .as_str()
                .ok_or("Missing undo receipt")?;
            let summary = {
                let db = agent.db.lock().map_err(|e| e.to_string())?;
                let belongs: bool = db.conn.query_row("SELECT EXISTS(SELECT 1 FROM inverse_receipts WHERE id=?1 AND run_id=?2 AND status='valid')",rusqlite::params![receipt,id],|row|row.get(0)).map_err(|e|e.to_string())?;
                if !belongs {
                    return Err(
                        "Undo receipt belongs to another request or was already used".into(),
                    );
                }
                db.undo_receipt(Some(receipt))?
            };
            Ok(Some(
                json!({"type":"undo_result","device_id":run.device,"request_id":run.request,"payload":{"status":"completed","detail":{"say":"Undid that file change.","show":summary}}}),
            ))
        }
        _ => Err("Unsupported companion request".into()),
    }
}
async fn dispatch(
    agent: Arc<AgentCore>,
    input: Input,
    run: RemoteRun,
    message: Value,
) -> Result<(), String> {
    if let Some(result) = apply_control(&agent, &run, &message).await? {
        send(&input, result).await?;
    }
    Ok(())
}

impl CompanionManager {
    fn snapshot(&self) -> Result<CompanionStatus, String> {
        self.status
            .lock()
            .map(|s| s.clone())
            .map_err(|e| e.to_string())
    }
    async fn start(
        &self,
        app: AppHandle,
        agent: Arc<AgentCore>,
    ) -> Result<CompanionStatus, String> {
        let _setup = self.setup.lock().await;
        let mut gateway = self.gateway.lock().await;
        if gateway
            .as_mut()
            .is_some_and(|running| running.child.try_wait().ok().flatten().is_none())
        {
            return self.snapshot();
        }
        if let Some(old) = gateway.take() {
            for task in old.tasks {
                task.abort();
            }
        }
        if tokio::net::TcpStream::connect("127.0.0.1:18420")
            .await
            .is_ok()
        {
            return Err("Port 18420 is already in use. Stop the old gateway first.".into());
        }
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
        let script = crate::companion_setup::script(&app, "remote_gateway.py")?;
        let managed_python = crate::companion_setup::managed_python(&app)?;
        let local_python = root.join(".companion-venv/Scripts/python.exe");
        let python = if managed_python.is_file() {
            managed_python
        } else if cfg!(debug_assertions) && local_python.is_file() {
            local_python
        } else {
            crate::voice::discovery::python_runtime()?
        };
        let mut command = Command::new(python);
        command
            .arg("-u")
            .arg(script)
            .args(["--host", "0.0.0.0", "--desktop-bridge"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        #[cfg(windows)]
        command.creation_flags(0x08000000);
        let mut child = command
            .spawn()
            .map_err(|e| format!("Companion gateway could not start: {e}"))?;
        let input = Arc::new(AsyncMutex::new(
            child.stdin.take().ok_or("Gateway input is unavailable")?,
        ));
        let output = child.stdout.take().ok_or("Gateway output is unavailable")?;
        let diagnostics = Arc::new(Mutex::new(String::new()));
        let diagnostic_buffer = diagnostics.clone();
        let stderr = child
            .stderr
            .take()
            .ok_or("Gateway diagnostics are unavailable")?;
        let diagnostic_reader = tokio::spawn(async move {
            let mut lines = BufReader::new(stderr).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                if let Ok(mut details) = diagnostic_buffer.lock() {
                    let remaining = 4000_usize.saturating_sub(details.chars().count());
                    if remaining > 0 {
                        details.extend(line.chars().take(remaining));
                        details.push('\n');
                    }
                }
            }
        });
        *self.status.lock().map_err(|e| e.to_string())? = CompanionStatus::default();
        let (status, runs, reader_input, reader_agent) = (
            self.status.clone(),
            self.runs.clone(),
            input.clone(),
            agent.clone(),
        );
        let reader = tokio::spawn(async move {
            let mut lines = BufReader::new(output).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                let Ok(message) = serde_json::from_str::<Value>(&line) else {
                    continue;
                };
                if message["type"] == "status" {
                    if let Ok(mut state) = status.lock() {
                        let data = &message["payload"];
                        state.running = true;
                        state.address = data["address"].as_str().unwrap_or_default().into();
                        state.local_address = data["localAddress"]
                            .as_str()
                            .unwrap_or(&state.address)
                            .into();
                        state.tailscale_address =
                            data["tailscaleAddress"].as_str().map(str::to_owned);
                        state.tailscale_https_address =
                            data["tailscaleHttpsAddress"].as_str().map(str::to_owned);
                        state.tailscale_message =
                            data["tailscaleMessage"].as_str().unwrap_or_default().into();
                        state.pin = data["pin"].as_str().unwrap_or_default().into();
                        state.pin_expires_at = data["pinExpiresAt"].as_f64().unwrap_or_default();
                        state.devices =
                            serde_json::from_value(data["devices"].clone()).unwrap_or_default();
                    }
                    continue;
                }
                let Some(device) = message["device_id"]
                    .as_str()
                    .filter(|id| uuid::Uuid::parse_str(id).is_ok())
                    .map(str::to_owned)
                else {
                    continue;
                };
                if message["type"] == "revoke" {
                    let _ = cancel_device(&reader_agent, &runs, &device);
                    continue;
                }
                let Some(request) = message["request_id"]
                    .as_str()
                    .filter(|id| uuid::Uuid::parse_str(id).is_ok())
                    .map(str::to_owned)
                else {
                    continue;
                };
                if message["type"] == "query" {
                    let Some(query) = message["query"]
                        .as_str()
                        .filter(|q| !q.trim().is_empty() && q.chars().count() <= 4000)
                        .map(str::to_owned)
                    else {
                        continue;
                    };
                    let run = RemoteRun {
                        device: device.clone(),
                        request: request.clone(),
                        key: format!("companion:{device}:{request}"),
                        thread: format!("companion-{device}"),
                        sequence: 0,
                        finished: false,
                        cancel: Arc::new(Notify::new()),
                    };
                    if let Ok(mut all) = runs.lock() {
                        all.insert(device, run.clone());
                    }
                    let (agent, input, execution_runs) =
                        (reader_agent.clone(), reader_input.clone(), runs.clone());
                    tokio::spawn(async move {
                        let request = RequestContext {
                            request_id: Some(run.key.clone()),
                            thread_id: Some(run.thread.clone()),
                            ..Default::default()
                        };
                        let result = tokio::select! {biased;
                            _=run.cancel.notified()=>{if let Ok(Some(id))=run_id(&agent,&run) {let _=agent.cancel_run(&id);}Err("Companion request cancelled".into())},
                            result=agent.execute_request(&query,"command",request)=>result.map(|_|()),
                        };
                        if let Err(error) = result {
                            // Existing runs report their ordered terminal event through the monitor.
                            if run_id(&agent, &run).ok().flatten().is_none() {
                                if let Ok(mut all) = execution_runs.lock() {
                                    if let Some(saved) = all
                                        .get_mut(&run.device)
                                        .filter(|r| r.request == run.request)
                                    {
                                        saved.finished = true;
                                    }
                                }
                                let _=send(&input,json!({"type":"run_event","device_id":run.device,"request_id":run.request,"payload":{"status":"failed","detail":{"error":error}}})).await;
                            }
                        }
                    });
                } else {
                    let run = runs
                        .lock()
                        .ok()
                        .and_then(|all| all.get(&device).filter(|r| r.request == request).cloned());
                    if let Some(run) = run {
                        let (agent, input) = (reader_agent.clone(), reader_input.clone());
                        tokio::spawn(async move {
                            if let Err(error) =
                                dispatch(agent, input.clone(), run.clone(), message).await
                            {
                                report_error(&input, &run, &error).await;
                            }
                        });
                    }
                }
            }
            if let Ok(mut state) = status.lock() {
                state.running = false;
                state.pin.clear();
                state.error = Some("Companion gateway stopped".into());
            }
            if let Ok(all) = runs.lock() {
                for run in all.values() {
                    run.cancel.notify_one();
                    if let Ok(Some(id)) = run_id(&reader_agent, run) {
                        let _ = reader_agent.cancel_run(&id);
                    }
                }
            }
        });
        let (poll_runs, poll_agent, poll_input) = (self.runs.clone(), agent, input.clone());
        let monitor = tokio::spawn(async move {
            loop {
                if send(&poll_input, json!({"type":"heartbeat"}))
                    .await
                    .is_err()
                {
                    break;
                }
                let active = poll_runs
                    .lock()
                    .map(|all| {
                        all.values()
                            .filter(|r| !r.finished)
                            .cloned()
                            .collect::<Vec<_>>()
                    })
                    .unwrap_or_default();
                for run in active {
                    let events = (|| -> Result<Vec<RunEvent>, String> {
                        let Some(id) = run_id(&poll_agent, &run)? else {
                            return Ok(vec![]);
                        };
                        let db = poll_agent.db.lock().map_err(|e| e.to_string())?;
                        let mut events = db
                            .run_events(&id)
                            .map_err(|e| e.to_string())?
                            .into_iter()
                            .filter(|e| e.sequence > run.sequence)
                            .collect::<Vec<_>>();
                        for event in &mut events {
                            if event.status == RunStatus::Completed {
                                let receipt=db.conn.query_row("SELECT id FROM inverse_receipts WHERE run_id=?1 AND status='valid' ORDER BY rowid DESC LIMIT 1",rusqlite::params![id],|row|row.get::<_,String>(0));
                                if let Ok(receipt) = receipt {
                                    event.detail["undo_receipt"] = json!(receipt);
                                }
                            }
                        }
                        Ok(events)
                    })();
                    if let Ok(events) = events {
                        for event in events {
                            if send(&poll_input,json!({"type":"run_event","device_id":run.device,"request_id":run.request,"payload":event})).await.is_err() {return;}
                            if let Ok(mut all) = poll_runs.lock() {
                                if let Some(saved) = all
                                    .get_mut(&run.device)
                                    .filter(|r| r.request == run.request)
                                {
                                    saved.sequence = event.sequence;
                                    saved.finished = matches!(
                                        event.status,
                                        RunStatus::Completed
                                            | RunStatus::Failed
                                            | RunStatus::Cancelled
                                            | RunStatus::Interrupted
                                    );
                                }
                            }
                        }
                    }
                }
                tokio::time::sleep(std::time::Duration::from_millis(200)).await;
            }
        });
        *gateway = Some(Gateway {
            child,
            input,
            tasks: vec![reader, monitor, diagnostic_reader],
        });
        for _ in 0..150 {
            if gateway
                .as_mut()
                .is_some_and(|g| g.child.try_wait().ok().flatten().is_some())
            {
                break;
            }
            if self.snapshot()?.running
                && tokio::net::TcpStream::connect("127.0.0.1:18420")
                    .await
                    .is_ok()
            {
                return self.snapshot();
            }
            tokio::time::sleep(std::time::Duration::from_millis(100)).await;
        }
        if let Some(mut failed) = gateway.take() {
            for task in failed.tasks {
                task.abort();
            }
            let _ = failed.child.kill().await;
        }
        let details = diagnostics.lock().map_err(|e| e.to_string())?.clone();
        let reason = if details.contains("ModuleNotFoundError") {
            "Companion packages are missing. Use Repair setup, then enable the companion again."
        } else {
            "The companion could not start. Retry, or inspect the startup details below."
        };
        Err(format!("{reason}\n{details}"))
    }
    async fn stop(&self, agent: &AgentCore) -> Result<(), String> {
        if let Ok(mut runs) = self.runs.lock() {
            for run in runs.values() {
                run.cancel.notify_one();
                if let Ok(Some(id)) = run_id(agent, run) {
                    let _ = agent.cancel_run(&id);
                }
            }
            runs.clear();
        }
        if let Some(mut gateway) = self.gateway.lock().await.take() {
            for task in gateway.tasks {
                task.abort();
            }
            gateway.child.kill().await.map_err(|e| e.to_string())?;
        }
        *self.status.lock().map_err(|e| e.to_string())? = CompanionStatus::default();
        Ok(())
    }
}
#[tauri::command]
pub async fn start_companion(
    app: AppHandle,
    state: State<'_, crate::AppState>,
    manager: State<'_, CompanionManager>,
) -> Result<CompanionStatus, String> {
    manager.start(app, state.agent.clone()).await
}
#[tauri::command]
pub fn get_companion_status(
    manager: State<'_, CompanionManager>,
) -> Result<CompanionStatus, String> {
    manager.snapshot()
}
#[tauri::command]
pub async fn stop_companion(
    state: State<'_, crate::AppState>,
    manager: State<'_, CompanionManager>,
) -> Result<(), String> {
    manager.stop(&state.agent).await
}
#[tauri::command]
pub async fn update_companion(
    device_id: Option<String>,
    state: State<'_, crate::AppState>,
    manager: State<'_, CompanionManager>,
) -> Result<(), String> {
    let input = manager
        .gateway
        .lock()
        .await
        .as_ref()
        .map(|g| g.input.clone())
        .ok_or("Start the companion first")?;
    if let Some(device) = device_id {
        cancel_device(&state.agent, &manager.runs, &device)?;
        send(&input, json!({"type":"revoke","device_id":device})).await
    } else {
        send(&input, json!({"type":"rotate_pin"})).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{memory::db::Database, providers::glm::GlmConfig};
    fn remote() -> RemoteRun {
        let device = uuid::Uuid::now_v7().to_string();
        let request = uuid::Uuid::now_v7().to_string();
        RemoteRun {
            key: format!("companion:{device}:{request}"),
            thread: format!("companion-{device}"),
            device,
            request,
            sequence: 0,
            finished: false,
            cancel: Arc::new(Notify::new()),
        }
    }
    async fn preview(agent: &AgentCore, run: &RemoteRun, path: &std::path::Path) -> String {
        agent.execute_request("Edit a scratch file", "command", RequestContext {
            request_id: Some(run.key.clone()), thread_id: Some(run.thread.clone()),
            tool_call: Some(json!({"name":"fs.write", "args":{"path":path.to_string_lossy(), "content":"after"}})),
            ..Default::default()
        }).await.unwrap().pending_plan.unwrap().id
    }
    #[tokio::test]
    async fn companion_approval_undo_and_revocation_use_owned_native_runs() {
        let agent = AgentCore::new(
            Arc::new(Mutex::new(Database::open_in_memory().unwrap())),
            GlmConfig::default(),
        );
        let first = remote();
        let second = remote();
        let path =
            std::env::temp_dir().join(format!("friday-companion-{}.txt", uuid::Uuid::now_v7()));
        let other_path = std::env::temp_dir().join(format!(
            "friday-companion-revoked-{}.txt",
            uuid::Uuid::now_v7()
        ));
        std::fs::write(&path, "before").unwrap();
        let approval = preview(&agent, &first, &path).await;
        let other = preview(&agent, &second, &other_path).await;
        assert!(apply_control(
            &agent,
            &second,
            &json!({"type":"confirm","confirmation_id":approval,"confirmation":"confirm"})
        )
        .await
        .is_err());
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "before");
        apply_control(
            &agent,
            &first,
            &json!({"type":"confirm","confirmation_id":approval,"confirmation":"confirm"}),
        )
        .await
        .unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "after");
        let id = run_id(&agent, &first).unwrap().unwrap();
        let receipt = agent
            .db
            .lock()
            .unwrap()
            .valid_inverse(&id)
            .unwrap()
            .unwrap();
        assert!(apply_control(
            &agent,
            &second,
            &json!({"type":"undo","receipt_id":receipt})
        )
        .await
        .is_err());
        let result = apply_control(&agent, &first, &json!({"type":"undo","receipt_id":receipt}))
            .await
            .unwrap()
            .unwrap();
        assert_eq!(result["type"], "undo_result");
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "before");
        assert!(
            apply_control(&agent, &first, &json!({"type":"undo","receipt_id":receipt}))
                .await
                .is_err()
        );
        let other_id = run_id(&agent, &second).unwrap().unwrap();
        let runs = Mutex::new(HashMap::from([(second.device.clone(), second.clone())]));
        cancel_device(&agent, &runs, &second.device).unwrap();
        assert!(runs.lock().unwrap().is_empty());
        assert!(!other_path.exists());
        assert!(agent.confirm_plan_explicit(&other, true).await.is_err());
        assert_eq!(
            agent
                .db
                .lock()
                .unwrap()
                .run_events(&other_id)
                .unwrap()
                .last()
                .unwrap()
                .status,
            RunStatus::Cancelled
        );
    }
}
