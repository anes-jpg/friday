//! Native scheduling receipts and the shared Harness session lease.
//!
//! Every mutation is synchronous and commits before its caller may publish a
//! reducer candidate or send an RPC. The existing turn tracker owns reduction;
//! this store deliberately does not interpret SDK events or correlate turns.

use super::db::Database;
use super::dsh_sessions::{create_dsh_session_in_transaction, DshSessionRecord, DshSessionStatus};
use crate::harness_schedule_types::*;
use rusqlite::{params, Connection, OptionalExtension, Transaction, TransactionBehavior};
use serde::{de::DeserializeOwned, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashSet;

type StoreResult<T> = Result<T, HarnessScheduleStoreError>;

fn invalid(message: &str) -> HarnessScheduleStoreError {
    HarnessScheduleStoreError::Invalid(message.into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn database() -> Database {
        let db = Database::open_in_memory().expect("in-memory database");
        db.init_harness_schedule_schema().expect("schedule schema");
        db
    }
    fn context() -> HarnessScheduleContext {
        HarnessScheduleContext {
            runtime_config: None,
            project_id: None,
            root: None,
            profile: "sdk".into(),
            provider: "profile:fixture".into(),
            model: "vendor/model".into(),
            provider_fingerprint: "a".repeat(64),
        }
    }
    fn create() -> HarnessSessionCreateSpec {
        HarnessSessionCreateSpec {
            context: context(),
            agent_preset: None,
        }
    }
    fn definition(destination: HarnessDestination) -> HarnessScheduleDefinition {
        HarnessScheduleDefinition {
            schema_version: 1,
            title: "Daily research".into(),
            prompt: "Review the local project".into(),
            timing: HarnessTiming::Every {
                every_seconds: 3600,
            },
            destination,
            planner_identity: "fixture-planner-1".into(),
            normalized_rule: json!({"interval":3600}),
            start_when_idle: true,
            late_policy: HarnessLatePolicy::Coalesce,
        }
    }
    fn save(db: &Database, id: &str, destination: HarnessDestination) -> HarnessScheduleRecord {
        db.save_harness_schedule(&HarnessScheduleSave {
            id: id.into(),
            expected_revision: None,
            definition: definition(destination),
            enabled: true,
            next_due_ms: Some(1000),
            at_ms: 0,
        })
        .expect("save schedule")
    }
    fn manual(record: &HarnessScheduleRecord, at_ms: i64) -> HarnessScheduleClaim {
        HarnessScheduleClaim {
            automation_id: record.id.clone(),
            expected_revision: record.revision,
            expected_last_attempt_id: record.last_attempt_id.clone(),
            trigger: HarnessScheduleTrigger::Manual { request_id: uid() },
            accepted_at_ms: at_ms,
        }
    }
    fn candidate(turn: HarnessTurnState) -> HarnessTurnCandidate {
        HarnessTurnCandidate {
            reducer: HarnessReducerEnvelope {
                schema_version: 1,
                state: json!({"existingReducer":"opaque","turn":turn}),
            },
            metadata: HarnessTurnMetadata {
                turn,
                sdk_message_id: None,
                sdk_turn: None,
                correlation_lost: false,
            },
        }
    }
    fn reservation(run: &HarnessScheduleRun) -> HarnessTurnReservation {
        HarnessTurnReservation {
            key: HarnessSessionLeaseKey {
                lease_id: uid(),
                target: run.target.clone(),
                owner: HarnessRuntimeOwner {
                    runtime_id: "runtime-1".into(),
                    host_generation: "generation-1".into(),
                },
                friday_turn_id: uid(),
                operation: HarnessTurnOperation::Prompt,
            },
            origin: HarnessTurnOrigin::Schedule,
            attempts: vec![run.key.clone()],
            candidate: candidate(HarnessTurnState::Submitting),
            at_ms: run.accepted_at_ms,
        }
    }
    fn claim(db: &Database, id: &str) -> HarnessScheduleRun {
        let record = save(db, id, HarnessDestination::NewOnce { create: create() });
        db.claim_harness_schedule(&manual(&record, 1000))
            .expect("claim")
            .runs
            .remove(0)
    }
    fn commit(
        db: &Database,
        lease: &HarnessSessionLease,
        mutation: HarnessTurnMutation,
        turn: HarnessTurnState,
    ) -> HarnessTurnCommitResult {
        db.commit_harness_turn(&HarnessTurnCommit {
            key: lease.key.clone(),
            expected_state_revision: lease.state_revision,
            mutation,
            candidate: candidate(turn),
            at_ms: lease.updated_at_ms + 1,
        })
        .expect("commit reducer")
    }
    fn current(db: &Database, lease: &HarnessSessionLease) -> HarnessSessionLease {
        db.get_harness_session_lease(&lease.key.lease_id)
            .unwrap()
            .unwrap()
    }
    fn prewire_end(db: &Database, run: &HarnessScheduleRun) {
        let lease = db.reserve_harness_turn(&reservation(run)).unwrap();
        commit(
            db,
            &lease,
            HarnessTurnMutation::ProvenPrewireFailure {
                code: "fixture_prewire".into(),
            },
            HarnessTurnState::Failed,
        );
    }
    fn existing_target(db: &Database) -> HarnessSessionTarget {
        let tx = Transaction::new_unchecked(&db.conn, TransactionBehavior::Immediate).unwrap();
        let target = allocate_target(&tx, &create(), "Existing session", 0).unwrap();
        tx.commit().unwrap();
        target
    }

    fn dispatch_group_fixture(db: &Database) -> Vec<HarnessScheduleRun> {
        let target = existing_target(db);
        let requests: Vec<_> = ["scope-a", "scope-b"].iter().map(|id| {
            let record = save(db,id,HarnessDestination::Session { target: target.clone() });
            HarnessScheduleClaim {
                automation_id: record.id,
                expected_revision: record.revision,
                expected_last_attempt_id: record.last_attempt_id,
                trigger: HarnessScheduleTrigger::Scheduled { decision: HarnessOccurrenceDecision {
                    original_due_ms: 1000, occurrence_at_ms: 1000,
                    next_due_ms: Some(5000), coalesced_count: Some(0),
                } },
                accepted_at_ms: 1000,
            }
        }).collect();
        db.claim_harness_schedule_group(&requests).unwrap().runs
    }

    #[test]
    fn harness_schedule_store_generated_sessions_preserve_full_unicode_titles() {
        for destination in [
            HarnessDestination::NewOnce { create: create() },
            HarnessDestination::New { create: create() },
        ] {
            let db = database();
            let title = "界".repeat(120);
            let mut definition = definition(destination);
            definition.title = title.clone();
            let saved = db.save_harness_schedule(&HarnessScheduleSave {
                id: "unicode-session-title".into(),
                expected_revision: None,
                definition,
                enabled: true,
                next_due_ms: Some(1000),
                at_ms: 0,
            }).expect("Save the accepted 120-unit schedule title");
            let request = manual(&saved, 1000);
            let admitted = db.claim_harness_schedule(&request)
                .expect("Allocate the exact schedule destination");
            let run = admitted.runs.first().expect("One admitted occurrence");
            let session = db.get_dsh_session(&run.target.session_id)
                .expect("Read the generated native session")
                .expect("Generated native session exists");
            assert_eq!(session.name, title);
            assert_eq!(session.name.len(), 360);
            let retry = db.claim_harness_schedule(&request)
                .expect("An exact retry reuses its admitted destination");
            assert!(retry.duplicate);
            assert_eq!(retry.runs, admitted.runs);
            assert_eq!(db.list_dsh_sessions(None, 500).unwrap().len(), 1);
        }
    }

    #[test]
    fn harness_schedule_store_title_limit_counts_utf16_and_preserves_historical_receipts() {
        let db = database();
        let mut definition = definition(HarnessDestination::New { create: create() });
        definition.title = "界".repeat(120);
        assert_eq!(definition.title.len(),360);
        let record = db.save_harness_schedule(&HarnessScheduleSave {
            id: "unicode-title".into(),expected_revision: None,definition: definition.clone(),
            enabled: true,next_due_ms: Some(1000),at_ms: 0,
        }).unwrap();
        definition.title.push('界');
        assert!(db.save_harness_schedule(&HarnessScheduleSave {
            id: "too-long-title".into(),expected_revision: None,definition,
            enabled: true,next_due_ms: Some(1000),at_ms: 0,
        }).is_err());
        // Simulate a pre-upgrade admitted immutable receipt. New-save limits
        // must not make its exact getter/manual retry unreadable or replay it.
        let request = manual(&record,1000);
        let mut historical = db.claim_harness_schedule(&request).unwrap().runs.remove(0);
        historical.definition.title = "界".repeat(121);
        historical.key.snapshot_sha256 = digest(&encode(&historical.definition).unwrap());
        db.conn.execute("UPDATE harness_schedule_runs SET snapshot_sha256=?1,run_json=?2 WHERE attempt_id=?3",params![historical.key.snapshot_sha256,encode(&historical).unwrap(),historical.key.attempt_id]).unwrap();
        assert_eq!(db.get_harness_schedule_attempt(&historical.key).unwrap(),historical);
        let duplicate = db.claim_harness_schedule(&request).unwrap();
        assert!(duplicate.duplicate);
        assert_eq!(duplicate.runs,vec![historical]);
        assert_eq!(db.list_dsh_sessions(None,500).unwrap().len(),1);
    }

    #[test]
    fn harness_schedule_store_direct_manual_retry_preserves_legacy_digest_receipts() {
        let db = database();
        let record = save(&db,"legacy-manual",HarnessDestination::New { create: create() });
        let original = manual(&record,1000);
        let first = db.claim_harness_schedule(&original).unwrap().runs.remove(0);
        let legacy_hash = digest(&encode(&(original.expected_revision,&original.expected_last_attempt_id,&original.trigger)).unwrap());
        db.conn.execute("UPDATE harness_schedule_runs SET request_sha256=?1 WHERE attempt_id=?2",params![legacy_hash,first.key.attempt_id]).unwrap();
        db.request_harness_schedule_stop(&first.key,1001).unwrap();
        let later = db.claim_harness_manual_request(&record.id,record.revision,&uid(),70_000).unwrap().runs.remove(0);
        let mut retry = original;
        retry.expected_last_attempt_id = Some(later.key.attempt_id);
        retry.accepted_at_ms = 70_001;
        let duplicate = db.claim_harness_schedule(&retry).unwrap();
        assert!(duplicate.duplicate);
        assert_eq!(duplicate.runs[0].key,first.key);
        assert_eq!(db.list_dsh_sessions(None,500).unwrap().len(),2);
        let retained: String = db.conn.query_row("SELECT request_sha256 FROM harness_schedule_runs WHERE attempt_id=?1",params![first.key.attempt_id],|row| row.get(0)).unwrap();
        assert_eq!(retained,legacy_hash);
        retry.accepted_at_ms = -1;
        assert!(db.claim_harness_schedule(&retry).is_err());
    }

    #[test]
    fn harness_schedule_store_due_scan_passes_invalid_only_pages_and_reserves_healthy_tail() {
        let db = database();
        for index in 0..10 {
            let id = format!("a-invalid-{index}");
            save(&db,&id,HarnessDestination::NewOnce { create: create() });
            let sql = match index {
                0 => "UPDATE harness_schedule_cursor SET definition_revision=2 WHERE automation_id=?1",
                1 => "UPDATE harness_schedule_cursor SET definition_revision='invalid' WHERE automation_id=?1",
                2 => "UPDATE automations SET revision='invalid' WHERE id=?1",
                3 => "UPDATE automations SET action_args='{' WHERE id=?1",
                4 => "UPDATE harness_schedule_cursor SET next_due_ms=-1 WHERE automation_id=?1",
                5 => "UPDATE harness_schedule_cursor SET next_due_ms='invalid' WHERE automation_id=?1",
                6 => "UPDATE harness_schedule_cursor SET destination_generation=0 WHERE automation_id=?1",
                7 => "UPDATE harness_schedule_cursor SET floor_end_ms=-1 WHERE automation_id=?1",
                8 => "UPDATE harness_schedule_cursor SET next_due_ms=1000.5 WHERE automation_id=?1",
                _ => "UPDATE harness_schedule_cursor SET floor_end_ms='invalid' WHERE automation_id=?1",
            };
            db.conn.execute(sql,params![id]).unwrap();
        }
        let healthy = save(&db,"z-healthy",HarnessDestination::NewOnce { create: create() });
        let raw_before: String = db.conn.query_row("SELECT group_concat(automation_id||':'||quote(definition_revision)||':'||quote(next_due_ms)||':'||quote(destination_generation)||':'||quote(floor_end_ms),'|') FROM (SELECT * FROM harness_schedule_cursor ORDER BY automation_id)",[],|row| row.get(0)).unwrap();
        let first = db.list_due_harness_schedules(1000,None,2).unwrap();
        assert!(first.items.is_empty());
        assert_eq!(first.diagnostics.len(),2);
        assert!(first.next.is_some());
        let mut next = first.next;
        let mut diagnostics = first.diagnostics;
        let mut records = Vec::new();
        let mut pages = 1;
        while let Some(cursor) = next {
            let page = db.list_due_harness_schedules(1000,Some(&cursor),2).unwrap();
            diagnostics.extend(page.diagnostics);
            records.extend(page.items);
            next = page.next;
            pages += 1;
            assert!(pages <= 6,"invalid cursor pages did not advance");
        }
        assert_eq!(diagnostics.len(),10);
        assert_eq!(diagnostics.iter().map(|item| &item.cursor.automation_id).collect::<HashSet<_>>().len(),10);
        assert!(diagnostics.iter().any(|item| item.code == "definition_revision_mismatch"));
        assert!(diagnostics.iter().any(|item| item.code == "invalid_due_cursor"));
        assert_eq!(records,vec![healthy.clone()]);
        assert!(db.list_dsh_sessions(None,500).unwrap().is_empty());
        let raw_after: String = db.conn.query_row("SELECT group_concat(automation_id||':'||quote(definition_revision)||':'||quote(next_due_ms)||':'||quote(destination_generation)||':'||quote(floor_end_ms),'|') FROM (SELECT * FROM harness_schedule_cursor ORDER BY automation_id)",[],|row| row.get(0)).unwrap();
        assert_eq!(raw_after,raw_before,"scan repaired or rebound a bad cursor");
        let run = db.claim_harness_schedule(&HarnessScheduleClaim {
            automation_id: healthy.id,expected_revision: healthy.revision,expected_last_attempt_id: healthy.last_attempt_id,
            trigger: HarnessScheduleTrigger::Scheduled { decision: HarnessOccurrenceDecision {
                original_due_ms: 1000,occurrence_at_ms: 1000,next_due_ms: Some(5000),coalesced_count: Some(0),
            } },accepted_at_ms: 1000,
        }).unwrap().runs.remove(0);
        let lease = db.reserve_harness_turn(&reservation(&run)).unwrap();
        assert_eq!(db.get_harness_schedule_attempt(&run.key).unwrap().lease_id,Some(lease.key.lease_id));
        assert_eq!(db.list_dsh_sessions(None,500).unwrap().len(),1);
    }

    #[test]
    fn harness_schedule_store_recovery_retains_unleased_legacy_group_and_settles_independent_scope() {
        let db = database();
        let legacy = dispatch_group_fixture(&db);
        let healthy = claim(&db,"healthy-unleased");
        db.conn.execute("DELETE FROM harness_schedule_group_proofs WHERE group_id=?1",params![legacy[0].delivery_group_id]).unwrap();
        let report = db.recover_harness_schedule_runs("upgrade-unleased",2000).unwrap();
        assert_eq!(report.interrupted_attempt_ids,vec![healthy.key.attempt_id.clone()]);
        for original in &legacy {
            assert_eq!(db.get_harness_schedule_attempt(&original.key).unwrap(),*original);
            let record = db.get_harness_schedule(&original.key.automation_id).unwrap().unwrap();
            assert_eq!(record.active_attempt_id.as_ref(),Some(&original.key.attempt_id));
            let unresolved: bool = db.conn.query_row("SELECT unresolved FROM harness_schedule_runs WHERE attempt_id=?1",params![original.key.attempt_id],|row| row.get(0)).unwrap();
            assert!(unresolved);
        }
        assert!(db.get_harness_schedule(&healthy.key.automation_id).unwrap().unwrap().active_attempt_id.is_none());
        assert_eq!(db.pending_harness_schedule_outputs(100).unwrap().len(),1);
        let diagnostics = db.harness_schedule_integrity_diagnostics(10).unwrap();
        assert_eq!(diagnostics.len(),1);
        assert_eq!(diagnostics[0].scope_id,integrity_scope("group",legacy[0].delivery_group_id.as_ref().unwrap()));
        assert_eq!(diagnostics[0].code,"unverifiable_attempt_scope");
        assert!(db.recover_harness_schedule_runs("upgrade-unleased-again",2001).unwrap().interrupted_attempt_ids.is_empty());
        assert_eq!(db.get_harness_schedule_attempt(&legacy[0].key).unwrap(),legacy[0]);
    }

    #[test]
    fn harness_schedule_store_recovery_quarantines_leased_legacy_group_without_releasing_ownership() {
        let db = database();
        let legacy = dispatch_group_fixture(&db);
        let mut request = reservation(&legacy[0]);
        request.attempts = legacy.iter().map(|run| run.key.clone()).collect();
        let lease = db.reserve_harness_turn(&request).unwrap();
        let retained: Vec<_> = legacy.iter().map(|run| db.get_harness_schedule_attempt(&run.key).unwrap()).collect();
        let healthy = claim(&db,"healthy-leased");
        let healthy_lease = db.reserve_harness_turn(&reservation(&healthy)).unwrap();
        db.conn.execute("DELETE FROM harness_schedule_group_proofs WHERE group_id=?1",params![legacy[0].delivery_group_id]).unwrap();
        let report = db.recover_harness_schedule_runs("upgrade-leased",2000).unwrap();
        assert_eq!(report.quarantined_lease_ids,vec![lease.key.lease_id.clone()]);
        assert_eq!(report.released_prewire_lease_ids,vec![healthy_lease.key.lease_id]);
        assert_eq!(report.interrupted_attempt_ids,vec![healthy.key.attempt_id]);
        let quarantined = db.get_harness_session_lease(&lease.key.lease_id).unwrap().unwrap();
        assert_eq!(quarantined.ownership,HarnessLeaseOwnership::Quarantined);
        assert_eq!(quarantined.delivery,HarnessDeliveryState::Uncertain);
        assert_eq!(quarantined.code.as_deref(),Some("unverifiable_attempt_scope"));
        assert_eq!(quarantined.state_revision,lease.state_revision+1);
        assert_eq!(quarantined.key,lease.key);
        assert_eq!(quarantined.attempts,lease.attempts);
        for original in &retained {
            assert_eq!(db.get_harness_schedule_attempt(&original.key).unwrap(),*original);
            assert_eq!(db.get_harness_schedule(&original.key.automation_id).unwrap().unwrap().active_attempt_id.as_ref(),Some(&original.key.attempt_id));
        }
        let mut replacement = reservation(&legacy[0]);
        replacement.origin = HarnessTurnOrigin::Interactive;
        replacement.attempts.clear();
        assert!(db.reserve_harness_turn(&replacement).is_err());
        let diagnostics = db.harness_schedule_integrity_diagnostics(10).unwrap();
        assert_eq!(diagnostics.len(),1);
        assert_eq!(diagnostics[0].scope_id,integrity_scope("lease",&lease.key.lease_id));
        assert_eq!(diagnostics[0].code,"unverifiable_attempt_scope");
    }

    #[test]
    fn harness_schedule_store_recovery_skips_corrupt_group_and_lease_receipts_without_starving_healthy_scope() {
        let db = database();
        let group = dispatch_group_fixture(&db);
        let leased_run = claim(&db,"corrupt-lease");
        let lease = db.reserve_harness_turn(&reservation(&leased_run)).unwrap();
        let healthy = claim(&db,"healthy-after-corruption");
        db.conn.execute("UPDATE harness_schedule_runs SET run_json='{' WHERE attempt_id=?1",params![group[0].key.attempt_id]).unwrap();
        db.conn.execute("UPDATE harness_turn_leases SET lease_json='{' WHERE lease_id=?1",params![lease.key.lease_id]).unwrap();
        let report = db.recover_harness_schedule_runs("corrupt-receipts",2000).unwrap();
        assert_eq!(report.interrupted_attempt_ids,vec![healthy.key.attempt_id]);
        assert!(report.released_prewire_lease_ids.is_empty());
        assert_eq!(db.get_harness_schedule_attempt(&group[1].key).unwrap(),group[1]);
        for run in [&group[0],&group[1],&leased_run] {
            assert_eq!(db.get_harness_schedule(&run.key.automation_id).unwrap().unwrap().active_attempt_id.as_ref(),Some(&run.key.attempt_id));
        }
        let ownership: String = db.conn.query_row("SELECT ownership FROM harness_turn_leases WHERE lease_id=?1",params![lease.key.lease_id],|row| row.get(0)).unwrap();
        assert_eq!(ownership,encode(&lease.ownership).unwrap());
        let diagnostics = db.harness_schedule_integrity_diagnostics(10).unwrap();
        assert_eq!(diagnostics.len(),2);
        assert!(diagnostics.iter().any(|item| item.code == "lease_receipt_unreadable"));
        assert!(diagnostics.iter().any(|item| ["occurrence_receipt_unreadable","unverifiable_attempt_scope"].contains(&item.code.as_str())));
    }

    #[test]
    fn harness_schedule_store_recovery_propagates_diagnostic_storage_failure_atomically() {
        let db = database();
        let group = dispatch_group_fixture(&db);
        let healthy = claim(&db,"healthy-rollback");
        db.conn.execute("DELETE FROM harness_schedule_group_proofs",[]).unwrap();
        db.conn.execute_batch("CREATE TRIGGER fail_integrity_diagnostic BEFORE INSERT ON harness_schedule_integrity_diagnostics BEGIN SELECT RAISE(ABORT,'fixture diagnostic write failure'); END;").unwrap();
        assert!(matches!(db.recover_harness_schedule_runs("write-failure",2000),Err(HarnessScheduleStoreError::Storage(_))));
        assert_eq!(db.get_harness_schedule_attempt(&healthy.key).unwrap(),healthy);
        assert_eq!(db.get_harness_schedule_attempt(&group[0].key).unwrap(),group[0]);
        assert!(db.pending_harness_schedule_outputs(100).unwrap().is_empty());
    }

    #[test]
    fn harness_schedule_store_frontend_manual_retry_survives_terminal_edit_delete_and_prune() {
        let db = database();
        let record = save(&db,"stable-manual",HarnessDestination::New { create: create() });
        let request = uid();
        let first = db.claim_harness_manual_request(&record.id,record.revision,&request,1000).unwrap();
        assert!(db.claim_harness_manual_request(&record.id,record.revision,&request,1001).unwrap().duplicate);
        db.request_harness_schedule_stop(&first.runs[0].key,1002).unwrap();
        let paused = db.set_harness_schedule_enabled(&record.id,record.revision,false).unwrap();
        let mut changed = paused.definition.clone();
        changed.prompt = "Edited after admission".into();
        let edited = db.save_harness_schedule(&HarnessScheduleSave {
            id: record.id.clone(), expected_revision: Some(paused.revision), definition: changed,
            enabled: false, next_due_ms: paused.next_due_ms, at_ms: 1003,
        }).unwrap();
        let duplicate = db.claim_harness_manual_request(&record.id,record.revision,&request,1004).unwrap();
        assert!(duplicate.duplicate);
        assert_eq!(duplicate.runs[0].key,first.runs[0].key);
        assert_eq!(duplicate.runs[0].definition,record.definition);
        assert!(db.claim_harness_manual_request(&record.id,edited.revision,&request,1004).is_err());
        assert!(db.delete_harness_schedule(&record.id,edited.revision).unwrap());
        assert!(db.get_harness_manual_request(&record.id,record.revision,&request).unwrap().unwrap().duplicate);
        assert_eq!(db.list_dsh_sessions(None,500).unwrap().len(),1);
        db.record_harness_schedule_output(&first.runs[0].key,true,None,1005).unwrap();
        assert_eq!(db.prune_harness_schedule_history(200_000_000,HarnessHistoryRetention { days: 1, records_per_schedule: 1 }).unwrap(),1);
        let error = db.claim_harness_manual_request(&record.id,record.revision,&request,200_000_001).unwrap_err();
        assert!(error.to_string().contains("pruned"));
        assert_eq!(db.list_dsh_sessions(None,500).unwrap().len(),1);
    }

    #[test]
    fn harness_schedule_store_manual_wrapper_derives_retained_last_and_restart_is_not_replay() {
        let db = database();
        let record = save(&db,"manual-restart",HarnessDestination::New { create: create() });
        let request = uid();
        let first = db.claim_harness_manual_request(&record.id,1,&request,1000).unwrap().runs.remove(0);
        db.recover_harness_schedule_runs("fixture-restart",1001).unwrap();
        let duplicate = db.claim_harness_manual_request(&record.id,1,&request,1002).unwrap();
        assert!(duplicate.duplicate);
        assert_eq!(duplicate.runs[0].key,first.key);
        assert_eq!(duplicate.runs[0].turn,HarnessTurnState::Interrupted);
        let next = db.claim_harness_manual_request(&record.id,1,&uid(),70_000).unwrap().runs.remove(0);
        assert_ne!(next.key,first.key);
        assert_eq!(db.get_harness_schedule(&record.id).unwrap().unwrap().last_attempt_id,Some(next.key.attempt_id));
        let mut direct = manual(&record,70_001);
        direct.trigger = HarnessScheduleTrigger::Manual { request_id: request };
        direct.expected_last_attempt_id = Some("later-display-pointer".into());
        assert!(db.claim_harness_schedule(&direct).unwrap().duplicate);
    }

    #[test]
    fn harness_schedule_store_due_keyset_passes_blocked_first_500_without_allocating() {
        let db = database();
        for index in 0..621 {
            let record = save(&db,&format!("due-{index:04}"),HarnessDestination::NewOnce { create: create() });
            if index < 500 { assert!(db.set_harness_schedule_blocked(&record,Some("runtime_unavailable")).unwrap()); }
        }
        let mut cursor = None;
        let mut ids = Vec::new();
        loop {
            let page = db.list_due_harness_schedules(1000,cursor.as_ref(),137).unwrap();
            ids.extend(page.items.into_iter().map(|record| record.id));
            match page.next { Some(next) => cursor = Some(next), None => break }
        }
        assert_eq!(ids.len(),621);
        assert_eq!(ids.iter().collect::<HashSet<_>>().len(),621);
        assert_eq!(ids.last().map(String::as_str),Some("due-0620"));
        assert!(db.list_dsh_sessions(None,500).unwrap().is_empty());
        let record = db.get_harness_schedule("due-0000").unwrap().unwrap();
        db.set_harness_schedule_enabled(&record.id,record.revision,false).unwrap();
        assert!(!db.set_harness_schedule_blocked(&record,None).unwrap());
        assert!(db.set_harness_schedule_blocked(&record,Some("secret=do-not-store")).is_err());
    }

    #[test]
    fn harness_schedule_store_effective_target_is_allocation_free_and_checks_generation_and_archive() {
        let db = database();
        let record = save(&db,"lookup",HarnessDestination::NewOnce { create: create() });
        assert_eq!(db.effective_harness_schedule_target(&record.id,1,1).unwrap(),None);
        assert!(db.list_dsh_sessions(None,500).unwrap().is_empty());
        let run = db.claim_harness_manual_request(&record.id,1,&uid(),1000).unwrap().runs.remove(0);
        assert_eq!(db.effective_harness_schedule_target(&record.id,1,1).unwrap(),Some(run.target.clone()));
        assert!(db.effective_harness_schedule_target(&record.id,1,2).is_err());
        assert!(db.effective_harness_schedule_target(&record.id,2,1).is_err());
        db.conn.execute("UPDATE dsh_sessions SET status='archived' WHERE id=?1",params![run.target.session_id]).unwrap();
        assert!(db.effective_harness_schedule_target(&record.id,1,1).is_err());
        assert_eq!(db.list_dsh_sessions(None,500).unwrap().len(),1);
    }

    #[test]
    fn harness_schedule_store_exact_group_rejects_partial_replaced_and_pruned_members() {
        let db = database();
        let runs = dispatch_group_fixture(&db);
        assert_eq!(db.get_harness_dispatch_group(&runs[1].key).unwrap(),runs);
        let mut wrong = runs[0].key.clone();
        wrong.snapshot_sha256 = "b".repeat(64);
        assert!(db.get_harness_schedule_attempt(&wrong).is_err());
        db.conn.execute("DELETE FROM harness_schedule_delivery_group_members WHERE attempt_id=?1",params![runs[1].key.attempt_id]).unwrap();
        assert!(db.get_harness_dispatch_group(&runs[0].key).is_err());
        db.conn.execute("INSERT INTO harness_schedule_delivery_group_members(group_id,attempt_id) VALUES(?1,?2)",params![runs[0].delivery_group_id,"replacement"]).unwrap();
        assert!(db.get_harness_dispatch_group(&runs[0].key).is_err());
        db.conn.execute("DELETE FROM harness_schedule_delivery_group_members WHERE attempt_id='replacement'",[]).unwrap();
        db.conn.execute("INSERT INTO harness_schedule_delivery_group_members(group_id,attempt_id) VALUES(?1,?2)",params![runs[0].delivery_group_id,runs[1].key.attempt_id]).unwrap();
        db.conn.execute("UPDATE harness_schedule_runs SET run_json=NULL WHERE attempt_id=?1",params![runs[1].key.attempt_id]).unwrap();
        assert!(db.get_harness_dispatch_group(&runs[0].key).is_err());
    }

    #[test]
    fn harness_schedule_store_exact_group_refuses_unverifiable_legacy_proof() {
        let db = database();
        let runs = dispatch_group_fixture(&db);
        db.conn.execute("DELETE FROM harness_schedule_group_proofs",[]).unwrap();
        assert!(db.get_harness_dispatch_group(&runs[0].key).is_err());
        let mut request = reservation(&runs[0]);
        request.attempts = runs.iter().map(|run| run.key.clone()).collect();
        assert!(db.reserve_harness_turn(&request).is_err());
        assert!(db.get_harness_schedule_attempt(&runs[0].key).unwrap().lease_id.is_none());
    }

    #[test]
    fn harness_schedule_store_framing_receipt_is_exact_immutable_and_precedes_rpc() {
        let db = database();
        let runs = dispatch_group_fixture(&db);
        let keys: Vec<_> = runs.iter().map(|run| run.key.clone()).collect();
        assert!(db.bind_harness_dispatch_frame(&keys[..1],"upstream-framing-v1",&"a".repeat(64)).is_err());
        db.bind_harness_dispatch_frame(&keys,"upstream-framing-v1",&"a".repeat(64)).unwrap();
        db.bind_harness_dispatch_frame(&keys,"upstream-framing-v1",&"a".repeat(64)).unwrap();
        assert!(db.bind_harness_dispatch_frame(&keys,"upstream-framing-v2",&"a".repeat(64)).is_err());
        assert!(db.bind_harness_dispatch_frame(&keys,"upstream-framing-v1",&"b".repeat(64)).is_err());
        let run = claim(&db,"frame-single");
        let lease = db.reserve_harness_turn(&reservation(&run)).unwrap();
        let lease = commit(&db,&lease,HarnessTurnMutation::BeforeRpc { stage: HarnessRpcStage::WorkingDirectory,rpc_request_id: 1 },HarnessTurnState::Submitting);
        assert_eq!(lease.disposition,HarnessCommitDisposition::KeepOwned);
        assert!(db.bind_harness_dispatch_frame(&[run.key],"upstream-framing-v1",&"a".repeat(64)).is_err());
    }

    #[test]
    fn harness_schedule_store_prewire_settlement_is_complete_atomic_and_not_cancellation() {
        let db = database();
        let runs = dispatch_group_fixture(&db);
        let keys: Vec<_> = runs.iter().map(|run| run.key.clone()).collect();
        assert!(db.settle_harness_claim_before_reservation(&keys[..1],"runtime_changed",1001).is_err());
        db.conn.execute_batch("CREATE TRIGGER fail_scope BEFORE UPDATE ON harness_schedule_runs WHEN OLD.automation_id='scope-b' BEGIN SELECT RAISE(ABORT,'fixture settlement failure'); END;").unwrap();
        assert!(db.settle_harness_claim_before_reservation(&keys,"runtime_changed",1001).is_err());
        assert_eq!(db.get_harness_dispatch_group(&keys[0]).unwrap(),runs);
        assert!(db.pending_harness_schedule_outputs(100).unwrap().is_empty());
        db.conn.execute_batch("DROP TRIGGER fail_scope").unwrap();
        let settled = db.settle_harness_claim_before_reservation(&keys,"runtime_changed",1002).unwrap();
        for run in settled {
            assert_eq!(run.turn,HarnessTurnState::Failed);
            assert_eq!(run.cleanup,HarnessCleanupState::Joined);
            assert!(run.stop_requested_at_ms.is_none());
            let record = db.get_harness_schedule(&run.key.automation_id).unwrap().unwrap();
            assert!(record.active_attempt_id.is_none());
            assert_eq!(record.next_due_ms,Some(5000));
            assert_eq!(record.floor_end_ms,Some(61_000));
        }
        assert_eq!(db.pending_harness_schedule_outputs(100).unwrap().len(),2);
    }

    #[test]
    fn harness_schedule_store_prewire_settlement_defers_if_reservation_won() {
        let db = database();
        let run = claim(&db,"reservation-wins");
        let lease = db.reserve_harness_turn(&reservation(&run)).unwrap();
        assert!(db.settle_harness_claim_before_reservation(&[run.key.clone()],"runtime_changed",1001).is_err());
        assert_eq!(db.get_harness_schedule_attempt(&run.key).unwrap().lease_id,Some(lease.key.lease_id));
        assert!(db.pending_harness_schedule_outputs(100).unwrap().is_empty());
    }

    #[test]
    fn harness_schedule_store_bulk_pause_retains_cursor_and_allows_exact_lease_and_recovery_release() {
        let db = database();
        let leased = claim(&db,"paused-lease");
        let lease = db.reserve_harness_turn(&reservation(&leased)).unwrap();
        let unleased = claim(&db,"paused-unleased");
        let stopped = claim(&db,"paused-stop");
        assert_eq!(db.pause_all_harness_schedules(1001).unwrap(),3);
        assert_eq!(db.pause_all_harness_schedules(1002).unwrap(),0);
        for run in [&leased,&unleased,&stopped] {
            let paused = db.get_harness_schedule(&run.key.automation_id).unwrap().unwrap();
            assert_eq!(paused.revision,2);
            assert!(!paused.enabled);
            assert_eq!(paused.next_due_ms,Some(1000));
            assert_eq!(paused.active_attempt_id.as_ref(),Some(&run.key.attempt_id));
        }
        commit(&db,&lease,HarnessTurnMutation::ProvenPrewireFailure { code: "fixture_prewire".into() },HarnessTurnState::Failed);
        db.request_harness_schedule_stop(&stopped.key,1003).unwrap();
        db.recover_harness_schedule_runs("fixture-restart",1004).unwrap();
        for run in [&leased,&unleased,&stopped] {
            let saved = db.get_harness_schedule(&run.key.automation_id).unwrap().unwrap();
            assert!(saved.active_attempt_id.is_none());
            assert_eq!(saved.last_attempt_id,Some(run.key.attempt_id.clone()));
            assert_eq!(saved.next_due_ms,Some(1000));
            assert_eq!(saved.destination_generation,1);
        }
    }

    #[test]
    fn harness_schedule_store_finalizer_refuses_unknown_revision_definition_generation_or_new_pointer() {
        for corruption in ["revision","definition","generation","pointer","retained"] {
            let db = database();
            let run = claim(&db,"guarded-finalizer");
            let lease = db.reserve_harness_turn(&reservation(&run)).unwrap();
            db.pause_all_harness_schedules(1001).unwrap();
            match corruption {
                "revision" => {
                    db.conn.execute("UPDATE automations SET revision=3 WHERE id=?1",params![run.key.automation_id]).unwrap();
                    db.conn.execute("UPDATE harness_schedule_cursor SET definition_revision=3 WHERE automation_id=?1",params![run.key.automation_id]).unwrap();
                }
                "definition" => {
                    let mut definition = run.definition.clone(); definition.prompt = "Unexpected replacement".into();
                    db.conn.execute("UPDATE automations SET action_args=?1 WHERE id=?2",params![encode(&definition).unwrap(),run.key.automation_id]).unwrap();
                }
                "generation" => { db.conn.execute("UPDATE harness_schedule_cursor SET destination_generation=2 WHERE automation_id=?1",params![run.key.automation_id]).unwrap(); }
                "pointer" => { db.conn.execute("UPDATE automations SET active_attempt_id='newer-attempt' WHERE id=?1",params![run.key.automation_id]).unwrap(); }
                "retained" => { db.conn.execute("UPDATE automations SET last_attempt_id='newer-attempt' WHERE id=?1",params![run.key.automation_id]).unwrap(); }
                _ => unreachable!(),
            }
            commit(&db,&lease,HarnessTurnMutation::ProvenPrewireFailure { code: "fixture_prewire".into() },HarnessTurnState::Failed);
            assert!(db.get_harness_schedule(&run.key.automation_id).unwrap().unwrap().active_attempt_id.is_some(),"{corruption}");
        }
    }

    #[test]
    fn harness_schedule_store_bulk_pause_rolls_back_on_cursor_failure() {
        let db = database();
        let run = claim(&db,"pause-rollback");
        let before = db.get_harness_schedule(&run.key.automation_id).unwrap().unwrap();
        db.conn.execute_batch("CREATE TRIGGER fail_pause BEFORE UPDATE ON harness_schedule_cursor BEGIN SELECT RAISE(ABORT,'fixture pause failure'); END;").unwrap();
        assert!(db.pause_all_harness_schedules(1001).is_err());
        assert_eq!(db.get_harness_schedule(&run.key.automation_id).unwrap().unwrap(),before);
        let proofs: i64 = db.conn.query_row("SELECT COUNT(*) FROM harness_schedule_pause_proofs",[],|row| row.get(0)).unwrap();
        assert_eq!(proofs,0);
    }

    #[test]
    fn harness_schedule_store_group_recovery_and_paused_prewire_settlement_keep_complete_scope() {
        let db = database();
        let runs = dispatch_group_fixture(&db);
        assert_eq!(db.pause_all_harness_schedules(1001).unwrap(),2);
        let report = db.recover_harness_schedule_runs("group-restart",1002).unwrap();
        assert_eq!(report.interrupted_attempt_ids.len(),2);
        for run in &runs {
            assert!(db.get_harness_schedule(&run.key.automation_id).unwrap().unwrap().active_attempt_id.is_none());
        }
        let db = database();
        let runs = dispatch_group_fixture(&db);
        let keys: Vec<_> = runs.iter().map(|run| run.key.clone()).collect();
        db.pause_all_harness_schedules(1001).unwrap();
        db.settle_harness_claim_before_reservation(&keys,"admission_epoch_changed",1002).unwrap();
        for run in &runs {
            let record = db.get_harness_schedule(&run.key.automation_id).unwrap().unwrap();
            assert!(record.active_attempt_id.is_none());
            assert!(!record.enabled);
            assert_eq!(record.revision,2);
        }
    }

    #[test]
    fn harness_schedule_store_save_is_allocation_free_and_revisioned() {
        let db = database();
        let mut record = save(
            &db,
            "save",
            HarnessDestination::NewOnce { create: create() },
        );
        assert!(db.list_dsh_sessions(None, 500).unwrap().is_empty());
        let original = record.definition.clone();
        record.definition.prompt = "Changed prompt".into();
        let saved = db
            .save_harness_schedule(&HarnessScheduleSave {
                id: record.id.clone(),
                expected_revision: Some(1),
                definition: record.definition,
                enabled: false,
                next_due_ms: Some(2000),
                at_ms: 5,
            })
            .unwrap();
        assert_eq!(saved.revision, 2);
        assert_eq!(saved.destination_generation, 1);
        assert!(db
            .save_harness_schedule(&HarnessScheduleSave {
                id: record.id,
                expected_revision: Some(1),
                definition: original,
                enabled: true,
                next_due_ms: Some(1000),
                at_ms: 6
            })
            .is_err());
        assert!(db.list_dsh_sessions(None, 500).unwrap().is_empty());
    }

    #[test]
    fn harness_schedule_store_manual_idempotency_preserves_paused_cursor() {
        let db = database();
        let record = save(&db, "manual", HarnessDestination::New { create: create() });
        let record = db
            .set_harness_schedule_enabled(&record.id, record.revision, false)
            .unwrap();
        let request = manual(&record, 1000);
        let first = db.claim_harness_schedule(&request).unwrap();
        let second = db.claim_harness_schedule(&request).unwrap();
        assert!(second.duplicate);
        assert_eq!(first.runs, second.runs);
        let saved = db.get_harness_schedule(&record.id).unwrap().unwrap();
        assert!(!saved.enabled);
        assert_eq!(saved.next_due_ms, Some(1000));
        let mut changed = request;
        changed.expected_revision += 1;
        assert!(db.claim_harness_schedule(&changed).is_err());
        assert_eq!(db.list_dsh_sessions(None, 500).unwrap().len(), 1);
    }

    #[test]
    fn harness_schedule_store_claim_and_new_session_roll_back_on_receipt_failure() {
        let db = database();
        let record = save(
            &db,
            "rollback",
            HarnessDestination::NewOnce { create: create() },
        );
        db.conn.execute_batch("CREATE TRIGGER fail_harness_run BEFORE INSERT ON harness_schedule_runs BEGIN SELECT RAISE(ABORT,'fixture write failure'); END;").unwrap();
        assert!(db.claim_harness_schedule(&manual(&record, 1000)).is_err());
        assert!(db.list_dsh_sessions(None, 500).unwrap().is_empty());
        let count: i64 = db
            .conn
            .query_row("SELECT COUNT(*) FROM harness_schedule_bindings", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(count, 0);
        assert_eq!(
            db.get_harness_schedule(&record.id).unwrap().unwrap(),
            record
        );
    }

    #[test]
    fn harness_schedule_store_retained_attempt_cas_prevents_aba() {
        let db = database();
        let record = save(&db, "aba", HarnessDestination::New { create: create() });
        let stale = manual(&record, 70_000);
        let run = db
            .claim_harness_schedule(&manual(&record, 1000))
            .unwrap()
            .runs
            .remove(0);
        prewire_end(&db, &run);
        assert!(db.claim_harness_schedule(&stale).is_err());
        let record = db.get_harness_schedule("aba").unwrap().unwrap();
        assert_eq!(record.last_attempt_id, Some(run.key.attempt_id));
        assert!(record.active_attempt_id.is_none());
    }

    #[test]
    fn harness_schedule_store_new_once_reuses_binding_and_explicit_destination_changes_generation()
    {
        let db = database();
        let first = claim(&db, "binding");
        prewire_end(&db, &first);
        let mut record = db.get_harness_schedule("binding").unwrap().unwrap();
        record.definition.title = "Renamed".into();
        let record = db
            .save_harness_schedule(&HarnessScheduleSave {
                id: record.id,
                expected_revision: Some(record.revision),
                definition: record.definition,
                enabled: true,
                next_due_ms: Some(1000),
                at_ms: 5,
            })
            .unwrap();
        let second = db
            .claim_harness_schedule(&manual(&record, 70_000))
            .unwrap()
            .runs
            .remove(0);
        assert_eq!(second.target, first.target);
        prewire_end(&db, &second);
        let mut record = db.get_harness_schedule("binding").unwrap().unwrap();
        record.definition.destination = HarnessDestination::New { create: create() };
        let record = db
            .save_harness_schedule(&HarnessScheduleSave {
                id: record.id,
                expected_revision: Some(record.revision),
                definition: record.definition,
                enabled: true,
                next_due_ms: Some(1000),
                at_ms: 80_000,
            })
            .unwrap();
        assert_eq!(record.destination_generation, 2);
        let third = db
            .claim_harness_schedule(&manual(&record, 140_000))
            .unwrap()
            .runs
            .remove(0);
        assert_ne!(third.target.session_id, first.target.session_id);
    }

    #[test]
    fn harness_schedule_store_archived_or_deleted_binding_is_never_replaced() {
        let db = database();
        let first = claim(&db, "archived");
        prewire_end(&db, &first);
        db.conn
            .execute(
                "UPDATE dsh_sessions SET status='archived' WHERE id=?1",
                params![first.target.session_id],
            )
            .unwrap();
        let record = db.get_harness_schedule("archived").unwrap().unwrap();
        assert!(db.claim_harness_schedule(&manual(&record, 70_000)).is_err());
        db.conn
            .execute(
                "DELETE FROM dsh_sessions WHERE id=?1",
                params![first.target.session_id],
            )
            .unwrap();
        assert!(db.claim_harness_schedule(&manual(&record, 70_000)).is_err());
        assert!(db.list_dsh_sessions(None, 500).unwrap().is_empty());
        assert_eq!(
            db.harness_schedule_history(&HarnessHistoryQuery {
                automation_id: record.id,
                limit: 100,
                before: None
            })
            .unwrap()
            .items
            .len(),
            1
        );
    }

    #[test]
    fn harness_schedule_store_scheduled_coalescing_updates_cursor_once_and_enforces_floor() {
        let db = database();
        let record = save(&db, "due", HarnessDestination::New { create: create() });
        let request = HarnessScheduleClaim {
            automation_id: record.id,
            expected_revision: 1,
            expected_last_attempt_id: None,
            trigger: HarnessScheduleTrigger::Scheduled {
                decision: HarnessOccurrenceDecision {
                    original_due_ms: 1000,
                    occurrence_at_ms: 8000,
                    next_due_ms: Some(12_000),
                    coalesced_count: Some(7),
                },
            },
            accepted_at_ms: 10_000,
        };
        let first = db.claim_harness_schedule(&request).unwrap().runs.remove(0);
        prewire_end(&db, &first);
        let record = db.get_harness_schedule("due").unwrap().unwrap();
        assert_eq!(record.next_due_ms, Some(12_000));
        assert_eq!(record.floor_end_ms, Some(70_000));
        assert!(db.claim_harness_schedule(&manual(&record, 60_000)).is_err());
    }

    #[test]
    fn harness_schedule_store_group_claim_rolls_back_every_member_and_shares_one_turn() {
        let db = database();
        let target = existing_target(&db);
        let a = save(
            &db,
            "group-a",
            HarnessDestination::Session {
                target: target.clone(),
            },
        );
        let b = save(&db, "group-b", HarnessDestination::Session { target });
        let scheduled = |record: HarnessScheduleRecord| HarnessScheduleClaim {
            automation_id: record.id,
            expected_revision: record.revision,
            expected_last_attempt_id: None,
            trigger: HarnessScheduleTrigger::Scheduled {
                decision: HarnessOccurrenceDecision {
                    original_due_ms: 1000,
                    occurrence_at_ms: 1000,
                    next_due_ms: Some(5000),
                    coalesced_count: Some(0),
                },
            },
            accepted_at_ms: 1000,
        };
        let a = scheduled(a);
        let mut b = scheduled(b);
        b.expected_revision = 99;
        assert!(db
            .claim_harness_schedule_group(&[a.clone(), b.clone()])
            .is_err());
        assert!(db
            .get_harness_schedule("group-a")
            .unwrap()
            .unwrap()
            .last_attempt_id
            .is_none());
        b.expected_revision = 1;
        let runs = db.claim_harness_schedule_group(&[a, b]).unwrap().runs;
        assert_eq!(runs.len(), 2);
        assert_eq!(runs[0].delivery_group_id, runs[1].delivery_group_id);
        assert!(db.reserve_harness_turn(&reservation(&runs[0])).is_err());
        let mut request = reservation(&runs[0]);
        request.attempts = runs.iter().map(|r| r.key.clone()).collect();
        let lease = db.reserve_harness_turn(&request).unwrap();
        assert_eq!(lease.attempts.len(), 2);
    }

    #[test]
    fn harness_schedule_store_exact_session_identity_and_shared_lease_gate_all_origins() {
        let db = database();
        let run = claim(&db, "shared");
        let lease = db.reserve_harness_turn(&reservation(&run)).unwrap();
        let mut interactive = reservation(&run);
        interactive.origin = HarnessTurnOrigin::Interactive;
        interactive.attempts.clear();
        interactive.key.owner.host_generation = "new-generation".into();
        assert!(db.reserve_harness_turn(&interactive).is_err());
        let mut wrong = lease.key.clone();
        wrong.owner.runtime_id = "other-runtime".into();
        assert!(db
            .commit_harness_turn(&HarnessTurnCommit {
                key: wrong,
                expected_state_revision: 1,
                mutation: HarnessTurnMutation::BeforeRpc {
                    stage: HarnessRpcStage::Prompt,
                    rpc_request_id: 1
                },
                candidate: candidate(HarnessTurnState::Submitting),
                at_ms: 1001
            })
            .is_err());
        assert_eq!(current(&db, &lease).state_revision, 1);
    }

    #[test]
    fn harness_schedule_store_required_marker_failure_keeps_unsubmitted_candidate() {
        let db = database();
        let run = claim(&db, "marker");
        let lease = db.reserve_harness_turn(&reservation(&run)).unwrap();
        db.conn.execute_batch("CREATE TRIGGER fail_harness_lease BEFORE UPDATE ON harness_turn_leases BEGIN SELECT RAISE(ABORT,'fixture marker failure'); END;").unwrap();
        assert!(db
            .commit_harness_turn(&HarnessTurnCommit {
                key: lease.key.clone(),
                expected_state_revision: 1,
                mutation: HarnessTurnMutation::BeforeRpc {
                    stage: HarnessRpcStage::Prompt,
                    rpc_request_id: 7
                },
                candidate: candidate(HarnessTurnState::Submitting),
                at_ms: 1001
            })
            .is_err());
        let saved = current(&db, &lease);
        assert!(!saved.effect_seen);
        assert_eq!(saved.state_revision, 1);
        assert_eq!(saved.stage, None);
    }

    #[test]
    fn harness_schedule_store_working_directory_failure_can_release_but_prompt_marker_cannot() {
        let db = database();
        let run = claim(&db, "cwd");
        let lease = db.reserve_harness_turn(&reservation(&run)).unwrap();
        commit(
            &db,
            &lease,
            HarnessTurnMutation::BeforeRpc {
                stage: HarnessRpcStage::WorkingDirectory,
                rpc_request_id: 1,
            },
            HarnessTurnState::Submitting,
        );
        let lease = current(&db, &lease);
        assert!(!lease.effect_seen);
        assert_eq!(
            commit(
                &db,
                &lease,
                HarnessTurnMutation::ProvenPrewireFailure {
                    code: "cwd_failed".into()
                },
                HarnessTurnState::Failed
            )
            .disposition,
            HarnessCommitDisposition::ReleaseAfterCommit
        );
        let run = claim(&db, "prompt");
        let lease = db.reserve_harness_turn(&reservation(&run)).unwrap();
        commit(
            &db,
            &lease,
            HarnessTurnMutation::BeforeRpc {
                stage: HarnessRpcStage::Prompt,
                rpc_request_id: 2,
            },
            HarnessTurnState::Submitting,
        );
        let lease = current(&db, &lease);
        assert!(db
            .commit_harness_turn(&HarnessTurnCommit {
                key: lease.key.clone(),
                expected_state_revision: lease.state_revision,
                mutation: HarnessTurnMutation::ProvenPrewireFailure {
                    code: "unsafe".into()
                },
                candidate: candidate(HarnessTurnState::Failed),
                at_ms: 1004
            })
            .is_err());
        assert_ne!(
            current(&db, &lease).ownership,
            HarnessLeaseOwnership::Released
        );
    }

    #[test]
    fn harness_schedule_store_source_duplicates_are_idempotent_and_digest_conflicts_quarantine() {
        let db = database();
        let run = claim(&db, "dedupe");
        let lease = db.reserve_harness_turn(&reservation(&run)).unwrap();
        commit(
            &db,
            &lease,
            HarnessTurnMutation::BeforeRpc {
                stage: HarnessRpcStage::Prompt,
                rpc_request_id: 1,
            },
            HarnessTurnState::Submitting,
        );
        let lease = current(&db, &lease);
        let change = HarnessTurnCommit {
            key: lease.key.clone(),
            expected_state_revision: lease.state_revision,
            mutation: HarnessTurnMutation::Observed {
                source_sequence: 3,
                fact_sha256: "a".repeat(64),
            },
            candidate: candidate(HarnessTurnState::Running),
            at_ms: 1002,
        };
        let first = db.commit_harness_turn(&change).unwrap();
        let again = db.commit_harness_turn(&change).unwrap();
        assert!(again.duplicate);
        assert_eq!(first.durable_state_revision, again.durable_state_revision);
        let mut different = change;
        different.mutation = HarnessTurnMutation::Observed {
            source_sequence: 3,
            fact_sha256: "b".repeat(64),
        };
        assert_eq!(
            db.commit_harness_turn(&different).unwrap().disposition,
            HarnessCommitDisposition::Quarantined
        );
        assert!(db
            .get_harness_schedule("dedupe")
            .unwrap()
            .unwrap()
            .active_attempt_id
            .is_some());
    }

    #[test]
    fn harness_schedule_store_terminal_receipt_and_pointer_release_are_atomic() {
        let db = database();
        let run = claim(&db, "terminal");
        let lease = db.reserve_harness_turn(&reservation(&run)).unwrap();
        commit(
            &db,
            &lease,
            HarnessTurnMutation::BeforeRpc {
                stage: HarnessRpcStage::Prompt,
                rpc_request_id: 1,
            },
            HarnessTurnState::Submitting,
        );
        let lease = current(&db, &lease);
        db.conn.execute_batch("CREATE TRIGGER fail_harness_terminal BEFORE UPDATE ON harness_schedule_runs BEGIN SELECT RAISE(ABORT,'fixture terminal failure'); END;").unwrap();
        let change = HarnessTurnCommit {
            key: lease.key.clone(),
            expected_state_revision: lease.state_revision,
            mutation: HarnessTurnMutation::Observed {
                source_sequence: 1,
                fact_sha256: "c".repeat(64),
            },
            candidate: candidate(HarnessTurnState::Completed),
            at_ms: 1003,
        };
        assert!(db.commit_harness_turn(&change).is_err());
        assert_eq!(
            current(&db, &lease).ownership,
            HarnessLeaseOwnership::EffectivePending
        );
        assert!(db
            .get_harness_schedule("terminal")
            .unwrap()
            .unwrap()
            .active_attempt_id
            .is_some());
        db.conn
            .execute_batch("DROP TRIGGER fail_harness_terminal;")
            .unwrap();
        assert_eq!(
            db.commit_harness_turn(&change).unwrap().disposition,
            HarnessCommitDisposition::ReleaseAfterCommit
        );
        assert!(db
            .get_harness_schedule("terminal")
            .unwrap()
            .unwrap()
            .active_attempt_id
            .is_none());
        assert_eq!(
            db.pending_harness_schedule_outputs(100).unwrap()[0].turn,
            HarnessTurnState::Completed
        );
    }

    #[test]
    fn harness_schedule_store_stop_intent_and_disconnect_are_not_join_proof() {
        let db = database();
        let run = claim(&db, "stop");
        let lease = db.reserve_harness_turn(&reservation(&run)).unwrap();
        commit(
            &db,
            &lease,
            HarnessTurnMutation::BeforeRpc {
                stage: HarnessRpcStage::Prompt,
                rpc_request_id: 1,
            },
            HarnessTurnState::Submitting,
        );
        let stop = db.request_harness_schedule_stop(&run.key, 1004).unwrap();
        assert!(stop.runtime_wide);
        let lease = stop.lease.unwrap();
        assert_eq!(lease.ownership, HarnessLeaseOwnership::Stopping);
        let proof = HarnessJoinEvidence {
            proof_id: "join-1".into(),
            authority_revoked: true,
            child_terminal: false,
            host_jobs_joined: true,
            candidates: vec![],
        };
        assert!(db
            .record_harness_runtime_join(&lease.key.owner, &proof, 1005)
            .is_err());
        assert_eq!(
            current(&db, &lease).ownership,
            HarnessLeaseOwnership::Stopping
        );
        let proof = HarnessJoinEvidence {
            child_terminal: true,
            candidates: vec![HarnessJoinedCandidate {
                key: lease.key.clone(),
                expected_state_revision: lease.state_revision,
                candidate: candidate(HarnessTurnState::Interrupted),
            }],
            ..proof
        };
        assert_eq!(
            db.record_harness_runtime_join(&lease.key.owner, &proof, 1006)
                .unwrap()
                .released_lease_ids,
            vec![lease.key.lease_id.clone()]
        );
        assert_eq!(current(&db, &lease).cleanup, HarnessCleanupState::Joined);
    }

    #[test]
    fn harness_schedule_store_restart_quarantines_effective_and_releases_prewire_without_replay() {
        let db = database();
        let a = claim(&db, "restart-a");
        let b = claim(&db, "restart-b");
        let c = claim(&db, "restart-c");
        let pre = db.reserve_harness_turn(&reservation(&a)).unwrap();
        let effective = db.reserve_harness_turn(&reservation(&b)).unwrap();
        commit(
            &db,
            &effective,
            HarnessTurnMutation::BeforeRpc {
                stage: HarnessRpcStage::Prompt,
                rpc_request_id: 1,
            },
            HarnessTurnState::Submitting,
        );
        let report = db.recover_harness_schedule_runs("startup-2", 2000).unwrap();
        assert_eq!(report.released_prewire_lease_ids, vec![pre.key.lease_id]);
        assert_eq!(
            report.quarantined_lease_ids,
            vec![effective.key.lease_id.clone()]
        );
        assert_eq!(report.interrupted_attempt_ids.len(), 2);
        let mut fresh = reservation(&c);
        fresh.origin = HarnessTurnOrigin::Interactive;
        fresh.attempts.clear();
        fresh.key.target = b.target;
        fresh.key.owner.host_generation = "replacement".into();
        assert!(db.reserve_harness_turn(&fresh).is_err());
        assert_eq!(db.list_dsh_sessions(None, 500).unwrap().len(), 3);
    }

    #[test]
    fn harness_schedule_store_history_survives_definition_and_target_deletion_and_notification_retry(
    ) {
        let db = database();
        let run = claim(&db, "history");
        prewire_end(&db, &run);
        db.record_harness_schedule_output(&run.key, false, Some("toast_unavailable"), 2000)
            .unwrap();
        let output = db.pending_harness_schedule_outputs(100).unwrap();
        assert_eq!(output[0].turn, HarnessTurnState::Failed);
        assert_eq!(output[0].notification, HarnessNotificationState::Failed);
        db.record_harness_schedule_output(&run.key, true, None, 3000)
            .unwrap();
        assert!(db.pending_harness_schedule_outputs(100).unwrap().is_empty());
        db.delete_harness_schedule("history", 1).unwrap();
        db.conn
            .execute(
                "DELETE FROM dsh_sessions WHERE id=?1",
                params![run.target.session_id],
            )
            .unwrap();
        let page = db
            .harness_schedule_history(&HarnessHistoryQuery {
                automation_id: "history".into(),
                limit: 100,
                before: None,
            })
            .unwrap();
        assert_eq!(page.items.len(), 1);
        assert_eq!(page.items[0].target, run.target);
        assert_eq!(
            page.items[0].notification,
            HarnessNotificationState::Delivered
        );
    }

    #[test]
    fn harness_schedule_store_pruning_preserves_pending_output_and_manual_identity_tombstones() {
        let db = database();
        let record = save(&db, "prune", HarnessDestination::New { create: create() });
        let request = manual(&record, 1000);
        let run = db.claim_harness_schedule(&request).unwrap().runs.remove(0);
        prewire_end(&db, &run);
        let retention = HarnessHistoryRetention {
            days: 1,
            records_per_schedule: 1,
        };
        assert_eq!(
            db.prune_harness_schedule_history(200_000_000, retention)
                .unwrap(),
            0
        );
        db.record_harness_schedule_output(&run.key, true, None, 2000)
            .unwrap();
        assert_eq!(
            db.prune_harness_schedule_history(200_000_000, retention)
                .unwrap(),
            1
        );
        let page = db
            .harness_schedule_history(&HarnessHistoryQuery {
                automation_id: "prune".into(),
                limit: 100,
                before: None,
            })
            .unwrap();
        assert!(page.items.is_empty());
        assert!(page.earlier_records_pruned);
        assert!(db.claim_harness_schedule(&request).is_err());
        assert_eq!(db.list_dsh_sessions(None, 500).unwrap().len(), 1);
    }
    #[test]
    fn harness_schedule_store_quarantine_and_recovery_preserve_the_native_reducer_candidate() {
        let db = database();
        let run = claim(&db, "opaque");
        let lease = db.reserve_harness_turn(&reservation(&run)).unwrap();
        commit(
            &db,
            &lease,
            HarnessTurnMutation::BeforeRpc {
                stage: HarnessRpcStage::Prompt,
                rpc_request_id: 1,
            },
            HarnessTurnState::Submitting,
        );
        let before = current(&db, &lease);
        commit(
            &db,
            &before,
            HarnessTurnMutation::SubmissionUncertain {
                code: "rpc_lost".into(),
            },
            HarnessTurnState::Submitting,
        );
        let uncertain = current(&db, &lease);
        assert_eq!(uncertain.metadata, before.metadata);
        assert_eq!(uncertain.reducer, before.reducer);
        db.recover_harness_schedule_runs("restart", 2000).unwrap();
        let recovered = current(&db, &lease);
        assert_eq!(recovered.metadata, before.metadata);
        assert_eq!(recovered.reducer, before.reducer);
        assert_eq!(
            read_run(&db.conn, &run.key.attempt_id)
                .unwrap()
                .unwrap()
                .turn,
            HarnessTurnState::Unknown
        );
    }

    #[test]
    fn harness_schedule_store_resume_restores_before_directory_and_keeps_effective_evidence() {
        let db = database();
        let target = existing_target(&db);
        let request = HarnessTurnReservation {
            key: HarnessSessionLeaseKey {
                lease_id: uid(),
                target,
                owner: HarnessRuntimeOwner {
                    runtime_id: "runtime-control".into(),
                    host_generation: "generation-control".into(),
                },
                friday_turn_id: uid(),
                operation: HarnessTurnOperation::Resume,
            },
            origin: HarnessTurnOrigin::Control,
            attempts: vec![],
            candidate: candidate(HarnessTurnState::Submitting),
            at_ms: 1000,
        };
        let lease = db.reserve_harness_turn(&request).unwrap();
        assert!(db
            .commit_harness_turn(&HarnessTurnCommit {
                key: lease.key.clone(),
                expected_state_revision: 1,
                mutation: HarnessTurnMutation::ControlCompleted,
                candidate: candidate(HarnessTurnState::Completed),
                at_ms: 1001
            })
            .is_err());
        commit(
            &db,
            &lease,
            HarnessTurnMutation::BeforeRpc {
                stage: HarnessRpcStage::Resume,
                rpc_request_id: 5,
            },
            HarnessTurnState::Submitting,
        );
        let lease = current(&db, &lease);
        let reject = |lease: &HarnessSessionLease, mutation: HarnessTurnMutation| {
            let turn = if matches!(&mutation, HarnessTurnMutation::ProvenPrewireFailure { .. }) {
                HarnessTurnState::Failed
            } else {
                HarnessTurnState::Submitting
            };
            assert!(db
                .commit_harness_turn(&HarnessTurnCommit {
                    key: lease.key.clone(),
                    expected_state_revision: lease.state_revision,
                    mutation,
                    candidate: candidate(turn),
                    at_ms: lease.updated_at_ms + 1,
                })
                .is_err());
        };
        reject(
            &lease,
            HarnessTurnMutation::BeforeRpc {
                stage: HarnessRpcStage::WorkingDirectory,
                rpc_request_id: 6,
            },
        );
        reject(
            &lease,
            HarnessTurnMutation::ProvenPrewireFailure {
                code: "resume_is_effective".into(),
            },
        );
        commit(
            &db,
            &lease,
            HarnessTurnMutation::Acknowledged {
                stage: HarnessRpcStage::Resume,
                rpc_request_id: 5,
                sdk_message_id: None,
            },
            HarnessTurnState::Submitting,
        );
        let lease = current(&db, &lease);
        reject(
            &lease,
            HarnessTurnMutation::BeforeRpc {
                stage: HarnessRpcStage::Resume,
                rpc_request_id: 7,
            },
        );
        commit(
            &db,
            &lease,
            HarnessTurnMutation::BeforeRpc {
                stage: HarnessRpcStage::WorkingDirectory,
                rpc_request_id: 6,
            },
            HarnessTurnState::Submitting,
        );
        let lease = current(&db, &lease);
        assert!(lease.effect_seen);
        assert_eq!(lease.stage, Some(HarnessRpcStage::WorkingDirectory));
        assert_eq!(lease.delivery, HarnessDeliveryState::Acknowledged);
        let resume_receipts: i64 = db
            .conn
            .query_row(
                "SELECT COUNT(*) FROM harness_turn_facts WHERE lease_id=?1 AND identity IN (?2,?3)",
                params![
                    lease.key.lease_id,
                    "before:\"resume\":5",
                    "ack:\"resume\":5"
                ],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(resume_receipts, 2);
        reject(
            &lease,
            HarnessTurnMutation::ProvenPrewireFailure {
                code: "cwd_does_not_erase_resume".into(),
            },
        );
        reject(
            &lease,
            HarnessTurnMutation::BeforeRpc {
                stage: HarnessRpcStage::Resume,
                rpc_request_id: 8,
            },
        );
        reject(
            &lease,
            HarnessTurnMutation::BeforeRpc {
                stage: HarnessRpcStage::WorkingDirectory,
                rpc_request_id: 9,
            },
        );
        commit(
            &db,
            &lease,
            HarnessTurnMutation::Acknowledged {
                stage: HarnessRpcStage::WorkingDirectory,
                rpc_request_id: 6,
                sdk_message_id: None,
            },
            HarnessTurnState::Submitting,
        );
        let lease = current(&db, &lease);
        assert!(lease.effect_seen);
        let result = commit(
            &db,
            &lease,
            HarnessTurnMutation::ControlCompleted,
            HarnessTurnState::Completed,
        );
        assert_eq!(
            result.disposition,
            HarnessCommitDisposition::ReleaseAfterCommit
        );
    }

    #[test]
    fn harness_schedule_store_terminal_outcome_survives_join_and_other_generation_is_untouched() {
        let db = database();
        let run = claim(&db, "joined-terminal");
        let lease = db.reserve_harness_turn(&reservation(&run)).unwrap();
        commit(
            &db,
            &lease,
            HarnessTurnMutation::BeforeRpc {
                stage: HarnessRpcStage::Prompt,
                rpc_request_id: 1,
            },
            HarnessTurnState::Submitting,
        );
        let lease = current(&db, &lease);
        commit(
            &db,
            &lease,
            HarnessTurnMutation::StopRequested,
            HarnessTurnState::Submitting,
        );
        let lease = current(&db, &lease);
        commit(
            &db,
            &lease,
            HarnessTurnMutation::Observed {
                source_sequence: 1,
                fact_sha256: "d".repeat(64),
            },
            HarnessTurnState::Completed,
        );
        let lease = current(&db, &lease);
        assert_eq!(lease.ownership, HarnessLeaseOwnership::Stopping);
        let other = claim(&db, "other-generation");
        let mut request = reservation(&other);
        request.key.owner.host_generation = "generation-2".into();
        let other = db.reserve_harness_turn(&request).unwrap();
        let proof = HarnessJoinEvidence {
            proof_id: uid(),
            authority_revoked: true,
            child_terminal: true,
            host_jobs_joined: true,
            candidates: vec![HarnessJoinedCandidate {
                key: lease.key.clone(),
                expected_state_revision: lease.state_revision,
                candidate: candidate(HarnessTurnState::Completed),
            }],
        };
        db.record_harness_runtime_join(&lease.key.owner, &proof, 2000)
            .unwrap();
        assert_eq!(
            current(&db, &lease).metadata.turn,
            HarnessTurnState::Completed
        );
        assert_eq!(
            current(&db, &other).ownership,
            HarnessLeaseOwnership::Reserved
        );
    }

    #[test]
    fn harness_schedule_store_deleted_definition_id_cannot_reuse_a_retained_new_once_binding() {
        let db = database();
        let run = claim(&db, "deleted-identity");
        prewire_end(&db, &run);
        db.delete_harness_schedule("deleted-identity", 1).unwrap();
        assert!(db
            .save_harness_schedule(&HarnessScheduleSave {
                id: "deleted-identity".into(),
                expected_revision: None,
                definition: definition(HarnessDestination::NewOnce { create: create() }),
                enabled: true,
                next_due_ms: Some(1000),
                at_ms: 70_000
            })
            .is_err());
        assert_eq!(db.list_dsh_sessions(None, 500).unwrap().len(), 1);
    }
    #[test]
    fn runtime_config_default_schedule_context_serialization_is_unchanged() {
        let expected = format!(r#"{{"projectId":null,"root":null,"profile":"sdk","provider":"profile:fixture","model":"vendor/model","providerFingerprint":"{}"}}"#, "a".repeat(64));
        assert_eq!(encode(&context()).expect("Old context serialization"), expected);
        let restored: HarnessScheduleContext = decode(&expected).expect("Old snapshot remains readable");
        assert_eq!(restored.runtime_config, None);
        assert_eq!(digest(&encode(&restored).expect("Reserialize snapshot")), digest(&expected));
    }

    #[test]
    fn runtime_config_all_schedule_destinations_capture_and_reuse_the_custom_policy() {
        for mode in ["new", "once", "session"] {
            let db = database();
            let policy = crate::dsh_provider::DshRuntimeConfig { context_window_tokens: 65_536, ..Default::default() };
            let mut create = create(); create.context.runtime_config = Some(policy.clone());
            let destination = match mode {
                "new" => HarnessDestination::New { create },
                "once" => HarnessDestination::NewOnce { create },
                _ => {
                    let tx = Transaction::new_unchecked(&db.conn, TransactionBehavior::Immediate).expect("Allocate custom existing session");
                    let target = allocate_target(&tx, &create, "Custom saved session", 0).expect("Custom target");
                    tx.commit().expect("Publish target");
                    HarnessDestination::Session { target }
                }
            };
            let record = save(&db, "custom-policy", destination);
            let first = db.claim_harness_schedule(&manual(&record, 1000)).expect("First custom occurrence").runs.remove(0);
            assert_eq!(first.target.context.runtime_config, Some(policy.clone()));
            let saved = db.get_dsh_session(&first.target.session_id).expect("Read allocated session").expect("Session exists");
            assert_eq!(saved.runtime_config, Some(policy.clone()));
            let mut wrong = first.target.clone(); wrong.context.runtime_config = None;
            assert!(validate_target(&db.conn, &wrong).is_err());
            prewire_end(&db, &first);
            let record = db.get_harness_schedule("custom-policy").expect("Read definition").expect("Still saved");
            let second = db.claim_harness_schedule(&manual(&record, 70_000)).expect("Second custom occurrence").runs.remove(0);
            assert_eq!(second.target.context.runtime_config, Some(policy));
            assert_eq!(first.target.session_id == second.target.session_id, mode != "new");
        }
    }

}
fn conflict(message: &str) -> HarnessScheduleStoreError {
    HarnessScheduleStoreError::Conflict(message.into())
}
fn bounded(value: &str, max: usize) -> StoreResult<()> {
    if value.trim().is_empty() || value.len() > max || value.chars().any(char::is_control) {
        return Err(invalid("Harness identity or label is invalid"));
    }
    Ok(())
}
fn timestamp(value: i64) -> StoreResult<()> {
    if value < 0 {
        return Err(invalid("Harness timestamp is invalid"));
    }
    Ok(())
}
fn encode<T: Serialize>(value: &T) -> StoreResult<String> {
    serde_json::to_string(value).map_err(|e| HarnessScheduleStoreError::Storage(e.to_string()))
}
fn decode<T: DeserializeOwned>(value: &str) -> StoreResult<T> {
    serde_json::from_str(value).map_err(|e| HarnessScheduleStoreError::Storage(e.to_string()))
}
fn digest(value: &str) -> String {
    format!("{:x}", Sha256::digest(value.as_bytes()))
}
fn uid() -> String {
    uuid::Uuid::now_v7().to_string()
}
fn hex_digest(value: &str) -> bool {
    value.len() == 64 && value.bytes().all(|b| b.is_ascii_hexdigit())
}
fn validate_context(context: &HarnessScheduleContext) -> StoreResult<()> {
    crate::dsh_provider::validate_canonical_runtime_config(context.runtime_config.as_ref())
        .map_err(|_| invalid("Harness schedule working limits are invalid or noncanonical"))?;
    for (value, limit) in [
        (&context.profile, 100),
        (&context.provider, 200),
        (&context.model, 300),
    ] {
        bounded(value, limit)?;
        let lower = value.to_ascii_lowercase();
        if value.contains("://")
            || [
                "api_key=",
                "apikey=",
                "authorization:",
                "bearer ",
                "password=",
                "secret=",
            ]
            .iter()
            .any(|marker| lower.contains(marker))
            || ["sk-", "ghp_", "github_pat_"]
                .iter()
                .any(|prefix| lower.starts_with(prefix))
        {
            return Err(invalid(
                "Harness provider identifiers must not contain credentials or endpoints",
            ));
        }
    }
    if !hex_digest(&context.provider_fingerprint) {
        return Err(invalid("Harness provider fingerprint is invalid"));
    }
    match (&context.project_id, &context.root) {
        (None, None) => {}
        (Some(project), Some(root)) => {
            bounded(project, 200)?;
            bounded(root, 32_767)?;
            if !std::path::Path::new(root).is_absolute() {
                return Err(invalid("Harness project root must be absolute"));
            }
        }
        _ => return Err(invalid("Harness project and root must be set together")),
    }
    Ok(())
}
fn validate_definition(definition: &HarnessScheduleDefinition) -> StoreResult<String> {
    if definition.schema_version != HARNESS_SCHEDULE_VERSION {
        return Err(invalid("Unsupported Harness schedule version"));
    }
    bounded(&definition.title, 480)?;
    if definition.title.encode_utf16().count() > 120 {
        return Err(invalid("Harness schedule title exceeds 120 UTF-16 units"));
    }
    if definition.prompt.trim().is_empty() || definition.prompt.len() > 100_000 {
        return Err(invalid("Harness prompt is empty or too large"));
    }
    bounded(&definition.planner_identity, 200)?;
    let context = match &definition.destination {
        HarnessDestination::Session { target } => {
            bounded(&target.session_id, 200)?;
            bounded(&target.sdk_session_id, 200)?;
            &target.context
        }
        HarnessDestination::NewOnce { create } | HarnessDestination::New { create } => {
            if let Some(preset) = &create.agent_preset {
                bounded(preset, 200)?;
            }
            &create.context
        }
    };
    validate_context(context)?;
    let raw = encode(definition)?;
    if raw.len() > HARNESS_SCHEDULE_MAX_BYTES {
        return Err(invalid("Harness schedule exceeds the storage limit"));
    }
    Ok(raw)
}
fn validate_candidate(candidate: &HarnessTurnCandidate) -> StoreResult<()> {
    if candidate.reducer.schema_version != HARNESS_REDUCER_VERSION
        || encode(&candidate.reducer)?.len() > HARNESS_REDUCER_MAX_BYTES
    {
        return Err(invalid("Unsupported or oversized Harness reducer snapshot"));
    }
    if let Some(id) = &candidate.metadata.sdk_message_id {
        bounded(id, 200)?;
    }
    Ok(())
}
fn validate_key(key: &HarnessSessionLeaseKey) -> StoreResult<()> {
    for value in [
        &key.lease_id,
        &key.target.session_id,
        &key.target.sdk_session_id,
        &key.owner.runtime_id,
        &key.owner.host_generation,
        &key.friday_turn_id,
    ] {
        bounded(value, 200)?;
    }
    validate_context(&key.target.context)
}
fn read_record(connection: &Connection, id: &str) -> StoreResult<Option<HarnessScheduleRecord>> {
    let row: Option<(i64,String,i64,Option<String>,Option<String>,i64,Option<i64>,Option<i64>,Option<String>)> = connection.query_row(
        "SELECT a.revision,a.action_args,a.enabled,a.last_attempt_id,a.active_attempt_id,c.destination_generation,c.next_due_ms,c.floor_end_ms,c.blocked_code
         FROM automations a JOIN harness_schedule_cursor c ON c.automation_id=a.id
         WHERE a.id=?1 AND a.trigger_type=?2 AND a.action_tool=?3 AND c.definition_revision=a.revision",
        params![id,HARNESS_TRIGGER,HARNESS_ACTION], |r| Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?,r.get(4)?,r.get(5)?,r.get(6)?,r.get(7)?,r.get(8)?))).optional()?;
    row.map(
        |(
            revision,
            raw,
            enabled,
            last_attempt_id,
            active_attempt_id,
            destination_generation,
            next_due_ms,
            floor_end_ms,
            blocked_code,
        )| {
            Ok(HarnessScheduleRecord {
                id: id.into(),
                revision,
                definition: decode(&raw)?,
                destination_generation,
                enabled: enabled != 0,
                next_due_ms,
                last_attempt_id,
                active_attempt_id,
                floor_end_ms,
                blocked_code,
            })
        },
    )
    .transpose()
}
fn read_run(connection: &Connection, id: &str) -> StoreResult<Option<HarnessScheduleRun>> {
    let raw: Option<Option<String>> = connection
        .query_row(
            "SELECT run_json FROM harness_schedule_runs WHERE attempt_id=?1",
            params![id],
            |r| r.get(0),
        )
        .optional()?;
    raw.flatten().map(|raw| decode(&raw)).transpose()
}
fn exact_run(connection: &Connection, key: &HarnessAttemptKey) -> StoreResult<HarnessScheduleRun> {
    validate_attempt_key(key)?;
    let row: Option<(String,i64,String,Option<String>,Option<String>,i64,Option<String>)> = connection.query_row(
        "SELECT automation_id,definition_revision,snapshot_sha256,delivery_group_id,lease_id,accepted_at_ms,run_json FROM harness_schedule_runs WHERE attempt_id=?1",
        params![key.attempt_id], |row| Ok((row.get(0)?,row.get(1)?,row.get(2)?,row.get(3)?,row.get(4)?,row.get(5)?,row.get(6)?)),
    ).optional()?;
    let Some((automation_id,revision,hash,group,lease,accepted,raw)) = row else { return Err(HarnessScheduleStoreError::NotFound); };
    if automation_id != key.automation_id || revision != key.definition_revision || hash != key.snapshot_sha256 {
        return Err(conflict("Harness occurrence snapshot does not match its retained identity"));
    }
    let run: HarnessScheduleRun = serde_json::from_str(&raw.ok_or(HarnessScheduleStoreError::NotFound)?)
        .map_err(|_| conflict("Harness occurrence receipt is unreadable"))?;
    if run.key != *key || run.delivery_group_id != group || run.lease_id != lease || run.accepted_at_ms != accepted || digest(&encode(&run.definition)?) != key.snapshot_sha256 {
        return Err(conflict("Harness occurrence receipt disagrees with its immutable identity"));
    }
    Ok(run)
}
fn read_lease(connection: &Connection, id: &str) -> StoreResult<Option<HarnessSessionLease>> {
    let raw: Option<String> = connection
        .query_row(
            "SELECT lease_json FROM harness_turn_leases WHERE lease_id=?1",
            params![id],
            |r| r.get(0),
        )
        .optional()?;
    raw.map(|raw| decode(&raw)).transpose()
}
fn save_lease(transaction: &Transaction<'_>, lease: &HarnessSessionLease) -> StoreResult<()> {
    transaction.execute("UPDATE harness_turn_leases SET ownership=?2,state_revision=?3,lease_json=?4,updated_at_ms=?5 WHERE lease_id=?1",params![lease.key.lease_id,encode(&lease.ownership)?,lease.state_revision,encode(lease)?,lease.updated_at_ms])?;
    Ok(())
}
fn save_run(
    transaction: &Transaction<'_>,
    run: &HarnessScheduleRun,
    unresolved: bool,
) -> StoreResult<()> {
    transaction.execute("UPDATE harness_schedule_runs SET run_json=?2,unresolved=?3,lease_id=?4,finished_at_ms=?5 WHERE attempt_id=?1",params![run.key.attempt_id,encode(run)?,unresolved,run.lease_id,run.finished_at_ms])?;
    Ok(())
}
fn validate_target(
    connection: &Connection,
    target: &HarnessSessionTarget,
) -> StoreResult<()> {
    validate_context(&target.context)?;
    let row: Option<(String,Option<String>,Option<String>,String,String,String,Option<String>,String,Option<String>)> = connection.query_row(
        "SELECT sdk_session_id,project_id,root,profile,provider,model,provider_fingerprint,status,runtime_config_json FROM dsh_sessions WHERE id=?1",params![target.session_id],
        |r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?,r.get(4)?,r.get(5)?,r.get(6)?,r.get(7)?,r.get(8)?))).optional()?;
    let Some((sdk, project, root, profile, provider, model, fingerprint, status, runtime_config_json)) = row else {
        return Err(invalid("Harness destination session is unavailable"));
    };
    let runtime_config: Option<crate::dsh_provider::DshRuntimeConfig> = runtime_config_json
        .map(|raw| decode(&raw)).transpose()?;
    crate::dsh_provider::validate_canonical_runtime_config(runtime_config.as_ref())
        .map_err(|_| invalid("Stored Harness working limits are invalid"))?;
    let expected = &target.context;
    if sdk != target.sdk_session_id
        || project != expected.project_id
        || root != expected.root
        || profile != expected.profile
        || provider != expected.provider
        || model != expected.model
        || runtime_config != expected.runtime_config
        || fingerprint.as_deref() != Some(expected.provider_fingerprint.as_str())
        || status == "archived"
    {
        return Err(conflict(
            "Harness destination identity changed or is archived",
        ));
    }
    if let (Some(project), Some(root)) = (&expected.project_id, &expected.root) {
        let raw: Option<String> = connection
            .query_row(
                "SELECT data FROM workspace_records WHERE kind='project' AND id=?1",
                params![project],
                |r| r.get(0),
            )
            .optional()?;
        let data: serde_json::Value =
            decode(&raw.ok_or_else(|| invalid("Harness project is unavailable"))?)?;
        let saved = data["rootPath"]
            .as_str()
            .ok_or_else(|| invalid("Harness project root is unavailable"))?;
        let canonical = |path: &str| {
            std::path::Path::new(path)
                .canonicalize()
                .map_err(|_| invalid("Harness project folder is unavailable"))
        };
        if canonical(saved)? != canonical(root)? {
            return Err(conflict("Harness project root changed"));
        }
    }
    Ok(())
}
fn allocate_target(
    transaction: &Transaction<'_>,
    create: &HarnessSessionCreateSpec,
    title: &str,
    at_ms: i64,
) -> StoreResult<HarnessSessionTarget> {
    let context = create.context.clone();
    let session_id = uid();
    let sdk_session_id = uid();
    create_dsh_session_in_transaction(
        transaction,
        DshSessionRecord {
            id: session_id.clone(),
            sdk_session_id: sdk_session_id.clone(),
            project_id: context.project_id.clone(),
            root: context.root.clone(),
            profile: context.profile.clone(),
            provider: context.provider.clone(),
            model: context.model.clone(),
            provider_fingerprint: Some(context.provider_fingerprint.clone()),
            runtime_config: context.runtime_config.clone(),
            name: title.into(),
            status: DshSessionStatus::Created,
            created_at: at_ms,
            updated_at: at_ms,
            revision: 1,
        },
        at_ms,
    )?;
    Ok(HarnessSessionTarget {
        session_id,
        sdk_session_id,
        context,
    })
}
fn resolve_target(
    transaction: &Transaction<'_>,
    record: &HarnessScheduleRecord,
    at_ms: i64,
) -> StoreResult<HarnessSessionTarget> {
    let target = match &record.definition.destination {
        HarnessDestination::Session { target } => target.clone(),
        HarnessDestination::New { create } => {
            allocate_target(transaction, create, &record.definition.title, at_ms)?
        }
        HarnessDestination::NewOnce { create } => {
            let raw:Option<String> = transaction.query_row("SELECT target_json FROM harness_schedule_bindings WHERE automation_id=?1 AND destination_generation=?2",params![record.id,record.destination_generation],|r|r.get(0)).optional()?;
            if let Some(raw) = raw {
                decode(&raw)?
            } else {
                let target = allocate_target(transaction, create, &record.definition.title, at_ms)?;
                transaction.execute("INSERT INTO harness_schedule_bindings(automation_id,destination_generation,target_json) VALUES(?1,?2,?3)",params![record.id,record.destination_generation,encode(&target)?])?;
                target
            }
        }
    };
    validate_target(transaction, &target)?;
    Ok(target)
}

fn disposition(lease: &HarnessSessionLease) -> HarnessCommitDisposition {
    match lease.ownership {
        HarnessLeaseOwnership::Released => HarnessCommitDisposition::ReleaseAfterCommit,
        HarnessLeaseOwnership::Quarantined => HarnessCommitDisposition::Quarantined,
        _ => HarnessCommitDisposition::KeepOwned,
    }
}

fn persist_lease_runs(
    tx: &Transaction<'_>,
    lease: &HarnessSessionLease,
) -> StoreResult<Vec<String>> {
    validate_lease_attempt_scope(tx, lease)?;
    let released = lease.ownership == HarnessLeaseOwnership::Released;
    let mut affected = Vec::new();
    for key in &lease.attempts {
        let mut run = exact_run(tx, key)?;
        if run.lease_id.as_deref() != Some(lease.key.lease_id.as_str())
            || run.target != lease.key.target
            || run.runtime_owner.as_ref() != Some(&lease.key.owner)
            || run.friday_turn_id.as_deref() != Some(lease.key.friday_turn_id.as_str())
        {
            return Err(conflict(
                "Harness occurrence is linked to another exact turn",
            ));
        }
        run.delivery = lease.delivery;
        // Cleanup is independent of the already committed AI outcome.
        if !run.turn.terminal() {
            run.turn = if lease.delivery == HarnessDeliveryState::Uncertain
                && !lease.metadata.turn.terminal()
            {
                HarnessTurnState::Unknown
            } else if released && !lease.effect_seen && !lease.metadata.turn.terminal() {
                HarnessTurnState::Interrupted
            } else {
                lease.metadata.turn
            };
        }
        run.cleanup = lease.cleanup;
        run.sdk_message_id = lease.metadata.sdk_message_id.clone();
        run.sdk_turn = lease.metadata.sdk_turn;
        if let Some(code) = &lease.code {
            run.code = Some(code.clone());
        }
        if run.turn.terminal() && run.finished_at_ms.is_none() {
            run.finished_at_ms = Some(lease.updated_at_ms);
        }
        if matches!(lease.ownership, HarnessLeaseOwnership::Stopping)
            && run.stop_requested_at_ms.is_none()
        {
            run.stop_requested_at_ms = Some(lease.updated_at_ms);
        }
        save_run(tx, &run, !released)?;
        if released {
            clear_current_harness_attempt_if_owned(tx, &run)?;
        }
        if run.turn.terminal() || matches!(run.delivery, HarnessDeliveryState::Uncertain) {
            tx.execute("INSERT OR IGNORE INTO harness_schedule_output_outbox(attempt_id,state,updated_at_ms) VALUES(?1,'pending',?2)",params![key.attempt_id,lease.updated_at_ms])?;
        }
        affected.push(key.attempt_id.clone());
    }
    Ok(affected)
}

fn mutation_identity(change: &HarnessTurnCommit) -> StoreResult<Option<(String, String)>> {
    let identity = match &change.mutation {
        HarnessTurnMutation::BeforeRpc {
            stage,
            rpc_request_id,
        } => Some(format!("before:{}:{rpc_request_id}", encode(stage)?)),
        HarnessTurnMutation::Acknowledged {
            stage,
            rpc_request_id,
            ..
        } => Some(format!("ack:{}:{rpc_request_id}", encode(stage)?)),
        HarnessTurnMutation::Observed {
            source_sequence,
            fact_sha256,
        } => {
            if !hex_digest(fact_sha256) {
                return Err(invalid("Harness source fact digest is invalid"));
            }
            return Ok(Some((
                format!("source:{source_sequence}"),
                fact_sha256.clone(),
            )));
        }
        _ => None,
    };
    identity
        .map(|id| {
            Ok((
                id,
                digest(&encode(&(
                    &change.candidate.reducer,
                    &change.candidate.metadata,
                    format!("{:?}", change.mutation),
                ))?),
            ))
        })
        .transpose()
}

fn quarantine(
    tx: &Transaction<'_>,
    lease: &mut HarnessSessionLease,
    at_ms: i64,
    code: &str,
) -> StoreResult<HarnessTurnCommitResult> {
    if lease.ownership == HarnessLeaseOwnership::Released {
        return Err(conflict("Harness turn is already released"));
    }
    lease.ownership = HarnessLeaseOwnership::Quarantined;
    lease.delivery = HarnessDeliveryState::Uncertain;
    lease.code = Some(code.into());
    lease.updated_at_ms = at_ms;
    lease.state_revision = lease
        .state_revision
        .checked_add(1)
        .ok_or_else(|| invalid("Harness lease revision exhausted"))?;
    save_lease(tx, lease)?;
    let affected = persist_lease_runs(tx, lease)?;
    Ok(HarnessTurnCommitResult {
        durable_state_revision: lease.state_revision,
        duplicate: false,
        disposition: HarnessCommitDisposition::Quarantined,
        affected_attempt_ids: affected,
    })
}

/// Native scan continuation. Display ordering is deliberately a different API.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HarnessDueCursor {
    pub next_due_ms: i64,
    pub automation_id: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HarnessDuePage {
    pub items: Vec<HarnessScheduleRecord>,
    pub diagnostics: Vec<HarnessDueDiagnostic>,
    pub next: Option<HarnessDueCursor>,
}

/// Fixed native diagnostic, never an unbounded decoder/SQL error or prompt.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HarnessDueDiagnostic {
    pub cursor: HarnessDueCursor,
    pub automation_revision: Option<i64>,
    pub cursor_revision: Option<i64>,
    pub code: &'static str,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HarnessIntegrityDiagnostic {
    pub scope_id: String,
    pub code: String,
    pub observed_at_ms: i64,
}

fn record_integrity_diagnostic(tx: &Transaction<'_>, scope: &str, code: &str, at_ms: i64) -> StoreResult<()> {
    bounded(scope, 300)?;
    diagnostic_code(code)?;
    tx.execute("INSERT INTO harness_schedule_integrity_diagnostics(scope_id,code,observed_at_ms) VALUES(?1,?2,?3) ON CONFLICT(scope_id) DO UPDATE SET code=excluded.code,observed_at_ms=excluded.observed_at_ms",params![scope,code,at_ms])?;
    Ok(())
}

fn integrity_scope(kind: &str, id: &str) -> String {
    if bounded(id, 200).is_ok() { format!("{kind}:{id}") }
    else { format!("{kind}:sha256:{}", digest(id)) }
}

fn validate_lease_attempt_scope(connection: &Connection, lease: &HarnessSessionLease) -> StoreResult<()> {
    if lease.attempts.is_empty() { return Ok(()); }
    for run in exact_attempt_scope(connection,&lease.attempts)? {
        if run.lease_id.as_deref() != Some(lease.key.lease_id.as_str())
            || run.target != lease.key.target || run.runtime_owner.as_ref() != Some(&lease.key.owner)
            || run.friday_turn_id.as_deref() != Some(lease.key.friday_turn_id.as_str())
        { return Err(conflict("Harness occurrence is linked to another exact turn")); }
    }
    Ok(())
}

fn diagnostic_code(code: &str) -> StoreResult<()> {
    if code.is_empty()
        || code.len() > 80
        || !code.bytes().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'_')
    {
        return Err(invalid("Harness diagnostic code is invalid"));
    }
    Ok(())
}

fn validate_attempt_key(key: &HarnessAttemptKey) -> StoreResult<()> {
    bounded(&key.attempt_id, 200)?;
    bounded(&key.automation_id, 200)?;
    if key.definition_revision < 1 || !hex_digest(&key.snapshot_sha256) {
        return Err(invalid("Harness occurrence identity is invalid"));
    }
    Ok(())
}

fn manual_receipt(
    connection: &Connection,
    id: &str,
    revision: i64,
    request_id: &str,
) -> StoreResult<Option<HarnessScheduleClaimResult>> {
    bounded(id, 200)?;
    if revision < 1 {
        return Err(invalid("Harness schedule revision is invalid"));
    }
    uuid::Uuid::parse_str(request_id)
        .map_err(|_| invalid("Manual Run requires a stable request UUID"))?;
    let existing: Option<(String, i64, String)> = connection.query_row(
        "SELECT attempt_id,definition_revision,snapshot_sha256 FROM harness_schedule_runs WHERE automation_id=?1 AND manual_request_id=?2",
        params![id, request_id], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
    ).optional()?;
    let Some((attempt_id, admitted_revision, snapshot_sha256)) = existing else {
        return Ok(None);
    };
    if admitted_revision != revision {
        return Err(conflict("Manual Run UUID already belongs to another definition revision"));
    }
    let key = HarnessAttemptKey {
        attempt_id,
        automation_id: id.into(),
        definition_revision: admitted_revision,
        snapshot_sha256,
    };
    let run = match exact_run(connection, &key) {
        Err(HarnessScheduleStoreError::NotFound) => {
            return Err(conflict("Harness occurrence receipt was pruned; it cannot be replayed"));
        }
        result => result?,
    };
    if run.trigger != (HarnessScheduleTrigger::Manual { request_id: request_id.into() }) {
        return Err(conflict("Manual Run identity disagrees with its immutable receipt"));
    }
    Ok(Some(HarnessScheduleClaimResult { runs: vec![run], duplicate: true }))
}

fn dispatch_group(connection: &Connection, key: &HarnessAttemptKey) -> StoreResult<Vec<HarnessScheduleRun>> {
    let first = exact_run(connection, key)?;
    let Some(group) = &first.delivery_group_id else {
        let membership: bool = connection.query_row(
            "SELECT EXISTS(SELECT 1 FROM harness_schedule_delivery_group_members WHERE attempt_id=?1)",
            params![key.attempt_id], |row| row.get(0),
        )?;
        if membership {
            return Err(conflict("Harness singleton has unexpected delivery group membership"));
        }
        return Ok(vec![first]);
    };
    let metadata: Option<(String, i64, String)> = connection.query_row(
        "SELECT g.target_json,g.accepted_at_ms,p.member_keys_json FROM harness_schedule_delivery_groups g JOIN harness_schedule_group_proofs p ON p.group_id=g.group_id WHERE g.group_id=?1",
        params![group], |row| Ok((row.get(0)?,row.get(1)?,row.get(2)?)),
    ).optional()?;
    let (target, accepted_at_ms, proof) = metadata.ok_or_else(|| conflict("Harness delivery group has no complete immutable membership proof"))?;
    let target: HarnessSessionTarget = serde_json::from_str(&target).map_err(|_| conflict("Harness delivery group target is unreadable"))?;
    let keys: Vec<HarnessAttemptKey> = serde_json::from_str(&proof).map_err(|_| conflict("Harness delivery group proof is unreadable"))?;
    if !(2..=100).contains(&keys.len()) || !keys.contains(key) {
        return Err(conflict("Harness delivery group proof does not contain this occurrence"));
    }
    let proof_ids: HashSet<&str> = keys.iter().map(|member| member.attempt_id.as_str()).collect();
    if proof_ids.len() != keys.len() {
        return Err(conflict("Harness delivery group repeats an immutable member"));
    }
    let mut statement = connection.prepare("SELECT attempt_id FROM harness_schedule_delivery_group_members WHERE group_id=?1 ORDER BY attempt_id")?;
    let indexed = statement.query_map(params![group], |row| row.get::<_, String>(0))?.collect::<rusqlite::Result<Vec<_>>>()?;
    let mut statement = connection.prepare("SELECT attempt_id FROM harness_schedule_runs WHERE delivery_group_id=?1 ORDER BY attempt_id")?;
    let retained = statement.query_map(params![group], |row| row.get::<_, String>(0))?.collect::<rusqlite::Result<Vec<_>>>()?;
    if indexed.len() != keys.len()
        || retained.len() != keys.len()
        || indexed.iter().any(|id| !proof_ids.contains(id.as_str()))
        || retained.iter().any(|id| !proof_ids.contains(id.as_str()))
    {
        return Err(conflict("Harness delivery group membership is incomplete or replaced"));
    }
    let runs = keys.iter().map(|member| exact_run(connection, member)).collect::<StoreResult<Vec<_>>>()?;
    if runs.iter().any(|run| run.delivery_group_id.as_ref() != Some(group) || run.target != target || run.accepted_at_ms != accepted_at_ms) {
        return Err(conflict("Harness delivery group members disagree with the admitted snapshot"));
    }
    Ok(runs)
}

fn exact_attempt_scope(connection: &Connection, keys: &[HarnessAttemptKey]) -> StoreResult<Vec<HarnessScheduleRun>> {
    if keys.is_empty() || keys.len() > 100 {
        return Err(invalid("Harness dispatch scope size is invalid"));
    }
    let runs = dispatch_group(connection, &keys[0])?;
    if keys.len() != runs.len()
        || keys.iter().enumerate().any(|(index, key)| keys[..index].contains(key))
        || keys.iter().any(|key| !runs.iter().any(|run| &run.key == key))
    {
        return Err(conflict("Harness dispatch requires every exact admitted group member"));
    }
    Ok(runs)
}

/// A later definition revision is authority only when this store recorded the
/// exact control-only pause. Hash/generation/pointer guards remain mandatory.
fn clear_current_harness_attempt_if_owned(tx: &Transaction<'_>, run: &HarnessScheduleRun) -> StoreResult<bool> {
    let Some(current) = read_record(tx, &run.key.automation_id)? else {
        return Ok(false);
    };
    if current.active_attempt_id.as_deref() != Some(run.key.attempt_id.as_str())
        || current.last_attempt_id.as_deref() != Some(run.key.attempt_id.as_str())
        || current.destination_generation != run.destination_generation
        || digest(&encode(&current.definition)?) != run.key.snapshot_sha256
    {
        return Ok(false);
    }
    if current.revision != run.key.definition_revision {
        let paused: bool = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM harness_schedule_pause_proofs WHERE automation_id=?1 AND current_revision=?2 AND attempt_id=?3 AND admitted_revision=?4 AND snapshot_sha256=?5 AND destination_generation=?6)",
            params![run.key.automation_id,current.revision,run.key.attempt_id,run.key.definition_revision,run.key.snapshot_sha256,run.destination_generation], |row| row.get(0),
        )?;
        if !paused || current.enabled {
            return Ok(false);
        }
    }
    Ok(tx.execute(
        "UPDATE automations SET active_attempt_id=NULL,last_result=?1 WHERE id=?2 AND revision=?3 AND active_attempt_id=?4 AND last_attempt_id=?4 AND trigger_type=?5 AND action_tool=?6",
        params![encode(&run.turn)?,run.key.automation_id,current.revision,run.key.attempt_id,HARNESS_TRIGGER,HARNESS_ACTION],
    )? == 1)
}

fn claim_harness_schedule_group_in_transaction(
    tx: &Transaction<'_>,
    requests: &[HarnessScheduleClaim],
) -> StoreResult<HarnessScheduleClaimResult> {
    if requests.is_empty() || requests.len() > 100 {
        return Err(invalid("Harness claim group size is invalid"));
    }
    if let [request] = requests {
        timestamp(request.accepted_at_ms)?;
        if let HarnessScheduleTrigger::Manual { request_id } = &request.trigger {
            if let Some(receipt) = manual_receipt(tx, &request.automation_id, request.expected_revision, request_id)? {
                return Ok(receipt);
            }
        }
    }
    let mut ids = HashSet::new();
    let mut records = Vec::new();
    for request in requests {
        bounded(&request.automation_id, 200)?;
        timestamp(request.accepted_at_ms)?;
        if !ids.insert(request.automation_id.as_str()) {
            return Err(invalid("A delivery group cannot repeat a definition"));
        }
        let request_hash = digest(&encode(&(
            request.expected_revision,
            &request.expected_last_attempt_id,
            &request.trigger,
        ))?);
        let existing:Option<(String,String)> = match &request.trigger {
            HarnessScheduleTrigger::Manual{request_id} => {
                uuid::Uuid::parse_str(request_id).map_err(|_|invalid("Manual Run requires a stable request UUID"))?;
                tx.query_row("SELECT attempt_id,request_sha256 FROM harness_schedule_runs WHERE automation_id=?1 AND manual_request_id=?2",params![request.automation_id,request_id],|r|Ok((r.get(0)?,r.get(1)?))).optional()?
            },
            HarnessScheduleTrigger::Scheduled{decision} => tx.query_row("SELECT attempt_id,request_sha256 FROM harness_schedule_runs WHERE automation_id=?1 AND definition_revision=?2 AND scheduled_for_ms=?3",params![request.automation_id,request.expected_revision,decision.occurrence_at_ms],|r|Ok((r.get(0)?,r.get(1)?))).optional()?,
        };
        if let Some((attempt, stored_hash)) = existing {
            if requests.len() != 1 || stored_hash != request_hash {
                return Err(conflict(
                    "Harness occurrence identity was reused with different input",
                ));
            }
            let run = read_run(tx, &attempt)?.ok_or_else(|| {
                conflict("Harness occurrence receipt was pruned; it cannot be replayed")
            })?;
            let run = exact_run(tx, &run.key)?;
            return Ok(HarnessScheduleClaimResult {
                runs: vec![run],
                duplicate: true,
            });
        }
        let record = read_record(tx, &request.automation_id)?
            .ok_or(HarnessScheduleStoreError::NotFound)?;
        if record.revision != request.expected_revision
            || record.last_attempt_id != request.expected_last_attempt_id
        {
            return Err(conflict("Harness claim is stale"));
        }
        if record.active_attempt_id.is_some() {
            return Err(HarnessScheduleStoreError::Busy(
                "Harness schedule has an unresolved occurrence".into(),
            ));
        }
        if record
            .floor_end_ms
            .is_some_and(|end| request.accepted_at_ms < end)
        {
            return Err(HarnessScheduleStoreError::Busy(
                "Harness delivery floor has not elapsed".into(),
            ));
        }
        if let HarnessScheduleTrigger::Scheduled { decision } = &request.trigger {
            if !record.enabled
                || record.next_due_ms != Some(decision.original_due_ms)
                || decision.original_due_ms > request.accepted_at_ms
                || decision.occurrence_at_ms < decision.original_due_ms
                || decision.occurrence_at_ms > request.accepted_at_ms
                || decision
                    .next_due_ms
                    .is_some_and(|next| next <= decision.occurrence_at_ms)
            {
                return Err(conflict(
                    "Harness schedule is paused, not due or its planner decision is stale",
                ));
            }
        }
        if requests.len() > 1
            && (!record.definition.timing.recurring()
                || !matches!(&request.trigger, HarnessScheduleTrigger::Scheduled { .. })
                || matches!(
                    &record.definition.destination,
                    HarnessDestination::New { .. }
                ))
        {
            return Err(invalid(
                "Only due recurring resolved destinations may share a group",
            ));
        }
        if requests.len() > 1
            && matches!(
                &record.definition.destination,
                HarnessDestination::NewOnce { .. }
            )
        {
            let bound:bool = tx.query_row("SELECT EXISTS(SELECT 1 FROM harness_schedule_bindings WHERE automation_id=?1 AND destination_generation=?2)",params![record.id,record.destination_generation],|r|r.get(0))?;
            if !bound {
                return Err(invalid("Unresolved New Once cannot be grouped"));
            }
        }
        records.push((record, request_hash));
    }
    let group_id = (requests.len() > 1).then(uid);
    let mut runs: Vec<HarnessScheduleRun> = Vec::new();
    for (request, (record, request_hash)) in requests.iter().zip(records) {
        let target = resolve_target(tx, &record, request.accepted_at_ms)?;
        if let Some(first) = runs.first() {
            if first.target != target || first.accepted_at_ms != request.accepted_at_ms {
                return Err(invalid(
                    "Delivery group members must share one exact target and admission time",
                ));
            }
        }
        let occupied:bool = tx.query_row("SELECT EXISTS(SELECT 1 FROM harness_turn_leases WHERE native_session_id=?1 AND ownership!='\"released\"')",params![target.session_id],|r|r.get(0))?;
        let goal_occupied = crate::dsh_host_actions::goals::session_occupied(tx, &target.session_id)
            .map_err(HarnessScheduleStoreError::Storage)?;
        if occupied || goal_occupied {
            return Err(HarnessScheduleStoreError::Busy(
                "Harness destination has an owned or quarantined turn".into(),
            ));
        }
        let floor:Option<i64> = tx.query_row("SELECT floor_end_ms FROM harness_session_delivery_floors WHERE native_session_id=?1",params![target.session_id],|r|r.get(0)).optional()?;
        if floor.is_some_and(|end| request.accepted_at_ms < end) {
            return Err(HarnessScheduleStoreError::Busy(
                "Harness destination delivery floor has not elapsed".into(),
            ));
        }
        let key = HarnessAttemptKey {
            attempt_id: uid(),
            automation_id: record.id.clone(),
            definition_revision: record.revision,
            snapshot_sha256: digest(&encode(&record.definition)?),
        };
        let run = HarnessScheduleRun {
            key,
            definition: record.definition,
            destination_generation: record.destination_generation,
            trigger: request.trigger.clone(),
            accepted_at_ms: request.accepted_at_ms,
            target,
            delivery_group_id: group_id.clone(),
            lease_id: None,
            delivery: HarnessDeliveryState::NotSubmitted,
            turn: HarnessTurnState::Submitting,
            cleanup: HarnessCleanupState::NotRequested,
            notification: HarnessNotificationState::Pending,
            runtime_owner: None,
            friday_turn_id: None,
            sdk_message_id: None,
            sdk_turn: None,
            stop_requested_at_ms: None,
            finished_at_ms: None,
            code: None,
        };
        let (scheduled, manual, next) = match &request.trigger {
            HarnessScheduleTrigger::Scheduled { decision } => {
                (Some(decision.occurrence_at_ms), None, decision.next_due_ms)
            }
            HarnessScheduleTrigger::Manual { request_id } => {
                (None, Some(request_id.as_str()), record.next_due_ms)
            }
        };
        tx.execute("INSERT INTO harness_schedule_runs(attempt_id,automation_id,definition_revision,scheduled_for_ms,manual_request_id,request_sha256,snapshot_sha256,accepted_at_ms,unresolved,delivery_group_id,run_json) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,1,?9,?10)",params![run.key.attempt_id,run.key.automation_id,run.key.definition_revision,scheduled,manual,request_hash,run.key.snapshot_sha256,run.accepted_at_ms,group_id,encode(&run)?])?;
        let floor_end = request
            .accepted_at_ms
            .checked_add(HARNESS_DELIVERY_FLOOR_MS)
            .ok_or_else(|| invalid("Harness delivery floor overflow"))?;
        tx.execute("UPDATE harness_schedule_cursor SET next_due_ms=?2,floor_end_ms=?3,blocked_code=NULL WHERE automation_id=?1 AND definition_revision=?4",params![run.key.automation_id,next,floor_end,run.key.definition_revision])?;
        let changed = tx.execute("UPDATE automations SET active_attempt_id=?1,last_attempt_id=?1,last_run=?2,last_result='Running' WHERE id=?3 AND revision=?4 AND active_attempt_id IS NULL AND last_attempt_id IS ?5",params![run.key.attempt_id,run.accepted_at_ms/1000,run.key.automation_id,run.key.definition_revision,request.expected_last_attempt_id])?;
        if changed != 1 {
            return Err(conflict(
                "Harness claim lost its definition compare-and-set",
            ));
        }
        if let Some(group) = &group_id {
            tx.execute("INSERT INTO harness_schedule_delivery_group_members(group_id,attempt_id) VALUES(?1,?2)",params![group,run.key.attempt_id])?;
        }
        runs.push(run);
    }
    if let Some(group) = &group_id {
        tx.execute("INSERT INTO harness_schedule_delivery_groups(group_id,target_json,accepted_at_ms) VALUES(?1,?2,?3)",params![group,encode(&runs[0].target)?,runs[0].accepted_at_ms])?;
        let member_keys: Vec<&HarnessAttemptKey> = runs.iter().map(|run| &run.key).collect();
        tx.execute("INSERT INTO harness_schedule_group_proofs(group_id,member_keys_json) VALUES(?1,?2)",params![group,encode(&member_keys)?])?;
    }
    for run in &runs {
        tx.execute("INSERT INTO harness_session_delivery_floors(native_session_id,floor_end_ms) VALUES(?1,?2) ON CONFLICT(native_session_id) DO UPDATE SET floor_end_ms=MAX(floor_end_ms,excluded.floor_end_ms)",params![run.target.session_id,run.accepted_at_ms+HARNESS_DELIVERY_FLOOR_MS])?;
    }
    Ok(HarnessScheduleClaimResult {
        runs,
        duplicate: false,
    })
}

impl Database {
    /// Keyset scan of due native cursors; callers retain `next` even if the
    /// first page is blocked. No provider/session work occurs while scanning.
    pub fn list_due_harness_schedules(&self, now_ms: i64, after: Option<&HarnessDueCursor>, limit: usize) -> StoreResult<HarnessDuePage> {
        timestamp(now_ms)?;
        // This native continuation may deliberately identify an invalid raw
        // cursor (including a negative due); do not validate it as an admitted
        // schedule and thereby prevent progress past that row.
        let after_due = after.map(|cursor| cursor.next_due_ms);
        let after_id = after.map_or("",|cursor| cursor.automation_id.as_str());
        let limit = limit.clamp(1, 500);
        let mut statement = self.conn.prepare(
            "WITH raw AS (SELECT a.id,CASE WHEN typeof(c.next_due_ms)='integer' THEN c.next_due_ms ELSE -9223372036854775808 END AS scan_due,CASE WHEN typeof(a.revision)='integer' THEN a.revision END AS row_revision,CASE WHEN typeof(c.definition_revision)='integer' THEN c.definition_revision END AS cursor_revision,(typeof(c.next_due_ms)='integer') AS due_is_integer,(typeof(a.revision)='integer' AND typeof(c.definition_revision)='integer' AND c.definition_revision=a.revision) AS revision_matches,CASE WHEN typeof(a.enabled)='integer' THEN a.enabled END AS row_enabled FROM automations a JOIN harness_schedule_cursor c ON c.automation_id=a.id WHERE a.trigger_type=?1 AND a.action_tool=?2 AND a.enabled!=0 AND a.active_attempt_id IS NULL AND c.next_due_ms IS NOT NULL AND (c.floor_end_ms IS NULL OR typeof(c.floor_end_ms)!='integer' OR c.floor_end_ms<=?3)) SELECT id,scan_due,row_revision,cursor_revision,due_is_integer,revision_matches,row_enabled FROM raw WHERE scan_due<=?3 AND (?4 IS NULL OR scan_due>?4 OR (scan_due=?4 AND id>?5)) ORDER BY scan_due,id LIMIT ?6",
        )?;
        let raw = statement.query_map(params![HARNESS_TRIGGER,HARNESS_ACTION,now_ms,after_due,after_id,limit as i64+1], |row| Ok((row.get::<_,String>(0)?,row.get::<_,i64>(1)?,row.get::<_,Option<i64>>(2)?,row.get::<_,Option<i64>>(3)?,row.get::<_,bool>(4)?,row.get::<_,bool>(5)?,row.get::<_,Option<i64>>(6)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;
        let more = raw.len() > limit;
        let mut items = Vec::new();
        let mut diagnostics = Vec::new();
        let mut last_raw = None;
        for (id,due,automation_revision,cursor_revision,due_is_integer,revision_matches,enabled) in raw.into_iter().take(limit) {
            let cursor = HarnessDueCursor { next_due_ms: due, automation_id: id.clone() };
            last_raw = Some(cursor.clone());
            let code = if !due_is_integer || due < 0 {
                Some("invalid_due_cursor")
            } else if !revision_matches {
                Some("definition_revision_mismatch")
            } else if enabled != Some(1) || automation_revision.is_none_or(|revision| revision < 1) {
                Some("invalid_schedule_record")
            } else {
                match read_record(&self.conn,&id) {
                    Ok(Some(record)) if record.revision == automation_revision.unwrap_or(0)
                        && record.next_due_ms == Some(due) && record.destination_generation > 0
                        && record.floor_end_ms.is_none_or(|floor| floor >= 0)
                        && bounded(&record.id,200).is_ok() && validate_definition(&record.definition).is_ok()
                    => { items.push(record); None }
                    _ => Some("schedule_record_unreadable"),
                }
            };
            if let Some(code) = code { diagnostics.push(HarnessDueDiagnostic { cursor, automation_revision, cursor_revision, code }); }
        }
        Ok(HarnessDuePage { items, diagnostics, next: if more { last_raw } else { None } })
    }

    pub fn harness_schedule_integrity_diagnostics(&self, limit: usize) -> StoreResult<Vec<HarnessIntegrityDiagnostic>> {
        let mut statement = self.conn.prepare("SELECT scope_id,code,observed_at_ms FROM harness_schedule_integrity_diagnostics ORDER BY observed_at_ms,scope_id LIMIT ?1")?;
        let rows = statement.query_map(params![limit.clamp(1,500) as i64], |row| Ok(HarnessIntegrityDiagnostic { scope_id: row.get(0)?,code: row.get(1)?,observed_at_ms: row.get(2)? }))?.collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }

    /// Resolves only a saved identity; unbound New/NewOnce never allocate here.
    pub fn effective_harness_schedule_target(&self, id: &str, expected_revision: i64, destination_generation: i64) -> StoreResult<Option<HarnessSessionTarget>> {
        bounded(id, 200)?;
        let record = read_record(&self.conn,id)?.ok_or(HarnessScheduleStoreError::NotFound)?;
        if record.revision != expected_revision || record.destination_generation != destination_generation {
            return Err(conflict("Harness destination snapshot changed"));
        }
        let target = match &record.definition.destination {
            HarnessDestination::Session { target } => Some(target.clone()),
            HarnessDestination::New { .. } => None,
            HarnessDestination::NewOnce { .. } => {
                let raw: Option<String> = self.conn.query_row("SELECT target_json FROM harness_schedule_bindings WHERE automation_id=?1 AND destination_generation=?2",params![id,destination_generation], |row| row.get(0)).optional()?;
                raw.map(|raw| decode(&raw)).transpose()?
            }
        };
        if let Some(target) = &target { validate_target(&self.conn,target)?; }
        Ok(target)
    }

    pub fn get_harness_manual_request(&self, id: &str, expected_revision: i64, request_id: &str) -> StoreResult<Option<HarnessScheduleClaimResult>> {
        manual_receipt(&self.conn,id,expected_revision,request_id)
    }

    /// Stable frontend contract. Derive retained-last CAS only for a fresh UUID
    /// inside the same admission transaction, never from a later display read.
    pub fn claim_harness_manual_request(&self, id: &str, expected_revision: i64, request_id: &str, accepted_at_ms: i64) -> StoreResult<HarnessScheduleClaimResult> {
        timestamp(accepted_at_ms)?;
        let tx = Transaction::new_unchecked(&self.conn, TransactionBehavior::Immediate)?;
        if let Some(receipt) = manual_receipt(&tx,id,expected_revision,request_id)? { return Ok(receipt); }
        let record = read_record(&tx,id)?.ok_or(HarnessScheduleStoreError::NotFound)?;
        if record.revision != expected_revision { return Err(conflict("Harness claim is stale")); }
        let result = claim_harness_schedule_group_in_transaction(&tx,&[HarnessScheduleClaim {
            automation_id: id.into(), expected_revision,
            expected_last_attempt_id: record.last_attempt_id,
            trigger: HarnessScheduleTrigger::Manual { request_id: request_id.into() },
            accepted_at_ms,
        }])?;
        tx.commit()?;
        Ok(result)
    }

    pub fn set_harness_schedule_blocked(&self, expected: &HarnessScheduleRecord, code: Option<&str>) -> StoreResult<bool> {
        if let Some(code) = code { diagnostic_code(code)?; }
        Ok(self.conn.execute(
            "UPDATE harness_schedule_cursor SET blocked_code=?1 WHERE automation_id=?2 AND definition_revision=?3 AND destination_generation=?4 AND next_due_ms IS ?5 AND EXISTS(SELECT 1 FROM automations a WHERE a.id=?2 AND a.revision=?3 AND a.trigger_type=?6 AND a.action_tool=?7 AND a.last_attempt_id IS ?8 AND a.active_attempt_id IS ?9)",
            params![code,expected.id,expected.revision,expected.destination_generation,expected.next_due_ms,HARNESS_TRIGGER,HARNESS_ACTION,expected.last_attempt_id,expected.active_attempt_id],
        )? == 1)
    }

    pub fn get_harness_schedule_attempt(&self, key: &HarnessAttemptKey) -> StoreResult<HarnessScheduleRun> { exact_run(&self.conn,key) }

    pub fn get_harness_dispatch_group(&self, key: &HarnessAttemptKey) -> StoreResult<Vec<HarnessScheduleRun>> { dispatch_group(&self.conn,key) }

    /// Bind a framing policy to the exact immutable singleton/group before wire
    /// effect. A later implementation cannot reinterpret the same occurrence.
    pub fn bind_harness_dispatch_frame(&self, keys: &[HarnessAttemptKey], policy: &str, sha256: &str) -> StoreResult<()> {
        bounded(policy, 100)?;
        if !hex_digest(sha256) { return Err(invalid("Harness frame digest is invalid")); }
        let tx = Transaction::new_unchecked(&self.conn,TransactionBehavior::Immediate)?;
        let runs = exact_attempt_scope(&tx,keys)?;
        let first = &runs[0];
        let scope = match &first.delivery_group_id { Some(group) => format!("group:{group}"), None => format!("attempt:{}",first.key.attempt_id) };
        let mut canonical: Vec<HarnessAttemptKey> = runs.iter().map(|run| run.key.clone()).collect();
        canonical.sort_by(|a,b| a.attempt_id.cmp(&b.attempt_id));
        let members = encode(&canonical)?;
        let existing: Option<(String,String,String)> = tx.query_row("SELECT member_keys_json,policy,frame_sha256 FROM harness_schedule_dispatch_frames WHERE scope_id=?1",params![scope], |row| Ok((row.get(0)?,row.get(1)?,row.get(2)?))).optional()?;
        if let Some(previous) = existing {
            if previous != (members,policy.into(),sha256.into()) { return Err(conflict("Harness dispatch frame was already bound to another snapshot")); }
            return Ok(());
        }
        for run in &runs {
            let unresolved: bool = tx.query_row("SELECT unresolved FROM harness_schedule_runs WHERE attempt_id=?1",params![run.key.attempt_id], |row| row.get(0))?;
            if !unresolved || run.finished_at_ms.is_some() || run.stop_requested_at_ms.is_some()
                || run.delivery != HarnessDeliveryState::NotSubmitted || run.sdk_message_id.is_some() || run.sdk_turn.is_some()
            {
                return Err(conflict("Harness dispatch frame must precede effective submission"));
            }
            if let Some(id) = &run.lease_id {
                let lease = read_lease(&tx,id)?.ok_or(HarnessScheduleStoreError::NotFound)?;
                if lease.effect_seen || lease.ownership != HarnessLeaseOwnership::Reserved || lease.stage.is_some() { return Err(conflict("Harness dispatch frame must precede the first RPC")); }
            }
        }
        tx.execute("INSERT INTO harness_schedule_dispatch_frames(scope_id,member_keys_json,policy,frame_sha256) VALUES(?1,?2,?3,?4)",params![scope,members,policy,sha256])?;
        tx.commit()?;
        Ok(())
    }

    /// Settle a consumed claim only with transactional evidence that no member
    /// ever reached reservation. A competing lease requires tracker handling.
    pub fn settle_harness_claim_before_reservation(&self, keys: &[HarnessAttemptKey], code: &str, at_ms: i64) -> StoreResult<Vec<HarnessScheduleRun>> {
        timestamp(at_ms)?;
        diagnostic_code(code)?;
        if code == "cancelled_before_submission" { return Err(invalid("User cancellation requires the schedule Stop path")); }
        let tx = Transaction::new_unchecked(&self.conn,TransactionBehavior::Immediate)?;
        let mut runs = exact_attempt_scope(&tx,keys)?;
        for run in &runs {
            let unresolved: bool = tx.query_row("SELECT unresolved FROM harness_schedule_runs WHERE attempt_id=?1",params![run.key.attempt_id], |row| row.get(0))?;
            if !unresolved || run.lease_id.is_some() || run.runtime_owner.is_some() || run.friday_turn_id.is_some()
                || run.sdk_message_id.is_some() || run.sdk_turn.is_some() || run.delivery != HarnessDeliveryState::NotSubmitted
                || run.finished_at_ms.is_some() || run.stop_requested_at_ms.is_some() || run.turn != HarnessTurnState::Submitting
                || run.cleanup != HarnessCleanupState::NotRequested || at_ms < run.accepted_at_ms
            { return Err(conflict("Harness occurrence may have acquired a turn; settle through its tracker")); }
        }
        for run in &mut runs {
            run.turn = HarnessTurnState::Failed;
            run.cleanup = HarnessCleanupState::Joined;
            run.finished_at_ms = Some(at_ms);
            run.code = Some(code.into());
            save_run(&tx,run,false)?;
            clear_current_harness_attempt_if_owned(&tx,run)?;
            tx.execute("INSERT OR IGNORE INTO harness_schedule_output_outbox(attempt_id,state,updated_at_ms) VALUES(?1,'pending',?2)",params![run.key.attempt_id,at_ms])?;
        }
        tx.commit()?;
        Ok(runs)
    }

    /// Global Stop pauses future admission while retaining consumed cursors,
    /// exact active receipts and destination generations/bindings.
    pub fn pause_all_harness_schedules(&self, at_ms: i64) -> StoreResult<usize> {
        timestamp(at_ms)?;
        let tx = Transaction::new_unchecked(&self.conn,TransactionBehavior::Immediate)?;
        let ids = {
            let mut statement = tx.prepare("SELECT id FROM automations WHERE trigger_type=?1 AND action_tool=?2 AND enabled=1 ORDER BY id")?;
            let rows = statement.query_map(params![HARNESS_TRIGGER,HARNESS_ACTION], |row| row.get::<_,String>(0))?.collect::<rusqlite::Result<Vec<_>>>()?;
            rows
        };
        for id in &ids {
            let current = read_record(&tx,id)?.ok_or_else(|| conflict("Harness pause requires its exact typed cursor"))?;
            let revision = current.revision.checked_add(1).ok_or_else(|| invalid("Harness schedule revision exhausted"))?;
            if let Some(attempt) = &current.active_attempt_id {
                if let Some(run) = read_run(&tx,attempt)? {
                    let run = exact_run(&tx,&run.key)?;
                    let already_paused: bool = tx.query_row("SELECT EXISTS(SELECT 1 FROM harness_schedule_pause_proofs WHERE automation_id=?1 AND current_revision=?2 AND attempt_id=?3 AND admitted_revision=?4 AND snapshot_sha256=?5 AND destination_generation=?6)",params![id,current.revision,run.key.attempt_id,run.key.definition_revision,run.key.snapshot_sha256,run.destination_generation], |row| row.get(0))?;
                    if current.last_attempt_id.as_ref() == Some(attempt) && run.key.automation_id == *id
                        && (current.revision == run.key.definition_revision || already_paused)
                        && current.destination_generation == run.destination_generation
                        && digest(&encode(&current.definition)?) == run.key.snapshot_sha256
                    {
                        tx.execute("INSERT INTO harness_schedule_pause_proofs(automation_id,current_revision,attempt_id,admitted_revision,snapshot_sha256,destination_generation,paused_at_ms) VALUES(?1,?2,?3,?4,?5,?6,?7)",params![id,revision,run.key.attempt_id,run.key.definition_revision,run.key.snapshot_sha256,run.destination_generation,at_ms])?;
                    }
                }
            }
            let changed = tx.execute("UPDATE automations SET enabled=0,revision=?2 WHERE id=?1 AND revision=?3 AND trigger_type=?4 AND action_tool=?5 AND enabled=1",params![id,revision,current.revision,HARNESS_TRIGGER,HARNESS_ACTION])?;
            let cursor_changed = tx.execute("UPDATE harness_schedule_cursor SET definition_revision=?2,blocked_code=NULL WHERE automation_id=?1 AND definition_revision=?3",params![id,revision,current.revision])?;
            if changed != 1 || cursor_changed != 1 { return Err(conflict("Harness schedule changed while pausing")); }
        }
        tx.commit()?;
        Ok(ids.len())
    }

    pub fn init_harness_schedule_schema(&self) -> StoreResult<()> {
        let tx = Transaction::new_unchecked(&self.conn, TransactionBehavior::Immediate)?;
        tx.execute_batch(
            "CREATE TABLE IF NOT EXISTS harness_schedule_cursor(
                automation_id TEXT PRIMARY KEY,definition_revision INTEGER NOT NULL,destination_generation INTEGER NOT NULL,
                next_due_ms INTEGER,floor_end_ms INTEGER,blocked_code TEXT,pruned_before_ms INTEGER);
             CREATE TABLE IF NOT EXISTS harness_schedule_bindings(
                automation_id TEXT NOT NULL,destination_generation INTEGER NOT NULL,target_json TEXT NOT NULL,
                PRIMARY KEY(automation_id,destination_generation));
             CREATE TABLE IF NOT EXISTS harness_schedule_runs(
                attempt_id TEXT PRIMARY KEY,automation_id TEXT NOT NULL,definition_revision INTEGER NOT NULL,
                scheduled_for_ms INTEGER,manual_request_id TEXT,request_sha256 TEXT NOT NULL,snapshot_sha256 TEXT NOT NULL,
                accepted_at_ms INTEGER NOT NULL,finished_at_ms INTEGER,unresolved INTEGER NOT NULL,delivery_group_id TEXT,lease_id TEXT,run_json TEXT);
             CREATE UNIQUE INDEX IF NOT EXISTS harness_schedule_timed_identity ON harness_schedule_runs(automation_id,definition_revision,scheduled_for_ms) WHERE scheduled_for_ms IS NOT NULL;
             CREATE UNIQUE INDEX IF NOT EXISTS harness_schedule_manual_identity ON harness_schedule_runs(automation_id,manual_request_id) WHERE manual_request_id IS NOT NULL;
             CREATE UNIQUE INDEX IF NOT EXISTS harness_schedule_one_unresolved ON harness_schedule_runs(automation_id) WHERE unresolved=1;
             CREATE INDEX IF NOT EXISTS harness_schedule_history_order ON harness_schedule_runs(automation_id,accepted_at_ms DESC,attempt_id DESC);
             CREATE TABLE IF NOT EXISTS harness_turn_leases(
                lease_id TEXT PRIMARY KEY,native_session_id TEXT NOT NULL,runtime_id TEXT NOT NULL,host_generation TEXT NOT NULL,
                ownership TEXT NOT NULL,state_revision INTEGER NOT NULL,lease_json TEXT NOT NULL,updated_at_ms INTEGER NOT NULL);
             CREATE UNIQUE INDEX IF NOT EXISTS harness_session_exclusive_owner ON harness_turn_leases(native_session_id) WHERE ownership!='\"released\"';
             CREATE INDEX IF NOT EXISTS harness_runtime_owners ON harness_turn_leases(runtime_id,host_generation);
             CREATE TABLE IF NOT EXISTS harness_turn_facts(
                lease_id TEXT NOT NULL,identity TEXT NOT NULL,fact_sha256 TEXT NOT NULL,PRIMARY KEY(lease_id,identity));
             CREATE TABLE IF NOT EXISTS harness_session_delivery_floors(native_session_id TEXT PRIMARY KEY,floor_end_ms INTEGER NOT NULL);
             CREATE TABLE IF NOT EXISTS harness_schedule_delivery_groups(group_id TEXT PRIMARY KEY,target_json TEXT NOT NULL,accepted_at_ms INTEGER NOT NULL);
             CREATE TABLE IF NOT EXISTS harness_schedule_delivery_group_members(group_id TEXT NOT NULL,attempt_id TEXT NOT NULL UNIQUE,PRIMARY KEY(group_id,attempt_id));
             CREATE TABLE IF NOT EXISTS harness_schedule_output_outbox(attempt_id TEXT PRIMARY KEY,state TEXT NOT NULL,attempt_count INTEGER NOT NULL DEFAULT 0,updated_at_ms INTEGER NOT NULL,error_code TEXT);
             CREATE INDEX IF NOT EXISTS harness_schedule_due_order ON harness_schedule_cursor(next_due_ms,automation_id) WHERE next_due_ms IS NOT NULL;
             CREATE TABLE IF NOT EXISTS harness_schedule_group_proofs(group_id TEXT PRIMARY KEY,member_keys_json TEXT NOT NULL);
             CREATE TABLE IF NOT EXISTS harness_schedule_dispatch_frames(scope_id TEXT PRIMARY KEY,member_keys_json TEXT NOT NULL,policy TEXT NOT NULL,frame_sha256 TEXT NOT NULL);
             CREATE TABLE IF NOT EXISTS harness_schedule_pause_proofs(automation_id TEXT NOT NULL,current_revision INTEGER NOT NULL,attempt_id TEXT NOT NULL,admitted_revision INTEGER NOT NULL,snapshot_sha256 TEXT NOT NULL,destination_generation INTEGER NOT NULL,paused_at_ms INTEGER NOT NULL,PRIMARY KEY(automation_id,current_revision));
             CREATE TABLE IF NOT EXISTS harness_schedule_integrity_diagnostics(scope_id TEXT PRIMARY KEY,code TEXT NOT NULL,observed_at_ms INTEGER NOT NULL);
             CREATE TABLE IF NOT EXISTS harness_runtime_join_proofs(runtime_id TEXT NOT NULL,host_generation TEXT NOT NULL,proof_id TEXT NOT NULL,proof_sha256 TEXT NOT NULL,PRIMARY KEY(runtime_id,host_generation,proof_id));")?;
        tx.commit()?;
        Ok(())
    }

    pub fn get_harness_schedule(&self, id: &str) -> StoreResult<Option<HarnessScheduleRecord>> {
        read_record(&self.conn, id)
    }

    pub fn list_harness_schedules(&self, limit: usize) -> StoreResult<Vec<HarnessScheduleRecord>> {
        let mut statement = self.conn.prepare("SELECT a.id FROM automations a JOIN harness_schedule_cursor c ON c.automation_id=a.id WHERE a.trigger_type=?1 AND a.action_tool=?2 ORDER BY (a.active_attempt_id IS NOT NULL) DESC,a.name,a.id LIMIT ?3")?;
        let ids = statement
            .query_map(
                params![HARNESS_TRIGGER, HARNESS_ACTION, limit.clamp(1, 500) as i64],
                |r| r.get::<_, String>(0),
            )?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        ids.iter()
            .map(|id| read_record(&self.conn, id)?.ok_or(HarnessScheduleStoreError::NotFound))
            .collect()
    }

    pub fn save_harness_schedule(
        &self,
        request: &HarnessScheduleSave,
    ) -> StoreResult<HarnessScheduleRecord> {
        bounded(&request.id, 200)?;
        timestamp(request.at_ms)?;
        if let Some(next) = request.next_due_ms {
            timestamp(next)?;
        }
        let raw = validate_definition(&request.definition)?;
        let tx = Transaction::new_unchecked(&self.conn, TransactionBehavior::Immediate)?;
        let current = read_record(&tx, &request.id)?;
        let (revision, generation) = if let Some(current) = current {
            if request.expected_revision != Some(current.revision) {
                return Err(conflict("Harness schedule changed; reload before saving"));
            }
            if current.active_attempt_id.is_some() {
                return Err(HarnessScheduleStoreError::Busy(
                    "Harness schedule has an unresolved occurrence".into(),
                ));
            }
            let revision = current
                .revision
                .checked_add(1)
                .ok_or_else(|| invalid("Harness schedule revision exhausted"))?;
            let generation = if current.definition.destination == request.definition.destination {
                current.destination_generation
            } else {
                current
                    .destination_generation
                    .checked_add(1)
                    .ok_or_else(|| invalid("Harness destination generation exhausted"))?
            };
            let changed = tx.execute("UPDATE automations SET name=?1,action_args=?2,enabled=?3,revision=?4,next_run=NULL WHERE id=?5 AND revision=?6 AND last_attempt_id IS ?7 AND active_attempt_id IS NULL AND trigger_type=?8 AND action_tool=?9",params![request.definition.title,raw,request.enabled,revision,request.id,current.revision,current.last_attempt_id,HARNESS_TRIGGER,HARNESS_ACTION])?;
            if changed != 1 {
                return Err(conflict("Harness schedule changed"));
            }
            (revision, generation)
        } else {
            if request.expected_revision.is_some() {
                return Err(HarnessScheduleStoreError::NotFound);
            }
            let exists: bool = tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM automations WHERE id=?1 UNION ALL SELECT 1 FROM harness_schedule_cursor WHERE automation_id=?1)",
                params![request.id],
                |r| r.get(0),
            )?;
            if exists {
                return Err(conflict(
                    "Automation ID belongs to another or deleted definition",
                ));
            }
            tx.execute("INSERT INTO automations(id,name,trigger_type,trigger_expr,action_tool,action_args,enabled,revision,timezone,next_run) VALUES(?1,?2,?3,'',?4,?5,?6,1,'UTC',NULL)",params![request.id,request.definition.title,HARNESS_TRIGGER,HARNESS_ACTION,raw,request.enabled])?;
            (1, 1)
        };
        tx.execute("INSERT INTO harness_schedule_cursor(automation_id,definition_revision,destination_generation,next_due_ms) VALUES(?1,?2,?3,?4) ON CONFLICT(automation_id) DO UPDATE SET definition_revision=excluded.definition_revision,destination_generation=excluded.destination_generation,next_due_ms=excluded.next_due_ms,blocked_code=NULL",params![request.id,revision,generation,request.next_due_ms])?;
        let saved = read_record(&tx, &request.id)?.ok_or(HarnessScheduleStoreError::NotFound)?;
        tx.commit()?;
        Ok(saved)
    }

    /// Revisioned pause/resume does not discard the cursor, binding or floor.
    pub fn set_harness_schedule_enabled(
        &self,
        id: &str,
        expected_revision: i64,
        enabled: bool,
    ) -> StoreResult<HarnessScheduleRecord> {
        let current = self
            .get_harness_schedule(id)?
            .ok_or(HarnessScheduleStoreError::NotFound)?;
        self.save_harness_schedule(&HarnessScheduleSave {
            id: id.into(),
            expected_revision: Some(expected_revision),
            definition: current.definition,
            enabled,
            next_due_ms: current.next_due_ms,
            at_ms: 0,
        })
    }

    pub fn delete_harness_schedule(&self, id: &str, expected_revision: i64) -> StoreResult<bool> {
        let tx = Transaction::new_unchecked(&self.conn, TransactionBehavior::Immediate)?;
        let Some(current) = read_record(&tx, id)? else {
            return Ok(false);
        };
        if current.revision != expected_revision {
            return Err(conflict("Harness schedule changed"));
        }
        if current.active_attempt_id.is_some() {
            return Err(HarnessScheduleStoreError::Busy(
                "Stop and resolve the active occurrence before deletion".into(),
            ));
        }
        tx.execute(
            "DELETE FROM automations WHERE id=?1 AND revision=?2 AND active_attempt_id IS NULL",
            params![id, expected_revision],
        )?;
        // Cursor/bindings/receipts deliberately outlive the editable definition.
        tx.commit()?;
        Ok(true)
    }

    pub fn claim_harness_schedule(
        &self,
        request: &HarnessScheduleClaim,
    ) -> StoreResult<HarnessScheduleClaimResult> {
        self.claim_harness_schedule_group(std::slice::from_ref(request))
    }

    /// Admit a planner-selected group atomically. No session or cursor change can
    /// survive a failed member, stale revision, target check or storage write.
    pub fn claim_harness_schedule_group(
        &self,
        requests: &[HarnessScheduleClaim],
    ) -> StoreResult<HarnessScheduleClaimResult> {
        let tx = Transaction::new_unchecked(&self.conn, TransactionBehavior::Immediate)?;
        let result = claim_harness_schedule_group_in_transaction(&tx,requests)?;
        tx.commit()?;
        Ok(result)
    }

    pub fn get_harness_session_lease(
        &self,
        lease_id: &str,
    ) -> StoreResult<Option<HarnessSessionLease>> {
        read_lease(&self.conn, lease_id)
    }

    pub fn active_harness_session_leases(
        &self,
        owner: &HarnessRuntimeOwner,
    ) -> StoreResult<Vec<HarnessSessionLease>> {
        let mut stmt=self.conn.prepare("SELECT lease_json FROM harness_turn_leases WHERE runtime_id=?1 AND host_generation=?2 AND ownership!='\"released\"' ORDER BY lease_id")?;
        let rows = stmt
            .query_map(params![owner.runtime_id, owner.host_generation], |row| {
                row.get::<_, String>(0)
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        rows.iter().map(|raw| decode(raw)).collect()
    }

    pub fn reserve_harness_turn(
        &self,
        request: &HarnessTurnReservation,
    ) -> StoreResult<HarnessSessionLease> {
        validate_key(&request.key)?;
        validate_candidate(&request.candidate)?;
        timestamp(request.at_ms)?;
        if request.candidate.metadata.turn.terminal()
            || request.candidate.metadata.correlation_lost
            || request.attempts.len() > 100
        {
            return Err(invalid(
                "Harness reservation candidate is not an initial owned turn",
            ));
        }
        if (request.origin == HarnessTurnOrigin::Schedule) != !request.attempts.is_empty() {
            return Err(invalid(
                "Harness scheduled ownership requires exact occurrence links",
            ));
        }
        let tx = Transaction::new_unchecked(&self.conn, TransactionBehavior::Immediate)?;
        if let Some(current) = read_lease(&tx, &request.key.lease_id)? {
            if current.key == request.key
                && current.origin == request.origin
                && current.attempts == request.attempts
                && current.reducer == request.candidate.reducer
                && current.metadata == request.candidate.metadata
                && current.ownership == HarnessLeaseOwnership::Reserved
            {
                return Ok(current);
            }
            return Err(conflict(
                "Harness lease ID already identifies another reservation",
            ));
        }
        validate_target(&tx, &request.key.target)?;
        if crate::dsh_host_actions::goals::session_occupied(&tx, &request.key.target.session_id)
            .map_err(HarnessScheduleStoreError::Storage)? {
            return Err(HarnessScheduleStoreError::Busy(
                "Harness session has an owned, closing or uncertain goal".into(),
            ));
        }
        let occupied:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM harness_turn_leases WHERE native_session_id=?1 AND ownership!='\"released\"')",params![request.key.target.session_id],|r|r.get(0))?;
        if occupied {
            return Err(HarnessScheduleStoreError::Busy(
                "Harness session has an owned or quarantined turn".into(),
            ));
        }
        if !request.attempts.is_empty() {
            exact_attempt_scope(&tx, &request.attempts)?;
        }
        let mut seen = HashSet::new();
        let mut group: Option<String> = None;
        for key in &request.attempts {
            if !seen.insert(&key.attempt_id) {
                return Err(invalid("Harness reservation repeats an occurrence"));
            }
            let mut run = exact_run(&tx, key)?;
            if run.target != request.key.target
                || run.lease_id.is_some()
                || run.finished_at_ms.is_some()
                || run.stop_requested_at_ms.is_some()
            {
                return Err(conflict(
                    "Harness occurrence is not available for this reservation",
                ));
            }
            if request.attempts.len() > 1 {
                let member_group = run.delivery_group_id.as_ref().ok_or_else(|| {
                    invalid("Harness grouped reservation requires admitted group membership")
                })?;
                if group.as_ref().is_some_and(|id| id != member_group) {
                    return Err(invalid(
                        "Harness occurrences belong to different delivery groups",
                    ));
                }
                group = Some(member_group.clone());
            }
            let active:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM harness_schedule_runs WHERE attempt_id=?1 AND unresolved=1)",params![key.attempt_id],|r|r.get(0))?;
            if !active {
                return Err(conflict("Harness occurrence is no longer unresolved"));
            }
            run.lease_id = Some(request.key.lease_id.clone());
            run.runtime_owner = Some(request.key.owner.clone());
            run.friday_turn_id = Some(request.key.friday_turn_id.clone());
            save_run(&tx, &run, true)?;
        }
        if let Some(group) = group {
            let count: i64 = tx.query_row(
                "SELECT COUNT(*) FROM harness_schedule_delivery_group_members WHERE group_id=?1",
                params![group],
                |r| r.get(0),
            )?;
            if count != request.attempts.len() as i64 {
                return Err(invalid(
                    "Harness reservation must include every admitted group member",
                ));
            }
        } else if request.attempts.len() == 1 {
            let run = exact_run(&tx, &request.attempts[0])?;
            if run.delivery_group_id.is_some() {
                return Err(invalid("A grouped occurrence cannot dispatch on its own"));
            }
        }
        let lease = HarnessSessionLease {
            key: request.key.clone(),
            origin: request.origin,
            attempts: request.attempts.clone(),
            state_revision: 1,
            reducer: request.candidate.reducer.clone(),
            metadata: request.candidate.metadata.clone(),
            ownership: HarnessLeaseOwnership::Reserved,
            effect_seen: false,
            stage: None,
            rpc_request_id: None,
            last_source_sequence: None,
            delivery: HarnessDeliveryState::NotSubmitted,
            cleanup: HarnessCleanupState::NotRequested,
            acquired_at_ms: request.at_ms,
            updated_at_ms: request.at_ms,
            code: None,
        };
        tx.execute("INSERT INTO harness_turn_leases(lease_id,native_session_id,runtime_id,host_generation,ownership,state_revision,lease_json,updated_at_ms) VALUES(?1,?2,?3,?4,?5,1,?6,?7)",params![lease.key.lease_id,lease.key.target.session_id,lease.key.owner.runtime_id,lease.key.owner.host_generation,encode(&lease.ownership)?,encode(&lease)?,request.at_ms])?;
        tx.commit()?;
        Ok(lease)
    }

    pub fn commit_harness_turn(
        &self,
        change: &HarnessTurnCommit,
    ) -> StoreResult<HarnessTurnCommitResult> {
        validate_key(&change.key)?;
        validate_candidate(&change.candidate)?;
        timestamp(change.at_ms)?;
        let identity = mutation_identity(change)?;
        let tx = Transaction::new_unchecked(&self.conn, TransactionBehavior::Immediate)?;
        let mut lease =
            read_lease(&tx, &change.key.lease_id)?.ok_or(HarnessScheduleStoreError::NotFound)?;
        if lease.key != change.key {
            return Err(conflict(
                "Harness commit authority does not match the exact lease",
            ));
        }
        if let Some((identity, hash)) = &identity {
            let previous: Option<String> = tx
                .query_row(
                    "SELECT fact_sha256 FROM harness_turn_facts WHERE lease_id=?1 AND identity=?2",
                    params![lease.key.lease_id, identity],
                    |r| r.get(0),
                )
                .optional()?;
            if let Some(previous) = previous {
                if &previous == hash {
                    return Ok(HarnessTurnCommitResult {
                        durable_state_revision: lease.state_revision,
                        duplicate: true,
                        disposition: disposition(&lease),
                        affected_attempt_ids: lease
                            .attempts
                            .iter()
                            .map(|key| key.attempt_id.clone())
                            .collect(),
                    });
                }
                let result = quarantine(&tx, &mut lease, change.at_ms, "source_identity_conflict")?;
                tx.commit()?;
                return Ok(result);
            }
        }
        if lease.state_revision != change.expected_state_revision {
            return Err(conflict("Harness reducer candidate is stale"));
        }
        if lease.ownership == HarnessLeaseOwnership::Released {
            return Err(conflict("Harness turn is already released"));
        }
        if lease.ownership == HarnessLeaseOwnership::Quarantined
            && !matches!(&change.mutation, HarnessTurnMutation::StopRequested)
        {
            return Err(HarnessScheduleStoreError::Quarantined(
                "Harness turn requires native joined cleanup".into(),
            ));
        }
        if lease.metadata.sdk_message_id.is_some()
            && lease.metadata.sdk_message_id != change.candidate.metadata.sdk_message_id
            || lease.metadata.sdk_turn.is_some()
                && lease.metadata.sdk_turn != change.candidate.metadata.sdk_turn
        {
            let result = quarantine(
                &tx,
                &mut lease,
                change.at_ms,
                "reducer_exact_turn_identity_changed",
            )?;
            tx.commit()?;
            return Ok(result);
        }
        let mut release = false;
        match &change.mutation {
            HarnessTurnMutation::BeforeRpc {
                stage,
                rpc_request_id,
            } => {
                if lease.ownership == HarnessLeaseOwnership::Stopping {
                    return Err(conflict("A stopping Harness turn cannot send another RPC"));
                }
                let initial_directory = *stage == HarnessRpcStage::WorkingDirectory
                    && lease.stage.is_none()
                    && lease.key.operation != HarnessTurnOperation::Resume;
                // Restoring a saved session must precede cwd/set: doing cwd/set
                // first could lazily manufacture an unknown upstream session.
                // The original effective Resume marker and ACK remain in the
                // content-free facts table when this later cwd marker is saved.
                let post_resume_directory = if *stage == HarnessRpcStage::WorkingDirectory
                    && lease.key.operation == HarnessTurnOperation::Resume
                    && lease.stage == Some(HarnessRpcStage::Resume)
                    && lease.effect_seen
                    && lease.ownership == HarnessLeaseOwnership::Acknowledged
                {
                    if let Some(resume_request_id) = lease.rpc_request_id {
                        resume_request_id != *rpc_request_id && tx.query_row(
                            "SELECT EXISTS(SELECT 1 FROM harness_turn_facts WHERE lease_id=?1 AND identity=?2)",
                            params![lease.key.lease_id,format!("ack:{}:{resume_request_id}",encode(&HarnessRpcStage::Resume)?)],
                            |row|row.get::<_,bool>(0),
                        )?
                    } else {
                        false
                    }
                } else {
                    false
                };
                let stage_valid = initial_directory
                    || post_resume_directory
                    || matches!(
                        (lease.key.operation, *stage),
                        (HarnessTurnOperation::Prompt, HarnessRpcStage::Prompt)
                            | (HarnessTurnOperation::Query, HarnessRpcStage::Query)
                            | (HarnessTurnOperation::Resume, HarnessRpcStage::Resume)
                            | (HarnessTurnOperation::Compact, HarnessRpcStage::Compact)
                            | (HarnessTurnOperation::Wait, HarnessRpcStage::Wait)
                    );
                if !stage_valid || (lease.effect_seen && !post_resume_directory) {
                    return Err(conflict(
                        "Harness RPC stage does not match its reservation or was already submitted",
                    ));
                }
                lease.stage = Some(*stage);
                lease.rpc_request_id = Some(*rpc_request_id);
                // cwd/set cannot enqueue an AI turn. Never clear effect_seen:
                // a preceding Resume remains effective after this cwd marker.
                if *stage != HarnessRpcStage::WorkingDirectory {
                    lease.effect_seen = true;
                    lease.delivery = HarnessDeliveryState::EffectivePending;
                    lease.ownership = HarnessLeaseOwnership::EffectivePending;
                }
            }
            HarnessTurnMutation::Acknowledged {
                stage,
                rpc_request_id,
                sdk_message_id,
            } => {
                if lease.stage != Some(*stage) || lease.rpc_request_id != Some(*rpc_request_id) {
                    let result =
                        quarantine(&tx, &mut lease, change.at_ms, "rpc_ack_identity_conflict")?;
                    tx.commit()?;
                    return Ok(result);
                }
                if sdk_message_id
                    .as_ref()
                    .is_some_and(|id| Some(id) != change.candidate.metadata.sdk_message_id.as_ref())
                {
                    return Err(conflict(
                        "Harness ACK and reducer message identities differ",
                    ));
                }
                if *stage != HarnessRpcStage::WorkingDirectory {
                    lease.delivery = HarnessDeliveryState::Acknowledged;
                    if lease.ownership != HarnessLeaseOwnership::Stopping {
                        lease.ownership = HarnessLeaseOwnership::Acknowledged;
                    }
                }
            }
            HarnessTurnMutation::Observed {
                source_sequence, ..
            } => {
                if lease
                    .last_source_sequence
                    .is_some_and(|last| *source_sequence <= last)
                {
                    let result =
                        quarantine(&tx, &mut lease, change.at_ms, "source_cursor_regressed")?;
                    tx.commit()?;
                    return Ok(result);
                }
                lease.last_source_sequence = Some(*source_sequence);
            }
            HarnessTurnMutation::ProvenPrewireFailure { code } => {
                bounded(code, 120)?;
                if lease.effect_seen {
                    return Err(conflict(
                        "Harness effective submission cannot be classified as prewire",
                    ));
                }
                if !matches!(
                    change.candidate.metadata.turn,
                    HarnessTurnState::Failed | HarnessTurnState::Interrupted
                ) {
                    return Err(invalid(
                        "Proved prewire failure requires a terminal reducer candidate",
                    ));
                }
                lease.code = Some(code.clone());
                release = true;
            }
            HarnessTurnMutation::SubmissionUncertain { code } => {
                bounded(code, 120)?;
                lease.code = Some(code.clone());
                lease.delivery = HarnessDeliveryState::Uncertain;
                lease.ownership = HarnessLeaseOwnership::Quarantined;
            }
            HarnessTurnMutation::StopRequested => {
                lease.cleanup = HarnessCleanupState::Requested;
                lease.ownership = HarnessLeaseOwnership::Stopping;
            }
            HarnessTurnMutation::ControlCompleted => {
                if !matches!(
                    lease.key.operation,
                    HarnessTurnOperation::Resume
                        | HarnessTurnOperation::Compact
                        | HarnessTurnOperation::Wait
                ) || !lease.attempts.is_empty()
                    || !lease.effect_seen
                    || lease.ownership == HarnessLeaseOwnership::Stopping
                {
                    return Err(invalid(
                        "Harness control completion does not prove this ownership is releasable",
                    ));
                }
                release = true;
            }
        }
        lease.reducer = change.candidate.reducer.clone();
        lease.metadata = change.candidate.metadata.clone();
        if lease.metadata.correlation_lost {
            lease.ownership = HarnessLeaseOwnership::Quarantined;
            lease.delivery = HarnessDeliveryState::Uncertain;
            lease.code = Some("correlation_lost".into());
            release = false;
        } else if lease.metadata.turn.terminal()
            && matches!(
                &change.mutation,
                HarnessTurnMutation::Observed { .. } | HarnessTurnMutation::Acknowledged { .. }
            )
        {
            if !lease.effect_seen {
                return Err(invalid(
                    "An unsubmitted Harness turn has no effective terminal evidence",
                ));
            }
            release = lease.ownership != HarnessLeaseOwnership::Stopping
                && lease.ownership != HarnessLeaseOwnership::Quarantined;
        }
        if release {
            lease.ownership = HarnessLeaseOwnership::Released;
        }
        lease.updated_at_ms = change.at_ms;
        lease.state_revision = lease
            .state_revision
            .checked_add(1)
            .ok_or_else(|| invalid("Harness lease revision exhausted"))?;
        if let Some((identity, hash)) = identity {
            let count: i64 = tx.query_row(
                "SELECT COUNT(*) FROM harness_turn_facts WHERE lease_id=?1",
                params![lease.key.lease_id],
                |r| r.get(0),
            )?;
            if count >= 4096 {
                let result = quarantine(&tx, &mut lease, change.at_ms, "source_receipt_limit")?;
                tx.commit()?;
                return Ok(result);
            }
            tx.execute(
                "INSERT INTO harness_turn_facts(lease_id,identity,fact_sha256) VALUES(?1,?2,?3)",
                params![lease.key.lease_id, identity, hash],
            )?;
        }
        save_lease(&tx, &lease)?;
        let affected = persist_lease_runs(&tx, &lease)?;
        let result = HarnessTurnCommitResult {
            durable_state_revision: lease.state_revision,
            duplicate: false,
            disposition: disposition(&lease),
            affected_attempt_ids: affected,
        };
        tx.commit()?;
        Ok(result)
    }

    pub fn request_harness_schedule_stop(
        &self,
        key: &HarnessAttemptKey,
        at_ms: i64,
    ) -> StoreResult<HarnessStopRequest> {
        timestamp(at_ms)?;
        let tx = Transaction::new_unchecked(&self.conn, TransactionBehavior::Immediate)?;
        let run = exact_run(&tx, key)?;
        let exact_group = dispatch_group(&tx,key)?;
        if let Some(id) = &run.lease_id {
            let mut lease = read_lease(&tx, id)?.ok_or(HarnessScheduleStoreError::NotFound)?;
            if exact_attempt_scope(&tx,&lease.attempts)? != exact_group { return Err(conflict("Harness Stop lease does not own the exact delivery group")); }
            if lease.ownership != HarnessLeaseOwnership::Released {
                lease.ownership = HarnessLeaseOwnership::Stopping;
                lease.cleanup = HarnessCleanupState::Requested;
                lease.updated_at_ms = at_ms;
                lease.state_revision = lease
                    .state_revision
                    .checked_add(1)
                    .ok_or_else(|| invalid("Harness lease revision exhausted"))?;
                save_lease(&tx, &lease)?;
                persist_lease_runs(&tx, &lease)?;
            }
            let attempts = lease.attempts.clone();
            let runtime_wide = lease.ownership != HarnessLeaseOwnership::Released;
            tx.commit()?;
            return Ok(HarnessStopRequest {
                attempts,
                lease: Some(lease),
                runtime_wide,
            });
        }
        let scope = dispatch_group(&tx,key)?;
        let attempts = scope.iter().map(|member| member.key.clone()).collect();
        for mut member in scope {
            if member.lease_id.is_some() { return Err(conflict("Harness group acquired a lease")); }
            if member.turn.terminal() { continue; }
            let unresolved: bool = tx.query_row("SELECT unresolved FROM harness_schedule_runs WHERE attempt_id=?1",params![member.key.attempt_id], |row| row.get(0))?;
            if !unresolved || member.delivery != HarnessDeliveryState::NotSubmitted || member.runtime_owner.is_some() || member.friday_turn_id.is_some() || member.sdk_message_id.is_some() || member.sdk_turn.is_some() { return Err(conflict("Harness unleased Stop has uncertain submission evidence")); }
            member.stop_requested_at_ms = Some(at_ms);
            member.turn = HarnessTurnState::Interrupted;
            member.cleanup = HarnessCleanupState::Joined;
            member.finished_at_ms = Some(at_ms);
            member.code = Some("cancelled_before_submission".into());
            save_run(&tx, &member, false)?;
            clear_current_harness_attempt_if_owned(&tx, &member)?;
            tx.execute("INSERT OR IGNORE INTO harness_schedule_output_outbox(attempt_id,state,updated_at_ms) VALUES(?1,'pending',?2)",params![member.key.attempt_id,at_ms])?;
        }
        tx.commit()?;
        Ok(HarnessStopRequest {
            attempts,
            lease: None,
            runtime_wide: false,
        })
    }

    pub fn record_harness_runtime_join(
        &self,
        owner: &HarnessRuntimeOwner,
        evidence: &HarnessJoinEvidence,
        at_ms: i64,
    ) -> StoreResult<HarnessJoinReduction> {
        bounded(&owner.runtime_id, 200)?;
        bounded(&owner.host_generation, 200)?;
        bounded(&evidence.proof_id, 200)?;
        timestamp(at_ms)?;
        if !evidence.authority_revoked || !evidence.child_terminal || !evidence.host_jobs_joined {
            return Err(invalid(
                "Harness cleanup requires revoked authority and joined SDK child and native jobs",
            ));
        }
        let proof_hash = digest(&encode(
            &evidence
                .candidates
                .iter()
                .map(|c| {
                    (
                        &c.key,
                        c.expected_state_revision,
                        &c.candidate.reducer,
                        &c.candidate.metadata,
                    )
                })
                .collect::<Vec<_>>(),
        )?);
        let tx = Transaction::new_unchecked(&self.conn, TransactionBehavior::Immediate)?;
        let old:Option<String>=tx.query_row("SELECT proof_sha256 FROM harness_runtime_join_proofs WHERE runtime_id=?1 AND host_generation=?2 AND proof_id=?3",params![owner.runtime_id,owner.host_generation,evidence.proof_id],|r|r.get(0)).optional()?;
        if let Some(old) = old {
            if old != proof_hash {
                return Err(conflict("Harness joined proof identity was reused"));
            }
            return Ok(HarnessJoinReduction::default());
        }
        let mut leases = Vec::new();
        {
            let mut stmt=tx.prepare("SELECT lease_json FROM harness_turn_leases WHERE runtime_id=?1 AND host_generation=?2 AND ownership!='\"released\"' ORDER BY lease_id")?;
            let rows = stmt
                .query_map(params![owner.runtime_id, owner.host_generation], |r| {
                    r.get::<_, String>(0)
                })?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            for raw in rows {
                leases.push(decode::<HarnessSessionLease>(&raw)?);
            }
        }
        let active_ids: HashSet<&str> = leases.iter().map(|l| l.key.lease_id.as_str()).collect();
        let mut supplied = HashSet::new();
        for candidate in &evidence.candidates {
            if candidate.key.owner != *owner || !supplied.insert(candidate.key.lease_id.as_str()) {
                return Err(invalid(
                    "Harness join candidates repeat or cross runtime ownership",
                ));
            }
            validate_candidate(&candidate.candidate)?;
            if !active_ids.contains(candidate.key.lease_id.as_str()) {
                let released = read_lease(&tx, &candidate.key.lease_id)?
                    .ok_or(HarnessScheduleStoreError::NotFound)?;
                if released.key != candidate.key
                    || released.ownership != HarnessLeaseOwnership::Released
                {
                    return Err(conflict("Harness join candidate identifies another lease"));
                }
            }
        }
        let mut result = HarnessJoinReduction::default();
        for mut lease in leases {
            let candidate = evidence
                .candidates
                .iter()
                .find(|c| c.key.lease_id == lease.key.lease_id)
                .ok_or_else(|| conflict("Harness join is missing an owned reducer candidate"))?;
            if candidate.key != lease.key
                || candidate.expected_state_revision != lease.state_revision
            {
                return Err(conflict("Harness joined reducer candidate is stale"));
            }
            if !candidate.candidate.metadata.turn.terminal()
                || (lease.metadata.turn.terminal()
                    && lease.metadata.turn != candidate.candidate.metadata.turn)
            {
                return Err(invalid(
                    "Joined Harness work requires a terminal reducer candidate preserving its outcome",
                ));
            }
            lease.reducer = candidate.candidate.reducer.clone();
            lease.metadata = candidate.candidate.metadata.clone();
            lease.ownership = HarnessLeaseOwnership::Released;
            lease.cleanup = HarnessCleanupState::Joined;
            lease.updated_at_ms = at_ms;
            lease.state_revision = lease
                .state_revision
                .checked_add(1)
                .ok_or_else(|| invalid("Harness lease revision exhausted"))?;
            save_lease(&tx, &lease)?;
            result
                .settled_attempt_ids
                .extend(persist_lease_runs(&tx, &lease)?);
            result.released_lease_ids.push(lease.key.lease_id.clone());
        }
        tx.execute("INSERT INTO harness_runtime_join_proofs(runtime_id,host_generation,proof_id,proof_sha256) VALUES(?1,?2,?3,?4)",params![owner.runtime_id,owner.host_generation,evidence.proof_id,proof_hash])?;
        tx.commit()?;
        Ok(result)
    }

    pub fn recover_harness_schedule_runs(
        &self,
        startup_id: &str,
        at_ms: i64,
    ) -> StoreResult<HarnessRecoveryReport> {
        bounded(startup_id, 200)?;
        timestamp(at_ms)?;
        let tx = Transaction::new_unchecked(&self.conn, TransactionBehavior::Immediate)?;
        let leases = {
            let mut statement = tx.prepare("SELECT lease_id,native_session_id,runtime_id,host_generation,ownership,CASE WHEN typeof(state_revision)='integer' THEN state_revision END,lease_json FROM harness_turn_leases WHERE ownership!='\"released\"' ORDER BY lease_id")?;
            let rows = statement.query_map([], |row| Ok((row.get::<_,String>(0)?,row.get::<_,String>(1)?,row.get::<_,String>(2)?,row.get::<_,String>(3)?,row.get::<_,String>(4)?,row.get::<_,Option<i64>>(5)?,row.get::<_,String>(6)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;
            rows
        };
        let mut result = HarnessRecoveryReport::default();
        for (id,session,runtime,generation,ownership,revision,raw) in leases {
            let diagnostic_scope = integrity_scope("lease", &id);
            let Ok(mut lease) = serde_json::from_str::<HarnessSessionLease>(&raw) else {
                // An unreadable lease remains indexed as owned. Never reconstruct
                // its members or release its destination from partial evidence.
                record_integrity_diagnostic(&tx, &diagnostic_scope, "lease_receipt_unreadable", at_ms)?;
                continue;
            };
            if lease.key.lease_id != id || lease.key.target.session_id != session
                || lease.key.owner.runtime_id != runtime || lease.key.owner.host_generation != generation
                || encode(&lease.ownership)? != ownership || Some(lease.state_revision) != revision
                || validate_key(&lease.key).is_err() || lease.state_revision < 1
            {
                record_integrity_diagnostic(&tx, &diagnostic_scope, "lease_identity_mismatch", at_ms)?;
                continue;
            }
            let Some(next_revision) = lease.state_revision.checked_add(1) else {
                record_integrity_diagnostic(&tx, &diagnostic_scope, "lease_revision_exhausted", at_ms)?;
                continue;
            };
            match validate_lease_attempt_scope(&tx, &lease) {
                Ok(()) => {}
                Err(error @ HarnessScheduleStoreError::Storage(_)) => return Err(error),
                Err(_) => {
                    // Membership cannot be proved (including pre-upgrade groups).
                    // Quarantine only the exact lease, leaving every run receipt,
                    // unresolved bit, active pointer and membership row untouched.
                    lease.ownership = HarnessLeaseOwnership::Quarantined;
                    lease.delivery = HarnessDeliveryState::Uncertain;
                    if lease.cleanup != HarnessCleanupState::NotRequested {
                        lease.cleanup = HarnessCleanupState::Unconfirmed;
                    }
                    lease.code = Some("unverifiable_attempt_scope".into());
                    lease.updated_at_ms = at_ms;
                    lease.state_revision = next_revision;
                    save_lease(&tx, &lease)?;
                    record_integrity_diagnostic(&tx, &diagnostic_scope, "unverifiable_attempt_scope", at_ms)?;
                    result.quarantined_lease_ids.push(id);
                    continue;
                }
            }
            let reducer_valid = lease.reducer.schema_version == HARNESS_REDUCER_VERSION
                && encode(&lease.reducer)?.len() <= HARNESS_REDUCER_MAX_BYTES;
            if reducer_valid && !lease.effect_seen
                && lease.ownership != HarnessLeaseOwnership::Quarantined
            {
                lease.ownership = HarnessLeaseOwnership::Released;
                lease.code = Some("restart_before_submission".into());
                result.released_prewire_lease_ids.push(id);
                result.interrupted_attempt_ids.extend(lease.attempts.iter().map(|key| key.attempt_id.clone()));
            } else {
                lease.ownership = HarnessLeaseOwnership::Quarantined;
                lease.delivery = HarnessDeliveryState::Uncertain;
                if lease.cleanup != HarnessCleanupState::NotRequested {
                    lease.cleanup = HarnessCleanupState::Unconfirmed;
                }
                lease.code = Some(if reducer_valid { "restart_submission_uncertain" } else { "unsupported_reducer_snapshot" }.into());
                result.quarantined_lease_ids.push(id);
            }
            lease.updated_at_ms = at_ms;
            lease.state_revision = next_revision;
            save_lease(&tx, &lease)?;
            persist_lease_runs(&tx, &lease)?;
        }
        let unleased = {
            let mut statement = tx.prepare("SELECT attempt_id,delivery_group_id,run_json FROM harness_schedule_runs WHERE unresolved=1 AND lease_id IS NULL ORDER BY attempt_id")?;
            let rows = statement.query_map([], |row| Ok((row.get::<_,String>(0)?,row.get::<_,Option<String>>(1)?,row.get::<_,Option<String>>(2)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;
            rows
        };
        let mut recovered = HashSet::new();
        let mut refused_scopes = HashSet::new();
        for (id,group,raw) in unleased {
            if recovered.contains(&id) { continue; }
            let diagnostic_scope = match &group {
                Some(group) => integrity_scope("group", group),
                None => integrity_scope("attempt", &id),
            };
            if refused_scopes.contains(&diagnostic_scope) { continue; }
            let seed = raw.as_deref().and_then(|raw| serde_json::from_str::<HarnessScheduleRun>(raw).ok());
            let Some(seed) = seed.filter(|run| run.key.attempt_id == id && run.delivery_group_id == group) else {
                record_integrity_diagnostic(&tx, &diagnostic_scope, "occurrence_receipt_unreadable", at_ms)?;
                refused_scopes.insert(diagnostic_scope);
                continue;
            };
            let scope = match dispatch_group(&tx, &seed.key) {
                Ok(scope) => scope,
                Err(error @ HarnessScheduleStoreError::Storage(_)) => return Err(error),
                Err(_) => {
                    record_integrity_diagnostic(&tx, &diagnostic_scope, "unverifiable_attempt_scope", at_ms)?;
                    refused_scopes.insert(diagnostic_scope);
                    continue;
                }
            };
            let mut safe = true;
            for member in &scope {
                let unresolved: bool = tx.query_row("SELECT unresolved FROM harness_schedule_runs WHERE attempt_id=?1", params![member.key.attempt_id], |row| row.get(0))?;
                if !unresolved || member.lease_id.is_some() || member.delivery != HarnessDeliveryState::NotSubmitted
                    || member.runtime_owner.is_some() || member.friday_turn_id.is_some()
                    || member.sdk_message_id.is_some() || member.sdk_turn.is_some()
                { safe = false; break; }
            }
            if !safe {
                record_integrity_diagnostic(&tx, &diagnostic_scope, "uncertain_unleased_scope", at_ms)?;
                refused_scopes.insert(diagnostic_scope);
                continue;
            }
            // All members are proven complete, exact and never reserved before
            // the first mutation. SQL/write errors still roll back and propagate.
            for mut run in scope {
                run.turn = HarnessTurnState::Interrupted;
                run.cleanup = HarnessCleanupState::Joined;
                run.finished_at_ms = Some(at_ms);
                run.code = Some("restart_before_reservation".into());
                save_run(&tx, &run, false)?;
                result.interrupted_attempt_ids.push(run.key.attempt_id.clone());
                recovered.insert(run.key.attempt_id.clone());
                clear_current_harness_attempt_if_owned(&tx, &run)?;
                tx.execute("INSERT OR IGNORE INTO harness_schedule_output_outbox(attempt_id,state,updated_at_ms) VALUES(?1,'pending',?2)", params![run.key.attempt_id,at_ms])?;
            }
        }
        tx.commit()?;
        Ok(result)
    }

    pub fn harness_schedule_history(
        &self,
        query: &HarnessHistoryQuery,
    ) -> StoreResult<HarnessHistoryPage> {
        let limit = query.limit.clamp(1, 100);
        let (before_ms, before_id) = query
            .before
            .as_ref()
            .map(|c| (c.accepted_at_ms, c.attempt_id.as_str()))
            .unwrap_or((i64::MAX, "\u{10ffff}"));
        let mut stmt=self.conn.prepare("SELECT run_json FROM harness_schedule_runs WHERE automation_id=?1 AND run_json IS NOT NULL AND (accepted_at_ms<?2 OR (accepted_at_ms=?2 AND attempt_id<?3)) ORDER BY accepted_at_ms DESC,attempt_id DESC LIMIT ?4")?;
        let rows = stmt
            .query_map(
                params![query.automation_id, before_ms, before_id, limit as i64 + 1],
                |r| r.get::<_, String>(0),
            )?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let mut items = rows
            .iter()
            .map(|raw| decode::<HarnessScheduleRun>(raw))
            .collect::<StoreResult<Vec<_>>>()?;
        let has_more = items.len() > limit;
        items.truncate(limit);
        let next = if has_more {
            items.last().map(|run| HarnessHistoryCursor {
                accepted_at_ms: run.accepted_at_ms,
                attempt_id: run.key.attempt_id.clone(),
            })
        } else {
            None
        };
        let pruned:bool=self.conn.query_row("SELECT EXISTS(SELECT 1 FROM harness_schedule_runs WHERE automation_id=?1 AND run_json IS NULL)",params![query.automation_id],|r|r.get(0))?;
        Ok(HarnessHistoryPage {
            items,
            next,
            earlier_records_unavailable: false,
            earlier_records_pruned: pruned,
        })
    }

    /// Retain compact identity tombstones, so pruning can never enable replay or
    /// forget a retained last-attempt compare-and-set. Active work is untouched.
    pub fn prune_harness_schedule_history(
        &self,
        at_ms: i64,
        retention: HarnessHistoryRetention,
    ) -> StoreResult<usize> {
        timestamp(at_ms)?;
        let age = i64::from(retention.days.max(1)).saturating_mul(86_400_000);
        let cutoff = at_ms.saturating_sub(age);
        let keep = retention.records_per_schedule.clamp(1, 10_000) as i64;
        let tx = Transaction::new_unchecked(&self.conn, TransactionBehavior::Immediate)?;
        let changed=tx.execute("UPDATE harness_schedule_runs SET run_json=NULL WHERE unresolved=0 AND run_json IS NOT NULL
            AND NOT EXISTS(SELECT 1 FROM harness_schedule_output_outbox o WHERE o.attempt_id=harness_schedule_runs.attempt_id AND o.state!='delivered')
            AND (accepted_at_ms<?1 OR attempt_id IN (SELECT r.attempt_id FROM harness_schedule_runs r WHERE r.automation_id=harness_schedule_runs.automation_id AND r.run_json IS NOT NULL AND r.unresolved=0 ORDER BY r.accepted_at_ms DESC,r.attempt_id DESC LIMIT -1 OFFSET ?2))",params![cutoff,keep])?;
        tx.commit()?;
        Ok(changed)
    }

    pub fn pending_harness_schedule_outputs(
        &self,
        limit: usize,
    ) -> StoreResult<Vec<HarnessScheduleRun>> {
        let mut stmt=self.conn.prepare("SELECT r.run_json FROM harness_schedule_output_outbox o JOIN harness_schedule_runs r ON r.attempt_id=o.attempt_id WHERE o.state!='delivered' AND r.run_json IS NOT NULL ORDER BY o.updated_at_ms,o.attempt_id LIMIT ?1")?;
        let rows = stmt
            .query_map(params![limit.clamp(1, 100) as i64], |r| {
                r.get::<_, String>(0)
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        rows.iter().map(|raw| decode(raw)).collect()
    }

    pub fn record_harness_schedule_output(
        &self,
        key: &HarnessAttemptKey,
        delivered: bool,
        error_code: Option<&str>,
        at_ms: i64,
    ) -> StoreResult<()> {
        timestamp(at_ms)?;
        if let Some(code) = error_code {
            bounded(code, 120)?;
        }
        let tx = Transaction::new_unchecked(&self.conn, TransactionBehavior::Immediate)?;
        let mut run = exact_run(&tx, key)?;
        let old: Option<String> = tx
            .query_row(
                "SELECT state FROM harness_schedule_output_outbox WHERE attempt_id=?1",
                params![key.attempt_id],
                |r| r.get(0),
            )
            .optional()?;
        let old = old.ok_or_else(|| invalid("Harness occurrence has no output receipt"))?;
        if old == "delivered" {
            return Ok(());
        }
        run.notification = if delivered {
            HarnessNotificationState::Delivered
        } else {
            HarnessNotificationState::Failed
        };
        // Only notification state changes; the execution and immutable target do
        // not change and this path never claims or submits another prompt.
        tx.execute("UPDATE harness_schedule_output_outbox SET state=?2,attempt_count=attempt_count+1,updated_at_ms=?3,error_code=?4 WHERE attempt_id=?1",params![key.attempt_id,if delivered{"delivered"}else{"failed"},at_ms,error_code])?;
        let unresolved: bool = tx.query_row(
            "SELECT unresolved FROM harness_schedule_runs WHERE attempt_id=?1",
            params![key.attempt_id],
            |r| r.get(0),
        )?;
        save_run(&tx, &run, unresolved)?;
        tx.commit()?;
        Ok(())
    }
}
