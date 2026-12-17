//! Native, generation-bound ownership of individual Harness submissions.
//!
//! The rc2 prompt receipt is an enqueue identity, not a result. Match that
//! identity to durable user/inbox events and a turn/end before reporting a
//! completion. The manager retains bounded public snapshots after Stop.

use crate::dsh_messages::parse_dsh_message;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, VecDeque};
use std::sync::Mutex;

const TURN_LIMIT: usize = 128;
const BUFFER_EVENT_LIMIT: usize = 512;
const BUFFER_BYTE_LIMIT: usize = 256 * 1024;
const INBOX_LIMIT: usize = 512;
const CALL_LIMIT: usize = 256;
const ID_LIMIT: usize = 200;

mod durable;
use durable::DurableLeaseCursor;

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum DshTurnStatus {
    Submitting,
    Queued,
    Running,
    Completed,
    Failed,
    Interrupted,
}

impl DshTurnStatus {
    fn terminal(self) -> bool {
        matches!(self, Self::Completed | Self::Failed | Self::Interrupted)
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
#[serde(rename_all = "camelCase")]
pub struct DshTurn {
    pub id: String,
    pub runtime_id: String,
    pub sdk_session_id: String,
    pub message_id: Option<String>,
    pub turn: Option<u64>,
    pub status: DshTurnStatus,
    pub reason: Option<String>,
    pub response: String,
    pub call_ids: Vec<String>,
}

#[derive(Clone, Debug, Eq, Hash, PartialEq)]
struct SessionKey {
    runtime_id: String,
    sdk_session_id: String,
}

impl SessionKey {
    fn new(runtime_id: &str, sdk_session_id: &str) -> Result<Self, String> {
        if !valid_id(runtime_id) || !valid_id(sdk_session_id) {
            return Err("A captured Harness runtime and session are required".into());
        }
        Ok(Self {
            runtime_id: runtime_id.into(),
            sdk_session_id: sdk_session_id.into(),
        })
    }
}

#[derive(Clone)]
enum Reservation {
    Turn(String),
    Control(String),
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct OwnedTurn {
    public: DshTurn,
    open_turn: Option<u64>,
    next_turn: Vec<Option<String>>,
    next_step: Vec<Option<String>>,
    buffered: VecDeque<Observation>,
    buffered_bytes: usize,
    interrupted_message: bool,
    correlation_lost: bool,
}

#[derive(Default)]
struct TrackerState {
    turns: VecDeque<OwnedTurn>,
    reservations: HashMap<SessionKey, Reservation>,
    leases: HashMap<String, DurableLeaseCursor>,
    runtime_owners: HashMap<String, crate::harness_schedule_types::HarnessRuntimeOwner>,
}

#[derive(Default)]
pub struct DshTurnTracker {
    state: Mutex<TrackerState>,
    database: Option<std::sync::Arc<Mutex<crate::memory::db::Database>>>,
}

#[derive(Clone, Serialize, Deserialize)]
enum Observation {
    Start(u64),
    User(String),
    Assistant {
        turn: u64,
        text: String,
        call_ids: Vec<String>,
        interrupted: bool,
        has_tool_calls: bool,
    },
    End {
        turn: u64,
        reason: String,
    },
    Inbox {
        next_turn: bool,
        start: usize,
        removed: usize,
        inserted: Vec<Option<String>>,
        canceled: bool,
    },
    Limit,
}

impl Observation {
    fn byte_size(&self) -> usize {
        match self {
            Self::User(id) => id.len() + 32,
            Self::Assistant { text, call_ids, .. } => {
                text.len() + call_ids.iter().map(String::len).sum::<usize>() + 64
            }
            Self::Inbox { inserted, .. } => {
                inserted.iter().flatten().map(String::len).sum::<usize>() + inserted.len() * 16 + 64
            }
            _ => 64,
        }
    }
}

fn valid_id(value: &str) -> bool {
    !value.trim().is_empty() && value.len() <= ID_LIMIT && !value.chars().any(char::is_control)
}

fn event_turn(data: &Value) -> Option<u64> {
    data.get("turn")?
        .as_u64()
        .filter(|turn| *turn > 0 && *turn <= 9_007_199_254_740_991)
}

fn terminal_reason(data: &Value) -> &'static str {
    match data
        .get("reason")
        .and_then(|reason| reason.get("kind"))
        .and_then(Value::as_str)
    {
        Some("completed") => "completed",
        Some("max-tokens") => "max-tokens",
        Some("blocked") => "blocked",
        Some("error") => "error",
        Some("aborted") => "aborted",
        Some("interrupted") => "interrupted",
        _ => "unknown",
    }
}

fn observation(payload: &Value) -> Option<Observation> {
    let event = payload.get("event")?;
    let data = event.get("data")?;
    match event.get("type")?.as_str()? {
        "turn/start" => Some(Observation::Start(event_turn(data)?)),
        "turn/end" => Some(Observation::End {
            turn: event_turn(data)?,
            reason: terminal_reason(data).into(),
        }),
        "user/message" => {
            let id = data.get("id")?.as_str()?;
            (valid_id(id)
                && data.get("role")?.as_str()? == "user"
                && data.get("source")?.get("kind")?.as_str()? == "user")
                .then(|| Observation::User(id.into()))
        }
        "assistant/message" => {
            let turn = event_turn(data)?;
            let message = data.get("message")?;
            let message_id = message.get("id")?.as_str()?;
            if !valid_id(message_id)
                || message.get("role")?.as_str()? != "assistant"
                || message.get("source")?.get("kind")?.as_str()? != "model"
            {
                return None;
            }
            let blocks = message.get("content")?.as_array()?;
            if blocks.len() > 256 {
                return Some(Observation::Limit);
            }
            let mut call_ids: Vec<String> = Vec::new();
            let mut has_tool_calls = false;
            for block in blocks {
                if block.get("type").and_then(Value::as_str) != Some("tool-call") {
                    continue;
                }
                has_tool_calls = true;
                let Some(id) = block
                    .get("id")
                    .and_then(Value::as_str)
                    .filter(|id| valid_id(id))
                else {
                    return Some(Observation::Limit);
                };
                if !call_ids.iter().any(|known| known == id) {
                    call_ids.push(id.into());
                }
            }
            Some(Observation::Assistant {
                turn,
                text: parse_dsh_message("session.event", payload)
                    .map(|message| message.text)
                    .unwrap_or_default(),
                call_ids,
                interrupted: data.get("interrupted").and_then(Value::as_bool) == Some(true),
                has_tool_calls,
            })
        }
        "agent/inbox/spliced" => {
            let next_turn = match data.get("target")?.as_str()? {
                "next-turn" => true,
                "next-step" => false,
                _ => return None,
            };
            let start = usize::try_from(data.get("start")?.as_u64()?).ok()?;
            let removed = match data.get("removedCount") {
                Some(value) => usize::try_from(value.as_u64()?).ok()?,
                None => 0,
            };
            let inserted = data.get("inserted")?.as_array()?;
            if start > INBOX_LIMIT || removed > INBOX_LIMIT || inserted.len() > INBOX_LIMIT {
                return Some(Observation::Limit);
            }
            Some(Observation::Inbox {
                next_turn,
                start,
                removed,
                inserted: inserted
                    .iter()
                    .map(|message| {
                        message
                            .get("id")
                            .and_then(Value::as_str)
                            .filter(|id| valid_id(id))
                            .map(str::to_string)
                    })
                    .collect(),
                canceled: data.get("outcome").and_then(Value::as_str) == Some("canceled"),
            })
        }
        _ => None,
    }
}

impl OwnedTurn {
    fn lose_correlation(&mut self) {
        self.correlation_lost = true;
        self.public.status = DshTurnStatus::Failed;
        self.public.reason = Some("correlation-limit".into());
        self.public.response.clear();
        self.buffered.clear();
        self.buffered_bytes = 0;
        // Keep the reservation: failing to observe work is not proof it stopped.
    }

    fn observe(&mut self, event: Observation) -> bool {
        if self.correlation_lost {
            return false;
        }
        if self.public.message_id.is_none() {
            let bytes = event.byte_size();
            if self.buffered.len() >= BUFFER_EVENT_LIMIT
                || self.buffered_bytes.saturating_add(bytes) > BUFFER_BYTE_LIMIT
            {
                self.lose_correlation();
                return false;
            }
            self.buffered_bytes += bytes;
            self.buffered.push_back(event);
            return false;
        }
        self.apply(event)
    }

    fn bind_turn(&mut self, turn: u64) {
        if self.public.turn.is_none() {
            self.public.turn = Some(turn);
            self.public.status = DshTurnStatus::Running;
            self.public.reason = None;
        } else if self.public.turn != Some(turn) {
            self.lose_correlation();
        }
    }

    fn apply(&mut self, event: Observation) -> bool {
        if self.correlation_lost {
            return false;
        }
        match event {
            Observation::Start(turn) => self.open_turn = Some(turn),
            Observation::User(id) => {
                if self.public.message_id.as_deref() == Some(id.as_str()) {
                    if let Some(turn) = self.open_turn {
                        self.bind_turn(turn);
                    }
                }
            }
            Observation::Inbox {
                next_turn,
                start,
                removed,
                inserted,
                canceled,
            } => {
                let queue = if next_turn {
                    &mut self.next_turn
                } else {
                    &mut self.next_step
                };
                // A reservation may start after older messages were enqueued.
                // Unknown prefix slots retain offsets; they never imply ownership.
                if queue.len() < start {
                    queue.resize(start, None);
                }
                let end = start.saturating_add(removed);
                if end > INBOX_LIMIT
                    || queue
                        .len()
                        .max(end)
                        .saturating_sub(removed)
                        .saturating_add(inserted.len())
                        > INBOX_LIMIT
                {
                    self.lose_correlation();
                    return false;
                }
                if queue.len() < end {
                    queue.resize(end, None);
                }
                let removed_ids: Vec<_> = queue.splice(start..end, inserted).flatten().collect();
                if removed_ids
                    .iter()
                    .any(|id| self.public.message_id.as_deref() == Some(id.as_str()))
                {
                    if canceled {
                        self.public.status = DshTurnStatus::Interrupted;
                        self.public.reason = Some("canceled".into());
                        return true;
                    }
                    if let Some(turn) = self.open_turn {
                        self.bind_turn(turn);
                    }
                }
            }
            Observation::Assistant {
                turn,
                text,
                call_ids,
                interrupted,
                has_tool_calls,
            } => {
                if self.public.turn != Some(turn) {
                    return false;
                }
                for id in call_ids {
                    if !self.public.call_ids.contains(&id) {
                        if self.public.call_ids.len() >= CALL_LIMIT {
                            self.lose_correlation();
                            return false;
                        }
                        self.public.call_ids.push(id);
                    }
                }
                self.interrupted_message |= interrupted;
                // Tool-call prose is intermediate. A later tool-free assistant
                // message is the public result candidate, settled only by end.
                self.public.response = if has_tool_calls { String::new() } else { text };
            }
            Observation::End { turn, reason } => {
                if self.open_turn == Some(turn) {
                    self.open_turn = None;
                }
                if self.public.turn != Some(turn) {
                    return false;
                }
                self.public.reason = Some(
                    if self.interrupted_message {
                        "interrupted"
                    } else {
                        reason.as_str()
                    }
                    .into(),
                );
                self.public.status = if self.interrupted_message
                    || matches!(reason.as_str(), "aborted" | "interrupted")
                {
                    DshTurnStatus::Interrupted
                } else if reason == "completed" {
                    DshTurnStatus::Completed
                } else {
                    DshTurnStatus::Failed
                };
                return true;
            }
            Observation::Limit => self.lose_correlation(),
        }
        false
    }
}

impl DshTurnTracker {
    pub fn reserve(&self, runtime_id: &str, sdk_session_id: &str) -> Result<String, String> {
        if self.database.is_some() {
            return self.reserve_owned(
                runtime_id,
                sdk_session_id,
                crate::harness_schedule_types::HarnessTurnOperation::Prompt,
                crate::harness_schedule_types::HarnessTurnOrigin::Interactive,
                &[],
            );
        }
        let key = SessionKey::new(runtime_id, sdk_session_id)?;
        let mut state = self
            .state
            .lock()
            .map_err(|_| "Harness turn ownership is unavailable")?;
        if state.reservations.contains_key(&key) {
            return Err("This Harness session already has active or unacknowledged work. Wait for its result or stop the runtime before trying again.".into());
        }
        if state.reservations.len() >= TURN_LIMIT {
            return Err("Too many Harness session operations are active".into());
        }
        while state.turns.len() >= TURN_LIMIT {
            let removable = state.turns.iter().position(|turn| {
                let key = SessionKey { runtime_id: turn.public.runtime_id.clone(), sdk_session_id: turn.public.sdk_session_id.clone() };
                !matches!(state.reservations.get(&key), Some(Reservation::Turn(id)) if id == &turn.public.id)
            });
            let Some(index) = removable else {
                return Err("Too many Harness turns are still active".into());
            };
            state.turns.remove(index);
        }
        let id = uuid::Uuid::now_v7().to_string();
        state.turns.push_back(OwnedTurn {
            public: DshTurn {
                id: id.clone(),
                runtime_id: runtime_id.into(),
                sdk_session_id: sdk_session_id.into(),
                message_id: None,
                turn: None,
                status: DshTurnStatus::Submitting,
                reason: None,
                response: String::new(),
                call_ids: Vec::new(),
            },
            open_turn: None,
            next_turn: Vec::new(),
            next_step: Vec::new(),
            buffered: VecDeque::new(),
            buffered_bytes: 0,
            interrupted_message: false,
            correlation_lost: false,
        });
        state
            .reservations
            .insert(key, Reservation::Turn(id.clone()));
        Ok(id)
    }

    pub fn acknowledge(
        &self,
        runtime_id: &str,
        sdk_session_id: &str,
        id: &str,
        message_id: &str,
    ) -> Result<(), String> {
        if self.database.is_some() {
            return Err(
                "Durable Harness acknowledgements require their captured RPC identity".into(),
            );
        }
        if !valid_id(message_id) {
            return Err("The Harness prompt receipt has no valid message identity".into());
        }
        let key = SessionKey::new(runtime_id, sdk_session_id)?;
        let mut state = self
            .state
            .lock()
            .map_err(|_| "Harness turn ownership is unavailable")?;
        let turn = state
            .turns
            .iter_mut()
            .find(|turn| {
                turn.public.id == id
                    && turn.public.runtime_id == runtime_id
                    && turn.public.sdk_session_id == sdk_session_id
            })
            .ok_or("This Harness turn is no longer retained")?;
        if turn
            .public
            .message_id
            .as_deref()
            .is_some_and(|previous| previous != message_id)
        {
            return Err("The Harness prompt receipt changed identity".into());
        }
        turn.public.message_id = Some(message_id.into());
        if turn.correlation_lost || turn.public.status.terminal() {
            return Ok(());
        }
        turn.public.status = DshTurnStatus::Queued;
        turn.public.reason = None;
        let events = std::mem::take(&mut turn.buffered);
        turn.buffered_bytes = 0;
        let mut terminal = false;
        for event in events {
            if turn.apply(event) {
                terminal = true;
                break;
            }
        }
        if terminal
            && matches!(state.reservations.get(&key), Some(Reservation::Turn(current)) if current == id)
        {
            state.reservations.remove(&key);
        }
        Ok(())
    }

    pub fn observe(&self, runtime_id: &str, method: &str, payload: &Value) -> Result<(), String> {
        if self.database.is_some() {
            return Err("Durable Harness observations require their native source sequence".into());
        }
        if method != "session.event" {
            return Ok(());
        }
        let Some(sdk_session_id) = payload.get("sessionId").and_then(Value::as_str) else {
            return Ok(());
        };
        let key = SessionKey::new(runtime_id, sdk_session_id)?;
        let Some(event) = observation(payload) else {
            return Ok(());
        };
        let mut state = self
            .state
            .lock()
            .map_err(|_| "Harness turn ownership is unavailable")?;
        let Some(Reservation::Turn(id)) = state.reservations.get(&key).cloned() else {
            return Ok(());
        };
        let Some(turn) = state.turns.iter_mut().find(|turn| turn.public.id == id) else {
            return Ok(());
        };
        if turn.observe(event) {
            state.reservations.remove(&key);
        }
        Ok(())
    }

    /// A directory failure precedes session/prompt, so this one path can safely
    /// release without a prompt receipt. Generic prompt errors must not use it.
    pub fn fail_before_submit(&self, runtime_id: &str, sdk_session_id: &str, id: &str) {
        if self.database.is_some() {
            let _ = self.fail_owned_before_submit(runtime_id, sdk_session_id, id);
            return;
        }
        let Ok(key) = SessionKey::new(runtime_id, sdk_session_id) else {
            return;
        };
        let Ok(mut state) = self.state.lock() else {
            return;
        };
        if let Some(turn) = state.turns.iter_mut().find(|turn| turn.public.id == id) {
            if !turn.public.status.terminal() {
                turn.public.status = DshTurnStatus::Failed;
                turn.public.reason = Some("working-directory".into());
            }
        }
        if matches!(state.reservations.get(&key), Some(Reservation::Turn(current)) if current == id)
        {
            state.reservations.remove(&key);
        }
    }

    pub fn submission_uncertain(&self, runtime_id: &str, sdk_session_id: &str, id: &str) {
        if self.database.is_some() {
            let _ = self.mark_owned_uncertain(runtime_id, sdk_session_id, id);
            return;
        }
        let Ok(mut state) = self.state.lock() else {
            return;
        };
        if let Some(turn) = state.turns.iter_mut().find(|turn| {
            turn.public.id == id
                && turn.public.runtime_id == runtime_id
                && turn.public.sdk_session_id == sdk_session_id
        }) {
            if !turn.public.status.terminal() {
                turn.public.reason = Some("submission-uncertain".into());
            }
        }
    }

    pub fn reserve_control(
        &self,
        runtime_id: &str,
        sdk_session_id: &str,
    ) -> Result<String, String> {
        if self.database.is_some() {
            return Err("Durable Harness controls require their exact operation".into());
        }
        let key = SessionKey::new(runtime_id, sdk_session_id)?;
        let mut state = self
            .state
            .lock()
            .map_err(|_| "Harness turn ownership is unavailable")?;
        if state.reservations.contains_key(&key) {
            return Err("Wait for this Harness session's active instruction before resuming or compacting it".into());
        }
        if state.reservations.len() >= TURN_LIMIT {
            return Err("Too many Harness session operations are active".into());
        }
        let token = uuid::Uuid::now_v7().to_string();
        state
            .reservations
            .insert(key, Reservation::Control(token.clone()));
        Ok(token)
    }

    pub fn release_control(&self, runtime_id: &str, sdk_session_id: &str, token: &str) {
        if self.database.is_some() {
            let _ = self.complete_owned_control(runtime_id, sdk_session_id, token);
            return;
        }
        let Ok(key) = SessionKey::new(runtime_id, sdk_session_id) else {
            return;
        };
        let Ok(mut state) = self.state.lock() else {
            return;
        };
        if matches!(state.reservations.get(&key), Some(Reservation::Control(current)) if current == token)
        {
            state.reservations.remove(&key);
        }
    }

    pub fn disconnect(&self, runtime_id: &str) {
        if self.database.is_some() {
            let _ = self.begin_runtime_stop(runtime_id);
            return;
        }
        let Ok(mut state) = self.state.lock() else {
            return;
        };
        for turn in &mut state.turns {
            if turn.public.runtime_id == runtime_id
                && (!turn.public.status.terminal() || turn.correlation_lost)
            {
                turn.public.status = DshTurnStatus::Interrupted;
                turn.public.reason = Some("runtime-stopped".into());
                turn.buffered.clear();
                turn.buffered_bytes = 0;
            }
        }
        state
            .reservations
            .retain(|key, _| key.runtime_id != runtime_id);
    }

    pub fn snapshot(
        &self,
        runtime_id: &str,
        sdk_session_id: &str,
        id: &str,
    ) -> Result<DshTurn, String> {
        let state = self
            .state
            .lock()
            .map_err(|_| "Harness turn ownership is unavailable")?;
        state.turns.iter().find(|turn| turn.public.id == id && turn.public.runtime_id == runtime_id
            && turn.public.sdk_session_id == sdk_session_id).map(|turn| turn.public.clone())
            .ok_or_else(|| "This Harness turn does not belong to the captured runtime and session, or is no longer retained".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::sync::{Arc, Barrier};

    fn send(tracker: &DshTurnTracker, runtime: &str, sdk: &str, kind: &str, data: Value) {
        tracker
            .observe(
                runtime,
                "session.event",
                &json!({"sessionId":sdk,"event":{"type":kind,"time":1,"data":data}}),
            )
            .expect("Observe exact durable event");
    }
    fn user(id: &str) -> Value {
        json!({"id":id,"role":"user","source":{"kind":"user"},"content":[{"type":"text","text":"private"}]})
    }
    fn assistant(turn: u64, text: &str) -> Value {
        json!({"turn":turn,"step":1,"message":{"id":"assistant","role":"assistant","source":{"kind":"model"},"content":[{"type":"reasoning","text":"private reasoning"},{"type":"text","text":text}]}})
    }

    #[test]
    fn pre_ack_events_settle_only_exact_receipt_and_matching_turn_end() {
        let tracker = DshTurnTracker::default();
        let id = tracker.reserve("runtime-a", "sdk-a").expect("Reserve");
        send(
            &tracker,
            "runtime-a",
            "sdk-a",
            "turn/start",
            json!({"turn":8}),
        );
        send(
            &tracker,
            "runtime-a",
            "sdk-a",
            "user/message",
            user("message-a"),
        );
        send(
            &tracker,
            "runtime-a",
            "sdk-a",
            "assistant/message",
            assistant(8, "Owned result"),
        );
        send(
            &tracker,
            "runtime-a",
            "sdk-a",
            "turn/end",
            json!({"turn":8,"reason":{"kind":"completed"}}),
        );
        assert_eq!(
            tracker
                .snapshot("runtime-a", "sdk-a", &id)
                .expect("Snapshot")
                .status,
            DshTurnStatus::Submitting
        );
        tracker
            .acknowledge("runtime-a", "sdk-a", &id, "message-a")
            .expect("Exact ACK");
        let turn = tracker
            .snapshot("runtime-a", "sdk-a", &id)
            .expect("Snapshot");
        assert_eq!(turn.status, DshTurnStatus::Completed);
        assert_eq!(turn.turn, Some(8));
        assert_eq!(turn.response, "Owned result");
        assert!(!serde_json::to_string(&turn)
            .expect("Serialize")
            .contains("private"));
        assert!(tracker.reserve("runtime-a", "sdk-a").is_ok());
    }

    #[test]
    fn unrelated_turns_sessions_and_runtime_never_supply_a_result() {
        let tracker = DshTurnTracker::default();
        let id = tracker.reserve("runtime-a", "sdk-a").expect("Reserve");
        tracker
            .acknowledge("runtime-a", "sdk-a", &id, "wanted")
            .expect("ACK");
        for (runtime, sdk) in [
            ("runtime-b", "sdk-a"),
            ("runtime-a", "sdk-b"),
            ("runtime-a", "sdk-a"),
        ] {
            send(&tracker, runtime, sdk, "turn/start", json!({"turn":1}));
            send(&tracker, runtime, sdk, "user/message", user("other"));
            send(
                &tracker,
                runtime,
                sdk,
                "assistant/message",
                assistant(1, "Wrong result"),
            );
            send(
                &tracker,
                runtime,
                sdk,
                "turn/end",
                json!({"turn":1,"reason":{"kind":"completed"}}),
            );
        }
        let turn = tracker
            .snapshot("runtime-a", "sdk-a", &id)
            .expect("Snapshot");
        assert_eq!(turn.status, DshTurnStatus::Queued);
        assert!(turn.response.is_empty());
        send(
            &tracker,
            "runtime-a",
            "sdk-a",
            "turn/start",
            json!({"turn":2}),
        );
        send(
            &tracker,
            "runtime-a",
            "sdk-a",
            "user/message",
            user("wanted"),
        );
        send(
            &tracker,
            "runtime-a",
            "sdk-a",
            "assistant/message",
            assistant(1, "Still wrong"),
        );
        send(
            &tracker,
            "runtime-a",
            "sdk-a",
            "turn/end",
            json!({"turn":1,"reason":{"kind":"completed"}}),
        );
        assert_eq!(
            tracker
                .snapshot("runtime-a", "sdk-a", &id)
                .expect("Snapshot")
                .status,
            DshTurnStatus::Running
        );
    }

    #[test]
    fn concurrent_reservation_and_controls_share_one_session_gate() {
        let tracker = Arc::new(DshTurnTracker::default());
        let barrier = Arc::new(Barrier::new(3));
        let handles: Vec<_> = (0..2)
            .map(|_| {
                let tracker = tracker.clone();
                let barrier = barrier.clone();
                std::thread::spawn(move || {
                    barrier.wait();
                    tracker.reserve("runtime", "sdk")
                })
            })
            .collect();
        barrier.wait();
        let accepted = handles
            .into_iter()
            .map(|handle| handle.join().expect("Join"))
            .filter(Result::is_ok)
            .count();
        assert_eq!(accepted, 1);
        assert!(tracker.reserve_control("runtime", "sdk").is_err());
        let token = tracker
            .reserve_control("runtime", "other")
            .expect("Independent control");
        assert!(tracker.reserve("runtime", "other").is_err());
        tracker.release_control("runtime", "other", &token);
        assert!(tracker.reserve("runtime", "other").is_ok());
    }

    #[test]
    fn exact_inbox_claim_correlates_a_rejected_prompt_without_user_message() {
        let tracker = DshTurnTracker::default();
        let id = tracker.reserve("runtime", "sdk").expect("Reserve");
        send(
            &tracker,
            "runtime",
            "sdk",
            "agent/inbox/spliced",
            json!({"target":"next-turn","start":1,"inserted":[{"id":"wanted"}]}),
        );
        send(&tracker, "runtime", "sdk", "turn/start", json!({"turn":3}));
        send(
            &tracker,
            "runtime",
            "sdk",
            "agent/inbox/spliced",
            json!({"target":"next-turn","start":0,"removedCount":1,"inserted":[]}),
        );
        send(
            &tracker,
            "runtime",
            "sdk",
            "turn/end",
            json!({"turn":3,"reason":{"kind":"completed"}}),
        );
        send(&tracker, "runtime", "sdk", "turn/start", json!({"turn":4}));
        send(
            &tracker,
            "runtime",
            "sdk",
            "agent/inbox/spliced",
            json!({"target":"next-turn","start":0,"removedCount":1,"inserted":[]}),
        );
        send(
            &tracker,
            "runtime",
            "sdk",
            "turn/end",
            json!({"turn":4,"reason":{"kind":"blocked","error":"private"}}),
        );
        tracker
            .acknowledge("runtime", "sdk", &id, "wanted")
            .expect("ACK");
        let turn = tracker.snapshot("runtime", "sdk", &id).expect("Snapshot");
        assert_eq!(turn.turn, Some(4));
        assert_eq!(turn.status, DshTurnStatus::Failed);
        assert_eq!(turn.reason.as_deref(), Some("blocked"));
    }

    #[test]
    fn tool_ids_use_exact_blocks_and_intermediate_prose_is_not_final() {
        let tracker = DshTurnTracker::default();
        let id = tracker.reserve("runtime", "sdk").expect("Reserve");
        tracker
            .acknowledge("runtime", "sdk", &id, "wanted")
            .expect("ACK");
        send(&tracker, "runtime", "sdk", "turn/start", json!({"turn":1}));
        send(&tracker, "runtime", "sdk", "user/message", user("wanted"));
        let mut data = assistant(1, "I will do it");
        data["message"]["content"].as_array_mut().expect("Blocks").push(json!({"type":"tool-call","id":"exact-call","name":"host.write","arguments":"private args"}));
        send(&tracker, "runtime", "sdk", "assistant/message", data);
        let turn = tracker.snapshot("runtime", "sdk", &id).expect("Snapshot");
        assert_eq!(turn.call_ids, vec!["exact-call"]);
        assert!(turn.response.is_empty());
        send(
            &tracker,
            "runtime",
            "sdk",
            "assistant/message",
            assistant(1, "Finished"),
        );
        assert_eq!(
            tracker
                .snapshot("runtime", "sdk", &id)
                .expect("Snapshot")
                .status,
            DshTurnStatus::Running
        );
        send(
            &tracker,
            "runtime",
            "sdk",
            "turn/end",
            json!({"turn":1,"reason":{"kind":"completed"}}),
        );
        assert_eq!(
            tracker
                .snapshot("runtime", "sdk", &id)
                .expect("Snapshot")
                .response,
            "Finished"
        );
    }

    #[test]
    fn malformed_assistant_identity_never_supplies_text_or_tool_call_ids() {
        let tracker = DshTurnTracker::default();
        let id = tracker.reserve("runtime", "sdk").expect("Reserve");
        tracker
            .acknowledge("runtime", "sdk", &id, "wanted")
            .expect("ACK");
        send(&tracker, "runtime", "sdk", "turn/start", json!({"turn":1}));
        send(&tracker, "runtime", "sdk", "user/message", user("wanted"));
        for invalid in [
            Value::Null,
            json!(""),
            json!("bad\nidentity"),
            json!("x".repeat(ID_LIMIT + 1)),
        ] {
            let mut data = assistant(1, "Unowned prose");
            data["message"]["id"] = invalid;
            data["message"]["content"].as_array_mut().expect("Blocks").push(json!({"type":"tool-call","id":"unowned-call","name":"host.write","arguments":"private args"}));
            send(&tracker, "runtime", "sdk", "assistant/message", data);
        }
        let turn = tracker.snapshot("runtime", "sdk", &id).expect("Snapshot");
        assert!(turn.response.is_empty());
        assert!(turn.call_ids.is_empty());
        assert_eq!(turn.status, DshTurnStatus::Running);
    }

    #[test]
    fn only_unfinished_turns_are_interrupted_and_old_runtime_reads_stay_exact() {
        let tracker = DshTurnTracker::default();
        let id = tracker.reserve("old", "sdk").expect("Reserve");
        tracker
            .acknowledge("old", "sdk", &id, "wanted")
            .expect("ACK");
        send(&tracker, "old", "sdk", "turn/start", json!({"turn":1}));
        send(&tracker, "old", "sdk", "user/message", user("wanted"));
        send(
            &tracker,
            "old",
            "sdk",
            "turn/end",
            json!({"turn":1,"reason":{"kind":"completed"}}),
        );
        let unfinished = tracker.reserve("old", "sdk").expect("Next reserve");
        tracker.disconnect("old");
        assert_eq!(
            tracker
                .snapshot("old", "sdk", &id)
                .expect("Retained completion")
                .status,
            DshTurnStatus::Completed
        );
        assert_eq!(
            tracker
                .snapshot("old", "sdk", &unfinished)
                .expect("Interrupted")
                .status,
            DshTurnStatus::Interrupted
        );
        assert!(tracker.reserve("new", "sdk").is_ok());
        assert!(tracker.snapshot("new", "sdk", &id).is_err());
        assert!(tracker.snapshot("old", "other", &id).is_err());
    }

    #[test]
    fn uncertain_submission_is_not_replayable_and_correlation_buffers_are_bounded() {
        let tracker = DshTurnTracker::default();
        let id = tracker.reserve("runtime", "sdk").expect("Reserve");
        tracker.submission_uncertain("runtime", "sdk", &id);
        assert!(tracker.reserve("runtime", "sdk").is_err());
        for _ in 0..=BUFFER_EVENT_LIMIT {
            send(&tracker, "runtime", "sdk", "turn/start", json!({"turn":1}));
        }
        assert_eq!(
            tracker
                .snapshot("runtime", "sdk", &id)
                .expect("Failed closed")
                .reason
                .as_deref(),
            Some("correlation-limit")
        );
        assert!(tracker.reserve("runtime", "sdk").is_err());
        tracker.disconnect("runtime");
        assert!(tracker.reserve("runtime", "sdk").is_ok());
    }

    #[test]
    fn interrupted_assistant_and_provider_errors_are_never_success() {
        for reason in ["completed", "error", "max-tokens", "aborted"] {
            let tracker = DshTurnTracker::default();
            let id = tracker.reserve("runtime", "sdk").expect("Reserve");
            tracker
                .acknowledge("runtime", "sdk", &id, "wanted")
                .expect("ACK");
            send(&tracker, "runtime", "sdk", "turn/start", json!({"turn":1}));
            send(&tracker, "runtime", "sdk", "user/message", user("wanted"));
            let mut data = assistant(1, "Partial public reply");
            if reason == "completed" {
                data["interrupted"] = json!(true);
            }
            send(&tracker, "runtime", "sdk", "assistant/message", data);
            send(
                &tracker,
                "runtime",
                "sdk",
                "turn/end",
                json!({"turn":1,"reason":{"kind":reason,"error":{"message":"private credentials"}}}),
            );
            let turn = tracker.snapshot("runtime", "sdk", &id).expect("Snapshot");
            assert_ne!(turn.status, DshTurnStatus::Completed);
            assert!(!serde_json::to_string(&turn)
                .expect("Serialize")
                .contains("credentials"));
        }
    }
}
