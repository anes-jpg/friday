//! Immutable working limits captured when a Harness conversation is created.
//! These limits describe FRIDAY's requests, not a provider capability promise.

use serde::{Deserialize, Serialize};

pub const CONFIG_SCHEMA_VERSION: u32 = 1;
pub const HEADROOM_TOKENS: usize = 8_192;
pub const ENVELOPE_TOKENS: usize = 4_096;
pub const MIN_BUDGET_TOKENS: usize = 4_096;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DshRuntimeConfig {
    pub schema_version: u32,
    pub context_window_tokens: usize,
    pub max_output_tokens: usize,
    pub compaction_threshold_percent: usize,
    pub retain_recent_percent: usize,
}

impl Default for DshRuntimeConfig {
    fn default() -> Self {
        Self {
            schema_version: CONFIG_SCHEMA_VERSION,
            context_window_tokens: 32_768,
            max_output_tokens: 4_096,
            compaction_threshold_percent: 80,
            retain_recent_percent: 16,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DshResolvedRuntimeConfig {
    pub context_window_tokens: usize,
    pub max_output_tokens: usize,
    pub threshold_tokens: usize,
    pub retain_tokens: usize,
    pub summary_output_tokens: usize,
}

impl DshRuntimeConfig {
    pub fn resolve(&self) -> Result<DshResolvedRuntimeConfig, String> {
        if self.schema_version != CONFIG_SCHEMA_VERSION {
            return Err("This Harness working-limits revision is unsupported".into());
        }
        if !(16_384..=1_048_576).contains(&self.context_window_tokens)
            || self.context_window_tokens % 1_024 != 0
        {
            return Err("Harness context must be 16,384–1,048,576 tokens in steps of 1,024".into());
        }
        if !(256..=32_768).contains(&self.max_output_tokens)
            || self.max_output_tokens % 256 != 0
        {
            return Err("Harness reply limit must be 256–32,768 tokens in steps of 256".into());
        }
        if !(50..=90).contains(&self.compaction_threshold_percent)
            || !(5..=40).contains(&self.retain_recent_percent)
            || self.retain_recent_percent >= self.compaction_threshold_percent
        {
            return Err("Harness compaction threshold must be 50–90% and recent-history retention 5–40%, below the threshold".into());
        }
        let message_budget = self.context_window_tokens.checked_sub(self.max_output_tokens)
            .ok_or("Harness reply reservation leaves no message budget")?;
        let pressure_budget = message_budget.checked_sub(HEADROOM_TOKENS)
            .filter(|budget| *budget >= MIN_BUDGET_TOKENS)
            .ok_or("Harness limits leave less than 4,096 tokens before compaction; increase context or reduce the reply limit")?;
        // The pinned service floors a binary floating ratio, including exact
        // integer-boundary rounding. Match that operation order. Validated
        // product bounds above keep both conversions finite and in usize.
        let threshold = (self.context_window_tokens as f64
            * (self.compaction_threshold_percent as f64 / 100.0)).floor() as usize;
        let threshold_tokens = threshold.min(pressure_budget);
        let retain_tokens = (message_budget as f64
            * (self.retain_recent_percent as f64 / 100.0)).floor() as usize;
        if retain_tokens >= threshold_tokens {
            return Err("Harness recent-history retention must fit below its actual compaction trigger".into());
        }
        message_budget.checked_sub(ENVELOPE_TOKENS)
            .filter(|budget| *budget >= MIN_BUDGET_TOKENS)
            .ok_or("Harness limits leave insufficient room for the native context envelope")?;
        Ok(DshResolvedRuntimeConfig {
            context_window_tokens: self.context_window_tokens,
            max_output_tokens: self.max_output_tokens,
            threshold_tokens,
            retain_tokens,
            summary_output_tokens: self.max_output_tokens.min(4_096),
        })
    }
}

/// Explicit complete defaults and absence have the same durable identity.
pub fn canonical_runtime_config(
    config: Option<&DshRuntimeConfig>,
) -> Result<Option<DshRuntimeConfig>, String> {
    let Some(config) = config else { return Ok(None); };
    config.resolve()?;
    Ok((config != &DshRuntimeConfig::default()).then(|| config.clone()))
}

pub fn validate_canonical_runtime_config(
    config: Option<&DshRuntimeConfig>,
) -> Result<(), String> {
    if canonical_runtime_config(config)?.as_ref() != config {
        return Err("Stored Harness working limits are not canonical".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn defaults_preserve_current_pressure_retention_and_summary() {
        let resolved = DshRuntimeConfig::default().resolve().expect("Current defaults");
        assert_eq!(resolved.threshold_tokens, 20_480);
        assert_eq!(resolved.retain_tokens, 4_587);
        assert_eq!(resolved.summary_output_tokens, 4_096);
        assert_eq!(canonical_runtime_config(None).expect("Missing defaults"), None);
        assert_eq!(canonical_runtime_config(Some(&DshRuntimeConfig::default())).expect("Explicit defaults"), None);
    }

    #[test]
    fn larger_window_and_smaller_reply_have_derived_budgets() {
        let config = DshRuntimeConfig { context_window_tokens: 131_072, max_output_tokens: 8_192, ..DshRuntimeConfig::default() };
        let resolved = config.resolve().expect("Custom policy");
        assert_eq!((resolved.threshold_tokens, resolved.retain_tokens, resolved.summary_output_tokens), (104_857, 19_660, 4_096));
        let small = DshRuntimeConfig { max_output_tokens: 256, ..DshRuntimeConfig::default() }.resolve().expect("Small reply");
        assert_eq!(small.summary_output_tokens, 256);
        let edge = DshRuntimeConfig { context_window_tokens: 46_080,
            compaction_threshold_percent: 70, ..DshRuntimeConfig::default() }
            .resolve().expect("Pinned fractional boundary");
        assert_eq!(edge.threshold_tokens, 32_255);
    }

    #[test]
    fn coupled_limits_reject_zero_pressure_and_excess_retention() {
        for config in [
            DshRuntimeConfig { max_output_tokens: 24_576, ..DshRuntimeConfig::default() },
            DshRuntimeConfig { max_output_tokens: 20_480, retain_recent_percent: 40, ..DshRuntimeConfig::default() },
            DshRuntimeConfig { context_window_tokens: 16_384, max_output_tokens: 8_192, ..DshRuntimeConfig::default() },
        ] { assert!(config.resolve().is_err()); }
        assert_eq!(DshRuntimeConfig { context_window_tokens: 16_384, ..DshRuntimeConfig::default() }.resolve().expect("Low supported edge").threshold_tokens, 4_096);
    }

    #[test]
    fn individual_bounds_steps_and_revisions_are_strict() {
        for config in [
            DshRuntimeConfig { schema_version: 2, ..DshRuntimeConfig::default() },
            DshRuntimeConfig { context_window_tokens: usize::MAX, ..DshRuntimeConfig::default() },
            DshRuntimeConfig { context_window_tokens: 32_769, ..DshRuntimeConfig::default() },
            DshRuntimeConfig { max_output_tokens: 257, ..DshRuntimeConfig::default() },
            DshRuntimeConfig { max_output_tokens: 0, ..DshRuntimeConfig::default() },
            DshRuntimeConfig { compaction_threshold_percent: 49, ..DshRuntimeConfig::default() },
            DshRuntimeConfig { compaction_threshold_percent: 91, ..DshRuntimeConfig::default() },
            DshRuntimeConfig { retain_recent_percent: 4, ..DshRuntimeConfig::default() },
            DshRuntimeConfig { retain_recent_percent: 41, ..DshRuntimeConfig::default() },
        ] { assert!(config.resolve().is_err()); }
    }

    #[test]
    fn json_rejects_partial_unknown_and_noninteger_values() {
        let value = serde_json::to_value(DshRuntimeConfig::default()).expect("Default JSON");
        for (key, replacement) in [("contextWindowTokens", json!("32768")), ("maxOutputTokens", json!(true)), ("retainRecentPercent", json!(16.5)), ("schemaVersion", json!(-1))] {
            let mut bad = value.clone(); bad[key] = replacement;
            assert!(serde_json::from_value::<DshRuntimeConfig>(bad).is_err());
        }
        let mut unknown = value.clone(); unknown["auto"] = json!(false);
        assert!(serde_json::from_value::<DshRuntimeConfig>(unknown).is_err());
        assert!(serde_json::from_value::<DshRuntimeConfig>(json!({"schemaVersion":1})).is_err());
    }
}
