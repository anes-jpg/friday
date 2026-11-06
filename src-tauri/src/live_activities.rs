use crate::memory::db::Database;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use std::sync::{Arc, Mutex};
use tauri::Emitter;
use tauri_plugin_notification::NotificationExt;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveTimer {
    pub id: String,
    pub label: String,
    pub duration_ms: i64,
    pub remaining_ms: i64,
    pub ends_at: Option<i64>,
    pub status: String,
}

fn initialize(db: &Database) -> Result<(), String> {
    db.conn.execute_batch("CREATE TABLE IF NOT EXISTS live_timers (
        id TEXT PRIMARY KEY, label TEXT NOT NULL, duration_ms INTEGER NOT NULL,
        remaining_ms INTEGER NOT NULL, ends_at INTEGER, status TEXT NOT NULL
    );").map_err(|e| e.to_string())
}

pub fn timers(db: &Database) -> Result<Vec<LiveTimer>, String> {
    initialize(db)?;
    let mut stmt = db.conn.prepare("SELECT id,label,duration_ms,remaining_ms,ends_at,status FROM live_timers ORDER BY rowid").map_err(|e| e.to_string())?;
    let rows = stmt.query_map([], |r| Ok(LiveTimer { id:r.get(0)?, label:r.get(1)?, duration_ms:r.get(2)?, remaining_ms:r.get(3)?, ends_at:r.get(4)?, status:r.get(5)? })).map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

pub fn start_timer(db: &Database, seconds: u64, label: &str, now: i64) -> Result<LiveTimer, String> {
    if !(1..=86400).contains(&seconds) { return Err("Choose a timer between 1 second and 24 hours.".into()); }
    let label = label.trim();
    if label.chars().count() > 80 { return Err("Timer labels must be 80 characters or fewer.".into()); }
    if timers(db)?.len() >= 8 { return Err("Dismiss a timer before adding another (eight maximum).".into()); }
    let duration = seconds as i64 * 1000;
    let timer = LiveTimer { id:uuid::Uuid::now_v7().to_string(), label:if label.is_empty() {"Timer".into()} else {label.into()}, duration_ms:duration, remaining_ms:duration, ends_at:Some(now + duration), status:"running".into() };
    db.conn.execute("INSERT INTO live_timers VALUES (?1,?2,?3,?4,?5,?6)",params![timer.id,timer.label,timer.duration_ms,timer.remaining_ms,timer.ends_at,timer.status]).map_err(|e|e.to_string())?;
    Ok(timer)
}

pub fn control_timer(db: &Database, id: &str, action: &str, now: i64) -> Result<(), String> {
    let list = timers(db)?;
    let timer = list.iter().find(|t| t.id == id).ok_or("This timer no longer exists.")?;
    let remaining = timer.ends_at.map(|end| (end - now).clamp(0,timer.remaining_ms)).unwrap_or(timer.remaining_ms);
    match action {
        "cancel" => { db.conn.execute("DELETE FROM live_timers WHERE id=?1", [id]).map_err(|e|e.to_string())?; }
        "pause" if timer.status == "running" && remaining > 0 => {
            db.conn.execute("UPDATE live_timers SET status='paused',remaining_ms=?2,ends_at=NULL WHERE id=?1",params![id,remaining]).map_err(|e|e.to_string())?;
        }
        "resume" if timer.status == "paused" => {
            db.conn.execute("UPDATE live_timers SET status='running',ends_at=?2 WHERE id=?1",params![id,now + remaining]).map_err(|e|e.to_string())?;
        }
        _ => return Err("That timer action is no longer available. Refresh and try again.".into()),
    }
    Ok(())
}

pub fn expire_timers(db: &Database, now: i64) -> Result<Vec<LiveTimer>, String> {
    let due: Vec<_> = timers(db)?.into_iter().filter(|t| t.status == "running" && t.ends_at.is_some_and(|end|end <= now)).collect();
    db.conn.execute("UPDATE live_timers SET status='finished',remaining_ms=0,ends_at=NULL WHERE status='running' AND ends_at<=?1",[now]).map_err(|e|e.to_string())?;
    Ok(due)
}

pub fn start_clock(db: Arc<Mutex<Database>>, app: tauri::AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut tick = tokio::time::interval(std::time::Duration::from_secs(1));
        loop {
            tick.tick().await;
            let due = db.lock().map_err(|e|e.to_string()).and_then(|db|expire_timers(&db,chrono::Utc::now().timestamp_millis()));
            match due {
                Ok(due) => for timer in due {
                    if let Err(error) = app.notification().builder().title("Timer finished").body(&timer.label).show() { tracing::warn!(%error,"Timer notification unavailable"); }
                    let _ = app.emit("friday:timer-finished", &timer.id);
                },
                Err(error) => tracing::warn!(%error,"Timer clock unavailable"),
            }
        }
    });
}

/// Deliberately narrow grammar: durations only, with an optional explicit label.
pub fn parse_timer(input: &str) -> Option<(u64, String)> {
    if input.split_whitespace().any(|part|part.starts_with('-')) { return None; }
    let clean = input.replace('-', " ");
    let rest = ["set a timer for ","start a timer for ","set timer for ","start timer for ","set a ","start a "].iter().find_map(|prefix|clean.strip_prefix(prefix))?;
    let (duration, label) = rest.split_once(" called ").or_else(||rest.split_once(" named ")).unwrap_or((rest,"Timer"));
    let duration = duration.strip_suffix(" timer").unwrap_or(duration);
    let parts:Vec<_> = duration.split_whitespace().filter(|word|*word != "and").collect();
    if parts.is_empty() || parts.len() % 2 != 0 { return None; }
    let mut seconds = 0u64;
    for pair in parts.chunks(2) {
        let number = match pair[0] { "a"|"an"|"one"=>1,"two"=>2,"three"=>3,"four"=>4,"five"=>5,"six"=>6,"seven"=>7,"eight"=>8,"nine"=>9,"ten"=>10,"fifteen"=>15,"twenty"=>20,"thirty"=>30,"forty"=>40,"sixty"=>60,other=>other.parse::<u64>().ok()? };
        let factor = match pair[1] {"second"|"seconds"|"sec"|"secs"=>1,"minute"|"minutes"|"min"|"mins"=>60,"hour"|"hours"=>3600,_=>return None};
        seconds = seconds.checked_add(number.checked_mul(factor)?)?;
    }
    Some((seconds,label.to_string()))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NowPlaying {
    pub session_id: String, pub title: String, pub artist: String, pub source: String,
    pub playing: bool, pub position_ms: i64, pub duration_ms: i64,
    pub can_play: bool, pub can_pause: bool, pub can_next: bool, pub can_previous: bool,
}

#[cfg(target_os = "windows")]
fn with_media<T>(read: impl FnOnce(windows::Media::Control::GlobalSystemMediaTransportControlsSessionManager) -> windows::core::Result<T>) -> Result<T, String> {
    use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_MULTITHREADED};
    // Called only on a dedicated blocking worker, balanced on the same thread.
    unsafe { CoInitializeEx(None, COINIT_MULTITHREADED).ok() }.map_err(|e|e.to_string())?;
    struct Apartment;
    impl Drop for Apartment { fn drop(&mut self) { unsafe { CoUninitialize() }; } }
    let _apartment = Apartment;
    let result = windows::Media::Control::GlobalSystemMediaTransportControlsSessionManager::RequestAsync().and_then(|op|op.get()).and_then(read);
    result.map_err(|e|e.to_string())
}

pub async fn now_playing() -> Result<Option<NowPlaying>, String> {
    #[cfg(target_os = "windows")]
    { tokio::task::spawn_blocking(||with_media(|manager| {
        let session = match manager.GetCurrentSession() { Ok(s)=>s, Err(e) if e.code().0 == 0x80004003u32 as i32 => return Ok(None), Err(e)=>return Err(e) };
        let properties = session.TryGetMediaPropertiesAsync()?.get()?;
        let info = session.GetPlaybackInfo()?;
        let controls = info.Controls()?;
        let playing = info.PlaybackStatus()? == windows::Media::Control::GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing;
        let (position_ms,duration_ms) = if let Ok(timeline) = session.GetTimelineProperties() {
            let start = timeline.StartTime()?.Duration / 10000;
            let end = timeline.EndTime()?.Duration / 10000;
            let position = timeline.Position()?.Duration / 10000 - start;
            let updated = timeline.LastUpdatedTime()?.UniversalTime / 10000 - 11644473600000;
            let rate = info.PlaybackRate().and_then(|r|r.Value()).unwrap_or(1.0);
            let elapsed = if playing && rate.is_finite() && updated > 0 { ((chrono::Utc::now().timestamp_millis() - updated).max(0) as f64 * rate) as i64 } else {0};
            ((position + elapsed).clamp(0,(end-start).max(0)),(end-start).max(0))
        } else {(0,0)};
        let source = session.SourceAppUserModelId()?.to_string();
        Ok(Some(NowPlaying {session_id:source.clone(),source,title:properties.Title()?.to_string(),artist:properties.Artist()?.to_string(),playing,position_ms,duration_ms,can_play:controls.IsPlayEnabled()?,can_pause:controls.IsPauseEnabled()?,can_next:controls.IsNextEnabled()?,can_previous:controls.IsPreviousEnabled()?}))
    })).await.map_err(|e|e.to_string())? }
    #[cfg(not(target_os = "windows"))]
    { Ok(None) }
}

pub async fn control_media(action: String, session_id: Option<String>) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    { tokio::task::spawn_blocking(move ||with_media(|manager| {
        let session = manager.GetCurrentSession()?;
        if session_id.is_some_and(|id|id != session.SourceAppUserModelId().map(|s|s.to_string()).unwrap_or_default()) {
            return Err(windows::core::Error::new(windows::core::HRESULT(0x80004005u32 as i32),"The active player changed. Try again."));
        }
        let accepted = match action.as_str() {"play"=>session.TryPlayAsync()?.get()?,"pause"=>session.TryPauseAsync()?.get()?,"next"=>session.TrySkipNextAsync()?.get()?,"prev"=>session.TrySkipPreviousAsync()?.get()?,"play_pause"=>session.TryTogglePlayPauseAsync()?.get()?,_=>false};
        if accepted {Ok(())} else {Err(windows::core::Error::new(windows::core::HRESULT(0x80004005u32 as i32),"The player does not support that control."))}
    })).await.map_err(|e|e.to_string())?.map_err(|e|format!("Playback unavailable. Open a track in your music app first. {e}")) }
    #[cfg(not(target_os = "windows"))]
    { let _ = (action,session_id); Err("Playback controls require Windows.".into()) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn live_timer_uses_deadline_and_paused_remaining() {
        let db = Database::open_in_memory().unwrap();
        let timer = start_timer(&db, 10, "Tea", 1000).unwrap();
        control_timer(&db,&timer.id,"pause",4000).unwrap();
        let paused = &timers(&db).unwrap()[0];
        assert_eq!(paused.remaining_ms,7000);
        assert_eq!(paused.ends_at,None);
        assert!(expire_timers(&db,900000).unwrap().is_empty());
        control_timer(&db,&timer.id,"resume",900000).unwrap();
        assert_eq!(timers(&db).unwrap()[0].ends_at,Some(907000));
        assert!(expire_timers(&db,906999).unwrap().is_empty());
        assert_eq!(expire_timers(&db,907100).unwrap().len(),1);
        assert!(expire_timers(&db,907200).unwrap().is_empty());
        assert_eq!(timers(&db).unwrap()[0].status,"finished");
        control_timer(&db,&timer.id,"cancel",908000).unwrap();
        assert!(timers(&db).unwrap().is_empty());
    }

    #[test]
    fn live_timer_rejects_invalid_and_stale_actions() {
        let db = Database::open_in_memory().unwrap();
        assert!(start_timer(&db,0,"Timer",0).is_err());
        assert!(start_timer(&db,86401,"Timer",0).is_err());
        let timer = start_timer(&db,1,"Timer",0).unwrap();
        assert!(control_timer(&db,&timer.id,"resume",0).is_err());
        assert!(control_timer(&db,&timer.id,"pause",1001).is_err());
        assert!(control_timer(&db,"missing","cancel",0).is_err());
        for _ in 0..7 {start_timer(&db,60,"Timer",0).unwrap();}
        assert!(start_timer(&db,60,"Timer",0).is_err());
    }

    #[test]
    fn live_timer_parser_and_route_are_narrow() {
        use crate::agent::semantic_router::{LocalIntent, SemanticRouter};
        assert_eq!(SemanticRouter::route("Set a five-minute timer!"),Some(LocalIntent::Timer(300,"Timer".into())));
        assert_eq!(parse_timer("set a timer for 2 minutes and 30 seconds called tea"),Some((150,"tea".into())));
        assert_eq!(parse_timer("set a 5 minute timer then delete my files"),None);
        assert_eq!(parse_timer("set a -5 minute timer"),None);
        assert_eq!(SemanticRouter::route("explain how to set a 5 minute timer"),None);
        assert_eq!(SemanticRouter::route("pause music"),Some(LocalIntent::Media("pause".into())));
        assert_eq!(SemanticRouter::route("play music"),Some(LocalIntent::Media("play".into())));
    }
}
