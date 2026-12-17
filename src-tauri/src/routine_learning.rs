//! A reviewed draft from a completed run; creating a draft never executes it.
use crate::{
    daily_work::{Routine, RoutineStep},
    memory::db::Database,
};
use rusqlite::params;
use serde::Serialize;
use serde_json::Value;

#[derive(Serialize)]
pub struct RoutineDraft {
    pub routine: Routine,
    pub notice: String,
}

pub fn draft(db: &Database, run_id: &str) -> Result<RoutineDraft, String> {
    let (utterance, project_id, status): (String, Option<String>, String) = db
        .conn
        .query_row(
            "SELECT utterance,project_id,status FROM runs WHERE id=?1",
            params![run_id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .map_err(|e| e.to_string())?;
    if status != "completed" {
        return Err(
            "Only completed runs can become routines. Finish or reconcile this run first.".into(),
        );
    }
    if utterance.trim().is_empty() || utterance.len() > 20_000 {
        return Err(
            "This request is too long for a routine. Create a shorter routine in the editor."
                .into(),
        );
    }
    let mut stmt = db.conn.prepare("SELECT tool_name,args,status,outcome,reconcile_required FROM run_actions WHERE run_id=?1 ORDER BY rowid").map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![run_id], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, Option<String>>(3)?,
                row.get::<_, bool>(4)?,
            ))
        })
        .map_err(|e| e.to_string())?;
    let actions = rows
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| e.to_string())?;
    if actions.iter().any(|action| action.4) {
        return Err("Reconcile this run's uncertain actions before making a routine.".into());
    }
    let reusable = !actions.is_empty()
        && actions.len() <= 32
        && actions.iter().all(|(tool, _, state, outcome, _)| {
            if state != "completed"
                || ![
                    "app.launch",
                    "fs.read",
                    "shell.run",
                    "project.command",
                    "window.list",
                    "system.info",
                ]
                .contains(&tool.as_str())
            {
                return false;
            }
            let Ok(value) = serde_json::from_str::<Value>(outcome.as_deref().unwrap_or("null"))
            else {
                return false;
            };
            !value.is_null()
                && value["success"].as_bool() != Some(false)
                && value["exit_code"].as_i64().is_none_or(|code| code == 0)
                && !matches!(
                    value["status"].as_str(),
                    Some("error" | "failed" | "blocked")
                )
        });
    let steps = if reusable {
        actions
            .into_iter()
            .map(|(tool, args, _, _, _)| {
                serde_json::from_str(&args)
                    .map(|args| RoutineStep::Tool { tool, args })
                    .map_err(|e| e.to_string())
            })
            .collect::<Result<Vec<_>, _>>()?
    } else {
        vec![RoutineStep::Prompt {
            text: utterance.clone(),
        }]
    };
    let mut source_ids: Vec<String> = db
        .run_events(run_id)
        .map_err(|e| e.to_string())?
        .first()
        .and_then(|event| event.detail["sources"].as_array())
        .map(|sources| {
            sources
                .iter()
                .filter_map(|source| source["id"].as_str().map(str::to_owned))
                .collect()
        })
        .unwrap_or_default();
    let workspace = db.workspace_snapshot().map_err(|e| e.to_string())?;
    let original_count = source_ids.len();
    source_ids.retain(|id| {
        workspace
            .captures
            .iter()
            .chain(workspace.items.iter())
            .any(|record| record["id"].as_str() == Some(id.as_str()))
    });
    let mut notice = if reusable {
        "Drafted from completed actions. Review the saved targets and command arguments. Every run requests fresh confirmations."
    } else {
        "Drafted from the original request. FRIDAY will plan it again using current state; temporary browser nodes, window handles and generated file contents are not replayed."
    }.to_string();
    if source_ids.len() < original_count {
        notice.push_str(" Deleted sources were omitted; choose replacement sources if needed.");
    }
    Ok(RoutineDraft {
        routine: Routine {
            id: uuid::Uuid::now_v7().to_string(),
            name: utterance
                .trim()
                .lines()
                .next()
                .unwrap_or("Saved workflow")
                .chars()
                .take(100)
                .collect(),
            project_id,
            steps,
            source_ids,
            pinned: true,
            updated_at: chrono::Utc::now().to_rfc3339(),
        },
        notice,
    })
}

#[tauri::command]
pub fn draft_routine_from_run(
    run_id: String,
    state: tauri::State<'_, crate::AppState>,
) -> Result<RoutineDraft, String> {
    draft(&*state.agent.db.lock().map_err(|e| e.to_string())?, &run_id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::memory::runs::{RunRecord, RunStatus};
    use serde_json::json;
    fn run(db: &Database) {
        db.workspace_save("capture", &json!({"id":"source-1","title":"Project notes","sourceKind":"idea","text":"Run checks","capturedAt":"2026-11-05T10:00:00Z"})).unwrap();
        db.create_run(&RunRecord {
            id: "run".into(),
            request_id: None,
            thread_id: "thread-1".into(),
            project_id: Some("project".into()),
            provider_profile_id: None,
            utterance: "Check my project".into(),
            status: "running".into(),
            created_at: 1,
            updated_at: 1,
        })
        .unwrap();
        db.run_event(
            "run",
            None,
            RunStatus::Running,
            json!({"sources":[{"id":"source-1"}]}),
        )
        .unwrap();
    }
    #[test]
    fn completed_commands_become_editable_steps_with_original_context() {
        let db = Database::open_in_memory().unwrap();
        run(&db);
        let args = json!({"command":"git status --short"});
        let action = db
            .plan_action("run", "project.command", &args, "Red")
            .unwrap();
        db.action_status(&action, "completed", Some(&json!({"exit_code":0})))
            .unwrap();
        assert!(draft(&db, "run").is_err());
        db.run_event("run", None, RunStatus::Completed, json!({}))
            .unwrap();
        let result = draft(&db, "run").unwrap();
        assert_eq!(result.routine.project_id.as_deref(), Some("project"));
        assert_eq!(result.routine.source_ids, vec!["source-1"]);
        assert!(
            matches!(&result.routine.steps[0], RoutineStep::Tool { tool, args: saved } if tool == "project.command" && saved == &args)
        );
        assert!(
            db.workspace_snapshot().unwrap().routines.is_empty(),
            "Drafting must not save or execute a routine"
        );
    }
    #[test]
    fn ephemeral_actions_and_failed_outcomes_require_fresh_planning() {
        for (tool, outcome) in [
            ("browser.interact", json!({"success":true})),
            ("project.command", json!({"exit_code":1})),
        ] {
            let db = Database::open_in_memory().unwrap();
            run(&db);
            let action = db.plan_action("run", tool, &json!({}), "Red").unwrap();
            db.action_status(&action, "completed", Some(&outcome))
                .unwrap();
            db.run_event("run", None, RunStatus::Completed, json!({}))
                .unwrap();
            assert!(
                matches!(&draft(&db, "run").unwrap().routine.steps[0], RoutineStep::Prompt { text } if text == "Check my project")
            );
        }
    }
    #[test]
    fn deleted_sources_are_not_silently_reused() {
        let db = Database::open_in_memory().unwrap();
        run(&db);
        db.workspace_delete("capture", "source-1").unwrap();
        db.run_event("run", None, RunStatus::Completed, json!({}))
            .unwrap();
        let result = draft(&db, "run").unwrap();
        assert!(result.routine.source_ids.is_empty());
        assert!(result.notice.contains("Deleted sources"));
    }
}
