#!/usr/bin/env python3
"""
FRIDAY Piper Neural TTS Server
Provides local, ultra-fast neural speech synthesis via Rhasspy Piper ONNX.
Compatible with OpenAI-compatible /v1/audio/speech endpoint for seamless integration.
"""

import sys
import os
import io
import json
import wave
import time
import argparse
import threading
from http.server import HTTPServer, BaseHTTPRequestHandler
from socketserver import ThreadingMixIn
from pathlib import Path


def disable_slow_windows_wmi_probe():
    """Keep ONNX Runtime import on the non-WMI platform fallback path.

    The bundled Python runtime can spend indefinitely in platform._wmi_query()
    while ONNX Runtime asks platform.system() for its Windows metadata. Piper
    only needs the fallback sys.getwindowsversion()/``ver`` path here, and the
    server process does not use WMI for any other purpose.
    """
    import platform

    def unavailable(*_arguments):
        raise OSError("WMI platform probe unavailable")

    if hasattr(platform, "_wmi_query"):
        platform._wmi_query = unavailable


disable_slow_windows_wmi_probe()

for stream in (sys.stdout, sys.stderr):
    if hasattr(stream, "reconfigure"):
        stream.reconfigure(encoding="utf-8")

# Locate Piper models directory
BASE_DIR = Path(__file__).resolve().parent.parent
possible_dirs = [
    BASE_DIR / "models" / "piper",
    BASE_DIR / "resources" / "models" / "piper",
    Path(sys.executable).parent.parent / "models" / "piper",
    Path.home() / ".cache" / "friday" / "piper",
]
MODELS_DIR = Path(os.environ["FRIDAY_PIPER_MODELS"]) if os.environ.get("FRIDAY_PIPER_MODELS") else next((d for d in possible_dirs if d.exists()), possible_dirs[0])
INSTANCE = os.environ.get("FRIDAY_PIPER_INSTANCE", "standalone")
SYNTHESIS_LOCK = threading.Lock()

# Voice Registry
VOICES = {}
DEFAULT_VOICE = "en_GB-alba-medium"
VOICE_MODELS = {
    "en_GB-alba-medium": ("en_GB-alba-medium.onnx", ("alba", "bf_emma", "friday-irish", "friday-british")),
    "en_US-amy-medium": ("en_US-amy-medium.onnx", ("amy", "af_heart", "af_bella", "af_nicole", "af_sky", "friday-warm")),
}
VOICE_LOAD_LOCK = threading.Lock()

def load_voice(name):
    canonical = name if name in VOICE_MODELS else next(
        (voice for voice, (_, aliases) in VOICE_MODELS.items() if name in aliases),
        None,
    )
    if canonical is None:
        return None
    if name in VOICES:
        return VOICES[name]

    with VOICE_LOAD_LOCK:
        if name in VOICES:
            return VOICES[name]
        filename, aliases = VOICE_MODELS[canonical]
        model_path = MODELS_DIR / filename
        config_path = model_path.with_suffix(".onnx.json")
        if not model_path.exists() or not config_path.exists():
            return None
        try:
            from piper import PiperVoice
        except ImportError:
            print("[Piper Server] ERROR: piper-tts is not installed.", file=sys.stderr)
            return None
        try:
            started = time.time()
            print(f"[Piper Server] Loading voice '{canonical}' from {model_path}...")
            voice = PiperVoice.load(str(model_path), str(config_path))
            for alias in (canonical, *aliases):
                VOICES[alias] = voice
            print(f"[Piper Server] Loaded '{canonical}' in {time.time() - started:.2f}s")
            return voice
        except Exception as error:
            print(f"[Piper Server] Failed to load '{canonical}': {error}", file=sys.stderr)
            return None

def load_voices():
    """Load the default voice at startup; alternate voices load on request."""
    VOICES.clear()
    load_voice(DEFAULT_VOICE)

class ThreadedHTTPServer(ThreadingMixIn, HTTPServer):
    daemon_threads = True

class PiperRequestHandler(BaseHTTPRequestHandler):
    def _send_cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")

    def do_OPTIONS(self):
        self.send_response(204)
        self._send_cors()
        self.end_headers()

    def do_GET(self):
        if self.path in ("/health", "/v1/health", "/"):
            body = json.dumps({
                "status": "ok" if DEFAULT_VOICE in VOICES else "unavailable",
                "engine": "piper-tts",
                "service": "friday-local-speech",
                "instance": INSTANCE,
                "pid": os.getpid(),
                "voices": list(VOICES.keys()),
                "default_voice": DEFAULT_VOICE,
                "timestamp": int(time.time()),
            }).encode("utf-8")
            self.send_response(200 if DEFAULT_VOICE in VOICES else 503)
            self._send_cors()
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        else:
            self.send_response(404)
            self.end_headers()

    def do_POST(self):
        if self.path in ("/v1/audio/speech", "/audio/speech"):
            content_length = int(self.headers.get("Content-Length", 0))
            if content_length <= 0:
                self.send_response(400)
                self.end_headers()
                return

            req_body = self.rfile.read(content_length)
            try:
                data = json.loads(req_body.decode("utf-8"))
            except Exception:
                self.send_response(400)
                self.end_headers()
                return

            text = data.get("input") or data.get("text", "")
            req_voice = data.get("voice", DEFAULT_VOICE)

            if not text.strip():
                self.send_response(400)
                self.end_headers()
                return

            # Resolve voice model
            voice = load_voice(req_voice) or VOICES.get(DEFAULT_VOICE)
            if not voice and VOICES:
                voice = next(iter(VOICES.values()))

            if not voice:
                self.send_response(503)
                self._send_cors()
                self.send_header("Content-Type", "application/json")
                err_msg = json.dumps({"error": "No Piper voice models loaded"}).encode("utf-8")
                self.send_header("Content-Length", str(len(err_msg)))
                self.end_headers()
                self.wfile.write(err_msg)
                return

            try:
                t0 = time.time()
                with SYNTHESIS_LOCK, io.BytesIO() as wav_io:
                    with wave.open(wav_io, "wb") as wav_file:
                        voice.synthesize_wav(text, wav_file)
                    wav_bytes = wav_io.getvalue()
                elapsed_ms = (time.time() - t0) * 1000.0

                self.send_response(200)
                self._send_cors()
                self.send_header("Content-Type", "audio/wav")
                self.send_header("Content-Length", str(len(wav_bytes)))
                self.send_header("X-Synthesis-Time-Ms", f"{elapsed_ms:.1f}")
                self.end_headers()
                self.wfile.write(wav_bytes)
            except Exception as e:
                print(f"[Piper Server] Synthesis error: {e}", file=sys.stderr)
                self.send_response(500)
                self._send_cors()
                self.end_headers()
        else:
            self.send_response(404)
            self.end_headers()

    def log_message(self, format, *args):
        # Concise logging
        if "POST /v1/audio/speech" in str(args):
            print(f"[Piper Server] {args[0]} -> {args[1]}")
        elif "GET /v1/health" not in str(args):
            super().log_message(format, *args)

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("port", type=int, nargs="?", default=8880)
    parser.add_argument("--parent-stdin", action="store_true", help="Stop when the owning app closes its control pipe")
    args = parser.parse_args()

    print("[Piper Server] Initializing Piper Neural Voice Engine...")
    load_voices()
    if DEFAULT_VOICE not in VOICES:
        raise RuntimeError("Default Piper voice did not load. Repair the local speech installation.")

    server = ThreadedHTTPServer(("127.0.0.1", args.port), PiperRequestHandler)
    if args.parent_stdin:
        def watch_parent():
            # The app retains this pipe; EOF also handles a crashed parent.
            sys.stdin.buffer.read()
            server.shutdown()
        threading.Thread(target=watch_parent, name="piper-parent", daemon=True).start()
    print(f"[Piper Server] Live on http://127.0.0.1:{args.port}/ (PID: {os.getpid()})")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("[Piper Server] Shutting down...")
    finally:
        server.server_close()

if __name__ == "__main__":
    main()
