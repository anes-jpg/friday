use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::time::{Duration, Instant};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum ModelStatus {
    #[serde(rename = "Normal")]
    Normal,
    #[serde(rename = "Demote")]
    Demote,
    #[serde(rename = "No traffic")]
    NoTraffic,
}

impl ModelStatus {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Normal => "Normal",
            Self::Demote => "Demote",
            Self::NoTraffic => "No traffic",
        }
    }

    #[allow(clippy::should_implement_trait)]
    pub fn from_str(s: &str) -> Self {
        match s {
            "Normal" => Self::Normal,
            "Demote" => Self::Demote,
            _ => Self::NoTraffic,
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct TrackerBlock {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub key: Option<String>,
    pub color: String,
    pub tooltip: String,
    pub latency_ms: u64,
    pub status: String,
    pub timestamp: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ModelTelemetry {
    pub availability_pct: f64,
    pub ttft_p90_ms: u64,
    pub avg_latency_ms: u64,
    pub tracker_history: Vec<TrackerBlock>,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct AiModel {
    pub id: String,
    pub name: String,
    pub provider: String,
    pub base_url: String,
    #[serde(skip_serializing)]
    pub api_key: Option<String>,
    #[serde(skip)]
    pub request_headers: BTreeMap<String, String>,
    pub capabilities: Vec<String>,
    pub status: ModelStatus,
    pub priority: u32,
    pub is_active: bool,
    pub telemetry: ModelTelemetry,
}

impl std::fmt::Debug for AiModel {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("AiModel")
            .field("id", &self.id)
            .field("name", &self.name)
            .field("provider", &self.provider)
            .field("base_url", &self.base_url)
            .field("api_key", &"[redacted]")
            .field("request_header_count", &self.request_headers.len())
            .field("capabilities", &self.capabilities)
            .field("status", &self.status)
            .field("priority", &self.priority)
            .field("is_active", &self.is_active)
            .field("telemetry", &self.telemetry)
            .finish()
    }
}

impl AiModel {
    pub fn update_with_test_result(
        &mut self,
        success: bool,
        ttft_ms: u64,
        latency_ms: u64,
        _msg: &str,
    ) {
        let duration = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default();
        let timestamp = duration.as_secs() as i64;
        let hours = (timestamp / 3600) % 24;
        let mins = (timestamp / 60) % 60;
        let secs = timestamp % 60;
        let time_str = format!("{:02}:{:02}:{:02}", hours, mins, secs);

        let (color, status_text) = if success {
            if latency_ms > 10000 {
                ("bg-amber-500", "200 Slow")
            } else {
                ("bg-[hsl(var(--success))]", "200 OK")
            }
        } else {
            ("bg-rose-500", "500 Error")
        };

        let tooltip = format!(
            "{} · {}ms (TTFT: {}ms) · {}",
            time_str, latency_ms, ttft_ms, status_text
        );

        let new_block = TrackerBlock {
            key: Some(format!("{}-{}", self.id, timestamp)),
            color: color.to_string(),
            tooltip,
            latency_ms,
            status: status_text.to_string(),
            timestamp,
        };

        let mut history = self.telemetry.tracker_history.clone();
        if history.len() >= 50 {
            history.remove(0);
        }
        history.push(new_block);

        // Recalculate metrics
        let total = history.len();
        let success_count = history.iter().filter(|b| !b.color.contains("rose")).count();
        let avail = if total > 0 {
            (success_count as f64 / total as f64) * 100.0
        } else {
            100.0
        };

        let mut latencies: Vec<u64> = history
            .iter()
            .map(|b| b.latency_ms)
            .filter(|&l| l > 0)
            .collect();
        latencies.sort_unstable();

        let avg = if !latencies.is_empty() {
            latencies.iter().sum::<u64>() / latencies.len() as u64
        } else {
            latency_ms
        };

        let p90_idx = if !latencies.is_empty() {
            ((latencies.len() as f64) * 0.9).min(latencies.len() as f64 - 1.0) as usize
        } else {
            0
        };
        let p90 = latencies.get(p90_idx).copied().unwrap_or(ttft_ms);

        self.telemetry.availability_pct = (avail * 100.0).round() / 100.0;
        self.telemetry.avg_latency_ms = avg;
        self.telemetry.ttft_p90_ms = p90;
        self.telemetry.tracker_history = history;

        if !success && self.status == ModelStatus::Normal {
            self.status = ModelStatus::Demote;
        }
    }
}

fn build_synthetic_tracker(
    pattern: &str, // 'G': green, 'Y': yellow, 'O': orange, 'R': red, '.': edge/gray
    base_latency: u64,
) -> Vec<TrackerBlock> {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64;
    let chars: Vec<char> = pattern.chars().collect();
    let total = chars.len();

    chars
        .into_iter()
        .enumerate()
        .map(|(i, c)| {
            let offset_sec = ((total - 1 - i) * 60) as i64;
            let ts = now - offset_sec;
            let hours = (ts.max(0) / 3600) % 24;
            let mins = (ts.max(0) / 60) % 60;
            let time_str = format!("{:02}:{:02}", hours, mins);

            let (color, status, mult) = match c {
                'G' => ("bg-[hsl(var(--success))]", "200 OK", 1.0),
                'Y' => ("bg-amber-500", "200 High TTFT", 1.8),
                'O' => ("bg-orange-500", "200 Degraded", 2.6),
                'R' => ("bg-rose-500", "502 Gateway Timeout", 5.0),
                _ => ("bg-[var(--color-edge)]/60", "No Traffic", 0.0),
            };

            let lat = (base_latency as f64 * mult) as u64;
            let tooltip = if c == '.' {
                format!("{} Â· Idle", time_str)
            } else {
                format!("{} Â· {}ms Â· {}", time_str, lat, status)
            };

            TrackerBlock {
                key: Some(format!("b-{}", i)),
                color: color.to_string(),
                tooltip,
                latency_ms: lat,
                status: status.to_string(),
                timestamp: ts,
            }
        })
        .collect()
}

/// Default fleet seed matching user's Agent Router dashboard and 2026 Edge SLMs for 2GB VRAM
pub fn get_default_models_fleet() -> Vec<AiModel> {
    vec![
        AiModel {
            id: "smollm2-1.7b".to_string(),
            name: "SmolLM2-1.7B-Instruct (4-bit Â· 1.05GB VRAM)".to_string(),
            provider: "local_edge".to_string(),
            base_url: "http://127.0.0.1:11434/v1".to_string(),
            api_key: None,
            request_headers: BTreeMap::new(),
            capabilities: vec![
                "chat".to_string(),
                "local_edge".to_string(),
                "vram_sub_2gb".to_string(),
                "tool_calling".to_string(),
                "responses".to_string(),
            ],
            status: ModelStatus::Normal,
            priority: 0,
            is_active: false,
            telemetry: ModelTelemetry {
                availability_pct: 100.0,
                ttft_p90_ms: 85,
                avg_latency_ms: 280,
                tracker_history: build_synthetic_tracker(
                    "GGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGG",
                    280,
                ),
            },
        },
        AiModel {
            id: "bitnet-b1.58-2b".to_string(),
            name: "BitNet b1.58 2B (1-Bit Ternary Â· 410MB VRAM Â· Cold)".to_string(),
            provider: "local_edge".to_string(),
            base_url: "http://127.0.0.1:11434/v1".to_string(),
            api_key: None,
            request_headers: BTreeMap::new(),
            capabilities: vec![
                "chat".to_string(),
                "local_edge".to_string(),
                "vram_sub_2gb".to_string(),
                "cold_thermal".to_string(),
                "responses".to_string(),
            ],
            status: ModelStatus::Normal,
            priority: 1,
            is_active: false,
            telemetry: ModelTelemetry {
                availability_pct: 100.0,
                ttft_p90_ms: 45,
                avg_latency_ms: 175,
                tracker_history: build_synthetic_tracker(
                    "GGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGG",
                    175,
                ),
            },
        },
        AiModel {
            id: "lfm-1b".to_string(),
            name: "Liquid LFM-1B (Non-Transformer LNN Â· 650MB VRAM)".to_string(),
            provider: "local_edge".to_string(),
            base_url: "http://127.0.0.1:11434/v1".to_string(),
            api_key: None,
            request_headers: BTreeMap::new(),
            capabilities: vec![
                "chat".to_string(),
                "local_edge".to_string(),
                "vram_sub_2gb".to_string(),
                "zero_kv_blowout".to_string(),
                "responses".to_string(),
            ],
            status: ModelStatus::Normal,
            priority: 2,
            is_active: false,
            telemetry: ModelTelemetry {
                availability_pct: 100.0,
                ttft_p90_ms: 40,
                avg_latency_ms: 190,
                tracker_history: build_synthetic_tracker(
                    "GGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGG",
                    190,
                ),
            },
        },
        AiModel {
            id: "friday-1b-operator".to_string(),
            name: "FRIDAY-1B-Operator (Fine-Tuned GGUF Â· 1.05GB VRAM)".to_string(),
            provider: "local_edge".to_string(),
            base_url: "http://127.0.0.1:11434/v1".to_string(),
            api_key: None,
            request_headers: BTreeMap::new(),
            capabilities: vec![
                "chat".to_string(),
                "local_edge".to_string(),
                "vram_sub_2gb".to_string(),
                "friday_native".to_string(),
                "tool_calling".to_string(),
                "responses".to_string(),
            ],
            status: ModelStatus::Normal,
            priority: 0,
            is_active: false,
            telemetry: ModelTelemetry {
                availability_pct: 100.0,
                ttft_p90_ms: 60,
                avg_latency_ms: 210,
                tracker_history: build_synthetic_tracker(
                    "GGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGG",
                    210,
                ),
            },
        },
        AiModel {
            id: "gpt-6-astra".to_string(),
            name: "gpt-6-astra".to_string(),
            provider: "agentrouter".to_string(),
            base_url: "https://agentrouter.org/v1".to_string(),
            api_key: None,
            request_headers: BTreeMap::new(),
            capabilities: vec!["chat".to_string(), "responses".to_string()],
            status: ModelStatus::Normal,
            priority: 4,
            is_active: true,
            telemetry: ModelTelemetry {
                availability_pct: 98.45,
                ttft_p90_ms: 31983,
                avg_latency_ms: 13388,
                tracker_history: build_synthetic_tracker(
                    "..................................GGGGGGGG..................",
                    13388,
                ),
            },
        },
        AiModel {
            id: "deepseek-v4-flash".to_string(),
            name: "deepseek-v4-flash".to_string(),
            provider: "agentrouter".to_string(),
            base_url: "https://agentrouter.org/v1".to_string(),
            api_key: None,
            request_headers: BTreeMap::new(),
            capabilities: vec![
                "chat".to_string(),
                "responses".to_string(),
                "claude_native".to_string(),
            ],
            status: ModelStatus::Demote,
            priority: 1,
            is_active: false,
            telemetry: ModelTelemetry {
                availability_pct: 95.44,
                ttft_p90_ms: 1862,
                avg_latency_ms: 5410,
                tracker_history: build_synthetic_tracker(
                    "OOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOO",
                    5410,
                ),
            },
        },
        AiModel {
            id: "claude-opus-5".to_string(),
            name: "claude-opus-5".to_string(),
            provider: "agentrouter".to_string(),
            base_url: "https://agentrouter.org/v1".to_string(),
            api_key: None,
            request_headers: BTreeMap::new(),
            capabilities: vec!["claude_native".to_string()],
            status: ModelStatus::Demote,
            priority: 2,
            is_active: false,
            telemetry: ModelTelemetry {
                availability_pct: 95.01,
                ttft_p90_ms: 22500,
                avg_latency_ms: 23778,
                tracker_history: build_synthetic_tracker(
                    "..................................OOOOOOOO..................",
                    23778,
                ),
            },
        },
        AiModel {
            id: "claude-opus-4-8".to_string(),
            name: "claude-opus-4-8".to_string(),
            provider: "agentrouter".to_string(),
            base_url: "https://agentrouter.org/v1".to_string(),
            api_key: None,
            request_headers: BTreeMap::new(),
            capabilities: vec!["claude_native".to_string()],
            status: ModelStatus::Demote,
            priority: 3,
            is_active: false,
            telemetry: ModelTelemetry {
                availability_pct: 98.03,
                ttft_p90_ms: 9276,
                avg_latency_ms: 14008,
                tracker_history: build_synthetic_tracker(
                    "..................................GGGGGGOO..................",
                    14008,
                ),
            },
        },
        AiModel {
            id: "claude-fable-5".to_string(),
            name: "claude-fable-5".to_string(),
            provider: "agentrouter".to_string(),
            base_url: "https://agentrouter.org/v1".to_string(),
            api_key: None,
            request_headers: BTreeMap::new(),
            capabilities: vec!["claude_native".to_string()],
            status: ModelStatus::NoTraffic,
            priority: 4,
            is_active: false,
            telemetry: ModelTelemetry {
                availability_pct: 0.0,
                ttft_p90_ms: 0,
                avg_latency_ms: 0,
                tracker_history: build_synthetic_tracker(
                    "............................................................",
                    0,
                ),
            },
        },
        AiModel {
            id: "glm-5.3".to_string(),
            name: "glm-5.3".to_string(),
            provider: "agentrouter".to_string(),
            base_url: "https://agentrouter.org/v1".to_string(),
            api_key: None,
            request_headers: BTreeMap::new(),
            capabilities: vec![
                "chat".to_string(),
                "claude_native".to_string(),
                "responses".to_string(),
            ],
            status: ModelStatus::NoTraffic,
            priority: 5,
            is_active: false,
            telemetry: ModelTelemetry {
                availability_pct: 0.0,
                ttft_p90_ms: 0,
                avg_latency_ms: 0,
                tracker_history: build_synthetic_tracker(
                    "............................................................",
                    0,
                ),
            },
        },
        AiModel {
            id: "gpt-5.6-sol".to_string(),
            name: "gpt-5.6-sol".to_string(),
            provider: "agentrouter".to_string(),
            base_url: "https://agentrouter.org/v1".to_string(),
            api_key: None,
            request_headers: BTreeMap::new(),
            capabilities: vec!["chat".to_string(), "responses".to_string()],
            status: ModelStatus::NoTraffic,
            priority: 6,
            is_active: false,
            telemetry: ModelTelemetry {
                availability_pct: 0.0,
                ttft_p90_ms: 0,
                avg_latency_ms: 0,
                tracker_history: build_synthetic_tracker(
                    "............................................................",
                    0,
                ),
            },
        },
    ]
}

/// Tests a specific model connection with a lightweight prompt, measuring TTFT and latency
pub async fn test_model_ping(
    http: &reqwest::Client,
    model: &AiModel,
    api_key: &str,
) -> Result<(u64, u64, String), String> {
    crate::providers::glm::validate_provider_config(&model.base_url, &model.name)?;
    crate::provider_headers::validate_values(&model.request_headers)?;
    if api_key.trim().is_empty()
        && model.request_headers.is_empty()
        && !crate::providers::glm::is_local_endpoint(&model.base_url)
    {
        return Err("No API key configured for model test".to_string());
    }
    let effective_key =
        if api_key.trim().is_empty() && crate::providers::glm::is_local_endpoint(&model.base_url) {
            "ollama"
        } else {
            api_key.trim()
        };
    let url = crate::providers::glm::normalize_api_url(&model.base_url);
    let responses_api = url.ends_with("/responses");
    let is_reasoner = model.name.contains("reasoner") || model.name.contains("r1");
    let model_tag = if model.provider == "local_edge" {
        &model.id
    } else {
        &model.name
    };

    let mut map = serde_json::Map::new();
    map.insert("model".to_string(), json!(model_tag));
    let input = json!([{ "role": "user", "content": "ping" }]);
    if responses_api {
        map.insert("input".to_string(), input);
        map.insert("store".to_string(), json!(false));
        map.insert("max_output_tokens".to_string(), json!(16));
    } else {
        map.insert("messages".to_string(), input);
        map.insert("max_tokens".to_string(), json!(16));
        if !is_reasoner {
            map.insert("temperature".to_string(), json!(0.0));
        }
    }
    map.insert("stream".to_string(), json!(false));
    let payload = Value::Object(map);

    let start = Instant::now();
    let mut request = http.post(&url);
    if !effective_key.is_empty() {
        request = request.bearer_auth(effective_key);
    }
    let res = crate::providers::glm::apply_request_headers(request, &model.request_headers)?
        .json(&payload)
        .timeout(Duration::from_secs(15))
        .send()
        .await
        .map_err(|_| "The model connection request failed".to_string())?;

    let ttft = start.elapsed().as_millis() as u64;

    if !res.status().is_success() {
        let status = res.status();
        return Err(format!("Model test returned HTTP {status}"));
    }

    let body: Value = res
        .json()
        .await
        .map_err(|_| "The model test returned invalid JSON".to_string())?;
    if body.get("error").is_some_and(|error| !error.is_null()) {
        return Err("The provider returned a model test error".into());
    }
    let total_latency = start.elapsed().as_millis() as u64;

    let content = if responses_api {
        crate::providers::responses::output_items(&body)?.0
    } else {
        body.get("choices")
            .and_then(|c| c.as_array())
            .and_then(|a| a.first())
            .and_then(|f| f.get("message"))
            .and_then(|m| {
                m.get("content")
                    .and_then(Value::as_str)
                    .or_else(|| m.get("reasoning_content").and_then(Value::as_str))
            })
            .unwrap_or_default()
            .to_string()
    };
    if content.trim().is_empty() {
        return Err("The model test returned no response text".into());
    }

    Ok((ttft, total_latency, content))
}

#[cfg(test)]
mod gateway_tests {
    use super::*;

    #[tokio::test]
    async fn gateway_responses_ping_uses_native_payload_and_requires_actual_text() {
        use crate::providers::glm::tests::gateway_fixture;
        for (body, success) in [
            (
                json!({"status":"completed","error":null,"output":[{"type":"message","content":[{"type":"output_text","text":"Actual Responses pong"}]}]}),
                true,
            ),
            (
                json!({"status":"incomplete","incomplete_details":{"reason":"fixture-ping-response-secret"},"output":[{"type":"message","content":[{"type":"output_text","text":"partial"}]}]}),
                false,
            ),
            (
                json!({"status":"failed","error":{"message":"fixture-ping-response-secret"},"output":[]}),
                false,
            ),
            (json!({"status":"completed","output":[]}), false),
            (
                json!({"status":"completed","output":[{"type":"message","content":[{"type":"output_text","text":"   "}]}]}),
                false,
            ),
            (
                json!({"status":"completed","output":[{"type":"function_call","call_id":"unexpected-ping-tool","name":"read","arguments":"{}"}]}),
                false,
            ),
        ] {
            let (url, server) =
                gateway_fixture(vec![(200, "application/json".into(), body.to_string())]).await;
            let mut model = get_default_models_fleet().remove(0);
            model.provider = "profile:responses-ping".into();
            model.base_url = format!("{url}/responses/");
            model.name = "vendor/responses-ping:model".into();
            model.request_headers.insert(
                "x-openai-actor-authorization".into(),
                "fixture-ping-response-secret".into(),
            );
            let client = crate::providers::glm::inference_client().expect("Responses ping client");
            let result = test_model_ping(&client, &model, "fixture-responses-ping-key").await;
            if success {
                assert_eq!(
                    result.expect("actual completed Responses ping").2,
                    "Actual Responses pong"
                );
            } else {
                let error = result.expect_err("Responses ping must not fabricate success");
                assert!(!error.contains("fixture-ping-response-secret"));
                assert!(!error.contains("fixture-responses-ping-key"));
            }
            let requests = server.await.expect("Responses ping request capture");
            assert_eq!(requests.len(), 1);
            let (headers, payload) = &requests[0];
            assert_eq!(
                headers["x-openai-actor-authorization"],
                "fixture-ping-response-secret"
            );
            assert_eq!(
                headers["authorization"],
                "Bearer fixture-responses-ping-key"
            );
            assert_eq!(payload["model"], "vendor/responses-ping:model");
            assert_eq!(
                payload["input"],
                json!([{ "role":"user", "content":"ping" }])
            );
            assert_eq!(payload["store"], false);
            assert_eq!(payload["stream"], false);
            assert_eq!(payload["max_output_tokens"], 16);
            for forbidden in ["messages", "max_tokens", "temperature"] {
                assert!(payload.get(forbidden).is_none());
            }
        }
    }

    #[tokio::test]
    async fn gateway_chat_ping_rejects_missing_text_instead_of_fabricating_ok() {
        use crate::providers::glm::tests::gateway_fixture;
        for body in [
            json!({"choices":[]}),
            json!({"choices":[{"message":{"content":" "}}]}),
        ] {
            let (url, server) =
                gateway_fixture(vec![(200, "application/json".into(), body.to_string())]).await;
            let mut model = get_default_models_fleet().remove(0);
            model.base_url = url;
            let client = crate::providers::glm::inference_client().expect("chat ping client");
            assert!(test_model_ping(&client, &model, "fixture-chat-ping-key")
                .await
                .expect_err("no fabricated ping success")
                .contains("no response text"));
            server.await.expect("empty chat ping capture");
        }
    }

    #[test]
    fn gateway_model_credentials_are_not_serialized_debugged_or_deserialized() {
        let mut model = get_default_models_fleet().remove(0);
        model.api_key = Some("fixture-model-api-secret".into());
        model.request_headers.insert(
            "x-openai-actor-authorization".into(),
            "fixture-model-gateway-secret".into(),
        );
        let mut public = serde_json::to_value(&model).expect("model public DTO");
        assert!(public.get("request_headers").is_none());
        assert!(!public.to_string().contains("fixture-model-gateway-secret"));
        let debug = format!("{model:?}");
        assert!(!debug.contains("fixture-model-api-secret"));
        assert!(!debug.contains("fixture-model-gateway-secret"));
        public["request_headers"] =
            json!({"x-openai-actor-authorization":"untrusted-import-secret"});
        let imported: AiModel = serde_json::from_value(public).expect("untrusted model import");
        assert!(imported.request_headers.is_empty());
    }

    #[tokio::test]
    async fn gateway_model_ping_sends_its_own_headers_and_redacts_http_failures() {
        use crate::providers::glm::tests::gateway_fixture;
        for status in [200, 401] {
            let body = if status == 200 {
                json!({"choices":[{"message":{"content":"pong"}}]})
            } else {
                json!({"error":"fixture-ping-gateway-secret"})
            };
            let (url, server) =
                gateway_fixture(vec![(status, "application/json".into(), body.to_string())]).await;
            let mut model = get_default_models_fleet().remove(0);
            model.provider = "profile:ping-gateway".into();
            model.base_url = url;
            model.name = "vendor/ping:model".into();
            model.request_headers.insert(
                "x-openai-actor-authorization".into(),
                "fixture-ping-gateway-secret".into(),
            );
            let client = crate::providers::glm::inference_client().expect("ping inference client");
            let result = test_model_ping(&client, &model, "fixture-ping-api-key").await;
            if status == 200 {
                assert_eq!(result.expect("gateway ping result").2, "pong");
            } else {
                assert!(!result
                    .expect_err("gateway ping failure")
                    .contains("fixture-ping-gateway-secret"));
            }
            let requests = server.await.expect("gateway ping capture");
            assert_eq!(
                requests[0].0["x-openai-actor-authorization"],
                "fixture-ping-gateway-secret"
            );
            assert_eq!(
                requests[0].0["authorization"],
                "Bearer fixture-ping-api-key"
            );
            assert_eq!(requests[0].1["model"], "vendor/ping:model");
            assert_eq!(requests[0].1["stream"], false);
        }
    }
}
