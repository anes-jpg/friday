use crate::{memory::db::Database, AppState};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::io::Read;
use tauri::State;

const KEY: &str = "workspace_extensions_v1";
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ExtensionCommand {
    pub name: String,
    pub tool: String,
    pub args: Value,
}
// Declarative cards are persisted data. These enums deliberately expose no actions,
// executable content, bridge calls or approval settings.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ExtensionSurfaceSlot {
    Workbench,
    Notch,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ExtensionSurfaceKind {
    Status,
    Note,
    Metric,
}
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ExtensionSurfaceTone {
    #[default]
    Neutral,
    Cyan,
    Amber,
    Coral,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ExtensionSurface {
    pub id: String,
    pub slot: ExtensionSurfaceSlot,
    pub kind: ExtensionSurfaceKind,
    pub title: String,
    pub body: String,
    #[serde(default)]
    pub tone: ExtensionSurfaceTone,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Extension {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub version: String,
    pub description: String,
    pub instructions: String,
    pub source: String,
    pub enabled: bool,
    #[serde(default)]
    pub commands: Vec<ExtensionCommand>,
    #[serde(default)]
    pub surfaces: Vec<ExtensionSurface>,
}
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Extensions {
    pub revision: u64,
    pub packages: Vec<Extension>,
}
pub fn load(db: &Database) -> Result<Extensions, String> {
    let raw = db.get_setting(KEY).map_err(|e| e.to_string())?;
    raw.map(|value| {
        serde_json::from_str(&value)
            .map_err(|e| format!("Installed extensions could not be read: {e}"))
    })
    .transpose()
    .map(|value| value.unwrap_or_default())
}
// Match JavaScript/Zod string trimming and length semantics across the native
// package boundary. JavaScript's string length counts UTF-16 code units.
fn trim_ecmascript_whitespace(value: &str) -> &str {
    value.trim_matches(|character| {
        matches!(
            character,
            '\u{0009}'..='\u{000D}'
                | '\u{0020}'
                | '\u{00A0}'
                | '\u{1680}'
                | '\u{2000}'..='\u{200A}'
                | '\u{2028}'
                | '\u{2029}'
                | '\u{202F}'
                | '\u{205F}'
                | '\u{3000}'
                | '\u{FEFF}'
        )
    })
}

fn utf16_len(value: &str) -> usize {
    value.encode_utf16().count()
}

fn validate_command_name(name: &str) -> Result<(), String> {
    let trimmed = trim_ecmascript_whitespace(name);
    if trimmed.is_empty() || utf16_len(trimmed) > 160 {
        return Err("Commands need a short name.".into());
    }
    Ok(())
}

fn validate_surfaces(surfaces: &[ExtensionSurface]) -> Result<(), String> {
    if surfaces.len() > 8 {
        return Err("An extension supports at most eight UI surfaces.".into());
    }
    let mut ids = std::collections::HashSet::new();
    for surface in surfaces {
        if surface.id.is_empty()
            || surface.id.len() > 64
            || !surface.id.as_bytes()[0].is_ascii_alphanumeric()
            || !surface.id.bytes().all(|character| {
                character.is_ascii_lowercase() || character.is_ascii_digit() || character == b'-'
            })
        {
            return Err("UI surface IDs start with a lowercase letter or digit and use up to 64 lowercase letters, digits, and hyphens.".into());
        }
        if !ids.insert(&surface.id) {
            return Err("UI surface IDs must be unique.".into());
        }
        let title = trim_ecmascript_whitespace(&surface.title);
        if title.is_empty()
            || utf16_len(title) > 80
            || utf16_len(trim_ecmascript_whitespace(&surface.body)) > 600
        {
            return Err(
                "UI surfaces need a title up to 80 characters and body up to 600 characters."
                    .into(),
            );
        }
    }
    Ok(())
}

pub fn validate(package: &Extension) -> Result<(), String> {
    if package.id.is_empty()
        || package.id.len() > 100
        || !package.id.as_bytes()[0].is_ascii_alphanumeric()
        || !package
            .id
            .bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
    {
        return Err("Extension IDs use lowercase letters, digits, and hyphens.".into());
    }
    if !["skill", "plugin"].contains(&package.kind.as_str()) {
        return Err("Unsupported extension kind.".into());
    }
    if trim_ecmascript_whitespace(&package.name).is_empty()
        || utf16_len(trim_ecmascript_whitespace(&package.name)) > 160
        || package.version.is_empty()
        || utf16_len(&package.version) > 60
        || utf16_len(&package.description) > 4000
        || utf16_len(&package.instructions) > 100_000
        || utf16_len(&package.source) > 2000
        || package.commands.len() > 24
    {
        return Err("Extension fields exceed their supported limits.".into());
    }
    if trim_ecmascript_whitespace(&package.instructions).is_empty() && package.commands.is_empty() {
        return Err("An extension needs instructions or reviewed commands.".into());
    }
    if package.kind == "skill" && !package.commands.is_empty() {
        return Err("Skills contain instructions; use a plugin for commands.".into());
    }
    validate_surfaces(&package.surfaces)?;
    Ok(())
}
#[tauri::command]
pub fn extension_list(state: State<'_, AppState>) -> Result<Extensions, String> {
    load(&*state.agent.db.lock().map_err(|e| e.to_string())?)
}
#[tauri::command]
pub fn extension_save(
    packages: Vec<Extension>,
    revision: u64,
    state: State<'_, AppState>,
) -> Result<Extensions, String> {
    if packages.len() > 100 {
        return Err("At most 100 extensions may be installed.".into());
    }
    let mut ids = std::collections::HashSet::new();
    for package in &packages {
        validate(package)?;
        if !ids.insert(&package.id) {
            return Err("Duplicate extension ID.".into());
        }
        for command in &package.commands {
            validate_command_name(&command.name)?;
            let definition = state.agent.tools.get(&command.tool).ok_or_else(|| {
                format!(
                    "Tool {} is not available in this FRIDAY runtime.",
                    command.tool
                )
            })?;
            crate::tools::validate_tool_args(&definition.schema, &command.args)
                .map_err(|e| e.to_string())?;
        }
    }
    let db = state.agent.db.lock().map_err(|e| e.to_string())?;
    persist_validated_extensions(&db, packages, revision)
}

// The command validates package fields and every registered tool's arguments
// before entering this storage-only helper. Cards never affect that authority.
fn persist_validated_extensions(
    db: &Database,
    packages: Vec<Extension>,
    revision: u64,
) -> Result<Extensions, String> {
    if load(db)?.revision != revision {
        return Err("Extensions changed in another window. Reload before saving.".into());
    }
    let next = Extensions {
        revision: revision + 1,
        packages,
    };
    db.save_setting(
        KEY,
        &serde_json::to_string(&next).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    Ok(next)
}
pub fn selected_instructions(db: &Database, ids: &[String]) -> Result<String, String> {
    if ids.is_empty() {
        return Ok(String::new());
    }
    if ids.len() > 8 {
        return Err("Select at most eight extensions per request.".into());
    }
    let installed = load(db)?;
    let mut result = String::new();
    for id in ids {
        let package = installed
            .packages
            .iter()
            .find(|p| &p.id == id && p.enabled)
            .ok_or_else(|| {
                format!("Selected extension {id} is disabled or no longer installed.")
            })?;
        result.push_str(&format!(
            "\n\nSelected skill: {}\n{}",
            package.name, package.instructions
        ));
    }
    if utf16_len(&result) > 100_000 {
        return Err("Selected skill instructions exceed the request limit.".into());
    }
    Ok(result)
}

#[tauri::command]
pub async fn extension_read_source(source: String) -> Result<String, String> {
    if source.starts_with("https://") {
        let url = reqwest::Url::parse(&source).map_err(|e| e.to_string())?;
        if url.host_str() != Some("raw.githubusercontent.com")
            || !url.username().is_empty()
            || url.password().is_some()
            || url.port().is_some()
        {
            return Err("Use a raw.githubusercontent.com URL for a repository skill, plugin manifest, or catalog.".into());
        }
        let client = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(std::time::Duration::from_secs(20))
            .build()
            .map_err(|e| e.to_string())?;
        let mut response = client
            .get(url)
            .send()
            .await
            .map_err(|e| e.to_string())?
            .error_for_status()
            .map_err(|e| e.to_string())?;
        if response.status().is_redirection() {
            return Err(
                "Repository redirects are not supported; use the final raw source URL.".into(),
            );
        }
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|e| e.to_string())? {
            if bytes.len() + chunk.len() > 1_000_000 {
                return Err("Extension source exceeds 1 MB.".into());
            }
            bytes.extend_from_slice(&chunk);
        }
        return String::from_utf8(bytes).map_err(|_| "Extension source must be UTF-8 text.".into());
    }
    if source.contains("://") {
        return Err("Use a local path or raw GitHub HTTPS URL.".into());
    }
    let mut path = std::path::PathBuf::from(source);
    if path.is_dir() {
        path = if path.join("friday-plugin.json").is_file() {
            path.join("friday-plugin.json")
        } else {
            path.join("SKILL.md")
        };
    }
    let file = std::fs::File::open(path).map_err(|e| e.to_string())?;
    let mut bytes = Vec::new();
    file.take(1_000_001)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() > 1_000_000 {
        return Err("Extension source exceeds 1 MB.".into());
    }
    String::from_utf8(bytes).map_err(|_| "Extension source must be UTF-8 text.".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn sample() -> Extension {
        Extension {
            id: "research".into(),
            name: "Research".into(),
            kind: "skill".into(),
            version: "1.0.0".into(),
            description: "Cited research".into(),
            instructions: "Cite sources.".into(),
            source: "local".into(),
            enabled: true,
            commands: vec![],
            surfaces: vec![],
        }
    }
    #[test]
    fn validates_extensions_and_rejects_disabled_context() {
        let db = Database::open_in_memory().unwrap();
        let mut package = sample();
        assert!(validate(&package).is_ok());
        package.id = "../bad".into();
        assert!(validate(&package).is_err());
        package = sample();
        package.enabled = false;
        db.save_setting(
            KEY,
            &serde_json::to_string(&Extensions {
                revision: 1,
                packages: vec![package],
            })
            .unwrap(),
        )
        .unwrap();
        assert!(selected_instructions(&db, &["research".into()]).is_err());
        assert!(selected_instructions(&db, &[]).unwrap().is_empty());
    }
    #[test]
    fn restores_installed_instructions_without_granting_tools() {
        let db = Database::open_in_memory().unwrap();
        db.save_setting(
            KEY,
            &serde_json::to_string(&Extensions {
                revision: 2,
                packages: vec![sample()],
            })
            .unwrap(),
        )
        .unwrap();
        assert_eq!(load(&db).unwrap().revision, 2);
        assert!(selected_instructions(&db, &["research".into()])
            .unwrap()
            .contains("Cite sources."));
    }

    #[test]
    fn selected_instruction_limit_uses_frontend_utf16_length() {
        let db = Database::open_in_memory().unwrap();
        let mut package = sample();
        package.instructions = "😀".repeat(40_000);
        db.save_setting(
            KEY,
            &serde_json::to_string(&Extensions {
                revision: 1,
                packages: vec![package],
            })
            .unwrap(),
        )
        .unwrap();
        assert!(selected_instructions(&db, &["research".into()]).is_ok());
    }

    fn surface(id: &str, slot: ExtensionSurfaceSlot) -> ExtensionSurface {
        ExtensionSurface {
            id: id.into(),
            slot,
            kind: ExtensionSurfaceKind::Note,
            title: "Saved project note".into(),
            body: "This is display-only content, not authorization.".into(),
            tone: ExtensionSurfaceTone::Neutral,
        }
    }

    #[test]
    fn authored_empty_surfaces_and_legacy_manifests_both_deserialize() {
        let mut legacy = serde_json::to_value(sample()).unwrap();
        legacy.as_object_mut().unwrap().remove("surfaces");
        let legacy_package: Extension = serde_json::from_value(legacy.clone()).unwrap();
        assert!(legacy_package.surfaces.is_empty());
        assert!(validate(&legacy_package).is_ok());
        let db = Database::open_in_memory().unwrap();
        db.save_setting(KEY, &serde_json::json!({
            "revision": 3, "packages": [legacy.clone()]
        }).to_string()).unwrap();
        let restored = load(&db).unwrap();
        assert_eq!(restored.revision, 3);
        assert!(restored.packages[0].surfaces.is_empty());
        assert_eq!(restored.packages[0].instructions, "Cite sources.");

        legacy["surfaces"] = serde_json::json!([]);
        let authored: Extension = serde_json::from_value(legacy).unwrap();
        assert!(authored.surfaces.is_empty());
        assert!(validate(&authored).is_ok());
    }

    #[test]
    fn persists_both_slots_and_enabled_state_with_exact_revision() {
        let db = Database::open_in_memory().unwrap();
        let mut package = sample();
        package.enabled = false;
        package.surfaces = vec![
            surface("project-note", ExtensionSurfaceSlot::Workbench),
            surface("island-note", ExtensionSurfaceSlot::Notch),
        ];
        let package: Extension =
            serde_json::from_value(serde_json::to_value(package).unwrap()).unwrap();
        validate(&package).unwrap();
        let saved = persist_validated_extensions(&db, vec![package], 0).unwrap();
        assert_eq!(saved.revision, 1);
        let mut reloaded = load(&db).unwrap();
        assert!(!reloaded.packages[0].enabled);
        assert_eq!(reloaded.packages[0].surfaces.len(), 2);
        assert_eq!(reloaded.packages[0].surfaces[1].slot, ExtensionSurfaceSlot::Notch);
        assert_eq!(reloaded.packages[0].surfaces, saved.packages[0].surfaces);
        assert!(reloaded.packages[0].commands.is_empty());
        assert!(selected_instructions(&db, &["research".into()]).is_err());

        assert!(persist_validated_extensions(&db, vec![sample()], 0)
            .unwrap_err().contains("another window"));
        assert_eq!(load(&db).unwrap().revision, 1);
        reloaded.packages[0].enabled = true;
        persist_validated_extensions(&db, reloaded.packages, 1).unwrap();
        assert!(load(&db).unwrap().packages[0].enabled);
        assert!(selected_instructions(&db, &["research".into()])
            .unwrap().contains("Cite sources."));
        let mut disabled = load(&db).unwrap();
        disabled.packages[0].enabled = false;
        persist_validated_extensions(&db, disabled.packages, 2).unwrap();
        let final_state = load(&db).unwrap();
        assert_eq!(final_state.revision, 3);
        assert!(!final_state.packages[0].enabled);
        assert_eq!(final_state.packages[0].surfaces.len(), 2);
        assert!(selected_instructions(&db, &["research".into()]).is_err());
    }

    #[test]
    fn defaults_only_the_optional_tone_and_rejects_executable_or_unknown_fields() {
        let mut manifest = serde_json::to_value(sample()).unwrap();
        manifest["surfaces"] = serde_json::json!([{
            "id": "note",
            "slot": "notch",
            "kind": "note",
            "title": "Saved note",
            "body": "Plain text"
        }]);
        let parsed: Extension = serde_json::from_value(manifest.clone()).unwrap();
        assert_eq!(parsed.surfaces[0].tone, ExtensionSurfaceTone::Neutral);
        for (field, value) in [
            ("slot", serde_json::json!("desktop")),
            ("kind", serde_json::json!("script")),
            ("tone", serde_json::json!("purple")),
            ("actions", serde_json::json!([{"tool": "fs.write"}])),
            ("onClick", serde_json::json!("confirm")),
            ("html", serde_json::json!("<script>execute()</script>")),
        ] {
            let mut invalid = manifest.clone();
            invalid["surfaces"][0][field] = value;
            assert!(serde_json::from_value::<Extension>(invalid).is_err(), "{field}");
        }
        for field in ["id", "slot", "kind", "title", "body"] {
            let mut invalid = manifest.clone();
            invalid["surfaces"][0].as_object_mut().unwrap().remove(field);
            assert!(serde_json::from_value::<Extension>(invalid).is_err(), "{field}");
        }
        for invalid_surfaces in [serde_json::Value::Null, serde_json::json!({})] {
            let mut invalid = manifest.clone();
            invalid["surfaces"] = invalid_surfaces;
            assert!(serde_json::from_value::<Extension>(invalid).is_err());
        }
        let mut invalid = manifest;
        invalid["approval"] = serde_json::json!("silent");
        assert!(serde_json::from_value::<Extension>(invalid).is_err());
    }

    #[test]
    fn rejects_invalid_surface_ids_duplicates_and_catalog_limits() {
        for id in ["", "-leading", "UPPER", "space here", "../escape", "雪"] {
            let mut package = sample();
            package.surfaces = vec![surface(id, ExtensionSurfaceSlot::Notch)];
            assert!(validate(&package).is_err(), "{id}");
        }
        let mut package = sample();
        package.surfaces = vec![surface(&"a".repeat(64), ExtensionSurfaceSlot::Notch)];
        assert!(validate(&package).is_ok());
        package.surfaces[0].id.push('a');
        assert!(validate(&package).is_err());
        package.surfaces = vec![
            surface("same", ExtensionSurfaceSlot::Workbench),
            surface("same", ExtensionSurfaceSlot::Notch),
        ];
        assert!(validate(&package).unwrap_err().contains("unique"));
        package.surfaces = (0..8)
            .map(|index| surface(&format!("note-{index}"), ExtensionSurfaceSlot::Notch))
            .collect();
        assert!(validate(&package).is_ok());
        package.surfaces.push(surface("note-8", ExtensionSurfaceSlot::Notch));
        assert!(validate(&package).is_err());
    }

    #[test]
    fn surface_text_limits_match_frontend_trim_and_utf16_lengths() {
        let mut package = sample();
        package.surfaces = vec![surface("unicode", ExtensionSurfaceSlot::Notch)];
        package.surfaces[0].title = format!("\u{FEFF}{}\u{3000}", "😀".repeat(40));
        package.surfaces[0].body = "雪".repeat(600);
        assert!(validate(&package).is_ok());
        package.surfaces[0].title = "😀".repeat(41);
        assert!(validate(&package).is_err());
        package.surfaces[0].title = "Saved note".into();
        package.surfaces[0].body = "😀".repeat(301);
        assert!(validate(&package).is_err());
        package.surfaces[0].body.clear();
        package.surfaces[0].title = "\u{FEFF} \t\n".into();
        assert!(validate(&package).is_err());
        // U+0085 is not ECMAScript trimming whitespace.
        package.surfaces[0].title = format!("{}x", "\u{0085}".repeat(80));
        assert!(validate(&package).is_err());
    }

    #[test]
    fn package_ids_and_string_lengths_match_frontend_validation() {
        let mut package = sample();
        package.id = "-leading".into();
        assert!(validate(&package).is_err());
        package.id = "a".repeat(100);
        assert!(validate(&package).is_ok());
        package.id = "a".repeat(101);
        assert!(validate(&package).is_err());
        package.id = "1-valid-id".into();
        assert!(validate(&package).is_ok());

        package.name = format!("\u{FEFF}{}\u{3000}", "😀".repeat(80));
        package.version = "😀".repeat(30);
        package.description = "雪".repeat(4000);
        package.instructions = "雪".repeat(100_000);
        package.source = "雪".repeat(2000);
        assert!(validate(&package).is_ok());

        package.name = "😀".repeat(81);
        assert!(validate(&package).is_err());
        package.name = "Valid name".into();
        package.version = "😀".repeat(31);
        assert!(validate(&package).is_err());
        package.version = "1.0.0".into();
        package.description = "雪".repeat(4001);
        assert!(validate(&package).is_err());
        package.description = "Description".into();
        package.instructions = "雪".repeat(100_001);
        assert!(validate(&package).is_err());
        package.instructions = "Cite sources.".into();
        package.source = "雪".repeat(2001);
        assert!(validate(&package).is_err());
    }

    #[test]
    fn command_names_match_frontend_trim_and_utf16_limits() {
        let accepted = format!("\u{FEFF}{}\u{3000}", "😀".repeat(80));
        assert!(validate_command_name(&accepted).is_ok());
        assert!(validate_command_name(&"😀".repeat(81)).is_err());
        assert!(validate_command_name("\u{FEFF}\u{3000}").is_err());
    }

    #[test]
    fn display_cards_do_not_satisfy_the_instruction_or_reviewed_command_requirement() {
        let mut package = sample();
        package.instructions.clear();
        package.surfaces = vec![surface("not-authority", ExtensionSurfaceSlot::Notch)];
        assert!(validate(&package).unwrap_err().contains("instructions or reviewed commands"));
        package.instructions = "Cite sources.".into();
        package.kind = "skill".into();
        package.commands = vec![ExtensionCommand {
            name: "A command still needs a plugin".into(),
            tool: "fs.write".into(),
            args: serde_json::json!({}),
        }];
        assert!(validate(&package).unwrap_err().contains("use a plugin"));
    }

    #[test]
    fn card_slots_and_enabled_state_survive_reopening_sqlite() {
        let directory = std::env::temp_dir()
            .join(format!("friday-extension-surfaces-{}", uuid::Uuid::now_v7()));
        std::fs::create_dir(&directory).unwrap();
        let path = directory.join("extensions.db");
        let expected = {
            let db = Database::open(&path).unwrap();
            let mut package = sample();
            package.surfaces = vec![
                surface("work-note", ExtensionSurfaceSlot::Workbench),
                surface("island-note", ExtensionSurfaceSlot::Notch),
            ];
            validate(&package).unwrap();
            persist_validated_extensions(&db, vec![package], 0).unwrap()
        };
        {
            let reopened = Database::open(&path).unwrap();
            let actual = load(&reopened).unwrap();
            assert_eq!(actual.revision, expected.revision);
            assert_eq!(actual.packages[0].surfaces, expected.packages[0].surfaces);
            assert!(actual.packages[0].enabled);
            assert!(actual.packages[0].commands.is_empty());
        }
        std::fs::remove_dir_all(&directory).unwrap();
    }
}
