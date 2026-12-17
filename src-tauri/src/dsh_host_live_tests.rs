//! Opt-in host-action coverage through the pinned SDK and production plugin.
//! Only the model provider is synthetic; review, tools, receipts and undo use
//! the real AgentCore and the manager's private native callback connection.

use super::*;
use crate::agent::AgentCore;
use crate::dsh_host_actions::{DshControlOperation, DshControlRecord, DshHostAction, DshHostActions};
use crate::providers::glm::GlmConfig;
use crate::tools::RiskTier;

#[path = "dsh_member_live_tests.rs"]
mod members;

#[path = "dsh_result_continuity_live_tests.rs"]
mod result_continuity;

#[path = "dsh_goal_input_live_tests.rs"]
mod goal_input;

const HOST_MODEL: &str = "friday-offline-host-actions-model";
const PROJECT_ID: &str = "offline-host-actions-project";
const WRITE_CALL: &str = "live-host-write";
const CANCEL_CALL: &str = "live-host-cancel";
const BEFORE: &str = "before\n";
const AFTER: &str = "after\n";
// Test-only second plugin. The production host module remains byte-exact. This
// intercepts the real pinned Team mode method only to fault its actual flush
// after its exact mode append returns; it never calls a model or edits user data.
const TEAM_FLUSH_FAULT_PLUGIN: &str = r#"
export const name = 'friday-pinned-team-flush-fault-fixture';
export const inject = ['sessions', 'agentTeams'];
export function apply(ctx) {
  const teams = ctx.agentTeams;
  const sessions = ctx.sessions;
  const originalSetEnabled = teams.setEnabled;
  const originalSetEnabledDescriptor = Object.getOwnPropertyDescriptor(teams, 'setEnabled');
  function restoreOwn(target, key, descriptor) {
    if (descriptor) Object.defineProperty(target, key, descriptor);
    else if (!Reflect.deleteProperty(target, key)) throw new Error('Cannot restore fixture-owned ' + key);
  }
  let armed = true;
  async function setEnabled(agent, enabled, signal) {
    if (!armed || enabled !== false) return originalSetEnabled.call(this, agent, enabled, signal);
    armed = false;
    const targetSession = agent.session;
    const beforeSeq = targetSession.seq;
    const originalAppend = targetSession.append;
    const appendDescriptor = Object.getOwnPropertyDescriptor(targetSession, 'append');
    const originalFlush = sessions.flush;
    const flushDescriptor = Object.getOwnPropertyDescriptor(sessions, 'flush');
    let modeEvent;
    function append(...args) {
      const event = originalAppend.apply(this, args);
      if (args[0] === 'team/mode' && args[1]?.enabled === false) modeEvent = event;
      return event;
    }
    async function flush(session, ...rest) {
      if (session !== targetSession) return originalFlush.call(this, session, ...rest);
      if (!modeEvent || modeEvent.type !== 'team/mode' || modeEvent.data.enabled !== false
          || !Number.isSafeInteger(modeEvent.seq) || modeEvent.seq < beforeSeq || targetSession.seq <= modeEvent.seq) {
        throw new Error('Fixture flush ran before the confirmed team/mode append');
      }
      throw Object.assign(new Error('FRIDAY_PINNED_TEAM_MODE_FLUSH_ENOSPC_AFTER_APPEND'), { code: 'ENOSPC' });
    }
    targetSession.append = append;
    sessions.flush = flush;
    try { return await originalSetEnabled.call(this, agent, enabled, signal); }
    finally {
      // Cordis returns a new method proxy per read, so identity checks cannot
      // establish ownership. This isolated fixture owns both temporary slots.
      restoreOwn(sessions, 'flush', flushDescriptor);
      restoreOwn(targetSession, 'append', appendDescriptor);
    }
  }
  teams.setEnabled = setEnabled;
  ctx.effect(() => () => restoreOwn(teams, 'setEnabled', originalSetEnabledDescriptor));
}
"#;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Stage {
    Discovery,
    Write,
    Read,
    Cancel,
    Stale,
    ExtensionCatalog,
    SkillGuidance,
    PluginCommand,
    JobStart,
    JobStatus,
    JobOutput,
    JobWait,
    JobCancelStart,
    JobStop,
    JobStoppedWait,
    JobShutdownStart,
    Research,
}

impl Stage {
    fn label(self) -> &'static str {
        match self {
            Self::Discovery => "discovery",
            Self::Write => "write",
            Self::Read => "read",
            Self::Cancel => "cancel",
            Self::Stale => "stale",
            Self::ExtensionCatalog => "extension-catalog",
            Self::SkillGuidance => "skill-guidance",
            Self::PluginCommand => "plugin-command",
            Self::JobStart => "job-start",
            Self::JobStatus => "job-status",
            Self::JobOutput => "job-output",
            Self::JobWait => "job-wait",
            Self::JobCancelStart => "job-cancel-start",
            Self::JobStop => "job-stop",
            Self::JobStoppedWait => "job-stopped-wait",
            Self::JobShutdownStart => "job-shutdown-start",
            Self::Research => "research",
        }
    }

    fn call(self) -> &'static str {
        match self {
            Self::Discovery => "live-host-list",
            Self::Write | Self::Stale => WRITE_CALL,
            Self::Read => "live-host-read",
            Self::Cancel => CANCEL_CALL,
            Self::ExtensionCatalog => "live-extension-catalog",
            Self::SkillGuidance => "live-skill-guidance",
            Self::PluginCommand => "live-plugin-command",
            Self::JobStart => "live-job-start",
            Self::JobStatus => "live-job-status",
            Self::JobOutput => "live-job-output",
            Self::JobWait => "live-job-wait",
            Self::JobCancelStart => "live-job-cancel-start",
            Self::JobStop => "live-job-stop",
            Self::JobStoppedWait => "live-job-stopped-wait",
            Self::JobShutdownStart => "live-job-shutdown-start",
            Self::Research => "live-host-research",
        }
    }

    fn invocation(self) -> (&'static str, Value) {
        match self {
            Self::Discovery => (
                "friday_list_tools",
                json!({"query":"fs.write","offset":0,"limit":3}),
            ),
            Self::Write | Self::Stale => (
                "friday_action",
                json!({"tool":"fs.write","argumentsJson":write_args().to_string()}),
            ),
            Self::Read => (
                "friday_action",
                json!({"tool":"fs.read","argumentsJson":json!({"path":"scratch.txt"}).to_string()}),
            ),
            Self::Cancel => (
                "friday_action",
                json!({"tool":"fs.write","argumentsJson":json!({"path":"cancelled.txt","content":"must not appear\n"}).to_string()}),
            ),
            Self::ExtensionCatalog => (
                "friday_action",
                json!({"tool":"extensions.list","argumentsJson":json!({"query":"offline","offset":0,"limit":10}).to_string()}),
            ),
            Self::SkillGuidance => (
                "friday_action",
                json!({"tool":"extensions.read","argumentsJson":json!({"id":"offline-research","expectedRevision":"17"}).to_string()}),
            ),
            Self::PluginCommand => (
                "friday_action",
                json!({"tool":"extensions.read","argumentsJson":json!({"id":"offline-plugin","expectedRevision":"17","commandIndex":0}).to_string()}),
            ),
            Self::Research => ("friday_action", json!({"tool":"web.extract","argumentsJson":json!({"url":"set-by-native-fixture","instruction":"Capture exactly the fixture-owned source."}).to_string()})),
            Self::JobStart => ("friday_job_start", json!({"label":"Pinned streaming process","binary":"node","argumentsJson":json!(["-e","process.stdout.write('alpha α start\\n');process.stderr.write('beta β err\\n');setTimeout(()=>process.stdout.write('done 😀\\n'),900)"]).to_string()})),
            Self::JobCancelStart => ("friday_job_start", json!({"label":"Pinned stopped process","binary":"node","argumentsJson":json!(["-e","process.stdout.write('ready\\n');setInterval(()=>{},1000)"]).to_string()})),
            Self::JobShutdownStart => ("friday_job_start", json!({"label":"Pinned runtime shutdown process","binary":"node","argumentsJson":json!(["-e","process.stdout.write('ready\\n');setInterval(()=>{},1000)"]).to_string()})),
            Self::JobStatus => ("friday_job_status", json!({"jobId":"set-by-native-fixture"})),
            Self::JobOutput => ("friday_job_output", json!({"jobId":"set-by-native-fixture","after":0,"limit":32768})),
            Self::JobWait | Self::JobStoppedWait => ("friday_job_wait", json!({"jobId":"set-by-native-fixture","timeoutMs":1})),
            Self::JobStop => ("friday_job_stop", json!({"jobId":"set-by-native-fixture"})),
        }
    }
}

fn write_args() -> Value {
    json!({"path":"scratch.txt","content":AFTER})
}

#[derive(Default)]
struct ProviderState {
    stage: Option<Stage>,
    emitted: bool,
    request_count: usize,
    replies: Vec<(Stage, String)>,
    job_id: Option<String>,
    research_url: Option<String>,
}

struct HostProvider {
    base_url: String,
    state: Arc<Mutex<ProviderState>>,
    shutdown: Option<oneshot::Sender<()>>,
    task: Option<JoinHandle<Result<(), String>>>,
}

impl HostProvider {
    async fn start() -> Result<Self, String> {
        let listener = TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0))
            .await
            .map_err(|_| "Cannot bind the loopback host-action provider")?;
        let address = listener
            .local_addr()
            .map_err(|_| "Cannot inspect the host-action provider listener")?;
        let state = Arc::new(Mutex::new(ProviderState::default()));
        let captured = state.clone();
        let (shutdown, mut stopped) = oneshot::channel();
        let task = tokio::spawn(async move {
            loop {
                tokio::select! {
                    _ = &mut stopped => return Ok(()),
                    accepted = listener.accept() => {
                        let (stream, peer) = accepted.map_err(|_| "Host provider accept failed")?;
                        require(peer.ip().is_loopback(), "Host provider received a non-loopback peer")?;
                        timeout(Duration::from_secs(10), serve_host_request(stream, &captured))
                            .await.map_err(|_| "Host provider request timed out")??;
                    }
                }
            }
        });
        Ok(Self {
            base_url: format!("http://{address}/v1"),
            state,
            shutdown: Some(shutdown),
            task: Some(task),
        })
    }

    fn begin(&self, stage: Stage) -> Result<(), String> {
        let mut state = self.state.lock().map_err(|_| "Host provider lock failed")?;
        if let Some(previous) = state.stage {
            require(
                state.replies.iter().any(|(seen, _)| *seen == previous),
                "A new scripted turn started before its previous callback completed",
            )?;
        }
        state.stage = Some(stage);
        state.emitted = false;
        Ok(())
    }

    fn reply(&self, stage: Stage) -> Result<String, String> {
        self.state
            .lock()
            .map_err(|_| "Host provider lock failed")?
            .replies
            .iter()
            .find(|(seen, _)| *seen == stage)
            .map(|(_, reply)| reply.clone())
            .ok_or_else(|| {
                format!(
                    "The production plugin returned no {} callback",
                    stage.label()
                )
            })
    }

    fn count(&self) -> Result<usize, String> {
        self.state
            .lock()
            .map(|state| state.request_count)
            .map_err(|_| "Host provider lock failed".into())
    }

    async fn stop(mut self) -> Result<(), String> {
        if let Some(shutdown) = self.shutdown.take() {
            let _ = shutdown.send(());
        }
        let Some(mut task) = self.task.take() else {
            return Ok(());
        };
        match timeout(Duration::from_secs(3), &mut task).await {
            Ok(result) => result.map_err(|_| "Host provider task failed")?,
            Err(_) => {
                task.abort();
                let _ = task.await;
                Err("Host provider exceeded its bounded cleanup interval".into())
            }
        }
    }
}

impl Drop for HostProvider {
    fn drop(&mut self) {
        if let Some(task) = self.task.take() {
            task.abort();
        }
    }
}

fn text_content(content: &Value) -> String {
    if let Some(text) = content.as_str() {
        return text.into();
    }
    content
        .as_array()
        .into_iter()
        .flatten()
        .filter(|block| block["type"] == "text")
        .filter_map(|block| block["text"].as_str())
        .collect::<Vec<_>>()
        .join("\n")
}

fn check_plugin_schema(body: &Value) -> Result<(), String> {
    let tools = body["tools"]
        .as_array()
        .ok_or("The runtime advertised no production plugin tools")?;
    for (name, fields) in [
        (
            "friday_list_tools",
            vec![
                ("query", "string"),
                ("offset", "number"),
                ("limit", "number"),
            ],
        ),
        (
            "friday_action",
            vec![("tool", "string"), ("argumentsJson", "string")],
        ),
        ("friday_job_start", vec![("label", "string"), ("binary", "string"), ("argumentsJson", "string")]),
        ("friday_job_status", vec![("jobId", "string")]),
        ("friday_job_output", vec![("jobId", "string"), ("after", "number"), ("limit", "number")]),
        ("friday_job_wait", vec![("jobId", "string"), ("timeoutMs", "number")]),
        ("friday_job_stop", vec![("jobId", "string")]),
    ] {
        let tool = tools
            .iter()
            .find(|tool| tool["function"]["name"] == name)
            .ok_or_else(|| format!("The production {name} tool was not advertised"))?;
        let schema = &tool["function"]["parameters"];
        let required = schema["required"]
            .as_array()
            .ok_or("Production plugin required fields were absent")?;
        for (field, kind) in fields {
            require(
                schema["properties"][field]["type"] == kind
                    && required.iter().any(|value| value == field),
                "The runtime altered a production plugin argument contract",
            )?;
        }
    }
    Ok(())
}

async fn serve_host_request(
    mut stream: TcpStream,
    captured: &Mutex<ProviderState>,
) -> Result<(), String> {
    let mut bytes = Vec::new();
    let mut buffer = [0_u8; 4096];
    let header_end = loop {
        if let Some(end) = bytes.windows(4).position(|part| part == b"\r\n\r\n") {
            require(
                end <= HEADER_LIMIT,
                "Host provider headers exceeded their bound",
            )?;
            break end + 4;
        }
        require(
            bytes.len() <= HEADER_LIMIT,
            "Host provider headers exceeded their bound",
        )?;
        let count = stream
            .read(&mut buffer)
            .await
            .map_err(|_| "Cannot read host provider headers")?;
        require(count > 0, "Host provider request ended before its headers")?;
        bytes.extend_from_slice(&buffer[..count]);
    };
    let headers = std::str::from_utf8(&bytes[..header_end])
        .map_err(|_| "Host provider headers were malformed")?;
    let mut lines = headers.split("\r\n");
    require(
        lines.next() == Some("POST /v1/chat/completions HTTP/1.1"),
        "The fixture received an unexpected provider method or route",
    )?;
    let mut length = None;
    let mut authorized = false;
    for line in lines {
        let Some((name, value)) = line.split_once(':') else {
            continue;
        };
        if name.eq_ignore_ascii_case("content-length") {
            require(
                length.is_none(),
                "Host provider received duplicate Content-Length",
            )?;
            length = Some(
                value
                    .trim()
                    .parse::<usize>()
                    .map_err(|_| "Invalid host provider body length")?,
            );
        }
        if name.eq_ignore_ascii_case("authorization") {
            authorized = value.trim() == format!("Bearer {PLACEHOLDER}");
        }
        require(
            !name.eq_ignore_ascii_case("transfer-encoding"),
            "Host provider requires bounded Content-Length",
        )?;
    }
    require(
        authorized,
        "The loopback provider did not receive the isolated placeholder",
    )?;
    let length = length.ok_or("Host provider Content-Length was absent")?;
    require(
        length > 0 && length <= 512 * 1024,
        "Host provider body exceeded its bound",
    )?;
    while bytes.len() < header_end + length {
        let remaining = (header_end + length - bytes.len()).min(buffer.len());
        let count = stream
            .read(&mut buffer[..remaining])
            .await
            .map_err(|_| "Cannot read host provider body")?;
        require(count > 0, "Host provider body ended early")?;
        bytes.extend_from_slice(&buffer[..count]);
    }
    let body: Value = serde_json::from_slice(&bytes[header_end..header_end + length])
        .map_err(|_| "Host provider request was not JSON")?;
    require(
        body["model"] == HOST_MODEL && body["stream"] == true,
        "The real runtime changed the synthetic provider identity or streaming mode",
    )?;
    check_plugin_schema(&body)?;
    let (stage, first) = {
        let mut state = captured.lock().map_err(|_| "Host provider lock failed")?;
        require(
            state.request_count < 32,
            "Host provider exceeded thirty-two scripted requests",
        )?;
        let stage = state
            .stage
            .ok_or("Host provider request had no scripted turn")?;
        let first = !state.emitted;
        if !first {
            require(
                !state.replies.iter().any(|(seen, _)| *seen == stage),
                "The runtime repeated a completed scripted turn",
            )?;
            let reply = body["messages"].as_array().and_then(|messages| {
                messages.iter().rev().find(|message| {
                    message["role"] == "tool" && message["tool_call_id"] == stage.call()
                })
            }).map(|message| text_content(&message["content"]))
                .filter(|reply| !reply.is_empty())
                .ok_or("The real runtime did not return its production plugin callback to the provider")?;
            state.replies.push((stage, reply));
        }
        state.emitted = true;
        state.request_count += 1;
        (stage, first)
    };
    let (delta, finish) = if first {
        let (tool, mut args) = stage.invocation();
        if stage == Stage::Research {
            let url = captured.lock().map_err(|_| "Host provider lock failed")?
                .research_url.clone().ok_or("The research stage has no fixture-owned source")?;
            args["argumentsJson"] = json!({"url":url,"instruction":"Capture exactly the fixture-owned source."}).to_string().into();
        }
        if args.get("jobId").is_some() {
            args["jobId"] = captured.lock().map_err(|_| "Host provider lock failed")?
                .job_id.clone().ok_or("The scripted job has no native identity")?.into();
        }
        (
            json!({"role":"assistant","tool_calls":[{"index":0,"id":stage.call(),"type":"function","function":{"name":tool,"arguments":args.to_string()}}]}),
            "tool_calls",
        )
    } else {
        (
            json!({"role":"assistant","content":format!("Synthetic {} check finished.", stage.label())}),
            "stop",
        )
    };
    let mut response = String::new();
    for choice in [
        json!({"index":0,"delta":delta,"finish_reason":null}),
        json!({"index":0,"delta":{},"finish_reason":finish}),
    ] {
        let chunk = json!({"id":"synthetic-production-plugin","object":"chat.completion.chunk","created":1,"model":HOST_MODEL,"choices":[choice]});
        response.push_str(&format!("data: {chunk}\n\n"));
    }
    response.push_str("data: [DONE]\n\n");
    let header = format!("HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-cache\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", response.len());
    stream
        .write_all(header.as_bytes())
        .await
        .map_err(|_| "Cannot write host provider headers")?;
    stream
        .write_all(response.as_bytes())
        .await
        .map_err(|_| "Cannot write host provider SSE")?;
    stream
        .shutdown()
        .await
        .map_err(|_| "Cannot close host provider response".into())
}

async fn prompt_stage(
    manager: &DshManager,
    provider: &HostProvider,
    runtime: &str,
    sdk_id: &str,
    directory: &str,
    stage: Stage,
) -> Result<Value, String> {
    provider.begin(stage)?;
    let receipt = manager
        .prompt_in_directory(
            runtime,
            sdk_id.into(),
            directory,
            format!(
                "Perform only the synthetic {} fixture turn through the FRIDAY host tools.",
                stage.label()
            ),
        )
        .await?;
    require(
        receipt["messageId"]
            .as_str()
            .is_some_and(|value| !value.is_empty()),
        "The host-action prompt had no durable message receipt",
    )?;
    owned_prompt_turn(manager, runtime, sdk_id, &receipt)?;
    Ok(receipt)
}

async fn wait_stage(
    manager: &DshManager,
    runtime: &str,
    sdk_id: &str,
    directory: &str,
) -> Result<(), String> {
    timeout(
        Duration::from_secs(20),
        manager.session_request_in_directory(runtime, "session/wait", sdk_id.into(), directory),
    )
    .await
    .map_err(|_| "The host-action runtime turn did not finish within twenty seconds")??;
    Ok(())
}

async fn host_preview(
    actions: &DshHostActions,
    session: &str,
    call: &str,
) -> Result<DshHostAction, String> {
    timeout(Duration::from_secs(20), async {
        loop {
            if let Some(action) = actions
                .list(session, Some(PROJECT_ID))?
                .into_iter()
                .find(|action| action.call_id == call)
            {
                if action.status == "awaiting_review" {
                    return Ok(action);
                }
                require(
                    !matches!(
                        action.status.as_str(),
                        "failed" | "refused" | "cancelled" | "interrupted" | "completed"
                    ),
                    "The host action terminated without a native preview",
                )?;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .map_err(|_| "The production plugin did not produce a native preview")?
}

fn callback_json(provider: &HostProvider, stage: Stage) -> Result<Value, String> {
    serde_json::from_str(&provider.reply(stage)?).map_err(|_| {
        format!(
            "The {} production plugin callback was not native JSON",
            stage.label()
        )
    })
}

fn counts(database: &Mutex<Database>) -> Result<(i64, i64, i64), String> {
    let db = database
        .lock()
        .map_err(|_| "Host fixture database lock failed")?;
    db.conn.query_row(
        "SELECT (SELECT COUNT(*) FROM dsh_host_actions),(SELECT COUNT(*) FROM runs),(SELECT COUNT(*) FROM inverse_receipts)",
        [], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
    ).map_err(|error| error.to_string())
}

async fn live_team_control(
    actions: &DshHostActions,
    runtime: &str,
    session: &str,
    request_id: &str,
    operation: Value,
) -> Result<DshControlRecord, String> {
    let diagnostic=format!("kind={:?} action={:?} enabled={:?} requestId={request_id}",
        operation.get("kind").and_then(Value::as_str), operation.get("action").and_then(Value::as_str), operation.get("enabled").and_then(Value::as_bool));
    let record=live_team_control_terminal(actions,runtime,session,request_id,operation).await?;
    require(record.status=="succeeded",&format!("Pinned upstream Team control did not succeed ({diagnostic}): {} {:?} {:?}",record.status,record.error_code,record.error))?;
    Ok(record)
}

async fn live_team_control_terminal(
    actions: &DshHostActions, runtime: &str, session: &str, request_id: &str, operation: Value,
) -> Result<DshControlRecord, String> {
    let operation:DshControlOperation=serde_json::from_value(operation).map_err(|e|e.to_string())?;
    let submitted=actions.control_submit(runtime,session,Some(PROJECT_ID),request_id,operation)?;
    let generation=submitted.runtime_generation.clone();
    timeout(Duration::from_secs(8),async {
        loop {
            let record=actions.control_get(session,Some(PROJECT_ID),request_id)?;
            require(record.runtime_id==runtime && record.runtime_generation==generation && record.session_id==session && record.project_id.as_deref()==Some(PROJECT_ID),"Pinned Team control lost captured native ownership")?;
            match record.status.as_str() {
                "succeeded"|"failed"|"cancelled"|"interrupted"|"reconcile_required" => return Ok(record),
                _ => tokio::time::sleep(Duration::from_millis(20)).await,
            }
        }
    }).await.map_err(|_|"The pinned upstream Team control did not settle within eight seconds".to_string())?
}

async fn live_team_operation(actions:&DshHostActions,runtime:&str,session:&str,operation:Value)->Result<DshControlRecord,String>{
    live_team_control(actions,runtime,session,&uuid::Uuid::now_v7().to_string(),operation).await
}

async fn exercise_team_controls(actions:&DshHostActions,runtime:&str,session:&str,sdk_id:&str)->Result<(),String>{
    live_team_operation(actions,runtime,session,json!({"kind":"team_set_enabled","enabled":true})).await?;
    let mut ids=Vec::new();
    let mut first_request=String::new();
    let description="x".repeat(16000);
    for number in 1..=3 {
        let request=uuid::Uuid::now_v7().to_string();
        let operation=json!({"kind":"team_create_task","subject":format!("Pinned task {number}"),"description":description,"blockedBy":[],"writeScopes":[]});
        let record=live_team_control(actions,runtime,session,&request,operation.clone()).await?;
        let id=record.result.as_ref().and_then(|r|r["taskId"].as_str()).ok_or("Pinned task creation returned no real upstream task ID")?.to_owned();
        require(record.result.as_ref().is_some_and(|r|r["revision"]==1),"Pinned task creation did not start at upstream revision one")?;
        if number==1 {
            first_request=request.clone();
            let replay=live_team_control(actions,runtime,session,&request,operation).await?;
            require(replay.result==record.result && replay.created_at==record.created_at,"Idempotent Team submission changed its original result")?;
        }
        ids.push(id);
    }
    let snapshot=actions.team_snapshot(session,Some(PROJECT_ID),0,32)?;
    require(snapshot.enabled && !snapshot.stale && !snapshot.reconcile_required && snapshot.total==3 && snapshot.tasks.len()==3
        && snapshot.tasks.iter().all(|task|task.description.len()==16000),"The real upstream board did not preserve all three long task descriptions")?;
    // Three 16,000-byte descriptions plus task metadata exceed the reviewed
    // 46KiB fragment, so this successful mirror proves production pagination.
    require(serde_json::to_vec(&snapshot.tasks).map_err(|e|e.to_string())?.len()>46*1024,"The Team fixture did not force multiple production snapshot fragments")?;
    let page0=actions.team_snapshot(session,Some(PROJECT_ID),0,1)?;
    let page1=actions.team_snapshot(session,Some(PROJECT_ID),1,1)?;
    require(page0.revision==page1.revision && page0.runtime_generation==page1.runtime_generation && page0.tasks[0].id!=page1.tasks[0].id,"Native Team pagination mixed board revisions or omitted a task")?;
    live_team_operation(actions,runtime,session,json!({"kind":"team_update_task","taskId":ids[1],"expectedRevision":1,"action":"set_dependencies","blockedBy":[ids[0]]})).await?;
    let blocked=actions.team_snapshot(session,Some(PROJECT_ID),0,32)?;
    require(blocked.tasks.iter().any(|t|t.id==ids[1] && !t.ready && t.revision==2),"The actual Team dependency did not block readiness at revision two")?;
    for (revision,action) in [(1,"claim"),(2,"release")] {
        live_team_operation(actions,runtime,session,json!({"kind":"team_update_task","taskId":ids[0],"expectedRevision":revision,"action":action})).await?;
    }
    live_team_operation(actions,runtime,session,json!({"kind":"team_update_task","taskId":ids[0],"expectedRevision":3,"action":"reassign","owner":sdk_id})).await?;
    let assigned=actions.team_snapshot(session,Some(PROJECT_ID),0,32)?;
    require(assigned.tasks.iter().any(|t|t.id==ids[0] && t.owner_id.as_deref()==Some(sdk_id) && t.status=="in_progress" && t.revision==4),"The upstream Team did not reassign to the exact root SDK ID")?;
    live_team_operation(actions,runtime,session,json!({"kind":"team_update_task","taskId":ids[0],"expectedRevision":4,"action":"edit","subject":"Edited through the native desktop control","writeScopes":["src"]})).await?;
    live_team_operation(actions,runtime,session,json!({"kind":"team_update_task","taskId":ids[0],"expectedRevision":5,"action":"complete"})).await?;
    let completed=actions.team_snapshot(session,Some(PROJECT_ID),0,32)?;
    require(completed.tasks.iter().any(|t|t.id==ids[1] && t.ready && t.revision==2),"Sibling completion did not update derived readiness without changing the dependent revision")?;
    live_team_operation(actions,runtime,session,json!({"kind":"team_update_task","taskId":ids[0],"expectedRevision":6,"action":"reopen"})).await?;
    for (revision,action) in [(7,"claim"),(8,"complete")] {
        live_team_operation(actions,runtime,session,json!({"kind":"team_update_task","taskId":ids[0],"expectedRevision":revision,"action":action})).await?;
    }
    live_team_operation(actions,runtime,session,json!({"kind":"team_update_task","taskId":ids[2],"expectedRevision":1,"action":"delete"})).await?;
    let before_disable=actions.team_snapshot(session,Some(PROJECT_ID),0,32)?;
    require(before_disable.total==2 && before_disable.tasks.iter().all(|t|t.id!=ids[2]),"Upstream Team delete did not remove only its unblocked task")?;
    let fault_request=uuid::Uuid::now_v7().to_string();
    let mode_fault=live_team_control_terminal(actions,runtime,session,&fault_request,json!({"kind":"team_set_enabled","enabled":false})).await?;
    require(mode_fault.status=="reconcile_required"
        && mode_fault.error_code.as_deref()==Some("FRIDAY_TEAM_MUTATION_UNCONFIRMED")
        && mode_fault.error.as_ref().is_some_and(|e|e.contains("ENOSPC") && e.contains("FRIDAY_PINNED_TEAM_MODE_FLUSH_ENOSPC_AFTER_APPEND")),
        "A coded failure from the actual pinned post-append Team mode flush lost its uncertainty evidence")?;
    let uncertain=actions.team_snapshot(session,Some(PROJECT_ID),0,32)?;
    require(!uncertain.enabled && uncertain.reconcile_required && uncertain.tasks==before_disable.tasks,
        "The actual pinned flush failure hid the appended disabled state or lost the preserved task mirror")?;
    let denied=actions.control_submit(runtime,session,Some(PROJECT_ID),&uuid::Uuid::now_v7().to_string(),
        serde_json::from_value(json!({"kind":"team_set_enabled","enabled":true})).map_err(|e|e.to_string())?);
    require(denied.is_err(),"A new Team mutation was admitted after coded post-append persistence failure")?;
    live_team_operation(actions,runtime,session,json!({"kind":"team_inspect"})).await?;
    let disabled=actions.team_snapshot(session,Some(PROJECT_ID),0,32)?;
    require(!disabled.enabled && !disabled.reconcile_required && disabled.tasks==before_disable.tasks && disabled.total==2,"Explicit upstream inspect did not reconcile disabled mode while retaining tasks")?;
    live_team_operation(actions,runtime,session,json!({"kind":"team_set_enabled","enabled":true})).await?;
    live_team_operation(actions,runtime,session,json!({"kind":"team_inspect"})).await?;
    let final_board=actions.team_snapshot(session,Some(PROJECT_ID),0,32)?;
    require(final_board.enabled && final_board.total==2 && final_board.tasks==before_disable.tasks,"Re-enabling Team mode or inspect recreated tasks or changed their revisions")?;
    require(actions.control_get(session,Some(PROJECT_ID),&first_request)?.status=="succeeded","The original idempotent creation receipt was not retained")?;
    require(actions.control_get(session,Some(PROJECT_ID),&fault_request)?.status=="reconcile_required","Reconciliation rewrote the historical coded-flush uncertainty")?;
    Ok(())
}

async fn job_callback(provider: &HostProvider, stage: Stage) -> Result<Value, String> {
    timeout(Duration::from_secs(12), async {
        loop {
            if let Ok(value) = callback_json(provider, stage) { return Ok(value); }
            tokio::time::sleep(Duration::from_millis(15)).await;
        }
    }).await.map_err(|_| format!("The pinned {} tool callback did not arrive", stage.label()))?
}

async fn exercise_background_jobs(
    provider: &HostProvider, manager: &DshManager, actions: &DshHostActions,
    runtime: &str, session: &str, sdk_id: &str, directory: &str,
) -> Result<(), String> {
    prompt_stage(manager, provider, runtime, sdk_id, directory, Stage::JobStart).await?;
    let started = job_callback(provider, Stage::JobStart).await?;
    wait_stage(manager, runtime, sdk_id, directory).await?;
    let job_id = started["nativeJobId"].as_str().ok_or("The actual job producer returned no native identity")?.to_owned();
    provider.state.lock().map_err(|_| "Host provider lock failed")?.job_id = Some(job_id.clone());
    let preview = host_preview(actions, session, Stage::JobStart.call()).await?;
    let pending = actions.job_get(session, Some(PROJECT_ID), &job_id)?;
    require(pending.pid.is_none() && pending.upstream_job_id.as_deref() == started["upstreamJobId"].as_str()
        && pending.action.id == preview.id && preview.tool == "shell.run" && preview.plan.as_ref().is_some_and(|plan| plan.tier == RiskTier::Red),
        "Background registration started a process before exact native Red review or lost its upstream binding")?;
    require(actions.job_archive_session(session, Some(PROJECT_ID), 0).is_err(), "An awaiting-review job could be hidden by session archival")?;
    prompt_stage(manager, provider, runtime, sdk_id, directory, Stage::JobStatus).await?;
    let status = job_callback(provider, Stage::JobStatus).await?;
    wait_stage(manager, runtime, sdk_id, directory).await?;
    require(status["id"] == job_id && status["status"] == "awaiting_review", "Pinned job status lost its exact waiting review")?;
    prompt_stage(manager, provider, runtime, sdk_id, directory, Stage::JobWait).await?;
    let waited = job_callback(provider, Stage::JobWait).await?;
    wait_stage(manager, runtime, sdk_id, directory).await?;
    require(waited["id"] == job_id && waited["status"] == "awaiting_review" && waited["pid"].is_null(), "A bounded wait cancelled or started an unapproved producer")?;
    let plan_id = preview.plan.as_ref().ok_or("The job review is absent")?.id.clone();
    let confirmation = actions.confirm(runtime, session, Some(PROJECT_ID), &preview.id, &plan_id, true);
    let streaming = async {
        timeout(Duration::from_secs(10), async {
            loop {
                let output = actions.job_read(session, Some(PROJECT_ID), &job_id, 0, 32768)?;
                if output.job.status == "running" && output.chunks.iter().any(|chunk| chunk.channel == "stdout" && chunk.text.contains("alpha α"))
                    && output.chunks.iter().any(|chunk| chunk.channel == "stderr" && chunk.text.contains("beta β")) { return Ok::<(), String>(()); }
                require(!matches!(output.job.status.as_str(), "failed" | "cancelled" | "interrupted" | "completed"), "The process settled before its live output could be observed")?;
                tokio::time::sleep(Duration::from_millis(15)).await;
            }
        }).await.map_err(|_| "Actual background stdout/stderr did not stream before completion".to_string())?
    };
    let (confirmed, observed) = tokio::join!(confirmation, streaming);
    confirmed?;
    observed?;
    wait_stage(manager, runtime, sdk_id, directory).await?;
    let completed = actions.job_get(session, Some(PROJECT_ID), &job_id)?;
    require(completed.status == "completed" && completed.joined_at.is_some(), "The real process did not join before job completion")?;
    let first = actions.job_read(session, Some(PROJECT_ID), &job_id, 0, 32768)?;
    let second = actions.job_read(session, Some(PROJECT_ID), &job_id, 0, 32768)?;
    require(json!(first.chunks) == json!(second.chunks) && first.next == second.next,
        "Independent native output observers consumed each other's byte cursor")?;
    prompt_stage(manager, provider, runtime, sdk_id, directory, Stage::JobOutput).await?;
    wait_stage(manager, runtime, sdk_id, directory).await?;
    let output = callback_json(provider, Stage::JobOutput)?;
    let text = output["chunks"].as_array().ok_or("The pinned output controller returned no chunks")?.iter()
        .filter_map(|chunk| chunk["text"].as_str()).collect::<String>();
    require(text.contains("alpha α") && text.contains("beta β") && text.contains("done 😀") && output["hasMore"] == false,
        "The actual pinned job controller lost process channels, Unicode text or final drain")?;

    prompt_stage(manager, provider, runtime, sdk_id, directory, Stage::JobCancelStart).await?;
    let cancel_started = job_callback(provider, Stage::JobCancelStart).await?;
    wait_stage(manager, runtime, sdk_id, directory).await?;
    let cancel_id = cancel_started["nativeJobId"].as_str().ok_or("The stoppable producer has no native job ID")?.to_owned();
    provider.state.lock().map_err(|_| "Host provider lock failed")?.job_id = Some(cancel_id.clone());
    let preview = host_preview(actions, session, Stage::JobCancelStart.call()).await?;
    let plan_id = preview.plan.as_ref().ok_or("The stoppable job has no native Red review")?.id.clone();
    let confirmation = actions.confirm(runtime, session, Some(PROJECT_ID), &preview.id, &plan_id, true);
    let stop = async {
        timeout(Duration::from_secs(10), async {
            loop {
                let output = actions.job_read(session, Some(PROJECT_ID), &cancel_id, 0, 32768)?;
                if output.job.pid.is_some() && output.chunks.iter().any(|chunk| chunk.text.contains("ready")) { break; }
                tokio::time::sleep(Duration::from_millis(15)).await;
            }
            prompt_stage(manager, provider, runtime, sdk_id, directory, Stage::JobStop).await?;
            let response = job_callback(provider, Stage::JobStop).await?;
            require(response["id"] == cancel_id && (response["status"] == "stopping" || response["status"] == "cancelled"), "The exact pinned stop did not request native cancellation")?;
            Ok::<(), String>(())
        }).await.map_err(|_| "The pinned process stop exceeded its bound".to_string())?
    };
    let (_cancelled_confirmation, stopped) = tokio::join!(confirmation, stop);
    stopped?;
    wait_stage(manager, runtime, sdk_id, directory).await?;
    // Confirmation cancellation releases its caller before the independently
    // supervised process and readers join. Observe that exact durable barrier.
    let stopped = timeout(Duration::from_secs(10), async {
        loop {
            let job = actions.job_get(session, Some(PROJECT_ID), &cancel_id)?;
            if job.joined_at.is_some() { return Ok::<_, String>(job); }
            tokio::time::sleep(Duration::from_millis(15)).await;
        }
    }).await.map_err(|_| format!("The real process stop did not join: {:?}", actions.job_get(session, Some(PROJECT_ID), &cancel_id)))??;
    require(stopped.status == "cancelled" && stopped.joined_at.is_some() && stopped.stop_requested_at.is_some(), &format!("The real process stop did not retain joined cancellation evidence: {stopped:?}"))?;
    prompt_stage(manager, provider, runtime, sdk_id, directory, Stage::JobStoppedWait).await?;
    wait_stage(manager, runtime, sdk_id, directory).await?;
    require(callback_json(provider, Stage::JobStoppedWait)?["status"] == "cancelled", "Waiting for the stopped producer lost its durable terminal result")?;
    require(provider.count()? == 30, "Background jobs used unexpected model calls or skipped scripted controls")?;

    // Retiring the owning SDK must revoke new admission while preserving its
    // cleanup-only observation until the actual native producer has joined.
    prompt_stage(manager, provider, runtime, sdk_id, directory, Stage::JobShutdownStart).await?;
    let retirement = job_callback(provider, Stage::JobShutdownStart).await?;
    let retirement_id = retirement["nativeJobId"].as_str().ok_or("The runtime shutdown job has no native identity")?.to_owned();
    let preview = host_preview(actions, session, Stage::JobShutdownStart.call()).await?;
    let plan_id = preview.plan.as_ref().ok_or("The runtime shutdown job has no native Red review")?.id.clone();
    wait_stage(manager, runtime, sdk_id, directory).await?;
    let confirmation = actions.confirm(runtime, session, Some(PROJECT_ID), &preview.id, &plan_id, true);
    let shutdown = async {
        timeout(Duration::from_secs(10), async {
            loop {
                let output = actions.job_read(session, Some(PROJECT_ID), &retirement_id, 0, 32768)?;
                if output.job.pid.is_some() && output.chunks.iter().any(|chunk| chunk.text.contains("ready")) { break; }
                tokio::time::sleep(Duration::from_millis(15)).await;
            }
            Ok::<(), String>(())
        }).await.map_err(|_| "The runtime shutdown process never became observable".to_string())??;
        manager.stop_owned(runtime).await
    };
    let (_retired_confirmation, shutdown) = tokio::join!(confirmation, shutdown);
    shutdown?;
    let retired = actions.job_get(session, Some(PROJECT_ID), &retirement_id)?;
    require(retired.status == "interrupted" && retired.spawn_attempted && retired.joined_at.is_some()
        && retired.result.as_ref().is_some_and(|result| result["stopped"] == true)
        && !manager.status().await.running,
        "SDK shutdown released its generation before native process-tree and reader settlement")?;
    require(provider.count()? == 32, "Runtime shutdown used unexpected model calls")?;
    Ok(())
}

async fn exercise_host_actions(
    executable: &Path,
    fixture: &OwnedFixture,
    provider: &HostProvider,
    manager: &DshManager,
    actions: &DshHostActions,
    agent: &AgentCore,
) -> Result<(), String> {
    let profile = ProviderProfile {
        request_headers: Vec::new(),
        id: "offline-host-actions".into(),
        name: "Isolated host-action fixture".into(),
        base_url: provider.base_url.clone(),
        model: HOST_MODEL.into(),
        light_model: HOST_MODEL.into(),
        api_mode: "chat".into(),
        has_key: false,
        fallback: false,
    };
    agent
        .glm
        .lock()
        .map_err(|_| "Cannot isolate fixture credentials")?
        .isolated_credentials = true;
    let mut fleet = crate::providers::models::get_default_models_fleet();
    require(!fleet.is_empty(), "The native model fixture fleet is empty")?;
    let mut model = fleet.remove(0);
    model.id = profile.id.clone();
    model.provider = format!("profile:{}", profile.id);
    model.name = profile.model.clone();
    model.base_url = profile.base_url.clone();
    model.api_key = None;
    agent
        .router
        .lock()
        .map_err(|_| "Cannot isolate the fixture model router")?
        .models = vec![model];
    let fault_path=fixture.home.join("pinned-team-flush-fault-fixture.mjs");
    std::fs::write(&fault_path,TEAM_FLUSH_FAULT_PLUGIN).map_err(|_|"Cannot write isolated pinned flush fault plugin")?;
    let fault_url=reqwest::Url::from_file_path(&fault_path).map_err(|_|"Cannot address isolated pinned flush fault plugin")?.to_string();
    let mut binding = DshProviderBinding::prepare_keyless_for_test(&profile, &fixture.home)?;
    binding.enable_test_plugin(&fault_url)?;
    let fingerprint = binding.identity.fingerprint()?;
    let session = format!("friday-host-{}", uuid::Uuid::now_v7());
    let sdk_id = format!("sdk-host-{}", uuid::Uuid::now_v7());
    {
        let db = agent
            .db
            .lock()
            .map_err(|_| "Host fixture database lock failed")?;
        db.save_setting(
            "desktop_settings_v2",
            &json!({"profiles":[profile.clone()]}).to_string(),
        )
        .map_err(|error| error.to_string())?;
        db.save_setting(
            "workspace_extensions_v1",
            &json!({"revision":17,"packages":[
                {"id":"offline-research","name":"Offline research","kind":"skill","version":"1.0.0","description":"Isolated offline skill fixture","instructions":"Use the supplied sources and retain their exact attribution.","source":"fixture/SKILL.md","enabled":true,"commands":[]},
                {"id":"offline-plugin","name":"Offline plugin","kind":"plugin","version":"1.0.0","description":"Isolated offline plugin fixture","instructions":"Read the exact original file through the ordinary reviewed native tool path.","source":"fixture/friday-plugin.json","enabled":true,"commands":[{"name":"Inspect original","tool":"fs.read","args":{"path":"scratch.txt"}}]},
                {"id":"offline-disabled","name":"Offline disabled","kind":"skill","version":"1.0.0","description":"Disabled offline skill fixture","instructions":"This disabled guidance must stay unavailable.","source":"fixture/disabled/SKILL.md","enabled":false,"commands":[]}
            ]}).to_string(),
        ).map_err(|error| error.to_string())?;
        db.workspace_save("project", &json!({"id":PROJECT_ID,"name":"Isolated host-action project","rootPath":fixture.workspace.to_string_lossy()})).map_err(|error| error.to_string())?;
        db.create_dsh_session(DshSessionRecord {
            runtime_config: None,
            id: session.clone(),
            sdk_session_id: sdk_id.clone(),
            project_id: Some(PROJECT_ID.into()),
            root: Some(fixture.workspace.to_string_lossy().into_owned()),
            profile: UPSTREAM_PROFILE.into(),
            provider: profile.id.clone(),
            model: profile.model.clone(),
            provider_fingerprint: Some(fingerprint.clone()),
            name: "Offline production host-action fixture".into(),
            status: DshSessionStatus::Created,
            created_at: 0,
            updated_at: 0,
            revision: 0,
        })
        .map_err(|error| error.to_string())?;
    }
    let params = DshStartParams {
        runtime_path: executable.to_string_lossy().into_owned(),
        profile: UPSTREAM_PROFILE.into(),
        dsh_home: Some(fixture.home.to_string_lossy().into_owned()),
        cwd: fixture.workspace.to_string_lossy().into_owned(),
        provider: PROVIDER_ROUTE.into(),
        model: HOST_MODEL.into(),
        approval_requests: true,
    };
    let status = manager.start(params.clone(), binding).await?;
    require(
        status.running && status.initialized,
        "The host-action runtime did not initialize",
    )?;
    let first_runtime = status
        .runtime_id
        .ok_or("The host-action runtime generation was absent")?;
    let mut exact_plugin = false;
    walk_owned(&fixture.home, |path| {
        if path.extension().is_some_and(|extension| extension == "mjs") {
            let bytes = std::fs::read(path).map_err(|_| "Cannot inspect staged host plugin")?;
            exact_plugin |= bytes.as_slice() == include_bytes!("dsh_host_plugin.mjs");
        }
        Ok(())
    })?;
    require(
        exact_plugin,
        "The manager did not stage the exact embedded production host plugin",
    )?;
    let directory = fixture.workspace.to_string_lossy();
    let path = fixture.workspace.join("scratch.txt");
    std::fs::write(&path, BEFORE).map_err(|_| "Cannot seed the owned write fixture")?;

    prompt_stage(
        manager,
        provider,
        &first_runtime,
        &sdk_id,
        &directory,
        Stage::Discovery,
    )
    .await?;
    wait_stage(manager, &first_runtime, &sdk_id, &directory).await?;
    let catalog = callback_json(provider, Stage::Discovery)?;
    let tools = catalog["tools"]
        .as_array()
        .ok_or("Native discovery returned no tool catalog")?;
    let write = tools
        .iter()
        .find(|tool| tool["name"] == "fs.write")
        .ok_or("Native discovery omitted fs.write")?;
    require(
        write["tier"] == "Amber"
            && write["schema"]["properties"]["path"]["type"] == "string"
            && write["schema"]["properties"]["content"]["type"] == "string",
        "Native discovery lost the exact write schema or risk tier",
    )?;
    require(
        catalog["offset"] == 0 && catalog["total"].as_u64().is_some_and(|total| total >= 1),
        "Native discovery lost pagination evidence",
    )?;
    require(
        actions.list(&session, Some(PROJECT_ID))?.is_empty(),
        "Tool discovery unexpectedly created a native action",
    )?;

    let write_prompt = prompt_stage(
        manager,
        provider,
        &first_runtime,
        &sdk_id,
        &directory,
        Stage::Write,
    )
    .await?;
    let preview = host_preview(actions, &session, WRITE_CALL).await?;
    let pending_turn = owned_prompt_turn(manager, &first_runtime, &sdk_id, &write_prompt)?;
    require(
        pending_turn.status == DshTurnStatus::Running && pending_turn.call_ids == [WRITE_CALL],
        "The reviewed tool call was not owned by the original spoken prompt",
    )?;
    require(
        manager
            .prompt_in_directory(
                &first_runtime,
                sdk_id.clone(),
                &directory,
                "Do not replace the pending instruction".into(),
            )
            .await
            .is_err(),
        "An overlapping instruction replaced a prompt awaiting native review",
    )?;
    require(
        manager
            .query_in_directory(
                &first_runtime,
                sdk_id.clone(),
                &directory,
                "Do not replace the pending instruction through the query route".into(),
            )
            .await
            .is_err(),
        "An overlapping query replaced a prompt awaiting native review",
    )?;
    let plan = preview
        .plan
        .as_ref()
        .ok_or("The native write preview had no plan")?;
    require(
        plan.tier == RiskTier::Amber
            && plan.status == "awaiting_confirm"
            && plan.steps.len() == 1
            && plan.run_id == preview.run_id,
        "The native write preview lost its single reviewed run",
    )?;
    let diff = plan
        .diff
        .as_deref()
        .ok_or("The native write preview had no diff")?;
    require(
        diff.contains("-before") && diff.contains("+after"),
        "The native preview did not contain the actual preimage and proposed content",
    )?;
    require(
        std::fs::read_to_string(&path).map_err(|_| "Cannot read unconfirmed fixture")? == BEFORE,
        "The production callback wrote before native confirmation",
    )?;
    require(
        provider.reply(Stage::Write).is_err() && provider.count()? == 3,
        "The production plugin returned before native confirmation",
    )?;
    require(
        preview.session_id == session
            && preview.sdk_session_id == sdk_id
            && preview.runtime_id == first_runtime
            && preview.thread_id == format!("harness-{session}")
            && preview.project_id.as_deref() == Some(PROJECT_ID)
            && preview.provider_profile_id == profile.id
            && preview.provider_fingerprint == fingerprint,
        "The native preview was not bound to its runtime, session, thread, project and provider",
    )?;
    let completed = actions
        .confirm(
            &first_runtime,
            &session,
            Some(PROJECT_ID),
            &preview.id,
            &plan.id,
            false,
        )
        .await?;
    wait_stage(manager, &first_runtime, &sdk_id, &directory).await?;
    completed_prompt_turn(
        manager,
        &first_runtime,
        &sdk_id,
        &write_prompt,
        "Synthetic write check finished.",
        &[WRITE_CALL],
    )?;
    let terminal = callback_json(provider, Stage::Write)?;
    let result = completed
        .result
        .as_ref()
        .ok_or("The confirmed write returned no real native result")?;
    let receipt = result
        .receipt_id
        .as_deref()
        .ok_or("The confirmed write returned no inverse receipt")?;
    require(
        completed.status == "completed"
            && result.allowed
            && result.undoable
            && result.tool_name == "fs.write"
            && terminal["actionId"] == completed.id
            && terminal["sessionId"] == session
            && terminal["runId"].as_str() == completed.run_id.as_deref()
            && terminal["result"]["receipt_id"] == receipt
            && terminal["result"]["output"]["bytes"] == AFTER.len(),
        "The production callback did not carry the exact native write result and receipt",
    )?;
    require(
        std::fs::read_to_string(&path).map_err(|_| "Cannot read confirmed fixture")? == AFTER,
        "Native confirmation did not apply the owned write",
    )?;
    {
        let db = agent
            .db
            .lock()
            .map_err(|_| "Host fixture database lock failed")?;
        let run = db
            .request_run(&preview.request_id)
            .map_err(|error| error.to_string())?
            .ok_or("The host action had no durable native run")?;
        require(
            Some(run.id.as_str()) == completed.run_id.as_deref()
                && run.thread_id == preview.thread_id
                && run.project_id.as_deref() == Some(PROJECT_ID)
                && run.provider_profile_id.as_deref() == Some(profile.id.as_str())
                && run.status == "completed",
            "The callback result did not match its durable native run",
        )?;
        require(
            db.valid_inverse(&run.id)
                .map_err(|error| error.to_string())?
                .as_deref()
                == Some(receipt),
            "The callback receipt was not the native run's valid inverse",
        )?;
    }

    prompt_stage(
        manager,
        provider,
        &first_runtime,
        &sdk_id,
        &directory,
        Stage::Read,
    )
    .await?;
    wait_stage(manager, &first_runtime, &sdk_id, &directory).await?;
    let readback = callback_json(provider, Stage::Read)?;
    require(
        readback["sessionId"] == session
            && readback["result"]["tool_name"] == "fs.read"
            && readback["result"]["allowed"] == true
            && readback["result"]["output"]["content"] == "after"
            && readback["result"]["output"]["lines_returned"] == 1,
        "The real fs.read callback did not return the confirmed file content",
    )?;

    prompt_stage(
        manager,
        provider,
        &first_runtime,
        &sdk_id,
        &directory,
        Stage::Cancel,
    )
    .await?;
    let cancelled_preview = host_preview(actions, &session, CANCEL_CALL).await?;
    let cancelled_plan = cancelled_preview
        .plan
        .as_ref()
        .ok_or("The cancelled write had no preview")?;
    require(
        !fixture.workspace.join("cancelled.txt").exists() && provider.reply(Stage::Cancel).is_err(),
        "The second write escaped its native preview",
    )?;
    let cancelled = actions.cancel(
        &first_runtime,
        &session,
        Some(PROJECT_ID),
        &cancelled_preview.id,
    )?;
    wait_stage(manager, &first_runtime, &sdk_id, &directory).await?;
    require(
        cancelled.status == "cancelled"
            && cancelled.result.is_none()
            && provider
                .reply(Stage::Cancel)?
                .to_ascii_lowercase()
                .contains("cancelled")
            && !fixture.workspace.join("cancelled.txt").exists(),
        "Cancelling the native preview did not end its real production callback without writing",
    )?;
    require(
        actions
            .confirm(
                &first_runtime,
                &session,
                Some(PROJECT_ID),
                &cancelled_preview.id,
                &cancelled_plan.id,
                false,
            )
            .await
            .is_err(),
        "A cancelled preview could still be confirmed",
    )?;
    require(
        actions.list(&session, Some(PROJECT_ID))?.len() == 3,
        "Discovery or callback retries created duplicate native actions",
    )?;

    manager.stop_owned(&first_runtime).await?;
    require(
        !manager.status().await.running,
        "Host runtime remained active before offline undo",
    )?;
    require(
        actions
            .execute(
                &first_runtime,
                &sdk_id,
                "live-host-offline",
                "fs.read",
                json!({"path":"scratch.txt"}),
            )
            .await
            .is_err(),
        "A stopped runtime retained native execution authority",
    )?;
    require(
        actions
            .undo(&session, Some(PROJECT_ID), &completed.id, "wrong-receipt")
            .is_err(),
        "Offline undo accepted an unrelated receipt",
    )?;
    actions.undo(&session, Some(PROJECT_ID), &completed.id, receipt)?;
    require(
        std::fs::read_to_string(&path).map_err(|_| "Cannot inspect offline undo")? == BEFORE,
        "Exact offline native undo did not restore the preimage",
    )?;
    require(
        actions
            .undo(&session, Some(PROJECT_ID), &completed.id, receipt)
            .is_err(),
        "An offline inverse receipt was usable twice",
    )?;
    let before_restart = counts(&agent.db)?;
    let requests_before_restart = provider.count()?;
    let mut restart_binding=DshProviderBinding::prepare_keyless_for_test(&profile, &fixture.home)?;
    restart_binding.enable_test_plugin(&fault_url)?;
    let restarted = manager
        .start(
            params,
            restart_binding,
        )
        .await?;
    require(
        restarted.running && restarted.initialized,
        "The host runtime did not restart",
    )?;
    let next_runtime = restarted
        .runtime_id
        .ok_or("Restarted host runtime generation was absent")?;
    require(
        next_runtime != first_runtime,
        "Restart reused the old native runtime identity",
    )?;
    require(
        manager.stop_owned(&first_runtime).await.is_err() && manager.status().await.running,
        "A delayed Stop from the first generation stopped its replacement",
    )?;
    manager
        .session_request_in_directory(&next_runtime, "session/resume", sdk_id.clone(), &directory)
        .await?;
    wait_stage(manager, &next_runtime, &sdk_id, &directory).await?;
    require(
        provider.count()? == requests_before_restart,
        "Resuming a completed runtime session replayed provider work",
    )?;
    require(
        manager
            .prompt_in_directory(
                &first_runtime,
                sdk_id.clone(),
                &directory,
                "stale runtime must not execute".into(),
            )
            .await
            .is_err(),
        "The old runtime generation could submit a new turn",
    )?;
    require(
        actions
            .confirm(
                &first_runtime,
                &session,
                Some(PROJECT_ID),
                &preview.id,
                &plan.id,
                false,
            )
            .await
            .is_err(),
        "The old runtime generation retained confirmation authority",
    )?;
    let stale = actions
        .execute(&next_runtime, &sdk_id, WRITE_CALL, "fs.write", write_args())
        .await;
    require(
        stale
            .as_ref()
            .err()
            .is_some_and(|error| error.contains("earlier runtime generation")),
        "The restarted runtime could replay an earlier native call",
    )?;
    prompt_stage(
        manager,
        provider,
        &next_runtime,
        &sdk_id,
        &directory,
        Stage::Stale,
    )
    .await?;
    wait_stage(manager, &next_runtime, &sdk_id, &directory).await?;
    require(
        provider
            .reply(Stage::Stale)?
            .contains("earlier runtime generation"),
        "The restarted production plugin did not return the native stale-call refusal",
    )?;
    require(
        counts(&agent.db)? == before_restart
            && std::fs::read_to_string(&path).map_err(|_| "Cannot inspect stale replay fixture")?
                == BEFORE
            && !fixture.workspace.join("cancelled.txt").exists(),
        "Restart or stale calls created a new action, run, receipt or write",
    )?;
    require(
        provider.count()? == 10,
        "The fixture did not complete exactly five production-plugin round trips",
    )?;
    for stage in [
        Stage::ExtensionCatalog,
        Stage::SkillGuidance,
        Stage::PluginCommand,
    ] {
        let receipt =
            prompt_stage(manager, provider, &next_runtime, &sdk_id, &directory, stage).await?;
        wait_stage(manager, &next_runtime, &sdk_id, &directory).await?;
        completed_prompt_turn(
            manager,
            &next_runtime,
            &sdk_id,
            &receipt,
            &format!("Synthetic {} check finished.", stage.label()),
            &[stage.call()],
        )?;
    }
    let extensions = callback_json(provider, Stage::ExtensionCatalog)?;
    let catalog = &extensions["result"]["output"];
    require(
        catalog["revision"] == "17" && catalog["total"] == 3
            && catalog["packages"].as_array().is_some_and(|packages| packages.iter().any(|package| package["id"] == "offline-disabled" && package["enabled"] == false)),
        "The real plugin did not discover the native installed-extension catalog and disabled state",
    )?;
    let skill = callback_json(provider, Stage::SkillGuidance)?;
    require(
        skill["result"]["output"]["instructions"]
            == "Use the supplied sources and retain their exact attribution."
            && skill["result"]["output"]["extension"]["source"] == "fixture/SKILL.md"
            && skill["result"]["output"]["executionStatus"] == "notExecuted",
        "The real plugin lost the installed skill's attributed guidance",
    )?;
    let plugin = callback_json(provider, Stage::PluginCommand)?;
    require(
        plugin["result"]["output"]["command"]["tool"] == "fs.read"
            && plugin["result"]["output"]["command"]["canonicalTool"] == "fs.read"
            && plugin["result"]["output"]["command"]["registered"] == true
            && plugin["result"]["output"]["command"]["riskTier"] == "Green"
            && plugin["result"]["output"]["command"]["arguments"] == json!({"path":"scratch.txt"})
            && plugin["result"]["output"]["command"]["argumentsValid"] == true
            && plugin["result"]["output"]["executionStatus"] == "notExecuted",
        "The real plugin did not return the exact schema-checked command as an unexecuted request",
    )?;
    let history = actions.list(&session, Some(PROJECT_ID))?;
    let expected_root = fixture
        .workspace
        .canonicalize()
        .map_err(|_| "The installed extension fixture root is unavailable")?;
    for (stage, expected_tool) in [
        (Stage::ExtensionCatalog, "extensions.list"),
        (Stage::SkillGuidance, "extensions.read"),
        (Stage::PluginCommand, "extensions.read"),
    ] {
        let envelope = callback_json(provider, stage)?;
        let action = history
            .iter()
            .find(|action| action.call_id == stage.call())
            .ok_or("The installed extension call has no saved native action")?;
        require(
            envelope["sessionId"] == session && envelope["actionId"] == action.id
                && envelope["result"]["allowed"] == true
                && envelope["result"]["tool_name"] == expected_tool
                && action.runtime_id == next_runtime && action.session_id == session
                && action.sdk_session_id == sdk_id && action.project_id.as_deref() == Some(PROJECT_ID)
                && action.provider_profile_id == profile.id && action.provider_fingerprint == fingerprint
                && action.root == expected_root.to_string_lossy()
                && action.tool == expected_tool && action.status == "completed",
            "Installed extension guidance lost its exact saved runtime/session/project/provider authority",
        )?;
        let db = agent
            .db
            .lock()
            .map_err(|_| "Host fixture database lock failed")?;
        let run = db
            .request_run(&action.request_id)
            .map_err(|error| error.to_string())?
            .ok_or("The installed extension action has no durable native run")?;
        require(
            Some(run.id.as_str()) == action.run_id.as_deref()
                && run.thread_id == action.thread_id
                && run.project_id == action.project_id
                && run.provider_profile_id.as_deref() == Some(profile.id.as_str())
                && run.status == "completed",
            "Installed extension guidance was not recorded against its exact native request/run",
        )?;
    }
    require(
        provider.count()? == 16 && history.len() == 6
            && history.iter().filter(|action| action.tool == "fs.read").count() == 1
            && history.iter().filter(|action| action.tool.starts_with("extensions.") && action.status == "completed").count() == 3
            && std::fs::read_to_string(&path).map_err(|_| "Cannot inspect extension fixture preimage")? == BEFORE,
        "Loading installed guidance replayed a command, changed its file, or lost its owned native action receipts",
    )?;
    require(
        manager.pending_requests().await?.is_empty(),
        "SDK approval was used instead of the native review path",
    )?;
    let before_controls=counts(&agent.db)?;
    exercise_team_controls(actions,&next_runtime,&session,&sdk_id).await?;
    require(provider.count()?==16 && counts(&agent.db)?==before_controls,
        "Desktop Team controls called the model or created unrelated native actions, runs or receipts")?;
    // Keep the process/review phase out of this enclosing fixture's inline
    // state so nested polling has more room on the normal Windows test stack.
    Box::pin(exercise_background_jobs(provider,manager,actions,&next_runtime,&session,&sdk_id,&directory)).await?;
    Ok(())
}

async fn run_host_case(executable: &Path) -> Result<(), String> {
    let fixture = OwnedFixture::create()?;
    let database = Arc::new(Mutex::new(
        Database::open_in_memory().map_err(|error| error.to_string())?,
    ));
    let agent = Arc::new(AgentCore::new(database.clone(), GlmConfig::default()));
    let actions = Arc::new(DshHostActions::new(agent.clone())?);
    let manager = DshManager::with_host_actions(database, actions.clone());
    let provider = HostProvider::start().await?;
    let result = timeout(
        Duration::from_secs(110),
        Box::pin(exercise_host_actions(executable, &fixture, &provider, &manager, &actions, &agent)),
    )
    .await
    .map_err(|_| "The production host-action fixture exceeded its overall bound".to_string())
    .and_then(|result| result);
    let status = manager.status().await;
    let request_count = provider.count();
    // Cleanup runs before any assertion error is propagated to the outer test.
    let stopped = manager.stop().await;
    let provider_stopped = provider.stop().await;
    let secret_scan = no_persisted_placeholder(&fixture.home);
    result.map_err(|error| format!("{error}; provider requests: {request_count:?}; runtime running: {}; diagnostics: {:?}; provider cleanup: {:?}", status.running, status.diagnostics, provider_stopped.as_ref().err()))?;
    stopped?;
    provider_stopped?;
    secret_scan
}

#[test]
fn pinned_fixture_orchestration_future_is_bounded() {
    fn bytes<A, F, Fut>(_: F) -> usize
    where F: FnOnce(A) -> Fut, Fut: std::future::Future {
        std::mem::size_of::<Fut>()
    }
    // This closure is never called: measure the orchestration type without
    // constructing a fixture, future, provider, process, or runtime.
    let run = bytes::<&'static Path, _, _>(|path| run_host_case(path));
    assert!(run <= 4096, "Pinned fixture orchestration grew to {run} bytes; keep its large phase futures heap-pinned");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "requires FRIDAY_DSH_LIVE_RUNTIME pointing to the existing, hash-pinned 0.2.2rc2 fixture"]
async fn pinned_runtime_host_actions_roundtrip() {
    let executable = pinned_executable()
        .expect("An explicitly staged and hash-pinned runtime fixture is required");
    Box::pin(run_host_case(&executable))
        .await
        .expect("The production plugin and native host-action round trip must succeed");
}
