//! Visible, isolated browser windows with read-back and single-use reviewed actions.
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    io::Read,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tauri::{webview::NewWindowResponse, AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};
#[path = "browser_download.rs"]
mod downloads;
#[cfg(all(test, windows))]
#[path = "browser_live_tests.rs"]
mod live_tests;

const PREFIX: &str = "browser-session-";
const SCRIPT: &str = include_str!("browser_dom.js");
#[derive(Default)]
pub struct BrowserSessions(Mutex<HashMap<String, Session>>);
#[derive(Default)]
struct Session {
    snapshot: Option<PageSnapshot>,
    upload: Option<UploadReservation>,
    download: Option<downloads::DownloadJob>,
    popup: Option<PopupPermit>,
    activity: Vec<Value>,
    navigation_epoch: u64,
    active_download_url: Option<String>,
    gate: Arc<tokio::sync::Mutex<()>>,
    opening: bool,
}
struct PopupPermit {
    id: String,
    url: String,
    source_url: String,
    epoch: u64,
    expires: Instant,
    context: std::sync::Weak<crate::agent::runs::RunContext>,
}
fn owns_page(app: &AppHandle, label: &str, url: &str, epoch: u64) -> bool {
    window(app, label)
        .and_then(|page| page.url().map_err(|e| e.to_string()))
        .is_ok_and(|current| current.as_str() == url)
        && app
            .state::<BrowserSessions>()
            .0
            .lock()
            .is_ok_and(|sessions| {
                sessions
                    .get(label)
                    .is_some_and(|session| session.navigation_epoch == epoch)
            })
}
fn activity(app: &AppHandle, label: &str, event: Value) {
    if let Ok(mut sessions) = app.state::<BrowserSessions>().0.lock() {
        if let Some(session) = sessions.get_mut(label) {
            session.activity.push(event);
            if session.activity.len() > 20 {
                session.activity.remove(0);
            }
        }
    }
}
struct UploadReservation {
    preview: UploadPreview,
    files: Vec<UploadFile>,
    expires: Instant,
    snapshot_id: String,
    node: usize,
    project_id: Option<String>,
}
struct UploadFile {
    metadata: Value,
    bytes: Vec<u8>,
}
impl UploadReservation {
    fn matches(
        &self,
        args: &Value,
        snapshot_id: &str,
        node: usize,
        project_id: Option<&str>,
    ) -> bool {
        self.expires > Instant::now()
            && self.snapshot_id == snapshot_id
            && self.node == node
            && self.project_id.as_deref() == project_id
            && args["uploadToken"].as_str() == Some(self.preview.token.as_str())
            && args["files"] == json!(self.preview.files)
    }
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UploadPreview {
    pub token: String,
    pub files: Vec<Value>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageSnapshot {
    pub label: String,
    pub snapshot_id: String,
    pub url: String,
    pub title: String,
    pub text: String,
    pub actions: Vec<PageElement>,
    #[serde(default)]
    pub frames: Vec<Value>,
    #[serde(default)]
    pub truncated: bool,
    #[serde(default)]
    pub activity: Vec<Value>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct PageElement {
    pub node: usize,
    pub label: String,
    pub role: String,
    pub kind: String,
    pub value: String,
    pub disabled: bool,
    pub options: Vec<Value>,
    #[serde(default)]
    pub frame: String,
    #[serde(default, rename = "frameUrl")]
    pub frame_url: String,
    #[serde(default)]
    pub accept: String,
    #[serde(default)]
    pub multiple: bool,
    #[serde(default)]
    pub files: Vec<Value>,
}

const UPLOAD_LIMIT: usize = 4 * 1024 * 1024;
fn upload_file(path: &str, remaining: usize) -> Result<UploadFile, String> {
    let file =
        std::fs::File::open(path).map_err(|e| format!("Could not read the selected file: {e}"))?;
    let metadata = file.metadata().map_err(|e| e.to_string())?;
    if !metadata.is_file() {
        return Err("Select an ordinary file.".into());
    }
    let mut bytes = Vec::new();
    file.take(remaining as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() > remaining {
        return Err("Reviewed uploads support up to 4 MB total.".into());
    }
    let name = std::path::Path::new(path)
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or("The file name is not supported.")?;
    if name.chars().count() > 255 {
        return Err("The file name is too long.".into());
    }
    let last_modified = metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|time| time.as_millis() as u64)
        .unwrap_or(0);
    let mime = match std::path::Path::new(name)
        .extension()
        .and_then(|extension| extension.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "pdf" => "application/pdf",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "txt" | "md" => "text/plain",
        "csv" => "text/csv",
        "json" => "application/json",
        "zip" => "application/zip",
        "mp4" => "video/mp4",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        _ => "application/octet-stream",
    };
    Ok(UploadFile {
        metadata: json!({"name":name,"size":bytes.len(),"type":mime,"lastModified":last_modified,"sha256":sha256(&bytes)?}),
        bytes,
    })
}
fn sha256(bytes: &[u8]) -> Result<String, String> {
    #[cfg(windows)]
    {
        use windows::Win32::Security::Cryptography::{BCryptHash, BCRYPT_SHA256_ALG_HANDLE};
        let mut digest = [0u8; 32];
        // Windows 10+ provides this SHA-256 pseudo-handle; the buffers are owned.
        let status = unsafe { BCryptHash(BCRYPT_SHA256_ALG_HANDLE, None, bytes, &mut digest) };
        if status.0 < 0 {
            return Err("Windows could not fingerprint the selected file.".into());
        }
        Ok(digest.iter().map(|byte| format!("{byte:02x}")).collect())
    }
    #[cfg(not(windows))]
    {
        let _ = bytes;
        Err("Reviewed file uploads require Windows.".into())
    }
}

#[tauri::command]
pub async fn choose_browser_upload(
    app: AppHandle,
    label: String,
    snapshot_id: String,
    node: usize,
    project_id: Option<String>,
) -> Result<Option<UploadPreview>, String> {
    let _guard = gate(&app, &label)?.lock_owned().await;
    {
        let state = app.state::<BrowserSessions>();
        let mut sessions = state.0.lock().map_err(|e| e.to_string())?;
        let session = sessions
            .get_mut(&label)
            .ok_or("This browser session is unavailable.")?;
        let snapshot = session
            .snapshot
            .as_ref()
            .filter(|snapshot| snapshot.snapshot_id == snapshot_id)
            .ok_or("Read the page again before selecting files.")?;
        let element = snapshot
            .actions
            .iter()
            .find(|element| element.node == node && element.kind == "upload" && !element.disabled)
            .ok_or("Choose an available upload field.")?;
        if window(&app, &label)?
            .url()
            .map_err(|e| e.to_string())?
            .as_str()
            != snapshot.url
        {
            return Err("The page navigated. Read it again.".into());
        }
        let _ = element;
        session.upload = None;
    }
    let paths = crate::workbench_commands::workbench_choose_files().await?;
    if paths.is_empty() {
        return Ok(None);
    }
    if paths.len() > 8 {
        return Err("Select at most eight files.".into());
    }
    let files = tokio::task::spawn_blocking(move || {
        let mut files = Vec::new();
        let mut remaining = UPLOAD_LIMIT;
        for path in paths {
            let file = upload_file(&path, remaining)?;
            remaining -= file.bytes.len();
            files.push(file);
        }
        Ok::<_, String>(files)
    })
    .await
    .map_err(|e| e.to_string())??;
    let state = app.state::<BrowserSessions>();
    let mut sessions = state.0.lock().map_err(|e| e.to_string())?;
    let session = sessions
        .get_mut(&label)
        .ok_or("The browser session ended.")?;
    let snapshot = session
        .snapshot
        .as_ref()
        .filter(|snapshot| snapshot.snapshot_id == snapshot_id)
        .ok_or("This page snapshot changed during selection.")?;
    let element = snapshot
        .actions
        .iter()
        .find(|element| element.node == node)
        .ok_or("This upload field is unavailable.")?;
    if !element.multiple && files.len() != 1 {
        return Err("This field accepts one file. Select a single file.".into());
    }
    if window(&app, &label)?
        .url()
        .map_err(|e| e.to_string())?
        .as_str()
        != snapshot.url
    {
        return Err("The page navigated during file selection. Read it again.".into());
    }
    let preview = UploadPreview {
        token: uuid::Uuid::now_v7().to_string(),
        files: files.iter().map(|file| file.metadata.clone()).collect(),
    };
    session.upload = Some(UploadReservation {
        preview: preview.clone(),
        files,
        expires: Instant::now() + Duration::from_secs(600),
        snapshot_id,
        node,
        project_id,
    });
    Ok(Some(preview))
}

fn allowed(url: &reqwest::Url) -> bool {
    ["http", "https"].contains(&url.scheme())
        && url.host_str().is_some()
        && url.username().is_empty()
        && url.password().is_none()
}
fn window(app: &AppHandle, label: &str) -> Result<tauri::WebviewWindow, String> {
    if !label
        .strip_prefix(PREFIX)
        .is_some_and(|id| uuid::Uuid::parse_str(id).is_ok())
    {
        return Err("Choose a FRIDAY browser window.".into());
    }
    app.get_webview_window(label)
        .ok_or("This browser window was closed. Open the page again.".into())
}

#[tauri::command]
pub async fn open_browser_session(app: AppHandle, url: String) -> Result<String, String> {
    open(&app, &url)
}
pub fn open(app: &AppHandle, raw_url: &str) -> Result<String, String> {
    let url = reqwest::Url::parse(raw_url.trim())
        .map_err(|_| "Enter a complete HTTP or HTTPS address.")?;
    if !allowed(&url) || raw_url.len() > 4000 {
        return Err("Use an HTTP or HTTPS address without embedded credentials.".into());
    }
    let state = app.state::<BrowserSessions>();
    let mut sessions = state.0.lock().map_err(|e| e.to_string())?;
    sessions.retain(|label, session| session.opening || app.get_webview_window(label).is_some());
    if sessions.len() >= 6 {
        return Err(
            "Close a browser window before opening another; six may be open at once.".into(),
        );
    }
    let label = format!("{PREFIX}{}", uuid::Uuid::now_v7());
    sessions.insert(
        label.clone(),
        Session {
            opening: true,
            ..Session::default()
        },
    );
    drop(sessions);
    let result = build_browser(app, &label, url, None);
    if let Err(error) = result {
        state.0.lock().map_err(|e| e.to_string())?.remove(&label);
        return Err(format!("Could not open the browser: {error}"));
    }
    Ok(label)
}

fn build_browser(
    app: &AppHandle,
    label: &str,
    url: reqwest::Url,
    features: Option<tauri::webview::NewWindowFeatures>,
) -> Result<tauri::WebviewWindow, String> {
    let ready = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let navigation_ready = ready.clone();
    let navigation_app = app.clone();
    let navigation_label = label.to_string();
    let popup_app = app.clone();
    let popup_label = label.to_string();
    let mut builder = WebviewWindowBuilder::new(app, label, WebviewUrl::External(reqwest::Url::parse("about:blank").map_err(|e| e.to_string())?))
        .title("FRIDAY · Browser · return to FRIDAY to read or review an action")
        .inner_size(1100.0, 800.0)
        .on_navigation(move |url| {
            if url.as_str() == "about:blank" && !navigation_ready.load(std::sync::atomic::Ordering::Acquire) { return true; }
            if !navigation_ready.load(std::sync::atomic::Ordering::Acquire) || !(allowed(url) || url.as_str()=="about:blank") { return false; }
            if let Ok(mut sessions) = navigation_app.state::<BrowserSessions>().0.lock() {
                if let Some(session) = sessions.get_mut(&navigation_label) {
                    if session.active_download_url.as_deref() != Some(url.as_str()) { session.navigation_epoch += 1; session.snapshot = None; session.upload = None; session.popup = None; }
                }
            }
            true
        })
        .on_new_window(move |url, _features| {
            let permit = popup_app.state::<BrowserSessions>().0.lock().ok().and_then(|mut sessions| sessions.get_mut(&popup_label).and_then(|session| session.popup.take()));
            let permit_id = permit.as_ref().map(|permit|permit.id.clone());
            let popup_context = permit.as_ref().and_then(|permit|permit.context.upgrade());
            let expires = permit.as_ref().map(|permit|permit.expires).unwrap_or_else(Instant::now);
            let source = permit.as_ref().map(|permit| (permit.source_url.clone(), permit.epoch));
            let approved = permit.is_some_and(|permit| permit.expires > Instant::now() && permit.url == url.as_str() && allowed(&url)
                && permit.context.upgrade().is_some_and(|context| context.check().is_ok())
                && owns_page(&popup_app, &popup_label, &permit.source_url, permit.epoch));
            if !approved { activity(&popup_app, &popup_label, json!({"kind":"popup","status":"blocked","url":url,"id":permit_id})); return NewWindowResponse::Deny; }
            let app=popup_app.clone();let parent=popup_label.clone();
            // Tauri documents a Windows deadlock when creating a WebView2
            // window inside an event callback. Open the reviewed URL on a
            // separate thread; no JavaScript opener authority is transferred.
            std::thread::spawn(move || {
                let valid = || expires > Instant::now() && popup_context.as_ref().is_some_and(|context|context.check().is_ok())
                    && source.as_ref().is_some_and(|(url, epoch)| owns_page(&app, &parent, url, *epoch));
                if !valid() { activity(&app,&parent,json!({"kind":"popup","status":"failed","error":"Popup review expired, was cancelled, or its source page changed.","id":permit_id}));return; }
                let requested_url=url.clone();
                match open_popup(&app,url) {
                    Ok(window) => {
                        if !valid() { let _=window.close();activity(&app,&parent,json!({"kind":"popup","status":"failed","error":"Popup review expired, was cancelled, or its source page changed.","id":permit_id})); }
                        else { activity(&app,&parent,json!({"kind":"popup","status":"opened","label":window.label(),"url":requested_url,"id":permit_id})); }
                    }
                    Err(error)=>activity(&app,&parent,json!({"kind":"popup","status":"failed","error":error,"id":permit_id})),
                }
            });
            NewWindowResponse::Deny
        });
    if let Some(features) = features {
        builder = builder.window_features(features);
    }
    let page = builder.build().map_err(|e| e.to_string())?;
    let target = page.clone();
    let setup_app = app.clone();
    let setup_label = label.to_string();
    let attached = page.with_webview(move |webview| {
        match downloads::attach(&setup_app, &setup_label, webview) {
            Ok(()) => {
                ready.store(true, std::sync::atomic::Ordering::Release);
                if let Ok(mut sessions) = setup_app.state::<BrowserSessions>().0.lock() {
                    if let Some(session) = sessions.get_mut(&setup_label) {
                        session.opening = false;
                    }
                }
                if let Err(error) = target.navigate(url) {
                    activity(
                        &setup_app,
                        &setup_label,
                        json!({"kind":"browser","status":"failed","error":error.to_string()}),
                    );
                }
            }
            Err(error) => {
                if let Ok(mut sessions) = setup_app.state::<BrowserSessions>().0.lock() {
                    if let Some(session) = sessions.get_mut(&setup_label) {
                        session.opening = false;
                    }
                }
                activity(
                    &setup_app,
                    &setup_label,
                    json!({"kind":"browser","status":"failed","error":error}),
                );
                let _ = target.close();
            }
        }
    });
    if let Err(error) = attached {
        let _ = page.close();
        return Err(error.to_string());
    }
    Ok(page)
}
fn open_popup(app: &AppHandle, url: reqwest::Url) -> Result<tauri::WebviewWindow, String> {
    let state = app.state::<BrowserSessions>();
    let mut sessions = state.0.lock().map_err(|e| e.to_string())?;
    sessions.retain(|label, session| session.opening || app.get_webview_window(label).is_some());
    if sessions.len() >= 6 {
        return Err("Six browser windows are already open.".into());
    }
    let label = format!("{PREFIX}{}", uuid::Uuid::now_v7());
    sessions.insert(
        label.clone(),
        Session {
            opening: true,
            ..Session::default()
        },
    );
    drop(sessions);
    let result = build_browser(app, &label, url, None);
    if result.is_err() {
        state.0.lock().map_err(|e| e.to_string())?.remove(&label);
    }
    result
}

#[tauri::command]
pub fn list_browser_sessions(app: AppHandle) -> Result<Vec<Value>, String> {
    list(&app)
}
pub fn list(app: &AppHandle) -> Result<Vec<Value>, String> {
    let state = app.state::<BrowserSessions>();
    let mut sessions = state.0.lock().map_err(|e| e.to_string())?;
    sessions.retain(|label, session| session.opening || app.get_webview_window(label).is_some());
    let mut result = Vec::new();
    for (label, session) in sessions.iter() {
        if session.opening {
            continue;
        }
        let page = window(app, label)?;
        result.push(json!({"label":label,"url":page.url().map_err(|e|e.to_string())?,"title":page.title().map_err(|e|e.to_string())?}));
    }
    Ok(result)
}

async fn evaluate(app: &AppHandle, label: &str, request: Value) -> Result<Value, String> {
    if let Some(context) = crate::agent::runs::current() {
        context.check()?;
    }
    let page = window(app, label)?;
    if !allowed(&page.url().map_err(|e| e.to_string())?) {
        return Err("The page is still opening. Wait for it to load, then read it again.".into());
    }
    let script = format!("(() => {{ try {{ return {{ value: ({SCRIPT})({request}) }}; }} catch (error) {{ return {{ error: String(error.message || error) }}; }} }})()");
    let (sender, receiver) = tokio::sync::oneshot::channel();
    let sender = Arc::new(Mutex::new(Some(sender)));
    page.eval_with_callback(&script, move |value| {
        if let Ok(mut sender) = sender.lock() {
            if let Some(sender) = sender.take() {
                let _ = sender.send(value);
            }
        }
    })
    .map_err(|e| e.to_string())?;
    let raw: String = tokio::time::timeout(Duration::from_secs(5), receiver)
        .await
        .map_err(|_| "The page did not respond. Inspect it before trying another action.")?
        .map_err(|_| "The browser closed while processing the request.")?;
    if raw.len() > 300_000 {
        return Err("Page data exceeds the supported size.".into());
    }
    let result: Value = serde_json::from_str(&raw)
        .map_err(|e| format!("The page returned unreadable data: {e}"))?;
    if let Some(error) = result["error"].as_str() {
        return Err(error.chars().take(500).collect());
    }
    result
        .get("value")
        .cloned()
        .ok_or("The page returned no result.".into())
}

fn gate(app: &AppHandle, label: &str) -> Result<Arc<tokio::sync::Mutex<()>>, String> {
    window(app, label)?;
    app.state::<BrowserSessions>()
        .0
        .lock()
        .map_err(|e| e.to_string())?
        .get(label)
        .map(|session| session.gate.clone())
        .ok_or("This browser session is unavailable.".into())
}

#[tauri::command]
pub async fn read_browser_session(app: AppHandle, label: String) -> Result<PageSnapshot, String> {
    read(&app, &label).await
}
#[tauri::command]
pub async fn audit_browser_delivery(
    app: AppHandle,
    label: String,
    expected_url: String,
) -> Result<Value, String> {
    let url = reqwest::Url::parse(&expected_url).map_err(|_| "Select a complete browser URL.")?;
    if !allowed(&url) || expected_url.len() > 4000 {
        return Err("Select an HTTP or HTTPS browser page without credentials.".into());
    }
    let _guard = gate(&app, &label)?.lock_owned().await;
    if window(&app, &label)?
        .url()
        .map_err(|e| e.to_string())?
        .as_str()
        != expected_url
    {
        return Err("The browser page changed. Refresh its current URL before checking it.".into());
    }
    let mut result = evaluate(
        &app,
        &label,
        json!({"operation":"delivery-audit","expectedUrl":expected_url}),
    )
    .await?;
    if result["url"].as_str() != Some(expected_url.as_str())
        || window(&app, &label)?
            .url()
            .map_err(|e| e.to_string())?
            .as_str()
            != expected_url
    {
        return Err(
            "The browser navigated during inspection. Run a new check for its current page.".into(),
        );
    }
    result["label"] = json!(label);
    Ok(result)
}

fn delivery_viewport(width: u32, height: u32) -> Result<tauri::LogicalSize<u32>, String> {
    if !(320..=1920).contains(&width) || !(240..=1440).contains(&height) {
        return Err("Use a viewport between 320–1920 pixels wide and 240–1440 pixels tall.".into());
    }
    Ok(tauri::LogicalSize::new(width, height))
}
#[tauri::command]
pub async fn resize_browser_delivery(
    app: AppHandle,
    label: String,
    width: u32,
    height: u32,
) -> Result<(), String> {
    let size = delivery_viewport(width, height)?;
    let _guard = gate(&app, &label)?.lock_owned().await;
    window(&app, &label)?
        .set_size(size)
        .map_err(|e| e.to_string())
}
pub async fn read(app: &AppHandle, label: &str) -> Result<PageSnapshot, String> {
    let _guard = gate(app, label)?.lock_owned().await;
    let epoch = app
        .state::<BrowserSessions>()
        .0
        .lock()
        .map_err(|e| e.to_string())?
        .get(label)
        .map(|session| session.navigation_epoch)
        .ok_or("The browser session ended.")?;
    let id = uuid::Uuid::now_v7().to_string();
    let mut result = evaluate(app, label, json!({"operation":"read","snapshotId":id})).await?;
    result["label"] = json!(label);
    result["snapshotId"] = json!(id);
    let mut snapshot: PageSnapshot = serde_json::from_value(result).map_err(|e| e.to_string())?;
    if snapshot.actions.len() > 160 || snapshot.text.len() > 64_000 {
        return Err("Page data exceeds the supported size.".into());
    }
    let state = app.state::<BrowserSessions>();
    let mut sessions = state.0.lock().map_err(|e| e.to_string())?;
    let session = sessions
        .get_mut(label)
        .ok_or("The browser session ended.")?;
    if session.navigation_epoch != epoch
        || window(app, label)?
            .url()
            .map_err(|e| e.to_string())?
            .as_str()
            != snapshot.url
    {
        return Err(
            "The page navigated during reading. Wait for it to load and read it again.".into(),
        );
    }
    snapshot.activity = session.activity.clone();
    session.snapshot = Some(snapshot.clone());
    session.upload = None;
    Ok(snapshot)
}

pub async fn interact(app: &AppHandle, args: &Value) -> Result<Value, String> {
    let label = args["label"].as_str().ok_or("Missing browser window.")?;
    let _guard = gate(app, label)?.lock_owned().await;
    let snapshot_id = args["snapshotId"]
        .as_str()
        .ok_or("Read the browser page before acting.")?;
    let node = args["node"].as_u64().ok_or("Choose a page control.")? as usize;
    let action = args["action"].as_str().ok_or("Choose an action.")?;
    let mut upload_files = None;
    let popup_id = uuid::Uuid::now_v7().to_string();
    {
        let state = app.state::<BrowserSessions>();
        let mut sessions = state.0.lock().map_err(|e| e.to_string())?;
        let session = sessions
            .get_mut(label)
            .ok_or("The browser session ended.")?;
        let snapshot = session
            .snapshot
            .as_ref()
            .ok_or("Read the page again before staging another action.")?;
        if snapshot.snapshot_id != snapshot_id {
            return Err("This preview is stale. Read the page and review a new action.".into());
        }
        let element = snapshot
            .actions
            .iter()
            .find(|element| element.node == node)
            .ok_or("This control is no longer in the snapshot.")?;
        if args["url"].as_str() != Some(snapshot.url.as_str())
            || args["control"].as_str() != Some(element.label.as_str())
        {
            return Err("The reviewed page or control does not match this snapshot.".into());
        }
        if !element.frame.is_empty()
            && element.frame != "main"
            && (args["frame"].as_str() != Some(element.frame.as_str())
                || args["frameUrl"].as_str() != Some(element.frame_url.as_str()))
        {
            return Err("The reviewed embedded frame does not match this control. Read and review it again.".into());
        }
        if element.disabled || element.kind != action {
            return Err("The selected control does not support this action.".into());
        }
        if let Some(raw) = args["popupUrl"].as_str() {
            let url = reqwest::Url::parse(raw).map_err(|_| "Use a complete popup address.")?;
            if action != "click" || !allowed(&url) {
                return Err("Popup review requires a click and an HTTP(S) address.".into());
            }
            let context =
                crate::agent::runs::current().ok_or("Popup review requires an active run.")?;
            session.popup = Some(PopupPermit {
                id: popup_id.clone(),
                url: url.to_string(),
                source_url: snapshot.url.clone(),
                epoch: session.navigation_epoch,
                expires: Instant::now() + Duration::from_secs(3),
                context: Arc::downgrade(&context),
            });
        }
        if action == "upload" {
            let upload = session
                .upload
                .take()
                .ok_or("Select files again before reviewing this upload.")?;
            let project_id =
                crate::agent::runs::current().and_then(|context| context.run.project_id.clone());
            if !upload.matches(args, snapshot_id, node, project_id.as_deref()) {
                return Err(
                    "The reviewed files, project or upload snapshot changed. Select files again."
                        .into(),
                );
            }
            upload_files = Some(
                upload
                    .files
                    .into_iter()
                    .map(|file| {
                        let mut metadata = file.metadata;
                        metadata["base64"] = json!(crate::tools::win32::base64_encode(&file.bytes));
                        metadata
                    })
                    .collect::<Vec<_>>(),
            );
        }
        session.snapshot = None;
    }
    let mut request = args.clone();
    request["operation"] = json!("act");
    if let Some(files) = upload_files {
        request["files"] = json!(files);
    }
    let result = evaluate(app, label, request).await;
    if result.is_err() {
        if let Ok(mut sessions) = app.state::<BrowserSessions>().0.lock() {
            if let Some(session) = sessions.get_mut(label) {
                session.popup = None;
            }
        }
    }
    let mut result = result?;
    if args["popupUrl"].is_string() {
        for _ in 0..20 {
            let observed = app
                .state::<BrowserSessions>()
                .0
                .lock()
                .is_ok_and(|sessions| {
                    sessions.get(label).is_some_and(|session| {
                        session
                            .activity
                            .iter()
                            .any(|event| event["id"].as_str() == Some(popup_id.as_str()))
                    })
                });
            if observed {
                break;
            }
            if let Some(context) = crate::agent::runs::current() {
                context.check()?;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        let events = app
            .state::<BrowserSessions>()
            .0
            .lock()
            .map_err(|e| e.to_string())?
            .get(label)
            .map(|session| session.activity.clone())
            .unwrap_or_default();
        result["popupEvidence"] = json!(events
            .iter()
            .rev()
            .find(
                |event| event["kind"] == "popup" && event["id"].as_str() == Some(popup_id.as_str())
            )
            .cloned()
            .unwrap_or_else(|| json!({"kind":"popup","status":"not-observed"})));
        if let Ok(mut sessions) = app.state::<BrowserSessions>().0.lock() {
            if let Some(session) = sessions.get_mut(label) {
                session.popup = None;
            }
        }
    }
    Ok(result)
}
pub async fn download(app: &AppHandle, args: &Value) -> Result<Value, String> {
    downloads::download(app, args).await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn selected_file_reservation_binds_bytes_page_control_and_project() {
        let preview = UploadPreview {
            token: "token".into(),
            files: vec![json!({"name":"file.txt","size":3,"sha256":sha256(b"abc").unwrap()})],
        };
        let mut reservation = UploadReservation {
            preview: preview.clone(),
            files: vec![],
            expires: Instant::now() + Duration::from_secs(60),
            snapshot_id: "snapshot".into(),
            node: 2,
            project_id: Some("project".into()),
        };
        let args = json!({"uploadToken":preview.token,"files":preview.files});
        assert!(reservation.matches(&args, "snapshot", 2, Some("project")));
        assert!(!reservation.matches(&args, "other", 2, Some("project")));
        assert!(!reservation.matches(&args, "snapshot", 3, Some("project")));
        assert!(!reservation.matches(&args, "snapshot", 2, Some("other")));
        assert!(!reservation.matches(
            &json!({"uploadToken":"invented","files":preview.files}),
            "snapshot",
            2,
            Some("project")
        ));
        assert!(!reservation.matches(
            &json!({"uploadToken":preview.token,"files":[]}),
            "snapshot",
            2,
            Some("project")
        ));
        reservation.expires = Instant::now();
        assert!(!reservation.matches(&args, "snapshot", 2, Some("project")));
    }
    #[test]
    fn selected_bytes_are_bounded_immutable_and_fingerprinted() {
        let root = std::env::temp_dir().join(format!("friday-browser-{}", uuid::Uuid::now_v7()));
        std::fs::create_dir(&root).unwrap();
        let path = root.join("résumé.txt");
        std::fs::write(&path, b"abc").unwrap();
        let selected = upload_file(path.to_str().unwrap(), 3).unwrap();
        assert_eq!(selected.metadata["type"], "text/plain");
        assert_eq!(
            selected.metadata["sha256"],
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        std::fs::write(&path, b"replacement").unwrap();
        assert_eq!(selected.bytes, b"abc");
        assert!(upload_file(path.to_str().unwrap(), 3).is_err());
        assert!(upload_file(root.to_str().unwrap(), 3).is_err());
        std::fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn delivery_viewport_rejects_unbounded_windows() {
        assert!(delivery_viewport(390, 844).is_ok());
        assert!(delivery_viewport(1280, 800).is_ok());
        for (width, height) in [(0, 800), (319, 844), (1921, 800), (390, 239), (390, 1441)] {
            assert!(delivery_viewport(width, height).is_err());
        }
    }
    #[test]
    fn browser_sessions_only_navigate_web_addresses() {
        for raw in ["https://example.com", "http://127.0.0.1:1420"] {
            assert!(allowed(&reqwest::Url::parse(raw).unwrap()));
        }
        for raw in [
            "file:///C:/Windows",
            "javascript:alert(1)",
            "https://name:secret@example.com",
            "tauri://localhost",
        ] {
            assert!(!allowed(&reqwest::Url::parse(raw).unwrap()));
        }
    }
}
