"""Real fixture files, mocked compilers; no application binaries are built."""
import copy
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

SCRIPT = Path(__file__).resolve().parents[1] / "release_build_provenance.py"
SPEC = importlib.util.spec_from_file_location("layout_provenance", SCRIPT)
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


class ExternalBuildProvenanceTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.base = Path(directory.name).resolve()
        self.root = self.base / "workspace"
        self.target = self.base / "external target"
        self.calls = []
        self.mutation = None
        environment = patch.dict(os.environ, {"TAURI_CONFIG": "", **{key: "" for key in MODULE._layout_module.LAYOUT_ENVIRONMENT}})
        environment.start()
        self.addCleanup(environment.stop)
        for name in MODULE.SOURCE_FILES + MODULE.NATIVE_EMBEDDED_INPUTS:
            self.write(self.root / name, b"fixture source")
        self.write(self.root / "src-tauri/tauri.conf.json", b'{"bundle":{"resources":["../models/base.bin"]}}')
        self.write(self.root / "models/base.bin", b"model")

    def write(self, path, content):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content)

    def compiler(self, arguments, **kwargs):
        self.calls.append((arguments, kwargs))
        if arguments[1:] == ["build"]:
            self.write(self.root / "dist/index.html", b"built frontend")
        else:
            if "--target-dir" in arguments:
                target = Path(arguments[arguments.index("--target-dir") + 1])
                release = MODULE.select_layout(self.root, target).release_dir
            else:
                release = MODULE.select_layout(self.root).release_dir
            self.write(release / "friday.exe", b"compiled native")
            self.write(release / "nsis/x64/installer.nsi", b"generated installer")
            self.write(release / "wix/x64/main.wxs", b"<Wix />")
        if self.mutation:
            self.mutation(arguments)
        return subprocess.CompletedProcess(arguments, 0)

    def build(self, target=None, acceptance=None):
        with patch.object(MODULE.shutil, "which", return_value="pnpm"), \
                patch.object(MODULE.subprocess, "run", side_effect=self.compiler):
            MODULE.build(self.root, acceptance, target_dir=target)
        return MODULE.verify_build(self.root, target_dir=target, allow_acceptance=acceptance is not None)

    def test_external_build_binds_exact_cli_environment_layout_and_outputs(self):
        before = dict(os.environ)
        evidence = self.build(self.target)
        layout = MODULE.select_layout(self.root, self.target)
        self.assertEqual(3, evidence["schemaVersion"])
        self.assertEqual(layout.identity(), evidence["buildLayout"])
        self.assertEqual(MODULE.build_invocation(layout), evidence["buildInvocation"])
        self.assertEqual(["pnpm", *evidence["buildInvocation"]["native"]], self.calls[-1][0])
        for arguments, options in self.calls:
            self.assertEqual(self.root, options["cwd"])
            self.assertEqual(str(self.target), options["env"]["CARGO_TARGET_DIR"])
            self.assertEqual(str(self.target), options["env"]["CARGO_BUILD_BUILD_DIR"])
            self.assertEqual(str(layout.temp_dir), options["env"]["TEMP"])
        self.assertEqual(before, dict(os.environ))
        self.assertFalse((self.root / MODULE.RECORD_PATH).exists())
        self.assertFalse((self.root / MODULE.OVERRIDE_PATH).exists())
        self.assertTrue(all(item["name"].startswith("external:" + self.target.as_posix())
                            for item in evidence["nativeOutputs"]))
        self.assertEqual(MODULE.SHIPPING_OVERRIDE, layout.override_path.read_bytes())

    def test_missing_external_record_does_not_fall_back_to_valid_default(self):
        self.build()
        with self.assertRaisesRegex(ValueError, "No build provenance"):
            MODULE.verify_build(self.root, target_dir=self.target)

    def test_selected_record_or_passed_evidence_cannot_redirect_output_reads(self):
        evidence = self.build(self.target)
        with self.assertRaisesRegex(ValueError, "layout differs"):
            MODULE.verify_build(self.root, evidence)
        for key in ("targetDir", "buildDir", "targetTriple", "releaseDir", "mode"):
            changed = copy.deepcopy(evidence)
            changed["buildLayout"][key] = "different"
            with self.subTest(key=key), self.assertRaisesRegex(ValueError, "layout differs"):
                MODULE.verify_build(self.root, changed, target_dir=self.target)
        changed = copy.deepcopy(evidence)
        changed["buildInvocation"]["environment"]["CARGO_TARGET_DIR"] = "stale"
        with self.assertRaisesRegex(ValueError, "invocation differs"):
            MODULE.verify_build(self.root, changed, target_dir=self.target)

    def test_failed_external_build_invalidates_selected_evidence_and_preserves_default(self):
        self.build()
        default_bytes = (self.root / MODULE.RECORD_PATH).read_bytes()
        self.build(self.target)
        before = dict(os.environ)
        with patch.object(MODULE.shutil, "which", return_value="pnpm"), \
                patch.object(MODULE.subprocess, "run", side_effect=subprocess.CalledProcessError(1, "compiler")):
            with self.assertRaises(subprocess.CalledProcessError):
                MODULE.build(self.root, target_dir=self.target)
        with self.assertRaisesRegex(ValueError, "incomplete"):
            MODULE.verify_build(self.root, target_dir=self.target)
        self.assertEqual(default_bytes, (self.root / MODULE.RECORD_PATH).read_bytes())
        self.assertEqual(before, dict(os.environ))

    def test_selected_native_output_mutation_or_missing_file_cannot_use_legacy(self):
        self.build()
        evidence = self.build(self.target)
        executable = MODULE.select_layout(self.root, self.target).release_dir / "friday.exe"
        executable.write_bytes(b"changed executable")
        with self.assertRaisesRegex(ValueError, "nativeOutputs changed"):
            MODULE.verify_build(self.root, evidence, target_dir=self.target)
        executable.unlink()
        with self.assertRaisesRegex(ValueError, "missing"):
            MODULE.verify_build(self.root, evidence, target_dir=self.target)

    def test_source_drift_during_external_build_leaves_incomplete_record(self):
        self.mutation = lambda arguments: self.write(self.root / "index.html", b"drift") if "tauri" in arguments else None
        with self.assertRaisesRegex(ValueError, "source changed"):
            self.build(self.target)
        with self.assertRaisesRegex(ValueError, "incomplete"):
            MODULE.verify_build(self.root, target_dir=self.target)

    def test_external_acceptance_remains_non_shipping(self):
        acceptance = self.root / "scratch/profile/config.json"
        self.write(acceptance, json.dumps({"app": {"appDirectoriesOverride": {
            key: str(acceptance.parent / key) for key in MODULE.APP_DIRECTORY_KEYS}}}).encode())
        evidence = self.build(self.target, acceptance)
        self.assertFalse(evidence["distributionEligible"])
        with self.assertRaisesRegex(ValueError, "not eligible for shipping"):
            MODULE.verify_build(self.root, evidence, target_dir=self.target)

    def test_schema_two_record_requires_rebuild(self):
        evidence = self.build(self.target)
        evidence["schemaVersion"] = 2
        with self.assertRaisesRegex(ValueError, "incomplete"):
            MODULE.verify_build(self.root, evidence, target_dir=self.target)

    def test_cli_routes_explicit_selection(self):
        with patch.object(sys, "argv", ["provenance", "build", "--target-dir", str(self.target)]), \
                patch.object(MODULE, "build") as build:
            MODULE.main()
            build.assert_called_once_with(MODULE.ROOT, None, target_dir=self.target)
        with patch.object(sys, "argv", ["provenance", "verify", "--target-dir", str(self.target)]), \
                patch.object(MODULE, "verify_build", return_value={"buildPurpose": "shipping"}) as verify:
            MODULE.main()
            verify.assert_called_once_with(MODULE.ROOT, allow_acceptance=False, target_dir=self.target)


if __name__ == "__main__":
    unittest.main()
