"""Offline bundle integrity and Piper protocol; never opens audio devices."""
import importlib.util
import json
import platform
from pathlib import Path
import sys
import tempfile
import threading
import types
import unittest
import urllib.error
import urllib.request
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import prepare_speech_runtime as bundle

spec = importlib.util.spec_from_file_location("piper_service_fixture", ROOT / "scripts/piper_server.py")
piper = importlib.util.module_from_spec(spec)
spec.loader.exec_module(piper)


class SpeechBundleTests(unittest.TestCase):
    def fixture(self, root):
        runtime = root / "runtime"
        runtime.mkdir()
        (runtime / "python.exe").write_bytes(b"fixture")
        lock = root / "lock.json"
        lock.write_text(json.dumps({"assets": {}, "packages": {}, "pythonAbi": "3.12"}))
        manifest = {"schemaVersion": 1, "pythonAbi": "3.12", "packages": {},
                    "lockSha256": bundle.digest(lock), "files": bundle.inventory(runtime)}
        (runtime / "manifest.json").write_text(json.dumps(manifest))
        return runtime, lock

    def test_intact_bundle_verifies(self):
        with tempfile.TemporaryDirectory() as directory:
            runtime, lock = self.fixture(Path(directory))
            self.assertEqual(len(bundle.verify(runtime, lock)["files"]), 1)

    def test_changed_or_missing_file_is_rejected(self):
        for changed in (True, False):
            with self.subTest(changed=changed), tempfile.TemporaryDirectory() as directory:
                runtime, lock = self.fixture(Path(directory))
                if changed:
                    (runtime / "python.exe").write_bytes(b"tampered")
                else:
                    (runtime / "python.exe").unlink()
                with self.assertRaisesRegex(ValueError, "files changed"):
                    bundle.verify(runtime, lock)

    def test_unexpected_package_file_is_rejected(self):
        with tempfile.TemporaryDirectory() as directory:
            runtime, lock = self.fixture(Path(directory))
            (runtime / "extra.py").write_bytes(b"unexpected")
            with self.assertRaisesRegex(ValueError, "unexpected"):
                bundle.verify(runtime, lock)

    def test_manifest_cannot_read_outside_the_bundle(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for name in ("../secret", "C:/secret", "/secret", "..\\secret"):
                with self.subTest(name=name), self.assertRaises(ValueError):
                    bundle.safe_file(root, name)

    def test_lock_change_requires_a_fresh_bundle(self):
        with tempfile.TemporaryDirectory() as directory:
            runtime, lock = self.fixture(Path(directory))
            lock.write_text('{}')
            with self.assertRaisesRegex(ValueError, "lock changed"):
                bundle.verify(runtime, lock)

    def test_prepare_does_not_overwrite_an_existing_bundle(self):
        with tempfile.TemporaryDirectory() as directory:
            runtime, _ = self.fixture(Path(directory))
            with self.assertRaisesRegex(ValueError, "already exists"):
                bundle.prepare(runtime, Path("unused"), Path("unused"), Path("unused"))
            self.assertEqual((runtime / "python.exe").read_bytes(), b"fixture")


class PiperHealthTests(unittest.TestCase):
    def test_wmi_probe_guard_replaces_slow_platform_probe(self):
        original = getattr(platform, "_wmi_query", None)
        if original is None:
            self.skipTest("platform._wmi_query is only available on Windows builds")
        try:
            sentinel = lambda *_arguments: "unexpected sentinel result"
            with patch.object(platform, "_wmi_query", sentinel):
                piper.disable_slow_windows_wmi_probe()
                with self.assertRaisesRegex(OSError, "WMI platform probe unavailable"):
                    platform._wmi_query("OS", "Version")
        finally:
            if original is not None:
                platform._wmi_query = original

    def health(self, voices):
        with patch.object(piper, "VOICES", voices):
            server = piper.ThreadedHTTPServer(("127.0.0.1", 0), piper.PiperRequestHandler)
            thread = threading.Thread(target=server.serve_forever)
            thread.start()
            try:
                request = f"http://127.0.0.1:{server.server_port}/v1/health"
                try:
                    response = urllib.request.urlopen(request, timeout=5)
                except urllib.error.HTTPError as error:
                    response = error
                with response:
                    return response.status, json.loads(response.read())
            finally:
                server.shutdown(); thread.join(); server.server_close()

    def test_empty_or_wrong_voice_set_is_not_ready(self):
        for voices in ({}, {"amy": object()}):
            status, data = self.health(voices)
            self.assertEqual(status, 503)
            self.assertEqual(data["status"], "unavailable")

    def test_ready_response_identifies_the_instance_and_default_voice(self):
        status, data = self.health({piper.DEFAULT_VOICE: object()})
        self.assertEqual(status, 200)
        self.assertEqual(data["service"], "friday-local-speech")
        self.assertEqual(data["instance"], piper.INSTANCE)
        self.assertIn(data["default_voice"], data["voices"])

    def test_default_voice_loads_at_start_and_alternate_loads_only_when_requested(self):
        with tempfile.TemporaryDirectory() as directory:
            models = Path(directory)
            loaded = []
            for filename, _aliases in piper.VOICE_MODELS.values():
                model_path = models / filename
                model_path.touch()
                model_path.with_suffix(".onnx.json").touch()

            class Voice:
                @staticmethod
                def load(model_path, _config_path):
                    loaded.append(Path(model_path).name)
                    return object()

            fake_piper = types.SimpleNamespace(PiperVoice=Voice)
            with patch.dict(sys.modules, {"piper": fake_piper}), \
                 patch.object(piper, "MODELS_DIR", models):
                piper.VOICES.clear()
                try:
                    piper.load_voices()
                    self.assertEqual(loaded, ["en_GB-alba-medium.onnx"])
                    self.assertIn("friday-irish", piper.VOICES)
                    self.assertNotIn("af_heart", piper.VOICES)
                    alternate = piper.load_voice("af_heart")
                    self.assertIsNotNone(alternate)
                    self.assertEqual(loaded, ["en_GB-alba-medium.onnx", "en_US-amy-medium.onnx"])
                    self.assertIs(piper.load_voice("amy"), alternate)
                    self.assertEqual(loaded, ["en_GB-alba-medium.onnx", "en_US-amy-medium.onnx"])
                finally:
                    piper.VOICES.clear()


if __name__ == "__main__":
    unittest.main()
