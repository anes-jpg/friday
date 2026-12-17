//! Explicit isolated fixture setup, never part of application startup.

use crate::dsh_office;
use crate::dsh_office_resources::{self, OfficeResourceControl, OfficeResourcePhase};
use std::fs::OpenOptions;
use std::io::Write;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

#[tokio::test]
#[ignore = "explicit pinned local archives and scratch cache required"]
async fn acquire_office_fixture_from_verified_archives() {
    assert_eq!(
        std::env::var("FRIDAY_OFFICE_ENGINE_SETUP").as_deref(),
        Ok("1")
    );
    let cache = PathBuf::from(
        std::env::var_os("FRIDAY_OFFICE_ENGINE_CACHE").expect("explicit scratch cache"),
    );
    let evidence = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../scratch/harness-office-engine-2026-12-02");
    let canonical = cache.canonicalize().expect("existing scratch cache");
    assert!(canonical.starts_with(evidence.canonicalize().expect("evidence root")));
    let control = Arc::new(OfficeResourceControl::default());
    let cancel_download = control.clone();
    let attempted_download = Arc::new(AtomicBool::new(false));
    let observed_download = attempted_download.clone();
    let progress = Arc::new(Mutex::new(Vec::new()));
    let observed_progress = progress.clone();
    let result = dsh_office_resources::acquire(
        &cache,
        true,
        control,
        Arc::new(move |event| {
            if matches!(event.phase, OfficeResourcePhase::Downloading) {
                // download() reports synchronously before a biased select whose
                // cancellation branch wins before the HTTP future is polled.
                observed_download.store(true, Ordering::Release);
                cancel_download.cancel();
            }
            let mut events = observed_progress.lock().expect("fixture progress");
            assert!(events.len() < 256, "bounded setup progress");
            events.push(event);
        }),
    )
    .await;
    let events = progress.lock().expect("recorded progress");
    let downloaded = events
        .iter()
        .map(|event| event.downloaded_bytes)
        .max()
        .unwrap_or(0);
    let report = serde_json::json!({
        "resourceIdentity": dsh_office::OFFICE_IDENTITY,
        "cacheDirectory": canonical,
        "success": result.is_ok(),
        "error": result.as_ref().err(),
        "downloadAttemptCancelledBeforeHttpPoll": attempted_download.load(Ordering::Acquire),
        "downloadedBytes": downloaded,
        "inventoryFiles": result.as_ref().ok().map(|inventory| inventory.files.len()),
        "progress": *events,
        "scope": "production acquire/repair and runtime verification in an isolated cache; no engine launched"
    });
    let path = evidence.join(format!("resource-setup-{}.json", uuid::Uuid::now_v7()));
    let mut file = OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(&path)
        .expect("new evidence file");
    file.write_all(&serde_json::to_vec_pretty(&report).expect("serialize setup evidence"))
        .expect("save setup evidence");
    println!("OFFICE_SETUP_EVIDENCE={}", path.display());
    assert!(
        !attempted_download.load(Ordering::Acquire),
        "fixture must contain every exact archive"
    );
    assert_eq!(downloaded, 0, "no resource download permitted");
    let inventory = result.expect("production isolated setup");
    drop(dsh_office::verify_runtime(&cache, &inventory).expect("installed runtime verifies"));
}
