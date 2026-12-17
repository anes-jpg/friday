//! Durable, revision-checked client records. Outreach is draft text, never sent here.
use crate::{memory::db::Database, AppState};
use rusqlite::{params, OptionalExtension, Transaction, TransactionBehavior};
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::{json, Value};

const KIND: &str = "client-lead";
const STAGES: [&str; 8] = [
    "research",
    "ready",
    "contacted",
    "proposal",
    "won",
    "delivery",
    "delivered",
    "closed",
];

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Delivery {
    scope_approved: bool,
    preview_reviewed: bool,
    files_delivered: bool,
    acceptance_recorded: bool,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ClientLead {
    version: u32,
    pub(crate) id: String,
    pub(crate) project_id: String,
    pub(crate) revision: u32,
    pub(crate) name: String,
    stage: String,
    pub(crate) contact_name: String,
    pub(crate) email: String,
    pub(crate) phone: String,
    website: String,
    source_ids: Vec<String>,
    opportunity: String,
    scope: String,
    budget: String,
    timeline: String,
    proposal: String,
    outreach: String,
    follow_up_date: String,
    next_action: String,
    website_project_id: String,
    preview_url: String,
    delivery: Delivery,
    created_at: String,
    updated_at: String,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FollowUpOrigin {
    thread_id: String,
    message_id: String,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FollowUpTaskCheckpoint {
    id: String,
    project_id: String,
    #[serde(rename = "type")]
    item_type: String,
    title: String,
    description: String,
    status: String,
    #[serde(deserialize_with = "required_nullable")]
    priority: Option<String>,
    #[serde(deserialize_with = "required_nullable")]
    due_date: Option<String>,
    tag: String,
    source_ids: Vec<String>,
    source_links: Vec<String>,
    #[serde(deserialize_with = "required_nullable")]
    origin: Option<FollowUpOrigin>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SaveClientFollowUpRequest {
    lead: ClientLead,
    // An omitted field must never be interpreted as an observed absent task.
    #[serde(deserialize_with = "required_nullable")]
    expected_task: Option<FollowUpTaskCheckpoint>,
}

fn required_nullable<'de, D, T>(deserializer: D) -> Result<Option<T>, D::Error>
where
    D: Deserializer<'de>,
    T: Deserialize<'de>,
{
    Option::<T>::deserialize(deserializer)
}

fn follow_up_trim(value: &str) -> &str {
    value.trim_matches(|character: char| {
        (character.is_whitespace() && character != '\u{0085}') || character == '\u{feff}'
    })
}

fn validate_follow_up_checkpoint(checkpoint: &FollowUpTaskCheckpoint) -> Result<(), String> {
    if checkpoint.id.is_empty()
        || checkpoint.id.len() > 200
        || checkpoint.project_id.is_empty()
        || checkpoint.project_id.len() > 200
        || checkpoint.item_type != "task"
        || checkpoint.tag != "client-follow-up"
        || follow_up_trim(&checkpoint.title).is_empty()
        || checkpoint.title.len() > 1000
        || !["todo", "in-progress", "done"].contains(&checkpoint.status.as_str())
        || checkpoint
            .priority
            .as_deref()
            .is_some_and(|priority| !["low", "medium", "high", "critical"].contains(&priority))
        || checkpoint
            .source_links
            .iter()
            .any(|link| link.is_empty() || !safe_url(link))
    {
        return Err(
            "The follow-up checkpoint has invalid identity, type, tag or supported fields".into(),
        );
    }
    if serde_json::to_vec(checkpoint)
        .map_err(|error| error.to_string())?
        .len()
        > 2_000_000
    {
        return Err("The follow-up checkpoint exceeds its storage limit".into());
    }
    Ok(())
}

/// Compare only supported fields; preserve the actual raw row's other metadata.
fn follow_up_projection(item: &Value) -> Result<FollowUpTaskCheckpoint, String> {
    let object = item
        .as_object()
        .ok_or("The saved follow-up is not an object; original retained")?;
    let mut projection = serde_json::Map::new();
    for field in ["id", "projectId", "type", "status", "tag"] {
        projection.insert(
            field.into(),
            object
                .get(field)
                .cloned()
                .ok_or("The saved follow-up has missing identity or status; original retained")?,
        );
    }
    let title = object
        .get("title")
        .and_then(Value::as_str)
        .ok_or("The saved follow-up has an invalid title; original retained")?;
    projection.insert(
        "title".into(),
        Value::String(follow_up_trim(title).to_string()),
    );
    for field in [
        "description",
        "priority",
        "dueDate",
        "sourceIds",
        "sourceLinks",
    ] {
        let value = match object.get(field).filter(|value| !value.is_null()) {
            Some(value) => value.clone(),
            None if field == "description" => json!(""),
            None if field == "sourceIds" || field == "sourceLinks" => json!([]),
            None => Value::Null,
        };
        projection.insert(field.into(), value);
    }
    let origin = match object.get("origin").filter(|value| !value.is_null()) {
        Some(value) => {
            let origin = value
                .as_object()
                .ok_or("The saved follow-up has invalid origin metadata; original retained")?;
            json!({"threadId":origin.get("threadId").ok_or("The saved follow-up origin is incomplete; original retained")?,
                "messageId":origin.get("messageId").ok_or("The saved follow-up origin is incomplete; original retained")?})
        }
        None => Value::Null,
    };
    projection.insert("origin".into(), origin);
    let checkpoint: FollowUpTaskCheckpoint = serde_json::from_value(Value::Object(projection))
        .map_err(|_| "The saved follow-up has invalid supported fields; original retained")?;
    validate_follow_up_checkpoint(&checkpoint)?;
    Ok(checkpoint)
}

fn validate_follow_up_sources(db: &Database, lead: &ClientLead) -> Result<(), String> {
    for id in &lead.source_ids {
        let mut statement = db.conn.prepare("SELECT kind,project_id,data FROM workspace_records WHERE id=?1 AND project_id=?2 AND (kind='capture' OR (kind='item' AND json_extract(data,'$.type')='note'))")
            .map_err(|error| error.to_string())?;
        let rows = statement
            .query_map(params![id, lead.project_id], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, Option<String>>(1)?,
                    row.get::<_, String>(2)?,
                ))
            })
            .map_err(|error| error.to_string())?;
        let mut found = false;
        for row in rows {
            let (kind, owner, raw) = row.map_err(|error| error.to_string())?;
            if raw.len() > 2_000_000 {
                return Err(
                    "A selected follow-up source exceeds its storage limit; original retained"
                        .into(),
                );
            }
            let source: Value = serde_json::from_str(&raw)
                .map_err(|_| "A selected follow-up source could not be read; original retained")?;
            if owner.as_deref() != Some(lead.project_id.as_str())
                || source.get("id").and_then(Value::as_str) != Some(id.as_str())
                || source.get("projectId").and_then(Value::as_str) != Some(lead.project_id.as_str())
                || (kind == "item" && source.get("type").and_then(Value::as_str) != Some("note"))
            {
                return Err(
                    "A selected follow-up source has inconsistent ownership; original retained"
                        .into(),
                );
            }
            found = true;
        }
        if !found {
            return Err("A selected follow-up source was removed or belongs to another project; review the lead's sources".into());
        }
    }
    Ok(())
}

fn save_follow_up(db: &Database, request: SaveClientFollowUpRequest) -> Result<Value, String> {
    validate(&request.lead)?;
    if request.lead.revision == 0
        || request.lead.id.len() != 36
        || request.lead.follow_up_date.is_empty()
        || follow_up_trim(&request.lead.next_action).is_empty()
    {
        return Err("Save the client and choose a follow-up date and next action first".into());
    }
    if let Some(checkpoint) = &request.expected_task {
        validate_follow_up_checkpoint(checkpoint)?;
    }
    if serde_json::to_vec(&request)
        .map_err(|error| error.to_string())?
        .len()
        > 2_000_000
    {
        return Err("The complete follow-up request exceeds its 2,000,000-byte limit; original records retained".into());
    }
    let task_id = format!("client-follow-up-{}", request.lead.id);
    let transaction = Transaction::new_unchecked(&db.conn, TransactionBehavior::Immediate)
        .map_err(|error| error.to_string())?;
    let project_raw: Option<String> = db
        .conn
        .query_row(
            "SELECT data FROM workspace_records WHERE kind='project' AND id=?1",
            params![request.lead.project_id],
            |row| row.get(0),
        )
        .optional()
        .map_err(|error| error.to_string())?;
    let project_raw = project_raw.ok_or("The originating project no longer exists")?;
    if project_raw.len() > 2_000_000 {
        return Err("The originating project exceeds its storage limit; original retained".into());
    }
    let project: Value = serde_json::from_str(&project_raw)
        .map_err(|_| "The originating project could not be read; original retained")?;
    if project.get("id").and_then(Value::as_str) != Some(request.lead.project_id.as_str()) {
        return Err("The originating project has inconsistent identity; original retained".into());
    }
    let client_row: Option<(Option<String>, String)> = db
        .conn
        .query_row(
            "SELECT project_id,data FROM workspace_records WHERE kind=?1 AND id=?2",
            params![KIND, request.lead.id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()
        .map_err(|error| error.to_string())?;
    let (client_owner, client_raw) =
        client_row.ok_or("The selected saved client no longer exists")?;
    if client_raw.len() > 250_000 {
        return Err("The saved client exceeds its storage limit; original retained".into());
    }
    let lead: ClientLead = serde_json::from_str(&client_raw)
        .map_err(|_| "The saved client could not be read; original retained")?;
    validate(&lead)?;
    if client_owner.as_deref() != Some(request.lead.project_id.as_str())
        || lead.id != request.lead.id
        || lead.project_id != request.lead.project_id
        || lead != request.lead
    {
        return Err(
            "The saved client changed or belongs to another project; reload and compare your draft"
                .into(),
        );
    }
    validate_follow_up_sources(db, &lead)?;
    let task_row: Option<(Option<String>, String, String)> = db
        .conn
        .query_row(
            "SELECT project_id,title,data FROM workspace_records WHERE kind='item' AND id=?1",
            params![task_id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .optional()
        .map_err(|error| error.to_string())?;
    let mut merged = Value::Object(serde_json::Map::new());
    let current = if let Some((owner, title, raw)) = task_row {
        if raw.len() > 2_000_000 {
            return Err("The saved follow-up exceeds its storage limit; original retained".into());
        }
        merged = serde_json::from_str(&raw)
            .map_err(|_| "The saved follow-up could not be read; original retained")?;
        crate::memory::workspace::validate_record("item", &merged).map_err(|error| {
            format!("The saved follow-up failed workspace validation; original retained: {error}")
        })?;
        let current = follow_up_projection(&merged)?;
        if owner.as_deref() != Some(lead.project_id.as_str())
            || current.id != task_id
            || current.project_id != lead.project_id
            || merged.get("title").and_then(Value::as_str) != Some(title.as_str())
        {
            return Err("The saved follow-up belongs to another client or project, or has inconsistent identity; original retained".into());
        }
        Some(current)
    } else {
        None
    };
    if current != request.expected_task {
        return Err(
            "The follow-up task changed or was removed; reload and compare before updating".into(),
        );
    }
    let title = format!("{}: {}", lead.name, follow_up_trim(&lead.next_action));
    let stage = match lead.stage.as_str() {
        "research" => "Researching",
        "ready" => "Ready to contact",
        "contacted" => "Contacted",
        "proposal" => "Proposal shared",
        "won" => "Won",
        "delivery" => "In delivery",
        "delivered" => "Delivered",
        "closed" => "Closed",
        _ => return Err("Invalid saved client stage".into()),
    };
    let description = format!(
        "Client follow-up. Stage: {stage}.\n\n{}{}",
        lead.opportunity,
        if lead.preview_url.is_empty() {
            String::new()
        } else {
            format!("\nPreview: {}", lead.preview_url)
        }
    );
    let status = current
        .as_ref()
        .filter(|task| {
            task.title == title && task.due_date.as_deref() == Some(lead.follow_up_date.as_str())
        })
        .map(|task| task.status.as_str())
        .unwrap_or("todo");
    let priority = current
        .as_ref()
        .and_then(|task| task.priority.as_deref())
        .unwrap_or("medium");
    let source_links: Vec<&str> = [&lead.website, &lead.preview_url]
        .into_iter()
        .filter(|value| !value.is_empty())
        .map(String::as_str)
        .collect();
    let derived = json!({"id":task_id,"projectId":lead.project_id,"type":"task","tag":"client-follow-up","title":title,"description":description,
        "status":status,"priority":priority,"dueDate":lead.follow_up_date,"sourceIds":lead.source_ids,"sourceLinks":source_links});
    let object = merged
        .as_object_mut()
        .ok_or("The saved follow-up is not an object; original retained")?;
    for (field, value) in derived.as_object().ok_or("Follow-up generation failed")? {
        object.insert(field.clone(), value.clone());
    }
    crate::memory::workspace::validate_record("item", &merged)
        .map_err(|error| error.to_string())?;
    follow_up_projection(&merged)?;
    let raw = serde_json::to_string(&merged).map_err(|error| error.to_string())?;
    let changed = if current.is_some() {
        db.conn.execute("UPDATE workspace_records SET title=?1,data=?2,updated_at=unixepoch() WHERE kind='item' AND id=?3 AND project_id=?4", params![title, raw, task_id, lead.project_id])
    } else {
        db.conn.execute("INSERT INTO workspace_records(kind,id,project_id,title,data,updated_at) VALUES('item',?1,?2,?3,?4,unixepoch())", params![task_id, lead.project_id, title, raw])
    }.map_err(|error| error.to_string())?;
    if changed != 1 {
        return Err("The owned follow-up changed during saving; original retained".into());
    }
    transaction.commit().map_err(|error| error.to_string())?;
    Ok(merged)
}

fn bounded(value: &str, max: usize) -> bool {
    value.chars().count() <= max && !value.contains('\0')
}
fn safe_url(value: &str) -> bool {
    if value.is_empty() {
        return true;
    }
    reqwest::Url::parse(value).is_ok_and(|url| {
        ["http", "https"].contains(&url.scheme())
            && url.host_str().is_some()
            && url.username().is_empty()
            && url.password().is_none()
    })
}
pub(crate) fn validate(lead: &ClientLead) -> Result<(), String> {
    if lead.version != 1
        || uuid::Uuid::parse_str(&lead.id).is_err()
        || lead.project_id.trim().is_empty()
        || !bounded(&lead.project_id, 200)
        || lead.revision > 2_147_483_646
        || lead.name.trim().is_empty()
        || !bounded(&lead.name, 160)
        || !STAGES.contains(&lead.stage.as_str())
    {
        return Err("Invalid client lead identity, name, stage or version".into());
    }
    for (value, max) in [
        (&lead.contact_name, 160),
        (&lead.email, 320),
        (&lead.phone, 100),
        (&lead.website, 2000),
        (&lead.opportunity, 8000),
        (&lead.scope, 8000),
        (&lead.budget, 160),
        (&lead.timeline, 160),
        (&lead.proposal, 40000),
        (&lead.outreach, 20000),
        (&lead.next_action, 240),
        (&lead.website_project_id, 200),
        (&lead.preview_url, 2000),
    ] {
        if !bounded(value, max) {
            return Err("A client field exceeds its size limit or contains invalid text".into());
        }
    }
    if !lead.email.is_empty() {
        let parts: Vec<_> = lead.email.split('@').collect();
        if parts.len() != 2
            || parts[0].is_empty()
            || !parts[1].contains('.')
            || parts[1].starts_with('.')
            || parts[1].ends_with('.')
            || lead.email.chars().any(char::is_whitespace)
        {
            return Err("Enter a complete email address or leave it empty".into());
        }
    }
    if !safe_url(&lead.website) || !safe_url(&lead.preview_url) {
        return Err("Use HTTP or HTTPS links without credentials".into());
    }
    if !lead.follow_up_date.is_empty()
        && (lead.follow_up_date.len() != 10
            || chrono::NaiveDate::parse_from_str(&lead.follow_up_date, "%Y-%m-%d").is_err())
    {
        return Err("Choose a valid follow-up date".into());
    }
    if lead.source_ids.len() > 64
        || lead
            .source_ids
            .iter()
            .any(|id| id.is_empty() || !bounded(id, 200))
    {
        return Err("Invalid research source selection".into());
    }
    if lead.stage == "delivered"
        && !(lead.delivery.scope_approved
            && lead.delivery.preview_reviewed
            && lead.delivery.files_delivered
            && lead.delivery.acceptance_recorded)
    {
        return Err("Complete the delivery checklist before marking the client delivered".into());
    }
    for date in [&lead.created_at, &lead.updated_at] {
        if date.len() > 64 || chrono::DateTime::parse_from_rfc3339(date).is_err() {
            return Err("Invalid client timestamp".into());
        }
    }
    if serde_json::to_vec(lead).map_err(|e| e.to_string())?.len() > 250_000 {
        return Err("Client record exceeds its storage limit".into());
    }
    Ok(())
}
fn ensure_project(db: &Database, id: &str) -> Result<(), String> {
    let exists: bool = db
        .conn
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM workspace_records WHERE kind='project' AND id=?1)",
            params![id],
            |row| row.get(0),
        )
        .map_err(|e| e.to_string())?;
    if exists {
        Ok(())
    } else {
        Err("The originating or linked project no longer exists".into())
    }
}
fn existing(db: &Database, id: &str) -> Result<Option<ClientLead>, String> {
    let raw: Option<String> = db
        .conn
        .query_row(
            "SELECT data FROM workspace_records WHERE kind=?1 AND id=?2",
            params![KIND, id],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    raw.map(|value| {
        serde_json::from_str(&value)
            .map_err(|e| format!("Saved client record could not be read; original retained: {e}"))
    })
    .transpose()
}
fn list(db: &Database, project_id: &str) -> Result<Vec<ClientLead>, String> {
    ensure_project(db, project_id)?;
    let mut stmt = db.conn.prepare("SELECT data FROM workspace_records WHERE kind=?1 AND project_id=?2 ORDER BY updated_at DESC,id LIMIT 201").map_err(|e|e.to_string())?;
    let values = stmt
        .query_map(params![KIND, project_id], |row| row.get::<_, String>(0))
        .map_err(|e| e.to_string())?;
    let mut leads = Vec::new();
    for value in values {
        let lead: ClientLead =
            serde_json::from_str(&value.map_err(|e| e.to_string())?).map_err(|e| {
                format!("Saved client record could not be read; original retained: {e}")
            })?;
        validate(&lead)?;
        if lead.project_id != project_id {
            return Err("Saved lead has inconsistent project ownership".into());
        }
        leads.push(lead);
    }
    if leads.len() > 200 {
        return Err("This project exceeds the 200-lead limit; saved records were retained".into());
    }
    Ok(leads)
}
fn save(db: &Database, mut lead: ClientLead, expected_revision: u32) -> Result<ClientLead, String> {
    validate(&lead)?;
    if lead.revision != expected_revision {
        return Err("The submitted lead revision does not match its checkpoint".into());
    }
    let tx = db.conn.unchecked_transaction().map_err(|e| e.to_string())?;
    ensure_project(db, &lead.project_id)?;
    if !lead.website_project_id.is_empty() {
        ensure_project(db, &lead.website_project_id)?;
    }
    let prior = existing(db, &lead.id)?;
    if prior.as_ref().map(|record| record.revision).unwrap_or(0) != expected_revision {
        return Err(
            "This lead changed elsewhere. Your draft is kept; reload and compare before saving"
                .into(),
        );
    }
    if let Some(prior) = &prior {
        if prior.project_id != lead.project_id {
            return Err("A lead cannot move to another project".into());
        }
        lead.created_at = prior.created_at.clone();
    } else {
        let count: i64 = db
            .conn
            .query_row(
                "SELECT COUNT(*) FROM workspace_records WHERE kind=?1 AND project_id=?2",
                params![KIND, lead.project_id],
                |row| row.get(0),
            )
            .map_err(|e| e.to_string())?;
        if count >= 200 {
            return Err("This project has reached the 200-lead limit".into());
        }
        lead.created_at = chrono::Utc::now().to_rfc3339();
    }
    lead.source_ids.sort();
    lead.source_ids.dedup();
    for id in &lead.source_ids {
        let valid: bool = db.conn.query_row("SELECT EXISTS(SELECT 1 FROM workspace_records WHERE id=?1 AND project_id=?2 AND (kind='capture' OR (kind='item' AND json_extract(data,'$.type')='note')))", params![id,lead.project_id], |row|row.get(0)).map_err(|e|e.to_string())?;
        if !valid {
            return Err(
                "A selected research source was removed or belongs to another project".into(),
            );
        }
    }
    lead.name = lead.name.trim().to_string();
    lead.revision = expected_revision
        .checked_add(1)
        .filter(|revision| *revision <= 2_147_483_646)
        .ok_or("Client revision limit reached")?;
    lead.updated_at = chrono::Utc::now().to_rfc3339();
    let raw = serde_json::to_string(&lead).map_err(|e| e.to_string())?;
    db.conn.execute("INSERT INTO workspace_records(kind,id,project_id,title,data,updated_at) VALUES(?1,?2,?3,?4,?5,unixepoch()) ON CONFLICT(kind,id) DO UPDATE SET title=excluded.title,data=excluded.data,updated_at=excluded.updated_at", params![KIND,lead.id,lead.project_id,lead.name,raw]).map_err(|e|e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(lead)
}
fn delete(db: &Database, id: &str, project_id: &str, expected_revision: u32) -> Result<(), String> {
    let tx = db.conn.unchecked_transaction().map_err(|e| e.to_string())?;
    ensure_project(db, project_id)?;
    let prior = existing(db, id)?.ok_or("Client lead no longer exists")?;
    if prior.project_id != project_id || prior.revision != expected_revision {
        return Err("Client lead changed or belongs to another project".into());
    }
    db.conn
        .execute(
            "DELETE FROM workspace_records WHERE kind=?1 AND id=?2 AND project_id=?3",
            params![KIND, id, project_id],
        )
        .map_err(|e| e.to_string())?;
    db.conn.execute("DELETE FROM workspace_records WHERE kind='item' AND id=?1 AND project_id=?2 AND json_extract(data,'$.tag')='client-follow-up' AND json_extract(data,'$.type')='task'",params![format!("client-follow-up-{id}"),project_id]).map_err(|e|e.to_string())?;
    tx.commit().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn list_client_leads(
    project_id: String,
    state: tauri::State<'_, AppState>,
) -> Result<Vec<ClientLead>, String> {
    list(
        &*state.agent.db.lock().map_err(|e| e.to_string())?,
        &project_id,
    )
}
#[tauri::command]
pub fn save_client_lead(
    lead: ClientLead,
    expected_revision: u32,
    state: tauri::State<'_, AppState>,
) -> Result<ClientLead, String> {
    save(
        &*state.agent.db.lock().map_err(|e| e.to_string())?,
        lead,
        expected_revision,
    )
}
#[tauri::command]
pub fn delete_client_lead(
    id: String,
    project_id: String,
    expected_revision: u32,
    state: tauri::State<'_, AppState>,
) -> Result<(), String> {
    delete(
        &*state.agent.db.lock().map_err(|e| e.to_string())?,
        &id,
        &project_id,
        expected_revision,
    )
}

#[tauri::command]
pub fn save_client_follow_up(
    request: SaveClientFollowUpRequest,
    state: tauri::State<'_, AppState>,
) -> Result<Value, String> {
    save_follow_up(
        &*state.agent.db.lock().map_err(|error| error.to_string())?,
        request,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn fixture() -> (Database, ClientLead) {
        let db = Database::open_in_memory().expect("Test database");
        db.workspace_save("project", &json!({"id":"p","name":"Client work"}))
            .expect("Project");
        db.workspace_save("capture", &json!({"id":"s","projectId":"p","title":"Business source","sourceKind":"url","url":"https://example.com","text":"Supplied research","capturedAt":"2026-11-10T10:00:00Z","inbox":false})).expect("Source");
        let lead: ClientLead = serde_json::from_value(json!({"version":1,"id":"2fa1d71a-c1bc-4d2e-b686-d88756883003","projectId":"p","revision":0,"name":"Client","stage":"research","contactName":"","email":"","phone":"","website":"","sourceIds":["s"],"opportunity":"","scope":"Website","budget":"","timeline":"","proposal":"","outreach":"","followUpDate":"","nextAction":"","websiteProjectId":"p","previewUrl":"","delivery":{"scopeApproved":false,"previewReviewed":false,"filesDelivered":false,"acceptanceRecorded":false},"createdAt":"2026-11-10T10:00:00Z","updatedAt":"2026-11-10T10:00:00Z"})).expect("Lead");
        (db, lead)
    }
    #[test]
    fn durable_revision_checks_preserve_edits_and_reject_reparenting() {
        let (db, lead) = fixture();
        let saved = save(&db, lead.clone(), 0).expect("Save");
        assert_eq!(saved.revision, 1);
        assert_eq!(list(&db, "p").expect("List")[0].id, saved.id);
        assert!(save(&db, lead, 0).is_err());
        db.workspace_save("project", &json!({"id":"q","name":"Other"}))
            .expect("Other project");
        let mut moved = saved.clone();
        moved.project_id = "q".into();
        assert!(save(&db, moved, 1).is_err());
        let mut edited = saved;
        edited.proposal = "My edited proposal".into();
        assert_eq!(save(&db, edited, 1).expect("Update").revision, 2);
        assert_eq!(
            list(&db, "p").expect("List")[0].proposal,
            "My edited proposal"
        );
    }
    #[test]
    fn removed_project_or_source_cannot_receive_a_late_save() {
        let (db, lead) = fixture();
        db.workspace_delete("capture", "s").expect("Delete source");
        assert!(save(&db, lead.clone(), 0).is_err());
        let mut without_source = lead;
        without_source.source_ids.clear();
        db.workspace_delete("project", "p").expect("Delete project");
        assert!(save(&db, without_source, 0).is_err());
    }
    #[test]
    fn unsafe_links_invalid_dates_and_false_delivery_are_rejected() {
        let (db, lead) = fixture();
        for url in [
            "javascript:alert(1)",
            "file:///C:/private",
            "https://user:secret@example.com",
        ] {
            let mut invalid = lead.clone();
            invalid.preview_url = url.into();
            assert!(save(&db, invalid, 0).is_err());
        }
        let mut invalid = lead.clone();
        invalid.follow_up_date = "2026-02-30".into();
        assert!(save(&db, invalid, 0).is_err());
        let mut invalid = lead;
        invalid.stage = "delivered".into();
        assert!(save(&db, invalid, 0).is_err());
        assert!(list(&db, "p").expect("List").is_empty());
    }
    #[test]
    fn deletion_checks_revision_and_only_removes_its_owned_followup() {
        let (db, lead) = fixture();
        let saved = save(&db, lead, 0).expect("Save");
        let id = format!("client-follow-up-{}", saved.id);
        db.workspace_save("item", &json!({"id":id,"projectId":"p","title":"Follow up","type":"task","status":"todo","tag":"client-follow-up"})).expect("Task");
        assert!(delete(&db, &saved.id, "p", 0).is_err());
        delete(&db, &saved.id, "p", 1).expect("Delete");
        assert!(list(&db, "p").expect("List").is_empty());
        assert!(db.workspace_snapshot().expect("Snapshot").items.is_empty());
    }

    fn follow_up_fixture() -> (Database, ClientLead) {
        let (db, mut lead) = fixture();
        lead.follow_up_date = "2026-11-13".into();
        lead.next_action = "Relire le devis".into();
        lead.website = "https://example.com".into();
        lead.opportunity = "Projet fourni · مشروع".into();
        let saved = save(&db, lead, 0).expect("Saved follow-up client");
        (db, saved)
    }

    fn follow_up_request(lead: &ClientLead, task: Option<&Value>) -> SaveClientFollowUpRequest {
        SaveClientFollowUpRequest {
            lead: lead.clone(),
            expected_task: task.map(|value| follow_up_projection(value).expect("Checkpoint")),
        }
    }

    fn item_raw(db: &Database, id: &str) -> Option<String> {
        db.conn
            .query_row(
                "SELECT data FROM workspace_records WHERE kind='item' AND id=?1",
                params![id],
                |row| row.get(0),
            )
            .optional()
            .expect("Saved item bytes")
    }

    fn replace_row(db: &Database, kind: &str, id: &str, project: &str, title: &str, raw: &str) {
        db.conn.execute("INSERT OR REPLACE INTO workspace_records(kind,id,project_id,title,data,updated_at) VALUES(?1,?2,?3,?4,?5,unixepoch())",
            params![kind,id,project,title,raw]).expect("Isolated fixture row");
    }

    #[test]
    fn follow_up_request_requires_explicit_task_and_every_projection_member() {
        let (db, lead) = follow_up_fixture();
        assert!(serde_json::from_value::<SaveClientFollowUpRequest>(json!({"lead":lead})).is_err());
        assert!(serde_json::from_value::<SaveClientFollowUpRequest>(
            json!({"lead":lead,"expectedTask":null})
        )
        .is_ok());
        let task = save_follow_up(&db, follow_up_request(&lead, None)).expect("Create");
        let checkpoint =
            serde_json::to_value(follow_up_projection(&task).expect("Projection")).expect("JSON");
        for field in [
            "id",
            "projectId",
            "type",
            "title",
            "description",
            "status",
            "priority",
            "dueDate",
            "tag",
            "sourceIds",
            "sourceLinks",
            "origin",
        ] {
            let mut missing = checkpoint.clone();
            missing.as_object_mut().expect("Object").remove(field);
            assert!(
                serde_json::from_value::<FollowUpTaskCheckpoint>(missing).is_err(),
                "Missing {field} must not be an absent checkpoint value"
            );
        }
        let mut extra = checkpoint;
        extra["unobserved"] = json!(true);
        assert!(serde_json::from_value::<FollowUpTaskCheckpoint>(extra).is_err());
    }

    #[test]
    fn follow_up_known_projection_normalizes_optional_values_and_origin() {
        let item = json!({"id":"task","projectId":"p","type":"task","title":"\u{feff} Observed task \u{feff}","status":"done","tag":"client-follow-up"});
        let base = follow_up_projection(&item).expect("Missing optional metadata");
        assert_eq!(base.title, "Observed task");
        assert_eq!(base.description, "");
        assert!(base.priority.is_none() && base.due_date.is_none() && base.origin.is_none());
        let mut nulls = item;
        for field in [
            "description",
            "priority",
            "dueDate",
            "sourceIds",
            "sourceLinks",
            "origin",
        ] {
            nulls[field] = Value::Null;
        }
        assert_eq!(
            follow_up_projection(&nulls).expect("Null optional values"),
            base
        );
        nulls["origin"] = json!({"threadId":"thread","messageId":"message","extra":{"keep":true}});
        let projected = follow_up_projection(&nulls).expect("Known origin projection");
        assert_eq!(
            projected.origin,
            Some(FollowUpOrigin {
                thread_id: "thread".into(),
                message_id: "message".into()
            })
        );
        for field in ["threadId", "messageId"] {
            let mut invalid = serde_json::to_value(&projected).expect("Checkpoint JSON");
            invalid["origin"]
                .as_object_mut()
                .expect("Origin")
                .remove(field);
            assert!(serde_json::from_value::<FollowUpTaskCheckpoint>(invalid).is_err());
        }
    }

    #[test]
    fn follow_up_creates_once_and_preserves_identical_done_and_active_status() {
        let (db, lead) = follow_up_fixture();
        let first = save_follow_up(&db, follow_up_request(&lead, None)).expect("Create");
        assert_eq!(first["id"], format!("client-follow-up-{}", lead.id));
        assert_eq!(first["priority"], "medium");
        assert_eq!(first["sourceIds"], json!(["s"]));
        assert_eq!(first["sourceLinks"], json!(["https://example.com"]));
        assert!(save_follow_up(&db, follow_up_request(&lead, None)).is_err());
        for status in ["done", "in-progress"] {
            let mut observed = first.clone();
            observed["status"] = json!(status);
            observed["priority"] = json!("critical");
            db.workspace_save("item", &observed)
                .expect("Complete/start");
            let saved = save_follow_up(&db, follow_up_request(&lead, Some(&observed)))
                .expect("Identical update");
            assert_eq!(saved["status"], status);
            assert_eq!(saved["priority"], "critical");
        }
        assert_eq!(db.workspace_snapshot().expect("One task").items.len(), 1);
    }

    #[test]
    fn follow_up_replacement_reopens_same_day_and_whitespace_keeps_completion() {
        let (db, lead) = follow_up_fixture();
        let mut first = save_follow_up(&db, follow_up_request(&lead, None)).expect("Create");
        first["status"] = json!("done");
        first["priority"] = json!("high");
        db.workspace_save("item", &first).expect("Complete");
        let mut changed = lead.clone();
        changed.next_action = "تأكيد موعد المراجعة".into();
        let changed = save(&db, changed, lead.revision).expect("Saved replacement");
        let mut reopened = save_follow_up(&db, follow_up_request(&changed, Some(&first)))
            .expect("Explicit replacement Update");
        assert_eq!(reopened["status"], "todo");
        assert_eq!(reopened["id"], first["id"]);
        assert_eq!(reopened["priority"], "high");
        assert_eq!(reopened["sourceIds"], first["sourceIds"]);
        assert_eq!(reopened["sourceLinks"], first["sourceLinks"]);
        reopened["status"] = json!("done");
        db.workspace_save("item", &reopened)
            .expect("Complete replacement");
        let mut spaced = changed.clone();
        spaced.next_action = format!("\u{feff}  {}  \u{feff}", changed.next_action);
        let spaced = save(&db, spaced, changed.revision).expect("Saved whitespace");
        assert_eq!(
            save_follow_up(&db, follow_up_request(&spaced, Some(&reopened)))
                .expect("Identical normalized action")["status"],
            "done"
        );
        let mut renamed = spaced.clone();
        renamed.name = "Café Atlas : Oran".into();
        let renamed = save(&db, renamed, spaced.revision).expect("Name change");
        let named = save_follow_up(&db, follow_up_request(&renamed, Some(&reopened)))
            .expect("Explicit name Update");
        assert_eq!(named["status"], "todo");
        let mut dated = renamed.clone();
        dated.follow_up_date = "2026-11-14".into();
        let dated = save(&db, dated, renamed.revision).expect("Date change");
        assert_eq!(
            save_follow_up(&db, follow_up_request(&dated, Some(&named))).expect("Date Update")
                ["dueDate"],
            "2026-11-14"
        );
    }

    #[test]
    fn follow_up_accepts_observed_manual_title_as_replacement_not_unchanged_work() {
        let (db, lead) = follow_up_fixture();
        let mut observed = save_follow_up(&db, follow_up_request(&lead, None)).expect("Create");
        observed["status"] = json!("done");
        observed["title"] = json!("Manually named legacy work");
        db.workspace_save("item", &observed)
            .expect("Observed manual title");
        let saved = save_follow_up(&db, follow_up_request(&lead, Some(&observed)))
            .expect("Explicit replace");
        assert_eq!(saved["status"], "todo");
        assert_eq!(saved["title"], "Client: Relire le devis");
    }

    #[test]
    fn follow_up_raw_merge_keeps_latest_unknown_metadata_and_origin_extras() {
        let (db, lead) = follow_up_fixture();
        let mut observed = save_follow_up(&db, follow_up_request(&lead, None)).expect("Create");
        observed["status"] = json!("done");
        observed["priority"] = json!("high");
        observed["origin"] =
            json!({"threadId":"thread-a","messageId":"message-a","extra":{"revision":1}});
        observed["externalMetadata"] = json!({"note":"original","nested":[1,2]});
        db.workspace_save("item", &observed)
            .expect("Observed metadata");
        let request = follow_up_request(&lead, Some(&observed));
        let mut live = observed;
        live["externalMetadata"]["note"] = json!("latest unseen metadata");
        live["origin"]["extra"]["revision"] = json!(2);
        db.workspace_save("item", &live)
            .expect("Unknown-only change");
        let saved = save_follow_up(&db, request).expect("Known checkpoint unchanged");
        assert_eq!(saved["externalMetadata"], live["externalMetadata"]);
        assert_eq!(saved["origin"], live["origin"]);
        assert_eq!(saved["priority"], "high");
        assert_eq!(saved["status"], "done");
        assert_eq!(
            serde_json::from_str::<Value>(
                &item_raw(&db, saved["id"].as_str().expect("ID")).expect("Raw")
            )
            .expect("JSON"),
            saved
        );
    }

    #[test]
    fn follow_up_stale_known_fields_refuse_without_overwriting_any_task_bytes() {
        for (field, value) in [
            ("status", json!("done")),
            ("priority", json!("critical")),
            ("description", json!("New manual detail")),
            ("title", json!("Observed elsewhere")),
            ("dueDate", json!("2026-11-18")),
            ("sourceIds", json!(["new-evidence"])),
            ("sourceLinks", json!(["https://example.com/new"])),
            (
                "origin",
                json!({"threadId":"thread-b","messageId":"message-b"}),
            ),
        ] {
            let (db, lead) = follow_up_fixture();
            let observed = save_follow_up(&db, follow_up_request(&lead, None)).expect("Create");
            let request = follow_up_request(&lead, Some(&observed));
            let mut live = observed;
            live[field] = value;
            db.workspace_save("item", &live)
                .expect("Later known-field change");
            let id = live["id"].as_str().expect("ID");
            let before = item_raw(&db, id);
            assert!(
                save_follow_up(&db, request).is_err(),
                "Changed {field} must conflict"
            );
            assert_eq!(item_raw(&db, id), before);
        }
        for field in ["threadId", "messageId"] {
            let (db, lead) = follow_up_fixture();
            let mut observed = save_follow_up(&db, follow_up_request(&lead, None)).expect("Create");
            observed["origin"] = json!({"threadId":"thread-a","messageId":"message-a"});
            db.workspace_save("item", &observed).expect("Origin");
            let request = follow_up_request(&lead, Some(&observed));
            observed["origin"][field] = json!("later");
            db.workspace_save("item", &observed)
                .expect("Changed origin");
            assert!(save_follow_up(&db, request).is_err());
        }
    }

    #[test]
    fn follow_up_compares_full_saved_client_even_when_revision_is_unchanged() {
        let (db, lead) = follow_up_fixture();
        let task = save_follow_up(&db, follow_up_request(&lead, None)).expect("Create");
        let id = task["id"].as_str().expect("Task ID");
        let before = item_raw(&db, id);
        let mut forged = lead.clone();
        forged.opportunity = "Changed without revision".into();
        let raw = serde_json::to_string(&forged).expect("Client JSON");
        replace_row(&db, KIND, &lead.id, &lead.project_id, &lead.name, &raw);
        assert!(save_follow_up(&db, follow_up_request(&lead, Some(&task))).is_err());
        assert_eq!(item_raw(&db, id), before);
        assert_eq!(
            existing(&db, &lead.id)
                .expect("Saved client")
                .expect("Client"),
            forged
        );
        let mut wrong_revision = forged.clone();
        wrong_revision.revision += 1;
        assert!(save_follow_up(&db, follow_up_request(&wrong_revision, Some(&task))).is_err());
        let current = save_follow_up(&db, follow_up_request(&forged, Some(&task)))
            .expect("Exact current content accepted");
        assert!(current["description"]
            .as_str()
            .expect("Description")
            .contains("Changed without revision"));
        assert_eq!(
            existing(&db, &lead.id)
                .expect("Client retained")
                .expect("Client"),
            forged
        );
    }

    #[test]
    fn follow_up_missing_owner_client_or_expected_task_never_recreates_it() {
        for kind in ["project", "client-lead", "item"] {
            let (db, lead) = follow_up_fixture();
            let task = save_follow_up(&db, follow_up_request(&lead, None)).expect("Create");
            let task_id = task["id"].as_str().expect("Task ID");
            let request = follow_up_request(&lead, Some(&task));
            let id = match kind {
                "project" => lead.project_id.as_str(),
                "client-lead" => lead.id.as_str(),
                _ => task_id,
            };
            db.workspace_delete(kind, id).expect("Removed owner/record");
            let before = item_raw(&db, task_id);
            assert!(save_follow_up(&db, request).is_err());
            assert_eq!(item_raw(&db, task_id), before);
        }
    }

    #[test]
    fn follow_up_rejects_wrong_type_tag_and_outer_or_embedded_identity() {
        for (field, value) in [
            ("type", json!("note")),
            ("tag", json!("other")),
            ("projectId", json!("q")),
            ("id", json!("other-task")),
        ] {
            let (db, lead) = follow_up_fixture();
            let observed = save_follow_up(&db, follow_up_request(&lead, None)).expect("Create");
            let id = observed["id"].as_str().expect("ID");
            let request = follow_up_request(&lead, Some(&observed));
            let mut corrupt = observed.clone();
            corrupt[field] = value;
            let raw = corrupt.to_string();
            replace_row(
                &db,
                "item",
                id,
                "p",
                corrupt["title"].as_str().expect("Title"),
                &raw,
            );
            assert!(save_follow_up(&db, request).is_err());
            assert!(save_follow_up(&db, follow_up_request(&lead, None)).is_err());
            assert_eq!(item_raw(&db, id), Some(raw));
        }
        let (db, lead) = follow_up_fixture();
        let observed = save_follow_up(&db, follow_up_request(&lead, None)).expect("Create");
        let id = observed["id"].as_str().expect("ID");
        let raw = observed.to_string();
        replace_row(&db, "item", id, "q", "Different outer title", &raw);
        assert!(save_follow_up(&db, follow_up_request(&lead, Some(&observed))).is_err());
        assert_eq!(item_raw(&db, id), Some(raw));
    }

    #[test]
    fn follow_up_corrupt_client_project_or_task_retains_original_bytes() {
        for (kind, id, owner, title, raw) in [
            (
                KIND,
                "client",
                "p",
                "Client",
                json!({"version":2}).to_string(),
            ),
            (
                "project",
                "p",
                "p",
                "Project",
                json!({"id":"q"}).to_string(),
            ),
            (
                "item",
                "task",
                "p",
                "Task",
                format!("{{\"deep\":{}0{}}}", "[".repeat(150), "]".repeat(150)),
            ),
        ] {
            let (db, lead) = follow_up_fixture();
            let task = save_follow_up(&db, follow_up_request(&lead, None)).expect("Create");
            let task_id = task["id"].as_str().expect("ID");
            let id = match id {
                "client" => lead.id.as_str(),
                "task" => task_id,
                _ => id,
            };
            replace_row(&db, kind, id, owner, title, &raw);
            let before = item_raw(&db, task_id);
            assert!(save_follow_up(&db, follow_up_request(&lead, Some(&task))).is_err());
            assert_eq!(item_raw(&db, task_id), before);
            assert_eq!(
                db.conn
                    .query_row(
                        "SELECT data FROM workspace_records WHERE kind=?1 AND id=?2",
                        params![kind, id],
                        |row| row.get::<_, String>(0)
                    )
                    .expect("Original"),
                raw
            );
        }
        let (db, lead) = follow_up_fixture();
        let task = save_follow_up(&db, follow_up_request(&lead, None)).expect("Create");
        let raw = serde_json::to_string(&lead).expect("Client");
        replace_row(&db, KIND, &lead.id, "q", "Client", &raw);
        assert!(save_follow_up(&db, follow_up_request(&lead, Some(&task))).is_err());
    }

    #[test]
    fn follow_up_removed_or_moved_source_and_corrupt_embedded_source_fail_closed() {
        for mode in ["removed", "moved", "embedded-id", "embedded-project"] {
            let (db, lead) = follow_up_fixture();
            let task = save_follow_up(&db, follow_up_request(&lead, None)).expect("Create");
            let id = task["id"].as_str().expect("ID");
            let before = item_raw(&db, id);
            if mode == "removed" {
                db.workspace_delete("capture", "s").expect("Remove source");
            } else if mode == "moved" {
                db.conn.execute("UPDATE workspace_records SET project_id='q' WHERE kind='capture' AND id='s'",[]).expect("Moved source");
            } else {
                let raw: String = db
                    .conn
                    .query_row(
                        "SELECT data FROM workspace_records WHERE kind='capture' AND id='s'",
                        [],
                        |row| row.get(0),
                    )
                    .expect("Source");
                let mut source: Value = serde_json::from_str(&raw).expect("JSON");
                source[if mode == "embedded-id" {
                    "id"
                } else {
                    "projectId"
                }] = json!("different");
                replace_row(
                    &db,
                    "capture",
                    "s",
                    "p",
                    "Business source",
                    &source.to_string(),
                );
            }
            assert!(save_follow_up(&db, follow_up_request(&lead, Some(&task))).is_err());
            assert_eq!(item_raw(&db, id), before);
            assert!(save_follow_up(&db, follow_up_request(&lead, None)).is_err());
        }
    }

    #[test]
    fn follow_up_empty_schedule_and_oversized_generation_do_not_delete_or_truncate() {
        let (db, lead) = follow_up_fixture();
        let task = save_follow_up(&db, follow_up_request(&lead, None)).expect("Create");
        let id = task["id"].as_str().expect("ID");
        let before = item_raw(&db, id);
        let mut blank = lead.clone();
        blank.next_action = "\u{feff} \u{feff}".into();
        let blank = save(&db, blank, lead.revision).expect("Saved blank action draft");
        assert!(save_follow_up(&db, follow_up_request(&blank, Some(&task))).is_err());
        assert_eq!(item_raw(&db, id), before);
        let mut date = blank.clone();
        date.follow_up_date.clear();
        date.next_action = "Action".into();
        let date = save(&db, date, blank.revision).expect("No schedule");
        assert!(save_follow_up(&db, follow_up_request(&date, Some(&task))).is_err());
        assert_eq!(item_raw(&db, id), before);
        let mut huge = date.clone();
        huge.follow_up_date = "2026-11-13".into();
        huge.name = "漢".repeat(160);
        huge.next_action = "字".repeat(240);
        let huge = save(&db, huge, date.revision).expect("Valid lead field sizes");
        assert!(save_follow_up(&db, follow_up_request(&huge, Some(&task))).is_err());
        assert_eq!(item_raw(&db, id), before);
    }

    #[test]
    fn follow_up_does_not_modify_client_revision_or_quotation_history() {
        let (db, lead) = follow_up_fixture();
        let quote_id = uuid::Uuid::now_v7().to_string();
        let quote_raw =
            json!({"id":quote_id,"projectId":"p","version":1,"retained":"quotation fixture"})
                .to_string();
        replace_row(
            &db,
            "client-quotation",
            &quote_id,
            "p",
            "Retained quotation",
            &quote_raw,
        );
        let client_raw: String = db
            .conn
            .query_row(
                "SELECT data FROM workspace_records WHERE kind=?1 AND id=?2",
                params![KIND, lead.id],
                |row| row.get(0),
            )
            .expect("Client before");
        let task = save_follow_up(&db, follow_up_request(&lead, None)).expect("Create");
        save_follow_up(&db, follow_up_request(&lead, Some(&task))).expect("Update");
        assert_eq!(
            db.conn
                .query_row(
                    "SELECT data FROM workspace_records WHERE kind=?1 AND id=?2",
                    params![KIND, lead.id],
                    |row| row.get::<_, String>(0)
                )
                .expect("Client after"),
            client_raw
        );
        assert_eq!(
            db.conn
                .query_row(
                    "SELECT data FROM workspace_records WHERE kind='client-quotation' AND id=?1",
                    params![quote_id],
                    |row| row.get::<_, String>(0)
                )
                .expect("Quote after"),
            quote_raw
        );
    }

    #[test]
    fn follow_up_client_deletion_preserves_wrong_type_collision() {
        let (db, lead) = follow_up_fixture();
        let id = format!("client-follow-up-{}", lead.id);
        let note = json!({"id":id,"projectId":"p","title":"Independent note","type":"note","status":"todo","tag":"client-follow-up"});
        db.workspace_save("item", &note)
            .expect("Wrong-type collision");
        assert!(save_follow_up(&db, follow_up_request(&lead, None)).is_err());
        delete(&db, &lead.id, "p", lead.revision).expect("Delete client");
        assert_eq!(
            serde_json::from_str::<Value>(&item_raw(&db, &id).expect("Retained note"))
                .expect("JSON"),
            note
        );
    }

    #[test]
    fn follow_up_two_connections_enforce_immediate_lock_and_current_checkpoint() {
        let directory =
            std::env::temp_dir().join(format!("friday-follow-up-{}", uuid::Uuid::now_v7()));
        std::fs::create_dir(&directory).expect("Isolated test directory");
        let path = directory.join("workspace.db");
        let first = Database {
            conn: rusqlite::Connection::open(&path).expect("First isolated connection"),
        };
        first.init_workspace_schema().expect("Workspace schema");
        let second = Database {
            conn: rusqlite::Connection::open(&path).expect("Second isolated connection"),
        };
        second
            .conn
            .execute_batch("PRAGMA busy_timeout=50;")
            .expect("Bounded lock wait");
        first
            .workspace_save("project", &json!({"id":"p","name":"Client work"}))
            .expect("Project");
        let (_, mut lead) = fixture();
        lead.source_ids.clear();
        lead.follow_up_date = "2026-11-13".into();
        lead.next_action = "Observed action".into();
        let lead = save(&first, lead, 0).expect("Saved client");
        let held = Transaction::new_unchecked(&first.conn, TransactionBehavior::Immediate)
            .expect("Held write ownership");
        assert!(save_follow_up(&second, follow_up_request(&lead, None)).is_err());
        held.rollback().expect("Release write ownership");
        let task = save_follow_up(&second, follow_up_request(&lead, None))
            .expect("Create after lock released");
        let request = follow_up_request(&lead, Some(&task));
        let mut completed = task.clone();
        completed["status"] = json!("done");
        first
            .workspace_save("item", &completed)
            .expect("Other connection completed");
        assert!(save_follow_up(&second, request).is_err());
        assert_eq!(
            save_follow_up(&second, follow_up_request(&lead, Some(&completed)))
                .expect("Current checkpoint")["status"],
            "done"
        );
        drop(first);
        drop(second);
        std::fs::remove_file(&path).expect("Remove owned test database");
        std::fs::remove_dir(&directory).expect("Remove owned empty test directory");
    }

    #[test]
    fn follow_up_aggregate_request_bound_and_raw_title_padding_preserve_originals() {
        let (db, lead) = follow_up_fixture();
        let mut task = save_follow_up(&db, follow_up_request(&lead, None)).expect("Create");
        let id = task["id"].as_str().expect("ID").to_string();
        task["description"] = json!("x".repeat(1_800_000));
        db.workspace_save("item", &task)
            .expect("Individually bounded task");
        let mut large = lead.clone();
        large.proposal = "漢".repeat(40_000);
        large.outreach = "字".repeat(20_000);
        large.opportunity = "語".repeat(8000);
        large.scope = "文".repeat(8000);
        large.website = format!("https://example.com/{}", "字".repeat(1950));
        large.preview_url = format!("https://example.com/{}", "文".repeat(1950));
        let large = save(&db, large, lead.revision).expect("Individually bounded saved client");
        let request = follow_up_request(&large, Some(&task));
        assert!(
            serde_json::to_vec(&request.lead)
                .expect("Client bytes")
                .len()
                < 250_000
        );
        assert!(
            serde_json::to_vec(&request.expected_task)
                .expect("Task bytes")
                .len()
                < 2_000_000
        );
        assert!(serde_json::to_vec(&request).expect("Combined bytes").len() > 2_000_000);
        let before = item_raw(&db, &id);
        assert!(save_follow_up(&db, request).is_err());
        assert_eq!(item_raw(&db, &id), before);
        let (db, lead) = follow_up_fixture();
        let mut task = save_follow_up(&db, follow_up_request(&lead, None)).expect("Create");
        let id = task["id"].as_str().expect("ID").to_string();
        let expected = follow_up_request(&lead, Some(&task));
        task["title"] = json!(format!(
            "{}{}",
            " ".repeat(1100),
            task["title"].as_str().expect("Title")
        ));
        let raw = task.to_string();
        replace_row(
            &db,
            "item",
            &id,
            "p",
            task["title"].as_str().expect("Padded title"),
            &raw,
        );
        assert!(follow_up_projection(&task).is_ok()); // The projected title alone cannot validate the raw row.
        assert!(save_follow_up(&db, expected).is_err());
        assert_eq!(item_raw(&db, &id), Some(raw));
    }
}
