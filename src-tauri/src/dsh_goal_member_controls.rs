//! UNINTEGRATED / UNEXECUTED. Goal-bound desktop member-control permits.
use super::*;
use super::super::{DshControlOperation,members::DshMemberBinding};

#[derive(Clone,Debug,Eq,PartialEq,Serialize,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct DshGoalMemberScope {pub run_id:String,pub goal_id:String,pub revision:u64}
pub(super) fn init_schema(conn:&Connection)->Result<(),String>{conn.execute_batch("CREATE TABLE IF NOT EXISTS dsh_goal_members(binding_id TEXT PRIMARY KEY,run_id TEXT NOT NULL,runtime_id TEXT NOT NULL,runtime_generation TEXT NOT NULL,member_sdk_session_id TEXT NOT NULL,member_run_id TEXT NOT NULL,record TEXT NOT NULL CHECK(json_valid(record)));").map_err(|e|e.to_string())}
pub(super) fn require_no_prior_members(conn:&Connection,a:&Authority)->Result<(),String>{
    let occupied:bool=conn.query_row("SELECT EXISTS(SELECT 1 FROM dsh_member_bindings WHERE session_id=?1 AND runtime_id=?2 AND runtime_generation=?3 AND (status IN ('running','stopping') OR COALESCE(json_extract(record,'$.binding.cleanupConfirmed'),0)<>1))",params![a.session.id,a.runtime.id,a.runtime.generation],|r|r.get(0)).map_err(|e|e.to_string())?;
    if occupied{return Err("Settle existing independent member activations before acquiring a goal; they are never silently adopted".into());}Ok(())
}
fn matches_member(owner:&GoalOwner,m:&DshMemberBinding)->bool{owner.session_id==m.session_id&&owner.project_id==m.project_id&&owner.sdk_session_id==m.sdk_session_id&&owner.runtime_id==m.runtime_id&&owner.runtime_generation==m.runtime_generation&&owner.root==m.root&&owner.expected_project_root==m.expected_project_root&&owner.provider_id==m.provider_profile_id&&owner.provider_fingerprint==m.provider_fingerprint}
pub(super) fn require_binding(conn:&Connection,owned:&Run,m:&DshMemberBinding)->Result<(),String>{
    let exact:bool=conn.query_row("SELECT EXISTS(SELECT 1 FROM dsh_goal_members WHERE binding_id=?1 AND run_id=?2 AND runtime_id=?3 AND runtime_generation=?4 AND member_sdk_session_id=?5 AND member_run_id=?6)",params![m.id,owned.public.id,m.runtime_id,m.runtime_generation,m.member_sdk_session_id,m.run_id],|r|r.get(0)).map_err(|e|e.to_string())?;
    if !matches_member(&owned.owner,m)||!exact{return Err("This exact member activation is not bound to the occupied goal run".into());}Ok(())
}
pub(in crate::dsh_host_actions) fn validate(conn:&Connection,a:&Authority,scope:Option<&DshGoalMemberScope>,op:&DshControlOperation)->Result<(),String>{
    if !table_exists(conn,"dsh_goal_runs")? {return if scope.is_none(){Ok(())}else{Err("Goal ownership is not initialized".into())};}
    let owned=occupied_run(conn,&a.session.id)?;
    let Some(scope)=scope else{return if owned.is_some()&&!matches!(op,DshControlOperation::MembersInspect|DshControlOperation::TeamInspect){Err("Independent control mutations remain excluded while a goal owns this session".into())}else{Ok(())};};
    identifier(&scope.run_id)?;identifier(&scope.goal_id)?;positive(scope.revision)?;
    let owned=owned.ok_or("The selected goal run no longer owns this session")?;
    if !owned.owner.matches(a)||scope.run_id!=owned.public.id||owned.public.goal_id.as_deref()!=Some(scope.goal_id.as_str())||owned.public.goal_revision!=Some(scope.revision){return Err("Goal member permit needs the exact run, current goal revision and native authority".into());}
    match op {
        DshControlOperation::MemberStart{..}|DshControlOperation::MemberMessage{..}=>{
            if owned.public.state!="active"||owned.public.revoked_at.is_some(){return Err("A closing/revoked goal cannot admit member input".into());}
            let view=current_view(conn,a)?.ok_or("No committed active goal exists")?;
            if view.id!=scope.goal_id||view.revision!=scope.revision||view.activation!="armed"||view.phase!="active"{return Err("The exact goal is no longer active and armed".into());}
        }
        DshControlOperation::MemberStop{..}=>{},
        _=>return Err("Goal permits cover individual member start, message and stop only; stop-all would permanently seal pinned delegation".into()),
    }
    let target=match op {DshControlOperation::MemberMessage{member_id,..}=>Some((member_id,None)),DshControlOperation::MemberStop{member_id,run_id}=>Some((member_id,Some(run_id))),_=>None};
    if let Some((actor,member_run))=target{
        let member=super::super::members::goal_control_target(conn,a,actor,member_run.map(String::as_str))?;
        require_binding(conn,&owned,&member)?;
    }
    Ok(())
}
pub(in crate::dsh_host_actions) fn bind(conn:&Connection,scope:&DshGoalMemberScope,m:&DshMemberBinding)->Result<(),String>{
    let owned=run(conn,&scope.run_id)?;
    if !owned.occupied||owned.public.state!="active"||owned.public.revoked_at.is_some()||owned.public.goal_id.as_deref()!=Some(scope.goal_id.as_str())||owned.public.goal_revision!=Some(scope.revision)||!matches_member(&owned.owner,m){return Err("Goal member activation lost its exact live permit before binding".into());}
    let old:Option<String>=conn.query_row("SELECT record FROM dsh_goal_members WHERE binding_id=?1",params![m.id],|r|r.get(0)).optional().map_err(|e|e.to_string())?;
    if let Some(old)=old{let old:DshGoalMemberScope=decode(&old)?;if old!=*scope{return Err("A member binding cannot change its goal owner".into());}return Ok(());}
    conn.execute("INSERT INTO dsh_goal_members(binding_id,run_id,runtime_id,runtime_generation,member_sdk_session_id,member_run_id,record)VALUES(?1,?2,?3,?4,?5,?6,?7)",params![m.id,scope.run_id,m.runtime_id,m.runtime_generation,m.member_sdk_session_id,m.run_id,encode(scope)?]).map_err(|e|e.to_string())?;Ok(())
}
/// Display authority comes from the immutable binding map and current occupied
/// goal revision, never matching names or the latest member actor string.
pub(in crate::dsh_host_actions) fn view_scope(conn:&Connection,m:&DshMemberBinding)->Result<Option<DshGoalMemberScope>,String>{
    if !table_exists(conn,"dsh_goal_runs")? {return Ok(None);}
    let Some(owned)=occupied_run(conn,&m.session_id)? else{return Ok(None);};
    if require_binding(conn,&owned,m).is_err(){return Ok(None);}
    Ok(owned.public.goal_id.zip(owned.public.goal_revision).map(|(goal_id,revision)|DshGoalMemberScope{run_id:owned.public.id,goal_id,revision}))
}
