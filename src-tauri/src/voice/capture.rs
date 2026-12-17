use crate::agent::{loop_legacy::AgentCore, machine::HarnessKernel};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, Stdio};
use std::sync::{Arc, Condvar, Mutex, RwLock};
use std::time::{Duration, Instant};
use tauri::{Emitter, Manager};

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct SpeechStatus {
    #[serde(rename = "recordingId")]
    pub recording_id: Option<String>,
    pub status: String,
    pub error: Option<String>,
    pub rms: f32,
    pub partial_available: bool,
    pub startup_ms: Option<f64>,
    pub metrics: Option<Value>,
    pub generation: u64,
    #[serde(skip)]
    finish_requested: bool,
}
impl Default for SpeechStatus {
    fn default() -> Self {
        Self {
            recording_id: None,
            status: "disabled".into(),
            error: None,
            rms: 0.0,
            partial_available: false,
            startup_ms: None,
            metrics: None,
            generation: 0,
            finish_requested: false,
        }
    }
}

/// Reserved before a blocking startup is scheduled. A reader can only emit
/// transcripts for the process/recording captured here, never the latest UI.
#[derive(Clone, Debug)]
pub struct CaptureRequest {
    recording_id: String,
    generation: u64,
}

impl CaptureRequest {
    fn owns(&self, status: &SpeechStatus) -> bool {
        status.generation == self.generation
            && status.recording_id.as_deref() == Some(self.recording_id.as_str())
    }
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
struct SpeechTranscriptEvent {
    recording_id: String,
    text: String,
}

fn transcript_event(
    request: &CaptureRequest,
    status: &SpeechStatus,
    event: &Value,
) -> Option<SpeechTranscriptEvent> {
    if !request.owns(status)
        || status.status != "ready"
        || !matches!(event["type"].as_str(), Some("partial" | "final"))
    {
        return None;
    }
    let text = event["text"].as_str()?.trim();
    if text.is_empty() || text.len() > 65_536 {
        return None;
    }
    Some(SpeechTranscriptEvent {
        recording_id: request.recording_id.clone(),
        text: text.to_string(),
    })
}

fn capture_started(request: &CaptureRequest, status: &SpeechStatus) -> bool {
    request.owns(status)
        && (status.status == "ready"
            || (status.status == "disabled"
                && status.finish_requested
                && status.startup_ms.is_some()))
}

fn finish_child(child: &Mutex<Option<(u64, Child)>>, generation: u64) -> Result<(), String> {
    let mut child = child.lock().map_err(|error| error.to_string())?;
    let (_, process) = child
        .as_mut()
        .filter(|(owner, _)| *owner == generation)
        .ok_or("The original microphone recording is no longer running")?;
    let input = process.stdin.as_mut().ok_or("Speech control pipe unavailable")?;
    input
        .write_all(b"finish\n")
        .and_then(|_| input.flush())
        .map_err(|error| error.to_string())
}

pub struct AudioCaptureManager {
    app: Arc<RwLock<Option<tauri::AppHandle>>>,
    child: Arc<Mutex<Option<(u64, Child)>>>,
    state: Arc<(Mutex<SpeechStatus>, Condvar)>,
    start_lock: Mutex<()>,
    phrase_bank: Mutex<Option<Arc<crate::voice::phrasebank::PhraseBank>>>,
    pub wake_word: WakeWordUnavailable,
}
impl AudioCaptureManager {
    pub fn new(_kernel: Arc<HarnessKernel>, _agent: Arc<AgentCore>) -> Self {
        Self {
            app: Arc::new(RwLock::new(None)),
            child: Arc::new(Mutex::new(None)),
            state: Arc::new((Mutex::new(SpeechStatus::default()), Condvar::new())),
            start_lock: Mutex::new(()),
            phrase_bank: Mutex::new(None),
            wake_word: WakeWordUnavailable,
        }
    }
    pub fn status(&self) -> Result<SpeechStatus, String> {
        self.state
            .0
            .lock()
            .map(|s| s.clone())
            .map_err(|e| e.to_string())
    }
    fn emit_status(&self) {
        if let (Ok(Some(app)), Ok(status)) = (self.app.read().map(|a| a.clone()), self.status()) {
            let _ = app.emit("friday://voice-state", status);
        }
    }
    pub fn prepare_capture(&self, recording_id: String) -> Result<CaptureRequest, String> {
        if recording_id.is_empty()
            || recording_id.len() > 128
            || !recording_id.bytes().all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
        {
            return Err("A valid recording identity is required before opening the microphone".into());
        }
        let request = {
            let mut status = self.state.0.lock().map_err(|error| error.to_string())?;
            if status.recording_id.as_deref() == Some(recording_id.as_str()) {
                if matches!(status.status.as_str(), "starting" | "ready") {
                    return Ok(CaptureRequest { recording_id, generation: status.generation });
                }
                return Err("This microphone recording already finished; start a new recording".into());
            }
            status.generation = status.generation.checked_add(1).ok_or("Microphone recording generation exceeded its limit")?;
            status.recording_id = Some(recording_id.clone());
            status.status = "starting".into();
            status.error = None;
            status.rms = 0.0;
            status.startup_ms = None;
            status.partial_available = false;
            status.metrics = None;
            status.finish_requested = false;
            self.state.1.notify_all();
            CaptureRequest { recording_id, generation: status.generation }
        };
        self.emit_status();
        Ok(request)
    }

    pub fn start_capture(&self, request: CaptureRequest) -> Result<(), String> {
        self.start_capture_with(request, || {
            let resource = self
                .app
                .read()
                .map_err(|error| error.to_string())?
                .as_ref()
                .and_then(|app| app.path().resource_dir().ok());
            let runtime = super::runtime::discover(resource.as_deref())?;
            let script = super::discovery::speech_script(resource)?;
            let mut command = runtime.command(&script);
            command
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped());
            command.spawn().map_err(|error| format!("Could not start Whistle: {error}. Check FRIDAY_PYTHON and the speech installation."))
        })
    }

    fn start_capture_with(
        &self,
        request: CaptureRequest,
        spawn: impl FnOnce() -> Result<Child, String>,
    ) -> Result<(), String> {
        let _start = self.start_lock.lock().map_err(|error| error.to_string())?;
        let status = self.status()?;
        if !request.owns(&status) {
            return Err("Microphone startup was superseded by another recording or Stop".into());
        }
        if status.status == "ready" {
            return Ok(());
        }
        if status.status != "starting" {
            return Err("This microphone recording can no longer start".into());
        }
        let previous = {
            let mut child = self.child.lock().map_err(|error| error.to_string())?;
            if child.as_ref().is_some_and(|(generation, _)| *generation < request.generation) {
                child.take()
            } else {
                None
            }
        };
        if let Some((_, mut process)) = previous {
            let _ = process.kill();
            let _ = process.wait();
        }
        let started = Instant::now();
        let generation = request.generation;
        let mut process = match spawn() {
            Ok(child) => child,
            Err(error) => {
                self.fail(&request, &error);
                return Err(error);
            }
        };
        let (Some(stdout), Some(stderr)) = (process.stdout.take(), process.stderr.take()) else {
            let error = "Speech output pipes unavailable";
            let _ = process.kill();
            let _ = process.wait();
            self.fail(&request, error);
            return Err(error.into());
        };
        {
            let status = self.state.0.lock().map_err(|error| error.to_string())?;
            if !request.owns(&status) {
                drop(status);
                let _ = process.kill();
                let _ = process.wait();
                return Err("Microphone startup was superseded before capture opened".into());
            }
            *self.child.lock().map_err(|error| error.to_string())? = Some((generation, process));
        }
        // Drain bounded diagnostics so library output cannot fill the process pipe.
        let diagnostics = Arc::new(Mutex::new(String::new()));
        let diagnostic_tail = diagnostics.clone();
        std::thread::spawn(move || {
            for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                if let Ok(mut tail) = diagnostic_tail.lock() {
                    let bounded: String = line.chars().take(1000).collect();
                    *tail = bounded;
                }
            }
        });
        let state = self.state.clone();
        let app = self.app.clone();
        let child = self.child.clone();
        let reader_request = request.clone();
        std::thread::spawn(move || {
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                if line.len() > 65536 {
                    continue;
                }
                let Ok(event) = serde_json::from_str::<Value>(&line) else {
                    continue;
                };
                let Ok(mut status) = state.0.lock() else {
                    break;
                };
                if !reader_request.owns(&status)
                    || matches!(status.status.as_str(), "failed" | "disabled")
                {
                    break;
                }
                match event["type"].as_str() {
                    Some("status") if event["status"] == "ready" && status.status == "starting" => {
                        status.status = "ready".into();
                        status.startup_ms = Some(started.elapsed().as_secs_f64() * 1000.0);
                        status.partial_available =
                            event["partial_available"].as_bool().unwrap_or(false);
                        if status.finish_requested {
                            if let Err(error) = finish_child(&child, generation) {
                                status.status = "failed".into();
                                status.error = Some(error);
                            }
                        }
                        state.1.notify_all();
                    }
                    Some("status") if event["status"] == "finished" => {
                        status.status = "disabled".into();
                        status.rms = 0.0;
                        state.1.notify_all();
                    }
                    Some("level") => {
                        status.rms = event["rms"].as_f64().unwrap_or(0.0) as f32;
                    }
                    Some("metrics") => {
                        status.metrics = Some(event.clone());
                    }
                    Some("error") => {
                        status.status = "failed".into();
                        status.error = event["error"].as_str().map(str::to_string);
                        state.1.notify_all();
                    }
                    Some("partial") | Some("final") if status.status == "ready" => {
                        if let Some(payload) = transcript_event(&reader_request, &status, &event) {
                            if let Ok(guard) = app.read() {
                                if let Some(app) = &*guard {
                                    let name = if event["type"] == "partial" {
                                        "friday://voice-partial"
                                    } else {
                                        "friday://voice-command"
                                    };
                                    let _ = app.emit(name, payload);
                                }
                            }
                        }
                    }
                    _ => {}
                }
                if let Ok(guard) = app.read() {
                    if let Some(app) = &*guard {
                        let _ = app.emit("friday://voice-state", status.clone());
                    }
                }
                if matches!(status.status.as_str(), "failed" | "disabled") {
                    break;
                }
            }
            if let Ok(mut status) = state.0.lock() {
                if reader_request.owns(&status) {
                    if !["failed", "disabled"].contains(&status.status.as_str()) {
                        status.status = "failed".into();
                        status.error=Some(format!("Whistle stopped unexpectedly. Restart capture and check the Python speech installation. {}",diagnostics.lock().map(|s|s.clone()).unwrap_or_default()));
                    }
                    status.rms = 0.0;
                    state.1.notify_all();
                    if let Ok(guard) = app.read() {
                        if let Some(app) = &*guard {
                            let _ = app.emit("friday://voice-state", status.clone());
                        }
                    }
                }
            }
            if let Ok(mut active) = child.lock() {
                if active.as_ref().is_some_and(|(id, _)| *id == generation) {
                    if let Some((_, mut process)) = active.take() {
                        let _ = process.kill();
                        let _ = process.wait();
                    }
                }
            }
        });
        let status = self.state.0.lock().map_err(|e| e.to_string())?;
        let (status, timeout) = self
            .state
            .1
            .wait_timeout_while(status, Duration::from_secs(30), |status| {
                request.owns(status) && status.status == "starting"
            })
            .map_err(|e| e.to_string())?;
        if capture_started(&request, &status) {
            return Ok(());
        }
        let error = if timeout.timed_out() {
            "Whistle startup timed out after 30 seconds. Check the installed model and Python runtime.".into()
        } else {
            status
                .error
                .clone()
                .unwrap_or_else(|| "Capture startup was interrupted".into())
        };
        drop(status);
        self.fail(&request, &error);
        Err(error)
    }
    fn fail(&self, request: &CaptureRequest, error: &str) {
        if let Ok(mut state) = self.state.0.lock() {
            if request.owns(&state) {
                state.status = "failed".into();
                state.error = Some(error.into());
                self.state.1.notify_all();
            }
        }
        if let Ok(mut active) = self.child.lock() {
            if active.as_ref().is_some_and(|(generation, _)| *generation == request.generation) {
                if let Some((_, mut process)) = active.take() {
                    let _ = process.kill();
                    let _ = process.wait();
                }
            }
        }
        self.emit_status();
    }
    pub fn stop_capture(&self) {
        let stopped_generation = if let Ok(mut status) = self.state.0.lock() {
            let stopped_generation = status.generation;
            status.generation = status.generation.saturating_add(1);
            status.status = "disabled".into();
            status.rms = 0.0;
            status.finish_requested = false;
            self.state.1.notify_all();
            Some(stopped_generation)
        } else { None };
        if let Ok(mut child) = self.child.lock() {
            if child.as_ref().is_some_and(|(generation, _)| stopped_generation.is_some_and(|stopped| *generation <= stopped)) {
                if let Some((_, mut process)) = child.take() {
                    let _ = process.kill();
                    let _ = process.wait();
                }
            }
        }
        self.emit_status();
    }
    pub fn finish_capture(&self, recording_id: &str) -> Result<(), String> {
        let mut status = self.state.0.lock().map_err(|error| error.to_string())?;
        if status.recording_id.as_deref() != Some(recording_id) {
            return Err("The original microphone recording changed before release".into());
        }
        if !matches!(status.status.as_str(), "starting" | "ready") {
            return Ok(());
        }
        status.finish_requested = true;
        if status.status == "starting" {
            return Ok(());
        }
        finish_child(&self.child, status.generation)
    }
    pub fn get_current_rms(&self) -> f32 {
        self.status().map(|s| s.rms).unwrap_or(0.0)
    }
    pub fn ensure_stream_running(&self, recording_id: String) -> Result<(), String> {
        let request = self.prepare_capture(recording_id)?;
        self.start_capture(request)
    }
    pub fn shutdown(&self) {
        self.stop_capture();
    }
    pub fn set_stt_cadence(&self, _frames: usize) {}
    pub fn set_app_handle(&self, app: tauri::AppHandle) {
        if let Ok(mut state) = self.app.write() {
            *state = Some(app);
        }
    }
    pub fn set_phrase_bank(&self, bank: Arc<crate::voice::phrasebank::PhraseBank>) {
        if let Ok(mut state) = self.phrase_bank.lock() {
            *state = Some(bank);
        }
    }
}
pub struct WakeWordUnavailable;
impl WakeWordUnavailable {
    pub fn enable(&self, _sensitivity: Option<f32>) {}
    pub fn disable(&self) {}
    pub fn set_sensitivity(&self, _sensitivity: f32) {}
    pub fn get_status(&self) -> crate::voice::wakeword::WakeWordStatus {
        crate::voice::wakeword::WakeWordStatus {
            enabled: false,
            sensitivity: 0.5,
            last_detected_ms: None,
            trigger_word: "Unavailable — use push to talk".into(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::process::Command;
    use std::sync::mpsc;

    fn capture() -> Arc<AudioCaptureManager> {
        Arc::new(AudioCaptureManager {
            app: Arc::new(RwLock::new(None)),
            child: Arc::new(Mutex::new(None)),
            state: Arc::new((Mutex::new(SpeechStatus::default()), Condvar::new())),
            start_lock: Mutex::new(()),
            phrase_bank: Mutex::new(None),
            wake_word: WakeWordUnavailable,
        })
    }

    struct Cleanup(Arc<AudioCaptureManager>);
    impl Drop for Cleanup {
        fn drop(&mut self) {
            self.0.stop_capture();
        }
    }

    fn fixture_process() -> Result<Child, String> {
        Command::new(std::env::current_exe().map_err(|error| error.to_string())?)
            .args([
                "--exact",
                "voice::capture::tests::capture_process_fixture",
                "--ignored",
                "--nocapture",
            ])
            .env("FRIDAY_CAPTURE_TEST_PROCESS", "owned-finish")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|error| error.to_string())
    }

    fn wait_for_status(capture: &AudioCaptureManager, expected: &str) {
        let deadline = Instant::now() + Duration::from_secs(5);
        loop {
            let status = capture.status().unwrap();
            if status.status == expected {
                return;
            }
            assert!(Instant::now() < deadline, "Expected {expected}, received {status:?}");
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    #[test]
    #[ignore = "Synthetic speech subprocess, launched by recording ownership tests only"]
    fn capture_process_fixture() {
        if std::env::var("FRIDAY_CAPTURE_TEST_PROCESS").as_deref() != Ok("owned-finish") {
            return;
        }
        let mut output = std::io::stdout().lock();
        // Start JSON on a fresh line after libtest's optional progress prefix.
        writeln!(output, "\n{}", json!({ "type": "status", "status": "ready" })).unwrap();
        output.flush().unwrap();
        for line in std::io::stdin().lock().lines().map_while(Result::ok) {
            if line.trim() == "finish" {
                writeln!(output, "{}", json!({ "type": "final", "text": "Owned fixture words" })).unwrap();
                writeln!(output, "{}", json!({ "type": "status", "status": "finished" })).unwrap();
                output.flush().unwrap();
                return;
            }
        }
    }

    #[test]
    fn reservation_validates_identity_and_keeps_stale_finish_out() {
        let capture = capture();
        let first = capture.prepare_capture("first".into()).unwrap();
        for invalid in [String::new(), "invalid id".into(), "x".repeat(129)] {
            assert!(capture.prepare_capture(invalid).is_err());
            assert!(first.owns(&capture.status().unwrap()));
        }
        let repeated = capture.prepare_capture("first".into()).unwrap();
        assert_eq!(repeated.generation, first.generation);
        let current = capture.prepare_capture("current".into()).unwrap();
        assert!(capture.finish_capture("").is_err());
        assert!(capture.finish_capture("first").is_err());
        assert!(!capture.status().unwrap().finish_requested);
        assert!(capture
            .start_capture_with(first, || panic!("A stale reservation must not spawn"))
            .is_err());
        assert!(current.owns(&capture.status().unwrap()));
        capture.stop_capture();
        assert!(capture.prepare_capture("current".into()).is_err());
    }

    #[test]
    fn a_finished_ptt_is_a_successful_startup_receipt_only_for_its_owner() {
        let capture = capture();
        let request = capture.prepare_capture("recording".into()).unwrap();
        let mut status = capture.status().unwrap();
        status.status = "disabled".into();
        status.finish_requested = true;
        assert!(!capture_started(&request, &status));
        status.startup_ms = Some(1.0);
        assert!(capture_started(&request, &status));
        status.finish_requested = false;
        assert!(!capture_started(&request, &status));
        status.status = "ready".into();
        assert!(capture_started(&request, &status));
        status.generation += 1;
        assert!(!capture_started(&request, &status));
    }

    #[test]
    fn transcript_identity_is_bound_to_the_originating_reader() {
        let capture = capture();
        let old = capture.prepare_capture("old".into()).unwrap();
        let current = capture.prepare_capture("current".into()).unwrap();
        let mut status = capture.status().unwrap();
        status.status = "ready".into();
        let event = json!({ "type": "final", "text": "  Local words  " });
        assert_eq!(transcript_event(&current, &status, &event), Some(SpeechTranscriptEvent {
            recording_id: "current".into(), text: "Local words".into(),
        }));
        assert!(transcript_event(&old, &status, &event).is_none());
        for phase in ["starting", "failed", "disabled"] {
            status.status = phase.into();
            assert!(transcript_event(&current, &status, &event).is_none());
        }
        status.status = "ready".into();
        for event in [json!({ "type": "final", "text": " " }), json!({ "type": "final", "text": 1 }),
            json!({ "type": "final", "text": "x".repeat(65_537) })] {
            assert!(transcript_event(&current, &status, &event).is_none());
        }
    }

    #[test]
    fn release_during_startup_finishes_the_original_synthetic_process() {
        let capture = capture();
        let _cleanup = Cleanup(capture.clone());
        let request = capture.prepare_capture("released-before-ready".into()).unwrap();
        capture.finish_capture("released-before-ready").unwrap();
        capture.start_capture_with(request, fixture_process).unwrap();
        wait_for_status(&capture, "disabled");
        let status = capture.status().unwrap();
        assert_eq!(status.recording_id.as_deref(), Some("released-before-ready"));
        assert!(status.error.is_none());
        assert!(status.startup_ms.is_some());
    }

    #[test]
    fn stop_during_spawn_and_stale_cleanup_cannot_replace_or_kill_the_new_recording() {
        let capture = capture();
        let _cleanup = Cleanup(capture.clone());
        let old = capture.prepare_capture("old".into()).unwrap();
        let stale = old.clone();
        let (entered_tx, entered_rx) = mpsc::channel();
        let (release_tx, release_rx) = mpsc::channel();
        let starting_capture = capture.clone();
        let starting = std::thread::spawn(move || starting_capture.start_capture_with(old, || {
            entered_tx.send(()).map_err(|error| error.to_string())?;
            release_rx.recv_timeout(Duration::from_secs(5)).map_err(|error| error.to_string())?;
            fixture_process()
        }));
        entered_rx.recv_timeout(Duration::from_secs(5)).unwrap();
        capture.stop_capture();
        let current = capture.prepare_capture("new".into()).unwrap();
        release_tx.send(()).unwrap();
        assert!(starting.join().unwrap().is_err());
        capture.start_capture_with(current.clone(), fixture_process).unwrap();
        capture.fail(&stale, "Late failure from old startup");
        let status = capture.status().unwrap();
        assert!(current.owns(&status));
        assert_eq!(status.status, "ready");
        assert!(status.error.is_none());
        assert_eq!(capture.child.lock().unwrap().as_ref().map(|(generation, _)| *generation), Some(current.generation));
        assert!(capture.finish_capture("old").is_err());
        capture.finish_capture("new").unwrap();
        wait_for_status(&capture, "disabled");
    }
}
