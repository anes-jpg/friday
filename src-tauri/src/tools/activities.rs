use super::{RiskTier, ToolDefinition, ToolRegistry};
use serde_json::{json, Value};

pub fn register(registry: &mut ToolRegistry) {
    for (name, description, schema) in [
        ("timer.start", "Start a real countdown timer; its live widget and completion notification are managed by FRIDAY. Do not use a generated UI Timer as a substitute.", json!({"type":"object","properties":{"seconds":{"type":"integer","minimum":1,"maximum":86400},"label":{"type":"string","maxLength":80}},"required":["seconds"],"additionalProperties":false})),
        ("timer.control", "Pause, resume, cancel or dismiss the exact timer ID from timer.list.", json!({"type":"object","properties":{"id":{"type":"string"},"action":{"type":"string","enum":["pause","resume","cancel"]}},"required":["id","action"],"additionalProperties":false})),
        ("timer.list", "Read real countdown timers and their state.", json!({"type":"object","properties":{},"additionalProperties":false})),
        ("media.control", "Control the current Windows media player. Play resumes an existing track; it cannot search for a song or launch a music service.", json!({"type":"object","properties":{"action":{"type":"string","enum":["play","pause","play_pause","next","prev"]},"sessionId":{"type":"string"}},"required":["action"],"additionalProperties":false})),
    ] { registry.register(ToolDefinition {name:name.into(),description:description.into(),tier:RiskTier::Green,schema}); }
}

pub async fn execute(registry: &ToolRegistry, name: &str, args: &Value) -> Result<Value, String> {
    if name == "media.control" {
        crate::live_activities::control_media(
            args["action"].as_str().ok_or("Missing action")?.into(),
            args["sessionId"].as_str().map(String::from),
        )
        .await?;
        return Ok(json!({"accepted":true}));
    }
    let db = registry
        .db
        .as_ref()
        .ok_or("Timer storage unavailable")?
        .lock()
        .map_err(|e| e.to_string())?;
    let now = chrono::Utc::now().timestamp_millis();
    match name {
        "timer.start" => serde_json::to_value(crate::live_activities::start_timer(
            &db,
            args["seconds"].as_u64().ok_or("Missing seconds")?,
            args["label"].as_str().unwrap_or("Timer"),
            now,
        )?)
        .map_err(|e| e.to_string()),
        "timer.control" => {
            crate::live_activities::control_timer(
                &db,
                args["id"].as_str().ok_or("Missing timer ID")?,
                args["action"].as_str().ok_or("Missing action")?,
                now,
            )?;
            Ok(json!({"ok":true}))
        }
        "timer.list" => {
            serde_json::to_value(crate::live_activities::timers(&db)?).map_err(|e| e.to_string())
        }
        _ => Err("Unknown activity tool".into()),
    }
}
