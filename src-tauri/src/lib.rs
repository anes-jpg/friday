mod activity_commands;
pub mod agent;
mod better_tstack;
pub(crate) mod boot_trace;
mod browser_session;
pub mod business_research;
pub mod business_search;
mod capture_shortcut;
mod capture_shortcut_core;
mod client_acquisition;
mod client_quotations;
mod credential_policy;
pub mod companion;
mod companion_setup;
mod creative_commands;
pub mod daily_work;
mod desktop_apps;
mod dsh_host_actions;
mod dsh_host_commands;
mod dsh_host_server;
mod dsh_job_process;
#[doc(hidden)]
pub mod dsh_native_epoch;
#[cfg(all(test, windows))]
mod dsh_live_tests;
mod dsh_message_commands;
mod dsh_messages;
mod dsh_result_continuity;
mod dsh_office;
mod dsh_office_actions;
#[cfg(all(test, windows))]
mod dsh_office_engine_live_tests;
#[cfg(all(test, windows))]
mod dsh_office_engine_setup_live_tests;
mod dsh_office_preview;
mod dsh_office_resources;
mod dsh_office_settlement;
mod dsh_office_setup;
mod dsh_provider;
mod dsh_runtime;
mod dsh_runtime_commands;
mod dsh_sdk;
mod dsh_turns;
mod dsh_work_links;
mod extensions;
mod font_library;
mod harness_schedule_commands;
mod harness_schedule_dispatch;
mod harness_schedule_planner;
mod harness_schedule_service;
mod harness_schedule_types;
pub mod health;
pub mod live_activities;
mod mcp_host;
mod mcp_runtime;
pub mod memory;
mod notch;
mod notch_geometry;
pub mod places;
mod project_knowledge;
mod provider_headers;
pub mod providers;
mod routine_learning;
pub mod scheduler;
pub mod settings;
pub mod skills;
pub mod tools;
pub mod voice;
mod website_caretaker;
mod website_preview;
mod window_mode;
mod workbench_commands;
mod brand_study_output;
mod work_context;
pub mod workspace_commands;
mod workspace_terminal;

use agent::{AgentCore, PendingPlan, TurnResult};
use memory::db::{Database, DbAuditEntry, DbAutomation, DbFact, DbMessage, DbSkill, DbThread};
use providers::glm::{GlmConfig, GlmProvider};
use scheduler::SchedulerManager;
use serde::{Deserialize, Serialize};
use skills::SkillRegistry;
use std::sync::{Arc, Mutex};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, State};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

use voice::AudioCaptureManager;

pub struct AppState {
    pub places: Arc<places::NativePlaceService>,
    pub agent: Arc<AgentCore>, // Keeping legacy for now in case of deep dependencies
    pub kernel: Arc<crate::agent::machine::HarnessKernel>,
    pub audio_capture: Arc<AudioCaptureManager>,
    pub scheduler: Arc<SchedulerManager>,
    pub skills: Arc<SkillRegistry>,
    pub piper: Arc<tokio::sync::Mutex<crate::voice::piper::PiperEngine>>,
    pub piper_control: crate::voice::piper::PiperControl,
    pub perception: Arc<crate::agent::perception::WindowsPerceptionEngine>,
    pub overwatch: Arc<crate::agent::overwatch::OverwatchManager>,
    pub legion: Arc<crate::agent::legion::IronLegionSwarm>,
    pub episodic: Arc<crate::memory::episodic::EpisodicContextEngine>,
    pub dsh: Arc<dsh_sdk::DshManager>,
}

#[derive(Default)]
struct NativeExitBarrier {
    pending: std::sync::atomic::AtomicBool,
    ready: std::sync::atomic::AtomicBool,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct TelemetryResponse {
    pub cpu_percent: f32,
    pub idle_rss_mb: u32,
    pub peak_rss_mb: u32,
    pub glm_ttft_ms: u32,
    pub last_voice_roundtrip_ms: u32,
    pub active_window: String,
    pub clipboard_preview: String,
    pub offline_mode: bool,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct AudioRmsResponse {
    pub mic_rms: f32,
    pub output_rms: f32,
}

#[tauri::command]
async fn submit_utterance(
    utterance: String,
    mode: Option<String>,
    request_id: Option<String>,
    thread_id: Option<String>,
    project_id: Option<String>,
    expected_project_root: Option<String>,
    provider_profile_id: Option<String>,
    source_ids: Option<Vec<String>>,
    task_id: Option<String>,
    routine_id: Option<String>,
    tool_call: Option<serde_json::Value>,
    skill_ids: Option<Vec<String>>,
    state: State<'_, AppState>,
) -> Result<TurnResult, String> {
    let mode_str = mode.unwrap_or_else(|| "command".to_string());
    state
        .agent
        .execute_request(
            &utterance,
            &mode_str,
            agent::runs::RequestContext {
                request_id,
                thread_id,
                project_id,
                expected_project_root,
                provider_profile_id,
                source_ids: source_ids.unwrap_or_default(),
                skill_ids: skill_ids.unwrap_or_default(),
                task_id,
                routine_id,
                tool_call,
            },
        )
        .await
}

#[tauri::command]
async fn confirm_plan(
    plan_id: String,
    confirmation: Option<String>,
    state: State<'_, AppState>,
) -> Result<PendingPlan, String> {
    let explicit = confirmation
        .as_deref()
        .is_some_and(|value| value.trim().eq_ignore_ascii_case("confirm"));
    state
        .agent
        .confirm_plan_explicit(&plan_id, explicit)
        .await
        .map(|(p, _)| p)
}

#[tauri::command]
fn cancel_run(run_id: String, state: State<'_, AppState>) -> Result<(), String> {
    state.agent.cancel_run(&run_id)
}

#[tauri::command]
async fn inspect_run_recovery(
    run_id: String,
    state: State<'_, AppState>,
) -> Result<agent::recovery::RunRecovery, String> {
    let agent = Arc::clone(&state.agent);
    tokio::task::spawn_blocking(move || agent.inspect_run_recovery(&run_id))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn list_produced_brand_studies(
    input: brand_study_output::ProducedBrandStudyOwner,
    state: State<'_, AppState>,
) -> Result<Vec<brand_study_output::ProducedBrandStudyCandidate>, String> {
    let agent = Arc::clone(&state.agent);
    tokio::task::spawn_blocking(move || {
        let db = agent.db.lock().map_err(|error| error.to_string())?;
        brand_study_output::list_produced_brand_studies(&db, &input)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn resolve_produced_brand_study(
    input: brand_study_output::ProducedBrandStudyRequest,
    state: State<'_, AppState>,
) -> Result<brand_study_output::ProducedBrandStudy, String> {
    let agent = Arc::clone(&state.agent);
    tokio::task::spawn_blocking(move || {
        let db = agent.db.lock().map_err(|error| error.to_string())?;
        brand_study_output::resolve_produced_brand_study(&db, &input)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn get_recovery_inbox(
    state: State<'_, AppState>,
) -> Result<Vec<memory::runs::RunRecord>, String> {
    let agent = Arc::clone(&state.agent);
    tokio::task::spawn_blocking(move || agent.get_recovery_inbox())
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn reconcile_run_action(
    run_id: String,
    action_id: String,
    expected_fingerprint: String,
    state: State<'_, AppState>,
) -> Result<agent::recovery::RunRecovery, String> {
    let agent = Arc::clone(&state.agent);
    tokio::task::spawn_blocking(move || {
        agent.reconcile_run_action(&run_id, &action_id, &expected_fingerprint)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn continue_recovered_run(
    run_id: String,
    expected_fingerprint: String,
    request_id: String,
    state: State<'_, AppState>,
) -> Result<TurnResult, String> {
    state
        .agent
        .continue_recovered_run(&run_id, &expected_fingerprint, &request_id)
        .await
}

#[tauri::command]
fn cancel_request(request_id: String, state: State<'_, AppState>) -> Result<(), String> {
    state.agent.cancel_request(&request_id)
}

#[derive(Default, Serialize)]
struct StopAllReport {
    cancelled_runs: usize,
    paused_automations: usize,
    cancelled_automations: usize,
    stopped_previews: usize,
    stopped_terminals: usize,
    harness_stopped: bool,
    office_setup_cancelled: bool,
    automations_paused: bool,
    errors: Vec<String>,
}

#[tauri::command]
async fn stop_all(
    request_ids: Vec<String>,
    state: State<'_, AppState>,
    office: State<'_, dsh_office_setup::OfficeSetupManager>,
    schedules: State<'_, harness_schedule_service::HarnessScheduleService>,
    deliveries: State<'_, scheduler::harness::HarnessScheduleManager>,
) -> Result<StopAllReport, String> {
    state.agent.phrase_bank.barge_in();
    state.audio_capture.stop_capture();
    state.piper_control.stop();
    let mut report = StopAllReport::default();
    if let Err(error) = deliveries.begin_stop() {
        report
            .errors
            .push(format!("Harness schedule delivery: {error}"));
    }
    // Seal old authoring results before pausing their persisted definitions.
    // The retained join continues even if this Stop IPC caller disappears.
    if let Err(error) = schedules.begin_stop() {
        report
            .errors
            .push(format!("Harness schedule authoring: {error}"));
    }
    let mut harness_paused = false;
    match state.agent.db.lock() {
        Ok(db) => match db.pause_all_harness_schedules(chrono::Utc::now().timestamp_millis()) {
            Ok(paused) => {
                report.paused_automations += paused;
                harness_paused = true;
            }
            Err(error) => report.errors.push(format!("Harness schedules: {error}")),
        },
        Err(_) => report
            .errors
            .push("Harness schedule storage is unavailable".into()),
    }
    match state.agent.cancel_all_runs(&request_ids) {
        Ok((count, errors)) => {
            report.cancelled_runs = count;
            report.errors.extend(errors);
        }
        Err(error) => report.errors.push(format!("Active turns: {error}")),
    }
    match state.scheduler.pause_all() {
        Ok((paused, cancelled)) => {
            report.paused_automations += paused;
            report.cancelled_automations = cancelled;
            report.automations_paused = harness_paused;
        }
        Err(error) => report
            .errors
            .push(format!("Scheduled automations: {error}")),
    }
    // Poll Harness shutdown alongside the other process owners. It revokes
    // host-action authority before awaiting the child, and a failure in one
    // owner must not prevent the remaining owners from receiving Stop.
    let (
        harness,
        delivery,
        authoring,
        office_setup,
        (previews, preview_errors),
        (terminals, terminal_errors),
    ) = tokio::join!(
        state.dsh.stop(),
        deliveries.wait_for_delivery_join(),
        schedules.wait_for_authoring_join(),
        office.cancel_all(),
        website_preview::stop_all_previews(),
        workspace_terminal::stop_all(),
    );
    match harness {
        Ok(()) => report.harness_stopped = true,
        Err(error) => report.errors.push(format!("Harness runtime: {error}")),
    }
    if let Err(error) = authoring {
        report
            .errors
            .push(format!("Harness schedule authoring: {error}"));
    }
    match delivery {
        Err(error) => report
            .errors
            .push(format!("Harness schedule delivery: {error}")),
        Ok(()) if harness_paused => {
            // Reopen only after typed pause is durable. Every stored schedule
            // remains paused; pending result notifications may be drained.
            if let Err(error) = deliveries.start() {
                report
                    .errors
                    .push(format!("Harness schedule clock: {error}"));
            }
        }
        Ok(()) => {}
    }
    match office_setup {
        Ok(cancelled) => report.office_setup_cancelled = cancelled,
        Err(error) => report.errors.push(format!("Office setup: {error}")),
    }
    report.stopped_previews = previews;
    report.errors.extend(
        preview_errors
            .into_iter()
            .map(|error| format!("Website previews: {error}")),
    );
    report.stopped_terminals = terminals;
    report.errors.extend(
        terminal_errors
            .into_iter()
            .map(|error| format!("Terminals: {error}")),
    );
    Ok(report)
}

#[tauri::command]
fn cancel_plan(plan_id: String, state: State<'_, AppState>) -> Result<(), String> {
    let run_id = state
        .agent
        .db
        .lock()
        .map_err(|e| e.to_string())?
        .approval_plan(&plan_id)
        .map_err(|e| e.to_string())?
        .ok_or("Plan not found")?
        .0;
    state.agent.cancel_run(&run_id)
}

#[tauri::command]
fn undo_last(state: State<'_, AppState>) -> Result<String, String> {
    state.agent.undo_last()
}

#[tauri::command]
async fn start_mic_capture(recording_id: String, state: State<'_, AppState>) -> Result<(), String> {
    let capture = state.audio_capture.clone();
    let request = capture.prepare_capture(recording_id)?;
    tokio::task::spawn_blocking(move || capture.start_capture(request))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
fn stop_mic_capture(state: State<'_, AppState>) -> Result<(), String> {
    state.audio_capture.stop_capture();
    Ok(())
}
#[tauri::command]
fn finish_mic_capture(recording_id: String, state: State<'_, AppState>) -> Result<(), String> {
    state.audio_capture.finish_capture(&recording_id)
}

#[tauri::command]
async fn start_listening(recording_id: String, state: State<'_, AppState>) -> Result<(), String> {
    start_mic_capture(recording_id, state).await
}

#[tauri::command]
fn get_speech_status(state: State<'_, AppState>) -> Result<voice::capture::SpeechStatus, String> {
    state.audio_capture.status()
}

#[tauri::command]
fn stop_listening(state: State<'_, AppState>) -> Result<(), String> {
    state.audio_capture.stop_capture();
    Ok(())
}

#[tauri::command]
fn get_audio_rms(state: State<'_, AppState>) -> AudioRmsResponse {
    AudioRmsResponse {
        mic_rms: state.audio_capture.get_current_rms(),
        output_rms: state.agent.phrase_bank.get_output_rms(),
    }
}

#[tauri::command]
fn barge_in(state: State<'_, AppState>) -> Result<(), String> {
    state.piper_control.stop();
    state.agent.phrase_bank.barge_in();
    state.audio_capture.stop_capture();
    Ok(())
}

#[tauri::command]
fn is_speaking(state: State<'_, AppState>) -> bool {
    state.agent.phrase_bank.is_speaking()
}

#[tauri::command]
fn speak_text(text: String, state: State<'_, AppState>) -> Result<(), String> {
    state.agent.phrase_bank.speak_sentence(&text);
    Ok(())
}

// --- M5b Wake-Word IPC Commands ---
#[tauri::command]
fn start_wake_word(
    sensitivity: Option<f32>,
    state: State<'_, AppState>,
) -> Result<voice::WakeWordStatus, String> {
    let _ = (sensitivity, state);
    Err("Wake-word detector is unavailable. Use the microphone button or Alt+Shift.".into())
}

#[tauri::command]
fn stop_wake_word(state: State<'_, AppState>) -> Result<voice::WakeWordStatus, String> {
    state.audio_capture.wake_word.disable();
    state.audio_capture.stop_capture();
    Ok(state.audio_capture.wake_word.get_status())
}

#[tauri::command]
fn get_wake_word_status(state: State<'_, AppState>) -> voice::WakeWordStatus {
    state.audio_capture.wake_word.get_status()
}

#[tauri::command]
fn set_wake_word_sensitivity(sensitivity: f32, state: State<'_, AppState>) -> Result<(), String> {
    state.audio_capture.wake_word.set_sensitivity(sensitivity);
    Ok(())
}

// --- M6 Facts & Memory IPC Commands ---
#[tauri::command]
fn get_facts(state: State<'_, AppState>) -> Result<Vec<memory::context::MemoryRecord>, String> {
    memory::context::records(&*state.agent.db.lock().map_err(|e| e.to_string())?)
}

#[tauri::command]
fn update_fact(
    id: String,
    content: String,
    pinned: bool,
    expected_content: String,
    expected_pinned: bool,
    state: State<'_, AppState>,
) -> Result<memory::context::MemoryRecord, String> {
    memory::context::edit(
        &*state.agent.db.lock().map_err(|e| e.to_string())?,
        &id,
        &content,
        pinned,
        &expected_content,
        expected_pinned,
    )
}

#[tauri::command]
fn add_fact(
    content: String,
    confidence: Option<f32>,
    state: State<'_, AppState>,
) -> Result<DbFact, String> {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default();
    let fact = DbFact {
        id: uuid::Uuid::now_v7().to_string(),
        content,
        confidence: confidence.unwrap_or(0.95),
        source_message_id: Some("user-memory".to_string()),
        created_at: now.as_secs() as i64,
    };
    state
        .agent
        .db
        .lock()
        .map_err(|e| e.to_string())?
        .insert_fact(&fact)
        .map_err(|e| e.to_string())?;
    Ok(fact)
}

#[tauri::command]
fn delete_fact(id: String, state: State<'_, AppState>) -> Result<bool, String> {
    state
        .agent
        .db
        .lock()
        .map_err(|e| e.to_string())?
        .delete_fact(&id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn get_audit_log(state: State<'_, AppState>) -> Result<Vec<DbAuditEntry>, String> {
    state
        .agent
        .db
        .lock()
        .map_err(|e| e.to_string())?
        .get_audit_log(50)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn get_threads(state: State<'_, AppState>) -> Result<Vec<DbThread>, String> {
    state
        .agent
        .db
        .lock()
        .map_err(|e| e.to_string())?
        .get_threads()
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn get_active_thread(state: State<'_, AppState>) -> Result<String, String> {
    state
        .agent
        .db
        .lock()
        .map_err(|e| e.to_string())?
        .get_active_thread_id()
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn create_thread(
    id: Option<String>,
    title: Option<String>,
    state: State<'_, AppState>,
) -> Result<DbThread, String> {
    let now_sec = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64;
    let now_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis();
    let thread_id = id.unwrap_or_else(|| format!("t-{}", now_ms));
    let thread_title = title.unwrap_or_else(|| "New session".to_string());
    let thread = DbThread {
        id: thread_id.clone(),
        title: thread_title,
        created_at: now_sec,
        updated_at: now_sec,
        pinned: false,
        message_count: 0,
    };
    let db = state.agent.db.lock().map_err(|e| e.to_string())?;
    db.insert_thread(&thread).map_err(|e| e.to_string())?;
    db.set_active_thread_id(&thread_id)
        .map_err(|e| e.to_string())?;
    Ok(thread)
}

#[tauri::command]
fn add_message(
    thread_id: String,
    role: String,
    say: Option<String>,
    show: Option<String>,
    state: State<'_, AppState>,
) -> Result<DbMessage, String> {
    let now_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis();
    let msg = DbMessage {
        id: format!("msg-{}", now_ms),
        thread_id: thread_id.clone(),
        role,
        say,
        show,
        latency_ms: None,
        created_at: (now_ms / 1000) as i64,
    };
    let db = state.agent.db.lock().map_err(|e| e.to_string())?;
    db.ensure_thread_exists(&thread_id, "Session")
        .map_err(|e| e.to_string())?;
    db.insert_message(&msg).map_err(|e| e.to_string())?;
    Ok(msg)
}

#[tauri::command]
fn delete_thread(thread_id: String, state: State<'_, AppState>) -> Result<bool, String> {
    state
        .agent
        .db
        .lock()
        .map_err(|e| e.to_string())?
        .delete_thread(&thread_id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn rename_thread(
    thread_id: String,
    title: String,
    state: State<'_, AppState>,
) -> Result<bool, String> {
    state
        .agent
        .db
        .lock()
        .map_err(|e| e.to_string())?
        .rename_thread(&thread_id, &title)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn toggle_thread_pin(thread_id: String, state: State<'_, AppState>) -> Result<bool, String> {
    state
        .agent
        .db
        .lock()
        .map_err(|e| e.to_string())?
        .toggle_thread_pin(&thread_id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn set_active_thread(thread_id: String, state: State<'_, AppState>) -> Result<bool, String> {
    let db = state.agent.db.lock().map_err(|e| e.to_string())?;
    db.ensure_thread_exists(&thread_id, "Session")
        .map_err(|e| e.to_string())?;
    db.set_active_thread_id(&thread_id)
        .map_err(|e| e.to_string())?;
    Ok(true)
}

#[tauri::command]
fn get_messages(thread_id: String, state: State<'_, AppState>) -> Result<Vec<DbMessage>, String> {
    state
        .agent
        .db
        .lock()
        .map_err(|e| e.to_string())?
        .get_messages_for_thread(&thread_id)
        .map_err(|e| e.to_string())
}

// --- M7 Automations IPC Commands ---
#[tauri::command]
fn get_automations(state: State<'_, AppState>) -> Result<Vec<DbAutomation>, String> {
    state
        .agent
        .db
        .lock()
        .map_err(|e| e.to_string())?
        .get_automations()
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn toggle_automation(id: String, state: State<'_, AppState>) -> Result<bool, String> {
    state.scheduler.toggle(&id)
}
#[tauri::command]
fn create_automation(
    name: String,
    expr: String,
    tool: String,
    args: String,
    state: State<'_, AppState>,
) -> Result<DbAutomation, String> {
    state.scheduler.create(name, expr, tool, args)
}
#[tauri::command]
fn delete_automation(id: String, state: State<'_, AppState>) -> Result<bool, String> {
    let db = state.agent.db.lock().map_err(|error| error.to_string())?;
    delete_legacy_automation(&db, &id)
}

fn delete_legacy_automation(db: &Database, id: &str) -> Result<bool, String> {
    let typed: bool = db.conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM automations WHERE id=?1 AND (trigger_type=?2 OR action_tool=?3))",
        rusqlite::params![id, harness_schedule_types::HARNESS_TRIGGER, harness_schedule_types::HARNESS_ACTION],
        |row| row.get(0),
    ).map_err(|error| error.to_string())?;
    if typed {
        return Err("Harness schedules require the typed Harness schedule command".into());
    }
    db.delete_automation(id).map_err(|error| error.to_string())
}

#[tauri::command]
async fn trigger_automation(id: String, state: State<'_, AppState>) -> Result<String, String> {
    state.scheduler.trigger_now(&id).await
}

// --- M8 Skills IPC Commands ---
#[tauri::command]
fn get_skills(state: State<'_, AppState>) -> Result<Vec<DbSkill>, String> {
    state
        .agent
        .db
        .lock()
        .map_err(|e| e.to_string())?
        .get_skills()
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn toggle_skill(id: String, state: State<'_, AppState>) -> Result<bool, String> {
    state
        .agent
        .db
        .lock()
        .map_err(|e| e.to_string())?
        .toggle_skill(&id)
        .map_err(|e| e.to_string())
}

// --- Windows Credential Manager, Keyring & GLM Settings IPC Commands (§D10) ---
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GlmSettingsDto {
    #[serde(alias = "base_url")]
    pub base_url: String,
    #[serde(alias = "heavy_model")]
    pub heavy_model: String,
    #[serde(alias = "light_model")]
    pub light_model: String,
    #[serde(alias = "has_key")]
    pub has_key: bool,
    #[serde(alias = "key_length")]
    pub key_length: Option<usize>,
}

#[tauri::command]
fn get_glm_settings(state: State<'_, AppState>) -> Result<GlmSettingsDto, String> {
    if crate::credential_policy::is_credential_access_disabled() {
        let glm = state.agent.glm.lock().map_err(|e| e.to_string())?;
        return Ok(GlmSettingsDto {
            base_url: glm.config.base_url.clone(),
            heavy_model: glm.config.heavy_model.clone(),
            light_model: glm.config.light_model.clone(),
            has_key: false,
            key_length: None,
        });
    }
    let (base_url, heavy_model, light_model, config_key) = {
        let glm = state.agent.glm.lock().map_err(|e| e.to_string())?;
        (
            glm.config.base_url.clone(),
            glm.config.heavy_model.clone(),
            glm.config.light_model.clone(),
            glm.config.api_key.clone(),
        )
    };
    let db_key = if let Ok(db) = state.agent.db.lock() {
        match db.get_setting("glm_api_key") {
            Ok(Some(k)) => k,
            _ => String::new(),
        }
    } else {
        String::new()
    };
    let keyring_key = GlmProvider::get_key_from_keyring().unwrap_or_default();
    let env_key = std::env::var("GLM_API_KEY")
        .or_else(|_| std::env::var("ZHIPU_API_KEY"))
        .unwrap_or_default();

    let key_length = if !config_key.trim().is_empty() {
        Some(config_key.trim().len())
    } else if !db_key.trim().is_empty() {
        Some(db_key.trim().len())
    } else if !keyring_key.trim().is_empty() {
        Some(keyring_key.trim().len())
    } else if !env_key.trim().is_empty() {
        Some(env_key.trim().len())
    } else {
        None
    };

    let has_key = key_length.is_some();

    Ok(GlmSettingsDto {
        base_url,
        heavy_model,
        light_model,
        has_key,
        key_length,
    })
}

#[tauri::command]
fn update_glm_settings(
    base_url: String,
    heavy_model: String,
    light_model: String,
    api_key: Option<String>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let mut settings = settings::load(&state)?;
    let profile = settings
        .profiles
        .iter_mut()
        .find(|profile| profile.id == settings.active_profile_id)
        .ok_or("Active provider missing")?;
    profile.base_url = base_url;
    profile.model = heavy_model;
    profile.light_model = light_model;
    let mut keys = std::collections::HashMap::new();
    if let Some(key) = api_key {
        keys.insert(profile.id.clone(), key);
    }
    settings::save(&state, settings, keys)?;
    Ok(())
}

pub fn ensure_ollama_service_running() {
    tauri::async_runtime::spawn(async move {
        let is_running = match reqwest::Client::builder()
            .timeout(std::time::Duration::from_millis(600))
            .build()
        {
            Ok(c) => match c.get("http://127.0.0.1:11434/api/tags").send().await {
                Ok(r) => r.status().is_success(),
                Err(_) => false,
            },
            Err(_) => false,
        };

        if !is_running {
            tracing::info!("[Ollama SLM] Local daemon not responding. Attempting auto-spawn...");
            let mut candidates = vec![
                std::path::PathBuf::from(
                    r"C:\Users\anesx\AppData\Local\Programs\Ollama\ollama.exe",
                ),
                std::path::PathBuf::from("ollama.exe"),
                std::path::PathBuf::from("ollama"),
            ];
            if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
                candidates.push(
                    std::path::PathBuf::from(local_app_data).join(r"Programs\Ollama\ollama.exe"),
                );
            }

            for exe in candidates {
                let mut cmd = std::process::Command::new(&exe);
                cmd.arg("serve");
                #[cfg(target_os = "windows")]
                {
                    use std::os::windows::process::CommandExt;
                    cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
                }
                if cmd.spawn().is_ok() {
                    tracing::info!(
                        "[Ollama SLM] Auto-spawned background Ollama daemon from {:?}",
                        exe
                    );
                    break;
                }
            }
        }
    });
}

#[tauri::command]
async fn get_ollama_status() -> Result<bool, String> {
    let client = match reqwest::Client::builder()
        .timeout(std::time::Duration::from_millis(1000))
        .build()
    {
        Ok(c) => c,
        Err(e) => return Err(e.to_string()),
    };
    let is_ok = match client.get("http://127.0.0.1:11434/api/tags").send().await {
        Ok(r) => r.status().is_success(),
        Err(_) => false,
    };
    Ok(is_ok)
}

#[tauri::command]
async fn get_piper_status(
    service: State<'_, voice::service::PiperService>,
) -> Result<bool, String> {
    Ok(service.status().await.ready)
}

#[tauri::command]
async fn get_kokoro_status(
    service: State<'_, voice::service::PiperService>,
) -> Result<bool, String> {
    get_piper_status(service).await
}

#[tauri::command]
fn get_speech_runtime_status(app: tauri::AppHandle) -> voice::runtime::RuntimeStatus {
    voice::runtime::status(app.path().resource_dir().ok().as_deref())
}

#[tauri::command]
async fn get_speech_service_status(
    service: State<'_, voice::service::PiperService>,
) -> Result<voice::service::ServiceStatus, String> {
    Ok(service.status().await)
}

#[tauri::command]
async fn retry_speech_service(
    app: tauri::AppHandle,
    service: State<'_, voice::service::PiperService>,
) -> Result<voice::service::ServiceStatus, String> {
    service
        .ensure(app.path().resource_dir().ok().as_deref())
        .await?;
    Ok(service.status().await)
}

#[tauri::command]
fn piper_prepare(state: State<'_, AppState>) -> String {
    state.piper_control.prepare()
}

#[tauri::command]
async fn piper_speak(
    request_id: String,
    text: String,
    style: Option<String>,
    speed: Option<f32>,
    expected_voice: Option<String>,
    state: State<'_, AppState>,
) -> Result<crate::voice::piper::PiperSpeakResult, String> {
    let prosody = style
        .as_deref()
        .map(crate::voice::piper::PiperProsodyStyle::parse);
    let Some(generation) = state.piper_control.begin_prepared(&request_id) else {
        return Ok(crate::voice::piper::PiperSpeakResult {
            success: false,
            cancelled: true,
            text,
            sample_count: 0,
            sample_rate: 22050,
            duration_ms: 0,
            style: prosody.unwrap_or_default().as_str().to_string(),
        });
    };
    crate::voice::piper::speak_on_worker(
        state.piper.clone(),
        generation,
        text,
        prosody,
        speed,
        expected_voice,
    )
    .await
}

#[tauri::command]
fn piper_stop(state: State<'_, AppState>) -> Result<(), String> {
    state.piper_control.stop();
    Ok(())
}

#[tauri::command]
async fn get_piper_engine_status(
    state: State<'_, AppState>,
) -> Result<crate::voice::piper::PiperEngineStatus, String> {
    let engine = state.piper.lock().await;
    Ok(engine.get_status())
}

#[tauri::command]
async fn configure_piper(
    model_path: Option<String>,
    tokens_path: Option<String>,
    data_dir: Option<String>,
    style: Option<String>,
    state: State<'_, AppState>,
) -> Result<crate::voice::piper::PiperEngineStatus, String> {
    let engine = state.piper.clone();
    tokio::task::spawn_blocking(move || {
        let mut engine = engine.blocking_lock();
        if let Some(s) = style {
            engine.set_style(crate::voice::piper::PiperProsodyStyle::parse(&s));
        }
        if model_path.is_some() || tokens_path.is_some() || data_dir.is_some() {
            engine.discover_and_load(
                model_path.as_deref(),
                tokens_path.as_deref(),
                data_dir.as_deref(),
            );
        }
        engine.get_status()
    })
    .await
    .map_err(|error| format!("Piper configuration worker failed: {error}"))
}

// ── UIA Perception Commands ───────────────────────────────────────────────────

#[tauri::command]
fn inspect_cursor_element(
    state: State<'_, AppState>,
) -> Result<crate::agent::perception::UiCursorElement, String> {
    state.perception.element_under_cursor()
}

#[tauri::command]
fn inspect_focused_app(
    state: State<'_, AppState>,
) -> Result<crate::agent::perception::FocusedAppSnapshot, String> {
    state.perception.inspect_focused_app()
}

#[tauri::command]
fn actuate_uia_element(
    element_id: String,
    action: String,
    val: Option<String>,
    state: State<'_, AppState>,
) -> Result<bool, String> {
    state
        .perception
        .actuate_element(&element_id, &action, val.as_deref())
}

// ── Overwatch Mode Commands ──────────────────────────────────────────────────

#[tauri::command]
fn get_overwatch_interjections(
    state: State<'_, AppState>,
) -> Result<Vec<crate::agent::overwatch::OverwatchInterjection>, String> {
    Ok(state.overwatch.get_active_interjections())
}

#[tauri::command]
fn dismiss_overwatch_interjection(id: String, state: State<'_, AppState>) -> Result<bool, String> {
    Ok(state.overwatch.dismiss(&id))
}

#[tauri::command]
fn inspect_clipboard_for_overwatch(
    text: String,
    state: State<'_, AppState>,
) -> Result<Option<crate::agent::overwatch::OverwatchInterjection>, String> {
    Ok(state.overwatch.inspect_clipboard_text(&text))
}

// ── Iron Legion Protocol Commands ────────────────────────────────────────────

#[tauri::command]
async fn dispatch_legion_swarm(
    directive: String,
    state: State<'_, AppState>,
) -> Result<crate::agent::legion::LegionSwarmPlan, String> {
    state.legion.dispatch_directive(&directive).await
}

#[tauri::command]
fn get_legion_status(
    state: State<'_, AppState>,
) -> Result<Option<crate::agent::legion::LegionSwarmPlan>, String> {
    Ok(state.legion.get_active_plan())
}

// ── Episodic Timeline Recall Commands ────────────────────────────────────────

#[tauri::command]
fn get_episodic_timeline(
    limit: Option<usize>,
    since_ts: Option<i64>,
    state: State<'_, AppState>,
) -> Result<Vec<crate::memory::db::DbEpisodicEvent>, String> {
    state.episodic.get_timeline(limit.unwrap_or(50), since_ts)
}

#[tauri::command]
fn search_episodic_timeline(
    query: String,
    state: State<'_, AppState>,
) -> Result<Vec<crate::memory::db::DbEpisodicEvent>, String> {
    state.episodic.search(&query)
}

#[tauri::command]
fn record_episodic_event(
    app_name: String,
    window_title: String,
    file_path: Option<String>,
    git_branch: Option<String>,
    summary: Option<String>,
    state: State<'_, AppState>,
) -> Result<Option<crate::memory::db::DbEpisodicEvent>, String> {
    state.episodic.record_context_shift(
        &app_name,
        &window_title,
        file_path.as_deref(),
        git_branch.as_deref(),
        summary.as_deref(),
    )
}

// ── God's Eye 9-Layer Telemetry & Fullscreen OS Commands ─────────────────────

#[tauri::command]
fn get_network_telemetry() -> Result<crate::tools::net_telemetry::NetworkSocketArcResponse, String>
{
    let engine = crate::tools::net_telemetry::NetTelemetryEngine::new();
    Ok(crate::tools::net_telemetry::NetworkSocketArcResponse {
        arcs: engine.get_socket_arcs(),
        cables: engine.get_cables(),
    })
}

#[tauri::command]
fn terminate_process_socket(
    pid: u32,
    process_name: String,
    simulated: Option<bool>,
) -> Result<bool, String> {
    let simulated = simulated.unwrap_or(false);
    tracing::info!(
        "Terminating process socket PID: {} ({}) simulated={}",
        pid,
        process_name,
        simulated
    );
    crate::tools::net_telemetry::NetTelemetryEngine::terminate_process(
        pid,
        &process_name,
        simulated,
    )
}

#[tauri::command]
fn get_orbital_telemetry() -> Result<Vec<crate::tools::orbital_maritime::SatelliteTrack>, String> {
    let engine = crate::tools::orbital_maritime::OrbitalMaritimeEngine::new();
    Ok(engine.get_satellites())
}

#[tauri::command]
fn get_maritime_telemetry() -> Result<Vec<crate::tools::orbital_maritime::MaritimeVessel>, String> {
    let engine = crate::tools::orbital_maritime::OrbitalMaritimeEngine::new();
    Ok(engine.get_vessels())
}

#[tauri::command]
fn get_geospatial_telemetry() -> Result<crate::tools::geospatial::GeospatialResponse, String> {
    let engine = crate::tools::geospatial::GeospatialTelemetryEngine::new();
    Ok(crate::tools::geospatial::GeospatialResponse {
        flights: engine.get_flights(),
        seismic: engine.get_seismic_events(),
        weather: engine.get_weather(),
    })
}

#[tauri::command]
fn get_hardware_vitals() -> Result<crate::tools::hardware::SystemHardwareTelemetry, String> {
    let engine = crate::tools::hardware::HardwareTelemetryEngine::new();
    Ok(engine.get_telemetry())
}

#[tauri::command]
fn log_frontend_error(
    app: tauri::AppHandle,
    source: String,
    message: String,
) -> Result<(), String> {
    use std::io::Write;
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join("frontend_errors.log");
    let stamp = chrono::Local::now().format("%Y-%m-%d %H:%M:%S");
    let mut file = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&path)
        .map_err(|e| e.to_string())?;
    writeln!(file, "{stamp} :: source={source} :: {message}").map_err(|e| e.to_string())
}

#[tauri::command]
fn toggle_os_fullscreen(
    window: tauri::WebviewWindow,
    exclusive: Option<bool>,
    state: State<'_, window_mode::WindowModeState>,
) -> Result<bool, String> {
    let is_fullscreen = window.is_fullscreen().map_err(|e| e.to_string())?;
    let target = !is_fullscreen;
    state.set_fullscreen(&window, target, target && exclusive.unwrap_or(false))
}

#[tauri::command]
fn set_app_fullscreen(
    window: tauri::WebviewWindow,
    target: bool,
    spatial: Option<bool>,
    state: State<'_, window_mode::WindowModeState>,
) -> Result<bool, String> {
    state.set_fullscreen(&window, target, spatial.unwrap_or(false))
}

#[tauri::command]
fn get_ai_models(
    state: State<'_, AppState>,
) -> Result<Vec<crate::providers::models::AiModel>, String> {
    if let Ok(router) = state.agent.router.lock() {
        return Ok(router.models.clone());
    }
    if let Ok(db) = state.agent.db.lock() {
        return db
            .get_all_ai_models()
            .map(|models| {
                models
                    .into_iter()
                    .filter(|m| {
                        crate::providers::glm::validate_provider_config(&m.base_url, &m.name)
                            .is_ok()
                    })
                    .collect()
            })
            .map_err(|e| e.to_string());
    }
    Ok(crate::providers::models::get_default_models_fleet())
}

#[tauri::command]
fn set_active_model(model_id: String, state: State<'_, AppState>) -> Result<(), String> {
    if let Ok(mut router) = state.agent.router.lock() {
        router.set_active_model(&model_id)?;
        if let Some(active) = router.get_active_model() {
            crate::providers::glm::validate_provider_config(&active.base_url, &active.name)?;
            let model_tag = if active.provider == "local_edge" {
                active.id.clone()
            } else {
                active.name.clone()
            };
            let base_url = active.base_url.clone();

            if let Ok(mut glm) = state.agent.glm.lock() {
                glm.config.base_url = base_url;
                glm.config.heavy_model = model_tag.clone();
                glm.config.light_model = model_tag;
                glm.request_headers = active.request_headers.clone();
                glm.config.api_key = active.api_key.clone().unwrap_or_default();
                glm.isolated_credentials = active.provider.starts_with("profile:");
            }
        }
    }
    if let Ok(db) = state.agent.db.lock() {
        db.set_active_ai_model(&model_id)
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn update_ai_model(
    model: crate::providers::models::AiModel,
    state: State<'_, AppState>,
) -> Result<(), String> {
    crate::providers::glm::validate_provider_config(&model.base_url, &model.name)?;
    if let Ok(mut router) = state.agent.router.lock() {
        router.update_model(model.clone());
    }
    if let Ok(db) = state.agent.db.lock() {
        db.save_ai_model(&model).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn add_ai_model(
    model: crate::providers::models::AiModel,
    state: State<'_, AppState>,
) -> Result<(), String> {
    crate::providers::glm::validate_provider_config(&model.base_url, &model.name)?;
    if let Ok(mut router) = state.agent.router.lock() {
        router.add_model(model.clone());
    }
    if let Ok(db) = state.agent.db.lock() {
        db.save_ai_model(&model).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn delete_ai_model(model_id: String, state: State<'_, AppState>) -> Result<(), String> {
    if let Ok(mut router) = state.agent.router.lock() {
        router.delete_model(&model_id)?;
    }
    if let Ok(db) = state.agent.db.lock() {
        db.delete_ai_model(&model_id).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn toggle_model_status(
    model_id: String,
    status: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let new_status = crate::providers::models::ModelStatus::from_str(&status);
    if let Ok(mut router) = state.agent.router.lock() {
        router.toggle_status(&model_id, new_status)?;
        if let Some(m) = router.models.iter().find(|m| m.id == model_id) {
            let m_clone = m.clone();
            if let Ok(db) = state.agent.db.lock() {
                let _ = db.save_ai_model(&m_clone);
            }
        }
    }
    Ok(())
}

#[tauri::command]
async fn test_model_connection(
    model_id: String,
    state: State<'_, AppState>,
) -> Result<crate::providers::models::AiModel, String> {
    crate::credential_policy::require_credential_access()?;
    let effective_key = {
        let glm = state.agent.glm.lock().map_err(|e| e.to_string())?;
        glm.get_effective_api_key()
    };

    let mut router = {
        let guard = state.agent.router.lock().map_err(|e| e.to_string())?;
        guard.clone()
    };

    let test_res = router.test_model(&model_id, &effective_key).await;

    let updated_model = if let Ok(mut original_router) = state.agent.router.lock() {
        if let Some(src) = router.models.iter().find(|m| m.id == model_id) {
            original_router.update_model(src.clone());
            if let Ok(db) = state.agent.db.lock() {
                let _ = db.save_ai_model(src);
            }
            src.clone()
        } else {
            return Err("Model not found".to_string());
        }
    } else {
        return Err("Failed to acquire router lock".to_string());
    };

    match test_res {
        Ok(_) => Ok(updated_model),
        Err(e) => Err(e),
    }
}

#[tauri::command]
async fn test_all_models(
    state: State<'_, AppState>,
) -> Result<Vec<crate::providers::models::AiModel>, String> {
    crate::credential_policy::require_credential_access()?;
    let effective_key = {
        let glm = state.agent.glm.lock().map_err(|e| e.to_string())?;
        glm.get_effective_api_key()
    };

    let model_ids: Vec<String> = {
        let router = state.agent.router.lock().map_err(|e| e.to_string())?;
        router.models.iter().map(|m| m.id.clone()).collect()
    };

    for id in model_ids {
        let mut router_clone = {
            let guard = state.agent.router.lock().map_err(|e| e.to_string())?;
            guard.clone()
        };
        let _ = router_clone.test_model(&id, &effective_key).await;
        if let Ok(mut r) = state.agent.router.lock() {
            if let Some(src) = router_clone.models.iter().find(|m| m.id == id) {
                r.update_model(src.clone());
                if let Ok(db) = state.agent.db.lock() {
                    let _ = db.save_ai_model(src);
                }
            }
        }
    }

    let models = {
        let router = state.agent.router.lock().map_err(|e| e.to_string())?;
        router.models.clone()
    };
    Ok(models)
}

#[tauri::command]
fn save_api_key(key: String, state: State<'_, AppState>) -> Result<(), String> {
    let clean = key.trim();
    if clean.is_empty() || clean.contains('•') {
        return Err("Cannot save empty or masked API key".to_string());
    }
    let settings = settings::load(&state)?;
    let mut keys = std::collections::HashMap::new();
    keys.insert(settings.active_profile_id.clone(), clean.to_string());
    settings::save(&state, settings, keys)?;
    Ok(())
}

#[tauri::command]
fn get_api_key_status(state: State<'_, AppState>) -> Result<bool, String> {
    if crate::credential_policy::is_credential_access_disabled() {
        return Ok(false);
    }
    if let Ok(glm) = state.agent.glm.lock() {
        if !glm.config.api_key.trim().is_empty() {
            return Ok(true);
        }
    }
    if let Ok(db) = state.agent.db.lock() {
        if let Ok(Some(k)) = db.get_setting("glm_api_key") {
            if !k.trim().is_empty() {
                return Ok(true);
            }
        }
    }
    match GlmProvider::get_key_from_keyring() {
        Ok(key) => Ok(!key.trim().is_empty()),
        Err(_) => Ok(std::env::var("GLM_API_KEY")
            .or_else(|_| std::env::var("ZHIPU_API_KEY"))
            .map(|k| !k.trim().is_empty())
            .unwrap_or(false)),
    }
}

#[tauri::command]
async fn test_glm_connection(
    base_url: Option<String>,
    model: Option<String>,
    api_key: Option<String>,
    state: State<'_, AppState>,
) -> Result<String, String> {
    crate::credential_policy::require_credential_access()?;
    let raw_key = if let Some(ref k) = api_key {
        let clean = k.trim();
        if !clean.is_empty() && !clean.contains('•') {
            clean.to_string()
        } else {
            String::new()
        }
    } else {
        String::new()
    };

    let key = if !raw_key.is_empty() {
        raw_key
    } else {
        let in_memory = if let Ok(glm) = state.agent.glm.lock() {
            glm.config.api_key.trim().to_string()
        } else {
            String::new()
        };
        if !in_memory.is_empty() {
            in_memory
        } else {
            let db_key = if let Ok(db) = state.agent.db.lock() {
                db.get_setting("glm_api_key")
                    .unwrap_or(None)
                    .unwrap_or_default()
                    .trim()
                    .to_string()
            } else {
                String::new()
            };
            if !db_key.is_empty() {
                db_key
            } else if let Ok(k) = GlmProvider::get_key_from_keyring() {
                if !k.trim().is_empty() {
                    k.trim().to_string()
                } else {
                    std::env::var("GLM_API_KEY")
                        .or_else(|_| std::env::var("ZHIPU_API_KEY"))
                        .unwrap_or_default()
                        .trim()
                        .to_string()
                }
            } else {
                std::env::var("GLM_API_KEY")
                    .or_else(|_| std::env::var("ZHIPU_API_KEY"))
                    .unwrap_or_default()
                    .trim()
                    .to_string()
            }
        }
    };

    if key.trim().is_empty() {
        return Err("No API key entered or found in configuration. Please enter your API key in the field and click Save Settings or Test Connection.".to_string());
    }

    let raw_url = base_url.unwrap_or_else(|| GlmConfig::default().base_url);
    let endpoint = crate::providers::glm::normalize_api_url(&raw_url);
    let test_model = model.unwrap_or_else(|| GlmConfig::default().light_model);
    crate::providers::glm::validate_provider_config(&raw_url, &test_model)?;
    let is_reasoner = test_model.contains("reasoner") || test_model.contains("r1");

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(12))
        .user_agent("Cline/1.0.0")
        .build()
        .map_err(|e| e.to_string())?;

    let mut body_map = serde_json::Map::new();
    body_map.insert("model".to_string(), serde_json::json!(test_model));
    body_map.insert(
        "messages".to_string(),
        serde_json::json!([{"role": "user", "content": "ping"}]),
    );
    body_map.insert("max_tokens".to_string(), serde_json::json!(16));
    if !is_reasoner {
        body_map.insert("temperature".to_string(), serde_json::json!(0.1));
    }
    let body = serde_json::Value::Object(body_map);

    let res = client
        .post(&endpoint)
        .bearer_auth(&key)
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("Network error reaching endpoint ({}): {}", endpoint, e))?;

    if res.status().is_success() {
        // Auto-persist valid key!
        if let Ok(db) = state.agent.db.lock() {
            let _ = db.save_setting("glm_api_key", &key);
            let _ = db.save_setting("glm_base_url", &raw_url);
            let _ = db.save_setting("glm_heavy_model", &test_model);
            let _ = db.save_setting("glm_light_model", &test_model);
        }
        if let Ok(mut glm) = state.agent.glm.lock() {
            glm.config.api_key = key.clone();
            glm.config.base_url = raw_url;
            glm.config.heavy_model = test_model.clone();
            glm.config.light_model = test_model.clone();
        }
        let _ = GlmProvider::save_key_to_keyring(&key);

        Ok(format!(
            "Successfully connected to {} with model {}.",
            endpoint, test_model
        ))
    } else {
        let status = res.status();
        let body_text = res.text().await.unwrap_or_default();
        Err(format!("Endpoint returned HTTP {}: {}", status, body_text))
    }
}

// --- Contextual Hotwords & Learn Correction IPC Commands (§04) ---
#[tauri::command]
fn learn_correction(
    misheard: String,
    corrected: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    state.agent.learn_correction(&misheard, &corrected);
    Ok(())
}

#[tauri::command]
fn get_hotwords(state: State<'_, AppState>) -> Result<String, String> {
    let hw = state.agent.hotwords.lock().map_err(|e| e.to_string())?;
    Ok(hw.export_hotwords_file())
}

#[tauri::command]
fn get_telemetry() -> TelemetryResponse {
    #[cfg(target_os = "windows")]
    let active_window = {
        let (title, process) = crate::tools::win32::get_active_window_info();
        format!("{} - {}", process, title)
    };
    #[cfg(not(target_os = "windows"))]
    let active_window = String::new();

    TelemetryResponse {
        cpu_percent: 0.0,
        idle_rss_mb: 0,
        peak_rss_mb: 0,
        glm_ttft_ms: 0,
        last_voice_roundtrip_ms: 0,
        active_window,
        clipboard_preview: String::new(),
        offline_mode: false,
    }
}

#[tauri::command]
fn show_console(tab: Option<String>, app: AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("main") {
        win.show().map_err(|e| e.to_string())?;
        win.unminimize().map_err(|e| e.to_string())?;
        win.set_focus().map_err(|e| e.to_string())?;
        if let Some(t) = tab {
            let _ = win.emit("switch-console-tab", t);
        }
    }
    Ok(())
}

#[tauri::command]
fn hide_console(app: AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("main") {
        win.hide().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn show_bar(app: AppHandle) -> Result<(), String> {
    show_console(None, app)
}

#[tauri::command]
fn hide_bar(app: AppHandle) -> Result<(), String> {
    hide_console(app)
}

#[tauri::command]
fn app_minimize(window: tauri::Window) -> Result<(), String> {
    window.minimize().map_err(|e| e.to_string())
}

#[tauri::command]
fn app_toggle_maximize(window: tauri::Window) -> Result<bool, String> {
    let is_max = window.is_maximized().unwrap_or(false);
    if is_max {
        window.unmaximize().map_err(|e| e.to_string())?;
        Ok(false)
    } else {
        window.maximize().map_err(|e| e.to_string())?;
        Ok(true)
    }
}

#[tauri::command]
fn app_is_maximized(window: tauri::Window) -> bool {
    window.is_maximized().unwrap_or(false)
}

#[tauri::command]
fn app_start_dragging(window: tauri::Window) -> Result<(), String> {
    window.start_dragging().map_err(|e| e.to_string())
}

#[tauri::command]
fn app_close(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    state.audio_capture.shutdown();
    app.exit(0);
    Ok(())
}

#[tauri::command]
fn set_bar_height(height: u32, app: AppHandle) -> Result<(), String> {
    if let Some(notch) = app.get_webview_window("notch") {
        if height == 0 {
            notch
                .set_ignore_cursor_events(true)
                .map_err(|error| error.to_string())?;
            return notch.hide().map_err(|error| error.to_string());
        }
        let current = notch.inner_size().map_err(|error| error.to_string())?;
        let scale_factor = notch.scale_factor().map_err(|error| error.to_string())?;
        notch
            .set_size(notch_window_size(current, height, scale_factor))
            .map_err(|error| error.to_string())?;
        notch.show().map_err(|error| error.to_string())?;
    }
    Ok(())
}

fn notch_window_size(
    current: PhysicalSize<u32>,
    logical_height: u32,
    scale_factor: f64,
) -> PhysicalSize<u32> {
    let physical_height = (f64::from(logical_height.max(22)) * scale_factor).round() as u32;
    PhysicalSize::new(current.width, physical_height)
}

fn notch_window_size_with_width(
    logical_width: u32,
    logical_height: u32,
    scale_factor: f64,
) -> PhysicalSize<u32> {
    let physical_width = (f64::from(logical_width) * scale_factor).round() as u32;
    let physical_height = (f64::from(logical_height.max(22)) * scale_factor).round() as u32;
    PhysicalSize::new(physical_width, physical_height)
}

#[cfg(test)]
mod notch_window_tests {
    use super::{notch_window_size, PhysicalSize};

    #[test]
    fn command_island_height_tracks_css_pixels_at_display_scaling() {
        assert_eq!(
            notch_window_size(PhysicalSize::new(600, 176), 176, 1.25),
            PhysicalSize::new(600, 220)
        );
        assert_eq!(
            notch_window_size(PhysicalSize::new(600, 560), 560, 1.5),
            PhysicalSize::new(600, 840)
        );
        assert_eq!(
            notch_window_size(PhysicalSize::new(600, 176), 176, 1.0),
            PhysicalSize::new(600, 176)
        );
        assert_eq!(
            notch_window_size(PhysicalSize::new(600, 22), 22, 1.25),
            PhysicalSize::new(600, 28)
        );
    }

    #[test]
    fn command_island_width_tracks_css_pixels_at_display_scaling() {
        assert_eq!(
            super::notch_window_size_with_width(184, 46, 1.25),
            PhysicalSize::new(230, 58)
        );
        assert_eq!(
            super::notch_window_size_with_width(480, 176, 1.5),
            PhysicalSize::new(720, 264)
        );
    }
}

#[tauri::command]
fn set_bar_position(position: String, app: AppHandle) -> Result<(), String> {
    let Some(notch) = app.get_webview_window("notch") else {
        return Ok(());
    };
    let Some(monitor) = notch.primary_monitor().map_err(|error| error.to_string())? else {
        return Ok(());
    };
    position_notch_window(&notch, &monitor, &position)
}

fn position_notch_window(
    notch: &tauri::WebviewWindow,
    monitor: &tauri::Monitor,
    position: &str,
) -> Result<(), String> {
    let monitor_size = monitor.size();
    let monitor_position = monitor.position();
    let window_size = notch.inner_size().map_err(|error| error.to_string())?;
    let width = window_size.width as i32;
    let monitor_width = monitor_size.width as i32;
    let x = match position {
        "left" => monitor_position.x,
        "center" => monitor_position.x + (monitor_width - width).max(0) / 2,
        "right" => monitor_position.x + (monitor_width - width).max(0),
        _ => return Err("Choose left, center, or right for the command island.".to_string()),
    };
    notch
        .set_position(PhysicalPosition::new(x, monitor_position.y))
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn set_bar_size(width: u32, height: u32, position: String, app: AppHandle) -> Result<(), String> {
    if height == 0 {
        return set_bar_height(0, app);
    }
    if !(184..=480).contains(&width) {
        return Err("Command island width must be between 184 and 480 CSS pixels.".to_string());
    }
    if !(22..=560).contains(&height) {
        return Err("Command island height must be between 22 and 560 CSS pixels.".to_string());
    }
    let Some(notch) = app.get_webview_window("notch") else {
        return Ok(());
    };
    let monitor = notch
        .primary_monitor()
        .map_err(|error| error.to_string())?
        .ok_or_else(|| "No monitor is available for the command island.".to_string())?;
    let scale_factor = notch.scale_factor().map_err(|error| error.to_string())?;
    notch
        .set_size(notch_window_size_with_width(width, height, scale_factor))
        .map_err(|error| error.to_string())?;
    position_notch_window(&notch, &monitor, &position)?;
    notch.show().map_err(|error| error.to_string())
}

#[tauri::command]
fn resize_bar(height: u32, app: AppHandle) -> Result<(), String> {
    set_bar_height(height, app)
}

#[tauri::command]
fn set_click_through(ignore: bool, app: AppHandle) -> Result<(), String> {
    let Some(notch) = app.get_webview_window("notch") else {
        return Ok(());
    };
    notch
        .set_ignore_cursor_events(ignore)
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn process_voice_utterance(
    utterance: String,
    mode: Option<String>,
    state: State<'_, AppState>,
) -> Result<TurnResult, String> {
    submit_utterance(
        utterance, mode, None, None, None, None, None, None, None, None, None, None, state,
    )
    .await
}

#[tauri::command]
async fn search_code(
    query: String,
    max_results: Option<usize>,
    literal: Option<bool>,
    project_id: Option<String>,
    state: State<'_, AppState>,
) -> Result<Vec<crate::agent::beast::Hit>, String> {
    let root = agent::runs::saved_project_root(
        &*state.agent.db.lock().map_err(|e| e.to_string())?,
        project_id.as_deref(),
    )?;
    tokio::task::spawn_blocking(move || {
        let searcher = crate::agent::beast::BeastSearcher::new(root);
        searcher.search(&query, max_results.unwrap_or(20), literal.unwrap_or(false))
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
async fn find_symbols(
    query: String,
    max_results: Option<usize>,
    project_id: Option<String>,
    state: State<'_, AppState>,
) -> Result<Vec<crate::agent::beast::SymbolHit>, String> {
    let root = agent::runs::saved_project_root(
        &*state.agent.db.lock().map_err(|e| e.to_string())?,
        project_id.as_deref(),
    )?;
    tokio::task::spawn_blocking(move || {
        let searcher = crate::agent::beast::BeastSearcher::new(root);
        searcher.find_symbols(&query, max_results.unwrap_or(30))
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
async fn rrf_search(
    query: String,
    project_id: Option<String>,
    state: State<'_, AppState>,
) -> Result<Vec<crate::agent::beast::Hit>, String> {
    if query.trim().is_empty() {
        return Ok(Vec::new());
    }

    let root = agent::runs::saved_project_root(
        &*state.agent.db.lock().map_err(|e| e.to_string())?,
        project_id.as_deref(),
    )?;
    let q = query.clone();
    let (code_hits, symbol_hits_raw) = tokio::task::spawn_blocking(move || {
        let searcher = crate::agent::beast::BeastSearcher::new(root);
        searcher.search_code_and_symbols(&q, 20, 20)
    })
    .await
    .map_err(|e| e.to_string())?;

    let symbol_hits: Vec<crate::agent::beast::Hit> = symbol_hits_raw
        .into_iter()
        .map(|s| crate::agent::beast::Hit {
            file: s.file,
            line: s.line,
            span: (s.line, s.line),
            score: 1.0,
            why: format!("symbol:{} [{}]", s.kind, s.name),
            symbol: Some(s.name.clone()),
            content: Some(s.name),
        })
        .collect();

    let mut lists = vec![
        ("code_search", 1.0, code_hits),
        ("symbols", 0.8, symbol_hits),
    ];

    if let Ok(db) = state.agent.db.lock() {
        if let Ok(facts) = db.get_all_facts() {
            let q_low = query.to_lowercase();
            let fact_hits: Vec<crate::agent::beast::Hit> = facts
                .into_iter()
                .filter(|f| f.content.to_lowercase().contains(&q_low))
                .map(|f| crate::agent::beast::Hit {
                    file: "memory://facts".to_string(),
                    line: 1,
                    span: (1, 1),
                    score: f.confidence,
                    why: format!("fact: {}", f.content),
                    symbol: None,
                    content: Some(f.content),
                })
                .collect();
            lists.push(("facts", 0.9, fact_hits));
        }
    }

    Ok(crate::agent::beast::rrf_merge(&lists, 25))
}

#[tauri::command]
fn read_file_content(path: String, max_lines: Option<usize>) -> Result<serde_json::Value, String> {
    let content = std::fs::read_to_string(&path).map_err(|e| e.to_string())?;
    let limit = max_lines.unwrap_or(400);
    let lines: Vec<&str> = content.lines().take(limit).collect();
    let truncated = content.lines().count() > limit;
    Ok(serde_json::json!({
        "path": path,
        "lines_returned": lines.len(),
        "truncated": truncated,
        "content": lines.join("\n")
    }))
}

#[tauri::command]
fn list_directory(path: String) -> Result<Vec<serde_json::Value>, String> {
    let entries = std::fs::read_dir(&path).map_err(|e| e.to_string())?;
    let mut list = Vec::new();
    for entry in entries.flatten() {
        list.push(serde_json::json!({
            "name": entry.file_name().to_string_lossy().to_string(),
            "is_dir": entry.file_type().map(|t| t.is_dir()).unwrap_or(false),
        }));
    }
    Ok(list)
}

#[tauri::command]
fn process_text(action: String, input: String) -> Result<serde_json::Value, String> {
    match action.as_str() {
        "json_pretty" => {
            let res = crate::tools::delphi::DelphiTools::format_json(&input, true)?;
            Ok(serde_json::json!({ "result": res }))
        }
        "json_minify" => {
            let res = crate::tools::delphi::DelphiTools::format_json(&input, false)?;
            Ok(serde_json::json!({ "result": res }))
        }
        "uuid" => {
            let id = crate::tools::delphi::DelphiTools::generate_uuid();
            Ok(serde_json::json!({ "uuid": id }))
        }
        "jwt_decode" => {
            let payload = crate::tools::delphi::DelphiTools::decode_jwt_payload(&input)?;
            Ok(serde_json::json!({ "payload": payload }))
        }
        _ => Err(format!("Unknown action: {}", action)),
    }
}

#[tauri::command]
fn probe_media(path: String) -> Result<crate::tools::delphi::MediaProbeResult, String> {
    crate::tools::delphi::DelphiTools::probe_file(&path)
}

#[tauri::command]
async fn browser_snapshot(url: String) -> Result<crate::agent::browser::BrowserSnapshot, String> {
    let mut op = crate::agent::browser::BrowserOperator::new();
    op.snapshot_url(&url).await
}

#[tauri::command]
fn browser_action(
    node: usize,
    action: String,
    text: Option<String>,
) -> Result<crate::agent::browser::ActionExecutionResult, String> {
    let mut op = crate::agent::browser::BrowserOperator::new();
    op.execute_action(node, &action, text.as_deref())
}

pub fn hidden_cmd(prog: &str) -> std::process::Command {
    let mut cmd = std::process::Command::new(prog);
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    cmd
}

#[tauri::command]
fn review_diff(
    project_id: Option<String>,
    state: State<'_, AppState>,
) -> Result<serde_json::Value, String> {
    let root = agent::runs::saved_project_root(
        &*state.agent.db.lock().map_err(|e| e.to_string())?,
        project_id.as_deref(),
    )?;
    let raw_diff = agent::review::workspace_diff(&root, None)?;
    let diff_files = crate::agent::review::CodeReviewEngine::parse_git_diff(&raw_diff);
    let bundles = crate::agent::review::CodeReviewEngine::bundle_files(&diff_files);
    Ok(serde_json::json!({
        "files_count": diff_files.len(),
        "files": diff_files,
        "bundles": bundles
    }))
}

#[tauri::command]
fn review_scan(
    project_id: Option<String>,
    state: State<'_, AppState>,
) -> Result<serde_json::Value, String> {
    let root = agent::runs::saved_project_root(
        &*state.agent.db.lock().map_err(|e| e.to_string())?,
        project_id.as_deref(),
    )?;
    let raw_diff = agent::review::workspace_diff(&root, None)?;
    let diff_files = crate::agent::review::CodeReviewEngine::parse_git_diff(&raw_diff);
    let findings = crate::agent::review::CodeReviewEngine::review_diff(&diff_files);
    Ok(serde_json::json!({
        "findings_count": findings.len(),
        "findings": findings
    }))
}

#[tauri::command]
fn code_chunk(
    path: String,
    project_id: Option<String>,
    state: State<'_, AppState>,
) -> Result<Vec<crate::agent::beast::CodeChunk>, String> {
    let root = project_id
        .as_deref()
        .map(|id| {
            agent::runs::saved_project_root(
                &*state.agent.db.lock().map_err(|e| e.to_string())?,
                Some(id),
            )
        })
        .transpose()?;
    let path = tools::resolve_inspection_file(&path, root.as_deref())?;
    let content = std::fs::read_to_string(&path).map_err(|e| format!("Read error: {}", e))?;
    let searcher = crate::agent::beast::BeastSearcher::new(
        path.parent().ok_or("Source file folder is unavailable")?,
    );
    Ok(searcher.chunk_file(&path.to_string_lossy(), &content))
}

#[tauri::command]
fn capture_screen(target: Option<String>) -> Result<serde_json::Value, String> {
    let t = target.as_deref().unwrap_or("active_window");
    let now_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    match crate::tools::win32::capture_screen(t) {
        Ok((bytes, width, height, title, app)) => {
            let b64 = crate::tools::win32::base64_encode(&bytes);
            Ok(serde_json::json!({
                "status": "captured",
                "target": t,
                "app": app,
                "title": title,
                "width": width,
                "height": height,
                "data_url": format!("data:image/bmp;base64,{}", b64),
                "timestamp": now_ms,
            }))
        }
        Err(e) => {
            let (title, process) = crate::tools::win32::get_active_window_info();
            Ok(serde_json::json!({
                "status": "fallback",
                "app": process,
                "title": title,
                "error": e,
                "timestamp": now_ms,
            }))
        }
    }
}

#[tauri::command]
async fn screen_ocr(
    target: Option<String>,
    state: State<'_, AppState>,
) -> Result<serde_json::Value, String> {
    let t = target.unwrap_or_else(|| "active_window".to_string());
    let res = state
        .agent
        .tools
        .invoke("screen.ocr", serde_json::json!({ "target": t }))
        .await
        .map_err(|e| e.to_string())?;
    Ok(res.output)
}

#[tauri::command]
fn set_stt_cadence(cadence: String, state: State<'_, AppState>) -> Result<(), String> {
    let frames = match cadence.to_lowercase().as_str() {
        "snappy" => 2,
        "dictation" => 8,
        _ => 4,
    };
    state.audio_capture.set_stt_cadence(frames);
    Ok(())
}

#[tauri::command]
fn list_windows() -> Result<Vec<crate::tools::win32::WindowInfo>, String> {
    Ok(crate::tools::win32::list_windows())
}

#[tauri::command]
fn focus_window(query: String) -> Result<bool, String> {
    crate::tools::win32::focus_window(&query)
}

#[tauri::command]
fn set_window_state(query: String, state: String) -> Result<bool, String> {
    crate::tools::win32::set_window_state(&query, &state)
}

#[tauri::command]
fn scan_desktop_repos() -> Result<Vec<crate::tools::scaffold::DiscoveredRepoInfo>, String> {
    Ok(crate::tools::scaffold::ScaffoldEngine::scan_desktop_repositories())
}

#[tauri::command]
fn scaffold_project_archetype(
    archetype: String,
    project_name: String,
    target_path: String,
) -> Result<String, String> {
    crate::tools::scaffold::ScaffoldEngine::scaffold_archetype(
        &archetype,
        &project_name,
        &target_path,
    )
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ProjectFileNode {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub size_bytes: Option<u64>,
    pub children: Option<Vec<ProjectFileNode>>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ProjectCommandResult {
    pub exit_code: i32,
    pub stdout: String,
    pub stderr: String,
    pub duration_ms: u64,
}

fn build_project_tree(
    dir: &std::path::Path,
    current_depth: usize,
    max_depth: usize,
) -> Vec<ProjectFileNode> {
    let mut nodes = Vec::new();
    let entries = match std::fs::read_dir(dir) {
        Ok(e) => e,
        Err(_) => return nodes,
    };

    let ignored_names = [
        "node_modules",
        ".git",
        "target",
        "dist",
        ".next",
        "build",
        ".turbo",
        "cache",
        "__pycache__",
        ".vscode",
        ".idea",
        ".DS_Store",
        "Thumbs.db",
    ];

    for entry in entries.flatten() {
        let path = entry.path();
        let name = match path.file_name().and_then(|n| n.to_str()) {
            Some(n) => n.to_string(),
            None => continue,
        };

        if ignored_names.contains(&name.as_str()) {
            continue;
        }

        let is_dir = entry.file_type().map(|t| t.is_dir()).unwrap_or(false);
        let size_bytes = if !is_dir {
            entry.metadata().ok().map(|m| m.len())
        } else {
            None
        };

        let children = if is_dir && current_depth < max_depth {
            Some(build_project_tree(&path, current_depth + 1, max_depth))
        } else if is_dir {
            Some(Vec::new())
        } else {
            None
        };

        nodes.push(ProjectFileNode {
            name,
            path: path.to_string_lossy().to_string(),
            is_dir,
            size_bytes,
            children,
        });
    }

    nodes.sort_by(|a, b| match (a.is_dir, b.is_dir) {
        (true, false) => std::cmp::Ordering::Less,
        (false, true) => std::cmp::Ordering::Greater,
        _ => a.name.to_lowercase().cmp(&b.name.to_lowercase()),
    });

    nodes
}

#[tauri::command]
fn inspect_project_tree(
    path: String,
    max_depth: Option<usize>,
) -> Result<Vec<ProjectFileNode>, String> {
    let root = std::path::PathBuf::from(&path);
    if !root.exists() {
        return Err(format!("Path does not exist: {}", path));
    }
    if !root.is_dir() {
        return Err(format!("Path is not a directory: {}", path));
    }
    let depth_limit = max_depth.unwrap_or(3);
    Ok(build_project_tree(&root, 0, depth_limit))
}

#[tauri::command]
fn read_project_file(path: String) -> Result<String, String> {
    std::fs::read_to_string(&path).map_err(|e| format!("Failed to read file: {}", e))
}

#[tauri::command]
fn write_project_file(path: String, content: String) -> Result<bool, String> {
    let file_path = std::path::PathBuf::from(&path);
    if let Some(parent) = file_path.parent() {
        if !parent.exists() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create directories: {}", e))?;
        }
    }
    std::fs::write(&file_path, content)
        .map(|_| true)
        .map_err(|e| format!("Failed to write file: {}", e))
}

#[tauri::command]
fn create_project_file_or_dir(path: String, is_dir: bool) -> Result<bool, String> {
    let target = std::path::PathBuf::from(&path);
    if is_dir {
        std::fs::create_dir_all(&target)
            .map(|_| true)
            .map_err(|e| format!("Failed to create directory: {}", e))
    } else {
        if let Some(parent) = target.parent() {
            if !parent.exists() {
                std::fs::create_dir_all(parent)
                    .map_err(|e| format!("Failed to create parent directory: {}", e))?;
            }
        }
        if !target.exists() {
            std::fs::write(&target, "")
                .map(|_| true)
                .map_err(|e| format!("Failed to create file: {}", e))
        } else {
            Ok(true)
        }
    }
}

#[tauri::command]
fn delete_project_path(path: String) -> Result<bool, String> {
    let target = std::path::PathBuf::from(&path);
    if !target.exists() {
        return Ok(true);
    }
    if target.is_dir() {
        std::fs::remove_dir_all(&target)
            .map(|_| true)
            .map_err(|e| format!("Failed to remove directory: {}", e))
    } else {
        std::fs::remove_file(&target)
            .map(|_| true)
            .map_err(|e| format!("Failed to remove file: {}", e))
    }
}

#[tauri::command]
async fn execute_project_command(
    project_path: String,
    command: String,
) -> Result<ProjectCommandResult, String> {
    let start = std::time::Instant::now();
    let root = std::path::PathBuf::from(&project_path);
    if !root.exists() {
        return Err(format!(
            "Working directory does not exist: {}",
            project_path
        ));
    }

    #[cfg(target_os = "windows")]
    let output = {
        let mut cmd = tokio::process::Command::new("powershell");
        cmd.args([
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-Command",
            &command,
        ]);
        cmd.current_dir(&root);
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
        cmd.output()
            .await
            .map_err(|e| format!("Failed to execute command: {}", e))?
    };

    #[cfg(not(target_os = "windows"))]
    let output = {
        let mut cmd = tokio::process::Command::new("sh");
        cmd.args(["-c", &command]);
        cmd.current_dir(&root);
        cmd.output()
            .await
            .map_err(|e| format!("Failed to execute command: {}", e))?
    };

    let duration_ms = start.elapsed().as_millis() as u64;
    let exit_code = output
        .status
        .code()
        .unwrap_or(if output.status.success() { 0 } else { 1 });
    let stdout = String::from_utf8_lossy(&output.stdout).to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).to_string();

    Ok(ProjectCommandResult {
        exit_code,
        stdout,
        stderr,
        duration_ms,
    })
}

#[tauri::command]
fn get_project_git_diff(project_path: String) -> Result<serde_json::Value, String> {
    let root = std::path::PathBuf::from(&project_path);
    if !root.exists() {
        return Err(format!("Project path does not exist: {}", project_path));
    }

    let branch_output = hidden_cmd("git")
        .args(["-C", &project_path, "rev-parse", "--abbrev-ref", "HEAD"])
        .output()
        .ok();
    let branch = branch_output
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_else(|| "main".to_string());

    let status_output = hidden_cmd("git")
        .args(["-C", &project_path, "status", "--porcelain"])
        .output()
        .ok();
    let raw_status = status_output
        .map(|o| String::from_utf8_lossy(&o.stdout).to_string())
        .unwrap_or_default();

    let mut modified_files = Vec::new();
    for line in raw_status.lines() {
        let trimmed = line.trim();
        if trimmed.len() > 3 {
            modified_files.push(trimmed[3..].trim().to_string());
        }
    }

    let diff_output = hidden_cmd("git")
        .args(["-C", &project_path, "diff", "HEAD"])
        .output()
        .ok();
    let diff = diff_output
        .map(|o| String::from_utf8_lossy(&o.stdout).to_string())
        .unwrap_or_default();

    Ok(serde_json::json!({
        "branch": branch,
        "diff": diff,
        "modified_files": modified_files,
        "has_changes": !modified_files.is_empty() || !diff.is_empty(),
    }))
}

#[tauri::command]
fn commit_project_changes(
    project_path: String,
    message: String,
) -> Result<serde_json::Value, String> {
    let clean_msg = message.trim();
    if clean_msg.is_empty() {
        return Err("Commit message cannot be empty".to_string());
    }

    let add_res = hidden_cmd("git")
        .args(["-C", &project_path, "add", "-A"])
        .output()
        .map_err(|e| format!("git add failed: {}", e))?;

    if !add_res.status.success() {
        return Err(String::from_utf8_lossy(&add_res.stderr).to_string());
    }

    let commit_res = hidden_cmd("git")
        .args(["-C", &project_path, "commit", "-m", clean_msg])
        .output()
        .map_err(|e| format!("git commit failed: {}", e))?;

    let stdout = String::from_utf8_lossy(&commit_res.stdout).to_string();
    let stderr = String::from_utf8_lossy(&commit_res.stderr).to_string();

    Ok(serde_json::json!({
        "success": commit_res.status.success(),
        "stdout": stdout,
        "stderr": stderr,
    }))
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectScriptInfo {
    pub name: String,
    pub command: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectMetadataDto {
    pub name: String,
    pub description: String,
    pub framework: String,
    pub package_manager: String,
    pub git_branch: Option<String>,
    pub uncommitted_changes_count: usize,
    pub dependencies_count: usize,
    pub dev_dependencies_count: usize,
    pub scripts: Vec<ProjectScriptInfo>,
    pub total_files_count: usize,
    pub last_modified: String,
}

#[tauri::command]
fn inspect_project_metadata(path: String) -> Result<ProjectMetadataDto, String> {
    let root = std::path::PathBuf::from(&path);
    if !root.exists() {
        return Err(format!("Project directory does not exist: {}", path));
    }

    let folder_name = root
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("project")
        .to_string();

    let mut name = folder_name.clone();
    let mut description = String::new();
    let mut framework = "Generic Workspace".to_string();
    let mut package_manager = "npm".to_string();
    let mut dependencies_count = 0;
    let mut dev_dependencies_count = 0;
    let mut scripts = Vec::new();

    let pkg_json_path = root.join("package.json");
    let cargo_path = root.join("Cargo.toml");
    let readme_path = root.join("README.md");

    // Read README.md for real project description if available
    if readme_path.exists() {
        if let Ok(readme_content) = std::fs::read_to_string(&readme_path) {
            for line in readme_content.lines() {
                let trimmed = line.trim();
                if trimmed.is_empty() {
                    continue;
                }
                if trimmed.starts_with('#') {
                    let heading_text = trimmed.trim_start_matches('#').trim();
                    if !heading_text.eq_ignore_ascii_case(&name) && description.is_empty() {
                        description = heading_text.to_string();
                    }
                    continue;
                }
                if description.is_empty() && !trimmed.starts_with("```") {
                    description = trimmed.to_string();
                    break;
                }
            }
        }
    }

    // Inspect package.json
    if pkg_json_path.exists() {
        if let Ok(content) = std::fs::read_to_string(&pkg_json_path) {
            if let Ok(json) = serde_json::from_str::<serde_json::Value>(&content) {
                if let Some(n) = json.get("name").and_then(|v| v.as_str()) {
                    if !n.trim().is_empty() {
                        name = n.to_string();
                    }
                }
                if description.is_empty() {
                    if let Some(desc) = json.get("description").and_then(|v| v.as_str()) {
                        description = desc.to_string();
                    }
                }

                let mut deps_list = Vec::new();
                if let Some(d) = json.get("dependencies").and_then(|v| v.as_object()) {
                    dependencies_count = d.len();
                    for k in d.keys() {
                        deps_list.push(k.as_str());
                    }
                }
                if let Some(d) = json.get("devDependencies").and_then(|v| v.as_object()) {
                    dev_dependencies_count = d.len();
                    for k in d.keys() {
                        deps_list.push(k.as_str());
                    }
                }

                // Detect framework from dependencies
                if deps_list.iter().any(|&d| d == "next") {
                    framework = "Next.js".to_string();
                } else if root.join("src-tauri").exists()
                    || deps_list.iter().any(|&d| d.starts_with("@tauri-apps"))
                {
                    framework = "Tauri Desktop".to_string();
                } else if deps_list.iter().any(|&d| d == "vite") {
                    framework = if deps_list.iter().any(|&d| d == "react") {
                        "React + Vite".to_string()
                    } else if deps_list.iter().any(|&d| d == "vue") {
                        "Vue + Vite".to_string()
                    } else {
                        "Vite".to_string()
                    };
                } else if deps_list.iter().any(|&d| d == "react") {
                    framework = "React".to_string();
                } else if deps_list
                    .iter()
                    .any(|&d| d == "express" || d == "hono" || d == "fastify")
                {
                    framework = "Node.js API".to_string();
                } else {
                    framework = "JavaScript/TypeScript".to_string();
                }

                // Extract scripts
                if let Some(s) = json.get("scripts").and_then(|v| v.as_object()) {
                    for (k, v) in s {
                        if let Some(cmd) = v.as_str() {
                            scripts.push(ProjectScriptInfo {
                                name: k.clone(),
                                command: cmd.to_string(),
                            });
                        }
                    }
                }

                // Detect package manager from lockfiles
                if root.join("bun.lock").exists() || root.join("bun.lockb").exists() {
                    package_manager = "bun".to_string();
                } else if root.join("pnpm-lock.yaml").exists() {
                    package_manager = "pnpm".to_string();
                } else if root.join("yarn.lock").exists() {
                    package_manager = "yarn".to_string();
                } else if root.join("package-lock.json").exists() {
                    package_manager = "npm".to_string();
                } else {
                    package_manager = "npm".to_string();
                }
            }
        }
    } else if cargo_path.exists() {
        framework = if root.join("src-tauri").exists() {
            "Tauri Desktop".to_string()
        } else {
            "Rust Crate".to_string()
        };
        package_manager = "cargo".to_string();
        if let Ok(content) = std::fs::read_to_string(&cargo_path) {
            for line in content.lines() {
                let trimmed = line.trim();
                if trimmed.starts_with("name =") && name == folder_name {
                    if let Some(val) = trimmed.split('=').nth(1) {
                        name = val.trim().trim_matches('"').to_string();
                    }
                }
                if trimmed.starts_with("description =") && description.is_empty() {
                    if let Some(val) = trimmed.split('=').nth(1) {
                        description = val.trim().trim_matches('"').to_string();
                    }
                }
            }
        }
        scripts.push(ProjectScriptInfo {
            name: "run".to_string(),
            command: "cargo run".to_string(),
        });
        scripts.push(ProjectScriptInfo {
            name: "build".to_string(),
            command: "cargo build".to_string(),
        });
        scripts.push(ProjectScriptInfo {
            name: "test".to_string(),
            command: "cargo test".to_string(),
        });
    }

    if description.is_empty() {
        description = format!("Active workspace at {}", path);
    }

    // Git branch detection
    let mut git_branch = None;
    let head_path = root.join(".git").join("HEAD");
    if head_path.exists() {
        if let Ok(head_str) = std::fs::read_to_string(&head_path) {
            let trimmed = head_str.trim();
            if let Some(branch) = trimmed.strip_prefix("ref: refs/heads/") {
                git_branch = Some(branch.to_string());
            } else if !trimmed.is_empty() {
                git_branch = Some(trimmed.chars().take(7).collect());
            }
        }
    }

    // Git uncommitted changes count
    let mut uncommitted_changes_count = 0;
    if root.join(".git").exists() {
        let status_res = std::process::Command::new("git")
            .args(["-C", &path, "status", "--porcelain"])
            .output()
            .ok();
        if let Some(output) = status_res {
            let raw_str = String::from_utf8_lossy(&output.stdout);
            uncommitted_changes_count = raw_str.lines().filter(|l| !l.trim().is_empty()).count();
        }
    }

    // Count files recursively excluding node_modules, target, .git
    let mut total_files_count = 0;
    let mut stack = vec![root.clone()];
    while let Some(dir) = stack.pop() {
        if let Ok(entries) = std::fs::read_dir(&dir) {
            for entry in entries.flatten() {
                let file_name = entry.file_name().to_string_lossy().to_string();
                if file_name.starts_with('.')
                    || file_name == "node_modules"
                    || file_name == "target"
                    || file_name == "dist"
                {
                    continue;
                }
                if let Ok(ft) = entry.file_type() {
                    if ft.is_dir() {
                        if stack.len() < 30 {
                            stack.push(entry.path());
                        }
                    } else {
                        total_files_count += 1;
                    }
                }
            }
        }
    }

    // Last modified time
    let last_modified = root
        .metadata()
        .and_then(|m| m.modified())
        .ok()
        .and_then(|time| std::time::SystemTime::now().duration_since(time).ok())
        .map(|dur| {
            let hours = dur.as_secs() / 3600;
            if hours < 24 {
                "Today".to_string()
            } else {
                let days = hours / 24;
                if days == 1 {
                    "Yesterday".to_string()
                } else {
                    format!("{}d ago", days)
                }
            }
        })
        .unwrap_or_else(|| "Recently".to_string());

    Ok(ProjectMetadataDto {
        name,
        description,
        framework,
        package_manager,
        git_branch,
        uncommitted_changes_count,
        dependencies_count,
        dev_dependencies_count,
        scripts,
        total_files_count,
        last_modified,
    })
}

#[tauri::command]
fn init_project_git(path: String) -> Result<String, String> {
    let output = hidden_cmd("git")
        .args(["-C", &path, "init"])
        .output()
        .map_err(|e| format!("Failed to run git init: {}", e))?;
    if output.status.success() {
        Ok("Initialized empty Git repository".to_string())
    } else {
        Err(String::from_utf8_lossy(&output.stderr).to_string())
    }
}

pub fn run() {
    boot_trace::mark("process_entry");
    boot_trace::mark("database_open_begin");
    let db = match Database::open_app_database() {
        Ok(d) => {
            boot_trace::mark("database_open_complete");
            Arc::new(Mutex::new(d))
        }
        Err(error) => {
            eprintln!("FRIDAY cannot open its saved workspace: {error}. Existing data has been retained. Repair storage before restarting.");
            return;
        }
    };

    if let Err(error)=db.lock().map_err(|_|"Native epoch storage is unavailable".to_string()).and_then(|guard|dsh_native_epoch::establish(&guard.conn,&Database::get_app_db_path())) {
        eprintln!("FRIDAY cannot establish native crash containment: {error}");return;
    }
    boot_trace::mark("agent_config_begin");
    let mut glm_config = GlmConfig::default();
    if let Ok(db_guard) = db.lock() {
        if let Ok(Some(url)) = db_guard.get_setting("glm_base_url") {
            if !url.trim().is_empty() {
                glm_config.base_url = url;
            }
        }
        if let Ok(Some(hm)) = db_guard.get_setting("glm_heavy_model") {
            if !hm.trim().is_empty() {
                glm_config.heavy_model = hm;
            }
        }
        if let Ok(Some(lm)) = db_guard.get_setting("glm_light_model") {
            if !lm.trim().is_empty() {
                glm_config.light_model = lm;
            }
        }
        if let Some(Ok(Some(k))) = crate::credential_policy::with_credential_access(|| {
            db_guard.get_setting("glm_api_key")
        }) {
            if !k.trim().is_empty() {
                glm_config.api_key = k;
            }
        }
    }

    boot_trace::mark("agent_config_complete");
    boot_trace::mark("agent_core_begin");
    let agent = Arc::new(AgentCore::new(db.clone(), glm_config));
    boot_trace::mark("agent_core_complete");
    boot_trace::mark("native_state_begin");
    let places = Arc::new(places::NativePlaceService::new(db.clone()));
    let kernel = Arc::new(crate::agent::machine::HarnessKernel::with_mcp_client(
        agent.tools.mcp_client.clone(),
    ));

    // Python is an optional tool adapter; AgentCore owns execution. Initialize
    // the adapter lazily only when a configured MCP-backed tool needs it.

    let audio_capture = Arc::new(AudioCaptureManager::new(kernel.clone(), agent.clone()));
    audio_capture.set_phrase_bank(agent.phrase_bank.clone());

    let scheduler = Arc::new(SchedulerManager::new(db.clone(), agent.tools.clone()));
    scheduler.start();

    let skills = Arc::new(SkillRegistry::new(db.clone()));
    let piper = crate::voice::piper::PiperEngine::new();
    let piper_control = piper.control();
    let piper = Arc::new(tokio::sync::Mutex::new(piper));
    let perception = Arc::new(crate::agent::perception::WindowsPerceptionEngine::new());
    let overwatch = Arc::new(crate::agent::overwatch::OverwatchManager::new());
    let legion = Arc::new(crate::agent::legion::IronLegionSwarm::new());
    let episodic = Arc::new(crate::memory::episodic::EpisodicContextEngine::new(db));
    let host_actions = match dsh_host_actions::DshHostActions::new(agent.clone()) {
        Ok(actions) => Arc::new(actions),
        Err(error) => {
            eprintln!("FRIDAY cannot open Harness action storage: {error}");
            return;
        }
    };
    let dsh = Arc::new(dsh_sdk::DshManager::with_host_actions(
        agent.db.clone(),
        host_actions,
    ));
    boot_trace::mark("native_state_complete");
    boot_trace::mark("tauri_builder_begin");
    let page_trace = boot_trace::mark as fn(&str);
    let setup_trace = boot_trace::mark as fn(&str);
    let speech_trace = boot_trace::mark as fn(&str);
    let app = tauri::Builder::default()
        .manage(voice::service::PiperService::default())
        .manage(window_mode::WindowModeState::default())
        .manage(notch::NotchController::default())
        .manage(dsh_runtime::DshRuntimeManager::default())
        .manage(dsh_office_setup::OfficeSetupManager::default())
        .manage(NativeExitBarrier::default())
        .manage(browser_session::BrowserSessions::default())
        .manage(business_search::ResearchControls::default())
        .manage(capture_shortcut::CaptureShortcutRuntime::default())
        .manage(companion::CompanionManager::default())
        .manage(AppState {
            places,
            agent,
            kernel,
            audio_capture,
            scheduler,
            skills,
            piper,
            piper_control,
            perception,
            overwatch,
            legion,
            episodic,
            dsh,
        })
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    let alt_shift_l = Shortcut::new(Some(Modifiers::ALT), Code::ShiftLeft);
                    let alt_shift_r = Shortcut::new(Some(Modifiers::ALT), Code::ShiftRight);
                    let is_alt_shift = shortcut == &alt_shift_l || shortcut == &alt_shift_r;

                    let mut is_alt_space = false;
                    if let Ok(alt_space) = "alt+space".parse::<Shortcut>() {
                        if shortcut == &alt_space {
                            is_alt_space = true;
                        }
                    }

                    if is_alt_shift || is_alt_space {
                        if event.state() == ShortcutState::Pressed {
                            if let Some(bar) = app.get_webview_window("main") {
                                // Capture stays in the background; the Notch provides feedback.
                                let _ = bar.emit("global-shortcut-voice-toggle", "pressed");
                            }
                        } else if event.state() == ShortcutState::Released {
                            if let Some(bar) = app.get_webview_window("main") {
                                let _ = bar.emit("global-shortcut-voice-toggle", "released");
                            }
                        }
                    }
                    if let Ok(alt_shift_space) = "alt+shift+space".parse::<Shortcut>() {
                        if shortcut == &alt_shift_space && event.state() == ShortcutState::Pressed {
                            if let Some(console) = app
                                .get_webview_window("console")
                                .or_else(|| app.get_webview_window("main"))
                            {
                                let _ = console.show();
                                let _ = console.unminimize();
                                let _ = console.set_focus();
                                let _ = console.emit("global-shortcut-console", "toggle");
                            }
                        }
                    }
                    if let Ok(alt_shift_d) = "alt+shift+d".parse::<Shortcut>() {
                        if shortcut == &alt_shift_d && event.state() == ShortcutState::Pressed {
                            if let Some(bar) = app.get_webview_window("main") {
                                let _ = bar.emit("global-shortcut-dictation", "toggle");
                            }
                        }
                    }
                })
                .build(),
        )
        .invoke_handler(|invoke| {
            // External research pages must never call desktop operator commands.
            if invoke
                .message
                .webview_ref()
                .label()
                .starts_with("business-search-")
                || invoke
                    .message
                    .webview_ref()
                    .label()
                    .starts_with("browser-session-")
            {
                invoke
                    .resolver
                    .reject("External browser pages cannot invoke FRIDAY commands");
                return true;
            }
            let handler: fn(tauri::ipc::Invoke<tauri::Wry>) -> bool = tauri::generate_handler![
                submit_utterance,
                activity_commands::get_live_timers,
                activity_commands::get_now_playing,
                activity_commands::start_live_timer,
                activity_commands::control_live_timer,
                activity_commands::control_now_playing,
                companion::start_companion,
                companion::get_companion_status,
                companion_setup::prepare_companion,
                companion::stop_companion,
                companion::update_companion,
                places::get_place_data,
                business_research::read_business_site,
                business_research::search_business_sources,
                business_search::open_business_search,
                business_search::capture_business_search,
                business_search::open_selected_business,
                business_search::capture_selected_business,
                business_search::close_business_search,
                business_search::pull_selected_business,
                places::cancel_place_request,
                confirm_plan,
                cancel_run,
                inspect_run_recovery,
                get_recovery_inbox,
                reconcile_run_action,
                continue_recovered_run,
                cancel_request,
                stop_all,
                cancel_plan,
                workspace_commands::workspace_snapshot,
                creative_commands::creative_list,
                creative_commands::creative_save,
                creative_commands::creative_asset_put,
                creative_commands::creative_asset_get,
                font_library::font_library_catalog,
                font_library::font_library_original,
                capture_shortcut::capture_shortcut_claim,
                capture_shortcut::capture_shortcut_register,
                capture_shortcut::capture_shortcut_release,
                creative_commands::creative_asset_remove,
                workspace_commands::workspace_select,
                workspace_commands::get_message_context,
                workspace_commands::get_thread_tool_history,
                desktop_apps::desktop_app_inventory,
                workspace_commands::save_explicit_preference,
                workspace_commands::capture_webpage,
                workspace_commands::capture_text_file,
                workspace_commands::workspace_import_daily,
                workspace_commands::get_daily_preferences,
                workspace_commands::save_daily_preferences,
                workspace_commands::workspace_create_project,
                workspace_commands::workspace_save,
                workspace_commands::workspace_create_website_folder,
                workspace_commands::choose_project_folder,
                workspace_commands::workspace_delete,
                workspace_commands::workspace_import,
                workspace_commands::workspace_search,
                workspace_commands::workspace_agenda,
                workspace_commands::get_run_history,
                workspace_commands::get_run_events,
                workspace_commands::get_request_run,
                workspace_commands::get_run_receipt,
                workspace_commands::get_reconcile_actions,
                workspace_commands::undo_action,
                workspace_commands::save_reminder,
                workspace_commands::preview_reminder,
                workspace_commands::get_automation_history,
                undo_last,
                get_telemetry,
                health::get_settings_health,
                health::get_resource_sample,
                start_mic_capture,
                get_speech_status,
                get_speech_runtime_status,
                get_speech_service_status,
                retry_speech_service,
                stop_mic_capture,
                finish_mic_capture,
                get_audio_rms,
                barge_in,
                is_speaking,
                speak_text,
                get_facts,
                add_fact,
                update_fact,
                routine_learning::draft_routine_from_run,
                browser_session::open_browser_session,
                browser_session::list_browser_sessions,
                browser_session::read_browser_session,
                browser_session::choose_browser_upload,
                browser_session::audit_browser_delivery,
                browser_session::resize_browser_delivery,
                delete_fact,
                get_audit_log,
                get_threads,
                create_thread,
                add_message,
                delete_thread,
                rename_thread,
                toggle_thread_pin,
                get_active_thread,
                set_active_thread,
                get_messages,
                get_automations,
                toggle_automation,
                create_automation,
                delete_automation,
                trigger_automation,
                harness_schedule_commands::harness_schedule_list,
                harness_schedule_commands::harness_schedule_preview,
                harness_schedule_commands::harness_schedule_save,
                harness_schedule_commands::harness_schedule_set_enabled,
                harness_schedule_commands::harness_schedule_history,
                harness_schedule_commands::harness_schedule_delete,
                harness_schedule_commands::harness_schedule_stop,
                harness_schedule_commands::harness_schedule_run,
                get_skills,
                log_frontend_error,
                toggle_skill,
                save_api_key,
                get_api_key_status,
                get_glm_settings,
                update_glm_settings,
                test_glm_connection,
                get_kokoro_status,
                get_piper_status,
                get_ollama_status,
                piper_speak,
                piper_prepare,
                piper_stop,
                get_piper_engine_status,
                configure_piper,
                inspect_cursor_element,
                inspect_focused_app,
                actuate_uia_element,
                get_overwatch_interjections,
                dismiss_overwatch_interjection,
                inspect_clipboard_for_overwatch,
                dispatch_legion_swarm,
                get_legion_status,
                get_episodic_timeline,
                search_episodic_timeline,
                record_episodic_event,
                get_network_telemetry,
                terminate_process_socket,
                get_orbital_telemetry,
                get_maritime_telemetry,
                get_geospatial_telemetry,
                get_hardware_vitals,
                toggle_os_fullscreen,
                set_app_fullscreen,
                settings::get_desktop_settings,
                settings::save_desktop_settings,
                settings::test_provider_profile,
                settings::activate_provider_profile,
                get_ai_models,
                set_active_model,
                update_ai_model,
                add_ai_model,
                delete_ai_model,
                toggle_model_status,
                test_model_connection,
                test_all_models,
                learn_correction,
                get_hotwords,
                show_console,
                hide_console,
                show_bar,
                hide_bar,
                set_bar_height,
                set_bar_size,
                notch::configure_notch,
                set_bar_position,
                resize_bar,
                set_click_through,
                process_voice_utterance,
                search_code,
                find_symbols,
                rrf_search,
                read_file_content,
                list_directory,
                process_text,
                probe_media,
                browser_snapshot,
                browser_action,
                review_diff,
                review_scan,
                code_chunk,
                start_wake_word,
                stop_wake_word,
                get_wake_word_status,
                set_wake_word_sensitivity,
                start_listening,
                stop_listening,
                capture_screen,
                screen_ocr,
                set_stt_cadence,
                list_windows,
                focus_window,
                set_window_state,
                app_minimize,
                app_toggle_maximize,
                app_is_maximized,
                app_start_dragging,
                app_close,
                scan_desktop_repos,
                scaffold_project_archetype,
                inspect_project_tree,
                read_project_file,
                workbench_commands::workbench_read_bytes,
                list_produced_brand_studies,
                resolve_produced_brand_study,
                workbench_commands::workbench_choose_files,
                workspace_terminal::workspace_terminal_list,
                workspace_terminal::workspace_terminal_read,
                workspace_terminal::workspace_terminal_input,
                workspace_terminal::workspace_terminal_resize,
                workspace_terminal::workspace_terminal_stop,
                extensions::extension_list,
                mcp_host::mcp_list,
                mcp_host::mcp_save,
                mcp_host::mcp_remove,
                mcp_host::mcp_connect,
                mcp_host::mcp_disconnect,
                mcp_host::mcp_registry,
                mcp_host::mcp_read_resource,
                mcp_host::mcp_get_prompt,
                mcp_runtime::mcp_runtime_inventory,
                mcp_host::mcp_oauth_start,
                mcp_host::mcp_oauth_status,
                mcp_host::mcp_oauth_cancel,
                mcp_host::mcp_oauth_signout,
                mcp_host::mcp_oauth_open,
                project_knowledge::project_knowledge_search,
                project_knowledge::project_knowledge_cancel,
                project_knowledge::project_knowledge_read,
                client_acquisition::list_client_leads,
                client_acquisition::save_client_lead,
                client_acquisition::delete_client_lead,
                client_acquisition::save_client_follow_up,
                client_quotations::list_client_quotations,
                client_quotations::create_client_quotation,
                website_caretaker::caretaker_load,
                website_caretaker::caretaker_save,
                website_caretaker::caretaker_schedule,
                better_tstack::attach_generated_website,
                website_preview::website_preview_status,
                website_preview::website_preview_stop,
                extensions::extension_save,
                extensions::extension_read_source,
                dsh_runtime_commands::dsh_runtime_status,
                dsh_runtime_commands::dsh_runtime_install,
                dsh_office_setup::dsh_office_status,
                dsh_office_setup::dsh_office_install,
                dsh_office_setup::dsh_office_cancel,
                dsh_office_preview::dsh_office_preview,
                dsh_message_commands::dsh_session_messages,
                dsh_result_continuity::dsh_answer_preview,
                dsh_result_continuity::dsh_answer_save,
                dsh_host_commands::dsh_host_actions_list,
                dsh_host_commands::dsh_host_action_confirm,
                dsh_host_commands::dsh_host_action_cancel,
                dsh_host_commands::dsh_host_action_undo,
                dsh_host_commands::dsh_control_submit,
                dsh_host_commands::dsh_goal_submit,
                dsh_host_commands::dsh_goal_input_submit,
                dsh_host_commands::dsh_goal_voice_input_submit,
                dsh_host_commands::dsh_goal_input_get,
                dsh_host_commands::dsh_goal_input_list,
                dsh_host_commands::dsh_goal_input_stop,
                dsh_host_commands::dsh_goal_snapshot,
                dsh_host_commands::dsh_goal_request,
                dsh_host_commands::dsh_goal_recovery_preview,
                dsh_host_commands::dsh_goal_member_control_submit,
                dsh_host_commands::dsh_control_get,
                dsh_host_commands::dsh_control_cancel,
                dsh_host_commands::dsh_control_list,
                dsh_host_commands::dsh_member_controls_list,
                dsh_host_commands::dsh_members_list,
                dsh_host_commands::dsh_team_snapshot,
                dsh_host_commands::dsh_jobs_list,
                dsh_host_commands::dsh_job_read,
                dsh_host_commands::dsh_job_stop,
                dsh_work_links::dsh_work_link_candidates,
                dsh_work_links::dsh_work_links_list,
                dsh_work_links::dsh_work_link_attach,
                dsh_work_links::dsh_work_link_remove,
                dsh_work_links::dsh_work_link_set_context,
                dsh_work_links::dsh_work_links_context,
                dsh_work_links::dsh_work_link_open,
                work_context::work_memory_snapshot,
                work_context::work_context_get_policy,
                work_context::work_context_save_policy,
                work_context::work_context_preview,
                work_context::work_context_get_receipts,
                dsh_host_commands::dsh_context_receipts,
                dsh_sdk::dsh_session_start,
                dsh_sdk::dsh_stop,
                dsh_sdk::dsh_status,
                dsh_sdk::dsh_events,
                dsh_sdk::dsh_pending_requests,
                dsh_sdk::dsh_respond_approval,
                dsh_sdk::dsh_user_questions,
                dsh_sdk::dsh_respond_user_question,
                dsh_sdk::dsh_session_prompt,
                dsh_sdk::dsh_session_turn,
                dsh_sdk::dsh_session_resume,
                dsh_sdk::dsh_session_wait,
                dsh_sdk::dsh_session_query,
                dsh_sdk::dsh_session_create,
                dsh_sdk::dsh_session_list,
                dsh_sdk::dsh_session_get,
                dsh_sdk::dsh_session_update,
                dsh_sdk::dsh_session_archive,
                dsh_sdk::dsh_session_events,
                write_project_file,
                create_project_file_or_dir,
                delete_project_path,
                execute_project_command,
                get_project_git_diff,
                commit_project_changes,
                inspect_project_metadata,
                init_project_git
            ];
            handler(invoke)
        })
        .on_page_load(move |_webview, payload| {
            let phase = match payload.event() {
                tauri::webview::PageLoadEvent::Started => "webview_load_started",
                tauri::webview::PageLoadEvent::Finished => "webview_load_finished",
            };
            page_trace(phase);
        })
        .setup(move |app| {
            setup_trace("setup_begin");
            let speech_app = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                speech_trace("speech_initialize_begin");
                let resources = speech_app.path().resource_dir().ok();
                if let Err(error) = speech_app
                    .state::<voice::service::PiperService>()
                    .ensure(resources.as_deref())
                    .await
                {
                    speech_trace("speech_initialize_failed");
                    tracing::warn!("Local speech startup: {error}");
                } else {
                    speech_trace("speech_initialize_complete");
                }
            });
            let state = app.state::<AppState>();
            if let Ok(mut handle) = state.agent.app.lock() {
                *handle = Some(app.handle().clone());
            }
            state.audio_capture.set_app_handle(app.handle().clone());
            state.scheduler.set_app_handle(app.handle().clone())?;
            let planner_roots = harness_schedule_planner::PlannerRoots::from_resource_dir(
                &app.path().resource_dir()?,
            )
            .map_err(|error| std::io::Error::other(error.to_string()))?;
            let harness_service = harness_schedule_service::HarnessScheduleService::new(
                state.agent.db.clone(),
                Arc::new(harness_schedule_planner::HarnessPlannerHost::new(
                    planner_roots,
                )),
            );
            let harness_delivery = scheduler::harness::HarnessScheduleManager::new(
                state.agent.db.clone(),
                harness_service.clone(),
                state.dsh.as_ref().clone(),
                app.handle().clone(),
            );
            app.manage(harness_service);
            app.manage(harness_delivery.clone());
            tauri::async_runtime::spawn(async move {
                if let Err(error) = harness_delivery.start() {
                    tracing::error!("Harness schedule clock did not start: {error}");
                }
            });
            live_activities::start_clock(state.agent.db.clone(), app.handle().clone());
            setup_trace("runtime_background_tasks_started");

            #[cfg(target_os = "windows")]
            {
                if let Some(main_window) = app.get_webview_window("main") {
                    let _ = window_vibrancy::apply_mica(&main_window, None);
                    let _ = main_window.show();
                    let _ = main_window.unminimize();
                    let _ = main_window.set_focus();
                }
                if let Some(notch_window) = app.get_webview_window("notch") {
                    let _ = notch_window.hide();
                    let _ = notch_window.set_ignore_cursor_events(true);
                    if let Ok(Some(monitor)) = notch_window.primary_monitor() {
                        let monitor_size = monitor.size();
                        let monitor_position = monitor.position();
                        let width = notch_window
                            .inner_size()
                            .map(|size| size.width as i32)
                            .unwrap_or(480);
                        let x =
                            monitor_position.x + ((monitor_size.width as i32 - width) / 2).max(0);
                        let _ =
                            notch_window.set_position(PhysicalPosition::new(x, monitor_position.y));
                        let _ = notch_window.set_always_on_top(true);
                    }
                }
            }
            setup_trace("main_window_shown");
            app.state::<notch::NotchController>()
                .start(app.handle().clone())?;

            // Windows System Tray Icon setup
            if let Ok(quit_i) = MenuItem::with_id(app, "quit", "Quit FRIDAY", true, None::<&str>) {
                if let Ok(show_i) =
                    MenuItem::with_id(app, "show", "Open FRIDAY", true, None::<&str>)
                {
                    if let Ok(menu) = Menu::with_items(app, &[&show_i, &quit_i]) {
                        let mut tray_builder = TrayIconBuilder::new()
                            .tooltip("FRIDAY — Desktop Operator")
                            .menu(&menu)
                            .show_menu_on_left_click(false)
                            .on_menu_event(|app, event| match event.id.as_ref() {
                                "quit" => {
                                    let state = app.state::<AppState>();
                                    state.audio_capture.shutdown();
                                    app.exit(0);
                                }
                                "show" => {
                                    if let Some(win) = app.get_webview_window("main") {
                                        let _ = win.show();
                                        let _ = win.unminimize();
                                        let _ = win.set_focus();
                                    }
                                }
                                _ => {}
                            })
                            .on_tray_icon_event(|tray, event| {
                                if let TrayIconEvent::Click {
                                    button: MouseButton::Left,
                                    button_state: MouseButtonState::Up,
                                    ..
                                } = event
                                {
                                    let app = tray.app_handle();
                                    if let Some(win) = app.get_webview_window("main") {
                                        let _ = win.show();
                                        let _ = win.unminimize();
                                        let _ = win.set_focus();
                                    }
                                }
                            });

                        if let Some(icon) = app.default_window_icon() {
                            tray_builder = tray_builder.icon(icon.clone());
                        }

                        let _ = tray_builder.build(app);
                    }
                }
            }

            if let Some(main_win) = app.get_webview_window("main") {
                if let Some(icon) = app.default_window_icon() {
                    let _ = main_win.set_icon(icon.clone());
                }
                let app_handle = app.handle().clone();
                main_win.on_window_event(move |event| {
                    if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                        // Keep the webview available while native exit joins
                        // run, including when cleanup needs a user retry.
                        api.prevent_close();
                        let state = app_handle.state::<AppState>();
                        state.audio_capture.shutdown();
                        app_handle.exit(0);
                    }
                });
            }

            let alt_shift_l = Shortcut::new(Some(Modifiers::ALT), Code::ShiftLeft);
            let alt_shift_r = Shortcut::new(Some(Modifiers::ALT), Code::ShiftRight);
            let _ = app.global_shortcut().register(alt_shift_l);
            let _ = app.global_shortcut().register(alt_shift_r);

            if let Ok(alt_space) = "alt+space".parse::<Shortcut>() {
                let _ = app.global_shortcut().register(alt_space);
            }
            if let Ok(alt_shift_space) = "alt+shift+space".parse::<Shortcut>() {
                let _ = app.global_shortcut().register(alt_shift_space);
            }
            if let Ok(alt_shift_d) = "alt+shift+d".parse::<Shortcut>() {
                let _ = app.global_shortcut().register(alt_shift_d);
            }

            tracing::info!("FRIDAY core runtime ready.");
            setup_trace("setup_complete");
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building friday application");
    boot_trace::mark("tauri_build_complete");
    app.run(|app, event| match event {
        tauri::RunEvent::ExitRequested { api, code, .. } => {
            use std::sync::atomic::Ordering;
            let barrier = app.state::<NativeExitBarrier>();
            if barrier.ready.load(Ordering::Acquire) {
                return;
            }
            api.prevent_exit();
            if barrier.pending.swap(true, Ordering::AcqRel) {
                return;
            }
            let office = app
                .state::<dsh_office_setup::OfficeSetupManager>()
                .inner()
                .clone();
            if let Err(error) = office.request_exit() {
                barrier.pending.store(false, Ordering::Release);
                tracing::error!("Cannot establish the Office exit barrier: {error}");
                return;
            }
            let deliveries = app
                .state::<scheduler::harness::HarnessScheduleManager>()
                .inner()
                .clone();
            let schedules = app
                .state::<harness_schedule_service::HarnessScheduleService>()
                .inner()
                .clone();
            let dsh = app.state::<AppState>().dsh.clone();
            let mut errors = Vec::new();
            if let Err(error) = deliveries.begin_stop() {
                errors.push(error);
            }
            if let Err(error) = schedules.begin_stop() {
                errors.push(error);
            }
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                let (delivery, authoring, runtime, office) = tokio::join!(
                    deliveries.shutdown_and_join(),
                    schedules.shutdown_and_join(),
                    dsh.stop(),
                    office.cancel_all(),
                );
                for result in [delivery, authoring, runtime, office.map(|_| ())] {
                    if let Err(error) = result {
                        errors.push(error);
                    }
                }
                let barrier = app.state::<NativeExitBarrier>();
                if errors.is_empty() {
                    barrier.ready.store(true, Ordering::Release);
                    app.exit(code.unwrap_or(0));
                } else {
                    barrier.pending.store(false, Ordering::Release);
                    tracing::error!(
                        "Native work did not settle before exit: {}",
                        errors.join("; ")
                    );
                }
            });
        }
        tauri::RunEvent::Exit => {
            app.state::<dsh_office_setup::OfficeSetupManager>()
                .cancel_on_exit();
            app.state::<notch::NotchController>().stop();
            workspace_terminal::stop_on_exit();
            app.state::<AppState>().audio_capture.shutdown();
            app.state::<voice::service::PiperService>().stop_on_exit();
        }
        _ => {}
    });
}
