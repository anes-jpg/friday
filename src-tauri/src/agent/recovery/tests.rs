use super::*;
use crate::memory::runs::RunStatus;
use crate::providers::{glm::GlmConfig, models::ModelStatus};
use std::sync::{Arc, Mutex};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

struct ScratchFile {
    root: std::path::PathBuf,
    path: std::path::PathBuf,
}
impl ScratchFile {
    fn new() -> Self {
        let root =
            std::env::temp_dir().join(format!("friday-recovery-test-{}", uuid::Uuid::now_v7()));
        std::fs::create_dir(&root).unwrap();
        let path = root.join("result.txt");
        std::fs::write(&path, b"before").unwrap();
        Self { root, path }
    }
}
impl Drop for ScratchFile {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.path);
        let _ = std::fs::remove_dir(&self.root);
    }
}

fn recorded(db: &Database, project: Option<&str>, utterance: &str) -> RunRecord {
    db.ensure_thread_exists("original-thread", "Recovery fixture")
        .unwrap();
    let project_value = project.map(|id| {
        db.workspace_snapshot()
            .unwrap()
            .projects
            .into_iter()
            .find(|value| value["id"] == id)
            .unwrap()
    });
    let run = RunRecord {
        id: uuid::Uuid::now_v7().to_string(),
        request_id: Some(uuid::Uuid::now_v7().to_string()),
        thread_id: "original-thread".into(),
        project_id: project.map(str::to_string),
        provider_profile_id: Some("recovery-fixture".into()),
        utterance: utterance.into(),
        status: "queued".into(),
        created_at: now_ms(),
        updated_at: now_ms(),
    };
    db.create_run(&run).unwrap();
    db.run_event(
        &run.id,
        None,
        RunStatus::Queued,
        json!({"heard":utterance,"project":project_value,"sources":[]}),
    )
    .unwrap();
    run
}

fn action(db: &Database, run: &RunRecord, tool: &str, args: Value, started: bool) -> String {
    let id = db.plan_action(&run.id, tool, &args, "Amber").unwrap();
    if started {
        db.action_status(&id, "running", None).unwrap();
        db.run_event(&run.id, Some(&id), RunStatus::Running, json!({"tool":tool}))
            .unwrap();
    }
    id
}

#[test]
fn restart_recovery_is_atomic_and_never_reopens_old_approvals() {
    let db = Database::open_in_memory().unwrap();
    let run = recorded(&db, None, "Interrupted fixture");
    let id = action(&db, &run, "mcp.call", json!({"tool":"uncertain"}), true);
    db.save_approval("old-approval", &run.id, &json!({"pending":true}), "Red")
        .unwrap();
    db.conn.execute_batch("CREATE TRIGGER fail_recovery BEFORE UPDATE ON approvals BEGIN SELECT RAISE(ABORT,'fixture rollback'); END;").unwrap();
    assert!(db.recover_unfinished_runs().is_err());
    assert_eq!(db.recovery_run(&run.id).unwrap().status, "running");
    assert_eq!(db.run_events(&run.id).unwrap().len(), 2);
    assert_eq!(
        db.conn
            .query_row(
                "SELECT status FROM run_actions WHERE id=?1",
                params![id],
                |row| row.get::<_, String>(0)
            )
            .unwrap(),
        "running"
    );
    db.conn.execute_batch("DROP TRIGGER fail_recovery").unwrap();
    assert_eq!(db.recover_unfinished_runs().unwrap(), 1);
    assert_eq!(db.recover_unfinished_runs().unwrap(), 0);
    assert_eq!(
        db.conn
            .query_row(
                "SELECT status FROM approvals WHERE id='old-approval'",
                [],
                |row| row.get::<_, String>(0)
            )
            .unwrap(),
        "interrupted"
    );
    assert!(db
        .consume_approval("old-approval", &json!({"pending":true}), true)
        .is_err());
    let progress = db.run_recovery_snapshot(&run.id).unwrap();
    assert!(!progress.can_continue);
    assert_eq!(progress.actions[0].verification.state, "unknown");
}

#[test]
fn receipt_reconciliation_reads_exact_current_bytes_and_rejects_stale_evidence() {
    let file = ScratchFile::new();
    let db = Database::open_in_memory().unwrap();
    let run = recorded(&db, None, "Write fixture");
    let args = json!({"path":file.path,"content":"after"});
    let id = action(&db, &run, "fs.write", args.clone(), false);
    db.action_status(&id, "running", None).unwrap();
    db.prepare_inverse(&run.id, &id, "fs.write", &args)
        .unwrap()
        .unwrap();
    std::fs::write(&file.path, b"after").unwrap();
    db.recover_unfinished_runs().unwrap();
    let first = db.run_recovery_snapshot(&run.id).unwrap();
    assert_eq!(first.actions[0].verification.state, "matches_after");
    assert!(!first.can_continue);
    std::fs::write(&file.path, b"user's subsequent change").unwrap();
    assert!(db
        .reconcile_recorded_action(&run.id, &id, &first.fingerprint)
        .unwrap_err()
        .contains("changed"));
    let conflict = db.run_recovery_snapshot(&run.id).unwrap();
    assert_eq!(conflict.actions[0].verification.state, "unknown");
    assert!(db
        .reconcile_recorded_action(&run.id, &id, &conflict.fingerprint)
        .is_err());
    assert_eq!(
        std::fs::read(&file.path).unwrap(),
        b"user's subsequent change"
    );
    std::fs::write(&file.path, b"after").unwrap();
    let current = db.run_recovery_snapshot(&run.id).unwrap();
    let reconciled = db
        .reconcile_recorded_action(&run.id, &id, &current.fingerprint)
        .unwrap();
    assert!(reconciled.can_continue);
    assert_eq!(reconciled.actions[0].status, "completed");
    assert!(!reconciled.actions[0].reconcile_required);
    assert!(db
        .reconcile_recorded_action(&run.id, &id, &current.fingerprint)
        .is_err());
    std::fs::write(&file.path, b"later change").unwrap();
    let changed = db.run_recovery_snapshot(&run.id).unwrap();
    assert!(!changed.can_continue);
    assert_ne!(changed.fingerprint, reconciled.fingerprint);
}

#[test]
fn matching_preimage_does_not_claim_an_action_never_happened_or_allow_replay() {
    let file = ScratchFile::new();
    let db = Database::open_in_memory().unwrap();
    let run = recorded(&db, None, "Write fixture");
    let args = json!({"path":file.path,"content":"after"});
    let id = action(&db, &run, "fs.write", args.clone(), false);
    db.action_status(&id, "running", None).unwrap();
    db.prepare_inverse(&run.id, &id, "fs.write", &args).unwrap();
    db.recover_unfinished_runs().unwrap();
    let first = db.run_recovery_snapshot(&run.id).unwrap();
    assert_eq!(first.actions[0].verification.state, "matches_before");
    assert!(first.actions[0].started_at.is_none());
    assert!(first.actions[0].reconcile_required);
    let progress = db
        .reconcile_recorded_action(&run.id, &id, &first.fingerprint)
        .unwrap();
    assert!(progress.can_continue);
    assert_eq!(progress.actions[0].status, "interrupted");
    assert!(progress.actions[0]
        .verification
        .message
        .contains("does not prove"));
    assert!(db.reconcile_required_actions().unwrap().is_empty());
    let mut child = run.clone();
    child.id = uuid::Uuid::now_v7().to_string();
    child.request_id = Some("preimage-child".into());
    let checkpoint = db
        .create_recovery_run(
            &child,
            &RecoveryRequest {
                run_id: run.id,
                fingerprint: progress.fingerprint,
            },
        )
        .unwrap();
    assert!(checkpoint
        .blocked_actions
        .iter()
        .any(|(tool, previous)| tool == "fs.write" && previous == &args));
    assert_eq!(std::fs::read(&file.path).unwrap(), b"before");
}

#[test]
fn recovery_child_is_single_use_and_requires_original_identity() {
    let db = Database::open_in_memory().unwrap();
    let run = recorded(&db, None, "Finish remaining work");
    db.recover_unfinished_runs().unwrap();
    let progress = db.run_recovery_snapshot(&run.id).unwrap();
    assert!(progress.can_continue);
    assert_eq!(db.recovery_inbox().unwrap()[0].id, run.id);
    let spec = RecoveryRequest {
        run_id: run.id.clone(),
        fingerprint: progress.fingerprint.clone(),
    };
    let mut child = run.clone();
    child.id = uuid::Uuid::now_v7().to_string();
    child.request_id = Some("recovery-child".into());
    child.thread_id = "selected-other-thread".into();
    assert!(db.create_recovery_run(&child, &spec).is_err());
    assert!(db.recovery_run(&child.id).is_err());
    child.thread_id = run.thread_id.clone();
    let checkpoint = db.create_recovery_run(&child, &spec).unwrap();
    assert_eq!(checkpoint.source_run_id, run.id);
    assert!(db.create_recovery_run(&child, &spec).is_err());
    assert_eq!(
        db.run_recovery_snapshot(&run.id)
            .unwrap()
            .continuation_run_id,
        Some(child.id.clone())
    );
    assert_eq!(
        db.conn
            .query_row("SELECT COUNT(*) FROM run_recovery_links", [], |row| row
                .get::<_, usize>(
                0
            ))
            .unwrap(),
        1
    );
    assert!(db.recovery_inbox().unwrap().is_empty());
    db.recover_unfinished_runs().unwrap();
    assert_eq!(db.recovery_inbox().unwrap()[0].id, child.id);
}

#[test]
fn removed_original_project_or_changed_root_never_redirects_recovery() {
    let file = ScratchFile::new();
    let db = Database::open_in_memory().unwrap();
    db.workspace_save(
        "project",
        &json!({"id":"original-project","name":"Original","rootPath":file.root}),
    )
    .unwrap();
    let run = recorded(&db, Some("original-project"), "Work in original project");
    db.recover_unfinished_runs().unwrap();
    assert!(db.run_recovery_snapshot(&run.id).unwrap().can_continue);
    db.workspace_save(
        "project",
        &json!({"id":"original-project","name":"Original","rootPath":"other-folder"}),
    )
    .unwrap();
    assert!(db
        .run_recovery_snapshot(&run.id)
        .unwrap()
        .blocked_reason
        .unwrap()
        .contains("folder changed"));
    db.workspace_delete("project", "original-project").unwrap();
    assert!(db
        .run_recovery_snapshot(&run.id)
        .unwrap()
        .blocked_reason
        .unwrap()
        .contains("removed"));
}

async fn fixture(responses: Vec<Value>) -> (AgentCore, tokio::task::JoinHandle<Vec<Value>>) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let endpoint = format!("http://{}/v1", listener.local_addr().unwrap());
    let server = tokio::spawn(async move {
        let mut requests = Vec::new();
        for response in responses {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut bytes = Vec::new();
            let mut buffer = [0; 4096];
            let boundary = loop {
                let count = socket.read(&mut buffer).await.unwrap();
                assert!(count > 0);
                bytes.extend_from_slice(&buffer[..count]);
                if let Some(index) = bytes.windows(4).position(|part| part == b"\r\n\r\n") {
                    break index + 4;
                }
            };
            let size = String::from_utf8_lossy(&bytes[..boundary])
                .lines()
                .find_map(|line| {
                    line.to_ascii_lowercase()
                        .strip_prefix("content-length:")
                        .map(|value| value.trim().parse::<usize>().unwrap())
                })
                .unwrap();
            while bytes.len() < boundary + size {
                let count = socket.read(&mut buffer).await.unwrap();
                assert!(count > 0);
                bytes.extend_from_slice(&buffer[..count]);
            }
            requests.push(serde_json::from_slice(&bytes[boundary..boundary + size]).unwrap());
            let finish = if response.get("tool_calls").is_some() {
                "tool_calls"
            } else {
                "stop"
            };
            let body = json!({"choices":[{"message":response,"finish_reason":finish}]}).to_string();
            socket.write_all(format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",body.len()).as_bytes()).await.unwrap();
        }
        requests
    });
    let agent = AgentCore::new(
        Arc::new(Mutex::new(Database::open_in_memory().unwrap())),
        GlmConfig::default(),
    );
    agent.glm.lock().unwrap().isolated_credentials = true;
    let mut model = crate::providers::models::get_default_models_fleet().remove(0);
    model.id = "recovery-fixture".into();
    model.provider = "profile:recovery-fixture".into();
    model.base_url = endpoint;
    model.name = "exact-recovery-model".into();
    model.api_key = Some("synthetic-recovery-secret".into());
    model.is_active = true;
    model.status = ModelStatus::Normal;
    agent.router.lock().unwrap().models = vec![model];
    (agent, server)
}

fn capture_fixture_route(agent: &AgentCore, run: &RunRecord) {
    let mut router = agent.router.lock().unwrap().clone();
    let legacy = agent.glm.lock().unwrap().clone();
    let provider = router
        .pin_for_request(run.provider_profile_id.as_deref().unwrap(), &legacy)
        .unwrap();
    let route = provider_route_fingerprint(&provider, &router).unwrap();
    let db = agent.db.lock().unwrap();
    let mut event = db
        .run_events(&run.id)
        .unwrap()
        .into_iter()
        .find(|event| event.detail.get("heard").is_some())
        .unwrap();
    event.detail["provider_route_fingerprint"] = json!(route);
    db.conn
        .execute(
            "UPDATE run_events SET detail=?1 WHERE run_id=?2 AND sequence=?3",
            params![event.detail.to_string(), run.id, event.sequence],
        )
        .unwrap();
}

#[tokio::test]
async fn native_recovery_uses_fresh_reasoning_original_identity_and_no_stored_credentials() {
    let (agent,server)=fixture(vec![json!({"content":json!({"say":"The remaining work is complete.","show":"Verified the existing result and completed the report."}).to_string()})]).await;
    let run = {
        let db = agent.db.lock().unwrap();
        let run = recorded(&db, None, "start a timer for 30 seconds");
        db.recover_unfinished_runs().unwrap();
        db.ensure_thread_exists("newly-selected-thread", "Other")
            .unwrap();
        db.set_active_thread_id("newly-selected-thread").unwrap();
        run
    };
    capture_fixture_route(&agent, &run);
    let progress = agent.inspect_run_recovery(&run.id).unwrap();
    let result = agent
        .continue_recovered_run(&run.id, &progress.fingerprint, "native-recovery-request")
        .await
        .unwrap();
    assert!(result.pending_plan.is_none());
    let child = result.run_id.unwrap();
    let db = agent.db.lock().unwrap();
    let saved = db.recovery_run(&child).unwrap();
    assert_eq!(saved.thread_id, "original-thread");
    assert_eq!(saved.provider_profile_id, Some("recovery-fixture".into()));
    assert_eq!(saved.request_id, Some("native-recovery-request".into()));
    let events = db.run_events(&child).unwrap();
    assert_eq!(events[0].detail["request_id"], "native-recovery-request");
    assert_eq!(events[0].detail["recovery_from_run"], run.id);
    assert_eq!(
        db.conn
            .query_row(
                "SELECT COUNT(*) FROM run_actions WHERE run_id=?1",
                params![child],
                |row| row.get::<_, usize>(0)
            )
            .unwrap(),
        0
    );
    assert!(
        !serde_json::to_string(&db.run_recovery_snapshot(&run.id).unwrap())
            .unwrap()
            .contains("synthetic-recovery-secret")
    );
    drop(db);
    let requests = tokio::time::timeout(std::time::Duration::from_secs(5), server)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(requests[0]["model"], "exact-recovery-model");
    assert!(requests[0]["messages"]
        .as_array()
        .unwrap()
        .iter()
        .any(|message| message["content"]
            .as_str()
            .is_some_and(|text| text.contains("Old approvals are invalid"))));
}

#[tokio::test]
async fn native_recovery_blocks_completed_calls_before_preview_and_disk_mutation() {
    let file = ScratchFile::new();
    let args = json!({"path":file.path,"content":"already completed"});
    let (agent,server)=fixture(vec![json!({"content":null,"tool_calls":[{"id":"repeat-old-write","type":"function","function":{"name":"fs_write","arguments":args.to_string()}}]})]).await;
    let run = {
        let db = agent.db.lock().unwrap();
        let run = recorded(&db, None, "Write the result");
        let id = action(&db, &run, "fs.write", args.clone(), true);
        db.action_status(
            &id,
            "completed",
            Some(&json!({"verified":"historic output"})),
        )
        .unwrap();
        db.recover_unfinished_runs().unwrap();
        run
    };
    capture_fixture_route(&agent, &run);
    let progress = agent.inspect_run_recovery(&run.id).unwrap();
    let error = agent
        .continue_recovered_run(&run.id, &progress.fingerprint, "blocked-recovery-request")
        .await
        .unwrap_err();
    assert!(error.contains("cannot be replayed"));
    assert_eq!(std::fs::read(&file.path).unwrap(), b"before");
    assert!(agent.pending_plans.lock().unwrap().is_empty());
    tokio::time::timeout(std::time::Duration::from_secs(5), server)
        .await
        .unwrap()
        .unwrap();
}

#[tokio::test]
async fn native_recovery_requires_a_fresh_preview_for_distinct_remaining_actions() {
    let file = ScratchFile::new();
    let args = json!({"path":file.path,"content":"distinct remaining result"});
    let (agent,server)=fixture(vec![json!({"content":null,"tool_calls":[{"id":"new-write","type":"function","function":{"name":"fs_write","arguments":args.to_string()}}]})]).await;
    let run = {
        let db = agent.db.lock().unwrap();
        let run = recorded(&db, None, "Produce a finished result");
        db.save_approval(
            "stale-recovery-approval",
            &run.id,
            &json!({"old":true}),
            "Red",
        )
        .unwrap();
        db.recover_unfinished_runs().unwrap();
        run
    };
    capture_fixture_route(&agent, &run);
    let progress = agent.inspect_run_recovery(&run.id).unwrap();
    let result = agent
        .continue_recovered_run(&run.id, &progress.fingerprint, "fresh-preview-request")
        .await
        .unwrap();
    let plan = result.pending_plan.unwrap();
    assert_eq!(plan.status, "awaiting_confirm");
    assert_ne!(plan.id, "stale-recovery-approval");
    assert!(plan.diff.unwrap().contains("distinct remaining result"));
    assert_eq!(std::fs::read(&file.path).unwrap(), b"before");
    let db = agent.db.lock().unwrap();
    assert!(db
        .consume_approval("stale-recovery-approval", &json!({"old":true}), true)
        .is_err());
    drop(db);
    tokio::time::timeout(std::time::Duration::from_secs(5), server)
        .await
        .unwrap()
        .unwrap();
}

#[tokio::test]
async fn native_recovery_respects_cancellation_before_registration_and_missing_provider() {
    let (agent, server) = fixture(Vec::new()).await;
    let run = {
        let db = agent.db.lock().unwrap();
        let run = recorded(&db, None, "No network fixture");
        db.recover_unfinished_runs().unwrap();
        run
    };
    capture_fixture_route(&agent, &run);
    let progress = agent.inspect_run_recovery(&run.id).unwrap();
    agent.cancel_request("cancelled-continuation").unwrap();
    assert!(agent
        .continue_recovered_run(&run.id, &progress.fingerprint, "cancelled-continuation")
        .await
        .unwrap_err()
        .contains("cancelled before execution"));
    assert!(agent
        .inspect_run_recovery(&run.id)
        .unwrap()
        .continuation_run_id
        .is_none());
    agent.router.lock().unwrap().models.clear();
    assert!(agent
        .inspect_run_recovery(&run.id)
        .unwrap()
        .blocked_reason
        .unwrap()
        .contains("provider profile"));
    assert!(agent
        .continue_recovered_run(&run.id, &progress.fingerprint, "missing-provider")
        .await
        .is_err());
    server.await.unwrap();
}

#[tokio::test]
async fn native_recovery_rejects_provider_route_drift_before_creating_a_child() {
    let (agent, server) = fixture(Vec::new()).await;
    let configured = agent.router.lock().unwrap().models.clone();
    let run = {
        let db = agent.db.lock().unwrap();
        let run = recorded(&db, None, "Keep the originally selected provider route");
        db.recover_unfinished_runs().unwrap();
        run
    };
    capture_fixture_route(&agent, &run);
    let original = agent.inspect_run_recovery(&run.id).unwrap();
    assert!(original.can_continue);
    agent.router.lock().unwrap().models[0].base_url = "http://127.0.0.1:1/v1".into();
    let changed = agent.inspect_run_recovery(&run.id).unwrap();
    assert!(
        !changed.can_continue,
        "A profile edit must not redirect interrupted work to a different endpoint"
    );
    assert!(agent
        .continue_recovered_run(&run.id, &original.fingerprint, "changed-route-child")
        .await
        .is_err());
    assert!(agent
        .db
        .lock()
        .unwrap()
        .request_run("changed-route-child")
        .unwrap()
        .is_none());
    agent.router.lock().unwrap().models = configured.clone();
    agent.router.lock().unwrap().models[0].name = "different-model-under-the-same-profile".into();
    assert!(!agent.inspect_run_recovery(&run.id).unwrap().can_continue);
    agent.router.lock().unwrap().models = configured.clone();
    let mut fallback = configured[0].clone();
    fallback.id = "new-fallback".into();
    fallback.is_active = false;
    agent.router.lock().unwrap().models.push(fallback);
    assert!(!agent.inspect_run_recovery(&run.id).unwrap().can_continue);
    let error = agent
        .execute_request_with_recovery(
            "Continue original work",
            "command",
            super::super::runs::RequestContext {
                request_id: Some("route-race-child".into()),
                thread_id: Some(run.thread_id.clone()),
                provider_profile_id: run.provider_profile_id.clone(),
                ..Default::default()
            },
            Some(RecoveryRequest {
                run_id: run.id.clone(),
                fingerprint: original.fingerprint.clone(),
            }),
        )
        .await
        .unwrap_err();
    assert!(error.contains("fallback route changed"));
    assert!(agent
        .db
        .lock()
        .unwrap()
        .request_run("route-race-child")
        .unwrap()
        .is_none());
    server.await.unwrap();
}

#[tokio::test]
async fn native_recovery_blocks_historical_missing_routes_without_model_calls() {
    let (agent, server) = fixture(Vec::new()).await;
    let run = {
        let db = agent.db.lock().unwrap();
        let run = recorded(&db, None, "Historical interrupted request");
        db.recover_unfinished_runs().unwrap();
        run
    };
    let progress = agent.inspect_run_recovery(&run.id).unwrap();
    assert!(!progress.can_continue);
    assert!(progress
        .blocked_reason
        .unwrap()
        .contains("no captured provider route"));
    assert!(agent
        .continue_recovered_run(&run.id, &progress.fingerprint, "historical-child")
        .await
        .is_err());
    assert!(agent
        .db
        .lock()
        .unwrap()
        .request_run("historical-child")
        .unwrap()
        .is_none());
    server.await.unwrap();
}

#[tokio::test]
async fn native_recovery_route_hash_allows_key_rotation_without_storing_credentials() {
    let (agent, server) = fixture(Vec::new()).await;
    let run = {
        let db = agent.db.lock().unwrap();
        let run = recorded(&db, None, "Credential-safe restart");
        db.recover_unfinished_runs().unwrap();
        run
    };
    capture_fixture_route(&agent, &run);
    let original = agent.inspect_run_recovery(&run.id).unwrap();
    agent.router.lock().unwrap().models[0].api_key =
        Some("rotated-secret-must-not-be-persisted".into());
    let rotated = agent.inspect_run_recovery(&run.id).unwrap();
    assert!(rotated.can_continue);
    assert_eq!(original.fingerprint, rotated.fingerprint);
    let json = serde_json::to_string(&rotated).unwrap();
    assert!(!json.contains("synthetic-recovery-secret"));
    assert!(!json.contains("rotated-secret-must-not-be-persisted"));
    assert!(!json.contains(&agent.router.lock().unwrap().models[0].base_url));
    server.await.unwrap();
}

#[tokio::test]
async fn native_recovery_route_capture_uses_the_active_fleet_without_legacy_redirection() {
    let (agent, server) = fixture(Vec::new()).await;
    let result = agent
        .execute_request(
            "Make a local identifier",
            "command",
            super::super::runs::RequestContext {
                request_id: Some("ordinary-route-capture".into()),
                tool_call: Some(json!({"name":"text.process","args":{"action":"uuid"}})),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    let id = result.run_id.unwrap();
    {
        let db = agent.db.lock().unwrap();
        let events = db.run_events(&id).unwrap();
        assert_eq!(
            events[0].detail["provider_route_fingerprint"]
                .as_str()
                .unwrap()
                .len(),
            64
        );
        db.conn
            .execute(
                "UPDATE runs SET status='interrupted' WHERE id=?1",
                params![id],
            )
            .unwrap();
    }
    assert!(agent.inspect_run_recovery(&id).unwrap().can_continue);
    server.await.unwrap();
}

#[test]
fn recovery_refuses_changed_sources_and_task_provenance() {
    let db = Database::open_in_memory().unwrap();
    db.workspace_save("item",&json!({"id":"original-source","projectId":"","type":"note","title":"Source","description":"Original source bytes","status":"todo"})).unwrap();
    let task = json!({"id":"original-task","projectId":"","type":"task","title":"Original task","description":"Original task facts","status":"todo"});
    db.workspace_save("item", &task).unwrap();
    let run = recorded(&db, None, "Use original sources and task");
    let sources = crate::daily_work::resolve_sources(
        &db.workspace_snapshot().unwrap(),
        &["original-source".into()],
    )
    .unwrap();
    db.conn
        .execute(
            "UPDATE run_events SET detail=?1 WHERE run_id=?2 AND sequence=1",
            params![
                json!({"heard":run.utterance,"project":null,"sources":sources,"task":task})
                    .to_string(),
                run.id
            ],
        )
        .unwrap();
    db.recover_unfinished_runs().unwrap();
    let original = db.run_recovery_snapshot(&run.id).unwrap();
    assert!(original.can_continue);
    db.workspace_save("item",&json!({"id":"original-source","projectId":"","type":"note","title":"Source","description":"Changed source bytes","status":"todo"})).unwrap();
    assert!(db
        .run_recovery_snapshot(&run.id)
        .unwrap()
        .blocked_reason
        .unwrap()
        .contains("sources changed"));
    db.workspace_save("item",&json!({"id":"original-source","projectId":"","type":"note","title":"Source","description":"Original source bytes","status":"todo"})).unwrap();
    let mut changed = task.clone();
    changed["description"] = json!("Changed task facts");
    db.workspace_save("item", &changed).unwrap();
    assert!(db
        .run_recovery_snapshot(&run.id)
        .unwrap()
        .blocked_reason
        .unwrap()
        .contains("task changed"));
    db.workspace_delete("item", "original-task").unwrap();
    assert!(db
        .run_recovery_snapshot(&run.id)
        .unwrap()
        .blocked_reason
        .unwrap()
        .contains("task changed"));
}

#[tokio::test]
async fn native_recovery_carries_original_sources_task_and_fresh_selected_skills() {
    let (agent,server)=fixture(vec![json!({"content":json!({"say":"The sourced result is complete.","show":"Completed the original task using its retained source."}).to_string()})]).await;
    let run = {
        let db = agent.db.lock().unwrap();
        db.workspace_save("item",&json!({"id":"original-source","projectId":"","type":"note","title":"Original source","description":"Only the retained source data","status":"todo"})).unwrap();
        let task = json!({"id":"original-task","projectId":"","type":"task","title":"Original task","description":"Original task facts","status":"todo"});
        db.workspace_save("item", &task).unwrap();
        db.save_setting("workspace_extensions_v1",&json!({"revision":1,"packages":[{"id":"original-skill","name":"Original skill","kind":"skill","version":"1.0.0","description":"Fixture skill","instructions":"Preserve the original fixture source citation.","source":"local","enabled":true}]}).to_string()).unwrap();
        let run = recorded(&db, None, "Complete the source-linked task");
        let sources = crate::daily_work::resolve_sources(
            &db.workspace_snapshot().unwrap(),
            &["original-source".into()],
        )
        .unwrap();
        db.conn.execute("UPDATE run_events SET detail=?1 WHERE run_id=?2 AND sequence=1",params![json!({"heard":run.utterance,"project":null,"sources":sources,"task":task,"skill_ids":["original-skill"]}).to_string(),run.id]).unwrap();
        db.recover_unfinished_runs().unwrap();
        run
    };
    capture_fixture_route(&agent, &run);
    let progress = agent.inspect_run_recovery(&run.id).unwrap();
    let result = agent
        .continue_recovered_run(&run.id, &progress.fingerprint, "source-provenance-child")
        .await
        .unwrap();
    let events = agent
        .db
        .lock()
        .unwrap()
        .run_events(result.run_id.as_deref().unwrap())
        .unwrap();
    assert_eq!(events[0].detail["task"]["id"], "original-task");
    assert_eq!(events[0].detail["sources"][0]["id"], "original-source");
    assert_eq!(events[0].detail["skill_ids"], json!(["original-skill"]));
    let requests = tokio::time::timeout(std::time::Duration::from_secs(5), server)
        .await
        .unwrap()
        .unwrap();
    assert!(requests[0]["messages"]
        .as_array()
        .unwrap()
        .iter()
        .any(|message| message["content"]
            .as_str()
            .is_some_and(|text| text.contains("Preserve the original fixture source citation."))));
}

#[tokio::test]
async fn native_recovery_excludes_started_actions_across_continuation_ancestry() {
    let file = ScratchFile::new();
    let args = json!({"path":file.path,"content":"ancestor completed action"});
    let (agent,server)=fixture(vec![json!({"content":null,"tool_calls":[{"id":"repeat-ancestor","type":"function","function":{"name":"fs_write","arguments":args.to_string()}}]})]).await;
    let child = {
        let db = agent.db.lock().unwrap();
        let ancestor = recorded(&db, None, "Ancestor goal");
        let id = action(&db, &ancestor, "fs.write", args.clone(), true);
        db.action_status(&id, "completed", Some(&json!({"done":true})))
            .unwrap();
        db.recover_unfinished_runs().unwrap();
        let progress = db.run_recovery_snapshot(&ancestor.id).unwrap();
        let mut child = ancestor.clone();
        child.id = uuid::Uuid::now_v7().to_string();
        child.request_id = Some("first-ancestry-child".into());
        db.create_recovery_run(
            &child,
            &RecoveryRequest {
                run_id: ancestor.id,
                fingerprint: progress.fingerprint,
            },
        )
        .unwrap();
        db.run_event(
            &child.id,
            None,
            RunStatus::Queued,
            json!({"heard":"Remaining goal","project":null,"sources":[]}),
        )
        .unwrap();
        db.recover_unfinished_runs().unwrap();
        child
    };
    capture_fixture_route(&agent, &child);
    let progress = agent.inspect_run_recovery(&child.id).unwrap();
    let error = agent
        .continue_recovered_run(&child.id, &progress.fingerprint, "second-ancestry-child")
        .await
        .unwrap_err();
    assert!(error.contains("cannot be replayed"));
    assert_eq!(std::fs::read(&file.path).unwrap(), b"before");
    assert!(agent.pending_plans.lock().unwrap().is_empty());
    tokio::time::timeout(std::time::Duration::from_secs(5), server)
        .await
        .unwrap()
        .unwrap();
}

#[test]
fn refreshable_inspections_are_exact_registered_local_reads() {
    let tools = crate::tools::ToolRegistry::new();
    for name in [
        "fs.read",
        "fs.list",
        "fs.find",
        "code.search",
        "review.diff",
        "review.scan",
    ] {
        assert!(refreshable_inspection(name));
        assert_eq!(tools.get(name).unwrap().tier, crate::tools::RiskTier::Green);
    }
    for name in [
        "fs.search",
        "fs.write",
        "fs.mkdir",
        "timer.start",
        "mcp.call",
        "browser.read",
        "web.fetch",
        "native.local",
    ] {
        assert!(!refreshable_inspection(name));
    }
}

#[test]
fn recovery_attention_only_contains_uncertain_side_effects() {
    let file = ScratchFile::new();
    let db = Database::open_in_memory().unwrap();
    let run = recorded(&db, None, "Mixed interrupted work");
    let write_args = json!({"path":file.path,"content":"after"});
    let write = action(&db, &run, "fs.write", write_args.clone(), true);
    db.prepare_inverse(&run.id, &write, "fs.write", &write_args)
        .unwrap();
    let read = action(&db, &run, "fs.read", json!({"path":file.path}), true);
    let uncertain = action(
        &db,
        &run,
        "mcp.call",
        json!({"tool":"uncertain external result"}),
        true,
    );
    let queued = action(
        &db,
        &run,
        "fs.write",
        json!({"path":file.path,"content":"queued, never started"}),
        false,
    );
    db.recover_unfinished_runs().unwrap();
    let before = db.reconcile_required_actions().unwrap();
    assert_eq!(before.len(), 2);
    assert!(before.iter().any(|value| value["id"] == uncertain));
    assert!(!before
        .iter()
        .any(|value| value["id"] == read || value["id"] == queued));
    let progress = db.run_recovery_snapshot(&run.id).unwrap();
    db.reconcile_recorded_action(&run.id, &write, &progress.fingerprint)
        .unwrap();
    let attention = db.reconcile_required_actions().unwrap();
    assert_eq!(attention.len(), 1);
    assert_eq!(attention[0]["id"], uncertain);
    let retained = db.run_recovery_snapshot(&run.id).unwrap();
    assert_eq!(retained.actions.len(), 4);
    assert!(
        retained
            .actions
            .iter()
            .find(|action| action.id == read)
            .unwrap()
            .reconcile_required
    );
    assert_eq!(
        retained
            .actions
            .iter()
            .find(|action| action.id == write)
            .unwrap()
            .status,
        "interrupted"
    );
}

#[tokio::test]
async fn native_recovery_refreshes_a_previously_started_local_read() {
    let file = ScratchFile::new();
    let args = json!({"path":file.path});
    let (agent,server)=fixture(vec![json!({"content":null,"tool_calls":[{"id":"refresh-old-read","type":"function","function":{"name":"fs_read","arguments":args.to_string()}}]}),json!({"content":json!({"say":"The current file was inspected.","show":"Read the fresh current bytes before continuing."}).to_string()})]).await;
    let run = {
        let db = agent.db.lock().unwrap();
        let run = recorded(&db, None, "Inspect the result");
        action(&db, &run, "fs.read", args, true);
        db.recover_unfinished_runs().unwrap();
        run
    };
    std::fs::write(&file.path, b"fresh current bytes").unwrap();
    capture_fixture_route(&agent, &run);
    let progress = agent.inspect_run_recovery(&run.id).unwrap();
    assert!(progress.can_continue);
    assert_eq!(progress.actions[0].verification.state, "not_required");
    let result = agent
        .continue_recovered_run(&run.id, &progress.fingerprint, "refresh-read-request")
        .await
        .unwrap();
    assert!(result.pending_plan.is_none());
    assert_eq!(result.tool_calls.len(), 1);
    assert_eq!(
        result.tool_calls[0].output["content"],
        "fresh current bytes"
    );
    assert_eq!(std::fs::read(&file.path).unwrap(), b"fresh current bytes");
    let requests = tokio::time::timeout(std::time::Duration::from_secs(5), server)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(requests.len(), 2);
    assert!(requests[1]["messages"]
        .as_array()
        .unwrap()
        .iter()
        .any(|message| message["role"] == "tool"
            && message["content"]
                .as_str()
                .is_some_and(|text| text.contains("fresh current bytes"))));
}

#[tokio::test]
async fn native_recovery_blocks_same_write_through_windows_path_aliases() {
    let file = ScratchFile::new();
    let original = json!({"path":"result.txt","content":"completed write"});
    let alias = file
        .root
        .join("unused")
        .join("..")
        .join("result.txt")
        .to_string_lossy()
        .replace('\\', "/")
        .to_uppercase();
    assert!(same_write_target("result.txt", &alias, Some(&file.root)));
    let attempted = json!({"path":alias,"content":"completed write"});
    let (agent,server)=fixture(vec![json!({"content":null,"tool_calls":[{"id":"alias-old-write","type":"function","function":{"name":"fs_write","arguments":attempted.to_string()}}]})]).await;
    let run = {
        let db = agent.db.lock().unwrap();
        db.workspace_save(
            "project",
            &json!({"id":"owned-alias-project","name":"Owned fixture","rootPath":file.root}),
        )
        .unwrap();
        let run = recorded(&db, Some("owned-alias-project"), "Finish the owned result");
        let id = action(&db, &run, "fs.write", original, true);
        db.action_status(&id, "completed", Some(&json!({"completed":true})))
            .unwrap();
        db.recover_unfinished_runs().unwrap();
        run
    };
    capture_fixture_route(&agent, &run);
    let progress = agent.inspect_run_recovery(&run.id).unwrap();
    assert!(agent
        .continue_recovered_run(&run.id, &progress.fingerprint, "alias-recovery-request")
        .await
        .unwrap_err()
        .contains("cannot be replayed"));
    assert_eq!(std::fs::read(&file.path).unwrap(), b"before");
    assert!(!file.root.join("unused").exists());
    tokio::time::timeout(std::time::Duration::from_secs(5), server)
        .await
        .unwrap()
        .unwrap();
}
