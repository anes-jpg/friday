//! SOURCE-ONLY proposals. UNCOMPILED/UNRUN; no native/plugin/product acceptance claim.
//! Synthetic fixture state below proves intended boundaries only after root runs it.
use super::*;
use super::super::{DshGoalInputSubmit,InputMode,save_lane,save_record,runtime_joined};
use super::super::super::{DshGoalView,GoalClaim,GoalCommit,save_run,save_request};
use super::super::super::super::tests::{fixture as base_fixture,Fixture};
use serde_json::json;

fn generation(f:&Fixture)->String {
    f.actions.state.lock().expect("state").active.as_ref().expect("active runtime").generation.clone()
}
fn fixture()->(Fixture,String,DshGoalView,DshGoalInputSubmit) {
    let f=base_fixture(false);let native_generation=generation(&f);
    {let db=f.agent.db.lock().expect("db");crate::dsh_native_epoch::register_test_runtime(&db.conn,"runtime-fixture",&native_generation).expect("epoch");}
    let goal=DshGoalView{id:"goal-stop-fixture".into(),revision:1,objective:"Finish the Stop fixture".into(),phase:"active".into(),
        max_goal_rounds:8,rounds_started:0,created_at:1,updated_at:1,activation:"armed".into(),blocked_reason:None};
    let queued=f.actions.goal_submit("runtime-fixture",&f.session.id,f.session.project_id.as_deref(),&uuid::Uuid::now_v7().to_string(),
        DshGoalOperation::Create{objective:goal.objective.clone(),max_goal_rounds:Some(8)}).expect("queue goal");
    let permit=f.actions.goal_deliver("runtime-fixture").expect("deliver").expect("permit");
    f.actions.goal_claim("runtime-fixture",GoalClaim{sdk_session_id:permit.sdk_session_id.clone(),request_id:permit.request_id.clone(),lease:permit.lease.clone()}).expect("claim");
    f.actions.goal_commit("runtime-fixture",GoalCommit{sdk_session_id:permit.sdk_session_id,request_id:permit.request_id,lease:permit.lease,goal:Some(goal.clone()),error:None}).expect("commit");
    let run_id=queued.run_id.expect("goal run");
    let instruction=DshGoalInputSubmit{runtime_id:"runtime-fixture".into(),runtime_generation:native_generation,session_id:f.session.id.clone(),
        sdk_session_id:f.session.sdk_session_id.clone(),project_id:f.session.project_id.clone(),run_id:run_id.clone(),
        request_id:uuid::Uuid::now_v7().to_string(),mode:InputMode::Steer,text:"Inspect the document first".into()};
    f.actions.goal_input_submit(instruction.clone(),false).expect("save original ticket");
    (f,run_id,goal,instruction)
}
fn captured(input:&DshGoalInputSubmit)->DshGoalInputStop {
    DshGoalInputStop{runtime_id:input.runtime_id.clone(),runtime_generation:input.runtime_generation.clone(),session_id:input.session_id.clone(),
        sdk_session_id:input.sdk_session_id.clone(),project_id:input.project_id.clone(),run_id:input.run_id.clone(),ticket_id:input.request_id.clone(),
        request_id:uuid::Uuid::now_v7().to_string()}
}
fn count(conn:&Connection,table:&str)->i64 {
    // Table identifiers come only from literal fixture calls below.
    conn.query_row(&format!("SELECT COUNT(*) FROM {table}"),[],|row|row.get(0)).expect("count")
}
fn assert_unrevoked(f:&Fixture,run_id:&str,stop:&DshGoalInputStop) {
    let state=f.actions.state.lock().expect("state");let db=f.agent.db.lock().expect("db");
    assert!(!state.goal_input_stop_attempts.contains_key(&stop.request_id));
    assert!(!state.goal_input_sealed.contains_key(&(stop.runtime_id.clone(),stop.runtime_generation.clone(),run_id.into())));
    assert!(run(&db.conn,run_id).expect("run").public.revoked_at.is_none());
    assert!(load(&db.conn,&stop.request_id).expect("stop journal").is_none());
}
fn later_run_same_goal_ref(f:&Fixture,old_id:&str)->String {
    let db=f.agent.db.lock().expect("db");let mut old=run(&db.conn,old_id).expect("old run");
    old.occupied=false;old.public.state="released".into();save_run(&db.conn,&old).expect("release synthetic old run");
    let mut later=old.clone();later.public.id=uuid::Uuid::now_v7().to_string();later.occupied=true;later.public.state="active".into();later.public.revoked_at=None;
    // Deliberately identical goal ID/revision: only the immutable run separates them.
    save_run(&db.conn,&later).expect("synthetic later occupied run");let id=later.public.id;drop(db);
    f.actions.state.lock().expect("state").goal_revoked.remove(&(old.owner.runtime_id,old.owner.runtime_generation,old.owner.session_id));id
}
fn action(f:&Fixture,goal_run:&str,id:&str,call:&str,mutate:impl FnOnce(&mut StoredAction)) {
    let db=f.agent.db.lock().expect("db");let owner=run(&db.conn,goal_run).expect("goal owner").owner;
    let mut saved=StoredAction{action:super::super::super::super::DshHostAction{
        id:id.into(),runtime_id:owner.runtime_id.clone(),session_id:owner.session_id.clone(),sdk_session_id:owner.sdk_session_id.clone(),
        member_binding_id:None,root_sdk_session_id:None,call_id:call.into(),request_id:format!("request-{id}"),thread_id:"thread-stop".into(),
        project_id:owner.project_id.clone(),root:owner.root.clone(),provider_profile_id:owner.provider_id.clone(),provider_fingerprint:owner.provider_fingerprint.clone(),
        tool:"fs.read".into(),args:json!({}),status:"awaiting_review".into(),run_id:Some("agentcore-request-run-not-goal-run".into()),
        plan:None,result:None,error:None,created_at:1,updated_at:1},runtime_generation:owner.runtime_generation.clone(),requested_args:json!({}),expected_project_root:owner.expected_project_root.clone()};
    mutate(&mut saved);let a=&saved.action;
    db.conn.execute("INSERT INTO dsh_host_actions(id,session_id,sdk_session_id,call_id,runtime_id,request_id,status,record,created_at,updated_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,1,1)",
        params![a.id,a.session_id,a.sdk_session_id,a.call_id,a.runtime_id,a.request_id,a.status,encode(&saved).expect("record")]).expect("action fixture");
    db.conn.execute("INSERT INTO dsh_goal_calls(runtime_id,runtime_generation,sdk_session_id,call_id,run_id) VALUES(?1,?2,?3,?4,?5)",
        params![a.runtime_id,saved.runtime_generation,a.sdk_session_id,a.call_id,goal_run]).expect("exact goal call mapping");
}

#[test]
fn exact_stop_derives_native_goal_ref_without_an_ordinary_turn() {
    let (f,run_id,goal,input)=fixture();let stop=captured(&input);
    let receipt=f.actions.goal_input_stop(stop.clone()).expect("exact Stop");
    assert_eq!(receipt.ticket_id,input.request_id);assert_eq!(receipt.run_id,run_id);assert_eq!(receipt.request_id,stop.request_id);
    assert_eq!(receipt.request.operation,DshGoalOperation::Stop{goal_id:goal.id,revision:goal.revision});
    assert_eq!(receipt.request.run_id,Some(run_id.clone()));assert_eq!(receipt.request.status,"queued");
    assert!(!receipt.sender_closed);assert!(!receipt.work_joined);assert!(receipt.unconfirmed_reason.is_none());
    let state=f.actions.state.lock().expect("state");let db=f.agent.db.lock().expect("db");
    let saved=load(&db.conn,&stop.request_id).expect("journal").expect("saved Stop");
    assert_eq!(saved.owner,record(&db.conn,&input.request_id).expect("ticket").expect("saved ticket").owner);
    assert!(state.goal_input_sealed.contains_key(&(stop.runtime_id,stop.runtime_generation,run_id.clone())));
    assert!(run(&db.conn,&run_id).expect("run").public.revoked_at.is_some());assert_eq!(count(&db.conn,"harness_turn_leases"),0);
}

#[test]
fn renderer_cannot_supply_goal_reference_owner_operation_or_cleanup_proof() {
    let (_,_,_,input)=fixture();let stop=captured(&input);let base=serde_json::to_value(&stop).expect("DTO");
    for (key,value) in [("goalId",json!("invented-goal")),("revision",json!(1)),("owner",json!({})),("operation",json!({"kind":"stop"})),
        ("senderClosed",json!(true)),("workJoined",json!(true)),("providerId",json!("primary"))] {
        let mut forged=base.clone();forged.as_object_mut().expect("object").insert(key.into(),value);
        assert!(serde_json::from_value::<DshGoalInputStop>(forged).is_err(),"unexpected caller field: {key}");
    }
}

#[test]
fn every_original_capture_field_is_checked_before_revocation() {
    for case in 0..7 {
        let (f,run_id,_,input)=fixture();let mut stop=captured(&input);
        match case {0=>stop.runtime_id.push_str("-other"),1=>stop.runtime_generation.push_str("-other"),2=>stop.session_id.push_str("-other"),
            3=>stop.sdk_session_id.push_str("-other"),4=>stop.project_id=Some("other-project".into()),5=>stop.run_id.push_str("-other"),_=>stop.ticket_id.push_str("-other")};
        assert!(f.actions.goal_input_stop(stop.clone()).is_err(),"changed capture {case}");assert_unrevoked(&f,&run_id,&stop);
    }
}

#[test]
fn native_saved_provider_root_and_project_owner_cannot_be_substituted() {
    for case in 0..5 {
        let (f,run_id,_,input)=fixture();let stop=captured(&input);
        {let db=f.agent.db.lock().expect("db");let mut ticket=record(&db.conn,&input.request_id).expect("ticket").expect("saved");
            let mut lane=lane_by_run(&db.conn,&run_id).expect("lane").expect("saved lane");
            match case {0=>ticket.owner.provider_id.push_str("-other"),1=>ticket.owner.provider_fingerprint.push_str("-other"),
                2=>ticket.owner.root.push_str("-other"),3=>ticket.owner.expected_project_root=Some("C:/foreign-root".into()),_=>ticket.owner.project_id=Some("foreign-project".into())};
            lane.owner=ticket.owner.clone();save_record(&db.conn,&ticket).expect("synthetic changed ticket");save_lane(&db.conn,&lane).expect("synthetic changed lane");}
        assert!(f.actions.goal_input_stop(stop.clone()).is_err(),"changed full owner {case}");assert_unrevoked(&f,&run_id,&stop);
    }
}

#[test]
fn native_generation_change_is_rejected_before_memory_or_sql_revocation() {
    let (f,run_id,_,input)=fixture();let stop=captured(&input);
    f.actions.state.lock().expect("state").active.as_mut().expect("active").generation.push_str("-restarted");
    assert!(f.actions.goal_input_stop(stop.clone()).is_err());assert_unrevoked(&f,&run_id,&stop);
}

#[test]
fn original_ticket_never_stops_a_later_run_even_with_identical_goal_ref() {
    let (f,old_id,_,input)=fixture();let stop=captured(&input);let later_id=later_run_same_goal_ref(&f,&old_id);
    assert!(f.actions.goal_input_stop(stop.clone()).is_err());
    let state=f.actions.state.lock().expect("state");let db=f.agent.db.lock().expect("db");let later=run(&db.conn,&later_id).expect("later");
    assert!(later.occupied);assert_eq!(later.public.state,"active");assert!(later.public.revoked_at.is_none());
    assert!(!state.goal_input_stop_attempts.contains_key(&stop.request_id));assert!(load(&db.conn,&stop.request_id).expect("journal").is_none());
}

#[test]
fn same_uuid_duplicate_inspects_old_intent_after_later_run_without_resealing_it() {
    let (f,old_id,_,input)=fixture();let stop=captured(&input);f.actions.goal_input_stop(stop.clone()).expect("first Stop");
    let later_id=later_run_same_goal_ref(&f,&old_id);let before;
    {let db=f.agent.db.lock().expect("db");before=count(&db.conn,"dsh_goal_requests");}
    let receipt=f.actions.goal_input_stop(stop.clone()).expect("duplicate is lookup");assert_eq!(receipt.run_id,old_id);
    let state=f.actions.state.lock().expect("state");let db=f.agent.db.lock().expect("db");
    assert_eq!(count(&db.conn,"dsh_goal_requests"),before);assert_eq!(count(&db.conn,"dsh_goal_input_stops"),1);
    assert!(!state.goal_input_sealed.contains_key(&(input.runtime_id.clone(),input.runtime_generation.clone(),later_id.clone())));
    assert!(!state.goal_revoked.contains(&(input.runtime_id,input.runtime_generation,input.session_id)));
    let later=run(&db.conn,&later_id).expect("later");assert!(later.public.revoked_at.is_none());assert_eq!(later.public.state,"active");
}

#[test]
fn reused_stop_uuid_with_changed_capture_is_rejected_without_new_request() {
    let (f,_,_,input)=fixture();let stop=captured(&input);f.actions.goal_input_stop(stop.clone()).expect("first Stop");
    let mut changed=stop.clone();changed.run_id.push_str("-later");assert!(f.actions.goal_input_stop(changed).is_err());
    let db=f.agent.db.lock().expect("db");assert_eq!(count(&db.conn,"dsh_goal_input_stops"),1);
    assert_eq!(load(&db.conn,&stop.request_id).expect("journal").expect("saved").input,stop);
}

#[test]
fn original_input_uuid_and_existing_goal_uuid_cannot_be_stop_ids() {
    let (f,run_id,_,input)=fixture();let mut stop=captured(&input);stop.request_id=input.request_id.clone();
    assert!(f.actions.goal_input_stop(stop.clone()).is_err());assert_unrevoked(&f,&run_id,&stop);
    let existing;
    {let db=f.agent.db.lock().expect("db");existing=db.conn.query_row("SELECT request_id FROM dsh_goal_requests LIMIT 1",[],|row|row.get::<_,String>(0)).expect("create request");}
    stop.request_id=existing;assert!(f.actions.goal_input_stop(stop.clone()).is_err());assert_unrevoked(&f,&run_id,&stop);
}

#[test]
fn another_input_ticket_uuid_is_not_a_new_stop_intent() {
    let (f,run_id,_,input)=fixture();let mut another=input.clone();another.request_id=uuid::Uuid::now_v7().to_string();
    f.actions.goal_input_submit(another.clone(),false).expect("second original ticket");let mut stop=captured(&input);stop.request_id=another.request_id;
    assert!(f.actions.goal_input_stop(stop.clone()).is_err());assert_unrevoked(&f,&run_id,&stop);
}

#[test]
fn failed_stop_journal_rolls_back_sql_but_keeps_memory_seal_and_consumed_attempt() {
    let (f,run_id,_,input)=fixture();let stop=captured(&input);
    {let db=f.agent.db.lock().expect("db");db.conn.execute_batch("CREATE TRIGGER fixture_fail_stop BEFORE INSERT ON dsh_goal_input_stops BEGIN SELECT RAISE(FAIL,'fixture Stop write failure'); END;").expect("failure fixture");}
    let error=f.actions.goal_input_stop(stop.clone()).expect_err("Stop journal fails");assert!(error.contains("do not replay"));
    {let state=f.actions.state.lock().expect("state");let db=f.agent.db.lock().expect("db");
        let attempt=state.goal_input_stop_attempts.get(&stop.request_id).expect("consumed memory attempt");assert_eq!(attempt.input,stop);assert!(attempt.error.is_some());
        assert!(state.goal_input_sealed.contains_key(&(input.runtime_id.clone(),input.runtime_generation.clone(),run_id.clone())));
        assert!(state.goal_revoked.contains(&(input.runtime_id.clone(),input.runtime_generation.clone(),input.session_id.clone())));
        assert!(run(&db.conn,&run_id).expect("unchanged durable run").public.revoked_at.is_none());
        assert!(request(&db.conn,&stop.request_id).expect("request").is_none());assert!(load(&db.conn,&stop.request_id).expect("journal").is_none());
        db.conn.execute_batch("DROP TRIGGER fixture_fail_stop;").expect("remove fixture failure");}
    let again=f.actions.goal_input_stop(stop.clone()).expect_err("duplicate cannot retry after failure removed");assert!(again.contains("cannot be replayed"));
    let mut another=input.clone();another.request_id=uuid::Uuid::now_v7().to_string();assert!(f.actions.goal_input_submit(another,false).is_err());
    let db=f.agent.db.lock().expect("db");assert!(request(&db.conn,&stop.request_id).expect("still no replay").is_none());
}

#[test]
fn changed_capture_cannot_reuse_a_memory_only_failed_attempt() {
    let (f,_,_,input)=fixture();let stop=captured(&input);
    {let db=f.agent.db.lock().expect("db");db.conn.execute_batch("CREATE TRIGGER fixture_fail_stop BEFORE INSERT ON dsh_goal_input_stops BEGIN SELECT RAISE(FAIL,'fixture'); END;").expect("failure fixture");}
    assert!(f.actions.goal_input_stop(stop.clone()).is_err());let mut changed=stop.clone();changed.sdk_session_id.push_str("-other");
    assert!(f.actions.goal_input_stop(changed).expect_err("changed intent").contains("another captured intent"));
    let state=f.actions.state.lock().expect("state");assert_eq!(state.goal_input_stop_attempts.get(&stop.request_id).expect("attempt").input,stop);
}

#[test]
fn cleanup_uncertainty_is_sticky_even_after_saved_request_succeeds() {
    let (f,_,_,input)=fixture();let stop=captured(&input);f.actions.goal_input_stop(stop.clone()).expect("Stop");
    f.actions.goal_input_stop_uncertain(&stop,"the captured native cancellation did not confirm").expect("save first uncertainty");
    f.actions.goal_input_stop_uncertain(&stop,"a later and less useful error").expect("preserve first uncertainty");
    {let db=f.agent.db.lock().expect("db");let mut saved=request(&db.conn,&stop.request_id).expect("request").expect("saved");
        saved.public.status="succeeded".into();saved.completed=true;save_request(&db.conn,&saved).expect("synthetic success");}
    let receipt=f.actions.goal_input_stop(stop).expect("inspect");assert_eq!(receipt.request.status,"succeeded");
    assert_eq!(receipt.unconfirmed_reason.expect("sticky cleanup reason").message,"the captured native cancellation did not confirm");assert!(!receipt.work_joined);
}

#[test]
fn memory_retains_uncertainty_when_its_followup_sql_save_fails() {
    let (f,_,_,input)=fixture();let stop=captured(&input);f.actions.goal_input_stop(stop.clone()).expect("Stop");
    {let db=f.agent.db.lock().expect("db");db.conn.execute_batch("CREATE TRIGGER fixture_fail_uncertainty BEFORE UPDATE ON dsh_goal_input_stops BEGIN SELECT RAISE(FAIL,'fixture uncertainty save failure'); END;").expect("failure fixture");}
    assert!(f.actions.goal_input_stop_uncertain(&stop,"native cleanup remains unconfirmed").is_err());
    let receipt=f.actions.goal_input_stop(stop).expect("memory uncertainty hydrates");
    assert_eq!(receipt.unconfirmed_reason.expect("memory-only uncertainty").message,"native cleanup remains unconfirmed");assert!(!receipt.work_joined);
}

#[test]
fn sender_closure_and_request_success_do_not_manufacture_native_work_join() {
    let (f,run_id,_,input)=fixture();let stop=captured(&input);let receipt=f.actions.goal_input_stop(stop.clone()).expect("Stop");
    assert!(!receipt.sender_closed);assert!(!receipt.work_joined);
    {let db=f.agent.db.lock().expect("db");runtime_joined(&db.conn,&input.runtime_id,&input.runtime_generation).expect("synthetic exact internal join evidence");
        let mut saved=request(&db.conn,&stop.request_id).expect("request").expect("saved");saved.public.status="succeeded".into();saved.completed=true;save_request(&db.conn,&saved).expect("synthetic success");}
    let closed=f.actions.goal_input_stop(stop.clone()).expect("inspect sender evidence");assert!(closed.sender_closed);assert!(!closed.work_joined);
    {let db=f.agent.db.lock().expect("db");let mut owned=run(&db.conn,&run_id).expect("run");owned.occupied=false;owned.public.state="released".into();save_run(&db.conn,&owned).expect("synthetic joined release");}
    assert!(f.actions.goal_input_stop(stop).expect("inspect exact released run").work_joined);
}

#[test]
fn action_capture_uses_goal_mapping_not_agentcore_request_run_namespace() {
    let (f,run_id,_,_)=fixture();action(&f,&run_id,"exact-native-action","exact-goal-call",|_|{});
    action(&f,&run_id,"completed-native-action","completed-goal-call",|saved|saved.action.status="completed".into());
    action(&f,&run_id,"unmapped-native-action","unmapped-goal-call",|_|{});
    let db=f.agent.db.lock().expect("db");db.conn.execute("DELETE FROM dsh_goal_calls WHERE call_id='unmapped-goal-call'",[]).expect("unmapped fixture");
    let owner=run(&db.conn,&run_id).expect("run").owner;assert_eq!(native_action_ids(&db,&owner,&run_id).expect("exact mapped IDs"),vec!["exact-native-action"]);
}

#[test]
fn action_capture_rejects_foreign_full_owner_instead_of_cancelling_it() {
    for case in 0..7 {
        let (f,run_id,_,_)=fixture();action(&f,&run_id,"foreign-action","foreign-call",|saved|match case {
            0=>saved.action.provider_profile_id.push_str("-other"),1=>saved.action.provider_fingerprint.push_str("-other"),2=>saved.action.root.push_str("-other"),
            3=>saved.expected_project_root=Some("C:/foreign-root".into()),4=>saved.action.project_id=Some("foreign-project".into()),
            5=>saved.runtime_generation.push_str("-other"),_=>saved.action.member_binding_id=Some("unbound-child".into())});
        let db=f.agent.db.lock().expect("db");let owner=run(&db.conn,&run_id).expect("run").owner;
        // A changed generation is excluded by the immutable mapping query;
        // selected rows with inconsistent owners are rejected before revocation.
        let result=native_action_ids(&db,&owner,&run_id);if case==5 {assert!(result.expect("foreign generation excluded").is_empty());}else{assert!(result.is_err(),"foreign owner {case}");}
    }
}

#[test]
fn captured_action_set_does_not_expand_to_later_session_work() {
    let (f,run_id,_,_)=fixture();action(&f,&run_id,"first-owned-action","first-call",|_|{});
    let frozen;
    {let db=f.agent.db.lock().expect("db");let owner=run(&db.conn,&run_id).expect("run").owner;frozen=native_action_ids(&db,&owner,&run_id).expect("capture before unlock");}
    let later_id=later_run_same_goal_ref(&f,&run_id);action(&f,&later_id,"later-owned-action","later-call",|_|{});
    assert_eq!(frozen,vec!["first-owned-action"]);
    let db=f.agent.db.lock().expect("db");let later=run(&db.conn,&later_id).expect("later");
    assert_eq!(native_action_ids(&db,&later.owner,&later_id).expect("separate later IDs"),vec!["later-owned-action"]);
    let raw:String=db.conn.query_row("SELECT record FROM dsh_host_actions WHERE id='later-owned-action'",[],|row|row.get(0)).expect("later untouched");
    let saved:StoredAction=decode(&raw).expect("later action");assert_eq!(saved.action.status,"awaiting_review");
}

#[test]
fn saved_stop_request_or_ticket_owner_drift_never_hydrates_as_success() {
    let (f,_,_,input)=fixture();let stop=captured(&input);f.actions.goal_input_stop(stop.clone()).expect("Stop");
    {let db=f.agent.db.lock().expect("db");let mut saved=request(&db.conn,&stop.request_id).expect("request").expect("saved");
        saved.owner.provider_fingerprint.push_str("-other");save_request(&db.conn,&saved).expect("synthetic corrupt authority");}
    assert!(f.actions.goal_input_stop(stop).is_err());
}
