use std::fs::{File, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use std::time::{Instant, SystemTime, UNIX_EPOCH};

static STARTED: OnceLock<Instant> = OnceLock::new();
static TRACE: OnceLock<Option<Mutex<File>>> = OnceLock::new();

pub fn mark(phase: &str) {
    let started = STARTED.get_or_init(Instant::now);
    let trace = TRACE.get_or_init(|| {
        let path = std::env::var_os("FRIDAY_BOOT_TRACE").map(PathBuf::from)?;
        OpenOptions::new()
            .create(true)
            .append(true)
            .open(path)
            .ok()
            .map(Mutex::new)
    });
    let Some(trace) = trace else { return };
    let Ok(mut file) = trace.lock() else { return };
    let elapsed_us = started.elapsed().as_micros();
    let unix_us = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_micros());
    let _ = writeln!(file, "{phase}\t{elapsed_us}\t{unix_us}");
}
