//! Bounded public website checks with project-owned reports and saved schedules.
//! No cookies, credentials, form submissions, JavaScript or automatic repairs.
use crate::{
    memory::db::{Database, DbAutomation},
    AppState,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, HashSet},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tauri::State;

const MAX_LINKS: usize = 11;
const MAX_HTML: usize = 1_000_000;
static CONTROL: Mutex<()> = Mutex::new(());

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Check {
    url: String,
    final_url: String,
    status: Option<u16>,
    elapsed_ms: u64,
    error: Option<String>,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Form {
    action: String,
    method: String,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Issue {
    key: String,
    message: String,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Report {
    id: String,
    url: String,
    checked_at: String,
    duration_ms: u64,
    title: String,
    has_viewport: bool,
    checks: Vec<Check>,
    forms: Vec<Form>,
    issues: Vec<Issue>,
    limited: bool,
    previous_id: Option<String>,
    new_issues: Vec<String>,
    resolved_issues: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    has_description: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    has_language: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    has_h1: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    images_missing_alt: Option<u32>,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Stored {
    version: u8,
    revision: u64,
    url: Option<String>,
    reports: Vec<Report>,
}
impl Default for Stored {
    fn default() -> Self {
        Self {
            version: 1,
            revision: 0,
            url: None,
            reports: vec![],
        }
    }
}
fn key(project_id: &str) -> String {
    format!("website_caretaker_v1/{project_id}")
}
fn project(db: &Database, project_id: &str) -> Result<Value, String> {
    if project_id.is_empty() || project_id.len() > 200 {
        return Err("Choose a saved project".into());
    }
    db.workspace_snapshot()
        .map_err(|e| e.to_string())?
        .projects
        .into_iter()
        .find(|p| p["id"].as_str() == Some(project_id))
        .ok_or("The project no longer exists".into())
}
fn website(raw: &str) -> Result<reqwest::Url, String> {
    let url = reqwest::Url::parse(raw).map_err(|_| "Enter an HTTP or HTTPS website URL")?;
    if raw.len() > 2000
        || !["http", "https"].contains(&url.scheme())
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err(
            "Use an HTTP or HTTPS URL without credentials, query parameters or a fragment".into(),
        );
    }
    Ok(url)
}
fn load(db: &Database, project_id: &str) -> Result<Stored, String> {
    project(db, project_id)?;
    let value = db
        .get_setting(&key(project_id))
        .map_err(|e| e.to_string())?;
    let stored: Stored = value
        .map(|value| {
            serde_json::from_str(&value).map_err(|_| {
                "Saved website reports could not be read; the original data was retained"
            })
        })
        .transpose()?
        .unwrap_or_default();
    if stored.version != 1
        || stored.reports.len() > 20
        || stored
            .reports
            .iter()
            .any(|r| r.checks.len() > 12 || r.forms.len() > 32 || r.issues.len() > 64)
    {
        return Err("Saved website reports have an unsupported format".into());
    }
    if let Some(url) = &stored.url {
        website(url)?;
    }
    Ok(stored)
}
fn schedule(db: &Database, project_id: &str) -> Result<Option<DbAutomation>, String> {
    Ok(db
        .get_automations()
        .map_err(|e| e.to_string())?
        .into_iter()
        .find(|a| {
            a.action_tool == "website.caretaker"
                && serde_json::from_str::<Value>(&a.action_args)
                    .ok()
                    .is_some_and(|args| args["projectId"].as_str() == Some(project_id))
        }))
}
fn snapshot(db: &Database, project_id: &str) -> Result<Value, String> {
    let stored = load(db, project_id)?;
    let schedule = schedule(db, project_id)?.map(|a| json!({"id":a.id,"enabled":a.enabled,"time":a.schedule.as_ref().and_then(|s|s["time"].as_str()),"kind":a.schedule.as_ref().and_then(|s|s["kind"].as_str()),"timezone":a.timezone,"nextRun":a.next_run,"lastResult":a.last_result}));
    Ok(
        json!({"revision":stored.revision,"url":stored.url,"reports":stored.reports,"schedule":schedule}),
    )
}
fn save(db: &Database, project_id: &str, stored: &Stored) -> Result<(), String> {
    let value = serde_json::to_string(stored).map_err(|_| "Could not encode website reports")?;
    if value.len() > 2_000_000 {
        return Err("Website report history exceeds 2 MB".into());
    }
    db.save_setting(&key(project_id), &value)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn caretaker_load(project_id: String, state: State<'_, AppState>) -> Result<Value, String> {
    snapshot(
        &*state
            .agent
            .db
            .lock()
            .map_err(|_| "Project storage unavailable")?,
        &project_id,
    )
}
#[tauri::command]
pub fn caretaker_save(
    project_id: String,
    url: String,
    revision: u64,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let _control = CONTROL.lock().map_err(|_| "Website settings unavailable")?;
    let db = state
        .agent
        .db
        .lock()
        .map_err(|_| "Project storage unavailable")?;
    let mut stored = load(&db, &project_id)?;
    if stored.revision != revision {
        return Err("Website reports changed. Reload before saving.".into());
    }
    let url = website(url.trim())?.to_string();
    if stored.url.as_deref() != Some(&url) && schedule(&db, &project_id)?.is_some_and(|s| s.enabled)
    {
        return Err("Pause this website's schedule before changing its URL".into());
    }
    stored.url = Some(url);
    stored.revision += 1;
    save(&db, &project_id, &stored)?;
    snapshot(&db, &project_id)
}
#[tauri::command]
pub fn caretaker_schedule(
    project_id: String,
    revision: u64,
    kind: String,
    time: String,
    timezone: String,
    enabled: bool,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    configure_schedule(
        &state.agent.db,
        &state.scheduler,
        &project_id,
        revision,
        kind,
        time,
        timezone,
        enabled,
    )
}
fn configure_schedule(
    db: &Arc<Mutex<Database>>,
    scheduler: &crate::scheduler::SchedulerManager,
    project_id: &str,
    revision: u64,
    kind: String,
    time: String,
    timezone: String,
    enabled: bool,
) -> Result<Value, String> {
    let _control = CONTROL.lock().map_err(|_| "Website settings unavailable")?;
    let (stored, existing, name) = {
        let db = db.lock().map_err(|_| "Project storage unavailable")?;
        let stored = load(&db, &project_id)?;
        if stored.revision != revision {
            return Err("Website reports changed. Reload before changing its schedule.".into());
        }
        let project = project(&db, &project_id)?;
        (
            stored,
            schedule(&db, &project_id)?,
            project["name"]
                .as_str()
                .unwrap_or("Project")
                .chars()
                .take(100)
                .collect::<String>(),
        )
    };
    let previous = existing.clone();
    let mut changed: Option<DbAutomation> = None;
    let result = (|| {
        if !enabled {
            if let Some(existing) = existing.as_ref().filter(|s| s.enabled) {
                changed = Some(scheduler.toggle_from_snapshot(existing)?);
            }
        } else {
            if !["daily", "weekdays"].contains(&kind.as_str()) {
                return Err("Choose daily or weekdays".into());
            }
            let url = stored
                .url
                .as_ref()
                .ok_or("Save a website before scheduling checks")?;
            let schedule = crate::scheduler::schedules::ReminderSchedule {
                kind,
                time,
                date: None,
            };
            let action = scheduler.save_reminder_from_snapshot(
                existing.as_ref(),
                format!("Website caretaker · {name}"),
                schedule,
                Some(timezone),
                "website.caretaker".into(),
                json!({"projectId":project_id,"expectedUrl":url}).to_string(),
            )?;
            // Keep each exact committed receipt before another mutation can
            // fail. A later reread could instead capture someone else's edit.
            changed = Some(action.clone());
            if !action.enabled {
                changed = Some(scheduler.toggle_from_snapshot(&action)?);
            }
        }
        let locked = db.lock().map_err(|_| "Project storage unavailable")?;
        let mut latest = load(&locked, project_id)?;
        if latest.revision != stored.revision || latest.url != stored.url {
            return Err(
                "The project website changed while scheduling; reload before trying again".into(),
            );
        }
        latest.revision += 1;
        save(&locked, project_id, &latest)?;
        snapshot(&locked, project_id)
    })();
    if let Err(error) = result {
        let Some(receipt) = changed else {
            return Err(error);
        };
        // Settings and report commits share CONTROL. If another subsystem
        // removes the project or storage fails, restore only our exact receipt.
        // A newer edit, toggle, admission or result must remain untouched.
        let locked = db
            .lock()
            .map_err(|_| "Schedule failed and rollback storage is unavailable")?;
        let rollback = if let Some(previous) = previous {
            locked.restore_automation(&previous, &receipt)
        } else {
            locked.delete_automation_if_unchanged(&receipt)
        };
        rollback.map_err(|rollback| {
            format!("{error}; the previous schedule could not be restored: {rollback}")
        })?;
        return Err(error);
    }
    result
}

pub(crate) fn validate_args(args: &Value) -> Result<(&str, &str), String> {
    let object = args
        .as_object()
        .ok_or("Website caretaker arguments must be an object")?;
    if object.len() != 2 {
        return Err("Website caretaker needs only projectId and expectedUrl".into());
    }
    let id = args["projectId"]
        .as_str()
        .filter(|id| !id.is_empty() && id.len() <= 200)
        .ok_or("Choose a project for website checks")?;
    let url = args["expectedUrl"]
        .as_str()
        .ok_or("A saved website URL is required")?;
    website(url)?;
    Ok((id, url))
}
pub(crate) async fn execute(args: &Value) -> Result<Value, String> {
    let (id, expected_url) = validate_args(args)?;
    let context = crate::agent::runs::current()
        .ok_or("Website checks require a user-owned run or saved schedule")?;
    context.check()?;
    if context.run.project_id.as_deref() != Some(id) {
        return Err("Website checks belong to the captured project".into());
    }
    run_saved(context.db.clone(), id, expected_url).await
}
fn checkpoint() -> Result<(), String> {
    if let Some(context) = crate::agent::runs::current() {
        context.check()?;
    }
    Ok(())
}
pub(crate) async fn run_saved(
    db: Arc<Mutex<Database>>,
    project_id: &str,
    expected_url: &str,
) -> Result<Value, String> {
    let initial = load(
        &*db.lock().map_err(|_| "Project storage unavailable")?,
        project_id,
    )?;
    let expected_url = website(expected_url)?.to_string();
    if initial.url.as_deref() != Some(&expected_url) {
        return Err("The saved website changed. Review its new URL and update the schedule before checking it.".into());
    }
    checkpoint()?;
    let mut report = inspect(&expected_url).await?;
    checkpoint()?;
    let _control = CONTROL.lock().map_err(|_| "Website settings unavailable")?;
    let db = db.lock().map_err(|_| "Project storage unavailable")?;
    let mut latest = load(&db, project_id)?;
    if latest.revision != initial.revision || latest.url != initial.url {
        return Err(
            "The website changed during this check. No report was attached to the changed website."
                .into(),
        );
    }
    compare(
        &mut report,
        latest.reports.iter().find(|r| r.url == expected_url),
    );
    latest.reports.insert(0, report.clone());
    latest.reports.truncate(20);
    latest.revision += 1;
    save(&db, project_id, &latest)?;
    Ok(
        json!({"status":"saved","projectId":project_id,"report":report,"limits":"Public HTTP and HTML metadata only. No JavaScript, mobile rendering, authenticated pages, form submissions or interaction performance was tested."}),
    )
}
fn compare(report: &mut Report, previous: Option<&Report>) {
    report.previous_id = previous.map(|r| r.id.clone());
    let old: HashSet<_> = previous
        .into_iter()
        .flat_map(|r| r.issues.iter().map(|i| i.key.as_str()))
        .collect();
    let new: HashSet<_> = report.issues.iter().map(|i| i.key.as_str()).collect();
    report.new_issues = report
        .issues
        .iter()
        .filter(|i| !old.contains(i.key.as_str()))
        .map(|i| i.message.clone())
        .collect();
    report.resolved_issues = previous
        .into_iter()
        .flat_map(|r| r.issues.iter())
        .filter(|issue| {
            if new.contains(issue.key.as_str()) {
                return false;
            }
            if let Some(url) = issue
                .key
                .strip_prefix("http:")
                .or_else(|| issue.key.strip_prefix("request:"))
            {
                return report.checks.iter().any(|check| {
                    check.url == url
                        && check.error.is_none()
                        && check.status.is_some_and(|status| status < 400)
                });
            }
            report.checks.first().is_some_and(|check| {
                check.error.is_none()
                    && check
                        .status
                        .is_some_and(|status| (200..300).contains(&status))
            })
        })
        .map(|i| i.message.clone())
        .collect();
}
fn same_site(from: &reqwest::Url, to: &reqwest::Url) -> bool {
    from.origin() == to.origin()
        || (from.scheme() == "http"
            && to.scheme() == "https"
            && from.host_str() == to.host_str()
            && from.port_or_known_default() == Some(80)
            && to.port_or_known_default() == Some(443))
}
async fn fetch(http: &reqwest::Client, target: &str, retain_html: bool) -> (Check, String) {
    let started = Instant::now();
    let mut check = Check {
        url: target.into(),
        final_url: target.into(),
        status: None,
        elapsed_ms: 0,
        error: None,
    };
    let result = async {
        let mut current = website(target)?;
        for hop in 0..=3 {
            checkpoint()?;
            let mut response = if retain_html { http.get(current.clone()) } else { http.head(current.clone()) }.send().await.map_err(|_| "Public HTTP request failed or timed out")?;
            if !retain_html && response.status() == reqwest::StatusCode::METHOD_NOT_ALLOWED { response = http.get(current.clone()).send().await.map_err(|_| "Public HTTP request failed or timed out")?; }
            check.status = Some(response.status().as_u16()); check.final_url = current.to_string();
            if response.status().is_redirection() {
                let location = response.headers().get(reqwest::header::LOCATION).and_then(|v| v.to_str().ok()).ok_or("Redirect has no usable destination")?;
                let next = current.join(location).map_err(|_| "Redirect URL is invalid")?;
                website(next.as_str())?;
                if !same_site(&current, &next) { return Err("Redirect leaves this website. Save the canonical destination URL to check it.".to_string()); }
                if hop == 3 { return Err("Redirect limit reached".into()); }
                current = next; continue;
            }
            if !retain_html { return Ok(String::new()); }
            if response.content_length().is_some_and(|n| n > MAX_HTML as u64) { return Err("Page exceeds the 1 MB inspection limit".into()); }
            if response.headers().get(reqwest::header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).is_some_and(|t| !t.contains("text/html") && !t.contains("application/xhtml+xml")) { return Err("Response is not HTML; page metadata was not inspected".into()); }
            let mut bytes = Vec::new();
            while let Some(chunk) = response.chunk().await.map_err(|_| "Page response interrupted")? {
                if bytes.len() + chunk.len() > MAX_HTML { return Err("Page exceeds the 1 MB inspection limit".into()); }
                bytes.extend_from_slice(&chunk);
            }
            return String::from_utf8(bytes).map_err(|_| "Page text is not UTF-8; metadata was not inspected".into());
        }
        Err("Redirect limit reached".into())
    }.await;
    check.elapsed_ms = started.elapsed().as_millis() as u64;
    match result {
        Ok(html) => (check, html),
        Err(error) => {
            check.error = Some(error);
            (check, String::new())
        }
    }
}
fn attributes(raw: &str) -> BTreeMap<String, String> {
    let bytes = raw.as_bytes();
    let mut index = 0;
    let mut result = BTreeMap::new();
    while index < bytes.len() {
        while index < bytes.len() && (bytes[index].is_ascii_whitespace() || bytes[index] == b'/') {
            index += 1;
        }
        let start = index;
        while index < bytes.len()
            && (bytes[index].is_ascii_alphanumeric() || [b'-', b'_', b':'].contains(&bytes[index]))
        {
            index += 1;
        }
        if start == index {
            index += 1;
            continue;
        }
        let name = raw[start..index].to_ascii_lowercase();
        while index < bytes.len() && bytes[index].is_ascii_whitespace() {
            index += 1;
        }
        if bytes.get(index) != Some(&b'=') {
            result.entry(name).or_insert_with(String::new);
            continue;
        }
        index += 1;
        while index < bytes.len() && bytes[index].is_ascii_whitespace() {
            index += 1;
        }
        let quote = bytes
            .get(index)
            .copied()
            .filter(|b| [b'\'', b'"'].contains(b));
        if quote.is_some() {
            index += 1;
        }
        let start = index;
        while index < bytes.len()
            && if let Some(quote) = quote {
                bytes[index] != quote
            } else {
                !bytes[index].is_ascii_whitespace() && bytes[index] != b'>'
            }
        {
            index += 1;
        }
        result.entry(name).or_insert_with(|| {
            raw[start..index]
                .replace("&amp;", "&")
                .replace("&quot;", "\"")
                .replace("&#39;", "'")
        });
        if quote.is_some() && index < bytes.len() {
            index += 1;
        }
    }
    result
}
struct Facts {
    title: String,
    viewport: bool,
    description: bool,
    language: bool,
    h1: bool,
    images_missing_alt: u32,
    forms: Vec<Form>,
    links: Vec<String>,
    limited: bool,
}
fn facts(html: &str, base: &reqwest::Url) -> Facts {
    let lower = html.to_ascii_lowercase();
    let mut index = 0;
    let mut facts = Facts {
        title: String::new(),
        viewport: false,
        description: false,
        language: false,
        h1: false,
        images_missing_alt: 0,
        forms: vec![],
        links: vec![],
        limited: false,
    };
    let mut seen = HashSet::new();
    while let Some(offset) = lower[index..].find('<') {
        index += offset + 1;
        if lower[index..].starts_with("!--") {
            if let Some(end) = lower[index..].find("-->") {
                index += end + 3;
                continue;
            } else {
                break;
            }
        }
        let mut end = index;
        let mut quote = None;
        for &byte in &html.as_bytes()[index..] {
            if let Some(q) = quote {
                if byte == q {
                    quote = None;
                }
            } else if [b'\'', b'"'].contains(&byte) {
                quote = Some(byte);
            } else if byte == b'>' {
                break;
            }
            end += 1;
        }
        if end >= html.len() {
            break;
        }
        let raw = &html[index..end];
        let name = raw
            .split_ascii_whitespace()
            .next()
            .unwrap_or("")
            .trim_end_matches('/')
            .to_ascii_lowercase();
        index = end + 1;
        if ["script", "style", "noscript"].contains(&name.as_str()) {
            if let Some(skip) = lower[index..].find(&format!("</{name}")) {
                index += skip;
            } else {
                break;
            }
            continue;
        }
        let attrs = attributes(&raw[name.len().min(raw.len())..]);
        if name == "html" {
            facts.language = attrs
                .get("lang")
                .is_some_and(|value| !value.trim().is_empty());
        }
        if name == "title" && facts.title.is_empty() {
            if let Some(end) = lower[index..].find("</title") {
                facts.title = crate::daily_work::readable_html(&format!(
                    "<p>{}</p>",
                    &html[index..index + end]
                ))
                .chars()
                .take(300)
                .collect();
            }
        }
        if name == "meta"
            && attrs
                .get("name")
                .is_some_and(|v| v.eq_ignore_ascii_case("viewport"))
        {
            facts.viewport = attrs
                .get("content")
                .is_some_and(|v| v.to_ascii_lowercase().contains("width=device-width"));
        }
        if name == "meta"
            && attrs
                .get("name")
                .is_some_and(|v| v.eq_ignore_ascii_case("description"))
        {
            facts.description = attrs.get("content").is_some_and(|v| !v.trim().is_empty());
        }
        if name == "h1" {
            if let Some(end) = lower[index..].find("</h1") {
                let heading = crate::daily_work::readable_html(&format!(
                    "<p>{}</p>",
                    &html[index..index + end]
                ));
                facts.h1 |= !heading.trim().is_empty();
            }
        }
        if name == "img" && !attrs.contains_key("alt") {
            facts.images_missing_alt = facts.images_missing_alt.saturating_add(1);
        }
        if name == "form" {
            if facts.forms.len() == 32 {
                facts.limited = true;
                continue;
            }
            let mut action = base
                .join(attrs.get("action").map(String::as_str).unwrap_or(""))
                .unwrap_or_else(|_| base.clone());
            action.set_query(None);
            action.set_fragment(None);
            if !["https", "http"].contains(&action.scheme())
                || !action.username().is_empty()
                || action.password().is_some()
            {
                continue;
            }
            facts.forms.push(Form {
                action: action.to_string(),
                method: attrs
                    .get("method")
                    .map(|v| v.chars().take(16).collect::<String>().to_ascii_uppercase())
                    .unwrap_or_else(|| "GET".into()),
            });
        }
        if name == "a" && !attrs.contains_key("download") {
            if let Some(href) = attrs.get("href").filter(|v| !v.starts_with('#')) {
                if let Ok(mut link) = base.join(href) {
                    link.set_fragment(None);
                    let dangerous = link.path_segments().is_some_and(|mut parts| {
                        parts.any(|p| {
                            ["logout", "signout", "delete", "remove", "unsubscribe"]
                                .contains(&p.to_ascii_lowercase().as_str())
                        })
                    });
                    if !dangerous
                        && website(link.as_str()).is_ok()
                        && link.origin() == base.origin()
                        && link != *base
                        && seen.insert(link.to_string())
                    {
                        if facts.links.len() < MAX_LINKS {
                            facts.links.push(link.to_string());
                        } else {
                            facts.limited = true;
                        }
                    }
                }
            }
        }
    }
    facts
}
async fn inspect(url: &str) -> Result<Report, String> {
    let started = Instant::now();
    let http = reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .redirect(reqwest::redirect::Policy::none())
        .user_agent("FRIDAY-WebsiteCaretaker/1.0")
        .build()
        .map_err(|_| "Could not start website checking")?;
    let (root, html) = fetch(&http, url, true).await;
    checkpoint()?;
    let parsed = website(&root.final_url)?;
    let content = facts(&html, &parsed);
    let mut checks = vec![root];
    let mut limited = content.limited;
    for link in &content.links {
        if started.elapsed() > Duration::from_secs(40) {
            limited = true;
            break;
        }
        let (check, _) = fetch(&http, link, false).await;
        checkpoint()?;
        checks.push(check);
    }
    let mut issues = Vec::new();
    for check in &checks {
        if let Some(error) = &check.error {
            issues.push(Issue {
                key: format!("request:{}", check.url),
                message: format!("{} — {error}", check.url),
            });
        } else if check.status.is_some_and(|s| s >= 400) {
            issues.push(Issue {
                key: format!("http:{}", check.url),
                message: format!("{} — HTTP {}", check.url, check.status.unwrap_or_default()),
            });
        }
    }
    if !html.is_empty() {
        if content.title.is_empty() {
            issues.push(Issue {
                key: "metadata:title".into(),
                message: "The start page has no readable title element.".into(),
            });
        }
        if !content.viewport {
            issues.push(Issue {key:"metadata:viewport".into(),message:"The start page has no width=device-width viewport metadata; rendered mobile layout was not tested.".into()});
        }
        if !content.description {
            issues.push(Issue {key:"metadata:description".into(),message:"The start page has no non-empty meta description. Search engines may choose another page excerpt.".into()});
        }
        if !content.language {
            issues.push(Issue {key:"accessibility:language".into(),message:"The start page has no document language. Screen readers may use the wrong pronunciation rules.".into()});
        }
        if !content.h1 {
            issues.push(Issue {
                key: "content:h1".into(),
                message: "The start page has no H1 heading in its initial HTML.".into(),
            });
        }
        if content.images_missing_alt > 0 {
            issues.push(Issue {key:"accessibility:image-alt".into(),message:format!("{} image(s) on the start page have no alt attribute. Review whether each image is informative or decorative.",content.images_missing_alt)});
        }
        for form in &content.forms {
            if parsed.scheme() == "https" && form.action.starts_with("http:") {
                issues.push(Issue {
                    key: format!("form:{}", form.action),
                    message: format!(
                        "A form targets unencrypted HTTP: {}. It was not submitted.",
                        form.action
                    ),
                });
            }
        }
    }
    let mut seen = HashSet::new();
    issues.retain(|issue| seen.insert(issue.key.clone()));
    Ok(Report {
        id: uuid::Uuid::now_v7().to_string(),
        url: url.into(),
        checked_at: chrono::Utc::now().to_rfc3339(),
        duration_ms: started.elapsed().as_millis() as u64,
        title: content.title,
        has_viewport: content.viewport,
        has_description: Some(content.description),
        has_language: Some(content.language),
        has_h1: Some(content.h1),
        images_missing_alt: Some(content.images_missing_alt),
        checks,
        forms: content.forms,
        issues,
        limited,
        previous_id: None,
        new_issues: vec![],
        resolved_issues: vec![],
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    fn db() -> Arc<Mutex<Database>> {
        let db = Database::open_in_memory().unwrap();
        db.workspace_save("project", &json!({"id":"p","name":"Project"}))
            .unwrap();
        Arc::new(Mutex::new(db))
    }
    #[test]
    fn caretaker_markup_extracts_public_links_and_forms_without_script_or_query_actions() {
        let html = r#"<!-- <a href='/comment'> --><html lang='fr'><title>A &amp; B</title><meta name='description' content='Résumé'><META content='width=device-width, initial-scale=1' NAME='viewport'><h1>Accueil</h1><img src='/photo.jpg'><img src='/mark.svg' alt=''><script><a href='/fake'></script><a href='/real'>Real</a><a href='/real#section'>Duplicate</a><a href='/private?token=secret'>Skip</a><a href='https://other.example/'>External</a><a href='/logout'>Skip</a><a download href='/download'>Skip</a><form action='/send?key=hidden' method='post'><input value='private'></form>"#;
        let observed = facts(html, &website("https://example.com/").unwrap());
        assert_eq!(observed.title, "A & B");
        assert!(observed.viewport);
        assert!(observed.description);
        assert!(observed.language);
        assert!(observed.h1);
        assert_eq!(observed.images_missing_alt, 1);
        assert_eq!(observed.links, vec!["https://example.com/real"]);
        assert_eq!(observed.forms[0].action, "https://example.com/send");
        assert_eq!(observed.forms[0].method, "POST");
        for bad in [
            "file:///tmp/x",
            "https://user:secret@example.com/",
            "https://example.com/?token=secret",
        ] {
            assert!(website(bad).is_err());
        }
        let sparse = facts(
            "<html><img src='/photo.jpg'><img src='/decorative.jpg' alt=''>",
            &website("https://example.com/").unwrap(),
        );
        assert!(!sparse.description);
        assert!(!sparse.language);
        assert!(!sparse.h1);
        assert_eq!(sparse.images_missing_alt, 1);
    }
    #[tokio::test]
    async fn caretaker_checks_actual_http_persists_compares_and_refuses_stale_site() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let url = format!("http://{address}/");
        let worker = tokio::spawn(async move {
            for _ in 0..4 {
                let (mut socket, _) = listener.accept().await.unwrap();
                let mut bytes = [0; 4096];
                let n = socket.read(&mut bytes).await.unwrap();
                let request = String::from_utf8_lossy(&bytes[..n]);
                let broken = request.starts_with("HEAD /broken ");
                let body = if broken {
                    ""
                } else {
                    "<html lang='fr'><title>Fixture</title><meta name='description' content='Page de test'><meta name='viewport' content='width=device-width'><h1>Accueil</h1><img src='/photo.jpg'><a href='/broken'>Broken</a><form action='/submit' method='post'></form>"
                };
                let status = if broken { "404 Not Found" } else { "200 OK" };
                socket.write_all(format!("HTTP/1.1 {status}\r\nContent-Type: text/html\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",body.len()).as_bytes()).await.unwrap();
            }
        });
        let db = db();
        save(
            &db.lock().unwrap(),
            "p",
            &Stored {
                url: Some(url.clone()),
                ..Stored::default()
            },
        )
        .unwrap();
        let first = run_saved(db.clone(), "p", &url).await.unwrap();
        assert_eq!(first["report"]["checks"].as_array().unwrap().len(), 2);
        assert_eq!(first["report"]["issues"].as_array().unwrap().len(), 2);
        assert_eq!(first["report"]["forms"].as_array().unwrap().len(), 1);
        assert_eq!(first["report"]["hasDescription"], true);
        assert_eq!(first["report"]["hasLanguage"], true);
        assert_eq!(first["report"]["hasH1"], true);
        assert_eq!(first["report"]["imagesMissingAlt"], 1);
        let second = run_saved(db.clone(), "p", &url).await.unwrap();
        assert_eq!(second["report"]["newIssues"], json!([]));
        assert_eq!(second["report"]["previousId"], first["report"]["id"]);
        assert_eq!(load(&db.lock().unwrap(), "p").unwrap().reports.len(), 2);
        assert!(run_saved(db, "p", "https://other.example/")
            .await
            .unwrap_err()
            .contains("changed"));
        worker.await.unwrap();
    }
    #[test]
    fn caretaker_saved_data_and_action_validation_preserve_project_scope() {
        let db = db();
        let lock = db.lock().unwrap();
        assert!(load(&lock, "missing").is_err());
        lock.save_setting(&key("p"), "{broken").unwrap();
        assert!(load(&lock, "p").is_err());
        assert_eq!(
            lock.get_setting(&key("p")).unwrap().as_deref(),
            Some("{broken")
        );
        assert!(
            validate_args(&json!({"projectId":"p","expectedUrl":"https://example.com/"})).is_ok()
        );
        assert!(validate_args(
            &json!({"projectId":"p","expectedUrl":"https://example.com/","command":"whoami"})
        )
        .is_err());
    }
    #[test]
    fn caretaker_does_not_call_an_unchecked_link_resolved() {
        let check = Check {
            url: "https://example.com/".into(),
            final_url: "https://example.com/".into(),
            status: Some(200),
            elapsed_ms: 1,
            error: None,
        };
        let mut old = Report {
            id: "old".into(),
            url: check.url.clone(),
            checked_at: chrono::Utc::now().to_rfc3339(),
            duration_ms: 1,
            title: "Site".into(),
            has_viewport: true,
            has_description: Some(true),
            has_language: Some(true),
            has_h1: Some(true),
            images_missing_alt: Some(0),
            checks: vec![check.clone()],
            forms: vec![],
            issues: vec![Issue {
                key: "http:https://example.com/missing".into(),
                message: "Missing page".into(),
            }],
            limited: false,
            previous_id: None,
            new_issues: vec![],
            resolved_issues: vec![],
        };
        let mut next = old.clone();
        next.id = "new".into();
        next.issues.clear();
        compare(&mut next, Some(&old));
        assert!(next.resolved_issues.is_empty());
        let mut checked = check;
        checked.url = "https://example.com/missing".into();
        next.checks.push(checked);
        compare(&mut next, Some(&old));
        assert_eq!(next.resolved_issues, vec!["Missing page"]);
        old.issues[0].key = "metadata:viewport".into();
        next.checks[0].error = Some("Unavailable".into());
        compare(&mut next, Some(&old));
        assert!(next.resolved_issues.is_empty());
    }
    #[test]
    fn caretaker_schedule_updates_revision_and_rejects_competing_stale_change() {
        let db = db();
        save(
            &db.lock().unwrap(),
            "p",
            &Stored {
                url: Some("https://example.com/".into()),
                ..Stored::default()
            },
        )
        .unwrap();
        let scheduler = crate::scheduler::SchedulerManager::new(
            db.clone(),
            Arc::new(crate::tools::ToolRegistry::new()),
        );
        let next = configure_schedule(
            &db,
            &scheduler,
            "p",
            0,
            "weekdays".into(),
            "09:00".into(),
            "Africa/Lagos".into(),
            true,
        )
        .unwrap();
        assert_eq!(next["revision"], 1);
        assert_eq!(next["schedule"]["enabled"], true);
        assert!(configure_schedule(
            &db,
            &scheduler,
            "p",
            0,
            "daily".into(),
            "10:00".into(),
            "UTC".into(),
            false
        )
        .unwrap_err()
        .contains("changed"));
        let paused = configure_schedule(
            &db,
            &scheduler,
            "p",
            1,
            "weekdays".into(),
            "09:00".into(),
            "Africa/Lagos".into(),
            false,
        )
        .unwrap();
        assert_eq!(paused["revision"], 2);
        assert_eq!(paused["schedule"]["enabled"], false);
        assert_eq!(db.lock().unwrap().get_automations().unwrap().len(), 1);
    }
}
