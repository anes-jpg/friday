use super::*;
use crate::memory::dsh_sessions::DshSessionRecord;
use serde_json::json;

fn seed(database: &Database) {
    database
        .create_dsh_session(DshSessionRecord {
            runtime_config: None,
            id: "session-a".into(),
            sdk_session_id: "sdk-a".into(),
            project_id: None,
            root: None,
            profile: "sdk".into(),
            provider: "provider-a".into(),
            model: "model-a".into(),
            provider_fingerprint: Some("a".repeat(64)),
            name: "Durable fixture".into(),
            status: DshSessionStatus::Created,
            created_at: 1,
            updated_at: 1,
            revision: 0,
        })
        .expect("Create real session");
}

fn fixture() -> (Arc<Mutex<Database>>, DshTurnTracker) {
    let database = Arc::new(Mutex::new(
        Database::open_in_memory().expect("Open fixture database"),
    ));
    seed(&database.lock().expect("Seed database"));
    let tracker = DshTurnTracker::with_database(database.clone());
    register(&tracker, "runtime-a", "generation-a");
    (database, tracker)
}

fn idle_target() -> HarnessSessionTarget {
    HarnessSessionTarget {
        session_id: "session-a".into(), sdk_session_id: "sdk-a".into(),
        context: HarnessScheduleContext {
            runtime_config: None,
            project_id: None, root: None, profile: "sdk".into(), provider: "provider-a".into(),
            model: "model-a".into(), provider_fingerprint: "a".repeat(64),
        },
    }
}

#[test]
fn scheduled_idle_observes_shared_interactive_ownership_and_exact_generation() {
    let (_database, tracker) = fixture();
    let owner = HarnessRuntimeOwner { runtime_id: "runtime-a".into(), host_generation: "generation-a".into() };
    let target = idle_target();
    assert!(tracker.schedule_session_idle(&owner, &target).expect("Initially idle"));
    let turn_id = reserve(&tracker);
    assert!(!tracker.schedule_session_idle(&owner, &target).expect("Interactive reservation is busy"));
    tracker.fail_owned_before_submit("runtime-a", "sdk-a", &turn_id).expect("Proven prewire failure");
    assert!(tracker.schedule_session_idle(&owner, &target).expect("Released after durable failure"));
    let wrong = HarnessRuntimeOwner { host_generation: "replacement".into(), ..owner };
    assert!(tracker.schedule_session_idle(&wrong, &target).is_err());
}

#[test]
fn scheduled_idle_does_not_ignore_quarantined_older_runtime_ownership() {
    let (database, tracker) = fixture();
    reserve(&tracker);
    let replacement = DshTurnTracker::with_database(database);
    let owner = HarnessRuntimeOwner { runtime_id: "runtime-new".into(), host_generation: "generation-new".into() };
    replacement.register_runtime(owner.clone()).expect("Register new process generation");
    assert!(!replacement.schedule_session_idle(&owner, &idle_target()).expect("Old durable owner still occupies session"));
}

fn register(tracker: &DshTurnTracker, runtime_id: &str, host_generation: &str) {
    tracker
        .register_runtime(HarnessRuntimeOwner {
            runtime_id: runtime_id.into(),
            host_generation: host_generation.into(),
        })
        .expect("Capture exact native generation");
}

fn reserve(tracker: &DshTurnTracker) -> String {
    tracker
        .reserve_owned(
            "runtime-a",
            "sdk-a",
            HarnessTurnOperation::Prompt,
            HarnessTurnOrigin::Interactive,
            &[],
        )
        .expect("Reserve durable instruction")
}

fn scheduled_claim(database: &Arc<Mutex<Database>>) -> HarnessScheduleRun {
    let db = database.lock().expect("Claim isolated schedule");
    let saved = db
        .save_harness_schedule(&HarnessScheduleSave {
            id: "scheduled-stop".into(),
            expected_revision: None,
            definition: HarnessScheduleDefinition {
                schema_version: 1,
                title: "Stop ownership fixture".into(),
                prompt: "Inspect fixture data".into(),
                timing: HarnessTiming::Every {
                    every_seconds: 3600,
                },
                destination: HarnessDestination::Session {
                    target: HarnessSessionTarget {
                        session_id: "session-a".into(),
                        sdk_session_id: "sdk-a".into(),
                        context: HarnessScheduleContext {
                            runtime_config: None,
                            project_id: None,
                            root: None,
                            profile: "sdk".into(),
                            provider: "provider-a".into(),
                            model: "model-a".into(),
                            provider_fingerprint: "a".repeat(64),
                        },
                    },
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
        .expect("Save schedule");
    db.claim_harness_schedule(&HarnessScheduleClaim {
        automation_id: saved.id,
        expected_revision: saved.revision,
        expected_last_attempt_id: saved.last_attempt_id,
        trigger: HarnessScheduleTrigger::Manual {
            request_id: uuid::Uuid::now_v7().to_string(),
        },
        accepted_at_ms: now_ms(),
    })
    .expect("Claim exact manual occurrence")
    .runs
    .remove(0)
}

fn reserve_scheduled(tracker: &DshTurnTracker, run: &HarnessScheduleRun) -> String {
    tracker
        .reserve_owned(
            "runtime-a",
            "sdk-a",
            HarnessTurnOperation::Prompt,
            HarnessTurnOrigin::Schedule,
            std::slice::from_ref(&run.key),
        )
        .expect("Reserve exact scheduled occurrence")
}

#[test]
fn durable_schedule_stop_updates_cached_revision_before_later_rpc() {
    let (database, tracker) = fixture();
    let run = scheduled_claim(&database);
    let id = reserve_scheduled(&tracker, &run);
    let stopped = tracker
        .request_schedule_stop(&run.key, now_ms())
        .expect("Request Stop");
    assert!(stopped.runtime_wide);
    let durable = lease(&database, &tracker, &id);
    assert_eq!(durable.ownership, HarnessLeaseOwnership::Stopping);
    assert_eq!(
        tracker.state.lock().expect("Read cached cursor").leases[&id].revision,
        durable.state_revision,
    );
    let error = tracker
        .before_owned_rpc("runtime-a", &id, HarnessRpcStage::Prompt, 50)
        .expect_err("A stopping turn cannot submit");
    assert!(error.contains("stopping"), "{error}");
    tracker
        .request_schedule_stop(&run.key, now_ms())
        .expect("Idempotent repeated Stop");
    tracker
        .begin_runtime_stop("runtime-a")
        .expect("Runtime Stop uses synchronized cursor");
    tracker
        .runtime_joined("runtime-a", "generation-a")
        .expect("Exact joined recovery");
    assert_eq!(
        lease(&database, &tracker, &id).ownership,
        HarnessLeaseOwnership::Released
    );
}

#[test]
fn durable_schedule_stop_storage_failure_does_not_advance_tracker() {
    let (database, tracker) = fixture();
    let run = scheduled_claim(&database);
    let id = reserve_scheduled(&tracker, &run);
    let before = lease(&database, &tracker, &id);
    database.lock().expect("Inject storage failure").conn.execute_batch(
        "CREATE TRIGGER refuse_schedule_stop BEFORE UPDATE ON harness_turn_leases BEGIN SELECT RAISE(ABORT,'Stop save refused'); END;",
    ).expect("Install failure trigger");
    assert!(tracker.request_schedule_stop(&run.key, now_ms()).is_err());
    assert_eq!(lease(&database, &tracker, &id), before);
    assert_eq!(
        tracker.state.lock().expect("Read cached cursor").leases[&id].revision,
        before.state_revision
    );
    database
        .lock()
        .expect("Remove fault")
        .conn
        .execute_batch("DROP TRIGGER refuse_schedule_stop;")
        .expect("Remove trigger");
    tracker
        .before_owned_rpc("runtime-a", &id, HarnessRpcStage::Prompt, 51)
        .expect("Original reservation remains usable");
    tracker
        .request_schedule_stop(&run.key, now_ms())
        .expect("Persist Stop after recovery");
}

#[test]
fn durable_schedule_stop_before_reservation_and_stale_identity_are_exact() {
    let (database, tracker) = fixture();
    let run = scheduled_claim(&database);
    let mut stale = run.key.clone();
    stale.snapshot_sha256 = "b".repeat(64);
    assert!(tracker.request_schedule_stop(&stale, now_ms()).is_err());
    let stopped = tracker
        .request_schedule_stop(&run.key, now_ms())
        .expect("Stop before any RPC");
    assert!(!stopped.runtime_wide);
    assert!(stopped.lease.is_none());
    assert_eq!(stopped.attempts, vec![run.key.clone()]);
    let retained = database
        .lock()
        .expect("Read stopped run")
        .get_harness_schedule_attempt(&run.key)
        .expect("Read exact receipt");
    assert_eq!(retained.turn, HarnessTurnState::Interrupted);
    assert_eq!(retained.cleanup, HarnessCleanupState::Joined);
    assert!(tracker
        .state
        .lock()
        .expect("Read tracker")
        .reservations
        .is_empty());
}

fn lease(
    database: &Arc<Mutex<Database>>,
    tracker: &DshTurnTracker,
    id: &str,
) -> HarnessSessionLease {
    let key = tracker
        .state
        .lock()
        .expect("Inspect tracker")
        .leases
        .get(id)
        .expect("Retained lease")
        .key
        .clone();
    database
        .lock()
        .expect("Read database")
        .get_harness_session_lease(&key.lease_id)
        .expect("Read lease")
        .expect("Saved lease")
}

fn event(tracker: &DshTurnTracker, sequence: u64, kind: &str, data: Value) -> Result<(), String> {
    tracker.observe_durable(
        "runtime-a",
        sequence,
        "session.event",
        &json!({"sessionId":"sdk-a","event":{"type":kind,"time":1,"data":data}}),
    )
}

fn start(tracker: &DshTurnTracker) {
    event(tracker, 1, "turn/start", json!({"turn":8})).expect("Persist start");
    event(
        tracker,
        2,
        "user/message",
        json!({"id":"message-a","role":"user","source":{"kind":"user"},"content":[]}),
    )
    .expect("Persist matching user identity");
}

fn acknowledge(tracker: &DshTurnTracker, id: &str) {
    tracker
        .before_owned_rpc("runtime-a", id, HarnessRpcStage::Prompt, 7)
        .expect("Save before-wire marker");
    tracker
        .acknowledge_owned_rpc(
            "runtime-a",
            id,
            HarnessRpcStage::Prompt,
            7,
            Some("message-a"),
            "sdk-a",
        )
        .expect("Persist exact acknowledgement");
}

#[test]
fn durable_harness_turn_pre_ack_buffer_and_terminal_commit_precede_publication() {
    let (database, tracker) = fixture();
    let id = reserve(&tracker);
    start(&tracker);
    let buffered = lease(&database, &tracker, &id);
    assert_eq!(buffered.metadata.sdk_message_id, None);
    assert_eq!(
        decode(&buffered)
            .expect("Read durable reducer")
            .buffered
            .len(),
        2
    );
    acknowledge(&tracker, &id);
    assert_eq!(
        tracker
            .snapshot("runtime-a", "sdk-a", &id)
            .expect("Snapshot")
            .status,
        DshTurnStatus::Running
    );
    database.lock().expect("Inject failure").conn.execute_batch(
        "CREATE TRIGGER refuse_terminal BEFORE UPDATE ON harness_turn_leases BEGIN SELECT RAISE(ABORT,'terminal save refused'); END;"
    ).expect("Install failure trigger");
    assert!(event(
        &tracker,
        3,
        "turn/end",
        json!({"turn":8,"reason":{"kind":"completed"}})
    )
    .is_err());
    assert_eq!(
        tracker
            .snapshot("runtime-a", "sdk-a", &id)
            .expect("Retained snapshot")
            .status,
        DshTurnStatus::Running
    );
    assert_eq!(
        lease(&database, &tracker, &id).metadata.turn,
        HarnessTurnState::Running
    );
    assert!(tracker
        .reserve_owned(
            "runtime-a",
            "sdk-a",
            HarnessTurnOperation::Query,
            HarnessTurnOrigin::Voice,
            &[]
        )
        .is_err());
    database
        .lock()
        .expect("Remove failure")
        .conn
        .execute_batch("DROP TRIGGER refuse_terminal;")
        .expect("Drop trigger");
    event(
        &tracker,
        3,
        "turn/end",
        json!({"turn":8,"reason":{"kind":"completed"}}),
    )
    .expect("Commit terminal");
    assert_eq!(
        lease(&database, &tracker, &id).ownership,
        HarnessLeaseOwnership::Released
    );
    assert_eq!(
        tracker
            .snapshot("runtime-a", "sdk-a", &id)
            .expect("Completed snapshot")
            .status,
        DshTurnStatus::Completed
    );
    assert!(tracker
        .before_owned_rpc("runtime-a", &id, HarnessRpcStage::Prompt, 8)
        .is_err());
    assert!(tracker
        .reserve_owned(
            "runtime-a",
            "sdk-a",
            HarnessTurnOperation::Query,
            HarnessTurnOrigin::Voice,
            &[]
        )
        .is_ok());
}

#[test]
fn durable_harness_turn_failed_marker_cannot_publish_or_authorize_wire() {
    let (database, tracker) = fixture();
    let id = reserve(&tracker);
    database.lock().expect("Inject failure").conn.execute_batch(
        "CREATE TRIGGER refuse_marker BEFORE UPDATE ON harness_turn_leases BEGIN SELECT RAISE(ABORT,'marker save refused'); END;"
    ).expect("Install failure trigger");
    assert!(tracker
        .before_owned_rpc("runtime-a", &id, HarnessRpcStage::Prompt, 1)
        .is_err());
    let retained = lease(&database, &tracker, &id);
    assert!(!retained.effect_seen);
    assert_eq!(retained.stage, None);
    assert_eq!(retained.state_revision, 1);
    assert_eq!(
        tracker
            .snapshot("runtime-a", "sdk-a", &id)
            .expect("Snapshot")
            .status,
        DshTurnStatus::Submitting
    );
}

#[test]
fn durable_harness_turn_restart_quarantines_same_session_across_runtime_generations() {
    let directory =
        std::env::temp_dir().join(format!("friday-durable-turn-{}", uuid::Uuid::now_v7()));
    std::fs::create_dir(&directory).expect("Create isolated fixture");
    let path = directory.join("fixture.db");
    let old_lease_id;
    {
        let database = Arc::new(Mutex::new(
            Database::open(&path).expect("Open real file database"),
        ));
        seed(&database.lock().expect("Seed database"));
        let tracker = DshTurnTracker::with_database(database.clone());
        register(&tracker, "runtime-a", "generation-a");
        let id = reserve(&tracker);
        acknowledge(&tracker, &id);
        old_lease_id = lease(&database, &tracker, &id).key.lease_id;
    }
    {
        let database = Arc::new(Mutex::new(
            Database::open(&path).expect("Restart real file database"),
        ));
        let recovered = database
            .lock()
            .expect("Read recovery")
            .get_harness_session_lease(&old_lease_id)
            .expect("Read old lease")
            .expect("Retained lease");
        assert_eq!(recovered.ownership, HarnessLeaseOwnership::Quarantined);
        assert!(
            decode(&recovered).is_ok(),
            "Recovery preserves the exact opaque reducer and metadata"
        );
        let tracker = DshTurnTracker::with_database(database.clone());
        register(&tracker, "runtime-b", "generation-b");
        assert!(tracker
            .reserve_owned(
                "runtime-b",
                "sdk-a",
                HarnessTurnOperation::Prompt,
                HarnessTurnOrigin::Schedule,
                &[]
            )
            .is_err());
        tracker
            .runtime_joined("runtime-b", "generation-b")
            .expect("Unrelated empty generation can join");
        assert_eq!(
            database
                .lock()
                .expect("Read preserved owner")
                .get_harness_session_lease(&old_lease_id)
                .expect("Read lease")
                .expect("Lease")
                .ownership,
            HarnessLeaseOwnership::Quarantined
        );
    }
    std::fs::remove_dir_all(&directory).expect("Remove only isolated test fixture");
}

#[test]
fn durable_harness_turn_stop_retains_ownership_until_exact_join_commits() {
    let (database, tracker) = fixture();
    let id = reserve(&tracker);
    acknowledge(&tracker, &id);
    start(&tracker);
    tracker
        .begin_runtime_stop("runtime-a")
        .expect("Save stop intent");
    assert_eq!(
        lease(&database, &tracker, &id).ownership,
        HarnessLeaseOwnership::Stopping
    );
    assert!(tracker.reserve("runtime-a", "sdk-a").is_err());
    assert!(tracker
        .runtime_joined("runtime-a", "other-generation")
        .is_err());
    database.lock().expect("Inject failure").conn.execute_batch(
        "CREATE TRIGGER refuse_join BEFORE UPDATE ON harness_turn_leases BEGIN SELECT RAISE(ABORT,'join save refused'); END;"
    ).expect("Install failure trigger");
    assert!(tracker.runtime_joined("runtime-a", "generation-a").is_err());
    assert_eq!(
        tracker
            .snapshot("runtime-a", "sdk-a", &id)
            .expect("Retained public turn")
            .status,
        DshTurnStatus::Running
    );
    assert_ne!(
        lease(&database, &tracker, &id).ownership,
        HarnessLeaseOwnership::Released
    );
    database
        .lock()
        .expect("Remove failure")
        .conn
        .execute_batch("DROP TRIGGER refuse_join;")
        .expect("Drop trigger");
    tracker
        .runtime_joined("runtime-a", "generation-a")
        .expect("Persist joined proof");
    assert_eq!(
        lease(&database, &tracker, &id).ownership,
        HarnessLeaseOwnership::Released
    );
    assert_eq!(
        tracker
            .snapshot("runtime-a", "sdk-a", &id)
            .expect("Joined public turn")
            .status,
        DshTurnStatus::Interrupted
    );
    tracker
        .runtime_joined("runtime-a", "generation-a")
        .expect("Duplicate joined observation is harmless");
}

#[test]
fn durable_harness_turn_resume_and_compact_share_persistent_session_ownership() {
    for operation in [HarnessTurnOperation::Resume, HarnessTurnOperation::Compact] {
        let (database, tracker) = fixture();
        let id = tracker
            .reserve_owned_control("runtime-a", "sdk-a", operation)
            .expect("Reserve control");
        assert!(tracker.reserve("runtime-a", "sdk-a").is_err());
        let stage = if operation == HarnessTurnOperation::Resume {
            HarnessRpcStage::Resume
        } else {
            HarnessRpcStage::Compact
        };
        tracker
            .before_owned_rpc("runtime-a", &id, stage, 4)
            .expect("Save control marker");
        tracker
            .acknowledge_owned_rpc("runtime-a", &id, stage, 4, None, "sdk-a")
            .expect("Save acknowledgement");
        tracker
            .complete_owned_control("runtime-a", "sdk-a", &id)
            .expect("Commit control result");
        assert_eq!(
            lease(&database, &tracker, &id).ownership,
            HarnessLeaseOwnership::Released
        );
        assert!(tracker.reserve("runtime-a", "sdk-a").is_ok());
    }
}

#[test]
fn durable_harness_turn_conflicting_source_never_publishes_the_conflicted_candidate() {
    let (database, tracker) = fixture();
    let id = reserve(&tracker);
    acknowledge(&tracker, &id);
    start(&tracker);
    assert!(event(
        &tracker,
        2,
        "turn/end",
        json!({"turn":8,"reason":{"kind":"completed"}})
    )
    .is_err());
    let retained = lease(&database, &tracker, &id);
    assert_eq!(retained.ownership, HarnessLeaseOwnership::Quarantined);
    assert_eq!(
        tracker
            .snapshot("runtime-a", "sdk-a", &id)
            .expect("Retain original candidate")
            .status,
        DshTurnStatus::Running
    );
    assert!(tracker
        .before_owned_rpc("runtime-a", &id, HarnessRpcStage::Prompt, 99)
        .is_err());
    assert!(decode(&retained).is_ok());
}

#[test]
fn foreground_durable_reservation_captures_the_saved_custom_runtime_config() {
    let (database, tracker) = fixture();
    let policy = crate::dsh_provider::DshRuntimeConfig { context_window_tokens: 65_536, ..Default::default() };
    {
        let db = database.lock().expect("Custom session fixture");
        let mut session = db.get_dsh_session("session-a").expect("Read fixture").expect("Saved fixture");
        session.id = "session-custom".into(); session.sdk_session_id = "sdk-custom".into();
        session.runtime_config = Some(policy.clone());
        db.create_dsh_session(session).expect("Capture immutable custom policy");
    }
    let id = tracker.reserve_owned("runtime-a", "sdk-custom", HarnessTurnOperation::Prompt, HarnessTurnOrigin::Interactive, &[]).expect("Reserve custom foreground turn");
    let saved = lease(&database, &tracker, &id);
    assert_eq!(saved.key.target.sdk_session_id, "sdk-custom");
    assert_eq!(saved.key.target.context.runtime_config, Some(policy));
}
