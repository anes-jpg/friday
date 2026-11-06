//! Isolated WebView2 check: local page only, no FRIDAY services or user database.
use serde_json::{json, Value};
use std::time::Duration;
use tauri::Manager;
#[path = "../src/browser_session.rs"]
mod browser_session;

fn args(snapshot: &browser_session::PageSnapshot, control: &str, action: &str, value: &str) -> Result<Value, String> {
    let node = snapshot.actions.iter().find(|item| item.label == control).ok_or("Missing live control")?;
    Ok(json!({"label":snapshot.label,"snapshotId":snapshot.snapshot_id,"url":snapshot.url,"control":control,"node":node.node,"action":action,"value":value}))
}
async fn check(app: &tauri::AppHandle) -> Result<(), String> {
    let label = browser_session::open(app, "http://127.0.0.1:1420/tests/fixtures/browser-target.html")?;
    let mut ready = None;
    for _ in 0..40 {
        if let Ok(snapshot) = browser_session::read(app, &label).await {
            if snapshot.title == "FRIDAY native browser test" { ready = Some(snapshot); break; }
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    let snapshot = ready.ok_or("Local page did not load")?;
    if browser_session::list(app)?.len() != 1 { return Err("Session list did not match the open window".into()); }
    let fill = args(&snapshot, "Name", "fill", "Renée verified")?;
    let mut wrong_target = fill.clone(); wrong_target["url"] = json!("https://wrong.example");
    if browser_session::interact(app, &wrong_target).await.is_ok() { return Err("Wrong page was accepted".into()); }
    browser_session::interact(app, &fill).await?;
    if browser_session::interact(app, &fill).await.is_ok() { return Err("Snapshot was replayed".into()); }
    let snapshot = browser_session::read(app, &label).await?;
    if !snapshot.actions.iter().any(|item| item.label == "Name" && item.value == "Renée verified") { return Err("Input did not survive native readback".into()); }
    browser_session::interact(app, &args(&snapshot, "Save locally", "click", "")?).await?;
    let snapshot = browser_session::read(app, &label).await?;
    if !snapshot.text.contains("Saved locally") { return Err("Click did not update the page".into()); }
    let page = app.get_webview_window(&label).ok_or("Browser window disappeared")?;
    page.eval("document.getElementById('save').textContent = 'Changed target'").map_err(|e| e.to_string())?;
    if browser_session::interact(app, &args(&snapshot, "Save locally", "click", "")?).await.is_ok() { return Err("Changed control was accepted".into()); }
    page.close().map_err(|e| e.to_string())?;
    Ok(())
}
fn main() {
    let app = tauri::Builder::default().manage(browser_session::BrowserSessions::default())
        .setup(|app| {
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                let result = check(&handle).await;
                match &result { Ok(()) => println!("PASS: native WebView2 open/list/read/fill/click/readback, target binding, replay and stale-control rejection"), Err(error) => eprintln!("FAIL: {error}") }
                handle.exit(if result.is_ok() { 0 } else { 1 });
            });
            Ok(())
        }).build(tauri::generate_context!());
    match app { Ok(app) => app.run(|_, _| {}), Err(error) => { eprintln!("{error}"); std::process::exit(1); } }
}
