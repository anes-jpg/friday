use rodio::{buffer::SamplesBuffer, Decoder, OutputStream, Sink};
use std::fs::File;
use std::io::BufReader;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex, MutexGuard,
};
use std::thread;
use tracing::error;

/// A generation is never reset: a newer request cannot revive cancelled audio.
#[derive(Clone)]
pub(crate) struct PlaybackGeneration {
    cancelled: Arc<AtomicBool>,
}

impl PlaybackGeneration {
    pub(crate) fn is_cancelled(&self) -> bool {
        self.cancelled.load(Ordering::Acquire)
    }
}

#[derive(Default)]
struct PlaybackState {
    generation: Option<PlaybackGeneration>,
    sink: Option<Arc<Sink>>,
    is_playing: bool,
}

impl PlaybackState {
    fn owns(&self, generation: &PlaybackGeneration) -> bool {
        !generation.is_cancelled()
            && self
                .generation
                .as_ref()
                .is_some_and(|active| Arc::ptr_eq(&active.cancelled, &generation.cancelled))
    }

    fn stop(&mut self) {
        if let Some(generation) = self.generation.take() {
            generation.cancelled.store(true, Ordering::Release);
        }
        if let Some(sink) = self.sink.take() {
            sink.stop();
        }
        self.is_playing = false;
    }
}

/// Shared playback control; its short state lock is independent of TTS inference.
#[derive(Clone, Default)]
pub struct RodioPlaybackNode {
    state: Arc<Mutex<PlaybackState>>,
}

impl RodioPlaybackNode {
    pub fn new() -> Self {
        Self::default()
    }

    fn state(&self) -> MutexGuard<'_, PlaybackState> {
        self.state.lock().unwrap_or_else(|error| error.into_inner())
    }

    pub(crate) fn begin(&self) -> PlaybackGeneration {
        let mut state = self.state();
        state.stop();
        let generation = PlaybackGeneration {
            cancelled: Arc::new(AtomicBool::new(false)),
        };
        state.generation = Some(generation.clone());
        generation
    }

    fn owns(&self, generation: &PlaybackGeneration) -> bool {
        self.state().owns(generation)
    }

    /// Registration and append share the stop lock: a stopped sink must never
    /// receive a later append (Rodio would resume that stopped sink).
    fn publish(
        &self,
        generation: &PlaybackGeneration,
        sink: Arc<Sink>,
        append: impl FnOnce(&Sink),
    ) -> bool {
        let mut state = self.state();
        if !state.owns(generation) {
            sink.stop();
            return false;
        }
        append(&sink);
        state.sink = Some(sink);
        state.is_playing = true;
        true
    }

    fn finish(&self, generation: &PlaybackGeneration) {
        let mut state = self.state();
        if state.owns(generation) {
            state.sink = None;
            state.generation = None;
            state.is_playing = false;
        }
    }

    fn wait_for_end(sink: &Sink, generation: &PlaybackGeneration) {
        while !sink.empty() {
            if generation.is_cancelled() {
                sink.stop();
                break;
            }
            // Do not rely on the output device draining a stopped sink: a
            // disconnected device must not retain the playback worker forever.
            thread::sleep(std::time::Duration::from_millis(20));
        }
    }

    /// Plays a WAV or audio file from disk, superseding the previous request.
    pub fn play_audio_file(&self, path: String) {
        let generation = self.begin();
        let playback = self.clone();
        thread::spawn(move || {
            let result = (|| -> Result<(), String> {
                if !playback.owns(&generation) {
                    return Ok(());
                }
                let (_stream, handle) = OutputStream::try_default().map_err(|e| e.to_string())?;
                let sink = Arc::new(Sink::try_new(&handle).map_err(|e| e.to_string())?);
                let file = File::open(&path).map_err(|e| e.to_string())?;
                let source = Decoder::new(BufReader::new(file)).map_err(|e| e.to_string())?;
                if playback.publish(&generation, sink.clone(), |sink| sink.append(source)) {
                    Self::wait_for_end(&sink, &generation);
                }
                Ok(())
            })();
            if let Err(error) = result {
                error!("Audio playback failed: {error}");
            }
            playback.finish(&generation);
        });
    }

    /// Publish PCM only for the request that produced it, including after slow
    /// audio-device initialization. Returning false means the request is stale.
    pub(crate) fn play_pcm_samples(
        &self,
        samples: Vec<f32>,
        sample_rate: u32,
        generation: PlaybackGeneration,
    ) -> bool {
        if !self.owns(&generation) {
            return false;
        }
        if samples.is_empty() {
            self.finish(&generation);
            return true;
        }
        let playback = self.clone();
        thread::spawn(move || {
            let result = (|| -> Result<(), String> {
                if !playback.owns(&generation) {
                    return Ok(());
                }
                let (_stream, handle) = OutputStream::try_default().map_err(|e| e.to_string())?;
                let sink = Arc::new(Sink::try_new(&handle).map_err(|e| e.to_string())?);
                let source = SamplesBuffer::new(1, sample_rate, samples);
                if playback.publish(&generation, sink.clone(), |sink| sink.append(source)) {
                    Self::wait_for_end(&sink, &generation);
                }
                Ok(())
            })();
            if let Err(error) = result {
                error!("PCM playback failed: {error}");
            }
            playback.finish(&generation);
        });
        true
    }

    /// Invalidate pending publication and stop the currently registered sink.
    pub fn stop(&self) {
        self.state().stop();
    }

    pub fn is_playing(&self) -> bool {
        self.state().is_playing
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn idle_sink() -> Arc<Sink> {
        // No OutputStream or audio device is opened by Sink::new_idle.
        let (sink, _output) = Sink::new_idle();
        Arc::new(sink)
    }

    #[test]
    fn stopped_generation_cannot_publish_after_device_setup() {
        let playback = RodioPlaybackNode::new();
        let generation = playback.begin();
        playback.stop();
        let appended = AtomicBool::new(false);
        assert!(!playback.publish(&generation, idle_sink(), |_| appended
            .store(true, Ordering::Release)));
        assert!(!appended.load(Ordering::Acquire));
        assert!(!playback.is_playing());
        assert!(generation.is_cancelled());
    }

    #[test]
    fn older_completion_cannot_clear_newer_sink_or_playing_state() {
        let playback = RodioPlaybackNode::new();
        let older = playback.begin();
        assert!(playback.publish(&older, idle_sink(), |_| {}));
        let newer = playback.begin();
        let sink = idle_sink();
        assert!(playback.publish(&newer, sink.clone(), |_| {}));
        playback.finish(&older);
        assert!(older.is_cancelled());
        assert!(!newer.is_cancelled());
        assert!(playback.is_playing());
        assert!(Arc::ptr_eq(playback.state().sink.as_ref().unwrap(), &sink));
        playback.finish(&newer);
        assert!(!playback.is_playing());
    }

    #[test]
    fn superseded_generation_cannot_replace_current_sink() {
        let playback = RodioPlaybackNode::new();
        let older = playback.begin();
        let newer = playback.begin();
        let sink = idle_sink();
        assert!(playback.publish(&newer, sink.clone(), |_| {}));
        assert!(!playback.publish(&older, idle_sink(), |_| panic!(
            "Old audio must not be appended"
        )));
        assert!(Arc::ptr_eq(playback.state().sink.as_ref().unwrap(), &sink));
        playback.stop();
        assert!(newer.is_cancelled());
        assert!(!playback.is_playing());
    }

    #[test]
    fn cancelled_worker_exits_even_when_audio_device_does_not_drain() {
        let playback = RodioPlaybackNode::new();
        let generation = playback.begin();
        let (sink, _undrained_output) = Sink::new_idle();
        let sink = Arc::new(sink);
        assert!(playback.publish(&generation, sink.clone(), |sink| {
            sink.append(SamplesBuffer::new(1, 22050, vec![0.0; 128]));
        }));
        assert!(!sink.empty());
        let (started, ready) = std::sync::mpsc::channel();
        let (finished, done) = std::sync::mpsc::channel();
        let waiter = std::thread::spawn(move || {
            started.send(()).unwrap();
            RodioPlaybackNode::wait_for_end(&sink, &generation);
            finished.send(()).unwrap();
        });
        ready
            .recv_timeout(std::time::Duration::from_secs(2))
            .unwrap();
        playback.stop();
        done.recv_timeout(std::time::Duration::from_secs(2))
            .unwrap();
        waiter.join().unwrap();
        assert!(!playback.is_playing());
    }
}
