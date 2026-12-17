//! UNINTEGRATED / UNEXECUTED. Explicit dead-generation reconciliation only.
use super::*;

#[derive(Clone,Debug,Serialize,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct DshGoalRecoveryPreview {
    pub ticket_id:String,pub run_id:String,pub goal:Option<DshGoalView>,
    pub dead_generation:Value,pub expires_at:i64,
}
#[derive(Clone,Serialize,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
struct Ticket {preview:DshGoalRecoveryPreview,owner:GoalOwner,old_owner:GoalOwner,inspection_request_id:String,consumed:bool}

pub(super) fn init_schema(conn:&Connection)->Result<(),String>{conn.execute_batch("CREATE TABLE IF NOT EXISTS dsh_goal_inspections(request_id TEXT PRIMARY KEY,session_id TEXT NOT NULL,record TEXT NOT NULL CHECK(json_valid(record)));
    CREATE TABLE IF NOT EXISTS dsh_goal_reconciliations(id TEXT PRIMARY KEY,session_id TEXT NOT NULL,consumed INTEGER NOT NULL,expires_at INTEGER NOT NULL,record TEXT NOT NULL CHECK(json_valid(record)));").map_err(|e|e.to_string())}
pub(super) fn record_inspection(conn:&Connection,request:&Request,goal:&Option<DshGoalView>)->Result<(),String>{
    if !request.completed||request.public.status!="succeeded"||!matches!(request.public.operation,DshGoalOperation::Inspect){return Err("An inspection receipt needs its actual successful claim/commit".into());}
    conn.execute("INSERT INTO dsh_goal_inspections(request_id,session_id,record)VALUES(?1,?2,?3)",params![request.public.request_id,request.owner.session_id,encode(&(request.owner.clone(),goal,request.public.updated_at))?]).map_err(|e|e.to_string())?;Ok(())
}
fn same_binding(left:&GoalOwner,right:&GoalOwner)->bool{
    left.session_id==right.session_id&&left.sdk_session_id==right.sdk_session_id&&left.project_id==right.project_id
        &&left.root==right.root&&left.expected_project_root==right.expected_project_root&&left.provider_id==right.provider_id&&left.provider_fingerprint==right.provider_fingerprint
}
fn ticket(conn:&Connection,id:&str)->Result<Ticket,String>{
    let (session,consumed,expires,raw):(String,bool,i64,String)=conn.query_row("SELECT session_id,consumed,expires_at,record FROM dsh_goal_reconciliations WHERE id=?1",params![id],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?))).map_err(|_|"The exact recovery preview is unavailable")?;
    let value:Ticket=decode(&raw)?;if value.preview.ticket_id!=id||value.owner.session_id!=session||value.consumed!=consumed||value.preview.expires_at!=expires{return Err("Recovery preview disagrees with indexed identity".into());}Ok(value)
}
fn checked(conn:&Connection,a:&Authority,id:&str)->Result<Ticket,String>{
    let value=ticket(conn,id)?;
    if value.consumed||value.preview.expires_at<=now_ms()||!value.owner.matches(a){return Err("Recovery preview expired, was consumed, or belongs to another current authority".into());}
    let old=run(conn,&value.preview.run_id)?;
    if !old.occupied||old.owner!=value.old_owner||!same_binding(&old.owner,&value.owner)||old.owner==value.owner{return Err("The old goal owner changed since recovery preview".into());}
    if value.preview.goal.as_ref().is_some_and(|g|g.activation!="disarmed"){return Err("Recovery cannot restore saved activation".into());}
    let current=mirror(conn,&a.session.id)?.ok_or("Inspect restored upstream state before recovery")?;
    if !current.owner.matches(a)||current.goal!=value.preview.goal{return Err("The restored upstream goal changed after preview".into());}
    let proof=crate::dsh_native_epoch::dead_generation(conn,&old.owner.runtime_id,&old.owner.runtime_generation)?;
    if serde_json::to_value(proof).map_err(|e|e.to_string())?!=value.preview.dead_generation{return Err("Native dead-generation proof changed after preview".into());}
    if source(conn,&GoalOwner::capture(a))?.open_turn.is_some(){return Err("Recovery requires an idle current root; no model turn may race it".into());}
    let current_leases:bool=conn.query_row("SELECT EXISTS(SELECT 1 FROM harness_turn_leases WHERE native_session_id=?1 AND runtime_id=?2 AND host_generation=?3 AND ownership!='\"released\"')",params![a.session.id,a.runtime.id,a.runtime.generation],|r|r.get(0)).map_err(|e|e.to_string())?;
    if current_leases{return Err("Recovery requires joined release of every current-generation root/control lease".into());}
    Ok(value)
}
pub(super) fn validate_ticket(conn:&Connection,a:&Authority,id:&str)->Result<(),String>{checked(conn,a,id).map(|_|())}

/// Existing durable lease reducer supplies terminal candidates; the native
/// opaque proof is revalidated before this path can persist joined release.
/// This runs after explicit Reconcile claim and a fresh service get, before
/// the goal transaction. A later storage failure leaves the goal owned and
/// inspectable; no activation/mutation is replayed.
pub(super) fn join_leases(db:&Database,a:&Authority,id:&str,goal:Option<&DshGoalView>)->Result<(),String>{
    let value=checked(&db.conn,a,id)?;
    if value.preview.goal.as_ref()!=goal{return Err("The fresh disarmed service view differs from approved recovery".into());}
    let proof=crate::dsh_native_epoch::dead_generation(&db.conn,&value.old_owner.runtime_id,&value.old_owner.runtime_generation)?;
    crate::dsh_turns::DshTurnTracker::recover_dead_generation(db,&proof)
}
pub(super) fn consume(conn:&Connection,a:&Authority,id:&str,goal:Option<&DshGoalView>)->Result<(),String>{
    let mut value=checked(conn,a,id)?;
    if value.preview.goal.as_ref()!=goal{return Err("Recovery service re-read changed its full disarmed goal definition".into());}
    let active_turns:bool=conn.query_row("SELECT EXISTS(SELECT 1 FROM harness_turn_leases WHERE runtime_id=?1 AND host_generation=?2 AND ownership!='\"released\"')",params![value.old_owner.runtime_id,value.old_owner.runtime_generation],|r|r.get(0)).map_err(|e|e.to_string())?;
    if active_turns{return Err("Native recovered turn leases have not reached joined release".into());}
    let mut old=run(conn,&value.preview.run_id)?;old.occupied=false;old.public.state="reconciled_interrupted".into();old.public.revoked_at=Some(now_ms());old.public.updated_at=now_ms();old.last_admission=None;old.reserved_round=None;old.reserved_source=None;save_run(conn,&old)?;
    value.consumed=true;let changed=conn.execute("UPDATE dsh_goal_reconciliations SET consumed=1,record=?1 WHERE id=?2 AND consumed=0",params![encode(&value)?,id]).map_err(|e|e.to_string())?;if changed!=1{return Err("Recovery confirmation was already consumed".into());}Ok(())
}
impl DshHostActions {
    pub fn goal_recovery_preview(&self,runtime:&str,session:&str,project:Option<&str>,run_id:&str,inspection_request_id:&str)->Result<DshGoalRecoveryPreview,String>{
        uuid::Uuid::parse_str(inspection_request_id).map_err(|_|"Recovery requires the exact current-generation Inspect request UUID")?;
        let state=self.state.lock().map_err(|e|e.to_string())?;let db=self.agent.db.lock().map_err(|e|e.to_string())?;
        let session=require_session(&db,session,project)?;let active=state.active.as_ref().filter(|r|r.id==runtime).ok_or("A current runtime must inspect restored goal state")?;let a=resolve_authority(&db,active,&session.sdk_session_id)?;
        let old=run(&db.conn,run_id)?;let owner=GoalOwner::capture(&a);
        if !old.occupied||old.owner==owner||!same_binding(&old.owner,&owner){return Err("Recovery requires the exact old generation and unchanged workspace/provider binding".into());}
        let inspection=request(&db.conn,inspection_request_id)?.ok_or("No exact restored inspection exists")?;
        if !inspection.owner.matches(&a)||!inspection.completed||inspection.public.status!="succeeded"||!matches!(inspection.public.operation,DshGoalOperation::Inspect){return Err("Use the successful current-generation Inspect request, never a stale display snapshot".into());}
        let raw:String=db.conn.query_row("SELECT record FROM dsh_goal_inspections WHERE request_id=?1 AND session_id=?2",params![inspection_request_id,session.id],|r|r.get(0)).map_err(|_|"The inspection has no committed full upstream view")?;
        let (observed_owner,goal,at):(GoalOwner,Option<DshGoalView>,i64)=decode(&raw)?;
        if observed_owner!=owner||now_ms().saturating_sub(at)>60_000||goal.as_ref().is_some_and(|g|g.activation!="disarmed"){return Err("Inspect the current disarmed upstream goal immediately before preview".into());}
        let pending:i64=db.conn.query_row("SELECT COUNT(*) FROM dsh_goal_reconciliations WHERE consumed=0 AND expires_at>?1",params![now_ms()],|r|r.get(0)).map_err(|e|e.to_string())?;if pending>=64{return Err("The bounded recovery-preview queue is full".into());}
        let proof=crate::dsh_native_epoch::dead_generation(&db.conn,&old.owner.runtime_id,&old.owner.runtime_generation)?;
        let preview=DshGoalRecoveryPreview{ticket_id:uuid::Uuid::now_v7().to_string(),run_id:run_id.into(),goal,dead_generation:serde_json::to_value(proof).map_err(|e|e.to_string())?,expires_at:now_ms()+60_000};
        let ticket=Ticket{preview:preview.clone(),owner,old_owner:old.owner,inspection_request_id:inspection_request_id.into(),consumed:false};
        db.conn.execute("INSERT INTO dsh_goal_reconciliations(id,session_id,consumed,expires_at,record)VALUES(?1,?2,0,?3,?4)",params![preview.ticket_id,session.id,preview.expires_at,encode(&ticket)?]).map_err(|e|e.to_string())?;
        checked(&db.conn,&a,&preview.ticket_id)?;Ok(preview)
    }
}
