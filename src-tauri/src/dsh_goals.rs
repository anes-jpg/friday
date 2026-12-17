//! Durable goal ownership for the pinned 0.2.2-rc.2 service.
//! Upstream owns goal state; this journal owns admission, revocation and display.
//! Lock order matches the host: host state -> database. No lock crosses await.

use super::{require_session, resolve_authority, verify_actor_proof, Authority, DshHostActions, StoredAction};
use crate::harness_schedule_types::{HarnessLeaseOwnership, HarnessSessionLease};
use crate::memory::db::Database;
use crate::memory::runs::now_ms;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::time::Duration;

const SAFE: u64 = 9_007_199_254_740_991;
const REQUEST_TTL: i64 = 300_000;
const CLAIM_TTL: i64 = 60_000;
const SOURCE_LIMIT: usize = 256;
const SESSION_QUEUE_LIMIT: i64 = 16;
const GLOBAL_QUEUE_LIMIT: i64 = 128;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DshGoalView {
    pub id: String, pub revision: u64, pub objective: String, pub phase: String,
    pub max_goal_rounds: u64, pub rounds_started: u64,
    pub created_at: i64, pub updated_at: i64, pub activation: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub blocked_reason: Option<DshGoalReason>,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DshGoalReason { pub code: String, pub message: String }

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", rename_all_fields = "camelCase", deny_unknown_fields)]
pub enum DshGoalOperation {
    Inspect,
    Create { objective: String, #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "present_option")] max_goal_rounds: Option<u64> },
    Edit { goal_id: String, revision: u64, #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "present_option")] objective: Option<String>, #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "present_option")] max_goal_rounds: Option<u64> },
    Reconcile { ticket_id: String },
    Pause { goal_id: String, revision: u64 }, Resume { goal_id: String, revision: u64 },
    Complete { goal_id: String, revision: u64 }, Clear { goal_id: String, revision: u64 },
    Stop { goal_id: String, revision: u64 },
    Block { goal_id: String, revision: u64, code: String, message: String },
}
impl DshGoalOperation {
    fn reference(&self) -> Option<(&str, u64)> {
        match self {
            Self::Inspect | Self::Create { .. } | Self::Reconcile { .. } => None,
            Self::Edit { goal_id, revision, .. } | Self::Pause { goal_id, revision }
            | Self::Resume { goal_id, revision } | Self::Complete { goal_id, revision }
            | Self::Clear { goal_id, revision } | Self::Stop { goal_id, revision }
            | Self::Block { goal_id, revision, .. } => Some((goal_id, *revision)),
        }
    }
    fn acquiring(&self) -> bool { matches!(self, Self::Create { .. } | Self::Resume { .. }) }
    fn revoking(&self) -> bool { matches!(self, Self::Pause { .. } | Self::Stop { .. } | Self::Clear { .. }) }
    fn human_only(&self) -> bool { matches!(self, Self::Create { .. } | Self::Edit { .. } | Self::Pause { .. } | Self::Resume { .. } | Self::Clear { .. } | Self::Stop { .. } | Self::Reconcile { .. }) }
    fn validate(&self) -> Result<(), String> {
        if let Some((id, revision)) = self.reference() { identifier(id)?; positive(revision)?; }
        match self {
            Self::Create { objective, max_goal_rounds } => { bounded(objective, 16_384, true)?; if let Some(cap) = max_goal_rounds { positive(*cap)?; } }
            Self::Edit { objective, max_goal_rounds, .. } => {
                if objective.is_none() && max_goal_rounds.is_none() { return Err("A goal edit needs an objective or round cap".into()); }
                if let Some(value) = objective { bounded(value, 16_384, true)?; }
                if let Some(value) = max_goal_rounds { positive(*value)?; }
            }
            Self::Block { code, message, .. } => { identifier(code)?; bounded(message, 4096, true)?; }
            Self::Reconcile { ticket_id } => identifier(ticket_id)?,
            _ => {}
        }
        Ok(())
    }
}

// An absent key defaults to None; a present value must deserialize as T, so
// explicit null is rejected rather than silently treated as omission.
fn present_option<'de,D,T>(deserializer:D)->Result<Option<T>,D::Error>
where D:serde::Deserializer<'de>,T:Deserialize<'de>{T::deserialize(deserializer).map(Some)}

#[path = "dsh_goal_recovery.rs"]
mod recovery;
#[path = "dsh_goal_member_controls.rs"]
pub(super) mod member_controls;
pub use recovery::DshGoalRecoveryPreview;
pub use member_controls::DshGoalMemberScope;
#[path = "dsh_goal_input.rs"]
pub(crate) mod input;
pub use input::{DshGoalInputSubmit, DshGoalInputGet, DshGoalInputList, DshGoalInputTicket, DshGoalInputPage,DshGoalInputStop,DshGoalInputStopReceipt};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct GoalOwner {
    runtime_id: String, runtime_generation: String, session_id: String, sdk_session_id: String,
    project_id: Option<String>, root: String, expected_project_root: Option<String>,
    provider_id: String, provider_fingerprint: String,
}
impl GoalOwner {
    fn capture(a: &Authority) -> Self { Self {
        runtime_id: a.runtime.id.clone(), runtime_generation: a.runtime.generation.clone(),
        session_id: a.session.id.clone(), sdk_session_id: a.session.sdk_session_id.clone(),
        project_id: a.session.project_id.clone(), root: a.canonical_root.to_string_lossy().into_owned(),
        expected_project_root: a.saved_project_root.clone(), provider_id: a.runtime.identity.profile_id.clone(),
        provider_fingerprint: a.runtime.fingerprint.clone(),
    } }
    fn matches(&self, a: &Authority) -> bool { self == &Self::capture(a) }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DshGoalRequest {
    pub request_id: String, pub session_id: String, pub sdk_session_id: String,
    pub runtime_id: String, pub runtime_generation: String, pub operation: DshGoalOperation,
    pub status: String, pub run_id: Option<String>, pub created_at: i64, pub updated_at: i64,
    pub error: Option<DshGoalReason>,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Request {
    public: DshGoalRequest, owner: GoalOwner, lease: String, expires_at: i64,
    claimed: bool, completed: bool, desktop: bool,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DshGoalRun {
    pub id: String, pub state: String, pub revoked_at: Option<i64>,
    pub goal_id: Option<String>, pub goal_revision: Option<u64>,
    pub last_round: u64, pub turn: Option<u64>, pub step: Option<u64>,
    pub admission_id: Option<String>, pub updated_at: i64,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Run {
    public: DshGoalRun, owner: GoalOwner, occupied: bool,
    reserved_round: Option<u64>, reserved_source: Option<Value>, last_admission: Option<GoalAdmission>,
    #[serde(default)] initial_human_message_id: Option<String>,
    #[serde(default)] initial_human_turn: Option<u64>,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Mirror { owner: GoalOwner, goal: Option<DshGoalView>, updated_at: i64, reconcile_required: bool }

// A native-only fence for one already-observed closing turn. Repeated valid
// observations may refresh timestamps, but cannot replace this owner/frame.
struct GoalSettlementWait {
    owner: GoalOwner, run: DshGoalRun, turn: u64, reconcile_required: bool, memory_revoked: bool,
}
impl GoalSettlementWait {
    fn matches(&self, owned: &Run, current: &Mirror, memory_revoked: bool) -> bool {
        let expected = &self.run;
        let actual = &owned.public;
        self.owner == owned.owner && self.owner == current.owner
            && expected.id == actual.id && expected.state == actual.state
            && expected.revoked_at == actual.revoked_at
            && expected.goal_id == actual.goal_id && expected.goal_revision == actual.goal_revision
            && expected.last_round == actual.last_round && expected.turn == actual.turn
            && expected.step == actual.step && expected.admission_id == actual.admission_id
            && self.reconcile_required == current.reconcile_required
            && self.memory_revoked == memory_revoked
    }
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DshGoalSnapshot {
    pub session_id: String, pub project_id: Option<String>, pub goal: Option<DshGoalView>,
    pub run: Option<DshGoalRun>, pub stale: bool, pub reconcile_required: bool, pub updated_at: Option<i64>,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DshGoalPermit {
    pub request_id: String, pub sdk_session_id: String, pub lease: String,
    pub run_id: Option<String>, pub operation: DshGoalOperation, pub expires_at: i64,
}
impl Request {
    fn permit(&self) -> DshGoalPermit { DshGoalPermit {
        request_id: self.public.request_id.clone(), sdk_session_id: self.public.sdk_session_id.clone(),
        lease: self.lease.clone(), run_id: self.public.run_id.clone(), operation: self.public.operation.clone(), expires_at: self.expires_at,
    } }
}
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GoalPrepare {
    pub sdk_session_id: String, pub request_id: String, pub operation: DshGoalOperation,
    pub turn: u64, pub step: u64, pub message_id: String,
}
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GoalClaim { pub sdk_session_id: String, pub request_id: String, pub lease: String }
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GoalCommit {
    pub sdk_session_id: String, pub request_id: String, pub lease: String,
    pub goal: Option<DshGoalView>, #[serde(default)] pub error: Option<DshGoalReason>,
}
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GoalObserve { pub sdk_session_id: String, pub run_id: String, pub goal: Option<DshGoalView> }
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GoalAdmission {
    pub sdk_session_id: String, pub run_id: String, pub goal: Option<DshGoalView>,
    pub turn: u64, pub step: u64,
    #[serde(default)] pub message_id: Option<String>, #[serde(default)] pub round: Option<u64>,
    #[serde(default)] pub human_inputs: Vec<input::BoundInputRef>,
}
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GoalAction {
    pub sdk_session_id: String, pub call_id: String, pub turn: u64, pub step: u64,
    #[serde(default)] pub run_id: Option<String>, #[serde(default)] pub member_binding_id: Option<String>,
    #[serde(default)] pub root_sdk_session_id: Option<String>,
}
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GoalSettle {
    pub sdk_session_id: String, pub run_id: String, pub goal: Option<DshGoalView>,
    pub idle: bool, pub descendants_joined: bool,
}

fn identifier(value: &str) -> Result<(), String> { super::valid_id(value, "goal identity") }
fn positive(value: u64) -> Result<(), String> { if value == 0 || value > SAFE { Err("A positive safe integer is required".into()) } else { Ok(()) } }
fn bounded(value: &str, limit: usize, nonempty: bool) -> Result<(), String> {
    if (nonempty && value.trim().is_empty()) || value.chars().count() > limit || value.contains('\0') { return Err("Goal text exceeds its reviewed bound".into()); } Ok(())
}
fn validate_view(view: &DshGoalView) -> Result<(), String> {
    identifier(&view.id)?; positive(view.revision)?; positive(view.max_goal_rounds)?; bounded(&view.objective, 16_384, true)?;
    if view.rounds_started > SAFE || view.created_at < 0 || view.updated_at < view.created_at
        || !matches!(view.phase.as_str(), "active" | "paused" | "blocked" | "complete")
        || !matches!(view.activation.as_str(), "armed" | "disarmed")
        || (view.phase != "active" && view.activation != "disarmed")
        || (view.phase == "blocked") != view.blocked_reason.is_some() { return Err("The upstream goal view is inconsistent".into()); }
    if let Some(reason) = &view.blocked_reason { identifier(&reason.code)?; bounded(&reason.message, 4096, true)?; }
    Ok(())
}
fn encode<T: Serialize>(value: &T) -> Result<String, String> { serde_json::to_string(value).map_err(|e| e.to_string()) }
fn decode<T: serde::de::DeserializeOwned>(value: &str) -> Result<T, String> { serde_json::from_str(value).map_err(|_| "Saved Harness goal state requires reconciliation".into()) }
fn table_exists(conn: &Connection, name: &str) -> Result<bool, String> { conn.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name=?1)", params![name], |r| r.get(0)).map_err(|e| e.to_string()) }
fn request(conn: &Connection, id: &str) -> Result<Option<Request>, String> { conn.query_row("SELECT record FROM dsh_goal_requests WHERE request_id=?1", params![id], |r| r.get::<_, String>(0)).optional().map_err(|e| e.to_string())?.as_deref().map(decode).transpose() }
fn save_request(conn: &Connection, value: &Request) -> Result<(), String> { conn.execute("INSERT INTO dsh_goal_requests(request_id,session_id,runtime_id,runtime_generation,status,record) VALUES(?1,?2,?3,?4,?5,?6) ON CONFLICT(request_id) DO UPDATE SET status=excluded.status,record=excluded.record", params![value.public.request_id,value.owner.session_id,value.owner.runtime_id,value.owner.runtime_generation,value.public.status,encode(value)?]).map_err(|e| e.to_string())?; Ok(()) }
fn run(conn: &Connection, id: &str) -> Result<Run, String> { conn.query_row("SELECT record FROM dsh_goal_runs WHERE id=?1", params![id], |r| r.get::<_, String>(0)).optional().map_err(|e| e.to_string())?.as_deref().map(decode).transpose()?.ok_or("The exact native goal run is unavailable".into()) }
fn occupied_run(conn: &Connection, session: &str) -> Result<Option<Run>, String> { conn.query_row("SELECT record FROM dsh_goal_runs WHERE session_id=?1 AND occupied=1", params![session], |r| r.get::<_, String>(0)).optional().map_err(|e| e.to_string())?.as_deref().map(decode).transpose() }
fn save_run(conn: &Connection, value: &Run) -> Result<(), String> { conn.execute("INSERT INTO dsh_goal_runs(id,session_id,runtime_id,runtime_generation,occupied,record) VALUES(?1,?2,?3,?4,?5,?6) ON CONFLICT(id) DO UPDATE SET occupied=excluded.occupied,record=excluded.record", params![value.public.id,value.owner.session_id,value.owner.runtime_id,value.owner.runtime_generation,value.occupied,encode(value)?]).map_err(|e| e.to_string())?; input::seal_if_run_closed(conn,value)?; Ok(()) }
fn mirror(conn: &Connection, session: &str) -> Result<Option<Mirror>, String> { conn.query_row("SELECT record FROM dsh_goal_mirrors WHERE session_id=?1", params![session], |r| r.get::<_, String>(0)).optional().map_err(|e| e.to_string())?.as_deref().map(decode).transpose() }
fn save_mirror(conn: &Connection, value: &Mirror) -> Result<(), String> { conn.execute("INSERT INTO dsh_goal_mirrors(session_id,record) VALUES(?1,?2) ON CONFLICT(session_id) DO UPDATE SET record=excluded.record", params![value.owner.session_id,encode(value)?]).map_err(|e| e.to_string())?; Ok(()) }

pub(super) fn init_schema(db: &Database) -> Result<(), String> {
    db.conn.execute_batch("CREATE TABLE IF NOT EXISTS dsh_goal_runs(id TEXT PRIMARY KEY,session_id TEXT NOT NULL,runtime_id TEXT NOT NULL,runtime_generation TEXT NOT NULL,occupied INTEGER NOT NULL,record TEXT NOT NULL CHECK(json_valid(record)));
        CREATE UNIQUE INDEX IF NOT EXISTS dsh_goal_exclusive_owner ON dsh_goal_runs(session_id) WHERE occupied=1;
        CREATE TABLE IF NOT EXISTS dsh_goal_mirrors(session_id TEXT PRIMARY KEY,record TEXT NOT NULL CHECK(json_valid(record)));
        CREATE TABLE IF NOT EXISTS dsh_goal_requests(request_id TEXT PRIMARY KEY,session_id TEXT NOT NULL,runtime_id TEXT NOT NULL,runtime_generation TEXT NOT NULL,status TEXT NOT NULL,record TEXT NOT NULL CHECK(json_valid(record)));
        CREATE TABLE IF NOT EXISTS dsh_goal_sources(runtime_id TEXT NOT NULL,runtime_generation TEXT NOT NULL,sdk_session_id TEXT NOT NULL,record TEXT NOT NULL CHECK(json_valid(record)),PRIMARY KEY(runtime_id,runtime_generation,sdk_session_id));
        CREATE TABLE IF NOT EXISTS dsh_goal_calls(runtime_id TEXT NOT NULL,runtime_generation TEXT NOT NULL,sdk_session_id TEXT NOT NULL,call_id TEXT NOT NULL,run_id TEXT NOT NULL,PRIMARY KEY(runtime_id,runtime_generation,sdk_session_id,call_id));")
        .map_err(|e| e.to_string())?;
    recovery::init_schema(&db.conn)?;
    member_controls::init_schema(&db.conn)?;
    input::init_schema(&db.conn)?;
    // Restart revokes activation, but does not manufacture process-join evidence.
    revoke_where(&db.conn, None, None, "Native goal connection restarted")
}

/// Shared native busy namespace. Absence is safe only before any goal bridge
/// exists: prepare creates this schema before it can authorize upstream work.
pub(crate) fn session_occupied(conn: &Connection, session: &str) -> Result<bool, String> {
    if !table_exists(conn, "dsh_goal_runs")? { return Ok(false); }
    conn.query_row("SELECT EXISTS(SELECT 1 FROM dsh_goal_runs WHERE session_id=?1 AND occupied=1)", params![session], |r| r.get(0)).map_err(|e| e.to_string())
}

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SourceState {
    sequence: u64,
    #[serde(default)]
    last_turn: Option<u64>,
    #[serde(default)]
    turn_history_version: u8,
    open_turn: Option<u64>, step: Option<u64>,
    step_turn: Option<u64>, messages: HashMap<String, SourceMessage>, calls: HashMap<String, (u64, u64)>, changes: Vec<Value>,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SourceMessage { source: Value, turn: Option<u64>, accepted: bool, sequence: u64 }
fn fresh_source_state() -> SourceState {
    SourceState { turn_history_version: 1, ..SourceState::default() }
}
/// The pinned Agent resets step to zero before each new turn, then proposes one.
fn next_source_step(ledger: &SourceState, turn: u64) -> Result<u64, String> {
    if ledger.open_turn != Some(turn) { return Err("Goal source step belongs to another turn".into()); }
    match (ledger.step_turn, ledger.step) {
        (None, None) => Ok(1),
        (Some(step_turn), Some(step)) if step_turn == turn && step > 0 && step <= SAFE =>
            step.checked_add(1).filter(|next| *next <= SAFE).ok_or("Goal source step counter overflow".into()),
        _ => Err("Goal source step boundary is inconsistent".into()),
    }
}
fn source(conn: &Connection, owner: &GoalOwner) -> Result<SourceState, String> {
    Ok(conn.query_row("SELECT record FROM dsh_goal_sources WHERE runtime_id=?1 AND runtime_generation=?2 AND sdk_session_id=?3", params![owner.runtime_id,owner.runtime_generation,owner.sdk_session_id], |r| r.get::<_, String>(0)).optional().map_err(|e| e.to_string())?.as_deref().map(decode).transpose()?.unwrap_or_else(fresh_source_state))
}
/// Called from the real stdout event path after public history persists. Content
/// is never stored here: only exact source, message/call IDs and turn boundaries.
pub(crate) fn observe_source(database: &std::sync::Mutex<Database>, runtime: &str, generation: &str, sequence: u64, method: &str, payload: &Value) -> Result<(), String> {
    if method != "session.event" { return Ok(()); }
    let Some(sdk) = payload.get("sessionId").and_then(Value::as_str) else { return Ok(()); };
    let Some(event) = payload.get("event") else { return Ok(()); };
    let Some(kind) = event.get("type").and_then(Value::as_str) else { return Ok(()); };
    if !matches!(kind, "turn/start" | "turn/end" | "step/start" | "user/message" | "agent/inbox/spliced" | "assistant/message" | "goal/change") { return Ok(()); }
    let Some(data) = event.get("data") else { return Ok(()); };
    let db = database.lock().map_err(|e| e.to_string())?;
    if !table_exists(&db.conn, "dsh_goal_sources")? { return Ok(()); }
    let outcome = (|| -> Result<(),String> {
    let tx=db.conn.unchecked_transaction().map_err(|error|error.to_string())?;
    let root = db.get_dsh_session_by_sdk_id(sdk).map_err(|e| e.to_string())?.is_some();
    let member: bool = db.conn.query_row("SELECT EXISTS(SELECT 1 FROM dsh_member_bindings WHERE runtime_id=?1 AND runtime_generation=?2 AND member_sdk_session_id=?3)", params![runtime,generation,sdk], |r| r.get(0)).map_err(|e| e.to_string())?;
    let goal_runtime: bool = db.conn.query_row("SELECT EXISTS(SELECT 1 FROM dsh_goal_runs WHERE runtime_id=?1 AND runtime_generation=?2 AND occupied=1)", params![runtime,generation], |r| r.get(0)).map_err(|e| e.to_string())?;
    if !root && !member && !goal_runtime { return Ok(()); }
    let sessions: i64 = db.conn.query_row("SELECT COUNT(*) FROM dsh_goal_sources WHERE runtime_id=?1 AND runtime_generation=?2", params![runtime,generation], |r| r.get(0)).map_err(|e| e.to_string())?;
    if sessions > SOURCE_LIMIT as i64 { return Err("Goal source actor ledger exceeds its bound".into()); }
    let raw: Option<String> = db.conn.query_row("SELECT record FROM dsh_goal_sources WHERE runtime_id=?1 AND runtime_generation=?2 AND sdk_session_id=?3", params![runtime,generation,sdk], |r| r.get(0)).optional().map_err(|e| e.to_string())?;
    let mut ledger: SourceState = raw.as_deref().map(decode).transpose()?.unwrap_or_else(fresh_source_state);
    if sequence <= ledger.sequence { return Ok(()); }
    if ledger.turn_history_version > 1 { return Err("Goal source turn history version is unsupported".into()); }
    let number = |key: &str| data.get(key).and_then(Value::as_u64).filter(|n| *n > 0 && *n <= SAFE);
    match kind {
        "goal/change" => {
            if data.get("kind").and_then(Value::as_str) != Some("goal/change") || data.get("version").and_then(Value::as_u64) != Some(1) || data.to_string().len() > 32_768 { return Err("The durable upstream goal change is malformed".into()); }
            ledger.changes.push(data.clone()); if ledger.changes.len() > 32 { ledger.changes.remove(0); }
        }
        "turn/start" => {
            if ledger.open_turn.is_some() { return Err("Goal source turn overlaps an existing turn".into()); }
            let turn = number("turn").ok_or("Invalid goal source turn")?;
            // Retain a durable anchor even when the preceding turn entered no step.
            // Old serialized ledgers can corroborate their previous turn by step_turn.
            if ledger.last_turn.zip(ledger.step_turn).is_some_and(|(last, step_turn)| step_turn > last) {
                return Err("Goal source turn history is inconsistent".into());
            }
            let previous = ledger.last_turn.or(ledger.step_turn);
            if ledger.turn_history_version == 0 && previous.is_none() {
                return Err("Legacy goal source turn history has no corroborated anchor".into());
            }
            if previous.is_some_and(|last| last.checked_add(1) != Some(turn)) {
                return Err("Goal source turn sequence is discontinuous".into());
            }
            ledger.last_turn = Some(turn); ledger.turn_history_version = 1; ledger.open_turn = Some(turn);
            ledger.step = None; ledger.step_turn = None; ledger.calls.clear();
        }
        "turn/end" => {
            let turn = number("turn").ok_or("Invalid goal source turn")?;
            if ledger.open_turn != Some(turn) || ledger.last_turn.is_some_and(|last| last != turn) {
                return Err("Goal source turn ended without its exact start".into());
            }
            ledger.last_turn = Some(turn); ledger.turn_history_version = 1; ledger.open_turn = None;
        }
        "step/start" => {
            let turn = number("turn").ok_or("Invalid goal source turn")?;
            if ledger.open_turn != Some(turn) { return Err("Goal source step belongs to another turn".into()); }
            let next = number("step").ok_or("Invalid goal source step")?;
            if next_source_step(&ledger, turn)? != next { return Err("Goal source step sequence is discontinuous".into()); }
            ledger.step = Some(next); ledger.step_turn = ledger.open_turn;
        }
        "agent/inbox/spliced" => {
            if let Some(inserted) = data.get("inserted").and_then(Value::as_array) {
                if inserted.len() > SOURCE_LIMIT { return Err("Goal source inbox exceeds its bound".into()); }
                for message in inserted { insert_source(&mut ledger, message, None, false, sequence)?; }
            }
        }
        "user/message" => { let turn = ledger.open_turn.ok_or("Goal source message has no open turn")?; insert_source(&mut ledger, data, Some(turn), true, sequence)?; }
        "assistant/message" => {
            let turn = number("turn").ok_or("Goal assistant source has no turn")?;
            let step = number("step").ok_or("Goal assistant source has no step")?;
            if ledger.open_turn != Some(turn) || ledger.step_turn != Some(turn) || ledger.step != Some(step) { return Err("Goal assistant model call has no exact started step".into()); }
            if let Some(blocks) = data.get("message").and_then(|m| m.get("content")).and_then(Value::as_array) {
                for block in blocks { if block.get("type").and_then(Value::as_str) == Some("tool-call") { if let Some(id) = block.get("id").and_then(Value::as_str) { identifier(id)?; ledger.calls.insert(id.into(), (turn, step)); } } }
            }
        }
        _ => {}
    }
    while ledger.messages.len() > SOURCE_LIMIT {
        let key = ledger.messages.iter().min_by_key(|(_, fact)| fact.sequence).map(|(id, _)| id.clone()).ok_or("Goal source pruning failed")?;
        ledger.messages.remove(&key);
    }
    if ledger.calls.len() > SOURCE_LIMIT { return Err("Goal tool source exceeded its bound".into()); }
    input::observe_source_fact(&tx,runtime,generation,sdk,sequence,kind,data,&ledger)?;
    ledger.sequence = sequence;
    tx.execute("INSERT INTO dsh_goal_sources(runtime_id,runtime_generation,sdk_session_id,record) VALUES(?1,?2,?3,?4) ON CONFLICT(runtime_id,runtime_generation,sdk_session_id) DO UPDATE SET record=excluded.record", params![runtime,generation,sdk,encode(&ledger)?]).map_err(|e| e.to_string())?;
    tx.commit().map_err(|error|error.to_string())
    })();
    // The transaction has dropped/rolled back before the durable quarantine.
    // Rejected evidence never advances either source cursor or input progress.
    if let Err(error)=outcome {
        return match input::quarantine_generation(&db.conn,runtime,generation,&error) {
            Ok(())=>Err(error),
            Err(seal_error)=>Err(format!("{error}; input quarantine persistence failed: {seal_error}")),
        };
    }
    Ok(())
}
fn insert_source(ledger: &mut SourceState, message: &Value, turn: Option<u64>, accepted: bool, sequence: u64) -> Result<(), String> {
    let Some(id) = message.get("id").and_then(Value::as_str) else { return Ok(()); };
    let Some(source) = message.get("source") else { return Ok(()); };
    if !matches!(source.get("kind").and_then(Value::as_str), Some("user" | "goal")) { return Ok(()); }
    identifier(id)?;
    let fact = SourceMessage { source: source.clone(), turn, accepted, sequence };
    if ledger.messages.get(id).is_some_and(|old| old.source != fact.source) { return Err("An SDK message ID changed goal source identity".into()); }
    ledger.messages.insert(id.into(), fact); Ok(())
}

fn current_view(conn: &Connection, a: &Authority) -> Result<Option<DshGoalView>, String> {
    let value = mirror(conn, &a.session.id)?.ok_or("Inspect the current upstream goal before this operation")?;
    if !value.owner.matches(a) || value.reconcile_required { return Err("Refresh the exact current-runtime goal before changing it".into()); }
    Ok(value.goal)
}
fn check_reference(op: &DshGoalOperation, goal: Option<&DshGoalView>) -> Result<(), String> {
    if let Some((id, revision)) = op.reference() { if !goal.is_some_and(|g| g.id == id && g.revision == revision) { return Err("The goal reference is stale; inspect before changing it".into()); } }
    Ok(())
}
fn initial_lease(conn: &Connection, a: &Authority, turn: Option<u64>) -> Result<(), String> {
    let mut statement = conn.prepare("SELECT lease_json FROM harness_turn_leases WHERE native_session_id=?1 AND ownership!='\"released\"'").map_err(|e| e.to_string())?;
    let raws = statement.query_map(params![a.session.id], |r| r.get::<_, String>(0)).map_err(|e| e.to_string())?.collect::<rusqlite::Result<Vec<_>>>().map_err(|e| e.to_string())?;
    if raws.is_empty() && turn.is_none() { return Ok(()); }
    if raws.len() != 1 || turn.is_none() { return Err("The conversation has other owned work".into()); }
    let lease: HarnessSessionLease = decode(&raws[0])?;
    if lease.key.owner.runtime_id != a.runtime.id || lease.key.owner.host_generation != a.runtime.generation
        || lease.key.target.sdk_session_id != a.session.sdk_session_id || lease.metadata.sdk_turn != turn
        || lease.metadata.correlation_lost || matches!(lease.ownership, HarnessLeaseOwnership::Stopping | HarnessLeaseOwnership::Quarantined | HarnessLeaseOwnership::Released) { return Err("The goal cannot promote this exact native turn".into()); }
    Ok(())
}
fn acquire(conn: &Connection, a: &Authority, op: &DshGoalOperation, goal: Option<&DshGoalView>, turn: Option<u64>, step: Option<u64>) -> Result<Run, String> {
    if occupied_run(conn, &a.session.id)?.is_some() { return Err("The conversation already has an owned or uncertain goal".into()); }
    crate::dsh_native_epoch::require_current(conn,&a.runtime.id,&a.runtime.generation)?;
    member_controls::require_no_prior_members(conn,a)?;
    initial_lease(conn, a, turn)?;
    let initial_human_message_id=input::promoted_initial_message(conn,a,turn)?;
    let prior = if matches!(op, DshGoalOperation::Resume { .. }) { goal } else { None };
    if let Some(g) = prior { if g.rounds_started >= g.max_goal_rounds { return Err("The goal has exhausted its automatic round cap".into()); } }
    let ledger = source(conn,&GoalOwner::capture(a))?;
    // A create/resume tool may share its initial human model step with native
    // tools. Promote only actual root call IDs from that exact persisted step,
    // including calls whose nativeIdentity finished just before acquisition.
    let initial = turn.zip(step);
    if initial.is_some_and(|(turn,step)|ledger.open_turn!=Some(turn) || ledger.step_turn!=Some(turn) || ledger.step!=Some(step)) { return Err("The initiating goal step lost its exact source boundary".into()); }
    let mut statement=conn.prepare("SELECT record FROM dsh_host_actions WHERE session_id=?1 AND runtime_id=?2 AND status NOT IN ('completed','failed','refused','cancelled','interrupted')").map_err(|e|e.to_string())?;
    let existing=statement.query_map(params![a.session.id,a.runtime.id],|r|r.get::<_,String>(0)).map_err(|e|e.to_string())?.collect::<rusqlite::Result<Vec<_>>>().map_err(|e|e.to_string())?;drop(statement);
    for raw in existing {
        let stored: StoredAction=decode(&raw)?;
        if stored.runtime_generation!=a.runtime.generation || stored.action.sdk_session_id!=a.session.sdk_session_id
            || initial.is_none() || ledger.calls.get(&stored.action.call_id).copied()!=initial { return Err("Earlier native work cannot be silently adopted by a new goal owner".into()); }
        super::verify_action_authority(&stored,a)?;
    }
    let value = Run { owner: GoalOwner::capture(a), occupied: true, reserved_round: None, reserved_source: None, last_admission: None, initial_human_message_id, initial_human_turn: turn, public: DshGoalRun {
        id: uuid::Uuid::now_v7().to_string(), state: "preparing".into(), revoked_at: None,
        goal_id: prior.map(|g| g.id.clone()), goal_revision: prior.map(|g| g.revision),
        last_round: prior.map_or(0, |g| g.rounds_started), turn, step,
        admission_id: turn.map(|_| uuid::Uuid::now_v7().to_string()), updated_at: now_ms(),
    } };
    if !op.acquiring() { return Err("Only create/resume can acquire a goal run".into()); }
    save_run(conn, &value)?;
    if let Some(frame)=initial {
        for (call,observed) in &ledger.calls { if *observed==frame {
            conn.execute("INSERT INTO dsh_goal_calls(runtime_id,runtime_generation,sdk_session_id,call_id,run_id) VALUES(?1,?2,?3,?4,?5)",params![a.runtime.id,a.runtime.generation,a.session.sdk_session_id,call,value.public.id]).map_err(|e|e.to_string())?;
        } }
    }
    Ok(value)
}
fn prepare_request(conn: &Connection, a: &Authority, id: &str, op: DshGoalOperation, desktop: bool, turn: Option<u64>, step: Option<u64>) -> Result<Request, String> {
    identifier(id)?; op.validate()?;
    if matches!(op,DshGoalOperation::Reconcile{..})&&!desktop{return Err("Dead-generation reconciliation is an explicit desktop confirmation only".into());}
    if request(conn, id)?.is_some() { return Err("A goal mutation key is single-use; inspect its saved result instead of replaying".into()); }
    let pending: i64 = conn.query_row("SELECT COUNT(*) FROM dsh_goal_requests WHERE session_id=?1 AND status IN ('queued','prepared','delivered','executing')", params![a.session.id], |r| r.get(0)).map_err(|e| e.to_string())?;
    let global: i64 = conn.query_row("SELECT COUNT(*) FROM dsh_goal_requests WHERE status IN ('queued','prepared','delivered','executing')", [], |r| r.get(0)).map_err(|e| e.to_string())?;
    if pending >= SESSION_QUEUE_LIMIT || global >= GLOBAL_QUEUE_LIMIT { return Err("The bounded native goal queue is full; inspect pending outcomes".into()); }
    let goal = if matches!(op, DshGoalOperation::Inspect | DshGoalOperation::Create { .. } | DshGoalOperation::Reconcile { .. }) { mirror(conn, &a.session.id)?.and_then(|m| m.goal) } else { current_view(conn, a)? };
    check_reference(&op, goal.as_ref())?;
    let mut owned = if op.acquiring() { Some(acquire(conn, a, &op, goal.as_ref(), turn, step)?) } else { occupied_run(conn, &a.session.id)? };
    if matches!(op, DshGoalOperation::Inspect | DshGoalOperation::Reconcile { .. }) && owned.as_ref().is_some_and(|r| !r.owner.matches(a)) { owned = None; }
    if let DshGoalOperation::Reconcile { ticket_id }=&op { recovery::validate_ticket(conn,a,ticket_id)?; }
    if let Some(value) = &mut owned {
        if !value.owner.matches(a) { return Err("An earlier goal generation still requires joined recovery".into()); }
        if op.revoking() { value.public.revoked_at = Some(now_ms()); value.public.state = "stopping".into(); value.public.updated_at = now_ms(); save_run(conn, value)?; }
    }
    let timestamp = now_ms();
    let value = Request { public: DshGoalRequest {
        request_id: id.into(), session_id: a.session.id.clone(), sdk_session_id: a.session.sdk_session_id.clone(),
        runtime_id: a.runtime.id.clone(), runtime_generation: a.runtime.generation.clone(), operation: op,
        status: if desktop { "queued" } else { "prepared" }.into(), run_id: owned.map(|r| r.public.id),
        created_at: timestamp, updated_at: timestamp, error: None,
    }, owner: GoalOwner::capture(a), lease: uuid::Uuid::now_v7().to_string(), expires_at: timestamp + REQUEST_TTL, claimed: false, completed: false, desktop };
    save_request(conn, &value)?; Ok(value)
}

fn revocation_reference(conn: &Connection, a: &Authority, op: &DshGoalOperation) -> Result<(), String> {
    op.validate()?; check_reference(op,current_view(conn,a)?.as_ref())?;
    if let Some(run) = occupied_run(conn,&a.session.id)? { if !run.owner.matches(a) { return Err("Cannot revoke another goal generation".into()); } }
    Ok(())
}
fn revocation_key(a: &Authority) -> (String,String,String) { (a.runtime.id.clone(),a.runtime.generation.clone(),a.session.id.clone()) }
pub(super) fn guard_runtime(state: &super::HostState, a: &Authority) -> Result<(),String> {
    if state.goal_revoked.contains(&revocation_key(a)) { return Err("Goal execution was synchronously revoked; exact cleanup remains owned".into()); } Ok(())
}

fn accepted_reserved(owned: &Run, ledger: &SourceState, rounds: u64) -> bool {
    owned.reserved_round == Some(rounds) && owned.reserved_source.as_ref().is_some_and(|expected| ledger.messages.values().any(|fact| fact.accepted && &fact.source == expected))
}
fn confirm_reserved(owned: &mut Run, ledger: &SourceState, view: &DshGoalView) -> Result<bool,String> {
    if view.rounds_started < owned.public.last_round || view.rounds_started > owned.reserved_round.unwrap_or(owned.public.last_round) { return Err("Goal counter regressed or advanced without exact native round admission".into()); }
    if owned.reserved_round == Some(view.rounds_started) {
        if !accepted_reserved(owned,ledger,view.rounds_started) { return Ok(false); }
        owned.reserved_round=None;owned.reserved_source=None;
    }
    owned.public.last_round=view.rounds_started;Ok(true)
}
/// The pinned driver can only de-escalate without a tool permit. Corroborate
/// its complete persisted block/pause snapshot; never infer a revision from text.
fn driver_transition(owned: &Run, previous: &DshGoalView, view: &DshGoalView, ledger: &SourceState) -> bool {
    if previous.phase != "active" || !matches!(view.phase.as_str(), "blocked" | "paused") || view.activation != "disarmed"
        || view.id != previous.id || view.revision != previous.revision.saturating_add(1)
        || owned.public.goal_revision != Some(previous.revision) || view.objective != previous.objective
        || view.max_goal_rounds != previous.max_goal_rounds || view.created_at != previous.created_at
        || view.updated_at < previous.updated_at { return false; }
    let mut goal = json!({"id":view.id,"revision":view.revision,"objective":view.objective,"phase":view.phase,"maxGoalRounds":view.max_goal_rounds});
    if let Some(reason) = &view.blocked_reason { goal["blockedReason"] = json!(reason); }
    let operation = if view.phase == "blocked" { "block" } else { "pause" };
    ledger.changes.iter().any(|change| change == &json!({"kind":"goal/change","version":1,"operation":operation,"goal":goal,"roundsStarted":view.rounds_started,"createdAt":view.created_at,"updatedAt":view.updated_at}))
}

impl DshHostActions {
    /// Expiry is uncertainty, never permission to replay a local mutation or
    /// release its native owner. At most the bounded active queue is scanned.
    fn goal_expire_requests(&self, state: &mut super::HostState, db: &Database, runtime: Option<&str>, session: Option<&str>) -> Result<(), String> {
        let mut statement = db.conn.prepare("SELECT record FROM dsh_goal_requests WHERE status IN ('queued','prepared','delivered','executing') AND (?1 IS NULL OR runtime_id=?1) AND (?2 IS NULL OR session_id=?2) ORDER BY rowid LIMIT 128").map_err(|e|e.to_string())?;
        let rows = statement.query_map(params![runtime,session],|r|r.get::<_,String>(0)).map_err(|e|e.to_string())?.collect::<rusqlite::Result<Vec<_>>>().map_err(|e|e.to_string())?; drop(statement);
        for raw in rows {
            let mut saved: Request = decode(&raw)?;
            if saved.expires_at > now_ms() { continue; }
            if saved.public.run_id.is_some() {
                state.goal_revoked.insert((saved.owner.runtime_id.clone(),saved.owner.runtime_generation.clone(),saved.owner.session_id.clone()));
                if let Some(run_id)=&saved.public.run_id { input::seal_run_memory(state,&saved.owner.runtime_id,&saved.owner.runtime_generation,run_id); }
                self.foreground.revoke_session(&saved.owner.runtime_id,&saved.owner.runtime_generation,&saved.owner.session_id)?;
            }
            invalidate(&db.conn,&mut saved,"The exact goal mutation lease expired; inspect its outcome before recovery")?;
        }
        Ok(())
    }
    pub fn goal_submit(&self, runtime_id: &str, session_id: &str, project_id: Option<&str>, request_id: &str, operation: DshGoalOperation) -> Result<DshGoalRequest, String> {
        uuid::Uuid::parse_str(request_id).map_err(|_| "Mint a UUID before submitting a goal control")?;
        let mut state = self.state.lock().map_err(|e| e.to_string())?;
        let db = self.agent.db.lock().map_err(|e| e.to_string())?;
        let session = require_session(&db, session_id, project_id)?;
        self.goal_expire_requests(&mut state,&db,None,None)?;
        if let Some(saved) = request(&db.conn, request_id)? { if saved.public.session_id != session.id || saved.public.runtime_id != runtime_id || saved.public.operation != operation { return Err("Goal request ID already identifies other work".into()); } return Ok(saved.public); }
        let active = state.active.as_ref().filter(|r| r.id == runtime_id).ok_or("The exact Harness runtime is unavailable")?;
        let authority = resolve_authority(&db, active, &session.sdk_session_id)?;
        if operation.revoking() { revocation_reference(&db.conn,&authority,&operation)?; state.goal_revoked.insert(revocation_key(&authority)); if let Some(owned)=occupied_run(&db.conn,&authority.session.id)? { input::seal_run_memory(&mut state,runtime_id,&authority.runtime.generation,&owned.public.id); } self.foreground.revoke_session(runtime_id, &authority.runtime.generation, &session.id)?; }
        let tx = db.conn.unchecked_transaction().map_err(|e| e.to_string())?;
        let saved = prepare_request(&tx, &authority, request_id, operation, true, None, None)?;
        tx.commit().map_err(|e| e.to_string())?;
        let request = saved.public;
        if request.operation.acquiring() { state.goal_revoked.remove(&revocation_key(&authority)); self.foreground.allow_session(runtime_id,&authority.runtime.generation,&session.id)?; }
        drop(db); drop(state);
        if request.operation.revoking() { self.goal_cancel_native_actions(&request.session_id, &request.runtime_id)?; }
        self.changed.notify_waiters(); Ok(request)
    }
    pub fn goal_request(&self, session_id: &str, project_id: Option<&str>, request_id: &str) -> Result<DshGoalRequest, String> {
        let mut state = self.state.lock().map_err(|e|e.to_string())?;
        let db = self.agent.db.lock().map_err(|e| e.to_string())?; let session = require_session(&db, session_id, project_id)?;
        self.goal_expire_requests(&mut state,&db,None,Some(session_id))?;
        let saved = request(&db.conn, request_id)?.ok_or("Goal request not found")?;
        if saved.owner.session_id != session.id || saved.owner.project_id.as_deref() != project_id { return Err("Goal request belongs to another conversation".into()); } Ok(saved.public)
    }
    pub fn goal_snapshot(&self, session_id: &str, project_id: Option<&str>) -> Result<DshGoalSnapshot, String> {
        let mut state = self.state.lock().map_err(|e| e.to_string())?; let db = self.agent.db.lock().map_err(|e| e.to_string())?;
        let session = require_session(&db, session_id, project_id)?;
        self.goal_expire_requests(&mut state,&db,None,Some(session_id))?;
        let mut saved = mirror(&db.conn, session_id)?; let mut owned = occupied_run(&db.conn, session_id)?;
        if saved.as_ref().is_some_and(|m| m.owner.sdk_session_id != session.sdk_session_id || m.owner.project_id.as_deref() != project_id || session.provider_fingerprint.as_deref() != Some(m.owner.provider_fingerprint.as_str())) { return Err("Goal mirror belongs to another saved provider/session".into()); }
        let live = saved.as_ref().is_some_and(|m| state.active.as_ref().filter(|a| a.id == m.owner.runtime_id && a.generation == m.owner.runtime_generation).and_then(|a| resolve_authority(&db, a, &session.sdk_session_id).ok()).is_some_and(|a| m.owner.matches(&a)));
        let memory_revoked = owned.as_ref().is_some_and(|r|state.goal_revoked.contains(&(r.owner.runtime_id.clone(),r.owner.runtime_generation.clone(),r.owner.session_id.clone())));
        let memory_uncertain = memory_revoked && owned.as_ref().is_some_and(|r|r.public.revoked_at.is_none());
        // A failed journal write cannot make the display claim live authority
        // that the same-process synchronous cancellation gate already removed.
        if memory_revoked {
            if let Some(value)=&mut owned { value.public.revoked_at=value.public.revoked_at.or(Some(now_ms())); if matches!(value.public.state.as_str(),"active"|"preparing") { value.public.state="stopping".into(); } }
            if let Some(value)=&mut saved { if let Some(goal)=&mut value.goal { goal.activation="disarmed".into(); } }
        }
        Ok(DshGoalSnapshot { session_id: session_id.into(), project_id: project_id.map(str::to_owned), goal: saved.as_ref().and_then(|m| m.goal.clone()), run: owned.as_ref().map(|r| r.public.clone()), stale: !live, reconcile_required: saved.as_ref().is_some_and(|m| m.reconcile_required) || owned.as_ref().is_some_and(|r| matches!(r.public.state.as_str(), "reconcile_required" | "interrupted")) || memory_uncertain, updated_at: saved.map(|m| m.updated_at) })
    }
    pub async fn goal_prepare(&self, runtime: &str, input: GoalPrepare) -> Result<DshGoalPermit, String> {
        let until = tokio::time::Instant::now() + Duration::from_secs(2);
        loop { match self.goal_prepare_once(runtime, &input) { Ok(Some(value)) => return Ok(value), Ok(None) if tokio::time::Instant::now() < until => tokio::time::sleep(Duration::from_millis(10)).await, Ok(None) => return Err("Goal tool source was not observed before its bounded admission deadline".into()), Err(error) => return Err(error) } }
    }
    fn goal_prepare_once(&self, runtime: &str, input: &GoalPrepare) -> Result<Option<DshGoalPermit>, String> {
        positive(input.turn)?; positive(input.step)?; identifier(&input.message_id)?;
        let mut state = self.state.lock().map_err(|e| e.to_string())?; let db = self.agent.db.lock().map_err(|e| e.to_string())?;
        let active = state.active.as_ref().filter(|a| a.id == runtime).ok_or("Goal runtime is unavailable")?;
        let authority = resolve_authority(&db, active, &input.sdk_session_id)?;
        if authority.member.is_some() { return Err("Goal mutations require the exact top-level Agent".into()); }
        self.goal_expire_requests(&mut state,&db,None,None)?;
        let ledger = source(&db.conn, &GoalOwner::capture(&authority))?;
        if ledger.open_turn != Some(input.turn) || ledger.step_turn != Some(input.turn) || ledger.step != Some(input.step) || ledger.calls.get(&input.request_id) != Some(&(input.turn,input.step)) { return Ok(None); }
        let Some(message) = ledger.messages.get(&input.message_id) else { return Ok(None); };
        let goal = occupied_run(&db.conn, &authority.session.id)?;
        let exact_human = match &goal {
            Some(owned)=>input::human_source_authorized(&db.conn,owned,&input.message_id,input.turn)?,
            None=>input::promoted_initial_message(&db.conn,&authority,Some(input.turn))?.as_deref()==Some(input.message_id.as_str()),
        };
        let human = message.accepted && message.turn == Some(input.turn) && message.source == json!({"kind":"user"}) && exact_human;
        let automatic = goal.as_ref().is_some_and(|r| r.owner.matches(&authority) && r.public.turn == Some(input.turn) && r.public.step == Some(input.step) && r.public.admission_id.is_some() && r.public.revoked_at.is_none() && message.accepted && message.turn == Some(input.turn) && message.source == json!({"kind":"goal","goalId":r.public.goal_id,"revision":r.public.goal_revision,"round":r.reserved_round.unwrap_or(r.public.last_round)}));
        if !human && (input.operation.human_only() || !automatic) { return Err("This goal mutation lacks direct human or exact current-round authority".into()); }
        if input.operation.revoking() { revocation_reference(&db.conn,&authority,&input.operation)?; state.goal_revoked.insert(revocation_key(&authority)); if let Some(owned)=occupied_run(&db.conn,&authority.session.id)? { input::seal_run_memory(&mut state,runtime,&authority.runtime.generation,&owned.public.id); } self.foreground.revoke_session(runtime, &authority.runtime.generation, &authority.session.id)?; }
        let tx = db.conn.unchecked_transaction().map_err(|e| e.to_string())?;
        let saved = prepare_request(&tx, &authority, &input.request_id, input.operation.clone(), false, Some(input.turn), Some(input.step))?;
        tx.commit().map_err(|e| e.to_string())?;
        if saved.public.operation.acquiring() { state.goal_revoked.remove(&revocation_key(&authority)); self.foreground.allow_session(runtime,&authority.runtime.generation,&authority.session.id)?; }
        let permit = saved.permit(); let session = authority.session.id; let revoke = saved.public.operation.revoking(); drop(db); drop(state);
        if revoke { self.goal_cancel_native_actions(&session, runtime)?; }
        Ok(Some(permit))
    }
    pub async fn goal_next(&self, runtime: &str, wait_ms: u64) -> Result<Option<DshGoalPermit>, String> {
        let until = tokio::time::Instant::now() + Duration::from_millis(wait_ms.min(20_000));
        loop { let notified = self.changed.notified(); if let Some(value) = self.goal_deliver(runtime)? { return Ok(Some(value)); } if tokio::time::timeout_at(until, notified).await.is_err() { return Ok(None); } }
    }
    fn goal_deliver(&self, runtime: &str) -> Result<Option<DshGoalPermit>, String> {
        let mut state = self.state.lock().map_err(|e| e.to_string())?; let db = self.agent.db.lock().map_err(|e| e.to_string())?;
        self.goal_expire_requests(&mut state,&db,Some(runtime),None)?;
        let Some(active) = state.active.as_ref().filter(|a| a.id == runtime) else { return Ok(None); };
        let mut statement = db.conn.prepare("SELECT record FROM dsh_goal_requests WHERE runtime_id=?1 AND runtime_generation=?2 AND status='queued' ORDER BY rowid LIMIT 1").map_err(|e| e.to_string())?;
        let raw: Option<String> = statement.query_row(params![runtime,active.generation], |r| r.get(0)).optional().map_err(|e| e.to_string())?; drop(statement);
        let Some(raw) = raw else { return Ok(None); }; let mut saved: Request = decode(&raw)?;
        let a = resolve_authority(&db, active, &saved.owner.sdk_session_id)?;
        if !saved.owner.matches(&a) || saved.expires_at <= now_ms() { invalidate(&db.conn, &mut saved, "Goal control expired or ownership changed")?; return Ok(None); }
        saved.public.status = "delivered".into(); saved.public.updated_at = now_ms(); save_request(&db.conn, &saved)?; Ok(Some(saved.permit()))
    }
    pub fn goal_claim(&self, runtime: &str, input: GoalClaim) -> Result<DshGoalPermit, String> {
        let mut state = self.state.lock().map_err(|e| e.to_string())?; let db = self.agent.db.lock().map_err(|e| e.to_string())?;
        self.goal_expire_requests(&mut state,&db,Some(runtime),None)?;
        let active = state.active.as_ref().filter(|a| a.id == runtime).ok_or("Goal runtime stopped")?;
        let a = resolve_authority(&db, active, &input.sdk_session_id)?; let mut saved = request(&db.conn, &input.request_id)?.ok_or("Goal request not found")?;
        if !saved.public.operation.revoking() && !matches!(saved.public.operation,DshGoalOperation::Inspect | DshGoalOperation::Reconcile { .. }) { guard_runtime(&state,&a)?; }
        if !saved.owner.matches(&a) || saved.lease != input.lease || saved.claimed || saved.completed || saved.expires_at <= now_ms() || !matches!(saved.public.status.as_str(), "prepared" | "delivered") { return Err("Goal claim is expired, revoked or already consumed".into()); }
        if saved.public.operation.reference().is_some() { check_reference(&saved.public.operation, current_view(&db.conn, &a)?.as_ref())?; }
        let executing: bool = db.conn.query_row("SELECT EXISTS(SELECT 1 FROM dsh_goal_requests WHERE session_id=?1 AND request_id!=?2 AND status='executing')", params![a.session.id,input.request_id], |r| r.get(0)).map_err(|e| e.to_string())?;
        if executing { return Err("Another exact goal mutation is still executing; inspect before retrying".into()); }
        if let Some(id) = &saved.public.run_id { let owned = run(&db.conn, id)?; if !owned.owner.matches(&a) || !owned.occupied || (owned.public.revoked_at.is_some() && !saved.public.operation.revoking() && !matches!(saved.public.operation, DshGoalOperation::Inspect)) { return Err("Goal run was revoked before mutation".into()); } }
        saved.claimed = true; saved.public.status = "executing".into(); saved.public.updated_at = now_ms(); saved.expires_at = now_ms() + CLAIM_TTL; save_request(&db.conn, &saved)?; Ok(saved.permit())
    }
    pub fn goal_commit(&self, runtime: &str, input: GoalCommit) -> Result<DshGoalSnapshot, String> {
        let mut state = self.state.lock().map_err(|e| e.to_string())?; let db = self.agent.db.lock().map_err(|e| e.to_string())?;
        let mut saved = request(&db.conn, &input.request_id)?.ok_or("Unknown goal result")?;
        if saved.owner.runtime_id != runtime || saved.owner.sdk_session_id != input.sdk_session_id || saved.lease != input.lease || !saved.claimed || saved.completed { return Err("Goal result lacks its exact single-use claim".into()); }
        let a = state.active.as_ref().filter(|a| a.id == runtime).and_then(|active| resolve_authority(&db, active, &input.sdk_session_id).ok());
        let authoritative = saved.expires_at > now_ms() && a.as_ref().is_some_and(|a| saved.owner.matches(a));
        let valid_view = input.goal.as_ref().map_or(Ok(()),validate_view);
        let view_well_formed = valid_view.is_ok();
        let validation = valid_view.and_then(|_|validate_commit(&saved.public.operation, input.goal.as_ref()));
        let recovery_error=if authoritative&&input.error.is_none()&&validation.is_ok(){
            if let DshGoalOperation::Reconcile{ticket_id}=&saved.public.operation{recovery::join_leases(&db,a.as_ref().ok_or("Recovery authority disappeared")?,ticket_id,input.goal.as_ref()).err()}else{None}
        }else{None};
        let tx = db.conn.unchecked_transaction().map_err(|e| e.to_string())?;
        saved.completed = true; saved.public.updated_at = now_ms(); saved.public.error = input.error.or_else(|| validation.err().or(recovery_error).map(|message| DshGoalReason { code: "FRIDAY_GOAL_RESULT_UNCONFIRMED".into(), message }));
        let mut uncertain = !authoritative || saved.public.error.is_some();
        if !uncertain {
            if let DshGoalOperation::Reconcile { ticket_id }=&saved.public.operation {
                // Consumption releases the old occupied owner and marks the
                // exact preview spent. Any write failure must escape this
                // transaction so Drop rolls both writes back together.
                recovery::consume(&tx,a.as_ref().ok_or("Recovery authority disappeared")?,ticket_id,input.goal.as_ref())?;
            }
        }
        if let Some(id) = &saved.public.run_id {
            let mut owned = run(&tx, id)?;
            if !uncertain { if let Some(view) = &input.goal {
                let ledger=source(&tx,&owned.owner)?;
                let counter_error=match confirm_reserved(&mut owned,&ledger,view) { Ok(true)=>None,Ok(false)=>Some("The accepted round counter has no exact persisted source yet".into()),Err(error)=>Some(error) };
                if let Some(message)=counter_error {
                    uncertain=true;
                    saved.public.error=Some(DshGoalReason{code:"FRIDAY_GOAL_COUNTER_UNCONFIRMED".into(),message});
                } else {
                    owned.public.goal_id = Some(view.id.clone()); owned.public.goal_revision = Some(view.revision);
                    if view.phase == "active" && view.activation == "armed" && owned.public.revoked_at.is_none() { owned.public.state = "active".into(); }
                    else if owned.public.revoked_at.is_none() { owned.public.state = "closing".into(); }
                }
            } else { owned.public.state = "closing".into(); } }
            if uncertain {
                state.goal_revoked.insert((owned.owner.runtime_id.clone(),owned.owner.runtime_generation.clone(),owned.owner.session_id.clone()));
                input::seal_run_memory(&mut state,&owned.owner.runtime_id,&owned.owner.runtime_generation,&owned.public.id);
                self.foreground.revoke_session(&owned.owner.runtime_id,&owned.owner.runtime_generation,&owned.owner.session_id)?;
                owned.public.state = "reconcile_required".into(); owned.public.revoked_at = Some(now_ms());
            } else if input.goal.as_ref().is_none_or(|goal|goal.activation=="disarmed") {
                input::seal_run_memory(&mut state,&owned.owner.runtime_id,&owned.owner.runtime_generation,&owned.public.id);
                // Terminal tools retain a text-only same-turn deferred wrapup.
                // Closing state denies native calls; the foreground gate also
                // fences already-registered late process starts. Only explicit
                // cancellation/uncertainty revokes the whole model-step gate.
                self.foreground.revoke_session(&owned.owner.runtime_id,&owned.owner.runtime_generation,&owned.owner.session_id)?;
            }
            owned.public.updated_at = now_ms(); save_run(&tx, &owned)?;
        }
        saved.public.status = if uncertain { "reconcile_required" } else { "succeeded" }.into();
        if authoritative && view_well_formed {
            let unresolved = occupied_run(&tx, &saved.owner.session_id)?.is_some_and(|r| !r.owner.eq(&saved.owner) || matches!(r.public.state.as_str(), "reconcile_required" | "interrupted"));
            save_mirror(&tx, &Mirror { owner: saved.owner.clone(), goal: input.goal.clone(), updated_at: now_ms(), reconcile_required: uncertain || unresolved })?;
        } else if let Some(mut value)=mirror(&tx,&saved.owner.session_id)? {
            if value.owner==saved.owner { value.reconcile_required=true; if let Some(goal)=&mut value.goal { goal.activation="disarmed".into(); } save_mirror(&tx,&value)?; }
        }
        if authoritative && !uncertain && matches!(saved.public.operation,DshGoalOperation::Inspect) { recovery::record_inspection(&tx,&saved,&input.goal)?; }
        save_request(&tx, &saved)?; tx.commit().map_err(|e| e.to_string())?;
        let session = saved.owner.session_id.clone(); let project = saved.owner.project_id.clone(); drop(db); drop(state);
        self.changed.notify_waiters(); self.goal_snapshot(&session, project.as_deref())
    }
    pub async fn goal_observe(&self, runtime: &str, input: GoalObserve) -> Result<DshGoalSnapshot, String> {
        let until = tokio::time::Instant::now() + Duration::from_secs(2);
        loop { match self.goal_observe_once(runtime, &input) { Ok(Some(value)) => return Ok(value), Ok(None) if tokio::time::Instant::now() < until => tokio::time::sleep(Duration::from_millis(10)).await, Ok(None) => return Err("Accepted goal counter source was not observed before its deadline".into()), Err(error) => return Err(error) } }
    }
    fn goal_observe_once(&self, runtime: &str, input: &GoalObserve) -> Result<Option<DshGoalSnapshot>, String> {
        if let Some(view) = &input.goal { validate_view(view)?; }
        let mut state = self.state.lock().map_err(|e| e.to_string())?; let db = self.agent.db.lock().map_err(|e| e.to_string())?;
        let active = state.active.as_ref().filter(|a| a.id == runtime).ok_or("Goal runtime unavailable")?; let a = resolve_authority(&db, active, &input.sdk_session_id)?;
        let mut owned = run(&db.conn, &input.run_id)?; if !owned.owner.matches(&a) || !owned.occupied { return Err("Goal observation belongs to another run".into()); }
        let previous=mirror(&db.conn,&a.session.id)?.and_then(|saved|saved.goal);
        if let Some(view) = &input.goal {
            let ledger=source(&db.conn,&owned.owner)?;
            if owned.public.goal_id.as_deref() != Some(view.id.as_str()) { return Err("Goal notification changed its uncommitted goal identity".into()); }
            if owned.public.goal_revision != Some(view.revision) {
                let previous=previous.as_ref().ok_or("Driver goal transition has no exact prior snapshot")?;
                if !driver_transition(&owned,previous,view,&ledger) { return Ok(None); }
                owned.public.goal_revision=Some(view.revision);owned.public.state="closing".into();
            } else if previous.as_ref().is_none_or(|old|old.id!=view.id || old.revision!=view.revision || old.objective!=view.objective || old.phase!=view.phase || old.max_goal_rounds!=view.max_goal_rounds || old.blocked_reason!=view.blocked_reason || old.created_at!=view.created_at || old.updated_at!=view.updated_at) {
                return Err("A same-revision goal observation changed its committed definition".into());
            }
            if !confirm_reserved(&mut owned,&ledger,view)? { return Ok(None); }
        } else if previous.is_some() { return Err("A goal observation cannot clear an uncommitted goal identity".into()); }
        if input.goal.as_ref().is_none_or(|g| g.phase != "active" || g.activation != "armed") {
            if owned.public.state == "active" { owned.public.state = "closing".into(); }
            input::seal_run_memory(&mut state,runtime,&a.runtime.generation,&owned.public.id);
            self.foreground.revoke_session(runtime,&a.runtime.generation,&a.session.id)?;
            if input.goal.as_ref().is_some_and(|goal|goal.phase=="paused") {
                state.goal_revoked.insert(revocation_key(&a));
                owned.public.revoked_at=owned.public.revoked_at.or(Some(now_ms()));
            }
        }
        owned.public.updated_at = now_ms(); save_run(&db.conn, &owned)?;
        save_mirror(&db.conn, &Mirror { owner: owned.owner.clone(), goal: input.goal.clone(), updated_at: now_ms(), reconcile_required: owned.public.state == "reconcile_required" })?;
        let session = a.session.id; let project = a.session.project_id; drop(db); drop(state); self.goal_snapshot(&session, project.as_deref()).map(Some)
    }
    pub async fn goal_admit(&self, runtime: &str, input: GoalAdmission) -> Result<Value, String> {
        // stdout and authenticated callback connections are independently queued.
        // Wait only for exact durable source evidence; never synthesize a start.
        let until = tokio::time::Instant::now() + Duration::from_secs(2);
        loop { match self.goal_admit_once(runtime, &input) { Ok(Some(value)) => return Ok(value), Ok(None) if tokio::time::Instant::now() < until => tokio::time::sleep(Duration::from_millis(10)).await, Ok(None) => return Err("The exact goal turn/source was not observed; execution remains unadmitted".into()), Err(error) => return Err(error) } }
    }
    fn goal_admit_once(&self, runtime: &str, input: &GoalAdmission) -> Result<Option<Value>, String> {
        positive(input.turn)?; positive(input.step)?; if let Some(g) = &input.goal { validate_view(g)?; }
        if !input.human_inputs.is_empty() && (input.message_id.is_some() || input.round.is_some()) { return Err("An admission cannot mix automatic and human input sources".into()); }
        let state = self.state.lock().map_err(|e| e.to_string())?; let db = self.agent.db.lock().map_err(|e| e.to_string())?;
        let active = state.active.as_ref().filter(|a| a.id == runtime).ok_or("Goal runtime was revoked")?; let a = resolve_authority(&db, active, &input.sdk_session_id)?;
        guard_runtime(&state,&a)?;
        let mut owned = run(&db.conn, &input.run_id)?;
        if !owned.owner.matches(&a) || !owned.occupied || owned.public.revoked_at.is_some() || !matches!(owned.public.state.as_str(), "active" | "closing") { return Err("Goal execution authority is absent or revoked".into()); }
        let ledger = source(&db.conn, &owned.owner)?;
        if ledger.open_turn != Some(input.turn) { return Ok(None); }
        if let Some(view)=&input.goal { if !confirm_reserved(&mut owned,&ledger,view)? { return Ok(None); } }
        if owned.public.turn == Some(input.turn) && owned.public.step == Some(input.step) && owned.public.admission_id.is_some() {
            if owned.last_admission.is_none() && input.message_id.is_none() && input.round.is_none() && input.human_inputs.is_empty()
                && ledger.step == Some(input.step) && ledger.step_turn == Some(input.turn)
                && input.goal.as_ref().is_some_and(|view| owned.public.goal_id.as_deref() == Some(view.id.as_str()) && owned.public.goal_revision == Some(view.revision) && view.rounds_started == owned.public.last_round) {
                owned.last_admission = Some(input.clone()); save_run(&db.conn, &owned)?;
                return Ok(Some(json!({"runId":owned.public.id,"admissionId":owned.public.admission_id,"turn":input.turn,"step":input.step})));
            }
            if owned.last_admission.as_ref() != Some(input) { return Err("Repeated goal admission changed its exact proof".into()); }
            return Ok(Some(json!({"runId":owned.public.id,"admissionId":owned.public.admission_id,"turn":input.turn,"step":input.step})));
        }
        let tx=db.conn.unchecked_transaction().map_err(|error|error.to_string())?;
        if !input.human_inputs.is_empty() {
            input::admit_human_batch(&tx,&state,&a,&owned,&ledger,input)?;
        } else if let (Some(message_id), Some(round)) = (&input.message_id, input.round) {
            let Some(fact) = ledger.messages.get(message_id) else { return Ok(None); };
            let view = input.goal.as_ref().ok_or("Automatic goal round has no exact view")?;
            if owned.public.state != "active" || view.phase != "active" || view.activation != "armed" || owned.public.goal_id.as_deref() != Some(view.id.as_str()) || owned.public.goal_revision != Some(view.revision)
                || round != owned.public.last_round.checked_add(1).ok_or("Goal counter overflow")? || round > view.max_goal_rounds
                || fact.source != json!({"kind":"goal","goalId":view.id,"revision":view.revision,"round":round}) { return Err("Goal round does not match its exact persisted source/cap/revision".into()); }
            if owned.reserved_round.is_some() || view.rounds_started != owned.public.last_round || (fact.accepted && fact.turn != Some(input.turn)) { return Err("Goal round is already reserved or has a mismatched accepted boundary".into()); }
            owned.reserved_round = Some(round);
            owned.reserved_source = Some(fact.source.clone());
            input::automatic_boundary(&tx,&owned,input.turn,input.step)?;
        } else if input.message_id.is_some() || input.round.is_some() || owned.public.turn != Some(input.turn) || owned.public.step.is_none_or(|s| input.step != s.saturating_add(1)) { return Err("A continuation must remain in the exact admitted turn".into()); }
        if next_source_step(&ledger, input.turn)? != input.step { return Err("Goal admission does not precede the exact next model step".into()); }
        if input.goal.as_ref().is_some_and(|view| owned.public.goal_id.as_deref() != Some(view.id.as_str()) || owned.public.goal_revision != Some(view.revision)) { return Err("Goal continuation changed the exact committed goal reference".into()); }
        owned.last_admission = Some(input.clone());
        owned.public.turn = Some(input.turn); owned.public.step = Some(input.step); owned.public.admission_id = Some(uuid::Uuid::now_v7().to_string()); owned.public.updated_at = now_ms(); save_run(&tx, &owned)?;
        tx.commit().map_err(|error|error.to_string())?;
        Ok(Some(json!({"runId":owned.public.id,"admissionId":owned.public.admission_id,"turn":input.turn,"step":input.step})))
    }
    pub async fn goal_action(&self, runtime: &str, input: GoalAction) -> Result<Value, String> {
        let until = tokio::time::Instant::now() + Duration::from_secs(2);
        loop { match self.goal_action_once(runtime, &input) { Ok(Some(value)) => return Ok(value), Ok(None) if tokio::time::Instant::now() < until => tokio::time::sleep(Duration::from_millis(10)).await, Ok(None) => return Err("Native action's exact goal model-call source was not observed".into()), Err(error) => return Err(error) } }
    }
    fn goal_action_once(&self, runtime: &str, input: &GoalAction) -> Result<Option<Value>, String> {
        identifier(&input.call_id)?;
        let state = self.state.lock().map_err(|e| e.to_string())?; let db = self.agent.db.lock().map_err(|e| e.to_string())?;
        let active = state.active.as_ref().filter(|a| a.id == runtime).ok_or("Goal action runtime was revoked")?; let a = resolve_authority(&db, active, &input.sdk_session_id)?;
        guard_runtime(&state,&a)?;
        verify_actor_proof(&a, (input.member_binding_id.as_deref(), input.root_sdk_session_id.as_deref()))?;
        let Some(owned) = occupied_run(&db.conn, &a.session.id)? else { if input.run_id.is_some() { return Err("Goal action carries a stale run".into()); } return Ok(Some(json!({"authorized":true,"runId":null}))); };
        if !owned.owner.matches(&a) || input.run_id.as_deref() != Some(owned.public.id.as_str()) || owned.public.revoked_at.is_some() || owned.public.state != "active" { return Err("Native action claims are denied after goal revocation or closing".into()); }
        let mut actor_owner = owned.owner.clone(); actor_owner.sdk_session_id = input.sdk_session_id.clone();
        let ledger = source(&db.conn, &actor_owner)?;
        if ledger.open_turn != Some(input.turn) || ledger.step_turn != Some(input.turn) || ledger.step != Some(input.step) || ledger.calls.get(&input.call_id) != Some(&(input.turn,input.step)) { return Ok(None); }
        if a.member.is_none() && (owned.public.turn != Some(input.turn) || owned.public.step != Some(input.step) || owned.public.admission_id.is_none()) { return Err("Native action has no exact admitted root goal step".into()); }
        db.conn.execute("INSERT INTO dsh_goal_calls(runtime_id,runtime_generation,sdk_session_id,call_id,run_id) VALUES(?1,?2,?3,?4,?5) ON CONFLICT DO NOTHING", params![runtime,active.generation,input.sdk_session_id,input.call_id,owned.public.id]).map_err(|e| e.to_string())?;
        guard_claim(&db, &a, &input.call_id)?; input::native_call_fact(&db.conn,&owned,&a,input)?; Ok(Some(json!({"authorized":true,"runId":owned.public.id})))
    }
    pub fn goal_settle(&self, runtime: &str, input: GoalSettle) -> Result<DshGoalSnapshot, String> {
        let mut waiting = None;
        self.goal_settle_once(runtime, &input, &mut waiting)?
            .ok_or_else(|| "Goal activity still has an open or foreign turn".into())
    }
    pub async fn goal_settle_joined(&self, runtime: &str, input: GoalSettle) -> Result<DshGoalSnapshot, String> {
        // stdout and the authenticated callback are independently queued. Keep
        // one request pending for its exact observed turn, never retry errors or
        // post-commit work. No HostState/DB guard survives this synchronous call.
        let until = tokio::time::Instant::now() + Duration::from_secs(2);
        let mut waiting = None;
        loop {
            match self.goal_settle_once(runtime, &input, &mut waiting) {
                Ok(Some(value)) => return Ok(value),
                Ok(None) if tokio::time::Instant::now() < until => tokio::time::sleep(Duration::from_millis(10)).await,
                Ok(None) => return Err("The exact closing goal turn was not observed; cleanup ownership is retained".into()),
                Err(error) => return Err(error),
            }
        }
    }
    fn goal_settle_once(&self, runtime: &str, input: &GoalSettle, waiting: &mut Option<GoalSettlementWait>) -> Result<Option<DshGoalSnapshot>, String> {
        if !input.idle || !input.descendants_joined || input.goal.as_ref().is_some_and(|g| g.activation != "disarmed") { return Err("Goal settlement requires disarmed, joined idle activity".into()); }
        if let Some(view) = &input.goal { validate_view(view)?; }
        let mut state = self.state.lock().map_err(|e| e.to_string())?; let db = self.agent.db.lock().map_err(|e| e.to_string())?;
        let active = state.active.as_ref().filter(|a| a.id == runtime).ok_or("Goal settlement runtime is unavailable")?; let a = resolve_authority(&db, active, &input.sdk_session_id)?;
        let mut owned = run(&db.conn, &input.run_id)?;
        if !owned.owner.matches(&a) || !owned.occupied { return Err("Goal activity still has an open or foreign turn".into()); }
        let current = mirror(&db.conn, &a.session.id)?.ok_or("Goal settlement requires the exact current upstream snapshot")?;
        if !current.owner.matches(&a) || current.goal != input.goal { return Err("Goal settlement changed its observed upstream snapshot".into()); }
        if owned.public.state != "reconcile_required" {
            if let Some(view) = &input.goal { if owned.public.goal_id.as_deref() != Some(view.id.as_str()) || owned.public.goal_revision != Some(view.revision) { return Err("Goal settlement has a stale revision".into()); } }
        }
        let ledger = source(&db.conn, &owned.owner)?;
        let memory_revoked = state.goal_revoked.contains(&revocation_key(&a));
        if let Some(expected) = waiting.as_ref() {
            if !expected.matches(&owned, &current, memory_revoked) || ledger.last_turn != Some(expected.turn)
                || ledger.open_turn.is_some_and(|turn| turn != expected.turn) {
                return Err("Goal settlement owner or turn changed while awaiting its exact source end".into());
            }
        }
        // A failed Stop journal write may revoke authority before its durable
        // run fields change. Settlement must not erase that unresolved outcome.
        if memory_revoked && owned.public.revoked_at.is_none() {
            return Err("Goal settlement retains an unconfirmed synchronous revocation".into());
        }
        if let Some(turn) = ledger.open_turn {
            if ledger.last_turn != Some(turn) { return Err("The closing goal source has no corroborated turn anchor".into()); }
            if waiting.is_none() {
                *waiting = Some(GoalSettlementWait { owner: owned.owner.clone(), run: owned.public.clone(),
                    turn, reconcile_required: current.reconcile_required, memory_revoked });
            }
            // This is the only pending result, before any release mutation.
            return Ok(None);
        }
        self.foreground.session_settled(runtime, &owned.owner.runtime_generation, &owned.owner.session_id)?;
        cleanup_joined(&db, &owned.owner)?;
        let tx = db.conn.unchecked_transaction().map_err(|e| e.to_string())?;
        owned.occupied = false; owned.public.state = "released".into(); owned.public.revoked_at = owned.public.revoked_at.or(Some(now_ms())); owned.public.updated_at = now_ms(); save_run(&tx, &owned)?;
        save_mirror(&tx, &Mirror { owner: owned.owner, goal: input.goal.clone(), updated_at: now_ms(), reconcile_required: false })?; tx.commit().map_err(|e| e.to_string())?;
        state.goal_revoked.remove(&revocation_key(&a)); self.foreground.allow_session(runtime,&a.runtime.generation,&a.session.id)?;
        let session = a.session.id; let project = a.session.project_id; drop(db); drop(state); self.changed.notify_waiters(); self.goal_snapshot(&session, project.as_deref()).map(Some)
    }
    pub(super) fn goal_deactivate(&self, runtime: &str, generation: Option<&str>) -> Result<(), String> {
        let db = self.agent.db.lock().map_err(|e| e.to_string())?; revoke_where(&db.conn, Some(runtime), generation, "Owning runtime revoked goal execution")?; self.changed.notify_waiters(); Ok(())
    }
    fn goal_cancel_native_actions(&self, session: &str, runtime: &str) -> Result<(), String> {
        let ids = {
            let db = self.agent.db.lock().map_err(|e| e.to_string())?;
            let mut statement = db.conn.prepare("SELECT id FROM dsh_host_actions WHERE session_id=?1 AND runtime_id=?2 AND status NOT IN ('completed','failed','refused','cancelled','interrupted')").map_err(|e| e.to_string())?;
            let rows = statement.query_map(params![session,runtime], |r| r.get::<_,String>(0)).map_err(|e| e.to_string())?.collect::<rusqlite::Result<Vec<_>>>().map_err(|e| e.to_string())?;
            rows
        };
        let mut errors = Vec::new();
        for id in ids { if let Err(error) = self.stop_action(&id,"cancelled","The exact goal owner revoked native execution before cleanup joins") { errors.push(error); } }
        if errors.is_empty() { Ok(()) } else { Err(errors.join("; ")) }
    }
    pub(crate) fn goal_runtime_joined(&self, runtime: &str, generation: &str) -> Result<(), String> {
        if !self.runtime_generation_revoked(runtime, generation)? { return Err("Goal generation still has native execution authority".into()); }
        let db = self.agent.db.lock().map_err(|e| e.to_string())?;
        input::runtime_joined(&db.conn,runtime,generation)?;
        let mut statement = db.conn.prepare("SELECT record FROM dsh_goal_runs WHERE runtime_id=?1 AND runtime_generation=?2 AND occupied=1").map_err(|e| e.to_string())?;
        let rows = statement.query_map(params![runtime,generation], |r| r.get::<_, String>(0)).map_err(|e| e.to_string())?.collect::<rusqlite::Result<Vec<_>>>().map_err(|e| e.to_string())?; drop(statement);
        for raw in rows { let mut owned: Run = decode(&raw)?; cleanup_joined(&db, &owned.owner)?; owned.occupied = false; owned.public.state = "interrupted".into(); owned.public.revoked_at = Some(now_ms()); owned.public.updated_at = now_ms(); save_run(&db.conn, &owned)?; }
        Ok(())
    }
}

fn validate_commit(op: &DshGoalOperation, goal: Option<&DshGoalView>) -> Result<(), String> {
    if matches!(op, DshGoalOperation::Inspect | DshGoalOperation::Reconcile { .. }) { return Ok(()); }
    if matches!(op, DshGoalOperation::Clear { .. }) { return if goal.is_none() { Ok(()) } else { Err("Goal clear did not return a tombstone".into()) }; }
    let view = goal.ok_or("Goal mutation did not return its committed view")?;
    if let Some((id, revision)) = op.reference() { let expected = if matches!(op, DshGoalOperation::Stop { .. }) { revision } else { revision.checked_add(1).ok_or("Goal revision overflow")? }; if view.id != id || view.revision != expected { return Err("Committed goal revision does not match the exact mutation".into()); } }
    match op {
        DshGoalOperation::Create { objective, max_goal_rounds } if view.revision != 1 || view.objective != objective.trim() || view.max_goal_rounds != max_goal_rounds.unwrap_or(256) || view.phase != "active" || view.activation != "armed" => return Err("Created goal differs from admitted arguments".into()),
        DshGoalOperation::Edit { objective, max_goal_rounds, .. } if objective.as_ref().is_some_and(|v| v.trim() != view.objective) || max_goal_rounds.is_some_and(|v| v != view.max_goal_rounds) => return Err("Edited goal differs from admitted arguments".into()),
        DshGoalOperation::Pause { .. } if view.phase != "paused" || view.activation != "disarmed" => return Err("Pause did not disarm the goal".into()),
        DshGoalOperation::Resume { .. } if view.phase != "active" || view.activation != "armed" => return Err("Resume did not arm the goal".into()),
        DshGoalOperation::Complete { .. } if view.phase != "complete" => return Err("Goal completion is unconfirmed".into()),
        DshGoalOperation::Block { code, message, .. } if view.phase != "blocked" || view.blocked_reason.as_ref() != Some(&DshGoalReason { code: code.clone(), message: message.trim().into() }) => return Err("Goal blocker differs from admitted arguments".into()),
        DshGoalOperation::Stop { .. } if view.activation != "disarmed" => return Err("Stop did not disarm the goal".into()),
        _ => {}
    }
    Ok(())
}
fn invalidate(conn: &Connection, saved: &mut Request, message: &str) -> Result<(), String> {
    saved.public.status = "reconcile_required".into(); saved.public.updated_at = now_ms(); saved.public.error = Some(DshGoalReason { code: "FRIDAY_GOAL_UNCONFIRMED".into(), message: message.into() });
    if let Some(id) = &saved.public.run_id { let mut owned = run(conn, id)?; owned.public.revoked_at = Some(now_ms()); owned.public.state = "reconcile_required".into(); save_run(conn, &owned)?; }
    save_request(conn, saved)
}
fn revoke_where(conn: &Connection, runtime: Option<&str>, generation: Option<&str>, reason: &str) -> Result<(), String> {
    let mut statement = conn.prepare("SELECT record FROM dsh_goal_runs WHERE occupied=1 AND (?1 IS NULL OR runtime_id=?1) AND (?2 IS NULL OR runtime_generation=?2)").map_err(|e| e.to_string())?;
    let rows = statement.query_map(params![runtime,generation], |r| r.get::<_, String>(0)).map_err(|e| e.to_string())?.collect::<rusqlite::Result<Vec<_>>>().map_err(|e| e.to_string())?; drop(statement);
    for raw in rows { let mut owned: Run = decode(&raw)?; owned.public.revoked_at = Some(now_ms()); owned.public.state = "interrupted".into(); owned.public.updated_at = now_ms(); save_run(conn, &owned)?; if let Some(mut view) = mirror(conn, &owned.owner.session_id)? { if let Some(goal) = &mut view.goal { goal.activation = "disarmed".into(); } view.reconcile_required = true; save_mirror(conn, &view)?; } }
    let mut statement = conn.prepare("SELECT record FROM dsh_goal_requests WHERE status IN ('queued','prepared','delivered','executing') AND (?1 IS NULL OR runtime_id=?1) AND (?2 IS NULL OR runtime_generation=?2)").map_err(|e| e.to_string())?;
    let rows = statement.query_map(params![runtime,generation], |r| r.get::<_, String>(0)).map_err(|e| e.to_string())?.collect::<rusqlite::Result<Vec<_>>>().map_err(|e| e.to_string())?; drop(statement);
    for raw in rows { let mut value: Request = decode(&raw)?; invalidate(conn, &mut value, reason)?; } Ok(())
}
fn cleanup_joined(db: &Database, owner: &GoalOwner) -> Result<(), String> {
    input::require_sender_barrier(&db.conn,owner)?;
    let actions: bool = db.conn.query_row("SELECT EXISTS(SELECT 1 FROM dsh_host_actions WHERE session_id=?1 AND runtime_id=?2 AND status NOT IN ('completed','failed','refused','cancelled','interrupted'))", params![owner.session_id,owner.runtime_id], |r| r.get(0)).map_err(|e| e.to_string())?;
    let jobs: bool = db.conn.query_row("SELECT EXISTS(SELECT 1 FROM dsh_jobs WHERE session_id=?1 AND runtime_id=?2 AND runtime_generation=?3 AND (status NOT IN ('completed','failed','cancelled','interrupted') OR (json_extract(record,'$.spawnAttempted')=1 AND json_extract(record,'$.job.joinedAt') IS NULL)))", params![owner.session_id,owner.runtime_id,owner.runtime_generation], |r| r.get(0)).map_err(|e| e.to_string())?;
    if actions || jobs || !super::members::unsettled_for_root(db, &owner.runtime_id, &owner.runtime_generation, &owner.sdk_session_id)?.is_empty() { return Err("Goal-owned native actions or descendants have not joined".into()); }
    let leased: bool = db.conn.query_row("SELECT EXISTS(SELECT 1 FROM harness_turn_leases WHERE native_session_id=?1 AND ownership!='\"released\"')", params![owner.session_id], |r| r.get(0)).map_err(|e| e.to_string())?;
    if leased { return Err("The initial native turn remains owned or uncertain".into()); } Ok(())
}
pub(super) fn guard_claim(db: &Database, authority: &Authority, call: &str) -> Result<(), String> {
    if !table_exists(&db.conn, "dsh_goal_runs")? { return Ok(()); }
    let owned = occupied_run(&db.conn, &authority.session.id)?;
    if let (Some(owned),Some(member))=(&owned,&authority.member) { member_controls::require_binding(&db.conn,owned,member)?; }
    let mapped: Option<String> = db.conn.query_row("SELECT run_id FROM dsh_goal_calls WHERE runtime_id=?1 AND runtime_generation=?2 AND sdk_session_id=?3 AND call_id=?4", params![authority.runtime.id,authority.runtime.generation,authority.actor_sdk_id(),call], |r| r.get(0)).optional().map_err(|e| e.to_string())?;
    match (owned, mapped) {
        (None, None) => Ok(()),
        (Some(owned), Some(id)) if owned.public.id == id && owned.owner.matches(authority) && owned.public.revoked_at.is_none() && native_effects_open(&owned,authority.actor_sdk_id()) => Ok(()),
        _ => Err("Native action lacks live exact goal-run admission or was revoked".into()),
    }
}
/// Calls already attested in the initiating human frame may race the local
/// create/resume commit. Their exact call mapping was durably promoted during
/// acquisition; preparing grants no member, later-turn or unmapped authority.
fn native_effects_open(owned: &Run, actor: &str) -> bool {
    owned.public.state=="active" || (owned.public.state=="preparing" && actor==owned.owner.sdk_session_id && owned.public.turn.is_some() && owned.public.step.is_some() && owned.public.admission_id.is_some())
}
pub(super) fn guard_stored(db: &Database, authority: &Authority, stored: &StoredAction) -> Result<(), String> { guard_claim(db, authority, &stored.action.call_id) }
pub(super) fn guard_captured(db: &Database, stored: &StoredAction) -> Result<(), String> {
    if !table_exists(&db.conn, "dsh_goal_runs")? { return Ok(()); }
    let owned = occupied_run(&db.conn, &stored.action.session_id)?;
    let mapped: Option<String> = db.conn.query_row("SELECT run_id FROM dsh_goal_calls WHERE runtime_id=?1 AND runtime_generation=?2 AND sdk_session_id=?3 AND call_id=?4", params![stored.action.runtime_id,stored.runtime_generation,stored.action.sdk_session_id,stored.action.call_id], |r| r.get(0)).optional().map_err(|e| e.to_string())?;
    match (owned,mapped) {
        (None,None) => Ok(()),
        (Some(run),Some(id)) if run.public.id == id && run.occupied && run.public.revoked_at.is_none() && native_effects_open(&run,&stored.action.sdk_session_id) && run.owner.runtime_id == stored.action.runtime_id && run.owner.runtime_generation == stored.runtime_generation && run.owner.provider_fingerprint == stored.action.provider_fingerprint && run.owner.root == stored.action.root => Ok(()),
        _ => Err("Native process/invocation admission was revoked with its exact goal owner".into()),
    }
}

#[cfg(test)]
#[path = "dsh_goals_tests.rs"]
mod tests;
