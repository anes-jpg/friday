//! Scratch-only proposal: register as a cfg(all(test, windows)) child of
//! scheduler::harness. Engine, planner, authoring, claiming, SDK dispatch,
//! tracking, persistence and recovery remain production implementations.
//!
//! The two test Bridge seams are a captured native clock (to avoid sleeping for
//! days) and a content-free output collector (to avoid desktop notifications).
//! Capture delegates to the exact connected branch of NativeBridge's production
//! prepare_schedule_runtime. AppHandle-managed autostart is outside this test.

use super::*;
use crate::agent::AgentCore;
use crate::dsh_host_actions::DshHostActions;
use crate::dsh_live_tests::engine_matrix_fixture::{
    self as fixture, MatrixFixture, MatrixProvider, FIXTURE_MODEL, FIXTURE_PROMPT, FIXTURE_RESPONSE,
};
use crate::dsh_messages::{DshMessageRecord, DshMessageRole};
use crate::dsh_provider::{DshProviderBinding, PROVIDER_ROUTE, UPSTREAM_PROFILE};
use crate::dsh_sdk::DshStartParams;
use crate::harness_schedule_planner::{HarnessPlannerHost, PlannerRoots, PlannerState};
use crate::harness_schedule_service::HarnessScheduleSaveRequest;
use crate::memory::dsh_sessions::{DshSessionRecord, DshSessionStatus};
use crate::providers::glm::GlmConfig;
use crate::settings::ProviderProfile;
use serde_json::json;
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicI64, AtomicUsize, Ordering};
use tokio::time::{timeout, Instant};

fn require(condition: bool, message: &str) -> Result<(), String> {
    condition.then_some(()).ok_or_else(|| message.to_string())
}

#[derive(Default)]
struct CapturedClock {
    at_ms: AtomicI64,
    reads: AtomicUsize,
}

struct MatrixBridge {
    service: HarnessScheduleService,
    dsh: DshManager,
    clock: Arc<CapturedClock>,
    output_keys: Arc<Mutex<Vec<HarnessAttemptKey>>>,
}

impl Bridge for MatrixBridge {
    type Runtime = HarnessScheduleRuntime;

    fn now(&self) -> Result<i64, String> {
        self.clock.reads.fetch_add(1, Ordering::AcqRel);
        checked_time(self.clock.at_ms.load(Ordering::Acquire))
    }

    fn validate(&self, db: &Database, record: &HarnessScheduleRecord) -> Result<(), String> {
        validate_harness_dispatch_record(db, record)
    }

    fn resolve<'a>(
        &'a self,
        record: HarnessScheduleRecord,
        at_ms: i64,
        control: Arc<PlannerControl>,
    ) -> BridgeFuture<'a, HarnessOccurrenceDecision> {
        Box::pin(self.service.resolve_due(record, at_ms, control))
    }

    fn capture<'a>(
        &'a self,
        context: &'a HarnessScheduleContext,
        _start_when_idle: bool,
        admission: &'a HarnessScheduleAdmission,
    ) -> BridgeFuture<'a, Self::Runtime> {
        // dsh_sdk::prepare_schedule_runtime lines 873-876 perform this exact
        // call when connected. The real pinned runtime is started first, and
        // every definition explicitly saves start_when_idle = false.
        Box::pin(self.dsh.capture_schedule_runtime(context, admission))
    }

    fn idle(
        &self,
        runtime: &Self::Runtime,
        target: Option<&HarnessSessionTarget>,
    ) -> Result<bool, String> {
        self.dsh.schedule_target_idle(runtime, target)
    }

    fn dispatch<'a>(
        &'a self,
        runtime: &'a Self::Runtime,
        keys: &'a [HarnessAttemptKey],
        admission: &'a HarnessScheduleAdmission,
    ) -> BridgeFuture<'a, ()> {
        Box::pin(self.dsh.dispatch_schedule(runtime, keys, admission))
    }

    fn output(&self, run: &HarnessScheduleRun) -> Result<(), String> {
        // Only the real Engine output loop calls this collector. It records no
        // prompt, response, endpoint, credentials, runtime event or frame body.
        self.output_keys
            .lock()
            .map_err(|_| "The content-free matrix output collector is unavailable")?
            .push(run.key.clone());
        Ok(())
    }
}

#[derive(Clone)]
struct MatrixCell {
    kind: &'static str,
    authored: HarnessScheduleRecord,
}

struct CompletedRow {
    cells: Vec<MatrixCell>,
    current: Vec<HarnessScheduleRecord>,
    runs: Vec<HarnessScheduleRun>,
    messages: BTreeMap<String, Vec<DshMessageRecord>>,
    owner: HarnessRuntimeOwner,
    output_keys: Vec<HarnessAttemptKey>,
    waves: usize,
}

fn count(database: &Database, table: &str) -> Result<i64, String> {
    // Called only with the fixed test-owned table names below.
    database
        .conn
        .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
            row.get(0)
        })
        .map_err(|error| error.to_string())
}

fn planner() -> Result<Arc<HarnessPlannerHost>, String> {
    let repository = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .ok_or("The native package has no repository parent")?
        .to_path_buf();
    // Exactly the existing root-approved real-authoring fixture. The production
    // host verifies package inventory, Node and LICENSE pins before execution;
    // this helper has no discovery, fallback, acquisition or install behavior.
    let node_root = repository.join("scratch/harness-office-engine-2026-12-02/resource-cache-v1/1673119a184143432aa0138a31c3bf60fef9515d86e12aa89b9a901b2475ef71/office/node");
    Ok(Arc::new(HarnessPlannerHost::new(PlannerRoots::new(
        repository.join("src-tauri/resources/harness-schedule-planner"),
        node_root.join("bin/node.exe"),
        node_root.join("LICENSE"),
    ))))
}

fn timing_rows() -> Result<Vec<(&'static str, HarnessTiming)>, String> {
    let future_ms = chrono::Utc::now()
        .timestamp_millis()
        .checked_add(24 * 60 * 60 * 1000)
        .ok_or("The matrix future timestamp overflowed")?;
    let future = chrono::DateTime::<chrono::Utc>::from_timestamp_millis(future_ms)
        .ok_or("The matrix future timestamp is unsupported")?;
    Ok(vec![
        ("after", HarnessTiming::After { after_seconds: 60 }),
        (
            "at",
            HarnessTiming::At {
                at: HarnessAtInput::Offset(
                    future.to_rfc3339_opts(chrono::SecondsFormat::Millis, true),
                ),
            },
        ),
        ("every", HarnessTiming::Every { every_seconds: 60 }),
        (
            "daily",
            HarnessTiming::Daily {
                time: "09:00".into(),
                time_zone: "UTC".into(),
            },
        ),
        (
            "weekly",
            HarnessTiming::Weekly {
                time: "09:00".into(),
                time_zone: "UTC".into(),
                weekdays: vec![1, 3, 5],
            },
        ),
        (
            "cron",
            HarnessTiming::Cron {
                expression: "0 9 * * 1-5".into(),
                time_zone: "UTC".into(),
            },
        ),
        (
            "rrule",
            HarnessTiming::Rrule {
                expression: format!(
                    "DTSTART:{}\nRRULE:FREQ=DAILY;COUNT=2",
                    future.format("%Y%m%dT%H%M%SZ")
                ),
            },
        ),
    ])
}

fn isolate_agent(agent: &AgentCore, profile: &ProviderProfile) -> Result<(), String> {
    agent
        .glm
        .lock()
        .map_err(|_| "The owned matrix credential lock is unavailable")?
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
        .map_err(|_| "The owned matrix model router is unavailable")?
        .models = vec![model];
    Ok(())
}

fn seed_context(
    database: &Database,
    profile: &ProviderProfile,
    directory: &str,
    binding: &DshProviderBinding,
) -> Result<HarnessSessionTarget, String> {
    let project_id = "offline-engine-matrix-project";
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
    database
        .save_setting("desktop_settings_v2", &settings.to_string())
        .map_err(|error| error.to_string())?;
    database
        .workspace_save(
            "project",
            &json!({"id":project_id,"name":"Isolated Engine matrix project","rootPath":directory}),
        )
        .map_err(|error| error.to_string())?;
    let target = HarnessSessionTarget {
        session_id: format!("friday-engine-matrix-{}", uuid::Uuid::now_v7()),
        sdk_session_id: format!("sdk-engine-matrix-{}", uuid::Uuid::now_v7()),
        context: HarnessScheduleContext {
            runtime_config: None,
            project_id: Some(project_id.into()),
            root: Some(directory.into()),
            profile: UPSTREAM_PROFILE.into(),
            provider: profile.id.clone(),
            model: FIXTURE_MODEL.into(),
            provider_fingerprint: binding.identity.fingerprint()?,
        },
    };
    database
        .create_dsh_session(DshSessionRecord {
            runtime_config: None,
            id: target.session_id.clone(),
            sdk_session_id: target.sdk_session_id.clone(),
            project_id: target.context.project_id.clone(),
            root: target.context.root.clone(),
            profile: target.context.profile.clone(),
            provider: target.context.provider.clone(),
            model: target.context.model.clone(),
            provider_fingerprint: Some(target.context.provider_fingerprint.clone()),
            name: "Preexisting Engine matrix conversation".into(),
            status: DshSessionStatus::Created,
            created_at: 0,
            updated_at: 0,
            revision: 0,
        })
        .map_err(|error| error.to_string())?;
    Ok(target)
}

fn current_rows(
    database: &Database,
    cells: &[MatrixCell],
) -> Result<Vec<HarnessScheduleRecord>, String> {
    cells
        .iter()
        .map(|cell| {
            database
                .get_harness_schedule(&cell.authored.id)
                .map_err(|error| error.to_string())?
                .ok_or_else(|| "An Engine matrix definition disappeared".into())
        })
        .collect()
}

fn history(database: &Database, cell: &MatrixCell) -> Result<Vec<HarnessScheduleRun>, String> {
    let page = database
        .harness_schedule_history(&HarnessHistoryQuery {
            automation_id: cell.authored.id.clone(),
            limit: 10,
            before: None,
        })
        .map_err(|error| error.to_string())?;
    require(
        page.next.is_none() && !page.earlier_records_pruned && !page.earlier_records_unavailable,
        "The tiny matrix history is incomplete or unexpectedly pruned",
    )?;
    Ok(page.items)
}

fn retained_clocks(engine: &Engine<MatrixBridge>) -> Result<(), String> {
    let state = engine.inner.lifecycle.state();
    let pump = state
        .pump_id
        .ok_or("The real Engine pump is not retained")?;
    let output = state
        .output_id
        .ok_or("The real Engine output loop is not retained")?;
    require(
        pump != output
            && !state.closed
            && !state.joining
            && !state.faulted
            && [pump, output].iter().all(|id| {
                state
                    .jobs
                    .get(id)
                    .is_some_and(|job| !job.join.is_finished())
            }),
        "The real Engine lost one of its original retained loop owners",
    )
}

async fn wait_clock_reads(engine: &Engine<MatrixBridge>, minimum: usize) -> Result<(), String> {
    let deadline = Instant::now() + Duration::from_secs(5);
    loop {
        retained_clocks(engine)?;
        if engine.inner.bridge.clock.reads.load(Ordering::Acquire) >= minimum {
            return Ok(());
        }
        require(
            Instant::now() < deadline,
            "The real Engine loops did not read their clock",
        )?;
        engine.inner.lifecycle.changed.notify_waiters();
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
}

async fn wait_wave(
    engine: &Engine<MatrixBridge>,
    cells: &[MatrixCell],
    expected: usize,
) -> Result<Vec<HarnessScheduleRun>, String> {
    let deadline = Instant::now() + Duration::from_secs(180);
    loop {
        retained_clocks(engine)?;
        let mut all = Vec::new();
        let mut complete = true;
        {
            let database = engine.database()?;
            for cell in cells {
                let runs = history(&database, cell)?;
                require(
                    runs.len() <= expected,
                    "The Engine replayed a matrix occurrence",
                )?;
                complete &= runs.len() == expected
                    && runs.iter().all(|run| {
                        run.delivery == HarnessDeliveryState::Acknowledged
                            && run.turn == HarnessTurnState::Completed
                            && run.notification == HarnessNotificationState::Delivered
                            && run.finished_at_ms.is_some()
                    });
                all.extend(runs);
            }
        }
        if complete {
            return Ok(all);
        }
        require(
            Instant::now() < deadline,
            "The real Engine/planner/SDK wave did not complete within its bound",
        )?;
        // This is the production wake signal; it wakes the retained pump and
        // output loop. It never invokes tick, drain_outputs or a store mutation.
        engine.inner.lifecycle.changed.notify_waiters();
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
}

// Completion checks cannot re-enter prepare(): it admits only pristine,
// unowned occurrences. Derive the expected v2 single-reminder wire text from
// the immutable saved snapshot, then compare real persisted text and receipt.
fn expected_scheduled_text(run: &HarnessScheduleRun) -> Result<String, String> {
    require(
        run.delivery_group_id.is_none(),
        "The matrix expected a single scheduled dispatch scope",
    )?;
    let HarnessScheduleTrigger::Scheduled { decision } = &run.trigger else {
        return Err("The matrix occurrence was not scheduled".into());
    };
    require(
        (0..=253_402_300_799_999).contains(&decision.original_due_ms)
            && (decision.original_due_ms..=run.accepted_at_ms).contains(&decision.occurrence_at_ms),
        "The matrix immutable occurrence instant is invalid",
    )?;
    let snapshot = serde_json::to_string(&run.definition).map_err(|error| error.to_string())?;
    require(
        format!("{:x}", Sha256::digest(snapshot.as_bytes())) == run.key.snapshot_sha256,
        "The matrix definition differs from its immutable snapshot digest",
    )?;
    let occurrence_at =
        chrono::DateTime::<chrono::Utc>::from_timestamp_millis(decision.occurrence_at_ms)
            .ok_or("The matrix occurrence instant is unsupported")?
            .to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    Ok(format!(
        "[SCHEDULE REMINDER]\nThis is a scheduled message from the user\nschedule_id_json: {}\noccurrence_at: {}\nreminder_prompt_json: {}",
        serde_json::to_string(&run.key.automation_id).map_err(|error| error.to_string())?,
        occurrence_at,
        serde_json::to_string(&run.definition.prompt).map_err(|error| error.to_string())?,
    ))
}

fn check_row(database: &Database, row: &CompletedRow) -> Result<(), String> {
    require(
        row.cells.len() == 3
            && row.current.len() == 3
            && row.runs.len() == 3 * row.waves
            && current_rows(database, &row.cells)? == row.current,
        "The matrix row lost its exact native definitions or occurrence snapshots",
    )?;
    let mut turn_ids = HashSet::new();
    let mut message_ids = HashSet::new();
    let mut lease_ids = HashSet::new();
    let mut attempt_ids = HashSet::new();
    let mut session_runs: BTreeMap<String, Vec<&HarnessScheduleRun>> = BTreeMap::new();
    for (cell, current) in row.cells.iter().zip(&row.current) {
        require(
            current.definition == cell.authored.definition
                && current.revision == cell.authored.revision
                && current.destination_generation == cell.authored.destination_generation
                && current.active_attempt_id.is_none()
                && current.blocked_code.is_none(),
            "Engine delivery changed authored authority or left a blocked/active cursor",
        )?;
        let expected: Vec<_> = row
            .runs
            .iter()
            .filter(|run| run.key.automation_id == cell.authored.id)
            .cloned()
            .collect();
        require(
            expected.len() == row.waves && history(database, cell)? == expected,
            "Native history differs from the exact retained real occurrences",
        )?;
        let latest = expected
            .first()
            .ok_or("The matrix cell has no occurrence")?;
        require(
            current.last_attempt_id.as_deref() == Some(latest.key.attempt_id.as_str()),
            "The matrix cursor points at another last occurrence",
        )?;
        let effective = database
            .effective_harness_schedule_target(
                &current.id,
                current.revision,
                current.destination_generation,
            )
            .map_err(|error| error.to_string())?;
        match (&cell.authored.definition.destination, cell.kind) {
            (HarnessDestination::Session { target }, "session") => require(
                effective.as_ref() == Some(target)
                    && expected.iter().all(|run| run.target == *target),
                "Session delivery changed its saved native/SDK conversation",
            )?,
            (HarnessDestination::NewOnce { .. }, "new_once") => require(
                effective.as_ref() == Some(&latest.target)
                    && expected.iter().all(|run| run.target == latest.target),
                "New once did not retain its first actual allocated conversation",
            )?,
            (HarnessDestination::New { .. }, "new") => {
                let identities: HashSet<_> = expected
                    .iter()
                    .map(|run| (&run.target.session_id, &run.target.sdk_session_id))
                    .collect();
                require(
                    effective.is_none() && identities.len() == row.waves,
                    "New delivery reused a prior occurrence's conversation",
                )?;
            }
            _ => return Err("The matrix destination kind changed".into()),
        }
    }
    for run in &row.runs {
        require(
            database
                .get_harness_schedule_attempt(&run.key)
                .map_err(|error| error.to_string())?
                == *run
                && database
                    .get_harness_dispatch_group(&run.key)
                    .map_err(|error| error.to_string())?
                    == vec![run.clone()]
                && run.delivery_group_id.is_none()
                && run.runtime_owner.as_ref() == Some(&row.owner)
                && run.delivery == HarnessDeliveryState::Acknowledged
                && run.turn == HarnessTurnState::Completed
                && run.notification == HarnessNotificationState::Delivered
                && run.cleanup == HarnessCleanupState::NotRequested
                && run.stop_requested_at_ms.is_none()
                && run.sdk_turn.is_some()
                && run.finished_at_ms.is_some()
                && attempt_ids.insert(run.key.attempt_id.clone()),
            "The actual completed matrix turn lost its exact durable authority",
        )?;
        let lease_id = run
            .lease_id
            .as_deref()
            .ok_or("The matrix turn has no durable lease")?;
        let turn_id = run
            .friday_turn_id
            .as_deref()
            .ok_or("The matrix turn has no native identity")?;
        let message_id = run
            .sdk_message_id
            .as_deref()
            .ok_or("The matrix turn has no actual enqueue receipt")?;
        require(
            lease_ids.insert(lease_id)
                && turn_ids.insert(turn_id)
                && message_ids.insert((&run.target.sdk_session_id, message_id)),
            "Distinct matrix occurrences shared a lease or actual turn identity",
        )?;
        let lease = database
            .get_harness_session_lease(lease_id)
            .map_err(|error| error.to_string())?
            .ok_or("The completed matrix lease disappeared")?;
        require(
            lease.key.owner == row.owner
                && lease.key.target == run.target
                && lease.key.friday_turn_id == turn_id
                && lease.key.operation == HarnessTurnOperation::Prompt
                && lease.origin == HarnessTurnOrigin::Schedule
                && lease.attempts == vec![run.key.clone()]
                && lease.effect_seen
                && lease.ownership == HarnessLeaseOwnership::Released,
            "A real matrix occurrence lost its original released scheduled lease",
        )?;
        let expected_text = expected_scheduled_text(run)?;
        let expected_hash = format!("{:x}", Sha256::digest(expected_text.as_bytes()));
        let (policy, hash, raw_keys): (String, String, String) = database.conn.query_row(
            "SELECT policy,frame_sha256,member_keys_json FROM harness_schedule_dispatch_frames WHERE scope_id=?1",
            [format!("attempt:{}", run.key.attempt_id)],
            |record| Ok((record.get(0)?,record.get(1)?,record.get(2)?)),
        ).map_err(|error| error.to_string())?;
        let keys: Vec<HarnessAttemptKey> =
            serde_json::from_str(&raw_keys).map_err(|error| error.to_string())?;
        require(
            policy == crate::harness_schedule_dispatch::DISPATCH_FRAME_POLICY
                && hash == expected_hash
                && keys == vec![run.key.clone()],
            "A matrix frame receipt differs from its actual exact dispatch scope",
        )?;
        let facts: i64 = database
            .conn
            .query_row(
                "SELECT COUNT(*) FROM harness_turn_facts WHERE lease_id=?1",
                [lease_id],
                |record| record.get(0),
            )
            .map_err(|error| error.to_string())?;
        require(
            facts >= 4,
            "A real matrix turn has no complete owned RPC/notification facts",
        )?;
        let (state, attempts, error): (String, i64, Option<String>) = database.conn.query_row(
            "SELECT state,attempt_count,error_code FROM harness_schedule_output_outbox WHERE attempt_id=?1",
            [&run.key.attempt_id], |record| Ok((record.get(0)?,record.get(1)?,record.get(2)?)),
        ).map_err(|error| error.to_string())?;
        require(
            state == "delivered"
                && attempts == 1
                && error.is_none()
                && row
                    .output_keys
                    .iter()
                    .filter(|key| **key == run.key)
                    .count()
                    == 1,
            "The real Engine output loop lost or duplicated a durable output receipt",
        )?;
        session_runs
            .entry(run.target.session_id.clone())
            .or_default()
            .push(run);
    }
    for (session_id, mut runs) in session_runs {
        runs.sort_by_key(|run| (run.accepted_at_ms, run.key.attempt_id.clone()));
        let messages = database
            .list_dsh_messages(&session_id, None, 32)
            .map_err(|error| error.to_string())?;
        require(
            row.messages.get(&session_id) == Some(&messages) && messages.len() == 2 * runs.len(),
            "A matrix public conversation was lost, changed, or duplicated",
        )?;
        for (index, run) in runs.into_iter().enumerate() {
            let expected_text = expected_scheduled_text(run)?;
            let user = &messages[index * 2];
            let assistant = &messages[index * 2 + 1];
            require(
                user.role == DshMessageRole::User
                    && user.text == expected_text
                    && Some(user.sdk_message_id.as_str()) == run.sdk_message_id.as_deref()
                    && assistant.role == DshMessageRole::Assistant
                    && assistant.text == FIXTURE_RESPONSE
                    && [user, assistant]
                        .iter()
                        .enumerate()
                        .all(|(offset, message)| {
                            message.session_id == session_id
                                && message.sequence == (index * 2 + offset + 1) as i64
                                && !message.truncated
                        }),
                "The real matrix conversation is not the exact canonical scheduled exchange",
            )?;
        }
    }
    require(
        row.output_keys.len() == row.runs.len()
            && count(database, "harness_schedule_runs")? == row.runs.len() as i64
            && count(database, "harness_turn_leases")? == row.runs.len() as i64
            && count(database, "harness_schedule_dispatch_frames")? == row.runs.len() as i64
            && count(database, "harness_schedule_output_outbox")? == row.runs.len() as i64
            && count(database, "harness_schedule_bindings")? == 1
            && count(database, "dsh_sessions")? == (2 + row.waves) as i64
            && count(database, "harness_schedule_integrity_diagnostics")? == 0
            && database
                .active_harness_session_leases(&row.owner)
                .map_err(|error| error.to_string())?
                .is_empty()
            && database
                .pending_harness_schedule_outputs(16)
                .map_err(|error| error.to_string())?
                .is_empty(),
        "The real matrix row retained extra work, missing targets or an unresolved receipt",
    )
}

async fn exercise_row(
    executable: &Path,
    owned: &MatrixFixture,
    provider: &MatrixProvider,
    manager: &DshManager,
    agent: &AgentCore,
    actions: &DshHostActions,
    engine: &Engine<MatrixBridge>,
    timing_name: &str,
    timing: HarnessTiming,
) -> Result<CompletedRow, String> {
    let directory = owned
        .workspace()
        .canonicalize()
        .map_err(|_| "The owned matrix workspace cannot be canonicalized")?
        .to_string_lossy()
        .into_owned();
    let profile = ProviderProfile {
        request_headers: Vec::new(),
        id: "offline-engine-matrix-chat".into(),
        name: "Isolated real Engine matrix".into(),
        base_url: provider.base_url().into(),
        model: FIXTURE_MODEL.into(),
        light_model: FIXTURE_MODEL.into(),
        api_mode: "chat".into(),
        has_key: false,
        fallback: false,
    };
    isolate_agent(agent, &profile)?;
    let binding = DshProviderBinding::prepare_keyless_for_test(&profile, owned.home())?;
    let original = {
        let database = engine.database()?;
        seed_context(&database, &profile, &directory, &binding)?
    };
    let status = manager
        .start(
            DshStartParams {
                runtime_path: executable.to_string_lossy().into_owned(),
                profile: UPSTREAM_PROFILE.into(),
                dsh_home: Some(owned.home().to_string_lossy().into_owned()),
                cwd: directory,
                provider: PROVIDER_ROUTE.into(),
                model: FIXTURE_MODEL.into(),
                approval_requests: true,
            },
            binding,
        )
        .await?;
    require(
        status.running && status.initialized && provider.request_count()? == 0,
        "The pinned host-enabled SDK failed startup or called a model before admission",
    )?;
    let context = original.context.clone();
    let destinations = [
        (
            "session",
            HarnessDestination::Session {
                target: original.clone(),
            },
        ),
        (
            "new_once",
            HarnessDestination::NewOnce {
                create: HarnessSessionCreateSpec {
                    context: context.clone(),
                    agent_preset: None,
                },
            },
        ),
        (
            "new",
            HarnessDestination::New {
                create: HarnessSessionCreateSpec {
                    context: context.clone(),
                    agent_preset: None,
                },
            },
        ),
    ];
    let mut cells = Vec::new();
    for (kind, destination) in destinations {
        let id = format!("engine-{timing_name}-{kind}");
        let before = chrono::Utc::now().timestamp_millis();
        let saved = engine
            .inner
            .bridge
            .service
            .save(HarnessScheduleSaveRequest {
                id: id.clone(),
                expected_revision: None,
                title: format!("Engine {timing_name} {kind}"),
                prompt: FIXTURE_PROMPT.into(),
                timing: timing.clone(),
                destination: destination.clone(),
                enabled: true,
                start_when_idle: false,
                reference_time_ms: 0,
            })
            .await?;
        require(
            saved.id == id
                && saved.definition.timing == timing
                && saved.definition.destination == destination
                && saved.definition.planner_identity
                    == crate::harness_schedule_planner::PLANNER_IDENTITY
                && saved.definition.normalized_rule["id"] == id
                && saved.next_due_ms.is_some_and(|due| due > before)
                && !saved.definition.start_when_idle,
            "Real service authoring lost a timing/destination cell or trusted stale renderer time",
        )?;
        cells.push(MatrixCell {
            kind,
            authored: saved,
        });
    }
    {
        let database = engine.database()?;
        require(
            count(&database, "harness_schedule_runs")? == 0
                && count(&database, "harness_turn_leases")? == 0
                && count(&database, "dsh_sessions")? == 1
                && count(&database, "harness_schedule_bindings")? == 0,
            "Real authoring allocated a delivery, lease or new destination",
        )?;
    }
    engine.start()?;
    wait_clock_reads(engine, 2).await?;
    retained_clocks(engine)?;
    {
        let database = engine.database()?;
        require(
            provider.request_count()? == 0 && count(&database, "harness_schedule_runs")? == 0,
            "The real Engine delivered before the captured due clock",
        )?;
    }
    let admission = {
        let state = engine.inner.lifecycle.state();
        engine.ticket(&state, Arc::new(PlannerControl::new()))?
    };
    let captured = manager
        .capture_schedule_runtime(&context, &admission)
        .await?;
    let owner = captured.owner();
    require(
        status.runtime_id.as_deref() == Some(owner.runtime_id.as_str())
            && !actions.runtime_generation_revoked(&owner.runtime_id, &owner.host_generation)?
            && !actions
                .tools(&owner.runtime_id, &original.sdk_session_id)?
                .is_empty(),
        "The Engine matrix did not preserve the real host plugin and capability registry",
    )?;
    let waves = if timing.recurring() { 2 } else { 1 };
    let mut completed = Vec::new();
    for wave in 1..=waves {
        let before = {
            let database = engine.database()?;
            current_rows(&database, &cells)?
        };
        let due = before
            .iter()
            .map(|record| {
                record
                    .next_due_ms
                    .ok_or("The real planner exhausted a cursor before its required wave")
            })
            .collect::<Result<Vec<_>, &str>>()?;
        let accepted = *due
            .iter()
            .max()
            .ok_or("The matrix wave has no due cursors")?;
        require(
            accepted > engine.inner.bridge.clock.at_ms.load(Ordering::Acquire),
            "The real planner did not advance the matrix acceptance clock",
        )?;
        engine
            .inner
            .bridge
            .clock
            .at_ms
            .store(accepted, Ordering::Release);
        engine.inner.lifecycle.changed.notify_waiters();
        completed = wait_wave(engine, &cells, wave).await?;
        let after = {
            let database = engine.database()?;
            current_rows(&database, &cells)?
        };
        for ((cell, previous), current) in cells.iter().zip(&before).zip(&after) {
            let latest = completed
                .iter()
                .find(|run| run.key.automation_id == cell.authored.id)
                .ok_or("The real Engine omitted a destination in its wave")?;
            let HarnessScheduleTrigger::Scheduled { decision } = &latest.trigger else {
                return Err("The Engine matrix delivered through the manual path".into());
            };
            require(
                latest.accepted_at_ms == accepted
                    && Some(decision.original_due_ms) == previous.next_due_ms
                    && (decision.original_due_ms..=accepted).contains(&decision.occurrence_at_ms)
                    && decision.next_due_ms == current.next_due_ms
                    && decision.next_due_ms.is_none_or(|next| next > accepted)
                    && current.last_attempt_id.as_deref() == Some(latest.key.attempt_id.as_str()),
                "The Engine did not commit the actual planner decision for its exact native cursor",
            )?;
            let exhausted = !timing.recurring() || (timing_name == "rrule" && wave == waves);
            require(
                current.next_due_ms.is_none() == exhausted,
                "A real recurring/one-shot cursor has the wrong exhaustion policy",
            )?;
        }
        provider.check_requests(wave * 3)?;
    }
    let events = manager.events().await?;
    let mut messages = BTreeMap::new();
    for run in &completed {
        fixture::check_native_completion(manager, run)?;
        fixture::check_native_notifications(
            &events,
            &owner.runtime_id,
            &run.target.sdk_session_id,
        )?;
        if !messages.contains_key(&run.target.session_id) {
            let database = engine.database()?;
            messages.insert(
                run.target.session_id.clone(),
                database
                    .list_dsh_messages(&run.target.session_id, None, 32)
                    .map_err(|error| error.to_string())?,
            );
        }
    }
    let current = {
        let database = engine.database()?;
        current_rows(&database, &cells)?
    };
    let row = CompletedRow {
        cells,
        current,
        runs: completed,
        messages,
        owner,
        output_keys: engine
            .inner
            .bridge
            .output_keys
            .lock()
            .map_err(|_| "The matrix output collector lock failed")?
            .clone(),
        waves,
    };
    {
        let database = engine.database()?;
        check_row(&database, &row)?;
    }
    // Let the actual retained loops revisit the same frozen due instant. No new
    // cursor, claim, dispatch or output may appear after completion.
    let reads = engine.inner.bridge.clock.reads.load(Ordering::Acquire);
    wait_clock_reads(engine, reads + 4).await?;
    {
        let database = engine.database()?;
        check_row(&database, &row)?;
    }
    require(
        *engine
            .inner
            .bridge
            .output_keys
            .lock()
            .map_err(|_| "The matrix output collector lock failed")?
            == row.output_keys,
        "A repeated Engine wake duplicated output delivery",
    )?;
    provider.check_requests(waves * 3)?;
    Ok(row)
}

async fn run_row(executable: &Path, name: &str, timing: HarnessTiming) -> Result<(), String> {
    let owned = MatrixFixture::create()?;
    let database_path = owned.root().join("engine-matrix.sqlite");
    let database = Arc::new(Mutex::new(
        Database::open(&database_path).map_err(|error| error.to_string())?,
    ));
    // This table belongs to a freshly created, test-owned DB. AgentCore's legacy
    // constructor otherwise eagerly reads model_key/Windows Credential Manager.
    // Keep the actual default tool registry and host actions intact.
    database
        .lock()
        .map_err(|_| "The fresh matrix model isolation lock failed")?
        .conn
        .execute("DELETE FROM ai_models", [])
        .map_err(|error| error.to_string())?;
    let agent = Arc::new(AgentCore::new(database.clone(), GlmConfig::default()));
    let actions = Arc::new(DshHostActions::new(agent.clone())?);
    let manager = DshManager::with_host_actions(database.clone(), actions.clone());
    let planner = planner()?;
    let service = HarnessScheduleService::new(database.clone(), planner.clone());
    let provider = MatrixProvider::start().await?;
    let engine = Engine::new(
        database.clone(),
        MatrixBridge {
            service: service.clone(),
            dsh: manager.clone(),
            clock: Arc::new(CapturedClock::default()),
            output_keys: Arc::new(Mutex::new(Vec::new())),
        },
    );
    let result = timeout(
        Duration::from_secs(240),
        Box::pin(exercise_row(
            executable, &owned, &provider, &manager, &agent, &actions, &engine, name, timing,
        )),
    )
    .await
    .map_err(|_| "The real Engine matrix row exceeded its fixture deadline".to_string())
    .and_then(|result| result);
    // Close/join retained Engine and planner work before stopping the SDK. Every
    // cleanup is attempted before an exercise/cleanup error is propagated.
    let engine_cleanup = engine.shutdown_and_join().await;
    let service_cleanup = service.shutdown_and_join().await;
    let runtime_cleanup = manager.stop().await;
    let request_count = provider.request_count();
    let provider_cleanup = provider.stop().await;
    let runtime_cleanup_retry = if runtime_cleanup.is_err() {
        Some(manager.stop().await)
    } else {
        None
    };
    let secret_scan = owned.check_home();
    let row = result.map_err(|error| format!(
        "{name}: {error}; Engine cleanup: {:?}; planner cleanup: {:?}; runtime cleanup: {:?}; retry: {:?}; provider cleanup: {:?}; requests: {:?}",
        engine_cleanup.as_ref().err(), service_cleanup.as_ref().err(), runtime_cleanup.as_ref().err(),
        runtime_cleanup_retry.as_ref().and_then(|retry| retry.as_ref().err()), provider_cleanup.as_ref().err(), request_count,
    ))?;
    engine_cleanup?;
    service_cleanup?;
    runtime_cleanup.map_err(|first| {
        format!(
            "{first}; cleanup retry: {:?}",
            runtime_cleanup_retry
                .as_ref()
                .and_then(|retry| retry.as_ref().err())
        )
    })?;
    provider_cleanup?;
    secret_scan?;
    require(
        request_count? == row.runs.len(),
        "Cleanup replayed a real Engine model request",
    )?;
    require(
        planner.status().state == PlannerState::Stopping,
        "Real planner shutdown did not retain its terminal closed state",
    )?;
    let stopped = manager.status().await;
    require(
        !stopped.running && !stopped.initialized && stopped.runtime_id.is_none(),
        "The real Engine matrix SDK owner was not stopped and joined",
    )?;
    require(
        actions.runtime_generation_revoked(&row.owner.runtime_id, &row.owner.host_generation)?,
        "Stopped matrix runtime retained native host generation authority",
    )?;
    {
        let state = engine.inner.lifecycle.state();
        require(
            state.closed
                && !state.joining
                && !state.faulted
                && state.jobs.is_empty()
                && state.pump_id.is_none()
                && state.output_id.is_none(),
            "Real Engine shutdown did not join and remove both retained loop owners",
        )?;
    }
    {
        let database = engine.database()?;
        check_row(&database, &row)?;
    }
    drop(engine);
    drop(service);
    drop(planner);
    drop(manager);
    drop(actions);
    drop(agent);
    drop(database);
    // Fresh connection, not full app startup: avoid legacy model seeding and
    // credential lookup. Real recovery is called explicitly and repeatedly.
    let reopened = Database {
        conn: rusqlite::Connection::open(&database_path).map_err(|error| error.to_string())?,
    };
    check_row(&reopened, &row)?;
    for suffix in ["first", "again"] {
        let report = reopened
            .recover_harness_schedule_runs(
                &format!("engine-matrix-{name}-{suffix}"),
                chrono::Utc::now().timestamp_millis(),
            )
            .map_err(|error| error.to_string())?;
        require(
            report == HarnessRecoveryReport::default(),
            "Real recovery changed or replayed already completed Engine work",
        )?;
        check_row(&reopened, &row)?;
    }
    eprintln!("real Engine matrix row {name}: definitions=3; waves={}; completed_attempts={}; requests={}", row.waves, row.runs.len(), row.runs.len());
    Ok(())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "root-owned opt-in: exact existing pinned SDK/Node, isolated DBs/homes and loopback provider only"]
async fn pinned_runtime_engine_real_planner_all_timing_destination_matrix() {
    let executable =
        fixture::pinned_runtime().expect("Validate the existing offline SDK and sidecar pins");
    let rows = timing_rows().expect("Build non-expiring timing fixtures from native UTC");
    assert_eq!(
        rows.len(),
        7,
        "The real Engine matrix must retain all seven timing forms"
    );
    for (name, timing) in rows {
        Box::pin(run_row(&executable, name, timing))
            .await
            .unwrap_or_else(|error| panic!("The real Engine/planner/SDK matrix failed: {error}"));
    }
}
