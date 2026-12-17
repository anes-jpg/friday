//! Typed FRIDAY-owned scheduling contracts. Native dispatch authority is never
//! reconstructed from IPC JSON. The turn reducer remains in `dsh_turns`.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fmt;

pub const HARNESS_SCHEDULE_VERSION: u32 = 1;
pub const HARNESS_REDUCER_VERSION: u32 = 1;
pub const HARNESS_REDUCER_MAX_BYTES: usize = 1024 * 1024;
pub const HARNESS_SCHEDULE_MAX_BYTES: usize = 128 * 1024;
pub const HARNESS_HISTORY_DEFAULT_DAYS: u32 = 30;
pub const HARNESS_HISTORY_DEFAULT_RECORDS: usize = 200;
pub const HARNESS_DELIVERY_FLOOR_MS: i64 = 60_000;
pub const HARNESS_TRIGGER: &str = "harness";
pub const HARNESS_ACTION: &str = "harness.prompt";

#[derive(Debug)]
pub enum HarnessScheduleStoreError {
    Storage(String),
    Invalid(String),
    Conflict(String),
    Busy(String),
    Quarantined(String),
    NotFound,
}

impl fmt::Display for HarnessScheduleStoreError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Storage(_) => f.write_str("Harness schedule storage failed"),
            Self::Invalid(message)
            | Self::Conflict(message)
            | Self::Busy(message)
            | Self::Quarantined(message) => f.write_str(message),
            Self::NotFound => f.write_str("Harness schedule or occurrence no longer exists"),
        }
    }
}

impl std::error::Error for HarnessScheduleStoreError {}
impl From<rusqlite::Error> for HarnessScheduleStoreError {
    fn from(error: rusqlite::Error) -> Self {
        Self::Storage(error.to_string())
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged, deny_unknown_fields)]
pub enum HarnessAtInput {
    Offset(String),
    Local {
        date: String,
        time: String,
        time_zone: String,
    },
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum HarnessTiming {
    After {
        after_seconds: u64,
    },
    At {
        at: HarnessAtInput,
    },
    Every {
        every_seconds: u64,
    },
    Daily {
        time: String,
        time_zone: String,
    },
    Weekly {
        time: String,
        time_zone: String,
        weekdays: Vec<u8>,
    },
    Cron {
        expression: String,
        time_zone: String,
    },
    Rrule {
        expression: String,
    },
}

impl HarnessTiming {
    pub fn recurring(&self) -> bool {
        !matches!(self, Self::After { .. } | Self::At { .. })
    }
}

/// Saved native identity; contains no endpoint, API key or mutable UI selection.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HarnessScheduleContext {
    pub project_id: Option<String>,
    pub root: Option<String>,
    pub profile: String,
    pub provider: String,
    pub model: String,
    pub provider_fingerprint: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub runtime_config: Option<crate::dsh_provider::DshRuntimeConfig>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HarnessSessionTarget {
    pub session_id: String,
    pub sdk_session_id: String,
    pub context: HarnessScheduleContext,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HarnessSessionCreateSpec {
    pub context: HarnessScheduleContext,
    /// Preserved for the reviewed SDK creation path; never mapped to provider.
    pub agent_preset: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum HarnessDestination {
    Session { target: HarnessSessionTarget },
    NewOnce { create: HarnessSessionCreateSpec },
    New { create: HarnessSessionCreateSpec },
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HarnessScheduleDefinition {
    pub schema_version: u32,
    pub title: String,
    pub prompt: String,
    pub timing: HarnessTiming,
    pub destination: HarnessDestination,
    /// Version/hash of the reviewed pure planner, not an arbitrary executable.
    pub planner_identity: String,
    pub normalized_rule: Value,
    pub start_when_idle: bool,
    pub late_policy: HarnessLatePolicy,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum HarnessLatePolicy {
    Coalesce,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HarnessScheduleRecord {
    pub id: String,
    pub revision: i64,
    pub definition: HarnessScheduleDefinition,
    pub destination_generation: i64,
    pub enabled: bool,
    pub next_due_ms: Option<i64>,
    pub last_attempt_id: Option<String>,
    pub active_attempt_id: Option<String>,
    pub floor_end_ms: Option<i64>,
    pub blocked_code: Option<String>,
}

/// Construct after native planner validation; deliberately not Deserialize.
#[derive(Clone, Debug)]
pub struct HarnessScheduleSave {
    pub id: String,
    pub expected_revision: Option<i64>,
    pub definition: HarnessScheduleDefinition,
    pub enabled: bool,
    pub next_due_ms: Option<i64>,
    pub at_ms: i64,
}

/// The pure planner decides this before the atomic claim. No clock re-reading
/// or recurrence arithmetic occurs inside SQLite or on a delivery retry.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HarnessOccurrenceDecision {
    pub original_due_ms: i64,
    pub occurrence_at_ms: i64,
    pub next_due_ms: Option<i64>,
    /// Due slots skipped before the selected occurrence, excluding that occurrence.
    /// `None` means the exact skipped count is unavailable.
    pub coalesced_count: Option<u64>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum HarnessScheduleTrigger {
    Scheduled { decision: HarnessOccurrenceDecision },
    Manual { request_id: String },
}

#[derive(Clone, Debug)]
pub struct HarnessScheduleClaim {
    pub automation_id: String,
    pub expected_revision: i64,
    pub expected_last_attempt_id: Option<String>,
    pub trigger: HarnessScheduleTrigger,
    pub accepted_at_ms: i64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HarnessAttemptKey {
    pub attempt_id: String,
    pub automation_id: String,
    pub definition_revision: i64,
    pub snapshot_sha256: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum HarnessDeliveryState {
    NotSubmitted,
    EffectivePending,
    Acknowledged,
    Uncertain,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum HarnessTurnState {
    Submitting,
    Queued,
    Running,
    AwaitingReview,
    AwaitingInput,
    Completed,
    Failed,
    Interrupted,
    Unknown,
}
impl HarnessTurnState {
    pub fn terminal(self) -> bool {
        matches!(self, Self::Completed | Self::Failed | Self::Interrupted)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum HarnessCleanupState {
    NotRequested,
    Requested,
    Joining,
    Joined,
    Unconfirmed,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum HarnessNotificationState {
    Pending,
    Delivered,
    Failed,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HarnessScheduleRun {
    pub key: HarnessAttemptKey,
    pub definition: HarnessScheduleDefinition,
    pub destination_generation: i64,
    pub trigger: HarnessScheduleTrigger,
    pub accepted_at_ms: i64,
    pub target: HarnessSessionTarget,
    pub delivery_group_id: Option<String>,
    pub lease_id: Option<String>,
    pub delivery: HarnessDeliveryState,
    pub turn: HarnessTurnState,
    pub cleanup: HarnessCleanupState,
    pub notification: HarnessNotificationState,
    pub runtime_owner: Option<HarnessRuntimeOwner>,
    pub friday_turn_id: Option<String>,
    pub sdk_message_id: Option<String>,
    pub sdk_turn: Option<u64>,
    pub stop_requested_at_ms: Option<i64>,
    pub finished_at_ms: Option<i64>,
    pub code: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HarnessScheduleClaimResult {
    pub runs: Vec<HarnessScheduleRun>,
    pub duplicate: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HarnessRuntimeOwner {
    pub runtime_id: String,
    pub host_generation: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum HarnessTurnOperation {
    Prompt,
    Query,
    Resume,
    Compact,
    Wait,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum HarnessTurnOrigin {
    Schedule,
    Interactive,
    Voice,
    Control,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum HarnessRpcStage {
    WorkingDirectory,
    Prompt,
    Query,
    Resume,
    Compact,
    Wait,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HarnessSessionLeaseKey {
    pub lease_id: String,
    pub target: HarnessSessionTarget,
    pub owner: HarnessRuntimeOwner,
    pub friday_turn_id: String,
    pub operation: HarnessTurnOperation,
}

/// Versioned, bounded serialization of the existing reducer. Storage does not
/// interpret events or implement a parallel message/turn matching algorithm.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HarnessReducerEnvelope {
    pub schema_version: u32,
    pub state: Value,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HarnessTurnMetadata {
    pub turn: HarnessTurnState,
    pub sdk_message_id: Option<String>,
    pub sdk_turn: Option<u64>,
    pub correlation_lost: bool,
}

/// Native candidate metadata is not deserializable as an IPC authority token.
#[derive(Clone, Debug)]
pub struct HarnessTurnCandidate {
    pub reducer: HarnessReducerEnvelope,
    pub metadata: HarnessTurnMetadata,
}

#[derive(Clone, Debug)]
pub struct HarnessTurnReservation {
    pub key: HarnessSessionLeaseKey,
    pub origin: HarnessTurnOrigin,
    pub attempts: Vec<HarnessAttemptKey>,
    pub candidate: HarnessTurnCandidate,
    pub at_ms: i64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum HarnessLeaseOwnership {
    Reserved,
    EffectivePending,
    Acknowledged,
    Quarantined,
    Stopping,
    Released,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HarnessSessionLease {
    pub key: HarnessSessionLeaseKey,
    pub origin: HarnessTurnOrigin,
    pub attempts: Vec<HarnessAttemptKey>,
    pub state_revision: i64,
    pub reducer: HarnessReducerEnvelope,
    pub metadata: HarnessTurnMetadata,
    pub ownership: HarnessLeaseOwnership,
    pub effect_seen: bool,
    pub stage: Option<HarnessRpcStage>,
    pub rpc_request_id: Option<u64>,
    pub last_source_sequence: Option<u64>,
    pub delivery: HarnessDeliveryState,
    pub cleanup: HarnessCleanupState,
    pub acquired_at_ms: i64,
    pub updated_at_ms: i64,
    pub code: Option<String>,
}

#[derive(Clone, Debug)]
pub enum HarnessTurnMutation {
    BeforeRpc {
        stage: HarnessRpcStage,
        rpc_request_id: u64,
    },
    Acknowledged {
        stage: HarnessRpcStage,
        rpc_request_id: u64,
        sdk_message_id: Option<String>,
    },
    Observed {
        source_sequence: u64,
        fact_sha256: String,
    },
    ProvenPrewireFailure {
        code: String,
    },
    SubmissionUncertain {
        code: String,
    },
    StopRequested,
    ControlCompleted,
}

#[derive(Clone, Debug)]
pub struct HarnessTurnCommit {
    pub key: HarnessSessionLeaseKey,
    pub expected_state_revision: i64,
    pub mutation: HarnessTurnMutation,
    pub candidate: HarnessTurnCandidate,
    pub at_ms: i64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum HarnessCommitDisposition {
    KeepOwned,
    ReleaseAfterCommit,
    Quarantined,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HarnessTurnCommitResult {
    pub durable_state_revision: i64,
    pub duplicate: bool,
    pub disposition: HarnessCommitDisposition,
    pub affected_attempt_ids: Vec<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HarnessStopRequest {
    pub attempts: Vec<HarnessAttemptKey>,
    pub lease: Option<HarnessSessionLease>,
    pub runtime_wide: bool,
}

#[derive(Clone, Debug)]
pub struct HarnessJoinedCandidate {
    pub key: HarnessSessionLeaseKey,
    pub expected_state_revision: i64,
    pub candidate: HarnessTurnCandidate,
}

/// Only the native shutdown owner constructs this after joining real work.
#[derive(Clone, Debug)]
pub struct HarnessJoinEvidence {
    pub proof_id: String,
    pub authority_revoked: bool,
    pub child_terminal: bool,
    pub host_jobs_joined: bool,
    pub candidates: Vec<HarnessJoinedCandidate>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HarnessJoinReduction {
    pub released_lease_ids: Vec<String>,
    pub settled_attempt_ids: Vec<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HarnessRecoveryReport {
    pub released_prewire_lease_ids: Vec<String>,
    pub quarantined_lease_ids: Vec<String>,
    pub interrupted_attempt_ids: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HarnessHistoryCursor {
    pub accepted_at_ms: i64,
    pub attempt_id: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HarnessHistoryQuery {
    pub automation_id: String,
    pub limit: usize,
    pub before: Option<HarnessHistoryCursor>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HarnessHistoryPage {
    pub items: Vec<HarnessScheduleRun>,
    pub next: Option<HarnessHistoryCursor>,
    pub earlier_records_unavailable: bool,
    pub earlier_records_pruned: bool,
}

#[derive(Clone, Copy, Debug)]
pub struct HarnessHistoryRetention {
    pub days: u32,
    pub records_per_schedule: usize,
}
impl Default for HarnessHistoryRetention {
    fn default() -> Self {
        Self {
            days: HARNESS_HISTORY_DEFAULT_DAYS,
            records_per_schedule: HARNESS_HISTORY_DEFAULT_RECORDS,
        }
    }
}
