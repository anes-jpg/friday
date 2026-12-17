use crate::{live_activities, AppState};
use serde_json::{json, Value};
use tauri::State;

#[tauri::command]
pub fn get_live_timers(
    state: State<'_, AppState>,
) -> Result<Vec<live_activities::LiveTimer>, String> {
    let db = state.agent.db.lock().map_err(|e| e.to_string())?;
    live_activities::timers(&db)
}

#[tauri::command]
pub async fn get_now_playing() -> Result<Option<live_activities::NowPlaying>, String> {
    live_activities::now_playing().await
}

// Reuse tool schema validation and execution, with a fixed Green tool per command.
#[tauri::command]
pub async fn start_live_timer(
    state: State<'_, AppState>,
    seconds: u64,
    label: String,
) -> Result<Value, String> {
    Ok(state
        .agent
        .tools
        .invoke("timer.start", json!({"seconds":seconds,"label":label}))
        .await?
        .output)
}

#[tauri::command]
pub async fn control_live_timer(
    state: State<'_, AppState>,
    id: String,
    action: String,
) -> Result<(), String> {
    state
        .agent
        .tools
        .invoke("timer.control", json!({"id":id,"action":action}))
        .await?;
    Ok(())
}

#[tauri::command]
pub async fn control_now_playing(
    state: State<'_, AppState>,
    session_id: String,
    action: String,
) -> Result<(), String> {
    state
        .agent
        .tools
        .invoke(
            "media.control",
            json!({"sessionId":session_id,"action":action}),
        )
        .await?;
    Ok(())
}
