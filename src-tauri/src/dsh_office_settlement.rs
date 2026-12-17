//! Durably settle a promoted Office publication before its supervised worker exits.
//! No authority callback, filesystem access, or state lock belongs under this
//! database transaction. Cancellation cannot erase an already-published postimage.

use crate::agent::runs::RunContext;
use crate::memory::db::Database;
use crate::tools::{RiskTier, ToolExecutionResult};
use rusqlite::{params, OptionalExtension};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::sync::atomic::Ordering;

const MAX_POSTIMAGE_BYTES: usize = 16 * 1024 * 1024;
const RECONCILE_RECEIPT: &str = "reconcile_required";

struct NativeAction {
    run_id: String,
    tool: String,
    args: String,
    tier: String,
    status: String,
    reconcile_required: bool,
    outcome: Option<String>,
    run_status: String,
}

struct Receipt {
    run_id: String,
    action_id: String,
    operation: String,
    path: String,
    source: Option<String>,
    after: Vec<u8>,
    status: String,
}

/// Called by the supervised publication worker immediately after byte read-back
/// and receipt promotion. Intentionally do not call context.check(): a cancelled
/// caller still owes the journal its actual publication evidence.
pub(crate) fn settle(
    context: &RunContext,
    id: &str,
    tool: &str,
    args: &Value,
    result: &ToolExecutionResult,
) -> Result<(), String> {
    let db = context
        .db
        .lock()
        .map_err(|_| "Office publication settlement cannot open its native journal.")?;
    settle_db(
        &db,
        &context.run.id,
        id,
        tool,
        args,
        result,
        context.cancelled.load(Ordering::Acquire),
    )
}

fn settlement_outcome(result: &ToolExecutionResult, reconcile: bool) -> Result<Value, String> {
    let mut outcome = result
        .output
        .as_object()
        .cloned()
        .ok_or("Office publication has no structured success evidence.")?;
    // Keep the original output fields and full successful worker result. The
    // top-level mask and native reconciliation flag control whether undo is safe.
    for reserved in ["toolResult", "officeSettlement", "undoable"] {
        if outcome.contains_key(reserved) {
            return Err("Office output conflicts with native settlement evidence.".into());
        }
    }
    outcome.insert(
        "toolResult".into(),
        serde_json::to_value(result).map_err(|error| error.to_string())?,
    );
    outcome.insert(
        "officeSettlement".into(),
        json!(if reconcile {
            "reconcile_required"
        } else {
            "completed"
        }),
    );
    outcome.insert("undoable".into(), json!(!reconcile));
    Ok(Value::Object(outcome))
}

fn uncertain(receipt: &str) -> String {
    format!(
        "Office output was published, but its action was interrupted before settlement. \
         Exact output and receipt {receipt} were retained; reconcile the saved action before undo or retry."
    )
}

fn settle_db(
    db: &Database,
    run_id: &str,
    id: &str,
    tool: &str,
    args: &Value,
    result: &ToolExecutionResult,
    cancelled: bool,
) -> Result<(), String> {
    if !matches!(
        tool,
        "office.convert" | "office.recalculate" | "office.render"
    ) || result.tool_name != tool
        || result.args != *args
        || result.tier != RiskTier::Red
        || !result.allowed
        || !result.undoable
        || result.output["isError"].as_bool() == Some(true)
    {
        return Err("Office settlement requires its exact successful Red tool result.".into());
    }
    let receipt_id = result
        .receipt_id
        .as_deref()
        .filter(|id| !id.is_empty())
        .ok_or("Office settlement has no exact promoted receipt.")?;
    let destination = args["destination"]
        .as_str()
        .ok_or("Office settlement has no approved destination.")?;
    let published_path = result.output["publishedPath"]
        .as_str()
        .ok_or("Office settlement has no captured publication path.")?;
    let output_bytes = result.output["output"]["bytes"]
        .as_u64()
        .filter(|bytes| *bytes <= MAX_POSTIMAGE_BYTES as u64)
        .ok_or("Office settlement has no bounded output byte count.")?;
    let output_hash = result.output["output"]["sha256"]
        .as_str()
        .filter(|hash| {
            hash.len() == 64
                && hash
                    .bytes()
                    .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
        })
        .ok_or("Office settlement has no exact output SHA-256.")?;
    if result.output["kind"] != "officePublication"
        || result.output["actionId"].as_str() != Some(id)
        || result.output["tool"].as_str() != Some(tool)
        || result.output["owner"]["runId"].as_str() != Some(run_id)
        || result.output["destination"].as_str() != Some(destination)
        || result.output["receiptId"].as_str() != Some(receipt_id)
        || result.output["published"].as_bool() != Some(true)
        || result.output["verified"].as_bool() != Some(true)
        || result.output["output"]["mediaType"]
            .as_str()
            .map_or(true, str::is_empty)
    {
        return Err("Office settlement output does not match its captured publication.".into());
    }

    let tx = db
        .conn
        .unchecked_transaction()
        .map_err(|error| error.to_string())?;
    let native = tx
        .query_row(
            "SELECT a.run_id,a.tool_name,a.args,a.tier,a.status,a.reconcile_required,a.outcome,r.status
             FROM run_actions a JOIN runs r ON r.id=a.run_id WHERE a.id=?1",
            params![id],
            |row| {
                Ok(NativeAction {
                    run_id: row.get(0)?,
                    tool: row.get(1)?,
                    args: row.get(2)?,
                    tier: row.get(3)?,
                    status: row.get(4)?,
                    reconcile_required: row.get(5)?,
                    outcome: row.get(6)?,
                    run_status: row.get(7)?,
                })
            },
        )
        .optional()
        .map_err(|error| error.to_string())?
        .ok_or("Office settlement has no exact durable action and run.")?;
    let saved_args: Value = serde_json::from_str(&native.args)
        .map_err(|_| "Office settlement action arguments are unreadable.")?;
    if native.run_id != run_id
        || native.tool != tool
        || saved_args != *args
        || native.tier != "Red"
        || !matches!(
            native.status.as_str(),
            "running" | "completed" | "interrupted"
        )
        || !matches!(
            native.run_status.as_str(),
            "queued"
                | "running"
                | "awaiting_confirmation"
                | "completed"
                | "failed"
                | "cancelled"
                | "interrupted"
        )
    {
        return Err("Office settlement action identity, tier or lifecycle changed.".into());
    }
    let receipt = tx
        .query_row(
            "SELECT run_id,action_id,operation,path,source,after_bytes,status
             FROM inverse_receipts WHERE id=?1
               AND length(after_bytes)<=?2
               AND (before_bytes IS NULL OR length(before_bytes)<=?2)",
            params![receipt_id, MAX_POSTIMAGE_BYTES as i64],
            |row| {
                Ok(Receipt {
                    run_id: row.get(0)?,
                    action_id: row.get(1)?,
                    operation: row.get(2)?,
                    path: row.get(3)?,
                    source: row.get(4)?,
                    after: row.get(5)?,
                    status: row.get(6)?,
                })
            },
        )
        .optional()
        .map_err(|error| error.to_string())?
        .ok_or("Office settlement has no bounded promoted receipt.")?;
    if receipt.run_id != run_id
        || receipt.action_id != id
        || receipt.operation != "write"
        || receipt.source.is_some()
        || receipt.path != published_path
        || receipt.after.len() as u64 != output_bytes
        || format!("{:x}", Sha256::digest(&receipt.after)) != output_hash
    {
        return Err("Office settlement receipt, destination or exact postimage changed.".into());
    }

    let previous = native
        .outcome
        .as_deref()
        .map(serde_json::from_str::<Value>)
        .transpose()
        .map_err(|_| "Office settlement found an unreadable existing outcome.")?;
    let completed = settlement_outcome(result, false)?;
    if native.status == "completed" {
        // A later cancellation can stop the remaining run, but cannot revoke an
        // earlier durable completion or demote that action's valid undo receipt.
        if !native.reconcile_required
            && receipt.status == "valid"
            && previous.as_ref() == Some(&completed)
        {
            return Ok(());
        }
        return Err("Office settlement refuses to replace an existing completed outcome.".into());
    }

    let reconcile = cancelled
        || native.status == "interrupted"
        || native.reconcile_required
        || native.run_status != "running";
    let outcome = if reconcile {
        settlement_outcome(result, true)?
    } else {
        completed
    };
    if previous
        .as_ref()
        .is_some_and(|previous| previous != &outcome)
    {
        return Err("Office settlement refuses to overwrite a conflicting saved outcome.".into());
    }
    if receipt.status == RECONCILE_RECEIPT
        && native.status == "interrupted"
        && native.reconcile_required
        && previous.as_ref() == Some(&outcome)
    {
        return Err(uncertain(receipt_id));
    }
    if receipt.status != "valid" {
        return Err("Office settlement requires the exact valid promoted receipt.".into());
    }

    let changed = tx
        .execute(
            "UPDATE run_actions SET status=?1,outcome=?2,reconcile_required=?3
             WHERE id=?4 AND run_id=?5 AND status=?6 AND reconcile_required=?7 AND outcome IS ?8",
            params![
                if reconcile {
                    "interrupted"
                } else {
                    "completed"
                },
                outcome.to_string(),
                reconcile,
                id,
                run_id,
                native.status,
                native.reconcile_required,
                native.outcome,
            ],
        )
        .map_err(|error| error.to_string())?;
    if changed != 1 {
        return Err("Office native action changed while its publication settled.".into());
    }
    if reconcile {
        // Receipt states are unrestricted TEXT; all existing undo readers select
        // status='valid'. Keep both binary images with an explicit non-valid state
        // instead of exposing uncertain publication as a safe generic undo.
        let changed = tx
            .execute(
                "UPDATE inverse_receipts SET status=?1
                 WHERE id=?2 AND run_id=?3 AND action_id=?4
                   AND operation='write' AND status='valid' AND after_bytes=?5",
                params![RECONCILE_RECEIPT, receipt_id, run_id, id, receipt.after],
            )
            .map_err(|error| error.to_string())?;
        if changed != 1 {
            return Err("Office receipt changed while its interrupted outcome settled.".into());
        }
    }
    tx.commit().map_err(|error| error.to_string())?;
    if reconcile {
        Err(uncertain(receipt_id))
    } else {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::memory::inverses::OfficeWriteInverse;
    use crate::memory::runs::{now_ms, RunRecord};
    use std::path::PathBuf;

    struct Fixture {
        db: Database,
        run: String,
        action: String,
        args: Value,
        receipt: String,
        result: ToolExecutionResult,
        path: PathBuf,
        after: Vec<u8>,
    }

    impl Fixture {
        fn promoted() -> Self {
            let db = Database::open_in_memory().unwrap();
            let run = uuid::Uuid::now_v7().to_string();
            let path = std::env::temp_dir().join(format!("friday-office-settlement-{run}.pdf"));
            let args =
                json!({"source":path.with_extension("docx"),"destination":path,"format":"pdf"});
            db.create_run(&RunRecord {
                id: run.clone(),
                request_id: Some(format!("request-{run}")),
                thread_id: "office-settlement-thread".into(),
                project_id: None,
                provider_profile_id: Some("office-provider".into()),
                utterance: "Convert the saved document".into(),
                status: "running".into(),
                created_at: now_ms(),
                updated_at: now_ms(),
            })
            .unwrap();
            let action = db
                .plan_action(&run, "office.convert", &args, "Red")
                .unwrap();
            db.action_status(&action, "running", None).unwrap();
            let after = b"%PDF-1.7\0\xffexact reviewed output".to_vec();
            let receipt = db
                .prepare_office_write_inverse(OfficeWriteInverse {
                    run_id: &run,
                    action_id: &action,
                    tool: "office.convert",
                    args: &args,
                    path: &path,
                    before: Some(b"earlier document"),
                    after: &after,
                })
                .unwrap();
            db.finish_office_write_inverse(
                &run,
                &action,
                "office.convert",
                &args,
                &receipt,
                &after,
            )
            .unwrap();
            let result = ToolExecutionResult {
                receipt_id: Some(receipt.clone()),
                undoable: true,
                tool_name: "office.convert".into(),
                output: json!({
                    "kind":"officePublication","actionId":action,"tool":"office.convert",
                    "owner":{"runId":run},"destination":path,"publishedPath":path,
                    "receiptId":receipt,"published":true,"verified":true,
                    "output":{"bytes":after.len(),"sha256":format!("{:x}",Sha256::digest(&after)),"mediaType":"application/pdf"}
                }),
                duration_ms: 7,
                tier: RiskTier::Red,
                allowed: true,
                args: args.clone(),
            };
            Self {
                db,
                run,
                action,
                args,
                receipt,
                result,
                path,
                after,
            }
        }

        fn settle(&self, cancelled: bool) -> Result<(), String> {
            settle_db(
                &self.db,
                &self.run,
                &self.action,
                "office.convert",
                &self.args,
                &self.result,
                cancelled,
            )
        }

        fn state(&self) -> (String, bool, Option<Value>, String) {
            let (status, reconcile, raw): (String, bool, Option<String>) = self
                .db
                .conn
                .query_row(
                    "SELECT status,reconcile_required,outcome FROM run_actions WHERE id=?1",
                    params![self.action],
                    |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
                )
                .unwrap();
            let receipt = self
                .db
                .conn
                .query_row(
                    "SELECT status FROM inverse_receipts WHERE id=?1",
                    params![self.receipt],
                    |row| row.get(0),
                )
                .unwrap();
            (
                status,
                reconcile,
                raw.map(|raw| serde_json::from_str(&raw).unwrap()),
                receipt,
            )
        }
    }

    #[test]
    fn office_settlement_completes_exact_action_and_preserves_full_result() {
        let fixture = Fixture::promoted();
        fixture.settle(false).unwrap();
        let (status, reconcile, outcome, receipt) = fixture.state();
        assert_eq!(status, "completed");
        assert!(!reconcile);
        assert_eq!(receipt, "valid");
        let outcome = outcome.unwrap();
        assert_eq!(outcome["receiptId"], fixture.receipt);
        assert_eq!(
            outcome["toolResult"],
            serde_json::to_value(&fixture.result).unwrap()
        );
        assert_eq!(outcome["output"], fixture.result.output["output"]);
        assert_eq!(outcome["officeSettlement"], "completed");
        assert_eq!(outcome["undoable"], true);
        assert_eq!(
            fixture.db.valid_inverse(&fixture.run).unwrap(),
            Some(fixture.receipt.clone())
        );
        fixture.settle(false).unwrap();
    }

    #[test]
    fn office_settlement_cancellation_after_promotion_retains_bytes_and_demotes_undo() {
        let fixture = Fixture::promoted();
        assert!(fixture.settle(true).unwrap_err().contains("was published"));
        let (status, reconcile, outcome, receipt) = fixture.state();
        assert_eq!(status, "interrupted");
        assert!(reconcile);
        assert_eq!(receipt, RECONCILE_RECEIPT);
        let outcome = outcome.unwrap();
        assert_eq!(outcome["receiptId"], fixture.receipt);
        assert_eq!(
            outcome["toolResult"],
            serde_json::to_value(&fixture.result).unwrap()
        );
        assert_eq!(outcome["undoable"], false);
        let after: Vec<u8> = fixture
            .db
            .conn
            .query_row(
                "SELECT after_bytes FROM inverse_receipts WHERE id=?1",
                params![fixture.receipt],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(after, fixture.after);
        assert!(fixture.db.valid_inverse(&fixture.run).unwrap().is_none());
        assert!(fixture.db.undo_receipt(Some(&fixture.receipt)).is_err());
        assert!(fixture.settle(true).is_err());
    }

    #[test]
    fn office_settlement_adds_actual_output_to_durably_cancelled_action_without_resurrection() {
        let fixture = Fixture::promoted();
        fixture.db.cancel_run_records(&fixture.run).unwrap();
        assert!(fixture.settle(false).is_err());
        let (status, reconcile, outcome, receipt) = fixture.state();
        assert_eq!(
            (status.as_str(), reconcile, receipt.as_str()),
            ("interrupted", true, RECONCILE_RECEIPT)
        );
        assert_eq!(outcome.unwrap()["receiptId"], fixture.receipt);
        let run_status: String = fixture
            .db
            .conn
            .query_row(
                "SELECT status FROM runs WHERE id=?1",
                params![fixture.run],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(run_status, "cancelled");
    }

    #[test]
    fn office_settlement_later_cancellation_keeps_completed_action_and_valid_undo() {
        let fixture = Fixture::promoted();
        fixture.settle(false).unwrap();
        let original = fixture.state();
        fixture.db.cancel_run_records(&fixture.run).unwrap();
        fixture.settle(true).unwrap();
        assert_eq!(fixture.state(), original);
        assert_eq!(
            fixture.db.valid_inverse(&fixture.run).unwrap(),
            Some(fixture.receipt.clone())
        );
    }

    #[test]
    fn office_settlement_terminal_run_and_reconciliation_flag_do_not_resurrect_action() {
        for status in [
            "completed",
            "failed",
            "cancelled",
            "interrupted",
            "awaiting_confirmation",
        ] {
            let fixture = Fixture::promoted();
            fixture
                .db
                .conn
                .execute(
                    "UPDATE runs SET status=?1 WHERE id=?2",
                    params![status, fixture.run],
                )
                .unwrap();
            assert!(fixture.settle(false).is_err(), "{status}");
            assert_eq!(fixture.state().0, "interrupted");
            assert_eq!(fixture.state().3, RECONCILE_RECEIPT);
            let current: String = fixture
                .db
                .conn
                .query_row(
                    "SELECT status FROM runs WHERE id=?1",
                    params![fixture.run],
                    |row| row.get(0),
                )
                .unwrap();
            assert_eq!(current, status);
        }
        let fixture = Fixture::promoted();
        fixture
            .db
            .conn
            .execute(
                "UPDATE run_actions SET reconcile_required=1 WHERE id=?1",
                params![fixture.action],
            )
            .unwrap();
        assert!(fixture.settle(false).is_err());
        assert_eq!(fixture.state().0, "interrupted");
        assert_eq!(fixture.state().3, RECONCILE_RECEIPT);
    }

    #[test]
    fn office_settlement_rejects_wrong_run_action_tool_and_full_arguments() {
        let fixture = Fixture::promoted();
        let original = fixture.state();
        assert!(settle_db(
            &fixture.db,
            "other-run",
            &fixture.action,
            "office.convert",
            &fixture.args,
            &fixture.result,
            false
        )
        .is_err());
        assert!(settle_db(
            &fixture.db,
            &fixture.run,
            "other-action",
            "office.convert",
            &fixture.args,
            &fixture.result,
            false
        )
        .is_err());
        assert!(settle_db(
            &fixture.db,
            &fixture.run,
            &fixture.action,
            "office.recalculate",
            &fixture.args,
            &fixture.result,
            false
        )
        .is_err());
        let mut changed = fixture.result.clone();
        changed.args["format"] = json!("docx");
        assert!(settle_db(
            &fixture.db,
            &fixture.run,
            &fixture.action,
            "office.convert",
            &changed.args,
            &changed,
            false
        )
        .is_err());
        assert_eq!(fixture.state(), original);
    }

    #[test]
    fn office_settlement_rejects_foreign_receipt_even_with_matching_returned_receipt_id() {
        let fixture = Fixture::promoted();
        let other = fixture
            .db
            .plan_action(&fixture.run, "office.convert", &fixture.args, "Red")
            .unwrap();
        fixture.db.action_status(&other, "running", None).unwrap();
        let receipt = fixture
            .db
            .prepare_office_write_inverse(OfficeWriteInverse {
                run_id: &fixture.run,
                action_id: &other,
                tool: "office.convert",
                args: &fixture.args,
                path: &fixture.path,
                before: None,
                after: &fixture.after,
            })
            .unwrap();
        fixture
            .db
            .finish_office_write_inverse(
                &fixture.run,
                &other,
                "office.convert",
                &fixture.args,
                &receipt,
                &fixture.after,
            )
            .unwrap();
        let mut result = fixture.result.clone();
        result.receipt_id = Some(receipt.clone());
        result.output["receiptId"] = json!(receipt);
        assert!(settle_db(
            &fixture.db,
            &fixture.run,
            &fixture.action,
            "office.convert",
            &fixture.args,
            &result,
            false
        )
        .is_err());
        assert_eq!(fixture.state().0, "running");
        assert!(fixture.state().2.is_none());
    }

    #[test]
    fn office_settlement_rejects_spoofed_result_path_byte_hash_and_publication_evidence() {
        for (pointer, value) in [
            ("/publishedPath", json!("other-path")),
            ("/destination", json!("other-destination")),
            ("/actionId", json!("other-action")),
            ("/owner/runId", json!("other-run")),
            ("/tool", json!("office.render")),
            ("/receiptId", json!("other-receipt")),
            ("/published", json!(false)),
            ("/verified", json!(false)),
            ("/output/bytes", json!(1)),
            ("/output/sha256", json!("0".repeat(64))),
            ("/output/mediaType", json!("")),
        ] {
            let fixture = Fixture::promoted();
            let mut result = fixture.result.clone();
            *result.output.pointer_mut(pointer).unwrap() = value;
            assert!(
                settle_db(
                    &fixture.db,
                    &fixture.run,
                    &fixture.action,
                    "office.convert",
                    &fixture.args,
                    &result,
                    false
                )
                .is_err(),
                "{pointer}"
            );
            assert_eq!(fixture.state().0, "running");
            assert_eq!(fixture.state().3, "valid");
        }
    }

    #[test]
    fn office_settlement_rejects_wrong_action_and_receipt_states_without_overwriting_evidence() {
        for status in ["queued", "cancelled", "failed"] {
            let fixture = Fixture::promoted();
            fixture
                .db
                .conn
                .execute(
                    "UPDATE run_actions SET status=?1 WHERE id=?2",
                    params![status, fixture.action],
                )
                .unwrap();
            assert!(fixture.settle(false).is_err(), "{status}");
            assert_eq!(fixture.state().0, status);
            assert!(fixture.state().2.is_none());
        }
        for status in [
            "prepared",
            "failed",
            "restoring",
            "restored",
            RECONCILE_RECEIPT,
        ] {
            let fixture = Fixture::promoted();
            fixture
                .db
                .conn
                .execute(
                    "UPDATE inverse_receipts SET status=?1 WHERE id=?2",
                    params![status, fixture.receipt],
                )
                .unwrap();
            assert!(fixture.settle(false).is_err(), "{status}");
            assert_eq!(fixture.state().0, "running");
            assert!(fixture.state().2.is_none());
        }
    }

    #[test]
    fn office_settlement_does_not_replace_conflicting_terminal_outcome() {
        for status in ["completed", "interrupted"] {
            let fixture = Fixture::promoted();
            let previous =
                json!({"receiptId":"another-receipt","result":"a different settled outcome"});
            fixture
                .db
                .conn
                .execute(
                    "UPDATE run_actions SET status=?1,outcome=?2 WHERE id=?3",
                    params![status, previous.to_string(), fixture.action],
                )
                .unwrap();
            let original = fixture.state();
            assert!(fixture.settle(false).is_err());
            assert_eq!(fixture.state(), original);
        }
    }
}
