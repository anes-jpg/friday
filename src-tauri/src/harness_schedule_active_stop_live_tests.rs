//! Additive scratch proposal: register as a child of dsh_live_tests.
//! The production pinned launch, provider parser/SSE, host plugin and native
//! capability registry remain intact. A raw loopback relay only withholds the
//! existing provider's actual response until after the scheduled Stop joins.

use super::*;
use crate::agent::AgentCore;
use crate::dsh_host_actions::DshHostActions;
use crate::harness_schedule_types::*;
use crate::providers::glm::GlmConfig;
use crate::scheduler::harness::HarnessScheduleAdmission;
use std::net::SocketAddr;

#[derive(Clone, Debug)]
struct HeldReplyEvidence {
    response_bytes: usize,
}

#[derive(Clone, Debug)]
struct ChildPeerClosure {
    forwarded_request_bytes: usize,
    kind: &'static str,
}

/// Owns one relay task and no detached request tasks. Both stream directions
/// are futures within that task, so cancellation drops their actual sockets.
struct HeldReplyRelay {
    base_url: String,
    address: SocketAddr,
    held: Option<oneshot::Receiver<HeldReplyEvidence>>,
    child_closed: Option<oneshot::Receiver<ChildPeerClosure>>,
    stop: oneshot::Sender<()>,
    task: JoinHandle<Result<(), String>>,
}

impl HeldReplyRelay {
    async fn start(mock: &MockProvider) -> Result<Self, String> {
        let backend = mock
            .base_url
            .strip_prefix("http://")
            .and_then(|value| value.strip_suffix("/v1"))
            .ok_or("The existing mock has no exact loopback HTTP address")?
            .parse::<SocketAddr>()
            .map_err(|_| "Cannot parse the existing loopback mock address")?;
        require(
            backend.ip().is_loopback(),
            "The relay backend is not loopback",
        )?;
        let listener = TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0))
            .await
            .map_err(|_| "Cannot bind the isolated response-holding relay")?;
        let address = listener
            .local_addr()
            .map_err(|_| "Cannot inspect the isolated relay listener")?;
        let (held_sender, held) = oneshot::channel();
        let (closed_sender, child_closed) = oneshot::channel();
        let (stop, stopped) = oneshot::channel();
        let task = tokio::spawn(async move {
            tokio::select! {
                _ = stopped => Ok(()),
                result = hold_existing_mock_reply(listener, backend, held_sender, closed_sender) => result,
            }
        });
        Ok(Self {
            base_url: format!("http://{address}/v1"),
            address,
            held: Some(held),
            child_closed: Some(child_closed),
            stop,
            task,
        })
    }

    async fn await_held(&mut self) -> Result<HeldReplyEvidence, String> {
        let held = self
            .held
            .take()
            .ok_or("The held reply was already observed")?;
        timeout(Duration::from_secs(15), held)
            .await
            .map_err(|_| "The real model request did not reach the held response barrier")?
            .map_err(|_| "The holding relay ended before receiving the existing mock reply".into())
    }

    fn require_child_still_connected(&mut self) -> Result<(), String> {
        let closed = self
            .child_closed
            .as_mut()
            .ok_or("The child connection closure was already consumed")?;
        match closed.try_recv() {
            Err(tokio::sync::oneshot::error::TryRecvError::Empty) => Ok(()),
            _ => Err("The actual SDK connection closed before scheduled Stop".into()),
        }
    }

    async fn await_child_closed(&mut self) -> Result<ChildPeerClosure, String> {
        let closed = self
            .child_closed
            .take()
            .ok_or("The child connection closure was already consumed")?;
        timeout(Duration::from_secs(3), closed)
            .await
            .map_err(|_| "The stopped SDK retained its actual held provider connection")?
            .map_err(|_| "The relay ended without observing actual SDK peer closure".into())
    }

    async fn require_retry_listener_closed(&self) -> Result<(), String> {
        let started = std::time::Instant::now();
        match timeout(Duration::from_secs(5), TcpStream::connect(self.address)).await {
            Ok(Err(error)) if error.kind() == std::io::ErrorKind::ConnectionRefused => Ok(()),
            Ok(Err(error)) => Err(format!(
                "The relay listener probe failed without confirming refusal after {}ms: {error}",
                started.elapsed().as_millis()
            )),
            Ok(Ok(stream)) => {
                drop(stream);
                Err(format!(
                    "The one-request relay admitted another provider connection after {}ms",
                    started.elapsed().as_millis()
                ))
            }
            Err(_) => Err(format!(
                "The relay listener-closure probe timed out after {}ms; admission was not established",
                started.elapsed().as_millis()
            )),
        }
    }

    async fn stop(self) -> Result<(), String> {
        let _ = self.stop.send(());
        let mut task = self.task;
        match timeout(Duration::from_secs(3), &mut task).await {
            Ok(result) => result.map_err(|_| "The holding relay task failed")?,
            Err(_) => {
                task.abort();
                let _ = task.await;
                Err("The holding relay did not join within its cleanup bound".into())
            }
        }
    }
}

async fn hold_existing_mock_reply(
    listener: TcpListener,
    backend: SocketAddr,
    held: oneshot::Sender<HeldReplyEvidence>,
    child_closed: oneshot::Sender<ChildPeerClosure>,
) -> Result<(), String> {
    let (client, peer) = listener
        .accept()
        .await
        .map_err(|_| "The holding relay could not accept the actual SDK request")?;
    require(
        peer.ip().is_loopback(),
        "The holding relay received a remote peer",
    )?;
    // There is exactly one actual model request. Retries have no listener.
    drop(listener);
    let upstream = TcpStream::connect(backend)
        .await
        .map_err(|_| "The relay could not connect to the existing mock provider")?;
    let (mut client_input, client_output) = client.into_split();
    let (mut upstream_input, mut upstream_output) = upstream.into_split();
    let request = async move {
        let mut bytes = 0usize;
        let mut buffer = [0u8; 4096];
        let kind = loop {
            match client_input.read(&mut buffer).await {
                Ok(0) => break "eof",
                Ok(count) => {
                    bytes = bytes
                        .checked_add(count)
                        .ok_or("The relay request byte count overflowed")?;
                    require(
                        bytes <= HEADER_LIMIT + BODY_LIMIT,
                        "The relay request exceeded the existing provider bounds",
                    )?;
                    upstream_output
                        .write_all(&buffer[..count])
                        .await
                        .map_err(|_| "The relay could not forward the exact SDK request")?;
                }
                Err(error)
                    if matches!(
                        error.kind(),
                        std::io::ErrorKind::ConnectionReset | std::io::ErrorKind::ConnectionAborted
                    ) =>
                {
                    // Windows may report peer termination as a reset rather
                    // than EOF. This error is from the SDK-facing read only.
                    break "peer-reset";
                }
                Err(_) => return Err("The relay SDK-facing request read failed".to_string()),
            }
        };
        require(
            bytes > 0,
            "The SDK closed without sending a real provider request",
        )?;
        child_closed
            .send(ChildPeerClosure {
                forwarded_request_bytes: bytes,
                kind,
            })
            .map_err(|_| "The actual SDK peer-closure observer was dropped")?;
        Ok::<(), String>(())
    };
    let response = async move {
        // This owned write half is retained until fixture cleanup. No response
        // headers or body bytes are written to the SDK-facing stream.
        let withheld_client_output = client_output;
        let mut bytes = Vec::new();
        let mut buffer = [0u8; 4096];
        loop {
            let count = upstream_input
                .read(&mut buffer)
                .await
                .map_err(|_| "The relay could not read the existing mock reply")?;
            if count == 0 {
                break;
            }
            require(
                bytes.len() + count <= HEADER_LIMIT + BODY_LIMIT,
                "The held response exceeded the existing fixture bounds",
            )?;
            bytes.extend_from_slice(&buffer[..count]);
        }
        require(
            bytes.starts_with(b"HTTP/1.1 200 OK\r\n") && bytes.ends_with(chat_sse().as_bytes()),
            "The held bytes are not the existing proven chat SSE response",
        )?;
        held.send(HeldReplyEvidence {
            response_bytes: bytes.len(),
        })
        .map_err(|_| "The held-response observer was dropped")?;
        // Only the enclosing fixture's cleanup signal cancels this future.
        // Stop must join the real SDK before that signal is sent.
        let cancelled = std::future::pending::<Result<(), String>>().await;
        drop(withheld_client_output);
        cancelled
    };
    tokio::try_join!(request, response)?;
    Ok(())
}

struct StoppedScheduleScope {
    before: Vec<HarnessScheduleRun>,
    after: Vec<HarnessScheduleRun>,
    owner: HarnessRuntimeOwner,
    outcome: HarnessTurnState,
    messages: Vec<DshMessageRecord>,
    frame_sha256: String,
    join_proof: (String, String),
}

fn read_active_stop_runs(
    database: &Mutex<Database>,
    keys: &[HarnessAttemptKey],
) -> Result<Vec<HarnessScheduleRun>, String> {
    let db = database
        .lock()
        .map_err(|_| "The isolated active Stop database lock failed")?;
    keys.iter()
        .map(|key| {
            db.get_harness_schedule_attempt(key)
                .map_err(|error| error.to_string())
        })
        .collect()
}

async fn await_running_schedule_group(
    database: &Mutex<Database>,
    keys: &[HarnessAttemptKey],
) -> Result<Vec<HarnessScheduleRun>, String> {
    timeout(Duration::from_secs(5), async {
        loop {
            let runs = read_active_stop_runs(database, keys)?;
            require(
                runs.iter().all(|run| !run.turn.terminal()),
                "The held scheduled turn became terminal before Stop",
            )?;
            if runs.iter().all(|run| {
                run.delivery == HarnessDeliveryState::Acknowledged
                    && run.turn == HarnessTurnState::Running
                    && run.sdk_message_id.is_some()
                    && run.sdk_turn.is_some()
            }) {
                return Ok(runs);
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .map_err(|_| "The real Prompt did not publish its active durable turn")?
}

fn check_stopped_schedule_scope(
    database: &Database,
    scope: &StoppedScheduleScope,
) -> Result<(), String> {
    require(
        scope.before.len() == 2
            && scope.after.len() == 2
            && matches!(
                scope.outcome,
                HarnessTurnState::Interrupted | HarnessTurnState::Failed
            ),
        "The stopped real group has no exact non-completed terminal outcome",
    )?;
    let first = &scope.after[0];
    let lease_id = first
        .lease_id
        .as_deref()
        .ok_or("The real Stop lost its lease")?;
    let group = first
        .delivery_group_id
        .as_deref()
        .ok_or("The real Stop lost its group")?;
    for (before, after) in scope.before.iter().zip(&scope.after) {
        let saved = database
            .get_harness_schedule_attempt(&after.key)
            .map_err(|error| error.to_string())?;
        require(saved == *after, "The stopped occurrence receipt changed")?;
        require(
            before.key == after.key
                && before.target == after.target
                && before.runtime_owner == after.runtime_owner
                && after.runtime_owner.as_ref() == Some(&scope.owner)
                && before.delivery_group_id == after.delivery_group_id
                && after.delivery_group_id.as_deref() == Some(group)
                && before.lease_id == after.lease_id
                && after.lease_id.as_deref() == Some(lease_id)
                && before.friday_turn_id == after.friday_turn_id
                && before.sdk_message_id == after.sdk_message_id
                && before.sdk_turn == after.sdk_turn
                && after.delivery == HarnessDeliveryState::Acknowledged
                && after.turn == scope.outcome
                && after.cleanup == HarnessCleanupState::Joined
                && after.stop_requested_at_ms.is_some()
                && after.finished_at_ms.is_some(),
            "Stop changed original occurrence ownership or failed to confirm actual joined cleanup",
        )?;
        let history = database
            .harness_schedule_history(&HarnessHistoryQuery {
                automation_id: after.key.automation_id.clone(),
                limit: 10,
                before: None,
            })
            .map_err(|error| error.to_string())?;
        require(
            history.items == vec![saved]
                && history.next.is_none()
                && !history.earlier_records_pruned
                && !history.earlier_records_unavailable,
            "Stopped history lost or duplicated an exact accepted occurrence",
        )?;
    }
    let lease = database
        .get_harness_session_lease(lease_id)
        .map_err(|error| error.to_string())?
        .ok_or("The stopped grouped lease disappeared")?;
    require(
        lease.key.owner == scope.owner
            && lease.key.target == first.target
            && Some(lease.key.friday_turn_id.as_str()) == first.friday_turn_id.as_deref()
            && lease.key.operation == HarnessTurnOperation::Prompt
            && lease.origin == HarnessTurnOrigin::Schedule
            && lease.stage == Some(HarnessRpcStage::Prompt)
            && lease.effect_seen
            && lease.ownership == HarnessLeaseOwnership::Released
            && lease.cleanup == HarnessCleanupState::Joined
            && lease.metadata.turn == scope.outcome
            && lease.metadata.sdk_message_id == first.sdk_message_id
            && lease.metadata.sdk_turn == first.sdk_turn
            && lease.attempts.len() == 2
            && scope
                .after
                .iter()
                .all(|run| lease.attempts.contains(&run.key)),
        "The stopped lease lacks its original real Prompt owner and joined terminal reducer",
    )?;
    require(
        database
            .active_harness_session_leases(&scope.owner)
            .map_err(|error| error.to_string())?
            .is_empty(),
        "Scheduled Stop left an active lease on the stopped generation",
    )?;
    let proofs = database
        .conn
        .prepare("SELECT proof_id,proof_sha256 FROM harness_runtime_join_proofs WHERE runtime_id=?1 AND host_generation=?2")
        .map_err(|error| error.to_string())?
        .query_map(
            rusqlite::params![scope.owner.runtime_id, scope.owner.host_generation],
            |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
        )
        .map_err(|error| error.to_string())?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|error| error.to_string())?;
    require(
        proofs == vec![scope.join_proof.clone()]
            && !scope.join_proof.0.is_empty()
            && scope.join_proof.1.len() == 64
            && scope
                .join_proof
                .1
                .bytes()
                .all(|byte| byte.is_ascii_hexdigit()),
        "Stop has no exact persisted native child/job/authority join proof",
    )?;
    let (policy, sha256, raw_keys): (String, String, String) = database
        .conn
        .query_row(
            "SELECT policy,frame_sha256,member_keys_json FROM harness_schedule_dispatch_frames WHERE scope_id=?1",
            [format!("group:{group}")],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .map_err(|error| error.to_string())?;
    let members: Vec<HarnessAttemptKey> =
        serde_json::from_str(&raw_keys).map_err(|error| error.to_string())?;
    require(
        policy == crate::harness_schedule_dispatch::DISPATCH_FRAME_POLICY
            && sha256 == scope.frame_sha256
            && members.len() == 2
            && scope.after.iter().all(|run| members.contains(&run.key)),
        "The stopped group lost its exact canonical dispatch frame receipt",
    )?;
    require(
        database
            .list_dsh_messages(&first.target.session_id, None, 32)
            .map_err(|error| error.to_string())?
            == scope.messages
            && scope.messages.len() == 1
            && scope.messages[0].role == DshMessageRole::User
            && scope.messages[0].sdk_message_id
                == first
                    .sdk_message_id
                    .clone()
                    .ok_or("Stop lost the enqueue identity")?
            && !scope.messages[0].truncated,
        "The withheld provider reply became a fabricated public completion",
    )?;
    let count: i64 = database
        .conn
        .query_row("SELECT COUNT(*) FROM harness_schedule_runs", [], |row| {
            row.get(0)
        })
        .map_err(|error| error.to_string())?;
    require(
        count == 2,
        "Retry or recovery duplicated an accepted occurrence",
    )
}

async fn exercise_pinned_schedule_active_stop(
    executable: &Path,
    fixture: &OwnedFixture,
    mock: &MockProvider,
    relay: &mut HeldReplyRelay,
    manager: &DshManager,
    agent: &AgentCore,
    actions: &DshHostActions,
) -> Result<StoppedScheduleScope, String> {
    let directory = fixture
        .workspace
        .canonicalize()
        .map_err(|_| "Cannot canonicalize the owned active Stop workspace")?
        .to_string_lossy()
        .into_owned();
    let profile = ProviderProfile {
        request_headers: Vec::new(),
        id: "offline-schedule-active-stop".into(),
        name: "Isolated real scheduled Stop".into(),
        base_url: relay.base_url.clone(),
        model: MODEL.into(),
        light_model: MODEL.into(),
        api_mode: "chat".into(),
        has_key: false,
        fallback: false,
    };
    agent
        .glm
        .lock()
        .map_err(|_| "Cannot isolate fixture credentials")?
        .isolated_credentials = true;
    let mut model = crate::providers::models::get_default_models_fleet()
        .into_iter()
        .next()
        .ok_or("The native fixture model fleet is empty")?;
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
    let binding = DshProviderBinding::prepare_keyless_for_test(&profile, &fixture.home)?;
    let target = HarnessSessionTarget {
        session_id: format!("friday-active-stop-{}", uuid::Uuid::now_v7()),
        sdk_session_id: format!("sdk-active-stop-{}", uuid::Uuid::now_v7()),
        context: HarnessScheduleContext {
            runtime_config: None,
            project_id: Some("offline-active-stop-project".into()),
            root: Some(directory.clone()),
            profile: UPSTREAM_PROFILE.into(),
            provider: profile.id.clone(),
            model: MODEL.into(),
            provider_fingerprint: binding.identity.fingerprint()?,
        },
    };
    {
        let db = agent
            .db
            .lock()
            .map_err(|_| "The active Stop fixture database lock failed")?;
        let settings = json!({
            "version":2,"revision":1,"activeProfileId":profile.id,
            "profiles":[profile.clone()],
            "voice":{"profile":profile.id,"endpoint":"http://127.0.0.1:8880/v1","style":"calm"},
            "listening":{"enabled":false,"sensitivity":0.55},
            "appearance":{"theme":"dark","reducedMotion":true},
            "monitoring":{"previewLimit":2,"storageLimitGb":10.0},"dailySpendCapUsd":5.0
        });
        let typed: crate::settings::DesktopSettings =
            serde_json::from_value(settings.clone()).map_err(|error| error.to_string())?;
        crate::settings::validate(&typed)?;
        db.save_setting("desktop_settings_v2", &settings.to_string())
            .map_err(|error| error.to_string())?;
        db.workspace_save("project", &json!({"id":"offline-active-stop-project","name":"Isolated real Stop project","rootPath":directory}))
            .map_err(|error| error.to_string())?;
        db.create_dsh_session(DshSessionRecord {
            runtime_config: None,
            id: target.session_id.clone(),
            sdk_session_id: target.sdk_session_id.clone(),
            project_id: target.context.project_id.clone(),
            root: target.context.root.clone(),
            profile: UPSTREAM_PROFILE.into(),
            provider: profile.id.clone(),
            model: MODEL.into(),
            provider_fingerprint: Some(target.context.provider_fingerprint.clone()),
            name: "Held real scheduled turn".into(),
            status: DshSessionStatus::Created,
            created_at: 0,
            updated_at: 0,
            revision: 0,
        })
        .map_err(|error| error.to_string())?;
    }
    let status = manager
        .start(
            DshStartParams {
                runtime_path: executable.to_string_lossy().into_owned(),
                profile: UPSTREAM_PROFILE.into(),
                dsh_home: Some(fixture.home.to_string_lossy().into_owned()),
                cwd: directory,
                provider: PROVIDER_ROUTE.into(),
                model: MODEL.into(),
                approval_requests: true,
            },
            binding,
        )
        .await?;
    require(
        status.running && status.initialized && mock.observed()?.is_empty(),
        "The real host-enabled runtime failed startup or called a model before admission",
    )?;
    let ticket = HarnessScheduleAdmission::test_ticket();
    let captured = manager
        .capture_schedule_runtime(&target.context, &ticket)
        .await?;
    let owner = captured.owner();
    require(
        status.runtime_id.as_deref() == Some(owner.runtime_id.as_str())
            && !actions.runtime_generation_revoked(&owner.runtime_id, &owner.host_generation)?
            && !actions
                .tools(&owner.runtime_id, &target.sdk_session_id)?
                .is_empty(),
        "The original native generation has no real host capability authority",
    )?;
    let claims = {
        let db = agent
            .db
            .lock()
            .map_err(|_| "The active Stop database lock failed")?;
        let mut claims = Vec::new();
        for (index, id) in ["offline-stop-a", "offline-stop-b"].into_iter().enumerate() {
            let record = db
                .save_harness_schedule(&HarnessScheduleSave {
                    id: id.into(),
                    expected_revision: None,
                    definition: HarnessScheduleDefinition {
                        schema_version: HARNESS_SCHEDULE_VERSION,
                        title: format!("Held scheduled request {}", index + 1),
                        prompt: format!("{PROMPT}\nHeld group member {}.", index + 1),
                        timing: HarnessTiming::Every {
                            every_seconds: 3600,
                        },
                        destination: HarnessDestination::Session {
                            target: target.clone(),
                        },
                        planner_identity: "offline-active-stop-fixture".into(),
                        normalized_rule: json!({"interval":3600}),
                        start_when_idle: false,
                        late_policy: HarnessLatePolicy::Coalesce,
                    },
                    enabled: true,
                    next_due_ms: Some(1000),
                    at_ms: 0,
                })
                .map_err(|error| error.to_string())?;
            claims.push(HarnessScheduleClaim {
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
            });
        }
        claims
    };
    let admitted = ticket.commit(|| {
        agent
            .db
            .lock()
            .map_err(|_| "The active Stop claim lock failed")?
            .claim_harness_schedule_group(&claims)
            .map_err(|error| error.to_string())
    })?;
    require(
        !admitted.duplicate && admitted.runs.len() == 2,
        "The exact real Stop group was not admitted once",
    )?;
    let prepared = crate::harness_schedule_dispatch::prepare(&admitted.runs)?;
    require(
        manager.schedule_target_idle(&captured, Some(&target))?,
        "The fresh Stop target is busy",
    )?;
    manager
        .dispatch_schedule(&captured, &prepared.keys, &ticket)
        .await?;
    let held = relay.await_held().await?;
    require(
        held.response_bytes > chat_sse().len(),
        "The actual backend reply was not completely held",
    )?;
    relay.require_child_still_connected()?;
    relay.require_retry_listener_closed().await?;
    let before = await_running_schedule_group(&agent.db, &prepared.keys).await?;
    let first = &before[0];
    let turn_id = first
        .friday_turn_id
        .as_deref()
        .ok_or("The accepted real Prompt has no turn identity")?;
    let lease_id = first
        .lease_id
        .as_deref()
        .ok_or("The accepted real Prompt has no durable lease")?;
    let native = manager.turn_snapshot(&owner.runtime_id, &target.sdk_session_id, turn_id)?;
    require(
        native.status == DshTurnStatus::Running
            && native.response.is_empty()
            && native.call_ids.is_empty()
            && native.message_id == first.sdk_message_id
            && native.turn == first.sdk_turn,
        "The held model request is not the exact active accepted Prompt",
    )?;
    {
        let db = agent
            .db
            .lock()
            .map_err(|_| "The active lease inspection lock failed")?;
        let lease = db
            .get_harness_session_lease(lease_id)
            .map_err(|error| error.to_string())?
            .ok_or("The actual active Prompt lease disappeared")?;
        require(
            lease.key.owner == owner
                && lease.key.target == target
                && lease.key.operation == HarnessTurnOperation::Prompt
                && lease.origin == HarnessTurnOrigin::Schedule
                && lease.effect_seen
                && lease.stage == Some(HarnessRpcStage::Prompt)
                && lease.ownership == HarnessLeaseOwnership::Acknowledged
                && lease.cleanup == HarnessCleanupState::NotRequested
                && lease.metadata.turn == HarnessTurnState::Running
                && lease.attempts.len() == 2
                && before.iter().all(|run| {
                    run.runtime_owner.as_ref() == Some(&owner)
                        && run.lease_id.as_deref() == Some(lease_id)
                        && run.friday_turn_id.as_deref() == Some(turn_id)
                        && run.sdk_message_id == first.sdk_message_id
                        && run.sdk_turn == first.sdk_turn
                        && run.cleanup == HarnessCleanupState::NotRequested
                        && run.stop_requested_at_ms.is_none()
                        && run.finished_at_ms.is_none()
                        && lease.attempts.contains(&run.key)
                }),
            "The real pending group is not bound to its original active native owner",
        )?;
        let active = db
            .active_harness_session_leases(&owner)
            .map_err(|error| error.to_string())?;
        require(
            active == vec![lease],
            "The held group did not retain exactly one shared active lease",
        )?;
    }
    let requests = mock.observed()?;
    require(
        requests.len() == 1
            && requests.iter().all(|request| {
                request.method == "POST"
                    && request.path == "/v1/chat/completions"
                    && request.model == MODEL
                    && request.expected_authorization
                    && request.streaming
                    && request.contains_fixture_prompt
            }),
        "The held group did not make one exact real SDK model request",
    )?;
    require(
        manager.pending_requests().await?.is_empty(),
        "The no-tool Prompt unexpectedly requested approval",
    )?;
    relay.require_child_still_connected()?;
    let stopped = manager.stop_schedule(&first.key).await?;
    require(
        stopped.runtime_wide
            && stopped.cleanup == HarnessCleanupState::Joined
            && stopped.code.is_none()
            && stopped.attempts.len() == 2
            && before.iter().all(|run| stopped.attempts.contains(&run.key)),
        "Scheduled Stop did not return the exact runtime-wide joined group",
    )?;
    let status = manager.status().await;
    require(
        !status.running
            && !status.initialized
            && status.runtime_id.is_none()
            && status.pending_requests == 0,
        "Scheduled Stop did not join and clear the original real SDK owner",
    )?;
    let peer_closed = relay.await_child_closed().await?;
    require(
        peer_closed.forwarded_request_bytes > 0 && matches!(peer_closed.kind, "eof" | "peer-reset"),
        "Stop did not close the actual SDK provider peer before relay cleanup",
    )?;
    require(
        actions.runtime_generation_revoked(&owner.runtime_id, &owner.host_generation)?
            && actions
                .tools(&owner.runtime_id, &target.sdk_session_id)
                .is_err(),
        "The stopped original generation retained native capability authority",
    )?;
    // Keep admission open: rejection must be the stopped original generation,
    // not a sealed synthetic ticket or a released fixture response.
    ticket.check()?;
    require(
        manager
            .dispatch_schedule(&captured, &prepared.keys, &ticket)
            .await
            .is_err(),
        "A stopped capture replayed its already accepted scheduled Prompt",
    )?;
    require(
        mock.observed()?.len() == 1,
        "Scheduled Stop or stale dispatch replayed the model request",
    )?;
    let native = manager.turn_snapshot(&owner.runtime_id, &target.sdk_session_id, turn_id)?;
    let outcome = match native.status {
        DshTurnStatus::Interrupted => HarnessTurnState::Interrupted,
        DshTurnStatus::Failed => HarnessTurnState::Failed,
        _ => {
            return Err(
                "The held real Prompt acquired a false completion or nonterminal Stop result"
                    .into(),
            )
        }
    };
    require(
        native.response.is_empty() && native.call_ids.is_empty(),
        "A withheld reply leaked into the stopped native turn",
    )?;
    let after = read_active_stop_runs(&agent.db, &prepared.keys)?;
    let (messages, join_proof) = {
        let db = agent
            .db
            .lock()
            .map_err(|_| "The stopped history lock failed")?;
        require(
            db.claim_harness_schedule_group(&claims).is_err(),
            "A stopped complete group was claimed again",
        )?;
        let messages = db
            .list_dsh_messages(&target.session_id, None, 32)
            .map_err(|error| error.to_string())?;
        require(
            messages.len() == 1 && messages[0].text == prepared.text,
            "The stopped group has no exact real public user message",
        )?;
        let proof = db.conn.query_row(
            "SELECT proof_id,proof_sha256 FROM harness_runtime_join_proofs WHERE runtime_id=?1 AND host_generation=?2",
            rusqlite::params![owner.runtime_id, owner.host_generation],
            |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
        ).map_err(|error| error.to_string())?;
        (messages, proof)
    };
    let scope = StoppedScheduleScope {
        before,
        after,
        owner,
        outcome,
        messages,
        frame_sha256: prepared.sha256,
        join_proof,
    };
    {
        let database = agent
            .db
            .lock()
            .map_err(|_| "The stopped verification lock failed")?;
        check_stopped_schedule_scope(&database, &scope)?;
    }
    Ok(scope)
}

async fn run_pinned_schedule_active_stop(executable: &Path) -> Result<(), String> {
    let fixture = OwnedFixture::create()?;
    let database_path = fixture.root.join("active-stop.sqlite");
    let database = Arc::new(Mutex::new(
        Database::open(&database_path).map_err(|error| error.to_string())?,
    ));
    // AgentCore's legacy constructor reads every saved model through model_key.
    // Empty only this freshly owned fixture table before construction, avoiding
    // any Windows Credential Manager read. The real tool registry is intact.
    database
        .lock()
        .map_err(|_| "The fresh model isolation lock failed")?
        .conn
        .execute("DELETE FROM ai_models", [])
        .map_err(|error| error.to_string())?;
    let agent = Arc::new(AgentCore::new(database.clone(), GlmConfig::default()));
    let actions = Arc::new(DshHostActions::new(agent.clone())?);
    let manager = DshManager::with_host_actions(database.clone(), actions.clone());
    let mock = MockProvider::start("chat").await?;
    let mut relay = match HeldReplyRelay::start(&mock).await {
        Ok(relay) => relay,
        Err(error) => {
            let cleanup = mock.stop().await;
            return Err(format!(
                "{error}; mock cleanup: {:?}",
                cleanup.as_ref().err()
            ));
        }
    };
    let result = timeout(
        Duration::from_secs(100),
        Box::pin(exercise_pinned_schedule_active_stop(
            executable, &fixture, &mock, &mut relay, &manager, &agent, &actions,
        )),
    )
    .await
    .map_err(|_| "The active scheduled Stop exceeded its fixture deadline".to_string())
    .and_then(|result| result);
    // Always join the real runtime before dropping the response-holding socket.
    // Cleanup is attempted even if admission, the barrier, or an assertion fails.
    let runtime_cleanup = manager.stop().await;
    let relay_cleanup = relay.stop().await;
    let provider_calls = mock.observed();
    let provider_cleanup = mock.stop().await;
    // A failed first join remains a failed assertion. After closing the held
    // connection and joining the provider, retry cleanup before propagating
    // any exercise result so a failure cannot strand its actual SDK child.
    let runtime_cleanup_retry = if runtime_cleanup.is_err() {
        Some(manager.stop().await)
    } else {
        None
    };
    let secret_scan = no_persisted_placeholder(&fixture.home);
    let scope = result.map_err(|error| {
        format!(
            "{error}; runtime cleanup: {:?}; cleanup retry: {:?}; relay cleanup: {:?}; provider cleanup: {:?}",
            runtime_cleanup.as_ref().err(),
            runtime_cleanup_retry.as_ref().and_then(|retry| retry.as_ref().err()),
            relay_cleanup.as_ref().err(),
            provider_cleanup.as_ref().err()
        )
    })?;
    runtime_cleanup.map_err(|first| {
        format!(
            "{first}; cleanup retry after relay/provider join: {:?}",
            runtime_cleanup_retry
                .as_ref()
                .and_then(|retry| retry.as_ref().err())
        )
    })?;
    relay_cleanup?;
    provider_cleanup?;
    secret_scan?;
    require(
        provider_calls?.len() == 1,
        "Cleanup replayed the real scheduled model request",
    )?;
    drop(manager);
    drop(actions);
    drop(agent);
    drop(database);
    // This fresh SQLite connection intentionally bypasses legacy startup model
    // seeding. Recovery itself is called explicitly against real saved receipts.
    let reopened = Database {
        conn: rusqlite::Connection::open(&database_path).map_err(|error| error.to_string())?,
    };
    check_stopped_schedule_scope(&reopened, &scope)?;
    let recovery = reopened
        .recover_harness_schedule_runs(
            "real-active-stop-reopen",
            chrono::Utc::now().timestamp_millis(),
        )
        .map_err(|error| error.to_string())?;
    require(
        recovery == HarnessRecoveryReport::default(),
        "Recovery reclassified already joined stopped work",
    )?;
    check_stopped_schedule_scope(&reopened, &scope)?;
    let repeated = reopened
        .recover_harness_schedule_runs(
            "real-active-stop-reopen-again",
            chrono::Utc::now().timestamp_millis(),
        )
        .map_err(|error| error.to_string())?;
    require(
        repeated == HarnessRecoveryReport::default(),
        "Repeated recovery changed the exact stopped scope",
    )?;
    check_stopped_schedule_scope(&reopened, &scope)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "requires FRIDAY_DSH_LIVE_RUNTIME pointing to the existing, hash-pinned 0.2.2rc2 fixture"]
async fn pinned_runtime_schedule_active_stop_join_reopen_no_replay() {
    let executable =
        pinned_executable().expect("Validate the existing offline SDK and sidecar pins");
    Box::pin(run_pinned_schedule_active_stop(&executable)).await
        .expect("The actual active scheduled Stop must join its exact original runtime and never replay");
}
