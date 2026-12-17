//! Explicitly opted-in network/process verification, isolated from user records.
//! Each phase retains its real SQLite receipts and output so a failure does not
//! require downloading or generating an already-created website again.
use super::*;
use crate::agent::{runs::RequestContext, AgentCore};
use crate::providers::glm::GlmConfig;
use std::sync::{Arc, Mutex};

async fn reviewed_action(
    agent: &AgentCore,
    root: &str,
    name: &str,
    args: Value,
    evidence: &Path,
) -> Value {
    let request_id = uuid::Uuid::new_v4().to_string();
    let prepared = agent
        .execute_request(
            "Verify the authorized scratch website action",
            "command",
            RequestContext {
                request_id: Some(request_id.clone()),
                project_id: Some("website-smoke".into()),
                expected_project_root: Some(root.into()),
                tool_call: Some(json!({"name":name,"args":args})),
                ..Default::default()
            },
        )
        .await
        .expect("Prepare the real reviewed native action");
    let plan = prepared
        .pending_plan
        .expect("A website action must require review");
    assert_eq!(plan.tier, crate::tools::RiskTier::Red);
    new_file(
        &evidence.join("approval.json"),
        &serde_json::to_vec_pretty(&plan).unwrap(),
    )
    .unwrap();
    let (_, results) = agent
        .confirm_plan_explicit(&plan.id, true)
        .await
        .unwrap_or_else(|error| {
            let _ = new_file(&evidence.join("failure.txt"), error.as_bytes());
            panic!("{name}: {error}")
        });
    assert_eq!(results.len(), 1);
    let result = &results[0];
    assert_eq!(result.tool_name, name);
    assert!(result.allowed);
    new_file(
        &evidence.join("result.json"),
        &serde_json::to_vec_pretty(result).unwrap(),
    )
    .unwrap();
    if name == "project.command" {
        assert_eq!(
            result.output["exit_code"],
            0,
            "Command failed; inspect {} and its retained native logs",
            evidence.display()
        );
    }
    if name == "project.better_tstack" {
        let db = agent.db.lock().unwrap();
        let attached = attach(&db, "website-smoke", &request_id, root)
            .expect("Attach from the real durable creation receipt");
        assert_eq!(attached["rootPath"], result.output["project_path"]);
        new_file(
            &evidence.parent().unwrap().join("receipt.json"),
            &serde_json::to_vec_pretty(&result.output).unwrap(),
        )
        .unwrap();
    }
    result.output.clone()
}

#[cfg(windows)]
#[tokio::test]
#[ignore = "Explicitly downloads official tooling/app dependencies and runs generated project code in scratch; requires user authorization"]
async fn better_tstack_live_native_workflow() {
    let preset =
        std::env::var("FRIDAY_WEBSITE_SMOKE_PRESET").expect("Set FRIDAY_WEBSITE_SMOKE_PRESET");
    let phase =
        std::env::var("FRIDAY_WEBSITE_SMOKE_PHASE").expect("Set FRIDAY_WEBSITE_SMOKE_PHASE");
    let manager = std::env::var("FRIDAY_WEBSITE_SMOKE_MANAGER").unwrap_or_else(|_| "npm".into());
    let options = Options {
        name: "site".into(),
        preset: preset.clone(),
        package_manager: manager.clone(),
    };
    configuration(&options).unwrap();
    assert!(
        ["generate", "install", "database", "check", "build", "preview"].contains(&phase.as_str())
    );
    let workspace = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
    let root = workspace
        .join("scratch/bts-live")
        .join(format!("{preset}-{manager}"));
    fs::create_dir_all(&root).unwrap();
    let root = root.canonicalize().unwrap();
    let evidence = root.join(format!("{phase}-{}", uuid::Uuid::new_v4()));
    fs::create_dir(&evidence).unwrap();
    let agent = AgentCore::new(
        Arc::new(Mutex::new(
            Database::open(root.join("smoke.sqlite")).unwrap(),
        )),
        GlmConfig::default(),
    );
    if phase == "generate" {
        assert!(
            !root.join("site").exists(),
            "Never regenerate an existing website"
        );
        agent.db.lock().unwrap().workspace_save("project", &json!({"id":"website-smoke","name":"Authorized synthetic website","rootPath":root.to_string_lossy()})).unwrap();
    }
    let project = agent
        .db
        .lock()
        .unwrap()
        .workspace_snapshot()
        .unwrap()
        .projects
        .into_iter()
        .find(|project| project["id"] == "website-smoke")
        .expect("Generate the website first");
    let captured = project["rootPath"].as_str().unwrap();
    if phase != "generate" {
        let site = root
            .join("site")
            .canonicalize()
            .expect("Generated website exists");
        assert_eq!(
            Path::new(captured).canonicalize().unwrap(),
            site,
            "Scratch project must own exactly its generated website"
        );
        let receipt = read_json(&root.join("receipt.json"), false).unwrap();
        assert_eq!(
            Path::new(receipt["project_path"].as_str().unwrap())
                .canonicalize()
                .unwrap(),
            site
        );
        assert_eq!(receipt["preset"], preset);
        assert_eq!(receipt["package_manager"], manager);
        assert!(
            std::env::var_os("DATABASE_URL").is_none(),
            "Run this isolated fixture without an inherited DATABASE_URL override"
        );
    }
    println!(
        "Live {preset}/{manager} phase {phase}; evidence {}",
        evidence.display()
    );
    if phase == "generate" {
        reviewed_action(
            &agent,
            captured,
            "project.better_tstack",
            json!({"name":"site","preset":preset,"packageManager":manager}),
            &evidence,
        )
        .await;
    } else if phase == "preview" {
        let result = reviewed_action(
            &agent,
            captured,
            "project.website_preview",
            json!({}),
            &evidence,
        )
        .await;
        let id = result["preview_id"].as_str().unwrap();
        let url = result["url"].as_str().unwrap();
        let response = reqwest::Client::new()
            .get(url)
            .timeout(Duration::from_secs(30))
            .send()
            .await;
        let backend_port = result["backend_port"]
            .as_u64()
            .map(|port| u16::try_from(port).unwrap());
        let backend_response = if let Some(port) = backend_port {
            Some(
                reqwest::Client::new()
                    .get(format!("http://127.0.0.1:{port}/"))
                    .timeout(Duration::from_secs(30))
                    .send()
                    .await,
            )
        } else {
            None
        };
        let stop_file = evidence.join("stop-preview");
        let hold: u64 = std::env::var("FRIDAY_WEBSITE_SMOKE_HOLD_SECONDS")
            .ok()
            .map(|value| value.parse().unwrap())
            .unwrap_or(0);
        assert!(hold <= 600);
        new_file(
            &root.join(format!("preview-{}.json", id)),
            &serde_json::to_vec_pretty(
                &json!({"preview":result,"stop_file":stop_file,"hold_seconds":hold}),
            )
            .unwrap(),
        )
        .unwrap();
        println!("Ready at {url}; create {} to stop", stop_file.display());
        let deadline = tokio::time::Instant::now() + Duration::from_secs(hold);
        while tokio::time::Instant::now() < deadline && !stop_file.exists() {
            tokio::time::sleep(Duration::from_millis(200)).await;
        }
        crate::website_preview::website_preview_stop(id.into())
            .await
            .unwrap();
        let port = result["port"].as_u64().unwrap() as u16;
        let web_closed = tokio::net::TcpStream::connect((std::net::Ipv4Addr::LOCALHOST, port))
            .await
            .is_err();
        let backend_closed = if let Some(port) = backend_port {
            Some(
                tokio::net::TcpStream::connect((std::net::Ipv4Addr::LOCALHOST, port))
                    .await
                    .is_err(),
            )
        } else {
            None
        };
        new_file(&evidence.join("http-and-stop.json"), &serde_json::to_vec_pretty(&json!({
            "web_status":response.as_ref().ok().map(|response| response.status().as_u16()),
            "backend_status":backend_response.as_ref().and_then(|response| response.as_ref().ok()).map(|response| response.status().as_u16()),
            "web_closed":web_closed,"backend_closed":backend_closed
        })).unwrap()).unwrap();
        assert!(response
            .expect("Actual homepage response")
            .status()
            .is_success());
        assert!(web_closed, "Web port must close before Stop returns");
        if preset == "dashboard" {
            assert!(
                backend_response.is_some(),
                "Dashboard preview must own a backend"
            );
        }
        if let Some(response) = backend_response {
            assert!(response
                .expect("Actual backend response")
                .status()
                .is_success());
            assert_eq!(
                backend_closed,
                Some(true),
                "Backend port must close before Stop returns"
            );
        }
    } else {
        let receipt = read_json(&root.join("receipt.json"), false).unwrap();
        let command = if phase == "install" {
            if receipt["scripts"]["env:generate"].is_string() {
                format!(
                    "{manager} install; if ($LASTEXITCODE -eq 0) {{ {manager} run env:generate }}"
                )
            } else {
                format!("{manager} install")
            }
        } else {
            let script = match phase.as_str() {
                "database" => "db:push",
                "check" => "check-types",
                "build" => "build",
                _ => unreachable!(),
            };
            assert!(
                receipt["scripts"][script].is_string(),
                "Generated project has no {script} script"
            );
            format!("{manager} run {script}")
        };
        reviewed_action(
            &agent,
            captured,
            "project.command",
            json!({"command":command}),
            &evidence,
        )
        .await;
    }
    new_file(
        &evidence.join("passed.json"),
        &serde_json::to_vec_pretty(
            &json!({"preset":preset,"manager":manager,"phase":phase,"passed":true}),
        )
        .unwrap(),
    )
    .unwrap();
}
