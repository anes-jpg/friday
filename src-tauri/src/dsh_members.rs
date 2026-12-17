//! Durable identities for accepted, real upstream subagent activations.
//!
//! A member is an actor below a FRIDAY root session, never another UI session.
//! The private bridge must await accepted input and this binding before a child
//! may discover or execute native tools. Lifecycle notifications alone cannot
//! bind a member. This module grants no approval and starts no upstream work.

use super::control::{DshControlOperation, DshMemberMode};
use super::{
    require_session, resolve_authority, ActiveRuntime, Authority, DshHostActions, StoredAction,
};
use crate::memory::db::Database;
use crate::memory::dsh_sessions::DshSessionRecord;
use crate::memory::runs::now_ms;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

const HISTORY_LIMIT: i64 = 200;
const MAX_OUTPUT_BYTES: usize = 64 * 1024;
const MAX_ERROR_BYTES: usize = 8 * 1024;

/// Prevent a stop lease from being used to create fresh execution authority.
pub(super) enum MemberAdmission<'a> {
    Bind,
    Revoke { run_id: &'a str },
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DshMemberProvider {
    Spawn,
    Fork,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DshMemberStatus {
    Running,
    Stopping,
    Completed,
    Failed,
    Cancelled,
    Interrupted,
}

impl DshMemberStatus {
    fn as_str(self) -> &'static str {
        match self {
            Self::Running => "running",
            Self::Stopping => "stopping",
            Self::Completed => "completed",
            Self::Failed => "failed",
            Self::Cancelled => "cancelled",
            Self::Interrupted => "interrupted",
        }
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DshMemberEndStatus {
    Completed,
    Failed,
    Cancelled,
    Interrupted,
}

impl From<DshMemberEndStatus> for DshMemberStatus {
    fn from(value: DshMemberEndStatus) -> Self {
        match value {
            DshMemberEndStatus::Completed => Self::Completed,
            DshMemberEndStatus::Failed => Self::Failed,
            DshMemberEndStatus::Cancelled => Self::Cancelled,
            DshMemberEndStatus::Interrupted => Self::Interrupted,
        }
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DshMemberBind {
    pub request_id: String,
    /// The root SDK session, selected by the admitted desktop control.
    pub sdk_session_id: String,
    pub lease: String,
    pub member_sdk_session_id: String,
    pub parent_sdk_session_id: String,
    /// Upstream residency epoch, not a native tool run or a durable Session id.
    pub run_id: String,
    pub name: String,
    pub provider: DshMemberProvider,
    /// The actual accepted inbox receipt; a start event precedes acceptance.
    pub message_id: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DshMemberRevoke {
    pub request_id: String,
    pub sdk_session_id: String,
    pub lease: String,
    pub member_sdk_session_id: String,
    pub run_id: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DshMemberEnd {
    pub sdk_session_id: String,
    pub member_sdk_session_id: String,
    pub run_id: String,
    pub status: DshMemberEndStatus,
    pub output: Option<String>,
    #[serde(default)]
    pub output_truncated: bool,
    /// Exact receipt/disposal completion in addition to the matching end edge.
    #[serde(default)]
    pub cleanup_confirmed: bool,
    pub error: Option<String>,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DshMemberBinding {
    pub id: String,
    pub session_id: String,
    pub project_id: Option<String>,
    pub sdk_session_id: String,
    pub member_sdk_session_id: String,
    pub parent_sdk_session_id: String,
    pub run_id: String,
    pub name: String,
    pub provider: DshMemberProvider,
    pub message_id: String,
    pub request_id: String,
    pub runtime_id: String,
    pub runtime_generation: String,
    pub root: String,
    pub expected_project_root: Option<String>,
    pub provider_profile_id: String,
    pub provider_fingerprint: String,
    pub thread_id: String,
    pub status: DshMemberStatus,
    /// Revocation is monotonic, including after a late truthful completion.
    pub revoked_at: Option<i64>,
    /// Only an exact upstream end sets this; restart/revoke is not a join.
    pub ended_at: Option<i64>,
    #[serde(default)]
    pub cleanup_confirmed: bool,
    pub output: Option<String>,
    pub output_truncated: bool,
    pub error: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DshMemberView {
    #[serde(flatten)]
    pub binding: DshMemberBinding,
    pub stale: bool,
    pub goal_scope: Option<super::goals::DshGoalMemberScope>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct AcceptedMemberResult {
    member_id: String,
    run_id: String,
    name: String,
    message_id: String,
    status: DshMemberStatus,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct StoppedMemberResult {
    member_id: String,
    run_id: String,
    status: DshMemberStatus,
    cleanup_confirmed: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct MemberEpochRef {
    member_id: String,
    run_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct StoppedAllResult {
    member_count: usize,
    admission_closed: bool,
    cleanup_confirmed: bool,
    epochs: Vec<MemberEpochRef>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct InspectedMember {
    id: String,
    kind: String,
    parent_id: String,
    depth: usize,
    path: Option<String>,
    activity: Option<String>,
    mode: Option<String>,
    label: Option<String>,
    name: Option<String>,
    has_children: Option<bool>,
    reason: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct InspectedMembers {
    members: Vec<InspectedMember>,
    total: usize,
    truncated: bool,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SavedMember {
    binding: DshMemberBinding,
    lease: String,
}

#[derive(Clone, Debug, Eq, PartialEq)]
struct CapturedOwner {
    session_id: String,
    project_id: Option<String>,
    sdk_session_id: String,
    runtime_id: String,
    runtime_generation: String,
    root: String,
    expected_project_root: Option<String>,
    provider_profile_id: String,
    provider_fingerprint: String,
}

impl CapturedOwner {
    fn capture(authority: &Authority) -> Self {
        Self {
            session_id: authority.session.id.clone(),
            project_id: authority.session.project_id.clone(),
            sdk_session_id: authority.session.sdk_session_id.clone(),
            runtime_id: authority.runtime.id.clone(),
            runtime_generation: authority.runtime.generation.clone(),
            root: authority.canonical_root.to_string_lossy().into_owned(),
            expected_project_root: authority.saved_project_root.clone(),
            provider_profile_id: authority.runtime.identity.profile_id.clone(),
            provider_fingerprint: authority.runtime.fingerprint.clone(),
        }
    }

    fn matches(&self, member: &DshMemberBinding) -> bool {
        self.session_id == member.session_id
            && self.project_id == member.project_id
            && self.sdk_session_id == member.sdk_session_id
            && self.runtime_id == member.runtime_id
            && self.runtime_generation == member.runtime_generation
            && self.root == member.root
            && self.expected_project_root == member.expected_project_root
            && self.provider_profile_id == member.provider_profile_id
            && self.provider_fingerprint == member.provider_fingerprint
    }
}

fn identifier(value: &str, label: &str) -> Result<(), String> {
    if value.is_empty()
        || value.len() > 200
        || value.chars().any(|c| c.is_control() || c.is_whitespace())
    {
        return Err(format!("Invalid member {label}"));
    }
    Ok(())
}

fn public_text(value: Option<&str>, max: usize, label: &str) -> Result<(), String> {
    if value.is_some_and(|v| v.len() > max || v.contains('\0')) {
        return Err(format!(
            "Member {label} exceeds its {max}-byte public text bound"
        ));
    }
    Ok(())
}

fn validate_bind(input: &DshMemberBind) -> Result<(), String> {
    for (value, label) in [
        (&input.request_id, "control"),
        (&input.sdk_session_id, "root"),
        (&input.lease, "lease"),
        (&input.member_sdk_session_id, "actor"),
        (&input.parent_sdk_session_id, "parent"),
        (&input.run_id, "activation"),
        (&input.message_id, "accepted input"),
    ] {
        identifier(value, label)?;
    }
    if input.name.trim().is_empty()
        || input.name.len() > 200
        || input.name.chars().any(char::is_control)
        || input.member_sdk_session_id == input.sdk_session_id
        || input.parent_sdk_session_id == input.member_sdk_session_id
    {
        return Err("Invalid member name or self-referential lineage".into());
    }
    Ok(())
}

pub(super) fn member_thread_id(binding_id: &str) -> String {
    format!("harness-member-{binding_id}")
}

pub(super) fn init_schema(db: &Database) -> Result<(), String> {
    init(&db.conn)
}

fn init(conn: &Connection) -> Result<(), String> {
    conn.execute_batch("CREATE TABLE IF NOT EXISTS dsh_member_bindings (
        id TEXT PRIMARY KEY, session_id TEXT NOT NULL, sdk_session_id TEXT NOT NULL,
        member_sdk_session_id TEXT NOT NULL, run_id TEXT NOT NULL,
        runtime_id TEXT NOT NULL, runtime_generation TEXT NOT NULL,
        request_id TEXT NOT NULL UNIQUE, status TEXT NOT NULL CHECK(status IN ('running','stopping','completed','failed','cancelled','interrupted')),
        record TEXT NOT NULL CHECK(json_valid(record)), created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
        UNIQUE(runtime_id,run_id), UNIQUE(runtime_generation,member_sdk_session_id,run_id));
        CREATE INDEX IF NOT EXISTS dsh_member_bindings_owner ON dsh_member_bindings(session_id,created_at DESC,id DESC);
        CREATE INDEX IF NOT EXISTS dsh_member_bindings_actor ON dsh_member_bindings(runtime_generation,member_sdk_session_id,created_at DESC);
        CREATE UNIQUE INDEX IF NOT EXISTS dsh_member_bindings_live_actor ON dsh_member_bindings(runtime_generation,member_sdk_session_id) WHERE status='running';")
        .map_err(|e| e.to_string())?;
    interrupt_rows(conn, None, None, "FRIDAY restarted before this activation had a confirmed end; no input or tool is replayed.")?;
    Ok(())
}

fn load(conn: &Connection, id: &str) -> Result<Option<SavedMember>, String> {
    let row = conn.query_row("SELECT id,session_id,sdk_session_id,member_sdk_session_id,run_id,runtime_id,runtime_generation,request_id,status,created_at,updated_at,record FROM dsh_member_bindings WHERE id=?1", params![id], |r| Ok((
        r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?, r.get::<_, String>(4)?,
        r.get::<_, String>(5)?, r.get::<_, String>(6)?, r.get::<_, String>(7)?, r.get::<_, String>(8)?,
        r.get::<_, i64>(9)?, r.get::<_, i64>(10)?, r.get::<_, String>(11)?)))
        .optional().map_err(|e| e.to_string())?;
    let Some(row) = row else {
        return Ok(None);
    };
    let saved: SavedMember = serde_json::from_str(&row.11)
        .map_err(|_| "Saved member identity is unreadable; admission is blocked")?;
    let m = &saved.binding;
    if m.id != row.0
        || m.session_id != row.1
        || m.sdk_session_id != row.2
        || m.member_sdk_session_id != row.3
        || m.run_id != row.4
        || m.runtime_id != row.5
        || m.runtime_generation != row.6
        || m.request_id != row.7
        || m.status.as_str() != row.8
        || m.created_at != row.9
        || m.updated_at != row.10
        || m.thread_id != member_thread_id(&m.id)
        || (m.status != DshMemberStatus::Running && m.revoked_at.is_none())
        || (m.status == DshMemberStatus::Running
            && (m.revoked_at.is_some() || m.ended_at.is_some()))
        || (m.cleanup_confirmed && m.ended_at.is_none())
    {
        return Err("Saved member and its indexed authority disagree".into());
    }
    public_text(m.output.as_deref(), MAX_OUTPUT_BYTES, "output")?;
    public_text(m.error.as_deref(), MAX_ERROR_BYTES, "error")?;
    Ok(Some(saved))
}

fn ids(
    conn: &Connection,
    session: Option<&str>,
    runtime: Option<&str>,
    generation: Option<&str>,
    limit: Option<i64>,
) -> Result<Vec<String>, String> {
    let mut query = conn
        .prepare(
            "SELECT id FROM dsh_member_bindings WHERE (?1 IS NULL OR session_id=?1)
        AND (?2 IS NULL OR runtime_id=?2) AND (?3 IS NULL OR runtime_generation=?3)
        ORDER BY created_at DESC,id DESC LIMIT ?4",
        )
        .map_err(|e| e.to_string())?;
    let values = query
        .query_map(
            params![session, runtime, generation, limit.unwrap_or(-1)],
            |r| r.get::<_, String>(0),
        )
        .map_err(|e| e.to_string())?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| e.to_string())?;
    Ok(values)
}

fn exact_epoch(
    conn: &Connection,
    runtime: &str,
    root_sdk: &str,
    actor: &str,
    run: &str,
) -> Result<SavedMember, String> {
    let id: Option<String> = conn.query_row("SELECT id FROM dsh_member_bindings WHERE runtime_id=?1 AND sdk_session_id=?2 AND member_sdk_session_id=?3 AND run_id=?4",
        params![runtime, root_sdk, actor, run], |r| r.get(0)).optional().map_err(|e| e.to_string())?;
    let id = id.ok_or("No exact accepted member activation owns this operation")?;
    load(conn, &id)?.ok_or_else(|| "Saved member activation disappeared".into())
}

fn save(conn: &Connection, saved: &SavedMember) -> Result<(), String> {
    let m = &saved.binding;
    let raw = serde_json::to_string(saved).map_err(|e| e.to_string())?;
    let changed = conn.execute("UPDATE dsh_member_bindings SET status=?1,record=?2,updated_at=?3
        WHERE id=?4 AND session_id=?5 AND sdk_session_id=?6 AND member_sdk_session_id=?7 AND run_id=?8
        AND runtime_id=?9 AND runtime_generation=?10 AND request_id=?11",
        params![m.status.as_str(), raw, m.updated_at, m.id, m.session_id, m.sdk_session_id, m.member_sdk_session_id,
            m.run_id, m.runtime_id, m.runtime_generation, m.request_id]).map_err(|e| e.to_string())?;
    if changed != 1 {
        return Err("The exact saved member authority disappeared".into());
    }
    Ok(())
}

fn by_actor(conn: &Connection, generation: &str, actor: &str) -> Result<Vec<SavedMember>, String> {
    let mut query = conn.prepare("SELECT id FROM dsh_member_bindings WHERE runtime_generation=?1 AND member_sdk_session_id=?2 ORDER BY created_at DESC,id DESC").map_err(|e| e.to_string())?;
    let ids = query
        .query_map(params![generation, actor], |r| r.get::<_, String>(0))
        .map_err(|e| e.to_string())?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| e.to_string())?;
    ids.into_iter()
        .map(|id| load(conn, &id)?.ok_or_else(|| "Saved member disappeared".into()))
        .collect()
}

fn validate_parent(
    conn: &Connection,
    owner: &CapturedOwner,
    input: &DshMemberBind,
) -> Result<(), String> {
    let mut parent = input.parent_sdk_session_id.clone();
    let mut seen = HashSet::from([input.member_sdk_session_id.clone()]);
    while parent != owner.sdk_session_id {
        if seen.len() > 64 || !seen.insert(parent.clone()) {
            return Err("Member lineage is cyclic or too deep".into());
        }
        let ancestors = by_actor(conn, &owner.runtime_generation, &parent)?;
        let ancestor = ancestors
            .first()
            .ok_or("The parent has no captured membership in this root generation")?;
        if !owner.matches(&ancestor.binding) {
            return Err("The parent belongs to another workspace root".into());
        }
        parent = ancestor.binding.parent_sdk_session_id.clone();
    }
    Ok(())
}

fn bind_captured(
    conn: &Connection,
    owner: &CapturedOwner,
    input: &DshMemberBind,
) -> Result<DshMemberBinding, String> {
    validate_bind(input)?;
    if owner.sdk_session_id != input.sdk_session_id {
        return Err("Member admission belongs to another root".into());
    }
    let existing: Option<String> = conn
        .query_row(
            "SELECT id FROM dsh_member_bindings WHERE runtime_id=?1 AND run_id=?2",
            params![owner.runtime_id, input.run_id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    if let Some(id) = existing {
        let saved = load(conn, &id)?.ok_or("Saved member disappeared")?;
        let m = &saved.binding;
        if !owner.matches(m)
            || m.member_sdk_session_id != input.member_sdk_session_id
            || m.parent_sdk_session_id != input.parent_sdk_session_id
            || m.name != input.name
            || m.provider != input.provider
            || m.message_id != input.message_id
            || m.request_id != input.request_id
            || saved.lease != input.lease
        {
            return Err(
                "An activation identity cannot be rebound with changed lineage or accepted input"
                    .into(),
            );
        }
        // An exact retry observes the old record; it cannot revive it.
        return Ok(m.clone());
    }
    let prior = by_actor(
        conn,
        &owner.runtime_generation,
        &input.member_sdk_session_id,
    )?;
    for saved in &prior {
        let m = &saved.binding;
        if !owner.matches(m)
            || m.parent_sdk_session_id != input.parent_sdk_session_id
            || m.provider != input.provider
            || m.name != input.name
        {
            return Err("A durable child cannot change its root, parent or provider within a native generation".into());
        }
    }
    validate_parent(conn, owner, input)?;
    let now = now_ms();
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    for mut saved in prior {
        if saved.binding.ended_at.is_none()
            && matches!(
                saved.binding.status,
                DshMemberStatus::Running | DshMemberStatus::Stopping
            )
        {
            saved.binding.status = DshMemberStatus::Interrupted;
            saved.binding.revoked_at.get_or_insert(now);
            saved.binding.updated_at = now;
            saved.binding.error = Some("A new accepted activation superseded this actor epoch; pending work is not inherited.".into());
            save(&tx, &saved)?;
        }
    }
    let id = uuid::Uuid::now_v7().to_string();
    let m = DshMemberBinding {
        thread_id: member_thread_id(&id),
        id,
        session_id: owner.session_id.clone(),
        project_id: owner.project_id.clone(),
        sdk_session_id: owner.sdk_session_id.clone(),
        member_sdk_session_id: input.member_sdk_session_id.clone(),
        parent_sdk_session_id: input.parent_sdk_session_id.clone(),
        run_id: input.run_id.clone(),
        name: input.name.clone(),
        provider: input.provider,
        message_id: input.message_id.clone(),
        request_id: input.request_id.clone(),
        runtime_id: owner.runtime_id.clone(),
        runtime_generation: owner.runtime_generation.clone(),
        root: owner.root.clone(),
        expected_project_root: owner.expected_project_root.clone(),
        provider_profile_id: owner.provider_profile_id.clone(),
        provider_fingerprint: owner.provider_fingerprint.clone(),
        status: DshMemberStatus::Running,
        revoked_at: None,
        ended_at: None,
        cleanup_confirmed: false,
        output: None,
        output_truncated: false,
        error: None,
        created_at: now,
        updated_at: now,
    };
    let saved = SavedMember {
        binding: m.clone(),
        lease: input.lease.clone(),
    };
    let raw = serde_json::to_string(&saved).map_err(|e| e.to_string())?;
    tx.execute("INSERT INTO dsh_member_bindings(id,session_id,sdk_session_id,member_sdk_session_id,run_id,runtime_id,runtime_generation,request_id,status,record,created_at,updated_at)
        VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?11)", params![m.id,m.session_id,m.sdk_session_id,m.member_sdk_session_id,m.run_id,m.runtime_id,m.runtime_generation,m.request_id,m.status.as_str(),raw,now])
        .map_err(|e| e.to_string())?;
    super::control::record_goal_member_binding(&tx,input,&m)?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(m)
}

fn revoke_captured(
    conn: &Connection,
    owner: &CapturedOwner,
    input: &DshMemberRevoke,
) -> Result<DshMemberBinding, String> {
    let mut saved = exact_epoch(
        conn,
        &owner.runtime_id,
        &input.sdk_session_id,
        &input.member_sdk_session_id,
        &input.run_id,
    )?;
    if !owner.matches(&saved.binding) {
        return Err("This stop belongs to another member root or generation".into());
    }
    if saved.binding.status == DshMemberStatus::Running {
        let now = now_ms();
        saved.binding.status = DshMemberStatus::Stopping;
        saved.binding.revoked_at.get_or_insert(now);
        saved.binding.updated_at = now;
        save(conn, &saved)?;
    }
    Ok(saved.binding)
}

fn end_captured(
    conn: &Connection,
    runtime_id: &str,
    input: &DshMemberEnd,
) -> Result<DshMemberBinding, String> {
    for (value, label) in [
        (&input.sdk_session_id, "root"),
        (&input.member_sdk_session_id, "actor"),
        (&input.run_id, "activation"),
    ] {
        identifier(value, label)?;
    }
    public_text(input.output.as_deref(), MAX_OUTPUT_BYTES, "output")?;
    public_text(input.error.as_deref(), MAX_ERROR_BYTES, "error")?;
    if input.output_truncated && input.output.is_none() {
        return Err("Truncated member output requires its public text prefix".into());
    }
    let mut saved = exact_epoch(
        conn,
        runtime_id,
        &input.sdk_session_id,
        &input.member_sdk_session_id,
        &input.run_id,
    )?;
    let status = DshMemberStatus::from(input.status);
    if saved.binding.ended_at.is_some() {
        if saved.binding.status != status
            || saved.binding.output != input.output
            || saved.binding.output_truncated != input.output_truncated
            || saved.binding.error != input.error
        {
            return Err("An exact member end cannot be replaced with a different outcome".into());
        }
        if input.cleanup_confirmed && !saved.binding.cleanup_confirmed {
            saved.binding.cleanup_confirmed = true;
            saved.binding.updated_at = now_ms();
            save(conn, &saved)?;
        }
        return Ok(saved.binding);
    }
    let now = now_ms();
    saved.binding.status = status;
    saved.binding.revoked_at.get_or_insert(now);
    saved.binding.ended_at = Some(now);
    saved.binding.cleanup_confirmed = input.cleanup_confirmed;
    saved.binding.updated_at = now;
    saved.binding.output = input.output.clone();
    saved.binding.output_truncated = input.output_truncated;
    saved.binding.error = input.error.clone();
    save(conn, &saved)?;
    Ok(saved.binding)
}

fn interrupt_rows(
    conn: &Connection,
    runtime: Option<&str>,
    generation: Option<&str>,
    reason: &str,
) -> Result<(), String> {
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    for id in ids(&tx, None, runtime, generation, None)? {
        let mut saved = load(&tx, &id)?.ok_or("Saved member disappeared during revocation")?;
        if matches!(
            saved.binding.status,
            DshMemberStatus::Running | DshMemberStatus::Stopping
        ) {
            let now = now_ms();
            saved.binding.status = DshMemberStatus::Interrupted;
            saved.binding.revoked_at.get_or_insert(now);
            saved.binding.updated_at = now;
            saved.binding.error = Some(reason.into());
            save(&tx, &saved)?;
        }
    }
    tx.commit().map_err(|e| e.to_string())
}

fn verify_owner(
    member: &DshMemberBinding,
    session: &DshSessionRecord,
    project_id: Option<&str>,
) -> Result<(), String> {
    if member.session_id != session.id
        || member.project_id.as_deref() != project_id
        || session.project_id.as_deref() != project_id
        || member.sdk_session_id != session.sdk_session_id
        || session.profile != crate::dsh_provider::UPSTREAM_PROFILE
        || member.provider_profile_id != session.provider
        || session.provider_fingerprint.as_deref() != Some(member.provider_fingerprint.as_str())
    {
        return Err("This member epoch belongs to another native workspace session".into());
    }
    Ok(())
}

/// Select only the live epoch, retaining the native root separately from actor.
/// The caller must resolve binding.sdk_session_id through its root authority
/// resolver and call verify_live_binding before granting native capabilities.
pub(super) fn resolve_bound_root(
    db: &Database,
    runtime: &ActiveRuntime,
    actor_sdk_id: &str,
) -> Result<Option<DshMemberBinding>, String> {
    identifier(actor_sdk_id, "actor")?;
    let candidates = by_actor(&db.conn, &runtime.generation, actor_sdk_id)?;
    let mut live = candidates
        .into_iter()
        .filter(|m| m.binding.status == DshMemberStatus::Running && m.binding.revoked_at.is_none());
    let Some(saved) = live.next() else {
        return Ok(None);
    };
    if live.next().is_some() || saved.binding.runtime_id != runtime.id {
        return Err("Member runtime identity is ambiguous or stale".into());
    }
    let root = require_session(
        db,
        &saved.binding.session_id,
        saved.binding.project_id.as_deref(),
    )?;
    verify_owner(&saved.binding, &root, root.project_id.as_deref())?;
    if root.status == crate::memory::dsh_sessions::DshSessionStatus::Archived {
        return Err("Archived member roots cannot execute native work".into());
    }
    Ok(Some(saved.binding))
}

pub(super) fn verify_live_binding(
    member: &DshMemberBinding,
    authority: &Authority,
) -> Result<(), String> {
    if !CapturedOwner::capture(authority).matches(member)
        || member.status != DshMemberStatus::Running
        || member.revoked_at.is_some()
        || member.ended_at.is_some()
    {
        return Err("This member activation no longer owns live native authority".into());
    }
    Ok(())
}

/// Historical ownership only: no live provider, runtime, or member activation is
/// required. Existing receipt/run/argument and filesystem checks still apply.
pub(super) fn verify_stored_actor_receipt(
    db: &Database,
    binding_id: &str,
    stored: &StoredAction,
) -> Result<DshMemberBinding, String> {
    let saved = load(&db.conn, binding_id)?.ok_or("The action has no captured member binding")?;
    let m = &saved.binding;
    let a = &stored.action;
    if m.session_id != a.session_id
        || m.project_id != a.project_id
        || m.member_sdk_session_id != a.sdk_session_id
        || m.runtime_id != a.runtime_id
        || m.runtime_generation != stored.runtime_generation
        || m.root != a.root
        || m.expected_project_root != stored.expected_project_root
        || m.provider_profile_id != a.provider_profile_id
        || m.provider_fingerprint != a.provider_fingerprint
        || m.thread_id != a.thread_id
    {
        return Err("The saved action does not belong to this exact member epoch".into());
    }
    let root = require_session(db, &m.session_id, m.project_id.as_deref())?;
    verify_owner(m, &root, m.project_id.as_deref())?;
    Ok(m.clone())
}

/// Historical context provenance only. A stopped or interrupted activation is
/// still inspectable; this check never restores its execution authority.
pub(super) fn verify_stored_context_actor(
    db: &Database,
    receipt: &super::work_context::DshContextReceipt,
    session: &DshSessionRecord,
) -> Result<(), String> {
    let binding_id = receipt.member_binding_id.as_deref()
        .ok_or("The context receipt has no captured member binding")?;
    let saved = load(&db.conn, binding_id)?
        .ok_or("The context receipt's member binding is no longer retained")?;
    let member = &saved.binding;
    verify_owner(member, session, receipt.project_id.as_deref())?;
    if member.session_id != receipt.session_id
        || member.project_id != receipt.project_id
        || Some(member.sdk_session_id.as_str()) != receipt.root_sdk_session_id.as_deref()
        || member.member_sdk_session_id != receipt.sdk_session_id
        || member.runtime_id != receipt.runtime_id
        || member.runtime_generation != receipt.runtime_generation
        || member.expected_project_root != receipt.expected_project_root
        || !crate::work_context::same_folder(
            member.expected_project_root.as_deref(), session.root.as_deref(),
        )
        || member.provider_fingerprint != receipt.provider_fingerprint
        || member.thread_id != receipt.thread_id
        || session.root.as_deref().is_some_and(|root| {
            !crate::work_context::same_folder(Some(&member.root), Some(root))
        })
    {
        return Err("The saved context receipt does not belong to this exact member epoch".into());
    }
    Ok(())
}

/// Includes stopping epochs, so callers never confuse revocation with join.
pub(super) fn unsettled_for_root(
    db: &Database,
    runtime_id: &str,
    generation: &str,
    root_sdk: &str,
) -> Result<Vec<DshMemberBinding>, String> {
    unsettled(&db.conn, runtime_id, generation, root_sdk)
}

fn unsettled(
    conn: &Connection,
    runtime_id: &str,
    generation: &str,
    root_sdk: &str,
) -> Result<Vec<DshMemberBinding>, String> {
    let mut found = Vec::new();
    for id in ids(conn, None, Some(runtime_id), Some(generation), None)? {
        let saved = load(conn, &id)?.ok_or("Saved member disappeared")?;
        if saved.binding.sdk_session_id == root_sdk && !saved.binding.cleanup_confirmed {
            found.push(saved.binding);
        }
    }
    Ok(found)
}

/// Resolve the exact latest residency for a message, or an exact historical
/// activation for Stop. A historical goal association cannot authorize input
/// into a newer unrelated residency of the same upstream actor.
pub(super) fn goal_control_target(conn:&Connection,authority:&Authority,actor:&str,run:Option<&str>)->Result<DshMemberBinding,String>{
    let owner=CapturedOwner::capture(authority);
    let saved=if let Some(run)=run {
        exact_epoch(conn,&owner.runtime_id,&owner.sdk_session_id,actor,run)?
    } else {
        by_actor(conn,&authority.runtime.generation,actor)?.into_iter().next().ok_or("No current native member residency owns this actor")?
    };
    if !owner.matches(&saved.binding){return Err("The member target belongs to a different captured native authority".into());}
    Ok(saved.binding)
}

fn control_member(
    conn: &Connection,
    owner: &CapturedOwner,
    actor: &str,
    run: &str,
) -> Result<DshMemberBinding, String> {
    identifier(actor, "control actor")?;
    identifier(run, "control activation")?;
    let saved = exact_epoch(conn, &owner.runtime_id, &owner.sdk_session_id, actor, run)?;
    if !owner.matches(&saved.binding) {
        return Err("Member control result belongs to another captured native authority".into());
    }
    Ok(saved.binding)
}

/// Called under the control completion's existing state->DB guards and only
/// after its exact root lease is authoritative. This validates evidence, never
/// replays upstream input or manufactures a member from an inspect snapshot.
pub(super) fn verify_control_result(
    db: &Database,
    authority: &Authority,
    request_id: &str,
    operation: &DshControlOperation,
    result: &serde_json::Value,
) -> Result<(), String> {
    verify_member_control_result(
        &db.conn,
        &CapturedOwner::capture(authority),
        request_id,
        operation,
        result,
    )
}

fn verify_member_control_result(
    conn: &Connection,
    owner: &CapturedOwner,
    request_id: &str,
    operation: &DshControlOperation,
    result: &serde_json::Value,
) -> Result<(), String> {
    identifier(request_id, "control result request")?;
    if result.to_string().len() > 48 * 1024 {
        return Err("Member control result exceeds its bounded public display size".into());
    }
    match operation {
        DshControlOperation::MemberStart { mode, name, .. } => {
            let result: AcceptedMemberResult = serde_json::from_value(result.clone())
                .map_err(|_| "Invalid accepted member start result")?;
            let member = control_member(conn, owner, &result.member_id, &result.run_id)?;
            identifier(&result.message_id, "accepted input")?;
            let provider = match mode {
                DshMemberMode::Spawn => DshMemberProvider::Spawn,
                DshMemberMode::Fork => DshMemberProvider::Fork,
            };
            if member.request_id != request_id
                || member.member_sdk_session_id != request_id
                || member.parent_sdk_session_id != owner.sdk_session_id
                || member.message_id != result.message_id
                || member.name != result.name
                || &result.name != name
                || member.provider != provider
                || member.status != result.status
            {
                return Err("Member start completion needs its exact accepted child, activation and input receipt".into());
            }
        }
        DshControlOperation::MemberMessage { member_id, .. } => {
            let result: AcceptedMemberResult = serde_json::from_value(result.clone())
                .map_err(|_| "Invalid accepted member message result")?;
            let member = control_member(conn, owner, &result.member_id, &result.run_id)?;
            identifier(&result.message_id, "accepted input")?;
            if &result.member_id != member_id
                || member.name != result.name
                || member.status != result.status
                || (member.request_id == request_id && member.message_id != result.message_id)
                || (member.request_id != request_id && member.message_id == result.message_id)
            {
                return Err("Member message completion needs its exact target epoch and fresh accepted-input marker".into());
            }
            // A warm message's new accepted receipt is retained by the control
            // journal. It cannot replace this epoch's immutable origin receipt.
        }
        DshControlOperation::MemberStop { member_id, run_id } => {
            let result: StoppedMemberResult =
                serde_json::from_value(result.clone()).map_err(|_| "Invalid member stop result")?;
            let member = control_member(conn, owner, &result.member_id, &result.run_id)?;
            if &result.member_id != member_id
                || &result.run_id != run_id
                || result.status != member.status
                || !result.cleanup_confirmed
                || !member.cleanup_confirmed
                || member.ended_at.is_none()
                || matches!(
                    member.status,
                    DshMemberStatus::Running | DshMemberStatus::Stopping
                )
            {
                return Err(
                    "Member stop remains unconfirmed until exact end and successful cleanup agree"
                        .into(),
                );
            }
        }
        DshControlOperation::MembersStopAll => {
            let result: StoppedAllResult = serde_json::from_value(result.clone())
                .map_err(|_| "Invalid member tree stop result")?;
            if result.epochs.len() > 128
                || result.member_count != result.epochs.len()
                || !result.admission_closed
                || !result.cleanup_confirmed
            {
                return Err(
                    "Member tree stop needs bounded exact epochs and confirmed closed admission"
                        .into(),
                );
            }
            let mut seen = HashSet::new();
            for epoch in result.epochs {
                if !seen.insert((epoch.member_id.clone(), epoch.run_id.clone())) {
                    return Err("Duplicate stopped member epoch".into());
                }
                let member = control_member(conn, owner, &epoch.member_id, &epoch.run_id)?;
                if !member.cleanup_confirmed || member.ended_at.is_none() {
                    return Err("A stopped member epoch still has unconfirmed cleanup".into());
                }
            }
            if !unsettled(
                conn,
                &owner.runtime_id,
                &owner.runtime_generation,
                &owner.sdk_session_id,
            )?
            .is_empty()
            {
                return Err(
                    "The native root still owns an activation without confirmed cleanup".into(),
                );
            }
        }
        DshControlOperation::MembersInspect => {
            let result: InspectedMembers = serde_json::from_value(result.clone())
                .map_err(|_| "Invalid member observation result")?;
            if result.members.len() > 128
                || result.total > 100_000
                || result.total < result.members.len()
                || result.truncated != (result.total > result.members.len())
            {
                return Err("Member observation result is inconsistent or oversized".into());
            }
            let mut seen = HashSet::new();
            for row in result.members {
                identifier(&row.id, "observed actor")?;
                identifier(&row.parent_id, "observed parent")?;
                if !seen.insert(row.id)
                    || row.depth == 0
                    || row.depth > 64
                    || !matches!(row.kind.as_str(), "child" | "diagnostic")
                {
                    return Err(
                        "Member observation has duplicate actors or invalid hierarchy".into(),
                    );
                }
                for value in [
                    row.path,
                    row.activity,
                    row.mode,
                    row.label,
                    row.name,
                    row.reason,
                ] {
                    public_text(value.as_deref(), 4096, "observation")?;
                }
                let _ = row.has_children;
            }
            // Catalog rows lack activation runId/accepted input. In particular,
            // this observation cannot clear an uncertain launch/stop outcome.
        }
        _ => return Err("A Team operation cannot be validated as a member control".into()),
    }
    Ok(())
}

impl DshHostActions {
    pub fn member_bind(
        &self,
        runtime_id: &str,
        input: DshMemberBind,
    ) -> Result<DshMemberBinding, String> {
        validate_bind(&input)?;
        let admitted = self.member_control_admission(
            runtime_id,
            &input.request_id,
            &input.sdk_session_id,
            &input.lease,
            &input.member_sdk_session_id,
            MemberAdmission::Bind,
        )?;
        let captured = CapturedOwner::capture(&admitted);
        let state = self.state.lock().map_err(|e| e.to_string())?;
        let active = state
            .active
            .as_ref()
            .filter(|a| a.id == runtime_id)
            .ok_or("The member runtime stopped before binding")?;
        let db = self.agent.db.lock().map_err(|e| e.to_string())?;
        let current = resolve_authority(&db, active, &input.sdk_session_id)?;
        if captured != CapturedOwner::capture(&current) {
            return Err("Member authority changed during admission".into());
        }
        super::control::member_admission_locked(
            &db,
            &current,
            &input.request_id,
            &input.lease,
            &input.member_sdk_session_id,
            MemberAdmission::Bind,
        )?;
        if db
            .get_dsh_session_by_sdk_id(&input.member_sdk_session_id)
            .map_err(|e| e.to_string())?
            .is_some()
        {
            return Err(
                "A native workspace root cannot also become a delegated member actor".into(),
            );
        }
        let previous=by_actor(&db.conn,&active.generation,&input.member_sdk_session_id)?;
        let bound = bind_captured(&db.conn, &captured, &input)?;
        self.fence_member_actions(&db,&previous.iter().filter(|prior|prior.binding.id!=bound.id).map(|prior|prior.binding.id.as_str()).collect::<Vec<_>>())?;
        drop(db);
        drop(state);
        for prior in previous {
            if prior.binding.id!=bound.id {self.cancel_member_actions(&prior.binding.id)?;}
        }
        self.changed.notify_waiters();
        Ok(bound)
    }

    /// Persist first; the caller may then cancel pending native claims and
    /// dispose upstream. Only the exact upstream end records confirmed cleanup.
    pub fn member_revoke(
        &self,
        runtime_id: &str,
        input: DshMemberRevoke,
    ) -> Result<DshMemberBinding, String> {
        for (value, label) in [
            (&input.request_id, "control"),
            (&input.sdk_session_id, "root"),
            (&input.lease, "lease"),
            (&input.member_sdk_session_id, "actor"),
            (&input.run_id, "activation"),
        ] {
            identifier(value, label)?;
        }
        let admitted = self.member_control_admission(
            runtime_id,
            &input.request_id,
            &input.sdk_session_id,
            &input.lease,
            &input.member_sdk_session_id,
            MemberAdmission::Revoke {
                run_id: &input.run_id,
            },
        )?;
        let captured = CapturedOwner::capture(&admitted);
        let state = self.state.lock().map_err(|e| e.to_string())?;
        let active = state
            .active
            .as_ref()
            .filter(|a| a.id == runtime_id)
            .ok_or("The member runtime stopped before revocation")?;
        let db = self.agent.db.lock().map_err(|e| e.to_string())?;
        let current = resolve_authority(&db, active, &input.sdk_session_id)?;
        if captured != CapturedOwner::capture(&current) {
            return Err("Member authority changed during revocation".into());
        }
        super::control::member_admission_locked(
            &db,
            &current,
            &input.request_id,
            &input.lease,
            &input.member_sdk_session_id,
            MemberAdmission::Revoke {
                run_id: &input.run_id,
            },
        )?;
        let member = revoke_captured(&db.conn, &captured, &input)?;
        self.fence_member_actions(&db,&[member.id.as_str()])?;
        drop(db);
        drop(state);
        self.cancel_member_actions(&member.id)?;
        self.changed.notify_waiters();
        Ok(member)
    }

    /// Cleanup-only callback: a stale runtime can settle its own exact epoch,
    /// but cannot bind, discover tools, execute, approve, or revive anything.
    pub fn member_end(
        &self,
        runtime_id: &str,
        input: DshMemberEnd,
    ) -> Result<DshMemberBinding, String> {
        let db = self.agent.db.lock().map_err(|e| e.to_string())?;
        let member = end_captured(&db.conn, runtime_id, &input)?;
        self.fence_member_actions(&db,&[member.id.as_str()])?;
        drop(db);
        self.cancel_member_actions(&member.id)?;
        self.changed.notify_waiters();
        Ok(member)
    }

    /// Read-only reconciliation after a lost bind/revoke/end reply. Captured
    /// root and epoch ownership survive revocation; this grants no execution.
    pub fn member_get(
        &self,
        runtime_id: &str,
        root_sdk_id: &str,
        member_sdk_id: &str,
        run_id: &str,
    ) -> Result<DshMemberBinding, String> {
        for (value, label) in [
            (runtime_id, "runtime"),
            (root_sdk_id, "root"),
            (member_sdk_id, "actor"),
            (run_id, "activation"),
        ] {
            identifier(value, label)?;
        }
        let db = self.agent.db.lock().map_err(|e| e.to_string())?;
        let saved = exact_epoch(&db.conn, runtime_id, root_sdk_id, member_sdk_id, run_id)?;
        let root = require_session(
            &db,
            &saved.binding.session_id,
            saved.binding.project_id.as_deref(),
        )?;
        verify_owner(&saved.binding, &root, saved.binding.project_id.as_deref())?;
        Ok(saved.binding)
    }

    pub fn member_list(
        &self,
        session_id: &str,
        project_id: Option<&str>,
    ) -> Result<Vec<DshMemberView>, String> {
        let state = self.state.lock().map_err(|e| e.to_string())?;
        let db = self.agent.db.lock().map_err(|e| e.to_string())?;
        let session = require_session(&db, session_id, project_id)?;
        let live = state
            .active
            .as_ref()
            .and_then(|runtime| resolve_authority(&db, runtime, &session.sdk_session_id).ok());
        let mut result = Vec::new();
        for id in ids(&db.conn, Some(session_id), None, None, Some(HISTORY_LIMIT))? {
            let saved = load(&db.conn, &id)?.ok_or("Saved member disappeared")?;
            verify_owner(&saved.binding, &session, project_id)?;
            let stale = live
                .as_ref()
                .is_none_or(|authority| verify_live_binding(&saved.binding, authority).is_err());
            result.push(DshMemberView {
                goal_scope: super::goals::member_controls::view_scope(&db.conn,&saved.binding)?,
                binding: saved.binding,
                stale,
            });
        }
        Ok(result)
    }

    pub(super) fn member_deactivate(
        &self,
        runtime_id: &str,
        generation: Option<&str>,
    ) -> Result<(), String> {
        let db = self.agent.db.lock().map_err(|e| e.to_string())?;
        interrupt_rows(
            &db.conn,
            Some(runtime_id),
            generation,
            "The owning runtime stopped; cleanup may still report the exact activation end.",
        )?;
        self.changed.notify_waiters();
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> (Connection, CapturedOwner, DshMemberBind) {
        let conn = Connection::open_in_memory().unwrap();
        init(&conn).unwrap();
        let owner = CapturedOwner {
            session_id: "native-root".into(),
            project_id: Some("project".into()),
            sdk_session_id: "sdk-root".into(),
            runtime_id: "runtime".into(),
            runtime_generation: "generation".into(),
            root: "captured-root".into(),
            expected_project_root: Some("saved-root".into()),
            provider_profile_id: "profile".into(),
            provider_fingerprint: "fingerprint".into(),
        };
        let input = DshMemberBind {
            request_id: "control".into(),
            sdk_session_id: "sdk-root".into(),
            lease: "lease".into(),
            member_sdk_session_id: "child".into(),
            parent_sdk_session_id: "sdk-root".into(),
            run_id: "upstream-run".into(),
            name: "research".into(),
            provider: DshMemberProvider::Spawn,
            message_id: "accepted-message".into(),
        };
        (conn, owner, input)
    }

    fn finish(input: &DshMemberBind) -> DshMemberEnd {
        DshMemberEnd {
            sdk_session_id: input.sdk_session_id.clone(),
            member_sdk_session_id: input.member_sdk_session_id.clone(),
            run_id: input.run_id.clone(),
            status: DshMemberEndStatus::Completed,
            output: Some("A real public result".into()),
            output_truncated: false,
            cleanup_confirmed: true,
            error: None,
        }
    }

    fn database_fixture() -> (Database, CapturedOwner, DshMemberBind, ActiveRuntime) {
        let (_, mut owner, input) = fixture();
        owner.project_id = None;
        owner.expected_project_root = None;
        owner.provider_fingerprint = "a".repeat(64);
        let db = Database::open_in_memory().unwrap();
        init_schema(&db).unwrap();
        db.create_dsh_session(DshSessionRecord {
            runtime_config: None,
            id: owner.session_id.clone(),
            sdk_session_id: owner.sdk_session_id.clone(),
            project_id: None,
            root: None,
            profile: crate::dsh_provider::UPSTREAM_PROFILE.into(),
            provider: owner.provider_profile_id.clone(),
            model: "test-model".into(),
            provider_fingerprint: Some(owner.provider_fingerprint.clone()),
            name: "Owned root".into(),
            status: crate::memory::dsh_sessions::DshSessionStatus::Idle,
            created_at: 0,
            updated_at: 0,
            revision: 0,
        })
        .unwrap();
        let runtime = ActiveRuntime {
            id: owner.runtime_id.clone(),
            generation: owner.runtime_generation.clone(),
            fingerprint: owner.provider_fingerprint.clone(),
            personal_cwd: std::path::PathBuf::from(&owner.root),
            identity: crate::dsh_provider::DshProviderIdentity {
                runtime_config: None,
                request_header_names: Vec::new(),
                composition_version: crate::dsh_provider::COMPOSITION_VERSION,
                profile_id: owner.provider_profile_id.clone(),
                provider: "openai-compatible".into(),
                model: "test-model".into(),
                api_mode: "chat-completions".into(),
                endpoint: "http://127.0.0.1:1/v1/chat/completions".into(),
            },
        };
        (db, owner, input, runtime)
    }

    fn stored_action(member: &DshMemberBinding) -> StoredAction {
        serde_json::from_value(serde_json::json!({
            "memberBindingId": member.id,
            "runtimeGeneration": member.runtime_generation,
            "requestedArgs": {"path":"notes.txt"}, "expectedProjectRoot": member.expected_project_root,
            "action": {"id":"native-action","runtimeId":member.runtime_id,"sessionId":member.session_id,
                "sdkSessionId":member.member_sdk_session_id,"memberBindingId":member.id,"callId":"call","requestId":"native-request",
                "threadId":member.thread_id,"projectId":member.project_id,"root":member.root,"providerProfileId":member.provider_profile_id,
                "providerFingerprint":member.provider_fingerprint,"tool":"fs.read","args":{"path":"notes.txt"},"status":"completed",
                "runId":"native-tool-run","plan":null,"result":null,"error":null,"createdAt":1,"updatedAt":1}
        })).unwrap()
    }

    fn accepted_result(member: &DshMemberBinding, message_id: &str) -> serde_json::Value {
        serde_json::json!({"memberId":member.member_sdk_session_id,"runId":member.run_id,"name":member.name,"messageId":message_id,"status":member.status})
    }

    #[test]
    fn successful_start_control_requires_its_exact_reserved_child_and_accepted_receipt() {
        let (conn, owner, mut input) = fixture();
        input.member_sdk_session_id = input.request_id.clone();
        let member = bind_captured(&conn, &owner, &input).unwrap();
        let operation = DshControlOperation::MemberStart {
            mode: DshMemberMode::Spawn,
            name: input.name.clone(),
            label: "Research".into(),
            prompt: "Read the source".into(),
        };
        let result = accepted_result(&member, &member.message_id);
        assert!(verify_member_control_result(
            &conn,
            &owner,
            &input.request_id,
            &operation,
            &result
        )
        .is_ok());
        for (key, value) in [
            ("memberId", "foreign"),
            ("runId", "foreign"),
            ("name", "foreign"),
            ("messageId", "foreign"),
            ("status", "completed"),
        ] {
            let mut changed = result.clone();
            changed[key] = serde_json::json!(value);
            assert!(
                verify_member_control_result(
                    &conn,
                    &owner,
                    &input.request_id,
                    &operation,
                    &changed
                )
                .is_err(),
                "{key}"
            );
        }
        assert!(verify_member_control_result(
            &conn,
            &owner,
            "another-control",
            &operation,
            &result
        )
        .is_err());
        let fork = DshControlOperation::MemberStart {
            mode: DshMemberMode::Fork,
            name: input.name,
            label: "Research".into(),
            prompt: "Read".into(),
        };
        assert!(
            verify_member_control_result(&conn, &owner, &input.request_id, &fork, &result).is_err()
        );
    }

    #[test]
    fn warm_message_control_retains_a_new_receipt_without_replacing_epoch_origin() {
        let (conn, owner, input) = fixture();
        let member = bind_captured(&conn, &owner, &input).unwrap();
        let operation = DshControlOperation::MemberMessage {
            member_id: member.member_sdk_session_id.clone(),
            prompt: "Continue".into(),
        };
        let result = accepted_result(&member, "new-accepted-message");
        assert!(verify_member_control_result(
            &conn,
            &owner,
            "message-control",
            &operation,
            &result
        )
        .is_ok());
        assert!(verify_member_control_result(
            &conn,
            &owner,
            "message-control",
            &operation,
            &accepted_result(&member, &member.message_id)
        )
        .is_err());
        assert_eq!(
            load(&conn, &member.id).unwrap().unwrap().binding.message_id,
            input.message_id
        );
        let mut missing = result;
        missing.as_object_mut().unwrap().remove("messageId");
        assert!(verify_member_control_result(
            &conn,
            &owner,
            "message-control",
            &operation,
            &missing
        )
        .is_err());
    }

    #[test]
    fn cold_message_control_must_match_the_new_epochs_exact_origin_message() {
        let (conn, owner, input) = fixture();
        bind_captured(&conn, &owner, &input).unwrap();
        let mut cold = input.clone();
        cold.run_id = "cold-run".into();
        cold.request_id = "message-control".into();
        cold.message_id = "cold-message".into();
        let member = bind_captured(&conn, &owner, &cold).unwrap();
        let operation = DshControlOperation::MemberMessage {
            member_id: member.member_sdk_session_id.clone(),
            prompt: "Continue".into(),
        };
        assert!(verify_member_control_result(
            &conn,
            &owner,
            &cold.request_id,
            &operation,
            &accepted_result(&member, &cold.message_id)
        )
        .is_ok());
        assert!(verify_member_control_result(
            &conn,
            &owner,
            &cold.request_id,
            &operation,
            &accepted_result(&member, "different")
        )
        .is_err());
    }

    #[test]
    fn stop_control_needs_both_exact_end_and_successful_native_cleanup() {
        let (conn, owner, input) = fixture();
        let member = bind_captured(&conn, &owner, &input).unwrap();
        let operation = DshControlOperation::MemberStop {
            member_id: member.member_sdk_session_id.clone(),
            run_id: member.run_id.clone(),
        };
        let result = serde_json::json!({"memberId":member.member_sdk_session_id,"runId":member.run_id,"status":"completed","cleanupConfirmed":true});
        assert!(
            verify_member_control_result(&conn, &owner, "stop-control", &operation, &result)
                .is_err()
        );
        let mut end = finish(&input);
        end.cleanup_confirmed = false;
        end_captured(&conn, &owner.runtime_id, &end).unwrap();
        assert!(
            verify_member_control_result(&conn, &owner, "stop-control", &operation, &result)
                .is_err()
        );
        end.cleanup_confirmed = true;
        end_captured(&conn, &owner.runtime_id, &end).unwrap();
        assert!(
            verify_member_control_result(&conn, &owner, "stop-control", &operation, &result)
                .is_ok()
        );
    }

    #[test]
    fn stop_all_control_cannot_hide_an_unsettled_native_epoch() {
        let (conn, owner, input) = fixture();
        let first = bind_captured(&conn, &owner, &input).unwrap();
        let mut sibling = input.clone();
        sibling.request_id = "sibling-control".into();
        sibling.member_sdk_session_id = "sibling".into();
        sibling.run_id = "sibling-run".into();
        sibling.name = "implementation".into();
        let second = bind_captured(&conn, &owner, &sibling).unwrap();
        end_captured(&conn, &owner.runtime_id, &finish(&input)).unwrap();
        let result = serde_json::json!({"memberCount":2,"admissionClosed":true,"cleanupConfirmed":true,
            "epochs":[{"memberId":first.member_sdk_session_id,"runId":first.run_id},{"memberId":second.member_sdk_session_id,"runId":second.run_id}]});
        assert!(verify_member_control_result(
            &conn,
            &owner,
            "stop-all",
            &DshControlOperation::MembersStopAll,
            &result
        )
        .is_err());
        end_captured(&conn, &owner.runtime_id, &finish(&sibling)).unwrap();
        assert!(verify_member_control_result(
            &conn,
            &owner,
            "stop-all",
            &DshControlOperation::MembersStopAll,
            &result
        )
        .is_ok());
        let mut wrong = result;
        wrong["admissionClosed"] = serde_json::json!(false);
        assert!(verify_member_control_result(
            &conn,
            &owner,
            "stop-all",
            &DshControlOperation::MembersStopAll,
            &wrong
        )
        .is_err());
    }

    #[test]
    fn inspect_accepts_catalog_diagnostics_without_creating_or_reconciling_authority() {
        let (conn, owner, _) = fixture();
        let result = serde_json::json!({"members":[{"id":"unknown-child","kind":"diagnostic","parentId":owner.sdk_session_id,"depth":1,"reason":"unavailable"}],"total":1,"truncated":false});
        assert!(verify_member_control_result(
            &conn,
            &owner,
            "inspect",
            &DshControlOperation::MembersInspect,
            &result
        )
        .is_ok());
        assert!(ids(&conn, None, None, None, None).unwrap().is_empty());
        let mut invented = result.clone();
        invented["members"][0]["bindingId"] = serde_json::json!("invented");
        assert!(verify_member_control_result(
            &conn,
            &owner,
            "inspect",
            &DshControlOperation::MembersInspect,
            &invented
        )
        .is_err());
        let mut wrong = result;
        wrong["truncated"] = serde_json::json!(true);
        assert!(verify_member_control_result(
            &conn,
            &owner,
            "inspect",
            &DshControlOperation::MembersInspect,
            &wrong
        )
        .is_err());
    }

    #[test]
    fn actor_resolution_requires_current_generation_active_epoch_and_unarchived_root() {
        let (db, owner, input, mut runtime) = database_fixture();
        let member = bind_captured(&db.conn, &owner, &input).unwrap();
        assert_eq!(
            resolve_bound_root(&db, &runtime, &input.member_sdk_session_id)
                .unwrap()
                .unwrap()
                .id,
            member.id
        );
        assert!(resolve_bound_root(&db, &runtime, "unbound")
            .unwrap()
            .is_none());
        runtime.generation.push('x');
        assert!(
            resolve_bound_root(&db, &runtime, &input.member_sdk_session_id)
                .unwrap()
                .is_none()
        );
        runtime.generation = owner.runtime_generation.clone();
        let mut root = db.get_dsh_session(&owner.session_id).unwrap().unwrap();
        root.status = crate::memory::dsh_sessions::DshSessionStatus::Archived;
        db.update_dsh_session(&root, root.revision).unwrap();
        assert!(resolve_bound_root(&db, &runtime, &input.member_sdk_session_id).is_err());
    }

    #[test]
    fn historical_receipt_binding_survives_reactivation_and_runtime_shutdown() {
        let (db, owner, input, runtime) = database_fixture();
        let old = bind_captured(&db.conn, &owner, &input).unwrap();
        let action = stored_action(&old);
        let mut next = input.clone();
        next.run_id = "next-run".into();
        next.request_id = "next-control".into();
        next.message_id = "next-message".into();
        let current = bind_captured(&db.conn, &owner, &next).unwrap();
        interrupt_rows(
            &db.conn,
            Some(&runtime.id),
            Some(&runtime.generation),
            "shutdown",
        )
        .unwrap();
        assert_eq!(
            verify_stored_actor_receipt(&db, &old.id, &action)
                .unwrap()
                .id,
            old.id
        );
        assert!(verify_stored_actor_receipt(&db, &current.id, &action).is_err());
        assert!(
            resolve_bound_root(&db, &runtime, &input.member_sdk_session_id)
                .unwrap()
                .is_none()
        );
    }

    #[test]
    fn historical_receipt_rejects_every_changed_native_owner_dimension() {
        let (db, owner, input, _) = database_fixture();
        let member = bind_captured(&db.conn, &owner, &input).unwrap();
        let original = stored_action(&member);
        for change in 0..10 {
            let mut action = original.clone();
            match change {
                0 => action.action.session_id.push('x'),
                1 => action.action.project_id = Some("other".into()),
                2 => action.action.sdk_session_id.push('x'),
                3 => action.action.runtime_id.push('x'),
                4 => action.runtime_generation.push('x'),
                5 => action.action.root.push('x'),
                6 => action.expected_project_root = Some("other".into()),
                7 => action.action.provider_profile_id.push('x'),
                8 => action.action.provider_fingerprint.push('x'),
                _ => action.action.thread_id.push('x'),
            }
            assert!(
                verify_stored_actor_receipt(&db, &member.id, &action).is_err(),
                "mutation {change}"
            );
        }
    }

    #[test]
    fn end_without_successful_cleanup_remains_unsettled_for_its_exact_root() {
        let (db, owner, input, runtime) = database_fixture();
        bind_captured(&db.conn, &owner, &input).unwrap();
        let mut end = finish(&input);
        end.cleanup_confirmed = false;
        end_captured(&db.conn, &runtime.id, &end).unwrap();
        assert_eq!(
            unsettled_for_root(&db, &runtime.id, &runtime.generation, &owner.sdk_session_id)
                .unwrap()
                .len(),
            1
        );
        assert!(
            unsettled_for_root(&db, &runtime.id, &runtime.generation, "different-root")
                .unwrap()
                .is_empty()
        );
        end.cleanup_confirmed = true;
        end_captured(&db.conn, &runtime.id, &end).unwrap();
        assert!(
            unsettled_for_root(&db, &runtime.id, &runtime.generation, &owner.sdk_session_id)
                .unwrap()
                .is_empty()
        );
    }

    #[test]
    fn accepted_epoch_is_durable_and_exact_retry_does_not_mint_another_identity() {
        let (conn, owner, input) = fixture();
        let first = bind_captured(&conn, &owner, &input).unwrap();
        assert_eq!(bind_captured(&conn, &owner, &input).unwrap(), first);
        assert_eq!(load(&conn, &first.id).unwrap().unwrap().binding, first);
        assert_eq!(first.thread_id, member_thread_id(&first.id));
        assert_ne!(first.thread_id, "harness-native-root");
        assert_eq!(ids(&conn, None, None, None, None).unwrap().len(), 1);
    }

    #[test]
    fn changed_accepted_identity_or_lineage_cannot_rebind_an_epoch() {
        let (conn, owner, input) = fixture();
        bind_captured(&conn, &owner, &input).unwrap();
        for change in 0..9 {
            let mut other = input.clone();
            match change {
                0 => other.request_id.push('x'),
                1 => other.lease.push('x'),
                2 => other.sdk_session_id.push('x'),
                3 => other.member_sdk_session_id.push('x'),
                4 => other.parent_sdk_session_id.push('x'),
                5 => other.message_id.push('x'),
                6 => other.name.push('x'),
                7 => other.provider = DshMemberProvider::Fork,
                _ => other.parent_sdk_session_id = other.member_sdk_session_id.clone(),
            }
            assert!(
                bind_captured(&conn, &owner, &other).is_err(),
                "mutation {change}"
            );
        }
    }

    #[test]
    fn actor_root_generation_folder_and_provider_cannot_be_substituted() {
        let (conn, owner, input) = fixture();
        bind_captured(&conn, &owner, &input).unwrap();
        for change in 0..9 {
            let mut other = owner.clone();
            match change {
                0 => other.session_id.push('x'),
                1 => other.sdk_session_id.push('x'),
                2 => other.project_id = None,
                3 => other.runtime_id.push('x'),
                4 => other.runtime_generation.push('x'),
                5 => other.root.push('x'),
                6 => other.expected_project_root = None,
                7 => other.provider_profile_id.push('x'),
                _ => other.provider_fingerprint.push('x'),
            }
            assert!(
                bind_captured(&conn, &other, &input).is_err(),
                "mutation {change}"
            );
        }
    }

    #[test]
    fn cold_resume_has_a_new_epoch_and_revokes_old_admission_without_join() {
        let (conn, owner, input) = fixture();
        let first = bind_captured(&conn, &owner, &input).unwrap();
        let mut resume = input.clone();
        resume.run_id = "new-run".into();
        resume.request_id = "message-control".into();
        resume.message_id = "new-message".into();
        let second = bind_captured(&conn, &owner, &resume).unwrap();
        assert_ne!(first.id, second.id);
        assert_ne!(first.thread_id, second.thread_id);
        let old = load(&conn, &first.id).unwrap().unwrap().binding;
        assert_eq!(old.status, DshMemberStatus::Interrupted);
        assert!(old.revoked_at.is_some());
        assert!(old.ended_at.is_none());
        assert_eq!(second.status, DshMemberStatus::Running);
        assert_eq!(
            bind_captured(&conn, &owner, &input).unwrap().status,
            DshMemberStatus::Interrupted
        );
    }

    #[test]
    fn old_end_after_resume_never_ends_or_revives_the_new_activation() {
        let (conn, owner, input) = fixture();
        let old = bind_captured(&conn, &owner, &input).unwrap();
        let mut next = input.clone();
        next.run_id = "next-run".into();
        next.request_id = "next-control".into();
        next.message_id = "next-message".into();
        let current = bind_captured(&conn, &owner, &next).unwrap();
        let ended = end_captured(&conn, &owner.runtime_id, &finish(&input)).unwrap();
        assert_eq!(ended.id, old.id);
        assert!(ended.revoked_at.is_some());
        assert!(ended.ended_at.is_some());
        let still_live = load(&conn, &current.id).unwrap().unwrap().binding;
        assert_eq!(still_live.status, DshMemberStatus::Running);
        assert!(still_live.revoked_at.is_none());
    }

    #[test]
    fn stop_blocks_admission_before_dispose_but_is_not_an_end() {
        let (conn, owner, input) = fixture();
        let bound = bind_captured(&conn, &owner, &input).unwrap();
        let revoke = DshMemberRevoke {
            request_id: "stop".into(),
            sdk_session_id: input.sdk_session_id.clone(),
            lease: "stop-lease".into(),
            member_sdk_session_id: input.member_sdk_session_id.clone(),
            run_id: input.run_id.clone(),
        };
        let stopping = revoke_captured(&conn, &owner, &revoke).unwrap();
        assert_eq!(stopping.status, DshMemberStatus::Stopping);
        assert!(stopping.revoked_at.is_some());
        assert!(stopping.ended_at.is_none());
        assert_eq!(revoke_captured(&conn, &owner, &revoke).unwrap(), stopping);
        assert_eq!(
            bind_captured(&conn, &owner, &input).unwrap().status,
            DshMemberStatus::Stopping
        );
        let ended = end_captured(&conn, &owner.runtime_id, &finish(&input)).unwrap();
        assert_eq!(ended.id, bound.id);
        assert!(ended.ended_at.is_some());
        assert!(ended.revoked_at.is_some());
    }

    #[test]
    fn revoke_rejects_other_root_epoch_and_captured_scope() {
        let (conn, owner, input) = fixture();
        bind_captured(&conn, &owner, &input).unwrap();
        let revoke = DshMemberRevoke {
            request_id: "stop".into(),
            sdk_session_id: input.sdk_session_id.clone(),
            lease: "lease".into(),
            member_sdk_session_id: input.member_sdk_session_id.clone(),
            run_id: input.run_id.clone(),
        };
        let mut other = revoke.clone();
        other.run_id.push('x');
        assert!(revoke_captured(&conn, &owner, &other).is_err());
        other = revoke.clone();
        other.sdk_session_id.push('x');
        assert!(revoke_captured(&conn, &owner, &other).is_err());
        let mut cross = owner.clone();
        cross.session_id.push('x');
        assert!(revoke_captured(&conn, &cross, &revoke).is_err());
    }

    #[test]
    fn restart_interrupts_live_epochs_without_fabricating_end_or_replay() {
        let (conn, owner, input) = fixture();
        let bound = bind_captured(&conn, &owner, &input).unwrap();
        init(&conn).unwrap();
        let saved = load(&conn, &bound.id).unwrap().unwrap().binding;
        assert_eq!(saved.status, DshMemberStatus::Interrupted);
        assert!(saved.ended_at.is_none());
        assert!(saved.revoked_at.is_some());
        assert_eq!(
            bind_captured(&conn, &owner, &input).unwrap().status,
            DshMemberStatus::Interrupted
        );
        assert!(end_captured(&conn, &owner.runtime_id, &finish(&input))
            .unwrap()
            .ended_at
            .is_some());
    }

    #[test]
    fn deactivation_is_exact_generation_and_preserves_newer_runtime_work() {
        let (conn, owner, input) = fixture();
        let first = bind_captured(&conn, &owner, &input).unwrap();
        let mut owner2 = owner.clone();
        owner2.runtime_generation = "generation-2".into();
        owner2.runtime_id = "runtime-2".into();
        let mut input2 = input.clone();
        input2.request_id = "control-2".into();
        input2.run_id = "run-2".into();
        let newer = bind_captured(&conn, &owner2, &input2).unwrap();
        interrupt_rows(
            &conn,
            Some(&owner.runtime_id),
            Some(&owner.runtime_generation),
            "stopped",
        )
        .unwrap();
        assert_eq!(
            load(&conn, &first.id).unwrap().unwrap().binding.status,
            DshMemberStatus::Interrupted
        );
        assert_eq!(
            load(&conn, &newer.id).unwrap().unwrap().binding.status,
            DshMemberStatus::Running
        );
    }

    #[test]
    fn exact_late_end_needs_no_active_runtime_and_cannot_replace_its_outcome() {
        let (conn, owner, input) = fixture();
        bind_captured(&conn, &owner, &input).unwrap();
        interrupt_rows(&conn, Some(&owner.runtime_id), None, "stopped").unwrap();
        let end = finish(&input);
        let first = end_captured(&conn, &owner.runtime_id, &end).unwrap();
        assert_eq!(end_captured(&conn, &owner.runtime_id, &end).unwrap(), first);
        let mut conflicting = end;
        conflicting.output = Some("different".into());
        assert!(end_captured(&conn, &owner.runtime_id, &conflicting).is_err());
    }

    #[test]
    fn end_never_creates_authority_for_unknown_or_foreign_actor() {
        let (conn, owner, input) = fixture();
        let end = finish(&input);
        assert!(end_captured(&conn, &owner.runtime_id, &end).is_err());
        bind_captured(&conn, &owner, &input).unwrap();
        assert!(end_captured(&conn, "foreign-runtime", &end).is_err());
        let mut other = end.clone();
        other.sdk_session_id.push('x');
        assert!(end_captured(&conn, &owner.runtime_id, &other).is_err());
        other = end;
        other.member_sdk_session_id.push('x');
        assert!(end_captured(&conn, &owner.runtime_id, &other).is_err());
    }

    #[test]
    fn output_limit_uses_bytes_and_requires_explicit_truncation() {
        let (conn, owner, input) = fixture();
        bind_captured(&conn, &owner, &input).unwrap();
        let mut end = finish(&input);
        end.output = Some("é".repeat(MAX_OUTPUT_BYTES / 2 + 1));
        assert!(end_captured(&conn, &owner.runtime_id, &end).is_err());
        end.output = Some("prefix".into());
        end.output_truncated = true;
        let saved = end_captured(&conn, &owner.runtime_id, &end).unwrap();
        assert!(saved.output_truncated);
    }

    #[test]
    fn unknown_transport_fields_and_nonterminal_end_states_are_rejected() {
        let (_, _, input) = fixture();
        let mut raw = serde_json::json!({"sdkSessionId":input.sdk_session_id,"memberSdkSessionId":input.member_sdk_session_id,"runId":input.run_id,"status":"running"});
        assert!(serde_json::from_value::<DshMemberEnd>(raw.clone()).is_err());
        raw["status"] = serde_json::json!("completed");
        raw["approve"] = serde_json::json!(true);
        assert!(serde_json::from_value::<DshMemberEnd>(raw).is_err());
    }

    #[test]
    fn matching_end_alone_is_not_cleanup_and_exact_receipt_confirmation_is_monotonic() {
        let (conn, owner, input) = fixture();
        bind_captured(&conn, &owner, &input).unwrap();
        let mut end = finish(&input);
        end.cleanup_confirmed = false;
        let pending = end_captured(&conn, &owner.runtime_id, &end).unwrap();
        assert!(pending.ended_at.is_some());
        assert!(!pending.cleanup_confirmed);
        end.cleanup_confirmed = true;
        let joined = end_captured(&conn, &owner.runtime_id, &end).unwrap();
        assert!(joined.cleanup_confirmed);
        end.cleanup_confirmed = false;
        assert!(
            end_captured(&conn, &owner.runtime_id, &end)
                .unwrap()
                .cleanup_confirmed
        );
    }

    #[test]
    fn child_parent_requires_same_captured_tree_and_cycles_are_rejected() {
        let (conn, owner, input) = fixture();
        bind_captured(&conn, &owner, &input).unwrap();
        let mut nested = input.clone();
        nested.request_id = "nested-control".into();
        nested.member_sdk_session_id = "grandchild".into();
        nested.parent_sdk_session_id = input.member_sdk_session_id.clone();
        nested.run_id = "nested-run".into();
        nested.name = "research/nested".into();
        assert!(bind_captured(&conn, &owner, &nested).is_ok());
        let mut unknown = nested.clone();
        unknown.request_id = "unknown-control".into();
        unknown.member_sdk_session_id = "unknown-child".into();
        unknown.run_id = "unknown-run".into();
        unknown.parent_sdk_session_id = "unknown-parent".into();
        assert!(bind_captured(&conn, &owner, &unknown).is_err());
        let mut cycle = input.clone();
        cycle.request_id = "cycle-control".into();
        cycle.run_id = "cycle-run".into();
        cycle.parent_sdk_session_id = nested.member_sdk_session_id;
        assert!(bind_captured(&conn, &owner, &cycle).is_err());
    }

    #[test]
    fn failed_new_epoch_persistence_does_not_revoke_the_previous_epoch() {
        let (conn, owner, input) = fixture();
        let first = bind_captured(&conn, &owner, &input).unwrap();
        let mut bad = input.clone();
        bad.run_id = "new-run".into();
        bad.message_id = "new-message".into();
        assert!(bind_captured(&conn, &owner, &bad).is_err());
        assert_eq!(
            load(&conn, &first.id).unwrap().unwrap().binding.status,
            DshMemberStatus::Running
        );
    }

    #[test]
    fn indexed_or_serialized_identity_tampering_fails_closed() {
        let (conn, owner, input) = fixture();
        let bound = bind_captured(&conn, &owner, &input).unwrap();
        conn.execute(
            "UPDATE dsh_member_bindings SET run_id='foreign' WHERE id=?1",
            params![bound.id],
        )
        .unwrap();
        assert!(load(&conn, &bound.id).is_err());
        conn.execute("UPDATE dsh_member_bindings SET run_id=?1,record=json_set(record,'$.binding.threadId','wrong') WHERE id=?2",params![input.run_id,bound.id]).unwrap();
        assert!(load(&conn, &bound.id).is_err());
    }
}
