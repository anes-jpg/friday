//! Durable, public-only DeepSeek Harness conversation history.
//!
//! Parse the pinned SDK notification shape before crossing the persistence
//! boundary. Raw frames, instructions, model replay state, reasoning and tool
//! payloads never enter this table. Native callers still validate the captured
//! FRIDAY session/project ownership before exposing history through IPC.

use crate::memory::db::Database;
use rusqlite::{params, OptionalExtension, Transaction, TransactionBehavior};
use serde::{Deserialize, Serialize};
use serde_json::Value;

pub const DSH_MESSAGE_TEXT_LIMIT: usize = 64 * 1024;
pub const DSH_MESSAGE_READ_LIMIT: usize = 64;
/// Includes JSON encoding and the returned array's separators and brackets.
pub const DSH_MESSAGE_READ_BYTE_LIMIT: usize = 256 * 1024;
const MESSAGE_ID_LIMIT: usize = 200;
const CONTENT_BLOCK_LIMIT: usize = 256;
/// Last millisecond in year 9999; rejects overflow and nonsensical wire times.
const MAX_TIMESTAMP_MS: i64 = 253_402_300_799_999;

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DshMessageRole {
    User,
    Assistant,
}

impl DshMessageRole {
    fn as_str(self) -> &'static str {
        match self {
            Self::User => "user",
            Self::Assistant => "assistant",
        }
    }

    fn parse(value: &str) -> rusqlite::Result<Self> {
        match value {
            "user" => Ok(Self::User),
            "assistant" => Ok(Self::Assistant),
            _ => Err(invalid("Stored harness message role is invalid")),
        }
    }
}

/// A validated public message, without any source or replay metadata.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct IncomingDshMessage {
    /// Taken from notification params, never inferred from the active UI.
    pub sdk_session_id: String,
    pub sdk_message_id: String,
    pub role: DshMessageRole,
    pub text: String,
    pub sdk_occurred_at: i64,
    pub truncated: bool,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DshMessageRecord {
    /// FRIDAY-owned session identity, resolved from the immutable SDK binding.
    pub session_id: String,
    pub sdk_message_id: String,
    /// Monotonic, database-owned sequence used for bounded pagination.
    pub sequence: i64,
    pub role: DshMessageRole,
    pub text: String,
    /// Database receipt time, not an untrusted frame timestamp.
    pub occurred_at: i64,
    /// Validated SDK time, retained separately for display if desired.
    pub sdk_occurred_at: i64,
    /// True when public text or its text-block list exceeded the parser bound.
    pub truncated: bool,
}

fn invalid(message: &'static str) -> rusqlite::Error {
    rusqlite::Error::ToSqlConversionFailure(Box::new(std::io::Error::new(
        std::io::ErrorKind::InvalidInput,
        message,
    )))
}

fn valid_id(value: &str) -> bool {
    !value.trim().is_empty()
        && value.len() <= MESSAGE_ID_LIMIT
        && !value.chars().any(char::is_control)
}

fn valid_time(value: i64) -> bool {
    (0..=MAX_TIMESTAMP_MS).contains(&value)
}

fn valid_text(value: &str) -> bool {
    !value.trim().is_empty()
        && value.len() <= DSH_MESSAGE_TEXT_LIMIT
        && !value
            .chars()
            .any(|character| character.is_control() && !matches!(character, '\n' | '\r' | '\t'))
}

/// Append no more than the remaining UTF-8 byte budget, without splitting a
/// scalar value. Returns true if any part of this text had to be omitted.
fn append_text(target: &mut String, text: &str) -> bool {
    let remaining = DSH_MESSAGE_TEXT_LIMIT.saturating_sub(target.len());
    let mut end = text.len().min(remaining);
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    target.push_str(&text[..end]);
    end < text.len()
}

/// Parse notification `params`, not its outer JSON-RPC envelope. Only the
/// pinned 0.2.2rc2 user/model message shapes are accepted. In particular,
/// role=user instruction/context snapshots are not actual user messages.
pub fn parse_dsh_message(method: &str, payload: &Value) -> Option<IncomingDshMessage> {
    if method != "session.event" {
        return None;
    }
    let sdk_session_id = payload.get("sessionId")?.as_str()?;
    if !valid_id(sdk_session_id) {
        return None;
    }
    let event = payload.get("event")?;
    let data = event.get("data")?;
    let (message, role, source_kind) = match event.get("type")?.as_str()? {
        "assistant/message" => (data.get("message")?, DshMessageRole::Assistant, "model"),
        "user/message" => (data, DshMessageRole::User, "user"),
        _ => return None,
    };
    if message.get("role")?.as_str()? != role.as_str()
        || message.get("source")?.get("kind")?.as_str()? != source_kind
    {
        return None;
    }
    let sdk_message_id = message.get("id")?.as_str()?;
    let sdk_occurred_at = event.get("time")?.as_i64()?;
    if !valid_id(sdk_message_id) || !valid_time(sdk_occurred_at) {
        return None;
    }
    let blocks = message.get("content")?.as_array()?;
    let mut text = String::new();
    let mut truncated = blocks.len() > CONTENT_BLOCK_LIMIT;
    for block in blocks.iter().take(CONTENT_BLOCK_LIMIT) {
        if block.get("type").and_then(Value::as_str) != Some("text") {
            continue;
        }
        let Some(block_text) = block.get("text").and_then(Value::as_str) else {
            continue;
        };
        if block_text.is_empty() {
            continue;
        }
        if !text.is_empty() {
            truncated |= append_text(&mut text, "\n\n");
        }
        truncated |= append_text(&mut text, block_text);
    }
    if !valid_text(&text) {
        return None;
    }
    Some(IncomingDshMessage {
        sdk_session_id: sdk_session_id.to_owned(),
        sdk_message_id: sdk_message_id.to_owned(),
        role,
        text,
        sdk_occurred_at,
        truncated,
    })
}

fn validate_incoming(sdk_session_id: &str, message: &IncomingDshMessage) -> rusqlite::Result<()> {
    if !valid_id(sdk_session_id)
        || message.sdk_session_id != sdk_session_id
        || !valid_id(&message.sdk_message_id)
        || !valid_time(message.sdk_occurred_at)
        || !valid_text(&message.text)
    {
        return Err(invalid(
            "Harness message content or session identity is invalid",
        ));
    }
    Ok(())
}

fn message_from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<DshMessageRecord> {
    let role: String = row.get(3)?;
    let message = DshMessageRecord {
        session_id: row.get(0)?,
        sdk_message_id: row.get(1)?,
        sequence: row.get(2)?,
        role: DshMessageRole::parse(&role)?,
        text: row.get(4)?,
        occurred_at: row.get(5)?,
        sdk_occurred_at: row.get(6)?,
        truncated: row.get(7)?,
    };
    if !valid_id(&message.session_id)
        || !valid_id(&message.sdk_message_id)
        || message.sequence <= 0
        || !valid_time(message.occurred_at)
        || !valid_time(message.sdk_occurred_at)
        || !valid_text(&message.text)
    {
        return Err(invalid("Stored harness message is invalid"));
    }
    Ok(message)
}

impl Database {
    /// Call after `init_dsh_session_schema` on both database startup paths.
    /// History is durable: pagination limits never delete accepted messages.
    pub fn init_dsh_message_schema(&self) -> rusqlite::Result<()> {
        self.conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS dsh_messages (
                session_id TEXT NOT NULL REFERENCES dsh_sessions(id) ON DELETE CASCADE,
                sdk_message_id TEXT NOT NULL CHECK(length(CAST(sdk_message_id AS BLOB)) BETWEEN 1 AND 200),
                sequence INTEGER NOT NULL CHECK(sequence > 0),
                role TEXT NOT NULL CHECK(role IN ('user','assistant')),
                text TEXT NOT NULL CHECK(length(CAST(text AS BLOB)) BETWEEN 1 AND 65536),
                occurred_at INTEGER NOT NULL CHECK(occurred_at BETWEEN 0 AND 253402300799999),
                sdk_occurred_at INTEGER NOT NULL CHECK(sdk_occurred_at BETWEEN 0 AND 253402300799999),
                truncated INTEGER NOT NULL CHECK(truncated IN (0,1)),
                PRIMARY KEY(session_id,sequence),
                UNIQUE(session_id,sdk_message_id)
            );",
        )
    }

    /// Resolve the exact durable SDK binding and atomically append its public
    /// message. Replayed IDs and late events for archived sessions return None.
    /// Unknown sessions are errors; frames cannot create or rebind sessions.
    pub fn append_dsh_message(
        &self,
        sdk_session_id: &str,
        incoming: &IncomingDshMessage,
    ) -> rusqlite::Result<Option<DshMessageRecord>> {
        validate_incoming(sdk_session_id, incoming)?;
        let transaction = Transaction::new_unchecked(&self.conn, TransactionBehavior::Immediate)?;
        let session: Option<(String, String)> = transaction
            .query_row(
                "SELECT id,status FROM dsh_sessions WHERE sdk_session_id=?1",
                params![sdk_session_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()?;
        let (session_id, status) =
            session.ok_or_else(|| invalid("Harness message has no owning FRIDAY session"))?;
        if !valid_id(&session_id) {
            return Err(invalid("Harness message owner is invalid"));
        }
        if status == "archived" {
            return Ok(None);
        }
        let exists: bool = transaction.query_row(
            "SELECT EXISTS(SELECT 1 FROM dsh_messages WHERE session_id=?1 AND sdk_message_id=?2)",
            params![session_id, incoming.sdk_message_id],
            |row| row.get(0),
        )?;
        if exists {
            return Ok(None);
        }
        let latest: i64 = transaction.query_row(
            "SELECT COALESCE(MAX(sequence),0) FROM dsh_messages WHERE session_id=?1",
            params![session_id],
            |row| row.get(0),
        )?;
        let sequence = latest
            .checked_add(1)
            .ok_or_else(|| invalid("Harness message sequence limit reached"))?;
        let occurred_at = crate::memory::runs::now_ms();
        if !valid_time(occurred_at) {
            return Err(invalid("Harness message receipt time is invalid"));
        }
        transaction.execute(
            "INSERT INTO dsh_messages(session_id,sdk_message_id,sequence,role,text,occurred_at,sdk_occurred_at,truncated)
             VALUES(?1,?2,?3,?4,?5,?6,?7,?8)",
            params![session_id, incoming.sdk_message_id, sequence, incoming.role.as_str(), incoming.text, occurred_at, incoming.sdk_occurred_at, incoming.truncated],
        )?;
        transaction.execute(
            "UPDATE dsh_sessions SET updated_at=MAX(updated_at,?1) WHERE id=?2",
            params![occurred_at, session_id],
        )?;
        transaction.commit()?;
        Ok(Some(DshMessageRecord {
            session_id,
            sdk_message_id: incoming.sdk_message_id.clone(),
            sequence,
            role: incoming.role,
            text: incoming.text.clone(),
            occurred_at,
            sdk_occurred_at: incoming.sdk_occurred_at,
            truncated: incoming.truncated,
        }))
    }

    /// Read the newest bounded page, or the page before a prior first sequence.
    /// Rows are returned in conversation order; archived history stays readable.
    pub fn list_dsh_messages(
        &self,
        friday_session_id: &str,
        before_sequence: Option<i64>,
        limit: usize,
    ) -> rusqlite::Result<Vec<DshMessageRecord>> {
        if !valid_id(friday_session_id) || before_sequence.is_some_and(|sequence| sequence <= 0) {
            return Err(invalid("Harness transcript session identity is invalid"));
        }
        let limit = limit.clamp(1, DSH_MESSAGE_READ_LIMIT) as i64;
        let mut statement = self.conn.prepare(
            "SELECT session_id,sdk_message_id,sequence,role,text,occurred_at,sdk_occurred_at,truncated
             FROM dsh_messages WHERE session_id=?1 AND (?2 IS NULL OR sequence<?2)
             ORDER BY sequence DESC LIMIT ?3",
        )?;
        let mut rows = statement.query(params![friday_session_id, before_sequence, limit])?;
        let mut messages = Vec::new();
        let mut encoded_bytes = 2usize;
        while let Some(row) = rows.next()? {
            let message = message_from_row(row)?;
            let message_bytes = serde_json::to_vec(&message)
                .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?
                .len();
            let next_bytes = encoded_bytes + message_bytes + usize::from(!messages.is_empty());
            if next_bytes > DSH_MESSAGE_READ_BYTE_LIMIT {
                // Validated per-message bounds ensure the first record fits.
                if messages.is_empty() {
                    return Err(invalid(
                        "Stored harness message exceeds the response budget",
                    ));
                }
                break;
            }
            messages.push(message);
            encoded_bytes = next_bytes;
        }
        messages.reverse();
        Ok(messages)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;
    use serde_json::json;

    // Deliberately mirror only the existing session table contract used here.
    // This keeps transcript tests independent of providers, native UI and audio.
    fn database_at(path: Option<&std::path::Path>) -> Database {
        let conn = match path {
            Some(path) => Connection::open(path).expect("Open transcript fixture"),
            None => Connection::open_in_memory().expect("Open transcript fixture"),
        };
        conn.execute_batch(
            "PRAGMA foreign_keys=ON;
             CREATE TABLE IF NOT EXISTS dsh_sessions (
                id TEXT PRIMARY KEY,sdk_session_id TEXT NOT NULL UNIQUE,
                status TEXT NOT NULL,updated_at INTEGER NOT NULL
             );",
        )
        .expect("Initialize session binding fixture");
        let database = Database { conn };
        database
            .init_dsh_message_schema()
            .expect("Initialize transcript schema");
        database
    }

    fn bind(database: &Database, friday_id: &str, sdk_id: &str) {
        database
            .conn
            .execute(
                "INSERT INTO dsh_sessions(id,sdk_session_id,status,updated_at) VALUES(?1,?2,'running',0)",
                params![friday_id, sdk_id],
            )
            .expect("Bind FRIDAY session");
    }

    fn user_payload(id: &str, text: &str) -> Value {
        json!({"sessionId":"provider-chat-output","event":{
            "type":"user/message","seq":8,"time":1796119854431_i64,
            "data":{"content":[{"type":"text","text":text}],"source":{"kind":"user"},
                "role":"user","id":id},"surfaceOp":"append"}})
    }

    fn assistant_payload() -> Value {
        // Exact captured 0.2.2rc2 structural shape; synthetic public probe text.
        json!({"sessionId":"provider-chat-output","event":{
            "type":"assistant/message","seq":16,"time":1796119854566_i64,
            "data":{"turn":1,"step":1,"message":{"role":"assistant",
                "content":[{"type":"text","text":"Local provider probe complete."}],
                "source":{"kind":"model","provider":"friday-workspace-v1","model":"friday-local-probe-model",
                    "replayState":{"response":{"kind":"pi-ai","version":2,"responseId":"private-replay"}}},
                "id":"f8ebdeb7-33a0-4683-8b4b-77c2c4b43eef"},
                "usage":{"inputTokens":16,"outputTokens":5},
                "stream":[{"type":"text-chunks","texts":["private-stream-copy"]}]},
            "surfaceOp":"append"}})
    }

    fn incoming(id: &str, text: &str) -> IncomingDshMessage {
        parse_dsh_message("session.event", &user_payload(id, text))
            .expect("Parse public user message")
    }

    #[test]
    fn parses_exact_captured_user_and_assistant_shapes_without_private_metadata() {
        let user = incoming(
            "74ac2a19-785d-49b9-9abf-d179ff3c856f",
            "Reply with one sentence. Do not use tools.",
        );
        assert_eq!(user.role, DshMessageRole::User);
        assert_eq!(user.sdk_occurred_at, 1796119854431);
        let assistant =
            parse_dsh_message("session.event", &assistant_payload()).expect("Parse model reply");
        assert_eq!(assistant.role, DshMessageRole::Assistant);
        assert_eq!(assistant.text, "Local provider probe complete.");
        let database = database_at(None);
        bind(&database, "friday-session", "provider-chat-output");
        database
            .append_dsh_message("provider-chat-output", &user)
            .expect("Save user");
        database
            .append_dsh_message("provider-chat-output", &assistant)
            .expect("Save reply");
        let rows = database
            .list_dsh_messages("friday-session", None, 20)
            .expect("Read public transcript");
        let encoded = serde_json::to_string(&rows).expect("Encode public transcript");
        for private in [
            "private-replay",
            "private-stream-copy",
            "inputTokens",
            "replayState",
            "provider-chat-output",
            "friday-local-probe-model",
        ] {
            assert!(!encoded.contains(private), "Must omit {private}");
        }
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0].session_id, "friday-session");
        assert_eq!(rows[1].sequence, 2);
    }

    #[test]
    fn rejects_instruction_context_private_system_and_unknown_events() {
        for kind in [
            "agent-instructions",
            "runtime-context",
            "skill-context",
            "time-context",
            "system",
            "tool",
            "model",
            "unknown",
        ] {
            let mut payload = user_payload("message", "Private context must never be persisted");
            payload["event"]["data"]["source"]["kind"] = json!(kind);
            assert!(
                parse_dsh_message("session.event", &payload).is_none(),
                "Reject {kind}"
            );
        }
        for kind in [
            "system/message",
            "assistant/reasoning",
            "tool/result",
            "request/context",
            "assistant/message-delta",
            "unknown",
        ] {
            let mut payload = assistant_payload();
            payload["event"]["type"] = json!(kind);
            assert!(parse_dsh_message("session.event", &payload).is_none());
        }
        for kind in ["user", "tool", "agent-instructions", "unknown"] {
            let mut payload = assistant_payload();
            payload["event"]["data"]["message"]["source"]["kind"] = json!(kind);
            assert!(parse_dsh_message("session.event", &payload).is_none());
        }
        let mut wrong_role = assistant_payload();
        wrong_role["event"]["data"]["message"]["role"] = json!("system");
        assert!(parse_dsh_message("session.event", &wrong_role).is_none());
        assert!(parse_dsh_message("session/message", &assistant_payload()).is_none());
    }

    #[test]
    fn extracts_only_text_blocks_and_never_uses_stream_or_tool_fallbacks() {
        let mut payload = assistant_payload();
        payload["event"]["data"]["message"]["content"] = json!([
            {"type":"reasoning","text":"Private reasoning"},
            {"type":"text","text":"Visible first"},
            {"type":"tool-result","text":"Private tool result"},
            {"type":"tool-call","arguments":{"text":"Private arguments"}},
            {"type":"text","text":"Visible second"}
        ]);
        let message = parse_dsh_message("session.event", &payload).expect("Visible text blocks");
        assert_eq!(message.text, "Visible first\n\nVisible second");
        payload["event"]["data"]["message"]["content"] =
            json!([{ "type":"reasoning","text":"Private" }]);
        assert!(parse_dsh_message("session.event", &payload).is_none());
    }

    #[test]
    fn enforces_identity_time_and_visible_text_bounds() {
        for key in ["sessionId", "event"] {
            let mut payload = user_payload("message", "Text");
            payload[key] = Value::Null;
            assert!(parse_dsh_message("session.event", &payload).is_none());
        }
        for id in [String::new(), " ".into(), "a".repeat(201), "bad\nid".into()] {
            assert!(parse_dsh_message("session.event", &user_payload(&id, "Text")).is_none());
        }
        for time in [
            json!(-1),
            json!(i64::MAX),
            json!(1.5),
            json!("1796119854431"),
            Value::Null,
        ] {
            let mut payload = user_payload("message", "Text");
            payload["event"]["time"] = time;
            assert!(parse_dsh_message("session.event", &payload).is_none());
        }
        for text in ["", " \n\t ", "Hidden\u{0}text", "Hidden\u{1b}text"] {
            assert!(parse_dsh_message("session.event", &user_payload("message", text)).is_none());
        }
        assert_eq!(
            incoming("message", "Visible\nnew line\tindent").text,
            "Visible\nnew line\tindent"
        );
    }

    #[test]
    fn truncates_utf8_safely_and_marks_excess_text_blocks() {
        let text = format!("{}🦀tail", "a".repeat(DSH_MESSAGE_TEXT_LIMIT - 1));
        let message = incoming("large", &text);
        assert_eq!(message.text.len(), DSH_MESSAGE_TEXT_LIMIT - 1);
        assert!(message.truncated);
        assert_eq!(
            incoming("exact", &"é".repeat(DSH_MESSAGE_TEXT_LIMIT / 2))
                .text
                .len(),
            DSH_MESSAGE_TEXT_LIMIT
        );
        assert!(!incoming("exact", &"é".repeat(DSH_MESSAGE_TEXT_LIMIT / 2)).truncated);
        let mut payload = user_payload("blocks", "Text");
        payload["event"]["data"]["content"] = json!(vec![
            json!({"type":"text","text":"a"});
            CONTENT_BLOCK_LIMIT + 1
        ]);
        let message = parse_dsh_message("session.event", &payload).expect("Bounded blocks");
        assert!(message.truncated);
        assert_eq!(message.text.matches('a').count(), CONTENT_BLOCK_LIMIT);
    }

    #[test]
    fn binds_only_the_exact_saved_sdk_session_and_isolates_identical_message_ids() {
        let database = database_at(None);
        bind(&database, "friday-a", "provider-chat-output");
        bind(&database, "friday-b", "sdk-b");
        let message = incoming("same-id", "Session A");
        assert!(database.append_dsh_message("sdk-b", &message).is_err());
        assert!(database
            .append_dsh_message("missing-sdk", &message)
            .is_err());
        let mut orphan = message.clone();
        orphan.sdk_session_id = "missing-sdk".into();
        assert!(database.append_dsh_message("missing-sdk", &orphan).is_err());
        let mut oversized = message.clone();
        oversized.text = "a".repeat(DSH_MESSAGE_TEXT_LIMIT + 1);
        assert!(database
            .append_dsh_message("provider-chat-output", &oversized)
            .is_err());
        database
            .append_dsh_message("provider-chat-output", &message)
            .expect("Save A");
        let mut second = message.clone();
        second.sdk_session_id = "sdk-b".into();
        second.text = "Session B".into();
        database
            .append_dsh_message("sdk-b", &second)
            .expect("Save B");
        assert_eq!(
            database
                .list_dsh_messages("friday-a", None, 20)
                .expect("Read A")[0]
                .text,
            "Session A"
        );
        assert_eq!(
            database
                .list_dsh_messages("friday-b", None, 20)
                .expect("Read B")[0]
                .text,
            "Session B"
        );
        assert!(database
            .list_dsh_messages("provider-chat-output", None, 20)
            .expect("SDK ID is not FRIDAY ID")
            .is_empty());
    }

    #[test]
    fn archive_blocks_late_writes_but_preserves_history_and_delete_cascades() {
        let database = database_at(None);
        bind(&database, "friday", "provider-chat-output");
        database
            .append_dsh_message(
                "provider-chat-output",
                &incoming("before", "Saved before archive"),
            )
            .expect("Save message");
        database
            .conn
            .execute(
                "UPDATE dsh_sessions SET status='archived' WHERE id='friday'",
                [],
            )
            .expect("Archive session");
        assert!(database
            .append_dsh_message("provider-chat-output", &incoming("late", "Late frame"))
            .expect("Ignore archived event")
            .is_none());
        assert_eq!(
            database
                .list_dsh_messages("friday", None, 20)
                .expect("Read archived history")
                .len(),
            1
        );
        database
            .conn
            .execute("DELETE FROM dsh_sessions WHERE id='friday'", [])
            .expect("Delete owning session");
        assert!(database
            .list_dsh_messages("friday", None, 20)
            .expect("Read deleted history")
            .is_empty());
    }

    #[test]
    fn persists_restart_dedup_and_owns_sequence_and_receipt_times() {
        let path = std::env::temp_dir().join(format!(
            "friday-dsh-messages-{}-{}.sqlite",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .expect("Current fixture time")
                .as_nanos()
        ));
        let message = incoming("stable-id", "Persisted reply");
        {
            let database = database_at(Some(&path));
            bind(&database, "friday", "provider-chat-output");
            let saved = database
                .append_dsh_message("provider-chat-output", &message)
                .expect("Save durable message")
                .expect("New message");
            assert_eq!(saved.sequence, 1);
            assert!(saved.occurred_at > 0);
            assert_ne!(saved.occurred_at, message.sdk_occurred_at);
        }
        {
            let database = database_at(Some(&path));
            let mut replay = message;
            replay.text = "Replayed modified text must not overwrite".into();
            assert!(database
                .append_dsh_message("provider-chat-output", &replay)
                .expect("Dedup replay")
                .is_none());
            let second = database
                .append_dsh_message("provider-chat-output", &incoming("second", "Next message"))
                .expect("Save second")
                .expect("New second message");
            assert_eq!(second.sequence, 2);
            let rows = database
                .list_dsh_messages("friday", None, 20)
                .expect("Read after restart");
            assert_eq!(rows.len(), 2);
            assert_eq!(rows[0].text, "Persisted reply");
        }
        std::fs::remove_file(path).expect("Remove isolated database");
    }

    #[test]
    fn paginates_full_history_without_retention_deletion() {
        let database = database_at(None);
        bind(&database, "friday", "provider-chat-output");
        for number in 0..205 {
            database
                .append_dsh_message(
                    "provider-chat-output",
                    &incoming(&format!("message-{number}"), "Retained history"),
                )
                .expect("Save history");
        }
        let first = database
            .list_dsh_messages("friday", None, usize::MAX)
            .expect("Read bounded first page");
        assert_eq!(first.len(), DSH_MESSAGE_READ_LIMIT);
        assert_eq!(first.last().expect("Newest reply").sequence, 205);
        let mut collected = first;
        loop {
            let before = collected.first().expect("Prior page").sequence;
            let mut page = database
                .list_dsh_messages("friday", Some(before), usize::MAX)
                .expect("Read earlier page");
            if page.is_empty() {
                break;
            }
            page.extend(collected);
            collected = page;
        }
        assert_eq!(collected.len(), 205);
        assert_eq!(collected[0].sequence, 1);
        assert_eq!(
            collected.last().expect("Last retained message").sequence,
            205
        );
        assert_eq!(
            database
                .list_dsh_messages("friday", None, 0)
                .expect("Clamp zero read")
                .len(),
            1
        );
        assert!(database.list_dsh_messages("friday", Some(0), 20).is_err());
        assert!(database.list_dsh_messages("friday", Some(-1), 20).is_err());
    }

    #[test]
    fn bounds_encoded_reads_even_for_escaped_text_and_multibyte_ids() {
        let database = database_at(None);
        let friday_id = "é".repeat(100);
        bind(&database, &friday_id, "provider-chat-output");
        let large = "\"\\\t\n".repeat(DSH_MESSAGE_TEXT_LIMIT / 4);
        for number in 0..6 {
            database
                .append_dsh_message(
                    "provider-chat-output",
                    &incoming(&format!("message-{number}"), &large),
                )
                .expect("Save large message");
        }
        let page = database
            .list_dsh_messages(&friday_id, None, usize::MAX)
            .expect("Read byte-bounded page");
        assert!(!page.is_empty());
        assert!(page.len() < 6);
        assert!(
            serde_json::to_vec(&page).expect("Encode response").len()
                <= DSH_MESSAGE_READ_BYTE_LIMIT
        );
        assert_eq!(page[0].text, large);
        assert!(!page[0].truncated);
        let next = database
            .list_dsh_messages(
                &friday_id,
                Some(page.first().expect("Page cursor").sequence),
                64,
            )
            .expect("Read earlier byte-bounded page");
        assert!(!next.is_empty());
        assert!(
            next.last().expect("Earlier page").sequence
                < page.first().expect("Prior cursor").sequence
        );
    }

    #[test]
    fn failed_session_update_rolls_back_message_and_does_not_consume_sequence() {
        let database = database_at(None);
        bind(&database, "friday", "provider-chat-output");
        database.conn.execute_batch("CREATE TEMP TRIGGER reject_transcript_update BEFORE UPDATE OF updated_at ON dsh_sessions BEGIN SELECT RAISE(ABORT,'fixture failure'); END;").expect("Install rollback fixture");
        assert!(database
            .append_dsh_message("provider-chat-output", &incoming("one", "First attempt"))
            .is_err());
        assert!(database
            .list_dsh_messages("friday", None, 64)
            .expect("Read rolled back rows")
            .is_empty());
        database
            .conn
            .execute_batch("DROP TRIGGER reject_transcript_update;")
            .expect("Remove rollback fixture");
        let saved = database
            .append_dsh_message(
                "provider-chat-output",
                &incoming("one", "Retried after rollback"),
            )
            .expect("Retry atomic append")
            .expect("New message");
        assert_eq!(saved.sequence, 1);
    }
}
