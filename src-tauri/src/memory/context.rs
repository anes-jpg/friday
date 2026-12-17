//! User-owned core memory, stored alongside existing facts without rewriting them.
use super::db::{Database, DbFact};
use rusqlite::params;
use serde::Serialize;
use std::collections::HashSet;

const PINS_KEY: &str = "core_memory_pins_v1";
const MAX_PINS: usize = 8;
const MAX_PIN_CHARS: usize = 8000;

#[derive(Clone, Serialize)]
pub struct MemoryRecord {
    #[serde(flatten)]
    pub fact: DbFact,
    pub pinned: bool,
}

fn pins(db: &Database) -> Result<HashSet<String>, String> {
    db.get_setting(PINS_KEY)
        .map_err(|e| e.to_string())?
        .map(|raw| {
            serde_json::from_str(&raw).map_err(|e| format!("Core memory could not be read: {e}"))
        })
        .transpose()
        .map(|value| value.unwrap_or_default())
}

pub fn records(db: &Database) -> Result<Vec<MemoryRecord>, String> {
    let pinned = pins(db)?;
    Ok(db
        .get_all_facts()
        .map_err(|e| e.to_string())?
        .into_iter()
        .map(|fact| MemoryRecord {
            pinned: pinned.contains(&fact.id),
            fact,
        })
        .collect())
}

pub fn edit(
    db: &Database,
    id: &str,
    content: &str,
    pinned: bool,
    expected_content: &str,
    expected_pinned: bool,
) -> Result<MemoryRecord, String> {
    let content = content.trim();
    if content.is_empty() || content.chars().count() > 8000 {
        return Err("A memory needs between 1 and 8,000 characters.".into());
    }
    let tx = db.conn.unchecked_transaction().map_err(|e| e.to_string())?;
    let all = records(db)?;
    let current = all
        .iter()
        .find(|record| record.fact.id == id)
        .ok_or("This memory was deleted. Reload memory before editing.")?;
    if current.fact.content != expected_content || current.pinned != expected_pinned {
        return Err("This memory changed in another window. Reload memory before saving.".into());
    }
    let other_pins: Vec<_> = all
        .iter()
        .filter(|record| record.pinned && record.fact.id != id)
        .collect();
    if pinned
        && (other_pins.len() >= MAX_PINS
            || other_pins
                .iter()
                .map(|record| record.fact.content.chars().count())
                .sum::<usize>()
                + content.chars().count()
                > MAX_PIN_CHARS)
    {
        return Err("Core memory holds up to 8 memories and 8,000 characters. Unpin or shorten a memory first.".into());
    }
    let mut ids: Vec<_> = other_pins
        .iter()
        .map(|record| record.fact.id.clone())
        .collect();
    if pinned {
        ids.push(id.to_string());
    }
    tx.execute(
        "UPDATE facts SET content=?1 WHERE id=?2",
        params![content, id],
    )
    .map_err(|e| e.to_string())?;
    tx.execute("DELETE FROM semantic_cache", [])
        .map_err(|e| e.to_string())?;
    db.save_setting(
        PINS_KEY,
        &serde_json::to_string(&ids).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    let mut fact = current.fact.clone();
    fact.content = content.into();
    Ok(MemoryRecord { fact, pinned })
}

/// Pinned facts precede bounded query matches; user identity remains available.
pub fn select(db: &Database, query: &str) -> Result<Vec<DbFact>, String> {
    let terms: HashSet<_> = query
        .split(|c: char| !c.is_alphanumeric())
        .filter(|word| word.chars().count() > 2)
        .map(str::to_lowercase)
        .filter(|word| {
            ![
                "the", "and", "for", "that", "this", "with", "from", "what", "please", "can", "you",
            ]
            .contains(&word.as_str())
        })
        .collect();
    let mut ranked: Vec<_> = records(db)?
        .into_iter()
        .map(|record| {
            let lower = record.fact.content.to_lowercase();
            let words: HashSet<_> = lower.split(|c: char| !c.is_alphanumeric()).collect();
            let score = terms
                .iter()
                .filter(|word| words.contains(word.as_str()))
                .count();
            let identity = lower.contains("the user's name is");
            (record, score, identity)
        })
        .collect();
    ranked.sort_by(|(a, a_score, a_identity), (b, b_score, b_identity)| {
        b.pinned
            .cmp(&a.pinned)
            .then(b_identity.cmp(a_identity))
            .then(b_score.cmp(a_score))
            .then(b.fact.confidence.total_cmp(&a.fact.confidence))
            .then(b.fact.created_at.cmp(&a.fact.created_at))
            .then(a.fact.id.cmp(&b.fact.id))
    });
    let has_matches = ranked.iter().any(|(_, score, _)| *score > 0);
    let mut remaining = 16_000usize;
    let mut output = Vec::new();
    for (record, score, identity) in ranked {
        if output.len() >= 12 {
            break;
        }
        if !record.pinned && !identity && score == 0 && (has_matches || output.len() >= 3) {
            continue;
        }
        let mut fact = record.fact;
        let limit = if record.pinned { MAX_PIN_CHARS } else { 2000 };
        fact.content = fact.content.chars().take(limit.min(remaining)).collect();
        remaining = remaining.saturating_sub(fact.content.chars().count());
        if !fact.content.is_empty() {
            output.push(fact);
        }
        if remaining == 0 {
            break;
        }
    }
    Ok(output)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn fact(db: &Database, id: &str, text: &str) {
        db.insert_fact(&DbFact {
            id: id.into(),
            content: text.into(),
            confidence: 1.0,
            source_message_id: Some("user-direct".into()),
            created_at: 1,
        })
        .unwrap();
    }
    #[test]
    fn core_memory_persists_and_survives_unrelated_queries() {
        let db = Database::open_in_memory().unwrap();
        fact(&db, "writing", "Use plain language");
        fact(&db, "repo", "Build the repository with pnpm");
        edit(
            &db,
            "writing",
            "Use short paragraphs",
            true,
            "Use plain language",
            false,
        )
        .unwrap();
        assert!(records(&db)
            .unwrap()
            .iter()
            .any(|r| r.fact.id == "writing" && r.pinned));
        let selected = select(&db, "Build the repository").unwrap();
        assert_eq!(selected[0].content, "Use short paragraphs");
        assert_eq!(selected[1].id, "repo");
        assert!(edit(&db, "writing", "Stale", false, "Use plain language", false).is_err());
        assert_eq!(
            records(&db)
                .unwrap()
                .iter()
                .find(|r| r.fact.id == "writing")
                .unwrap()
                .fact
                .content,
            "Use short paragraphs"
        );
    }
    #[test]
    fn core_memory_bounds_pins_and_removes_deleted_records() {
        let db = Database::open_in_memory().unwrap();
        for n in 0..9 {
            fact(&db, &n.to_string(), "Always useful");
        }
        for n in 0..8 {
            edit(
                &db,
                &n.to_string(),
                "Always useful",
                true,
                "Always useful",
                false,
            )
            .unwrap();
        }
        assert!(edit(&db, "8", "Always useful", true, "Always useful", false).is_err());
        db.delete_fact("0").unwrap();
        edit(&db, "8", "Always useful", true, "Always useful", false).unwrap();
        assert_eq!(records(&db).unwrap().iter().filter(|r| r.pinned).count(), 8);
        assert!(edit(&db, "8", &"é".repeat(8000), true, "Always useful", true).is_err());
        assert!(edit(&db, "8", " ", false, "Always useful", true).is_err());
    }
    #[test]
    fn memory_changes_invalidate_cached_answers() {
        let db = Database::open_in_memory().unwrap();
        let cache = || {
            db.conn.execute("INSERT INTO semantic_cache (id,query_hash,prompt,say,show,created_at,last_accessed_at) VALUES ('cached','hash','question','old answer','old answer',1,1)", []).unwrap()
        };
        let count = || {
            db.conn
                .query_row("SELECT COUNT(*) FROM semantic_cache", [], |row| {
                    row.get::<_, i64>(0)
                })
                .unwrap()
        };
        cache();
        fact(&db, "memory", "Old preference");
        assert_eq!(count(), 0);
        cache();
        edit(
            &db,
            "memory",
            "New preference",
            true,
            "Old preference",
            false,
        )
        .unwrap();
        assert_eq!(count(), 0);
        cache();
        assert!(edit(&db, "memory", "Stale", false, "Old preference", false).is_err());
        assert_eq!(count(), 1);
        db.delete_fact("memory").unwrap();
        assert_eq!(count(), 0);
    }
    #[test]
    fn pins_and_edits_survive_database_reopen() {
        let path =
            std::env::temp_dir().join(format!("friday-core-memory-{}.db", uuid::Uuid::now_v7()));
        {
            let db = Database::open(&path).unwrap();
            fact(&db, "preference", "Old preference");
            edit(
                &db,
                "preference",
                "Use plain language",
                true,
                "Old preference",
                false,
            )
            .unwrap();
        }
        {
            let db = Database::open(&path).unwrap();
            let memories = records(&db).unwrap();
            assert_eq!(memories.len(), 1);
            assert!(memories[0].pinned);
            assert_eq!(
                select(&db, "unrelated request").unwrap()[0].content,
                "Use plain language"
            );
        }
        std::fs::remove_file(path).unwrap();
    }
    #[test]
    fn recall_is_ranked_bounded_and_unicode_safe() {
        let db = Database::open_in_memory().unwrap();
        for n in 0..30 {
            fact(
                &db,
                &n.to_string(),
                &format!("rust café {}", "é".repeat(6000)),
            );
        }
        fact(&db, "best", "rust café build tests");
        let selected = select(&db, "rust café build tests").unwrap();
        assert_eq!(selected[0].id, "best");
        assert!(selected.len() <= 12);
        assert!(
            selected
                .iter()
                .map(|f| f.content.chars().count())
                .sum::<usize>()
                <= 16000
        );
    }
}
