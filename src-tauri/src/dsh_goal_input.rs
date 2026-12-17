//! UNCOMPILED/UNRUN proposal: child module of dsh_host_actions::goals.
//! Reducer plus proposed SQL, HostState, private-route and source integration.
//! Apply only with the scoped parent/host patches in this scratch packet.
//! This source has not been compiled, run, installed or accepted in a product.

use super::{bounded, identifier, GoalOwner, SAFE};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;

pub(super) const MAX_PENDING_INPUTS: usize = 16;
pub(super) const MAX_LANE_TOMBSTONES: usize = 256;
pub(super) const MAX_RUNTIME_TOMBSTONES: usize = 1024;
const MAX_TEXT_BYTES: usize = 16_384;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum InputMode { Followup, Steer, Inject }

/// Native-stamped metadata, never a deserialized model tool authority.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", rename_all_fields = "camelCase", deny_unknown_fields)]
pub enum InputOrigin { Desktop, Voice { utterance_id: String } }

/// Both private desktop commands use this exact capture. Neither accepts origin,
/// owner, role, SDK message ID or caller-supplied authority. Voice is stamped by
/// dsh_goal_voice_input_submit with utterance_id == request_id.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DshGoalInputSubmit {
    pub runtime_id: String, pub runtime_generation: String,
    pub session_id: String, pub sdk_session_id: String, pub project_id: Option<String>,
    pub run_id: String, pub request_id: String, pub mode: InputMode, pub text: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DshGoalInputGet {
    pub runtime_id: String, pub runtime_generation: String,
    pub session_id: String, pub sdk_session_id: String, pub project_id: Option<String>,
    pub run_id: String, pub ticket_id: String, #[serde(default)] pub include_text: bool,
}

/// Read-only owning-session hydration across old runtime generations. Each
/// result keeps its saved exact owner; this cursor grants no live authority.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DshGoalInputList {
    pub session_id: String, pub sdk_session_id: String, pub project_id: Option<String>,
    pub run_id: Option<String>, pub before_sequence: Option<u64>, pub limit: u16,
    #[serde(default)] pub include_text: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DshGoalInputPage {
    pub tickets: Vec<DshGoalInputTicket>, pub next_before_sequence: Option<u64>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum InputAssociation { Exact, SharedBatch }

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct InputCallRef {
    pub sdk_session_id: String, pub call_id: String, pub turn: u64, pub step: u64,
}

/// Populated only by native-correlated source/call/action facts, never the UI's
/// latest session message. Closed segment is not proof requested work succeeded.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct InputProgressView {
    pub association: InputAssociation, pub batch_ticket_ids: Vec<String>, pub batch_message_ids: Vec<String>,
    pub turn: u64, pub first_step: u64, pub through_step: Option<u64>,
    pub closed_at_step: Option<u64>, pub segment_closed: bool,
    pub response_text: String, pub response_truncated: bool,
    pub calls: Vec<InputCallRef>, pub action_ids: Vec<String>, pub unconfirmed_reason: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum InputTicketState { Saved, Delivered, Queued, Used, TurnEnded, RetainedAsDraft, Unconfirmed }

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DshGoalInputTicket {
    /// Exactly the caller's stable requestId; idempotency never changes it.
    pub ticket_id: String, pub runtime_id: String, pub runtime_generation: String,
    pub session_id: String, pub sdk_session_id: String, pub project_id: Option<String>,
    pub run_id: String, pub lane_id: String, pub requested_mode: InputMode, pub origin: InputOrigin,
    pub content_sha256: String, pub state: InputTicketState, pub message_id: Option<String>,
    pub actual_frame: Option<InputFrame>, pub delivered: bool, pub inserted: bool,
    pub accepted: bool, pub turn_ended: bool, pub sender_closed: bool,
    pub uncertainty: BTreeMap<String, String>,
    pub progress: Option<InputProgressView>,
    #[serde(skip_serializing_if = "Option::is_none")] pub text: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct InputAddress {
    pub runtime_id: String,
    pub runtime_generation: String,
    pub sdk_session_id: String,
    pub run_id: String,
    pub lane_id: String,
}

impl InputAddress {
    fn validate(&self) -> Result<(), String> {
        for value in [&self.runtime_id, &self.runtime_generation, &self.sdk_session_id, &self.run_id, &self.lane_id] { identifier(value)?; }
        Ok(())
    }
    fn matches_owner(&self, owner: &GoalOwner) -> bool {
        self.runtime_id == owner.runtime_id && self.runtime_generation == owner.runtime_generation
            && self.sdk_session_id == owner.sdk_session_id
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct InputFrame { pub turn: u64, pub step: u64 }

impl InputFrame {
    fn validate(&self) -> Result<(), String> {
        if self.turn == 0 || self.step == 0 || self.turn > SAFE || self.step > SAFE { return Err("Input frame must contain positive safe turn/step numbers".into()); }
        Ok(())
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BoundInputRef { pub ticket_id: String, pub message_id: String, pub content_sha256: String }

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InputDelivery {
    pub address: InputAddress, pub ticket_id: String, pub lease: String, pub lane_lease: String,
    pub mode: InputMode, pub text: String, pub content_sha256: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct InputBindClaim {
    pub address: InputAddress, pub ticket_id: String, pub lease: String,
    pub message_id: String, pub content_sha256: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InputClaimReceipt {
    pub address: InputAddress, pub ticket_id: String, pub message_id: String,
    pub content_sha256: String, pub claim_id: String, pub execute: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DispatchOutcome { Returned, Threw, NotCalledAfterSeal }

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct InputDispatchResult {
    pub address: InputAddress, pub ticket_id: String, pub claim_id: String,
    pub message_id: String, pub outcome: DispatchOutcome,
}

/// Authenticated plugin evidence from the REAL dispatch-only inbox/claimed
/// event. It is not present in session.event stdout and grants no permission.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct InputClaimed {
    pub address: InputAddress, pub ticket_id: String, pub claim_id: String,
    pub message_id: String, pub content_sha256: String, pub turn: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PendingCloseOutcome { NeverCalled, Removed, NotPendingUnknown }

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct InputCloseItem {
    pub ticket_id: String, pub message_id: Option<String>,
    pub outcome: PendingCloseOutcome,
}

/// Native freezes ALL lane tickets under the same lock as seal, including a
/// delivered /next response that the plugin never received. No text is exposed.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct InputCloseManifestItem {
    pub ticket_id: String, pub content_sha256: String, pub delivered: bool,
    pub message_id: Option<String>, pub claim_id: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct InputCloseManifest {
    pub address: InputAddress, pub close_id: String, pub lease: String,
    pub manifest_sha256: String, pub tickets: Vec<InputCloseManifestItem>,
}

/// A cleanup claim from the authenticated trusted plugin, NOT proof by itself.
/// Native must corroborate exact lane/close/lease, complete ticket coverage,
/// no new claims, local claimed/restoration handling and normal goal joins.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct InputClosed {
    pub address: InputAddress, pub close_id: String, pub lease: String,
    pub manifest_sha256: String, pub tickets: Vec<InputCloseItem>,
}

/// Separate future queue-edit operations; not implemented by this reducer.
#[derive(Clone, Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", rename_all_fields = "camelCase", deny_unknown_fields)]
pub enum PendingInputMutation {
    Replace { request_id: String, address: InputAddress, target_ticket_id: String,
        expected_message_id: String, expected_revision: u64, text: String },
    Remove { request_id: String, address: InputAddress, target_ticket_id: String,
        expected_message_id: String, expected_revision: u64 },
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct InputLane {
    pub owner: GoalOwner, pub address: InputAddress, pub lease: String,
    pub close_id: Option<String>, pub close_acknowledged: bool,
    pub close_manifest: Option<InputCloseManifest>,
    pub runtime_join_proof: Option<String>,
}

impl InputLane {
    pub(super) fn open(owner: GoalOwner, address: InputAddress, lease: String) -> Result<Self, String> {
        address.validate()?; identifier(&lease)?;
        if !address.matches_owner(&owner) { return Err("Input lane changed its exact native owner".into()); }
        Ok(Self { owner, address, lease, close_id: None, close_acknowledged: false, close_manifest: None, runtime_join_proof: None })
    }
    pub(super) fn accepts_claims(&self) -> bool { self.close_id.is_none() && self.runtime_join_proof.is_none() }
    pub(super) fn seal(&mut self, close_id: &str) -> Result<(), String> {
        identifier(close_id)?;
        match self.close_id.as_deref() {
            Some(saved) if saved != close_id => Err("Input close identity is immutable".into()),
            Some(_) => Ok(()),
            None => { self.close_id = Some(close_id.into()); Ok(()) }
        }
    }
    /// Call only in the existing native exact-generation child+host join path.
    /// No HTTP DTO or elapsed deadline may invoke this internal transition.
    pub(super) fn record_runtime_join(&mut self, runtime: &str, generation: &str, proof_id: &str) -> Result<(), String> {
        identifier(proof_id)?;
        if self.address.runtime_id != runtime || self.address.runtime_generation != generation { return Err("Input join belongs to another native generation".into()); }
        if self.runtime_join_proof.as_deref().is_some_and(|saved| saved != proof_id) { return Err("Input join proof changed".into()); }
        self.runtime_join_proof = Some(proof_id.into());
        Ok(())
    }
}

/// Caller first seals synchronous in-memory authority, then obtains a complete
/// same-lane SQL snapshot under HostState -> DB. Failure MUST leave that seal.
/// A manifest is immutable: retries return it, never a newly expanded manifest.
pub(super) fn freeze_close_manifest(lane: &mut InputLane, tickets: &[InputRecord], close_id: &str) -> Result<InputCloseManifest, String> {
    lane.seal(close_id)?;
    if tickets.len() > MAX_LANE_TOMBSTONES { return Err("Input close manifest exceeds the retained lane bound".into()); }
    let mut entries = BTreeMap::new();
    for ticket in tickets {
        ticket.same_lane(lane)?;
        if entries.insert(ticket.ticket_id.clone(), InputCloseManifestItem {
            ticket_id: ticket.ticket_id.clone(), content_sha256: ticket.content_sha256.clone(),
            delivered: ticket.delivered, message_id: ticket.message_id.clone(), claim_id: ticket.claim_id.clone(),
        }).is_some() { return Err("Duplicate input manifest ticket".into()); }
    }
    // serde_json serializes this fixed tuple/struct vocabulary deterministically;
    // the JS peer echoes this native digest and does not recanonicalize JSON.
    let entries: Vec<_> = entries.into_values().collect();
    let bytes = serde_json::to_vec(&(&lane.address, close_id, &entries)).map_err(|error| error.to_string())?;
    let mut digest = Sha256::new();
    digest.update(b"friday-goal-input-close-manifest-v1\0"); digest.update(bytes);
    let manifest = InputCloseManifest { address: lane.address.clone(), close_id: close_id.into(), lease: lane.lease.clone(),
        manifest_sha256: format!("{:x}", digest.finalize()), tickets: entries };
    if let Some(saved) = &lane.close_manifest {
        if saved != &manifest { return Err("The frozen input close manifest changed".into()); }
        return Ok(saved.clone());
    }
    lane.close_manifest = Some(manifest.clone());
    Ok(manifest)
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct InputRecord {
    pub owner: GoalOwner, pub address: InputAddress, pub ticket_id: String,
    pub lease: String, pub mode: InputMode, pub origin: InputOrigin,
    pub text: String, pub content_sha256: String,
    pub delivered: bool, pub message_id: Option<String>, pub claim_id: Option<String>,
    pub dispatch_outcome: Option<DispatchOutcome>, pub insertion_sequence: Option<u64>,
    pub claimed_turn: Option<u64>,
    pub admitted: Option<InputFrame>, pub accepted_sequence: Option<u64>,
    pub ended_sequence: Option<u64>, pub close_item: Option<InputCloseItem>,
    /// Each stage is independent. A newer Inspect cannot erase an older stage.
    pub uncertainty: BTreeMap<String, String>,
    pub progress: Option<InputProgressView>,
}

pub(super) fn text_digest(text: &str) -> String {
    let mut digest = Sha256::new();
    digest.update(b"friday-goal-input-text-v1\0"); digest.update(text.as_bytes());
    format!("{:x}", digest.finalize())
}

impl InputRecord {
    pub(super) fn public_view(&self, sender_closed: bool, include_text: bool) -> DshGoalInputTicket {
        let state = if !self.uncertainty.is_empty() || self.progress.as_ref().is_some_and(|progress| progress.unconfirmed_reason.is_some()) { InputTicketState::Unconfirmed }
            else if self.ended_sequence.is_some() { InputTicketState::TurnEnded }
            else if self.close_item.as_ref().is_some_and(|item| matches!(item.outcome, PendingCloseOutcome::NeverCalled | PendingCloseOutcome::Removed)) { InputTicketState::RetainedAsDraft }
            else if self.admitted.is_some() { InputTicketState::Used }
            else if sender_closed || self.close_item.as_ref().is_some_and(|item| item.outcome == PendingCloseOutcome::NotPendingUnknown) { InputTicketState::Unconfirmed }
            else if self.insertion_sequence.is_some() { InputTicketState::Queued }
            else if self.delivered { InputTicketState::Delivered } else { InputTicketState::Saved };
        DshGoalInputTicket { ticket_id: self.ticket_id.clone(), runtime_id: self.owner.runtime_id.clone(),
            runtime_generation: self.owner.runtime_generation.clone(), session_id: self.owner.session_id.clone(),
            sdk_session_id: self.owner.sdk_session_id.clone(), project_id: self.owner.project_id.clone(),
            run_id: self.address.run_id.clone(), lane_id: self.address.lane_id.clone(), requested_mode: self.mode,
            origin: self.origin.clone(), content_sha256: self.content_sha256.clone(), state,
            message_id: self.message_id.clone(), actual_frame: self.admitted.clone(), delivered: self.delivered,
            inserted: self.insertion_sequence.is_some(), accepted: self.accepted_sequence.is_some(),
            turn_ended: self.ended_sequence.is_some(), sender_closed, uncertainty: self.uncertainty.clone(), progress: self.progress.clone(),
            text: include_text.then(|| self.text.clone()) }
    }
    pub(super) fn prepared(lane: &InputLane, ticket_id: String, lease: String, mode: InputMode, origin: InputOrigin, text: String) -> Result<Self, String> {
        identifier(&ticket_id)?; identifier(&lease)?; bounded(&text, MAX_TEXT_BYTES, true)?;
        if text.len() > MAX_TEXT_BYTES || !lane.accepts_claims() { return Err("Input exceeds its UTF-8 byte bound or lane is closed".into()); }
        if let InputOrigin::Voice { utterance_id } = &origin { identifier(utterance_id)?; }
        Ok(Self { owner: lane.owner.clone(), address: lane.address.clone(), ticket_id, lease, mode, origin,
            content_sha256: text_digest(&text), text, delivered: false, message_id: None, claim_id: None,
            dispatch_outcome: None, insertion_sequence: None, claimed_turn: None, admitted: None, accepted_sequence: None,
            ended_sequence: None, close_item: None, uncertainty: BTreeMap::new(), progress: None })
    }
    /// Caller compares all immutable intent fields on a duplicate UUID. This
    /// comparison never returns permission to dispatch an existing ticket again.
    pub(super) fn same_intent(&self, other: &Self) -> bool {
        self.owner == other.owner && self.address == other.address && self.ticket_id == other.ticket_id
            && self.mode == other.mode && self.origin == other.origin && self.text == other.text
            && self.content_sha256 == other.content_sha256
    }
    pub(super) fn deliver_once(&mut self, lane: &InputLane) -> Result<(), String> {
        self.same_lane(lane)?;
        if !lane.accepts_claims() || self.delivered { return Err("Input delivery is closed or already consumed; inspect it".into()); }
        self.delivered = true; Ok(())
    }
    fn same_lane(&self, lane: &InputLane) -> Result<(), String> {
        if self.owner != lane.owner || self.address != lane.address { return Err("Input changed its captured lane or full native owner".into()); }
        Ok(())
    }
    /// The SQL wrapper MUST validate current Authority, goal guard/epoch/view,
    /// message-ID uniqueness and synchronous seal while holding HostState -> DB;
    /// reduce + record update must commit before publishing execute:true.
    pub(super) fn bind_claim(&mut self, lane: &InputLane, request: &InputBindClaim, new_claim_id: &str) -> Result<InputClaimReceipt, String> {
        self.same_lane(lane)?; identifier(&request.message_id)?; identifier(new_claim_id)?;
        if request.address != self.address || request.ticket_id != self.ticket_id || request.lease != self.lease
            || request.content_sha256 != self.content_sha256 { return Err("Input binding changed its exact ticket, lease or bytes".into()); }
        if let Some(claim) = &self.claim_id {
            if self.message_id.as_deref() != Some(request.message_id.as_str()) { return Err("A claimed input cannot be rebound to another generated ID".into()); }
            return Ok(self.claim_receipt(claim, false));
        }
        if !self.delivered || !lane.accepts_claims() || self.close_item.is_some() || !self.uncertainty.is_empty() { return Err("Input cannot acquire a dispatch claim".into()); }
        self.message_id = Some(request.message_id.clone()); self.claim_id = Some(new_claim_id.into());
        Ok(self.claim_receipt(new_claim_id, true))
    }
    fn claim_receipt(&self, claim: &str, execute: bool) -> InputClaimReceipt {
        InputClaimReceipt { address: self.address.clone(), ticket_id: self.ticket_id.clone(),
            message_id: self.message_id.clone().unwrap_or_default(), content_sha256: self.content_sha256.clone(), claim_id: claim.into(), execute }
    }
    pub(super) fn uncertain(&mut self, stage: &str, reason: &str) -> Result<(), String> {
        identifier(stage)?; bounded(reason, 4096, true)?;
        self.uncertainty.entry(stage.into()).or_insert_with(|| reason.into()); Ok(())
    }
    pub(super) fn record_dispatch(&mut self, result: &InputDispatchResult) -> Result<(), String> {
        if result.address != self.address || result.ticket_id != self.ticket_id
            || self.message_id.as_deref() != Some(result.message_id.as_str()) || self.claim_id.as_deref() != Some(result.claim_id.as_str()) { return Err("Input dispatch result changed its immutable identity".into()); }
        if self.dispatch_outcome.is_some_and(|saved| saved != result.outcome) { return Err("Input dispatch evidence conflicts with an earlier result".into()); }
        if result.outcome == DispatchOutcome::NotCalledAfterSeal && (self.insertion_sequence.is_some() || self.admitted.is_some()) { return Err("A witnessed input cannot be reported never called".into()); }
        self.dispatch_outcome = Some(result.outcome);
        if result.outcome == DispatchOutcome::Threw && self.insertion_sequence.is_none() { self.uncertain("dispatch", "Enqueue threw and may already have committed")?; }
        Ok(())
    }
    /// Observe only the exact source-validated role=user/source={kind:user}/one
    /// text block from the real stdout path, never a caller-supplied hash alone.
    /// The same generated ID may not be inserted a second time after claim.
    pub(super) fn observed_insert(&mut self, message: &str, text: &str, sequence: u64) -> Result<(), String> {
        if sequence == 0 || self.claim_id.is_none() || self.message_id.as_deref() != Some(message)
            || self.content_sha256 != text_digest(text) { return Err("Input insertion lacks its exact bound ID/content/dispatch".into()); }
        if self.insertion_sequence.is_some_and(|saved| saved != sequence) { return Err("A ticket message was inserted more than once; stop and inspect".into()); }
        if self.dispatch_outcome == Some(DispatchOutcome::NotCalledAfterSeal) { return Err("Input insertion conflicts with no-call evidence".into()); }
        self.insertion_sequence = Some(sequence);
        self.uncertainty.remove("dispatch"); // resolves ONLY this exact enqueue ambiguity
        Ok(())
    }
    pub(super) fn observed_claim(&mut self, event: &InputClaimed) -> Result<(), String> {
        if event.address != self.address || event.ticket_id != self.ticket_id
            || self.claim_id.as_deref() != Some(event.claim_id.as_str())
            || self.message_id.as_deref() != Some(event.message_id.as_str())
            || self.content_sha256 != event.content_sha256 || self.insertion_sequence.is_none()
            || event.turn == 0 || event.turn > SAFE
            || self.claimed_turn.is_some_and(|saved| saved != event.turn) {
            return Err("Actual claimed input changed its exact bound dispatch/turn".into());
        }
        // Identical evidence forwarding is idempotent. The plugin separately
        // rejects a second physical claim event, even for the same turn.
        self.claimed_turn = Some(event.turn);
        Ok(())
    }
    /// Invoke on a copied batch inside the SAME transaction as GoalAdmission.
    /// SourceState must independently prove the exact current proposed frame.
    pub(super) fn admit(&mut self, lane: &InputLane, reference: &BoundInputRef, frame: &InputFrame) -> Result<(), String> {
        self.same_lane(lane)?; frame.validate()?;
        if !lane.accepts_claims() || self.close_item.is_some() || !self.uncertainty.is_empty()
            || reference.ticket_id != self.ticket_id || self.message_id.as_deref() != Some(reference.message_id.as_str())
            || reference.content_sha256 != self.content_sha256 || self.insertion_sequence.is_none()
            || self.claimed_turn != Some(frame.turn) { return Err("Human input lacks exact live bound insertion and claimed-turn authority".into()); }
        if self.admitted.as_ref().is_some_and(|saved| saved != frame) { return Err("An input ticket cannot authorize another turn or step".into()); }
        self.admitted = Some(frame.clone()); Ok(())
    }
    pub(super) fn observed_accept(&mut self, message: &str, text: &str, frame: &InputFrame, sequence: u64) -> Result<(), String> {
        if self.message_id.as_deref() != Some(message) || self.content_sha256 != text_digest(text)
            || self.admitted.as_ref() != Some(frame) || self.insertion_sequence.is_none_or(|inserted| sequence <= inserted)
            || self.accepted_sequence.is_some_and(|saved| saved != sequence) { return Err("Accepted input lacks its exact admitted source frame".into()); }
        self.accepted_sequence = Some(sequence); Ok(())
    }
    pub(super) fn observed_end(&mut self, turn: u64, sequence: u64) -> Result<(), String> {
        if self.admitted.as_ref().is_none_or(|frame| frame.turn != turn)
            || self.accepted_sequence.is_none_or(|accepted| sequence <= accepted)
            || self.ended_sequence.is_some_and(|saved| saved != sequence) { return Err("Input completion lacks its exact accepted turn end".into()); }
        self.ended_sequence = Some(sequence); Ok(())
    }
}

/// Native-only validation of a complete close acknowledgement. This does not
/// itself release a goal, clear its uncertainty, prove cancellation, or prove
/// the root idle. Keep all existing goal settlement/source/native-work gates.
pub(super) fn acknowledge_closed(lane: &mut InputLane, tickets: &mut [InputRecord], ack: &InputClosed) -> Result<(), String> {
    if ack.address != lane.address || lane.close_id.as_deref() != Some(ack.close_id.as_str())
        || ack.lease != lane.lease || ack.tickets.len() > MAX_LANE_TOMBSTONES { return Err("Input close acknowledgement changed its exact captured cut".into()); }
    let manifest = lane.close_manifest.as_ref().ok_or("Input close has no frozen native manifest")?;
    if ack.manifest_sha256 != manifest.manifest_sha256 || ack.tickets.len() != manifest.tickets.len()
        || tickets.len() != manifest.tickets.len() { return Err("Input close does not cover its complete frozen native manifest".into()); }
    let mut by_id = BTreeMap::new();
    for item in &ack.tickets {
        if by_id.insert(item.ticket_id.as_str(), item).is_some() { return Err("Duplicate input close ticket".into()); }
    }
    let frozen: BTreeMap<_, _> = manifest.tickets.iter().map(|item| (item.ticket_id.as_str(), item)).collect();
    let mut record_ids = std::collections::BTreeSet::new();
    let mut candidate = tickets.to_vec();
    for ticket in &mut candidate {
        if !record_ids.insert(ticket.ticket_id.clone()) { return Err("Input close loaded a duplicate native record".into()); }
        ticket.same_lane(lane)?;
        let saved = frozen.get(ticket.ticket_id.as_str()).ok_or("Input close contains a ticket outside its frozen manifest")?;
        if saved.delivered != ticket.delivered || saved.message_id != ticket.message_id || saved.claim_id != ticket.claim_id
            || saved.content_sha256 != ticket.content_sha256 { return Err("Input native identity changed after the frozen seal".into()); }
        let item = by_id.get(ticket.ticket_id.as_str()).ok_or("Input close cut omitted a native manifest ticket")?;
        if item.message_id != ticket.message_id { return Err("Input close cut changed a generated message ID".into()); }
        if item.outcome == PendingCloseOutcome::NeverCalled && (ticket.insertion_sequence.is_some() || ticket.admitted.is_some()
            || matches!(ticket.dispatch_outcome, Some(DispatchOutcome::Returned | DispatchOutcome::Threw))) { return Err("Witnessed or called input cannot be closed as never called".into()); }
        if item.outcome == PendingCloseOutcome::Removed && ticket.message_id.is_none() { return Err("An unbound input cannot be reported removed".into()); }
        if ticket.close_item.as_ref().is_some_and(|saved| saved != *item) { return Err("Input close outcome is immutable".into()); }
        ticket.close_item = Some((*item).clone());
        // NotPendingUnknown remains unknown. Closing the sender is independent
        // from claiming successful cancellation or erasing operation uncertainty.
    }
    if record_ids.len() != frozen.len() || frozen.keys().any(|id| !record_ids.contains(*id)) { return Err("Input close did not cover the exact frozen ticket set".into()); }
    tickets.clone_from_slice(&candidate);
    lane.close_acknowledged = true;
    Ok(())
}

pub(super) fn sender_barrier_closed(lane: &InputLane, tickets: &[InputRecord]) -> bool {
    if lane.runtime_join_proof.is_some() { return true; }
    let Some(manifest) = &lane.close_manifest else { return false; };
    let ids: std::collections::BTreeSet<_> = tickets.iter().map(|ticket| ticket.ticket_id.as_str()).collect();
    lane.close_id.is_some() && lane.close_acknowledged && manifest.tickets.len() == tickets.len()
        && ids.len() == tickets.len() && manifest.tickets.iter().all(|item| ids.contains(item.ticket_id.as_str()))
        && tickets.iter().all(|ticket| ticket.same_lane(lane).is_ok()
            && ticket.close_item.as_ref().is_some_and(|item| item.ticket_id == ticket.ticket_id && item.message_id == ticket.message_id))
}

#[cfg(test)]
#[path = "dsh_goal_input_tests.rs"]
mod tests;

// Native SQL/authority/source integration proposal, 3 December 2026.
// This code is SOURCE ONLY: it has not been compiled, run or installed.
use super::{decode, encode, run, source, table_exists, Authority, DshHostActions, SourceState};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use std::collections::BTreeSet;
use std::time::Duration;
#[path="dsh_goal_input_stop.rs"]
mod stop;
pub use stop::{DshGoalInputStop,DshGoalInputStopReceipt};
pub(crate) use stop::InputStopAttempt;

const MAX_RESPONSE_BYTES: usize = 65_536;
const MAX_CAUSAL_FACTS: usize = 256;

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct InputCloseRequest { pub sdk_session_id: String, pub run_id: String }
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InputCloseResponse {
    pub sdk_session_id: String, pub run_id: String, pub sealed: bool,
    pub manifests: Vec<InputCloseManifest>,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InputNext { pub delivery: Option<InputDelivery>, pub close: Option<InputCloseManifest> }

pub(super) fn init_schema(conn: &Connection) -> Result<(), String> {
    conn.execute_batch("CREATE TABLE IF NOT EXISTS dsh_goal_input_lanes(
        lane_id TEXT PRIMARY KEY,run_id TEXT NOT NULL UNIQUE,session_id TEXT NOT NULL,
        sdk_session_id TEXT NOT NULL,runtime_id TEXT NOT NULL,runtime_generation TEXT NOT NULL,
        record TEXT NOT NULL CHECK(json_valid(record)));
        CREATE INDEX IF NOT EXISTS dsh_goal_input_lanes_runtime ON dsh_goal_input_lanes(runtime_id,runtime_generation);
        CREATE TABLE IF NOT EXISTS dsh_goal_inputs(
        created_sequence INTEGER PRIMARY KEY AUTOINCREMENT,ticket_id TEXT NOT NULL UNIQUE,
        lane_id TEXT NOT NULL,session_id TEXT NOT NULL,sdk_session_id TEXT NOT NULL,
        runtime_id TEXT NOT NULL,runtime_generation TEXT NOT NULL,run_id TEXT NOT NULL,
        delivered INTEGER NOT NULL,message_id TEXT,record TEXT NOT NULL CHECK(json_valid(record)),
        FOREIGN KEY(lane_id) REFERENCES dsh_goal_input_lanes(lane_id));
        CREATE UNIQUE INDEX IF NOT EXISTS dsh_goal_input_message_once ON dsh_goal_inputs(runtime_id,runtime_generation,message_id) WHERE message_id IS NOT NULL;
        CREATE INDEX IF NOT EXISTS dsh_goal_input_history ON dsh_goal_inputs(session_id,sdk_session_id,created_sequence DESC);")
        .map_err(|error| error.to_string())?;
    stop::init_schema(conn)?;
    // A process restart seals, but does not manufacture the old child/host join.
    let lanes = load_lanes(conn, None, None, None)?;
    for mut lane in lanes {
        seal_durable(conn, &mut lane, "Native input connection restarted")?;
    }
    Ok(())
}
fn lane_by_run(conn: &Connection, run_id: &str) -> Result<Option<InputLane>, String> {
    conn.query_row("SELECT record FROM dsh_goal_input_lanes WHERE run_id=?1", params![run_id], |row| row.get::<_, String>(0))
        .optional().map_err(|error| error.to_string())?.as_deref().map(decode).transpose()
}
fn load_lanes(conn: &Connection, runtime: Option<&str>, generation: Option<&str>, sdk: Option<&str>) -> Result<Vec<InputLane>, String> {
    let mut statement = conn.prepare("SELECT record FROM dsh_goal_input_lanes WHERE (?1 IS NULL OR runtime_id=?1) AND (?2 IS NULL OR runtime_generation=?2) AND (?3 IS NULL OR sdk_session_id=?3) ORDER BY rowid").map_err(|error| error.to_string())?;
    let rows = statement.query_map(params![runtime,generation,sdk], |row| row.get::<_,String>(0)).map_err(|error|error.to_string())?
        .collect::<rusqlite::Result<Vec<_>>>().map_err(|error|error.to_string())?;
    rows.iter().map(|raw| decode(raw)).collect()
}
fn save_lane(conn: &Connection, lane: &InputLane) -> Result<(), String> {
    conn.execute("INSERT INTO dsh_goal_input_lanes(lane_id,run_id,session_id,sdk_session_id,runtime_id,runtime_generation,record) VALUES(?1,?2,?3,?4,?5,?6,?7) ON CONFLICT(lane_id) DO UPDATE SET record=excluded.record",
        params![lane.address.lane_id,lane.address.run_id,lane.owner.session_id,lane.owner.sdk_session_id,lane.owner.runtime_id,lane.owner.runtime_generation,encode(lane)?]).map_err(|error|error.to_string())?;
    Ok(())
}
fn records(conn: &Connection, lane_id: &str) -> Result<Vec<InputRecord>, String> {
    let mut statement = conn.prepare("SELECT record FROM dsh_goal_inputs WHERE lane_id=?1 ORDER BY created_sequence").map_err(|error|error.to_string())?;
    let rows = statement.query_map(params![lane_id], |row|row.get::<_,String>(0)).map_err(|error|error.to_string())?
        .collect::<rusqlite::Result<Vec<_>>>().map_err(|error|error.to_string())?;
    if rows.len() > MAX_LANE_TOMBSTONES { return Err("Saved input lane exceeded its retained bound".into()); }
    rows.iter().map(|raw|decode(raw)).collect()
}
fn record(conn: &Connection, ticket: &str) -> Result<Option<InputRecord>, String> {
    conn.query_row("SELECT record FROM dsh_goal_inputs WHERE ticket_id=?1",params![ticket],|row|row.get::<_,String>(0))
        .optional().map_err(|error|error.to_string())?.as_deref().map(decode).transpose()
}
fn record_by_message(conn: &Connection, runtime: &str, generation: &str, message: &str) -> Result<Option<InputRecord>, String> {
    conn.query_row("SELECT record FROM dsh_goal_inputs WHERE runtime_id=?1 AND runtime_generation=?2 AND message_id=?3",params![runtime,generation,message],|row|row.get::<_,String>(0))
        .optional().map_err(|error|error.to_string())?.as_deref().map(decode).transpose()
}
fn save_record(conn: &Connection, value: &InputRecord) -> Result<(), String> {
    conn.execute("INSERT INTO dsh_goal_inputs(ticket_id,lane_id,session_id,sdk_session_id,runtime_id,runtime_generation,run_id,delivered,message_id,record) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10) ON CONFLICT(ticket_id) DO UPDATE SET delivered=excluded.delivered,message_id=excluded.message_id,record=excluded.record",
        params![value.ticket_id,value.address.lane_id,value.owner.session_id,value.owner.sdk_session_id,value.owner.runtime_id,value.owner.runtime_generation,value.address.run_id,value.delivered,value.message_id,encode(value)?]).map_err(|error|error.to_string())?;
    Ok(())
}
fn seal_key(address: &InputAddress) -> (String,String,String) { (address.runtime_id.clone(),address.runtime_generation.clone(),address.run_id.clone()) }
pub(super) fn seal_run_memory(state: &mut super::super::HostState, runtime: &str, generation: &str, run_id: &str) -> String {
    state.goal_input_sealed.entry((runtime.into(),generation.into(),run_id.into()))
        .or_insert_with(|| uuid::Uuid::now_v7().to_string()).clone()
}
pub(in crate::dsh_host_actions) fn seal_runtime_memory(state: &mut super::super::HostState, runtime: &str, generation: Option<&str>) {
    // This registry is never pruned on an HTTP cleanup claim or wall-clock TTL.
    state.goal_input_runtime_sealed.insert((runtime.into(),generation.map(str::to_owned)));
}
fn memory_sealed(state: &super::super::HostState, address: &InputAddress) -> bool {
    state.goal_input_sealed.contains_key(&seal_key(address))
        || state.goal_input_runtime_sealed.contains(&(address.runtime_id.clone(),None))
        || state.goal_input_runtime_sealed.contains(&(address.runtime_id.clone(),Some(address.runtime_generation.clone())))
}
fn seal_durable(conn: &Connection, lane: &mut InputLane, reason: &str) -> Result<(),String> {
    let close = lane.close_id.clone().unwrap_or_else(||uuid::Uuid::now_v7().to_string());
    seal_durable_at(conn,lane,&close,reason)
}
fn seal_durable_at(conn: &Connection, lane: &mut InputLane, close: &str, reason: &str) -> Result<(),String> {
    let mut saved = records(conn,&lane.address.lane_id)?;
    freeze_close_manifest(lane,&saved,close)?;
    for ticket in &mut saved {
        if ticket.admitted.is_none() && ticket.close_item.is_none() { ticket.uncertain("closure",reason)?; }
        save_record(conn,ticket)?;
    }
    save_lane(conn,lane)
}
/// Called inside the same transaction as every persisted run de-escalation.
/// Do not use this SQL seal instead of the same-process HostState fences.
pub(super) fn seal_if_run_closed(conn: &Connection, owned: &super::Run) -> Result<(),String> {
    if !table_exists(conn,"dsh_goal_input_lanes")? { return Ok(()); }
    if owned.public.revoked_at.is_none() && matches!(owned.public.state.as_str(),"active"|"preparing") { return Ok(()); }
    if let Some(mut lane)=lane_by_run(conn,&owned.public.id)? { seal_durable(conn,&mut lane,"Input sender closed before this instruction was admitted")?; }
    Ok(())
}
/// Native stdout never acquires HostState after DB. On conflicting evidence,
/// quarantine under this DB lock; future claims also recheck the durable seal.
pub(super) fn quarantine_generation(conn: &Connection, runtime: &str, generation: &str, reason: &str) -> Result<(),String> {
    if !table_exists(conn,"dsh_goal_input_lanes")? { return Ok(()); }
    let tx=conn.unchecked_transaction().map_err(|error|error.to_string())?;
    for mut lane in load_lanes(&tx,Some(runtime),Some(generation),None)? {
        seal_durable(&tx,&mut lane,reason)?;
        for mut ticket in records(&tx,&lane.address.lane_id)? {
            ticket.uncertain("source",reason)?;
            if let Some(progress)=&mut ticket.progress { progress.unconfirmed_reason.get_or_insert_with(||reason.into()); }
            save_record(&tx,&ticket)?;
        }
    }
    tx.commit().map_err(|error|error.to_string())
}
fn require_live(conn: &Connection, state: &super::super::HostState, a: &Authority, lane: &InputLane) -> Result<(),String> {
    super::guard_runtime(state,a)?;
    crate::dsh_native_epoch::require_current(conn,&a.runtime.id,&a.runtime.generation)?;
    let owned=run(conn,&lane.address.run_id)?;
    let view=super::current_view(conn,a)?.ok_or("The occupied goal has no committed live view")?;
    if a.member.is_some() || !lane.owner.matches(a) || !owned.owner.matches(a) || !owned.occupied
        || owned.public.state!="active" || owned.public.revoked_at.is_some() || memory_sealed(state,&lane.address)
        || !lane.accepts_claims() || view.phase!="active" || view.activation!="armed"
        || owned.public.goal_id.as_deref()!=Some(view.id.as_str()) || owned.public.goal_revision!=Some(view.revision) {
        return Err("The exact occupied goal input lane is absent, closing or revoked".into());
    }
    Ok(())
}
fn submitted_owner_matches(saved:&InputRecord,input:&DshGoalInputSubmit,origin:&InputOrigin)->bool {
    saved.ticket_id==input.request_id && saved.owner.runtime_id==input.runtime_id
        && saved.owner.runtime_generation==input.runtime_generation && saved.owner.session_id==input.session_id
        && saved.owner.sdk_session_id==input.sdk_session_id && saved.owner.project_id==input.project_id
        && saved.address.run_id==input.run_id && saved.mode==input.mode && &saved.origin==origin
        && saved.text==input.text && saved.content_sha256==text_digest(&input.text)
}
fn hydrate_actions(conn:&Connection,ticket:&mut InputRecord)->Result<(),String> {
    let Some(progress)=&mut ticket.progress else {return Ok(());};
    // DshHostAction.run_id is an AgentCore execution run, NOT the goal run.
    // Only dsh_goal_calls associates this exact immutable source call to a goal.
    let mut action_ids=BTreeSet::new();
    for call in &progress.calls {
        if call.sdk_session_id!=ticket.owner.sdk_session_id || call.turn!=progress.turn
            || call.step<progress.first_step || progress.through_step.is_none_or(|through|call.step>through) {
            return Err("Saved input call changed its exact root/frame association".into());
        }
        let mapped:Option<String>=conn.query_row("SELECT run_id FROM dsh_goal_calls WHERE runtime_id=?1 AND runtime_generation=?2 AND sdk_session_id=?3 AND call_id=?4",
            params![ticket.owner.runtime_id,ticket.owner.runtime_generation,call.sdk_session_id,call.call_id],|row|row.get(0))
            .optional().map_err(|error|error.to_string())?;
        if mapped.as_deref()!=Some(ticket.address.run_id.as_str()) {continue;}
        let mut statement=conn.prepare("SELECT record FROM dsh_host_actions WHERE runtime_id=?1 AND session_id=?2 AND sdk_session_id=?3 AND call_id=?4").map_err(|error|error.to_string())?;
        let raws=statement.query_map(params![ticket.owner.runtime_id,ticket.owner.session_id,call.sdk_session_id,call.call_id],|row|row.get::<_,String>(0)).map_err(|error|error.to_string())?
            .collect::<rusqlite::Result<Vec<_>>>().map_err(|error|error.to_string())?;
        for raw in raws {
            let action:super::super::StoredAction=decode(&raw)?;
            if action.runtime_generation==ticket.owner.runtime_generation && action.action.runtime_id==ticket.owner.runtime_id
                && action.action.session_id==ticket.owner.session_id && action.action.sdk_session_id==call.sdk_session_id
                && action.action.call_id==call.call_id && action.action.member_binding_id.is_none()
                && action.action.project_id==ticket.owner.project_id && action.action.provider_profile_id==ticket.owner.provider_id
                && action.action.provider_fingerprint==ticket.owner.provider_fingerprint && action.action.root==ticket.owner.root
                && action.expected_project_root==ticket.owner.expected_project_root {
                action_ids.insert(action.action.id);
            }
        }
    }
    if action_ids.len()>MAX_CAUSAL_FACTS { progress.unconfirmed_reason.get_or_insert_with(||"Exact native action association exceeded its bound".into()); }
    progress.action_ids=action_ids.into_iter().take(MAX_CAUSAL_FACTS).collect();
    Ok(())
}
fn public_ticket(conn:&Connection,state:&super::super::HostState,mut ticket:InputRecord,include_text:bool)->Result<DshGoalInputTicket,String> {
    let lane=lane_by_run(conn,&ticket.address.run_id)?.ok_or("Saved input lane is unavailable")?;
    ticket.same_lane(&lane)?;
    let sender_closed=sender_barrier_closed(&lane,&records(conn,&lane.address.lane_id)?);
    // R may survive a failed SQL seal. Report uncertainty while C/A or J is
    // still missing; never present a saved/queued draft as safely withdrawn.
    if (lane.close_id.is_some() || memory_sealed(state,&lane.address)) && !sender_closed
        && ticket.admitted.is_none() && ticket.close_item.is_none() {
        ticket.uncertain("closure","Input sender is sealed but its complete close/join is not confirmed")?;
    }
    hydrate_actions(conn,&mut ticket)?;
    Ok(ticket.public_view(sender_closed,include_text))
}
impl DshHostActions {
    /// Native private desktop/voice entry point. This does NOT reserve another
    /// turn, retry an ordinary prompt, or grant a caller-supplied message role.
    pub fn goal_input_submit(&self,input:DshGoalInputSubmit,voice:bool)->Result<DshGoalInputTicket,String> {
        uuid::Uuid::parse_str(&input.request_id).map_err(|_|"Mint one request UUID before submitting occupied input")?;
        for value in [&input.runtime_id,&input.runtime_generation,&input.session_id,&input.sdk_session_id,&input.run_id] {identifier(value)?;}
        let origin=if voice {InputOrigin::Voice{utterance_id:input.request_id.clone()}}else{InputOrigin::Desktop};
        let state=self.state.lock().map_err(|error|error.to_string())?;
        let db=self.agent.db.lock().map_err(|error|error.to_string())?;
        let session=super::super::require_session(&db,&input.session_id,input.project_id.as_deref())?;
        if session.sdk_session_id!=input.sdk_session_id {return Err("Captured input destination changed its saved SDK session".into());}
        if let Some(saved)=record(&db.conn,&input.request_id)? {
            if !submitted_owner_matches(&saved,&input,&origin) {return Err("The request UUID already identifies another input intent".into());}
            return public_ticket(&db.conn,&state,saved,false);
        }
        let active=state.active.as_ref().filter(|runtime|runtime.id==input.runtime_id && runtime.generation==input.runtime_generation).ok_or("The captured input runtime generation is unavailable")?;
        let a=super::super::resolve_authority(&db,active,&input.sdk_session_id)?;
        let owned=run(&db.conn,&input.run_id)?;
        if !owned.owner.matches(&a) || owned.owner.session_id!=input.session_id {return Err("Captured input run belongs to another exact owner".into());}
        let tx=db.conn.unchecked_transaction().map_err(|error|error.to_string())?;
        let lane=match lane_by_run(&tx,&input.run_id)? {
            Some(lane)=>lane,
            None=>InputLane::open(owned.owner.clone(),InputAddress{runtime_id:input.runtime_id.clone(),runtime_generation:input.runtime_generation.clone(),sdk_session_id:input.sdk_session_id.clone(),run_id:input.run_id.clone(),lane_id:uuid::Uuid::now_v7().to_string()},uuid::Uuid::now_v7().to_string())?,
        };
        require_live(&tx,&state,&a,&lane)?;
        let retained=records(&tx,&lane.address.lane_id)?;
        let pending=retained.iter().filter(|ticket|ticket.admitted.is_none() && ticket.close_item.is_none()).count();
        let generation_count:i64=tx.query_row("SELECT COUNT(*) FROM dsh_goal_inputs WHERE runtime_id=?1 AND runtime_generation=?2",params![input.runtime_id,input.runtime_generation],|row|row.get(0)).map_err(|error|error.to_string())?;
        if pending>=MAX_PENDING_INPUTS || retained.len()>=MAX_LANE_TOMBSTONES || generation_count>=MAX_RUNTIME_TOMBSTONES as i64 {return Err("The retained occupied-input bound is full; inspect or settle this generation".into());}
        let saved=InputRecord::prepared(&lane,input.request_id,uuid::Uuid::now_v7().to_string(),input.mode,origin,input.text)?;
        save_lane(&tx,&lane)?;save_record(&tx,&saved)?;
        tx.commit().map_err(|error|error.to_string())?;
        let public=public_ticket(&db.conn,&state,saved,false)?;
        drop(db);drop(state);self.changed.notify_waiters();Ok(public)
    }
    pub fn goal_input_get(&self,input:DshGoalInputGet)->Result<DshGoalInputTicket,String> {
        let state=self.state.lock().map_err(|error|error.to_string())?;
        let db=self.agent.db.lock().map_err(|error|error.to_string())?;
        let session=super::super::require_session(&db,&input.session_id,input.project_id.as_deref())?;
        let saved=record(&db.conn,&input.ticket_id)?.ok_or("Input ticket was not found")?;
        if session.sdk_session_id!=input.sdk_session_id || saved.owner.session_id!=input.session_id || saved.owner.sdk_session_id!=input.sdk_session_id
            || saved.owner.project_id!=input.project_id || saved.owner.runtime_id!=input.runtime_id || saved.owner.runtime_generation!=input.runtime_generation || saved.address.run_id!=input.run_id {return Err("Input lookup changed its captured original owner".into());}
        public_ticket(&db.conn,&state,saved,input.include_text)
    }
    pub fn goal_input_list(&self,input:DshGoalInputList)->Result<DshGoalInputPage,String> {
        if !(1..=50).contains(&input.limit) || input.before_sequence.is_some_and(|sequence|sequence==0 || sequence>SAFE) {return Err("Input history requires a bounded native cursor and limit".into());}
        let state=self.state.lock().map_err(|error|error.to_string())?;
        let db=self.agent.db.lock().map_err(|error|error.to_string())?;
        let session=super::super::require_session(&db,&input.session_id,input.project_id.as_deref())?;
        if session.sdk_session_id!=input.sdk_session_id {return Err("Input history belongs to another saved SDK session".into());}
        let mut statement=db.conn.prepare("SELECT created_sequence,record FROM dsh_goal_inputs WHERE session_id=?1 AND sdk_session_id=?2 AND (?3 IS NULL OR run_id=?3) AND (?4 IS NULL OR created_sequence<?4) ORDER BY created_sequence DESC LIMIT ?5").map_err(|error|error.to_string())?;
        let rows=statement.query_map(params![input.session_id,input.sdk_session_id,input.run_id,input.before_sequence,input.limit as u32+1],|row|Ok((row.get::<_,u64>(0)?,row.get::<_,String>(1)?))).map_err(|error|error.to_string())?
            .collect::<rusqlite::Result<Vec<_>>>().map_err(|error|error.to_string())?;
        let more=rows.len()>input.limit as usize;
        let mut tickets=Vec::new();let mut before=None;
        for (sequence,raw) in rows.into_iter().take(input.limit as usize) {
            let saved:InputRecord=decode(&raw)?;
            if saved.owner.project_id!=input.project_id {return Err("Saved input history changed project ownership".into());}
            before=Some(sequence);tickets.push(public_ticket(&db.conn,&state,saved,input.include_text)?);
        }
        Ok(DshGoalInputPage{tickets,next_before_sequence:if more{before}else{None}})
    }
    pub async fn goal_input_next(&self,runtime:&str,wait_ms:u64)->Result<InputNext,String> {
        let until=tokio::time::Instant::now()+Duration::from_millis(wait_ms.min(20_000));
        loop {
            let notified=self.changed.notified();
            if let Some(next)=self.goal_input_deliver(runtime)? {return Ok(next);}
            if tokio::time::timeout_at(until,notified).await.is_err() {return Ok(InputNext{delivery:None,close:None});}
        }
    }
    fn goal_input_deliver(&self,runtime:&str)->Result<Option<InputNext>,String> {
        let state=self.state.lock().map_err(|error|error.to_string())?;
        let db=self.agent.db.lock().map_err(|error|error.to_string())?;
        let Some(active)=state.active.as_ref().filter(|active|active.id==runtime) else{return Ok(None);};
        for mut lane in load_lanes(&db.conn,Some(runtime),Some(&active.generation),None)? {
            let live=super::super::resolve_authority(&db,active,&lane.owner.sdk_session_id)
                .and_then(|a|require_live(&db.conn,&state,&a,&lane));
            if live.is_err() {
                // A stale session/provider is a closure to finish, not a poll
                // error that strands the rest of this generation's manifests.
                let tx=db.conn.unchecked_transaction().map_err(|error|error.to_string())?;
                seal_durable(&tx,&mut lane,"Input runtime/run lost live authority")?;
                tx.commit().map_err(|error|error.to_string())?;
                if !lane.close_acknowledged && lane.runtime_join_proof.is_none() {return Ok(Some(InputNext{delivery:None,close:lane.close_manifest.clone()}));}
                continue;
            }
            if let Some(mut saved)=records(&db.conn,&lane.address.lane_id)?.into_iter().find(|ticket|!ticket.delivered) {
                let tx=db.conn.unchecked_transaction().map_err(|error|error.to_string())?;
                saved.deliver_once(&lane)?;save_record(&tx,&saved)?;tx.commit().map_err(|error|error.to_string())?;
                return Ok(Some(InputNext{delivery:Some(InputDelivery{address:saved.address,ticket_id:saved.ticket_id,lease:saved.lease,lane_lease:lane.lease,mode:saved.mode,text:saved.text,content_sha256:saved.content_sha256}),close:None}));
            }
        }
        Ok(None)
    }
    pub fn goal_input_bind_claim(&self,runtime:&str,input:InputBindClaim)->Result<InputClaimReceipt,String> {
        let state=self.state.lock().map_err(|error|error.to_string())?;
        let db=self.agent.db.lock().map_err(|error|error.to_string())?;
        let active=state.active.as_ref().filter(|active|active.id==runtime && active.generation==input.address.runtime_generation).ok_or("Input claim runtime is unavailable")?;
        let a=super::super::resolve_authority(&db,active,&input.address.sdk_session_id)?;
        let lane=lane_by_run(&db.conn,&input.address.run_id)?.ok_or("Input lane is unavailable")?;
        let mut saved=record(&db.conn,&input.ticket_id)?.ok_or("Input ticket is unavailable")?;
        if input.address.runtime_id!=runtime || !saved.owner.matches(&a) || lane.address!=input.address {return Err("Input claim changed its complete exact owner".into());}
        if saved.claim_id.is_none() {require_live(&db.conn,&state,&a,&lane)?;}
        let tx=db.conn.unchecked_transaction().map_err(|error|error.to_string())?;
        let receipt=saved.bind_claim(&lane,&input,&uuid::Uuid::now_v7().to_string())?;
        save_record(&tx,&saved)?;tx.commit().map_err(|error|error.to_string())?;Ok(receipt)
    }
    pub fn goal_input_result(&self,runtime:&str,input:InputDispatchResult)->Result<Value,String> {
        let _state=self.state.lock().map_err(|error|error.to_string())?;
        let db=self.agent.db.lock().map_err(|error|error.to_string())?;
        let mut saved=record(&db.conn,&input.ticket_id)?.ok_or("Input result ticket is unavailable")?;
        if input.address.runtime_id!=runtime {return Err("Input result changed its runtime".into());}
        saved.record_dispatch(&input)?;save_record(&db.conn,&saved)?;Ok(json!({"recorded":true}))
    }
    pub async fn goal_input_claimed(&self,runtime:&str,input:InputClaimed)->Result<Value,String> {
        let until=tokio::time::Instant::now()+Duration::from_secs(2);
        loop {match self.goal_input_claimed_once(runtime,&input) {
            Ok(Some(value))=>return Ok(value),Ok(None) if tokio::time::Instant::now()<until=>tokio::time::sleep(Duration::from_millis(10)).await,
            Ok(None)=>return Err("Exact input insertion was not observed before claimed-turn forwarding".into()),Err(error)=>return Err(error),
        }}
    }
    fn goal_input_claimed_once(&self,runtime:&str,input:&InputClaimed)->Result<Option<Value>,String> {
        let state=self.state.lock().map_err(|error|error.to_string())?;
        let db=self.agent.db.lock().map_err(|error|error.to_string())?;
        let active=state.active.as_ref().filter(|active|active.id==runtime && active.generation==input.address.runtime_generation).ok_or("Input claimed runtime was revoked")?;
        let a=super::super::resolve_authority(&db,active,&input.address.sdk_session_id)?;
        let lane=lane_by_run(&db.conn,&input.address.run_id)?.ok_or("Claimed input lane is unavailable")?;
        require_live(&db.conn,&state,&a,&lane)?;
        if input.address.runtime_id!=runtime {return Err("Claimed input changed its runtime".into());}
        let mut saved=record(&db.conn,&input.ticket_id)?.ok_or("Claimed input ticket is unavailable")?;
        if saved.insertion_sequence.is_none() {return Ok(None);}
        saved.observed_claim(input)?;save_record(&db.conn,&saved)?;
        Ok(Some(json!({"recorded":true,"ticketId":input.ticket_id,"messageId":input.message_id,"turn":input.turn})))
    }
    pub fn goal_input_close_request(&self,runtime:&str,input:InputCloseRequest)->Result<InputCloseResponse,String> {
        let mut state=self.state.lock().map_err(|error|error.to_string())?;
        let db=self.agent.db.lock().map_err(|error|error.to_string())?;
        let active=state.active.as_ref().filter(|active|active.id==runtime).ok_or("Input closure runtime is unavailable")?;
        let a=super::super::resolve_authority(&db,active,&input.sdk_session_id)?;
        let owned=run(&db.conn,&input.run_id)?;
        if !owned.owner.matches(&a) || !owned.occupied || a.member.is_some() {return Err("Input close request changed its exact occupied root/run".into());}
        // R occurs before any fallible SQL operation. C/A still belong to the
        // exact plugin manifest barrier. Normal goal ownership remains held.
        let close_id=seal_run_memory(&mut state,runtime,&a.runtime.generation,&input.run_id);
        let tx=db.conn.unchecked_transaction().map_err(|error|error.to_string())?;
        let mut manifests=Vec::new();
        if let Some(mut lane)=lane_by_run(&tx,&input.run_id)? {
            let chosen=lane.close_id.clone().unwrap_or(close_id);
            seal_durable_at(&tx,&mut lane,&chosen,"Input sender closed before this instruction was admitted")?;
            manifests.push(lane.close_manifest.clone().ok_or("Sealed input lane lacks its frozen manifest")?);
        }
        tx.commit().map_err(|error|error.to_string())?;
        Ok(InputCloseResponse{sdk_session_id:input.sdk_session_id,run_id:input.run_id,sealed:true,manifests})
    }
    pub fn goal_input_closed(&self,runtime:&str,input:InputClosed)->Result<Value,String> {
        let mut state=self.state.lock().map_err(|error|error.to_string())?;
        let db=self.agent.db.lock().map_err(|error|error.to_string())?;
        if input.address.runtime_id!=runtime {return Err("Input close changed its runtime".into());}
        let mut lane=lane_by_run(&db.conn,&input.address.run_id)?.ok_or("Input close lane is unavailable")?;
        if input.address!=lane.address {return Err("Input close changed its exact address".into());}
        seal_run_memory(&mut state,runtime,&lane.owner.runtime_generation,&lane.address.run_id);
        let tx=db.conn.unchecked_transaction().map_err(|error|error.to_string())?;
        let mut saved=records(&tx,&lane.address.lane_id)?;
        acknowledge_closed(&mut lane,&mut saved,&input)?;
        for ticket in &mut saved {
            // Only exact positive no-call/removal evidence resolves a closure
            // uncertainty. Inspection, newer activity and unknown absence do not.
            if ticket.close_item.as_ref().is_some_and(|item|matches!(item.outcome,PendingCloseOutcome::NeverCalled|PendingCloseOutcome::Removed)) {ticket.uncertainty.remove("closure");}
            save_record(&tx,ticket)?;
        }
        save_lane(&tx,&lane)?;tx.commit().map_err(|error|error.to_string())?;
        Ok(json!({"closed":true,"runId":input.address.run_id,"laneId":input.address.lane_id}))
    }
}

/// A source=user payload is human authority only when the exact initial
/// native turn lease promoted it, or this exact occupied-input lane admitted it.
pub(super) fn human_source_authorized(conn:&Connection,owned:&super::Run,message_id:&str,turn:u64)->Result<bool,String> {
    if owned.initial_human_message_id.as_deref()==Some(message_id) && owned.initial_human_turn==Some(turn) {return Ok(true);}
    let Some(ticket)=record_by_message(conn,&owned.owner.runtime_id,&owned.owner.runtime_generation,message_id)? else{return Ok(false);};
    Ok(ticket.owner==owned.owner && ticket.address.run_id==owned.public.id
        && ticket.admitted.as_ref().is_some_and(|frame|frame.turn==turn) && ticket.accepted_sequence.is_some())
}
/// Capture exactly the SDK message ID already bound by the independent native
/// initial-turn lease, never every source=user message from a shared turn.
pub(super) fn promoted_initial_message(conn:&Connection,a:&Authority,turn:Option<u64>)->Result<Option<String>,String> {
    let Some(turn)=turn else{return Ok(None);};
    let mut statement=conn.prepare("SELECT lease_json FROM harness_turn_leases WHERE native_session_id=?1 AND ownership!='\"released\"'").map_err(|error|error.to_string())?;
    let rows=statement.query_map(params![a.session.id],|row|row.get::<_,String>(0)).map_err(|error|error.to_string())?
        .collect::<rusqlite::Result<Vec<_>>>().map_err(|error|error.to_string())?;
    if rows.len()!=1 {return Err("Initial goal promotion lacks one exact native turn lease".into());}
    let lease:crate::harness_schedule_types::HarnessSessionLease=decode(&rows[0])?;
    if lease.key.owner.runtime_id!=a.runtime.id || lease.key.owner.host_generation!=a.runtime.generation
        || lease.key.target.sdk_session_id!=a.session.sdk_session_id || lease.metadata.sdk_turn!=Some(turn)
        || lease.metadata.correlation_lost
        || matches!(lease.ownership,crate::harness_schedule_types::HarnessLeaseOwnership::Stopping|crate::harness_schedule_types::HarnessLeaseOwnership::Quarantined|crate::harness_schedule_types::HarnessLeaseOwnership::Released) {
        return Err("Initial goal message promotion changed native provenance".into());
    }
    let id=lease.metadata.sdk_message_id.ok_or("Initial native turn has no bound SDK message ID")?;
    let ledger=source(conn,&GoalOwner::capture(a))?;
    if !ledger.messages.get(&id).is_some_and(|fact|fact.accepted && fact.turn==Some(turn) && fact.source==json!({"kind":"user"})) {return Err("Initial native human message has not been accepted in this exact turn".into());}
    Ok(Some(id))
}
fn close_previous_segments(conn:&Connection,owned:&super::Run,turn:u64,excluded_step:u64)->Result<(),String> {
    let Some(lane)=lane_by_run(conn,&owned.public.id)? else{return Ok(());};
    for mut ticket in records(conn,&lane.address.lane_id)? {
        if let Some(progress)=&mut ticket.progress {
            if !progress.segment_closed {
                if progress.turn!=turn || progress.first_step>excluded_step {return Err("Input causal boundary crossed an unclosed earlier turn".into());}
                progress.segment_closed=true;progress.closed_at_step=Some(excluded_step);
                save_record(conn,&ticket)?;
            }
        }
    }
    Ok(())
}
/// Native /goals/admit calls this inside the SAME transaction that stores the
/// exact GoalAdmission and updates the occupied Run. No automatic round spend.
pub(super) fn admit_human_batch(conn:&Connection,state:&super::super::HostState,a:&Authority,owned:&super::Run,ledger:&SourceState,input:&super::GoalAdmission)->Result<(),String> {
    if input.human_inputs.is_empty() || input.human_inputs.len()>MAX_PENDING_INPUTS || input.message_id.is_some() || input.round.is_some() {return Err("Human admission requires one bounded unmixed exact input batch".into());}
    let lane=lane_by_run(conn,&owned.public.id)?.ok_or("Human admission has no saved occupied input lane")?;
    require_live(conn,state,a,&lane)?;
    let view=input.goal.as_ref().ok_or("Human input admission requires its exact committed active goal view")?;
    if view.phase!="active" || view.activation!="armed" || owned.public.goal_id.as_deref()!=Some(view.id.as_str())
        || owned.public.goal_revision!=Some(view.revision) || view.rounds_started!=owned.public.last_round || owned.reserved_round.is_some() {
        return Err("Human input changed its exact active goal revision or automatic counter".into());
    }
    let frame=InputFrame{turn:input.turn,step:input.step};frame.validate()?;
    if ledger.open_turn!=Some(frame.turn) || super::next_source_step(ledger,frame.turn)?!=frame.step {return Err("Human input did not precede its exact next model frame".into());}
    let mut ticket_bindings=BTreeMap::new();let mut message_ids=BTreeSet::new();let mut batch=Vec::new();
    for reference in &input.human_inputs {
        if ticket_bindings.insert(reference.ticket_id.clone(),reference.message_id.clone()).is_some() || !message_ids.insert(reference.message_id.clone()) {return Err("Human admission duplicated an input ticket/message".into());}
        let fact=ledger.messages.get(&reference.message_id).ok_or("Human input insertion is not independently observed")?;
        if fact.source!=json!({"kind":"user"}) || fact.accepted {return Err("Human input is already accepted or has another SDK source".into());}
        let mut ticket=record(conn,&reference.ticket_id)?.ok_or("Human admission ticket is unavailable")?;
        // Admission can occur only after the actual inbox/claimed dispatch for
        // this frame; an observed insertion/current turn is insufficient.
        ticket.admit(&lane,reference,&frame)?;
        if ticket.accepted_sequence.is_some() || ticket.progress.is_some() {return Err("Human input cannot be admitted a second physical time".into());}
        batch.push(ticket);
    }
    close_previous_segments(conn,owned,frame.turn,frame.step)?;
    // Keep each generated message paired with its immutable input UUID. Sorting
    // these two namespaces independently would silently change shared causality.
    let (batch_ticket_ids,batch_message_ids):(Vec<_>,Vec<_>)=ticket_bindings.into_iter().unzip();
    let progress=InputProgressView{association:if batch.len()==1{InputAssociation::Exact}else{InputAssociation::SharedBatch},batch_ticket_ids,batch_message_ids,
        turn:frame.turn,first_step:frame.step,through_step:None,closed_at_step:None,segment_closed:false,
        response_text:String::new(),response_truncated:false,calls:Vec::new(),action_ids:Vec::new(),unconfirmed_reason:None};
    for mut ticket in batch {ticket.progress=Some(progress.clone());save_record(conn,&ticket)?;}
    Ok(())
}
pub(super) fn automatic_boundary(conn:&Connection,owned:&super::Run,turn:u64,step:u64)->Result<(),String> {
    // A new automatic round closes the preceding input segment before its
    // first model step; a later automatic answer never becomes an input result.
    close_previous_segments(conn,owned,turn,step)
}
fn exact_user_text(message:&Value)->Result<&str,String> {
    if message.get("role").and_then(Value::as_str)!=Some("user") || message.get("source")!=Some(&json!({"kind":"user"})) {return Err("Bound input changed its exact user role/source".into());}
    let content=message.get("content").and_then(Value::as_array).ok_or("Bound input has no text block")?;
    if content.len()!=1 || content[0].get("type").and_then(Value::as_str)!=Some("text") {return Err("Bound input must contain exactly one text block".into());}
    let text=content[0].get("text").and_then(Value::as_str).ok_or("Bound input text changed its type")?;
    if text.len()>MAX_TEXT_BYTES {return Err("Bound input exceeds its exact UTF-8 byte limit".into());}
    Ok(text)
}
fn observe_bound_message(conn:&Connection,runtime:&str,generation:&str,sdk:&str,sequence:u64,message:&Value,accepted:bool,ledger:&SourceState)->Result<(),String> {
    let Some(id)=message.get("id").and_then(Value::as_str) else{return Ok(());};
    let Some(mut saved)=record_by_message(conn,runtime,generation,id)? else{return Ok(());};
    if saved.owner.sdk_session_id!=sdk {return Err("A known input message appeared in another Agent".into());}
    let text=exact_user_text(message)?;
    if accepted {
        let frame=saved.admitted.clone().ok_or("Bound input was accepted without exact native admission")?;
        if ledger.open_turn!=Some(frame.turn) || ledger.step_turn!=Some(frame.turn) || ledger.step!=Some(frame.step) {return Err("Accepted bound input changed its exact started model frame".into());}
        saved.observed_accept(id,text,&frame,sequence)?;
    } else {saved.observed_insert(id,text,sequence)?;}
    save_record(conn,&saved)
}
fn append_bounded_response(progress:&mut InputProgressView,text:&str) {
    if text.is_empty() {return;}
    let separator=if progress.response_text.is_empty(){""}else{"\n\n"};
    let mut available=MAX_RESPONSE_BYTES.saturating_sub(progress.response_text.len());
    if separator.len()>available {progress.response_truncated=true;return;}
    progress.response_text.push_str(separator);available-=separator.len();
    let mut end=text.len().min(available);
    while !text.is_char_boundary(end) {end-=1;}
    progress.response_text.push_str(&text[..end]);
    if end<text.len() {progress.response_truncated=true;}
}
/// The parent validates the real persisted session event first, then calls this
/// with its updated candidate ledger. Both writes commit atomically; malformed
/// input evidence cannot advance the native source cursor.
pub(super) fn observe_source_fact(conn:&Connection,runtime:&str,generation:&str,sdk:&str,sequence:u64,kind:&str,data:&Value,ledger:&SourceState)->Result<(),String> {
    if !table_exists(conn,"dsh_goal_input_lanes")? {return Ok(());}
    if kind=="agent/inbox/spliced" {
        if let Some(inserted)=data.get("inserted").and_then(Value::as_array) {
            for message in inserted {observe_bound_message(conn,runtime,generation,sdk,sequence,message,false,ledger)?;}
        }
        return Ok(());
    }
    if kind=="user/message" {return observe_bound_message(conn,runtime,generation,sdk,sequence,data,true,ledger);}
    let turn=data.get("turn").and_then(Value::as_u64);
    let step=data.get("step").and_then(Value::as_u64);
    if !matches!(kind,"step/start"|"assistant/message"|"turn/end") {return Ok(());}
    for lane in load_lanes(conn,Some(runtime),Some(generation),Some(sdk))? {
        for mut ticket in records(conn,&lane.address.lane_id)? {
            let accepted=ticket.accepted_sequence.is_some();
            if kind=="turn/end" && turn.is_some_and(|turn|ticket.admitted.as_ref().is_some_and(|frame|frame.turn==turn)) {
                if accepted {ticket.observed_end(turn.ok_or("Missing exact turn end")?,sequence)?;}
                else {ticket.uncertain("acceptance","The admitted input has no independently accepted SDK message before turn end")?;}
            }
            if let Some(progress)=&mut ticket.progress {
                if turn!=Some(progress.turn) || progress.segment_closed {save_record(conn,&ticket)?;continue;}
                if kind=="turn/end" {progress.segment_closed=true;}
                else {
                    let step=step.ok_or("Input progress source lacks its actual step")?;
                    if step<progress.first_step {return Err("Input progress regressed before its admitted frame".into());}
                    if kind=="step/start" {
                        progress.through_step=Some(step);
                    } else {
                        if !accepted || ledger.open_turn!=Some(progress.turn) || ledger.step_turn!=Some(progress.turn) || ledger.step!=Some(step) || progress.through_step!=Some(step) {return Err("Input assistant result lacks its exact accepted started frame".into());}
                        let content=data.get("message").and_then(|message|message.get("content")).and_then(Value::as_array).ok_or("Input assistant message has no exact content array")?;
                        let mut response=String::new();
                        for block in content {
                            match block.get("type").and_then(Value::as_str) {
                                Some("text")=>{let text=block.get("text").and_then(Value::as_str).ok_or("Input assistant text block changed type")?;if !response.is_empty(){response.push('\n');}response.push_str(text);},
                                Some("tool-call")=>{
                                    let call=block.get("id").and_then(Value::as_str).ok_or("Input assistant call has no ID")?;identifier(call)?;
                                    if ledger.calls.get(call)!=Some(&(progress.turn,step)) {return Err("Input call is not in the validated exact source ledger".into());}
                                    if !progress.calls.iter().any(|saved|saved.sdk_session_id==sdk && saved.call_id==call && saved.turn==progress.turn && saved.step==step) {
                                        if progress.calls.len()>=MAX_CAUSAL_FACTS {progress.unconfirmed_reason.get_or_insert_with(||"Exact input call association exceeded its bound".into());}
                                        else {progress.calls.push(InputCallRef{sdk_session_id:sdk.into(),call_id:call.into(),turn:progress.turn,step});}
                                    }
                                },
                                _=>{}, // reasoning/media are not plain spoken response text
                            }
                        }
                        append_bounded_response(progress,&response);
                    }
                }
            }
            save_record(conn,&ticket)?;
        }
    }
    Ok(())
}
/// Native actions already require the exact source call and goal actor proof.
/// Root facts are attributed through the segment's immutable call list; member
/// ownership alone does not prove which input spawned its work.
pub(super) fn native_call_fact(conn:&Connection,owned:&super::Run,a:&Authority,input:&super::GoalAction)->Result<(),String> {
    let Some(lane)=lane_by_run(conn,&owned.public.id)? else{return Ok(());};
    if a.member.is_none() {return Ok(());}
    for mut ticket in records(conn,&lane.address.lane_id)? {
        if let Some(progress)=&mut ticket.progress {
            if !progress.segment_closed {
                progress.unconfirmed_reason.get_or_insert_with(||format!("Member {} call {} has no inherited exact input spawn provenance",input.sdk_session_id,input.call_id));
                save_record(conn,&ticket)?;
            }
        }
    }
    Ok(())
}
pub(super) fn require_sender_barrier(conn:&Connection,owner:&GoalOwner)->Result<(),String> {
    if !table_exists(conn,"dsh_goal_input_lanes")? {return Ok(());}
    for lane in load_lanes(conn,Some(&owner.runtime_id),Some(&owner.runtime_generation),Some(&owner.sdk_session_id))? {
        if lane.owner!=*owner {return Err("Input sender barrier changed full native owner".into());}
        if !sender_barrier_closed(&lane,&records(conn,&lane.address.lane_id)?) {return Err("Exact occupied input sender has not completed its frozen close or native generation join".into());}
    }
    Ok(())
}
/// ONLY the existing root-owned child+host cleanup join may call this. No
/// private route, disarmed mirror, expiry, timeout or plugin ack invokes J.
pub(super) fn runtime_joined(conn:&Connection,runtime:&str,generation:&str)->Result<(),String> {
    let tx=conn.unchecked_transaction().map_err(|error|error.to_string())?;
    for mut lane in load_lanes(&tx,Some(runtime),Some(generation),None)? {
        if lane.runtime_join_proof.is_none() {
            seal_durable(&tx,&mut lane,"The exact native runtime joined before input delivery was confirmed")?;
            lane.record_runtime_join(runtime,generation,&uuid::Uuid::now_v7().to_string())?;
            save_lane(&tx,&lane)?;
        }
    }
    tx.commit().map_err(|error|error.to_string())
}

#[cfg(test)]
#[path = "dsh_goal_input_native_tests.rs"]
mod native_tests;
