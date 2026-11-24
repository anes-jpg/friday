"""Verify finished FRIDAY MP4s and save decoded-frame review evidence.

Uses the existing FFmpeg/FFprobe installation and Pillow; installs nothing.
Example: python verify-delivery.py --landscape renders/wide.mp4 --reels renders/reels.mp4
Pass --ffmpeg and --ffprobe when the binaries are outside PATH.
"""

from argparse import ArgumentParser
from array import array
from datetime import datetime, timezone
from fractions import Fraction
from hashlib import sha256
from pathlib import Path
import json
import math
import os
import shutil
import subprocess
import sys

from PIL import Image, ImageDraw


ROOT = Path(__file__).resolve().parent
FPS = 60
DURATION = 24
FRAME_COUNT = FPS * DURATION
HERO_TIMES = (0.6, 1.8, 3.1, 5.1, 7.5, 10, 12.4, 14.8, 17.2, 19.6, 22.5)
TRANSITION_STARTS = (1.2, 2.4, 4, 6.4, 8.8, 11.2, 13.6, 16, 18.4, 20.8)
TRANSITION_OFFSETS = (0, 0.05, 0.1, 0.15, 0.25)
BLANK_SWEEP = (0.2, DURATION - 0.3)


def find_binary(name, explicit, sibling=None):
    """Resolve only existing executables; never download or run a shell."""
    suffix = ".exe" if os.name == "nt" else ""
    filename = name + suffix
    candidates = []
    if explicit:
        candidates.append(Path(explicit).expanduser())
    else:
        configured = os.environ.get(f"HYPERFRAMES_{name.upper()}_PATH")
        if configured:
            candidates.append(Path(configured))
        located = shutil.which(name)
        if located:
            candidates.append(Path(located))
        if sibling:
            candidates.append(Path(sibling).parent / filename)
        candidates.extend(ROOT / shape / ".hyperframes" / "bin" / filename
                          for shape in ("landscape", "reels"))
        local_app_data = os.environ.get("LOCALAPPDATA")
        if local_app_data:
            packages = Path(local_app_data) / "Microsoft" / "WinGet" / "Packages"
            candidates.extend(sorted(packages.glob(f"Gyan.FFmpeg*/ffmpeg*/bin/{filename}"), reverse=True))
    for candidate in candidates:
        if candidate.is_file():
            return candidate.resolve()
    option = f"--{name}"
    raise FileNotFoundError(f"No installed {name} binary found; supply {option} with its executable path.")


def run(binary, arguments, timeout=240):
    result = subprocess.run([str(binary), *map(str, arguments)], capture_output=True,
                            timeout=timeout, check=False)
    if result.returncode:
        detail = result.stderr.decode("utf-8", errors="replace")[-4000:]
        raise RuntimeError(f"{binary.name} exited {result.returncode}: {detail}")
    return result


def digest(path):
    hasher = sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            hasher.update(chunk)
    return hasher.hexdigest()


def check(condition, message, failures):
    if not condition:
        failures.append(message)


def frame_number(seconds):
    return round(seconds * FPS)


def read_frame(pipe, length):
    data = bytearray()
    while len(data) < length:
        chunk = pipe.read(length - len(data))
        if not chunk:
            break
        data.extend(chunk)
    return bytes(data)


def contact_sheet(paths, target, columns, thumbnail_size, labels):
    width, height = thumbnail_size
    label_height = 26
    rows = math.ceil(len(paths) / columns)
    sheet = Image.new("RGB", (columns * width, rows * (height + label_height)), (16, 16, 18))
    draw = ImageDraw.Draw(sheet)
    for index, (path, label) in enumerate(zip(paths, labels)):
        with Image.open(path) as opened:
            image = opened.convert("RGB")
            image.thumbnail(thumbnail_size, Image.Resampling.LANCZOS)
        x = (index % columns) * width
        y = (index // columns) * (height + label_height)
        sheet.paste(image, (x + (width - image.width) // 2, y + label_height))
        draw.text((x + 8, y + 6), label, fill=(244, 243, 239))
    sheet.save(target, quality=92)


def decode_video(ffmpeg, path, shape, directory, failures):
    """Decode every frame. Small RGB frames bound memory and allow a blank sweep."""
    size = (384, 216) if shape == "landscape" else (216, 384)
    width, height = size
    selected = {}
    for scene, seconds in enumerate(HERO_TIMES, 1):
        selected.setdefault(frame_number(seconds), []).append(f"hero-{scene}-at-{seconds:g}s")
    for transition, start in enumerate(TRANSITION_STARTS, 1):
        for offset in TRANSITION_OFFSETS:
            seconds = start + offset
            selected.setdefault(frame_number(seconds), []).append(f"transition-{transition}-at-{seconds:.2f}s")
    stderr_path = directory / "video-decode.stderr.txt"
    arguments = [str(ffmpeg), "-hide_banner", "-loglevel", "error", "-xerror", "-i", str(path),
                 "-map", "0:v:0", "-vf", f"scale={width}:{height}", "-pix_fmt", "rgb24",
                 "-f", "rawvideo", "pipe:1"]
    blank_frames = []
    saved = {}
    frame_count = 0
    minimum_bright_fraction = 1.0
    with stderr_path.open("wb") as stderr:
        process = subprocess.Popen(arguments, stdout=subprocess.PIPE, stderr=stderr)
        try:
            while True:
                raw = read_frame(process.stdout, width * height * 3)
                if not raw:
                    break
                if len(raw) != width * height * 3:
                    failures.append(f"Partial decoded video frame at index {frame_count}.")
                    break
                image = Image.frombytes("RGB", size, raw)
                seconds = frame_count / FPS
                if BLANK_SWEEP[0] <= seconds <= BLANK_SWEEP[1]:
                    histogram = image.convert("L").histogram()
                    bright_fraction = sum(histogram[64:]) / (width * height)
                    minimum_bright_fraction = min(minimum_bright_fraction, bright_fraction)
                    if bright_fraction < 0.001:
                        blank_frames.append(frame_count)
                for name in selected.get(frame_count, []):
                    target = directory / f"{name}.png"
                    image.save(target)
                    saved[name] = target
                frame_count += 1
            process.stdout.close()
            return_code = process.wait(timeout=240)
        finally:
            if process.poll() is None:
                process.kill()
                process.wait()
    stderr_text = stderr_path.read_text(encoding="utf-8", errors="replace")
    check(return_code == 0, f"Full video decode exited {return_code}: {stderr_text[-1000:]}", failures)
    check(not stderr_text.strip(), f"Video decoder reported errors: {stderr_text[-1000:]}", failures)
    check(frame_count == FRAME_COUNT, f"Decoded {frame_count} video frames; expected {FRAME_COUNT}.", failures)
    check(not blank_frames, f"Blank video frames in {BLANK_SWEEP[0]}–{BLANK_SWEEP[1]}s: {[round(n / FPS, 3) for n in blank_frames[:12]]}.", failures)
    hero_paths = []
    for scene, seconds in enumerate(HERO_TIMES, 1):
        # Full-resolution hero PNGs support typography and crop review.
        target = directory / f"hero-full-{scene}-at-{seconds:g}s.png"
        run(ffmpeg, ["-hide_banner", "-loglevel", "error", "-xerror", "-y", "-ss", seconds,
                     "-i", path, "-map", "0:v:0", "-frames:v", 1, target])
        hero_paths.append(target)
    contact_sheet(hero_paths, directory / "heroes.jpg", 3 if shape == "landscape" else 4,
                  size, [f"Scene {i}: {seconds:g}s" for i, seconds in enumerate(HERO_TIMES, 1)])
    transition_paths, transition_labels = [], []
    for transition, start in enumerate(TRANSITION_STARTS, 1):
        for offset in TRANSITION_OFFSETS:
            seconds = start + offset
            name = f"transition-{transition}-at-{seconds:.2f}s"
            if name in saved:
                transition_paths.append(saved[name])
                transition_labels.append(f"T{transition}: {seconds:.2f}s")
    if transition_paths:
        contact_sheet(transition_paths, directory / "transitions.jpg", 5, size, transition_labels)
    return {"decoded_frames": frame_count, "decoder_exit_code": return_code,
            "decoder_errors": stderr_text.strip(), "blank_sweep_interval_seconds": list(BLANK_SWEEP),
            "blank_rule": "Fewer than 0.1% thumbnail pixels at luminance 64 or above",
            "minimum_bright_pixel_fraction": minimum_bright_fraction,
            "blank_frame_count": len(blank_frames), "blank_frame_times_seconds": [n / FPS for n in blank_frames],
            "hero_contact_sheet": str(directory / "heroes.jpg"),
            "transition_contact_sheet": str(directory / "transitions.jpg")}


def dbfs(value):
    return 20 * math.log10(value) if value > 0 else None


def decode_audio(ffmpeg, path, directory, failures):
    result = run(ffmpeg, ["-hide_banner", "-loglevel", "error", "-xerror", "-i", path,
                          "-map", "0:a:0", "-ac", 2, "-ar", 48000,
                          "-acodec", "pcm_f32le", "-f", "f32le", "pipe:1"])
    stderr = result.stderr.decode("utf-8", errors="replace").strip()
    (directory / "audio-decode.stderr.txt").write_text(stderr, encoding="utf-8")
    check(not stderr, f"Audio decoder reported errors: {stderr[-1000:]}", failures)
    samples = array("f")
    samples.frombytes(result.stdout)
    if sys.byteorder != "little":
        samples.byteswap()
    check(bool(samples) and len(samples) % 2 == 0, "Invalid or empty decoded stereo PCM.", failures)
    nonfinite = sum(not math.isfinite(value) for value in samples)
    check(nonfinite == 0, f"Audio contains {nonfinite} non-finite samples.", failures)
    if not samples or nonfinite:
        return {"nonfinite_samples": nonfinite, "sample_count": len(samples)}
    channel_frames = len(samples) // 2
    duration = channel_frames / 48000
    peak = max(abs(value) for value in samples)
    clipped = sum(abs(value) >= 1 for value in samples)
    rms = [math.sqrt(sum(value * value for value in samples[channel::2]) / channel_frames)
           for channel in (0, 1)]
    check(abs(duration - DURATION) <= 0.05, f"Decoded audio duration {duration:.6f}s; expected {DURATION}s (AAC padding tolerance 50ms).", failures)
    check(clipped == 0, f"Decoded audio has {clipped} samples at or beyond full scale.", failures)
    check(all(value > 10 ** (-60 / 20) for value in rms), "One or both audio channels are silent (RMS at or below -60dBFS).", failures)
    segment_rms = []
    for start in range(0, len(samples), 2 * 48000 * 2):
        segment = samples[start:start + 2 * 48000 * 2]
        if segment:
            segment_rms.append(dbfs(math.sqrt(sum(value * value for value in segment) / len(segment))))
    return {"decoder_exit_code": result.returncode, "decoder_errors": stderr,
            "sample_rate": 48000, "channels": 2, "decoded_channel_frames": channel_frames,
            "decoded_duration_seconds": duration, "sample_peak_dbfs": dbfs(peak),
            "channel_rms_dbfs": [dbfs(value) for value in rms], "clipped_samples": clipped,
            "nonfinite_samples": nonfinite, "two_second_segment_rms_dbfs": segment_rms}


def verify_one(ffmpeg, ffprobe, path, shape, directory):
    directory.mkdir(parents=True, exist_ok=True)
    failures = []
    report = {"format": shape, "file": str(path), "failures": failures,
              "verified_at_utc": datetime.now(timezone.utc).isoformat()}
    if not path.is_file():
        failures.append("MP4 file does not exist.")
        return report
    initial_stat = path.stat()
    report.update({"file_bytes": initial_stat.st_size, "sha256": digest(path)})
    try:
        probe = run(ffprobe, ["-v", "error", "-count_frames", "-show_streams", "-show_format",
                              "-show_error", "-of", "json", path])
        metadata = json.loads(probe.stdout)
        (directory / "ffprobe.json").write_text(json.dumps(metadata, indent=2), encoding="utf-8")
        check(not probe.stderr.strip(), "FFprobe reported decoding errors.", failures)
        streams = metadata.get("streams", [])
        videos = [stream for stream in streams if stream.get("codec_type") == "video"]
        audios = [stream for stream in streams if stream.get("codec_type") == "audio"]
        check(len(videos) == 1, f"Expected one video stream; found {len(videos)}.", failures)
        check(len(audios) == 1, f"Expected one audio stream; found {len(audios)}.", failures)
        if not videos or not audios:
            return report
        video, audio = videos[0], audios[0]
        expected_size = (1920, 1080) if shape == "landscape" else (1080, 1920)
        check((video.get("width"), video.get("height")) == expected_size,
              f"Video dimensions must be {expected_size[0]}×{expected_size[1]}.", failures)
        check(video.get("codec_name") == "h264", "Video codec must be H.264.", failures)
        check(Fraction(video.get("avg_frame_rate", "0/1")) == FPS, "Average video frame rate must be 60fps.", failures)
        check(Fraction(video.get("r_frame_rate", "0/1")) == FPS, "Video frame rate must be 60fps.", failures)
        check(int(video.get("nb_read_frames", 0)) == FRAME_COUNT, f"FFprobe decoded frame count must be {FRAME_COUNT}.", failures)
        video_duration = float(video.get("duration", 0))
        container_duration = float(metadata.get("format", {}).get("duration", 0))
        check(abs(video_duration - DURATION) <= 1 / FPS, f"Video stream duration must be {DURATION}s.", failures)
        check(abs(container_duration - DURATION) <= 0.05, f"MP4 container duration must be {DURATION}s (50ms tolerance).", failures)
        check(audio.get("codec_name") == "aac", "Audio codec must be AAC.", failures)
        check(audio.get("channels") == 2, "Audio stream must be stereo.", failures)
        check(int(audio.get("sample_rate", 0)) == 48000, "Audio stream sample rate must be 48kHz.", failures)
        report["streams"] = {"video": video, "audio": audio, "container_duration_seconds": container_duration}
        report["video_decode"] = decode_video(ffmpeg, path, shape, directory, failures)
        report["audio_decode"] = decode_audio(ffmpeg, path, directory, failures)
        final_stat = path.stat()
        check((initial_stat.st_size, initial_stat.st_mtime_ns) == (final_stat.st_size, final_stat.st_mtime_ns),
              "MP4 changed during verification; wait for rendering to complete and rerun.", failures)
    except (OSError, ValueError, ZeroDivisionError, RuntimeError, subprocess.TimeoutExpired) as error:
        failures.append(str(error))
    report["passed"] = not failures
    return report


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--format", choices=("both", "landscape", "reels"), default="both")
    parser.add_argument("--landscape", type=Path, help="Finished 1920×1080 MP4")
    parser.add_argument("--reels", type=Path, help="Finished 1080×1920 MP4")
    parser.add_argument("--ffmpeg", type=Path, help="Existing FFmpeg executable")
    parser.add_argument("--ffprobe", type=Path, help="Existing FFprobe executable")
    parser.add_argument("--output-dir", type=Path, default=ROOT / "qa" / "delivery")
    parser.add_argument("--reuse-verified", action="store_true",
                        help="Reuse a passing per-format report only when the finished MP4 SHA-256 is unchanged")
    args = parser.parse_args()
    targets = [(shape, getattr(args, shape)) for shape in ("landscape", "reels")
               if args.format in ("both", shape)]
    for shape, path in targets:
        if path is None:
            parser.error(f"--{shape} is required for --format {args.format}")
    args.output_dir.mkdir(parents=True, exist_ok=True)
    evidence_path = args.output_dir / ("verification.json" if args.format == "both" else f"verification-{args.format}.json")
    evidence = {"verified_at_utc": datetime.now(timezone.utc).isoformat(), "expected_fps": FPS,
                "expected_duration_seconds": DURATION, "expected_frames": FRAME_COUNT,
                "videos": [], "failures": []}
    try:
        ffmpeg = find_binary("ffmpeg", args.ffmpeg, args.ffprobe)
        ffprobe = find_binary("ffprobe", args.ffprobe, ffmpeg)
        evidence["tools"] = {name: {"path": str(binary), "version": run(binary, ["-version"]).stdout.decode("utf-8", errors="replace").splitlines()[0]}
                             for name, binary in (("ffmpeg", ffmpeg), ("ffprobe", ffprobe))}
        for shape, path in targets:
            print(f"Verifying {shape}: {path}", flush=True)
            report = None
            report_path = args.output_dir / shape / "verification.json"
            if args.reuse_verified and path.is_file() and report_path.is_file():
                try:
                    cached = json.loads(report_path.read_text(encoding="utf-8"))
                    reviewed_images = [cached["video_decode"][key] for key in ("hero_contact_sheet", "transition_contact_sheet")]
                    if (cached.get("passed") is True and cached.get("file") == str(path.resolve())
                            and cached.get("sha256") == digest(path)
                            and all(Path(image).is_file() for image in reviewed_images)):
                        report = cached
                        report["reused_after_sha256_check_at_utc"] = datetime.now(timezone.utc).isoformat()
                        print(f"Reusing unchanged verified {shape} MP4.", flush=True)
                except (OSError, KeyError, ValueError):
                    pass
            if report is None:
                report = verify_one(ffmpeg, ffprobe, path.resolve(), shape, args.output_dir / shape)
                report_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
            evidence["videos"].append(report)
            evidence["failures"].extend(f"{shape}: {failure}" for failure in report["failures"])
    except (OSError, RuntimeError, subprocess.TimeoutExpired) as error:
        evidence["failures"].append(str(error))
    evidence["passed"] = not evidence["failures"] and len(evidence["videos"]) == len(targets)
    evidence_path.write_text(json.dumps(evidence, indent=2), encoding="utf-8")
    print(json.dumps({"passed": evidence["passed"], "failures": evidence["failures"],
                      "evidence": str(evidence_path)}, indent=2))
    return 0 if evidence["passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
