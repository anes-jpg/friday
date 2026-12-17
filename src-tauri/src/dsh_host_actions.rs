//! FRIDAY-owned execution seam for Harness tools. The SDK supplies only a tool
//! call identity and arguments; authority comes from native runtime/session
//! bindings. Every execution enters AgentCore's existing run, review and undo
//! path. A durable claim is never executed twice, including after a restart.

use crate::agent::runs::{RequestContext, RunContext};
use crate::agent::{AgentCore, PendingPlan, TurnResult};
use crate::dsh_office::{OfficeAuthority, OfficeBinding, OfficeOwner};
use crate::dsh_provider::DshProviderIdentity;
use crate::memory::db::Database;
use crate::memory::dsh_sessions::{DshSessionRecord, DshSessionStatus};
use crate::memory::runs::now_ms;
use crate::settings::ProviderProfile;
use crate::tools::{RiskTier, ToolDefinition, ToolExecutionResult};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::Notify;

#[path = "dsh_control.rs"]
mod control;
pub(crate) mod foreground;
pub(crate) mod invocation;
#[path = "dsh_jobs.rs"]
pub(crate) mod jobs;
#[path = "dsh_members.rs"]
pub(crate) mod members;
#[path = "dsh_goals.rs"]
pub(crate) mod goals;
#[path = "dsh_work_context.rs"]
pub(crate) mod work_context;
pub use goals::{DshGoalOperation, DshGoalRequest, DshGoalSnapshot, DshGoalRecoveryPreview, DshGoalMemberScope,
    DshGoalInputSubmit, DshGoalInputGet, DshGoalInputList, DshGoalInputTicket, DshGoalInputPage,DshGoalInputStop,DshGoalInputStopReceipt};
pub use control::{
    DshControlCompletion, DshControlOperation, DshControlPage, DshControlRecord, DshTeamSnapshot,
};

const POLL_INTERVAL: Duration = Duration::from_millis(100);
const FOREGROUND_STOP_GRACE: Duration = Duration::from_secs(5);
const MAX_ACTION_AGE_MS: i64 = 30 * 60 * 1000;
const HISTORY_LIMIT: i64 = 200;
const MAX_ARGS_BYTES: usize = 64 * 1024;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DshHostAction {
    pub id: String,
    pub runtime_id: String,
    pub session_id: String,
    pub sdk_session_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub member_binding_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub root_sdk_session_id: Option<String>,
    pub call_id: String,
    pub request_id: String,
    pub thread_id: String,
    pub project_id: Option<String>,
    pub root: String,
    pub provider_profile_id: String,
    pub provider_fingerprint: String,
    pub tool: String,
    /// Exact arguments seen by native review and execution. Personal relative
    /// filesystem paths are made absolute before a claim or preview exists.
    pub args: Value,
    pub status: String,
    pub run_id: Option<String>,
    pub plan: Option<PendingPlan>,
    pub result: Option<ToolExecutionResult>,
    pub error: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

impl DshHostAction {
    fn terminal(&self) -> bool {
        matches!(
            self.status.as_str(),
            "completed" | "failed" | "refused" | "cancelled" | "interrupted"
        )
    }
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StoredAction {
    action: DshHostAction,
    runtime_generation: String,
    requested_args: Value,
    /// Preserve the saved spelling too: AgentCore checks this exact string,
    /// while canonical_root below establishes physical folder ownership.
    expected_project_root: Option<String>,
}

#[derive(Clone)]
struct ActiveRuntime {
    id: String,
    generation: String,
    identity: DshProviderIdentity,
    fingerprint: String,
    personal_cwd: PathBuf,
}

#[derive(Default)]
struct HostState {
    active: Option<ActiveRuntime>,
    // Synchronous revocation survives a failed journal write until exact joins.
    goal_revoked: std::collections::HashSet<(String, String, String)>,
    goal_input_sealed: HashMap<(String, String, String), String>,
    goal_input_runtime_sealed: std::collections::HashSet<(String, Option<String>)>,
    goal_input_stop_attempts: HashMap<String,goals::input::InputStopAttempt>,
    // Persistence failures must wake a waiting callback even when its terminal
    // database update failed. The durable claim still blocks replay on restart.
    failures: HashMap<String, String>,
}

#[derive(Clone)]
struct Authority {
    runtime: ActiveRuntime,
    session: DshSessionRecord,
    canonical_root: PathBuf,
    saved_project_root: Option<String>,
    member: Option<members::DshMemberBinding>,
}

impl Authority {
    fn actor_sdk_id(&self) -> &str {
        self.member
            .as_ref()
            .map_or(self.session.sdk_session_id.as_str(), |member| {
                member.member_sdk_session_id.as_str()
            })
    }
    fn member_id(&self) -> Option<&str> {
        self.member.as_ref().map(|member| member.id.as_str())
    }
    fn member_root_sdk_id(&self) -> Option<&str> {
        self.member
            .as_ref()
            .map(|member| member.sdk_session_id.as_str())
    }
    fn thread_id(&self) -> String {
        self.member.as_ref().map_or_else(
            || format!("harness-{}", self.session.id),
            |member| member.thread_id.clone(),
        )
    }
}

#[derive(Clone)]
pub struct DshHostActions {
    agent: Arc<AgentCore>,
    state: Arc<Mutex<HostState>>,
    changed: Arc<Notify>,
    foreground: Arc<foreground::Registry>,
}

/// Native-only proof for one exact Office action. This does not grant approval:
/// queued actions may prepare private output, while publication must still enter
/// AgentCore's existing Red confirmation and running-action path.
struct HostOfficeAuthority {
    host: DshHostActions,
    context: Arc<RunContext>,
    claim: StoredAction,
    native_action_id: String,
    owner: OfficeOwner,
}

impl OfficeAuthority for HostOfficeAuthority {
    fn check(&self, owner: &OfficeOwner) -> Result<(), String> {
        self.context.check()?;
        if owner != &self.owner {
            return Err("Office ownership changed after native capture".into());
        }
        let (_, current, _) = self.host.office_snapshot(
            &self.context,
            &self.native_action_id,
            &self.claim.action.tool,
            &self.claim.action.args,
            Some(&self.claim),
        )?;
        if current != self.owner {
            return Err("Office native authority changed after capture".into());
        }
        self.context.check()
    }
}

impl DshHostActions {
    pub fn new(agent: Arc<AgentCore>) -> Result<Self, String> {
        let interrupted = {
            let db = agent.db.lock().map_err(|error| error.to_string())?;
            init_schema(&db)?;
            control::init_schema(&db)?;
            jobs::init_schema(&db)?;
            members::init_schema(&db)?;
            goals::init_schema(&db)?;
            let mut statement = db.conn.prepare(
                "SELECT record FROM dsh_host_actions WHERE status NOT IN ('completed','failed','refused','cancelled','interrupted')",
            ).map_err(|error| error.to_string())?;
            let records = statement
                .query_map([], |row| row.get::<_, String>(0))
                .map_err(|error| error.to_string())?
                .collect::<rusqlite::Result<Vec<_>>>()
                .map_err(|error| error.to_string())?;
            drop(statement);
            let mut requests = Vec::new();
            for raw in records {
                let mut stored = decode(&raw)?;
                stored.action.status = "interrupted".into();
                stored.action.error = Some(
                    "The native Harness action connection restarted. Inspect its saved run and receipts; this call will not execute again.".into(),
                );
                stored.action.updated_at = now_ms();
                write_action(&db, &stored)?;
                requests.push(stored.action.request_id);
            }
            requests
        };
        for request in interrupted {
            agent.cancel_request(&request)?;
        }
        Ok(Self {
            agent,
            state: Arc::new(Mutex::new(HostState::default())),
            changed: Arc::new(Notify::new()),
            foreground: Arc::new(foreground::Registry::default()),
        })
    }

    /// Called only by the native SDK lifecycle after initialization succeeds.
    pub fn activate(
        &self,
        runtime_id: &str,
        identity: DshProviderIdentity,
        personal_cwd: PathBuf,
    ) -> Result<(), String> {
        self.activate_owned(
            runtime_id,
            identity,
            personal_cwd,
            &uuid::Uuid::now_v7().to_string(),
        )
    }

    /// SDK lifecycle supplies the same native generation retained by its
    /// durable turn leases and used later for exact joined cleanup.
    pub(crate) fn activate_owned(
        &self,
        runtime_id: &str,
        identity: DshProviderIdentity,
        personal_cwd: PathBuf,
        generation: &str,
    ) -> Result<(), String> {
        valid_id(runtime_id, "runtime")?;
        valid_id(generation, "runtime generation")?;
        let fingerprint = identity.fingerprint()?;
        let personal_cwd = canonical_directory(&personal_cwd, "Personal Harness folder")?;
        let mut state = self.state.lock().map_err(|error| error.to_string())?;
        if state.active.is_some() {
            return Err(
                "Stop the current native action connection before activating another".into(),
            );
        }
        let db = self.agent.db.lock().map_err(|error| error.to_string())?;
        validate_saved_provider(&db, &identity)?;
        self.foreground
            .activate(&self.agent.db, runtime_id, generation)?;
        state.active = Some(ActiveRuntime {
            id: runtime_id.into(),
            generation: generation.into(),
            identity,
            fingerprint,
            personal_cwd,
        });
        self.changed.notify_waiters();
        Ok(())
    }

    /// Deactivation first removes runtime authority, then tombstones every
    /// outstanding request, including calls not registered with AgentCore yet.
    pub fn deactivate(&self, runtime_id: &str) -> Result<(), String> {
        let generation = {
            let mut state = self.state.lock().map_err(|error| error.to_string())?;
            match state.active.as_ref() {
                Some(active) if active.id == runtime_id => {
                    let generation=active.generation.clone();
                    goals::input::seal_runtime_memory(&mut state,runtime_id,Some(&generation));
                    self.foreground.seal(runtime_id, Some(&generation))?;
                    state.active.take().map(|active| active.generation)
                }
                Some(_) => return Err("Cannot stop a different native Harness runtime".into()),
                None => {
                    goals::input::seal_runtime_memory(&mut state,runtime_id,None);
                    self.foreground.seal(runtime_id, None)?;
                    None
                }
            }
        };
        let ids = {
            let db = self.agent.db.lock().map_err(|error| error.to_string())?;
            let mut statement = db.conn.prepare(
                "SELECT record FROM dsh_host_actions WHERE runtime_id=?1 AND status NOT IN ('completed','failed','refused','cancelled','interrupted')",
            ).map_err(|error| error.to_string())?;
            let records = statement
                .query_map(params![runtime_id], |row| row.get::<_, String>(0))
                .map_err(|error| error.to_string())?
                .collect::<rusqlite::Result<Vec<_>>>()
                .map_err(|error| error.to_string())?;
            records
                .iter()
                .map(|raw| decode(raw))
                .collect::<Result<Vec<_>, _>>()?
                .into_iter()
                .filter(|stored| {
                    generation
                        .as_ref()
                        .is_none_or(|value| *value == stored.runtime_generation)
                })
                .map(|stored| stored.action.id)
                .collect::<Vec<_>>()
        };
        let mut errors = Vec::new();
        if let Err(error) = self.goal_deactivate(runtime_id, generation.as_deref()) {
            errors.push(error);
        }
        if let Err(error) = self.member_deactivate(runtime_id, generation.as_deref()) {
            errors.push(error);
        }
        if let Err(error) = self.control_deactivate(runtime_id, generation.as_deref()) {
            errors.push(error);
        }
        if let Err(error) = self.job_deactivate(runtime_id, generation.as_deref()) {
            errors.push(error);
        }
        for id in ids {
            if let Err(error) = self.stop_action(
                &id,
                "interrupted",
                "The owning Harness runtime stopped. Inspect the saved run before planning new work.",
            ) {
                errors.push(error);
            }
        }
        self.changed.notify_waiters();
        if errors.is_empty() {
            Ok(())
        } else {
            Err(errors.join("; "))
        }
    }

    pub(crate) fn runtime_generation_revoked(
        &self,
        runtime_id: &str,
        generation: &str,
    ) -> Result<bool, String> {
        let state = self
            .state
            .lock()
            .map_err(|_| "Native Harness authority cannot be inspected")?;
        Ok(state
            .active
            .as_ref()
            .is_none_or(|active| active.id != runtime_id || active.generation != generation))
    }

    pub(crate) fn foreground_cleanup_scope(
        &self,
        runtime_id: &str,
        generation: &str,
    ) -> Result<foreground::ForegroundCleanup, String> {
        let state = self.state.lock().map_err(|error| error.to_string())?;
        if state
            .active
            .as_ref()
            .is_some_and(|active| active.id != runtime_id || active.generation != generation)
        {
            return Err("Cannot capture cleanup for a different native runtime generation".into());
        }
        self.foreground
            .scope(&self.agent.db, runtime_id, generation)
    }

    pub(crate) async fn foreground_wait_cleanup_settled(
        &self,
        scope: &foreground::ForegroundCleanup,
        limit: Duration,
    ) -> Result<(), String> {
        self.foreground.verify_scope(&self.agent.db, scope)?;
        scope.wait_settled(limit).await
    }

    fn claim_foreground_work(
        &self,
        stored: &StoredAction,
        label: &'static str,
    ) -> Result<foreground::ForegroundWork, String> {
        let state = self.state.lock().map_err(|error| error.to_string())?;
        let active = state
            .active
            .as_ref()
            .filter(|active| {
                active.id == stored.action.runtime_id
                    && active.generation == stored.runtime_generation
            })
            .ok_or("The owning Harness generation stopped before foreground registration")?;
        let db = self.agent.db.lock().map_err(|error| error.to_string())?;
        let latest = action_by_id(&db, &stored.action.id)?
            .ok_or("Native action disappeared before foreground registration")?;
        let authority = resolve_authority(&db, active, &latest.action.sdk_session_id)?;
        verify_action_authority(&latest, &authority)?;
        verify_office_claim(stored, &latest)?;
        self.foreground.admit_locked(&self.agent.db, &db, &latest, label)
    }

    /// Native capabilities retain their real schemas and risk tiers. Opaque
    /// upstream executors remain disabled in the provider composition; calls to
    /// connected MCP tools use the existing explicitly reviewed mcp.call path.
    pub fn tools(
        &self,
        runtime_id: &str,
        sdk_session_id: &str,
    ) -> Result<Vec<ToolDefinition>, String> {
        self.tools_bound(runtime_id, sdk_session_id, (None, None))
    }

    pub(crate) fn tools_bound(
        &self,
        runtime_id: &str,
        sdk_session_id: &str,
        proof: (Option<&str>, Option<&str>),
    ) -> Result<Vec<ToolDefinition>, String> {
        let authority = self.authority(runtime_id, sdk_session_id)?;
        verify_actor_proof(&authority, proof)?;
        let mut tools: Vec<_> = self
            .agent
            .tools
            .list()
            .into_iter()
            .filter(|tool| available(tool, &authority).is_ok())
            .cloned()
            .collect();
        tools.sort_by(|left, right| left.name.cmp(&right.name));
        Ok(tools)
    }

    pub async fn execute(
        &self,
        runtime_id: &str,
        sdk_session_id: &str,
        call_id: &str,
        tool: &str,
        args: Value,
    ) -> Result<Value, String> {
        self.execute_bound(
            runtime_id,
            sdk_session_id,
            call_id,
            tool,
            args,
            (None, None),
        )
        .await
    }

    pub(crate) async fn execute_bound(
        &self,
        runtime_id: &str,
        sdk_session_id: &str,
        call_id: &str,
        tool: &str,
        args: Value,
        proof: (Option<&str>, Option<&str>),
    ) -> Result<Value, String> {
        // Generic callers have no durable process-tree join receipt. Keep shell
        // admission on the dedicated job path, including catalog aliases.
        if self
            .agent
            .tools
            .get(tool)
            .is_some_and(|definition| definition.name == "shell.run")
        {
            return Err("Shell execution requires the supervised friday_job_start path so runtime cleanup can prove the native process tree joined.".into());
        }
        let (stored, fresh) =
            self.claim_bound(runtime_id, sdk_session_id, call_id, tool, args, proof)?;
        if fresh {
            let obligation = self.claim_foreground_work(&stored, "drive")?;
            let manager = self.clone();
            let work = stored.clone();
            tokio::spawn(async move {
                let outcome = manager.drive(work.clone()).await;
                let failure = match &outcome {
                    Err(error) | Ok(foreground::ExecutionSettlement::Unconfirmed(error)) => {
                        Some(error)
                    }
                    Ok(foreground::ExecutionSettlement::Joined(())) => None,
                };
                if let Some(error) = failure {
                    if let Err(persistence) = manager.stop_action(&work.action.id, "failed", error)
                    {
                        if let Ok(mut state) = manager.state.lock() {
                            state
                                .failures
                                .insert(work.action.id.clone(), format!("{error}. {persistence}"));
                        }
                        manager.changed.notify_waiters();
                    }
                }
                if let Ok(foreground::ExecutionSettlement::Unconfirmed(reason)) = outcome {
                    obligation.mark_unconfirmed(reason);
                    return;
                }
                // Only a joined inner execution can settle this task. Native
                // process supervisors retain their independent obligations.
                if let Err(error) = obligation.finish() {
                    if let Ok(mut state) = manager.state.lock() {
                        state.failures.insert(work.action.id, error);
                    }
                    manager.changed.notify_waiters();
                }
            });
        }
        self.wait_for_result(&stored.action.id).await
    }

    pub fn list(
        &self,
        session_id: &str,
        project_id: Option<&str>,
    ) -> Result<Vec<DshHostAction>, String> {
        valid_id(session_id, "session")?;
        let ids = {
            let db = self.agent.db.lock().map_err(|error| error.to_string())?;
            require_session(&db, session_id, project_id)?;
            let mut statement = db.conn.prepare(
                "SELECT id FROM dsh_host_actions WHERE session_id=?1 ORDER BY created_at DESC,id DESC LIMIT ?2",
            ).map_err(|error| error.to_string())?;
            let ids = statement
                .query_map(params![session_id, HISTORY_LIMIT], |row| {
                    row.get::<_, String>(0)
                })
                .map_err(|error| error.to_string())?
                .collect::<rusqlite::Result<Vec<_>>>()
                .map_err(|error| error.to_string())?;
            ids
        };
        ids.iter()
            .map(|id| self.refresh(id).map(|stored| stored.action))
            .collect()
    }

    /// Preview is a separate read-only policy. Pending output still requires
    /// live execution authority; completed output is an immutable receipt
    /// snapshot, never a caller-selected private or published filesystem path.
    pub(crate) fn office_preview(
        &self,
        session_id: &str,
        project_id: Option<&str>,
        action_id: &str,
    ) -> Result<crate::dsh_office_preview::OfficePreview, String> {
        valid_id(session_id, "session")?;
        valid_id(action_id, "native action")?;
        let (stored, run_id, native_id) = {
            let db = self.agent.db.lock().map_err(|error| error.to_string())?;
            let stored = action_by_id(&db, action_id)?.ok_or("Native Harness action not found")?;
            if stored.action.id != action_id
                || !crate::dsh_office_actions::is_office(&stored.action.tool)
            {
                return Err("This action does not own an Office output preview.".into());
            }
            verify_undo_scope(&db, &stored, session_id, project_id)?;
            let run = db
                .request_run(&stored.action.request_id)
                .map_err(|error| error.to_string())?
                .ok_or("This Office action has no durable native run.")?;
            verify_run(&stored, &run)?;
            let mut statement = db.conn.prepare("SELECT id,status,reconcile_required,outcome FROM run_actions WHERE run_id=?1 AND tool_name=?2 AND args=?3 AND tier='Red' ORDER BY id LIMIT 2")
                .map_err(|error| error.to_string())?;
            let actions = statement
                .query_map(
                    params![run.id, stored.action.tool, stored.action.args.to_string()],
                    |row| {
                        Ok((
                            row.get::<_, String>(0)?,
                            row.get::<_, String>(1)?,
                            row.get::<_, bool>(2)?,
                            row.get::<_, Option<String>>(3)?,
                        ))
                    },
                )
                .map_err(|error| error.to_string())?
                .collect::<rusqlite::Result<Vec<_>>>()
                .map_err(|error| error.to_string())?;
            if actions.len() != 1 {
                return Err("Office preview requires one exact captured native action.".into());
            }
            let (native_id, native_status, reconcile_required, outcome) = &actions[0];
            if native_status == "completed" {
                // Publication settles the native action before the model/routine
                // continues and before the Harness callback can become terminal.
                // Prefer that immutable evidence even while its live slot has
                // already been consumed, or later unrelated run work has stopped.
                if *reconcile_required
                    || stored.action.status == "refused"
                    || !matches!(
                        run.status.as_str(),
                        "queued"
                            | "running"
                            | "awaiting_confirmation"
                            | "completed"
                            | "failed"
                            | "cancelled"
                            | "interrupted"
                    )
                {
                    return Err(
                        "The settled Office action cannot provide an output preview.".into(),
                    );
                }
                let outcome: Value = serde_json::from_str(
                    outcome
                        .as_deref()
                        .ok_or("The settled Office outcome is missing.")?,
                )
                .map_err(|_| "The settled Office outcome is unreadable.")?;
                if outcome["officeSettlement"] != "completed" {
                    return Err("The Office output has no completed native settlement.".into());
                }
                let result: ToolExecutionResult =
                    serde_json::from_value(outcome["toolResult"].clone())
                        .map_err(|_| "The settled Office result is unreadable.")?;
                verify_result(&stored, &result)?;
                if !result.allowed
                    || result.tier != RiskTier::Red
                    || result.output["isError"].as_bool() == Some(true)
                    || result.output["kind"] != "officePublication"
                    || result.output["actionId"].as_str() != Some(native_id.as_str())
                    || result.output["tool"].as_str() != Some(stored.action.tool.as_str())
                    || result.output["owner"]["runId"].as_str() != Some(run.id.as_str())
                    || result.output["destination"] != stored.action.args["destination"]
                    || result.output["published"].as_bool() != Some(true)
                    || result.output["verified"].as_bool() != Some(true)
                {
                    return Err(
                        "The settled Office result does not match its owned publication.".into(),
                    );
                }
                if let Some(saved) = stored.action.result.as_ref() {
                    verify_result(&stored, saved)?;
                    // Undo masking may change the projection's undoable field.
                    // A contradictory callback result must never select bytes.
                    if !saved.allowed
                        || saved.tier != RiskTier::Red
                        || saved.output["isError"].as_bool() == Some(true)
                        || saved.receipt_id != result.receipt_id
                        || saved.output != result.output
                    {
                        return Err(
                            "The saved Harness result conflicts with the Office settlement.".into(),
                        );
                    }
                }
                let receipt = result
                    .receipt_id
                    .as_deref()
                    .ok_or("The Office result has no exact receipt.")?;
                let row = db.conn.query_row(
                    "SELECT i.path,i.after_bytes,i.status FROM inverse_receipts i JOIN run_actions a ON a.id=i.action_id WHERE i.id=?1 AND i.run_id=?2 AND i.action_id=?3 AND i.operation='write' AND i.source IS NULL AND i.status IN ('valid','restored') AND a.run_id=?2 AND a.tool_name=?4 AND a.args=?5 AND a.tier='Red' AND a.status='completed' AND a.reconcile_required=0 AND length(i.after_bytes)<=16777216",
                    params![receipt, run.id, native_id, stored.action.tool, stored.action.args.to_string()],
                    |row| Ok((row.get::<_,String>(0)?,row.get::<_,Vec<u8>>(1)?,row.get::<_,String>(2)?)),
                ).optional().map_err(|error| error.to_string())?.ok_or("The exact settled Office receipt is unavailable.")?;
                if outcome["receiptId"].as_str() != Some(receipt)
                    || result.output["receiptId"].as_str() != Some(receipt)
                    || result.output["publishedPath"].as_str() != Some(row.0.as_str())
                    || result.output["output"]["bytes"].as_u64() != Some(row.1.len() as u64)
                {
                    return Err(
                        "The Office preview no longer matches its settled receipt evidence.".into(),
                    );
                }
                let media_type = result.output["output"]["mediaType"]
                    .as_str()
                    .ok_or("The saved Office media type is missing.")?;
                let sha256 = result.output["output"]["sha256"]
                    .as_str()
                    .ok_or("The saved Office fingerprint is missing.")?;
                return crate::dsh_office_preview::encode(
                    &row.1,
                    media_type,
                    sha256,
                    &row.0,
                    if row.2 == "restored" {
                        "undone"
                    } else {
                        "published"
                    },
                );
            }
            if *reconcile_required
                || stored.action.terminal()
                || !matches!(native_status.as_str(), "queued" | "running")
            {
                return Err(
                    "A pending Office output is unavailable for this stopped action.".into(),
                );
            }
            (stored, run.id, native_id.clone())
        };
        let context = self
            .agent
            .runs
            .lock()
            .map_err(|error| error.to_string())?
            .get(&run_id)
            .cloned();
        if let Some(context) = context {
            return crate::dsh_office_actions::read_preview(
                &context,
                &native_id,
                &stored.action.tool,
                &stored.action.args,
            );
        }
        Err("The pending Office output no longer has live native review authority.".into())
    }

    /// Reverse one saved native receipt without activating a runtime or
    /// authorizing another tool call. Archived/offline sessions retain this
    /// exact inverse; the current workspace must still own its captured root.
    pub fn undo(
        &self,
        session_id: &str,
        project_id: Option<&str>,
        action_id: &str,
        receipt_id: &str,
    ) -> Result<String, String> {
        valid_id(session_id, "session")?;
        valid_id(action_id, "native action")?;
        valid_id(receipt_id, "undo receipt")?;
        let db = self.agent.db.lock().map_err(|error| error.to_string())?;
        let stored = action_by_id(&db, action_id)?.ok_or("Native Harness action not found")?;
        if stored.action.id != action_id {
            return Err("The saved native action identity changed".into());
        }
        verify_undo_scope(&db, &stored, session_id, project_id)?;
        let result = stored
            .action
            .result
            .as_ref()
            .ok_or("This native action has no saved result to undo")?;
        verify_result(&stored, result)?;
        if stored.action.status != "completed"
            || !result.allowed
            || !result.undoable
            || result.output["isError"].as_bool() == Some(true)
            || result.receipt_id.as_deref() != Some(receipt_id)
        {
            return Err(
                "This exact completed action does not own the requested undo receipt".into(),
            );
        }
        let run = db
            .request_run(&stored.action.request_id)
            .map_err(|error| error.to_string())?
            .ok_or("The saved native action has no durable run")?;
        verify_run(&stored, &run)?;
        if stored.action.run_id.as_deref() != Some(run.id.as_str())
            || run.status != "completed"
            || !owns_valid_inverse(&db, &stored, receipt_id)?
        {
            return Err(
                "This exact action no longer has a valid, unused native undo receipt".into(),
            );
        }
        // Holding the native database lock keeps scope/ownership validation and
        // the existing single-use claim together. Never use its latest lookup.
        let message = db.undo_receipt(Some(receipt_id))?;
        drop(db);
        self.changed.notify_waiters();
        Ok(message)
    }

    pub async fn confirm(
        &self,
        runtime_id: &str,
        session_id: &str,
        project_id: Option<&str>,
        action_id: &str,
        plan_id: &str,
        explicit_red: bool,
    ) -> Result<DshHostAction, String> {
        let stored = self.refresh(action_id)?;
        self.check_ui_owner(&stored, runtime_id, session_id, project_id)?;
        self.check_live(&stored)?;
        let plan = stored
            .action
            .plan
            .as_ref()
            .ok_or("This action has no native review preview")?;
        if plan.id != plan_id || stored.action.status != "awaiting_review" {
            return Err(
                "The native action or its review preview changed; refresh before confirming".into(),
            );
        }
        if plan.tier == RiskTier::Red && !explicit_red {
            return Err("This Red action requires an explicit confirm".into());
        }
        if plan.expires_at.is_some_and(|expires| expires <= now_ms()) {
            self.stop_action(
                action_id,
                "refused",
                "The native review preview expired; this call was not approved",
            )?;
            return Err("The native review preview expired".into());
        }
        let obligation = self.claim_confirmation(runtime_id, &stored, plan_id)?;
        self.changed.notify_waiters();
        let manager = self.clone();
        let plan_id = plan_id.to_string();
        let (send, receive) = tokio::sync::oneshot::channel();
        tokio::spawn(async move {
            let result = manager
                .confirm_claimed(stored, &plan_id, explicit_red)
                .await;
            let result = match obligation.finish() {
                Ok(()) => result,
                Err(error) => Err(error),
            };
            let _ = send.send(result);
        });
        receive.await.map_err(|_| {
            "The retained native confirmation supervisor did not report a confirmed join"
                .to_string()
        })?
    }

    async fn confirm_claimed(
        &self,
        stored: StoredAction,
        plan_id: &str,
        explicit_red: bool,
    ) -> Result<DshHostAction, String> {
        let action_id = stored.action.id.as_str();
        // The original run owns the capability, preimage, approval token and
        // inverse receipt. Never invoke the registry directly from this seam.
        let confirmed = self
            .agent
            .confirm_plan_explicit(plan_id, explicit_red)
            .await;
        match confirmed {
            Ok((plan, results)) => {
                if plan.run_id.as_deref() != stored.action.run_id.as_deref() || results.len() != 1 {
                    return Err(self.fail_confirmation(
                        action_id,
                        "Native confirmation returned mismatched run evidence".into(),
                    ));
                }
                let result = results
                    .into_iter()
                    .next()
                    .ok_or("Native confirmation returned no result")?;
                self.complete(action_id, result, Some(plan))
                    .map_err(|error| self.fail_confirmation(action_id, error))?;
                self.refresh(action_id).map(|stored| stored.action)
            }
            Err(error) => Err(self.fail_confirmation(action_id, error)),
        }
    }

    fn claim_confirmation(
        &self,
        runtime_id: &str,
        stored: &StoredAction,
        plan_id: &str,
    ) -> Result<foreground::ForegroundWork, String> {
        let action_id = stored.action.id.as_str();
        let state = self.state.lock().map_err(|error| error.to_string())?;
        let active = state
            .active
            .as_ref()
            .filter(|runtime| runtime.id == runtime_id)
            .ok_or("The owning Harness runtime stopped before confirmation")?;
        let db = self.agent.db.lock().map_err(|error| error.to_string())?;
        let mut latest = action_by_id(&db, action_id)?.ok_or("Native action no longer exists")?;
        let authority = resolve_authority(&db, active, &latest.action.sdk_session_id)?;
        verify_action_authority(&latest, &authority)?;
        verify_office_claim(stored, &latest)?;
        if latest.action.status != "awaiting_review"
            || latest.action.plan.as_ref().map(|plan| plan.id.as_str()) != Some(plan_id)
        {
            return Err("The native review was already claimed or cancelled".into());
        }
        latest.action.status = "confirming".into();
        latest.action.updated_at = now_ms();
        let obligation = self
            .foreground
            .admit_locked(&self.agent.db, &db, &latest, "confirmation")?;
        if let Err(error) = write_action(&db, &latest) {
            // No task was scheduled, so the exact no-start obligation can end.
            obligation.finish()?;
            return Err(error);
        }
        Ok(obligation)
    }

    pub fn cancel(
        &self,
        runtime_id: &str,
        session_id: &str,
        project_id: Option<&str>,
        action_id: &str,
    ) -> Result<DshHostAction, String> {
        let stored = self.read(action_id)?;
        self.check_ui_owner(&stored, runtime_id, session_id, project_id)?;
        self.stop_action(
            action_id,
            "cancelled",
            "This native Harness action was cancelled",
        )?;
        self.read(action_id).map(|stored| stored.action)
    }

    pub fn cancel_call(
        &self,
        runtime_id: &str,
        sdk_session_id: &str,
        call_id: &str,
    ) -> Result<(), String> {
        self.cancel_call_bound(runtime_id, sdk_session_id, call_id, (None, None))
    }

    pub(crate) fn cancel_call_bound(
        &self,
        runtime_id: &str,
        sdk_session_id: &str,
        call_id: &str,
        proof: (Option<&str>, Option<&str>),
    ) -> Result<(), String> {
        valid_id(runtime_id, "runtime")?;
        valid_id(sdk_session_id, "SDK session")?;
        valid_id(call_id, "tool call")?;
        let id = {
            let state = self.state.lock().map_err(|error| error.to_string())?;
            let db = self.agent.db.lock().map_err(|error| error.to_string())?;
            let root_sdk = match proof {
                (None, None) => sdk_session_id,
                (Some(binding), Some(root)) if root != sdk_session_id => {
                    valid_id(binding, "member binding")?;
                    valid_id(root, "member root")?;
                    root
                }
                _ => return Err("Cancellation needs its exact member binding and root pair".into()),
            };
            let session = db
                .get_dsh_session_by_sdk_id(root_sdk)
                .map_err(|error| error.to_string())?
                .ok_or("Harness session no longer exists")?;
            if let Some(stored) = action_by_call(&db, &session.id, sdk_session_id, call_id)? {
                if stored.action.runtime_id != runtime_id {
                    return Err("This call belongs to a different Harness runtime".into());
                }
                if stored.action.member_binding_id.as_deref() != proof.0
                    || stored.action.root_sdk_session_id.as_deref() != proof.1
                {
                    return Err("Cancellation belongs to a different member activation".into());
                }
                if let Some(binding) = proof.0 {
                    members::verify_stored_actor_receipt(&db, binding, &stored)?;
                }
                stored.action.id
            } else {
                let runtime = state
                    .active
                    .as_ref()
                    .filter(|active| active.id == runtime_id)
                    .ok_or("The Harness runtime is no longer active")?;
                let authority = resolve_authority(&db, runtime, sdk_session_id)?;
                verify_actor_proof(&authority, proof)?;
                // A disconnect may arrive before execute was polled. Reserve
                // its unique claim now so a late request cannot start it.
                let stored = StoredAction {
                    action: DshHostAction {
                        id: uuid::Uuid::now_v7().to_string(),
                        runtime_id: runtime_id.into(),
                        session_id: session.id.clone(),
                        sdk_session_id: sdk_session_id.into(),
                        member_binding_id: authority.member_id().map(str::to_owned),
                        root_sdk_session_id: authority.member_root_sdk_id().map(str::to_owned),
                        call_id: call_id.into(),
                        request_id: uuid::Uuid::now_v7().to_string(),
                        thread_id: authority.thread_id(),
                        project_id: session.project_id,
                        root: authority.canonical_root.to_string_lossy().into_owned(),
                        provider_profile_id: runtime.identity.profile_id.clone(),
                        provider_fingerprint: runtime.fingerprint.clone(),
                        tool: String::new(),
                        args: json!({}),
                        status: "claimed".into(),
                        run_id: None,
                        plan: None,
                        result: None,
                        error: None,
                        created_at: now_ms(),
                        updated_at: now_ms(),
                    },
                    runtime_generation: runtime.generation.clone(),
                    requested_args: json!({}),
                    expected_project_root: authority.saved_project_root,
                };
                insert_action(&db, &stored)?;
                stored.action.id
            }
        };
        self.stop_action(
            &id,
            "cancelled",
            "The Harness tool call was cancelled before its result was delivered",
        )
    }

    /// Capture authority only for a registered native Office capability and its
    /// exact durable Harness claim, run, and Red native action. No model or IPC
    /// argument can supply an OfficeBinding or choose a different owner.
    pub(crate) fn office_authority(
        &self,
        context: Arc<RunContext>,
        native_action_id: &str,
        tool: &str,
        args: &Value,
    ) -> Result<(OfficeBinding, Arc<dyn OfficeAuthority>), String> {
        let (claim, owner, binding) =
            self.office_snapshot(&context, native_action_id, tool, args, None)?;
        let authority: Arc<dyn OfficeAuthority> = Arc::new(HostOfficeAuthority {
            host: self.clone(),
            context,
            claim,
            native_action_id: native_action_id.into(),
            owner,
        });
        Ok((binding, authority))
    }

    fn office_snapshot(
        &self,
        context: &Arc<RunContext>,
        native_action_id: &str,
        tool: &str,
        args: &Value,
        captured: Option<&StoredAction>,
    ) -> Result<(StoredAction, OfficeOwner, OfficeBinding), String> {
        context.check()?;
        if !Arc::ptr_eq(&context.db, &self.agent.db) {
            return Err("Office run belongs to a different native database".into());
        }
        if !matches!(
            tool,
            "office.convert" | "office.recalculate" | "office.render"
        ) {
            return Err("This capability cannot acquire native Office authority".into());
        }
        valid_id(native_action_id, "Office native action")?;
        if !args.is_object() || args.to_string().len() > MAX_ARGS_BYTES {
            return Err("Office needs its exact bounded native argument object".into());
        }
        let definition = self
            .agent
            .tools
            .get(tool)
            .filter(|definition| definition.name == tool && definition.tier == RiskTier::Red)
            .ok_or("The exact Red native Office capability is unavailable")?;
        crate::tools::validate_tool_args(&definition.schema, args)
            .map_err(|error| error.to_string())?;
        let request_id = context
            .run
            .request_id
            .as_deref()
            .ok_or("Office requires an owning native Harness request")?;
        valid_id(request_id, "Office request")?;

        // Keep the same lock order as claim/authority: state first, database
        // second. Do not call another locking host helper under these guards.
        let state = self.state.lock().map_err(|error| error.to_string())?;
        let runtime = state
            .active
            .as_ref()
            .ok_or("The native Harness runtime is no longer active")?;
        let db = self.agent.db.lock().map_err(|error| error.to_string())?;
        let stored = office_claim(&db, request_id)?;
        if state.failures.contains_key(&stored.action.id) {
            return Err("Office native action stopped after a persistence failure".into());
        }
        if let Some(captured) = captured {
            verify_office_claim(captured, &stored)?;
        }
        if !matches!(
            stored.action.status.as_str(),
            "claimed" | "running" | "awaiting_review" | "confirming"
        ) {
            return Err("Office native action is no longer pending or running".into());
        }
        self.check_age(&stored)?;
        let authority = resolve_authority(&db, runtime, &stored.action.sdk_session_id)?;
        verify_action_authority(&stored, &authority)?;
        if stored.runtime_generation != authority.runtime.generation
            || stored.action.runtime_id != authority.runtime.id
            || stored.action.session_id != authority.session.id
            || stored.action.project_id != authority.session.project_id
            || stored.action.provider_fingerprint != authority.runtime.fingerprint
            || stored.action.provider_profile_id != authority.runtime.identity.profile_id
            || stored.action.root != authority.canonical_root.to_string_lossy()
            || stored.expected_project_root != authority.saved_project_root
            || stored.action.thread_id != authority.thread_id()
            || stored.action.tool != tool
            || stored.action.args != *args
        {
            return Err(
                "Office action runtime, session, provider, folder or exact arguments changed"
                    .into(),
            );
        }
        verify_run(&stored, &context.run)?;
        // A native action can already exist before record_turn/refresh fills
        // StoredAction.run_id. The unique request is the durable owner then.
        let run = db
            .request_run(request_id)
            .map_err(|error| error.to_string())?
            .ok_or("Office request has no durable native run")?;
        verify_run(&stored, &run)?;
        if run.id != context.run.id
            || !matches!(
                run.status.as_str(),
                "queued" | "running" | "awaiting_confirmation"
            )
            || context
                .project_root
                .as_ref()
                .map(|root| root.to_string_lossy().into_owned())
                != authority.saved_project_root
        {
            return Err("Office run or its captured folder is no longer current".into());
        }
        verify_office_native_action(&db, &run.id, native_action_id, tool, args)?;
        context.check()?;
        let binding = OfficeBinding {
            root: authority.canonical_root.clone(),
            runtime_id: authority.runtime.id.clone(),
            runtime_generation: authority.runtime.generation.clone(),
            session_id: authority.session.id.clone(),
            sdk_session_id: authority.actor_sdk_id().to_owned(),
            project_id: authority.session.project_id.clone(),
            provider_profile_id: authority.runtime.identity.profile_id.clone(),
            provider_fingerprint: authority.runtime.fingerprint.clone(),
        };
        let owner = OfficeOwner {
            run_id: run.id,
            request_id: context.run.request_id.clone(),
            thread_id: context.run.thread_id.clone(),
            project_id: binding.project_id.clone(),
            root: binding.root.clone(),
            runtime_id: binding.runtime_id.clone(),
            runtime_generation: binding.runtime_generation.clone(),
            session_id: binding.session_id.clone(),
            sdk_session_id: binding.sdk_session_id.clone(),
            provider_profile_id: binding.provider_profile_id.clone(),
            provider_fingerprint: binding.provider_fingerprint.clone(),
        };
        Ok((stored, owner, binding))
    }

    fn authority(&self, runtime_id: &str, sdk_session_id: &str) -> Result<Authority, String> {
        valid_id(runtime_id, "runtime")?;
        valid_id(sdk_session_id, "SDK session")?;
        let state = self.state.lock().map_err(|error| error.to_string())?;
        let runtime = state
            .active
            .as_ref()
            .filter(|active| active.id == runtime_id)
            .ok_or("The native Harness runtime is no longer active")?;
        let db = self.agent.db.lock().map_err(|error| error.to_string())?;
        resolve_authority(&db, runtime, sdk_session_id)
    }

    fn claim(
        &self,
        runtime_id: &str,
        sdk_session_id: &str,
        call_id: &str,
        tool: &str,
        args: Value,
    ) -> Result<(StoredAction, bool), String> {
        self.claim_bound(
            runtime_id,
            sdk_session_id,
            call_id,
            tool,
            args,
            (None, None),
        )
    }

    fn claim_bound(
        &self,
        runtime_id: &str,
        sdk_session_id: &str,
        call_id: &str,
        tool: &str,
        args: Value,
        proof: (Option<&str>, Option<&str>),
    ) -> Result<(StoredAction, bool), String> {
        valid_id(call_id, "tool call")?;
        valid_id(tool, "tool")?;
        if !args.is_object() || args.to_string().len() > MAX_ARGS_BYTES {
            return Err("A native tool needs a bounded JSON argument object".into());
        }
        let state = self.state.lock().map_err(|error| error.to_string())?;
        let runtime = state
            .active
            .as_ref()
            .filter(|active| active.id == runtime_id)
            .ok_or("The native Harness runtime is no longer active")?;
        let db = self.agent.db.lock().map_err(|error| error.to_string())?;
        let authority = resolve_authority(&db, runtime, sdk_session_id)?;
        verify_actor_proof(&authority, proof)?;
        goals::guard_runtime(&state, &authority)?;
        goals::guard_claim(&db, &authority, call_id)?;
        let definition = self
            .agent
            .tools
            .get(tool)
            .ok_or("This FRIDAY capability is unavailable")?;
        available(definition, &authority)?;
        crate::tools::validate_tool_args(&definition.schema, &args)
            .map_err(|error| error.to_string())?;
        if let Some(stored) = action_by_call(&db, &authority.session.id, sdk_session_id, call_id)? {
            if stored.action.status == "cancelled" && stored.action.tool.is_empty() {
                return Err("This tool call was cancelled before native execution".into());
            }
            if stored.runtime_generation != runtime.generation
                || stored.action.runtime_id != runtime_id
            {
                return Err("This tool call belongs to an earlier runtime generation and cannot execute again".into());
            }
            if stored.action.tool != definition.name
                || stored.requested_args != args
                || stored.action.sdk_session_id != sdk_session_id
                || stored.action.member_binding_id.as_deref() != authority.member_id()
                || stored.action.root_sdk_session_id.as_deref() != authority.member_root_sdk_id()
                || stored.action.thread_id != authority.thread_id()
                || stored.action.root != authority.canonical_root.to_string_lossy()
                || stored.expected_project_root != authority.saved_project_root
                || stored.action.provider_fingerprint != runtime.fingerprint
            {
                return Err("A claimed tool-call identity cannot be reused with changed arguments or authority".into());
            }
            return Ok((stored, false));
        }
        let execution_args = execution_args(&authority, &definition.name, &args)?;
        crate::tools::validate_tool_args(&definition.schema, &execution_args)
            .map_err(|error| error.to_string())?;
        let timestamp = now_ms();
        let stored = StoredAction {
            action: DshHostAction {
                id: uuid::Uuid::now_v7().to_string(),
                runtime_id: runtime_id.into(),
                session_id: authority.session.id.clone(),
                sdk_session_id: sdk_session_id.into(),
                member_binding_id: authority.member_id().map(str::to_owned),
                root_sdk_session_id: authority.member_root_sdk_id().map(str::to_owned),
                call_id: call_id.into(),
                request_id: uuid::Uuid::now_v7().to_string(),
                thread_id: authority.thread_id(),
                project_id: authority.session.project_id,
                root: authority.canonical_root.to_string_lossy().into_owned(),
                provider_profile_id: runtime.identity.profile_id.clone(),
                provider_fingerprint: runtime.fingerprint.clone(),
                tool: definition.name.clone(),
                args: execution_args,
                status: "claimed".into(),
                run_id: None,
                plan: None,
                result: None,
                error: None,
                created_at: timestamp,
                updated_at: timestamp,
            },
            runtime_generation: runtime.generation.clone(),
            requested_args: args,
            expected_project_root: authority.saved_project_root,
        };
        // The exact native root / SDK actor / call barrier and its argument
        // binding are durable before any future invoking AgentCore is built.
        insert_action(&db, &stored)?;
        Ok((stored, true))
    }

    fn check_live(&self, stored: &StoredAction) -> Result<(), String> {
        let state = self.state.lock().map_err(|error| error.to_string())?;
        let active = state.active.as_ref().filter(|runtime| runtime.id == stored.action.runtime_id).ok_or("The exact native runtime was revoked")?;
        let db = self.agent.db.lock().map_err(|error| error.to_string())?;
        let authority = resolve_authority(&db, active, &stored.action.sdk_session_id)?;
        verify_action_authority(stored, &authority)?;
        goals::guard_runtime(&state, &authority)?;
        goals::guard_stored(&db, &authority, stored)
    }

    pub(super) fn cancel_member_actions(&self, binding_id: &str) -> Result<(), String> {
        let ids = {
            let db = self.agent.db.lock().map_err(|e| e.to_string())?;
            let mut query=db.conn.prepare("SELECT record FROM dsh_host_actions WHERE json_extract(record,'$.action.memberBindingId')=?1 AND status NOT IN ('completed','failed','refused','cancelled','interrupted')").map_err(|e|e.to_string())?;
            let rows = query
                .query_map(params![binding_id], |row| row.get::<_, String>(0))
                .map_err(|e| e.to_string())?
                .collect::<rusqlite::Result<Vec<_>>>()
                .map_err(|e| e.to_string())?;
            rows.into_iter()
                .map(|raw| decode(&raw).map(|stored| stored.action.id))
                .collect::<Result<Vec<_>, _>>()?
        };
        let mut errors = Vec::new();
        for id in ids {
            if let Err(error) = self.stop_action(
                &id,
                "cancelled",
                "The exact owning teammate activation stopped; this native action cannot continue",
            ) {
                errors.push(error);
            }
        }
        if errors.is_empty() {
            Ok(())
        } else {
            Err(errors.join("; "))
        }
    }

    fn fence_member_actions(&self, db: &Database, binding_ids: &[&str]) -> Result<(), String> {
        let mut requests = Vec::new();
        for binding_id in binding_ids {
            let mut query=db.conn.prepare("SELECT request_id FROM dsh_host_actions WHERE json_extract(record,'$.action.memberBindingId')=?1 AND status NOT IN ('completed','failed','refused','cancelled','interrupted')").map_err(|e|e.to_string())?;
            let values = query
                .query_map(params![binding_id], |row| row.get::<_, String>(0))
                .map_err(|e| e.to_string())?
                .collect::<rusqlite::Result<Vec<_>>>()
                .map_err(|e| e.to_string())?;
            requests.extend(values);
        }
        self.agent.fence_requests(&requests)?;
        Ok(())
    }

    fn check_ui_owner(
        &self,
        stored: &StoredAction,
        runtime_id: &str,
        session_id: &str,
        project_id: Option<&str>,
    ) -> Result<(), String> {
        if stored.action.runtime_id != runtime_id
            || stored.action.session_id != session_id
            || stored.action.project_id.as_deref() != project_id
        {
            return Err(
                "This native action belongs to a different runtime or workspace session".into(),
            );
        }
        let db = self.agent.db.lock().map_err(|error| error.to_string())?;
        verify_undo_scope(&db, stored, session_id, project_id)
    }

    async fn drive(
        &self,
        stored: StoredAction,
    ) -> Result<foreground::ExecutionSettlement<()>, String> {
        self.check_live(&stored)?;
        if self.read(&stored.action.id)?.action.terminal() {
            return Ok(foreground::ExecutionSettlement::Joined(()));
        }
        let request = RequestContext {
            request_id: Some(stored.action.request_id.clone()),
            thread_id: Some(stored.action.thread_id.clone()),
            project_id: stored.action.project_id.clone(),
            // Never substitute the canonical spelling here. This string was
            // freshly read from the saved project and is checked by AgentCore.
            expected_project_root: stored.expected_project_root.clone(),
            provider_profile_id: Some(stored.action.provider_profile_id.clone()),
            tool_call: Some(json!({"name":stored.action.tool,"args":stored.action.args})),
            ..Default::default()
        };
        let utterance = format!("Harness action: {}", stored.action.tool);
        let future = self.agent.execute_request(&utterance, "command", request);
        let outcome = match foreground::wait_execution(
            future,
            || self.monitor_foreground_execution(&stored),
            FOREGROUND_STOP_GRACE,
        )
        .await
        {
            foreground::ExecutionSettlement::Joined(outcome) => outcome,
            foreground::ExecutionSettlement::Unconfirmed(reason) => {
                return Ok(foreground::ExecutionSettlement::Unconfirmed(reason));
            }
        };
        match outcome {
            Ok(turn) => self.record_turn(&stored.action.id, turn)?,
            Err(error) => {
                self.stop_action(&stored.action.id, "failed", &error)?;
                return Ok(foreground::ExecutionSettlement::Joined(()));
            }
        }
        // A preview is not a tool result. Keep monitoring independently of the
        // transport future so a dropped callback cannot orphan a Red preview.
        loop {
            let current = self.refresh(&stored.action.id)?;
            if current.action.terminal() {
                return Ok(foreground::ExecutionSettlement::Joined(()));
            }
            if let Err(error) = self.check_live(&current) {
                self.stop_action(&current.action.id, "interrupted", &error)?;
                return Ok(foreground::ExecutionSettlement::Joined(()));
            }
            self.check_age(&current)?;
            tokio::select! {
                _ = self.changed.notified() => {},
                _ = tokio::time::sleep(POLL_INTERVAL) => {},
            }
        }
    }

    fn monitor_foreground_execution(&self, stored: &StoredAction) -> Result<(), String> {
        let (reason, status) = match self.read(&stored.action.id) {
            Ok(current) if current.action.terminal() => {
                let mut reason = "The owning native action is terminal".to_string();
                let fence = foreground::revoke_request(&self.agent.db, &stored.action.request_id);
                let cancel = self.agent.cancel_request(&stored.action.request_id);
                if let Err(error) = fence {
                    reason.push_str(&format!("; foreground revocation: {error}"));
                }
                if let Err(error) = cancel {
                    reason.push_str(&format!("; native cancellation: {error}"));
                }
                return Err(reason);
            }
            Ok(_) => match self.check_live(stored) {
                Err(error) => (error, "interrupted"),
                Ok(()) => match self.check_age(stored) {
                    Err(error) => (error, "failed"),
                    Ok(()) => return Ok(()),
                },
            },
            Err(error) => (error, "failed"),
        };
        match self.stop_action(&stored.action.id, status, &reason) {
            Ok(()) => Err(reason),
            Err(stop_error) => {
                // Reading/persisting a broken claim must not prevent the
                // immutable request fence or cancellation signal from firing.
                let fence = foreground::revoke_request(&self.agent.db, &stored.action.request_id);
                let cancel = self.agent.cancel_request(&stored.action.request_id);
                let mut error = format!("{reason}; native stop: {stop_error}");
                if let Err(failure) = fence {
                    error.push_str(&format!("; foreground revocation: {failure}"));
                }
                if let Err(failure) = cancel {
                    error.push_str(&format!("; native cancellation: {failure}"));
                }
                Err(error)
            }
        }
    }

    fn check_age(&self, stored: &StoredAction) -> Result<(), String> {
        if now_ms().saturating_sub(stored.action.created_at) >= MAX_ACTION_AGE_MS {
            Err("The native action exceeded its thirty-minute connection lifetime. Inspect its saved run; it will not be repeated automatically.".into())
        } else {
            Ok(())
        }
    }

    fn record_turn(&self, id: &str, turn: TurnResult) -> Result<(), String> {
        let db = self.agent.db.lock().map_err(|error| error.to_string())?;
        let mut stored = action_by_id(&db, id)?.ok_or("Native action no longer exists")?;
        let original = serde_json::to_value(&stored).map_err(|error| error.to_string())?;
        let run = db
            .request_run(&stored.action.request_id)
            .map_err(|error| error.to_string())?
            .ok_or("The native request returned without a durable run")?;
        verify_run(&stored, &run)?;
        if turn.run_id.as_deref() != Some(run.id.as_str()) {
            return Err("The native request returned a different run identity".into());
        }
        stored.action.run_id = Some(run.id.clone());
        if !stored.action.terminal() {
            if let Some(plan) = turn.pending_plan {
                verify_plan(&stored, &plan)?;
                if stored.action.status != "confirming" {
                    stored.action.status = "awaiting_review".into();
                    stored.action.plan = Some(plan);
                }
            } else {
                stored.action.status = "running".into();
            }
        }
        persist_changed(&db, &mut stored, &original)?;
        drop(db);
        self.changed.notify_waiters();
        // Refused native calls can return their full result directly. Success
        // from a routine is recovered from its exact routine-0 event instead.
        if turn.tool_calls.len() == 1 {
            self.complete(id, turn.tool_calls[0].clone(), None)?;
        }
        Ok(())
    }

    fn complete(
        &self,
        id: &str,
        result: ToolExecutionResult,
        confirmed_plan: Option<PendingPlan>,
    ) -> Result<(), String> {
        let db = self.agent.db.lock().map_err(|error| error.to_string())?;
        let mut stored = action_by_id(&db, id)?.ok_or("Native action no longer exists")?;
        verify_result(&stored, &result)?;
        let run = db
            .request_run(&stored.action.request_id)
            .map_err(|error| error.to_string())?
            .ok_or("Native completion has no durable run")?;
        verify_run(&stored, &run)?;
        stored.action.run_id = Some(run.id.clone());
        if let Some(plan) = confirmed_plan {
            if plan.run_id != stored.action.run_id
                || stored.action.plan.as_ref().map(|saved| &saved.id) != Some(&plan.id)
            {
                return Err("Native confirmation returned a different review identity".into());
            }
            stored.action.plan = Some(plan);
        }
        // A late completion can add reconciliation evidence but must never
        // turn a cancelled/interrupted callback into a successful one.
        if !stored.action.terminal() {
            if !matches!(run.status.as_str(), "completed" | "failed") {
                return Err("Native completion is not terminal".into());
            }
            let refused = !result.allowed;
            let failed = result.output["isError"].as_bool() == Some(true) || run.status == "failed";
            stored.action.status = if refused {
                "refused"
            } else if failed {
                "failed"
            } else {
                "completed"
            }
            .into();
            if refused || failed {
                stored.action.error = Some("The native capability failed or refused the action. Inspect the saved result; no automatic retry.".into());
            }
        }
        stored.action.result = Some(result);
        stored.action.updated_at = now_ms();
        write_action(&db, &stored)?;
        self.changed.notify_waiters();
        Ok(())
    }

    fn read(&self, id: &str) -> Result<StoredAction, String> {
        valid_id(id, "native action")?;
        let db = self.agent.db.lock().map_err(|error| error.to_string())?;
        let mut stored = action_by_id(&db, id)?.ok_or("Native Harness action not found")?;
        mask_used_undo(&db, &mut stored)?;
        Ok(stored)
    }

    fn refresh(&self, id: &str) -> Result<StoredAction, String> {
        let db = self.agent.db.lock().map_err(|error| error.to_string())?;
        let mut stored = action_by_id(&db, id)?.ok_or("Native Harness action not found")?;
        if stored.action.terminal() {
            mask_used_undo(&db, &mut stored)?;
            return Ok(stored);
        }
        let original = serde_json::to_value(&stored).map_err(|error| error.to_string())?;
        let Some(run) = db
            .request_run(&stored.action.request_id)
            .map_err(|error| error.to_string())?
        else {
            return Ok(stored);
        };
        verify_run(&stored, &run)?;
        stored.action.run_id = Some(run.id.clone());
        let events = db.run_events(&run.id).map_err(|error| error.to_string())?;
        match run.status.as_str() {
            "awaiting_confirmation" if stored.action.status != "confirming" => {
                let raw = db.conn.query_row(
                    "SELECT plan FROM approvals WHERE run_id=?1 AND status='awaiting_confirmation' ORDER BY rowid DESC LIMIT 1",
                    params![run.id], |row| row.get::<_, String>(0),
                ).optional().map_err(|error| error.to_string())?;
                if let Some(raw) = raw {
                    let plan: PendingPlan = serde_json::from_str(&raw)
                        .map_err(|_| "Native review preview is unreadable")?;
                    verify_plan(&stored, &plan)?;
                    stored.action.status = "awaiting_review".into();
                    stored.action.plan = Some(plan);
                }
            }
            "completed" if stored.action.status != "confirming" => {
                let result = events
                    .iter()
                    .rev()
                    .find_map(|event| {
                        (event.step.as_deref() == Some("routine-0")
                            && event.detail["outcome"] == "completed"
                            && event.detail["result"]["step"] == 0)
                            .then(|| event.detail["result"]["tool"].clone())
                    })
                    .map(serde_json::from_value::<ToolExecutionResult>)
                    .transpose()
                    .map_err(|_| "The native routine result is unreadable")?;
                if let Some(result) = result {
                    verify_result(&stored, &result)?;
                    stored.action.status = "completed".into();
                    stored.action.result = Some(result);
                } else {
                    stored.action.status = "interrupted".into();
                    stored.action.error = Some("The native run ended without an exact callback result. Inspect its run and receipts; this call cannot execute again.".into());
                }
            }
            "failed" | "cancelled" | "interrupted" if stored.action.status != "confirming" => {
                stored.action.status = run.status;
                stored.action.error = Some(
                    events
                        .iter()
                        .rev()
                        .find_map(|event| {
                            event.detail["error"]
                                .as_str()
                                .or_else(|| event.detail["message"].as_str())
                                .map(str::to_owned)
                        })
                        .unwrap_or_else(|| {
                            "The native run ended without a successful tool result".into()
                        }),
                );
            }
            _ => {}
        }
        persist_changed(&db, &mut stored, &original)?;
        Ok(stored)
    }

    fn stop_action(&self, id: &str, status: &str, reason: &str) -> Result<(), String> {
        let (request, persisted) = {
            let db = self.agent.db.lock().map_err(|error| error.to_string())?;
            let mut stored = action_by_id(&db, id)?.ok_or("Native Harness action not found")?;
            foreground::revoke_request(&self.agent.db, &stored.action.request_id)?;
            if stored.action.status == "completed" {
                return Ok(());
            }
            let persisted = if stored.action.terminal() {
                Ok(())
            } else {
                stored.action.status = status.into();
                stored.action.error = Some(reason.into());
                stored.action.updated_at = now_ms();
                write_action(&db, &stored)
            };
            (stored.action.request_id, persisted)
        };
        // A full disk or failed status write must not prevent native stop. In
        // particular, transport EOF will drop its waiter immediately afterward.
        let cancelled = self.agent.cancel_request(&request);
        if let Err(error) = &persisted {
            if let Ok(mut state) = self.state.lock() {
                state.failures.insert(
                    id.into(),
                    format!("{reason}. Its terminal record could not be saved: {error}. Inspect the native run before planning new work."),
                );
            }
        }
        self.changed.notify_waiters();
        match (persisted, cancelled) {
            (Ok(()), Ok(())) => Ok(()),
            (Err(error), Ok(())) | (Ok(()), Err(error)) => Err(error),
            (Err(persistence), Err(cancellation)) => Err(format!(
                "{persistence}; native cancellation: {cancellation}"
            )),
        }
    }

    fn fail_confirmation(&self, id: &str, error: String) -> String {
        match self.stop_action(id, "failed", &error) {
            Ok(()) => error,
            Err(cleanup) => {
                format!("{error}. Could not finish the native action record: {cleanup}")
            }
        }
    }

    async fn wait_for_result(&self, id: &str) -> Result<Value, String> {
        loop {
            if let Some(error) = self
                .state
                .lock()
                .map_err(|error| error.to_string())?
                .failures
                .get(id)
                .cloned()
            {
                return Err(error);
            }
            let stored = self.refresh(id)?;
            if stored.action.status == "completed" {
                let result = stored
                    .action
                    .result
                    .ok_or("Native success is missing its exact tool result")?;
                return Ok(
                    json!({"actionId":stored.action.id,"sessionId":stored.action.session_id,"runId":stored.action.run_id,"result":result}),
                );
            }
            if stored.action.terminal() {
                return Err(stored
                    .action
                    .error
                    .unwrap_or_else(|| "The native Harness action ended without success".into()));
            }
            if let Err(error) = self.check_age(&stored) {
                self.stop_action(id, "interrupted", &error)?;
                return Err(error);
            }
            tokio::select! {
                _ = self.changed.notified() => {},
                _ = tokio::time::sleep(POLL_INTERVAL) => {},
            }
        }
    }
}

fn valid_id(value: &str, field: &str) -> Result<(), String> {
    if value.is_empty() || value.len() > 200 || value.chars().any(char::is_control) {
        Err(format!("Invalid native {field} identity"))
    } else {
        Ok(())
    }
}

fn canonical_directory(path: &Path, label: &str) -> Result<PathBuf, String> {
    if !path.is_absolute() {
        return Err(format!("{label} must be an absolute native path"));
    }
    path.canonicalize()
        .ok()
        .filter(|root| root.is_dir())
        .ok_or_else(|| format!("{label} is unavailable"))
}

fn validate_saved_provider(db: &Database, identity: &DshProviderIdentity) -> Result<(), String> {
    #[derive(Deserialize)]
    struct SavedProfiles {
        profiles: Vec<ProviderProfile>,
    }
    let raw = db
        .get_setting("desktop_settings_v2")
        .map_err(|error| error.to_string())?
        .ok_or("Save this provider in FRIDAY Settings before using native Harness actions")?;
    let settings: SavedProfiles =
        serde_json::from_str(&raw).map_err(|_| "Saved provider settings are unreadable")?;
    let profile = settings
        .profiles
        .iter()
        .find(|profile| profile.id == identity.profile_id)
        .ok_or("This Harness session's saved provider was removed")?;
    if !identity.matches_profile(profile)? {
        return Err("The saved provider endpoint, API mode or exact model changed; start a new Harness session".into());
    }
    Ok(())
}

fn validate_session_identity(
    session: &DshSessionRecord,
    runtime: &ActiveRuntime,
) -> Result<(), String> {
    if session.profile != crate::dsh_provider::UPSTREAM_PROFILE
        || session.provider != runtime.identity.profile_id
        || session.model != runtime.identity.model
        || session.runtime_config != runtime.identity.runtime_config
        || session.provider_fingerprint.as_deref() != Some(runtime.fingerprint.as_str())
    {
        return Err(
            "This Harness session does not belong to the active native provider composition".into(),
        );
    }
    Ok(())
}

fn resolve_authority(
    db: &Database,
    runtime: &ActiveRuntime,
    sdk_session_id: &str,
) -> Result<Authority, String> {
    if db
        .get_dsh_session_by_sdk_id(sdk_session_id)
        .map_err(|e| e.to_string())?
        .is_some()
    {
        return resolve_root_authority(db, runtime, sdk_session_id);
    }
    let member = members::resolve_bound_root(db, runtime, sdk_session_id)?
        .ok_or("This SDK actor has no live accepted FRIDAY member binding")?;
    let mut authority = resolve_root_authority(db, runtime, &member.sdk_session_id)?;
    members::verify_live_binding(&member, &authority)?;
    authority.member = Some(member);
    Ok(authority)
}

fn verify_actor_proof(
    authority: &Authority,
    proof: (Option<&str>, Option<&str>),
) -> Result<(), String> {
    if proof.0 != authority.member_id() || proof.1 != authority.member_root_sdk_id() {
        return Err("This request does not carry its exact native member epoch and root".into());
    }
    Ok(())
}

fn verify_action_authority(stored: &StoredAction, authority: &Authority) -> Result<(), String> {
    verify_actor_proof(
        authority,
        (
            stored.action.member_binding_id.as_deref(),
            stored.action.root_sdk_session_id.as_deref(),
        ),
    )?;
    if stored.runtime_generation != authority.runtime.generation
        || stored.action.runtime_id != authority.runtime.id
        || stored.action.sdk_session_id != authority.actor_sdk_id()
        || stored.action.thread_id != authority.thread_id()
        || stored.action.session_id != authority.session.id
        || stored.action.project_id != authority.session.project_id
        || stored.action.provider_fingerprint != authority.runtime.fingerprint
        || stored.action.provider_profile_id != authority.runtime.identity.profile_id
        || stored.action.root != authority.canonical_root.to_string_lossy()
        || stored.expected_project_root != authority.saved_project_root
    {
        return Err(
            "The native action's captured member, runtime, provider, session or folder changed"
                .into(),
        );
    }
    Ok(())
}

fn resolve_root_authority(
    db: &Database,
    runtime: &ActiveRuntime,
    sdk_session_id: &str,
) -> Result<Authority, String> {
    let session = db
        .get_dsh_session_by_sdk_id(sdk_session_id)
        .map_err(|error| error.to_string())?
        .ok_or("This SDK session has no owning FRIDAY workspace session")?;
    if session.status == DshSessionStatus::Archived {
        return Err("Archived Harness sessions cannot execute native work".into());
    }
    validate_session_identity(&session, runtime)?;
    validate_saved_provider(db, &runtime.identity)?;
    let (canonical_root, saved_project_root) =
        match (session.project_id.as_deref(), session.root.as_deref()) {
            (Some(project_id), Some(captured)) => {
                let raw = db
                    .conn
                    .query_row(
                        "SELECT data FROM workspace_records WHERE kind='project' AND id=?1",
                        params![project_id],
                        |row| row.get::<_, String>(0),
                    )
                    .optional()
                    .map_err(|error| error.to_string())?
                    .ok_or("The owning project no longer exists")?;
                let project: Value =
                    serde_json::from_str(&raw).map_err(|_| "The owning project is unreadable")?;
                let saved = project["rootPath"]
                    .as_str()
                    .filter(|root| !root.is_empty())
                    .ok_or("The owning project no longer has an attached folder")?;
                let root = canonical_directory(Path::new(saved), "Saved project folder")?;
                if root != canonical_directory(Path::new(captured), "Captured session folder")? {
                    return Err(
                        "The project folder changed after this Harness session was created".into(),
                    );
                }
                (root, Some(saved.to_owned()))
            }
            (None, None) => (
                canonical_directory(&runtime.personal_cwd, "Personal Harness folder")?,
                None,
            ),
            _ => return Err("The Harness session has an invalid project-folder binding".into()),
        };
    Ok(Authority {
        runtime: runtime.clone(),
        session,
        canonical_root,
        saved_project_root,
        member: None,
    })
}

fn require_session(
    db: &Database,
    session_id: &str,
    project_id: Option<&str>,
) -> Result<DshSessionRecord, String> {
    let session = db
        .get_dsh_session(session_id)
        .map_err(|error| error.to_string())?
        .ok_or("Harness workspace session no longer exists")?;
    if session.project_id.as_deref() != project_id {
        return Err("Harness session belongs to a different workspace".into());
    }
    Ok(session)
}

fn verify_undo_scope(
    db: &Database,
    stored: &StoredAction,
    session_id: &str,
    project_id: Option<&str>,
) -> Result<(), String> {
    let session = require_session(db, session_id, project_id)?;
    let actor_matches = match (
        &stored.action.member_binding_id,
        &stored.action.root_sdk_session_id,
    ) {
        (None, None) => {
            stored.action.sdk_session_id == session.sdk_session_id
                && stored.action.thread_id == format!("harness-{}", session.id)
        }
        (Some(binding_id), Some(root_sdk)) => {
            let member = members::verify_stored_actor_receipt(db, binding_id, stored)?;
            *root_sdk == session.sdk_session_id && member.sdk_session_id == *root_sdk
        }
        _ => false,
    };
    if stored.action.session_id != session.id
        || stored.action.project_id.as_deref() != project_id
        || !actor_matches
        || session.profile != crate::dsh_provider::UPSTREAM_PROFILE
        || stored.action.provider_profile_id != session.provider
        || session.provider_fingerprint.as_deref()
            != Some(stored.action.provider_fingerprint.as_str())
    {
        return Err("This saved native action belongs to a different workspace session".into());
    }
    let captured = PathBuf::from(&stored.action.root);
    if canonical_directory(&captured, "Captured native action folder")? != captured {
        return Err("The native action's captured folder changed".into());
    }
    match (project_id, session.root.as_deref()) {
        (Some(project_id), Some(session_root)) => {
            let raw = db
                .conn
                .query_row(
                    "SELECT data FROM workspace_records WHERE kind='project' AND id=?1",
                    params![project_id],
                    |row| row.get::<_, String>(0),
                )
                .optional()
                .map_err(|error| error.to_string())?
                .ok_or("The owning project no longer exists")?;
            let project: Value =
                serde_json::from_str(&raw).map_err(|_| "The owning project is unreadable")?;
            let saved = project["rootPath"]
                .as_str()
                .filter(|root| !root.is_empty())
                .ok_or("The owning project no longer has an attached folder")?;
            let original = stored
                .expected_project_root
                .as_deref()
                .ok_or("The native action has no captured project folder")?;
            for root in [session_root, saved, original] {
                if canonical_directory(Path::new(root), "Saved undo workspace folder")? != captured
                {
                    return Err("The workspace folder changed after this native action".into());
                }
            }
        }
        (None, None) if stored.expected_project_root.is_none() => {}
        _ => return Err("The saved native action has an invalid project-folder binding".into()),
    }
    Ok(())
}

/// Read both the indexed claim and its JSON projection so corruption cannot
/// retarget a still-valid request to a differently scoped native action.
fn office_claim(db: &Database, request_id: &str) -> Result<StoredAction, String> {
    let row = db
        .conn
        .query_row(
            "SELECT id,session_id,sdk_session_id,call_id,runtime_id,request_id,status,created_at,record FROM dsh_host_actions WHERE request_id=?1",
            params![request_id],
            |row| Ok((
                row.get::<_, String>(0)?, row.get::<_, String>(1)?,
                row.get::<_, String>(2)?, row.get::<_, String>(3)?,
                row.get::<_, String>(4)?, row.get::<_, String>(5)?,
                row.get::<_, String>(6)?, row.get::<_, i64>(7)?,
                row.get::<_, String>(8)?,
            )),
        )
        .optional()
        .map_err(|error| error.to_string())?
        .ok_or("Office request has no exact native Harness claim")?;
    let stored = decode(&row.8)?;
    let action = &stored.action;
    if action.id != row.0
        || action.session_id != row.1
        || action.sdk_session_id != row.2
        || action.call_id != row.3
        || action.runtime_id != row.4
        || action.request_id != row.5
        || action.status != row.6
        || action.created_at != row.7
    {
        return Err("Office native claim and durable identity disagree".into());
    }
    Ok(stored)
}

fn verify_office_claim(captured: &StoredAction, current: &StoredAction) -> Result<(), String> {
    let expected = &captured.action;
    let action = &current.action;
    if captured.runtime_generation != current.runtime_generation
        || captured.requested_args != current.requested_args
        || captured.expected_project_root != current.expected_project_root
        || expected.id != action.id
        || expected.runtime_id != action.runtime_id
        || expected.session_id != action.session_id
        || expected.sdk_session_id != action.sdk_session_id
        || expected.member_binding_id != action.member_binding_id
        || expected.root_sdk_session_id != action.root_sdk_session_id
        || expected.call_id != action.call_id
        || expected.request_id != action.request_id
        || expected.thread_id != action.thread_id
        || expected.project_id != action.project_id
        || expected.root != action.root
        || expected.provider_profile_id != action.provider_profile_id
        || expected.provider_fingerprint != action.provider_fingerprint
        || expected.tool != action.tool
        || expected.args != action.args
        || expected.created_at != action.created_at
    {
        return Err("Office durable claim changed after native capture".into());
    }
    Ok(())
}

fn verify_office_native_action(
    db: &Database,
    run_id: &str,
    native_action_id: &str,
    tool: &str,
    args: &Value,
) -> Result<(), String> {
    let action = db
        .conn
        .query_row(
            "SELECT run_id,tool_name,args,tier,status,reconcile_required FROM run_actions WHERE id=?1",
            params![native_action_id],
            |row| Ok((
                row.get::<_, String>(0)?, row.get::<_, String>(1)?,
                row.get::<_, String>(2)?, row.get::<_, String>(3)?,
                row.get::<_, String>(4)?, row.get::<_, bool>(5)?,
            )),
        )
        .optional()
        .map_err(|error| error.to_string())?
        .ok_or("Office has no exact owning native action")?;
    let saved_args: Value = serde_json::from_str(&action.2)
        .map_err(|_| "Office native action arguments are unreadable")?;
    if action.0 != run_id
        || action.1 != tool
        || saved_args != *args
        || action.3 != "Red"
        || !matches!(action.4.as_str(), "queued" | "running")
        || action.5
    {
        return Err("Office native action, Red tier, lifecycle or exact arguments changed".into());
    }
    Ok(())
}

fn owns_valid_inverse(
    db: &Database,
    stored: &StoredAction,
    receipt_id: &str,
) -> Result<bool, String> {
    let Some(run_id) = stored.action.run_id.as_deref() else {
        return Ok(false);
    };
    let owner = db
        .conn
        .query_row(
            "SELECT i.run_id,a.run_id,a.tool_name,a.args,i.status,a.status,a.reconcile_required
             FROM inverse_receipts i JOIN run_actions a ON a.id=i.action_id WHERE i.id=?1",
            params![receipt_id],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, String>(3)?,
                    row.get::<_, String>(4)?,
                    row.get::<_, String>(5)?,
                    row.get::<_, bool>(6)?,
                ))
            },
        )
        .optional()
        .map_err(|error| error.to_string())?;
    let Some((inverse_run, action_run, tool, args, inverse_status, action_status, reconcile)) =
        owner
    else {
        return Ok(false);
    };
    let args: Value = serde_json::from_str(&args)
        .map_err(|_| "The native undo action arguments are unreadable")?;
    Ok(inverse_run == run_id
        && action_run == run_id
        && tool == stored.action.tool
        && args == stored.action.args
        && inverse_status == "valid"
        && action_status == "completed"
        && !reconcile)
}

fn mask_used_undo(db: &Database, stored: &mut StoredAction) -> Result<(), String> {
    let available = match stored.action.result.as_ref() {
        Some(result)
            if stored.action.status == "completed" && result.allowed && result.undoable =>
        {
            match result.receipt_id.as_deref() {
                Some(receipt_id) => owns_valid_inverse(db, stored, receipt_id)?,
                None => false,
            }
        }
        _ => false,
    };
    if !available {
        // This is a read projection only: retain the original native result,
        // receipt and review evidence in the durable record for reconciliation.
        if let Some(result) = stored.action.result.as_mut() {
            result.undoable = false;
        }
        if let Some(plan) = stored.action.plan.as_mut() {
            plan.undoable = false;
        }
    }
    Ok(())
}

fn available(definition: &ToolDefinition, authority: &Authority) -> Result<(), String> {
    if definition.name == "agent.delegate" {
        return Err("The legacy delegate executor has no native review adapter. Use reviewed project actions or an explicitly reviewed connected MCP tool instead.".into());
    }
    if authority.session.project_id.is_none()
        && (definition.name.starts_with("project.")
            || definition.name.starts_with("code.")
            || definition.name.starts_with("review.")
            || matches!(
                definition.name.as_str(),
                "shell.run" | "browser.download" | "website.caretaker"
            ))
    {
        return Err("This capability needs a captured project folder. Personal sessions cannot safely bind its working directory in the current native core; use a project session.".into());
    }
    Ok(())
}

fn execution_args(authority: &Authority, tool: &str, args: &Value) -> Result<Value, String> {
    // media.probe's native implementation consumes its path directly rather
    // than using CURRENT_RUN's resolver, in project and personal sessions.
    let personal_filesystem = authority.session.project_id.is_none() && tool.starts_with("fs.");
    if !personal_filesystem && tool != "media.probe" {
        return Ok(args.clone());
    }
    let mut result = args.clone();
    let fields: &[&str] = if tool == "fs.move" {
        &["source", "destination"]
    } else {
        &["path"]
    };
    for field in fields {
        let raw = if tool == "fs.find" && result.get(*field).is_none() {
            "."
        } else {
            result[*field]
                .as_str()
                .ok_or("A native filesystem target must be an exact path string")?
        };
        if raw.trim().is_empty() || raw.chars().any(char::is_control) {
            return Err(
                "A native filesystem target must be a nonempty path without control characters"
                    .into(),
            );
        }
        let path =
            crate::tools::resolve_user_path_for_project(raw, Some(&authority.canonical_root));
        if !path.is_absolute() {
            return Err(
                "The personal filesystem target could not be bound to its native folder".into(),
            );
        }
        result[*field] = json!(path.to_string_lossy());
    }
    Ok(result)
}

fn verify_run(stored: &StoredAction, run: &crate::memory::runs::RunRecord) -> Result<(), String> {
    if run.request_id.as_deref() != Some(stored.action.request_id.as_str())
        || run.thread_id != stored.action.thread_id
        || run.project_id != stored.action.project_id
        || run.provider_profile_id.as_deref() != Some(stored.action.provider_profile_id.as_str())
        || stored
            .action
            .run_id
            .as_ref()
            .is_some_and(|id| *id != run.id)
    {
        Err("Native run ownership does not match the claimed Harness call".into())
    } else {
        Ok(())
    }
}

fn verify_result(stored: &StoredAction, result: &ToolExecutionResult) -> Result<(), String> {
    if result.tool_name != stored.action.tool || result.args != stored.action.args {
        Err(
            "Native tool completion does not match the claimed capability and exact arguments"
                .into(),
        )
    } else {
        Ok(())
    }
}

fn verify_plan(stored: &StoredAction, plan: &PendingPlan) -> Result<(), String> {
    if plan.run_id != stored.action.run_id || plan.status != "awaiting_confirm" {
        return Err("Native review does not match the claimed action's run".into());
    }
    let calls = plan
        .pending_tools
        .as_ref()
        .filter(|calls| calls.len() == 1)
        .ok_or("Native action review must contain its single exact capability")?;
    let function = &calls[0]["function"];
    let args = if let Some(raw) = function["arguments"].as_str() {
        serde_json::from_str(raw).map_err(|_| "Native review arguments are unreadable")?
    } else {
        function["arguments"].clone()
    };
    if function["name"].as_str() != Some(stored.action.tool.as_str()) || args != stored.action.args
    {
        return Err("Native review capability or arguments changed".into());
    }
    Ok(())
}

const HOST_ACTION_TABLE_SQL: &str =
        "CREATE TABLE IF NOT EXISTS dsh_host_actions (
            id TEXT PRIMARY KEY,
            session_id TEXT NOT NULL,
            sdk_session_id TEXT NOT NULL,
            call_id TEXT NOT NULL,
            runtime_id TEXT NOT NULL,
            request_id TEXT NOT NULL UNIQUE,
            status TEXT NOT NULL CHECK(status IN ('claimed','running','awaiting_review','confirming','completed','failed','refused','cancelled','interrupted')),
            record TEXT NOT NULL CHECK(json_valid(record)),
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,
            UNIQUE(session_id,sdk_session_id,call_id)
        );";

/// Inspect actual SQLite indexes, including the autoindex behind an inline
/// UNIQUE constraint. SQL spelling and an index's generated name are not proof.
fn host_action_call_constraints(
    conn: &rusqlite::Connection,
) -> Result<(Vec<(String, String)>, bool), String> {
    let mut statement = conn
        .prepare("SELECT name,origin FROM pragma_index_list('dsh_host_actions') WHERE \"unique\"=1 AND partial=0")
        .map_err(|error| error.to_string())?;
    let indexes = statement
        .query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })
        .map_err(|error| error.to_string())?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|error| error.to_string())?;
    drop(statement);
    let mut legacy = Vec::new();
    let mut scoped = false;
    for (name, origin) in indexes {
        let mut statement = conn
            .prepare("SELECT name FROM pragma_index_info(?1) ORDER BY seqno")
            .map_err(|error| error.to_string())?;
        let mut columns = statement
            .query_map(params![name], |row| row.get::<_, Option<String>>(0))
            .map_err(|error| error.to_string())?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(|error| error.to_string())?
            .into_iter()
            .map(|column| column.unwrap_or_default().to_ascii_lowercase())
            .collect::<Vec<_>>();
        columns.sort_unstable();
        if columns == ["call_id", "session_id"] {
            legacy.push((name, origin));
        } else if columns == ["call_id", "sdk_session_id", "session_id"] {
            scoped = true;
        }
    }
    Ok((legacy, scoped))
}

fn init_schema(db: &Database) -> Result<(), String> {
    let transaction =
        rusqlite::Transaction::new_unchecked(&db.conn, rusqlite::TransactionBehavior::Immediate)
            .map_err(|error| error.to_string())?;
    transaction
        .execute_batch(HOST_ACTION_TABLE_SQL)
        .map_err(|error| error.to_string())?;
    let (legacy, _) = host_action_call_constraints(&transaction)?;
    if legacy.iter().any(|(_, origin)| origin == "u") {
        let mut statement = transaction
            .prepare("SELECT name FROM pragma_table_info('dsh_host_actions') ORDER BY cid")
            .map_err(|error| error.to_string())?;
        let columns = statement
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(|error| error.to_string())?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(|error| error.to_string())?;
        drop(statement);
        if columns
            != [
                "id",
                "session_id",
                "sdk_session_id",
                "call_id",
                "runtime_id",
                "request_id",
                "status",
                "record",
                "created_at",
                "updated_at",
            ]
        {
            return Err(
                "Saved Harness actions have an unexpected schema; the original table was preserved"
                    .into(),
            );
        }
        // The shipped table has no inbound foreign keys. Refuse an unknown
        // extension rather than letting DROP TABLE cascade into its records.
        let referenced: bool = transaction.query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_schema AS saved JOIN pragma_foreign_key_list(saved.name) AS relation WHERE saved.type='table' AND lower(relation.\"table\")='dsh_host_actions')",
            [], |row| row.get(0),
        ).map_err(|error| error.to_string())?;
        if referenced {
            return Err("Saved Harness actions have an unexpected foreign-key owner; the original table was preserved".into());
        }
        let mut statement = transaction.prepare(
            "SELECT name,sql FROM sqlite_schema WHERE tbl_name='dsh_host_actions' AND type IN ('index','trigger') AND sql IS NOT NULL ORDER BY type,name",
        ).map_err(|error| error.to_string())?;
        let schema = statement
            .query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })
            .map_err(|error| error.to_string())?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(|error| error.to_string())?;
        drop(statement);
        transaction
            .execute_batch(&HOST_ACTION_TABLE_SQL.replacen(
                "IF NOT EXISTS dsh_host_actions",
                "dsh_host_actions_actor_migration",
                1,
            ))
            .map_err(|error| error.to_string())?;
        // Copy values and rowids directly. In particular, never deserialize and
        // reserialize saved reviews, receipts, interrupted results or tombstones.
        transaction.execute_batch(
            "INSERT INTO dsh_host_actions_actor_migration(rowid,id,session_id,sdk_session_id,call_id,runtime_id,request_id,status,record,created_at,updated_at)
             SELECT rowid,id,session_id,sdk_session_id,call_id,runtime_id,request_id,status,record,created_at,updated_at FROM dsh_host_actions;
             DROP TABLE dsh_host_actions;
             ALTER TABLE dsh_host_actions_actor_migration RENAME TO dsh_host_actions;",
        ).map_err(|error| error.to_string())?;
        for (name, sql) in schema {
            if !legacy.iter().any(|(legacy_name, _)| legacy_name == &name) {
                transaction
                    .execute_batch(&sql)
                    .map_err(|error| error.to_string())?;
            }
        }
    } else {
        for (name, origin) in &legacy {
            if origin != "c" {
                return Err("Saved Harness call identity has an unsupported constraint; the original table was preserved".into());
            }
            let quoted = name.replace('"', "\"\"");
            transaction
                .execute_batch(&format!("DROP INDEX \"{quoted}\";"))
                .map_err(|error| error.to_string())?;
        }
    }
    if !host_action_call_constraints(&transaction)?.1 {
        transaction.execute_batch(
            "CREATE UNIQUE INDEX dsh_host_actions_call_identity ON dsh_host_actions(session_id,sdk_session_id,call_id);",
        ).map_err(|error| error.to_string())?;
    }
    transaction.execute_batch(
        "CREATE INDEX IF NOT EXISTS dsh_host_actions_session ON dsh_host_actions(session_id,created_at DESC);
         CREATE INDEX IF NOT EXISTS dsh_host_actions_runtime ON dsh_host_actions(runtime_id,status);",
    ).map_err(|error| error.to_string())?;
    transaction.commit().map_err(|error| error.to_string())
}

fn decode(raw: &str) -> Result<StoredAction, String> {
    serde_json::from_str(raw)
        .map_err(|_| "Saved native Harness action is unreadable; execution is blocked".into())
}

fn action_by_id(db: &Database, id: &str) -> Result<Option<StoredAction>, String> {
    db.conn
        .query_row(
            "SELECT record FROM dsh_host_actions WHERE id=?1",
            params![id],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(|error| error.to_string())?
        .map(|raw| decode(&raw))
        .transpose()
}

/// Read a completed research receipt as evidence only. This grants no tool,
/// runtime, provider, fetch, undo or execution authority to its consumer.
pub(crate) fn saved_research_action(
    db: &Database,
    session_id: &str,
    project_id: Option<&str>,
    action_id: &str,
) -> Result<DshHostAction, String> {
    valid_id(action_id, "research action")?;
    let bytes: Option<i64> = db.conn.query_row(
        "SELECT length(CAST(record AS BLOB)) FROM dsh_host_actions WHERE id=?1",
        params![action_id], |row| row.get(0),
    ).optional().map_err(|error| error.to_string())?;
    if !bytes.is_some_and(|bytes| bytes <= 512 * 1024) {
        return Err("Recorded research action is missing or exceeds the read limit".into());
    }
    let stored = action_by_id(db, action_id)?.ok_or("Recorded research action is missing")?;
    // The indexed claim and stored JSON must identify the same native actor.
    let indexed = office_claim(db, &stored.action.request_id)?;
    verify_office_claim(&stored, &indexed)?;
    verify_undo_scope(db, &stored, session_id, project_id)?;
    let action = stored.action;
    if !crate::tools::web_content::is_research_tool(&action.tool) {
        return Err("This recorded action is not a supported research capture".into());
    }
    let result = action.result.as_ref().ok_or("Recorded research has no result")?;
    if action.status != "completed" || action.error.is_some() || !result.allowed
        || result.tool_name != action.tool || result.output.to_string().len() > 128_000
    {
        return Err("Only bounded successful recorded research results can be selected".into());
    }
    Ok(action)
}

fn action_by_call(
    db: &Database,
    session_id: &str,
    sdk_session_id: &str,
    call_id: &str,
) -> Result<Option<StoredAction>, String> {
    db.conn
        .query_row(
            "SELECT record FROM dsh_host_actions WHERE session_id=?1 AND sdk_session_id=?2 AND call_id=?3",
            params![session_id, sdk_session_id, call_id],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(|error| error.to_string())?
        .map(|raw| decode(&raw))
        .transpose()
}

fn insert_action(db: &Database, stored: &StoredAction) -> Result<(), String> {
    let action = &stored.action;
    let record = serde_json::to_string(stored).map_err(|error| error.to_string())?;
    db.conn.execute(
        "INSERT INTO dsh_host_actions(id,session_id,sdk_session_id,call_id,runtime_id,request_id,status,record,created_at,updated_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)",
        params![action.id,action.session_id,action.sdk_session_id,action.call_id,action.runtime_id,action.request_id,action.status,record,action.created_at,action.updated_at],
    ).map_err(|_| "This native tool-call identity is already claimed; inspect its saved action instead of repeating it".to_string())?;
    Ok(())
}

fn write_action(db: &Database, stored: &StoredAction) -> Result<(), String> {
    let record = serde_json::to_string(stored).map_err(|error| error.to_string())?;
    let changed = db.conn.execute(
        "UPDATE dsh_host_actions SET status=?1,record=?2,updated_at=?3 WHERE id=?4 AND request_id=?5",
        params![stored.action.status,record,stored.action.updated_at,stored.action.id,stored.action.request_id],
    ).map_err(|error| error.to_string())?;
    if changed == 1 {
        Ok(())
    } else {
        Err("Native action ownership changed while saving its result".into())
    }
}

fn persist_changed(
    db: &Database,
    stored: &mut StoredAction,
    previous: &Value,
) -> Result<(), String> {
    // Polling is read-only unless authoritative evidence actually changes. A
    // waiting Red preview must not rewrite large arguments into the WAL ten
    // times a second or keep changing the visible activity timestamp.
    let current = serde_json::to_value(&*stored).map_err(|error| error.to_string())?;
    if current != *previous {
        stored.action.updated_at = now_ms();
        write_action(db, stored)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::providers::glm::GlmConfig;

    pub(super) struct Fixture {
        pub(super) root: PathBuf,
        pub(super) agent: Arc<AgentCore>,
        pub(super) actions: Arc<DshHostActions>,
        pub(super) identity: DshProviderIdentity,
        pub(super) session: DshSessionRecord,
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = self.actions.deactivate("runtime-fixture");
            let _ = std::fs::remove_dir_all(&self.root);
        }
    }

    #[test]
    fn runtime_config_host_authority_rejects_a_copied_fingerprint_with_other_limits() {
        let fixture = fixture(true);
        let mut runtime = fixture.actions.state.lock().expect("Host state")
            .active.clone().expect("Active fixture runtime");
        let mut session = fixture.session.clone();
        assert!(validate_session_identity(&session, &runtime).is_ok());

        let policy = crate::dsh_provider::DshRuntimeConfig {
            context_window_tokens: 65_536, ..Default::default()
        };
        runtime.identity.runtime_config = Some(policy.clone());
        runtime.fingerprint = runtime.identity.fingerprint().expect("Custom fingerprint");
        session.provider_fingerprint = Some(runtime.fingerprint.clone());
        assert!(validate_session_identity(&session, &runtime).is_err());
        session.runtime_config = Some(policy);
        assert!(validate_session_identity(&session, &runtime).is_ok());
        session.runtime_config.as_mut().expect("Saved policy").max_output_tokens = 8_192;
        assert!(validate_session_identity(&session, &runtime).is_err());
    }

    pub(super) fn fixture(personal: bool) -> Fixture {
        fixture_with_office(personal, false)
    }

    fn fixture_with_office(personal: bool, include_office: bool) -> Fixture {
        let root = std::env::temp_dir().join(format!("friday-dsh-host-{}", uuid::Uuid::now_v7()));
        std::fs::create_dir(&root).unwrap();
        let profile = ProviderProfile {
            request_headers: Vec::new(),
            id: "primary".into(),
            name: "Fixture provider".into(),
            base_url: "http://127.0.0.1:11434/v1".into(),
            model: "fixture-model".into(),
            light_model: "fixture-model".into(),
            api_mode: "chat".into(),
            has_key: false,
            fallback: false,
        };
        let identity = crate::dsh_provider::identity_for(&profile).unwrap();
        let mut agent = AgentCore::new(
            Arc::new(Mutex::new(Database::open_in_memory().unwrap())),
            GlmConfig::default(),
        );
        if include_office {
            // Fixture metadata only: these Red calls stop at native review and
            // never launch an engine or advertise an upstream executor.
            let tools = Arc::get_mut(&mut agent.tools).unwrap();
            tools.register(ToolDefinition {
                name: "fixture.office_authority_review".into(),
                description: "Review inert Office ownership fixture".into(),
                tier: RiskTier::Red,
                schema: json!({
                    "type":"object",
                    "properties":{},
                    "additionalProperties":false
                }),
            });
            for name in ["office.convert", "office.recalculate", "office.render"] {
                tools.register(ToolDefinition {
                    name: name.into(),
                    description: "Review fixture Office output".into(),
                    tier: RiskTier::Red,
                    schema: json!({
                        "type":"object",
                        "properties":{
                            "source":{"type":"string"},
                            "destination":{"type":"string"},
                            "format":{"type":"string"}
                        },
                        "required":["source","destination","format"],
                        "additionalProperties":false
                    }),
                });
            }
        }
        let agent = Arc::new(agent);
        agent.glm.lock().unwrap().isolated_credentials = true;
        let mut model = crate::providers::models::get_default_models_fleet().remove(0);
        model.id = profile.id.clone();
        model.provider = "profile:primary".into();
        model.name = profile.model.clone();
        model.base_url = profile.base_url.clone();
        model.api_key = None;
        agent.router.lock().unwrap().models = vec![model];
        let session = {
            let db = agent.db.lock().unwrap();
            db.save_setting(
                "desktop_settings_v2",
                &json!({"profiles":[profile]}).to_string(),
            )
            .unwrap();
            if !personal {
                db.workspace_save("project", &json!({"id":"project-fixture","name":"Fixture project","rootPath":root.to_string_lossy()})).unwrap();
            }
            db.create_dsh_session(DshSessionRecord {
                runtime_config: None,
                id: "session-fixture".into(),
                sdk_session_id: "sdk-fixture".into(),
                project_id: (!personal).then(|| "project-fixture".into()),
                root: (!personal).then(|| root.to_string_lossy().into_owned()),
                profile: crate::dsh_provider::UPSTREAM_PROFILE.into(),
                provider: "primary".into(),
                model: identity.model.clone(),
                provider_fingerprint: Some(identity.fingerprint().unwrap()),
                name: "Fixture".into(),
                status: DshSessionStatus::Created,
                created_at: 0,
                updated_at: 0,
                revision: 0,
            })
            .unwrap()
        };
        let actions = Arc::new(DshHostActions::new(agent.clone()).unwrap());
        actions
            .activate("runtime-fixture", identity.clone(), root.clone())
            .unwrap();
        Fixture {
            root,
            agent,
            actions,
            identity,
            session,
        }
    }

    fn identity_record(
        session: &str,
        sdk: &str,
        call: &str,
        suffix: &str,
        status: &str,
    ) -> StoredAction {
        let run = format!("saved-run-{suffix}");
        let args = json!({"path":"saved.txt","content":"café 🦊"});
        StoredAction {
            action: DshHostAction {
                id: format!("saved-action-{suffix}"),
                runtime_id: "runtime-fixture".into(),
                session_id: session.into(),
                sdk_session_id: sdk.into(),
                member_binding_id: None,
                root_sdk_session_id: None,
                call_id: call.into(),
                request_id: format!("saved-request-{suffix}"),
                thread_id: format!("harness-{session}"),
                project_id: Some("project-fixture".into()),
                root: "saved-root".into(),
                provider_profile_id: "primary".into(),
                provider_fingerprint: "saved-provider-fingerprint".into(),
                tool: "fs.write".into(),
                args: args.clone(),
                status: status.into(),
                run_id: Some(run.clone()),
                plan: Some(PendingPlan {
                    id: format!("saved-review-{suffix}"),
                    run_id: Some(run),
                    expires_at: Some(456),
                    heard: "Keep the saved native review".into(),
                    steps: Vec::new(),
                    current_step_index: 0,
                    diff: Some("-before\n+after\n".into()),
                    filename: Some("saved.txt".into()),
                    tier: RiskTier::Red,
                    status: status.into(),
                    result_summary: Some("Saved outcome".into()),
                    undoable: true,
                    pending_tools: Some(vec![json!({"name":"fs.write","args":args})]),
                }),
                result: Some(ToolExecutionResult {
                    receipt_id: Some(format!("saved-receipt-{suffix}")),
                    undoable: true,
                    tool_name: "fs.write".into(),
                    output: json!({"reconcileRequired":true,"nativeActionId":format!("saved-native-action-{suffix}")}),
                    duration_ms: 17,
                    tier: RiskTier::Red,
                    allowed: true,
                    args: args.clone(),
                }),
                error: Some("Keep the interrupted or cancelled outcome".into()),
                created_at: 123,
                updated_at: 789,
            },
            runtime_generation: "saved-generation".into(),
            requested_args: args,
            expected_project_root: Some("saved-root".into()),
        }
    }

    fn identity_rows(db: &Database, sql: &str) -> Vec<Vec<rusqlite::types::Value>> {
        let mut statement = db.conn.prepare(sql).unwrap();
        let columns = statement.column_count();
        let rows = statement
            .query_map([], |row| {
                (0..columns)
                    .map(|column| row.get::<_, rusqlite::types::Value>(column))
                    .collect()
            })
            .unwrap()
            .collect::<rusqlite::Result<Vec<_>>>()
            .unwrap();
        rows
    }

    fn legacy_identity_schema() -> String {
        HOST_ACTION_TABLE_SQL.replace(
            "UNIQUE(session_id,sdk_session_id,call_id)",
            "UNIQUE(session_id,call_id)",
        )
    }

    #[test]
    fn host_action_identity_migration_preserves_saved_rows_reviews_and_receipts_byte_for_byte() {
        for legacy_unique in [
            "UNIQUE(session_id,call_id)",
            "UNIQUE( call_id , session_id )",
        ] {
            let db = Database::open_in_memory().unwrap();
            db.conn
                .execute_batch(
                    &legacy_identity_schema().replace("UNIQUE(session_id,call_id)", legacy_unique),
                )
                .unwrap();
            let mut stored_records = Vec::new();
            for status in ["interrupted", "cancelled"] {
                let stored = identity_record("saved-session", "saved-sdk", status, status, status);
                insert_action(&db, &stored).unwrap();
                let mut metadata = serde_json::to_value(&stored).unwrap();
                metadata["legacyReceiptMetadata"] = json!({"keep":"opaque outcome bytes","receiptId":stored.action.result.as_ref().unwrap().receipt_id});
                let raw = format!(" \n{}\n ", serde_json::to_string_pretty(&metadata).unwrap());
                db.conn
                    .execute(
                        "UPDATE dsh_host_actions SET record=?1 WHERE id=?2",
                        params![raw, stored.action.id],
                    )
                    .unwrap();
                let run_id = stored.action.run_id.as_ref().unwrap();
                let native_id = format!("saved-native-action-{status}");
                let review = stored.action.plan.as_ref().unwrap();
                let receipt = stored
                    .action
                    .result
                    .as_ref()
                    .unwrap()
                    .receipt_id
                    .as_ref()
                    .unwrap();
                db.conn.execute("INSERT INTO runs(id,request_id,thread_id,project_id,provider_profile_id,utterance,status,created_at,updated_at) VALUES(?1,?2,?3,?4,?5,'Saved work',?6,123,789)", params![run_id,stored.action.request_id,stored.action.thread_id,stored.action.project_id,stored.action.provider_profile_id,status]).unwrap();
                db.conn.execute("INSERT INTO run_actions(id,run_id,tool_name,args,tier,status,outcome,reconcile_required) VALUES(?1,?2,'fs.write',?3,'Red',?4,?5,1)", params![native_id,run_id," { \"path\" : \"saved.txt\" } ",status," { \"receipt\" : \"preserve\" } "]).unwrap();
                db.conn.execute("INSERT INTO approvals(id,run_id,plan,tier,status,expires_at,consumed_at) VALUES(?1,?2,?3,'Red',?4,456,567)", params![review.id,run_id,serde_json::to_string_pretty(review).unwrap(),status]).unwrap();
                db.conn.execute("INSERT INTO inverse_receipts(id,run_id,action_id,operation,path,source,before_bytes,after_bytes,status) VALUES(?1,?2,?3,'write','saved.txt','legacy',?4,?5,'active')", params![receipt,run_id,native_id,&[0_u8,255,7][..],&[8_u8,0,254][..]]).unwrap();
                stored_records.push(stored);
            }
            db.conn.execute_batch(
                "CREATE INDEX fixture_sdk_status ON dsh_host_actions(sdk_session_id,status);
                 CREATE TABLE fixture_identity_updates(count INTEGER NOT NULL);
                 INSERT INTO fixture_identity_updates VALUES(0);
                 CREATE TRIGGER fixture_identity_update AFTER UPDATE ON dsh_host_actions BEGIN UPDATE fixture_identity_updates SET count=count+1; END;",
            ).unwrap();
            let host_before =
                identity_rows(&db, "SELECT rowid,* FROM dsh_host_actions ORDER BY id");
            let related_before = ["runs", "run_actions", "approvals", "inverse_receipts"]
                .map(|table| identity_rows(&db, &format!("SELECT * FROM {table} ORDER BY id")));
            let schema_before = identity_rows(&db, "SELECT type,name,sql FROM sqlite_schema WHERE name IN ('fixture_sdk_status','fixture_identity_update') ORDER BY name");
            assert_eq!(host_action_call_constraints(&db.conn).unwrap().0.len(), 1);
            init_schema(&db).unwrap();
            assert_eq!(
                host_before,
                identity_rows(&db, "SELECT rowid,* FROM dsh_host_actions ORDER BY id")
            );
            assert_eq!(
                related_before,
                ["runs", "run_actions", "approvals", "inverse_receipts"]
                    .map(|table| identity_rows(&db, &format!("SELECT * FROM {table} ORDER BY id")))
            );
            assert_eq!(schema_before,identity_rows(&db, "SELECT type,name,sql FROM sqlite_schema WHERE name IN ('fixture_sdk_status','fixture_identity_update') ORDER BY name"));
            let (legacy, scoped) = host_action_call_constraints(&db.conn).unwrap();
            assert!(legacy.is_empty() && scoped);
            assert_eq!(
                identity_rows(&db, "SELECT count FROM fixture_identity_updates"),
                vec![vec![rusqlite::types::Value::Integer(0)]]
            );
            for expected in stored_records {
                let saved =
                    action_by_call(&db, "saved-session", "saved-sdk", &expected.action.call_id)
                        .unwrap()
                        .unwrap();
                assert_eq!(saved.action.id, expected.action.id);
                assert_eq!(saved.action.request_id, expected.action.request_id);
                assert_eq!(saved.action.run_id, expected.action.run_id);
                assert_eq!(
                    saved.action.plan.as_ref().unwrap().id,
                    expected.action.plan.as_ref().unwrap().id
                );
                assert_eq!(
                    saved.action.result.as_ref().unwrap().receipt_id,
                    expected.action.result.as_ref().unwrap().receipt_id
                );
                assert_eq!(saved.action.status, expected.action.status);
            }
            db.conn
                .execute("UPDATE dsh_host_actions SET updated_at=updated_at", [])
                .unwrap();
            assert_eq!(
                identity_rows(&db, "SELECT count FROM fixture_identity_updates"),
                vec![vec![rusqlite::types::Value::Integer(2)]]
            );
        }
    }

    #[test]
    fn host_action_call_identity_is_exact_to_native_root_sdk_actor_and_call() {
        let db = Database::open_in_memory().unwrap();
        init_schema(&db).unwrap();
        for (session, sdk, suffix) in [
            ("root-a", "sdk-child-a", "a"),
            ("root-a", "sdk-child-b", "b"),
            ("root-b", "sdk-child-a", "other-root"),
        ] {
            let stored = identity_record(session, sdk, "shared-call", suffix, "claimed");
            insert_action(&db, &stored).unwrap();
            let saved = action_by_call(&db, session, sdk, "shared-call")
                .unwrap()
                .unwrap();
            assert_eq!(saved.action.id, stored.action.id);
            assert_eq!(saved.action.sdk_session_id, sdk);
        }
        let duplicate = identity_record(
            "root-a",
            "sdk-child-a",
            "shared-call",
            "different-row-and-request",
            "claimed",
        );
        assert!(insert_action(&db, &duplicate)
            .unwrap_err()
            .contains("already claimed"));
        assert!(action_by_call(&db, "root-a", "unknown-sdk", "shared-call")
            .unwrap()
            .is_none());
        assert_eq!(
            identity_rows(&db, "SELECT count(*) FROM dsh_host_actions"),
            vec![vec![rusqlite::types::Value::Integer(3)]]
        );
    }

    #[tokio::test]
    async fn host_action_cancel_tombstone_does_not_capture_a_sibling_sdk_call() {
        let fixture = fixture(false);
        let mut sibling = identity_record(
            &fixture.session.id,
            "sdk-child-fixture",
            "same-cancel-call",
            "sibling",
            "claimed",
        );
        sibling.action.run_id = None;
        sibling.action.plan = None;
        sibling.action.result = None;
        {
            let db = fixture.agent.db.lock().unwrap();
            insert_action(&db, &sibling).unwrap();
        }
        fixture
            .actions
            .cancel_call("runtime-fixture", "sdk-fixture", "same-cancel-call")
            .unwrap();
        {
            let db = fixture.agent.db.lock().unwrap();
            let cancelled =
                action_by_call(&db, &fixture.session.id, "sdk-fixture", "same-cancel-call")
                    .unwrap()
                    .unwrap();
            assert_eq!(cancelled.action.status, "cancelled");
            assert!(cancelled.action.tool.is_empty());
            assert_ne!(cancelled.action.id, sibling.action.id);
            let untouched = action_by_call(
                &db,
                &fixture.session.id,
                "sdk-child-fixture",
                "same-cancel-call",
            )
            .unwrap()
            .unwrap();
            assert_eq!(
                serde_json::to_value(untouched).unwrap(),
                serde_json::to_value(&sibling).unwrap()
            );
        }
        assert!(fixture
            .actions
            .execute(
                "runtime-fixture",
                "sdk-fixture",
                "same-cancel-call",
                "fs.read",
                json!({"path":"saved.txt"})
            )
            .await
            .unwrap_err()
            .contains("cancelled before"));
        assert!(fixture
            .actions
            .claim(
                "runtime-fixture",
                "sdk-child-fixture",
                "child-stays-disabled",
                "fs.read",
                json!({"path":"saved.txt"})
            )
            .is_err());
    }

    #[test]
    fn host_action_identity_schema_startup_is_idempotent_after_migration() {
        for legacy in [false, true] {
            let db = Database::open_in_memory().unwrap();
            if legacy {
                db.conn.execute_batch(&legacy_identity_schema()).unwrap();
            }
            init_schema(&db).unwrap();
            let stored = identity_record(
                "saved-session",
                "saved-sdk",
                "saved-call",
                "startup",
                "cancelled",
            );
            insert_action(&db, &stored).unwrap();
            let rows = identity_rows(&db, "SELECT rowid,* FROM dsh_host_actions");
            let schema = identity_rows(
                &db,
                "SELECT type,name,tbl_name,rootpage,sql FROM sqlite_schema ORDER BY name",
            );
            let version = identity_rows(&db, "PRAGMA schema_version");
            for _ in 0..3 {
                init_schema(&db).unwrap();
            }
            assert_eq!(
                rows,
                identity_rows(&db, "SELECT rowid,* FROM dsh_host_actions")
            );
            assert_eq!(
                schema,
                identity_rows(
                    &db,
                    "SELECT type,name,tbl_name,rootpage,sql FROM sqlite_schema ORDER BY name"
                )
            );
            assert_eq!(version, identity_rows(&db, "PRAGMA schema_version"));
        }
    }

    #[test]
    fn host_action_identity_migration_rolls_back_an_unreadable_legacy_row() {
        let db = Database::open_in_memory().unwrap();
        db.conn
            .execute_batch(&legacy_identity_schema().replace(
                "record TEXT NOT NULL CHECK(json_valid(record))",
                "record TEXT NOT NULL",
            ))
            .unwrap();
        db.conn.execute("INSERT INTO dsh_host_actions VALUES('saved-action','saved-session','saved-sdk','saved-call','saved-runtime','saved-request','interrupted','{broken legacy JSON',123,456)",[]).unwrap();
        let rows = identity_rows(&db, "SELECT rowid,* FROM dsh_host_actions");
        let schema = identity_rows(
            &db,
            "SELECT type,name,tbl_name,rootpage,sql FROM sqlite_schema ORDER BY name",
        );
        assert!(init_schema(&db).is_err());
        assert_eq!(
            rows,
            identity_rows(&db, "SELECT rowid,* FROM dsh_host_actions")
        );
        assert_eq!(
            schema,
            identity_rows(
                &db,
                "SELECT type,name,tbl_name,rootpage,sql FROM sqlite_schema ORDER BY name"
            )
        );
        assert_eq!(host_action_call_constraints(&db.conn).unwrap().0.len(), 1);
        assert!(db.conn.is_autocommit());
    }

    #[test]
    fn host_action_identity_migration_preserves_unexpected_foreign_key_owners() {
        for reference in ["dsh_host_actions", "DSH_HOST_ACTIONS"] {
            let db = Database::open_in_memory().unwrap();
            db.conn.execute_batch(&legacy_identity_schema()).unwrap();
            let stored = identity_record(
                "saved-session",
                "saved-sdk",
                "saved-call",
                "foreign-key",
                "completed",
            );
            insert_action(&db, &stored).unwrap();
            db.conn.execute_batch(&format!(
                "CREATE TABLE fixture_identity_reference(action_id TEXT NOT NULL REFERENCES {reference}(id) ON DELETE CASCADE);",
            )).unwrap();
            db.conn
                .execute(
                    "INSERT INTO fixture_identity_reference VALUES(?1)",
                    params![stored.action.id],
                )
                .unwrap();
            let rows = identity_rows(&db, "SELECT rowid,* FROM dsh_host_actions");
            let owner = identity_rows(&db, "SELECT rowid,* FROM fixture_identity_reference");
            let schema = identity_rows(
                &db,
                "SELECT type,name,tbl_name,rootpage,sql FROM sqlite_schema ORDER BY name",
            );
            assert!(init_schema(&db).unwrap_err().contains("foreign-key owner"));
            assert_eq!(
                rows,
                identity_rows(&db, "SELECT rowid,* FROM dsh_host_actions")
            );
            assert_eq!(
                owner,
                identity_rows(&db, "SELECT rowid,* FROM fixture_identity_reference")
            );
            assert_eq!(
                schema,
                identity_rows(
                    &db,
                    "SELECT type,name,tbl_name,rootpage,sql FROM sqlite_schema ORDER BY name"
                )
            );
            assert!(db.conn.is_autocommit());
        }
    }

    #[test]
    fn host_action_identity_named_legacy_index_migrates_without_rebuilding_table() {
        let db = Database::open_in_memory().unwrap();
        db.conn
            .execute_batch(&HOST_ACTION_TABLE_SQL.replace(
                "UNIQUE(session_id,sdk_session_id,call_id)",
                "UNIQUE(request_id)",
            ))
            .unwrap();
        db.conn
            .execute_batch(
                "CREATE UNIQUE INDEX fixture_legacy_call ON dsh_host_actions(call_id,session_id)",
            )
            .unwrap();
        let table = identity_rows(
            &db,
            "SELECT sql,rootpage FROM sqlite_schema WHERE name='dsh_host_actions'",
        );
        init_schema(&db).unwrap();
        assert_eq!(
            table,
            identity_rows(
                &db,
                "SELECT sql,rootpage FROM sqlite_schema WHERE name='dsh_host_actions'"
            )
        );
        let (legacy, scoped) = host_action_call_constraints(&db.conn).unwrap();
        assert!(legacy.is_empty() && scoped);
        insert_action(
            &db,
            &identity_record("root", "sdk-a", "same", "a", "claimed"),
        )
        .unwrap();
        insert_action(
            &db,
            &identity_record("root", "sdk-b", "same", "b", "claimed"),
        )
        .unwrap();
    }

    async fn stage_office_metadata(
        fixture: &Fixture,
        claim: &StoredAction,
    ) -> Result<TurnResult, String> {
        fixture
            .agent
            .execute_request(
                "Office fixture",
                "command",
                RequestContext {
                    request_id: Some(claim.action.request_id.clone()),
                    thread_id: Some(claim.action.thread_id.clone()),
                    project_id: claim.action.project_id.clone(),
                    expected_project_root: claim.expected_project_root.clone(),
                    provider_profile_id: Some(claim.action.provider_profile_id.clone()),
                    // Stage inert metadata first: ownership tests must never
                    // require installed Office engines or private preparation.
                    tool_call: Some(json!({"name":"fixture.office_authority_review","args":{}})),
                    ..Default::default()
                },
            )
            .await
    }

    async fn queued_office(
        fixture: &Fixture,
        tool: &str,
        call_id: &str,
    ) -> (StoredAction, Arc<RunContext>, String, Value) {
        let args = json!({"source":"source.docx","destination":"result.pdf","format":"pdf"});
        let (claim, fresh) = fixture
            .actions
            .claim(
                "runtime-fixture",
                "sdk-fixture",
                call_id,
                tool,
                args.clone(),
            )
            .unwrap();
        assert!(fresh);
        // Production enters AgentCore beneath the retained drive owner. This
        // direct helper must retain the same native admission during its inert
        // metadata review instead of bypassing the fail-closed front door.
        let work = fixture
            .actions
            .claim_foreground_work(&claim, "fixture-review")
            .unwrap();
        let turn = stage_office_metadata(fixture, &claim).await;
        work.finish().unwrap();
        let turn = turn.unwrap();
        let run_id = turn.run_id.as_ref().unwrap();
        let context = fixture
            .agent
            .runs
            .lock()
            .unwrap()
            .get(run_id)
            .unwrap()
            .clone();
        let native_action_id = {
            let mut staged = context.staged.lock().unwrap();
            assert_eq!(staged.len(), 1);
            assert_eq!(staged[0].definition.name, "fixture.office_authority_review");
            staged[0].definition = fixture.agent.tools.get(tool).unwrap().clone();
            staged[0].args = args.clone();
            staged[0].id.clone()
        };
        // Only this isolated fixture is rewritten. The durable run and request
        // ownership stay unchanged, and the queued Office action has not run.
        let changed = fixture
            .agent
            .db
            .lock()
            .unwrap()
            .conn
            .execute(
                "UPDATE run_actions SET tool_name=?1,args=?2 WHERE id=?3 AND run_id=?4
                 AND tool_name='fixture.office_authority_review' AND args='{}'
                 AND tier='Red' AND status='queued' AND reconcile_required=0",
                params![tool, args.to_string(), native_action_id, run_id],
            )
            .unwrap();
        assert_eq!(changed, 1);
        assert_eq!(turn.pending_plan.as_ref().unwrap().tier, RiskTier::Red);
        // Deliberately do not record_turn/refresh: run_id remains absent in the
        // Harness claim while the unique request already owns a durable run.
        assert!(fixture
            .actions
            .read(&claim.action.id)
            .unwrap()
            .action
            .run_id
            .is_none());
        (claim, context, native_action_id, args)
    }

    #[tokio::test]
    async fn foreground_invocation_requires_registration_and_process_rejects_terminal_run() {
        let fixture = fixture_with_office(false, true);
        let (unregistered, fresh) = fixture
            .actions
            .claim(
                "runtime-fixture",
                "sdk-fixture",
                "foreground-unregistered",
                "office.convert",
                json!({"source":"source.docx","destination":"result.pdf","format":"pdf"}),
            )
            .unwrap();
        assert!(fresh);
        // Both invocation and process admission use the same exact-context
        // validation. The invocation front door now rejects this before a
        // direct fixture can stage a known, unregistered native request.
        let error = stage_office_metadata(&fixture, &unregistered)
            .await
            .err()
            .unwrap();
        assert!(error.contains("no retained foreground admission owner"));
        let (claim, context, _, _) =
            queued_office(&fixture, "office.convert", "foreground-owner").await;
        let task = fixture
            .actions
            .claim_foreground_work(&claim, "fixture")
            .unwrap();
        let process = foreground::process_admission(&context).unwrap().unwrap();
        process.with_spawn_admission(|| Ok(())).unwrap();
        process.finish().unwrap();
        fixture
            .agent
            .db
            .lock()
            .unwrap()
            .conn
            .execute(
                "UPDATE runs SET status='completed' WHERE id=?1",
                params![context.run.id],
            )
            .unwrap();
        assert!(foreground::process_admission(&context)
            .err()
            .unwrap()
            .contains("terminal native run"));
        task.finish().unwrap();
    }

    #[tokio::test]
    async fn foreground_process_database_identity_cannot_be_replaced_by_identical_claim() {
        let fixture = fixture_with_office(false, true);
        let (claim, fresh) = fixture
            .actions
            .claim(
                "runtime-fixture",
                "sdk-fixture",
                "foreground-database-unregistered",
                "office.convert",
                json!({"source":"source.docx","destination":"result.pdf","format":"pdf"}),
            )
            .unwrap();
        assert!(fresh);
        let foreign_db = Arc::new(Mutex::new(Database::open_in_memory().unwrap()));
        let foreign_registry = foreground::Registry::default();
        foreign_registry
            .activate(
                &foreign_db,
                &claim.action.runtime_id,
                &claim.runtime_generation,
            )
            .unwrap();
        let foreign = foreign_registry
            .admit(&foreign_db, &claim, "foreign-fixture")
            .unwrap();
        assert!(stage_office_metadata(&fixture, &claim)
            .await
            .err()
            .unwrap()
            .contains("no retained foreground admission owner"));
        let (claim, context, _, _) =
            queued_office(&fixture, "office.convert", "foreground-database").await;
        let native = fixture
            .actions
            .claim_foreground_work(&claim, "fixture")
            .unwrap();
        foreground::process_admission(&context)
            .unwrap()
            .unwrap()
            .finish()
            .unwrap();
        native.finish().unwrap();
        foreign.finish().unwrap();
    }

    #[test]
    fn foreground_claim_completes_without_relocking_its_database_and_keeps_goal_fence() {
        let (completed, completion) = std::sync::mpsc::channel();
        // The worker owns every Fixture/Registry/DB handle. If registration
        // deadlocks, the deadline fails this test without dropping a fixture
        // on the waiting test thread and blocking its own timeout path.
        let worker = std::thread::spawn(move || {
            let outcome = (|| -> Result<(), String> {
                for stale_goal_call in [false, true] {
                    let fixture = fixture(false);
                    let (claim, fresh) = fixture.actions.claim(
                        "runtime-fixture",
                        "sdk-fixture",
                        "foreground-borrowed-database",
                        "fs.read",
                        json!({"path":"fixture.txt"}),
                    )?;
                    if !fresh {
                        return Err("The bounded foreground fixture reused an action".into());
                    }
                    if stale_goal_call {
                        let db = fixture.agent.db.lock().map_err(|error| error.to_string())?;
                        // Real goal-call schema, deliberately without an
                        // occupied owner: an old mapping must never authorize
                        // later native work after its exact goal is gone.
                        db.conn.execute(
                            "INSERT INTO dsh_goal_calls(runtime_id,runtime_generation,sdk_session_id,call_id,run_id) VALUES(?1,?2,?3,?4,'missing-old-goal')",
                            params![claim.action.runtime_id, claim.runtime_generation,
                                claim.action.sdk_session_id, claim.action.call_id],
                        ).map_err(|error| error.to_string())?;
                    }
                    match fixture.actions.claim_foreground_work(&claim, "bounded-fixture") {
                        Ok(work) if !stale_goal_call => {
                            work.with_spawn_admission(|| Ok(()))?;
                            work.finish()?;
                        }
                        Ok(work) => {
                            work.finish()?;
                            return Err("A stale goal-call mapping bypassed foreground admission".into());
                        }
                        Err(error) if stale_goal_call && error.contains("exact goal owner") => {}
                        Err(error) => return Err(error),
                    }
                    fixture.actions.foreground.session_settled(
                        &claim.action.runtime_id,
                        &claim.runtime_generation,
                        &claim.action.session_id,
                    )?;
                    // Completion is published only after Drop can deactivate
                    // this exact host and clean up its private fixture root.
                    drop(fixture);
                }
                Ok(())
            })();
            let _ = completed.send(outcome);
        });
        let outcome = completion.recv_timeout(Duration::from_secs(5)).expect(
            "Foreground claim failed its bounded completion; the worker owns all fixture cleanup",
        );
        worker.join().expect("Foreground claim worker panicked");
        outcome.expect("Foreground claim or stale-goal fence failed");
    }
    #[test]
    fn foreground_execution_monitor_revokes_terminal_and_unreadable_claims() {
        for missing in [false, true] {
            let fixture = fixture(false);
            let (mut claim, fresh) = fixture
                .actions
                .claim(
                    "runtime-fixture",
                    "sdk-fixture",
                    "foreground-monitor",
                    "fs.read",
                    json!({"path":"fixture.txt"}),
                )
                .unwrap();
            assert!(fresh);
            let work = fixture
                .actions
                .claim_foreground_work(&claim, "fixture")
                .unwrap();
            {
                let db = fixture.agent.db.lock().unwrap();
                if missing {
                    db.conn
                        .execute(
                            "DELETE FROM dsh_host_actions WHERE id=?1",
                            params![claim.action.id],
                        )
                        .unwrap();
                } else {
                    claim.action.status = "completed".into();
                    write_action(&db, &claim).unwrap();
                }
            }
            assert!(fixture
                .actions
                .monitor_foreground_execution(&claim)
                .is_err());
            assert!(work.is_cancelled());
            assert!(work.with_spawn_admission(|| Ok(())).is_err());
            work.finish().unwrap();
        }
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn foreground_project_command_dropped_waiters_join_descendant_before_cleanup() {
        use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
        use windows::Win32::{
            Foundation::{HANDLE, WAIT_OBJECT_0},
            System::Threading::{OpenProcess, WaitForSingleObject, PROCESS_SYNCHRONIZE},
        };

        let fixture = fixture(false);
        let marker = fixture.root.join("foreground-descendant.pid");
        let escaped = marker.to_string_lossy().replace('\'', "''");
        let command = format!(
            "$child = Start-Process -FilePath (Join-Path $PSHOME 'powershell.exe') -ArgumentList '-NoProfile','-NonInteractive','-Command','Start-Sleep -Seconds 120' -WindowStyle Hidden -PassThru; [IO.File]::WriteAllText('{escaped}', ([string]$PID + ',' + [string]$child.Id)); Start-Sleep -Seconds 120"
        );
        let actions = fixture.actions.clone();
        let callback = tokio::spawn(async move {
            actions
                .execute(
                    "runtime-fixture",
                    "sdk-fixture",
                    "foreground-descendant",
                    "project.command",
                    json!({"command":command}),
                )
                .await
        });
        let action = preview(&fixture).await;
        let plan = action.plan.as_ref().unwrap();
        assert_eq!(plan.tier, RiskTier::Red);
        let stored = fixture.actions.read(&action.id).unwrap();
        let scope = fixture
            .actions
            .foreground_cleanup_scope("runtime-fixture", &stored.runtime_generation)
            .unwrap();
        let actions = fixture.actions.clone();
        let action_id = action.id.clone();
        let plan_id = plan.id.clone();
        let confirmation = tokio::spawn(async move {
            actions
                .confirm(
                    "runtime-fixture",
                    "session-fixture",
                    Some("project-fixture"),
                    &action_id,
                    &plan_id,
                    true,
                )
                .await
        });
        tokio::time::timeout(Duration::from_secs(15), async {
            while !marker.is_file() {
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        })
        .await
        .unwrap();
        let pids = std::fs::read_to_string(&marker)
            .unwrap()
            .split(',')
            .map(|pid| pid.parse::<u32>().unwrap())
            .collect::<Vec<_>>();
        assert_eq!(pids.len(), 2);
        let handles = pids
            .into_iter()
            .map(|pid| {
                let handle = unsafe { OpenProcess(PROCESS_SYNCHRONIZE, false, pid) }.unwrap();
                unsafe { OwnedHandle::from_raw_handle(handle.0) }
            })
            .collect::<Vec<_>>();
        let run_id = action.run_id.as_ref().unwrap();
        let context = fixture.agent.runs.lock().unwrap()[run_id].clone();
        // Hold an independently admitted process obligation so a terminal row
        // and joined real descendants still cannot bypass the exact barrier.
        let process = foreground::process_admission(&context).unwrap().unwrap();
        confirmation.abort();
        callback.abort();
        assert!(confirmation.await.unwrap_err().is_cancelled());
        assert!(callback.await.unwrap_err().is_cancelled());
        tokio::task::yield_now().await;
        for handle in &handles {
            assert_ne!(
                unsafe { WaitForSingleObject(HANDLE(handle.as_raw_handle()), 0) },
                WAIT_OBJECT_0,
                "Dropping a callback must leave the retained confirmation owning its process"
            );
        }
        fixture.actions.deactivate("runtime-fixture").unwrap();
        assert!(process.is_cancelled());
        tokio::time::timeout(Duration::from_secs(15), async {
            while handles.iter().any(|handle| {
                (unsafe { WaitForSingleObject(HANDLE(handle.as_raw_handle()), 0) }) != WAIT_OBJECT_0
            }) {
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        })
        .await
        .unwrap();
        assert!(fixture
            .actions
            .foreground_wait_cleanup_settled(&scope, Duration::from_millis(1))
            .await
            .is_err());
        process.finish().unwrap();
        fixture
            .actions
            .foreground_wait_cleanup_settled(&scope, Duration::from_secs(15))
            .await
            .unwrap();
        assert!(fixture.actions.read(&action.id).unwrap().action.terminal());
        for handle in &handles {
            assert_eq!(
                unsafe { WaitForSingleObject(HANDLE(handle.as_raw_handle()), 0) },
                WAIT_OBJECT_0
            );
        }
    }

    #[tokio::test]
    async fn foreground_process_rejects_changed_claim_run_and_missing_registered_claim() {
        let fixture = fixture_with_office(false, true);
        let (claim, context, _, _) =
            queued_office(&fixture, "office.convert", "foreground-identity").await;
        let task = fixture
            .actions
            .claim_foreground_work(&claim, "fixture")
            .unwrap();
        {
            let db = fixture.agent.db.lock().unwrap();
            let mut changed = claim.clone();
            changed.action.args = json!({"changed":true});
            write_action(&db, &changed).unwrap();
        }
        assert!(foreground::process_admission(&context)
            .err()
            .unwrap()
            .contains("durable claim changed"));
        {
            let db = fixture.agent.db.lock().unwrap();
            write_action(&db, &claim).unwrap();
            db.conn
                .execute(
                    "UPDATE runs SET request_id=NULL WHERE id=?1",
                    params![context.run.id],
                )
                .unwrap();
            let mut replacement = context.run.clone();
            replacement.id = uuid::Uuid::now_v7().to_string();
            db.create_run(&replacement).unwrap();
        }
        assert!(foreground::process_admission(&context)
            .err()
            .unwrap()
            .contains("exact native run and database"));
        fixture
            .agent
            .db
            .lock()
            .unwrap()
            .conn
            .execute(
                "DELETE FROM dsh_host_actions WHERE request_id=?1",
                params![claim.action.request_id],
            )
            .unwrap();
        assert!(foreground::process_admission(&context)
            .err()
            .unwrap()
            .contains("lost its durable action claim"));
        task.finish().unwrap();
    }

    #[tokio::test]
    async fn foreground_process_unrelated_native_run_can_use_non_harness_path() {
        let fixture = fixture_with_office(false, true);
        let (claim, fresh) = fixture
            .actions
            .claim(
                "runtime-fixture",
                "sdk-fixture",
                "foreground-unrelated",
                "office.convert",
                json!({"source":"source.docx","destination":"result.pdf","format":"pdf"}),
            )
            .unwrap();
        assert!(fresh);
        // This run was never registered as Harness-owned native work. Removing
        // its fixture claim before staging keeps it on the non-Harness path.
        fixture
            .agent
            .db
            .lock()
            .unwrap()
            .conn
            .execute(
                "DELETE FROM dsh_host_actions WHERE request_id=?1",
                params![claim.action.request_id],
            )
            .unwrap();
        let turn = stage_office_metadata(&fixture, &claim).await.unwrap();
        let context = fixture
            .agent
            .runs
            .lock()
            .unwrap()
            .get(turn.run_id.as_ref().unwrap())
            .unwrap()
            .clone();
        assert!(foreground::process_admission(&context).unwrap().is_none());
    }

    struct SettledOffice {
        claim: StoredAction,
        context: Arc<RunContext>,
        native_id: String,
        receipt: String,
        result: ToolExecutionResult,
        path: PathBuf,
        hash: String,
    }

    async fn settled_office(fixture: &Fixture, call_id: &str) -> SettledOffice {
        use crate::memory::inverses::OfficeWriteInverse;
        use crate::memory::runs::RunStatus;
        use sha2::{Digest, Sha256};
        let (claim, context, native_id, args) =
            queued_office(fixture, "office.convert", call_id).await;
        let path = fixture.root.canonicalize().unwrap().join("result.pdf");
        let bytes = b"%PDF-1.7\nowned-reviewed-snapshot";
        let hash = format!("{:x}", Sha256::digest(bytes));
        let receipt = {
            let db = fixture.agent.db.lock().unwrap();
            db.run_event(
                &context.run.id,
                None,
                RunStatus::Running,
                json!({"fixture":"publication"}),
            )
            .unwrap();
            db.action_status(&native_id, "running", None).unwrap();
            let receipt = db
                .prepare_office_write_inverse(OfficeWriteInverse {
                    run_id: &context.run.id,
                    action_id: &native_id,
                    tool: "office.convert",
                    args: &args,
                    path: &path,
                    before: None,
                    after: bytes,
                })
                .unwrap();
            std::fs::write(&path, bytes).unwrap();
            db.finish_office_write_inverse(
                &context.run.id,
                &native_id,
                "office.convert",
                &args,
                &receipt,
                bytes,
            )
            .unwrap();
            receipt
        };
        let result = ToolExecutionResult {
            receipt_id: Some(receipt.clone()),
            undoable: true,
            tool_name: "office.convert".into(),
            output: json!({"kind":"officePublication","actionId":native_id,"tool":"office.convert",
                "owner":{"runId":context.run.id},"destination":args["destination"],"publishedPath":path,
                "receiptId":receipt,"published":true,"verified":true,"bytes":bytes.len(),"sha256":hash,
                "output":{"bytes":bytes.len(),"sha256":hash,"mediaType":"application/pdf"}}),
            duration_ms: 1,
            tier: RiskTier::Red,
            allowed: true,
            args: args.clone(),
        };
        crate::dsh_office_settlement::settle(
            &context,
            &native_id,
            "office.convert",
            &args,
            &result,
        )
        .unwrap();
        SettledOffice {
            claim,
            context,
            native_id,
            receipt,
            result,
            path,
            hash,
        }
    }

    #[tokio::test]
    async fn office_completed_preview_is_an_owned_receipt_snapshot_after_stop_and_undo() {
        use crate::memory::runs::RunStatus;
        let fixture = fixture_with_office(false, true);
        let SettledOffice {
            claim,
            context,
            receipt,
            result,
            path,
            hash,
            ..
        } = settled_office(&fixture, "preview-complete").await;
        let bytes = b"%PDF-1.7\nowned-reviewed-snapshot";
        fixture
            .agent
            .db
            .lock()
            .unwrap()
            .run_event(
                &context.run.id,
                None,
                RunStatus::Completed,
                json!({"fixture":"complete"}),
            )
            .unwrap();
        fixture.agent.runs.lock().unwrap().remove(&context.run.id);
        fixture
            .actions
            .record_turn(
                &claim.action.id,
                TurnResult {
                    run_id: Some(context.run.id.clone()),
                    say: String::new(),
                    show: "Saved reviewed PDF".into(),
                    pending_plan: None,
                    tool_calls: vec![result],
                    latency_ms: 0,
                    ttft_ms: 0,
                    tokens: 0,
                },
            )
            .unwrap();
        fixture.actions.deactivate("runtime-fixture").unwrap();
        let preview = serde_json::to_value(
            fixture
                .actions
                .office_preview("session-fixture", Some("project-fixture"), &claim.action.id)
                .unwrap(),
        )
        .unwrap();
        assert_eq!(preview["stage"], "published");
        assert_eq!(preview["sha256"], hash);
        assert_eq!(preview["destination"], path.to_string_lossy().as_ref());
        // The preview reads the saved reviewed bytes, never arbitrary current
        // destination bytes. Current-file conflict handling belongs to Undo.
        std::fs::write(&path, b"changed externally").unwrap();
        let retained = serde_json::to_value(
            fixture
                .actions
                .office_preview("session-fixture", Some("project-fixture"), &claim.action.id)
                .unwrap(),
        )
        .unwrap();
        assert_eq!(retained["base64"], preview["base64"]);
        assert!(fixture
            .actions
            .undo(
                "session-fixture",
                Some("project-fixture"),
                &claim.action.id,
                &receipt
            )
            .is_err());
        std::fs::write(&path, bytes).unwrap();
        fixture
            .actions
            .undo(
                "session-fixture",
                Some("project-fixture"),
                &claim.action.id,
                &receipt,
            )
            .unwrap();
        assert!(!path.exists());
        let undone = serde_json::to_value(
            fixture
                .actions
                .office_preview("session-fixture", Some("project-fixture"), &claim.action.id)
                .unwrap(),
        )
        .unwrap();
        assert_eq!(undone["stage"], "undone");
        assert_eq!(undone["base64"], preview["base64"]);
        assert!(fixture
            .actions
            .office_preview("session-fixture", None, &claim.action.id)
            .is_err());
        fixture
            .agent
            .db
            .lock()
            .unwrap()
            .conn
            .execute(
                "UPDATE inverse_receipts SET after_bytes=?1 WHERE id=?2",
                params![b"tampered".as_slice(), receipt],
            )
            .unwrap();
        assert!(fixture
            .actions
            .office_preview("session-fixture", Some("project-fixture"), &claim.action.id)
            .is_err());
    }

    #[tokio::test]
    async fn office_settled_preview_prefers_receipt_after_slot_consumption_while_run_continues() {
        let fixture = fixture_with_office(false, true);
        let settled = settled_office(&fixture, "preview-continued").await;
        assert!(fixture
            .agent
            .runs
            .lock()
            .unwrap()
            .contains_key(&settled.context.run.id));
        // No retained publication remains after its single-use slot is consumed.
        // The completed native journal, not that slot, owns the reviewed snapshot.
        assert!(crate::dsh_office_actions::read_preview(
            &settled.context,
            &settled.native_id,
            "office.convert",
            &settled.result.args,
        )
        .is_err());
        let before =
            serde_json::to_value(fixture.actions.read(&settled.claim.action.id).unwrap()).unwrap();
        let preview = serde_json::to_value(
            fixture
                .actions
                .office_preview(
                    "session-fixture",
                    Some("project-fixture"),
                    &settled.claim.action.id,
                )
                .unwrap(),
        )
        .unwrap();
        assert_eq!(preview["stage"], "published");
        assert_eq!(preview["sha256"], settled.hash);
        assert_eq!(
            preview["destination"],
            settled.path.to_string_lossy().as_ref()
        );
        let after =
            serde_json::to_value(fixture.actions.read(&settled.claim.action.id).unwrap()).unwrap();
        assert_eq!(
            before, after,
            "Preview must not complete the Harness callback"
        );
        assert!(
            fixture
                .actions
                .undo(
                    "session-fixture",
                    Some("project-fixture"),
                    &settled.claim.action.id,
                    &settled.receipt,
                )
                .is_err(),
            "Read-only preview must not relax run-level undo authority"
        );
    }

    #[tokio::test]
    async fn office_settled_preview_survives_later_failed_cancelled_or_interrupted_run_work() {
        for status in ["failed", "cancelled", "interrupted"] {
            let fixture = fixture_with_office(false, true);
            let settled = settled_office(&fixture, &format!("preview-later-{status}")).await;
            {
                let db = fixture.agent.db.lock().unwrap();
                let later = db
                    .plan_action(
                        &settled.context.run.id,
                        "fs.write",
                        &json!({"path":"later.txt","content":"later work"}),
                        "Red",
                    )
                    .unwrap();
                db.action_status(&later, "running", None).unwrap();
                match status {
                    "failed" => {
                        db.fail_run_records(
                            &settled.context.run.id,
                            false,
                            json!({"error":"A later step failed"}),
                        )
                        .unwrap();
                    }
                    "cancelled" => {
                        db.cancel_run_records(&settled.context.run.id).unwrap();
                    }
                    _ => {
                        assert_eq!(db.recover_unfinished_runs().unwrap(), 1);
                    }
                }
            }
            settled
                .context
                .cancelled
                .store(true, std::sync::atomic::Ordering::Release);
            fixture
                .agent
                .runs
                .lock()
                .unwrap()
                .remove(&settled.context.run.id);
            let projected = fixture.actions.refresh(&settled.claim.action.id).unwrap();
            assert_eq!(projected.action.status, status);
            assert!(projected.action.result.is_none());
            let preview = serde_json::to_value(
                fixture
                    .actions
                    .office_preview(
                        "session-fixture",
                        Some("project-fixture"),
                        &settled.claim.action.id,
                    )
                    .unwrap(),
            )
            .unwrap();
            assert_eq!(preview["stage"], "published");
            assert_eq!(preview["sha256"], settled.hash);
            let native: (String, bool) = fixture
                .agent
                .db
                .lock()
                .unwrap()
                .conn
                .query_row(
                    "SELECT status,reconcile_required FROM run_actions WHERE id=?1",
                    params![settled.native_id],
                    |row| Ok((row.get(0)?, row.get(1)?)),
                )
                .unwrap();
            assert_eq!(native, ("completed".into(), false));
            assert!(
                fixture
                    .actions
                    .undo(
                        "session-fixture",
                        Some("project-fixture"),
                        &settled.claim.action.id,
                        &settled.receipt,
                    )
                    .is_err(),
                "{status} must retain existing undo refusal"
            );
        }
    }

    #[tokio::test]
    async fn office_settled_preview_refuses_conflicting_callback_and_uncertain_native_evidence() {
        for conflict in [
            "refused",
            "failed-result",
            "different-result",
            "native-reconcile",
            "receipt-reconcile",
        ] {
            let fixture = fixture_with_office(false, true);
            let settled = settled_office(&fixture, &format!("preview-conflict-{conflict}")).await;
            let db = fixture.agent.db.lock().unwrap();
            match conflict {
                "native-reconcile" => {
                    db.conn
                        .execute(
                            "UPDATE run_actions SET reconcile_required=1 WHERE id=?1",
                            params![settled.native_id],
                        )
                        .unwrap();
                }
                "receipt-reconcile" => {
                    db.conn
                        .execute(
                            "UPDATE inverse_receipts SET status='reconcile_required' WHERE id=?1",
                            params![settled.receipt],
                        )
                        .unwrap();
                }
                _ => {
                    let mut stored = action_by_id(&db, &settled.claim.action.id)
                        .unwrap()
                        .unwrap();
                    if conflict == "refused" {
                        stored.action.status = "refused".into();
                    } else {
                        let mut result = settled.result.clone();
                        if conflict == "failed-result" {
                            result.allowed = false;
                        } else {
                            result.output["publishedPath"] = json!("different-path");
                        }
                        stored.action.result = Some(result);
                    }
                    write_action(&db, &stored).unwrap();
                }
            }
            drop(db);
            assert!(
                fixture
                    .actions
                    .office_preview(
                        "session-fixture",
                        Some("project-fixture"),
                        &settled.claim.action.id,
                    )
                    .is_err(),
                "{conflict}"
            );
        }
    }

    #[tokio::test]
    async fn office_preview_refuses_uncaptured_pending_output_and_foreign_actions() {
        let fixture = fixture_with_office(false, true);
        let (claim, context, _, _) =
            queued_office(&fixture, "office.convert", "preview-pending").await;
        assert!(fixture
            .actions
            .office_preview("session-fixture", Some("project-fixture"), &claim.action.id)
            .is_err());
        assert!(fixture
            .actions
            .office_preview("other-session", Some("project-fixture"), &claim.action.id)
            .is_err());
        assert!(fixture
            .actions
            .office_preview(
                "session-fixture",
                Some("project-fixture"),
                "C:\\private\\output.pdf"
            )
            .is_err());
        fixture.agent.cancel_run(&context.run.id).unwrap();
        assert!(fixture
            .actions
            .office_preview("session-fixture", Some("project-fixture"), &claim.action.id)
            .is_err());
    }

    fn bound_office_owner(context: &RunContext, binding: &OfficeBinding) -> OfficeOwner {
        OfficeOwner {
            run_id: context.run.id.clone(),
            request_id: context.run.request_id.clone(),
            thread_id: context.run.thread_id.clone(),
            project_id: binding.project_id.clone(),
            root: binding.root.clone(),
            runtime_id: binding.runtime_id.clone(),
            runtime_generation: binding.runtime_generation.clone(),
            session_id: binding.session_id.clone(),
            sdk_session_id: binding.sdk_session_id.clone(),
            provider_profile_id: binding.provider_profile_id.clone(),
            provider_fingerprint: binding.provider_fingerprint.clone(),
        }
    }

    async fn preview(fixture: &Fixture) -> DshHostAction {
        for _ in 0..150 {
            let actions = fixture
                .actions
                .list(&fixture.session.id, fixture.session.project_id.as_deref())
                .unwrap();
            if let Some(action) = actions
                .into_iter()
                .find(|action| action.status == "awaiting_review")
            {
                return action;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        panic!("Native reviewed action did not produce a preview");
    }

    fn start_write(
        fixture: &Fixture,
        call: &str,
        content: &str,
    ) -> tokio::task::JoinHandle<Result<Value, String>> {
        let actions = fixture.actions.clone();
        let call = call.to_owned();
        let content = content.to_owned();
        tokio::spawn(async move {
            actions
                .execute(
                    "runtime-fixture",
                    "sdk-fixture",
                    &call,
                    "fs.write",
                    json!({"path":"scratch.txt","content":content}),
                )
                .await
        })
    }

    async fn confirmed_write(fixture: &Fixture, call: &str, content: &str) -> DshHostAction {
        let callback = start_write(fixture, call, content);
        let action = preview(fixture).await;
        let completed = fixture
            .actions
            .confirm(
                "runtime-fixture",
                &fixture.session.id,
                fixture.session.project_id.as_deref(),
                &action.id,
                &action.plan.as_ref().unwrap().id,
                false,
            )
            .await
            .unwrap();
        assert_eq!(callback.await.unwrap().unwrap()["actionId"], completed.id);
        completed
    }

    #[tokio::test]
    async fn real_write_waits_for_preview_confirm_readback_receipt_and_exact_undo() {
        let fixture = fixture(false);
        let path = fixture.root.join("scratch.txt");
        std::fs::write(&path, "before\n").unwrap();
        let callback = start_write(&fixture, "write-1", "after\n");
        let action = preview(&fixture).await;
        assert!(
            !callback.is_finished(),
            "A staged preview must not complete its callback"
        );
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "before\n");
        let plan = action.plan.as_ref().unwrap();
        assert!(plan.diff.as_ref().unwrap().contains("-before"));
        assert!(plan.diff.as_ref().unwrap().contains("+after"));
        let complete = fixture
            .actions
            .confirm(
                "runtime-fixture",
                &fixture.session.id,
                fixture.session.project_id.as_deref(),
                &action.id,
                &plan.id,
                false,
            )
            .await
            .unwrap();
        assert_eq!(complete.status, "completed");
        assert_eq!(complete.plan.as_ref().unwrap().status, "done");
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "after\n");
        let output = callback.await.unwrap().unwrap();
        assert_eq!(output["result"]["tool_name"], "fs.write");
        assert_eq!(output["result"]["output"]["bytes"], 6);
        assert_eq!(output["actionId"], action.id);
        let result = complete.result.unwrap();
        assert!(result.undoable);
        let receipt = result.receipt_id.unwrap();
        let replay = fixture
            .actions
            .execute(
                "runtime-fixture",
                "sdk-fixture",
                "write-1",
                "fs_write",
                json!({"content":"after\n","path":"scratch.txt"}),
            )
            .await
            .unwrap();
        assert_eq!(output, replay);
        assert!(fixture
            .actions
            .execute(
                "runtime-fixture",
                "sdk-fixture",
                "write-1",
                "fs.write",
                json!({"content":"different\n","path":"scratch.txt"})
            )
            .await
            .unwrap_err()
            .contains("changed arguments"));
        {
            let db = fixture.agent.db.lock().unwrap();
            let count: i64 = db
                .conn
                .query_row(
                    "SELECT COUNT(*) FROM runs WHERE request_id=?1",
                    params![action.request_id],
                    |row| row.get(0),
                )
                .unwrap();
            assert_eq!(count, 1);
            assert_eq!(
                db.valid_inverse(complete.run_id.as_deref().unwrap())
                    .unwrap(),
                Some(receipt.clone())
            );
            db.undo_receipt(Some(&receipt)).unwrap();
            assert!(db.undo_receipt(Some(&receipt)).is_err());
        }
        assert_eq!(std::fs::read_to_string(path).unwrap(), "before\n");
    }

    #[tokio::test]
    async fn green_read_returns_full_native_result_without_model_or_review() {
        let fixture = fixture(false);
        std::fs::write(fixture.root.join("read.txt"), "green-native-output\n").unwrap();
        let result = fixture
            .actions
            .execute(
                "runtime-fixture",
                "sdk-fixture",
                "read-1",
                "fs.read",
                json!({"path":"read.txt"}),
            )
            .await
            .unwrap();
        assert_eq!(result["result"]["tool_name"], "fs.read");
        assert_eq!(result["result"]["allowed"], true);
        assert!(result["result"]["output"]
            .to_string()
            .contains("green-native-output"));
        assert_eq!(result["result"]["args"], json!({"path":"read.txt"}));
        let tools = fixture
            .actions
            .tools("runtime-fixture", "sdk-fixture")
            .unwrap();
        for name in [
            "mcp.call",
            "workspace.save",
            "project.command",
            "browser.interact",
            "clipboard.get",
        ] {
            assert!(
                tools.iter().any(|tool| tool.name == name),
                "Missing real native capability {name}"
            );
        }
    }

    #[tokio::test]
    async fn media_probe_resolves_relative_paths_in_project_and_personal_sessions() {
        for personal in [false, true] {
            let fixture = fixture(personal);
            let content = b"native metadata\n";
            std::fs::write(fixture.root.join("media-fixture.txt"), content).unwrap();
            let result = fixture
                .actions
                .execute(
                    "runtime-fixture",
                    "sdk-fixture",
                    "media-relative",
                    "media.probe",
                    json!({"path":"media-fixture.txt"}),
                )
                .await
                .unwrap();
            assert_eq!(result["result"]["tool_name"], "media.probe");
            assert_eq!(result["result"]["allowed"], true);
            assert_eq!(
                result["result"]["output"]["probe"]["file_name"],
                "media-fixture.txt"
            );
            assert_eq!(
                result["result"]["output"]["probe"]["file_size_bytes"],
                content.len()
            );
            let target = result["result"]["args"]["path"].as_str().unwrap();
            assert!(Path::new(target).is_absolute());
            assert_eq!(std::fs::read(target).unwrap(), content);
        }
    }

    #[tokio::test]
    async fn concurrent_duplicate_callbacks_share_one_native_run_and_result() {
        let fixture = fixture(false);
        let first = start_write(&fixture, "duplicate", "one-write");
        let second = start_write(&fixture, "duplicate", "one-write");
        let action = preview(&fixture).await;
        fixture
            .actions
            .confirm(
                "runtime-fixture",
                &fixture.session.id,
                fixture.session.project_id.as_deref(),
                &action.id,
                &action.plan.as_ref().unwrap().id,
                false,
            )
            .await
            .unwrap();
        assert_eq!(
            first.await.unwrap().unwrap(),
            second.await.unwrap().unwrap()
        );
        let actions = fixture
            .actions
            .list(&fixture.session.id, fixture.session.project_id.as_deref())
            .unwrap();
        assert_eq!(actions.len(), 1);
    }

    #[tokio::test]
    async fn cancelled_call_is_tombstoned_before_native_registration() {
        let fixture = fixture(false);
        let (claim, fresh) = fixture
            .actions
            .claim(
                "runtime-fixture",
                "sdk-fixture",
                "cancel-before-run",
                "fs.write",
                json!({"path":"scratch.txt","content":"must not appear"}),
            )
            .unwrap();
        assert!(fresh);
        fixture
            .actions
            .cancel_call("runtime-fixture", "sdk-fixture", "cancel-before-run")
            .unwrap();
        fixture.actions.drive(claim.clone()).await.unwrap();
        let late = fixture.agent.execute_request("Late registration", "command", RequestContext {
            request_id: Some(claim.action.request_id.clone()),
            tool_call: Some(json!({"name":"fs.write","args":{"path":fixture.root.join("scratch.txt"),"content":"must not appear"}})),
            ..Default::default()
        }).await.unwrap_err();
        assert!(late.contains("cancelled before execution"));
        assert!(!fixture.root.join("scratch.txt").exists());
        assert!(fixture
            .agent
            .db
            .lock()
            .unwrap()
            .request_run(&claim.action.request_id)
            .unwrap()
            .is_none());
        fixture
            .actions
            .cancel_call("runtime-fixture", "sdk-fixture", "cancel-before-execute")
            .unwrap();
        assert!(fixture
            .actions
            .execute(
                "runtime-fixture",
                "sdk-fixture",
                "cancel-before-execute",
                "fs.write",
                json!({"path":"scratch.txt","content":"late"})
            )
            .await
            .unwrap_err()
            .contains("cancelled before"));
    }

    #[tokio::test]
    async fn failed_terminal_persistence_still_cancels_native_registration_and_wakes_waiter() {
        let fixture = fixture(false);
        let (claim, fresh) = fixture
            .actions
            .claim(
                "runtime-fixture",
                "sdk-fixture",
                "cancel-failed-save",
                "fs.write",
                json!({"path":"scratch.txt","content":"must not appear"}),
            )
            .unwrap();
        assert!(fresh);
        fixture
            .agent
            .db
            .lock()
            .unwrap()
            .conn
            .execute_batch(
                "CREATE TRIGGER fixture_reject_terminal BEFORE UPDATE ON dsh_host_actions
                 WHEN NEW.status IN ('cancelled','failed','interrupted','refused')
                 BEGIN SELECT RAISE(ABORT, 'fixture terminal write failed'); END;",
            )
            .unwrap();
        assert!(fixture
            .actions
            .cancel_call("runtime-fixture", "sdk-fixture", "cancel-failed-save")
            .unwrap_err()
            .contains("fixture terminal write failed"));
        let callback_error = tokio::time::timeout(
            Duration::from_secs(1),
            fixture.actions.wait_for_result(&claim.action.id),
        )
        .await
        .unwrap()
        .unwrap_err();
        assert!(callback_error.contains("terminal record could not be saved"));
        let late = fixture
            .agent
            .execute_request(
                "Late registration after failed persistence",
                "command",
                RequestContext {
                    request_id: Some(claim.action.request_id.clone()),
                    tool_call: Some(json!({"name":"fs.write","args":{"path":fixture.root.join("scratch.txt"),"content":"must not appear"}})),
                    ..Default::default()
                },
            )
            .await
            .unwrap_err();
        assert!(late.contains("cancelled before execution"));
        assert!(!fixture.root.join("scratch.txt").exists());
        assert!(fixture
            .agent
            .db
            .lock()
            .unwrap()
            .request_run(&claim.action.request_id)
            .unwrap()
            .is_none());
    }

    #[tokio::test]
    async fn runtime_stop_cancels_pending_review_and_rejects_stale_generation() {
        let fixture = fixture(false);
        let callback = start_write(&fixture, "stopped", "must not appear");
        let action = preview(&fixture).await;
        fixture.actions.deactivate("runtime-fixture").unwrap();
        assert!(callback.await.unwrap().is_err());
        assert!(!fixture.root.join("scratch.txt").exists());
        assert!(fixture
            .actions
            .tools("runtime-fixture", "sdk-fixture")
            .is_err());
        fixture
            .actions
            .activate(
                "runtime-fixture",
                fixture.identity.clone(),
                fixture.root.clone(),
            )
            .unwrap();
        assert!(fixture
            .actions
            .execute(
                "runtime-fixture",
                "sdk-fixture",
                "stopped",
                "fs.write",
                action.args
            )
            .await
            .unwrap_err()
            .contains("earlier runtime generation"));
    }

    #[tokio::test]
    async fn changed_folder_and_provider_are_rejected_before_confirmation() {
        let fixture = fixture(false);
        let callback = start_write(&fixture, "root-drift", "must not appear");
        let action = preview(&fixture).await;
        fixture.agent.db.lock().unwrap().workspace_save("project", &json!({"id":"project-fixture","name":"Moved","rootPath":std::env::temp_dir().to_string_lossy()})).unwrap();
        assert!(fixture
            .actions
            .confirm(
                "runtime-fixture",
                &fixture.session.id,
                fixture.session.project_id.as_deref(),
                &action.id,
                &action.plan.as_ref().unwrap().id,
                false
            )
            .await
            .is_err());
        assert!(tokio::time::timeout(Duration::from_secs(2), callback)
            .await
            .unwrap()
            .unwrap()
            .is_err());
        assert!(!fixture.root.join("scratch.txt").exists());
        fixture
            .agent
            .db
            .lock()
            .unwrap()
            .save_setting("desktop_settings_v2", &json!({"profiles":[]}).to_string())
            .unwrap();
        assert!(fixture
            .actions
            .tools("runtime-fixture", "sdk-fixture")
            .unwrap_err()
            .contains("removed"));
    }

    #[tokio::test]
    async fn generic_shell_is_refused_before_claim_while_supervised_job_admission_remains_available(
    ) {
        let fixture = fixture(false);
        let args = json!({"binary":"git","args":["--version"]});
        assert!(fixture
            .actions
            .tools("runtime-fixture", "sdk-fixture")
            .unwrap()
            .iter()
            .any(|tool| tool.name == "shell.run"));
        for (tool, call) in [
            ("shell.run", "generic-shell"),
            ("shell_run", "generic-shell-alias"),
        ] {
            assert!(fixture
                .actions
                .execute_bound(
                    "runtime-fixture",
                    "sdk-fixture",
                    call,
                    tool,
                    args.clone(),
                    (None, None),
                )
                .await
                .unwrap_err()
                .contains("supervised friday_job_start"));
        }
        tokio::task::yield_now().await;
        {
            let db = fixture.agent.db.lock().unwrap();
            let counts = db
                .conn
                .query_row(
                    "SELECT (SELECT COUNT(*) FROM dsh_host_actions), (SELECT COUNT(*) FROM dsh_jobs), (SELECT COUNT(*) FROM runs)",
                    [],
                    |row| Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?, row.get::<_, i64>(2)?)),
                )
                .unwrap();
            assert_eq!(counts, (0, 0, 0));
        }

        // The refused generic call did not consume its identity. The dedicated
        // path still persists its preparation and one-time upstream binding.
        let job = fixture
            .actions
            .job_prepare(
                "runtime-fixture",
                "sdk-fixture",
                "generic-shell",
                "Inspect version",
                args,
            )
            .unwrap();
        assert_eq!(job.status, "prepared");
        assert_eq!(job.action.tool, "shell.run");
        assert!(!job.spawn_attempted);
        let bound = fixture
            .actions
            .job_bind_start(
                "runtime-fixture",
                "sdk-fixture",
                &job.id,
                "upstream-supervised-shell",
            )
            .unwrap();
        assert_eq!(
            bound.upstream_job_id.as_deref(),
            Some("upstream-supervised-shell")
        );
        assert!(bound.start_intent_at.is_some());
        // Stop before yielding to the drive; this regression launches nothing.
        fixture
            .actions
            .job_stop("session-fixture", Some("project-fixture"), &job.id)
            .unwrap();
        tokio::task::yield_now().await;
        let stopped = fixture
            .actions
            .job_get("session-fixture", Some("project-fixture"), &job.id)
            .unwrap();
        assert_eq!(stopped.status, "cancelled");
        assert!(!stopped.spawn_attempted);
        assert!(fixture
            .agent
            .db
            .lock()
            .unwrap()
            .request_run(&job.action.request_id)
            .unwrap()
            .is_none());
    }

    #[tokio::test]
    async fn personal_paths_match_preview_and_daily_tools_remain_available() {
        let fixture = fixture(true);
        let tools = fixture
            .actions
            .tools("runtime-fixture", "sdk-fixture")
            .unwrap();
        assert!(tools.iter().any(|tool| tool.name == "workspace.save"));
        assert!(tools.iter().any(|tool| tool.name == "mcp.call"));
        assert!(!tools.iter().any(|tool| tool.name == "shell.run"));
        assert!(fixture
            .actions
            .execute(
                "runtime-fixture",
                "sdk-fixture",
                "no-cwd",
                "shell.run",
                json!({"binary":"git","args":["--version"]})
            )
            .await
            .unwrap_err()
            .contains("supervised friday_job_start"));
        let callback = start_write(&fixture, "personal-write", "personal-native\n");
        let action = preview(&fixture).await;
        assert!(Path::new(action.args["path"].as_str().unwrap()).is_absolute());
        assert!(action
            .plan
            .as_ref()
            .unwrap()
            .diff
            .as_ref()
            .unwrap()
            .contains("personal-native"));
        fixture
            .actions
            .confirm(
                "runtime-fixture",
                &fixture.session.id,
                None,
                &action.id,
                &action.plan.as_ref().unwrap().id,
                false,
            )
            .await
            .unwrap();
        callback.await.unwrap().unwrap();
        assert_eq!(
            std::fs::read_to_string(fixture.root.join("scratch.txt")).unwrap(),
            "personal-native\n"
        );
    }

    #[tokio::test]
    async fn red_review_cannot_be_implied_by_an_sdk_tool_callback() {
        let fixture = fixture(false);
        let actions = fixture.actions.clone();
        let callback = tokio::spawn(async move {
            actions.execute("runtime-fixture", "sdk-fixture", "red-call", "mcp.call", json!({"serverId":"unconnected","sessionId":"unconnected","tool":"write","arguments":{}})).await
        });
        let action = preview(&fixture).await;
        assert_eq!(action.plan.as_ref().unwrap().tier, RiskTier::Red);
        assert!(fixture
            .actions
            .confirm(
                "runtime-fixture",
                &fixture.session.id,
                fixture.session.project_id.as_deref(),
                &action.id,
                &action.plan.as_ref().unwrap().id,
                false
            )
            .await
            .unwrap_err()
            .contains("explicit confirm"));
        assert!(!callback.is_finished());
        fixture
            .actions
            .cancel(
                "runtime-fixture",
                &fixture.session.id,
                fixture.session.project_id.as_deref(),
                &action.id,
            )
            .unwrap();
        assert!(callback.await.unwrap().is_err());
    }

    #[tokio::test]
    async fn polling_an_unchanged_review_does_not_rewrite_its_record_or_timestamp() {
        let fixture = fixture(false);
        let actions = fixture.actions.clone();
        let callback = tokio::spawn(async move {
            actions.execute("runtime-fixture", "sdk-fixture", "review-polling", "mcp.call", json!({"serverId":"unconnected","sessionId":"unconnected","tool":"write","arguments":{}})).await
        });
        let action = preview(&fixture).await;
        fixture
            .agent
            .db
            .lock()
            .unwrap()
            .conn
            .execute_batch(
                "CREATE TABLE fixture_host_updates (count INTEGER NOT NULL);
                 INSERT INTO fixture_host_updates VALUES (0);
                 CREATE TRIGGER fixture_count_host_updates AFTER UPDATE ON dsh_host_actions
                 BEGIN UPDATE fixture_host_updates SET count=count+1; END;",
            )
            .unwrap();
        for _ in 0..20 {
            let refreshed = fixture.actions.refresh(&action.id).unwrap();
            assert_eq!(refreshed.action.status, "awaiting_review");
            assert_eq!(refreshed.action.updated_at, action.updated_at);
        }
        let updates: i64 = fixture
            .agent
            .db
            .lock()
            .unwrap()
            .conn
            .query_row("SELECT count FROM fixture_host_updates", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(updates, 0);
        fixture
            .actions
            .cancel(
                "runtime-fixture",
                &fixture.session.id,
                fixture.session.project_id.as_deref(),
                &action.id,
            )
            .unwrap();
        assert!(callback.await.unwrap().is_err());
    }

    #[tokio::test]
    async fn restart_preserves_claim_and_never_replays_an_interrupted_action() {
        let fixture = fixture(false);
        let (claim, _) = fixture
            .actions
            .claim(
                "runtime-fixture",
                "sdk-fixture",
                "restart",
                "fs.write",
                json!({"path":"scratch.txt","content":"must not appear"}),
            )
            .unwrap();
        let recovered = DshHostActions::new(fixture.agent.clone()).unwrap();
        assert_eq!(
            recovered.read(&claim.action.id).unwrap().action.status,
            "interrupted"
        );
        recovered
            .activate(
                "runtime-fixture",
                fixture.identity.clone(),
                fixture.root.clone(),
            )
            .unwrap();
        assert!(recovered
            .execute(
                "runtime-fixture",
                "sdk-fixture",
                "restart",
                "fs.write",
                json!({"path":"scratch.txt","content":"must not appear"})
            )
            .await
            .is_err());
        assert!(!fixture.root.join("scratch.txt").exists());
    }

    #[tokio::test]
    async fn unreviewed_legacy_delegate_is_absent_and_both_spellings_are_blocked() {
        let fixture = fixture(false);
        let tools = fixture
            .actions
            .tools("runtime-fixture", "sdk-fixture")
            .unwrap();
        assert!(!tools.iter().any(|tool| tool.name == "agent.delegate"));
        for (index, name) in ["agent.delegate", "agent_delegate"].into_iter().enumerate() {
            let error = fixture
                .actions
                .execute(
                    "runtime-fixture",
                    "sdk-fixture",
                    &format!("legacy-delegate-{index}"),
                    name,
                    json!({"objective":"This must not reach the opaque executor"}),
                )
                .await
                .unwrap_err();
            assert!(error.contains("review adapter"), "{error}");
        }
        assert!(fixture
            .actions
            .list(&fixture.session.id, fixture.session.project_id.as_deref())
            .unwrap()
            .is_empty());
    }

    #[tokio::test]
    async fn external_file_change_after_preview_is_not_overwritten_or_replayed() {
        let fixture = fixture(false);
        let path = fixture.root.join("scratch.txt");
        std::fs::write(&path, "before\n").unwrap();
        let callback = start_write(&fixture, "preimage-conflict", "proposed\n");
        let action = preview(&fixture).await;
        std::fs::write(&path, "external-edit\n").unwrap();
        let error = fixture
            .actions
            .confirm(
                "runtime-fixture",
                &fixture.session.id,
                fixture.session.project_id.as_deref(),
                &action.id,
                &action.plan.as_ref().unwrap().id,
                false,
            )
            .await
            .unwrap_err();
        assert!(error.contains("file changed"), "{error}");
        assert!(callback.await.unwrap().is_err());
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "external-edit\n");
        assert!(fixture
            .actions
            .execute(
                "runtime-fixture",
                "sdk-fixture",
                "preimage-conflict",
                "fs.write",
                json!({"path":"scratch.txt","content":"proposed\n"}),
            )
            .await
            .is_err());
        assert_eq!(std::fs::read_to_string(path).unwrap(), "external-edit\n");
        assert!(fixture
            .agent
            .db
            .lock()
            .unwrap()
            .valid_inverse(action.run_id.as_deref().unwrap())
            .unwrap()
            .is_none());
    }

    #[tokio::test]
    async fn archived_session_cannot_confirm_pending_native_work() {
        let fixture = fixture(false);
        let callback = start_write(&fixture, "archive-pending", "must not appear");
        let action = preview(&fixture).await;
        let mut archived = fixture.session.clone();
        archived.status = DshSessionStatus::Archived;
        fixture
            .agent
            .db
            .lock()
            .unwrap()
            .update_dsh_session(&archived, archived.revision)
            .unwrap();
        assert!(fixture
            .actions
            .tools("runtime-fixture", "sdk-fixture")
            .unwrap_err()
            .contains("Archived"));
        assert!(fixture
            .actions
            .confirm(
                "runtime-fixture",
                &fixture.session.id,
                fixture.session.project_id.as_deref(),
                &action.id,
                &action.plan.as_ref().unwrap().id,
                false,
            )
            .await
            .unwrap_err()
            .contains("Archived"));
        assert!(tokio::time::timeout(Duration::from_secs(2), callback)
            .await
            .unwrap()
            .unwrap()
            .is_err());
        assert!(!fixture.root.join("scratch.txt").exists());
    }

    #[tokio::test]
    async fn exact_undo_works_after_runtime_shutdown_and_restart_without_reactivating_execution() {
        for personal in [false, true] {
            let fixture = fixture(personal);
            let path = fixture.root.join("scratch.txt");
            std::fs::write(&path, "before\n").unwrap();
            let action = confirmed_write(&fixture, "offline-undo", "after\n").await;
            let receipt = action.result.as_ref().unwrap().receipt_id.as_ref().unwrap();
            fixture.actions.deactivate("runtime-fixture").unwrap();
            let recovered = DshHostActions::new(fixture.agent.clone()).unwrap();
            assert!(recovered.tools("runtime-fixture", "sdk-fixture").is_err());
            recovered
                .undo(
                    &fixture.session.id,
                    fixture.session.project_id.as_deref(),
                    &action.id,
                    receipt,
                )
                .unwrap();
            assert_eq!(std::fs::read_to_string(&path).unwrap(), "before\n");
            assert!(recovered.tools("runtime-fixture", "sdk-fixture").is_err());
            assert!(
                !recovered
                    .read(&action.id)
                    .unwrap()
                    .action
                    .result
                    .unwrap()
                    .undoable
            );
            let listed = recovered
                .list(&fixture.session.id, fixture.session.project_id.as_deref())
                .unwrap();
            let displayed = listed.iter().find(|entry| entry.id == action.id).unwrap();
            assert!(!displayed.result.as_ref().unwrap().undoable);
            assert!(!displayed.plan.as_ref().unwrap().undoable);
            assert!(recovered
                .undo(
                    &fixture.session.id,
                    fixture.session.project_id.as_deref(),
                    &action.id,
                    receipt,
                )
                .unwrap_err()
                .contains("valid, unused"));
            let db = fixture.agent.db.lock().unwrap();
            let original = action_by_id(&db, &action.id).unwrap().unwrap();
            assert!(original.action.result.as_ref().unwrap().undoable);
            assert_eq!(
                original.action.result.as_ref().unwrap().receipt_id.as_ref(),
                Some(receipt)
            );
        }
    }

    #[tokio::test]
    async fn undo_rejects_wrong_session_project_action_receipt_and_native_action_owner() {
        let fixture = fixture(false);
        let path = fixture.root.join("scratch.txt");
        std::fs::write(&path, "before\n").unwrap();
        let first = confirmed_write(&fixture, "undo-owner-first", "first\n").await;
        let second = confirmed_write(&fixture, "undo-owner-second", "second\n").await;
        let first_receipt = first.result.as_ref().unwrap().receipt_id.as_ref().unwrap();
        let second_receipt = second.result.as_ref().unwrap().receipt_id.as_ref().unwrap();
        let other = {
            let db = fixture.agent.db.lock().unwrap();
            db.create_dsh_session(DshSessionRecord {
                id: "other-session".into(),
                sdk_session_id: "other-sdk-session".into(),
                ..fixture.session.clone()
            })
            .unwrap()
        };
        for (session, project, action, receipt) in [
            (
                other.id.as_str(),
                Some("project-fixture"),
                first.id.as_str(),
                first_receipt.as_str(),
            ),
            (
                fixture.session.id.as_str(),
                Some("other-project"),
                first.id.as_str(),
                first_receipt.as_str(),
            ),
            (
                fixture.session.id.as_str(),
                Some("project-fixture"),
                "missing-action",
                first_receipt.as_str(),
            ),
            (
                fixture.session.id.as_str(),
                Some("project-fixture"),
                first.id.as_str(),
                "missing-receipt",
            ),
            (
                fixture.session.id.as_str(),
                Some("project-fixture"),
                first.id.as_str(),
                second_receipt.as_str(),
            ),
            (
                fixture.session.id.as_str(),
                Some("project-fixture"),
                second.id.as_str(),
                first_receipt.as_str(),
            ),
        ] {
            assert!(fixture
                .actions
                .undo(session, project, action, receipt)
                .is_err());
            assert_eq!(std::fs::read_to_string(&path).unwrap(), "second\n");
        }
        {
            let db = fixture.agent.db.lock().unwrap();
            let second_native_action: String = db
                .conn
                .query_row(
                    "SELECT id FROM run_actions WHERE run_id=?1 AND tool_name='fs.write'",
                    params![second.run_id],
                    |row| row.get(0),
                )
                .unwrap();
            db.conn
                .execute(
                    "UPDATE inverse_receipts SET action_id=?1 WHERE id=?2",
                    params![second_native_action, first_receipt],
                )
                .unwrap();
        }
        assert!(fixture
            .actions
            .undo(
                &fixture.session.id,
                fixture.session.project_id.as_deref(),
                &first.id,
                first_receipt,
            )
            .unwrap_err()
            .contains("valid, unused"));
        assert_eq!(std::fs::read_to_string(path).unwrap(), "second\n");
    }

    #[tokio::test]
    async fn undo_preserves_external_edits_and_never_replays_a_used_inverse() {
        let fixture = fixture(false);
        let path = fixture.root.join("scratch.txt");
        std::fs::write(&path, "before\n").unwrap();
        let action = confirmed_write(&fixture, "undo-conflict", "after\n").await;
        let receipt = action.result.as_ref().unwrap().receipt_id.as_ref().unwrap();
        std::fs::write(&path, "external-edit\n").unwrap();
        assert!(fixture
            .actions
            .undo(
                &fixture.session.id,
                fixture.session.project_id.as_deref(),
                &action.id,
                receipt,
            )
            .unwrap_err()
            .contains("Undo conflict"));
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "external-edit\n");
        // Reconciliation is an explicit external edit, never an automatic retry.
        std::fs::write(&path, "after\n").unwrap();
        fixture
            .actions
            .undo(
                &fixture.session.id,
                fixture.session.project_id.as_deref(),
                &action.id,
                receipt,
            )
            .unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "before\n");
        std::fs::write(&path, "after\n").unwrap();
        assert!(fixture
            .actions
            .undo(
                &fixture.session.id,
                fixture.session.project_id.as_deref(),
                &action.id,
                receipt,
            )
            .is_err());
        assert_eq!(std::fs::read_to_string(path).unwrap(), "after\n");
    }

    #[tokio::test]
    async fn undo_rejects_a_workspace_that_no_longer_owns_the_captured_root() {
        let fixture = fixture(false);
        let path = fixture.root.join("scratch.txt");
        std::fs::write(&path, "before\n").unwrap();
        let action = confirmed_write(&fixture, "undo-moved-root", "after\n").await;
        let receipt = action.result.as_ref().unwrap().receipt_id.as_ref().unwrap();
        let other_root = fixture.root.join("other-project-root");
        std::fs::create_dir(&other_root).unwrap();
        fixture
            .agent
            .db
            .lock()
            .unwrap()
            .workspace_save("project", &json!({"id":"project-fixture","name":"Moved","rootPath":other_root.to_string_lossy()}))
            .unwrap();
        assert!(fixture
            .actions
            .undo(
                &fixture.session.id,
                fixture.session.project_id.as_deref(),
                &action.id,
                receipt,
            )
            .unwrap_err()
            .contains("workspace folder changed"));
        assert_eq!(std::fs::read_to_string(path).unwrap(), "after\n");
    }
    #[tokio::test]
    async fn office_authority_uses_the_unique_request_before_host_run_id_is_recorded() {
        let fixture = fixture_with_office(false, true);
        for (index, tool) in ["office.convert", "office.recalculate", "office.render"]
            .iter()
            .enumerate()
        {
            let (_, context, action_id, args) =
                queued_office(&fixture, tool, &format!("office-early-{index}")).await;
            let (binding, authority) = fixture
                .actions
                .office_authority(context.clone(), &action_id, tool, &args)
                .unwrap();
            authority
                .check(&bound_office_owner(&context, &binding))
                .unwrap();
            assert_eq!(binding.root, fixture.root.canonicalize().unwrap());
            assert!(context.authorized.lock().unwrap().is_empty());
            let db = fixture.agent.db.lock().unwrap();
            let status: String = db
                .conn
                .query_row(
                    "SELECT status FROM run_actions WHERE id=?1",
                    params![action_id],
                    |row| row.get(0),
                )
                .unwrap();
            assert_eq!(status, "queued");
            let consumed: i64 = db
                .conn
                .query_row(
                    "SELECT COUNT(*) FROM approvals WHERE run_id=?1 AND consumed_at IS NOT NULL",
                    params![context.run.id],
                    |row| row.get(0),
                )
                .unwrap();
            assert_eq!(consumed, 0);
        }
        assert!(!fixture.root.join("result.pdf").exists());
    }

    #[tokio::test]
    async fn office_authority_rejects_other_tools_arguments_native_actions_and_databases() {
        let fixture = fixture_with_office(false, true);
        let (_, context, action_id, args) =
            queued_office(&fixture, "office.convert", "office-exact").await;
        for tool in [
            "fs.write",
            "office.publish",
            "office_convert",
            "office.recalculate",
        ] {
            assert!(fixture
                .actions
                .office_authority(context.clone(), &action_id, tool, &args)
                .is_err());
        }
        let mut changed = args.clone();
        changed["destination"] = json!("different.pdf");
        assert!(fixture
            .actions
            .office_authority(context.clone(), &action_id, "office.convert", &changed)
            .is_err());
        assert!(fixture
            .actions
            .office_authority(
                context.clone(),
                "not-the-native-action",
                "office.convert",
                &args
            )
            .is_err());
        let other = fixture_with_office(false, true);
        assert!(other
            .actions
            .office_authority(context, &action_id, "office.convert", &args)
            .is_err());
    }

    #[tokio::test]
    async fn office_authority_rejects_every_changed_owner_field() {
        let fixture = fixture_with_office(false, true);
        let (_, context, action_id, args) =
            queued_office(&fixture, "office.convert", "office-owner").await;
        let (binding, authority) = fixture
            .actions
            .office_authority(context.clone(), &action_id, "office.convert", &args)
            .unwrap();
        let owner = bound_office_owner(&context, &binding);
        for index in 0..11 {
            let mut changed = owner.clone();
            match index {
                0 => changed.run_id.push_str("-other"),
                1 => changed.request_id = None,
                2 => changed.thread_id.push_str("-other"),
                3 => changed.project_id = None,
                4 => changed.root = changed.root.join("other"),
                5 => changed.runtime_id.push_str("-other"),
                6 => changed.runtime_generation.push_str("-other"),
                7 => changed.session_id.push_str("-other"),
                8 => changed.sdk_session_id.push_str("-other"),
                9 => changed.provider_profile_id.push_str("-other"),
                _ => changed.provider_fingerprint = "0".repeat(64),
            }
            assert!(authority.check(&changed).is_err(), "owner field {index}");
        }
        authority.check(&owner).unwrap();
    }

    #[tokio::test]
    async fn office_authority_rechecks_the_exact_native_action_and_nonterminal_run() {
        let fixture = fixture_with_office(false, true);
        let (_, context, action_id, args) =
            queued_office(&fixture, "office.convert", "office-native").await;
        let (_, other_context, _, _) =
            queued_office(&fixture, "office.convert", "office-native-other").await;
        let (binding, authority) = fixture
            .actions
            .office_authority(context.clone(), &action_id, "office.convert", &args)
            .unwrap();
        let owner = bound_office_owner(&context, &binding);
        for sql in [
            "UPDATE run_actions SET tool_name='fs.write' WHERE id=?1",
            "UPDATE run_actions SET args=json_set(args,'$.destination','other.pdf') WHERE id=?1",
            "UPDATE run_actions SET tier='Amber' WHERE id=?1",
            "UPDATE run_actions SET status='completed' WHERE id=?1",
            "UPDATE run_actions SET status='failed' WHERE id=?1",
            "UPDATE run_actions SET status='cancelled' WHERE id=?1",
            "UPDATE run_actions SET status='interrupted' WHERE id=?1",
            "UPDATE run_actions SET reconcile_required=1 WHERE id=?1",
        ] {
            fixture
                .agent
                .db
                .lock()
                .unwrap()
                .conn
                .execute(sql, params![action_id])
                .unwrap();
            assert!(authority.check(&owner).is_err(), "{sql}");
            fixture.agent.db.lock().unwrap().conn.execute("UPDATE run_actions SET tool_name='office.convert',args=?1,tier='Red',status='queued',reconcile_required=0 WHERE id=?2", params![args.to_string(),action_id]).unwrap();
        }
        fixture
            .agent
            .db
            .lock()
            .unwrap()
            .conn
            .execute(
                "UPDATE run_actions SET run_id=?1 WHERE id=?2",
                params![other_context.run.id, action_id],
            )
            .unwrap();
        assert!(authority.check(&owner).is_err());
        fixture
            .agent
            .db
            .lock()
            .unwrap()
            .conn
            .execute(
                "UPDATE run_actions SET run_id=?1 WHERE id=?2",
                params![context.run.id, action_id],
            )
            .unwrap();
        for status in ["completed", "failed", "cancelled", "interrupted"] {
            fixture
                .agent
                .db
                .lock()
                .unwrap()
                .conn
                .execute(
                    "UPDATE runs SET status=?1 WHERE id=?2",
                    params![status, context.run.id],
                )
                .unwrap();
            assert!(authority.check(&owner).is_err(), "run {status}");
        }
        fixture
            .agent
            .db
            .lock()
            .unwrap()
            .conn
            .execute(
                "UPDATE runs SET status='awaiting_confirmation' WHERE id=?1",
                params![context.run.id],
            )
            .unwrap();
        authority.check(&owner).unwrap();
    }

    #[tokio::test]
    async fn office_authority_rechecks_durable_claim_identity_full_arguments_and_lifecycle() {
        let fixture = fixture_with_office(false, true);
        let (claim, context, action_id, args) =
            queued_office(&fixture, "office.convert", "office-durable").await;
        let (binding, authority) = fixture
            .actions
            .office_authority(context.clone(), &action_id, "office.convert", &args)
            .unwrap();
        let owner = bound_office_owner(&context, &binding);
        for index in 0..16 {
            let mut changed = claim.clone();
            match index {
                0 => changed.action.id.push_str("-other"),
                1 => changed.action.request_id.push_str("-other"),
                2 => changed.action.call_id.push_str("-other"),
                3 => changed.action.runtime_id.push_str("-other"),
                4 => changed.action.session_id.push_str("-other"),
                5 => changed.action.sdk_session_id.push_str("-other"),
                6 => changed.action.thread_id.push_str("-other"),
                7 => changed.action.project_id = None,
                8 => changed.action.root.push_str("/other"),
                9 => changed.action.provider_profile_id.push_str("-other"),
                10 => changed.action.provider_fingerprint = "0".repeat(64),
                11 => changed.action.args["destination"] = json!("other.pdf"),
                12 => changed.requested_args["source"] = json!("other.docx"),
                13 => changed.runtime_generation.push_str("-other"),
                14 => changed.expected_project_root = None,
                _ => changed.action.run_id = Some("other-run".into()),
            }
            fixture
                .agent
                .db
                .lock()
                .unwrap()
                .conn
                .execute(
                    "UPDATE dsh_host_actions SET record=?1 WHERE id=?2",
                    params![serde_json::to_string(&changed).unwrap(), claim.action.id],
                )
                .unwrap();
            assert!(authority.check(&owner).is_err(), "claim field {index}");
        }
        {
            let db = fixture.agent.db.lock().unwrap();
            write_action(&db, &claim).unwrap();
        }
        for status in ["completed", "failed", "refused", "cancelled", "interrupted"] {
            let mut changed = claim.clone();
            changed.action.status = status.into();
            write_action(&fixture.agent.db.lock().unwrap(), &changed).unwrap();
            assert!(authority.check(&owner).is_err(), "claim {status}");
        }
        write_action(&fixture.agent.db.lock().unwrap(), &claim).unwrap();
        authority.check(&owner).unwrap();
    }

    #[tokio::test]
    async fn office_authority_rechecks_runtime_generation_saved_provider_and_project_root() {
        let fixture = fixture_with_office(false, true);
        let (_, context, action_id, args) =
            queued_office(&fixture, "office.convert", "office-scope").await;
        let (binding, authority) = fixture
            .actions
            .office_authority(context.clone(), &action_id, "office.convert", &args)
            .unwrap();
        let owner = bound_office_owner(&context, &binding);
        fixture
            .actions
            .state
            .lock()
            .unwrap()
            .active
            .as_mut()
            .unwrap()
            .generation
            .push_str("-restarted");
        assert!(authority.check(&owner).is_err());
        fixture
            .actions
            .state
            .lock()
            .unwrap()
            .active
            .as_mut()
            .unwrap()
            .generation = binding.runtime_generation.clone();
        let saved = fixture
            .agent
            .db
            .lock()
            .unwrap()
            .get_setting("desktop_settings_v2")
            .unwrap()
            .unwrap();
        let mut changed: Value = serde_json::from_str(&saved).unwrap();
        changed["profiles"][0]["model"] = json!("changed-model");
        fixture
            .agent
            .db
            .lock()
            .unwrap()
            .save_setting("desktop_settings_v2", &changed.to_string())
            .unwrap();
        assert!(authority.check(&owner).is_err());
        fixture
            .agent
            .db
            .lock()
            .unwrap()
            .save_setting("desktop_settings_v2", &saved)
            .unwrap();
        let other_root = fixture.root.join("other");
        std::fs::create_dir(&other_root).unwrap();
        fixture.agent.db.lock().unwrap().workspace_save("project", &json!({"id":"project-fixture","name":"Changed","rootPath":other_root.to_string_lossy()})).unwrap();
        assert!(authority.check(&owner).is_err());
    }

    #[tokio::test]
    async fn office_authority_rechecks_context_cancellation_and_persistence_failure() {
        let fixture = fixture_with_office(false, true);
        let (claim, context, action_id, args) =
            queued_office(&fixture, "office.convert", "office-stop").await;
        let (binding, authority) = fixture
            .actions
            .office_authority(context.clone(), &action_id, "office.convert", &args)
            .unwrap();
        let owner = bound_office_owner(&context, &binding);
        fixture
            .actions
            .state
            .lock()
            .unwrap()
            .failures
            .insert(claim.action.id.clone(), "failed terminal save".into());
        assert!(authority.check(&owner).is_err());
        fixture.actions.state.lock().unwrap().failures.clear();
        context
            .cancelled
            .store(true, std::sync::atomic::Ordering::Release);
        assert!(authority.check(&owner).is_err());
        assert!(fixture
            .actions
            .office_authority(context, &action_id, "office.convert", &args)
            .is_err());
    }

    fn team_operation(value: Value) -> DshControlOperation {
        serde_json::from_value(value).unwrap()
    }
    fn team_task(id: &str, revision: u64, status: &str) -> Value {
        json!({"id":id,"revision":revision,"subject":id,"description":"Upstream task fixture",
            "status":status,"blockedBy":[],"writeScopes":[],"ready":status=="pending","writeScopeWarnings":[]})
    }
    fn team_finish(
        fixture: &Fixture,
        delivery: &control::DshControlDelivery,
        enabled: bool,
        tasks: Value,
    ) -> DshControlRecord {
        fixture.actions.control_result("runtime-fixture",serde_json::from_value(json!({
            "requestId":delivery.request_id,"sdkSessionId":delivery.sdk_session_id,"lease":delivery.lease,
            "snapshot":{"enabled":enabled,"tasks":tasks,"page":0,"complete":true},
            "finalResult":true,"result":{"observed":true}
        })).unwrap()).unwrap()
    }
    async fn team_deliver(fixture: &Fixture, operation: Value) -> control::DshControlDelivery {
        fixture
            .actions
            .control_submit(
                "runtime-fixture",
                "session-fixture",
                Some("project-fixture"),
                &uuid::Uuid::now_v7().to_string(),
                team_operation(operation),
            )
            .unwrap();
        fixture
            .actions
            .control_next("runtime-fixture", 0)
            .await
            .unwrap()
            .unwrap()
    }

    async fn member_for_action(
        fixture: &Fixture,
        previous: Option<&members::DshMemberBinding>,
    ) -> members::DshMemberBinding {
        let operation=previous.map_or_else(
            || json!({"kind":"member_start","mode":"spawn","name":"worker","label":"Inspect fixture","prompt":"Read the captured fixture"}),
            |member|json!({"kind":"member_message","memberId":member.member_sdk_session_id,"prompt":"Continue the captured fixture"}),
        );
        let delivery = team_deliver(fixture, operation).await;
        fixture
            .actions
            .control_claim(
                "runtime-fixture",
                &delivery.request_id,
                "sdk-fixture",
                &delivery.lease,
            )
            .unwrap();
        let member = fixture
            .actions
            .member_bind(
                "runtime-fixture",
                members::DshMemberBind {
                    request_id: delivery.request_id.clone(),
                    sdk_session_id: "sdk-fixture".into(),
                    lease: delivery.lease.clone(),
                    member_sdk_session_id: previous.map_or_else(
                        || delivery.request_id.clone(),
                        |member| member.member_sdk_session_id.clone(),
                    ),
                    parent_sdk_session_id: "sdk-fixture".into(),
                    run_id: uuid::Uuid::now_v7().to_string(),
                    name: "worker".into(),
                    provider: members::DshMemberProvider::Spawn,
                    message_id: uuid::Uuid::now_v7().to_string(),
                },
            )
            .unwrap();
        let result=fixture.actions.control_result("runtime-fixture",serde_json::from_value(json!({
            "requestId":delivery.request_id,"sdkSessionId":"sdk-fixture","lease":delivery.lease,"finalResult":true,
            "result":{"memberId":member.member_sdk_session_id,"runId":member.run_id,"name":member.name,"messageId":member.message_id,"status":"running"}
        })).unwrap()).unwrap();
        assert_eq!(result.status, "succeeded", "{:?}", result.error);
        member
    }

    fn start_member_write(
        fixture: &Fixture,
        member: &members::DshMemberBinding,
        call: &str,
    ) -> tokio::task::JoinHandle<Result<Value, String>> {
        let actions = fixture.actions.clone();
        let member = member.clone();
        let call = call.to_owned();
        tokio::spawn(async move {
            actions
                .execute_bound(
                    "runtime-fixture",
                    &member.member_sdk_session_id,
                    &call,
                    "fs.write",
                    json!({"path":"scratch.txt","content":"member after\n"}),
                    (Some(&member.id), Some(&member.sdk_session_id)),
                )
                .await
        })
    }

    #[tokio::test]
    async fn member_native_actions_require_exact_epoch_and_do_not_collide_with_root_calls() {
        let fixture = fixture(false);
        std::fs::write(fixture.root.join("scratch.txt"), "owned text").unwrap();
        let member = member_for_action(&fixture, None).await;
        assert!(fixture
            .actions
            .tools("runtime-fixture", &member.member_sdk_session_id)
            .is_err());
        assert!(fixture
            .actions
            .tools_bound(
                "runtime-fixture",
                "sdk-fixture",
                (Some(&member.id), Some("sdk-fixture"))
            )
            .is_err());
        assert!(!fixture
            .actions
            .tools_bound(
                "runtime-fixture",
                &member.member_sdk_session_id,
                (Some(&member.id), Some("sdk-fixture"))
            )
            .unwrap()
            .is_empty());
        let args = json!({"path":"scratch.txt"});
        let root = fixture
            .actions
            .execute(
                "runtime-fixture",
                "sdk-fixture",
                "shared-read",
                "fs.read",
                args.clone(),
            )
            .await
            .unwrap();
        let child = fixture
            .actions
            .execute_bound(
                "runtime-fixture",
                &member.member_sdk_session_id,
                "shared-read",
                "fs.read",
                args,
                (Some(&member.id), Some("sdk-fixture")),
            )
            .await
            .unwrap();
        assert_ne!(root["actionId"], child["actionId"]);
        let records = fixture
            .actions
            .list("session-fixture", Some("project-fixture"))
            .unwrap();
        assert_eq!(records.len(), 2);
        let action = records
            .iter()
            .find(|a| a.member_binding_id.as_deref() == Some(&member.id))
            .unwrap();
        assert_eq!(action.session_id, "session-fixture");
        assert_eq!(action.sdk_session_id, member.member_sdk_session_id);
        assert_eq!(action.thread_id, members::member_thread_id(&member.id));
        assert_eq!(action.root_sdk_session_id.as_deref(), Some("sdk-fixture"));
    }

    #[tokio::test]
    async fn member_review_write_and_historical_undo_retain_the_root_workspace_owner() {
        let fixture = fixture(false);
        std::fs::write(fixture.root.join("scratch.txt"), "before\n").unwrap();
        let member = member_for_action(&fixture, None).await;
        let callback = start_member_write(&fixture, &member, "member-write");
        let action = preview(&fixture).await;
        assert_eq!(
            action.member_binding_id.as_deref(),
            Some(member.id.as_str())
        );
        assert_eq!(
            std::fs::read_to_string(fixture.root.join("scratch.txt")).unwrap(),
            "before\n"
        );
        let completed = fixture
            .actions
            .confirm(
                "runtime-fixture",
                "session-fixture",
                Some("project-fixture"),
                &action.id,
                &action.plan.as_ref().unwrap().id,
                true,
            )
            .await
            .unwrap();
        assert_eq!(callback.await.unwrap().unwrap()["actionId"], completed.id);
        assert_eq!(
            std::fs::read_to_string(fixture.root.join("scratch.txt")).unwrap(),
            "member after\n"
        );
        fixture
            .actions
            .member_end(
                "runtime-fixture",
                members::DshMemberEnd {
                    sdk_session_id: "sdk-fixture".into(),
                    member_sdk_session_id: member.member_sdk_session_id.clone(),
                    run_id: member.run_id,
                    status: members::DshMemberEndStatus::Completed,
                    output: Some("Write reviewed".into()),
                    output_truncated: false,
                    cleanup_confirmed: true,
                    error: None,
                },
            )
            .unwrap();
        assert!(fixture
            .actions
            .tools_bound(
                "runtime-fixture",
                &member.member_sdk_session_id,
                (Some(&member.id), Some("sdk-fixture"))
            )
            .is_err());
        let receipt = completed
            .result
            .as_ref()
            .unwrap()
            .receipt_id
            .as_ref()
            .unwrap();
        fixture
            .actions
            .undo(
                "session-fixture",
                Some("project-fixture"),
                &completed.id,
                receipt,
            )
            .unwrap();
        assert_eq!(
            std::fs::read_to_string(fixture.root.join("scratch.txt")).unwrap(),
            "before\n"
        );
    }

    #[tokio::test]
    async fn member_confirmation_rechecks_epoch_between_preflight_and_final_claim() {
        let fixture = fixture(false);
        std::fs::write(fixture.root.join("scratch.txt"), "before\n").unwrap();
        let member = member_for_action(&fixture, None).await;
        let callback = start_member_write(&fixture, &member, "confirmation-fence");
        let pending = preview(&fixture).await;
        let stored = fixture.actions.refresh(&pending.id).unwrap();
        fixture.actions.check_live(&stored).unwrap();
        fixture
            .actions
            .check_ui_owner(
                &stored,
                "runtime-fixture",
                "session-fixture",
                Some("project-fixture"),
            )
            .unwrap();
        // Deterministic interleaving: authority was valid at preflight, then its
        // durable epoch retires before the final native confirmation claim.
        // Keep the action pending to isolate the authority check from the later
        // best-effort cancellation sweep.
        fixture
            .actions
            .member_deactivate("runtime-fixture", Some(&member.runtime_generation))
            .unwrap();
        assert_eq!(
            fixture.actions.read(&pending.id).unwrap().action.status,
            "awaiting_review"
        );
        assert!(fixture
            .actions
            .claim_confirmation(
                "runtime-fixture",
                &stored,
                &pending.plan.as_ref().unwrap().id
            )
            .is_err());
        assert_eq!(
            fixture.actions.read(&pending.id).unwrap().action.status,
            "awaiting_review"
        );
        fixture.actions.cancel_member_actions(&member.id).unwrap();
        assert!(tokio::time::timeout(Duration::from_secs(2), callback)
            .await
            .unwrap()
            .unwrap()
            .is_err());
        assert_eq!(
            std::fs::read_to_string(fixture.root.join("scratch.txt")).unwrap(),
            "before\n"
        );
    }

    #[tokio::test]
    async fn member_fence_blocks_a_claim_waiting_for_initial_agent_registration() {
        let fixture = fixture(false);
        std::fs::write(fixture.root.join("scratch.txt"), "before\n").unwrap();
        let member = member_for_action(&fixture, None).await;
        let (claim, fresh) = fixture
            .actions
            .claim_bound(
                "runtime-fixture",
                &member.member_sdk_session_id,
                "registration-fence",
                "fs.write",
                json!({"path":"scratch.txt","content":"must not run\n"}),
                (Some(&member.id), Some("sdk-fixture")),
            )
            .unwrap();
        assert!(fresh);
        {
            let db = fixture.agent.db.lock().unwrap();
            assert!(db.request_run(&claim.action.request_id).unwrap().is_none());
            fixture
                .actions
                .fence_member_actions(&db, &[&member.id])
                .unwrap();
        }
        // Binding is deliberately still live: only the synchronous request
        // tombstone can prevent a late AgentCore registration in this gap.
        fixture.actions.check_live(&claim).unwrap();
        fixture.actions.drive(claim.clone()).await.unwrap();
        let finished = fixture.actions.read(&claim.action.id).unwrap().action;
        assert_eq!(finished.status, "failed");
        assert!(finished
            .error
            .as_deref()
            .unwrap_or_default()
            .contains("cancelled before execution"));
        assert_eq!(
            std::fs::read_to_string(fixture.root.join("scratch.txt")).unwrap(),
            "before\n"
        );
    }

    #[tokio::test]
    async fn member_cold_activation_cancels_old_review_and_refuses_late_old_epoch_execution() {
        let fixture = fixture(false);
        std::fs::write(fixture.root.join("scratch.txt"), "before\n").unwrap();
        let first = member_for_action(&fixture, None).await;
        let callback = start_member_write(&fixture, &first, "pending-member-write");
        let pending = preview(&fixture).await;
        let resumed = member_for_action(&fixture, Some(&first)).await;
        assert_ne!(first.id, resumed.id);
        assert_eq!(first.member_sdk_session_id, resumed.member_sdk_session_id);
        assert!(tokio::time::timeout(Duration::from_secs(2), callback)
            .await
            .unwrap()
            .unwrap()
            .is_err());
        assert!(fixture
            .actions
            .confirm(
                "runtime-fixture",
                "session-fixture",
                Some("project-fixture"),
                &pending.id,
                &pending.plan.as_ref().unwrap().id,
                true
            )
            .await
            .is_err());
        assert!(fixture
            .actions
            .claim_bound(
                "runtime-fixture",
                &first.member_sdk_session_id,
                "delayed-old-call",
                "fs.read",
                json!({"path":"scratch.txt"}),
                (Some(&first.id), Some("sdk-fixture"))
            )
            .is_err());
        let current = fixture
            .actions
            .claim_bound(
                "runtime-fixture",
                &resumed.member_sdk_session_id,
                "fresh-current-call",
                "fs.read",
                json!({"path":"scratch.txt"}),
                (Some(&resumed.id), Some("sdk-fixture")),
            )
            .unwrap()
            .0;
        assert!(fixture
            .actions
            .cancel_call_bound(
                "runtime-fixture",
                &first.member_sdk_session_id,
                "fresh-current-call",
                (Some(&first.id), Some("sdk-fixture"))
            )
            .is_err());
        assert!(!fixture
            .actions
            .read(&current.action.id)
            .unwrap()
            .action
            .terminal());
        assert_eq!(
            std::fs::read_to_string(fixture.root.join("scratch.txt")).unwrap(),
            "before\n"
        );
    }

    #[tokio::test]
    async fn team_control_key_is_durable_idempotent_and_cancelled_delivery_cannot_claim() {
        let fixture = fixture(false);
        let id = uuid::Uuid::now_v7().to_string();
        let operation = team_operation(json!({"kind":"team_set_enabled","enabled":true}));
        let first = fixture
            .actions
            .control_submit(
                "runtime-fixture",
                "session-fixture",
                Some("project-fixture"),
                &id,
                operation.clone(),
            )
            .unwrap();
        let duplicate = fixture
            .actions
            .control_submit(
                "runtime-fixture",
                "session-fixture",
                Some("project-fixture"),
                &id,
                operation,
            )
            .unwrap();
        assert_eq!(first.created_at, duplicate.created_at);
        assert_eq!(duplicate.status, "queued");
        assert!(fixture
            .actions
            .control_submit(
                "runtime-fixture",
                "session-fixture",
                Some("project-fixture"),
                &id,
                team_operation(json!({"kind":"team_set_enabled","enabled":false}))
            )
            .is_err());
        assert!(fixture
            .actions
            .control_get("session-fixture", None, &id)
            .is_err());
        let delivery = fixture
            .actions
            .control_next("runtime-fixture", 0)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(
            fixture
                .actions
                .control_cancel("session-fixture", Some("project-fixture"), &id)
                .unwrap()
                .status,
            "cancelled"
        );
        assert!(fixture
            .actions
            .control_claim("runtime-fixture", &id, "sdk-fixture", &delivery.lease)
            .is_err());
        let db = fixture.agent.db.lock().unwrap();
        let count: i64 = db
            .conn
            .query_row(
                "SELECT COUNT(*) FROM dsh_controls WHERE request_id=?1",
                params![id],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(count, 1);
    }

    #[tokio::test]
    async fn team_claim_is_single_use_and_complete_upstream_board_updates_scoped_mirror() {
        let fixture = fixture(false);
        let delivery = team_deliver(&fixture, json!({"kind":"team_inspect"})).await;
        assert!(fixture
            .actions
            .control_claim(
                "runtime-fixture",
                &delivery.request_id,
                "foreign-sdk",
                &delivery.lease
            )
            .is_err());
        fixture
            .actions
            .control_claim(
                "runtime-fixture",
                &delivery.request_id,
                "sdk-fixture",
                &delivery.lease,
            )
            .unwrap();
        assert!(fixture
            .actions
            .control_claim(
                "runtime-fixture",
                &delivery.request_id,
                "sdk-fixture",
                &delivery.lease
            )
            .is_err());
        let complete = team_finish(
            &fixture,
            &delivery,
            true,
            json!([team_task("task-1", 1, "pending")]),
        );
        assert_eq!(complete.status, "succeeded");
        let snapshot = fixture
            .actions
            .team_snapshot("session-fixture", Some("project-fixture"), 0, 32)
            .unwrap();
        assert!(snapshot.enabled && !snapshot.stale && !snapshot.reconcile_required);
        assert_eq!(snapshot.total, 1);
        assert_eq!(snapshot.tasks[0].id, "task-1");
        assert!(fixture
            .actions
            .team_snapshot("session-fixture", None, 0, 32)
            .is_err());
        assert!(fixture
            .actions
            .team_snapshot("session-fixture", Some("project-fixture"), 0, 256)
            .is_err());
        assert!(fixture.actions.control_result("runtime-fixture",serde_json::from_value(json!({"requestId":delivery.request_id,"sdkSessionId":"sdk-fixture","lease":delivery.lease,"finalResult":true})).unwrap()).is_err());
    }

    #[tokio::test]
    async fn team_revoked_late_result_retains_evidence_without_replacing_newer_board() {
        let fixture = fixture(false);
        let old = team_deliver(
            &fixture,
            json!({"kind":"team_create_task","subject":"old","description":"old"}),
        )
        .await;
        fixture
            .actions
            .control_claim(
                "runtime-fixture",
                &old.request_id,
                "sdk-fixture",
                &old.lease,
            )
            .unwrap();
        assert_eq!(
            fixture
                .actions
                .control_cancel("session-fixture", Some("project-fixture"), &old.request_id)
                .unwrap()
                .status,
            "reconcile_required"
        );
        let inspect = team_deliver(&fixture, json!({"kind":"team_inspect"})).await;
        fixture
            .actions
            .control_claim(
                "runtime-fixture",
                &inspect.request_id,
                "sdk-fixture",
                &inspect.lease,
            )
            .unwrap();
        team_finish(
            &fixture,
            &inspect,
            true,
            json!([team_task("task-1", 2, "completed")]),
        );
        let late = team_finish(
            &fixture,
            &old,
            true,
            json!([team_task("task-2", 1, "pending")]),
        );
        assert_eq!(late.status, "reconcile_required");
        assert_eq!(late.result.unwrap()["observed"], true);
        let snapshot = fixture
            .actions
            .team_snapshot("session-fixture", Some("project-fixture"), 0, 32)
            .unwrap();
        assert_eq!(snapshot.total, 1);
        assert_eq!(snapshot.tasks[0].id, "task-1");
        assert!(
            snapshot.reconcile_required,
            "A potentially later effect still needs a fresh inspect"
        );
    }

    #[tokio::test]
    async fn team_startup_recovery_keeps_offline_reads_and_never_replays_claimed_mutations() {
        let fixture = fixture(false);
        let claimed =
            team_deliver(&fixture, json!({"kind":"team_set_enabled","enabled":true})).await;
        fixture
            .actions
            .control_claim(
                "runtime-fixture",
                &claimed.request_id,
                "sdk-fixture",
                &claimed.lease,
            )
            .unwrap();
        let queued_id = uuid::Uuid::now_v7().to_string();
        fixture
            .actions
            .control_submit(
                "runtime-fixture",
                "session-fixture",
                Some("project-fixture"),
                &queued_id,
                DshControlOperation::TeamInspect,
            )
            .unwrap();
        let restarted = DshHostActions::new(fixture.agent.clone()).unwrap();
        assert_eq!(
            restarted
                .control_get(
                    "session-fixture",
                    Some("project-fixture"),
                    &claimed.request_id
                )
                .unwrap()
                .status,
            "reconcile_required"
        );
        assert_eq!(
            restarted
                .control_get("session-fixture", Some("project-fixture"), &queued_id)
                .unwrap()
                .status,
            "interrupted"
        );
        assert!(restarted
            .control_next("runtime-fixture", 0)
            .await
            .unwrap()
            .is_none());
        assert!(
            restarted
                .team_snapshot("session-fixture", Some("project-fixture"), 0, 32)
                .unwrap()
                .stale
        );
        let page = restarted
            .control_list("session-fixture", Some("project-fixture"), 0, 32)
            .unwrap();
        assert_eq!(page.total, 2);
    }

    #[tokio::test]
    async fn team_persistence_uncertainty_requires_inspect_and_disable_preserves_tasks() {
        let fixture = fixture(false);
        let create = team_deliver(
            &fixture,
            json!({"kind":"team_create_task","subject":"new","description":"new"}),
        )
        .await;
        fixture
            .actions
            .control_claim(
                "runtime-fixture",
                &create.request_id,
                "sdk-fixture",
                &create.lease,
            )
            .unwrap();
        let uncertain=fixture.actions.control_result("runtime-fixture",serde_json::from_value(json!({
            "requestId":create.request_id,"sdkSessionId":"sdk-fixture","lease":create.lease,
            "snapshot":{"enabled":true,"tasks":[team_task("task-1",1,"pending")],"page":0,"complete":true},
            "finalResult":true,"error":{"message":"append visible, flush uncertain","code":"TEAM_TASK_PERSISTENCE_UNCONFIRMED"}
        })).unwrap()).unwrap();
        assert_eq!(uncertain.status, "reconcile_required");
        assert!(fixture
            .actions
            .control_submit(
                "runtime-fixture",
                "session-fixture",
                Some("project-fixture"),
                &uuid::Uuid::now_v7().to_string(),
                team_operation(json!({"kind":"team_set_enabled","enabled":false}))
            )
            .is_err());
        let inspect = team_deliver(&fixture, json!({"kind":"team_inspect"})).await;
        fixture
            .actions
            .control_claim(
                "runtime-fixture",
                &inspect.request_id,
                "sdk-fixture",
                &inspect.lease,
            )
            .unwrap();
        team_finish(
            &fixture,
            &inspect,
            true,
            json!([team_task("task-1", 1, "pending")]),
        );
        assert!(
            !fixture
                .actions
                .team_snapshot("session-fixture", Some("project-fixture"), 0, 32)
                .unwrap()
                .reconcile_required
        );
        let disable =
            team_deliver(&fixture, json!({"kind":"team_set_enabled","enabled":false})).await;
        fixture
            .actions
            .control_claim(
                "runtime-fixture",
                &disable.request_id,
                "sdk-fixture",
                &disable.lease,
            )
            .unwrap();
        assert_eq!(
            team_finish(&fixture, &disable, false, json!([])).status,
            "succeeded"
        );
        let snapshot = fixture
            .actions
            .team_snapshot("session-fixture", Some("project-fixture"), 0, 32)
            .unwrap();
        assert!(!snapshot.enabled);
        assert_eq!(snapshot.tasks[0].id, "task-1");
        assert_eq!(
            fixture
                .actions
                .control_get(
                    "session-fixture",
                    Some("project-fixture"),
                    &create.request_id
                )
                .unwrap()
                .status,
            "reconcile_required"
        );
    }

    #[tokio::test]
    async fn team_incomplete_board_and_changed_generation_cannot_publish_a_mirror() {
        let fixture = fixture(false);
        let delivery = team_deliver(&fixture, json!({"kind":"team_inspect"})).await;
        fixture
            .actions
            .control_claim(
                "runtime-fixture",
                &delivery.request_id,
                "sdk-fixture",
                &delivery.lease,
            )
            .unwrap();
        fixture.actions.control_result("runtime-fixture",serde_json::from_value(json!({
            "requestId":delivery.request_id,"sdkSessionId":"sdk-fixture","lease":delivery.lease,
            "snapshot":{"enabled":true,"tasks":[team_task("task-1",1,"pending")],"page":0,"complete":false}
        })).unwrap()).unwrap();
        assert_eq!(
            fixture
                .actions
                .team_snapshot("session-fixture", Some("project-fixture"), 0, 32)
                .unwrap()
                .total,
            0
        );
        fixture
            .actions
            .state
            .lock()
            .unwrap()
            .active
            .as_mut()
            .unwrap()
            .generation
            .push_str("-replaced");
        let result=fixture.actions.control_result("runtime-fixture",serde_json::from_value(json!({
            "requestId":delivery.request_id,"sdkSessionId":"sdk-fixture","lease":delivery.lease,"finalResult":true,"result":{"observed":true}
        })).unwrap()).unwrap();
        assert_eq!(result.status, "reconcile_required");
        assert_eq!(
            fixture
                .actions
                .team_snapshot("session-fixture", Some("project-fixture"), 0, 32)
                .unwrap()
                .total,
            0
        );
    }

    #[tokio::test]
    async fn team_expired_delivery_and_wrong_result_lease_have_no_execution_authority() {
        let fixture = fixture(false);
        let delivery =
            team_deliver(&fixture, json!({"kind":"team_set_enabled","enabled":true})).await;
        {
            let db = fixture.agent.db.lock().unwrap();
            let raw: String = db
                .conn
                .query_row(
                    "SELECT record FROM dsh_controls WHERE request_id=?1",
                    params![delivery.request_id],
                    |r| r.get(0),
                )
                .unwrap();
            let mut value: Value = serde_json::from_str(&raw).unwrap();
            value["expiresAt"] = json!(now_ms() - 1);
            db.conn
                .execute(
                    "UPDATE dsh_controls SET record=?2 WHERE request_id=?1",
                    params![delivery.request_id, value.to_string()],
                )
                .unwrap();
        }
        assert!(fixture
            .actions
            .control_claim(
                "runtime-fixture",
                &delivery.request_id,
                "sdk-fixture",
                &delivery.lease
            )
            .is_err());
        assert_eq!(
            fixture
                .actions
                .control_get(
                    "session-fixture",
                    Some("project-fixture"),
                    &delivery.request_id
                )
                .unwrap()
                .status,
            "interrupted"
        );
        assert!(fixture.actions.control_result("runtime-fixture",serde_json::from_value(json!({"requestId":delivery.request_id,"sdkSessionId":"sdk-fixture","lease":"wrong","finalResult":true})).unwrap()).is_err());
        assert_eq!(
            fixture
                .actions
                .team_snapshot("session-fixture", Some("project-fixture"), 0, 32)
                .unwrap()
                .total,
            0
        );
    }

    #[tokio::test]
    async fn team_snapshot_pages_replace_mirror_only_after_complete_validated_graph() {
        let fixture = fixture(false);
        let delivery = team_deliver(&fixture, json!({"kind":"team_inspect"})).await;
        fixture
            .actions
            .control_claim(
                "runtime-fixture",
                &delivery.request_id,
                "sdk-fixture",
                &delivery.lease,
            )
            .unwrap();
        let first = json!({"requestId":delivery.request_id,"sdkSessionId":"sdk-fixture","lease":delivery.lease,
            "snapshot":{"enabled":true,"tasks":[team_task("task-1",1,"pending")],"page":0,"complete":false}});
        fixture
            .actions
            .control_result(
                "runtime-fixture",
                serde_json::from_value(first.clone()).unwrap(),
            )
            .unwrap();
        assert!(fixture
            .actions
            .control_result("runtime-fixture", serde_json::from_value(first).unwrap())
            .is_err());
        assert_eq!(
            fixture
                .actions
                .team_snapshot("session-fixture", Some("project-fixture"), 0, 32)
                .unwrap()
                .total,
            0
        );
        let mut dependent = team_task("task-2", 1, "pending");
        dependent["blockedBy"] = json!(["task-1"]);
        dependent["ready"] = json!(false);
        fixture.actions.control_result("runtime-fixture",serde_json::from_value(json!({"requestId":delivery.request_id,"sdkSessionId":"sdk-fixture","lease":delivery.lease,
            "snapshot":{"enabled":true,"tasks":[dependent],"page":1,"complete":true}})).unwrap()).unwrap();
        assert_eq!(
            fixture
                .actions
                .team_snapshot("session-fixture", Some("project-fixture"), 0, 32)
                .unwrap()
                .total,
            0
        );
        let complete=fixture.actions.control_result("runtime-fixture",serde_json::from_value(json!({"requestId":delivery.request_id,"sdkSessionId":"sdk-fixture","lease":delivery.lease,"finalResult":true,"result":{"taskCount":2}})).unwrap()).unwrap();
        assert_eq!(complete.status, "succeeded");
        let first = fixture
            .actions
            .team_snapshot("session-fixture", Some("project-fixture"), 0, 1)
            .unwrap();
        let second = fixture
            .actions
            .team_snapshot("session-fixture", Some("project-fixture"), 1, 1)
            .unwrap();
        assert_eq!(first.revision, second.revision);
        assert_eq!(first.total, 2);
        assert_eq!(second.tasks[0].id, "task-2");
    }

    #[tokio::test]
    async fn team_coded_mode_flush_error_preserves_appended_state_and_blocks_further_mutation() {
        for code in ["ENOSPC", "EACCES"] {
            let fixture = fixture(false);
            let delivery =
                team_deliver(&fixture, json!({"kind":"team_set_enabled","enabled":true})).await;
            fixture
                .actions
                .control_claim(
                    "runtime-fixture",
                    &delivery.request_id,
                    "sdk-fixture",
                    &delivery.lease,
                )
                .unwrap();
            // Defense in depth: even if a plugin sends the original coded I/O
            // error instead of its normalized uncertainty code, native admission
            // must retain the visible append and refuse a new mutation.
            let result=fixture.actions.control_result("runtime-fixture",serde_json::from_value(json!({
                "requestId":delivery.request_id,"sdkSessionId":"sdk-fixture","lease":delivery.lease,
                "snapshot":{"enabled":true,"tasks":[],"page":0,"complete":true},"finalResult":true,
                "error":{"message":"mode append is visible but flush failed","code":code}
            })).unwrap()).unwrap();
            assert_eq!(result.status, "reconcile_required");
            assert_eq!(result.error_code.as_deref(), Some(code));
            let snapshot = fixture
                .actions
                .team_snapshot("session-fixture", Some("project-fixture"), 0, 32)
                .unwrap();
            assert!(snapshot.enabled && snapshot.reconcile_required);
            assert!(fixture
                .actions
                .control_submit(
                    "runtime-fixture",
                    "session-fixture",
                    Some("project-fixture"),
                    &uuid::Uuid::now_v7().to_string(),
                    team_operation(json!({"kind":"team_set_enabled","enabled":false}))
                )
                .is_err());
            let inspect = team_deliver(&fixture, json!({"kind":"team_inspect"})).await;
            fixture
                .actions
                .control_claim(
                    "runtime-fixture",
                    &inspect.request_id,
                    "sdk-fixture",
                    &inspect.lease,
                )
                .unwrap();
            team_finish(&fixture, &inspect, true, json!([]));
            assert!(
                !fixture
                    .actions
                    .team_snapshot("session-fixture", Some("project-fixture"), 0, 32)
                    .unwrap()
                    .reconcile_required
            );
        }
    }
}
