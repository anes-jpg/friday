use super::{runs::RequestContext, AgentCore};
use crate::memory::db::Database;
use crate::providers::{glm::GlmConfig, models::ModelStatus};
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

fn call(id: &str, name: &str, args: Value) -> Value {
    json!({"content":null,"tool_calls":[{"id":id,"type":"function","function":{"name":name,"arguments":args.to_string()}}]})
}

async fn fixture(responses: Vec<Value>) -> (AgentCore, tokio::task::JoinHandle<Vec<Value>>) {
    fixture_with_pause(responses, None).await
}

async fn fixture_with_pause(
    responses: Vec<Value>,
    pause_second: Option<Arc<tokio::sync::Notify>>,
) -> (AgentCore, tokio::task::JoinHandle<Vec<Value>>) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let endpoint = format!("http://{}/v1", listener.local_addr().unwrap());
    let server = tokio::spawn(async move {
        let mut requests = Vec::new();
        for message in responses {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut bytes = Vec::new();
            let mut buffer = [0; 4096];
            let boundary = loop {
                let count = socket.read(&mut buffer).await.unwrap();
                assert!(count > 0);
                bytes.extend_from_slice(&buffer[..count]);
                if let Some(index) = bytes.windows(4).position(|p| p == b"\r\n\r\n") {
                    break index + 4;
                }
            };
            let headers = String::from_utf8_lossy(&bytes[..boundary]);
            let size = headers
                .lines()
                .find_map(|line| {
                    line.to_ascii_lowercase()
                        .strip_prefix("content-length:")
                        .map(|v| v.trim().parse::<usize>().unwrap())
                })
                .unwrap();
            while bytes.len() < boundary + size {
                let count = socket.read(&mut buffer).await.unwrap();
                assert!(count > 0);
                bytes.extend_from_slice(&buffer[..count]);
            }
            requests.push(serde_json::from_slice(&bytes[boundary..boundary + size]).unwrap());
            if requests.len() == 2 {
                if let Some(signal) = &pause_second {
                    signal.notify_one();
                    std::future::pending::<()>().await;
                }
            }
            let finish = if message.get("tool_calls").is_some() {
                "tool_calls"
            } else {
                "stop"
            };
            let body = json!({"choices":[{"message":message,"finish_reason":finish}]}).to_string();
            socket.write_all(format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",body.len()).as_bytes()).await.unwrap();
        }
        requests
    });
    let agent = AgentCore::new(
        Arc::new(Mutex::new(Database::open_in_memory().unwrap())),
        GlmConfig::default(),
    );
    agent.glm.lock().unwrap().isolated_credentials = true;
    let mut model = crate::providers::models::get_default_models_fleet().remove(0);
    model.id = "continuation-fixture".into();
    model.provider = "profile:continuation-fixture".into();
    model.base_url = endpoint;
    model.name = "exact-fixture-model".into();
    model.api_key = None;
    model.is_active = true;
    model.status = ModelStatus::Normal;
    agent.router.lock().unwrap().models = vec![model];
    (agent, server)
}

#[tokio::test]
async fn initial_provider_failure_marks_run_failed_and_cleans_up() {
    let (agent, server) = fixture(Vec::new()).await;
    assert!(server.await.unwrap().is_empty());
    let result = agent
        .execute_request(
            "Explain the difference between induction and deduction.",
            "command",
            RequestContext {
                request_id: Some("provider-failure-request".into()),
                thread_id: Some("provider-failure-thread".into()),
                provider_profile_id: Some("continuation-fixture".into()),
                ..Default::default()
            },
        )
        .await;
    assert!(result.is_err(), "Provider failure returned a successful turn");
    let error = result.unwrap_err();
    assert!(error.contains("AI Provider Connection Error"), "{error}");
    assert!(error.contains("Settings"), "{error}");
    assert!(agent.runs.lock().unwrap().is_empty());
    let database = agent.db.lock().unwrap();
    let run = database
        .request_run("provider-failure-request")
        .unwrap()
        .unwrap();
    assert_eq!(run.status, "failed");
    assert_eq!(run.thread_id, "provider-failure-thread");
    let events = database.run_events(&run.id).unwrap();
    assert_eq!(
        events.last().unwrap().status,
        crate::memory::runs::RunStatus::Failed
    );
    assert_eq!(events.last().unwrap().detail["error"], error);
    assert!(!events
        .iter()
        .any(|event| event.status == crate::memory::runs::RunStatus::Completed));
}

#[tokio::test]
async fn model_continuation_resumes_twice_and_finishes_routine_prompt() {
    for routine_mode in [false, true] {
        let root = std::env::temp_dir().join(format!(
            "friday-model-continuation-{}",
            uuid::Uuid::now_v7()
        ));
        std::fs::create_dir(&root).unwrap();
        let path = root.join("sample.rs");
        std::fs::write(&path, "before\n").unwrap();
        let (agent, server) = fixture(vec![
            call("read-original", "fs_read", json!({"path":"sample.rs"})),
            call("write-one", "fs_write", json!({"path":"sample.rs","content":"after one\n"})),
            call("write-two", "fs_write", json!({"path":"sample.rs","content":"after two\n"})),
            call("read-verified", "fs_read", json!({"path":"sample.rs"})),
            json!({"content":json!({"say":"The revised result is verified.","show":"Verified exact result after both reviewed changes."}).to_string()}),
        ]).await;
        agent
            .db
            .lock()
            .unwrap()
            .workspace_save(
                "project",
                &json!({"id":"owned-project","name":"Fixture","rootPath":root.to_string_lossy()}),
            )
            .unwrap();
        let prompt = "Analyze the fixture code, revise its behavior, inspect the revised result and provide a concise report.";
        if routine_mode {
            agent.db.lock().unwrap().workspace_save("routine", &json!({"id":"fixture-routine","name":"Fixture routine","projectId":"owned-project","updatedAt":"2026-11-09T12:00:00Z","steps":[{"kind":"prompt","text":prompt},{"kind":"tool","tool":"memory.save","args":{"fact":"Routine prompt completed"}}]})).unwrap();
        }
        let response = agent
            .execute_request(
                prompt,
                "expanded",
                RequestContext {
                    project_id: Some("owned-project".into()),
                    provider_profile_id: Some("continuation-fixture".into()),
                    thread_id: Some("owned-thread".into()),
                    routine_id: routine_mode.then(|| "fixture-routine".into()),
                    ..Default::default()
                },
            )
            .await
            .unwrap();
        let first = response.pending_plan.unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "before\n");
        assert!(first.diff.as_ref().unwrap().contains("-before"));
        let (second, _) = agent.confirm_plan_explicit(&first.id, true).await.unwrap();
        assert_eq!(
            second.status, "awaiting_confirm",
            "The task ended at its first approved write"
        );
        assert_ne!(first.id, second.id);
        assert_eq!(first.run_id, second.run_id);
        assert!(second.diff.as_ref().unwrap().contains("-after one"));
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "after one\n");
        let (done, _) = agent.confirm_plan_explicit(&second.id, true).await.unwrap();
        assert_eq!(done.status, "done");
        assert!(done
            .result_summary
            .as_ref()
            .unwrap()
            .contains("Verified exact result"));
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "after two\n");
        assert!(agent.runs.lock().unwrap().is_empty());
        let requests = tokio::time::timeout(std::time::Duration::from_secs(5), server)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(requests.len(), 5);
        for (index, id) in [
            (1, "read-original"),
            (2, "write-one"),
            (3, "write-two"),
            (4, "read-verified"),
        ] {
            assert!(requests[index]["messages"]
                .as_array()
                .unwrap()
                .iter()
                .any(|message| message["role"] == "tool" && message["tool_call_id"] == id));
        }
        assert!(requests[4]["messages"].to_string().contains("after two"));
        let db = agent.db.lock().unwrap();
        assert_eq!(
            db.run_history(Some("owned-project"), None).unwrap()[0].status,
            "completed"
        );
        let facts = db.get_all_facts().unwrap();
        assert_eq!(
            facts
                .iter()
                .filter(|f| f.content.contains("Routine prompt completed"))
                .count(),
            usize::from(routine_mode)
        );
    }
}

#[tokio::test]
async fn model_continuation_cancelled_approval_never_writes_or_resumes() {
    let root = std::env::temp_dir().join(format!("friday-model-cancel-{}", uuid::Uuid::now_v7()));
    std::fs::create_dir(&root).unwrap();
    let (agent, server) = fixture(vec![call(
        "must-not-write",
        "fs_write",
        json!({"path":"cancelled.txt","content":"Never execute this"}),
    )])
    .await;
    agent
        .db
        .lock()
        .unwrap()
        .workspace_save(
            "project",
            &json!({"id":"cancel-project","name":"Fixture","rootPath":root.to_string_lossy()}),
        )
        .unwrap();
    let response = agent
        .execute_request(
            "Analyze this code change and provide a report.",
            "expanded",
            RequestContext {
                project_id: Some("cancel-project".into()),
                provider_profile_id: Some("continuation-fixture".into()),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    let plan = response.pending_plan.unwrap();
    agent.cancel_run(plan.run_id.as_ref().unwrap()).unwrap();
    assert!(agent.confirm_plan_explicit(&plan.id, true).await.is_err());
    assert!(!root.join("cancelled.txt").exists());
    assert!(agent.runs.lock().unwrap().is_empty());
    assert_eq!(server.await.unwrap().len(), 1);
}

#[tokio::test]
async fn model_continuation_stop_during_resumed_provider_retains_completed_write() {
    let root = std::env::temp_dir().join(format!("friday-resume-stop-{}", uuid::Uuid::now_v7()));
    std::fs::create_dir(&root).unwrap();
    let signal = Arc::new(tokio::sync::Notify::new());
    let (agent, server) = fixture_with_pause(
        vec![
            call(
                "approved-write",
                "fs_write",
                json!({"path":"approved.txt","content":"Reviewed change"}),
            ),
            json!({"content":"must never become a final result"}),
        ],
        Some(signal.clone()),
    )
    .await;
    let agent = Arc::new(agent);
    agent
        .db
        .lock()
        .unwrap()
        .workspace_save(
            "project",
            &json!({"id":"stop-project","name":"Fixture","rootPath":root.to_string_lossy()}),
        )
        .unwrap();
    let response = agent
        .execute_request(
            "Analyze this code change and provide a report.",
            "expanded",
            RequestContext {
                project_id: Some("stop-project".into()),
                provider_profile_id: Some("continuation-fixture".into()),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    let plan = response.pending_plan.unwrap();
    let run_id = plan.run_id.clone().unwrap();
    let confirming_agent = agent.clone();
    let plan_id = plan.id.clone();
    let confirmation =
        tokio::spawn(async move { confirming_agent.confirm_plan_explicit(&plan_id, true).await });
    tokio::time::timeout(std::time::Duration::from_secs(5), signal.notified())
        .await
        .unwrap();
    agent.cancel_run(&run_id).unwrap();
    let result = tokio::time::timeout(std::time::Duration::from_secs(5), confirmation)
        .await
        .unwrap()
        .unwrap();
    assert!(result.is_err());
    assert!(agent.runs.lock().unwrap().is_empty());
    assert_eq!(
        std::fs::read_to_string(root.join("approved.txt")).unwrap(),
        "Reviewed change"
    );
    let db = agent.db.lock().unwrap();
    assert_eq!(
        db.run_history(Some("stop-project"), None).unwrap()[0].status,
        "cancelled"
    );
    assert!(db.valid_inverse(&run_id).unwrap().is_some());
    assert!(!db
        .run_events(&run_id)
        .unwrap()
        .iter()
        .any(|event| event.status == crate::memory::runs::RunStatus::Completed));
    server.abort();
}

#[tokio::test]
async fn request_provider_preserves_enabled_fallback_with_its_own_credentials() {
    for selected in ["primary", "project"] {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let endpoint = format!("http://{}/v1", listener.local_addr().unwrap());
        let server = tokio::spawn(async move {
            let mut requests = Vec::new();
            // Authentication rejection is non-retryable, so the second HTTP
            // request must belong to the configured fallback, not a retry.
            for status in ["401 Unauthorized", "200 OK"] {
                let (mut socket, _) = listener.accept().await.unwrap();
                let mut bytes = Vec::new();
                let mut buffer = [0; 4096];
                let boundary = loop {
                    let n = socket.read(&mut buffer).await.unwrap();
                    assert!(n > 0);
                    bytes.extend_from_slice(&buffer[..n]);
                    if let Some(i) = bytes.windows(4).position(|p| p == b"\r\n\r\n") {
                        break i + 4;
                    }
                };
                let headers = String::from_utf8_lossy(&bytes[..boundary]).into_owned();
                let length = headers
                    .lines()
                    .find_map(|line| {
                        line.to_ascii_lowercase()
                            .strip_prefix("content-length:")
                            .map(|v| v.trim().parse::<usize>().unwrap())
                    })
                    .unwrap();
                while bytes.len() < boundary + length {
                    let n = socket.read(&mut buffer).await.unwrap();
                    assert!(n > 0);
                    bytes.extend_from_slice(&buffer[..n]);
                }
                requests.push((
                    headers,
                    serde_json::from_slice::<Value>(&bytes[boundary..boundary + length]).unwrap(),
                ));
                let body = if status.starts_with("401") {json!({"error":{"message":"fixture primary unavailable"}})} else {json!({"choices":[{"message":{"content":"{\"say\":\"Fallback answered.\",\"show\":\"Configured fallback completed.\"}"},"finish_reason":"stop"}]})}.to_string();
                socket.write_all(format!("HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",body.len()).as_bytes()).await.unwrap();
            }
            requests
        });
        let agent = AgentCore::new(
            Arc::new(Mutex::new(Database::open_in_memory().unwrap())),
            GlmConfig::default(),
        );
        agent.glm.lock().unwrap().isolated_credentials = true;
        let template = crate::providers::models::get_default_models_fleet().remove(0);
        let models = ["primary", "project", "fallback"]
            .into_iter()
            .map(|id| {
                let mut model = template.clone();
                model.id = id.into();
                model.name = format!("exact-{id}");
                model.provider = format!("profile:{id}");
                model.base_url = endpoint.clone();
                model.api_key = Some(format!("fixture-{id}-key"));
                model.is_active = id == "primary";
                model.status = if id == "project" {
                    ModelStatus::NoTraffic
                } else {
                    ModelStatus::Normal
                };
                model
            })
            .collect();
        {
            let mut router = agent.router.lock().unwrap();
            router.models = models;
            router.profile_fallback_ids = Some(["fallback".to_string()].into_iter().collect());
        }
        let result = agent
            .execute_request(
                "Explain the difference between induction and deduction.",
                "command",
                RequestContext {
                    provider_profile_id: Some(selected.into()),
                    ..Default::default()
                },
            )
            .await
            .unwrap();
        assert!(
            result.show.contains("Configured fallback completed"),
            "{}",
            result.show
        );
        let requests = tokio::time::timeout(std::time::Duration::from_secs(5), server)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(requests[0].1["model"], format!("exact-{selected}"));
        assert_eq!(requests[1].1["model"], "exact-fallback");
        assert!(requests[1].0.contains("Bearer fixture-fallback-key"));
        assert!(!requests[1].0.contains(&format!("fixture-{selected}-key")));
        assert_eq!(
            agent.router.lock().unwrap().get_active_model().unwrap().id,
            "primary"
        );
    }
}
