//! Pinned, pure recurrence planning. This module owns no schedule storage,
//! provider/session authority, delivery, approval, or application execution.
#[cfg(windows)]
mod process;
mod protocol;
mod resources;
#[cfg(test)]
mod tests;

use crate::harness_schedule_types::{HarnessOccurrenceDecision, HarnessTiming};
pub(crate) use resources::PlannerRoots;
use serde::Serialize;
use serde_json::{json, Value};
use std::{
    fmt,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};
use tokio::sync::{Notify, Semaphore};

pub(crate) const PLANNER_IDENTITY: &str = "friday-harness-schedule-planner/1.0.0";
const DIALECT: &str = "dsh-schedule-0.2.2-rc.2";
const PROTOCOL_VERSION: u32 = 1;
const INPUT_LIMIT: usize = 131_072;
const OUTPUT_LIMIT: usize = 262_144;
// Cold verification hashes the complete pinned runtime before any child exists.
// This bounds that trusted I/O/CPU phase independently of process latency.
const VERIFICATION_TIMEOUT: Duration = Duration::from_secs(30);
const STARTUP_TIMEOUT: Duration = Duration::from_secs(2);
const TOTAL_TIMEOUT: Duration = Duration::from_secs(10);
// A second manager cannot bypass the process/memory budget.
static INVOCATION_GATE: Semaphore = Semaphore::const_new(1);

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum PlannerHostError {
    Busy,
    Unavailable,
    Integrity,
    Cancelled,
    Timeout,
    VerificationTimeout,
    Transport,
    Protocol,
    UnsupportedPlatform,
    PlannerRefusal { category: String, code: String },
}
impl fmt::Display for PlannerHostError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::Busy => "The recurrence planner is already working; retry after it joins.",
            Self::Unavailable => "The pinned recurrence runtime is missing. Repair the FRIDAY installation.",
            Self::Integrity => "The recurrence runtime failed its pinned resource integrity check. Repair the FRIDAY installation.",
            Self::Cancelled => "Recurrence planning was cancelled.",
            Self::Timeout => "The recurrence planner exceeded its time limit.",
            Self::VerificationTimeout => "The recurrence runtime integrity verification exceeded its time limit.",
            Self::Transport => "The recurrence planner process could not complete safely.",
            Self::Protocol => "The recurrence planner returned an invalid response.",
            Self::UnsupportedPlatform => "The owned recurrence planner requires Windows x64.",
            Self::PlannerRefusal { .. } => "The recurrence planner refused the supplied schedule.",
        })
    }
}
impl std::error::Error for PlannerHostError {}

/// Native cancellation token, never an IPC authority token. Cancellation only
/// requests stop; the host's join barrier proves owned work has ended.
#[derive(Default)]
pub(crate) struct PlannerControl {
    cancelled: AtomicBool,
    signal: Notify,
}
impl PlannerControl {
    pub(crate) fn new() -> Self {
        Self::default()
    }
    pub(crate) fn cancel(&self) {
        self.cancelled.store(true, Ordering::Release);
        self.signal.notify_waiters();
    }
    pub(crate) fn check(&self) -> Result<(), PlannerHostError> {
        if self.cancelled.load(Ordering::Acquire) {
            Err(PlannerHostError::Cancelled)
        } else {
            Ok(())
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum PlannerState {
    Unverified,
    Ready,
    Busy,
    Stopping,
    Unavailable,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PlannerStatus {
    pub(crate) state: PlannerState,
    pub(crate) planner_identity: &'static str,
}

pub(crate) struct PlannerNormalize {
    pub(crate) id: String,
    pub(crate) title: String,
    pub(crate) prompt: String,
    pub(crate) timing: HarnessTiming,
    pub(crate) now_ms: i64,
}

/// Only a successful pinned planner response can mint this value. A DB Value
/// must pass `validate` before being used as a cursor.
#[derive(Clone, Debug)]
pub(crate) struct ValidatedPlannerRecord {
    value: Value,
    scheduled_at_ms: i64,
}
impl ValidatedPlannerRecord {
    pub(crate) fn scheduled_at_ms(&self) -> i64 {
        self.scheduled_at_ms
    }
    pub(crate) fn as_json(&self) -> &Value {
        &self.value
    }
    pub(crate) fn into_json(self) -> Value {
        self.value
    }
}
#[derive(Clone, Debug)]
pub(crate) struct PlannerCursor {
    record: ValidatedPlannerRecord,
    committed_due_ms: i64,
}
impl PlannerCursor {
    pub(crate) fn new(
        record: ValidatedPlannerRecord,
        committed_due_ms: i64,
    ) -> Result<Self, PlannerHostError> {
        protocol::checked_epoch(committed_due_ms)?;
        Ok(Self {
            record,
            committed_due_ms,
        })
    }
    fn overlaid_record(&self) -> Result<Value, PlannerHostError> {
        let mut record = self.record.value.clone();
        record
            .as_object_mut()
            .ok_or(PlannerHostError::Protocol)?
            .insert(
                "scheduledAt".into(),
                Value::String(protocol::format_epoch(self.committed_due_ms)?),
            );
        Ok(record)
    }
}
pub(crate) struct PlannerPreview {
    pub(crate) cursor: PlannerCursor,
    pub(crate) limit: usize,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PlannerOccurrence {
    pub(crate) at_ms: i64,
    pub(crate) local: String,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PlannerPreviewResult {
    pub(crate) occurrences: Vec<PlannerOccurrence>,
    pub(crate) exhausted: bool,
}
#[derive(Default)]
pub(crate) struct PlannerPatch {
    pub(crate) title: Option<String>,
    pub(crate) prompt: Option<String>,
    pub(crate) timing: Option<HarnessTiming>,
}
pub(crate) struct PlannerUpdate {
    pub(crate) cursor: PlannerCursor,
    pub(crate) patch: PlannerPatch,
    pub(crate) now_ms: i64,
    pub(crate) resume: bool,
}
pub(crate) struct PlannerResolve {
    pub(crate) cursor: PlannerCursor,
    pub(crate) accepted_at_ms: i64,
}
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct PlannerResolution {
    pub(crate) occurrence_at_ms: i64,
    pub(crate) next_due_ms: Option<i64>,
    pub(crate) coalesced: bool,
    pub(crate) exhausted: bool,
    decision: HarnessOccurrenceDecision,
}
impl PlannerResolution {
    pub(crate) fn into_decision(self) -> HarnessOccurrenceDecision {
        self.decision
    }
}

#[derive(Default)]
struct HostState {
    closed: bool,
    runtime: Option<Arc<resources::VerifiedPlannerRuntime>>,
    failed: bool,
    active: Option<Arc<PlannerControl>>,
}
struct HostInner {
    roots: PlannerRoots,
    state: Mutex<HostState>,
    changed: Notify,
}
#[derive(Clone)]
pub(crate) struct HarnessPlannerHost {
    inner: Arc<HostInner>,
}
impl HarnessPlannerHost {
    pub(crate) fn new(roots: PlannerRoots) -> Self {
        Self {
            inner: Arc::new(HostInner {
                roots,
                state: Mutex::new(HostState::default()),
                changed: Notify::new(),
            }),
        }
    }
    pub(crate) fn status(&self) -> PlannerStatus {
        let state = self
            .inner
            .state
            .lock()
            .unwrap_or_else(|poison| poison.into_inner());
        let state = if state.closed {
            PlannerState::Stopping
        } else if state.active.is_some() {
            PlannerState::Busy
        } else if state.failed {
            PlannerState::Unavailable
        } else if state.runtime.is_some() {
            PlannerState::Ready
        } else {
            PlannerState::Unverified
        };
        PlannerStatus {
            state,
            planner_identity: PLANNER_IDENTITY,
        }
    }
    pub(crate) async fn normalize(
        &self,
        input: PlannerNormalize,
        control: Arc<PlannerControl>,
    ) -> Result<ValidatedPlannerRecord, PlannerHostError> {
        protocol::checked_epoch(input.now_ms)?;
        let timing = protocol::timing_value(&input.timing)?;
        let identity = input.id.clone();
        let result = self.exchange("normalize", json!({ "id": input.id, "title": input.title, "prompt": input.prompt, "timing": timing, "nowMs": input.now_ms }), control).await?;
        let record = protocol::record_result(result)?;
        if record.value["id"].as_str() != Some(identity.as_str())
            || record.scheduled_at_ms <= input.now_ms
        {
            return Err(PlannerHostError::Protocol);
        }
        Ok(record)
    }
    pub(crate) async fn validate(
        &self,
        stored: Value,
        control: Arc<PlannerControl>,
    ) -> Result<ValidatedPlannerRecord, PlannerHostError> {
        // This validates the structure before serializing an untrusted DB value;
        // authoritative dialect validation remains in the pinned upstream code.
        protocol::check_value(&stored)?;
        let expected = stored.clone();
        let result = self
            .exchange("validate", json!({ "record": stored }), control)
            .await?;
        let record = protocol::record_result(result)?;
        if record.value != expected {
            return Err(PlannerHostError::Protocol);
        }
        Ok(record)
    }
    pub(crate) async fn preview(
        &self,
        input: PlannerPreview,
        control: Arc<PlannerControl>,
    ) -> Result<PlannerPreviewResult, PlannerHostError> {
        if !(1..=100).contains(&input.limit) {
            return Err(PlannerHostError::Protocol);
        }
        let result = self
            .exchange(
                "preview",
                json!({ "record": input.cursor.overlaid_record()?, "limit": input.limit }),
                control,
            )
            .await?;
        protocol::preview_result(result, input.cursor.committed_due_ms, input.limit)
    }
    pub(crate) async fn update(
        &self,
        input: PlannerUpdate,
        control: Arc<PlannerControl>,
    ) -> Result<ValidatedPlannerRecord, PlannerHostError> {
        protocol::checked_epoch(input.now_ms)?;
        let mut patch = serde_json::Map::new();
        if let Some(title) = input.patch.title {
            patch.insert("title".into(), Value::String(title));
        }
        if let Some(prompt) = input.patch.prompt {
            patch.insert("prompt".into(), Value::String(prompt));
        }
        if let Some(timing) = input.patch.timing {
            patch.insert("timing".into(), protocol::timing_value(&timing)?);
        }
        let identity = input.cursor.record.value["id"].clone();
        let result = self.exchange("update", json!({ "record": input.cursor.overlaid_record()?, "patch": patch, "nowMs": input.now_ms, "resume": input.resume }), control).await?;
        let record = protocol::record_result(result)?;
        if record.value["id"] != identity
            || (input.resume && record.scheduled_at_ms <= input.now_ms)
        {
            return Err(PlannerHostError::Protocol);
        }
        Ok(record)
    }
    pub(crate) async fn resolve(
        &self,
        input: PlannerResolve,
        control: Arc<PlannerControl>,
    ) -> Result<PlannerResolution, PlannerHostError> {
        protocol::checked_epoch(input.accepted_at_ms)?;
        if input.accepted_at_ms < input.cursor.committed_due_ms {
            return Err(PlannerHostError::Protocol);
        }
        let result = self.exchange("resolve", json!({ "record": input.cursor.overlaid_record()?, "acceptedAtMs": input.accepted_at_ms }), control).await?;
        protocol::resolution_result(result, &input.cursor, input.accepted_at_ms)
    }
    /// Permanently closes this host to new work. A cancelled caller cannot
    /// discard the supervisor; this returns only after its owned work joined.
    pub(crate) async fn cancel_all_and_join(&self) -> Result<(), PlannerHostError> {
        loop {
            let changed = self.inner.changed.notified();
            tokio::pin!(changed);
            changed.as_mut().enable();
            let active = {
                let mut state = self
                    .inner
                    .state
                    .lock()
                    .unwrap_or_else(|poison| poison.into_inner());
                state.closed = true;
                let active = state.active.clone();
                if active.is_none() {
                    state.runtime = None;
                }
                active
            };
            match active {
                Some(control) => control.cancel(),
                None => return Ok(()),
            }
            changed.await;
        }
    }
    async fn exchange(
        &self,
        op: &'static str,
        fields: Value,
        control: Arc<PlannerControl>,
    ) -> Result<Value, PlannerHostError> {
        control.check()?;
        let permit = INVOCATION_GATE
            .try_acquire()
            .map_err(|_| PlannerHostError::Busy)?;
        let request_id = uuid::Uuid::now_v7().to_string();
        let mut request = fields
            .as_object()
            .cloned()
            .ok_or(PlannerHostError::Protocol)?;
        request.insert("protocolVersion".into(), json!(PROTOCOL_VERSION));
        request.insert("requestId".into(), json!(request_id));
        request.insert("op".into(), json!(op));
        let request = Value::Object(request);
        protocol::check_value(&request)?;
        let bytes = serde_json::to_vec(&request).map_err(|_| PlannerHostError::Protocol)?;
        if bytes.len() > INPUT_LIMIT {
            return Err(PlannerHostError::Protocol);
        }
        {
            let mut state = self
                .inner
                .state
                .lock()
                .unwrap_or_else(|poison| poison.into_inner());
            if state.closed {
                return Err(PlannerHostError::Cancelled);
            }
            if state.active.is_some() {
                return Err(PlannerHostError::Busy);
            }
            state.active = Some(control.clone());
        }
        let mut caller = CallerGuard(Some(control.clone()));
        let inner = self.inner.clone();
        // Detached only from caller cancellation, never from the host join
        // registry. The gate and every lock stay in this supervisor's scope.
        let supervisor = tokio::spawn(async move {
            let result = supervise(&inner, bytes, &request_id, control).await;
            // All resource owners settled; a published join owns no gate.
            drop(permit);
            {
                let mut state = inner
                    .state
                    .lock()
                    .unwrap_or_else(|poison| poison.into_inner());
                state.failed = matches!(
                    result,
                    Err(PlannerHostError::Unavailable
                        | PlannerHostError::Integrity
                        | PlannerHostError::UnsupportedPlatform)
                );
                if state.failed {
                    state.runtime = None;
                }
                state.active = None;
            }
            inner.changed.notify_waiters();
            result
        });
        let result = supervisor.await.map_err(|_| PlannerHostError::Transport)?;
        caller.0.take();
        result
    }
}
struct CallerGuard(Option<Arc<PlannerControl>>);
impl Drop for CallerGuard {
    fn drop(&mut self) {
        if let Some(control) = self.0.take() {
            control.cancel();
        }
    }
}

/// Called by the retained supervisor, never detached from its join barrier.
/// Timeout/cancellation requests stop but cannot discard a blocking verifier
/// that still owns pinned file and directory reservations.
#[cfg(any(all(windows, target_arch = "x86_64"), test))]
async fn verify_owned<T, F>(
    control: Arc<PlannerControl>,
    budget: Duration,
    verify: F,
) -> Result<T, PlannerHostError>
where
    T: Send + 'static,
    F: FnOnce(&PlannerControl) -> Result<T, PlannerHostError> + Send + 'static,
{
    let cancelled = control.signal.notified();
    tokio::pin!(cancelled);
    cancelled.as_mut().enable();
    control.check()?;
    let deadline = tokio::time::Instant::now() + budget;
    let check_control = control.clone();
    let mut worker = tokio::task::spawn_blocking(move || verify(&check_control));
    let verified = tokio::select! {
        biased;
        _ = &mut cancelled => {
            control.cancel();
            let _ = worker.await;
            return Err(PlannerHostError::Cancelled);
        }
        _ = tokio::time::sleep_until(deadline) => {
            control.cancel();
            let _ = worker.await;
            return Err(PlannerHostError::VerificationTimeout);
        }
        result = &mut worker => result.map_err(|_| PlannerHostError::Transport)??,
    };
    control.check()?;
    Ok(verified)
}

/// Read the process clock only after verification (including retained-cache
/// checks) completes. The clock argument keeps phase-order tests deterministic.
#[cfg(any(all(windows, target_arch = "x86_64"), test))]
async fn process_deadlines_after_verification<T>(
    verification: impl std::future::Future<Output = Result<T, PlannerHostError>>,
    now: impl FnOnce() -> tokio::time::Instant,
) -> Result<(T, tokio::time::Instant, tokio::time::Instant), PlannerHostError> {
    let verified = verification.await?;
    let started = now();
    Ok((verified, started + STARTUP_TIMEOUT, started + TOTAL_TIMEOUT))
}

async fn supervise(
    inner: &HostInner,
    bytes: Vec<u8>,
    request_id: &str,
    control: Arc<PlannerControl>,
) -> Result<Value, PlannerHostError> {
    #[cfg(not(all(windows, target_arch = "x86_64")))]
    {
        let _ = (inner, bytes, request_id, control);
        Err(PlannerHostError::UnsupportedPlatform)
    }
    #[cfg(all(windows, target_arch = "x86_64"))]
    {
        let verification = async {
            let cached = inner
                .state
                .lock()
                .unwrap_or_else(|poison| poison.into_inner())
                .runtime
                .clone();
            let verified = if let Some(runtime) = cached {
                runtime
            } else {
                let roots = inner.roots.clone();
                #[cfg(test)]
                let verification_started = tokio::time::Instant::now();
                let runtime = verify_owned(control.clone(), VERIFICATION_TIMEOUT, move |control| {
                    resources::verify(&roots, control)
                })
                .await;
                #[cfg(test)]
                eprintln!(
                    "planner resource verification: {:?}, {:?}",
                    verification_started.elapsed(),
                    runtime.as_ref().map(|_| ())
                );
                let runtime = Arc::new(runtime?);
                {
                    let mut state = inner
                        .state
                        .lock()
                        .unwrap_or_else(|poison| poison.into_inner());
                    control.check()?;
                    if state.closed {
                        return Err(PlannerHostError::Cancelled);
                    }
                    // Readiness is backed by these exact retained handles, never
                    // by timestamps or a detached previous verification result.
                    state.runtime = Some(runtime.clone());
                }
                runtime
            };
            control.check()?;
            Ok(verified)
        };
        let (verified, startup_deadline, deadline) =
            process_deadlines_after_verification(verification, tokio::time::Instant::now).await?;
        #[cfg(test)]
        let process_started = tokio::time::Instant::now();
        let output = process::run(verified, bytes, control, startup_deadline, deadline).await;
        #[cfg(test)]
        eprintln!(
            "planner process execution: {:?}, {:?}",
            process_started.elapsed(),
            output.as_ref().map(|_| ())
        );
        let output = output?;
        protocol::parse_response(&output, request_id)
    }
}
