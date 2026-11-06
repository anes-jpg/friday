//! Isolated native regression: no FRIDAY services, settings, or user data are loaded.
use std::{
    thread,
    time::{Duration, Instant},
};
#[path = "../src/window_mode.rs"]
mod window_mode;

fn wait_for(mut predicate: impl FnMut() -> Result<bool, String>) -> Result<(), String> {
    let start = Instant::now();
    while !predicate()? {
        if start.elapsed() > Duration::from_secs(3) {
            return Err("Native window transition timed out".into());
        }
        thread::sleep(Duration::from_millis(25));
    }
    Ok(())
}

fn check(window: &tauri::WebviewWindow) -> Result<(), String> {
    let state = window_mode::WindowModeState::default();
    // --legacy proves this check catches the upstream maximized-window bug.
    let legacy = std::env::args().any(|arg| arg == "--legacy");
    for maximized in [true, false] {
        for spatial in [false, true] {
            if maximized {
                window.maximize()
            } else {
                window.unmaximize()
            }
            .map_err(|e| e.to_string())?;
            wait_for(|| Ok(window.is_maximized().map_err(|e| e.to_string())? == maximized))?;
            thread::sleep(Duration::from_millis(150));
            let size = window.outer_size().map_err(|e| e.to_string())?;
            let position = window.outer_position().map_err(|e| e.to_string())?;
            if legacy {
                window.set_fullscreen(true).map_err(|e| e.to_string())?;
            } else {
                state.set_fullscreen(window, true, spatial)?;
            }
            thread::sleep(Duration::from_millis(250));
            let actual = window.inner_size().map_err(|e| e.to_string())?;
            let monitor = window
                .current_monitor()
                .map_err(|e| e.to_string())?
                .ok_or("No monitor")?;
            println!("maximized={maximized}, spatial={spatial}: fullscreen client {actual:?}; monitor {:?}", monitor.size());
            if actual != *monitor.size() {
                return Err("Fullscreen client does not fill the monitor".into());
            }
            // Entering/exiting the control room inside existing fullscreen must retain restoration.
            state.set_fullscreen(window, true, true)?;
            state.set_fullscreen(window, true, false)?;
            state.set_fullscreen(window, false, false)?;
            wait_for(|| {
                Ok(!window.is_fullscreen().map_err(|e| e.to_string())?
                    && window.is_maximized().map_err(|e| e.to_string())? == maximized
                    && window.outer_size().map_err(|e| e.to_string())? == size
                    && window.outer_position().map_err(|e| e.to_string())? == position)
            })?;
            println!("Restored: {size:?} at {position:?}");
        }
    }
    Ok(())
}

fn main() {
    let mut context = tauri::generate_context!();
    context.config_mut().app.windows.clear();
    let app = tauri::Builder::default()
        .setup(|app| {
            let window = tauri::WebviewWindowBuilder::new(
                app,
                "fullscreen-check",
                tauri::WebviewUrl::External("about:blank".parse()?),
            )
            .title("FRIDAY fullscreen regression")
            .decorations(false)
            .transparent(true)
            .resizable(true)
            .inner_size(960.0, 640.0)
            .min_inner_size(640.0, 480.0)
            .build()?;
            let handle = app.handle().clone();
            thread::spawn(move || {
                let result = check(&window);
                if let Err(error) = &result {
                    eprintln!("FAIL: {error}");
                } else {
                    println!("PASS: native fullscreen fills the monitor");
                }
                handle.exit(if result.is_ok() { 0 } else { 1 });
            });
            Ok(())
        })
        .build(context);
    match app {
        Ok(app) => app.run(|_, _| {}),
        Err(error) => {
            eprintln!("{error}");
            std::process::exit(1);
        }
    }
}
