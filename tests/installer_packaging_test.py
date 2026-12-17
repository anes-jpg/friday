"""Installer failures must preserve existing packages and invalidate release evidence."""
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
import zipfile
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import release_build_provenance as provenance
from native_build_layout import LAYOUT_ENVIRONMENT


def load_script(name):
    spec = importlib.util.spec_from_file_location(name, ROOT / "scripts" / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


brand = load_script("brand-windows-installers")
release = load_script("prepare-preview-release")


def build_fixture(root, during_build=None):
    for name in provenance.SOURCE_FILES + provenance.NATIVE_EMBEDDED_INPUTS:
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("fixture source", encoding="utf-8")
    resource = root / "models/test.bin"
    resource.parent.mkdir(parents=True, exist_ok=True)
    resource.write_bytes(b"model input")
    (root / "src-tauri/tauri.conf.json").write_text(json.dumps({"bundle": {"resources": ["../models/*"]}}))

    def compiler(arguments, **kwargs):
        if arguments[1:] == ["build"]:
            frontend = root / "dist/index.html"
            frontend.parent.mkdir(parents=True, exist_ok=True)
            frontend.write_text("built frontend")
        else:
            target = root / "src-tauri/target/release"
            (target / "nsis/x64").mkdir(parents=True, exist_ok=True)
            (target / "wix/x64").mkdir(parents=True, exist_ok=True)
            (target / "friday.exe").write_bytes(b"compiled fixture")
            (target / "nsis/x64/installer.nsi").write_text("fixture setup")
            (target / "wix/x64/main.wxs").write_text("<Wix />")
            if during_build:
                during_build(root)

    with patch.object(provenance.shutil, "which", return_value="pnpm"), patch.object(provenance.subprocess, "run", side_effect=compiler):
        provenance.build(root)
    return provenance.verify_build(root)


class InstallerPackagingTests(unittest.TestCase):
    def setUp(self):
        # This suite builds disposable workspace layouts even when invoked by
        # the wrapper for an external target. Keep its TEMP/TMP selection.
        environment = patch.dict(os.environ, {key: "" for key in LAYOUT_ENVIRONMENT})
        environment.start()
        self.addCleanup(environment.stop)

    def test_msi_failure_leaves_both_previous_packages_untouched(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            nsis = root / "src-tauri/target/release/nsis/x64"
            wix = root / "src-tauri/target/release/wix/x64"
            output = root / "bundle"
            nsis.mkdir(parents=True)
            wix.mkdir(parents=True)
            definitions = [f'!define {name} ""' for name in
                ("INSTALLERICON", "UNINSTALLERICON", "SIDEBARIMAGE", "HEADERIMAGE", "OUTFILE")]
            (nsis / "installer.nsi").write_text('\n'.join(definitions + ['!include MUI2.nsh', 'BrandingText ""']))
            (wix / "main.wxs").write_text(f'<Product UpgradeCode="{brand.UPGRADE_CODE}"><UI>Old UI</UI><UIRef Id="WixUI_InstallDir" /></Product>')
            previous = [output / "nsis/friday_1.0.0_x64-setup.exe", output / "msi/friday_1.0.0_x64_en-US.msi"]
            for path in previous:
                path.parent.mkdir(parents=True)
                path.write_bytes(b"previous verified package")

            def compile_fixture(*arguments):
                if Path(arguments[0]).name == "makensis.exe":
                    staged = root / "scratch/installer-build/packages/nsis/friday_1.0.0_x64-setup.exe"
                    staged.write_bytes(b"new EXE")
                if Path(arguments[0]).name == "light.exe":
                    raise subprocess.CalledProcessError(1, "light.exe")

            with patch.object(brand, "ROOT", root), patch.object(brand, "ART", root / "art"), patch.object(brand, "run", side_effect=compile_fixture), patch.object(brand, "verify_build", return_value={"fixture": True}), patch.object(sys, "argv", ["brand", "--output", str(output)]):
                with self.assertRaises(subprocess.CalledProcessError):
                    brand.main()
            for path in previous:
                self.assertEqual(b"previous verified package", path.read_bytes())
            self.assertFalse((output / "installer-verification.json").exists())

    def test_release_rejects_missing_validation_and_changed_installer(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            bundle = root / "src-tauri/target/release/bundle"
            bundle.mkdir(parents=True)
            package = bundle / "friday.exe"
            package.write_bytes(b"verified installer")
            packages = [(package, "release.exe")]
            with patch.object(release, "ROOT", root):
                with self.assertRaisesRegex(ValueError, "Build and validate"):
                    release.installer_verification(packages)
                record = release.file_record(package)
                record["path"] = str(package)
                report = bundle / "installer-verification.json"
                report.write_text(json.dumps({"branded": True, "msiValidation": "passed", "assets": [record]}))
                with self.assertRaisesRegex(ValueError, "lacks build provenance"):
                    release.installer_verification(packages)
                evidence = build_fixture(root)
                report.write_text(json.dumps({"branded": True, "msiValidation": "passed", "assets": [record], "buildProvenance": evidence}))
                self.assertEqual("passed", release.installer_verification(packages)["windowsMsiValidation"])
                package.write_bytes(b"different installer")
                with self.assertRaisesRegex(ValueError, "changed after validation"):
                    release.installer_verification(packages)

    def test_build_provenance_rejects_source_frontend_resource_and_payload_changes(self):
        for name in ("index.html", "dist/index.html", "models/test.bin", "src-tauri/target/release/friday.exe",
                     *provenance.NATIVE_EMBEDDED_INPUTS):
            with self.subTest(input=name), tempfile.TemporaryDirectory() as directory:
                root = Path(directory)
                evidence = build_fixture(root)
                (root / name).write_bytes(b"changed after build")
                with self.assertRaisesRegex(ValueError, "changed since build capture"):
                    provenance.verify_build(root, evidence)

    def test_source_change_during_native_build_never_produces_valid_evidence(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            with self.assertRaisesRegex(ValueError, "source changed"):
                build_fixture(root, lambda path: (path / "index.html").write_text("changed while compiling"))
            self.assertEqual("building", json.loads((root / provenance.RECORD_PATH).read_text())["status"])
            with self.assertRaisesRegex(ValueError, "incomplete"):
                provenance.verify_build(root)

    def test_generated_payload_tracks_external_runtime_without_allowing_external_source(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory) / "workspace"
            runtime = Path(directory) / "runtime-cache/DirectML.dll"
            runtime.parent.mkdir()
            runtime.write_bytes(b"cached runtime")

            def external_payload(workspace):
                (workspace / "src-tauri/target/release/wix/x64/main.wxs").write_text(
                    f'<Wix><File Source="{runtime.as_posix()}" /></Wix>')

            evidence = build_fixture(root, external_payload)
            record = next(item for item in evidence["nativeOutputs"]
                          if item["name"] == "external:" + runtime.resolve().as_posix())
            self.assertEqual(len(b"cached runtime"), record["size"])
            with self.assertRaisesRegex(ValueError, "outside the workspace"):
                provenance.file_record(root, runtime)
            runtime.write_bytes(b"changed cached runtime")
            with self.assertRaisesRegex(ValueError, "nativeOutputs changed"):
                provenance.verify_build(root, evidence)
            runtime.unlink()
            with self.assertRaisesRegex(ValueError, "missing"):
                provenance.verify_build(root, evidence)

    def test_failed_build_invalidates_previous_evidence(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            build_fixture(root)
            with patch.object(provenance.shutil, "which", return_value="pnpm"), patch.object(provenance.subprocess, "run", side_effect=subprocess.CalledProcessError(1, "pnpm")):
                with self.assertRaises(subprocess.CalledProcessError):
                    provenance.build(root)
            with self.assertRaisesRegex(ValueError, "incomplete"):
                provenance.verify_build(root)

    def test_actual_source_selection_keeps_notices_scripts_and_links(self):
        included = {path.relative_to(ROOT).as_posix() for path in release.source_candidates()}
        for name in ("docs/notices/opencut-MIT.txt", "docs/notices/deepseek-harness-MIT.txt", "docs/notices/mediabunny-MPL-2.0.txt",
                     "src-tauri/resources/dsh-office-downloads-v1.json",
                     "src-tauri/resources/harness-schedule-planner/inventory.json",
                     "examples/brand-identity-studies/civic-assembly/import/identity-study.json",
                     "bench/voice-check.mjs", "bench/hardware_bench.ps1", "bench/generate_release_manifest.mjs",
                     "scripts/verify-creative-suite.mjs", "scripts/verify-opencut.mjs", "docs/creative-suite.md"):
            self.assertIn(name, included)
        self.assertTrue(set(provenance.NATIVE_EMBEDDED_INPUTS).issubset(included))
        self.assertFalse(any(name.startswith("examples/") and name not in provenance.NATIVE_EMBEDDED_INPUTS
                             for name in included))
        for omitted in ("docs/notices/opencut-MIT.txt", "bench/voice-check.mjs", "scripts/verify-opencut.mjs",
                        *provenance.NATIVE_EMBEDDED_INPUTS):
            with self.subTest(omitted=omitted), self.assertRaises(ValueError):
                release.validate_source_selection(included - {omitted})

    def test_archive_filter_cannot_silently_omit_required_native_input(self):
        # Files remain present, but a generic archive filter would drop the SVGs.
        # Required source selection must reject before any archive is written.
        with patch.object(release, "EXCLUDED_SUFFIXES", release.EXCLUDED_SUFFIXES | {".svg"}):
            with self.assertRaisesRegex(ValueError, "Required native embedded source is missing"):
                release.source_candidates()

    def test_apk_metadata_comes_from_verified_signer_and_schemes(self):
        with tempfile.TemporaryDirectory() as directory:
            jar = Path(directory) / "apksigner.jar"
            jar.touch()
            apk = Path(directory) / "fixture.apk"
            apk.write_bytes(b"fixture APK")
            fingerprint = "a" * 64
            result = subprocess.CompletedProcess([], 0, stdout=f"Verified using v1 scheme (JAR signing): false\nVerified using v2 scheme (APK Signature Scheme v2): true\nVerified using v3 scheme (APK Signature Scheme v3): true\nSigner #1 certificate DN: CN=Fixture\nSigner #1 certificate SHA-256 digest: {fingerprint}\n")
            with patch.object(release.subprocess, "run", return_value=result):
                signing = release.apk_signing(apk, jar, expected=fingerprint)
                self.assertEqual(fingerprint, signing["androidCertificateSha256"])
                self.assertEqual(["v2", "v3"], signing["androidSchemes"])
                self.assertEqual("CN=Fixture", signing["androidSignerSubject"])
                with self.assertRaisesRegex(ValueError, "expected update identity"):
                    release.apk_signing(apk, jar, expected="b" * 64)
            with patch.object(release.subprocess, "run", side_effect=subprocess.CalledProcessError(1, "apksigner")):
                with self.assertRaises(subprocess.CalledProcessError):
                    release.apk_signing(apk, jar)
            def change_apk(*args, **kwargs):
                apk.write_bytes(b"different APK")
                return result
            with patch.object(release.subprocess, "run", side_effect=change_apk), self.assertRaisesRegex(ValueError, "changed during"):
                release.apk_signing(apk, jar, expected=fingerprint)

    def test_apk_metadata_rejects_unreported_or_multiple_signers(self):
        with tempfile.TemporaryDirectory() as directory:
            jar = Path(directory) / "apksigner.jar"
            jar.touch()
            apk = Path(directory) / "fixture.apk"
            apk.write_bytes(b"fixture APK")
            for output in ("Verified using v2 scheme: true", "Signer #1 certificate SHA-256 digest: " + "a" * 64,
                           "Signer #1 certificate SHA-256 digest: " + "a" * 64 + "\nSigner #2 certificate SHA-256 digest: " + "a" * 64):
                with self.subTest(output=output), patch.object(release.subprocess, "run", return_value=subprocess.CompletedProcess([], 0, stdout=output)):
                    with self.assertRaises(ValueError):
                        release.apk_signing(apk, jar, expected="a" * 64)

    def test_source_signer_failure_does_not_mutate_existing_release_staging(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            apk = root / "android-client/app/build/outputs/apk/debug/app-debug.apk"
            apk.parent.mkdir(parents=True)
            with zipfile.ZipFile(apk, "w") as archive:
                archive.writestr("AndroidManifest.xml", b"fixture APK")
            (apk.parent / "output-metadata.json").write_text(json.dumps({
                "applicationId": "com.friday.mobile",
                "elements": [{"versionName": "1.2", "versionCode": 3}],
            }))
            (root / "package.json").write_text(json.dumps({"version": "1.0.0"}))
            for relative, content in (
                ("src-tauri/target/release/bundle/nsis/friday_1.0.0_x64-setup.exe", b"MZfixture"),
                ("src-tauri/target/release/bundle/msi/friday_1.0.0_x64_en-US.msi", bytes.fromhex("D0CF11E0A1B11AE1") + b"fixture"),
            ):
                path = root / relative
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(content)
            jar = root / "apksigner.jar"
            jar.touch()
            output = root / "scratch/release-upload"
            output.mkdir(parents=True)
            sentinel = output / "FRIDAY-Companion-1.2-android-debug.apk"
            sentinel.write_bytes(b"preserved candidate")
            with patch.object(release, "ROOT", root), patch.object(release, "OUTPUT", output), \
                    patch.object(release, "apk_signing", side_effect=ValueError("APK signer differs")), \
                    patch.object(release, "installer_verification") as installer_verification, \
                    patch.object(release, "apksigner_jar", return_value=jar), \
                    patch.object(sys, "argv", ["prepare", "--apksigner-jar", str(jar)]):
                with self.assertRaisesRegex(ValueError, "APK signer differs"):
                    release.main()
            self.assertEqual(b"preserved candidate", sentinel.read_bytes())
            self.assertEqual([sentinel], list(output.iterdir()))
            installer_verification.assert_not_called()

    def test_stale_android_version_does_not_mutate_existing_release_staging(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            apk = root / "android-client/app/build/outputs/apk/debug/app-debug.apk"
            apk.parent.mkdir(parents=True)
            with zipfile.ZipFile(apk, "w") as archive:
                archive.writestr("AndroidManifest.xml", b"fixture APK")
            (apk.parent / "output-metadata.json").write_text(json.dumps({
                "applicationId": "com.friday.mobile",
                "elements": [{"versionName": "1.1", "versionCode": 2}],
            }))
            (root / "package.json").write_text(json.dumps({"version": "1.0.0"}))
            output = root / "scratch/release-upload"
            output.mkdir(parents=True)
            sentinel = output / "FRIDAY-Companion-1.1-android-debug.apk"
            sentinel.write_bytes(b"preserved candidate")
            with patch.object(release, "ROOT", root), patch.object(release, "OUTPUT", output), \
                    patch.object(release, "apk_signing") as apk_signing, \
                    patch.object(sys, "argv", ["prepare"]):
                with self.assertRaisesRegex(ValueError, "versionCode must be greater"):
                    release.main()
            self.assertEqual(b"preserved candidate", sentinel.read_bytes())
            self.assertEqual([sentinel], list(output.iterdir()))
            apk_signing.assert_not_called()


if __name__ == "__main__":
    unittest.main()
