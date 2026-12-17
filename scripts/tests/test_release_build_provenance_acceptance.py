"""All compilers are mocked: exercise config provenance without a real build."""
import copy
import hashlib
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
SPEC = importlib.util.spec_from_file_location("acceptance_build_provenance", SCRIPT)
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


class AcceptanceBuildProvenanceTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name).resolve()
        environment = patch.dict(os.environ, {"TAURI_CONFIG": ""})
        environment.start()
        self.addCleanup(environment.stop)
        for name in MODULE.SOURCE_FILES + MODULE.NATIVE_EMBEDDED_INPUTS:
            self.write(name, b"fixture source")
        self.base = {
            "identifier": "com.fixture.friday",
            "build": {"beforeBuildCommand": "pnpm build", "frontendDist": "../dist"},
            "app": {"windows": [{"label": "main"}, {"label": "notch"}]},
            "bundle": {"resources": ["../models/base.bin"]},
        }
        self.write("src-tauri/tauri.conf.json", json.dumps(self.base).encode())
        self.write("models/base.bin", b"base resource")
        self.acceptance_path = self.root / "scratch/profile/tauri-acceptance.override.json"
        self.acceptance = {"app": {"appDirectoriesOverride": {
            key: (self.acceptance_path.parent / key).as_posix()
            for key in sorted(MODULE.APP_DIRECTORY_KEYS)
        }}}
        self.save_acceptance()
        self.calls = []

    def write(self, name, value):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(value)
        return path

    def save_acceptance(self, config=None):
        self.acceptance_path.parent.mkdir(parents=True, exist_ok=True)
        self.acceptance_path.write_text(json.dumps(self.acceptance if config is None else config), encoding="utf-8")

    def compiler(self, arguments, **kwargs):
        self.calls.append(list(arguments))
        self.assertEqual(self.root, kwargs["cwd"])
        self.assertTrue(kwargs["check"])
        if arguments[1:] == ["build"]:
            self.write("dist/index.html", b"built frontend")
            stage = "frontend"
        else:
            self.assertEqual(["pnpm", "tauri", "build", "--bundles", "nsis,msi", "--config",
                              str(self.root / MODULE.OVERRIDE_PATH)], arguments)
            self.write("src-tauri/target/release/friday.exe", b"compiled fixture")
            self.write("src-tauri/target/release/nsis/x64/installer.nsi", b"fixture NSIS")
            self.write("src-tauri/target/release/wix/x64/main.wxs", b"<Wix />")
            stage = "native"
        if self.mutation is not None:
            self.mutation(stage)
        return subprocess.CompletedProcess(arguments, 0)

    def build(self, *, acceptance=False, mutation=None, config_path=None):
        self.mutation = mutation
        supplied = (self.acceptance_path if config_path is None else config_path) if acceptance else None
        with patch.object(MODULE.shutil, "which", return_value="pnpm"), \
             patch.object(MODULE.subprocess, "run", side_effect=self.compiler):
            MODULE.build(self.root, supplied)
        return json.loads((self.root / MODULE.RECORD_PATH).read_text(encoding="utf-8"))

    def reject_before_compiler(self, config=None, *, config_path=None):
        if config is not None:
            self.save_acceptance(config)
        with self.assertRaises((ValueError, OSError)):
            self.build(acceptance=True, config_path=config_path)
        self.assertEqual([], self.calls)
        self.assertEqual("building", json.loads((self.root / MODULE.RECORD_PATH).read_text())["status"])

    def test_default_shipping_commands_and_exact_override_bytes_are_preserved(self):
        evidence = self.build()
        self.assertEqual(["pnpm", "build"], self.calls[0])
        self.assertEqual(2, len(self.calls))
        self.assertEqual(b'{"build":{"beforeBuildCommand":""}}\n',
                         (self.root / MODULE.OVERRIDE_PATH).read_bytes())
        self.assertEqual("shipping", evidence["buildPurpose"])
        self.assertIs(True, evidence["distributionEligible"])
        self.assertIsNone(evidence["buildConfiguration"]["acceptanceInput"])
        self.assertEqual(evidence, MODULE.verify_build(self.root))

    def test_acceptance_binds_supplied_generated_and_merged_config_and_all_native_outputs(self):
        before = self.acceptance_path.read_bytes()
        evidence = self.build(acceptance=True)
        self.assertEqual("acceptance", evidence["buildPurpose"])
        self.assertIs(False, evidence["distributionEligible"])
        config = evidence["buildConfiguration"]
        self.assertEqual(hashlib.sha256(before).hexdigest(), config["acceptanceInput"]["sha256"])
        generated = (self.root / MODULE.OVERRIDE_PATH).read_bytes()
        self.assertEqual(hashlib.sha256(generated).hexdigest(), config["generatedOverride"]["sha256"])
        override = json.loads(generated)
        self.assertEqual(self.acceptance["app"], override["app"])
        self.assertEqual({"beforeBuildCommand": ""}, override["build"])
        merged = MODULE.merge_patch(self.base, override)
        canonical = json.dumps(merged, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()
        self.assertEqual(hashlib.sha256(canonical).hexdigest(), config["mergedConfigInputSha256"])
        self.assertEqual({"src-tauri/target/release/friday.exe",
                          "src-tauri/target/release/nsis/x64/installer.nsi",
                          "src-tauri/target/release/wix/x64/main.wxs"},
                         {item["name"] for item in evidence["nativeOutputs"]})
        self.assertEqual(evidence, MODULE.verify_build(self.root, allow_acceptance=True))
        with self.assertRaisesRegex(ValueError, "not eligible for shipping"):
            MODULE.verify_build(self.root)
        with self.assertRaisesRegex(ValueError, "not eligible for shipping"):
            MODULE.verify_build(self.root, evidence)

    def test_optional_empty_before_build_and_workspace_relative_input_are_accepted(self):
        self.acceptance["build"] = {"beforeBuildCommand": ""}
        self.save_acceptance()
        evidence = self.build(acceptance=True, config_path=self.acceptance_path.relative_to(self.root))
        self.assertEqual(evidence, MODULE.verify_build(self.root, allow_acceptance=True))

    def test_unknown_and_nonempty_overrides_are_rejected_before_any_compiler(self):
        variants = [
            {**self.acceptance, "bundle": {"resources": []}},
            {**self.acceptance, "identifier": "com.other"},
            {"app": {**self.acceptance["app"], "windows": []}},
            {**self.acceptance, "build": {"beforeBuildCommand": "pnpm other"}},
            {**self.acceptance, "build": {"beforeBuildCommand": "", "frontendDist": "other"}},
            {**self.acceptance, "build": None},
            {"app": None}, {"app": {"appDirectoriesOverride": None}},
        ]
        for config in variants:
            with self.subTest(config=config):
                self.reject_before_compiler(config)

    def test_missing_relative_escaping_duplicate_overlapping_and_empty_directories_are_rejected(self):
        directories = self.acceptance["app"]["appDirectoriesOverride"]
        variants = []
        missing = dict(directories)
        missing.pop("log")
        variants.append(missing)
        for value in ("relative", "", "   ", 1, None, self.root.as_posix(), self.acceptance_path.parent.as_posix()):
            variants.append({**directories, "log": value})
        variants.append({**directories, "log": directories["cache"]})
        variants.append({**directories, "log": directories["cache"] + "/nested"})
        for variant in variants:
            with self.subTest(directories=variant):
                self.reject_before_compiler({"app": {"appDirectoriesOverride": variant}})

    def test_occupied_directory_or_existing_file_is_rejected_but_empty_directory_is_accepted(self):
        cache = Path(self.acceptance["app"]["appDirectoriesOverride"]["cache"])
        cache.mkdir()
        (cache / "inherited.txt").write_text("do not use")
        self.reject_before_compiler()
        (cache / "inherited.txt").unlink()
        cache.rmdir()
        cache.write_text("existing file")
        self.reject_before_compiler()
        cache.unlink()
        cache.mkdir()
        evidence = self.build(acceptance=True)
        (cache / "runtime-created.txt").write_text("legitimate later launch state")
        self.assertEqual(evidence, MODULE.verify_build(self.root, allow_acceptance=True))

    def test_external_input_and_wrapper_owned_override_input_are_rejected_before_any_compiler(self):
        outside = self.write("acceptance.json", self.acceptance_path.read_bytes())
        self.reject_before_compiler(config_path=outside)
        generated = self.write(MODULE.OVERRIDE_PATH, self.acceptance_path.read_bytes())
        self.reject_before_compiler(config_path=generated)

    def test_duplicate_json_keys_nonobject_and_oversized_input_are_rejected(self):
        for raw in (b'{"app":{},"app":{}}', b'[]', b' ' * (MODULE.MAX_CONFIG_BYTES + 1)):
            with self.subTest(raw=raw[:40]):
                self.acceptance_path.write_bytes(raw)
                self.reject_before_compiler()

    def test_input_symlink_escape_is_rejected(self):
        outside = self.write("outside/acceptance.json", self.acceptance_path.read_bytes())
        link = self.acceptance_path.parent / "escape.json"
        try:
            link.symlink_to(outside)
        except (OSError, NotImplementedError) as error:
            self.skipTest(f"Symlink creation is unavailable: {error}")
        self.reject_before_compiler(config_path=link)

    def test_raw_input_drift_during_frontend_or_native_build_invalidates_evidence(self):
        for stage_to_change in ("frontend", "native"):
            with self.subTest(stage=stage_to_change):
                self.save_acceptance()
                self.calls.clear()
                def mutate(stage):
                    if stage == stage_to_change:
                        self.acceptance_path.write_bytes(self.acceptance_path.read_bytes() + b" ")
                with self.assertRaisesRegex(ValueError, "buildConfiguration changed since build capture"):
                    self.build(acceptance=True, mutation=mutate)
                self.assertEqual("building", json.loads((self.root / MODULE.RECORD_PATH).read_text())["status"])
                self.assertEqual(1 if stage_to_change == "frontend" else 2, len(self.calls))

    def test_embedded_input_drift_during_either_build_never_certifies_outputs(self):
        name = "src-tauri/resources/dsh-office-downloads-v1.json"
        for stage_to_change in ("frontend", "native"):
            with self.subTest(stage=stage_to_change):
                self.write(name, b"original embedded manifest")
                self.calls.clear()
                def mutate(stage):
                    if stage == stage_to_change:
                        self.write(name, b"modified embedded manifest")
                with self.assertRaisesRegex(ValueError, "source changed since build capture"):
                    self.build(mutation=mutate)
                self.assertEqual("building", json.loads((self.root / MODULE.RECORD_PATH).read_text())["status"])
                self.assertEqual(1 if stage_to_change == "frontend" else 2, len(self.calls))

    def test_missing_embedded_input_invalidates_previous_evidence_before_compilers(self):
        self.build()
        (self.root / MODULE.NATIVE_EMBEDDED_INPUTS[0]).unlink()
        self.calls.clear()
        with self.assertRaisesRegex(ValueError, "Build input is missing or outside"):
            self.build()
        self.assertEqual([], self.calls)
        with self.assertRaisesRegex(ValueError, "incomplete"):
            MODULE.verify_build(self.root)

    def test_generated_override_drift_during_native_build_invalidates_evidence(self):
        def mutate(stage):
            if stage == "native":
                path = self.root / MODULE.OVERRIDE_PATH
                path.write_bytes(path.read_bytes() + b" ")
        with self.assertRaisesRegex(ValueError, "generated override changed"):
            self.build(acceptance=True, mutation=mutate)
        self.assertEqual("building", json.loads((self.root / MODULE.RECORD_PATH).read_text())["status"])

    def test_missing_or_raw_changed_acceptance_input_is_rejected_after_build(self):
        evidence = self.build(acceptance=True)
        original = self.acceptance_path.read_bytes()
        self.acceptance_path.write_bytes(original + b"\n")
        with self.assertRaisesRegex(ValueError, "buildConfiguration changed"):
            MODULE.verify_build(self.root, evidence, allow_acceptance=True)
        self.acceptance_path.unlink()
        with self.assertRaises(OSError):
            MODULE.verify_build(self.root, evidence, allow_acceptance=True)

    def test_configuration_metadata_or_purpose_tampering_is_rejected(self):
        evidence = self.build(acceptance=True)
        variants = []
        changed = copy.deepcopy(evidence)
        changed["buildConfiguration"]["mergedConfigInputSha256"] = "0" * 64
        variants.append(changed)
        changed = copy.deepcopy(evidence)
        changed["buildConfiguration"]["acceptanceInput"]["sha256"] = "0" * 64
        variants.append(changed)
        changed = copy.deepcopy(evidence)
        changed["buildConfiguration"]["generatedOverride"]["sha256"] = "0" * 64
        variants.append(changed)
        changed = copy.deepcopy(evidence)
        changed["buildPurpose"] = "shipping"
        changed["distributionEligible"] = True
        variants.append(changed)
        changed = copy.deepcopy(variants[-1])
        changed["buildConfiguration"]["acceptanceInput"] = None
        variants.append(changed)
        changed = copy.deepcopy(evidence)
        changed["distributionEligible"] = True
        variants.append(changed)
        changed = copy.deepcopy(evidence)
        changed.pop("buildConfiguration")
        variants.append(changed)
        for changed in variants:
            with self.subTest(changed=changed):
                with self.assertRaises(ValueError):
                    MODULE.verify_build(self.root, changed, allow_acceptance=True)

    def test_prepared_manifest_must_embed_the_exact_verified_build_record(self):
        evidence = self.build()
        manifest = self.root / "scratch/release-upload/release-manifest.json"
        manifest.parent.mkdir(parents=True, exist_ok=True)
        manifest.write_text(json.dumps({
            "verification": {"buildProvenance": evidence},
        }), encoding="utf-8")
        MODULE.verify_prepared_manifest(evidence, manifest)

        changed = copy.deepcopy(evidence)
        changed["builtAtUtc"] = "2026-12-14T00:00:00+00:00"
        manifest.write_text(json.dumps({
            "verification": {"buildProvenance": changed},
        }), encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "Prepared release provenance differs"):
            MODULE.verify_prepared_manifest(evidence, manifest)

        manifest.write_text(json.dumps({"verification": {}}), encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "Prepared release provenance differs"):
            MODULE.verify_prepared_manifest(evidence, manifest)

    def test_windows_platform_json_merges_before_override_and_binds_effective_resources(self):
        platform = {"app": {"windows": [{"label": "platform"}]},
                    "bundle": {"resources": ["../models/platform.bin"]}}
        self.write("src-tauri/tauri.windows.conf.json", json.dumps(platform).encode())
        self.write("models/platform.bin", b"platform resource")
        evidence = self.build(acceptance=True)
        self.assertEqual(["models/platform.bin"], [item["name"] for item in evidence["resources"]])
        identity, merged, _ = MODULE.configuration_inputs(self.root, "acceptance", self.acceptance_path)
        self.assertEqual(evidence["buildConfiguration"], identity)
        self.assertEqual([{ "label": "platform"}], merged["app"]["windows"])
        self.assertEqual(2, len(identity["inputs"]))
        self.assertEqual({"a": {"array": [2]}, "keep": True}, MODULE.merge_patch(
            {"a": {"array": [1], "remove": "old"}, "keep": True},
            {"a": {"array": [2], "remove": None}}))

    def test_unsupported_platform_format_and_ambient_config_fail_closed(self):
        platform = self.write("src-tauri/tauri.windows.conf.json5", b"{}")
        self.reject_before_compiler()
        platform.unlink()
        with patch.dict(os.environ, {"TAURI_CONFIG": '{"identifier":"unrecorded"}'}):
            self.reject_before_compiler()
        evidence = self.build()
        with patch.dict(os.environ, {"TAURI_CONFIG": "unrecorded"}), \
             self.assertRaisesRegex(ValueError, "Ambient TAURI_CONFIG"):
            MODULE.verify_build(self.root, evidence)

    def test_shipping_rebuild_replaces_acceptance_config_and_restores_default_eligibility(self):
        self.build(acceptance=True)
        with self.assertRaisesRegex(ValueError, "not eligible for shipping"):
            MODULE.verify_build(self.root)
        self.calls.clear()
        evidence = self.build()
        self.assertEqual("shipping", evidence["buildPurpose"])
        self.assertIs(True, evidence["distributionEligible"])
        self.assertEqual(MODULE.SHIPPING_OVERRIDE, (self.root / MODULE.OVERRIDE_PATH).read_bytes())
        self.assertEqual(evidence, MODULE.verify_build(self.root))

    def test_rejected_or_failed_acceptance_attempt_invalidates_earlier_shipping_evidence(self):
        self.build()
        with patch.object(MODULE.shutil, "which", return_value="pnpm"), \
             patch.object(MODULE.subprocess, "run", side_effect=subprocess.CalledProcessError(1, "mocked compiler")):
            with self.assertRaises(subprocess.CalledProcessError):
                MODULE.build(self.root, self.acceptance_path)
        with self.assertRaisesRegex(ValueError, "incomplete"):
            MODULE.verify_build(self.root)
        state = json.loads((self.root / MODULE.RECORD_PATH).read_text())
        self.assertEqual("acceptance", state["buildPurpose"])
        self.assertIs(False, state["distributionEligible"])

    def test_cli_routes_and_invalid_cross_command_flags(self):
        with patch.object(sys, "argv", ["provenance", "build", "--acceptance-config", str(self.acceptance_path)]), \
             patch.object(MODULE, "build") as mocked:
            MODULE.main()
            mocked.assert_called_once_with(MODULE.ROOT, self.acceptance_path)
        with patch.object(sys, "argv", ["provenance", "verify", "--allow-acceptance"]), \
             patch.object(MODULE, "verify_build", return_value={"buildPurpose": "acceptance"}) as mocked:
            MODULE.main()
            mocked.assert_called_once_with(MODULE.ROOT, allow_acceptance=True)
        for arguments in (["build", "--allow-acceptance"], ["verify", "--acceptance-config", "input.json"]):
            with self.subTest(arguments=arguments), patch.object(sys, "argv", ["provenance", *arguments]), \
                 self.assertRaises(SystemExit) as error:
                MODULE.main()
            self.assertEqual(2, error.exception.code)


if __name__ == "__main__":
    unittest.main()
