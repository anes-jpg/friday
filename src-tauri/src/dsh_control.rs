//! Durable desktop controls for the pinned upstream Team service.
//! The upstream root log is authoritative. This module only journals native
//! requests and holds a validated display mirror, never an alternate task board.

use super::{require_session, resolve_authority, Authority, DshHostActions};
use crate::memory::db::Database;
use crate::memory::dsh_sessions::DshSessionRecord;
use crate::memory::runs::now_ms;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::time::Duration;

const QUEUE_AGE_MS: i64 = 300_000;
const DELIVERY_AGE_MS: i64 = 15_000;
const EXECUTION_AGE_MS: i64 = 60_000;
const MAX_TASKS: usize = 256;
const MAX_PAGE: usize = 32;
const MAX_SAFE_INTEGER: u64 = 9_007_199_254_740_991;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", rename_all_fields = "camelCase", deny_unknown_fields)]
pub enum DshControlOperation {
    MembersInspect,
    MemberStart { mode: DshMemberMode, name: String, label: String, prompt: String },
    MemberMessage { member_id: String, prompt: String },
    MemberStop { member_id: String, run_id: String },
    MembersStopAll,
    TeamInspect,
    TeamSetEnabled { enabled: bool },
    TeamCreateTask {
        subject: String, description: String,
        #[serde(default)] blocked_by: Vec<String>,
        #[serde(default)] write_scopes: Vec<String>,
    },
    TeamUpdateTask {
        task_id: String, expected_revision: u64, action: DshTeamTaskAction,
        #[serde(default, skip_serializing_if = "Option::is_none")] subject: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")] description: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")] blocked_by: Option<Vec<String>>,
        #[serde(default, skip_serializing_if = "Option::is_none")] write_scopes: Option<Vec<String>>,
        #[serde(default, skip_serializing_if = "Option::is_none")] owner: Option<String>,
    },
}
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DshMemberMode { Spawn, Fork }
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DshTeamTaskAction { Claim, Release, Edit, SetDependencies, Complete, Reopen, Reassign, Delete }

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DshControlRecord {
    pub request_id: String, pub session_id: String, pub project_id: Option<String>,
    pub sdk_session_id: String, pub runtime_id: String, pub runtime_generation: String,
    pub operation: DshControlOperation, pub status: String,
    pub created_at: i64, pub updated_at: i64, pub result: Option<Value>,
    pub error: Option<String>, pub error_code: Option<String>,
    #[serde(default)] pub goal_scope: Option<super::goals::DshGoalMemberScope>,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DshTeamTask {
    pub id: String, pub revision: u64, pub subject: String, pub description: String,
    pub status: String,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub owner_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub owner_name: Option<String>,
    pub blocked_by: Vec<String>, pub write_scopes: Vec<String>, pub ready: bool,
    pub write_scope_warnings: Vec<String>,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DshTeamSnapshot {
    pub session_id: String, pub project_id: Option<String>,
    pub runtime_id: Option<String>, pub runtime_generation: Option<String>,
    pub revision: u64, pub enabled: bool, pub tasks: Vec<DshTeamTask>,
    pub updated_at: Option<i64>, pub stale: bool, pub reconcile_required: bool,
    pub offset: usize, pub limit: usize, pub total: usize,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DshControlPage {
    pub items: Vec<DshControlRecord>, pub offset: usize, pub limit: usize, pub total: usize,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SavedControl {
    record: DshControlRecord, root: String, expected_project_root: Option<String>,
    provider_id: String, provider_fingerprint: String,
    sequence: i64, expires_at: i64, lease: Option<String>,
    claimed: bool, revoked: bool, completed: bool, pending_board: Option<PendingBoard>,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PendingBoard { enabled: bool, tasks: Vec<DshTeamTask>, next_page: usize, complete: bool }
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SavedMirror {
    session_id: String, project_id: Option<String>, sdk_session_id: String,
    runtime_id: String, runtime_generation: String, root: String,
    expected_project_root: Option<String>, provider_id: String, provider_fingerprint: String,
    revision: u64, source_sequence: i64, enabled: bool, tasks: Vec<DshTeamTask>,
    updated_at: i64, reconcile_required: bool,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DshControlDelivery {
    pub request_id: String, pub sdk_session_id: String, pub runtime_generation: String,
    pub operation: DshControlOperation, pub lease: String, pub expires_at: i64,
    pub goal_scope: Option<super::goals::DshGoalMemberScope>,
}
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DshControlBoardPage {
    pub enabled: bool, pub tasks: Vec<DshTeamTask>, pub page: usize, pub complete: bool,
}
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DshControlError { pub message: String, pub code: Option<String> }
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DshControlCompletion {
    pub request_id: String, pub sdk_session_id: String, pub lease: String,
    #[serde(default)] pub snapshot: Option<DshControlBoardPage>,
    #[serde(default)] pub final_result: bool,
    #[serde(default)] pub result: Option<Value>,
    #[serde(default)] pub error: Option<DshControlError>,
}

fn text(value: &str, label: &str, max: usize, nonempty: bool) -> Result<(), String> {
    if nonempty && value.trim().is_empty() || value.chars().count() > max || value.contains('\0') {
        return Err(format!("Invalid {label}; keep it within {max} characters"));
    }
    Ok(())
}
fn identifier(value: &str) -> Result<(), String> {
    text(value, "Team identity", 200, true)?;
    if value.chars().any(char::is_control) { return Err("Team identities cannot contain control characters".into()); }
    Ok(())
}
fn unique_ids(values: &[String]) -> Result<(), String> {
    if values.len() > MAX_TASKS { return Err("Too many Team dependencies".into()); }
    let mut seen = HashSet::new();
    for value in values { identifier(value)?; if !seen.insert(value) { return Err("Duplicate Team dependency".into()); } }
    Ok(())
}
fn scopes(values: &[String]) -> Result<(), String> {
    if values.len() > MAX_TASKS { return Err("Too many advisory write scopes".into()); }
    for value in values { text(value, "advisory write scope", 4096, true)?; }
    Ok(())
}
impl DshControlOperation {
    fn mutation(&self) -> bool { !matches!(self, Self::TeamInspect | Self::MembersInspect) }
    fn members(&self) -> bool {
        matches!(self, Self::MembersInspect | Self::MemberStart { .. } | Self::MemberMessage { .. } | Self::MemberStop { .. } | Self::MembersStopAll)
    }
    fn validate(&self) -> Result<(), String> {
        match self {
            Self::MembersInspect | Self::MembersStopAll => Ok(()),
            Self::MemberStart { name, label, prompt, .. } => {
                text(name, "member name", 64, true)?;
                if name.contains('/') || name.contains('\\') || name.chars().any(char::is_control) {
                    return Err("A member name must be one local name, not a path".into());
                }
                text(label, "member task label", 200, true)?;
                text(prompt, "member prompt", 16384, true)
            }
            Self::MemberMessage { member_id, prompt } => {
                identifier(member_id)?;
                text(prompt, "member message", 16384, true)
            }
            Self::MemberStop { member_id, run_id } => {
                identifier(member_id)?;
                identifier(run_id)
            }
            Self::TeamInspect | Self::TeamSetEnabled { .. } => Ok(()),
            Self::TeamCreateTask { subject, description, blocked_by, write_scopes } => {
                text(subject, "task subject", 200, true)?;
                text(description, "task description", 16384, true)?;
                unique_ids(blocked_by)?; scopes(write_scopes)
            }
            Self::TeamUpdateTask { task_id, expected_revision, action, subject, description, blocked_by, write_scopes, owner } => {
                identifier(task_id)?;
                if *expected_revision == 0 || *expected_revision > MAX_SAFE_INTEGER { return Err("Invalid expected Team task revision".into()); }
                if let Some(value) = subject { text(value, "task subject", 200, true)?; }
                if let Some(value) = description { text(value, "task description", 16384, true)?; }
                if let Some(value) = blocked_by { unique_ids(value)?; }
                if let Some(value) = write_scopes { scopes(value)?; }
                if let Some(value) = owner { identifier(value)?; }
                let valid = match action {
                    DshTeamTaskAction::Edit => (subject.is_some() || description.is_some() || write_scopes.is_some()) && blocked_by.is_none() && owner.is_none(),
                    DshTeamTaskAction::SetDependencies => blocked_by.is_some() && subject.is_none() && description.is_none() && write_scopes.is_none() && owner.is_none(),
                    DshTeamTaskAction::Reassign => subject.is_none() && description.is_none() && blocked_by.is_none() && write_scopes.is_none(),
                    _ => subject.is_none() && description.is_none() && blocked_by.is_none() && write_scopes.is_none() && owner.is_none(),
                };
                if !valid { return Err("Team update contains fields outside its exact action schema".into()); }
                Ok(())
            }
        }
    }
}

pub(super) fn init_schema(db: &Database) -> Result<(), String> {
    db.conn.execute_batch("CREATE TABLE IF NOT EXISTS dsh_controls (
        sequence INTEGER PRIMARY KEY AUTOINCREMENT, request_id TEXT NOT NULL UNIQUE,
        session_id TEXT NOT NULL, runtime_id TEXT NOT NULL, status TEXT NOT NULL, record TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS dsh_controls_owner ON dsh_controls(session_id,sequence);
        CREATE TABLE IF NOT EXISTS dsh_team_mirrors (session_id TEXT PRIMARY KEY,record TEXT NOT NULL);")
        .map_err(|e| e.to_string())?;
    recover(&db.conn, None, None, "The native Harness control connection restarted")
}
fn controls(conn: &Connection, runtime: Option<&str>) -> Result<Vec<SavedControl>, String> {
    let mut statement = conn.prepare("SELECT record FROM dsh_controls WHERE status IN ('queued','delivered','executing') AND (?1 IS NULL OR runtime_id=?1) ORDER BY sequence").map_err(|e| e.to_string())?;
    let raws = statement.query_map(params![runtime], |row| row.get::<_, String>(0)).map_err(|e|e.to_string())?
        .collect::<rusqlite::Result<Vec<_>>>().map_err(|e|e.to_string())?;
    raws.into_iter().map(|raw| serde_json::from_str(&raw).map_err(|_| "Saved Harness control is unreadable".into())).collect()
}
fn load(conn: &Connection, id: &str) -> Result<Option<SavedControl>, String> {
    let raw: Option<String> = conn.query_row("SELECT record FROM dsh_controls WHERE request_id=?1",params![id],|r|r.get(0)).optional().map_err(|e|e.to_string())?;
    raw.map(|raw| serde_json::from_str(&raw).map_err(|_| "Saved Harness control is unreadable".into())).transpose()
}
fn save(conn: &Connection, value: &SavedControl) -> Result<(), String> {
    let raw = serde_json::to_string(value).map_err(|e|e.to_string())?;
    conn.execute("UPDATE dsh_controls SET status=?2,record=?3 WHERE request_id=?1",params![value.record.request_id,value.record.status,raw]).map_err(|e|e.to_string())?;
    Ok(())
}
fn mirror(conn: &Connection, session: &str) -> Result<Option<SavedMirror>, String> {
    let raw: Option<String> = conn.query_row("SELECT record FROM dsh_team_mirrors WHERE session_id=?1",params![session],|r|r.get(0)).optional().map_err(|e|e.to_string())?;
    raw.map(|raw| serde_json::from_str(&raw).map_err(|_| "Saved Team snapshot is unreadable".into())).transpose()
}
fn save_mirror(conn: &Connection, value: &SavedMirror) -> Result<(), String> {
    let raw = serde_json::to_string(value).map_err(|e|e.to_string())?;
    conn.execute("INSERT INTO dsh_team_mirrors(session_id,record) VALUES(?1,?2) ON CONFLICT(session_id) DO UPDATE SET record=excluded.record",params![value.session_id,raw]).map_err(|e|e.to_string())?;
    Ok(())
}
fn mark_reconcile(conn: &Connection, session: &str) -> Result<(), String> {
    if let Some(mut saved) = mirror(conn,session)? { saved.reconcile_required = true; save_mirror(conn,&saved)?; }
    Ok(())
}
fn terminal(status: &str) -> bool { matches!(status,"succeeded"|"failed"|"cancelled"|"interrupted"|"reconcile_required") }
fn known_pre_effect_task_error(code: Option<&str>) -> bool {
    matches!(code,Some("TEAM_DISABLED"|"TEAM_INVALID_ARGUMENT"|"TEAM_INVALID_WRITE_SCOPE"|"TEAM_LEAD_REQUIRED"|"TEAM_MEMBER_NOT_FOUND"
        |"TEAM_TASK_ALREADY_CLAIMED"|"TEAM_TASK_BLOCKED"|"TEAM_TASK_DELETED"|"TEAM_TASK_DEPENDENCY_CYCLE"|"TEAM_TASK_HAS_DEPENDENTS"
        |"TEAM_TASK_INVALID_TRANSITION"|"TEAM_TASK_LIMIT"|"TEAM_TASK_NOT_FOUND"|"TEAM_TASK_STALE_REVISION"|"TEAM_TASK_UNAUTHORIZED"))
}
fn uncertain_error(operation: &DshControlOperation, error: Option<&DshControlError>) -> bool {
    let Some(error)=error else { return false; };
    // A service exception or lost launch/message receipt does not prove that
    // no child/input was accepted. Never replay a member mutation implicitly.
    if operation.members() { return operation.mutation(); }
    if matches!(error.code.as_deref(),Some("TEAM_TASK_PERSISTENCE_UNCONFIRMED"|"FRIDAY_TEAM_MUTATION_UNCONFIRMED"|"FRIDAY_TEAM_SNAPSHOT_UNCONFIRMED")) { return true; }
    match operation {
        // Unlike task appendAndFlush, upstream setEnabled appends before flush
        // and rethrows arbitrary listener reasons, including coded I/O errors.
        DshControlOperation::TeamSetEnabled { .. } => true,
        DshControlOperation::TeamCreateTask { .. } | DshControlOperation::TeamUpdateTask { .. } => !known_pre_effect_task_error(error.code.as_deref()),
        DshControlOperation::TeamInspect => false,
        _ => true,
    }
}
fn interrupt(conn: &Connection, value: &mut SavedControl, reason: &str) -> Result<(), String> {
    value.revoked = true;
    value.record.status = if value.claimed && value.record.operation.mutation() { "reconcile_required" } else { "interrupted" }.into();
    value.record.updated_at = now_ms();
    value.record.error = Some(format!("{reason}. Inspect the saved outcome; this request will not be replayed."));
    if value.record.status == "reconcile_required" && !value.record.operation.members() { mark_reconcile(conn,&value.record.session_id)?; }
    save(conn,value)
}
fn recover(conn: &Connection, runtime: Option<&str>, generation: Option<&str>, reason: &str) -> Result<(), String> {
    for mut value in controls(conn,runtime)? {
        if generation.is_none_or(|id|value.record.runtime_generation==id) { interrupt(conn,&mut value,reason)?; }
    }
    Ok(())
}
fn owner(value: &SavedControl, session: &DshSessionRecord, project: Option<&str>) -> Result<(), String> {
    if value.record.session_id != session.id || value.record.project_id.as_deref()!=project
        || value.record.sdk_session_id != session.sdk_session_id || value.provider_id != session.provider
        || session.provider_fingerprint.as_deref()!=Some(value.provider_fingerprint.as_str()) {
        return Err("This control belongs to a different native workspace session".into());
    }
    Ok(())
}
fn exact_authority(value: &SavedControl, authority: &Authority) -> bool {
    value.record.runtime_id == authority.runtime.id && value.record.runtime_generation == authority.runtime.generation
        && value.record.session_id == authority.session.id && value.record.sdk_session_id == authority.session.sdk_session_id
        && value.record.project_id == authority.session.project_id && value.provider_id == authority.runtime.identity.profile_id
        && value.provider_fingerprint == authority.runtime.fingerprint && value.root == authority.canonical_root.to_string_lossy()
        && value.expected_project_root == authority.saved_project_root
}

/// Recheck the admission under the same state/database guards as the write.
/// Capturing an owner before reacquiring locks cannot preserve a revoked lease.
pub(super) fn record_goal_member_binding(conn:&Connection,input:&super::members::DshMemberBind,member:&super::members::DshMemberBinding)->Result<(),String>{
    let initialized:bool=conn.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='dsh_goal_runs')",[],|r|r.get(0)).map_err(|e|e.to_string())?;
    if !initialized{return Ok(());}
    let saved=load(conn,&input.request_id)?.ok_or("The accepted member has no exact desktop control")?;
    if saved.record.status!="executing"||!saved.claimed||saved.revoked||saved.completed||saved.expires_at<=now_ms()||saved.lease.as_deref()!=Some(input.lease.as_str())
        ||saved.record.sdk_session_id!=input.sdk_session_id||saved.record.runtime_id!=member.runtime_id||saved.record.runtime_generation!=member.runtime_generation||saved.record.session_id!=member.session_id{
        return Err("Member binding lost its exact control lease before atomic goal association".into());
    }
    if let Some(scope)=&saved.record.goal_scope{super::goals::member_controls::bind(conn,scope,member)?;}
    else if super::goals::session_occupied(conn,&member.session_id)?{return Err("Independent member activation cannot enter an occupied goal".into());}
    Ok(())
}

pub(super) fn member_admission_locked(
    db: &Database, authority: &Authority, request_id: &str, lease: &str,
    member_sdk_session_id: &str, purpose: super::members::MemberAdmission<'_>,
) -> Result<(), String> {
    identifier(member_sdk_session_id)?;
    let saved=load(&db.conn,request_id)?.ok_or("No native member operation was admitted")?;
    super::goals::member_controls::validate(&db.conn,authority,saved.record.goal_scope.as_ref(),&saved.record.operation)?;
    if saved.record.status!="executing" || !saved.claimed || saved.revoked || saved.completed || saved.expires_at<=now_ms()
        || saved.lease.as_deref()!=Some(lease) || !exact_authority(&saved,authority) {
        return Err("Member admission needs its exact live single-use control lease".into());
    }
    let allowed=match (&saved.record.operation,purpose) {
        (DshControlOperation::MemberStart{..},super::members::MemberAdmission::Bind) => member_sdk_session_id==saved.record.request_id,
        (DshControlOperation::MemberMessage{member_id,..},super::members::MemberAdmission::Bind) => member_sdk_session_id==member_id,
        (DshControlOperation::MemberStop{member_id,run_id},super::members::MemberAdmission::Revoke{run_id:actual}) => member_sdk_session_id==member_id && run_id==actual,
        (DshControlOperation::MembersStopAll,super::members::MemberAdmission::Revoke{..}) => member_sdk_session_id!=authority.session.sdk_session_id,
        _ => false,
    };
    if !allowed {return Err("This control did not admit the exact member operation".into());}
    Ok(())
}

impl DshHostActions {
    pub fn control_submit(&self, runtime_id: &str, session_id: &str, project_id: Option<&str>, request_id: &str, operation: DshControlOperation) -> Result<DshControlRecord,String> {
        self.control_submit_scoped(runtime_id,session_id,project_id,request_id,operation,None)
    }
    pub fn goal_member_control_submit(&self,runtime_id:&str,session_id:&str,project_id:Option<&str>,request_id:&str,operation:DshControlOperation,scope:super::goals::DshGoalMemberScope)->Result<DshControlRecord,String>{
        self.control_submit_scoped(runtime_id,session_id,project_id,request_id,operation,Some(scope))
    }
    fn control_submit_scoped(&self, runtime_id: &str, session_id: &str, project_id: Option<&str>, request_id: &str, operation: DshControlOperation, goal_scope:Option<super::goals::DshGoalMemberScope>) -> Result<DshControlRecord,String> {
        uuid::Uuid::parse_str(request_id).map_err(|_|"A caller-minted UUID is required before control dispatch")?;
        operation.validate()?;
        if serde_json::to_vec(&operation).map_err(|e|e.to_string())?.len()>48*1024 {
            return Err("Team control arguments exceed the reviewed transport bound; shorten the task text or advisory scopes".into());
        }
        let state=self.state.lock().map_err(|e|e.to_string())?;
        let db=self.agent.db.lock().map_err(|e|e.to_string())?;
        let session=require_session(&db,session_id,project_id)?;
        if let Some(saved)=load(&db.conn,request_id)? {
            owner(&saved,&session,project_id)?;
            if saved.record.runtime_id != runtime_id || saved.record.operation!=operation || saved.record.goal_scope!=goal_scope { return Err("A durable control key cannot be reused with changed arguments, goal scope or runtime".into()); }
            return Ok(saved.record);
        }
        let active=state.active.as_ref().filter(|a|a.id==runtime_id).ok_or("The owning Harness runtime is not active")?;
        let authority=resolve_authority(&db,active,&session.sdk_session_id)?;
        super::goals::member_controls::validate(&db.conn,&authority,goal_scope.as_ref(),&operation)?;
        let member_operation=operation.members();
        let inspection=if member_operation {"members_inspect"} else {"team_inspect"};
        let uncertain:i64=db.conn.query_row("SELECT COUNT(*) FROM dsh_controls WHERE session_id=?1 AND status='reconcile_required' AND (substr(json_extract(record,'$.record.operation.kind'),1,6)='member')=?2 AND (?2=0 OR json_extract(record,'$.record.runtimeGeneration')=?4) AND sequence>COALESCE((SELECT MAX(sequence) FROM dsh_controls WHERE session_id=?1 AND status='succeeded' AND json_extract(record,'$.record.operation.kind')=?3),0)",params![session_id,member_operation,inspection,active.generation],|r|r.get(0)).map_err(|e|e.to_string())?;
        if operation.mutation() && (uncertain>0 || !member_operation && mirror(&db.conn,session_id)?.is_some_and(|m|m.reconcile_required)) { return Err("Inspect this upstream service before another mutation; an earlier outcome is uncertain".into()); }
        let pending:i64=db.conn.query_row("SELECT COUNT(*) FROM dsh_controls WHERE session_id=?1 AND status IN ('queued','delivered','executing')",params![session_id],|r|r.get(0)).map_err(|e|e.to_string())?;
        if pending>=16 { return Err("Too many pending Team controls; inspect their outcomes first".into()); }
        let global_pending:i64=db.conn.query_row("SELECT COUNT(*) FROM dsh_controls WHERE status IN ('queued','delivered','executing')",[],|r|r.get(0)).map_err(|e|e.to_string())?;
        if global_pending>=128 { return Err("The native Team control queue is full; inspect pending outcomes first".into()); }
        let now=now_ms();
        let record=DshControlRecord { request_id:request_id.into(), session_id:session_id.into(), project_id:project_id.map(str::to_owned),sdk_session_id:session.sdk_session_id,
            runtime_id:runtime_id.into(), runtime_generation:active.generation.clone(),operation,goal_scope,status:"queued".into(),created_at:now,updated_at:now,result:None,error:None,error_code:None };
        let mut saved=SavedControl { record,root:authority.canonical_root.to_string_lossy().into_owned(),expected_project_root:authority.saved_project_root,
            provider_id:authority.runtime.identity.profile_id,provider_fingerprint:authority.runtime.fingerprint,sequence:0,expires_at:now+QUEUE_AGE_MS,lease:None,claimed:false,revoked:false,completed:false,pending_board:None };
        let tx=db.conn.unchecked_transaction().map_err(|e|e.to_string())?;
        tx.execute("INSERT INTO dsh_controls(request_id,session_id,runtime_id,status,record) VALUES(?1,?2,?3,'queued','{}')",params![request_id,session_id,runtime_id]).map_err(|e|e.to_string())?;
        saved.sequence=tx.last_insert_rowid(); save(&tx,&saved)?; tx.commit().map_err(|e|e.to_string())?;
        self.changed.notify_waiters();
        Ok(saved.record)
    }

    pub fn control_get(&self,session_id:&str,project_id:Option<&str>,request_id:&str)->Result<DshControlRecord,String> {
        let db=self.agent.db.lock().map_err(|e|e.to_string())?;
        let session=require_session(&db,session_id,project_id)?;
        let mut saved=load(&db.conn,request_id)?.ok_or("Harness control does not exist")?;
        owner(&saved,&session,project_id)?;
        if !terminal(&saved.record.status) && saved.expires_at<=now_ms() { interrupt(&db.conn,&mut saved,"The Harness control lease expired")?; }
        Ok(saved.record)
    }
    pub fn control_list(&self,session_id:&str,project_id:Option<&str>,offset:usize,limit:usize)->Result<DshControlPage,String> {
        self.control_list_family(session_id,project_id,offset,limit,false)
    }
    pub fn member_control_list(&self,session_id:&str,project_id:Option<&str>,offset:usize,limit:usize)->Result<DshControlPage,String> {
        self.control_list_family(session_id,project_id,offset,limit,true)
    }
    fn control_list_family(&self,session_id:&str,project_id:Option<&str>,offset:usize,limit:usize,members:bool)->Result<DshControlPage,String> {
        page_bounds(offset,limit)?;
        let db=self.agent.db.lock().map_err(|e|e.to_string())?;
        let session=require_session(&db,session_id,project_id)?;
        let total:i64=db.conn.query_row("SELECT COUNT(*) FROM dsh_controls WHERE session_id=?1 AND (substr(json_extract(record,'$.record.operation.kind'),1,6)='member')=?2",params![session_id,members],|r|r.get(0)).map_err(|e|e.to_string())?;
        let mut statement=db.conn.prepare("SELECT record FROM dsh_controls WHERE session_id=?1 AND (substr(json_extract(record,'$.record.operation.kind'),1,6)='member')=?4 ORDER BY sequence DESC LIMIT ?2 OFFSET ?3").map_err(|e|e.to_string())?;
        let raws=statement.query_map(params![session_id,limit as i64,offset as i64,members],|r|r.get::<_,String>(0)).map_err(|e|e.to_string())?.collect::<rusqlite::Result<Vec<_>>>().map_err(|e|e.to_string())?;
        drop(statement);
        let mut items=Vec::new();
        for raw in raws {
            let mut saved:SavedControl=serde_json::from_str(&raw).map_err(|_|"Saved Harness control is unreadable")?;
            owner(&saved,&session,project_id)?;
            if !terminal(&saved.record.status) && saved.expires_at<=now_ms() { interrupt(&db.conn,&mut saved,"The Harness control lease expired")?; }
            items.push(saved.record);
        }
        Ok(DshControlPage{items,offset,limit,total:total as usize})
    }
    pub fn control_cancel(&self,session_id:&str,project_id:Option<&str>,request_id:&str)->Result<DshControlRecord,String> {
        let db=self.agent.db.lock().map_err(|e|e.to_string())?;
        let session=require_session(&db,session_id,project_id)?;
        let mut saved=load(&db.conn,request_id)?.ok_or("Harness control does not exist")?;
        owner(&saved,&session,project_id)?;
        if !terminal(&saved.record.status) {
            saved.revoked=true;
            saved.record.status=if saved.claimed && saved.record.operation.mutation(){"reconcile_required"}else{"cancelled"}.into();
            saved.record.error=Some(if saved.claimed{"Cancellation revoked authority; an already claimed upstream operation may have taken effect. Inspect before continuing."}else{"Cancelled before the single-use execution claim."}.into());
            saved.record.updated_at=now_ms();
            if saved.record.status=="reconcile_required" && !saved.record.operation.members(){mark_reconcile(&db.conn,session_id)?;}
            save(&db.conn,&saved)?;
        }
        self.changed.notify_waiters(); Ok(saved.record)
    }

    pub fn team_snapshot(&self,session_id:&str,project_id:Option<&str>,offset:usize,limit:usize)->Result<DshTeamSnapshot,String> {
        page_bounds(offset,limit)?;
        let state=self.state.lock().map_err(|e|e.to_string())?;
        let db=self.agent.db.lock().map_err(|e|e.to_string())?;
        let session=require_session(&db,session_id,project_id)?;
        let Some(saved)=mirror(&db.conn,session_id)? else {
            let uncertain:i64=db.conn.query_row("SELECT COUNT(*) FROM dsh_controls WHERE session_id=?1 AND status='reconcile_required' AND substr(json_extract(record,'$.record.operation.kind'),1,6)<>'member'",params![session_id],|r|r.get(0)).map_err(|e|e.to_string())?;
            return Ok(DshTeamSnapshot{session_id:session_id.into(),project_id:project_id.map(str::to_owned),runtime_id:None,runtime_generation:None,revision:0,enabled:false,tasks:Vec::new(),updated_at:None,stale:true,reconcile_required:uncertain>0,offset,limit,total:0});
        };
        if saved.project_id.as_deref()!=project_id || saved.sdk_session_id!=session.sdk_session_id || saved.provider_id!=session.provider || session.provider_fingerprint.as_deref()!=Some(saved.provider_fingerprint.as_str()) { return Err("Saved Team board belongs to a different session binding".into()); }
        let live=state.active.as_ref().filter(|a|a.id==saved.runtime_id && a.generation==saved.runtime_generation)
            .and_then(|a|resolve_authority(&db,a,&saved.sdk_session_id).ok())
            .is_some_and(|a|a.canonical_root.to_string_lossy()==saved.root && a.saved_project_root==saved.expected_project_root);
        let total=saved.tasks.len();
        Ok(DshTeamSnapshot {session_id:session_id.into(),project_id:saved.project_id,runtime_id:Some(saved.runtime_id),runtime_generation:Some(saved.runtime_generation),revision:saved.revision,enabled:saved.enabled,
            tasks:saved.tasks.into_iter().skip(offset).take(limit).collect(),updated_at:Some(saved.updated_at),stale:!live,reconcile_required:saved.reconcile_required,offset,limit,total})
    }

    pub async fn control_next(&self,runtime_id:&str,wait_ms:u64)->Result<Option<DshControlDelivery>,String> {
        let until=tokio::time::Instant::now()+Duration::from_millis(wait_ms.min(20_000));
        loop {
            let notified=self.changed.notified();
            if let Some(delivery)=self.control_deliver(runtime_id)? { return Ok(Some(delivery)); }
            if tokio::time::timeout_at(until,notified).await.is_err(){return Ok(None);}
        }
    }
    pub(super) fn control_deliver(&self,runtime_id:&str)->Result<Option<DshControlDelivery>,String> {
        let state=self.state.lock().map_err(|e|e.to_string())?;
        let Some(active)=state.active.as_ref().filter(|a|a.id==runtime_id) else {return Ok(None);};
        let db=self.agent.db.lock().map_err(|e|e.to_string())?;
        for mut saved in controls(&db.conn,Some(runtime_id))? {
            if saved.record.runtime_generation!=active.generation{continue;}
            if saved.expires_at<=now_ms(){interrupt(&db.conn,&mut saved,"The Harness control lease expired")?;continue;}
            if saved.record.status!="queued"{continue;}
            let authority=resolve_authority(&db,active,&saved.record.sdk_session_id);
            if !authority.as_ref().is_ok_and(|a|exact_authority(&saved,a)){interrupt(&db.conn,&mut saved,"Native control ownership changed before delivery")?;continue;}
            if let Some(a)=authority.as_ref().ok(){if super::goals::member_controls::validate(&db.conn,a,saved.record.goal_scope.as_ref(),&saved.record.operation).is_err(){interrupt(&db.conn,&mut saved,"Exact goal member scope changed before delivery")?;continue;}}
            let lease=uuid::Uuid::now_v7().to_string();
            saved.record.status="delivered".into();saved.record.updated_at=now_ms();saved.expires_at=now_ms()+DELIVERY_AGE_MS;saved.lease=Some(lease.clone());
            save(&db.conn,&saved)?;
            return Ok(Some(DshControlDelivery {request_id:saved.record.request_id,sdk_session_id:saved.record.sdk_session_id,runtime_generation:saved.record.runtime_generation,operation:saved.record.operation,goal_scope:saved.record.goal_scope,lease,expires_at:saved.expires_at}));
        }
        Ok(None)
    }
    pub fn control_claim(&self,runtime_id:&str,request_id:&str,sdk_session_id:&str,lease:&str)->Result<Option<super::goals::DshGoalMemberScope>,String> {
        let state=self.state.lock().map_err(|e|e.to_string())?;
        let active=state.active.as_ref().filter(|a|a.id==runtime_id).ok_or("Harness control runtime is no longer active")?;
        let db=self.agent.db.lock().map_err(|e|e.to_string())?;
        let mut saved=load(&db.conn,request_id)?.ok_or("Unknown Harness control")?;
        let authority=resolve_authority(&db,active,sdk_session_id)?;
        super::goals::member_controls::validate(&db.conn,&authority,saved.record.goal_scope.as_ref(),&saved.record.operation)?;
        if saved.record.status!="delivered" || saved.claimed || saved.revoked || saved.completed || saved.expires_at<=now_ms()
            || saved.lease.as_deref()!=Some(lease) || !exact_authority(&saved,&authority) {
            return Err("Control claim is expired, revoked, already used or belongs to different authority".into());
        }
        saved.claimed=true;saved.record.status="executing".into();saved.expires_at=now_ms()+EXECUTION_AGE_MS;saved.record.updated_at=now_ms();
        save(&db.conn,&saved)?;Ok(saved.record.goal_scope)
    }

    pub fn control_result(&self,runtime_id:&str,message:DshControlCompletion)->Result<DshControlRecord,String> {
        let state=self.state.lock().map_err(|e|e.to_string())?;
        let db=self.agent.db.lock().map_err(|e|e.to_string())?;
        let mut saved=load(&db.conn,&message.request_id)?.ok_or("Unknown Harness control result")?;
        if saved.record.runtime_id!=runtime_id || saved.record.sdk_session_id!=message.sdk_session_id || !saved.claimed || saved.completed || saved.lease.as_deref()!=Some(message.lease.as_str()){
            return Err("Control result needs its exact single-use execution lease".into());
        }
        if message.result.as_ref().is_some_and(|v|v.to_string().len()>48*1024){return Err("Team operation result exceeds its bounded display size".into());}
        if let Some(error)=&message.error {text(&error.message,"control error",4096,true)?;if let Some(code)=&error.code{identifier(code)?;}}
        if message.snapshot.as_ref().is_some_and(|p|p.tasks.len()>MAX_PAGE){return Err("Team snapshot page exceeds its bound".into());}
        if let Some(page)=message.snapshot {
            if saved.record.operation.members() { return Err("A member operation cannot publish a Team board snapshot".into()); }
            for task in &page.tasks { validate_task(task)?; }
            let pending=saved.pending_board.get_or_insert_with(||PendingBoard{enabled:page.enabled,tasks:Vec::new(),next_page:0,complete:false});
            if pending.complete || pending.next_page>MAX_TASKS || page.page!=pending.next_page || page.enabled!=pending.enabled || pending.tasks.len()+page.tasks.len()>MAX_TASKS {return Err("Team snapshot pages are incomplete, reordered or oversized".into());}
            pending.tasks.extend(page.tasks);pending.next_page+=1;
            if page.complete { validate_board(&pending.tasks)?;pending.complete=true; } else if message.final_result {return Err("Final Team result requires a complete snapshot".into());}
        }
        let authority=state.active.as_ref().filter(|a|a.id==runtime_id).and_then(|a|resolve_authority(&db,a,&message.sdk_session_id).ok());
        let authoritative= !saved.revoked && saved.expires_at>now_ms() && authority.as_ref().is_some_and(|a|exact_authority(&saved,a));
        let mut member_evidence_error=None;
        if message.final_result && authoritative && saved.record.operation.members() && message.error.is_none() {
            member_evidence_error=match (authority.as_ref(),message.result.as_ref()) {
                (Some(authority),Some(result)) => super::members::verify_control_result(&db,authority,&saved.record.request_id,&saved.record.operation,result).err(),
                _ => Some("Member completion has no exact accepted native evidence".into()),
            };
            if member_evidence_error.is_none() && matches!(saved.record.operation,DshControlOperation::MembersInspect) {
                let uncertain:i64=db.conn.query_row("SELECT COUNT(*) FROM dsh_controls WHERE session_id=?1 AND status='reconcile_required' AND substr(json_extract(record,'$.record.operation.kind'),1,6)='member' AND json_extract(record,'$.record.runtimeGeneration')=?2 AND sequence<?3",params![saved.record.session_id,saved.record.runtime_generation,saved.sequence],|row|row.get(0)).map_err(|e|e.to_string())?;
                if uncertain>0 {
                    member_evidence_error=Some("The roster is retained, but an earlier teammate operation remains uncertain. Retire and reconnect this runtime before explicitly starting new work; no operation was replayed.".into());
                }
            }
        }
        let tx=db.conn.unchecked_transaction().map_err(|e|e.to_string())?;
        if !message.final_result {save(&tx,&saved)?;tx.commit().map_err(|e|e.to_string())?;return Ok(saved.record);}
        let unconfirmed=uncertain_error(&saved.record.operation,message.error.as_ref()) || member_evidence_error.is_some();
        let complete_board=saved.pending_board.as_ref().is_some_and(|p|p.complete);
        saved.completed=true;saved.record.updated_at=now_ms();saved.record.result=message.result;
        saved.record.error=message.error.as_ref().map(|e|e.message.clone()).or(member_evidence_error);saved.record.error_code=message.error.and_then(|e|e.code);
        saved.record.status=if !authoritative || unconfirmed || (saved.record.error.is_none()&&!complete_board&&!saved.record.operation.members()) {"reconcile_required"} else if saved.record.error.is_some(){"failed"}else{"succeeded"}.into();
        if !authoritative && saved.record.error.is_none(){saved.record.error=Some("Late completion retained as evidence after its authority expired or was revoked; refresh upstream before continuing.".into());}
        if authoritative && complete_board {
            let board=saved.pending_board.as_ref().ok_or("Team board completion is missing")?;
            let previous=mirror(&tx,&saved.record.session_id)?;
            if previous.as_ref().is_none_or(|m|m.source_sequence<saved.sequence){
                validate_revisions(previous.as_ref().map(|m|m.tasks.as_slice()).unwrap_or(&[]),&board.tasks)?;
                let tasks=if !board.enabled && board.tasks.is_empty(){previous.as_ref().map(|m|m.tasks.clone()).unwrap_or_default()}else{board.tasks.clone()};
                let reconcile_required=saved.record.status=="reconcile_required" || previous.as_ref().is_some_and(|m|m.reconcile_required)&&!matches!(saved.record.operation,DshControlOperation::TeamInspect);
                let next=SavedMirror {session_id:saved.record.session_id.clone(),project_id:saved.record.project_id.clone(),sdk_session_id:saved.record.sdk_session_id.clone(),runtime_id:saved.record.runtime_id.clone(),
                    runtime_generation:saved.record.runtime_generation.clone(),root:saved.root.clone(),expected_project_root:saved.expected_project_root.clone(),provider_id:saved.provider_id.clone(),provider_fingerprint:saved.provider_fingerprint.clone(),
                    revision:previous.as_ref().map_or(1,|m|m.revision.saturating_add(1)),source_sequence:saved.sequence,enabled:board.enabled,tasks,updated_at:now_ms(),reconcile_required};
                save_mirror(&tx,&next)?;
            }
        }
        if saved.record.status=="reconcile_required" && !saved.record.operation.members(){mark_reconcile(&tx,&saved.record.session_id)?;}
        saved.pending_board=None;
        save(&tx,&saved)?;tx.commit().map_err(|e|e.to_string())?;
        self.changed.notify_waiters();Ok(saved.record)
    }

    /// Private bridge admission for one already-claimed member operation.
    /// A lifecycle notification or a guessed child/parent ID is insufficient.
    pub(super) fn member_control_admission(&self, runtime_id:&str, request_id:&str, sdk_session_id:&str, lease:&str, member_sdk_session_id:&str, purpose:super::members::MemberAdmission<'_>)->Result<Authority,String>{
        identifier(member_sdk_session_id)?;
        let state=self.state.lock().map_err(|e|e.to_string())?;
        let active=state.active.as_ref().filter(|a|a.id==runtime_id).ok_or("The owning member runtime is no longer active")?;
        let db=self.agent.db.lock().map_err(|e|e.to_string())?;
        let authority=resolve_authority(&db,active,sdk_session_id)?;
        member_admission_locked(&db,&authority,request_id,lease,member_sdk_session_id,purpose)?;
        Ok(authority)
    }
    pub(super) fn control_deactivate(&self,runtime_id:&str,generation:Option<&str>)->Result<(),String>{
        let db=self.agent.db.lock().map_err(|e|e.to_string())?;
        recover(&db.conn,Some(runtime_id),generation,"The owning Harness runtime stopped")?;
        self.changed.notify_waiters();Ok(())
    }
}

fn page_bounds(offset:usize,limit:usize)->Result<(),String>{
    if offset>100_000 || !(1..=MAX_PAGE).contains(&limit){return Err("Use an offset up to 100000 and a limit from 1 to 32".into());}Ok(())
}
fn validate_task(task:&DshTeamTask)->Result<(),String>{
    identifier(&task.id)?;
    if task.revision==0||task.revision>MAX_SAFE_INTEGER{return Err("Invalid upstream Team revision".into());}
    text(&task.subject,"upstream task subject",200,true)?;text(&task.description,"upstream task description",16384,true)?;
    if !matches!(task.status.as_str(),"pending"|"in_progress"|"completed"|"deleted"){return Err("Invalid upstream Team task state".into());}
    if task.owner_name.is_some()&&task.owner_id.is_none(){return Err("Team ownerName requires ownerId".into());}
    if let Some(id)=&task.owner_id{identifier(id)?;}if let Some(name)=&task.owner_name{text(name,"task owner name",4096,true)?;}
    unique_ids(&task.blocked_by)?;scopes(&task.write_scopes)?;
    if task.write_scope_warnings.len()>MAX_TASKS{return Err("Too many Team scope warnings".into());}
    for warning in &task.write_scope_warnings{text(warning,"Team scope warning",4096,true)?;}
    Ok(())
}
fn validate_board(tasks:&[DshTeamTask])->Result<(),String>{
    if tasks.len()>MAX_TASKS{return Err("Upstream Team board exceeds its deployment bound".into());}
    let mut by_id=HashMap::new();
    for task in tasks{validate_task(task)?;if by_id.insert(task.id.as_str(),task).is_some(){return Err("Duplicate upstream Team task identity".into());}}
    fn visit<'a>(id:&'a str,board:&HashMap<&'a str,&'a DshTeamTask>,visiting:&mut HashSet<&'a str>,visited:&mut HashSet<&'a str>)->Result<(),String>{
        if visited.contains(id){return Ok(());}if !visiting.insert(id){return Err("Upstream Team dependency cycle".into());}
        let task=board.get(id).ok_or("Missing upstream Team dependency")?;
        for blocker in &task.blocked_by{visit(blocker,board,visiting,visited)?;}
        visiting.remove(id);visited.insert(id);Ok(())
    }
    let mut visiting=HashSet::new();let mut visited=HashSet::new();
    for task in tasks{
        visit(&task.id,&by_id,&mut visiting,&mut visited)?;
        let ready=task.status=="pending"&&task.blocked_by.iter().all(|id|by_id.get(id.as_str()).is_some_and(|t|t.status=="completed"));
        if task.ready!=ready{return Err("Upstream Team readiness disagrees with its dependency graph".into());}
    }
    Ok(())
}
fn validate_revisions(previous:&[DshTeamTask],next:&[DshTeamTask])->Result<(),String>{
    for task in next{if let Some(old)=previous.iter().find(|p|p.id==task.id){
        // Readiness and overlap warnings are derived from siblings and may
        // legitimately change without this task receiving its own new revision.
        let durable_changed=task.subject!=old.subject || task.description!=old.description || task.status!=old.status
            || task.owner_id!=old.owner_id || task.owner_name!=old.owner_name || task.blocked_by!=old.blocked_by || task.write_scopes!=old.write_scopes;
        if task.revision<old.revision || task.revision==old.revision && durable_changed{return Err("Upstream Team task revision regressed or changed without a revision".into());}
    }}Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn task(id: &str) -> DshTeamTask {
        serde_json::from_value(json!({"id":id,"revision":1,"subject":id,"description":"Fixture",
            "status":"pending","blockedBy":[],"writeScopes":[],"ready":true,"writeScopeWarnings":[]})).unwrap()
    }
    #[test]
    fn control_schema_is_closed_and_reassign_uses_owner() {
        assert!(serde_json::from_value::<DshControlOperation>(json!({"kind":"service_call","service":"shell"})).is_err());
        assert!(serde_json::from_value::<DshControlOperation>(json!({"kind":"team_update_task","taskId":"task-1","expectedRevision":1,"action":"assign","owner":"root"})).is_err());
        assert!(serde_json::from_value::<DshControlOperation>(json!({"kind":"team_update_task","taskId":"task-1","expectedRevision":1,"action":"reassign","ownerId":"root"})).is_err());
        let valid:DshControlOperation=serde_json::from_value(json!({"kind":"team_update_task","taskId":"task-1","expectedRevision":1,"action":"reassign","owner":"root"})).unwrap();
        assert!(valid.validate().is_ok());
        let mixed:DshControlOperation=serde_json::from_value(json!({"kind":"team_update_task","taskId":"task-1","expectedRevision":1,"action":"complete","subject":"Not an edit"})).unwrap();
        assert!(mixed.validate().is_err());
    }
    #[test]
    fn complete_board_rejects_duplicates_missing_blockers_cycles_and_false_readiness() {
        let a=task("task-1");
        assert!(validate_board(&[a.clone(),a.clone()]).is_err());
        let mut b=task("task-2");b.blocked_by=vec!["missing".into()];b.ready=false;
        assert!(validate_board(&[a.clone(),b.clone()]).is_err());
        let mut cyclic=a.clone();cyclic.blocked_by=vec!["task-2".into()];cyclic.ready=false;b.blocked_by=vec!["task-1".into()];
        assert!(validate_board(&[cyclic,b.clone()]).is_err());
        b.ready=true;assert!(validate_board(&[a.clone(),b.clone()]).is_err());
        b.ready=false;assert!(validate_board(&[a,b]).is_ok());
    }
    #[test]
    fn sibling_derived_fields_can_change_without_own_revision_but_durable_fields_cannot() {
        let before=task("task-1");let mut after=before.clone();
        after.ready=false;after.write_scope_warnings=vec!["write scopes overlap with task-2".into()];
        assert!(validate_revisions(&[before.clone()],&[after.clone()]).is_ok());
        after.subject="Changed without revision".into();
        assert!(validate_revisions(&[before.clone()],&[after.clone()]).is_err());
        after.revision=2;assert!(validate_revisions(&[before],&[after]).is_ok());
    }
    #[test]
    fn control_pages_and_task_text_are_bounded() {
        assert!(page_bounds(0,32).is_ok());assert!(page_bounds(0,33).is_err());assert!(page_bounds(100001,1).is_err());
        let mut oversized=task("task-1");oversized.description="x".repeat(16385);
        assert!(validate_task(&oversized).is_err());
        oversized.description="Valid".into();oversized.revision=0;assert!(validate_task(&oversized).is_err());
    }
    #[test]
    fn coded_and_uncoded_flush_failures_never_prove_no_effect() {
        for code in [Some("ENOSPC"),Some("EACCES"),Some("unexpected-code"),None] {
            let error=DshControlError{message:"flush failed after append".into(),code:code.map(str::to_owned)};
            assert!(uncertain_error(&DshControlOperation::TeamSetEnabled{enabled:true},Some(&error)));
            let create=DshControlOperation::TeamCreateTask{subject:"Task".into(),description:"Description".into(),blocked_by:Vec::new(),write_scopes:Vec::new()};
            assert!(uncertain_error(&create,Some(&error)));
        }
        assert!(known_pre_effect_task_error(Some("TEAM_TASK_STALE_REVISION")));
        assert!(!known_pre_effect_task_error(Some("TEAM_TASK_PERSISTENCE_UNCONFIRMED")));
    }
    #[test]
    fn member_controls_are_closed_bounded_and_distinct_from_board_operations() {
        let parse = |value:Value| serde_json::from_value::<DshControlOperation>(value);
        let start=parse(json!({"kind":"member_start","mode":"fork","name":"research","label":"Inspect sources","prompt":"Read the captured project."})).unwrap();
        assert!(start.validate().is_ok());
        assert!(start.members() && start.mutation());
        assert!(!DshControlOperation::MembersInspect.mutation());
        assert!(!DshControlOperation::TeamInspect.members());
        assert!(parse(json!({"kind":"member_start","mode":"remote","name":"research","label":"Inspect","prompt":"Read"})).is_err());
        assert!(parse(json!({"kind":"member_message","memberId":"child","prompt":"Read","provider":"foreign"})).is_err());
        let path_name=parse(json!({"kind":"member_start","mode":"spawn","name":"other/child","label":"Inspect","prompt":"Read"})).unwrap();
        assert!(path_name.validate().is_err());
        let overlong=DshControlOperation::MemberMessage{member_id:"child".into(),prompt:"x".repeat(16385)};
        assert!(overlong.validate().is_err());
        let no_epoch=parse(json!({"kind":"member_stop","memberId":"child"}));
        assert!(no_epoch.is_err());
    }
    #[test]
    fn a_member_exception_never_proves_launch_or_message_had_no_effect() {
        for code in [Some("CANCELLED"),Some("ENOSPC"),Some("UNAUTHORIZED"),None] {
            let error=DshControlError{message:"Receipt unavailable".into(),code:code.map(str::to_owned)};
            assert!(uncertain_error(&DshControlOperation::MemberStart{mode:DshMemberMode::Spawn,name:"worker".into(),label:"Read".into(),prompt:"Read".into()},Some(&error)));
            assert!(uncertain_error(&DshControlOperation::MemberMessage{member_id:"child".into(),prompt:"Continue".into()},Some(&error)));
            assert!(!uncertain_error(&DshControlOperation::MembersInspect,Some(&error)));
        }
    }
}
