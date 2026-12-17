//! Durable, reviewed native background jobs. Upstream job handles are a mirror:
//! only a saved shell.run claim and its exact Red native action may start work.
//! Recovery never executes claims, binds, commands, or saved process identifiers.

use super::{
    office_claim, require_session, resolve_authority,
    valid_id, verify_office_claim, verify_run, verify_undo_scope, DshHostAction,
    DshHostActions, HostState, StoredAction,
};
use crate::agent::runs::RunContext;
use crate::memory::db::Database;
use crate::memory::dsh_sessions::{DshSessionRecord, DshSessionStatus};
use crate::memory::runs::now_ms;
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::{Arc, Mutex, OnceLock, Weak};
use std::sync::atomic::Ordering;
use tokio::sync::Notify;

const OUTPUT_CAPACITY: usize = 256 * 1024;
const OUTPUT_PAGE: usize = 32 * 1024;
const LIST_PAGE: usize = 100;
const MAX_OUTPUT_CHUNKS: usize = 4096;
const MAX_SAFE_INTEGER: u64 = 9_007_199_254_740_991;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DshJob {
    pub id: String,
    pub label: String,
    pub status: String,
    /// The exact native claim, including its review plan and eventual receipt.
    pub action: DshHostAction,
    pub runtime_generation: String,
    pub upstream_job_id: Option<String>,
    pub pid: Option<u32>,
    /// Durable pre-spawn gate; null PID alone is never proof of no execution.
    #[serde(default)]
    pub spawn_attempted: bool,
    pub start_intent_at: Option<i64>,
    pub started_at: Option<i64>,
    pub joined_at: Option<i64>,
    pub stop_requested_at: Option<i64>,
    pub output_start: u64,
    pub output_end: u64,
    /// Process result is only set after the owned tree AND both readers join.
    pub result: Option<Value>,
    pub error: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DshJobChunk {
    pub start: u64,
    pub end: u64,
    pub channel: String,
    pub text: String,
    /// Malformed source bytes were replaced explicitly; never imply exact text.
    pub lossy: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DshJobGap {
    pub from: u64,
    pub to: u64,
    pub reason: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DshJobOutput {
    pub job: DshJob,
    /// Echoes the independent caller cursor. No shared read position exists.
    pub after: u64,
    pub next: u64,
    pub available_from: u64,
    pub end: u64,
    pub gap: Option<DshJobGap>,
    pub chunks: Vec<DshJobChunk>,
    pub has_more: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DshJobPage {
    pub items: Vec<DshJob>,
    pub offset: usize,
    pub limit: usize,
    pub total: usize,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SavedJob {
    job: DshJob,
    claim: StoredAction,
    revoked: bool,
    interrupt_requested: bool,
    /// Saved before scheduling drive. Neither startup nor retry can reschedule.
    dispatched: bool,
    /// Saved before Command.spawn; a missing PID does not prove no process ran.
    spawn_attempted: bool,
    native_action_id: Option<String>,
    chunks: Vec<DshJobChunk>,
    stdout_carry: Vec<u8>,
    stderr_carry: Vec<u8>,
}

impl SavedJob {
    fn terminal(&self) -> bool { terminal(&self.job.status) }
}

/// Native, non-serializable observation/stop capability captured while a runtime
/// is live. It cannot grant start, bind, replay, or authority to another DB or
/// generation. The HTTP server retains it privately; no caller supplies it.
#[derive(Clone)]
pub(crate) struct DshJobCleanup {
    db: Weak<Mutex<Database>>,
    runtime_id: String,
    generation: String,
}

#[derive(Clone)]
struct RegisteredJob {
    request_id: String,
    db: Weak<Mutex<Database>>,
    state: Weak<Mutex<HostState>>,
    changed: Weak<Notify>,
}

// Weak pointers bind a callback to this particular database and live host, not
// just a request spelling. Durable rows still supply every execution authority.
static REGISTRY: OnceLock<Mutex<Vec<RegisteredJob>>> = OnceLock::new();

fn terminal(status: &str) -> bool {
    matches!(status, "completed" | "failed" | "cancelled" | "interrupted")
}

fn register(host: &DshHostActions, request_id: &str) -> Result<(), String> {
    let mut entries = REGISTRY.get_or_init(|| Mutex::new(Vec::new())).lock()
        .map_err(|error| error.to_string())?;
    entries.retain(|entry| entry.db.strong_count() > 0 && entry.state.strong_count() > 0);
    let db = Arc::downgrade(&host.agent.db);
    if entries.iter().any(|entry| entry.request_id == request_id && Weak::ptr_eq(&entry.db, &db)) {
        return Err("This job already has a process admission owner".into());
    }
    entries.push(RegisteredJob {
        request_id: request_id.into(), db, state: Arc::downgrade(&host.state),
        changed: Arc::downgrade(&host.changed),
    });
    Ok(())
}

fn unregister(db: &Arc<Mutex<Database>>, request_id: &str) {
    if let Ok(mut entries) = REGISTRY.get_or_init(|| Mutex::new(Vec::new())).lock() {
        let target = Arc::downgrade(db);
        entries.retain(|entry| entry.request_id != request_id || !Weak::ptr_eq(&entry.db, &target));
    }
}

fn registered(context: &RunContext) -> Result<RegisteredJob, String> {
    let request = context.run.request_id.as_deref().ok_or("Background process has no native request")?;
    let entries = REGISTRY.get_or_init(|| Mutex::new(Vec::new())).lock()
        .map_err(|error| error.to_string())?;
    let target = Arc::downgrade(&context.db);
    entries.iter().find(|entry| entry.request_id == request && Weak::ptr_eq(&entry.db, &target))
        .cloned().ok_or_else(|| "The saved job has no live process admission owner".into())
}

fn wake(entry: &RegisteredJob) {
    if let Some(changed) = entry.changed.upgrade() { changed.notify_waiters(); }
}

pub(super) fn init_schema(db: &Database) -> Result<(), String> {
    db.conn.execute_batch("CREATE TABLE IF NOT EXISTS dsh_jobs (
        id TEXT PRIMARY KEY, request_id TEXT NOT NULL UNIQUE,
        session_id TEXT NOT NULL, runtime_id TEXT NOT NULL,
        runtime_generation TEXT NOT NULL, upstream_job_id TEXT,
        status TEXT NOT NULL CHECK(status IN ('prepared','starting','awaiting_review','running','stopping','completed','failed','cancelled','interrupted')),
        record TEXT NOT NULL CHECK(json_valid(record)), created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
        CREATE INDEX IF NOT EXISTS dsh_jobs_owner ON dsh_jobs(session_id,created_at DESC,id);
        CREATE INDEX IF NOT EXISTS dsh_jobs_runtime ON dsh_jobs(runtime_id,runtime_generation,status);
        CREATE UNIQUE INDEX IF NOT EXISTS dsh_jobs_upstream ON dsh_jobs(runtime_id,runtime_generation,upstream_job_id) WHERE upstream_job_id IS NOT NULL;")
        .map_err(|error| error.to_string())?;
    let ids = job_ids(db, None, None, false)?;
    for id in ids {
        let mut saved = load(db, &id)?.ok_or("Saved background job disappeared during recovery")?;
        saved.revoked = true;
        saved.interrupt_requested = true;
        flush_carries(&mut saved)?;
        saved.job.status = "interrupted".into();
        saved.job.error = Some("FRIDAY restarted before this job had a confirmed terminal outcome. Its process may require inspection; the command will not be replayed.".into());
        // Do not manufacture joinedAt or a terminal process result after a crash.
        save(db, &saved)?;
    }
    Ok(())
}

fn job_ids(db: &Database, session: Option<&str>, runtime: Option<&str>, include_terminal: bool) -> Result<Vec<String>, String> {
    let mut statement = db.conn.prepare("SELECT id FROM dsh_jobs WHERE (?1 IS NULL OR session_id=?1) AND (?2 IS NULL OR runtime_id=?2)
        AND (?3 OR status NOT IN ('completed','failed','cancelled','interrupted')) ORDER BY created_at DESC,id DESC")
        .map_err(|error| error.to_string())?;
    let ids = statement.query_map(params![session,runtime,include_terminal], |row| row.get::<_, String>(0))
        .map_err(|error| error.to_string())?.collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|error| error.to_string())?;
    Ok(ids)
}

fn load(db: &Database, id: &str) -> Result<Option<SavedJob>, String> {
    let row = db.conn.query_row("SELECT id,request_id,session_id,runtime_id,runtime_generation,upstream_job_id,status,record FROM dsh_jobs WHERE id=?1",
        params![id], |row| Ok((row.get::<_,String>(0)?,row.get::<_,String>(1)?,row.get::<_,String>(2)?,row.get::<_,String>(3)?,row.get::<_,String>(4)?,row.get::<_,Option<String>>(5)?,row.get::<_,String>(6)?,row.get::<_,String>(7)?)))
        .optional().map_err(|error| error.to_string())?;
    let Some(row) = row else { return Ok(None); };
    let mut saved: SavedJob = serde_json::from_str(&row.7).map_err(|_| "Saved background job is unreadable; execution is blocked")?;
    if saved.job.id != row.0 || saved.claim.action.id != row.0 || saved.claim.action.request_id != row.1
        || saved.claim.action.session_id != row.2 || saved.claim.action.runtime_id != row.3
        || saved.claim.runtime_generation != row.4 || saved.job.runtime_generation != row.4
        || saved.job.upstream_job_id != row.5 || saved.job.status != row.6
    { return Err("Saved job and its indexed authority disagree".into()); }
    // The private durable gate is canonical, including older JSON projections.
    saved.job.spawn_attempted = saved.spawn_attempted;
    validate_ring(&saved)?;
    Ok(Some(saved))
}

fn by_request(db: &Database, request: &str) -> Result<Option<SavedJob>, String> {
    let id: Option<String> = db.conn.query_row("SELECT id FROM dsh_jobs WHERE request_id=?1", params![request], |row| row.get(0))
        .optional().map_err(|error| error.to_string())?;
    id.map(|id| load(db,&id)?.ok_or_else(|| "Saved background job disappeared".into())).transpose()
}

fn save(db: &Database, saved: &SavedJob) -> Result<(), String> {
    validate_ring(saved)?;
    let raw = serde_json::to_string(saved).map_err(|error| error.to_string())?;
    let changed = db.conn.execute("UPDATE dsh_jobs SET upstream_job_id=?1,status=?2,record=?3,updated_at=?4 WHERE id=?5 AND request_id=?6 AND session_id=?7 AND runtime_id=?8 AND runtime_generation=?9",
        params![saved.job.upstream_job_id,saved.job.status,raw,now_ms(),saved.job.id,saved.claim.action.request_id,saved.claim.action.session_id,saved.claim.action.runtime_id,saved.claim.runtime_generation])
        .map_err(|error| error.to_string())?;
    if changed == 1 { Ok(()) } else { Err("Background job ownership changed while saving".into()) }
}

fn insert(db: &Database, saved: &SavedJob) -> Result<(), String> {
    validate_ring(saved)?;
    let raw = serde_json::to_string(saved).map_err(|error| error.to_string())?;
    db.conn.execute("INSERT INTO dsh_jobs(id,request_id,session_id,runtime_id,runtime_generation,upstream_job_id,status,record,created_at,updated_at) VALUES(?1,?2,?3,?4,?5,NULL,?6,?7,?8,?8)",
        params![saved.job.id,saved.claim.action.request_id,saved.claim.action.session_id,saved.claim.action.runtime_id,saved.claim.runtime_generation,saved.job.status,raw,now_ms()])
        .map_err(|error| error.to_string())?;
    Ok(())
}

fn exact_claim(db: &Database, saved: &SavedJob) -> Result<StoredAction, String> {
    let current = office_claim(db, &saved.claim.action.request_id)?;
    verify_office_claim(&saved.claim,&current)?;
    let projection = StoredAction { action:saved.job.action.clone(), ..saved.claim.clone() };
    verify_office_claim(&saved.claim,&projection)?;
    if current.action.tool != "shell.run" { return Err("Only reviewed shell.run can own a background job".into()); }
    Ok(current)
}

fn live(db: &Database, state: &HostState, saved: &SavedJob) -> Result<(), String> {
    let active = state.active.as_ref().filter(|active| active.id == saved.claim.action.runtime_id && active.generation == saved.claim.runtime_generation)
        .ok_or("This job's exact native runtime generation is no longer active")?;
    let authority = resolve_authority(db,active,&saved.claim.action.sdk_session_id)?;
    super::goals::guard_runtime(state, &authority)?;
    super::goals::guard_stored(db, &authority, &saved.claim)?;
    let action = &saved.claim.action;
    if authority.session.id != action.session_id || authority.session.project_id != action.project_id
        || authority.runtime.identity.profile_id != action.provider_profile_id
        || authority.runtime.fingerprint != action.provider_fingerprint
        || authority.canonical_root.to_string_lossy() != action.root
        || action.thread_id != format!("harness-{}",authority.session.id)
        || authority.saved_project_root != saved.claim.expected_project_root
    { return Err("Background job runtime, provider, session or folder authority changed".into()); }
    exact_claim(db,saved)?;
    Ok(())
}

fn desktop(db: &Database, saved: &SavedJob, session: &str, project: Option<&str>) -> Result<(), String> {
    verify_undo_scope(db,&saved.claim,session,project)?;
    exact_claim(db,saved)?;
    Ok(())
}

fn refresh(db: &Database, saved: &mut SavedJob) -> Result<(), String> {
    let original = serde_json::to_value(&*saved).map_err(|error| error.to_string())?;
    let mut current = exact_claim(db,saved)?;
    if let Some(run) = db.request_run(&current.action.request_id).map_err(|error| error.to_string())? {
        verify_run(&current,&run)?;
        current.action.run_id = Some(run.id);
    }
    saved.job.action = current.action;
    if !saved.terminal() && saved.job.status != "stopping" {
        if saved.spawn_attempted {
            if saved.job.action.terminal() {
                // A host tombstone is cancellation intent, never process join proof.
                saved.job.status = "stopping".into();
                saved.job.error = Some("Native execution ended before process join was confirmed; waiting for owned process cleanup.".into());
            }
        } else if saved.job.action.terminal() {
            saved.revoked = true;
            saved.job.status = match saved.job.action.status.as_str() {
                "cancelled" => "cancelled", "interrupted" => "interrupted", _ => "failed",
            }.into();
            saved.job.error = saved.job.action.error.clone().or_else(|| Some("The reviewed native action ended before process start.".into()));
        } else if saved.job.action.status == "awaiting_review" || saved.job.action.status == "confirming" {
            saved.job.status = "awaiting_review".into();
        }
    }
    if serde_json::to_value(&*saved).map_err(|error| error.to_string())? != original { save(db,saved)?; }
    Ok(())
}

fn stop_saved(saved: &mut SavedJob, interrupted: bool, reason: &str) {
    if saved.terminal() { return; }
    saved.revoked = true;
    saved.interrupt_requested |= interrupted;
    saved.job.stop_requested_at.get_or_insert_with(now_ms);
    saved.job.error = Some(reason.into());
    saved.job.status = if saved.spawn_attempted && saved.job.joined_at.is_none() { "stopping" }
        else if saved.interrupt_requested { "interrupted" } else { "cancelled" }.into();
}

fn combine(first: Result<(),String>, second: Result<(),String>) -> Result<(),String> {
    match (first,second) {
        (Ok(()),Ok(())) => Ok(()),
        (Err(error),Ok(())) | (Ok(()),Err(error)) => Err(error),
        (Err(first),Err(second)) => Err(format!("{first}; {second}")),
    }
}

fn persist_stop(db: &Database, saved: &mut SavedJob, interrupted: bool, reason: &str) -> Result<(),String> {
    let refreshed = refresh(db,saved);
    stop_saved(saved,interrupted,reason);
    // Try the stop tombstone even if refresh could not save a newer projection.
    combine(refreshed,save(db,saved))
}

impl DshHostActions {
    pub(crate) fn job_prepare(&self, runtime_id: &str, sdk_session_id: &str, call_id: &str, label: &str, args: Value) -> Result<DshJob,String> {
        if label.trim().is_empty() || label.len() > 200 || label.chars().any(char::is_control) {
            return Err("A background job needs a label of at most 200 bytes without control characters".into());
        }
        // claim deliberately does not drive. A previous orphan claim is never adopted.
        let (claim,fresh) = self.claim(runtime_id,sdk_session_id,call_id,"shell.run",args)?;
        let action_id = claim.action.id.clone();
        let result = (|| {
            let state = self.state.lock().map_err(|error|error.to_string())?;
            let db = self.agent.db.lock().map_err(|error|error.to_string())?;
            if let Some(mut saved) = load(&db,&claim.action.id)? {
                live(&db,&state,&saved)?;
                if saved.job.label != label { return Err("A saved job call identity cannot be reused with a changed label".into()); }
                refresh(&db,&mut saved)?;
                return Ok(saved.job);
            }
            if !fresh { return Err("This call has a native claim without a saved job admission. It cannot be adopted or replayed; use a new reviewed call.".into()); }
            let saved = SavedJob {
                job:DshJob { id:claim.action.id.clone(),label:label.into(),status:"prepared".into(),
                    action:claim.action.clone(),runtime_generation:claim.runtime_generation.clone(),upstream_job_id:None,pid:None,spawn_attempted:false,
                    start_intent_at:None,started_at:None,joined_at:None,stop_requested_at:None,output_start:0,output_end:0,result:None,error:None },
                claim,revoked:false,interrupt_requested:false,dispatched:false,spawn_attempted:false,native_action_id:None,
                chunks:Vec::new(),stdout_carry:Vec::new(),stderr_carry:Vec::new(),
            };
            live(&db,&state,&saved)?;
            insert(&db,&saved)?;
            Ok(saved.job)
        })();
        if result.is_err() && fresh {
            // Even ENOSPC must leave the unique action claim non-executable.
            let _ = self.stop_action(&action_id,"refused","Background job admission failed before any process was scheduled; this call cannot be replayed.");
        }
        result
    }

    pub(crate) fn job_bind_start(&self, runtime_id: &str, sdk_session_id: &str, job_id: &str, upstream_job_id: &str) -> Result<DshJob,String> {
        valid_id(job_id,"background job")?;
        valid_id(upstream_job_id,"upstream background job")?;
        let executor = tokio::runtime::Handle::try_current().map_err(|_|"Background jobs require the native async runtime")?;
        let state = self.state.lock().map_err(|error|error.to_string())?;
        let db = self.agent.db.lock().map_err(|error|error.to_string())?;
        let mut saved = load(&db,job_id)?.ok_or("Background job not found")?;
        runtime_owner(&db,&state,&saved,runtime_id,sdk_session_id)?;
        if saved.revoked { return Err("This background job admission was revoked and cannot start".into()); }
        if let Some(existing) = &saved.job.upstream_job_id {
            if existing != upstream_job_id { return Err("A native job cannot be rebound to a different upstream handle".into()); }
            refresh(&db,&mut saved)?;
            return Ok(saved.job);
        }
        if saved.dispatched || saved.spawn_attempted || saved.job.status != "prepared" || saved.claim.action.terminal() {
            return Err("This background job is no longer an unused preparation".into());
        }
        self.check_age(&saved.claim)?;
        saved.job.upstream_job_id = Some(upstream_job_id.into());
        saved.job.start_intent_at = Some(now_ms());
        saved.job.status = "starting".into();
        saved.dispatched = true;
        register(self,&saved.claim.action.request_id)?;
        if let Err(error) = save(&db,&saved) {
            unregister(&self.agent.db,&saved.claim.action.request_id);
            return Err(error);
        }
        let work = saved.claim.clone();
        let manager = self.clone();
        // Exact one-time mapping/start intent is durable before the task exists.
        executor.spawn(async move { manager.job_drive(work).await; });
        self.changed.notify_waiters();
        Ok(saved.job)
    }

    async fn job_drive(&self, claim: StoredAction) {
        let result = self.drive(claim.clone()).await;
        if let Err(error) = &result { let _ = self.stop_action(&claim.action.id,"failed",error); }
        let settle = (|| {
            let _state = self.state.lock().map_err(|error|error.to_string())?;
            let db = self.agent.db.lock().map_err(|error|error.to_string())?;
            let mut saved = load(&db,&claim.action.id)?.ok_or("Background job disappeared during native execution")?;
            refresh(&db,&mut saved)?;
            if let Err(error) = &result {
                if !saved.terminal() {
                    stop_saved(&mut saved,false,error);
                    if !saved.spawn_attempted { saved.job.status = "failed".into(); }
                    save(&db,&saved)?;
                }
            }
            Ok::<bool,String>(!saved.spawn_attempted || saved.job.joined_at.is_some())
        })();
        if matches!(settle,Ok(true)) { unregister(&self.agent.db,&claim.action.request_id); }
        if let Err(error) = settle {
            if let Ok(mut state) = self.state.lock() { state.failures.insert(claim.action.id,error); }
            let _ = self.agent.cancel_request(&claim.action.request_id);
        }
        self.changed.notify_waiters();
    }

    pub(crate) fn job_get_runtime(&self, runtime_id: &str, sdk_session_id: &str, job_id: &str) -> Result<DshJob,String> {
        let state = self.state.lock().map_err(|error|error.to_string())?;
        let db = self.agent.db.lock().map_err(|error|error.to_string())?;
        let mut saved = load(&db,job_id)?.ok_or("Background job not found")?;
        runtime_owner(&db,&state,&saved,runtime_id,sdk_session_id)?;
        refresh(&db,&mut saved)?;
        Ok(saved.job)
    }

    pub(crate) fn job_read_runtime(&self, runtime_id: &str, sdk_session_id: &str, job_id: &str, after: u64, limit: usize) -> Result<DshJobOutput,String> {
        let state = self.state.lock().map_err(|error|error.to_string())?;
        let db = self.agent.db.lock().map_err(|error|error.to_string())?;
        let mut saved = load(&db,job_id)?.ok_or("Background job not found")?;
        runtime_owner(&db,&state,&saved,runtime_id,sdk_session_id)?;
        refresh(&db,&mut saved)?;
        output_page(&saved,after,limit)
    }

    pub(crate) fn job_stop_runtime(&self, runtime_id: &str, sdk_session_id: &str, job_id: &str) -> Result<DshJob,String> {
        let (job,persisted) = {
            let state = self.state.lock().map_err(|error|error.to_string())?;
            let db = self.agent.db.lock().map_err(|error|error.to_string())?;
            let mut saved = load(&db,job_id)?.ok_or("Background job not found")?;
            runtime_owner(&db,&state,&saved,runtime_id,sdk_session_id)?;
            let persisted = persist_stop(&db,&mut saved,false,"Cancellation requested by the owning Harness session.");
            (saved.job,persisted)
        };
        // Native stop is attempted even when its journal write fails.
        let stopped = self.stop_action(&job.id,"cancelled","Cancellation requested by the owning Harness session.");
        self.changed.notify_waiters();
        combine(persisted,stopped)?;
        Ok(job)
    }

    pub(crate) fn jobs_list(&self, session_id: &str, project_id: Option<&str>, offset: usize, limit: usize) -> Result<DshJobPage,String> {
        valid_id(session_id,"session")?;
        let _state = self.state.lock().map_err(|error|error.to_string())?;
        let db = self.agent.db.lock().map_err(|error|error.to_string())?;
        require_session(&db,session_id,project_id)?;
        let ids = job_ids(&db,Some(session_id),None,true)?;
        let total = ids.len();
        let offset = offset.min(100_000);
        let limit = limit.clamp(1,LIST_PAGE);
        let mut items = Vec::new();
        for id in ids.into_iter().skip(offset).take(limit) {
            let mut saved = load(&db,&id)?.ok_or("Background job disappeared while listing")?;
            desktop(&db,&saved,session_id,project_id)?;
            refresh(&db,&mut saved)?;
            items.push(saved.job);
        }
        Ok(DshJobPage {items,offset,limit,total})
    }

    pub(crate) fn job_get(&self, session_id: &str, project_id: Option<&str>, job_id: &str) -> Result<DshJob,String> {
        let _state = self.state.lock().map_err(|error|error.to_string())?;
        let db = self.agent.db.lock().map_err(|error|error.to_string())?;
        let mut saved = load(&db,job_id)?.ok_or("Background job not found")?;
        desktop(&db,&saved,session_id,project_id)?;
        refresh(&db,&mut saved)?;
        Ok(saved.job)
    }

    pub(crate) fn job_read(&self, session_id: &str, project_id: Option<&str>, job_id: &str, after: u64, limit: usize) -> Result<DshJobOutput,String> {
        let _state = self.state.lock().map_err(|error|error.to_string())?;
        let db = self.agent.db.lock().map_err(|error|error.to_string())?;
        let mut saved = load(&db,job_id)?.ok_or("Background job not found")?;
        desktop(&db,&saved,session_id,project_id)?;
        refresh(&db,&mut saved)?;
        output_page(&saved,after,limit)
    }

    pub(crate) fn job_stop(&self, session_id: &str, project_id: Option<&str>, job_id: &str) -> Result<DshJob,String> {
        let (job,persisted) = {
            let _state = self.state.lock().map_err(|error|error.to_string())?;
            let db = self.agent.db.lock().map_err(|error|error.to_string())?;
            let mut saved = load(&db,job_id)?.ok_or("Background job not found")?;
            desktop(&db,&saved,session_id,project_id)?;
            let persisted = persist_stop(&db,&mut saved,false,"Cancellation requested from the owning FRIDAY workspace.");
            (saved.job,persisted)
        };
        let stopped = self.stop_action(&job.id,"cancelled","Cancellation requested from the owning FRIDAY workspace.");
        self.changed.notify_waiters();
        combine(persisted,stopped)?;
        Ok(job)
    }

    pub(crate) fn job_deactivate(&self, runtime_id: &str, generation: Option<&str>) -> Result<(),String> {
        let requests = {
            let _state = self.state.lock().map_err(|error|error.to_string())?;
            let db = self.agent.db.lock().map_err(|error|error.to_string())?;
            let mut requests = Vec::new();
            let mut errors = Vec::new();
            for id in job_ids(&db,None,Some(runtime_id),false)? {
                let mut saved = load(&db,&id)?.ok_or("Background job disappeared during deactivation")?;
                if generation.is_some_and(|generation|saved.claim.runtime_generation != generation) { continue; }
                stop_saved(&mut saved,true,"The owning native runtime stopped; process cleanup must finish before this job is settled.");
                requests.push(saved.claim.action.request_id.clone());
                if let Err(error) = save(&db,&saved) { errors.push(error); }
            }
            (requests,errors)
        };
        let (requests,mut errors) = requests;
        for request in requests { if let Err(error) = self.agent.cancel_request(&request) { errors.push(error); } }
        self.changed.notify_waiters();
        if errors.is_empty() { Ok(()) } else { Err(errors.join("; ")) }
    }

    pub(crate) fn job_cleanup_scope(&self, runtime_id: &str) -> Result<DshJobCleanup,String> {
        valid_id(runtime_id,"runtime")?;
        let state = self.state.lock().map_err(|error|error.to_string())?;
        let active = state.active.as_ref().filter(|active|active.id == runtime_id)
            .ok_or("Capture job cleanup ownership while its exact native runtime is live")?;
        Ok(DshJobCleanup {db:Arc::downgrade(&self.agent.db),runtime_id:active.id.clone(),generation:active.generation.clone()})
    }

    pub(crate) fn job_get_cleanup(&self, scope: &DshJobCleanup, sdk_session_id: &str, job_id: &str) -> Result<DshJob,String> {
        let _state = self.state.lock().map_err(|error|error.to_string())?;
        let db = self.agent.db.lock().map_err(|error|error.to_string())?;
        let mut saved = load(&db,job_id)?.ok_or("Background job not found")?;
        cleanup_owner(&self.agent.db,&db,scope,&saved,sdk_session_id)?;
        refresh(&db,&mut saved)?;
        Ok(saved.job)
    }

    pub(crate) fn job_read_cleanup(&self, scope: &DshJobCleanup, sdk_session_id: &str, job_id: &str, after: u64, limit: usize) -> Result<DshJobOutput,String> {
        let _state = self.state.lock().map_err(|error|error.to_string())?;
        let db = self.agent.db.lock().map_err(|error|error.to_string())?;
        let mut saved = load(&db,job_id)?.ok_or("Background job not found")?;
        cleanup_owner(&self.agent.db,&db,scope,&saved,sdk_session_id)?;
        refresh(&db,&mut saved)?;
        output_page(&saved,after,limit)
    }

    pub(crate) fn job_stop_cleanup(&self, scope: &DshJobCleanup, sdk_session_id: &str, job_id: &str) -> Result<DshJob,String> {
        let (job,persisted) = {
            let _state = self.state.lock().map_err(|error|error.to_string())?;
            let db = self.agent.db.lock().map_err(|error|error.to_string())?;
            let mut saved = load(&db,job_id)?.ok_or("Background job not found")?;
            cleanup_owner(&self.agent.db,&db,scope,&saved,sdk_session_id)?;
            let persisted = persist_stop(&db,&mut saved,false,"Cancellation requested by the exact captured native job owner.");
            (saved.job,persisted)
        };
        let stopped = self.stop_action(&job.id,"cancelled","Cancellation requested by the exact captured native job owner.");
        self.changed.notify_waiters();
        combine(persisted,stopped)?;
        Ok(job)
    }

    pub(crate) async fn job_wait_cleanup_settled(&self, scope: &DshJobCleanup, timeout: std::time::Duration) -> Result<(),String> {
        if !Weak::ptr_eq(&scope.db,&Arc::downgrade(&self.agent.db)) {
            return Err("Job cleanup capability belongs to a different native database".into());
        }
        self.job_wait_settled(&scope.runtime_id,&scope.generation,timeout).await
    }

    pub(crate) async fn job_wait_settled(&self, runtime_id: &str, generation: &str, timeout: std::time::Duration) -> Result<(),String> {
        valid_id(runtime_id,"runtime")?;
        valid_id(generation,"runtime generation")?;
        if self.job_unsettled(runtime_id,generation)?.is_empty() { return Ok(()); }
        let outcome = tokio::time::timeout(timeout,async {
            loop {
                if self.job_unsettled(runtime_id,generation)?.is_empty() { return Ok::<(),String>(()); }
                tokio::select! {
                    _ = self.changed.notified() => {},
                    _ = tokio::time::sleep(super::POLL_INTERVAL) => {},
                }
            }
        }).await;
        match outcome {
            Ok(result) => result,
            Err(_) => Err("Native background jobs are still stopping: the owned process tree and readers have not all recorded a confirmed join. Cleanup ownership is retained; timeout does not settle or replay work.".into()),
        }
    }

    fn job_unsettled(&self, runtime_id: &str, generation: &str) -> Result<Vec<String>,String> {
        let state = self.state.lock().map_err(|error|error.to_string())?;
        if state.active.as_ref().is_some_and(|active|active.id == runtime_id && active.generation == generation) {
            return Err("Remove this exact runtime generation's execution authority before waiting for native job cleanup".into());
        }
        let db = self.agent.db.lock().map_err(|error|error.to_string())?;
        let mut pending = Vec::new();
        for id in job_ids(&db,None,Some(runtime_id),true)? {
            let saved = load(&db,&id)?.ok_or("Background job disappeared during cleanup barrier")?;
            if saved.claim.runtime_generation != generation { continue; }
            exact_claim(&db,&saved)?;
            // process_starting must save spawn_attempted under these same locks
            // before Command.spawn. The inactive generation can never acquire
            // that gate now, so false is an exact durable no-start proof.
            if saved.spawn_attempted && saved.job.joined_at.is_none() { pending.push(id); }
        }
        Ok(pending)
    }

    pub(crate) fn job_archive_guard(&self, session_id: &str, project_id: Option<&str>) -> Result<(),String> {
        let _state = self.state.lock().map_err(|error|error.to_string())?;
        let db = self.agent.db.lock().map_err(|error|error.to_string())?;
        archive_guard(&db,session_id,project_id)
    }

    pub(crate) fn job_archive_session(&self, session_id: &str, project_id: Option<&str>, expected_revision: u32) -> Result<DshSessionRecord,String> {
        // The same admission locks cover both the guard and actual archive write.
        let _state = self.state.lock().map_err(|error|error.to_string())?;
        let db = self.agent.db.lock().map_err(|error|error.to_string())?;
        archive_guard(&db,session_id,project_id)?;
        let mut session = require_session(&db,session_id,project_id)?;
        session.status = DshSessionStatus::Archived;
        db.update_dsh_session(&session,expected_revision).map_err(|error|error.to_string())
    }
}

fn cleanup_owner(db_arc: &Arc<Mutex<Database>>, db: &Database, scope: &DshJobCleanup, saved: &SavedJob, sdk_session_id: &str) -> Result<(),String> {
    let action = &saved.claim.action;
    if !Weak::ptr_eq(&scope.db,&Arc::downgrade(db_arc)) || scope.runtime_id != action.runtime_id
        || scope.generation != saved.claim.runtime_generation || action.sdk_session_id != sdk_session_id {
        return Err("Captured job cleanup ownership does not match this database, generation or SDK session".into());
    }
    exact_claim(db,saved)?;
    let session = require_session(db,&action.session_id,action.project_id.as_deref())?;
    if session.sdk_session_id != action.sdk_session_id || session.profile != crate::dsh_provider::UPSTREAM_PROFILE
        || session.provider != action.provider_profile_id
        || session.provider_fingerprint.as_deref() != Some(action.provider_fingerprint.as_str())
        || action.thread_id != format!("harness-{}",session.id) {
        return Err("Captured job cleanup no longer matches its exact native session".into());
    }
    match (session.project_id.as_deref(),session.root.as_deref(),saved.claim.expected_project_root.as_deref()) {
        (Some(_),Some(root),Some(_)) if root == action.root => {},
        (None,None,None) => {},
        _ => return Err("Captured job cleanup has an inconsistent immutable project folder".into()),
    }
    // No fresh filesystem/provider setting is required to stop an already-owned
    // process after its folder/provider is removed. This token can only observe
    // or stop the original captured work; it cannot start or retarget anything.
    Ok(())
}

fn runtime_owner(db: &Database, state: &HostState, saved: &SavedJob, runtime_id: &str, sdk_session_id: &str) -> Result<(),String> {
    if saved.claim.action.runtime_id != runtime_id || saved.claim.action.sdk_session_id != sdk_session_id {
        return Err("Background job belongs to a different runtime or SDK session".into());
    }
    live(db,state,saved)
}

fn archive_guard(db: &Database, session_id: &str, project_id: Option<&str>) -> Result<(),String> {
    require_session(db,session_id,project_id)?;
    for id in job_ids(db,Some(session_id),None,true)? {
        let mut saved = load(db,&id)?.ok_or("Background job disappeared during archive guard")?;
        desktop(db,&saved,session_id,project_id)?;
        // Generic cancel_call may have tombstoned a lost prepare response before
        // any consumer could refresh its job projection. Settle that proven
        // no-start cancellation here under the same archive/admission locks.
        refresh(db,&mut saved)?;
        if !saved.terminal() || saved.spawn_attempted && saved.job.joined_at.is_none() {
            return Err("This session still owns a prepared, reviewed, running, stopping or unconfirmed process job. Stop it and wait for confirmed cleanup before archiving.".into());
        }
    }
    // Covers the claim→job persistence interval and orphan claims as well as
    // ordinary native work. Admission and archive both hold state→DB locks.
    let pending: bool = db.conn.query_row("SELECT EXISTS(SELECT 1 FROM dsh_host_actions WHERE session_id=?1 AND status NOT IN ('completed','failed','refused','cancelled','interrupted'))",
        params![session_id],|row|row.get(0)).map_err(|error|error.to_string())?;
    if pending { return Err("This session still has an unsettled native action or job preparation. Inspect or stop it before archiving.".into()); }
    Ok(())
}

/// Ownership recognition deliberately includes revoked/terminal jobs. Such a
/// request must be refused by admission, never fall back to an opaque executor.
pub fn owns_request(context: &RunContext) -> Result<bool,String> {
    let Some(request) = context.run.request_id.as_deref() else { return Ok(false); };
    let db = context.db.lock().map_err(|error|error.to_string())?;
    let schema: bool = db.conn.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='dsh_jobs')",[],|row|row.get(0)).map_err(|error|error.to_string())?;
    if !schema { return Ok(false); }
    let Some(saved) = by_request(&db,request)? else { return Ok(false); };
    verify_context(&db,&saved,context,false)?;
    Ok(true)
}

fn verify_context(db: &Database, saved: &SavedJob, context: &RunContext, require_action: bool) -> Result<(),String> {
    let current = exact_claim(db,saved)?;
    verify_run(&current,&context.run)?;
    let run = db.request_run(&current.action.request_id).map_err(|error|error.to_string())?
        .ok_or("Background process has no durable owning native run")?;
    verify_run(&current,&run)?;
    if run.id != context.run.id || context.project_root.as_ref().map(|root|root.to_string_lossy().into_owned()) != current.expected_project_root {
        return Err("Background process context does not match its captured run and project root".into());
    }
    if require_action {
        let native = saved.native_action_id.as_deref().ok_or("Background process has no exact reviewed native action")?;
        let row = db.conn.query_row("SELECT run_id,tool_name,args,tier FROM run_actions WHERE id=?1",params![native],
            |row|Ok((row.get::<_,String>(0)?,row.get::<_,String>(1)?,row.get::<_,String>(2)?,row.get::<_,String>(3)?)))
            .optional().map_err(|error|error.to_string())?.ok_or("Background process native action disappeared")?;
        let args: Value = serde_json::from_str(&row.2).map_err(|_|"Background process native action arguments are unreadable")?;
        if row.0 != run.id || row.1 != "shell.run" || args != current.action.args || row.3 != "Red" {
            return Err("Background process exact native action ownership changed".into());
        }
    }
    Ok(())
}

fn executable(db: &Database, state: &HostState, saved: &SavedJob, context: &RunContext) -> Result<(),String> {
    live(db,state,saved)?;
    let claim = exact_claim(db,saved)?;
    let run = db.request_run(&claim.action.request_id).map_err(|error|error.to_string())?
        .ok_or("Background process has no durable native run")?;
    if claim.action.terminal() || state.failures.contains_key(&saved.job.id)
        || now_ms().saturating_sub(claim.action.created_at) >= super::MAX_ACTION_AGE_MS
        || !matches!(run.status.as_str(),"queued"|"running"|"awaiting_confirmation")
        || saved.revoked || saved.terminal() || !saved.dispatched || saved.job.upstream_job_id.is_none()
        || context.cancelled.load(Ordering::Acquire) {
        return Err("Background process admission was cancelled, expired or revoked".into());
    }
    Ok(())
}

pub fn process_check(context: &RunContext) -> Result<(),String> {
    let entry = registered(context)?;
    let state_arc = entry.state.upgrade().ok_or("Background job host was dropped")?;
    let state = state_arc.lock().map_err(|error|error.to_string())?;
    let db = context.db.lock().map_err(|error|error.to_string())?;
    let request = context.run.request_id.as_deref().ok_or("Background process has no request")?;
    let saved = by_request(&db,request)?.ok_or("Background process has no saved admission")?;
    verify_context(&db,&saved,context,saved.spawn_attempted)?;
    executable(&db,&state,&saved,context)
}

/// The command always uses its captured native root, including personal jobs.
pub fn process_root(context: &RunContext) -> Result<std::path::PathBuf,String> {
    process_check(context)?;
    let db = context.db.lock().map_err(|error|error.to_string())?;
    let request = context.run.request_id.as_deref().ok_or("Background process has no request")?;
    let saved = by_request(&db,request)?.ok_or("Background process has no saved admission")?;
    verify_context(&db,&saved,context,saved.spawn_attempted)?;
    Ok(std::path::PathBuf::from(saved.claim.action.root))
}

pub fn process_starting(context: &RunContext, binary: &str, args: &[String]) -> Result<(),String> {
    let entry = registered(context)?;
    let state_arc = entry.state.upgrade().ok_or("Background job host was dropped")?;
    let state = state_arc.lock().map_err(|error|error.to_string())?;
    let db = context.db.lock().map_err(|error|error.to_string())?;
    let request = context.run.request_id.as_deref().ok_or("Background process has no request")?;
    let mut saved = by_request(&db,request)?.ok_or("Background process has no saved admission")?;
    verify_context(&db,&saved,context,false)?;
    executable(&db,&state,&saved,context)?;
    if saved.revoked || saved.terminal() || !saved.dispatched || saved.spawn_attempted
        || saved.job.upstream_job_id.is_none() || context.cancelled.load(Ordering::Acquire) {
        return Err("This background job cannot start another process".into());
    }
    if saved.claim.action.args != json!({"binary":binary,"args":args}) {
        return Err("Process binary and arguments differ from the exact reviewed shell call".into());
    }
    let mut statement = db.conn.prepare("SELECT id FROM run_actions WHERE run_id=?1 AND tool_name='shell.run' AND args=?2 AND tier='Red' AND status='running' AND reconcile_required=0 ORDER BY id LIMIT 2")
        .map_err(|error|error.to_string())?;
    let actions = statement.query_map(params![context.run.id,saved.claim.action.args.to_string()],|row|row.get::<_,String>(0))
        .map_err(|error|error.to_string())?.collect::<rusqlite::Result<Vec<_>>>().map_err(|error|error.to_string())?;
    if actions.len() != 1 { return Err("Background start requires one exact approved running Red action".into()); }
    saved.native_action_id = actions.first().cloned();
    saved.spawn_attempted = true;
    saved.job.spawn_attempted = true;
    saved.job.action.run_id = Some(context.run.id.clone());
    saved.job.status = "starting".into();
    save(&db,&saved)?;
    wake(&entry);
    Ok(())
}

pub fn process_started(context: &RunContext, pid: u32) -> Result<(),String> {
    if pid == 0 { return Err("Background process returned an invalid process identity".into()); }
    let entry = registered(context)?;
    let state_arc = entry.state.upgrade().ok_or("Background job host was dropped")?;
    let state = state_arc.lock().map_err(|error|error.to_string())?;
    let db = context.db.lock().map_err(|error|error.to_string())?;
    let request = context.run.request_id.as_deref().ok_or("Background process has no request")?;
    let mut saved = by_request(&db,request)?.ok_or("Background process has no saved admission")?;
    verify_context(&db,&saved,context,true)?;
    if saved.job.joined_at.is_some() || !saved.spawn_attempted { return Err("Background process start is already settled or unclaimed".into()); }
    if let Some(existing) = saved.job.pid {
        if existing != pid { return Err("A background job cannot adopt a different process".into()); }
    }
    saved.job.pid = Some(pid);
    saved.job.started_at.get_or_insert_with(now_ms);
    let authority = executable(&db,&state,&saved,context).and_then(|()| {
        if saved.revoked || context.cancelled.load(Ordering::Acquire) { Err("Background process authority was revoked during start".into()) } else { Ok(()) }
    });
    if authority.is_ok() { saved.job.status = "running".into(); }
    else { saved.job.status = "stopping".into(); saved.job.error = authority.as_ref().err().cloned(); }
    save(&db,&saved)?;
    wake(&entry);
    authority
}

pub fn process_output(context: &RunContext, channel: &str, bytes: &[u8]) -> Result<(),String> {
    if !matches!(channel,"stdout"|"stderr") { return Err("Unknown background output channel".into()); }
    if bytes.len() > OUTPUT_PAGE { return Err("Background output chunk exceeds the bounded native page".into()); }
    let entry = registered(context)?;
    let state_arc = entry.state.upgrade().ok_or("Background job host was dropped")?;
    let _state = state_arc.lock().map_err(|error|error.to_string())?;
    let db = context.db.lock().map_err(|error|error.to_string())?;
    let request = context.run.request_id.as_deref().ok_or("Background process has no request")?;
    let mut saved = by_request(&db,request)?.ok_or("Background process has no saved admission")?;
    verify_context(&db,&saved,context,true)?;
    if !saved.spawn_attempted || saved.job.joined_at.is_some() { return Err("Background output arrived outside its owned process lifetime".into()); }
    append_bytes(&mut saved,channel,bytes,false)?;
    save(&db,&saved)?;
    wake(&entry);
    Ok(())
}

pub fn process_joined(context: &RunContext, result: &Value, stop_requested: bool) -> Result<(),String> {
    // An acknowledged join may be retried after its ephemeral registry entry was
    // retired. Only the identical already-durable outcome is accepted here.
    {
        let db = context.db.lock().map_err(|error|error.to_string())?;
        let request = context.run.request_id.as_deref().ok_or("Background process has no request")?;
        if let Some(saved) = by_request(&db,request)? {
            if saved.job.joined_at.is_some() {
                verify_context(&db,&saved,context,true)?;
                return if saved.job.result.as_ref() == Some(result) { Ok(()) }
                    else { Err("Background completion cannot be replaced by a different result".into()) };
            }
        }
    }
    if !result.is_object() || result.to_string().len() > 1024 * 1024 {
        return Err("Background completion must be a bounded native result object".into());
    }
    let entry = registered(context)?;
    let state_arc = entry.state.upgrade().ok_or("Background job host was dropped")?;
    let _state = state_arc.lock().map_err(|error|error.to_string())?;
    let db = context.db.lock().map_err(|error|error.to_string())?;
    let request = context.run.request_id.as_deref().ok_or("Background process has no request")?;
    let mut saved = by_request(&db,request)?.ok_or("Background process has no saved admission")?;
    verify_context(&db,&saved,context,true)?;
    if !saved.spawn_attempted { return Err("Background completion has no durable process start intent".into()); }
    if saved.job.joined_at.is_some() {
        return if saved.job.result.as_ref() == Some(result) { Ok(()) } else { Err("Background completion cannot be replaced by a different result".into()) };
    }
    if result["binary"].as_str() != saved.claim.action.args["binary"].as_str()
        || result["isError"].as_bool().is_none() || result["exit_code"].as_i64().is_none()
        || result["stdout"].as_str().is_none() || result["stderr"].as_str().is_none() {
        return Err("Background completion does not match its exact native shell result contract".into());
    }
    flush_carries(&mut saved)?;
    saved.job.joined_at = Some(now_ms());
    saved.job.action.run_id = Some(context.run.id.clone());
    saved.job.result = Some(result.clone());
    let timed_out = result["timedOut"].as_bool() == Some(true) || result["timed_out"].as_bool() == Some(true);
    let error = result["isError"].as_bool() == Some(true);
    saved.job.status = if saved.interrupt_requested { "interrupted" }
        else if timed_out { "failed" }
        else if stop_requested || (saved.job.stop_requested_at.is_some() && saved.job.pid.is_none()) { "cancelled" }
        else if error { "failed" } else { "completed" }.into();
    if saved.job.status == "completed" { saved.job.error = None; }
    if error && saved.job.error.is_none() {
        saved.job.error = Some(result["error"].as_str().unwrap_or("The native shell process ended without success.").into());
    }
    save(&db,&saved)?;
    wake(&entry);
    // The supervisor has joined all owners; no later callback may start/append.
    drop(db);
    unregister(&context.db,request);
    Ok(())
}

fn validate_ring(saved: &SavedJob) -> Result<(),String> {
    if saved.job.spawn_attempted != saved.spawn_attempted
        || (saved.job.pid.is_some() || saved.job.started_at.is_some() || saved.job.joined_at.is_some() || saved.native_action_id.is_some()) && !saved.spawn_attempted
        || saved.spawn_attempted && !saved.dispatched
        || saved.dispatched && (saved.job.upstream_job_id.is_none() || saved.job.start_intent_at.is_none())
        || saved.job.result.is_some() != saved.job.joined_at.is_some()
        || saved.job.output_end > MAX_SAFE_INTEGER || saved.job.output_start > saved.job.output_end
        || saved.job.output_end - saved.job.output_start > OUTPUT_CAPACITY as u64
        || saved.chunks.len() > MAX_OUTPUT_CHUNKS
        || saved.stdout_carry.len() > 3 || saved.stderr_carry.len() > 3 {
        return Err("Saved background output bounds are invalid".into());
    }
    let mut expected = saved.job.output_start;
    for chunk in &saved.chunks {
        if chunk.start != expected || chunk.end <= chunk.start || chunk.end - chunk.start != chunk.text.len() as u64
            || !matches!(chunk.channel.as_str(),"stdout"|"stderr") {
            return Err("Saved background output cursor or channel is invalid".into());
        }
        expected = chunk.end;
    }
    if expected != saved.job.output_end { return Err("Saved background output has an unmarked gap".into()); }
    Ok(())
}

fn append_text(saved: &mut SavedJob, channel: &str, text: String, lossy: bool) -> Result<(),String> {
    if text.is_empty() { return Ok(()); }
    let start = saved.job.output_end;
    let end = start.checked_add(text.len() as u64).filter(|end|*end <= MAX_SAFE_INTEGER)
        .ok_or("Background output cursor limit reached")?;
    if let Some(last) = saved.chunks.last_mut().filter(|last|last.channel == channel && last.text.len() + text.len() <= OUTPUT_PAGE) {
        last.text.push_str(&text);
        last.end = end;
        last.lossy |= lossy;
    } else {
        saved.chunks.push(DshJobChunk {start,end,channel:channel.into(),text,lossy});
    }
    saved.job.output_end = end;
    while saved.chunks.len() > MAX_OUTPUT_CHUNKS { saved.chunks.remove(0); }
    let minimum = end.saturating_sub(OUTPUT_CAPACITY as u64);
    while saved.chunks.first().is_some_and(|chunk|chunk.end <= minimum) { saved.chunks.remove(0); }
    if let Some(first) = saved.chunks.first_mut() {
        if first.start < minimum {
            let mut trim = (minimum-first.start) as usize;
            while trim < first.text.len() && !first.text.is_char_boundary(trim) { trim += 1; }
            first.text.drain(..trim);
            first.start += trim as u64;
        }
    }
    if saved.chunks.first().is_some_and(|chunk|chunk.text.is_empty()) { saved.chunks.remove(0); }
    saved.job.output_start = saved.chunks.first().map(|chunk|chunk.start).unwrap_or(end);
    Ok(())
}

fn append_bytes(saved: &mut SavedJob, channel: &str, bytes: &[u8], flush: bool) -> Result<(),String> {
    let carry = match channel { "stdout" => &mut saved.stdout_carry, "stderr" => &mut saved.stderr_carry,
        _ => return Err("Unknown background output channel".into()) };
    let mut input = std::mem::take(carry);
    input.extend_from_slice(bytes);
    let mut offset = 0;
    while offset < input.len() {
        match std::str::from_utf8(&input[offset..]) {
            Ok(text) => { append_text(saved,channel,text.into(),false)?; break; }
            Err(error) => {
                let prefix = error.valid_up_to();
                if prefix > 0 {
                    let text = std::str::from_utf8(&input[offset..offset+prefix]).map_err(|_|"UTF-8 prefix validation failed")?;
                    append_text(saved,channel,text.into(),false)?;
                    offset += prefix;
                }
                match error.error_len() {
                    Some(length) => { append_text(saved,channel,"\u{fffd}".into(),true)?; offset += length; }
                    None if flush => { append_text(saved,channel,"\u{fffd}".into(),true)?; break; }
                    None => {
                        let tail = input[offset..].to_vec();
                        match channel { "stdout" => saved.stdout_carry=tail, "stderr" => saved.stderr_carry=tail, _=>{} }
                        break;
                    }
                }
            }
        }
    }
    Ok(())
}

fn flush_carries(saved: &mut SavedJob) -> Result<(),String> {
    append_bytes(saved,"stdout",&[],true)?;
    append_bytes(saved,"stderr",&[],true)
}

fn output_page(saved: &SavedJob, after: u64, limit: usize) -> Result<DshJobOutput,String> {
    validate_ring(saved)?;
    if after > MAX_SAFE_INTEGER || after > saved.job.output_end { return Err("Output cursor is ahead of this job".into()); }
    let budget = limit.clamp(1,OUTPUT_PAGE);
    let mut cursor = after.max(saved.job.output_start);
    let mut gap = (after < cursor).then(||DshJobGap {from:after,to:cursor,reason:"Older output was discarded from the bounded native ring (256 KiB maximum with bounded channel metadata).".into()});
    let mut chunks = Vec::new();
    let mut remaining = budget;
    for chunk in &saved.chunks {
        if chunk.end <= cursor { continue; }
        let mut begin = cursor.saturating_sub(chunk.start) as usize;
        if begin > chunk.text.len() { return Err("Output cursor does not match the saved ring".into()); }
        let original = begin;
        while begin < chunk.text.len() && !chunk.text.is_char_boundary(begin) { begin += 1; }
        if begin > original {
            let next = chunk.start + begin as u64;
            gap = Some(DshJobGap {from:after,to:next,reason:"Cursor was inside a UTF-8 character; advanced to the next complete character.".into()});
            cursor = next;
        }
        if begin == chunk.text.len() { continue; }
        let mut end = begin.saturating_add(remaining).min(chunk.text.len());
        while end > begin && !chunk.text.is_char_boundary(end) { end -= 1; }
        if end == begin {
            if chunks.is_empty() && begin < chunk.text.len() { return Err("Output byte limit is too small for the next UTF-8 character".into()); }
            break;
        }
        let text = chunk.text[begin..end].to_owned();
        let next = chunk.start + end as u64;
        chunks.push(DshJobChunk {start:cursor,end:next,channel:chunk.channel.clone(),text,lossy:chunk.lossy});
        remaining -= end-begin;
        cursor = next;
        if remaining == 0 { break; }
    }
    Ok(DshJobOutput {job:saved.job.clone(),after,next:cursor,available_from:saved.job.output_start,end:saved.job.output_end,
        gap,chunks,has_more:cursor < saved.job.output_end})
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent::AgentCore;
    use crate::dsh_provider::DshProviderIdentity;
    use crate::providers::glm::GlmConfig;
    use crate::settings::ProviderProfile;
    use std::path::PathBuf;

    fn saved() -> SavedJob {
        let action = DshHostAction {
            id:"job-test".into(),runtime_id:"runtime-test".into(),session_id:"session-test".into(),
            sdk_session_id:"sdk-test".into(),call_id:"call-test".into(),request_id:"request-test".into(),
            member_binding_id:None,root_sdk_session_id:None,
            thread_id:"harness-session-test".into(),project_id:Some("project-test".into()),root:"test-root".into(),
            provider_profile_id:"primary".into(),provider_fingerprint:"fingerprint-test".into(),tool:"shell.run".into(),
            args:json!({"binary":"git","args":["status"]}),status:"claimed".into(),run_id:None,plan:None,result:None,
            error:None,created_at:1,updated_at:1,
        };
        SavedJob {
            job:DshJob {id:action.id.clone(),label:"Inspect repository".into(),status:"prepared".into(),action:action.clone(),
                runtime_generation:"generation-test".into(),upstream_job_id:None,pid:None,spawn_attempted:false,start_intent_at:None,started_at:None,
                joined_at:None,stop_requested_at:None,output_start:0,output_end:0,result:None,error:None},
            claim:StoredAction {action,runtime_generation:"generation-test".into(),requested_args:json!({"binary":"git","args":["status"]}),expected_project_root:Some("test-root".into())},
            revoked:false,interrupt_requested:false,dispatched:false,spawn_attempted:false,native_action_id:None,
            chunks:Vec::new(),stdout_carry:Vec::new(),stderr_carry:Vec::new(),
        }
    }

    #[test]
    fn independent_byte_cursors_preserve_channels_and_utf8() {
        let mut value = saved();
        append_bytes(&mut value,"stdout",b"one ",false).unwrap();
        append_bytes(&mut value,"stdout",&[0xf0,0x9f],false).unwrap();
        assert_eq!(value.job.output_end,4);
        append_bytes(&mut value,"stderr",b"warn",false).unwrap();
        append_bytes(&mut value,"stdout",&[0x8c,0x8d,b'!'],false).unwrap();
        assert!(value.stdout_carry.is_empty());
        let first = output_page(&value,0,8).unwrap();
        assert_eq!(first.chunks.iter().map(|chunk|chunk.text.as_str()).collect::<String>(),"one warn");
        assert_eq!(first.chunks[0].channel,"stdout");
        assert_eq!(first.chunks[1].channel,"stderr");
        assert_eq!(first.next,8);
        let next = output_page(&value,first.next,32).unwrap();
        assert_eq!(next.chunks[0].text,"🌍!");
        assert_eq!(next.next,13);
        assert!(!next.has_more);
        assert_eq!(output_page(&value,0,8).unwrap().chunks,first.chunks);
    }

    #[test]
    fn malformed_and_trailing_bytes_have_explicit_loss_markers() {
        let mut value = saved();
        append_bytes(&mut value,"stdout",&[b'a',0xff,b'b',0xe2],false).unwrap();
        assert_eq!(value.stdout_carry,vec![0xe2]);
        assert!(value.chunks.iter().any(|chunk|chunk.lossy));
        flush_carries(&mut value).unwrap();
        assert!(value.stdout_carry.is_empty());
        let page = output_page(&value,0,32).unwrap();
        assert_eq!(page.chunks.iter().map(|chunk|chunk.text.as_str()).collect::<String>(),"a�b�");
        assert!(page.chunks.iter().any(|chunk|chunk.lossy));
        assert_eq!(page.next,8);
    }

    #[test]
    fn ring_eviction_and_mid_character_cursors_report_forward_gaps() {
        let mut value = saved();
        append_text(&mut value,"stdout","🌍".into(),false).unwrap();
        append_text(&mut value,"stderr","x".repeat(OUTPUT_CAPACITY-3),false).unwrap();
        assert_eq!(value.job.output_start,4);
        assert!(value.job.output_end-value.job.output_start <= OUTPUT_CAPACITY as u64);
        let page = output_page(&value,0,OUTPUT_PAGE*2).unwrap();
        assert_eq!(page.gap.unwrap().to,4);
        assert_eq!(page.next,4+OUTPUT_PAGE as u64);
        assert_eq!(page.chunks.iter().map(|chunk|chunk.text.len()).sum::<usize>(),OUTPUT_PAGE);
        let mut unicode = saved();
        append_text(&mut unicode,"stdout","🌍".into(),false).unwrap();
        append_text(&mut unicode,"stderr","next".into(),false).unwrap();
        let aligned = output_page(&unicode,1,4).unwrap();
        assert_eq!(aligned.after,1);
        assert_eq!(aligned.gap.unwrap(),DshJobGap {from:1,to:4,reason:"Cursor was inside a UTF-8 character; advanced to the next complete character.".into()});
        assert_eq!(aligned.chunks[0].text,"next");
        assert_eq!(aligned.next,8);
        assert!(output_page(&unicode,9,32).is_err());
        assert!(output_page(&unicode,0,1).is_err());
    }

    #[test]
    fn output_metadata_and_page_size_are_bounded() {
        let mut value = saved();
        for index in 0..(MAX_OUTPUT_CHUNKS+10) {
            append_text(&mut value,if index%2==0 {"stdout"} else {"stderr"},"x".into(),false).unwrap();
        }
        assert_eq!(value.chunks.len(),MAX_OUTPUT_CHUNKS);
        assert_eq!(value.job.output_start,10);
        validate_ring(&value).unwrap();
        let page = output_page(&value,0,usize::MAX).unwrap();
        assert!(page.gap.is_some());
        assert!(page.chunks.iter().map(|chunk|chunk.text.len()).sum::<usize>() <= OUTPUT_PAGE);
        value.chunks[0].start += 1;
        assert!(validate_ring(&value).is_err());
    }

    #[test]
    fn pending_spawn_without_pid_stays_stopping_until_join() {
        let mut value = saved();
        value.dispatched = true;
        value.spawn_attempted = true;
        value.job.spawn_attempted = true;
        value.job.status = "starting".into();
        stop_saved(&mut value,false,"fixture stop");
        assert_eq!(value.job.status,"stopping");
        assert!(value.job.pid.is_none());
        assert!(value.job.joined_at.is_none());
        assert!(value.job.result.is_none());
        let mut no_start = saved();
        stop_saved(&mut no_start,false,"fixture stop");
        assert_eq!(no_start.job.status,"cancelled");
        assert!(no_start.revoked);
        let mut interrupted = saved();
        interrupted.spawn_attempted = true;
        interrupted.job.spawn_attempted = true;
        stop_saved(&mut interrupted,true,"fixture runtime stop");
        assert_eq!(interrupted.job.status,"stopping");
        assert!(interrupted.interrupt_requested);
    }

    #[test]
    fn startup_recovery_preserves_identity_and_never_manufactures_join() {
        let db = Database::open_in_memory().unwrap();
        init_schema(&db).unwrap();
        let mut value = saved();
        insert(&db,&value).unwrap();
        value.job.upstream_job_id = Some("upstream-1".into());
        value.job.start_intent_at = Some(2);
        value.dispatched = true;
        value.spawn_attempted = true;
        value.job.spawn_attempted = true;
        value.job.status = "running".into();
        value.job.pid = Some(1234);
        value.stdout_carry = vec![0xf0,0x9f];
        save(&db,&value).unwrap();
        init_schema(&db).unwrap();
        let recovered = load(&db,"job-test").unwrap().unwrap();
        assert_eq!(recovered.job.status,"interrupted");
        assert_eq!(recovered.job.upstream_job_id,Some("upstream-1".into()));
        assert_eq!(recovered.job.pid,Some(1234));
        assert!(recovered.job.joined_at.is_none());
        assert!(recovered.job.result.is_none());
        assert!(recovered.revoked);
        assert!(recovered.dispatched);
        assert!(recovered.chunks[0].lossy);
        init_schema(&db).unwrap();
        assert_eq!(load(&db,"job-test").unwrap().unwrap().job.output_end,recovered.job.output_end);
    }

    #[test]
    fn indexed_identity_corruption_is_rejected() {
        let db = Database::open_in_memory().unwrap();
        init_schema(&db).unwrap();
        insert(&db,&saved()).unwrap();
        db.conn.execute("UPDATE dsh_jobs SET runtime_generation='other' WHERE id='job-test'",[]).unwrap();
        assert!(load(&db,"job-test").is_err());
    }

    struct Fixture {
        root: PathBuf,
        actions: DshHostActions,
        agent: Arc<AgentCore>,
        identity: DshProviderIdentity,
        session: DshSessionRecord,
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = self.actions.deactivate("runtime-job-test");
            let _ = std::fs::remove_dir_all(&self.root);
        }
    }
    fn fixture() -> Fixture {
        let root = std::env::temp_dir().join(format!("friday-job-test-{}",uuid::Uuid::now_v7()));
        std::fs::create_dir(&root).unwrap();
        let profile = ProviderProfile {request_headers: Vec::new(),
        id:"primary".into(),name:"Fixture".into(),base_url:"http://127.0.0.1:11434/v1".into(),
            model:"fixture-model".into(),light_model:"fixture-model".into(),api_mode:"chat".into(),has_key:false,fallback:false};
        let identity = crate::dsh_provider::identity_for(&profile).unwrap();
        let agent = Arc::new(AgentCore::new(Arc::new(Mutex::new(Database::open_in_memory().unwrap())),GlmConfig::default()));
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
            db.save_setting("desktop_settings_v2",&json!({"profiles":[profile]}).to_string()).unwrap();
            db.workspace_save("project",&json!({"id":"project-job-test","name":"Fixture","rootPath":root.to_string_lossy()})).unwrap();
            db.create_dsh_session(DshSessionRecord {
                runtime_config: None,id:"session-job-test".into(),sdk_session_id:"sdk-job-test".into(),
                project_id:Some("project-job-test".into()),root:Some(root.to_string_lossy().into_owned()),profile:crate::dsh_provider::UPSTREAM_PROFILE.into(),
                provider:"primary".into(),model:identity.model.clone(),provider_fingerprint:Some(identity.fingerprint().unwrap()),name:"Fixture".into(),
                status:DshSessionStatus::Created,created_at:0,updated_at:0,revision:0}).unwrap()
        };
        let actions = DshHostActions::new(agent.clone()).unwrap();
        { let db = agent.db.lock().unwrap(); init_schema(&db).unwrap(); }
        actions.activate("runtime-job-test",identity.clone(),root.clone()).unwrap();
        Fixture {root,actions,agent,identity,session}
    }
    fn prepare(fixture: &Fixture, call: &str, label: &str) -> Result<DshJob,String> {
        fixture.actions.job_prepare("runtime-job-test","sdk-job-test",call,label,json!({"binary":"git","args":["status"]}))
    }

    #[test]
    fn prepare_retries_exact_identity_and_rejects_changed_reuse_without_drive() {
        let fixture = fixture();
        let first = prepare(&fixture,"call-1","Inspect").unwrap();
        let retry = prepare(&fixture,"call-1","Inspect").unwrap();
        assert_eq!(first.id,retry.id);
        assert_eq!(first.status,"prepared");
        assert!(first.action.run_id.is_none());
        assert!(prepare(&fixture,"call-1","Changed label").is_err());
        assert!(fixture.actions.job_prepare("runtime-job-test","sdk-job-test","call-1","Inspect",json!({"binary":"git","args":["diff"]})).is_err());
        let db = fixture.agent.db.lock().unwrap();
        assert!(db.request_run(&first.action.request_id).unwrap().is_none());
        assert_eq!(job_ids(&db,Some(&fixture.session.id),None,true).unwrap().len(),1);
    }

    #[test]
    fn failed_job_persistence_leaves_an_unusable_claim_not_a_replay() {
        let fixture = fixture();
        {
            let db = fixture.agent.db.lock().unwrap();
            db.conn.execute_batch("CREATE TRIGGER reject_job_insert BEFORE INSERT ON dsh_jobs BEGIN SELECT RAISE(FAIL,'fixture admission failure'); END;").unwrap();
        }
        assert!(prepare(&fixture,"call-orphan","Inspect").is_err());
        {
            let db = fixture.agent.db.lock().unwrap();
            db.conn.execute_batch("DROP TRIGGER reject_job_insert;").unwrap();
            let claim = super::super::action_by_call(&db,&fixture.session.id,&fixture.session.sdk_session_id,"call-orphan").unwrap().unwrap();
            assert_eq!(claim.action.status,"refused");
            assert!(db.request_run(&claim.action.request_id).unwrap().is_none());
        }
        assert!(prepare(&fixture,"call-orphan","Inspect").is_err());
        assert!(fixture.actions.jobs_list(&fixture.session.id,Some("project-job-test"),0,100).unwrap().items.is_empty());
    }

    #[test]
    fn desktop_scope_and_generation_cannot_be_substituted() {
        let fixture = fixture();
        let job = prepare(&fixture,"call-owner","Inspect").unwrap();
        assert!(fixture.actions.job_get(&fixture.session.id,None,&job.id).is_err());
        assert!(fixture.actions.job_get("different-session",Some("project-job-test"),&job.id).is_err());
        assert!(fixture.actions.job_get_runtime("different-runtime","sdk-job-test",&job.id).is_err());
        fixture.actions.deactivate("runtime-job-test").unwrap();
        fixture.actions.activate("runtime-job-test",fixture.identity.clone(),fixture.root.clone()).unwrap();
        assert!(fixture.actions.job_get_runtime("runtime-job-test","sdk-job-test",&job.id).is_err());
        assert!(prepare(&fixture,"call-owner","Inspect").is_err());
        // Offline desktop history retains the same saved native ownership.
        assert!(fixture.actions.job_get(&fixture.session.id,Some("project-job-test"),&job.id).is_ok());
    }

    #[test]
    fn stopped_preparation_is_terminal_and_archive_checks_actual_write() {
        let fixture = fixture();
        let job = prepare(&fixture,"call-archive","Inspect").unwrap();
        assert!(fixture.actions.job_archive_session(&fixture.session.id,Some("project-job-test"),fixture.session.revision).is_err());
        let stopped = fixture.actions.job_stop(&fixture.session.id,Some("project-job-test"),&job.id).unwrap();
        assert_eq!(stopped.status,"cancelled");
        assert!(stopped.pid.is_none());
        assert!(stopped.joined_at.is_none());
        assert!(fixture.actions.job_bind_start("runtime-job-test","sdk-job-test",&job.id,"upstream-job").is_err());
        let archived = fixture.actions.job_archive_session(&fixture.session.id,Some("project-job-test"),fixture.session.revision).unwrap();
        assert_eq!(archived.status,DshSessionStatus::Archived);
        assert!(prepare(&fixture,"after-archive","Inspect").is_err());
    }

    #[test]
    fn output_and_job_indices_are_not_shared_between_readers() {
        let fixture = fixture();
        let job = prepare(&fixture,"call-output","Inspect").unwrap();
        {
            let db = fixture.agent.db.lock().unwrap();
            let mut value = load(&db,&job.id).unwrap().unwrap();
            append_bytes(&mut value,"stdout",b"first\nsecond\n",false).unwrap();
            save(&db,&value).unwrap();
        }
        let first = fixture.actions.job_read(&fixture.session.id,Some("project-job-test"),&job.id,0,6).unwrap();
        let second = fixture.actions.job_read(&fixture.session.id,Some("project-job-test"),&job.id,0,6).unwrap();
        assert_eq!(first.chunks,second.chunks);
        assert_eq!(first.next,6);
        let tail = fixture.actions.job_read(&fixture.session.id,Some("project-job-test"),&job.id,first.next,32).unwrap();
        assert_eq!(tail.chunks[0].text,"second\n");
    }

    #[test]
    fn stop_still_tombstones_native_request_when_job_write_fails() {
        let fixture = fixture();
        let job = prepare(&fixture,"call-stop-failure","Inspect").unwrap();
        {
            let db = fixture.agent.db.lock().unwrap();
            db.conn.execute_batch("CREATE TRIGGER reject_job_update BEFORE UPDATE ON dsh_jobs BEGIN SELECT RAISE(FAIL,'fixture stop journal failure'); END;").unwrap();
        }
        assert!(fixture.actions.job_stop(&fixture.session.id,Some("project-job-test"),&job.id).is_err());
        let db = fixture.agent.db.lock().unwrap();
        let claim = office_claim(&db,&job.action.request_id).unwrap();
        assert_eq!(claim.action.status,"cancelled");
    }

    #[tokio::test]
    async fn upstream_bind_is_durable_once_and_stop_before_drive_cannot_spawn() {
        let fixture = fixture();
        let job = prepare(&fixture,"call-bind","Inspect").unwrap();
        let first = fixture.actions.job_bind_start("runtime-job-test","sdk-job-test",&job.id,"upstream-job-1").unwrap();
        let retry = fixture.actions.job_bind_start("runtime-job-test","sdk-job-test",&job.id,"upstream-job-1").unwrap();
        assert_eq!(first.id,retry.id);
        assert_eq!(first.start_intent_at,retry.start_intent_at);
        assert_eq!(first.upstream_job_id,Some("upstream-job-1".into()));
        assert!(fixture.actions.job_bind_start("runtime-job-test","sdk-job-test",&job.id,"other-upstream").is_err());
        // No await has allowed the scheduled drive to run. Cancellation's
        // durable no-start barrier wins even if that task polls afterward.
        fixture.actions.job_stop(&fixture.session.id,Some("project-job-test"),&job.id).unwrap();
        tokio::task::yield_now().await;
        let db = fixture.agent.db.lock().unwrap();
        let saved = load(&db,&job.id).unwrap().unwrap();
        assert_eq!(saved.job.status,"cancelled");
        assert!(saved.dispatched);
        assert!(!saved.spawn_attempted);
        assert!(db.request_run(&job.action.request_id).unwrap().is_none());
    }

    #[tokio::test]
    async fn failed_bind_and_duplicate_upstream_mapping_never_schedule_another_process() {
        let fixture = fixture();
        let first = prepare(&fixture,"call-map-1","Inspect first").unwrap();
        let second = prepare(&fixture,"call-map-2","Inspect second").unwrap();
        {
            let db = fixture.agent.db.lock().unwrap();
            db.conn.execute_batch("CREATE TRIGGER reject_job_bind BEFORE UPDATE ON dsh_jobs BEGIN SELECT RAISE(FAIL,'fixture bind failure'); END;").unwrap();
        }
        assert!(fixture.actions.job_bind_start("runtime-job-test","sdk-job-test",&first.id,"shared-upstream").is_err());
        {
            let db = fixture.agent.db.lock().unwrap();
            db.conn.execute_batch("DROP TRIGGER reject_job_bind;").unwrap();
            let saved = load(&db,&first.id).unwrap().unwrap();
            assert!(!saved.dispatched);
            assert!(saved.job.upstream_job_id.is_none());
        }
        fixture.actions.job_bind_start("runtime-job-test","sdk-job-test",&first.id,"shared-upstream").unwrap();
        assert!(fixture.actions.job_bind_start("runtime-job-test","sdk-job-test",&second.id,"shared-upstream").is_err());
        {
            let db = fixture.agent.db.lock().unwrap();
            let saved = load(&db,&second.id).unwrap().unwrap();
            assert!(!saved.dispatched);
            assert!(saved.job.upstream_job_id.is_none());
        }
        for job in [&first,&second] {
            fixture.actions.job_stop(&fixture.session.id,Some("project-job-test"),&job.id).unwrap();
        }
        tokio::task::yield_now().await;
    }

    /// Synthesizes only the existing review boundary in an isolated DB. It
    /// never approves a real process, invokes an executor or creates an OS PID.
    async fn reviewed_context(fixture: &Fixture, job: &DshJob) -> Arc<RunContext> {
        {
            let db = fixture.agent.db.lock().unwrap();
            let mut saved = load(&db,&job.id).unwrap().unwrap();
            saved.job.upstream_job_id = Some(format!("upstream-{}",job.id));
            saved.job.start_intent_at = Some(now_ms());
            saved.job.status = "starting".into();
            saved.dispatched = true;
            save(&db,&saved).unwrap();
        }
        register(&fixture.actions,&job.action.request_id).unwrap();
        // The fixture enters AgentCore directly rather than through drive's
        // retained foreground task. Register the same native claim while its
        // inert Red review is staged; no process or executor runs here.
        let claim = {
            let db = fixture.agent.db.lock().unwrap();
            office_claim(&db,&job.action.request_id).unwrap()
        };
        let work = fixture.actions.claim_foreground_work(&claim,"fixture-review").unwrap();
        let turn = fixture.agent.execute_request("Review inert background fixture","command",super::super::RequestContext {
            request_id:Some(job.action.request_id.clone()),thread_id:Some(job.action.thread_id.clone()),project_id:job.action.project_id.clone(),
            expected_project_root:Some(fixture.root.to_string_lossy().into_owned()),provider_profile_id:Some(job.action.provider_profile_id.clone()),
            tool_call:Some(json!({"name":"shell.run","args":job.action.args})),..Default::default()
        }).await.unwrap();
        work.finish().unwrap();
        assert_eq!(turn.pending_plan.as_ref().unwrap().tier,crate::tools::RiskTier::Red);
        let run_id = turn.run_id.as_deref().unwrap();
        let context = fixture.agent.runs.lock().unwrap().get(run_id).unwrap().clone();
        let native_id = {
            let staged = context.staged.lock().unwrap();
            assert_eq!(staged.len(),1);
            assert_eq!(staged[0].definition.name,"shell.run");
            staged[0].id.clone()
        };
        {
            let db = fixture.agent.db.lock().unwrap();
            db.action_status(&native_id,"running",None).unwrap();
            db.run_event(run_id,None,crate::memory::runs::RunStatus::Running,json!({"fixture":"reviewed-boundary"})).unwrap();
        }
        context
    }

    #[tokio::test]
    async fn callbacks_bind_exact_run_argv_and_keep_late_cleanup_after_revocation() {
        let fixture = fixture();
        let job = prepare(&fixture,"call-callback","Inspect").unwrap();
        let context = reviewed_context(&fixture,&job).await;
        assert!(owns_request(&context).unwrap());
        assert!(process_check(&context).is_ok());
        assert!(process_starting(&context,"git",&["diff".into()]).is_err());
        process_starting(&context,"git",&["status".into()]).unwrap();
        assert!(process_starting(&context,"git",&["status".into()]).is_err());
        process_started(&context,1234).unwrap();
        assert_eq!(process_root(&context).unwrap(),fixture.root.canonicalize().unwrap());
        process_output(&context,"stdout",b"before\n").unwrap();
        fixture.actions.deactivate("runtime-job-test").unwrap();
        assert!(process_check(&context).is_err());
        assert!(owns_request(&context).unwrap());
        let stopping = fixture.actions.job_get(&fixture.session.id,Some("project-job-test"),&job.id).unwrap();
        assert_eq!(stopping.status,"stopping");
        assert!(stopping.joined_at.is_none());
        // Cleanup evidence is retained after authority is removed. This is not
        // a grant to start or keep a process running.
        process_output(&context,"stderr",b"cleanup\n").unwrap();
        let result = json!({"binary":"git","exit_code":-1,"stdout":"before\n","stderr":"cleanup\n","isError":true,"stopped":true,"cancelled":true});
        process_joined(&context,&result,true).unwrap();
        process_joined(&context,&result,true).unwrap();
        assert!(process_joined(&context,&json!({"changed":true}),true).is_err());
        assert!(process_output(&context,"stdout",b"late").is_err());
        let settled = fixture.actions.job_get(&fixture.session.id,Some("project-job-test"),&job.id).unwrap();
        assert_eq!(settled.status,"interrupted");
        assert_eq!(settled.action.run_id,Some(context.run.id.clone()));
        assert!(settled.joined_at.is_some());
        assert_eq!(settled.result,Some(result));
    }


    #[tokio::test]
    async fn cleanup_scope_cannot_cross_database_generation_or_sdk_session() {
        let other = fixture();
        let fixture = fixture();
        let job = prepare(&fixture,"call-cleanup-owner","Inspect").unwrap();
        let scope = fixture.actions.job_cleanup_scope("runtime-job-test").unwrap();
        let other_scope = other.actions.job_cleanup_scope("runtime-job-test").unwrap();
        assert!(fixture.actions.job_get_cleanup(&other_scope,"sdk-job-test",&job.id).is_err());
        assert!(fixture.actions.job_get_cleanup(&scope,"wrong-sdk",&job.id).is_err());
        assert!(fixture.actions.job_wait_cleanup_settled(&scope,std::time::Duration::ZERO).await.is_err());
        fixture.actions.deactivate("runtime-job-test").unwrap();
        assert_eq!(fixture.actions.job_get_cleanup(&scope,"sdk-job-test",&job.id).unwrap().id,job.id);
        fixture.actions.job_read_cleanup(&scope,"sdk-job-test",&job.id,0,32).unwrap();
        fixture.actions.job_stop_cleanup(&scope,"sdk-job-test",&job.id).unwrap();
        fixture.actions.job_wait_cleanup_settled(&scope,std::time::Duration::ZERO).await.unwrap();
        fixture.actions.activate("runtime-job-test",fixture.identity.clone(),fixture.root.clone()).unwrap();
        let new_job = prepare(&fixture,"call-cleanup-new-generation","Inspect new").unwrap();
        assert!(fixture.actions.job_get_cleanup(&scope,"sdk-job-test",&new_job.id).is_err());
        assert!(fixture.actions.job_stop_cleanup(&scope,"sdk-job-test",&new_job.id).is_err());
        assert!(fixture.actions.job_get_runtime("runtime-job-test","sdk-job-test",&job.id).is_err());
        let new_scope = fixture.actions.job_cleanup_scope("runtime-job-test").unwrap();
        assert!(fixture.actions.job_get_cleanup(&new_scope,"sdk-job-test",&new_job.id).is_ok());
    }

    #[tokio::test]
    async fn cleanup_barrier_accepts_revoked_durable_no_start_without_replay() {
        let fixture = fixture();
        let job = prepare(&fixture,"call-drain-no-start","Inspect").unwrap();
        let scope = fixture.actions.job_cleanup_scope("runtime-job-test").unwrap();
        fixture.actions.job_bind_start("runtime-job-test","sdk-job-test",&job.id,"upstream-drain").unwrap();
        fixture.actions.deactivate("runtime-job-test").unwrap();
        fixture.actions.job_wait_cleanup_settled(&scope,std::time::Duration::ZERO).await.unwrap();
        tokio::task::yield_now().await;
        let value = fixture.actions.job_get_cleanup(&scope,"sdk-job-test",&job.id).unwrap();
        assert!(!value.spawn_attempted);
        assert!(value.joined_at.is_none());
        assert!(value.result.is_none());
        let db = fixture.agent.db.lock().unwrap();
        assert!(db.request_run(&job.action.request_id).unwrap().is_none());
    }

    #[tokio::test]
    async fn cleanup_timeout_keeps_uncertain_work_stopping_until_real_join_evidence() {
        let fixture = fixture();
        let job = prepare(&fixture,"call-drain-timeout","Inspect").unwrap();
        let scope = fixture.actions.job_cleanup_scope("runtime-job-test").unwrap();
        let context = reviewed_context(&fixture,&job).await;
        process_starting(&context,"git",&["status".into()]).unwrap();
        process_started(&context,4321).unwrap();
        fixture.actions.deactivate("runtime-job-test").unwrap();
        assert!(fixture.actions.job_wait_cleanup_settled(&scope,std::time::Duration::from_millis(1)).await.is_err());
        let pending = fixture.actions.job_get_cleanup(&scope,"sdk-job-test",&job.id).unwrap();
        assert_eq!(pending.status,"stopping");
        assert!(pending.spawn_attempted);
        assert!(pending.joined_at.is_none());
        assert!(pending.result.is_none());
        let result = json!({"binary":"git","exit_code":-1,"stdout":"","stderr":"","isError":true,"stopped":true,"stop_reason":"authority_revoked"});
        process_joined(&context,&result,false).unwrap();
        fixture.actions.job_wait_cleanup_settled(&scope,std::time::Duration::ZERO).await.unwrap();
        let settled = fixture.actions.job_get_cleanup(&scope,"sdk-job-test",&job.id).unwrap();
        assert_eq!(settled.status,"interrupted");
        assert!(settled.joined_at.is_some());
        assert!(settled.spawn_attempted);
    }

    #[tokio::test]
    async fn cleanup_wait_is_woken_by_late_exact_join() {
        let fixture = fixture();
        let job = prepare(&fixture,"call-drain-notify","Inspect").unwrap();
        let scope = fixture.actions.job_cleanup_scope("runtime-job-test").unwrap();
        let context = reviewed_context(&fixture,&job).await;
        process_starting(&context,"git",&["status".into()]).unwrap();
        fixture.actions.deactivate("runtime-job-test").unwrap();
        let manager = fixture.actions.clone();
        let waiter_scope = scope.clone();
        let waiter = tokio::spawn(async move {manager.job_wait_cleanup_settled(&waiter_scope,std::time::Duration::from_secs(1)).await});
        tokio::task::yield_now().await;
        assert!(!waiter.is_finished());
        process_joined(&context,&json!({"binary":"git","exit_code":-1,"stdout":"","stderr":"","isError":true,"stop_reason":"spawn_error"}),false).unwrap();
        waiter.await.unwrap().unwrap();
    }


    #[test]
    fn lost_prepare_call_cancellation_does_not_leave_an_unarchivable_projection() {
        let fixture = fixture();
        let job = prepare(&fixture,"call-lost-prepare","Inspect").unwrap();
        fixture.actions.cancel_call("runtime-job-test","sdk-job-test","call-lost-prepare").unwrap();
        {
            let db = fixture.agent.db.lock().unwrap();
            assert_eq!(load(&db,&job.id).unwrap().unwrap().job.status,"prepared");
        }
        fixture.actions.job_archive_session(&fixture.session.id,Some("project-job-test"),fixture.session.revision).unwrap();
        let db = fixture.agent.db.lock().unwrap();
        let saved = load(&db,&job.id).unwrap().unwrap();
        assert_eq!(saved.job.status,"cancelled");
        assert!(!saved.spawn_attempted);
    }

    #[test]
    fn archive_cannot_hide_recovered_process_with_unconfirmed_join() {
        let fixture = fixture();
        let job = prepare(&fixture,"call-crash-archive","Inspect").unwrap();
        {
            let db = fixture.agent.db.lock().unwrap();
            let mut saved = load(&db,&job.id).unwrap().unwrap();
            saved.dispatched = true;
            saved.spawn_attempted = true;
            saved.job.spawn_attempted = true;
            saved.job.start_intent_at = Some(now_ms());
            saved.job.upstream_job_id = Some("interrupted-upstream".into());
            saved.job.status = "interrupted".into();
            saved.revoked = true;
            save(&db,&saved).unwrap();
        }
        fixture.actions.stop_action(&job.id,"interrupted","Fixture lost process proof").unwrap();
        assert!(fixture.actions.job_archive_session(&fixture.session.id,Some("project-job-test"),fixture.session.revision).is_err());
    }

}
