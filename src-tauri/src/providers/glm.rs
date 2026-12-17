use eventsource_stream::Eventsource;
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::time::Duration;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct GlmConfig {
    pub base_url: String,
    pub api_key: String,
    pub heavy_model: String,
    pub light_model: String,
}

impl Default for GlmConfig {
    fn default() -> Self {
        Self {
            base_url: "https://open.bigmodel.cn/api/paas/v4".to_string(),
            api_key: String::new(),
            heavy_model: "glm-4-plus".to_string(),
            light_model: "glm-4-flash".to_string(),
        }
    }
}

pub fn validate_provider_config(base_url: &str, model: &str) -> Result<(), String> {
    let url = reqwest::Url::parse(base_url.trim())
        .map_err(|_| "Enter a valid OpenAI-compatible endpoint".to_string())?;
    if url.scheme() != "https" && url.scheme() != "http" {
        return Err("Use an HTTP or HTTPS OpenAI-compatible endpoint.".to_string());
    }
    if model.trim().is_empty() {
        return Err("Enter a model name for reasoning.".to_string());
    }
    Ok(())
}

pub fn is_local_endpoint(base_url: &str) -> bool {
    reqwest::Url::parse(base_url)
        .ok()
        .and_then(|url| url.host_str().map(str::to_string))
        .map(|host| {
            let host = host.trim_matches(['[', ']']).to_ascii_lowercase();
            host == "localhost"
                || host.ends_with(".localhost")
                || host == "::1"
                || host.starts_with("127.")
        })
        .unwrap_or(false)
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub enum StreamDelta {
    Token(String),
    ToolCall {
        id: String,
        name: String,
        arguments: Value,
    },
    Done,
}

#[derive(Default)]
struct ToolCallAccumulator {
    id: String,
    name: String,
    arguments_buffer: String,
}

fn successful_finish(reason: Option<&Value>) -> Result<bool, String> {
    match reason {
        None | Some(Value::Null) => Ok(false),
        Some(Value::String(reason)) if matches!(reason.as_str(), "stop" | "tool_calls") => Ok(true),
        Some(Value::String(_)) => Err(
            "Chat completion did not finish successfully; partial output was not accepted".into(),
        ),
        Some(_) => Err("Chat completion returned an invalid finish reason".into()),
    }
}

fn completed_tool_call(
    index: usize,
    id: &str,
    name: &str,
    arguments: &Value,
) -> Result<Value, String> {
    if name.trim().is_empty() {
        return Err("Chat completion returned a tool call without a name".into());
    }
    let arguments = if let Some(raw) = arguments.as_str() {
        serde_json::from_str::<Value>(raw)
            .map_err(|_| "Invalid or incomplete tool arguments".to_string())?
    } else {
        arguments.clone()
    };
    if !arguments.is_object() {
        return Err("Tool arguments must be a JSON object".into());
    }
    let id = if id.trim().is_empty() {
        format!("call_{index}")
    } else {
        id.to_string()
    };
    Ok(json!({"id":id,"type":"function","function":{"name":name,"arguments":arguments}}))
}

fn emit_completed_tools<F: FnMut(StreamDelta)>(calls: &[Value], on_delta: &mut F) {
    // Validate the entire batch before emitting any executable tool call.
    for call in calls {
        on_delta(StreamDelta::ToolCall {
            id: call["id"].as_str().unwrap_or_default().to_string(),
            name: call["function"]["name"]
                .as_str()
                .unwrap_or_default()
                .to_string(),
            arguments: call["function"]["arguments"].clone(),
        });
    }
}

/// Robust OpenAI-compatible URL normalizer.
/// Automatically handles DeepSeek, OpenAI, AgentRouter, and Zhipu endpoints without missing paths.
pub fn normalize_api_url(base_url: &str) -> String {
    let trimmed = base_url.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return "https://api.deepseek.com/v1/chat/completions".to_string();
    }
    if trimmed.ends_with("/chat/completions") {
        return trimmed.to_string();
    }
    if trimmed.ends_with("/responses") {
        return trimmed.to_string();
    }
    if trimmed.contains("/api/paas/v4") {
        return format!("{}/chat/completions", trimmed);
    }
    if trimmed.ends_with("/v1") || trimmed.ends_with("/beta") {
        return format!("{}/chat/completions", trimmed);
    }
    format!("{}/v1/chat/completions", trimmed)
}

#[derive(Clone)]
pub struct GlmProvider {
    pub config: GlmConfig,
    pub http: reqwest::Client,
    pub isolated_credentials: bool,
    pub request_headers: BTreeMap<String, String>,
    pub(super) transport_ready: bool,
}

fn effective_key_with_policy<EnvironmentKey, StoredKey>(
    configured_key: &str,
    access_disabled: bool,
    isolated_credentials: bool,
    environment_key: EnvironmentKey,
    stored_key: StoredKey,
) -> String
where
    EnvironmentKey: FnOnce() -> String,
    StoredKey: FnOnce() -> String,
{
    if access_disabled {
        return String::new();
    }
    let key = configured_key.trim();
    if !key.is_empty() {
        return key.to_string();
    }
    if isolated_credentials {
        return String::new();
    }
    let environment_key = environment_key();
    if !environment_key.trim().is_empty() {
        return environment_key.trim().to_string();
    }
    stored_key().trim().to_string()
}

pub(super) fn inference_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(60))
        .tcp_keepalive(Duration::from_secs(30))
        .tcp_nodelay(true)
        .pool_max_idle_per_host(10)
        .pool_idle_timeout(Some(Duration::from_secs(90)))
        .user_agent("Cline/1.0.0")
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "The inference transport could not be initialized".to_string())
}

pub(super) fn apply_request_headers(
    mut request: reqwest::RequestBuilder,
    values: &BTreeMap<String, String>,
) -> Result<reqwest::RequestBuilder, String> {
    crate::provider_headers::validate_values(values)?;
    for (name, value) in values {
        let name = reqwest::header::HeaderName::from_bytes(name.as_bytes())
            .map_err(|_| "A provider request header name is invalid".to_string())?;
        let mut value = reqwest::header::HeaderValue::from_bytes(value.as_bytes())
            .map_err(|_| "A provider request header value is invalid".to_string())?;
        value.set_sensitive(true);
        request = request.header(name, value);
    }
    Ok(request)
}

impl GlmProvider {
    pub fn new(config: GlmConfig) -> Self {
        let (http, transport_ready) = match inference_client() {
            Ok(http) => (http, true),
            Err(_) => (reqwest::Client::default(), false),
        };

        Self {
            config,
            http,
            isolated_credentials: false,
            request_headers: BTreeMap::new(),
            transport_ready,
        }
    }

    pub fn with_client(config: GlmConfig, http: reqwest::Client) -> Self {
        Self {
            config,
            http,
            isolated_credentials: false,
            request_headers: BTreeMap::new(),
            transport_ready: true,
        }
    }

    pub(super) fn inference_request(
        &self,
        url: &str,
        api_key: &str,
    ) -> Result<reqwest::RequestBuilder, String> {
        if !self.transport_ready {
            return Err("The inference transport could not be initialized".into());
        }
        let mut request = self.http.post(url);
        if !api_key.is_empty() {
            request = request.bearer_auth(api_key);
        }
        apply_request_headers(request, &self.request_headers)
    }

    /// Retrieve effective API key from config, env vars (GLM_API_KEY, DEEPSEEK_API_KEY, ZHIPU_API_KEY), or Windows Credential Manager
    pub fn get_effective_api_key(&self) -> String {
        effective_key_with_policy(
            &self.config.api_key,
            crate::credential_policy::is_credential_access_disabled(),
            self.isolated_credentials,
            || {
                [
                    "GLM_API_KEY",
                    "DEEPSEEK_API_KEY",
                    "ZHIPU_API_KEY",
                    "OPENAI_API_KEY",
                ]
                .into_iter()
                .find_map(|name| std::env::var(name).ok())
                .unwrap_or_default()
            },
            || Self::get_key_from_keyring().unwrap_or_default(),
        )
    }

    /// Retrieve API key from Windows Credential Manager (§08 Security Model)
    pub fn get_key_from_keyring() -> Result<String, String> {
        crate::credential_policy::require_credential_access()?;
        let entry =
            keyring::Entry::new("friday-assistant", "glm-api-key").map_err(|e| e.to_string())?;
        entry.get_password().map_err(|e| e.to_string())
    }

    /// Save API key into Windows Credential Manager
    pub fn save_key_to_keyring(api_key: &str) -> Result<(), String> {
        crate::credential_policy::require_credential_access()?;
        let entry =
            keyring::Entry::new("friday-assistant", "glm-api-key").map_err(|e| e.to_string())?;
        entry.set_password(api_key).map_err(|e| e.to_string())
    }

    /// Selects model tier based on turn requirements (D7 & D8 in Build Plan)
    pub fn select_model(&self, needs_reasoning: bool) -> &str {
        if needs_reasoning {
            if !self.config.heavy_model.trim().is_empty() {
                &self.config.heavy_model
            } else if !self.config.light_model.trim().is_empty() {
                &self.config.light_model
            } else {
                "glm-5.3"
            }
        } else {
            if !self.config.light_model.trim().is_empty() {
                &self.config.light_model
            } else if !self.config.heavy_model.trim().is_empty() {
                &self.config.heavy_model
            } else {
                "glm-5.3"
            }
        }
    }

    /// Prepares request payload for OpenAI-compatible `/chat/completions` endpoint
    pub fn prepare_payload(
        &self,
        messages: Vec<Value>,
        tools: Vec<Value>,
        needs_reasoning: bool,
    ) -> Value {
        let model = self.select_model(needs_reasoning);
        let is_deepseek_reasoner = model.contains("deepseek-reasoner") || model == "deepseek-r1";
        let is_local_slm = is_local_endpoint(&self.config.base_url);
        let mut final_messages = messages;
        if is_local_slm && !tools.is_empty() {
            final_messages.insert(0, json!({"role": "system", "content": format!("Available tools: {}. To execute an action, return a tool_call object containing name and args in your JSON response.", serde_json::to_string(&tools).unwrap_or_default())}));
        }

        let mut map = serde_json::Map::new();
        map.insert("model".to_string(), json!(model));
        map.insert("messages".to_string(), json!(final_messages));

        // DeepSeek Reasoner and Local SLMs (Ollama) strictly forbid the OpenAI "tools" schema parameter
        if !tools.is_empty() && !is_deepseek_reasoner && !is_local_slm {
            let mut sanitized_tools = Vec::with_capacity(tools.len());
            for mut t in tools {
                if let Some(func) = t.get_mut("function") {
                    if let Some(n) = func.get("name").and_then(|v| v.as_str()) {
                        if n.contains('.') {
                            func["name"] = json!(n.replace('.', "_"));
                        }
                    }
                    if let Some(params) = func.get_mut("parameters") {
                        if let Some(map) = params.as_object_mut() {
                            if !map.contains_key("type") || map["type"].is_null() {
                                map.insert("type".to_string(), json!("object"));
                            }
                            if !map.contains_key("properties") || map["properties"].is_null() {
                                map.insert("properties".to_string(), json!({}));
                            }
                            if !map.contains_key("required")
                                || map["required"].is_null()
                                || !map["required"].is_array()
                            {
                                map.insert("required".to_string(), json!([]));
                            }
                            if let Some(props) =
                                map.get_mut("properties").and_then(|p| p.as_object_mut())
                            {
                                for (_, prop_val) in props.iter_mut() {
                                    if let Some(prop_obj) = prop_val.as_object_mut() {
                                        if let Some(en) = prop_obj.get("enum") {
                                            if en.is_null() || !en.is_array() {
                                                prop_obj.remove("enum");
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    } else {
                        func["parameters"] = json!({
                            "type": "object",
                            "properties": {},
                            "required": []
                        });
                    }
                }
                sanitized_tools.push(t);
            }
            map.insert("tools".to_string(), json!(sanitized_tools));
        }
        map.insert("stream".to_string(), json!(true));
        if !is_deepseek_reasoner {
            map.insert("temperature".to_string(), json!(0.3));
        }
        map.insert("max_tokens".to_string(), json!(8192));

        Value::Object(map)
    }

    /// Streams completion turns with robust fragmented tool-call accumulation (§05 The GLM Provider)
    /// Includes exponential backoff retry on transient errors (429, 5xx, network failures).
    pub async fn stream_completion<F>(
        &self,
        messages: Vec<Value>,
        tools: Vec<Value>,
        needs_reasoning: bool,
        mut on_delta: F,
    ) -> Result<(String, Vec<Value>), String>
    where
        F: FnMut(StreamDelta),
    {
        let api_key = self.get_effective_api_key();
        validate_provider_config(&self.config.base_url, self.select_model(needs_reasoning))?;
        crate::provider_headers::validate_values(&self.request_headers)?;
        if self
            .config
            .base_url
            .trim_end_matches('/')
            .ends_with("/responses")
        {
            return self
                .stream_responses(messages, tools, needs_reasoning, on_delta)
                .await;
        }
        if api_key.trim().is_empty()
            && self.request_headers.is_empty()
            && !is_local_endpoint(&self.config.base_url)
        {
            return Err("Provider API key not found. Please set your key in Settings or Windows Credential Manager.".to_string());
        }
        let auth_key = if api_key.trim().is_empty() && is_local_endpoint(&self.config.base_url) {
            "ollama".to_string()
        } else {
            api_key
        };

        let payload = self.prepare_payload(messages.clone(), tools.clone(), needs_reasoning);
        let url = normalize_api_url(&self.config.base_url);

        // Retry loop with exponential backoff for transient errors
        const MAX_RETRIES: u32 = 3;
        let retry_delays_ms: [u64; 3] = [500, 1000, 2000];
        let mut last_error = String::new();

        for attempt in 0..=MAX_RETRIES {
            if attempt > 0 {
                let delay = retry_delays_ms
                    .get((attempt - 1) as usize)
                    .copied()
                    .unwrap_or(2000);
                tracing::warn!(
                    "Provider request attempt {}/{} failed: {}. Retrying in {} ms...",
                    attempt,
                    MAX_RETRIES,
                    last_error,
                    delay
                );
                tokio::time::sleep(Duration::from_millis(delay)).await;
            }

            let response = match self
                .inference_request(&url, &auth_key)?
                .json(&payload)
                .send()
                .await
            {
                Ok(r) => r,
                Err(_) => {
                    last_error = "Failed to reach the configured provider endpoint".into();
                    if attempt < MAX_RETRIES {
                        continue; // Network error — retry
                    }
                    return Err(last_error);
                }
            };

            if !response.status().is_success() {
                let status = response.status();
                last_error = format!("Provider API returned HTTP {status}");

                // Only retry on transient/rate-limit errors
                let is_retryable = matches!(status.as_u16(), 429 | 500 | 502 | 503 | 504);
                if is_retryable && attempt < MAX_RETRIES {
                    continue;
                }
                return Err(last_error);
            }

            // Success — process the response below
            // (break out of retry loop with the response)
            let content_type = response
                .headers()
                .get(reqwest::header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok())
                .unwrap_or("");

            // Handle non-streaming JSON response
            if content_type.contains("application/json") {
                return self.handle_json_response(response, &mut on_delta).await;
            }

            // Handle SSE streaming response
            return self
                .handle_sse_stream(
                    response,
                    &messages,
                    &tools,
                    needs_reasoning,
                    &auth_key,
                    &url,
                    &mut on_delta,
                )
                .await;
        }

        Err(last_error)
    }

    /// Handles a non-streaming JSON response from the API.
    async fn handle_json_response<F>(
        &self,
        response: reqwest::Response,
        on_delta: &mut F,
    ) -> Result<(String, Vec<Value>), String>
    where
        F: FnMut(StreamDelta),
    {
        let json: Value = response
            .json()
            .await
            .map_err(|_| "Failed to parse the provider JSON response".to_string())?;

        if json.get("error").is_some() {
            return Err("The provider returned an API error".into());
        }

        let first = json
            .get("choices")
            .and_then(Value::as_array)
            .and_then(|choices| choices.first())
            .ok_or("The API returned no completion choice")?;
        successful_finish(first.get("finish_reason"))?;
        let message = first
            .get("message")
            .ok_or("The API returned no completion message")?;
        let full_text = message
            .get("content")
            .and_then(Value::as_str)
            .or_else(|| message.get("reasoning_content").and_then(Value::as_str))
            .unwrap_or_default()
            .to_string();
        let mut finalized_tools = Vec::new();
        if let Some(tools) = message.get("tool_calls").filter(|tools| !tools.is_null()) {
            let tools = tools
                .as_array()
                .ok_or("Chat completion returned an invalid tool-call list")?;
            for (index, tool) in tools.iter().enumerate() {
                finalized_tools.push(completed_tool_call(
                    index,
                    tool["id"].as_str().unwrap_or_default(),
                    tool["function"]["name"].as_str().unwrap_or_default(),
                    &tool["function"]["arguments"],
                )?);
            }
        }

        if finalized_tools.is_empty() {
            finalized_tools.extend(extract_embedded_tool_calls(&full_text));
        }

        if full_text.trim().is_empty() && finalized_tools.is_empty() {
            return Err("The API returned an empty non-streaming response.".to_string());
        }
        if !full_text.is_empty() {
            on_delta(StreamDelta::Token(full_text.clone()));
        }
        emit_completed_tools(&finalized_tools, on_delta);
        on_delta(StreamDelta::Done);
        Ok((full_text, finalized_tools))
    }

    /// Handles an SSE streaming response, accumulating tool calls and tokens.
    #[allow(clippy::too_many_arguments)]
    async fn handle_sse_stream<F>(
        &self,
        response: reqwest::Response,
        messages: &[Value],
        tools: &[Value],
        needs_reasoning: bool,
        api_key: &str,
        url: &str,
        on_delta: &mut F,
    ) -> Result<(String, Vec<Value>), String>
    where
        F: FnMut(StreamDelta),
    {
        let mut stream = response.bytes_stream().eventsource();
        let mut full_text = String::new();
        let mut tool_accumulators: BTreeMap<usize, ToolCallAccumulator> = BTreeMap::new();
        let mut completed = false;

        while let Some(event_res) = stream.next().await {
            let event = event_res.map_err(|_| "Chat completion stream interrupted".to_string())?;

            let data = event.data.trim();
            if data == "[DONE]" {
                completed = true;
                break;
            }
            if data.is_empty() {
                continue;
            }
            let parsed: Value = serde_json::from_str(data)
                .map_err(|_| "Invalid chat completion event".to_string())?;

            if parsed.get("error").is_some() {
                return Err("The provider returned a stream error".into());
            }

            if let Some(choices) = parsed.get("choices").and_then(|c| c.as_array()) {
                if let Some(first_choice) = choices.first() {
                    completed |= successful_finish(first_choice.get("finish_reason"))?;
                    let delta = first_choice.get("delta");

                    // 1. Text token delta (supports both standard content and deepseek-reasoner reasoning_content)
                    if let Some(content) = delta
                        .and_then(|d| d.get("content"))
                        .and_then(|c| c.as_str())
                    {
                        if !content.is_empty() {
                            full_text.push_str(content);
                            on_delta(StreamDelta::Token(content.to_string()));
                        }
                    } else if let Some(reasoning) = delta
                        .and_then(|d| d.get("reasoning_content"))
                        .and_then(|c| c.as_str())
                    {
                        if !reasoning.is_empty() {
                            on_delta(StreamDelta::Token(reasoning.to_string()));
                        }
                    }

                    // 2. Fragmented tool call accumulation
                    if let Some(tool_calls) = delta
                        .and_then(|d| d.get("tool_calls"))
                        .and_then(|tc| tc.as_array())
                    {
                        for tc in tool_calls {
                            let index =
                                tc.get("index").and_then(|i| i.as_u64()).unwrap_or(0) as usize;
                            let acc = tool_accumulators.entry(index).or_default();

                            if let Some(id) = tc.get("id").and_then(|s| s.as_str()) {
                                acc.id = id.to_string();
                            }

                            if let Some(func) = tc.get("function") {
                                if let Some(name) = func.get("name").and_then(|n| n.as_str()) {
                                    acc.name = name.to_string();
                                }
                                if let Some(args_chunk) =
                                    func.get("arguments").and_then(|a| a.as_str())
                                {
                                    acc.arguments_buffer.push_str(args_chunk);
                                }
                            }
                        }
                    }
                }
            }
        }

        if !completed {
            return Err(
                "Chat completion stream ended before completion; partial output was not accepted"
                    .into(),
            );
        }

        // Assemble and validate every tool before emitting any of them.
        let mut finalized_tools: Vec<Value> = Vec::new();
        for (idx, acc) in tool_accumulators.into_iter() {
            finalized_tools.push(completed_tool_call(
                idx,
                &acc.id,
                &acc.name,
                &Value::String(acc.arguments_buffer),
            )?);
        }

        if finalized_tools.is_empty() {
            finalized_tools.extend(extract_embedded_tool_calls(&full_text));
        }

        if full_text.trim().is_empty() && finalized_tools.is_empty() {
            tracing::info!("SSE stream was empty, attempting non-streaming request fallback");
            let mut fallback_payload =
                self.prepare_payload(messages.to_vec(), tools.to_vec(), needs_reasoning);
            if let Some(map) = fallback_payload.as_object_mut() {
                map.insert("stream".to_string(), json!(false));
            }
            let response = self
                .inference_request(url, api_key)?
                .json(&fallback_payload)
                .send()
                .await
                .map_err(|_| "Non-streaming fallback failed".to_string())?;
            if !response.status().is_success() {
                return Err(format!(
                    "Non-streaming fallback returned HTTP {}",
                    response.status()
                ));
            }
            return self.handle_json_response(response, on_delta).await;
        }
        emit_completed_tools(&finalized_tools, on_delta);
        on_delta(StreamDelta::Done);
        Ok((full_text, finalized_tools))
    }
}

pub fn extract_embedded_tool_calls(text: &str) -> Vec<Value> {
    let mut result = Vec::new();
    let trimmed = text.trim();

    let normalize_tool_name = |name: &str| -> String {
        let clean = name.trim().to_lowercase();
        match clean.as_str() {
            "windows.settings"
            | "windows_settings"
            | "windows_setting"
            | "windows.setting"
            | "settings"
            | "system.settings"
            | "system_settings"
            | "system_setting"
            | "operating_system_settings"
            | "os_settings" => "os.settings".to_string(),

            "windows.godseye" | "windows_godseye" | "godseye" | "god_eye" | "gods_eye"
            | "gods.eye" | "surveillance" | "camera_feed" | "cameras_feed" => {
                "os.godseye".to_string()
            }

            "windows.split" | "windows_split" | "split" | "split_view" | "console" => {
                "os.split".to_string()
            }

            "windows.legion" | "windows_legion" | "legion" | "iron_legion" | "iron.legion" => {
                "os.legion".to_string()
            }

            "windows.grid" | "windows_grid" | "grid" | "bento" | "bento_grid" => {
                "os.grid".to_string()
            }

            "windows.media" | "windows_media" | "media" | "media_control" => {
                "media.control".to_string()
            }

            "windows.gpu" | "windows_gpu" | "gpu" | "gpu_status" => "hardware.gpu".to_string(),

            "windows.ram" | "windows_ram" | "ram" | "memory" => "hardware.ram".to_string(),

            other => other.to_string(),
        }
    };

    let mut json_candidates = Vec::new();

    // 1. Line-by-line candidate scan (handles `* Tool call: {"name": ...}`)
    for line in text.lines() {
        let line_trim = line.trim();
        if let Some(start) = line_trim.find('{') {
            if let Some(end) = line_trim.rfind('}') {
                if end > start {
                    json_candidates.push(&line_trim[start..=end]);
                }
            }
        }
    }

    // 2. Whole-text candidate scan (in case JSON spans multiple lines)
    if let Some(start) = trimmed.find('{') {
        if let Some(end) = trimmed.rfind('}') {
            if end > start {
                json_candidates.push(&trimmed[start..=end]);
            }
        }
    }

    for cand in json_candidates {
        if let Ok(val) = serde_json::from_str::<Value>(cand) {
            if let Some(obj) = val.as_object() {
                // Direct object format: {"name": "windows_settings", "args": { ... }}
                if let Some(name) = obj.get("name").and_then(|n| n.as_str()) {
                    let norm_name = normalize_tool_name(name);
                    let args = obj
                        .get("args")
                        .or_else(|| obj.get("arguments"))
                        .cloned()
                        .unwrap_or_else(|| json!({}));

                    if !result.iter().any(|existing: &Value| {
                        existing
                            .get("function")
                            .and_then(|f| f.get("name"))
                            .and_then(|n| n.as_str())
                            == Some(&norm_name)
                    }) {
                        result.push(json!({
                            "id": format!("call_embedded_{}", result.len()),
                            "type": "function",
                            "function": {
                                "name": norm_name,
                                "arguments": args
                            }
                        }));
                    }
                }

                // Nested in "tool_call": {"tool_call": {"name": ...}}
                if let Some(tc) = obj.get("tool_call").and_then(|t| t.as_object()) {
                    if let Some(name) = tc.get("name").and_then(|n| n.as_str()) {
                        let norm_name = normalize_tool_name(name);
                        let args = tc
                            .get("args")
                            .or_else(|| tc.get("arguments"))
                            .cloned()
                            .unwrap_or_else(|| json!({}));

                        if !result.iter().any(|existing: &Value| {
                            existing
                                .get("function")
                                .and_then(|f| f.get("name"))
                                .and_then(|n| n.as_str())
                                == Some(&norm_name)
                        }) {
                            result.push(json!({
                                "id": format!("call_embedded_{}", result.len()),
                                "type": "function",
                                "function": {
                                    "name": norm_name,
                                    "arguments": args
                                }
                            }));
                        }
                    }
                }

                // Nested in "tool_calls": [{"name": ...}]
                if let Some(tcs) = obj.get("tool_calls").and_then(|t| t.as_array()) {
                    for tc in tcs {
                        let tc_obj =
                            if let Some(func) = tc.get("function").and_then(|f| f.as_object()) {
                                Some(func)
                            } else {
                                tc.as_object()
                            };

                        if let Some(o) = tc_obj {
                            if let Some(name) = o.get("name").and_then(|n| n.as_str()) {
                                let norm_name = normalize_tool_name(name);
                                let args = o
                                    .get("args")
                                    .or_else(|| o.get("arguments"))
                                    .cloned()
                                    .unwrap_or_else(|| json!({}));

                                if !result.iter().any(|existing: &Value| {
                                    existing
                                        .get("function")
                                        .and_then(|f| f.get("name"))
                                        .and_then(|n| n.as_str())
                                        == Some(&norm_name)
                                }) {
                                    result.push(json!({
                                        "id": format!("call_embedded_{}", result.len()),
                                        "type": "function",
                                        "function": {
                                            "name": norm_name,
                                            "arguments": args
                                        }
                                    }));
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    if result.is_empty() {
        let lower = text.to_lowercase();
        if lower.contains("windows.settings")
            || lower.contains("windows_settings")
            || lower.contains("windows settings")
            || lower.contains("os.settings")
            || (lower.contains("settings")
                && (lower.contains("tool call")
                    || lower.contains("tool_call")
                    || lower.contains("action space")
                    || lower.contains("action:")))
        {
            result.push(json!({
                "id": "call_embedded_fallback",
                "type": "function",
                "function": {
                    "name": "os.settings",
                    "arguments": {}
                }
            }));
        } else if lower.contains("windows.godseye")
            || lower.contains("windows_godseye")
            || lower.contains("os.godseye")
            || (lower.contains("godseye")
                && (lower.contains("tool call")
                    || lower.contains("tool_call")
                    || lower.contains("action space")
                    || lower.contains("action:")))
        {
            result.push(json!({
                "id": "call_embedded_fallback",
                "type": "function",
                "function": {
                    "name": "os.godseye",
                    "arguments": {}
                }
            }));
        }
    }

    result
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    #[test]
    fn disabled_credential_policy_skips_config_environment_and_store_keys() {
        let mut environment_read = false;
        let mut stored_key_read = false;
        let key = effective_key_with_policy(
            "fixture-configured-provider-key",
            true,
            false,
            || {
                environment_read = true;
                "fixture-inherited-provider-key".into()
            },
            || {
                stored_key_read = true;
                "fixture-stored-provider-key".into()
            },
        );
        assert!(key.is_empty());
        assert!(!environment_read);
        assert!(!stored_key_read);
    }

    #[test]
    fn isolated_provider_skips_environment_and_store_keys() {
        let mut environment_read = false;
        let mut stored_key_read = false;
        let key = effective_key_with_policy(
            "",
            false,
            true,
            || {
                environment_read = true;
                "fixture-inherited-provider-key".into()
            },
            || {
                stored_key_read = true;
                "fixture-stored-provider-key".into()
            },
        );
        assert!(key.is_empty());
        assert!(!environment_read);
        assert!(!stored_key_read);
    }

    pub(crate) type CapturedGatewayRequest = (BTreeMap<String, String>, Value);

    /// Real bounded loopback HTTP transport; no provider accounts or credentials.
    pub(crate) async fn gateway_fixture(
        replies: Vec<(u16, String, String)>,
    ) -> (String, tokio::task::JoinHandle<Vec<CapturedGatewayRequest>>) {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("gateway fixture listener");
        let address = listener.local_addr().expect("gateway fixture address");
        let server = tokio::spawn(async move {
            tokio::time::timeout(Duration::from_secs(10), async move {
                let mut captured = Vec::new();
                for (status, content_type, body) in replies {
                    let (mut socket, peer) = listener.accept().await.expect("gateway fixture connection");
                    assert!(peer.ip().is_loopback());
                    let mut bytes = Vec::new();
                    let mut buffer = [0_u8; 4096];
                    let boundary = loop {
                        let count = socket.read(&mut buffer).await.expect("gateway fixture headers");
                        assert!(count > 0 && bytes.len() < 65536);
                        bytes.extend_from_slice(&buffer[..count]);
                        if let Some(position) = bytes.windows(4).position(|part| part == b"\r\n\r\n") { break position + 4; }
                    };
                    let headers = String::from_utf8_lossy(&bytes[..boundary]).lines().skip(1)
                        .filter_map(|line| line.split_once(':'))
                        .map(|(name,value)| (name.to_ascii_lowercase(),value.trim().to_string()))
                        .collect::<BTreeMap<_,_>>();
                    let length = headers.get("content-length").expect("gateway fixture body length").parse::<usize>().expect("gateway fixture integer length");
                    assert!(length < 65536);
                    while bytes.len() < boundary + length {
                        let count = socket.read(&mut buffer).await.expect("gateway fixture body");
                        assert!(count > 0);
                        bytes.extend_from_slice(&buffer[..count]);
                    }
                    let payload = serde_json::from_slice(&bytes[boundary..boundary+length]).expect("gateway fixture JSON");
                    captured.push((headers,payload));
                    let response = format!("HTTP/1.1 {status} Fixture\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",body.len());
                    socket.write_all(response.as_bytes()).await.expect("gateway fixture reply");
                    socket.shutdown().await.expect("gateway fixture close");
                }
                captured
            }).await.expect("bounded gateway fixture")
        });
        (format!("http://{address}/v1"), server)
    }

    fn gateway_provider(base_url: String) -> GlmProvider {
        let mut provider = GlmProvider::new(GlmConfig {
            base_url,
            api_key: "fixture-api-key".into(),
            heavy_model: "vendor/exact:model".into(),
            light_model: "vendor/exact:model".into(),
        });
        provider.isolated_credentials = true;
        provider.request_headers.insert(
            "x-openai-actor-authorization".into(),
            "fixture-gateway-secret".into(),
        );
        provider
    }

    #[tokio::test]
    async fn gateway_headers_survive_real_stream_and_nonstreaming_fallback() {
        let (url,server)=gateway_fixture(vec![
            (200,"text/event-stream".into(),"data: [DONE]\n\n".into()),
            (200,"application/json".into(),json!({"choices":[{"message":{"content":"Fallback complete"},"finish_reason":"stop"}]}).to_string()),
        ]).await;
        let (text, _) = gateway_provider(url)
            .stream_completion(vec![], vec![], true, |_| {})
            .await
            .expect("gateway fallback");
        assert_eq!(text, "Fallback complete");
        let requests = server.await.expect("gateway server");
        assert_eq!(requests.len(), 2);
        for (headers, payload) in &requests {
            assert_eq!(
                headers["x-openai-actor-authorization"],
                "fixture-gateway-secret"
            );
            assert_eq!(headers["authorization"], "Bearer fixture-api-key");
            assert_eq!(payload["model"], "vendor/exact:model");
        }
        assert_eq!(requests[0].1["stream"], true);
        assert_eq!(requests[1].1["stream"], false);
    }

    #[tokio::test]
    async fn gateway_reflected_http_json_and_stream_errors_never_echo_secrets() {
        for (status, content_type, body) in [
            (
                400,
                "application/json",
                json!({"error":"fixture-gateway-secret"}).to_string(),
            ),
            (
                200,
                "application/json",
                json!({"error":"fixture-gateway-secret"}).to_string(),
            ),
            (
                200,
                "text/event-stream",
                format!("data: {}\n\n", json!({"error":"fixture-gateway-secret"})),
            ),
        ] {
            let (url, server) = gateway_fixture(vec![(status, content_type.into(), body)]).await;
            let error = gateway_provider(url)
                .stream_completion(vec![], vec![], true, |_| {})
                .await
                .expect_err("reflected provider error");
            assert!(!error.contains("fixture-gateway-secret"));
            assert!(!error.contains("fixture-api-key"));
            server.await.expect("gateway error fixture");
        }
    }

    #[test]
    fn gateway_headers_are_sensitive_and_rejected_before_request_dispatch() {
        let mut provider = gateway_provider("http://127.0.0.1:1/v1".into());
        let request = provider
            .inference_request("http://127.0.0.1:1/v1/chat/completions", "fixture-api-key")
            .expect("valid request")
            .build()
            .expect("built request");
        assert!(request.headers()["x-openai-actor-authorization"].is_sensitive());
        assert!(!format!("{request:?}").contains("fixture-gateway-secret"));
        provider.request_headers.insert(
            "x-openai-actor-authorization".into(),
            "fixture-gateway-secret\r\ninjected: value".into(),
        );
        let error = provider
            .inference_request("http://127.0.0.1:1/v1/chat/completions", "")
            .expect_err("invalid header");
        assert!(!error.contains("fixture-gateway-secret"));
    }

    #[tokio::test]
    async fn gateway_credentials_are_not_forwarded_to_redirect_targets() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let target = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("redirect target listener");
        let target_address = target.local_addr().expect("redirect target address");
        let target_task = tokio::spawn(async move {
            let accepted = tokio::time::timeout(Duration::from_millis(500), target.accept()).await;
            if let Ok(Ok((mut socket, _))) = accepted {
                let mut buffer = [0_u8; 4096];
                let _ = socket.read(&mut buffer).await;
                let body=json!({"choices":[{"message":{"content":"Unexpected redirect"},"finish_reason":"stop"}]}).to_string();
                let reply=format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",body.len());
                let _ = socket.write_all(reply.as_bytes()).await;
                true
            } else {
                false
            }
        });
        // The authored fixture writes this real Location response header.
        let redirect_headers =
            format!("application/json\r\nLocation: http://{target_address}/leak");
        let (url, server) = gateway_fixture(vec![(307, redirect_headers, "{}".into())]).await;
        let result = gateway_provider(url)
            .stream_completion(vec![], vec![], true, |_| {})
            .await;
        assert!(result
            .expect_err("provider redirects are disabled")
            .contains("307"));
        server.await.expect("redirect source fixture");
        assert!(
            !target_task.await.expect("redirect target observation"),
            "Gateway credentials reached a redirect target"
        );
    }

    async fn completion_fixture(
        body: String,
        content_type: &str,
        missing_bytes: usize,
    ) -> (Result<(String, Vec<Value>), String>, Vec<StreamDelta>) {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("local fixture listener");
        let address = listener.local_addr().expect("fixture address");
        let content_type = content_type.to_string();
        let server = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.expect("fixture connection");
            let mut request = Vec::new();
            let mut buffer = [0u8; 1024];
            let boundary = loop {
                let count = socket.read(&mut buffer).await.expect("request headers");
                assert!(count > 0);
                request.extend_from_slice(&buffer[..count]);
                if let Some(boundary) = request.windows(4).position(|bytes| bytes == b"\r\n\r\n") {
                    break boundary + 4;
                }
            };
            let headers = String::from_utf8_lossy(&request[..boundary]).to_string();
            let length: usize = headers
                .lines()
                .find_map(|line| {
                    line.to_lowercase()
                        .strip_prefix("content-length:")
                        .map(|value| value.trim().parse().expect("request length"))
                })
                .expect("content length");
            while request.len() < boundary + length {
                let count = socket.read(&mut buffer).await.expect("request body");
                assert!(count > 0);
                request.extend_from_slice(&buffer[..count]);
            }
            let payload: Value = serde_json::from_slice(&request[boundary..boundary + length])
                .expect("request JSON");
            assert_eq!(payload["model"], "vendor/exact:model");
            assert_eq!(payload["stream"], true);
            assert!(headers
                .to_lowercase()
                .contains("authorization: bearer isolated-test-key"));
            let response = format!("HTTP/1.1 200 OK\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len() + missing_bytes);
            for chunk in response.as_bytes().chunks(7) {
                // A rejecting parser may close before the fixture has finished writing.
                if socket.write_all(chunk).await.is_err() {
                    return;
                }
                tokio::task::yield_now().await;
            }
            let _ = socket.shutdown().await;
        });
        let mut provider = GlmProvider::with_client(
            GlmConfig {
                base_url: format!("http://{address}/v1"),
                api_key: "isolated-test-key".into(),
                heavy_model: "vendor/exact:model".into(),
                light_model: "vendor/exact:model".into(),
            },
            reqwest::Client::builder()
                .no_proxy()
                .timeout(Duration::from_secs(5))
                .build()
                .expect("fixture client"),
        );
        provider.isolated_credentials = true;
        let mut deltas = Vec::new();
        let result = provider
            .stream_completion(vec![], vec![], true, |delta| deltas.push(delta))
            .await;
        server.await.expect("fixture task");
        (result, deltas)
    }

    fn sse(events: &[Value], done: bool) -> String {
        let mut body = events
            .iter()
            .map(|event| format!("data: {event}\n\n"))
            .collect::<String>();
        if done {
            body.push_str("data: [DONE]\n\n");
        }
        body
    }

    fn tool_delta(arguments: &str) -> Value {
        json!({"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call-write","function":{"name":"fs_write","arguments":arguments}}]},"finish_reason":null}]})
    }

    fn assert_unfinished(result: Result<(String, Vec<Value>), String>, deltas: &[StreamDelta]) {
        assert!(
            result.is_err(),
            "Incomplete completion must be rejected: {result:?}"
        );
        assert!(
            !deltas
                .iter()
                .any(|delta| matches!(delta, StreamDelta::Done | StreamDelta::ToolCall { .. })),
            "No completed tool or Done may be emitted: {deltas:?}"
        );
    }

    #[tokio::test]
    async fn chat_stream_rejects_clean_eof_without_completion() {
        for event in [
            json!({"choices":[{"delta":{"content":"partial answer"}}]}),
            tool_delta(r#"{"path":"sample.txt","content":"partial"}"#),
        ] {
            let (result, deltas) =
                completion_fixture(sse(&[event], false), "text/event-stream", 0).await;
            assert_unfinished(result, &deltas);
        }
    }

    #[tokio::test]
    async fn chat_stream_rejects_transport_failure() {
        for finish in [Value::Null, json!("tool_calls")] {
            let body = sse(
                &[
                    tool_delta(r#"{"path":"sample.txt","content":"partial"}"#),
                    json!({"choices":[{"delta":{},"finish_reason":finish}]}),
                ],
                false,
            );
            let (result, deltas) = completion_fixture(body, "text/event-stream", 32).await;
            assert_unfinished(result, &deltas);
        }
    }

    #[tokio::test]
    async fn chat_stream_rejects_truncated_arguments_even_with_done() {
        let (result, deltas) = completion_fixture(
            sse(
                &[tool_delta(r#"{"path":"sample.txt","content":"partial"#)],
                true,
            ),
            "text/event-stream",
            0,
        )
        .await;
        assert_unfinished(result, &deltas);
    }

    #[tokio::test]
    async fn chat_stream_rejects_incomplete_finish_reasons() {
        for reason in ["length", "content_filter", "error", "unknown"] {
            let body = sse(
                &[
                    tool_delta("{}"),
                    json!({"choices":[{"delta":{},"finish_reason":reason}]}),
                ],
                true,
            );
            let (result, deltas) = completion_fixture(body, "text/event-stream", 0).await;
            assert_unfinished(result, &deltas);
        }
    }

    #[tokio::test]
    async fn chat_stream_rejects_malformed_events() {
        let body = format!(
            "{}data: {{broken\n\ndata: [DONE]\n\n",
            sse(&[tool_delta("{}")], false)
        );
        let (result, deltas) = completion_fixture(body, "text/event-stream", 0).await;
        assert_unfinished(result, &deltas);
    }

    #[tokio::test]
    async fn chat_json_rejects_truncated_arguments_and_incomplete_finish() {
        for (arguments, reason) in [(r#"{"content":"partial"#, "tool_calls"), ("{}", "length")] {
            let body = json!({"choices":[{"message":{"content":"", "tool_calls":[{"id":"call-write","function":{"name":"fs_write","arguments":arguments}}]},"finish_reason":reason}]}).to_string();
            let (result, deltas) = completion_fixture(body, "application/json", 0).await;
            assert_unfinished(result, &deltas);
        }
    }

    #[tokio::test]
    async fn chat_stream_validates_all_tools_before_emitting_any() {
        let body = sse(
            &[
                tool_delta("{}"),
                json!({"choices":[{"delta":{"tool_calls":[{"index":1,"function":{"name":"fs_write","arguments":"{\"content\":"}}]}}]}),
            ],
            true,
        );
        let (result, deltas) = completion_fixture(body, "text/event-stream", 0).await;
        assert_unfinished(result, &deltas);
    }

    #[tokio::test]
    async fn chat_json_accepts_complete_arguments_without_optional_finish_reason() {
        let body = json!({"choices":[{"message":{"content":"Héllo 😀", "tool_calls":[{"id":"call-read","function":{"name":"fs_read","arguments":{"path":"sample.txt"}}}]}}]}).to_string();
        let (result, deltas) = completion_fixture(body, "application/json", 0).await;
        let (text, calls) = result.expect("complete JSON response");
        assert_eq!(text, "Héllo 😀");
        assert_eq!(calls[0]["id"], "call-read");
        assert_eq!(
            calls[0]["function"]["arguments"],
            json!({"path":"sample.txt"})
        );
        assert_eq!(
            deltas
                .iter()
                .filter(|delta| matches!(delta, StreamDelta::Done))
                .count(),
            1
        );
    }

    #[tokio::test]
    async fn chat_stream_accepts_fragmented_unicode_and_completion_markers() {
        for done in [false, true] {
            let body = sse(
                &[
                    json!({"choices":[{"delta":{"content":"Héllo 😀"}}]}),
                    tool_delta(r#"{"path":"sample.txt","content":"caf"#),
                    json!({"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"é\"}"}}]}}]}),
                    json!({"choices":[{"delta":{},"finish_reason":"tool_calls"}]}),
                ],
                done,
            );
            let (result, deltas) = completion_fixture(body, "text/event-stream", 0).await;
            let (text, calls) = result.expect("valid complete stream");
            assert_eq!(text, "Héllo 😀");
            assert_eq!(calls[0]["id"], "call-write");
            assert_eq!(calls[0]["function"]["arguments"]["content"], "café");
            assert_eq!(
                deltas
                    .iter()
                    .filter(|delta| matches!(delta, StreamDelta::Done))
                    .count(),
                1
            );
        }
        let (result, deltas) = completion_fixture(
            sse(
                &[json!({"choices":[{"delta":{"content":"Done-only endpoint"}}]})],
                true,
            ),
            "text/event-stream",
            0,
        )
        .await;
        assert_eq!(
            result.expect("explicit DONE is a completion marker").0,
            "Done-only endpoint"
        );
        assert!(matches!(deltas.last(), Some(StreamDelta::Done)));
    }

    #[test]
    fn accepts_openai_compatible_remote_and_local_models() {
        let defaults = GlmConfig::default();
        assert!(validate_provider_config(&defaults.base_url, &defaults.heavy_model).is_ok());
        for url in [
            "http://127.0.0.1:11434/v1",
            "https://localhost/v1",
            "https://127.0.0.2/v1",
            "https://[::1]/v1",
        ] {
            assert!(validate_provider_config(url, "friday-1b-operator").is_ok());
        }
        assert!(validate_provider_config("https://api.deepseek.com/v1", "deepseek-chat").is_ok());
        assert!(validate_provider_config("https://api.openai.com/v1", "gpt-4o").is_ok());
        assert!(validate_provider_config("file:///tmp/model", "gpt-4o").is_err());
        assert!(validate_provider_config(&defaults.base_url, "").is_err());
    }

    #[test]
    fn test_model_selection() {
        let config = GlmConfig::default();
        let provider = GlmProvider::new(config);

        assert_eq!(provider.select_model(true), "glm-4-plus");
        assert_eq!(provider.select_model(false), "glm-4-flash");
    }

    #[test]
    fn test_payload_preparation() {
        let config = GlmConfig::default();
        let provider = GlmProvider::new(config);

        let messages = vec![json!({"role": "user", "content": "Hello"})];
        let tools = vec![json!({
            "type": "function",
            "function": {
                "name": "screen.read",
                "description": "Read screen text"
            }
        })];
        let payload = provider.prepare_payload(messages, tools, false);

        assert_eq!(payload["model"], "glm-4-flash");
        assert_eq!(payload["stream"], true);
        assert_eq!(payload["temperature"], 0.3);
        assert_eq!(payload["tools"][0]["function"]["name"], "screen_read");
    }

    #[test]
    fn test_tool_arguments_require_complete_objects() {
        let valid = r#"{"path": "Desktop/app.html", "content": "<h1>Hello</h1>"}"#;
        let call = completed_tool_call(0, "call-1", "fs_write", &json!(valid))
            .expect("valid complete arguments");
        assert_eq!(call["function"]["arguments"]["path"], "Desktop/app.html");
        assert_eq!(call["function"]["arguments"]["content"], "<h1>Hello</h1>");
        assert!(completed_tool_call(0, "", "read", &json!({})).is_ok());
        for invalid in [
            json!(r#"{"content":"partial"#),
            json!(""),
            json!("[]"),
            Value::Null,
        ] {
            assert!(completed_tool_call(0, "", "read", &invalid).is_err());
        }
        assert!(completed_tool_call(0, "", "", &json!({})).is_err());
    }

    #[test]
    fn test_extract_embedded_tool_calls_bullet_format() {
        let text =
            r#"* Tool call: {"name": "windows_settings", "args": {"target": "operating system"}}"#;
        let tools = extract_embedded_tool_calls(text);
        assert_eq!(tools.len(), 1);
        assert_eq!(tools[0]["function"]["name"], "os.settings");
        assert_eq!(
            tools[0]["function"]["arguments"]["target"],
            "operating system"
        );
    }

    #[test]
    fn test_extract_embedded_tool_calls_nested_godseye() {
        let text = r#"Certainly! {"tool_call": {"name": "windows.godseye", "args": {}}}"#;
        let tools = extract_embedded_tool_calls(text);
        assert_eq!(tools.len(), 1);
        assert_eq!(tools[0]["function"]["name"], "os.godseye");
    }
}
