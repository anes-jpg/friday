//! Separate, opt-in real member fixture. The only synthetic component is a
//! bounded loopback model; the pinned SDK, embedded plugin, native review,
//! tools, activation ledger and cleanup paths are the production ones.

use super::*;
use crate::dsh_host_actions::members::{DshMemberBinding, DshMemberProvider, DshMemberStatus};

const MEMBER_MODEL: &str = "friday-offline-member-model";
const SHARED_READ: &str = "live-member-shared-read";
const FIRST_WRITE: &str = "live-member-first-write";
const STOP_WRITE: &str = "live-member-stop-write";
const COLD_READ: &str = "live-member-cold-read";
const COLD_WRITE: &str = "live-member-cold-write";
const TREE_WRITE: &str = "live-member-tree-write";
const MEMBER_INPUT: &str = "owned member input\n";
const MEMBER_OUTPUT: &str = "reviewed member output\n";
const ROOT_RESPONSE: &str = "The isolated root read finished.";
const FIRST_RESPONSE: &str = "The isolated member read and reviewed write finished.";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum MemberLane {
    Root,
    First,
    Stop,
    Cold,
    Tree,
}

impl MemberLane {
    fn index(self) -> usize {
        match self {
            Self::Root => 0,
            Self::First => 1,
            Self::Stop => 2,
            Self::Cold => 3,
            Self::Tree => 4,
        }
    }

    fn marker(self) -> &'static str {
        match self {
            Self::Root => "[FRIDAY_MEMBER_ROOT]",
            Self::First => "[FRIDAY_MEMBER_FIRST]",
            Self::Stop => "[FRIDAY_MEMBER_STOP]",
            Self::Cold => "[FRIDAY_MEMBER_COLD]",
            Self::Tree => "[FRIDAY_MEMBER_TREE]",
        }
    }
}

#[derive(Default)]
struct MemberProviderState {
    requests: usize,
    steps: [usize; 5],
    replies: Vec<(MemberLane, String, Value)>,
}

struct MemberProvider {
    base_url: String,
    state: Arc<Mutex<MemberProviderState>>,
    shutdown: Option<oneshot::Sender<()>>,
    task: Option<JoinHandle<Result<(), String>>>,
}

impl MemberProvider {
    async fn start() -> Result<Self, String> {
        let listener = TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0))
            .await
            .map_err(|_| "Cannot bind the isolated member model")?;
        let address = listener
            .local_addr()
            .map_err(|_| "Cannot read the isolated member model address")?;
        let state = Arc::new(Mutex::new(MemberProviderState::default()));
        let captured = state.clone();
        let (shutdown, mut closing) = oneshot::channel();
        let task = tokio::spawn(async move {
            loop {
                let accepted = tokio::select! {
                    _ = &mut closing => return Ok(()),
                    accepted = listener.accept() => accepted.map_err(|_| "Cannot accept the isolated member model request")?,
                };
                require(
                    accepted.1.ip().is_loopback(),
                    "Member model peer was not loopback",
                )?;
                // Model responses never hold work open. Pending native Red
                // reviews, not a parked HTTP connection, keep children live.
                timeout(
                    Duration::from_secs(10),
                    serve_member_request(accepted.0, &captured),
                )
                .await
                .map_err(|_| "The isolated member model request exceeded ten seconds")??;
            }
        });
        Ok(Self {
            base_url: format!("http://{address}/v1"),
            state,
            shutdown: Some(shutdown),
            task: Some(task),
        })
    }

    fn reply(&self, lane: MemberLane, call: &str) -> Result<Value, String> {
        self.state
            .lock()
            .map_err(|_| "Member model state lock failed")?
            .replies
            .iter()
            .find(|(seen, id, _)| *seen == lane && id == call)
            .map(|(_, _, value)| value.clone())
            .ok_or_else(|| format!("The pinned member model has not received {lane:?}/{call}"))
    }

    fn summary(&self) -> Result<(usize, [usize; 5]), String> {
        let state = self
            .state
            .lock()
            .map_err(|_| "Member model state lock failed")?;
        Ok((state.requests, state.steps))
    }

    async fn stop(mut self) -> Result<(), String> {
        if let Some(shutdown) = self.shutdown.take() {
            let _ = shutdown.send(());
        }
        if let Some(mut task) = self.task.take() {
            match timeout(Duration::from_secs(3), &mut task).await {
                Ok(result) => result.map_err(|_| "The isolated member model task failed")??,
                Err(_) => {
                    task.abort();
                    let _ = task.await;
                    return Err("The isolated member model did not stop".into());
                }
            }
        }
        Ok(())
    }
}

impl Drop for MemberProvider {
    fn drop(&mut self) {
        if let Some(shutdown) = self.shutdown.take() {
            let _ = shutdown.send(());
        }
        if let Some(task) = self.task.take() {
            task.abort();
        }
    }
}

fn member_lane(body: &Value) -> Result<MemberLane, String> {
    let messages = body["messages"]
        .as_array()
        .ok_or("The pinned member request has no messages")?;
    // A fork inherits its root's old prompts, and a cold continuation inherits
    // the child's old prompts. Only the newest matching user input owns a lane.
    for message in messages
        .iter()
        .rev()
        .filter(|message| message["role"] == "user")
    {
        let content = text_content(&message["content"]);
        for lane in [
            MemberLane::Root,
            MemberLane::First,
            MemberLane::Stop,
            MemberLane::Cold,
            MemberLane::Tree,
        ] {
            if content.contains(lane.marker()) {
                return Ok(lane);
            }
        }
    }
    Err("The pinned member model received an unowned prompt".into())
}

fn member_tool_reply(body: &Value, call: &str, strict_json: bool) -> Result<Value, String> {
    let reply = body["messages"]
        .as_array()
        .and_then(|messages| {
            messages
                .iter()
                .rev()
                .find(|message| message["role"] == "tool" && message["tool_call_id"] == call)
        })
        .map(|message| text_content(&message["content"]))
        .filter(|reply| !reply.is_empty())
        .ok_or_else(|| format!("The pinned runtime omitted the real {call} callback"))?;
    match serde_json::from_str(&reply) {
        Ok(value) => Ok(value),
        Err(_) if !strict_json => Ok(Value::String(reply)),
        Err(_) => Err(format!("The real {call} callback was not native JSON")),
    }
}

fn member_tool_delta(call: &str, tool: &str, arguments: Value) -> Value {
    let args = json!({"tool":tool,"argumentsJson":arguments.to_string()});
    json!({"role":"assistant","tool_calls":[{"index":0,"id":call,"type":"function","function":{"name":"friday_action","arguments":args.to_string()}}]})
}

fn member_response(
    body: &Value,
    state: &mut MemberProviderState,
) -> Result<(Value, &'static str), String> {
    require(
        state.requests < 24,
        "The focused member fixture exceeded twenty-four model requests",
    )?;
    let lane = member_lane(body)?;
    let step = state.steps[lane.index()];
    let read = |call| member_tool_delta(call, "fs.read", json!({"path":"member-input.txt"}));
    let write = |call, path, content| {
        member_tool_delta(call, "fs.write", json!({"path":path,"content":content}))
    };
    let mut callback = None;
    let response = match (lane, step) {
        (MemberLane::Root | MemberLane::First, 0) => (read(SHARED_READ), "tool_calls"),
        (MemberLane::Root, 1) => {
            callback = Some((SHARED_READ, member_tool_reply(body, SHARED_READ, true)?));
            (json!({"role":"assistant","content":ROOT_RESPONSE}), "stop")
        }
        // The actual pinned service wakes the parent after child settlement.
        // These explicit, bounded acknowledgements cannot create native work.
        (MemberLane::Root, 2..=7) => (
            json!({"role":"assistant","content":"The isolated parent observed member settlement."}),
            "stop",
        ),
        (MemberLane::First, 1) => {
            callback = Some((SHARED_READ, member_tool_reply(body, SHARED_READ, true)?));
            (
                write(FIRST_WRITE, "member-output.txt", MEMBER_OUTPUT),
                "tool_calls",
            )
        }
        (MemberLane::First, 2) => {
            callback = Some((FIRST_WRITE, member_tool_reply(body, FIRST_WRITE, true)?));
            (json!({"role":"assistant","content":FIRST_RESPONSE}), "stop")
        }
        (MemberLane::Stop, 0) => (
            write(STOP_WRITE, "member-stopped.txt", "must not be written\n"),
            "tool_calls",
        ),
        (MemberLane::Tree, 0) => (
            write(TREE_WRITE, "member-tree.txt", "must not be written\n"),
            "tool_calls",
        ),
        (MemberLane::Cold, 0) => (read(COLD_READ), "tool_calls"),
        (MemberLane::Cold, 1) => {
            callback = Some((COLD_READ, member_tool_reply(body, COLD_READ, true)?));
            (
                write(COLD_WRITE, "member-cold.txt", "must not be written\n"),
                "tool_calls",
            )
        }
        (MemberLane::Stop, 1) | (MemberLane::Tree, 1) | (MemberLane::Cold, 2) => {
            let call = match lane {
                MemberLane::Stop => STOP_WRITE,
                MemberLane::Tree => TREE_WRITE,
                _ => COLD_WRITE,
            };
            // A cancellation can abort a turn before another model request,
            // or return its tool-error callback first. Either is bounded; the
            // native action/end journals prove cancellation independently.
            callback = Some((call, member_tool_reply(body, call, false)?));
            (
                json!({"role":"assistant","content":"The isolated unapproved member work stopped."}),
                "stop",
            )
        }
        _ => {
            return Err(format!(
                "Unexpected pinned member model turn {lane:?}/{step}"
            ))
        }
    };
    if let Some((call, value)) = callback {
        require(
            !state
                .replies
                .iter()
                .any(|(seen, id, _)| *seen == lane && id == call),
            "The pinned member callback was replayed",
        )?;
        state.replies.push((lane, call.into(), value));
    }
    state.steps[lane.index()] += 1;
    state.requests += 1;
    Ok(response)
}

async fn serve_member_request(
    mut stream: TcpStream,
    captured: &Mutex<MemberProviderState>,
) -> Result<(), String> {
    let mut bytes = Vec::new();
    let mut buffer = [0_u8; 4096];
    let header_end = loop {
        if let Some(end) = bytes.windows(4).position(|part| part == b"\r\n\r\n") {
            require(
                end <= HEADER_LIMIT,
                "Member model headers exceeded their bound",
            )?;
            break end + 4;
        }
        require(
            bytes.len() <= HEADER_LIMIT,
            "Member model headers exceeded their bound",
        )?;
        let count = stream
            .read(&mut buffer)
            .await
            .map_err(|_| "Cannot read member model headers")?;
        require(count > 0, "Member model request ended before its headers")?;
        bytes.extend_from_slice(&buffer[..count]);
    };
    let headers = std::str::from_utf8(&bytes[..header_end])
        .map_err(|_| "Member model headers were malformed")?;
    let mut lines = headers.split("\r\n");
    require(
        lines.next() == Some("POST /v1/chat/completions HTTP/1.1"),
        "The member model received an unexpected method or route",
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
                "The member model received duplicate Content-Length",
            )?;
            length = Some(
                value
                    .trim()
                    .parse::<usize>()
                    .map_err(|_| "Invalid member model body length")?,
            );
        }
        if name.eq_ignore_ascii_case("authorization") {
            authorized = value.trim() == format!("Bearer {PLACEHOLDER}");
        }
        require(
            !name.eq_ignore_ascii_case("transfer-encoding"),
            "The member model requires bounded Content-Length",
        )?;
    }
    require(
        authorized,
        "The member model did not receive the isolated placeholder",
    )?;
    let length = length.ok_or("Member model Content-Length was absent")?;
    require(
        length > 0 && length <= 512 * 1024,
        "Member model body exceeded its bound",
    )?;
    while bytes.len() < header_end + length {
        let remaining = (header_end + length - bytes.len()).min(buffer.len());
        let count = stream
            .read(&mut buffer[..remaining])
            .await
            .map_err(|_| "Cannot read member model body")?;
        require(count > 0, "Member model body ended early")?;
        bytes.extend_from_slice(&buffer[..count]);
    }
    let body: Value = serde_json::from_slice(&bytes[header_end..header_end + length])
        .map_err(|_| "Member model body was not JSON")?;
    require(
        body["model"] == MEMBER_MODEL && body["stream"] == true,
        "The member runtime changed its isolated model identity or streaming mode",
    )?;
    check_plugin_schema(&body)?;
    let (delta, finish) = {
        let mut state = captured
            .lock()
            .map_err(|_| "Member model state lock failed")?;
        member_response(&body, &mut state)?
    };
    let mut response = String::new();
    for choice in [
        json!({"index":0,"delta":delta,"finish_reason":null}),
        json!({"index":0,"delta":{},"finish_reason":finish}),
    ] {
        let chunk = json!({"id":"synthetic-production-members","object":"chat.completion.chunk","created":1,"model":MEMBER_MODEL,"choices":[choice]});
        response.push_str(&format!("data: {chunk}\n\n"));
    }
    response.push_str("data: [DONE]\n\n");
    let header = format!("HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-cache\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", response.len());
    stream
        .write_all(header.as_bytes())
        .await
        .map_err(|_| "Cannot write member model headers")?;
    stream
        .write_all(response.as_bytes())
        .await
        .map_err(|_| "Cannot write member model SSE")?;
    stream
        .shutdown()
        .await
        .map_err(|_| "Cannot close member model response".into())
}

async fn member_action(
    actions: &DshHostActions,
    session: &str,
    actor: &str,
    call: &str,
    status: &str,
) -> Result<DshHostAction, String> {
    timeout(Duration::from_secs(20), async {
        loop {
            if let Some(action) = actions
                .list(session, Some(PROJECT_ID))?
                .into_iter()
                .find(|action| action.sdk_session_id == actor && action.call_id == call)
            {
                if action.status == status {
                    return Ok(action);
                }
                require(
                    !matches!(
                        action.status.as_str(),
                        "failed" | "refused" | "cancelled" | "interrupted" | "completed"
                    ),
                    &format!(
                        "Member {call} terminated as {} before expected {status}: {:?}",
                        action.status, action.error
                    ),
                )?;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .map_err(|_| format!("Member {call} did not reach {status} within twenty seconds"))?
}

async fn member_epoch(
    actions: &DshHostActions,
    runtime: &str,
    root: &str,
    actor: &str,
    run: &str,
    settled: bool,
) -> Result<DshMemberBinding, String> {
    timeout(Duration::from_secs(20), async {
        loop {
            let member = actions.member_get(runtime, root, actor, run)?;
            if !settled || (member.ended_at.is_some() && member.cleanup_confirmed) {
                return Ok(member);
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .map_err(|_| format!("Member {actor}/{run} did not confirm its exact end and cleanup"))?
}

fn accepted_member(record: &DshControlRecord, member: &str) -> Result<(String, String), String> {
    let result = record
        .result
        .as_ref()
        .ok_or("The member control returned no accepted-input result")?;
    let run = result["runId"]
        .as_str()
        .filter(|value| !value.is_empty())
        .ok_or("The accepted member has no activation run ID")?;
    let message = result["messageId"]
        .as_str()
        .filter(|value| !value.is_empty())
        .ok_or("The accepted member has no inbox receipt")?;
    require(
        result["memberId"] == member && record.status == "succeeded",
        "The accepted control belongs to another child",
    )?;
    Ok((run.into(), message.into()))
}

fn assert_member_owner(
    member: &DshMemberBinding,
    runtime: &str,
    session: &str,
    root: &str,
    actor: &str,
    request: &str,
    run: &str,
    message: &str,
    profile: &ProviderProfile,
    fingerprint: &str,
    directory: &str,
) -> Result<(), String> {
    let canonical = Path::new(directory)
        .canonicalize()
        .map_err(|_| "Cannot canonicalize the owned member fixture folder")?;
    require(member.runtime_id == runtime && member.session_id == session && member.sdk_session_id == root
        && member.member_sdk_session_id == actor && member.parent_sdk_session_id == root
        && member.request_id == request && member.run_id == run && member.message_id == message
        && member.project_id.as_deref() == Some(PROJECT_ID) && member.root == canonical.to_string_lossy()
        && member.expected_project_root.as_deref() == Some(directory)
        && member.provider_profile_id == profile.id && member.provider_fingerprint == fingerprint
        && !member.id.is_empty() && !member.runtime_generation.is_empty()
        && member.thread_id == format!("harness-member-{}", member.id),
        "The accepted member lost its exact native root, actor, request, inbox, provider, folder or epoch owner")
}

fn assert_action_actor(action: &DshHostAction, member: &DshMemberBinding) -> Result<(), String> {
    require(
        action.session_id == member.session_id
            && action.sdk_session_id == member.member_sdk_session_id
            && action.member_binding_id.as_deref() == Some(member.id.as_str())
            && action.root_sdk_session_id.as_deref() == Some(member.sdk_session_id.as_str())
            && action.runtime_id == member.runtime_id
            && action.thread_id == member.thread_id
            && action.project_id == member.project_id
            && action.root == member.root
            && action.provider_profile_id == member.provider_profile_id
            && action.provider_fingerprint == member.provider_fingerprint,
        "The member tool action crossed its captured native actor or activation boundary",
    )
}

fn assert_cancelled_review(
    actions: &DshHostActions,
    session: &str,
    preview: &DshHostAction,
) -> Result<(), String> {
    let action = actions
        .list(session, Some(PROJECT_ID))?
        .into_iter()
        .find(|action| action.id == preview.id)
        .ok_or("The stopped member review disappeared")?;
    require(
        matches!(action.status.as_str(), "cancelled" | "interrupted")
            && action.result.is_none()
            && action.run_id == preview.run_id
            && action.plan.as_ref().map(|plan| &plan.id)
                == preview.plan.as_ref().map(|plan| &plan.id),
        "Stopping the member did not preserve and cancel its exact unapproved native review",
    )
}

async fn exercise_members(
    executable: &Path,
    fixture: &OwnedFixture,
    provider: &MemberProvider,
    manager: &DshManager,
    actions: &DshHostActions,
    agent: &AgentCore,
) -> Result<(), String> {
    let profile = ProviderProfile {
        request_headers: Vec::new(),
        id: "offline-members".into(),
        name: "Isolated member fixture".into(),
        base_url: provider.base_url.clone(),
        model: MEMBER_MODEL.into(),
        light_model: MEMBER_MODEL.into(),
        api_mode: "chat".into(),
        has_key: false,
        fallback: false,
    };
    agent
        .glm
        .lock()
        .map_err(|_| "Cannot isolate member fixture credentials")?
        .isolated_credentials = true;
    let mut fleet = crate::providers::models::get_default_models_fleet();
    require(
        !fleet.is_empty(),
        "The member fixture native model fleet is empty",
    )?;
    let mut model = fleet.remove(0);
    model.id = profile.id.clone();
    model.provider = format!("profile:{}", profile.id);
    model.name = profile.model.clone();
    model.base_url = profile.base_url.clone();
    model.api_key = None;
    agent
        .router
        .lock()
        .map_err(|_| "Cannot isolate the member fixture router")?
        .models = vec![model];
    let binding = DshProviderBinding::prepare_keyless_for_test(&profile, &fixture.home)?;
    let fingerprint = binding.identity.fingerprint()?;
    let session = format!("friday-members-{}", uuid::Uuid::now_v7());
    let root = format!("sdk-members-{}", uuid::Uuid::now_v7());
    let directory = fixture.workspace.to_string_lossy().into_owned();
    {
        let db = agent
            .db
            .lock()
            .map_err(|_| "Member fixture database lock failed")?;
        db.save_setting(
            "desktop_settings_v2",
            &json!({"profiles":[profile.clone()]}).to_string(),
        )
        .map_err(|error| error.to_string())?;
        db.workspace_save(
            "project",
            &json!({"id":PROJECT_ID,"name":"Isolated real members","rootPath":directory}),
        )
        .map_err(|error| error.to_string())?;
        db.create_dsh_session(DshSessionRecord {
            runtime_config: None,
            id: session.clone(),
            sdk_session_id: root.clone(),
            project_id: Some(PROJECT_ID.into()),
            root: Some(directory.clone()),
            profile: UPSTREAM_PROFILE.into(),
            provider: profile.id.clone(),
            model: profile.model.clone(),
            provider_fingerprint: Some(fingerprint.clone()),
            name: "Offline production member fixture".into(),
            status: DshSessionStatus::Created,
            created_at: 0,
            updated_at: 0,
            revision: 0,
        })
        .map_err(|error| error.to_string())?;
    }
    std::fs::write(fixture.workspace.join("member-input.txt"), MEMBER_INPUT)
        .map_err(|_| "Cannot seed the owned member input")?;
    let started = manager
        .start(
            DshStartParams {
                runtime_path: executable.to_string_lossy().into_owned(),
                profile: UPSTREAM_PROFILE.into(),
                dsh_home: Some(fixture.home.to_string_lossy().into_owned()),
                cwd: directory.clone(),
                provider: PROVIDER_ROUTE.into(),
                model: MEMBER_MODEL.into(),
                approval_requests: true,
            },
            binding,
        )
        .await?;
    require(
        started.running && started.initialized,
        "The member runtime did not initialize",
    )?;
    let runtime = started
        .runtime_id
        .ok_or("The member runtime generation was absent")?;
    let mut exact_plugin = false;
    walk_owned(&fixture.home, |path| {
        if path.extension().is_some_and(|extension| extension == "mjs") {
            exact_plugin |= std::fs::read(path)
                .map_err(|_| "Cannot inspect the staged member plugin")?
                .as_slice()
                == include_bytes!("dsh_host_plugin.mjs");
        }
        Ok(())
    })?;
    require(
        exact_plugin,
        "The real member fixture did not stage the byte-exact production plugin",
    )?;

    let root_prompt = manager
        .prompt_in_directory(
            &runtime,
            root.clone(),
            &directory,
            format!(
                "{} Read the owned fixture input through FRIDAY native tools.",
                MemberLane::Root.marker()
            ),
        )
        .await?;
    owned_prompt_turn(manager, &runtime, &root, &root_prompt)?;
    wait_stage(manager, &runtime, &root, &directory).await?;
    completed_prompt_turn(
        manager,
        &runtime,
        &root,
        &root_prompt,
        ROOT_RESPONSE,
        &[SHARED_READ],
    )?;
    let root_read = member_action(actions, &session, &root, SHARED_READ, "completed").await?;
    require(
        root_read.member_binding_id.is_none()
            && root_read.root_sdk_session_id.is_none()
            && root_read.thread_id == format!("harness-{session}"),
        "The root read was attributed to a child",
    )?;

    let first_id = uuid::Uuid::now_v7().to_string();
    let first_control = live_team_control(actions, &runtime, &session, &first_id, json!({
        "kind":"member_start","mode":"spawn","name":"reader","label":"Read and review the owned input",
        "prompt":format!("{} Read, then propose the scripted fixture write.", MemberLane::First.marker()),
    })).await?;
    let (first_run, first_message) = accepted_member(&first_control, &first_id)?;
    let first = member_epoch(actions, &runtime, &root, &first_id, &first_run, false).await?;
    assert_member_owner(
        &first,
        &runtime,
        &session,
        &root,
        &first_id,
        &first_id,
        &first_run,
        &first_message,
        &profile,
        &fingerprint,
        &directory,
    )?;
    require(
        first.provider == DshMemberProvider::Spawn && first.status == DshMemberStatus::Running,
        "The actual spawn did not create one admitted live activation",
    )?;
    let preview =
        member_action(actions, &session, &first_id, FIRST_WRITE, "awaiting_review").await?;
    let child_read = member_action(actions, &session, &first_id, SHARED_READ, "completed").await?;
    assert_action_actor(&child_read, &first)?;
    assert_action_actor(&preview, &first)?;
    require(root_read.call_id == child_read.call_id && root_read.id != child_read.id
        && root_read.request_id != child_read.request_id && root_read.thread_id != child_read.thread_id
        && root_read.run_id != child_read.run_id && child_read.id != preview.id && child_read.request_id != preview.request_id,
        "Root and child calls did not retain distinct native action, request, run and thread identities")?;
    let plan = preview
        .plan
        .as_ref()
        .ok_or("The child write had no native review preview")?;
    require(
        plan.tier == RiskTier::Red
            && !fixture.workspace.join("member-output.txt").exists()
            && provider.reply(MemberLane::First, FIRST_WRITE).is_err(),
        "The real member write escaped its separate native Red review",
    )?;
    require(
        actions
            .confirm(
                &runtime,
                &session,
                Some(PROJECT_ID),
                &preview.id,
                &plan.id,
                false,
            )
            .await
            .is_err()
            && !fixture.workspace.join("member-output.txt").exists(),
        "An implicit confirmation approved a Red member write",
    )?;
    let written = actions
        .confirm(
            &runtime,
            &session,
            Some(PROJECT_ID),
            &preview.id,
            &plan.id,
            true,
        )
        .await?;
    assert_action_actor(&written, &first)?;
    let write_result = written
        .result
        .as_ref()
        .ok_or("The confirmed member write has no native result")?;
    let receipt = write_result
        .receipt_id
        .as_deref()
        .ok_or("The confirmed member write has no inverse receipt")?;
    require(
        written.status == "completed"
            && write_result.allowed
            && write_result.undoable
            && write_result.tier == RiskTier::Red
            && write_result.tool_name == "fs.write"
            && std::fs::read_to_string(fixture.workspace.join("member-output.txt"))
                .map_err(|_| "Cannot read the reviewed member output")?
                == MEMBER_OUTPUT,
        "Explicit native Red review did not produce the exact real member file write",
    )?;
    let first_end = member_epoch(actions, &runtime, &root, &first_id, &first_run, true).await?;
    require(
        first_end.status == DshMemberStatus::Completed
            && first_end.output.as_deref() == Some(FIRST_RESPONSE)
            && first_end.revoked_at.is_some()
            && first_end.error.is_none(),
        "The real child did not settle with its output and exact successful disposal",
    )?;
    let child_reply = provider.reply(MemberLane::First, SHARED_READ)?;
    let write_reply = provider.reply(MemberLane::First, FIRST_WRITE)?;
    let root_reply = provider.reply(MemberLane::Root, SHARED_READ)?;
    require(
        root_reply["actionId"] == root_read.id
            && child_reply["actionId"] == child_read.id
            && child_reply["result"]["output"]["content"] == MEMBER_INPUT.trim_end()
            && write_reply["actionId"] == written.id
            && write_reply["result"]["receipt_id"] == receipt,
        "The synthetic model did not receive each exact real native callback and receipt",
    )?;
    {
        let db = agent
            .db
            .lock()
            .map_err(|_| "Member fixture database lock failed")?;
        let run = db
            .request_run(&written.request_id)
            .map_err(|error| error.to_string())?
            .ok_or("The member write has no durable native run")?;
        require(
            Some(run.id.as_str()) == written.run_id.as_deref()
                && run.thread_id == first.thread_id
                && run.project_id.as_deref() == Some(PROJECT_ID)
                && run.provider_profile_id.as_deref() == Some(profile.id.as_str())
                && run.status == "completed"
                && db
                    .valid_inverse(&run.id)
                    .map_err(|error| error.to_string())?
                    .as_deref()
                    == Some(receipt),
            "The member result lost its durable native run and exact inverse ownership",
        )?;
    }

    let stop_id = uuid::Uuid::now_v7().to_string();
    let stop_control = live_team_control(actions, &runtime, &session, &stop_id, json!({
        "kind":"member_start","mode":"fork","name":"stoppable","label":"Hold an unapproved fixture write",
        "prompt":format!("{} Propose only the scripted unapproved write.", MemberLane::Stop.marker()),
    })).await?;
    let (stop_run, stop_message) = accepted_member(&stop_control, &stop_id)?;
    let stop_member = member_epoch(actions, &runtime, &root, &stop_id, &stop_run, false).await?;
    assert_member_owner(
        &stop_member,
        &runtime,
        &session,
        &root,
        &stop_id,
        &stop_id,
        &stop_run,
        &stop_message,
        &profile,
        &fingerprint,
        &directory,
    )?;
    require(
        stop_member.provider == DshMemberProvider::Fork,
        "The real fork was not bound as a fork",
    )?;
    let stop_preview =
        member_action(actions, &session, &stop_id, STOP_WRITE, "awaiting_review").await?;
    assert_action_actor(&stop_preview, &stop_member)?;
    let stopped = live_team_operation(
        actions,
        &runtime,
        &session,
        json!({"kind":"member_stop","memberId":stop_id,"runId":stop_run}),
    )
    .await?;
    require(
        stopped.result.as_ref().is_some_and(|result| {
            result["memberId"] == stop_id
                && result["runId"] == stop_run
                && result["cleanupConfirmed"] == true
        }),
        "Exact member stop did not join the captured fork activation",
    )?;
    let stop_end = member_epoch(actions, &runtime, &root, &stop_id, &stop_run, true).await?;
    require(
        matches!(
            stop_end.status,
            DshMemberStatus::Completed | DshMemberStatus::Cancelled
        ) && stop_end.revoked_at.is_some()
            && stop_end.error.is_none(),
        "Stopping the fork lacked its exact terminal end and native revocation",
    )?;
    assert_cancelled_review(actions, &session, &stop_preview)?;
    require(
        !fixture.workspace.join("member-stopped.txt").exists(),
        "Stopping the member executed its unapproved write",
    )?;

    let message_id = uuid::Uuid::now_v7().to_string();
    let resumed = live_team_control(actions, &runtime, &session, &message_id, json!({
        "kind":"member_message","memberId":first_id,
        "prompt":format!("{} Read again, then hold the scripted unapproved write.", MemberLane::Cold.marker()),
    })).await?;
    let (cold_run, cold_message) = accepted_member(&resumed, &first_id)?;
    let cold = member_epoch(actions, &runtime, &root, &first_id, &cold_run, false).await?;
    assert_member_owner(
        &cold,
        &runtime,
        &session,
        &root,
        &first_id,
        &message_id,
        &cold_run,
        &cold_message,
        &profile,
        &fingerprint,
        &directory,
    )?;
    require(
        cold.id != first.id
            && cold.run_id != first.run_id
            && cold.message_id != first.message_id
            && cold.thread_id != first.thread_id
            && cold.runtime_generation == first.runtime_generation,
        "Cold delivery reused the prior activation's native binding, thread, run or inbox receipt",
    )?;
    let cold_preview =
        member_action(actions, &session, &first_id, COLD_WRITE, "awaiting_review").await?;
    let cold_read = member_action(actions, &session, &first_id, COLD_READ, "completed").await?;
    assert_action_actor(&cold_preview, &cold)?;
    assert_action_actor(&cold_read, &cold)?;
    require(
        member_epoch(actions, &runtime, &root, &first_id, &first_run, true).await? == first_end,
        "Cold continuation mutated the completed prior epoch",
    )?;

    let tree_id = uuid::Uuid::now_v7().to_string();
    let tree_control = live_team_control(actions, &runtime, &session, &tree_id, json!({
        "kind":"member_start","mode":"spawn","name":"tree-member","label":"Hold a second tree review",
        "prompt":format!("{} Propose only the scripted tree write.", MemberLane::Tree.marker()),
    })).await?;
    let (tree_run, tree_message) = accepted_member(&tree_control, &tree_id)?;
    let tree = member_epoch(actions, &runtime, &root, &tree_id, &tree_run, false).await?;
    assert_member_owner(
        &tree,
        &runtime,
        &session,
        &root,
        &tree_id,
        &tree_id,
        &tree_run,
        &tree_message,
        &profile,
        &fingerprint,
        &directory,
    )?;
    let tree_preview =
        member_action(actions, &session, &tree_id, TREE_WRITE, "awaiting_review").await?;
    assert_action_actor(&tree_preview, &tree)?;
    let inspected = live_team_operation(
        actions,
        &runtime,
        &session,
        json!({"kind":"members_inspect"}),
    )
    .await?;
    let roster = inspected
        .result
        .as_ref()
        .and_then(|result| result["members"].as_array())
        .ok_or("The real member catalog has no rows")?;
    require(
        [first_id.as_str(), stop_id.as_str(), tree_id.as_str()]
            .into_iter()
            .all(|id| roster.iter().any(|row| row["id"] == id)),
        "The actual upstream catalog omitted a durable child",
    )?;

    // Keep the cold epoch live until this exact-root drain: sendMessage exposes
    // no receipt.dispose for a cold materialization, so local cancel/end alone
    // would honestly leave cleanup unconfirmed.
    let drained = live_team_operation(
        actions,
        &runtime,
        &session,
        json!({"kind":"members_stop_all"}),
    )
    .await?;
    let drain = drained
        .result
        .as_ref()
        .ok_or("Tree stop returned no join evidence")?;
    let epochs = drain["epochs"]
        .as_array()
        .ok_or("Tree stop returned no exact epochs")?;
    require(
        drain["memberCount"] == 2
            && drain["admissionClosed"] == true
            && drain["cleanupConfirmed"] == true
            && epochs.len() == 2
            && epochs
                .iter()
                .any(|epoch| epoch["memberId"] == first_id && epoch["runId"] == cold_run)
            && epochs
                .iter()
                .any(|epoch| epoch["memberId"] == tree_id && epoch["runId"] == tree_run),
        "Whole-tree stop did not prove exactly the two captured live epochs and closed admission",
    )?;
    for (id, run, preview) in [
        (&first_id, &cold_run, &cold_preview),
        (&tree_id, &tree_run, &tree_preview),
    ] {
        let ended = member_epoch(actions, &runtime, &root, id, run, true).await?;
        require(
            matches!(
                ended.status,
                DshMemberStatus::Completed | DshMemberStatus::Cancelled
            ) && ended.revoked_at.is_some()
                && ended.error.is_none(),
            "Whole-tree drain did not settle an exact revoked activation",
        )?;
        assert_cancelled_review(actions, &session, preview)?;
    }
    require(
        !fixture.workspace.join("member-cold.txt").exists()
            && !fixture.workspace.join("member-tree.txt").exists(),
        "Whole-tree stop executed an unapproved native write",
    )?;
    for preview in [&stop_preview, &cold_preview, &tree_preview] {
        let plan = preview
            .plan
            .as_ref()
            .ok_or("A stopped member lost its native preview")?;
        require(
            actions
                .confirm(
                    &runtime,
                    &session,
                    Some(PROJECT_ID),
                    &preview.id,
                    &plan.id,
                    true,
                )
                .await
                .is_err(),
            "A stopped member review remained executable",
        )?;
    }
    wait_stage(manager, &runtime, &root, &directory).await?;
    let members = actions.member_list(&session, Some(PROJECT_ID))?;
    require(
        members.len() == 4
            && members.iter().all(|member| {
                member.binding.ended_at.is_some() && member.binding.cleanup_confirmed
            })
            && members
                .iter()
                .filter(|member| member.binding.member_sdk_session_id == first_id)
                .count()
                == 2,
        "The native ledger lost a historical epoch or retained unjoined member work",
    )?;
    let all_actions = actions.list(&session, Some(PROJECT_ID))?;
    require(
        all_actions.len() == 7,
        "The focused member case created unexpected native work",
    )?;
    let (requests, steps) = provider.summary()?;
    require(
        requests <= 24
            && (2..=8).contains(&steps[0])
            && steps[1] == 3
            && (1..=2).contains(&steps[2])
            && (2..=3).contains(&steps[3])
            && (1..=2).contains(&steps[4]),
        "The focused member model did not complete its bounded, independently owned scripted lanes",
    )?;
    Ok(())
}

async fn run_member_case(executable: &Path) -> Result<(), String> {
    let fixture = OwnedFixture::create()?;
    let database = Arc::new(Mutex::new(
        Database::open_in_memory().map_err(|error| error.to_string())?,
    ));
    let mut agent = AgentCore::new(database.clone(), GlmConfig::default());
    // Raise only this isolated registry definition's risk tier. The executor is
    // the real fs.write implementation, with its real preimage/receipt path.
    let registry = Arc::get_mut(&mut agent.tools)
        .ok_or("The member fixture registry was unexpectedly shared")?;
    let mut write = registry
        .get("fs.write")
        .ok_or("The native fs.write definition is absent")?
        .clone();
    write.tier = RiskTier::Red;
    registry.register(write);
    let agent = Arc::new(agent);
    let actions = Arc::new(DshHostActions::new(agent.clone())?);
    let manager = DshManager::with_host_actions(database, actions.clone());
    let provider = MemberProvider::start().await?;
    let result = timeout(
        Duration::from_secs(110),
        Box::pin(exercise_members(
            executable, &fixture, &provider, &manager, &actions, &agent,
        )),
    )
    .await
    .map_err(|_| "The focused production member fixture exceeded its overall bound".to_string())
    .and_then(|result| result);
    let status = manager.status().await;
    let summary = provider.summary();
    // Always tear down the owned runtime and loopback listener before surfacing
    // an assertion failure. No real provider, user folder or runtime download.
    let stopped = manager.stop().await;
    let provider_stopped = provider.stop().await;
    let secret_scan = no_persisted_placeholder(&fixture.home);
    result.map_err(|error| format!("{error}; member model: {summary:?}; runtime running: {}; diagnostics: {:?}; provider cleanup: {:?}", status.running, status.diagnostics, provider_stopped.as_ref().err()))?;
    stopped?;
    provider_stopped?;
    secret_scan
}

#[test]
fn pinned_member_fixture_orchestration_future_is_bounded() {
    fn bytes<A, F, Fut>(_: F) -> usize
    where
        F: FnOnce(A) -> Fut,
        Fut: std::future::Future,
    {
        std::mem::size_of::<Fut>()
    }
    // Type-only measurement: never constructs a process, provider or fixture.
    let run = bytes::<&'static Path, _, _>(|path| run_member_case(path));
    assert!(
        run <= 4096,
        "Pinned member fixture orchestration grew to {run} bytes; keep large phases heap-pinned"
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "requires FRIDAY_DSH_LIVE_RUNTIME pointing to the existing, hash-pinned 0.2.2rc2 fixture"]
async fn pinned_runtime_member_actions_roundtrip() {
    let executable = pinned_executable()
        .expect("An explicitly staged and hash-pinned runtime fixture is required");
    Box::pin(run_member_case(&executable)).await.expect(
        "The real pinned member launch, reviewed tools, cold epoch and tree cleanup must succeed",
    );
}
