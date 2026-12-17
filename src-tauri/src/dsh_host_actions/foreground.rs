//! Native-only foreground settlement. A completed action row is not a join:
//! every retained task/process must explicitly finish its own registered work.
//! Lock order is HostState -> DB -> generation; generation callbacks must never
//! acquire HostState/DB or await. No caller-deserializable authority lives here.

use super::{office_claim, valid_id, verify_office_claim, verify_run, StoredAction};
use crate::agent::runs::RunContext;
use crate::memory::db::Database;
use rusqlite::{params, OptionalExtension};
use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock, Weak};
use std::time::Duration;
use tokio::sync::{watch, Notify};

#[derive(Clone, Copy, PartialEq)]
enum Phase {
    Prepared,
    Active,
    Sealed,
}

struct Request {
    claim: StoredAction,
    run_id: Option<String>,
    cancelled: watch::Sender<bool>,
}

struct Pending {
    request_id: String,
    label: &'static str,
    unconfirmed: Option<String>,
}

struct State {
    phase: Phase,
    next_id: u64,
    requests: HashMap<String, Request>,
    pending: HashMap<u64, Pending>,
    revoked_sessions: std::collections::HashSet<String>,
}

struct Generation {
    db: Weak<Mutex<Database>>,
    runtime_id: String,
    generation: String,
    state: Mutex<State>,
    changed: Notify,
}

#[derive(Default)]
pub(super) struct Registry {
    generations: Mutex<HashMap<(String, String), Arc<Generation>>>,
}

/// Cleanup-only native handle captured before the server starts. It cannot
/// activate, register, approve, transfer ownership, or start a process.
#[derive(Clone)]
pub(crate) struct ForegroundCleanup {
    owner: Arc<Generation>,
}

#[derive(Clone)]
struct RegisteredRequest {
    db: Weak<Mutex<Database>>,
    request_id: String,
    owner: Weak<Generation>,
}

static REQUESTS: OnceLock<Mutex<Vec<RegisteredRequest>>> = OnceLock::new();

impl Registry {
    pub(super) fn scope(
        &self,
        db: &Arc<Mutex<Database>>,
        runtime_id: &str,
        generation: &str,
    ) -> Result<ForegroundCleanup, String> {
        valid_id(runtime_id, "runtime")?;
        valid_id(generation, "runtime generation")?;
        let mut generations = self.generations.lock().map_err(|error| error.to_string())?;
        let owner = generations
            .entry((runtime_id.into(), generation.into()))
            .or_insert_with(|| {
                Arc::new(Generation {
                    db: Arc::downgrade(db),
                    runtime_id: runtime_id.into(),
                    generation: generation.into(),
                    state: Mutex::new(State {
                        phase: Phase::Prepared,
                        next_id: 0,
                        requests: HashMap::new(),
                        pending: HashMap::new(),
                        revoked_sessions: std::collections::HashSet::new(),
                    }),
                    changed: Notify::new(),
                })
            });
        if !Weak::ptr_eq(&owner.db, &Arc::downgrade(db)) {
            return Err("Foreground cleanup belongs to a different database".into());
        }
        Ok(ForegroundCleanup {
            owner: owner.clone(),
        })
    }

    pub(super) fn activate(
        &self,
        db: &Arc<Mutex<Database>>,
        runtime_id: &str,
        generation: &str,
    ) -> Result<(), String> {
        let scope = self.scope(db, runtime_id, generation)?;
        let mut state = scope
            .owner
            .state
            .lock()
            .map_err(|error| error.to_string())?;
        if state.phase != Phase::Prepared {
            return Err(
                "A foreground generation cannot be activated twice or reopened after Stop".into(),
            );
        }
        state.phase = Phase::Active;
        Ok(())
    }

    /// Called inside HostState's revocation critical section, before any
    /// fallible persistence/cancellation. Seal also covers failed startup.
    pub(super) fn seal(&self, runtime_id: &str, generation: Option<&str>) -> Result<(), String> {
        let generations = self.generations.lock().map_err(|error| error.to_string())?;
        for owner in generations.values().filter(|owner| {
            owner.runtime_id == runtime_id
                && generation.is_none_or(|value| value == owner.generation)
        }) {
            owner.seal()?;
        }
        Ok(())
    }

    // Isolated registry fixtures do not already hold the host's DB guard.
    // Production callers must retain their authorization guard through admit.
    #[cfg(test)]
    pub(super) fn admit(
        &self,
        db: &Arc<Mutex<Database>>,
        claim: &StoredAction,
        label: &'static str,
    ) -> Result<ForegroundWork, String> {
        let database = db.lock().map_err(|error| error.to_string())?;
        self.admit_locked(db, &database, claim, label)
    }

    /// Caller holds HostState and this exact DB guard. Retain both through the
    /// goal check and generation admission; never reacquire DB from this seam.
    pub(super) fn admit_locked(
        &self,
        db: &Arc<Mutex<Database>>,
        database: &Database,
        claim: &StoredAction,
        label: &'static str,
    ) -> Result<ForegroundWork, String> {
        let owner = self
            .generations
            .lock()
            .map_err(|error| error.to_string())?
            .get(&(
                claim.action.runtime_id.clone(),
                claim.runtime_generation.clone(),
            ))
            .cloned()
            .ok_or("Foreground work has no captured native generation")?;
        if !Weak::ptr_eq(&owner.db, &Arc::downgrade(db)) {
            return Err("Foreground work belongs to a different database".into());
        }
        // Global lookup never holds this lock while taking a generation lock.
        // Publishing before work registration is safe: generation admission is
        // still serialized with seal, and no caller future has been spawned.
        {
            let mut requests = REQUESTS
                .get_or_init(|| Mutex::new(Vec::new()))
                .lock()
                .map_err(|error| error.to_string())?;
            requests.retain(|entry| entry.db.strong_count() > 0 && entry.owner.strong_count() > 0);
            if let Some(existing) = requests.iter().find(|entry| {
                entry.request_id == claim.action.request_id && Weak::ptr_eq(&entry.db, &owner.db)
            }) {
                if !Weak::ptr_eq(&existing.owner, &Arc::downgrade(&owner)) {
                    return Err(
                        "The native request already belongs to another foreground generation"
                            .into(),
                    );
                }
            } else {
                requests.push(RegisteredRequest {
                    db: owner.db.clone(),
                    request_id: claim.action.request_id.clone(),
                    owner: Arc::downgrade(&owner),
                });
            }
        }
        super::goals::guard_captured(database, claim)?;
        owner.admit(claim, label, None)
    }

    pub(super) fn verify_scope(
        &self,
        db: &Arc<Mutex<Database>>,
        scope: &ForegroundCleanup,
    ) -> Result<(), String> {
        if !Weak::ptr_eq(&scope.owner.db, &Arc::downgrade(db)) {
            return Err("Foreground cleanup belongs to a different native database".into());
        }
        let generations = self.generations.lock().map_err(|error| error.to_string())?;
        if !generations
            .get(&(
                scope.owner.runtime_id.clone(),
                scope.owner.generation.clone(),
            ))
            .is_some_and(|owner| Arc::ptr_eq(owner, &scope.owner))
        {
            return Err("Unknown foreground runtime generation cleanup scope".into());
        }
        Ok(())
    }
}

impl Registry {
    /// Caller holds HostState and DB. Keep the generation usable for Resume.
    pub(super) fn revoke_session(&self, runtime_id: &str, generation: &str, session_id: &str) -> Result<(), String> {
        let generations = self.generations.lock().map_err(|error| error.to_string())?;
        let Some(owner) = generations.get(&(runtime_id.into(), generation.into())) else { return Ok(()); };
        let mut state = owner.state.lock().map_err(|error| error.to_string())?;
        state.revoked_sessions.insert(session_id.into());
        for request in state.requests.values().filter(|request| request.claim.action.session_id == session_id) { request.cancelled.send_replace(true); }
        owner.changed.notify_waiters(); Ok(())
    }
    pub(super) fn allow_session(&self, runtime_id: &str, generation: &str, session_id: &str) -> Result<(), String> {
        let generations = self.generations.lock().map_err(|error| error.to_string())?;
        if let Some(owner) = generations.get(&(runtime_id.into(), generation.into())) {
            owner.state.lock().map_err(|error| error.to_string())?.revoked_sessions.remove(session_id);
        }
        Ok(())
    }
    /// A terminal action row does not prove its invocation/process joined.
    pub(super) fn session_settled(&self, runtime_id: &str, generation: &str, session_id: &str) -> Result<(), String> {
        let generations = self.generations.lock().map_err(|error| error.to_string())?;
        let Some(owner) = generations.get(&(runtime_id.into(), generation.into())) else { return Ok(()); };
        let state = owner.state.lock().map_err(|error| error.to_string())?;
        for pending in state.pending.values() {
            let request = state.requests.get(&pending.request_id).ok_or("Foreground work lost its exact request owner")?;
            if request.claim.action.session_id == session_id { return Err("Goal-owned foreground invocation/process join is still pending".into()); }
        }
        Ok(())
    }
}

impl Drop for Registry {
    fn drop(&mut self) {
        if let Ok(generations) = self.generations.lock() {
            for owner in generations.values() {
                let _ = owner.seal();
            }
        }
    }
}

impl Generation {
    fn seal(&self) -> Result<(), String> {
        let mut state = self.state.lock().map_err(|error| error.to_string())?;
        state.phase = Phase::Sealed;
        for request in state.requests.values() {
            request.cancelled.send_replace(true);
        }
        self.changed.notify_waiters();
        Ok(())
    }

    fn admit(
        self: &Arc<Self>,
        claim: &StoredAction,
        label: &'static str,
        run_id: Option<&str>,
    ) -> Result<ForegroundWork, String> {
        let mut state = self.state.lock().map_err(|error| error.to_string())?;
        if state.phase != Phase::Active || claim.action.terminal() || state.revoked_sessions.contains(&claim.action.session_id) {
            return Err("Foreground admission was revoked or its native action is terminal".into());
        }
        if claim.action.runtime_id != self.runtime_id || claim.runtime_generation != self.generation
        {
            return Err("Foreground native runtime generation changed".into());
        }
        let request = state
            .requests
            .entry(claim.action.request_id.clone())
            .or_insert_with(|| Request {
                claim: claim.clone(),
                run_id: None,
                cancelled: watch::channel(false).0,
            });
        verify_office_claim(&request.claim, claim)?;
        if *request.cancelled.borrow() {
            return Err("Foreground request admission was revoked".into());
        }
        if let Some(run_id) = run_id {
            if request
                .run_id
                .as_deref()
                .is_some_and(|saved| saved != run_id)
            {
                return Err("Foreground process RunContext identity changed".into());
            }
            request.run_id = Some(run_id.into());
        }
        let cancellation = request.cancelled.subscribe();
        state.next_id = state
            .next_id
            .checked_add(1)
            .ok_or("Foreground work identity exhausted")?;
        let id = state.next_id;
        state.pending.insert(
            id,
            Pending {
                request_id: claim.action.request_id.clone(),
                label,
                unconfirmed: None,
            },
        );
        Ok(ForegroundWork {
            owner: self.clone(),
            id: Some(id),
            cancellation,
        })
    }
}

impl ForegroundCleanup {
    pub(crate) async fn wait_settled(&self, limit: Duration) -> Result<(), String> {
        let wait = async {
            loop {
                let changed = self.owner.changed.notified();
                tokio::pin!(changed);
                changed.as_mut().enable();
                {
                    let state = self.owner.state.lock().map_err(|error| error.to_string())?;
                    if state.phase != Phase::Sealed {
                        return Err("Seal this exact foreground runtime generation before observing cleanup".into());
                    }
                    let unconfirmed: Vec<_> = state
                        .pending
                        .values()
                        .filter_map(|work| {
                            work.unconfirmed.as_ref().map(|reason| {
                                format!("{} ({}): {reason}", work.label, work.request_id)
                            })
                        })
                        .collect();
                    if !unconfirmed.is_empty() {
                        return Err(format!(
                            "Foreground join is unconfirmed; cleanup ownership retained: {}",
                            unconfirmed.join("; ")
                        ));
                    }
                    if state.pending.is_empty() {
                        return Ok(());
                    }
                }
                changed.await;
            }
        };
        tokio::time::timeout(limit, wait).await.map_err(|_| "Foreground tasks/processes are still stopping. Cleanup ownership is retained; timeout is not join proof".to_string())?
    }
}

/// A linear settlement obligation. Move into the retained supervisor before
/// spawning. Drop/panic/abort retain an unconfirmed obligation permanently.
pub(crate) struct ForegroundWork {
    owner: Arc<Generation>,
    id: Option<u64>,
    cancellation: watch::Receiver<bool>,
}

pub(super) enum ExecutionSettlement<T> {
    Joined(T),
    Unconfirmed(String),
}

/// Cancellation is a request, not a join. The outer owner remains retained
/// after its grace period and continues polling this exact execution.
pub(super) async fn wait_execution<T>(
    future: impl std::future::Future<Output = T>,
    mut monitor: impl FnMut() -> Result<(), String>,
    stop_grace: Duration,
) -> ExecutionSettlement<T> {
    tokio::pin!(future);
    loop {
        tokio::select! {
            biased;
            result = &mut future => return ExecutionSettlement::Joined(result),
            _ = tokio::time::sleep(super::POLL_INTERVAL) => {
                if monitor().is_err() {
                    return match tokio::time::timeout(stop_grace, &mut future).await {
                        Ok(result) => ExecutionSettlement::Joined(result),
                        Err(_) => {
                            // The public cleanup waiter has its own bounded
                            // deadline. Do not turn that deadline into dropping
                            // the actual execution or its native resources.
                            ExecutionSettlement::Joined(future.await)
                        }
                    };
                }
            }
        }
    }
}

impl ForegroundWork {
    /// This closure must be synchronous and must not acquire DB/HostState.
    /// Stop's seal uses the same lock, so no process spawn can cross revocation.
    pub(crate) fn with_spawn_admission<T>(
        &self,
        spawn: impl FnOnce() -> Result<T, String>,
    ) -> Result<T, String> {
        let state = self.owner.state.lock().map_err(|error| error.to_string())?;
        let id = self.id.ok_or("Foreground work was already settled")?;
        let pending = state
            .pending
            .get(&id)
            .ok_or("Foreground work registration disappeared")?;
        if state.phase != Phase::Active
            || pending.unconfirmed.is_some()
            || *self.cancellation.borrow()
        {
            return Err("Foreground spawn admission was revoked".into());
        }
        spawn()
    }

    pub(crate) fn cancellation(&self) -> watch::Receiver<bool> {
        self.cancellation.clone()
    }
    pub(crate) fn is_cancelled(&self) -> bool {
        *self.cancellation.borrow()
    }

    /// Only after every owned task/tree/child/reader joined (or an explicitly
    /// registered persistent owner accepted transfer; never from a Drop path).
    pub(crate) fn finish(mut self) -> Result<(), String> {
        let id = self.id.ok_or("Foreground work was already settled")?;
        let mut state = self.owner.state.lock().map_err(|error| error.to_string())?;
        let pending = state
            .pending
            .get(&id)
            .ok_or("Foreground work registration disappeared")?;
        if pending.unconfirmed.is_some() {
            return Err("Unconfirmed foreground work cannot be silently settled".into());
        }
        state.pending.remove(&id);
        self.id = None;
        self.owner.changed.notify_waiters();
        Ok(())
    }

    pub(crate) fn mark_unconfirmed(mut self, reason: impl Into<String>) {
        self.record_unconfirmed(reason.into());
        self.id = None;
    }

    fn record_unconfirmed(&self, reason: String) {
        if let (Some(id), Ok(mut state)) = (self.id, self.owner.state.lock()) {
            if let Some(pending) = state.pending.get_mut(&id) {
                pending.unconfirmed.get_or_insert(reason);
            }
            self.owner.changed.notify_waiters();
        }
    }
}

impl Drop for ForegroundWork {
    fn drop(&mut self) {
        self.record_unconfirmed(
            "The retained supervisor dropped without an explicit confirmed join".into(),
        );
    }
}

fn registered(
    db: &Arc<Mutex<Database>>,
    request_id: &str,
) -> Result<Option<Arc<Generation>>, String> {
    let requests = REQUESTS
        .get_or_init(|| Mutex::new(Vec::new()))
        .lock()
        .map_err(|error| error.to_string())?;
    let target = Arc::downgrade(db);
    Ok(requests
        .iter()
        .find(|entry| entry.request_id == request_id && Weak::ptr_eq(&entry.db, &target))
        .and_then(|entry| entry.owner.upgrade()))
}

/// Fence the request before a terminal write or AgentCore cancellation. Caller
/// may hold DB; this path never acquires it or any HostState lock.
pub(super) fn revoke_request(db: &Arc<Mutex<Database>>, request_id: &str) -> Result<(), String> {
    if let Some(owner) = registered(db, request_id)? {
        let state = owner.state.lock().map_err(|error| error.to_string())?;
        if let Some(request) = state.requests.get(request_id) {
            request.cancelled.send_replace(true);
        }
        owner.changed.notify_waiters();
    }
    Ok(())
}

/// Native Harness requests are recognized even after revocation/restart. They
/// must never fall through to an untracked executor because lookup failed.
pub(crate) fn process_admission(context: &RunContext) -> Result<Option<ForegroundWork>, String> {
    context_admission(context, "process")
}

pub(crate) fn invocation_admission(context: &RunContext) -> Result<Option<ForegroundWork>, String> {
    context_admission(context, "invocation")
}

fn context_admission(
    context: &RunContext,
    label: &'static str,
) -> Result<Option<ForegroundWork>, String> {
    let Some(request_id) = context.run.request_id.as_deref() else {
        return Ok(None);
    };
    let db = context.db.lock().map_err(|error| error.to_string())?;
    let retained = registered(&context.db, request_id)?;
    let schema: bool = db.conn.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='dsh_host_actions')", [], |row| row.get(0)).map_err(|error| error.to_string())?;
    if !schema {
        return if retained.is_some() {
            Err("Registered native Harness process lost its durable action schema".into())
        } else {
            Ok(None)
        };
    }
    let exists: Option<String> = db
        .conn
        .query_row(
            "SELECT id FROM dsh_host_actions WHERE request_id=?1",
            params![request_id],
            |row| row.get(0),
        )
        .optional()
        .map_err(|error| error.to_string())?;
    if exists.is_none() {
        return if retained.is_some() {
            Err("Registered native Harness process lost its durable action claim".into())
        } else {
            Ok(None)
        };
    }
    context.check()?;
    let claim = office_claim(&db, request_id)?;
    super::goals::guard_captured(&db, &claim)?;
    verify_run(&claim, &context.run)?;
    let run = db
        .request_run(request_id)
        .map_err(|error| error.to_string())?
        .ok_or("Foreground process has no durable owning native run")?;
    verify_run(&claim, &run)?;
    if matches!(
        run.status.as_str(),
        "completed" | "failed" | "cancelled" | "interrupted"
    ) {
        return Err("Foreground process belongs to a terminal native run".into());
    }
    if run.id != context.run.id
        || context
            .project_root
            .as_ref()
            .map(|root| root.to_string_lossy().into_owned())
            != claim.expected_project_root
    {
        return Err(
            "Foreground process context does not match its exact native run and database".into(),
        );
    }
    let owner = retained
        .ok_or("Known native Harness request has no retained foreground admission owner")?;
    owner.admit(&claim, label, Some(&context.run.id)).map(Some)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn fixture() -> (
        Arc<Mutex<Database>>,
        Registry,
        ForegroundCleanup,
        StoredAction,
    ) {
        let db = Arc::new(Mutex::new(Database::open_in_memory().unwrap()));
        let registry = Registry::default();
        let scope = registry.scope(&db, "runtime", "generation").unwrap();
        registry.activate(&db, "runtime", "generation").unwrap();
        let claim: StoredAction = serde_json::from_value(json!({
            "action":{"id":"action","runtimeId":"runtime","sessionId":"session","sdkSessionId":"sdk","callId":"call","requestId":"request","threadId":"thread","projectId":null,"root":"root","providerProfileId":"profile","providerFingerprint":"fingerprint","tool":"fs.read","args":{},"status":"claimed","runId":null,"plan":null,"result":null,"error":null,"createdAt":0,"updatedAt":0},
            "runtimeGeneration":"generation","requestedArgs":{},"expectedProjectRoot":null
        })).unwrap();
        (db, registry, scope, claim)
    }

    #[tokio::test]
    async fn registration_precedes_work_and_both_task_and_process_must_join() {
        let (db, registry, scope, claim) = fixture();
        let task = registry.admit(&db, &claim, "drive").unwrap();
        let process = scope.owner.admit(&claim, "process", Some("run")).unwrap();
        registry.seal("runtime", Some("generation")).unwrap();
        assert!(scope.wait_settled(Duration::ZERO).await.is_err());
        task.finish().unwrap();
        assert!(scope.wait_settled(Duration::ZERO).await.is_err());
        process.finish().unwrap();
        scope.wait_settled(Duration::ZERO).await.unwrap();
    }

    #[tokio::test]
    async fn dropped_or_explicitly_unconfirmed_work_never_fabricates_join() {
        let (db, registry, scope, claim) = fixture();
        let dropped = registry.admit(&db, &claim, "drive").unwrap();
        let uncertain = scope.owner.admit(&claim, "process", Some("run")).unwrap();
        drop(dropped);
        uncertain.mark_unconfirmed("reader join failed");
        registry.seal("runtime", Some("generation")).unwrap();
        let error = scope
            .wait_settled(Duration::from_secs(1))
            .await
            .unwrap_err();
        assert!(error.contains("unconfirmed") && error.contains("reader join failed"));
        assert_eq!(scope.owner.state.lock().unwrap().pending.len(), 2);
    }

    #[tokio::test]
    async fn timeout_retains_work_and_later_exact_join_can_settle() {
        let (db, registry, scope, claim) = fixture();
        let work = registry.admit(&db, &claim, "drive").unwrap();
        registry.seal("runtime", Some("generation")).unwrap();
        assert!(scope
            .wait_settled(Duration::from_millis(1))
            .await
            .unwrap_err()
            .contains("timeout"));
        assert_eq!(scope.owner.state.lock().unwrap().pending.len(), 1);
        work.finish().unwrap();
        scope.wait_settled(Duration::ZERO).await.unwrap();
    }

    #[tokio::test]
    async fn cleanup_rejects_unsealed_foreign_database_and_unknown_generation() {
        let (db, registry, scope, _) = fixture();
        assert!(scope
            .wait_settled(Duration::ZERO)
            .await
            .unwrap_err()
            .contains("Seal"));
        let other = Arc::new(Mutex::new(Database::open_in_memory().unwrap()));
        assert!(registry.verify_scope(&other, &scope).is_err());
        assert!(Registry::default().verify_scope(&db, &scope).is_err());
        let wrong = registry.scope(&db, "runtime", "other-generation").unwrap();
        registry.seal("runtime", Some("generation")).unwrap();
        assert!(wrong.wait_settled(Duration::ZERO).await.is_err());
        scope.wait_settled(Duration::ZERO).await.unwrap();
        assert!(registry.activate(&db, "runtime", "generation").is_err());
    }

    #[test]
    fn seal_fences_previously_registered_spawn_and_retains_cancellation() {
        let (db, registry, scope, claim) = fixture();
        let work = registry.admit(&db, &claim, "process").unwrap();
        let cancellation = work.cancellation();
        work.with_spawn_admission(|| Ok(())).unwrap();
        registry.seal("runtime", Some("generation")).unwrap();
        assert!(*cancellation.borrow() && work.is_cancelled());
        let mut spawned = false;
        assert!(work
            .with_spawn_admission(|| {
                spawned = true;
                Ok(())
            })
            .is_err());
        assert!(!spawned);
        assert!(scope.owner.admit(&claim, "process", Some("run")).is_err());
        work.finish().unwrap();
    }

    #[test]
    fn concurrent_seal_waits_for_in_progress_spawn_admission_then_fences_late_work() {
        let (db, registry, scope, claim) = fixture();
        let work = registry.admit(&db, &claim, "process").unwrap();
        let cancellation = work.cancellation();
        let (entered, entering) = std::sync::mpsc::channel();
        let (release, released) = std::sync::mpsc::channel();
        let spawn = std::thread::spawn(move || {
            work.with_spawn_admission(|| {
                entered.send(()).unwrap();
                released.recv().unwrap();
                Ok(())
            })
            .unwrap();
            work
        });
        entering.recv_timeout(Duration::from_secs(1)).unwrap();
        let owner = scope.owner.clone();
        let (attempting, attempt) = std::sync::mpsc::channel();
        let (sealed, sealing) = std::sync::mpsc::channel();
        let stop = std::thread::spawn(move || {
            attempting.send(()).unwrap();
            owner.seal().unwrap();
            sealed.send(()).unwrap();
        });
        attempt.recv_timeout(Duration::from_secs(1)).unwrap();
        assert!(sealing.recv_timeout(Duration::from_millis(20)).is_err());
        assert!(!*cancellation.borrow());
        release.send(()).unwrap();
        let work = spawn.join().unwrap();
        sealing.recv_timeout(Duration::from_secs(1)).unwrap();
        stop.join().unwrap();
        assert!(*cancellation.borrow());
        assert!(work.with_spawn_admission(|| Ok(())).is_err());
        assert!(registry.admit(&db, &claim, "late-process").is_err());
        work.finish().unwrap();
    }

    #[test]
    fn per_request_stop_fences_spawn_before_generation_stop() {
        let (db, registry, _, claim) = fixture();
        let work = registry.admit(&db, &claim, "process").unwrap();
        revoke_request(&db, &claim.action.request_id).unwrap();
        assert!(work.is_cancelled());
        assert!(work.with_spawn_admission(|| Ok(())).is_err());
        assert!(registry.admit(&db, &claim, "confirmation").is_err());
        work.finish().unwrap();
    }

    #[tokio::test]
    async fn caller_drop_does_not_drop_retained_worker() {
        let (db, registry, scope, claim) = fixture();
        let work = registry.admit(&db, &claim, "confirmation").unwrap();
        let (release, wait) = tokio::sync::oneshot::channel();
        let (send, receive) = tokio::sync::oneshot::channel::<()>();
        tokio::spawn(async move {
            let _ = wait.await;
            work.finish().unwrap();
            let _ = send.send(());
        });
        drop(receive);
        registry.seal("runtime", Some("generation")).unwrap();
        assert!(scope.wait_settled(Duration::ZERO).await.is_err());
        release.send(()).unwrap();
        scope.wait_settled(Duration::from_secs(1)).await.unwrap();
    }

    #[tokio::test]
    async fn cancelled_inner_execution_is_polled_to_join_without_replay() {
        use std::sync::atomic::{AtomicUsize, Ordering};

        let (db, registry, scope, claim) = fixture();
        let work = registry.admit(&db, &claim, "drive").unwrap();
        let executions = Arc::new(AtomicUsize::new(0));
        let calls = executions.clone();
        let (cancel, cancelled) = tokio::sync::oneshot::channel();
        let (observed, observing) = tokio::sync::oneshot::channel();
        let (release, wait) = tokio::sync::oneshot::channel();
        let worker = tokio::spawn(async move {
            let mut cancel = Some(cancel);
            let settlement = wait_execution(
                async move {
                    calls.fetch_add(1, Ordering::SeqCst);
                    cancelled.await.unwrap();
                    observed.send(()).unwrap();
                    wait.await.unwrap();
                    7
                },
                || {
                    cancel.take().unwrap().send(()).unwrap();
                    Err("Fixture owner stopped".into())
                },
                Duration::from_secs(1),
            )
            .await;
            match settlement {
                ExecutionSettlement::Joined(7) => work.finish().unwrap(),
                _ => panic!("The original cancelled execution did not join"),
            }
        });
        observing.await.unwrap();
        registry.seal("runtime", Some("generation")).unwrap();
        assert!(scope.wait_settled(Duration::ZERO).await.is_err());
        assert_eq!(executions.load(Ordering::SeqCst), 1);
        release.send(()).unwrap();
        worker.await.unwrap();
        scope.wait_settled(Duration::ZERO).await.unwrap();
        assert_eq!(executions.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn cancelled_inner_execution_outlives_grace_until_exact_join() {
        use std::sync::atomic::{AtomicUsize, Ordering};

        struct Dropped(Arc<AtomicUsize>);
        impl Drop for Dropped {
            fn drop(&mut self) {
                self.0.fetch_add(1, Ordering::SeqCst);
            }
        }

        let (db, registry, scope, claim) = fixture();
        let work = registry.admit(&db, &claim, "drive").unwrap();
        let drops = Arc::new(AtomicUsize::new(0));
        let guard = Dropped(drops.clone());
        let (signal, signalled) = tokio::sync::oneshot::channel();
        let (release, wait) = tokio::sync::oneshot::channel();
        let worker = tokio::spawn(async move {
            let mut signal = Some(signal);
            let settlement = wait_execution(
                async move {
                    let _guard = guard;
                    wait.await.unwrap();
                },
                || {
                    signal.take().unwrap().send(()).unwrap();
                    Err("Fixture cancellation has not joined".into())
                },
                Duration::from_millis(1),
            )
            .await;
            match settlement {
                ExecutionSettlement::Joined(()) => work.finish().unwrap(),
                ExecutionSettlement::Unconfirmed(_) => {
                    panic!("A grace timeout dropped the retained execution")
                }
            }
        });
        signalled.await.unwrap();
        registry.seal("runtime", Some("generation")).unwrap();
        assert!(scope.wait_settled(Duration::from_millis(20)).await.is_err());
        assert!(!worker.is_finished());
        assert_eq!(drops.load(Ordering::SeqCst), 0);
        release.send(()).unwrap();
        worker.await.unwrap();
        scope.wait_settled(Duration::ZERO).await.unwrap();
        assert_eq!(drops.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn context_identity_and_changed_claim_cannot_reuse_request() {
        let (db, registry, scope, mut claim) = fixture();
        let task = registry.admit(&db, &claim, "drive").unwrap();
        let process = scope.owner.admit(&claim, "process", Some("run")).unwrap();
        assert!(scope
            .owner
            .admit(&claim, "process", Some("other-run"))
            .is_err());
        claim.action.args = json!({"changed":true});
        assert!(registry.admit(&db, &claim, "confirmation").is_err());
        process.finish().unwrap();
        task.finish().unwrap();
    }
}
