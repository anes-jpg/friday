//! Bounded, read-only project evidence search. No persistent index or remote embeddings.
use crate::{memory::db::Database, AppState};
use cap_std::fs::Dir;
use rusqlite::OptionalExtension;
use serde::Serialize;
use serde_json::Value;
use std::{
    collections::{HashMap, HashSet},
    io::Read,
    path::{Component, Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex, OnceLock,
    },
    time::{Duration, Instant},
};

const MAX_FILE: usize = 256 * 1024;
const MAX_BYTES: usize = 20 * 1024 * 1024;
const MAX_FILES: usize = 1_000;
const MAX_ENTRIES: usize = 10_000;
const MAX_RESULTS: usize = 40;
static REQUESTS: OnceLock<Mutex<HashMap<String, Arc<AtomicBool>>>> = OnceLock::new();

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Evidence {
    pub source_id: String,
    pub kind: String,
    pub title: String,
    pub path: Option<String>,
    pub url: Option<String>,
    pub line: usize,
    pub excerpt: String,
    pub score: usize,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResponse {
    pub request_id: String,
    pub project_id: String,
    pub root: String,
    pub results: Vec<Evidence>,
    pub files_scanned: usize,
    pub sources_scanned: usize,
    pub skipped: usize,
    pub truncated: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceText {
    pub path: String,
    pub content: String,
}

struct SearchInput {
    root: String,
    sources: Vec<(String, Value)>,
    truncated: bool,
}

struct RequestGuard(String);
impl Drop for RequestGuard {
    fn drop(&mut self) {
        if let Ok(mut requests) = REQUESTS.get_or_init(Default::default).lock() {
            requests.remove(&self.0);
        }
    }
}

fn validate_request_id(id: &str) -> Result<(), String> {
    if id.is_empty()
        || id.len() > 100
        || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
    {
        return Err("Invalid knowledge search request".into());
    }
    Ok(())
}

fn query_terms(query: &str) -> Result<Vec<String>, String> {
    if query.len() > 512 {
        return Err("Keep the search under 512 bytes".into());
    }
    let mut seen = HashSet::new();
    let terms: Vec<String> = query
        .split(|c: char| !c.is_alphanumeric() && c != '_')
        .filter(|part| part.chars().count() >= 2)
        .map(str::to_lowercase)
        .filter(|part| seen.insert(part.clone()))
        .take(16)
        .collect();
    if terms.is_empty() {
        return Err("Enter at least two letters or digits to search".into());
    }
    Ok(terms)
}

fn load_input(db: &Database, project_id: &str, expected_root: &str) -> Result<SearchInput, String> {
    let raw: Option<String> = db
        .conn
        .query_row(
            "SELECT data FROM workspace_records WHERE kind='project' AND id=?1",
            [project_id],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    let project: Value = serde_json::from_str(&raw.ok_or("The project no longer exists")?)
        .map_err(|e| e.to_string())?;
    let root = project["rootPath"].as_str().unwrap_or("").to_string();
    if root != expected_root {
        return Err("The project folder changed. Search again from the updated project.".into());
    }
    let mut statement = db.conn.prepare(
        "SELECT kind,data FROM workspace_records WHERE project_id=?1 AND (kind='capture' OR (kind='item' AND json_extract(data,'$.type')='note')) ORDER BY updated_at DESC,id LIMIT 2001",
    ).map_err(|e| e.to_string())?;
    let rows = statement
        .query_map([project_id], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })
        .map_err(|e| e.to_string())?;
    let mut sources = Vec::new();
    let mut bytes = 0;
    let mut truncated = false;
    for row in rows {
        let (kind, raw) = row.map_err(|e| e.to_string())?;
        bytes += raw.len();
        if sources.len() >= 2000 || bytes > MAX_BYTES {
            truncated = true;
            break;
        }
        let value: Value = serde_json::from_str(&raw).map_err(|e| e.to_string())?;
        if kind == "capture" || value["type"] == "note" {
            sources.push((kind, value));
        }
    }
    Ok(SearchInput {
        root,
        sources,
        truncated,
    })
}

fn allowed_directory(name: &str) -> bool {
    !name.starts_with('.')
        && ![
            "node_modules",
            "target",
            "dist",
            "build",
            "vendor",
            "resources",
            "scratch",
            "scratch_extracted",
            "coverage",
            "__pycache__",
            "venv",
            "env",
            "secrets",
            "credentials",
            "private",
            "logs",
        ]
        .contains(&name.to_ascii_lowercase().as_str())
}

fn allowed_file(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    if lower.starts_with('.')
        || lower.contains("secret")
        || lower.contains("credential")
        || lower.contains("password")
        || lower.contains("token")
        || lower.ends_with(".lock")
        || lower.ends_with("-lock.json")
        || lower.ends_with("-lock.yaml")
        || lower.contains(".min.")
        || lower.contains("private-key")
        || lower.contains("private_key")
    {
        return false;
    }
    if ["dockerfile", "makefile", "license"].contains(&lower.as_str()) {
        return true;
    }
    let extension = lower.rsplit('.').next().unwrap_or("");
    [
        "txt", "md", "markdown", "rst", "json", "csv", "tsv", "diff", "patch", "ts", "tsx", "js",
        "jsx", "mjs", "cjs", "rs", "py", "html", "css", "scss", "sql", "yaml", "yml", "toml",
        "xml", "sh", "ps1", "c", "cpp", "h", "hpp", "java", "kt", "go", "rb", "vue", "svelte",
    ]
    .contains(&extension)
}

fn safe_relative(path: &Path) -> bool {
    let parts: Vec<_> = path.components().collect();
    if parts.is_empty() || parts.len() > 9 {
        return false;
    }
    for (index, part) in parts.iter().enumerate() {
        let Component::Normal(name) = part else {
            return false;
        };
        let Some(name) = name.to_str() else {
            return false;
        };
        if name.contains(':')
            || if index + 1 == parts.len() {
                !allowed_file(name)
            } else {
                !allowed_directory(name)
            }
        {
            return false;
        }
    }
    true
}

fn open_root(raw: &str) -> Result<(PathBuf, Dir), String> {
    let root = Path::new(raw);
    if !root.is_absolute() {
        return Err("Attach an existing absolute project folder".into());
    }
    let canonical = root
        .canonicalize()
        .map_err(|_| "The project folder could not be opened")?;
    let directory = Dir::open_ambient_dir(&canonical, cap_std::ambient_authority())
        .map_err(|_| "The project folder could not be opened")?;
    Ok((canonical, directory))
}

fn is_link(metadata: &cap_std::fs::Metadata) -> bool {
    if metadata.file_type().is_symlink() {
        return true;
    }
    #[cfg(windows)]
    {
        use cap_std::fs::MetadataExt;
        // Reparse points include junctions as well as ordinary symbolic links.
        if metadata.file_attributes() & 0x400 != 0 {
            return true;
        }
    }
    false
}

fn read_relative(root: &Dir, path: &Path) -> Result<String, String> {
    if !safe_relative(path) {
        return Err("This file is outside the searchable project scope".into());
    }
    let mut prefix = PathBuf::new();
    for part in path.components() {
        prefix.push(part);
        let metadata = root
            .symlink_metadata(&prefix)
            .map_err(|_| "The source is no longer available")?;
        if is_link(&metadata) {
            return Err("Linked files and folders are excluded from project knowledge".into());
        }
    }
    // Capability-relative open also prevents a path-change race escaping the root.
    let file = root
        .open(path)
        .map_err(|_| "The source could not be opened inside this project")?;
    let metadata = file
        .metadata()
        .map_err(|_| "The source metadata could not be read")?;
    if !metadata.is_file() || metadata.len() > MAX_FILE as u64 {
        return Err("Search supports text files up to 256 KB".into());
    }
    let mut bytes = Vec::new();
    file.take((MAX_FILE + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|_| "The source could not be read")?;
    if bytes.len() > MAX_FILE || bytes.contains(&0) {
        return Err("This source is too large or contains binary data".into());
    }
    String::from_utf8(bytes).map_err(|_| "This source is not UTF-8 text".into())
}

fn match_excerpt(title: &str, text: &str, terms: &[String]) -> Option<(usize, String, usize)> {
    let title_lower = title.to_lowercase();
    let lower = text.to_lowercase();
    let matched = terms
        .iter()
        .filter(|term| title_lower.contains(term.as_str()) || lower.contains(term.as_str()))
        .count();
    if matched == 0 {
        return None;
    }
    let title_hits = terms
        .iter()
        .filter(|term| title_lower.contains(term.as_str()))
        .count();
    let lines: Vec<&str> = text.lines().collect();
    let (index, _) = lines
        .iter()
        .enumerate()
        .map(|(i, line)| {
            let lower = line.to_lowercase();
            (
                i,
                terms
                    .iter()
                    .filter(|term| lower.contains(term.as_str()))
                    .count(),
            )
        })
        .max_by(|left, right| left.1.cmp(&right.1).then_with(|| right.0.cmp(&left.0)))
        .unwrap_or((0, 0));
    let start = index.saturating_sub(1);
    let excerpt: String = lines
        .iter()
        .skip(start)
        .take(4)
        .copied()
        .collect::<Vec<_>>()
        .join("\n")
        .chars()
        .take(800)
        .collect();
    Some((
        start + 1,
        excerpt,
        matched * 100 + title_hits * 20 + usize::from(matched == terms.len()) * 100,
    ))
}

fn add_result(results: &mut Vec<Evidence>, result: Evidence) {
    results.push(result);
    results.sort_by(|a, b| {
        b.score
            .cmp(&a.score)
            .then_with(|| a.source_id.cmp(&b.source_id))
    });
    results.truncate(MAX_RESULTS);
}

fn search(
    input: SearchInput,
    project_id: String,
    request_id: String,
    query: &str,
    include_files: bool,
    cancelled: &AtomicBool,
) -> Result<SearchResponse, String> {
    let terms = query_terms(query)?;
    let mut response = SearchResponse {
        request_id,
        project_id,
        root: input.root.clone(),
        results: vec![],
        files_scanned: 0,
        sources_scanned: 0,
        skipped: 0,
        truncated: input.truncated,
    };
    let started = Instant::now();
    for (kind, value) in input.sources {
        if cancelled.load(Ordering::Acquire) {
            return Err("Knowledge search cancelled".into());
        }
        response.sources_scanned += 1;
        let text = value[if kind == "capture" {
            "text"
        } else {
            "description"
        }]
        .as_str()
        .unwrap_or("");
        let title = value["title"].as_str().unwrap_or("Saved source");
        if let Some((line, excerpt, score)) = match_excerpt(title, text, &terms) {
            add_result(
                &mut response.results,
                Evidence {
                    source_id: format!(
                        "{}:{}",
                        if kind == "capture" { "capture" } else { "note" },
                        value["id"].as_str().unwrap_or("")
                    ),
                    kind: if kind == "capture" { "capture" } else { "note" }.into(),
                    title: title.into(),
                    path: None,
                    url: value["url"].as_str().map(str::to_string),
                    line,
                    excerpt,
                    score,
                },
            );
        }
    }
    if !include_files || input.root.is_empty() {
        return Ok(response);
    }
    let (_, root) = open_root(&input.root)?;
    let mut pending = vec![(PathBuf::new(), 0usize)];
    let mut entries_seen = 0;
    let mut bytes_read = 0;
    while let Some((directory, depth)) = pending.pop() {
        if cancelled.load(Ordering::Acquire) {
            return Err("Knowledge search cancelled".into());
        }
        if started.elapsed() > Duration::from_secs(4) {
            response.truncated = true;
            break;
        }
        let entries = match if directory.as_os_str().is_empty() {
            root.entries()
        } else {
            root.read_dir(&directory)
        } {
            Ok(entries) => entries,
            Err(_) => {
                response.skipped += 1;
                continue;
            }
        };
        for entry in entries {
            if cancelled.load(Ordering::Acquire) {
                return Err("Knowledge search cancelled".into());
            }
            entries_seen += 1;
            if entries_seen > MAX_ENTRIES
                || response.files_scanned >= MAX_FILES
                || bytes_read >= MAX_BYTES
                || started.elapsed() > Duration::from_secs(4)
            {
                response.truncated = true;
                return Ok(response);
            }
            let entry = match entry {
                Ok(entry) => entry,
                Err(_) => {
                    response.skipped += 1;
                    continue;
                }
            };
            let name = entry.file_name();
            let Some(name_text) = name.to_str() else {
                response.skipped += 1;
                continue;
            };
            let path = directory.join(&name);
            let metadata = match root.symlink_metadata(&path) {
                Ok(metadata) => metadata,
                Err(_) => {
                    response.skipped += 1;
                    continue;
                }
            };
            if is_link(&metadata) {
                response.skipped += 1;
                continue;
            }
            if metadata.is_dir() {
                if allowed_directory(name_text) && depth < 8 {
                    pending.push((path, depth + 1));
                } else {
                    response.skipped += 1;
                    if depth >= 8 {
                        response.truncated = true;
                    }
                }
                continue;
            }
            if !metadata.is_file() || !allowed_file(name_text) || metadata.len() > MAX_FILE as u64 {
                response.skipped += 1;
                continue;
            }
            let text = match read_relative(&root, &path) {
                Ok(text) => text,
                Err(_) => {
                    response.skipped += 1;
                    continue;
                }
            };
            bytes_read += text.len();
            response.files_scanned += 1;
            let relative = path.to_string_lossy().replace('\\', "/");
            if let Some((line, excerpt, score)) = match_excerpt(&relative, &text, &terms) {
                add_result(
                    &mut response.results,
                    Evidence {
                        source_id: format!("file:{relative}"),
                        kind: "file".into(),
                        title: relative.clone(),
                        path: Some(relative),
                        url: None,
                        line,
                        excerpt,
                        score,
                    },
                );
            }
        }
    }
    Ok(response)
}

#[tauri::command]
pub async fn project_knowledge_search(
    project_id: String,
    expected_root: String,
    query: String,
    request_id: String,
    include_files: bool,
    state: tauri::State<'_, AppState>,
) -> Result<SearchResponse, String> {
    validate_request_id(&request_id)?;
    query_terms(&query)?;
    let flag = Arc::new(AtomicBool::new(false));
    {
        let mut requests = REQUESTS
            .get_or_init(Default::default)
            .lock()
            .map_err(|e| e.to_string())?;
        if requests.contains_key(&request_id) {
            return Err("This search is already running".into());
        }
        if requests.len() >= 4 {
            return Err("Wait for another knowledge search to finish".into());
        }
        requests.insert(request_id.clone(), flag.clone());
    }
    let guard = RequestGuard(request_id.clone());
    let database = state.agent.db.clone();
    tokio::task::spawn_blocking(move || {
        let _guard = guard;
        let input = {
            let db = database.lock().map_err(|e| e.to_string())?;
            load_input(&db, &project_id, &expected_root)?
        };
        let response = search(
            input,
            project_id.clone(),
            request_id,
            &query,
            include_files,
            &flag,
        )?;
        // Changing/deleting the project during a search invalidates its result.
        {
            let db = database.lock().map_err(|e| e.to_string())?;
            load_input(&db, &project_id, &expected_root)?;
        }
        if flag.load(Ordering::Acquire) {
            return Err("Knowledge search cancelled".into());
        }
        Ok(response)
    })
    .await
    .map_err(|_| "Knowledge search stopped unexpectedly".to_string())?
}

#[tauri::command]
pub fn project_knowledge_cancel(request_id: String) -> Result<(), String> {
    validate_request_id(&request_id)?;
    if let Some(flag) = REQUESTS
        .get_or_init(Default::default)
        .lock()
        .map_err(|e| e.to_string())?
        .get(&request_id)
    {
        flag.store(true, Ordering::Release);
    }
    Ok(())
}

#[tauri::command]
pub async fn project_knowledge_read(
    project_id: String,
    expected_root: String,
    path: String,
    state: tauri::State<'_, AppState>,
) -> Result<SourceText, String> {
    let database = state.agent.db.clone();
    tokio::task::spawn_blocking(move || {
        {
            let db = database.lock().map_err(|e| e.to_string())?;
            load_input(&db, &project_id, &expected_root)?;
        }
        let (canonical, root) = open_root(&expected_root)?;
        let content = read_relative(&root, Path::new(&path))?;
        {
            let db = database.lock().map_err(|e| e.to_string())?;
            load_input(&db, &project_id, &expected_root)?;
        }
        Ok(SourceText {
            path: canonical.join(path).to_string_lossy().to_string(),
            content,
        })
    })
    .await
    .map_err(|_| "Source read stopped unexpectedly".to_string())?
}

/// Agent calls use the owning run's project, never mutable UI selection.
pub async fn search_for_run(query: &str) -> Result<Value, String> {
    let context = crate::agent::runs::current()
        .ok_or("Knowledge search requires an owned project request")?;
    context.check()?;
    let project = context
        .project
        .as_ref()
        .ok_or("Select a project before searching its knowledge")?;
    let project_id = project["id"]
        .as_str()
        .ok_or("The project has no ID")?
        .to_string();
    let expected_root = project["rootPath"].as_str().unwrap_or("").to_string();
    query_terms(query)?;
    let query = query.to_string();
    let database = context.db.clone();
    let flag = Arc::new(AtomicBool::new(false));
    let search_flag = flag.clone();
    let task = tokio::task::spawn_blocking(move || {
        let input = {
            let db = database.lock().map_err(|e| e.to_string())?;
            load_input(&db, &project_id, &expected_root)?
        };
        let result = search(
            input,
            project_id.clone(),
            uuid::Uuid::now_v7().to_string(),
            &query,
            true,
            &search_flag,
        )?;
        {
            let db = database.lock().map_err(|e| e.to_string())?;
            load_input(&db, &project_id, &expected_root)?;
        }
        serde_json::to_value(result).map_err(|e| e.to_string())
    });
    tokio::select! {
        result = task => { context.check()?; result.map_err(|_| "Knowledge search stopped unexpectedly".to_string())? }
        _ = context.cancel_signal.notified() => { flag.store(true, Ordering::Release); Err("Knowledge search cancelled".into()) }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(windows)]
    use std::os::windows::process::CommandExt;

    fn fixture() -> PathBuf {
        let path = std::env::temp_dir().join(format!("friday-knowledge-{}", uuid::Uuid::now_v7()));
        std::fs::create_dir_all(&path).expect("scratch folder");
        path
    }
    fn input(root: &Path) -> SearchInput {
        SearchInput {
            root: root.to_string_lossy().to_string(),
            sources: vec![],
            truncated: false,
        }
    }

    #[test]
    fn project_knowledge_ranks_coverage_and_provides_exact_lines() {
        let terms = query_terms("Lagos launch").expect("query");
        let one = match_excerpt("Other", "We launch soon", &terms).expect("partial");
        let both = match_excerpt("Lagos launch", "Heading\n\nLaunch in Lagos.\nDone.", &terms)
            .expect("all");
        assert!(both.2 > one.2);
        assert_eq!(both.0, 2);
        assert!(both.1.contains("Launch in Lagos."));
        assert!(query_terms("a !").is_err());
    }

    #[test]
    fn project_knowledge_excludes_secrets_builds_binary_and_large_files() {
        let root = fixture();
        std::fs::create_dir(root.join("node_modules")).expect("folder");
        std::fs::write(root.join("notes.md"), "Launch in Lagos").expect("note");
        std::fs::write(root.join(".env"), "Lagos").expect("secret");
        std::fs::write(root.join("credentials.json"), "Lagos").expect("secret");
        std::fs::write(root.join("node_modules/dependency.md"), "Lagos").expect("dependency");
        std::fs::write(root.join("binary.txt"), b"Lagos\0").expect("binary");
        std::fs::write(root.join("large.txt"), vec![b'a'; MAX_FILE + 1]).expect("large");
        let result = search(
            input(&root),
            "p".into(),
            "r".into(),
            "Lagos",
            true,
            &AtomicBool::new(false),
        )
        .expect("search");
        assert_eq!(result.results.len(), 1);
        assert_eq!(result.results[0].path.as_deref(), Some("notes.md"));
        assert!(result.skipped >= 5);
        std::fs::remove_dir_all(root).expect("remove scratch");
    }

    #[test]
    fn project_knowledge_rejects_escape_reads_and_cancelled_searches() {
        for path in [
            "../outside.md",
            "/outside.md",
            "C:\\outside.md",
            "notes.txt:secret",
            ".env",
            "secrets/note.md",
            "docs/../../outside.md",
        ] {
            assert!(!safe_relative(Path::new(path)), "{path}");
        }
        assert!(safe_relative(Path::new("docs/launch.md")));
        let root = fixture();
        assert!(search(
            input(&root),
            "p".into(),
            "r".into(),
            "Lagos",
            true,
            &AtomicBool::new(true)
        )
        .is_err());
        std::fs::remove_dir_all(root).expect("remove scratch");
    }

    #[test]
    fn project_knowledge_reads_saved_sources_without_a_folder() {
        let input = SearchInput {
            root: String::new(),
            sources: vec![(
                "item".into(),
                serde_json::json!({"id":"n","title":"Decision","description":"We chose Lagos"}),
            )],
            truncated: false,
        };
        let result = search(
            input,
            "p".into(),
            "r".into(),
            "Lagos",
            false,
            &AtomicBool::new(false),
        )
        .expect("notes");
        assert_eq!(result.results[0].source_id, "note:n");
        assert_eq!(result.files_scanned, 0);
    }

    #[test]
    fn project_knowledge_keeps_saved_project_scope_and_rejects_changed_roots() {
        let db = Database::open_in_memory().expect("database");
        db.workspace_save(
            "project",
            &serde_json::json!({"id":"one","name":"One","rootPath":"C:/one"}),
        )
        .expect("project");
        db.workspace_save("project", &serde_json::json!({"id":"two","name":"Two"}))
            .expect("project");
        for (id, project) in [("first", "one"), ("second", "two")] {
            db.workspace_save("item", &serde_json::json!({"id":id,"projectId":project,"type":"note","status":"todo","title":"Lagos","description":"Launch decision"})).expect("note");
        }
        let source = load_input(&db, "one", "C:/one").expect("source");
        assert_eq!(source.sources.len(), 1);
        assert_eq!(source.sources[0].1["id"], "first");
        assert!(load_input(&db, "one", "C:/other").is_err());
        assert!(load_input(&db, "deleted", "").is_err());
    }

    #[cfg(windows)]
    #[test]
    fn project_knowledge_skips_directory_junctions() {
        let root = fixture();
        let outside = fixture();
        std::fs::write(outside.join("outside.md"), "Lagos").expect("outside note");
        // Junction creation can require filesystem privileges in restricted runners.
        let status = std::process::Command::new("cmd.exe")
            .args(["/c", "mklink", "/J"])
            .arg(root.join("linked"))
            .arg(&outside)
            .creation_flags(0x08000000)
            .status()
            .expect("junction command");
        assert!(
            status.success(),
            "junction fixture must actually be created"
        );
        let result = search(
            input(&root),
            "p".into(),
            "r".into(),
            "Lagos",
            true,
            &AtomicBool::new(false),
        )
        .expect("search");
        assert!(result.results.is_empty());
        let (_, directory) = open_root(root.to_str().expect("path")).expect("root");
        assert!(read_relative(&directory, Path::new("linked/outside.md")).is_err());
        drop(directory);
        std::fs::remove_dir(root.join("linked")).expect("unlink junction");
        std::fs::remove_dir_all(root).expect("remove scratch");
        std::fs::remove_dir_all(outside).expect("remove outside scratch");
    }
}
