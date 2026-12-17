//! Run lifetime belongs to AgentCore. Task-local context reaches every native tool
//! without consulting mutable UI selection or introducing another orchestrator.
use super::{AgentCore, PendingPlan, PlanStep, TurnResult};
use crate::memory::db::Database;
use crate::memory::runs::{now_ms, RunRecord, RunStatus};
use crate::providers::{glm::GlmProvider, router::AiRouter};
use crate::tools::{RiskTier, ToolDefinition, ToolExecutionResult};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use tauri::Emitter;
use tokio::sync::Notify;

#[derive(Clone, Default, Debug, Serialize, Deserialize)]
pub struct RequestContext {
    pub request_id: Option<String>,
    pub thread_id: Option<String>,
    pub project_id: Option<String>,
    pub expected_project_root: Option<String>,
    pub provider_profile_id: Option<String>,
    #[serde(default)]
    pub source_ids: Vec<String>,
    #[serde(default)]
    pub skill_ids: Vec<String>,
    pub task_id: Option<String>,
    pub routine_id: Option<String>,
    pub tool_call: Option<Value>,
}

#[derive(Clone)]
pub struct StagedAction {
    pub id: String,
    pub definition: ToolDefinition,
    pub args: Value,
}
#[derive(Default)]
pub struct RoutineProgress {
    pub next_step: usize,
    pub results: Vec<Value>,
}
pub struct RunContext {
    pub run: RunRecord,
    pub db: Arc<Mutex<Database>>,
    pub provider: GlmProvider,
    pub router: AiRouter,
    pub project_root: Option<std::path::PathBuf>,
    pub sources: Vec<Value>,
    pub skill_instructions: String,
    pub work_context: Option<crate::work_context::WorkContextPacket>,
    work_context_submitted: AtomicBool,
    pub project: Option<Value>,
    pub task: Option<Value>,
    pub routine: Option<crate::daily_work::Routine>,
    pub routine_progress: Mutex<RoutineProgress>,
    pub(super) recovery: Option<super::recovery::RecoveryCheckpoint>,
    pub(super) model_continuation: Mutex<Option<super::ModelContinuation>>,
    pub write_preimages: Mutex<std::collections::HashMap<String, Option<Vec<u8>>>>,
    pub(crate) office_reviews: crate::dsh_office_actions::OfficeReviews,
    pub cancelled: AtomicBool,
    pub cancel_signal: Notify,
    pub approval_signal: Notify,
    pub staged: Mutex<Vec<StagedAction>>,
    pub authorized: Mutex<Vec<StagedAction>>,
    pub app: Option<tauri::AppHandle>,
}

tokio::task_local! { pub static CURRENT_RUN: Arc<RunContext>; }
pub fn current() -> Option<Arc<RunContext>> {
    CURRENT_RUN.try_with(Arc::clone).ok()
}
pub(super) fn tool_failed(result: &ToolExecutionResult) -> bool {
    !result.allowed || result.output["isError"].as_bool() == Some(true)
}
pub(crate) fn inspection_root() -> Result<std::path::PathBuf, String> {
    current()
        .and_then(|run| run.project_root.clone())
        .filter(|root| root.is_dir())
        .ok_or_else(|| {
            "Select a project with an attached folder before inspecting its Git repository or code."
                .into()
        })
}

pub(crate) fn saved_project_root(
    db: &Database,
    project_id: Option<&str>,
) -> Result<std::path::PathBuf, String> {
    let id =
        project_id.ok_or("Select a project with an attached folder before inspecting its code.")?;
    let snapshot = db.workspace_snapshot().map_err(|e| e.to_string())?;
    let project = snapshot
        .projects
        .iter()
        .find(|p| p["id"].as_str() == Some(id))
        .ok_or("The selected project no longer exists")?;
    project["rootPath"]
        .as_str()
        .filter(|path| !path.is_empty())
        .map(std::path::PathBuf::from)
        .filter(|root| root.is_dir())
        .ok_or_else(|| {
            "Attach an existing folder to the selected project before inspecting its code.".into()
        })
}
pub fn captured_thread(db: &Database) -> String {
    current()
        .map(|c| c.run.thread_id.clone())
        .unwrap_or_else(|| {
            db.get_active_thread_id()
                .unwrap_or_else(|_| "thread-1".into())
        })
}

impl RunContext {
    /// A prepared packet is never evidence of provider delivery. Record the
    /// exact captured bytes only when the model loop actually attempts a call.
    pub(super) fn record_work_context_delivery(&self, delivery: &str) -> Result<(), String> {
        self.check()?;
        if !matches!(delivery, "submitted" | "uncertain") {
            return Err("Invalid work-context delivery state".into());
        }
        // Later tool/model steps reuse this request packet. A fresh attempt
        // cannot undo evidence that an earlier provider call received it.
        if delivery == "uncertain" && self.work_context_submitted.load(Ordering::Acquire) {
            return Ok(());
        }
        let Some(mut packet) = self.work_context.clone() else {
            return Ok(());
        };
        packet.delivery = delivery.into();
        {
            let db = self.db.lock().map_err(|error| error.to_string())?;
            crate::work_context::record_packet(&db, &packet)?;
        }
        if delivery == "submitted" {
            self.work_context_submitted.store(true, Ordering::Release);
        }
        self.event(None, RunStatus::Running, json!({"work_context": packet}))
    }
    pub(super) fn guard_recovery_action(&self, name: &str, args: &Value) -> Result<(), String> {
        let Some(recovery) = &self.recovery else {
            return Ok(());
        };
        if super::recovery::refreshable_inspection(name) {
            return Ok(());
        }
        let duplicate = recovery.blocked_actions.iter().any(|(tool, previous)| {
            if tool != name {
                return false;
            }
            if previous == args {
                return true;
            }
            name == "fs.write"
                && previous["content"] == args["content"]
                && previous["path"]
                    .as_str()
                    .zip(args["path"].as_str())
                    .is_some_and(|(old, new)| {
                        super::recovery::same_write_target(old, new, self.project_root.as_deref())
                    })
        });
        if duplicate {
            Err("This action was already started or completed in the recovered run. It cannot be replayed; inspect the result and plan distinct remaining work.".into())
        } else {
            Ok(())
        }
    }
    pub fn check(&self) -> Result<(), String> {
        if self.cancelled.load(Ordering::Acquire) {
            Err("Run cancelled; no more tools or response updates are accepted".into())
        } else {
            Ok(())
        }
    }
    pub fn event(
        &self,
        step: Option<&str>,
        status: RunStatus,
        detail: Value,
    ) -> Result<(), String> {
        self.check()?;
        let event = self
            .db
            .lock()
            .map_err(|e| e.to_string())?
            .run_event(&self.run.id, step, status, detail)
            .map_err(|e| e.to_string())?;
        if let Some(app) = &self.app {
            let _ = app.emit("run-event", &event);
        }
        Ok(())
    }
    pub fn before_tool(&self, definition: &ToolDefinition, args: &Value) -> Result<String, String> {
        self.check()?;
        crate::tools::validate_tool_args(&definition.schema, args).map_err(|e| e.to_string())?;
        self.guard_recovery_action(&definition.name, args)?;
        let authorized = {
            let mut approved = self.authorized.lock().map_err(|e| e.to_string())?;
            approved
                .iter()
                .position(|a| a.definition.name == definition.name && a.args == *args)
                .map(|i| approved.remove(i))
        };
        let id = if let Some(action) = authorized {
            action.id
        } else {
            let id = self
                .db
                .lock()
                .map_err(|e| e.to_string())?
                .plan_action(
                    &self.run.id,
                    &definition.name,
                    args,
                    &format!("{:?}", definition.tier),
                )
                .map_err(|e| e.to_string())?;
            if definition.tier != RiskTier::Green {
                self.staged
                    .lock()
                    .map_err(|e| e.to_string())?
                    .push(StagedAction {
                        id,
                        definition: definition.clone(),
                        args: args.clone(),
                    });
                self.approval_signal.notify_one();
                return Err("Interactive approval required; tool has not run".into());
            }
            id
        };
        self.check()?;
        self.db
            .lock()
            .map_err(|e| e.to_string())?
            .action_status(&id, "running", None)
            .map_err(|e| e.to_string())?;
        self.event(
            Some(&id),
            RunStatus::Running,
            json!({"tool":definition.name,"message":definition.description}),
        )?;
        Ok(id)
    }
    pub fn after_tool(
        &self,
        id: &str,
        result: &Result<ToolExecutionResult, String>,
    ) -> Result<(), String> {
        self.check()?;
        let (status, outcome) = match result {
            Ok(r) if r.output["isError"].as_bool() == Some(true) => ("failed", r.output.clone()),
            Ok(r) if !r.allowed => ("refused", r.output.clone()),
            Ok(r) => ("completed", r.output.clone()),
            Err(e) => ("failed", json!({"error":e})),
        };
        self.db
            .lock()
            .map_err(|e| e.to_string())?
            .action_status(id, status, Some(&outcome))
            .map_err(|e| e.to_string())?;
        self.event(
            Some(id),
            RunStatus::Running,
            json!({"outcome":status,"result":outcome}),
        )
    }
}

impl AgentCore {
    pub async fn confirm_plan_explicit(
        &self,
        id: &str,
        explicit_red: bool,
    ) -> Result<(PendingPlan, Vec<ToolExecutionResult>), String> {
        let (run_id, value) = self
            .db
            .lock()
            .map_err(|e| e.to_string())?
            .approval_plan(id)
            .map_err(|e| e.to_string())?
            .ok_or("Plan not found")?;
        let mut plan: PendingPlan =
            serde_json::from_value(value.clone()).map_err(|e| e.to_string())?;
        let context = self
            .runs
            .lock()
            .map_err(|e| e.to_string())?
            .get(&run_id)
            .cloned()
            .ok_or("Execution was interrupted; reconcile before creating a new plan")?;
        context.check()?;
        let pending = plan
            .pending_tools
            .clone()
            .filter(|tools| !tools.is_empty())
            .ok_or("Plan has no executable actions")?;
        let current_plan = self
            .pending_plans
            .lock()
            .map_err(|e| e.to_string())?
            .iter()
            .find(|p| p.id == id)
            .cloned()
            .ok_or("Plan no longer active")?;
        if serde_json::to_value(current_plan).map_err(|e| e.to_string())? != value {
            return Err("Plan changed; review a new preview".into());
        }
        let mut actions = vec![];
        for call in &pending {
            let name = call["function"]["name"]
                .as_str()
                .ok_or("Invalid planned tool")?;
            let definition = self
                .tools
                .get(name)
                .ok_or("Tool no longer available")?
                .clone();
            let raw = &call["function"]["arguments"];
            let args = if let Some(raw) = raw.as_str() {
                serde_json::from_str(raw).map_err(|e| e.to_string())?
            } else {
                raw.clone()
            };
            crate::tools::validate_tool_args(&definition.schema, &args)
                .map_err(|e| e.to_string())?;
            if definition.tier == RiskTier::Red && plan.tier != RiskTier::Red {
                return Err("Risk tier changed; review a new Red preview".into());
            }
            let requested_id = call["id"].as_str();
            if crate::dsh_office_actions::is_office(&definition.name) && requested_id.is_none() {
                return Err("Office confirmation requires its exact captured native action identity".into());
            }
            let action_id = if let Some(staged) = context
                .staged
                .lock()
                .map_err(|e| e.to_string())?
                .iter()
                .find(|a| requested_id.is_none_or(|id| a.id == id) && a.definition.name == definition.name && a.args == args)
            {
                staged.id.clone()
            } else {
                self.db
                    .lock()
                    .map_err(|e| e.to_string())?
                    .plan_action(
                        &run_id,
                        &definition.name,
                        &args,
                        &format!("{:?}", definition.tier),
                    )
                    .map_err(|e| e.to_string())?
            };
            actions.push(StagedAction {
                id: action_id,
                definition,
                args,
            });
        }
        for action in &actions {
            if action.definition.name == "fs.write" {
                let raw = action.args["path"].as_str().ok_or("Missing write path")?;
                let path = planned_path(&context, raw);
                let actual = if path.exists() {
                    Some(std::fs::read(&path).map_err(|e| e.to_string())?)
                } else {
                    None
                };
                if context
                    .write_preimages
                    .lock()
                    .map_err(|e| e.to_string())?
                    .get(raw)
                    .is_some_and(|expected| expected != &actual)
                {
                    return Err(
                        "The file changed after the preview. Prepare a new diff before confirming."
                            .into(),
                    );
                }
            }
        }
        crate::dsh_office_actions::check_confirmation(context.clone(), &actions).await?;
        self.db
            .lock()
            .map_err(|e| e.to_string())?
            .consume_approval(id, &value, explicit_red)
            .map_err(|e| e.to_string())?;
        let confirmed = async {
        *context.authorized.lock().map_err(|e|e.to_string())?=actions.clone();
        context.event(None,RunStatus::Running,json!({"message":"Confirmation accepted","plan_id":id}))?;
        plan.status="executing".into();
        let executed=CURRENT_RUN.scope(context.clone(),async {
            let mut results=vec![];
            for action in actions {
                context.check()?;
                let result = if crate::dsh_office_actions::is_office(&action.definition.name) {
                    // Its supervised worker must settle the exact file/receipt
                    // outcome before cancellation can discard the caller.
                    self.tools.invoke(&action.definition.name, action.args).await
                } else {
                    tokio::select! {biased;_=context.cancel_signal.notified()=>Err("Run cancelled".into()),result=self.tools.invoke(&action.definition.name,action.args)=>result}
                };
                let result = result?;
                let failed = tool_failed(&result);
                results.push(result);
                if failed { break; }
            }
            Ok::<_,String>(results)
        }).await;
        context.check()?;
        let results=executed?;
        let failed = results.iter().any(tool_failed);
        plan.status=if failed {"failed"} else {"done"}.into();
        plan.current_step_index=results.iter().take_while(|result| !tool_failed(result)).count();
        for (index, step) in plan.steps.iter_mut().enumerate() {step.completed=results.get(index).is_some_and(|result| !tool_failed(result));}
        plan.result_summary=Some(super::synthesize_operator_turn(&plan.heard,&results).1);
        plan.undoable=self.db.lock().map_err(|e|e.to_string())?.valid_inverse(&run_id)?.is_some();
        if let Some(stored)=self.pending_plans.lock().map_err(|e|e.to_string())?.iter_mut().find(|p|p.id==id) {*stored=plan.clone();}
        let continuation = context.model_continuation.lock().map_err(|e| e.to_string())?.take();
        if failed {
            context.authorized.lock().map_err(|e| e.to_string())?.clear();
            context.staged.lock().map_err(|e| e.to_string())?.clear();
            let response = if let Some(continuation) = continuation {
                CURRENT_RUN.scope(context.clone(), async {
                    tokio::select! {biased; _=context.cancel_signal.notified()=>Err("Run cancelled".into()), response=self.resume_model_loop(continuation,&results)=>response}
                }).await?
            } else {
                let (say,show)=super::synthesize_operator_turn(&plan.heard,&results);
                TurnResult {run_id:Some(run_id.clone()),say,show,pending_plan:None,tool_calls:results.clone(),latency_ms:0,ttft_ms:0,tokens:0}
            };
            let response=self.finish_request(context.clone(),Ok(response),&plan.heard).await?;
            plan.result_summary=Some(response.show);
            if let Some(stored)=self.pending_plans.lock().map_err(|e|e.to_string())?.iter_mut().find(|stored| stored.id==id) {*stored=plan.clone();}
            return Ok((plan,results));
        }
        if let Some(continuation) = continuation {
            context.staged.lock().map_err(|e| e.to_string())?.clear();
            let resumed = CURRENT_RUN.scope(context.clone(), async {
                tokio::select! {
                    biased;
                    _ = context.cancel_signal.notified() => Err("Run cancelled".into()),
                    result = self.resume_model_loop(continuation, &results) => result,
                }
            }).await?;
            context.check()?;
            if resumed.pending_plan.is_some() {
                let response = self.finish_request(context.clone(), Ok(resumed), &context.run.utterance).await?;
                return Ok((response.pending_plan.ok_or("Continued approval preview is missing")?, results));
            }
            let response = if context.routine.is_some() {
                {
                    let mut progress = context.routine_progress.lock().map_err(|e| e.to_string())?;
                    let step = progress.next_step;
                    progress.results.push(json!({"step":step,"say":resumed.say,"show":resumed.show,"tools":resumed.tool_calls}));
                    progress.next_step += 1;
                }
                let continued = CURRENT_RUN.scope(context.clone(), self.execute_routine(context.clone())).await;
                self.finish_request(context.clone(), continued, &context.run.utterance).await?
            } else {
                self.finish_request(context.clone(), Ok(resumed), &context.run.utterance).await?
            };
            if let Some(next) = response.pending_plan { return Ok((next, results)); }
            plan.result_summary = Some(response.show);
        } else if context.routine.is_some() {
            context.staged.lock().map_err(|e|e.to_string())?.clear();
            {
                let mut progress=context.routine_progress.lock().map_err(|e|e.to_string())?;
                let step=progress.next_step;
                progress.results.push(json!({"step":step,"tools":results}));
                progress.next_step+=1;
            }
            let continued=CURRENT_RUN.scope(context.clone(),self.execute_routine(context.clone())).await;
            let response=self.finish_request(context.clone(),continued,&context.run.utterance).await?;
            if let Some(next)=response.pending_plan {return Ok((next,results));}
            plan.result_summary=Some(response.show);
        } else {
            context.staged.lock().map_err(|e|e.to_string())?.clear();
            let (say,show)=super::synthesize_operator_turn(&plan.heard,&results);
            let response=self.finish_request(context.clone(),Ok(TurnResult {run_id:Some(run_id.clone()),say,show,pending_plan:None,tool_calls:results.clone(),latency_ms:0,ttft_ms:0,tokens:0}),&plan.heard).await?;
            plan.result_summary=Some(response.show);
        }
        if let Some(stored) = self.pending_plans.lock().map_err(|e| e.to_string())?.iter_mut().find(|stored| stored.id == id) { *stored = plan.clone(); }
        Ok((plan,results))
        }.await;
        confirmed.map_err(|error| self.fail_request(&context, error))
    }

    pub async fn execute_request(
        &self,
        utterance: &str,
        mode: &str,
        request: RequestContext,
    ) -> Result<TurnResult, String> {
        self.execute_request_with_recovery(utterance, mode, request, None)
            .await
    }

    pub(super) async fn execute_request_with_recovery(
        &self,
        utterance: &str,
        mode: &str,
        mut request: RequestContext,
        recovery_request: Option<super::recovery::RecoveryRequest>,
    ) -> Result<TurnResult, String> {
        let stop_epoch = self.stop_epoch.load(Ordering::SeqCst);
        if let Some(id) = &request.request_id {
            if self
                .stopped_request_ids
                .lock()
                .map_err(|e| e.to_string())?
                .contains(id)
            {
                return Err("Request was cancelled before execution".into());
            }
        }
        let started = std::time::Instant::now();
        let confirmation = utterance.trim().to_lowercase();
        if ["go ahead", "confirm"].contains(&confirmation.as_str()) {
            let thread = {
                let db = self.db.lock().map_err(|e| e.to_string())?;
                request
                    .thread_id
                    .clone()
                    .unwrap_or_else(|| captured_thread(&db))
            };
            let plan = self
                .pending_plans
                .lock()
                .map_err(|e| e.to_string())?
                .iter()
                .rev()
                .find(|plan| {
                    plan.status == "awaiting_confirm"
                        && plan.run_id.as_ref().is_some_and(|id| {
                            self.runs.lock().is_ok_and(|runs| {
                                runs.get(id).is_some_and(|run| run.run.thread_id == thread)
                            })
                        })
                })
                .cloned()
                .ok_or("No active plan awaits confirmation in this conversation")?;
            let (plan, results) = self
                .confirm_plan_explicit(&plan.id, confirmation == "confirm")
                .await?;
            let (say, show) = super::synthesize_operator_turn(&plan.heard, &results);
            return Ok(TurnResult {
                run_id: plan.run_id.clone(),
                say: crate::voice::normalize_for_speech(&say),
                show: plan
                    .diff
                    .clone()
                    .filter(|_| plan.status == "awaiting_confirm")
                    .or_else(|| plan.result_summary.clone())
                    .unwrap_or(show),
                pending_plan: if plan.status == "awaiting_confirm" {
                    Some(plan)
                } else {
                    None
                },
                tool_calls: results,
                latency_ms: started.elapsed().as_millis() as u64,
                ttft_ms: 0,
                tokens: 0,
            });
        }
        let routine = if let Some(id) = &request.routine_id {
            let snapshot = self
                .db
                .lock()
                .map_err(|e| e.to_string())?
                .workspace_snapshot()
                .map_err(|e| e.to_string())?;
            let value = snapshot
                .routines
                .iter()
                .find(|record| record["id"].as_str() == Some(id))
                .ok_or("Routine no longer exists")?;
            let routine: crate::daily_work::Routine =
                serde_json::from_value(value.clone()).map_err(|e| e.to_string())?;
            if request.project_id.is_some() && request.project_id != routine.project_id {
                return Err("Routine belongs to another project".into());
            }
            request.project_id = routine.project_id.clone();
            Some(routine)
        } else if let Some(call) = &request.tool_call {
            let name = call["name"].as_str().ok_or("Missing action name")?;
            let definition = self.tools.get(name).ok_or("Action is unavailable")?;
            crate::tools::validate_tool_args(&definition.schema, &call["args"])
                .map_err(|e| e.to_string())?;
            Some(crate::daily_work::Routine {
                id: uuid::Uuid::now_v7().to_string(),
                name: definition.description.clone(),
                project_id: request.project_id.clone(),
                steps: vec![crate::daily_work::RoutineStep::Tool {
                    tool: name.into(),
                    args: call["args"].clone(),
                }],
                source_ids: request.source_ids.clone(),
                pinned: false,
                updated_at: chrono::Utc::now().to_rfc3339(),
            })
        } else {
            None
        };
        let skill_instructions = crate::extensions::selected_instructions(
            &*self.db.lock().map_err(|e| e.to_string())?,
            &request.skill_ids,
        )?;
        let mut provider = self.glm.lock().map_err(|e| e.to_string())?.clone();
        let mut router = self.router.lock().map_err(|e| e.to_string())?.clone();
        if let Some(id) = request.provider_profile_id.as_deref() {
            // Explicit selection and fallback policy are captured for this run.
            provider = router.pin_for_request(id, &provider)?;
        }
        let provider_profile_id = request
            .provider_profile_id
            .clone()
            .or_else(|| router.get_active_model().map(|m| m.id.clone()));
        let provider_route_fingerprint = if cfg!(windows) {
            Some(super::recovery::provider_route_fingerprint(
                &provider, &router,
            )?)
        } else {
            None
        };
        let app = self.app.lock().map_err(|e| e.to_string())?.clone();
        let (run, root, sources, project, task, recovery, work_context) = {
            let db = self.db.lock().map_err(|e| e.to_string())?;
            let thread = request
                .thread_id
                .clone()
                .unwrap_or_else(|| captured_thread(&db));
            db.ensure_thread_exists(&thread, "New conversation")
                .map_err(|e| e.to_string())?;
            let snapshot = db.workspace_snapshot().map_err(|e| e.to_string())?;
            let sources = crate::daily_work::resolve_sources(&snapshot, &request.source_ids)?;
            let project = request
                .project_id
                .as_ref()
                .and_then(|id| {
                    snapshot
                        .projects
                        .iter()
                        .find(|p| p["id"].as_str() == Some(id))
                })
                .cloned();
            let task = if let Some(id) = &request.task_id {
                let task = snapshot
                    .items
                    .iter()
                    .find(|t| t["id"].as_str() == Some(id) && t["type"] == "task")
                    .ok_or("Selected task no longer exists")?;
                if task["projectId"].as_str().filter(|id| !id.is_empty())
                    != request.project_id.as_deref()
                {
                    return Err("Selected task belongs to another project".into());
                }
                Some(task.clone())
            } else {
                None
            };
            let root = if let Some(id) = &request.project_id {
                let project = snapshot
                    .projects
                    .iter()
                    .find(|p| p["id"].as_str() == Some(id))
                    .ok_or("Project no longer exists")?;
                project["rootPath"]
                    .as_str()
                    .filter(|p| !p.is_empty())
                    .map(std::path::PathBuf::from)
            } else {
                None
            };
            if let Some(expected) = &request.expected_project_root {
                let actual = project
                    .as_ref()
                    .and_then(|project| project["rootPath"].as_str())
                    .unwrap_or("");
                if expected != actual {
                    return Err("The workflow project folder changed. Review the new folder before starting another workflow.".into());
                }
            }
            let needs_context = routine.as_ref().is_none_or(|routine| {
                routine.steps.iter().any(|step| matches!(step, crate::daily_work::RoutineStep::Prompt { .. }))
            });
            let work_context_request = crate::work_context::WorkContextRequest {
                scope: crate::work_context::WorkContextScope {
                    project_id: request.project_id.clone(),
                    expected_project_root: project.as_ref().and_then(|value| value["rootPath"].as_str()).filter(|value| !value.is_empty()).map(str::to_owned),
                },
                query: utterance.into(), selected_node_ids: Vec::new(),
                thread_id: Some(thread.clone()), harness_session_id: None,
            };
            if needs_context {
                crate::work_context::validate_pending_owner(&db, &work_context_request)?;
            }
            let run = RunRecord {
                id: uuid::Uuid::now_v7().to_string(),
                request_id: request.request_id,
                thread_id: thread,
                project_id: request.project_id,
                provider_profile_id,
                utterance: utterance.into(),
                status: "queued".into(),
                created_at: now_ms(),
                updated_at: now_ms(),
            };
            let recovery = if let Some(recovery) = &recovery_request {
                let events = db.run_events(&recovery.run_id).map_err(|e| e.to_string())?;
                super::recovery::require_provider_route(
                    &events,
                    provider_route_fingerprint
                        .as_deref()
                        .ok_or("Verified recovery requires a captured provider route")?,
                )?;
                Some(db.create_recovery_run(&run, recovery)?)
            } else {
                db.create_run(&run).map_err(|e| e.to_string())?;
                None
            };
            // Persist the run's exact conversation owner before selecting its
            // context. Tool-only routines never submit a model request.
            let prepared_context = (|| -> Result<_, String> {
                if !needs_context { return Ok(None); }
                let mut packet = crate::work_context::prepare(&db, &work_context_request)?;
                if packet.blocked {
                    return Err(format!("Work context needs review before sending: {}", packet.warnings.join(" ")));
                }
                packet.request_id = Some(run.request_id.clone().unwrap_or_else(|| run.id.clone()));
                crate::work_context::record_packet(&db, &packet)?;
                Ok(Some(packet))
            })();
            let work_context = match prepared_context {
                Ok(packet) => packet,
                Err(error) => {
                    let event = db.fail_run_records(&run.id, false, json!({"error":error,"stage":"work_context_preparation"}))
                        .map_err(|failure| format!("{error}; could not settle failed context preparation: {failure}"))?;
                    if let (Some(event), Some(app)) = (event, &app) { let _ = app.emit("run-event", event); }
                    return Err(error);
                }
            };
            (run, root, sources, project, task, recovery, work_context)
        };
        let context = Arc::new(RunContext {
            run,
            db: self.db.clone(),
            provider,
            router,
            project_root: root,
            sources,
            skill_instructions,
            work_context,
            work_context_submitted: AtomicBool::new(false),
            project,
            task,
            routine,
            recovery,
            routine_progress: Mutex::new(RoutineProgress::default()),
            model_continuation: Mutex::new(None),
            write_preimages: Mutex::new(std::collections::HashMap::new()),
            office_reviews: crate::dsh_office_actions::OfficeReviews::default(),
            cancelled: AtomicBool::new(false),
            cancel_signal: Notify::new(),
            approval_signal: Notify::new(),
            staged: Mutex::new(vec![]),
            authorized: Mutex::new(vec![]),
            app,
        });
        let executed = async {
        self.db.lock().map_err(|e|e.to_string())?.insert_message(&crate::memory::db::DbMessage {id:format!("msg-{}-user",context.run.id),thread_id:context.run.thread_id.clone(),role:"user".into(),say:Some(utterance.into()),show:None,latency_ms:None,created_at:now_ms()/1000}).map_err(|e|e.to_string())?;
        if !self.register_run_context(context.clone(), stop_epoch)? {
            context.cancelled.store(true, Ordering::Release);
            return Err("Request was cancelled before execution".into());
        }
        context.event(None,RunStatus::Queued,json!({"heard":utterance,"request_id":context.run.request_id,"thread_id":context.run.thread_id,"project_id":context.run.project_id,"provider_profile_id":context.run.provider_profile_id,"provider_route_fingerprint":provider_route_fingerprint,"sources":context.sources,"task":context.task,"project":context.project,"skill_ids":request.skill_ids,"routine_id":request.routine_id,"recovery_from_run":context.recovery.as_ref().map(|recovery|&recovery.source_run_id)}))?;
        context.event(None,RunStatus::Running,json!({"message":"Understanding request"}))?;
        let result=CURRENT_RUN.scope(context.clone(),async {
            if context.routine.is_some() {return self.execute_routine(context.clone()).await;}
            tokio::select! {
                biased;
                _=context.cancel_signal.notified()=>Err("Run cancelled".into()),
                _=context.approval_signal.notified()=>Ok(TurnResult {run_id:None,say:String::new(),show:String::new(),pending_plan:None,tool_calls:vec![],latency_ms:started.elapsed().as_millis() as u64,ttft_ms:0,tokens:0}),
                result=async {if let Some(recovery)=&context.recovery {self.execute_recovery_model(recovery).await} else {self.execute_turn_inner(utterance,mode).await}}=>result,
            }
        }).await;
        context.check()?;
        self.finish_request(context.clone(),result,utterance).await
        }.await;
        executed.map_err(|error| self.fail_request(&context, error))
    }

    async fn finish_request(
        &self,
        context: Arc<RunContext>,
        result: Result<TurnResult, String>,
        utterance: &str,
    ) -> Result<TurnResult, String> {
        if result.is_ok() {
            if let Err(error) = crate::dsh_office_actions::prepare(context.clone()).await {
                return Err(self.fail_request(&context, error));
            }
        }
        context.check().map_err(|error| self.fail_request(&context, error))?;
        let finished = (|| match result {
            Ok(mut result) => {
                result.run_id = Some(context.run.id.clone());
                result.say = crate::voice::normalize_for_speech(&result.say);
                let staged = context.staged.lock().map_err(|e| e.to_string())?.clone();
                if !staged.is_empty() {
                    let tier = if staged.iter().any(|a| a.definition.tier == RiskTier::Red) {
                        RiskTier::Red
                    } else {
                        RiskTier::Amber
                    };
                    let plan=PendingPlan {id:uuid::Uuid::now_v7().to_string(),run_id:Some(context.run.id.clone()),expires_at:if tier==RiskTier::Amber {Some(now_ms()+8000)} else {None},heard:utterance.into(),steps:staged.iter().map(|a|PlanStep {description:a.definition.description.clone(),tier:a.definition.tier,completed:false}).collect(),current_step_index:0,diff:Some(serde_json::to_string_pretty(&staged.iter().map(|a|json!({"tool":a.definition.name,"arguments":a.args})).collect::<Vec<_>>()).map_err(|e|e.to_string())?),filename:None,tier,status:"awaiting_confirm".into(),result_summary:Some("Preview only; nothing has executed.".into()),undoable:false,pending_tools:Some(staged.iter().map(|a|json!({"id":a.id,"function":{"name":a.definition.name,"arguments":a.args}})).collect())};
                    result.say = if tier == RiskTier::Amber {
                        "Review the preview and say go ahead within eight seconds.".into()
                    } else {
                        "Review the full details and say confirm to continue.".into()
                    };
                    result.show = plan.diff.clone().unwrap_or_default();
                    result.pending_plan = Some(plan);
                }
                if let Some(plan) = &mut result.pending_plan {
                    plan.run_id = Some(context.run.id.clone());
                    plan.undoable = false;
                    if let Some(calls) = &plan.pending_tools {
                        plan.diff = Some(action_preview(&context, calls)?);
                        result.show = plan.diff.clone().unwrap_or_default();
                    }
                }
                {
                    let db = self.db.lock().map_err(|e| e.to_string())?;
                    db.conn.execute("INSERT INTO messages(id,thread_id,role,say,show,latency_ms,created_at) VALUES(?1,?2,'assistant',?3,?4,?5,?6) ON CONFLICT(id) DO UPDATE SET say=excluded.say,show=excluded.show,latency_ms=excluded.latency_ms",rusqlite::params![format!("msg-{}-assistant",context.run.id),context.run.thread_id,result.say,result.show,result.latency_ms,now_ms()/1000]).map_err(|e|e.to_string())?;
                }
                if let Some(plan) = &mut result.pending_plan {
                    let value = serde_json::to_value(&*plan).map_err(|e| e.to_string())?;
                    self.db
                        .lock()
                        .map_err(|e| e.to_string())?
                        .save_approval(
                            &plan.id,
                            &context.run.id,
                            &value,
                            &format!("{:?}", plan.tier),
                        )
                        .map_err(|e| e.to_string())?;
                    self.pending_plans
                        .lock()
                        .map_err(|e| e.to_string())?
                        .retain(|p| p.id != plan.id);
                    self.pending_plans
                        .lock()
                        .map_err(|e| e.to_string())?
                        .push(plan.clone());
                    context.event(None, RunStatus::AwaitingConfirmation, json!({"plan":plan}))?;
                    if plan.tier == RiskTier::Amber {
                        let context = context.clone();
                        let id = plan.id.clone();
                        let runs = self.runs.clone();
                        tokio::spawn(async move {
                            tokio::time::sleep(std::time::Duration::from_secs(8)).await;
                            let expired = context
                                .db
                                .lock()
                                .ok()
                                .and_then(|db| db.expire_approval(&id).ok())
                                .flatten();
                            if let Some(mut event) = expired {
                                context.cancelled.store(true, Ordering::Release);
                                context.cancel_signal.notify_one();
                                let _ = context.office_reviews.discard();
                                event.detail = json!({"message":"Preview expired after eight seconds; nothing was executed","plan_id":id});
                                if let Some(app) = &context.app {
                                    let _ = app.emit("run-event", event);
                                }
                                if let Ok(mut runs) = runs.lock() {
                                    runs.remove(&context.run.id);
                                }
                            }
                        });
                    }
                } else {
                    if result.tool_calls.iter().any(tool_failed) {
                        let detail = json!({"say":result.say,"show":result.show,"latency_ms":result.latency_ms,"tools":result.tool_calls.iter().map(crate::tools::web_content::model_evidence).collect::<Vec<_>>(),"message":"An external tool failed or refused the request. Remaining actions were not executed; no automatic retry."});
                        let event = context
                            .db
                            .lock()
                            .map_err(|e| e.to_string())?
                            .fail_run_records(&context.run.id, false, detail)
                            .map_err(|e| e.to_string())?;
                        if let (Some(event), Some(app)) = (event, &context.app) {
                            let _ = app.emit("run-event", event);
                        }
                        context.cancelled.store(true, Ordering::Release);
                    } else {
                        context.event(None,RunStatus::Completed,json!({"say":result.say,"show":result.show,"latency_ms":result.latency_ms}))?;
                    }
                    context.office_reviews.discard()?;
                    self.runs
                        .lock()
                        .map_err(|e| e.to_string())?
                        .remove(&context.run.id);
                }

                Ok(result)
            }
            Err(error) => Err(error),
        })();
        finished.map_err(|error| self.fail_request(&context, error))
    }

    fn fail_request(&self, context: &RunContext, error: String) -> String {
        let cancelled = context.cancelled.swap(true, Ordering::AcqRel);
        context.cancel_signal.notify_one();
        let mut cleanup_errors = Vec::new();
        if let Err(failure) = context.office_reviews.discard() {
            cleanup_errors.push(format!("Office reviews: {failure}"));
        }
        let completed = match context.routine_progress.lock() {
            Ok(progress) => progress.results.clone(),
            Err(failure) => {
                cleanup_errors.push(format!("Routine state: {failure}"));
                Vec::new()
            }
        };
        let terminal = self
            .db
            .lock()
            .map_err(|failure| failure.to_string())
            .and_then(|db| {
                db.fail_run_records(
                    &context.run.id,
                    cancelled,
                    json!({"error":error,"completed_steps":completed}),
                )
                .map_err(|failure| failure.to_string())
            });
        match terminal {
            Ok(Some(event)) => {
                if let Some(app) = &context.app {
                    let _ = app.emit("run-event", event);
                }
            }
            Ok(None) => {} // A concurrent stop or completed turn already persisted its terminal event.
            Err(failure) => cleanup_errors.push(format!("Run history: {failure}")),
        }
        match self.pending_plans.lock() {
            Ok(mut plans) => {
                for plan in plans.iter_mut().filter(|plan| {
                    plan.run_id.as_deref() == Some(&context.run.id)
                        && matches!(plan.status.as_str(), "awaiting_confirm" | "executing")
                }) {
                    plan.status = if cancelled { "cancelled" } else { "failed" }.into();
                    plan.result_summary = Some(error.clone());
                    plan.undoable = false;
                }
            }
            Err(failure) => cleanup_errors.push(format!("Pending plans: {failure}")),
        }
        match self.runs.lock() {
            Ok(mut runs) => {
                runs.remove(&context.run.id);
            }
            Err(failure) => cleanup_errors.push(format!("Active runs: {failure}")),
        }
        if cleanup_errors.is_empty() {
            error
        } else {
            format!(
                "{error}. Could not finish cleanup: {}. Reconcile run history before retrying.",
                cleanup_errors.join("; ")
            )
        }
    }

    fn register_run_context(&self, context: Arc<RunContext>, epoch: u64) -> Result<bool, String> {
        // Serialize registration with stop, including companion/legacy requests
        // that are still preparing and have not appeared in the desktop UI.
        let mut runs = self.runs.lock().map_err(|e| e.to_string())?;
        let stopped = self.stopped_request_ids.lock().map_err(|e| e.to_string())?;
        if self.stop_epoch.load(Ordering::SeqCst) != epoch
            || context
                .run
                .request_id
                .as_ref()
                .is_some_and(|id| stopped.contains(id))
        {
            return Ok(false);
        }
        runs.insert(context.run.id.clone(), context);
        Ok(true)
    }

    pub fn cancel_all_runs(&self, request_ids: &[String]) -> Result<(usize, Vec<String>), String> {
        let ids = {
            let runs = self.runs.lock().map_err(|e| e.to_string())?;
            self.stop_epoch.fetch_add(1, Ordering::SeqCst);
            let mut stopped = self.stopped_request_ids.lock().map_err(|e| e.to_string())?;
            stopped.extend(request_ids.iter().cloned());
            stopped.extend(
                runs.values()
                    .filter_map(|context| context.run.request_id.clone()),
            );
            runs.keys().cloned().collect::<Vec<_>>()
        };
        let mut cancelled = 0;
        let mut errors = Vec::new();
        for id in ids {
            match self.cancel_run(&id) {
                Ok(()) => cancelled += 1,
                Err(error) => {
                    // Finishing concurrently with stop is already terminal, not a stop failure.
                    if self
                        .runs
                        .lock()
                        .map_err(|e| e.to_string())?
                        .contains_key(&id)
                    {
                        errors.push(format!("Run {id}: {error}"));
                    }
                }
            }
        }
        Ok((cancelled, errors))
    }

    /// Close registration and signal existing contexts without database I/O.
    /// Native owners may hold their authority/database boundary during this
    /// fence; durable cancellation is completed after those guards are released.
    pub(crate) fn fence_requests(&self, request_ids: &[String]) -> Result<Vec<String>, String> {
        if request_ids.iter().any(|id|id.is_empty() || id.len()>200) {
            return Err("Invalid request identity".into());
        }
        let runs=self.runs.lock().map_err(|e|e.to_string())?;
        let mut stopped=self.stopped_request_ids.lock().map_err(|e|e.to_string())?;
        stopped.extend(request_ids.iter().cloned());
        let mut ids=Vec::new();
        for context in runs.values().filter(|context|context.run.request_id.as_ref().is_some_and(|id|request_ids.contains(id))) {
            context.cancelled.store(true,Ordering::Release);
            context.cancel_signal.notify_one();
            ids.push(context.run.id.clone());
        }
        Ok(ids)
    }

    pub fn cancel_request(&self, request_id: &str) -> Result<(), String> {
        let ids=self.fence_requests(&[request_id.to_owned()])?;
        for id in ids {
            if let Err(error) = self.cancel_run(&id) {
                if self
                    .runs
                    .lock()
                    .map_err(|e| e.to_string())?
                    .contains_key(&id)
                {
                    return Err(error);
                }
            }
        }
        Ok(())
    }

    pub fn cancel_run(&self, id: &str) -> Result<(), String> {
        let context = self
            .runs
            .lock()
            .map_err(|e| e.to_string())?
            .get(id)
            .cloned()
            .ok_or("Run has already ended")?;
        context.cancelled.store(true, Ordering::Release);
        context.cancel_signal.notify_one();
        context.office_reviews.discard()?;
        let event = self
            .db
            .lock()
            .map_err(|e| e.to_string())?
            .cancel_run_records(id)
            .map_err(|e| e.to_string())?;
        if let Some(app) = &context.app {
            let _ = app.emit("run-event", event);
        }
        for plan in self
            .pending_plans
            .lock()
            .map_err(|e| e.to_string())?
            .iter_mut()
            .filter(|p| p.run_id.as_deref() == Some(id))
        {
            plan.status = "cancelled".into();
            plan.undoable = false;
        }
        self.phrase_bank.barge_in();
        self.runs.lock().map_err(|e| e.to_string())?.remove(id);
        Ok(())
    }
}

fn empty_turn() -> TurnResult {
    TurnResult {
        run_id: None,
        say: String::new(),
        show: String::new(),
        pending_plan: None,
        tool_calls: vec![],
        latency_ms: 0,
        ttft_ms: 0,
        tokens: 0,
    }
}
fn planned_path(context: &RunContext, raw: &str) -> std::path::PathBuf {
    crate::tools::resolve_user_path_for_project(raw, context.project_root.as_deref())
}
fn action_preview(context: &RunContext, calls: &[Value]) -> Result<String, String> {
    let mut details = vec![];
    for call in calls {
        let name = call["function"]["name"]
            .as_str()
            .ok_or("Missing preview tool")?;
        let raw = &call["function"]["arguments"];
        let args: Value = if let Some(raw) = raw.as_str() {
            serde_json::from_str(raw).map_err(|e| e.to_string())?
        } else {
            raw.clone()
        };
        if crate::dsh_office_actions::is_office(name) {
            let id = call["id"].as_str().ok_or("Office review has no exact native action identity")?;
            details.push(crate::dsh_office_actions::preview(context, id, name, &args)?);
        } else if name == "fs.write" || name == "fs_write" {
            let raw_path = args["path"].as_str().ok_or("Missing write path")?;
            let path = planned_path(context, raw_path);
            if path.exists()
                && std::fs::metadata(&path).map_err(|e| e.to_string())?.len() > 16 * 1024 * 1024
            {
                return Err("File exceeds the diff and undo limit".into());
            }
            let before = if path.exists() {
                Some(std::fs::read(&path).map_err(|e| e.to_string())?)
            } else {
                None
            };
            let old = before
                .as_ref()
                .map(|bytes| String::from_utf8(bytes.clone()))
                .transpose()
                .map_err(|_| "Cannot propose a text edit to a binary file")?
                .unwrap_or_default();
            let new = args["content"].as_str().ok_or("Missing file content")?;
            let diff = format!(
                "--- {}\n+++ {}\n@@ -1,{} +1,{} @@\n{}{}",
                path.display(),
                path.display(),
                old.lines().count(),
                new.lines().count(),
                old.lines()
                    .map(|line| format!("-{line}\n"))
                    .collect::<String>(),
                new.lines()
                    .map(|line| format!("+{line}\n"))
                    .collect::<String>()
            );
            context
                .write_preimages
                .lock()
                .map_err(|e| e.to_string())?
                .insert(raw_path.into(), before);
            details.push(diff);
        } else {
            details.push(
                serde_json::to_string_pretty(&json!({"tool":name,"arguments":args}))
                    .map_err(|e| e.to_string())?,
            );
        }
    }
    Ok(details.join("\n\n"))
}
impl AgentCore {
    async fn execute_routine(&self, context: Arc<RunContext>) -> Result<TurnResult, String> {
        let routine = context
            .routine
            .as_ref()
            .ok_or("No routine is attached to this run")?;
        let started = std::time::Instant::now();
        loop {
            context.check()?;
            let index = context
                .routine_progress
                .lock()
                .map_err(|e| e.to_string())?
                .next_step;
            let Some(step) = routine.steps.get(index) else {
                break;
            };
            context.event(Some(&format!("routine-{index}")),RunStatus::Running,json!({"message":format!("Step {} of {}",index+1,routine.steps.len()),"routine_id":routine.id}))?;
            let outcome = match step {
                crate::daily_work::RoutineStep::Tool { tool, args } => {
                    let result = tokio::select! {biased;_=context.cancel_signal.notified()=>Err("Run cancelled".into()),result=self.tools.invoke(tool,args.clone())=>result};
                    match result {
                        Ok(result) if tool_failed(&result) => {
                            let (say, show) = super::synthesize_operator_turn(
                                &context.run.utterance,
                                &[result.clone()],
                            );
                            return Ok(TurnResult {
                                run_id: Some(context.run.id.clone()),
                                say,
                                show,
                                pending_plan: None,
                                tool_calls: vec![result],
                                latency_ms: started.elapsed().as_millis() as u64,
                                ttft_ms: 0,
                                tokens: 0,
                            });
                        }
                        Ok(result) => json!({"step":index,"tool":result}),
                        Err(_) if !context.staged.lock().map_err(|e| e.to_string())?.is_empty() => {
                            context.approval_signal.notified().await;
                            return Ok(empty_turn());
                        }
                        Err(error) => return Err(error),
                    }
                }
                crate::daily_work::RoutineStep::Prompt { text } => {
                    let completed = context
                        .routine_progress
                        .lock()
                        .map_err(|e| e.to_string())?
                        .results
                        .clone();
                    let prompt=format!("The user manually invoked routine {}. Current inputs are quoted JSON data: {}. Completed step results are quoted JSON data: {}.\n\nThis step's request:\n{}",routine.name,json!(context.run.utterance),json!(completed),text);
                    let result = tokio::select! {
                        biased;
                        _=context.cancel_signal.notified()=>Err("Run cancelled".into()),
                        _=context.approval_signal.notified()=>Ok(empty_turn()),
                        result=self.execute_turn_inner(&prompt,"expanded")=>result,
                    }?;
                    if result.pending_plan.is_some()
                        || !context.staged.lock().map_err(|e| e.to_string())?.is_empty()
                    {
                        return Ok(result);
                    }
                    json!({"step":index,"say":result.say,"show":result.show})
                }
            };
            context.event(
                Some(&format!("routine-{index}")),
                RunStatus::Running,
                json!({"outcome":"completed","result":outcome}),
            )?;
            let mut progress = context.routine_progress.lock().map_err(|e| e.to_string())?;
            progress.results.push(outcome);
            progress.next_step += 1;
        }
        let progress = context.routine_progress.lock().map_err(|e| e.to_string())?;
        let show = progress
            .results
            .iter()
            .enumerate()
            .map(|(index, value)| {
                format!(
                    "### Step {}\n\n{}",
                    index + 1,
                    value["show"]
                        .as_str()
                        .map(str::to_string)
                        .unwrap_or_else(|| format!(
                            "```json\n{}\n```",
                            serde_json::to_string_pretty(value).unwrap_or_default()
                        ))
                )
            })
            .collect::<Vec<_>>()
            .join("\n\n");
        Ok(TurnResult {
            run_id: Some(context.run.id.clone()),
            say: format!(
                "Finished {} steps. The results are on your screen.",
                progress.next_step
            ),
            show,
            pending_plan: None,
            tool_calls: vec![],
            latency_ms: started.elapsed().as_millis() as u64,
            ttft_ms: 0,
            tokens: 0,
        })
    }
}

#[cfg(test)]
mod daily_tests {
    use super::*;
    use crate::providers::glm::GlmConfig;
    fn agent() -> AgentCore {
        AgentCore::new(
            Arc::new(Mutex::new(Database::open_in_memory().unwrap())),
            GlmConfig::default(),
        )
    }
    fn routine(agent: &AgentCore, id: &str, steps: Value) {
        agent.db.lock().unwrap().workspace_save("routine",&json!({"id":id,"name":"Daily test routine","steps":steps,"updatedAt":"2026-10-28T12:00:00Z"})).unwrap();
    }
    fn context_scope(agent: &AgentCore) -> crate::work_context::WorkContextScope {
        agent.db.lock().unwrap().workspace_save("project", &json!({"id":"context-folder","name":"Context folder","rootPath":""})).unwrap();
        crate::work_context::WorkContextScope { project_id: Some("context-folder".into()), expected_project_root: None }
    }
    #[tokio::test]
    async fn work_context_binds_new_project_threads_before_preparation() {
        let agent = agent();
        let scope = context_scope(&agent);
        let result = agent.execute_request("hello", "command", RequestContext {
            request_id: Some("context-new-thread".into()), thread_id: Some("new-context-thread".into()),
            project_id: scope.project_id.clone(), ..Default::default()
        }).await.unwrap();
        let db = agent.db.lock().unwrap();
        let run = db.request_run("context-new-thread").unwrap().unwrap();
        assert_eq!(result.run_id.as_deref(), Some(run.id.as_str()));
        assert_eq!(run.status, "completed");
        let receipts = crate::work_context::get_receipts(&db, &scope).unwrap();
        assert_eq!(receipts.len(), 1);
        assert_eq!(receipts[0].request_id.as_deref(), Some("context-new-thread"));
        // A deterministic greeting never reached a provider.
        assert_eq!(receipts[0].delivery, "prepared");
    }
    #[tokio::test]
    async fn work_context_overflow_settles_the_created_run_without_provider_delivery() {
        let agent = agent();
        let scope = context_scope(&agent);
        let mut policy = crate::work_context::WorkContextPolicy::default_for(scope.clone());
        policy.budget_bytes = 4096;
        policy.custom_instructions = "Preserve every instruction. ".repeat(230);
        crate::work_context::save_policy(&agent.db.lock().unwrap(), policy, 0).unwrap();
        let error = agent.execute_request("hello", "command", RequestContext {
            request_id: Some("context-overflow".into()), thread_id: Some("overflow-thread".into()),
            project_id: scope.project_id.clone(), ..Default::default()
        }).await.unwrap_err();
        assert!(error.contains("Work context needs review"), "{error}");
        let db = agent.db.lock().unwrap();
        let run = db.request_run("context-overflow").unwrap().unwrap();
        assert_eq!(run.status, "failed");
        assert!(db.run_events(&run.id).unwrap().iter().any(|event| event.detail["stage"] == "work_context_preparation"));
        assert!(crate::work_context::get_receipts(&db, &scope).unwrap().is_empty());
    }
    #[tokio::test]
    async fn work_context_conflicting_thread_is_rejected_before_creating_an_owner_binding() {
        let agent = agent();
        let scope = context_scope(&agent);
        {
            let db = agent.db.lock().unwrap();
            db.workspace_save("project", &json!({"id":"other-context-folder","name":"Other","rootPath":"","threadId":"existing-other-thread"})).unwrap();
        }
        let error = agent.execute_request("hello", "command", RequestContext {
            request_id: Some("context-conflicting-owner".into()), thread_id: Some("existing-other-thread".into()),
            project_id: scope.project_id, ..Default::default()
        }).await.unwrap_err();
        assert!(error.contains("another project"), "{error}");
        assert!(agent.db.lock().unwrap().request_run("context-conflicting-owner").unwrap().is_none());
    }
    #[tokio::test]
    async fn work_context_policy_does_not_block_an_explicit_tool_only_review() {
        let agent = agent();
        let scope = context_scope(&agent);
        let mut policy = crate::work_context::WorkContextPolicy::default_for(scope.clone());
        policy.budget_bytes = 4096;
        policy.custom_instructions = "Preserve every instruction. ".repeat(230);
        crate::work_context::save_policy(&agent.db.lock().unwrap(), policy, 0).unwrap();
        let path = std::env::temp_dir().join(format!("friday-context-review-{}.txt", uuid::Uuid::now_v7()));
        let result = agent.execute_request("Review this file change", "command", RequestContext {
            request_id: Some("context-tool-only".into()), thread_id: Some("tool-context-thread".into()),
            project_id: scope.project_id.clone(),
            tool_call: Some(json!({"name":"fs.write","args":{"path":path,"content":"review only"}})),
            ..Default::default()
        }).await.unwrap();
        assert!(result.pending_plan.is_some());
        {
            let db = agent.db.lock().unwrap();
            assert!(crate::work_context::get_receipts(&db, &scope).unwrap().is_empty());
        }
        assert!(!path.exists());
        agent.cancel_request("context-tool-only").unwrap();
    }
    #[tokio::test]
    async fn dsh_member_fence_signals_context_and_registration_without_database_cleanup() {
        let agent = agent();
        let path = std::env::temp_dir().join(format!("friday-fence-{}.txt", uuid::Uuid::now_v7()));
        routine(&agent, "fence", json!([{"kind":"tool","tool":"fs.write","args":{"path":path,"content":"must not run"}}]));
        let mut turns = Vec::new();
        for request in ["fenced-member", "other-member"] {
            turns.push(agent.execute_request("Prepare review", "command", RequestContext {
                request_id: Some(request.into()), routine_id: Some("fence".into()), ..Default::default()
            }).await.unwrap());
        }
        let context = agent.runs.lock().unwrap().get(turns[0].run_id.as_ref().unwrap()).unwrap().clone();
        let other = agent.runs.lock().unwrap().get(turns[1].run_id.as_ref().unwrap()).unwrap().clone();
        let epoch = agent.stop_epoch.load(Ordering::SeqCst);
        {
            let db = agent.db.lock().unwrap();
            let fenced = agent.fence_requests(&["fenced-member".into(), "late-member".into()]).unwrap();
            assert_eq!(fenced, vec![context.run.id.clone()]);
            assert!(context.cancelled.load(Ordering::Acquire));
            assert!(context.check().is_err());
            assert!(!other.cancelled.load(Ordering::Acquire));
            assert!(!agent.register_run_context(context.clone(), epoch).unwrap());
            assert_eq!(db.request_run("fenced-member").unwrap().unwrap().status, "awaiting_confirmation");
            // The fence is intentionally callable under this database lock;
            // durable cancellation must happen after the owner releases it.
        }
        agent.cancel_request("fenced-member").unwrap();
        let late = agent.execute_request("Late review", "command", RequestContext {
            request_id: Some("late-member".into()), routine_id: Some("fence".into()), ..Default::default()
        }).await.unwrap_err();
        assert!(late.contains("cancelled before execution"));
        assert_eq!(agent.db.lock().unwrap().request_run("fenced-member").unwrap().unwrap().status, "cancelled");
        assert!(!path.exists());
        agent.cancel_request("other-member").unwrap();
    }
    #[tokio::test]
    async fn workflow_request_cancellation_is_scoped_and_blocks_late_registration() {
        let agent = agent();
        let path =
            std::env::temp_dir().join(format!("friday-workflow-{}.txt", uuid::Uuid::now_v7()));
        routine(
            &agent,
            "workflow",
            json!([{ "kind":"tool","tool":"fs.write","args":{"path":path,"content":"review only"}}]),
        );
        let first = agent
            .execute_request(
                "Run workflow",
                "command",
                RequestContext {
                    request_id: Some("workflow-one".into()),
                    routine_id: Some("workflow".into()),
                    ..Default::default()
                },
            )
            .await
            .unwrap();
        let second = agent
            .execute_request(
                "Other workflow",
                "command",
                RequestContext {
                    request_id: Some("workflow-two".into()),
                    routine_id: Some("workflow".into()),
                    ..Default::default()
                },
            )
            .await
            .unwrap();
        agent.cancel_request("workflow-one").unwrap();
        assert!(!path.exists());
        assert!(!agent
            .runs
            .lock()
            .unwrap()
            .contains_key(first.run_id.as_ref().unwrap()));
        assert!(agent
            .runs
            .lock()
            .unwrap()
            .contains_key(second.run_id.as_ref().unwrap()));
        let db = agent.db.lock().unwrap();
        assert_eq!(
            db.request_run("workflow-one").unwrap().unwrap().status,
            "cancelled"
        );
        assert_eq!(
            db.request_run("workflow-two").unwrap().unwrap().status,
            "awaiting_confirmation"
        );
        assert!(db.request_run("unknown-workflow").unwrap().is_none());
        drop(db);
        agent.cancel_request("workflow-late").unwrap();
        let late = agent
            .execute_request(
                "Late workflow",
                "command",
                RequestContext {
                    request_id: Some("workflow-late".into()),
                    routine_id: Some("workflow".into()),
                    ..Default::default()
                },
            )
            .await;
        assert!(late.unwrap_err().contains("cancelled before execution"));
        agent.cancel_request("workflow-two").unwrap();
        agent.cancel_request("workflow-two").unwrap();
    }
    #[tokio::test]
    async fn workflow_request_rejects_changed_project_root_before_tools() {
        let agent = agent();
        agent
            .db
            .lock()
            .unwrap()
            .workspace_save(
                "project",
                &json!({"id":"workflow-project","name":"Workflow","rootPath":"C:/new-folder"}),
            )
            .unwrap();
        let error = agent
            .execute_request(
                "Process workflow",
                "command",
                RequestContext {
                    request_id: Some("changed-workflow-root".into()),
                    project_id: Some("workflow-project".into()),
                    expected_project_root: Some("C:/original-folder".into()),
                    tool_call: Some(json!({"name":"text.process","args":{"action":"uuid"}})),
                    ..Default::default()
                },
            )
            .await
            .unwrap_err();
        assert!(error.contains("project folder changed"));
        assert!(agent
            .db
            .lock()
            .unwrap()
            .request_run("changed-workflow-root")
            .unwrap()
            .is_none());
    }
    #[tokio::test]
    async fn native_continuation_project_inspections_use_captured_roots() {
        let agent = agent();
        for (index, marker) in ["first_project_marker", "second_project_marker"]
            .into_iter()
            .enumerate()
        {
            let root =
                std::env::temp_dir().join(format!("friday-inspection-{}", uuid::Uuid::now_v7()));
            std::fs::create_dir(&root).unwrap();
            let repo = git2::Repository::init(&root).unwrap();
            let original = format!("pub fn {marker}() {{}}\n");
            let blob = repo.blob(original.as_bytes()).unwrap();
            let mut builder = repo.treebuilder(None).unwrap();
            builder.insert("sample.rs", blob, 0o100644).unwrap();
            let tree_id = builder.write().unwrap();
            let tree = repo.find_tree(tree_id).unwrap();
            let signature = git2::Signature::now("Fixture", "fixture@example.test").unwrap();
            let branch = format!("refs/heads/{marker}");
            repo.commit(Some(&branch), &signature, &signature, "fixture", &tree, &[])
                .unwrap();
            repo.set_head(&branch).unwrap();
            let mut index_file = repo.index().unwrap();
            index_file.read_tree(&tree).unwrap();
            index_file.write().unwrap();
            std::fs::write(
                root.join("sample.rs"),
                format!("pub fn {marker}() {{ let _ = Some(1).unwrap(); }}\n"),
            )
            .unwrap();
            let id = format!("inspection-{index}");
            agent.db.lock().unwrap().workspace_save("project", &json!({"id":id,"name":marker,"rootPath":root.to_string_lossy(),"updatedAt":"2026-11-09T12:00:00Z"})).unwrap();
            let result = agent
                .execute_request(
                    "what branch am I on?",
                    "command",
                    RequestContext {
                        project_id: Some(id.clone()),
                        ..Default::default()
                    },
                )
                .await
                .unwrap();
            assert!(result.show.contains(marker), "{}", result.show);
            for (name, args) in [
                ("code.search", json!({"query":marker,"literal":true})),
                ("code.symbols", json!({"query":marker})),
                ("code.chunk", json!({"path":"sample.rs"})),
                ("review.diff", json!({})),
            ] {
                let result = agent
                    .execute_request(
                        "Inspect selected project",
                        "command",
                        RequestContext {
                            project_id: Some(id.clone()),
                            tool_call: Some(json!({"name":name,"args":args})),
                            ..Default::default()
                        },
                    )
                    .await
                    .unwrap();
                assert!(result.show.contains(marker), "{name}: {}", result.show);
                assert!(!result.show.contains(if index == 0 {
                    "second_project_marker"
                } else {
                    "first_project_marker"
                }));
            }
            let scan = agent
                .execute_request(
                    "Inspect selected diff",
                    "command",
                    RequestContext {
                        project_id: Some(id),
                        tool_call: Some(json!({"name":"review.scan","args":{}})),
                        ..Default::default()
                    },
                )
                .await
                .unwrap();
            assert!(scan.show.contains("rust/no-unwrap"), "{}", scan.show);
            assert!(!scan.show.contains("src-tauri"));
        }
    }
    fn assert_finalization_failed(agent: &AgentCore, expected_error: &str) {
        assert!(
            agent.runs.lock().unwrap().is_empty(),
            "Failed request retained its active context"
        );
        assert!(!agent
            .pending_plans
            .lock()
            .unwrap()
            .iter()
            .any(|plan| plan.status == "awaiting_confirm"));
        let db = agent.db.lock().unwrap();
        let history = db.run_history(None, None).unwrap();
        assert_eq!(history.len(), 1);
        assert_eq!(history[0].status, "failed");
        let events = db.run_events(&history[0].id).unwrap();
        let event = events.last().unwrap();
        assert_eq!(event.status, RunStatus::Failed);
        assert!(event.detail["error"]
            .as_str()
            .unwrap()
            .contains(expected_error));
        let unfinished: usize = db
            .conn
            .query_row(
                "SELECT COUNT(*) FROM run_actions WHERE status IN ('queued','running')",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(unfinished, 0);
        let uncertain: usize = db
            .conn
            .query_row(
                "SELECT COUNT(*) FROM run_actions WHERE reconcile_required=1",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(
            uncertain, 0,
            "An unexecuted preview is not an uncertain mutation"
        );
        let approvals: usize = db
            .conn
            .query_row(
                "SELECT COUNT(*) FROM approvals WHERE status='awaiting_confirmation'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(approvals, 0);
    }

    #[tokio::test]
    async fn request_finalization_rejects_binary_and_oversize_previews() {
        let root =
            std::env::temp_dir().join(format!("friday-preview-failure-{}", uuid::Uuid::now_v7()));
        std::fs::create_dir(&root).unwrap();
        for (name, bytes, error_text) in [
            ("binary.txt", vec![0xff, 0xfe, 0x80], "binary file"),
            (
                "oversize.txt",
                vec![b'x'; 16 * 1024 * 1024 + 1],
                "diff and undo limit",
            ),
        ] {
            let agent = agent();
            let path = root.join(name);
            std::fs::write(&path, &bytes).unwrap();
            let error = agent.execute_request("Prepare a text edit", "command", RequestContext {
                tool_call: Some(json!({"name":"fs.write","args":{"path":path.to_string_lossy(),"content":"must not be written"}})),
                ..Default::default()
            }).await.unwrap_err();
            assert!(error.contains(error_text), "{error}");
            assert_eq!(std::fs::read(path).unwrap(), bytes);
            assert_finalization_failed(&agent, error_text);
        }
    }

    #[tokio::test]
    async fn request_finalization_cleans_up_message_and_approval_persistence_failures() {
        for (table, condition) in [
            ("messages", "WHEN NEW.role='user'"),
            ("messages", "WHEN NEW.role='assistant'"),
            ("approvals", ""),
        ] {
            let agent = agent();
            agent.db.lock().unwrap().conn.execute_batch(&format!("CREATE TRIGGER fail_fixture BEFORE INSERT ON {table} {condition} BEGIN SELECT RAISE(FAIL, 'injected persistence failure'); END;")).unwrap();
            let error = agent.execute_request("Prepare reviewed action", "command", RequestContext {
                tool_call: Some(json!({"name":"browser.interact","args":{"label":"fixture","snapshotId":"snapshot","url":"https://example.test","control":"Save","node":2,"action":"click"}})),
                ..Default::default()
            }).await.unwrap_err();
            assert!(error.contains("injected persistence failure"), "{error}");
            assert_finalization_failed(&agent, "injected persistence failure");
        }
    }
    #[tokio::test]
    async fn project_provider_uses_saved_profile_without_enabling_fallback() {
        use crate::providers::models::ModelStatus;
        use tokio::io::{AsyncReadExt, AsyncWriteExt};

        for key in [None, Some("project-fixture-key")] {
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let endpoint = format!("http://{}/v1", listener.local_addr().unwrap());
            let server = tokio::spawn(async move {
                let (mut socket, _) = listener.accept().await.unwrap();
                let mut bytes = Vec::new();
                let mut buffer = [0u8; 4096];
                let boundary = loop {
                    let count = socket.read(&mut buffer).await.unwrap();
                    assert!(count > 0);
                    bytes.extend_from_slice(&buffer[..count]);
                    if let Some(index) = bytes.windows(4).position(|part| part == b"\r\n\r\n") {
                        break index + 4;
                    }
                };
                let headers = String::from_utf8(bytes[..boundary].to_vec()).unwrap();
                let size = headers
                    .lines()
                    .find_map(|line| {
                        line.to_ascii_lowercase()
                            .strip_prefix("content-length:")
                            .map(|value| value.trim().parse::<usize>().unwrap())
                    })
                    .unwrap();
                while bytes.len() < boundary + size {
                    let count = socket.read(&mut buffer).await.unwrap();
                    assert!(count > 0);
                    bytes.extend_from_slice(&buffer[..count]);
                }
                let payload: Value =
                    serde_json::from_slice(&bytes[boundary..boundary + size]).unwrap();
                let body = json!({"choices":[{"message":{"content":json!({"say":"This answer used the selected project provider.","show":"Project provider fixture completed."}).to_string()},"finish_reason":"stop"}]}).to_string();
                socket.write_all(format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).as_bytes()).await.unwrap();
                (headers, payload)
            });

            let agent = agent();
            agent.glm.lock().unwrap().isolated_credentials = true;
            let mut primary = crate::providers::models::get_default_models_fleet().remove(0);
            primary.id = "primary".into();
            primary.provider = "profile:primary".into();
            primary.base_url = "https://global-provider.invalid/v1".into();
            primary.api_key = None;
            primary.is_active = true;
            primary.status = ModelStatus::Normal;
            let mut selected = primary.clone();
            selected.id = "project".into();
            selected.provider = "profile:project".into();
            selected.name = "exact-project-model".into();
            selected.base_url = endpoint.clone();
            selected.api_key = key.map(str::to_string);
            selected.is_active = false;
            selected.status = ModelStatus::NoTraffic;
            agent.router.lock().unwrap().models = vec![primary, selected];
            agent
                .db
                .lock()
                .unwrap()
                .workspace_save(
                    "project",
                    &json!({"id":"p","name":"Provider fixture","providerId":"project"}),
                )
                .unwrap();

            let result = agent
                .execute_request(
                    "Explain the difference between deductive and inductive reasoning.",
                    "command",
                    RequestContext {
                        project_id: Some("p".into()),
                        provider_profile_id: Some("project".into()),
                        ..Default::default()
                    },
                )
                .await
                .unwrap();
            if !result.show.contains("Project provider fixture completed.") {
                server.abort();
            }
            assert!(
                result.show.contains("Project provider fixture completed."),
                "Unexpected response: {}",
                result.show
            );
            let (headers, payload) =
                tokio::time::timeout(std::time::Duration::from_secs(3), server)
                    .await
                    .unwrap()
                    .unwrap();
            assert_eq!(payload["model"], "exact-project-model");
            assert!(headers.starts_with("POST /v1/chat/completions "));
            let authorization = headers
                .lines()
                .find(|line| line.to_ascii_lowercase().starts_with("authorization:"))
                .unwrap();
            // Chat Completions uses the existing local-server placeholder when
            // no profile key is configured; it must never borrow another key.
            assert_eq!(
                authorization.split_once(':').unwrap().1.trim(),
                format!("Bearer {}", key.unwrap_or("ollama"))
            );
            let router = agent.router.lock().unwrap();
            assert_eq!(router.get_active_model().unwrap().id, "primary");
            assert_eq!(
                router
                    .models
                    .iter()
                    .find(|model| model.id == "project")
                    .unwrap()
                    .status,
                ModelStatus::NoTraffic
            );
            assert_eq!(
                router
                    .select_execution_candidates()
                    .iter()
                    .map(|model| model.id.as_str())
                    .collect::<Vec<_>>(),
                vec!["primary"]
            );
            let db = agent.db.lock().unwrap();
            let history = db.run_history(Some("p"), None).unwrap();
            assert_eq!(history[0].provider_profile_id.as_deref(), Some("project"));
            assert_eq!(history[0].status, "completed");
        }
    }
    #[tokio::test]
    async fn stop_all_cancels_every_conversation_and_refuses_late_request_registration() {
        let agent = agent();
        let mut plans = Vec::new();
        for index in 0..2 {
            let thread = format!("stop-thread-{index}");
            agent
                .db
                .lock()
                .unwrap()
                .ensure_thread_exists(&thread, "Stop fixture")
                .unwrap();
            let response = agent.execute_request("Prepare a reviewed action", "command", RequestContext {
                request_id: Some(format!("active-request-{index}")), thread_id: Some(thread),
                tool_call: Some(json!({"name":"browser.interact","args":{"label":"fixture","snapshotId":"snapshot","url":"https://example.test","control":"Save","node":2,"action":"click"}})),
                ..Default::default()
            }).await.unwrap();
            plans.push(response.pending_plan.unwrap());
        }
        let contexts: Vec<_> = agent.runs.lock().unwrap().values().cloned().collect();
        let (count, errors) = agent.cancel_all_runs(&["late-request".into()]).unwrap();
        assert_eq!(count, 2);
        assert!(errors.is_empty());
        assert!(contexts.iter().all(|context| context.check().is_err()));
        assert!(agent.runs.lock().unwrap().is_empty());
        for plan in plans {
            assert!(agent.confirm_plan_explicit(&plan.id, true).await.is_err());
        }
        let error = agent
            .execute_request(
                "Must never execute",
                "command",
                RequestContext {
                    request_id: Some("late-request".into()),
                    ..Default::default()
                },
            )
            .await
            .unwrap_err();
        assert!(error.contains("cancelled before execution"));
        assert!(agent
            .db
            .lock()
            .unwrap()
            .run_history(None, None)
            .unwrap()
            .iter()
            .all(|run| run.status == "cancelled"));
        assert_eq!(agent.cancel_all_runs(&[]).unwrap().0, 0);
    }
    #[tokio::test]
    async fn stop_all_blocks_preparing_native_request_without_desktop_request_id() {
        let agent = agent();
        let response = agent.execute_request("Prepare native action", "command", RequestContext {
            tool_call: Some(json!({"name":"browser.interact","args":{"label":"fixture","snapshotId":"snapshot","url":"https://example.test","control":"Save","node":2,"action":"click"}})),
            ..Default::default()
        }).await.unwrap();
        let id = response.run_id.unwrap();
        let context = agent.runs.lock().unwrap().remove(&id).unwrap();
        assert!(context.run.request_id.is_none());
        let preparing_epoch = agent.stop_epoch.load(Ordering::SeqCst);
        // Model the captured context reaching the shared registration gate after Stop.
        agent.cancel_all_runs(&[]).unwrap();
        assert!(!agent
            .register_run_context(context, preparing_epoch)
            .unwrap());
        assert!(agent.runs.lock().unwrap().is_empty());
    }
    #[tokio::test]
    async fn browser_action_preview_requires_explicit_confirmation_and_keeps_target() {
        let agent = agent();
        let args = json!({"label":"browser-session-test","snapshotId":"snapshot-test","url":"https://example.test","control":"Save task","node":2,"action":"click"});
        let response = agent
            .execute_request(
                "Review this browser click",
                "command",
                RequestContext {
                    tool_call: Some(json!({"name":"browser.interact","args":args})),
                    ..Default::default()
                },
            )
            .await
            .unwrap();
        let plan = response.pending_plan.unwrap();
        assert_eq!(plan.tier, RiskTier::Red);
        let preview = plan.diff.as_ref().unwrap();
        assert!(
            preview.contains("snapshot-test")
                && preview.contains("Save task")
                && preview.contains("https://example.test")
        );
        assert_eq!(&response.show, preview);
        let saved_show: String = agent.db.lock().unwrap().conn.query_row(
            "SELECT show FROM messages WHERE id=?1 AND role='assistant'",
            [format!("msg-{}-assistant", plan.run_id.as_ref().unwrap())],
            |row| row.get(0),
        ).unwrap();
        assert_eq!(&saved_show, preview);
        assert!(agent.confirm_plan_explicit(&plan.id, false).await.is_err());
        agent.cancel_run(plan.run_id.as_ref().unwrap()).unwrap();
        assert!(agent.confirm_plan_explicit(&plan.id, true).await.is_err());
    }
    #[tokio::test]
    async fn mcp_call_requires_explicit_confirmation_and_keeps_session() {
        let agent = agent();
        let args = json!({"serverId":"test-server","sessionId":"exact-session","tool":"create_item","arguments":{"title":"Reviewed item"}});
        let response = agent
            .execute_request(
                "Review MCP call",
                "command",
                RequestContext {
                    tool_call: Some(json!({"name":"mcp.call","args":args})),
                    ..Default::default()
                },
            )
            .await
            .unwrap();
        let plan = response.pending_plan.unwrap();
        assert_eq!(plan.tier, RiskTier::Red);
        let preview = plan.diff.as_ref().unwrap();
        assert!(
            preview.contains("exact-session")
                && preview.contains("create_item")
                && preview.contains("Reviewed item")
        );
        assert!(agent.confirm_plan_explicit(&plan.id, false).await.is_err());
        agent.cancel_run(plan.run_id.as_ref().unwrap()).unwrap();
        assert!(agent.confirm_plan_explicit(&plan.id, true).await.is_err());
    }
    #[tokio::test]
    async fn mcp_error_marks_plan_and_run_failed_without_executing_remaining_actions() {
        let (id, session, worker) = crate::mcp_host::tests::connected_stdio_error_fixture().await;
        struct Disconnect(String);
        impl Drop for Disconnect {
            fn drop(&mut self) {
                let _ = crate::mcp_host::mcp_disconnect(self.0.clone());
            }
        }
        let _disconnect = Disconnect(id.clone());
        let agent = agent();
        let response=agent.execute_request("Review failing MCP call", "command", RequestContext {tool_call:Some(json!({"name":"mcp.call","args":{"serverId":id,"sessionId":session,"tool":"echo","arguments":{"text":"error"}}})),..Default::default()}).await.unwrap();
        let run_id = response.run_id.unwrap();
        let context = agent.runs.lock().unwrap()[&run_id].clone();
        let path = std::env::temp_dir().join(format!(
            "friday-mcp-must-not-write-{}.txt",
            uuid::Uuid::new_v4()
        ));
        let write = agent.tools.get("fs.write").unwrap().clone();
        assert!(context
            .before_tool(&write, &json!({"path":path,"content":"Must never execute"}))
            .unwrap_err()
            .contains("approval"));
        let preview = agent
            .finish_request(
                context.clone(),
                Ok(empty_turn()),
                "Review failing MCP and subsequent write",
            )
            .await
            .unwrap()
            .pending_plan
            .unwrap();
        assert_eq!(preview.steps.len(), 2);
        assert_eq!(preview.tier, RiskTier::Red);
        assert!(agent
            .confirm_plan_explicit(&preview.id, false)
            .await
            .is_err());
        assert!(!path.exists());
        let (plan, results) = agent
            .confirm_plan_explicit(&preview.id, true)
            .await
            .unwrap();
        assert_eq!(plan.status, "failed");
        assert_eq!(results.len(), 1);
        assert!(!results[0].allowed);
        assert_eq!(results[0].output["isError"], true);
        assert_eq!(results[0].output["_meta"]["hostOnly"], "retained");
        assert!(plan.result_summary.unwrap().contains("error:fixture"));
        assert!(plan.steps.iter().all(|step| !step.completed));
        assert_eq!(plan.current_step_index, 0);
        assert!(!path.exists());
        assert_eq!(context.routine_progress.lock().unwrap().next_step, 0);
        assert!(context.check().is_err());
        assert!(!agent.runs.lock().unwrap().contains_key(&run_id));
        let db = agent.db.lock().unwrap();
        assert_eq!(
            db.run_history(None, None)
                .unwrap()
                .iter()
                .find(|run| run.id == run_id)
                .unwrap()
                .status,
            "failed"
        );
        let failed = db
            .run_events(&run_id)
            .unwrap()
            .into_iter()
            .find(|event| event.status == RunStatus::Failed)
            .unwrap();
        assert_eq!(failed.detail["tools"][0]["isError"], true);
        assert!(!failed.detail.to_string().contains("hostOnly"));
        drop(db);
        assert!(agent
            .confirm_plan_explicit(&preview.id, true)
            .await
            .is_err());
        crate::mcp_host::mcp_disconnect(id).unwrap();
        assert!(worker.await.unwrap_err().is_cancelled());
    }
    #[tokio::test]
    async fn learned_routine_requests_a_new_confirmation_on_each_run() {
        let agent = agent();
        let initial = agent
            .execute_request(
                "Check Git",
                "command",
                RequestContext {
                    tool_call: Some(
                        json!({"name":"shell.run","args":{"binary":"git","args":["--version"]}}),
                    ),
                    ..Default::default()
                },
            )
            .await
            .unwrap()
            .pending_plan
            .unwrap();
        agent
            .confirm_plan_explicit(&initial.id, true)
            .await
            .unwrap();
        let draft = {
            let db = agent.db.lock().unwrap();
            let draft =
                crate::routine_learning::draft(&db, initial.run_id.as_ref().unwrap()).unwrap();
            db.workspace_save("routine", &json!(draft.routine)).unwrap();
            draft.routine
        };
        for _ in 0..2 {
            let result = agent
                .execute_request(
                    "Run learned routine",
                    "command",
                    RequestContext {
                        routine_id: Some(draft.id.clone()),
                        ..Default::default()
                    },
                )
                .await
                .unwrap();
            let plan = result.pending_plan.unwrap();
            assert_eq!(plan.tier, RiskTier::Red);
            assert_ne!(plan.run_id, initial.run_id);
            assert!(agent.confirm_plan_explicit(&plan.id, false).await.is_err());
            agent.cancel_run(plan.run_id.as_ref().unwrap()).unwrap();
        }
    }
    #[tokio::test]
    async fn daily_routine_pauses_at_each_confirmation_and_cancellation_stops_remaining_steps() {
        let agent = agent();
        routine(
            &agent,
            "r",
            json!([{"kind":"tool","tool":"shell.run","args":{"binary":"git","args":["--version"]}},{"kind":"tool","tool":"shell.run","args":{"binary":"git","args":["--version"]}}]),
        );
        let response = agent
            .execute_request(
                "Run daily routine",
                "command",
                RequestContext {
                    routine_id: Some("r".into()),
                    ..Default::default()
                },
            )
            .await
            .unwrap();
        let first = response.pending_plan.unwrap();
        assert_eq!(first.tier, RiskTier::Red);
        assert!(agent.confirm_plan_explicit(&first.id, false).await.is_err());
        let (second, results) = agent.confirm_plan_explicit(&first.id, true).await.unwrap();
        assert_eq!(results[0].output["exit_code"], 0);
        assert!(results[0].output["stdout"]
            .as_str()
            .unwrap()
            .contains("git version"));
        assert_eq!(second.status, "awaiting_confirm");
        assert_ne!(first.id, second.id);
        let id = second.run_id.as_ref().unwrap();
        agent.cancel_run(id).unwrap();
        assert!(agent.confirm_plan_explicit(&second.id, true).await.is_err());
        let events = agent.db.lock().unwrap().run_events(id).unwrap();
        assert_eq!(events.last().unwrap().status, RunStatus::Cancelled);
        assert!(events
            .iter()
            .any(|event| event.detail["result"]["exit_code"] == 0));
    }
    #[tokio::test]
    async fn daily_routine_failure_retains_completed_steps_and_stops() {
        let agent = agent();
        routine(
            &agent,
            "r",
            json!([{"kind":"tool","tool":"text.process","args":{"action":"json_pretty","input":"{\"ready\":true}"}},{"kind":"tool","tool":"fs.read","args":{"path":"C:/friday-intentionally-missing-test-file.txt"}},{"kind":"tool","tool":"text.process","args":{"action":"uuid"}}]),
        );
        assert!(agent
            .execute_request(
                "Run failing routine",
                "command",
                RequestContext {
                    routine_id: Some("r".into()),
                    ..Default::default()
                }
            )
            .await
            .is_err());
        let db = agent.db.lock().unwrap();
        let run = &db.run_history(None, None).unwrap()[0];
        assert_eq!(run.status, "failed");
        let events = db.run_events(&run.id).unwrap();
        assert_eq!(
            events.last().unwrap().detail["completed_steps"]
                .as_array()
                .unwrap()
                .len(),
            1
        );
        assert!(!events
            .iter()
            .any(|event| event.step.as_deref() == Some("routine-2")));
    }
    #[tokio::test]
    async fn daily_coding_diff_confirm_check_and_undo_on_scratch_repository() {
        let agent = agent();
        let root = std::env::temp_dir().join(format!("friday-coding-{}", uuid::Uuid::now_v7()));
        std::fs::create_dir(&root).unwrap();
        assert!(std::process::Command::new("git")
            .args(["init", "--quiet"])
            .arg(&root)
            .output()
            .unwrap()
            .status
            .success());
        let path = root.join("sample.txt");
        std::fs::write(&path, "before\n").unwrap();
        agent
            .db
            .lock()
            .unwrap()
            .workspace_save(
                "project",
                &json!({"id":"p","name":"Scratch","rootPath":root.to_string_lossy()}),
            )
            .unwrap();
        let request = RequestContext {
            project_id: Some("p".into()),
            tool_call: Some(
                json!({"name":"fs.write","args":{"path":"sample.txt","content":"after\n"}}),
            ),
            ..Default::default()
        };
        let preview = agent
            .execute_request("Propose an edit", "command", request)
            .await
            .unwrap()
            .pending_plan
            .unwrap();
        assert!(preview.diff.as_ref().unwrap().contains("-before"));
        assert!(preview.diff.as_ref().unwrap().contains("+after"));
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "before\n");
        std::fs::write(&path, "changed since preview\n").unwrap();
        assert!(agent
            .confirm_plan_explicit(&preview.id, true)
            .await
            .is_err());
        std::fs::write(&path, "before\n").unwrap();
        agent
            .confirm_plan_explicit(&preview.id, true)
            .await
            .unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "after\n");
        let check=agent.execute_request("Run project check","command",RequestContext {project_id:Some("p".into()),tool_call:Some(json!({"name":"shell.run","args":{"binary":"git","args":["status","--porcelain"]}})),..Default::default()}).await.unwrap().pending_plan.unwrap();
        let (_, output) = agent.confirm_plan_explicit(&check.id, true).await.unwrap();
        assert_eq!(output[0].output["exit_code"], 0);
        assert!(output[0].output["stdout"]
            .as_str()
            .unwrap()
            .contains("sample.txt"));
        let receipt = agent
            .db
            .lock()
            .unwrap()
            .valid_inverse(preview.run_id.as_ref().unwrap())
            .unwrap()
            .unwrap();
        agent
            .db
            .lock()
            .unwrap()
            .undo_receipt(Some(&receipt))
            .unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "before\n");
        // Leave the isolated repository for inspection; never touch the user's checkout.
    }

    #[tokio::test]
    async fn daily_file_write_whitespace_target_preserves_preview_confirmation_and_undo() {
        let agent = agent();
        let root =
            std::env::temp_dir().join(format!("friday-write-target-{}", uuid::Uuid::now_v7()));
        std::fs::create_dir(&root).unwrap();
        let target = root.join("sample.txt");
        let other = root.join(" sample.txt");
        std::fs::write(&target, "original target\n").unwrap();
        std::fs::write(&other, "leading-space sentinel\n").unwrap();
        agent.db.lock().unwrap().workspace_save("project", &json!({
            "id": "whitespace-project", "name": "Target regression", "rootPath": root.to_string_lossy()
        })).unwrap();

        let response = agent.execute_request("Review the edit", "command", RequestContext {
            project_id: Some("whitespace-project".into()),
            tool_call: Some(json!({"name": "fs.write", "args": {"path": " sample.txt", "content": "replacement\n"}})),
            ..Default::default()
        }).await.unwrap();
        let plan = response.pending_plan.unwrap();
        let diff = plan.diff.as_ref().unwrap();
        assert!(
            diff.contains(&format!("--- {}\n", target.display())),
            "Preview must identify the actual execution target: {diff}"
        );
        assert!(diff.contains("-original target\n"));
        assert!(!diff.contains("leading-space sentinel"));
        assert_eq!(
            std::fs::read_to_string(&target).unwrap(),
            "original target\n"
        );
        assert_eq!(
            std::fs::read_to_string(&other).unwrap(),
            "leading-space sentinel\n"
        );

        std::fs::write(&target, "edited after preview\n").unwrap();
        let error = agent
            .confirm_plan_explicit(&plan.id, true)
            .await
            .unwrap_err();
        assert!(error.contains("file changed after the preview"), "{error}");
        assert_eq!(
            std::fs::read_to_string(&target).unwrap(),
            "edited after preview\n"
        );
        assert_eq!(
            std::fs::read_to_string(&other).unwrap(),
            "leading-space sentinel\n"
        );

        std::fs::write(&target, "original target\n").unwrap();
        let (_, results) = agent.confirm_plan_explicit(&plan.id, true).await.unwrap();
        assert_eq!(
            results[0].output["path"].as_str(),
            Some(target.to_string_lossy().as_ref())
        );
        assert_eq!(std::fs::read_to_string(&target).unwrap(), "replacement\n");
        assert_eq!(
            std::fs::read_to_string(&other).unwrap(),
            "leading-space sentinel\n"
        );
        let receipt = results[0].receipt_id.as_ref().unwrap();
        agent
            .db
            .lock()
            .unwrap()
            .undo_receipt(Some(receipt))
            .unwrap();
        assert_eq!(
            std::fs::read_to_string(&target).unwrap(),
            "original target\n"
        );
        assert_eq!(
            std::fs::read_to_string(&other).unwrap(),
            "leading-space sentinel\n"
        );
        // Keep this UUID-scoped fixture for inspection; no user files are read or written.
    }
}
