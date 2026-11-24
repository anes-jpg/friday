//! Immutable quotations derived from exact saved client and service records.
//! Preparation is local: this module never records acceptance, payment or sending.
use crate::{
    client_acquisition::{self, ClientLead},
    memory::db::Database,
    AppState,
};
use rusqlite::{params, OptionalExtension, Transaction, TransactionBehavior};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashSet;

const KIND: &str = "client-quotation";
const MAX_SAFE_INTEGER: u64 = 9_007_199_254_740_991;
const MAX_UNIT_CENTIMES: u64 = 99_999_999_999;
const MAX_CLIENT_REVISION: u32 = 2_147_483_646;
const MAX_SNAPSHOT_BYTES: usize = 100_000;
const MAX_SOURCE_BYTES: usize = 900_000;
const MAX_PROJECT_RECORDS: usize = 200;
const SERVICE_TAG: &str = "service-workspace-v1";

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ServiceCheckpoint {
    id: String,
    project_id: String,
    title: String,
    description: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreateClientQuotation {
    id: String,
    project_id: String,
    client_id: String,
    expected_client_revision: u32,
    service: ServiceCheckpoint,
    language: String,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct QuotationLine {
    id: String,
    label: String,
    quantity: u64,
    unit_centimes: u64,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ClientQuotation {
    version: u32,
    id: String,
    project_id: String,
    client_id: String,
    client_revision: u32,
    client_name: String,
    contact_name: String,
    email: String,
    phone: String,
    service_item_id: String,
    service_revision: u64,
    service_content_revision: u64,
    title: String,
    customer_text: String,
    language: String,
    currency: String,
    created_at: String,
    lines: Vec<QuotationLine>,
    terms: String,
    total_centimes: u64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClientQuotationList {
    records: Vec<ClientQuotation>,
    issues: Vec<String>,
}

// Only quoted fields are extracted. Existing service documents keep their other fields.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ServiceSource {
    version: u32,
    revision: u64,
    content_revision: u64,
    title: String,
    client: String,
    quote: Vec<ServiceLine>,
    terms: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ServiceLine {
    id: String,
    label: String,
    quantity: u64,
    unit_price: String,
}

// Zod string bounds count UTF-16 code units; mirror them for multilingual sources.
fn bounded(value: &str, max: usize) -> bool {
    value.encode_utf16().count() <= max && !value.contains('\0')
}

fn valid_id(value: &str) -> bool {
    !trim_text(value).is_empty() && bounded(value, 200)
}

fn valid_uuid(value: &str) -> bool {
    value.len() == 36 && uuid::Uuid::parse_str(value).is_ok()
}

// Match JavaScript String.trim(), including the BOM and excluding U+0085.
fn trim_text(value: &str) -> &str {
    value.trim_matches(|character: char| {
        (character.is_whitespace() && character != '\u{0085}') || character == '\u{feff}'
    })
}

fn language_valid(value: &str) -> bool {
    ["en", "fr", "ar"].contains(&value)
}

fn price_centimes(value: &str) -> Result<u64, String> {
    if !bounded(value, 20) {
        return Err("A quotation price exceeds its text limit".into());
    }
    let clean = trim_text(value).replace(',', ".");
    let mut parts = clean.split('.');
    let whole = parts.next().ok_or("Invalid DZD price")?;
    let fraction = parts.next();
    if whole.is_empty()
        || whole.len() > 9
        || !whole.bytes().all(|byte| byte.is_ascii_digit())
        || parts.next().is_some()
        || fraction.is_some_and(|part| {
            part.is_empty() || part.len() > 2 || !part.bytes().all(|byte| byte.is_ascii_digit())
        })
    {
        return Err("Enter a non-negative DZD price with at most two decimals".into());
    }
    let whole = whole.parse::<u64>().map_err(|_| "Invalid DZD price")?;
    let fractional = match fraction {
        Some(part) => {
            part.parse::<u64>().map_err(|_| "Invalid DZD price")?
                * if part.len() == 1 { 10 } else { 1 }
        }
        None => 0,
    };
    whole
        .checked_mul(100)
        .and_then(|amount| amount.checked_add(fractional))
        .filter(|amount| *amount <= MAX_UNIT_CENTIMES)
        .ok_or_else(|| "Invalid DZD amount".into())
}

fn validate_lines(lines: &[QuotationLine]) -> Result<u64, String> {
    if lines.is_empty() || lines.len() > 40 {
        return Err("Prepare between 1 and 40 quotation lines".into());
    }
    let mut ids = HashSet::new();
    let mut total = 0_u64;
    for line in lines {
        let parsed_id =
            uuid::Uuid::parse_str(&line.id).map_err(|_| "Invalid quotation line identity")?;
        if !valid_uuid(&line.id)
            || !ids.insert(parsed_id)
            || trim_text(&line.label).is_empty()
            || !bounded(&line.label, 240)
            || !(1..=100_000).contains(&line.quantity)
            || line.unit_centimes > MAX_UNIT_CENTIMES
        {
            return Err("Invalid, duplicate or incomplete quotation line".into());
        }
        total = line
            .unit_centimes
            .checked_mul(line.quantity)
            .and_then(|amount| total.checked_add(amount))
            .filter(|amount| *amount <= MAX_SAFE_INTEGER)
            .ok_or("This quotation total is too large")?;
    }
    Ok(total)
}

fn validate_snapshot(quotation: &ClientQuotation) -> Result<(), String> {
    if quotation.version != 1
        || !valid_uuid(&quotation.id)
        || !valid_uuid(&quotation.client_id)
        || !valid_id(&quotation.project_id)
        || !valid_id(&quotation.service_item_id)
        || quotation.client_revision == 0
        || quotation.client_revision > MAX_CLIENT_REVISION
        || quotation.service_revision == 0
        || quotation.service_revision > MAX_SAFE_INTEGER
        || quotation.service_content_revision == 0
        || quotation.service_content_revision > MAX_SAFE_INTEGER
        || trim_text(&quotation.title).is_empty()
        || !bounded(&quotation.title, 160)
        || trim_text(&quotation.client_name).is_empty()
        || !bounded(&quotation.client_name, 160)
        || !bounded(&quotation.contact_name, 160)
        || !bounded(&quotation.email, 320)
        || !bounded(&quotation.phone, 100)
        || !bounded(&quotation.customer_text, 160)
        || !bounded(&quotation.terms, 6000)
        || !language_valid(&quotation.language)
        || quotation.currency != "DZD"
        || !bounded(&quotation.created_at, 64)
        || chrono::DateTime::parse_from_rfc3339(&quotation.created_at).is_err()
    {
        return Err("Invalid quotation identity, source facts, language or timestamp".into());
    }
    if validate_lines(&quotation.lines)? != quotation.total_centimes {
        return Err("The saved quotation total does not match its supplied lines".into());
    }
    if serde_json::to_vec(quotation)
        .map_err(|error| error.to_string())?
        .len()
        > MAX_SNAPSHOT_BYTES
    {
        return Err("This quotation exceeds the 100,000-byte storage limit".into());
    }
    Ok(())
}

fn ensure_project(db: &Database, project_id: &str) -> Result<(), String> {
    if !valid_id(project_id) {
        return Err("Invalid originating project identity".into());
    }
    let exists: bool = db
        .conn
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM workspace_records WHERE kind='project' AND id=?1)",
            params![project_id],
            |row| row.get(0),
        )
        .map_err(|error| error.to_string())?;
    if exists {
        Ok(())
    } else {
        Err("The originating project no longer exists".into())
    }
}

fn list(db: &Database, project_id: &str) -> Result<ClientQuotationList, String> {
    ensure_project(db, project_id)?;
    let mut statement = db.conn.prepare(
        "SELECT id,project_id,title,data FROM workspace_records WHERE kind=?1 AND project_id=?2 ORDER BY updated_at DESC,id LIMIT 201",
    ).map_err(|error| error.to_string())?;
    let rows = statement
        .query_map(params![KIND, project_id], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, Option<String>>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
            ))
        })
        .map_err(|error| error.to_string())?;
    let mut result = ClientQuotationList {
        records: Vec::new(),
        issues: Vec::new(),
    };
    let mut ids = HashSet::new();
    let mut count = 0;
    for row in rows {
        count += 1;
        let (id, owner, title, raw) = row.map_err(|error| error.to_string())?;
        let record = if raw.len() <= MAX_SNAPSHOT_BYTES {
            serde_json::from_str::<ClientQuotation>(&raw)
                .ok()
                .filter(|quotation| {
                    quotation.id == id
                        && quotation.project_id == project_id
                        && owner.as_deref() == Some(project_id)
                        && quotation.title == title
                        && validate_snapshot(quotation).is_ok()
                        && uuid::Uuid::parse_str(&quotation.id)
                            .is_ok_and(|identity| ids.insert(identity))
                })
        } else {
            None
        };
        if let Some(record) = record {
            if result.records.len() < MAX_PROJECT_RECORDS {
                result.records.push(record);
            }
        } else {
            result.issues.push(
                "A saved quotation could not be read safely; its original record was retained"
                    .into(),
            );
        }
    }
    if count > MAX_PROJECT_RECORDS {
        result.issues.push(
            "This project exceeds the 200-quotation limit; saved records were retained".into(),
        );
    }
    Ok(result)
}

fn load_client(db: &Database, request: &CreateClientQuotation) -> Result<ClientLead, String> {
    let source: Option<(Option<String>, String)> = db
        .conn
        .query_row(
            "SELECT project_id,data FROM workspace_records WHERE kind='client-lead' AND id=?1",
            params![request.client_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()
        .map_err(|error| error.to_string())?;
    let (owner, raw) = source.ok_or("The selected saved client no longer exists")?;
    if raw.len() > 250_000 {
        return Err("The saved client exceeds its storage limit; original retained".into());
    }
    let client: ClientLead = serde_json::from_str(&raw)
        .map_err(|_| "The saved client could not be read; original retained")?;
    client_acquisition::validate(&client)?;
    if owner.as_deref() != Some(request.project_id.as_str())
        || client.project_id != request.project_id
        || client.id != request.client_id
        || client.revision != request.expected_client_revision
        || client.revision == 0
    {
        return Err("The selected client changed or belongs to another project; reload and compare your draft".into());
    }
    Ok(client)
}

fn load_service(
    db: &Database,
    request: &CreateClientQuotation,
) -> Result<(ServiceSource, Vec<QuotationLine>, u64), String> {
    let row: Option<(Option<String>, String, String)> = db
        .conn
        .query_row(
            "SELECT project_id,title,data FROM workspace_records WHERE kind='item' AND id=?1",
            params![request.service.id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .optional()
        .map_err(|error| error.to_string())?;
    let (owner, title, raw) =
        row.ok_or("The selected saved service engagement no longer exists")?;
    if raw.len() > 2_000_000 {
        return Err("The saved service exceeds its storage limit; original retained".into());
    }
    let item: Value = serde_json::from_str(&raw)
        .map_err(|_| "The saved service could not be read; original retained")?;
    if owner.as_deref() != Some(request.project_id.as_str())
        || item.get("projectId").and_then(Value::as_str) != Some(request.project_id.as_str())
        || item.get("id").and_then(Value::as_str) != Some(request.service.id.as_str())
        || item.get("type").and_then(Value::as_str) != Some("task")
        || item.get("tag").and_then(Value::as_str) != Some(SERVICE_TAG)
        || item.get("title").and_then(Value::as_str) != Some(title.as_str())
        || title != request.service.title
        || item.get("description").and_then(Value::as_str)
            != Some(request.service.description.as_str())
    {
        return Err("The selected service changed or belongs to another project; reload its saved quotation".into());
    }
    let source: ServiceSource = serde_json::from_str(&request.service.description)
        .map_err(|_| "The saved service quotation could not be read; original retained")?;
    if source.version != 1
        || source.revision == 0
        || source.revision > MAX_SAFE_INTEGER
        || source.content_revision == 0
        || source.content_revision > MAX_SAFE_INTEGER
        || trim_text(&source.title).is_empty()
        || !bounded(trim_text(&source.title), 160)
        || !bounded(&source.client, 160)
        || !bounded(&source.terms, 6000)
        || source.quote.len() > 40
    {
        return Err("Invalid saved service quotation version, revision or text".into());
    }
    let lines = source
        .quote
        .iter()
        .map(|line| {
            Ok(QuotationLine {
                id: line.id.clone(),
                label: line.label.clone(),
                quantity: line.quantity,
                unit_centimes: price_centimes(&line.unit_price)?,
            })
        })
        .collect::<Result<Vec<_>, String>>()?;
    let total = validate_lines(&lines)?;
    Ok((source, lines, total))
}

fn create(db: &Database, request: CreateClientQuotation) -> Result<ClientQuotation, String> {
    if !valid_uuid(&request.id)
        || !valid_uuid(&request.client_id)
        || !valid_id(&request.project_id)
        || request.expected_client_revision == 0
        || request.expected_client_revision > MAX_CLIENT_REVISION
        || !valid_id(&request.service.id)
        || request.service.project_id != request.project_id
        || trim_text(&request.service.title).is_empty()
        || !bounded(&request.service.title, 1000)
        || request.service.description.len() > MAX_SOURCE_BYTES
        || !language_valid(&request.language)
    {
        return Err("Invalid quotation request, source checkpoint or language".into());
    }
    // Immediate ownership of the write transaction prevents cross-process changes
    // between the checked source rows and the new immutable snapshot.
    let transaction = Transaction::new_unchecked(&db.conn, TransactionBehavior::Immediate)
        .map_err(|error| error.to_string())?;
    let history = list(db, &request.project_id)?;
    if !history.issues.is_empty() {
        return Err(
            "Saved quotations need recovery before preparing another; original records retained"
                .into(),
        );
    }
    if history.records.len() >= MAX_PROJECT_RECORDS {
        return Err("This project has reached the 200-quotation limit".into());
    }
    let duplicate: bool = db
        .conn
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM workspace_records WHERE kind=?1 AND lower(id)=lower(?2))",
            params![KIND, request.id],
            |row| row.get(0),
        )
        .map_err(|error| error.to_string())?;
    if duplicate {
        return Err(
            "This quotation identity already exists; saved snapshots cannot be overwritten".into(),
        );
    }
    let client = load_client(db, &request)?;
    let (source, lines, total) = load_service(db, &request)?;
    let quotation = ClientQuotation {
        version: 1,
        id: request.id,
        project_id: request.project_id,
        client_id: request.client_id,
        client_revision: client.revision,
        client_name: client.name,
        contact_name: client.contact_name,
        email: client.email,
        phone: client.phone,
        service_item_id: request.service.id,
        service_revision: source.revision,
        service_content_revision: source.content_revision,
        title: trim_text(&source.title).to_string(),
        customer_text: source.client,
        language: request.language,
        currency: "DZD".into(),
        created_at: chrono::Utc::now().to_rfc3339(),
        lines,
        terms: source.terms,
        total_centimes: total,
    };
    validate_snapshot(&quotation)?;
    let raw = serde_json::to_string(&quotation).map_err(|error| error.to_string())?;
    db.conn.execute(
        "INSERT INTO workspace_records(kind,id,project_id,title,data,updated_at) VALUES(?1,?2,?3,?4,?5,unixepoch())",
        params![KIND, quotation.id, quotation.project_id, quotation.title, raw],
    ).map_err(|error| error.to_string())?;
    transaction.commit().map_err(|error| error.to_string())?;
    Ok(quotation)
}

#[tauri::command]
pub fn list_client_quotations(
    project_id: String,
    state: tauri::State<'_, AppState>,
) -> Result<ClientQuotationList, String> {
    list(
        &*state.agent.db.lock().map_err(|error| error.to_string())?,
        &project_id,
    )
}

#[tauri::command]
pub fn create_client_quotation(
    request: CreateClientQuotation,
    state: tauri::State<'_, AppState>,
) -> Result<ClientQuotation, String> {
    create(
        &*state.agent.db.lock().map_err(|error| error.to_string())?,
        request,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const CLIENT_ID: &str = "2fa1d71a-c1bc-4d2e-b686-d88756883003";
    const LINE_ID: &str = "9d9f1370-ae51-4210-bb9f-46c1a19d5ba0";

    fn fixture() -> (Database, CreateClientQuotation) {
        let db = Database::open_in_memory().expect("Test database");
        db.workspace_save("project", &json!({"id":"p","name":"Client work"}))
            .expect("Project");
        let lead = json!({"version":1,"id":CLIENT_ID,"projectId":"p","revision":1,"name":"Client عربي","stage":"research","contactName":"Nom fourni","email":"owner@example.com","phone":"+213 555 00 00 00","website":"","sourceIds":[],"opportunity":"","scope":"Website","budget":"","timeline":"","proposal":"","outreach":"","followUpDate":"","nextAction":"","websiteProjectId":"","previewUrl":"","delivery":{"scopeApproved":false,"previewReviewed":false,"filesDelivered":false,"acceptanceRecorded":false},"createdAt":"2026-11-13T00:00:00Z","updatedAt":"2026-11-13T00:00:00Z"});
        put(
            &db,
            "client-lead",
            CLIENT_ID,
            "p",
            "Client عربي",
            &lead.to_string(),
        );
        let description = json!({"version":1,"revision":7,"contentRevision":4,"title":"Devis عربي","client":"Customer supplied separately","terms":"Conditions fournies\nشروط","quote":[{"id":LINE_ID,"label":"Création الموقع","quantity":3,"unitPrice":"12,35"}]}).to_string();
        db.workspace_save("item", &json!({"id":"service/existing","projectId":"p","type":"task","tag":SERVICE_TAG,"title":"Devis عربي","status":"todo","description":description})).expect("Service");
        let request = CreateClientQuotation {
            id: uuid::Uuid::now_v7().to_string(),
            project_id: "p".into(),
            client_id: CLIENT_ID.into(),
            expected_client_revision: 1,
            service: ServiceCheckpoint {
                id: "service/existing".into(),
                project_id: "p".into(),
                title: "Devis عربي".into(),
                description,
            },
            language: "fr".into(),
        };
        (db, request)
    }

    fn put(db: &Database, kind: &str, id: &str, project: &str, title: &str, raw: &str) {
        db.conn.execute("INSERT OR REPLACE INTO workspace_records(kind,id,project_id,title,data,updated_at) VALUES(?1,?2,?3,?4,?5,unixepoch())",
            params![kind,id,project,title,raw]).expect("Fixture row");
    }

    fn edit_service(
        db: &Database,
        request: &mut CreateClientQuotation,
        edit: impl FnOnce(&mut Value),
    ) {
        let mut description: Value =
            serde_json::from_str(&request.service.description).expect("Service JSON");
        edit(&mut description);
        request.service.description = description.to_string();
        db.workspace_save("item", &json!({"id":request.service.id,"projectId":request.project_id,"type":"task","tag":SERVICE_TAG,"title":request.service.title,"status":"todo","description":request.service.description})).expect("Edited service");
    }

    #[test]
    fn exact_saved_facts_and_centimes_are_frozen_without_client_migration() {
        let (db, request) = fixture();
        let before: String = db
            .conn
            .query_row(
                "SELECT data FROM workspace_records WHERE kind='client-lead' AND id=?1",
                params![CLIENT_ID],
                |row| row.get(0),
            )
            .expect("Before client");
        let quotation = create(&db, request).expect("Prepare");
        assert_eq!(quotation.client_name, "Client عربي");
        assert_eq!(quotation.contact_name, "Nom fourni");
        assert_eq!(quotation.phone, "+213 555 00 00 00");
        assert_eq!(quotation.customer_text, "Customer supplied separately");
        assert_eq!(
            (
                quotation.service_revision,
                quotation.service_content_revision
            ),
            (7, 4)
        );
        assert_eq!(
            (quotation.lines[0].unit_centimes, quotation.total_centimes),
            (1235, 3705)
        );
        assert_eq!(quotation.terms, "Conditions fournies\nشروط");
        assert_eq!(list(&db, "p").expect("List").records, vec![quotation]);
        let after: String = db
            .conn
            .query_row(
                "SELECT data FROM workspace_records WHERE kind='client-lead' AND id=?1",
                params![CLIENT_ID],
                |row| row.get(0),
            )
            .expect("After client");
        assert_eq!(before, after);
        let snapshot = db.workspace_snapshot().expect("Old workspace shape");
        assert_eq!(snapshot.projects.len(), 1);
        assert_eq!(snapshot.items.len(), 1);
        assert_eq!(snapshot.items[0]["id"], "service/existing");
    }

    #[test]
    fn stale_client_and_same_name_cross_project_sources_are_rejected() {
        let (db, request) = fixture();
        let mut stale = request.clone();
        stale.expected_client_revision = 2;
        assert!(create(&db, stale).is_err());
        db.workspace_save("project", &json!({"id":"q","name":"Client work"}))
            .expect("Other project");
        let mut foreign = request.clone();
        foreign.project_id = "q".into();
        foreign.service.project_id = "q".into();
        assert!(create(&db, foreign).is_err());
        let raw: String = db
            .conn
            .query_row(
                "SELECT data FROM workspace_records WHERE kind='item' AND id=?1",
                params![request.service.id],
                |row| row.get(0),
            )
            .expect("Service");
        db.conn
            .execute(
                "UPDATE workspace_records SET project_id='q' WHERE kind='item' AND id=?1",
                params![request.service.id],
            )
            .expect("Inconsistent owner");
        assert!(create(&db, request).is_err());
        assert_eq!(db.conn.query_row("SELECT data FROM workspace_records WHERE kind='item' AND id='service/existing'", [], |row| row.get::<_,String>(0)).expect("Source retained"), raw);
        assert!(list(&db, "p").expect("No quote").records.is_empty());
    }

    #[test]
    fn changed_raw_source_and_title_reject_even_without_revision_increment() {
        let (db, mut request) = fixture();
        let old = request.clone();
        edit_service(&db, &mut request, |source| {
            source["quote"][0]["unitPrice"] = json!("99.99")
        });
        assert!(create(&db, old).is_err());
        let quotation = create(&db, request.clone()).expect("Current source");
        assert_eq!(quotation.service_revision, 7);
        assert_eq!(quotation.lines[0].unit_centimes, 9999);
        request.id = uuid::Uuid::now_v7().to_string();
        db.conn
            .execute(
                "UPDATE workspace_records SET title='Renamed' WHERE kind='item' AND id=?1",
                params![request.service.id],
            )
            .expect("Changed title");
        assert!(create(&db, request).is_err());
        assert_eq!(
            list(&db, "p").expect("Original snapshot").records,
            vec![quotation]
        );
    }

    #[test]
    fn exact_json_whitespace_is_part_of_the_source_checkpoint() {
        let (db, mut request) = fixture();
        let original = request.service.description.clone();
        request.service.description = format!(" {original} ");
        assert!(create(&db, request).is_err());
    }

    #[test]
    fn javascript_trim_and_standard_uuid_forms_match_frontend_sources() {
        assert_eq!(
            price_centimes("\u{feff}12,35\u{feff}").expect("BOM whitespace"),
            1235
        );
        assert!(price_centimes("\u{0085}12,35\u{0085}").is_err());
        let (db, mut request) = fixture();
        edit_service(&db, &mut request, |source| {
            source["title"] = json!(format!("{}Devis عربي{}", " ".repeat(160), "\u{feff}"));
        });
        let quotation = create(&db, request.clone()).expect("Title trimmed before bound");
        assert_eq!(quotation.title, "Devis عربي");
        let mut case_duplicate = request.clone();
        case_duplicate.id = quotation.id.to_uppercase();
        assert!(create(&db, case_duplicate).is_err());
        request.id = uuid::Uuid::now_v7().simple().to_string();
        assert!(create(&db, request).is_err());
        let (db, mut request) = fixture();
        edit_service(&db, &mut request, |source| {
            source["quote"][0]["label"] = json!("\u{feff}")
        });
        assert!(create(&db, request).is_err());
    }

    #[test]
    fn duplicate_snapshot_and_generic_mutation_cannot_change_history() {
        let (db, request) = fixture();
        let quotation = create(&db, request.clone()).expect("Prepare");
        assert!(create(&db, request).is_err());
        let mut changed = serde_json::to_value(&quotation).expect("JSON");
        changed["name"] = json!("Overwrite");
        changed["totalCentimes"] = json!(0);
        assert!(db.workspace_save(KIND, &changed).is_err());
        assert!(db.workspace_delete(KIND, &quotation.id).is_err());
        assert_eq!(list(&db, "p").expect("Retained").records, vec![quotation]);
    }

    #[test]
    fn separate_client_and_service_removal_retains_history_project_removal_cascades() {
        let (db, request) = fixture();
        let quotation = create(&db, request.clone()).expect("Prepare");
        db.workspace_delete("client-lead", CLIENT_ID)
            .expect("Remove client only");
        db.workspace_delete("item", &request.service.id)
            .expect("Remove service only");
        assert_eq!(
            list(&db, "p").expect("History without source").records,
            vec![quotation]
        );
        assert!(create(
            &db,
            CreateClientQuotation {
                id: uuid::Uuid::now_v7().to_string(),
                ..request
            }
        )
        .is_err());
        db.workspace_delete("project", "p")
            .expect("Explicit whole-project removal");
        assert_eq!(
            db.conn
                .query_row(
                    "SELECT count(*) FROM workspace_records WHERE kind=?1",
                    params![KIND],
                    |row| row.get::<_, u64>(0)
                )
                .expect("Count"),
            0
        );
    }

    #[test]
    fn corrupt_history_does_not_hide_readable_exports_and_blocks_new_creation() {
        let (db, mut request) = fixture();
        let quotation = create(&db, request.clone()).expect("Prepare");
        let broken_id = uuid::Uuid::now_v7().to_string();
        let broken_raw = json!({"version":2,"id":broken_id,"private":"retained"}).to_string();
        put(&db, KIND, &broken_id, "p", "Broken", &broken_raw);
        let listed = list(&db, "p").expect("Readable list");
        assert_eq!(listed.records, vec![quotation]);
        assert_eq!(listed.issues.len(), 1);
        request.id = uuid::Uuid::now_v7().to_string();
        assert!(create(&db, request).is_err());
        assert_eq!(
            db.conn
                .query_row(
                    "SELECT data FROM workspace_records WHERE kind=?1 AND id=?2",
                    params![KIND, broken_id],
                    |row| row.get::<_, String>(0)
                )
                .expect("Original"),
            broken_raw
        );
        assert!(db
            .workspace_search("retained")
            .expect("Search")
            .iter()
            .all(|row| row["kind"] != KIND));
    }

    #[test]
    fn inconsistent_stored_snapshot_identity_or_total_is_retained_as_an_issue() {
        let (db, request) = fixture();
        let quotation = create(&db, request).expect("Prepare");
        let mut malformed = quotation.clone();
        malformed.total_centimes += 1;
        put(
            &db,
            KIND,
            &quotation.id,
            "p",
            &quotation.title,
            &serde_json::to_string(&malformed).expect("JSON"),
        );
        let listed = list(&db, "p").expect("List");
        assert!(listed.records.is_empty());
        assert_eq!(listed.issues.len(), 1);
        put(
            &db,
            KIND,
            &quotation.id,
            "p",
            "Different title",
            &serde_json::to_string(&quotation).expect("JSON"),
        );
        assert_eq!(list(&db, "p").expect("Title issue").issues.len(), 1);
    }

    #[test]
    fn service_versions_revisions_line_ids_labels_and_quantities_fail_closed() {
        for (field, value) in [
            ("version", json!(2)),
            ("revision", json!(0)),
            ("revision", json!(MAX_SAFE_INTEGER + 1)),
            ("contentRevision", json!(0)),
        ] {
            let (db, mut request) = fixture();
            edit_service(&db, &mut request, |source| source[field] = value);
            assert!(create(&db, request).is_err());
        }
        for (field, value) in [
            ("id", json!("bad")),
            ("label", json!("  \n ")),
            ("label", json!("x".repeat(241))),
            ("quantity", json!(0)),
            ("quantity", json!(-1)),
            ("quantity", json!(1.5)),
            ("quantity", json!(100_001)),
            ("unitPrice", json!("1.001")),
        ] {
            let (db, mut request) = fixture();
            edit_service(&db, &mut request, |source| {
                source["quote"][0][field] = value
            });
            assert!(create(&db, request).is_err());
        }
        let (db, mut request) = fixture();
        edit_service(&db, &mut request, |source| {
            let duplicate = source["quote"][0].clone();
            source["quote"]
                .as_array_mut()
                .expect("Lines")
                .push(duplicate);
        });
        assert!(create(&db, request).is_err());
        let (db, mut request) = fixture();
        edit_service(&db, &mut request, |source| source["quote"] = json!([]));
        assert!(create(&db, request).is_err());
    }

    #[test]
    fn integer_math_accepts_exact_comma_period_prices_and_rejects_overflow() {
        for (text, expected) in [
            ("0", 0),
            ("00001,2", 120),
            ("12.35", 1235),
            (" 12,35 ", 1235),
            ("999999999.99", MAX_UNIT_CENTIMES),
        ] {
            assert_eq!(price_centimes(text).expect("Exact amount"), expected);
        }
        for text in [
            "-1",
            "1e2",
            "1.001",
            "1,2,3",
            "1.",
            ".5",
            "1000000000",
            "١٢,٣٥",
        ] {
            assert!(price_centimes(text).is_err());
        }
        let lines = vec![QuotationLine {
            id: LINE_ID.into(),
            label: "Largest supplied price".into(),
            quantity: 100_000,
            unit_centimes: MAX_UNIT_CENTIMES,
        }];
        assert!(validate_lines(&lines).is_err());
        let quantity = MAX_SAFE_INTEGER / MAX_UNIT_CENTIMES;
        let remainder = MAX_SAFE_INTEGER - MAX_UNIT_CENTIMES * quantity;
        let mut exact = vec![
            QuotationLine {
                id: LINE_ID.into(),
                label: "First supplied amount".into(),
                quantity,
                unit_centimes: MAX_UNIT_CENTIMES,
            },
            QuotationLine {
                id: uuid::Uuid::now_v7().to_string(),
                label: "Remaining supplied amount".into(),
                quantity: 1,
                unit_centimes: remainder,
            },
        ];
        assert_eq!(
            validate_lines(&exact).expect("Exact safe ceiling"),
            MAX_SAFE_INTEGER
        );
        exact[1].unit_centimes += 1;
        assert!(validate_lines(&exact).is_err());
        let (db, mut request) = fixture();
        edit_service(&db, &mut request, |source| {
            source["quote"][0]["quantity"] = json!(100_000);
            source["quote"][0]["unitPrice"] = json!("999999999.99");
        });
        assert!(create(&db, request).is_err());
    }

    #[test]
    fn utf8_snapshot_storage_bound_and_project_capacity_never_evict() {
        let (db, mut request) = fixture();
        edit_service(&db, &mut request, |source| {
            source["terms"] = json!("ش".repeat(6000));
            source["quote"]=json!((0..40).map(|_|json!({"id":uuid::Uuid::now_v7().to_string(),"label":"😀".repeat(120),"quantity":1,"unitPrice":"1"})).collect::<Vec<_>>());
        });
        // Valid field lengths do not weaken the whole-record byte limit.
        let quotation = create(&db, request.clone()).expect("Bounded multilingual record");
        let mut oversized = quotation.clone();
        // Escaped controls can exceed the byte limit while every field remains bounded.
        oversized.client_name = "\u{1}".repeat(160);
        oversized.contact_name = "\u{1}".repeat(160);
        oversized.customer_text = "\u{1}".repeat(160);
        oversized.email = "\u{1}".repeat(320);
        oversized.phone = "\u{1}".repeat(100);
        oversized.terms = "\u{1}".repeat(6000);
        for line in &mut oversized.lines {
            line.label = "\u{1}".repeat(240);
        }
        assert!(serde_json::to_vec(&oversized).expect("Bytes").len() > MAX_SNAPSHOT_BYTES);
        assert!(validate_snapshot(&oversized).is_err());
        for _ in 1..MAX_PROJECT_RECORDS {
            let mut retained = quotation.clone();
            retained.id = uuid::Uuid::now_v7().to_string();
            put(
                &db,
                KIND,
                &retained.id,
                "p",
                &retained.title,
                &serde_json::to_string(&retained).expect("JSON"),
            );
        }
        request.id = uuid::Uuid::now_v7().to_string();
        assert!(create(&db, request).is_err());
        let listed = list(&db, "p").expect("Full history");
        assert_eq!(listed.records.len(), MAX_PROJECT_RECORDS);
        assert!(listed.issues.is_empty());
        let mut extra = quotation;
        extra.id = uuid::Uuid::now_v7().to_string();
        put(
            &db,
            KIND,
            &extra.id,
            "p",
            &extra.title,
            &serde_json::to_string(&extra).expect("Overflow fixture"),
        );
        let listed = list(&db, "p").expect("Oversized history retained");
        assert_eq!(listed.records.len(), MAX_PROJECT_RECORDS);
        assert_eq!(listed.issues.len(), 1);
        assert_eq!(
            db.conn
                .query_row(
                    "SELECT count(*) FROM workspace_records WHERE kind=?1",
                    params![KIND],
                    |row| row.get::<_, usize>(0)
                )
                .expect("Retained count"),
            201
        );
    }

    #[test]
    fn absent_project_client_service_and_wrong_item_type_cannot_prepare() {
        for kind in ["project", "client-lead", "item"] {
            let (db, request) = fixture();
            let id = match kind {
                "project" => "p",
                "client-lead" => CLIENT_ID,
                _ => "service/existing",
            };
            db.workspace_delete(kind, id).expect("Remove source");
            assert!(create(&db, request).is_err());
        }
        let (db, request) = fixture();
        db.workspace_save("item",&json!({"id":request.service.id,"projectId":"p","title":request.service.title,"type":"note","status":"todo","tag":SERVICE_TAG,"description":request.service.description})).expect("Wrong type");
        assert!(create(&db, request).is_err());
    }

    #[test]
    fn corrupt_client_and_service_tag_identity_preserve_original_rows() {
        let (db, request) = fixture();
        let raw: String = db
            .conn
            .query_row(
                "SELECT data FROM workspace_records WHERE kind='client-lead' AND id=?1",
                params![CLIENT_ID],
                |row| row.get(0),
            )
            .expect("Client");
        let mut client: Value = serde_json::from_str(&raw).expect("Client JSON");
        client["version"] = json!(2);
        let corrupt = client.to_string();
        put(&db, "client-lead", CLIENT_ID, "p", "Client عربي", &corrupt);
        assert!(create(&db, request).is_err());
        assert_eq!(
            db.conn
                .query_row(
                    "SELECT data FROM workspace_records WHERE kind='client-lead' AND id=?1",
                    params![CLIENT_ID],
                    |row| row.get::<_, String>(0)
                )
                .expect("Retained client"),
            corrupt
        );
        for field in ["tag", "id", "projectId"] {
            let (db, request) = fixture();
            let raw: String = db
                .conn
                .query_row(
                    "SELECT data FROM workspace_records WHERE kind='item' AND id=?1",
                    params![request.service.id],
                    |row| row.get(0),
                )
                .expect("Service");
            let mut source: Value = serde_json::from_str(&raw).expect("Source JSON");
            source[field] = json!("different");
            let corrupt = source.to_string();
            put(
                &db,
                "item",
                &request.service.id,
                "p",
                &request.service.title,
                &corrupt,
            );
            assert!(create(&db, request).is_err());
            assert_eq!(db.conn.query_row("SELECT data FROM workspace_records WHERE kind='item' AND id='service/existing'",[],|row|row.get::<_,String>(0)).expect("Retained service"),corrupt);
            assert!(list(&db, "p").expect("No new quotation").records.is_empty());
        }
    }

    #[test]
    fn deeply_nested_unknown_quotation_is_recoverable_without_blocking_workspace() {
        let (db, request) = fixture();
        let quotation = create(&db, request).expect("Readable quotation");
        let id = uuid::Uuid::now_v7().to_string();
        let deep = format!("{{\"payload\":{}0{}}}", "[".repeat(150), "]".repeat(150));
        assert!(serde_json::from_str::<Value>(&deep).is_err());
        put(&db, KIND, &id, "p", "Deep corrupt quotation", &deep);
        let snapshot = db
            .workspace_snapshot()
            .expect("Supported workspace still reads");
        assert_eq!(snapshot.projects.len(), 1);
        assert_eq!(snapshot.items.len(), 1);
        let listed = list(&db, "p").expect("Dedicated recovery list");
        assert_eq!(listed.records, vec![quotation]);
        assert_eq!(listed.issues.len(), 1);
        assert_eq!(
            db.conn
                .query_row(
                    "SELECT data FROM workspace_records WHERE kind=?1 AND id=?2",
                    params![KIND, id],
                    |row| row.get::<_, String>(0)
                )
                .expect("Deep original"),
            deep
        );
    }
}
