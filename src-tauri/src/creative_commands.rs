use crate::AppState;
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use tauri::State;

fn schema(conn: &Connection) -> Result<(), String> {
    conn.execute_batch("CREATE TABLE IF NOT EXISTS creative_documents(id TEXT PRIMARY KEY, revision INTEGER NOT NULL, data TEXT NOT NULL CHECK(json_valid(data))); CREATE TABLE IF NOT EXISTS creative_assets(document_id TEXT NOT NULL, asset_id TEXT NOT NULL, data BLOB NOT NULL, PRIMARY KEY(document_id,asset_id));").map_err(|e| e.to_string())
}
fn valid_id(id: &str) -> Result<(), String> {
    uuid::Uuid::parse_str(id)
        .map(|_| ())
        .map_err(|_| "Invalid creative identifier".into())
}

fn bounded_array<'a>(value: &'a Value, max: usize, label: &str) -> Result<&'a Vec<Value>, String> {
    value
        .as_array()
        .filter(|items| items.len() <= max)
        .ok_or_else(|| format!("Invalid or excessive {label}"))
}
fn identifiers(items: &[Value]) -> Result<HashSet<String>, String> {
    let mut ids = HashSet::new();
    for item in items {
        let id = item["id"].as_str().ok_or("Missing creative identifier")?;
        valid_id(id)?;
        if !ids.insert(id.to_owned()) {
            return Err("Duplicate creative identifiers".into());
        }
    }
    Ok(ids)
}
fn validate_document(document: &Value) -> Result<(), String> {
    let nodes = bounded_array(&document["graph"]["nodes"], 64, "nodes")?;
    let edges = bounded_array(&document["graph"]["edges"], 256, "connections")?;
    let objects = bounded_array(&document["scene"]["objects"], 128, "objects")?;
    let layers = bounded_array(&document["motion"]["layers"], 64, "layers")?;
    let assets = bounded_array(&document["assets"], 128, "assets")?;
    let sections = bounded_array(&document["web"]["sections"], 32, "website sections")?;
    let node_ids = identifiers(nodes)?;
    identifiers(edges)?;
    identifiers(objects)?;
    identifiers(layers)?;
    identifiers(sections)?;
    let asset_ids = identifiers(assets)?;
    if let Some(video) = document.get("video") {
        validate_video(video, assets)?;
    }
    let mut adjacent: HashMap<String, Vec<String>> = HashMap::new();
    let mut connections = HashSet::new();
    for edge in edges {
        let source = edge["source"].as_str().ok_or("Connection needs a source")?;
        let target = edge["target"].as_str().ok_or("Connection needs a target")?;
        if source == target
            || !node_ids.contains(source)
            || !node_ids.contains(target)
            || !connections.insert((source, target))
        {
            return Err("Invalid creative connection".into());
        }
        adjacent
            .entry(source.to_owned())
            .or_default()
            .push(target.to_owned());
    }
    fn visit(
        id: &str,
        adjacent: &HashMap<String, Vec<String>>,
        visiting: &mut HashSet<String>,
        visited: &mut HashSet<String>,
    ) -> Result<(), String> {
        if visiting.contains(id) {
            return Err("Creative workflow contains a cycle".into());
        }
        if visited.contains(id) {
            return Ok(());
        }
        visiting.insert(id.to_owned());
        if let Some(targets) = adjacent.get(id) {
            for target in targets {
                visit(target, adjacent, visiting, visited)?;
            }
        }
        visiting.remove(id);
        visited.insert(id.to_owned());
        Ok(())
    }
    let mut visiting = HashSet::new();
    let mut visited = HashSet::new();
    for id in &node_ids {
        visit(id, &adjacent, &mut visiting, &mut visited)?;
    }
    let duration = document["motion"]["duration"]
        .as_f64()
        .filter(|n| n.is_finite() && *n >= 1.0 && *n <= 120.0)
        .ok_or("Invalid sequence duration")?;
    for object in objects {
        if object["geometry"] == "imported"
            && !object["assetId"]
                .as_str()
                .is_some_and(|id| asset_ids.contains(id))
        {
            return Err("Imported object needs its asset".into());
        }
    }
    for layer in layers {
        let start = layer["start"]
            .as_f64()
            .filter(|n| n.is_finite() && *n >= 0.0)
            .ok_or("Invalid layer start")?;
        let end = layer["end"]
            .as_f64()
            .filter(|n| n.is_finite() && *n > start && *n <= duration)
            .ok_or("Invalid layer end")?;
        if ["image", "audio", "video"].contains(&layer["kind"].as_str().unwrap_or(""))
            && !layer["assetId"]
                .as_str()
                .is_some_and(|id| asset_ids.contains(id))
        {
            return Err("Media layer needs its asset".into());
        }
        let frames = bounded_array(&layer["keyframes"], 120, "keyframes")?;
        for frame in frames {
            if !frame["time"]
                .as_f64()
                .is_some_and(|time| time.is_finite() && time >= start && time <= end)
            {
                return Err("Keyframe outside layer timing".into());
            }
        }
    }
    for asset in assets {
        if asset["bytes"]
            .as_u64()
            .filter(|n| *n <= 32_000_000)
            .is_none()
        {
            return Err("Asset exceeds 32 MB".into());
        }
    }
    Ok(())
}

fn validate_video(video: &Value, assets: &[Value]) -> Result<(), String> {
    const LIMIT: u64 = 600 * 120_000;
    if video["version"] != 1
        || ![24, 30, 60].contains(&video["fps"].as_u64().unwrap_or(0))
        || ["width", "height"].iter().any(|field| {
            !video[*field]
                .as_u64()
                .is_some_and(|v| (240..=1920).contains(&v))
        })
    {
        return Err("Invalid video sequence settings".into());
    }
    let overlay = bounded_array(&video["tracks"]["overlay"], 16, "overlay tracks")?;
    let audio = bounded_array(&video["tracks"]["audio"], 16, "audio tracks")?;
    let main = &video["tracks"]["main"];
    if main["type"] != "video"
        || overlay
            .iter()
            .any(|t| !matches!(t["type"].as_str(), Some("video" | "text")))
        || audio.iter().any(|t| t["type"] != "audio")
    {
        return Err("Invalid video track type".into());
    }
    let tracks: Vec<Value> = std::iter::once(main.clone())
        .chain(overlay.iter().cloned())
        .chain(audio.iter().cloned())
        .collect();
    identifiers(&tracks)?;
    let mut clips = Vec::new();
    for track in tracks {
        let elements = bounded_array(&track["elements"], 64, "video clips")?;
        let mut spans = Vec::new();
        for clip in elements {
            let read_tick = |key: &str| {
                clip[key]
                    .as_u64()
                    .filter(|n| *n <= LIMIT)
                    .ok_or_else(|| format!("Invalid clip {key}"))
            };
            let start = read_tick("startTime")?;
            let duration = read_tick("duration")?;
            let trim_start = read_tick("trimStart")?;
            let trim_end = read_tick("trimEnd")?;
            if duration == 0 || start + duration > LIMIT {
                return Err("Video clip exceeds sequence limits".into());
            }
            let fade_tick = |key: &str, default: u64| -> Result<u64, String> {
                match clip["params"].get(key) {
                    Some(value) => value
                        .as_u64()
                        .filter(|n| *n <= LIMIT)
                        .ok_or_else(|| format!("Invalid clip {key}")),
                    None => Ok(default),
                }
            };
            let fade_in = fade_tick("fadeIn", 0)?;
            let fade_out = fade_tick("fadeOut", 0)?;
            let fade_start = fade_tick("fadeStart", 0)?;
            let span = trim_start + duration + trim_end;
            let fade_end = fade_tick("fadeEnd", span)?;
            if span > LIMIT
                || fade_in > 5 * 120_000
                || fade_out > 5 * 120_000
                || fade_end <= fade_start
                || fade_end > span
                || fade_in + fade_out > fade_end - fade_start
            {
                return Err("Fades must fit their source span without overlapping".into());
            }
            if let Some(source) = clip["sourceDuration"].as_u64() {
                if trim_start + duration + trim_end != source || source > LIMIT {
                    return Err("Video source trims do not match its duration".into());
                }
            }
            let kind = clip["type"].as_str().ok_or("Clip needs a type")?;
            let compatible = match track["type"].as_str() {
                Some("video") => matches!(kind, "video" | "image"),
                Some("text") => kind == "text",
                Some("audio") => kind == "audio",
                _ => false,
            };
            if !compatible {
                return Err("Clip does not match its track".into());
            }
            if kind != "text" {
                let asset = assets
                    .iter()
                    .find(|asset| asset["id"] == clip["mediaId"])
                    .ok_or("Video clip asset is missing")?;
                if !asset["mime"]
                    .as_str()
                    .is_some_and(|mime| mime.starts_with(&format!("{kind}/")))
                {
                    return Err("Video clip media type does not match".into());
                }
            }
            spans.push((start, start + duration));
            clips.push(clip.clone());
        }
        spans.sort_unstable();
        if spans.windows(2).any(|pair| pair[0].1 > pair[1].0) {
            return Err("Video clips on a track cannot overlap".into());
        }
    }
    if clips.len() > 64 {
        return Err("Video timeline exceeds 64 clips".into());
    }
    identifiers(&clips)?;
    Ok(())
}

pub fn save_document(
    conn: &Connection,
    document: Value,
    expected: Option<u64>,
) -> Result<Value, String> {
    schema(conn)?;
    let id = document["id"]
        .as_str()
        .ok_or("Document needs its identifier")?;
    valid_id(id)?;
    if document["version"].as_u64() != Some(1)
        || document["name"]
            .as_str()
            .filter(|s| !s.trim().is_empty() && s.len() <= 480)
            .is_none()
        || document.to_string().len() > 2_000_000
    {
        return Err("Invalid or oversized creative document".into());
    }
    for field in ["graph", "web", "scene", "motion"] {
        if !document[field].is_object() {
            return Err(format!("Missing creative {field}"));
        }
    }
    if !document["assets"].is_array() {
        return Err("Document needs an asset list".into());
    }
    validate_document(&document)?;
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    let current: Option<u64> = tx
        .query_row(
            "SELECT revision FROM creative_documents WHERE id=?1",
            params![id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    if current != expected {
        return Err("This document was changed elsewhere. Export your draft, then reopen the saved version.".into());
    }
    if current.is_some() {
        let raw: String = tx
            .query_row(
                "SELECT data FROM creative_documents WHERE id=?1",
                params![id],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;
        let prior: Value = serde_json::from_str(&raw).map_err(|e| e.to_string())?;
        if prior["projectId"] != document["projectId"] {
            return Err("Creative document project ownership cannot change".into());
        }
    } else {
        let count: u64 = tx
            .query_row("SELECT COUNT(*) FROM creative_documents", [], |r| r.get(0))
            .map_err(|e| e.to_string())?;
        if count >= 100 {
            return Err("Creative storage contains 100 projects; export an existing project before creating more".into());
        }
    }
    if let Some(project) = document["projectId"].as_str().filter(|p| !p.is_empty()) {
        let exists: bool = tx
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM workspace_records WHERE kind='project' AND id=?1)",
                params![project],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;
        if !exists {
            return Err("The originating project no longer exists".into());
        }
    }
    let mut next = document.clone();
    next["revision"] = Value::from(
        current
            .unwrap_or(0)
            .checked_add(1)
            .ok_or("Revision limit reached")?,
    );
    next["updatedAt"] = Value::from(chrono::Utc::now().to_rfc3339());
    for asset in document["assets"].as_array().ok_or("Missing assets")? {
        let asset_id = asset["id"].as_str().ok_or("Missing asset identifier")?;
        let size: Option<u64> = tx
            .query_row(
                "SELECT length(data) FROM creative_assets WHERE document_id=?1 AND asset_id=?2",
                params![id, asset_id],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?;
        if size != asset["bytes"].as_u64() {
            return Err("Creative asset is missing or damaged".into());
        }
    }
    tx.execute("INSERT INTO creative_documents(id,revision,data) VALUES(?1,?2,?3) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,data=excluded.data",params![id,next["revision"].as_u64(),next.to_string()]).map_err(|e|e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(next)
}
#[tauri::command]
pub fn creative_list(state: State<'_, AppState>) -> Result<Vec<Value>, String> {
    let db = state.agent.db.lock().map_err(|e| e.to_string())?;
    schema(&db.conn)?;
    let mut stmt = db
        .conn
        .prepare("SELECT data FROM creative_documents ORDER BY rowid DESC LIMIT 100")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| r.get::<_, String>(0))
        .map_err(|e| e.to_string())?;
    rows.map(|r| serde_json::from_str(&r.map_err(|e| e.to_string())?).map_err(|e| e.to_string()))
        .collect()
}
#[tauri::command]
pub fn creative_save(
    document: Value,
    expected: Option<u64>,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let db = state.agent.db.lock().map_err(|e| e.to_string())?;
    save_document(&db.conn, document, expected)
}
#[tauri::command]
pub fn creative_asset_put(
    document_id: String,
    asset_id: String,
    bytes: Vec<u8>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let db = state.agent.db.lock().map_err(|e| e.to_string())?;
    put_asset(&db.conn, &document_id, &asset_id, &bytes)
}
fn put_asset(
    conn: &Connection,
    document_id: &str,
    asset_id: &str,
    bytes: &[u8],
) -> Result<(), String> {
    valid_id(document_id)?;
    valid_id(asset_id)?;
    if bytes.len() > 32_000_000 {
        return Err("Asset exceeds 32 MB".into());
    }
    schema(conn)?;
    // UUID-only managed storage, separate from source folders and document JSON.
    let count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM creative_assets WHERE document_id=?1",
            params![document_id],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    if count >= 128 {
        return Err("A creative document can contain at most 128 assets".into());
    }
    conn.execute(
        "INSERT INTO creative_assets(document_id,asset_id,data) VALUES(?1,?2,?3)",
        params![document_id, asset_id, bytes],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}
#[tauri::command]
pub fn creative_asset_get(
    document_id: String,
    asset_id: String,
    state: State<'_, AppState>,
) -> Result<Vec<u8>, String> {
    valid_id(&document_id)?;
    valid_id(&asset_id)?;
    let db = state.agent.db.lock().map_err(|e| e.to_string())?;
    schema(&db.conn)?;
    db.conn
        .query_row(
            "SELECT data FROM creative_assets WHERE document_id=?1 AND asset_id=?2",
            params![document_id, asset_id],
            |r| r.get(0),
        )
        .map_err(|_| "Saved asset is unavailable".into())
}

#[tauri::command]
pub fn creative_asset_remove(
    document_id: String,
    asset_id: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let db = state.agent.db.lock().map_err(|e| e.to_string())?;
    remove_asset(&db.conn, &document_id, &asset_id)
}
fn remove_asset(conn: &Connection, document_id: &str, asset_id: &str) -> Result<(), String> {
    valid_id(document_id)?;
    valid_id(asset_id)?;
    schema(conn)?;
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    // Only exact unpublished import IDs may be removed. The caller owns draft
    // publication; native storage cannot inspect WebView recovery drafts. A raw
    // case-insensitive reference check also protects malformed brand-note JSON
    // and copies in other namespaces without assuming a particular record shape.
    let referenced: bool = tx
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM creative_documents WHERE instr(lower(data),lower(?1))>0 UNION ALL SELECT 1 FROM workspace_records WHERE instr(lower(data),lower(?1))>0)",
            params![asset_id],
            |row| row.get(0),
        )
        .map_err(|e| e.to_string())?;
    if referenced {
        return Err("This asset is referenced by saved work and cannot be removed".into());
    }
    tx.execute(
        "DELETE FROM creative_assets WHERE document_id=?1 AND asset_id=?2",
        params![document_id, asset_id],
    )
    .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn creative_document_save_conflicts_and_reopen() {
        let conn = Connection::open_in_memory().expect("database");
        conn.execute_batch("CREATE TABLE workspace_records(kind TEXT,id TEXT)")
            .expect("workspace");
        let value = fixture();
        let saved = save_document(&conn, value.clone(), None).expect("save");
        assert_eq!(saved["revision"], 1);
        assert!(save_document(&conn, value.clone(), None).is_err());
        assert!(save_document(&conn, value.clone(), Some(0)).is_err());
        let next = save_document(&conn, value, Some(1)).expect("save next");
        assert_eq!(next["revision"], 2);
        let raw: String = conn
            .query_row("SELECT data FROM creative_documents", [], |r| r.get(0))
            .expect("reopen");
        assert_eq!(
            serde_json::from_str::<Value>(&raw).expect("json")["name"],
            "Scene"
        );
    }
    #[test]
    fn creative_document_rejects_missing_project_and_bad_identity() {
        let conn = Connection::open_in_memory().expect("database");
        conn.execute_batch("CREATE TABLE workspace_records(kind TEXT,id TEXT)")
            .expect("workspace");
        let mut value = fixture();
        value["id"] = Value::from("../../outside");
        assert!(save_document(&conn, value.clone(), None).is_err());
        value["id"] = Value::from("550e8400-e29b-41d4-a716-446655440000");
        value["projectId"] = Value::from("deleted");
        assert!(save_document(&conn, value, None).is_err());
    }
    fn fixture() -> Value {
        serde_json::json!({"id":"550e8400-e29b-41d4-a716-446655440000","version":1,"name":"Scene","graph":{"nodes":[],"edges":[]},"web":{"sections":[]},"scene":{"objects":[]},"motion":{"duration":6,"layers":[]},"assets":[]})
    }
    fn asset_cleanup_database() -> Connection {
        let conn = Connection::open_in_memory().expect("database");
        schema(&conn).expect("creative schema");
        conn.execute_batch("CREATE TABLE workspace_records(kind TEXT,id TEXT,data TEXT)")
            .expect("workspace");
        conn
    }
    #[test]
    fn creative_document_cancelled_asset_cleanup_restores_capacity_and_exact_namespace() {
        let conn = asset_cleanup_database();
        let namespace = uuid::Uuid::new_v4().to_string();
        let other = uuid::Uuid::new_v4().to_string();
        let abandoned = uuid::Uuid::new_v4().to_string();
        for index in 0..128 {
            let id = if index == 0 {
                abandoned.clone()
            } else {
                uuid::Uuid::new_v4().to_string()
            };
            put_asset(&conn, &namespace, &id, &[1, 2, 3]).expect("fill physical storage");
        }
        let replacement = uuid::Uuid::new_v4().to_string();
        assert!(put_asset(&conn, &namespace, &replacement, &[5])
            .expect_err("physical quota enforced")
            .contains("128"));
        conn.execute(
            "INSERT INTO creative_assets VALUES(?1,?2,?3)",
            params![other, abandoned, vec![9_u8]],
        )
        .expect("other namespace");
        remove_asset(&conn, &namespace, &abandoned).expect("remove unpublished import");
        remove_asset(&conn, &namespace, &abandoned).expect("idempotent retry");
        let count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM creative_assets WHERE document_id=?1",
                params![namespace],
                |row| row.get(0),
            )
            .expect("count");
        assert_eq!(
            count, 127,
            "one cancelled upload must release one physical slot"
        );
        put_asset(&conn, &namespace, &replacement, &[5]).expect("new upload after cancellation");
        let original: Vec<u8> = conn
            .query_row(
                "SELECT data FROM creative_assets WHERE document_id=?1 AND asset_id=?2",
                params![other, abandoned],
                |row| row.get(0),
            )
            .expect("other asset intact");
        assert_eq!(original, vec![9]);
    }
    #[test]
    fn creative_document_asset_cleanup_preserves_saved_creative_and_brand_references() {
        let conn = asset_cleanup_database();
        let namespace = uuid::Uuid::new_v4().to_string();
        let asset = uuid::Uuid::new_v4().to_string();
        conn.execute(
            "INSERT INTO creative_assets VALUES(?1,?2,?3)",
            params![namespace, asset, vec![1_u8, 2, 3]],
        )
        .expect("asset");
        let mut document = fixture();
        document["id"] = Value::from(namespace.clone());
        document["assets"] = serde_json::json!([{"id":asset,"bytes":3}]);
        save_document(&conn, document, None).expect("saved creative reference");
        assert!(remove_asset(&conn, &namespace, &asset)
            .expect_err("creative protected")
            .contains("saved"));
        conn.execute("DELETE FROM creative_documents", [])
            .expect("remove test document");
        let brand = serde_json::json!({"board":{"assetNamespace":namespace,"logo":{"id":asset}}});
        let item = serde_json::json!({"description":brand.to_string()});
        conn.execute(
            "INSERT INTO workspace_records VALUES('item','brand-example',?1)",
            params![item.to_string()],
        )
        .expect("saved brand note");
        assert!(remove_asset(&conn, &namespace, &asset)
            .expect_err("brand protected")
            .contains("saved"));
        let original: Vec<u8> = conn
            .query_row("SELECT data FROM creative_assets", [], |row| row.get(0))
            .expect("bytes remain");
        assert_eq!(original, vec![1, 2, 3]);
    }
    #[test]
    fn creative_document_asset_cleanup_refuses_invalid_identity_and_corrupt_saved_references() {
        let conn = asset_cleanup_database();
        let namespace = uuid::Uuid::new_v4().to_string();
        let asset = uuid::Uuid::new_v4().to_string();
        conn.execute(
            "INSERT INTO creative_assets VALUES(?1,?2,?3)",
            params![namespace, asset, vec![4_u8]],
        )
        .expect("asset");
        assert!(remove_asset(&conn, "../../outside", &asset).is_err());
        assert!(remove_asset(&conn, &namespace, "not-an-asset").is_err());
        let damaged = serde_json::json!({"description":format!("{{damaged brand reference {}",asset.to_uppercase())});
        conn.execute(
            "INSERT INTO workspace_records VALUES('item','damaged',?1)",
            params![damaged.to_string()],
        )
        .expect("damaged nested brand JSON");
        assert!(remove_asset(&conn, &namespace, &asset)
            .expect_err("retain corrupt saved reference")
            .contains("saved"));
        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM creative_assets", [], |row| row.get(0))
            .expect("retained count");
        assert_eq!(count, 1);
    }
    #[test]
    fn creative_document_assets_cycles_and_ownership() {
        let conn = Connection::open_in_memory().expect("database");
        conn.execute_batch("CREATE TABLE workspace_records(kind TEXT,id TEXT);INSERT INTO workspace_records VALUES('project','one'),('project','two')").expect("workspace");
        let mut doc = fixture();
        doc["projectId"] = Value::from("one");
        save_document(&conn, doc.clone(), None).expect("save");
        doc["projectId"] = Value::from("two");
        assert!(save_document(&conn, doc.clone(), Some(1))
            .expect_err("ownership")
            .contains("ownership"));
        doc["projectId"] = Value::from("one");
        doc["assets"] =
            serde_json::json!([{"id":"550e8400-e29b-41d4-a716-446655440001","bytes":3}]);
        assert!(save_document(&conn, doc.clone(), Some(1))
            .expect_err("asset")
            .contains("missing"));
        conn.execute(
            "INSERT INTO creative_assets VALUES(?1,?2,?3)",
            params![
                doc["id"].as_str(),
                doc["assets"][0]["id"].as_str(),
                vec![1_u8, 2, 3]
            ],
        )
        .expect("media");
        save_document(&conn, doc.clone(), Some(1)).expect("asset save");
        let stored: Vec<u8> = conn
            .query_row("SELECT data FROM creative_assets", [], |r| r.get(0))
            .expect("asset reopen");
        assert_eq!(stored, vec![1, 2, 3]);
        doc["graph"] = serde_json::json!({"nodes":[{"id":"550e8400-e29b-41d4-a716-446655440002"},{"id":"550e8400-e29b-41d4-a716-446655440003"}],"edges":[{"id":"550e8400-e29b-41d4-a716-446655440004","source":"550e8400-e29b-41d4-a716-446655440002","target":"550e8400-e29b-41d4-a716-446655440003"},{"id":"550e8400-e29b-41d4-a716-446655440005","source":"550e8400-e29b-41d4-a716-446655440003","target":"550e8400-e29b-41d4-a716-446655440002"}]});
        assert!(save_document(&conn, doc, Some(2))
            .expect_err("cycle")
            .contains("cycle"));
    }

    #[test]
    fn creative_document_opencut_tracks_roundtrip_and_rejection() {
        let conn = Connection::open_in_memory().expect("database");
        conn.execute_batch("CREATE TABLE workspace_records(kind TEXT,id TEXT)")
            .expect("workspace");
        let mut doc = fixture();
        let track = "550e8400-e29b-41d4-a716-446655440010";
        let clip = "550e8400-e29b-41d4-a716-446655440011";
        doc["video"] = serde_json::json!({"version":1,"width":1280,"height":720,"fps":30,"tracks":{"main":{"id":track,"type":"video","elements":[]},"overlay":[{"id":"550e8400-e29b-41d4-a716-446655440012","type":"text","elements":[{"id":clip,"type":"text","startTime":0,"duration":120000,"trimStart":0,"trimEnd":0,"params":{"text":"Local title"}}]}],"audio":[]}});
        let saved = save_document(&conn, doc.clone(), None).expect("video save");
        assert_eq!(
            saved["video"]["tracks"]["overlay"][0]["elements"][0]["params"]["text"],
            "Local title"
        );
        doc["video"]["tracks"]["overlay"][0]["elements"][0]["sourceDuration"] = Value::from(140000);
        assert!(save_document(&conn, doc.clone(), Some(1))
            .expect_err("source span")
            .contains("trims"));
        doc["video"]["tracks"]["overlay"][0]["elements"][0]["sourceDuration"] = Value::from(120000);
        let mut duplicate = doc["video"]["tracks"]["overlay"][0]["elements"][0].clone();
        duplicate["id"] = Value::from("550e8400-e29b-41d4-a716-446655440013");
        doc["video"]["tracks"]["overlay"][0]["elements"]
            .as_array_mut()
            .expect("elements")
            .push(duplicate);
        assert!(save_document(&conn, doc, Some(1))
            .expect_err("overlap")
            .contains("overlap"));
    }
    #[test]
    fn creative_video_long_source_and_fades_roundtrip() {
        let conn = Connection::open_in_memory().expect("database");
        conn.execute_batch("CREATE TABLE workspace_records(kind TEXT,id TEXT)")
            .expect("workspace");
        let mut doc = fixture();
        let ticks = 120_000_u64;
        doc["video"] = serde_json::json!({"version":1,"width":320,"height":240,"fps":24,"tracks":{"main":{"id":"550e8400-e29b-41d4-a716-446655440010","type":"video","elements":[]},"overlay":[{"id":"550e8400-e29b-41d4-a716-446655440012","type":"text","elements":[{"id":"550e8400-e29b-41d4-a716-446655440011","type":"text","startTime":590*ticks,"duration":10*ticks,"trimStart":590*ticks,"trimEnd":0,"params":{"text":"Late title","fadeIn":2*ticks,"fadeOut":5*ticks,"fadeStart":0,"fadeEnd":600*ticks}}]}],"audio":[]}});
        let saved = save_document(&conn, doc.clone(), None).expect("long video save");
        assert_eq!(
            saved["video"]["tracks"]["overlay"][0]["elements"][0]["params"]["fadeEnd"],
            600 * ticks
        );
        let mut invalid = doc.clone();
        invalid["video"]["tracks"]["overlay"][0]["elements"][0]["startTime"] =
            Value::from(591 * ticks);
        assert!(save_document(&conn, invalid, Some(1))
            .expect_err("duration bound")
            .contains("limits"));
        let mut invalid = doc.clone();
        invalid["video"]["tracks"]["overlay"][0]["elements"][0]["params"]["fadeIn"] =
            Value::from(6 * ticks);
        assert!(save_document(&conn, invalid, Some(1))
            .expect_err("fade duration")
            .contains("Fades"));
        let mut invalid = doc.clone();
        invalid["video"]["tracks"]["overlay"][0]["elements"][0]["params"]["fadeStart"] =
            Value::from(598 * ticks);
        assert!(save_document(&conn, invalid, Some(1))
            .expect_err("fade overlap")
            .contains("Fades"));
        let mut invalid = doc.clone();
        invalid["video"]["tracks"]["overlay"][0]["elements"][0]["params"]["fadeOut"] =
            Value::from("bad");
        assert!(save_document(&conn, invalid, Some(1)).is_err());
        save_document(&conn, doc, Some(1)).expect("valid retained after refusals");
    }
}
