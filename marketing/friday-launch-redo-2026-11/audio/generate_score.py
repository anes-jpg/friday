"""FRIDAY / SIGNAL. Original 24-second score and picture-synchronized sound design.

All sources are mathematical oscillators and deterministic noise; no recordings,
sample packs, external songs, or reference-video audio are used. Requires only
the existing NumPy runtime. Output: stereo 48 kHz, 24-bit PCM, exact 24 seconds.
"""
from pathlib import Path
import json
import math
import wave

import numpy as np

SR = 48_000
SECONDS = 24
N = SR * SECONDS
TAU = 2 * np.pi
SEED = 261107150
RNG = np.random.default_rng(SEED)
ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / "assets"
ASSETS.mkdir(parents=True, exist_ok=True)


def clock(seconds):
    return np.arange(round(seconds * SR), dtype=np.float64) / SR


def hz(note):
    return 440 * 2 ** ((note - 69) / 12)


def gate(t, attack=.002, release=.04):
    duration = len(t) / SR
    return (np.minimum(t / attack, 1) ** 2
            * np.minimum((duration - t) / release, 1) ** 2)


def noise(seconds, low, high):
    t = clock(seconds)
    frequencies = np.fft.rfftfreq(len(t), 1 / SR)
    spectrum = np.fft.rfft(RNG.normal(0, 1, len(t)))
    response = (1 / (1 + (low / np.maximum(frequencies, 1)) ** 6)
                / (1 + (frequencies / high) ** 8))
    signal = np.fft.irfft(spectrum * response, n=len(t))
    return signal / max(np.std(signal), 1e-9)


def place(track, at, signal, level=1, pan=0):
    start = round(at * SR)
    if start < 0:
        signal = signal[-start:]
        start = 0
    length = min(len(signal), N - start)
    if length <= 0:
        return
    if signal.ndim == 2:
        track[start:start + length] += signal[:length] * level
    else:
        angle = (pan + 1) * np.pi / 4
        track[start:start + length, 0] += signal[:length] * level * np.cos(angle)
        track[start:start + length, 1] += signal[:length] * level * np.sin(angle)


def kick():
    t = clock(.27)
    phase = TAU * (44 * t + 85 * .018 * (1 - np.exp(-t / .018)))
    body = np.sin(phase) * np.exp(-t * 18)
    transient = noise(.27, 2400, 8200) * np.exp(-t * 390) * .12
    return np.tanh((body + transient) * 1.25) * gate(t, .0007, .04)


def rim():
    t = clock(.09)
    body = (np.sin(TAU * 1640 * t) + .53 * np.sin(TAU * 2470 * t))
    return (body * np.exp(-t * 86) + noise(.09, 1600, 6600)
            * np.exp(-t * 110) * .45) * gate(t, .0006, .02)


def hat(opened=False):
    duration = .12 if opened else .043
    t = clock(duration)
    return noise(duration, 6500, 14000) * np.exp(-t * (42 if opened else 115)) * gate(t, .001, .012)


def click(pitch=2100):
    t = clock(.055)
    return (np.sin(TAU * pitch * t) * .65 + noise(.055, 3100, 11000) * .22) * np.exp(-t * 175) * gate(t, .0006, .012)


def bass(note=38, seconds=.22):
    t = clock(seconds)
    f = hz(note)
    body = np.sin(TAU * f * t) + .17 * np.sin(TAU * 2 * f * t)
    body += .055 * np.sin(TAU * 3 * f * t) * np.exp(-t * 21)
    return np.tanh(body * 1.2) * gate(t, .004, .06) * np.exp(-t * 1.7)


def metal(note=62, seconds=.65):
    t = clock(seconds)
    f = hz(note)
    # Inharmonic partials evoke a small struck metal sculpture, not a chime arp.
    body = np.sin(TAU * f * t + 1.8 * np.sin(TAU * f * 1.414 * t) * np.exp(-t * 25))
    body += .21 * np.sin(TAU * f * 2.756 * t) * np.exp(-t * 17)
    body += .09 * np.sin(TAU * f * 4.073 * t) * np.exp(-t * 25)
    return body * np.exp(-t * 7.7) * gate(t, .001, .09)


def impact(seconds=1):
    t = clock(seconds)
    phase = TAU * (36.7 * t + 60 * .035 * (1 - np.exp(-t / .035)))
    low = np.sin(phase) * np.exp(-t * 6)
    shell = noise(seconds, 700, 4600) * np.exp(-t * 20) * .15
    return (low + shell) * gate(t, .0015, .18)


def sweep(seconds=.28):
    t = clock(seconds)
    air = noise(seconds, 1700, 6500)
    shape = np.sin(np.pi * t / seconds) ** 2.5
    tonal = np.sin(TAU * (380 * t + 700 * t * t)) * .13
    mono = (air * .35 + tonal) * shape * gate(t, .004, .024)
    pan = np.linspace(-.65, .65, len(t))
    angle = (pan + 1) * np.pi / 4
    return np.column_stack((mono * np.cos(angle), mono * np.sin(angle)))


def texture(seconds):
    t = clock(seconds)
    left = np.sin(TAU * 146.82 * t) + .3 * np.sin(TAU * 220.04 * t)
    right = np.sin(TAU * 146.91 * t) + .3 * np.sin(TAU * 220.14 * t)
    envelope = gate(t, .25, .6) * (.8 + .2 * np.cos(TAU * .13 * t))
    return np.column_stack((left, right)) * envelope[:, None]


tracks = {name: np.zeros((N, 2), dtype=np.float32)
          for name in ("drums", "bass", "metal", "fx", "texture")}
kick_times = []

# Opening typography: dry, deliberate hits with space; first brand at 2.4s.
for at, level in [(0, .42), (.8, .27), (1.6, .30), (2.0, .21)]:
    place(tracks["fx"], at + .012, impact(.65), level)
    place(tracks["metal"], at + .008, metal(50, .4), .085, -.2 if at % 1 else .2)
for at in [.2, .6, 1.2, 1.8, 2.2]:
    place(tracks["drums"], at, click(1900 if at < 1 else 2350), .12, (-1) ** round(at * 5) * .35)
place(tracks["fx"], 2.10, sweep(.3), .17)
place(tracks["fx"], 2.4, impact(1.2), .52)
place(tracks["metal"], 2.41, metal(62, 1.2), .17, 0)
place(tracks["texture"], 2.4, texture(1.65), .035)

# Voice has a low pulse and delicate tactile clicks instead of foreground melody.
for at in [4.0, 4.8, 5.6]:
    place(tracks["bass"], at, bass(38, .26), .25)
for at in [4.2, 4.6, 5.0, 5.4, 5.8, 6.0]:
    place(tracks["drums"], at, click(2400), .065, .3)

# Six-beat editorial phrases; syncopation changes across the montage.
sections = [6.4, 8.8, 11.2, 13.6, 16.0, 18.4]
for section_index, start in enumerate(sections):
    energy = .84 + .027 * section_index
    bass_note = [38, 38, 36, 38, 41, 38][section_index]
    for beat in range(6):
        at = start + beat * .4
        # Half-beat breath before the final control-to-brand handoff.
        if at >= 20.4:
            continue
        if beat in (0, 2, 3, 5):
            place(tracks["drums"], at, kick(), .58 * energy)
            kick_times.append(at)
        if beat in (1, 4):
            place(tracks["drums"], at + .004, rim(), .17 * energy, .08)
        place(tracks["drums"], at + .2, hat(opened=beat == 5), .075 * energy, .38)
        if section_index >= 2 and beat % 2 == 0:
            place(tracks["drums"], at + .1, hat(), .029, -.38)
            place(tracks["drums"], at + .3, click(3800), .032, -.17)
    for index, offset in enumerate([0, .7, 1.0, 1.6, 2.1]):
        at = start + offset
        if at >= 20.4:
            continue
        note = bass_note + (12 if index == 4 and section_index % 2 else 0)
        place(tracks["bass"], at, bass(note, .19 if index % 2 else .27), .37 * energy)
    # One off-grid struck accent per phrase, with a quiet mirrored echo.
    at = start + 1.35
    place(tracks["metal"], at, metal(62 if section_index % 2 == 0 else 69), .06, -.42)
    place(tracks["metal"], at + .19, metal(62 if section_index % 2 == 0 else 69), .017, .42)

# Short transformations mark the picture edit; no broad corporate riser bed.
for index, at in enumerate([4.0] + sections):
    place(tracks["fx"], at - .22, sweep(.22), .105 if at != 6.4 else .16)
    place(tracks["fx"], at, impact(.7), .22 if at != 6.4 else .34)
    place(tracks["metal"], at + .01, metal(50 + (12 if index % 2 else 0), .5), .085)
place(tracks["texture"], 11.2, texture(4.8), .022)
place(tracks["texture"], 16.0, texture(4.6), .031)

# Resolution: bass drops out, one solid signature and a three-strike metal tail.
place(tracks["fx"], 20.54, sweep(.26), .19)
place(tracks["fx"], 20.8, impact(2.4), .59)
place(tracks["bass"], 20.8, bass(38, 1.7), .32)
place(tracks["texture"], 20.8, texture(3.2), .064)
for at, note, level, pan in [(20.81, 62, .16, -.15), (21.2, 69, .10, .15), (21.6, 74, .12, 0)]:
    sound = metal(note, 1.8)
    place(tracks["metal"], at, sound, level, pan)
    for delay, gain in [(.16, .18), (.41, .09), (.67, .045)]:
        place(tracks["metal"], at + delay, sound, level * gain, -pan)

# Slight low-end breathing preserves kick articulation without obvious pumping.
duck = np.ones(N, dtype=np.float32)
for at in kick_times:
    start = round(at * SR)
    curve = 1 - .37 * np.exp(-clock(.21) * 24)
    count = min(len(curve), N - start)
    duck[start:start + count] = np.minimum(duck[start:start + count], curve[:count])
tracks["bass"] *= duck[:, None]
tracks["texture"] *= (.75 + .25 * duck[:, None])

mix = sum(tracks.values()).astype(np.float64)
mix -= np.mean(mix, axis=0)
mix = np.tanh(mix * 1.12) / 1.12
mix[:round(.002 * SR)] *= np.linspace(0, 1, round(.002 * SR))[:, None]
fade = round(22.5 * SR)
mix[fade:] *= np.cos(np.linspace(0, np.pi / 2, N - fade))[:, None] ** 2


def true_peak(signal):
    peak = 0
    for channel in range(2):
        spectrum = np.fft.rfft(signal[:, channel])
        spectrum[-1] *= .5
        reconstructed = np.fft.irfft(spectrum, n=N * 4) * 4
        peak = max(peak, float(np.max(np.abs(reconstructed))))
    return peak


mix *= 10 ** (-1.5 / 20) / true_peak(mix)
pcm = np.round(mix * 8_388_607).astype(np.int32).reshape(-1)
packed = np.empty((len(pcm), 3), dtype=np.uint8)
for byte in range(3):
    packed[:, byte] = (pcm >> (8 * byte)) & 255
output = ASSETS / "signal-score.wav"
with wave.open(str(output), "wb") as wav:
    wav.setnchannels(2)
    wav.setsampwidth(3)
    wav.setframerate(SR)
    wav.writeframes(packed.tobytes())

report = {
    "file": str(output.relative_to(ROOT)),
    "frames": N,
    "duration_seconds": SECONDS,
    "sample_rate": SR,
    "channels": 2,
    "bits_per_sample": 24,
    "bpm": 150,
    "sample_peak_dbfs": round(20 * math.log10(float(np.max(np.abs(mix)))), 4),
    "true_peak_estimate_dbtp_4x": round(20 * math.log10(true_peak(mix)), 4),
    "rms_dbfs": round(20 * math.log10(float(np.sqrt(np.mean(mix * mix)))), 4),
    "clipped_samples": int(np.count_nonzero(np.abs(mix) >= 1)),
    "finite": bool(np.isfinite(mix).all()),
    "seed": SEED,
    "provenance": "Original deterministic oscillator/noise synthesis; no audio from references or third-party samples.",
}
(ROOT / "audio" / "synthesis-verification.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
print(json.dumps(report, indent=2))
