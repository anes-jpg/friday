use super::*;

fn every() -> ValidatedPlannerRecord {
    protocol::record_result(json!({"record":{"id":"fixture","kind":"every","title":"Fixture","prompt":"Do the fixture","everySeconds":60,"scheduledAt":"2026-12-02T00:00:00.000Z"}})).expect("typed fixture")
}
fn response(payload: Value) -> Vec<u8> {
    let value = json!({"protocolVersion":1,"requestId":"r1","plannerIdentity":PLANNER_IDENTITY,"dialect":DIALECT,"ok":true,"result":payload});
    let mut bytes = serde_json::to_vec(&value).expect("JSON fixture");
    bytes.push(b'\n');
    bytes
}

#[test]
fn protocol_accepts_one_bound_response() {
    assert_eq!(
        protocol::parse_response(&response(json!({"fixture":true})), "r1"),
        Ok(json!({"fixture":true}))
    );
    assert!(protocol::parse_response(&response(json!({})), "other").is_err());
}

#[test]
fn protocol_rejects_duplicate_and_reserved_fields_before_value_decoding() {
    for bytes in [
        br#"{"x":1,"x":2}"#.as_slice(),
        br#"{"x":1,"\u0078":2}"#,
        br#"{"nested":{"constructor":1}}"#,
        br#"{"a":[{"__proto__":0}]}"#,
    ] {
        assert!(
            protocol::strict_json(bytes).is_err(),
            "{}",
            String::from_utf8_lossy(bytes)
        );
    }
}

#[test]
fn protocol_rejects_extra_lines_bom_cr_trailing_json_and_lossy_utf8() {
    let valid = response(json!({}));
    let mut extra_line = valid.clone();
    extra_line.push(b'\n');
    let mut bom = vec![0xef, 0xbb, 0xbf];
    bom.extend_from_slice(&valid);
    let mut cr = valid.clone();
    cr.insert(cr.len() - 1, b'\r');
    let mut extra_json = valid[..valid.len() - 1].to_vec();
    extra_json.extend_from_slice(b"{}\n");
    for bytes in [
        extra_line,
        bom,
        cr,
        extra_json,
        vec![b'{', 0xff, b'}', b'\n'],
        valid[..valid.len() - 1].to_vec(),
        vec![],
    ] {
        assert!(protocol::parse_response(&bytes, "r1").is_err());
    }
}

#[test]
fn protocol_requires_exact_identity_version_and_envelope_fields() {
    for (key, replacement) in [
        ("protocolVersion", json!(2)),
        ("plannerIdentity", json!("another-planner")),
        ("dialect", json!("different")),
        ("ok", Value::Null),
        ("unknown", json!(true)),
    ] {
        let mut value: Value = serde_json::from_slice(&response(json!({}))).expect("fixture");
        value[key] = replacement;
        let mut bytes = serde_json::to_vec(&value).expect("fixture");
        bytes.push(b'\n');
        assert!(protocol::parse_response(&bytes, "r1").is_err(), "{key}");
    }
}

#[test]
fn protocol_enforces_structural_and_safe_integer_budgets() {
    assert!(protocol::strict_json(b"9007199254740992").is_err());
    assert!(protocol::strict_json(b"-9007199254740992").is_err());
    assert!(protocol::strict_json(b"1.5").is_err());
    assert!(protocol::strict_json(b"[1] true").is_err());
    let nested = format!("{}0{}", "[".repeat(14), "]".repeat(14));
    assert!(protocol::strict_json(nested.as_bytes()).is_err());
    let wide = format!("[{}]", vec!["0"; 4097].join(","));
    assert!(protocol::strict_json(wide.as_bytes()).is_err());
    assert!(protocol::strict_json(b"{\"valid\":[1,true,null,\"ok\"]}").is_ok());
}

#[test]
fn planner_refusal_remains_failure_even_when_time_range_is_exhausted() {
    let mut bytes = serde_json::to_vec(&json!({"protocolVersion":1,"requestId":"r1","plannerIdentity":PLANNER_IDENTITY,"dialect":DIALECT,"ok":false,"error":{"category":"input","code":"time_out_of_range","message":"No future occurrence."}})).expect("fixture");
    bytes.push(b'\n');
    assert_eq!(
        protocol::parse_response(&bytes, "r1"),
        Err(PlannerHostError::PlannerRefusal {
            category: "input".into(),
            code: "time_out_of_range".into()
        })
    );
}

#[test]
fn native_timing_maps_all_seven_matching_selectors() {
    use crate::harness_schedule_types::HarnessAtInput;
    let cases = [
        (
            HarnessTiming::After { after_seconds: 2 },
            json!({"kind":"after","after_seconds":2}),
        ),
        (
            HarnessTiming::At {
                at: HarnessAtInput::Offset("2026-12-03T00:00:00Z".into()),
            },
            json!({"kind":"at","at":"2026-12-03T00:00:00Z"}),
        ),
        (
            HarnessTiming::Every { every_seconds: 60 },
            json!({"kind":"every","every_seconds":60}),
        ),
        (
            HarnessTiming::Daily {
                time: "09:00:00".into(),
                time_zone: "UTC".into(),
            },
            json!({"kind":"daily","daily":{"time":"09:00:00","time_zone":"UTC"}}),
        ),
        (
            HarnessTiming::Weekly {
                time: "09:00:00".into(),
                time_zone: "UTC".into(),
                weekdays: vec![1, 7],
            },
            json!({"kind":"weekly","weekly":{"time":"09:00:00","time_zone":"UTC","weekdays":[1,7]}}),
        ),
        (
            HarnessTiming::Cron {
                expression: "0 9 * * *".into(),
                time_zone: "UTC".into(),
            },
            json!({"kind":"cron","cron":{"expression":"0 9 * * *","time_zone":"UTC"}}),
        ),
        (
            HarnessTiming::Rrule {
                expression: "DTSTART:20261202T000000Z\nRRULE:FREQ=DAILY".into(),
            },
            json!({"kind":"rrule","rrule":"DTSTART:20261202T000000Z\nRRULE:FREQ=DAILY"}),
        ),
    ];
    for (timing, expected) in cases {
        assert_eq!(protocol::timing_value(&timing), Ok(expected));
    }
    assert!(protocol::timing_value(&HarnessTiming::Every {
        every_seconds: u64::MAX
    })
    .is_err());
    let local = HarnessTiming::At {
        at: HarnessAtInput::Local {
            date: "2026-12-03".into(),
            time: "09:00:00".into(),
            time_zone: "Africa/Lagos".into(),
        },
    };
    assert_eq!(
        protocol::timing_value(&local).expect("local timing")["at"]["time_zone"],
        "Africa/Lagos"
    );
}

#[test]
fn cursor_overlays_only_committed_due_without_changing_stored_rule() {
    let record = every();
    let original = record.as_json().clone();
    let due = record.scheduled_at_ms() + 3_600_000;
    let cursor = PlannerCursor::new(record, due).expect("cursor");
    let mut overlaid = cursor.overlaid_record().expect("overlay");
    assert_eq!(overlaid["scheduledAt"], "2026-12-02T01:00:00.000Z");
    overlaid["scheduledAt"] = original["scheduledAt"].clone();
    assert_eq!(overlaid, original);
    assert_eq!(cursor.record.as_json(), &original);
}

#[test]
fn record_rejects_unknown_fields_noncanonical_instants_and_unsorted_days() {
    let mut value = json!({"record":every().into_json()});
    value["record"]["extra"] = json!(true);
    assert!(protocol::record_result(value).is_err());
    for instant in [
        "2026-12-02T00:00:00Z",
        "2026-12-02T01:00:00.000+01:00",
        "2026-02-30T00:00:00.000Z",
        "0000-01-01T00:00:00.000Z",
    ] {
        let mut value = json!({"record":every().into_json()});
        value["record"]["scheduledAt"] = json!(instant);
        assert!(protocol::record_result(value).is_err(), "{instant}");
    }
    let value = json!({"record":{"id":"fixture","kind":"weekly","title":"Fixture","prompt":"Do","time":"09:00:00.000","timeZone":"UTC","weekdays":[7,1],"scheduledAt":"2026-12-02T00:00:00.000Z"}});
    assert!(protocol::record_result(value).is_err());
}

#[test]
fn preview_requires_increasing_instants_starting_at_committed_cursor() {
    let floor = every().scheduled_at_ms();
    let rows = json!({"occurrences":[{"at":"2026-12-02T00:00:00.000Z","local":"2026-12-02T00:00:00+00:00"},{"at":"2026-12-02T00:01:00.000Z","local":"2026-12-02T00:01:00+00:00"}],"exhausted":false});
    assert!(protocol::preview_result(rows.clone(), floor, 2).is_ok());
    assert!(protocol::preview_result(rows.clone(), floor + 1, 2).is_err());
    assert!(protocol::preview_result(rows.clone(), floor, 3).is_err());
    let mut repeated = rows;
    repeated["occurrences"][1]["at"] = json!("2026-12-02T00:00:00.000Z");
    assert!(protocol::preview_result(repeated, floor, 2).is_err());
}

#[test]
fn resolution_counts_fixed_interval_skips_exactly_and_keeps_calendar_unknown() {
    let record = every();
    let floor = record.scheduled_at_ms();
    let cursor = PlannerCursor::new(record, floor).expect("cursor");
    let value = json!({"occurrenceAt":"2026-12-02T00:03:00.000Z","nextScheduledAt":"2026-12-02T00:04:00.000Z","coalesced":true,"exhausted":false});
    let resolved =
        protocol::resolution_result(value.clone(), &cursor, floor + 190_000).expect("resolution");
    assert_eq!(resolved.into_decision().coalesced_count, Some(3));
    let mut calendar = every();
    calendar.value["kind"] = json!("daily");
    let calendar = PlannerCursor::new(calendar, floor).expect("calendar");
    assert_eq!(
        protocol::resolution_result(value, &calendar, floor + 190_000)
            .expect("calendar resolution")
            .into_decision()
            .coalesced_count,
        None
    );
}

#[test]
fn resolution_rejects_contradictory_floor_future_exhaustion_and_coalescing() {
    let record = every();
    let floor = record.scheduled_at_ms();
    let cursor = PlannerCursor::new(record, floor).expect("cursor");
    let base = json!({"occurrenceAt":"2026-12-02T00:03:00.000Z","nextScheduledAt":"2026-12-02T00:04:00.000Z","coalesced":true,"exhausted":false});
    for (key, replacement) in [
        ("occurrenceAt", json!("2026-12-01T23:59:00.000Z")),
        ("occurrenceAt", json!("2026-12-02T00:03:11.000Z")),
        ("nextScheduledAt", json!("2026-12-02T00:03:00.000Z")),
        ("coalesced", json!(false)),
        ("exhausted", json!(true)),
        ("nextScheduledAt", Value::Null),
    ] {
        let mut value = base.clone();
        value[key] = replacement;
        assert!(
            protocol::resolution_result(value, &cursor, floor + 190_000).is_err(),
            "{key}"
        );
    }
}

#[test]
fn terminal_oneshot_retains_committed_occurrence_and_zero_skips() {
    let mut record = every();
    record
        .value
        .as_object_mut()
        .expect("record")
        .remove("everySeconds");
    record.value["kind"] = json!("at");
    let floor = record.scheduled_at_ms();
    let cursor = PlannerCursor::new(record, floor).expect("cursor");
    let value =
        json!({"occurrenceAt":"2026-12-02T00:00:00.000Z","coalesced":false,"exhausted":true});
    let result = protocol::resolution_result(value, &cursor, floor + 190_000).expect("one-shot");
    assert_eq!(result.next_due_ms, None);
    assert_eq!(result.into_decision().coalesced_count, Some(0));
}

#[test]
fn caller_drop_signals_stop_and_safe_epoch_bounds_are_exact() {
    let control = Arc::new(PlannerControl::new());
    {
        let _guard = CallerGuard(Some(control.clone()));
        assert!(control.check().is_ok());
    }
    assert_eq!(control.check(), Err(PlannerHostError::Cancelled));
    assert!(protocol::format_epoch(-62_135_596_800_000).is_ok());
    assert!(protocol::format_epoch(253_402_300_799_999).is_ok());
    assert!(protocol::format_epoch(-62_135_596_800_001).is_err());
    assert!(protocol::format_epoch(253_402_300_800_000).is_err());
}

#[tokio::test]
async fn status_does_not_mint_readiness_and_shutdown_is_idempotent() {
    let host = HarnessPlannerHost::new(PlannerRoots::new(
        "missing-package".into(),
        "missing-node".into(),
        "missing-license".into(),
    ));
    assert_eq!(host.status().state, PlannerState::Unverified);
    host.cancel_all_and_join().await.expect("empty host join");
    host.cancel_all_and_join().await.expect("repeated join");
    assert_eq!(host.status().state, PlannerState::Stopping);
}

#[tokio::test]
async fn resource_verification_finishes_before_process_deadlines_start() {
    let entered = tokio::time::Instant::now();
    // Simulate verification consuming more than the old entire process budget,
    // without sleeping or reading the real 87 MB runtime.
    let verified_at = entered + TOTAL_TIMEOUT + Duration::from_secs(1);
    let verified = Arc::new(AtomicBool::new(false));
    let check_verified = verified.clone();
    let (value, startup, deadline) = process_deadlines_after_verification(
        async move {
            verified.store(true, Ordering::Release);
            Ok("retained runtime")
        },
        move || {
            assert!(check_verified.load(Ordering::Acquire));
            verified_at
        },
    )
    .await
    .expect("verified process deadlines");
    assert_eq!(value, "retained runtime");
    assert_eq!(startup, verified_at + STARTUP_TIMEOUT);
    assert_eq!(deadline, verified_at + TOTAL_TIMEOUT);
    assert!(startup > entered + TOTAL_TIMEOUT);
}

#[tokio::test]
async fn resource_verification_failure_never_starts_process_clock() {
    let clock_read = Arc::new(AtomicBool::new(false));
    let check_clock = clock_read.clone();
    let result = process_deadlines_after_verification(
        async { Err::<(), _>(PlannerHostError::Integrity) },
        move || {
            clock_read.store(true, Ordering::Release);
            tokio::time::Instant::now()
        },
    )
    .await;
    assert!(matches!(result, Err(PlannerHostError::Integrity)));
    assert!(!check_clock.load(Ordering::Acquire));
}

#[tokio::test]
async fn resource_verification_cancelled_before_start_never_spawns_worker() {
    let control = Arc::new(PlannerControl::new());
    control.cancel();
    let invoked = Arc::new(AtomicBool::new(false));
    let check_invoked = invoked.clone();
    let result = verify_owned(control, Duration::from_secs(1), move |_| {
        invoked.store(true, Ordering::Release);
        Ok(())
    })
    .await;
    assert!(matches!(result, Err(PlannerHostError::Cancelled)));
    assert!(!check_invoked.load(Ordering::Acquire));
}

async fn assert_resource_verification_joined_before_return(timeout: bool) {
    struct HeldResource(Arc<AtomicBool>);
    impl Drop for HeldResource {
        fn drop(&mut self) {
            self.0.store(false, Ordering::Release);
        }
    }
    let control = Arc::new(PlannerControl::new());
    let stop = control.clone();
    let resource_held = Arc::new(AtomicBool::new(false));
    let worker_resource = resource_held.clone();
    let supervisor_held = Arc::new(AtomicBool::new(true));
    let supervisor_owner = HeldResource(supervisor_held.clone());
    let (started, starting) = tokio::sync::oneshot::channel();
    let (release, released) = std::sync::mpsc::channel();
    let budget = if timeout {
        Duration::ZERO
    } else {
        Duration::from_secs(2)
    };
    let mut task = tokio::spawn(async move {
        let _supervisor_owner = supervisor_owner;
        verify_owned(control, budget, move |_| {
            worker_resource.store(true, Ordering::Release);
            let resource = HeldResource(worker_resource);
            started.send(()).expect("worker entered");
            released
                .recv_timeout(Duration::from_secs(2))
                .expect("test releases blocking worker");
            Ok(resource)
        })
        .await
    });
    tokio::time::timeout(Duration::from_secs(1), starting)
        .await
        .expect("blocking verifier starts")
        .expect("worker started");
    if !timeout {
        stop.cancel();
    }
    tokio::time::timeout(Duration::from_secs(1), async {
        while stop.check().is_ok() {
            tokio::task::yield_now().await;
        }
    })
    .await
    .expect("verification observes timeout or cancellation");
    assert!(
        tokio::time::timeout(Duration::from_millis(20), &mut task)
            .await
            .is_err(),
        "verification cannot publish completion while its worker is retained"
    );
    assert!(resource_held.load(Ordering::Acquire));
    assert!(supervisor_held.load(Ordering::Acquire));
    release.send(()).expect("release retained verifier");
    let result = task.await.expect("verification supervisor joined");
    let expected = if timeout {
        PlannerHostError::VerificationTimeout
    } else {
        PlannerHostError::Cancelled
    };
    assert!(matches!(result, Err(error) if error == expected));
    assert!(!resource_held.load(Ordering::Acquire));
    assert!(!supervisor_held.load(Ordering::Acquire));
}

#[tokio::test]
async fn resource_verification_cancel_keeps_worker_and_supervisor_owned_until_join() {
    assert_resource_verification_joined_before_return(false).await;
}

#[tokio::test]
async fn resource_verification_timeout_keeps_worker_and_supervisor_owned_until_join() {
    assert_resource_verification_joined_before_return(true).await;
}

#[cfg(windows)]
pub(super) fn pinned_roots() -> PlannerRoots {
    let repository = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .expect("repository")
        .to_path_buf();
    let node_root = repository.join("scratch/harness-office-engine-2026-12-02/resource-cache-v1/1673119a184143432aa0138a31c3bf60fef9515d86e12aa89b9a901b2475ef71/office/node");
    PlannerRoots::new(
        repository.join("src-tauri/resources/harness-schedule-planner"),
        node_root.join("bin/node.exe"),
        node_root.join("LICENSE"),
    )
}

#[cfg(windows)]
#[tokio::test]
#[ignore = "requires existing exact cached Node; root coordinates offline native acceptance"]
async fn pinned_native_planner_roundtrip_and_cursor_edit() {
    let host = HarnessPlannerHost::new(pinned_roots());
    let now_ms = every().scheduled_at_ms();
    let record = host
        .normalize(
            PlannerNormalize {
                id: "native-fixture".into(),
                title: "Native fixture".into(),
                prompt: "Do the native fixture".into(),
                timing: HarnessTiming::Every { every_seconds: 60 },
                now_ms,
            },
            Arc::new(PlannerControl::new()),
        )
        .await
        .expect("pinned normalize");
    assert_eq!(record.scheduled_at_ms(), now_ms + 60_000);
    assert_eq!(host.status().state, PlannerState::Ready);
    let record = host
        .validate(record.into_json(), Arc::new(PlannerControl::new()))
        .await
        .expect("pinned validate");
    let cursor = PlannerCursor::new(record, now_ms + 3_600_000).expect("advanced cursor");
    let edited = host
        .update(
            PlannerUpdate {
                cursor,
                patch: PlannerPatch {
                    title: Some("Edited title".into()),
                    ..Default::default()
                },
                now_ms: now_ms + 3_700_000,
                resume: false,
            },
            Arc::new(PlannerControl::new()),
        )
        .await
        .expect("descriptive update");
    assert_eq!(edited.scheduled_at_ms(), now_ms + 3_600_000);
    let cursor = PlannerCursor::new(edited, now_ms + 3_600_000).expect("updated cursor");
    let preview = host
        .preview(
            PlannerPreview {
                cursor: cursor.clone(),
                limit: 3,
            },
            Arc::new(PlannerControl::new()),
        )
        .await
        .expect("pinned preview");
    assert_eq!(
        preview
            .occurrences
            .iter()
            .map(|item| item.at_ms)
            .collect::<Vec<_>>(),
        vec![now_ms + 3_600_000, now_ms + 3_660_000, now_ms + 3_720_000]
    );
    let resolved = host
        .resolve(
            PlannerResolve {
                cursor,
                accepted_at_ms: now_ms + 3_790_000,
            },
            Arc::new(PlannerControl::new()),
        )
        .await
        .expect("pinned resolve")
        .into_decision();
    assert_eq!(resolved.original_due_ms, now_ms + 3_600_000);
    assert_eq!(resolved.occurrence_at_ms, now_ms + 3_780_000);
    assert_eq!(resolved.next_due_ms, Some(now_ms + 3_840_000));
    assert_eq!(resolved.coalesced_count, Some(3));
    host.cancel_all_and_join()
        .await
        .expect("native host joined");
}

#[cfg(windows)]
#[tokio::test]
#[ignore = "requires existing exact cached Node; verifies caller-drop and global busy gate"]
async fn pinned_caller_drop_keeps_supervisor_until_host_join() {
    let host = HarnessPlannerHost::new(pinned_roots());
    let other = HarnessPlannerHost::new(pinned_roots());
    let running = host.clone();
    let now_ms = every().scheduled_at_ms();
    let normalize = move || PlannerNormalize {
        id: "caller-drop".into(),
        title: "Caller drop".into(),
        prompt: "Fixture".into(),
        timing: HarnessTiming::Every { every_seconds: 60 },
        now_ms,
    };
    let task = tokio::spawn(async move {
        running
            .normalize(normalize(), Arc::new(PlannerControl::new()))
            .await
    });
    let deadline = tokio::time::Instant::now() + Duration::from_secs(1);
    while host.status().state != PlannerState::Busy {
        assert!(
            tokio::time::Instant::now() < deadline,
            "supervisor admission did not occur"
        );
        tokio::task::yield_now().await;
    }
    assert!(matches!(
        other
            .normalize(normalize(), Arc::new(PlannerControl::new()))
            .await,
        Err(PlannerHostError::Busy)
    ));
    task.abort();
    let _ = task.await;
    host.cancel_all_and_join()
        .await
        .expect("caller-drop supervisor joined");
    let permit = INVOCATION_GATE
        .try_acquire()
        .expect("gate released only after join");
    drop(permit);
    other
        .cancel_all_and_join()
        .await
        .expect("unused manager closed");
}
