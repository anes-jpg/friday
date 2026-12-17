//! One owned, suspended-start Node process with no shell or user module input.
//! Pure planner code is trusted, pinned code; Job Objects bound resource use,
//! not a claim of a hostile-code filesystem/network sandbox.
use super::{
    resources::VerifiedPlannerRuntime, PlannerControl, PlannerHostError, INPUT_LIMIT, OUTPUT_LIMIT,
};
use std::{process::Stdio, sync::Arc, time::Duration};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWriteExt};

const STDERR_LIMIT: usize = 8192;
const MEMORY_LIMIT: usize = 256 * 1024 * 1024;

struct PipeReport {
    bytes: Vec<u8>,
    error: Option<PlannerHostError>,
}
async fn pump(
    pipe: Option<impl AsyncRead + Unpin>,
    limit: usize,
    require_empty: bool,
) -> PipeReport {
    let Some(mut pipe) = pipe else {
        return PipeReport {
            bytes: Vec::new(),
            error: Some(PlannerHostError::Transport),
        };
    };
    let mut bytes = Vec::new();
    let mut chunk = [0_u8; 8192];
    loop {
        match pipe.read(&mut chunk).await {
            Ok(0) => return PipeReport { bytes, error: None },
            Ok(count) => {
                if count > limit.saturating_sub(bytes.len()) {
                    return PipeReport {
                        bytes,
                        error: Some(PlannerHostError::Protocol),
                    };
                }
                bytes.extend_from_slice(&chunk[..count]);
                if require_empty {
                    return PipeReport {
                        bytes,
                        error: Some(PlannerHostError::Protocol),
                    };
                }
            }
            Err(_) => {
                return PipeReport {
                    bytes,
                    error: Some(PlannerHostError::Transport),
                }
            }
        }
    }
}
async fn write_input(
    pipe: Option<tokio::process::ChildStdin>,
    bytes: &[u8],
) -> Result<(), PlannerHostError> {
    let mut pipe = pipe.ok_or(PlannerHostError::Transport)?;
    pipe.write_all(bytes)
        .await
        .map_err(|_| PlannerHostError::Transport)?;
    pipe.shutdown()
        .await
        .map_err(|_| PlannerHostError::Transport)
}

pub(super) async fn run(
    runtime: Arc<VerifiedPlannerRuntime>,
    bytes: Vec<u8>,
    control: Arc<PlannerControl>,
    startup_deadline: tokio::time::Instant,
    deadline: tokio::time::Instant,
) -> Result<Vec<u8>, PlannerHostError> {
    use windows::Win32::System::Threading::{CREATE_NO_WINDOW, CREATE_SUSPENDED};
    control.check()?;
    if bytes.len() > INPUT_LIMIT {
        return Err(PlannerHostError::Protocol);
    }
    if tokio::time::Instant::now() >= startup_deadline {
        return Err(PlannerHostError::Timeout);
    }
    let tree = crate::better_tstack::ProcessTree::new_with_limits(MEMORY_LIMIT, MEMORY_LIMIT, 1)
        .map_err(|_| PlannerHostError::Transport)?;
    let entry = crate::better_tstack::command_path(&runtime.entry)
        .map_err(|_| PlannerHostError::Integrity)?;
    let cwd = crate::better_tstack::command_path(&runtime.root)
        .map_err(|_| PlannerHostError::Integrity)?;
    let system_root = crate::better_tstack::command_path(&runtime.system_root)
        .map_err(|_| PlannerHostError::Integrity)?;
    let mut command = tokio::process::Command::new(&runtime.node);
    command
        .env_clear()
        .env("SystemRoot", &system_root)
        .env("WINDIR", &system_root)
        .env("TZ", "UTC")
        .current_dir(cwd)
        .arg("--max-old-space-size=96")
        .arg(entry)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .creation_flags(CREATE_NO_WINDOW.0 | CREATE_SUSPENDED.0)
        .kill_on_drop(true);
    control.check()?;
    let mut child = command.spawn().map_err(|_| PlannerHostError::Transport)?;
    // No byte of planner JS has executed. All subsequent errors own cleanup,
    // including a child that failed assignment and is outside the Job Object.
    let mut failure = tree
        .assign(&child)
        .err()
        .map(|_| PlannerHostError::Transport);
    let suspended = if failure.is_none() {
        match SuspendedThread::capture(&child) {
            Ok(thread) => Some(thread),
            Err(_) => {
                failure = Some(PlannerHostError::Transport);
                None
            }
        }
    } else {
        None
    };
    if failure.is_none() {
        failure = control.check().err();
        if tokio::time::Instant::now() >= startup_deadline {
            failure = Some(PlannerHostError::Timeout);
        }
    }
    if failure.is_none() {
        failure = match suspended {
            Some(thread) => thread
                .resume(&child)
                .err()
                .map(|_| PlannerHostError::Transport),
            None => Some(PlannerHostError::Transport),
        };
    }
    let input = write_input(child.stdin.take(), &bytes);
    let stdout = pump(child.stdout.take(), OUTPUT_LIMIT, false);
    let stderr = pump(child.stderr.take(), STDERR_LIMIT, true);
    tokio::pin!(input, stdout, stderr);
    let mut input_report = None;
    let mut out_report: Option<PipeReport> = None;
    let mut err_report: Option<PipeReport> = None;
    let mut exit = None;
    let mut poll = tokio::time::interval(Duration::from_millis(25));
    if failure.is_none() {
        loop {
            tokio::select! {
                biased;
                _ = control.signal.notified() => { if let Err(error) = control.check() { failure = Some(error); break; } }
                _ = tokio::time::sleep_until(deadline) => { failure = Some(PlannerHostError::Timeout); break; }
                _ = tokio::time::sleep_until(startup_deadline), if input_report.is_none() => { failure = Some(PlannerHostError::Timeout); break; }
                _ = poll.tick() => { if let Err(error) = control.check() { failure = Some(error); break; } }
                report = &mut input, if input_report.is_none() => {
                    if let Err(error) = &report { failure = Some(error.clone()); }
                    input_report = Some(report);
                    if failure.is_some() { break; }
                }
                report = &mut stdout, if out_report.is_none() => {
                    if let Some(error) = &report.error { failure = Some(error.clone()); }
                    out_report = Some(report);
                    if failure.is_some() { break; }
                }
                report = &mut stderr, if err_report.is_none() => {
                    if let Some(error) = &report.error { failure = Some(error.clone()); }
                    // Acceptance requires empty stderr; reject promptly even
                    // if the process continues after writing a diagnostic.
                    if !report.bytes.is_empty() { failure = Some(PlannerHostError::Protocol); }
                    err_report = Some(report);
                    if failure.is_some() { break; }
                }
                status = child.wait() => { exit = Some(status); break; }
            }
        }
    }
    if failure.is_some() {
        let _ = child.start_kill();
    }
    let collect = async {
        let child_status = settle_child(&mut child, exit);
        let input = async {
            match input_report {
                Some(report) => report,
                None => input.await,
            }
        };
        let stdout = async {
            match out_report {
                Some(report) => report,
                None => stdout.await,
            }
        };
        let stderr = async {
            match err_report {
                Some(report) => report,
                None => stderr.await,
            }
        };
        tokio::join!(child_status, input, stdout, stderr)
    };
    // All pipe futures keep running during settlement. Retain the gate and
    // resource reservations until exact child and tree signals prove exit.
    let (tree_error, ((status, child_error), input, stdout, stderr)) =
        tokio::join!(settle_tree(&tree), collect);
    let settled = status.map_err(|_| PlannerHostError::Transport);
    if let Some(error) = failure {
        return Err(error);
    }
    if tree_error.is_some() || child_error.is_some() {
        return Err(PlannerHostError::Transport);
    }
    input?;
    if let Some(error) = stdout.error.or(stderr.error) {
        return Err(error);
    }
    if !settled?.success() || !stderr.bytes.is_empty() {
        return Err(PlannerHostError::Transport);
    }
    control.check()?;
    if tokio::time::Instant::now() >= deadline {
        return Err(PlannerHostError::Timeout);
    }
    // `runtime` stays in scope until after all joins, including its immutable
    // file and ancestor handles. Success never escapes while a child is live.
    Ok(stdout.bytes)
}

// Narrow private ownership/settlement copies from dsh_job_process.
/// Retain ownership and the supervisor while Windows still cannot prove the
/// exact job and retained handles settled. A timeout/error is not settlement.
async fn settle_tree(tree: &crate::better_tstack::ProcessTree) -> Option<String> {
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
async fn settle_child(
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
struct SuspendedThread {
    handle: std::os::windows::io::OwnedHandle,
    pid: u32,
}

impl SuspendedThread {
    fn capture(child: &tokio::process::Child) -> Result<Self, String> {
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

    fn resume(self, child: &tokio::process::Child) -> Result<(), String> {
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

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn bounded_pipe_preserves_split_utf8_and_rejects_overflow() {
        let (mut writer, reader) = tokio::io::duplex(32);
        let producer = async move {
            writer.write_all(&[0xf0, 0x9f]).await.expect("first half");
            tokio::task::yield_now().await;
            writer.write_all(&[0x98, 0x80]).await.expect("second half");
            writer.shutdown().await.expect("pipe EOF");
        };
        let (_, report) = tokio::join!(producer, pump(Some(reader), 4, false));
        assert!(report.error.is_none());
        assert_eq!(
            std::str::from_utf8(&report.bytes).expect("whole UTF-8"),
            "😀"
        );
        let (mut writer, reader) = tokio::io::duplex(32);
        writer.write_all(b"12345").await.expect("overrun");
        let report = pump(Some(reader), 4, false).await;
        assert_eq!(report.error, Some(PlannerHostError::Protocol));
        assert!(report.bytes.len() <= 4);
    }
    #[tokio::test]
    async fn stderr_is_refused_on_first_byte_without_waiting_for_eof() {
        let (mut writer, reader) = tokio::io::duplex(32);
        writer.write_all(b"warning").await.expect("stderr");
        let report = tokio::time::timeout(
            Duration::from_millis(100),
            pump(Some(reader), STDERR_LIMIT, true),
        )
        .await
        .expect("immediate stderr refusal");
        assert_eq!(report.error, Some(PlannerHostError::Protocol));
        assert_eq!(report.bytes, b"warning");
    }
    #[tokio::test]
    #[ignore = "requires existing exact cached Node; exercises real producer cancellation and limits"]
    async fn pinned_owned_process_rejects_hang_overflow_stderr_and_bad_exit_after_join() {
        let root =
            std::env::temp_dir().join(format!("friday-planner-process-{}", uuid::Uuid::now_v7()));
        std::fs::create_dir(&root).expect("unique fixture root");
        let entry = root.join("fixture.mjs");
        let roots = super::super::tests::pinned_roots();
        for (source, expected) in [
            ("process.stdin.resume(); process.stdin.on('end',()=>{process.stdout.write('ok\\n');});", None),
            ("process.stdin.resume(); process.stdin.on('end',()=>{process.stdout.write('ok\\n'); process.exitCode=2;});", Some(PlannerHostError::Transport)),
            ("process.stdin.resume(); process.stdin.on('end',()=>{process.stdout.write('x'.repeat(262145));});", Some(PlannerHostError::Protocol)),
            ("process.stderr.write('warning');setInterval(()=>{},1000);", Some(PlannerHostError::Protocol)),
            ("setInterval(()=>{},1000);", Some(PlannerHostError::Timeout)),
        ] {
            std::fs::write(&entry, source).expect("synthetic producer");
            let control = Arc::new(PlannerControl::new());
            let runtime = super::super::resources::fixture_runtime(&roots, &root, &entry, &control).expect("pinned test runtime");
            let now = tokio::time::Instant::now();
            let result = run(Arc::new(runtime), b"{}".to_vec(), control, now+Duration::from_secs(2), now+Duration::from_millis(700)).await;
            match expected { Some(error) => assert_eq!(result, Err(error)), None => assert_eq!(result, Ok(b"ok\n".to_vec())) }
            // A successful write after return proves the exact test script's
            // immutable reservation has been released after the joined run.
            std::fs::write(&entry, "// joined").expect("producer resources released");
        }
        std::fs::write(&entry, "setInterval(()=>{},1000);").expect("cancel fixture");
        let control = Arc::new(PlannerControl::new());
        let runtime = super::super::resources::fixture_runtime(&roots, &root, &entry, &control)
            .expect("pinned cancel runtime");
        let stop = control.clone();
        let now = tokio::time::Instant::now();
        let producer = run(
            Arc::new(runtime),
            b"{}".to_vec(),
            control,
            now + Duration::from_secs(2),
            now + Duration::from_secs(5),
        );
        let cancel = async {
            tokio::time::sleep(Duration::from_millis(100)).await;
            stop.cancel();
        };
        let (result, ()) = tokio::join!(producer, cancel);
        assert_eq!(result, Err(PlannerHostError::Cancelled));
        std::fs::remove_dir_all(root).expect("joined fixture directory cleanup");
    }
}
