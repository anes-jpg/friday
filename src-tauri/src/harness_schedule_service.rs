//! Native schedule authoring and due resolution. Records are sealed by the pinned host;
//! neither preview JSON nor renderer clocks authorize a saved delivery cursor.
//! This service never creates a native/SDK session or submits a prompt.

use crate::harness_schedule_planner::{
    HarnessPlannerHost, PlannerControl, PlannerCursor, PlannerHostError, PlannerNormalize,
    PlannerPatch, PlannerPreview, PlannerResolve, PlannerUpdate, ValidatedPlannerRecord,
    PLANNER_IDENTITY,
};
use crate::harness_schedule_types::{
    HarnessAtInput, HarnessDestination, HarnessHistoryPage, HarnessHistoryQuery, HarnessLatePolicy,
    HarnessOccurrenceDecision, HarnessScheduleContext, HarnessScheduleDefinition,
    HarnessScheduleRecord, HarnessScheduleSave, HarnessSessionTarget, HarnessTiming,
    HARNESS_ACTION, HARNESS_SCHEDULE_MAX_BYTES, HARNESS_SCHEDULE_VERSION, HARNESS_TRIGGER,
};
use crate::memory::db::Database;
use crate::memory::dsh_sessions::DshSessionStatus;
use chrono::{DateTime, SecondsFormat, Utc};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::future::Future;
use std::path::Path;
use std::sync::{Arc, Mutex, MutexGuard};
use tokio::sync::{oneshot, Notify, Semaphore};
use tokio::task::JoinHandle;

const MAX_JS_INTEGER: i64 = 9_007_199_254_740_991;
const MIN_EPOCH_MS: i64 = -62_135_596_800_000;
const MAX_EPOCH_MS: i64 = 253_402_300_799_999;
const MAX_OWNED_JOBS: usize = 64;
const LIST_LIMIT: usize = 500;
const CANCELLED: &str = "Harness schedule authoring was cancelled; reload before saving again.";
const CLOSED: &str =
    "Harness schedule authoring is shut down; restart FRIDAY before authoring another schedule.";
const CHANGED: &str = "Harness schedule changed while planning; reload before saving again.";
const STORAGE: &str = "Harness schedule storage could not be read safely.";
const INVALID_SAVED: &str =
    "A saved Harness schedule is incomplete or invalid; inspect native history before changing it.";

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct HarnessSchedulePreviewRequest {
    pub(crate) timing: HarnessTiming,
    pub(crate) reference_time_ms: i64,
    pub(crate) count: usize,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct HarnessScheduleSaveRequest {
    pub(crate) id: String,
    pub(crate) expected_revision: Option<i64>,
    pub(crate) title: String,
    pub(crate) prompt: String,
    pub(crate) timing: HarnessTiming,
    pub(crate) destination: HarnessDestination,
    pub(crate) enabled: bool,
    pub(crate) start_when_idle: bool,
    pub(crate) reference_time_ms: i64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct HarnessSchedulePreviewOccurrence {
    pub(crate) at_ms: i64,
    pub(crate) local: String,
    pub(crate) utc: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct HarnessSchedulePreview {
    pub(crate) reference_time_ms: i64,
    pub(crate) planner_identity: &'static str,
    pub(crate) normalized_rule: Value,
    pub(crate) occurrences: Vec<HarnessSchedulePreviewOccurrence>,
    pub(crate) time_zone: Option<String>,
    pub(crate) exhausted: bool,
}

#[derive(Clone, Copy, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct HarnessScheduleDeleteResult {
    pub(crate) deleted: bool,
}

struct OwnedJob {
    control: Arc<PlannerControl>,
    join: JoinHandle<()>,
}

#[derive(Default)]
struct AuthoringState {
    epoch: u64,
    next_job: u64,
    joining: bool,
    closed: bool,
    join_failed: bool,
    jobs: BTreeMap<u64, OwnedJob>,
    // Retain the barrier driver too: cancellation of a Stop caller must not
    // abandon any original authoring future or reopen admission prematurely.
    joiner: Option<JoinHandle<()>>,
    shutdown_joiner: Option<JoinHandle<()>>,
    shutdown_result: Option<Result<(), String>>,
}

struct ServiceInner {
    db: Arc<Mutex<Database>>,
    planner: Arc<HarnessPlannerHost>,
    state: Mutex<AuthoringState>,
    changed: Notify,
    // One complete validate/update or normalize/preview sequence at a time.
    // No SQLite guard crosses a planner await.
    planner_gate: Semaphore,
}

#[derive(Clone)]
pub(crate) struct HarnessScheduleService {
    inner: Arc<ServiceInner>,
}

struct OwnedOperation {
    inner: Arc<ServiceInner>,
    control: Arc<PlannerControl>,
    epoch: u64,
}

struct CallerGuard(Option<Arc<PlannerControl>>);
impl Drop for CallerGuard {
    fn drop(&mut self) {
        if let Some(control) = &self.0 {
            control.cancel();
        }
    }
}

impl ServiceInner {
    fn state(&self) -> MutexGuard<'_, AuthoringState> {
        // Poisoning cannot discard retained handles or bypass the Stop fence.
        self.state
            .lock()
            .unwrap_or_else(|poison| poison.into_inner())
    }

    fn database(&self) -> Result<MutexGuard<'_, Database>, String> {
        self.db.lock().map_err(|_| STORAGE.to_string())
    }
}

impl OwnedOperation {
    fn check(&self) -> Result<(), String> {
        self.control.check().map_err(|_| CANCELLED.to_string())?;
        let state = self.inner.state();
        if state.closed || state.joining || state.epoch != self.epoch {
            return Err(CANCELLED.into());
        }
        Ok(())
    }

    /// Stop and commit share this lock order. A committed edit linearizes
    /// before Stop; a fenced planner result can never write after it.
    fn commit<T>(&self, write: impl FnOnce(&Database) -> Result<T, String>) -> Result<T, String> {
        let state = self.inner.state();
        if state.closed
            || state.joining
            || state.epoch != self.epoch
            || self.control.check().is_err()
        {
            return Err(CANCELLED.into());
        }
        let db = self.inner.database()?;
        write(&db)
    }
}

impl HarnessScheduleService {
    pub(crate) fn new(db: Arc<Mutex<Database>>, planner: Arc<HarnessPlannerHost>) -> Self {
        Self {
            inner: Arc::new(ServiceInner {
                db,
                planner,
                state: Mutex::new(AuthoringState::default()),
                changed: Notify::new(),
                planner_gate: Semaphore::new(1),
            }),
        }
    }

    async fn owned<T, F, Fut>(&self, operation: F) -> Result<T, String>
    where
        T: Send + 'static,
        F: FnOnce(OwnedOperation) -> Fut + Send + 'static,
        Fut: Future<Output = Result<T, String>> + Send + 'static,
    {
        self.owned_with_control(Arc::new(PlannerControl::new()), operation)
            .await
    }

    async fn owned_with_control<T, F, Fut>(
        &self,
        control: Arc<PlannerControl>,
        operation: F,
    ) -> Result<T, String>
    where
        T: Send + 'static,
        F: FnOnce(OwnedOperation) -> Fut + Send + 'static,
        Fut: Future<Output = Result<T, String>> + Send + 'static,
    {
        control.check().map_err(|_| CANCELLED.to_string())?;
        let (sender, receiver) = oneshot::channel();
        {
            let mut state = self.inner.state();
            if state.closed {
                return Err(CLOSED.into());
            }
            if state.joining {
                return Err("Harness schedule authoring is stopping; wait for cleanup.".into());
            }
            // Only already-finished handles may be discarded. A dropped caller
            // leaves its original task, control and planner join owner here.
            state.jobs.retain(|_, job| !job.join.is_finished());
            if state.jobs.len() >= MAX_OWNED_JOBS {
                return Err("Too many Harness authoring requests; wait for cleanup.".into());
            }
            state.next_job = state
                .next_job
                .checked_add(1)
                .ok_or("Harness authoring identity exhausted; restart FRIDAY.")?;
            let id = state.next_job;
            let owned = OwnedOperation {
                inner: self.inner.clone(),
                control: control.clone(),
                epoch: state.epoch,
            };
            let join = tokio::spawn(async move {
                let result = async {
                    let _gate = owned
                        .inner
                        .planner_gate
                        .acquire()
                        .await
                        .map_err(|_| CANCELLED.to_string())?;
                    owned.check()?;
                    operation(OwnedOperation {
                        inner: owned.inner.clone(),
                        control: owned.control.clone(),
                        epoch: owned.epoch,
                    })
                    .await
                }
                .await;
                let _ = sender.send(result);
            });
            state.jobs.insert(
                id,
                OwnedJob {
                    control: control.clone(),
                    join,
                },
            );
        }
        let mut caller = CallerGuard(Some(control));
        let result = receiver.await.map_err(|_| {
            "Harness authoring did not complete safely; reload before retrying.".to_string()
        })?;
        caller.0 = None;
        result
    }

    /// Seal the current authoring epoch synchronously, before native bulk pause
    /// or runtime Stop can race a late planner commit. The retained join driver
    /// starts immediately; callers may await its barrier alongside runtime Stop.
    pub(crate) fn begin_stop(&self) -> Result<(), String> {
        {
            let mut state = self.inner.state();
            if state.shutdown_result.is_some() {
                return Ok(());
            }
            if !state.joining {
                state.epoch = state
                    .epoch
                    .checked_add(1)
                    .ok_or("Harness authoring epoch exhausted; restart FRIDAY.")?;
                state.joining = true;
                state.join_failed = false;
                let jobs = std::mem::take(&mut state.jobs);
                for job in jobs.values() {
                    job.control.cancel();
                }
                let inner = self.inner.clone();
                // ExitRequested seals admission on the native event thread,
                // which does not have an entered Tokio runtime.
                state.joiner = Some(tauri::async_runtime::handle().inner().spawn(async move {
                    let mut failed = false;
                    for (_, job) in jobs {
                        if job.join.await.is_err() {
                            failed = true;
                        }
                    }
                    {
                        let mut state = inner.state();
                        state.join_failed = failed;
                        state.joining = false;
                    }
                    inner.changed.notify_waiters();
                }));
            }
        }
        Ok(())
    }

    /// Cancels and joins the original retained jobs. Unlike terminal shutdown,
    /// ordinary Stop permits later explicitly requested authoring operations.
    pub(crate) async fn cancel_all_and_join(&self) -> Result<(), String> {
        self.begin_stop()?;
        self.wait_for_authoring_join().await
    }

    pub(crate) async fn wait_for_authoring_join(&self) -> Result<(), String> {
        loop {
            let changed = self.inner.changed.notified();
            tokio::pin!(changed);
            changed.as_mut().enable();
            {
                let state = self.inner.state();
                if !state.joining {
                    return if state.join_failed {
                        Err("A Harness authoring task failed while joining; inspect the schedule before retrying.".into())
                    } else {
                        Ok(())
                    };
                }
            }
            changed.await;
        }
    }

    /// Terminal app-exit closure. Both original authoring futures and the
    /// planner's original supervisor/resources are joined by a retained driver,
    /// even if the app-exit caller is cancelled. This never reopens authoring.
    pub(crate) async fn shutdown_and_join(&self) -> Result<(), String> {
        {
            let mut state = self.inner.state();
            state.closed = true;
        }
        self.begin_stop()?;
        {
            let mut state = self.inner.state();
            if state.shutdown_joiner.is_none() {
                let service = self.clone();
                state.shutdown_joiner = Some(tokio::spawn(async move {
                    let authoring = service.wait_for_authoring_join().await;
                    // Always close/join the host, including after an authoring
                    // task failed. Its API permanently closes shared admission.
                    let planner = service
                        .inner
                        .planner
                        .cancel_all_and_join()
                        .await
                        .map_err(planner_error);
                    {
                        let mut state = service.inner.state();
                        state.shutdown_result = Some(authoring.and(planner));
                    }
                    service.inner.changed.notify_waiters();
                }));
            }
        }
        loop {
            let changed = self.inner.changed.notified();
            tokio::pin!(changed);
            changed.as_mut().enable();
            {
                let state = self.inner.state();
                if let Some(result) = &state.shutdown_result {
                    return result.clone();
                }
            }
            changed.await;
        }
    }

    pub(crate) fn list(&self) -> Result<Vec<HarnessScheduleRecord>, String> {
        let db = self.inner.database()?;
        strict_list(&db)
    }

    pub(crate) async fn preview(
        &self,
        request: HarnessSchedulePreviewRequest,
    ) -> Result<HarnessSchedulePreview, String> {
        validate_reference_time(request.reference_time_ms)?;
        validate_timing(&request.timing)?;
        if !(1..=10).contains(&request.count) {
            return Err("Preview requires between 1 and 10 occurrences.".into());
        }
        self.owned(move |owned| async move {
            let record = owned
                .inner
                .planner
                .normalize(
                    PlannerNormalize {
                        id: "friday-native-preview".into(),
                        title: "Schedule preview".into(),
                        prompt: "Preview timing only".into(),
                        timing: planner_timing(&request.timing),
                        now_ms: request.reference_time_ms,
                    },
                    owned.control.clone(),
                )
                .await
                .map_err(planner_error)?;
            owned.check()?;
            let time_zone = preview_time_zone(record.as_json());
            let normalized_rule = record.as_json().clone();
            let cursor = PlannerCursor::new(record.clone(), record.scheduled_at_ms())
                .map_err(planner_error)?;
            let preview = owned
                .inner
                .planner
                .preview(
                    PlannerPreview {
                        cursor,
                        limit: request.count,
                    },
                    owned.control.clone(),
                )
                .await
                .map_err(planner_error)?;
            owned.check()?;
            let occurrences = preview
                .occurrences
                .into_iter()
                .map(|item| {
                    Ok(HarnessSchedulePreviewOccurrence {
                        at_ms: item.at_ms,
                        local: item.local,
                        utc: format_epoch(item.at_ms)?,
                    })
                })
                .collect::<Result<Vec<_>, String>>()?;
            Ok(HarnessSchedulePreview {
                reference_time_ms: request.reference_time_ms,
                planner_identity: PLANNER_IDENTITY,
                normalized_rule,
                occurrences,
                time_zone,
                exhausted: preview.exhausted,
            })
        })
        .await
    }

    pub(crate) async fn save(
        &self,
        mut request: HarnessScheduleSaveRequest,
    ) -> Result<HarnessScheduleRecord, String> {
        validate_save_request(&request)?;
        self.owned(move |owned| async move {
            // Captured once natively after admission. The caller's preview
            // reference is validated but never used as save/resume authority.
            let now_ms = native_now()?;
            let captured = {
                let db = owned.inner.database()?;
                let captured = snapshot(&db, &request.id, request.expected_revision)?;
                request.destination = validate_destination(&db, &request.destination)?;
                validate_retained_binding(&db, captured.as_ref(), &request.destination)?;
                captured
            };
            let policy = EditPolicy::new(captured.as_ref(), &request.timing, request.enabled);
            let planned =
                plan_saved_definition(&owned, &request, captured.as_ref(), policy, now_ms).await?;
            owned.commit(|db| {
                compare_snapshot(db, &request.id, captured.as_ref())?;
                validate_destination(db, &request.destination)?;
                validate_retained_binding(db, captured.as_ref(), &request.destination)?;
                let next_due_ms = policy.next_due(captured.as_ref(), planned.scheduled_at_ms());
                let definition = definition_from_planner(&request, planned)?;
                db.save_harness_schedule(&HarnessScheduleSave {
                    id: request.id,
                    expected_revision: request.expected_revision,
                    definition,
                    enabled: request.enabled,
                    next_due_ms,
                    at_ms: now_ms,
                })
                .map_err(|error| error.to_string())
            })
        })
        .await
    }

    pub(crate) async fn set_enabled(
        &self,
        id: String,
        expected_revision: i64,
        enabled: bool,
    ) -> Result<HarnessScheduleRecord, String> {
        validate_identifier(&id, 128, "schedule ID")?;
        validate_revision(expected_revision)?;
        self.owned(move |owned| async move {
            let now_ms = native_now()?;
            let captured = {
                let db = owned.inner.database()?;
                let current = snapshot(&db, &id, Some(expected_revision))?
                    .ok_or("Harness schedule no longer exists.")?;
                if enabled {
                    validate_destination(&db, &current.definition.destination)?;
                    validate_retained_binding(
                        &db,
                        Some(&current),
                        &current.definition.destination,
                    )?;
                }
                current
            };
            // Pausing needs no functioning provider or child process, and must
            // preserve the exact pending/exhausted committed cursor.
            let (definition, next_due_ms) = if enabled {
                let request = HarnessScheduleSaveRequest {
                    id: id.clone(),
                    expected_revision: Some(expected_revision),
                    title: captured.definition.title.clone(),
                    prompt: captured.definition.prompt.clone(),
                    timing: captured.definition.timing.clone(),
                    destination: captured.definition.destination.clone(),
                    enabled: true,
                    start_when_idle: captured.definition.start_when_idle,
                    reference_time_ms: now_ms,
                };
                let policy = EditPolicy {
                    timing_changed: false,
                    resume: true,
                };
                let planned =
                    plan_saved_definition(&owned, &request, Some(&captured), policy, now_ms)
                        .await?;
                let next = Some(planned.scheduled_at_ms());
                (definition_from_planner(&request, planned)?, next)
            } else {
                (captured.definition.clone(), captured.next_due_ms)
            };
            owned.commit(|db| {
                compare_snapshot(db, &id, Some(&captured))?;
                if enabled {
                    validate_destination(db, &definition.destination)?;
                    validate_retained_binding(db, Some(&captured), &definition.destination)?;
                }
                db.save_harness_schedule(&HarnessScheduleSave {
                    id,
                    expected_revision: Some(expected_revision),
                    definition,
                    enabled,
                    next_due_ms,
                    at_ms: now_ms,
                })
                .map_err(|error| error.to_string())
            })
        })
        .await
    }

    /// Resolve the exact committed due cursor at the runner's one captured
    /// acceptance time. The retained original task shares the runner's native
    /// cancellation control and the service's complete planner-operation gate.
    /// This does not claim an occurrence or mutate any durable state.
    pub(crate) async fn resolve_due(
        &self,
        record: HarnessScheduleRecord,
        accepted_at_ms: i64,
        control: Arc<PlannerControl>,
    ) -> Result<HarnessOccurrenceDecision, String> {
        let committed_due_ms = due_cursor(&record, accepted_at_ms)?;
        self.owned_with_control(control, move |owned| async move {
            {
                let db = owned.inner.database()?;
                validate_harness_dispatch_record(&db, &record)?;
            }
            let validated = owned
                .inner
                .planner
                .validate(
                    record.definition.normalized_rule.clone(),
                    owned.control.clone(),
                )
                .await
                .map_err(planner_error)?;
            owned.check()?;
            let cursor = PlannerCursor::new(validated, committed_due_ms).map_err(planner_error)?;
            let decision = owned
                .inner
                .planner
                .resolve(
                    PlannerResolve {
                        cursor,
                        accepted_at_ms,
                    },
                    owned.control.clone(),
                )
                .await
                .map_err(planner_error)?
                .into_decision();
            // Settings, native identities, retained bindings and the entire
            // saved snapshot are rechecked after both pinned operations. The
            // subsequent native claim still owns the authoritative store CAS.
            owned.commit(|db| {
                validate_harness_dispatch_record(db, &record)?;
                Ok(decision)
            })
        })
        .await
    }

    pub(crate) fn history(&self, query: HarnessHistoryQuery) -> Result<HarnessHistoryPage, String> {
        validate_identifier(&query.automation_id, 128, "schedule ID")?;
        if !(1..=100).contains(&query.limit) {
            return Err("History requires a page size between 1 and 100.".into());
        }
        if let Some(before) = &query.before {
            validate_reference_time(before.accepted_at_ms)?;
            validate_identifier(&before.attempt_id, 200, "history cursor")?;
        }
        self.inner
            .database()?
            .harness_schedule_history(&query)
            .map_err(|error| error.to_string())
    }

    pub(crate) fn delete(
        &self,
        id: &str,
        expected_revision: i64,
    ) -> Result<HarnessScheduleDeleteResult, String> {
        validate_identifier(id, 128, "schedule ID")?;
        validate_revision(expected_revision)?;
        let state = self.inner.state();
        if state.closed {
            return Err(CLOSED.into());
        }
        if state.joining {
            return Err("Harness schedule authoring is stopping; wait for cleanup.".into());
        }
        let db = self.inner.database()?;
        snapshot(&db, id, Some(expected_revision))?.ok_or("Harness schedule no longer exists.")?;
        let deleted = db
            .delete_harness_schedule(id, expected_revision)
            .map_err(|error| error.to_string())?;
        if !deleted {
            return Err(CHANGED.into());
        }
        Ok(HarnessScheduleDeleteResult { deleted })
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct EditPolicy {
    timing_changed: bool,
    resume: bool,
}
impl EditPolicy {
    fn new(current: Option<&HarnessScheduleRecord>, timing: &HarnessTiming, enabled: bool) -> Self {
        Self {
            timing_changed: current.is_some_and(|saved| saved.definition.timing != *timing),
            resume: current.is_some_and(|saved| !saved.enabled && enabled),
        }
    }

    fn timing_patch(&self, timing: &HarnessTiming) -> Option<HarnessTiming> {
        // The pinned timingOf(After) returns an absolute At selector. An
        // explicit After resume must supply After again to re-arm its delay.
        (self.timing_changed || self.resume && matches!(timing, HarnessTiming::After { .. }))
            .then(|| planner_timing(timing))
    }

    fn next_due(&self, current: Option<&HarnessScheduleRecord>, planned_due: i64) -> Option<i64> {
        match current {
            Some(saved) if !self.timing_changed && !self.resume => saved.next_due_ms,
            _ => Some(planned_due),
        }
    }
}

async fn plan_saved_definition(
    owned: &OwnedOperation,
    request: &HarnessScheduleSaveRequest,
    current: Option<&HarnessScheduleRecord>,
    policy: EditPolicy,
    now_ms: i64,
) -> Result<ValidatedPlannerRecord, String> {
    owned.check()?;
    match current {
        Some(saved) => {
            let validated = owned
                .inner
                .planner
                .validate(
                    saved.definition.normalized_rule.clone(),
                    owned.control.clone(),
                )
                .await
                .map_err(planner_error)?;
            owned.check()?;
            // For ended rules this historical anchor is updater input only.
            // EditPolicy retains None; it is never a new delivery authority.
            let anchor = saved
                .next_due_ms
                .unwrap_or_else(|| validated.scheduled_at_ms());
            let cursor = PlannerCursor::new(validated, anchor).map_err(planner_error)?;
            let updated = owned
                .inner
                .planner
                .update(
                    PlannerUpdate {
                        cursor,
                        patch: PlannerPatch {
                            title: Some(request.title.clone()),
                            prompt: Some(request.prompt.clone()),
                            timing: policy.timing_patch(&request.timing),
                        },
                        now_ms,
                        resume: policy.resume,
                    },
                    owned.control.clone(),
                )
                .await
                .map_err(planner_error)?;
            // Pinned After->At edits at the same pending instant may retain an
            // After record because timingOf(After) is At. Honor the selected
            // destination-independent timing kind through its pinned constructor.
            if policy.timing_changed
                && updated.as_json()["kind"].as_str() != Some(timing_kind(&request.timing))
            {
                owned.check()?;
                owned
                    .inner
                    .planner
                    .normalize(
                        PlannerNormalize {
                            id: request.id.clone(),
                            title: request.title.clone(),
                            prompt: request.prompt.clone(),
                            timing: planner_timing(&request.timing),
                            now_ms,
                        },
                        owned.control.clone(),
                    )
                    .await
                    .map_err(planner_error)
            } else {
                Ok(updated)
            }
        }
        None => owned
            .inner
            .planner
            .normalize(
                PlannerNormalize {
                    id: request.id.clone(),
                    title: request.title.clone(),
                    prompt: request.prompt.clone(),
                    timing: planner_timing(&request.timing),
                    now_ms,
                },
                owned.control.clone(),
            )
            .await
            .map_err(planner_error),
    }
}

fn definition_from_planner(
    request: &HarnessScheduleSaveRequest,
    planned: ValidatedPlannerRecord,
) -> Result<HarnessScheduleDefinition, String> {
    let record = planned.into_json();
    let title = record["title"].as_str().ok_or(INVALID_SAVED)?.to_string();
    let prompt = record["prompt"].as_str().ok_or(INVALID_SAVED)?.to_string();
    if record["id"].as_str() != Some(request.id.as_str()) {
        return Err(INVALID_SAVED.into());
    }
    Ok(HarnessScheduleDefinition {
        schema_version: HARNESS_SCHEDULE_VERSION,
        title,
        prompt,
        timing: request.timing.clone(),
        destination: request.destination.clone(),
        planner_identity: PLANNER_IDENTITY.into(),
        normalized_rule: record,
        start_when_idle: request.start_when_idle,
        late_policy: HarnessLatePolicy::Coalesce,
    })
}

fn validate_identifier(value: &str, limit: usize, label: &str) -> Result<(), String> {
    if value.trim().is_empty()
        || value.trim() != value
        || value.len() > limit
        || value.chars().any(char::is_control)
    {
        return Err(format!(
            "The {label} must be nonempty, trimmed and at most {limit} bytes."
        ));
    }
    Ok(())
}

fn validate_revision(value: i64) -> Result<(), String> {
    if !(1..=MAX_JS_INTEGER).contains(&value) {
        return Err("The saved schedule revision is invalid; reload before changing it.".into());
    }
    Ok(())
}

fn validate_reference_time(value: i64) -> Result<(), String> {
    if !(MIN_EPOCH_MS..=MAX_EPOCH_MS).contains(&value) {
        return Err(
            "Schedule times must be integer epoch milliseconds in years 0001 through 9999.".into(),
        );
    }
    Ok(())
}

fn native_now() -> Result<i64, String> {
    let now = Utc::now().timestamp_millis();
    validate_reference_time(now)?;
    if now < 0 {
        return Err(
            "The native clock must be set after the Unix epoch before saving a schedule.".into(),
        );
    }
    Ok(now)
}

fn format_epoch(value: i64) -> Result<String, String> {
    validate_reference_time(value)?;
    DateTime::<Utc>::from_timestamp_millis(value)
        .map(|instant| instant.to_rfc3339_opts(SecondsFormat::Millis, true))
        .ok_or_else(|| "The recurrence planner returned an unsupported instant.".into())
}

fn validate_save_request(request: &HarnessScheduleSaveRequest) -> Result<(), String> {
    validate_identifier(&request.id, 128, "schedule ID")?;
    if let Some(revision) = request.expected_revision {
        validate_revision(revision)?;
    }
    if request.title.trim().is_empty() || request.title.trim().encode_utf16().count() > 120 {
        return Err("Give the schedule a nonempty title of at most 120 UTF-16 characters.".into());
    }
    if request.prompt.trim().is_empty() || request.prompt.len() > 32_768 {
        return Err("Give the schedule a nonempty prompt of at most 32768 UTF-8 bytes.".into());
    }
    validate_reference_time(request.reference_time_ms)?;
    validate_timing(&request.timing)?;
    validate_destination_shape(&request.destination)?;
    let size = serde_json::to_vec(request)
        .map_err(|_| "The schedule could not be encoded safely.")?
        .len();
    if size > HARNESS_SCHEDULE_MAX_BYTES {
        return Err("The schedule exceeds the native 128 KiB authoring limit.".into());
    }
    Ok(())
}

fn validate_timing(timing: &HarnessTiming) -> Result<(), String> {
    let selector = |value: &str, label: &str, limit: usize| {
        if value.trim().is_empty() || value.len() > limit {
            Err(format!(
                "The {label} must be nonempty and at most {limit} UTF-8 bytes."
            ))
        } else {
            Ok(())
        }
    };
    match timing {
        HarnessTiming::After { after_seconds } => {
            if *after_seconds == 0 || *after_seconds > MAX_JS_INTEGER as u64 {
                return Err("After requires a positive whole number of seconds within the safe integer range.".into());
            }
        }
        HarnessTiming::Every { every_seconds } => {
            if *every_seconds < 60 || *every_seconds > (MAX_JS_INTEGER / 1000) as u64 {
                return Err("Every requires a whole interval of at least 60 seconds within the supported range.".into());
            }
        }
        HarnessTiming::At { at } => match at {
            HarnessAtInput::Offset(value) => selector(value, "absolute date-time", 8192)?,
            HarnessAtInput::Local {
                date,
                time,
                time_zone,
            } => {
                selector(date, "local date", 128)?;
                selector(time, "local time", 128)?;
                selector(time_zone, "time zone", 128)?;
            }
        },
        HarnessTiming::Daily { time, time_zone } => {
            selector(time, "local time", 128)?;
            selector(time_zone, "time zone", 128)?;
        }
        HarnessTiming::Weekly {
            time,
            time_zone,
            weekdays,
        } => {
            selector(time, "local time", 128)?;
            selector(time_zone, "time zone", 128)?;
            let mut unique = std::collections::BTreeSet::new();
            if weekdays.is_empty()
                || weekdays.len() > 7
                || weekdays
                    .iter()
                    .any(|day| !(1..=7).contains(day) || !unique.insert(*day))
            {
                return Err(
                    "Weekly requires distinct weekdays from 1 (Monday) through 7 (Sunday).".into(),
                );
            }
        }
        HarnessTiming::Cron {
            expression,
            time_zone,
        } => {
            selector(expression, "cron expression", 8192)?;
            selector(time_zone, "time zone", 128)?;
        }
        HarnessTiming::Rrule { expression } => selector(expression, "RRULE expression", 8192)?,
    }
    Ok(())
}

fn timing_kind(timing: &HarnessTiming) -> &'static str {
    match timing {
        HarnessTiming::After { .. } => "after",
        HarnessTiming::At { .. } => "at",
        HarnessTiming::Every { .. } => "every",
        HarnessTiming::Daily { .. } => "daily",
        HarnessTiming::Weekly { .. } => "weekly",
        HarnessTiming::Cron { .. } => "cron",
        HarnessTiming::Rrule { .. } => "rrule",
    }
}

fn planner_timing(timing: &HarnessTiming) -> HarnessTiming {
    // HTML time inputs supply HH:mm. This is only a wire-shape adapter;
    // validity, zones, DST and recurrence arithmetic remain pinned upstream.
    let time = |value: &str| {
        let bytes = value.as_bytes();
        if bytes.len() == 5
            && bytes[2] == b':'
            && [bytes[0], bytes[1], bytes[3], bytes[4]]
                .iter()
                .all(u8::is_ascii_digit)
        {
            format!("{value}:00")
        } else {
            value.to_string()
        }
    };
    let mut mapped = timing.clone();
    match &mut mapped {
        HarnessTiming::At {
            at: HarnessAtInput::Local { time: value, .. },
        }
        | HarnessTiming::Daily { time: value, .. }
        | HarnessTiming::Weekly { time: value, .. } => *value = time(value),
        _ => {}
    }
    mapped
}

fn validate_context_shape(context: &HarnessScheduleContext) -> Result<(), String> {
    crate::dsh_provider::validate_canonical_runtime_config(context.runtime_config.as_ref())?;
    for (value, limit, label) in [
        (&context.profile, 100, "Harness profile"),
        (&context.provider, 200, "provider profile"),
        (&context.model, 300, "exact model"),
    ] {
        validate_identifier(value, limit, label)?;
        let lower = value.to_ascii_lowercase();
        if value.contains("://")
            || [
                "api_key=",
                "apikey=",
                "authorization:",
                "bearer ",
                "password=",
                "secret=",
            ]
            .iter()
            .any(|marker| lower.contains(marker))
            || ["sk-", "ghp_", "github_pat_"]
                .iter()
                .any(|prefix| lower.starts_with(prefix))
        {
            return Err(
                "Harness context identifiers cannot contain credentials or endpoints.".into(),
            );
        }
    }
    if context.provider_fingerprint.len() != 64
        || !context
            .provider_fingerprint
            .bytes()
            .all(|byte| byte.is_ascii_hexdigit())
    {
        return Err("The saved Harness provider fingerprint is invalid.".into());
    }
    match (&context.project_id, &context.root) {
        (None, None) => {}
        (Some(project), Some(root)) => {
            validate_identifier(project, 200, "project ID")?;
            validate_identifier(root, 32_767, "project root")?;
            if !Path::new(root).is_absolute() {
                return Err("The Harness project root must be an absolute native folder.".into());
            }
        }
        _ => return Err("Harness project and root must be captured together.".into()),
    }
    Ok(())
}

fn validate_destination_shape(destination: &HarnessDestination) -> Result<(), String> {
    let context = match destination {
        HarnessDestination::Session { target } => {
            validate_identifier(&target.session_id, 200, "native session ID")?;
            validate_identifier(&target.sdk_session_id, 200, "SDK session ID")?;
            &target.context
        }
        HarnessDestination::NewOnce { create } | HarnessDestination::New { create } => {
            if create.agent_preset.is_some() {
                return Err("Agent presets are not supported by the pinned Harness SDK scheduling path. Choose no preset before saving.".into());
            }
            &create.context
        }
    };
    validate_context_shape(context)
}

fn validate_context(
    db: &Database,
    context: &HarnessScheduleContext,
) -> Result<HarnessScheduleContext, String> {
    validate_context_shape(context)?;
    if context.profile != crate::dsh_provider::UPSTREAM_PROFILE {
        return Err("Choose a saved session using the supported Harness SDK profile.".into());
    }
    // IPC calls canonical settings::load first so its migration is authoritative.
    // Re-read here, under the same database lock used again at commit, to fence
    // endpoint/API/model changes during asynchronous recurrence verification.
    let raw = db
        .get_setting("desktop_settings_v2")
        .map_err(|_| STORAGE.to_string())?
        .ok_or("Open FRIDAY Settings and save the current provider before authoring a schedule.")?;
    if raw.len() > 1024 * 1024 {
        return Err("Current provider settings exceed the supported native limit.".into());
    }
    let settings: crate::settings::DesktopSettings = serde_json::from_str(&raw)
        .map_err(|_| "Current provider settings could not be read; repair FRIDAY Settings.")?;
    crate::settings::validate(&settings)
        .map_err(|_| "Current provider settings are invalid; repair FRIDAY Settings.")?;
    let profile = settings
        .profiles
        .iter()
        .find(|profile| profile.id == context.provider)
        .ok_or(
            "This schedule's saved provider was removed; select a current saved conversation.",
        )?;
    let identity = crate::dsh_provider::identity_for_config(profile, context.runtime_config.as_ref())
        .map_err(|_| "This schedule's current provider configuration is unsupported.")?;
    if identity.model != context.model || identity.fingerprint()? != context.provider_fingerprint {
        return Err("The saved provider endpoint, API mode, model or runtime policy changed; select a newly bound conversation.".into());
    }
    let mut captured = context.clone();
    if let (Some(project), Some(root)) = (&context.project_id, &context.root) {
        let raw: Option<String> = db
            .conn
            .query_row(
                "SELECT data FROM workspace_records WHERE kind='project' AND id=?1",
                params![project],
                |row| row.get(0),
            )
            .optional()
            .map_err(|_| STORAGE.to_string())?;
        let data: Value =
            serde_json::from_str(&raw.ok_or("The captured Harness project is unavailable.")?)
                .map_err(|_| "The captured Harness project is unreadable.")?;
        let saved_root = data["rootPath"]
            .as_str()
            .ok_or("The captured Harness project has no native folder.")?;
        let canonical = |value: &str| {
            Path::new(value)
                .canonicalize()
                .map_err(|_| "The captured Harness project folder is unavailable.".to_string())
        };
        let supplied = canonical(root)?;
        let saved = canonical(saved_root)?;
        if !supplied.is_dir() || !saved.is_dir() || supplied != saved {
            return Err("The captured Harness project root changed or is not a folder.".into());
        }
        captured.root = Some(saved.to_string_lossy().into_owned());
    }
    Ok(captured)
}

fn validate_target(db: &Database, target: &HarnessSessionTarget) -> Result<(), String> {
    let context = validate_context(db, &target.context)?;
    let saved = db
        .get_dsh_session(&target.session_id)
        .map_err(|_| STORAGE.to_string())?
        .ok_or("The captured Harness destination session is unavailable.")?;
    if saved.status == DshSessionStatus::Archived
        || saved.sdk_session_id != target.sdk_session_id
        || saved.project_id != target.context.project_id
        || saved.root != target.context.root
        || saved.profile != context.profile
        || saved.provider != context.provider
        || saved.model != context.model
        || saved.runtime_config != context.runtime_config
        || saved.provider_fingerprint.as_deref() != Some(context.provider_fingerprint.as_str())
    {
        return Err("The captured Harness session identity changed or is archived; select a current saved conversation.".into());
    }
    Ok(())
}

/// Synchronous native provider/project fence for SDK capture before any
/// destination session allocation. Credentials and settings are never returned.
pub(crate) fn validate_harness_dispatch_context(
    db: &Database,
    context: &HarnessScheduleContext,
) -> Result<(), String> {
    validate_context(db, context).map(|_| ())
}

/// Synchronous native identity fence for SDK reservation. No session creation,
/// provider execution, cursor claim or planner operation occurs here.
pub(crate) fn validate_harness_dispatch_target(
    db: &Database,
    target: &HarnessSessionTarget,
) -> Result<(), String> {
    validate_identifier(&target.session_id, 200, "native session ID")?;
    validate_identifier(&target.sdk_session_id, 200, "SDK session ID")?;
    validate_context_shape(&target.context)?;
    validate_target(db, target)
}

fn validate_destination(
    db: &Database,
    destination: &HarnessDestination,
) -> Result<HarnessDestination, String> {
    validate_destination_shape(destination)?;
    let mut checked = destination.clone();
    match &mut checked {
        HarnessDestination::Session { target } => validate_target(db, target)?,
        HarnessDestination::NewOnce { create } | HarnessDestination::New { create } => {
            create.context = validate_context(db, &create.context)?;
        }
    }
    Ok(checked)
}

fn validate_retained_binding(
    db: &Database,
    current: Option<&HarnessScheduleRecord>,
    destination: &HarnessDestination,
) -> Result<(), String> {
    let Some(current) = current else {
        return Ok(());
    };
    let HarnessDestination::NewOnce { create } = destination else {
        return Ok(());
    };
    if current.definition.destination != *destination {
        return Ok(());
    }
    let raw: Option<String> = db.conn.query_row(
        "SELECT target_json FROM harness_schedule_bindings WHERE automation_id=?1 AND destination_generation=?2",
        params![current.id, current.destination_generation], |row| row.get(0),
    ).optional().map_err(|_| STORAGE.to_string())?;
    if let Some(raw) = raw {
        let target: HarnessSessionTarget =
            serde_json::from_str(&raw).map_err(|_| INVALID_SAVED.to_string())?;
        if target.context != create.context {
            return Err(
                "The retained New Once destination no longer matches this schedule.".into(),
            );
        }
        validate_target(db, &target)?;
    }
    Ok(())
}

fn snapshot(
    db: &Database,
    id: &str,
    expected_revision: Option<i64>,
) -> Result<Option<HarnessScheduleRecord>, String> {
    let current = db
        .get_harness_schedule(id)
        .map_err(|error| error.to_string())?;
    match &current {
        Some(saved) => {
            validate_saved_record(saved)?;
            if expected_revision != Some(saved.revision) {
                return Err(CHANGED.into());
            }
            if saved.active_attempt_id.is_some() {
                return Err(
                    "Stop and resolve the active Harness occurrence before editing this schedule."
                        .into(),
                );
            }
        }
        None if expected_revision.is_some() => {
            return Err("Harness schedule no longer exists or its cursor is incomplete.".into())
        }
        None => {}
    }
    Ok(current)
}

fn compare_snapshot(
    db: &Database,
    id: &str,
    captured: Option<&HarnessScheduleRecord>,
) -> Result<(), String> {
    let current = db
        .get_harness_schedule(id)
        .map_err(|error| error.to_string())?;
    // A completed manual occurrence can change retained-last/cursor without
    // changing definition revision. Compare the entire originally captured
    // snapshot while retaining the same database mutex through the store CAS.
    if current.as_ref() != captured {
        return Err(CHANGED.into());
    }
    Ok(())
}

/// Shared synchronous dispatch fence. Fresh manual requests may run paused or
/// exhausted records, but must use the complete current saved snapshot and a
/// currently valid native destination before a New target can be allocated.
pub(crate) fn validate_harness_dispatch_record(
    db: &Database,
    record: &HarnessScheduleRecord,
) -> Result<(), String> {
    validate_saved_record(record)?;
    compare_snapshot(db, &record.id, Some(record))?;
    validate_destination(db, &record.definition.destination)?;
    validate_retained_binding(db, Some(record), &record.definition.destination)?;
    if record.active_attempt_id.is_some() {
        return Err("A Harness occurrence is already active for this schedule.".into());
    }
    Ok(())
}

fn due_cursor(record: &HarnessScheduleRecord, accepted_at_ms: i64) -> Result<i64, String> {
    validate_saved_record(record)?;
    validate_reference_time(accepted_at_ms)?;
    if accepted_at_ms < 0 {
        return Err(
            "A Harness occurrence requires an acceptance time after the Unix epoch.".into(),
        );
    }
    if !record.enabled {
        return Err("This Harness schedule is paused.".into());
    }
    if record.active_attempt_id.is_some() {
        return Err("A Harness occurrence is already active for this schedule.".into());
    }
    let due = record
        .next_due_ms
        .ok_or("This Harness schedule has no pending due occurrence.")?;
    if accepted_at_ms < due {
        return Err("This Harness schedule is not due at the supplied acceptance time.".into());
    }
    Ok(due)
}

fn validate_saved_record(record: &HarnessScheduleRecord) -> Result<(), String> {
    let definition = &record.definition;
    validate_identifier(&record.id, 128, "saved schedule ID")?;
    validate_revision(record.revision)?;
    validate_revision(record.destination_generation)?;
    if definition.schema_version != HARNESS_SCHEDULE_VERSION
        || definition.planner_identity != PLANNER_IDENTITY
    {
        return Err(INVALID_SAVED.into());
    }
    validate_save_request(&HarnessScheduleSaveRequest {
        id: record.id.clone(),
        expected_revision: Some(record.revision),
        title: definition.title.clone(),
        prompt: definition.prompt.clone(),
        timing: definition.timing.clone(),
        destination: definition.destination.clone(),
        enabled: record.enabled,
        start_when_idle: definition.start_when_idle,
        reference_time_ms: 0,
    })?;
    for value in [record.next_due_ms, record.floor_end_ms]
        .into_iter()
        .flatten()
    {
        validate_reference_time(value)?;
        if value < 0 {
            return Err(INVALID_SAVED.into());
        }
    }
    let rule = &definition.normalized_rule;
    if rule["id"].as_str() != Some(record.id.as_str())
        || rule["title"].as_str() != Some(definition.title.as_str())
        || rule["prompt"].as_str() != Some(definition.prompt.as_str())
    {
        return Err(INVALID_SAVED.into());
    }
    let (kind, extra): (&str, &[&str]) = match definition.timing {
        HarnessTiming::After { .. } => ("after", &["afterSeconds"]),
        HarnessTiming::At { .. } => ("at", &[]),
        HarnessTiming::Every { .. } => ("every", &["everySeconds"]),
        HarnessTiming::Daily { .. } => ("daily", &["time", "timeZone"]),
        HarnessTiming::Weekly { .. } => ("weekly", &["time", "timeZone", "weekdays"]),
        HarnessTiming::Cron { .. } => ("cron", &["expression", "timeZone"]),
        HarnessTiming::Rrule { .. } => ("rrule", &["rrule"]),
    };
    let object = rule.as_object().ok_or(INVALID_SAVED)?;
    let base = ["id", "kind", "title", "prompt", "scheduledAt"];
    if rule["kind"].as_str() != Some(kind)
        || object.len() != base.len() + extra.len()
        || base
            .iter()
            .chain(extra.iter())
            .any(|key| !object.contains_key(*key))
    {
        return Err(INVALID_SAVED.into());
    }
    let at = rule["scheduledAt"].as_str().ok_or(INVALID_SAVED)?;
    let parsed = DateTime::parse_from_rfc3339(at).map_err(|_| INVALID_SAVED.to_string())?;
    if format_epoch(parsed.timestamp_millis())? != at {
        return Err(INVALID_SAVED.into());
    }
    for key in extra {
        match *key {
            "afterSeconds" | "everySeconds" => {
                let seconds = rule[*key].as_u64().ok_or(INVALID_SAVED)?;
                let expected = match definition.timing {
                    HarnessTiming::After { after_seconds } => after_seconds,
                    HarnessTiming::Every { every_seconds } => every_seconds,
                    _ => return Err(INVALID_SAVED.into()),
                };
                if seconds != expected {
                    return Err(INVALID_SAVED.into());
                }
            }
            "weekdays" => {
                let days = rule[*key].as_array().ok_or(INVALID_SAVED)?;
                let mut previous = 0;
                if days.is_empty() || days.len() > 7 {
                    return Err(INVALID_SAVED.into());
                }
                for day in days {
                    let day = day.as_u64().ok_or(INVALID_SAVED)?;
                    if day <= previous || day > 7 {
                        return Err(INVALID_SAVED.into());
                    }
                    previous = day;
                }
            }
            "rrule" => {
                let value = rule[*key].as_str().ok_or(INVALID_SAVED)?;
                // Canonical DTSTART/RRULE may be multiple LF-separated lines.
                if value.trim().is_empty() || value.trim() != value || value.len() > 8192 {
                    return Err(INVALID_SAVED.into());
                }
            }
            _ => validate_identifier(
                rule[*key].as_str().ok_or(INVALID_SAVED)?,
                if *key == "expression" { 8192 } else { 128 },
                "saved timing selector",
            )?,
        }
    }
    if serde_json::to_vec(definition)
        .map_err(|_| INVALID_SAVED.to_string())?
        .len()
        > HARNESS_SCHEDULE_MAX_BYTES
    {
        return Err(INVALID_SAVED.into());
    }
    Ok(())
}

fn strict_list(db: &Database) -> Result<Vec<HarnessScheduleRecord>, String> {
    let count: i64 = db
        .conn
        .query_row(
            "SELECT COUNT(*) FROM automations WHERE trigger_type=?1 OR action_tool=?2",
            params![HARNESS_TRIGGER, HARNESS_ACTION],
            |row| row.get(0),
        )
        .map_err(|_| STORAGE.to_string())?;
    let records = db
        .list_harness_schedules(LIST_LIMIT)
        .map_err(|error| error.to_string())?;
    if usize::try_from(count).ok() != Some(records.len()) {
        return Err("Harness schedules could not be listed completely: a typed cursor is missing, tags disagree, or the 500-record authoring limit was exceeded.".into());
    }
    for record in &records {
        validate_saved_record(record)?;
    }
    Ok(records)
}

fn preview_time_zone(rule: &Value) -> Option<String> {
    match rule["kind"].as_str() {
        Some("after" | "at" | "every") => Some("UTC".into()),
        Some("daily" | "weekly" | "cron") => rule["timeZone"].as_str().map(str::to_string),
        // The sealed RRULE stores the complete canonical rule. Keep its
        // authoritative local labels; do not invent a second RRULE/zone parser.
        _ => None,
    }
}

fn planner_error(error: PlannerHostError) -> String {
    match &error {
        PlannerHostError::PlannerRefusal { category, code } => {
            format!("{error} ({category}/{code})")
        }
        _ => error.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::harness_schedule_planner::PlannerRoots;
    use crate::harness_schedule_types::{HarnessScheduleStoreError, HarnessSessionCreateSpec};
    use crate::memory::dsh_sessions::DshSessionRecord;
    use serde_json::json;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

    fn database() -> Database {
        let db = Database::open_in_memory().expect("fixture database");
        let settings = json!({
            "version":2,"revision":1,"activeProfileId":"fixture",
            "profiles":[{"id":"fixture","name":"Fixture","baseUrl":"http://127.0.0.1:18080/v1","model":"fixture/model","lightModel":"fixture/model","apiMode":"chat","hasKey":false,"fallback":false}],
            "voice":{"profile":"fixture","endpoint":"http://127.0.0.1:8880/v1","style":"calm"},
            "listening":{"enabled":false,"sensitivity":0.55},
            "appearance":{"theme":"dark","reducedMotion":true},
            "monitoring":{"previewLimit":2,"storageLimitGb":10.0},"dailySpendCapUsd":5.0
        });
        db.save_setting("desktop_settings_v2", &settings.to_string())
            .expect("fixture settings");
        db
    }

    fn context(db: &Database) -> HarnessScheduleContext {
        let raw = db.get_setting("desktop_settings_v2").unwrap().unwrap();
        let settings: crate::settings::DesktopSettings = serde_json::from_str(&raw).unwrap();
        let identity = crate::dsh_provider::identity_for(&settings.profiles[0]).unwrap();
        HarnessScheduleContext {
            runtime_config: None,
            project_id: None,
            root: None,
            profile: crate::dsh_provider::UPSTREAM_PROFILE.into(),
            provider: identity.profile_id.clone(),
            model: identity.model.clone(),
            provider_fingerprint: identity.fingerprint().unwrap(),
        }
    }

    fn session(db: &Database) -> HarnessSessionTarget {
        let context = context(db);
        let saved = db
            .create_dsh_session(DshSessionRecord {
                runtime_config: None,
                id: "authoring-session".into(),
                sdk_session_id: "authoring-sdk-session".into(),
                project_id: context.project_id.clone(),
                root: context.root.clone(),
                profile: context.profile.clone(),
                provider: context.provider.clone(),
                model: context.model.clone(),
                provider_fingerprint: Some(context.provider_fingerprint.clone()),
                name: "Fixture".into(),
                status: DshSessionStatus::Idle,
                created_at: 0,
                updated_at: 0,
                revision: 1,
            })
            .unwrap();
        HarnessSessionTarget {
            session_id: saved.id,
            sdk_session_id: saved.sdk_session_id,
            context,
        }
    }

    fn timings() -> Vec<HarnessTiming> {
        vec![
            HarnessTiming::After { after_seconds: 60 },
            HarnessTiming::At {
                at: HarnessAtInput::Local {
                    date: "2026-12-04".into(),
                    time: "09:00".into(),
                    time_zone: "UTC".into(),
                },
            },
            HarnessTiming::Every { every_seconds: 60 },
            HarnessTiming::Daily {
                time: "09:00".into(),
                time_zone: "UTC".into(),
            },
            HarnessTiming::Weekly {
                time: "09:00".into(),
                time_zone: "UTC".into(),
                weekdays: vec![1, 3, 5],
            },
            HarnessTiming::Cron {
                expression: "0 9 * * 1-5".into(),
                time_zone: "UTC".into(),
            },
            HarnessTiming::Rrule {
                expression: "DTSTART:20261204T090000Z\nRRULE:FREQ=DAILY;COUNT=2".into(),
            },
        ]
    }

    fn request(
        db: &Database,
        id: &str,
        timing: HarnessTiming,
        destination: HarnessDestination,
    ) -> HarnessScheduleSaveRequest {
        let _ = db;
        HarnessScheduleSaveRequest {
            id: id.into(),
            expected_revision: None,
            title: "Fixture schedule".into(),
            prompt: "Inspect fixture".into(),
            timing,
            destination,
            enabled: true,
            start_when_idle: true,
            reference_time_ms: 0,
        }
    }

    fn fixture_record(request: &HarnessScheduleSaveRequest) -> HarnessScheduleRecord {
        let mut normalized = json!({"id":request.id,"kind":timing_kind(&request.timing),"title":request.title,"prompt":request.prompt,"scheduledAt":"2026-12-04T09:00:00.000Z"});
        let object = normalized.as_object_mut().unwrap();
        match &request.timing {
            HarnessTiming::After { after_seconds } => {
                object.insert("afterSeconds".into(), json!(after_seconds));
            }
            HarnessTiming::Every { every_seconds } => {
                object.insert("everySeconds".into(), json!(every_seconds));
            }
            HarnessTiming::Daily { time_zone, .. } => {
                object.insert("time".into(), json!("09:00:00.000"));
                object.insert("timeZone".into(), json!(time_zone));
            }
            HarnessTiming::Weekly {
                time_zone,
                weekdays,
                ..
            } => {
                object.insert("time".into(), json!("09:00:00.000"));
                object.insert("timeZone".into(), json!(time_zone));
                object.insert("weekdays".into(), json!(weekdays));
            }
            HarnessTiming::Cron {
                expression,
                time_zone,
            } => {
                object.insert("expression".into(), json!(expression));
                object.insert("timeZone".into(), json!(time_zone));
            }
            HarnessTiming::Rrule { expression } => {
                object.insert("rrule".into(), json!(expression));
            }
            HarnessTiming::At { .. } => {}
        }
        HarnessScheduleRecord {
            id: request.id.clone(),
            revision: 1,
            definition: HarnessScheduleDefinition {
                schema_version: 1,
                title: request.title.clone(),
                prompt: request.prompt.clone(),
                timing: request.timing.clone(),
                destination: request.destination.clone(),
                planner_identity: PLANNER_IDENTITY.into(),
                normalized_rule: normalized,
                start_when_idle: true,
                late_policy: HarnessLatePolicy::Coalesce,
            },
            destination_generation: 1,
            enabled: true,
            next_due_ms: Some(1_000),
            last_attempt_id: None,
            active_attempt_id: None,
            floor_end_ms: None,
            blocked_code: None,
        }
    }

    fn store(db: &Database, record: &HarnessScheduleRecord) -> HarnessScheduleRecord {
        db.save_harness_schedule(&HarnessScheduleSave {
            id: record.id.clone(),
            expected_revision: None,
            definition: record.definition.clone(),
            enabled: record.enabled,
            next_due_ms: record.next_due_ms,
            at_ms: 0,
        })
        .unwrap()
    }

    fn service() -> HarnessScheduleService {
        // No child or provider is run by these focused tests. Missing roots are
        // intentional; the owned-future tests exercise only native ownership.
        let root = std::env::temp_dir().join("friday-authoring-no-runtime");
        HarnessScheduleService::new(
            Arc::new(Mutex::new(database())),
            Arc::new(HarnessPlannerHost::new(PlannerRoots::new(
                root.join("package"),
                root.join("node.exe"),
                root.join("LICENSE"),
            ))),
        )
    }

    #[test]
    fn dispatch_due_cursor_uses_exact_saved_cursor_for_all_timing_destination_contracts() {
        let db = database();
        let destinations = [
            HarnessDestination::Session {
                target: session(&db),
            },
            HarnessDestination::NewOnce {
                create: HarnessSessionCreateSpec {
                    context: context(&db),
                    agent_preset: None,
                },
            },
            HarnessDestination::New {
                create: HarnessSessionCreateSpec {
                    context: context(&db),
                    agent_preset: None,
                },
            },
        ];
        for (t, timing) in timings().into_iter().enumerate() {
            for (d, destination) in destinations.iter().enumerate() {
                let request = request(
                    &db,
                    &format!("dispatch-input-{t}-{d}"),
                    timing.clone(),
                    destination.clone(),
                );
                let mut record = fixture_record(&request);
                // Deliberately differs from the sealed historical scheduledAt.
                // Neither a new anchor nor the host clock may replace it.
                record.next_due_ms = Some(123_456);
                assert_eq!(due_cursor(&record, 123_456).unwrap(), 123_456);
                assert_eq!(due_cursor(&record, 987_654).unwrap(), 123_456);
            }
        }
    }

    #[test]
    fn dispatch_due_cursor_refuses_ineligible_and_invalid_complete_records() {
        let db = database();
        let request = request(
            &db,
            "dispatch-invalid",
            timings()[2].clone(),
            HarnessDestination::New {
                create: HarnessSessionCreateSpec {
                    context: context(&db),
                    agent_preset: None,
                },
            },
        );
        let record = fixture_record(&request);
        assert!(due_cursor(&record, 999).unwrap_err().contains("not due"));
        assert!(due_cursor(&record, -1).unwrap_err().contains("Unix epoch"));
        assert!(due_cursor(&record, MAX_EPOCH_MS + 1).is_err());
        let mut invalid = record.clone();
        invalid.enabled = false;
        assert!(due_cursor(&invalid, 1_000).unwrap_err().contains("paused"));
        let mut invalid = record.clone();
        invalid.next_due_ms = None;
        assert!(due_cursor(&invalid, 1_000)
            .unwrap_err()
            .contains("no pending"));
        let mut invalid = record.clone();
        invalid.active_attempt_id = Some("active".into());
        assert!(due_cursor(&invalid, 1_000)
            .unwrap_err()
            .contains("already active"));
        let mut invalid = record.clone();
        invalid.definition.schema_version += 1;
        assert!(due_cursor(&invalid, 1_000).is_err());
        let mut invalid = record.clone();
        invalid.definition.planner_identity.push_str("-changed");
        assert!(due_cursor(&invalid, 1_000).is_err());
        let mut invalid = record.clone();
        invalid.definition.normalized_rule["id"] = json!("other-schedule");
        assert!(due_cursor(&invalid, 1_000).is_err());
        let mut invalid = record;
        invalid.definition.normalized_rule["everySeconds"] = json!(61);
        assert!(due_cursor(&invalid, 1_000).is_err());
    }

    #[test]
    fn dispatch_record_fence_allows_paused_exhausted_manual_but_rejects_active_or_stale() {
        let db = database();
        let target = session(&db);
        validate_harness_dispatch_context(&db, &target.context).unwrap();
        validate_harness_dispatch_target(&db, &target).unwrap();
        let destinations = [
            HarnessDestination::Session { target },
            HarnessDestination::NewOnce {
                create: HarnessSessionCreateSpec {
                    context: context(&db),
                    agent_preset: None,
                },
            },
            HarnessDestination::New {
                create: HarnessSessionCreateSpec {
                    context: context(&db),
                    agent_preset: None,
                },
            },
        ];
        for (d, destination) in destinations.into_iter().enumerate() {
            let request = request(
                &db,
                &format!("dispatch-manual-{d}"),
                timings()[2].clone(),
                destination,
            );
            let saved = store(&db, &fixture_record(&request));
            validate_harness_dispatch_record(&db, &saved).unwrap();
            db.conn
                .execute(
                    "UPDATE automations SET enabled=0 WHERE id=?1",
                    params![saved.id],
                )
                .unwrap();
            db.conn
                .execute(
                    "UPDATE harness_schedule_cursor SET next_due_ms=NULL WHERE automation_id=?1",
                    params![saved.id],
                )
                .unwrap();
            let paused = db.get_harness_schedule(&saved.id).unwrap().unwrap();
            assert!(!paused.enabled);
            assert_eq!(paused.next_due_ms, None);
            validate_harness_dispatch_record(&db, &paused).unwrap();
            assert_eq!(
                validate_harness_dispatch_record(&db, &saved).unwrap_err(),
                CHANGED
            );
            db.conn
                .execute(
                    "UPDATE automations SET active_attempt_id='active' WHERE id=?1",
                    params![saved.id],
                )
                .unwrap();
            let active = db.get_harness_schedule(&saved.id).unwrap().unwrap();
            assert!(validate_harness_dispatch_record(&db, &active)
                .unwrap_err()
                .contains("already active"));
        }
        for (table, expected) in [
            ("dsh_sessions", 1_i64),
            ("harness_schedule_bindings", 0),
            ("harness_schedule_runs", 0),
            ("harness_turn_leases", 0),
        ] {
            let actual: i64 = db
                .conn
                .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
                    row.get(0)
                })
                .unwrap();
            assert_eq!(actual, expected, "{table}");
        }
    }

    #[test]
    fn dispatch_native_helpers_refuse_identity_context_preset_and_binding_drift() {
        let db = database();
        let target = session(&db);
        let mut malformed = target.clone();
        malformed.session_id.clear();
        assert!(validate_harness_dispatch_target(&db, &malformed).is_err());
        let mut malformed = target.clone();
        malformed.sdk_session_id = "x".repeat(201);
        assert!(validate_harness_dispatch_target(&db, &malformed).is_err());
        let mut changed = target.clone();
        changed.sdk_session_id.push_str("-changed");
        assert!(validate_harness_dispatch_target(&db, &changed).is_err());
        let mut changed_context = target.context.clone();
        changed_context.provider_fingerprint = "a".repeat(64);
        assert!(validate_harness_dispatch_context(&db, &changed_context)
            .unwrap_err()
            .contains("changed"));
        let mut changed_context = target.context.clone();
        changed_context.root = Some("relative-root".into());
        assert!(validate_harness_dispatch_context(&db, &changed_context).is_err());
        let mut request = request(
            &db,
            "dispatch-binding",
            timings()[2].clone(),
            HarnessDestination::NewOnce {
                create: HarnessSessionCreateSpec {
                    context: context(&db),
                    agent_preset: None,
                },
            },
        );
        let saved = store(&db, &fixture_record(&request));
        db.conn.execute("INSERT INTO harness_schedule_bindings(automation_id,destination_generation,target_json) VALUES(?1,?2,?3)",params![saved.id,saved.destination_generation,serde_json::to_string(&target).unwrap()]).unwrap();
        validate_harness_dispatch_record(&db, &saved).unwrap();
        db.conn
            .execute(
                "UPDATE dsh_sessions SET sdk_session_id='rebound-sdk' WHERE id=?1",
                params![target.session_id],
            )
            .unwrap();
        assert!(validate_harness_dispatch_record(&db, &saved)
            .unwrap_err()
            .contains("identity changed"));
        if let HarnessDestination::NewOnce { create } = &mut request.destination {
            create.agent_preset = Some("unsupported".into());
        }
        assert!(
            validate_harness_dispatch_record(&db, &fixture_record(&request))
                .unwrap_err()
                .contains("not supported")
        );
        let raw = db.get_setting("desktop_settings_v2").unwrap().unwrap();
        let mut settings: Value = serde_json::from_str(&raw).unwrap();
        settings["profiles"][0]["baseUrl"] = json!("http://127.0.0.1:18081/v1");
        db.save_setting("desktop_settings_v2", &settings.to_string())
            .unwrap();
        assert!(validate_harness_dispatch_context(&db, &target.context)
            .unwrap_err()
            .contains("changed"));
    }

    #[tokio::test]
    async fn dispatch_precancelled_control_never_admits_original_job_or_reads_native_context() {
        let service = service();
        let saved = {
            let db = service.inner.database().unwrap();
            let request = request(
                &db,
                "dispatch-cancelled",
                timings()[2].clone(),
                HarnessDestination::New {
                    create: HarnessSessionCreateSpec {
                        context: context(&db),
                        agent_preset: None,
                    },
                },
            );
            let saved = store(&db, &fixture_record(&request));
            db.save_setting("desktop_settings_v2", "invalid-context-must-not-be-read")
                .unwrap();
            saved
        };
        let control = Arc::new(PlannerControl::new());
        control.cancel();
        assert_eq!(
            service
                .resolve_due(saved, 1_000, control)
                .await
                .unwrap_err(),
            CANCELLED
        );
        assert_eq!(service.inner.state().next_job, 0);
        assert!(service.inner.state().jobs.is_empty());
        assert_eq!(
            service.inner.planner.status().state,
            crate::harness_schedule_planner::PlannerState::Unverified
        );
    }

    #[tokio::test]
    async fn dispatch_shared_control_caller_drop_and_stop_retain_one_original_task() {
        let service = service();
        let control = Arc::new(PlannerControl::new());
        let calls = Arc::new(AtomicUsize::new(0));
        let completed = Arc::new(AtomicBool::new(false));
        let (started_sender, started_receiver) = oneshot::channel();
        let (release_sender, release_receiver) = oneshot::channel();
        let worker_service = service.clone();
        let worker_control = control.clone();
        let expected_control = control.clone();
        let worker_calls = calls.clone();
        let worker_completed = completed.clone();
        let caller = tokio::spawn(async move {
            worker_service
                .owned_with_control(worker_control, move |owned| async move {
                    assert!(Arc::ptr_eq(&owned.control, &expected_control));
                    worker_calls.fetch_add(1, Ordering::AcqRel);
                    let _ = started_sender.send(());
                    let _ = release_receiver.await;
                    assert!(owned.control.check().is_err());
                    worker_completed.store(true, Ordering::Release);
                    owned.commit(|_| Ok(()))
                })
                .await
        });
        started_receiver.await.unwrap();
        caller.abort();
        let _ = caller.await;
        assert!(control.check().is_err());
        {
            let state = service.inner.state();
            assert_eq!(state.jobs.len(), 1);
            assert!(Arc::ptr_eq(
                &state.jobs.values().next().unwrap().control,
                &control
            ));
        }
        service.begin_stop().unwrap();
        assert!(!completed.load(Ordering::Acquire));
        release_sender.send(()).unwrap();
        service.wait_for_authoring_join().await.unwrap();
        assert!(completed.load(Ordering::Acquire));
        assert_eq!(calls.load(Ordering::Acquire), 1);
        assert!(service.inner.state().jobs.is_empty());
        assert_eq!(
            service
                .owned_with_control(control, |_| async { Ok(()) })
                .await
                .unwrap_err(),
            CANCELLED
        );
        service.owned(|_| async { Ok(()) }).await.unwrap();
    }

    #[tokio::test]
    async fn dispatch_supplied_control_uses_same_complete_authoring_planner_gate() {
        let service = service();
        let (started_sender, started_receiver) = oneshot::channel();
        let (release_sender, release_receiver) = oneshot::channel();
        let first_service = service.clone();
        let first = tokio::spawn(async move {
            first_service
                .owned(move |_| async move {
                    let _ = started_sender.send(());
                    let _ = release_receiver.await;
                    Ok(())
                })
                .await
        });
        started_receiver.await.unwrap();
        let control = Arc::new(PlannerControl::new());
        let calls = Arc::new(AtomicUsize::new(0));
        let second_service = service.clone();
        let second_control = control.clone();
        let second_calls = calls.clone();
        let second = tokio::spawn(async move {
            second_service
                .owned_with_control(second_control, move |_| async move {
                    second_calls.fetch_add(1, Ordering::AcqRel);
                    Ok(())
                })
                .await
        });
        loop {
            if service.inner.state().jobs.len() == 2 {
                break;
            }
            tokio::task::yield_now().await;
        }
        assert_eq!(calls.load(Ordering::Acquire), 0);
        control.cancel();
        release_sender.send(()).unwrap();
        first.await.unwrap().unwrap();
        assert_eq!(second.await.unwrap().unwrap_err(), CANCELLED);
        assert_eq!(calls.load(Ordering::Acquire), 0);
        service.cancel_all_and_join().await.unwrap();
    }

    #[test]
    fn authoring_all_seven_timing_three_destination_contracts_allocate_nothing() {
        let db = database();
        let target = session(&db);
        let before: i64 = db
            .conn
            .query_row("SELECT COUNT(*) FROM dsh_sessions", [], |row| row.get(0))
            .unwrap();
        let destinations = vec![
            HarnessDestination::Session { target },
            HarnessDestination::NewOnce {
                create: HarnessSessionCreateSpec {
                    context: context(&db),
                    agent_preset: None,
                },
            },
            HarnessDestination::New {
                create: HarnessSessionCreateSpec {
                    context: context(&db),
                    agent_preset: None,
                },
            },
        ];
        for (t, timing) in timings().into_iter().enumerate() {
            for (d, destination) in destinations.iter().enumerate() {
                let request = request(
                    &db,
                    &format!("map-{t}-{d}"),
                    timing.clone(),
                    destination.clone(),
                );
                let wire = serde_json::to_value(&request).unwrap();
                assert!(wire.get("referenceTimeMs").is_some());
                assert!(wire.get("expectedRevision").is_some());
                let mapped: HarnessScheduleSaveRequest = serde_json::from_value(wire).unwrap();
                validate_save_request(&mapped).unwrap();
                assert_eq!(
                    validate_destination(&db, &mapped.destination).unwrap(),
                    *destination
                );
                let saved = store(&db, &fixture_record(&mapped));
                validate_saved_record(&saved).unwrap();
            }
        }
        assert_eq!(strict_list(&db).unwrap().len(), 21);
        let after: i64 = db
            .conn
            .query_row("SELECT COUNT(*) FROM dsh_sessions", [], |row| row.get(0))
            .unwrap();
        assert_eq!(before, after);
        let bindings: i64 = db
            .conn
            .query_row(
                "SELECT COUNT(*) FROM harness_schedule_bindings",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(bindings, 0);
    }

    #[test]
    fn authoring_wire_refuses_unknown_authority_and_tighter_native_limits() {
        let db = database();
        let mut request = request(
            &db,
            "bounds",
            timings()[0].clone(),
            HarnessDestination::New {
                create: HarnessSessionCreateSpec {
                    context: context(&db),
                    agent_preset: None,
                },
            },
        );
        let mut wire = serde_json::to_value(&request).unwrap();
        wire["normalizedRule"] = json!({"forged":true});
        assert!(serde_json::from_value::<HarnessScheduleSaveRequest>(wire).is_err());
        let preview = json!({"timing":{"kind":"every","every_seconds":60},"referenceTimeMs":0,"count":5,"nowMs":0});
        assert!(serde_json::from_value::<HarnessSchedulePreviewRequest>(preview).is_err());
        request.title = "😀".repeat(61);
        assert!(validate_save_request(&request).unwrap_err().contains("120"));
        request.title = "😀".repeat(60);
        validate_save_request(&request).unwrap();
        request.prompt = "x".repeat(32_769);
        assert!(validate_save_request(&request)
            .unwrap_err()
            .contains("32768"));
        assert!(validate_timing(&HarnessTiming::Every { every_seconds: 59 })
            .unwrap_err()
            .contains("60"));
        assert!(validate_timing(&HarnessTiming::Rrule {
            expression: "x".repeat(8193)
        })
        .unwrap_err()
        .contains("8192"));
        request.id = "x".repeat(129);
        assert!(validate_save_request(&request).unwrap_err().contains("128"));
    }

    #[test]
    fn authoring_time_wire_adapter_preserves_typed_selector_and_only_adds_seconds() {
        for timing in timings() {
            let mapped = planner_timing(&timing);
            match mapped {
                HarnessTiming::At {
                    at: HarnessAtInput::Local { time, .. },
                }
                | HarnessTiming::Daily { time, .. }
                | HarnessTiming::Weekly { time, .. } => assert_eq!(time, "09:00:00"),
                _ => assert_eq!(mapped, timing),
            }
        }
        for value in ["09:00:00", "09:00:00.123", "9:00", "wrong"] {
            let input = HarnessTiming::Daily {
                time: value.into(),
                time_zone: "UTC".into(),
            };
            assert_eq!(planner_timing(&input), input);
        }
    }

    #[test]
    fn authoring_metadata_pause_exhaustion_and_after_resume_preserve_correct_authority() {
        let db = database();
        let request = request(
            &db,
            "cursor",
            timings()[0].clone(),
            HarnessDestination::New {
                create: HarnessSessionCreateSpec {
                    context: context(&db),
                    agent_preset: None,
                },
            },
        );
        let mut saved = fixture_record(&request);
        let metadata = EditPolicy::new(Some(&saved), &saved.definition.timing, true);
        assert_eq!(metadata.timing_patch(&saved.definition.timing), None);
        assert_eq!(metadata.next_due(Some(&saved), 9999), Some(1000));
        saved.next_due_ms = None;
        assert_eq!(metadata.next_due(Some(&saved), 9999), None);
        let pause = EditPolicy::new(Some(&saved), &saved.definition.timing, false);
        assert_eq!(pause.next_due(Some(&saved), 9999), None);
        assert_eq!(pause.timing_patch(&saved.definition.timing), None);
        saved.enabled = false;
        let resume = EditPolicy::new(Some(&saved), &saved.definition.timing, true);
        assert!(resume.resume);
        assert_eq!(
            resume.timing_patch(&saved.definition.timing),
            Some(saved.definition.timing.clone())
        );
        assert_eq!(resume.next_due(Some(&saved), 9999), Some(9999));
        for timing in timings().into_iter().skip(1) {
            saved.definition.timing = timing.clone();
            let resume = EditPolicy::new(Some(&saved), &timing, true);
            assert_eq!(
                resume.timing_patch(&timing),
                None,
                "At/RRULE future/refusal remains pinned"
            );
            let metadata = EditPolicy::new(Some(&saved), &timing, false);
            assert_eq!(metadata.next_due(Some(&saved), 9999), None);
        }
        let changed = EditPolicy {
            timing_changed: true,
            resume: false,
        };
        assert_eq!(changed.next_due(Some(&saved), 777), Some(777));
        assert!(changed.timing_patch(&timings()[2]).is_some());
    }

    #[test]
    fn authoring_native_provider_session_preset_and_binding_checks_fail_closed() {
        let db = database();
        let target = session(&db);
        validate_target(&db, &target).unwrap();
        let mut wrong = target.clone();
        wrong.sdk_session_id.push_str("-changed");
        assert!(validate_target(&db, &wrong).is_err());
        let mut wrong = target.clone();
        wrong.context.provider_fingerprint = "a".repeat(64);
        assert!(validate_target(&db, &wrong)
            .unwrap_err()
            .contains("changed"));
        let mut wrong = target.clone();
        wrong.context.project_id = Some("missing".into());
        assert!(validate_target(&db, &wrong).is_err());
        for preset in ["", "friday-read-only"] {
            let create = HarnessSessionCreateSpec {
                context: context(&db),
                agent_preset: Some(preset.into()),
            };
            for destination in [
                HarnessDestination::NewOnce {
                    create: create.clone(),
                },
                HarnessDestination::New { create },
            ] {
                assert!(validate_destination(&db, &destination)
                    .unwrap_err()
                    .contains("not supported"));
            }
        }
        let destination = HarnessDestination::NewOnce {
            create: HarnessSessionCreateSpec {
                context: context(&db),
                agent_preset: None,
            },
        };
        let request = request(&db, "binding", timings()[0].clone(), destination.clone());
        let saved = store(&db, &fixture_record(&request));
        db.conn.execute("INSERT INTO harness_schedule_bindings(automation_id,destination_generation,target_json) VALUES(?1,?2,?3)",params![saved.id,saved.destination_generation,serde_json::to_string(&target).unwrap()]).unwrap();
        validate_retained_binding(&db, Some(&saved), &destination).unwrap();
        db.conn
            .execute(
                "UPDATE dsh_sessions SET status='archived' WHERE id=?1",
                params![target.session_id],
            )
            .unwrap();
        assert!(validate_retained_binding(&db, Some(&saved), &destination)
            .unwrap_err()
            .contains("archived"));
        let raw = db.get_setting("desktop_settings_v2").unwrap().unwrap();
        let mut settings: Value = serde_json::from_str(&raw).unwrap();
        settings["profiles"][0]["baseUrl"] = json!("http://127.0.0.1:18081/v1");
        db.save_setting("desktop_settings_v2", &settings.to_string())
            .unwrap();
        assert!(validate_destination(&db, &destination)
            .unwrap_err()
            .contains("changed"));
    }

    #[test]
    fn authoring_snapshot_cas_catches_same_revision_retained_last_aba_and_cursor_edits() {
        let db = database();
        let request = request(
            &db,
            "cas",
            timings()[2].clone(),
            HarnessDestination::New {
                create: HarnessSessionCreateSpec {
                    context: context(&db),
                    agent_preset: None,
                },
            },
        );
        let saved = store(&db, &fixture_record(&request));
        compare_snapshot(&db, &saved.id, Some(&saved)).unwrap();
        db.conn
            .execute(
                "UPDATE automations SET last_attempt_id='completed-manual' WHERE id=?1",
                params![saved.id],
            )
            .unwrap();
        assert_eq!(
            db.get_harness_schedule(&saved.id)
                .unwrap()
                .unwrap()
                .revision,
            saved.revision
        );
        assert_eq!(
            compare_snapshot(&db, &saved.id, Some(&saved)).unwrap_err(),
            CHANGED
        );
        db.conn
            .execute(
                "UPDATE automations SET last_attempt_id=NULL WHERE id=?1",
                params![saved.id],
            )
            .unwrap();
        db.conn
            .execute(
                "UPDATE harness_schedule_cursor SET next_due_ms=NULL WHERE automation_id=?1",
                params![saved.id],
            )
            .unwrap();
        assert_eq!(
            compare_snapshot(&db, &saved.id, Some(&saved)).unwrap_err(),
            CHANGED
        );
        assert!(matches!(
            db.save_harness_schedule(&HarnessScheduleSave {
                id: saved.id.clone(),
                expected_revision: Some(999),
                definition: saved.definition.clone(),
                enabled: true,
                next_due_ms: None,
                at_ms: 0,
            }),
            Err(HarnessScheduleStoreError::Conflict(_))
        ));
    }

    #[test]
    fn authoring_list_refuses_missing_drifted_and_corrupt_typed_records() {
        let db = database();
        let request = request(
            &db,
            "list",
            timings()[2].clone(),
            HarnessDestination::New {
                create: HarnessSessionCreateSpec {
                    context: context(&db),
                    agent_preset: None,
                },
            },
        );
        let saved = store(&db, &fixture_record(&request));
        assert_eq!(strict_list(&db).unwrap().len(), 1);
        db.conn
            .execute(
                "UPDATE harness_schedule_cursor SET definition_revision=99 WHERE automation_id=?1",
                params![saved.id],
            )
            .unwrap();
        assert!(strict_list(&db).is_err());
        db.conn
            .execute(
                "UPDATE harness_schedule_cursor SET definition_revision=1 WHERE automation_id=?1",
                params![saved.id],
            )
            .unwrap();
        db.conn
            .execute(
                "DELETE FROM harness_schedule_cursor WHERE automation_id=?1",
                params![saved.id],
            )
            .unwrap();
        assert!(strict_list(&db).unwrap_err().contains("missing"));
        let mut corrupt = saved;
        corrupt.definition.normalized_rule["everySeconds"] = json!("not-a-number");
        assert!(validate_saved_record(&corrupt).is_err());
    }

    #[test]
    fn authoring_preview_utc_is_exact_and_does_not_guess_rrule_zone() {
        assert_eq!(format_epoch(0).unwrap(), "1970-01-01T00:00:00.000Z");
        assert!(format_epoch(MAX_EPOCH_MS + 1).is_err());
        assert_eq!(
            preview_time_zone(&json!({"kind":"daily","timeZone":"America/New_York"})),
            Some("America/New_York".into())
        );
        assert_eq!(
            preview_time_zone(
                &json!({"kind":"rrule","rrule":"DTSTART;TZID=Europe/London:20261204T090000\nRRULE:FREQ=DAILY"})
            ),
            None
        );
        assert!(planner_error(PlannerHostError::PlannerRefusal {
            category: "input".into(),
            code: "not_future".into()
        })
        .contains("input/not_future"));
    }

    #[test]
    fn authoring_project_root_is_captured_from_native_workspace_and_rechecked() {
        let db = database();
        let root = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .canonicalize()
            .unwrap();
        db.workspace_save("project", &json!({"id":"project-fixture","name":"Fixture project","rootPath":root.to_string_lossy()})).unwrap();
        let mut captured = context(&db);
        captured.project_id = Some("project-fixture".into());
        captured.root = Some(root.to_string_lossy().into_owned());
        let destination = HarnessDestination::New {
            create: HarnessSessionCreateSpec {
                context: captured.clone(),
                agent_preset: None,
            },
        };
        validate_harness_dispatch_context(&db, &captured).unwrap();
        assert_eq!(
            validate_destination(&db, &destination).unwrap(),
            destination
        );
        let changed = root.parent().unwrap().canonicalize().unwrap();
        db.workspace_save("project", &json!({"id":"project-fixture","name":"Fixture project","rootPath":changed.to_string_lossy()})).unwrap();
        assert!(validate_harness_dispatch_context(&db, &captured)
            .unwrap_err()
            .contains("root changed"));
        assert!(validate_destination(&db, &destination)
            .unwrap_err()
            .contains("root changed"));
        db.workspace_delete("project", "project-fixture").unwrap();
        assert!(validate_harness_dispatch_context(&db, &captured)
            .unwrap_err()
            .contains("unavailable"));
        assert!(validate_destination(&db, &destination)
            .unwrap_err()
            .contains("unavailable"));
    }

    #[tokio::test]
    async fn authoring_public_pause_history_delete_do_not_need_planner_or_provider() {
        let service = service();
        let saved = {
            let db = service.inner.database().unwrap();
            let request = request(
                &db,
                "offline-pause",
                timings()[0].clone(),
                HarnessDestination::New {
                    create: HarnessSessionCreateSpec {
                        context: context(&db),
                        agent_preset: None,
                    },
                },
            );
            let mut record = fixture_record(&request);
            record.next_due_ms = None;
            let saved = store(&db, &record);
            db.save_setting("desktop_settings_v2", "invalid-settings")
                .unwrap();
            saved
        };
        let paused = service
            .set_enabled(saved.id.clone(), saved.revision, false)
            .await
            .unwrap();
        assert!(!paused.enabled);
        assert_eq!(paused.next_due_ms, None);
        assert!(paused.revision > saved.revision);
        assert_eq!(service.list().unwrap(), vec![paused.clone()]);
        let history = service
            .history(HarnessHistoryQuery {
                automation_id: paused.id.clone(),
                limit: 32,
                before: None,
            })
            .unwrap();
        assert!(history.items.is_empty());
        assert!(history.next.is_none());
        assert!(service.delete(&paused.id, saved.revision).is_err());
        assert!(service.delete(&paused.id, paused.revision).unwrap().deleted);
        assert!(service.list().unwrap().is_empty());
        assert!(service.delete(&paused.id, paused.revision).is_err());
        service.cancel_all_and_join().await.unwrap();
    }

    #[test]
    fn native_event_thread_seals_authoring_and_joins_the_original_work() {
        let runtime = tokio::runtime::Builder::new_multi_thread()
            .worker_threads(1)
            .enable_all()
            .build()
            .expect("Fixture runtime");
        let idle = service();
        assert!(tokio::runtime::Handle::try_current().is_err());
        idle.begin_stop().expect("Seal idle native event thread");
        runtime.block_on(async {
            tokio::time::timeout(
                std::time::Duration::from_secs(2),
                idle.wait_for_authoring_join(),
            )
            .await
            .expect("Empty authoring owners settled")
            .expect("Empty authoring owners joined");
            idle.shutdown_and_join()
                .await
                .expect("Idle terminal cleanup");
        });
        let service = service();
        let (started_sender, started_receiver) = oneshot::channel();
        let (release_sender, release_receiver) = oneshot::channel();
        let worker_service = service.clone();
        let caller = runtime.spawn(async move {
            worker_service
                .owned(move |owned| async move {
                    let _ = started_sender.send(());
                    let _ = release_receiver.await;
                    owned.commit(|db| {
                        db.save_setting("event-thread-late-write", "must-not-commit")
                            .map_err(|_| STORAGE.to_string())
                    })
                })
                .await
        });
        runtime.block_on(async {
            tokio::time::timeout(std::time::Duration::from_secs(2), started_receiver)
                .await
                .expect("Original authoring work started")
                .expect("Authoring start acknowledged");
        });
        assert!(tokio::runtime::Handle::try_current().is_err());

        service.begin_stop().expect("Seal from native event thread");
        assert!(service.inner.state().joining);
        assert!(service.inner.state().joiner.is_some());
        release_sender.send(()).expect("Release original work");
        runtime.block_on(async {
            tokio::time::timeout(
                std::time::Duration::from_secs(2),
                service.wait_for_authoring_join(),
            )
            .await
            .expect("Original authoring work settled")
            .expect("Original authoring work joined");
            assert_eq!(caller.await.expect("Caller joined").unwrap_err(), CANCELLED);
            assert_eq!(
                service
                    .inner
                    .database()
                    .expect("Fixture database")
                    .get_setting("event-thread-late-write")
                    .expect("Read late-write sentinel"),
                None
            );
            service.shutdown_and_join().await.expect("Terminal cleanup");
        });
    }

    #[tokio::test]
    async fn authoring_caller_drop_retains_original_job_until_stop_joins_it() {
        let service = service();
        let completed = Arc::new(AtomicBool::new(false));
        let (started_sender, started_receiver) = oneshot::channel();
        let (release_sender, release_receiver) = oneshot::channel();
        let worker_service = service.clone();
        let worker_completed = completed.clone();
        let caller = tokio::spawn(async move {
            worker_service
                .owned(move |owned| async move {
                    let _ = started_sender.send(());
                    let _ = release_receiver.await;
                    assert!(owned.control.check().is_err());
                    worker_completed.store(true, Ordering::Release);
                    Ok(())
                })
                .await
        });
        started_receiver.await.unwrap();
        caller.abort();
        let _ = caller.await;
        assert_eq!(service.inner.state().jobs.len(), 1);
        let stop_service = service.clone();
        let stop = tokio::spawn(async move { stop_service.cancel_all_and_join().await });
        tokio::task::yield_now().await;
        assert!(!stop.is_finished());
        assert!(!completed.load(Ordering::Acquire));
        release_sender.send(()).unwrap();
        stop.await.unwrap().unwrap();
        assert!(completed.load(Ordering::Acquire));
        assert!(service.inner.state().jobs.is_empty());
        service.owned(|_| async { Ok(()) }).await.unwrap();
    }

    #[tokio::test]
    async fn authoring_stop_fences_late_commits_and_retains_dropped_stop_caller() {
        let service = service();
        let (started_sender, started_receiver) = oneshot::channel();
        let (release_sender, release_receiver) = oneshot::channel();
        let worker_service = service.clone();
        let caller = tokio::spawn(async move {
            worker_service
                .owned(move |owned| async move {
                    let _ = started_sender.send(());
                    let _ = release_receiver.await;
                    owned.commit(|db| {
                        db.save_setting("must-not-write", "x")
                            .map_err(|_| STORAGE.to_string())
                    })
                })
                .await
        });
        started_receiver.await.unwrap();
        let stop_service = service.clone();
        let stop = tokio::spawn(async move { stop_service.cancel_all_and_join().await });
        loop {
            if service.inner.state().joining {
                break;
            }
            tokio::task::yield_now().await;
        }
        stop.abort();
        let _ = stop.await;
        assert!(service.inner.state().joining);
        release_sender.send(()).unwrap();
        assert_eq!(caller.await.unwrap().unwrap_err(), CANCELLED);
        service.cancel_all_and_join().await.unwrap();
        assert_eq!(
            service
                .inner
                .database()
                .unwrap()
                .get_setting("must-not-write")
                .unwrap(),
            None
        );
    }

    #[test]
    fn authoring_valid_native_cjk_title_roundtrips_store() {
        let db = database();
        let mut request = request(
            &db,
            "cjk-title",
            timings()[0].clone(),
            HarnessDestination::New {
                create: HarnessSessionCreateSpec {
                    context: context(&db),
                    agent_preset: None,
                },
            },
        );
        request.title = "語".repeat(120);
        assert_eq!(request.title.len(), 360);
        validate_save_request(&request).unwrap();
        let saved = store(&db, &fixture_record(&request));
        validate_saved_record(&saved).unwrap();
        assert_eq!(strict_list(&db).unwrap()[0].definition.title, request.title);
    }

    #[tokio::test]
    async fn authoring_begin_stop_seals_epoch_synchronously_before_any_await() {
        let service = service();
        let (started_sender, started_receiver) = oneshot::channel();
        let (release_sender, release_receiver) = oneshot::channel();
        let worker_service = service.clone();
        let caller = tokio::spawn(async move {
            worker_service
                .owned(move |owned| async move {
                    let _ = started_sender.send(());
                    let _ = release_receiver.await;
                    owned.commit(|db| {
                        db.save_setting("sync-stop-must-not-write", "x")
                            .map_err(|_| STORAGE.to_string())
                    })
                })
                .await
        });
        started_receiver.await.unwrap();
        let old_epoch = service.inner.state().epoch;
        service.begin_stop().unwrap();
        {
            let state = service.inner.state();
            assert_eq!(state.epoch, old_epoch + 1);
            assert!(state.joining);
            assert!(state.jobs.is_empty());
        }
        release_sender.send(()).unwrap();
        assert_eq!(caller.await.unwrap().unwrap_err(), CANCELLED);
        service.cancel_all_and_join().await.unwrap();
        assert_eq!(
            service
                .inner
                .database()
                .unwrap()
                .get_setting("sync-stop-must-not-write")
                .unwrap(),
            None
        );
        service.owned(|_| async { Ok(()) }).await.unwrap();
    }

    #[tokio::test]
    async fn authoring_terminal_shutdown_is_retained_and_never_reopens_admission() {
        let service = service();
        let request = {
            let db = service.inner.database().unwrap();
            request(
                &db,
                "after-shutdown",
                timings()[0].clone(),
                HarnessDestination::New {
                    create: HarnessSessionCreateSpec {
                        context: context(&db),
                        agent_preset: None,
                    },
                },
            )
        };
        let (started_sender, started_receiver) = oneshot::channel();
        let (release_sender, release_receiver) = oneshot::channel();
        let worker_service = service.clone();
        let caller = tokio::spawn(async move {
            worker_service
                .owned(move |owned| async move {
                    let _ = started_sender.send(());
                    let _ = release_receiver.await;
                    owned.commit(|_| Ok(()))
                })
                .await
        });
        started_receiver.await.unwrap();
        let shutdown_service = service.clone();
        let shutdown = tokio::spawn(async move { shutdown_service.shutdown_and_join().await });
        loop {
            if service.inner.state().closed {
                break;
            }
            tokio::task::yield_now().await;
        }
        assert_eq!(
            service.owned(|_| async { Ok(()) }).await.unwrap_err(),
            CLOSED
        );
        shutdown.abort();
        let _ = shutdown.await;
        assert!(service.inner.state().shutdown_joiner.is_some());
        release_sender.send(()).unwrap();
        assert_eq!(caller.await.unwrap().unwrap_err(), CANCELLED);
        service.shutdown_and_join().await.unwrap();
        assert_eq!(
            service.inner.planner.status().state,
            crate::harness_schedule_planner::PlannerState::Stopping
        );
        assert_eq!(
            service.owned(|_| async { Ok(()) }).await.unwrap_err(),
            CLOSED
        );
        assert_eq!(service.save(request.clone()).await.unwrap_err(), CLOSED);
        assert_eq!(
            service
                .preview(HarnessSchedulePreviewRequest {
                    timing: request.timing,
                    reference_time_ms: 0,
                    count: 1
                })
                .await
                .unwrap_err(),
            CLOSED
        );
        assert_eq!(
            service
                .set_enabled("after-shutdown".into(), 1, false)
                .await
                .unwrap_err(),
            CLOSED
        );
        assert_eq!(service.delete("after-shutdown", 1).unwrap_err(), CLOSED);
        assert!(service.list().unwrap().is_empty());
        assert!(service.inner.state().closed);
    }

    #[cfg(windows)]
    #[tokio::test]
    #[ignore = "root-owned opt-in: exact existing pinned Node, isolated DB, no model or network calls"]
    async fn authoring_real_native_roundtrip_all_timing_destination_cursor_policies() {
        let repository = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .unwrap()
            .to_path_buf();
        let node_root = repository.join("scratch/harness-office-engine-2026-12-02/resource-cache-v1/1673119a184143432aa0138a31c3bf60fef9515d86e12aa89b9a901b2475ef71/office/node");
        let planner = Arc::new(HarnessPlannerHost::new(PlannerRoots::new(
            repository.join("src-tauri/resources/harness-schedule-planner"),
            node_root.join("bin/node.exe"),
            node_root.join("LICENSE"),
        )));
        let db = database();
        let target = session(&db);
        let context = context(&db);
        let db = Arc::new(Mutex::new(db));
        let service = HarnessScheduleService::new(db.clone(), planner.clone());
        let now_ms = native_now().unwrap();
        let future =
            DateTime::<Utc>::from_timestamp_millis(now_ms + 7 * 24 * 60 * 60 * 1000).unwrap();
        let mut timings = timings();
        timings[1] = HarnessTiming::At {
            at: HarnessAtInput::Local {
                date: future.format("%Y-%m-%d").to_string(),
                time: "09:00".into(),
                time_zone: "UTC".into(),
            },
        };
        timings[6] = HarnessTiming::Rrule {
            expression: format!(
                "DTSTART:{}\nRRULE:FREQ=DAILY;COUNT=2",
                future.format("%Y%m%dT%H%M%SZ")
            ),
        };
        let destinations = [
            HarnessDestination::Session { target },
            HarnessDestination::NewOnce {
                create: HarnessSessionCreateSpec {
                    context: context.clone(),
                    agent_preset: None,
                },
            },
            HarnessDestination::New {
                create: HarnessSessionCreateSpec {
                    context,
                    agent_preset: None,
                },
            },
        ];
        for (t, timing) in timings.into_iter().enumerate() {
            let reference = native_now().unwrap();
            let preview = service
                .preview(HarnessSchedulePreviewRequest {
                    timing: timing.clone(),
                    reference_time_ms: reference,
                    count: 3,
                })
                .await
                .unwrap();
            assert_eq!(preview.reference_time_ms, reference);
            assert!(!preview.occurrences.is_empty());
            assert_eq!(preview.normalized_rule["kind"], timing_kind(&timing));
            for occurrence in &preview.occurrences {
                assert!(occurrence.at_ms > reference);
                assert_eq!(occurrence.utc, format_epoch(occurrence.at_ms).unwrap());
                assert!(!occurrence.local.is_empty());
            }
            if matches!(
                timing,
                HarnessTiming::Daily { .. } | HarnessTiming::Weekly { .. }
            ) {
                assert_eq!(preview.normalized_rule["time"], "09:00:00.000");
            }
            for (d, destination) in destinations.iter().enumerate() {
                let before_save = native_now().unwrap();
                let mut request = {
                    let locked = db.lock().unwrap();
                    request(
                        &locked,
                        &format!("real-{t}-{d}"),
                        timing.clone(),
                        destination.clone(),
                    )
                };
                // A stale renderer time can never anchor a native save.
                request.reference_time_ms = 0;
                let saved = service.save(request.clone()).await.unwrap();
                validate_saved_record(&saved).unwrap();
                assert!(saved.next_due_ms.unwrap() > before_save);
                assert_eq!(saved.definition.normalized_rule["id"], request.id);
                request.expected_revision = Some(saved.revision);
                request.title = format!("{} metadata", saved.definition.title);
                let edited = service.save(request).await.unwrap();
                assert_eq!(edited.next_due_ms, saved.next_due_ms);
                assert_eq!(
                    edited.definition.normalized_rule["scheduledAt"],
                    saved.definition.normalized_rule["scheduledAt"]
                );
                assert_eq!(edited.destination_generation, saved.destination_generation);
                // Due resolution uses only the supplied acceptance time and
                // exact committed cursor, never the sealed historical anchor.
                // Advance Every's persisted cursor to prove it is overlaid
                // before the pinned resolver performs recurrence arithmetic.
                let resolution_record = if t == 2 {
                    let due = edited.next_due_ms.unwrap() + 120_000;
                    let locked = db.lock().unwrap();
                    locked.conn.execute("UPDATE harness_schedule_cursor SET next_due_ms=?2 WHERE automation_id=?1",params![edited.id,due]).unwrap();
                    locked.get_harness_schedule(&edited.id).unwrap().unwrap()
                } else {
                    edited.clone()
                };
                let due = resolution_record.next_due_ms.unwrap();
                let accepted = if t == 2 { due + 185_000 } else { due };
                let decision = service
                    .resolve_due(
                        resolution_record.clone(),
                        accepted,
                        Arc::new(PlannerControl::new()),
                    )
                    .await
                    .unwrap();
                assert_eq!(decision.original_due_ms, due);
                assert!((due..=accepted).contains(&decision.occurrence_at_ms));
                if t == 0 || t == 1 {
                    assert_eq!(decision.occurrence_at_ms, due);
                    assert_eq!(decision.next_due_ms, None);
                    assert_eq!(decision.coalesced_count, Some(0));
                } else {
                    assert!(decision.next_due_ms.unwrap() > accepted);
                }
                if t == 2 {
                    assert_eq!(decision.occurrence_at_ms, due + 180_000);
                    assert_eq!(decision.next_due_ms, Some(due + 240_000));
                    assert_eq!(decision.coalesced_count, Some(3));
                    assert_ne!(
                        format_epoch(due).unwrap(),
                        resolution_record.definition.normalized_rule["scheduledAt"]
                            .as_str()
                            .unwrap()
                    );
                }
                assert_eq!(
                    db.lock()
                        .unwrap()
                        .get_harness_schedule(&edited.id)
                        .unwrap()
                        .unwrap(),
                    resolution_record,
                    "resolution must not claim, advance or allocate"
                );
                // Simulate an exhausted committed cursor, without executing or
                // allocating any occurrence. Metadata and pause must retain it.
                if t == 0 || t == 6 {
                    db.lock().unwrap().conn.execute("UPDATE harness_schedule_cursor SET next_due_ms=NULL WHERE automation_id=?1",params![edited.id]).unwrap();
                    let mut metadata = HarnessScheduleSaveRequest {
                        id: edited.id.clone(),
                        expected_revision: Some(edited.revision),
                        title: edited.definition.title.clone(),
                        prompt: "Updated ended metadata".into(),
                        timing: edited.definition.timing.clone(),
                        destination: edited.definition.destination.clone(),
                        enabled: true,
                        start_when_idle: true,
                        reference_time_ms: 0,
                    };
                    let ended = service.save(metadata.clone()).await.unwrap();
                    assert_eq!(ended.next_due_ms, None);
                    let paused = service
                        .set_enabled(ended.id.clone(), ended.revision, false)
                        .await
                        .unwrap();
                    assert_eq!(paused.next_due_ms, None);
                    if t == 0 {
                        let before_resume = native_now().unwrap();
                        let resumed = service
                            .set_enabled(paused.id.clone(), paused.revision, true)
                            .await
                            .unwrap();
                        let after_resume = native_now().unwrap();
                        let due = resumed.next_due_ms.unwrap();
                        assert!((before_resume + 60_000..=after_resume + 60_000).contains(&due));
                        assert_eq!(resumed.definition.normalized_rule["kind"], "after");
                        metadata.expected_revision = Some(resumed.revision);
                        metadata.title = "After remains anchored after resume".into();
                        assert_eq!(service.save(metadata).await.unwrap().next_due_ms, Some(due));
                    }
                }
            }
        }
        assert_eq!(service.list().unwrap().len(), 21);

        // The pinned updater treats After's selector as an absolute At. An
        // explicit kind edit to that same future instant must save an At record.
        let mut kind_edit = {
            let locked = db.lock().unwrap();
            request(
                &locked,
                "after-to-at",
                HarnessTiming::After {
                    after_seconds: 3600,
                },
                destinations[2].clone(),
            )
        };
        let after = service.save(kind_edit.clone()).await.unwrap();
        kind_edit.expected_revision = Some(after.revision);
        kind_edit.timing = HarnessTiming::At {
            at: HarnessAtInput::Offset(
                after.definition.normalized_rule["scheduledAt"]
                    .as_str()
                    .unwrap()
                    .into(),
            ),
        };
        let absolute = service.save(kind_edit).await.unwrap();
        assert_eq!(absolute.definition.normalized_rule["kind"], "at");
        assert_eq!(absolute.next_due_ms, after.next_due_ms);
        validate_saved_record(&absolute).unwrap();

        let mut cjk = {
            let locked = db.lock().unwrap();
            request(
                &locked,
                "native-cjk-title",
                HarnessTiming::After {
                    after_seconds: 3600,
                },
                destinations[2].clone(),
            )
        };
        cjk.title = "語".repeat(120);
        let native_cjk = service.save(cjk.clone()).await.unwrap();
        assert_eq!(native_cjk.definition.title, cjk.title);
        assert_eq!(native_cjk.definition.normalized_rule["title"], cjk.title);
        validate_saved_record(&native_cjk).unwrap();

        // Seed genuinely expired, sealed one-shot/COUNT-limited records using
        // an explicit historical planner reference. No wall-clock sleeping.
        let historical = native_now().unwrap() - 120_000;
        let expired_at = historical + 60_000;
        let expired = DateTime::<Utc>::from_timestamp_millis(expired_at).unwrap();
        for (id, timing) in [
            (
                "expired-at",
                HarnessTiming::At {
                    at: HarnessAtInput::Offset(format_epoch(expired_at).unwrap()),
                },
            ),
            (
                "expired-rrule",
                HarnessTiming::Rrule {
                    expression: format!(
                        "DTSTART:{}\nRRULE:FREQ=DAILY;COUNT=1",
                        expired.format("%Y%m%dT%H%M%SZ")
                    ),
                },
            ),
        ] {
            let mut request = {
                let locked = db.lock().unwrap();
                request(&locked, id, timing.clone(), destinations[2].clone())
            };
            request.enabled = false;
            let sealed = planner
                .normalize(
                    PlannerNormalize {
                        id: id.into(),
                        title: request.title.clone(),
                        prompt: request.prompt.clone(),
                        timing: planner_timing(&timing),
                        now_ms: historical,
                    },
                    Arc::new(PlannerControl::new()),
                )
                .await
                .unwrap();
            let saved = db
                .lock()
                .unwrap()
                .save_harness_schedule(&HarnessScheduleSave {
                    id: id.into(),
                    expected_revision: None,
                    definition: definition_from_planner(&request, sealed).unwrap(),
                    enabled: false,
                    next_due_ms: None,
                    at_ms: historical,
                })
                .unwrap();
            request.expected_revision = Some(saved.revision);
            request.title = "Expired metadata remains ended".into();
            let edited = service.save(request).await.unwrap();
            assert_eq!(edited.next_due_ms, None);
            let refusal = service
                .set_enabled(edited.id.clone(), edited.revision, true)
                .await
                .unwrap_err();
            assert!(refusal.contains("not_future"), "{id}: {refusal}");
            assert_eq!(
                db.lock()
                    .unwrap()
                    .get_harness_schedule(id)
                    .unwrap()
                    .unwrap(),
                edited
            );
        }
        {
            let locked = db.lock().unwrap();
            let count = |table: &str| {
                locked
                    .conn
                    .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
                        row.get::<_, i64>(0)
                    })
                    .unwrap()
            };
            assert_eq!(count("dsh_sessions"), 1);
            assert_eq!(count("harness_schedule_bindings"), 0);
            assert_eq!(count("harness_schedule_runs"), 0);
            assert_eq!(count("harness_turn_leases"), 0);
        }
        service.shutdown_and_join().await.unwrap();
    }
}
