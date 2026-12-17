//! Pure preparation of an already admitted native schedule scope.
//!
//! The caller loads complete persisted group membership and binds the returned
//! policy/hash before reserving a turn. This module neither establishes storage
//! authority nor allocates a destination, reads a clock, or contacts a provider.

use crate::harness_schedule_types::{
    HarnessAttemptKey, HarnessCleanupState, HarnessDeliveryState, HarnessDestination,
    HarnessScheduleRun, HarnessScheduleTrigger, HarnessSessionTarget, HarnessTurnState,
    HARNESS_SCHEDULE_VERSION,
};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::HashSet;

// Versioned because the model-facing scheduled text differs from v1. Existing
// persisted frame receipts must never be silently rebound to another policy.
pub(crate) const DISPATCH_FRAME_POLICY: &str = "friday.harness-schedule.dispatch.v2";
const MAX_DISPATCH_PROMPT_BYTES: usize = 131_072;
const MAX_OCCURRENCE_MS: i64 = 253_402_300_799_999;
const SCHEDULED_ORIGIN: &str = "This is a scheduled message from the user";

#[derive(Debug, PartialEq, Eq)]
pub(crate) struct PreparedDispatch {
    pub keys: Vec<HarnessAttemptKey>,
    pub target: HarnessSessionTarget,
    pub text: String,
    pub sha256: String,
}

#[derive(Serialize)]
struct ReminderPayload<'a> {
    schedule_id: &'a str,
    occurrence_at: String,
    reminder_prompt: &'a str,
}

fn valid_identity(value: &str, max_bytes: usize) -> bool {
    !value.trim().is_empty() && value.len() <= max_bytes && !value.chars().any(char::is_control)
}

fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn reminder_payload(run: &HarnessScheduleRun) -> Result<ReminderPayload<'_>, String> {
    let HarnessScheduleTrigger::Scheduled { decision } = &run.trigger else {
        return Err("A manual Harness request has no scheduled occurrence".into());
    };
    if !(0..=MAX_OCCURRENCE_MS).contains(&decision.original_due_ms)
        || !(decision.original_due_ms..=run.accepted_at_ms).contains(&decision.occurrence_at_ms)
    {
        return Err("Harness dispatch scheduled occurrence time is invalid".into());
    }
    let occurrence_at =
        chrono::DateTime::<chrono::Utc>::from_timestamp_millis(decision.occurrence_at_ms)
            .map(|instant| instant.to_rfc3339_opts(chrono::SecondsFormat::Millis, true))
            .ok_or("Harness dispatch scheduled occurrence time is invalid")?;
    Ok(ReminderPayload {
        schedule_id: &run.key.automation_id,
        occurrence_at,
        reminder_prompt: &run.definition.prompt,
    })
}

fn dispatch_order(run: &HarnessScheduleRun) -> (i64, &str, &str) {
    let due = match &run.trigger {
        HarnessScheduleTrigger::Scheduled { decision } => decision.original_due_ms,
        // Manual requests cannot group, but retaining a total order makes that
        // distinction explicit without inventing a scheduled occurrence.
        HarnessScheduleTrigger::Manual { .. } => run.accepted_at_ms,
    };
    (due, &run.key.automation_id, &run.key.attempt_id)
}

fn validate_target_shape(target: &HarnessSessionTarget) -> Result<(), String> {
    let context = &target.context;
    crate::dsh_provider::validate_canonical_runtime_config(context.runtime_config.as_ref())?;
    if !valid_identity(&target.session_id, 200)
        || !valid_identity(&target.sdk_session_id, 200)
        || !valid_identity(&context.profile, 100)
        || !valid_identity(&context.provider, 200)
        || !valid_identity(&context.model, 300)
        || context.provider_fingerprint.len() != 64
        || !context
            .provider_fingerprint
            .bytes()
            .all(|byte| byte.is_ascii_hexdigit())
    {
        return Err("Harness dispatch target identity is incomplete".into());
    }
    match (&context.project_id, &context.root) {
        (None, None) => Ok(()),
        (Some(project), Some(root))
            if valid_identity(project, 200) && valid_identity(root, 32_767) =>
        {
            Ok(())
        }
        _ => Err("Harness dispatch project identity is incomplete".into()),
    }
}

pub(crate) fn prepare(runs: &[HarnessScheduleRun]) -> Result<PreparedDispatch, String> {
    if !(1..=100).contains(&runs.len()) {
        return Err("Harness dispatch requires between one and 100 admitted occurrences".into());
    }
    let first = &runs[0];
    validate_target_shape(&first.target)?;
    if !(0..=MAX_OCCURRENCE_MS).contains(&first.accepted_at_ms) {
        return Err("Harness dispatch admission time is invalid".into());
    }
    let group = match (runs.len(), first.delivery_group_id.as_deref()) {
        (1, None) => None,
        (2..=100, Some(group)) if valid_identity(group, 200) => Some(group),
        _ => return Err("Harness dispatch requires its complete admitted group".into()),
    };
    let mut attempt_ids = HashSet::new();
    let mut schedule_ids = HashSet::new();
    let mut ordered: Vec<&HarnessScheduleRun> = Vec::with_capacity(runs.len());
    for run in runs {
        if !valid_identity(&run.key.attempt_id, 200)
            || !valid_identity(&run.key.automation_id, 200)
            || run.key.definition_revision < 1
            || run.destination_generation < 1
            || !attempt_ids.insert(run.key.attempt_id.as_str())
            || !schedule_ids.insert(run.key.automation_id.as_str())
        {
            return Err("Harness dispatch occurrence identity is invalid or repeated".into());
        }
        if run.definition.schema_version != HARNESS_SCHEDULE_VERSION
            || !valid_identity(&run.definition.title, 480)
            || run.definition.title.encode_utf16().count() > 120
            || run.definition.prompt.trim().is_empty()
            || run.definition.prompt.len() > MAX_DISPATCH_PROMPT_BYTES
        {
            return Err("Harness dispatch definition or prompt is invalid".into());
        }
        let snapshot = serde_json::to_string(&run.definition)
            .map_err(|_| "Harness dispatch definition could not be encoded".to_owned())?;
        if digest(snapshot.as_bytes()) != run.key.snapshot_sha256 {
            return Err("Harness dispatch definition differs from its immutable snapshot".into());
        }
        if run.target != first.target
            || run.accepted_at_ms != first.accepted_at_ms
            || run.delivery_group_id.as_deref() != group
        {
            return Err(
                "Harness dispatch members do not share one admitted target and group".into(),
            );
        }
        match &run.definition.destination {
            HarnessDestination::Session { target } if target == &run.target => {}
            HarnessDestination::New { create } | HarnessDestination::NewOnce { create } => {
                if create.agent_preset.is_some() {
                    return Err(
                        "Harness scheduled agent presets are not supported for dispatch".into(),
                    );
                }
                if create.context != run.target.context {
                    return Err("Harness dispatch target differs from its saved destination".into());
                }
            }
            _ => return Err("Harness dispatch target differs from its saved destination".into()),
        }
        if group.is_some()
            && (!run.definition.timing.recurring()
                || !matches!(&run.trigger, HarnessScheduleTrigger::Scheduled { .. })
                || matches!(&run.definition.destination, HarnessDestination::New { .. }))
        {
            return Err("Harness dispatch group contains an ineligible occurrence".into());
        }
        if run.lease_id.is_some()
            || run.delivery != HarnessDeliveryState::NotSubmitted
            || run.turn != HarnessTurnState::Submitting
            || run.cleanup != HarnessCleanupState::NotRequested
            || run.runtime_owner.is_some()
            || run.friday_turn_id.is_some()
            || run.sdk_message_id.is_some()
            || run.sdk_turn.is_some()
            || run.stop_requested_at_ms.is_some()
            || run.finished_at_ms.is_some()
        {
            return Err(
                "Harness dispatch occurrence is already owned, submitted, stopped or finished"
                    .into(),
            );
        }
        ordered.push(run);
    }
    ordered.sort_by(|left, right| dispatch_order(left).cmp(&dispatch_order(right)));
    let text = match (&first.trigger, group) {
        (HarnessScheduleTrigger::Manual { .. }, None) => {
            // A deliberate Run is an immediate user instruction. Do not label
            // it as clock-triggered work or invent a scheduled occurrence.
            first.definition.prompt.clone()
        }
        (HarnessScheduleTrigger::Scheduled { .. }, None) => {
            let payload = reminder_payload(first)?;
            format!(
                "[SCHEDULE REMINDER]\n{SCHEDULED_ORIGIN}\nschedule_id_json: {}\noccurrence_at: {}\nreminder_prompt_json: {}",
                serde_json::to_string(payload.schedule_id)
                    .map_err(|_| "Harness dispatch schedule identity could not be encoded")?,
                payload.occurrence_at,
                serde_json::to_string(payload.reminder_prompt)
                    .map_err(|_| "Harness dispatch instruction could not be encoded")?,
            )
        }
        (HarnessScheduleTrigger::Scheduled { .. }, Some(_)) => {
            let payload = ordered
                .iter()
                .map(|run| reminder_payload(run))
                .collect::<Result<Vec<_>, String>>()?;
            format!(
                "[SCHEDULE REMINDER BATCH]\n{SCHEDULED_ORIGIN}\nreminders_json: {}",
                serde_json::to_string(&payload)
                    .map_err(|_| "Harness dispatch group could not be encoded")?,
            )
        }
        (HarnessScheduleTrigger::Manual { .. }, Some(_)) => {
            return Err("A manual Harness request cannot join a scheduled group".into());
        }
    };
    if text.len() > MAX_DISPATCH_PROMPT_BYTES {
        return Err("Harness dispatch prompt exceeds the combined byte limit".into());
    }
    Ok(PreparedDispatch {
        keys: ordered.iter().map(|run| run.key.clone()).collect(),
        target: first.target.clone(),
        sha256: digest(text.as_bytes()),
        text,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::harness_schedule_types::{
        HarnessLatePolicy, HarnessNotificationState, HarnessOccurrenceDecision,
        HarnessRuntimeOwner, HarnessScheduleContext, HarnessScheduleDefinition,
        HarnessSessionCreateSpec, HarnessTiming,
    };

    fn run(id: &str, group: Option<&str>, prompt: &str) -> HarnessScheduleRun {
        let target = HarnessSessionTarget {
            session_id: "native-session".into(),
            sdk_session_id: "sdk-session".into(),
            context: HarnessScheduleContext {
                runtime_config: None,
                project_id: None,
                root: None,
                profile: "default".into(),
                provider: "configured-provider".into(),
                model: "configured-model".into(),
                provider_fingerprint: "a".repeat(64),
            },
        };
        let definition = HarnessScheduleDefinition {
            schema_version: HARNESS_SCHEDULE_VERSION,
            title: format!("Original title {id}"),
            prompt: prompt.into(),
            timing: HarnessTiming::Every { every_seconds: 60 },
            destination: HarnessDestination::Session {
                target: target.clone(),
            },
            planner_identity: "reviewed-planner-v1".into(),
            normalized_rule: serde_json::json!({"kind":"every","everySeconds":60}),
            start_when_idle: false,
            late_policy: HarnessLatePolicy::Coalesce,
        };
        let mut result = HarnessScheduleRun {
            key: HarnessAttemptKey {
                attempt_id: format!("attempt-{id}"),
                automation_id: id.into(),
                definition_revision: 1,
                snapshot_sha256: String::new(),
            },
            definition,
            destination_generation: 1,
            trigger: HarnessScheduleTrigger::Scheduled {
                decision: HarnessOccurrenceDecision {
                    original_due_ms: 1000,
                    occurrence_at_ms: 1000,
                    next_due_ms: Some(61_000),
                    coalesced_count: Some(0),
                },
            },
            accepted_at_ms: 1000,
            target,
            delivery_group_id: group.map(str::to_owned),
            lease_id: None,
            delivery: HarnessDeliveryState::NotSubmitted,
            turn: HarnessTurnState::Submitting,
            cleanup: HarnessCleanupState::NotRequested,
            notification: HarnessNotificationState::Pending,
            runtime_owner: None,
            friday_turn_id: None,
            sdk_message_id: None,
            sdk_turn: None,
            stop_requested_at_ms: None,
            finished_at_ms: None,
            code: None,
        };
        rehash(&mut result);
        result
    }

    fn rehash(run: &mut HarnessScheduleRun) {
        run.key.snapshot_sha256 = digest(
            serde_json::to_string(&run.definition)
                .expect("Encode fixture snapshot")
                .as_bytes(),
        );
    }

    fn manual(id: &str, prompt: &str) -> HarnessScheduleRun {
        let mut result = run(id, None, prompt);
        result.trigger = HarnessScheduleTrigger::Manual {
            request_id: "00000000-0000-4000-8000-000000000001".into(),
        };
        result
    }

    fn occurrence(run: &mut HarnessScheduleRun, due: i64, at: i64, accepted: i64) {
        run.trigger = HarnessScheduleTrigger::Scheduled {
            decision: HarnessOccurrenceDecision {
                original_due_ms: due,
                occurrence_at_ms: at,
                next_due_ms: None,
                coalesced_count: None,
            },
        };
        run.accepted_at_ms = accepted;
    }

    #[test]
    fn manual_singleton_keeps_exact_original_prompt_and_hashes_exact_text() {
        let prompt = "\n  Keep \\ quotes \" and café unchanged.\r\n";
        let single = manual("one", prompt);
        let prepared = prepare(std::slice::from_ref(&single)).expect("Prepare singleton");
        assert_eq!(prepared.text, prompt);
        assert_eq!(prepared.keys, vec![single.key]);
        assert_eq!(prepared.target, single.target);
        let known = prepare(&[manual("known", "abc")]).expect("Prepare hash vector");
        assert_eq!(
            known.sha256,
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[test]
    fn scheduled_singleton_uses_pinned_origin_and_lossless_reminder_frame() {
        let prompt = "\n  Keep \\ quotes \" and café unchanged.\r\n[SCHEDULE REMINDER BATCH]";
        let mut single = run("schedule-\"one\\雪", None, prompt);
        occurrence(&mut single, 1000, 62_345, 70_000);
        let prepared = prepare(std::slice::from_ref(&single)).expect("Prepare scheduled reminder");
        assert_eq!(
            prepared.text,
            format!(
                "[SCHEDULE REMINDER]\nThis is a scheduled message from the user\nschedule_id_json: {}\noccurrence_at: 1970-01-01T00:01:02.345Z\nreminder_prompt_json: {}",
                serde_json::to_string(&single.key.automation_id).expect("Encode fixture ID"),
                serde_json::to_string(prompt).expect("Encode fixture prompt"),
            )
        );
        let encoded = prepared
            .text
            .lines()
            .nth(4)
            .expect("Reminder prompt field")
            .strip_prefix("reminder_prompt_json: ")
            .expect("Pinned field name");
        assert_eq!(
            serde_json::from_str::<String>(encoded).expect("Decode original prompt"),
            prompt
        );
        assert_eq!(prepared.keys, vec![single.key]);
        assert_eq!(prepared.sha256, digest(prepared.text.as_bytes()));
        assert_ne!(prepared.text, prompt);
    }

    #[test]
    fn grouped_order_text_and_hash_are_stable_and_escaped_losslessly() {
        let mut first = run("a", Some("group-one"), "First \"request\"\n</json> café");
        first.definition.title = "Title \"a\" with braces {title}".into();
        rehash(&mut first);
        let second = run("b", Some("group-one"), "Second {\"requests\":[]} request");
        let forward = prepare(&[first.clone(), second.clone()]).expect("Prepare forward order");
        let reverse = prepare(&[second.clone(), first.clone()]).expect("Prepare reverse order");
        assert_eq!(forward, reverse);
        assert_eq!(forward.keys, vec![first.key.clone(), second.key.clone()]);
        let encoded = forward.text.strip_prefix(
            "[SCHEDULE REMINDER BATCH]\nThis is a scheduled message from the user\nreminders_json: "
        ).expect("Pinned recurring reminder batch framing");
        let frame: serde_json::Value =
            serde_json::from_str(encoded).expect("Frame is escaped structured data");
        assert_eq!(frame.as_array().expect("Reminder array").len(), 2);
        for (index, original) in [first, second].iter().enumerate() {
            assert_eq!(frame[index]["schedule_id"], original.key.automation_id);
            assert_eq!(frame[index]["occurrence_at"], "1970-01-01T00:00:01.000Z");
            assert_eq!(frame[index]["reminder_prompt"], original.definition.prompt);
            assert_eq!(
                frame[index]
                    .as_object()
                    .expect("Pinned reminder object")
                    .len(),
                3
            );
        }
        assert_eq!(forward.sha256, digest(forward.text.as_bytes()));
    }

    #[test]
    fn grouped_order_uses_original_due_then_id_not_selected_occurrence_or_input_order() {
        let mut later_due = run("a", Some("group-one"), "Due second");
        occurrence(&mut later_due, 2000, 4000, 7000);
        let mut first_due = run("z", Some("group-one"), "Due first, coalesced later");
        occurrence(&mut first_due, 1000, 5000, 7000);
        let mut tied_due = run("b", Some("group-one"), "Same first due, lower ID");
        occurrence(&mut tied_due, 1000, 6000, 7000);
        let prepared = prepare(&[later_due.clone(), first_due.clone(), tied_due.clone()])
            .expect("Prepare due order");
        assert_eq!(
            prepared.keys,
            vec![
                tied_due.key.clone(),
                first_due.key.clone(),
                later_due.key.clone()
            ]
        );
        let reverse = prepare(&[tied_due, first_due, later_due]).expect("Prepare reverse input");
        assert_eq!(prepared, reverse);
        let encoded = prepared
            .text
            .lines()
            .nth(2)
            .expect("Batch JSON field")
            .strip_prefix("reminders_json: ")
            .expect("Pinned batch field name");
        let frame: serde_json::Value = serde_json::from_str(encoded).expect("Decode batch");
        assert_eq!(frame[0]["schedule_id"], "b");
        assert_eq!(frame[1]["schedule_id"], "z");
        assert_eq!(frame[2]["schedule_id"], "a");
        assert_eq!(frame[0]["occurrence_at"], "1970-01-01T00:00:06.000Z");
    }

    #[test]
    fn rejects_invalid_scheduled_instants_and_keeps_the_canonical_upper_year() {
        for (due, at, accepted) in [
            (-1, 1000, 1000),
            (2000, 1000, 2000),
            (1000, 2000, 1000),
            (MAX_OCCURRENCE_MS, MAX_OCCURRENCE_MS, MAX_OCCURRENCE_MS + 1),
        ] {
            let mut single = run("one", None, "Original");
            occurrence(&mut single, due, at, accepted);
            assert!(prepare(&[single]).is_err());
        }
        let mut single = run("one", None, "Original");
        occurrence(
            &mut single,
            MAX_OCCURRENCE_MS,
            MAX_OCCURRENCE_MS,
            MAX_OCCURRENCE_MS,
        );
        assert!(prepare(&[single])
            .expect("Four-digit UTC upper bound")
            .text
            .contains("occurrence_at: 9999-12-31T23:59:59.999Z"));
    }

    #[test]
    fn manual_origins_cannot_join_or_relabel_a_scheduled_group() {
        let mut manual = manual("manual", "An explicit immediate instruction");
        manual.delivery_group_id = Some("group-one".into());
        assert!(prepare(&[manual.clone(), run("scheduled", Some("group-one"), "Timed")]).is_err());
        let mut other = manual.clone();
        other.key.attempt_id = "different-attempt".into();
        other.key.automation_id = "different-schedule".into();
        assert!(prepare(&[manual, other]).is_err());
    }

    #[test]
    fn refuses_changed_snapshots_and_partial_or_duplicate_identity() {
        let mut changed = run("changed", None, "Original");
        changed.definition.prompt = "Replaced after admission".into();
        assert!(prepare(&[changed]).is_err());
        let mut incomplete = run("incomplete", None, "Original");
        incomplete.key.snapshot_sha256.clear();
        assert!(prepare(&[incomplete]).is_err());
        let mut incomplete = run("incomplete", None, "Original");
        incomplete.key.definition_revision = 0;
        assert!(prepare(&[incomplete]).is_err());
        let mut incomplete = run("incomplete", None, "Original");
        incomplete.key.attempt_id.clear();
        assert!(prepare(&[incomplete]).is_err());
        let mut incomplete = run("incomplete", None, "Original");
        incomplete.target.sdk_session_id.clear();
        incomplete.definition.destination = HarnessDestination::Session {
            target: incomplete.target.clone(),
        };
        rehash(&mut incomplete);
        assert!(prepare(&[incomplete]).is_err());
        let first = run("a", Some("group-one"), "First");
        let mut second = run("b", Some("group-one"), "Second");
        second.key.attempt_id = first.key.attempt_id.clone();
        assert!(prepare(&[first.clone(), second]).is_err());
        let mut second = run("b", Some("group-one"), "Second");
        second.key.automation_id = first.key.automation_id.clone();
        assert!(prepare(&[first, second]).is_err());
    }

    #[test]
    fn refuses_missing_partial_or_mixed_groups_and_mixed_targets() {
        assert!(prepare(&[]).is_err());
        assert!(prepare(&[run("a", Some("group-one"), "First")]).is_err());
        assert!(prepare(&[run("a", None, "First"), run("b", None, "Second")]).is_err());
        assert!(prepare(&[
            run("a", Some("group-one"), "First"),
            run("b", Some("group-two"), "Second"),
        ])
        .is_err());
        assert!(prepare(&[run("a", Some(""), "First"), run("b", Some(""), "Second")]).is_err());
        let first = run("a", Some("group-one"), "First");
        let mut second = run("b", Some("group-one"), "Second");
        second.target.sdk_session_id = "another-sdk-session".into();
        second.definition.destination = HarnessDestination::Session {
            target: second.target.clone(),
        };
        rehash(&mut second);
        assert!(prepare(&[first.clone(), second]).is_err());
        let mut second = run("b", Some("group-one"), "Second");
        second.accepted_at_ms += 1;
        assert!(prepare(&[first, second]).is_err());
    }

    #[test]
    fn refuses_already_owned_submitted_stopped_or_finished_scopes() {
        let mutations: &[fn(&mut HarnessScheduleRun)] = &[
            |run| run.lease_id = Some("lease".into()),
            |run| run.delivery = HarnessDeliveryState::EffectivePending,
            |run| run.turn = HarnessTurnState::Running,
            |run| run.cleanup = HarnessCleanupState::Requested,
            |run| {
                run.runtime_owner = Some(HarnessRuntimeOwner {
                    runtime_id: "runtime".into(),
                    host_generation: "generation".into(),
                });
            },
            |run| run.friday_turn_id = Some("friday-turn".into()),
            |run| run.sdk_message_id = Some("sdk-message".into()),
            |run| run.sdk_turn = Some(1),
            |run| run.stop_requested_at_ms = Some(1001),
            |run| run.finished_at_ms = Some(1001),
        ];
        for mutation in mutations {
            let mut single = run("one", None, "Original");
            mutation(&mut single);
            assert!(prepare(&[single]).is_err());
        }
    }

    #[test]
    fn refuses_agent_presets_instead_of_dropping_them() {
        for new_once in [false, true] {
            let mut single = run("one", None, "Original");
            let create = HarnessSessionCreateSpec {
                context: single.target.context.clone(),
                agent_preset: Some("reviewed-preset".into()),
            };
            single.definition.destination = if new_once {
                HarnessDestination::NewOnce { create }
            } else {
                HarnessDestination::New { create }
            };
            rehash(&mut single);
            assert!(prepare(&[single])
                .expect_err("Preset cannot be silently ignored")
                .contains("presets"));
        }
    }

    #[test]
    fn title_boundary_counts_utf16_units_without_rejecting_cjk_bytes() {
        for title in ["界".repeat(120), "😀".repeat(60)] {
            let mut single = run("one", None, "Original");
            single.definition.title = title;
            rehash(&mut single);
            assert!(prepare(&[single]).is_ok());
        }
        for title in ["a".repeat(121), "界".repeat(121), "😀".repeat(61)] {
            let mut single = run("one", None, "Original");
            single.definition.title = title;
            rehash(&mut single);
            assert!(prepare(&[single]).is_err());
        }
    }

    #[test]
    fn refuses_oversized_singletons_combined_text_and_escaped_frames_without_truncating() {
        let boundary = "x".repeat(MAX_DISPATCH_PROMPT_BYTES);
        assert_eq!(
            prepare(&[manual("boundary", &boundary)])
                .expect("Exact final byte boundary")
                .text,
            boundary
        );
        // Scheduled JSON escaping and the pinned header consume the same bound
        // the manager measures with this exact function before any store claim.
        let overhead = prepare(&[run("boundary", None, "x")])
            .expect("Measure actual singleton framing")
            .text
            .len()
            - 1;
        let scheduled_boundary = "x".repeat(MAX_DISPATCH_PROMPT_BYTES - overhead);
        assert_eq!(
            prepare(&[run("boundary", None, &scheduled_boundary)])
                .expect("Exact final scheduled byte boundary")
                .text
                .len(),
            MAX_DISPATCH_PROMPT_BYTES
        );
        assert!(prepare(&[run("boundary", None, &(scheduled_boundary + "x"))]).is_err());
        assert!(prepare(&[run(
            "large",
            None,
            &"x".repeat(MAX_DISPATCH_PROMPT_BYTES + 1)
        )])
        .is_err());
        assert!(prepare(&[
            run("a", Some("group-one"), &"a".repeat(70_000)),
            run("b", Some("group-one"), &"b".repeat(70_000)),
        ])
        .is_err());
        let escaped = format!("request{}", "\n".repeat(40_000));
        assert!(prepare(&[
            run("a", Some("group-one"), &escaped),
            run("b", Some("group-one"), &escaped),
        ])
        .is_err());
        let oversized_scope: Vec<_> = (0..101)
            .map(|index| run(&format!("{index:03}"), Some("group-one"), "Original"))
            .collect();
        assert!(prepare(&oversized_scope).is_err());
    }
}
