//! Opt-in real scheduled delivery coverage as a child of dsh_live_tests. Its verified
//! pinned executable, isolated fixture and loopback SSE provider are reused.
//! No new provider protocol or production-only test seam is introduced.

use super::*;
use crate::harness_schedule_types::*;
use crate::scheduler::harness::HarnessScheduleAdmission;

struct CompletedScheduleScope {
    runs: Vec<HarnessScheduleRun>,
    messages: Vec<DshMessageRecord>,
    frame_text: String,
    frame_sha256: String,
    owner: HarnessRuntimeOwner,
}

fn check_durable_schedule_scope(
    database: &Database,
    completed: &CompletedScheduleScope,
) -> Result<(), String> {
    require(completed.runs.len() == 2, "The exact group lost a member")?;
    let first = &completed.runs[0];
    let group = first
        .delivery_group_id
        .as_deref()
        .ok_or("The real scheduled delivery has no durable group identity")?;
    let lease_id = first
        .lease_id
        .as_deref()
        .ok_or("The real scheduled delivery has no durable turn lease")?;
    let turn_id = first
        .friday_turn_id
        .as_deref()
        .ok_or("The real scheduled delivery has no FRIDAY turn identity")?;
    let message_id = first
        .sdk_message_id
        .as_deref()
        .ok_or("The real scheduled delivery has no SDK enqueue receipt")?;
    let sdk_turn = first
        .sdk_turn
        .ok_or("The real scheduled delivery has no correlated SDK turn")?;
    for original in &completed.runs {
        let saved = database
            .get_harness_schedule_attempt(&original.key)
            .map_err(|error| error.to_string())?;
        require(
            saved == *original,
            "The retained occurrence snapshot changed",
        )?;
        require(
            saved.target == first.target
                && saved.delivery_group_id.as_deref() == Some(group)
                && saved.lease_id.as_deref() == Some(lease_id)
                && saved.friday_turn_id.as_deref() == Some(turn_id)
                && saved.sdk_message_id.as_deref() == Some(message_id)
                && saved.sdk_turn == Some(sdk_turn)
                && saved.runtime_owner.as_ref() == Some(&completed.owner)
                && saved.delivery == HarnessDeliveryState::Acknowledged
                && saved.turn == HarnessTurnState::Completed
                && saved.finished_at_ms.is_some(),
            "Grouped occurrences did not share one exact completed SDK turn",
        )?;
        let history = database
            .harness_schedule_history(&HarnessHistoryQuery {
                automation_id: original.key.automation_id.clone(),
                limit: 10,
                before: None,
            })
            .map_err(|error| error.to_string())?;
        require(
            history.items == vec![saved]
                && history.next.is_none()
                && !history.earlier_records_pruned
                && !history.earlier_records_unavailable,
            "Schedule history lost or duplicated its exact completed occurrence",
        )?;
    }
    let lease = database
        .get_harness_session_lease(lease_id)
        .map_err(|error| error.to_string())?
        .ok_or("The original durable grouped lease disappeared")?;
    require(
        lease.key.owner == completed.owner
            && lease.key.target == first.target
            && lease.key.friday_turn_id == turn_id
            && lease.key.operation == HarnessTurnOperation::Prompt
            && lease.origin == HarnessTurnOrigin::Schedule
            && lease.effect_seen
            && lease.ownership == HarnessLeaseOwnership::Released
            && lease.attempts.len() == 2
            && completed
                .runs
                .iter()
                .all(|run| lease.attempts.contains(&run.key)),
        "Completed group lost its original durable schedule ownership",
    )?;
    let (policy, sha256, raw_members): (String, String, String) = database
        .conn
        .query_row(
            "SELECT policy,frame_sha256,member_keys_json FROM harness_schedule_dispatch_frames WHERE scope_id=?1",
            [format!("group:{group}")],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .map_err(|error| error.to_string())?;
    let members: Vec<HarnessAttemptKey> =
        serde_json::from_str(&raw_members).map_err(|error| error.to_string())?;
    require(
        policy == crate::harness_schedule_dispatch::DISPATCH_FRAME_POLICY
            && sha256 == completed.frame_sha256
            && members.len() == 2
            && completed.runs.iter().all(|run| members.contains(&run.key)),
        "The retained frame receipt differs from the exact dispatched group",
    )?;
    let facts: i64 = database
        .conn
        .query_row(
            "SELECT COUNT(*) FROM harness_turn_facts WHERE lease_id=?1",
            [lease_id],
            |row| row.get(0),
        )
        .map_err(|error| error.to_string())?;
    require(
        facts >= 4,
        "Actual owned RPC/notification facts were not persisted",
    )?;
    let messages = database
        .list_dsh_messages(&first.target.session_id, None, 32)
        .map_err(|error| error.to_string())?;
    require(
        messages == completed.messages
            && messages.len() == 2
            && messages[0].role == DshMessageRole::User
            && messages[0].text == completed.frame_text
            && messages[1].role == DshMessageRole::Assistant
            && messages[1].text == RESPONSE
            && messages.iter().enumerate().all(|(index, message)| {
                message.session_id == first.target.session_id
                    && message.sequence == index as i64 + 1
                    && !message.truncated
            }),
        "Durable public conversation differs from the real canonical group exchange",
    )?;
    require(
        database
            .active_harness_session_leases(&completed.owner)
            .map_err(|error| error.to_string())?
            .is_empty(),
        "Completed scheduled work retained an active native lease",
    )
}

async fn exercise_pinned_schedule_group(
    executable: &Path,
    fixture: &OwnedFixture,
    mock: &MockProvider,
    manager: &DshManager,
    database: &Mutex<Database>,
) -> Result<CompletedScheduleScope, String> {
    let directory = fixture
        .workspace
        .canonicalize()
        .map_err(|_| "Cannot canonicalize the isolated schedule project")?
        .to_string_lossy()
        .into_owned();
    let project_id = "offline-schedule-project";
    let profile = ProviderProfile {
        request_headers: Vec::new(),
        id: "offline-schedule-chat".into(),
        name: "Isolated scheduled SDK exchange".into(),
        base_url: mock.base_url.clone(),
        model: MODEL.into(),
        light_model: MODEL.into(),
        api_mode: "chat".into(),
        has_key: false,
        fallback: false,
    };
    let binding = DshProviderBinding::prepare_keyless_for_test(&profile, &fixture.home)?;
    let context = HarnessScheduleContext {
        runtime_config: None,
        project_id: Some(project_id.into()),
        root: Some(directory.clone()),
        profile: UPSTREAM_PROFILE.into(),
        provider: profile.id.clone(),
        model: MODEL.into(),
        provider_fingerprint: binding.identity.fingerprint()?,
    };
    let target = HarnessSessionTarget {
        session_id: format!("friday-scheduled-{}", uuid::Uuid::now_v7()),
        sdk_session_id: format!("sdk-scheduled-{}", uuid::Uuid::now_v7()),
        context,
    };
    {
        let db = database
            .lock()
            .map_err(|_| "Schedule fixture storage lock failed")?;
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
        db.workspace_save(
            "project",
            &json!({"id":project_id,"name":"Isolated scheduled runtime project","rootPath":directory}),
        )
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
            name: "Two exact scheduled requests".into(),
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
                cwd: directory.clone(),
                provider: PROVIDER_ROUTE.into(),
                model: MODEL.into(),
                approval_requests: true,
            },
            binding,
        )
        .await?;
    require(
        status.running && status.initialized,
        "Pinned schedule runtime did not initialize",
    )?;
    require(
        mock.observed()?.is_empty(),
        "Startup called a model before schedule admission",
    )?;
    let ticket = HarnessScheduleAdmission::test_ticket();
    let captured = manager
        .capture_schedule_runtime(&target.context, &ticket)
        .await?;
    let owner = captured.owner();
    require(
        status.runtime_id.as_deref() == Some(owner.runtime_id.as_str()),
        "Schedule capture did not retain the original real runtime",
    )?;
    let claims = {
        let db = database
            .lock()
            .map_err(|_| "Schedule fixture storage lock failed")?;
        let mut claims = Vec::new();
        for (index, id) in ["offline-schedule-a", "offline-schedule-b"]
            .into_iter()
            .enumerate()
        {
            let record = db
                .save_harness_schedule(&HarnessScheduleSave {
                    id: id.into(),
                    expected_revision: None,
                    definition: HarnessScheduleDefinition {
                        schema_version: HARNESS_SCHEDULE_VERSION,
                        title: format!("Scheduled fixture {}", index + 1),
                        prompt: format!("{PROMPT}\nGrouped request {}.", index + 1),
                        timing: HarnessTiming::Every {
                            every_seconds: 3600,
                        },
                        destination: HarnessDestination::Session {
                            target: target.clone(),
                        },
                        planner_identity: "offline-schedule-fixture".into(),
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
    let admitted = database
        .lock()
        .map_err(|_| "Schedule fixture storage lock failed")?
        .claim_harness_schedule_group(&claims)
        .map_err(|error| error.to_string())?;
    require(
        !admitted.duplicate && admitted.runs.len() == 2,
        "The group was not admitted exactly once",
    )?;
    let prepared = crate::harness_schedule_dispatch::prepare(&admitted.runs)?;
    let mut reversed = prepared.keys.clone();
    reversed.reverse();
    require(
        manager.schedule_target_idle(&captured, Some(&target))?,
        "Fresh real destination is busy",
    )?;
    manager
        .dispatch_schedule(&captured, &reversed, &ticket)
        .await?;
    manager
        .session_request_in_directory(
            &owner.runtime_id,
            "session/wait",
            target.sdk_session_id.clone(),
            &directory,
        )
        .await?;
    check_notifications(
        &manager.events().await?,
        &owner.runtime_id,
        &target.sdk_session_id,
    )?;
    require(
        manager.pending_requests().await?.is_empty(),
        "No-tool schedule unexpectedly requested review",
    )?;
    let (runs, messages) = {
        let db = database
            .lock()
            .map_err(|_| "Schedule fixture storage lock failed")?;
        let runs = prepared
            .keys
            .iter()
            .map(|key| {
                db.get_harness_schedule_attempt(key)
                    .map_err(|error| error.to_string())
            })
            .collect::<Result<Vec<_>, String>>()?;
        let messages = db
            .list_dsh_messages(&target.session_id, None, 32)
            .map_err(|error| error.to_string())?;
        (runs, messages)
    };
    let completed = CompletedScheduleScope {
        runs,
        messages,
        frame_text: prepared.text,
        frame_sha256: prepared.sha256,
        owner,
    };
    let first = &completed.runs[0];
    let receipt = json!({
        "runtimeId":completed.owner.runtime_id,
        "fridayTurnId":first.friday_turn_id,
        "messageId":first.sdk_message_id,
    });
    completed_prompt_turn(
        manager,
        &completed.owner.runtime_id,
        &target.sdk_session_id,
        &receipt,
        RESPONSE,
        &[],
    )?;
    {
        let db = database
            .lock()
            .map_err(|_| "Schedule fixture storage lock failed")?;
        check_durable_schedule_scope(&db, &completed)?;
        let row_counts = || -> Result<Vec<i64>, String> {
            [
                "harness_schedule_runs",
                "harness_turn_leases",
                "harness_schedule_dispatch_frames",
                "harness_turn_facts",
            ]
            .iter()
            .map(|table| {
                db.conn
                    .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
                        row.get::<_, i64>(0)
                    })
                    .map_err(|error| error.to_string())
            })
            .collect()
        };
        let before_retry = row_counts()?;
        require(
            matches!(
                db.claim_harness_schedule_group(&claims),
                Err(HarnessScheduleStoreError::Conflict(_))
            ),
            "An already admitted complete group must reject a second claim",
        )?;
        check_durable_schedule_scope(&db, &completed)?;
        require(
            row_counts()? == before_retry,
            "Rejected grouped claim replay changed original durable rows",
        )?;
    }
    require(
        manager
            .dispatch_schedule(&captured, &reversed, &ticket)
            .await
            .is_err(),
        "A completed group was replayed",
    )?;
    require(
        manager.schedule_target_idle(&captured, Some(&target))?,
        "Completed real group did not release its target",
    )?;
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
        "The grouped delivery did not make exactly one configured loopback model call",
    )?;
    manager.stop_owned(&completed.owner.runtime_id).await?;
    let stopped = manager.status().await;
    require(
        !stopped.running && !stopped.initialized && stopped.runtime_id.is_none(),
        "Real Stop did not join and remove the exact runtime owner",
    )?;
    require(
        manager
            .dispatch_schedule(&captured, &reversed, &ticket)
            .await
            .is_err(),
        "Stopped capture accepted another delivery",
    )?;
    require(
        mock.observed()?.len() == 1,
        "Retry or Stop replayed the grouped model call",
    )?;
    {
        let db = database
            .lock()
            .map_err(|_| "Schedule fixture storage lock failed")?;
        check_durable_schedule_scope(&db, &completed)?;
    }
    Ok(completed)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "requires FRIDAY_DSH_LIVE_RUNTIME pointing to the existing, hash-pinned 0.2.2rc2 fixture"]
async fn pinned_runtime_schedule_group_dispatch_history_stop_roundtrip() {
    let executable =
        pinned_executable().expect("Validate the existing offline SDK and sidecar pins");
    let fixture = OwnedFixture::create().expect("Create an owned schedule-only home and project");
    let database_path = fixture.root.join("schedule.sqlite");
    let database = Arc::new(Mutex::new(
        Database::open(&database_path).expect("Open a fresh isolated schedule database"),
    ));
    let manager = DshManager::new(database.clone());
    let mock = MockProvider::start("chat")
        .await
        .expect("Start the existing verified loopback SSE fixture");
    let result = timeout(
        Duration::from_secs(100),
        Box::pin(exercise_pinned_schedule_group(
            &executable,
            &fixture,
            &mock,
            &manager,
            &database,
        )),
    )
    .await
    .map_err(|_| "The real scheduled SDK exchange exceeded its bounded deadline".to_string())
    .and_then(|result| result);
    // Cleanup is attempted before propagating a failed exercise assertion.
    let stopped = manager.stop().await;
    let provider_stopped = mock.stop().await;
    let secret_scan = no_persisted_placeholder(&fixture.home);
    let completed = result.unwrap_or_else(|error| panic!(
        "Real scheduled SDK exchange failed: {error}; runtime cleanup: {:?}; provider cleanup: {:?}",
        stopped.as_ref().err(), provider_stopped.as_ref().err(),
    ));
    stopped.expect("Join the exact runtime even after a failed scheduled exchange");
    provider_stopped.expect("Join the loopback fixture listener");
    secret_scan.expect("No placeholder credential may persist in the isolated runtime home");
    drop(manager);
    drop(database);
    // Read through a fresh real SQLite connection without calling app startup
    // model seeding: that legacy path may consult Windows Credential Manager.
    // This checks committed persistence, not application restart recovery.
    let reopened = Database {
        conn: rusqlite::Connection::open(&database_path)
            .expect("Reopen only the isolated schedule database"),
    };
    check_durable_schedule_scope(&reopened, &completed)
        .expect("Exact completed group, frame, lease and history survive connection reopen");
}
