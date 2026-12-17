//! Separate additive SOURCE-ONLY proposal: exact occupied-input goal-run Stop.
//! UNCOMPILED/UNRUN. No model tool, ordinary prompt reservation or goal-ref fallback.
use super::{encode,decode,identifier,record,lane_by_run,records,seal_run_memory,sender_barrier_closed,InputRecord};
use super::super::{DshGoalOperation,DshGoalRequest,DshGoalReason,GoalOwner,Authority,DshHostActions,
    occupied_run,run,current_view,request,prepare_request,revocation_key,guard_runtime,cleanup_joined};
use super::super::super::{HostState,StoredAction};
use crate::memory::db::Database;
use rusqlite::{params,Connection,OptionalExtension};
use serde::{Deserialize,Serialize};
use std::collections::BTreeSet;

/// Captured by the original occupied-input UI/voice intent. No caller-selected
/// goalId/revision, source role, owner, provider, cleanup proof or Stop operation.
#[derive(Clone,Debug,PartialEq,Eq,Serialize,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct DshGoalInputStop {
    pub runtime_id:String,pub runtime_generation:String,pub session_id:String,
    pub sdk_session_id:String,pub project_id:Option<String>,pub run_id:String,
    pub ticket_id:String,pub request_id:String,
}
#[derive(Clone,Debug,Serialize)]
#[serde(rename_all="camelCase")]
pub struct DshGoalInputStopReceipt {
    pub runtime_id:String,pub runtime_generation:String,pub session_id:String,
    pub sdk_session_id:String,pub project_id:Option<String>,pub run_id:String,
    pub ticket_id:String,pub request_id:String,pub request:DshGoalRequest,
    pub sender_closed:bool,pub work_joined:bool,pub unconfirmed_reason:Option<DshGoalReason>,
}
#[derive(Clone)]
pub(crate) struct InputStopAttempt { input:DshGoalInputStop,error:Option<String> }
#[derive(Clone,Serialize,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
struct StopRecord {
    input:DshGoalInputStop,owner:GoalOwner,operation:DshGoalOperation,
    uncertainty:Option<DshGoalReason>,
}
pub(super) fn init_schema(conn:&Connection)->Result<(),String> {
    conn.execute_batch("CREATE TABLE IF NOT EXISTS dsh_goal_input_stops(
        request_id TEXT PRIMARY KEY,ticket_id TEXT NOT NULL,run_id TEXT NOT NULL,
        record TEXT NOT NULL CHECK(json_valid(record)),
        FOREIGN KEY(ticket_id) REFERENCES dsh_goal_inputs(ticket_id),
        FOREIGN KEY(request_id) REFERENCES dsh_goal_requests(request_id));
        CREATE INDEX IF NOT EXISTS dsh_goal_input_stops_ticket ON dsh_goal_input_stops(ticket_id);")
        .map_err(|error|error.to_string())
}
fn load(conn:&Connection,id:&str)->Result<Option<StopRecord>,String> {
    conn.query_row("SELECT record FROM dsh_goal_input_stops WHERE request_id=?1",params![id],|row|row.get::<_,String>(0))
        .optional().map_err(|error|error.to_string())?.as_deref().map(decode).transpose()
}
fn insert(conn:&Connection,saved:&StopRecord)->Result<(),String> {
    conn.execute("INSERT INTO dsh_goal_input_stops(request_id,ticket_id,run_id,record) VALUES(?1,?2,?3,?4)",
        params![saved.input.request_id,saved.input.ticket_id,saved.input.run_id,encode(saved)?]).map_err(|error|error.to_string())?;Ok(())
}
fn save_uncertainty(conn:&Connection,saved:&StopRecord)->Result<(),String> {
    let changed=conn.execute("UPDATE dsh_goal_input_stops SET record=?1 WHERE request_id=?2 AND ticket_id=?3 AND run_id=?4",
        params![encode(saved)?,saved.input.request_id,saved.input.ticket_id,saved.input.run_id]).map_err(|error|error.to_string())?;
    if changed!=1{return Err("Exact Stop journal changed before uncertainty could be saved".into());}Ok(())
}
fn ticket_matches(ticket:&InputRecord,input:&DshGoalInputStop)->bool {
    ticket.ticket_id==input.ticket_id && ticket.address.run_id==input.run_id
        && ticket.owner.runtime_id==input.runtime_id && ticket.owner.runtime_generation==input.runtime_generation
        && ticket.owner.session_id==input.session_id && ticket.owner.sdk_session_id==input.sdk_session_id
        && ticket.owner.project_id==input.project_id
}
fn validate(input:&DshGoalInputStop)->Result<(),String> {
    for id in [&input.runtime_id,&input.runtime_generation,&input.session_id,&input.sdk_session_id,&input.run_id,&input.ticket_id,&input.request_id]{identifier(id)?;}
    uuid::Uuid::parse_str(&input.request_id).map_err(|_|"Mint a new stable Stop request UUID before submitting")?;
    if input.request_id==input.ticket_id{return Err("Stop needs a new UUID, separate from its original input ticket".into());}Ok(())
}
/// Capture immutable action IDs before releasing the owner locks. The legacy
/// session-wide cancellation helper can race a later resumed run; do not use it.
/// This is exact goal OWNERSHIP for cancellation, not input causal attribution.
fn native_action_ids(db:&Database,owner:&GoalOwner,goal_run:&str)->Result<Vec<String>,String> {
    let mut query=db.conn.prepare("SELECT a.record FROM dsh_host_actions a JOIN dsh_goal_calls c ON c.runtime_id=a.runtime_id AND c.sdk_session_id=a.sdk_session_id AND c.call_id=a.call_id
        WHERE c.runtime_id=?1 AND c.runtime_generation=?2 AND c.run_id=?3 AND a.session_id=?4 AND a.status NOT IN ('completed','failed','refused','cancelled','interrupted')").map_err(|error|error.to_string())?;
    let rows=query.query_map(params![owner.runtime_id,owner.runtime_generation,goal_run,owner.session_id],|row|row.get::<_,String>(0)).map_err(|error|error.to_string())?
        .collect::<rusqlite::Result<Vec<_>>>().map_err(|error|error.to_string())?;
    let mut ids=BTreeSet::new();
    for raw in rows {
        let saved:StoredAction=decode(&raw)?;let action=&saved.action;
        let actor=if action.sdk_session_id==owner.sdk_session_id {action.member_binding_id.is_none()}
            else {action.member_binding_id.is_some()&&action.root_sdk_session_id.as_deref()==Some(owner.sdk_session_id.as_str())};
        if !actor || saved.runtime_generation!=owner.runtime_generation || action.runtime_id!=owner.runtime_id
            || action.session_id!=owner.session_id || action.project_id!=owner.project_id || action.root!=owner.root
            || action.provider_profile_id!=owner.provider_id || action.provider_fingerprint!=owner.provider_fingerprint
            || saved.expected_project_root!=owner.expected_project_root {return Err("Captured Stop found a foreign native action owner".into());}
        ids.insert(action.id.clone());
    }
    Ok(ids.into_iter().collect())
}
fn inspect(db:&Database,state:&HostState,input:&DshGoalInputStop,saved:StopRecord)->Result<DshGoalInputStopReceipt,String> {
    if saved.input!=*input{return Err("This Stop UUID already identifies another captured intent".into());}
    let ticket=record(&db.conn,&input.ticket_id)?.ok_or("The original Stop input ticket is unavailable")?;
    if !ticket_matches(&ticket,input)||ticket.owner!=saved.owner{return Err("Saved Stop changed its original full ticket owner".into());}
    let mutation=request(&db.conn,&input.request_id)?.ok_or("Saved Stop request is unavailable; do not replay it")?;
    if mutation.owner!=saved.owner || mutation.public.run_id.as_deref()!=Some(input.run_id.as_str())
        || mutation.public.runtime_id!=input.runtime_id || mutation.public.runtime_generation!=input.runtime_generation
        || mutation.public.session_id!=input.session_id || mutation.public.sdk_session_id!=input.sdk_session_id
        || mutation.public.operation!=saved.operation || !mutation.desktop {return Err("Saved Stop request changed its exact native authority".into());}
    let lane=lane_by_run(&db.conn,&input.run_id)?.ok_or("Saved Stop input sender is unavailable")?;ticket.same_lane(&lane)?;
    let sender_closed=sender_barrier_closed(&lane,&records(&db.conn,&lane.address.lane_id)?);
    let owned=run(&db.conn,&input.run_id)?;
    if owned.owner!=saved.owner{return Err("Saved Stop goal run changed its exact owner".into());}
    // Request success or sender acknowledgment is insufficient. Only the exact
    // already-released native owner plus all existing join gates proves no work.
    let work_joined=!owned.occupied && matches!(owned.public.state.as_str(),"released"|"interrupted")
        && sender_closed && cleanup_joined(db,&saved.owner).is_ok();
    let memory_error=state.goal_input_stop_attempts.get(&input.request_id).and_then(|attempt|attempt.error.as_ref());
    let unconfirmed_reason=saved.uncertainty.or_else(||memory_error.map(|message|DshGoalReason{code:"FRIDAY_GOAL_INPUT_STOP_UNCONFIRMED".into(),message:message.clone()}));
    Ok(DshGoalInputStopReceipt{runtime_id:input.runtime_id.clone(),runtime_generation:input.runtime_generation.clone(),session_id:input.session_id.clone(),
        sdk_session_id:input.sdk_session_id.clone(),project_id:input.project_id.clone(),run_id:input.run_id.clone(),ticket_id:input.ticket_id.clone(),request_id:input.request_id.clone(),
        request:mutation.public,sender_closed,work_joined,unconfirmed_reason})
}
impl DshHostActions {
    /// Trusted renderer command only. No require_runtime await or startup can
    /// retarget the capture. Never call goal_submit while these locks are held.
    pub fn goal_input_stop(&self,input:DshGoalInputStop)->Result<DshGoalInputStopReceipt,String> {
        validate(&input)?;
        let mut state=self.state.lock().map_err(|error|error.to_string())?;
        let db=self.agent.db.lock().map_err(|error|error.to_string())?;
        if let Some(saved)=load(&db.conn,&input.request_id)? {return inspect(&db,&state,&input,saved);}
        if let Some(attempt)=state.goal_input_stop_attempts.get(&input.request_id) {
            if attempt.input!=input{return Err("This Stop UUID already identifies another captured intent".into());}
            return Err(format!("This exact Stop attempt is unconfirmed and cannot be replayed: {}",attempt.error.as_deref().unwrap_or("the durable Stop journal was not committed")));
        }
        if request(&db.conn,&input.request_id)?.is_some(){return Err("The Stop UUID already identifies another native goal request".into());}
        if record(&db.conn,&input.request_id)?.is_some(){return Err("The Stop UUID already identifies a native input ticket".into());}
        let ticket=record(&db.conn,&input.ticket_id)?.ok_or("The original occupied-input ticket is unavailable")?;
        if !ticket_matches(&ticket,&input){return Err("Stop changed the original ticket's captured run, generation, session or project".into());}
        let lane=lane_by_run(&db.conn,&input.run_id)?.ok_or("The original input lane is unavailable")?;ticket.same_lane(&lane)?;
        let session=super::super::super::require_session(&db,&input.session_id,input.project_id.as_deref())?;
        if session.sdk_session_id!=input.sdk_session_id{return Err("Stop's captured SDK session changed".into());}
        let active=state.active.as_ref().filter(|active|active.id==input.runtime_id&&active.generation==input.runtime_generation).ok_or("Stop's captured runtime generation is no longer active")?;
        let a:Authority=super::super::super::resolve_authority(&db,active,&input.sdk_session_id)?;
        crate::dsh_native_epoch::require_current(&db.conn,&input.runtime_id,&input.runtime_generation)?;
        guard_runtime(&state,&a)?;
        let owned=occupied_run(&db.conn,&input.session_id)?.ok_or("The captured goal run is no longer occupied")?;
        if a.member.is_some() || owned.public.id!=input.run_id || !owned.occupied || owned.owner!=ticket.owner || !owned.owner.matches(&a)
            || owned.public.revoked_at.is_some() || !matches!(owned.public.state.as_str(),"active"|"closing") {
            return Err("Stop no longer targets the exact live occupied goal run; refresh without retargeting".into());
        }
        let goal=current_view(&db.conn,&a)?.ok_or("Stop requires the exact committed goal snapshot")?;
        if owned.public.goal_id.as_deref()!=Some(goal.id.as_str())||owned.public.goal_revision!=Some(goal.revision){return Err("Stop's run changed its committed goal identity".into());}
        let operation=DshGoalOperation::Stop{goal_id:goal.id,revision:goal.revision};
        let ids=native_action_ids(&db,&owned.owner,&input.run_id)?;
        let saved=StopRecord{input:input.clone(),owner:owned.owner.clone(),operation:operation.clone(),uncertainty:None};
        // Every comparison above occurs atomically before R under HostState->DB.
        // Consume this attempt and seal before any fallible foreground/SQL write.
        state.goal_input_stop_attempts.insert(input.request_id.clone(),InputStopAttempt{input:input.clone(),error:None});
        seal_run_memory(&mut state,&input.runtime_id,&input.runtime_generation,&input.run_id);
        state.goal_revoked.insert(revocation_key(&a));
        let prepared=(||->Result<(),String>{
            self.foreground.revoke_session(&input.runtime_id,&input.runtime_generation,&input.session_id)?;
            let tx=db.conn.unchecked_transaction().map_err(|error|error.to_string())?;
            let mutation=prepare_request(&tx,&a,&input.request_id,operation,true,None,None)?;
            if mutation.public.run_id.as_deref()!=Some(input.run_id.as_str())||mutation.owner!=saved.owner{return Err("Stop preparation changed the atomically captured run".into());}
            insert(&tx,&saved)?;tx.commit().map_err(|error|error.to_string())
        })();
        if let Err(error)=prepared {
            if let Some(attempt)=state.goal_input_stop_attempts.get_mut(&input.request_id){attempt.error.get_or_insert_with(||error.clone());}
            return Err(format!("Stop authority was sealed, but its journal is unconfirmed; do not replay: {error}"));
        }
        drop(db);drop(state);self.changed.notify_waiters();
        // Exact immutable native IDs only; a later resumed run is never selected.
        let mut errors=Vec::new();
        for id in ids {if let Err(error)=self.stop_action(&id,"cancelled","The captured occupied-input goal run revoked this exact native action before cleanup joins"){errors.push(error);}}
        if !errors.is_empty(){self.goal_input_stop_uncertain(&input,&errors.join("; "))?;}
        let state=self.state.lock().map_err(|error|error.to_string())?;
        let db=self.agent.db.lock().map_err(|error|error.to_string())?;
        inspect(&db,&state,&input,load(&db.conn,&input.request_id)?.ok_or("Committed Stop journal is unavailable; do not replay")?)
    }
    fn goal_input_stop_uncertain(&self,input:&DshGoalInputStop,reason:&str)->Result<(),String> {
        let mut state=self.state.lock().map_err(|error|error.to_string())?;
        if let Some(attempt)=state.goal_input_stop_attempts.get_mut(&input.request_id){attempt.error.get_or_insert_with(||reason.into());}
        let db=self.agent.db.lock().map_err(|error|error.to_string())?;
        let mut saved=load(&db.conn,&input.request_id)?.ok_or("Stop cleanup is unconfirmed and its journal is unavailable")?;
        if saved.input!=*input{return Err("Stop cleanup evidence changed its captured intent".into());}
        saved.uncertainty.get_or_insert_with(||DshGoalReason{code:"FRIDAY_GOAL_INPUT_STOP_UNCONFIRMED".into(),message:reason.into()});
        save_uncertainty(&db.conn,&saved)
    }
}
#[cfg(test)]
#[path="dsh_goal_input_stop_tests.rs"]
mod tests;
