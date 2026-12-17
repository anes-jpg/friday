use serde_json::{json, Value};
use std::process::Stdio;
use tokio::io::{AsyncBufRead, AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdout, Command};
use tracing::info;

pub struct AgentMcpClient {
    child: Child,
    output: BufReader<ChildStdout>,
    response: ResponseState,
}

#[derive(Default)]
struct ResponseState {
    pending: Option<String>,
    partial: Vec<u8>,
}

impl ResponseState {
    fn require_idle(&self) -> Result<(), String> {
        if self.pending.is_some() {
            Err("The Python MCP transport is quarantined while its previous outcome is unresolved; do not replay or send another call".into())
        } else {
            Ok(())
        }
    }

    fn begin(&mut self, id: &str) -> Result<(), String> {
        self.require_idle()?;
        self.pending = Some(id.into());
        Ok(())
    }

    async fn receive(&mut self, reader: &mut (impl AsyncBufRead + Unpin)) -> Result<Value, String> {
        let expected = self
            .pending
            .as_deref()
            .ok_or("The Python MCP response has no owning request")?;
        let response = exact_response(reader, &mut self.partial, expected).await?;
        // Only a valid, exactly correlated terminal response releases the
        // quarantine. Partial I/O, EOF, malformed JSON and timeout retain it.
        self.pending = None;
        Ok(response)
    }
}

async fn exact_response(
    reader: &mut (impl AsyncBufRead + Unpin),
    partial: &mut Vec<u8>,
    expected: &str,
) -> Result<Value, String> {
    const MAX_RESPONSE_BYTES: usize = 2_000_000;
    loop {
        let bytes = reader.fill_buf().await.map_err(|error| error.to_string())?;
        if bytes.is_empty() {
            return Err(
                "Python MCP transport closed before the exact response; its outcome is unresolved"
                    .into(),
            );
        }
        let newline = bytes.iter().position(|byte| *byte == b'\n');
        let count = newline.map_or(bytes.len(), |position| position + 1);
        if partial.len().saturating_add(count) > MAX_RESPONSE_BYTES {
            return Err("Python MCP response exceeds 2 MB; its outcome is unresolved".into());
        }
        partial.extend_from_slice(&bytes[..count]);
        reader.consume(count);
        if newline.is_none() {
            continue;
        }
        let line = std::mem::take(partial);
        let response: Value = serde_json::from_slice(&line)
            .map_err(|_| "Python MCP response is malformed; its outcome is unresolved")?;
        if response["jsonrpc"].as_str() != Some("2.0") {
            return Err(
                "Python MCP returned an invalid protocol response; its outcome is unresolved"
                    .into(),
            );
        }
        if response["id"].as_str() != Some(expected) {
            // Notifications and late/foreign responses cannot settle this
            // request. Persistent buffering preserves the following frame.
            continue;
        }
        if response.get("result").is_some() == response.get("error").is_some() {
            return Err("Python MCP returned no unique terminal result for the exact request; its outcome is unresolved".into());
        }
        return Ok(response);
    }
}

fn preserve_error_flag(response: &Value, mut result: Value) -> Value {
    if response["result"]["isError"].as_bool() == Some(true) {
        if let Value::Object(fields) = &mut result {
            fields.insert("isError".into(), Value::Bool(true));
        } else {
            return json!({"result":result,"isError":true});
        }
    }
    result
}

impl AgentMcpClient {
    pub async fn spawn() -> Result<Self, String> {
        let mut candidates = vec![
            "core/main.py".to_string(),
            "../core/main.py".to_string(),
            "../../core/main.py".to_string(),
        ];

        if let Ok(exe) = std::env::current_exe() {
            if let Some(parent) = exe.parent() {
                candidates.push(
                    parent
                        .join("core")
                        .join("main.py")
                        .to_string_lossy()
                        .to_string(),
                );
                candidates.push(
                    parent
                        .join("../core")
                        .join("main.py")
                        .to_string_lossy()
                        .to_string(),
                );
            }
        }

        if let Ok(userprofile) = std::env::var("USERPROFILE") {
            candidates.push(format!("{}\\Desktop\\friday\\core\\main.py", userprofile));
        }

        if let Ok(localappdata) = std::env::var("LOCALAPPDATA") {
            candidates.push(format!("{}\\friday\\core\\main.py", localappdata));
            candidates.push(format!("{}\\Programs\\friday\\core\\main.py", localappdata));
        }

        let script_path = candidates
            .into_iter()
            .find(|p| std::path::Path::new(p).exists())
            .unwrap_or_else(|| "core/main.py".to_string());

        let mut client = Self::spawn_process(&script_path).await?;
        client.perform_handshake().await?;
        Ok(client)
    }

    async fn spawn_process(script_path: &str) -> Result<Self, String> {
        let mut cmd = Command::new("py");
        cmd.arg("-3")
            .arg(script_path)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        cmd.kill_on_drop(true);

        #[cfg(target_os = "windows")]
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("Failed to spawn Python MCP server ({}): {}", script_path, e))?;

        info!("Spawned Python LangGraph MCP Server at {}.", script_path);

        let output = BufReader::new(child.stdout.take().ok_or("No Python MCP stdout handle")?);
        Ok(Self {
            child,
            output,
            response: ResponseState::default(),
        })
    }

    /// Performs the mandatory Model Context Protocol (2024-11-05) initialization handshake
    async fn perform_handshake(&mut self) -> Result<(), String> {
        let stdin = self.child.stdin.as_mut().ok_or("No stdin handle")?;
        self.response.begin("init_1")?;
        let init_req = json!({
            "jsonrpc": "2.0",
            "id": "init_1",
            "method": "initialize",
            "params": {
                "protocolVersion": "2024-11-05",
                "capabilities": {},
                "clientInfo": {
                    "name": "friday-client",
                    "version": "1.0.0"
                }
            }
        });

        let init_str = init_req.to_string() + "\n";
        stdin
            .write_all(init_str.as_bytes())
            .await
            .map_err(|e| format!("Handshake write failed: {}", e))?;
        stdin
            .flush()
            .await
            .map_err(|e| format!("Handshake flush failed: {}", e))?;

        let response = self.response.receive(&mut self.output).await?;
        if let Some(error) = response.get("error") {
            return Err(format!("Python MCP handshake was refused: {error}"));
        }

        let notif = json!({
            "jsonrpc": "2.0",
            "method": "notifications/initialized"
        });
        let notif_str = notif.to_string() + "\n";
        let stdin = self.child.stdin.as_mut().ok_or("No stdin handle")?;
        stdin
            .write_all(notif_str.as_bytes())
            .await
            .map_err(|e| format!("Notification write failed: {}", e))?;
        stdin
            .flush()
            .await
            .map_err(|e| format!("Notification flush failed: {}", e))?;

        info!("Successfully completed MCP handshake with Python core.");
        Ok(())
    }

    /// Keep native Harness responses alive until their exact outcome arrives.
    /// A non-Harness timeout quarantines this transport rather than replaying.
    pub async fn call_tool(&mut self, name: &str, arguments: Value) -> Result<Value, String> {
        self.response.require_idle()?;
        let work = match crate::agent::runs::current() {
            Some(context) => crate::dsh_host_actions::foreground::invocation_admission(&context)?,
            None => None,
        };
        if let Some(work) = work {
            // ToolRegistry retains this actual future and the client lock even
            // after AgentCore drops its waiter. Do not impose a response timer
            // that discards an in-flight remote action.
            let result = self.call_tool_internal(name, arguments).await;
            if self.response.pending.is_none() {
                work.finish()?;
            } else {
                work.mark_unconfirmed(result.as_ref().err().cloned().unwrap_or_else(|| {
                    "Python MCP call returned without an exact terminal response".into()
                }));
            }
            return result;
        }
        tokio::time::timeout(
            std::time::Duration::from_secs(30),
            self.call_tool_internal(name, arguments),
        )
        .await
        .map_err(|_| "MCP tool timed out; reconcile its outcome before retrying".to_string())?
    }

    async fn call_tool_internal(&mut self, name: &str, arguments: Value) -> Result<Value, String> {
        let stdin = self.child.stdin.as_mut().ok_or("No stdin handle")?;
        let request_id = uuid::Uuid::now_v7().to_string();
        self.response.begin(&request_id)?;

        let req = json!({
            "jsonrpc": "2.0",
            "id": request_id,
            "method": "tools/call",
            "params": {
                "name": name,
                "arguments": arguments
            }
        });

        let req_str = req.to_string() + "\n";
        stdin
            .write_all(req_str.as_bytes())
            .await
            .map_err(|e| e.to_string())?;
        stdin.flush().await.map_err(|e| e.to_string())?;

        let resp = self.response.receive(&mut self.output).await?;

        if let Some(err) = resp.get("error") {
            return Err(format!("MCP Error: {}", err));
        }

        if let Some(content_arr) = resp
            .get("result")
            .and_then(|r| r.get("content"))
            .and_then(|c| c.as_array())
        {
            if let Some(first) = content_arr.first() {
                if let Some(text) = first.get("text").and_then(|t| t.as_str()) {
                    if let Ok(parsed) = serde_json::from_str::<Value>(text) {
                        return Ok(preserve_error_flag(&resp, parsed));
                    }
                    return Ok(preserve_error_flag(&resp, json!({ "result": text })));
                }
            }
        }

        Ok(resp.get("result").cloned().unwrap_or(json!({})))
    }

    pub async fn process_utterance(&mut self, text: &str) -> Result<String, String> {
        let res = self
            .call_tool("process_utterance", json!({ "text": text }))
            .await?;
        if let Some(s) = res.get("say").and_then(|s| s.as_str()) {
            return Ok(s.to_string());
        }
        if let Some(r) = res.get("result").and_then(|r| r.as_str()) {
            return Ok(r.to_string());
        }
        Ok(res.to_string())
    }

    pub async fn synthesize_tts(&mut self, text: &str) -> Result<String, String> {
        let res = self
            .call_tool("synthesize_tts", json!({ "text": text }))
            .await?;
        if let Some(p) = res.get("result").and_then(|r| r.as_str()) {
            return Ok(p.to_string());
        }
        if let Some(s) = res.as_str() {
            return Ok(s.to_string());
        }
        Ok(String::new())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[tokio::test]
    async fn exact_response_skips_foreign_ids_and_preserves_buffered_next_call() {
        let (mut writer, stream) = tokio::io::duplex(4096);
        writer
            .write_all(
                concat!(
                    "{\"jsonrpc\":\"2.0\",\"method\":\"notifications/progress\"}\n",
                    "{\"jsonrpc\":\"2.0\",\"id\":\"foreign\",\"result\":{\"value\":\"wrong\"}}\n",
                    "{\"jsonrpc\":\"2.0\",\"id\":\"first\",\"result\":{\"value\":1}}\n",
                    "{\"jsonrpc\":\"2.0\",\"id\":\"second\",\"result\":{\"value\":2}}\n"
                )
                .as_bytes(),
            )
            .await
            .unwrap();
        let mut reader = BufReader::new(stream);
        let mut response = ResponseState::default();
        response.begin("first").unwrap();
        let first = response.receive(&mut reader).await.unwrap();
        assert_eq!(first["id"], "first");
        assert_eq!(first["result"]["value"], 1);
        response.require_idle().unwrap();
        response.begin("second").unwrap();
        let second = response.receive(&mut reader).await.unwrap();
        assert_eq!(second["id"], "second");
        assert_eq!(second["result"]["value"], 2);
        response.require_idle().unwrap();
    }

    #[tokio::test]
    async fn timed_out_partial_response_is_quarantined_until_exact_outcome_resolves() {
        let (mut writer, stream) = tokio::io::duplex(4096);
        let prefix = b"{\"jsonrpc\":\"2.0\",\"id\":\"exact\",\"result\":";
        writer.write_all(prefix).await.unwrap();
        let mut reader = BufReader::new(stream);
        let mut response = ResponseState::default();
        response.begin("exact").unwrap();
        assert!(
            tokio::time::timeout(Duration::from_millis(1), response.receive(&mut reader))
                .await
                .is_err()
        );
        assert_eq!(response.partial.as_slice(), prefix);
        assert_eq!(response.pending.as_deref(), Some("exact"));
        assert!(response.require_idle().unwrap_err().contains("quarantined"));
        assert!(response.begin("replay").is_err());
        assert_eq!(response.pending.as_deref(), Some("exact"));
        writer.write_all(b"{\"value\":7}}\n").await.unwrap();
        assert_eq!(
            response.receive(&mut reader).await.unwrap()["result"]["value"],
            7
        );
        response.require_idle().unwrap();
    }

    #[tokio::test]
    async fn malformed_and_closed_transport_cannot_clear_pending_outcome() {
        for frame in [b"not-json\n".as_slice(), b"".as_slice()] {
            let (mut writer, stream) = tokio::io::duplex(4096);
            writer.write_all(frame).await.unwrap();
            drop(writer);
            let mut reader = BufReader::new(stream);
            let mut response = ResponseState::default();
            response.begin("exact").unwrap();
            assert!(response.receive(&mut reader).await.is_err());
            assert_eq!(response.pending.as_deref(), Some("exact"));
            assert!(response.require_idle().is_err());
        }
    }

    #[tokio::test]
    async fn exact_server_error_is_terminal_but_different_error_id_is_not() {
        let (mut writer, stream) = tokio::io::duplex(4096);
        writer
            .write_all(
                concat!(
                    "{\"jsonrpc\":\"2.0\",\"id\":\"foreign\",\"error\":{\"code\":-32603}}\n",
                    "{\"jsonrpc\":\"2.0\",\"id\":\"exact\",\"error\":{\"code\":-32602}}\n"
                )
                .as_bytes(),
            )
            .await
            .unwrap();
        let mut reader = BufReader::new(stream);
        let mut response = ResponseState::default();
        response.begin("exact").unwrap();
        assert_eq!(
            response.receive(&mut reader).await.unwrap()["error"]["code"],
            -32602
        );
        response.require_idle().unwrap();
    }

    #[test]
    fn decoded_tool_content_keeps_explicit_server_error_flag() {
        let response = json!({"result":{"isError":true}});
        assert_eq!(
            preserve_error_flag(&response, json!({"status":"error"}))["isError"],
            true
        );
        assert_eq!(
            preserve_error_flag(&response, json!("failed"))["isError"],
            true
        );
        assert_eq!(
            preserve_error_flag(&json!({"result":{}}), json!({"value":1})),
            json!({"value":1})
        );
    }
}
