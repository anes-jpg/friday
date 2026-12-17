//! Optional Office resource setup, independent of the mounted workspace panel.
//! Resource availability never establishes permission or readiness to run a tool.

use crate::dsh_office::{self, OfficeArtifact, PreparedOfficeRequest, OFFICE_VERSION};
use crate::dsh_office_resources::{self, OfficeResourceControl, OfficeResourceProgress};
use serde::Serialize;
use std::future::Future;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Manager, State};
use tokio::sync::{watch, OwnedMutexGuard};

const NODE_VERSION: &str = "22.23.5";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum OfficeSetupPhase {
    NotInstalled,
    Installed,
    Working,
    Error,
    Unavailable,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct OfficeSetupStatus {
    pub phase: OfficeSetupPhase,
    pub operation_id: Option<String>,
    pub installed: bool,
    pub version: String,
    pub node_version: String,
    pub progress: Option<OfficeResourceProgress>,
    pub message: String,
}

impl OfficeSetupStatus {
    fn inspected(cache: &Path) -> Self {
        let supported = cfg!(all(windows, target_arch = "x86_64"));
        let inspection = dsh_office::inspect(cache);
        Self {
            phase: if !supported {
                OfficeSetupPhase::Unavailable
            } else if inspection.installation_detected {
                OfficeSetupPhase::Installed
            } else {
                OfficeSetupPhase::NotInstalled
            },
            operation_id: None,
            installed: supported && inspection.installation_detected,
            version: OFFICE_VERSION.into(),
            node_version: NODE_VERSION.into(),
            progress: None,
            message: if supported {
                inspection.message
            } else {
                "Optional Office resources require 64-bit Windows.".into()
            },
        }
    }
}

struct ActiveSetup {
    id: String,
    kind: OfficeWorkKind,
    control: Arc<OfficeResourceControl>,
    cancel_run: Option<Arc<dyn Fn() + Send + Sync>>,
    cancellation_requested: bool,
    settled: watch::Receiver<bool>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum OfficeWorkKind {
    Setup,
    Execution,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum OfficeExitDecision {
    Ready,
    StartWait,
    Waiting,
}

#[derive(Default)]
struct SetupState {
    status: Option<OfficeSetupStatus>,
    active: Option<ActiveSetup>,
    shutting_down: bool,
    exit_waiting: bool,
}

#[derive(Default)]
struct SetupInner {
    // All setup, archive verification and actual Office execution share this
    // owner. Never release it while detached blocking verification can run.
    gate: Arc<tokio::sync::Mutex<()>>,
    state: Mutex<SetupState>,
}

#[derive(Clone, Default)]
pub(crate) struct OfficeSetupManager {
    inner: Arc<SetupInner>,
}

struct SetupClaim {
    id: String,
    control: Arc<OfficeResourceControl>,
    settled: watch::Sender<bool>,
    gate: OwnedMutexGuard<()>,
    status: OfficeSetupStatus,
}

fn cache_for_app(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_cache_dir()
        .map_err(|_| "FRIDAY's optional Office cache is unavailable.")?
        .join("deepseek-harness-office"))
}

impl OfficeSetupManager {
    pub(crate) fn status(&self, app: &AppHandle) -> Result<OfficeSetupStatus, String> {
        let cache = cache_for_app(app)?;
        self.status_from(|| OfficeSetupStatus::inspected(&cache))
    }

    fn status_from(
        &self,
        inspect: impl FnOnce() -> OfficeSetupStatus,
    ) -> Result<OfficeSetupStatus, String> {
        if let Some(status) = self
            .inner
            .state
            .lock()
            .map_err(|_| "Office setup status is unavailable.")?
            .status
            .clone()
        {
            return Ok(status);
        }
        // Initial inspection is bounded; repeated UI polling never rehashes
        // resource archives. A concurrent setup claim wins over this snapshot.
        let inspected = inspect();
        let mut state = self
            .inner
            .state
            .lock()
            .map_err(|_| "Office setup status is unavailable.")?;
        Ok(state.status.get_or_insert(inspected).clone())
    }

    fn claim(&self, status: OfficeSetupStatus) -> Result<SetupClaim, String> {
        self.claim_work(status, OfficeWorkKind::Setup, None)
    }

    fn claim_work(
        &self,
        status: OfficeSetupStatus,
        kind: OfficeWorkKind,
        cancel_run: Option<Arc<dyn Fn() + Send + Sync>>,
    ) -> Result<SetupClaim, String> {
        let gate = self.inner.gate.clone().try_lock_owned().map_err(|_| {
            "Office resources are in use. Wait for the current operation to finish."
        })?;
        let mut state = self
            .inner
            .state
            .lock()
            .map_err(|_| "Office setup status is unavailable.")?;
        if state.shutting_down {
            return Err("FRIDAY is shutting down; Office setup was not started.".into());
        }
        if state.active.is_some() {
            return Err("Office setup is still settling. Wait for its final status.".into());
        }
        let id = uuid::Uuid::now_v7().to_string();
        let control = Arc::new(OfficeResourceControl::default());
        let (settled, receiver) = watch::channel(false);
        let current = if kind == OfficeWorkKind::Setup {
            OfficeSetupStatus {
                phase: OfficeSetupPhase::Working,
                operation_id: Some(id.clone()),
                progress: None,
                message:
                    "Preparing explicit Office resource setup. No document operation has started."
                        .into(),
                ..status
            }
        } else {
            status
        };
        state.status = Some(current.clone());
        state.active = Some(ActiveSetup {
            id: id.clone(),
            kind,
            control: control.clone(),
            cancel_run,
            cancellation_requested: false,
            settled: receiver,
        });
        Ok(SetupClaim {
            id,
            control,
            settled,
            gate,
            status: current,
        })
    }

    fn progress(&self, id: &str, progress: OfficeResourceProgress) {
        let Ok(mut state) = self.inner.state.lock() else {
            return;
        };
        let Some(active) = state
            .active
            .as_ref()
            .filter(|active| active.id == id && active.kind == OfficeWorkKind::Setup)
        else {
            return;
        };
        let cancelled = active.cancellation_requested;
        if let Some(status) = state.status.as_mut() {
            if !cancelled {
                status.message = progress.message.clone();
            }
            status.progress = Some(progress);
        }
    }

    fn finish(&self, id: &str, result: Result<(), String>, installed: bool) {
        let Ok(mut state) = self.inner.state.lock() else {
            return;
        };
        if state.active.as_ref().map(|active| active.id.as_str()) != Some(id) {
            return;
        }
        if state
            .active
            .as_ref()
            .is_some_and(|active| active.kind == OfficeWorkKind::Execution)
        {
            state.active = None;
            return;
        }
        if let Some(status) = state.status.as_mut() {
            status.installed = installed;
            status.operation_id = None;
            match result {
                Ok(()) => {
                    status.phase = OfficeSetupPhase::Installed;
                    status.installed = true;
                    status.message = "Pinned Office resources are installed. They are verified again before each document operation; setup alone does not prove conversion readiness.".into();
                }
                Err(error) => {
                    status.phase = OfficeSetupPhase::Error;
                    status.message = error;
                }
            }
        }
        state.active = None;
    }

    // Tests inject only work, not ownership: they exercise this exact lifecycle
    // without making network requests or executing downloaded code.
    fn launch<F, Fut>(
        &self,
        cache: PathBuf,
        status: OfficeSetupStatus,
        work: F,
    ) -> Result<OfficeSetupStatus, String>
    where
        F: FnOnce(
                Arc<OfficeResourceControl>,
                crate::dsh_office_resources::OfficeResourceProgressCallback,
            ) -> Fut
            + Send
            + 'static,
        Fut: Future<Output = Result<(), String>> + Send + 'static,
    {
        let claim = self.claim(status)?;
        let response = claim.status.clone();
        let progress_manager = self.clone();
        let progress_id = claim.id.clone();
        let callback = Arc::new(move |progress| progress_manager.progress(&progress_id, progress));
        let worker = tokio::spawn(async move {
            let _gate = claim.gate;
            work(claim.control, callback).await
        });
        let manager = self.clone();
        tokio::spawn(async move {
            let result = worker
                .await
                .map_err(|_| "Office setup stopped unexpectedly. Inspect its current resources before retrying.".to_string())
                .and_then(|result| result);
            // The worker and its blocking verifier have actually joined before
            // releasing the active identity or acknowledging cancellation.
            let installed = dsh_office::inspect(&cache).installation_detected;
            manager.finish(&claim.id, result, installed);
            claim.settled.send_replace(true);
        });
        Ok(response)
    }

    fn launch_execution<T, F, Fut>(
        &self,
        status: OfficeSetupStatus,
        cancel_run: Arc<dyn Fn() + Send + Sync>,
        work: F,
    ) -> Result<tokio::task::JoinHandle<Result<T, String>>, String>
    where
        T: Send + 'static,
        F: FnOnce(Arc<OfficeResourceControl>, OwnedMutexGuard<()>) -> Fut + Send + 'static,
        Fut: Future<Output = Result<T, String>> + Send + 'static,
    {
        let claim = self.claim_work(status, OfficeWorkKind::Execution, Some(cancel_run))?;
        let worker = tokio::spawn(async move { work(claim.control, claim.gate).await });
        let manager = self.clone();
        Ok(tokio::spawn(async move {
            let result = worker
                .await
                .map_err(|_| "Office execution stopped without a verified outcome.".to_string())
                .and_then(|result| result);
            manager.finish(&claim.id, Ok(()), false);
            claim.settled.send_replace(true);
            result
        }))
    }

    pub(crate) fn install(
        &self,
        app: &AppHandle,
        repair: bool,
    ) -> Result<OfficeSetupStatus, String> {
        let cache = cache_for_app(app)?;
        let status = self.status(app)?;
        if status.phase == OfficeSetupPhase::Unavailable {
            return Err(status.message);
        }
        let work_cache = cache.clone();
        self.launch(cache, status, move |control, progress| async move {
            std::fs::create_dir_all(&work_cache)
                .map_err(|_| "Cannot create FRIDAY's optional Office resource cache.")?;
            dsh_office_resources::acquire(&work_cache, repair, control, progress)
                .await
                .map(|_| ())
        })
    }

    pub(crate) fn cancel(&self, id: &str) -> Result<OfficeSetupStatus, String> {
        let mut state = self
            .inner
            .state
            .lock()
            .map_err(|_| "Office setup status is unavailable.")?;
        let active = state
            .active
            .as_mut()
            .filter(|active| active.id == id && active.kind == OfficeWorkKind::Setup)
            .ok_or("That Office setup operation is no longer active. Refresh its status.")?;
        active.cancellation_requested = true;
        active.control.cancel();
        let status = state
            .status
            .as_mut()
            .ok_or("Office setup status is missing.")?;
        status.message = "Cancelling the captured Office setup. Waiting for its worker to settle; previous resources remain recoverable.".into();
        Ok(status.clone())
    }

    pub(crate) async fn cancel_all(&self) -> Result<bool, String> {
        let completion = {
            let mut state = self
                .inner
                .state
                .lock()
                .map_err(|_| "Office setup status is unavailable.")?;
            let completion = state.active.as_mut().map(|active| {
                active.cancellation_requested = true;
                active.control.cancel();
                if let Some(cancel_run) = &active.cancel_run {
                    cancel_run();
                }
                active.settled.clone()
            });
            if state
                .active
                .as_ref()
                .is_some_and(|active| active.kind == OfficeWorkKind::Setup)
            {
                if let Some(status) = state.status.as_mut() {
                    status.message =
                        "Cancelling Office setup. Waiting for its worker to settle.".into();
                }
            }
            completion
        };
        let Some(mut completion) = completion else {
            return Ok(false);
        };
        while !*completion.borrow_and_update() {
            completion
                .changed()
                .await
                .map_err(|_| "Office setup did not report a settled outcome.")?;
        }
        Ok(true)
    }

    pub(crate) fn request_exit(&self) -> Result<OfficeExitDecision, String> {
        let mut state = self
            .inner
            .state
            .lock()
            .map_err(|_| "Office shutdown status is unavailable.")?;
        state.shutting_down = true;
        if state.active.is_none() {
            return Ok(OfficeExitDecision::Ready);
        }
        if state.exit_waiting {
            return Ok(OfficeExitDecision::Waiting);
        }
        state.exit_waiting = true;
        Ok(OfficeExitDecision::StartWait)
    }

    pub(crate) fn cancel_on_exit(&self) {
        if let Ok(mut state) = self.inner.state.lock() {
            state.shutting_down = true;
            if let Some(active) = state.active.as_ref() {
                active.control.cancel();
                if let Some(cancel_run) = &active.cancel_run {
                    cancel_run();
                }
            }
        }
    }

    /// Publication keeps the existing Stop/exit settlement barrier while a
    /// blocking worker owns the exact reviewed destination and inverse receipt.
    pub(crate) async fn supervised_publication<T, F>(
        &self,
        app: &AppHandle,
        context: Arc<crate::agent::runs::RunContext>,
        work: F,
    ) -> Result<T, String>
    where
        T: Send + 'static,
        F: FnOnce() -> Result<T, String> + Send + 'static,
    {
        context.check()?;
        let cancellation = context.clone();
        let worker = self.launch_execution(
            self.status(app)?,
            Arc::new(move || {
                cancellation.cancelled.store(true, std::sync::atomic::Ordering::Release);
                cancellation.cancel_signal.notify_one();
            }),
            move |_control, gate| async move {
                tokio::task::spawn_blocking(move || {
                    let _gate = gate;
                    context.check()?;
                    work()
                })
                .await
                .map_err(|_| "Office publication stopped without a verified outcome.".to_string())?
            },
        )?;
        worker.await.map_err(|_| "Office publication did not settle.".to_string())?
    }

    /// The sole managed engine path: retain the same setup/use lease inside the
    /// blocking inventory job, then throughout the fully owned Office process.
    pub(crate) async fn execute(
        &self,
        app: &AppHandle,
        prepared: PreparedOfficeRequest,
    ) -> Result<OfficeArtifact, String> {
        let cache = cache_for_app(app)?;
        prepared.check()?;
        let status = self.status(app)?;
        let cancel_run = prepared.cancellation_callback();
        // A dropped IPC/tool caller must not release the gate while a nested
        // blocking verifier or owned process still uses these executable files.
        let worker =
            self.launch_execution(status, cancel_run, move |control, gate| async move {
                let inventory_cache = cache.clone();
                let (gate, inventory) = tokio::task::spawn_blocking(move || {
                    let inventory =
                        dsh_office_resources::trusted_inventory(&inventory_cache, &control)?;
                    Ok::<_, String>((gate, inventory))
                })
                .await
                .map_err(|_| "Office archive verification did not finish.")??;
                let _gate = gate;
                prepared.check()?;
                dsh_office::execute(prepared, cache, inventory).await
            })?;
        worker
            .await
            .map_err(|_| "Office execution stopped without a verified outcome.".to_string())?
    }
}

#[tauri::command]
pub(crate) fn dsh_office_status(
    app: AppHandle,
    office: State<'_, OfficeSetupManager>,
) -> Result<OfficeSetupStatus, String> {
    office.status(&app)
}

#[tauri::command]
pub(crate) async fn dsh_office_install(
    repair: bool,
    app: AppHandle,
    office: State<'_, OfficeSetupManager>,
) -> Result<OfficeSetupStatus, String> {
    office.install(&app, repair)
}

#[tauri::command]
pub(crate) fn dsh_office_cancel(
    operation_id: String,
    office: State<'_, OfficeSetupManager>,
) -> Result<OfficeSetupStatus, String> {
    office.cancel(&operation_id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dsh_office_resources::OfficeResourcePhase;
    use std::sync::atomic::{AtomicUsize, Ordering};

    fn initial() -> OfficeSetupStatus {
        OfficeSetupStatus {
            phase: OfficeSetupPhase::NotInstalled,
            operation_id: None,
            installed: false,
            version: OFFICE_VERSION.into(),
            node_version: NODE_VERSION.into(),
            progress: None,
            message: "Not installed.".into(),
        }
    }

    fn progress(message: &str) -> OfficeResourceProgress {
        OfficeResourceProgress {
            phase: OfficeResourcePhase::Downloading,
            artifact: Some("pinned fixture".into()),
            completed_artifacts: 1,
            total_artifacts: 21,
            downloaded_bytes: 12,
            extracted_bytes: 0,
            message: message.into(),
        }
    }

    #[test]
    fn office_status_polling_caches_inspection_without_replacing_an_active_claim() {
        let manager = OfficeSetupManager::default();
        let calls = AtomicUsize::new(0);
        for _ in 0..5 {
            manager
                .status_from(|| {
                    calls.fetch_add(1, Ordering::SeqCst);
                    initial()
                })
                .expect("status");
        }
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        let raced = OfficeSetupManager::default();
        let mut claim = None;
        let current = raced
            .status_from(|| {
                claim = Some(raced.claim(initial()).expect("concurrent setup"));
                initial()
            })
            .expect("authoritative status");
        assert_eq!(current.phase, OfficeSetupPhase::Working);
        assert_eq!(
            current.operation_id,
            claim.as_ref().map(|claim| claim.id.clone())
        );
    }

    #[test]
    fn office_setup_shares_one_gate_and_ignores_stale_progress_finish_and_cancel() {
        let manager = OfficeSetupManager::default();
        let first = manager.claim(initial()).expect("first claim");
        assert!(manager.claim(initial()).is_err());
        assert!(manager.inner.gate.clone().try_lock_owned().is_err());
        manager.cancel(&first.id).expect("captured cancel");
        manager.progress(&first.id, progress("late download update"));
        let cancelled = manager.status_from(initial).expect("cancelling");
        assert_eq!(cancelled.phase, OfficeSetupPhase::Working);
        assert!(cancelled.message.starts_with("Cancelling"));
        manager.finish(&first.id, Err("Cancelled after join.".into()), false);
        drop(first.gate);
        let second = manager.claim(initial()).expect("new claim");
        assert!(manager.cancel(&first.id).is_err());
        manager.progress(&first.id, progress("stale callback"));
        manager.finish(&first.id, Ok(()), true);
        let current = manager.status_from(initial).expect("new status");
        assert_eq!(current.operation_id.as_deref(), Some(second.id.as_str()));
        assert!(current.progress.is_none());
        assert!(!current.installed);
    }

    #[test]
    fn office_setup_cancellation_after_publication_reports_the_actual_success() {
        let manager = OfficeSetupManager::default();
        let claim = manager.claim(initial()).expect("claim");
        manager.cancel(&claim.id).expect("cancel request");
        manager.finish(&claim.id, Ok(()), true);
        let current = manager.status_from(initial).expect("final status");
        assert_eq!(current.phase, OfficeSetupPhase::Installed);
        assert!(current.installed);
        assert!(current.operation_id.is_none());
        assert!(current
            .message
            .contains("does not prove conversion readiness"));
    }

    #[test]
    fn office_failed_repair_preserves_installed_status_and_exit_blocks_new_work() {
        let manager = OfficeSetupManager::default();
        let mut status = initial();
        status.installed = true;
        status.phase = OfficeSetupPhase::Installed;
        let claim = manager.claim(status).expect("repair claim");
        manager.finish(&claim.id, Err("Previous generation retained.".into()), true);
        drop(claim.gate);
        let current = manager.status_from(initial).expect("failed repair");
        assert_eq!(current.phase, OfficeSetupPhase::Error);
        assert!(current.installed);
        manager.cancel_on_exit();
        assert!(manager.claim(initial()).is_err());
    }

    #[tokio::test]
    async fn office_background_setup_survives_callers_and_stop_waits_for_worker() {
        let manager = OfficeSetupManager::default();
        let (release, receiver) = tokio::sync::oneshot::channel::<()>();
        let response = manager
            .launch(
                PathBuf::from("nonexistent-office-test-cache"),
                initial(),
                move |_, callback| async move {
                    callback(progress("fixture running"));
                    receiver
                        .await
                        .map_err(|_| "Fixture channel closed.".to_string())?;
                    Err("Fixture stopped after worker completion.".into())
                },
            )
            .expect("background setup");
        let id = response.operation_id.expect("captured operation");
        let caller = manager.clone();
        drop(caller);
        let stop_manager = manager.clone();
        let stop = tokio::spawn(async move { stop_manager.cancel_all().await });
        tokio::task::yield_now().await;
        assert!(!stop.is_finished());
        assert_eq!(
            manager
                .status_from(initial)
                .expect("working")
                .operation_id
                .as_deref(),
            Some(id.as_str())
        );
        release.send(()).expect("release fixture");
        assert!(stop.await.expect("join stop").expect("settled"));
        let current = manager.status_from(initial).expect("settled status");
        assert_eq!(current.phase, OfficeSetupPhase::Error);
        assert!(current.operation_id.is_none());
        assert!(manager.inner.gate.clone().try_lock_owned().is_ok());
        assert!(!manager.cancel_all().await.expect("idle stop"));
    }

    #[tokio::test]
    async fn office_worker_panics_release_ownership_and_report_an_uncertain_outcome() {
        let manager = OfficeSetupManager::default();
        manager
            .launch(
                PathBuf::from("nonexistent-office-test-cache"),
                initial(),
                |_, _| async move {
                    panic!("isolated setup worker panic");
                    #[allow(unreachable_code)]
                    Ok(())
                },
            )
            .expect("launch");
        manager.cancel_all().await.expect("worker joined");
        let current = manager.status_from(initial).expect("error status");
        assert_eq!(current.phase, OfficeSetupPhase::Error);
        assert!(current.message.contains("stopped unexpectedly"));
        assert!(manager.claim(initial()).is_ok());
    }

    #[tokio::test]
    async fn office_exit_barrier_waits_once_and_blocks_new_claims_until_worker_settles() {
        let manager = OfficeSetupManager::default();
        let (release, receiver) = tokio::sync::oneshot::channel::<()>();
        manager
            .launch(
                PathBuf::from("nonexistent-office-test-cache"),
                initial(),
                move |_, _| async move {
                    receiver.await.map_err(|_| "Fixture closed.".to_string())?;
                    Ok(())
                },
            )
            .expect("setup");
        assert_eq!(
            manager.request_exit().expect("first exit"),
            OfficeExitDecision::StartWait
        );
        assert_eq!(
            manager.request_exit().expect("duplicate exit"),
            OfficeExitDecision::Waiting
        );
        assert!(manager.claim(initial()).is_err());
        let shutdown_manager = manager.clone();
        let shutdown = tokio::spawn(async move { shutdown_manager.cancel_all().await });
        tokio::task::yield_now().await;
        assert!(!shutdown.is_finished());
        release.send(()).expect("publication boundary finished");
        shutdown.await.expect("shutdown joined").expect("settled");
        assert_eq!(
            manager.request_exit().expect("settled exit"),
            OfficeExitDecision::Ready
        );
        assert!(manager.claim(initial()).is_err());
    }

    #[tokio::test]
    async fn office_execution_stop_joins_a_detached_blocking_verifier() {
        use std::sync::atomic::AtomicBool;
        let manager = OfficeSetupManager::default();
        let cancelled = Arc::new(AtomicBool::new(false));
        let cancellation = cancelled.clone();
        let control_cancelled = Arc::new(AtomicBool::new(false));
        let observed_control = control_cancelled.clone();
        let (cancel_signal, cancelled_seen) = tokio::sync::oneshot::channel::<()>();
        let cancel_signal = Mutex::new(Some(cancel_signal));
        let (release, receiver) = std::sync::mpsc::channel::<()>();
        let (started, seen) = tokio::sync::oneshot::channel::<()>();
        let caller = manager
            .launch_execution(
                initial(),
                Arc::new(move || {
                    cancellation.store(true, Ordering::Release);
                    if let Some(signal) = cancel_signal.lock().expect("fixture signal").take() {
                        let _ = signal.send(());
                    }
                }),
                move |control, gate| async move {
                    tokio::task::spawn_blocking(move || {
                        let _gate = gate;
                        let _ = started.send(());
                        receiver
                            .recv_timeout(std::time::Duration::from_secs(5))
                            .map_err(|_| "Fixture verifier release timed out.".to_string())?;
                        let result = dsh_office_resources::trusted_inventory(
                            Path::new("nonexistent-office-test-cache"),
                            &control,
                        );
                        match result {
                            Err(error) if error.contains("cancelled") => {
                                observed_control.store(true, Ordering::Release);
                                Ok(())
                            }
                            _ => Err("The exact verification control did not receive Stop.".into()),
                        }
                    })
                    .await
                    .map_err(|_| "Fixture verifier panicked.".to_string())?
                },
            )
            .expect("managed verification");
        seen.await.expect("verifier started");
        drop(caller);
        let stop_manager = manager.clone();
        let stop = tokio::spawn(async move { stop_manager.cancel_all().await });
        cancelled_seen
            .await
            .expect("captured cancellation received");
        let waiting = !stop.is_finished();
        let gate_held = manager.inner.gate.clone().try_lock_owned().is_err();
        let new_setup_blocked = manager.claim(initial()).is_err();
        release.send(()).expect("release verifier");
        assert!(stop
            .await
            .expect("join stop")
            .expect("verification settled"));
        assert!(waiting && gate_held && new_setup_blocked);
        assert!(cancelled.load(Ordering::Acquire));
        assert!(control_cancelled.load(Ordering::Acquire));
        assert!(manager.inner.gate.clone().try_lock_owned().is_ok());
        assert_eq!(
            manager.status_from(initial).expect("resource status").phase,
            OfficeSetupPhase::NotInstalled
        );
    }

    #[test]
    fn office_setup_status_serializes_the_frozen_frontend_contract() {
        let serialized = serde_json::to_value(initial()).expect("status JSON");
        assert_eq!(serialized["phase"], "notInstalled");
        assert_eq!(serialized["operationId"], serde_json::Value::Null);
        assert_eq!(serialized["version"], "0.2.3");
        assert_eq!(serialized["nodeVersion"], "22.23.5");
        assert_eq!(serialized["progress"], serde_json::Value::Null);
        assert_eq!(serialized.as_object().expect("status fields").len(), 7);
    }
}
