# FRIDAY / SIGNAL — original score

24.000 seconds, 150 BPM, stereo 48 kHz, 24-bit PCM. Dry electronic percussion,
restrained sub-bass, struck metallic tones and brief stereo transformations.
The tonal center is D; there is no looping corporate chord progression or
foreground arpeggio. No narration is included.

| Time | Picture cue and musical treatment |
| --- | --- |
| 0–2.4 | Typographic hook: deliberate short low hits and alternating tactile clicks. |
| 2.4–4 | FRIDAY reveal: one deep impact and metallic strike, then space. |
| 4–6.4 | Voice: sparse low pulses and quiet clicks keep the foreground clear. |
| 6.4–8.8 | Workspace: syncopated kick, dry rim and offbeat hat groove enters. |
| 8.8–11.2 | Nodes: another six-beat phrase and short transformation sweep. |
| 11.2–13.6 | 3D: low tonal change, additional delicate percussion, quiet metallic texture. |
| 13.6–16 | Video: rhythmic variation, precise impact at the edit. |
| 16–18.4 | Extensions/models: subtly increased energy; restrained F bass phrase. |
| 18.4–20.8 | Control: return to D; half-beat breath from 20.4 before the final reveal. |
| 20.8–24 | Final FRIDAY: signature impact, D–A–D metal strikes at 20.81/21.2/21.6, then a natural tail. Fade begins at 22.5; final millisecond is effectively silent. |

All sounds are original oscillator/noise synthesis authored in
`generate_score.py`, using deterministic seed `261107150` and existing NumPy.
No audio from the supplied reference videos, stock songs, external recordings,
sample packs, or third-party compositions was copied or incorporated. This is
asset provenance, not a claim of exclusive copyright in generated output.
No FRIDAY application dependency was added.

The canonical render input is `../assets/signal-score.wav`. Synthesis arrays
are reported in `synthesis-verification.json`; `verify_score.py` separately
decodes the delivered 24-bit PCM file, checks format, duration, peaks, finite
samples, clipping, stereo and the final tail, and writes `wav-verification.json`.

Fresh FFmpeg 9.0 analysis measured the delivered WAV at **−16.92 LUFS integrated**,
**−1.50 dBTP**, and **6.20 LU loudness range**. `ffmpeg-loudness.json` preserves
the actual analyzer output. The analyzer's hypothetical normalized output went
to a null sink and did not replace the WAV. A quiet voice section and short
closing tail deliberately lower integrated loudness relative to the main groove.

Regenerate with an existing Python/NumPy runtime:

```powershell
python audio/generate_score.py
python audio/verify_score.py
```
