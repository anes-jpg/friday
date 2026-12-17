//! Typed desktop entrypoints. Native service validation owns schedule content;
//! IPC cannot supply planner paths, runtime authority or execution receipts.

use crate::harness_schedule_service::{
    HarnessScheduleDeleteResult, HarnessSchedulePreview, HarnessSchedulePreviewRequest,
    HarnessScheduleSaveRequest, HarnessScheduleService,
};
use crate::harness_schedule_types::{
    HarnessAttemptKey, HarnessHistoryPage, HarnessHistoryQuery, HarnessScheduleClaimResult,
    HarnessScheduleRecord,
};
use crate::scheduler::harness::HarnessScheduleManager;
use tauri::State;

fn resume_after_commit(
    delivery: &HarnessScheduleManager,
    state: &crate::AppState,
    mut saved: HarnessScheduleRecord,
) -> HarnessScheduleRecord {
    if let Err(error) = delivery.start() {
        // The revision is already durable. Return that receipt even when the
        // clock cannot resume, and expose the execution problem separately.
        tracing::error!(
            code = "clock_unavailable",
            "Saved Harness schedule clock could not resume: {error}"
        );
        if let Ok(db) = state.agent.db.lock() {
            if matches!(
                db.set_harness_schedule_blocked(&saved, Some("clock_unavailable")),
                Ok(true)
            ) {
                saved.blocked_code = Some("clock_unavailable".into());
            }
        }
    }
    delivery.wake();
    saved
}

#[tauri::command]
pub(crate) fn harness_schedule_list(
    service: State<'_, HarnessScheduleService>,
) -> Result<Vec<HarnessScheduleRecord>, String> {
    service.list()
}

#[tauri::command]
pub(crate) async fn harness_schedule_preview(
    request: HarnessSchedulePreviewRequest,
    service: State<'_, HarnessScheduleService>,
) -> Result<HarnessSchedulePreview, String> {
    service.preview(request).await
}

#[tauri::command]
pub(crate) async fn harness_schedule_save(
    request: HarnessScheduleSaveRequest,
    state: State<'_, crate::AppState>,
    service: State<'_, HarnessScheduleService>,
    delivery: State<'_, HarnessScheduleManager>,
) -> Result<HarnessScheduleRecord, String> {
    // Use the same migration as interactive sessions before checking the saved
    // provider identity. The service never reads credentials or a UI selection.
    crate::settings::load(&state)?;
    let saved = service.save(request).await?;
    Ok(resume_after_commit(&delivery, &state, saved))
}

#[tauri::command]
pub(crate) async fn harness_schedule_set_enabled(
    id: String,
    expected_revision: i64,
    enabled: bool,
    state: State<'_, crate::AppState>,
    service: State<'_, HarnessScheduleService>,
    delivery: State<'_, HarnessScheduleManager>,
) -> Result<HarnessScheduleRecord, String> {
    if enabled {
        crate::settings::load(&state)?;
    }
    let saved = service.set_enabled(id, expected_revision, enabled).await?;
    if enabled {
        return Ok(resume_after_commit(&delivery, &state, saved));
    }
    delivery.wake();
    Ok(saved)
}

#[tauri::command]
pub(crate) async fn harness_schedule_run(
    id: String,
    expected_revision: i64,
    request_id: String,
    delivery: State<'_, HarnessScheduleManager>,
) -> Result<HarnessScheduleClaimResult, String> {
    delivery.run_manual(id, expected_revision, request_id).await
}

#[tauri::command]
pub(crate) fn harness_schedule_history(
    query: HarnessHistoryQuery,
    service: State<'_, HarnessScheduleService>,
) -> Result<HarnessHistoryPage, String> {
    service.history(query)
}

#[tauri::command]
pub(crate) fn harness_schedule_delete(
    id: String,
    expected_revision: i64,
    service: State<'_, HarnessScheduleService>,
) -> Result<HarnessScheduleDeleteResult, String> {
    service.delete(&id, expected_revision)
}

#[tauri::command]
pub(crate) async fn harness_schedule_stop(
    key: HarnessAttemptKey,
    state: State<'_, crate::AppState>,
) -> Result<crate::dsh_sdk::HarnessScheduleStopResult, String> {
    state.dsh.stop_schedule(&key).await
}

#[cfg(test)]
mod legacy_delete_fences {
    use crate::memory::db::{Database, DbAutomation};

    fn automation(trigger: &str, action: &str) -> DbAutomation {
        DbAutomation {
            id: "delete-fence".into(),
            name: "Retained schedule".into(),
            trigger_type: trigger.into(),
            trigger_expr: "0 9 * * *".into(),
            action_tool: action.into(),
            action_args: "{}".into(),
            enabled: true,
            last_run: None,
            next_run: Some(1000),
            last_result: None,
            timezone: "UTC".into(),
            schedule: None,
            revision: 1,
            last_attempt_id: None,
        }
    }

    #[test]
    fn legacy_delete_refuses_fully_and_partially_typed_harness_identity() {
        for (trigger, action) in [
            ("harness", "harness.prompt"),
            ("harness", "system.info"),
            ("cron", "harness.prompt"),
        ] {
            let db = Database::open_in_memory().expect("Create isolated database");
            let record = automation(trigger, action);
            db.insert_automation(&record).expect("Create saved row");
            let before = db.get_automation(&record.id).expect("Capture stored row");
            let error = crate::delete_legacy_automation(&db, &record.id)
                .expect_err("Generic deletion must preserve typed schedules");
            assert!(error.contains("typed Harness schedule command"));
            assert_eq!(
                db.get_automation(&record.id).expect("Read retained row"),
                before
            );
        }
    }

    #[test]
    fn legacy_delete_keeps_missing_and_ordinary_reminder_semantics() {
        let db = Database::open_in_memory().expect("Create isolated database");
        assert!(!crate::delete_legacy_automation(&db, "missing").expect("Missing is false"));
        let record = automation("cron", "system.info");
        db.insert_automation(&record)
            .expect("Create ordinary reminder");
        assert!(crate::delete_legacy_automation(&db, &record.id).expect("Delete reminder"));
        assert!(!crate::delete_legacy_automation(&db, &record.id).expect("Retried deletion"));
    }

    #[test]
    fn legacy_delete_propagates_storage_failure() {
        let db = Database::open_in_memory().expect("Create isolated database");
        db.conn
            .execute_batch("DROP TABLE automations;")
            .expect("Inject storage failure");
        assert!(crate::delete_legacy_automation(&db, "missing").is_err());
    }
}
