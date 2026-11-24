use super::*;
use crate::AppState;
use futures_util::FutureExt;
use tauri::State;

pub(super) fn snapshot(saved: Saved) -> Result<Value, String> {
    let all = live().lock().map_err(|e| e.to_string())?;
    Ok(
        json!({"revision":saved.revision,"servers":saved.servers.iter().map(|s| json!({"config":s.config,"hasCredentials":s.credential.is_some(),"status":all.get(&s.config.id).map(|e|e.status.clone()).unwrap_or_else(||Status { state:"disconnected".into(), ..Status::default() })})).collect::<Vec<_>>()}),
    )
}
#[tauri::command]
pub fn mcp_list(state: State<'_, AppState>) -> Result<Value, String> {
    let saved = load(&*state.agent.db.lock().map_err(|e| e.to_string())?)?;
    snapshot(saved)
}
#[tauri::command]
pub fn mcp_save(
    config: Config,
    secrets: Option<Secrets>,
    revision: u64,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    validate(&config)?;
    if let Some(s) = &secrets {
        if s.oauth.is_some() {
            return Err("OAuth credentials can only be created by the native sign-in flow".into());
        }
        validate_secrets(s)?;
    }
    let db = state.agent.db.lock().map_err(|e| e.to_string())?;
    let mut saved = load(&db)?;
    if saved.revision != revision {
        return Err("MCP connections changed in another window. Reload before saving.".into());
    }
    let all = live().lock().map_err(|e| e.to_string())?;
    if all
        .get(&config.id)
        .is_some_and(|e| matches!(e.status.state.as_str(), "connected" | "connecting"))
    {
        return Err("Disconnect before editing this server".into());
    }
    let prior = saved.servers.iter().find(|s| s.config.id == config.id);
    validate_credential_reuse(prior, &config, secrets.as_ref())?;
    if secrets.is_none() {
        if let Some(prior) = prior {
            if let Some(auth) = read_secrets(&prior.credential)?.oauth {
                oauth::validate_destination(&auth, &config)?;
            }
        }
    }
    oauth::cancel(&config.id)?;
    let previous = prior.and_then(|s| s.credential.clone());
    if saved.servers.len() >= 32 && !saved.servers.iter().any(|s| s.config.id == config.id) {
        return Err("At most 32 MCP servers may be saved".into());
    }
    let next_credential = if let Some(secrets) = &secrets {
        if secrets.bearer.as_ref().is_none_or(String::is_empty)
            && secrets.env.is_empty()
            && secrets.headers.is_empty()
        {
            None
        } else {
            let id = uuid::Uuid::new_v4().to_string();
            credential(&id)?
                .set_password(&serde_json::to_string(secrets).map_err(|e| e.to_string())?)
                .map_err(|_| "Could not save MCP credentials")?;
            Some(id)
        }
    } else {
        previous.clone()
    };
    saved.servers.retain(|s| s.config.id != config.id);
    saved.servers.push(Stored {
        config,
        credential: next_credential.clone(),
    });
    saved.revision += 1;
    let result = db
        .save_setting(
            KEY,
            &serde_json::to_string(&saved).map_err(|e| e.to_string())?,
        )
        .map_err(|e| e.to_string());
    if result.is_err() && next_credential != previous {
        if let Some(id) = &next_credential {
            let _ = credential(id).and_then(|e| e.delete_credential().map_err(|e| e.to_string()));
        }
    }
    result?;
    if next_credential != previous {
        if let Some(id) = previous {
            let _ = credential(&id).and_then(|e| e.delete_credential().map_err(|e| e.to_string()));
        }
    }
    drop(all);
    snapshot(saved)
}

// A saved credential is scoped to the endpoint that received it. The existing
// replacement checkbox supplies Some(Secrets); an empty value explicitly removes it.
pub(super) fn validate_credential_reuse(
    previous: Option<&Stored>,
    next: &Config,
    secrets: Option<&Secrets>,
) -> Result<(), String> {
    let Some(previous) = previous.filter(|stored| stored.credential.is_some()) else {
        return Ok(());
    };
    if secrets.is_some() {
        return Ok(());
    }
    let same_endpoint = match (previous.config.transport.as_str(), next.transport.as_str()) {
        ("http", "http") => {
            let old = reqwest::Url::parse(&previous.config.url)
                .map_err(|_| "Saved MCP URL is invalid; replace or remove its credentials")?;
            let new = reqwest::Url::parse(&next.url).map_err(|_| "Enter a valid MCP URL")?;
            old.origin() == new.origin()
        }
        ("stdio", "stdio") => {
            previous.config.program == next.program && previous.config.args == next.args
        }
        _ => false,
    };
    if same_endpoint {
        Ok(())
    } else {
        Err("The MCP endpoint changed. Select Replace credentials and enter credentials for this endpoint, or leave them empty to remove the saved credentials.".into())
    }
}
#[tauri::command]
pub fn mcp_remove(id: String, revision: u64, state: State<'_, AppState>) -> Result<Value, String> {
    let db = state.agent.db.lock().map_err(|e| e.to_string())?;
    let mut saved = load(&db)?;
    if saved.revision != revision {
        return Err("Connections changed. Reload first.".into());
    }
    oauth::cancel(&id)?;
    let previous = saved
        .servers
        .iter()
        .find(|s| s.config.id == id)
        .and_then(|s| s.credential.clone());
    let mut all = live().lock().map_err(|e| e.to_string())?;
    saved.servers.retain(|s| s.config.id != id);
    saved.revision += 1;
    db.save_setting(
        KEY,
        &serde_json::to_string(&saved).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    if let Some(entry) = all.remove(&id) {
        entry.abort.abort();
    }
    if let Some(id) = previous {
        let _ = credential(&id).and_then(|e| e.delete_credential().map_err(|e| e.to_string()));
    }
    drop(all);
    snapshot(saved)
}
#[tauri::command]
pub async fn mcp_connect(id: String, state: State<'_, AppState>) -> Result<(), String> {
    let db = state.agent.db.lock().map_err(|e| e.to_string())?;
    let saved = load(&db)?;
    let stored = saved
        .servers
        .into_iter()
        .find(|s| s.config.id == id)
        .ok_or("Save this MCP server first")?;
    validate(&stored.config)?;
    if oauth::is_authorizing(&id)? {
        return Err("Finish or cancel sign-in before connecting".into());
    }
    let credentials_db = state.agent.db.clone();
    let mut all = live().lock().map_err(|e| e.to_string())?;
    if all
        .get(&id)
        .is_some_and(|e| matches!(e.status.state.as_str(), "connected" | "connecting"))
    {
        return Err("MCP server is already connected or connecting".into());
    }
    let session = uuid::Uuid::new_v4().to_string();
    let (sender, receiver) = mpsc::channel(8);
    let (start, ready) = oneshot::channel::<()>();
    let worker_id = id.clone();
    let worker_session = session.clone();
    let task = tokio::spawn(async move {
        if ready.await.is_err() {
            return;
        }
        let work = async {
            let secrets = oauth::connection_secrets(&stored, &credentials_db).await?;
            run(stored.config, secrets, worker_session.clone(), receiver).await
        };
        let result = std::panic::AssertUnwindSafe(work)
            .catch_unwind().await.unwrap_or_else(|_| Err("MCP transport stopped unexpectedly. Check the Windows certificate store and server runtime, then reconnect.".into()));
        update(&worker_id, &worker_session, |s| {
            s.state = if result.is_err() {
                "error"
            } else {
                "disconnected"
            }
            .into();
            s.error = result.err();
            s.tools.clear();
            s.resources.clear();
            s.resource_templates.clear();
            s.prompts.clear();
        });
    });
    if let Some(old) = all.insert(
        id,
        Live {
            status: Status {
                state: "connecting".into(),
                session_id: Some(session),
                ..Status::default()
            },
            sender,
            abort: task.abort_handle(),
        },
    ) {
        old.abort.abort();
    }
    let _ = start.send(());
    Ok(())
}
#[tauri::command]
pub fn mcp_disconnect(id: String) -> Result<(), String> {
    if let Some(entry) = live().lock().map_err(|e| e.to_string())?.remove(&id) {
        entry.abort.abort();
    }
    Ok(())
}
#[tauri::command]
pub async fn mcp_read_resource(id: String, session: String, uri: String) -> Result<Value, String> {
    read_resource(&id, &session, &uri).await
}
#[tauri::command]
pub async fn mcp_get_prompt(
    id: String,
    session: String,
    name: String,
    arguments: Value,
) -> Result<Value, String> {
    get_prompt(&id, &session, &name, arguments).await
}
#[tauri::command]
pub async fn mcp_registry(search: String, cursor: Option<String>) -> Result<Value, String> {
    if search.len() > 200 || cursor.as_ref().is_some_and(|s| s.len() > 2000) {
        return Err("Registry query is too long".into());
    }
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| e.to_string())?;
    let mut request = client
        .get("https://registry.modelcontextprotocol.io/v0.1/servers")
        .query(&[
            ("search", search.as_str()),
            ("limit", "24"),
            ("version", "latest"),
        ]);
    if let Some(cursor) = cursor {
        request = request.query(&[("cursor", cursor)]);
    }
    let mut response = request
        .send()
        .await
        .map_err(|_| "MCP Registry could not be reached")?
        .error_for_status()
        .map_err(|_| "MCP Registry returned an error")?;
    let mut bytes = vec![];
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| "Registry response interrupted")?
    {
        if bytes.len() + chunk.len() > 2_000_000 {
            return Err("Registry response exceeds 2 MB".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&bytes).map_err(|_| "Registry returned invalid data".into())
}
