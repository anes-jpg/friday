//! Commit candidates from the existing turn reducer before publishing them.
//! Lock order is tracker -> database; neither lock crosses an async boundary.

use super::*;
use crate::harness_schedule_types::*;
use crate::memory::db::Database;
use crate::memory::dsh_sessions::DshSessionStatus;
use sha2::{Digest, Sha256};
use std::sync::Arc;

#[cfg(test)]
mod tests;

#[derive(Clone)]
pub(super) struct DurableLeaseCursor {
    key: HarnessSessionLeaseKey,
    revision: i64,
    released: bool,
}

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

fn metadata(turn: &OwnedTurn) -> HarnessTurnMetadata {
    HarnessTurnMetadata {
        turn: match turn.public.status {
            DshTurnStatus::Submitting => HarnessTurnState::Submitting,
            DshTurnStatus::Queued => HarnessTurnState::Queued,
            DshTurnStatus::Running => HarnessTurnState::Running,
            DshTurnStatus::Completed => HarnessTurnState::Completed,
            DshTurnStatus::Failed => HarnessTurnState::Failed,
            DshTurnStatus::Interrupted => HarnessTurnState::Interrupted,
        },
        sdk_message_id: turn.public.message_id.clone(),
        sdk_turn: turn.public.turn,
        correlation_lost: turn.correlation_lost,
    }
}

fn encode(turn: &OwnedTurn) -> Result<HarnessTurnCandidate, String> {
    let state =
        serde_json::to_value(turn).map_err(|_| "Cannot capture the Harness turn reducer")?;
    let reducer = HarnessReducerEnvelope {
        schema_version: HARNESS_REDUCER_VERSION,
        state,
    };
    let size = serde_json::to_vec(&reducer)
        .map_err(|_| "Cannot capture the Harness turn reducer")?
        .len();
    if size > HARNESS_REDUCER_MAX_BYTES {
        return Err("The Harness turn exceeded its durable recovery bound; stop its runtime before continuing".into());
    }
    Ok(HarnessTurnCandidate {
        reducer,
        metadata: metadata(turn),
    })
}

fn decode(lease: &HarnessSessionLease) -> Result<OwnedTurn, String> {
    let raw =
        serde_json::to_vec(&lease.reducer).map_err(|_| "The saved Harness turn cannot be read")?;
    if lease.reducer.schema_version != HARNESS_REDUCER_VERSION
        || raw.len() > HARNESS_REDUCER_MAX_BYTES
    {
        return Err("The saved Harness turn requires recovery; its session remains owned".into());
    }
    let turn: OwnedTurn = serde_json::from_value(lease.reducer.state.clone())
        .map_err(|_| "The saved Harness turn is invalid; its session remains owned")?;
    let valid_optional_id = |id: &Option<String>| id.as_deref().is_none_or(valid_id);
    let buffered_bytes = turn
        .buffered
        .iter()
        .try_fold(0usize, |total, event| total.checked_add(event.byte_size()));
    let valid_turn = |value: Option<u64>| {
        value.is_none_or(|number| number > 0 && number <= 9_007_199_254_740_991)
    };
    if turn.public.id != lease.key.friday_turn_id
        || turn.public.runtime_id != lease.key.owner.runtime_id
        || turn.public.sdk_session_id != lease.key.target.sdk_session_id
        || !valid_id(&turn.public.id)
        || !valid_id(&turn.public.runtime_id)
        || !valid_id(&turn.public.sdk_session_id)
        || !valid_optional_id(&turn.public.message_id)
        || !valid_turn(turn.public.turn)
        || !valid_turn(turn.open_turn)
        || turn.public.call_ids.len() > CALL_LIMIT
        || turn.public.call_ids.iter().any(|id| !valid_id(id))
        || turn.next_turn.len() > INBOX_LIMIT
        || turn.next_step.len() > INBOX_LIMIT
        || turn
            .next_turn
            .iter()
            .chain(&turn.next_step)
            .any(|id| !valid_optional_id(id))
        || turn.buffered.len() > BUFFER_EVENT_LIMIT
        || buffered_bytes != Some(turn.buffered_bytes)
        || turn.buffered_bytes > BUFFER_BYTE_LIMIT
        || metadata(&turn) != lease.metadata
    {
        return Err(
            "The saved Harness turn has inconsistent ownership; its session remains owned".into(),
        );
    }
    Ok(turn)
}

impl DshTurnTracker {
    pub fn with_database(database: Arc<Mutex<Database>>) -> Self {
        Self {
            state: Mutex::new(TrackerState::default()),
            database: Some(database),
        }
    }

    pub(crate) fn register_runtime(&self, owner: HarnessRuntimeOwner) -> Result<(), String> {
        if !valid_id(&owner.runtime_id) || !valid_id(&owner.host_generation) {
            return Err("Harness runtime ownership is invalid".into());
        }
        let mut state = self
            .state
            .lock()
            .map_err(|_| "Harness turn ownership is unavailable")?;
        if state
            .runtime_owners
            .get(&owner.runtime_id)
            .is_some_and(|saved| saved != &owner)
        {
            return Err("The Harness runtime generation changed".into());
        }
        state.runtime_owners.insert(owner.runtime_id.clone(), owner);
        Ok(())
    }

    /// Readiness only, never a reservation. Old quarantined generations and
    /// other callers occupy the same durable native conversation namespace.
    pub(crate) fn schedule_session_idle(
        &self,
        owner: &HarnessRuntimeOwner,
        target: &HarnessSessionTarget,
    ) -> Result<bool, String> {
        let key = SessionKey::new(&owner.runtime_id, &target.sdk_session_id)?;
        let state = self.state.lock().map_err(|_| "Harness turn ownership is unavailable")?;
        if state.runtime_owners.get(&owner.runtime_id) != Some(owner) {
            return Err("The captured Harness runtime generation is unavailable".into());
        }
        if state.reservations.contains_key(&key) {
            return Ok(false);
        }
        let database = self.database.as_ref().ok_or("Scheduled work requires durable session ownership")?;
        let db = database.lock().map_err(|_| "Harness schedule storage is unavailable")?;
        let occupied: bool = db.conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM harness_turn_leases WHERE native_session_id=?1 AND ownership!='\"released\"')",
            rusqlite::params![target.session_id], |row| row.get(0),
        ).map_err(|_| "Harness session ownership could not be read safely")?;
        let goal_occupied = crate::dsh_host_actions::goals::session_occupied(&db.conn, &target.session_id)?;
        Ok(!occupied && !goal_occupied)
    }

    pub(crate) fn reserve_owned(
        &self,
        runtime_id: &str,
        sdk_session_id: &str,
        operation: HarnessTurnOperation,
        origin: HarnessTurnOrigin,
        attempts: &[HarnessAttemptKey],
    ) -> Result<String, String> {
        let Some(database) = &self.database else {
            return if matches!(
                operation,
                HarnessTurnOperation::Prompt | HarnessTurnOperation::Query
            ) {
                self.reserve(runtime_id, sdk_session_id)
            } else {
                self.reserve_control(runtime_id, sdk_session_id)
            };
        };
        let key = SessionKey::new(runtime_id, sdk_session_id)?;
        let mut state = self
            .state
            .lock()
            .map_err(|_| "Harness turn ownership is unavailable")?;
        if state.reservations.contains_key(&key) {
            return Err("This Harness session already has active or unacknowledged work. Wait for its result or stop the runtime before trying again.".into());
        }
        if state.reservations.len() >= TURN_LIMIT {
            return Err("Too many Harness session operations are active".into());
        }
        let owner = state
            .runtime_owners
            .get(runtime_id)
            .cloned()
            .ok_or("The Harness runtime has no captured native generation")?;
        // Reuse the same constructor and reducer, with only one bounded turn.
        let scratch = DshTurnTracker::default();
        let id = scratch.reserve(runtime_id, sdk_session_id)?;
        let turn = scratch
            .state
            .into_inner()
            .map_err(|_| "Harness candidate ownership is unavailable")?
            .turns
            .pop_front()
            .ok_or("Harness candidate is unavailable")?;
        let candidate = encode(&turn)?;
        let db = database
            .lock()
            .map_err(|_| "Harness schedule storage is unavailable")?;
        let session = db
            .get_dsh_session_by_sdk_id(sdk_session_id)
            .map_err(|_| "Harness session storage is unavailable")?
            .ok_or("The captured Harness session no longer exists")?;
        if session.status == DshSessionStatus::Archived {
            return Err("The captured Harness session is archived".into());
        }
        let target = HarnessSessionTarget {
            session_id: session.id,
            sdk_session_id: session.sdk_session_id,
            context: HarnessScheduleContext {
                runtime_config: session.runtime_config,
                project_id: session.project_id,
                root: session.root,
                profile: session.profile,
                provider: session.provider,
                model: session.model,
                provider_fingerprint: session
                    .provider_fingerprint
                    .ok_or("This Harness session has no verified provider binding")?,
            },
        };
        let lease = db
            .reserve_harness_turn(&HarnessTurnReservation {
                key: HarnessSessionLeaseKey {
                    lease_id: uuid::Uuid::now_v7().to_string(),
                    target,
                    owner,
                    friday_turn_id: id.clone(),
                    operation,
                },
                origin,
                attempts: attempts.to_vec(),
                candidate,
                at_ms: now_ms(),
            })
            .map_err(|error| error.to_string())?;
        // Do not prune retained public state until the durable reservation exists.
        while state.turns.len() >= TURN_LIMIT {
            let removable = state.turns.iter().position(|known| {
                let known_key = SessionKey { runtime_id: known.public.runtime_id.clone(), sdk_session_id: known.public.sdk_session_id.clone() };
                !matches!(state.reservations.get(&known_key), Some(Reservation::Turn(current) | Reservation::Control(current)) if current == &known.public.id)
            });
            let Some(index) = removable else {
                // The active reservation limit above makes this unreachable in
                // a consistent tracker. Keep the durable lease owned if corrupt.
                return Err("Harness turn retention requires recovery".into());
            };
            if let Some(removed) = state.turns.remove(index) {
                state.leases.remove(&removed.public.id);
            }
        }
        state.turns.push_back(turn);
        let reservation = if matches!(
            operation,
            HarnessTurnOperation::Prompt | HarnessTurnOperation::Query
        ) {
            Reservation::Turn(id.clone())
        } else {
            Reservation::Control(id.clone())
        };
        state.reservations.insert(key, reservation);
        state.leases.insert(
            id.clone(),
            DurableLeaseCursor {
                key: lease.key,
                revision: lease.state_revision,
                released: false,
            },
        );
        Ok(id)
    }

    pub(crate) fn reserve_owned_control(
        &self,
        runtime_id: &str,
        sdk_session_id: &str,
        operation: HarnessTurnOperation,
    ) -> Result<String, String> {
        if matches!(
            operation,
            HarnessTurnOperation::Prompt | HarnessTurnOperation::Query
        ) {
            return Err("A Harness prompt is not a session control".into());
        }
        self.reserve_owned(
            runtime_id,
            sdk_session_id,
            operation,
            HarnessTurnOrigin::Control,
            &[],
        )
    }

    /// Run the existing reducer on a single private clone, commit it, then
    /// publish. A failed commit never modifies the visible turn or reservation.
    fn transition_owned(
        &self,
        runtime_id: &str,
        id: &str,
        mutation: HarnessTurnMutation,
        apply: impl FnOnce(&DshTurnTracker, &str) -> Result<(), String>,
    ) -> Result<(), String> {
        let database = self
            .database
            .as_ref()
            .ok_or("Durable Harness storage is unavailable")?;
        let mut state = self
            .state
            .lock()
            .map_err(|_| "Harness turn ownership is unavailable")?;
        let cursor = state
            .leases
            .get(id)
            .cloned()
            .ok_or("This Harness operation has no durable lease")?;
        if cursor.key.owner.runtime_id != runtime_id {
            return Err("This Harness operation belongs to another runtime".into());
        }
        if cursor.released {
            return if matches!(mutation, HarnessTurnMutation::BeforeRpc { .. }) {
                Err("The Harness operation already ended; no further request may be sent".into())
            } else {
                Ok(())
            };
        }
        let key = SessionKey::new(runtime_id, &cursor.key.target.sdk_session_id)?;
        let reservation = state
            .reservations
            .get(&key)
            .cloned()
            .ok_or("The Harness session reservation is unavailable")?;
        if !matches!(&reservation, Reservation::Turn(current) | Reservation::Control(current) if current == id)
        {
            return Err("The Harness session reservation changed".into());
        }
        let turn = state
            .turns
            .iter()
            .find(|turn| turn.public.id == id)
            .cloned()
            .ok_or("The Harness turn is no longer retained")?;
        let scratch = DshTurnTracker {
            state: Mutex::new(TrackerState {
                turns: VecDeque::from([turn]),
                reservations: HashMap::from([(key.clone(), reservation)]),
                ..TrackerState::default()
            }),
            database: None,
        };
        apply(&scratch, &cursor.key.target.sdk_session_id)?;
        let turn = scratch
            .state
            .into_inner()
            .map_err(|_| "Harness candidate ownership is unavailable")?
            .turns
            .pop_front()
            .ok_or("The Harness turn candidate is unavailable")?;
        let candidate = encode(&turn)?;
        let result = database
            .lock()
            .map_err(|_| "Harness schedule storage is unavailable")?
            .commit_harness_turn(&HarnessTurnCommit {
                key: cursor.key,
                expected_state_revision: cursor.revision,
                mutation,
                candidate,
                at_ms: now_ms(),
            })
            .map_err(|error| error.to_string())?;
        if let Some(current) = state.leases.get_mut(id) {
            current.revision = result.durable_state_revision;
            current.released = matches!(
                result.disposition,
                HarnessCommitDisposition::ReleaseAfterCommit
            );
        }
        if matches!(result.disposition, HarnessCommitDisposition::Quarantined) {
            // Conflicting source identities quarantine the saved prior reducer
            // without accepting the incoming candidate. Do not publish it or
            // let a caller proceed with an effective RPC.
            return Err(
                "The Harness operation requires joined recovery; its session remains owned".into(),
            );
        }
        if !result.duplicate {
            let current = state
                .turns
                .iter_mut()
                .find(|turn| turn.public.id == id)
                .ok_or("The Harness turn publication is unavailable")?;
            *current = turn;
        }
        if matches!(
            result.disposition,
            HarnessCommitDisposition::ReleaseAfterCommit
        ) {
            state.reservations.remove(&key);
        }
        Ok(())
    }

    pub(crate) fn before_owned_rpc(
        &self,
        runtime_id: &str,
        id: &str,
        stage: HarnessRpcStage,
        rpc_request_id: u64,
    ) -> Result<(), String> {
        if self.database.is_none() {
            return Ok(());
        }
        self.transition_owned(
            runtime_id,
            id,
            HarnessTurnMutation::BeforeRpc {
                stage,
                rpc_request_id,
            },
            |_, _| Ok(()),
        )
    }

    pub(crate) fn acknowledge_owned_rpc(
        &self,
        runtime_id: &str,
        id: &str,
        stage: HarnessRpcStage,
        rpc_request_id: u64,
        message_id: Option<&str>,
        sdk_session_id: &str,
    ) -> Result<(), String> {
        let prompt = matches!(stage, HarnessRpcStage::Prompt | HarnessRpcStage::Query);
        if prompt && message_id.is_none_or(|message| !valid_id(message)) {
            return Err("The Harness prompt receipt has no valid message identity".into());
        }
        if self.database.is_none() {
            return if let Some(message) = message_id {
                self.acknowledge(runtime_id, sdk_session_id, id, message)
            } else {
                Ok(())
            };
        }
        self.transition_owned(
            runtime_id,
            id,
            HarnessTurnMutation::Acknowledged {
                stage,
                rpc_request_id,
                sdk_message_id: message_id.map(str::to_string),
            },
            |scratch, sdk| {
                if let Some(message) = message_id {
                    scratch.acknowledge(runtime_id, sdk, id, message)
                } else {
                    Ok(())
                }
            },
        )
    }

    pub(crate) fn observe_durable(
        &self,
        runtime_id: &str,
        source_sequence: u64,
        method: &str,
        payload: &Value,
    ) -> Result<(), String> {
        if self.database.is_none() {
            return self.observe(runtime_id, method, payload);
        }
        if method != "session.event" || observation(payload).is_none() {
            return Ok(());
        }
        let Some(sdk) = payload.get("sessionId").and_then(Value::as_str) else {
            return Ok(());
        };
        let key = SessionKey::new(runtime_id, sdk)?;
        let id = {
            let state = self
                .state
                .lock()
                .map_err(|_| "Harness turn ownership is unavailable")?;
            match state.reservations.get(&key) {
                Some(Reservation::Turn(id)) => id.clone(),
                _ => return Ok(()),
            }
        };
        let bytes = serde_json::to_vec(&(method, payload))
            .map_err(|_| "Cannot identify the Harness observation")?;
        let fact_sha256 = format!("{:x}", Sha256::digest(&bytes));
        self.transition_owned(
            runtime_id,
            &id,
            HarnessTurnMutation::Observed {
                source_sequence,
                fact_sha256,
            },
            |scratch, _| scratch.observe(runtime_id, method, payload),
        )
    }

    pub(crate) fn fail_owned_before_submit(
        &self,
        runtime_id: &str,
        sdk_session_id: &str,
        id: &str,
    ) -> Result<(), String> {
        if self.database.is_none() {
            self.fail_before_submit(runtime_id, sdk_session_id, id);
            return Ok(());
        }
        self.transition_owned(
            runtime_id,
            id,
            HarnessTurnMutation::ProvenPrewireFailure {
                code: "working-directory".into(),
            },
            |scratch, sdk| {
                if sdk != sdk_session_id {
                    return Err("The captured Harness session changed".into());
                }
                scratch.fail_before_submit(runtime_id, sdk, id);
                Ok(())
            },
        )
    }

    pub(crate) fn mark_owned_uncertain(
        &self,
        runtime_id: &str,
        sdk_session_id: &str,
        id: &str,
    ) -> Result<(), String> {
        if self.database.is_none() {
            self.submission_uncertain(runtime_id, sdk_session_id, id);
            return Ok(());
        }
        self.transition_owned(
            runtime_id,
            id,
            HarnessTurnMutation::SubmissionUncertain {
                code: "submission-uncertain".into(),
            },
            |scratch, sdk| {
                if sdk != sdk_session_id {
                    return Err("The captured Harness session changed".into());
                }
                scratch.submission_uncertain(runtime_id, sdk, id);
                Ok(())
            },
        )
    }

    pub(crate) fn complete_owned_control(
        &self,
        runtime_id: &str,
        sdk_session_id: &str,
        id: &str,
    ) -> Result<(), String> {
        if self.database.is_none() {
            self.release_control(runtime_id, sdk_session_id, id);
            return Ok(());
        }
        self.transition_owned(
            runtime_id,
            id,
            HarnessTurnMutation::ControlCompleted,
            |scratch, sdk| {
                if sdk != sdk_session_id {
                    return Err("The captured Harness session changed".into());
                }
                let mut state = scratch
                    .state
                    .lock()
                    .map_err(|_| "Harness control ownership is unavailable")?;
                let turn = state
                    .turns
                    .front_mut()
                    .ok_or("Harness control candidate is unavailable")?;
                turn.public.status = DshTurnStatus::Completed;
                turn.public.reason = Some("control-completed".into());
                Ok(())
            },
        )
    }

    /// A schedule Stop shares the tracker -> database lock order with every
    /// reducer commit. The store retains the same reducer while recording Stop;
    /// update the cached revision before another observation or RPC can run.
    pub(crate) fn request_schedule_stop(
        &self,
        key: &HarnessAttemptKey,
        at_ms: i64,
    ) -> Result<HarnessStopRequest, String> {
        let database = self
            .database
            .as_ref()
            .ok_or("Durable Harness storage is unavailable")?;
        let mut state = self
            .state
            .lock()
            .map_err(|_| "Harness turn ownership is unavailable")?;
        let db = database
            .lock()
            .map_err(|_| "Harness schedule storage is unavailable")?;
        let group = db
            .get_harness_dispatch_group(key)
            .map_err(|error| error.to_string())?;
        let run = group
            .iter()
            .find(|run| &run.key == key)
            .ok_or("The exact Harness occurrence is unavailable")?;
        if let Some(lease_id) = &run.lease_id {
            let lease = db
                .get_harness_session_lease(lease_id)
                .map_err(|error| error.to_string())?
                .ok_or("The Harness occurrence lease is unavailable")?;
            if lease.ownership != HarnessLeaseOwnership::Released {
                let cursor = state
                    .leases
                    .get(&lease.key.friday_turn_id)
                    .ok_or("The saved Harness operation requires runtime recovery before Stop")?;
                let session_key = SessionKey::new(
                    &lease.key.owner.runtime_id,
                    &lease.key.target.sdk_session_id,
                )?;
                if cursor.released
                    || cursor.key != lease.key
                    || cursor.revision != lease.state_revision
                    || state.runtime_owners.get(&lease.key.owner.runtime_id)
                        != Some(&lease.key.owner)
                    || !matches!(
                        state.reservations.get(&session_key),
                        Some(Reservation::Turn(id) | Reservation::Control(id))
                            if id == &lease.key.friday_turn_id
                    )
                {
                    return Err("The exact Harness operation changed before Stop".into());
                }
                let turn = state
                    .turns
                    .iter()
                    .find(|turn| turn.public.id == lease.key.friday_turn_id)
                    .ok_or("The Harness stop candidate is unavailable")?;
                let candidate = encode(turn)?;
                if candidate.reducer != lease.reducer || candidate.metadata != lease.metadata {
                    return Err("The Harness reducer requires recovery before Stop".into());
                }
            }
        }
        let stopped = db
            .request_harness_schedule_stop(key, at_ms)
            .map_err(|error| error.to_string())?;
        if let Some(lease) = &stopped.lease {
            if let Some(cursor) = state.leases.get_mut(&lease.key.friday_turn_id) {
                cursor.revision = lease.state_revision;
                cursor.released = lease.ownership == HarnessLeaseOwnership::Released;
            }
        }
        Ok(stopped)
    }

    pub(crate) fn begin_runtime_stop(&self, runtime_id: &str) -> Result<(), String> {
        if self.database.is_none() {
            self.disconnect(runtime_id);
            return Ok(());
        }
        let ids: Vec<String> = {
            let state = self
                .state
                .lock()
                .map_err(|_| "Harness turn ownership is unavailable")?;
            state
                .leases
                .iter()
                .filter(|(_, cursor)| !cursor.released && cursor.key.owner.runtime_id == runtime_id)
                .map(|(id, _)| id.clone())
                .collect()
        };
        let mut errors = Vec::new();
        for id in ids {
            if let Err(error) = self.transition_owned(
                runtime_id,
                &id,
                HarnessTurnMutation::StopRequested,
                |scratch, _| {
                    let mut state = scratch
                        .state
                        .lock()
                        .map_err(|_| "Harness stop candidate is unavailable")?;
                    if let Some(turn) = state.turns.front_mut() {
                        if !turn.public.status.terminal() {
                            turn.public.reason = Some("runtime-stopping".into());
                        }
                    }
                    Ok(())
                },
            ) {
                errors.push(error);
            }
        }
        if errors.is_empty() {
            Ok(())
        } else {
            Err(errors.join("; "))
        }
    }

    /// Explicit recovery supplies an opaque, freshly revalidated native proof.
    /// Only the old captured generation is reduced; pending activation/input is
    /// not reconstructed or replayed. Normal live tracker ownership is untouched.
    pub(crate) fn recover_dead_generation(db:&Database,proof:&crate::dsh_native_epoch::DeadGeneration)->Result<(),String>{
        let actual=crate::dsh_native_epoch::dead_generation(&db.conn,&proof.runtime_id,&proof.generation)?;
        if &actual!=proof{return Err("Recovered native generation proof changed".into());}
        let owner=HarnessRuntimeOwner{runtime_id:proof.runtime_id.clone(),host_generation:proof.generation.clone()};
        let leases=db.active_harness_session_leases(&owner).map_err(|e|e.to_string())?;
        if leases.is_empty(){return Ok(());}
        let mut candidates=Vec::new();
        for lease in leases{
            let scratch=DshTurnTracker{state:Mutex::new(TrackerState{turns:VecDeque::from([decode(&lease)?]),..TrackerState::default()}),database:None};
            scratch.disconnect(&proof.runtime_id);
            let turn=scratch.state.into_inner().map_err(|_|"Recovered turn reducer is unavailable")?.turns.pop_front().ok_or("Recovered turn disappeared")?;
            candidates.push(HarnessJoinedCandidate{key:lease.key,expected_state_revision:lease.state_revision,candidate:encode(&turn)?});
        }
        db.record_harness_runtime_join(&owner,&HarnessJoinEvidence{proof_id:format!("epoch:{}",proof.proof_id),authority_revoked:true,child_terminal:true,host_jobs_joined:true,candidates},now_ms()).map_err(|e|e.to_string())?;
        Ok(())
    }

    /// Called only after the captured native generation revoked authority,
    /// joined all host jobs, and observed its actual SDK child terminal.
    pub(crate) fn runtime_joined(
        &self,
        runtime_id: &str,
        host_generation: &str,
    ) -> Result<(), String> {
        let Some(database) = &self.database else {
            self.disconnect(runtime_id);
            return Ok(());
        };
        let mut state = self
            .state
            .lock()
            .map_err(|_| "Harness turn ownership is unavailable")?;
        let owner = HarnessRuntimeOwner {
            runtime_id: runtime_id.into(),
            host_generation: host_generation.into(),
        };
        if state
            .runtime_owners
            .get(runtime_id)
            .is_some_and(|saved| saved != &owner)
        {
            return Err("Cannot release a different Harness runtime generation".into());
        }
        let db = database
            .lock()
            .map_err(|_| "Harness schedule storage is unavailable")?;
        let leases = db
            .active_harness_session_leases(&owner)
            .map_err(|error| error.to_string())?;
        if !state.runtime_owners.contains_key(runtime_id) {
            return if leases.is_empty() {
                Ok(())
            } else {
                Err("The Harness runtime has no matching native join owner".into())
            };
        }
        let mut candidates = Vec::new();
        let mut published = Vec::new();
        for lease in leases {
            let turn = decode(&lease)?;
            let scratch = DshTurnTracker {
                state: Mutex::new(TrackerState {
                    turns: VecDeque::from([turn]),
                    ..TrackerState::default()
                }),
                database: None,
            };
            scratch.disconnect(runtime_id);
            let turn = scratch
                .state
                .into_inner()
                .map_err(|_| "Harness joined candidate is unavailable")?
                .turns
                .pop_front()
                .ok_or("Harness joined candidate is unavailable")?;
            candidates.push(HarnessJoinedCandidate {
                key: lease.key,
                expected_state_revision: lease.state_revision,
                candidate: encode(&turn)?,
            });
            published.push(turn);
        }
        let result = db
            .record_harness_runtime_join(
                &owner,
                &HarnessJoinEvidence {
                    proof_id: uuid::Uuid::now_v7().to_string(),
                    authority_revoked: true,
                    child_terminal: true,
                    host_jobs_joined: true,
                    candidates,
                },
                now_ms(),
            )
            .map_err(|error| error.to_string())?;
        for turn in published {
            let id = turn.public.id.clone();
            if let Some(current) = state
                .turns
                .iter_mut()
                .find(|current| current.public.id == id)
            {
                *current = turn;
            }
            if let Some(cursor) = state.leases.get_mut(&id) {
                if result.released_lease_ids.contains(&cursor.key.lease_id) {
                    cursor.released = true;
                    let key = SessionKey::new(runtime_id, &cursor.key.target.sdk_session_id)?;
                    state.reservations.remove(&key);
                }
            }
        }
        state.runtime_owners.remove(runtime_id);
        Ok(())
    }
}
