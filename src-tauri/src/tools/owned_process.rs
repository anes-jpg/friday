//! Retained ownership for finite native processes. Dropping a tool invocation
//! cancels its waiter, not the supervisor responsible for joining the tree.
//! Callers supply a fixed stdin gate: reviewed input is released only after
//! native process ownership and cancellation checks have been established.

use crate::agent::runs::RunContext;
use crate::dsh_host_actions::foreground::{process_admission, ForegroundWork};
use std::io::Write;
use std::path::PathBuf;
use std::process::{ExitStatus, Stdio};
use std::sync::Arc;
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWriteExt};
use tokio::process::Command;
use tokio::sync::{oneshot, watch};
use tokio::task::JoinHandle;

/// A private reviewed source file stays immutable and reloadable by Python
/// multiprocessing until the retained process tree has actually joined.
pub(crate) struct InputFile {
    path: PathBuf,
    file: Option<std::fs::File>,
}

impl InputFile {
    pub(crate) fn create(path: PathBuf, bytes: &[u8]) -> Result<Self, String> {
        let mut options = std::fs::OpenOptions::new();
        options.create_new(true).read(true).write(true);
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            // Children may read/reload main; no writer or rename may replace it.
            options.share_mode(1);
        }
        let file = options.open(&path).map_err(|error| error.to_string())?;
        let mut source = Self {
            path,
            file: Some(file),
        };
        let file = source
            .file
            .as_mut()
            .ok_or("The reviewed source file is unavailable")?;
        file.write_all(bytes).map_err(|error| error.to_string())?;
        file.flush().map_err(|error| error.to_string())?;
        Ok(source)
    }

    pub(crate) fn path(&self) -> &std::path::Path {
        &self.path
    }
}

impl Drop for InputFile {
    fn drop(&mut self) {
        drop(self.file.take());
        if let Err(error) = std::fs::remove_file(&self.path) {
            tracing::warn!("Could not remove a private reviewed source file: {error}");
        }
    }
}

pub(crate) struct Request {
    pub command: Command,
    pub input: Vec<u8>,
    pub stdout_path: PathBuf,
    pub stderr_path: PathBuf,
    pub output_limit: usize,
    pub timeout: Duration,
    pub context: Option<Arc<RunContext>>,
    pub cancellation: Option<watch::Receiver<bool>>,
    pub label: String,
    pub input_file: Option<InputFile>,
}

#[derive(Debug)]
pub(crate) struct Captured {
    pub text: String,
    pub truncated: bool,
}

#[derive(Debug)]
pub(crate) struct Output {
    pub status: ExitStatus,
    pub stdout: Captured,
    pub stderr: Captured,
}

type Reply = oneshot::Sender<Result<Output, String>>;
type Reader = JoinHandle<Result<Captured, String>>;

#[derive(Default)]
struct Hooks {
    #[cfg(all(test, windows))]
    before_resume: Option<Barrier>,
    #[cfg(all(test, windows))]
    before_release: Option<Barrier>,
    #[cfg(all(test, windows))]
    before_cleanup: Option<Barrier>,
}

#[cfg(all(test, windows))]
struct Barrier {
    arrived: oneshot::Sender<u32>,
    release: oneshot::Receiver<()>,
}

#[cfg(all(test, windows))]
async fn barrier(hook: &mut Option<Barrier>, pid: u32) -> Result<(), String> {
    if let Some(hook) = hook.take() {
        let _ = hook.arrived.send(pid);
        hook.release
            .await
            .map_err(|_| "Process fixture barrier was dropped".to_string())?;
    }
    Ok(())
}

pub(crate) async fn run(request: Request) -> Result<Output, String> {
    run_with_hooks(request, Hooks::default()).await
}

async fn run_with_hooks(request: Request, hooks: Hooks) -> Result<Output, String> {
    if request.output_limit == 0 || request.output_limit > 1_000_000 {
        return Err("Process output limit is outside the supported bounds".into());
    }
    let work = match request.context.as_ref() {
        Some(context) => process_admission(context)?,
        None => None,
    };
    let (reply, result) = oneshot::channel();
    // No await separates registration and transfer to the retained supervisor.
    // A panic/abort leaves its exact foreground obligation unconfirmed.
    tokio::spawn(supervise(request, work, reply, hooks));
    result.await.map_err(|_| {
        "The process supervisor ended without confirming cleanup; its outcome is unconfirmed"
            .to_string()
    })?
}

fn requested(request: &Request, work: Option<&ForegroundWork>, reply: &Reply) -> bool {
    reply.is_closed()
        || request
            .context
            .as_ref()
            .is_some_and(|context| context.check().is_err())
        || request
            .cancellation
            .as_ref()
            .is_some_and(|cancel| *cancel.borrow())
        || work.is_some_and(ForegroundWork::is_cancelled)
}

async fn next_change(
    receiver: &mut Option<watch::Receiver<bool>>,
) -> Result<(), watch::error::RecvError> {
    match receiver {
        Some(receiver) => receiver.changed().await,
        None => std::future::pending().await,
    }
}

async fn cancelled(
    context: Option<&RunContext>,
    control: &mut Option<watch::Receiver<bool>>,
    host: &mut Option<watch::Receiver<bool>>,
    reply: &mut Reply,
) {
    loop {
        if context.is_some_and(|context| context.check().is_err())
            || control.as_ref().is_some_and(|cancel| *cancel.borrow())
            || host.as_ref().is_some_and(|cancel| *cancel.borrow())
            || reply.is_closed()
        {
            return;
        }
        tokio::select! {
            biased;
            _ = reply.closed() => return,
            changed = next_change(control) => if changed.is_err() { *control = None; },
            changed = next_change(host) => if changed.is_err() { *host = None; },
            // RunContext's Notify may already have been consumed by its caller.
            // The retained AtomicBool remains authoritative while work exists.
            _ = tokio::time::sleep(Duration::from_millis(20)) => {},
        }
    }
}

async fn capture(
    mut pipe: impl AsyncRead + Unpin,
    path: PathBuf,
    limit: usize,
) -> Result<Captured, String> {
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
        .map_err(|error| error.to_string())?;
    let mut output = Vec::new();
    let mut truncated = false;
    let mut buffer = [0; 8192];
    loop {
        let count = pipe
            .read(&mut buffer)
            .await
            .map_err(|error| error.to_string())?;
        if count == 0 {
            return Ok(Captured {
                text: String::from_utf8_lossy(&output).into_owned(),
                truncated,
            });
        }
        let keep = count.min(limit.saturating_sub(output.len()));
        truncated |= keep < count;
        if keep != 0 {
            file.write_all(&buffer[..keep])
                .map_err(|error| error.to_string())?;
            output.extend_from_slice(&buffer[..keep]);
        }
    }
}

async fn join_reader(reader: Option<Reader>, grace: Duration) -> Result<Captured, String> {
    let mut reader = reader.ok_or("An owned process output pipe is unavailable")?;
    match tokio::time::timeout(grace, &mut reader).await {
        Ok(Ok(output)) => output,
        Ok(Err(error)) => Err(format!("Process output reader failed: {error}")),
        Err(_) => {
            reader.abort();
            // Aborting is not a join. Keep the same handle even if a blocking
            // file operation prevents immediate task cancellation.
            let _ = reader.await;
            Err("Process output reader timed out during cleanup".into())
        }
    }
}

fn admit<T>(
    work: Option<&ForegroundWork>,
    operation: impl FnOnce() -> Result<T, String>,
) -> Result<T, String> {
    match work {
        Some(work) => work.with_spawn_admission(operation),
        None => operation(),
    }
}

async fn execute(
    request: &mut Request,
    work: Option<&ForegroundWork>,
    reply: &mut Reply,
    _hooks: &mut Hooks,
) -> Result<Output, String> {
    if requested(request, work, reply) {
        return Err(format!("{} was cancelled before execution", request.label));
    }
    #[cfg(not(windows))]
    if work.is_some() {
        return Err("Harness process-tree supervision requires the Windows desktop runtime".into());
    }
    #[cfg(windows)]
    let tree = crate::better_tstack::ProcessTree::new()?;
    request
        .command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    #[cfg(windows)]
    request.command.creation_flags(
        windows::Win32::System::Threading::CREATE_NO_WINDOW.0
            | windows::Win32::System::Threading::CREATE_SUSPENDED.0,
    );
    let mut child = admit(work, || {
        request
            .command
            .spawn()
            .map_err(|error| format!("Cannot start {}: {error}", request.label))
    })?;
    let mut startup_error = None;
    #[cfg(windows)]
    let suspended = match tree
        .assign(&child)
        .and_then(|()| crate::dsh_job_process::SuspendedThread::capture(&child))
    {
        Ok(thread) => Some(thread),
        Err(error) => {
            startup_error = Some(error);
            None
        }
    };
    // This owner, not the cancelable operation below, owns stdin. Dropping a
    // write future must not deliver EOF and run already-buffered reviewed code.
    let mut input = child.stdin.take();
    let stdout = child.stdout.take().map(|pipe| {
        tokio::spawn(capture(
            pipe,
            request.stdout_path.clone(),
            request.output_limit,
        ))
    });
    let stderr = child.stderr.take().map(|pipe| {
        tokio::spawn(capture(
            pipe,
            request.stderr_path.clone(),
            request.output_limit,
        ))
    });
    if input.is_none() || stdout.is_none() || stderr.is_none() {
        startup_error.get_or_insert("An owned process pipe is unavailable".into());
    }
    let mut host = work.map(ForegroundWork::cancellation);
    let control = request.cancellation.clone();
    let context = request.context.clone();
    let label = request.label.clone();
    let check_release = || {
        if context
            .as_ref()
            .is_some_and(|context| context.check().is_err())
            || control.as_ref().is_some_and(|cancel| *cancel.borrow())
            || work.is_some_and(ForegroundWork::is_cancelled)
        {
            Err(format!("{label} was cancelled before input release"))
        } else {
            Ok(())
        }
    };
    let status = if let Some(error) = startup_error {
        Err(error)
    } else {
        let operation = async {
            #[cfg(all(test, windows))]
            barrier(
                &mut _hooks.before_resume,
                child.id().ok_or("Missing owned process ID")?,
            )
            .await?;
            // Startup hooks/preloads cannot run before Job assignment. Resume
            // and normal EOF release are both fenced by Stop's admission lock.
            #[cfg(windows)]
            admit(work, || {
                check_release()?;
                suspended
                    .ok_or("The suspended process thread is unavailable")?
                    .resume(&child)
            })?;
            input
                .as_mut()
                .ok_or("The owned input pipe is unavailable")?
                .write_all(&request.input)
                .await
                .map_err(|error| error.to_string())?;
            #[cfg(all(test, windows))]
            barrier(
                &mut _hooks.before_release,
                child.id().ok_or("Missing owned process ID")?,
            )
            .await?;
            admit(work, || {
                check_release()?;
                // Closing this owned handle is the gate commit. No await or
                // asynchronous shutdown may slip between admission and EOF.
                drop(input.take());
                Ok(())
            })?;
            child.wait().await.map_err(|error| error.to_string())
        };
        tokio::select! {
            biased;
            _ = cancelled(context.as_deref(), &mut request.cancellation, &mut host, reply) => Err(format!("{label} was cancelled")),
            result = tokio::time::timeout(request.timeout, operation) => result.unwrap_or_else(|_| Err(format!("{label} timed out after {} seconds", request.timeout.as_secs()))),
        }
    };
    #[cfg(all(test, windows))]
    let status = match barrier(&mut _hooks.before_cleanup, child.id().unwrap_or(0)).await {
        Ok(()) => status,
        Err(error) => Err(error),
    };
    // Always retain the exact tree and direct Child through every cleanup
    // retry, even after a successful parent exit or a failed Job assignment.
    #[cfg(windows)]
    let (tree_error, (child_status, child_error)) = tokio::join!(
        crate::dsh_job_process::settle_tree(&tree),
        crate::dsh_job_process::settle_child(
            &mut child,
            status.as_ref().ok().map(|status| Ok(*status)),
        ),
    );
    #[cfg(not(windows))]
    let (tree_error, child_status, child_error) = {
        let status: std::io::Result<ExitStatus> = loop {
            let _ = child.start_kill();
            match tokio::time::timeout(Duration::from_secs(5), child.wait()).await {
                Ok(Ok(status)) => break Ok(status),
                _ => tokio::time::sleep(Duration::from_millis(100)).await,
            }
        };
        (None::<String>, status, None::<String>)
    };
    // Cancellation/error never closes stdin before exact termination proof.
    drop(input);
    let (stdout, stderr) = tokio::join!(
        join_reader(stdout, Duration::from_secs(5)),
        join_reader(stderr, Duration::from_secs(5)),
    );
    if let Some(error) = tree_error.or(child_error) {
        return Err(format!("Process cleanup required recovery: {error}"));
    }
    child_status.map_err(|error| error.to_string())?;
    Ok(Output {
        status: status?,
        stdout: stdout?,
        stderr: stderr?,
    })
}

async fn supervise(
    mut request: Request,
    work: Option<ForegroundWork>,
    mut reply: Reply,
    mut hooks: Hooks,
) {
    let mut result = execute(&mut request, work.as_ref(), &mut reply, &mut hooks).await;
    // Includes spawned main-module reloaders; a dropped caller never removes
    // its source while those processes are still alive.
    drop(request.input_file.take());
    if let Some(work) = work {
        // execute cannot return from a post-spawn path until the exact tree,
        // child and readers have joined. Panic/abort still fail closed in Drop.
        if let Err(error) = work.finish() {
            result = Err(error);
        }
    }
    let _ = reply.send(result);
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use std::os::windows::fs::OpenOptionsExt;
    use std::os::windows::io::{AsRawHandle, FromRawHandle};
    use windows::Win32::{
        Foundation::{HANDLE, WAIT_OBJECT_0},
        System::Threading::{OpenProcess, WaitForSingleObject, PROCESS_SYNCHRONIZE},
    };

    fn request(
        root: &std::path::Path,
        input: String,
        cancellation: Option<watch::Receiver<bool>>,
    ) -> Request {
        let shell = PathBuf::from(std::env::var_os("SystemRoot").unwrap())
            .join("System32/WindowsPowerShell/v1.0/powershell.exe");
        let mut command = Command::new(shell);
        command.args(["-NoProfile", "-NonInteractive", "-Command", "[Console]::InputEncoding=[Text.UTF8Encoding]::new($false); $text=[Console]::In.ReadToEnd(); & ([ScriptBlock]::Create($text))"])
            .current_dir(root).creation_flags(0x08000000);
        Request {
            command,
            input: input.into_bytes(),
            stdout_path: root.join("stdout.log"),
            stderr_path: root.join("stderr.log"),
            output_limit: 128_000,
            timeout: Duration::from_secs(30),
            context: None,
            cancellation,
            label: "Owned process fixture".into(),
            input_file: None,
        }
    }

    #[tokio::test]
    async fn owned_process_pre_cancel_does_not_release_reviewed_input() {
        let root =
            std::env::temp_dir().join(format!("friday-owned-cancel-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&root).unwrap();
        let (_cancel, control) = watch::channel(true);
        let result = run(request(
            &root,
            "[IO.File]::WriteAllText('should-not-run.txt','bad')".into(),
            Some(control),
        ))
        .await;
        assert!(result.err().unwrap().contains("cancelled before execution"));
        assert!(!root.join("should-not-run.txt").exists());
        std::fs::remove_dir_all(root).unwrap();
    }

    fn retained_process(pid: u32) -> std::os::windows::io::OwnedHandle {
        let raw = unsafe { OpenProcess(PROCESS_SYNCHRONIZE, false, pid) }.unwrap();
        unsafe { std::os::windows::io::OwnedHandle::from_raw_handle(raw.0) }
    }

    fn signaled(process: &std::os::windows::io::OwnedHandle) -> bool {
        (unsafe { WaitForSingleObject(HANDLE(process.as_raw_handle()), 0) }) == WAIT_OBJECT_0
    }

    fn fixture_barrier() -> (Barrier, oneshot::Receiver<u32>, oneshot::Sender<()>) {
        let (arrived, arrival) = oneshot::channel();
        let (release, released) = oneshot::channel();
        (
            Barrier {
                arrived,
                release: released,
            },
            arrival,
            release,
        )
    }

    #[tokio::test]
    async fn owned_process_full_payload_cancel_before_eof_never_executes() {
        let root = std::env::temp_dir().join(format!("friday-owned-eof-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&root).unwrap();
        let (cancel, control) = watch::channel(false);
        let (before_release, arrived, release) = fixture_barrier();
        let (before_cleanup, cleanup_arrived, cleanup_release) = fixture_barrier();
        let mut job = request(
            &root,
            "[IO.File]::WriteAllText('must-not-execute.txt','bad')".into(),
            Some(control),
        );
        let shell = PathBuf::from(std::env::var_os("SystemRoot").unwrap())
            .join("System32/WindowsPowerShell/v1.0/powershell.exe");
        job.command = Command::new(shell);
        job.command.args(["-NoProfile", "-NonInteractive", "-Command",
            "[IO.File]::WriteAllText('gate-ready.txt','ready'); [Console]::InputEncoding=[Text.UTF8Encoding]::new($false); $text=[Console]::In.ReadToEnd(); & ([ScriptBlock]::Create($text))"])
            .current_dir(&root);
        let waiter = tokio::spawn(run_with_hooks(
            job,
            Hooks {
                before_release: Some(before_release),
                before_cleanup: Some(before_cleanup),
                ..Default::default()
            },
        ));
        let pid = tokio::time::timeout(Duration::from_secs(10), arrived)
            .await
            .unwrap()
            .unwrap();
        let process = retained_process(pid);
        tokio::time::timeout(Duration::from_secs(10), async {
            while !root.join("gate-ready.txt").exists() {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .expect("The actual PowerShell gate is ready to observe EOF");
        assert!(!root.join("must-not-execute.txt").exists());
        cancel.send_replace(true);
        assert_eq!(
            tokio::time::timeout(Duration::from_secs(5), cleanup_arrived)
                .await
                .unwrap()
                .unwrap(),
            pid
        );
        assert!(
            !signaled(&process),
            "Hold the exact live process before cleanup"
        );
        let unexpected_execution = tokio::time::timeout(Duration::from_millis(250), async {
            while !root.join("must-not-execute.txt").exists() {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await;
        assert!(
            unexpected_execution.is_err(),
            "Cancellation must keep EOF closed even while termination has not begun"
        );
        cleanup_release.send(()).unwrap();
        let result = tokio::time::timeout(Duration::from_secs(15), waiter)
            .await
            .unwrap()
            .unwrap();
        assert!(result.unwrap_err().contains("cancelled"));
        assert!(signaled(&process));
        assert!(
            !root.join("must-not-execute.txt").exists(),
            "A completely buffered script must never run when cancellation drops its write future"
        );
        drop(release);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[tokio::test]
    async fn owned_process_full_payload_timeout_before_eof_never_executes() {
        let root =
            std::env::temp_dir().join(format!("friday-owned-eof-timeout-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&root).unwrap();
        let (before_release, arrived, release) = fixture_barrier();
        let mut job = request(
            &root,
            "[IO.File]::WriteAllText('must-not-execute.txt','bad')".into(),
            None,
        );
        job.timeout = Duration::from_secs(2);
        let waiter = tokio::spawn(run_with_hooks(
            job,
            Hooks {
                before_release: Some(before_release),
                ..Default::default()
            },
        ));
        let pid = tokio::time::timeout(Duration::from_secs(5), arrived)
            .await
            .unwrap()
            .unwrap();
        let process = retained_process(pid);
        let result = tokio::time::timeout(Duration::from_secs(15), waiter)
            .await
            .unwrap()
            .unwrap();
        assert!(result.unwrap_err().contains("timed out"));
        assert!(signaled(&process));
        assert!(!root.join("must-not-execute.txt").exists());
        drop(release);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[tokio::test]
    async fn owned_process_dropped_waiter_before_eof_never_executes() {
        let root =
            std::env::temp_dir().join(format!("friday-owned-eof-drop-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&root).unwrap();
        let (before_release, arrived, release) = fixture_barrier();
        let waiter = tokio::spawn(run_with_hooks(
            request(
                &root,
                "[IO.File]::WriteAllText('must-not-execute.txt','bad')".into(),
                None,
            ),
            Hooks {
                before_release: Some(before_release),
                ..Default::default()
            },
        ));
        let pid = tokio::time::timeout(Duration::from_secs(10), arrived)
            .await
            .unwrap()
            .unwrap();
        let process = retained_process(pid);
        waiter.abort();
        assert!(waiter.await.unwrap_err().is_cancelled());
        tokio::time::timeout(Duration::from_secs(15), async {
            loop {
                let readers_closed = ["stdout.log", "stderr.log"].iter().all(|name| {
                    std::fs::OpenOptions::new()
                        .read(true)
                        .write(true)
                        .share_mode(0)
                        .open(root.join(name))
                        .is_ok()
                });
                if signaled(&process) && readers_closed {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        })
        .await
        .expect("The owner keeps stdin, Child and readers through cancellation");
        assert!(!root.join("must-not-execute.txt").exists());
        drop(release);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[tokio::test]
    async fn owned_process_cancel_before_resume_prevents_startup_code() {
        let root =
            std::env::temp_dir().join(format!("friday-owned-suspended-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&root).unwrap();
        let (cancel, control) = watch::channel(false);
        let (before_resume, arrived, release) = fixture_barrier();
        let mut job = request(&root, String::new(), Some(control));
        let shell = PathBuf::from(std::env::var_os("SystemRoot").unwrap())
            .join("System32/WindowsPowerShell/v1.0/powershell.exe");
        job.command = Command::new(shell);
        job.command
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                "[IO.File]::WriteAllText('startup-ran.txt','bad'); [Console]::In.ReadToEnd()",
            ])
            .current_dir(&root);
        let waiter = tokio::spawn(run_with_hooks(
            job,
            Hooks {
                before_resume: Some(before_resume),
                ..Default::default()
            },
        ));
        let pid = tokio::time::timeout(Duration::from_secs(10), arrived)
            .await
            .unwrap()
            .unwrap();
        let process = retained_process(pid);
        assert!(!root.join("startup-ran.txt").exists());
        cancel.send_replace(true);
        let result = tokio::time::timeout(Duration::from_secs(15), waiter)
            .await
            .unwrap()
            .unwrap();
        assert!(result.unwrap_err().contains("cancelled"));
        assert!(signaled(&process));
        assert!(
            !root.join("startup-ran.txt").exists(),
            "No startup code may execute before the owned suspended thread is admitted"
        );
        drop(release);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[tokio::test]
    async fn owned_process_reader_timeout_retains_the_exact_handle_until_join() {
        let (started, starting) = oneshot::channel();
        let (release, released) = std::sync::mpsc::channel();
        let reader: Reader = tokio::task::spawn_blocking(move || {
            let _ = started.send(());
            released.recv().unwrap();
            Ok(Captured {
                text: String::new(),
                truncated: false,
            })
        });
        starting.await.unwrap();
        let mut joining = tokio::spawn(join_reader(Some(reader), Duration::from_millis(1)));
        assert!(
            tokio::time::timeout(Duration::from_millis(40), &mut joining)
                .await
                .is_err(),
            "Aborting a running blocking task is not join evidence"
        );
        release.send(()).unwrap();
        let result = tokio::time::timeout(Duration::from_secs(1), joining)
            .await
            .unwrap()
            .unwrap();
        assert!(result.unwrap_err().contains("timed out during cleanup"));
    }

    #[tokio::test]
    #[ignore = "requires the existing configured local Python interpreter; never installs"]
    async fn owned_process_python_gate_uses_actual_main_module_and_pickle() {
        let runtime = crate::voice::discovery::python_runtime().expect("existing Python runtime");
        let root =
            std::env::temp_dir().join(format!("friday-owned-python-main-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&root).unwrap();
        let mut job = request(&root, "import __main__, pickle\nvalue = 7\nclass Example:\n    pass\nif __name__ == '__main__':\n    assert __main__.value == value\n    assert isinstance(pickle.loads(pickle.dumps(Example())), Example)\n    print('actual-main-module-ok')\n".into(), None);
        job.command = Command::new(runtime);
        job.input.extend_from_slice(b"\nimport multiprocessing\n\ndef worker(queue):\n    queue.put('spawn-worker-ok')\n\nif __name__ == '__main__':\n    ctx = multiprocessing.get_context('spawn')\n    queue = ctx.Queue()\n    child = ctx.Process(target=worker, args=(queue,))\n    child.start()\n    child.join(8)\n    assert child.exitcode == 0, child.exitcode\n    assert queue.get(timeout=2) == 'spawn-worker-ok'\n    queue.close()\n    queue.join_thread()\n    print('spawn-worker-ok')\n");
        let source = InputFile::create(root.join("reviewed.py"), &job.input).unwrap();
        let source_path = source.path().to_path_buf();
        assert!(std::fs::read(&source_path).is_ok());
        assert!(
            std::fs::OpenOptions::new()
                .write(true)
                .open(&source_path)
                .is_err(),
            "The reloadable reviewed source must remain immutable during execution"
        );
        job.command
            .args(["-S", "-u", "-c", super::super::PYTHON_INPUT_GATE])
            .arg(&source_path)
            .current_dir(&root);
        job.input_file = Some(source);
        let output = run(job).await.unwrap();
        assert!(output.status.success(), "{}", output.stderr.text);
        assert!(output.stdout.text.contains("actual-main-module-ok"));
        assert!(output.stdout.text.contains("spawn-worker-ok"));
        assert!(
            !source_path.exists(),
            "Remove private source only after tree join"
        );
        std::fs::remove_dir_all(root).unwrap();
    }

    #[tokio::test]
    async fn owned_process_dropped_waiter_retains_tree_and_reader_cleanup() {
        let root = std::env::temp_dir().join(format!("friday-owned-drop-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&root).unwrap();
        let marker = root.join("child.pid");
        let path = marker.to_string_lossy().replace('\'', "''");
        let script = format!("$child=Start-Process -FilePath (Join-Path $PSHOME 'powershell.exe') -ArgumentList '-NoProfile','-NonInteractive','-Command','Start-Sleep -Seconds 120' -WindowStyle Hidden -PassThru; [IO.File]::WriteAllText('{path}',[string]$child.Id); Start-Sleep -Seconds 120");
        let waiter = tokio::spawn(run(request(&root, script, None)));
        let pid = tokio::time::timeout(Duration::from_secs(20), async {
            loop {
                if let Ok(value) = std::fs::read_to_string(&marker) {
                    if let Ok(pid) = value.parse::<u32>() {
                        break pid;
                    }
                }
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        })
        .await
        .unwrap();
        let raw = unsafe { OpenProcess(PROCESS_SYNCHRONIZE, false, pid) }.unwrap();
        let child = unsafe { std::os::windows::io::OwnedHandle::from_raw_handle(raw.0) };
        waiter.abort();
        assert!(waiter.await.unwrap_err().is_cancelled());
        tokio::time::timeout(Duration::from_secs(15), async {
            loop {
                let stopped = unsafe { WaitForSingleObject(HANDLE(child.as_raw_handle()), 0) } == WAIT_OBJECT_0;
                let readers_closed = ["stdout.log", "stderr.log"].iter().all(|name| {
                    std::fs::OpenOptions::new().read(true).write(true).share_mode(0).open(root.join(name)).is_ok()
                });
                if stopped && readers_closed { break; }
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        }).await.expect("The retained supervisor joins descendants and both output readers after its caller is dropped");
        std::fs::remove_dir_all(root).unwrap();
    }
}
