"""Original FRIDAY launch score. Deterministic synthesis; no sampled recordings.

Requires the already available NumPy. Writes stereo 48 kHz/24-bit PCM.
The composition is 18 bars at 120 BPM, with editorial accents at
0, 4, 8, 13, 18, 24, 30 and 36 seconds.
"""
from pathlib import Path
import json
import math
import wave

import numpy as np

SR = 48_000
DURATION = 36.0
N = int(SR * DURATION)
RNG = np.random.default_rng(60261106)
ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / "assets"
ASSETS.mkdir(parents=True, exist_ok=True)
TAU = 2 * np.pi


def hz(midi):
    return 440 * 2 ** ((midi - 69) / 12)


def clock(duration):
    return np.arange(round(duration * SR), dtype=np.float64) / SR


def envelope(t, attack, release):
    length = t[-1] + 1 / SR
    attack_curve = np.minimum(t / max(attack, 1 / SR), 1)
    release_curve = np.clip((length - t) / max(release, 1 / SR), 0, 1)
    return np.sin(attack_curve * np.pi / 2) ** 2 * np.sin(release_curve * np.pi / 2) ** 2


def band_noise(duration, low, high):
    t = clock(duration)
    spectrum = np.fft.rfft(RNG.normal(0, 1, len(t)))
    freq = np.fft.rfftfreq(len(t), 1 / SR)
    low_roll = 1 / (1 + (low / np.maximum(freq, 1)) ** 6)
    high_roll = 1 / (1 + (freq / high) ** 8)
    values = np.fft.irfft(spectrum * low_roll * high_roll, n=len(t))
    return values / max(np.std(values), 1e-6)


def put(track, at, samples, amplitude=1.0, pan=0.0):
    start = round(at * SR)
    if start < 0:
        samples = samples[-start:]
        start = 0
    length = min(len(samples), N - start)
    if length <= 0:
        return
    if samples.ndim == 2:
        track[start:start + length] += samples[:length] * amplitude
    else:
        angle = (pan + 1) * np.pi / 4
        track[start:start + length, 0] += samples[:length] * (amplitude * np.cos(angle))
        track[start:start + length, 1] += samples[:length] * (amplitude * np.sin(angle))


def stereo_delay(track, taps):
    out = track.copy()
    for seconds, level, cross in taps:
        offset = round(seconds * SR)
        source = track[:-offset, ::-1] if cross else track[:-offset]
        out[offset:] += source * level
    return out


def pad(chord, duration):
    t = clock(duration)
    result = np.zeros((len(t), 2))
    for index, note in enumerate(chord):
        fundamental = hz(note)
        for channel, cents in enumerate((-4.2, 4.2)):
            pitch = fundamental * 2 ** (cents / 1200)
            tone = np.zeros(len(t))
            for harmonic, level in ((1, 1), (2, .24), (3, .14), (4, .045)):
                phase = index * .93 + harmonic * .13
                tone += level * np.sin(TAU * pitch * harmonic * t + phase)
            sway = .94 + .06 * np.sin(TAU * .18 * t + index + channel)
            result[:, channel] += tone * sway
    result *= envelope(t, .6, 1.7)[:, None] / len(chord)
    return result


def pluck(note, duration=.64, shimmer=False):
    t = clock(duration)
    fundamental = hz(note)
    fundamental_envelope = np.exp(-t * (5.0 if shimmer else 8.2))
    harmonics = np.sin(TAU * fundamental * t)
    harmonics += .30 * np.sin(TAU * fundamental * 2.003 * t) * np.exp(-t * 10)
    harmonics += .13 * np.sin(TAU * fundamental * 3 * t) * np.exp(-t * 18)
    harmonics += .045 * np.sin(TAU * fundamental * 5 * t) * np.exp(-t * 25)
    return harmonics * fundamental_envelope * envelope(t, .006, .04)


def bass(note, duration=.30):
    t = clock(duration)
    f = hz(note)
    body = np.sin(TAU * f * t) + .22 * np.sin(TAU * 2 * f * t)
    body += .075 * np.sin(TAU * 3 * f * t) * np.exp(-t * 9)
    return np.tanh(body * 1.25) * envelope(t, .008, .065) * np.exp(-t * .9)


def kick(strength=1):
    t = clock(.46)
    phase = TAU * (43 * t + 94 * .026 * (1 - np.exp(-t / .026)))
    tone = np.sin(phase) * np.exp(-t * 13)
    click = band_noise(.46, 2800, 9500) * np.exp(-t * 230) * .17
    return np.tanh((tone + click) * 1.45) * envelope(t, .001, .07) * strength


def snare():
    t = clock(.26)
    noise = band_noise(.26, 1000, 10000)
    env = np.exp(-t * 24)
    bursts = .45 * np.exp(-((t - .010) / .003) ** 2) + .35 * np.exp(-((t - .022) / .004) ** 2)
    tone = np.sin(TAU * 185 * t) * np.exp(-t * 33) * .23
    return (noise * (env + bursts) * .48 + tone) * envelope(t, .001, .045)


def hat(opened=False):
    duration = .23 if opened else .073
    t = clock(duration)
    signal = band_noise(duration, 6100, 15500)
    return signal * np.exp(-t * (21 if opened else 62)) * envelope(t, .002, .035)


def impact():
    t = clock(2.4)
    bass_phase = TAU * (36.7 * t + 30 * .09 * (1 - np.exp(-t / .09)))
    low = np.sin(bass_phase) * np.exp(-t * 4)
    air = band_noise(2.4, 900, 8000) * np.exp(-t * 3.1) * .15
    metallic = (np.sin(TAU * 587.3 * t) + .5 * np.sin(TAU * 880 * t)) * np.exp(-t * 8) * .06
    return (low + air + metallic) * envelope(t, .002, .8)


def rise(duration=1.0):
    t = clock(duration)
    noise = band_noise(duration, 1600, 8800)
    swelling = np.sin((t / duration) * np.pi / 2) ** 3
    return noise * swelling * envelope(t, .08, .018)


tracks = {name: np.zeros((N, 2), dtype=np.float32) for name in ("pads", "bass", "drums", "arp", "spark", "fx")}

# Warm, open minor harmony. Ninths keep the electronic arrangement spacious.
chords = [
    (0, 4, [50, 57, 60, 64, 65], 38),
    (4, 4, [50, 57, 60, 64, 65], 38),
    (8, 4, [46, 53, 57, 60, 62], 34),
    (12, 4, [53, 57, 60, 64, 67], 41),
    (16, 4, [48, 55, 60, 62, 64], 36),
    (20, 4, [50, 57, 60, 64, 65], 38),
    (24, 4, [46, 53, 57, 60, 62], 34),
    (28, 2, [48, 55, 60, 62, 64], 36),
    (30, 6, [50, 57, 60, 64, 65, 69], 38),
]
for at, duration, notes, root in chords:
    level = .16 if at < 4 else .24 if at < 30 else .31
    put(tracks["pads"], at, pad(notes, duration + 1.65), level)
    if 4 <= at < 30:
        offsets = [0, .75, 1.5, 2, 2.75, 3.5]
        for index, offset in enumerate(offsets):
            if offset >= duration:
                continue
            put(tracks["bass"], at + offset, bass(root + (12 if index == 5 else 0), .31), .33)

# One original rising motif, evolving in register and density.
motif = [74, 69, 77, 76, 72, 69, 74, 81]
for bar_start in np.arange(4, 30, 2):
    chord_row = next(row for row in reversed(chords) if bar_start >= row[0])
    transposition = {38: 0, 34: -2, 41: 3, 36: -2}[chord_row[3]]
    for step, offset in enumerate([0, .375, .75, 1.25, 1.5, 1.75]):
        note = motif[(step + int(bar_start // 2)) % len(motif)] + transposition
        # Keep the foreground melody sparse during the voice-contract scene.
        if 8 <= bar_start < 13 and step % 2:
            continue
        amp = .078 if bar_start < 24 else .095
        put(tracks["arp"], bar_start + offset, pluck(note), amp, math.sin(step * 1.7) * .55)

# Tactile first-frame sound and clean suspense before the first reveal.
put(tracks["fx"], .08, impact(), .36)
for at, note, level in [(.12, 74, .18), (.62, 81, .11), (1.25, 77, .12), (2.0, 76, .1), (2.75, 74, .16)]:
    put(tracks["spark"], at, pluck(note, 1.4, True), level, -.2 if int(at * 4) % 2 else .25)
put(tracks["fx"], 2.75, rise(1.25), .11, .05)

# Four-on-the-floor foundation with humanized velocity and offbeat accents.
kick_times = []
for beat_index, at in enumerate(np.arange(4, 30, .5)):
    if 27.5 <= at < 28 or 29.5 <= at < 30:
        continue  # A breath before the resolve, not a wall of drums.
    kick_times.append(float(at))
    put(tracks["drums"], at, kick(), .58 if beat_index % 4 == 0 else .50)
    if beat_index % 2 == 1:
        put(tracks["drums"], at + .004, snare(), .20 if at < 24 else .24, .06)
    put(tracks["drums"], at + .25, hat(opened=beat_index % 4 == 3), .08 if beat_index % 4 else .095, .35)
    if at >= 14:
        put(tracks["drums"], at + .125, hat(), .034, -.4)
        put(tracks["drums"], at + .375, hat(), .041, -.25)

for at in [4, 8, 13, 18, 24, 30]:
    put(tracks["fx"], at, impact(), .32 if at in (4, 30) else .19)
    if at > 4:
        put(tracks["fx"], at - .7, rise(.7), .075)
    put(tracks["spark"], at + .035, pluck(86 if at < 30 else 81, 1.8, True), .082, -.3)

# Branded three-note finish: D, A, D. A last kick anchors the reveal, then space.
put(tracks["drums"], 30, kick(), .58)
for at, note, level, pan in [(30.1, 74, .15, -.2), (30.6, 81, .12, .2), (31.1, 86, .16, 0)]:
    put(tracks["spark"], at, pluck(note, 3.4, True), level, pan)
put(tracks["bass"], 30, bass(38, 2.4), .36)

# Controlled ducking creates room for the kick without aggressive pumping.
duck = np.ones(N, dtype=np.float32)
for at in kick_times + [30]:
    start = round(at * SR)
    t = clock(.34)
    curve = 1 - .44 * np.exp(-t * 15)
    count = min(len(t), N - start)
    duck[start:start + count] = np.minimum(duck[start:start + count], curve[:count])
tracks["pads"] *= duck[:, None]
tracks["bass"] *= (.80 + .20 * duck)[:, None]
tracks["arp"] = stereo_delay(tracks["arp"], [(.375, .34, True), (.75, .16, False), (1.125, .075, True)])
tracks["spark"] = stereo_delay(tracks["spark"], [(.25, .24, True), (.625, .18, False), (1, .10, True), (1.5, .05, False)])
tracks["pads"] = stereo_delay(tracks["pads"], [(.041, .14, True), (.113, .10, False), (.271, .06, True)])
tracks["fx"] = stereo_delay(tracks["fx"], [(.14, .15, True), (.33, .08, False)])

mix = sum(tracks.values()).astype(np.float64)
mix -= np.mean(mix, axis=0)
mix = np.tanh(mix * 1.22) / 1.22
fade_start = round(33.7 * SR)
mix[fade_start:] *= np.cos(np.linspace(0, np.pi / 2, N - fade_start))[:, None] ** 2
mix[:480] *= np.linspace(0, 1, 480)[:, None]

# Bandlimited 4x reconstruction estimates intersample peaks before normalizing.
def true_peak(signal):
    peak = 0.0
    for channel in range(2):
        spectrum = np.fft.rfft(signal[:, channel])
        spectrum[-1] *= .5
        upsampled = np.fft.irfft(spectrum, n=N * 4) * 4
        peak = max(peak, float(np.max(np.abs(upsampled))))
    return peak

before = true_peak(mix)
gain = 10 ** (-1.3 / 20) / before
mix *= gain
sample_peak = float(np.max(np.abs(mix)))
rms = float(np.sqrt(np.mean(mix * mix)))

pcm = np.round(np.clip(mix, -1, 1) * 8_388_607).astype(np.int32).reshape(-1)
packed = np.empty((len(pcm), 3), dtype=np.uint8)
for byte in range(3):
    packed[:, byte] = (pcm >> (8 * byte)) & 255
output = ASSETS / "launch-score.wav"
with wave.open(str(output), "wb") as handle:
    handle.setnchannels(2)
    handle.setsampwidth(3)
    handle.setframerate(SR)
    handle.writeframes(packed.tobytes())

report = {
    "file": output.name,
    "duration_seconds": DURATION,
    "sample_rate": SR,
    "channels": 2,
    "bits_per_sample": 24,
    "bpm": 120,
    "frames": N,
    "sample_peak_dbfs": round(20 * math.log10(sample_peak), 3),
    "true_peak_estimate_dbtp_4x": -1.3,
    "rms_dbfs": round(20 * math.log10(rms), 3),
    "clipped_samples": int(np.sum(np.abs(mix) >= 1)),
    "finite": bool(np.isfinite(mix).all()),
    "seed": 60261106,
    "provenance": "Original deterministic synthesized composition. No external recordings or sample packs.",
}
(ROOT / "audio" / "audio-verification.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
print(json.dumps(report, indent=2))
