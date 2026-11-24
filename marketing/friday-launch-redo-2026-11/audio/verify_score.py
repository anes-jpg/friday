"""Inspect the actual delivered PCM WAV rather than the synthesis arrays."""
from pathlib import Path
import hashlib
import json
import math
import wave

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
path = ROOT / "assets" / "signal-score.wav"
with wave.open(str(path), "rb") as wav:
    frames = wav.getnframes()
    channels = wav.getnchannels()
    sample_rate = wav.getframerate()
    sample_width = wav.getsampwidth()
    compression = wav.getcomptype()
    raw = wav.readframes(frames)
assert (frames, channels, sample_rate, sample_width, compression) == (1_152_000, 2, 48_000, 3, "NONE")
assert len(raw) == frames * channels * sample_width
octets = np.frombuffer(raw, dtype=np.uint8).reshape(-1, 3).astype(np.int32)
integers = octets[:, 0] | (octets[:, 1] << 8) | (octets[:, 2] << 16)
integers = (integers ^ 0x800000) - 0x800000
samples = integers.reshape(frames, channels).astype(np.float64) / 8_388_607
peak = float(np.max(np.abs(samples)))
true_peak = 0
for channel in range(2):
    spectrum = np.fft.rfft(samples[:, channel])
    spectrum[-1] *= .5
    upsampled = np.fft.irfft(spectrum, n=frames * 4) * 4
    true_peak = max(true_peak, float(np.max(np.abs(upsampled))))
assert np.isfinite(samples).all()
assert peak < 10 ** (-1 / 20)
assert true_peak < 10 ** (-1 / 20)
assert np.count_nonzero(np.abs(integers) >= 8_388_607) == 0
assert np.max(np.abs(samples[-48:])) < .00001
starts = [0, 2.4, 4, 6.4, 8.8, 11.2, 13.6, 16, 18.4, 20.8, 24]
report = {
    "file": "assets/signal-score.wav",
    "bytes": path.stat().st_size,
    "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
    "decoded_sample_frames": frames,
    "channels": channels,
    "sample_rate": sample_rate,
    "bits_per_sample": sample_width * 8,
    "duration_seconds": frames / sample_rate,
    "finite": bool(np.isfinite(samples).all()),
    "clipped_samples": int(np.count_nonzero(np.abs(integers) >= 8_388_607)),
    "sample_peak_dbfs": round(20 * math.log10(peak), 4),
    "true_peak_estimate_dbtp_4x": round(20 * math.log10(true_peak), 4),
    "rms_dbfs": round(20 * math.log10(float(np.sqrt(np.mean(samples * samples)))), 4),
    "stereo_correlation": round(float(np.corrcoef(samples.T)[0, 1]), 6),
    "maximum_absolute_channel_dc": float(np.max(np.abs(samples.mean(axis=0)))),
    "final_millisecond_maximum_amplitude": float(np.max(np.abs(samples[-48:]))),
    "scene_rms_dbfs": [],
    "assertions_passed": True,
}
for start, end in zip(starts, starts[1:]):
    block = samples[round(start * sample_rate):round(end * sample_rate)]
    report["scene_rms_dbfs"].append({"start": start, "end": end, "rms": round(20 * math.log10(float(np.sqrt(np.mean(block * block)))), 3)})
(ROOT / "audio" / "wav-verification.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
print(json.dumps(report, indent=2))
