//! WebView2 operations stay on their UI thread. Reviewed grants and receipts are
//! plain Rust data; no webpage receives an IPC or arbitrary filesystem handle.
use super::*;
use std::{
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Weak,
    },
};
const LIMIT: usize = 16 * 1024 * 1024;
const SECONDS: u64 = 30;
type Reply = Arc<Mutex<Option<tokio::sync::oneshot::Sender<Result<Value, String>>>>>;
#[derive(Clone)]
pub(super) struct DownloadJob {
    id: String,
    label: String,
    url: String,
    path: PathBuf,
    epoch: u64,
    deadline: Instant,
    project_id: Option<String>,
    run_id: String,
    receipt_id: String,
    db: Arc<Mutex<crate::memory::db::Database>>,
    context: Weak<crate::agent::runs::RunContext>,
    reply: Reply,
    done: Arc<AtomicBool>,
}
impl DownloadJob {
    fn valid(&self, app: &AppHandle) -> bool {
        self.deadline > Instant::now()
            && self
                .context
                .upgrade()
                .is_some_and(|context| context.check().is_ok())
            && app.get_webview_window(&self.label).is_some()
            && app
                .state::<BrowserSessions>()
                .0
                .lock()
                .is_ok_and(|sessions| {
                    sessions
                        .get(&self.label)
                        .is_some_and(|session| session.navigation_epoch == self.epoch)
                })
    }
    fn send(&self, app: &AppHandle, result: Result<Value, String>) {
        let event = match &result {
            Ok(value) => value.clone(),
            Err(error) => {
                json!({"kind":"download","status":"failed","id":self.id,"url":self.url,"projectId":self.project_id,"runId":self.run_id,"error":error})
            }
        };
        activity(app, &self.label, event);
        if let Ok(mut sessions) = app.state::<BrowserSessions>().0.lock() {
            if let Some(session) = sessions.get_mut(&self.label) {
                session.download = None;
                session.active_download_url = None;
            }
        }
        if let Ok(mut reply) = self.reply.lock() {
            if let Some(reply) = reply.take() {
                let _ = reply.send(result);
            }
        }
    }
    fn fail(&self, app: &AppHandle, message: &str) {
        if self.done.swap(true, Ordering::AcqRel) {
            return;
        }
        let job = self.clone();
        let app = app.clone();
        let message = message.to_string();
        tauri::async_runtime::spawn(async move {
            job.reject(&app, message).await;
        });
    }
    async fn reject(&self, app: &AppHandle, message: String) {
        // WebView2 releases the file asynchronously after Cancel/completion.
        // A failed verification uses the same cleanup as an interrupted transfer.
        for _ in 0..60 {
            cleanup(&self.path);
            if !self.path.exists() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        let error = if self.path.exists() {
            format!(
                "{message} The owned partial file could not be removed: {}",
                self.path.display()
            )
        } else {
            message
        };
        if let Ok(db) = self.db.lock() {
            let _ = db.invalidate_download_inverse(&self.receipt_id);
        }
        self.send(app, Err(error));
    }
}
fn filename(raw: &str) -> Result<String, String> {
    let name = raw.trim();
    let stem = name.split('.').next().unwrap_or("").to_ascii_uppercase();
    if name.is_empty()
        || name.len() > 180
        || name.ends_with(['.', ' '])
        || name
            .chars()
            .any(|c| c.is_control() || "<>:\"/\\|?*".contains(c))
        || [
            "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7",
            "COM8", "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
        ]
        .contains(&stem.as_str())
    {
        return Err(
            "Use an ordinary filename without folders or Windows reserved characters.".into(),
        );
    }
    Ok(name.to_string())
}
pub(super) fn cleanup(path: &Path) {
    let _ = std::fs::remove_file(path);
    if let Some(parent) = path.parent() {
        let _ = std::fs::remove_dir(parent);
    }
}
fn verify(path: &Path, received: i64, total: i64) -> Result<(Value, Vec<u8>), String> {
    let metadata = std::fs::symlink_metadata(path)
        .map_err(|e| format!("The downloaded file is unavailable: {e}"))?;
    if !metadata.is_file() || metadata.file_type().is_symlink() || metadata.len() > LIMIT as u64 {
        return Err("The downloaded file exceeds its bound or is not an ordinary file.".into());
    }
    let file = std::fs::File::open(path).map_err(|e| e.to_string())?;
    let mut bytes = Vec::new();
    file.take(LIMIT as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() > LIMIT
        || received < 0
        || bytes.len() as i64 != received
        || total >= 0 && total != received
    {
        return Err("Downloaded bytes do not match the completed transfer.".into());
    }
    Ok((
        json!({"size":bytes.len(),"sha256":sha256(&bytes)?,"path":path,"filename":path.file_name().and_then(|name|name.to_str()).unwrap_or("download")}),
        bytes,
    ))
}

#[cfg(windows)]
mod native {
    use super::*;
    use std::cell::RefCell;
    use webview2_com::{
        take_pwstr, BytesReceivedChangedEventHandler, DownloadStartingEventHandler,
        Microsoft::Web::WebView2::Win32::*, StateChangedEventHandler,
    };
    use windows_webview::core::{Interface, PCWSTR, PWSTR};
    struct Operation {
        operation: ICoreWebView2DownloadOperation,
        job: DownloadJob,
        bytes_token: i64,
        state_token: i64,
    }
    thread_local! { static OPERATIONS: RefCell<HashMap<String, Operation>> = RefCell::new(HashMap::new()); }
    fn remove(id: &str) {
        OPERATIONS.with(|operations| {
            if let Some(active) = operations.borrow_mut().remove(id) {
                // Both tokens were returned by this operation on the current UI thread.
                unsafe {
                    let _ = active
                        .operation
                        .remove_BytesReceivedChanged(active.bytes_token);
                    let _ = active.operation.remove_StateChanged(active.state_token);
                }
            }
        });
    }
    pub(super) fn poll(app: &AppHandle, id: &str) {
        let active = OPERATIONS.with(|operations| {
            operations
                .borrow()
                .get(id)
                .map(|active| (active.operation.clone(), active.job.clone()))
        });
        if let Some((operation, job)) = active {
            if !job.valid(app) {
                // Cancel is called only from the WebView2 UI dispatcher.
                unsafe {
                    let _ = operation.Cancel();
                }
                job.fail(
                    app,
                    "Download cancelled, timed out, or its source page changed.",
                );
                remove(id);
            }
        } else {
            let pending = app
                .state::<BrowserSessions>()
                .0
                .lock()
                .ok()
                .and_then(|sessions| {
                    sessions.values().find_map(|session| {
                        session
                            .download
                            .as_ref()
                            .filter(|job| job.id == id)
                            .map(|job| (job.clone(), session.navigation_epoch == job.epoch))
                    })
                });
            if let Some((job, same_page)) = pending {
                if !job.valid(app) {
                    if same_page {
                        if let Ok(page) = window(app, &job.label) {
                            let _ = page.with_webview(|webview| unsafe {
                                if let Ok(browser) = webview.controller().CoreWebView2() {
                                    let _ = browser.Stop();
                                }
                            });
                        }
                    }
                    job.fail(
                        app,
                        "Download cancelled or timed out before its response started.",
                    );
                }
            }
        }
    }
    pub(crate) fn attach(
        app: &AppHandle,
        label: &str,
        webview: tauri::webview::PlatformWebview,
    ) -> Result<(), String> {
        let app = app.clone();
        let label = label.to_string();
        // PlatformWebview and all event callbacks are on WebView2's UI thread.
        unsafe {
            let browser: ICoreWebView2_4 = webview
                .controller()
                .CoreWebView2()
                .map_err(|e| e.to_string())?
                .cast()
                .map_err(|e| e.to_string())?;
            browser.add_DownloadStarting(&DownloadStartingEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()); };
                args.SetCancel(true)?; args.SetHandled(true)?; // Fail closed before reading any untrusted request.
                let operation = args.DownloadOperation()?;
                let mut raw = PWSTR::null(); operation.Uri(&mut raw)?; let url = take_pwstr(raw);
                let job = app.state::<BrowserSessions>().0.lock().ok().and_then(|mut sessions| sessions.get_mut(&label).and_then(|session| session.download.take()));
                let Some(job) = job else { activity(&app, &label, json!({"kind":"download","status":"blocked","url":url})); return Ok(()); };
                if job.url != url || !job.valid(&app) { job.fail(&app, "This download does not match the reviewed URL or source page."); return Ok(()); }
                let mut bytes_token = 0;
                let mut state_token = 0;
                let setup = (|| -> windows_webview::core::Result<()> {
                let mut total = -1; operation.TotalBytesToReceive(&mut total)?;
                if total > LIMIT as i64 { job.fail(&app, "Download exceeds 16 MB; no file was accepted."); return Ok(()); }
                let wide: Vec<u16> = job.path.as_os_str().to_string_lossy().encode_utf16().chain(Some(0)).collect();
                args.SetResultFilePath(PCWSTR(wide.as_ptr()))?;
                let bytes_app = app.clone(); let bytes_job = job.clone();
                operation.add_BytesReceivedChanged(&BytesReceivedChangedEventHandler::create(Box::new(move |operation, _| {
                    if let Some(operation) = operation {
                        let mut received = 0; operation.BytesReceived(&mut received)?;
                        if received > LIMIT as i64 || !bytes_job.valid(&bytes_app) { let _ = operation.Cancel(); bytes_job.fail(&bytes_app, "Download exceeded its limit or was cancelled."); remove(&bytes_job.id); }
                    }
                    Ok(())
                })), &mut bytes_token)?;
                let state_app = app.clone(); let state_job = job.clone();
                operation.add_StateChanged(&StateChangedEventHandler::create(Box::new(move |operation, _| {
                    let Some(operation) = operation else { return Ok(()); };
                    let mut state = COREWEBVIEW2_DOWNLOAD_STATE::default(); operation.State(&mut state)?;
                    if state == COREWEBVIEW2_DOWNLOAD_STATE_IN_PROGRESS { return Ok(()); }
                    if state != COREWEBVIEW2_DOWNLOAD_STATE_COMPLETED || !state_job.valid(&state_app) {
                        let mut reason=COREWEBVIEW2_DOWNLOAD_INTERRUPT_REASON::default();let _=operation.InterruptReason(&mut reason);
                        let message=if !state_job.valid(&state_app){"Download cancelled, timed out, or its source page changed."}else{match reason {
                            COREWEBVIEW2_DOWNLOAD_INTERRUPT_REASON_FILE_FAILED|COREWEBVIEW2_DOWNLOAD_INTERRUPT_REASON_FILE_ACCESS_DENIED=>"The browser could not save the downloaded file. Check the download folder and try a new reviewed request.",
                            COREWEBVIEW2_DOWNLOAD_INTERRUPT_REASON_SERVER_CONTENT_LENGTH_MISMATCH|COREWEBVIEW2_DOWNLOAD_INTERRUPT_REASON_FILE_TOO_SHORT=>"The server ended the download before all bytes arrived.",
                            COREWEBVIEW2_DOWNLOAD_INTERRUPT_REASON_USER_CANCELED=>"The browser download was cancelled.",
                            _=>"The browser did not complete the reviewed download. Inspect the page before retrying.",
                        }};
                        state_job.fail(&state_app,message);remove(&state_job.id);return Ok(());
                    }
                    // Read completion metadata before claiming the terminal state.
                    // A COM error must still resolve the request and remove its file.
                    let counts = (|| -> windows_webview::core::Result<(i64, i64)> {
                        let mut received = 0; let mut total = -1;
                        operation.BytesReceived(&mut received)?; operation.TotalBytesToReceive(&mut total)?;
                        Ok((received, total))
                    })();
                    let (received, total) = match counts {
                        Ok(counts) => counts,
                        Err(error) => { let _ = operation.Cancel(); state_job.fail(&state_app, &format!("The browser could not verify download completion: {error}")); remove(&state_job.id); return Ok(()); }
                    };
                    if state_job.done.swap(true, Ordering::AcqRel) { return Ok(()); }
                    let job = state_job.clone(); let app = state_app.clone(); remove(&job.id);
                    tauri::async_runtime::spawn(async move {
                        let path = job.path.clone();let database=job.db.clone();let receipt=job.receipt_id.clone();
                        let checked = tokio::task::spawn_blocking(move || {let (value,bytes)=verify(&path,received,total)?;database.lock().map_err(|e|e.to_string())?.bind_download_inverse(&receipt,&bytes)?;Ok::<_,String>(value)}).await.map_err(|e|e.to_string()).and_then(|result|result);
                        let result = checked.and_then(|mut value| { if !job.valid(&app) { return Err("The owning request was cancelled during file verification.".into()); } job.db.lock().map_err(|e|e.to_string())?.finish_inverse(&job.receipt_id,true)?;value["receiptId"]=json!(job.receipt_id);value["kind"]=json!("download"); value["status"]=json!("verified"); value["id"]=json!(job.id); value["url"]=json!(job.url); value["projectId"]=json!(job.project_id); value["runId"]=json!(job.run_id); Ok(value) });
                        match result { Ok(value) => job.send(&app, Ok(value)), Err(error) => job.reject(&app, error).await }
                    });
                    Ok(())
                })), &mut state_token)?;
                OPERATIONS.with(|operations| operations.borrow_mut().insert(job.id.clone(), Operation { operation: operation.clone(), job: job.clone(), bytes_token, state_token }));
                args.SetCancel(false)?;
                Ok(())
                })();
                if let Err(error) = setup {
                    let _ = operation.Cancel();
                    let _ = operation.remove_BytesReceivedChanged(bytes_token);
                    let _ = operation.remove_StateChanged(state_token);
                    remove(&job.id);
                    job.fail(&app, &format!("The browser could not start the reviewed download: {error}"));
                }
                Ok(())
            })), &mut 0i64).map_err(|e|e.to_string())?;
        }
        Ok(())
    }
}
#[cfg(windows)]
pub(super) use native::attach;
#[cfg(not(windows))]
pub(super) fn attach(
    _: &AppHandle,
    _: &str,
    _: tauri::webview::PlatformWebview,
) -> Result<(), String> {
    Err("Controlled browser transfers require Windows.".into())
}

pub(super) async fn download(app: &AppHandle, args: &Value) -> Result<Value, String> {
    let context = crate::agent::runs::current().ok_or("Downloads require a reviewed user run.")?;
    context.check()?;
    let label = args["label"].as_str().ok_or("Choose a browser window.")?;
    let target = reqwest::Url::parse(
        args["downloadUrl"]
            .as_str()
            .ok_or("Review the download URL.")?,
    )
    .map_err(|_| "Use a complete download URL.")?;
    if !allowed(&target) {
        return Err("Use an HTTP(S) download address without credentials.".into());
    }
    let name = filename(
        args["filename"]
            .as_str()
            .ok_or("Review the saved filename.")?,
    )?;
    let _guard = gate(app, label)?.lock_owned().await;
    {
        let state = app.state::<BrowserSessions>();
        let sessions = state.0.lock().map_err(|e| e.to_string())?;
        let snapshot = sessions
            .get(label)
            .and_then(|session| session.snapshot.as_ref())
            .filter(|snapshot| {
                args["snapshotId"].as_str() == Some(snapshot.snapshot_id.as_str())
                    && args["url"].as_str() == Some(snapshot.url.as_str())
            })
            .ok_or("The reviewed page snapshot is stale. Read it again.")?;
        if window(app, label)?
            .url()
            .map_err(|e| e.to_string())?
            .as_str()
            != snapshot.url
        {
            return Err("The page navigated before download review.".into());
        }
    }
    let id = uuid::Uuid::now_v7().to_string();
    let root = app
        .path()
        .app_local_data_dir()
        .map_err(|e| e.to_string())?
        .join("browser-downloads");
    std::fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    let folder = root.canonicalize().map_err(|e| e.to_string())?.join(&id);
    std::fs::create_dir(&folder).map_err(|e| e.to_string())?;
    // WebView2's download service needs an ordinary Windows path. The existing
    // helper proves it resolves to this same exclusively reserved folder.
    let folder = PathBuf::from(crate::better_tstack::command_path(&folder)?);
    let path = folder.join(name);
    let (sender, receiver) = tokio::sync::oneshot::channel();
    let job = (|| {
        let state = app.state::<BrowserSessions>();
        let mut sessions = state.0.lock().map_err(|e| e.to_string())?;
        let session = sessions
            .get_mut(label)
            .ok_or("The browser session ended.")?;
        let snapshot = session
            .snapshot
            .as_ref()
            .filter(|snapshot| {
                args["snapshotId"].as_str() == Some(snapshot.snapshot_id.as_str())
                    && args["url"].as_str() == Some(snapshot.url.as_str())
            })
            .ok_or("The reviewed page snapshot is stale. Read it again.")?;
        if window(app, label)?
            .url()
            .map_err(|e| e.to_string())?
            .as_str()
            != snapshot.url
        {
            cleanup(&path);
            return Err("The page navigated before download review.".into());
        }
        let receipt_id = context
            .db
            .lock()
            .map_err(|e| e.to_string())?
            .prepare_download_inverse(&context.run.id, args, &path)?;
        let job = DownloadJob {
            id,
            label: label.into(),
            url: target.to_string(),
            path: path.clone(),
            epoch: session.navigation_epoch,
            deadline: Instant::now() + Duration::from_secs(SECONDS),
            project_id: context.run.project_id.clone(),
            run_id: context.run.id.clone(),
            receipt_id,
            db: context.db.clone(),
            context: Arc::downgrade(&context),
            reply: Arc::new(Mutex::new(Some(sender))),
            done: Arc::new(AtomicBool::new(false)),
        };
        session.snapshot = None;
        session.upload = None;
        session.download = Some(job.clone());
        session.active_download_url = Some(target.to_string());
        Ok::<_, String>(job)
    })();
    let job = match job {
        Ok(job) => job,
        Err(error) => {
            cleanup(&path);
            return Err(error);
        }
    };
    if let Err(error) = window(app, label)?.navigate(target) {
        job.fail(app, &error.to_string());
    }
    let monitor_app = app.clone();
    let monitor_job = job.clone();
    tauri::async_runtime::spawn(async move {
        let app = &monitor_app;
        let job = &monitor_job;
        while !job.done.load(Ordering::Acquire) {
            tokio::time::sleep(Duration::from_millis(100)).await;
            let dispatch_app = app.clone();
            let dispatch_id = job.id.clone();
            if let Err(error) = app.run_on_main_thread(move || {
                #[cfg(windows)]
                native::poll(&dispatch_app, &dispatch_id);
            }) {
                job.fail(
                    app,
                    &format!("The browser download dispatcher stopped: {error}"),
                );
            }
            if !job.valid(app) {
                // Resolve even if a callback failed after consuming the grant
                // but before registering its native operation. UI polling
                // cancels any registered operation; cleanup waits for release.
                job.fail(
                    app,
                    "Download cancelled, timed out, or its source page changed.",
                );
            }
        }
    });
    receiver
        .await
        .map_err(|_| "The download result was interrupted.")?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn download_names_cannot_escape_or_overwrite_windows_devices() {
        for name in ["résumé.pdf", "report 2026.csv"] {
            assert!(filename(name).is_ok());
        }
        for name in [
            "",
            "..",
            "../outside",
            "C:\\escape",
            "CON.txt",
            "aux",
            "LPT9.zip",
            "name.",
            "a:b",
        ] {
            assert!(filename(name).is_err(), "{name}");
        }
    }
    #[test]
    fn receipt_requires_actual_completed_bytes() {
        let root = std::env::temp_dir().join(format!("friday-download-{}", uuid::Uuid::now_v7()));
        std::fs::create_dir(&root).unwrap();
        let path = root.join("verified.txt");
        std::fs::write(&path, b"abc").unwrap();
        assert_eq!(
            verify(&path, 3, 3).unwrap().0["sha256"],
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        assert!(verify(&path, 4, 4).is_err());
        assert!(verify(&path, 3, 4).is_err());
        assert!(verify(&path, -1, -1).is_err());
        cleanup(&path);
        assert!(!root.exists());
    }
}
