//! Pure desktop geometry shared by the native command-island controller and tests.

#[derive(Clone, Debug, PartialEq)]
pub struct MonitorSnapshot {
    pub name: Option<String>,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub scale: f64,
}

impl MonitorSnapshot {
    pub fn contains(&self, x: f64, y: f64) -> bool {
        Region {
            x: f64::from(self.x),
            y: f64::from(self.y),
            width: f64::from(self.width),
            height: f64::from(self.height),
        }
        .contains(x, y)
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Viewport {
    pub physical_width: u32,
    pub physical_height: u32,
    pub logical_width: f64,
    pub logical_height: f64,
}

impl Viewport {
    pub fn contains(self, x: f64, y: f64) -> bool {
        Region {
            x: 0.0,
            y: 0.0,
            width: self.logical_width,
            height: self.logical_height,
        }
        .contains(x, y)
    }
}

/// Fit the actual native window, then derive the CSS viewport from those pixels.
pub fn fit_viewport(width: u32, height: u32, monitor: &MonitorSnapshot) -> Option<Viewport> {
    if width == 0
        || height == 0
        || monitor.width == 0
        || monitor.height == 0
        || !monitor.scale.is_finite()
        || monitor.scale <= 0.0
    {
        return None;
    }
    let physical_width = ((f64::from(width) * monitor.scale).round() as u32).min(monitor.width);
    let physical_height = ((f64::from(height) * monitor.scale).round() as u32).min(monitor.height);
    if physical_width == 0 || physical_height == 0 {
        return None;
    }
    Some(Viewport {
        physical_width,
        physical_height,
        logical_width: f64::from(physical_width) / monitor.scale,
        logical_height: f64::from(physical_height) / monitor.scale,
    })
}

/// Retain a named display across DPI, resolution and desktop-layout changes.
/// Without a unique name, an unchanged origin is the only portable identity.
pub fn retained_monitor_index(
    current: &MonitorSnapshot,
    available: &[MonitorSnapshot],
) -> Option<usize> {
    if let Some(name) = current.name.as_deref().filter(|name| !name.is_empty()) {
        let mut matches = available
            .iter()
            .enumerate()
            .filter(|(_, monitor)| monitor.name.as_deref() == Some(name));
        let (index, _) = matches.next()?;
        if matches.next().is_none() {
            return Some(index);
        }
    }
    available.iter().position(|monitor| {
        monitor.name == current.name && monitor.x == current.x && monitor.y == current.y
    })
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Region {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

impl Region {
    pub fn contains(self, x: f64, y: f64) -> bool {
        x >= self.x && y >= self.y && x < self.x + self.width && y < self.y + self.height
    }

    pub fn contains_rounded(self, x: f64, y: f64, radius: f64) -> bool {
        if !self.contains(x, y) {
            return false;
        }
        let radius = radius.min(self.width / 2.0).min(self.height / 2.0).max(0.0);
        let nearest_x = x.clamp(self.x + radius, self.x + self.width - radius);
        let nearest_y = y.clamp(self.y + radius, self.y + self.height - radius);
        (x - nearest_x).powi(2) + (y - nearest_y).powi(2) <= radius.powi(2)
    }
}

pub fn sensor(width: f64, position: &str, top_offset: u32) -> Region {
    let sensor_width = 184.0_f64.min((width - 24.0).max(0.0));
    let x = match position {
        "left" => 16.0,
        "right" => width - 16.0 - sensor_width,
        _ => (width - sensor_width) / 2.0,
    };
    Region {
        x,
        y: 0.0,
        width: sensor_width,
        height: f64::from(top_offset + 14),
    }
}

pub fn window_x(monitor_x: i32, monitor_width: u32, window_width: u32, position: &str) -> i32 {
    let remaining = monitor_width.saturating_sub(window_width) as i32;
    monitor_x
        + match position {
            "left" => 0,
            "right" => remaining,
            _ => remaining / 2,
        }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn display(
        name: Option<&str>,
        x: i32,
        y: i32,
        width: u32,
        height: u32,
        scale: f64,
    ) -> MonitorSnapshot {
        MonitorSnapshot {
            name: name.map(str::to_owned),
            x,
            y,
            width,
            height,
            scale,
        }
    }

    #[test]
    fn details_fit_a_short_display_at_one_hundred_fifty_percent_scale() {
        let monitor = display(Some("display-1"), 0, 0, 1366, 768, 1.5);
        let viewport = fit_viewport(480, 560, &monitor).expect("valid display");
        assert_eq!(viewport.physical_width, 720);
        assert_eq!(viewport.physical_height, 768);
        assert_eq!(viewport.logical_width, 480.0);
        assert_eq!(viewport.logical_height, 512.0);
    }

    #[test]
    fn narrow_displays_use_the_effective_fractional_sensor_width() {
        let monitor = display(Some("display-1"), 0, 0, 250, 768, 1.5);
        let viewport = fit_viewport(480, 560, &monitor).expect("valid display");
        assert_eq!(viewport.physical_width, 250);
        assert!((viewport.logical_width - 166.66666666666666).abs() < 0.0001);
        for (position, expected_x) in [("left", 16.0), ("center", 12.0), ("right", 8.0)] {
            let target = sensor(viewport.logical_width, position, 8);
            assert!((target.x - expected_x).abs() < 0.0001);
            assert!((target.width - (viewport.logical_width - 24.0)).abs() < 0.0001);
            assert!(target.x + target.width <= viewport.logical_width);
        }
    }

    #[test]
    fn capped_viewports_reject_hit_regions_beyond_the_display() {
        let monitor = display(Some("display-1"), 0, 0, 250, 768, 1.5);
        let viewport = fit_viewport(480, 560, &monitor).expect("valid display");
        let content = Region {
            x: 16.0,
            y: 72.0,
            width: 448.0,
            height: 480.0,
        };
        assert!(viewport.contains(32.0, 100.0) && content.contains(32.0, 100.0));
        assert!(content.contains(200.0, 100.0));
        assert!(!viewport.contains(200.0, 100.0));
        assert!(content.contains(32.0, 530.0));
        assert!(!viewport.contains(32.0, 530.0));
        assert!(!viewport.contains(viewport.logical_width, 100.0));
        assert!(!viewport.contains(32.0, viewport.logical_height));
        assert!(!viewport.contains(-1.0, 100.0));
        assert!(!viewport.contains(32.0, -1.0));
    }

    #[test]
    fn monitor_bounds_and_capped_alignment_allow_negative_desktop_origins() {
        let monitor = display(Some("display-1"), -250, -768, 250, 768, 1.5);
        assert!(monitor.contains(-250.0, -768.0));
        assert!(monitor.contains(-1.0, -1.0));
        assert!(!monitor.contains(0.0, -1.0));
        assert!(!monitor.contains(-1.0, 0.0));
        assert!(!monitor.contains(-251.0, -1.0));
        let viewport = fit_viewport(480, 560, &monitor).expect("valid display");
        for position in ["left", "center", "right"] {
            assert_eq!(
                window_x(monitor.x, monitor.width, viewport.physical_width, position),
                -250
            );
        }
    }

    #[test]
    fn retained_named_monitor_accepts_new_scale_resolution_and_origin() {
        let current = display(Some("display-2"), 1920, 0, 1920, 1080, 1.0);
        let changed = display(Some("display-2"), -1600, -900, 1600, 900, 1.5);
        let available = [display(Some("display-1"), 0, 0, 1920, 1080, 1.0), changed];
        assert_eq!(retained_monitor_index(&current, &available), Some(1));
        let refreshed = &available[1];
        let viewport = fit_viewport(480, 560, refreshed).expect("updated display");
        assert_eq!(
            window_x(
                refreshed.x,
                refreshed.width,
                viewport.physical_width,
                "right"
            ),
            -720
        );
    }

    #[test]
    fn removed_monitor_does_not_retain_an_unrelated_display_at_its_old_origin() {
        let current = display(Some("removed"), 0, 0, 1920, 1080, 1.0);
        let available = [display(Some("replacement"), 0, 0, 1920, 1080, 1.0)];
        assert_eq!(retained_monitor_index(&current, &available), None);
        assert_eq!(retained_monitor_index(&current, &[]), None);
    }

    #[test]
    fn ambiguous_and_unnamed_monitors_require_the_same_origin() {
        let duplicate = display(Some("display"), 1920, 0, 1920, 1080, 1.0);
        let available = [
            display(Some("display"), 0, 0, 1920, 1080, 1.0),
            display(Some("display"), 1920, 0, 2560, 1440, 1.5),
        ];
        assert_eq!(retained_monitor_index(&duplicate, &available), Some(1));
        let unnamed = display(None, -1920, 0, 1920, 1080, 1.0);
        assert_eq!(
            retained_monitor_index(&unnamed, &[display(None, -1920, 0, 2560, 1440, 1.5)]),
            Some(0)
        );
        assert_eq!(
            retained_monitor_index(&unnamed, &[display(None, 0, 0, 1920, 1080, 1.0)]),
            None
        );
    }

    #[test]
    fn invalid_scales_and_empty_dimensions_fail_closed() {
        let valid = display(Some("display-1"), 0, 0, 1920, 1080, 1.0);
        for scale in [0.0, -1.0, f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
            let monitor = MonitorSnapshot {
                scale,
                ..valid.clone()
            };
            assert_eq!(fit_viewport(480, 560, &monitor), None);
        }
        assert_eq!(fit_viewport(0, 560, &valid), None);
        assert_eq!(fit_viewport(480, 0, &valid), None);
        assert_eq!(
            fit_viewport(
                480,
                560,
                &MonitorSnapshot {
                    width: 0,
                    ..valid.clone()
                }
            ),
            None
        );
        assert_eq!(
            fit_viewport(480, 560, &MonitorSnapshot { height: 0, ..valid }),
            None
        );
    }

    #[test]
    fn tucked_sensor_matches_the_css_target_without_capturing_margins() {
        let target = sensor(184.0, "center", 8);
        assert!(target.contains(12.0, 0.0));
        assert!(target.contains(171.0, 21.0));
        assert!(!target.contains(11.0, 10.0));
        assert!(!target.contains(100.0, 22.0));
    }

    #[test]
    fn expanded_sensor_tracks_each_alignment_and_top_offset() {
        assert_eq!(sensor(480.0, "left", 32).x, 16.0);
        assert_eq!(sensor(480.0, "center", 0).x, 148.0);
        assert_eq!(sensor(480.0, "right", 8).x, 280.0);
        assert_eq!(sensor(480.0, "left", 32).height, 46.0);
    }

    #[test]
    fn desktop_positioning_handles_negative_monitor_origins_and_dpi_scaled_widths() {
        assert_eq!(window_x(-1920, 1920, 600, "left"), -1920);
        assert_eq!(window_x(-1920, 1920, 600, "center"), -1260);
        assert_eq!(window_x(-1920, 1920, 600, "right"), -600);
        assert_eq!(window_x(1920, 2560, 720, "center"), 2840);
        assert_eq!(window_x(0, 300, 480, "right"), 0);
    }

    #[test]
    fn visible_regions_exclude_transparent_panel_gaps() {
        let island = Region {
            x: 44.0,
            y: 8.0,
            width: 392.0,
            height: 48.0,
        };
        let panel = Region {
            x: 16.0,
            y: 72.0,
            width: 448.0,
            height: 400.0,
        };
        assert!(island.contains(100.0, 10.0));
        assert!(panel.contains(100.0, 100.0));
        assert!(![island, panel]
            .iter()
            .any(|region| region.contains(100.0, 64.0)));
        assert!(![island, panel]
            .iter()
            .any(|region| region.contains(8.0, 100.0)));
    }

    #[test]
    fn rounded_glass_corners_pass_clicks_through() {
        let island = Region {
            x: 44.0,
            y: 8.0,
            width: 392.0,
            height: 48.0,
        };
        assert!(!island.contains_rounded(45.0, 9.0, 16.0));
        assert!(island.contains_rounded(60.0, 9.0, 16.0));
        assert!(island.contains_rounded(240.0, 32.0, 16.0));
        assert!(!island.contains_rounded(435.0, 55.0, 16.0));
    }
}
