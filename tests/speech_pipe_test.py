"""Raw Windows-compatible speech protocol checks; no microphone/model imports."""
import json
import os
import platform
from pathlib import Path
import subprocess
import sys
import unittest


ADAPTER = Path(__file__).resolve().parents[1] / "core" / "stt_daemon.py"
DRIVER = r"""
import json
import runpy
import sys

adapter = runpy.run_path(sys.argv[1], run_name="speech_pipe_fixture")
assert not any(name in sys.modules for name in ("needle", "numpy", "sounddevice"))
mode, payload = sys.argv[2], json.loads(sys.argv[3])
if mode == "stdin":
    text = sys.stdin.readline().rstrip("\r\n")
    adapter["emit"](type="final", text=text, codepoints=[ord(char) for char in text])
elif mode == "stderr":
    print(payload, file=sys.stderr, flush=True)
    adapter["emit"](type="status", status="ready")
else:
    for event in payload:
        adapter["emit"](**event)
"""


class SpeechPipeTests(unittest.TestCase):
    def test_adapter_disables_slow_windows_wmi_probe(self):
        if not hasattr(platform, "_wmi_query"):
            self.skipTest("platform._wmi_query is only available on Windows builds")
        process = subprocess.run(
            [sys.executable, "-I", "-S", "-B", "-c",
             "import runpy,sys,platform; m=runpy.run_path(sys.argv[1]); "
             "assert callable(m['disable_slow_windows_wmi_probe']); "
             "platform._wmi_query('OS','Version')" , str(ADAPTER)],
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=10, check=False,
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
        )
        self.assertNotEqual(process.returncode, 0)
        self.assertIn(b"WMI platform probe unavailable", process.stderr)

    def run_adapter(self, mode, payload, input_bytes=None):
        env = {**os.environ, "PYTHONIOENCODING": "cp1252", "PYTHONUTF8": "0", "PYTHONDONTWRITEBYTECODE": "1"}
        process = subprocess.run(
            [sys.executable, "-u", "-c", DRIVER, str(ADAPTER), mode, json.dumps(payload)],
            input=input_bytes, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            env=env, timeout=10, check=False,
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
        )
        self.assertEqual(process.returncode, 0, process.stderr.decode("utf-8", errors="backslashreplace"))
        # Match Rust's BufRead::lines(): strict UTF-8, followed by per-line JSON.
        events = [json.loads(line) for line in process.stdout.decode("utf-8").splitlines()]
        return events, process.stderr

    def assert_transcript(self, text):
        expected = {"type": "final", "text": text}
        events, diagnostics = self.run_adapter("events", [expected])
        self.assertEqual(events, [expected])
        self.assertEqual(diagnostics, b"")

    def test_accented_transcript_survives_legacy_pipe_encoding(self):
        self.assert_transcript("Open café notes for José and Zoë")

    def test_cjk_transcript_survives_legacy_pipe_encoding(self):
        self.assert_transcript("東京 中文 한국어")

    def test_typographic_punctuation_survives_legacy_pipe_encoding(self):
        self.assert_transcript("“Friday”—it’s ready… €5")

    def test_input_is_decoded_as_utf8_before_protocol_processing(self):
        text = "café 東京 — finish"
        events, _ = self.run_adapter("stdin", None, (text + "\n").encode("utf-8"))
        self.assertEqual(events, [{"type": "final", "text": text, "codepoints": [ord(char) for char in text]}])

    def test_diagnostics_are_utf8_without_corrupting_stdout_protocol(self):
        text = "Recognizer warning: “José” 東京"
        events, diagnostics = self.run_adapter("stderr", text)
        self.assertEqual(diagnostics.decode("utf-8").strip(), text)
        self.assertEqual(events, [{"type": "status", "status": "ready"}])

    def test_unicode_and_embedded_newlines_keep_json_event_framing(self):
        expected = [
            {"type": "status", "status": "ready", "partial_available": False},
            {"type": "final", "text": "café\n東京\t“ready”"},
            {"type": "error", "error": "Unknown device: 麦克风"},
            {"type": "status", "status": "finished"},
        ]
        events, _ = self.run_adapter("events", expected)
        self.assertEqual(events, expected)


if __name__ == "__main__":
    unittest.main()
