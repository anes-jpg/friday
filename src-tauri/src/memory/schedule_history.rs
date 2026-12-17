use super::db::{Database, DbAuditEntry, DbAutomation};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct AutomationAttempt {
    pub id: String,
    pub automation_id: String,
    pub started_at: i64,
    pub finished_at: Option<i64>,
    pub status: String,
    pub result: Option<String>,
    pub duration_ms: Option<i64>,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn automation(db: &Database, id: &str, due: i64) -> DbAutomation {
        let record = DbAutomation {
            id: id.into(),
            name: id.into(),
            trigger_type: "cron".into(),
            trigger_expr: "0 9 * * *".into(),
            action_tool: "system.info".into(),
            action_args: "{}".into(),
            enabled: true,
            last_run: None,
            next_run: Some(due),
            last_result: None,
            timezone: "UTC".into(),
            schedule: None,
            revision: 1,
            last_attempt_id: None,
        };
        db.insert_automation(&record).unwrap();
        db.get_automation(id).unwrap()
    }

    fn audit() -> DbAuditEntry {
        DbAuditEntry {
            id: uuid::Uuid::now_v7().to_string(),
            tool_name: "system.info".into(),
            args_hash: "fixture".into(),
            tier: "Green".into(),
            decision: "automation_completed".into(),
            duration_ms: 5,
            created_at: 25,
        }
    }

    fn active(db: &Database, id: &str) -> Option<String> {
        db.conn
            .query_row(
                "SELECT active_attempt_id FROM automations WHERE id=?1",
                params![id],
                |row| row.get(0),
            )
            .unwrap()
    }

    fn audits(db: &Database) -> i64 {
        db.conn
            .query_row("SELECT COUNT(*) FROM audit_log", [], |row| row.get(0))
            .unwrap()
    }

    #[test]
    fn schedule_admission_persists_exact_due_and_immutable_snapshot() {
        let db = Database::open_in_memory().unwrap();
        let original = automation(&db, "a", 10);
        let mut wrong_due = original.clone();
        wrong_due.next_run = Some(9);
        assert!(db
            .claim_reminder(&wrong_due, Some(20), true, 10)
            .unwrap()
            .is_none());
        assert!(db
            .claim_reminder(&original, Some(20), true, 9)
            .unwrap()
            .is_none());
        let admitted = db
            .claim_reminder(&original, Some(20), true, 10)
            .unwrap()
            .unwrap();
        assert_eq!(admitted.automation, original);
        assert_eq!(admitted.scheduled_for, Some(10));
        assert_eq!(
            active(&db, "a").as_deref(),
            Some(admitted.attempt_id.as_str())
        );
        let (revision, due, kind, raw): (i64, i64, String, String) = db.conn.query_row(
            "SELECT definition_revision,scheduled_for,admission_kind,snapshot_json FROM automation_history WHERE id=?1",
            params![admitted.attempt_id], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
        ).unwrap();
        assert_eq!(
            (revision, due, kind.as_str()),
            (original.revision, 10, "scheduled")
        );
        assert_eq!(
            serde_json::from_str::<DbAutomation>(&raw).unwrap(),
            original
        );
        assert_eq!(db.get_automation("a").unwrap().next_run, Some(20));
        assert!(db
            .claim_reminder(&original, Some(20), true, 10)
            .unwrap()
            .is_none());
        assert_eq!(db.automation_history("a").unwrap().len(), 1);
    }

    #[test]
    fn schedule_admission_rejects_payload_changes_even_without_revision_writer() {
        let db = Database::open_in_memory().unwrap();
        let original = automation(&db, "a", 10);
        db.conn
            .execute(
                "UPDATE automations SET action_args=?1 WHERE id='a'",
                params![r#"{"changed":true}"#],
            )
            .unwrap();
        assert!(db
            .claim_reminder(&original, Some(20), true, 25)
            .unwrap()
            .is_none());
        assert!(db.automation_history("a").unwrap().is_empty());
        assert!(active(&db, "a").is_none());
    }

    #[test]
    fn schedule_admission_manual_disabled_runs_keep_schedule_paused_and_reject_stale_definition() {
        let db = Database::open_in_memory().unwrap();
        let original = automation(&db, "a", 10);
        let mut edited = original.clone();
        edited.name = "Edited".into();
        db.insert_automation(&edited).unwrap();
        assert!(db
            .claim_reminder(&original, Some(30), false, 25)
            .unwrap()
            .is_none());
        let edited = db.get_automation("a").unwrap();
        db.set_automation_enabled(&edited, false, None).unwrap();
        let disabled = db.get_automation("a").unwrap();
        assert!(db
            .claim_reminder(&disabled, Some(30), true, 25)
            .unwrap()
            .is_none());
        let first = db
            .claim_reminder(&disabled, Some(30), false, 25)
            .unwrap()
            .unwrap();
        assert_eq!(first.scheduled_for, None);
        let running = db.get_automation("a").unwrap();
        assert!(!running.enabled && running.next_run.is_none());
        assert!(db
            .finish_reminder("a", &first.attempt_id, 26, "Completed: fixture", &audit())
            .unwrap());
        let completed = db.get_automation("a").unwrap();
        assert!(!completed.enabled && completed.next_run.is_none());
        let second = db
            .claim_reminder(&completed, Some(30), false, 27)
            .unwrap()
            .unwrap();
        assert_ne!(first.attempt_id, second.attempt_id);
        assert_eq!(db.automation_history("a").unwrap().len(), 2);
    }

    #[test]
    fn schedule_admission_duplicate_occurrence_stays_claimed_after_completion() {
        let db = Database::open_in_memory().unwrap();
        let original = automation(&db, "a", 10);
        let admitted = db
            .claim_reminder(&original, Some(20), true, 10)
            .unwrap()
            .unwrap();
        assert!(db
            .finish_reminder(
                "a",
                &admitted.attempt_id,
                11,
                "Completed: fixture",
                &audit()
            )
            .unwrap());
        // Simulate an erroneous rewind without a new definition revision. The
        // persistent occurrence index must still prevent a second execution.
        db.conn
            .execute("UPDATE automations SET next_run=10 WHERE id='a'", [])
            .unwrap();
        let rewound = db.get_automation("a").unwrap();
        assert!(db
            .claim_reminder(&rewound, Some(20), true, 25)
            .unwrap()
            .is_none());
        assert_eq!(db.get_automation("a").unwrap(), rewound);
        assert!(active(&db, "a").is_none());
        assert_eq!(db.automation_history("a").unwrap().len(), 1);
        assert_eq!(audits(&db), 1);
    }

    #[test]
    fn schedule_admission_settlement_matches_owner_attempt_and_is_idempotent() {
        let db = Database::open_in_memory().unwrap();
        let a = automation(&db, "a", 10);
        let b = automation(&db, "b", 10);
        let first = db.claim_reminder(&a, Some(20), true, 10).unwrap().unwrap();
        let other = db.claim_reminder(&b, Some(20), true, 10).unwrap().unwrap();
        assert!(!db
            .finish_reminder(
                "a",
                &other.attempt_id,
                11,
                "Completed: wrong owner",
                &audit()
            )
            .unwrap());
        assert_eq!(audits(&db), 0);
        assert_eq!(active(&db, "a").as_deref(), Some(first.attempt_id.as_str()));
        assert!(db
            .finish_reminder("a", &first.attempt_id, 11, "Completed: first", &audit())
            .unwrap());
        assert!(!db
            .finish_reminder("a", &first.attempt_id, 12, "Completed: duplicate", &audit())
            .unwrap());
        let current = db.get_automation("a").unwrap();
        let second = db
            .claim_reminder(&current, Some(30), true, 20)
            .unwrap()
            .unwrap();
        let running = db.get_automation("a").unwrap();
        assert!(!db
            .finish_reminder("a", &first.attempt_id, 21, "Completed: late", &audit())
            .unwrap());
        assert_eq!(db.get_automation("a").unwrap(), running);
        assert_eq!(
            active(&db, "a").as_deref(),
            Some(second.attempt_id.as_str())
        );
        assert_eq!(audits(&db), 1);
    }

    #[test]
    fn schedule_admission_pause_revision_retains_cancellation_settlement() {
        let db = Database::open_in_memory().unwrap();
        let original = automation(&db, "a", 10);
        db.set_automation_enabled(&original, false, None).unwrap();
        let disabled = db.get_automation("a").unwrap();
        let admitted = db
            .claim_reminder(&disabled, Some(20), false, 10)
            .unwrap()
            .unwrap();
        let running = db.get_automation("a").unwrap();
        db.set_automation_enabled(&running, false, None).unwrap();
        assert_eq!(
            active(&db, "a").as_deref(),
            Some(admitted.attempt_id.as_str())
        );
        assert!(db
            .finish_reminder(
                "a",
                &admitted.attempt_id,
                11,
                "Cancelled: stop everything",
                &audit()
            )
            .unwrap());
        let settled = db.get_automation("a").unwrap();
        assert!(!settled.enabled && settled.next_run.is_none());
        assert!(settled.last_result.unwrap().starts_with("Cancelled:"));
        assert!(active(&db, "a").is_none());
        assert_eq!(db.automation_history("a").unwrap()[0].status, "cancelled");
    }

    #[test]
    fn schedule_admission_one_shot_finish_cannot_disable_newer_control_revision() {
        let db = Database::open_in_memory().unwrap();
        let mut original = automation(&db, "a", 10);
        original.schedule = Some(serde_json::json!({"kind":"once"}));
        db.insert_automation(&original).unwrap();
        let original = db.get_automation("a").unwrap();
        let admitted = db
            .claim_reminder(&original, None, true, 10)
            .unwrap()
            .unwrap();
        let running = db.get_automation("a").unwrap();
        db.set_automation_enabled(&running, false, None).unwrap();
        let paused = db.get_automation("a").unwrap();
        db.set_automation_enabled(&paused, true, Some(30)).unwrap();
        assert!(db
            .finish_reminder(
                "a",
                &admitted.attempt_id,
                11,
                "Completed: old occurrence",
                &audit()
            )
            .unwrap());
        let saved = db.get_automation("a").unwrap();
        assert!(saved.enabled);
        assert_eq!(saved.next_run, Some(30));
        assert!(active(&db, "a").is_none());
    }

    #[test]
    fn schedule_admission_restart_interrupts_without_replay_and_is_idempotent() {
        let db = Database::open_in_memory().unwrap();
        let original = automation(&db, "a", 10);
        let admitted = db
            .claim_reminder(&original, Some(20), true, 10)
            .unwrap()
            .unwrap();
        db.init_schedule_schema().unwrap();
        let recovered = db.get_automation("a").unwrap();
        assert!(recovered.enabled && recovered.next_run == Some(20));
        assert!(active(&db, "a").is_none());
        assert_eq!(db.automation_history("a").unwrap()[0].status, "interrupted");
        assert!(!db
            .finish_reminder("a", &admitted.attempt_id, 11, "Completed: late", &audit())
            .unwrap());
        assert_eq!(audits(&db), 0);
        db.init_schedule_schema().unwrap();
        assert_eq!(db.get_automation("a").unwrap(), recovered);
        assert_eq!(db.automation_history("a").unwrap().len(), 1);
        assert!(db
            .claim_reminder(&original, Some(20), true, 25)
            .unwrap()
            .is_none());
        assert!(db
            .claim_reminder(&recovered, Some(30), true, 19)
            .unwrap()
            .is_none());
        let next = db
            .claim_reminder(&recovered, Some(30), true, 20)
            .unwrap()
            .unwrap();
        assert_ne!(next.attempt_id, admitted.attempt_id);
        assert_eq!(next.scheduled_for, Some(20));
    }

    #[test]
    fn schedule_admission_legacy_migration_preserves_data_without_fabricating_snapshot() {
        let db = Database {
            conn: rusqlite::Connection::open_in_memory().unwrap(),
        };
        db.conn.execute_batch("CREATE TABLE workspace_migrations(version INTEGER PRIMARY KEY,applied_at INTEGER NOT NULL);
            CREATE TABLE automations(id TEXT PRIMARY KEY,name TEXT NOT NULL,trigger_type TEXT NOT NULL,trigger_expr TEXT NOT NULL,
            action_tool TEXT NOT NULL,action_args TEXT NOT NULL,enabled INTEGER NOT NULL,last_run INTEGER,next_run INTEGER,last_result TEXT);
            CREATE TABLE automation_history(id TEXT PRIMARY KEY,automation_id TEXT NOT NULL,started_at INTEGER NOT NULL,finished_at INTEGER,status TEXT NOT NULL,result TEXT,duration_ms INTEGER);
            INSERT INTO automations VALUES('a','Legacy running','cron','0 9 * * *','system.info','{}',1,5,40,'Running');
            INSERT INTO automations VALUES('b','Legacy paused','cron','0 10 * * *','system.info','{}',0,6,NULL,'Completed: old');
            INSERT INTO automation_history VALUES('running','a',7,NULL,'running',NULL,NULL);
            INSERT INTO automation_history VALUES('finished','b',3,4,'completed','Completed: old',1);").unwrap();
        db.init_schedule_schema().unwrap();
        let running = db.get_automation("a").unwrap();
        let paused = db.get_automation("b").unwrap();
        assert_eq!(running.name, "Legacy running");
        assert_eq!(running.last_run, Some(5));
        assert_eq!(running.next_run, Some(40));
        assert_eq!(running.timezone, "UTC");
        assert!(running.schedule.is_none());
        assert_eq!(running.revision, 2);
        assert!(running.last_attempt_id.is_none());
        assert!(!paused.enabled && paused.next_run.is_none());
        assert_eq!(paused.last_result.as_deref(), Some("Completed: old"));
        assert_eq!(paused.revision, 1);
        assert!(paused.last_attempt_id.is_none());
        let (kind, revision, due, raw): (String, Option<i64>, Option<i64>, Option<String>) = db.conn.query_row(
            "SELECT admission_kind,definition_revision,scheduled_for,snapshot_json FROM automation_history WHERE id='running'", [],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
        ).unwrap();
        assert_eq!(kind, "legacy");
        assert!(revision.is_none() && due.is_none() && raw.is_none());
        assert_eq!(db.automation_history("a").unwrap()[0].status, "interrupted");
        assert_eq!(db.automation_history("b").unwrap()[0].status, "completed");
        db.init_schedule_schema().unwrap();
        assert_eq!(db.get_automation("a").unwrap(), running);
        assert_eq!(db.get_automation("b").unwrap(), paused);
    }

    #[test]
    fn schedule_admission_failed_settlement_rolls_back_history_summary_and_audit() {
        let db = Database::open_in_memory().unwrap();
        let original = automation(&db, "a", 10);
        let admitted = db
            .claim_reminder(&original, Some(20), true, 10)
            .unwrap()
            .unwrap();
        let running = db.get_automation("a").unwrap();
        db.conn.execute_batch("CREATE TRIGGER reject_reminder_audit BEFORE INSERT ON audit_log BEGIN SELECT RAISE(FAIL,'fixture audit failure'); END;").unwrap();
        let entry = audit();
        assert!(db
            .finish_reminder("a", &admitted.attempt_id, 11, "Completed: fixture", &entry)
            .is_err());
        assert_eq!(db.get_automation("a").unwrap(), running);
        assert_eq!(
            active(&db, "a").as_deref(),
            Some(admitted.attempt_id.as_str())
        );
        assert_eq!(db.automation_history("a").unwrap()[0].status, "running");
        assert_eq!(audits(&db), 0);
        db.conn
            .execute_batch("DROP TRIGGER reject_reminder_audit;")
            .unwrap();
        assert!(db
            .finish_reminder("a", &admitted.attempt_id, 11, "Completed: fixture", &entry)
            .unwrap());
        assert_eq!(audits(&db), 1);
    }

    #[test]
    fn schedule_admission_exact_receipt_restore_advances_revision_and_can_delete_own_create() {
        let db = Database::open_in_memory().unwrap();
        let previous = automation(&db, "a", 10);
        let mut edited = previous.clone();
        edited.name = "Edited".into();
        edited.next_run = Some(20);
        db.insert_automation(&edited).unwrap();
        let receipt = db.get_automation("a").unwrap();
        db.restore_automation(&previous, &receipt).unwrap();
        let restored = db.get_automation("a").unwrap();
        assert_eq!(restored.name, previous.name);
        assert_eq!(restored.next_run, previous.next_run);
        assert!(restored.revision > receipt.revision);
        assert!(db.restore_automation(&previous, &receipt).is_err());
        assert!(db.delete_automation_if_unchanged(&receipt).is_err());
        let created = automation(&db, "new", 20);
        db.delete_automation_if_unchanged(&created).unwrap();
        assert!(db.get_automation("new").is_err());
    }

    #[test]
    fn schedule_admission_rollback_receipt_rejects_edit_toggle_active_and_settled_runs() {
        for phase in ["edit", "toggle", "admitted", "settled"] {
            let db = Database::open_in_memory().unwrap();
            let previous = automation(&db, "a", 10);
            let mut edited = previous.clone();
            edited.name = "Own edit".into();
            edited.next_run = Some(20);
            db.insert_automation(&edited).unwrap();
            let receipt = db.get_automation("a").unwrap();
            match phase {
                "edit" => {
                    let mut newer = receipt.clone();
                    newer.name = "Newer edit".into();
                    db.insert_automation(&newer).unwrap();
                }
                "toggle" => {
                    db.set_automation_enabled(&receipt, false, None).unwrap();
                }
                _ => {
                    let admitted = db
                        .claim_reminder(&receipt, Some(30), true, 20)
                        .unwrap()
                        .unwrap();
                    if phase == "settled" {
                        assert!(db
                            .finish_reminder(
                                "a",
                                &admitted.attempt_id,
                                21,
                                "Completed: fixture",
                                &audit()
                            )
                            .unwrap());
                    }
                }
            }
            let before = db.get_automation("a").unwrap();
            let history = db.automation_history("a").unwrap().len();
            let audit_count = audits(&db);
            assert!(
                db.restore_automation(&previous, &receipt).is_err(),
                "{phase}"
            );
            assert!(
                db.delete_automation_if_unchanged(&receipt).is_err(),
                "{phase}"
            );
            assert_eq!(db.get_automation("a").unwrap(), before, "{phase}");
            assert_eq!(
                db.automation_history("a").unwrap().len(),
                history,
                "{phase}"
            );
            assert_eq!(audits(&db), audit_count, "{phase}");
        }
    }

    #[test]
    fn schedule_admission_active_definition_cannot_be_overwritten_and_deleted_run_keeps_history() {
        let db = Database::open_in_memory().unwrap();
        let original = automation(&db, "a", 10);
        let admitted = db
            .claim_reminder(&original, Some(20), true, 10)
            .unwrap()
            .unwrap();
        let running = db.get_automation("a").unwrap();
        assert!(db.insert_automation(&running).is_err());
        assert!(db.restore_automation(&original, &running).is_err());
        assert!(db.delete_automation_if_unchanged(&running).is_err());
        assert!(db.delete_automation("a").unwrap());
        assert!(db
            .finish_reminder(
                "a",
                &admitted.attempt_id,
                11,
                "Completed: deleted definition",
                &audit()
            )
            .unwrap());
        assert!(db.get_automation("a").is_err());
        assert_eq!(db.automation_history("a").unwrap()[0].status, "completed");
        assert_eq!(audits(&db), 1);
    }

    #[test]
    fn schedule_admission_identical_manual_summary_invalidates_rollback_receipt() {
        for enabled in [false, true] {
            let db = Database::open_in_memory().unwrap();
            let mut original = automation(&db, "a", 40);
            if !enabled {
                db.set_automation_enabled(&original, false, None).unwrap();
                original = db.get_automation("a").unwrap();
            }
            let first = db
                .claim_reminder(&original, original.next_run, false, 21)
                .unwrap()
                .unwrap();
            assert!(db
                .finish_reminder("a", &first.attempt_id, 21, "Completed: same", &audit())
                .unwrap());
            let previous = db.get_automation("a").unwrap();
            let mut edited = previous.clone();
            edited.name = "Own edit".into();
            db.insert_automation(&edited).unwrap();
            let receipt = db.get_automation("a").unwrap();
            let second = db
                .claim_reminder(&receipt, receipt.next_run, false, 21)
                .unwrap()
                .unwrap();
            assert!(db
                .finish_reminder("a", &second.attempt_id, 21, "Completed: same", &audit())
                .unwrap());
            let current = db.get_automation("a").unwrap();
            assert_ne!(current.last_attempt_id, receipt.last_attempt_id);
            assert_eq!(
                current.last_attempt_id.as_deref(),
                Some(second.attempt_id.as_str())
            );
            let mut identical_summary = current.clone();
            identical_summary.last_attempt_id = receipt.last_attempt_id.clone();
            assert_eq!(identical_summary, receipt);
            assert!(active(&db, "a").is_none());
            assert!(db.restore_automation(&previous, &receipt).is_err());
            assert!(db.delete_automation_if_unchanged(&receipt).is_err());
            assert!(db.insert_automation(&receipt).is_err());
            assert!(db
                .claim_reminder(&receipt, receipt.next_run, false, 21)
                .unwrap()
                .is_none());
            assert_eq!(db.get_automation("a").unwrap(), current);
            assert_eq!(db.automation_history("a").unwrap().len(), 2);
            assert_eq!(audits(&db), 2);
        }
    }

    #[test]
    fn schedule_admission_old_completion_does_not_touch_replacement_definition() {
        let db = Database::open_in_memory().unwrap();
        let original = automation(&db, "a", 10);
        let admitted = db
            .claim_reminder(&original, Some(20), true, 10)
            .unwrap()
            .unwrap();
        db.delete_automation("a").unwrap();
        let mut replacement = original.clone();
        replacement.name = "Replacement".into();
        replacement.next_run = Some(30);
        db.insert_automation(&replacement).unwrap();
        let replacement = db.get_automation("a").unwrap();
        assert!(db
            .finish_reminder(
                "a",
                &admitted.attempt_id,
                11,
                "Completed: old generation",
                &audit()
            )
            .unwrap());
        assert_eq!(db.get_automation("a").unwrap(), replacement);
        assert_eq!(db.automation_history("a").unwrap()[0].status, "completed");
        assert_eq!(audits(&db), 1);
    }
}

#[derive(Clone, Debug)]
pub struct ReminderAdmission {
    pub attempt_id: String,
    pub automation: DbAutomation,
    pub scheduled_for: Option<i64>,
}

impl Database {
    pub fn init_schedule_schema(&self) -> rusqlite::Result<()> {
        let columns: Vec<String> = {
            let mut stmt = self.conn.prepare("PRAGMA table_info(automations)")?;
            let rows = stmt.query_map([], |r| r.get(1))?;
            rows.collect::<rusqlite::Result<_>>()?
        };
        let tx = self.conn.unchecked_transaction()?;
        if !columns.iter().any(|column| column == "timezone") {
            tx.execute(
                "ALTER TABLE automations ADD COLUMN timezone TEXT NOT NULL DEFAULT 'UTC'",
                [],
            )?;
        }
        if !columns.iter().any(|column| column == "schedule_json") {
            tx.execute("ALTER TABLE automations ADD COLUMN schedule_json TEXT", [])?;
        }
        if !columns.iter().any(|column| column == "revision") {
            tx.execute(
                "ALTER TABLE automations ADD COLUMN revision INTEGER NOT NULL DEFAULT 1",
                [],
            )?;
        }
        if !columns.iter().any(|column| column == "active_attempt_id") {
            tx.execute(
                "ALTER TABLE automations ADD COLUMN active_attempt_id TEXT",
                [],
            )?;
        }
        if !columns.iter().any(|column| column == "last_attempt_id") {
            tx.execute(
                "ALTER TABLE automations ADD COLUMN last_attempt_id TEXT",
                [],
            )?;
        }
        tx.execute_batch("CREATE TABLE IF NOT EXISTS automation_history(id TEXT PRIMARY KEY,automation_id TEXT NOT NULL,started_at INTEGER NOT NULL,finished_at INTEGER,status TEXT NOT NULL,result TEXT,duration_ms INTEGER);
            INSERT OR IGNORE INTO workspace_migrations VALUES(3,unixepoch());")?;
        let history_columns: Vec<String> = {
            let mut stmt = tx.prepare("PRAGMA table_info(automation_history)")?;
            let rows = stmt.query_map([], |row| row.get(1))?;
            rows.collect::<rusqlite::Result<_>>()?
        };
        for (column, migration) in [
            ("definition_revision", "ALTER TABLE automation_history ADD COLUMN definition_revision INTEGER"),
            ("scheduled_for", "ALTER TABLE automation_history ADD COLUMN scheduled_for INTEGER"),
            ("admission_kind", "ALTER TABLE automation_history ADD COLUMN admission_kind TEXT NOT NULL DEFAULT 'legacy'"),
            ("snapshot_json", "ALTER TABLE automation_history ADD COLUMN snapshot_json TEXT"),
        ] {
            if !history_columns.iter().any(|existing| existing == column) {
                tx.execute(migration, [])?;
            }
        }
        tx.execute_batch("CREATE UNIQUE INDEX IF NOT EXISTS automation_history_occurrence
            ON automation_history(automation_id,definition_revision,scheduled_for) WHERE admission_kind='scheduled';
            INSERT OR IGNORE INTO workspace_migrations VALUES(5,unixepoch());")?;
        tx.execute("UPDATE automation_history SET status='interrupted',finished_at=unixepoch(),result='Application restarted during this attempt; no automatic replay' WHERE status='running'",[])?;
        tx.execute("UPDATE automations SET last_result='Interrupted: application restarted during this attempt',
            active_attempt_id=NULL,revision=CASE WHEN revision<9223372036854775807 THEN revision+1 ELSE revision END
            WHERE trigger_type!='harness' AND (last_result='Running' OR active_attempt_id IS NOT NULL)",[])?;
        tx.commit()
    }
    pub fn claim_reminder(
        &self,
        expected: &DbAutomation,
        next: Option<i64>,
        scheduled: bool,
        now: i64,
    ) -> rusqlite::Result<Option<ReminderAdmission>> {
        let tx = self.conn.unchecked_transaction()?;
        let Some(current) = self.get_automation(&expected.id).optional()? else {
            return Ok(None);
        };
        // Revision/due identity is necessary, but compare the complete captured
        // record too: legacy/raw writers and an intervening completed manual run
        // must not turn an old scan or rollback receipt into fresh authority.
        if current != *expected {
            return Ok(None);
        }
        let attempt_id = uuid::Uuid::now_v7().to_string();
        let scheduled_for = if scheduled { current.next_run } else { None };
        let snapshot = serde_json::to_string(&current)
            .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
        let changed = tx.execute(
            "UPDATE automations SET next_run=CASE WHEN enabled=1 THEN ?1 ELSE NULL END,
             last_result='Running',active_attempt_id=?2,last_attempt_id=?2 WHERE id=?3 AND revision=?4 AND next_run IS ?5
             AND active_attempt_id IS NULL AND COALESCE(last_result,'')!='Running'
             AND (?6=0 OR(enabled=1 AND next_run<=?7))",
            params![next, attempt_id, current.id, current.revision, current.next_run, scheduled, now],
        )?;
        if changed == 0 {
            return Ok(None);
        }
        let inserted = tx.execute(
            "INSERT OR IGNORE INTO automation_history
             (id,automation_id,started_at,finished_at,status,result,duration_ms,definition_revision,scheduled_for,admission_kind,snapshot_json)
             VALUES(?1,?2,?3,NULL,'running',NULL,NULL,?4,?5,?6,?7)",
            params![attempt_id, current.id, now, current.revision, scheduled_for,
                if scheduled { "scheduled" } else { "manual" }, snapshot],
        )?;
        if inserted != 1 {
            // A previously settled occurrence retains its identity. Dropping
            // this uncommitted transaction also rolls back the summary claim.
            return Ok(None);
        }
        tx.commit()?;
        Ok(Some(ReminderAdmission {
            attempt_id,
            automation: current,
            scheduled_for,
        }))
    }
    pub fn finish_reminder(
        &self,
        id: &str,
        attempt: &str,
        now: i64,
        result: &str,
        audit: &DbAuditEntry,
    ) -> rusqlite::Result<bool> {
        let tx = self.conn.unchecked_transaction()?;
        let saved: Option<(i64, String)> = tx
            .query_row(
                "SELECT definition_revision,snapshot_json FROM automation_history
             WHERE id=?1 AND automation_id=?2 AND status='running'",
                params![attempt, id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()?;
        let Some((revision, raw)) = saved else {
            return Ok(false);
        };
        let snapshot: DbAutomation = serde_json::from_str(&raw).map_err(|error| {
            rusqlite::Error::FromSqlConversionFailure(
                0,
                rusqlite::types::Type::Text,
                Box::new(error),
            )
        })?;
        if snapshot.id != id
            || snapshot.revision != revision
            || snapshot.action_tool != audit.tool_name
        {
            return Err(rusqlite::Error::QueryReturnedNoRows);
        }
        let once = snapshot
            .schedule
            .as_ref()
            .is_some_and(|schedule| schedule["kind"] == "once");
        let changed = tx.execute(
            "UPDATE automation_history SET finished_at=?1,status=?2,result=?3,duration_ms=?4
             WHERE id=?5 AND automation_id=?6 AND definition_revision=?7 AND status='running'",
            params![
                now,
                if result.starts_with("Cancelled:") {
                    "cancelled"
                } else if result.starts_with("Failed:") {
                    "failed"
                } else {
                    "completed"
                },
                result,
                audit.duration_ms,
                attempt,
                id,
                revision
            ],
        )?;
        if changed != 1 {
            return Ok(false);
        }
        // Stop/toggle invalidate future admissions but retain this exact active
        // pointer. Always settle its history; never restore enabled/next_run,
        // and do not disable a one-shot occurrence changed by a newer control.
        // Deletion or a replacement pointer simply leaves no summary to update.
        tx.execute(
            "UPDATE automations SET last_run=?1,last_result=?2,active_attempt_id=NULL,
             enabled=CASE WHEN ?3 AND revision=?4 THEN 0 ELSE enabled END
             WHERE id=?5 AND active_attempt_id=?6",
            params![now, result, once, revision, id, attempt],
        )?;
        tx.execute(
            "INSERT INTO audit_log VALUES(?1,?2,?3,?4,?5,?6,?7)",
            params![
                audit.id,
                audit.tool_name,
                audit.args_hash,
                audit.tier,
                audit.decision,
                audit.duration_ms,
                audit.created_at
            ],
        )?;
        tx.commit()?;
        Ok(true)
    }
    pub fn automation_history(&self, id: &str) -> rusqlite::Result<Vec<AutomationAttempt>> {
        let mut stmt=self.conn.prepare("SELECT id,automation_id,started_at,finished_at,status,result,duration_ms FROM automation_history WHERE automation_id=?1 ORDER BY started_at DESC LIMIT 100")?;
        let rows = stmt.query_map(params![id], |r| {
            Ok(AutomationAttempt {
                id: r.get(0)?,
                automation_id: r.get(1)?,
                started_at: r.get(2)?,
                finished_at: r.get(3)?,
                status: r.get(4)?,
                result: r.get(5)?,
                duration_ms: r.get(6)?,
            })
        })?;
        rows.collect()
    }
}
