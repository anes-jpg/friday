//! Authored SOURCE-ONLY native SQL/HostState/source regression proposals.
//! UNCOMPILED AND UNRUN. These are not SDK/service/product acceptance evidence.
use super::*;
use super::super::{DshGoalOperation, DshGoalView, GoalClaim, GoalCommit, GoalAdmission, GoalPrepare};
use super::super::super::tests::{fixture as base_fixture, Fixture};

fn generation(f:&Fixture)->String {f.actions.state.lock().expect("host state").active.as_ref().expect("active runtime").generation.clone()}
fn fixture()->(Fixture,String,DshGoalView) {
    let f=base_fixture(false);
    let native_generation=generation(&f);
    {let db=f.agent.db.lock().expect("db");crate::dsh_native_epoch::register_test_runtime(&db.conn,"runtime-fixture",&native_generation).expect("epoch");}
    let goal=DshGoalView{id:"goal-input-fixture".into(),revision:1,objective:"Finish the input fixture".into(),phase:"active".into(),
        max_goal_rounds:8,rounds_started:0,created_at:1,updated_at:1,activation:"armed".into(),blocked_reason:None};
    let request=f.actions.goal_submit("runtime-fixture",&f.session.id,f.session.project_id.as_deref(),&uuid::Uuid::now_v7().to_string(),
        DshGoalOperation::Create{objective:goal.objective.clone(),max_goal_rounds:Some(8)}).expect("queue goal");
    let permit=f.actions.goal_deliver("runtime-fixture").expect("deliver goal").expect("goal permit");
    f.actions.goal_claim("runtime-fixture",GoalClaim{sdk_session_id:permit.sdk_session_id.clone(),request_id:permit.request_id.clone(),lease:permit.lease.clone()}).expect("claim goal");
    f.actions.goal_commit("runtime-fixture",GoalCommit{sdk_session_id:permit.sdk_session_id,request_id:permit.request_id,lease:permit.lease,goal:Some(goal.clone()),error:None}).expect("commit goal");
    (f,request.run_id.expect("goal run"),goal)
}
fn input(f:&Fixture,run:&str)->DshGoalInputSubmit {DshGoalInputSubmit{runtime_id:"runtime-fixture".into(),runtime_generation:generation(f),
    session_id:f.session.id.clone(),sdk_session_id:f.session.sdk_session_id.clone(),project_id:f.session.project_id.clone(),
    run_id:run.into(),request_id:uuid::Uuid::now_v7().to_string(),mode:InputMode::Steer,text:"Open the draft document".into()}}
fn get(request:&DshGoalInputSubmit)->DshGoalInputGet {DshGoalInputGet{runtime_id:request.runtime_id.clone(),runtime_generation:request.runtime_generation.clone(),
    session_id:request.session_id.clone(),sdk_session_id:request.sdk_session_id.clone(),project_id:request.project_id.clone(),
    run_id:request.run_id.clone(),ticket_id:request.request_id.clone(),include_text:true}}
fn observe(f:&Fixture,seq:u64,kind:&str,data:Value)->Result<(),String> {
    super::super::observe_source(&f.agent.db,"runtime-fixture",&generation(f),seq,"session.event",&json!({"sessionId":f.session.sdk_session_id,"event":{"type":kind,"data":data}}))
}
fn bound(f:&Fixture,request:&DshGoalInputSubmit)->(InputDelivery,InputClaimReceipt) {
    f.actions.goal_input_submit(request.clone(),false).expect("save input");
    let delivery=f.actions.goal_input_deliver("runtime-fixture").expect("poll").expect("next").delivery.expect("delivery");
    let claim=f.actions.goal_input_bind_claim("runtime-fixture",InputBindClaim{address:delivery.address.clone(),ticket_id:delivery.ticket_id.clone(),
        lease:delivery.lease.clone(),message_id:format!("message-{}",delivery.ticket_id),content_sha256:delivery.content_sha256.clone()}).expect("bind");
    (delivery,claim)
}
fn message(claim:&InputClaimReceipt,text:&str)->Value {json!({"id":claim.message_id,"role":"user","source":{"kind":"user"},"content":[{"type":"text","text":text}]})}
fn claimed(f:&Fixture,claim:&InputClaimReceipt,turn:u64) {
    let result=f.actions.goal_input_claimed_once("runtime-fixture",&InputClaimed{address:claim.address.clone(),ticket_id:claim.ticket_id.clone(),claim_id:claim.claim_id.clone(),
        message_id:claim.message_id.clone(),content_sha256:claim.content_sha256.clone(),turn}).expect("actual claimed event");
    assert_eq!(result,Some(json!({"recorded":true,"ticketId":claim.ticket_id,"messageId":claim.message_id,"turn":turn})),
        "The actual plugin waits for the exact captured claim receipt before model admission");
}
fn admission(f:&Fixture,run:&str,goal:&DshGoalView,claim:&InputClaimReceipt,turn:u64)->GoalAdmission {GoalAdmission{sdk_session_id:f.session.sdk_session_id.clone(),run_id:run.into(),goal:Some(goal.clone()),
    turn,step:1,message_id:None,round:None,human_inputs:vec![BoundInputRef{ticket_id:claim.ticket_id.clone(),message_id:claim.message_id.clone(),content_sha256:claim.content_sha256.clone()}]}}
fn admitted(f:&Fixture,request:&DshGoalInputSubmit,goal:&DshGoalView)->InputClaimReceipt {
    let (_,claim)=bound(f,request);
    observe(f,1,"agent/inbox/spliced",json!({"inserted":[message(&claim,&request.text)]})).expect("insert");
    observe(f,2,"turn/start",json!({"turn":4})).expect("turn start");claimed(f,&claim,4);
    assert!(f.actions.goal_admit_once("runtime-fixture",&admission(f,&request.run_id,goal,&claim,4)).expect("admit").is_some());
    claim
}

#[test]
fn input_is_durable_native_stamped_and_does_not_reserve_another_turn() {
    let (f,run,_)=fixture();let request=input(&f,&run);
    let saved=f.actions.goal_input_submit(request.clone(),false).expect("save");
    assert!(matches!(saved.state,InputTicketState::Saved));assert!(matches!(saved.origin,InputOrigin::Desktop));assert_eq!(saved.ticket_id,request.request_id);
    let db=f.agent.db.lock().expect("db");
    let leases:i64=db.conn.query_row("SELECT COUNT(*) FROM harness_turn_leases WHERE native_session_id=?1",params![f.session.id],|row|row.get(0)).expect("lease count");assert_eq!(leases,0);
    assert_eq!(record(&db.conn,&request.request_id).expect("saved ticket").expect("ticket").text,request.text);
    drop(db);
    let mut voice=input(&f,&run);voice.mode=InputMode::Followup;
    let saved=f.actions.goal_input_submit(voice.clone(),true).expect("voice save");
    assert!(matches!(saved.origin,InputOrigin::Voice{utterance_id} if utterance_id==voice.request_id));
}
#[test]
fn identical_request_uuid_hydrates_without_replay_or_new_history_sequence() {
    let (f,run,_)=fixture();let request=input(&f,&run);
    f.actions.goal_input_submit(request.clone(),false).expect("first");
    f.actions.goal_input_submit(request.clone(),false).expect("idempotent lookup");
    let db=f.agent.db.lock().expect("db");let count:i64=db.conn.query_row("SELECT COUNT(*) FROM dsh_goal_inputs",[],|row|row.get(0)).expect("count");assert_eq!(count,1);
    let mut changed=request.clone();changed.text.push('!');drop(db);
    assert!(f.actions.goal_input_submit(changed,false).is_err());assert!(f.actions.goal_input_submit(request,true).is_err());
}
#[test]
fn captured_generation_and_sdk_destination_cannot_retarget_input() {
    let (f,run,_)=fixture();let request=input(&f,&run);let mut stale=request.clone();stale.runtime_generation.push_str("-old");
    assert!(f.actions.goal_input_submit(stale,false).is_err());let mut foreign=request;foreign.sdk_session_id.push_str("-foreign");
    assert!(f.actions.goal_input_submit(foreign,false).is_err());
    let db=f.agent.db.lock().expect("db");assert!(records(&db.conn,"absent").expect("empty lane").is_empty());
}
#[test]
fn delivery_is_once_and_binding_requires_the_original_generated_message() {
    let (f,run,_)=fixture();let request=input(&f,&run);let (delivery,claim)=bound(&f,&request);assert!(claim.execute);
    assert!(f.actions.goal_input_deliver("runtime-fixture").expect("second poll").is_none());
    let duplicate=InputBindClaim{address:delivery.address,ticket_id:delivery.ticket_id,lease:delivery.lease,message_id:claim.message_id.clone(),content_sha256:claim.content_sha256};
    assert!(!f.actions.goal_input_bind_claim("runtime-fixture",duplicate).expect("duplicate is inspection").execute);
    let mut changed=InputBindClaim{address:claim.address,ticket_id:claim.ticket_id,lease:request.request_id,message_id:claim.message_id,content_sha256:delivery.content_sha256};changed.message_id.push_str("-different");
    assert!(f.actions.goal_input_bind_claim("runtime-fixture",changed).is_err());
}
#[test]
fn real_insertion_claim_admission_started_step_and_acceptance_are_separate() {
    let (f,run,goal)=fixture();let request=input(&f,&run);let (_,claim)=bound(&f,&request);
    observe(&f,1,"agent/inbox/spliced",json!({"inserted":[message(&claim,&request.text)]})).expect("insert");
    observe(&f,2,"turn/start",json!({"turn":4})).expect("turn");
    let frame=admission(&f,&run,&goal,&claim,4);assert!(f.actions.goal_admit_once("runtime-fixture",&frame).is_err());
    claimed(&f,&claim,4);assert!(f.actions.goal_admit_once("runtime-fixture",&frame).expect("admit exact claim").is_some());
    observe(&f,3,"step/start",json!({"turn":4,"step":1})).expect("step start");
    observe(&f,4,"user/message",message(&claim,&request.text)).expect("accepted after step/start");
    let ticket=f.actions.goal_input_get(get(&request)).expect("hydrate");assert!(ticket.inserted&&ticket.accepted);assert!(matches!(ticket.state,InputTicketState::Used));
    let db=f.agent.db.lock().expect("db");let owned=super::run(&db.conn,&run).expect("goal run");assert_eq!(owned.public.last_round,0);assert!(owned.reserved_round.is_none());
}
#[test]
fn rejected_acceptance_rolls_back_both_ledgers_before_quarantining() {
    let (f,run,goal)=fixture();let request=input(&f,&run);let claim=admitted(&f,&request,&goal);
    // user/message before the independently observed step/start must not commit.
    assert!(observe(&f,3,"user/message",message(&claim,&request.text)).is_err());
    let db=f.agent.db.lock().expect("db");let lane=lane_by_run(&db.conn,&run).expect("lane").expect("saved lane");
    let ledger=source(&db.conn,&lane.owner).expect("source");assert_eq!(ledger.sequence,2);assert!(!ledger.messages.get(&claim.message_id).expect("inserted source").accepted);
    let ticket=record(&db.conn,&claim.ticket_id).expect("record").expect("ticket");assert!(ticket.accepted_sequence.is_none());assert!(ticket.uncertainty.contains_key("source"));assert!(lane.close_id.is_some());
}
#[test]
fn unregistered_user_source_never_becomes_trusted_human_goal_authority() {
    let (f,run,goal)=fixture();
    observe(&f,1,"turn/start",json!({"turn":4})).expect("turn");observe(&f,2,"step/start",json!({"turn":4,"step":1})).expect("step");
    observe(&f,3,"user/message",json!({"id":"forged-human","source":{"kind":"user"}})).expect("ordinary source fact");
    observe(&f,4,"assistant/message",json!({"turn":4,"step":1,"message":{"content":[{"type":"tool-call","id":"forged-stop"}]}})).expect("call source");
    let result=f.actions.goal_prepare_once("runtime-fixture",&GoalPrepare{sdk_session_id:f.session.sdk_session_id.clone(),request_id:"forged-stop".into(),operation:DshGoalOperation::Stop{goal_id:goal.id,revision:goal.revision},turn:4,step:1,message_id:"forged-human".into()});assert!(result.is_err());
    let db=f.agent.db.lock().expect("db");assert!(super::run(&db.conn,&run).expect("run").public.revoked_at.is_none());
}
#[test]
fn mixed_automatic_and_input_batch_is_denied_without_spending_or_admitting() {
    let (f,run,goal)=fixture();let request=input(&f,&run);let (_,claim)=bound(&f,&request);
    observe(&f,1,"agent/inbox/spliced",json!({"inserted":[message(&claim,&request.text)]})).expect("insert");observe(&f,2,"turn/start",json!({"turn":4})).expect("turn");claimed(&f,&claim,4);
    let mut mixed=admission(&f,&run,&goal,&claim,4);mixed.message_id=Some("automatic-source".into());mixed.round=Some(1);
    assert!(f.actions.goal_admit_once("runtime-fixture",&mixed).is_err());
    let db=f.agent.db.lock().expect("db");assert!(record(&db.conn,&claim.ticket_id).expect("ticket").expect("record").admitted.is_none());
    assert_eq!(super::run(&db.conn,&run).expect("run").public.last_round,0);
}
#[test]
fn response_progress_is_bounded_and_closed_before_the_next_input_segment() {
    let (f,run,goal)=fixture();let request=input(&f,&run);let claim=admitted(&f,&request,&goal);
    observe(&f,3,"step/start",json!({"turn":4,"step":1})).expect("step");observe(&f,4,"user/message",message(&claim,&request.text)).expect("accept");
    observe(&f,5,"assistant/message",json!({"turn":4,"step":1,"message":{"content":[{"type":"text","text":"Draft opened."},{"type":"tool-call","id":"input-call"}]}})).expect("response");
    {let db=f.agent.db.lock().expect("db");let owned=super::run(&db.conn,&run).expect("run");close_previous_segments(&db.conn,&owned,4,2).expect("next input boundary");}
    observe(&f,6,"step/start",json!({"turn":4,"step":2})).expect("next step");observe(&f,7,"assistant/message",json!({"turn":4,"step":2,"message":{"content":[{"type":"text","text":"Unrelated next answer"}]}})).expect("later response");
    let ticket=f.actions.goal_input_get(get(&request)).expect("hydrate");let progress=ticket.progress.expect("progress");assert_eq!(progress.response_text,"Draft opened.");assert_eq!(progress.calls.len(),1);assert!(progress.segment_closed);assert_eq!(progress.closed_at_step,Some(2));
    let mut bounded=progress;bounded.response_text.clear();append_bounded_response(&mut bounded,&"é".repeat(MAX_RESPONSE_BYTES));assert!(bounded.response_truncated);assert!(bounded.response_text.len()<=MAX_RESPONSE_BYTES);
}
#[test]
fn frozen_closure_covers_lost_delivery_and_does_not_claim_cancellation() {
    let (f,run,_)=fixture();let first=input(&f,&run);let second=input(&f,&run);
    f.actions.goal_input_submit(first.clone(),false).expect("first");f.actions.goal_input_submit(second.clone(),false).expect("second");
    let _lost=f.actions.goal_input_deliver("runtime-fixture").expect("deliver").expect("lost response");
    let closed=f.actions.goal_input_close_request("runtime-fixture",InputCloseRequest{sdk_session_id:f.session.sdk_session_id.clone(),run_id:run}).expect("close request");
    assert_eq!(closed.manifests.len(),1);let manifest=closed.manifests.into_iter().next().expect("manifest");assert_eq!(manifest.tickets.len(),2);
    let before=f.actions.goal_input_get(get(&first)).expect("hydrate sealed");assert!(!before.sender_closed);assert!(matches!(before.state,InputTicketState::Unconfirmed));
    let ack=InputClosed{address:manifest.address,close_id:manifest.close_id,lease:manifest.lease,manifest_sha256:manifest.manifest_sha256,
        tickets:manifest.tickets.into_iter().map(|item|InputCloseItem{ticket_id:item.ticket_id,message_id:item.message_id,outcome:PendingCloseOutcome::NeverCalled}).collect()};
    f.actions.goal_input_closed("runtime-fixture",ack).expect("complete positive no-call ack");
    let after=f.actions.goal_input_get(get(&first)).expect("hydrate ack");assert!(after.sender_closed);assert!(matches!(after.state,InputTicketState::RetainedAsDraft));
}
#[test]
fn wrong_generation_join_does_not_release_the_saved_sender() {
    let (f,run,_)=fixture();let request=input(&f,&run);f.actions.goal_input_submit(request.clone(),false).expect("save");
    let db=f.agent.db.lock().expect("db");runtime_joined(&db.conn,"runtime-fixture","wrong-generation").expect("no matching lanes");
    let lane=lane_by_run(&db.conn,&run).expect("lane").expect("saved");assert!(lane.runtime_join_proof.is_none());assert!(!sender_barrier_closed(&lane,&records(&db.conn,&lane.address.lane_id).expect("records")));
    runtime_joined(&db.conn,"runtime-fixture",&request.runtime_generation).expect("internal exact native join hook");
    let lane=lane_by_run(&db.conn,&run).expect("lane").expect("saved");assert!(sender_barrier_closed(&lane,&records(&db.conn,&lane.address.lane_id).expect("records")));
}
#[test]
fn sql_message_identity_is_unique_per_generation_and_history_sequence_is_stable() {
    let (f,run,_)=fixture();let first=input(&f,&run);let second=input(&f,&run);let (_,one)=bound(&f,&first);
    f.actions.goal_input_submit(second.clone(),false).expect("second");let delivery=f.actions.goal_input_deliver("runtime-fixture").expect("deliver").expect("next").delivery.expect("input");
    assert!(f.actions.goal_input_bind_claim("runtime-fixture",InputBindClaim{address:delivery.address,ticket_id:delivery.ticket_id,lease:delivery.lease,message_id:one.message_id,content_sha256:delivery.content_sha256}).is_err());
    let db=f.agent.db.lock().expect("db");let sequence:u64=db.conn.query_row("SELECT created_sequence FROM dsh_goal_inputs WHERE ticket_id=?1",params![first.request_id],|row|row.get(0)).expect("sequence");
    let saved=record(&db.conn,&first.request_id).expect("ticket").expect("record");save_record(&db.conn,&saved).expect("same record");
    let after:u64=db.conn.query_row("SELECT created_sequence FROM dsh_goal_inputs WHERE ticket_id=?1",params![first.request_id],|row|row.get(0)).expect("sequence");assert_eq!(sequence,after);
}

#[test]
fn input_actions_require_goal_call_mapping_and_full_native_owner_not_action_run_id() {
    let (f,run,goal)=fixture();let request=input(&f,&run);let claim=admitted(&f,&request,&goal);
    observe(&f,3,"step/start",json!({"turn":4,"step":1})).expect("step");observe(&f,4,"user/message",message(&claim,&request.text)).expect("accept");
    observe(&f,5,"assistant/message",json!({"turn":4,"step":1,"message":{"content":[{"type":"tool-call","id":"exact-action-call"}]}})).expect("source call");
    let db=f.agent.db.lock().expect("db");let mut ticket=record(&db.conn,&request.request_id).expect("ticket").expect("record");
    let mut action=super::super::super::StoredAction{action:super::super::super::DshHostAction{
        id:"native-action-for-input".into(),runtime_id:request.runtime_id.clone(),session_id:request.session_id.clone(),sdk_session_id:request.sdk_session_id.clone(),
        member_binding_id:None,root_sdk_session_id:None,call_id:"exact-action-call".into(),request_id:"native-request-for-input".into(),thread_id:"thread-input".into(),
        project_id:ticket.owner.project_id.clone(),root:ticket.owner.root.clone(),provider_profile_id:ticket.owner.provider_id.clone(),provider_fingerprint:ticket.owner.provider_fingerprint.clone(),
        tool:"fs_read".into(),args:json!({}),status:"completed".into(),run_id:Some("separate-agentcore-request-run".into()),plan:None,result:None,error:None,created_at:1,updated_at:1},
        runtime_generation:request.runtime_generation.clone(),requested_args:json!({}),expected_project_root:ticket.owner.expected_project_root.clone()};
    db.conn.execute("INSERT INTO dsh_host_actions(id,session_id,sdk_session_id,call_id,runtime_id,request_id,status,record,created_at,updated_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,1,1)",
        params![action.action.id,action.action.session_id,action.action.sdk_session_id,action.action.call_id,action.action.runtime_id,action.action.request_id,action.action.status,encode(&action).expect("action record")]).expect("saved native action fixture");
    hydrate_actions(&db.conn,&mut ticket).expect("unmapped hydration");assert!(ticket.progress.as_ref().expect("progress").action_ids.is_empty());
    db.conn.execute("INSERT INTO dsh_goal_calls(runtime_id,runtime_generation,sdk_session_id,call_id,run_id) VALUES(?1,?2,?3,?4,'foreign-goal-run')",params![request.runtime_id,request.runtime_generation,request.sdk_session_id,action.action.call_id]).expect("wrong goal map");
    hydrate_actions(&db.conn,&mut ticket).expect("foreign goal hydration");assert!(ticket.progress.as_ref().expect("progress").action_ids.is_empty());
    db.conn.execute("UPDATE dsh_goal_calls SET run_id=?1 WHERE call_id=?2",params![run,action.action.call_id]).expect("exact map");
    hydrate_actions(&db.conn,&mut ticket).expect("exact hydration");assert_eq!(ticket.progress.as_ref().expect("progress").action_ids,vec![action.action.id.clone()]);
    action.action.provider_profile_id.push_str("-other");db.conn.execute("UPDATE dsh_host_actions SET record=?1 WHERE id=?2",params![encode(&action).expect("action record"),action.action.id]).expect("other provider profile");
    hydrate_actions(&db.conn,&mut ticket).expect("other owner hydration");assert!(ticket.progress.as_ref().expect("progress").action_ids.is_empty());
}
#[test]
fn memory_only_revocation_is_visible_as_unconfirmed_without_manufacturing_sender_join() {
    let (f,run,_)=fixture();let request=input(&f,&run);f.actions.goal_input_submit(request.clone(),false).expect("save");
    {let mut state=f.actions.state.lock().expect("state");seal_run_memory(&mut state,&request.runtime_id,&request.runtime_generation,&run);}
    let ticket=f.actions.goal_input_get(get(&request)).expect("saved lookup");assert!(!ticket.sender_closed);assert!(matches!(ticket.state,InputTicketState::Unconfirmed));assert!(ticket.uncertainty.contains_key("closure"));
    let db=f.agent.db.lock().expect("db");assert!(lane_by_run(&db.conn,&run).expect("lane").expect("saved").runtime_join_proof.is_none());
}

#[test]
fn shared_input_batch_keeps_each_ticket_paired_with_its_generated_message() {
    let (f,run,goal)=fixture();
    let mut first=input(&f,&run);
    first.request_id="00000000-0000-4000-8000-000000000001".into();
    let mut second=input(&f,&run);
    second.request_id="00000000-0000-4000-8000-000000000002".into();
    second.text="Use the second source too".into();
    let mut claims=Vec::new();
    // SDK message ordering is deliberately the reverse of input UUID ordering.
    for (request,message_id) in [(&first,"message-z"),(&second,"message-a")] {
        f.actions.goal_input_submit(request.clone(),false).expect("save input");
        let delivery=f.actions.goal_input_deliver("runtime-fixture").expect("poll").expect("next").delivery.expect("delivery");
        let claim=f.actions.goal_input_bind_claim("runtime-fixture",InputBindClaim{address:delivery.address,ticket_id:delivery.ticket_id,
            lease:delivery.lease,message_id:message_id.into(),content_sha256:delivery.content_sha256}).expect("bind generated message");
        claims.push(claim);
    }
    observe(&f,1,"agent/inbox/spliced",json!({"inserted":[message(&claims[0],&first.text),message(&claims[1],&second.text)]})).expect("insert both");
    observe(&f,2,"turn/start",json!({"turn":4})).expect("turn start");
    for claim in &claims {claimed(&f,claim,4);}
    let mut frame=admission(&f,&run,&goal,&claims[0],4);
    frame.human_inputs.push(BoundInputRef{ticket_id:claims[1].ticket_id.clone(),message_id:claims[1].message_id.clone(),content_sha256:claims[1].content_sha256.clone()});
    assert!(f.actions.goal_admit_once("runtime-fixture",&frame).expect("admit shared batch").is_some());
    for request in [&first,&second] {
        let ticket=f.actions.goal_input_get(get(request)).expect("exact saved input");
        assert!(ticket.actual_frame.is_some(),"Admission is evidence before acceptance");
        assert!(!ticket.accepted,"Independent user/message acceptance has not occurred");
        let progress=ticket.progress.expect("shared native segment");
        assert_eq!(progress.association,InputAssociation::SharedBatch);
        assert_eq!(progress.batch_ticket_ids,vec![first.request_id.clone(),second.request_id.clone()]);
        assert_eq!(progress.batch_message_ids,vec!["message-z".to_owned(),"message-a".to_owned()]);
        assert!(progress.response_text.is_empty());
    }
}
