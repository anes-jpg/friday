use super::db::Database;
use rusqlite::{params, OptionalExtension};
use serde_json::Value;
use std::path::{Path, PathBuf};

const MAX_INVERSE_BYTES: usize = 16 * 1024 * 1024;

/// Native-only, single-file publication evidence. The Office integration must
/// hold destination ownership and verify these exact reviewed bytes before a
/// write; reserving an inverse neither grants approval nor changes the file.
pub(crate) struct OfficeWriteInverse<'a> {
    pub run_id: &'a str,
    pub action_id: &'a str,
    pub tool: &'a str,
    pub args: &'a Value,
    pub path: &'a Path,
    pub before: Option<&'a [u8]>,
    pub after: &'a [u8],
}

fn office_write_tool(tool: &str) -> bool {
    matches!(
        tool,
        "office.convert" | "office.recalculate" | "office.render"
    )
}

fn bounded_read(path: &Path) -> Result<Vec<u8>, String> {
    let size = std::fs::metadata(path).map_err(|e| e.to_string())?.len();
    if size > 16 * 1024 * 1024 {
        return Err("File exceeds the 16 MB undo receipt limit".into());
    }
    std::fs::read(path).map_err(|e| e.to_string())
}
impl Database {
    /// Store binary pre/postimages under the exact already-running Red action,
    /// using the existing inverse journal and undo implementation. One action
    /// may reserve one file only: multi-output publication needs its own durable
    /// reviewed contract rather than silently reusing a single-file receipt.
    pub(crate) fn prepare_office_write_inverse(
        &self,
        evidence: OfficeWriteInverse<'_>,
    ) -> Result<String, String> {
        if !office_write_tool(evidence.tool) {
            return Err("The binary inverse requires a supported native Office action.".into());
        }
        if evidence.after.len() > MAX_INVERSE_BYTES
            || evidence
                .before
                .is_some_and(|bytes| bytes.len() > MAX_INVERSE_BYTES)
        {
            return Err("Office publication exceeds the 16 MB undo receipt limit.".into());
        }
        let path = evidence
            .path
            .to_str()
            .filter(|path| !path.contains('\0'))
            .ok_or("Office publication requires an exact Unicode destination.")?;
        if !evidence.path.is_absolute() || evidence.path.file_name().is_none() {
            return Err("Office publication requires a captured absolute file destination.".into());
        }
        let id = uuid::Uuid::now_v7().to_string();
        let changed = self
            .conn
            .execute(
                "INSERT INTO inverse_receipts
             (id,run_id,action_id,operation,path,source,before_bytes,after_bytes,status)
             SELECT ?1,a.run_id,a.id,'write',?6,NULL,?7,?8,'prepared'
             FROM run_actions a JOIN runs r ON r.id=a.run_id
             WHERE a.id=?3 AND a.run_id=?2 AND a.tool_name=?4 AND a.args=?5
               AND a.tier='Red' AND a.status='running' AND a.reconcile_required=0
               AND r.status='running'
               AND NOT EXISTS (SELECT 1 FROM inverse_receipts i WHERE i.action_id=a.id)",
                params![
                    id,
                    evidence.run_id,
                    evidence.action_id,
                    evidence.tool,
                    evidence.args.to_string(),
                    path,
                    evidence.before,
                    evidence.after
                ],
            )
            .map_err(|error| error.to_string())?;
        if changed != 1 {
            return Err(
                "The exact reviewed Office action is unavailable or already has an inverse.".into(),
            );
        }
        Ok(id)
    }

    /// Promote only the captured receipt after owned read-back has verified its
    /// exact binary postimage. A late result cannot finish a cancelled, replaced,
    /// reconciliatory or unrelated action. Failure retains prepared evidence for
    /// reconciliation instead of advertising a safe undo or a safe retry.
    pub(crate) fn finish_office_write_inverse(
        &self,
        run_id: &str,
        action_id: &str,
        tool: &str,
        args: &Value,
        receipt_id: &str,
        observed_after: &[u8],
    ) -> Result<(), String> {
        if !office_write_tool(tool) || observed_after.len() > MAX_INVERSE_BYTES {
            return Err("Office publication read-back has an invalid tool or size.".into());
        }
        let changed = self
            .conn
            .execute(
                "UPDATE inverse_receipts SET status='valid'
             WHERE id=?1 AND run_id=?2 AND action_id=?3 AND operation='write'
               AND status='prepared' AND after_bytes=?6
               AND EXISTS (SELECT 1 FROM run_actions a JOIN runs r ON r.id=a.run_id
                 WHERE a.id=?3 AND a.run_id=?2 AND a.tool_name=?4 AND a.args=?5
                   AND a.tier='Red' AND a.status='running' AND a.reconcile_required=0
                   AND r.status='running')",
                params![
                    receipt_id,
                    run_id,
                    action_id,
                    tool,
                    args.to_string(),
                    observed_after
                ],
            )
            .map_err(|error| error.to_string())?;
        if changed != 1 {
            return Err("Office publication ownership or its verified bytes changed; reconcile the saved action.".into());
        }
        Ok(())
    }

    /// A download's postimage is unknown until the transfer is verified. Reserve
    /// its create-file inverse before any bytes arrive, then bind exact bytes.
    pub fn prepare_download_inverse(
        &self,
        run_id: &str,
        args: &Value,
        path: &Path,
    ) -> Result<String, String> {
        let encoded = serde_json::to_string(args).map_err(|e| e.to_string())?;
        let action=self.conn.query_row("SELECT id FROM run_actions WHERE run_id=?1 AND tool_name='browser.download' AND args=?2 AND status='running'",params![run_id,encoded],|row|row.get::<_,String>(0)).map_err(|e|format!("The download has no owning reviewed action: {e}"))?;
        self.prepare_inverse(
            run_id,
            &action,
            "fs.write",
            &serde_json::json!({"path":path,"content":""}),
        )?
        .ok_or("The download inverse could not be reserved.".into())
    }
    pub fn bind_download_inverse(&self, id: &str, bytes: &[u8]) -> Result<(), String> {
        if bytes.len() > 16 * 1024 * 1024 {
            return Err("Download exceeds the inverse receipt bound.".into());
        }
        let changed = self
            .conn
            .execute(
                "UPDATE inverse_receipts SET after_bytes=?1 WHERE id=?2 AND status='prepared'",
                params![bytes, id],
            )
            .map_err(|e| e.to_string())?;
        if changed != 1 {
            return Err("The download inverse changed during verification.".into());
        }
        Ok(())
    }
    pub fn invalidate_download_inverse(&self, id: &str) -> Result<(), String> {
        self.conn.execute("UPDATE inverse_receipts SET status='failed' WHERE id=?1 AND status IN ('prepared','valid')",params![id]).map_err(|e|e.to_string())?;
        Ok(())
    }
    /// The inverse and expected postimage are durable before a mutation starts.
    pub fn prepare_inverse(
        &self,
        run_id: &str,
        action_id: &str,
        tool: &str,
        args: &Value,
    ) -> Result<Option<String>, String> {
        let (operation, path, source, before, after) = match tool {
            "fs.write" => {
                let path =
                    crate::tools::resolve_user_path(args["path"].as_str().ok_or("Missing path")?);
                let before = if path.exists() {
                    Some(bounded_read(&path)?)
                } else {
                    None
                };
                let after = args["content"]
                    .as_str()
                    .ok_or("Missing content")?
                    .as_bytes()
                    .to_vec();
                if after.len() > 16 * 1024 * 1024 {
                    return Err("File exceeds the 16 MB undo receipt limit".into());
                }
                ("write", path, None, before, after)
            }
            "fs.move" => {
                let source = crate::tools::resolve_user_path(
                    args["source"].as_str().ok_or("Missing source")?,
                );
                let path = crate::tools::resolve_user_path(
                    args["destination"].as_str().ok_or("Missing destination")?,
                );
                if path.exists() {
                    return Err("Move destination already exists; choose a new destination".into());
                }
                if !source.is_file() {
                    return Ok(None);
                }
                (
                    "move",
                    path,
                    Some(source.to_string_lossy().to_string()),
                    None,
                    bounded_read(&source)?,
                )
            }
            _ => return Ok(None),
        };
        let id = uuid::Uuid::now_v7().to_string();
        self.conn
            .execute(
                "INSERT INTO inverse_receipts VALUES(?1,?2,?3,?4,?5,?6,?7,?8,'prepared')",
                params![
                    id,
                    run_id,
                    action_id,
                    operation,
                    path.to_string_lossy(),
                    source,
                    before,
                    after
                ],
            )
            .map_err(|e| e.to_string())?;
        Ok(Some(id))
    }
    pub fn finish_inverse(&self, id: &str, success: bool) -> Result<(), String> {
        self.conn
            .execute(
                "UPDATE inverse_receipts SET status=?1 WHERE id=?2 AND status='prepared'",
                params![if success { "valid" } else { "failed" }, id],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }
    pub fn valid_inverse(&self, run_id: &str) -> Result<Option<String>, String> {
        self.conn.query_row("SELECT id FROM inverse_receipts WHERE run_id=?1 AND status='valid' ORDER BY rowid DESC LIMIT 1",params![run_id],|r|r.get(0)).optional().map_err(|e|e.to_string())
    }
    pub fn undo_receipt(&self, id: Option<&str>) -> Result<String, String> {
        let receipt=self.conn.query_row("SELECT id,operation,path,source,before_bytes,after_bytes FROM inverse_receipts WHERE status='valid' AND (?1 IS NULL OR id=?1) ORDER BY rowid DESC LIMIT 1",params![id],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,String>(2)?,r.get::<_,Option<String>>(3)?,r.get::<_,Option<Vec<u8>>>(4)?,r.get::<_,Vec<u8>>(5)?))).optional().map_err(|e|e.to_string())?.ok_or("No valid file undo receipt is available")?;
        let (id, operation, path, source, before, after) = receipt;
        let target = PathBuf::from(&path);
        if bounded_read(&target)? != after {
            return Err(
                "Undo conflict: the file changed after this action; keep or reconcile those edits"
                    .into(),
            );
        }
        if operation == "move" && source.as_ref().is_some_and(|p| Path::new(p).exists()) {
            return Err("Undo conflict: the original path is now occupied".into());
        }
        // Claim once before touching disk. A crash while restoring leaves a receipt
        // requiring reconciliation rather than advertising a second safe undo.
        let changed = self
            .conn
            .execute(
                "UPDATE inverse_receipts SET status='restoring' WHERE id=?1 AND status='valid'",
                params![id],
            )
            .map_err(|e| e.to_string())?;
        if changed != 1 {
            return Err("Undo receipt has already been used".into());
        }
        let restored = match operation.as_str() {
            "write" => {
                if let Some(bytes) = before {
                    std::fs::write(&target, bytes)
                } else {
                    std::fs::remove_file(&target)
                }
            }
            "move" => std::fs::rename(&target, source.ok_or("Invalid move receipt")?),
            _ => return Err("Unsupported inverse operation".into()),
        };
        restored
            .map_err(|e| format!("Undo interrupted; reconcile the file before retrying: {e}"))?;
        self.conn
            .execute(
                "UPDATE inverse_receipts SET status='restored' WHERE id=?1",
                params![id],
            )
            .map_err(|e| e.to_string())?;
        Ok("Restored the file using its saved inverse operation.".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::memory::runs::{now_ms, RunRecord};
    use serde_json::json;

    struct OfficeFixture {
        db: Database,
        run: String,
        action: String,
        tool: String,
        args: Value,
        path: PathBuf,
    }

    impl OfficeFixture {
        fn new(tool: &str, tier: &str, status: &str) -> Self {
            Self::with_db(Database::open_in_memory().unwrap(), tool, tier, status)
        }

        fn with_db(db: Database, tool: &str, tier: &str, status: &str) -> Self {
            let run = uuid::Uuid::now_v7().to_string();
            let path = std::env::temp_dir().join(format!("friday-office-inverse-{run}.bin"));
            let args = json!({"source":"source.docx","destination":path,"format":"pdf"});
            db.create_run(&RunRecord {
                id: run.clone(),
                request_id: Some(format!("request-{run}")),
                thread_id: "office-thread".into(),
                project_id: None,
                provider_profile_id: Some("captured-provider".into()),
                utterance: "Convert this file".into(),
                status: "running".into(),
                created_at: now_ms(),
                updated_at: now_ms(),
            })
            .unwrap();
            let action = db.plan_action(&run, tool, &args, tier).unwrap();
            if status != "queued" {
                db.action_status(&action, status, None).unwrap();
            }
            Self {
                db,
                run,
                action,
                tool: tool.into(),
                args,
                path,
            }
        }

        fn evidence<'a>(
            &'a self,
            before: Option<&'a [u8]>,
            after: &'a [u8],
        ) -> OfficeWriteInverse<'a> {
            OfficeWriteInverse {
                run_id: &self.run,
                action_id: &self.action,
                tool: &self.tool,
                args: &self.args,
                path: &self.path,
                before,
                after,
            }
        }

        fn finish(&self, receipt: &str, after: &[u8]) -> Result<(), String> {
            self.db.finish_office_write_inverse(
                &self.run,
                &self.action,
                &self.tool,
                &self.args,
                receipt,
                after,
            )
        }

        fn receipts(&self) -> i64 {
            self.db
                .conn
                .query_row("SELECT COUNT(*) FROM inverse_receipts", [], |row| {
                    row.get(0)
                })
                .unwrap()
        }

        fn receipt_status(&self, receipt: &str) -> String {
            self.db
                .conn
                .query_row(
                    "SELECT status FROM inverse_receipts WHERE id=?1",
                    params![receipt],
                    |row| row.get(0),
                )
                .unwrap()
        }
    }

    #[test]
    fn dsh_office_binary_inverse_preserves_exact_bytes_and_existing_undo() {
        let fixture = OfficeFixture::new("office.convert", "Red", "running");
        let before = b"PK\x03\x04\0\xffbefore\x80";
        let after = b"%PDF-1.7\0\xffafter\x81";
        std::fs::write(&fixture.path, before).unwrap();
        let receipt = fixture
            .db
            .prepare_office_write_inverse(fixture.evidence(Some(before), after))
            .unwrap();
        assert_eq!(std::fs::read(&fixture.path).unwrap(), before);
        assert_eq!(fixture.db.valid_inverse(&fixture.run).unwrap(), None);
        let saved: (Option<Vec<u8>>, Vec<u8>, String) = fixture
            .db
            .conn
            .query_row(
                "SELECT before_bytes,after_bytes,action_id FROM inverse_receipts WHERE id=?1",
                params![receipt],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .unwrap();
        assert_eq!(
            saved,
            (
                Some(before.to_vec()),
                after.to_vec(),
                fixture.action.clone()
            )
        );
        std::fs::write(&fixture.path, after).unwrap();
        fixture
            .finish(&receipt, &std::fs::read(&fixture.path).unwrap())
            .unwrap();
        assert_eq!(
            fixture.db.valid_inverse(&fixture.run).unwrap(),
            Some(receipt.clone())
        );
        fixture
            .db
            .action_status(&fixture.action, "completed", None)
            .unwrap();
        fixture.db.undo_receipt(Some(&receipt)).unwrap();
        assert_eq!(std::fs::read(&fixture.path).unwrap(), before);
        assert!(fixture.db.undo_receipt(Some(&receipt)).is_err());
        std::fs::remove_file(&fixture.path).unwrap();
    }

    #[test]
    fn dsh_office_binary_inverse_removes_only_its_created_file_and_blocks_conflicts() {
        let fixture = OfficeFixture::new("office.recalculate", "Red", "running");
        let after = b"PK\x03\x04\0\xfe";
        let receipt = fixture
            .db
            .prepare_office_write_inverse(fixture.evidence(None, after))
            .unwrap();
        assert!(!fixture.path.exists());
        std::fs::write(&fixture.path, after).unwrap();
        fixture.finish(&receipt, after).unwrap();
        std::fs::write(&fixture.path, b"later edits").unwrap();
        assert!(fixture.db.undo_receipt(Some(&receipt)).is_err());
        assert_eq!(std::fs::read(&fixture.path).unwrap(), b"later edits");
        std::fs::write(&fixture.path, after).unwrap();
        fixture.db.undo_receipt(Some(&receipt)).unwrap();
        assert!(!fixture.path.exists());
    }

    #[test]
    fn dsh_office_binary_inverse_rejects_wrong_run_action_tool_and_full_arguments() {
        let fixture = OfficeFixture::new("office.convert", "Red", "running");
        let mut evidence = fixture.evidence(None, b"binary");
        evidence.run_id = "another-run";
        assert!(fixture.db.prepare_office_write_inverse(evidence).is_err());
        let mut evidence = fixture.evidence(None, b"binary");
        evidence.action_id = "another-action";
        assert!(fixture.db.prepare_office_write_inverse(evidence).is_err());
        let mut evidence = fixture.evidence(None, b"binary");
        evidence.tool = "office.recalculate";
        assert!(fixture.db.prepare_office_write_inverse(evidence).is_err());
        let changed_args =
            json!({"source":"different.docx","destination":fixture.path,"format":"pdf"});
        let mut evidence = fixture.evidence(None, b"binary");
        evidence.args = &changed_args;
        assert!(fixture.db.prepare_office_write_inverse(evidence).is_err());
        let mut evidence = fixture.evidence(None, b"binary");
        evidence.tool = "fs.write";
        assert!(fixture.db.prepare_office_write_inverse(evidence).is_err());
        assert_eq!(fixture.receipts(), 0);
    }

    #[test]
    fn dsh_office_binary_inverse_requires_live_red_action_without_reconciliation() {
        for (tier, status) in [
            ("Amber", "running"),
            ("Green", "running"),
            ("Red", "queued"),
            ("Red", "cancelled"),
            ("Red", "completed"),
            ("Red", "failed"),
            ("Red", "interrupted"),
        ] {
            let fixture = OfficeFixture::new("office.convert", tier, status);
            assert!(
                fixture
                    .db
                    .prepare_office_write_inverse(fixture.evidence(None, b"binary"))
                    .is_err(),
                "{tier}/{status}"
            );
            assert_eq!(fixture.receipts(), 0);
        }
        let fixture = OfficeFixture::new("office.convert", "Red", "running");
        fixture
            .db
            .conn
            .execute(
                "UPDATE run_actions SET reconcile_required=1 WHERE id=?1",
                params![fixture.action],
            )
            .unwrap();
        assert!(fixture
            .db
            .prepare_office_write_inverse(fixture.evidence(None, b"binary"))
            .is_err());
        assert_eq!(fixture.receipts(), 0);
    }

    #[test]
    fn dsh_office_binary_inverse_requires_live_run_and_captured_absolute_destination() {
        for status in [
            "cancelled",
            "completed",
            "failed",
            "interrupted",
            "awaiting_confirmation",
        ] {
            let fixture = OfficeFixture::new("office.convert", "Red", "running");
            fixture
                .db
                .conn
                .execute(
                    "UPDATE runs SET status=?1 WHERE id=?2",
                    params![status, fixture.run],
                )
                .unwrap();
            assert!(
                fixture
                    .db
                    .prepare_office_write_inverse(fixture.evidence(None, b"binary"))
                    .is_err(),
                "{status}"
            );
            assert_eq!(fixture.receipts(), 0);
        }
        let fixture = OfficeFixture::new("office.convert", "Red", "running");
        let mut evidence = fixture.evidence(None, b"binary");
        evidence.path = Path::new("relative.pdf");
        assert!(fixture.db.prepare_office_write_inverse(evidence).is_err());
        assert_eq!(fixture.receipts(), 0);
    }

    #[test]
    fn dsh_office_binary_inverse_cannot_reserve_second_file_or_replay_a_used_action() {
        for status in ["prepared", "valid", "failed", "restoring", "restored"] {
            let fixture = OfficeFixture::new("office.render", "Red", "running");
            let receipt = fixture
                .db
                .prepare_office_write_inverse(fixture.evidence(None, b"binary"))
                .unwrap();
            fixture
                .db
                .conn
                .execute(
                    "UPDATE inverse_receipts SET status=?1 WHERE id=?2",
                    params![status, receipt],
                )
                .unwrap();
            let second = fixture.path.with_extension("second.png");
            let mut evidence = fixture.evidence(None, b"another output");
            evidence.path = &second;
            assert!(
                fixture.db.prepare_office_write_inverse(evidence).is_err(),
                "{status}"
            );
            assert_eq!(fixture.receipts(), 1);
        }
    }

    #[test]
    fn dsh_office_binary_inverse_enforces_both_byte_limits_without_partial_reservation() {
        let fixture = OfficeFixture::new("office.convert", "Red", "running");
        let oversized = vec![0xff; MAX_INVERSE_BYTES + 1];
        assert!(fixture
            .db
            .prepare_office_write_inverse(fixture.evidence(None, &oversized))
            .is_err());
        assert!(fixture
            .db
            .prepare_office_write_inverse(fixture.evidence(Some(&oversized), b"after"))
            .is_err());
        assert_eq!(fixture.receipts(), 0);
        let receipt = fixture
            .db
            .prepare_office_write_inverse(fixture.evidence(None, b"after"))
            .unwrap();
        assert!(fixture.finish(&receipt, &oversized).is_err());
        assert_eq!(fixture.receipt_status(&receipt), "prepared");
    }

    #[test]
    fn dsh_office_binary_inverse_readback_must_match_and_promotion_is_single_use() {
        let fixture = OfficeFixture::new("office.convert", "Red", "running");
        let receipt = fixture
            .db
            .prepare_office_write_inverse(fixture.evidence(Some(b"before"), b"after"))
            .unwrap();
        assert!(fixture.finish(&receipt, b"different bytes").is_err());
        assert_eq!(fixture.receipt_status(&receipt), "prepared");
        assert_eq!(fixture.db.valid_inverse(&fixture.run).unwrap(), None);
        fixture.finish(&receipt, b"after").unwrap();
        assert!(fixture.finish(&receipt, b"after").is_err());
        assert_eq!(fixture.receipt_status(&receipt), "valid");
    }

    #[test]
    fn dsh_office_binary_inverse_late_completion_preserves_uncertain_prepared_evidence() {
        for field in ["action", "run", "reconcile", "args", "tier"] {
            let fixture = OfficeFixture::new("office.convert", "Red", "running");
            let receipt = fixture
                .db
                .prepare_office_write_inverse(fixture.evidence(Some(b"before"), b"after"))
                .unwrap();
            match field {
                "action" => {
                    fixture
                        .db
                        .action_status(&fixture.action, "cancelled", None)
                        .unwrap();
                }
                "run" => {
                    fixture
                        .db
                        .conn
                        .execute(
                            "UPDATE runs SET status='cancelled' WHERE id=?1",
                            params![fixture.run],
                        )
                        .unwrap();
                }
                "reconcile" => {
                    fixture
                        .db
                        .conn
                        .execute(
                            "UPDATE run_actions SET reconcile_required=1 WHERE id=?1",
                            params![fixture.action],
                        )
                        .unwrap();
                }
                "args" => {
                    fixture
                        .db
                        .conn
                        .execute(
                            "UPDATE run_actions SET args='{}' WHERE id=?1",
                            params![fixture.action],
                        )
                        .unwrap();
                }
                "tier" => {
                    fixture
                        .db
                        .conn
                        .execute(
                            "UPDATE run_actions SET tier='Amber' WHERE id=?1",
                            params![fixture.action],
                        )
                        .unwrap();
                }
                _ => unreachable!(),
            }
            assert!(fixture.finish(&receipt, b"after").is_err(), "{field}");
            assert_eq!(fixture.receipt_status(&receipt), "prepared");
            assert_eq!(fixture.db.valid_inverse(&fixture.run).unwrap(), None);
        }
    }

    #[test]
    fn dsh_office_binary_inverse_completion_never_selects_another_actions_receipt() {
        let fixture = OfficeFixture::new("office.convert", "Red", "running");
        let receipt = fixture
            .db
            .prepare_office_write_inverse(fixture.evidence(None, b"after"))
            .unwrap();
        let second_action = fixture
            .db
            .plan_action(&fixture.run, &fixture.tool, &fixture.args, "Red")
            .unwrap();
        fixture
            .db
            .action_status(&second_action, "running", None)
            .unwrap();
        let mut second_evidence = fixture.evidence(None, b"after");
        second_evidence.action_id = &second_action;
        let newer_receipt = fixture
            .db
            .prepare_office_write_inverse(second_evidence)
            .unwrap();
        assert_eq!(fixture.receipts(), 2);
        assert!(fixture
            .db
            .finish_office_write_inverse(
                &fixture.run,
                &second_action,
                &fixture.tool,
                &fixture.args,
                &receipt,
                b"after"
            )
            .is_err());
        assert!(fixture
            .db
            .finish_office_write_inverse(
                "another-run",
                &fixture.action,
                &fixture.tool,
                &fixture.args,
                &receipt,
                b"after"
            )
            .is_err());
        let changed_args = json!({"source":"changed.docx"});
        assert!(fixture
            .db
            .finish_office_write_inverse(
                &fixture.run,
                &fixture.action,
                &fixture.tool,
                &changed_args,
                &receipt,
                b"after"
            )
            .is_err());
        assert_eq!(fixture.receipt_status(&receipt), "prepared");
        fixture.finish(&receipt, b"after").unwrap();
        assert_eq!(fixture.receipt_status(&receipt), "valid");
        assert_eq!(fixture.receipt_status(&newer_receipt), "prepared");
        assert_eq!(
            fixture.db.valid_inverse(&fixture.run).unwrap(),
            Some(receipt)
        );
    }

    #[test]
    fn dsh_office_binary_inverse_distinguishes_empty_preimage_from_absent_file() {
        for before in [Some(b"".as_slice()), None] {
            let fixture = OfficeFixture::new("office.convert", "Red", "running");
            if let Some(bytes) = before {
                std::fs::write(&fixture.path, bytes).unwrap();
            }
            let receipt = fixture
                .db
                .prepare_office_write_inverse(fixture.evidence(before, b""))
                .unwrap();
            let saved_before: Option<Vec<u8>> = fixture
                .db
                .conn
                .query_row(
                    "SELECT before_bytes FROM inverse_receipts WHERE id=?1",
                    params![receipt],
                    |row| row.get(0),
                )
                .unwrap();
            assert_eq!(saved_before.as_deref(), before);
            std::fs::write(&fixture.path, b"").unwrap();
            fixture
                .finish(&receipt, &std::fs::read(&fixture.path).unwrap())
                .unwrap();
            fixture.db.undo_receipt(Some(&receipt)).unwrap();
            if before.is_some() {
                assert_eq!(std::fs::read(&fixture.path).unwrap(), b"");
                std::fs::remove_file(&fixture.path).unwrap();
            } else {
                assert!(!fixture.path.exists());
            }
        }
    }

    #[test]
    fn dsh_office_binary_inverse_survives_disk_reopen_and_real_cancellation_recovery() {
        for transition in ["cancel", "restart"] {
            let directory = std::env::temp_dir().join(format!(
                "friday-office-receipt-reopen-{}",
                uuid::Uuid::now_v7()
            ));
            std::fs::create_dir(&directory).unwrap();
            let database_path = directory.join("receipts.sqlite");
            let fixture = OfficeFixture::with_db(
                Database::open(&database_path).unwrap(),
                "office.convert",
                "Red",
                "running",
            );
            let before = b"PK\0\xfforiginal";
            let after = b"%PDF\0\xfenew";
            let receipt = fixture
                .db
                .prepare_office_write_inverse(fixture.evidence(Some(before), after))
                .unwrap();
            if transition == "cancel" {
                fixture.db.cancel_run_records(&fixture.run).unwrap();
            }
            let OfficeFixture {
                db,
                run,
                action,
                tool,
                args,
                path,
            } = fixture;
            drop(db);
            // Production Database::open performs recover_unfinished_runs; no
            // fixture-only row mutation stands in for the restart transition.
            let db = Database::open(&database_path).unwrap();
            let saved: (Option<Vec<u8>>, Vec<u8>, String) = db
                .conn
                .query_row(
                    "SELECT before_bytes,after_bytes,status FROM inverse_receipts WHERE id=?1",
                    params![receipt],
                    |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
                )
                .unwrap();
            assert_eq!(
                saved,
                (Some(before.to_vec()), after.to_vec(), "prepared".into())
            );
            let action_state: (String, bool) = db
                .conn
                .query_row(
                    "SELECT status,reconcile_required FROM run_actions WHERE id=?1",
                    params![action],
                    |row| Ok((row.get(0)?, row.get(1)?)),
                )
                .unwrap();
            assert_eq!(action_state, ("interrupted".into(), true));
            assert_eq!(db.valid_inverse(&run).unwrap(), None);
            assert!(db
                .finish_office_write_inverse(&run, &action, &tool, &args, &receipt, after)
                .is_err());
            assert!(db
                .prepare_office_write_inverse(OfficeWriteInverse {
                    run_id: &run,
                    action_id: &action,
                    tool: &tool,
                    args: &args,
                    path: &path,
                    before: Some(before),
                    after,
                })
                .is_err());
            assert!(db.undo_receipt(Some(&receipt)).is_err());
            assert!(!path.exists());
            let count: i64 = db
                .conn
                .query_row("SELECT COUNT(*) FROM inverse_receipts", [], |row| {
                    row.get(0)
                })
                .unwrap();
            assert_eq!(count, 1);
            drop(db);
            for name in [
                "receipts.sqlite",
                "receipts.sqlite-wal",
                "receipts.sqlite-shm",
            ] {
                let file = directory.join(name);
                if file.exists() {
                    std::fs::remove_file(file).unwrap();
                }
            }
            std::fs::remove_dir(directory).unwrap();
        }
    }

    #[test]
    fn persisted_undo_checks_subsequent_edits_and_is_single_use() {
        let db = Database::open_in_memory().unwrap();
        let id = uuid::Uuid::now_v7().to_string();
        let path = std::env::temp_dir().join(format!("friday-undo-{id}.txt"));
        std::fs::write(&path, b"before").unwrap();
        db.create_run(&RunRecord {
            id: id.clone(),
            request_id: None,
            thread_id: "thread-1".into(),
            project_id: None,
            provider_profile_id: None,
            utterance: "write".into(),
            status: "running".into(),
            created_at: now_ms(),
            updated_at: now_ms(),
        })
        .unwrap();
        let args = json!({"path":path.to_string_lossy(),"content":"after"});
        let action = db.plan_action(&id, "fs.write", &args, "Amber").unwrap();
        let receipt = db
            .prepare_inverse(&id, &action, "fs.write", &args)
            .unwrap()
            .unwrap();
        std::fs::write(&path, b"after").unwrap();
        db.finish_inverse(&receipt, true).unwrap();
        std::fs::write(&path, b"subsequent edit").unwrap();
        assert!(db.undo_receipt(Some(&receipt)).is_err());
        assert_eq!(std::fs::read(&path).unwrap(), b"subsequent edit");
        std::fs::write(&path, b"after").unwrap();
        db.undo_receipt(Some(&receipt)).unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), b"before");
        assert!(db.undo_receipt(Some(&receipt)).is_err());
        std::fs::remove_file(path).unwrap();
    }
}
