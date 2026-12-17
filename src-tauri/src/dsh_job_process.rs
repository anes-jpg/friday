//! Owned, reviewed Harness shell producer. Authority and argv are supplied by
//! the original native action; this module never introduces another shell.
use serde_json::Value;
use std::sync::Arc;

#[cfg(windows)]
use {
    crate::agent::runs::RunContext,
    serde_json::json,
    std::{path::PathBuf, process::Stdio, time::Duration},
    tokio::{
        io::{AsyncRead, AsyncReadExt},
        sync::{oneshot, Notify},
    },
};

#[cfg(windows)]
const SUMMARY_LIMIT: usize = 16 * 1024;
#[cfg(windows)]
const PROCESS_TIMEOUT: Duration = Duration::from_secs(15 * 60);
#[cfg(windows)]
const AUTHORITY_INTERVAL: Duration = Duration::from_millis(250);

#[cfg(windows)]
trait Observer: Send + Sync {
    fn check(&self) -> Result<(), String>;
    fn cancelled(&self) -> bool;
    fn cancel_signal(&self) -> &Notify;
    fn starting(&self, binary: &str, args: &[String]) -> Result<(), String>;
    fn started(&self, pid: u32) -> Result<(), String>;
    fn output(&self, channel: &str, bytes: &[u8]) -> Result<(), String>;
    fn joined(&self, result: &Value, stop_requested: bool) -> Result<(), String>;
}

#[cfg(windows)]
struct RunObserver(Arc<RunContext>);

#[cfg(windows)]
impl Observer for RunObserver {
    fn check(&self) -> Result<(), String> {
        self.0.check()?;
        crate::dsh_host_actions::jobs::process_check(&self.0)
    }
    fn cancelled(&self) -> bool {
        self.0.cancelled.load(std::sync::atomic::Ordering::Acquire)
    }
    fn cancel_signal(&self) -> &Notify {
        &self.0.cancel_signal
    }
    fn starting(&self, binary: &str, args: &[String]) -> Result<(), String> {
        crate::dsh_host_actions::jobs::process_starting(&self.0, binary, args)
    }
    fn started(&self, pid: u32) -> Result<(), String> {
        crate::dsh_host_actions::jobs::process_started(&self.0, pid)
    }
    fn output(&self, channel: &str, bytes: &[u8]) -> Result<(), String> {
        crate::dsh_host_actions::jobs::process_output(&self.0, channel, bytes)
    }
    fn joined(&self, result: &Value, stop_requested: bool) -> Result<(), String> {
        crate::dsh_host_actions::jobs::process_joined(&self.0, result, stop_requested)
    }
}

#[cfg(windows)]
struct Request {
    binary: String,
    args: Vec<String>,
    cwd: PathBuf,
    timeout: Duration,
}

/// Dropping the caller's future requests stop; it cannot drop the supervisor,
/// its process-tree owner, or either pipe reader. No abort handle is exposed.
#[cfg(windows)]
struct CallerGuard(Option<oneshot::Sender<()>>);

#[cfg(windows)]
impl Drop for CallerGuard {
    fn drop(&mut self) {
        if let Some(stop) = self.0.take() {
            let _ = stop.send(());
        }
    }
}

#[cfg(windows)]
pub(crate) async fn execute(
    binary: &str,
    args: &[String],
    context: Arc<RunContext>,
) -> Result<Value, String> {
    context.check()?;
    let cwd = crate::dsh_host_actions::jobs::process_root(&context)?;
    let request = Request {
        binary: binary.into(),
        args: args.to_vec(),
        cwd,
        timeout: PROCESS_TIMEOUT,
    };
    execute_owned(request, Arc::new(RunObserver(context))).await
}

#[cfg(not(windows))]
pub(crate) async fn execute(
    _binary: &str,
    _args: &[String],
    _context: Arc<crate::agent::runs::RunContext>,
) -> Result<Value, String> {
    Err("Owned Harness background processes require Windows process-tree support".into())
}

#[cfg(windows)]
async fn execute_owned(request: Request, observer: Arc<dyn Observer>) -> Result<Value, String> {
    let (stop, receiver) = oneshot::channel();
    let mut guard = CallerGuard(Some(stop));
    let supervisor = tokio::spawn(supervise(request, observer, receiver));
    let result = supervisor
        .await
        .map_err(|error| format!("The owned process supervisor failed: {error}"))?;
    // A completed supervisor has already joined every owned resource.
    guard.0.take();
    result
}

#[cfg(windows)]
#[derive(Default)]
struct Capture {
    bytes: Vec<u8>,
    observed: u64,
    eof: bool,
}

#[cfg(windows)]
impl Capture {
    fn push(&mut self, bytes: &[u8]) {
        self.observed = self.observed.saturating_add(bytes.len() as u64);
        let keep = bytes
            .len()
            .min(SUMMARY_LIMIT.saturating_sub(self.bytes.len()));
        self.bytes.extend_from_slice(&bytes[..keep]);
    }

    fn summary(&self) -> (String, bool, bool) {
        // Decode once, after collecting bytes: a UTF-8 codepoint split across
        // reads is preserved. Do not fabricate a replacement for a retained
        // prefix that happens to end inside an otherwise valid codepoint.
        let mut retained = self.bytes.as_slice();
        if let Err(error) = std::str::from_utf8(retained) {
            if error.error_len().is_none() && self.observed > self.bytes.len() as u64 {
                retained = &retained[..error.valid_up_to()];
            }
        }
        let lossy = std::str::from_utf8(retained).is_err();
        let decoded = String::from_utf8_lossy(retained);
        let decoded_bytes = decoded.len();
        let mut text = decoded.into_owned();
        let mut end = text.len().min(SUMMARY_LIMIT);
        while !text.is_char_boundary(end) {
            end -= 1;
        }
        text.truncate(end);
        let truncated =
            !self.eof || self.observed > retained.len() as u64 || text.len() < decoded_bytes;
        (text, truncated, lossy)
    }
}

#[cfg(windows)]
struct PipeReport {
    capture: Capture,
    error: Option<String>,
    persistence_failed: bool,
}

#[cfg(windows)]
async fn pump(
    pipe: Option<impl AsyncRead + Unpin>,
    channel: &'static str,
    observer: Arc<dyn Observer>,
) -> PipeReport {
    let mut report = PipeReport {
        capture: Capture::default(),
        error: None,
        persistence_failed: false,
    };
    let Some(mut pipe) = pipe else {
        report.error = Some(format!("The owned process {channel} pipe is unavailable"));
        return report;
    };
    let mut bytes = [0_u8; 8192];
    loop {
        match pipe.read(&mut bytes).await {
            Ok(0) => {
                report.capture.eof = true;
                return report;
            }
            Ok(count) => {
                report.capture.push(&bytes[..count]);
                if let Err(error) = observer.output(channel, &bytes[..count]) {
                    report.error = Some(format!("Could not persist process {channel}: {error}"));
                    report.persistence_failed = true;
                    return report;
                }
            }
            Err(error) => {
                report.error = Some(format!("Could not read process {channel}: {error}"));
                return report;
            }
        }
    }
}

#[cfg(windows)]
struct Failure {
    reason: &'static str,
    message: String,
    stop_requested: bool,
}

#[cfg(windows)]
impl Failure {
    fn new(reason: &'static str, message: impl Into<String>) -> Self {
        Self {
            reason,
            message: message.into(),
            stop_requested: matches!(reason, "cancelled" | "caller_dropped" | "timeout"),
        }
    }

    fn authority(observer: &dyn Observer, message: String) -> Self {
        Self::new(
            if observer.cancelled() {
                "cancelled"
            } else {
                "authority_revoked"
            },
            message,
        )
    }
}

#[cfg(windows)]
struct Completion {
    value: Value,
    stop_requested: bool,
    persistence_error: Option<String>,
}

#[cfg(windows)]
fn result_value(
    request: &Request,
    exit_code: i32,
    stdout: &Capture,
    stderr: &Capture,
    failure: Option<&Failure>,
    stopped: bool,
) -> Value {
    let (out, out_truncated, out_lossy) = stdout.summary();
    let (err, err_truncated, err_lossy) = stderr.summary();
    let mut value = json!({
        "binary": request.binary,
        "exit_code": exit_code,
        "stdout": out,
        "stderr": err,
        "stdout_bytes_observed": stdout.observed,
        "stderr_bytes_observed": stderr.observed,
        "stdout_truncated": out_truncated,
        "stderr_truncated": err_truncated,
        "stdout_lossy": out_lossy,
        "stderr_lossy": err_lossy,
        "stdout_complete": stdout.eof,
        "stderr_complete": stderr.eof,
        "isError": failure.is_some() || exit_code != 0,
    });
    if let Some(failure) = failure {
        value["error"] = json!(failure.message);
        value["stop_reason"] = json!(failure.reason);
        value["timed_out"] = json!(failure.reason == "timeout");
        value["cancelled"] = json!(matches!(failure.reason, "cancelled" | "caller_dropped"));
    }
    if stopped {
        value["stopped"] = json!(true);
    }
    value
}

#[cfg(windows)]
fn unspawned(request: &Request, failure: Failure) -> Completion {
    let empty = Capture {
        eof: true,
        ..Default::default()
    };
    Completion {
        value: result_value(request, -1, &empty, &empty, Some(&failure), false),
        stop_requested: false,
        persistence_error: None,
    }
}

#[cfg(windows)]
async fn supervise(
    request: Request,
    observer: Arc<dyn Observer>,
    receiver: oneshot::Receiver<()>,
) -> Result<Value, String> {
    observer.check()?;
    // The durable attempt is recorded before spawn. It also verifies that the
    // exact binary/argv are the currently running, explicitly reviewed action.
    observer.starting(&request.binary, &request.args)?;
    let completion = run_process(&request, observer.clone(), receiver).await;
    // This call is unreachable while a process, tree, or pipe reader is live.
    observer.joined(&completion.value, completion.stop_requested)?;
    if let Some(error) = completion.persistence_error {
        return Err(error);
    }
    Ok(completion.value)
}

/// Retain ownership and the supervisor while Windows still cannot prove the
/// exact job and retained handles settled. A timeout/error is not settlement.
#[cfg(windows)]
pub(crate) async fn settle_tree(tree: &crate::better_tstack::ProcessTree) -> Option<String> {
    let mut first_error = None;
    loop {
        match tree.terminate_and_wait().await {
            Ok(()) => return first_error,
            Err(error) => {
                if first_error.is_none() {
                    tracing::warn!("An owned background process is still stopping: {error}");
                    first_error = Some(error);
                }
                tokio::time::sleep(Duration::from_millis(100)).await;
            }
        }
    }
}

/// A failed Tokio wait is not termination evidence. In particular, assignment
/// may have failed and left this exact suspended child outside the Job Object.
/// Retain Child and retry direct termination until its own handle signals.
#[cfg(windows)]
pub(crate) async fn settle_child(
    child: &mut tokio::process::Child,
    previous: Option<std::io::Result<std::process::ExitStatus>>,
) -> (std::io::Result<std::process::ExitStatus>, Option<String>) {
    use windows::Win32::{
        Foundation::{HANDLE, WAIT_OBJECT_0, WAIT_TIMEOUT},
        System::Threading::WaitForSingleObject,
    };
    let wait_error = match previous {
        Some(Ok(status)) => return (Ok(status), None),
        Some(Err(error)) => Some(error),
        None => None,
    };
    let mut cleanup_error = None;
    loop {
        let evidence = match child.raw_handle() {
            Some(handle) => match unsafe { WaitForSingleObject(HANDLE(handle), 0) } {
                WAIT_OBJECT_0 => Ok(true),
                WAIT_TIMEOUT => Ok(false),
                status => Err(format!(
                    "Cannot confirm the exact owned process termination ({status:?}): {}",
                    std::io::Error::last_os_error()
                )),
            },
            None => Err("The exact owned process handle has no termination evidence".into()),
        };
        match evidence {
            Ok(true) => {
                // The native process signal is permanent proof even if Tokio's
                // wait registration failed. Do not re-poll an already-failed
                // wait; preserve its error and the exact termination evidence.
                let status = match wait_error {
                    Some(error) => Err(error),
                    None => child.wait().await,
                };
                return (status, cleanup_error);
            }
            Err(error) if cleanup_error.is_none() => {
                tracing::warn!("An owned direct process is still unconfirmed: {error}");
                cleanup_error = Some(error);
            }
            _ => {}
        }
        if let Err(error) = child.start_kill() {
            if cleanup_error.is_none() {
                let error = format!("Could not stop the exact owned process: {error}");
                tracing::warn!("{error}");
                cleanup_error = Some(error);
            }
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
}

/// Windows must not execute any child code before Job Object ownership exists.
/// Stable std/Tokio do not expose STARTUPINFOEX or the initial thread handle,
/// so retain that unique, still-suspended thread through documented Win32 APIs.
#[cfg(windows)]
pub(crate) struct SuspendedThread {
    handle: std::os::windows::io::OwnedHandle,
    pid: u32,
}

#[cfg(windows)]
impl SuspendedThread {
    pub(crate) fn capture(child: &tokio::process::Child) -> Result<Self, String> {
        use std::os::windows::io::{AsRawHandle, FromRawHandle};
        use windows::Win32::{
            Foundation::{ERROR_NO_MORE_FILES, HANDLE},
            System::{
                Diagnostics::ToolHelp::{
                    CreateToolhelp32Snapshot, Thread32First, Thread32Next, TH32CS_SNAPTHREAD,
                    THREADENTRY32,
                },
                Threading::{
                    GetProcessIdOfThread, OpenThread, THREAD_QUERY_LIMITED_INFORMATION,
                    THREAD_SUSPEND_RESUME,
                },
            },
        };
        let pid = child.id().ok_or("The suspended process has no identity")?;
        let raw = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPTHREAD, 0) }
            .map_err(|error| format!("Cannot inspect the suspended process thread: {error}"))?;
        let snapshot = unsafe { std::os::windows::io::OwnedHandle::from_raw_handle(raw.0) };
        let mut entry = THREADENTRY32 {
            dwSize: std::mem::size_of::<THREADENTRY32>() as u32,
            ..Default::default()
        };
        unsafe { Thread32First(HANDLE(snapshot.as_raw_handle()), &mut entry) }
            .map_err(|error| format!("Cannot find the suspended process thread: {error}"))?;
        let mut thread = None;
        loop {
            if entry.th32OwnerProcessID == pid {
                if thread.is_some() {
                    return Err("The suspended process has an ambiguous initial thread".into());
                }
                let raw = unsafe {
                    OpenThread(
                        THREAD_QUERY_LIMITED_INFORMATION | THREAD_SUSPEND_RESUME,
                        false,
                        entry.th32ThreadID,
                    )
                }
                .map_err(|error| format!("Cannot retain the suspended process thread: {error}"))?;
                let handle = unsafe { std::os::windows::io::OwnedHandle::from_raw_handle(raw.0) };
                if unsafe { GetProcessIdOfThread(HANDLE(handle.as_raw_handle())) } != pid {
                    return Err(
                        "The suspended thread no longer belongs to the owned process".into(),
                    );
                }
                thread = Some(Self { handle, pid });
            }
            match unsafe { Thread32Next(HANDLE(snapshot.as_raw_handle()), &mut entry) } {
                Ok(()) => {}
                Err(error)
                    if error.code()
                        == windows::core::HRESULT::from_win32(ERROR_NO_MORE_FILES.0) =>
                {
                    break;
                }
                Err(error) => {
                    return Err(format!(
                        "Cannot finish inspecting the suspended process: {error}"
                    ));
                }
            }
        }
        thread.ok_or("The suspended process initial thread is unavailable".into())
    }

    pub(crate) fn resume(self, child: &tokio::process::Child) -> Result<(), String> {
        use std::os::windows::io::AsRawHandle;
        use windows::Win32::{
            Foundation::{HANDLE, WAIT_TIMEOUT},
            System::Threading::{
                GetProcessId, GetProcessIdOfThread, ResumeThread, WaitForSingleObject,
            },
        };
        let process = child
            .raw_handle()
            .ok_or("The suspended process handle is unavailable")?;
        if child.id() != Some(self.pid)
            || unsafe { GetProcessId(HANDLE(process)) } != self.pid
            || unsafe { GetProcessIdOfThread(HANDLE(self.handle.as_raw_handle())) } != self.pid
            || unsafe { WaitForSingleObject(HANDLE(process), 0) } != WAIT_TIMEOUT
        {
            return Err("The suspended process identity is no longer live and owned".into());
        }
        // Consume the exact handle; never retry or resume another thread.
        match unsafe { ResumeThread(HANDLE(self.handle.as_raw_handle())) } {
            1 => Ok(()),
            u32::MAX => Err(format!(
                "Cannot resume the owned process: {}",
                std::io::Error::last_os_error()
            )),
            count => Err(format!(
                "The owned process had an unexpected suspend count ({count})"
            )),
        }
    }
}

#[cfg(windows)]
fn suspended_command(request: &Request) -> tokio::process::Command {
    use windows::Win32::System::Threading::{CREATE_NO_WINDOW, CREATE_SUSPENDED};
    let mut command = tokio::process::Command::new(&request.binary);
    command
        .args(&request.args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .current_dir(&request.cwd)
        .creation_flags(CREATE_NO_WINDOW.0 | CREATE_SUSPENDED.0)
        .kill_on_drop(true);
    command
}

#[cfg(windows)]
async fn run_process(
    request: &Request,
    observer: Arc<dyn Observer>,
    mut caller_stop: oneshot::Receiver<()>,
) -> Completion {
    if caller_stop.try_recv().is_ok() {
        return unspawned(
            request,
            Failure::new(
                "caller_dropped",
                "The background process caller was cancelled before spawn",
            ),
        );
    }
    if let Err(error) = observer.check() {
        return unspawned(request, Failure::authority(observer.as_ref(), error));
    }
    let tree = match crate::better_tstack::ProcessTree::new() {
        Ok(tree) => tree,
        Err(error) => return unspawned(request, Failure::new("spawn_error", error)),
    };
    let mut command = suspended_command(request);
    if caller_stop.try_recv().is_ok() {
        return unspawned(
            request,
            Failure::new(
                "caller_dropped",
                "The background process caller was cancelled before spawn",
            ),
        );
    }
    let mut child = match command.spawn() {
        Ok(child) => child,
        Err(error) => return unspawned(request, Failure::new("spawn_error", error.to_string())),
    };
    // CREATE_SUSPENDED prevents even a fast descendant from escaping before
    // assignment. Every failure below still reaches the exact cleanup path.
    let mut failure = tree
        .assign(&child)
        .err()
        .map(|error| Failure::new("ownership_error", error));
    let suspended = if failure.is_none() {
        match SuspendedThread::capture(&child) {
            Ok(thread) => Some(thread),
            Err(error) => {
                failure = Some(Failure::new("ownership_error", error));
                None
            }
        }
    } else {
        None
    };
    if failure.is_none() {
        if let Err(error) = observer.check() {
            failure = Some(Failure::authority(observer.as_ref(), error));
        }
    }
    if failure.is_none() {
        failure = match child.id() {
            Some(pid) => observer
                .started(pid)
                .err()
                .map(|error| Failure::new("start_error", error)),
            None => Some(Failure::new(
                "start_error",
                "The owned process has no process identity",
            )),
        };
    }
    if failure.is_none() {
        if caller_stop.try_recv().is_ok() {
            failure = Some(Failure::new(
                "caller_dropped",
                "The background process caller was cancelled before execution",
            ));
        } else if let Err(error) = observer.check() {
            failure = Some(Failure::authority(observer.as_ref(), error));
        } else if let Some(thread) = suspended {
            failure = thread
                .resume(&child)
                .err()
                .map(|error| Failure::new("ownership_error", error));
        } else {
            failure = Some(Failure::new(
                "ownership_error",
                "The suspended process thread was not retained",
            ));
        }
    }
    let stdout = pump(child.stdout.take(), "stdout", observer.clone());
    let stderr = pump(child.stderr.take(), "stderr", observer.clone());
    tokio::pin!(stdout, stderr);
    let mut out_report: Option<PipeReport> = None;
    let mut err_report: Option<PipeReport> = None;
    let deadline = tokio::time::Instant::now() + request.timeout;
    let mut authority = tokio::time::interval(AUTHORITY_INTERVAL);
    let mut exit = None;
    if failure.is_none() {
        loop {
            tokio::select! {
                biased;
                _ = &mut caller_stop => {
                    failure = Some(Failure::new("caller_dropped", "The background process caller was cancelled"));
                    break;
                }
                _ = observer.cancel_signal().notified() => {
                    if let Err(error) = observer.check() {
                        failure = Some(Failure::authority(observer.as_ref(), error));
                        break;
                    }
                }
                _ = tokio::time::sleep_until(deadline) => {
                    failure = Some(Failure::new("timeout", format!("Background process exceeded its {} second limit", request.timeout.as_secs())));
                    break;
                }
                _ = authority.tick() => {
                    if let Err(error) = observer.check() {
                        failure = Some(Failure::authority(observer.as_ref(), error));
                        break;
                    }
                }
                status = child.wait() => {
                    exit = Some(status);
                    break;
                }
                report = &mut stdout, if out_report.is_none() => {
                    if let Some(error) = &report.error {
                        failure = Some(Failure::new("output_error", error.clone()));
                    }
                    out_report = Some(report);
                    if failure.is_some() { break; }
                }
                report = &mut stderr, if err_report.is_none() => {
                    if let Some(error) = &report.error {
                        failure = Some(Failure::new("output_error", error.clone()));
                    }
                    err_report = Some(report);
                    if failure.is_some() { break; }
                }
            }
        }
    }
    // Even assignment/start-ledger failure owns cleanup. Direct child kill is
    // a fallback if assignment failed before the child entered the Job Object.
    let direct_kill_error = if failure.is_some() {
        child.start_kill().err().map(|error| error.to_string())
    } else {
        None
    };
    let collect = async {
        let status = settle_child(&mut child, exit);
        let out = async {
            match out_report {
                Some(report) => report,
                None => stdout.await,
            }
        };
        let err = async {
            match err_report {
                Some(report) => report,
                None => stderr.await,
            }
        };
        tokio::join!(status, out, err)
    };
    let (tree_error, ((status, child_error), out, err)) = tokio::join!(settle_tree(&tree), collect);
    // Both pipe futures and the exact tree/child have now finished, including
    // children that outlived the root process. No terminal receipt came early.
    let persistence_error = if out.persistence_failed {
        out.error.clone()
    } else if err.persistence_failed {
        err.error.clone()
    } else {
        None
    };
    let wait_error = status.as_ref().err().map(ToString::to_string);
    let cleanup_error = tree_error.or(direct_kill_error).or(child_error);
    if failure.is_none() {
        if let Some(error) = out.error.as_ref().or(err.error.as_ref()) {
            failure = Some(Failure::new("output_error", error.clone()));
        } else if let Some(error) = &cleanup_error {
            failure = Some(Failure::new("termination_error", error.clone()));
        } else if let Err(error) = &status {
            failure = Some(Failure::new("process_error", error.to_string()));
        } else if observer.cancelled() {
            failure = Some(Failure::new(
                "cancelled",
                "The background run was cancelled",
            ));
        } else if caller_stop.try_recv().is_ok() {
            failure = Some(Failure::new(
                "caller_dropped",
                "The background process caller was cancelled",
            ));
        } else if let Err(error) = observer.check() {
            failure = Some(Failure::authority(observer.as_ref(), error));
        }
    }
    let exit_code = status.ok().and_then(|status| status.code()).unwrap_or(-1);
    let mut value = result_value(
        request,
        exit_code,
        &out.capture,
        &err.capture,
        failure.as_ref(),
        failure.is_some(),
    );
    if let Some(error) = wait_error {
        value["process_wait_error"] = json!(error);
    }
    if let Some(error) = cleanup_error {
        value["process_cleanup_error"] = json!(error);
    }
    Completion {
        value,
        stop_requested: failure
            .as_ref()
            .is_some_and(|failure| failure.stop_requested),
        persistence_error,
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use std::sync::{
        atomic::{AtomicBool, AtomicU32, Ordering},
        Mutex,
    };
    use tokio::io::AsyncWriteExt;

    #[derive(Default)]
    struct TestObserver {
        cancelled: AtomicBool,
        revoked: AtomicBool,
        fail_output: AtomicBool,
        revoke_on_started: AtomicBool,
        cancel_on_started: AtomicBool,
        cancel: Notify,
        changed: Notify,
        pid: AtomicU32,
        started_process: Mutex<Option<std::os::windows::io::OwnedHandle>>,
        output: Mutex<Vec<(String, Vec<u8>)>>,
        result: Mutex<Option<(Value, bool)>>,
    }

    impl Observer for TestObserver {
        fn check(&self) -> Result<(), String> {
            if self.cancelled.load(Ordering::Acquire) {
                Err("Test run cancelled".into())
            } else if self.revoked.load(Ordering::Acquire) {
                Err("Test authority revoked".into())
            } else {
                Ok(())
            }
        }
        fn cancelled(&self) -> bool {
            self.cancelled.load(Ordering::Acquire)
        }
        fn cancel_signal(&self) -> &Notify {
            &self.cancel
        }
        fn starting(&self, _binary: &str, _args: &[String]) -> Result<(), String> {
            self.check()
        }
        fn started(&self, pid: u32) -> Result<(), String> {
            self.pid.store(pid, Ordering::Release);
            *self.started_process.lock().unwrap() = Some(process_handle(pid));
            if self.revoke_on_started.load(Ordering::Acquire) {
                self.revoked.store(true, Ordering::Release);
            }
            if self.cancel_on_started.load(Ordering::Acquire) {
                self.cancelled.store(true, Ordering::Release);
                self.cancel.notify_waiters();
            }
            self.changed.notify_one();
            Ok(())
        }
        fn output(&self, channel: &str, bytes: &[u8]) -> Result<(), String> {
            if self.fail_output.load(Ordering::Acquire) {
                return Err("injected output ledger failure".into());
            }
            self.output
                .lock()
                .unwrap()
                .push((channel.into(), bytes.into()));
            self.changed.notify_one();
            Ok(())
        }
        fn joined(&self, result: &Value, stop_requested: bool) -> Result<(), String> {
            *self.result.lock().unwrap() = Some((result.clone(), stop_requested));
            self.changed.notify_one();
            Ok(())
        }
    }

    fn scratch() -> PathBuf {
        let root = std::env::temp_dir().join(format!("friday-owned-job-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&root).unwrap();
        root
    }

    // Only the test fixture chooses a shell. Production receives the exact
    // previously allowlisted/red-reviewed binary and argv without alteration.
    fn request(root: &std::path::Path, script: &str) -> Request {
        let binary = PathBuf::from(std::env::var_os("SystemRoot").expect("Windows system root"))
            .join("System32/WindowsPowerShell/v1.0/powershell.exe");
        Request {
            binary: binary.to_string_lossy().into_owned(),
            args: vec![
                "-NoProfile".into(),
                "-NonInteractive".into(),
                "-Command".into(),
                script.into(),
            ],
            cwd: root.into(),
            timeout: Duration::from_secs(15),
        }
    }

    async fn until(observer: &TestObserver, predicate: impl Fn() -> bool) {
        tokio::time::timeout(Duration::from_secs(10), async {
            loop {
                let changed = observer.changed.notified();
                if predicate() {
                    return;
                }
                changed.await;
            }
        })
        .await
        .expect("Owned subprocess fixture reached its expected state");
    }

    fn has_output(observer: &TestObserver, channel: &str, text: &str) -> bool {
        let bytes: Vec<u8> = observer
            .output
            .lock()
            .unwrap()
            .iter()
            .filter(|(name, _)| name == channel)
            .flat_map(|(_, bytes)| bytes.clone())
            .collect();
        String::from_utf8_lossy(&bytes).contains(text)
    }

    fn process_handle(pid: u32) -> std::os::windows::io::OwnedHandle {
        use std::os::windows::io::FromRawHandle;
        use windows::Win32::System::Threading::{OpenProcess, PROCESS_SYNCHRONIZE};
        let raw = unsafe { OpenProcess(PROCESS_SYNCHRONIZE, false, pid) }.unwrap();
        unsafe { std::os::windows::io::OwnedHandle::from_raw_handle(raw.0) }
    }

    fn assert_exited(handle: &std::os::windows::io::OwnedHandle) {
        use std::os::windows::io::AsRawHandle;
        use windows::Win32::{
            Foundation::{HANDLE, WAIT_OBJECT_0},
            System::Threading::WaitForSingleObject,
        };
        assert_eq!(
            unsafe { WaitForSingleObject(HANDLE(handle.as_raw_handle()), 0) },
            WAIT_OBJECT_0
        );
    }

    const DESCENDANT: &str = "$p=Start-Process -FilePath ($PSHOME+'\\powershell.exe') -ArgumentList @('-NoProfile','-NonInteractive','-Command','Start-Sleep -Seconds 60') -WindowStyle Hidden -PassThru; [IO.File]::WriteAllText((Join-Path (Get-Location) 'child.pid'),$p.Id.ToString()); [Console]::Out.Write('ready'); [Console]::Out.Flush(); while($true){ Start-Sleep -Milliseconds 40; [Console]::Out.Write('.'); [Console]::Out.Flush() }";

    #[tokio::test]
    async fn dsh_job_process_wait_error_requires_exact_unassigned_child_termination() {
        use std::os::windows::io::AsRawHandle;
        use windows::Win32::{
            Foundation::{HANDLE, WAIT_TIMEOUT},
            System::Threading::WaitForSingleObject,
        };
        let root = scratch();
        let observer = Arc::new(TestObserver::default());
        let options = request(&root, "Start-Sleep -Seconds 60");
        // No ProcessTree assignment: this exercises the root outside the job,
        // where an empty Job Object and a wait error prove nothing about exit.
        let mut child = suspended_command(&options).spawn().unwrap();
        let exact = process_handle(child.id().unwrap());
        let stdout = tokio::spawn(pump(child.stdout.take(), "stdout", observer.clone()));
        let stderr = tokio::spawn(pump(child.stderr.take(), "stderr", observer));
        assert_eq!(
            unsafe { WaitForSingleObject(HANDLE(exact.as_raw_handle()), 0) },
            WAIT_TIMEOUT
        );
        let (status, cleanup_error) = tokio::time::timeout(
            Duration::from_secs(8),
            settle_child(
                &mut child,
                Some(Err(std::io::Error::new(
                    std::io::ErrorKind::Other,
                    "injected Tokio wait registration failure",
                ))),
            ),
        )
        .await
        .unwrap();
        assert_exited(&exact);
        assert!(status
            .unwrap_err()
            .to_string()
            .contains("injected Tokio wait registration failure"));
        assert!(cleanup_error.is_none(), "{cleanup_error:?}");
        assert!(stdout.await.unwrap().capture.eof);
        assert!(stderr.await.unwrap().capture.eof);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[tokio::test]
    async fn dsh_job_process_withheld_assignment_cannot_execute_or_escape_descendants() {
        use std::os::windows::io::AsRawHandle;
        use windows::Win32::{
            Foundation::HANDLE,
            System::Threading::{ResumeThread, SuspendThread},
        };
        let root = scratch();
        let observer = Arc::new(TestObserver::default());
        // The permit keeps a deliberately broken, unsuspended baseline from
        // leaking a grandchild when this regression detects its suspend count.
        let script = format!("[IO.File]::WriteAllText((Join-Path (Get-Location) 'started'),'started'); while(!(Test-Path -LiteralPath (Join-Path (Get-Location) 'permit'))){{Start-Sleep -Milliseconds 10}}; {DESCENDANT}");
        let options = request(&root, &script);
        let tree = crate::better_tstack::ProcessTree::new().unwrap();
        let mut child = suspended_command(&options).spawn().unwrap();
        let thread = SuspendedThread::capture(&child).unwrap();
        let parent = process_handle(child.id().unwrap());
        // Hold the assignment barrier and inspect the OS suspend count instead
        // of relying on a sleep or winning a scheduling race against the child.
        let suspended_before_assignment =
            unsafe { SuspendThread(HANDLE(thread.handle.as_raw_handle())) };
        let restored = if suspended_before_assignment != u32::MAX {
            unsafe { ResumeThread(HANDLE(thread.handle.as_raw_handle())) }
        } else {
            u32::MAX
        };
        let ran_before_assignment = root.join("started").exists();
        tree.assign(&child).unwrap();
        observer.started(child.id().unwrap()).unwrap();
        let stdout = tokio::spawn(pump(child.stdout.take(), "stdout", observer.clone()));
        let stderr = tokio::spawn(pump(child.stderr.take(), "stderr", observer.clone()));
        std::fs::write(root.join("permit"), b"owned").unwrap();
        let resumed = thread.resume(&child);
        let (_, descendant) = descendant_handles(&root, &observer).await;
        let descendant_pid: u32 = std::fs::read_to_string(root.join("child.pid"))
            .unwrap()
            .parse()
            .unwrap();
        let descendant_owned = tree.contains(descendant_pid).unwrap();
        tree.terminate_and_wait().await.unwrap();
        child.wait().await.unwrap();
        let out = stdout.await.unwrap();
        let err = stderr.await.unwrap();
        assert_exited(&parent);
        assert_exited(&descendant);
        assert_eq!(
            suspended_before_assignment, 1,
            "Child code cannot run before ownership"
        );
        assert_eq!(
            restored, 2,
            "The inspection restores exactly one creation suspension"
        );
        assert!(!ran_before_assignment);
        assert!(resumed.is_ok(), "{resumed:?}");
        assert!(
            descendant_owned,
            "Descendants inherit the already-established Job Object"
        );
        assert!(out.capture.eof && err.capture.eof);
        assert!(out.error.is_none() && err.error.is_none());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[tokio::test]
    async fn dsh_job_process_revoked_during_start_joins_without_executing_child_code() {
        let root = scratch();
        let observer = Arc::new(TestObserver::default());
        observer.revoke_on_started.store(true, Ordering::Release);
        let result = execute_owned(
            request(
                &root,
                "[IO.File]::WriteAllText((Join-Path (Get-Location) 'must-not-exist'),'started')",
            ),
            observer.clone(),
        )
        .await
        .unwrap();
        assert_eq!(result["stop_reason"], "authority_revoked");
        assert_eq!(result["stopped"], true);
        assert_ne!(observer.pid.load(Ordering::Acquire), 0);
        assert_exited(observer.started_process.lock().unwrap().as_ref().unwrap());
        assert!(!root.join("must-not-exist").exists());
        assert!(observer.result.lock().unwrap().is_some());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[tokio::test]
    async fn dsh_job_process_cancelled_before_resume_joins_without_executing_child_code() {
        let root = scratch();
        let observer = Arc::new(TestObserver::default());
        observer.cancel_on_started.store(true, Ordering::Release);
        let result = execute_owned(
            request(
                &root,
                "[IO.File]::WriteAllText((Join-Path (Get-Location) 'must-not-exist'),'started')",
            ),
            observer.clone(),
        )
        .await
        .unwrap();
        assert_eq!(result["stop_reason"], "cancelled");
        assert_eq!(result["stopped"], true);
        assert_ne!(observer.pid.load(Ordering::Acquire), 0);
        assert_exited(observer.started_process.lock().unwrap().as_ref().unwrap());
        assert!(!root.join("must-not-exist").exists());
        assert!(observer.result.lock().unwrap().as_ref().unwrap().1);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[tokio::test]
    async fn dsh_job_process_streams_both_channels_before_exit_and_preserves_cwd() {
        let root = scratch();
        let observer = Arc::new(TestObserver::default());
        let run = tokio::spawn(execute_owned(request(&root, "[IO.File]::WriteAllText((Join-Path (Get-Location) 'cwd.txt'),'captured'); [Console]::Out.Write('out-now'); [Console]::Out.Flush(); [Console]::Error.Write('err-now'); [Console]::Error.Flush(); Start-Sleep -Seconds 1; exit 7"), observer.clone()));
        until(&observer, || {
            has_output(&observer, "stdout", "out-now") && has_output(&observer, "stderr", "err-now")
        })
        .await;
        assert!(
            !run.is_finished(),
            "Both channels stream while the producer is still live"
        );
        assert!(observer.result.lock().unwrap().is_none());
        let result = run.await.unwrap().unwrap();
        assert_eq!(result["exit_code"], 7);
        assert_eq!(result["stdout"], "out-now");
        assert_eq!(result["stderr"], "err-now");
        assert_eq!(result["isError"], true);
        assert!(result.get("stopped").is_none());
        assert_eq!(
            std::fs::read_to_string(root.join("cwd.txt")).unwrap(),
            "captured"
        );
        std::fs::remove_dir_all(root).unwrap();
    }

    #[tokio::test]
    async fn dsh_job_process_preserves_utf8_split_over_each_byte() {
        let observer = Arc::new(TestObserver::default());
        let (mut write, read) = tokio::io::duplex(1);
        let sink = observer.clone();
        let reader = tokio::spawn(pump(Some(read), "stdout", sink));
        let bytes = "café 🦊\n".as_bytes();
        for byte in bytes {
            write.write_all(&[*byte]).await.unwrap();
        }
        write.shutdown().await.unwrap();
        let report = reader.await.unwrap();
        assert!(report.error.is_none());
        assert_eq!(report.capture.summary(), ("café 🦊\n".into(), false, false));
        let streamed: Vec<u8> = observer
            .output
            .lock()
            .unwrap()
            .iter()
            .flat_map(|(_, bytes)| bytes.clone())
            .collect();
        assert_eq!(streamed, bytes);
    }

    #[tokio::test]
    async fn dsh_job_process_drains_large_dual_output_with_bounded_summaries() {
        let root = scratch();
        let observer = Arc::new(TestObserver::default());
        let result = execute_owned(request(&root, "$a=[Text.Encoding]::UTF8.GetBytes(('x'*4096)); $b=[Text.Encoding]::UTF8.GetBytes(('y'*4096)); $o=[Console]::OpenStandardOutput(); $e=[Console]::OpenStandardError(); for($i=0;$i -lt 64;$i++){ $o.Write($a,0,$a.Length); $e.Write($b,0,$b.Length) }; $o.Flush(); $e.Flush()"), observer.clone()).await.unwrap();
        for channel in ["stdout", "stderr"] {
            assert_eq!(result[format!("{channel}_bytes_observed")], 64 * 4096);
            assert_eq!(result[format!("{channel}_truncated")], true);
            assert_eq!(result[format!("{channel}_complete")], true);
            assert_eq!(result[channel].as_str().unwrap().len(), SUMMARY_LIMIT);
        }
        assert_eq!(result["exit_code"], 0);
        assert_eq!(result["isError"], false);
        let streamed = observer.output.lock().unwrap();
        assert!(streamed.iter().all(|(_, bytes)| bytes.len() <= 8192));
        assert_eq!(
            streamed.iter().map(|(_, bytes)| bytes.len()).sum::<usize>(),
            2 * 64 * 4096
        );
        std::fs::remove_dir_all(root).unwrap();
    }

    async fn descendant_handles(
        root: &std::path::Path,
        observer: &TestObserver,
    ) -> (
        std::os::windows::io::OwnedHandle,
        std::os::windows::io::OwnedHandle,
    ) {
        until(observer, || has_output(observer, "stdout", "ready")).await;
        let child: u32 = std::fs::read_to_string(root.join("child.pid"))
            .unwrap()
            .parse()
            .unwrap();
        (
            process_handle(observer.pid.load(Ordering::Acquire)),
            process_handle(child),
        )
    }

    #[tokio::test]
    async fn dsh_job_process_cancellation_joins_root_grandchild_and_readers() {
        let root = scratch();
        let observer = Arc::new(TestObserver::default());
        let run = tokio::spawn(execute_owned(request(&root, DESCENDANT), observer.clone()));
        let (parent, child) = descendant_handles(&root, &observer).await;
        observer.cancelled.store(true, Ordering::Release);
        observer.cancel.notify_waiters();
        let result = run.await.unwrap().unwrap();
        assert_eq!(result["stopped"], true);
        assert_eq!(result["cancelled"], true);
        assert_exited(&parent);
        assert_exited(&child);
        assert!(observer.result.lock().unwrap().as_ref().unwrap().1);
        let count = observer.output.lock().unwrap().len();
        tokio::time::sleep(Duration::from_millis(60)).await;
        assert_eq!(
            count,
            observer.output.lock().unwrap().len(),
            "No output reader survives the joined receipt"
        );
        std::fs::remove_dir_all(root).unwrap();
    }

    #[tokio::test]
    async fn dsh_job_process_dropped_caller_keeps_supervisor_until_descendants_join() {
        let root = scratch();
        let observer = Arc::new(TestObserver::default());
        let run = tokio::spawn(execute_owned(request(&root, DESCENDANT), observer.clone()));
        let (parent, child) = descendant_handles(&root, &observer).await;
        run.abort();
        assert!(run.await.unwrap_err().is_cancelled());
        until(&observer, || observer.result.lock().unwrap().is_some()).await;
        let result = observer.result.lock().unwrap().clone().unwrap();
        assert_eq!(result.0["stop_reason"], "caller_dropped");
        assert_eq!(result.0["stopped"], true);
        assert!(result.1);
        assert_exited(&parent);
        assert_exited(&child);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[tokio::test]
    async fn dsh_job_process_persistence_failure_stops_tree_before_propagating_error() {
        let root = scratch();
        let observer = Arc::new(TestObserver::default());
        let run = tokio::spawn(execute_owned(request(&root, DESCENDANT), observer.clone()));
        let (parent, child) = descendant_handles(&root, &observer).await;
        observer.fail_output.store(true, Ordering::Release);
        assert!(run
            .await
            .unwrap()
            .unwrap_err()
            .contains("output ledger failure"));
        assert_exited(&parent);
        assert_exited(&child);
        let result = observer.result.lock().unwrap().clone().unwrap();
        assert_eq!(result.0["isError"], true);
        assert_eq!(result.0["stopped"], true);
        assert!(
            !result.1,
            "Persistence failure is not mislabeled as user cancellation"
        );
        std::fs::remove_dir_all(root).unwrap();
    }

    #[tokio::test]
    async fn dsh_job_process_silent_authority_revocation_is_polled_and_joined() {
        let root = scratch();
        let observer = Arc::new(TestObserver::default());
        let run = tokio::spawn(execute_owned(
            request(&root, "Start-Sleep -Seconds 60"),
            observer.clone(),
        ));
        until(&observer, || observer.pid.load(Ordering::Acquire) != 0).await;
        let process = process_handle(observer.pid.load(Ordering::Acquire));
        observer.revoked.store(true, Ordering::Release);
        let result = tokio::time::timeout(Duration::from_secs(8), run)
            .await
            .unwrap()
            .unwrap()
            .unwrap();
        assert_eq!(result["stop_reason"], "authority_revoked");
        assert_eq!(result["stopped"], true);
        assert_exited(&process);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[tokio::test]
    async fn dsh_job_process_timeout_is_failure_with_confirmed_stop() {
        let root = scratch();
        let observer = Arc::new(TestObserver::default());
        let mut options = request(&root, "Start-Sleep -Seconds 60");
        options.timeout = Duration::from_millis(150);
        let result = execute_owned(options, observer.clone()).await.unwrap();
        assert_eq!(result["timed_out"], true);
        assert_eq!(result["cancelled"], false);
        assert_eq!(result["stopped"], true);
        assert_eq!(result["isError"], true);
        assert!(observer.result.lock().unwrap().as_ref().unwrap().1);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[tokio::test]
    async fn dsh_job_process_spawn_failure_records_join_without_claiming_a_stop() {
        let root = scratch();
        let observer = Arc::new(TestObserver::default());
        let mut options = request(&root, "");
        options.binary = root
            .join("does-not-exist.exe")
            .to_string_lossy()
            .into_owned();
        let result = execute_owned(options, observer.clone()).await.unwrap();
        assert_eq!(result["stop_reason"], "spawn_error");
        assert_eq!(result["isError"], true);
        assert!(result.get("stopped").is_none());
        assert_eq!(observer.pid.load(Ordering::Acquire), 0);
        assert!(observer.result.lock().unwrap().is_some());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[tokio::test]
    async fn dsh_job_process_cancelled_before_spawn_never_executes_the_binary() {
        let root = scratch();
        let observer = Arc::new(TestObserver::default());
        let options = request(
            &root,
            "[IO.File]::WriteAllText((Join-Path (Get-Location) 'must-not-exist'),'started')",
        );
        let (stop, receiver) = oneshot::channel();
        stop.send(()).unwrap();
        let result = supervise(options, observer.clone(), receiver)
            .await
            .unwrap();
        assert_eq!(result["cancelled"], true);
        assert!(
            result.get("stopped").is_none(),
            "Nothing was spawned or stopped"
        );
        assert_eq!(observer.pid.load(Ordering::Acquire), 0);
        assert!(!root.join("must-not-exist").exists());
        assert!(observer.result.lock().unwrap().is_some());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn dsh_job_process_invalid_bytes_and_partial_codepoints_keep_summary_bounded() {
        let mut invalid = Capture::default();
        invalid.push(&vec![0xff; SUMMARY_LIMIT * 2]);
        invalid.eof = true;
        let (text, truncated, lossy) = invalid.summary();
        assert!(text.len() <= SUMMARY_LIMIT);
        assert!(truncated && lossy);
        let mut partial = Capture::default();
        partial.push(&vec![b'x'; SUMMARY_LIMIT - 1]);
        partial.push("🦊".as_bytes());
        partial.eof = true;
        let (text, truncated, lossy) = partial.summary();
        assert_eq!(text.len(), SUMMARY_LIMIT - 1);
        assert!(!text.contains('\u{fffd}'));
        assert!(truncated && !lossy);
        let incomplete = Capture {
            bytes: vec![0xf0, 0x9f],
            observed: 2,
            eof: true,
        };
        assert!(
            incomplete.summary().2,
            "A genuinely malformed final sequence is explicitly lossy"
        );
    }
}
