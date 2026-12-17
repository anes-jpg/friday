//! Session-owned desktop controls for the native Harness action adapter.
//! Listing and receipt-specific undo survive runtime restarts. New authority
//! requires the current saved provider/root and exact runtime generation.

use crate::dsh_host_actions::{DshControlOperation, DshControlPage, DshControlRecord, DshGoalOperation, DshGoalRequest, DshGoalSnapshot, DshHostAction, DshTeamSnapshot};
use crate::AppState;
use tauri::State;

/// Historical provenance does not require or start an active Harness runtime.
#[tauri::command]
pub async fn dsh_context_receipts(
    scope: crate::work_context::WorkContextScope,
    session_id: Option<String>,
    limit: usize,
    state: State<'_, AppState>,
) -> Result<Vec<crate::dsh_host_actions::work_context::DshContextReceipt>, String> {
    let database = state.agent.db.clone();
    tokio::task::spawn_blocking(move || {
        let db = database.lock().map_err(|error| error.to_string())?;
        crate::dsh_host_actions::work_context::read_receipts(&db, &scope, session_id.as_deref(), limit)
    }).await.map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn dsh_goal_recovery_preview(runtime_id:String,session_id:String,project_id:Option<String>,run_id:String,inspection_request_id:String,state:State<'_,AppState>)->Result<crate::dsh_host_actions::DshGoalRecoveryPreview,String>{
    require_runtime(&state,&runtime_id,&session_id,project_id.as_deref()).await?;
    state.dsh.host_actions()?.goal_recovery_preview(&runtime_id,&session_id,project_id.as_deref(),&run_id,&inspection_request_id)
}
#[tauri::command]
pub async fn dsh_goal_member_control_submit(runtime_id:String,session_id:String,project_id:Option<String>,request_id:String,goal_scope:crate::dsh_host_actions::DshGoalMemberScope,operation:DshControlOperation,state:State<'_,AppState>)->Result<DshControlRecord,String>{
    require_runtime(&state,&runtime_id,&session_id,project_id.as_deref()).await?;
    state.dsh.host_actions()?.goal_member_control_submit(&runtime_id,&session_id,project_id.as_deref(),&request_id,operation,goal_scope)
}

#[tauri::command]
pub fn dsh_host_actions_list(
    session_id: String,
    project_id: Option<String>,
    state: State<'_, AppState>,
) -> Result<Vec<DshHostAction>, String> {
    state
        .dsh
        .host_actions()?
        .list(&session_id, project_id.as_deref())
}

async fn require_runtime(
    state: &AppState,
    runtime_id: &str,
    session_id: &str,
    project_id: Option<&str>,
) -> Result<(), String> {
    let (_, _, actual_runtime_id) =
        crate::dsh_sdk::resolve_work_session(state, session_id, project_id).await?;
    if actual_runtime_id != runtime_id {
        return Err(
            "The owning Harness runtime changed; refresh this action before continuing".into(),
        );
    }
    Ok(())
}

/// Captured occupied input uses its existing goal lane; it does not reserve a
/// second ordinary prompt turn. HostActions rechecks generation/owner after await.
#[tauri::command]
pub async fn dsh_goal_input_submit(input:crate::dsh_host_actions::DshGoalInputSubmit,state:State<'_,AppState>)->Result<crate::dsh_host_actions::DshGoalInputTicket,String>{
    require_runtime(&state,&input.runtime_id,&input.session_id,input.project_id.as_deref()).await?;
    state.dsh.host_actions()?.goal_input_submit(input,false)
}
#[tauri::command]
pub async fn dsh_goal_voice_input_submit(input:crate::dsh_host_actions::DshGoalInputSubmit,state:State<'_,AppState>)->Result<crate::dsh_host_actions::DshGoalInputTicket,String>{
    require_runtime(&state,&input.runtime_id,&input.session_id,input.project_id.as_deref()).await?;
    state.dsh.host_actions()?.goal_input_submit(input,true)
}
#[tauri::command]
pub fn dsh_goal_input_get(input:crate::dsh_host_actions::DshGoalInputGet,state:State<'_,AppState>)->Result<crate::dsh_host_actions::DshGoalInputTicket,String>{
    state.dsh.host_actions()?.goal_input_get(input)
}
#[tauri::command]
pub fn dsh_goal_input_list(input:crate::dsh_host_actions::DshGoalInputList,state:State<'_,AppState>)->Result<crate::dsh_host_actions::DshGoalInputPage,String>{
    state.dsh.host_actions()?.goal_input_list(input)
}

/// An exact occupied-input Stop never starts/rebinds a runtime or falls back to
/// a goalId/revision-only command. Native compares the original ticket and run.
#[tauri::command]
pub fn dsh_goal_input_stop(input:crate::dsh_host_actions::DshGoalInputStop,state:State<'_,AppState>)->Result<crate::dsh_host_actions::DshGoalInputStopReceipt,String>{
    state.dsh.host_actions()?.goal_input_stop(input)
}

/// The caller's stable UUID names one unreplayed native request. Acquire goal
/// ownership before the trusted plugin can call the synchronous upstream service.
#[tauri::command]
pub async fn dsh_goal_submit(
    runtime_id: String, session_id: String, project_id: Option<String>,
    request_id: String, operation: DshGoalOperation, state: State<'_, AppState>,
) -> Result<DshGoalRequest, String> {
    require_runtime(&state, &runtime_id, &session_id, project_id.as_deref()).await?;
    state.dsh.host_actions()?.goal_submit(&runtime_id, &session_id, project_id.as_deref(), &request_id, operation)
}

#[tauri::command]
pub fn dsh_goal_snapshot(
    session_id: String, project_id: Option<String>, state: State<'_, AppState>,
) -> Result<DshGoalSnapshot, String> {
    state.dsh.host_actions()?.goal_snapshot(&session_id, project_id.as_deref())
}

#[tauri::command]
pub fn dsh_goal_request(
    session_id: String, project_id: Option<String>, request_id: String,
    state: State<'_, AppState>,
) -> Result<DshGoalRequest, String> {
    state.dsh.host_actions()?.goal_request(&session_id, project_id.as_deref(), &request_id)
}

#[tauri::command]
pub async fn dsh_host_action_confirm(
    runtime_id: String,
    session_id: String,
    project_id: Option<String>,
    action_id: String,
    plan_id: String,
    explicit_red: bool,
    state: State<'_, AppState>,
) -> Result<DshHostAction, String> {
    require_runtime(&state, &runtime_id, &session_id, project_id.as_deref()).await?;
    state
        .dsh
        .host_actions()?
        .confirm(
            &runtime_id,
            &session_id,
            project_id.as_deref(),
            &action_id,
            &plan_id,
            explicit_red,
        )
        .await
}

#[tauri::command]
pub async fn dsh_host_action_cancel(
    runtime_id: String,
    session_id: String,
    project_id: Option<String>,
    action_id: String,
    state: State<'_, AppState>,
) -> Result<DshHostAction, String> {
    require_runtime(&state, &runtime_id, &session_id, project_id.as_deref()).await?;
    state
        .dsh
        .host_actions()?
        .cancel(&runtime_id, &session_id, project_id.as_deref(), &action_id)
}

#[tauri::command]
pub fn dsh_host_action_undo(
    session_id: String,
    project_id: Option<String>,
    action_id: String,
    receipt_id: String,
    state: State<'_, AppState>,
) -> Result<String, String> {
    state
        .dsh
        .host_actions()?
        .undo(&session_id, project_id.as_deref(), &action_id, &receipt_id)
}

/// A caller-minted UUID makes an uncertain submission safely inspectable. The
/// native journal is written before the plugin can receive or claim the work.
#[tauri::command]
pub async fn dsh_control_submit(
    runtime_id: String,
    session_id: String,
    project_id: Option<String>,
    request_id: String,
    operation: DshControlOperation,
    state: State<'_, AppState>,
) -> Result<DshControlRecord, String> {
    require_runtime(&state, &runtime_id, &session_id, project_id.as_deref()).await?;
    state.dsh.host_actions()?.control_submit(&runtime_id, &session_id, project_id.as_deref(), &request_id, operation)
}

#[tauri::command]
pub fn dsh_control_get(
    session_id: String, project_id: Option<String>, request_id: String,
    state: State<'_, AppState>,
) -> Result<DshControlRecord, String> {
    state.dsh.host_actions()?.control_get(&session_id, project_id.as_deref(), &request_id)
}

#[tauri::command]
pub fn dsh_control_cancel(
    session_id: String, project_id: Option<String>, request_id: String,
    state: State<'_, AppState>,
) -> Result<DshControlRecord, String> {
    state.dsh.host_actions()?.control_cancel(&session_id, project_id.as_deref(), &request_id)
}

#[tauri::command]
pub fn dsh_control_list(
    session_id: String, project_id: Option<String>, offset: usize, limit: usize,
    state: State<'_, AppState>,
) -> Result<DshControlPage, String> {
    state.dsh.host_actions()?.control_list(&session_id, project_id.as_deref(), offset, limit)
}

#[tauri::command]
pub fn dsh_member_controls_list(
    session_id: String, project_id: Option<String>, offset: usize, limit: usize,
    state: State<'_, AppState>,
) -> Result<DshControlPage, String> {
    state.dsh.host_actions()?.member_control_list(&session_id, project_id.as_deref(), offset, limit)
}

#[tauri::command]
pub fn dsh_members_list(
    session_id: String, project_id: Option<String>, state: State<'_, AppState>,
) -> Result<Vec<crate::dsh_host_actions::members::DshMemberView>, String> {
    state.dsh.host_actions()?.member_list(&session_id, project_id.as_deref())
}

#[tauri::command]
pub fn dsh_team_snapshot(
    session_id: String, project_id: Option<String>, offset: usize, limit: usize,
    state: State<'_, AppState>,
) -> Result<DshTeamSnapshot, String> {
    state.dsh.host_actions()?.team_snapshot(&session_id, project_id.as_deref(), offset, limit)
}

#[tauri::command]
pub fn dsh_jobs_list(
    session_id: String, project_id: Option<String>, offset: usize, limit: usize,
    state: State<'_, AppState>,
) -> Result<crate::dsh_host_actions::jobs::DshJobPage, String> {
    state.dsh.host_actions()?.jobs_list(&session_id, project_id.as_deref(), offset, limit)
}

#[tauri::command]
pub fn dsh_job_read(
    session_id: String, project_id: Option<String>, job_id: String, after: u64, limit: usize,
    state: State<'_, AppState>,
) -> Result<crate::dsh_host_actions::jobs::DshJobOutput, String> {
    state.dsh.host_actions()?.job_read(&session_id, project_id.as_deref(), &job_id, after, limit)
}

#[tauri::command]
pub fn dsh_job_stop(
    session_id: String, project_id: Option<String>, job_id: String,
    state: State<'_, AppState>,
) -> Result<crate::dsh_host_actions::jobs::DshJob, String> {
    state.dsh.host_actions()?.job_stop(&session_id, project_id.as_deref(), &job_id)
}
