use crate::capture_shortcut_core::{require_main_window, CaptureShortcutRegistry};
use serde::Serialize;
use std::sync::{atomic::Ordering, Mutex};
use tauri::{ipc::Channel, AppHandle, State, WebviewWindow};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

#[derive(Default)]
pub struct CaptureShortcutRuntime(Mutex<CaptureShortcutRegistry>);

#[derive(Clone, Serialize)]
pub struct CaptureShortcutEvent {
    owner: String,
    state: &'static str,
}

fn release(app: &AppHandle, shortcut: &str) -> Result<(), String> {
    let parsed = shortcut
        .parse::<Shortcut>()
        .map_err(|error| error.to_string())?;
    app.global_shortcut()
        .unregister(parsed)
        .map_err(|error| error.to_string())
}

/// Claim a page session; the native owner survives a WebView reload, the old JS does not.
#[tauri::command]
pub fn capture_shortcut_claim(
    window: WebviewWindow,
    app: AppHandle,
    state: State<'_, CaptureShortcutRuntime>,
) -> Result<String, String> {
    require_main_window(window.label())?;
    let session = uuid::Uuid::now_v7().to_string();
    state
        .0
        .lock()
        .map_err(|_| "Shortcut ownership is unavailable; restart FRIDAY.".to_string())?
        .claim(session.clone(), |shortcut| release(&app, shortcut))?;
    Ok(session)
}

#[tauri::command]
pub fn capture_shortcut_register(
    window: WebviewWindow,
    app: AppHandle,
    state: State<'_, CaptureShortcutRuntime>,
    session: String,
    owner: String,
    shortcut: String,
    handler: Channel<CaptureShortcutEvent>,
) -> Result<(), String> {
    require_main_window(window.label())?;
    let parsed = shortcut
        .parse::<Shortcut>()
        .map_err(|error| error.to_string())?;
    let event_owner = owner.clone();
    let mut registry = state
        .0
        .lock()
        .map_err(|_| "Shortcut ownership is unavailable; restart FRIDAY.".to_string())?;
    registry.register(
        &session,
        owner,
        shortcut,
        |key| release(&app, key),
        |active| {
            app.global_shortcut()
                .on_shortcut(parsed, move |_app, _shortcut, event| {
                    if active.load(Ordering::Acquire) {
                        let _ = handler.send(CaptureShortcutEvent {
                            owner: event_owner.clone(),
                            state: if event.state == ShortcutState::Pressed {
                                "Pressed"
                            } else {
                                "Released"
                            },
                        });
                    }
                })
                .map_err(|error| error.to_string())
        },
    )
}

#[tauri::command]
pub fn capture_shortcut_release(
    window: WebviewWindow,
    app: AppHandle,
    state: State<'_, CaptureShortcutRuntime>,
    session: String,
    owner: String,
) -> Result<bool, String> {
    require_main_window(window.label())?;
    let mut registry = state
        .0
        .lock()
        .map_err(|_| "Shortcut ownership is unavailable; restart FRIDAY.".to_string())?;
    registry.release(&session, &owner, |shortcut| release(&app, shortcut))
}
