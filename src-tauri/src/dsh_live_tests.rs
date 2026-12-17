//! Opt-in, offline integration coverage for the actual pinned SDK executable.
//!
//! Set `FRIDAY_DSH_LIVE_RUNTIME` to the already-staged 0.2.2rc2 Windows x64
//! executable, then run `pinned_runtime_bridge_roundtrip --ignored` through the
//! normal native test target. This fixture never downloads a runtime, reads the
//! Windows credential store, uses a real provider, or opens a user workspace.
//! The fixture pin deliberately matches the production provisioning pin.
//!
//! This checks content-free receipts, lifecycle and session-owned public text.
//! Raw SDK events, instructions and replay state remain private to the runtime.

use crate::dsh_messages::{DshMessageRecord, DshMessageRole};
use crate::dsh_provider::{DshProviderBinding, PROVIDER_ROUTE, UPSTREAM_PROFILE};
use crate::dsh_sdk::{DshEvent, DshManager, DshStartParams};
use crate::dsh_turns::{DshTurn, DshTurnStatus};
use crate::memory::db::Database;
use crate::memory::dsh_sessions::{DshSessionEvent, DshSessionRecord, DshSessionStatus};
use crate::settings::ProviderProfile;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::oneshot;
use tokio::task::JoinHandle;
use tokio::time::{timeout, Duration};
use windows::Win32::Security::Cryptography::{BCryptHash, BCRYPT_SHA256_ALG_HANDLE};

#[path = "dsh_host_live_tests.rs"]
mod host_actions;

#[path = "harness_schedule_live_tests.rs"]
mod schedules;

#[path = "harness_schedule_active_stop_live_tests.rs"]
mod schedule_active_stop;

#[path = "harness_schedule_engine_matrix_fixture.rs"]
pub(crate) mod engine_matrix_fixture;

const MODEL: &str = "friday-offline-bridge-model";
const PROMPT: &str = "Reply with one sentence for the offline bridge fixture. Do not use tools.";
const RESPONSE: &str = "FRIDAY offline runtime bridge fixture response.";
const PLACEHOLDER: &str = "friday-loopback-no-key";
const EXECUTABLE: &str = "deepseek-harness-sdk-runtime-win-x64.exe";
const EXECUTABLE_BYTES: u64 = 147_907_584;
const EXECUTABLE_SHA256: &str = "a3a56fad32059c85e520d892821e50ce5fe4ebcc88eac2c48839f4207efc8e39";
const SIDECAR: &str = "deepseek-harness-sdk-runtime-win-x64-rg.exe";
const SIDECAR_BYTES: u64 = 5_429_760;
const SIDECAR_SHA256: &str = "f9dde63498b3193f098355dbec97af99dc4f6b8fa0df5ed04114a03012c042cb";
const HEADER_LIMIT: usize = 16 * 1024;
const BODY_LIMIT: usize = 128 * 1024;

fn require(condition: bool, message: &str) -> Result<(), String> {
    condition.then_some(()).ok_or_else(|| message.to_string())
}

fn owned_prompt_turn(
    manager: &DshManager,
    runtime: &str,
    sdk_session: &str,
    receipt: &Value,
) -> Result<DshTurn, String> {
    let id = receipt["fridayTurnId"]
        .as_str()
        .ok_or("The real runtime prompt has no FRIDAY turn identity")?;
    let message = receipt["messageId"]
        .as_str()
        .ok_or("The real runtime prompt has no enqueue identity")?;
    require(
        receipt["runtimeId"] == runtime,
        "The prompt receipt belongs to another runtime generation",
    )?;
    let turn = manager.turn_snapshot(runtime, sdk_session, id)?;
    require(
        turn.id == id
            && turn.runtime_id == runtime
            && turn.sdk_session_id == sdk_session
            && turn.message_id.as_deref() == Some(message),
        "The native prompt snapshot lost its exact enqueue/session/runtime ownership",
    )?;
    Ok(turn)
}

fn completed_prompt_turn(
    manager: &DshManager,
    runtime: &str,
    sdk_session: &str,
    receipt: &Value,
    response: &str,
    calls: &[&str],
) -> Result<DshTurn, String> {
    let turn = owned_prompt_turn(manager, runtime, sdk_session, receipt)?;
    require(
        turn.status == DshTurnStatus::Completed
            && turn.turn.is_some()
            && turn.response == response
            && turn.call_ids.iter().map(String::as_str).collect::<Vec<_>>() == calls,
        "The real runtime did not correlate the exact prompt's final response and tool calls",
    )?;
    Ok(turn)
}

fn verify_pin(path: &Path, length: u64, expected_hash: &str) -> Result<(), String> {
    let metadata = std::fs::symlink_metadata(path)
        .map_err(|_| "The explicitly staged runtime fixture is unavailable")?;
    require(
        metadata.is_file() && !metadata.file_type().is_symlink() && metadata.len() == length,
        "Runtime fixture length/type does not match the pinned release",
    )?;
    let bytes = std::fs::read(path).map_err(|_| "Cannot read the staged runtime fixture")?;
    let mut digest = [0_u8; 32];
    let status = unsafe { BCryptHash(BCRYPT_SHA256_ALG_HANDLE, None, &bytes, &mut digest) };
    require(
        status.0 >= 0,
        "Cannot fingerprint the staged runtime fixture",
    )?;
    let hash: String = digest.iter().map(|byte| format!("{byte:02x}")).collect();
    require(
        hash == expected_hash,
        "Runtime fixture SHA-256 does not match the pinned release",
    )
}

fn pinned_executable() -> Result<PathBuf, String> {
    let configured = std::env::var_os("FRIDAY_DSH_LIVE_RUNTIME").ok_or(
        "Set FRIDAY_DSH_LIVE_RUNTIME to an existing pinned fixture; no download is performed",
    )?;
    let path = PathBuf::from(configured);
    require(
        path.is_absolute() && path.file_name().is_some_and(|name| name == EXECUTABLE),
        "The runtime fixture must be an absolute path to the pinned executable",
    )?;
    verify_pin(&path, EXECUTABLE_BYTES, EXECUTABLE_SHA256)?;
    let parent = path
        .parent()
        .ok_or("The runtime fixture needs a parent directory")?;
    verify_pin(&parent.join(SIDECAR), SIDECAR_BYTES, SIDECAR_SHA256)?;
    path.canonicalize()
        .map_err(|_| "Cannot resolve the verified runtime fixture".into())
}

struct OwnedFixture {
    root: PathBuf,
    home: PathBuf,
    workspace: PathBuf,
    // Removed by the fresh-process runner only after its actual guardian joins.
    retain_for_native_epoch: bool,
}

impl OwnedFixture {
    fn create() -> Result<Self, String> {
        let root = std::env::temp_dir().join(format!("friday-dsh-live-{}", uuid::Uuid::now_v7()));
        std::fs::create_dir(&root).map_err(|_| "Cannot create the isolated fixture directory")?;
        let fixture = Self {
            home: root.join("home"),
            workspace: root.join("workspace"),
            root,
            retain_for_native_epoch: false,
        };
        std::fs::create_dir(&fixture.home)
            .map_err(|_| "Cannot create the isolated Harness home")?;
        std::fs::create_dir(&fixture.workspace)
            .map_err(|_| "Cannot create the isolated workspace")?;
        Ok(fixture)
    }
}

impl Drop for OwnedFixture {
    fn drop(&mut self) {
        if self.retain_for_native_epoch { return; }
        // `root` is reserved with create_dir above and is never caller supplied.
        if std::fs::remove_dir_all(&self.root).is_err() {
            eprintln!("The isolated Harness fixture directory could not be fully removed");
        }
    }
}

#[derive(Clone, Debug)]
struct ObservedRequest {
    method: String,
    path: String,
    model: String,
    expected_authorization: bool,
    streaming: bool,
    contains_fixture_prompt: bool,
}

struct MockProvider {
    base_url: String,
    requests: Arc<Mutex<Vec<ObservedRequest>>>,
    shutdown: oneshot::Sender<()>,
    task: JoinHandle<Result<(), String>>,
}

impl MockProvider {
    async fn start(mode: &'static str) -> Result<Self, String> {
        let listener = TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0))
            .await
            .map_err(|_| "Cannot bind the loopback-only fixture provider")?;
        let address = listener
            .local_addr()
            .map_err(|_| "Cannot inspect the fixture listener")?;
        let requests = Arc::new(Mutex::new(Vec::new()));
        let captured = requests.clone();
        let (shutdown, mut stopped) = oneshot::channel();
        let task = tokio::spawn(async move {
            loop {
                tokio::select! {
                    _ = &mut stopped => return Ok(()),
                    accepted = listener.accept() => {
                        let (stream, peer) = accepted.map_err(|_| "Fixture provider accept failed")?;
                        require(peer.ip().is_loopback(), "Fixture received a non-loopback connection")?;
                        timeout(Duration::from_secs(10), serve_request(stream, mode, &captured))
                            .await.map_err(|_| "Fixture provider request timed out")??;
                    }
                }
            }
        });
        Ok(Self {
            base_url: format!("http://{address}/v1"),
            requests,
            shutdown,
            task,
        })
    }

    fn observed(&self) -> Result<Vec<ObservedRequest>, String> {
        self.requests
            .lock()
            .map(|items| items.clone())
            .map_err(|_| "Fixture request capture is unavailable".into())
    }

    async fn stop(self) -> Result<(), String> {
        let _ = self.shutdown.send(());
        let mut task = self.task;
        match timeout(Duration::from_secs(3), &mut task).await {
            Ok(result) => result.map_err(|_| "Fixture provider task failed")?,
            Err(_) => {
                task.abort();
                let _ = task.await;
                Err("Fixture provider did not stop within its bounded cleanup interval".into())
            }
        }
    }
}

async fn serve_request(
    mut stream: TcpStream,
    mode: &str,
    captured: &Mutex<Vec<ObservedRequest>>,
) -> Result<(), String> {
    let mut bytes = Vec::new();
    let mut buffer = [0_u8; 4096];
    let header_end = loop {
        if let Some(end) = bytes.windows(4).position(|window| window == b"\r\n\r\n") {
            require(
                end <= HEADER_LIMIT,
                "Fixture HTTP headers exceeded their bound",
            )?;
            break end + 4;
        }
        require(
            bytes.len() <= HEADER_LIMIT,
            "Fixture HTTP headers exceeded their bound",
        )?;
        let count = stream
            .read(&mut buffer)
            .await
            .map_err(|_| "Cannot read fixture HTTP headers")?;
        require(count != 0, "Fixture HTTP request ended before its headers")?;
        bytes.extend_from_slice(&buffer[..count]);
    };
    let headers = std::str::from_utf8(&bytes[..header_end])
        .map_err(|_| "Fixture HTTP headers were malformed")?;
    let mut lines = headers.split("\r\n");
    let mut request_line = lines
        .next()
        .ok_or("Fixture HTTP request line is absent")?
        .split_whitespace();
    let method = request_line
        .next()
        .ok_or("Fixture HTTP method is absent")?
        .to_string();
    let path = request_line
        .next()
        .ok_or("Fixture HTTP route is absent")?
        .to_string();
    let mut length = None;
    let mut expected_authorization = false;
    for line in lines {
        let Some((name, value)) = line.split_once(':') else {
            continue;
        };
        if name.eq_ignore_ascii_case("content-length") {
            length = Some(
                value
                    .trim()
                    .parse::<usize>()
                    .map_err(|_| "Fixture body length is invalid")?,
            );
        }
        if name.eq_ignore_ascii_case("authorization") {
            expected_authorization = value.trim() == format!("Bearer {PLACEHOLDER}");
        }
        require(
            !name.eq_ignore_ascii_case("transfer-encoding"),
            "The fixture requires a bounded Content-Length request",
        )?;
    }
    let length = length.ok_or("Fixture HTTP Content-Length is absent")?;
    require(
        length > 0 && length <= BODY_LIMIT,
        "Fixture HTTP body exceeded its bound",
    )?;
    while bytes.len() < header_end + length {
        let remaining = (header_end + length - bytes.len()).min(buffer.len());
        let count = stream
            .read(&mut buffer[..remaining])
            .await
            .map_err(|_| "Cannot read the fixture HTTP body")?;
        require(count != 0, "Fixture HTTP body ended early")?;
        bytes.extend_from_slice(&buffer[..count]);
    }
    let body: Value = serde_json::from_slice(&bytes[header_end..header_end + length])
        .map_err(|_| "Fixture HTTP body was not valid JSON")?;
    let observation = ObservedRequest {
        method,
        path,
        model: body
            .get("model")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string(),
        expected_authorization,
        streaming: body.get("stream").and_then(Value::as_bool) == Some(true),
        contains_fixture_prompt: body.to_string().contains(PROMPT),
    };
    {
        let mut requests = captured
            .lock()
            .map_err(|_| "Fixture request capture is unavailable")?;
        require(
            requests.len() < 8,
            "Fixture provider request count exceeded its bound",
        )?;
        requests.push(observation);
    }
    let response = if mode == "chat" {
        chat_sse()
    } else {
        responses_sse()
    };
    let header = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-cache\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        response.len()
    );
    stream
        .write_all(header.as_bytes())
        .await
        .map_err(|_| "Cannot write fixture HTTP headers")?;
    stream
        .write_all(response.as_bytes())
        .await
        .map_err(|_| "Cannot write fixture SSE body")?;
    stream
        .shutdown()
        .await
        .map_err(|_| "Cannot close the fixture HTTP response".to_string())
}

fn chat_sse() -> String {
    let chunks = [
        json!({"choices":[{"index":0,"delta":{"role":"assistant","content":RESPONSE},"finish_reason":null}]}),
        json!({"choices":[{"index":0,"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":16,"completion_tokens":8,"total_tokens":24}}),
    ];
    let mut response = String::new();
    for mut chunk in chunks {
        chunk["id"] = json!("chatcmpl-friday-offline");
        chunk["object"] = json!("chat.completion.chunk");
        chunk["created"] = json!(1);
        chunk["model"] = json!(MODEL);
        response.push_str(&format!("data: {chunk}\n\n"));
    }
    response.push_str("data: [DONE]\n\n");
    response
}

fn responses_sse() -> String {
    let item = json!({"type":"message","id":"msg_friday_offline","role":"assistant","status":"in_progress","content":[]});
    let output = json!({"type":"message","id":"msg_friday_offline","role":"assistant","status":"completed","content":[{"type":"output_text","text":RESPONSE,"annotations":[]}]});
    let events = [
        (
            "response.created",
            json!({"response":{"id":"resp_friday_offline","object":"response","created_at":1,"model":MODEL,"status":"in_progress","output":[]}}),
        ),
        (
            "response.output_item.added",
            json!({"output_index":0,"item":item}),
        ),
        (
            "response.content_part.added",
            json!({"item_id":"msg_friday_offline","output_index":0,"content_index":0,"part":{"type":"output_text","text":"","annotations":[]}}),
        ),
        (
            "response.output_text.delta",
            json!({"item_id":"msg_friday_offline","output_index":0,"content_index":0,"delta":RESPONSE}),
        ),
        (
            "response.output_text.done",
            json!({"item_id":"msg_friday_offline","output_index":0,"content_index":0,"text":RESPONSE}),
        ),
        (
            "response.content_part.done",
            json!({"item_id":"msg_friday_offline","output_index":0,"content_index":0,"part":output["content"][0]}),
        ),
        (
            "response.output_item.done",
            json!({"output_index":0,"item":output}),
        ),
        (
            "response.completed",
            json!({"response":{"id":"resp_friday_offline","object":"response","created_at":1,"model":MODEL,"status":"completed","output":[output],"usage":{"input_tokens":16,"output_tokens":8,"total_tokens":24,"input_tokens_details":{"cached_tokens":0}}}}),
        ),
    ];
    let mut response = String::new();
    for (sequence, (event, mut value)) in events.into_iter().enumerate() {
        value["type"] = json!(event);
        value["sequence_number"] = json!(sequence);
        response.push_str(&format!("event: {event}\ndata: {value}\n\n"));
    }
    response
}

fn saved_events(
    database: &Mutex<Database>,
    session_id: &str,
) -> Result<Vec<DshSessionEvent>, String> {
    database
        .lock()
        .map_err(|_| "Fixture database lock is unavailable")?
        .list_dsh_session_events(session_id, 0, 200)
        .map_err(|_| "Cannot read fixture session receipts".into())
}

fn saved_messages(
    database: &Mutex<Database>,
    session_id: &str,
) -> Result<Vec<DshMessageRecord>, String> {
    database
        .lock()
        .map_err(|_| "Fixture database lock is unavailable")?
        .list_dsh_messages(session_id, None, 32)
        .map_err(|_| "Cannot read the fixture conversation".into())
}

fn check_conversation(
    messages: &[DshMessageRecord],
    session_id: &str,
    turns: usize,
) -> Result<(), String> {
    require(
        messages.len() == turns * 2
            && messages.iter().enumerate().all(|(index, message)| {
                message.session_id == session_id
                    && message.sequence == index as i64 + 1
                    && !message.truncated
                    && if index % 2 == 0 {
                        message.role == DshMessageRole::User && message.text == PROMPT
                    } else {
                        message.role == DshMessageRole::Assistant && message.text == RESPONSE
                    }
            }),
        "The runtime conversation is missing, duplicated, out of order or bound to another session",
    )
}

fn check_notifications(events: &[DshEvent], runtime_id: &str, sdk_id: &str) -> Result<(), String> {
    let own: Vec<_> = events
        .iter()
        .filter(|event| event.session_id.as_deref() == Some(sdk_id))
        .collect();
    require(
        own.iter().all(|event| event.runtime_id == runtime_id),
        "A notification used the wrong process generation",
    )?;
    require(
        own.iter().any(|event| event.method == "session.event"),
        "The real runtime emitted no session event",
    )?;
    let running = own.iter().position(|event| {
        event.method == "session.status" && event.state.as_deref() == Some("running")
    });
    let idle = own.iter().rposition(|event| {
        event.method == "session.status" && event.state.as_deref() == Some("idle")
    });
    require(
        matches!((running, idle), (Some(start), Some(end)) if start < end),
        "The real runtime did not emit ordered running-to-idle notifications",
    )
}

fn walk_owned(
    home: &Path,
    mut visit: impl FnMut(&Path) -> Result<(), String>,
) -> Result<(), String> {
    let mut pending = vec![home.to_path_buf()];
    let mut count = 0;
    while let Some(directory) = pending.pop() {
        for entry in
            std::fs::read_dir(directory).map_err(|_| "Cannot inspect the isolated Harness home")?
        {
            let entry = entry.map_err(|_| "Cannot inspect an isolated Harness entry")?;
            count += 1;
            require(
                count <= 512,
                "Isolated Harness fixture entry bound was exceeded",
            )?;
            let kind = entry
                .file_type()
                .map_err(|_| "Cannot inspect isolated Harness entry type")?;
            require(
                !kind.is_symlink(),
                "Isolated Harness fixture unexpectedly contains a symlink",
            )?;
            let path = entry.path();
            visit(&path)?;
            if kind.is_dir() {
                pending.push(path);
            }
        }
    }
    Ok(())
}

fn no_persisted_placeholder(home: &Path) -> Result<(), String> {
    let mut total = 0_u64;
    walk_owned(home, |path| {
        if path.is_file() {
            let length = path
                .metadata()
                .map_err(|_| "Cannot inspect fixture resource length")?
                .len();
            total += length;
            require(
                length <= 16 * 1024 * 1024 && total <= 64 * 1024 * 1024,
                "Fixture resource scan exceeded its bounded budget",
            )?;
            let bytes =
                std::fs::read(path).map_err(|_| "Cannot inspect the isolated runtime resource")?;
            require(
                !bytes
                    .windows(PLACEHOLDER.len())
                    .any(|part| part == PLACEHOLDER.as_bytes()),
                "The runtime persisted its environment-only placeholder credential",
            )?;
        }
        Ok(())
    })
}

async fn exercise(
    executable: &Path,
    fixture: &OwnedFixture,
    mock: &MockProvider,
    manager: &DshManager,
    database: &Mutex<Database>,
    mode: &str,
) -> Result<(), String> {
    let profile = ProviderProfile {
        request_headers: Vec::new(),
        id: format!("offline-bridge-{mode}"),
        name: "Isolated offline fixture".into(),
        base_url: mock.base_url.clone(),
        model: MODEL.into(),
        light_model: MODEL.into(),
        api_mode: mode.into(),
        has_key: false,
        fallback: false,
    };
    let binding = DshProviderBinding::prepare_keyless_for_test(&profile, &fixture.home)?;
    let fingerprint = binding.identity.fingerprint()?;
    let params = DshStartParams {
        runtime_path: executable.to_string_lossy().into_owned(),
        profile: UPSTREAM_PROFILE.into(),
        dsh_home: Some(fixture.home.to_string_lossy().into_owned()),
        cwd: fixture.workspace.to_string_lossy().into_owned(),
        provider: PROVIDER_ROUTE.into(),
        model: MODEL.into(),
        approval_requests: true,
    };
    let status = manager
        .start(params.clone(), binding)
        .await
        .map_err(|error| format!("Initial startup: {error}"))?;
    require(
        status.running && status.initialized,
        "The real runtime did not initialize",
    )?;
    require(
        status.provider_id.as_deref() == Some(profile.id.as_str())
            && status.model.as_deref() == Some(MODEL)
            && status.profile.as_deref() == Some(UPSTREAM_PROFILE),
        "The real runtime did not retain the exact saved provider/model identity",
    )?;
    let first_runtime = status
        .runtime_id
        .ok_or("The runtime generation is absent")?;
    let directory = fixture.workspace.to_string_lossy();
    let missing = format!("missing-wait-{}", uuid::Uuid::now_v7());
    require(
        manager
            .session_request_in_directory(
                &first_runtime,
                "session/wait",
                missing.clone(),
                &directory,
            )
            .await
            .is_err(),
        "Waiting on an unknown SDK session must reject",
    )?;
    walk_owned(&fixture.home, |path| {
        require(
            path.file_name().is_none_or(|name| name != missing.as_str()),
            "Waiting on an unknown SDK session created a persisted phantom",
        )
    })?;
    require(
        mock.observed()?.is_empty(),
        "Unknown-session wait unexpectedly called the provider",
    )?;

    let friday_id = format!("friday-offline-{}", uuid::Uuid::now_v7());
    let sdk_id = format!("sdk-offline-{}", uuid::Uuid::now_v7());
    database
        .lock()
        .map_err(|_| "Fixture database lock is unavailable")?
        .create_dsh_session(DshSessionRecord {
            runtime_config: None,
            id: friday_id.clone(),
            sdk_session_id: sdk_id.clone(),
            project_id: None,
            root: None,
            profile: UPSTREAM_PROFILE.into(),
            provider: profile.id.clone(),
            model: MODEL.into(),
            provider_fingerprint: Some(fingerprint),
            name: "Offline lifecycle fixture".into(),
            status: DshSessionStatus::Created,
            created_at: 0,
            updated_at: 0,
            revision: 0,
        })
        .map_err(|_| "Cannot create the isolated FRIDAY session")?;
    let receipt = manager
        .prompt_in_directory(&first_runtime, sdk_id.clone(), &directory, PROMPT.into())
        .await
        .map_err(|error| format!("First prompt: {error}"))?;
    require(
        receipt
            .get("messageId")
            .and_then(Value::as_str)
            .is_some_and(|id| !id.is_empty()),
        "Prompt did not return a durable message receipt",
    )?;
    manager
        .session_request_in_directory(&first_runtime, "session/wait", sdk_id.clone(), &directory)
        .await
        .map_err(|error| format!("First completion: {error}"))?;
    let first_events = manager.events().await?;
    check_notifications(&first_events, &first_runtime, &sdk_id)?;
    let first_turn =
        completed_prompt_turn(manager, &first_runtime, &sdk_id, &receipt, RESPONSE, &[])?;
    require(
        manager
            .turn_snapshot(&first_runtime, &format!("other-{sdk_id}"), &first_turn.id)
            .is_err(),
        "A different SDK session acquired the prompt's final response",
    )?;
    require(
        manager.pending_requests().await?.is_empty(),
        "Synthetic no-tool work unexpectedly requested approval",
    )?;
    let before_restart = saved_events(database, &friday_id)?;
    let conversation_before_restart = saved_messages(database, &friday_id)?;
    check_conversation(&conversation_before_restart, &friday_id, 1)?;
    require(
        saved_messages(database, &format!("other-{friday_id}"))?.is_empty(),
        "Conversation text leaked into another FRIDAY session",
    )?;
    require(
        !before_restart.is_empty(),
        "Notifications were not durably indexed",
    )?;
    let last_sequence = before_restart
        .last()
        .ok_or("Fixture receipts are absent")?
        .sequence;
    let public = serde_json::to_string(
        &json!({"status":manager.status().await,"events":first_events,"receipts":before_restart}),
    )
    .map_err(|_| "Cannot inspect public fixture summaries")?;
    require(
        !public.contains(PLACEHOLDER) && !public.contains(PROMPT) && !public.contains(RESPONSE),
        "Content-free public summaries retained private prompt/result/credential data",
    )?;

    manager.stop().await?;
    require(
        !manager.status().await.running,
        "The stopped runtime still reports running",
    )?;
    require(
        manager
            .prompt_in_directory(&first_runtime, sdk_id.clone(), &directory, PROMPT.into())
            .await
            .is_err(),
        "The stopped runtime accepted more work",
    )?;
    require(
        saved_events(database, &friday_id)?.starts_with(&before_restart),
        "Stopping erased or changed committed receipts",
    )?;
    let binding = DshProviderBinding::prepare_keyless_for_test(&profile, &fixture.home)?;
    let restarted = manager
        .start(params, binding)
        .await
        .map_err(|error| format!("Restart startup: {error}"))?;
    let second_runtime = restarted
        .runtime_id
        .ok_or("The restarted runtime generation is absent")?;
    require(
        first_runtime != second_runtime && restarted.running && restarted.initialized,
        "Restart did not create an initialized fresh process generation",
    )?;
    require(
        manager
            .turn_snapshot(&first_runtime, &sdk_id, &first_turn.id)?
            .response
            == RESPONSE
            && manager
                .turn_snapshot(&second_runtime, &sdk_id, &first_turn.id)
                .is_err(),
        "Restart lost the original response or gave its identity to a replacement runtime",
    )?;
    manager
        .session_request_in_directory(
            &second_runtime,
            "session/resume",
            sdk_id.clone(),
            &directory,
        )
        .await
        .map_err(|error| format!("Resume: {error}"))?;
    manager
        .session_request_in_directory(&second_runtime, "session/wait", sdk_id.clone(), &directory)
        .await?;
    require(
        saved_messages(database, &friday_id)? == conversation_before_restart,
        "Resuming completed work duplicated, removed or changed the saved conversation",
    )?;
    require(
        mock.observed()?.len() == 1,
        "Resuming completed work unexpectedly sent a new provider prompt",
    )?;
    require(
        manager
            .prompt_in_directory(&first_runtime, sdk_id.clone(), &directory, PROMPT.into())
            .await
            .is_err(),
        "A stale process-generation owner was allowed to send work",
    )?;
    let next_receipt = manager
        .query_in_directory(&second_runtime, sdk_id.clone(), &directory, PROMPT.into())
        .await?;
    require(
        next_receipt.get("kind").and_then(Value::as_str) == Some("prompt")
            && next_receipt
                .get("messageId")
                .and_then(Value::as_str)
                .is_some(),
        "Query did not return its documented enqueue receipt",
    )?;
    manager
        .session_request_in_directory(&second_runtime, "session/wait", sdk_id.clone(), &directory)
        .await?;
    check_notifications(&manager.events().await?, &second_runtime, &sdk_id)?;
    let next_turn = completed_prompt_turn(
        manager,
        &second_runtime,
        &sdk_id,
        &next_receipt,
        RESPONSE,
        &[],
    )?;
    require(
        next_turn.id != first_turn.id && next_turn.message_id != first_turn.message_id,
        "A later prompt reused the previous instruction's completion identity",
    )?;
    let after_restart = saved_events(database, &friday_id)?;
    let conversation_after_restart = saved_messages(database, &friday_id)?;
    check_conversation(&conversation_after_restart, &friday_id, 2)?;
    require(
        conversation_after_restart.starts_with(&conversation_before_restart),
        "New work changed earlier conversation text",
    )?;
    require(
        after_restart.starts_with(&before_restart)
            && after_restart
                .iter()
                .any(|event| event.sequence > last_sequence),
        "Restart dropped earlier receipts or failed to advance the durable event sequence",
    )?;
    require(
        after_restart
            .windows(2)
            .all(|pair| pair[0].sequence < pair[1].sequence),
        "Durable receipt sequence is not monotonic across runtime generations",
    )?;
    let expected_path = if mode == "chat" {
        "/v1/chat/completions"
    } else {
        "/v1/responses"
    };
    let requests = mock.observed()?;
    require(requests.len() == 2 && requests.iter().all(|request| request.method == "POST" && request.path == expected_path && request.model == MODEL && request.expected_authorization && request.streaming && request.contains_fixture_prompt), "The real runtime did not use the exact configured endpoint/model and keyless streaming composition")?;
    Ok(())
}

async fn run_case(executable: &Path, mode: &'static str) -> Result<(), String> {
    let fixture = OwnedFixture::create()?;
    let database = Arc::new(Mutex::new(
        Database::open_in_memory().map_err(|_| "Cannot open the isolated fixture database")?,
    ));
    let manager = DshManager::new(database.clone());
    let mock = MockProvider::start(mode).await?;
    let result = timeout(
        Duration::from_secs(100),
        exercise(executable, &fixture, &mock, &manager, &database, mode),
    )
    .await
    .map_err(|_| format!("The offline {mode} bridge roundtrip exceeded its deadline"))
    .and_then(|value| value);
    let final_status = manager.status().await;
    let request_count = mock.observed()?.len();
    // Clean up both native processes/listeners before propagating any assertion.
    let stopped = manager.stop().await;
    let provider_stopped = mock.stop().await;
    let secret_scan = no_persisted_placeholder(&fixture.home);
    result.map_err(|error| {
        format!(
            "{mode}: {error}; provider requests: {request_count}; runtime running: {}; events: {}; diagnostics: {:?}; provider fixture: {:?}",
            final_status.running,
            final_status.event_count,
            final_status.diagnostics,
            provider_stopped.as_ref().err(),
        )
    })?;
    stopped?;
    provider_stopped?;
    secret_scan
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "requires FRIDAY_DSH_LIVE_RUNTIME pointing to the existing, hash-pinned 0.2.2rc2 fixture"]
async fn pinned_runtime_bridge_roundtrip() {
    let executable = pinned_executable().expect("Validate the explicit offline runtime fixture");
    for mode in ["chat", "responses"] {
        run_case(&executable, mode)
            .await
            .expect("Offline real-runtime bridge roundtrip");
    }
}
