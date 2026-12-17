//! Opt-in acceptance through the actual pinned SDK and production host plugin.
//! The model reply and HTTP source page are explicitly synthetic fixtures. The
//! native claim, request/run, web.extract fetch/result and persisted public
//! assistant message are produced by the unchanged real execution paths.
//! Never insert/modify dsh_host_actions, runs or dsh_messages as fixture setup.

use super::*;
use crate::dsh_result_continuity::live_fixture::{preview_recorded, save_recorded};
use crate::dsh_work_links::DshWorkKind;
use std::sync::atomic::{AtomicUsize, Ordering};

const SOURCE_TITLE: &str = "Observed continuity fixture source";
const SOURCE_TEXT: &str = "Observed fixture finding: the sample limit is 42 units.";
const ANSWER: &str = "Synthetic research check finished.";

struct SourcePage {
    url: String,
    requests: Arc<AtomicUsize>,
    shutdown: Option<oneshot::Sender<()>>,
    task: Option<JoinHandle<Result<(), String>>>,
}

impl SourcePage {
    async fn start() -> Result<Self, String> {
        let listener = TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0))
            .await
            .map_err(|_| "Cannot bind the fixture-owned research source")?;
        let address = listener
            .local_addr()
            .map_err(|_| "Cannot inspect research source address")?;
        let requests = Arc::new(AtomicUsize::new(0));
        let captured = requests.clone();
        let (shutdown, mut stopped) = oneshot::channel();
        let task = tokio::spawn(async move {
            loop {
                tokio::select! {
                    _ = &mut stopped => return Ok(()),
                    accepted = listener.accept() => {
                        let (mut stream, peer) = accepted.map_err(|_| "Research source accept failed")?;
                        require(peer.ip().is_loopback(), "Research source received a non-loopback peer")?;
                        timeout(Duration::from_secs(5), async {
                            let mut bytes = Vec::new();
                            let mut buffer = [0_u8; 2048];
                            loop {
                                require(bytes.len() <= HEADER_LIMIT, "Research source headers exceeded their bound")?;
                                if bytes.windows(4).any(|part| part == b"\r\n\r\n") { break; }
                                let count = stream.read(&mut buffer).await.map_err(|_| "Cannot read research source request")?;
                                require(count > 0, "Research source request ended early")?;
                                bytes.extend_from_slice(&buffer[..count]);
                            }
                            require(bytes.starts_with(b"GET /recorded-source HTTP/1.1\r\n"),
                                "Native research requested another source or method")?;
                            captured.fetch_add(1, Ordering::AcqRel);
                            let body = format!("<html><head><title>{SOURCE_TITLE}</title></head><body><main><p>{SOURCE_TEXT}</p></main></body></html>");
                            let header = format!("HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
                            stream.write_all(header.as_bytes()).await.map_err(|_| "Cannot write source headers")?;
                            stream.write_all(body.as_bytes()).await.map_err(|_| "Cannot write source page")?;
                            stream.shutdown().await.map_err(|_| "Cannot close source response")?;
                            Ok::<(), String>(())
                        }).await.map_err(|_| "Native research source request exceeded its bound")??;
                    }
                }
            }
        });
        Ok(Self {
            url: format!("http://{address}/recorded-source"),
            requests,
            shutdown: Some(shutdown),
            task: Some(task),
        })
    }

    fn count(&self) -> usize {
        self.requests.load(Ordering::Acquire)
    }

    async fn stop(mut self) -> Result<(), String> {
        if let Some(shutdown) = self.shutdown.take() {
            let _ = shutdown.send(());
        }
        let Some(mut task) = self.task.take() else {
            return Ok(());
        };
        match timeout(Duration::from_secs(3), &mut task).await {
            Ok(result) => result.map_err(|_| "Research source task failed")?,
            Err(_) => {
                task.abort();
                let _ = task.await;
                Err("Research source did not join within its cleanup bound".into())
            }
        }
    }
}

impl Drop for SourcePage {
    fn drop(&mut self) {
        if let Some(task) = self.task.take() {
            task.abort();
        }
    }
}

fn native_state(db: &Database, session: &str) -> Result<Value, String> {
    let mut query = db
        .conn
        .prepare("SELECT id,request_id,status,record,updated_at FROM dsh_host_actions ORDER BY id")
        .map_err(|error| error.to_string())?;
    let actions = query
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, i64>(4)?,
            ))
        })
        .map_err(|error| error.to_string())?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|error| error.to_string())?;
    let mut query = db
        .conn
        .prepare("SELECT id,request_id,status,created_at,updated_at FROM runs ORDER BY id")
        .map_err(|error| error.to_string())?;
    let runs = query
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, Option<String>>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, i64>(3)?,
                row.get::<_, i64>(4)?,
            ))
        })
        .map_err(|error| error.to_string())?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|error| error.to_string())?;
    let mut query = db.conn.prepare("SELECT run_id,sequence,timestamp,status,detail FROM run_events ORDER BY run_id,sequence")
        .map_err(|error| error.to_string())?;
    let events = query
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, i64>(1)?,
                row.get::<_, i64>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, String>(4)?,
            ))
        })
        .map_err(|error| error.to_string())?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|error| error.to_string())?;
    let messages = db
        .list_dsh_messages(session, None, 32)
        .map_err(|error| error.to_string())?;
    Ok(json!({"actions":actions,"runs":runs,"events":events,"messages":messages}))
}

fn work_state(db: &Database) -> Result<Value, String> {
    let mut query = db.conn.prepare("SELECT kind,id,project_id,title,data,updated_at FROM workspace_records ORDER BY kind,id")
        .map_err(|error| error.to_string())?;
    let work = query
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, Option<String>>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, String>(4)?,
                row.get::<_, i64>(5)?,
            ))
        })
        .map_err(|error| error.to_string())?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|error| error.to_string())?;
    let mut query = db.conn.prepare("SELECT session_id,record_kind,record_id,use_as_context,linked_at FROM dsh_work_links ORDER BY session_id,record_kind,record_id")
        .map_err(|error| error.to_string())?;
    let links = query
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, bool>(3)?,
                row.get::<_, i64>(4)?,
            ))
        })
        .map_err(|error| error.to_string())?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|error| error.to_string())?;
    Ok(json!({"work":work,"links":links}))
}

fn same_saved_records(left: &Value, right: &Value) -> bool {
    [
        "selection",
        "previewVersion",
        "operationId",
        "answer",
        "sources",
        "followUp",
    ]
    .into_iter()
    .all(|key| left[key] == right[key])
}

struct CompletedAnswer {
    session: String,
    selection: Value,
    request: Value,
    preview: Value,
    first_saved: Value,
    native: Value,
    work: Value,
}

async fn exercise_answer_continuity(
    executable: &Path,
    fixture: &OwnedFixture,
    provider: &HostProvider,
    page: &SourcePage,
    manager: &DshManager,
    actions: &DshHostActions,
    agent: &AgentCore,
) -> Result<CompletedAnswer, String> {
    require(
        agent.tools.mcp_client.lock().await.is_none(),
        "The isolated research fixture must use the real native extraction fallback",
    )?;
    let directory = fixture
        .workspace
        .canonicalize()
        .map_err(|_| "Cannot resolve the owned research workspace")?
        .to_string_lossy()
        .into_owned();
    let profile = ProviderProfile {
        request_headers: Vec::new(),
        id: "offline-host-actions".into(),
        name: "Isolated research continuity".into(),
        base_url: provider.base_url.clone(),
        model: HOST_MODEL.into(),
        light_model: HOST_MODEL.into(),
        api_mode: "chat".into(),
        has_key: false,
        fallback: false,
    };
    agent
        .glm
        .lock()
        .map_err(|_| "Cannot isolate research fixture credentials")?
        .isolated_credentials = true;
    let mut model = crate::providers::models::get_default_models_fleet()
        .into_iter()
        .next()
        .ok_or("The native research model fleet is empty")?;
    model.id = profile.id.clone();
    model.provider = format!("profile:{}", profile.id);
    model.name = profile.model.clone();
    model.base_url = profile.base_url.clone();
    model.api_key = None;
    agent
        .router
        .lock()
        .map_err(|_| "Cannot isolate research model router")?
        .models = vec![model];
    let binding = DshProviderBinding::prepare_keyless_for_test(&profile, &fixture.home)?;
    let fingerprint = binding.identity.fingerprint()?;
    let session = format!("friday-research-save-{}", uuid::Uuid::now_v7());
    let sdk_id = format!("sdk-research-save-{}", uuid::Uuid::now_v7());
    {
        let db = agent
            .db
            .lock()
            .map_err(|_| "Research database lock failed")?;
        db.save_setting(
            "desktop_settings_v2",
            &json!({"profiles":[profile.clone()]}).to_string(),
        )
        .map_err(|error| error.to_string())?;
        db.workspace_save(
            "project",
            &json!({"id":PROJECT_ID,"name":"Isolated research continuity","rootPath":directory}),
        )
        .map_err(|error| error.to_string())?;
        db.create_dsh_session(DshSessionRecord {
            runtime_config: None,
            id: session.clone(),
            sdk_session_id: sdk_id.clone(),
            project_id: Some(PROJECT_ID.into()),
            root: Some(directory.clone()),
            profile: UPSTREAM_PROFILE.into(),
            provider: profile.id.clone(),
            model: profile.model.clone(),
            provider_fingerprint: Some(fingerprint.clone()),
            name: "Real pinned research continuity fixture".into(),
            status: DshSessionStatus::Created,
            created_at: 0,
            updated_at: 0,
            revision: 0,
        })
        .map_err(|error| error.to_string())?;
    }
    let status = manager
        .start(
            DshStartParams {
                runtime_path: executable.to_string_lossy().into_owned(),
                profile: UPSTREAM_PROFILE.into(),
                dsh_home: Some(fixture.home.to_string_lossy().into_owned()),
                cwd: directory.clone(),
                provider: PROVIDER_ROUTE.into(),
                model: HOST_MODEL.into(),
                approval_requests: true,
            },
            binding,
        )
        .await?;
    require(
        status.running && status.initialized && provider.count()? == 0 && page.count() == 0,
        "Real SDK startup failed or performed research/model work before the prompt",
    )?;
    let runtime = status
        .runtime_id
        .ok_or("The research SDK has no runtime generation")?;
    let mut exact_plugin = false;
    walk_owned(&fixture.home, |path| {
        if path.extension().is_some_and(|extension| extension == "mjs") {
            exact_plugin |= std::fs::read(path)
                .map_err(|_| "Cannot inspect research host plugin")?
                .as_slice()
                == include_bytes!("dsh_host_plugin.mjs");
        }
        Ok(())
    })?;
    require(
        exact_plugin,
        "Research acceptance did not stage the byte-exact production host plugin",
    )?;
    provider
        .state
        .lock()
        .map_err(|_| "Research provider lock failed")?
        .research_url = Some(page.url.clone());
    let receipt = prompt_stage(
        manager,
        provider,
        &runtime,
        &sdk_id,
        &directory,
        Stage::Research,
    )
    .await?;
    wait_stage(manager, &runtime, &sdk_id, &directory).await?;
    completed_prompt_turn(
        manager,
        &runtime,
        &sdk_id,
        &receipt,
        ANSWER,
        &[Stage::Research.call()],
    )?;
    check_notifications(&manager.events().await?, &runtime, &sdk_id)?;
    require(
        manager.pending_requests().await?.is_empty(),
        "Native Green research unexpectedly requires approval",
    )?;
    let callback = callback_json(provider, Stage::Research)?;
    let retained = actions.list(&session, Some(PROJECT_ID))?;
    require(
        retained.len() == 1,
        "The one research tool call did not create exactly one native action",
    )?;
    let action = &retained[0];
    let result = action
        .result
        .as_ref()
        .ok_or("The actual native research action has no result")?;
    require(
        action.status == "completed"
            && action.error.is_none()
            && result.allowed
            && action.tool == "web.extract"
            && result.tool_name == "web.extract"
            && !result.undoable
            && action.runtime_id == runtime
            && action.sdk_session_id == sdk_id
            && action.session_id == session
            && action.project_id.as_deref() == Some(PROJECT_ID)
            && action.provider_fingerprint == fingerprint
            && action.call_id == Stage::Research.call()
            && action.args["url"] == page.url
            && callback["actionId"] == action.id
            && callback["runId"].as_str() == action.run_id.as_deref()
            && callback["result"]["output"] == result.output
            && result.output["status"] == "success"
            && result.output["url"] == page.url
            && result.output["title"] == SOURCE_TITLE
            && result.output["content"]
                .as_str()
                .is_some_and(|text| text.contains(SOURCE_TEXT))
            && provider.count()? == 2
            && page.count() == 1,
        "The pinned SDK did not retain the actual production native page extraction and callback",
    )?;
    let mut selection;
    let native_before;
    let preview;
    let request;
    let first_saved;
    let final_work;
    {
        let db = agent
            .db
            .lock()
            .map_err(|_| "Research database lock failed")?;
        let run = db
            .request_run(&action.request_id)
            .map_err(|error| error.to_string())?
            .ok_or("The research callback has no actual durable native run")?;
        require(
            Some(run.id.as_str()) == action.run_id.as_deref()
                && run.status == "completed"
                && run.thread_id == format!("harness-{session}")
                && run.project_id.as_deref() == Some(PROJECT_ID),
            "The selected research did not come from its exact completed native run",
        )?;
        let messages = db
            .list_dsh_messages(&session, None, 32)
            .map_err(|error| error.to_string())?;
        require(
            messages.len() == 2
                && messages[0].role == DshMessageRole::User
                && messages[1].role == DshMessageRole::Assistant
                && messages[1].text == ANSWER
                && !messages[1].truncated
                && messages[1].sequence == 2,
            "The actual runtime answer was not persisted as the public assistant message",
        )?;
        let answer = &messages[1];
        selection = json!({"sessionId":session,"sdkSessionId":sdk_id,"projectId":PROJECT_ID,
            "messageId":answer.sdk_message_id,"sequence":answer.sequence,"actionIds":[]});
        native_before = native_state(&db, &session)?;
        let work_before = work_state(&db)?;
        let unselected = preview_recorded(&db, selection.clone())?;
        require(
            unselected["sources"] == json!([])
                && unselected["origin"]["actions"] == json!([])
                && unselected["candidates"]
                    .as_array()
                    .is_some_and(|items| items.len() == 1)
                && unselected["candidates"][0]["action"]["id"] == action.id,
            "Research must be offered as a candidate and remain unselected until explicit review",
        )?;
        selection["actionIds"] = json!([action.id]);
        preview = preview_recorded(&db, selection.clone())?;
        let source = &preview["sources"][0];
        require(preview["message"] == serde_json::to_value(answer).map_err(|error| error.to_string())?
            && preview["origin"]["evidenceRelationship"] == "user_selected_session_receipts"
            && preview["origin"]["actions"][0]["id"] == action.id
            && preview["sources"].as_array().is_some_and(|items| items.len() == 1)
            && source["actionId"] == action.id && source["url"] == page.url && source["title"] == SOURCE_TITLE
            && source["kind"] == "page" && source["partial"] == false && source["excerptTruncated"] == false
            && source["excerpt"].as_str() == result.output["content"].as_str().map(str::trim)
            && preview["draftContextIssue"].is_null() && preview["canLink"] == true
            && preview["draftContext"].as_str().is_some_and(|text| text.len() <= 8_000
                && text.contains(ANSWER) && text.contains(SOURCE_TEXT) && text.contains(&page.url)
                && text.contains("does not prove these receipts informed the answer"))
            && work_state(&db)? == work_before && native_state(&db, &session)? == native_before,
            "Preview/context failed to preserve exact explicitly selected saved evidence or changed stored state")?;
        let operation = uuid::Uuid::new_v4().to_string();
        request = json!({"selection":selection,"previewVersion":preview["previewVersion"],"operationId":operation,
            "title":"Saved fixture findings","followUp":{"title":"Review recorded fixture finding",
                "text":"Compare the captured source before using the answer."},"linkToSession":true});
        first_saved = save_recorded(&db, request.clone())?;
        require(
            first_saved["alreadySaved"] == false
                && first_saved["linkedAnswer"] == true
                && first_saved["linkedFollowUp"] == true
                && first_saved["answer"]["text"] == ANSWER
                && first_saved["answer"]["projectId"] == PROJECT_ID
                && first_saved["sources"]
                    .as_array()
                    .is_some_and(|items| items.len() == 1)
                && first_saved["sources"][0]["url"] == page.url
                && first_saved["sources"][0]["text"] == source["excerpt"]
                && first_saved["sources"][0]["origin"]["harness"]["source"] == *source
                && first_saved["followUp"]["projectId"] == PROJECT_ID
                && first_saved["followUp"]["status"] == "todo"
                && first_saved["followUp"]["sourceIds"]
                    == json!([first_saved["answer"]["id"], first_saved["sources"][0]["id"]])
                && first_saved["followUp"]["sourceLinks"] == json!([page.url])
                && native_state(&db, &session)? == native_before,
            "Explicit save failed to create the exact owner-bound answer/source/follow-up records",
        )?;
        let links = db.list_dsh_work_links(&session, Some(PROJECT_ID))?;
        require(
            links.len() == 2
                && links
                    .iter()
                    .all(|link| link.available && !link.use_as_context),
            "Saved work links must exist without becoming automatic draft context",
        )?;
        let snapshot = db.workspace_snapshot().map_err(|error| error.to_string())?;
        require(
            snapshot.captures.len() == 2 && snapshot.items.len() == 1,
            "The single explicit operation produced unexpected workspace records",
        )?;
        let saved_work = work_state(&db)?;
        let retry = save_recorded(&db, request.clone())?;
        require(retry["alreadySaved"] == true && same_saved_records(&retry, &first_saved)
            && work_state(&db)? == saved_work && native_state(&db, &session)? == native_before,
            "An exact retry rewrote timestamps, duplicated saved work or re-executed native research")?;
        let mut conflicting = request.clone();
        conflicting["title"] = json!("Different title using the same operation");
        require(
            save_recorded(&db, conflicting).is_err() && work_state(&db)? == saved_work,
            "A conflicting retry overwrote the actual saved records",
        )?;
        let answer_id = first_saved["answer"]["id"]
            .as_str()
            .ok_or("Saved answer has no identity")?;
        db.remove_dsh_work_link(&session, Some(PROJECT_ID), DshWorkKind::Capture, answer_id)?;
        final_work = work_state(&db)?;
        let retry = save_recorded(&db, request.clone())?;
        require(
            retry["alreadySaved"] == true
                && retry["linkedAnswer"] == false
                && retry["linkedFollowUp"] == true
                && same_saved_records(&retry, &first_saved)
                && work_state(&db)? == final_work
                && native_state(&db, &session)? == native_before,
            "Retry recreated an explicitly removed conversation link or changed native evidence",
        )?;
    }
    require(
        provider.count()? == 2 && page.count() == 1,
        "Preview, context or explicit save made another model/source request",
    )?;
    Ok(CompletedAnswer {
        session,
        selection,
        request,
        preview,
        first_saved,
        native: native_before,
        work: final_work,
    })
}

async fn run_answer_case(executable: &Path) -> Result<(), String> {
    let fixture = OwnedFixture::create()?;
    let database_path = fixture.root.join("research-continuity.sqlite");
    let database = Arc::new(Mutex::new(
        Database::open(&database_path).map_err(|error| error.to_string())?,
    ));
    // The DB is freshly owned; prevent AgentCore's legacy constructor from
    // looking up seeded models in Windows Credential Manager, as in the matrix.
    database
        .lock()
        .map_err(|_| "Fresh research model isolation lock failed")?
        .conn
        .execute("DELETE FROM ai_models", [])
        .map_err(|error| error.to_string())?;
    let agent = Arc::new(AgentCore::new(database.clone(), GlmConfig::default()));
    let actions = Arc::new(DshHostActions::new(agent.clone())?);
    let manager = DshManager::with_host_actions(database.clone(), actions.clone());
    let provider = HostProvider::start().await?;
    let page = SourcePage::start().await?;
    let result = timeout(
        Duration::from_secs(75),
        Box::pin(exercise_answer_continuity(
            executable, &fixture, &provider, &page, &manager, &actions, &agent,
        )),
    )
    .await
    .map_err(|_| "Pinned research continuity acceptance exceeded its deadline".to_string())
    .and_then(|result| result);
    // Always attempt/join each owned producer before surfacing exercise errors.
    let stopped = manager.stop().await;
    let model_requests = provider.count();
    let source_requests = page.count();
    let provider_stopped = provider.stop().await;
    let page_stopped = page.stop().await;
    let secret_scan = no_persisted_placeholder(&fixture.home);
    let completed = result.map_err(|error| format!("{error}; model requests: {model_requests:?}; source requests: {source_requests}; runtime cleanup: {:?}; provider cleanup: {:?}; page cleanup: {:?}",
        stopped.as_ref().err(), provider_stopped.as_ref().err(), page_stopped.as_ref().err()))?;
    stopped?;
    provider_stopped?;
    page_stopped?;
    secret_scan?;
    require(
        model_requests? == 2 && source_requests == 1,
        "Cleanup replayed accepted research work",
    )?;
    let status = manager.status().await;
    require(
        !status.running && !status.initialized && status.runtime_id.is_none(),
        "The research runtime did not stop/join before reopening durable work",
    )?;
    drop(manager);
    drop(actions);
    drop(agent);
    drop(database);
    // Fresh SQLite connection, not full app startup/model seeding. Both the
    // runtime and fixture HTTP servers are already stopped, so retry can only
    // read the real persisted message/action and insert-only save receipts.
    let reopened = Database {
        conn: rusqlite::Connection::open(&database_path).map_err(|error| error.to_string())?,
    };
    reopened
        .conn
        .execute_batch("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;")
        .map_err(|error| error.to_string())?;
    require(
        native_state(&reopened, &completed.session)? == completed.native
            && work_state(&reopened)? == completed.work,
        "Reopen lost or rewrote actual native evidence or saved workspace records",
    )?;
    let preview = preview_recorded(&reopened, completed.selection.clone())?;
    require(
        preview == completed.preview,
        "Reopened preview differs from the originally reviewed actual answer/evidence",
    )?;
    let retry = save_recorded(&reopened, completed.request)?;
    require(
        retry["alreadySaved"] == true
            && retry["linkedAnswer"] == false
            && retry["linkedFollowUp"] == true
            && same_saved_records(&retry, &completed.first_saved)
            && native_state(&reopened, &completed.session)? == completed.native
            && work_state(&reopened)? == completed.work,
        "Reopened exact retry changed persisted evidence/work or restored a removed link",
    )?;
    eprintln!("real pinned research continuity: native web.extract=1; source fetches=1; assistant messages=1; saved captures=2; follow-ups=1; model requests=2; reopen/retry retained exact records");
    Ok(())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "root-owned opt-in: existing pinned SDK, isolated DB/home/workspace and loopback-only synthetic model/source"]
async fn pinned_runtime_recorded_research_answer_save_reopen_retry() {
    let executable = pinned_executable().expect("Validate the existing pinned SDK and sidecar");
    Box::pin(run_answer_case(&executable)).await
        .expect("Actual persisted assistant answer and native research must save/reopen/retry without replay");
}
