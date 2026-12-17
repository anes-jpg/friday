//! Durable, FRIDAY-owned index of DeepSeek Harness sessions.
//!
//! This module stores session identity and safe event metadata only. It does
//! not store provider endpoints, credentials, raw protocol payloads, prompts,
//! or model output. Callers must still revalidate project/root ownership before
//! sending work to the SDK.

use super::db::Database;
use rusqlite::{params, OptionalExtension, Transaction, TransactionBehavior};
use serde::{Deserialize, Serialize};
use std::path::Path;

pub const DSH_SESSION_EVENT_LIMIT: usize = 200;
pub const DSH_SESSION_LIST_LIMIT: usize = 500;
pub const DSH_SESSION_EVENT_READ_LIMIT: usize = 200;

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DshSessionStatus {
    Created,
    Idle,
    Running,
    AwaitingApproval,
    AwaitingInput,
    Completed,
    Failed,
    Stopped,
    Archived,
}

impl DshSessionStatus {
    fn as_str(self) -> &'static str {
        match self {
            Self::Created => "created",
            Self::Idle => "idle",
            Self::Running => "running",
            Self::AwaitingApproval => "awaiting_approval",
            Self::AwaitingInput => "awaiting_input",
            Self::Completed => "completed",
            Self::Failed => "failed",
            Self::Stopped => "stopped",
            Self::Archived => "archived",
        }
    }

    fn parse(value: &str) -> rusqlite::Result<Self> {
        match value {
            "created" => Ok(Self::Created),
            "idle" => Ok(Self::Idle),
            "running" => Ok(Self::Running),
            "awaiting_approval" => Ok(Self::AwaitingApproval),
            "awaiting_input" => Ok(Self::AwaitingInput),
            "completed" => Ok(Self::Completed),
            "failed" => Ok(Self::Failed),
            "stopped" => Ok(Self::Stopped),
            "archived" => Ok(Self::Archived),
            _ => Err(invalid("Stored DeepSeek Harness session status is invalid")),
        }
    }
}

/// Durable FRIDAY session identity and its immutable project-folder binding.
///
/// `provider` is a configured provider/profile identifier and `model` is its
/// exact model identifier. Neither field may contain endpoint or credential
/// data. Credentials remain in FRIDAY's credential store.
#[derive(Clone, Debug, Serialize, Deserialize, Eq, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DshSessionRecord {
    /// FRIDAY-owned stable ID used by the UI and Tauri commands.
    pub id: String,
    /// Session ID understood by the SDK runtime.
    pub sdk_session_id: String,
    /// Both project_id and root are absent for an explicitly personal session.
    pub project_id: Option<String>,
    /// Captured canonical folder path for project-scoped sessions.
    pub root: Option<String>,
    /// Selected SDK composition, normally `sdk`.
    pub profile: String,
    /// Configured provider/profile identifier; never an endpoint or secret.
    pub provider: String,
    /// Exact configured model identifier; never a credential.
    pub model: String,
    /// SHA-256 of the exact native provider composition, without credentials
    /// or endpoint text. Legacy sessions without it remain readable but cannot
    /// execute: the pinned runtime cannot safely override their saved policy.
    #[serde(default)]
    pub provider_fingerprint: Option<String>,
    pub name: String,
    pub status: DshSessionStatus,
    /// Unix epoch milliseconds.
    pub created_at: i64,
    /// Unix epoch milliseconds.
    pub updated_at: i64,
    /// Incremented on each successful update.
    pub revision: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub runtime_config: Option<crate::dsh_provider::DshRuntimeConfig>,
}

/// A bounded, content-free event row. Raw SDK payloads are deliberately not
/// persisted here: they can contain prompts, results, or sensitive content.
#[derive(Clone, Debug, Serialize, Deserialize, Eq, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DshSessionEvent {
    /// FRIDAY-owned session ID.
    pub session_id: String,
    /// Monotonic sequence assigned by the database.
    pub sequence: i64,
    /// Unix epoch milliseconds.
    pub occurred_at: i64,
    /// SDK notification/method name.
    pub method: String,
    /// Optional short state label, not a free-form message or raw payload.
    pub state: Option<String>,
    /// Optional tool identifier, not tool arguments or output.
    pub tool_name: Option<String>,
}

fn invalid(message: &'static str) -> rusqlite::Error {
    rusqlite::Error::ToSqlConversionFailure(Box::new(std::io::Error::new(
        std::io::ErrorKind::InvalidInput,
        message,
    )))
}

fn bounded_text(value: &str, max_bytes: usize, field: &'static str) -> rusqlite::Result<()> {
    if value.trim().is_empty() || value.len() > max_bytes || value.chars().any(char::is_control) {
        return Err(invalid(field));
    }
    Ok(())
}

fn safe_runtime_identifier(
    value: &str,
    max_bytes: usize,
    field: &'static str,
) -> rusqlite::Result<()> {
    bounded_text(value, max_bytes, field)?;
    let normalized = value.to_ascii_lowercase();
    if value.contains("://")
        || [
            "api_key=",
            "apikey=",
            "authorization:",
            "bearer ",
            "password=",
            "secret=",
        ]
        .iter()
        .any(|marker| normalized.contains(marker))
        || ["sk-", "ghp_", "github_pat_"]
            .iter()
            .any(|prefix| normalized.starts_with(prefix))
    {
        return Err(invalid(field));
    }
    Ok(())
}

fn safe_event_identifier(
    value: &str,
    max_bytes: usize,
    field: &'static str,
) -> rusqlite::Result<()> {
    bounded_text(value, max_bytes, field)?;
    if !value.chars().all(|character| {
        character.is_ascii_alphanumeric() || matches!(character, '_' | '-' | '.' | ':' | '/')
    }) {
        return Err(invalid(field));
    }
    Ok(())
}

fn validate_session(session: &DshSessionRecord) -> rusqlite::Result<()> {
    crate::dsh_provider::validate_canonical_runtime_config(session.runtime_config.as_ref())
        .map_err(|_| invalid("Stored Harness working limits are invalid or noncanonical"))?;
    if session
        .provider_fingerprint
        .as_deref()
        .is_some_and(|fingerprint| {
            fingerprint.len() != 64 || !fingerprint.bytes().all(|byte| byte.is_ascii_hexdigit())
        })
    {
        return Err(invalid("DeepSeek Harness provider identity is invalid"));
    }
    bounded_text(
        &session.id,
        200,
        "DeepSeek Harness session needs a bounded FRIDAY ID",
    )?;
    bounded_text(
        &session.sdk_session_id,
        200,
        "DeepSeek Harness session needs a bounded SDK ID",
    )?;
    safe_runtime_identifier(&session.profile, 100, "DeepSeek Harness profile is invalid")?;
    safe_runtime_identifier(&session.provider, 200, "Provider identifier is invalid")?;
    safe_runtime_identifier(&session.model, 300, "Model identifier is invalid")?;
    bounded_text(
        &session.name,
        480,
        "DeepSeek Harness session needs a bounded name",
    )?;
    match (&session.project_id, &session.root) {
        (Some(project_id), Some(root)) => {
            bounded_text(project_id, 200, "Project ID is invalid")?;
            bounded_text(root, 32_767, "Project root is invalid")?;
            if !Path::new(root).is_absolute() {
                return Err(invalid("Project root must be an absolute path"));
            }
        }
        (None, None) => {}
        _ => return Err(invalid("Project ID and folder root must be set together")),
    }
    if session.created_at < 0 || session.updated_at < 0 {
        return Err(invalid(
            "DeepSeek Harness session timestamps or revision are invalid",
        ));
    }
    Ok(())
}

fn validate_event(
    method: &str,
    state: Option<&str>,
    tool_name: Option<&str>,
) -> rusqlite::Result<()> {
    safe_event_identifier(method, 120, "DeepSeek Harness event method is invalid")?;
    if let Some(value) = state {
        safe_event_identifier(value, 80, "DeepSeek Harness event state is invalid")?;
    }
    if let Some(value) = tool_name {
        safe_event_identifier(value, 120, "DeepSeek Harness event tool name is invalid")?;
    }
    Ok(())
}

fn runtime_event_status(method: &str, state: Option<&str>) -> Option<DshSessionStatus> {
    if method != "session.status" {
        return None;
    }
    DshSessionStatus::parse(state?)
        .ok()
        .filter(|status| *status != DshSessionStatus::Archived)
}

fn now_ms() -> i64 {
    super::runs::now_ms()
}

fn session_from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<DshSessionRecord> {
    let status: String = row.get(8)?;
    let revision: i64 = row.get(11)?;
    let revision = u32::try_from(revision).map_err(|error| {
        rusqlite::Error::FromSqlConversionFailure(
            11,
            rusqlite::types::Type::Integer,
            Box::new(error),
        )
    })?;
    let raw_config: Option<String> = row.get(13)?;
    let runtime_config = raw_config.map(|raw| {
        serde_json::from_str::<crate::dsh_provider::DshRuntimeConfig>(&raw)
            .map_err(|_| invalid("Stored Harness working limits could not be decoded"))
    }).transpose()?;
    crate::dsh_provider::validate_canonical_runtime_config(runtime_config.as_ref())
        .map_err(|_| invalid("Stored Harness working limits are invalid or noncanonical"))?;
    Ok(DshSessionRecord {
        runtime_config,
        id: row.get(0)?,
        sdk_session_id: row.get(1)?,
        project_id: row.get(2)?,
        root: row.get(3)?,
        profile: row.get(4)?,
        provider: row.get(5)?,
        model: row.get(6)?,
        name: row.get(7)?,
        status: DshSessionStatus::parse(&status)?,
        created_at: row.get(9)?,
        updated_at: row.get(10)?,
        revision,
        provider_fingerprint: row.get(12)?,
    })
}

const SESSION_COLUMNS: &str = "id,sdk_session_id,project_id,root,profile,provider,model,name,status,created_at,updated_at,revision,provider_fingerprint,runtime_config_json";

impl Database {
    /// Initialize the independent DSH session index and event history.
    /// Call from both persistent and in-memory database initialization paths.
    pub fn init_dsh_session_schema(&self) -> rusqlite::Result<()> {
        let transaction = Transaction::new_unchecked(&self.conn, TransactionBehavior::Immediate)?;
        transaction.execute_batch(
            "CREATE TABLE IF NOT EXISTS dsh_sessions (
                id TEXT PRIMARY KEY,
                sdk_session_id TEXT NOT NULL,
                project_id TEXT,
                root TEXT,
                profile TEXT NOT NULL,
                provider TEXT NOT NULL,
                model TEXT NOT NULL,
                provider_fingerprint TEXT,
                runtime_config_json TEXT,
                name TEXT NOT NULL,
                status TEXT NOT NULL CHECK(status IN ('created','idle','running','awaiting_approval','awaiting_input','completed','failed','stopped','archived')),
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL,
                revision INTEGER NOT NULL CHECK(revision > 0),
                CHECK ((project_id IS NULL) = (root IS NULL))
            );
            CREATE INDEX IF NOT EXISTS dsh_sessions_project_updated ON dsh_sessions(project_id, updated_at DESC);
            CREATE UNIQUE INDEX IF NOT EXISTS dsh_sessions_sdk_id_unique ON dsh_sessions(sdk_session_id);
            CREATE TABLE IF NOT EXISTS dsh_session_events (
                session_id TEXT NOT NULL REFERENCES dsh_sessions(id) ON DELETE CASCADE,
                sequence INTEGER NOT NULL CHECK(sequence > 0),
                occurred_at INTEGER NOT NULL,
                method TEXT NOT NULL,
                state TEXT,
                tool_name TEXT,
                PRIMARY KEY(session_id, sequence)
            );
            CREATE TABLE IF NOT EXISTS dsh_session_runtime_cursors (
                session_id TEXT NOT NULL REFERENCES dsh_sessions(id) ON DELETE CASCADE,
                runtime_id TEXT NOT NULL,
                last_sequence INTEGER NOT NULL CHECK(last_sequence > 0),
                PRIMARY KEY(session_id, runtime_id)
            );",
        )?;
        let has_fingerprint = {
            let mut statement = transaction.prepare("PRAGMA table_info(dsh_sessions)")?;
            let names = statement.query_map([], |row| row.get::<_, String>(1))?;
            names
                .collect::<rusqlite::Result<Vec<_>>>()?
                .iter()
                .any(|name| name == "provider_fingerprint")
        };
        if !has_fingerprint {
            transaction
                .execute_batch("ALTER TABLE dsh_sessions ADD COLUMN provider_fingerprint TEXT;")?;
        }
        let has_runtime_config = {
            let mut statement = transaction.prepare("PRAGMA table_info(dsh_sessions)")?;
            let names = statement.query_map([], |row| row.get::<_, String>(1))?;
            names.collect::<rusqlite::Result<Vec<_>>>()?.iter()
                .any(|name| name == "runtime_config_json")
        };
        if !has_runtime_config {
            transaction.execute_batch("ALTER TABLE dsh_sessions ADD COLUMN runtime_config_json TEXT;")?;
        }
        transaction.commit()
    }

    /// Create a new durable session record. Timestamps and revision are owned
    /// by the store; a project-scoped record must reference a saved project.
    pub fn create_dsh_session(
        &self,
        mut session: DshSessionRecord,
    ) -> rusqlite::Result<DshSessionRecord> {
        session.runtime_config = crate::dsh_provider::canonical_runtime_config(session.runtime_config.as_ref())
            .map_err(|_| invalid("Harness working limits are invalid"))?;
        validate_session(&session)?;
        if let Some(root) = session.root.as_deref() {
            session.root = Some(
                Path::new(root)
                    .canonicalize()
                    .map_err(|_| invalid("Project folder is unavailable"))?
                    .to_string_lossy()
                    .into_owned(),
            );
        }
        let transaction = Transaction::new_unchecked(&self.conn, TransactionBehavior::Immediate)?;
        let session = create_dsh_session_in_transaction(&transaction, session, now_ms())?;
        transaction.commit()?;
        Ok(session)
    }

    /// Read one FRIDAY-owned session binding.
    pub fn get_dsh_session(&self, id: &str) -> rusqlite::Result<Option<DshSessionRecord>> {
        let sql = format!("SELECT {SESSION_COLUMNS} FROM dsh_sessions WHERE id=?1");
        self.conn
            .query_row(&sql, params![id], session_from_row)
            .optional()
    }

    /// Resolve an SDK identifier only after native code has validated the
    /// owning FRIDAY session and its captured project/root.
    pub fn get_dsh_session_by_sdk_id(
        &self,
        sdk_session_id: &str,
    ) -> rusqlite::Result<Option<DshSessionRecord>> {
        let sql = format!("SELECT {SESSION_COLUMNS} FROM dsh_sessions WHERE sdk_session_id=?1");
        self.conn
            .query_row(&sql, params![sdk_session_id], session_from_row)
            .optional()
    }

    /// List sessions, optionally scoped to one FRIDAY project. Results and
    /// query sizes are bounded even when callers request an excessive limit.
    pub fn list_dsh_sessions(
        &self,
        project_id: Option<&str>,
        limit: usize,
    ) -> rusqlite::Result<Vec<DshSessionRecord>> {
        let limit = limit.clamp(1, DSH_SESSION_LIST_LIMIT) as i64;
        let sql = format!(
            "SELECT {SESSION_COLUMNS} FROM dsh_sessions
             WHERE (?1 IS NULL OR project_id=?1)
             ORDER BY updated_at DESC,id LIMIT ?2"
        );
        self.conn
            .prepare(&sql)?
            .query_map(params![project_id, limit], session_from_row)?
            .collect()
    }

    /// Update a session with optimistic concurrency. The SDK ID, project, and
    /// captured root are immutable; moving work requires a new session.
    pub fn update_dsh_session(
        &self,
        session: &DshSessionRecord,
        expected_revision: u32,
    ) -> rusqlite::Result<DshSessionRecord> {
        validate_session(session)?;
        let next_revision = expected_revision
            .checked_add(1)
            .ok_or_else(|| invalid("DeepSeek Harness session revision limit reached"))?;
        let transaction = Transaction::new_unchecked(&self.conn, TransactionBehavior::Immediate)?;
        let current = read_session(&transaction, &session.id)?
            .ok_or_else(|| invalid("DeepSeek Harness session no longer exists"))?;
        if current.revision != expected_revision {
            return Err(invalid(
                "DeepSeek Harness session changed; reload before saving",
            ));
        }
        if current.sdk_session_id != session.sdk_session_id
            || current.project_id != session.project_id
            || current.root != session.root
            || current.profile != session.profile
            || current.provider != session.provider
            || current.model != session.model
            || (current.provider_fingerprint.is_some()
                && current.provider_fingerprint != session.provider_fingerprint)
            || current.runtime_config != session.runtime_config
            || current.created_at != session.created_at
        {
            return Err(invalid(
                "DeepSeek Harness session ownership and runtime identity are immutable",
            ));
        }
        let mut saved = session.clone();
        saved.updated_at = now_ms();
        saved.revision = next_revision;
        let changed = transaction.execute(
            "UPDATE dsh_sessions SET name=?1,status=?2,updated_at=?3,revision=?4,provider_fingerprint=?7 WHERE id=?5 AND revision=?6",
            params![saved.name,saved.status.as_str(),saved.updated_at,saved.revision,saved.id,expected_revision,saved.provider_fingerprint],
        )?;
        if changed != 1 {
            return Err(invalid(
                "DeepSeek Harness session changed; reload before saving",
            ));
        }
        transaction.commit()?;
        Ok(saved)
    }

    /// Delete one session only at the revision the caller reviewed. Its event
    /// rows are removed by SQLite's foreign-key cascade.
    pub fn delete_dsh_session(&self, id: &str, expected_revision: u32) -> rusqlite::Result<bool> {
        let transaction = Transaction::new_unchecked(&self.conn, TransactionBehavior::Immediate)?;
        let current = read_session(&transaction, id)?;
        let Some(current) = current else {
            return Ok(false);
        };
        if current.revision != expected_revision {
            return Err(invalid(
                "DeepSeek Harness session changed; reload before deleting",
            ));
        }
        transaction.execute(
            "DELETE FROM dsh_sessions WHERE id=?1 AND revision=?2",
            params![id, expected_revision],
        )?;
        transaction.commit()?;
        Ok(true)
    }

    /// Append a content-free notification summary and prune older rows so each
    /// session retains at most `DSH_SESSION_EVENT_LIMIT` events.
    pub fn append_dsh_session_event(
        &self,
        session_id: &str,
        method: &str,
        state: Option<&str>,
        tool_name: Option<&str>,
    ) -> rusqlite::Result<DshSessionEvent> {
        bounded_text(session_id, 200, "DeepSeek Harness session ID is invalid")?;
        validate_event(method, state, tool_name)?;
        let transaction = Transaction::new_unchecked(&self.conn, TransactionBehavior::Immediate)?;
        let exists: bool = transaction.query_row(
            "SELECT EXISTS(SELECT 1 FROM dsh_sessions WHERE id=?1)",
            params![session_id],
            |row| row.get(0),
        )?;
        if !exists {
            return Err(invalid("DeepSeek Harness session no longer exists"));
        }
        let sequence: i64 = transaction.query_row(
            "SELECT COALESCE(MAX(sequence),0)+1 FROM dsh_session_events WHERE session_id=?1",
            params![session_id],
            |row| row.get(0),
        )?;
        let event = DshSessionEvent {
            session_id: session_id.to_string(),
            sequence,
            occurred_at: now_ms(),
            method: method.to_string(),
            state: state.map(str::to_string),
            tool_name: tool_name.map(str::to_string),
        };
        transaction.execute(
            "INSERT INTO dsh_session_events(session_id,sequence,occurred_at,method,state,tool_name) VALUES(?1,?2,?3,?4,?5,?6)",
            params![event.session_id,event.sequence,event.occurred_at,event.method,event.state,event.tool_name],
        )?;
        if sequence > DSH_SESSION_EVENT_LIMIT as i64 {
            transaction.execute(
                "DELETE FROM dsh_session_events WHERE session_id=?1 AND sequence<=?2",
                params![session_id, sequence - DSH_SESSION_EVENT_LIMIT as i64],
            )?;
        }
        transaction.execute(
            "UPDATE dsh_sessions SET updated_at=?1 WHERE id=?2",
            params![event.occurred_at, session_id],
        )?;
        transaction.commit()?;
        Ok(event)
    }

    /// Persist one SDK notification using its runtime sequence as an
    /// idempotency key. Polling the bounded in-memory event queue repeatedly
    /// therefore cannot duplicate rows. `false` means it was already seen or
    /// arrived out of order.
    pub fn append_dsh_session_event_at_sequence(
        &self,
        session_id: &str,
        sequence: i64,
        method: &str,
        state: Option<&str>,
        tool_name: Option<&str>,
    ) -> rusqlite::Result<bool> {
        bounded_text(session_id, 200, "DeepSeek Harness session ID is invalid")?;
        if sequence <= 0 {
            return Err(invalid("DeepSeek Harness event sequence is invalid"));
        }
        validate_event(method, state, tool_name)?;
        let transaction = Transaction::new_unchecked(&self.conn, TransactionBehavior::Immediate)?;
        let exists: bool = transaction.query_row(
            "SELECT EXISTS(SELECT 1 FROM dsh_sessions WHERE id=?1)",
            params![session_id],
            |row| row.get(0),
        )?;
        if !exists {
            return Err(invalid("DeepSeek Harness session no longer exists"));
        }
        let latest: i64 = transaction.query_row(
            "SELECT COALESCE(MAX(sequence),0) FROM dsh_session_events WHERE session_id=?1",
            params![session_id],
            |row| row.get(0),
        )?;
        if sequence <= latest {
            return Ok(false);
        }
        let occurred_at = now_ms();
        transaction.execute(
            "INSERT INTO dsh_session_events(session_id,sequence,occurred_at,method,state,tool_name) VALUES(?1,?2,?3,?4,?5,?6)",
            params![session_id, sequence, occurred_at, method, state, tool_name],
        )?;
        transaction.execute(
            "DELETE FROM dsh_session_events WHERE session_id=?1 AND sequence<=?2",
            params![
                session_id,
                sequence.saturating_sub(DSH_SESSION_EVENT_LIMIT as i64)
            ],
        )?;
        transaction.execute(
            "UPDATE dsh_sessions SET updated_at=?1 WHERE id=?2",
            params![occurred_at, session_id],
        )?;
        transaction.commit()?;
        Ok(true)
    }

    /// Ingest one runtime notification without confusing a fresh process's
    /// sequence with the durable session timeline. Cursors survive history
    /// pruning, so polling an old frame cannot append it a second time. The
    /// status projection, event, and runtime cursor commit together: a failed
    /// status write must not consume the frame and make recovery impossible.
    pub fn append_dsh_runtime_event(
        &self,
        session_id: &str,
        runtime_id: &str,
        runtime_sequence: i64,
        method: &str,
        state: Option<&str>,
        tool_name: Option<&str>,
    ) -> rusqlite::Result<bool> {
        bounded_text(session_id, 200, "DeepSeek Harness session ID is invalid")?;
        safe_event_identifier(runtime_id, 200, "DeepSeek Harness runtime ID is invalid")?;
        if runtime_sequence <= 0 {
            return Err(invalid("DeepSeek Harness event sequence is invalid"));
        }
        validate_event(method, state, tool_name)?;
        let transaction = Transaction::new_unchecked(&self.conn, TransactionBehavior::Immediate)?;
        let session = read_session(&transaction, session_id)?
            .ok_or_else(|| invalid("DeepSeek Harness session no longer exists"))?;
        let cursor: Option<i64> = transaction
            .query_row(
                "SELECT last_sequence FROM dsh_session_runtime_cursors WHERE session_id=?1 AND runtime_id=?2",
                params![session_id, runtime_id],
                |row| row.get(0),
            )
            .optional()?;
        if cursor.is_some_and(|last| runtime_sequence <= last) {
            return Ok(false);
        }
        let latest: i64 = transaction.query_row(
            "SELECT COALESCE(MAX(sequence),0) FROM dsh_session_events WHERE session_id=?1",
            params![session_id],
            |row| row.get(0),
        )?;
        let sequence = latest
            .checked_add(1)
            .ok_or_else(|| invalid("DeepSeek Harness event sequence limit reached"))?;
        let occurred_at = now_ms();
        let status = if session.status == DshSessionStatus::Archived {
            session.status
        } else {
            runtime_event_status(method, state).unwrap_or(session.status)
        };
        let revision = if status == session.status {
            session.revision
        } else {
            session
                .revision
                .checked_add(1)
                .ok_or_else(|| invalid("DeepSeek Harness session revision limit reached"))?
        };
        transaction.execute(
            "INSERT INTO dsh_session_events(session_id,sequence,occurred_at,method,state,tool_name) VALUES(?1,?2,?3,?4,?5,?6)",
            params![session_id, sequence, occurred_at, method, state, tool_name],
        )?;
        transaction.execute(
            "INSERT INTO dsh_session_runtime_cursors(session_id,runtime_id,last_sequence) VALUES(?1,?2,?3)
             ON CONFLICT(session_id,runtime_id) DO UPDATE SET last_sequence=excluded.last_sequence",
            params![session_id, runtime_id, runtime_sequence],
        )?;
        transaction.execute(
            "DELETE FROM dsh_session_events WHERE session_id=?1 AND sequence<=?2",
            params![
                session_id,
                sequence.saturating_sub(DSH_SESSION_EVENT_LIMIT as i64)
            ],
        )?;
        transaction.execute(
            "UPDATE dsh_sessions SET updated_at=?1,status=?2,revision=?3 WHERE id=?4",
            params![occurred_at, status.as_str(), revision, session_id],
        )?;
        transaction.commit()?;
        Ok(true)
    }

    /// Read a bounded page of content-free session events after a sequence.
    pub fn list_dsh_session_events(
        &self,
        session_id: &str,
        after_sequence: i64,
        limit: usize,
    ) -> rusqlite::Result<Vec<DshSessionEvent>> {
        let limit = limit.clamp(1, DSH_SESSION_EVENT_READ_LIMIT) as i64;
        let mut statement = self.conn.prepare(
            "SELECT session_id,sequence,occurred_at,method,state,tool_name
             FROM dsh_session_events WHERE session_id=?1 AND sequence>?2 ORDER BY sequence LIMIT ?3",
        )?;
        let events = statement
            .query_map(params![session_id, after_sequence.max(0), limit], |row| {
                Ok(DshSessionEvent {
                    session_id: row.get(0)?,
                    sequence: row.get(1)?,
                    occurred_at: row.get(2)?,
                    method: row.get(3)?,
                    state: row.get(4)?,
                    tool_name: row.get(5)?,
                })
            })?
            .collect();
        events
    }
}

/// Insert a validated session as part of a larger native admission transaction.
/// The caller owns the transaction: allocation and its occurrence receipt either
/// both commit or both roll back. No SDK operation occurs here.
pub(super) fn create_dsh_session_in_transaction(
    transaction: &Transaction<'_>,
    mut session: DshSessionRecord,
    at_ms: i64,
) -> rusqlite::Result<DshSessionRecord> {
    session.runtime_config = crate::dsh_provider::canonical_runtime_config(session.runtime_config.as_ref())
        .map_err(|_| invalid("Harness working limits are invalid"))?;
    validate_session(&session)?;
    if at_ms < 0 {
        return Err(invalid("DeepSeek Harness session timestamp is invalid"));
    }
    validate_project(
        transaction,
        session.project_id.as_deref(),
        session.root.as_deref(),
    )?;
    session.created_at = at_ms;
    session.updated_at = at_ms;
    session.revision = 1;
    let runtime_config_json = session.runtime_config.as_ref().map(serde_json::to_string).transpose()
        .map_err(|_| invalid("Harness working limits could not be encoded"))?;
    transaction.execute(
        "INSERT INTO dsh_sessions(id,sdk_session_id,project_id,root,profile,provider,model,name,status,created_at,updated_at,revision,provider_fingerprint,runtime_config_json)
         VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14)",
        params![session.id, session.sdk_session_id, session.project_id, session.root, session.profile, session.provider, session.model, session.name, session.status.as_str(), at_ms, at_ms, session.revision, session.provider_fingerprint,runtime_config_json],
    )?;
    Ok(session)
}

fn validate_project(
    transaction: &Transaction<'_>,
    project_id: Option<&str>,
    root: Option<&str>,
) -> rusqlite::Result<()> {
    let (Some(project_id), Some(root)) = (project_id, root) else {
        return Ok(());
    };
    let raw_project: Option<String> = transaction
        .query_row(
            "SELECT data FROM workspace_records WHERE kind='project' AND id=?1",
            params![project_id],
            |row| row.get(0),
        )
        .optional()?;
    let Some(raw_project) = raw_project else {
        return Err(invalid("Originating project no longer exists"));
    };
    let project: serde_json::Value = serde_json::from_str(&raw_project)
        .map_err(|_| invalid("Saved project record is invalid"))?;
    let saved_root = project["rootPath"]
        .as_str()
        .filter(|value| !value.is_empty())
        .ok_or_else(|| invalid("Originating project has no attached folder"))?;
    let saved_root = Path::new(saved_root)
        .canonicalize()
        .map_err(|_| invalid("Originating project folder is unavailable"))?;
    let requested_root = Path::new(root)
        .canonicalize()
        .map_err(|_| invalid("Project folder is unavailable"))?;
    if saved_root != requested_root {
        return Err(invalid(
            "Project folder does not match the saved project root",
        ));
    }
    Ok(())
}

fn read_session(
    connection: &rusqlite::Connection,
    id: &str,
) -> rusqlite::Result<Option<DshSessionRecord>> {
    let sql = format!("SELECT {SESSION_COLUMNS} FROM dsh_sessions WHERE id=?1");
    connection
        .query_row(&sql, params![id], session_from_row)
        .optional()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn fixture(project_id: Option<&str>, root: Option<&str>) -> DshSessionRecord {
        DshSessionRecord {
            runtime_config: None,
            id: "friday-session-1".into(),
            sdk_session_id: "sdk-session-1".into(),
            project_id: project_id.map(str::to_string),
            root: root.map(str::to_string),
            profile: "sdk".into(),
            provider: "profile:primary".into(),
            model: "vendor/model:exact".into(),
            provider_fingerprint: None,
            name: "Daily research".into(),
            status: DshSessionStatus::Created,
            created_at: 0,
            updated_at: 0,
            revision: 0,
        }
    }

    fn database() -> Database {
        Database::open_in_memory().expect("In-memory database")
    }

    #[test]
    fn durable_session_names_preserve_unicode_and_full_byte_boundary() {
        // General session names do not inherit the schedule editor's
        // 120-UTF-16-unit limit. They must hold every accepted schedule title.
        for name in ["界".repeat(120), "界".repeat(160), "x".repeat(480)] {
            let database = database();
            let mut request = fixture(None, None);
            request.name = name.clone();
            let saved = database
                .create_dsh_session(request)
                .expect("Preserve a bounded session name exactly");
            assert_eq!(saved.name, name);
            assert_eq!(
                database
                    .get_dsh_session(&saved.id)
                    .expect("Read exact name"),
                Some(saved)
            );
        }
    }

    #[test]
    fn durable_session_name_byte_overflow_cannot_create_or_update() {
        let database = database();
        let mut request = fixture(None, None);
        request.name = "界".repeat(160);
        let mut saved = database
            .create_dsh_session(request)
            .expect("Accept the 480-byte boundary");
        let original = saved.clone();
        saved.name.push('x');
        assert_eq!(saved.name.len(), 481);
        assert!(database
            .update_dsh_session(&saved, original.revision)
            .is_err());
        assert_eq!(
            database
                .get_dsh_session(&original.id)
                .expect("A rejected rename leaves the stored name and revision intact"),
            Some(original)
        );

        let empty = self::database();
        let mut oversized = fixture(None, None);
        oversized.name = "x".repeat(481);
        assert!(empty.create_dsh_session(oversized).is_err());
        assert!(empty
            .list_dsh_sessions(None, DSH_SESSION_LIST_LIMIT)
            .expect("Rejected creation leaves no session")
            .is_empty());
    }

    #[test]
    fn durable_session_crud_keeps_runtime_and_folder_identity_immutable() {
        let database = database();
        let root = std::env::temp_dir().join(format!("friday-dsh-{}", uuid::Uuid::now_v7()));
        std::fs::create_dir_all(&root).expect("Create isolated project root");
        database
            .workspace_save(
                "project",
                &json!({"id":"project-1","name":"Fixture","rootPath":root.to_string_lossy()}),
            )
            .expect("Save project");

        let mut saved = database
            .create_dsh_session(fixture(Some("project-1"), Some(&root.to_string_lossy())))
            .expect("Create session");
        assert_eq!(saved.revision, 1);
        assert!(saved.created_at > 0);
        assert_eq!(
            database.get_dsh_session(&saved.id).expect("Get session"),
            Some(saved.clone())
        );
        assert_eq!(
            database
                .list_dsh_sessions(Some("project-1"), 50)
                .expect("List project sessions")
                .len(),
            1
        );
        assert_eq!(
            database
                .list_dsh_sessions(None, 50)
                .expect("List all sessions")
                .len(),
            1
        );

        saved.name = "Source review".into();
        saved.status = DshSessionStatus::Running;
        saved = database
            .update_dsh_session(&saved, 1)
            .expect("Update session");
        assert_eq!(saved.revision, 2);
        assert!(
            database.update_dsh_session(&saved, 1).is_err(),
            "stale revisions are rejected"
        );

        let mut moved = saved.clone();
        moved.root = Some(
            root.parent()
                .expect("Parent root")
                .to_string_lossy()
                .into_owned(),
        );
        assert!(
            database.update_dsh_session(&moved, 2).is_err(),
            "folder bindings are immutable"
        );
        assert!(
            database.delete_dsh_session(&saved.id, 1).is_err(),
            "stale deletion is rejected"
        );
        assert!(database
            .delete_dsh_session(&saved.id, 2)
            .expect("Delete session"));
        assert_eq!(
            database
                .get_dsh_session(&saved.id)
                .expect("Get deleted session"),
            None
        );

        std::fs::remove_dir_all(root).expect("Remove isolated project root");
    }

    #[test]
    fn personal_sessions_are_supported_but_partial_folder_ownership_is_rejected() {
        let database = database();
        let saved = database
            .create_dsh_session(fixture(None, None))
            .expect("Create personal session");
        assert_eq!(saved.project_id, None);
        assert!(database
            .create_dsh_session(fixture(Some("missing-project"), Some("C:/missing")))
            .is_err());
        assert!(database
            .create_dsh_session(fixture(Some("project-1"), None))
            .is_err());
        assert!(database
            .create_dsh_session(fixture(None, Some("C:/orphan")))
            .is_err());
        let mut credential = fixture(None, None);
        credential.id = "credential-session".into();
        credential.model = "sk-secret-value".into();
        assert!(database.create_dsh_session(credential).is_err());
    }

    #[test]
    fn sdk_session_ids_are_unique_and_can_be_resolved_to_friday_records() {
        let database = database();
        let saved = database
            .create_dsh_session(fixture(None, None))
            .expect("Create session");
        assert_eq!(
            database
                .get_dsh_session_by_sdk_id(&saved.sdk_session_id)
                .expect("Resolve SDK session id"),
            Some(saved)
        );
        let mut duplicate = fixture(None, None);
        duplicate.id = "friday-session-duplicate".into();
        assert!(database.create_dsh_session(duplicate).is_err());
    }

    #[test]
    fn event_history_is_bounded_and_keeps_only_safe_summary_fields() {
        let database = database();
        database
            .create_dsh_session(fixture(None, None))
            .expect("Create personal session");
        for _ in 0..(DSH_SESSION_EVENT_LIMIT + 5) {
            database
                .append_dsh_session_event(
                    "friday-session-1",
                    "session/status",
                    Some("running"),
                    Some("search"),
                )
                .expect("Append event");
        }
        let events = database
            .list_dsh_session_events("friday-session-1", 0, usize::MAX)
            .expect("Read bounded events");
        assert_eq!(events.len(), DSH_SESSION_EVENT_LIMIT);
        assert_eq!(events.first().map(|event| event.sequence), Some(6));
        assert_eq!(
            events.last().map(|event| event.sequence),
            Some((DSH_SESSION_EVENT_LIMIT + 5) as i64)
        );
        assert!(events
            .iter()
            .all(|event| event.method == "session/status"
                && event.state.as_deref() == Some("running")));
        assert!(
            database
                .list_dsh_session_events("friday-session-1", 200, 2)
                .expect("Page events")
                .len()
                <= 2
        );
        assert!(database
            .append_dsh_session_event("friday-session-1", "", None, None)
            .is_err());
        assert!(database
            .append_dsh_session_event(
                "friday-session-1",
                "session/event",
                Some("Bearer secret"),
                None
            )
            .is_err());
        let session = database
            .get_dsh_session("friday-session-1")
            .expect("Get session")
            .expect("Saved session");
        assert!(database
            .delete_dsh_session(&session.id, session.revision)
            .expect("Delete session with events"));
        assert!(database
            .list_dsh_session_events("friday-session-1", 0, 1)
            .expect("Read deleted event log")
            .is_empty());
    }

    #[test]
    fn runtime_event_sequences_are_idempotent_and_preserve_gaps() {
        let database = database();
        database
            .create_dsh_session(fixture(None, None))
            .expect("Create session");
        assert!(database
            .append_dsh_session_event_at_sequence(
                "friday-session-1",
                4,
                "session/status",
                Some("running"),
                Some("research.search"),
            )
            .expect("Record event"));
        assert!(!database
            .append_dsh_session_event_at_sequence(
                "friday-session-1",
                4,
                "session/status",
                Some("running"),
                Some("research.search"),
            )
            .expect("Ignore duplicate"));
        assert!(!database
            .append_dsh_session_event_at_sequence(
                "friday-session-1",
                3,
                "session/status",
                Some("idle"),
                None,
            )
            .expect("Ignore out-of-order event"));
        assert!(database
            .append_dsh_session_event_at_sequence(
                "friday-session-1",
                8,
                "session/status",
                Some("idle"),
                None,
            )
            .expect("Record a later event"));
        let events = database
            .list_dsh_session_events("friday-session-1", 0, 10)
            .expect("Read events");
        assert_eq!(
            events
                .iter()
                .map(|event| event.sequence)
                .collect::<Vec<_>>(),
            vec![4, 8]
        );
    }

    #[test]
    fn restarted_runtime_sequences_continue_the_durable_timeline() {
        let database = database();
        database
            .create_dsh_session(fixture(None, None))
            .expect("Create session");
        // An existing installation can already have events with large runtime
        // sequence numbers. Its new runtime starts at one again.
        assert!(database
            .append_dsh_session_event_at_sequence(
                "friday-session-1",
                600,
                "session.status",
                Some("idle"),
                None,
            )
            .expect("Retain legacy history"));
        database
            .init_dsh_session_schema()
            .expect("Idempotent schema upgrade");
        assert!(database
            .append_dsh_runtime_event(
                "friday-session-1",
                "runtime-a",
                1,
                "session.status",
                Some("running"),
                None,
            )
            .expect("Record first generation"));
        assert!(!database
            .append_dsh_runtime_event(
                "friday-session-1",
                "runtime-a",
                1,
                "session.status",
                Some("running"),
                None,
            )
            .expect("Ignore duplicate"));
        assert!(database
            .append_dsh_runtime_event(
                "friday-session-1",
                "runtime-b",
                1,
                "session.status",
                Some("idle"),
                None,
            )
            .expect("Record restart"));
        assert!(!database
            .append_dsh_runtime_event(
                "friday-session-1",
                "runtime-a",
                1,
                "session.status",
                Some("running"),
                None,
            )
            .expect("Retain prior generation cursor"));
        let events = database
            .list_dsh_session_events("friday-session-1", 600, 10)
            .expect("Read recovered history");
        assert_eq!(
            events
                .iter()
                .map(|event| event.sequence)
                .collect::<Vec<_>>(),
            vec![601, 602]
        );
        assert_eq!(
            events.last().and_then(|event| event.state.as_deref()),
            Some("idle")
        );
        let recovered = database
            .get_dsh_session("friday-session-1")
            .expect("Read recovered status")
            .expect("Saved session");
        assert_eq!(recovered.status, DshSessionStatus::Idle);
        assert_eq!(
            recovered.revision, 3,
            "Each distinct status change updates the optimistic revision once"
        );
    }

    #[test]
    fn runtime_status_failure_rolls_back_event_cursor_and_projection_together() {
        let database = database();
        let original = database
            .create_dsh_session(fixture(None, None))
            .expect("Create session");
        database.conn.execute_batch(
            "CREATE TEMP TRIGGER reject_test_runtime_status BEFORE UPDATE OF status ON dsh_sessions
             WHEN NEW.id='friday-session-1' AND NEW.status='running'
             BEGIN SELECT RAISE(ABORT, 'injected status projection failure'); END;"
        ).expect("Inject one isolated projection failure");
        assert!(database
            .append_dsh_runtime_event(
                &original.id,
                "runtime-a",
                1,
                "session.status",
                Some("running"),
                None
            )
            .is_err());
        assert_eq!(
            database
                .get_dsh_session(&original.id)
                .expect("Read unchanged session"),
            Some(original.clone())
        );
        assert!(database
            .list_dsh_session_events(&original.id, 0, 10)
            .expect("Read rolled-back history")
            .is_empty());
        let cursor_count: i64 = database
            .conn
            .query_row(
                "SELECT COUNT(*) FROM dsh_session_runtime_cursors WHERE session_id=?1",
                params![original.id],
                |row| row.get(0),
            )
            .expect("Read rolled-back cursor");
        assert_eq!(cursor_count, 0);
        database
            .conn
            .execute_batch("DROP TRIGGER reject_test_runtime_status;")
            .expect("Remove injected failure");
        assert!(database
            .append_dsh_runtime_event(
                &original.id,
                "runtime-a",
                1,
                "session.status",
                Some("running"),
                None
            )
            .expect("Retry the same unconsumed receipt"));
        let running = database
            .get_dsh_session(&original.id)
            .expect("Read projected state")
            .expect("Saved session");
        assert_eq!(running.status, DshSessionStatus::Running);
        assert_eq!(running.revision, original.revision + 1);
        assert!(!database
            .append_dsh_runtime_event(
                &original.id,
                "runtime-a",
                1,
                "session.status",
                Some("idle"),
                None
            )
            .expect("Reject a replay with a changed body"));
        assert_eq!(
            database
                .get_dsh_session(&original.id)
                .expect("Read idempotent state"),
            Some(running)
        );
        assert_eq!(
            database
                .list_dsh_session_events(&original.id, 0, 10)
                .expect("Read committed receipt")
                .len(),
            1
        );
    }

    #[test]
    fn runtime_status_projection_preserves_archive_and_ignores_unrelated_states() {
        let database = database();
        let original = database
            .create_dsh_session(fixture(None, None))
            .expect("Create session");
        for (sequence, method, state) in [
            (1, "session.status", "archived"),
            (2, "session.status", "unknown-state"),
            (3, "session.event", "running"),
        ] {
            assert!(database
                .append_dsh_runtime_event(
                    &original.id,
                    "runtime-a",
                    sequence,
                    method,
                    Some(state),
                    None
                )
                .expect("Record metadata without a status transition"));
        }
        let unchanged = database
            .get_dsh_session(&original.id)
            .expect("Read unchanged status")
            .expect("Saved session");
        assert_eq!(unchanged.status, DshSessionStatus::Created);
        assert_eq!(unchanged.revision, original.revision);
        let mut archived = unchanged;
        archived.status = DshSessionStatus::Archived;
        let archived = database
            .update_dsh_session(&archived, archived.revision)
            .expect("Archive through the FRIDAY-owned path");
        assert!(database
            .append_dsh_runtime_event(
                &original.id,
                "runtime-a",
                4,
                "session.status",
                Some("running"),
                None
            )
            .expect("Retain a late runtime receipt"));
        let retained = database
            .get_dsh_session(&original.id)
            .expect("Read archive")
            .expect("Saved session");
        assert_eq!(retained.status, DshSessionStatus::Archived);
        assert_eq!(retained.revision, archived.revision);
    }

    #[test]
    fn runtime_status_revision_overflow_does_not_consume_the_receipt() {
        let database = database();
        let original = database
            .create_dsh_session(fixture(None, None))
            .expect("Create session");
        database
            .conn
            .execute(
                "UPDATE dsh_sessions SET revision=?1 WHERE id=?2",
                params![u32::MAX, original.id],
            )
            .expect("Place the fixture at its revision limit");
        assert!(database
            .append_dsh_runtime_event(
                &original.id,
                "runtime-a",
                1,
                "session.status",
                Some("running"),
                None
            )
            .is_err());
        let retained = database
            .get_dsh_session(&original.id)
            .expect("Read bounded revision")
            .expect("Saved session");
        assert_eq!(retained.status, DshSessionStatus::Created);
        assert_eq!(retained.revision, u32::MAX);
        assert!(database
            .list_dsh_session_events(&original.id, 0, 10)
            .expect("Read unconsumed history")
            .is_empty());
        let cursor_count: i64 = database
            .conn
            .query_row(
                "SELECT COUNT(*) FROM dsh_session_runtime_cursors WHERE session_id=?1",
                params![original.id],
                |row| row.get(0),
            )
            .expect("Read unconsumed cursor");
        assert_eq!(cursor_count, 0);
    }

    #[test]
    fn runtime_cursors_survive_history_pruning_and_cascade_with_session() {
        let database = database();
        let session = database
            .create_dsh_session(fixture(None, None))
            .expect("Create session");
        for sequence in 1..=(DSH_SESSION_EVENT_LIMIT as i64 + 5) {
            assert!(database
                .append_dsh_runtime_event(
                    &session.id,
                    "runtime-a",
                    sequence,
                    "session.event",
                    None,
                    None,
                )
                .expect("Append runtime event"));
        }
        assert!(!database
            .append_dsh_runtime_event(&session.id, "runtime-a", 1, "session.event", None, None,)
            .expect("Ignore pruned replay"));
        let events = database
            .list_dsh_session_events(&session.id, 0, usize::MAX)
            .expect("Read bounded history");
        assert_eq!(events.len(), DSH_SESSION_EVENT_LIMIT);
        assert_eq!(events.first().map(|event| event.sequence), Some(6));
        assert!(database
            .delete_dsh_session(&session.id, session.revision)
            .expect("Delete session"));
        let cursors: i64 = database
            .conn
            .query_row(
                "SELECT COUNT(*) FROM dsh_session_runtime_cursors WHERE session_id=?1",
                params![session.id],
                |row| row.get(0),
            )
            .expect("Read cursor count");
        assert_eq!(cursors, 0);
    }
    #[test]
    fn runtime_config_migrates_a_v9_table_without_changing_its_saved_binding() {
        let conn = rusqlite::Connection::open_in_memory().expect("Legacy connection");
        conn.execute_batch("CREATE TABLE dsh_sessions (
            id TEXT PRIMARY KEY,sdk_session_id TEXT NOT NULL,project_id TEXT,root TEXT,
            profile TEXT NOT NULL,provider TEXT NOT NULL,model TEXT NOT NULL,
            name TEXT NOT NULL,status TEXT NOT NULL,created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,revision INTEGER NOT NULL,provider_fingerprint TEXT);
            INSERT INTO dsh_sessions VALUES ('old','sdk-old',NULL,NULL,'sdk','profile:primary','model','History','idle',1,2,3,'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');").expect("Historical table");
        let db = Database { conn };
        db.init_dsh_session_schema().expect("Add optional policy column");
        db.init_dsh_session_schema().expect("Idempotent migration");
        let row = db.get_dsh_session("old").expect("Read historical session").expect("Session retained");
        assert_eq!(row.runtime_config, None);
        assert_eq!(row.provider_fingerprint.as_deref(), Some("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"));
        assert_eq!((row.created_at, row.updated_at, row.revision), (1,2,3));
    }

    #[test]
    fn runtime_config_roundtrip_rename_archive_and_immutability() {
        let db = database();
        let policy = crate::dsh_provider::DshRuntimeConfig { context_window_tokens: 131_072, ..Default::default() };
        let mut request = fixture(None, None); request.runtime_config = Some(policy.clone());
        request.provider_fingerprint = Some("b".repeat(64));
        let mut saved = db.create_dsh_session(request).expect("Save custom session");
        assert_eq!(db.get_dsh_session(&saved.id).expect("Read").expect("Found").runtime_config, Some(policy.clone()));
        saved.name = "Renamed".into();
        saved = db.update_dsh_session(&saved, saved.revision).expect("Rename without changing limits");
        saved.status = DshSessionStatus::Archived;
        saved = db.update_dsh_session(&saved, saved.revision).expect("Archive without changing limits");
        assert_eq!(saved.runtime_config, Some(policy));
        let revision = saved.revision;
        let mut mutated = saved.clone(); mutated.runtime_config = None;
        assert!(db.update_dsh_session(&mutated, revision).is_err());
        assert_eq!(db.get_dsh_session(&saved.id).expect("Read unchanged").expect("Found"), saved);
    }

    #[test]
    fn runtime_config_rejects_malformed_persisted_and_normalizes_complete_defaults() {
        let db = database();
        let mut request = fixture(None, None); request.runtime_config = Some(Default::default());
        let saved = db.create_dsh_session(request).expect("Canonicalize defaults");
        assert_eq!(saved.runtime_config, None);
        for raw in ["{}", "null", "{\"schemaVersion\":99}", "not json"] {
            db.conn.execute("UPDATE dsh_sessions SET runtime_config_json=?1 WHERE id=?2", params![raw,saved.id]).expect("Inject corrupt storage");
            assert!(db.get_dsh_session(&saved.id).is_err());
        }
        let noncanonical = serde_json::to_string(&crate::dsh_provider::DshRuntimeConfig::default()).expect("Complete defaults");
        db.conn.execute("UPDATE dsh_sessions SET runtime_config_json=?1 WHERE id=?2", params![noncanonical,saved.id]).expect("Inject noncanonical stored defaults");
        assert!(db.get_dsh_session(&saved.id).is_err());
    }

}
