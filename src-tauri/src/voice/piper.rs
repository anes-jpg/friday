use crate::voice::normalize::normalize_for_speech;
use crate::voice::playback::{PlaybackGeneration, RodioPlaybackNode};
use serde::{Deserialize, Serialize};
use sherpa_onnx::{
    GenerationConfig, OfflineTts, OfflineTtsConfig, OfflineTtsModelConfig,
    OfflineTtsVitsModelConfig,
};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tracing::{error, info};

/// Companion prosody personality styles conforming to the FRIDAY Constitution
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum PiperProsodyStyle {
    /// Canonical Kerry Condon cadence: composed, crisp, articulate
    Calm,
    /// Amber/Red alerts and high-stress commands: direct, grounded, rapid
    Tactical,
    /// Proactive Overwatch whispers & late-night mode: soft, intimate
    Whisper,
    /// Conversational rapport & witty desktop banter
    Witty,
}

impl Default for PiperProsodyStyle {
    fn default() -> Self {
        Self::Calm
    }
}

impl PiperProsodyStyle {
    pub fn parse(s: &str) -> Self {
        match s.to_lowercase().trim() {
            "tactical" | "alert" => Self::Tactical,
            "whisper" | "stealth" | "night" => Self::Whisper,
            "witty" | "humor" | "casual" => Self::Witty,
            _ => Self::Calm,
        }
    }

    /// Dynamic prosody scalars: (length_scale, noise_scale, noise_scale_w)
    pub fn scalars(&self) -> (f32, f32, f32) {
        match self {
            Self::Calm => (0.95, 0.667, 0.80),
            Self::Tactical => (0.88, 0.500, 0.65),
            Self::Whisper => (0.98, 0.600, 0.75),
            Self::Witty => (1.00, 0.740, 0.85),
        }
    }

    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Calm => "calm",
            Self::Tactical => "tactical",
            Self::Whisper => "whisper",
            Self::Witty => "witty",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PiperSpeakResult {
    pub success: bool,
    #[serde(default)]
    pub cancelled: bool,
    pub text: String,
    pub sample_count: usize,
    pub sample_rate: u32,
    pub duration_ms: u64,
    pub style: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PiperEngineStatus {
    pub ready: bool,
    pub is_playing: bool,
    pub model_path: Option<String>,
    pub tokens_path: Option<String>,
    pub data_dir: Option<String>,
    pub active_style: String,
    pub sample_rate: i32,
    pub num_speakers: i32,
}

/// Stop and request ownership remain available while the engine is synthesizing.
#[derive(Clone, Default)]
pub struct PiperControl {
    playback: RodioPlaybackNode,
    prepared: Arc<Mutex<Option<String>>>,
}

impl PiperControl {
    /// Reserve a ticket synchronously, before an async Speak can be queued.
    /// Preparing has no audio side effect; a late reply can be ignored safely.
    pub fn prepare(&self) -> String {
        let id = uuid::Uuid::now_v7().to_string();
        *self
            .prepared
            .lock()
            .unwrap_or_else(|error| error.into_inner()) = Some(id.clone());
        id
    }

    pub(crate) fn begin_prepared(&self, request_id: &str) -> Option<PlaybackGeneration> {
        let mut prepared = self
            .prepared
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        if prepared.as_deref() != Some(request_id) {
            return None;
        }
        *prepared = None;
        // Hold the ticket lock through generation creation. Stop must either
        // invalidate the ticket first or cancel this exact new generation.
        Some(self.playback.begin())
    }

    #[cfg(test)]
    pub(crate) fn begin(&self) -> PlaybackGeneration {
        self.playback.begin()
    }

    pub fn stop(&self) {
        let mut prepared = self
            .prepared
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        *prepared = None;
        self.playback.stop();
    }
}

pub(crate) async fn speak_on_worker(
    engine: Arc<tokio::sync::Mutex<PiperEngine>>,
    generation: PlaybackGeneration,
    text: String,
    style: Option<PiperProsodyStyle>,
    speed: Option<f32>,
    expected_voice: Option<String>,
) -> Result<PiperSpeakResult, String> {
    tokio::task::spawn_blocking(move || {
        let mut engine = engine.blocking_lock();
        engine.speak(&text, style, speed, &generation, expected_voice.as_deref())
    })
    .await
    .map_err(|error| format!("Piper synthesis worker failed: {error}"))?
}

pub struct PiperEngine {
    tts: Option<OfflineTts>,
    model_path: Option<PathBuf>,
    tokens_path: Option<PathBuf>,
    data_dir: Option<PathBuf>,
    current_style: PiperProsodyStyle,
    speed: f32,
    control: PiperControl,
}

impl Default for PiperEngine {
    fn default() -> Self {
        Self::new()
    }
}

impl PiperEngine {
    pub fn new() -> Self {
        let mut engine = Self::unloaded(PiperControl::default());
        // Attempt discovery from standard model folders.
        engine.discover_and_load(None, None, None);
        engine
    }

    fn unloaded(control: PiperControl) -> Self {
        Self {
            tts: None,
            model_path: None,
            tokens_path: None,
            data_dir: None,
            current_style: PiperProsodyStyle::Calm,
            speed: 1.0,
            control,
        }
    }

    pub fn control(&self) -> PiperControl {
        self.control.clone()
    }

    /// Locate model, tokens, and espeak-ng-data directory
    pub fn discover_and_load(
        &mut self,
        custom_model: Option<&str>,
        custom_tokens: Option<&str>,
        custom_data: Option<&str>,
    ) -> bool {
        let (m, t, d) = Self::resolve_paths(custom_model, custom_tokens, custom_data);
        self.model_path = m.clone();
        self.tokens_path = t.clone();
        self.data_dir = d.clone();

        if let (Some(ref model_file), Some(ref tokens_file), Some(ref data_folder)) = (&m, &t, &d) {
            if model_file.exists() && tokens_file.exists() && data_folder.exists() {
                let (length_scale, noise_scale, noise_w) = self.current_style.scalars();

                let vits_config = OfflineTtsVitsModelConfig {
                    model: Some(model_file.to_string_lossy().to_string()),
                    lexicon: None,
                    tokens: Some(tokens_file.to_string_lossy().to_string()),
                    data_dir: Some(data_folder.to_string_lossy().to_string()),
                    noise_scale,
                    noise_scale_w: noise_w,
                    length_scale,
                    dict_dir: None,
                };

                let config = OfflineTtsConfig {
                    model: OfflineTtsModelConfig {
                        vits: vits_config,
                        num_threads: 2,
                        debug: false,
                        provider: Some("cpu".to_string()),
                        ..Default::default()
                    },
                    silence_scale: 0.2,
                    max_num_sentences: 2,
                    ..Default::default()
                };

                match OfflineTts::create(&config) {
                    Some(instance) => {
                        info!(
                            "Piper TTS: Successfully loaded model {:?} (sample rate: {} Hz)",
                            model_file.file_name(),
                            instance.sample_rate()
                        );
                        self.tts = Some(instance);
                        return true;
                    }
                    None => {
                        error!("Piper TTS: OfflineTts::create returned null pointer with configured paths");
                    }
                }
            } else {
                info!("Piper TTS: One or more required model assets not found on disk");
            }
        } else {
            info!("Piper TTS: Standalone model files not discovered; voice engine ready in deferred standby");
        }

        self.tts = None;
        false
    }

    fn resolve_paths(
        custom_model: Option<&str>,
        custom_tokens: Option<&str>,
        custom_data: Option<&str>,
    ) -> (Option<PathBuf>, Option<PathBuf>, Option<PathBuf>) {
        // 1. Explicit paths if provided
        if let Some(m) = custom_model {
            let m_path = PathBuf::from(m);
            let t_path = custom_tokens.map(PathBuf::from).or_else(|| {
                let adjacent = m_path.with_extension("tokens.txt");
                if adjacent.exists() {
                    Some(adjacent)
                } else {
                    m_path.parent().map(|p| p.join("tokens.txt"))
                }
            });
            let d_path = custom_data
                .map(PathBuf::from)
                .or_else(|| m_path.parent().map(|p| p.join("espeak-ng-data")));
            return (Some(m_path), t_path, d_path);
        }

        // 2. Standard search directories
        let appdata_dir = std::env::var("APPDATA").ok().map(|d| {
            PathBuf::from(d)
                .join("com.friday.app")
                .join("models")
                .join("piper")
        });
        let local_appdata_dir = std::env::var("LOCALAPPDATA")
            .ok()
            .map(|d| PathBuf::from(d).join("friday").join("models").join("piper"));

        let candidates = [
            appdata_dir,
            local_appdata_dir,
            Some(PathBuf::from("models").join("piper")),
            Some(PathBuf::from("src-tauri").join("models").join("piper")),
        ];

        for base in candidates.into_iter().flatten() {
            if !base.exists() {
                continue;
            }

            // Look for any .onnx file (e.g. en_GB-alba-medium.onnx)
            if let Ok(entries) = std::fs::read_dir(&base) {
                for entry in entries.flatten() {
                    let path = entry.path();
                    if path.is_file() && path.extension().map_or(false, |ext| ext == "onnx") {
                        let tokens = base.join("tokens.txt");
                        let data = base.join("espeak-ng-data");
                        return (Some(path), Some(tokens), Some(data));
                    }
                }
            }
        }

        (None, None, None)
    }

    /// Check if native piper TTS is ready to synthesize
    pub fn is_ready(&self) -> bool {
        self.tts.is_some()
    }

    /// Set dynamic companion prosody style and reload scalars
    pub fn set_style(&mut self, style: PiperProsodyStyle) {
        self.current_style = style;
        // Re-initialize engine with new style scalars if model path is set
        if self.model_path.is_some() {
            let m = self
                .model_path
                .as_ref()
                .map(|p| p.to_string_lossy().to_string());
            let t = self
                .tokens_path
                .as_ref()
                .map(|p| p.to_string_lossy().to_string());
            let d = self
                .data_dir
                .as_ref()
                .map(|p| p.to_string_lossy().to_string());
            self.discover_and_load(m.as_deref(), t.as_deref(), d.as_deref());
        }
    }

    fn cancelled_result(&self, text: &str) -> PiperSpeakResult {
        PiperSpeakResult {
            success: false,
            cancelled: true,
            text: text.to_string(),
            sample_count: 0,
            sample_rate: 22050,
            duration_ms: 0,
            style: self.current_style.as_str().to_string(),
        }
    }

    /// Synthesize on the blocking worker and discard cancelled generation output.
    pub(crate) fn speak(
        &mut self,
        text: &str,
        style: Option<PiperProsodyStyle>,
        speed: Option<f32>,
        generation: &PlaybackGeneration,
        expected_voice: Option<&str>,
    ) -> Result<PiperSpeakResult, String> {
        if generation.is_cancelled() {
            return Ok(self.cancelled_result(text));
        }
        if let Some(voice) = expected_voice {
            let loaded_voice = self
                .model_path
                .as_deref()
                .and_then(|path| path.file_stem())
                .and_then(|stem| stem.to_str());
            if !matches!(voice, "en_GB-alba-medium" | "en_US-amy-medium")
                || loaded_voice != Some(voice)
            {
                return Err("The native Piper model does not match the selected voice. Use the selected local speech service.".into());
            }
        }
        if let Some(st) = style {
            if st != self.current_style {
                self.set_style(st);
            }
        }

        if generation.is_cancelled() {
            return Ok(self.cancelled_result(text));
        }

        let tts = match self.tts.as_ref() {
            Some(t) => t,
            None => {
                return Err(
                    "Piper TTS engine not ready: model files missing. Place Alba VITS onnx, tokens.txt, and espeak-ng-data into %APPDATA%/com.friday.app/models/piper/".to_string(),
                );
            }
        };

        let normalized = normalize_for_speech(text);
        if normalized.trim().is_empty() {
            return Ok(PiperSpeakResult {
                success: true,
                cancelled: false,
                text: String::new(),
                sample_count: 0,
                sample_rate: 22050,
                duration_ms: 0,
                style: self.current_style.as_str().to_string(),
            });
        }

        let callback_generation = generation.clone();

        let (length_scale, _, _) = self.current_style.scalars();
        let target_speed = speed.unwrap_or(self.speed) / length_scale;

        let gen_config = GenerationConfig {
            silence_scale: 0.2,
            speed: target_speed,
            sid: 0,
            ..Default::default()
        };

        let start_time = std::time::Instant::now();

        // Synthesize with abort callback
        let audio = tts.generate_with_config(
            &normalized,
            &gen_config,
            Some(move |_samples: &[f32], _progress: f32| -> bool {
                // Return false if barge-in was requested
                !callback_generation.is_cancelled()
            }),
        );

        // VITS checks the callback only between inference batches, and can return
        // partial audio after cancellation. Never hand that audio to playback.
        if generation.is_cancelled() {
            return Ok(self.cancelled_result(&normalized));
        }

        let audio = match audio {
            Some(a) => a,
            None => {
                return Err(
                    "Piper TTS synthesis returned no audio samples (possibly cancelled)"
                        .to_string(),
                );
            }
        };

        let sample_rate = audio.sample_rate() as u32;
        let samples = audio.samples().to_vec();
        let sample_count = samples.len();
        let duration_ms = if sample_rate > 0 {
            (sample_count as u64 * 1000) / sample_rate as u64
        } else {
            0
        };

        let elapsed = start_time.elapsed();
        info!(
            "Piper TTS synthesized {} samples ({}ms) in {}ms for: \"{}\"",
            sample_count,
            duration_ms,
            elapsed.as_millis(),
            normalized
        );

        // Send directly to Rodio playback node
        if !self
            .control
            .playback
            .play_pcm_samples(samples, sample_rate, generation.clone())
        {
            return Ok(self.cancelled_result(&normalized));
        }

        Ok(PiperSpeakResult {
            success: true,
            cancelled: false,
            text: normalized,
            sample_count,
            sample_rate,
            duration_ms,
            style: self.current_style.as_str().to_string(),
        })
    }

    /// Prefer the independent control handle when synthesis may hold the engine.
    pub fn stop(&self) {
        self.control.stop();
    }

    /// Query engine status
    pub fn get_status(&self) -> PiperEngineStatus {
        let (sample_rate, num_speakers) = if let Some(ref tts) = self.tts {
            (tts.sample_rate(), tts.num_speakers())
        } else {
            (0, 0)
        };

        PiperEngineStatus {
            ready: self.is_ready(),
            is_playing: self.control.playback.is_playing(),
            model_path: self
                .model_path
                .as_ref()
                .map(|p| p.to_string_lossy().to_string()),
            tokens_path: self
                .tokens_path
                .as_ref()
                .map(|p| p.to_string_lossy().to_string()),
            data_dir: self
                .data_dir
                .as_ref()
                .map(|p| p.to_string_lossy().to_string()),
            active_style: self.current_style.as_str().to_string(),
            sample_rate,
            num_speakers,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn test_piper_stop_invalidates_prepared_speak_before_its_first_poll() {
        let control = PiperControl::default();
        let ticket = control.prepare();
        // Tauri queues async commands, while its Stop handler runs synchronously.
        let queued = async { control.begin_prepared(&ticket) };
        control.stop();
        assert!(
            queued.await.is_none(),
            "A queued old Speak must not create a post-Stop generation"
        );
        let newer = control.prepare();
        let generation = control.begin_prepared(&newer).expect("fresh request");
        assert!(!generation.is_cancelled());
        assert!(control.begin_prepared(&ticket).is_none());
        control.stop();
        assert!(generation.is_cancelled());
    }

    #[test]
    fn test_piper_latest_ticket_is_single_use_and_prepare_has_no_audio_side_effect() {
        let control = PiperControl::default();
        let playing = control.begin();
        let old = control.prepare();
        let current = control.prepare();
        assert!(
            !playing.is_cancelled(),
            "A late prepare alone cannot stop newer playback"
        );
        assert!(control.begin_prepared(&old).is_none());
        let next = control.begin_prepared(&current).expect("latest ticket");
        assert!(playing.is_cancelled());
        assert!(!next.is_cancelled());
        assert!(control.begin_prepared(&current).is_none());
    }

    #[test]
    fn test_piper_prosody_style_parsing() {
        assert_eq!(PiperProsodyStyle::parse("calm"), PiperProsodyStyle::Calm);
        assert_eq!(
            PiperProsodyStyle::parse("tactical"),
            PiperProsodyStyle::Tactical
        );
        assert_eq!(
            PiperProsodyStyle::parse("alert"),
            PiperProsodyStyle::Tactical
        );
        assert_eq!(
            PiperProsodyStyle::parse("whisper"),
            PiperProsodyStyle::Whisper
        );
        assert_eq!(
            PiperProsodyStyle::parse("night"),
            PiperProsodyStyle::Whisper
        );
        assert_eq!(PiperProsodyStyle::parse("witty"), PiperProsodyStyle::Witty);
        assert_eq!(
            PiperProsodyStyle::parse("unknown_string"),
            PiperProsodyStyle::Calm
        );
    }

    #[test]
    fn test_piper_prosody_scalars() {
        let (len, noise, noise_w) = PiperProsodyStyle::Calm.scalars();
        assert_eq!(len, 0.95);
        assert_eq!(noise, 0.667);
        assert_eq!(noise_w, 0.80);

        let (len_t, noise_t, noise_wt) = PiperProsodyStyle::Tactical.scalars();
        assert_eq!(len_t, 0.88);
        assert_eq!(noise_t, 0.500);
        assert_eq!(noise_wt, 0.65);

        let (len_w, noise_w, noise_ww) = PiperProsodyStyle::Whisper.scalars();
        assert_eq!(len_w, 0.98);
        assert_eq!(noise_w, 0.600);
        assert_eq!(noise_ww, 0.75);

        let (len_wi, noise_wi, noise_wwi) = PiperProsodyStyle::Witty.scalars();
        assert_eq!(len_wi, 1.00);
        assert_eq!(noise_wi, 0.740);
        assert_eq!(noise_wwi, 0.85);
    }

    #[test]
    fn test_piper_engine_lifecycle_and_barge_in() {
        let engine = PiperEngine::unloaded(PiperControl::default());
        // This fixture never discovers models or opens an audio device.
        let status = engine.get_status();
        assert_eq!(status.active_style, "calm");
        assert!(!status.is_playing);

        // Immediate stop does not panic
        engine.stop();
        assert!(!engine.control.playback.is_playing());
    }

    #[test]
    fn test_piper_expected_voice_rejects_a_different_model_before_style_or_playback() {
        let mut engine = PiperEngine::unloaded(PiperControl::default());
        engine.model_path = Some(PathBuf::from("en_GB-alba-medium.onnx"));
        let generation = engine.control.begin();
        let error = engine
            .speak(
                "Use the selected voice",
                Some(PiperProsodyStyle::Witty),
                None,
                &generation,
                Some("en_US-amy-medium"),
            )
            .expect_err("a different loaded voice cannot synthesize this request");
        assert!(error.contains("does not match the selected voice"));
        assert_eq!(engine.current_style, PiperProsodyStyle::Calm);
        assert!(!engine.control.playback.is_playing());

        // Matching identity passes selection validation, then reports this
        // fixture's absent synthesizer without opening an audio device.
        let error = engine
            .speak(
                "Use the selected voice",
                None,
                None,
                &generation,
                Some("en_GB-alba-medium"),
            )
            .expect_err("the fixture intentionally has no synthesizer");
        assert!(error.contains("engine not ready"));

        // Earlier callers may omit the new selection while using custom models.
        engine.model_path = Some(PathBuf::from("legacy-custom.onnx"));
        let error = engine
            .speak("Legacy request", None, None, &generation, None)
            .expect_err("the fixture intentionally has no synthesizer");
        assert!(error.contains("engine not ready"));
        let error = engine
            .speak(
                "Use the selected voice",
                None,
                None,
                &generation,
                Some("en_GB-alba-medium"),
            )
            .expect_err("unknown model identity cannot satisfy the selection");
        assert!(error.contains("does not match the selected voice"));
    }

    #[tokio::test]
    async fn test_piper_expected_voice_checks_the_model_after_acquiring_the_worker_lock() {
        let mut engine = PiperEngine::unloaded(PiperControl::default());
        engine.model_path = Some(PathBuf::from("en_GB-alba-medium.onnx"));
        let control = engine.control();
        let generation = control.begin();
        let engine = Arc::new(tokio::sync::Mutex::new(engine));
        let mut held = engine.lock().await;
        let pending = tokio::spawn(speak_on_worker(
            engine.clone(),
            generation,
            "Keep the original selected voice".into(),
            Some(PiperProsodyStyle::Witty),
            None,
            Some("en_GB-alba-medium".into()),
        ));
        tokio::task::yield_now().await;
        held.model_path = Some(PathBuf::from("en_US-amy-medium.onnx"));
        drop(held);
        let error = tokio::time::timeout(std::time::Duration::from_secs(2), pending)
            .await
            .expect("worker completes after the model lock is released")
            .expect("worker task completes")
            .expect_err("the newly loaded voice differs from the captured request");
        assert!(error.contains("does not match the selected voice"));
        assert!(!control.playback.is_playing());
        assert_eq!(engine.lock().await.current_style, PiperProsodyStyle::Calm);
    }

    #[tokio::test]
    async fn test_piper_stop_is_independent_of_held_engine_lock() {
        let engine = PiperEngine::unloaded(PiperControl::default());
        let control = engine.control();
        let generation = control.begin();
        let engine = Arc::new(tokio::sync::Mutex::new(engine));
        let held = engine.lock().await;
        let (sent, received) = std::sync::mpsc::channel();
        let stopper = std::thread::spawn(move || {
            control.stop();
            sent.send(()).unwrap();
        });
        // This is a deadlock bound, not a hardware/latency claim. The engine
        // remains locked until Stop has completed on the separate control.
        received
            .recv_timeout(std::time::Duration::from_secs(2))
            .unwrap();
        assert!(generation.is_cancelled());
        drop(held);
        stopper.join().unwrap();
    }

    #[tokio::test]
    async fn test_piper_cancelled_queued_request_never_synthesizes_or_publishes() {
        let engine = PiperEngine::unloaded(PiperControl::default());
        let control = engine.control();
        let generation = control.begin();
        let engine = Arc::new(tokio::sync::Mutex::new(engine));
        let held = engine.lock().await;
        let pending = tokio::spawn(speak_on_worker(
            engine.clone(),
            generation.clone(),
            "Must stay silent".into(),
            None,
            None,
            Some("en_US-amy-medium".into()),
        ));
        tokio::task::yield_now().await;
        control.stop();
        let newer = control.begin();
        assert!(generation.is_cancelled());
        assert!(!newer.is_cancelled());
        drop(held);
        let result = tokio::time::timeout(std::time::Duration::from_secs(2), pending)
            .await
            .unwrap()
            .unwrap()
            .unwrap();
        assert!(result.cancelled);
        assert!(!result.success);
        assert_eq!(result.sample_count, 0);
        assert!(!control.playback.is_playing());
        assert!(!newer.is_cancelled());
    }
}
