//! Private loopback transport for FRIDAY-owned Harness tools. The bearer lives
//! only in the native process and child environment, never profile files or IPC.

use crate::dsh_host_actions::foreground::ForegroundCleanup;
use crate::dsh_host_actions::jobs::DshJobCleanup;
use crate::dsh_host_actions::goals::{GoalAction, GoalAdmission, GoalClaim, GoalCommit, GoalObserve, GoalPrepare, GoalSettle};
use crate::dsh_host_actions::goals::input::{InputBindClaim, InputDispatchResult, InputClaimed, InputCloseRequest, InputClosed};
use crate::dsh_host_actions::{DshControlCompletion, DshHostActions};
use crate::dsh_host_actions::work_context::{DshContextPrepare, DshContextCommit};
use serde::Deserialize;
use serde_json::{json, Value};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::process::Command;
use tokio::sync::{watch, Mutex, Semaphore};
use tokio::task::{JoinHandle, JoinSet};
use tokio::time::{timeout, Duration};

const HEADER_LIMIT: usize = 8 * 1024;
const BODY_LIMIT: usize = 64 * 1024;
const RESPONSE_LIMIT: usize = 512 * 1024;
const PLUGIN: &str = include_str!("dsh_host_plugin.mjs");
// The pinned 0.2.2rc2 runtime rewrites cordis.yml to these exact bytes on boot.
// Keep the installer and the runtime in agreement without accepting edited config.
const PROFILE_ROOT_CONFIG: &str = concat!(
    "# dsh profile root — an empty entry list. The tree is composed as patches:\n",
    "# each bundle in package.json's dsh.profile.bundles, then cordis.patch.yml, then any\n",
    "# --patch overlays. Edit cordis.patch.yml, not this file.\n",
    "[]\n",
);

pub struct DshHostServer {
    endpoint: String,
    token: String,
    stop: watch::Sender<bool>,
    task: Mutex<Option<JoinHandle<()>>>,
    actions: Arc<DshHostActions>,
    runtime_id: String,
    generation: String,
    foreground_cleanup: ForegroundCleanup,
    job_cleanup: Arc<Mutex<Option<DshJobCleanup>>>,
}

impl DshHostServer {
    pub async fn start(
        actions: Arc<DshHostActions>,
        runtime_id: String,
        generation: String,
    ) -> Result<Self, String> {
        // Native lifecycle fixes identity before either listener or child task.
        let foreground_cleanup = actions.foreground_cleanup_scope(&runtime_id, &generation)?;
        let cleanup_runtime_id = runtime_id.clone();
        let listener = TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0))
            .await
            .map_err(|_| "Cannot reserve FRIDAY's private Harness action connection")?;
        let address = listener
            .local_addr()
            .map_err(|_| "Cannot inspect the Harness action connection")?;
        let host = address.to_string();
        let endpoint = format!("http://{host}");
        let token = secure_token()?;
        let expected_token = token.clone();
        let (stop, mut stopped) = watch::channel(false);
        let cleanup_actions = actions.clone();
        let job_cleanup = Arc::new(Mutex::new(None));
        let connection_cleanup = job_cleanup.clone();
        let task = tokio::spawn(async move {
            let slots = Arc::new(Semaphore::new(8));
            let control_polls = Arc::new(Semaphore::new(1));
            let goal_polls = Arc::new(Semaphore::new(1));
            let input_polls = Arc::new(Semaphore::new(1));
            let mut connections = JoinSet::new();
            loop {
                tokio::select! {
                    biased;
                    _ = stopped.changed() => break,
                    Some(_) = connections.join_next(), if !connections.is_empty() => {},
                    accepted = listener.accept() => {
                        let Ok((mut stream, peer)) = accepted else { break; };
                        if !peer.ip().is_loopback() { continue; }
                        let Ok(slot) = slots.clone().try_acquire_owned() else {
                            let _ = timeout(Duration::from_millis(200), respond(&mut stream, 429, json!({"error":"Too many Harness host requests are waiting"}))).await;
                            continue;
                        };
                        let actions = actions.clone();
                        let runtime_id = runtime_id.clone();
                        let host = host.clone();
                        let token = expected_token.clone();
                        let cancelled = stopped.clone();
                        let control_polls = control_polls.clone();
                        let goal_polls = goal_polls.clone();
                        let input_polls = input_polls.clone();
                        let job_cleanup = connection_cleanup.clone();
                        connections.spawn(async move {
                            let _slot = slot;
                            serve(stream, &host, &token, actions, &runtime_id, cancelled, control_polls, goal_polls, input_polls, job_cleanup).await;
                        });
                    }
                }
            }
            // The owning manager deactivates this runtime before stopping its server.
            // Each connection also observes this signal and cancels its exact call.
            while let Some(_) = connections.join_next().await {}
        });
        Ok(Self {
            endpoint,
            token,
            stop,
            task: Mutex::new(Some(task)),
            actions: cleanup_actions,
            runtime_id: cleanup_runtime_id,
            generation,
            foreground_cleanup,
            job_cleanup,
        })
    }

    pub fn configure_command(&self, command: &mut Command) {
        command
            .env("FRIDAY_DSH_HOST_URL", &self.endpoint)
            .env("FRIDAY_DSH_HOST_TOKEN", &self.token);
    }

    /// The bridge retains cleanup-only native authority after admission is
    /// revoked. A deadline never substitutes for a durable process join.
    pub async fn wait_jobs_settled(&self, limit: Duration) -> Result<(), String> {
        // Absence of a background job request says nothing about generic work.
        // Both barriers use immutable native identity and retain failed joins.
        let (foreground, jobs) = tokio::join!(
            self.actions
                .foreground_wait_cleanup_settled(&self.foreground_cleanup, limit),
            self.actions
                .job_wait_settled(&self.runtime_id, &self.generation, limit),
        );
        match (foreground, jobs) {
            (Ok(()), Ok(())) => Ok(()),
            (Err(error), Ok(())) | (Ok(()), Err(error)) => Err(error),
            (Err(foreground), Err(jobs)) => Err(format!("{foreground}; {jobs}")),
        }
    }

    pub async fn shutdown(&self) {
        self.stop.send_replace(true);
        if let Some(mut task) = self.task.lock().await.take() {
            if timeout(Duration::from_secs(5), &mut task).await.is_err() {
                task.abort();
            }
        }
    }
}

impl Drop for DshHostServer {
    fn drop(&mut self) {
        self.stop.send_replace(true);
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ToolListRequest {
    sdk_session_id: String,
    call_id: String,
    query: String,
    offset: usize,
    limit: usize,
    #[serde(default)]
    member_binding_id: Option<String>,
    #[serde(default)]
    root_sdk_session_id: Option<String>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ActionRequest {
    sdk_session_id: String,
    call_id: String,
    tool: String,
    args: Value,
    #[serde(default)]
    member_binding_id: Option<String>,
    #[serde(default)]
    root_sdk_session_id: Option<String>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct JobPrepareRequest {
    sdk_session_id: String,
    call_id: String,
    label: String,
    args: Value,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct JobIdentityRequest {
    sdk_session_id: String,
    job_id: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct JobBindRequest {
    sdk_session_id: String,
    job_id: String,
    upstream_job_id: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct JobReadRequest {
    sdk_session_id: String,
    job_id: String,
    after: u64,
    limit: usize,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct CancelRequest {
    sdk_session_id: String,
    call_id: String,
    #[serde(default)]
    member_binding_id: Option<String>,
    #[serde(default)]
    root_sdk_session_id: Option<String>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ControlNextRequest {
    wait_ms: u64,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ControlClaimRequest {
    request_id: String,
    sdk_session_id: String,
    lease: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct MemberIdentityRequest {
    sdk_session_id: String,
    member_sdk_session_id: String,
    run_id: String,
}

fn valid_id(value: &str) -> bool {
    !value.is_empty() && value.len() <= 200 && !value.chars().any(char::is_control)
}

async fn serve(
    mut stream: TcpStream,
    host: &str,
    token: &str,
    actions: Arc<DshHostActions>,
    runtime_id: &str,
    mut stopped: watch::Receiver<bool>,
    control_polls: Arc<Semaphore>,
    goal_polls: Arc<Semaphore>,
    input_polls: Arc<Semaphore>,
    job_cleanup: Arc<Mutex<Option<DshJobCleanup>>>,
) {
    let request = timeout(
        Duration::from_secs(5),
        read_request(&mut stream, host, token),
    )
    .await;
    let (path, body) = match request {
        Ok(Ok(request)) => request,
        _ => {
            let _ = respond(
                &mut stream,
                400,
                json!({"error":"Invalid or unauthorized Harness host request"}),
            )
            .await;
            return;
        }
    };
    if *stopped.borrow() {
        return;
    }
    let mut prepared_call = None;
    let result: Result<Value, String> = match path.as_str() {
        "/context/prepare" => match serde_json::from_slice::<DshContextPrepare>(&body) {
            Ok(request) => actions.context_prepare(runtime_id, request),
            Err(_) => Err("Invalid exact work-context preparation".into()),
        },
        "/context/commit" => match serde_json::from_slice::<DshContextCommit>(&body) {
            Ok(request) => actions.context_commit(runtime_id, request),
            Err(_) => Err("Invalid exact work-context delivery evidence".into()),
        },
        "/goal-input/next" => match serde_json::from_slice::<ControlNextRequest>(&body) {
            Ok(request) if request.wait_ms<=20_000 => match input_polls.try_acquire_owned() {
                Ok(_poll)=>{let mut disconnected=[0_u8;1];tokio::select! {
                    biased;
                    _ = stopped.changed()=>return,
                    _ = stream.read(&mut disconnected)=>return,
                    result = actions.goal_input_next(runtime_id,request.wait_ms)=>result.and_then(|value|serde_json::to_value(value).map_err(|error|error.to_string())),
                }},
                Err(_)=>Err("Only one bounded occupied-input poll may wait at a time".into()),
            },
            _=>Err("Invalid bounded occupied-input poll duration".into()),
        },
        "/goal-input/bind-claim" => match serde_json::from_slice::<InputBindClaim>(&body) {
            Ok(request)=>actions.goal_input_bind_claim(runtime_id,request).and_then(|value|serde_json::to_value(value).map_err(|error|error.to_string())),
            Err(_)=>Err("Invalid exact occupied-input binding".into()),
        },
        "/goal-input/result" => match serde_json::from_slice::<InputDispatchResult>(&body) {
            Ok(request)=>actions.goal_input_result(runtime_id,request),
            Err(_)=>Err("Invalid exact occupied-input dispatch evidence".into()),
        },
        "/goal-input/claimed" => match serde_json::from_slice::<InputClaimed>(&body) {
            Ok(request)=>{let mut disconnected=[0_u8;1];tokio::select! {
                biased;
                _ = stopped.changed()=>return,
                _ = stream.read(&mut disconnected)=>return,
                result=actions.goal_input_claimed(runtime_id,request)=>result,
            }},
            Err(_)=>Err("Invalid actual occupied-input claim event".into()),
        },
        "/goal-input/close-request" => match serde_json::from_slice::<InputCloseRequest>(&body) {
            Ok(request)=>actions.goal_input_close_request(runtime_id,request).and_then(|value|serde_json::to_value(value).map_err(|error|error.to_string())),
            Err(_)=>Err("Invalid exact occupied-input close request".into()),
        },
        "/goal-input/closed" => match serde_json::from_slice::<InputClosed>(&body) {
            Ok(request)=>actions.goal_input_closed(runtime_id,request),
            Err(_)=>Err("Invalid complete frozen occupied-input close acknowledgement".into()),
        },
        "/goals/prepare" => match serde_json::from_slice::<GoalPrepare>(&body) {
            Ok(request) => tokio::select! {
                biased;
                _ = stopped.changed() => return,
                result = actions.goal_prepare(runtime_id,request) => result.and_then(|value| serde_json::to_value(value).map_err(|e|e.to_string())),
            },
            Err(_) => Err("Invalid exact goal tool preparation".into()),
        },
        "/goals/claim" => match serde_json::from_slice::<GoalClaim>(&body) {
            Ok(request) => actions.goal_claim(runtime_id,request).and_then(|value|serde_json::to_value(value).map_err(|e|e.to_string())),
            Err(_) => Err("Invalid single-use goal claim".into()),
        },
        "/goals/commit" => match serde_json::from_slice::<GoalCommit>(&body) {
            Ok(request) => actions.goal_commit(runtime_id,request).and_then(|value|serde_json::to_value(value).map_err(|e|e.to_string())),
            Err(_) => Err("Invalid exact goal mutation result".into()),
        },
        "/goals/observe" => match serde_json::from_slice::<GoalObserve>(&body) {
            Ok(request) => tokio::select! {
                biased;
                _ = stopped.changed() => return,
                result = actions.goal_observe(runtime_id,request) => result.and_then(|value|serde_json::to_value(value).map_err(|e|e.to_string())),
            },
            Err(_) => Err("Invalid exact goal state observation".into()),
        },
        "/goals/admit" => match serde_json::from_slice::<GoalAdmission>(&body) {
            Ok(request) => tokio::select! {
                biased;
                _ = stopped.changed() => return,
                result = actions.goal_admit(runtime_id,request) => result,
            },
            Err(_) => Err("Invalid source-bound goal step admission".into()),
        },
        "/goals/action" => match serde_json::from_slice::<GoalAction>(&body) {
            Ok(request) => tokio::select! {
                biased;
                _ = stopped.changed() => return,
                result = actions.goal_action(runtime_id,request) => result,
            },
            Err(_) => Err("Invalid goal-owned native action admission".into()),
        },
        "/goals/settle" => match serde_json::from_slice::<GoalSettle>(&body) {
            Ok(request) => tokio::select! {
                biased;
                _ = stopped.changed() => return,
                result = actions.goal_settle_joined(runtime_id,request) => result.and_then(|value|serde_json::to_value(value).map_err(|e|e.to_string())),
            },
            Err(_) => Err("Invalid joined goal settlement".into()),
        },
        "/goals/next" => match serde_json::from_slice::<ControlNextRequest>(&body) {
            Ok(request) if request.wait_ms <= 20_000 => match goal_polls.try_acquire_owned() {
                Ok(_poll) => { let mut disconnected = [0_u8;1]; tokio::select! {
                    biased;
                    _ = stopped.changed() => return,
                    _ = stream.read(&mut disconnected) => return,
                    result = actions.goal_next(runtime_id,request.wait_ms) => result.map(|delivery|json!({"delivery":delivery})),
                } },
                Err(_) => Err("Only one bounded native goal poll may wait at a time".into()),
            },
            _ => Err("Invalid bounded goal poll duration".into()),
        },
        "/members/bind" => match serde_json::from_slice::<crate::dsh_host_actions::members::DshMemberBind>(&body) {
            Ok(request) => actions.member_bind(runtime_id,request).and_then(|record|serde_json::to_value(record).map_err(|e|e.to_string())),
            Err(_) => Err("Invalid trusted member binding".into()),
        },
        "/members/end" => match serde_json::from_slice::<crate::dsh_host_actions::members::DshMemberEnd>(&body) {
            Ok(request) => actions.member_end(runtime_id,request).and_then(|record|serde_json::to_value(record).map_err(|e|e.to_string())),
            Err(_) => Err("Invalid exact member settlement".into()),
        },
        "/members/revoke" => match serde_json::from_slice::<crate::dsh_host_actions::members::DshMemberRevoke>(&body) {
            Ok(request) => actions.member_revoke(runtime_id,request).and_then(|record|serde_json::to_value(record).map_err(|e|e.to_string())),
            Err(_) => Err("Invalid native member stop admission".into()),
        },
        "/members/get" => match serde_json::from_slice::<MemberIdentityRequest>(&body) {
            Ok(request) if valid_id(&request.sdk_session_id) && valid_id(&request.member_sdk_session_id) && valid_id(&request.run_id) =>
                actions.member_get(runtime_id,&request.sdk_session_id,&request.member_sdk_session_id,&request.run_id)
                    .and_then(|record|serde_json::to_value(record).map_err(|e|e.to_string())),
            _ => Err("Invalid member cleanup observation".into()),
        },
        "/jobs/prepare" => match serde_json::from_slice::<JobPrepareRequest>(&body) {
            Ok(request) if valid_id(&request.sdk_session_id) && valid_id(&request.call_id) => {
                let scope = {
                    let mut retained = job_cleanup.lock().await;
                    if retained.is_none() {
                        if let Ok(scope) = actions.job_cleanup_scope(runtime_id) { *retained = Some(scope); }
                    }
                    retained.clone()
                };
                scope.ok_or_else(|| "Background jobs require their exact live native cleanup scope".to_string()).and_then(|scope| {
                    let job = actions.job_prepare(runtime_id, &request.sdk_session_id, &request.call_id, &request.label, request.args)?;
                    if let Err(error) = actions.job_get_cleanup(&scope, &request.sdk_session_id, &job.id) {
                        let _ = actions.cancel_call(runtime_id, &request.sdk_session_id, &request.call_id);
                        return Err(error);
                    }
                    prepared_call = Some((request.sdk_session_id, request.call_id));
                    Ok(job)
                })
                    .and_then(|job| serde_json::to_value(job).map_err(|e| e.to_string()))
            }
            _ => Err("Invalid background job preparation".into()),
        },
        "/jobs/bind" => match serde_json::from_slice::<JobBindRequest>(&body) {
            Ok(request) if valid_id(&request.sdk_session_id) && valid_id(&request.job_id) && valid_id(&request.upstream_job_id) => {
                let scope = job_cleanup.lock().await.clone();
                scope.ok_or_else(|| "Background job binding has no captured native cleanup scope".to_string()).and_then(|scope| {
                    actions.job_get_cleanup(&scope, &request.sdk_session_id, &request.job_id)?;
                    actions.job_bind_start(runtime_id, &request.sdk_session_id, &request.job_id, &request.upstream_job_id)
                })
                    .and_then(|job| serde_json::to_value(job).map_err(|e| e.to_string()))
            }
            _ => Err("Invalid background job binding".into()),
        },
        "/jobs/get" | "/jobs/stop" => match serde_json::from_slice::<JobIdentityRequest>(&body) {
            Ok(request) if valid_id(&request.sdk_session_id) && valid_id(&request.job_id) => {
                let scope = job_cleanup.lock().await.clone();
                let job = match (scope, path == "/jobs/stop") {
                    (Some(scope), true) => actions.job_stop_cleanup(&scope, &request.sdk_session_id, &request.job_id),
                    (Some(scope), false) => actions.job_get_cleanup(&scope, &request.sdk_session_id, &request.job_id),
                    (None, true) => actions.job_stop_runtime(runtime_id, &request.sdk_session_id, &request.job_id),
                    (None, false) => actions.job_get_runtime(runtime_id, &request.sdk_session_id, &request.job_id),
                };
                job.and_then(|job| serde_json::to_value(job).map_err(|e| e.to_string()))
            }
            _ => Err("Invalid background job identity".into()),
        },
        "/jobs/read" => match serde_json::from_slice::<JobReadRequest>(&body) {
            Ok(request) if valid_id(&request.sdk_session_id) && valid_id(&request.job_id) && (1..=32_768).contains(&request.limit) => {
                let scope = job_cleanup.lock().await.clone();
                match scope {
                    Some(scope) => actions.job_read_cleanup(&scope, &request.sdk_session_id, &request.job_id, request.after, request.limit),
                    None => actions.job_read_runtime(runtime_id, &request.sdk_session_id, &request.job_id, request.after, request.limit),
                }
                    .and_then(|output| serde_json::to_value(output).map_err(|e| e.to_string()))
            }
            _ => Err("Invalid background output cursor or page size".into()),
        },
        "/control/next" => match serde_json::from_slice::<ControlNextRequest>(&body) {
            Ok(request) if request.wait_ms <= 20_000 => {
                match control_polls.try_acquire_owned() {
                    Ok(_poll) => {
                        let mut disconnected = [0_u8; 1];
                        tokio::select! {
                            biased;
                            _ = stopped.changed() => return,
                            _ = stream.read(&mut disconnected) => return,
                            delivery = actions.control_next(runtime_id, request.wait_ms) => delivery.map(|delivery| json!({"delivery":delivery})),
                        }
                    }
                    Err(_) => Err("Only one bounded native control poll may wait at a time".into()),
                }
            }
            _ => Err("Invalid native control poll duration".into()),
        },
        "/control/claim" => match serde_json::from_slice::<ControlClaimRequest>(&body) {
            Ok(request) if valid_id(&request.request_id) && valid_id(&request.sdk_session_id) && valid_id(&request.lease) => {
                actions.control_claim(runtime_id, &request.request_id, &request.sdk_session_id, &request.lease).map(|goal_scope| json!({"claimed":true,"goalScope":goal_scope}))
            }
            _ => Err("Invalid native control claim".into()),
        },
        "/control/result" => match serde_json::from_slice::<DshControlCompletion>(&body) {
            Ok(request) => actions.control_result(runtime_id, request).and_then(|record| serde_json::to_value(record).map_err(|e|e.to_string())),
            _ => Err("Invalid native control result".into()),
        },
        "/tools" => match serde_json::from_slice::<ToolListRequest>(&body) {
            Ok(request) if valid_id(&request.sdk_session_id) && valid_id(&request.call_id) && request.query.len() <= 120 && (1..=16).contains(&request.limit) && request.offset <= 10_000 => {
                actions.tools_bound(runtime_id, &request.sdk_session_id,(request.member_binding_id.as_deref(),request.root_sdk_session_id.as_deref())).map(|tools| {
                    let query = request.query.to_lowercase();
                    let mut tools: Vec<_> = tools.into_iter().filter(|tool| query.is_empty() || tool.name.to_lowercase().contains(&query) || tool.description.to_lowercase().contains(&query)).collect();
                    tools.sort_by(|left, right| left.name.cmp(&right.name));
                    let total = tools.len();
                    let items: Vec<_> = tools.into_iter().skip(request.offset).take(request.limit).collect();
                    json!({"tools":items,"total":total,"offset":request.offset,"nextOffset":(request.offset + request.limit < total).then_some(request.offset + request.limit)})
                })
            }
            _ => Err("Invalid tool search; use a short query and a limit from 1 to 16".into()),
        },
        "/execute" => match serde_json::from_slice::<ActionRequest>(&body) {
            Ok(request) if valid_id(&request.sdk_session_id) && valid_id(&request.call_id) && valid_id(&request.tool) && request.args.is_object() => {
                let mut disconnected = [0_u8; 1];
                tokio::select! {
                    biased;
                    _ = stopped.changed() => {
                        let _ = actions.cancel_call_bound(runtime_id, &request.sdk_session_id, &request.call_id,(request.member_binding_id.as_deref(),request.root_sdk_session_id.as_deref()));
                        return;
                    }
                    _ = stream.read(&mut disconnected) => {
                        let _ = actions.cancel_call_bound(runtime_id, &request.sdk_session_id, &request.call_id,(request.member_binding_id.as_deref(),request.root_sdk_session_id.as_deref()));
                        return;
                    }
                    outcome = actions.execute_bound(runtime_id, &request.sdk_session_id, &request.call_id, &request.tool, request.args,(request.member_binding_id.as_deref(),request.root_sdk_session_id.as_deref())) => outcome,
                }
            }
            _ => Err("Invalid action; an exact session, call, tool and JSON argument object are required".into()),
        },
        "/cancel" => match serde_json::from_slice::<CancelRequest>(&body) {
            Ok(request) if valid_id(&request.sdk_session_id) && valid_id(&request.call_id) => actions.cancel_call_bound(runtime_id, &request.sdk_session_id, &request.call_id,(request.member_binding_id.as_deref(),request.root_sdk_session_id.as_deref())).map(|_| json!({"cancelled":true})),
            _ => Err("Invalid action cancellation identity".into()),
        },
        _ => Err("Unknown Harness host request".into()),
    };
    let (status, value) = match result {
        Ok(value) => (200, value),
        Err(error) => (409, json!({"error":error})),
    };
    if !matches!(
        timeout(Duration::from_secs(5), respond(&mut stream, status, value)).await,
        Ok(Ok(()))
    ) {
        if let Some((sdk_session_id, call_id)) = prepared_call {
            let _ = actions.cancel_call(runtime_id, &sdk_session_id, &call_id);
        }
    }
}

fn parse_headers(
    source: &[u8],
    expected_host: &str,
    token: &str,
) -> Result<(String, usize), String> {
    let header = std::str::from_utf8(source).map_err(|_| "Invalid host headers")?;
    let mut lines = header.split("\r\n");
    let request = lines.next().ok_or("Missing host request")?;
    let parts: Vec<_> = request.split(' ').collect();
    if parts.len() != 3
        || parts[0] != "POST"
        || !matches!(
            parts[1],
            "/tools"
                | "/context/prepare"
                | "/context/commit"
                | "/execute"
                | "/cancel"
                | "/control/next"
                | "/control/claim"
                | "/control/result"
                | "/goal-input/next"
                | "/goal-input/bind-claim"
                | "/goal-input/result"
                | "/goal-input/claimed"
                | "/goal-input/close-request"
                | "/goal-input/closed"
                | "/goals/prepare"
                | "/goals/claim"
                | "/goals/commit"
                | "/goals/observe"
                | "/goals/admit"
                | "/goals/action"
                | "/goals/settle"
                | "/goals/next"
                | "/jobs/prepare"
                | "/jobs/bind"
                | "/jobs/get"
                | "/jobs/stop"
                | "/jobs/read"
                | "/members/bind"
                | "/members/get"
                | "/members/revoke"
                | "/members/end"
        )
        || parts[2] != "HTTP/1.1"
    {
        return Err("Invalid host request line".into());
    }
    let mut host = None;
    let mut authorization = None;
    let mut length = None;
    let mut content_type = None;
    for line in lines.filter(|line| !line.is_empty()) {
        if line.starts_with([' ', '\t']) {
            return Err("Folded host header".into());
        }
        let (name, value) = line.split_once(':').ok_or("Invalid host header")?;
        if name.is_empty()
            || !name
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
            || value
                .chars()
                .any(|character| character.is_control() && character != '\t')
        {
            return Err("Invalid host header".into());
        }
        let value = value.trim();
        match name.to_ascii_lowercase().as_str() {
            "host" if host.is_none() => host = Some(value),
            "authorization" if authorization.is_none() => authorization = Some(value),
            "content-length" if length.is_none() => {
                if value.is_empty() || !value.bytes().all(|byte| byte.is_ascii_digit()) {
                    return Err("Invalid host body length".into());
                }
                length = Some(
                    value
                        .parse::<usize>()
                        .map_err(|_| "Invalid host body length")?,
                );
            }
            "content-type" if content_type.is_none() => content_type = Some(value),
            "host" | "authorization" | "content-length" | "content-type" | "transfer-encoding"
            | "origin" | "expect" => return Err("Unsupported or duplicated host header".into()),
            _ => {}
        }
    }
    let expected = format!("Bearer {token}");
    if host != Some(expected_host)
        || authorization != Some(expected.as_str())
        || content_type != Some("application/json")
    {
        return Err("Unauthorized host request".into());
    }
    let length = length
        .filter(|length| (1..=BODY_LIMIT).contains(length))
        .ok_or("Host body exceeds its bound")?;
    Ok((parts[1].to_string(), length))
}

async fn read_request(
    stream: &mut TcpStream,
    host: &str,
    token: &str,
) -> Result<(String, Vec<u8>), String> {
    let mut bytes = Vec::with_capacity(4096);
    let mut buffer = [0_u8; 4096];
    let header_end = loop {
        let count = stream
            .read(&mut buffer)
            .await
            .map_err(|_| "Cannot read host request")?;
        if count == 0 {
            return Err("Incomplete host request".into());
        }
        bytes.extend_from_slice(&buffer[..count]);
        if let Some(index) = bytes.windows(4).position(|window| window == b"\r\n\r\n") {
            if index + 4 > HEADER_LIMIT {
                return Err("Host headers exceed their bound".into());
            }
            break index + 4;
        }
        if bytes.len() >= HEADER_LIMIT {
            return Err("Host headers exceed their bound".into());
        }
    };
    let (path, length) = parse_headers(&bytes[..header_end], host, token)?;
    if bytes.len() > header_end + length {
        return Err("Pipelined host requests are unsupported".into());
    }
    while bytes.len() < header_end + length {
        let remaining = (header_end + length - bytes.len()).min(buffer.len());
        let count = stream
            .read(&mut buffer[..remaining])
            .await
            .map_err(|_| "Cannot read host body")?;
        if count == 0 {
            return Err("Incomplete host body".into());
        }
        bytes.extend_from_slice(&buffer[..count]);
    }
    Ok((path, bytes[header_end..].to_vec()))
}

async fn respond(stream: &mut TcpStream, status: u16, value: Value) -> Result<(), String> {
    let mut body = serde_json::to_vec(&value).map_err(|_| "Cannot encode host result")?;
    let mut status = status;
    if body.len() > RESPONSE_LIMIT {
        status = 413;
        body = br#"{"error":"This result exceeds the callback display bound. Inspect its saved FRIDAY action; do not repeat the action."}"#.to_vec();
    }
    let header = format!("HTTP/1.1 {status} Result\r\nContent-Type: application/json\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n", body.len());
    stream
        .write_all(header.as_bytes())
        .await
        .map_err(|_| "Cannot write host headers")?;
    stream
        .write_all(&body)
        .await
        .map_err(|_| "Cannot write host result")?;
    stream
        .shutdown()
        .await
        .map_err(|_| "Cannot close host response".into())
}

#[cfg(windows)]
fn secure_token() -> Result<String, String> {
    use windows::Win32::Security::Cryptography::{
        BCryptGenRandom, BCRYPT_ALG_HANDLE, BCRYPT_USE_SYSTEM_PREFERRED_RNG,
    };
    let mut bytes = [0_u8; 32];
    let status = unsafe {
        BCryptGenRandom(
            BCRYPT_ALG_HANDLE::default(),
            &mut bytes,
            BCRYPT_USE_SYSTEM_PREFERRED_RNG,
        )
    };
    if status.0 < 0 {
        return Err("Cannot secure FRIDAY's private Harness connection".into());
    }
    Ok(bytes.iter().map(|byte| format!("{byte:02x}")).collect())
}
#[cfg(not(windows))]
fn secure_token() -> Result<String, String> {
    Err("Harness host actions require the Windows app".into())
}

fn owned_directory(path: &Path) -> Result<(), String> {
    match fs::create_dir(path) {
        Ok(()) => {}
        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {}
        Err(_) => return Err("Cannot create the owned Harness tool profile".into()),
    }
    let metadata =
        fs::symlink_metadata(path).map_err(|_| "Cannot inspect the owned Harness tool profile")?;
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if metadata.file_attributes() & 0x400 != 0 {
            return Err("The owned Harness tool profile cannot be a reparse point".into());
        }
    }
    if !metadata.is_dir() || metadata.file_type().is_symlink() {
        return Err("The owned Harness tool profile is not a regular directory".into());
    }
    Ok(())
}

fn owned_file(path: &Path, bytes: &[u8]) -> Result<(), String> {
    owned_file_with_previous(path, bytes, None)
}

fn owned_file_with_previous(
    path: &Path,
    bytes: &[u8],
    previous: Option<&[u8]>,
) -> Result<(), String> {
    match OpenOptions::new().write(true).create_new(true).open(path) {
        Ok(mut file) => file
            .write_all(bytes)
            .and_then(|_| file.sync_all())
            .map_err(|_| "Cannot save the owned Harness tool module".into()),
        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
            let metadata = fs::symlink_metadata(path)
                .map_err(|_| "Cannot inspect the owned Harness tool module")?;
            #[cfg(windows)]
            {
                use std::os::windows::fs::MetadataExt;
                if metadata.file_attributes() & 0x400 != 0 {
                    return Err("Owned Harness tool files cannot be reparse points".into());
                }
            }
            let unchanged = metadata.is_file() && !metadata.file_type().is_symlink() && {
                let actual =
                    fs::read(path).map_err(|_| "Cannot verify the owned Harness tool module")?;
                actual == bytes || previous.is_some_and(|previous| actual == previous)
            };
            if !unchanged {
                return Err("The owned Harness tool profile was modified. Preserve it and repair the profile before starting reviewed actions.".into());
            }
            Ok(())
        }
        Err(_) => Err("Cannot create the owned Harness tool module".into()),
    }
}

/// The frozen runtime resolves bundled peer imports only inside a profile root.
/// Existing files are verified, never overwritten with an unchecked replacement.
pub fn install_plugin(home: &Path) -> Result<PathBuf, String> {
    owned_directory(home)?;
    let profiles = home.join("profiles");
    owned_directory(&profiles)?;
    let sdk = profiles.join("sdk");
    owned_directory(&sdk)?;
    let manifest = br#"{"name":"friday-sdk-profile","private":true,"dependencies":{},"dsh":{"profile":{"bundles":["@deepseek-ai/dsh-base","@deepseek-ai/dsh-sdk-app"]}}}"#;
    owned_file(&sdk.join("package.json"), manifest)?;
    // Earlier FRIDAY builds seeded only this exact empty root. Preserve it until
    // the runtime replaces it; arbitrary comments or config are still refused.
    owned_file_with_previous(
        &sdk.join("cordis.yml"),
        PROFILE_ROOT_CONFIG.as_bytes(),
        Some(b"[]\n"),
    )?;
    owned_file(&sdk.join("cordis.patch.yml"), b"[]\n")?;
    let module = sdk.join("friday-host-v1.mjs");
    owned_file(&module, PLUGIN.as_bytes())?;
    module
        .canonicalize()
        .map_err(|_| "Cannot resolve the owned Harness tool module".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn headers(extra: &str) -> String {
        format!("POST /execute HTTP/1.1\r\nHost: 127.0.0.1:1234\r\nAuthorization: Bearer test-secret\r\nContent-Type: application/json\r\nContent-Length: 2\r\n{extra}\r\n")
    }
    #[test]
    fn host_transport_rejects_unauthorized_cross_origin_ambiguous_or_unbounded_requests() {
        assert_eq!(
            parse_headers(headers("").as_bytes(), "127.0.0.1:1234", "test-secret").unwrap(),
            ("/execute".into(), 2)
        );
        for extra in [
            "Origin: https://example.com\r\n",
            "Transfer-Encoding: chunked\r\n",
            "Content-Length: 2\r\n",
            "Authorization: Bearer test-secret\r\n",
            "Host: 127.0.0.1:1234\r\n",
            "Expect: 100-continue\r\n",
            " Invalid: folded\r\n",
        ] {
            assert!(
                parse_headers(headers(extra).as_bytes(), "127.0.0.1:1234", "test-secret").is_err()
            );
        }
        assert!(parse_headers(headers("").as_bytes(), "localhost:1234", "test-secret").is_err());
        assert!(parse_headers(headers("").as_bytes(), "127.0.0.1:1234", "wrong").is_err());
        assert!(parse_headers(
            headers("")
                .replace("Content-Length: 2", "Content-Length: 65537")
                .as_bytes(),
            "127.0.0.1:1234",
            "test-secret"
        )
        .is_err());
        assert!(parse_headers(
            headers("").replace("POST", "OPTIONS").as_bytes(),
            "127.0.0.1:1234",
            "test-secret"
        )
        .is_err());
    }
    #[test]
    fn desktop_control_routes_keep_the_existing_private_transport_checks() {
        for path in ["/control/next", "/control/claim", "/control/result"] {
            let request = headers("").replace("/execute", path);
            assert_eq!(
                parse_headers(request.as_bytes(), "127.0.0.1:1234", "test-secret")
                    .unwrap()
                    .0,
                path
            );
            assert!(parse_headers(request.as_bytes(), "127.0.0.1:1234", "wrong").is_err());
            assert!(parse_headers(
                request
                    .replace("Content-Length: 2", "Content-Length: 65537")
                    .as_bytes(),
                "127.0.0.1:1234",
                "test-secret"
            )
            .is_err());
        }
        assert!(parse_headers(
            headers("")
                .replace("/execute", "/control/execute-service")
                .as_bytes(),
            "127.0.0.1:1234",
            "test-secret"
        )
        .is_err());
    }
    #[test]
    fn context_routes_require_exact_private_transport_and_strict_dtos() {
        for path in ["/context/prepare", "/context/commit"] {
            let request = headers("").replace("/execute", path);
            assert_eq!(parse_headers(request.as_bytes(), "127.0.0.1:1234", "test-secret").unwrap().0, path);
            assert!(parse_headers(request.as_bytes(), "127.0.0.1:1234", "wrong").is_err());
            assert!(parse_headers(request.as_bytes(), "localhost:1234", "test-secret").is_err());
            assert!(parse_headers(headers("Origin: https://example.com\r\n").replace("/execute", path).as_bytes(), "127.0.0.1:1234", "test-secret").is_err());
        }
        for path in ["/context", "/context/prepare/", "/context/commit?session=other"] {
            assert!(parse_headers(headers("").replace("/execute", path).as_bytes(), "127.0.0.1:1234", "test-secret").is_err());
        }
        assert!(serde_json::from_value::<DshContextPrepare>(json!({"sdkSessionId":"session","turn":1,"step":1,"query":"read","maxContextBytes":4096,"projectId":"forged"})).is_err());
        assert!(serde_json::from_value::<DshContextCommit>(json!({"sdkSessionId":"session","requestId":"receipt","fingerprint":"a".repeat(64),"turn":1,"step":1,"delivery":"submitted","contextEventSeq":1,"requestEventSeq":2,"scope":{"projectId":"forged"}})).is_err());
    }
    #[test]
    fn exact_goal_routes_keep_private_transport_checks_and_strict_dtos() {
        for path in ["/goals/prepare","/goals/claim","/goals/commit","/goals/observe","/goals/admit","/goals/action","/goals/settle","/goals/next"] {
            let request=headers("").replace("/execute",path);
            assert_eq!(parse_headers(request.as_bytes(),"127.0.0.1:1234","test-secret").unwrap().0,path);
            assert!(parse_headers(request.as_bytes(),"127.0.0.1:1234","wrong").is_err());
            assert!(parse_headers(request.as_bytes(),"localhost:1234","test-secret").is_err());
            assert!(parse_headers(headers("Origin: https://example.com\r\n").replace("/execute",path).as_bytes(),"127.0.0.1:1234","test-secret").is_err());
            assert!(parse_headers(request.replace("Content-Length: 2","Content-Length: 65537").as_bytes(),"127.0.0.1:1234","test-secret").is_err());
        }
        for path in ["/goals","/goals/create","/goals/claim/","/goals/action?runId=other","/goals/../execute"] {
            assert!(parse_headers(headers("").replace("/execute",path).as_bytes(),"127.0.0.1:1234","test-secret").is_err());
        }
        assert!(serde_json::from_value::<GoalClaim>(json!({"sdkSessionId":"session","requestId":"request","lease":"lease","operation":{"kind":"create"}})).is_err());
        assert!(serde_json::from_value::<GoalPrepare>(json!({"sdkSessionId":"session","requestId":"request","operation":{"kind":"inspect"},"turn":1,"step":1})).is_err());
        assert!(serde_json::from_value::<GoalCommit>(json!({"sdkSessionId":"session","requestId":"request","lease":"lease","goal":null,"error":{"message":"Missing required code"}})).is_err());
    }
    #[test]
    fn background_job_routes_keep_the_existing_private_transport_checks() {
        for path in [
            "/jobs/prepare",
            "/jobs/bind",
            "/jobs/get",
            "/jobs/stop",
            "/jobs/read",
        ] {
            let request = headers("").replace("/execute", path);
            assert_eq!(
                parse_headers(request.as_bytes(), "127.0.0.1:1234", "test-secret")
                    .unwrap()
                    .0,
                path
            );
            assert!(parse_headers(request.as_bytes(), "127.0.0.1:1234", "wrong").is_err());
            assert!(parse_headers(request.as_bytes(), "localhost:1234", "test-secret").is_err());
            assert!(parse_headers(
                request
                    .replace("Content-Length: 2", "Content-Length: 65537")
                    .as_bytes(),
                "127.0.0.1:1234",
                "test-secret"
            )
            .is_err());
            assert!(parse_headers(
                headers("Origin: https://example.com\r\n")
                    .replace("/execute", path)
                    .as_bytes(),
                "127.0.0.1:1234",
                "test-secret"
            )
            .is_err());
        }
        for path in [
            "/jobs",
            "/jobs/execute",
            "/jobs/read?after=0",
            "/jobs/read/",
            "/jobs/prepare/../execute",
        ] {
            assert!(parse_headers(
                headers("").replace("/execute", path).as_bytes(),
                "127.0.0.1:1234",
                "test-secret"
            )
            .is_err());
        }
    }
    #[test]
    fn host_profile_is_owned_repeatable_and_does_not_overwrite_changes() {
        let home =
            std::env::temp_dir().join(format!("friday-host-profile-{}", uuid::Uuid::now_v7()));
        let module = install_plugin(&home).unwrap();
        assert_eq!(install_plugin(&home).unwrap(), module);
        assert!(fs::read_to_string(&module)
            .unwrap()
            .contains("@deepseek-ai/dsh-tools"));
        fs::write(&module, "preserve modified module").unwrap();
        assert!(install_plugin(&home).is_err());
        assert_eq!(
            fs::read_to_string(&module).unwrap(),
            "preserve modified module"
        );
    }

    #[test]
    fn host_profile_matches_pinned_root_and_survives_its_boot_rewrite() {
        let home =
            std::env::temp_dir().join(format!("friday-host-profile-{}", uuid::Uuid::now_v7()));
        let module = install_plugin(&home).unwrap();
        let root = home.join("profiles/sdk/cordis.yml");
        // Golden bytes read from the pinned runtime's actual production-plugin
        // probe, not a semantic YAML comparison (comments are not an allowance).
        let pinned_root = concat!(
            "# dsh profile root — an empty entry list. The tree is composed as patches:\n",
            "# each bundle in package.json's dsh.profile.bundles, then cordis.patch.yml, then any\n",
            "# --patch overlays. Edit cordis.patch.yml, not this file.\n",
            "[]\n",
        ).as_bytes();
        assert_eq!(pinned_root.len(), 223);
        assert_eq!(fs::read(&root).unwrap(), pinned_root);

        fs::write(&root, b"[]\n").unwrap();
        assert_eq!(install_plugin(&home).unwrap(), module);
        assert_eq!(fs::read(&root).unwrap(), b"[]\n");
        // prepareProfile unconditionally writes the canonical empty root before
        // starting the pinned runtime. A later FRIDAY start must accept it.
        fs::write(&root, pinned_root).unwrap();
        assert_eq!(install_plugin(&home).unwrap(), module);
        assert_eq!(fs::read(&root).unwrap(), pinned_root);
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn host_profile_refuses_and_preserves_modified_root_patch_manifest_and_module() {
        for (file, modified) in [
            ("cordis.yml", "# an unrecognized comment\n[]\n"),
            ("cordis.yml", "[]"),
            ("cordis.yml", "- id: injected\n  name: untrusted-module\n"),
            ("cordis.patch.yml", "# an edited patch\n[]\n"),
            (
                "cordis.patch.yml",
                "- id: sandbox-policy\n  config: { mode: workspace-write }\n",
            ),
            (
                "package.json",
                "{\"name\":\"modified-profile\",\"private\":true}",
            ),
            ("friday-host-v1.mjs", "// preserve modified host module\n"),
        ] {
            let home =
                std::env::temp_dir().join(format!("friday-host-profile-{}", uuid::Uuid::now_v7()));
            install_plugin(&home).unwrap();
            let path = home.join("profiles/sdk").join(file);
            fs::write(&path, modified).unwrap();
            assert!(install_plugin(&home).is_err(), "accepted modified {file}");
            assert_eq!(
                fs::read_to_string(&path).unwrap(),
                modified,
                "overwrote modified {file}"
            );
            fs::remove_dir_all(home).unwrap();
        }
    }
}

#[cfg(test)]
#[path = "dsh_goal_input_transport_tests.rs"]
mod goal_input_transport_tests;
