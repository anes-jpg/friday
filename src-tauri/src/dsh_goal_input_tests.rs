//! Authored source-only test proposal. UNCOMPILED AND UNRUN.
//! These test reducers only; SQL/locks/source/bridge/Agent integration is separate.
use super::*;

fn lane() -> InputLane {
    let owner = GoalOwner { runtime_id: "runtime-a".into(), runtime_generation: "generation-a".into(),
        session_id: "native-session-a".into(), sdk_session_id: "sdk-session-a".into(),
        project_id: Some("project-a".into()), root: "C:\\work\\a".into(),
        expected_project_root: Some("C:\\work\\a".into()), provider_id: "provider-a".into(),
        provider_fingerprint: "provider-fingerprint-a".into() };
    let address = InputAddress { runtime_id: owner.runtime_id.clone(), runtime_generation: owner.runtime_generation.clone(),
        sdk_session_id: owner.sdk_session_id.clone(), run_id: "run-a".into(), lane_id: "lane-a".into() };
    InputLane::open(owner, address, "lane-lease-a".into()).expect("fixture lane")
}
fn ticket(lane: &InputLane, name: &str) -> InputRecord {
    InputRecord::prepared(lane, name.into(), format!("lease-{name}"), InputMode::Steer,
        InputOrigin::Desktop, "Open the draft document".into()).expect("fixture ticket")
}
fn bind(ticket: &InputRecord, message: &str) -> InputBindClaim {
    InputBindClaim { address: ticket.address.clone(), ticket_id: ticket.ticket_id.clone(),
        lease: ticket.lease.clone(), message_id: message.into(), content_sha256: ticket.content_sha256.clone() }
}
fn inserted(lane: &InputLane, name: &str, message: &str) -> InputRecord {
    let mut record = ticket(lane, name);
    record.deliver_once(lane).expect("fixture delivery");
    record.bind_claim(lane, &bind(&record, message), &format!("claim-{name}")).expect("fixture binding");
    record.observed_insert(message, "Open the draft document", 10).expect("fixture source insert");
    record
}
fn reference(record: &InputRecord) -> BoundInputRef {
    BoundInputRef { ticket_id: record.ticket_id.clone(), message_id: record.message_id.clone().expect("bound fixture"),
        content_sha256: record.content_sha256.clone() }
}
fn claim(record: &mut InputRecord, turn: u64) {
    record.observed_claim(&InputClaimed { address: record.address.clone(), ticket_id: record.ticket_id.clone(),
        claim_id: record.claim_id.clone().expect("dispatch claim"), message_id: record.message_id.clone().expect("bound message"),
        content_sha256: record.content_sha256.clone(), turn }).expect("actual dispatch-only claim evidence");
}
fn close(lane: &mut InputLane, records: &[InputRecord], outcome: PendingCloseOutcome) -> InputClosed {
    let manifest = freeze_close_manifest(lane, records, "close-a").expect("fixture manifest");
    InputClosed { address: manifest.address, close_id: manifest.close_id, lease: manifest.lease,
        manifest_sha256: manifest.manifest_sha256, tickets: manifest.tickets.into_iter().map(|item| InputCloseItem {
            ticket_id: item.ticket_id, message_id: item.message_id, outcome }).collect() }
}

#[test]
fn bind_is_single_use_and_changed_generated_id_is_denied() {
    let lane = lane(); let mut record = ticket(&lane, "ticket-a");
    record.deliver_once(&lane).expect("delivery");
    let request = bind(&record, "message-a");
    assert!(record.bind_claim(&lane, &request, "claim-a").expect("first claim").execute);
    assert!(!record.bind_claim(&lane, &request, "unused-new-claim").expect("duplicate evidence").execute);
    assert_eq!(record.claim_id.as_deref(), Some("claim-a"));
    assert!(record.bind_claim(&lane, &bind(&record, "message-b"), "claim-b").is_err());
}
#[test]
fn delivery_is_not_replayed_after_a_lost_response() {
    let lane = lane(); let mut record = ticket(&lane, "ticket-a");
    record.deliver_once(&lane).expect("first delivery");
    assert!(record.deliver_once(&lane).is_err());
    assert!(record.message_id.is_none());
}
#[test]
fn native_seal_blocks_delivery_and_new_bind() {
    let mut lane = lane(); let mut first = ticket(&lane, "ticket-a"); let mut second = ticket(&lane, "ticket-b");
    first.deliver_once(&lane).expect("delivery"); lane.seal("close-a").expect("seal");
    assert!(first.bind_claim(&lane, &bind(&first, "message-a"), "claim-a").is_err());
    assert!(second.deliver_once(&lane).is_err());
    assert!(InputRecord::prepared(&lane, "ticket-c".into(), "lease-c".into(), InputMode::Followup,
        InputOrigin::Desktop, "new text".into()).is_err());
}
#[test]
fn same_abbreviated_address_cannot_change_full_native_owner() {
    let lane = lane(); let mut record = ticket(&lane, "ticket-a"); let mut other = lane.clone();
    other.owner.provider_fingerprint = "changed-provider".into();
    assert!(record.deliver_once(&other).is_err());
    other = lane.clone(); other.owner.root = "C:\\work\\different".into();
    assert!(record.deliver_once(&other).is_err());
}
#[test]
fn exact_insert_resolves_only_dispatch_uncertainty() {
    let lane = lane(); let mut record = ticket(&lane, "ticket-a"); record.deliver_once(&lane).expect("delivery");
    record.bind_claim(&lane, &bind(&record, "message-a"), "claim-a").expect("claim");
    record.record_dispatch(&InputDispatchResult { address: record.address.clone(), ticket_id: record.ticket_id.clone(),
        claim_id: "claim-a".into(), message_id: "message-a".into(), outcome: DispatchOutcome::Threw }).expect("ambiguous result");
    record.uncertain("acceptance", "earlier acceptance is unconfirmed").expect("uncertainty");
    record.observed_insert("message-a", "Open the draft document", 10).expect("exact source");
    assert!(!record.uncertainty.contains_key("dispatch")); assert!(record.uncertainty.contains_key("acceptance"));
}
#[test]
fn source_text_or_second_insertion_cannot_rebind_a_ticket() {
    let lane = lane(); let mut record = inserted(&lane, "ticket-a", "message-a");
    assert!(record.observed_insert("message-a", "Open the draft document ", 10).is_err());
    assert!(record.observed_insert("message-a", "Open the draft document", 11).is_err());
    assert!(record.observed_insert("message-b", "Open the draft document", 10).is_err());
}
#[test]
fn proposed_actual_frame_can_admit_before_accepted_history() {
    let lane = lane(); let mut record = inserted(&lane, "ticket-a", "message-a"); let proof = reference(&record);
    let frame = InputFrame { turn: 7, step: 2 }; assert!(record.accepted_sequence.is_none());
    assert!(record.admit(&lane, &proof, &frame).is_err()); // insertion/current turn alone is insufficient
    claim(&mut record, 7);
    record.admit(&lane, &proof, &frame).expect("pre-step admission before user/message");
    record.observed_accept("message-a", "Open the draft document", &frame, 12).expect("later exact acceptance");
    record.observed_end(7, 14).expect("later end"); assert_eq!(record.ended_sequence, Some(14));
}
#[test]
fn one_ticket_cannot_admit_another_turn_or_step() {
    let lane = lane(); let mut record = inserted(&lane, "ticket-a", "message-a"); let proof = reference(&record);
    claim(&mut record, 7);
    record.admit(&lane, &proof, &InputFrame { turn: 7, step: 2 }).expect("first frame");
    assert!(record.admit(&lane, &proof, &InputFrame { turn: 8, step: 1 }).is_err());
    assert!(record.admit(&lane, &proof, &InputFrame { turn: 7, step: 3 }).is_err());
}
#[test]
fn close_manifest_accounts_for_never_received_delivery_and_queued_ticket() {
    let mut lane = lane(); let mut received_by_native_only = ticket(&lane, "lost-delivery");
    received_by_native_only.deliver_once(&lane).expect("native /next commit; plugin never receives reply");
    let mut records = vec![received_by_native_only, ticket(&lane, "still-queued")];
    let ack = close(&mut lane, &records, PendingCloseOutcome::NeverCalled);
    assert_eq!(ack.tickets.len(), 2); acknowledge_closed(&mut lane, &mut records, &ack).expect("full native cut");
    assert!(sender_barrier_closed(&lane, &records)); assert_eq!(records[0].text, "Open the draft document");
}
#[test]
fn missing_ticket_or_changed_manifest_does_not_close_sender() {
    let mut lane = lane(); let mut records = vec![ticket(&lane, "ticket-a"), ticket(&lane, "ticket-b")];
    let mut ack = close(&mut lane, &records, PendingCloseOutcome::NeverCalled); ack.tickets.pop();
    assert!(acknowledge_closed(&mut lane, &mut records, &ack).is_err()); assert!(!lane.close_acknowledged);
    let mut ack = close(&mut lane, &records, PendingCloseOutcome::NeverCalled); ack.manifest_sha256 = "0".repeat(64);
    assert!(acknowledge_closed(&mut lane, &mut records, &ack).is_err()); assert!(!sender_barrier_closed(&lane, &records));
}
#[test]
fn contradictory_close_is_atomic_and_does_not_clear_uncertainty() {
    let mut lane = lane(); let mut record = inserted(&lane, "ticket-b", "message-b");
    record.uncertain("acceptance", "unconfirmed accepted history").expect("uncertainty");
    let mut records = vec![ticket(&lane, "ticket-a"), record];
    let ack = close(&mut lane, &records, PendingCloseOutcome::NeverCalled);
    assert!(acknowledge_closed(&mut lane, &mut records, &ack).is_err());
    assert!(records.iter().all(|record| record.close_item.is_none()));
    assert!(records[1].uncertainty.contains_key("acceptance"));
}
#[test]
fn not_pending_is_closure_evidence_without_cancellation_or_uncertainty_erasure() {
    let mut lane = lane(); let mut record = inserted(&lane, "ticket-a", "message-a");
    record.uncertain("acceptance", "could be claimed or executing").expect("uncertainty");
    let mut records = vec![record]; let ack = close(&mut lane, &records, PendingCloseOutcome::NotPendingUnknown);
    acknowledge_closed(&mut lane, &mut records, &ack).expect("sender closed, normal settlement still required");
    assert!(sender_barrier_closed(&lane, &records)); assert!(records[0].uncertainty.contains_key("acceptance"));
    assert!(records[0].ended_sequence.is_none());
}
#[test]
fn manifest_membership_cannot_expand_after_seal() {
    let mut lane = lane(); let records = vec![ticket(&lane, "ticket-a")];
    let original = freeze_close_manifest(&mut lane, &records, "close-a").expect("first manifest");
    let same = freeze_close_manifest(&mut lane, &records, "close-a").expect("same frozen manifest");
    assert_eq!(original, same);
    let mut changed = records.clone(); changed[0].delivered = true;
    assert!(freeze_close_manifest(&mut lane, &changed, "close-a").is_err());
    assert!(freeze_close_manifest(&mut lane, &records, "different-close").is_err());
}
#[test]
fn runtime_join_is_exact_native_evidence_and_separate_from_deadline() {
    let mut lane = lane(); let records = vec![ticket(&lane, "ticket-a")];
    assert!(!sender_barrier_closed(&lane, &records));
    assert!(lane.record_runtime_join("runtime-a", "generation-b", "join-a").is_err());
    lane.record_runtime_join("runtime-a", "generation-a", "join-a").expect("actual native join only");
    assert!(sender_barrier_closed(&lane, &records));
    assert!(lane.record_runtime_join("runtime-a", "generation-a", "different-proof").is_err());
}
#[test]
fn exact_utf8_digest_does_not_normalize_human_input() {
    assert_ne!(text_digest("draft"), text_digest("draft "));
    assert_ne!(text_digest("\u{00e9}"), text_digest("e\u{0301}"));
    assert_ne!(text_digest("a\nb"), text_digest("a\r\nb"));
}
#[test]
fn duplicate_intent_preserves_origin_mode_and_exact_full_owner() {
    let lane = lane(); let record = ticket(&lane, "ticket-a"); let mut duplicate = record.clone();
    assert!(record.same_intent(&duplicate)); duplicate.origin = InputOrigin::Voice { utterance_id: "utterance-a".into() };
    assert!(!record.same_intent(&duplicate)); duplicate = record.clone(); duplicate.mode = InputMode::Inject;
    assert!(!record.same_intent(&duplicate));
}
#[test]
fn duplicated_native_record_slice_cannot_omit_another_manifest_ticket() {
    let mut lane = lane(); let a = ticket(&lane, "ticket-a"); let b = ticket(&lane, "ticket-b");
    let ack = close(&mut lane, &[a.clone(), b], PendingCloseOutcome::NeverCalled);
    let mut duplicated = vec![a.clone(), a];
    assert!(acknowledge_closed(&mut lane, &mut duplicated, &ack).is_err());
    assert!(!sender_barrier_closed(&lane, &duplicated));
}
#[test]
fn forwarded_claim_cannot_change_actual_turn_or_dispatch_binding() {
    let lane = lane(); let mut record = inserted(&lane, "ticket-a", "message-a"); claim(&mut record, 7);
    let wrong = InputClaimed { address: record.address.clone(), ticket_id: record.ticket_id.clone(),
        claim_id: "claim-ticket-a".into(), message_id: "message-a".into(), content_sha256: record.content_sha256.clone(), turn: 8 };
    assert!(record.observed_claim(&wrong).is_err()); assert_eq!(record.claimed_turn, Some(7));
}
#[test]
fn closed_unknown_input_is_not_still_shown_as_queued() {
    let mut lane = lane(); let mut records = vec![inserted(&lane, "ticket-a", "message-a")];
    let ack = close(&mut lane, &records, PendingCloseOutcome::NotPendingUnknown);
    acknowledge_closed(&mut lane, &mut records, &ack).expect("closed sender");
    assert_eq!(records[0].public_view(true, false).state, InputTicketState::Unconfirmed);
    assert!(records[0].public_view(true, false).text.is_none());
}
#[test]
fn native_join_does_not_make_unadmitted_input_look_queued_or_complete() {
    let lane = lane(); let record = inserted(&lane, "ticket-a", "message-a");
    assert_eq!(record.public_view(true, false).state, InputTicketState::Unconfirmed);
    assert!(!record.public_view(true, false).turn_ended);
}
