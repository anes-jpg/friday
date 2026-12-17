//! Native Harness clock, manual identity owner, and retained delivery work.
//!
//! This is a scratch integration candidate for src-tauri/src/scheduler/harness.rs.
//! SQLite owns immutable admission; the existing SDK/tracker owns wire effects
//! and terminal reduction. No renderer timer or upstream Schedule service runs.

use crate::dsh_sdk::{DshManager, HarnessScheduleRuntime};
use crate::harness_schedule_planner::PlannerControl;
use crate::harness_schedule_service::{validate_harness_dispatch_record, HarnessScheduleService};
use crate::harness_schedule_types::*;
use crate::memory::db::Database;
use crate::memory::harness_schedules::HarnessDueCursor;
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashSet};
use std::future::Future;
use std::pin::Pin;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;
use tauri::Emitter;
use tauri_plugin_notification::NotificationExt;
use tokio::sync::{oneshot, Notify, OwnedSemaphorePermit, Semaphore};
use tokio::task::JoinHandle;

#[cfg(all(test, windows))]
#[path = "../harness_schedule_engine_matrix_live_tests.rs"]
mod engine_matrix;

const MAX_JOBS: usize = 64;
const SCAN_PAGE: usize = 16;
const OUTPUT_PAGE: usize = 16;
const MAX_TIME_MS: i64 = 253_402_300_799_999;
const CANCELLED: &str = "Harness schedule admission was stopped; reload before another Run.";
const STORAGE: &str = "Harness schedule storage could not be read safely.";
const CLOSED: &str = "Harness schedule delivery is shut down; restart FRIDAY.";
const UUID_WIDTH: &str = "00000000-0000-7000-8000-000000000000";

struct OwnedJob {
    control: Arc<PlannerControl>,
    join: JoinHandle<()>,
}

#[derive(Default)]
struct RunnerState {
    epoch: u64,
    next_job: u64,
    joining: bool,
    closed: bool,
    faulted: bool,
    scan_after: Option<HarnessDueCursor>,
    pump_id: Option<u64>,
    output_id: Option<u64>,
    jobs: BTreeMap<u64, OwnedJob>,
    joiner: Option<JoinHandle<()>>,
}

#[derive(Default)]
struct Lifecycle {
    state: Mutex<RunnerState>,
    changed: Notify,
}

impl Lifecycle {
    fn state(&self) -> MutexGuard<'_, RunnerState> {
        // Preserve every retained owner even after a panic poisoned the lock.
        match self.state.lock() {
            Ok(state) => state,
            Err(poison) => {
                let mut state = poison.into_inner();
                state.faulted = true;
                state
            }
        }
    }
}

/// Native-only epoch ticket. Stop and the SDK's short reserve/BeforeRpc commits
/// share this mutex. The closure must be synchronous and must never await.
#[derive(Clone)]
pub(crate) struct HarnessScheduleAdmission {
    lifecycle: Arc<Lifecycle>,
    control: Arc<PlannerControl>,
    epoch: u64,
}

impl HarnessScheduleAdmission {
    pub(crate) fn check(&self) -> Result<(), String> {
        self.commit(|| Ok(()))
    }

    pub(crate) fn commit<T>(&self, write: impl FnOnce() -> Result<T, String>) -> Result<T, String> {
        let state = self.lifecycle.state();
        if state.closed
            || state.joining
            || state.faulted
            || state.epoch != self.epoch
            || self.control.check().is_err()
        {
            return Err(CANCELLED.into());
        }
        write()
    }

    async fn cancelled(&self) {
        loop {
            let changed = self.lifecycle.changed.notified();
            tokio::pin!(changed);
            changed.as_mut().enable();
            if self.check().is_err() {
                return;
            }
            changed.await;
        }
    }

    #[cfg(test)]
    pub(crate) fn test_ticket() -> Self {
        Self {
            lifecycle: Arc::new(Lifecycle::default()),
            control: Arc::new(PlannerControl::new()),
            epoch: 0,
        }
    }

    #[cfg(test)]
    pub(crate) fn test_seal(&self) {
        let mut state = self.lifecycle.state();
        state.joining = true;
        state.epoch = state.epoch.checked_add(1).expect("Fixture epoch");
        self.control.cancel();
        drop(state);
        self.lifecycle.changed.notify_waiters();
    }
}

type BridgeFuture<'a, T> = Pin<Box<dyn Future<Output = Result<T, String>> + Send + 'a>>;

trait Bridge: Send + Sync + 'static {
    type Runtime: Clone + Send + Sync + 'static;
    fn now(&self) -> Result<i64, String>;
    fn validate(&self, db: &Database, record: &HarnessScheduleRecord) -> Result<(), String>;
    fn resolve<'a>(
        &'a self,
        record: HarnessScheduleRecord,
        at_ms: i64,
        control: Arc<PlannerControl>,
    ) -> BridgeFuture<'a, HarnessOccurrenceDecision>;
    fn capture<'a>(
        &'a self,
        context: &'a HarnessScheduleContext,
        start_when_idle: bool,
        admission: &'a HarnessScheduleAdmission,
    ) -> BridgeFuture<'a, Self::Runtime>;
    fn idle(
        &self,
        runtime: &Self::Runtime,
        target: Option<&HarnessSessionTarget>,
    ) -> Result<bool, String>;
    fn dispatch<'a>(
        &'a self,
        runtime: &'a Self::Runtime,
        keys: &'a [HarnessAttemptKey],
        admission: &'a HarnessScheduleAdmission,
    ) -> BridgeFuture<'a, ()>;
    fn output(&self, run: &HarnessScheduleRun) -> Result<(), String>;
    /// Optional, content-free cue after the output receipt is durably delivered.
    /// Failure must never change notification or execution ownership.
    fn reveal_output(&self, _run: &HarnessScheduleRun) -> Result<(), String> {
        Ok(())
    }
}

struct NativeBridge {
    service: HarnessScheduleService,
    dsh: DshManager,
    app: tauri::AppHandle,
}

impl Bridge for NativeBridge {
    type Runtime = HarnessScheduleRuntime;
    fn now(&self) -> Result<i64, String> {
        checked_time(chrono::Utc::now().timestamp_millis())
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
        start_when_idle: bool,
        admission: &'a HarnessScheduleAdmission,
    ) -> BridgeFuture<'a, Self::Runtime> {
        // The root-owned helper implements FRIDAY's explicit native startup
        // policy. It never downloads, installs, switches, or replaces a runtime.
        Box::pin(
            self.dsh
                .prepare_schedule_runtime(&self.app, context, start_when_idle, admission),
        )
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
        Box::pin(async move {
            self.dsh
                .dispatch_schedule(runtime, keys, admission)
                .await
                .map(|_| ())
        })
    }
    fn output(&self, run: &HarnessScheduleRun) -> Result<(), String> {
        self.app
            .notification()
            .builder()
            .title("Harness schedule")
            .body(format!("{}: {}", run.definition.title, output_label(run)))
            .show()
            .map_err(|_| "Harness schedule notification failed.".into())
    }
    fn reveal_output(&self, _run: &HarnessScheduleRun) -> Result<(), String> {
        self.app
            .emit_to("notch", "friday:reveal-notch", serde_json::json!({}))
            .map_err(|_| "Optional command island cue unavailable.".into())
    }
}

struct EngineInner<B: Bridge> {
    db: Arc<Mutex<Database>>,
    bridge: B,
    lifecycle: Arc<Lifecycle>,
    submission: Arc<Semaphore>,
}
struct Engine<B: Bridge> {
    inner: Arc<EngineInner<B>>,
}
impl<B: Bridge> Clone for Engine<B> {
    fn clone(&self) -> Self {
        Self {
            inner: self.inner.clone(),
        }
    }
}

#[derive(Clone)]
pub(crate) struct HarnessScheduleManager {
    engine: Engine<NativeBridge>,
}

impl HarnessScheduleManager {
    pub(crate) fn new(
        db: Arc<Mutex<Database>>,
        service: HarnessScheduleService,
        dsh: DshManager,
        app: tauri::AppHandle,
    ) -> Self {
        Self {
            engine: Engine::new(db, NativeBridge { service, dsh, app }),
        }
    }
    pub(crate) fn start(&self) -> Result<(), String> {
        self.engine.start()
    }
    pub(crate) fn wake(&self) {
        self.engine.inner.lifecycle.changed.notify_one();
    }
    pub(crate) fn begin_stop(&self) -> Result<(), String> {
        self.engine.begin_stop()
    }
    pub(crate) async fn cancel_all_and_join(&self) -> Result<(), String> {
        self.engine.cancel_all_and_join().await
    }
    /// Wait for the original synchronously sealed Stop without opening a new
    /// epoch when an empty owner set has already finished joining.
    pub(crate) async fn wait_for_delivery_join(&self) -> Result<(), String> {
        self.engine.wait_join().await
    }
    pub(crate) async fn shutdown_and_join(&self) -> Result<(), String> {
        self.engine.shutdown_and_join().await
    }
    pub(crate) async fn run_manual(
        &self,
        id: String,
        expected_revision: i64,
        request_id: String,
    ) -> Result<HarnessScheduleClaimResult, String> {
        self.engine
            .run_manual(id, expected_revision, request_id)
            .await
    }
}

#[derive(Clone)]
struct Candidate {
    record: HarnessScheduleRecord,
    target: Option<HarnessSessionTarget>,
}
#[derive(Clone)]
struct Planned {
    candidate: Candidate,
    decision: HarnessOccurrenceDecision,
}

impl<B: Bridge> Engine<B> {
    fn new(db: Arc<Mutex<Database>>, bridge: B) -> Self {
        Self {
            inner: Arc::new(EngineInner {
                db,
                bridge,
                lifecycle: Arc::new(Lifecycle::default()),
                submission: Arc::new(Semaphore::new(1)),
            }),
        }
    }
    fn database(&self) -> Result<MutexGuard<'_, Database>, String> {
        self.inner.db.lock().map_err(|_| STORAGE.into())
    }
    fn ticket(
        &self,
        state: &RunnerState,
        control: Arc<PlannerControl>,
    ) -> Result<HarnessScheduleAdmission, String> {
        if state.closed {
            return Err(CLOSED.into());
        }
        if state.joining || state.faulted {
            return Err(CANCELLED.into());
        }
        Ok(HarnessScheduleAdmission {
            lifecycle: self.inner.lifecycle.clone(),
            control,
            epoch: state.epoch,
        })
    }
    fn job_id(state: &mut RunnerState) -> Result<u64, String> {
        if state.jobs.len() >= MAX_JOBS {
            return Err("Too many Harness schedule requests; wait for delivery cleanup.".into());
        }
        state.next_job = state
            .next_job
            .checked_add(1)
            .ok_or("Harness schedule owner identity exhausted; restart FRIDAY.")?;
        Ok(state.next_job)
    }
    fn start(&self) -> Result<(), String> {
        let mut state = self.inner.lifecycle.state();
        if state.closed {
            return Err(CLOSED.into());
        }
        if state.faulted {
            return Err(
                "A Harness schedule owner failed; inspect history and restart FRIDAY.".into(),
            );
        }
        if state.joining {
            return Err(CANCELLED.into());
        }
        for id in [state.pump_id, state.output_id].into_iter().flatten() {
            if state.jobs.get(&id).is_none_or(|job| job.join.is_finished()) {
                state.faulted = true;
                return Err(
                    "A Harness schedule clock stopped unexpectedly; restart FRIDAY.".into(),
                );
            }
        }
        let needed = usize::from(state.pump_id.is_none()) + usize::from(state.output_id.is_none());
        if state.jobs.len().saturating_add(needed) > MAX_JOBS
            || state.next_job.checked_add(needed as u64).is_none()
        {
            return Err(
                "Harness schedule clock cannot acquire both retained owners; wait for cleanup."
                    .into(),
            );
        }
        for output in [false, true] {
            let slot = if output {
                state.output_id
            } else {
                state.pump_id
            };
            if slot.is_some() {
                continue;
            }
            let control = Arc::new(PlannerControl::new());
            let admission = self.ticket(&state, control.clone())?;
            let id = Self::job_id(&mut state)?;
            let engine = self.clone();
            let join = tokio::spawn(async move {
                if output {
                    engine.output_loop(admission).await;
                } else {
                    engine.pump(admission).await;
                }
            });
            state.jobs.insert(id, OwnedJob { control, join });
            if output {
                state.output_id = Some(id);
            } else {
                state.pump_id = Some(id);
            }
        }
        Ok(())
    }
    fn begin_stop(&self) -> Result<(), String> {
        let mut state = self.inner.lifecycle.state();
        if state.joining {
            return Ok(());
        }
        if let Some(next) = state.epoch.checked_add(1) {
            state.epoch = next;
        } else {
            state.closed = true;
            state.faulted = true;
        }
        state.joining = true;
        state.pump_id = None;
        state.output_id = None;
        let jobs = std::mem::take(&mut state.jobs);
        for job in jobs.values() {
            job.control.cancel();
        }
        let engine = self.clone();
        // Native window callbacks have no entered Tokio runtime. Keep the seal
        // synchronous and retain its cleanup owner on the process runtime.
        state.joiner = Some(tauri::async_runtime::handle().inner().spawn(async move {
            let mut failed = false;
            for (_, job) in jobs {
                if job.join.await.is_err() {
                    failed = true;
                }
            }
            {
                let mut state = engine.inner.lifecycle.state();
                state.faulted |= failed;
                state.joining = false;
            }
            // Root reopens the clock explicitly only after typed bulk pause
            // succeeded. Failed pause must never silently restart timed work.
            engine.inner.lifecycle.changed.notify_waiters();
        }));
        drop(state);
        self.inner.lifecycle.changed.notify_waiters();
        Ok(())
    }
    async fn wait_join(&self) -> Result<(), String> {
        loop {
            let changed = self.inner.lifecycle.changed.notified();
            tokio::pin!(changed);
            changed.as_mut().enable();
            {
                let state = self.inner.lifecycle.state();
                if !state.joining {
                    return if state.faulted {
                        Err(
                            "A Harness schedule owner failed during cleanup; inspect history."
                                .into(),
                        )
                    } else {
                        Ok(())
                    };
                }
            }
            changed.await;
        }
    }
    async fn cancel_all_and_join(&self) -> Result<(), String> {
        self.begin_stop()?;
        self.wait_join().await
    }
    async fn shutdown_and_join(&self) -> Result<(), String> {
        {
            let mut state = self.inner.lifecycle.state();
            state.closed = true;
        }
        self.begin_stop()?;
        self.wait_join().await
    }
    async fn reap_finished(&self) -> Result<(), String> {
        let jobs = {
            let mut state = self.inner.lifecycle.state();
            let ids: Vec<_> = state
                .jobs
                .iter()
                .filter(|(id, job)| {
                    Some(**id) != state.pump_id
                        && Some(**id) != state.output_id
                        && job.join.is_finished()
                })
                .map(|(id, _)| *id)
                .collect();
            ids.into_iter()
                .filter_map(|id| state.jobs.remove(&id))
                .collect::<Vec<_>>()
        };
        for job in jobs {
            if job.join.await.is_err() {
                self.inner.lifecycle.state().faulted = true;
                return Err("A retained Harness schedule request failed; inspect history.".into());
            }
        }
        Ok(())
    }
    async fn acquire(
        &self,
        admission: &HarnessScheduleAdmission,
    ) -> Result<OwnedSemaphorePermit, String> {
        admission.check()?;
        tokio::select! {
            result = self.inner.submission.clone().acquire_owned() => { let permit = result.map_err(|_| CANCELLED.to_string())?; admission.check()?; Ok(permit) },
            _ = admission.cancelled() => Err(CANCELLED.into()),
        }
    }
    async fn run_manual(
        &self,
        id: String,
        revision: i64,
        request: String,
    ) -> Result<HarnessScheduleClaimResult, String> {
        // This identity read is deliberately before epoch, definition, runtime,
        // enabled state, active pointer, floor, or queue availability checks.
        if let Some(receipt) = self
            .database()?
            .get_harness_manual_request(&id, revision, &request)
            .map_err(|error| error.to_string())?
        {
            return Ok(receipt);
        }
        self.reap_finished().await?;
        let (sender, receiver) = oneshot::channel();
        {
            let mut state = self.inner.lifecycle.state();
            let control = Arc::new(PlannerControl::new());
            let admission = self.ticket(&state, control.clone())?;
            let job_id = Self::job_id(&mut state)?;
            let engine = self.clone();
            let join = tokio::spawn(async move {
                let result = engine
                    .admit_manual(&id, revision, &request, &admission)
                    .await;
                match result {
                    Ok((receipt, dispatch)) => {
                        let _ = sender.send(Ok(receipt));
                        if let Some((runtime, keys, _permit)) = dispatch {
                            engine.deliver(&runtime, &keys, &admission).await;
                        }
                    }
                    Err(error) => {
                        let _ = sender.send(Err(error));
                    }
                }
                engine.inner.lifecycle.changed.notify_waiters();
            });
            state.jobs.insert(job_id, OwnedJob { control, join });
        }
        receiver.await.map_err(|_| {
            "Manual Run did not return a safe receipt; retry this same UUID.".to_string()
        })?
    }
    async fn admit_manual(
        &self,
        id: &str,
        revision: i64,
        request: &str,
        admission: &HarnessScheduleAdmission,
    ) -> Result<
        (
            HarnessScheduleClaimResult,
            Option<(B::Runtime, Vec<HarnessAttemptKey>, OwnedSemaphorePermit)>,
        ),
        String,
    > {
        let permit = self.acquire(admission).await?;
        let candidate = {
            let db = self.database()?;
            if let Some(receipt) = db
                .get_harness_manual_request(id, revision, request)
                .map_err(|error| error.to_string())?
            {
                return Ok((receipt, None));
            }
            let record = db
                .get_harness_schedule(id)
                .map_err(|error| error.to_string())?
                .ok_or("Harness schedule no longer exists.")?;
            if record.revision != revision {
                return Err("Harness schedule changed; reload before a fresh Run.".into());
            }
            self.inner.bridge.validate(&db, &record)?;
            let target = db
                .effective_harness_schedule_target(id, revision, record.destination_generation)
                .map_err(|error| error.to_string())?;
            Candidate { record, target }
        };
        let runtime = self
            .inner
            .bridge
            .capture(
                context(&candidate.record.definition.destination),
                candidate.record.definition.start_when_idle,
                admission,
            )
            .await?;
        admission.check()?;
        if !self
            .inner
            .bridge
            .idle(&runtime, candidate.target.as_ref())?
        {
            return Err("Harness destination is busy; wait for its owned turn to settle.".into());
        }
        let accepted = self.inner.bridge.now()?;
        let receipt = admission.commit(|| {
            let db = self.database()?;
            // A concurrent stable retry may have won before native preflight.
            if let Some(receipt) = db
                .get_harness_manual_request(id, revision, request)
                .map_err(|error| error.to_string())?
            {
                return Ok(receipt);
            }
            self.inner.bridge.validate(&db, &candidate.record)?;
            db.claim_harness_manual_request(id, revision, request, accepted)
                .map_err(|error| error.to_string())
        })?;
        if receipt.duplicate {
            return Ok((receipt, None));
        }
        let keys = receipt.runs.iter().map(|run| run.key.clone()).collect();
        Ok((receipt, Some((runtime, keys, permit))))
    }
    async fn pump(&self, admission: HarnessScheduleAdmission) {
        loop {
            if admission.check().is_err() {
                return;
            }
            if self.reap_finished().await.is_err() {
                return;
            }
            if self.tick(&admission).await.is_err() && admission.check().is_ok() {
                tracing::warn!(
                    code = "harness_schedule_scan_failed",
                    "Harness schedule scan could not finish safely"
                );
            }
            tokio::select! {
                _ = tokio::time::sleep(Duration::from_secs(1)) => {},
                _ = self.inner.lifecycle.changed.notified() => {},
                _ = admission.cancelled() => return,
            }
        }
    }
    async fn tick(&self, admission: &HarnessScheduleAdmission) -> Result<(), String> {
        admission.check()?;
        let scan_at = self.inner.bridge.now()?;
        let after = self.inner.lifecycle.state().scan_after.clone();
        let page = self
            .database()?
            .list_due_harness_schedules(scan_at, after.as_ref(), SCAN_PAGE)
            .map_err(|error| error.to_string())?;
        for diagnostic in &page.diagnostics {
            tracing::warn!(code = diagnostic.code, automation_id = %diagnostic.cursor.automation_id, "Harness due row requires native repair");
        }
        // Always advance by raw examined keys, including invalid-only pages.
        // A terminal page wraps on the next wake; blocked rows never pin it.
        {
            let mut state = self.inner.lifecycle.state();
            if state.closed
                || state.joining
                || state.faulted
                || state.epoch != admission.epoch
                || admission.control.check().is_err()
            {
                return Err(CANCELLED.into());
            }
            state.scan_after = page.next.clone();
        }
        let mut candidates = Vec::new();
        for record in page.items {
            let target = {
                let db = self.database()?;
                if self.inner.bridge.validate(&db, &record).is_err() {
                    drop(db);
                    self.blocked(&record, "definition_unavailable", admission)?;
                    continue;
                }
                db.effective_harness_schedule_target(
                    &record.id,
                    record.revision,
                    record.destination_generation,
                )
            };
            match target {
                Ok(target) => candidates.push(Candidate { record, target }),
                Err(_) => self.blocked(&record, "target_unavailable", admission)?,
            }
        }
        let mut handled = HashSet::new();
        for first in &candidates {
            if !handled.insert(first.record.id.clone()) {
                continue;
            }
            let mut group = vec![first.clone()];
            if groupable(first) {
                for candidate in &candidates {
                    if !handled.contains(&candidate.record.id) && same_group(first, candidate) {
                        handled.insert(candidate.record.id.clone());
                        group.push(candidate.clone());
                    }
                }
            }
            if self.due_group(group.clone(), admission).await.is_err() {
                admission.check()?;
                for candidate in group {
                    self.blocked(&candidate.record, "dispatch_unavailable", admission)?;
                }
            }
        }
        Ok(())
    }
    fn blocked(
        &self,
        record: &HarnessScheduleRecord,
        code: &str,
        admission: &HarnessScheduleAdmission,
    ) -> Result<(), String> {
        admission.commit(|| {
            self.database()?
                .set_harness_schedule_blocked(record, Some(code))
                .map(|_| ())
                .map_err(|error| error.to_string())
        })
    }
    async fn due_group(
        &self,
        candidates: Vec<Candidate>,
        admission: &HarnessScheduleAdmission,
    ) -> Result<(), String> {
        let first = candidates.first().ok_or("Harness due group is empty.")?;
        let Ok(_permit) = self.inner.submission.clone().try_acquire_owned() else {
            for candidate in &candidates {
                self.blocked(&candidate.record, "submission_busy", admission)?;
            }
            return Ok(());
        };
        let runtime = match self
            .inner
            .bridge
            .capture(
                context(&first.record.definition.destination),
                candidates
                    .iter()
                    .any(|candidate| candidate.record.definition.start_when_idle),
                admission,
            )
            .await
        {
            Ok(runtime) => runtime,
            Err(_) => {
                for candidate in &candidates {
                    self.blocked(&candidate.record, "runtime_unavailable", admission)?;
                }
                return Ok(());
            }
        };
        admission.check()?;
        if !self.inner.bridge.idle(&runtime, first.target.as_ref())? {
            for candidate in &candidates {
                self.blocked(&candidate.record, "target_busy", admission)?;
            }
            return Ok(());
        }
        let mut accepted = self.inner.bridge.now()?;
        let mut planned = self.plan(&candidates, accepted, admission).await?;
        if planned.is_empty() {
            return Ok(());
        }
        // If async preparation crossed another recurrence boundary, resolve
        // once again at one fresh shared acceptance instant. Never improvise
        // arithmetic or consume a decision still stale after the second pass.
        let fresh = self.inner.bridge.now()?;
        if planned
            .iter()
            .any(|item| item.decision.next_due_ms.is_some_and(|next| next <= fresh))
        {
            accepted = fresh;
            let retained: Vec<_> = planned.iter().map(|item| item.candidate.clone()).collect();
            planned = self.plan(&retained, accepted, admission).await?;
            let checked = self.inner.bridge.now()?;
            if planned.iter().any(|item| {
                item.decision
                    .next_due_ms
                    .is_some_and(|next| next <= checked)
            }) {
                for item in planned {
                    self.blocked(&item.candidate.record, "planner_window_elapsed", admission)?;
                }
                return Ok(());
            }
        }
        for chunk in split_frames(planned, accepted)? {
            admission.check()?;
            if !self
                .inner
                .bridge
                .idle(&runtime, chunk[0].candidate.target.as_ref())?
            {
                break;
            }
            let requests: Vec<_> = chunk
                .iter()
                .map(|item| HarnessScheduleClaim {
                    automation_id: item.candidate.record.id.clone(),
                    expected_revision: item.candidate.record.revision,
                    expected_last_attempt_id: item.candidate.record.last_attempt_id.clone(),
                    trigger: HarnessScheduleTrigger::Scheduled {
                        decision: item.decision.clone(),
                    },
                    accepted_at_ms: accepted,
                })
                .collect();
            let receipt = admission.commit(|| {
                let db = self.database()?;
                for item in &chunk {
                    self.inner.bridge.validate(&db, &item.candidate.record)?;
                }
                db.claim_harness_schedule_group(&requests)
                    .map_err(|error| error.to_string())
            });
            match receipt {
                Ok(receipt) if !receipt.duplicate => {
                    let keys: Vec<_> = receipt.runs.iter().map(|run| run.key.clone()).collect();
                    self.deliver(&runtime, &keys, admission).await;
                }
                Ok(_) => {}
                Err(_) => {
                    for item in &chunk {
                        self.blocked(&item.candidate.record, "admission_deferred", admission)?;
                    }
                }
            }
        }
        Ok(())
    }
    async fn plan(
        &self,
        candidates: &[Candidate],
        accepted: i64,
        admission: &HarnessScheduleAdmission,
    ) -> Result<Vec<Planned>, String> {
        let mut result = Vec::new();
        for candidate in candidates {
            admission.check()?;
            match self
                .inner
                .bridge
                .resolve(
                    candidate.record.clone(),
                    accepted,
                    admission.control.clone(),
                )
                .await
            {
                Ok(decision) => result.push(Planned {
                    candidate: candidate.clone(),
                    decision,
                }),
                Err(_) => self.blocked(&candidate.record, "planner_unavailable", admission)?,
            }
        }
        Ok(result)
    }
    async fn deliver(
        &self,
        runtime: &B::Runtime,
        keys: &[HarnessAttemptKey],
        admission: &HarnessScheduleAdmission,
    ) {
        let result = match admission.check() {
            Ok(()) => self.inner.bridge.dispatch(runtime, keys, admission).await,
            Err(error) => Err(error),
        };
        if result.is_err() {
            // Only this proof-bearing store API may settle after failed reserve.
            // If the tracker already acquired a lease or any effect marker, it
            // refuses and ownership remains with that exact turn. Never replay.
            if let Ok(now) = self.inner.bridge.now() {
                if let Ok(db) = self.database() {
                    let _ = db.settle_harness_claim_before_reservation(
                        keys,
                        "dispatch_before_reservation",
                        now,
                    );
                }
            }
        }
        self.inner.lifecycle.changed.notify_one();
    }
    async fn output_loop(&self, admission: HarnessScheduleAdmission) {
        let mut maintenance_at = None;
        loop {
            if admission.check().is_err() {
                return;
            }
            if self.drain_outputs(&admission, &mut maintenance_at).is_err()
                && admission.check().is_ok()
            {
                tracing::warn!(
                    code = "harness_schedule_output_failed",
                    "Harness schedule notification maintenance requires retry"
                );
            }
            tokio::select! {
                _ = tokio::time::sleep(Duration::from_secs(30)) => {},
                _ = self.inner.lifecycle.changed.notified() => {},
                _ = admission.cancelled() => return,
            }
        }
    }
    fn drain_outputs(
        &self,
        admission: &HarnessScheduleAdmission,
        maintenance_at: &mut Option<i64>,
    ) -> Result<(), String> {
        let now = self.inner.bridge.now()?;
        let outputs = self
            .database()?
            .pending_harness_schedule_outputs(OUTPUT_PAGE)
            .map_err(|error| error.to_string())?;
        for run in outputs {
            admission.check()?;
            let delivered = self.inner.bridge.output(&run).is_ok();
            self.database()?
                .record_harness_schedule_output(
                    &run.key,
                    delivered,
                    (!delivered).then_some("notification_failed"),
                    now,
                )
                .map_err(|error| error.to_string())?;
            if delivered {
                // The durable outbox will not offer this output again. A missed
                // optional cue is safer than replaying a completed notification.
                let _ = self.inner.bridge.reveal_output(&run);
            }
        }
        if maintenance_at.is_none_or(|at| now.saturating_sub(at) >= 60_000) {
            admission.check()?;
            self.database()?
                .prune_harness_schedule_history(now, HarnessHistoryRetention::default())
                .map_err(|error| error.to_string())?;
            *maintenance_at = Some(now);
        }
        Ok(())
    }
}

fn checked_time(value: i64) -> Result<i64, String> {
    if (0..=MAX_TIME_MS).contains(&value) {
        Ok(value)
    } else {
        Err("Set the native clock within supported schedule dates.".into())
    }
}
fn context(destination: &HarnessDestination) -> &HarnessScheduleContext {
    match destination {
        HarnessDestination::Session { target } => &target.context,
        HarnessDestination::NewOnce { create } | HarnessDestination::New { create } => {
            &create.context
        }
    }
}
fn groupable(candidate: &Candidate) -> bool {
    candidate.record.definition.timing.recurring()
        && candidate.target.is_some()
        && !matches!(
            &candidate.record.definition.destination,
            HarnessDestination::New { .. }
        )
}
fn same_group(first: &Candidate, other: &Candidate) -> bool {
    groupable(first) && groupable(other) && first.target == other.target
}

/// Sizing only: these fixed-width UUIDs never escape into storage or dispatch.
/// The store mints UUID v7 identities with the same 36-byte JSON representation.
/// Calling the actual pure framing code accounts for escaping and all metadata.
fn frame_fits(items: &[Planned], at_ms: i64) -> Result<(), String> {
    let first = items.first().ok_or("Harness frame is empty.")?;
    let target = match &first.candidate.target {
        Some(target) => target.clone(),
        None if items.len() == 1 => HarnessSessionTarget {
            session_id: UUID_WIDTH.into(),
            sdk_session_id: UUID_WIDTH.into(),
            context: context(&first.candidate.record.definition.destination).clone(),
        },
        None => return Err("A grouped Harness target must already be resolved.".into()),
    };
    let group = (items.len() > 1).then(|| UUID_WIDTH.to_string());
    let runs: Result<Vec<_>, String> = items
        .iter()
        .enumerate()
        .map(|(index, item)| {
            let definition = item.candidate.record.definition.clone();
            let snapshot = serde_json::to_vec(&definition)
                .map_err(|_| "Harness definition could not be framed safely.".to_string())?;
            Ok(HarnessScheduleRun {
                key: HarnessAttemptKey {
                    attempt_id: format!("00000000-0000-7000-8000-{index:012}"),
                    automation_id: item.candidate.record.id.clone(),
                    definition_revision: item.candidate.record.revision,
                    snapshot_sha256: format!("{:x}", Sha256::digest(snapshot)),
                },
                definition,
                destination_generation: item.candidate.record.destination_generation,
                trigger: HarnessScheduleTrigger::Scheduled {
                    decision: item.decision.clone(),
                },
                accepted_at_ms: at_ms,
                target: target.clone(),
                delivery_group_id: group.clone(),
                lease_id: None,
                delivery: HarnessDeliveryState::NotSubmitted,
                turn: HarnessTurnState::Submitting,
                cleanup: HarnessCleanupState::NotRequested,
                notification: HarnessNotificationState::Pending,
                runtime_owner: None,
                friday_turn_id: None,
                sdk_message_id: None,
                sdk_turn: None,
                stop_requested_at_ms: None,
                finished_at_ms: None,
                code: None,
            })
        })
        .collect();
    crate::harness_schedule_dispatch::prepare(&runs?).map(|_| ())
}
fn split_frames(items: Vec<Planned>, accepted: i64) -> Result<Vec<Vec<Planned>>, String> {
    let mut groups: Vec<Vec<Planned>> = Vec::new();
    let mut current = Vec::new();
    for item in items {
        if item.candidate.target.is_none() {
            frame_fits(std::slice::from_ref(&item), accepted)?;
            if !current.is_empty() {
                groups.push(std::mem::take(&mut current));
            }
            groups.push(vec![item]);
            continue;
        }
        let mut proposed = current.clone();
        proposed.push(item.clone());
        if frame_fits(&proposed, accepted).is_ok() {
            current = proposed;
            continue;
        }
        if current.is_empty() {
            return Err("A saved Harness prompt exceeds the exact dispatch frame limit.".into());
        }
        groups.push(std::mem::take(&mut current));
        frame_fits(std::slice::from_ref(&item), accepted)?;
        current.push(item);
    }
    if !current.is_empty() {
        groups.push(current);
    }
    Ok(groups)
}
fn output_label(run: &HarnessScheduleRun) -> &'static str {
    if run.delivery == HarnessDeliveryState::Uncertain || run.turn == HarnessTurnState::Unknown {
        return "Delivery or outcome is uncertain. Review history before another Run.";
    }
    match run.turn {
        HarnessTurnState::Completed => "AI turn completed. Review its result and action history.",
        HarnessTurnState::Failed => "AI turn failed. Review its saved result.",
        HarnessTurnState::Interrupted => "AI turn interrupted. Review cleanup in history.",
        HarnessTurnState::AwaitingReview => "Review is required in the saved conversation.",
        HarnessTurnState::AwaitingInput => "Input is required in the saved conversation.",
        HarnessTurnState::Submitting => "Submission is in progress; delivery is not confirmed.",
        HarnessTurnState::Queued => "Delivery acknowledged; the AI turn is queued.",
        HarnessTurnState::Running => "The AI turn is working.",
        HarnessTurnState::Unknown => "Outcome is unknown. Review history.",
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::memory::dsh_sessions::{DshSessionRecord, DshSessionStatus};
    use rusqlite::params;
    use serde_json::json;
    use std::sync::atomic::{AtomicBool, AtomicI64, AtomicUsize, Ordering};

    struct FakeState {
        now: AtomicI64,
        available: AtomicBool,
        idle: AtomicBool,
        fail_dispatch: AtomicBool,
        hold_capture: AtomicBool,
        capture_entered: Notify,
        dispatched: Mutex<Vec<Vec<HarnessAttemptKey>>>,
        output_count: AtomicUsize,
        output_fails: AtomicBool,
        output_cues: Mutex<Vec<(HarnessAttemptKey, HarnessNotificationState)>>,
        output_cue_fails: AtomicBool,
    }
    #[derive(Clone)]
    struct FakeBridge {
        state: Arc<FakeState>,
        database: Arc<Mutex<Database>>,
    }
    impl FakeBridge {
        fn new(database: Arc<Mutex<Database>>) -> Self {
            Self {
                state: Arc::new(FakeState {
                    now: AtomicI64::new(1000),
                    available: AtomicBool::new(true),
                    idle: AtomicBool::new(true),
                    fail_dispatch: AtomicBool::new(false),
                    hold_capture: AtomicBool::new(false),
                    capture_entered: Notify::new(),
                    dispatched: Mutex::new(Vec::new()),
                    output_count: AtomicUsize::new(0),
                    output_fails: AtomicBool::new(false),
                    output_cues: Mutex::new(Vec::new()),
                    output_cue_fails: AtomicBool::new(false),
                }),
                database,
            }
        }
    }
    impl Bridge for FakeBridge {
        type Runtime = HarnessScheduleContext;
        fn now(&self) -> Result<i64, String> {
            checked_time(self.state.now.load(Ordering::SeqCst))
        }
        fn validate(&self, db: &Database, record: &HarnessScheduleRecord) -> Result<(), String> {
            let current = db
                .get_harness_schedule(&record.id)
                .map_err(|error| error.to_string())?;
            if current.as_ref() != Some(record) || record.active_attempt_id.is_some() {
                return Err("Changed fixture snapshot".into());
            }
            Ok(())
        }
        fn resolve<'a>(
            &'a self,
            record: HarnessScheduleRecord,
            at_ms: i64,
            control: Arc<PlannerControl>,
        ) -> BridgeFuture<'a, HarnessOccurrenceDecision> {
            Box::pin(async move {
                control.check().map_err(|error| error.to_string())?;
                let due = record.next_due_ms.ok_or("Fixture has no due cursor")?;
                // Fake boundary only: these tests exercise orchestration, not
                // recurrence mathematics or pinned planner compatibility.
                Ok(HarnessOccurrenceDecision {
                    original_due_ms: due,
                    occurrence_at_ms: at_ms,
                    next_due_ms: record
                        .definition
                        .timing
                        .recurring()
                        .then_some(at_ms + 60_000),
                    coalesced_count: None,
                })
            })
        }
        fn capture<'a>(
            &'a self,
            context: &'a HarnessScheduleContext,
            _start_when_idle: bool,
            admission: &'a HarnessScheduleAdmission,
        ) -> BridgeFuture<'a, Self::Runtime> {
            Box::pin(async move {
                admission.check()?;
                self.state.capture_entered.notify_one();
                if self.state.hold_capture.load(Ordering::SeqCst) {
                    admission.cancelled().await;
                    return Err(CANCELLED.into());
                }
                if !self.state.available.load(Ordering::SeqCst)
                    || context.provider == "blocked-provider"
                {
                    return Err("Fixture runtime unavailable".into());
                }
                Ok(context.clone())
            })
        }
        fn idle(
            &self,
            _runtime: &Self::Runtime,
            _target: Option<&HarnessSessionTarget>,
        ) -> Result<bool, String> {
            Ok(self.state.idle.load(Ordering::SeqCst))
        }
        fn dispatch<'a>(
            &'a self,
            _runtime: &'a Self::Runtime,
            keys: &'a [HarnessAttemptKey],
            admission: &'a HarnessScheduleAdmission,
        ) -> BridgeFuture<'a, ()> {
            Box::pin(async move {
                if self.state.fail_dispatch.load(Ordering::SeqCst) {
                    return Err("Fixture failed before reservation".into());
                }
                admission.commit(|| {
                    self.state
                        .dispatched
                        .lock()
                        .expect("Fixture calls")
                        .push(keys.to_vec());
                    Ok(())
                })
            })
        }
        fn output(&self, _run: &HarnessScheduleRun) -> Result<(), String> {
            self.state.output_count.fetch_add(1, Ordering::SeqCst);
            if self.state.output_fails.load(Ordering::SeqCst) {
                Err("Fixture output failed".into())
            } else {
                Ok(())
            }
        }
        fn reveal_output(&self, run: &HarnessScheduleRun) -> Result<(), String> {
            // Observe storage inside the callback: checking only after drain
            // returns would not detect an accidental cue-before-commit order.
            let notification = self
                .database
                .lock()
                .expect("Cue database")
                .get_harness_schedule_attempt(&run.key)
                .expect("Exact cue receipt")
                .notification;
            self.state
                .output_cues
                .lock()
                .expect("Cue observations")
                .push((run.key.clone(), notification));
            if self.state.output_cue_fails.load(Ordering::SeqCst) {
                Err("Fixture cue unavailable".into())
            } else {
                Ok(())
            }
        }
    }
    fn fixture() -> (Engine<FakeBridge>, FakeBridge) {
        let db = Arc::new(Mutex::new(
            Database::open_in_memory().expect("Fixture database"),
        ));
        let fake = FakeBridge::new(db.clone());
        (Engine::new(db, fake.clone()), fake)
    }
    fn ctx() -> HarnessScheduleContext {
        HarnessScheduleContext {
            runtime_config: None,
            project_id: None,
            root: None,
            profile: "sdk".into(),
            provider: "fixture-provider".into(),
            model: "fixture/model".into(),
            provider_fingerprint: "a".repeat(64),
        }
    }
    fn create() -> HarnessSessionCreateSpec {
        HarnessSessionCreateSpec {
            context: ctx(),
            agent_preset: None,
        }
    }
    fn target(db: &Database, id: &str) -> HarnessSessionTarget {
        let session = db
            .create_dsh_session(DshSessionRecord {
                runtime_config: None,
                id: id.into(),
                sdk_session_id: format!("sdk-{id}"),
                project_id: None,
                root: None,
                profile: ctx().profile,
                provider: ctx().provider,
                model: ctx().model,
                provider_fingerprint: Some(ctx().provider_fingerprint),
                name: "Fixture conversation".into(),
                status: DshSessionStatus::Created,
                created_at: 0,
                updated_at: 0,
                revision: 1,
            })
            .expect("Fixture conversation");
        HarnessSessionTarget {
            session_id: session.id,
            sdk_session_id: session.sdk_session_id,
            context: ctx(),
        }
    }
    fn save(
        db: &Database,
        id: &str,
        timing: HarnessTiming,
        destination: HarnessDestination,
    ) -> HarnessScheduleRecord {
        db.save_harness_schedule(&HarnessScheduleSave {
            id: id.into(),
            expected_revision: None,
            definition: HarnessScheduleDefinition {
                schema_version: 1,
                title: format!("Fixture {id}"),
                prompt: "Original fixture prompt".into(),
                timing,
                destination,
                planner_identity: "fixture-planner".into(),
                normalized_rule: json!({"fixture":true}),
                start_when_idle: true,
                late_policy: HarnessLatePolicy::Coalesce,
            },
            enabled: true,
            next_due_ms: Some(1000),
            at_ms: 0,
        })
        .expect("Save fixture")
    }
    fn recurring() -> HarnessTiming {
        HarnessTiming::Every { every_seconds: 60 }
    }
    fn ticket(engine: &Engine<FakeBridge>) -> HarnessScheduleAdmission {
        engine
            .ticket(
                &engine.inner.lifecycle.state(),
                Arc::new(PlannerControl::new()),
            )
            .expect("Fixture admission")
    }
    fn count(db: &Database, table: &str) -> i64 {
        assert!(["harness_schedule_runs", "dsh_sessions"].contains(&table));
        db.conn
            .query_row(&format!("SELECT count(*) FROM {table}"), [], |row| {
                row.get(0)
            })
            .expect("Fixture count")
    }

    #[test]
    fn epoch_seal_refuses_late_claim_reserve_and_before_rpc_commits() {
        let admission = HarnessScheduleAdmission::test_ticket();
        assert_eq!(admission.commit(|| Ok(7)).expect("Current epoch"), 7);
        admission.test_seal();
        let effects = AtomicUsize::new(0);
        for _ in 0..3 {
            assert!(admission
                .commit(|| {
                    effects.fetch_add(1, Ordering::SeqCst);
                    Ok(())
                })
                .is_err());
        }
        assert_eq!(effects.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn poisoned_admission_is_fail_closed_but_keeps_the_stop_owner_accessible() {
        let admission = HarnessScheduleAdmission::test_ticket();
        let panic = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let _: Result<(), String> = admission.commit(|| panic!("Fixture commit panic"));
        }));
        assert!(panic.is_err());
        assert!(admission.check().is_err());
        admission.test_seal();
        assert!(admission.commit(|| Ok(())).is_err());
    }

    #[test]
    fn an_in_progress_sync_commit_linearizes_before_stop_and_later_work_is_fenced() {
        let admission = HarnessScheduleAdmission::test_ticket();
        let (entered, entered_rx) = std::sync::mpsc::channel();
        let (release, release_rx) = std::sync::mpsc::channel();
        let worker = admission.clone();
        let owner = std::thread::spawn(move || {
            worker.commit(|| {
                entered.send(()).expect("Signal fixture entry");
                release_rx
                    .recv_timeout(Duration::from_secs(2))
                    .expect("Release fixture commit");
                Ok(11)
            })
        });
        entered_rx
            .recv_timeout(Duration::from_secs(2))
            .expect("Commit entered");
        let stopper = admission.clone();
        let stopped = std::thread::spawn(move || stopper.test_seal());
        release.send(()).expect("Release native commit");
        assert_eq!(
            owner
                .join()
                .expect("Join fixture owner")
                .expect("Committed before Stop"),
            11
        );
        stopped.join().expect("Join fixture Stop");
        assert!(admission.check().is_err());
        assert!(admission.commit(|| Ok(())).is_err());
    }

    #[test]
    fn native_event_thread_seals_delivery_and_joins_the_original_clock_owners() {
        let runtime = tokio::runtime::Builder::new_multi_thread()
            .worker_threads(1)
            .enable_all()
            .build()
            .expect("Fixture runtime");
        for started in [false, true] {
            let (engine, _) = fixture();
            let admission = ticket(&engine);
            if started {
                runtime.block_on(async { engine.start().expect("Start original clocks") });
            }
            assert_eq!(
                engine.inner.lifecycle.state().jobs.len(),
                if started { 2 } else { 0 }
            );
            assert!(tokio::runtime::Handle::try_current().is_err());

            engine.begin_stop().expect("Seal from native event thread");
            assert!(admission.commit(|| Ok(())).is_err());
            runtime.block_on(async {
                tokio::time::timeout(Duration::from_secs(2), engine.wait_join())
                    .await
                    .expect("Original clock owners settled")
                    .expect("Original clock owners joined");
                assert!(engine.inner.lifecycle.state().jobs.is_empty());
                engine.shutdown_and_join().await.expect("Terminal cleanup");
                assert!(engine.start().is_err());
            });
        }
    }

    #[tokio::test]
    async fn manual_uuid_retry_precedes_closed_epoch_missing_definition_and_runtime() {
        let (engine, fake) = fixture();
        let saved = save(
            &engine.database().expect("DB"),
            "manual",
            recurring(),
            HarnessDestination::New { create: create() },
        );
        let request = uuid::Uuid::now_v7().to_string();
        let admitted = engine
            .run_manual(saved.id.clone(), saved.revision, request.clone())
            .await
            .expect("Admit manual");
        assert!(!admitted.duplicate);
        assert_eq!(fake.state.dispatched.lock().expect("Calls").len(), 1);
        let keys: Vec<_> = admitted.runs.iter().map(|run| run.key.clone()).collect();
        {
            let db = engine.database().expect("DB");
            db.settle_harness_claim_before_reservation(&keys, "fixture_terminal", 1001)
                .expect("Settle fixture");
            assert!(db
                .delete_harness_schedule(&saved.id, saved.revision)
                .expect("Delete definition"));
        }
        fake.state.available.store(false, Ordering::SeqCst);
        engine.shutdown_and_join().await.expect("Join runner");
        let duplicate = engine
            .run_manual(saved.id, saved.revision, request)
            .await
            .expect("Retained identity wins");
        assert!(duplicate.duplicate);
        assert_eq!(duplicate.runs[0].key, admitted.runs[0].key);
        assert_eq!(fake.state.dispatched.lock().expect("Calls").len(), 1);
        assert_eq!(count(&engine.database().expect("DB"), "dsh_sessions"), 1);
    }

    #[tokio::test]
    async fn pruned_manual_identity_never_replays_or_allocates() {
        let (engine, fake) = fixture();
        let saved = save(
            &engine.database().expect("DB"),
            "pruned",
            recurring(),
            HarnessDestination::New { create: create() },
        );
        let request = uuid::Uuid::now_v7().to_string();
        let admitted = engine
            .run_manual(saved.id.clone(), saved.revision, request.clone())
            .await
            .expect("Admit manual");
        let keys = vec![admitted.runs[0].key.clone()];
        {
            let db = engine.database().expect("DB");
            db.settle_harness_claim_before_reservation(&keys, "fixture_terminal", 1001)
                .expect("Settle fixture");
            db.record_harness_schedule_output(&keys[0], true, None, 1002)
                .expect("Output delivered");
            assert_eq!(
                db.prune_harness_schedule_history(
                    172_800_001,
                    HarnessHistoryRetention {
                        days: 1,
                        records_per_schedule: 1
                    }
                )
                .expect("Prune receipt"),
                1
            );
        }
        assert!(engine
            .run_manual(saved.id, saved.revision, request)
            .await
            .is_err());
        assert_eq!(fake.state.dispatched.lock().expect("Calls").len(), 1);
        assert_eq!(count(&engine.database().expect("DB"), "dsh_sessions"), 1);
        engine.shutdown_and_join().await.expect("Join fixture");
    }

    #[tokio::test]
    async fn stop_cancels_retained_capture_before_claim_without_any_session_allocation() {
        let (engine, fake) = fixture();
        let saved = save(
            &engine.database().expect("DB"),
            "stopped",
            recurring(),
            HarnessDestination::New { create: create() },
        );
        fake.state.hold_capture.store(true, Ordering::SeqCst);
        let owner = engine.clone();
        let request = uuid::Uuid::now_v7().to_string();
        let entered = fake.state.capture_entered.notified();
        tokio::pin!(entered);
        entered.as_mut().enable();
        let call =
            tokio::spawn(async move { owner.run_manual(saved.id, saved.revision, request).await });
        tokio::time::timeout(Duration::from_secs(2), entered)
            .await
            .expect("Capture entered");
        engine
            .cancel_all_and_join()
            .await
            .expect("Stop joins original job");
        assert!(call.await.expect("Caller joined").is_err());
        let db = engine.database().expect("DB");
        assert_eq!(count(&db, "harness_schedule_runs"), 0);
        assert_eq!(count(&db, "dsh_sessions"), 0);
        assert!(fake.state.dispatched.lock().expect("Calls").is_empty());
    }

    #[tokio::test]
    async fn unavailable_busy_and_floor_conditions_defer_without_consuming_the_cursor() {
        for kind in ["unavailable", "busy", "floor"] {
            let (engine, fake) = fixture();
            let saved = save(
                &engine.database().expect("DB"),
                kind,
                recurring(),
                HarnessDestination::New { create: create() },
            );
            match kind {
                "unavailable" => fake.state.available.store(false, Ordering::SeqCst),
                "busy" => fake.state.idle.store(false, Ordering::SeqCst),
                "floor" => {
                    engine.database().expect("DB").conn.execute("UPDATE harness_schedule_cursor SET floor_end_ms=61000 WHERE automation_id=?1", params![saved.id]).expect("Fixture floor");
                }
                _ => unreachable!(),
            }
            engine.tick(&ticket(&engine)).await.expect("Deferred scan");
            let db = engine.database().expect("DB");
            let after = db
                .get_harness_schedule(&saved.id)
                .expect("Saved row")
                .expect("Present");
            assert_eq!(after.next_due_ms, saved.next_due_ms);
            assert_eq!(after.active_attempt_id, None);
            assert_eq!(after.last_attempt_id, None);
            assert_eq!(count(&db, "harness_schedule_runs"), 0);
            assert_eq!(count(&db, "dsh_sessions"), 0);
        }
    }

    #[tokio::test]
    async fn raw_invalid_and_blocked_pages_do_not_starve_a_healthy_tail_after_500_rows() {
        let (engine, fake) = fixture();
        {
            let db = engine.database().expect("DB");
            for index in 0..513 {
                let id = format!("a-{index:04}");
                let mut create = create();
                create.context.provider = "blocked-provider".into();
                save(
                    &db,
                    &id,
                    recurring(),
                    HarnessDestination::NewOnce { create },
                );
                if index < SCAN_PAGE {
                    db.conn.execute("UPDATE harness_schedule_cursor SET definition_revision=2 WHERE automation_id=?1", params![id]).expect("Invalid-only first page");
                }
            }
            save(
                &db,
                "z-healthy",
                recurring(),
                HarnessDestination::NewOnce { create: create() },
            );
        }
        let admission = ticket(&engine);
        for _ in 0..34 {
            engine
                .tick(&admission)
                .await
                .expect("Advance raw scan page");
        }
        let db = engine.database().expect("DB");
        assert!(db
            .get_harness_schedule("z-healthy")
            .expect("Healthy row")
            .expect("Present")
            .last_attempt_id
            .is_some());
        assert_eq!(count(&db, "harness_schedule_runs"), 1);
        assert_eq!(count(&db, "dsh_sessions"), 1);
        assert_eq!(fake.state.dispatched.lock().expect("Calls").len(), 1);
        let raw: i64 = db.conn.query_row("SELECT definition_revision FROM harness_schedule_cursor WHERE automation_id='a-0000'", [], |row| row.get(0)).expect("Raw cursor");
        assert_eq!(raw, 2, "Runner silently repaired an invalid cursor");
    }

    #[tokio::test]
    async fn all_seven_timing_shapes_use_one_native_path_for_all_three_destinations() {
        let timings = vec![
            HarnessTiming::After { after_seconds: 60 },
            HarnessTiming::At {
                at: HarnessAtInput::Offset("2026-12-03T10:00:00Z".into()),
            },
            recurring(),
            HarnessTiming::Daily {
                time: "09:00:00".into(),
                time_zone: "Africa/Lagos".into(),
            },
            HarnessTiming::Weekly {
                time: "09:00:00".into(),
                time_zone: "Africa/Lagos".into(),
                weekdays: vec![1],
            },
            HarnessTiming::Cron {
                expression: "0 9 * * *".into(),
                time_zone: "Africa/Lagos".into(),
            },
            HarnessTiming::Rrule {
                expression: "FREQ=DAILY;COUNT=2".into(),
            },
        ];
        for timing in timings {
            for destination_kind in ["session", "new_once", "new"] {
                let (engine, fake) = fixture();
                let saved = {
                    let db = engine.database().expect("DB");
                    let destination = match destination_kind {
                        "session" => HarnessDestination::Session {
                            target: target(&db, "saved-session"),
                        },
                        "new_once" => HarnessDestination::NewOnce { create: create() },
                        "new" => HarnessDestination::New { create: create() },
                        _ => unreachable!(),
                    };
                    save(&db, "matrix", timing.clone(), destination)
                };
                engine
                    .tick(&ticket(&engine))
                    .await
                    .expect("Fake native dispatch path");
                let db = engine.database().expect("DB");
                let after = db
                    .get_harness_schedule(&saved.id)
                    .expect("Saved row")
                    .expect("Present");
                assert!(after.last_attempt_id.is_some());
                assert_eq!(after.next_due_ms.is_some(), timing.recurring());
                assert_eq!(count(&db, "harness_schedule_runs"), 1);
                assert_eq!(count(&db, "dsh_sessions"), 1);
                assert_eq!(fake.state.dispatched.lock().expect("Calls").len(), 1);
            }
        }
    }

    #[tokio::test]
    async fn bound_new_once_and_session_group_by_effective_target_but_new_and_one_shots_do_not() {
        let (engine, fake) = fixture();
        let bound = {
            let db = engine.database().expect("DB");
            let first = save(
                &db,
                "a-bound",
                recurring(),
                HarnessDestination::NewOnce { create: create() },
            );
            let receipt = db
                .claim_harness_manual_request(
                    &first.id,
                    first.revision,
                    &uuid::Uuid::now_v7().to_string(),
                    1000,
                )
                .expect("Bind NewOnce");
            db.settle_harness_claim_before_reservation(
                &[receipt.runs[0].key.clone()],
                "fixture_terminal",
                1001,
            )
            .expect("Settle first binding");
            receipt.runs[0].target.clone()
        };
        save(
            &engine.database().expect("DB"),
            "b-session",
            recurring(),
            HarnessDestination::Session { target: bound },
        );
        fake.state.now.store(61_000, Ordering::SeqCst);
        engine
            .tick(&ticket(&engine))
            .await
            .expect("Grouped due scan");
        let calls = fake.state.dispatched.lock().expect("Calls");
        assert_eq!(calls.len(), 1);
        assert_eq!(calls[0].len(), 2);
        let db = engine.database().expect("DB");
        let group = db
            .get_harness_dispatch_group(&calls[0][0])
            .expect("Complete persisted scope");
        assert_eq!(group.len(), 2);
        assert_eq!(group[0].target, group[1].target);
        assert!(group[0].delivery_group_id.is_some());
        drop(db);
        drop(calls);
        for timing in [recurring(), HarnessTiming::After { after_seconds: 60 }] {
            let candidate = Candidate {
                record: save(
                    &engine.database().expect("DB"),
                    &uuid::Uuid::now_v7().to_string(),
                    timing,
                    HarnessDestination::New { create: create() },
                ),
                target: None,
            };
            assert!(!groupable(&candidate));
        }
    }

    #[test]
    fn exact_json_frame_sizing_splits_before_claim_and_preserves_full_prompts() {
        let (engine, _) = fixture();
        let db = engine.database().expect("DB");
        let target = target(&db, "frame-target");
        let mut items = Vec::new();
        for index in 0..5 {
            let mut record = save(
                &db,
                &format!("frame-{index}"),
                recurring(),
                HarnessDestination::Session {
                    target: target.clone(),
                },
            );
            record.definition.prompt = format!("{}\n\"{}", "x".repeat(32_000), index);
            items.push(Planned {
                candidate: Candidate {
                    record,
                    target: Some(target.clone()),
                },
                decision: HarnessOccurrenceDecision {
                    original_due_ms: 1000,
                    occurrence_at_ms: 1000,
                    next_due_ms: Some(61_000),
                    coalesced_count: Some(0),
                },
            });
        }
        let expected: Vec<_> = items
            .iter()
            .map(|item| item.candidate.record.definition.prompt.clone())
            .collect();
        let chunks = split_frames(items, 1000).expect("Split exact frames");
        assert!(chunks.len() > 1);
        assert_eq!(
            chunks
                .iter()
                .flatten()
                .map(|item| item.candidate.record.definition.prompt.clone())
                .collect::<Vec<_>>(),
            expected
        );
        for chunk in chunks {
            frame_fits(&chunk, 1000).expect("Actual pure frame fits");
        }
        assert_eq!(count(&db, "harness_schedule_runs"), 0);
    }

    #[tokio::test]
    async fn prewire_failure_settles_exact_claim_once_and_output_retry_never_submits() {
        let (engine, fake) = fixture();
        let saved = save(
            &engine.database().expect("DB"),
            "prewire",
            recurring(),
            HarnessDestination::New { create: create() },
        );
        fake.state.fail_dispatch.store(true, Ordering::SeqCst);
        let admitted = engine
            .run_manual(
                saved.id.clone(),
                saved.revision,
                uuid::Uuid::now_v7().to_string(),
            )
            .await
            .expect("Durable admission receipt");
        let key = &admitted.runs[0].key;
        let failed = engine
            .database()
            .expect("DB")
            .get_harness_schedule_attempt(key)
            .expect("Exact failed receipt");
        assert_eq!(failed.turn, HarnessTurnState::Failed);
        assert_eq!(failed.delivery, HarnessDeliveryState::NotSubmitted);
        assert_eq!(failed.cleanup, HarnessCleanupState::Joined);
        assert_eq!(failed.code.as_deref(), Some("dispatch_before_reservation"));
        fake.state.output_fails.store(true, Ordering::SeqCst);
        let admission = ticket(&engine);
        let mut maintenance = None;
        engine
            .drain_outputs(&admission, &mut maintenance)
            .expect("Record failed notification");
        assert!(fake.state.output_cues.lock().expect("Cues").is_empty());
        fake.state.output_fails.store(false, Ordering::SeqCst);
        engine
            .drain_outputs(&admission, &mut maintenance)
            .expect("Retry notification only");
        let after = engine
            .database()
            .expect("DB")
            .get_harness_schedule_attempt(key)
            .expect("Exact receipt");
        assert_eq!(after.turn, failed.turn);
        assert_eq!(after.delivery, failed.delivery);
        assert_eq!(after.code, failed.code);
        assert_eq!(after.notification, HarnessNotificationState::Delivered);
        assert_eq!(fake.state.output_count.load(Ordering::SeqCst), 2);
        assert_eq!(
            *fake.state.output_cues.lock().expect("Cues"),
            vec![(key.clone(), HarnessNotificationState::Delivered)]
        );
        engine
            .drain_outputs(&admission, &mut maintenance)
            .expect("Delivered output stays drained");
        assert_eq!(fake.state.output_count.load(Ordering::SeqCst), 2);
        assert_eq!(fake.state.output_cues.lock().expect("Cues").len(), 1);
        assert!(fake.state.dispatched.lock().expect("Calls").is_empty());
        engine.shutdown_and_join().await.expect("Join runner");
    }

    async fn pending_cue_output(
        engine: &Engine<FakeBridge>,
        fake: &FakeBridge,
        id: &str,
    ) -> HarnessAttemptKey {
        let saved = save(
            &engine.database().expect("DB"),
            id,
            recurring(),
            HarnessDestination::New { create: create() },
        );
        fake.state.fail_dispatch.store(true, Ordering::SeqCst);
        engine
            .run_manual(saved.id, saved.revision, uuid::Uuid::now_v7().to_string())
            .await
            .expect("Retained prewire failure receipt")
            .runs[0]
            .key
            .clone()
    }

    #[tokio::test]
    async fn output_cue_follows_commit_for_success_and_attention_and_never_replays() {
        for turn in [
            HarnessTurnState::Completed,
            HarnessTurnState::AwaitingReview,
            HarnessTurnState::AwaitingInput,
        ] {
            let (engine, fake) = fixture();
            let key = pending_cue_output(&engine, &fake, "cue-status").await;
            {
                let db = engine.database().expect("DB");
                let mut run = db
                    .get_harness_schedule_attempt(&key)
                    .expect("Output receipt");
                // Output-adapter seed, not a test of authoritative turn settlement.
                run.turn = turn;
                db.conn
                    .execute(
                        "UPDATE harness_schedule_runs SET run_json=?2 WHERE attempt_id=?1",
                        params![
                            key.attempt_id,
                            serde_json::to_string(&run).expect("Encode output seed")
                        ],
                    )
                    .expect("Seed existing output notice kind");
            }
            let admission = ticket(&engine);
            let mut maintenance = None;
            engine
                .drain_outputs(&admission, &mut maintenance)
                .expect("Deliver output");
            assert_eq!(
                *fake.state.output_cues.lock().expect("Cues"),
                vec![(key.clone(), HarnessNotificationState::Delivered)]
            );
            engine
                .drain_outputs(&admission, &mut maintenance)
                .expect("No redelivery");
            assert_eq!(fake.state.output_count.load(Ordering::SeqCst), 1);
            assert_eq!(fake.state.output_cues.lock().expect("Cues").len(), 1);
            engine.shutdown_and_join().await.expect("Join fixture");
        }
    }

    #[tokio::test]
    async fn output_record_failure_never_emits_a_cue_and_retry_emits_once() {
        let (engine, fake) = fixture();
        let key = pending_cue_output(&engine, &fake, "cue-storage").await;
        engine.database().expect("DB").conn.execute_batch(
            "CREATE TEMP TRIGGER reject_cue_receipt BEFORE UPDATE ON harness_schedule_output_outbox
             BEGIN SELECT RAISE(ABORT, 'fixture_output_record_failure'); END;")
            .expect("Inject receipt failure");
        let admission = ticket(&engine);
        let mut maintenance = None;
        assert!(engine.drain_outputs(&admission, &mut maintenance).is_err());
        assert!(fake.state.output_cues.lock().expect("Cues").is_empty());
        assert_eq!(
            engine
                .database()
                .expect("DB")
                .get_harness_schedule_attempt(&key)
                .expect("Retained receipt")
                .notification,
            HarnessNotificationState::Pending
        );
        engine
            .database()
            .expect("DB")
            .conn
            .execute_batch("DROP TRIGGER reject_cue_receipt;")
            .expect("Remove injected failure");
        engine
            .drain_outputs(&admission, &mut maintenance)
            .expect("Retry output receipt");
        engine
            .drain_outputs(&admission, &mut maintenance)
            .expect("No replay after receipt");
        assert_eq!(fake.state.output_count.load(Ordering::SeqCst), 2);
        assert_eq!(
            *fake.state.output_cues.lock().expect("Cues"),
            vec![(key, HarnessNotificationState::Delivered)]
        );
        engine.shutdown_and_join().await.expect("Join fixture");
    }

    #[tokio::test]
    async fn optional_cue_failure_cannot_change_or_retry_a_delivered_output_receipt() {
        let (engine, fake) = fixture();
        let key = pending_cue_output(&engine, &fake, "cue-unavailable").await;
        fake.state.output_cue_fails.store(true, Ordering::SeqCst);
        let admission = ticket(&engine);
        let mut maintenance = None;
        engine
            .drain_outputs(&admission, &mut maintenance)
            .expect("Cue is best effort");
        engine
            .drain_outputs(&admission, &mut maintenance)
            .expect("No output replay");
        assert_eq!(
            engine
                .database()
                .expect("DB")
                .get_harness_schedule_attempt(&key)
                .expect("Delivered receipt")
                .notification,
            HarnessNotificationState::Delivered
        );
        assert_eq!(fake.state.output_count.load(Ordering::SeqCst), 1);
        assert_eq!(
            *fake.state.output_cues.lock().expect("Cues"),
            vec![(key, HarnessNotificationState::Delivered)]
        );
        assert!(fake.state.dispatched.lock().expect("Calls").is_empty());
        engine.shutdown_and_join().await.expect("Join fixture");
    }
}
