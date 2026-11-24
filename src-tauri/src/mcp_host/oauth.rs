//! Native public-client OAuth. Tokens stay in Credential Manager; webviews only
//! receive public consent URLs and progress. No authorization or tool replay.
use super::*;
use crate::AppState;
use std::sync::Arc;
use tauri::State;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

const MAX_BODY: usize = 64_000;
const SIGN_IN_SECONDS: u64 = 600;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Credential {
    pub resource: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub endpoint: Option<String>,
    pub issuer: String,
    pub token_endpoint: String,
    pub client_id: String,
    pub refresh_token: Option<String>,
    pub expires_at: Option<i64>,
    pub scopes: Vec<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OAuthStatus {
    state: String,
    attempt_id: Option<String>,
    authorization_url: Option<String>,
    issuer: Option<String>,
    scopes: Vec<String>,
    error: Option<String>,
}
impl OAuthStatus {
    fn idle() -> Self {
        Self {
            state: "idle".into(),
            attempt_id: None,
            authorization_url: None,
            issuer: None,
            scopes: vec![],
            error: None,
        }
    }
}
struct Authorization {
    run: String,
    status: OAuthStatus,
    abort: tokio::task::AbortHandle,
}
static AUTH: OnceLock<Mutex<HashMap<String, Authorization>>> = OnceLock::new();
fn authorizations() -> &'static Mutex<HashMap<String, Authorization>> {
    AUTH.get_or_init(|| Mutex::new(HashMap::new()))
}
pub(super) fn is_authorizing(id: &str) -> Result<bool, String> {
    Ok(authorizations()
        .lock()
        .map_err(|_| "Sign-in state unavailable")?
        .get(id)
        .is_some_and(|a| matches!(a.status.state.as_str(), "discovering" | "authorizing")))
}
fn progress(id: &str, run: &str, change: impl FnOnce(&mut OAuthStatus)) -> Result<(), String> {
    let mut all = authorizations()
        .lock()
        .map_err(|_| "Sign-in state unavailable")?;
    let current = all
        .get_mut(id)
        .filter(|a| a.run == run)
        .ok_or("Sign-in cancelled")?;
    change(&mut current.status);
    Ok(())
}
pub(super) fn cancel(id: &str) -> Result<(), String> {
    if let Some(auth) = authorizations()
        .lock()
        .map_err(|_| "Sign-in state unavailable")?
        .remove(id)
    {
        auth.abort.abort();
    }
    Ok(())
}

fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "Could not initialize secure sign-in".to_string())
}
fn local(url: &reqwest::Url) -> bool {
    matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"))
}
fn url(value: &str, allow_local: bool) -> Result<reqwest::Url, String> {
    let parsed = reqwest::Url::parse(value).map_err(|_| "Sign-in metadata has an invalid URL")?;
    if value.len() > 2000
        || parsed.host_str().is_none()
        || !parsed.username().is_empty()
        || parsed.password().is_some()
        || parsed.query().is_some()
        || parsed.fragment().is_some()
        || !(parsed.scheme() == "https"
            || (allow_local && local(&parsed) && parsed.scheme() == "http"))
        || (!allow_local && local(&parsed))
    {
        return Err("Sign-in requires HTTPS URLs without credentials, queries or fragments; loopback HTTP is only allowed for a local MCP server".into());
    }
    Ok(parsed)
}
fn endpoint(value: &str, issuer: &reqwest::Url) -> Result<reqwest::Url, String> {
    let candidate = url(value, local(issuer))?;
    if candidate.origin() != issuer.origin() {
        return Err("Authorization endpoints must belong to the discovered sign-in origin".into());
    }
    Ok(candidate)
}
async fn body(mut response: reqwest::Response) -> Result<Value, String> {
    if !response.status().is_success() {
        return Err(format!("Sign-in server returned HTTP {}. Check registration and permissions, then start sign-in again.", response.status().as_u16()));
    }
    if response
        .content_length()
        .is_some_and(|n| n > MAX_BODY as u64)
    {
        return Err("Sign-in response exceeds 64 KB".into());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| "Sign-in response interrupted")?
    {
        if bytes.len() + chunk.len() > MAX_BODY {
            return Err("Sign-in response exceeds 64 KB".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&bytes).map_err(|_| "Sign-in server returned invalid JSON".into())
}
async fn metadata(client: &reqwest::Client, candidates: &[reqwest::Url]) -> Result<Value, String> {
    for candidate in candidates {
        let response = client
            .get(candidate.clone())
            .send()
            .await
            .map_err(|_| "Could not reach sign-in metadata")?;
        if response.status() == reqwest::StatusCode::NOT_FOUND {
            continue;
        }
        return body(response).await;
    }
    Err("This server does not publish supported OAuth metadata. Use a bearer token or contact its publisher.".into())
}
fn well_known(base: &reqwest::Url, kind: &str, append: bool) -> reqwest::Url {
    let mut result = base.clone();
    let path = base.path().trim_end_matches('/');
    result.set_path(&if append {
        format!("{path}/.well-known/{kind}")
    } else {
        format!("/.well-known/{kind}{path}")
    });
    result
}
fn metadata_candidates(issuer: &reqwest::Url) -> Vec<reqwest::Url> {
    let mut urls = vec![
        well_known(issuer, "oauth-authorization-server", false),
        well_known(issuer, "openid-configuration", false),
    ];
    if issuer.path() != "/" {
        urls.push(well_known(issuer, "openid-configuration", true));
    }
    urls
}
fn resource_metadata_hint(header: &str) -> Option<&str> {
    // Parse only the quoted parameter form defined by RFC 9728. Never evaluate
    // header content, accept escaped URLs, or forward request credentials.
    let marker = "resource_metadata=\"";
    let (_, rest) = header.split_once(marker)?;
    let (value, _) = rest.split_once('"')?;
    (!value.contains('\\')).then_some(value)
}
struct Discovery {
    issuer: reqwest::Url,
    authorization: reqwest::Url,
    token: reqwest::Url,
    registration: Option<reqwest::Url>,
    resource: Option<String>,
}
fn parse_discovery(value: &Value, issuer: reqwest::Url) -> Result<Discovery, String> {
    let published = url(
        value["issuer"]
            .as_str()
            .ok_or("Sign-in metadata has no issuer")?,
        local(&issuer),
    )?;
    if published != issuer {
        return Err("Sign-in metadata issuer does not match the discovered issuer".into());
    }
    if !value["code_challenge_methods_supported"]
        .as_array()
        .is_some_and(|items| items.iter().any(|v| v == "S256"))
    {
        return Err("Sign-in server must advertise PKCE S256 support".into());
    }
    if value["token_endpoint_auth_methods_supported"]
        .as_array()
        .is_some_and(|items| !items.iter().any(|v| v == "none"))
    {
        return Err("This sign-in server does not support public native clients".into());
    }
    let authorization = endpoint(
        value["authorization_endpoint"]
            .as_str()
            .ok_or("Sign-in metadata has no authorization endpoint")?,
        &issuer,
    )?;
    let token = endpoint(
        value["token_endpoint"]
            .as_str()
            .ok_or("Sign-in metadata has no token endpoint")?,
        &issuer,
    )?;
    let registration = value
        .get("registration_endpoint")
        .map(|v| endpoint(v.as_str().ok_or("Invalid registration endpoint")?, &issuer))
        .transpose()?;
    Ok(Discovery {
        issuer,
        authorization,
        token,
        registration,
        resource: None,
    })
}
// A protected-resource identifier can describe the origin or an ancestor path.
// Keep the publisher's exact spelling for the OAuth resource parameter while
// separately binding credentials to the saved MCP endpoint.
fn advertised_resource(value: &str, endpoint: &reqwest::Url) -> Result<(), String> {
    let published = url(value, local(endpoint))?;
    let base = published.path().trim_end_matches('/');
    let path = endpoint.path();
    if published.origin() != endpoint.origin()
        || !(base.is_empty()
            || path == base
            || path
                .strip_prefix(base)
                .is_some_and(|tail| tail.starts_with('/')))
    {
        return Err("Protected resource identity must be the MCP origin or a parent path of the saved endpoint".into());
    }
    Ok(())
}
async fn discover(
    client: &reqwest::Client,
    resource: &reqwest::Url,
    headers: &BTreeMap<String, String>,
) -> Result<Discovery, String> {
    validate_headers(headers)?;
    let mut candidates = Vec::new();
    let mut request = client.get(resource.clone());
    for (name, value) in headers {
        request = request.header(name.as_str(), value.as_str());
    }
    let response = request
        .send()
        .await
        .map_err(|_| "Could not reach MCP server for sign-in")?;
    if response.status() == reqwest::StatusCode::UNAUTHORIZED {
        if let Some(hint) = response
            .headers()
            .get(reqwest::header::WWW_AUTHENTICATE)
            .and_then(|h| h.to_str().ok())
            .and_then(resource_metadata_hint)
        {
            let hint = url(hint, local(resource))?;
            if hint.origin() != resource.origin() {
                return Err(
                    "Protected resource metadata must belong to the MCP server origin".into(),
                );
            }
            candidates.push(hint);
        }
    }
    candidates.push(well_known(resource, "oauth-protected-resource", false));
    let mut root = resource.clone();
    root.set_path("/");
    candidates.push(well_known(&root, "oauth-protected-resource", false));
    let protected = metadata(client, &candidates).await?;
    let published = protected["resource"]
        .as_str()
        .ok_or("Protected resource metadata has no resource")?;
    advertised_resource(published, resource)?;
    let issuers = protected["authorization_servers"]
        .as_array()
        .ok_or("MCP server has no authorization servers")?;
    if issuers.is_empty() || issuers.len() > 8 {
        return Err("MCP server has an invalid authorization server list".into());
    }
    let issuer = url(
        issuers[0].as_str().ok_or("Invalid authorization server")?,
        local(resource),
    )?;
    let value = metadata(client, &metadata_candidates(&issuer)).await?;
    let mut discovery = parse_discovery(&value, issuer)?;
    discovery.resource = Some(published.into());
    Ok(discovery)
}

fn base64url(bytes: &[u8]) -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut result = String::with_capacity(bytes.len() * 4 / 3 + 3);
    for chunk in bytes.chunks(3) {
        let a = chunk[0];
        let b = chunk.get(1).copied().unwrap_or(0);
        let c = chunk.get(2).copied().unwrap_or(0);
        result.push(ALPHABET[(a >> 2) as usize] as char);
        result.push(ALPHABET[(((a & 3) << 4) | (b >> 4)) as usize] as char);
        if chunk.len() > 1 {
            result.push(ALPHABET[(((b & 15) << 2) | (c >> 6)) as usize] as char);
        }
        if chunk.len() > 2 {
            result.push(ALPHABET[(c & 63) as usize] as char);
        }
    }
    result
}
fn random() -> Result<String, String> {
    use windows::Win32::Security::Cryptography::{
        BCryptGenRandom, BCRYPT_ALG_HANDLE, BCRYPT_USE_SYSTEM_PREFERRED_RNG,
    };
    let mut bytes = [0u8; 32];
    // BCrypt fills this fixed-size owned buffer using Windows' system RNG.
    let status = unsafe {
        BCryptGenRandom(
            BCRYPT_ALG_HANDLE::default(),
            &mut bytes,
            BCRYPT_USE_SYSTEM_PREFERRED_RNG,
        )
    };
    if status.0 < 0 {
        return Err("Windows secure random generation failed".into());
    }
    Ok(base64url(&bytes))
}
fn challenge(verifier: &str) -> Result<String, String> {
    use windows::Win32::Security::Cryptography::{BCryptHash, BCRYPT_SHA256_ALG_HANDLE};
    let mut digest = [0u8; 32];
    // SHA256 pseudo-handle is provided by Windows 10+, FRIDAY's minimum OS.
    let status = unsafe {
        BCryptHash(
            BCRYPT_SHA256_ALG_HANDLE,
            None,
            verifier.as_bytes(),
            &mut digest,
        )
    };
    if status.0 < 0 {
        return Err("Windows PKCE hashing failed".into());
    }
    Ok(base64url(&digest))
}
fn scopes(value: Option<String>) -> Result<Vec<String>, String> {
    let value = value.unwrap_or_default();
    if value.len() > 1000
        || value
            .bytes()
            .any(|b| !(b == b' ' || (0x21..=0x7e).contains(&b) && b != b'"' && b != b'\\'))
    {
        return Err("Use space-separated OAuth scope names, at most 1000 characters".into());
    }
    let mut names = Vec::new();
    for name in value.split_whitespace() {
        if !names.iter().any(|s| s == name) {
            names.push(name.to_string());
        }
    }
    if names.len() > 32 {
        return Err("At most 32 sign-in scopes are supported".into());
    }
    Ok(names)
}
fn public_client_id(value: &str) -> Result<(), String> {
    if value.is_empty() || value.len() > 2000 || value.chars().any(char::is_control) {
        return Err("Enter a valid public native client ID".into());
    }
    Ok(())
}
async fn register(
    client: &reqwest::Client,
    discovery: &Discovery,
    redirect: &str,
) -> Result<String, String> {
    let endpoint = discovery.registration.as_ref().ok_or("This service needs a registered public native client ID. Enter its client ID in the sign-in options.")?;
    let response = client.post(endpoint.clone()).json(&json!({"client_name":"FRIDAY", "application_type":"native", "redirect_uris":[redirect], "grant_types":["authorization_code","refresh_token"], "response_types":["code"], "token_endpoint_auth_method":"none"})).send().await.map_err(|_| "Native client registration could not be reached")?;
    let registered = body(response).await?;
    if registered.get("client_secret").is_some()
        || registered["token_endpoint_auth_method"]
            .as_str()
            .is_some_and(|v| v != "none")
    {
        return Err(
            "Registration returned a confidential client; FRIDAY requires a public native client"
                .into(),
        );
    }
    let id = registered["client_id"]
        .as_str()
        .ok_or("Registration returned no client ID")?;
    public_client_id(id)?;
    Ok(id.into())
}
fn authorization_url(
    discovery: &Discovery,
    resource: &str,
    redirect: &str,
    client_id: &str,
    state: &str,
    verifier: &str,
    scopes: &[String],
) -> Result<String, String> {
    let mut auth = discovery.authorization.clone();
    auth.query_pairs_mut().extend_pairs([
        ("response_type", "code"),
        ("client_id", client_id),
        ("redirect_uri", redirect),
        ("resource", resource),
        ("state", state),
        ("code_challenge", &challenge(verifier)?),
        ("code_challenge_method", "S256"),
    ]);
    if !scopes.is_empty() {
        auth.query_pairs_mut()
            .append_pair("scope", &scopes.join(" "));
    }
    Ok(auth.into())
}
enum Callback {
    Ignore,
    Code(String),
    Denied,
}
fn callback(request: &str, port: u16, state: &str, issuer: &str) -> Result<Callback, String> {
    let mut lines = request.split("\r\n");
    let first = lines.next().ok_or("Invalid callback")?;
    let parts: Vec<_> = first.split(' ').collect();
    if parts.len() != 3
        || parts[0] != "GET"
        || parts[2] != "HTTP/1.1"
        || !parts[1].starts_with("/callback?")
    {
        return Ok(Callback::Ignore);
    }
    let hosts: Vec<_> = lines
        .filter_map(|line| {
            line.split_once(':')
                .filter(|(name, _)| name.eq_ignore_ascii_case("host"))
                .map(|(_, value)| value.trim())
        })
        .collect();
    if hosts != [format!("127.0.0.1:{port}").as_str()] {
        return Ok(Callback::Ignore);
    }
    let parsed = reqwest::Url::parse(&format!("http://127.0.0.1:{port}{}", parts[1]))
        .map_err(|_| "Invalid callback URL")?;
    let mut pairs = BTreeMap::new();
    for (key, value) in parsed.query_pairs() {
        if pairs.insert(key.to_string(), value.to_string()).is_some() {
            return Ok(Callback::Ignore);
        }
    }
    if pairs.get("state").map(String::as_str) != Some(state) {
        return Ok(Callback::Ignore);
    }
    if let Some(value) = pairs.get("iss") {
        let expected = url(issuer, true)?;
        if url(value, local(&expected))? != expected {
            return Err("Sign-in response came from a different issuer".into());
        }
    }
    if pairs.contains_key("error") {
        return Ok(Callback::Denied);
    }
    let code = pairs
        .get("code")
        .ok_or("Sign-in response has no authorization code")?;
    if code.is_empty() || code.len() > 8000 || code.chars().any(char::is_control) {
        return Err("Invalid authorization code".into());
    }
    Ok(Callback::Code(code.clone()))
}
async fn receive_code(listener: TcpListener, state: &str, issuer: &str) -> Result<String, String> {
    let port = listener
        .local_addr()
        .map_err(|_| "Sign-in listener unavailable")?
        .port();
    loop {
        let (mut socket, peer) = listener
            .accept()
            .await
            .map_err(|_| "Sign-in listener stopped")?;
        if !peer.ip().is_loopback() {
            continue;
        }
        let request = tokio::time::timeout(Duration::from_secs(3), async {
            let mut bytes = Vec::new();
            loop {
                let mut chunk = [0u8; 1024];
                let n = socket
                    .read(&mut chunk)
                    .await
                    .map_err(|_| "Callback read failed")?;
                if n == 0 || bytes.len() + n > 12_000 {
                    return Err("Invalid callback".to_string());
                }
                bytes.extend_from_slice(&chunk[..n]);
                if bytes.windows(4).any(|w| w == b"\r\n\r\n") {
                    break;
                }
            }
            String::from_utf8(bytes).map_err(|_| "Invalid callback encoding".to_string())
        })
        .await;
        let result = match request {
            Ok(Ok(request)) => callback(&request, port, state, issuer)?,
            _ => continue,
        };
        let (status, message) = match &result {
            Callback::Ignore => (
                "400 Bad Request",
                "This callback does not belong to the current sign-in.",
            ),
            Callback::Denied => ("200 OK", "Sign-in was declined. Return to FRIDAY."),
            Callback::Code(_) => (
                "200 OK",
                "Sign-in received. Return to FRIDAY to check completion.",
            ),
        };
        let response = format!("HTTP/1.1 {status}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nContent-Security-Policy: default-src 'none'; frame-ancestors 'none'\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n\r\n{message}", message.len());
        let _ = tokio::time::timeout(
            Duration::from_secs(2),
            socket.write_all(response.as_bytes()),
        )
        .await;
        match result {
            Callback::Ignore => {}
            Callback::Denied => {
                return Err("Sign-in was declined. No credentials were changed.".into())
            }
            Callback::Code(code) => return Ok(code),
        }
    }
}
fn token_secrets(
    value: Value,
    mut auth: Credential,
    previous_refresh: Option<String>,
) -> Result<Secrets, String> {
    let access = value["access_token"]
        .as_str()
        .ok_or("Sign-in response has no access token")?;
    if !value["token_type"]
        .as_str()
        .is_some_and(|s| s.eq_ignore_ascii_case("bearer"))
    {
        return Err("Sign-in returned an unsupported token type".into());
    }
    let refresh = value
        .get("refresh_token")
        .map(|v| {
            v.as_str()
                .filter(|s| !s.is_empty() && s.len() <= 8000 && !s.chars().any(char::is_control))
                .map(str::to_string)
                .ok_or("Invalid refresh token")
        })
        .transpose()?;
    auth.refresh_token = refresh.or(previous_refresh);
    auth.expires_at = value
        .get("expires_in")
        .map(|v| {
            let seconds = v
                .as_u64()
                .filter(|n| *n > 0 && *n <= 31_536_000)
                .ok_or("Invalid token expiry")?;
            Ok::<i64, &str>(chrono::Utc::now().timestamp() + seconds as i64)
        })
        .transpose()?;
    if let Some(granted) = value.get("scope") {
        auth.scopes = scopes(Some(
            granted.as_str().ok_or("Invalid granted scopes")?.into(),
        ))?;
    }
    let secrets = Secrets {
        bearer: Some(access.into()),
        env: BTreeMap::new(),
        headers: BTreeMap::new(),
        oauth: Some(auth),
    };
    validate_secrets(&secrets)?;
    if access.is_empty() {
        return Err("Sign-in returned an empty access token".into());
    }
    Ok(secrets)
}
fn unchanged(saved: &Saved, expected: &Stored) -> bool {
    saved
        .servers
        .iter()
        .any(|s| s.config == expected.config && s.credential == expected.credential)
}
fn persist(
    db: &Arc<Mutex<Database>>,
    expected: &Stored,
    secrets: &Secrets,
    run: Option<&str>,
) -> Result<(), String> {
    let db = db.lock().map_err(|_| "MCP storage unavailable")?;
    let mut saved = load(&db)?;
    if !unchanged(&saved, expected) {
        return Err(
            "This connection changed during sign-in. Start again for the saved endpoint.".into(),
        );
    }
    let authorizations = authorizations()
        .lock()
        .map_err(|_| "Sign-in state unavailable")?;
    if run.is_some_and(|run| {
        !authorizations
            .get(&expected.config.id)
            .is_some_and(|a| a.run == run)
    }) {
        return Err("Sign-in cancelled".into());
    }
    let next_id = uuid::Uuid::new_v4().to_string();
    credential(&next_id)?
        .set_password(
            &serde_json::to_string(secrets).map_err(|_| "Could not encode sign-in credentials")?,
        )
        .map_err(|_| "Could not save sign-in in Windows Credential Manager")?;
    let entry = saved
        .servers
        .iter_mut()
        .find(|s| s.config.id == expected.config.id)
        .ok_or("Connection was removed")?;
    entry.credential = Some(next_id.clone());
    saved.revision += 1;
    let encoded = serde_json::to_string(&saved).map_err(|_| "Could not encode MCP connections")?;
    if let Err(error) = db.save_setting(KEY, &encoded) {
        let _ = credential(&next_id).and_then(|e| {
            e.delete_credential()
                .map_err(|_| "Credential cleanup failed".into())
        });
        return Err(error.to_string());
    }
    if let Some(previous) = &expected.credential {
        let _ = credential(previous).and_then(|e| {
            e.delete_credential()
                .map_err(|_| "Credential cleanup failed".into())
        });
    }
    Ok(())
}
async fn flow(
    stored: Stored,
    client_id: Option<String>,
    requested_scopes: Vec<String>,
    run: String,
    db: Arc<Mutex<Database>>,
) -> Result<(), String> {
    let resource = url(&stored.config.url, true)?;
    let http = client()?;
    let previous = read_secrets(&stored.credential)?;
    let discovery = discover(&http, &resource, &previous.headers).await?;
    let advertised = discovery
        .resource
        .as_deref()
        .ok_or("Sign-in discovery has no resource identity")?;
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|_| "Could not open the private sign-in callback")?;
    let redirect = format!(
        "http://127.0.0.1:{}/callback",
        listener
            .local_addr()
            .map_err(|_| "Sign-in listener unavailable")?
            .port()
    );
    let client_id = match client_id {
        Some(id) => id,
        None => register(&http, &discovery, &redirect).await?,
    };
    let verifier = random()?;
    let state = random()?;
    let authorization = authorization_url(
        &discovery,
        advertised,
        &redirect,
        &client_id,
        &state,
        &verifier,
        &requested_scopes,
    )?;
    progress(&stored.config.id, &run, |s| {
        s.state = "authorizing".into();
        s.issuer = Some(discovery.issuer.to_string());
        s.scopes = requested_scopes.clone();
        s.authorization_url = Some(authorization);
    })?;
    let code = receive_code(listener, &state, discovery.issuer.as_str()).await?;
    progress(&stored.config.id, &run, |s| {
        s.authorization_url = None;
    })?;
    let response = http.post(discovery.token.clone()).form(&[("grant_type", "authorization_code"), ("client_id", client_id.as_str()), ("redirect_uri", redirect.as_str()), ("code", code.as_str()), ("code_verifier", verifier.as_str()), ("resource", advertised)]).send().await.map_err(|_| "Token exchange could not be completed. Start sign-in again; no automatic retry was attempted.")?;
    let auth = Credential {
        resource: advertised.into(),
        endpoint: Some(resource.to_string()),
        issuer: discovery.issuer.to_string(),
        token_endpoint: discovery.token.to_string(),
        client_id,
        refresh_token: None,
        expires_at: None,
        scopes: requested_scopes,
    };
    let mut secrets = token_secrets(body(response).await?, auth, None)?;
    secrets.headers = previous.headers;
    validate_secrets(&secrets)?;
    persist(&db, &stored, &secrets, Some(&run))?;
    progress(&stored.config.id, &run, |s| {
        s.state = "authorized".into();
        s.scopes = secrets
            .oauth
            .as_ref()
            .map(|a| a.scopes.clone())
            .unwrap_or_default();
        s.authorization_url = None;
    })?;
    Ok(())
}
pub(super) async fn connection_secrets(
    stored: &Stored,
    db: &Arc<Mutex<Database>>,
) -> Result<Secrets, String> {
    let mut secrets = read_secrets(&stored.credential)?;
    let Some(auth) = secrets.oauth.take() else {
        return Ok(secrets);
    };
    validate_destination(&auth, &stored.config)?;
    if !auth
        .expires_at
        .is_some_and(|expires| expires <= chrono::Utc::now().timestamp() + 60)
    {
        secrets.oauth = Some(auth);
        return Ok(secrets);
    }
    let mut updated = refresh_credentials(auth).await?;
    updated.headers = secrets.headers;
    validate_secrets(&updated)?;
    persist(db, stored, &updated, None)?;
    Ok(updated)
}
async fn refresh_credentials(auth: Credential) -> Result<Secrets, String> {
    let refresh = auth
        .refresh_token
        .clone()
        .ok_or("Sign-in expired. Sign in again before connecting.")?;
    let issuer = url(&auth.issuer, local(&url(&auth.resource, true)?))?;
    let token = endpoint(&auth.token_endpoint, &issuer)?;
    let response = client()?
        .post(token)
        .form(&[
            ("grant_type", "refresh_token"),
            ("client_id", auth.client_id.as_str()),
            ("refresh_token", refresh.as_str()),
            ("resource", auth.resource.as_str()),
        ])
        .send()
        .await
        .map_err(|_| {
            "Sign-in refresh failed. No automatic retry was attempted; sign in again if needed."
        })?;
    token_secrets(body(response).await?, auth, Some(refresh))
}
pub(super) fn validate_destination(auth: &Credential, config: &Config) -> Result<(), String> {
    let expected = auth.endpoint.as_deref().unwrap_or(&auth.resource);
    let destination = url(&config.url, true)?;
    if config.transport != "http" || url(expected, true)? != destination {
        return Err("Saved sign-in belongs to another MCP endpoint. Replace credentials or sign out before changing it.".into());
    }
    advertised_resource(&auth.resource, &destination)?;
    Ok(())
}

#[tauri::command]
pub async fn mcp_oauth_start(
    id: String,
    attempt_id: String,
    client_id: Option<String>,
    scopes: Option<String>,
    state: State<'_, AppState>,
) -> Result<OAuthStatus, String> {
    uuid::Uuid::parse_str(&attempt_id).map_err(|_| "Sign-in attempt must have a valid UUID")?;
    let client_id = client_id
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    if let Some(id) = &client_id {
        public_client_id(id)?;
    }
    let requested_scopes = self::scopes(scopes)?;
    let db = state.agent.db.clone();
    // Connect/save take this same lock before checking AUTH. Keep it through
    // registration so they cannot publish a connection in the intervening gap.
    let locked = db.lock().map_err(|_| "MCP storage unavailable")?;
    let stored = {
        let saved = load(&locked)?;
        let stored = saved
            .servers
            .into_iter()
            .find(|s| s.config.id == id)
            .ok_or("Save the MCP connection before signing in")?;
        validate(&stored.config)?;
        if stored.config.transport != "http" {
            return Err("OAuth sign-in is only available for remote HTTP connections".into());
        }
        if live()
            .lock()
            .map_err(|_| "MCP connection state unavailable")?
            .get(&id)
            .is_some_and(|s| matches!(s.status.state.as_str(), "connected" | "connecting"))
        {
            return Err("Disconnect before signing in".into());
        }
        stored
    };
    let mut auth = authorizations()
        .lock()
        .map_err(|_| "Sign-in state unavailable")?;
    if auth
        .get(&id)
        .is_some_and(|s| matches!(s.status.state.as_str(), "discovering" | "authorizing"))
    {
        return Err("A sign-in is already in progress for this connection".into());
    }
    let run = attempt_id;
    let worker_run = run.clone();
    let worker_id = id.clone();
    let worker_db = db.clone();
    let (start, ready) = oneshot::channel();
    let worker = tokio::spawn(async move {
        if ready.await.is_err() {
            return;
        }
        let result = tokio::time::timeout(
            Duration::from_secs(SIGN_IN_SECONDS),
            flow(
                stored,
                client_id,
                requested_scopes,
                worker_run.clone(),
                worker_db,
            ),
        )
        .await
        .unwrap_or_else(|_| Err("Sign-in timed out after ten minutes. Start again.".into()));
        if let Err(error) = result {
            let _ = progress(&worker_id, &worker_run, |s| {
                s.state = "error".into();
                s.authorization_url = None;
                s.error = Some(error);
            });
        }
    });
    let mut status = OAuthStatus::idle();
    status.state = "discovering".into();
    status.attempt_id = Some(run.clone());
    if let Some(previous) = auth.insert(
        id,
        Authorization {
            run,
            status: status.clone(),
            abort: worker.abort_handle(),
        },
    ) {
        previous.abort.abort();
    }
    drop(auth);
    drop(locked);
    let _ = start.send(());
    Ok(status)
}
#[tauri::command]
pub fn mcp_oauth_status(id: String, state: State<'_, AppState>) -> Result<OAuthStatus, String> {
    let db = state
        .agent
        .db
        .lock()
        .map_err(|_| "MCP storage unavailable")?;
    let saved = load(&db)?;
    let stored = saved
        .servers
        .iter()
        .find(|s| s.config.id == id)
        .ok_or("MCP connection no longer exists")?;
    if let Some(auth) = authorizations()
        .lock()
        .map_err(|_| "Sign-in state unavailable")?
        .get(&id)
    {
        if auth.status.state != "authorized" {
            return Ok(auth.status.clone());
        }
    }
    let mut status = OAuthStatus::idle();
    if let Some(auth) = read_secrets(&stored.credential)?.oauth {
        status.state = "authorized".into();
        status.issuer = Some(auth.issuer);
        status.scopes = auth.scopes;
    }
    Ok(status)
}
#[tauri::command]
pub fn mcp_oauth_cancel(id: String, attempt_id: String) -> Result<(), String> {
    let mut all = authorizations()
        .lock()
        .map_err(|_| "Sign-in state unavailable")?;
    if all.get(&id).is_some_and(|auth| auth.run == attempt_id) {
        if let Some(auth) = all.remove(&id) {
            auth.abort.abort();
        }
    }
    Ok(())
}
#[tauri::command]
pub fn mcp_oauth_open(id: String, attempt_id: String, app: tauri::AppHandle) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let all = authorizations()
        .lock()
        .map_err(|_| "Sign-in state unavailable")?;
    let auth = all
        .get(&id)
        .filter(|a| a.run == attempt_id && a.status.state == "authorizing")
        .ok_or("This sign-in attempt is no longer ready to open")?;
    let target = auth
        .status
        .authorization_url
        .as_ref()
        .ok_or("The sign-in page is not ready")?;
    app.opener()
        .open_url(target.clone(), None::<&str>)
        .map_err(|_| "Could not open the sign-in page in your default browser".to_string())
}
#[tauri::command]
pub fn mcp_oauth_signout(
    id: String,
    revision: u64,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let db = state
        .agent
        .db
        .lock()
        .map_err(|_| "MCP storage unavailable")?;
    let mut saved = load(&db)?;
    if saved.revision != revision {
        return Err("Connections changed. Reload before signing out.".into());
    }
    cancel(&id)?;
    let entry = saved
        .servers
        .iter_mut()
        .find(|s| s.config.id == id)
        .ok_or("MCP connection no longer exists")?;
    let previous = entry.credential.take();
    saved.revision += 1;
    db.save_setting(
        KEY,
        &serde_json::to_string(&saved).map_err(|_| "Could not encode MCP connections")?,
    )
    .map_err(|e| e.to_string())?;
    mcp_disconnect(id)?;
    if let Some(previous) = previous {
        credential(&previous)?.delete_credential().map_err(|_| {
            "Signed out locally, but Windows could not remove the old credential entry"
        })?;
    }
    commands::snapshot(saved)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn mcp_oauth_pkce_rfc7636_vector_and_randomness() {
        assert_eq!(
            challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk").unwrap(),
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        );
        let a = random().unwrap();
        let b = random().unwrap();
        assert_eq!(a.len(), 43);
        assert_ne!(a, b);
        assert!(!a.contains('='));
    }
    #[test]
    fn mcp_oauth_discovery_rejects_issuer_endpoint_and_pkce_mismatch() {
        let issuer = url("https://auth.example/tenant", false).unwrap();
        let valid = json!({"issuer":"https://auth.example/tenant", "authorization_endpoint":"https://auth.example/authorize", "token_endpoint":"https://auth.example/token", "code_challenge_methods_supported":["S256"],"token_endpoint_auth_methods_supported":["none"]});
        assert!(parse_discovery(&valid, issuer.clone()).is_ok());
        for (field, value) in [
            ("issuer", json!("https://other.example")),
            ("token_endpoint", json!("https://other.example/token")),
            ("code_challenge_methods_supported", json!(["plain"])),
            (
                "token_endpoint_auth_methods_supported",
                json!(["client_secret_basic"]),
            ),
        ] {
            let mut invalid = valid.clone();
            invalid[field] = value;
            assert!(parse_discovery(&invalid, issuer.clone()).is_err());
        }
        assert_eq!(
            metadata_candidates(&issuer)
                .iter()
                .map(|u| u.as_str())
                .collect::<Vec<_>>(),
            vec![
                "https://auth.example/.well-known/oauth-authorization-server/tenant",
                "https://auth.example/.well-known/openid-configuration/tenant",
                "https://auth.example/tenant/.well-known/openid-configuration"
            ]
        );
        for bad in [
            "http://remote.example/token",
            "https://user:pass@auth.example/token",
            "https://auth.example/token?key=x",
            "http://127.0.0.1:123/token",
            "https://127.0.0.1/token",
        ] {
            assert!(url(bad, false).is_err());
        }
    }
    #[test]
    fn mcp_oauth_callback_binds_host_state_issuer_and_rejects_duplicates() {
        let request =
            |query: &str| format!("GET /callback?{query} HTTP/1.1\r\nHost: 127.0.0.1:4567\r\n\r\n");
        assert!(
            matches!(callback(&request("state=expected&code=123"),4567,"expected","https://auth.example/"), Ok(Callback::Code(c)) if c == "123")
        );
        for query in [
            "state=wrong&code=123",
            "state=expected&state=expected&code=123",
            "state=expected&code=123&code=456",
        ] {
            assert!(matches!(
                callback(&request(query), 4567, "expected", "https://auth.example/"),
                Ok(Callback::Ignore)
            ));
        }
        assert!(matches!(
            callback(
                &request("state=expected&error=access_denied"),
                4567,
                "expected",
                "https://auth.example/"
            ),
            Ok(Callback::Denied)
        ));
        assert!(callback(
            &request("state=expected&code=123&iss=https%3A%2F%2Fother.example"),
            4567,
            "expected",
            "https://auth.example/"
        )
        .is_err());
        assert!(matches!(
            callback(
                &request("state=expected&code=123")
                    .replace("Host: 127.0.0.1", "Host: evil.example"),
                4567,
                "expected",
                "https://auth.example/"
            ),
            Ok(Callback::Ignore)
        ));
    }
    fn auth() -> Credential {
        Credential {
            resource: "https://mcp.example/mcp".into(),
            endpoint: None,
            issuer: "https://auth.example/".into(),
            token_endpoint: "https://auth.example/token".into(),
            client_id: "client".into(),
            refresh_token: None,
            expires_at: None,
            scopes: vec![],
        }
    }
    #[test]
    fn mcp_oauth_token_rotation_and_bounds() {
        let old = Some("old-refresh".into());
        let renewed = token_secrets(json!({"access_token":"new-access","token_type":"Bearer","expires_in":3600,"scope":"read write","refresh_token":"rotated"}),auth(),old.clone()).unwrap();
        let data = renewed.oauth.unwrap();
        assert_eq!(data.refresh_token.as_deref(), Some("rotated"));
        assert_eq!(data.scopes, vec!["read", "write"]);
        assert!(data.expires_at.unwrap() > chrono::Utc::now().timestamp());
        assert_eq!(
            token_secrets(
                json!({"access_token":"new","token_type":"bearer"}),
                auth(),
                old
            )
            .unwrap()
            .oauth
            .unwrap()
            .refresh_token
            .as_deref(),
            Some("old-refresh")
        );
        for bad in [
            json!({"access_token":"","token_type":"Bearer"}),
            json!({"access_token":"secret\nheader","token_type":"Bearer"}),
            json!({"access_token":"valid","token_type":"MAC"}),
            json!({"access_token":"valid","token_type":"Bearer","expires_in":0}),
        ] {
            assert!(token_secrets(bad, auth(), None).is_err());
        }
    }
    #[test]
    fn mcp_oauth_authorization_is_bound_to_resource_and_pkce() {
        let d = Discovery {
            issuer: url("https://auth.example/", false).unwrap(),
            authorization: url("https://auth.example/authorize", false).unwrap(),
            token: url("https://auth.example/token", false).unwrap(),
            registration: None,
            resource: None,
        };
        let built = reqwest::Url::parse(
            &authorization_url(
                &d,
                "https://mcp.example/mcp",
                "http://127.0.0.1:123/callback",
                "client",
                "state",
                "verifier",
                &["read".into()],
            )
            .unwrap(),
        )
        .unwrap();
        let pairs: BTreeMap<_, _> = built.query_pairs().collect();
        assert_eq!(pairs["resource"], "https://mcp.example/mcp");
        assert_eq!(pairs["code_challenge_method"], "S256");
        assert_eq!(pairs["scope"], "read");
        assert!(!pairs.contains_key("code_verifier"));
    }
    #[test]
    fn mcp_oauth_credentials_cannot_follow_endpoint_edits_or_inflight_replacement() {
        let config = Config {
            id: "test".into(),
            name: "Test".into(),
            transport: "http".into(),
            url: "https://mcp.example/mcp".into(),
            program: String::new(),
            args: vec![],
            source: String::new(),
            version: String::new(),
        };
        assert!(validate_destination(&auth(), &config).is_ok());
        let mut changed = config.clone();
        changed.url = "https://mcp.example/another".into();
        assert!(validate_destination(&auth(), &changed).is_err());
        changed = config.clone();
        changed.transport = "stdio".into();
        assert!(validate_destination(&auth(), &changed).is_err());
        let expected = Stored {
            config: config.clone(),
            credential: Some("old".into()),
        };
        let mut saved = Saved {
            revision: 8,
            servers: vec![expected.clone()],
        };
        assert!(unchanged(&saved, &expected));
        saved.servers[0].credential = Some("replacement".into());
        assert!(!unchanged(&saved, &expected));
        saved.servers[0] = expected.clone();
        saved.servers[0].config = changed;
        assert!(!unchanged(&saved, &expected));
        saved.servers.clear();
        assert!(!unchanged(&saved, &expected));
    }
    #[tokio::test]
    async fn mcp_oauth_cancel_is_owned_by_attempt_not_observing_window() {
        let id = format!("attempt-test-{}", uuid::Uuid::new_v4());
        let run = uuid::Uuid::new_v4().to_string();
        let worker = tokio::spawn(std::future::pending::<()>());
        let mut status = OAuthStatus::idle();
        status.state = "authorizing".into();
        status.attempt_id = Some(run.clone());
        authorizations().lock().unwrap().insert(
            id.clone(),
            Authorization {
                run: run.clone(),
                status,
                abort: worker.abort_handle(),
            },
        );
        mcp_oauth_cancel(id.clone(), uuid::Uuid::new_v4().to_string()).unwrap();
        assert!(is_authorizing(&id).unwrap());
        assert!(progress(&id, "old-attempt", |s| s.state = "authorized".into()).is_err());
        assert_eq!(
            authorizations()
                .lock()
                .unwrap()
                .get(&id)
                .unwrap()
                .status
                .attempt_id
                .as_deref(),
            Some(run.as_str())
        );
        mcp_oauth_cancel(id.clone(), run).unwrap();
        assert!(!is_authorizing(&id).unwrap());
        assert!(worker.await.unwrap_err().is_cancelled());
    }
    async fn request(socket: &mut tokio::net::TcpStream) -> String {
        let mut bytes = Vec::new();
        let (header_end, length) = loop {
            let mut chunk = [0; 4096];
            let n = socket.read(&mut chunk).await.unwrap();
            assert!(n > 0);
            bytes.extend_from_slice(&chunk[..n]);
            if let Some(end) = bytes.windows(4).position(|p| p == b"\r\n\r\n") {
                let headers = String::from_utf8_lossy(&bytes[..end]);
                let length = headers
                    .lines()
                    .find_map(|line| {
                        line.split_once(':')
                            .filter(|(name, _)| name.eq_ignore_ascii_case("content-length"))
                            .map(|(_, n)| n.trim().parse::<usize>().unwrap())
                    })
                    .unwrap_or(0);
                break (end + 4, length);
            }
        };
        while bytes.len() < header_end + length {
            let mut chunk = [0; 4096];
            let n = socket.read(&mut chunk).await.unwrap();
            assert!(n > 0);
            bytes.extend_from_slice(&chunk[..n]);
        }
        String::from_utf8(bytes).unwrap()
    }
    async fn respond(socket: &mut tokio::net::TcpStream, status: &str, extra: &str, value: Value) {
        let body = value.to_string();
        socket.write_all(format!("HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n{extra}\r\n{body}",body.len()).as_bytes()).await.unwrap();
    }
    #[tokio::test]
    async fn mcp_oauth_real_http_discovery_and_refresh_bind_resource_without_secrets_in_metadata() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let base = format!("http://{address}");
        let server_base = base.clone();
        let worker = tokio::spawn(async move {
            let mut recorded = Vec::new();
            for _ in 0..4 {
                let (mut socket, _) = listener.accept().await.unwrap();
                let input = request(&mut socket).await;
                let path = input.split(' ').nth(1).unwrap();
                match path {
                    "/mcp" => respond(&mut socket,"401 Unauthorized",&format!("WWW-Authenticate: Bearer resource_metadata=\"{server_base}/resource\"\r\n"),json!({})).await,
                    "/resource" => respond(&mut socket,"200 OK","",json!({"resource":server_base,"authorization_servers":[server_base]})).await,
                    "/.well-known/oauth-authorization-server" => respond(&mut socket,"200 OK","",json!({"issuer":server_base,"authorization_endpoint":format!("{server_base}/authorize"),"token_endpoint":format!("{server_base}/token"),"code_challenge_methods_supported":["S256"]})).await,
                    "/token" => respond(&mut socket,"200 OK","",json!({"access_token":"refreshed-access","refresh_token":"rotated-refresh","token_type":"Bearer","expires_in":3600})).await,
                    _ => panic!("unexpected fixture request"),
                }
                recorded.push(input);
            }
            recorded
        });
        let resource = url(&format!("{base}/mcp"), true).unwrap();
        let discovery = discover(&client().unwrap(), &resource, &BTreeMap::new())
            .await
            .unwrap();
        assert_eq!(discovery.resource.as_deref(), Some(base.as_str()));
        let authorization = reqwest::Url::parse(
            &authorization_url(
                &discovery,
                discovery.resource.as_deref().unwrap(),
                "http://127.0.0.1:123/callback",
                "public-client",
                "state",
                "verifier",
                &[],
            )
            .unwrap(),
        )
        .unwrap();
        assert_eq!(
            authorization
                .query_pairs()
                .find(|(key, _)| key == "resource")
                .unwrap()
                .1,
            base
        );
        let data = Credential {
            resource: discovery.resource.clone().unwrap(),
            endpoint: Some(resource.to_string()),
            issuer: discovery.issuer.to_string(),
            token_endpoint: discovery.token.to_string(),
            client_id: "public-client".into(),
            refresh_token: Some("original-refresh".into()),
            expires_at: Some(1),
            scopes: vec!["read".into()],
        };
        let refreshed = refresh_credentials(data).await.unwrap();
        assert_eq!(refreshed.bearer.as_deref(), Some("refreshed-access"));
        assert_eq!(
            refreshed.oauth.unwrap().refresh_token.as_deref(),
            Some("rotated-refresh")
        );
        let requests = worker.await.unwrap();
        assert!(requests[..3].iter().all(
            |r| !r.contains("original-refresh") && !r.to_lowercase().contains("authorization:")
        ));
        let form = requests[3].split_once("\r\n\r\n").unwrap().1;
        let parsed = reqwest::Url::parse(&format!("http://unused/?{form}")).unwrap();
        let pairs: BTreeMap<_, _> = parsed.query_pairs().collect();
        assert_eq!(pairs["resource"], base);
        assert_eq!(pairs["refresh_token"], "original-refresh");
        assert_eq!(pairs["client_id"], "public-client");
    }
    #[test]
    fn mcp_oauth_origin_and_ancestor_resources_keep_exact_endpoint_ownership() {
        let endpoint = url("https://mcp.example/services/team/mcp", false).unwrap();
        for resource in [
            "https://mcp.example",
            "https://mcp.example/",
            "https://mcp.example/services",
            "https://mcp.example/services/",
            "https://mcp.example/services/team",
            "https://mcp.example/services/team/mcp",
        ] {
            assert!(
                advertised_resource(resource, &endpoint).is_ok(),
                "{resource}"
            );
            let mut credential = auth();
            credential.resource = resource.into();
            credential.endpoint = Some(endpoint.to_string());
            let mut destination = super::super::tests::config();
            destination.url = endpoint.to_string();
            assert!(validate_destination(&credential, &destination).is_ok());
            destination.url = "https://mcp.example/services/team/another".into();
            assert!(validate_destination(&credential, &destination).is_err());
        }
        for resource in [
            "https://other.example",
            "https://mcp.example/service",
            "https://mcp.example/services/team/mcp/child",
            "https://mcp.example/services/other",
            "https://mcp.example/services?key=x",
            "https://mcp.example/services#fragment",
            "https://user:pass@mcp.example/services",
        ] {
            assert!(
                advertised_resource(resource, &endpoint).is_err(),
                "{resource}"
            );
        }
    }
    #[tokio::test]
    async fn mcp_oauth_token_redirect_is_not_followed_or_leaked_in_errors() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let worker = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let input = request(&mut socket).await;
            assert!(input.contains("private-refresh"));
            respond(
                &mut socket,
                "302 Found",
                "Location: https://unexpected.example/steal\r\n",
                json!({"secret":"private-refresh"}),
            )
            .await;
        });
        let data = Credential {
            resource: format!("http://{address}/mcp"),
            endpoint: None,
            issuer: format!("http://{address}/"),
            token_endpoint: format!("http://{address}/token"),
            client_id: "client".into(),
            refresh_token: Some("private-refresh".into()),
            expires_at: Some(1),
            scopes: vec![],
        };
        let error = refresh_credentials(data).await.err().unwrap();
        assert!(error.contains("HTTP 302"));
        assert!(!error.contains("private-refresh"));
        assert!(!error.contains("unexpected.example"));
        worker.await.unwrap();
    }
    #[tokio::test]
    async fn mcp_oauth_loopback_ignores_foreign_callback_before_own_code() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let receiver = tokio::spawn(receive_code(listener, "expected", "https://auth.example/"));
        for (state, code) in [("wrong", "bad"), ("expected", "good")] {
            let mut socket = tokio::net::TcpStream::connect(address).await.unwrap();
            socket.write_all(format!("GET /callback?state={state}&code={code} HTTP/1.1\r\nHost: {address}\r\n\r\n").as_bytes()).await.unwrap();
            let mut output = String::new();
            socket.read_to_string(&mut output).await.unwrap();
            assert!(output.contains("Cache-Control: no-store"));
        }
        assert_eq!(receiver.await.unwrap().unwrap(), "good");
    }
}
