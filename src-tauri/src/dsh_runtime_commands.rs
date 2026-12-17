//! FRIDAY workspace controls for the pinned Harness runtime.

use crate::dsh_runtime::{DshRuntimeManager, DshRuntimeStatus};
use tauri::{AppHandle, State};

#[tauri::command]
pub fn dsh_runtime_status(
    app: AppHandle,
    runtime: State<'_, DshRuntimeManager>,
) -> Result<DshRuntimeStatus, String> {
    runtime.status(&app)
}

#[tauri::command]
pub async fn dsh_runtime_install(
    repair: bool,
    app: AppHandle,
    runtime: State<'_, DshRuntimeManager>,
    state: State<'_, crate::AppState>,
) -> Result<DshRuntimeStatus, String> {
    if state.dsh.status().await.running {
        return Err("Stop the Harness runtime before installing or repairing its files.".into());
    }
    runtime.install(&app, repair).await
}
