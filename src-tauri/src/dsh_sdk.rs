//! FRIDAY-owned bridge to the DeepSeek Harness SDK profile.
//!
//! The bridge deliberately speaks the documented newline-delimited JSON-RPC
//! protocol instead of embedding a second agent loop. FRIDAY owns the process,
//! folder/session binding, approval decision, diagnostics and shutdown policy.

use crate::dsh_messages::{parse_dsh_message, IncomingDshMessage};
use crate::dsh_provider::{DshProviderBinding, DshProviderIdentity};
use crate::dsh_turns::{DshTurn, DshTurnTracker};
use crate::harness_schedule_types::{
    HarnessAttemptKey, HarnessCleanupState, HarnessRpcStage, HarnessRuntimeOwner,
    HarnessScheduleContext, HarnessSessionTarget, HarnessTurnOperation, HarnessTurnOrigin,
};
use crate::memory::db::Database;
use crate::memory::dsh_sessions::{DshSessionEvent, DshSessionRecord, DshSessionStatus};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet, VecDeque};
use std::path::Path;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tokio::io::{AsyncBufRead, AsyncBufReadExt, AsyncWrite, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, Command};
use tokio::sync::{oneshot, Mutex};
use tokio::time::{timeout, Duration};

const EVENT_LIMIT: usize = 512;
const DIAGNOSTIC_LIMIT: usize = 200;
const FRAME_LIMIT: usize = 1024 * 1024;
const PENDING_LIMIT: usize = 128;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DshStartParams {
    pub runtime_path: String,
    #[serde(default = "default_profile")]
    pub profile: String,
    #[serde(default)]
    pub dsh_home: Option<String>,
    pub cwd: String,
    pub provider: String,
    pub model: String,
    #[serde(default)]
    pub approval_requests: bool,
}

fn default_profile() -> String {
    "sdk".to_string()
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DshStatus {
    pub runtime_id: Option<String>,
    pub provider_id: Option<String>,
    pub model: Option<String>,
    pub running: bool,
    pub initialized: bool,
    pub profile: Option<String>,
    pub cwd: Option<String>,
    pub pending_requests: usize,
    pub diagnostics: Vec<String>,
    pub event_count: usize,
    pub provider_fingerprint: Option<String>,
    pub runtime_config: Option<crate::dsh_provider::DshRuntimeConfig>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DshEvent {
    pub runtime_id: String,
    pub sequence: u64,
    pub method: String,
    pub session_id: Option<String>,
    pub state: Option<String>,
    pub tool_name: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize, Eq, PartialEq, Hash)]
#[serde(tag = "kind", content = "value", rename_all = "lowercase")]
pub enum DshRpcId {
    String(String),
    Number(String),
}

impl DshRpcId {
    fn wire_value(&self) -> Result<Value, String> {
        match self {
            Self::String(value) => Ok(Value::String(value.clone())),
            Self::Number(value) => serde_json::from_str::<serde_json::Number>(value)
                .map(Value::Number)
                .map_err(|_| "Invalid numeric Harness RPC identity".into()),
        }
    }
}

fn incoming_rpc_id(message: &Value) -> Option<DshRpcId> {
    // FRIDAY IPC represents both variants as strings so JavaScript cannot
    // round large integers or change the representation of floating ids.
    match message.get("id")? {
        Value::String(value) => Some(DshRpcId::String(value.clone())),
        Value::Number(value) => Some(DshRpcId::Number(value.to_string())),
        _ => None,
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DshRequest {
    pub runtime_id: String,
    pub request_id: DshRpcId,
    pub method: String,
    pub params: Value,
}

#[derive(Clone, Debug, Serialize, Deserialize, Eq, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DshQuestionOption {
    pub label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize, Eq, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DshQuestionIntent {
    pub kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub approve: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reject: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub always: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize, Eq, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DshQuestionItem {
    pub id: String,
    pub question: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub header: Option<String>,
    #[serde(default)]
    pub options: Vec<DshQuestionOption>,
    #[serde(default)]
    pub multi_select: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub intent: Option<DshQuestionIntent>,
}

#[derive(Clone, Debug, Serialize, Deserialize, Eq, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DshUserQuestion {
    pub request_id: String,
    pub session_id: String,
    pub questions: Vec<DshQuestionItem>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DshPendingQuestion {
    pub runtime_id: String,
    pub rpc_id: DshRpcId,
    pub friday_session_id: String,
    pub project_id: Option<String>,
    #[serde(flatten)]
    pub question: DshUserQuestion,
}

#[derive(Clone, Debug, Serialize, Deserialize, Eq, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DshQuestionAnswer {
    pub id: String,
    #[serde(default)]
    pub selected: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub custom: Option<String>,
}

struct ProcessState {
    runtime_id: String,
    host_generation: String,
    turns: Arc<DshTurnTracker>,
    alive: AtomicBool,
    stopping: AtomicBool,
    initialized: AtomicBool,
    stdin: Arc<Mutex<ChildStdin>>,
    child: Arc<Mutex<Child>>,
    pending: Arc<Mutex<HashMap<u64, oneshot::Sender<Result<Value, String>>>>>,
    requests: Arc<Mutex<HashMap<DshRpcId, DshRequest>>>,
    questions: Arc<Mutex<HashMap<DshRpcId, DshUserQuestion>>>,
    events: Arc<Mutex<VecDeque<DshEvent>>>,
    diagnostics: Arc<Mutex<VecDeque<String>>>,
    next_id: Mutex<u64>,
    sequence: Mutex<u64>,
    profile: String,
    cwd: String,
    personal_cwd: String,
    provider_identity: DshProviderIdentity,
    host_actions: Option<Arc<crate::dsh_host_actions::DshHostActions>>,
    host_server: Option<crate::dsh_host_server::DshHostServer>,
}

#[derive(Clone)]
pub struct DshManager {
    state: Arc<Mutex<Option<Arc<ProcessState>>>>,
    turns: Arc<DshTurnTracker>,
    database: Arc<std::sync::Mutex<Database>>,
    host_actions: Option<Arc<crate::dsh_host_actions::DshHostActions>>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct HarnessScheduleStopResult {
    pub(crate) attempts: Vec<HarnessAttemptKey>,
    pub(crate) runtime_wide: bool,
    pub(crate) cleanup: HarnessCleanupState,
    pub(crate) code: Option<String>,
}

/// Native-only capture. Keeping the original process alive is not permission to
/// use it: every reservation/RPC rechecks both its liveness and admission epoch.
#[derive(Clone)]
pub(crate) struct HarnessScheduleRuntime {
    state: Arc<ProcessState>,
    context: HarnessScheduleContext,
    directory: String,
}

impl HarnessScheduleRuntime {
    pub(crate) fn owner(&self) -> HarnessRuntimeOwner {
        HarnessRuntimeOwner {
            runtime_id: self.state.runtime_id.clone(),
            host_generation: self.state.host_generation.clone(),
        }
    }
}

impl DshManager {
    pub fn new(database: Arc<std::sync::Mutex<Database>>) -> Self {
        Self {
            state: Arc::new(Mutex::new(None)),
            turns: Arc::new(DshTurnTracker::with_database(database.clone())),
            database,
            host_actions: None,
        }
    }

    pub fn with_host_actions(
        database: Arc<std::sync::Mutex<Database>>,
        actions: Arc<crate::dsh_host_actions::DshHostActions>,
    ) -> Self {
        Self {
            state: Arc::new(Mutex::new(None)),
            turns: Arc::new(DshTurnTracker::with_database(database.clone())),
            database,
            host_actions: Some(actions),
        }
    }

    pub(crate) fn host_actions(&self) -> Result<&crate::dsh_host_actions::DshHostActions, String> {
        self.host_actions
            .as_deref()
            .ok_or_else(|| "The reviewed Harness action connection is unavailable".into())
    }

    pub async fn start(
        &self,
        params: DshStartParams,
        binding: DshProviderBinding,
    ) -> Result<DshStatus, String> {
        self.start_admitted(params, binding, None).await
    }

    async fn start_admitted(
        &self,
        params: DshStartParams,
        mut binding: DshProviderBinding,
        admission: Option<(
            &crate::scheduler::harness::HarnessScheduleAdmission,
            &HarnessScheduleContext,
        )>,
    ) -> Result<DshStatus, String> {
        schedule_start_commit(admission, &self.database, || Ok(()))?;
        let dsh_home = required_dsh_home(params.dsh_home.as_deref())?;
        let runtime_home = runtime_directory_path(&dsh_home, "DeepSeek Harness home")?;
        if params.provider != binding.identity.provider
            || params.model != binding.identity.model
            || params.profile != crate::dsh_provider::UPSTREAM_PROFILE
        {
            return Err(
                "Harness startup must match the verified saved provider composition".into(),
            );
        }
        if params.runtime_path.trim().is_empty() {
            return Err("DeepSeek Harness runtime path is required".into());
        }
        if params.profile.trim().is_empty() {
            return Err("DeepSeek Harness profile is required".into());
        }
        let cwd = existing_directory(&params.cwd, "DeepSeek Harness working folder")?;
        let runtime_cwd = runtime_directory_path(&cwd, "DeepSeek Harness working folder")?;
        let personal = dsh_home.join("workspaces/personal");
        std::fs::create_dir_all(&personal)
            .map_err(|_| "FRIDAY could not create the personal Harness workspace")?;
        let personal =
            existing_directory(&personal.to_string_lossy(), "Personal Harness workspace")?;
        if !Path::new(&params.runtime_path).is_file() {
            return Err("DeepSeek Harness runtime executable is unavailable".into());
        }

        let mut guard = self.state.lock().await;
        if guard.is_some() {
            return Err("DeepSeek Harness is already running".into());
        }

        let runtime_id = uuid::Uuid::now_v7().to_string();
        let host_generation = uuid::Uuid::now_v7().to_string();
        // Bind the native app epoch before either host authority or a child is
        // published. Inherited Job Object containment covers every later spawn.
        {let db=self.database.lock().map_err(|_|"Native epoch storage is unavailable")?;crate::dsh_native_epoch::bind_runtime(&db.conn,&runtime_id,&host_generation)?;}
        let mut host_server = if let Some(actions) = &self.host_actions {
            let module = crate::dsh_host_server::install_plugin(&dsh_home)?;
            let parent = module
                .parent()
                .ok_or("Owned Harness module has no profile")?;
            let runtime_parent = runtime_directory_path(parent, "Owned Harness tool profile")?;
            let module_name = module
                .file_name()
                .ok_or("Owned Harness module has no name")?;
            let module_url = reqwest::Url::from_file_path(runtime_parent.join(module_name))
                .map_err(|_| "Cannot address the owned Harness tool module")?;
            binding.enable_host_tools(&dsh_home, module_url.as_str())?;
            Some(
                crate::dsh_host_server::DshHostServer::start(
                    actions.clone(),
                    runtime_id.clone(),
                    host_generation.clone(),
                )
                .await?,
            )
        } else {
            None
        };

        let mut command = Command::new(&params.runtime_path);
        command
            .args(["--profile", params.profile.as_str()])
            .current_dir(&runtime_cwd)
            .env("PYTHONIOENCODING", "utf-8")
            .env("DSH_HOME", &runtime_home)
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .kill_on_drop(true);
        #[cfg(windows)]
        command.creation_flags(0x08000000);
        binding.configure_command(&mut command);
        if let Some(server) = &host_server {
            server.configure_command(&mut command);
        }
        // Stop and publication of a new scheduled child share one native
        // admission fence. The listener above is retained and joined if Stop
        // wins while its asynchronous startup is pending.
        let launched = schedule_start_commit(admission, &self.database, || {
            let mut child = command
                .spawn()
                .map_err(|error| format!("Cannot start DeepSeek Harness: {error}"))?;
            let stdin = child
                .stdin
                .take()
                .ok_or("DeepSeek Harness stdin is unavailable")?;
            let stdout = child
                .stdout
                .take()
                .ok_or("DeepSeek Harness stdout is unavailable")?;
            let stderr = child
                .stderr
                .take()
                .ok_or("DeepSeek Harness stderr is unavailable")?;

            let state = Arc::new(ProcessState {
                runtime_id,
                host_generation,
                turns: self.turns.clone(),
                alive: AtomicBool::new(true),
                stopping: AtomicBool::new(false),
                initialized: AtomicBool::new(false),
                stdin: Arc::new(Mutex::new(stdin)),
                child: Arc::new(Mutex::new(child)),
                pending: Arc::new(Mutex::new(HashMap::new())),
                requests: Arc::new(Mutex::new(HashMap::new())),
                questions: Arc::new(Mutex::new(HashMap::new())),
                events: Arc::new(Mutex::new(VecDeque::new())),
                diagnostics: Arc::new(Mutex::new(VecDeque::new())),
                next_id: Mutex::new(1),
                sequence: Mutex::new(0),
                profile: params.profile.clone(),
                cwd: cwd.to_string_lossy().into_owned(),
                personal_cwd: personal.to_string_lossy().into_owned(),
                provider_identity: binding.identity.clone(),
                host_actions: self.host_actions.clone(),
                host_server: host_server.take(),
            });
            spawn_stdout_reader(stdout, state.clone(), self.database.clone());
            spawn_stderr_reader(stderr, state.clone());
            *guard = Some(state.clone());
            Ok(state)
        });
        drop(guard);
        let state = match launched {
            Ok(state) => state,
            Err(error) => {
                if let Some(server) = host_server {
                    server.shutdown().await;
                }
                return Err(error);
            }
        };

        let init_params = json!({
            "cwd": runtime_cwd.to_string_lossy(),
            "provider": params.provider,
            "model": params.model,
            // This exposes escalation requests, not review of ordinary writes.
            // Temporary safety comes from the versioned read-only composition
            // and disabled alternate executors. FRIDAY rejects escalation until
            // its reviewed action/recovery adapter is available.
            "approvalRequests": true,
            "capabilities": { "userQuestions": true },
        });
        if let Err(error) = self.request_on(&state, "initialize", init_params).await {
            let _ = self
                .stop_runtime(Some(&state.runtime_id), Some(&state.host_generation))
                .await;
            return Err(error);
        }
        let activation = {
            // Serialize authority activation with explicit stop/replacement.
            // EOF cleanup is independent, so liveness is checked again after
            // activation and after publishing initialized below.
            let guard = self.state.lock().await;
            if !guard
                .as_ref()
                .is_some_and(|current| Arc::ptr_eq(current, &state))
                || !state.alive.load(Ordering::Acquire)
                || state.stopping.load(Ordering::Acquire)
            {
                Err("DeepSeek Harness stopped during initialization".to_string())
            } else {
                schedule_start_commit(admission, &self.database, || {
                    activate_process(&state, &personal)
                })
            }
        };
        if let Err(error) = activation {
            let _ = self
                .stop_runtime(Some(&state.runtime_id), Some(&state.host_generation))
                .await;
            return Err(error);
        }
        Ok(self.status().await)
    }

    pub async fn stop(&self) -> Result<(), String> {
        self.stop_runtime(None, None).await
    }

    /// A delayed interaction may stop only the generation it captured. Global
    /// Stop deliberately uses stop() instead and applies to the current owner.
    pub async fn stop_owned(&self, runtime_id: &str) -> Result<(), String> {
        if runtime_id.is_empty() {
            return Err("A captured Harness runtime identity is required".into());
        }
        self.stop_runtime(Some(runtime_id), None).await
    }

    /// Stop only the generation durably attached to this exact occurrence. A
    /// runtime-wide Stop is necessary because the SDK cannot selectively prove
    /// that all native work for a single queued turn has joined.
    pub(crate) async fn stop_schedule(
        &self,
        key: &HarnessAttemptKey,
    ) -> Result<HarnessScheduleStopResult, String> {
        let (request, attempts, discovery_error) = {
            let guard = self.state.lock().await;
            let request = self
                .turns
                .request_schedule_stop(key, chrono::Utc::now().timestamp_millis())?;
            let mut attempts = request.attempts.clone();
            let mut discovery_error = None;
            if request.runtime_wide {
                let lease = request
                    .lease
                    .as_ref()
                    .ok_or("The scheduled Stop has no captured runtime")?;
                let current = guard
                    .as_ref()
                    .ok_or("Stop is recorded, but its saved runtime requires recovery")?;
                if current.runtime_id != lease.key.owner.runtime_id
                    || current.host_generation != lease.key.owner.host_generation
                {
                    return Err("Stop is recorded for an older runtime. The current runtime was not stopped".into());
                }
                // Close request admission before releasing the process-owner
                // lock. A replacement runtime cannot be selected by the wait.
                current.stopping.store(true, Ordering::Release);
                current.initialized.store(false, Ordering::Release);
                match self.database.lock() {
                    Ok(db) => match db.active_harness_session_leases(&lease.key.owner) {
                        Ok(leases) => {
                            for other in leases {
                                for attempt in other.attempts {
                                    if !attempts.contains(&attempt) {
                                        attempts.push(attempt);
                                    }
                                }
                            }
                        }
                        Err(error) => discovery_error = Some(error.to_string()),
                    },
                    Err(_) => {
                        discovery_error =
                            Some("Cannot inspect all scheduled work affected by Stop".into())
                    }
                }
            }
            (request, attempts, discovery_error)
        };
        if request.runtime_wide {
            let lease = request
                .lease
                .as_ref()
                .ok_or("The scheduled Stop lost its captured runtime")?;
            // Discovery failure must not skip termination of the owned process.
            self.stop_runtime(
                Some(&lease.key.owner.runtime_id),
                Some(&lease.key.owner.host_generation),
            )
            .await?;
        }
        if let Some(error) = discovery_error {
            return Err(format!("The captured runtime stopped, but its complete affected scope could not be read: {error}"));
        }
        let db = self
            .database
            .lock()
            .map_err(|_| "Harness schedule storage is unavailable")?;
        for attempt in &attempts {
            let retained = db
                .get_harness_schedule_attempt(attempt)
                .map_err(|error| error.to_string())?;
            if retained.cleanup != HarnessCleanupState::Joined {
                return Err("Stop is recorded, but cleanup is not confirmed. Inspect the occurrence history before continuing".into());
            }
        }
        Ok(HarnessScheduleStopResult {
            attempts,
            runtime_wide: request.runtime_wide,
            cleanup: HarnessCleanupState::Joined,
            code: None,
        })
    }

    async fn stop_runtime(
        &self,
        expected_runtime_id: Option<&str>,
        expected_host_generation: Option<&str>,
    ) -> Result<(), String> {
        // Keep ownership until the old process is terminal. Taking the state
        // before awaiting shutdown allowed a second runtime to start while
        // the first was still producing events and acting on its sessions.
        let mut guard = self.state.lock().await;
        let Some(state) = guard.as_ref().cloned() else {
            return Ok(());
        };
        if expected_runtime_id.is_some_and(|expected| expected != state.runtime_id)
            || expected_host_generation.is_some_and(|expected| expected != state.host_generation)
        {
            return Err("The Harness runtime changed before cleanup".into());
        }
        state.stopping.store(true, Ordering::Release);
        state.initialized.store(false, Ordering::Release);
        let mut errors = Vec::new();
        if let Err(error) = state.turns.begin_runtime_stop(&state.runtime_id) {
            errors.push(error);
        }
        if let Some(actions) = &state.host_actions {
            if let Err(error) = actions.deactivate(&state.runtime_id) {
                errors.push(error);
            }
        }
        if let Some(server) = &state.host_server {
            if let Err(error) = server.wait_jobs_settled(Duration::from_secs(30)).await {
                errors.push(format!("Native background work is still stopping: {error}"));
                // Keep this generation and its cleanup bridge available. A
                // deadline cannot release ownership of an unjoined process.
                return Err(errors.join("; "));
            }
        }
        let _ = self.request_on(&state, "shutdown", Value::Null).await;
        let cleanup_complete = match finish_process(&state, "DeepSeek Harness stopped").await {
            Ok(()) => true,
            Err(error) => {
                errors.push(error);
                false
            }
        };
        let mut child = state.child.lock().await;
        let terminal = match child.try_wait() {
            Ok(Some(_)) => true,
            wait_result => {
                if let Err(error) = wait_result {
                    errors.push(format!(
                        "Cannot inspect DeepSeek Harness termination: {error}"
                    ));
                }
                if let Err(error) = child.start_kill() {
                    errors.push(format!("Cannot stop DeepSeek Harness: {error}"));
                }
                match timeout(Duration::from_secs(5), child.wait()).await {
                    Ok(Ok(_)) => true,
                    Ok(Err(error)) => {
                        errors.push(format!(
                            "Cannot wait for DeepSeek Harness termination: {error}"
                        ));
                        false
                    }
                    Err(_) => {
                        errors.push("DeepSeek Harness termination timed out".into());
                        false
                    }
                }
            }
        };
        // Retain a nonterminal child so a subsequent stop can retry and no new
        // generation can run alongside it. Cleanup errors never skip the kill.
        if terminal && cleanup_complete {
            match release_joined_turns(&state) {
                Ok(()) => *guard = None,
                Err(error) => errors.push(error),
            }
        }
        if errors.is_empty() {
            Ok(())
        } else {
            Err(errors.join("; "))
        }
    }

    pub async fn request(&self, method: &str, params: Value) -> Result<Value, String> {
        let state = self
            .state
            .lock()
            .await
            .clone()
            .ok_or("DeepSeek Harness is not running")?;
        self.request_on(&state, method, params).await
    }

    async fn request_on(
        &self,
        state: &Arc<ProcessState>,
        method: &str,
        params: Value,
    ) -> Result<Value, String> {
        self.request_owned_on(state, method, params, None).await
    }

    async fn request_owned_on(
        &self,
        state: &Arc<ProcessState>,
        method: &str,
        params: Value,
        ownership: Option<(&str, HarnessRpcStage)>,
    ) -> Result<Value, String> {
        self.request_admitted_on(state, method, params, ownership, None)
            .await
    }

    async fn request_admitted_on(
        &self,
        state: &Arc<ProcessState>,
        method: &str,
        params: Value,
        ownership: Option<(&str, HarnessRpcStage)>,
        admission: Option<&crate::scheduler::harness::HarnessScheduleAdmission>,
    ) -> Result<Value, String> {
        self.request_admitted_scoped_on(state, method, params, ownership, admission, None)
            .await
    }

    async fn request_admitted_scoped_on(
        &self,
        state: &Arc<ProcessState>,
        method: &str,
        params: Value,
        ownership: Option<(&str, HarnessRpcStage)>,
        admission: Option<&crate::scheduler::harness::HarnessScheduleAdmission>,
        target: Option<&HarnessSessionTarget>,
    ) -> Result<Value, String> {
        if !state.alive.load(Ordering::Acquire) {
            return Err("DeepSeek Harness is no longer running".into());
        }
        if state.stopping.load(Ordering::Acquire) && method != "shutdown" {
            return Err("DeepSeek Harness is stopping; wait before sending more work".into());
        }
        let id = {
            let mut next = state.next_id.lock().await;
            let current = *next;
            *next = next.saturating_add(1);
            current
        };
        let (sender, receiver) = oneshot::channel();
        {
            let mut pending = state.pending.lock().await;
            if pending.len() >= PENDING_LIMIT {
                return Err("Too many Harness requests are already waiting".into());
            }
            pending.insert(id, sender);
        }
        let frame = json!({"jsonrpc":"2.0","id":id,"method":method,"params":params});
        if let Some((turn_id, stage)) = ownership {
            let before = || {
                if state.stopping.load(Ordering::Acquire) || !state.alive.load(Ordering::Acquire) {
                    return Err("The captured Harness runtime is stopping".into());
                }
                if let Some(target) = target {
                    validate_schedule_runtime(state, &target.context)?;
                    let db = self
                        .database
                        .lock()
                        .map_err(|_| "Harness schedule storage is unavailable")?;
                    crate::harness_schedule_service::validate_harness_dispatch_target(&db, target)?;
                }
                self.turns
                    .before_owned_rpc(&state.runtime_id, turn_id, stage, id)
            };
            let marked = match admission {
                Some(ticket) => ticket.commit(before),
                None => before(),
            };
            if let Err(error) = marked {
                state.pending.lock().await.remove(&id);
                return Err(error);
            }
        }
        let write_result = match admission {
            Some(ticket) => {
                write_admitted_frame(state, &frame, ticket, &self.database, target).await
            }
            None => write_frame(state, &frame).await,
        };
        if let Err(error) = write_result {
            state.pending.lock().await.remove(&id);
            return Err(error);
        }
        let seconds = match method {
            "shutdown" => 2,
            "initialize" => 20,
            "session/wait" => 60,
            _ => 30,
        };
        let result = match timeout(Duration::from_secs(seconds), receiver).await {
            Ok(result) => {
                result.map_err(|_| "DeepSeek Harness closed before answering".to_string())?
            }
            Err(_) => {
                state.pending.lock().await.remove(&id);
                Err(if method == "session/wait" {
                    "Stopped waiting after 60 seconds. Harness work may still be running; refresh its status or wait again."
                } else { "DeepSeek Harness did not answer in time. The request may still be running; check its status before retrying." }.into())
            }
        };
        if let (Some((turn_id, stage)), Ok(receipt)) = (ownership, &result) {
            let message_id = if matches!(stage, HarnessRpcStage::Prompt | HarnessRpcStage::Query) {
                receipt.get("messageId").and_then(Value::as_str)
            } else {
                None
            };
            let sdk_session_id = frame
                .get("params")
                .and_then(|params| params.get("sessionId"))
                .and_then(Value::as_str)
                .ok_or("The owned Harness request has no session identity")?;
            self.turns.acknowledge_owned_rpc(
                &state.runtime_id,
                turn_id,
                stage,
                id,
                message_id,
                sdk_session_id,
            )?;
        }
        result
    }

    async fn captured_state(&self, runtime_id: &str) -> Result<Arc<ProcessState>, String> {
        let state = self
            .state
            .lock()
            .await
            .clone()
            .ok_or("DeepSeek Harness is not running")?;
        if state.runtime_id != runtime_id
            || !state.alive.load(Ordering::Acquire)
            || !state.initialized.load(Ordering::Acquire)
            || state.stopping.load(Ordering::Acquire)
        {
            return Err(
                "The Harness runtime changed; refresh this session before continuing".into(),
            );
        }
        Ok(state)
    }

    async fn owned_provider(
        &self,
        runtime_id: &str,
    ) -> Result<(DshProviderIdentity, String), String> {
        let state = self.captured_state(runtime_id).await?;
        Ok((state.provider_identity.clone(), state.personal_cwd.clone()))
    }

    async fn set_session_working_directory(
        &self,
        state: &Arc<ProcessState>,
        sdk_session_id: &str,
        directory: &str,
        turn_id: &str,
    ) -> Result<Value, String> {
        if sdk_session_id.trim().is_empty() {
            return Err("Session id is required".into());
        }
        self.request_owned_on(
            state,
            "session/working-directory/set",
            working_directory_params(sdk_session_id, directory)?,
            Some((turn_id, HarnessRpcStage::WorkingDirectory)),
        )
        .await
    }

    pub async fn prompt_in_directory(
        &self,
        runtime_id: &str,
        sdk_session_id: String,
        directory: &str,
        text: String,
    ) -> Result<Value, String> {
        self.submit_prompt_in_directory(
            runtime_id,
            sdk_session_id,
            directory,
            text,
            "session/prompt",
            HarnessTurnOrigin::Interactive,
            &[],
        )
        .await
    }

    /// Background work may start only a verified, already installed runtime
    /// when that saved schedule explicitly permits it. Existing runtimes are
    /// captured exactly; this path never switches or replaces them.
    pub(crate) async fn prepare_schedule_runtime(
        &self,
        app: &tauri::AppHandle,
        context: &HarnessScheduleContext,
        start_when_idle: bool,
        admission: &crate::scheduler::harness::HarnessScheduleAdmission,
    ) -> Result<HarnessScheduleRuntime, String> {
        use tauri::Manager;

        admission.check()?;
        let connected = self.state.lock().await.is_some();
        if connected {
            return self.capture_schedule_runtime(context, admission).await;
        }
        if !start_when_idle {
            return Err("The saved Harness runtime is not connected; automatic startup is disabled for this schedule".into());
        }
        let runtime = app
            .try_state::<crate::dsh_runtime::DshRuntimeManager>()
            .ok_or("The managed Harness runtime is unavailable")?;
        let paths = runtime.verified_paths(app).await?;
        let (binding, directory) =
            schedule_start_commit(Some((admission, context)), &self.database, || {
                let app_state = app.try_state::<crate::AppState>().ok_or("Provider settings are unavailable")?;
                let _provider_snapshot = app_state.agent.router.lock().map_err(|_| "Provider settings are unavailable")?;
                let profile = {
                    let db = self
                        .database
                        .lock()
                        .map_err(|_| "Harness schedule storage is unavailable")?;
                    let raw = db
                        .get_setting("desktop_settings_v2")
                        .map_err(|_| "Current provider settings could not be read")?
                        .ok_or(
                            "Save a provider in FRIDAY Settings before starting scheduled work",
                        )?;
                    let settings: crate::settings::DesktopSettings = serde_json::from_str(&raw)
                        .map_err(|_| "Current provider settings could not be read")?;
                    settings
                        .profiles
                        .into_iter()
                        .find(|profile| profile.id == context.provider)
                        .ok_or("The schedule's saved provider was removed")?
                };
                let binding = DshProviderBinding::prepare_with_config(&profile, &paths.home, context.runtime_config.as_ref())?;
                let directory = match (&context.project_id, &context.root) {
                    (Some(_), Some(root)) => {
                        existing_directory(root, "Saved Harness project folder")?
                    }
                    (None, None) => {
                        let personal = paths.home.join("workspaces/personal");
                        std::fs::create_dir_all(&personal).map_err(|_| {
                            "FRIDAY could not create the personal Harness workspace"
                        })?;
                        existing_directory(
                            &personal.to_string_lossy(),
                            "Personal Harness workspace",
                        )?
                    }
                    _ => return Err("The saved Harness project binding is incomplete".into()),
                };
                Ok((binding, directory))
            })?;
        let params = DshStartParams {
            runtime_path: paths.executable.to_string_lossy().into_owned(),
            profile: crate::dsh_provider::UPSTREAM_PROFILE.into(),
            dsh_home: Some(paths.home.to_string_lossy().into_owned()),
            cwd: directory.to_string_lossy().into_owned(),
            provider: binding.identity.provider.clone(),
            model: binding.identity.model.clone(),
            approval_requests: true,
        };
        match self
            .start_admitted(params, binding, Some((admission, context)))
            .await
        {
            Ok(_) => self.capture_schedule_runtime(context, admission).await,
            Err(error) => {
                // A simultaneous explicit start may win the same empty slot.
                // Capturing still requires the exact saved provider and model.
                match self.capture_schedule_runtime(context, admission).await {
                    Ok(captured) => Ok(captured),
                    Err(_) => Err(error),
                }
            }
        }
    }

    pub(crate) async fn capture_schedule_runtime(
        &self,
        context: &HarnessScheduleContext,
        admission: &crate::scheduler::harness::HarnessScheduleAdmission,
    ) -> Result<HarnessScheduleRuntime, String> {
        admission.check()?;
        let state = self
            .state
            .lock()
            .await
            .clone()
            .ok_or("The saved Harness runtime is not connected")?;
        admission.commit(|| {
            validate_schedule_runtime(&state, context)?;
            let db = self
                .database
                .lock()
                .map_err(|_| "Harness schedule storage is unavailable")?;
            crate::harness_schedule_service::validate_harness_dispatch_context(&db, context)?;
            let directory = match (&context.project_id, &context.root) {
                (Some(_), Some(root)) => existing_directory(root, "Saved Harness project folder")?,
                (None, None) => {
                    existing_directory(&state.personal_cwd, "Personal Harness workspace")?
                }
                _ => return Err("The saved Harness project binding is incomplete".into()),
            };
            Ok(HarnessScheduleRuntime {
                state: state.clone(),
                context: context.clone(),
                directory: directory.to_string_lossy().into_owned(),
            })
        })
    }

    pub(crate) fn schedule_target_idle(
        &self,
        captured: &HarnessScheduleRuntime,
        target: Option<&HarnessSessionTarget>,
    ) -> Result<bool, String> {
        validate_schedule_runtime(&captured.state, &captured.context)?;
        let Some(target) = target else {
            return Ok(true);
        };
        if target.context != captured.context {
            return Err("The scheduled conversation belongs to a different runtime context".into());
        }
        {
            let db = self
                .database
                .lock()
                .map_err(|_| "Harness schedule storage is unavailable")?;
            crate::harness_schedule_service::validate_harness_dispatch_target(&db, target)?;
        }
        self.turns.schedule_session_idle(&captured.owner(), target)
    }

    /// Full immutable scope, framing receipt and durable turn reservation share
    /// the same synchronous epoch fence as Stop. No runtime or folder comes from
    /// the renderer; a leased/effective failure is never silently replayed.
    pub(crate) async fn dispatch_schedule(
        &self,
        captured: &HarnessScheduleRuntime,
        attempts: &[HarnessAttemptKey],
        admission: &crate::scheduler::harness::HarnessScheduleAdmission,
    ) -> Result<(), String> {
        let state = &captured.state;
        let (prepared, turn_id, directory) = admission.commit(|| {
            validate_schedule_runtime(state, &captured.context)?;
            let prepared = {
                let first = attempts.first().ok_or("A scheduled delivery requires an exact occurrence")?;
                let db = self.database.lock().map_err(|_| "Harness schedule storage is unavailable")?;
                let group = db.get_harness_dispatch_group(first).map_err(|error| error.to_string())?;
                let prepared = crate::harness_schedule_dispatch::prepare(&group)?;
                if prepared.keys.len() != attempts.len()
                    || prepared.keys.iter().any(|key| attempts.iter().filter(|candidate| *candidate == key).count() != 1)
                    || prepared.target.context != captured.context
                {
                    return Err("A scheduled delivery requires its complete original runtime context and membership".into());
                }
                crate::harness_schedule_service::validate_harness_dispatch_target(&db, &prepared.target)?;
                db.bind_harness_dispatch_frame(&prepared.keys,
                    crate::harness_schedule_dispatch::DISPATCH_FRAME_POLICY, &prepared.sha256)
                    .map_err(|error| error.to_string())?;
                prepared
            };
            self.validate_turn_context(state, &prepared.target.sdk_session_id, &captured.directory)?;
            let directory = working_directory_params(&prepared.target.sdk_session_id, &captured.directory)?;
            let turn_id = self.turns.reserve_owned(&state.runtime_id,
                &prepared.target.sdk_session_id, HarnessTurnOperation::Prompt,
                HarnessTurnOrigin::Schedule, &prepared.keys)?;
            Ok((prepared, turn_id, directory))
        })?;
        let sdk_id = &prepared.target.sdk_session_id;
        if let Err(error) = self
            .request_admitted_scoped_on(
                state,
                "session/working-directory/set",
                directory,
                Some((&turn_id, HarnessRpcStage::WorkingDirectory)),
                Some(admission),
                Some(&prepared.target),
            )
            .await
        {
            self.turns
                .fail_owned_before_submit(&state.runtime_id, sdk_id, &turn_id)?;
            return Err(error);
        }
        // Directory restoration can await. Recheck native settings, session and
        // root before permitting the prompt marker after that boundary.
        let revalidated = admission.commit(|| {
            validate_schedule_runtime(state, &captured.context)?;
            self.validate_turn_context(state, sdk_id, &captured.directory)?;
            let db = self
                .database
                .lock()
                .map_err(|_| "Harness schedule storage is unavailable")?;
            crate::harness_schedule_service::validate_harness_dispatch_target(&db, &prepared.target)
        });
        if let Err(error) = revalidated {
            self.turns
                .fail_owned_before_submit(&state.runtime_id, sdk_id, &turn_id)?;
            return Err(error);
        }
        match self
            .request_admitted_scoped_on(
                state,
                "session/prompt",
                json!({"sessionId":sdk_id,"contentBlocks":[{"type":"text","text":prepared.text}]}),
                Some((&turn_id, HarnessRpcStage::Prompt)),
                Some(admission),
                Some(&prepared.target),
            )
            .await
        {
            Ok(_) => Ok(()),
            Err(error) => {
                self.turns
                    .mark_owned_uncertain(&state.runtime_id, sdk_id, &turn_id)?;
                Err(error)
            }
        }
    }

    async fn submit_prompt_in_directory(
        &self,
        runtime_id: &str,
        sdk_session_id: String,
        directory: &str,
        text: String,
        method: &'static str,
        origin: HarnessTurnOrigin,
        attempts: &[HarnessAttemptKey],
    ) -> Result<Value, String> {
        if sdk_session_id.trim().is_empty() || text.trim().is_empty() {
            return Err("Session and prompt are required".into());
        }
        let state = self.captured_state(runtime_id).await?;
        // The reservation is native and shared by every caller, including
        // voice and a closed workspace. No runtime lock spans either RPC.
        working_directory_params(&sdk_session_id, directory)?;
        self.validate_turn_context(&state, &sdk_session_id, directory)?;
        let operation = if method == "session/query" {
            HarnessTurnOperation::Query
        } else {
            HarnessTurnOperation::Prompt
        };
        let turn_id =
            self.turns
                .reserve_owned(runtime_id, &sdk_session_id, operation, origin, attempts)?;
        if let Err(error) = self
            .set_session_working_directory(&state, &sdk_session_id, directory, &turn_id)
            .await
        {
            self.turns
                .fail_owned_before_submit(runtime_id, &sdk_session_id, &turn_id)?;
            return Err(error);
        }
        let result = self.request_owned_on(
            &state,
            method,
            json!({"sessionId": sdk_session_id, "contentBlocks": [{"type":"text","text":text}]}),
            Some((&turn_id, if method == "session/query" { HarnessRpcStage::Query } else { HarnessRpcStage::Prompt })),
        )
        .await;
        let mut receipt = match result {
            Ok(receipt) => receipt,
            Err(error) => {
                // A timeout/rejection can follow an accepted enqueue. Keep
                // ownership blocked rather than making a replay possible.
                self.turns
                    .mark_owned_uncertain(runtime_id, &sdk_session_id, &turn_id)?;
                return Err(error);
            }
        };
        let object = receipt
            .as_object_mut()
            .ok_or("The Harness prompt receipt is invalid")?;
        object.insert("fridayTurnId".into(), json!(turn_id));
        object.insert("runtimeId".into(), json!(runtime_id));
        Ok(receipt)
    }

    pub async fn session_request_in_directory(
        &self,
        runtime_id: &str,
        method: &str,
        sdk_session_id: String,
        directory: &str,
    ) -> Result<Value, String> {
        if sdk_session_id.trim().is_empty() {
            return Err("Session id is required".into());
        }
        if !matches!(method, "session/resume" | "session/wait") {
            return Err("Unsupported Harness session control".into());
        }
        // Validate FRIDAY's captured folder before restoring any work. The SDK's
        // directory APIs lazily create unknown sessions, so neither may precede
        // resume or turn an existing-only wait into session creation.
        let directory_params = working_directory_params(&sdk_session_id, directory)?;
        let state = self.captured_state(runtime_id).await?;
        self.validate_turn_context(&state, &sdk_session_id, directory)?;
        let control = if method == "session/resume" {
            Some(self.turns.reserve_owned_control(
                runtime_id,
                &sdk_session_id,
                HarnessTurnOperation::Resume,
            )?)
        } else {
            None
        };
        let result = self
            .request_owned_on(
                &state,
                method,
                json!({"sessionId": sdk_session_id}),
                control.as_deref().map(|id| (id, HarnessRpcStage::Resume)),
            )
            .await?;
        if method == "session/resume" {
            // Resume preserves the saved effective directory and may repair an
            // interrupted turn before it returns. Reassert the captured folder
            // only after restore succeeds; the wire has no pre-resume cwd field.
            self.request_owned_on(
                &state,
                "session/working-directory/set",
                directory_params,
                control
                    .as_deref()
                    .map(|id| (id, HarnessRpcStage::WorkingDirectory)),
            )
            .await?;
        }
        if let Some(token) = control {
            self.turns
                .complete_owned_control(runtime_id, &sdk_session_id, &token)?;
        }
        Ok(result)
    }

    pub async fn query_in_directory(
        &self,
        runtime_id: &str,
        sdk_session_id: String,
        directory: &str,
        text: String,
    ) -> Result<Value, String> {
        if sdk_session_id.trim().is_empty() {
            return Err("Session and query are required".into());
        }
        let compact = validate_query_text(&text)?;
        if !compact {
            // A normal query enqueues work just like session/prompt. Reserve
            // and correlate its exact receipt before any events can arrive;
            // only the supported slash command uses the control reservation.
            return self
                .submit_prompt_in_directory(
                    runtime_id,
                    sdk_session_id,
                    directory,
                    text,
                    "session/query",
                    HarnessTurnOrigin::Interactive,
                    &[],
                )
                .await;
        }
        let state = self.captured_state(runtime_id).await?;
        working_directory_params(&sdk_session_id, directory)?;
        self.validate_turn_context(&state, &sdk_session_id, directory)?;
        let control = self.turns.reserve_owned_control(
            runtime_id,
            &sdk_session_id,
            HarnessTurnOperation::Compact,
        )?;
        if let Err(error) = self
            .set_session_working_directory(&state, &sdk_session_id, directory, &control)
            .await
        {
            self.turns
                .fail_owned_before_submit(runtime_id, &sdk_session_id, &control)?;
            return Err(error);
        }
        let receipt = self.request_owned_on(
            &state,
            "session/query",
            json!({"sessionId": sdk_session_id, "contentBlocks": [{"type":"text","text":text}]}),
            Some((&control, HarnessRpcStage::Compact)),
        )
        .await?;
        self.acknowledge_compaction(runtime_id, &sdk_session_id, &control, receipt)
    }

    fn acknowledge_compaction(
        &self,
        runtime_id: &str,
        sdk_session_id: &str,
        control: &str,
        receipt: Value,
    ) -> Result<Value, String> {
        let execution = receipt.get("execution").and_then(Value::as_object);
        let command = receipt.get("kind").and_then(Value::as_str) == Some("command")
            && execution
                .and_then(|execution| execution.get("commandId"))
                .and_then(Value::as_str)
                .is_some_and(|id| !id.trim().is_empty())
            && execution
                .and_then(|execution| execution.get("result"))
                .is_some_and(Value::is_object);
        if !command {
            // Even a successful SDK RPC can have fallen back to an enqueued
            // prompt. Its outcome is uncertain: retain ownership until Stop.
            return Err("The Harness compact request returned an unexpected receipt. Stop the runtime before retrying; its outcome is uncertain.".into());
        }
        self.turns
            .complete_owned_control(runtime_id, sdk_session_id, control)?;
        Ok(receipt)
    }

    fn validate_turn_context(
        &self,
        state: &ProcessState,
        sdk_session_id: &str,
        directory: &str,
    ) -> Result<(), String> {
        let db = self
            .database
            .lock()
            .map_err(|_| "Harness session storage is unavailable")?;
        let session = db
            .get_dsh_session_by_sdk_id(sdk_session_id)
            .map_err(|_| "Harness session storage is unavailable")?
            .ok_or("The captured Harness session no longer exists")?;
        if session.status == DshSessionStatus::Archived {
            return Err("Archived Harness sessions cannot receive work".into());
        }
        validate_session_provider(&session, &state.provider_identity)?;
        let expected = session_working_directory(
            &db,
            &session,
            session.project_id.as_deref(),
            &state.personal_cwd,
        )?;
        if existing_directory(directory, "Captured Harness working folder")? != expected {
            return Err("The Harness working folder does not match its captured session".into());
        }
        Ok(())
    }

    pub(crate) fn turn_snapshot(
        &self,
        runtime_id: &str,
        sdk_session_id: &str,
        turn_id: &str,
    ) -> Result<DshTurn, String> {
        self.turns.snapshot(runtime_id, sdk_session_id, turn_id)
    }

    pub async fn respond_approval(
        &self,
        runtime_id: &str,
        request_id: DshRpcId,
        outcome: String,
    ) -> Result<(), String> {
        validate_approval_outcome(&outcome)?;
        let state = self
            .state
            .lock()
            .await
            .clone()
            .ok_or("DeepSeek Harness is not running")?;
        if state.runtime_id != runtime_id || !state.alive.load(Ordering::Acquire) {
            return Err("This Harness approval belongs to an earlier runtime".into());
        }
        let mut requests = state.requests.lock().await;
        if !requests.contains_key(&request_id) {
            return Err("Approval request is no longer pending".into());
        }
        let frame =
            json!({"jsonrpc":"2.0","id":request_id.wire_value()?,"result":{"outcome":outcome}});
        write_frame(&state, &frame).await?;
        requests.remove(&request_id);
        Ok(())
    }

    pub async fn status(&self) -> DshStatus {
        let state = self.state.lock().await.clone();
        let Some(state) = state else {
            return DshStatus::default();
        };
        let exited = !matches!(state.child.lock().await.try_wait(), Ok(None));
        if exited {
            let _ = finish_process(&state, "DeepSeek Harness exited").await;
        }
        let pending_requests = state.requests.lock().await.len();
        let event_count = state.events.lock().await.len();
        let diagnostics = state.diagnostics.lock().await.iter().cloned().collect();
        DshStatus {
            runtime_id: Some(state.runtime_id.clone()),
            provider_id: Some(state.provider_identity.profile_id.clone()),
            model: Some(state.provider_identity.model.clone()),
            running: state.alive.load(Ordering::Acquire),
            initialized: state.alive.load(Ordering::Acquire)
                && state.initialized.load(Ordering::Acquire),
            profile: Some(state.profile.clone()),
            cwd: Some(state.cwd.clone()),
            pending_requests,
            diagnostics,
            event_count,
            provider_fingerprint: state.provider_identity.fingerprint().ok(),
            runtime_config: state.provider_identity.runtime_config.clone(),
        }
    }

    pub async fn events(&self) -> Result<Vec<DshEvent>, String> {
        let state = self
            .state
            .lock()
            .await
            .clone()
            .ok_or("DeepSeek Harness is not running")?;
        let events = state.events.lock().await.iter().cloned().collect();
        Ok(events)
    }

    pub async fn pending_requests(&self) -> Result<Vec<DshRequest>, String> {
        let state = self
            .state
            .lock()
            .await
            .clone()
            .ok_or("DeepSeek Harness is not running")?;
        let requests = state.requests.lock().await.values().cloned().collect();
        Ok(requests)
    }

    pub async fn pending_questions(
        &self,
    ) -> Result<Vec<(String, DshRpcId, DshUserQuestion)>, String> {
        let state = self
            .state
            .lock()
            .await
            .clone()
            .ok_or("DeepSeek Harness is not running")?;
        let questions = state.questions.lock().await;
        Ok(questions
            .iter()
            .map(|(request_id, question)| {
                (
                    state.runtime_id.clone(),
                    request_id.clone(),
                    question.clone(),
                )
            })
            .collect())
    }

    pub async fn answer_user_question(
        &self,
        runtime_id: &str,
        request_id: DshRpcId,
        logical_request_id: &str,
        sdk_session_id: &str,
        answers: Option<Vec<DshQuestionAnswer>>,
    ) -> Result<(), String> {
        let state = self
            .state
            .lock()
            .await
            .clone()
            .ok_or("DeepSeek Harness is not running")?;
        if state.runtime_id != runtime_id || !state.alive.load(Ordering::Acquire) {
            return Err("This Harness question belongs to an earlier runtime".into());
        }
        let mut questions = state.questions.lock().await;
        let request = questions
            .get(&request_id)
            .ok_or("This Harness question is no longer waiting for an answer")?;
        if request.request_id != logical_request_id || request.session_id != sdk_session_id {
            return Err("This Harness question belongs to a different session or request".into());
        }
        let result = if let Some(answers) = answers {
            validate_question_answers(&request.questions, &answers)?;
            json!({ "answers": answers })
        } else {
            json!({ "cancelled": true })
        };
        let frame = json!({ "jsonrpc": "2.0", "id": request_id.wire_value()?, "result": result });
        write_frame(&state, &frame).await?;
        questions.remove(&request_id);
        Ok(())
    }
}

fn validate_schedule_runtime(
    state: &ProcessState,
    context: &HarnessScheduleContext,
) -> Result<(), String> {
    if !state.alive.load(Ordering::Acquire)
        || !state.initialized.load(Ordering::Acquire)
        || state.stopping.load(Ordering::Acquire)
    {
        return Err("The captured Harness runtime is not ready for scheduled work".into());
    }
    if state.profile != context.profile
        || context.profile != crate::dsh_provider::UPSTREAM_PROFILE
        || state.provider_identity.profile_id != context.provider
        || state.provider_identity.model != context.model
        || state.provider_identity.fingerprint()? != context.provider_fingerprint
    {
        return Err("The saved schedule's provider, model or runtime policy does not match the connected runtime".into());
    }
    Ok(())
}

fn schedule_start_commit<T>(
    admission: Option<(
        &crate::scheduler::harness::HarnessScheduleAdmission,
        &HarnessScheduleContext,
    )>,
    database: &Arc<std::sync::Mutex<Database>>,
    operation: impl FnOnce() -> Result<T, String>,
) -> Result<T, String> {
    let commit = || {
        if let Some((_, context)) = admission {
            let db = database
                .lock()
                .map_err(|_| "Harness schedule storage is unavailable")?;
            crate::harness_schedule_service::validate_harness_dispatch_context(&db, context)?;
        }
        operation()
    };
    match admission {
        Some((ticket, _)) => ticket.commit(commit),
        None => commit(),
    }
}

/// Each actual pipe poll, including the frame's final newline, is fenced with
/// Stop. Checking before awaiting the stdin mutex would permit a queued prompt
/// to escape after Stop had already sealed its admission epoch.
async fn write_admitted_frame(
    state: &ProcessState,
    frame: &Value,
    admission: &crate::scheduler::harness::HarnessScheduleAdmission,
    database: &Arc<std::sync::Mutex<Database>>,
    target: Option<&HarnessSessionTarget>,
) -> Result<(), String> {
    let mut encoded = serde_json::to_vec(frame).map_err(|_| "Cannot encode Harness request")?;
    if encoded.len() > FRAME_LIMIT {
        return Err("Harness request exceeds the supported message size".into());
    }
    encoded.push(b'\n');
    let result = timeout(Duration::from_secs(3), async {
        let mut stdin = state.stdin.lock().await;
        let mut offset = 0;
        while offset < encoded.len() {
            let written = std::future::poll_fn(|cx| {
                let polled = schedule_write_commit(state, admission, database, target, || {
                    Ok(std::pin::Pin::new(&mut *stdin).poll_write(cx, &encoded[offset..]))
                });
                match polled {
                    Ok(std::task::Poll::Pending) => std::task::Poll::Pending,
                    Ok(std::task::Poll::Ready(Ok(written))) => std::task::Poll::Ready(Ok(written)),
                    Ok(std::task::Poll::Ready(Err(_))) => std::task::Poll::Ready(Err(
                        "The Harness pipe stopped accepting the scheduled request".to_owned(),
                    )),
                    Err(error) => std::task::Poll::Ready(Err(error)),
                }
            })
            .await?;
            if written == 0 {
                return Err("The Harness pipe accepted no scheduled request bytes".to_owned());
            }
            offset += written;
        }
        std::future::poll_fn(|cx| {
            match schedule_write_commit(state, admission, database, target, || {
                Ok(std::pin::Pin::new(&mut *stdin).poll_flush(cx))
            }) {
                Ok(std::task::Poll::Pending) => std::task::Poll::Pending,
                Ok(std::task::Poll::Ready(Ok(()))) => std::task::Poll::Ready(Ok(())),
                Ok(std::task::Poll::Ready(Err(_))) => std::task::Poll::Ready(Err(
                    "The Harness pipe could not flush the scheduled request".to_owned(),
                )),
                Err(error) => std::task::Poll::Ready(Err(error)),
            }
        })
        .await
    })
    .await;
    match result {
        Ok(Ok(())) => Ok(()),
        Ok(Err(error)) => {
            state.alive.store(false, Ordering::Release);
            state.initialized.store(false, Ordering::Release);
            Err(error)
        }
        Err(_) => {
            state.alive.store(false, Ordering::Release);
            state.initialized.store(false, Ordering::Release);
            Err(
                "The scheduled Harness connection timed out; stop this runtime before reconnecting"
                    .into(),
            )
        }
    }
}

fn schedule_write_commit<T>(
    state: &ProcessState,
    admission: &crate::scheduler::harness::HarnessScheduleAdmission,
    database: &Arc<std::sync::Mutex<Database>>,
    target: Option<&HarnessSessionTarget>,
    operation: impl FnOnce() -> Result<T, String>,
) -> Result<T, String> {
    admission.commit(|| {
        if !state.alive.load(Ordering::Acquire) || state.stopping.load(Ordering::Acquire) {
            return Err("The captured Harness runtime is stopping".into());
        }
        // A pipe writer can wait after its original provider/session checks.
        // Retain their native lock through the effective write poll so changed
        // settings or an archived destination cannot admit that queued frame.
        let db = target
            .map(|_| {
                database
                    .lock()
                    .map_err(|_| "Harness schedule storage is unavailable".to_owned())
            })
            .transpose()?;
        if let (Some(db), Some(target)) = (db.as_deref(), target) {
            validate_schedule_runtime(state, &target.context)?;
            crate::harness_schedule_service::validate_harness_dispatch_target(db, target)?;
        }
        operation()
    })
}

async fn write_frame(state: &ProcessState, frame: &Value) -> Result<(), String> {
    let mut encoded = serde_json::to_vec(frame).map_err(|_| "Cannot encode Harness request")?;
    if encoded.len() > FRAME_LIMIT {
        return Err("Harness request exceeds the supported message size".into());
    }
    encoded.push(b'\n');
    match timeout(Duration::from_secs(3), async {
        let mut stdin = state.stdin.lock().await;
        if !state.alive.load(Ordering::Acquire) {
            return Err(std::io::Error::new(
                std::io::ErrorKind::BrokenPipe,
                "Runtime stopped",
            ));
        }
        stdin.write_all(&encoded).await?;
        stdin.flush().await
    })
    .await
    {
        Ok(Ok(())) => Ok(()),
        _ => {
            // A partial frame cannot be retried safely on this transport.
            state.alive.store(false, Ordering::Release);
            state.initialized.store(false, Ordering::Release);
            Err("The Harness connection stopped accepting requests. Stop the runtime before reconnecting.".into())
        }
    }
}

fn activate_process(state: &ProcessState, personal: &Path) -> Result<(), String> {
    activate_authority_if_live(
        &state.alive,
        &state.stopping,
        &state.initialized,
        || {
            if let Some(actions) = &state.host_actions {
                actions.activate_owned(
                    &state.runtime_id,
                    state.provider_identity.clone(),
                    personal.to_path_buf(),
                    &state.host_generation,
                )?;
            }
            if let Err(error) = state.turns.register_runtime(HarnessRuntimeOwner {
                runtime_id: state.runtime_id.clone(),
                host_generation: state.host_generation.clone(),
            }) {
                if let Some(actions) = &state.host_actions {
                    let _ = actions.deactivate(&state.runtime_id);
                }
                return Err(error);
            }
            Ok(())
        },
        || match &state.host_actions {
            Some(actions) => actions.deactivate(&state.runtime_id),
            None => Ok(()),
        },
    )
}

fn activate_authority_if_live(
    alive: &AtomicBool,
    stopping: &AtomicBool,
    initialized: &AtomicBool,
    activate: impl FnOnce() -> Result<(), String>,
    deactivate: impl FnOnce() -> Result<(), String>,
) -> Result<(), String> {
    if !alive.load(Ordering::Acquire) || stopping.load(Ordering::Acquire) {
        return Err("DeepSeek Harness stopped during initialization".into());
    }
    activate()?;
    // Publish before the final check: EOF can clear initialized at any point,
    // including while activate was waiting on native storage. Publishing after
    // the check could otherwise restore a stale true value after cleanup.
    initialized.store(true, Ordering::Release);
    if !alive.load(Ordering::Acquire) || stopping.load(Ordering::Acquire) {
        initialized.store(false, Ordering::Release);
        let cleanup = deactivate();
        return Err(match cleanup {
            Ok(()) => "DeepSeek Harness stopped while connecting reviewed actions".into(),
            Err(error) => {
                format!("DeepSeek Harness stopped while connecting reviewed actions; {error}")
            }
        });
    }
    Ok(())
}

async fn finish_process(state: &ProcessState, reason: &str) -> Result<(), String> {
    state.alive.store(false, Ordering::Release);
    state.initialized.store(false, Ordering::Release);
    if state.turns.begin_runtime_stop(&state.runtime_id).is_err() {
        state.diagnostics.lock().await.push_back(
            "Harness stop ownership could not be saved; joined recovery remains required".into(),
        );
    }
    let admission_cleanup = match &state.host_actions {
        Some(actions) => actions.deactivate(&state.runtime_id),
        None => Ok(()),
    };
    if let Err(error) = admission_cleanup {
        let message = format!("Native action cleanup reported a storage error: {error}");
        let mut diagnostics = state.diagnostics.lock().await;
        if diagnostics.back() != Some(&message) {
            diagnostics.push_back(message);
        }
        while diagnostics.len() > DIAGNOSTIC_LIMIT {
            diagnostics.pop_front();
        }
    }
    for (_, waiter) in state.pending.lock().await.drain() {
        let _ = waiter.send(Err(reason.to_string()));
    }
    state.requests.lock().await.clear();
    state.questions.lock().await.clear();
    if let Some(server) = &state.host_server {
        if let Err(error) = server.wait_jobs_settled(Duration::from_secs(30)).await {
            let message = format!("Native background cleanup remains unconfirmed: {error}");
            let mut diagnostics = state.diagnostics.lock().await;
            if diagnostics.back() != Some(&message) {
                diagnostics.push_back(message.clone());
            }
            while diagnostics.len() > DIAGNOSTIC_LIMIT {
                diagnostics.pop_front();
            }
            return Err(message);
        }
        server.shutdown().await;
    }
    // A storage diagnostic does not mean an already joined generation is still
    // running. The barrier above alone decides whether cleanup must stay owned.
    Ok(())
}

fn release_joined_turns(state: &ProcessState) -> Result<(), String> {
    if let Some(actions) = &state.host_actions {
        if !actions.runtime_generation_revoked(&state.runtime_id, &state.host_generation)? {
            return Err(
                "Native Harness authority is still active; session ownership remains retained"
                    .into(),
            );
        }
    }
    state
        .turns
        .runtime_joined(&state.runtime_id, &state.host_generation)?;
    if let Some(actions) = &state.host_actions {
        actions.goal_runtime_joined(&state.runtime_id, &state.host_generation)?;
    }
    Ok(())
}

async fn read_bounded_line<R: AsyncBufRead + Unpin>(
    reader: &mut R,
) -> std::io::Result<Option<Vec<u8>>> {
    let mut line = Vec::new();
    loop {
        let available = reader.fill_buf().await?;
        if available.is_empty() {
            return Ok(if line.is_empty() { None } else { Some(line) });
        }
        let end = available.iter().position(|byte| *byte == b'\n');
        let length = end.map_or(available.len(), |index| index + 1);
        if line.len() + length > FRAME_LIMIT {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                "Harness message exceeds the supported size",
            ));
        }
        line.extend_from_slice(&available[..length]);
        reader.consume(length);
        if end.is_some() {
            return Ok(Some(line));
        }
    }
}

fn parse_user_question(payload: &Value) -> Result<DshUserQuestion, String> {
    let request: DshUserQuestion = serde_json::from_value(payload.clone())
        .map_err(|_| "Harness sent a malformed question request")?;
    if safe_identifier(payload.get("requestId"), 200).is_none()
        || safe_identifier(payload.get("sessionId"), 200).is_none()
        || request.questions.is_empty()
        || request.questions.len() > 12
    {
        return Err("Harness question identity or batch size is unsupported".into());
    }
    let mut ids = HashSet::new();
    for item in &request.questions {
        if !bounded_question_text(&item.id, 200)
            || !ids.insert(&item.id)
            || !bounded_question_text(&item.question, 4000)
            || item
                .detail
                .as_ref()
                .is_some_and(|value| !bounded_question_text(value, 32000))
            || item
                .header
                .as_ref()
                .is_some_and(|value| !bounded_question_text(value, 200))
            || item.options.len() > 24
        {
            return Err("Harness question text, identity or options are unsupported".into());
        }
        let mut labels = HashSet::new();
        for option in &item.options {
            if !bounded_question_text(&option.label, 500)
                || !labels.insert(option.label.as_str())
                || option
                    .description
                    .as_ref()
                    .is_some_and(|value| !bounded_question_text(value, 4000))
            {
                return Err("Harness question contains invalid or duplicate options".into());
            }
        }
        if let Some(intent) = &item.intent {
            if item.multi_select
                || item.detail.is_none()
                || intent
                    .approve
                    .as_ref()
                    .is_none_or(|label| !labels.contains(label.as_str()))
            {
                return Err("Harness review question is missing its detail or exact choice".into());
            }
            match intent.kind.as_str() {
                "plan-review" => (),
                "approval" => {
                    if request.questions.len() != 1
                        || intent
                            .reject
                            .as_ref()
                            .is_none_or(|label| !labels.contains(label.as_str()))
                        || intent.reject == intent.approve
                        || intent.always.as_ref().is_some_and(|label| {
                            !labels.contains(label.as_str())
                                || Some(label) == intent.approve.as_ref()
                                || Some(label) == intent.reject.as_ref()
                        })
                        || labels.len() != if intent.always.is_some() { 3 } else { 2 }
                    {
                        return Err("Harness permission question has unsupported choices".into());
                    }
                }
                _ => return Err("This Harness question intent is not supported".into()),
            }
        }
    }
    Ok(request)
}

fn bounded_question_text(value: &str, maximum: usize) -> bool {
    !value.trim().is_empty()
        && value.len() <= maximum
        && !value
            .chars()
            .any(|character| character.is_control() && !matches!(character, '\n' | '\r' | '\t'))
}

fn validate_question_answers(
    questions: &[DshQuestionItem],
    answers: &[DshQuestionAnswer],
) -> Result<(), String> {
    if answers.len() != questions.len() {
        return Err("Answer each Harness question exactly once".into());
    }
    let mut ids = HashSet::new();
    for answer in answers {
        let question = questions
            .iter()
            .find(|question| question.id == answer.id)
            .ok_or("Answer refers to an unknown Harness question")?;
        if !ids.insert(&answer.id) {
            return Err("A Harness question was answered more than once".into());
        }
        let mut selections = HashSet::new();
        if answer.selected.len() > question.options.len()
            || (!question.multi_select && answer.selected.len() > 1)
            || answer.selected.iter().any(|label| {
                !selections.insert(label)
                    || !question.options.iter().any(|option| option.label == *label)
            })
            || answer
                .custom
                .as_ref()
                .is_some_and(|value| !bounded_question_text(value, 8000))
            || (!question.multi_select && answer.custom.is_some() && !answer.selected.is_empty())
        {
            return Err("Harness answer contains unsupported choices or text".into());
        }
        if let Some(intent) = &question.intent {
            // Structured permission questions are another authorization path.
            // They must obey the same closed mutation gate as approval/request.
            if intent.kind == "approval"
                && (answer.custom.is_some()
                    || answer.selected.len() != 1
                    || answer.selected.first() != intent.reject.as_ref())
            {
                return Err("Harness permission grants require FRIDAY's reviewed action and recovery receipt".into());
            }
        }
    }
    Ok(())
}

// True only for the supported control command; false for an owned prompt.
fn validate_query_text(text: &str) -> Result<bool, String> {
    // Match the pinned SDK's ECMAScript trim set exactly. Rust whitespace also
    // includes U+0085, which the SDK preserves as part of an ordinary prompt.
    let command = text.trim_matches(|character: char| {
        matches!(
            character,
            '\u{0009}'..='\u{000d}'
                | '\u{0020}'
                | '\u{00a0}'
                | '\u{1680}'
                | '\u{2000}'..='\u{200a}'
                | '\u{2028}'
                | '\u{2029}'
                | '\u{202f}'
                | '\u{205f}'
                | '\u{3000}'
                | '\u{feff}'
        )
    });
    if command.is_empty() {
        return Err("Session and query are required".into());
    }
    if command.starts_with('/') && command != "/compact" {
        return Err(
            "Harness commands other than /compact require a reviewed FRIDAY adapter".into(),
        );
    }
    Ok(command == "/compact")
}

fn spawn_stdout_reader(
    stdout: tokio::process::ChildStdout,
    state: Arc<ProcessState>,
    database: Arc<std::sync::Mutex<Database>>,
) {
    tokio::spawn(async move {
        let mut reader = BufReader::new(stdout);
        while let Ok(Some(line)) = read_bounded_line(&mut reader).await {
            if !state.alive.load(Ordering::Acquire) {
                break;
            }
            let Ok(message) = serde_json::from_slice::<Value>(&line) else {
                continue;
            };
            if message.get("method").is_none() {
                if let Some(id) = message.get("id").and_then(Value::as_u64) {
                    if let Some(waiter) = state.pending.lock().await.remove(&id) {
                        let result = if message.get("error").is_some() {
                            // Arbitrary RPC error payloads may contain prompts,
                            // tool arguments or provider credentials.
                            Err("The Harness runtime rejected this request. Check its configuration and session state.".into())
                        } else {
                            Ok(message.get("result").cloned().unwrap_or(Value::Null))
                        };
                        let _ = waiter.send(result);
                    }
                }
                continue;
            }
            let method = message
                .get("method")
                .and_then(Value::as_str)
                .unwrap_or("notification");
            let payload = message.get("params").cloned().unwrap_or(Value::Null);
            let incoming_message = parse_dsh_message(method, &payload);
            if method == "approval/request" {
                if let Some(id) = incoming_rpc_id(&message) {
                    let request = DshRequest {
                        runtime_id: state.runtime_id.clone(),
                        request_id: id.clone(),
                        method: method.to_string(),
                        params: sanitize_approval_params(&payload),
                    };
                    let mut requests = state.requests.lock().await;
                    if requests.len() >= PENDING_LIMIT || requests.contains_key(&id) {
                        let _ = write_frame(
                            &state,
                            &json!({"jsonrpc":"2.0","id":message["id"],"result":{"outcome":"rejected"}}),
                        )
                        .await;
                    } else {
                        requests.insert(id, request);
                    }
                }
            }
            if method == "user-question/ask" {
                if let Some(id) = incoming_rpc_id(&message) {
                    match parse_user_question(&payload) {
                        Ok(question) => {
                            let mut questions = state.questions.lock().await;
                            if questions.len() >= PENDING_LIMIT || questions.contains_key(&id) {
                                let _ = write_frame(&state, &json!({"jsonrpc":"2.0","id":message["id"],"error":{"code":-32602,"message":"Too many pending questions or duplicate request identity"}})).await;
                            } else {
                                questions.insert(id, question);
                            }
                        }
                        Err(error) => {
                            let response = json!({
                                "jsonrpc": "2.0",
                                "id": message["id"],
                                "error": { "code": -32602, "message": error },
                            });
                            let _ = write_frame(&state, &response).await;
                        }
                    }
                }
            }
            if method == "user-question.cancelled" {
                if let (Some(request_id), Some(session_id)) = (
                    payload.get("requestId").and_then(Value::as_str),
                    payload.get("sessionId").and_then(Value::as_str),
                ) {
                    state.questions.lock().await.retain(|_, request| {
                        request.request_id != request_id || request.session_id != session_id
                    });
                }
            }
            let event = {
                let mut sequence = state.sequence.lock().await;
                *sequence = sequence.saturating_add(1);
                sanitize_dsh_event(&state.runtime_id, *sequence, method, &payload)
            };
            // Save at receipt, even while the Harness workspace is closed.
            // A UI polling loop must not own durable runtime recovery.
            if let Err(error) = persist_and_observe_dsh_event(
                &database,
                &state.turns,
                &event,
                incoming_message.as_ref(),
                method,
                &payload,
            ) {
                state.diagnostics.lock().await.push_back(error.into());
                break;
            }
            if let Err(error) = crate::dsh_host_actions::goals::observe_source(
                &database, &state.runtime_id, &state.host_generation,
                event.sequence, method, &payload,
            ) {
                state.diagnostics.lock().await.push_back(error.into());
                break;
            }
            let mut events = state.events.lock().await;
            events.push_back(event);
            while events.len() > EVENT_LIMIT {
                events.pop_front();
            }
        }
        let cleanup = finish_process(
            &state,
            "DeepSeek Harness disconnected or exceeded its message limit",
        )
        .await;
        // Closed/invalid stdout cannot provide further receipts or approvals.
        let terminal = {
            let mut child = state.child.lock().await;
            match child.try_wait() {
                Ok(Some(_)) => true,
                _ => {
                    let _ = child.start_kill();
                    matches!(
                        timeout(Duration::from_secs(5), child.wait()).await,
                        Ok(Ok(_))
                    )
                }
            }
        };
        if terminal && cleanup.is_ok() {
            if let Err(error) = release_joined_turns(&state) {
                state.diagnostics.lock().await.push_back(error);
            }
        }
    });
}

fn existing_directory(raw: &str, label: &str) -> Result<PathBuf, String> {
    if raw.trim().is_empty() {
        return Err(format!("{label} is required"));
    }
    let path = Path::new(raw);
    if !path.is_absolute() {
        return Err(format!("{label} must be an absolute path"));
    }
    let canonical = path
        .canonicalize()
        .map_err(|_| format!("{label} is unavailable"))?;
    if !canonical.is_dir() {
        return Err(format!("{label} is unavailable"));
    }
    Ok(canonical)
}

/// Keep native canonical paths for ownership checks. The pinned Bun runtime
/// exits before initialize when its home or cwd uses Windows verbatim paths.
/// Only a representation that resolves back to the same directory may cross
/// that process/protocol boundary.
fn runtime_directory_path(directory: &Path, label: &str) -> Result<PathBuf, String> {
    let canonical = directory
        .canonicalize()
        .map_err(|_| format!("{label} is unavailable"))?;
    if !canonical.is_dir() {
        return Err(format!("{label} is unavailable"));
    }
    #[cfg(windows)]
    let runtime_path = windows_runtime_path(&canonical)
        .map_err(|_| format!("{label} cannot be safely addressed by the Harness runtime"))?;
    #[cfg(not(windows))]
    let runtime_path = canonical.clone();
    if runtime_path.to_str().is_none()
        || runtime_path
            .canonicalize()
            .map_err(|_| format!("{label} is unavailable to the Harness runtime"))?
            != canonical
    {
        return Err(format!(
            "{label} would resolve to a different Harness runtime directory"
        ));
    }
    Ok(runtime_path)
}

#[cfg(windows)]
fn windows_runtime_path(directory: &Path) -> Result<PathBuf, ()> {
    use std::ffi::OsString;
    use std::path::{Component, Prefix};

    if !directory.is_absolute() {
        return Err(());
    }
    let mut components = directory.components();
    let Some(Component::Prefix(prefix)) = components.next() else {
        return Err(());
    };
    let mut runtime_path = match prefix.kind() {
        Prefix::Disk(drive) | Prefix::VerbatimDisk(drive) if drive.is_ascii_alphabetic() => {
            PathBuf::from(format!("{}:\\", char::from(drive.to_ascii_uppercase())))
        }
        Prefix::UNC(server, share) | Prefix::VerbatimUNC(server, share) => {
            if !windows_runtime_name_is_safe(server, false)
                || !windows_runtime_name_is_safe(share, false)
            {
                return Err(());
            }
            let mut root = OsString::from(r"\\");
            root.push(server);
            root.push(r"\");
            root.push(share);
            root.push(r"\");
            PathBuf::from(root)
        }
        _ => return Err(()),
    };
    for component in components {
        match component {
            Component::RootDir => {}
            Component::Normal(name) if windows_runtime_name_is_safe(name, true) => {
                runtime_path.push(name);
            }
            _ => return Err(()),
        }
    }
    Ok(runtime_path)
}

#[cfg(windows)]
fn windows_runtime_name_is_safe(name: &std::ffi::OsStr, reject_device_name: bool) -> bool {
    let Some(name) = name.to_str() else {
        return false;
    };
    // Verbatim paths permit names that ordinary Win32 paths trim or interpret
    // as device/stream names. Reject them before a normal-path round trip;
    // Rust's own filesystem layer can add verbatim prefixes internally.
    if name.is_empty()
        || name.ends_with('.')
        || name.ends_with(' ')
        || name.chars().any(|character| {
            character.is_control() || matches!(character, '<' | '>' | ':' | '"' | '|' | '?' | '*')
        })
    {
        return false;
    }
    if !reject_device_name {
        return true;
    }
    let stem = name
        .split('.')
        .next()
        .unwrap_or("")
        .trim_end_matches(' ')
        .to_ascii_uppercase();
    if matches!(
        stem.as_str(),
        "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
    ) {
        return false;
    }
    let device_suffix = stem
        .strip_prefix("COM")
        .or_else(|| stem.strip_prefix("LPT"));
    !device_suffix.is_some_and(|suffix| {
        matches!(
            suffix,
            "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
        )
    })
}

fn required_dsh_home(raw: Option<&str>) -> Result<PathBuf, String> {
    let raw = raw.ok_or("An explicit DeepSeek Harness home is required")?;
    existing_directory(raw, "DeepSeek Harness home")
}

fn working_directory_params(session_id: &str, directory: &str) -> Result<Value, String> {
    if session_id.trim().is_empty() {
        return Err("Session id is required".into());
    }
    let directory = existing_directory(directory, "Session working folder")?;
    let runtime_directory = runtime_directory_path(&directory, "Session working folder")?;
    Ok(json!({
        "sessionId": session_id,
        "path": runtime_directory.to_string_lossy(),
    }))
}

fn safe_identifier(value: Option<&Value>, max_bytes: usize) -> Option<String> {
    let value = value?.as_str()?.trim();
    if value.is_empty()
        || value.len() > max_bytes
        || !value.chars().all(|character| {
            character.is_ascii_alphanumeric() || matches!(character, '_' | '-' | '.' | ':' | '/')
        })
    {
        return None;
    }
    let normalized = value.to_ascii_lowercase();
    if [
        "sk-",
        "ghp_",
        "github_pat_",
        "bearer",
        "api_key",
        "apikey",
        "secret",
    ]
    .iter()
    .any(|marker| normalized.contains(marker))
    {
        return None;
    }
    Some(value.to_string())
}

fn safe_reason(value: Option<&Value>) -> Option<String> {
    let value = value?.as_str()?;
    let reason: String = value
        .chars()
        .filter(|character| !character.is_control())
        .take(240)
        .collect();
    let reason = reason.trim();
    if reason.is_empty() {
        return None;
    }
    let normalized = reason.to_ascii_lowercase();
    if [
        "sk-",
        "ghp_",
        "github_pat_",
        "bearer ",
        "api_key=",
        "apikey=",
        "secret=",
    ]
    .iter()
    .any(|marker| normalized.contains(marker))
    {
        return None;
    }
    Some(reason.to_string())
}

fn sanitize_dsh_event(runtime_id: &str, sequence: u64, method: &str, payload: &Value) -> DshEvent {
    let method = safe_identifier(Some(&Value::String(method.to_string())), 120)
        .unwrap_or_else(|| "notification".to_string());
    DshEvent {
        runtime_id: runtime_id.to_string(),
        sequence,
        method,
        session_id: safe_identifier(payload.get("sessionId"), 200),
        state: safe_identifier(payload.get("state").or_else(|| payload.get("status")), 80),
        tool_name: safe_identifier(payload.get("toolName"), 120),
    }
}

fn sanitize_approval_params(payload: &Value) -> Value {
    let mut sanitized = serde_json::Map::new();
    if let Some(value) = safe_identifier(payload.get("sessionId"), 200) {
        sanitized.insert("sessionId".into(), Value::String(value));
    }
    if let Some(value) = safe_identifier(payload.get("toolName"), 120) {
        sanitized.insert("toolName".into(), Value::String(value));
    }
    if let Some(value) = safe_identifier(payload.get("callId"), 200) {
        sanitized.insert("callId".into(), Value::String(value));
    }
    if let Some(value) = safe_reason(payload.get("reason")) {
        sanitized.insert("reason".into(), Value::String(value));
    }
    Value::Object(sanitized)
}

fn validate_approval_outcome(outcome: &str) -> Result<(), String> {
    match outcome {
        "rejected" | "cancelled" => Ok(()),
        "allowed-once" => Err(
            "Harness approval is unavailable until FRIDAY can show the reviewed action and its recovery receipt".into(),
        ),
        _ => Err("Unsupported approval outcome".into()),
    }
}

fn spawn_stderr_reader(stderr: tokio::process::ChildStderr, state: Arc<ProcessState>) {
    tokio::spawn(async move {
        let mut reader = BufReader::new(stderr);
        let mut count = 0u64;
        while let Ok(Some(_)) = read_bounded_line(&mut reader).await {
            count = count.saturating_add(1);
            let mut diagnostics = state.diagnostics.lock().await;
            // Never retain or send raw stderr across IPC: runtimes/providers
            // can print credentials, private source and prompts there.
            diagnostics.clear();
            diagnostics.push_back(format!("Runtime emitted {count} diagnostic lines. Raw content is withheld to protect private data."));
            while diagnostics.len() > DIAGNOSTIC_LIMIT {
                diagnostics.pop_front();
            }
        }
    });
}

#[tauri::command]
pub async fn dsh_stop(
    runtime_id: Option<String>,
    state: tauri::State<'_, crate::AppState>,
) -> Result<(), String> {
    match runtime_id {
        Some(runtime_id) => state.dsh.stop_owned(&runtime_id).await,
        None => state.dsh.stop().await,
    }
}

#[tauri::command]
pub async fn dsh_status(state: tauri::State<'_, crate::AppState>) -> Result<DshStatus, String> {
    Ok(state.dsh.status().await)
}

#[tauri::command]
pub async fn dsh_events(state: tauri::State<'_, crate::AppState>) -> Result<Vec<DshEvent>, String> {
    state.dsh.events().await
}

/// History must be saved before a terminal observation can release a session.
/// Otherwise a concurrent caller can submit another turn while the previous
/// result is still unsaved (or while its save is about to fail).
fn persist_and_observe_dsh_event(
    database: &std::sync::Mutex<Database>,
    turns: &DshTurnTracker,
    event: &DshEvent,
    incoming_message: Option<&IncomingDshMessage>,
    method: &str,
    payload: &Value,
) -> Result<(), &'static str> {
    persist_dsh_event(database, event, incoming_message).map_err(|_| {
        "FRIDAY could not save Harness session history; the runtime disconnected to protect recovery."
    })?;
    turns
        .observe_durable(&event.runtime_id, event.sequence, method, payload)
        .map_err(|_| {
            "FRIDAY lost Harness turn ownership; the runtime disconnected to prevent replay."
        })
}

fn persist_dsh_event(
    database: &std::sync::Mutex<Database>,
    event: &DshEvent,
    incoming_message: Option<&IncomingDshMessage>,
) -> Result<(), String> {
    let Some(sdk_session_id) = event.session_id.as_deref() else {
        return Ok(());
    };
    let db = database.lock().map_err(|error| error.to_string())?;
    let Some(session) = db
        .get_dsh_session_by_sdk_id(sdk_session_id)
        .map_err(|error| error.to_string())?
    else {
        // Child/team notifications do not establish ownership. Ignore them
        // until a FRIDAY-owned lineage record exists rather than disconnecting.
        return Ok(());
    };
    if let Some(message) = incoming_message {
        if message.sdk_session_id != sdk_session_id {
            return Err("Harness message does not belong to its notification session".into());
        }
        // Save public text before acknowledging its metadata cursor, under the
        // same database guard. A failed owned save disconnects the runtime.
        db.append_dsh_message(sdk_session_id, message)
            .map_err(|error| error.to_string())?;
    }
    let sequence = i64::try_from(event.sequence)
        .map_err(|_| "DeepSeek Harness event sequence exceeded its supported range")?;
    db.append_dsh_runtime_event(
        &session.id,
        &event.runtime_id,
        sequence,
        &event.method,
        event.state.as_deref(),
        event.tool_name.as_deref(),
    )
    .map_err(|error| error.to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn dsh_pending_requests(
    state: tauri::State<'_, crate::AppState>,
) -> Result<Vec<DshRequest>, String> {
    state.dsh.pending_requests().await
}

#[tauri::command]
pub async fn dsh_respond_approval(
    runtime_id: String,
    request_id: DshRpcId,
    outcome: String,
    state: tauri::State<'_, crate::AppState>,
) -> Result<(), String> {
    state
        .dsh
        .respond_approval(&runtime_id, request_id, outcome)
        .await
}

#[tauri::command]
pub async fn dsh_user_questions(
    state: tauri::State<'_, crate::AppState>,
) -> Result<Vec<DshPendingQuestion>, String> {
    let status = state.dsh.status().await;
    if !status.running || !status.initialized {
        return Ok(Vec::new());
    }
    let pending = state.dsh.pending_questions().await?;
    let db = state
        .agent
        .db
        .lock()
        .map_err(|_| "Harness session storage is unavailable")?;
    let mut questions = Vec::new();
    for (runtime_id, rpc_id, question) in pending {
        let Some(session) = db
            .get_dsh_session_by_sdk_id(&question.session_id)
            .map_err(|_| "Harness session storage is unavailable")?
        else {
            continue;
        };
        if session.status == DshSessionStatus::Archived
            || Some(session.profile.as_str()) != status.profile.as_deref()
            || session_working_directory(
                &db,
                &session,
                session.project_id.as_deref(),
                status.cwd.as_deref().unwrap_or(""),
            )
            .is_err()
        {
            continue;
        }
        questions.push(DshPendingQuestion {
            runtime_id,
            rpc_id,
            friday_session_id: session.id,
            project_id: session.project_id,
            question,
        });
    }
    questions.sort_by(|left, right| left.question.request_id.cmp(&right.question.request_id));
    Ok(questions)
}

#[tauri::command]
pub async fn dsh_respond_user_question(
    session_id: String,
    project_id: Option<String>,
    runtime_id: String,
    rpc_id: DshRpcId,
    request_id: String,
    answers: Option<Vec<DshQuestionAnswer>>,
    state: tauri::State<'_, crate::AppState>,
) -> Result<(), String> {
    let (session, _, _) = resolve_work_session(&state, &session_id, project_id.as_deref()).await?;
    state
        .dsh
        .answer_user_question(
            &runtime_id,
            rpc_id,
            &request_id,
            &session.sdk_session_id,
            answers,
        )
        .await
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DshSessionCreateParams {
    pub project_id: Option<String>,
    pub name: String,
    pub provider: String,
    pub model: String,
    #[serde(default)]
    pub runtime_config: Option<crate::dsh_provider::DshRuntimeConfig>,
}

fn project_root_for_session(db: &Database, project_id: &str) -> Result<PathBuf, String> {
    crate::agent::runs::saved_project_root(db, Some(project_id))?
        .canonicalize()
        .map_err(|_| "The selected project folder is unavailable".to_string())
}

fn load_owned_session(
    db: &Database,
    session_id: &str,
    project_id: Option<&str>,
) -> Result<DshSessionRecord, String> {
    let session = db
        .get_dsh_session(session_id)
        .map_err(|error| error.to_string())?
        .ok_or("DeepSeek Harness session no longer exists")?;
    if session.project_id.as_deref() != project_id {
        return Err("DeepSeek Harness session belongs to a different workspace".into());
    }
    Ok(session)
}

fn load_owned_turn(
    db: &Database,
    manager: &DshManager,
    session_id: &str,
    project_id: Option<&str>,
    runtime_id: &str,
    turn_id: &str,
) -> Result<DshTurn, String> {
    let session = load_owned_session(db, session_id, project_id)?;
    manager.turn_snapshot(runtime_id, &session.sdk_session_id, turn_id)
}

fn session_working_directory(
    db: &Database,
    session: &DshSessionRecord,
    project_id: Option<&str>,
    default_directory: &str,
) -> Result<PathBuf, String> {
    if session.project_id.as_deref() != project_id {
        return Err("DeepSeek Harness session belongs to a different workspace".into());
    }
    match (session.project_id.as_deref(), session.root.as_deref()) {
        (Some(project_id), Some(captured_root)) => {
            let current_root = project_root_for_session(db, project_id)?;
            let captured_root = Path::new(captured_root)
                .canonicalize()
                .map_err(|_| "The session's captured project folder is unavailable")?;
            if current_root != captured_root {
                return Err("The project folder changed after this session was created".into());
            }
            Ok(current_root)
        }
        (None, None) => existing_directory(default_directory, "Personal workspace folder"),
        _ => Err("DeepSeek Harness session has an invalid workspace binding".into()),
    }
}

pub(crate) async fn resolve_work_session(
    state: &crate::AppState,
    session_id: &str,
    project_id: Option<&str>,
) -> Result<(DshSessionRecord, PathBuf, String), String> {
    let status = state.dsh.status().await;
    if !status.running || !status.initialized {
        return Err("DeepSeek Harness runtime is not connected".into());
    }
    let profile = status
        .profile
        .as_deref()
        .ok_or("DeepSeek Harness profile is unavailable")?;
    let runtime_id = status
        .runtime_id
        .ok_or("DeepSeek Harness runtime identity is unavailable")?;
    let (identity, personal_directory) = state.dsh.owned_provider(&runtime_id).await?;
    let settings = crate::settings::load(state)?;
    let db = state.agent.db.lock().map_err(|error| error.to_string())?;
    let session = load_owned_session(&db, session_id, project_id)?;
    if session.status == DshSessionStatus::Archived {
        return Err("Archived Harness sessions cannot receive work".into());
    }
    if session.profile != profile {
        return Err("The active Harness profile does not match this session".into());
    }
    validate_session_provider(&session, &identity)?;
    let saved_provider = settings.profiles.iter().find(|profile| profile.id == session.provider)
        .ok_or("This session's saved provider was removed; create a session with an available provider")?;
    if !identity.matches_profile(saved_provider)? {
        return Err("The saved provider endpoint, API mode or model changed; start a new session with the new configuration".into());
    }
    let directory = session_working_directory(&db, &session, project_id, &personal_directory)?;
    Ok((session, directory, runtime_id))
}

fn validate_session_provider(
    session: &DshSessionRecord,
    identity: &DshProviderIdentity,
) -> Result<(), String> {
    if session.profile != crate::dsh_provider::UPSTREAM_PROFILE
        || session.provider != identity.profile_id
        || session.model != identity.model
        || session.runtime_config != identity.runtime_config
    {
        return Err("The active Harness provider or exact model does not belong to this session; stop the runtime and start the selected session".into());
    }
    let fingerprint = identity.fingerprint()?;
    match session.provider_fingerprint.as_deref() {
        Some(saved) if saved == fingerprint => Ok(()),
        None => Err("This legacy session has no verified read-only runtime binding. Its history is preserved; create a new session to continue work".into()),
        _ => Err("This session's endpoint, API mode or runtime policy changed. Its history is preserved; create a new session to use the current configuration".into()),
    }
}

#[tauri::command]
pub async fn dsh_session_start(
    session_id: String,
    project_id: Option<String>,
    app: tauri::AppHandle,
    runtime: tauri::State<'_, crate::dsh_runtime::DshRuntimeManager>,
    state: tauri::State<'_, crate::AppState>,
) -> Result<DshStatus, String> {
    let initial = {
        let db = state.agent.db.lock().map_err(|error| error.to_string())?;
        let session = load_owned_session(&db, &session_id, project_id.as_deref())?;
        if session.status == DshSessionStatus::Archived {
            return Err("Archived Harness sessions cannot start a runtime".into());
        }
        session
    };
    if state.dsh.status().await.profile.is_some() {
        return Err(
            "Stop the current Harness runtime before starting another saved session".into(),
        );
    }
    let paths = runtime.verified_paths(&app).await?;
    let binding = {
        let _provider_snapshot = state.agent.router.lock().map_err(|_| "Provider settings are unavailable")?;
        let settings = crate::settings::load(&state)?;
        let profile = settings.profiles.iter().find(|profile| profile.id == initial.provider)
            .ok_or("The session's saved provider was removed; choose an available provider for a new session")?;
        let identity = crate::dsh_provider::identity_for_config(profile, initial.runtime_config.as_ref())?;
        validate_session_provider(&initial, &identity)?;
        DshProviderBinding::prepare_with_config(profile, &paths.home, initial.runtime_config.as_ref())?
    };
    let identity = binding.identity.clone();
    let personal = paths.home.join("workspaces/personal");
    std::fs::create_dir_all(&personal)
        .map_err(|_| "FRIDAY could not create the personal Harness workspace")?;
    let directory = {
        let db = state.agent.db.lock().map_err(|error| error.to_string())?;
        let current = load_owned_session(&db, &session_id, project_id.as_deref())?;
        if current.revision != initial.revision || current.status == DshSessionStatus::Archived {
            return Err(
                "This session changed during runtime verification; refresh before starting".into(),
            );
        }
        validate_session_provider(&current, &identity)?;
        session_working_directory(
            &db,
            &current,
            project_id.as_deref(),
            &personal.to_string_lossy(),
        )?
    };
    state
        .dsh
        .start(
            DshStartParams {
                runtime_path: paths.executable.to_string_lossy().into_owned(),
                profile: crate::dsh_provider::UPSTREAM_PROFILE.into(),
                dsh_home: Some(paths.home.to_string_lossy().into_owned()),
                cwd: directory.to_string_lossy().into_owned(),
                provider: identity.provider,
                model: identity.model,
                approval_requests: true,
            },
            binding,
        )
        .await
}

#[tauri::command]
pub async fn dsh_session_create(
    params: DshSessionCreateParams,
    state: tauri::State<'_, crate::AppState>,
) -> Result<DshSessionRecord, String> {
    let settings = crate::settings::load(&state)?;
    let saved_provider = settings
        .profiles
        .iter()
        .find(|profile| profile.id == params.provider)
        .ok_or("Choose a saved FRIDAY provider before creating a Harness session")?;
    let identity = crate::dsh_provider::identity_for_config(saved_provider, params.runtime_config.as_ref())?;
    if params.model != identity.model {
        return Err("The provider's model changed; refresh before creating this session".into());
    }
    let id = uuid::Uuid::now_v7().to_string();
    let sdk_session_id = uuid::Uuid::now_v7().to_string();
    let db = state.agent.db.lock().map_err(|error| error.to_string())?;
    let root = params
        .project_id
        .as_deref()
        .map(|project_id| project_root_for_session(&db, project_id))
        .transpose()?
        .map(|path| path.to_string_lossy().into_owned());
    db.create_dsh_session(DshSessionRecord {
        id,
        sdk_session_id,
        project_id: params.project_id,
        root,
        profile: crate::dsh_provider::UPSTREAM_PROFILE.into(),
        provider: params.provider,
        model: params.model,
        provider_fingerprint: Some(identity.fingerprint()?),
        runtime_config: identity.runtime_config.clone(),
        name: params.name,
        status: DshSessionStatus::Created,
        created_at: 0,
        updated_at: 0,
        revision: 0,
    })
    .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn dsh_session_list(
    project_id: Option<String>,
    limit: Option<usize>,
    state: tauri::State<'_, crate::AppState>,
) -> Result<Vec<DshSessionRecord>, String> {
    let db = state.agent.db.lock().map_err(|error| error.to_string())?;
    db.list_dsh_sessions(project_id.as_deref(), limit.unwrap_or(100))
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn dsh_session_get(
    session_id: String,
    project_id: Option<String>,
    state: tauri::State<'_, crate::AppState>,
) -> Result<DshSessionRecord, String> {
    let db = state.agent.db.lock().map_err(|error| error.to_string())?;
    load_owned_session(&db, &session_id, project_id.as_deref())
}

#[tauri::command]
pub fn dsh_session_update(
    session_id: String,
    project_id: Option<String>,
    name: String,
    expected_revision: u32,
    state: tauri::State<'_, crate::AppState>,
) -> Result<DshSessionRecord, String> {
    let db = state.agent.db.lock().map_err(|error| error.to_string())?;
    let mut session = load_owned_session(&db, &session_id, project_id.as_deref())?;
    session.name = name;
    db.update_dsh_session(&session, expected_revision)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn dsh_session_archive(
    session_id: String,
    project_id: Option<String>,
    expected_revision: u32,
    state: tauri::State<'_, crate::AppState>,
) -> Result<DshSessionRecord, String> {
    state.dsh.host_actions()?.job_archive_session(
        &session_id,
        project_id.as_deref(),
        expected_revision,
    )
}

#[tauri::command]
pub fn dsh_session_events(
    session_id: String,
    project_id: Option<String>,
    after_sequence: Option<i64>,
    limit: Option<usize>,
    state: tauri::State<'_, crate::AppState>,
) -> Result<Vec<DshSessionEvent>, String> {
    let db = state.agent.db.lock().map_err(|error| error.to_string())?;
    let session = load_owned_session(&db, &session_id, project_id.as_deref())?;
    db.list_dsh_session_events(
        &session.id,
        after_sequence.unwrap_or(0),
        limit.unwrap_or(100),
    )
    .map_err(|error| error.to_string())
}

fn validate_expected_runtime(current: &str, expected: Option<&str>) -> Result<(), String> {
    if expected.is_some_and(|expected| expected != current) {
        return Err("The Harness runtime changed after this instruction was captured. Start a new instruction in its intended session.".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn dsh_session_prompt(
    session_id: String,
    project_id: Option<String>,
    text: String,
    expected_runtime_id: Option<String>,
    state: tauri::State<'_, crate::AppState>,
) -> Result<Value, String> {
    let (session, directory, runtime_id) =
        resolve_work_session(&state, &session_id, project_id.as_deref()).await?;
    validate_expected_runtime(&runtime_id, expected_runtime_id.as_deref())?;
    state
        .dsh
        .prompt_in_directory(
            &runtime_id,
            session.sdk_session_id,
            &directory.to_string_lossy(),
            text,
        )
        .await
}

#[tauri::command]
pub fn dsh_session_turn(
    session_id: String,
    project_id: Option<String>,
    runtime_id: String,
    turn_id: String,
    state: tauri::State<'_, crate::AppState>,
) -> Result<DshTurn, String> {
    // Read-only polling deliberately resolves the original database binding,
    // not the currently running/replacement process or selected UI session.
    let db = state
        .agent
        .db
        .lock()
        .map_err(|_| "Harness session storage is unavailable")?;
    load_owned_turn(
        &db,
        &state.dsh,
        &session_id,
        project_id.as_deref(),
        &runtime_id,
        &turn_id,
    )
}

#[tauri::command]
pub async fn dsh_session_resume(
    session_id: String,
    project_id: Option<String>,
    state: tauri::State<'_, crate::AppState>,
) -> Result<Value, String> {
    let (session, directory, runtime_id) =
        resolve_work_session(&state, &session_id, project_id.as_deref()).await?;
    state
        .dsh
        .session_request_in_directory(
            &runtime_id,
            "session/resume",
            session.sdk_session_id,
            &directory.to_string_lossy(),
        )
        .await
}

#[tauri::command]
pub async fn dsh_session_wait(
    session_id: String,
    project_id: Option<String>,
    state: tauri::State<'_, crate::AppState>,
) -> Result<Value, String> {
    let (session, directory, runtime_id) =
        resolve_work_session(&state, &session_id, project_id.as_deref()).await?;
    state
        .dsh
        .session_request_in_directory(
            &runtime_id,
            "session/wait",
            session.sdk_session_id,
            &directory.to_string_lossy(),
        )
        .await
}

#[tauri::command]
pub async fn dsh_session_query(
    session_id: String,
    project_id: Option<String>,
    text: String,
    state: tauri::State<'_, crate::AppState>,
) -> Result<Value, String> {
    let (session, directory, runtime_id) =
        resolve_work_session(&state, &session_id, project_id.as_deref()).await?;
    state
        .dsh
        .query_in_directory(
            &runtime_id,
            session.sdk_session_id,
            &directory.to_string_lossy(),
            text,
        )
        .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn runtime_authority_is_published_only_after_activation_and_revoked_after_late_stop() {
        use std::cell::Cell;

        for stop_during_activation in [false, true] {
            for exited_during_activation in [false, true] {
                let alive = AtomicBool::new(true);
                let stopping = AtomicBool::new(false);
                let initialized = AtomicBool::new(false);
                let authority = Cell::new(false);
                let result = activate_authority_if_live(
                    &alive,
                    &stopping,
                    &initialized,
                    || {
                        assert!(!initialized.load(Ordering::Acquire));
                        // Model EOF/deactivation immediately before a blocked
                        // native activation completes: the original race.
                        if stop_during_activation {
                            stopping.store(true, Ordering::Release);
                        }
                        if exited_during_activation {
                            alive.store(false, Ordering::Release);
                        }
                        authority.set(true);
                        Ok(())
                    },
                    || {
                        authority.set(false);
                        Ok(())
                    },
                );
                let live = !stop_during_activation && !exited_during_activation;
                assert_eq!(result.is_ok(), live);
                assert_eq!(initialized.load(Ordering::Acquire), live);
                assert_eq!(authority.get(), live);
            }
        }
    }

    #[test]
    fn stopped_or_failed_initialization_never_advertises_authority() {
        for (live, stopping) in [(false, false), (true, true)] {
            let called = std::cell::Cell::new(false);
            let initialized = AtomicBool::new(false);
            assert!(activate_authority_if_live(
                &AtomicBool::new(live),
                &AtomicBool::new(stopping),
                &initialized,
                || {
                    called.set(true);
                    Ok(())
                },
                || Ok(()),
            )
            .is_err());
            assert!(!called.get());
            assert!(!initialized.load(Ordering::Acquire));
        }
        let initialized = AtomicBool::new(false);
        assert!(activate_authority_if_live(
            &AtomicBool::new(true),
            &AtomicBool::new(false),
            &initialized,
            || Err("Native authority unavailable".into()),
            || Ok(()),
        )
        .is_err());
        assert!(!initialized.load(Ordering::Acquire));
    }

    #[cfg(windows)]
    async fn inert_process(
        host_actions: Option<Arc<crate::dsh_host_actions::DshHostActions>>,
    ) -> Arc<ProcessState> {
        let mut child = Command::new("powershell.exe")
            .args([
                "-NoLogo",
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                "[Console]::In.ReadToEnd() | Out-Null",
            ])
            .current_dir(std::env::temp_dir())
            .creation_flags(0x08000000)
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .kill_on_drop(true)
            .spawn()
            .expect("Start an inert owned lifecycle fixture");
        let stdin = child.stdin.take().expect("Piped inert fixture stdin");
        Arc::new(ProcessState {
            runtime_id: "lifecycle-fixture".into(),
            host_generation: "lifecycle-generation".into(),
            turns: Arc::new(DshTurnTracker::default()),
            alive: AtomicBool::new(false),
            stopping: AtomicBool::new(false),
            initialized: AtomicBool::new(true),
            stdin: Arc::new(Mutex::new(stdin)),
            child: Arc::new(Mutex::new(child)),
            pending: Arc::new(Mutex::new(HashMap::new())),
            requests: Arc::new(Mutex::new(HashMap::new())),
            questions: Arc::new(Mutex::new(HashMap::new())),
            events: Arc::new(Mutex::new(VecDeque::new())),
            diagnostics: Arc::new(Mutex::new(VecDeque::new())),
            next_id: Mutex::new(1),
            sequence: Mutex::new(0),
            profile: "sdk".into(),
            cwd: std::env::temp_dir().to_string_lossy().into_owned(),
            personal_cwd: std::env::temp_dir().to_string_lossy().into_owned(),
            provider_identity: DshProviderIdentity {
                runtime_config: None,
                request_header_names: Vec::new(),
                composition_version: crate::dsh_provider::COMPOSITION_VERSION,
                profile_id: "lifecycle".into(),
                provider: crate::dsh_provider::PROVIDER_ROUTE.into(),
                model: "lifecycle-model".into(),
                api_mode: "chat".into(),
                endpoint: "http://127.0.0.1:1/v1/chat/completions".into(),
            },
            host_actions,
            host_server: None,
        })
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn stop_kills_owned_child_even_when_native_action_storage_cleanup_fails() {
        let database = Arc::new(std::sync::Mutex::new(Database::open_in_memory().unwrap()));
        let agent = Arc::new(crate::agent::AgentCore::new(
            database.clone(),
            crate::providers::glm::GlmConfig::default(),
        ));
        let actions = Arc::new(crate::dsh_host_actions::DshHostActions::new(agent).unwrap());
        database
            .lock()
            .unwrap()
            .conn
            .execute("DROP TABLE dsh_host_actions", [])
            .unwrap();
        let manager = DshManager::with_host_actions(database, actions.clone());
        let state = inert_process(Some(actions)).await;
        *manager.state.lock().await = Some(state.clone());
        assert!(manager.stop().await.is_err(), "Report the cleanup failure");
        assert!(
            state.child.lock().await.try_wait().unwrap().is_some(),
            "Still terminate the owned child"
        );
        assert!(manager.state.lock().await.is_none());
        assert!(!state.initialized.load(Ordering::Acquire));
        assert!(state
            .diagnostics
            .lock()
            .await
            .iter()
            .any(|message| message.contains("Native action cleanup reported a storage error")));
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn stale_initialization_cleanup_cannot_stop_a_replacement_runtime() {
        let database = Arc::new(std::sync::Mutex::new(Database::open_in_memory().unwrap()));
        let manager = DshManager::new(database);
        let state = inert_process(None).await;
        *manager.state.lock().await = Some(state.clone());
        assert!(manager.stop_owned("replaced-runtime").await.is_err());
        assert!(manager.stop_owned("").await.is_err());
        assert!(state.child.lock().await.try_wait().unwrap().is_none());
        assert!(manager.state.lock().await.is_some());
        manager.stop_owned("lifecycle-fixture").await.unwrap();
        assert!(state.child.lock().await.try_wait().unwrap().is_some());
    }

    #[test]
    fn captured_prompts_reject_replacement_or_empty_runtime_identity() {
        assert!(validate_expected_runtime("runtime-a", Some("runtime-a")).is_ok());
        assert!(validate_expected_runtime("runtime-a", None).is_ok());
        for stale in ["runtime-b", "", " runtime-a", "runtime-a "] {
            assert!(validate_expected_runtime("runtime-a", Some(stale)).is_err());
        }
    }

    fn session(project_id: Option<&str>, root: Option<&str>) -> DshSessionRecord {
        DshSessionRecord {
            runtime_config: None,
            id: "friday-session-test".into(),
            sdk_session_id: "sdk-session-test".into(),
            project_id: project_id.map(str::to_string),
            root: root.map(str::to_string),
            profile: "sdk".into(),
            provider: "profile:primary".into(),
            model: "provider/exact-model".into(),
            provider_fingerprint: None,
            name: "Test workspace".into(),
            status: DshSessionStatus::Created,
            created_at: 0,
            updated_at: 0,
            revision: 0,
        }
    }

    #[test]
    fn start_params_require_a_profile_and_preserve_provider_model() {
        let params = DshStartParams {
            runtime_path: "dsh.exe".into(),
            profile: "sdk".into(),
            dsh_home: None,
            cwd: "C:\\work".into(),
            provider: "profile:primary".into(),
            model: "vendor/exact:model".into(),
            approval_requests: true,
        };
        assert_eq!(params.profile, "sdk");
        assert_eq!(params.provider, "profile:primary");
        assert_eq!(params.model, "vendor/exact:model");
    }

    #[test]
    fn approvals_remain_fail_closed_without_review_receipts() {
        assert!(validate_approval_outcome("allowed-once").is_err());
        assert!(validate_approval_outcome("rejected").is_ok());
        assert!(validate_approval_outcome("cancelled").is_ok());
        assert!(validate_approval_outcome("always").is_err());
    }

    #[test]
    fn native_queries_allow_only_exact_compaction_among_slash_commands() {
        for query in [
            "/compact",
            "  /compact\n",
            "\u{feff}/compact\u{feff}",
            "Research the project",
            "Explain /permission",
        ] {
            assert_eq!(
                validate_query_text(query).expect("Allowed query"),
                query.trim_matches(
                    |character: char| character.is_whitespace() || character == '\u{feff}'
                ) == "/compact",
                "Only exact compaction is a control reservation: {query:?}"
            );
        }
        for query in [
            "",
            " \u{feff}\n",
            "/permission workspace-write",
            "/plugin add remote",
            "/compact now",
            "/compact\n/permission danger-full-access",
            "\u{feff}/permission danger-full-access",
            "\t\u{feff} /plugin add remote",
            "/COMPACT",
        ] {
            assert!(
                validate_query_text(query).is_err(),
                "Rejected query {query:?}"
            );
        }
    }

    #[test]
    fn native_compaction_classification_matches_sdk_whitespace() {
        for query in [
            "\u{0085}/compact",
            " \u{0085}/compact\n",
            "\u{feff}\u{0085}/compact\u{feff}",
            "\u{0085}",
            "\u{200b}/compact",
            "\u{180e}/compact",
        ] {
            assert!(
                !validate_query_text(query).expect("SDK treats this input as an owned prompt"),
                "Do not release prompt ownership for a non-command: {query:?}"
            );
        }
        for prefix in [
            '\u{0009}', '\u{000a}', '\u{000b}', '\u{000c}', '\u{000d}', '\u{0020}', '\u{00a0}',
            '\u{1680}', '\u{2000}', '\u{2001}', '\u{2002}', '\u{2003}', '\u{2004}', '\u{2005}',
            '\u{2006}', '\u{2007}', '\u{2008}', '\u{2009}', '\u{200a}', '\u{2028}', '\u{2029}',
            '\u{202f}', '\u{205f}', '\u{3000}', '\u{feff}',
        ] {
            let compact = format!("{prefix}/compact{prefix}");
            assert!(validate_query_text(&compact).expect("SDK compaction whitespace"));
            let denied = format!("{prefix}/permission workspace-write{prefix}");
            assert!(validate_query_text(&denied).is_err());
        }
        for query in ["/compact\u{0085}", "\u{feff}/compact\u{0085}"] {
            assert!(validate_query_text(query).is_err());
        }
    }

    #[test]
    fn unexpected_compaction_receipts_keep_session_ownership_blocked() {
        let database = Arc::new(std::sync::Mutex::new(
            Database::open_in_memory().expect("Isolated compaction fixture database"),
        ));
        let mut saved = session(None, None);
        saved.sdk_session_id = "sdk-a".into();
        saved.provider_fingerprint = Some("a".repeat(64));
        database
            .lock()
            .expect("Seed compaction fixture")
            .create_dsh_session(saved)
            .expect("Save captured session");
        let manager = DshManager::new(database);
        let reserve_compaction = || {
            manager
                .turns
                .register_runtime(HarnessRuntimeOwner {
                    runtime_id: "runtime-a".into(),
                    host_generation: "generation-a".into(),
                })
                .expect("Register captured native generation");
            let control = manager
                .turns
                .reserve_owned_control("runtime-a", "sdk-a", HarnessTurnOperation::Compact)
                .expect("Reserve exact durable compaction owner");
            manager
                .turns
                .before_owned_rpc("runtime-a", &control, HarnessRpcStage::Compact, 1)
                .expect("Save exact before-wire marker");
            manager
                .turns
                .acknowledge_owned_rpc(
                    "runtime-a",
                    &control,
                    HarnessRpcStage::Compact,
                    1,
                    None,
                    "sdk-a",
                )
                .expect("Save exact command acknowledgement");
            control
        };
        for receipt in [
            Value::Null,
            json!({"kind":"prompt", "messageId":"enqueued-without-command"}),
            json!({"kind":"command"}),
            json!({"kind":"command", "execution": []}),
            json!({"kind":"command", "execution":{"commandId":"", "result":{}}}),
            json!({"kind":"command", "execution":{"commandId":" ", "result":{}}}),
            json!({"kind":"command", "execution":{"commandId":"compact-a"}}),
            json!({"kind":"command", "execution":{"commandId":"compact-a", "result":null}}),
        ] {
            let control = reserve_compaction();
            assert!(manager
                .acknowledge_compaction("runtime-a", "sdk-a", &control, receipt)
                .is_err());
            assert!(manager.turns.reserve("runtime-a", "sdk-a").is_err());
            assert!(manager
                .turns
                .reserve_owned_control("runtime-a", "sdk-a", HarnessTurnOperation::Compact)
                .is_err());
            manager
                .turns
                .begin_runtime_stop("runtime-a")
                .expect("Persist fixture stop intent");
            assert!(manager.turns.reserve("runtime-a", "sdk-a").is_err());
            manager
                .turns
                .runtime_joined("runtime-a", "generation-a")
                .expect("Persist joined fixture generation");
        }
        let control = reserve_compaction();
        let terminal_error = json!({"kind":"command", "execution":{
            "commandId":"compact-a", "result":{"kind":"error", "text":"Unavailable"}
        }});
        assert_eq!(
            manager
                .acknowledge_compaction("runtime-a", "sdk-a", &control, terminal_error.clone())
                .expect("A command error is still a terminal native acknowledgment"),
            terminal_error
        );
        assert!(manager.turns.reserve("runtime-a", "sdk-a").is_ok());
    }

    #[test]
    #[cfg(windows)]
    fn session_execution_rejects_unbound_and_previous_policy_fingerprints() {
        let mut saved = session(None, None);
        saved.provider = "test-profile".into();
        let identity = DshProviderIdentity {
            runtime_config: None,
            request_header_names: Vec::new(),
            composition_version: crate::dsh_provider::COMPOSITION_VERSION,
            profile_id: saved.provider.clone(),
            provider: crate::dsh_provider::PROVIDER_ROUTE.into(),
            model: saved.model.clone(),
            api_mode: "chat".into(),
            endpoint: "http://127.0.0.1:8000/v1/chat/completions".into(),
        };
        let unbound = validate_session_provider(&saved, &identity).expect_err("Legacy binding");
        assert!(unbound.contains("history is preserved"));
        saved.provider_fingerprint = Some("previous-workspace-write-policy".into());
        assert!(validate_session_provider(&saved, &identity).is_err());
        saved.provider_fingerprint =
            Some(identity.fingerprint().expect("Current policy fingerprint"));
        assert!(validate_session_provider(&saved, &identity).is_ok());
        saved.model = "another-model".into();
        assert!(validate_session_provider(&saved, &identity).is_err());
    }

    #[test]
    fn server_rpc_ids_preserve_strings_numbers_and_distinct_pending_keys() {
        let sdk_id = json!("req_8f6f6a4a162b42dfb12a474ae4ef1b47");
        let mut pending = HashMap::new();
        for id in [
            sdk_id,
            json!(7),
            json!("7"),
            json!(-3),
            json!(1.25),
            json!(7.0),
            json!(9_007_199_254_740_992_u64),
            json!(9_007_199_254_740_993_u64),
        ] {
            let question_frame = json!({"id": id, "method":"user-question/ask"});
            let key = incoming_rpc_id(&question_frame).expect("Documented string or numeric id");
            let ipc = serde_json::to_value(&key).expect("Serialize lossless IPC identity");
            assert!(ipc["value"].is_string());
            let returned: DshRpcId =
                serde_json::from_value(ipc).expect("Read lossless IPC identity");
            assert_eq!(
                returned.wire_value().expect("Restore exact wire RPC id"),
                id
            );
            assert!(
                pending.insert(key, id).is_none(),
                "Do not coerce string and numeric ids"
            );
        }
        assert_eq!(pending.len(), 8);
        for id in [Value::Null, json!(true), json!({"id":"nested"}), json!([7])] {
            assert!(incoming_rpc_id(&json!({"id":id})).is_none());
        }
        assert!(incoming_rpc_id(&json!({"method":"user-question/ask"})).is_none());
    }

    fn question_payload() -> Value {
        json!({"requestId":"question-1","sessionId":"sdk-session-test","questions":[
            {"id":"format","question":"Which format?","options":[{"label":"Document"},{"label":"Slides"}]},
            {"id":"sources","question":"Which sources?","multiSelect":true,"options":[{"label":"Notes"},{"label":"Files"}]}
        ]})
    }

    #[test]
    fn questions_preserve_exact_choices_and_bound_untrusted_batches() {
        let request = parse_user_question(&question_payload()).expect("Parse documented question");
        assert_eq!(request.request_id, "question-1");
        assert_eq!(request.questions[0].options[0].label, "Document");
        assert!(!request.questions[0].multi_select);
        let mut payload = question_payload();
        payload["questions"][1]["id"] = json!("format");
        assert!(parse_user_question(&payload).is_err());
        payload = question_payload();
        payload["questions"][0]["options"][1]["label"] = json!("Document");
        assert!(parse_user_question(&payload).is_err());
        payload = question_payload();
        payload["questions"] = json!(vec![payload["questions"][0].clone(); 13]);
        assert!(parse_user_question(&payload).is_err());
        payload = question_payload();
        payload["questions"][0]["detail"] = json!("x".repeat(32001));
        assert!(parse_user_question(&payload).is_err());
        payload = question_payload();
        payload["requestId"] = json!("bad\0identity");
        assert!(parse_user_question(&payload).is_err());
    }

    #[test]
    fn question_answers_require_known_unique_ids_and_exact_choice_labels() {
        let request = parse_user_question(&question_payload()).expect("Parse questions");
        let valid = vec![
            DshQuestionAnswer {
                id: "format".into(),
                selected: vec!["Slides".into()],
                custom: None,
            },
            DshQuestionAnswer {
                id: "sources".into(),
                selected: vec!["Notes".into(), "Files".into()],
                custom: Some("Project brief".into()),
            },
        ];
        assert!(validate_question_answers(&request.questions, &valid).is_ok());
        assert!(validate_question_answers(&request.questions, &valid[..1]).is_err());
        let mut answers = valid.clone();
        answers[1].id = "format".into();
        assert!(validate_question_answers(&request.questions, &answers).is_err());
        answers = valid.clone();
        answers[0].selected = vec!["slides".into()];
        assert!(validate_question_answers(&request.questions, &answers).is_err());
        answers = valid.clone();
        answers[1].selected = vec!["Notes".into(), "Notes".into()];
        assert!(validate_question_answers(&request.questions, &answers).is_err());
        answers = valid.clone();
        answers[0].custom = Some("Spreadsheet".into());
        assert!(validate_question_answers(&request.questions, &answers).is_err());
        answers[0].selected.clear();
        assert!(validate_question_answers(&request.questions, &answers).is_ok());
        answers[0].custom = Some("x".repeat(8001));
        assert!(validate_question_answers(&request.questions, &answers).is_err());
    }

    #[test]
    fn permission_questions_cannot_bypass_friday_review() {
        let payload = json!({"requestId":"permission-1","sessionId":"sdk-session-test","questions":[{
            "id":"permission", "question":"Allow access?", "detail":"Write project files",
            "options":[{"label":"Reject"},{"label":"Allow once"},{"label":"Always allow"}],
            "intent":{"kind":"approval","reject":"Reject","approve":"Allow once","always":"Always allow"}
        }]});
        let request = parse_user_question(&payload).expect("Parse permission question");
        for choice in ["Allow once", "Always allow"] {
            assert!(validate_question_answers(
                &request.questions,
                &[DshQuestionAnswer {
                    id: "permission".into(),
                    selected: vec![choice.into()],
                    custom: None
                }]
            )
            .is_err());
        }
        assert!(validate_question_answers(
            &request.questions,
            &[DshQuestionAnswer {
                id: "permission".into(),
                selected: vec!["Reject".into()],
                custom: None
            }]
        )
        .is_ok());
        assert!(validate_question_answers(
            &request.questions,
            &[DshQuestionAnswer {
                id: "permission".into(),
                selected: vec![],
                custom: Some("Allow once".into())
            }]
        )
        .is_err());
        let mut unknown = payload.clone();
        unknown["questions"][0]["intent"]["kind"] = json!("future-permission");
        assert!(parse_user_question(&unknown).is_err());
    }

    #[tokio::test]
    async fn protocol_reader_bounds_frames_and_preserves_following_lines() {
        let input = b"{\"id\":1}\n{\"id\":2}\n";
        let mut reader = BufReader::new(input.as_slice());
        assert_eq!(
            read_bounded_line(&mut reader)
                .await
                .expect("Read first frame"),
            Some(b"{\"id\":1}\n".to_vec())
        );
        assert_eq!(
            read_bounded_line(&mut reader)
                .await
                .expect("Read second frame"),
            Some(b"{\"id\":2}\n".to_vec())
        );
        assert!(read_bounded_line(&mut reader)
            .await
            .expect("Read EOF")
            .is_none());
        let oversized = vec![b'x'; FRAME_LIMIT + 1];
        let mut reader = BufReader::new(oversized.as_slice());
        assert!(read_bounded_line(&mut reader).await.is_err());
    }

    #[test]
    fn startup_requires_an_explicit_existing_absolute_home() {
        assert!(required_dsh_home(None).is_err());
        assert!(required_dsh_home(Some(" ")).is_err());
        assert!(required_dsh_home(Some("relative/dsh-home")).is_err());
        let home = std::env::temp_dir().join(format!("friday-dsh-home-{}", uuid::Uuid::now_v7()));
        std::fs::create_dir_all(&home).expect("Create isolated DSH home");
        let canonical = required_dsh_home(home.to_str()).expect("Accept explicit home");
        assert_eq!(canonical, home.canonicalize().expect("Canonicalize home"));
        std::fs::remove_dir_all(home).expect("Remove isolated DSH home");
    }

    #[test]
    #[cfg(windows)]
    fn runtime_paths_serialize_drive_and_unc_roots_without_verbatim_prefixes() {
        for (native, runtime) in [
            (r"\\?\C:\", r"C:\"),
            (r"\\?\C:\work\space and Δ", r"C:\work\space and Δ"),
            (r"C:\work", r"C:\work"),
            (r"\\?\UNC\server\share\", r"\\server\share\"),
            (r"\\?\UNC\server\share\folder", r"\\server\share\folder"),
            (r"\\server\share\folder", r"\\server\share\folder"),
        ] {
            assert_eq!(
                windows_runtime_path(Path::new(native)).expect("Supported runtime path"),
                PathBuf::from(runtime)
            );
        }
    }

    #[test]
    #[cfg(windows)]
    fn runtime_paths_reject_win32_ambiguous_names_and_device_namespaces() {
        for directory in [
            r"C:relative",
            r"\rooted-without-drive",
            r"\\.\PIPE\fixture",
            r"\\?\GLOBALROOT\Device\HarddiskVolume1",
            r"\\?\C:\trailing.\folder",
            r"\\?\C:\trailing \folder",
            r"\\?\C:\folder\alternate:stream",
            r"\\?\C:\folder\NUL.txt",
            r"\\?\C:\folder\COM1",
            r"\\?\C:\folder\LPT³.txt",
            r"\\?\C:\folder\..\other",
            r"\\?\UNC\server.\share\folder",
            r"\\?\UNC\server\share \folder",
        ] {
            assert!(
                windows_runtime_path(Path::new(directory)).is_err(),
                "Reject ambiguous runtime directory {directory:?}"
            );
        }
    }

    #[test]
    #[cfg(windows)]
    fn runtime_directory_conversion_round_trips_and_rejects_trailing_dot_directories() {
        let root =
            std::env::temp_dir().join(format!("friday-runtime-path-{}", uuid::Uuid::now_v7()));
        let directory = root.join("space and Δ");
        std::fs::create_dir_all(&directory).expect("Create isolated directory");
        let native = directory
            .canonicalize()
            .expect("Native canonical directory");
        let runtime = runtime_directory_path(&native, "Fixture directory")
            .expect("Convert equivalent runtime directory");
        assert!(!runtime.to_string_lossy().starts_with(r"\\?\"));
        assert_eq!(runtime.canonicalize().expect("Runtime round trip"), native);
        let native_root = native.ancestors().last().expect("Native drive or UNC root");
        let runtime_root =
            runtime_directory_path(native_root, "Fixture root").expect("Convert drive or UNC root");
        assert_eq!(
            runtime_root.canonicalize().expect("Root round trip"),
            native_root
        );
        let trailing_dot = native.join("trailing.");
        std::fs::create_dir(&trailing_dot).expect("Create verbatim-only fixture directory");
        assert!(runtime_directory_path(&trailing_dot, "Ambiguous fixture directory").is_err());
        std::fs::remove_dir_all(root).expect("Remove isolated runtime-path fixtures");
    }

    #[test]
    fn working_directory_set_uses_the_documented_session_and_path_fields() {
        let directory = std::env::temp_dir();
        let params = working_directory_params("sdk-session-1", &directory.to_string_lossy())
            .expect("Build SDK params");
        assert_eq!(params["sessionId"], "sdk-session-1");
        let runtime_path = params["path"].as_str().expect("Runtime path string");
        assert!(Path::new(runtime_path).is_absolute());
        assert_eq!(
            Path::new(runtime_path)
                .canonicalize()
                .expect("Runtime directory round trip"),
            directory.canonicalize().expect("Canonical directory")
        );
        #[cfg(windows)]
        assert!(!runtime_path.starts_with(r"\\?\"));
        assert!(params.get("cwd").is_none());
    }

    #[test]
    fn event_and_approval_summaries_drop_unbounded_or_sensitive_payload_fields() {
        let payload = json!({
            "sessionId": "sdk-session-1",
            "status": "running",
            "toolName": "research.search",
            "prompt": "private user prompt",
            "content": "private tool output",
        });
        let event = sanitize_dsh_event("runtime-a", 3, "session/status", &payload);
        assert_eq!(event.runtime_id, "runtime-a");
        assert_eq!(event.session_id.as_deref(), Some("sdk-session-1"));
        assert_eq!(event.state.as_deref(), Some("running"));
        assert_eq!(event.tool_name.as_deref(), Some("research.search"));
        let serialized = serde_json::to_value(event).expect("Serialize event");
        assert!(serialized.get("payload").is_none());
        assert!(serialized.get("prompt").is_none());
        assert!(serialized.get("content").is_none());

        let approval = sanitize_approval_params(&json!({
            "sessionId": "sdk-session-1",
            "toolName": "fs.write",
            "callId": "call-1",
            "reason": "Write reviewed file",
            "arguments": { "content": "private source" },
        }));
        assert_eq!(approval["reason"], "Write reviewed file");
        assert!(approval.get("arguments").is_none());
    }

    #[test]
    fn history_is_persisted_before_terminal_turn_releases_ownership() {
        let database = std::sync::Mutex::new(Database::open_in_memory().expect("Test database"));
        {
            let db = database.lock().expect("Lock database");
            db.create_dsh_session(session(None, None))
                .expect("Create owned session");
            db.conn
                .execute_batch("CREATE TRIGGER reject_terminal_history BEFORE INSERT ON dsh_session_events BEGIN SELECT RAISE(ABORT,'synthetic history failure'); END;")
                .expect("Inject terminal history failure");
        }
        let tracker = DshTurnTracker::default();
        let turn_id = tracker
            .reserve("runtime-a", "sdk-session-test")
            .expect("Reserve exact session");
        tracker
            .acknowledge("runtime-a", "sdk-session-test", &turn_id, "message-1")
            .expect("Acknowledge exact message");
        for (kind, data) in [
            ("turn/start", json!({"turn": 8})),
            (
                "user/message",
                json!({"id":"message-1","role":"user","source":{"kind":"user"},"content":[{"type":"text","text":"Owned instruction"}]}),
            ),
        ] {
            tracker
                .observe(
                    "runtime-a",
                    "session.event",
                    &json!({"sessionId":"sdk-session-test","event":{"type":kind,"time":1,"data":data}}),
                )
                .expect("Correlate exact running turn");
        }
        let payload = json!({"sessionId":"sdk-session-test","event":{
            "type":"turn/end","time":2,"data":{"turn":8,"reason":{"kind":"completed"}}
        }});
        let event = sanitize_dsh_event("runtime-a", 1, "session.event", &payload);
        assert!(persist_and_observe_dsh_event(
            &database,
            &tracker,
            &event,
            None,
            "session.event",
            &payload,
        )
        .is_err());
        assert_eq!(
            tracker
                .snapshot("runtime-a", "sdk-session-test", &turn_id)
                .expect("Retained original turn")
                .status,
            crate::dsh_turns::DshTurnStatus::Running,
        );
        assert!(tracker.reserve("runtime-a", "sdk-session-test").is_err());
        {
            let db = database.lock().expect("Lock database");
            assert!(db
                .list_dsh_session_events("friday-session-test", 0, 20)
                .expect("Unadvanced history")
                .is_empty());
            db.conn
                .execute_batch("DROP TRIGGER reject_terminal_history;")
                .expect("Remove injected failure");
        }
        persist_and_observe_dsh_event(&database, &tracker, &event, None, "session.event", &payload)
            .expect("Save terminal before publishing completion");
        assert_eq!(
            tracker
                .snapshot("runtime-a", "sdk-session-test", &turn_id)
                .expect("Completed exact turn")
                .status,
            crate::dsh_turns::DshTurnStatus::Completed,
        );
        assert_eq!(
            database
                .lock()
                .expect("Lock database")
                .list_dsh_session_events("friday-session-test", 0, 20)
                .expect("Saved terminal")
                .len(),
            1,
        );
        assert!(tracker.reserve("runtime-a", "sdk-session-test").is_ok());
    }

    #[test]
    fn receipt_persistence_survives_runtime_restart_without_ui_polling() {
        let database = std::sync::Mutex::new(Database::open_in_memory().expect("Test database"));
        database
            .lock()
            .expect("Lock database")
            .create_dsh_session(session(None, None))
            .expect("Create session");
        let running = sanitize_dsh_event(
            "runtime-a",
            71,
            "session.status",
            &json!({
                "sessionId": "sdk-session-test", "state": "running", "content": "private content",
            }),
        );
        let completed = sanitize_dsh_event(
            "runtime-b",
            1,
            "session.status",
            &json!({
                "sessionId": "sdk-session-test", "state": "completed",
            }),
        );
        persist_dsh_event(&database, &running, None).expect("Persist receipt without polling");
        persist_dsh_event(&database, &completed, None).expect("Persist restarted process receipt");
        persist_dsh_event(&database, &running, None).expect("Ignore replay from prior process");
        let db = database.lock().expect("Lock database");
        let saved = db
            .get_dsh_session("friday-session-test")
            .expect("Read session")
            .expect("Saved session");
        assert_eq!(saved.status, DshSessionStatus::Completed);
        let events = db
            .list_dsh_session_events(&saved.id, 0, 20)
            .expect("Read history");
        assert_eq!(events.len(), 2);
        assert_eq!(
            events
                .iter()
                .map(|event| event.sequence)
                .collect::<Vec<_>>(),
            vec![1, 2]
        );
        assert_eq!(
            events.last().and_then(|event| event.state.as_deref()),
            Some("completed")
        );
    }

    fn public_message_payload(sdk_session_id: &str, message_id: &str) -> Value {
        json!({"sessionId":sdk_session_id,"event":{
            "type":"assistant/message","time":1_796_000_000_000_i64,"data":{"message":{
                "id":message_id,"role":"assistant","source":{"kind":"model"},
                "content":[{"type":"text","text":"Verified public reply"},{"type":"reasoning","text":"Never persist this reasoning"}]
            }}
        }})
    }

    #[test]
    fn public_messages_persist_for_exact_owned_roots_and_ignore_unknown_children() {
        let database = std::sync::Mutex::new(Database::open_in_memory().expect("Test database"));
        database
            .lock()
            .expect("Lock database")
            .create_dsh_session(session(None, None))
            .expect("Create owned session");
        let payload = public_message_payload("sdk-session-test", "message-1");
        let message = parse_dsh_message("session.event", &payload).expect("Public model text");
        let event = sanitize_dsh_event("runtime-a", 1, "session.event", &payload);
        persist_dsh_event(&database, &event, Some(&message))
            .expect("Save owned message and metadata");
        persist_dsh_event(&database, &event, Some(&message)).expect("Ignore replayed message");
        let child_payload = public_message_payload("unowned-child-session", "child-message");
        let child_message =
            parse_dsh_message("session.event", &child_payload).expect("Valid child text");
        let child_event = sanitize_dsh_event("runtime-a", 2, "session.event", &child_payload);
        persist_dsh_event(&database, &child_event, Some(&child_message))
            .expect("Ignore unknown child");
        let db = database.lock().expect("Lock database");
        let messages = db
            .list_dsh_messages("friday-session-test", None, 64)
            .expect("Read public messages");
        assert_eq!(messages.len(), 1);
        assert_eq!(messages[0].text, "Verified public reply");
        assert_eq!(messages[0].sdk_message_id, "message-1");
        assert_eq!(
            db.list_dsh_session_events("friday-session-test", 0, 20)
                .expect("Metadata")
                .len(),
            1
        );
    }

    #[test]
    fn failed_owned_message_save_does_not_advance_runtime_metadata() {
        let database = std::sync::Mutex::new(Database::open_in_memory().expect("Test database"));
        {
            let db = database.lock().expect("Lock database");
            db.create_dsh_session(session(None, None))
                .expect("Create owned session");
            db.conn.execute_batch("CREATE TRIGGER fail_dsh_message BEFORE INSERT ON dsh_messages BEGIN SELECT RAISE(ABORT,'synthetic transcript failure'); END;").expect("Install failure fixture");
        }
        let payload = public_message_payload("sdk-session-test", "message-1");
        let message = parse_dsh_message("session.event", &payload).expect("Public model text");
        let event = sanitize_dsh_event("runtime-a", 1, "session.event", &payload);
        assert!(persist_dsh_event(&database, &event, Some(&message)).is_err());
        {
            let db = database.lock().expect("Lock database");
            assert!(db
                .list_dsh_session_events("friday-session-test", 0, 20)
                .expect("Unadvanced metadata")
                .is_empty());
            db.conn
                .execute_batch("DROP TRIGGER fail_dsh_message;")
                .expect("Remove failure fixture");
        }
        persist_dsh_event(&database, &event, Some(&message)).expect("Retry saves original event");
        let db = database.lock().expect("Lock database");
        assert_eq!(
            db.list_dsh_messages("friday-session-test", None, 64)
                .expect("Saved message")
                .len(),
            1
        );
        assert_eq!(
            db.list_dsh_session_events("friday-session-test", 0, 20)
                .expect("Saved metadata")
                .len(),
            1
        );
    }

    #[test]
    fn session_commands_check_project_owner_and_current_captured_root() {
        let db = Database::open_in_memory().expect("Open test database");
        let root = std::env::temp_dir().join(format!("friday-dsh-root-{}", uuid::Uuid::now_v7()));
        let replacement =
            std::env::temp_dir().join(format!("friday-dsh-root-{}", uuid::Uuid::now_v7()));
        std::fs::create_dir_all(&root).expect("Create project root");
        std::fs::create_dir_all(&replacement).expect("Create replacement root");
        db.workspace_save(
            "project",
            &json!({"id":"dsh-project","name":"DSH test","rootPath":root.to_string_lossy()}),
        )
        .expect("Save project");
        let saved = db
            .create_dsh_session(session(Some("dsh-project"), root.to_str()))
            .expect("Create session");
        assert!(load_owned_session(&db, &saved.id, Some("dsh-project")).is_ok());
        assert!(load_owned_session(&db, &saved.id, Some("other-project")).is_err());
        assert!(session_working_directory(
            &db,
            &saved,
            Some("dsh-project"),
            &root.to_string_lossy(),
        )
        .is_ok());

        db.workspace_save(
            "project",
            &json!({"id":"dsh-project","name":"DSH test","rootPath":replacement.to_string_lossy()}),
        )
        .expect("Change project root");
        assert!(session_working_directory(
            &db,
            &saved,
            Some("dsh-project"),
            &replacement.to_string_lossy(),
        )
        .is_err());
        std::fs::remove_dir_all(root).expect("Remove original project root");
        std::fs::remove_dir_all(replacement).expect("Remove replacement project root");
    }

    #[cfg(windows)]
    mod schedule_sdk_admission_regressions {
        use super::*;
        use crate::harness_schedule_types::*;
        use crate::scheduler::harness::HarnessScheduleAdmission;
        use std::future::Future;
        use std::pin::Pin;
        use std::task::Poll;

        struct Fixture {
            manager: DshManager,
            state: Arc<ProcessState>,
            target: HarnessSessionTarget,
            ticket: HarnessScheduleAdmission,
        }

        impl Fixture {
            async fn new() -> Self {
                let db = Database::open_in_memory().expect("Isolated native database");
                let settings = json!({
                    "version":2,"revision":1,"activeProfileId":"schedule-fixture",
                    "profiles":[{"id":"schedule-fixture","name":"Schedule fixture",
                        "baseUrl":"http://127.0.0.1:18080/v1","model":"fixture/exact-model",
                        "lightModel":"fixture/exact-model","apiMode":"chat",
                        "hasKey":false,"fallback":false}],
                    "voice":{"profile":"schedule-fixture","endpoint":"http://127.0.0.1:8880/v1","style":"calm"},
                    "listening":{"enabled":false,"sensitivity":0.55},
                    "appearance":{"theme":"dark","reducedMotion":true},
                    "monitoring":{"previewLimit":2,"storageLimitGb":10.0},"dailySpendCapUsd":5.0
                });
                db.save_setting("desktop_settings_v2", &settings.to_string())
                    .expect("Save current native provider settings");
                let settings: crate::settings::DesktopSettings =
                    serde_json::from_value(settings).expect("Typed provider fixture");
                let identity = crate::dsh_provider::identity_for(&settings.profiles[0])
                    .expect("Use the real configured-provider identity");
                let context = HarnessScheduleContext {
                    runtime_config: None,
                    project_id: None,
                    root: None,
                    profile: crate::dsh_provider::UPSTREAM_PROFILE.into(),
                    provider: identity.profile_id.clone(),
                    model: identity.model.clone(),
                    provider_fingerprint: identity.fingerprint().expect("Provider fingerprint"),
                };
                db.create_dsh_session(DshSessionRecord {
                    runtime_config: None,
                    id: "schedule-sdk-native".into(),
                    sdk_session_id: "schedule-sdk-upstream".into(),
                    project_id: None,
                    root: None,
                    profile: context.profile.clone(),
                    provider: context.provider.clone(),
                    model: context.model.clone(),
                    provider_fingerprint: Some(context.provider_fingerprint.clone()),
                    name: "Schedule SDK fixture".into(),
                    status: DshSessionStatus::Idle,
                    created_at: 0,
                    updated_at: 0,
                    revision: 0,
                })
                .expect("Create the native bound destination");
                let manager = DshManager::new(Arc::new(std::sync::Mutex::new(db)));
                let mut state = inert_process(None).await;
                let original = Arc::get_mut(&mut state).expect("Unshared inert process fixture");
                original.runtime_id = "schedule-runtime-a".into();
                original.host_generation = "schedule-generation-a".into();
                original.turns = manager.turns.clone();
                original.provider_identity = identity;
                original.profile = context.profile.clone();
                original.alive.store(true, Ordering::Release);
                manager
                    .turns
                    .register_runtime(HarnessRuntimeOwner {
                        runtime_id: original.runtime_id.clone(),
                        host_generation: original.host_generation.clone(),
                    })
                    .expect("Register exact native process generation");
                *manager.state.lock().await = Some(state.clone());
                Self {
                    manager,
                    state,
                    target: HarnessSessionTarget {
                        session_id: "schedule-sdk-native".into(),
                        sdk_session_id: "schedule-sdk-upstream".into(),
                        context,
                    },
                    ticket: HarnessScheduleAdmission::test_ticket(),
                }
            }

            async fn capture(&self) -> HarnessScheduleRuntime {
                self.manager
                    .capture_schedule_runtime(&self.target.context, &self.ticket)
                    .await
                    .expect("Capture the exact current native runtime")
            }

            fn runs(&self, grouped: bool) -> Vec<HarnessScheduleRun> {
                let db = self.manager.database.lock().expect("Claim fixture scope");
                let ids: &[&str] = if grouped {
                    &["sdk-a", "sdk-b"]
                } else {
                    &["sdk-a"]
                };
                let claims = ids
                    .iter()
                    .map(|id| {
                        let record = db
                            .save_harness_schedule(&HarnessScheduleSave {
                                id: (*id).into(),
                                expected_revision: None,
                                definition: HarnessScheduleDefinition {
                                    schema_version: HARNESS_SCHEDULE_VERSION,
                                    title: format!("Original title {id}"),
                                    prompt: format!(
                                        "Original \"{id}\" request\n{{\"requests\":[]}} café"
                                    ),
                                    timing: HarnessTiming::Every {
                                        every_seconds: 3600,
                                    },
                                    destination: HarnessDestination::Session {
                                        target: self.target.clone(),
                                    },
                                    planner_identity: "fixture-planner".into(),
                                    normalized_rule: json!({"interval":3600}),
                                    start_when_idle: false,
                                    late_policy: HarnessLatePolicy::Coalesce,
                                },
                                enabled: true,
                                next_due_ms: Some(1000),
                                at_ms: 0,
                            })
                            .expect("Save an immutable test definition");
                        HarnessScheduleClaim {
                            automation_id: record.id,
                            expected_revision: record.revision,
                            expected_last_attempt_id: record.last_attempt_id,
                            trigger: HarnessScheduleTrigger::Scheduled {
                                decision: HarnessOccurrenceDecision {
                                    original_due_ms: 1000,
                                    occurrence_at_ms: 1000,
                                    next_due_ms: Some(3_601_000),
                                    coalesced_count: Some(0),
                                },
                            },
                            accepted_at_ms: 1000,
                        }
                    })
                    .collect::<Vec<_>>();
                db.claim_harness_schedule_group(&claims)
                    .expect("Claim one complete exact scope")
                    .runs
            }

            fn counts(&self) -> (i64, i64, i64) {
                let db = self.manager.database.lock().expect("Read durable effects");
                let count = |sql| {
                    db.conn
                        .query_row(sql, [], |row| row.get(0))
                        .expect("Count fixture effects")
                };
                (
                    count("SELECT COUNT(*) FROM harness_schedule_dispatch_frames"),
                    count("SELECT COUNT(*) FROM harness_turn_leases"),
                    count("SELECT COUNT(*) FROM harness_turn_facts"),
                )
            }

            fn lease(&self, key: &HarnessAttemptKey) -> HarnessSessionLease {
                let db = self
                    .manager
                    .database
                    .lock()
                    .expect("Read exact occurrence owner");
                let run = db
                    .get_harness_schedule_attempt(key)
                    .expect("Read exact run");
                db.get_harness_session_lease(
                    run.lease_id.as_deref().expect("Occurrence has a lease"),
                )
                .expect("Read original lease")
                .expect("Original lease is retained")
            }

            fn reserve(&self, runs: &[HarnessScheduleRun]) -> String {
                let prepared =
                    crate::harness_schedule_dispatch::prepare(runs).expect("Prepare exact scope");
                self.manager
                    .database
                    .lock()
                    .expect("Bind exact frame")
                    .bind_harness_dispatch_frame(
                        &prepared.keys,
                        crate::harness_schedule_dispatch::DISPATCH_FRAME_POLICY,
                        &prepared.sha256,
                    )
                    .expect("Persist the exact frame receipt");
                self.manager
                    .turns
                    .reserve_owned(
                        &self.state.runtime_id,
                        &self.target.sdk_session_id,
                        HarnessTurnOperation::Prompt,
                        HarnessTurnOrigin::Schedule,
                        &prepared.keys,
                    )
                    .expect("Reserve all original occurrence links")
            }

            async fn close(self) {
                close_inert(&self.state).await;
            }
        }

        async fn echo_fixture() -> (Fixture, tokio::process::ChildStdout) {
            let mut fixture = Fixture::new().await;
            *fixture.manager.state.lock().await = None;
            close_inert(&fixture.state).await;
            let mut child = Command::new("powershell.exe")
            .args([
                "-NoLogo", "-NoProfile", "-NonInteractive", "-Command",
                "[Console]::OpenStandardInput().CopyTo([Console]::OpenStandardOutput()); [Console]::OpenStandardOutput().Flush()",
            ])
            .current_dir(std::env::temp_dir())
            .creation_flags(0x08000000)
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .kill_on_drop(true)
            .spawn()
            .expect("Start an isolated raw-byte echo lifecycle fixture");
            let stdin = child.stdin.take().expect("Owned fixture input");
            let stdout = child.stdout.take().expect("Observed fixture output");
            let state = Arc::get_mut(&mut fixture.state)
                .expect("Only the fixture retains its original Arc");
            state.stdin = Arc::new(Mutex::new(stdin));
            state.child = Arc::new(Mutex::new(child));
            state.alive.store(true, Ordering::Release);
            state.initialized.store(true, Ordering::Release);
            state.stopping.store(false, Ordering::Release);
            *fixture.manager.state.lock().await = Some(fixture.state.clone());
            (fixture, stdout)
        }

        async fn close_inert(state: &Arc<ProcessState>) {
            state.alive.store(false, Ordering::Release);
            state.initialized.store(false, Ordering::Release);
            state.stopping.store(true, Ordering::Release);
            let mut child = state.child.lock().await;
            if child.try_wait().expect("Inspect fixture child").is_none() {
                child
                    .kill()
                    .await
                    .expect("Terminate only this inert fixture child");
            }
            child.wait().await.expect("Join the inert fixture child");
        }

        async fn pending_once<F: Future + ?Sized>(mut future: Pin<&mut F>) {
            std::future::poll_fn(|cx| {
                assert!(
                    future.as_mut().poll(cx).is_pending(),
                    "Expected the held native lock to block"
                );
                Poll::Ready(())
            })
            .await;
        }

        #[tokio::test]
        async fn captured_runtime_keeps_exact_arc_generation_context_and_directory_without_allocation(
        ) {
            let fixture = Fixture::new().await;
            let captured = fixture.capture().await;
            assert!(Arc::ptr_eq(&captured.state, &fixture.state));
            assert_eq!(
                captured.owner(),
                HarnessRuntimeOwner {
                    runtime_id: "schedule-runtime-a".into(),
                    host_generation: "schedule-generation-a".into(),
                }
            );
            assert_eq!(captured.context, fixture.target.context);
            assert_eq!(
                Path::new(&captured.directory)
                    .canonicalize()
                    .expect("Captured root"),
                Path::new(&fixture.state.personal_cwd)
                    .canonicalize()
                    .expect("Original personal root")
            );
            assert_eq!(fixture.counts(), (0, 0, 0));
            assert_eq!(
                fixture
                    .manager
                    .database
                    .lock()
                    .expect("Read sessions")
                    .list_dsh_sessions(None, 500)
                    .expect("No allocated session")
                    .len(),
                1
            );
            fixture.close().await;
        }

        #[tokio::test]
        async fn stopped_original_capture_cannot_redirect_to_a_replacement_process() {
            let fixture = Fixture::new().await;
            let captured = fixture.capture().await;
            let runs = fixture.runs(false);
            let mut replacement = inert_process(None).await;
            let value = Arc::get_mut(&mut replacement).expect("Unshared replacement fixture");
            value.runtime_id = "schedule-runtime-b".into();
            value.host_generation = "schedule-generation-b".into();
            value.provider_identity = fixture.state.provider_identity.clone();
            value.alive.store(true, Ordering::Release);
            fixture.state.stopping.store(true, Ordering::Release);
            *fixture.manager.state.lock().await = Some(replacement.clone());
            assert!(fixture
                .manager
                .dispatch_schedule(&captured, &[runs[0].key.clone()], &fixture.ticket)
                .await
                .is_err());
            assert!(Arc::ptr_eq(&captured.state, &fixture.state));
            assert_eq!(*replacement.next_id.lock().await, 1);
            assert!(replacement.pending.lock().await.is_empty());
            assert_eq!(fixture.counts(), (0, 0, 0));
            close_inert(&replacement).await;
            fixture.close().await;
        }

        #[tokio::test]
        async fn capture_and_dispatch_reject_current_provider_endpoint_model_and_api_drift() {
            for (field, value) in [
                ("baseUrl", json!("http://127.0.0.1:18081/v1")),
                ("model", json!("fixture/another-model")),
                ("apiMode", json!("responses")),
            ] {
                let fixture = Fixture::new().await;
                let captured = fixture.capture().await;
                let runs = fixture.runs(false);
                {
                    let db = fixture
                        .manager
                        .database
                        .lock()
                        .expect("Change only fixture settings");
                    let mut raw: Value = serde_json::from_str(
                        &db.get_setting("desktop_settings_v2")
                            .expect("Read settings")
                            .expect("Saved settings"),
                    )
                    .expect("Decode settings");
                    raw["profiles"][0][field] = value;
                    db.save_setting("desktop_settings_v2", &raw.to_string())
                        .expect("Persist provider drift");
                }
                assert!(
                    fixture
                        .manager
                        .capture_schedule_runtime(&fixture.target.context, &fixture.ticket)
                        .await
                        .is_err(),
                    "Capture accepted changed {field}"
                );
                assert!(
                    fixture
                        .manager
                        .dispatch_schedule(&captured, &[runs[0].key.clone()], &fixture.ticket)
                        .await
                        .is_err(),
                    "Dispatch accepted changed {field}"
                );
                assert_eq!(fixture.counts(), (0, 0, 0));
                assert_eq!(*fixture.state.next_id.lock().await, 1);
                fixture.close().await;
            }
        }

        #[tokio::test]
        async fn capture_refuses_each_mismatched_runtime_context_component() {
            let fixture = Fixture::new().await;
            for field in ["profile", "provider", "model", "fingerprint"] {
                let mut context = fixture.target.context.clone();
                match field {
                    "profile" => context.profile = "another-profile".into(),
                    "provider" => context.provider = "another-provider".into(),
                    "model" => context.model = "another-model".into(),
                    "fingerprint" => context.provider_fingerprint = "b".repeat(64),
                    _ => unreachable!("Fixed fixture cases"),
                }
                assert!(fixture
                    .manager
                    .capture_schedule_runtime(&context, &fixture.ticket)
                    .await
                    .is_err());
            }
            assert_eq!(fixture.counts(), (0, 0, 0));
            fixture.close().await;
        }

        #[tokio::test]
        async fn dispatch_rechecks_archived_removed_and_rebound_native_destinations_before_frame_or_lease(
        ) {
            for sql in [
            "UPDATE dsh_sessions SET status='archived' WHERE id='schedule-sdk-native'",
            "UPDATE dsh_sessions SET sdk_session_id='replacement-sdk' WHERE id='schedule-sdk-native'",
            "UPDATE dsh_sessions SET model='replacement-model' WHERE id='schedule-sdk-native'",
            "UPDATE dsh_sessions SET provider_fingerprint=printf('%064d',0) WHERE id='schedule-sdk-native'",
            "DELETE FROM dsh_sessions WHERE id='schedule-sdk-native'",
        ] {
            let fixture = Fixture::new().await;
            let captured = fixture.capture().await;
            let runs = fixture.runs(false);
            fixture.manager.database.lock().expect("Edit isolated destination")
                .conn.execute_batch(sql).expect("Apply one destination mutation");
            assert!(fixture.manager.dispatch_schedule(&captured, &[runs[0].key.clone()], &fixture.ticket)
                .await.is_err(), "Dispatch accepted native target drift: {sql}");
            assert_eq!(fixture.counts(), (0, 0, 0));
            assert_eq!(*fixture.state.next_id.lock().await, 1);
            fixture.close().await;
        }
        }

        #[tokio::test]
        async fn captured_project_root_is_revalidated_and_cannot_follow_a_moved_project() {
            let mut fixture = Fixture::new().await;
            let root =
                std::env::temp_dir().join(format!("friday-schedule-sdk-{}", uuid::Uuid::now_v7()));
            let moved = std::env::temp_dir().join(format!(
                "friday-schedule-sdk-moved-{}",
                uuid::Uuid::now_v7()
            ));
            std::fs::create_dir(&root).expect("Create original isolated root");
            std::fs::create_dir(&moved).expect("Create moved isolated root");
            let root = root.canonicalize().expect("Canonical original root");
            let moved = moved.canonicalize().expect("Canonical moved root");
            fixture.target.context.project_id = Some("schedule-project".into());
            fixture.target.context.root = Some(root.to_string_lossy().into_owned());
            {
                let db = fixture
                    .manager
                    .database
                    .lock()
                    .expect("Create isolated project binding");
                db.workspace_save(
                    "project",
                    &json!({"id":"schedule-project","name":"Fixture","rootPath":root}),
                )
                .expect("Save original project");
                db.conn
                    .execute(
                        "UPDATE dsh_sessions SET project_id=?1,root=?2 WHERE id=?3",
                        rusqlite::params![
                            fixture.target.context.project_id,
                            fixture.target.context.root,
                            fixture.target.session_id
                        ],
                    )
                    .expect("Set initial immutable project fixture");
            }
            let captured = fixture.capture().await;
            let runs = fixture.runs(false);
            fixture
                .manager
                .database
                .lock()
                .expect("Move isolated project")
                .workspace_save(
                    "project",
                    &json!({"id":"schedule-project","name":"Fixture","rootPath":moved}),
                )
                .expect("Save current moved root");
            assert!(fixture
                .manager
                .capture_schedule_runtime(&fixture.target.context, &fixture.ticket)
                .await
                .is_err());
            assert!(fixture
                .manager
                .dispatch_schedule(&captured, &[runs[0].key.clone()], &fixture.ticket)
                .await
                .is_err());
            assert_eq!(fixture.counts(), (0, 0, 0));
            fixture.close().await;
            std::fs::remove_dir(root).expect("Remove only the empty original fixture root");
            std::fs::remove_dir(moved).expect("Remove only the empty moved fixture root");
        }

        #[tokio::test]
        async fn grouped_dispatch_rejects_partial_duplicate_and_replaced_keys_without_any_partial_lease(
        ) {
            for shape in ["partial", "duplicate", "replaced"] {
                let fixture = Fixture::new().await;
                let captured = fixture.capture().await;
                let runs = fixture.runs(true);
                let mut keys = runs.iter().map(|run| run.key.clone()).collect::<Vec<_>>();
                match shape {
                    "partial" => {
                        keys.pop();
                    }
                    "duplicate" => keys[1] = keys[0].clone(),
                    "replaced" => keys[1].snapshot_sha256 = "b".repeat(64),
                    _ => unreachable!("Fixed exact-scope cases"),
                }
                assert!(fixture
                    .manager
                    .dispatch_schedule(&captured, &keys, &fixture.ticket)
                    .await
                    .is_err());
                assert_eq!(fixture.counts(), (0, 0, 0));
                assert_eq!(*fixture.state.next_id.lock().await, 1);
                fixture.close().await;
            }
        }

        #[tokio::test]
        async fn reordered_complete_group_binds_canonical_hash_and_reserves_every_original_member()
        {
            let fixture = Fixture::new().await;
            let captured = fixture.capture().await;
            let runs = fixture.runs(true);
            let expected =
                crate::harness_schedule_dispatch::prepare(&runs).expect("Canonical original frame");
            let keys = runs
                .iter()
                .rev()
                .map(|run| run.key.clone())
                .collect::<Vec<_>>();
            fixture.manager.database.lock().expect("Inject a prewire marker fault").conn.execute_batch(
            "CREATE TRIGGER refuse_sdk_marker BEFORE UPDATE ON harness_turn_leases BEGIN SELECT RAISE(ABORT,'fixture marker refused'); END;"
        ).expect("Prevent every marker/cleanup update, leaving the original reservation");
            assert!(fixture
                .manager
                .dispatch_schedule(&captured, &keys, &fixture.ticket)
                .await
                .is_err());
            assert_eq!(fixture.counts(), (1, 1, 0));
            let lease = fixture.lease(&runs[0].key);
            assert_eq!(lease.attempts, expected.keys);
            assert_eq!(lease.key.owner, captured.owner());
            assert_eq!(lease.key.target, expected.target);
            assert!(!lease.effect_seen);
            assert_eq!(lease.stage, None);
            assert_eq!(lease.ownership, HarnessLeaseOwnership::Reserved);
            let (policy, hash, frame_keys): (String, String, String) = fixture
            .manager
            .database
            .lock()
            .expect("Read bound frame")
            .conn
            .query_row(
                "SELECT policy,frame_sha256,member_keys_json FROM harness_schedule_dispatch_frames",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .expect("Exactly one bound complete frame");
            assert_eq!(
                policy,
                crate::harness_schedule_dispatch::DISPATCH_FRAME_POLICY
            );
            assert_eq!(hash, expected.sha256);
            assert_eq!(
                serde_json::from_str::<Vec<HarnessAttemptKey>>(&frame_keys)
                    .expect("Decode exact keys"),
                expected.keys
            );
            assert!(fixture.state.pending.lock().await.is_empty());
            fixture.close().await;
        }

        #[tokio::test]
        async fn stale_epoch_cannot_capture_or_bind_or_reserve_or_allocate_an_rpc() {
            let fixture = Fixture::new().await;
            let captured = fixture.capture().await;
            let runs = fixture.runs(false);
            fixture.ticket.test_seal();
            assert!(fixture
                .manager
                .capture_schedule_runtime(&fixture.target.context, &fixture.ticket)
                .await
                .is_err());
            assert!(fixture
                .manager
                .dispatch_schedule(&captured, &[runs[0].key.clone()], &fixture.ticket)
                .await
                .is_err());
            assert_eq!(fixture.counts(), (0, 0, 0));
            assert_eq!(*fixture.state.next_id.lock().await, 1);
            fixture.close().await;
        }

        async fn stop_while_request_lock_is_awaited(block_pending: bool) {
            let fixture = Fixture::new().await;
            let captured = fixture.capture().await;
            let runs = fixture.runs(false);
            let keys = vec![runs[0].key.clone()];
            let next = if block_pending {
                None
            } else {
                Some(fixture.state.next_id.lock().await)
            };
            let pending = if block_pending {
                Some(fixture.state.pending.lock().await)
            } else {
                None
            };
            // Even a wrongly admitted request cannot touch the pipe while this is held.
            let stdin = fixture.state.stdin.lock().await;
            let mut dispatch = Box::pin(fixture.manager.dispatch_schedule(
                &captured,
                &keys,
                &fixture.ticket,
            ));
            pending_once(dispatch.as_mut()).await;
            assert_eq!(fixture.counts(), (1, 1, 0));
            fixture.ticket.test_seal();
            drop(next);
            drop(pending);
            let result = std::future::poll_fn(|cx| match dispatch.as_mut().poll(cx) {
                Poll::Ready(result) => Poll::Ready(result),
                Poll::Pending => {
                    panic!("A stopped pre-marker request reached the blocked transport")
                }
            })
            .await;
            assert!(result.is_err());
            drop(dispatch);
            let lease = fixture.lease(&runs[0].key);
            assert!(!lease.effect_seen);
            assert_eq!(lease.stage, None);
            assert_eq!(fixture.counts().2, 0);
            assert!(fixture.state.pending.lock().await.is_empty());
            drop(stdin);
            fixture.close().await;
        }

        #[tokio::test]
        async fn stop_wins_before_cwd_marker_even_after_request_id_lock_wait() {
            stop_while_request_lock_is_awaited(false).await;
        }

        #[tokio::test]
        async fn stop_wins_before_cwd_marker_even_after_pending_map_lock_wait() {
            stop_while_request_lock_is_awaited(true).await;
        }

        #[tokio::test]
        async fn prompt_before_rpc_winner_keeps_exact_ownership_after_epoch_stop_and_waiter_loss() {
            let fixture = Fixture::new().await;
            let captured = fixture.capture().await;
            let runs = fixture.runs(false);
            let turn_id = fixture.reserve(&runs);
            let stdin = fixture.state.stdin.lock().await;
            let mut request = Box::pin(fixture.manager.request_admitted_on(&fixture.state, "session/prompt",
            json!({"sessionId":fixture.target.sdk_session_id,"contentBlocks":[{"type":"text","text":"Original request"}]}),
            Some((&turn_id, HarnessRpcStage::Prompt)), Some(&fixture.ticket)));
            pending_once(request.as_mut()).await;
            let marked = fixture.lease(&runs[0].key);
            assert!(marked.effect_seen);
            assert_eq!(marked.stage, Some(HarnessRpcStage::Prompt));
            assert_eq!(marked.ownership, HarnessLeaseOwnership::EffectivePending);
            fixture.ticket.test_seal();
            drop(request); // Dropped waiter is not a joined native-runtime proof.
            drop(stdin);
            fixture
                .manager
                .turns
                .request_schedule_stop(&runs[0].key, chrono::Utc::now().timestamp_millis())
                .expect("Persist exact Stop ownership");
            let retained = fixture.lease(&runs[0].key);
            assert_eq!(retained.key.owner, captured.owner());
            assert_eq!(retained.ownership, HarnessLeaseOwnership::Stopping);
            assert!(fixture
                .manager
                .turns
                .fail_owned_before_submit(
                    &fixture.state.runtime_id,
                    &fixture.target.sdk_session_id,
                    &turn_id
                )
                .is_err());
            assert!(!fixture
                .manager
                .schedule_target_idle(&captured, Some(&fixture.target))
                .expect("Owned session is busy"));
            assert!(fixture
                .manager
                .turns
                .runtime_joined(&fixture.state.runtime_id, "replacement-generation")
                .is_err());
            assert_ne!(
                fixture.lease(&runs[0].key).ownership,
                HarnessLeaseOwnership::Released
            );
            close_inert(&fixture.state).await;
            fixture
                .manager
                .turns
                .runtime_joined(&fixture.state.runtime_id, &fixture.state.host_generation)
                .expect("Release only after exact original runtime joined");
            assert_eq!(
                fixture.lease(&runs[0].key).ownership,
                HarnessLeaseOwnership::Released
            );
            let retained = fixture
                .manager
                .database
                .lock()
                .expect("Read joined occurrence")
                .get_harness_schedule_attempt(&runs[0].key)
                .expect("Retain original receipt");
            assert!(
                crate::harness_schedule_dispatch::prepare(&[retained]).is_err(),
                "Joined cleanup must not make an original effective occurrence replayable"
            );
            fixture.close().await;
        }

        #[tokio::test]
        async fn prompt_marked_before_stop_emits_zero_bytes_after_waiting_for_stdin() {
            use tokio::io::AsyncReadExt;

            let (fixture, mut stdout) = echo_fixture().await;
            let captured = fixture.capture().await;
            let runs = fixture.runs(false);
            let turn_id = fixture.reserve(&runs);
            let stdin = fixture.state.stdin.lock().await;
            let mut request = Box::pin(fixture.manager.request_admitted_on(
            &fixture.state, "session/prompt",
            json!({"sessionId":fixture.target.sdk_session_id,"contentBlocks":[{"type":"text","text":"Must never be emitted after Stop"}]}),
            Some((&turn_id, HarnessRpcStage::Prompt)), Some(&fixture.ticket),
        ));
            pending_once(request.as_mut()).await;
            let before_stop = fixture.lease(&runs[0].key);
            assert!(before_stop.effect_seen);
            assert_eq!(before_stop.stage, Some(HarnessRpcStage::Prompt));
            assert_eq!(before_stop.key.owner, captured.owner());
            assert_eq!(
                before_stop.ownership,
                HarnessLeaseOwnership::EffectivePending
            );

            fixture.ticket.test_seal();
            drop(stdin);
            let result = timeout(Duration::from_secs(2), request.as_mut())
                .await
                .expect("A sealed schedule must finish before waiting for an RPC ACK");
            assert!(result.is_err());
            drop(request);
            assert!(fixture.state.pending.lock().await.is_empty());
            let retained = fixture.lease(&runs[0].key);
            assert!(
                retained.effect_seen,
                "Conservative durable ownership survives rejected transport"
            );
            assert_ne!(retained.ownership, HarnessLeaseOwnership::Released);

            // Tokio's Windows ChildStdin shutdown is a no-op. Drop the actual
            // final input handle to deliver EOF, after removing only this fixture's
            // manager/capture references. No replacement process is introduced.
            drop(captured);
            *fixture.manager.state.lock().await = None;
            let state = match Arc::try_unwrap(fixture.state) {
                Ok(state) => state,
                Err(_) => panic!("No other owner may retain this isolated fixture state"),
            };
            assert_eq!(Arc::strong_count(&state.stdin), 1);
            drop(state.stdin);
            let emitted = timeout(Duration::from_secs(5), async {
                state
                    .child
                    .lock()
                    .await
                    .wait()
                    .await
                    .expect("Join the exact raw echo fixture before reading final bytes");
                let mut bytes = Vec::new();
                stdout
                    .read_to_end(&mut bytes)
                    .await
                    .expect("Read every emitted byte");
                bytes
            })
            .await
            .expect("The closed inert echo fixture must terminate");
            assert!(
                emitted.is_empty(),
                "Stopped scheduled prompt wrote bytes: {emitted:?}"
            );
            state.alive.store(false, Ordering::Release);
            fixture
                .manager
                .turns
                .begin_runtime_stop(&state.runtime_id)
                .expect("Retain exact stopped ownership");
            fixture
                .manager
                .turns
                .runtime_joined(&state.runtime_id, &state.host_generation)
                .expect("Release only after the echo child actually joined");
            assert_eq!(
                fixture
                    .manager
                    .database
                    .lock()
                    .expect("Read exact joined lease")
                    .get_harness_session_lease(&before_stop.key.lease_id)
                    .expect("Read original owner")
                    .expect("Retain original owner")
                    .ownership,
                HarnessLeaseOwnership::Released
            );
        }

        #[tokio::test]
        async fn scoped_prompt_emits_zero_bytes_when_provider_or_archive_changes_while_stdin_is_held(
        ) {
            use tokio::io::AsyncReadExt;

            for mutation in ["provider", "archive"] {
                let (fixture, mut stdout) = echo_fixture().await;
                let captured = fixture.capture().await;
                let runs = fixture.runs(false);
                let turn_id = fixture.reserve(&runs);
                let stdin = fixture.state.stdin.lock().await;
                let mut request = Box::pin(fixture.manager.request_admitted_scoped_on(
                    &fixture.state,
                    "session/prompt",
                    json!({
                        "sessionId": fixture.target.sdk_session_id,
                        "contentBlocks": [{"type":"text","text":"Must not escape a stale target"}]
                    }),
                    Some((&turn_id, HarnessRpcStage::Prompt)),
                    Some(&fixture.ticket),
                    Some(&fixture.target),
                ));
                pending_once(request.as_mut()).await;
                let before_drift = fixture.lease(&runs[0].key);
                assert!(before_drift.effect_seen);
                assert_eq!(before_drift.stage, Some(HarnessRpcStage::Prompt));
                assert_eq!(before_drift.key.owner, captured.owner());
                assert_eq!(
                    before_drift.ownership,
                    HarnessLeaseOwnership::EffectivePending
                );
                assert_eq!(fixture.state.pending.lock().await.len(), 1);
                {
                    let db = fixture
                        .manager
                        .database
                        .lock()
                        .expect("Mutate only the isolated fixture while stdin remains held");
                    match mutation {
                        "provider" => {
                            let mut settings: Value = serde_json::from_str(
                                &db.get_setting("desktop_settings_v2")
                                    .expect("Read fixture settings")
                                    .expect("Fixture settings exist"),
                            )
                            .expect("Decode fixture settings");
                            settings["profiles"][0]["baseUrl"] = json!("http://127.0.0.1:18081/v1");
                            db.save_setting("desktop_settings_v2", &settings.to_string())
                                .expect("Change current provider identity after the Prompt marker");
                        }
                        "archive" => {
                            assert_eq!(
                                db.conn
                                    .execute(
                                        "UPDATE dsh_sessions SET status='archived' WHERE id=?1",
                                        [&fixture.target.session_id],
                                    )
                                    .expect("Archive the exact target after the Prompt marker"),
                                1
                            );
                        }
                        _ => unreachable!("Fixed drift cases"),
                    }
                }
                fixture
                    .ticket
                    .commit(|| Ok(()))
                    .expect("No Stop seals this regression's admission ticket");
                assert!(fixture.state.alive.load(Ordering::Acquire));
                drop(stdin);
                let result = timeout(Duration::from_secs(2), request.as_mut())
                    .await
                    .expect("Target drift must reject the write before an RPC ACK wait");
                assert!(result.is_err(), "Queued prompt accepted {mutation} drift");
                drop(request);
                assert!(fixture.state.pending.lock().await.is_empty());
                let retained = fixture.lease(&runs[0].key);
                assert!(retained.effect_seen);
                assert_eq!(retained.key, before_drift.key);
                assert_ne!(retained.ownership, HarnessLeaseOwnership::Released);

                // Windows ChildStdin::shutdown is a no-op. Deliver actual EOF by
                // dropping the final input handle after removing only this fixture's
                // manager/capture references; then join and drain its real raw echo.
                drop(captured);
                *fixture.manager.state.lock().await = None;
                let state = match Arc::try_unwrap(fixture.state) {
                    Ok(state) => state,
                    Err(_) => panic!("No other owner may retain this isolated fixture state"),
                };
                assert_eq!(Arc::strong_count(&state.stdin), 1);
                drop(state.stdin);
                let emitted = timeout(Duration::from_secs(5), async {
                    state
                        .child
                        .lock()
                        .await
                        .wait()
                        .await
                        .expect("Join the exact echo fixture before reading its final bytes");
                    let mut bytes = Vec::new();
                    stdout
                        .read_to_end(&mut bytes)
                        .await
                        .expect("Read all real emitted bytes");
                    bytes
                })
                .await
                .expect("Dropping the final echo input must deliver EOF and terminate");
                assert!(
                    emitted.is_empty(),
                    "Queued prompt emitted bytes after {mutation} drift: {emitted:?}"
                );
                state.alive.store(false, Ordering::Release);
                fixture
                    .manager
                    .turns
                    .begin_runtime_stop(&state.runtime_id)
                    .expect("Retain the exact original ownership before cleanup");
                fixture
                    .manager
                    .turns
                    .runtime_joined(&state.runtime_id, &state.host_generation)
                    .expect("Release ownership only after the actual echo child joined");
                assert_eq!(
                    fixture
                        .manager
                        .database
                        .lock()
                        .expect("Read the joined original lease")
                        .get_harness_session_lease(&before_drift.key.lease_id)
                        .expect("Read the exact retained owner")
                        .expect("Original lease still exists")
                        .ownership,
                    HarnessLeaseOwnership::Released
                );
            }
        }

        #[tokio::test]
        async fn older_generation_durable_owner_is_busy_even_for_a_fresh_tracker_without_a_cached_reservation(
        ) {
            let fixture = Fixture::new().await;
            let runs = fixture.runs(false);
            let turn_id = fixture.reserve(&runs);
            fixture
                .manager
                .turns
                .before_owned_rpc(
                    &fixture.state.runtime_id,
                    &turn_id,
                    HarnessRpcStage::Prompt,
                    7,
                )
                .expect("Persist possible original submission");
            let uncertainty = fixture
                .manager
                .turns
                .mark_owned_uncertain(
                    &fixture.state.runtime_id,
                    &fixture.target.sdk_session_id,
                    &turn_id,
                )
                .expect_err("Quarantine must refuse effective work until joined recovery");
            assert!(uncertainty.contains("requires joined recovery"));
            let held = fixture.lease(&runs[0].key);
            assert_eq!(held.ownership, HarnessLeaseOwnership::Quarantined);
            assert_eq!(held.key.owner.runtime_id, fixture.state.runtime_id);
            assert_eq!(
                held.key.owner.host_generation,
                fixture.state.host_generation
            );
            assert!(held.effect_seen);
            let replacement = DshTurnTracker::with_database(fixture.manager.database.clone());
            let owner = HarnessRuntimeOwner {
                runtime_id: "replacement-runtime".into(),
                host_generation: "replacement-generation".into(),
            };
            replacement
                .register_runtime(owner.clone())
                .expect("Register a different original process");
            assert!(!replacement
                .schedule_session_idle(&owner, &fixture.target)
                .expect("Read cross-generation durable ownership"));
            assert!(replacement
                .reserve_owned(
                    &owner.runtime_id,
                    &fixture.target.sdk_session_id,
                    HarnessTurnOperation::Prompt,
                    HarnessTurnOrigin::Interactive,
                    &[]
                )
                .is_err());
            assert_eq!(
                fixture.lease(&runs[0].key).ownership,
                HarnessLeaseOwnership::Quarantined
            );
            fixture.close().await;
        }
    }
}

#[cfg(test)]
mod runtime_config_tests {
    use super::*;

    #[test]
    fn saved_runtime_config_must_match_even_if_the_fingerprint_was_copied() {
        let policy = crate::dsh_provider::DshRuntimeConfig { context_window_tokens: 65_536, ..Default::default() };
        let identity = DshProviderIdentity {
            composition_version: crate::dsh_provider::COMPOSITION_VERSION,
            profile_id: "custom-budget-test".into(), provider: crate::dsh_provider::PROVIDER_ROUTE.into(),
            model: "exact-model".into(), api_mode: "chat".into(),
            endpoint: "http://127.0.0.1:8000/v1/chat/completions".into(),
            request_header_names: Vec::new(), runtime_config: Some(policy.clone()),
        };
        let mut saved = DshSessionRecord {
            id: "saved".into(), sdk_session_id: "sdk-saved".into(), project_id: None, root: None,
            profile: crate::dsh_provider::UPSTREAM_PROFILE.into(), provider: identity.profile_id.clone(),
            model: identity.model.clone(), provider_fingerprint: Some(identity.fingerprint().expect("Custom fingerprint")),
            name: "Saved conversation".into(), status: DshSessionStatus::Created,
            created_at: 0, updated_at: 0, revision: 1, runtime_config: Some(policy),
        };
        assert!(validate_session_provider(&saved, &identity).is_ok());
        saved.runtime_config = None;
        assert!(validate_session_provider(&saved, &identity).is_err());
    }
}
