use std::{collections::HashSet, sync::Mutex};

#[derive(Default)]
pub struct WindowModeState {
    restore_maximized: Mutex<HashSet<String>>,
}

impl WindowModeState {
    pub fn set_fullscreen(
        &self,
        window: &tauri::WebviewWindow,
        target: bool,
        spatial: bool,
    ) -> Result<bool, String> {
        let mut restore = self.restore_maximized.lock().map_err(|e| e.to_string())?;
        let entering = target && !window.is_fullscreen().map_err(|e| e.to_string())?;

        #[cfg(target_os = "windows")]
        if spatial {
            window_vibrancy::clear_mica(window).map_err(|e| e.to_string())?;
        }

        // Tao 0.37's borderless WM_NCCALCSIZE clamps maximized windows to rcWork,
        // even in fullscreen. Restore first so the client can fill the monitor.
        if entering && window.is_maximized().map_err(|e| e.to_string())? {
            window.unmaximize().map_err(|e| e.to_string())?;
            restore.insert(window.label().to_owned());
        }
        if let Err(error) = window.set_fullscreen(target) {
            if entering && restore.contains(window.label()) {
                window.maximize().map_err(|restore_error| {
                    format!("{error}; restoring window: {restore_error}")
                })?;
                restore.remove(window.label());
            }
            return Err(error.to_string());
        }
        if !target && restore.contains(window.label()) {
            window.maximize().map_err(|e| e.to_string())?;
            restore.remove(window.label());
        }

        #[cfg(target_os = "windows")]
        if !spatial {
            let _ = window_vibrancy::apply_mica(window, None);
        }
        window.is_fullscreen().map_err(|e| e.to_string())
    }
}
