use super::*;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

fn config() -> Config {
    Config {
        id: "test-mcp".into(),
        name: "Test server".into(),
        transport: "http".into(),
        url: "http://127.0.0.1:9999/mcp".into(),
        program: String::new(),
        args: vec![],
        source: String::new(),
        version: String::new(),
    }
}

#[test]
fn mcp_validation_and_persistence() {
    let mut c = config();
    assert!(validate(&c).is_ok());
    for url in [
        "http://example.com/mcp",
        "https://user:secret@example.com/mcp",
        "https://example.com?key=secret",
        "file:///tmp/server",
    ] {
        c.url = url.into();
        assert!(validate(&c).is_err());
    }
    c = config();
    c.transport = "stdio".into();
    c.program = "npx.cmd".into();
    assert!(validate(&c).is_err());
    c.program = "node.exe".into();
    assert!(validate(&c).is_ok());
    assert!(safe_schema(&json!({"$ref":"https://example.com/schema"}), 0).is_err());
    assert!(safe_schema(&json!({"$ref":"#/$defs/x"}), 0).is_ok());
    let db = Database::open_in_memory().unwrap();
    let saved = Saved {
        revision: 3,
        servers: vec![Stored {
            config: c,
            credential: Some("opaque-reference".into()),
        }],
    };
    db.save_setting(KEY, &serde_json::to_string(&saved).unwrap())
        .unwrap();
    let output = commands::snapshot(load(&db).unwrap()).unwrap();
    assert_eq!(output["revision"], 3);
    assert_eq!(output["servers"][0]["status"]["state"], "disconnected");
    assert!(!output.to_string().contains("opaque-reference"));
}

#[tokio::test]
async fn mcp_http_handshake_discovery_call_and_stale_session() {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let server = tokio::spawn(async move {
        loop {
            let (mut socket, _) = listener.accept().await.unwrap();
            tokio::spawn(async move {
                let mut bytes = vec![];
                let (header_end, length) = loop {
                    let mut chunk = [0; 4096];
                    let n = socket.read(&mut chunk).await.unwrap();
                    if n == 0 {
                        return;
                    }
                    bytes.extend_from_slice(&chunk[..n]);
                    if let Some(index) = bytes.windows(4).position(|w| w == b"\r\n\r\n") {
                        let headers = String::from_utf8_lossy(&bytes[..index]);
                        let length: usize = headers
                            .lines()
                            .find_map(|line| {
                                line.to_ascii_lowercase()
                                    .strip_prefix("content-length:")
                                    .map(|s| s.trim().parse().unwrap())
                            })
                            .unwrap_or(0);
                        break (index + 4, length);
                    }
                };
                while bytes.len() < header_end + length {
                    let mut chunk = [0; 4096];
                    let n = socket.read(&mut chunk).await.unwrap();
                    if n == 0 {
                        return;
                    }
                    bytes.extend_from_slice(&chunk[..n]);
                }
                let input: Value = serde_json::from_slice(&bytes[header_end..header_end + length])
                    .unwrap_or(Value::Null);
                let result = match input["method"].as_str() {
                    Some("initialize") => {
                        json!({"protocolVersion":"2025-03-26","capabilities":{"tools":{}},"serverInfo":{"name":"isolated-fixture","version":"1"}})
                    }
                    Some("tools/list") => {
                        json!({"tools":[{"name":"echo","description":"Test echo","inputSchema":{"type":"object","properties":{"text":{"type":"string"}},"required":["text"],"additionalProperties":false}}]})
                    }
                    Some("tools/call") => {
                        json!({"content":[{"type":"text","text":input["params"]["arguments"]["text"]}],"isError":input["params"]["arguments"]["text"] == "error"})
                    }
                    _ => Value::Null,
                };
                let response = if input.get("id").is_some() {
                    let body =
                        json!({"jsonrpc":"2.0","id":input["id"],"result":result}).to_string();
                    format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",body.len())
                } else {
                    "HTTP/1.1 202 Accepted\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".into()
                };
                let _ = socket.write_all(response.as_bytes()).await;
            });
        }
    });
    let mut c = config();
    c.id = "http-fixture".into();
    c.url = format!("http://{address}/mcp");
    let (sender, receiver) = mpsc::channel(8);
    let (start, ready) = oneshot::channel::<()>();
    let worker = tokio::spawn(async move {
        ready.await.unwrap();
        run(c, Secrets::default(), "fixture-session".into(), receiver).await
    });
    live().lock().unwrap().insert(
        "http-fixture".into(),
        Live {
            status: Status {
                state: "connecting".into(),
                session_id: Some("fixture-session".into()),
                ..Status::default()
            },
            sender,
            abort: worker.abort_handle(),
        },
    );
    start.send(()).unwrap();
    tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            if live().lock().unwrap()["http-fixture"].status.state == "connected" {
                break;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap();
    assert!(
        call("http-fixture", "stale", "echo", json!({"text":"hello"}))
            .await
            .is_err()
    );
    assert!(call(
        "http-fixture",
        "fixture-session",
        "echo",
        json!({"bad":true})
    )
    .await
    .is_err());
    let output = call(
        "http-fixture",
        "fixture-session",
        "echo",
        json!({"text":"hello"}),
    )
    .await
    .unwrap();
    assert_eq!(output["content"][0]["text"], "hello");
    assert!(call("http-fixture", "fixture-session", "echo", json!({"text":"error"})).await.unwrap_err().contains("reported an error"));
    mcp_disconnect("http-fixture".into()).unwrap();
    assert!(call(
        "http-fixture",
        "fixture-session",
        "echo",
        json!({"text":"hello"})
    )
    .await
    .is_err());
    server.abort();
}

#[tokio::test]
async fn mcp_unowned_call_is_rejected() {
    let registry = crate::tools::ToolRegistry::new();
    let result = registry
        .invoke(
            "mcp.call",
            json!({"serverId":"x","sessionId":"x","tool":"x","arguments":{}}),
        )
        .await;
    assert!(result.unwrap_err().contains("owned, reviewed run"));
}

#[tokio::test]
async fn mcp_stdio_fragmented_frames_and_cancelled_call() {
    let mut c = config();
    c.id = "stdio-fixture".into();
    c.transport = "stdio".into();
    c.program = "node.exe".into();
    c.args = vec![std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../tests/fixtures/mcp-stdio-server.cjs")
        .to_string_lossy()
        .into_owned()];
    let secrets = Secrets {
        bearer: None,
        env: BTreeMap::from([("FRIDAY_MCP_TEST_VALUE".into(), "fixture".into())]),
    };
    let (sender, receiver) = mpsc::channel(8);
    let (start, ready) = oneshot::channel::<()>();
    let worker = tokio::spawn(async move {
        ready.await.unwrap();
        run(c, secrets, "stdio-session".into(), receiver).await
    });
    live().lock().unwrap().insert(
        "stdio-fixture".into(),
        Live {
            status: Status {
                state: "connecting".into(),
                session_id: Some("stdio-session".into()),
                ..Status::default()
            },
            sender: sender.clone(),
            abort: worker.abort_handle(),
        },
    );
    start.send(()).unwrap();
    tokio::time::timeout(Duration::from_secs(10), async {
        loop {
            if live().lock().unwrap()["stdio-fixture"].status.state == "connected" {
                break;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap();
    let output = call(
        "stdio-fixture",
        "stdio-session",
        "echo",
        json!({"text":"hello"}),
    )
    .await
    .unwrap();
    assert_eq!(output["content"][0]["text"], "hello:fixture");
    let (reply, receiver) = oneshot::channel();
    sender
        .send(Job {
            name: "hang".into(),
            args: json!({}),
            reply,
        })
        .await
        .unwrap();
    tokio::time::sleep(Duration::from_millis(100)).await;
    drop(receiver);
    let result = tokio::time::timeout(Duration::from_secs(2), worker)
        .await
        .unwrap()
        .unwrap();
    assert!(result.unwrap_err().contains("cancelled"));
    mcp_disconnect("stdio-fixture".into()).unwrap();
}
