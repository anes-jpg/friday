//! Native-owned work-context preparation and content-free delivery receipts.
//! The private host selects scope from the live root/member binding. Runtime
//! snapshots remain in the Harness log; this journal stores provenance only.

use super::{
    goals, require_session, resolve_authority, verify_actor_proof, Authority, DshHostActions,
};
use crate::dsh_provider::WORK_CONTEXT_BYTE_LIMIT;
use crate::memory::db::Database;
use crate::memory::runs::now_ms;
use crate::work_context::{WorkContextRequest, WorkContextScope};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

const MAX_QUERY_BYTES: usize = 48 * 1024;
const MAX_SAFE_INTEGER: u64 = 9_007_199_254_740_991;
const SESSION_HISTORY: i64 = 100;
const RUNTIME_HISTORY: i64 = 1000;

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DshContextPrepare {
    pub sdk_session_id: String,
    pub member_binding_id: Option<String>,
    pub root_sdk_session_id: Option<String>,
    pub turn: u64,
    pub step: u64,
    pub query: String,
    pub max_context_bytes: usize,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DshContextCommit {
    pub sdk_session_id: String,
    pub member_binding_id: Option<String>,
    pub root_sdk_session_id: Option<String>,
    pub request_id: String,
    pub fingerprint: String,
    pub turn: u64,
    pub step: u64,
    pub delivery: String,
    pub context_event_seq: Option<u64>,
    pub request_event_seq: Option<u64>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DshContextSource {
    pub node_id: String,
    pub fingerprint: String,
    pub bytes: usize,
    pub protected: bool,
    pub compacted: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DshContextReceipt {
    pub request_id: String,
    pub session_id: String,
    pub sdk_session_id: String,
    pub runtime_id: String,
    pub runtime_generation: String,
    pub member_binding_id: Option<String>,
    pub root_sdk_session_id: Option<String>,
    pub thread_id: String,
    pub project_id: Option<String>,
    pub expected_project_root: Option<String>,
    pub provider_fingerprint: String,
    pub turn: u64,
    pub step: u64,
    pub policy_revision: u64,
    pub fingerprint: String,
    pub delivery: String,
    pub context_event_seq: Option<u64>,
    pub request_event_seq: Option<u64>,
    pub included: Vec<DshContextSource>,
    pub used_bytes: usize,
    pub budget_bytes: usize,
    pub created_at: i64,
    pub updated_at: i64,
}

fn validate_frame(turn: u64, step: u64) -> Result<(), String> {
    if turn == 0 || step == 0 || turn > MAX_SAFE_INTEGER || step > MAX_SAFE_INTEGER {
        return Err("Work context requires an exact positive safe-integer turn and step".into());
    }
    Ok(())
}

fn valid_fingerprint(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

impl DshContextPrepare {
    fn validate(&self) -> Result<(), String> {
        super::valid_id(&self.sdk_session_id, "SDK session")?;
        validate_frame(self.turn, self.step)?;
        if self.query.len() > MAX_QUERY_BYTES
            || self
                .query
                .chars()
                .any(|c| c.is_control() && !matches!(c, '\n' | '\r' | '\t'))
            || !(4096..=WORK_CONTEXT_BYTE_LIMIT).contains(&self.max_context_bytes)
        {
            return Err(
                "Work context query or effective byte budget exceeds the native bound".into(),
            );
        }
        Ok(())
    }
}

impl DshContextCommit {
    fn validate(&self) -> Result<(), String> {
        super::valid_id(&self.sdk_session_id, "SDK session")?;
        uuid::Uuid::parse_str(&self.request_id)
            .map_err(|_| "Work context receipt requires its prepared UUID")?;
        validate_frame(self.turn, self.step)?;
        if !valid_fingerprint(&self.fingerprint) {
            return Err("Work context receipt fingerprint is invalid".into());
        }
        match (self.delivery.as_str(), self.context_event_seq, self.request_event_seq) {
            ("submitted", Some(context), Some(request)) if context < request && request <= MAX_SAFE_INTEGER => Ok(()),
            ("uncertain", None, None) => Ok(()),
            _ => Err("Context submission requires its retained snapshot and later actual model-attempt event".into()),
        }
    }
}

fn initialize(db: &Database) -> Result<(), String> {
    db.conn.execute_batch("CREATE TABLE IF NOT EXISTS dsh_context_receipts (
        sequence INTEGER PRIMARY KEY AUTOINCREMENT, request_id TEXT NOT NULL UNIQUE,
        session_id TEXT NOT NULL, record TEXT NOT NULL
    ); CREATE INDEX IF NOT EXISTS dsh_context_receipts_owner ON dsh_context_receipts(session_id,sequence);")
        .map_err(|error| error.to_string())
}

fn persist(db: &Database, receipt: &DshContextReceipt, insert: bool) -> Result<(), String> {
    let record =
        serde_json::to_string(receipt).map_err(|_| "Cannot encode work-context provenance")?;
    if record.len() > 256 * 1024 {
        return Err("Work-context provenance exceeds its native journal bound".into());
    }
    if insert {
        db.conn
            .execute(
                "INSERT INTO dsh_context_receipts(request_id,session_id,record) VALUES(?1,?2,?3)",
                params![receipt.request_id, receipt.session_id, record],
            )
            .map_err(|error| error.to_string())?;
        db.conn.execute("DELETE FROM dsh_context_receipts WHERE session_id=?1 AND sequence NOT IN
            (SELECT sequence FROM dsh_context_receipts WHERE session_id=?1 ORDER BY sequence DESC LIMIT ?2)",
            params![receipt.session_id, SESSION_HISTORY]).map_err(|error| error.to_string())?;
        db.conn
            .execute(
                "DELETE FROM dsh_context_receipts WHERE sequence NOT IN
            (SELECT sequence FROM dsh_context_receipts ORDER BY sequence DESC LIMIT ?1)",
                params![RUNTIME_HISTORY],
            )
            .map_err(|error| error.to_string())?;
    } else {
        let changed = db
            .conn
            .execute(
                "UPDATE dsh_context_receipts SET record=?2 WHERE request_id=?1",
                params![receipt.request_id, record],
            )
            .map_err(|error| error.to_string())?;
        if changed != 1 {
            return Err("The prepared work-context receipt is no longer retained".into());
        }
    }
    Ok(())
}

fn matches_authority(receipt: &DshContextReceipt, authority: &Authority) -> bool {
    receipt.runtime_id == authority.runtime.id
        && receipt.runtime_generation == authority.runtime.generation
        && receipt.session_id == authority.session.id
        && receipt.sdk_session_id == authority.actor_sdk_id()
        && receipt.member_binding_id.as_deref() == authority.member_id()
        && receipt.root_sdk_session_id.as_deref() == authority.member_root_sdk_id()
        && receipt.thread_id == authority.thread_id()
        && receipt.project_id == authority.session.project_id
        && receipt.expected_project_root == authority.saved_project_root
        && receipt.provider_fingerprint == authority.runtime.fingerprint
}

/// Read provenance only. No runtime is started, no packet is reconstructed and
/// this path never writes or initializes the journal it inspects.
pub(crate) fn read_receipts(
    db: &Database,
    scope: &WorkContextScope,
    session_id: Option<&str>,
    limit: usize,
) -> Result<Vec<DshContextReceipt>, String> {
    crate::work_context::validate_scope(db, scope)?;
    if let Some(id) = session_id {
        super::valid_id(id, "context-history session")?;
        let session = require_session(db, id, scope.project_id.as_deref())?;
        if !crate::work_context::same_folder(
            session.root.as_deref(),
            scope.expected_project_root.as_deref(),
        ) {
            return Err("The Harness history belongs to a different saved folder".into());
        }
    }
    let exists: bool = db.conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='dsh_context_receipts')",
        [], |row| row.get(0),
    ).map_err(|error| error.to_string())?;
    if !exists {
        return Ok(Vec::new());
    }
    // The retained runtime journal is already bounded to 1,000 entries. Filter
    // exact saved roots before taking the display limit, so an old root cannot
    // hide newer matching records or make personal history include folders.
    let mut statement = db.conn.prepare(
        "SELECT r.request_id,r.session_id,r.record FROM dsh_context_receipts r
         INNER JOIN dsh_sessions s ON s.id=r.session_id
         WHERE s.project_id IS ?1 AND (?2 IS NULL OR s.id=?2)
         ORDER BY r.sequence DESC LIMIT ?3",
    ).map_err(|error| error.to_string())?;
    let rows = statement.query_map(params![scope.project_id, session_id, RUNTIME_HISTORY], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?, row.get::<_, String>(2)?))
    }).map_err(|error| error.to_string())?;
    let mut receipts = Vec::new();
    for row in rows {
        let (request_id, owner_id, raw) = row.map_err(|error| error.to_string())?;
        if raw.len() > 256 * 1024 {
            return Err("Saved work-context provenance exceeds its read bound".into());
        }
        let receipt: DshContextReceipt = serde_json::from_str(&raw)
            .map_err(|_| "Saved work-context provenance is unreadable".to_string())?;
        let session = require_session(db, &owner_id, scope.project_id.as_deref())?;
        if !crate::work_context::same_folder(session.root.as_deref(), scope.expected_project_root.as_deref())
            || receipt.expected_project_root != scope.expected_project_root
        {
            continue;
        }
        validate_history_receipt(db, &receipt, &request_id, &session)?;
        receipts.push(receipt);
        if receipts.len() == limit.clamp(1, 12) {
            break;
        }
    }
    Ok(receipts)
}

fn validate_history_receipt(
    db: &Database,
    receipt: &DshContextReceipt,
    request_id: &str,
    session: &crate::memory::dsh_sessions::DshSessionRecord,
) -> Result<(), String> {
    uuid::Uuid::parse_str(&receipt.request_id).map_err(|_| "Saved context request identity is invalid")?;
    validate_frame(receipt.turn, receipt.step)?;
    super::valid_id(&receipt.runtime_id, "context runtime")?;
    super::valid_id(&receipt.runtime_generation, "context runtime generation")?;
    super::valid_id(&receipt.sdk_session_id, "context SDK session")?;
    let actor_matches = match (&receipt.member_binding_id, &receipt.root_sdk_session_id) {
        (None, None) => receipt.sdk_session_id == session.sdk_session_id
            && receipt.thread_id == format!("harness-{}", session.id),
        (Some(member), Some(root)) => {
            super::valid_id(member, "context member binding")?;
            root == &session.sdk_session_id
                && super::members::verify_stored_context_actor(db, receipt, session).is_ok()
        }
        _ => false,
    };
    if receipt.request_id != request_id || receipt.session_id != session.id
        || receipt.project_id != session.project_id || !actor_matches
        || !valid_fingerprint(&receipt.fingerprint) || !valid_fingerprint(&receipt.provider_fingerprint)
        || session.provider_fingerprint.as_deref() != Some(receipt.provider_fingerprint.as_str())
        || receipt.policy_revision > MAX_SAFE_INTEGER
        || !(4096..=WORK_CONTEXT_BYTE_LIMIT).contains(&receipt.budget_bytes)
        || receipt.used_bytes > receipt.budget_bytes || receipt.included.len() > 256
        || receipt.created_at < 0 || receipt.updated_at < receipt.created_at
        || receipt.updated_at as u64 > MAX_SAFE_INTEGER
    {
        return Err("Saved work-context provenance has invalid ownership or accounting".into());
    }
    match (receipt.delivery.as_str(), receipt.context_event_seq, receipt.request_event_seq) {
        ("prepared" | "uncertain", None, None) => {}
        ("submitted", Some(context), Some(request)) if context < request && request <= MAX_SAFE_INTEGER => {}
        _ => return Err("Saved work-context delivery evidence is invalid".into()),
    }
    let mut seen = std::collections::HashSet::new();
    let mut source_bytes = 0usize;
    for source in &receipt.included {
        if source.node_id.trim().is_empty() || source.node_id.encode_utf16().count() > 1024
            || source.node_id.chars().any(char::is_control) || !seen.insert(&source.node_id)
            || !valid_fingerprint(&source.fingerprint) || (source.protected && source.compacted)
        {
            return Err("Saved work-context source provenance is invalid".into());
        }
        source_bytes = source_bytes.checked_add(source.bytes)
            .ok_or("Saved work-context source accounting overflowed")?;
    }
    if source_bytes > receipt.used_bytes {
        return Err("Saved work-context source accounting exceeds the prepared context".into());
    }
    Ok(())
}

fn settled(
    mut receipt: DshContextReceipt,
    request: &DshContextCommit,
) -> Result<DshContextReceipt, String> {
    request.validate()?;
    if receipt.request_id != request.request_id
        || receipt.sdk_session_id != request.sdk_session_id
        || receipt.member_binding_id != request.member_binding_id
        || receipt.root_sdk_session_id != request.root_sdk_session_id
        || receipt.fingerprint != request.fingerprint
        || receipt.turn != request.turn
        || receipt.step != request.step
    {
        return Err(
            "Work-context delivery changed its exact preparation, actor, content or driver frame"
                .into(),
        );
    }
    if receipt.delivery != "prepared" {
        if receipt.delivery == request.delivery
            && receipt.context_event_seq == request.context_event_seq
            && receipt.request_event_seq == request.request_event_seq
        {
            return Ok(receipt);
        }
        return Err(
            "A settled work-context receipt cannot be replayed with a different outcome".into(),
        );
    }
    receipt.delivery = request.delivery.clone();
    receipt.context_event_seq = request.context_event_seq;
    receipt.request_event_seq = request.request_event_seq;
    receipt.updated_at = now_ms();
    Ok(receipt)
}

impl DshHostActions {
    pub fn context_prepare(
        &self,
        runtime_id: &str,
        request: DshContextPrepare,
    ) -> Result<Value, String> {
        request.validate()?;
        let state = self.state.lock().map_err(|error| error.to_string())?;
        let runtime = state
            .active
            .as_ref()
            .filter(|runtime| runtime.id == runtime_id)
            .ok_or("Work context belongs to a stopped or replaced native runtime")?;
        let db = self.agent.db.lock().map_err(|error| error.to_string())?;
        let authority = resolve_authority(&db, runtime, &request.sdk_session_id)?;
        verify_actor_proof(
            &authority,
            (
                request.member_binding_id.as_deref(),
                request.root_sdk_session_id.as_deref(),
            ),
        )?;
        goals::guard_runtime(&state, &authority)?;
        initialize(&db)?;
        let mut packet = crate::work_context::prepare_with_budget(
            &db,
            &WorkContextRequest {
                scope: WorkContextScope {
                    project_id: authority.session.project_id.clone(),
                    expected_project_root: authority.saved_project_root.clone(),
                },
                query: request.query,
                selected_node_ids: Vec::new(),
                thread_id: Some(authority.thread_id()),
                harness_session_id: Some(authority.session.id.clone()),
            },
            request.max_context_bytes,
        )?;
        if packet.blocked {
            return Ok(json!({"packet":packet}));
        }
        if packet.text.is_empty() {
            return Ok(json!({"packet":packet}));
        }
        let id = uuid::Uuid::now_v7().to_string();
        packet.request_id = Some(id.clone());
        let now = now_ms();
        let receipt = DshContextReceipt {
            request_id: id,
            session_id: authority.session.id.clone(),
            sdk_session_id: authority.actor_sdk_id().to_owned(),
            runtime_id: runtime.id.clone(),
            runtime_generation: runtime.generation.clone(),
            member_binding_id: authority.member_id().map(str::to_owned),
            root_sdk_session_id: authority.member_root_sdk_id().map(str::to_owned),
            thread_id: authority.thread_id(),
            project_id: authority.session.project_id.clone(),
            expected_project_root: authority.saved_project_root.clone(),
            provider_fingerprint: runtime.fingerprint.clone(),
            turn: request.turn,
            step: request.step,
            policy_revision: packet.policy_revision as u64,
            fingerprint: packet.fingerprint.clone(),
            delivery: "prepared".into(),
            context_event_seq: None,
            request_event_seq: None,
            included: packet
                .included
                .iter()
                .map(|source| DshContextSource {
                    node_id: source.node_id.clone(),
                    fingerprint: source.fingerprint.clone(),
                    bytes: source.bytes as usize,
                    protected: source.protected,
                    compacted: source.compacted,
                })
                .collect(),
            used_bytes: packet.used_bytes as usize,
            budget_bytes: packet.budget_bytes as usize,
            created_at: now,
            updated_at: now,
        };
        persist(&db, &receipt, true)?;
        Ok(json!({"packet":packet,"receipt":receipt}))
    }

    pub fn context_commit(
        &self,
        runtime_id: &str,
        request: DshContextCommit,
    ) -> Result<Value, String> {
        request.validate()?;
        let state = self.state.lock().map_err(|error| error.to_string())?;
        let runtime = state
            .active
            .as_ref()
            .filter(|runtime| runtime.id == runtime_id)
            .ok_or("Work-context delivery belongs to a stopped or replaced native runtime")?;
        let db = self.agent.db.lock().map_err(|error| error.to_string())?;
        let authority = resolve_authority(&db, runtime, &request.sdk_session_id)?;
        verify_actor_proof(
            &authority,
            (
                request.member_binding_id.as_deref(),
                request.root_sdk_session_id.as_deref(),
            ),
        )?;
        initialize(&db)?;
        let raw: Option<String> = db
            .conn
            .query_row(
                "SELECT record FROM dsh_context_receipts WHERE request_id=?1",
                params![request.request_id],
                |row| row.get(0),
            )
            .optional()
            .map_err(|error| error.to_string())?;
        let receipt: DshContextReceipt =
            serde_json::from_str(&raw.ok_or("The exact work-context preparation is unavailable")?)
                .map_err(|_| "Saved work-context provenance is unreadable")?;
        if !matches_authority(&receipt, &authority) {
            return Err("Work-context delivery lost its exact native owner".into());
        }
        let receipt = settled(receipt, &request)?;
        persist(&db, &receipt, false)?;
        Ok(json!({"receipt":receipt}))
    }

    pub fn context_receipts(
        &self,
        session_id: &str,
        project_id: Option<&str>,
        limit: usize,
    ) -> Result<Vec<DshContextReceipt>, String> {
        let db = self.agent.db.lock().map_err(|error| error.to_string())?;
        require_session(&db, session_id, project_id)?;
        initialize(&db)?;
        let mut statement = db.conn.prepare("SELECT record FROM dsh_context_receipts WHERE session_id=?1 ORDER BY sequence DESC LIMIT ?2")
            .map_err(|error| error.to_string())?;
        let rows = statement
            .query_map(
                params![session_id, limit.clamp(1, SESSION_HISTORY as usize)],
                |row| row.get::<_, String>(0),
            )
            .map_err(|error| error.to_string())?;
        rows.map(|row| {
            serde_json::from_str(&row.map_err(|error| error.to_string())?)
                .map_err(|_| "Saved work-context provenance is unreadable".into())
        })
        .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> (DshContextReceipt, DshContextCommit) {
        let id = uuid::Uuid::now_v7().to_string();
        let fingerprint = "a".repeat(64);
        let receipt = DshContextReceipt {
            request_id: id.clone(),
            session_id: "friday-session".into(),
            sdk_session_id: "sdk".into(),
            runtime_id: "runtime".into(),
            runtime_generation: "generation".into(),
            member_binding_id: None,
            root_sdk_session_id: None,
            thread_id: "harness-friday-session".into(),
            project_id: None,
            expected_project_root: None,
            provider_fingerprint: "b".repeat(64),
            turn: 1,
            step: 2,
            policy_revision: 3,
            fingerprint: fingerprint.clone(),
            delivery: "prepared".into(),
            context_event_seq: None,
            request_event_seq: None,
            included: vec![],
            used_bytes: 20,
            budget_bytes: 4096,
            created_at: 1,
            updated_at: 1,
        };
        let commit = DshContextCommit {
            sdk_session_id: "sdk".into(),
            member_binding_id: None,
            root_sdk_session_id: None,
            request_id: id,
            fingerprint,
            turn: 1,
            step: 2,
            delivery: "submitted".into(),
            context_event_seq: Some(5),
            request_event_seq: Some(8),
        };
        (receipt, commit)
    }

    #[test]
    fn context_receipts_require_actual_later_attempt_and_exact_frame() {
        let (receipt, mut commit) = fixture();
        for bad in [Some(0), Some(5), None] {
            commit.request_event_seq = bad;
            assert!(settled(receipt.clone(), &commit).is_err());
        }
        commit.request_event_seq = Some(8);
        commit.step = 3;
        assert!(settled(receipt.clone(), &commit).is_err());
        commit.step = 2;
        commit.fingerprint = "c".repeat(64);
        assert!(settled(receipt, &commit).is_err());
    }

    #[test]
    fn submitted_receipts_are_exactly_idempotent_and_uncertainty_never_promotes() {
        let (receipt, commit) = fixture();
        let submitted = settled(receipt.clone(), &commit).expect("Exact observed attempt");
        assert_eq!(submitted.delivery, "submitted");
        assert_eq!(
            settled(submitted.clone(), &commit).expect("Same receipt"),
            submitted
        );
        let mut uncertain = commit.clone();
        uncertain.delivery = "uncertain".into();
        uncertain.context_event_seq = None;
        uncertain.request_event_seq = None;
        let interrupted = settled(receipt, &uncertain).expect("Honest uncertain outcome");
        assert!(settled(interrupted, &commit).is_err());
        assert!(settled(submitted, &uncertain).is_err());
    }

    #[test]
    fn context_prepare_is_closed_and_bounded() {
        let request =
            json!({"sdkSessionId":"sdk","turn":1,"step":1,"query":"task","maxContextBytes":4096});
        assert!(serde_json::from_value::<DshContextPrepare>(request.clone())
            .expect("Exact DTO")
            .validate()
            .is_ok());
        let mut extra = request.clone();
        extra["projectId"] = json!("borrowed");
        assert!(serde_json::from_value::<DshContextPrepare>(extra).is_err());
        for bytes in [0, 4095, WORK_CONTEXT_BYTE_LIMIT + 1] {
            let mut bad = request.clone();
            bad["maxContextBytes"] = json!(bytes);
            assert!(serde_json::from_value::<DshContextPrepare>(bad)
                .expect("Valid shape")
                .validate()
                .is_err());
        }
        let mut bad = request;
        bad["query"] = json!("x".repeat(MAX_QUERY_BYTES + 1));
        assert!(serde_json::from_value::<DshContextPrepare>(bad)
            .expect("Valid shape")
            .validate()
            .is_err());
    }

    #[test]
    fn provenance_roundtrips_without_context_content_and_prunes_per_session() {
        let db = Database::open_in_memory().expect("In-memory context journal");
        initialize(&db).expect("Context journal schema");
        let (mut receipt, _) = fixture();
        for index in 0..105 {
            receipt.request_id = uuid::Uuid::now_v7().to_string();
            receipt.step = index + 1;
            persist(&db, &receipt, true).expect("Bounded preparation journal");
        }
        let count: i64 = db
            .conn
            .query_row(
                "SELECT COUNT(*) FROM dsh_context_receipts WHERE session_id=?1",
                params![receipt.session_id],
                |row| row.get(0),
            )
            .expect("Session journal count");
        assert_eq!(count, SESSION_HISTORY);
        let raw: String = db
            .conn
            .query_row(
                "SELECT record FROM dsh_context_receipts WHERE request_id=?1",
                params![receipt.request_id],
                |row| row.get(0),
            )
            .expect("Exact preparation");
        assert_eq!(
            serde_json::from_str::<DshContextReceipt>(&raw).expect("Provenance only"),
            receipt
        );
        for forbidden in ["\"text\":", "\"query\":", "\"content\":"] {
            assert!(!raw.contains(forbidden));
        }
        let mut changed = receipt.clone();
        changed.request_id = uuid::Uuid::now_v7().to_string();
        assert!(persist(&db, &changed, false).is_err());
    }

    #[test]
    fn commit_dto_cannot_borrow_actor_or_unsafe_journal_sequence() {
        let (receipt, commit) = fixture();
        for changed in [
            DshContextCommit {
                sdk_session_id: "other".into(),
                ..commit.clone()
            },
            DshContextCommit {
                member_binding_id: Some("other-epoch".into()),
                ..commit.clone()
            },
            DshContextCommit {
                root_sdk_session_id: Some("other-root".into()),
                ..commit.clone()
            },
            DshContextCommit {
                turn: 0,
                ..commit.clone()
            },
            DshContextCommit {
                request_event_seq: Some(MAX_SAFE_INTEGER + 1),
                ..commit.clone()
            },
            DshContextCommit {
                delivery: "prepared".into(),
                ..commit.clone()
            },
        ] {
            assert!(settled(receipt.clone(), &changed).is_err());
        }
        let mut value = json!({"sdkSessionId":commit.sdk_session_id,"requestId":commit.request_id,
            "fingerprint":commit.fingerprint,"turn":commit.turn,"step":commit.step,"delivery":"submitted",
            "contextEventSeq":5,"requestEventSeq":8});
        value["projectId"] = json!("borrowed-project");
        assert!(serde_json::from_value::<DshContextCommit>(value).is_err());
    }

    fn history_session(db: &Database, id: &str, project: Option<&str>) -> DshContextReceipt {
        let root = project.map(|_| std::env::temp_dir().to_string_lossy().into_owned());
        history_session_with_root(db, id, project, root)
    }

    fn history_session_with_root(
        db: &Database, id: &str, project: Option<&str>, root: Option<String>,
    ) -> DshContextReceipt {
        let (mut receipt, _) = fixture();
        if let Some(project) = project {
            db.workspace_save("project", &json!({"id":project,"name":project,"rootPath":root}))
                .expect("Saved history folder");
        }
        db.create_dsh_session(crate::memory::dsh_sessions::DshSessionRecord {
            runtime_config: None,
            id: id.into(), sdk_session_id: format!("sdk-{id}"), project_id: project.map(str::to_owned),
            root: root.clone(), profile: "sdk".into(), provider: "configured-profile".into(), model: "configured-model".into(),
            provider_fingerprint: Some("b".repeat(64)), name: id.into(),
            status: crate::memory::dsh_sessions::DshSessionStatus::Stopped,
            created_at: 1, updated_at: 1, revision: 1,
        }).expect("Durable history owner");
        receipt.session_id = id.into();
        receipt.sdk_session_id = format!("sdk-{id}");
        receipt.thread_id = format!("harness-{id}");
        receipt.project_id = project.map(str::to_owned);
        receipt.expected_project_root = root;
        receipt
    }

    fn history_member(db: &Database, mut receipt: DshContextReceipt) -> DshContextReceipt {
        let session = require_session(db, &receipt.session_id, receipt.project_id.as_deref())
            .expect("Retained member root");
        let binding_id = uuid::Uuid::now_v7().to_string();
        receipt.member_binding_id = Some(binding_id.clone());
        receipt.root_sdk_session_id = Some(session.sdk_session_id.clone());
        receipt.sdk_session_id = format!("member-{}", session.id);
        receipt.thread_id = super::super::members::member_thread_id(&binding_id);
        let binding = super::super::members::DshMemberBinding {
            id: binding_id, session_id: session.id, project_id: receipt.project_id.clone(),
            sdk_session_id: session.sdk_session_id, member_sdk_session_id: receipt.sdk_session_id.clone(),
            parent_sdk_session_id: receipt.root_sdk_session_id.clone().expect("Member root"),
            run_id: uuid::Uuid::now_v7().to_string(), name: "Retained research member".into(),
            provider: super::super::members::DshMemberProvider::Spawn,
            message_id: "accepted-message".into(), request_id: uuid::Uuid::now_v7().to_string(),
            runtime_id: receipt.runtime_id.clone(), runtime_generation: receipt.runtime_generation.clone(),
            root: session.root.clone().unwrap_or_else(|| "C:\\PrivateHarnessCwd".into()),
            expected_project_root: receipt.expected_project_root.clone(),
            provider_profile_id: session.provider, provider_fingerprint: receipt.provider_fingerprint.clone(),
            thread_id: receipt.thread_id.clone(), status: super::super::members::DshMemberStatus::Interrupted,
            revoked_at: Some(2), ended_at: None, cleanup_confirmed: false,
            output: None, output_truncated: false, error: None, created_at: 1, updated_at: 2,
        };
        let raw = json!({"binding":binding,"lease":"retained-test-lease"}).to_string();
        db.conn.execute("INSERT INTO dsh_member_bindings(id,session_id,sdk_session_id,member_sdk_session_id,run_id,runtime_id,runtime_generation,request_id,status,record,created_at,updated_at)
            VALUES(?1,?2,?3,?4,?5,?6,?7,?8,'interrupted',?9,1,2)",
            params![binding.id,binding.session_id,binding.sdk_session_id,binding.member_sdk_session_id,
                binding.run_id,binding.runtime_id,binding.runtime_generation,binding.request_id,raw])
            .expect("Retained interrupted member");
        receipt
    }

    #[test]
    fn history_accepts_saved_folder_alias_but_preserves_exact_captured_spelling() {
        let db = Database::open_in_memory().expect("History database");
        let canonical = std::env::temp_dir().canonicalize().expect("Canonical existing folder")
            .to_string_lossy().into_owned();
        let saved = std::env::temp_dir().join(".").to_string_lossy().into_owned();
        assert_ne!(canonical, saved, "Saved alias must exercise different path spelling");
        let mut receipt = history_session_with_root(&db, "folder-member-history", Some("folder-alias"), Some(canonical.clone()));
        db.workspace_save("project", &json!({"id":"folder-alias","name":"Folder alias","rootPath":saved}))
            .expect("Original saved project spelling");
        receipt.expected_project_root = Some(saved.clone());
        initialize(&db).expect("Prepared journal");
        super::super::members::init_schema(&db).expect("Retained members journal");
        let receipt = history_member(&db, receipt);
        persist(&db, &receipt, true).expect("Saved aliased member provenance");
        let scope = WorkContextScope { project_id: receipt.project_id.clone(), expected_project_root: Some(saved) };
        assert_eq!(read_receipts(&db, &scope, None, 12).expect("Saved alias matches canonical member and session roots"), vec![receipt.clone()]);

        let session = require_session(&db, &receipt.session_id, receipt.project_id.as_deref()).expect("Retained root session");
        let changed_capture = DshContextReceipt { expected_project_root: Some(canonical), ..receipt };
        assert!(super::super::members::verify_stored_context_actor(&db, &changed_capture, &session).is_err(),
            "A canonical alias cannot rewrite the exact saved spelling captured by this member receipt");
    }

    #[test]
    fn history_requires_the_saved_provider_and_exact_retained_member_epoch() {
        let db = Database::open_in_memory().expect("History database");
        let receipt = history_session(&db, "member-history", None);
        let scope = WorkContextScope { project_id: None, expected_project_root: None };
        initialize(&db).expect("Prepared journal");
        super::super::members::init_schema(&db).expect("Retained members journal");
        let receipt = history_member(&db, receipt);
        persist(&db, &receipt, true).expect("Saved member provenance");
        assert_eq!(read_receipts(&db, &scope, None, 12).expect("Interrupted member survives runtime restart"), vec![receipt.clone()]);

        let other_epoch = history_member(&db, DshContextReceipt {
            runtime_generation: "different-generation".into(), ..receipt.clone()
        });
        let other_owner = history_member(&db, history_session(&db, "foreign-history", None));
        for change in [
            json!({"providerFingerprint":"c".repeat(64)}),
            json!({"memberBindingId":"nonexistent-binding","threadId":"harness-member-nonexistent-binding"}),
            json!({"memberBindingId":other_epoch.member_binding_id,"threadId":other_epoch.thread_id}),
            json!({"memberBindingId":other_owner.member_binding_id,"threadId":other_owner.thread_id}),
            json!({"runtimeId":"different-runtime"}),
            json!({"runtimeGeneration":"different-generation"}),
            json!({"sdkSessionId":"different-member-actor"}),
            json!({"rootSdkSessionId":"different-root"}),
        ] {
            let mut value = serde_json::to_value(&receipt).expect("Member provenance");
            value.as_object_mut().expect("Receipt object").extend(change.as_object().expect("Changed fields").clone());
            db.conn.execute("UPDATE dsh_context_receipts SET record=?2 WHERE request_id=?1", params![receipt.request_id,value.to_string()])
                .expect("Forged retained provenance");
            assert!(read_receipts(&db, &scope, None, 12).is_err(), "{change}");
        }
        db.conn.execute("UPDATE dsh_context_receipts SET record=?2 WHERE request_id=?1", params![receipt.request_id,serde_json::to_string(&receipt).expect("Original provenance")])
            .expect("Restore original receipt");
        assert_eq!(read_receipts(&db, &scope, None, 12).expect("Original interrupted member remains readable"), vec![receipt]);
    }

    #[test]
    fn history_is_read_only_and_scope_exact_without_a_running_runtime() {
        let db = Database::open_in_memory().expect("History database");
        let personal = WorkContextScope { project_id: None, expected_project_root: None };
        assert!(read_receipts(&db, &personal, None, 12).expect("Empty pre-journal history").is_empty());
        let exists: bool = db.conn.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE name='dsh_context_receipts')", [], |row| row.get(0)).expect("No read migration");
        assert!(!exists);
        let one = history_session(&db, "personal-one", None);
        let two = history_session(&db, "personal-two", None);
        let folder_receipt = history_session(&db, "folder-one", Some("folder"));
        let foreign = history_session(&db, "foreign", Some("foreign-folder"));
        let folder = WorkContextScope { project_id: folder_receipt.project_id.clone(), expected_project_root: folder_receipt.expected_project_root.clone() };
        initialize(&db).expect("Prepared journal");
        for value in [&one, &two, &folder_receipt, &foreign] { persist(&db, value, true).expect("Saved provenance"); }
        assert_eq!(read_receipts(&db, &personal, None, 12).expect("Personal only"), vec![two.clone(), one.clone()]);
        assert_eq!(read_receipts(&db, &personal, Some(&one.session_id), 12).expect("One exact session"), vec![one.clone()]);
        assert_eq!(read_receipts(&db, &folder, None, 12).expect("Folder only"), vec![folder_receipt.clone()]);
        assert!(read_receipts(&db, &personal, Some(&folder_receipt.session_id), 12).is_err());
        assert!(read_receipts(&db, &personal, Some("deleted-session"), 12).is_err());
        let moved = WorkContextScope { expected_project_root: Some("C:\\Changed".into()), ..folder.clone() };
        assert!(read_receipts(&db, &moved, None, 12).is_err());
        db.conn.execute("DELETE FROM dsh_sessions WHERE id=?1", [&two.session_id]).expect("Deleted history owner");
        assert_eq!(read_receipts(&db, &personal, None, 12).expect("Orphan excluded"), vec![one]);
    }

    #[test]
    fn history_clamps_limits_and_rejects_malformed_or_content_shaped_records() {
        let db = Database::open_in_memory().expect("History database");
        let mut receipt = history_session(&db, "history-owner", None);
        let scope = WorkContextScope { project_id: None, expected_project_root: None };
        initialize(&db).expect("Prepared journal");
        for step in 1..=15 {
            receipt.request_id = uuid::Uuid::now_v7().to_string(); receipt.step = step;
            persist(&db, &receipt, true).expect("Saved provenance");
        }
        assert_eq!(read_receipts(&db, &scope, None, 0).expect("Minimum limit").len(), 1);
        let bounded = read_receipts(&db, &scope, None, usize::MAX).expect("Maximum limit");
        assert_eq!(bounded.len(), 12); assert_eq!(bounded[0].step, 15); assert_eq!(bounded[11].step, 4);
        for change in [json!({"query":"private prompt"}), json!({"text":"private packet"}), json!({"content":"private source"}), json!({"sessionId":"foreign"}), json!({"providerFingerprint":"c".repeat(64)}), json!({"delivery":"preview"}), json!({"usedBytes":5000}), json!({"included":[{"nodeId":"note:one","fingerprint":"a".repeat(64),"bytes":1,"protected":false,"compacted":false,"content":"private source"}]})] {
            let mut value = serde_json::to_value(&receipt).expect("Provenance shape");
            value.as_object_mut().expect("Receipt object").extend(change.as_object().expect("Changed fields").clone());
            db.conn.execute("UPDATE dsh_context_receipts SET record=?2 WHERE request_id=?1", params![receipt.request_id, value.to_string()]).expect("Malformed retained fixture");
            assert!(read_receipts(&db, &scope, None, 12).is_err());
        }
    }
}
