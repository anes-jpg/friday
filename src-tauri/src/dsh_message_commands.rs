//! Read only the selected FRIDAY session's public conversation content.

use crate::dsh_messages::DshMessageRecord;
use crate::memory::db::Database;

fn read_owned_messages(
    db: &Database,
    session_id: &str,
    project_id: Option<&str>,
    before_sequence: Option<i64>,
    limit: usize,
) -> Result<Vec<DshMessageRecord>, String> {
    let session = db
        .get_dsh_session(session_id)
        .map_err(|error| error.to_string())?
        .ok_or("This Harness session is no longer available")?;
    if session.project_id.as_deref() != project_id {
        return Err("This Harness conversation belongs to a different workspace".into());
    }
    db.list_dsh_messages(&session.id, before_sequence, limit)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn dsh_session_messages(
    session_id: String,
    project_id: Option<String>,
    before_sequence: Option<i64>,
    limit: Option<usize>,
    state: tauri::State<'_, crate::AppState>,
) -> Result<Vec<DshMessageRecord>, String> {
    let db = state.agent.db.lock().map_err(|error| error.to_string())?;
    read_owned_messages(
        &db,
        &session_id,
        project_id.as_deref(),
        before_sequence,
        limit.unwrap_or(32),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dsh_messages::{DshMessageRole, IncomingDshMessage};
    use crate::memory::dsh_sessions::{DshSessionRecord, DshSessionStatus};
    use serde_json::json;

    #[test]
    fn conversation_reads_require_exact_friday_session_and_project_ownership() {
        let db = Database::open_in_memory().expect("Open isolated database");
        let root =
            std::env::temp_dir().join(format!("friday-message-owner-{}", uuid::Uuid::now_v7()));
        std::fs::create_dir(&root).expect("Reserve isolated project root");
        db.workspace_save(
            "project",
            &json!({"id":"message-project","name":"Fixture","rootPath":root.to_string_lossy()}),
        )
        .expect("Save fixture project");
        for (id, project_id) in [("personal", None), ("project", Some("message-project"))] {
            let sdk_id = format!("sdk-{id}");
            db.create_dsh_session(DshSessionRecord {
                runtime_config: None,
                id: id.into(),
                sdk_session_id: sdk_id.clone(),
                project_id: project_id.map(str::to_string),
                root: project_id.map(|_| root.to_string_lossy().into_owned()),
                profile: "sdk".into(),
                provider: "fixture-provider".into(),
                model: "fixture-model".into(),
                provider_fingerprint: None,
                name: "Fixture conversation".into(),
                status: DshSessionStatus::Created,
                created_at: 0,
                updated_at: 0,
                revision: 0,
            })
            .expect("Create owned session");
            db.append_dsh_message(
                &sdk_id,
                &IncomingDshMessage {
                    sdk_session_id: sdk_id.clone(),
                    sdk_message_id: format!("message-{id}"),
                    role: DshMessageRole::Assistant,
                    text: format!("Reply for {id}"),
                    sdk_occurred_at: 1,
                    truncated: false,
                },
            )
            .expect("Save public reply");
            let messages = read_owned_messages(&db, id, project_id, None, 32)
                .expect("Read exact session conversation");
            assert_eq!(messages.len(), 1);
            assert_eq!(messages[0].text, format!("Reply for {id}"));
            assert!(read_owned_messages(&db, &sdk_id, project_id, None, 32).is_err());
        }
        assert!(read_owned_messages(&db, "project", None, None, 32).is_err());
        assert!(read_owned_messages(&db, "project", Some("other-project"), None, 32).is_err());
        assert!(read_owned_messages(&db, "personal", Some("message-project"), None, 32).is_err());
        assert!(read_owned_messages(&db, "missing", None, None, 32).is_err());
        std::fs::remove_dir(root).expect("Remove isolated project root");
    }
}
