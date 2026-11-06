use crate::{AppState, memory::db::Database};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::State;
use std::io::Read;

const KEY: &str = "workspace_extensions_v1";
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ExtensionCommand { pub name: String, pub tool: String, pub args: Value }
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Extension {
    pub id: String, pub name: String, pub kind: String, pub version: String,
    pub description: String, pub instructions: String, pub source: String,
    pub enabled: bool, #[serde(default)] pub commands: Vec<ExtensionCommand>,
}
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Extensions { pub revision: u64, pub packages: Vec<Extension> }
pub fn load(db: &Database) -> Result<Extensions, String> {
    let raw = db.get_setting(KEY).map_err(|e| e.to_string())?;
    raw.map(|value| serde_json::from_str(&value).map_err(|e| format!("Installed extensions could not be read: {e}"))).transpose().map(|value| value.unwrap_or_default())
}
pub fn validate(package: &Extension) -> Result<(), String> {
    if package.id.is_empty() || package.id.len() > 100 || !package.id.bytes().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-') { return Err("Extension IDs use lowercase letters, digits, and hyphens.".into()); }
    if !["skill", "plugin"].contains(&package.kind.as_str()) { return Err("Unsupported extension kind.".into()); }
    if package.name.trim().is_empty() || package.name.len() > 160 || package.version.is_empty() || package.version.len() > 60 || package.description.len() > 4000 || package.instructions.len() > 100_000 || package.source.len() > 2000 || package.commands.len() > 24 { return Err("Extension fields exceed their supported limits.".into()); }
    if package.instructions.trim().is_empty() && package.commands.is_empty() { return Err("An extension needs instructions or reviewed commands.".into()); }
    if package.kind == "skill" && !package.commands.is_empty() { return Err("Skills contain instructions; use a plugin for commands.".into()); }
    Ok(())
}
#[tauri::command]
pub fn extension_list(state: State<'_, AppState>) -> Result<Extensions, String> {
    load(&*state.agent.db.lock().map_err(|e| e.to_string())?)
}
#[tauri::command]
pub fn extension_save(packages: Vec<Extension>, revision: u64, state: State<'_, AppState>) -> Result<Extensions, String> {
    if packages.len() > 100 { return Err("At most 100 extensions may be installed.".into()); }
    let mut ids = std::collections::HashSet::new();
    for package in &packages {
        validate(package)?;
        if !ids.insert(&package.id) { return Err("Duplicate extension ID.".into()); }
        for command in &package.commands {
            if command.name.trim().is_empty() || command.name.len() > 160 { return Err("Commands need a short name.".into()); }
            let definition = state.agent.tools.get(&command.tool).ok_or_else(|| format!("Tool {} is not available in this FRIDAY runtime.", command.tool))?;
            crate::tools::validate_tool_args(&definition.schema, &command.args).map_err(|e| e.to_string())?;
        }
    }
    let db = state.agent.db.lock().map_err(|e| e.to_string())?;
    if load(&db)?.revision != revision { return Err("Extensions changed in another window. Reload before saving.".into()); }
    let next = Extensions { revision: revision + 1, packages };
    db.save_setting(KEY, &serde_json::to_string(&next).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    Ok(next)
}
pub fn selected_instructions(db: &Database, ids: &[String]) -> Result<String, String> {
    if ids.is_empty() { return Ok(String::new()); }
    if ids.len() > 8 { return Err("Select at most eight extensions per request.".into()); }
    let installed = load(db)?;
    let mut result = String::new();
    for id in ids {
        let package = installed.packages.iter().find(|p| &p.id == id && p.enabled).ok_or_else(|| format!("Selected extension {id} is disabled or no longer installed."))?;
        result.push_str(&format!("\n\nSelected skill: {}\n{}", package.name, package.instructions));
    }
    if result.len() > 100_000 { return Err("Selected skill instructions exceed the request limit.".into()); }
    Ok(result)
}

#[tauri::command]
pub async fn extension_read_source(source: String) -> Result<String, String> {
    if source.starts_with("https://") {
        let url = reqwest::Url::parse(&source).map_err(|e| e.to_string())?;
        if url.host_str() != Some("raw.githubusercontent.com") || !url.username().is_empty() || url.password().is_some() || url.port().is_some() { return Err("Use a raw.githubusercontent.com URL for a repository skill, plugin manifest, or catalog.".into()); }
        let client = reqwest::Client::builder().redirect(reqwest::redirect::Policy::none()).timeout(std::time::Duration::from_secs(20)).build().map_err(|e| e.to_string())?;
        let mut response = client.get(url).send().await.map_err(|e| e.to_string())?.error_for_status().map_err(|e| e.to_string())?;
        if response.status().is_redirection() { return Err("Repository redirects are not supported; use the final raw source URL.".into()); }
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|e| e.to_string())? {
            if bytes.len() + chunk.len() > 1_000_000 { return Err("Extension source exceeds 1 MB.".into()); }
            bytes.extend_from_slice(&chunk);
        }
        return String::from_utf8(bytes).map_err(|_| "Extension source must be UTF-8 text.".into());
    }
    if source.contains("://") { return Err("Use a local path or raw GitHub HTTPS URL.".into()); }
    let mut path = std::path::PathBuf::from(source);
    if path.is_dir() { path = if path.join("friday-plugin.json").is_file() { path.join("friday-plugin.json") } else { path.join("SKILL.md") }; }
    let file = std::fs::File::open(path).map_err(|e| e.to_string())?;
    let mut bytes = Vec::new();
    file.take(1_000_001).read_to_end(&mut bytes).map_err(|e| e.to_string())?;
    if bytes.len() > 1_000_000 { return Err("Extension source exceeds 1 MB.".into()); }
    String::from_utf8(bytes).map_err(|_| "Extension source must be UTF-8 text.".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn sample() -> Extension { Extension { id: "research".into(), name: "Research".into(), kind: "skill".into(), version: "1.0.0".into(), description: "Cited research".into(), instructions: "Cite sources.".into(), source: "local".into(), enabled: true, commands: vec![] } }
    #[test]
    fn validates_extensions_and_rejects_disabled_context() {
        let db = Database::open_in_memory().unwrap();
        let mut package = sample();
        assert!(validate(&package).is_ok());
        package.id = "../bad".into(); assert!(validate(&package).is_err());
        package = sample(); package.enabled = false;
        db.save_setting(KEY, &serde_json::to_string(&Extensions { revision: 1, packages: vec![package] }).unwrap()).unwrap();
        assert!(selected_instructions(&db, &["research".into()]).is_err());
        assert!(selected_instructions(&db, &[]).unwrap().is_empty());
    }
    #[test]
    fn restores_installed_instructions_without_granting_tools() {
        let db = Database::open_in_memory().unwrap();
        db.save_setting(KEY, &serde_json::to_string(&Extensions { revision: 2, packages: vec![sample()] }).unwrap()).unwrap();
        assert_eq!(load(&db).unwrap().revision, 2);
        assert!(selected_instructions(&db, &["research".into()]).unwrap().contains("Cite sources."));
    }
}
