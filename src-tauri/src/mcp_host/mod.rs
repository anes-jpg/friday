mod commands;
#[cfg(test)]
mod tests;
mod transport;
use crate::memory::db::Database;
pub use commands::*;
use pmcp::shared::streamable_http::{
    StreamableHttpTransport, StreamableHttpTransportConfigBuilder,
};
use pmcp::{Client, ClientCapabilities};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    sync::{Mutex, OnceLock},
    time::Duration,
};
use tokio::sync::{mpsc, oneshot};
use transport::{ChildTransport, HostTransport, HttpCleanup};

const KEY: &str = "mcp_connections_v1";
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Config {
    pub id: String,
    pub name: String,
    pub transport: String,
    #[serde(default)]
    pub url: String,
    #[serde(default)]
    pub program: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub source: String,
    #[serde(default)]
    pub version: String,
}
#[derive(Clone, Serialize, Deserialize)]
struct Stored {
    config: Config,
    credential: Option<String>,
}
#[derive(Default, Serialize, Deserialize)]
struct Saved {
    revision: u64,
    servers: Vec<Stored>,
}
#[derive(Default, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Secrets {
    pub bearer: Option<String>,
    #[serde(default)]
    pub env: BTreeMap<String, String>,
}
#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub state: String,
    pub session_id: Option<String>,
    pub tools: Vec<Value>,
    pub error: Option<String>,
    pub server_version: Option<String>,
}
struct Job {
    name: String,
    args: Value,
    reply: oneshot::Sender<Result<Value, String>>,
}
struct Live {
    status: Status,
    sender: mpsc::Sender<Job>,
    abort: tokio::task::AbortHandle,
}
static LIVE: OnceLock<Mutex<HashMap<String, Live>>> = OnceLock::new();
fn live() -> &'static Mutex<HashMap<String, Live>> {
    LIVE.get_or_init(|| Mutex::new(HashMap::new()))
}
fn load(db: &Database) -> Result<Saved, String> {
    db.get_setting(KEY)
        .map_err(|e| e.to_string())?
        .map(|s| {
            serde_json::from_str(&s).map_err(|e| format!("MCP settings could not be read: {e}"))
        })
        .transpose()
        .map(|s| s.unwrap_or_default())
}
fn credential(id: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new("friday-assistant", &format!("mcp/{id}"))
        .map_err(|_| "Credential Manager unavailable".into())
}
fn read_secrets(id: &Option<String>) -> Result<Secrets, String> {
    match id {
        Some(id) => {
            serde_json::from_str(&credential(id)?.get_password().map_err(|_| {
                "MCP credentials unavailable. Edit this connection to replace them."
            })?)
            .map_err(|_| "MCP credentials are invalid".into())
        }
        None => Ok(Secrets::default()),
    }
}
fn validate(config: &Config) -> Result<(), String> {
    if config.id.is_empty()
        || config.id.len() > 100
        || !config
            .id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-')
        || config.name.trim().is_empty()
        || config.name.len() > 160
        || config.source.len() > 2000
        || config.version.len() > 100
    {
        return Err("Use a short connection name and valid ID".into());
    }
    match config.transport.as_str() {
        "http" => {
            let url = reqwest::Url::parse(&config.url).map_err(|_| "Enter a valid MCP URL")?;
            let local = matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
            if !(url.scheme() == "https" || (local && url.scheme() == "http"))
                || !url.username().is_empty()
                || url.password().is_some()
                || url.query().is_some()
                || url.fragment().is_some()
                || config.url.len() > 2000
            {
                return Err("Use HTTPS (or local HTTP), without URL credentials, query or fragment. Put tokens in the credential field.".into());
            }
        }
        "stdio" => {
            let program = config.program.trim();
            if program.is_empty()
                || program.len() > 2000
                || program.contains(['\n', '\r', '\0'])
                || config.args.len() > 64
                || config
                    .args
                    .iter()
                    .any(|a| a.len() > 4000 || a.contains('\0'))
            {
                return Err("Enter an executable and at most 64 separate arguments".into());
            }
            if program.to_ascii_lowercase().ends_with(".cmd")
                || program.to_ascii_lowercase().ends_with(".bat")
            {
                return Err("Choose the runtime executable (for example node.exe or uv.exe), not a shell wrapper. Pass its script as an argument.".into());
            }
        }
        _ => return Err("Supported transports: http and stdio".into()),
    }
    Ok(())
}
fn validate_secrets(secrets: &Secrets) -> Result<(), String> {
    if secrets
        .bearer
        .as_ref()
        .is_some_and(|s| s.len() > 8000 || s.contains(['\r', '\n', '\0']))
        || secrets.env.len() > 32
        || secrets.env.iter().any(|(k, v)| {
            k.is_empty()
                || k.len() > 100
                || !k.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
                || v.len() > 16000
                || v.contains('\0')
        })
    {
        return Err("Credential fields exceed supported limits".into());
    }
    if serde_json::to_vec(secrets)
        .map_err(|e| e.to_string())?
        .len()
        > 20000
    {
        return Err("Combined MCP credentials exceed 20 KB".into());
    }
    Ok(())
}
fn safe_schema(value: &Value, depth: usize) -> Result<(), String> {
    if depth > 40 {
        return Err("Tool schema is too deeply nested".into());
    }
    match value {
        Value::Object(map) => {
            for (key, v) in map {
                if ["$ref", "$dynamicRef", "$recursiveRef"].contains(&key.as_str())
                    && !v.as_str().is_some_and(|s| s.starts_with('#'))
                {
                    return Err("Remote schema references are not supported".into());
                }
                safe_schema(v, depth + 1)?;
            }
        }
        Value::Array(items) => {
            for v in items {
                safe_schema(v, depth + 1)?;
            }
        }
        _ => {}
    }
    Ok(())
}
fn update(id: &str, session: &str, change: impl FnOnce(&mut Status)) {
    if let Ok(mut all) = live().lock() {
        if let Some(entry) = all.get_mut(id) {
            if entry.status.session_id.as_deref() == Some(session) {
                change(&mut entry.status);
            }
        }
    }
}
pub fn tool_inventory() -> Result<Value, String> {
    let all = live().lock().map_err(|e| e.to_string())?;
    Ok(Value::Array(all.iter().filter(|(_, e)| e.status.state == "connected").map(|(id,e)| json!({"serverId":id,"sessionId":e.status.session_id,"tools":e.status.tools})).collect()))
}
pub async fn call(id: &str, session: &str, name: &str, args: Value) -> Result<Value, String> {
    if serde_json::to_vec(&args).map_err(|e| e.to_string())?.len() > 256_000 {
        return Err("MCP arguments exceed 256 KB".into());
    }
    let sender = {
        let all = live().lock().map_err(|e| e.to_string())?;
        let entry = all.get(id).ok_or("Connect this MCP server first")?;
        if entry.status.state != "connected" || entry.status.session_id.as_deref() != Some(session)
        {
            return Err("MCP session changed. Discover tools and review again.".into());
        }
        let tool = entry
            .status
            .tools
            .iter()
            .find(|t| t["name"].as_str() == Some(name))
            .ok_or("Tool was not discovered in this session")?;
        crate::tools::validate_tool_args(&tool["inputSchema"], &args).map_err(|e| e.to_string())?;
        entry.sender.clone()
    };
    let (reply, receiver) = oneshot::channel();
    sender
        .try_send(Job {
            name: name.into(),
            args,
            reply,
        })
        .map_err(|_| "MCP server is busy or disconnected")?;
    receiver.await.map_err(|_| {
        "MCP call interrupted. Outcome may be unknown; it was not retried.".to_string()
    })?
}
async fn run(
    config: Config,
    secrets: Secrets,
    session: String,
    mut jobs: mpsc::Receiver<Job>,
) -> Result<(), String> {
    let (transport, http) = if config.transport == "http" {
        // pmcp's constructor expects native roots and can abort release builds.
        // Check the same store first; never fall back to accepting invalid TLS.
        let mut roots = rustls::RootCertStore::empty();
        for certificate in rustls_native_certs::load_native_certs().certs {
            let _ = roots.add(certificate);
        }
        if roots.is_empty() {
            return Err("Windows TLS certificates are unavailable. Restore certificate-store access before connecting.".into());
        }
        let url = reqwest::Url::parse(&config.url).map_err(|_| "Invalid MCP URL")?;
        let mut builder = StreamableHttpTransportConfigBuilder::new(url).enable_json_response();
        if let Some(token) = secrets.bearer.filter(|s| !s.is_empty()) {
            builder = builder.with_header("Authorization", format!("Bearer {token}"));
        }
        let http =
            StreamableHttpTransport::new(builder.build()).with_max_collected_body_bytes(2_000_000);
        (HostTransport::Http(http.clone()), Some(http))
    } else {
        let mut command = tokio::process::Command::new(&config.program);
        command
            .args(&config.args)
            .env_clear()
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::null())
            .kill_on_drop(true);
        // Keep runtime essentials, but never inherit provider or API credentials.
        for key in [
            "PATH",
            "SystemRoot",
            "WINDIR",
            "TEMP",
            "TMP",
            "USERPROFILE",
            "APPDATA",
            "LOCALAPPDATA",
            "HOME",
        ] {
            if let Some(value) = std::env::var_os(key) {
                command.env(key, value);
            }
        }
        command.envs(secrets.env);
        #[cfg(windows)]
        command.creation_flags(0x08000000);
        let mut child = command
            .spawn()
            .map_err(|e| format!("MCP executable could not start: {e}"))?;
        let input = child.stdin.take().ok_or("MCP stdin unavailable")?;
        let output = child.stdout.take().ok_or("MCP stdout unavailable")?;
        (
            HostTransport::Stdio(ChildTransport {
                child,
                input,
                output,
                partial: vec![],
            }),
            None,
        )
    };
    let _cleanup = HttpCleanup(http.clone());
    let mut client = Client::new(transport);
    let init = tokio::time::timeout(
        Duration::from_secs(20),
        client.initialize(ClientCapabilities::minimal()),
    )
    .await
    .map_err(|_| "MCP initialization timed out")?
    .map_err(|_| "MCP handshake failed. Check the endpoint, credentials and server protocol.")?;
    if let Some(http) = &http {
        http.set_protocol_version(Some(init.protocol_version.0.clone()));
    }
    let mut tools = vec![];
    let mut names = HashSet::new();
    if client
        .get_server_capabilities()
        .is_some_and(|c| c.tools.is_some())
    {
        let mut cursor = None;
        let mut cursors = HashSet::new();
        loop {
            let page = tokio::time::timeout(Duration::from_secs(15), client.list_tools(cursor))
                .await
                .map_err(|_| "Tool discovery timed out")?
                .map_err(|_| "MCP tool discovery failed")?;
            for tool in page.tools {
                let tool = serde_json::to_value(tool).map_err(|e| e.to_string())?;
                let name = tool["name"].as_str().ok_or("Tool has no name")?;
                if name.len() > 256 || !names.insert(name.to_string()) {
                    return Err("MCP returned an invalid or duplicate tool name".into());
                }
                safe_schema(&tool["inputSchema"], 0)?;
                tools.push(tool);
            }
            if tools.len() > 256
                || serde_json::to_vec(&tools).map_err(|e| e.to_string())?.len() > 2_000_000
            {
                return Err("MCP tool catalog exceeds supported limits".into());
            }
            cursor = page.next_cursor;
            match &cursor {
                None => break,
                Some(c) if !cursors.insert(c.clone()) || cursors.len() >= 16 => {
                    return Err("MCP returned invalid tool pagination".into())
                }
                _ => {}
            }
        }
    }
    update(&config.id, &session, |s| {
        s.state = "connected".into();
        s.tools = tools;
        s.server_version = Some(format!(
            "{} {}",
            init.server_info.name, init.server_info.version
        ));
    });
    loop {
        let mut job = tokio::select! {
            job = jobs.recv() => match job {Some(job) => job, None => break},
            _ = tokio::time::sleep(Duration::from_secs(30)) => {
                tokio::time::timeout(Duration::from_secs(10),client.ping()).await.map_err(|_|"MCP health check timed out")?.map_err(|_|"MCP server disconnected")?;
                continue;
            },
        };
        if job.reply.is_closed() {
            continue;
        }
        let result = tokio::select! {
            _ = job.reply.closed() => return Err("Call cancelled; reconnect before calling again. Remote outcome may be unknown.".into()),
            result = tokio::time::timeout(Duration::from_secs(60), client.call_tool(job.name, job.args)) => result,
        };
        match result {
            Ok(Ok(result)) => {
                let output = serde_json::to_value(result).map_err(|e| e.to_string())?;
                if output["isError"].as_bool() == Some(true) {
                    let _ = job.reply.send(Err("MCP tool reported an error. Check its arguments and server; the call was not retried.".into()));
                } else {
                    let _ = job.reply.send(Ok(output));
                }
            }
            _ => {
                let message = "MCP call failed or timed out. Outcome may be unknown; no automatic retry. Reconnect to continue.";
                let _ = job.reply.send(Err(message.into()));
                return Err(message.into());
            }
        }
    }
    Ok(())
}
