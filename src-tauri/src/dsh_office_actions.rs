//! Native Office review preparation. The engine runs in private staging before
//! approval; confirmation publishes the retained, reviewed binary exactly once.

use crate::agent::runs::{RunContext, StagedAction};
use crate::dsh_office::{OfficeOperation, OfficePublication, PreparedOfficeRequest};
use crate::dsh_office_setup::OfficeSetupManager;
use crate::tools::{RiskTier, ToolDefinition, ToolExecutionResult, ToolRegistry};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tauri::Manager;

type ReviewSlot = Arc<Mutex<Option<OfficePublication>>>;

#[derive(Default)]
pub(crate) struct OfficeReviews {
    entries: Mutex<HashMap<String, ReviewSlot>>,
}

impl OfficeReviews {
    /// Retained artifacts own their RunContext for authority checks. Explicit
    /// terminal cleanup breaks that ownership cycle and releases file locks.
    pub(crate) fn discard(&self) -> Result<(), String> {
        let entries = {
            let mut entries = self
                .entries
                .lock()
                .map_err(|_| "Office review cleanup is unavailable.")?;
            std::mem::take(&mut *entries)
        };
        drop(entries);
        Ok(())
    }
}

pub(crate) fn is_office(name: &str) -> bool {
    matches!(
        name,
        "office.convert" | "office.recalculate" | "office.render"
    )
}

pub(crate) fn register(registry: &mut ToolRegistry) {
    for (name, description, extra, required) in [
        (
            "office.convert",
            "Prepare a saved document conversion locally for exact Red review, then publish its retained bytes with undo. Requires explicit Office setup; never downloads resources automatically.",
            json!({"format":{"type":"string","enum":["pdf","docx","odt","txt","xlsx","ods","csv","pptx","odp"]},"sheet":{"type":"string","minLength":1,"maxLength":255}}),
            vec!["source", "destination", "format"],
        ),
        (
            "office.recalculate",
            "Prepare fresh workbook cached results for Red review, then publish the same XLSX/ODS bytes with undo. Does not certify formulas or document fidelity. Requires explicit Office setup.",
            json!({"format":{"type":"string","enum":["xlsx","ods"]}}),
            vec!["source", "destination", "format"],
        ),
        (
            "office.render",
            "Prepare one PNG page, slide or worksheet for Red review, then publish the same image with undo. Select one page/slide or exact sheet; multi-image output is refused before approval. Requires explicit Office setup.",
            json!({"pages":{"type":"array","items":{"type":"integer","minimum":1,"maximum":1000000},"minItems":1,"maxItems":1,"uniqueItems":true},"sheet":{"type":"string","minLength":1,"maxLength":255},"range":{"type":"string","minLength":1,"maxLength":32},"dpi":{"type":"integer","minimum":24,"maximum":600}}),
            vec!["source", "destination"],
        ),
    ] {
        let mut properties = json!({
            "source":{"type":"string","minLength":1,"maxLength":4096,"description":"Exact absolute saved source path inside this Harness session's captured folder."},
            "destination":{"type":"string","minLength":1,"maxLength":4096,"description":"Exact absolute output path in the same captured folder, distinct from the source. Its existing bytes, if any, are reviewed and retained for undo."}
        });
        if let (Some(properties), Some(extra)) = (properties.as_object_mut(), extra.as_object()) {
            properties.extend(extra.clone());
        }
        registry.register(ToolDefinition {
            name: name.into(),
            description: description.into(),
            tier: RiskTier::Red,
            schema: json!({"type":"object","properties":properties,"required":required,"additionalProperties":false}),
        });
    }
}

fn exact_path(args: &Value, key: &str) -> Result<PathBuf, String> {
    let raw = args[key]
        .as_str()
        .ok_or_else(|| format!("Office requires an exact {key} path."))?;
    let path = PathBuf::from(raw);
    if raw.trim() != raw || raw.chars().any(char::is_control) || !path.is_absolute() {
        return Err(format!(
            "Office {key} must be an exact absolute saved path."
        ));
    }
    Ok(path)
}

fn operation(tool: &str, args: &Value) -> Result<OfficeOperation, String> {
    let mut value = args
        .as_object()
        .cloned()
        .ok_or("Office arguments must be an object.")?;
    value.remove("source");
    value.remove("destination");
    let kind = match tool {
        "office.convert" => "convert",
        "office.recalculate" => "recalculate",
        "office.render" => "render",
        _ => return Err("This is not a native Office tool.".into()),
    };
    value.insert("kind".into(), json!(kind));
    serde_json::from_value(Value::Object(value))
        .map_err(|_| "Office selections do not match the exact tool contract.".into())
}

fn slot(context: &RunContext, id: &str) -> Result<ReviewSlot, String> {
    context
        .office_reviews
        .entries
        .lock()
        .map_err(|_| "Office review storage is unavailable.")?
        .get(id)
        .cloned()
        .ok_or_else(|| {
            "The exact prepared Office review is unavailable. Request a new operation.".into()
        })
}

/// Await every private engine result before saving any approval. This also
/// covers subsequent model/routine approvals through the central finalizer.
pub(crate) async fn prepare(context: Arc<RunContext>) -> Result<(), String> {
    let actions: Vec<_> = context
        .staged
        .lock()
        .map_err(|_| "Native actions are unavailable.")?
        .iter()
        .filter(|action| is_office(&action.definition.name))
        .cloned()
        .collect();
    if actions.is_empty() {
        return Ok(());
    }
    if actions.len() > 4 {
        return Err("Prepare at most four individual Office outputs per review.".into());
    }
    let mut identities = std::collections::HashSet::new();
    let mut destinations = std::collections::HashSet::new();
    for action in &actions {
        let destination = exact_path(&action.args, "destination")?;
        let name = destination
            .to_str()
            .ok_or("Office destination requires Unicode.")?
            .replace('/', "\\")
            .to_lowercase();
        if !identities.insert(action.id.clone()) || !destinations.insert(name) {
            return Err(
                "Each reviewed Office action needs a distinct identity and output destination."
                    .into(),
            );
        }
    }
    let app = context
        .app
        .clone()
        .ok_or("Office preparation requires the connected native Harness workspace.")?;
    let host = app
        .try_state::<crate::AppState>()
        .ok_or("The native Harness workspace is unavailable.")?
        .dsh
        .host_actions()?
        .clone();
    let office = app
        .try_state::<OfficeSetupManager>()
        .ok_or("Office setup is unavailable.")?
        .inner()
        .clone();
    let stage = app
        .path()
        .app_cache_dir()
        .map_err(|_| "Office staging is unavailable.")?
        .join("deepseek-harness-office-staging");
    for action in actions {
        context.check()?;
        let already_prepared = context
            .office_reviews
            .entries
            .lock()
            .map_err(|_| "Office review storage is unavailable.")?
            .contains_key(&action.id);
        if already_prepared {
            check_one(context.clone(), action.clone()).await?;
            continue;
        }
        if action.definition.tier != RiskTier::Red {
            return Err("Office preparation requires an exact Red action.".into());
        }
        let source = exact_path(&action.args, "source")?;
        let destination = exact_path(&action.args, "destination")?;
        let operation = operation(&action.definition.name, &action.args)?;
        let (binding, authority) = host.office_authority(
            context.clone(),
            &action.id,
            &action.definition.name,
            &action.args,
        )?;
        context.event(Some(&action.id), crate::memory::runs::RunStatus::Running,
            json!({"tool":action.definition.name,"message":"Preparing private Office output for review; the destination has not been written."}))?;
        let captured_context = context.clone();
        let captured_stage = stage.clone();
        let prepared = tokio::task::spawn_blocking(move || {
            captured_context.check()?;
            std::fs::create_dir_all(&captured_stage)
                .map_err(|_| "Cannot create Office's private staging area.")?;
            PreparedOfficeRequest::capture(
                captured_context,
                authority,
                binding,
                &source,
                &captured_stage,
                operation,
            )
        })
        .await
        .map_err(|_| "Office source capture did not finish.")??;
        context.check()?;
        let artifact = office.execute(&app, prepared).await?;
        context.check()?;
        let captured_action = action.clone();
        let publication = tokio::task::spawn_blocking(move || {
            OfficePublication::capture(artifact, &captured_action, &destination)
        })
        .await
        .map_err(|_| "Office review capture did not finish.")??;
        context.check()?;
        let mut entries = context
            .office_reviews
            .entries
            .lock()
            .map_err(|_| "Office review storage is unavailable.")?;
        // Cancellation clears this same map after setting the run flag. Do not
        // insert a late artifact after that terminal cleanup has already run.
        context.check()?;
        if entries.contains_key(&action.id) {
            return Err("Office review identity was already reserved.".into());
        }
        entries.insert(action.id, Arc::new(Mutex::new(Some(publication))));
    }
    context.check()
}

pub(crate) fn preview(
    context: &RunContext,
    id: &str,
    tool: &str,
    args: &Value,
) -> Result<String, String> {
    let review = slot(context, id)?;
    let review = review
        .lock()
        .map_err(|_| "The Office review is unavailable.")?;
    let review = review
        .as_ref()
        .ok_or("This Office review has already been consumed.")?;
    let staged = context
        .staged
        .lock()
        .map_err(|_| "Native actions are unavailable.")?;
    if !staged
        .iter()
        .any(|action| action.id == id && action.definition.name == tool && action.args == *args)
    {
        return Err("The exact Office action changed after preparation.".into());
    }
    serde_json::to_string_pretty(&json!({"tool":tool,"arguments":args,"review":review.preview()}))
        .map_err(|error| error.to_string())
}

pub(crate) fn read_preview(
    context: &RunContext,
    id: &str,
    tool: &str,
    args: &Value,
) -> Result<crate::dsh_office_preview::OfficePreview, String> {
    preview(context, id, tool, args)?;
    let review = slot(context, id)?;
    let review = review
        .lock()
        .map_err(|_| "The Office preview is unavailable.")?;
    let review = review
        .as_ref()
        .ok_or("This Office review has already been consumed.")?;
    let metadata = review.preview();
    let bytes = review.read_preview()?;
    let output = &metadata["output"];
    crate::dsh_office_preview::encode(
        &bytes,
        output["mediaType"]
            .as_str()
            .ok_or("Office preview media type is missing.")?,
        output["sha256"]
            .as_str()
            .ok_or("Office preview fingerprint is missing.")?,
        metadata["destination"]
            .as_str()
            .ok_or("Office preview destination is missing.")?,
        "prepared",
    )
}

async fn check_one(context: Arc<RunContext>, action: StagedAction) -> Result<(), String> {
    let review = slot(&context, &action.id)?;
    tokio::task::spawn_blocking(move || {
        context.check()?;
        review
            .lock()
            .map_err(|_| "The Office review is unavailable.")?
            .as_ref()
            .ok_or("This Office review has already been consumed.")?
            .check_fresh()?;
        context.check()
    })
    .await
    .map_err(|_| "Office confirmation checks did not finish.")?
}

pub(crate) async fn check_confirmation(
    context: Arc<RunContext>,
    actions: &[StagedAction],
) -> Result<(), String> {
    for action in actions
        .iter()
        .filter(|action| is_office(&action.definition.name))
    {
        // Check exact id/tool/args before consuming the durable Red approval.
        preview(&context, &action.id, &action.definition.name, &action.args)?;
        check_one(context.clone(), action.clone()).await?;
    }
    Ok(())
}

pub(crate) async fn publish(
    context: Arc<RunContext>,
    id: &str,
    tool: &str,
    args: Value,
) -> Result<ToolExecutionResult, String> {
    context.check()?;
    let app = context
        .app
        .clone()
        .ok_or("Office publication requires the connected native workspace.")?;
    let office = app
        .try_state::<OfficeSetupManager>()
        .ok_or("Office setup is unavailable.")?
        .inner()
        .clone();
    let review = slot(&context, id)?;
    // The supervised worker owns the slot and gate, even if a cancelled caller
    // drops its future. Stop/exit wait for the actual file worker to settle.
    let native_id = id.to_string();
    let native_tool = tool.to_string();
    let native_args = args.clone();
    let check_context = context.clone();
    let started = std::time::Instant::now();
    office
        .supervised_publication(&app, context.clone(), move || {
            check_context.check()?;
            let publication = review
                .lock()
                .map_err(|_| "The Office review is unavailable.")?
                .take()
                .ok_or("This Office review has already been consumed.")?;
            let published = publication.publish(&native_id, &native_tool, &native_args)?;
            published.settle(|published| {
                let result = ToolExecutionResult {
                    receipt_id: Some(published.receipt_id.clone()),
                    undoable: true,
                    tool_name: native_tool.clone(),
                    output: published.output.clone(),
                    duration_ms: started.elapsed().as_millis() as u64,
                    tier: RiskTier::Red,
                    allowed: true,
                    args: native_args.clone(),
                };
                crate::dsh_office_settlement::settle(
                    &check_context,
                    &native_id,
                    &native_tool,
                    &native_args,
                    &result,
                )?;
                Ok(result)
            })
        })
        .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn office_tools_have_exact_red_schemas_and_operation_selection() {
        let registry = ToolRegistry::new();
        for tool in ["office.convert", "office.recalculate", "office.render"] {
            let definition = registry.get(tool).expect("registered");
            assert_eq!(definition.tier, RiskTier::Red);
            assert_eq!(definition.schema["additionalProperties"], false);
            let args = match tool {
                "office.convert" => {
                    json!({"source":"C:\\work\\source.docx","destination":"C:\\work\\output.pdf","format":"pdf"})
                }
                "office.recalculate" => {
                    json!({"source":"C:\\work\\source.xlsx","destination":"C:\\work\\output.ods","format":"ods"})
                }
                _ => {
                    json!({"source":"C:\\work\\source.pdf","destination":"C:\\work\\page.png","pages":[3]})
                }
            };
            crate::tools::validate_tool_args(&definition.schema, &args).expect("valid");
            assert!(operation(tool, &args).is_ok());
            let mut unknown = args.clone();
            unknown["approved"] = json!(true);
            assert!(crate::tools::validate_tool_args(&definition.schema, &unknown).is_err());
        }
        let render = registry.get("office.render").expect("render");
        assert!(crate::tools::validate_tool_args(
            &render.schema,
            &json!({"source":"x","destination":"y","pages":[1,2]})
        )
        .is_err());
        assert!(operation("office.recalculate", &json!({"format":"xlsx","sheet":"Q4"})).is_err());
    }

    #[test]
    fn office_paths_are_exact_absolute_paths() {
        assert!(exact_path(&json!({"source":"relative.docx"}), "source").is_err());
        assert!(exact_path(&json!({"source":" C:\\work\\source.docx"}), "source").is_err());
        assert!(exact_path(&json!({"source":"C:\\work\\source.docx\n"}), "source").is_err());
        assert!(!is_office("office_convert"));
        assert!(!is_office("office.delete"));
        assert!(std::path::Path::new("source.docx").is_relative());
    }

    #[tokio::test]
    async fn office_unowned_invocation_never_bypasses_review() {
        let registry = ToolRegistry::new();
        let error = registry.invoke("office.convert", json!({
            "source":"C:\\work\\source.docx", "destination":"C:\\work\\output.pdf", "format":"pdf"
        })).await.expect_err("no native run or approval");
        assert!(error.contains("captured native Harness"), "{error}");
    }

    #[tokio::test]
    async fn office_preparation_failure_saves_no_approval_and_finishes_its_run() {
        use crate::agent::runs::RequestContext;
        use crate::agent::AgentCore;
        use crate::memory::db::Database;
        use crate::providers::glm::GlmConfig;
        let db = Arc::new(Mutex::new(Database::open_in_memory().unwrap()));
        let agent = AgentCore::new(db.clone(), GlmConfig::default());
        let error = agent.execute_request("Convert my saved document", "command", RequestContext {
            request_id: Some("office-preparation-failure".into()),
            tool_call: Some(json!({"name":"office.convert","args":{
                "source":"C:\\work\\source.docx", "destination":"C:\\work\\output.pdf", "format":"pdf"
            }})),
            ..Default::default()
        }).await.expect_err("no connected native Harness");
        assert!(error.contains("connected native Harness"), "{error}");
        let db = db.lock().unwrap();
        let run = db
            .request_run("office-preparation-failure")
            .unwrap()
            .unwrap();
        assert_eq!(run.status, "failed");
        assert_eq!(
            db.conn
                .query_row(
                    "SELECT COUNT(*) FROM approvals WHERE run_id=?1",
                    [&run.id],
                    |row| row.get::<_, i64>(0)
                )
                .unwrap(),
            0
        );
        let action = db
            .conn
            .query_row(
                "SELECT status,reconcile_required FROM run_actions WHERE run_id=?1",
                [&run.id],
                |row| Ok((row.get::<_, String>(0)?, row.get::<_, bool>(1)?)),
            )
            .unwrap();
        assert_eq!(action, ("cancelled".into(), false));
        assert!(agent.runs.lock().unwrap().is_empty());
    }
}
