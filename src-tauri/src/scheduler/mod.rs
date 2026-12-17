use crate::memory::db::{Database, DbAuditEntry, DbAutomation};
use crate::tools::ToolRegistry;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri_plugin_notification::NotificationExt;
use tokio::sync::Notify;
use tokio_cron_scheduler::Job;
pub(crate) mod harness;
pub mod schedules;
use schedules::{next_occurrence, ReminderSchedule};

fn require_legacy_automation(auto: &DbAutomation) -> Result<(), String> {
    if auto.trigger_type == crate::harness_schedule_types::HARNESS_TRIGGER
        || auto.action_tool == crate::harness_schedule_types::HARNESS_ACTION
    {
        return Err("Harness schedules require the typed Harness schedule command".into());
    }
    Ok(())
}

fn next_for(auto: &DbAutomation) -> Result<Option<i64>, String> {
    if let Some(value) = &auto.schedule {
        let schedule: ReminderSchedule =
            serde_json::from_value(value.clone()).map_err(|e| e.to_string())?;
        next_occurrence(&schedule, &auto.timezone, now()).map(Some)
    } else {
        next_run(&auto.trigger_expr).map(Some)
    }
}

#[derive(Clone)]
pub struct SchedulerManager {
    db: Arc<Mutex<Database>>,
    tools: Arc<ToolRegistry>,
    is_running: Arc<AtomicBool>,
    active: Arc<Mutex<HashMap<String, Arc<Notify>>>>,
    stop_epoch: Arc<AtomicU64>,
    app: Arc<Mutex<Option<tauri::AppHandle>>>,
}

/// Five-field expressions are minute/hour/day/month/weekday. Schedules use UTC.
pub fn next_run(expr: &str) -> Result<i64, String> {
    let fields = expr.split_whitespace().count();
    let schedule = match fields {
        5 => format!("0 {expr}"),
        6 | 7 => expr.to_string(),
        _ => {
            return Err("Use a five-field cron expression (minute hour day month weekday).".into())
        }
    };
    let mut job = Job::new(schedule.as_str(), |_, _| {})
        .map_err(|e| format!("Invalid cron expression: {e}"))?;
    let next = job.job_data().map_err(|e| e.to_string())?.next_tick;
    if next == 0 {
        return Err("The schedule has no future occurrence.".into());
    }
    i64::try_from(next).map_err(|e| e.to_string())
}

fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64
}

pub fn validate_action(tool: &str, args: &str) -> Result<Value, String> {
    // Unattended execution is limited to these reviewed, non-destructive actions.
    if ![
        "notify.toast",
        "system.info",
        "window.list",
        "website.caretaker",
    ]
    .contains(&tool)
    {
        return Err("This action requires an interactive instruction. Scheduled actions support reminders, system checks, window lists and saved website checks.".into());
    }
    let value: Value =
        serde_json::from_str(args).map_err(|e| format!("Invalid action arguments: {e}"))?;
    if !value.is_object() {
        return Err("Action arguments must be a JSON object.".into());
    }
    if tool == "notify.toast"
        && value
            .get("message")
            .and_then(Value::as_str)
            .is_none_or(|s| s.trim().is_empty())
    {
        return Err("Enter a reminder message.".into());
    }
    if tool == "website.caretaker" {
        crate::website_caretaker::validate_args(&value)?;
    }
    Ok(value)
}

struct ActiveRun {
    active: Arc<Mutex<HashMap<String, Arc<Notify>>>>,
    id: String,
}
impl Drop for ActiveRun {
    fn drop(&mut self) {
        if let Ok(mut active) = self.active.lock() {
            active.remove(&self.id);
        }
    }
}

impl SchedulerManager {
    pub fn new(db: Arc<Mutex<Database>>, tools: Arc<ToolRegistry>) -> Self {
        Self {
            db,
            tools,
            is_running: Arc::new(AtomicBool::new(false)),
            active: Arc::new(Mutex::new(HashMap::new())),
            stop_epoch: Arc::new(AtomicU64::new(0)),
            app: Arc::new(Mutex::new(None)),
        }
    }
    pub fn set_app_handle(&self, app: tauri::AppHandle) -> Result<(), String> {
        *self.app.lock().map_err(|e| e.to_string())? = Some(app);
        Ok(())
    }
    pub fn is_running(&self) -> bool {
        self.is_running.load(Ordering::SeqCst)
    }
    pub fn start(&self) {
        if self.is_running.swap(true, Ordering::SeqCst) {
            return;
        }
        let scheduler = self.clone();
        let result = std::thread::Builder::new()
            .name("friday-scheduler".into())
            .spawn(move || {
                let rt = match tokio::runtime::Builder::new_current_thread()
                    .enable_all()
                    .build()
                {
                    Ok(rt) => rt,
                    Err(error) => {
                        tracing::error!("Scheduler runtime unavailable: {error}");
                        scheduler.stop();
                        return;
                    }
                };
                rt.block_on(async {
                    while scheduler.is_running() {
                        if let Err(error) = scheduler.tick().await {
                            tracing::error!("Scheduler check failed: {error}");
                        }
                        tokio::time::sleep(Duration::from_secs(1)).await;
                    }
                });
            });
        if let Err(error) = result {
            tracing::error!("Scheduler thread unavailable: {error}");
            self.stop();
        }
    }
    pub fn stop(&self) {
        self.is_running.store(false, Ordering::SeqCst);
    }
    pub fn pause_all(&self) -> Result<(usize, usize), String> {
        let active = self.active.lock().map_err(|e| e.to_string())?;
        self.stop_epoch.fetch_add(1, Ordering::SeqCst);
        for signal in active.values() {
            signal.notify_one();
        }
        let paused = self
            .db
            .lock()
            .map_err(|e| e.to_string())?
            .conn
            .execute(
                "UPDATE automations SET enabled=0,next_run=NULL,
             revision=CASE WHEN revision<9223372036854775807 THEN revision+1 ELSE revision END
             WHERE (enabled=1 OR next_run IS NOT NULL) AND trigger_type<>?1 AND action_tool<>?2",
                rusqlite::params![
                    crate::harness_schedule_types::HARNESS_TRIGGER,
                    crate::harness_schedule_types::HARNESS_ACTION
                ],
            )
            .map_err(|e| e.to_string())?;
        Ok((paused, active.len()))
    }
    async fn tick(&self) -> Result<(), String> {
        let epoch = self.stop_epoch.load(Ordering::SeqCst);
        let automations = self
            .db
            .lock()
            .map_err(|e| e.to_string())?
            .get_automations()
            .map_err(|e| e.to_string())?;
        for auto in automations {
            if require_legacy_automation(&auto).is_err() {
                continue;
            }
            if !auto.enabled || !["cron", "reminder"].contains(&auto.trigger_type.as_str()) {
                continue;
            }
            if auto.next_run.is_some_and(|due| due <= now()) {
                if let Err(error) = self.execute(auto, true, epoch).await {
                    tracing::warn!("Scheduled action failed: {error}");
                }
                continue;
            }
            let next = match next_for(&auto).and_then(|next| {
                validate_action(&auto.action_tool, &auto.action_args).map(|_| next)
            }) {
                Ok(next) => next,
                Err(error) => {
                    self.db
                        .lock()
                        .map_err(|e| e.to_string())?
                        .set_automation_enabled(&auto, false, None)
                        .map_err(|e| e.to_string())?;
                    tracing::warn!("Automation {} disabled: {error}", auto.id);
                    continue;
                }
            };
            if let Some(next) = next.filter(|_| auto.next_run.is_none()) {
                self.db
                    .lock()
                    .map_err(|e| e.to_string())?
                    .initialize_automation_schedule(&auto, next)
                    .map_err(|e| e.to_string())?;
            } else if auto.next_run.is_some_and(|due| due <= now()) {
                if let Err(error) = self.execute(auto, true, epoch).await {
                    tracing::warn!("Scheduled action failed: {error}");
                }
            }
        }
        Ok(())
    }
    pub fn create(
        &self,
        name: String,
        expr: String,
        tool: String,
        args: String,
    ) -> Result<DbAutomation, String> {
        if name.trim().is_empty() || name.len() > 160 {
            return Err("Enter a name of at most 160 characters.".into());
        }
        validate_action(&tool, &args)?;
        let auto = DbAutomation {
            id: uuid::Uuid::now_v7().to_string(),
            name: name.trim().into(),
            trigger_type: "cron".into(),
            trigger_expr: expr.trim().into(),
            action_tool: tool,
            action_args: args,
            enabled: true,
            last_run: None,
            next_run: Some(next_run(&expr)?),
            last_result: None,
            timezone: "UTC".into(),
            schedule: None,
            revision: 1,
            last_attempt_id: None,
        };
        self.db
            .lock()
            .map_err(|e| e.to_string())?
            .insert_automation(&auto)
            .map_err(|e| e.to_string())?;
        Ok(auto)
    }
    pub fn toggle(&self, id: &str) -> Result<bool, String> {
        self.toggle_checked(id, None).map(|record| record.enabled)
    }
    pub(crate) fn toggle_from_snapshot(
        &self,
        expected: &DbAutomation,
    ) -> Result<DbAutomation, String> {
        self.toggle_checked(&expected.id, Some(expected))
    }
    fn toggle_checked(
        &self,
        id: &str,
        expected: Option<&DbAutomation>,
    ) -> Result<DbAutomation, String> {
        let db = self.db.lock().map_err(|e| e.to_string())?;
        let auto = db.get_automation(id).map_err(|e| e.to_string())?;
        require_legacy_automation(&auto)?;
        if expected.is_some_and(|expected| expected != &auto) {
            return Err("The reminder changed; reload before changing its schedule".into());
        }
        let enabled = !auto.enabled;
        let next = if enabled {
            validate_action(&auto.action_tool, &auto.action_args)?;
            next_for(&auto)?
        } else {
            None
        };
        db.set_automation_enabled(&auto, enabled, next)
            .map_err(|e| e.to_string())?;
        db.get_automation(id).map_err(|e| e.to_string())
    }
    pub fn save_reminder(
        &self,
        id: Option<String>,
        name: String,
        schedule: ReminderSchedule,
        timezone: Option<String>,
        tool: String,
        args: String,
    ) -> Result<DbAutomation, String> {
        self.save_reminder_checked(id, name, schedule, timezone, tool, args, None)
    }
    pub(crate) fn save_reminder_from_snapshot(
        &self,
        expected: Option<&DbAutomation>,
        name: String,
        schedule: ReminderSchedule,
        timezone: Option<String>,
        tool: String,
        args: String,
    ) -> Result<DbAutomation, String> {
        self.save_reminder_checked(
            expected.map(|auto| auto.id.clone()),
            name,
            schedule,
            timezone,
            tool,
            args,
            expected,
        )
    }
    fn save_reminder_checked(
        &self,
        id: Option<String>,
        name: String,
        schedule: ReminderSchedule,
        timezone: Option<String>,
        tool: String,
        args: String,
        expected: Option<&DbAutomation>,
    ) -> Result<DbAutomation, String> {
        if name.trim().is_empty() || name.len() > 160 {
            return Err("Enter a name of at most 160 characters".into());
        }
        validate_action(&tool, &args)?;
        let db = self.db.lock().map_err(|e| e.to_string())?;
        let existing = if let Some(id) = &id {
            Some(
                db.get_automations()
                    .map_err(|e| e.to_string())?
                    .into_iter()
                    .find(|auto| auto.id == *id)
                    .ok_or("Reminder no longer exists")?,
            )
        } else {
            None
        };
        if let Some(existing) = &existing {
            require_legacy_automation(existing)?;
        }
        if expected.is_some_and(|expected| existing.as_ref() != Some(expected)) {
            return Err("The reminder changed; reload before replacing its schedule".into());
        }
        if existing
            .as_ref()
            .is_some_and(|auto| auto.last_result.as_deref() == Some("Running"))
        {
            return Err("Wait for the current reminder attempt to finish before editing".into());
        }
        let timezone = timezone
            .or_else(|| existing.as_ref().map(|auto| auto.timezone.clone()))
            .unwrap_or_else(|| "Africa/Algiers".into());
        schedules::validate_new_occurrence(&schedule, &timezone)?;
        let next = next_occurrence(&schedule, &timezone, now())?;
        let revision = existing.as_ref().map_or(1, |auto| auto.revision);
        let last_attempt_id = existing
            .as_ref()
            .and_then(|auto| auto.last_attempt_id.clone());
        let record = DbAutomation {
            id: id.unwrap_or_else(|| uuid::Uuid::now_v7().to_string()),
            name: name.trim().into(),
            trigger_type: "reminder".into(),
            trigger_expr: format!("{} at {}", schedule.kind, schedule.time),
            action_tool: tool,
            action_args: args,
            enabled: existing.as_ref().is_none_or(|auto| auto.enabled),
            last_run: existing.as_ref().and_then(|auto| auto.last_run),
            next_run: if existing.as_ref().is_none_or(|auto| auto.enabled) {
                Some(next)
            } else {
                None
            },
            last_result: existing.and_then(|auto| auto.last_result),
            timezone,
            schedule: Some(serde_json::to_value(schedule).map_err(|e| e.to_string())?),
            revision,
            last_attempt_id,
        };
        db.insert_automation(&record).map_err(|e| e.to_string())?;
        db.get_automation(&record.id).map_err(|e| e.to_string())
    }
    pub async fn trigger_now(&self, id: &str) -> Result<String, String> {
        let epoch = self.stop_epoch.load(Ordering::SeqCst);
        let auto = self
            .db
            .lock()
            .map_err(|e| e.to_string())?
            .get_automations()
            .map_err(|e| e.to_string())?
            .into_iter()
            .find(|auto| auto.id == id)
            .ok_or("Automation not found")?;
        self.execute(auto, false, epoch).await
    }
    async fn execute(
        &self,
        auto: DbAutomation,
        scheduled: bool,
        epoch: u64,
    ) -> Result<String, String> {
        validate_action(&auto.action_tool, &auto.action_args)?;
        let cancellation = Arc::new(Notify::new());
        let once = auto
            .schedule
            .as_ref()
            .is_some_and(|schedule| schedule["kind"] == "once");
        let next = if once { None } else { next_for(&auto)? };
        let admission = {
            let mut active = self.active.lock().map_err(|e| e.to_string())?;
            if self.stop_epoch.load(Ordering::SeqCst) != epoch {
                return Err("Automation cancelled before execution".into());
            }
            if active.contains_key(&auto.id) {
                return Err("This automation is already running.".into());
            }
            // Claim under the pause lock; a stale manual claim must not restore
            // next_run after pause_all has cleared it.
            let admission = self
                .db
                .lock()
                .map_err(|e| e.to_string())?
                .claim_reminder(&auto, next, scheduled, now())
                .map_err(|e| e.to_string())?
                .ok_or("The automation changed, was disabled, deleted or already claimed")?;
            active.insert(auto.id.clone(), cancellation.clone());
            admission
        };
        let attempt = admission.attempt_id;
        let auto = admission.automation;
        let _run = ActiveRun {
            active: self.active.clone(),
            id: auto.id.clone(),
        };
        let start = Instant::now();
        let result = cancellable_action(cancellation, async {
            let args = validate_action(&auto.action_tool, &auto.action_args)?;
            if auto.action_tool == "notify.toast" {
                let app = self.app.lock().map_err(|e| e.to_string())?.clone();
                match app {
                    Some(app) => app
                        .notification()
                        .builder()
                        .title(&auto.name)
                        .body(args["message"].as_str().unwrap_or(""))
                        .show()
                        .map(|_| "Reminder sent".to_string())
                        .map_err(|e| e.to_string()),
                    None => Err("Desktop notifications are unavailable.".into()),
                }
            } else if auto.action_tool == "website.caretaker" {
                let (project_id, expected_url) = crate::website_caretaker::validate_args(&args)?;
                crate::website_caretaker::run_saved(self.db.clone(), project_id, expected_url)
                    .await
                    .map(|value| value.to_string())
            } else {
                self.tools
                    .invoke(&auto.action_tool, args)
                    .await
                    .and_then(|result| {
                        if !result.allowed {
                            Err("The action was denied.".into())
                        } else {
                            Ok(result.output.to_string())
                        }
                    })
            }
        })
        .await;
        let cancelled = result
            .as_ref()
            .is_err_and(|error| error.starts_with("Automation cancelled"));
        let outcome = match &result {
            Ok(output) => format!("Completed: {output}"),
            Err(error) if cancelled => format!("Cancelled: {error}"),
            Err(error) => format!("Failed: {error}"),
        };
        let audit = DbAuditEntry {
            id: uuid::Uuid::now_v7().to_string(),
            tool_name: auto.action_tool,
            args_hash: format!("{:x}", audit_hash(&auto.action_args)),
            tier: "Green".into(),
            decision: if cancelled {
                "automation_cancelled"
            } else if result.is_ok() {
                "automation_completed"
            } else {
                "automation_failed"
            }
            .into(),
            duration_ms: start.elapsed().as_millis() as i64,
            created_at: now(),
        };
        let settled = self
            .db
            .lock()
            .map_err(|e| e.to_string())?
            .finish_reminder(&auto.id, &attempt, now(), &outcome, &audit)
            .map_err(|e| format!("Action finished, but its history could not be saved: {e}"))?;
        if !settled {
            return Err(
                "Action finished, but its attempt was already interrupted or settled".into(),
            );
        }
        result
    }
}

async fn cancellable_action<F>(signal: Arc<Notify>, action: F) -> Result<String, String>
where
    F: std::future::Future<Output = Result<String, String>>,
{
    tokio::select! { biased;
        _ = signal.notified() => Err("Automation cancelled by stop everything".into()),
        result = action => result,
    }
}

fn audit_hash(s: &str) -> u64 {
    s.bytes().fold(14695981039346656037, |hash, byte| {
        (hash ^ byte as u64).wrapping_mul(1099511628211)
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    fn scheduler() -> SchedulerManager {
        SchedulerManager::new(
            Arc::new(Mutex::new(Database::open_in_memory().expect("test DB"))),
            Arc::new(ToolRegistry::new()),
        )
    }
    #[test]
    fn legacy_mutations_refuse_typed_and_partially_typed_harness_rows() {
        for (trigger, action) in [
            ("harness", "harness.prompt"),
            ("harness", "system.info"),
            ("cron", "harness.prompt"),
        ] {
            let scheduler = scheduler();
            let mut auto = scheduler
                .create(
                    "Typed fence".into(),
                    "0 9 * * *".into(),
                    "system.info".into(),
                    "{}".into(),
                )
                .unwrap();
            {
                let db = scheduler.db.lock().unwrap();
                auto.trigger_type = trigger.into();
                auto.action_tool = action.into();
                db.insert_automation(&auto).unwrap();
                auto = db.get_automation(&auto.id).unwrap();
            }
            assert!(scheduler.toggle(&auto.id).is_err());
            assert!(scheduler
                .save_reminder(
                    Some(auto.id.clone()),
                    "Replacement".into(),
                    ReminderSchedule {
                        kind: "daily".into(),
                        time: "09:00".into(),
                        date: None
                    },
                    Some("UTC".into()),
                    "system.info".into(),
                    "{}".into()
                )
                .is_err());
            assert_eq!(scheduler.pause_all().unwrap(), (0, 0));
            assert_eq!(
                scheduler
                    .db
                    .lock()
                    .unwrap()
                    .get_automation(&auto.id)
                    .unwrap(),
                auto
            );
        }
    }

    #[tokio::test]
    async fn legacy_tick_preserves_typed_and_partially_typed_harness_rows() {
        for (trigger, action) in [
            ("harness", "harness.prompt"),
            ("harness", "system.info"),
            ("cron", "harness.prompt"),
        ] {
            for due in [None, Some(i64::MAX), Some(1)] {
                let scheduler = scheduler();
                let mut auto = scheduler
                    .create(
                        "Tick fence".into(),
                        "0 9 * * *".into(),
                        "system.info".into(),
                        "{}".into(),
                    )
                    .unwrap();
                {
                    let db = scheduler.db.lock().unwrap();
                    auto.trigger_type = trigger.into();
                    auto.action_tool = action.into();
                    auto.next_run = due;
                    db.insert_automation(&auto).unwrap();
                    auto = db.get_automation(&auto.id).unwrap();
                }
                scheduler.tick().await.unwrap();
                let db = scheduler.db.lock().unwrap();
                assert_eq!(
                    db.get_automation(&auto.id).unwrap(),
                    auto,
                    "{trigger}/{action}/{due:?}"
                );
                assert!(db.automation_history(&auto.id).unwrap().is_empty());
            }
        }
    }

    #[test]
    fn schedule_admission_rejects_stale_edited_snapshot() {
        let scheduler = scheduler();
        let mut captured = scheduler
            .create(
                "Captured reminder".into(),
                "0 9 * * *".into(),
                "notify.toast".into(),
                r#"{"message":"old content"}"#.into(),
            )
            .unwrap();
        captured.next_run = Some(10);
        let db = scheduler.db.lock().unwrap();
        db.insert_automation(&captured).unwrap();
        let captured = db.get_automations().unwrap().pop().unwrap();
        let mut edited = captured.clone();
        edited.action_args = r#"{"message":"edited content"}"#.into();
        edited.trigger_expr = "0 10 * * *".into();
        edited.next_run = Some(20);
        db.insert_automation(&edited).unwrap();

        // The new occurrence is already due at 25. The claim must reject the
        // earlier snapshot, not run its old content or replace the edited due.
        let claim = db.claim_reminder(&captured, Some(30), true, 25).unwrap();
        assert!(
            claim.is_none(),
            "a stale definition was admitted: {claim:?}"
        );
        let saved = db.get_automations().unwrap().pop().unwrap();
        assert_eq!(saved.action_args, edited.action_args);
        assert_eq!(saved.next_run, Some(20));
        assert!(db.automation_history(&captured.id).unwrap().is_empty());
    }
    #[tokio::test]
    async fn schedule_admission_stale_execute_does_not_dispatch_old_action() {
        let scheduler = scheduler();
        let mut captured = scheduler
            .create(
                "Captured".into(),
                "0 9 * * *".into(),
                "notify.toast".into(),
                r#"{"message":"old"}"#.into(),
            )
            .unwrap();
        let captured = {
            let db = scheduler.db.lock().unwrap();
            captured.next_run = Some(10);
            db.insert_automation(&captured).unwrap();
            let captured = db.get_automation(&captured.id).unwrap();
            let mut edited = captured.clone();
            edited.action_args = r#"{"message":"edited"}"#.into();
            edited.next_run = Some(20);
            db.insert_automation(&edited).unwrap();
            captured
        };
        let epoch = scheduler.stop_epoch.load(Ordering::SeqCst);
        let error = scheduler
            .execute(captured.clone(), true, epoch)
            .await
            .unwrap_err();
        assert!(error.contains("changed"), "{error}");
        assert!(scheduler.active.lock().unwrap().is_empty());
        let db = scheduler.db.lock().unwrap();
        assert!(db.automation_history(&captured.id).unwrap().is_empty());
        assert_eq!(db.get_automation(&captured.id).unwrap().next_run, Some(20));
    }
    #[test]
    fn schedule_admission_stale_scan_cannot_disable_or_initialize_corrected_definition() {
        let scheduler = scheduler();
        let original = scheduler
            .create(
                "Scan".into(),
                "0 9 * * *".into(),
                "system.info".into(),
                "{}".into(),
            )
            .unwrap();
        let db = scheduler.db.lock().unwrap();
        let mut invalid = original.clone();
        invalid.action_args = "[]".into();
        invalid.next_run = None;
        db.insert_automation(&invalid).unwrap();
        let stale = db.get_automation(&original.id).unwrap();
        let mut corrected = stale.clone();
        corrected.action_args = "{}".into();
        db.insert_automation(&corrected).unwrap();
        let corrected = db.get_automation(&original.id).unwrap();
        assert!(db.set_automation_enabled(&stale, false, None).is_err());
        db.initialize_automation_schedule(&stale, 20).unwrap();
        assert_eq!(db.get_automation(&original.id).unwrap(), corrected);
        db.initialize_automation_schedule(&corrected, 30).unwrap();
        let initialized = db.get_automation(&original.id).unwrap();
        assert!(initialized.enabled);
        assert_eq!(initialized.next_run, Some(30));
        assert_eq!(initialized.revision, corrected.revision + 1);
    }
    #[test]
    fn schedule_admission_caretaker_mutations_require_exact_committed_receipts() {
        let scheduler = scheduler();
        let original = scheduler
            .create(
                "Caretaker".into(),
                "0 9 * * *".into(),
                "system.info".into(),
                "{}".into(),
            )
            .unwrap();
        let paused = scheduler.toggle_from_snapshot(&original).unwrap();
        assert!(!paused.enabled && paused.next_run.is_none());
        assert!(scheduler.toggle_from_snapshot(&original).is_err());
        let schedule = || ReminderSchedule {
            kind: "daily".into(),
            time: "09:00".into(),
            date: None,
        };
        assert!(scheduler
            .save_reminder_from_snapshot(
                Some(&original),
                "Changed".into(),
                schedule(),
                Some("UTC".into()),
                "system.info".into(),
                "{}".into(),
            )
            .is_err());
        assert_eq!(
            scheduler
                .db
                .lock()
                .unwrap()
                .get_automation(&original.id)
                .unwrap(),
            paused
        );
        let saved = scheduler
            .save_reminder_from_snapshot(
                Some(&paused),
                "Changed".into(),
                schedule(),
                Some("UTC".into()),
                "system.info".into(),
                "{}".into(),
            )
            .unwrap();
        assert!(!saved.enabled && saved.next_run.is_none());
        assert_eq!(saved.revision, paused.revision + 1);
        let enabled = scheduler.toggle_from_snapshot(&saved).unwrap();
        assert!(enabled.enabled && enabled.next_run.is_some());
        assert_eq!(enabled.revision, saved.revision + 1);
        assert!(scheduler.toggle_from_snapshot(&saved).is_err());
    }
    #[test]
    fn validates_cron_and_does_not_run_on_creation() {
        let scheduler = scheduler();
        assert!(next_run("bad cron").is_err());
        let auto = scheduler
            .create(
                "System check".into(),
                "0 9 * * 1-5".into(),
                "system.info".into(),
                "{}".into(),
            )
            .expect("valid job");
        assert!(auto.next_run.is_some_and(|next| next > now()));
        assert!(auto.last_run.is_none());
    }
    #[tokio::test]
    async fn records_manual_result_and_pause() {
        let scheduler = scheduler();
        let auto = scheduler
            .create(
                "Windows".into(),
                "0 9 * * *".into(),
                "window.list".into(),
                "{}".into(),
            )
            .expect("valid job");
        scheduler.trigger_now(&auto.id).await.expect("read windows");
        let saved = scheduler
            .db
            .lock()
            .expect("DB lock")
            .get_automations()
            .expect("saved jobs")
            .pop()
            .expect("one job");
        assert!(saved
            .last_result
            .is_some_and(|result| result.starts_with("Completed:")));
        assert!(!scheduler.toggle(&auto.id).expect("pause"));
        let saved = scheduler
            .db
            .lock()
            .expect("DB lock")
            .get_automations()
            .expect("saved jobs")
            .pop()
            .expect("one job");
        assert!(!saved.enabled);
        assert!(saved.next_run.is_none());
    }
    #[test]
    fn refuses_interactive_actions_and_invalid_arguments() {
        assert!(validate_action("shell.run", "{}").is_err());
        assert!(validate_action("fs.write", "{}").is_err());
        assert!(validate_action("notify.toast", "{}").is_err());
        assert!(validate_action("system.info", "[]").is_err());
    }

    #[tokio::test]
    async fn caretaker_schedule_preserves_expected_site_and_refuses_redirected_or_arbitrary_actions(
    ) {
        let scheduler = scheduler();
        {
            let db = scheduler.db.lock().unwrap();
            db.workspace_save("project", &serde_json::json!({"id":"p","name":"Website"}))
                .unwrap();
            db.save_setting(
                "website_caretaker_v1/p",
                r#"{"version":1,"revision":1,"url":"https://changed.example/","reports":[]}"#,
            )
            .unwrap();
        }
        let args = serde_json::json!({"projectId":"p","expectedUrl":"https://original.example/"})
            .to_string();
        let saved = scheduler
            .create(
                "Website".into(),
                "0 9 * * *".into(),
                "website.caretaker".into(),
                args.clone(),
            )
            .unwrap();
        assert_eq!(saved.action_args, args);
        assert!(scheduler
            .trigger_now(&saved.id)
            .await
            .unwrap_err()
            .contains("saved website changed"));
        for invalid in [
            serde_json::json!({"url":"https://arbitrary.example/"}),
            serde_json::json!({"projectId":"p","expectedUrl":"file:///private"}),
            serde_json::json!({"projectId":"p","expectedUrl":"https://original.example/","command":"whoami"}),
        ] {
            assert!(validate_action("website.caretaker", &invalid.to_string()).is_err());
        }
        let db = scheduler.db.lock().unwrap();
        assert!(db.get_automations().unwrap()[0]
            .last_result
            .as_ref()
            .unwrap()
            .contains("Failed:"));
        assert!(db.automation_history(&saved.id).unwrap()[0].status == "failed");
    }

    #[tokio::test]
    async fn stop_all_pauses_persisted_schedules_and_cancels_queued_and_active_attempts() {
        let scheduler = scheduler();
        let first = scheduler
            .create(
                "One".into(),
                "0 9 * * *".into(),
                "system.info".into(),
                "{}".into(),
            )
            .unwrap();
        scheduler
            .create(
                "Two".into(),
                "0 10 * * *".into(),
                "system.info".into(),
                "{}".into(),
            )
            .unwrap();
        let epoch = scheduler.stop_epoch.load(Ordering::SeqCst);
        let signal = Arc::new(Notify::new());
        scheduler
            .active
            .lock()
            .unwrap()
            .insert(first.id.clone(), signal.clone());
        assert_eq!(scheduler.pause_all().unwrap(), (2, 1));
        let error = tokio::time::timeout(
            Duration::from_secs(1),
            cancellable_action(signal, std::future::pending()),
        )
        .await
        .unwrap()
        .unwrap_err();
        assert!(error.contains("cancelled"));
        let jobs = scheduler.db.lock().unwrap().get_automations().unwrap();
        assert!(jobs
            .iter()
            .all(|job| !job.enabled && job.next_run.is_none()));
        scheduler.active.lock().unwrap().clear();
        let error = scheduler.execute(first, false, epoch).await.unwrap_err();
        assert!(error.contains("cancelled before execution"));
        assert_eq!(scheduler.pause_all().unwrap(), (0, 0));
    }

    #[tokio::test]
    async fn stop_all_cancellation_prevents_polling_unstarted_work() {
        let signal = Arc::new(Notify::new());
        signal.notify_one();
        let polled = AtomicBool::new(false);
        assert!(cancellable_action(signal, async {
            polled.store(true, Ordering::SeqCst);
            Ok("unexpected".into())
        })
        .await
        .is_err());
        assert!(!polled.load(Ordering::SeqCst));
    }

    #[test]
    fn stop_all_records_cancelled_attempt_without_reenabling_schedule() {
        let scheduler = scheduler();
        let auto = scheduler
            .create(
                "History".into(),
                "0 9 * * *".into(),
                "system.info".into(),
                "{}".into(),
            )
            .unwrap();
        let attempt = scheduler
            .db
            .lock()
            .unwrap()
            .claim_reminder(&auto, auto.next_run, false, now())
            .unwrap()
            .unwrap();
        scheduler.pause_all().unwrap();
        let audit = DbAuditEntry {
            id: uuid::Uuid::now_v7().to_string(),
            tool_name: "system.info".into(),
            args_hash: "fixture".into(),
            tier: "Green".into(),
            decision: "automation_cancelled".into(),
            duration_ms: 0,
            created_at: now(),
        };
        let db = scheduler.db.lock().unwrap();
        db.finish_reminder(
            &auto.id,
            &attempt.attempt_id,
            now(),
            "Cancelled: stop everything",
            &audit,
        )
        .unwrap();
        assert_eq!(
            db.automation_history(&auto.id).unwrap()[0].status,
            "cancelled"
        );
        let saved = db.get_automations().unwrap().pop().unwrap();
        assert!(!saved.enabled && saved.next_run.is_none());
    }
}
