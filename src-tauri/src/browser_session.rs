//! Visible, isolated browser windows with read-back and single-use reviewed actions.
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{collections::HashMap, sync::{Arc, Mutex}, time::Duration};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder, webview::NewWindowResponse};

const PREFIX: &str = "browser-session-";
const SCRIPT: &str = include_str!("browser_dom.js");
#[derive(Default)]
pub struct BrowserSessions(Mutex<HashMap<String, Session>>);
#[derive(Default)]
struct Session { snapshot: Option<PageSnapshot>, gate: Arc<tokio::sync::Mutex<()>>, opening: bool }
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageSnapshot { pub label: String, pub snapshot_id: String, pub url: String, pub title: String, pub text: String, pub actions: Vec<PageElement> }
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct PageElement { pub node: usize, pub label: String, pub role: String, pub kind: String, pub value: String, pub disabled: bool, pub options: Vec<Value> }

fn allowed(url: &reqwest::Url) -> bool {
    ["http", "https"].contains(&url.scheme()) && url.host_str().is_some() && url.username().is_empty() && url.password().is_none()
}
fn window(app: &AppHandle, label: &str) -> Result<tauri::WebviewWindow, String> {
    if !label.strip_prefix(PREFIX).is_some_and(|id| uuid::Uuid::parse_str(id).is_ok()) { return Err("Choose a FRIDAY browser window.".into()); }
    app.get_webview_window(label).ok_or("This browser window was closed. Open the page again.".into())
}

#[tauri::command]
pub async fn open_browser_session(app: AppHandle, url: String) -> Result<String, String> { open(&app, &url) }
pub fn open(app: &AppHandle, raw_url: &str) -> Result<String, String> {
    let url = reqwest::Url::parse(raw_url.trim()).map_err(|_| "Enter a complete HTTP or HTTPS address.")?;
    if !allowed(&url) || raw_url.len() > 4000 { return Err("Use an HTTP or HTTPS address without embedded credentials.".into()); }
    let state = app.state::<BrowserSessions>();
    let mut sessions = state.0.lock().map_err(|e| e.to_string())?;
    sessions.retain(|label, session| session.opening || app.get_webview_window(label).is_some());
    if sessions.len() >= 6 { return Err("Close a browser window before opening another; six may be open at once.".into()); }
    let label = format!("{PREFIX}{}", uuid::Uuid::now_v7());
    sessions.insert(label.clone(), Session { opening: true, ..Session::default() });
    drop(sessions);
    let result = WebviewWindowBuilder::new(app, &label, WebviewUrl::External(url))
        .title("FRIDAY · Browser · return to FRIDAY to read or review an action")
        .inner_size(1100.0, 800.0)
        .on_navigation(|url| url.as_str() == "about:blank" || allowed(url))
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .build();
    if let Err(error) = result {
        state.0.lock().map_err(|e| e.to_string())?.remove(&label);
        return Err(format!("Could not open the browser: {error}"));
    }
    if let Some(session) = state.0.lock().map_err(|e| e.to_string())?.get_mut(&label) { session.opening = false; }
    Ok(label)
}

#[tauri::command]
pub fn list_browser_sessions(app: AppHandle) -> Result<Vec<Value>, String> { list(&app) }
pub fn list(app: &AppHandle) -> Result<Vec<Value>, String> {
    let state = app.state::<BrowserSessions>();
    let mut sessions = state.0.lock().map_err(|e| e.to_string())?;
    sessions.retain(|label, session| session.opening || app.get_webview_window(label).is_some());
    let mut result = Vec::new();
    for (label, session) in sessions.iter() {
        if session.opening { continue; }
        let page = window(app, label)?;
        result.push(json!({"label":label,"url":page.url().map_err(|e|e.to_string())?,"title":page.title().map_err(|e|e.to_string())?}));
    }
    Ok(result)
}

async fn evaluate(app: &AppHandle, label: &str, request: Value) -> Result<Value, String> {
    let page = window(app, label)?;
    if !allowed(&page.url().map_err(|e| e.to_string())?) { return Err("The page is still opening. Wait for it to load, then read it again.".into()); }
    let script = format!("(() => {{ try {{ return {{ value: ({SCRIPT})({request}) }}; }} catch (error) {{ return {{ error: String(error.message || error) }}; }} }})()");
    let (sender, receiver) = tokio::sync::oneshot::channel();
    let sender = Arc::new(Mutex::new(Some(sender)));
    page.eval_with_callback(&script, move |value| {
        if let Ok(mut sender) = sender.lock() { if let Some(sender) = sender.take() { let _ = sender.send(value); } }
    }).map_err(|e| e.to_string())?;
    let raw: String = tokio::time::timeout(Duration::from_secs(5), receiver).await
        .map_err(|_| "The page did not respond. Inspect it before trying another action.")?
        .map_err(|_| "The browser closed while processing the request.")?;
    if raw.len() > 300_000 { return Err("Page data exceeds the supported size.".into()); }
    let result: Value = serde_json::from_str(&raw).map_err(|e| format!("The page returned unreadable data: {e}"))?;
    if let Some(error) = result["error"].as_str() { return Err(error.chars().take(500).collect()); }
    result.get("value").cloned().ok_or("The page returned no result.".into())
}

fn gate(app: &AppHandle, label: &str) -> Result<Arc<tokio::sync::Mutex<()>>, String> {
    window(app, label)?;
    app.state::<BrowserSessions>().0.lock().map_err(|e| e.to_string())?.get(label)
        .map(|session| session.gate.clone()).ok_or("This browser session is unavailable.".into())
}

#[tauri::command]
pub async fn read_browser_session(app: AppHandle, label: String) -> Result<PageSnapshot, String> { read(&app, &label).await }
pub async fn read(app: &AppHandle, label: &str) -> Result<PageSnapshot, String> {
    let _guard = gate(app, label)?.lock_owned().await;
    let id = uuid::Uuid::now_v7().to_string();
    let mut result = evaluate(app, label, json!({"operation":"read","snapshotId":id})).await?;
    result["label"] = json!(label); result["snapshotId"] = json!(id);
    let snapshot: PageSnapshot = serde_json::from_value(result).map_err(|e| e.to_string())?;
    if snapshot.actions.len() > 160 || snapshot.text.len() > 64_000 { return Err("Page data exceeds the supported size.".into()); }
    let state = app.state::<BrowserSessions>();
    let mut sessions = state.0.lock().map_err(|e| e.to_string())?;
    sessions.get_mut(label).ok_or("The browser session ended.")?.snapshot = Some(snapshot.clone());
    Ok(snapshot)
}

pub async fn interact(app: &AppHandle, args: &Value) -> Result<Value, String> {
    let label = args["label"].as_str().ok_or("Missing browser window.")?;
    let _guard = gate(app, label)?.lock_owned().await;
    let snapshot_id = args["snapshotId"].as_str().ok_or("Read the browser page before acting.")?;
    let node = args["node"].as_u64().ok_or("Choose a page control.")? as usize;
    let action = args["action"].as_str().ok_or("Choose an action.")?;
    {
        let state = app.state::<BrowserSessions>();
        let mut sessions = state.0.lock().map_err(|e| e.to_string())?;
        let session = sessions.get_mut(label).ok_or("The browser session ended.")?;
        let snapshot = session.snapshot.as_ref().ok_or("Read the page again before staging another action.")?;
        if snapshot.snapshot_id != snapshot_id { return Err("This preview is stale. Read the page and review a new action.".into()); }
        let element = snapshot.actions.iter().find(|element| element.node == node).ok_or("This control is no longer in the snapshot.")?;
        if args["url"].as_str() != Some(snapshot.url.as_str()) || args["control"].as_str() != Some(element.label.as_str()) {
            return Err("The reviewed page or control does not match this snapshot.".into());
        }
        if element.disabled || element.kind != action { return Err("The selected control does not support this action.".into()); }
        session.snapshot = None;
    }
    let mut request = args.clone(); request["operation"] = json!("act");
    evaluate(app, label, request).await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn browser_sessions_only_navigate_web_addresses() {
        for raw in ["https://example.com", "http://127.0.0.1:1420"] { assert!(allowed(&reqwest::Url::parse(raw).unwrap())); }
        for raw in ["file:///C:/Windows", "javascript:alert(1)", "https://name:secret@example.com", "tauri://localhost"] { assert!(!allowed(&reqwest::Url::parse(raw).unwrap())); }
    }
}
