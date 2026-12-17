use crate::providers::glm::{GlmConfig, GlmProvider, StreamDelta};
use crate::providers::models::{test_model_ping, AiModel, ModelStatus};
use serde_json::Value;
use std::time::Instant;

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn gateway_routed_fallbacks_do_not_inherit_headers_or_credentials() {
        use crate::providers::glm::tests::gateway_fixture;
        use serde_json::json;
        let (first_url, first_server) = gateway_fixture(vec![(
            400,
            "application/json".into(),
            json!({"error":"fixture-first-secret"}).to_string(),
        )])
        .await;
        let (second_url, second_server) = gateway_fixture(vec![(
            400,
            "application/json".into(),
            json!({"error":"fixture-second-secret"}).to_string(),
        )])
        .await;
        let (last_url, last_server) = gateway_fixture(vec![(
            200,
            "application/json".into(),
            json!({"choices":[{"message":{"content":"Isolated fallback"},"finish_reason":"stop"}]})
                .to_string(),
        )])
        .await;
        let mut first = crate::providers::models::get_default_models_fleet().remove(0);
        first.id = "first-gateway".into();
        first.provider = "profile:first-gateway".into();
        first.name = "vendor/first:model".into();
        first.base_url = first_url;
        first.api_key = Some("fixture-first-api-key".into());
        first.is_active = true;
        first.status = ModelStatus::Normal;
        first
            .request_headers
            .insert("x-first-gateway".into(), "fixture-first-secret".into());
        let mut second = first.clone();
        second.id = "second-gateway".into();
        second.provider = "profile:second-gateway".into();
        second.name = "vendor/second:model".into();
        second.base_url = second_url;
        second.api_key = Some("fixture-second-api-key".into());
        second.is_active = false;
        second.request_headers = std::collections::BTreeMap::from([(
            "x-second-gateway".into(),
            "fixture-second-secret".into(),
        )]);
        let mut last = second.clone();
        last.id = "plain-fallback".into();
        last.provider = "profile:plain-fallback".into();
        last.name = "vendor/last:model".into();
        last.base_url = last_url;
        last.api_key = Some("fixture-last-api-key".into());
        last.request_headers.clear();
        let router = AiRouter::new(vec![first, second, last]);
        let result = router
            .execute_routed_turn(vec![], vec![], true, "global-key-must-not-leak", |_| {})
            .await
            .expect("routed real fallback");
        assert_eq!(result.0, "Isolated fallback");
        assert_eq!(result.2, "plain-fallback");
        let first = first_server.await.expect("first gateway capture");
        let second = second_server.await.expect("second gateway capture");
        let last = last_server.await.expect("plain fallback capture");
        assert_eq!(first[0].0["x-first-gateway"], "fixture-first-secret");
        assert!(!first[0].0.contains_key("x-second-gateway"));
        assert_eq!(second[0].0["x-second-gateway"], "fixture-second-secret");
        assert!(!second[0].0.contains_key("x-first-gateway"));
        assert!(!last[0].0.contains_key("x-first-gateway"));
        assert!(!last[0].0.contains_key("x-second-gateway"));
        for (requests, key, model) in [
            (&first, "fixture-first-api-key", "vendor/first:model"),
            (&second, "fixture-second-api-key", "vendor/second:model"),
            (&last, "fixture-last-api-key", "vendor/last:model"),
        ] {
            assert_eq!(requests.len(), 1);
            assert_eq!(requests[0].0["authorization"], format!("Bearer {key}"));
            assert_eq!(requests[0].1["model"], model);
            assert!(!format!("{:?}", requests[0].0).contains("global-key-must-not-leak"));
        }
    }

    #[test]
    fn preserves_local_and_openai_compatible_provider_routes() {
        let mut models = crate::providers::models::get_default_models_fleet();
        let mut local = models[0].clone();
        local.id = "legacy-local".into();
        local.name = "friday-1b-operator".into();
        local.base_url = "http://127.0.0.1:11434/v1".into();
        models.push(local.clone());
        let mut router = AiRouter::new(models);
        router.models.push(local);
        assert!(router.set_active_model("legacy-local").is_ok());
        assert!(router
            .select_execution_candidates()
            .iter()
            .any(|m| m.id == "legacy-local"));
        assert!(router
            .select_execution_candidates()
            .iter()
            .any(|m| m.name.starts_with("gpt-")));
    }

    #[test]
    fn project_provider_pin_keeps_automatic_fallback_and_credentials_isolated() {
        let mut primary = crate::providers::models::get_default_models_fleet().remove(0);
        primary.id = "primary".into();
        primary.is_active = true;
        primary.status = ModelStatus::Normal;
        let mut selected = primary.clone();
        selected.id = "selected".into();
        selected.provider = "profile:selected".into();
        selected.name = "custom-selected-model".into();
        selected.base_url = "https://selected.invalid/v1/responses".into();
        selected.api_key = None;
        selected.is_active = false;
        selected.status = ModelStatus::NoTraffic;
        let mut fallback = primary.clone();
        fallback.id = "enabled-fallback".into();
        fallback.is_active = false;
        let router = AiRouter::new(vec![primary, selected, fallback]);
        let mut captured = router.clone();
        let legacy = GlmProvider::new(GlmConfig {
            api_key: "global-key-must-stay-private".into(),
            ..Default::default()
        });
        let provider = captured.pin_for_request("selected", &legacy).unwrap();
        assert_eq!(
            captured
                .select_execution_candidates()
                .iter()
                .map(|model| model.id.as_str())
                .collect::<Vec<_>>(),
            vec!["selected", "primary", "enabled-fallback"]
        );
        assert_eq!(
            router
                .select_execution_candidates()
                .iter()
                .map(|model| model.id.as_str())
                .collect::<Vec<_>>(),
            vec!["primary", "enabled-fallback"]
        );
        assert_eq!(router.models[1].status, ModelStatus::NoTraffic);
        assert_eq!(router.get_active_model().unwrap().id, "primary");
        assert_eq!(
            provider.config.base_url,
            "https://selected.invalid/v1/responses"
        );
        assert_eq!(provider.config.heavy_model, "custom-selected-model");
        assert!(provider.isolated_credentials);
        assert!(provider.get_effective_api_key().is_empty());
    }
}

#[derive(Clone)]
pub struct AiRouter {
    pub models: Vec<AiModel>,
    pub http: reqwest::Client,
    // Fallback is independent of being globally active. Keep that preference
    // when a project promotes a different profile for its captured request.
    pub(crate) profile_fallback_ids: Option<std::collections::HashSet<String>>,
    transport_ready: bool,
}

impl AiRouter {
    pub fn new(initial_models: Vec<AiModel>) -> Self {
        let mut initial_models: Vec<AiModel> = initial_models
            .into_iter()
            .filter(|m| {
                crate::providers::glm::validate_provider_config(&m.base_url, &m.name).is_ok()
            })
            .collect();
        if initial_models.is_empty() {
            initial_models = crate::providers::models::get_default_models_fleet();
        }
        if !initial_models.iter().any(|m| m.is_active) {
            if let Some(first) = initial_models.first_mut() {
                first.is_active = true;
            }
        }
        let (http, transport_ready) = match crate::providers::glm::inference_client() {
            Ok(http) => (http, true),
            Err(_) => (reqwest::Client::default(), false),
        };

        Self {
            models: initial_models,
            http,
            profile_fallback_ids: None,
            transport_ready,
        }
    }

    pub fn get_models(&self) -> &[AiModel] {
        &self.models
    }

    pub fn get_active_model(&self) -> Option<&AiModel> {
        self.models
            .iter()
            .find(|m| m.is_active)
            .or_else(|| self.models.first())
    }

    pub fn set_active_model(&mut self, id: &str) -> Result<(), String> {
        if let Some(model) = self.models.iter().find(|m| m.id == id) {
            crate::providers::glm::validate_provider_config(&model.base_url, &model.name)?;
        }
        let exists = self.models.iter().any(|m| m.id == id);
        if !exists {
            return Err(format!("Model '{}' not found in fleet", id));
        }
        for m in &mut self.models {
            m.is_active = m.id == id;
        }
        Ok(())
    }

    /// Promote the selected profile while preserving configured fallbacks.
    /// NoTraffic excludes automatic routing, but not explicit selection.
    pub fn pin_for_request(
        &mut self,
        id: &str,
        legacy_provider: &GlmProvider,
    ) -> Result<GlmProvider, String> {
        let mut selected = self
            .models
            .iter()
            .find(|model| model.id == id)
            .cloned()
            .ok_or_else(|| format!("Model '{id}' not found in fleet"))?;
        crate::providers::glm::validate_provider_config(&selected.base_url, &selected.name)?;
        selected.is_active = true;
        selected.status = ModelStatus::Normal;
        let global_key = if selected.provider.starts_with("profile:") {
            String::new()
        } else {
            legacy_provider.get_effective_api_key()
        };
        let provider = self.provider_for_model(&selected, &global_key);
        for model in &mut self.models {
            model.is_active = model.id == id;
            if model.is_active {
                model.status = ModelStatus::Normal;
            } else if model.provider.starts_with("profile:")
                && self
                    .profile_fallback_ids
                    .as_ref()
                    .is_some_and(|ids| !ids.contains(&model.id))
            {
                model.status = ModelStatus::NoTraffic;
            }
        }
        Ok(provider)
    }

    fn provider_for_model(&self, model: &AiModel, global_key: &str) -> GlmProvider {
        let key = model
            .api_key
            .as_deref()
            .filter(|key| !key.trim().is_empty())
            .unwrap_or(if model.provider.starts_with("profile:") {
                ""
            } else {
                global_key
            });
        let name = if model.provider == "local_edge" {
            &model.id
        } else {
            &model.name
        };
        let config = GlmConfig {
            base_url: model.base_url.clone(),
            api_key: key.to_string(),
            heavy_model: name.clone(),
            light_model: name.clone(),
        };
        let mut provider = GlmProvider::with_client(config, self.http.clone());
        provider.isolated_credentials = model.provider.starts_with("profile:");
        provider.request_headers = model.request_headers.clone();
        provider.transport_ready = self.transport_ready;
        provider
    }

    pub fn toggle_status(&mut self, id: &str, new_status: ModelStatus) -> Result<(), String> {
        if let Some(m) = self.models.iter_mut().find(|m| m.id == id) {
            m.status = new_status;
            Ok(())
        } else {
            Err(format!("Model '{}' not found", id))
        }
    }

    pub fn update_model(&mut self, updated: AiModel) {
        if let Some(pos) = self.models.iter().position(|m| m.id == updated.id) {
            self.models[pos] = updated;
        } else {
            self.models.push(updated);
        }
    }

    pub fn add_model(&mut self, new_model: AiModel) {
        self.models.retain(|m| m.id != new_model.id);
        self.models.push(new_model);
    }

    pub fn delete_model(&mut self, id: &str) -> Result<(), String> {
        let initial_len = self.models.len();
        self.models.retain(|m| m.id != id);
        if self.models.len() == initial_len {
            return Err(format!("Model '{}' not found", id));
        }
        // Ensure at least one model is active
        if !self.models.iter().any(|m| m.is_active) {
            if let Some(first) = self.models.first_mut() {
                first.is_active = true;
            }
        }
        Ok(())
    }

    /// Selects the best candidate model for reasoning turns, respecting status and fallback
    pub fn select_execution_candidates(&self) -> Vec<AiModel> {
        let mut candidates = Vec::new();

        // 1. Primary active model (skip if marked NoTraffic)
        if let Some(active) = self.get_active_model() {
            if active.status != ModelStatus::NoTraffic
                && crate::providers::glm::validate_provider_config(&active.base_url, &active.name)
                    .is_ok()
            {
                candidates.push(active.clone());
            }
        }

        // 2. Normal status models as fallback
        for m in &self.models {
            if candidates.iter().all(|c| c.id != m.id)
                && m.status == ModelStatus::Normal
                && crate::providers::glm::validate_provider_config(&m.base_url, &m.name).is_ok()
            {
                candidates.push(m.clone());
            }
        }

        // 3. Demoted models if no Normal model exists
        for m in &self.models {
            if candidates.iter().all(|c| c.id != m.id)
                && m.status == ModelStatus::Demote
                && crate::providers::glm::validate_provider_config(&m.base_url, &m.name).is_ok()
            {
                candidates.push(m.clone());
            }
        }

        candidates
    }

    /// Tests a model connection with real ping, updating its tracker bar and metrics
    pub async fn test_model(
        &mut self,
        id: &str,
        effective_key: &str,
    ) -> Result<(u64, u64, String), String> {
        if !self.transport_ready {
            return Err("The inference transport could not be initialized".into());
        }
        let model = self
            .models
            .iter()
            .find(|m| m.id == id)
            .cloned()
            .ok_or_else(|| format!("Model '{}' not found", id))?;

        let key = model
            .api_key
            .as_deref()
            .filter(|k| !k.trim().is_empty())
            .unwrap_or(if model.provider.starts_with("profile:") {
                ""
            } else {
                effective_key
            });

        let res = test_model_ping(&self.http, &model, key).await;

        if let Some(m) = self.models.iter_mut().find(|m| m.id == id) {
            match &res {
                Ok((ttft, lat, msg)) => {
                    m.update_with_test_result(true, *ttft, *lat, msg);
                }
                Err(err) => {
                    m.update_with_test_result(false, 0, 0, err);
                }
            }
        }

        res
    }

    /// Executes completion with automatic fallback across models in candidate priority
    pub async fn execute_routed_turn<F>(
        &self,
        messages: Vec<Value>,
        tools: Vec<Value>,
        needs_reasoning: bool,
        global_key: &str,
        on_delta: F,
    ) -> Result<(String, Vec<Value>, String, u64, u64), String>
    where
        F: FnMut(StreamDelta) + Clone,
    {
        let candidates = self.select_execution_candidates();
        if candidates.is_empty() {
            return Err("No AI models available in fleet".to_string());
        }

        let mut primary_err = String::new();
        let mut last_err = String::new();

        for (i, candidate) in candidates.into_iter().enumerate() {
            let provider = self.provider_for_model(&candidate, global_key);
            let start = Instant::now();

            match provider
                .stream_completion(
                    messages.clone(),
                    tools.clone(),
                    needs_reasoning,
                    on_delta.clone(),
                )
                .await
            {
                Ok((text, tools_res)) => {
                    let total_ms = start.elapsed().as_millis() as u64;
                    let ttft_ms = (total_ms / 3).max(50);
                    return Ok((text, tools_res, candidate.id, ttft_ms, total_ms));
                }
                Err(e) => {
                    tracing::warn!(
                        "Model '{}' failed turn: {}. Attempting fallback...",
                        candidate.id,
                        e
                    );
                    if i == 0 {
                        primary_err = format!("Configured model '{}' error: {}", candidate.name, e);
                    }
                    last_err = format!("Model '{}': {}", candidate.name, e);
                }
            }
        }

        let summary_err = if !primary_err.is_empty() {
            primary_err
        } else {
            last_err
        };
        Err(summary_err)
    }
}
