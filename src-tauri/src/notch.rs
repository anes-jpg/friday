//! Native, non-activating companion overlay for work outside FRIDAY.
//! A global cursor sensor can reveal a fully click-through tucked webview.
use crate::notch_geometry::{self, MonitorSnapshot, Region};
use serde::{Deserialize, Serialize};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, State};

#[derive(Clone, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HitRegion {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

#[derive(Clone, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NotchInput {
    enabled: bool,
    reveal_on_hover: bool,
    position: String,
    top_offset: u32,
    width: u32,
    height: u32,
    regions: Vec<HitRegion>,
}

impl NotchInput {
    fn validate(&self) -> Result<(), String> {
        if !matches!(self.position.as_str(), "left" | "center" | "right")
            || !(184..=480).contains(&self.width)
            || !(22..=560).contains(&self.height)
            || ![0, 4, 8, 12, 16, 24, 32].contains(&self.top_offset)
            || self.regions.len() > 4
        {
            return Err("Invalid command island geometry.".into());
        }
        for region in &self.regions {
            if ![region.x, region.y, region.width, region.height]
                .iter()
                .all(|n| n.is_finite())
                || region.x < 0.0
                || region.y < 0.0
                || region.width <= 0.0
                || region.height <= 0.0
                || region.x + region.width > f64::from(self.width) + 1.0
                || region.y + region.height > f64::from(self.height) + 1.0
            {
                return Err("Command island hit regions must stay within its viewport.".into());
            }
        }
        Ok(())
    }
}

#[derive(Clone, Default)]
pub struct NotchController {
    input: Arc<Mutex<Option<NotchInput>>>,
    stopped: Arc<AtomicBool>,
}

#[derive(Clone, Serialize)]
struct PointerState {
    inside: bool,
}
#[derive(Clone, Serialize)]
struct Availability {
    suppressed: bool,
}

#[tauri::command]
pub async fn configure_notch(
    input: NotchInput,
    state: State<'_, NotchController>,
) -> Result<(), String> {
    input.validate()?;
    *state.input.lock().map_err(|e| e.to_string())? = Some(input);
    Ok(())
}

impl NotchController {
    pub fn stop(&self) {
        self.stopped.store(true, Ordering::Release);
    }

    pub fn start(&self, app: AppHandle) -> Result<(), String> {
        let controller = self.clone();
        std::thread::Builder::new()
            .name("friday-notch".into())
            .spawn(move || {
                let mut desktop = DesktopState::default();
                let mut error_reported = false;
                while !controller.stopped.load(Ordering::Acquire) {
                    let input = controller.input.lock().ok().and_then(|value| value.clone());
                    if let Some(input) = input {
                        match desktop.update(&app, &input) {
                            Ok(()) => error_reported = false,
                            Err(error) if !error_reported => {
                                desktop.fail_closed(&app);
                                tracing::warn!("Command island desktop update failed: {error}");
                                error_reported = true;
                            }
                            Err(_) => desktop.fail_closed(&app),
                        }
                    }
                    std::thread::sleep(Duration::from_millis(60));
                }
            })
            .map(|_| ())
            .map_err(|error| error.to_string())
    }
}

#[derive(Default)]
struct DesktopState {
    monitor: Option<MonitorSnapshot>,
    monitor_checked_at: Option<Instant>,
    geometry: Option<(i32, i32, u32, u32)>,
    shown: bool,
    ignoring: Option<bool>,
    inside: Option<bool>,
    suppressed: Option<bool>,
    previous_input: Option<NotchInput>,
}

impl DesktopState {
    fn update(&mut self, app: &AppHandle, input: &NotchInput) -> Result<(), String> {
        let Some(window) = app.get_webview_window("notch") else {
            return Ok(());
        };
        let suppressed = friday_is_foreground();
        if !input.enabled || suppressed {
            self.publish_availability(&window, input, suppressed)?;
            self.set_pointer(&window, false)?;
            self.set_ignoring(&window, true)?;
            if self.shown {
                window.hide().map_err(|e| e.to_string())?;
                self.shown = false;
            }
            return Ok(());
        }

        let cursor = app.cursor_position().map_err(|e| e.to_string())?;
        self.refresh_monitor(app, input, cursor.x, cursor.y)?;
        let monitor = self
            .monitor
            .as_ref()
            .ok_or("No display is available for the command island.")?;
        let scale = monitor.scale;
        let viewport = notch_geometry::fit_viewport(input.width, input.height, monitor)
            .ok_or("The command island display has invalid dimensions or scale.")?;
        let size = PhysicalSize::new(viewport.physical_width, viewport.physical_height);
        let position = PhysicalPosition::new(
            notch_geometry::window_x(monitor.x, monitor.width, size.width, &input.position),
            monitor.y,
        );
        let geometry = (position.x, position.y, size.width, size.height);
        if self.geometry != Some(geometry) {
            self.set_ignoring(&window, true)?;
            // Move onto the retained display before applying its physical size.
            // A cross-DPI move may otherwise rescale the size we just requested.
            window.set_position(position).map_err(|e| e.to_string())?;
            window.set_size(size).map_err(|e| e.to_string())?;
            self.geometry = Some(geometry);
        }
        self.publish_availability(&window, input, false)?;
        if !self.shown {
            window.show().map_err(|e| e.to_string())?;
            self.shown = true;
        }

        let x = (cursor.x - f64::from(position.x)) / scale;
        let y = (cursor.y - f64::from(position.y)) / scale;
        let inside_viewport = viewport.contains(x, y);
        let over_content = inside_viewport
            && input.regions.iter().any(|r| {
                Region {
                    x: r.x,
                    y: r.y,
                    width: r.width,
                    height: r.height,
                }
                .contains_rounded(x, y, 16.0)
            });
        let over_sensor = inside_viewport
            && input.reveal_on_hover
            && notch_geometry::sensor(viewport.logical_width, &input.position, input.top_offset)
                .contains(x, y);
        // Empty margins and the invisible sensor always pass input to the app underneath.
        self.set_ignoring(&window, !over_content)?;
        self.set_pointer(&window, over_sensor || over_content)
    }

    fn refresh_monitor(
        &mut self,
        app: &AppHandle,
        input: &NotchInput,
        x: f64,
        y: f64,
    ) -> Result<(), String> {
        let refresh_due = self
            .monitor_checked_at
            .is_none_or(|checked| checked.elapsed() >= Duration::from_millis(500));
        let follow_cursor = input.width == 184 && input.regions.is_empty();
        let cursor_on_retained = self
            .monitor
            .as_ref()
            .is_some_and(|monitor| monitor.contains(x, y));
        if self.monitor.is_some() && !refresh_due && (!follow_cursor || cursor_on_retained) {
            return Ok(());
        }

        let previous = self.monitor.clone();
        let mut next = None;
        if !follow_cursor {
            if let Some(current) = previous.as_ref() {
                let available: Vec<_> = app
                    .available_monitors()
                    .map_err(|e| e.to_string())?
                    .iter()
                    .map(monitor_snapshot)
                    .collect();
                next = notch_geometry::retained_monitor_index(current, &available)
                    .and_then(|index| available.get(index).cloned());
            }
        }
        // A removed/unidentifiable display falls back to the user's current display.
        if next.is_none() {
            let cursor_monitor = app.monitor_from_point(x, y).map_err(|e| e.to_string())?;
            let fallback = match cursor_monitor {
                Some(monitor) => Some(monitor),
                None => app.primary_monitor().map_err(|e| e.to_string())?,
            };
            next = fallback.as_ref().map(monitor_snapshot);
        }
        self.monitor = next;
        self.monitor_checked_at = Some(Instant::now());
        if self.monitor != previous {
            self.geometry = None;
        }
        Ok(())
    }

    fn publish_availability(
        &mut self,
        window: &tauri::WebviewWindow,
        input: &NotchInput,
        suppressed: bool,
    ) -> Result<(), String> {
        if self.suppressed != Some(suppressed) || self.previous_input.as_ref() != Some(input) {
            window
                .emit("friday:notch-availability", Availability { suppressed })
                .map_err(|e| e.to_string())?;
            self.suppressed = Some(suppressed);
            self.previous_input = Some(input.clone());
        }
        Ok(())
    }

    fn fail_closed(&mut self, app: &AppHandle) {
        let Some(window) = app.get_webview_window("notch") else {
            return;
        };
        // A failed cursor read must never leave a stale interactive rectangle
        // above another application. Retry normal geometry only after recovery.
        let _ = self.set_ignoring(&window, true);
        let _ = self.set_pointer(&window, false);
        if self.shown && window.hide().is_ok() {
            self.shown = false;
        }
        if self.suppressed != Some(true) {
            let _ = window.emit(
                "friday:notch-availability",
                Availability { suppressed: true },
            );
            self.suppressed = Some(true);
        }
        self.monitor = None;
        self.monitor_checked_at = None;
        self.geometry = None;
        self.previous_input = None;
    }

    fn set_pointer(&mut self, window: &tauri::WebviewWindow, inside: bool) -> Result<(), String> {
        if self.inside != Some(inside) {
            window
                .emit("friday:notch-pointer", PointerState { inside })
                .map_err(|e| e.to_string())?;
            self.inside = Some(inside);
        }
        Ok(())
    }

    fn set_ignoring(&mut self, window: &tauri::WebviewWindow, ignore: bool) -> Result<(), String> {
        if self.ignoring != Some(ignore) {
            window
                .set_ignore_cursor_events(ignore)
                .map_err(|e| e.to_string())?;
            self.ignoring = Some(ignore);
        }
        Ok(())
    }
}

fn monitor_snapshot(monitor: &tauri::Monitor) -> MonitorSnapshot {
    MonitorSnapshot {
        name: monitor.name().cloned(),
        x: monitor.position().x,
        y: monitor.position().y,
        width: monitor.size().width,
        height: monitor.size().height,
        scale: monitor.scale_factor(),
    }
}

#[cfg(target_os = "windows")]
fn friday_is_foreground() -> bool {
    use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId};
    // Read-only foreground identity; no focus, hooks, or input synthesis.
    unsafe {
        let foreground = GetForegroundWindow();
        let mut process_id = 0;
        GetWindowThreadProcessId(foreground, Some(&mut process_id));
        process_id == std::process::id()
    }
}

#[cfg(not(target_os = "windows"))]
fn friday_is_foreground() -> bool {
    false
}
