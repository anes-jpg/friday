//! Bounded strict JSON and typed response invariants. Recurrence arithmetic
//! remains in the pinned upstream planner, except exact fixed-interval counts.
use super::*;
use chrono::{DateTime, Datelike, SecondsFormat, Utc};
use serde::de::{DeserializeSeed, Error, MapAccess, SeqAccess, Visitor};
use std::collections::BTreeSet;

const JS_SAFE: i64 = 9_007_199_254_740_991;
const MIN_EPOCH: i64 = -62_135_596_800_000;
const MAX_EPOCH: i64 = 253_402_300_799_999;
pub(super) fn checked_epoch(value: i64) -> Result<(), PlannerHostError> {
    if (MIN_EPOCH..=MAX_EPOCH).contains(&value) {
        Ok(())
    } else {
        Err(PlannerHostError::Protocol)
    }
}
pub(super) fn format_epoch(value: i64) -> Result<String, PlannerHostError> {
    checked_epoch(value)?;
    DateTime::<Utc>::from_timestamp_millis(value)
        .map(|instant| instant.to_rfc3339_opts(SecondsFormat::Millis, true))
        .ok_or(PlannerHostError::Protocol)
}
fn epoch(value: &Value) -> Result<i64, PlannerHostError> {
    let source = value.as_str().ok_or(PlannerHostError::Protocol)?;
    let parsed = DateTime::parse_from_rfc3339(source).map_err(|_| PlannerHostError::Protocol)?;
    let value = parsed.timestamp_millis();
    checked_epoch(value)?;
    if !(1..=9999).contains(&parsed.year()) || format_epoch(value)? != source {
        return Err(PlannerHostError::Protocol);
    }
    Ok(value)
}
pub(super) fn timing_value(timing: &HarnessTiming) -> Result<Value, PlannerHostError> {
    let checked_seconds = |value: u64| {
        if value <= JS_SAFE as u64 {
            Ok(value)
        } else {
            Err(PlannerHostError::Protocol)
        }
    };
    Ok(match timing {
        HarnessTiming::After { after_seconds } => {
            json!({"kind":"after", "after_seconds":checked_seconds(*after_seconds)?})
        }
        HarnessTiming::At { at } => json!({"kind":"at", "at":at}),
        HarnessTiming::Every { every_seconds } => {
            json!({"kind":"every", "every_seconds":checked_seconds(*every_seconds)?})
        }
        HarnessTiming::Daily { time, time_zone } => {
            json!({"kind":"daily", "daily":{"time":time,"time_zone":time_zone}})
        }
        HarnessTiming::Weekly {
            time,
            time_zone,
            weekdays,
        } => {
            json!({"kind":"weekly", "weekly":{"time":time,"time_zone":time_zone,"weekdays":weekdays}})
        }
        HarnessTiming::Cron {
            expression,
            time_zone,
        } => json!({"kind":"cron", "cron":{"expression":expression,"time_zone":time_zone}}),
        HarnessTiming::Rrule { expression } => json!({"kind":"rrule", "rrule":expression}),
    })
}
fn exact<'a>(
    value: &'a Value,
    required: &[&str],
    optional: &[&str],
) -> Result<&'a serde_json::Map<String, Value>, PlannerHostError> {
    let object = value.as_object().ok_or(PlannerHostError::Protocol)?;
    if required.iter().any(|key| !object.contains_key(*key))
        || object
            .keys()
            .any(|key| !required.contains(&key.as_str()) && !optional.contains(&key.as_str()))
    {
        return Err(PlannerHostError::Protocol);
    }
    Ok(object)
}
fn text(value: &Value, limit: usize) -> Result<&str, PlannerHostError> {
    let value = value.as_str().ok_or(PlannerHostError::Protocol)?;
    if value.is_empty() || value.len() > limit || value.trim() != value {
        return Err(PlannerHostError::Protocol);
    }
    Ok(value)
}
pub(super) fn record_result(value: Value) -> Result<ValidatedPlannerRecord, PlannerHostError> {
    exact(&value, &["record"], &[])?;
    let record = value["record"].clone();
    let kind = text(&record["kind"], 16)?;
    let extras: &[&str] = match kind {
        "after" => &["afterSeconds"],
        "at" => &[],
        "every" => &["everySeconds"],
        "daily" => &["time", "timeZone"],
        "weekly" => &["time", "timeZone", "weekdays"],
        "cron" => &["expression", "timeZone"],
        "rrule" => &["rrule"],
        _ => return Err(PlannerHostError::Protocol),
    };
    let mut required = vec!["id", "kind", "title", "prompt", "scheduledAt"];
    required.extend_from_slice(extras);
    exact(&record, &required, &[])?;
    text(&record["id"], 128)?;
    let title = text(&record["title"], 480)?;
    // Upstream JavaScript limits UTF-16 code units, not Unicode scalar values.
    if title.encode_utf16().count() > 120 {
        return Err(PlannerHostError::Protocol);
    }
    text(&record["prompt"], 32_768)?;
    for key in ["time", "timeZone", "expression", "rrule"] {
        if let Some(value) = record.get(key) {
            text(
                value,
                if matches!(key, "expression" | "rrule") {
                    8192
                } else {
                    128
                },
            )?;
        }
    }
    for (key, minimum) in [("afterSeconds", 1), ("everySeconds", 60)] {
        if let Some(value) = record.get(key) {
            let number = value.as_i64().ok_or(PlannerHostError::Protocol)?;
            if number < minimum
                || number > JS_SAFE
                || (key == "everySeconds"
                    && number
                        .checked_mul(1000)
                        .filter(|value| *value <= JS_SAFE)
                        .is_none())
            {
                return Err(PlannerHostError::Protocol);
            }
        }
    }
    if let Some(days) = record.get("weekdays") {
        let days = days.as_array().ok_or(PlannerHostError::Protocol)?;
        let mut previous = 0;
        if days.is_empty() || days.len() > 7 {
            return Err(PlannerHostError::Protocol);
        }
        for day in days {
            let day = day.as_i64().ok_or(PlannerHostError::Protocol)?;
            if day <= previous || day > 7 {
                return Err(PlannerHostError::Protocol);
            }
            previous = day;
        }
    }
    let scheduled_at_ms = epoch(&record["scheduledAt"])?;
    Ok(ValidatedPlannerRecord {
        value: record,
        scheduled_at_ms,
    })
}
pub(super) fn preview_result(
    value: Value,
    floor: i64,
    limit: usize,
) -> Result<PlannerPreviewResult, PlannerHostError> {
    exact(&value, &["occurrences", "exhausted"], &[])?;
    let exhausted = value["exhausted"]
        .as_bool()
        .ok_or(PlannerHostError::Protocol)?;
    let rows = value["occurrences"]
        .as_array()
        .ok_or(PlannerHostError::Protocol)?;
    if rows.is_empty() || rows.len() > limit || (rows.len() < limit && !exhausted) {
        return Err(PlannerHostError::Protocol);
    }
    let mut occurrences = Vec::with_capacity(rows.len());
    let mut previous = None;
    for row in rows {
        exact(row, &["at", "local"], &[])?;
        let at_ms = epoch(&row["at"])?;
        if previous.is_some_and(|previous| at_ms <= previous)
            || (previous.is_none() && at_ms != floor)
        {
            return Err(PlannerHostError::Protocol);
        }
        occurrences.push(PlannerOccurrence {
            at_ms,
            local: text(&row["local"], 512)?.into(),
        });
        previous = Some(at_ms);
    }
    Ok(PlannerPreviewResult {
        occurrences,
        exhausted,
    })
}
pub(super) fn resolution_result(
    value: Value,
    cursor: &PlannerCursor,
    accepted: i64,
) -> Result<PlannerResolution, PlannerHostError> {
    exact(
        &value,
        &["occurrenceAt", "coalesced", "exhausted"],
        &["nextScheduledAt"],
    )?;
    let occurrence_at_ms = epoch(&value["occurrenceAt"])?;
    let next_due_ms = value.get("nextScheduledAt").map(epoch).transpose()?;
    let coalesced = value["coalesced"]
        .as_bool()
        .ok_or(PlannerHostError::Protocol)?;
    let exhausted = value["exhausted"]
        .as_bool()
        .ok_or(PlannerHostError::Protocol)?;
    if occurrence_at_ms < cursor.committed_due_ms
        || occurrence_at_ms > accepted
        || next_due_ms.is_some_and(|next| next <= accepted || next <= occurrence_at_ms)
        || exhausted != next_due_ms.is_none()
        || coalesced != (occurrence_at_ms != cursor.committed_due_ms)
    {
        return Err(PlannerHostError::Protocol);
    }
    let coalesced_count = if !coalesced {
        Some(0)
    } else if cursor.record.value["kind"] == "every" {
        let interval = cursor.record.value["everySeconds"]
            .as_i64()
            .and_then(|value| value.checked_mul(1000))
            .ok_or(PlannerHostError::Protocol)?;
        let distance = occurrence_at_ms
            .checked_sub(cursor.committed_due_ms)
            .ok_or(PlannerHostError::Protocol)?;
        if interval <= 0 || distance % interval != 0 {
            return Err(PlannerHostError::Protocol);
        }
        Some(u64::try_from(distance / interval).map_err(|_| PlannerHostError::Protocol)?)
    } else {
        None
    };
    if matches!(cursor.record.value["kind"].as_str(), Some("after" | "at"))
        && (coalesced || !exhausted)
    {
        return Err(PlannerHostError::Protocol);
    }
    let decision = HarnessOccurrenceDecision {
        original_due_ms: cursor.committed_due_ms,
        occurrence_at_ms,
        next_due_ms,
        coalesced_count,
    };
    Ok(PlannerResolution {
        occurrence_at_ms,
        next_due_ms,
        coalesced,
        exhausted,
        decision,
    })
}
pub(super) fn parse_response(bytes: &[u8], request_id: &str) -> Result<Value, PlannerHostError> {
    if bytes.is_empty()
        || bytes.len() > OUTPUT_LIMIT
        || bytes.last() != Some(&b'\n')
        || bytes[..bytes.len() - 1].contains(&b'\n')
        || bytes.contains(&b'\r')
        || bytes.starts_with(&[0xef, 0xbb, 0xbf])
    {
        return Err(PlannerHostError::Protocol);
    }
    let value = strict_json(&bytes[..bytes.len() - 1])?;
    let ok = value["ok"].as_bool().ok_or(PlannerHostError::Protocol)?;
    exact(
        &value,
        &[
            "protocolVersion",
            "requestId",
            "plannerIdentity",
            "dialect",
            "ok",
            if ok { "result" } else { "error" },
        ],
        &[],
    )?;
    if value["protocolVersion"].as_u64() != Some(PROTOCOL_VERSION as u64)
        || value["requestId"].as_str() != Some(request_id)
        || value["plannerIdentity"].as_str() != Some(PLANNER_IDENTITY)
        || value["dialect"].as_str() != Some(DIALECT)
    {
        return Err(PlannerHostError::Protocol);
    }
    if ok {
        return Ok(value["result"].clone());
    }
    exact(&value["error"], &["category", "code", "message"], &[])?;
    let category = text(&value["error"]["category"], 32)?;
    let code = text(&value["error"]["code"], 128)?;
    text(&value["error"]["message"], 1024)?;
    if !matches!(
        category,
        "input" | "corrupt_record" | "protocol" | "internal"
    ) || !code
        .bytes()
        .all(|byte| byte.is_ascii_lowercase() || byte == b'_')
    {
        return Err(PlannerHostError::Protocol);
    }
    Err(PlannerHostError::PlannerRefusal {
        category: category.into(),
        code: code.into(),
    })
}

pub(super) fn check_value(value: &Value) -> Result<(), PlannerHostError> {
    fn walk(value: &Value, depth: usize, count: &mut usize) -> Result<(), PlannerHostError> {
        *count += 1;
        if depth > 12 || *count > 4096 {
            return Err(PlannerHostError::Protocol);
        }
        match value {
            Value::Object(object) => {
                for (key, value) in object {
                    *count += 1;
                    if matches!(key.as_str(), "__proto__" | "prototype" | "constructor") {
                        return Err(PlannerHostError::Protocol);
                    }
                    walk(value, depth + 1, count)?;
                }
            }
            Value::Array(array) => {
                for value in array {
                    walk(value, depth + 1, count)?;
                }
            }
            Value::Number(number) => {
                if number
                    .as_i64()
                    .filter(|value| (-JS_SAFE..=JS_SAFE).contains(value))
                    .is_none()
                {
                    return Err(PlannerHostError::Protocol);
                }
            }
            _ => {}
        }
        Ok(())
    }
    walk(value, 0, &mut 0)
}

// Deserialize directly into a checked tree: duplicate fields cannot disappear
// in serde_json::Value before validation. Budgets apply during parsing.
pub(super) fn strict_json(bytes: &[u8]) -> Result<Value, PlannerHostError> {
    std::str::from_utf8(bytes).map_err(|_| PlannerHostError::Protocol)?;
    let mut de = serde_json::Deserializer::from_slice(bytes);
    let mut budget = 4096;
    let value = StrictSeed {
        depth: 0,
        budget: &mut budget,
    }
    .deserialize(&mut de)
    .map_err(|_| PlannerHostError::Protocol)?;
    de.end().map_err(|_| PlannerHostError::Protocol)?;
    Ok(value)
}
struct StrictSeed<'a> {
    depth: usize,
    budget: &'a mut usize,
}
impl<'de> DeserializeSeed<'de> for StrictSeed<'_> {
    type Value = Value;
    fn deserialize<D: serde::Deserializer<'de>>(self, de: D) -> Result<Value, D::Error> {
        if self.depth > 12 || *self.budget == 0 {
            return Err(D::Error::custom("planner JSON budget exceeded"));
        }
        *self.budget -= 1;
        de.deserialize_any(self)
    }
}
impl<'de> Visitor<'de> for StrictSeed<'_> {
    type Value = Value;
    fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("bounded strict planner JSON")
    }
    fn visit_bool<E: Error>(self, value: bool) -> Result<Value, E> {
        Ok(Value::Bool(value))
    }
    fn visit_unit<E: Error>(self) -> Result<Value, E> {
        Ok(Value::Null)
    }
    fn visit_str<E: Error>(self, value: &str) -> Result<Value, E> {
        Ok(Value::String(value.into()))
    }
    fn visit_string<E: Error>(self, value: String) -> Result<Value, E> {
        Ok(Value::String(value))
    }
    fn visit_i64<E: Error>(self, value: i64) -> Result<Value, E> {
        if (-JS_SAFE..=JS_SAFE).contains(&value) {
            Ok(json!(value))
        } else {
            Err(E::custom("unsafe planner number"))
        }
    }
    fn visit_u64<E: Error>(self, value: u64) -> Result<Value, E> {
        if value <= JS_SAFE as u64 {
            Ok(json!(value))
        } else {
            Err(E::custom("unsafe planner number"))
        }
    }
    fn visit_f64<E: Error>(self, _value: f64) -> Result<Value, E> {
        Err(E::custom("noninteger planner number"))
    }
    fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Value, A::Error> {
        let mut values = Vec::new();
        while let Some(value) = seq.next_element_seed(StrictSeed {
            depth: self.depth + 1,
            budget: &mut *self.budget,
        })? {
            values.push(value);
        }
        Ok(Value::Array(values))
    }
    fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Value, A::Error> {
        let mut values = serde_json::Map::new();
        let mut keys = BTreeSet::new();
        while let Some(key) = map.next_key::<String>()? {
            if *self.budget == 0
                || !keys.insert(key.clone())
                || matches!(key.as_str(), "__proto__" | "prototype" | "constructor")
            {
                return Err(A::Error::custom(
                    "duplicate, reserved, or excessive planner field",
                ));
            }
            *self.budget -= 1;
            let value = map.next_value_seed(StrictSeed {
                depth: self.depth + 1,
                budget: &mut *self.budget,
            })?;
            values.insert(key, value);
        }
        Ok(Value::Object(values))
    }
}
