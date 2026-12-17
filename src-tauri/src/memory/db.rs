use rusqlite::{params, Connection, Result};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct DbThread {
    pub id: String,
    pub title: String,
    pub created_at: i64,
    pub updated_at: i64,
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub message_count: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct DbMessage {
    pub id: String,
    pub thread_id: String,
    pub role: String,
    pub say: Option<String>,
    pub show: Option<String>,
    pub latency_ms: Option<i64>,
    pub created_at: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct DbFact {
    pub id: String,
    pub content: String,
    pub confidence: f32,
    pub source_message_id: Option<String>,
    pub created_at: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct DbEpisodicEvent {
    pub id: String,
    pub app_name: String,
    pub window_title: String,
    pub file_path: Option<String>,
    pub git_branch: Option<String>,
    pub summary: String,
    pub created_at: i64,
    pub duration_secs: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct DbAuditEntry {
    pub id: String,
    pub tool_name: String,
    pub args_hash: String,
    pub tier: String,
    pub decision: String,
    pub duration_ms: i64,
    pub created_at: i64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct DbAutomation {
    pub id: String,
    pub name: String,
    pub trigger_type: String,
    pub trigger_expr: String,
    pub action_tool: String,
    pub action_args: String,
    pub enabled: bool,
    pub last_run: Option<i64>,
    pub next_run: Option<i64>,
    #[serde(default)]
    pub last_result: Option<String>,
    #[serde(default = "utc_timezone")]
    pub timezone: String,
    #[serde(default)]
    pub schedule: Option<serde_json::Value>,
    #[serde(default = "initial_automation_revision")]
    pub revision: i64,
    /// Retained admission identity even after summary fields return to identical values.
    #[serde(default)]
    pub last_attempt_id: Option<String>,
}

fn initial_automation_revision() -> i64 {
    1
}

fn utc_timezone() -> String {
    "UTC".into()
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct DbSkill {
    pub id: String,
    pub name: String,
    pub version: String,
    pub description: String,
    pub permissions: Vec<String>,
    pub enabled: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct DbSemanticCacheEntry {
    pub id: String,
    pub query_hash: String,
    pub prompt: String,
    pub say: String,
    pub show: String,
    pub tool_name: Option<String>,
    pub hit_count: i64,
    pub created_at: i64,
    pub last_accessed_at: i64,
}

pub struct Database {
    pub(crate) conn: Connection,
}

impl Database {
    pub fn open<P: AsRef<Path>>(path: P) -> Result<Self> {
        let conn = Connection::open(&path)?;
        let _ = conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;
             PRAGMA temp_store = MEMORY;
             PRAGMA cache_size = -64000;
             PRAGMA mmap_size = 268435456;
             PRAGMA busy_timeout = 5000;
             PRAGMA foreign_keys = ON;",
        );
        let db = Self { conn };
        db.backup_before_workspace_migration(path.as_ref())?;
        db.init_schema()?;
        db.init_workspace_schema()?;
        db.init_dsh_session_schema()?;
        db.init_dsh_message_schema()?;
        db.init_dsh_work_link_schema()?;
        db.init_run_schema()?;
        db.init_schedule_schema()?;
        db.init_harness_schedule_schema().map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
        db.recover_harness_schedule_runs(&uuid::Uuid::now_v7().to_string(), chrono::Utc::now().timestamp_millis())
            .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
        db.init_place_cache()?;
        db.recover_unfinished_runs()?;
        db.migrate_model_credentials()?;
        db.seed_defaults_if_empty()?;
        Ok(db)
    }

    pub fn open_in_memory() -> Result<Self> {
        let conn = Connection::open_in_memory()?;
        let _ = conn.execute_batch(
            "PRAGMA synchronous = NORMAL;
             PRAGMA temp_store = MEMORY;
             PRAGMA foreign_keys = ON;",
        );
        let db = Self { conn };
        db.init_schema()?;
        db.init_workspace_schema()?;
        db.init_dsh_session_schema()?;
        db.init_dsh_message_schema()?;
        db.init_dsh_work_link_schema()?;
        db.init_run_schema()?;
        db.init_schedule_schema()?;
        db.init_harness_schedule_schema().map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
        db.init_place_cache()?;
        db.seed_defaults_if_empty()?;
        Ok(db)
    }

    /// Automatically opens or creates `%APPDATA%/FRIDAY/friday.db`
    pub fn open_app_database() -> Result<Self> {
        let path = Self::get_app_db_path();
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        Self::open(path)
    }

    pub(crate) fn get_app_db_path() -> PathBuf {
        if let Some(directory) = std::env::var_os("FRIDAY_DATA_DIR") {
            return PathBuf::from(directory).join("friday.db");
        }
        if let Ok(appdata) = std::env::var("APPDATA") {
            PathBuf::from(appdata).join("FRIDAY").join("friday.db")
        } else {
            PathBuf::from("friday.db")
        }
    }

    fn init_schema(&self) -> Result<()> {
        self.conn.execute_batch(
            r#"
            CREATE TABLE IF NOT EXISTS threads (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL,
                pinned INTEGER DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS messages (
                id TEXT PRIMARY KEY,
                thread_id TEXT NOT NULL,
                role TEXT NOT NULL,
                say TEXT,
                show TEXT,
                latency_ms INTEGER,
                created_at INTEGER NOT NULL,
                FOREIGN KEY (thread_id) REFERENCES threads(id)
            );

            CREATE TABLE IF NOT EXISTS facts (
                id TEXT PRIMARY KEY,
                content TEXT NOT NULL,
                confidence REAL NOT NULL,
                source_message_id TEXT,
                created_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS audit_log (
                id TEXT PRIMARY KEY,
                tool_name TEXT NOT NULL,
                args_hash TEXT NOT NULL,
                tier TEXT NOT NULL,
                decision TEXT NOT NULL,
                duration_ms INTEGER NOT NULL,
                created_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS automations (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                trigger_type TEXT NOT NULL,
                trigger_expr TEXT NOT NULL,
                action_tool TEXT NOT NULL,
                action_args TEXT NOT NULL,
                enabled INTEGER NOT NULL,
                last_run INTEGER,
                next_run INTEGER
            );

            CREATE TABLE IF NOT EXISTS skills (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                version TEXT NOT NULL,
                description TEXT NOT NULL,
                permissions TEXT NOT NULL,
                enabled INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS ai_models (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                provider TEXT NOT NULL,
                base_url TEXT NOT NULL,
                api_key TEXT,
                capabilities TEXT NOT NULL,
                status TEXT NOT NULL,
                priority INTEGER NOT NULL,
                is_active INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS model_telemetry (
                model_id TEXT PRIMARY KEY,
                availability_pct REAL NOT NULL,
                ttft_p90_ms INTEGER NOT NULL,
                avg_latency_ms INTEGER NOT NULL,
                tracker_history TEXT NOT NULL,
                updated_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS episodic_timeline (
                id TEXT PRIMARY KEY,
                app_name TEXT NOT NULL,
                window_title TEXT NOT NULL,
                file_path TEXT,
                git_branch TEXT,
                summary TEXT NOT NULL,
                created_at INTEGER NOT NULL,
                duration_secs INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS semantic_cache (
                id TEXT PRIMARY KEY,
                query_hash TEXT NOT NULL,
                prompt TEXT NOT NULL,
                say TEXT NOT NULL,
                show TEXT NOT NULL,
                tool_name TEXT,
                hit_count INTEGER NOT NULL DEFAULT 1,
                created_at INTEGER NOT NULL,
                last_accessed_at INTEGER NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_messages_thread ON messages(thread_id);
            CREATE INDEX IF NOT EXISTS idx_messages_thread_time ON messages(thread_id, created_at);
            CREATE INDEX IF NOT EXISTS idx_messages_created ON messages(created_at);
            CREATE INDEX IF NOT EXISTS idx_audit_time ON audit_log(created_at);
            CREATE INDEX IF NOT EXISTS idx_models_active ON ai_models(is_active);
            CREATE INDEX IF NOT EXISTS idx_facts_created ON facts(created_at);
            CREATE INDEX IF NOT EXISTS idx_facts_confidence ON facts(confidence);
            CREATE INDEX IF NOT EXISTS idx_automations_enabled ON automations(enabled);
            CREATE INDEX IF NOT EXISTS idx_skills_enabled ON skills(enabled);
            CREATE INDEX IF NOT EXISTS idx_episodic_created ON episodic_timeline(created_at);
            CREATE INDEX IF NOT EXISTS idx_semantic_cache_hash ON semantic_cache(query_hash);
            CREATE INDEX IF NOT EXISTS idx_semantic_cache_accessed ON semantic_cache(last_accessed_at);
            "#,
        )?;
        let _ = self.conn.execute(
            "ALTER TABLE threads ADD COLUMN pinned INTEGER DEFAULT 0",
            [],
        );
        let columns: Vec<String> = self
            .conn
            .prepare("PRAGMA table_info(automations)")?
            .query_map([], |row| row.get(1))?
            .collect::<Result<Vec<_>>>()?;
        if !columns.iter().any(|column| column == "last_result") {
            self.conn
                .execute("ALTER TABLE automations ADD COLUMN last_result TEXT", [])?;
        }
        Ok(())
    }

    fn seed_defaults_if_empty(&self) -> Result<()> {
        // Preserve configured providers and seed missing built-in model choices.
        let existing_active: i64 = self.conn.query_row(
            "SELECT COUNT(*) FROM ai_models WHERE is_active = 1",
            [],
            |r| r.get(0),
        )?;
        for mut model in crate::providers::models::get_default_models_fleet() {
            if self.get_ai_model(&model.id)?.is_none() {
                model.is_active = existing_active == 0 && model.is_active;
                self.save_ai_model(&model)?;
            }
        }
        let active_count: i64 = self.conn.query_row(
            "SELECT COUNT(*) FROM ai_models WHERE is_active = 1",
            [],
            |r| r.get(0),
        )?;
        if active_count != 1 {
            self.conn
                .execute("UPDATE ai_models SET is_active = 0", [])?;
            self.conn.execute(
                "UPDATE ai_models SET is_active = 1 WHERE id = 'friday-1b-operator'",
                [],
            )?;
        }
        let defaults = crate::providers::glm::GlmConfig {
            base_url: "http://127.0.0.1:11434/v1".into(),
            heavy_model: "friday-1b-operator".into(),
            light_model: "friday-1b-operator".into(),
            api_key: String::new(),
        };
        for (key, value) in [
            ("glm_heavy_model", defaults.heavy_model),
            ("glm_light_model", defaults.light_model),
            ("glm_base_url", defaults.base_url),
        ] {
            self.conn.execute(
                "INSERT OR IGNORE INTO settings (key, value) VALUES (?1, ?2)",
                params![key, value],
            )?;
        }

        Ok(())
    }

    fn migrate_model_credentials(&self) -> Result<()> {
        if crate::credential_policy::is_credential_access_disabled() {
            return Ok(());
        }
        let keys: Vec<(String, String)> = self
            .conn
            .prepare(
                "SELECT id, api_key FROM ai_models WHERE api_key IS NOT NULL AND api_key != ''",
            )?
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
            .collect::<Result<Vec<_>>>()?;
        for (id, key) in keys {
            crate::settings::credential(&id)
                .map_err(rusqlite::Error::InvalidParameterName)?
                .set_password(&key)
                .map_err(|e| rusqlite::Error::InvalidParameterName(e.to_string()))?;
            self.conn.execute(
                "UPDATE ai_models SET api_key = NULL WHERE id = ?1",
                params![id],
            )?;
        }
        Ok(())
    }
    fn model_key(&self, id: &str) -> Result<Option<String>> {
        if crate::credential_policy::is_credential_access_disabled() {
            return Ok(None);
        }
        crate::settings::read_key(id).map_err(rusqlite::Error::InvalidParameterName)
    }

    // --- AI Model Operations ---
    pub fn get_all_ai_models(&self) -> Result<Vec<crate::providers::models::AiModel>> {
        let query = if crate::credential_policy::is_credential_access_disabled() {
            "SELECT id, name, provider, base_url, NULL AS api_key, capabilities, status, priority, is_active FROM ai_models ORDER BY priority ASC"
        } else {
            "SELECT id, name, provider, base_url, api_key, capabilities, status, priority, is_active FROM ai_models ORDER BY priority ASC"
        };
        let mut stmt = self.conn.prepare(query)?;

        let model_rows = stmt.query_map([], |row| {
            let id: String = row.get(0)?;
            let name: String = row.get(1)?;
            let provider: String = row.get(2)?;
            let base_url: String = row.get(3)?;
            let api_key: Option<String> = row.get(4)?;
            let caps_str: String = row.get(5)?;
            let status_str: String = row.get(6)?;
            let priority: u32 = row.get(7)?;
            let is_active_int: i64 = row.get(8)?;

            let capabilities: Vec<String> = serde_json::from_str(&caps_str).unwrap_or_default();
            let status = crate::providers::models::ModelStatus::from_str(&status_str);

            Ok((
                id,
                name,
                provider,
                base_url,
                api_key,
                capabilities,
                status,
                priority,
                is_active_int != 0,
            ))
        })?;

        let mut models = Vec::new();
        for res in model_rows {
            let (id, name, provider, base_url, api_key, capabilities, status, priority, is_active) =
                res?;

            let api_key = api_key.or(self.model_key(&id)?);
            let telemetry = self.get_model_telemetry(&id).unwrap_or_else(|_| {
                crate::providers::models::ModelTelemetry {
                    availability_pct: 0.0,
                    ttft_p90_ms: 0,
                    avg_latency_ms: 0,
                    tracker_history: Vec::new(),
                }
            });

            models.push(crate::providers::models::AiModel {
                id,
                name,
                provider,
                base_url,
                api_key,
                request_headers: std::collections::BTreeMap::new(),
                capabilities,
                status,
                priority,
                is_active,
                telemetry,
            });
        }

        Ok(models)
    }

    pub fn get_model_telemetry(
        &self,
        model_id: &str,
    ) -> Result<crate::providers::models::ModelTelemetry> {
        self.conn.query_row(
            "SELECT availability_pct, ttft_p90_ms, avg_latency_ms, tracker_history FROM model_telemetry WHERE model_id = ?1",
            params![model_id],
            |row| {
                let availability_pct: f64 = row.get(0)?;
                let ttft_p90_ms: i64 = row.get(1)?;
                let avg_latency_ms: i64 = row.get(2)?;
                let history_str: String = row.get(3)?;
                let tracker_history = serde_json::from_str(&history_str).unwrap_or_default();

                Ok(crate::providers::models::ModelTelemetry {
                    availability_pct,
                    ttft_p90_ms: ttft_p90_ms as u64,
                    avg_latency_ms: avg_latency_ms as u64,
                    tracker_history,
                })
            }
        )
    }

    pub fn save_ai_model(&self, model: &crate::providers::models::AiModel) -> Result<()> {
        if let Some(key) = model
            .api_key
            .as_deref()
            .filter(|key| !key.trim().is_empty())
        {
            crate::settings::credential(&model.id)
                .map_err(rusqlite::Error::InvalidParameterName)?
                .set_password(key)
                .map_err(|e| rusqlite::Error::InvalidParameterName(e.to_string()))?;
        }
        let caps_json =
            serde_json::to_string(&model.capabilities).unwrap_or_else(|_| "[]".to_string());
        let status_str = model.status.as_str();

        self.conn.execute(
            r#"
            INSERT INTO ai_models (id, name, provider, base_url, api_key, capabilities, status, priority, is_active)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
            ON CONFLICT(id) DO UPDATE SET
                name = excluded.name,
                provider = excluded.provider,
                base_url = excluded.base_url,
                api_key = excluded.api_key,
                capabilities = excluded.capabilities,
                status = excluded.status,
                priority = excluded.priority,
                is_active = excluded.is_active
            "#,
            params![
                model.id,
                model.name,
                model.provider,
                model.base_url,
                Option::<String>::None,
                caps_json,
                status_str,
                model.priority,
                if model.is_active { 1 } else { 0 },
            ],
        )?;

        self.update_model_telemetry(&model.id, &model.telemetry)?;
        Ok(())
    }

    pub fn get_ai_model(&self, id: &str) -> Result<Option<crate::providers::models::AiModel>> {
        let query = if crate::credential_policy::is_credential_access_disabled() {
            "SELECT id, name, provider, base_url, NULL AS api_key, capabilities, status, priority, is_active FROM ai_models WHERE id = ?1"
        } else {
            "SELECT id, name, provider, base_url, api_key, capabilities, status, priority, is_active FROM ai_models WHERE id = ?1"
        };
        let mut stmt = self.conn.prepare(query)?;
        let mut rows = stmt.query(params![id])?;
        if let Some(row) = rows.next()? {
            let id: String = row.get(0)?;
            let name: String = row.get(1)?;
            let provider: String = row.get(2)?;
            let base_url: String = row.get(3)?;
            let api_key: Option<String> = row.get(4)?;
            let api_key = api_key.or(self.model_key(&id)?);
            let caps_str: String = row.get(5)?;
            let status_str: String = row.get(6)?;
            let priority: u32 = row.get(7)?;
            let is_active_int: i64 = row.get(8)?;

            let capabilities: Vec<String> = serde_json::from_str(&caps_str).unwrap_or_default();
            let status = crate::providers::models::ModelStatus::from_str(&status_str);
            let telemetry = self.get_model_telemetry(&id).unwrap_or_else(|_| {
                crate::providers::models::ModelTelemetry {
                    availability_pct: 100.0,
                    ttft_p90_ms: 60,
                    avg_latency_ms: 210,
                    tracker_history: Vec::new(),
                }
            });

            Ok(Some(crate::providers::models::AiModel {
                id,
                name,
                provider,
                base_url,
                api_key,
                request_headers: std::collections::BTreeMap::new(),
                capabilities,
                status,
                priority,
                is_active: is_active_int != 0,
                telemetry,
            }))
        } else {
            Ok(None)
        }
    }

    pub fn set_active_ai_model(&self, id: &str) -> Result<()> {
        let model = self
            .get_ai_model(id)?
            .ok_or(rusqlite::Error::QueryReturnedNoRows)?;
        crate::providers::glm::validate_provider_config(&model.base_url, &model.name)
            .map_err(rusqlite::Error::InvalidParameterName)?;
        let transaction = self.conn.unchecked_transaction()?;
        transaction.execute("UPDATE ai_models SET is_active = 0", [])?;
        transaction.execute(
            "UPDATE ai_models SET is_active = 1 WHERE id = ?1",
            params![id],
        )?;
        for (key, value) in [
            ("glm_heavy_model", &model.name),
            ("glm_light_model", &model.name),
            ("glm_base_url", &model.base_url),
        ] {
            transaction.execute(
                "INSERT OR REPLACE INTO settings (key, value) VALUES (?1, ?2)",
                params![key, value],
            )?;
        }
        transaction.commit()?;
        Ok(())
    }

    pub fn delete_ai_model(&self, id: &str) -> Result<()> {
        self.conn.execute(
            "DELETE FROM model_telemetry WHERE model_id = ?1",
            params![id],
        )?;
        self.conn
            .execute("DELETE FROM ai_models WHERE id = ?1", params![id])?;
        Ok(())
    }

    pub fn update_model_telemetry(
        &self,
        model_id: &str,
        telemetry: &crate::providers::models::ModelTelemetry,
    ) -> Result<()> {
        let history_json =
            serde_json::to_string(&telemetry.tracker_history).unwrap_or_else(|_| "[]".to_string());
        let now_sec = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs() as i64;

        self.conn.execute(
            r#"
            INSERT INTO model_telemetry (model_id, availability_pct, ttft_p90_ms, avg_latency_ms, tracker_history, updated_at)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6)
            ON CONFLICT(model_id) DO UPDATE SET
                availability_pct = excluded.availability_pct,
                ttft_p90_ms = excluded.ttft_p90_ms,
                avg_latency_ms = excluded.avg_latency_ms,
                tracker_history = excluded.tracker_history,
                updated_at = excluded.updated_at
            "#,
            params![
                model_id,
                telemetry.availability_pct,
                telemetry.ttft_p90_ms as i64,
                telemetry.avg_latency_ms as i64,
                history_json,
                now_sec,
            ],
        )?;
        Ok(())
    }

    // --- Thread Operations ---
    pub fn get_threads(&self) -> Result<Vec<DbThread>> {
        let mut stmt = self.conn.prepare(
            r#"SELECT t.id, t.title, t.created_at, t.updated_at, t.pinned, COUNT(m.id) as msg_count
               FROM threads t
               LEFT JOIN messages m ON t.id = m.thread_id
               GROUP BY t.id
               ORDER BY t.pinned DESC, t.updated_at DESC"#,
        )?;
        let rows = stmt.query_map([], |row| {
            let pinned_int: i64 = row.get(4).unwrap_or(0);
            let msg_count: i64 = row.get(5).unwrap_or(0);
            Ok(DbThread {
                id: row.get(0)?,
                title: row.get(1)?,
                created_at: row.get(2)?,
                updated_at: row.get(3)?,
                pinned: pinned_int != 0,
                message_count: msg_count,
            })
        })?;

        let mut list = Vec::new();
        for r in rows {
            list.push(r?);
        }
        Ok(list)
    }

    pub fn insert_thread(&self, thread: &DbThread) -> Result<()> {
        self.conn.execute(
            "INSERT OR REPLACE INTO threads (id, title, created_at, updated_at, pinned) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![
                thread.id,
                thread.title,
                thread.created_at,
                thread.updated_at,
                if thread.pinned { 1 } else { 0 }
            ],
        )?;
        Ok(())
    }

    pub fn rename_thread(&self, id: &str, title: &str) -> Result<bool> {
        let now_sec = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs() as i64;
        let count = self.conn.execute(
            "UPDATE threads SET title = ?1, updated_at = ?2 WHERE id = ?3",
            params![title, now_sec, id],
        )?;
        Ok(count > 0)
    }

    pub fn toggle_thread_pin(&self, id: &str) -> Result<bool> {
        let count = self.conn.execute(
            "UPDATE threads SET pinned = CASE WHEN pinned = 1 THEN 0 ELSE 1 END WHERE id = ?1",
            params![id],
        )?;
        if count == 0 {
            return Ok(false);
        }
        let new_state: i64 = self.conn.query_row(
            "SELECT pinned FROM threads WHERE id = ?1",
            params![id],
            |r| r.get(0),
        )?;
        Ok(new_state != 0)
    }

    pub fn delete_thread(&self, id: &str) -> Result<bool> {
        let tx = self.conn.unchecked_transaction()?;
        tx.execute("DELETE FROM messages WHERE thread_id = ?1", params![id])?;
        let count = tx.execute("DELETE FROM threads WHERE id = ?1", params![id])?;
        if count > 0 {
            let active: Option<String> = tx
                .query_row(
                    "SELECT value FROM settings WHERE key = 'active_thread_id'",
                    [],
                    |r| r.get(0),
                )
                .ok();
            if active.as_deref() == Some(id) {
                let latest: Option<String> = tx
                    .query_row(
                        "SELECT id FROM threads ORDER BY pinned DESC, updated_at DESC LIMIT 1",
                        [],
                        |r| r.get(0),
                    )
                    .ok();
                if let Some(next_id) = latest {
                    let _ = tx.execute(
                        "UPDATE settings SET value = ?1 WHERE key = 'active_thread_id'",
                        params![next_id],
                    );
                } else {
                    let _ = tx.execute("DELETE FROM settings WHERE key = 'active_thread_id'", []);
                }
            }
        }
        tx.commit()?;
        Ok(count > 0)
    }

    pub fn ensure_thread_exists(&self, thread_id: &str, title: &str) -> Result<()> {
        let now_sec = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs() as i64;
        self.conn.execute(
            "INSERT OR IGNORE INTO threads (id, title, created_at, updated_at, pinned) VALUES (?1, ?2, ?3, ?4, 0)",
            params![thread_id, title, now_sec, now_sec],
        )?;
        Ok(())
    }

    pub fn get_active_thread_id(&self) -> Result<String> {
        match self.get_setting("active_thread_id")? {
            Some(id) if !id.trim().is_empty() => Ok(id),
            _ => Ok("thread-1".to_string()),
        }
    }

    pub fn set_active_thread_id(&self, thread_id: &str) -> Result<()> {
        self.save_setting("active_thread_id", thread_id)
    }

    // --- Message Operations ---
    pub fn insert_message(&self, msg: &DbMessage) -> Result<()> {
        self.conn.execute(
            "INSERT INTO messages (id, thread_id, role, say, show, latency_ms, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![
                msg.id,
                msg.thread_id,
                msg.role,
                msg.say,
                msg.show,
                msg.latency_ms,
                msg.created_at
            ],
        )?;
        Ok(())
    }

    pub fn get_messages_for_thread(&self, thread_id: &str) -> Result<Vec<DbMessage>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, thread_id, role, say, show, latency_ms, created_at
             FROM messages WHERE thread_id = ?1 ORDER BY created_at ASC",
        )?;
        let rows = stmt.query_map(params![thread_id], |row| {
            Ok(DbMessage {
                id: row.get(0)?,
                thread_id: row.get(1)?,
                role: row.get(2)?,
                say: row.get(3)?,
                show: row.get(4)?,
                latency_ms: row.get(5)?,
                created_at: row.get(6)?,
            })
        })?;

        let mut list = Vec::new();
        for r in rows {
            list.push(r?);
        }
        Ok(list)
    }

    // --- Fact Operations ---
    pub fn insert_fact(&self, fact: &DbFact) -> Result<()> {
        let transaction = self.conn.unchecked_transaction()?;
        transaction.execute(
            "INSERT INTO facts (id, content, confidence, source_message_id, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![
                fact.id,
                fact.content,
                fact.confidence,
                fact.source_message_id,
                fact.created_at
            ],
        )?;
        transaction.execute("DELETE FROM semantic_cache", [])?;
        transaction.commit()
    }

    pub fn get_all_facts(&self) -> Result<Vec<DbFact>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, content, confidence, source_message_id, created_at FROM facts ORDER BY created_at DESC",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(DbFact {
                id: row.get(0)?,
                content: row.get(1)?,
                confidence: row.get(2)?,
                source_message_id: row.get(3)?,
                created_at: row.get(4)?,
            })
        })?;

        let mut list = Vec::new();
        for r in rows {
            list.push(r?);
        }
        Ok(list)
    }

    pub fn search_facts(&self, query: &str) -> Result<Vec<DbFact>> {
        let query_pattern = format!("%{}%", query);
        let mut stmt = self.conn.prepare(
            "SELECT id, content, confidence, source_message_id, created_at
             FROM facts WHERE content LIKE ?1 ORDER BY confidence DESC",
        )?;
        let rows = stmt.query_map(params![query_pattern], |row| {
            Ok(DbFact {
                id: row.get(0)?,
                content: row.get(1)?,
                confidence: row.get(2)?,
                source_message_id: row.get(3)?,
                created_at: row.get(4)?,
            })
        })?;

        let mut list = Vec::new();
        for r in rows {
            list.push(r?);
        }
        Ok(list)
    }

    pub fn delete_fact(&self, id: &str) -> Result<bool> {
        let transaction = self.conn.unchecked_transaction()?;
        let count = transaction.execute("DELETE FROM facts WHERE id = ?1", params![id])?;
        if count > 0 {
            transaction.execute("DELETE FROM semantic_cache", [])?;
        }
        transaction.commit()?;
        Ok(count > 0)
    }

    // --- Audit Log Operations ---
    pub fn insert_audit_entry(&self, entry: &DbAuditEntry) -> Result<()> {
        self.conn.execute(
            "INSERT INTO audit_log (id, tool_name, args_hash, tier, decision, duration_ms, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![
                entry.id,
                entry.tool_name,
                entry.args_hash,
                entry.tier,
                entry.decision,
                entry.duration_ms,
                entry.created_at
            ],
        )?;
        Ok(())
    }

    pub fn get_audit_log(&self, limit: usize) -> Result<Vec<DbAuditEntry>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, tool_name, args_hash, tier, decision, duration_ms, created_at
             FROM audit_log ORDER BY created_at DESC LIMIT ?1",
        )?;
        let rows = stmt.query_map(params![limit as i64], |row| {
            Ok(DbAuditEntry {
                id: row.get(0)?,
                tool_name: row.get(1)?,
                args_hash: row.get(2)?,
                tier: row.get(3)?,
                decision: row.get(4)?,
                duration_ms: row.get(5)?,
                created_at: row.get(6)?,
            })
        })?;

        let mut list = Vec::new();
        for r in rows {
            list.push(r?);
        }
        Ok(list)
    }

    // --- Automations Operations ---
    pub fn get_automations(&self) -> Result<Vec<DbAutomation>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, name, trigger_type, trigger_expr, action_tool, action_args, enabled, last_run, next_run, last_result, timezone, schedule_json, revision, last_attempt_id
             FROM automations ORDER BY name ASC",
        )?;
        let rows = stmt.query_map([], Self::read_automation)?;
        rows.collect()
    }

    pub fn get_automation(&self, id: &str) -> Result<DbAutomation> {
        self.conn.query_row(
            "SELECT id, name, trigger_type, trigger_expr, action_tool, action_args, enabled, last_run, next_run, last_result, timezone, schedule_json, revision, last_attempt_id
             FROM automations WHERE id=?1",
            params![id],
            Self::read_automation,
        )
    }

    fn read_automation(row: &rusqlite::Row<'_>) -> Result<DbAutomation> {
        let enabled_int: i64 = row.get(6)?;
        Ok(DbAutomation {
            id: row.get(0)?,
            name: row.get(1)?,
            trigger_type: row.get(2)?,
            trigger_expr: row.get(3)?,
            action_tool: row.get(4)?,
            action_args: row.get(5)?,
            enabled: enabled_int != 0,
            last_run: row.get(7)?,
            next_run: row.get(8)?,
            last_result: row.get(9)?,
            timezone: row.get(10)?,
            schedule: row
                .get::<_, Option<String>>(11)?
                .map(|raw| {
                    serde_json::from_str(&raw).map_err(|e| {
                        rusqlite::Error::FromSqlConversionFailure(
                            11,
                            rusqlite::types::Type::Text,
                            Box::new(e),
                        )
                    })
                })
                .transpose()?,
            revision: row.get(12)?,
            last_attempt_id: row.get(13)?,
        })
    }

    /// Existing definitions use their captured revision as a compare-and-set.
    /// The persisted revision advances; callers needing a receipt read it while
    /// retaining the same database guard. Active attempts cannot be overwritten.
    pub fn insert_automation(&self, auto: &DbAutomation) -> Result<()> {
        if auto.revision < 1 {
            return Err(rusqlite::Error::QueryReturnedNoRows);
        }
        let changed = self.conn.execute(
            "INSERT INTO automations (id, name, trigger_type, trigger_expr, action_tool, action_args, enabled, last_run, next_run, last_result, timezone, schedule_json, revision, last_attempt_id)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
             ON CONFLICT(id) DO UPDATE SET name=excluded.name,trigger_type=excluded.trigger_type,
             trigger_expr=excluded.trigger_expr,action_tool=excluded.action_tool,action_args=excluded.action_args,
             enabled=excluded.enabled,last_run=excluded.last_run,next_run=excluded.next_run,
             last_result=excluded.last_result,timezone=excluded.timezone,schedule_json=excluded.schedule_json,
             revision=automations.revision+1
             WHERE automations.revision=excluded.revision AND automations.revision<9223372036854775807
             AND automations.last_attempt_id IS excluded.last_attempt_id
             AND automations.active_attempt_id IS NULL AND COALESCE(automations.last_result,'')!='Running'",
            params![
                auto.id,
                auto.name,
                auto.trigger_type,
                auto.trigger_expr,
                auto.action_tool,
                auto.action_args,
                if auto.enabled { 1 } else { 0 },
                auto.last_run,
                auto.next_run,
                auto.last_result,
                auto.timezone,
                auto.schedule.as_ref().map(serde_json::Value::to_string),
                auto.revision,
                auto.last_attempt_id,
            ],
        )?;
        if changed != 1 {
            return Err(rusqlite::Error::QueryReturnedNoRows);
        }
        Ok(())
    }

    pub(crate) fn restore_automation(
        &self,
        previous: &DbAutomation,
        receipt: &DbAutomation,
    ) -> Result<()> {
        let tx = self.conn.unchecked_transaction()?;
        if previous.id != receipt.id || self.get_automation(&receipt.id)? != *receipt {
            return Err(rusqlite::Error::QueryReturnedNoRows);
        }
        let mut restored = previous.clone();
        restored.revision = receipt.revision;
        self.insert_automation(&restored)?;
        tx.commit()
    }

    pub(crate) fn delete_automation_if_unchanged(&self, receipt: &DbAutomation) -> Result<()> {
        let tx = self.conn.unchecked_transaction()?;
        if self.get_automation(&receipt.id)? != *receipt {
            return Err(rusqlite::Error::QueryReturnedNoRows);
        }
        let changed = tx.execute(
            "DELETE FROM automations WHERE id=?1 AND revision=?2 AND active_attempt_id IS NULL",
            params![receipt.id, receipt.revision],
        )?;
        if changed != 1 {
            return Err(rusqlite::Error::QueryReturnedNoRows);
        }
        tx.commit()
    }

    pub fn set_automation_enabled(
        &self,
        expected: &DbAutomation,
        enabled: bool,
        next: Option<i64>,
    ) -> Result<bool> {
        let count = self.conn.execute(
            "UPDATE automations SET enabled=?1,next_run=?2,revision=revision+1
             WHERE id=?3 AND revision=?4 AND next_run IS ?5 AND revision<9223372036854775807",
            params![
                enabled,
                next,
                expected.id,
                expected.revision,
                expected.next_run
            ],
        )?;
        if count == 0 {
            return Err(rusqlite::Error::QueryReturnedNoRows);
        }
        Ok(enabled)
    }

    pub fn initialize_automation_schedule(&self, expected: &DbAutomation, next: i64) -> Result<()> {
        self.conn.execute(
            "UPDATE automations SET next_run=?1,revision=revision+1 WHERE id=?2 AND revision=?3
             AND next_run IS NULL AND enabled=1 AND active_attempt_id IS NULL
             AND COALESCE(last_result,'')!='Running' AND revision<9223372036854775807",
            params![next, expected.id, expected.revision],
        )?;
        Ok(())
    }

    pub fn delete_automation(&self, id: &str) -> Result<bool> {
        let count = self
            .conn
            .execute("DELETE FROM automations WHERE id = ?1", params![id])?;
        Ok(count > 0)
    }

    // --- Skills Operations ---
    pub fn get_skills(&self) -> Result<Vec<DbSkill>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, name, version, description, permissions, enabled FROM skills ORDER BY name ASC",
        )?;
        let rows = stmt.query_map([], |row| {
            let perms_json: String = row.get(4)?;
            let perms: Vec<String> = serde_json::from_str(&perms_json).unwrap_or_default();
            let enabled_int: i64 = row.get(5)?;
            Ok(DbSkill {
                id: row.get(0)?,
                name: row.get(1)?,
                version: row.get(2)?,
                description: row.get(3)?,
                permissions: perms,
                enabled: enabled_int != 0,
            })
        })?;

        let mut list = Vec::new();
        for r in rows {
            list.push(r?);
        }
        Ok(list)
    }

    pub fn insert_skill(&self, skill: &DbSkill) -> Result<()> {
        let perms_json =
            serde_json::to_string(&skill.permissions).unwrap_or_else(|_| "[]".to_string());
        self.conn.execute(
            "INSERT OR REPLACE INTO skills (id, name, version, description, permissions, enabled)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![
                skill.id,
                skill.name,
                skill.version,
                skill.description,
                perms_json,
                if skill.enabled { 1 } else { 0 }
            ],
        )?;
        Ok(())
    }

    pub fn toggle_skill(&self, id: &str) -> Result<bool> {
        let current: Option<i64> = self
            .conn
            .query_row(
                "SELECT enabled FROM skills WHERE id = ?1",
                params![id],
                |r| r.get(0),
            )
            .ok();

        if let Some(en) = current {
            let new_state = if en == 0 { 1 } else { 0 };
            self.conn.execute(
                "UPDATE skills SET enabled = ?1 WHERE id = ?2",
                params![new_state, id],
            )?;
            Ok(new_state != 0)
        } else {
            Ok(false)
        }
    }

    pub fn save_setting(&self, key: &str, value: &str) -> Result<()> {
        self.conn.execute(
            "INSERT OR REPLACE INTO settings (key, value) VALUES (?1, ?2)",
            params![key, value],
        )?;
        Ok(())
    }

    pub fn save_settings_batch(&self, values: &[(&str, &str)], remove: &[&str]) -> Result<()> {
        let transaction = self.conn.unchecked_transaction()?;
        for (key, value) in values {
            transaction.execute(
                "INSERT OR REPLACE INTO settings (key, value) VALUES (?1, ?2)",
                params![key, value],
            )?;
        }
        for key in remove {
            transaction.execute("DELETE FROM settings WHERE key = ?1", params![key])?;
        }
        transaction.commit()?;
        Ok(())
    }

    pub fn get_setting(&self, key: &str) -> Result<Option<String>> {
        let mut stmt = self
            .conn
            .prepare("SELECT value FROM settings WHERE key = ?1")?;
        let mut rows = stmt.query(params![key])?;
        if let Some(row) = rows.next()? {
            Ok(Some(row.get(0)?))
        } else {
            Ok(None)
        }
    }

    pub fn get_user_name(&self) -> Result<Option<String>> {
        self.get_setting("user_name")
    }

    pub fn set_user_name(&self, name: &str) -> Result<()> {
        let clean_name = name.trim();
        if clean_name.is_empty() {
            return Ok(());
        }
        self.save_setting("user_name", clean_name)?;

        // Remove any prior conflicting user name facts and the seed placeholder if present
        let _ = self.conn.execute(
            "DELETE FROM facts WHERE content LIKE '%The user''s name is%' OR content LIKE '%user name is%' OR id = 'fact-init-1'",
            [],
        );

        let now_sec = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs() as i64;

        let fact = DbFact {
            id: uuid::Uuid::now_v7().to_string(),
            content: format!(
                "The user's name is {}. Always address the user as {}.",
                clean_name, clean_name
            ),
            confidence: 1.0,
            source_message_id: Some("user-identity".to_string()),
            created_at: now_sec,
        };
        self.insert_fact(&fact)?;
        Ok(())
    }

    pub fn insert_episodic_event(&self, event: &DbEpisodicEvent) -> Result<()> {
        self.conn.execute(
            "INSERT INTO episodic_timeline (id, app_name, window_title, file_path, git_branch, summary, created_at, duration_secs)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![
                event.id,
                event.app_name,
                event.window_title,
                event.file_path,
                event.git_branch,
                event.summary,
                event.created_at,
                event.duration_secs,
            ],
        )?;
        Ok(())
    }

    pub fn get_episodic_timeline(
        &self,
        limit: usize,
        since_ts: Option<i64>,
    ) -> Result<Vec<DbEpisodicEvent>> {
        if let Some(since) = since_ts {
            let mut stmt = self.conn.prepare(
                "SELECT id, app_name, window_title, file_path, git_branch, summary, created_at, duration_secs
                 FROM episodic_timeline
                 WHERE created_at >= ?1
                 ORDER BY created_at DESC
                 LIMIT ?2",
            )?;
            let rows = stmt.query_map(params![since, limit as i64], |row| {
                Ok(DbEpisodicEvent {
                    id: row.get(0)?,
                    app_name: row.get(1)?,
                    window_title: row.get(2)?,
                    file_path: row.get(3)?,
                    git_branch: row.get(4)?,
                    summary: row.get(5)?,
                    created_at: row.get(6)?,
                    duration_secs: row.get(7)?,
                })
            })?;
            let mut events = Vec::new();
            for r in rows {
                events.push(r?);
            }
            Ok(events)
        } else {
            let mut stmt = self.conn.prepare(
                "SELECT id, app_name, window_title, file_path, git_branch, summary, created_at, duration_secs
                 FROM episodic_timeline
                 ORDER BY created_at DESC
                 LIMIT ?1",
            )?;
            let rows = stmt.query_map(params![limit as i64], |row| {
                Ok(DbEpisodicEvent {
                    id: row.get(0)?,
                    app_name: row.get(1)?,
                    window_title: row.get(2)?,
                    file_path: row.get(3)?,
                    git_branch: row.get(4)?,
                    summary: row.get(5)?,
                    created_at: row.get(6)?,
                    duration_secs: row.get(7)?,
                })
            })?;
            let mut events = Vec::new();
            for r in rows {
                events.push(r?);
            }
            Ok(events)
        }
    }

    pub fn search_episodic_timeline(&self, query: &str) -> Result<Vec<DbEpisodicEvent>> {
        let pattern = format!("%{}%", query);
        let mut stmt = self.conn.prepare(
            "SELECT id, app_name, window_title, file_path, git_branch, summary, created_at, duration_secs
             FROM episodic_timeline
             WHERE app_name LIKE ?1 OR window_title LIKE ?1 OR summary LIKE ?1 OR file_path LIKE ?1
             ORDER BY created_at DESC
             LIMIT 50",
        )?;

        let rows = stmt.query_map(params![pattern], |row| {
            Ok(DbEpisodicEvent {
                id: row.get(0)?,
                app_name: row.get(1)?,
                window_title: row.get(2)?,
                file_path: row.get(3)?,
                git_branch: row.get(4)?,
                summary: row.get(5)?,
                created_at: row.get(6)?,
                duration_secs: row.get(7)?,
            })
        })?;

        let mut events = Vec::new();
        for r in rows {
            events.push(r?);
        }
        Ok(events)
    }

    pub fn get_semantic_cache_by_hash(
        &self,
        query_hash: &str,
    ) -> Result<Option<DbSemanticCacheEntry>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, query_hash, prompt, say, show, tool_name, hit_count, created_at, last_accessed_at
             FROM semantic_cache
             WHERE query_hash = ?1
             LIMIT 1",
        )?;
        let mut rows = stmt.query_map(params![query_hash], |row| {
            Ok(DbSemanticCacheEntry {
                id: row.get(0)?,
                query_hash: row.get(1)?,
                prompt: row.get(2)?,
                say: row.get(3)?,
                show: row.get(4)?,
                tool_name: row.get(5)?,
                hit_count: row.get(6)?,
                created_at: row.get(7)?,
                last_accessed_at: row.get(8)?,
            })
        })?;
        if let Some(r) = rows.next() {
            Ok(Some(r?))
        } else {
            Ok(None)
        }
    }

    pub fn record_semantic_cache_hit(&self, id: &str) -> Result<()> {
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs() as i64;
        self.conn.execute(
            "UPDATE semantic_cache 
             SET hit_count = hit_count + 1, last_accessed_at = ?1 
             WHERE id = ?2",
            params![now, id],
        )?;
        Ok(())
    }

    pub fn store_semantic_cache(&self, entry: &DbSemanticCacheEntry) -> Result<()> {
        self.conn.execute(
            "INSERT INTO semantic_cache (id, query_hash, prompt, say, show, tool_name, hit_count, created_at, last_accessed_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
             ON CONFLICT(id) DO UPDATE SET
                say = excluded.say,
                show = excluded.show,
                tool_name = excluded.tool_name,
                last_accessed_at = excluded.last_accessed_at",
            params![
                entry.id,
                entry.query_hash,
                entry.prompt,
                entry.say,
                entry.show,
                entry.tool_name,
                entry.hit_count,
                entry.created_at,
                entry.last_accessed_at,
            ],
        )?;
        Ok(())
    }

    pub fn get_recent_semantic_cache(&self, limit: usize) -> Result<Vec<DbSemanticCacheEntry>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, query_hash, prompt, say, show, tool_name, hit_count, created_at, last_accessed_at
             FROM semantic_cache
             ORDER BY last_accessed_at DESC
             LIMIT ?1",
        )?;
        let rows = stmt.query_map(params![limit as i64], |row| {
            Ok(DbSemanticCacheEntry {
                id: row.get(0)?,
                query_hash: row.get(1)?,
                prompt: row.get(2)?,
                say: row.get(3)?,
                show: row.get(4)?,
                tool_name: row.get(5)?,
                hit_count: row.get(6)?,
                created_at: row.get(7)?,
                last_accessed_at: row.get(8)?,
            })
        })?;
        let mut list = Vec::new();
        for r in rows {
            list.push(r?);
        }
        Ok(list)
    }

    pub fn prune_semantic_cache(&self, max_entries: usize) -> Result<usize> {
        let count: i64 = self
            .conn
            .query_row("SELECT COUNT(*) FROM semantic_cache", [], |r| r.get(0))
            .unwrap_or(0);

        if count > max_entries as i64 {
            let to_delete = count - max_entries as i64;
            let deleted = self.conn.execute(
                "DELETE FROM semantic_cache WHERE id IN (
                    SELECT id FROM semantic_cache ORDER BY last_accessed_at ASC LIMIT ?1
                )",
                params![to_delete],
            )?;
            Ok(deleted)
        } else {
            Ok(0)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_db_init_and_crud() {
        let db = Database::open_in_memory().unwrap();

        let fact = DbFact {
            id: "fact-test".to_string(),
            content: "Kwame prefers WhatsApp over email".to_string(),
            confidence: 0.95,
            source_message_id: None,
            created_at: 1000,
        };

        db.insert_fact(&fact).unwrap();
        let facts = db.get_all_facts().unwrap();
        assert!(facts.iter().any(|f| f.id == "fact-test"));
        assert!(db.delete_fact("fact-test").unwrap());

        let automations = db.get_automations().unwrap();
        assert!(automations.is_empty());

        let skills = db.get_skills().unwrap();
        assert!(skills.is_empty());

        // Test settings persistence
        db.save_setting("glm_base_url", "https://agentrouter.org/")
            .unwrap();
        let val = db.get_setting("glm_base_url").unwrap();
        assert_eq!(val, Some("https://agentrouter.org/".to_string()));

        // Test active thread persistence and crash recovery
        assert_eq!(db.get_active_thread_id().unwrap(), "thread-1");
        db.ensure_thread_exists("session-42", "Project X Discussion")
            .unwrap();
        db.set_active_thread_id("session-42").unwrap();
        assert_eq!(db.get_active_thread_id().unwrap(), "session-42");
        let threads = db.get_threads().unwrap();
        assert!(threads.iter().any(|t| t.id == "session-42"));
    }

    #[test]
    fn test_thread_lifecycle_rename_pin_delete() {
        let db = Database::open_in_memory().unwrap();

        // 1. Create thread
        let thread = DbThread {
            id: "thread-test-1".to_string(),
            title: "Original Title".to_string(),
            created_at: 1000,
            updated_at: 1000,
            pinned: false,
            message_count: 0,
        };
        db.insert_thread(&thread).unwrap();

        // Verify inserted
        let threads = db.get_threads().unwrap();
        let found = threads.iter().find(|t| t.id == "thread-test-1").unwrap();
        assert_eq!(found.title, "Original Title");
        assert!(!found.pinned);
        assert_eq!(found.message_count, 0);

        // 2. Rename thread
        assert!(db
            .rename_thread("thread-test-1", "Renamed Session")
            .unwrap());
        let threads = db.get_threads().unwrap();
        let found = threads.iter().find(|t| t.id == "thread-test-1").unwrap();
        assert_eq!(found.title, "Renamed Session");

        // 3. Toggle pin
        assert!(db.toggle_thread_pin("thread-test-1").unwrap());
        let threads = db.get_threads().unwrap();
        let found = threads.iter().find(|t| t.id == "thread-test-1").unwrap();
        assert!(found.pinned);

        // 4. Pin unpin ordering
        let thread2 = DbThread {
            id: "thread-test-2".to_string(),
            title: "Second Thread".to_string(),
            created_at: 2000,
            updated_at: 2000,
            pinned: false,
            message_count: 0,
        };
        db.insert_thread(&thread2).unwrap();
        let threads = db.get_threads().unwrap();
        // Pinned thread should be first even if thread2 has higher updated_at
        assert_eq!(threads[0].id, "thread-test-1");

        // 5. Add a message to thread-test-1
        let msg = DbMessage {
            id: "msg-1".to_string(),
            thread_id: "thread-test-1".to_string(),
            role: "user".to_string(),
            say: Some("Hello Friday".to_string()),
            show: None,
            latency_ms: None,
            created_at: 1050,
        };
        db.insert_message(&msg).unwrap();
        assert_eq!(
            db.get_messages_for_thread("thread-test-1").unwrap().len(),
            1
        );
        let threads_after_msg = db.get_threads().unwrap();
        let found_after_msg = threads_after_msg
            .iter()
            .find(|t| t.id == "thread-test-1")
            .unwrap();
        assert_eq!(found_after_msg.message_count, 1);

        // 6. Delete thread with cascading message deletion
        assert!(db.delete_thread("thread-test-1").unwrap());
        let remaining_threads = db.get_threads().unwrap();
        assert!(!remaining_threads.iter().any(|t| t.id == "thread-test-1"));
        let remaining_messages = db.get_messages_for_thread("thread-test-1").unwrap();
        assert!(remaining_messages.is_empty());
    }

    #[test]
    fn test_semantic_cache_crud() {
        let db = Database::open_in_memory().unwrap();

        let entry = DbSemanticCacheEntry {
            id: "cache-1".to_string(),
            query_hash: "hash_calc_loan".to_string(),
            prompt: "calculate loan payment".to_string(),
            say: "Here is your loan calculation.".to_string(),
            show: "### Loan Breakdown".to_string(),
            tool_name: Some("openui.loan".to_string()),
            hit_count: 1,
            created_at: 1000,
            last_accessed_at: 1000,
        };

        // Store
        assert!(db.store_semantic_cache(&entry).is_ok());

        // Retrieve
        let retrieved = db.get_semantic_cache_by_hash("hash_calc_loan").unwrap();
        assert!(retrieved.is_some());
        let cached = retrieved.unwrap();
        assert_eq!(cached.id, "cache-1");
        assert_eq!(cached.prompt, "calculate loan payment");
        assert_eq!(cached.hit_count, 1);

        // Record hit
        assert!(db.record_semantic_cache_hit("cache-1").is_ok());
        let updated = db
            .get_semantic_cache_by_hash("hash_calc_loan")
            .unwrap()
            .unwrap();
        assert_eq!(updated.hit_count, 2);

        // Recent entries
        let recent = db.get_recent_semantic_cache(10).unwrap();
        assert_eq!(recent.len(), 1);

        // Pruning when max_entries = 0
        let deleted = db.prune_semantic_cache(0).unwrap();
        assert_eq!(deleted, 1);
        assert!(db
            .get_semantic_cache_by_hash("hash_calc_loan")
            .unwrap()
            .is_none());
    }
}
