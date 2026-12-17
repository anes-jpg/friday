"""External package selection with isolated files and mocked compiler/signature tools."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import unittest
import zipfile
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
from native_build_layout import select_layout


def load_script(name):
    spec = importlib.util.spec_from_file_location(name, ROOT / "scripts" / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


BRAND = load_script("brand-windows-installers")
RELEASE = load_script("prepare-preview-release")


class ExternalNativePackagingTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.base = Path(directory.name).resolve()
        self.root = self.base / "workspace"
        self.root.mkdir()
        self.target = self.base / "native target with spaces"
        self.layout = select_layout(self.root, self.target)
        self.default = select_layout(self.root)
        for module in (BRAND, RELEASE):
            context = patch.object(module, "ROOT", self.root)
            context.start()
            self.addCleanup(context.stop)
        artwork = patch.object(BRAND, "ART", self.root / "art")
        artwork.start()
        self.addCleanup(artwork.stop)
        self.provenance = {"fixture": "compiler/signature tools are mocked"}

    def write(self, path, content):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content)
        return path

    def generated(self, layout, marker=b"selected external source"):
        nsis = layout.release_dir / "nsis/x64"
        definitions = [f'!define {name} ""' for name in
                       ("INSTALLERICON", "UNINSTALLERICON", "SIDEBARIMAGE", "HEADERIMAGE", "OUTFILE")]
        self.write(nsis / "installer.nsi", ("\n".join(definitions + ['!include MUI2.nsh', 'BrandingText ""'])
                   + "\n; " + marker.decode()).encode())
        self.write(nsis / "fixture.nsh", marker)
        self.write(layout.release_dir / "wix/x64/main.wxs",
                   f'<Product UpgradeCode="{BRAND.UPGRADE_CODE}"><UI>Old UI</UI><UIRef Id="WixUI_InstallDir" /></Product>'.encode())
        self.write(layout.release_dir / "wix/x64/locale.wxl", marker)

    def packages(self, layout):
        exe = self.write(layout.bundle_dir / "nsis/friday_1.0.0_x64-setup.exe", b"MZfixture EXE")
        msi = self.write(layout.bundle_dir / "msi/friday_1.0.0_x64_en-US.msi", bytes.fromhex("D0CF11E0A1B11AE1") + b"fixture MSI")
        return [(exe, "FRIDAY-1.0.0-windows-x64-setup.exe"), (msi, "FRIDAY-1.0.0-windows-x64.msi")]

    def receipt(self, layout, packages):
        records = [{**RELEASE.file_record(path), "path": str(path)} for path, _ in packages]
        report = {"branded": True, "msiValidation": "passed", "assets": records, "buildProvenance": self.provenance}
        self.write(layout.bundle_dir / "installer-verification.json", json.dumps(report).encode())
        return report

    def brand(self, *extra):
        with patch.object(sys, "argv", ["brand", "--target-dir", str(self.target), *extra]):
            BRAND.main()

    def test_prepare_only_selects_external_generated_sources_without_legacy_fallback(self):
        self.generated(self.layout)
        self.generated(self.default, b"stale legacy source")
        with patch.object(BRAND, "verify_build", return_value=self.provenance) as verify, \
                patch.object(BRAND, "run") as compiler:
            self.brand("--prepare-only")
        verify.assert_called_once_with(self.root, target_dir=self.target)
        compiler.assert_not_called()
        work = next(self.layout.work_dir.glob("branding-*"))
        self.assertIn("selected external source", (work / "installer.nsi").read_text())
        self.assertNotIn("stale legacy source", (work / "installer.nsi").read_text())
        self.assertEqual(b"selected external source", (work / "fixture.nsh").read_bytes())
        self.assertFalse(self.default.work_dir.exists())

    def test_missing_selected_generated_source_never_uses_existing_default_source(self):
        self.generated(self.default)
        with patch.object(BRAND, "verify_build", return_value=self.provenance), \
                patch.object(BRAND, "run") as compiler:
            with self.assertRaises(FileNotFoundError):
                self.brand("--prepare-only")
        compiler.assert_not_called()
        self.assertFalse(self.layout.bundle_dir.exists())

    def test_external_brand_output_must_be_selected_bundle(self):
        for output in (self.root / "bundle", self.target / "other-output", self.base / "arbitrary"):
            with self.subTest(output=output), patch.object(BRAND, "verify_build") as verify:
                with self.assertRaises(ValueError):
                    self.brand("--output", str(output))
                verify.assert_not_called()

    def compiler(self, *, fail_msi=False, omit_msi=False):
        def compile_fixture(*arguments, **options):
            self.assertEqual(self.layout.environment(), options["env"])
            self.assertEqual(str(self.layout.temp_dir), options["env"]["TEMP"])
            tool = Path(arguments[0]).name
            if tool == "makensis.exe":
                source = Path(arguments[-1]).read_text(encoding="utf-8")
                destination = Path(re.search(r'^!define OUTFILE "([^"]+)"$', source, re.MULTILINE)[1])
                self.assertTrue(destination.is_relative_to(self.layout.work_dir))
                destination.write_bytes(b"MZnew EXE")
            if tool == "light.exe":
                locale = Path(arguments[arguments.index("-loc") + 1])
                self.assertEqual(self.layout.release_dir / "wix/x64/locale.wxl", locale)
                if fail_msi:
                    raise subprocess.CalledProcessError(1, "light.exe")
                if not omit_msi:
                    destination = Path(arguments[arguments.index("-out") + 1])
                    destination.write_bytes(bytes.fromhex("D0CF11E0A1B11AE1") + b"new MSI")
        return compile_fixture

    def test_external_msi_failure_preserves_both_existing_installers_and_receipt(self):
        self.generated(self.layout)
        previous = self.packages(self.layout)
        self.receipt(self.layout, previous)
        retained = {path: path.read_bytes() for path in [*(path for path, _ in previous),
                    self.layout.bundle_dir / "installer-verification.json"]}
        environment = dict(os.environ)
        with patch.object(BRAND, "verify_build", return_value=self.provenance), \
                patch.object(BRAND, "run", side_effect=self.compiler(fail_msi=True)):
            with self.assertRaises(subprocess.CalledProcessError):
                self.brand()
        self.assertEqual(environment, dict(os.environ))
        self.assertEqual(retained, {path: path.read_bytes() for path in retained})
        attempt = next(self.layout.work_dir.glob("branding-*"))
        self.assertEqual(b"MZnew EXE", (attempt / "packages/nsis/friday_1.0.0_x64-setup.exe").read_bytes())

    def test_external_success_promotes_both_packages_and_binds_selected_provenance(self):
        self.generated(self.layout)
        self.generated(self.default, b"legacy")
        with patch.object(BRAND, "verify_build", return_value=self.provenance) as verify, \
                patch.object(BRAND, "run", side_effect=self.compiler()):
            self.brand()
        self.assertEqual(2, verify.call_count)
        verify.assert_called_with(self.root, self.provenance, target_dir=self.target)
        receipt = json.loads((self.layout.bundle_dir / "installer-verification.json").read_text())
        self.assertEqual(self.provenance, receipt["buildProvenance"])
        self.assertEqual(2, len(receipt["assets"]))
        for record in receipt["assets"]:
            path = Path(record["path"])
            self.assertTrue(path.is_relative_to(self.layout.bundle_dir))
            self.assertEqual(hashlib.sha256(path.read_bytes()).hexdigest(), record["sha256"])
        self.assertFalse(self.default.bundle_dir.exists())

    def test_no_output_from_msi_compiler_cannot_reuse_previous_attempt(self):
        self.generated(self.layout)
        previous = self.packages(self.layout)
        previous_content = {path: path.read_bytes() for path, _ in previous}
        self.write(self.layout.work_dir / "branding-old/packages/msi/friday_1.0.0_x64_en-US.msi", b"stale MSI")
        with patch.object(BRAND, "verify_build", return_value=self.provenance), \
                patch.object(BRAND, "run", side_effect=self.compiler(omit_msi=True)):
            with self.assertRaisesRegex(ValueError, "did not produce"):
                self.brand()
        self.assertEqual(previous_content, {path: path.read_bytes() for path in previous_content})
        self.assertFalse((self.layout.bundle_dir / "installer-verification.json").exists())

    def test_second_package_or_receipt_promotion_failure_rolls_back_default_and_external(self):
        original_replace = Path.replace
        for layout in (self.default, self.layout):
            for failed_name in ("friday_1.0.0_x64_en-US.msi", "installer-verification.json"):
                with self.subTest(external=layout.external, failed_name=failed_name):
                    previous = self.packages(layout)
                    self.receipt(layout, previous)
                    retained = {path: path.read_bytes() for path in [*(path for path, _ in previous),
                                layout.bundle_dir / "installer-verification.json"]}
                    staged = layout.work_dir / "promotion-fixture/packages"
                    replacements = [self.write(staged / "nsis" / previous[0][0].name, b"new EXE"),
                                    self.write(staged / "msi" / previous[1][0].name, b"new MSI")]

                    def fail_promotion(source, destination):
                        if source.name.endswith(".pending") and destination.name == failed_name:
                            raise OSError("injected replacement failure")
                        return original_replace(source, destination)

                    with patch.object(Path, "replace", new=fail_promotion):
                        with self.assertRaisesRegex(OSError, "injected replacement failure"):
                            BRAND.promote_packages(layout, staged, layout.bundle_dir, replacements,
                                                   {"buildProvenance": self.provenance})
                    self.assertEqual(retained, {path: path.read_bytes() for path in retained})
                    self.assertTrue(all(path.is_file() for path in replacements))

    def test_output_file_link_rejected_before_external_brand_compiler(self):
        self.generated(self.layout)
        target = self.write(self.base / "unrelated-file", b"user work")
        link = self.layout.bundle_dir / "installer-verification.json"
        link.parent.mkdir(parents=True)
        try:
            link.symlink_to(target)
        except (OSError, NotImplementedError) as error:
            self.skipTest(f"Symlink creation unavailable: {error}")
        with patch.object(BRAND, "verify_build", return_value=self.provenance), \
                patch.object(BRAND, "run", side_effect=self.compiler()):
            with self.assertRaisesRegex(ValueError, "link/reparse"):
                self.brand()
        self.assertEqual(b"user work", target.read_bytes())

    def test_selected_receipt_missing_rejects_even_when_default_receipt_exists(self):
        self.receipt(self.default, self.packages(self.default))
        packages = self.packages(self.layout)
        with patch.object(RELEASE, "verify_build") as verify:
            with self.assertRaisesRegex(ValueError, "Build and validate"):
                RELEASE.installer_verification(packages, target_dir=self.target)
        verify.assert_not_called()

    def test_selected_receipt_rechecks_selected_provenance(self):
        packages = self.packages(self.layout)
        self.receipt(self.layout, packages)
        with patch.object(RELEASE, "verify_build", return_value=self.provenance) as verify:
            result = RELEASE.installer_verification(packages, target_dir=self.target)
        verify.assert_called_once_with(self.root, self.provenance, target_dir=self.target)
        self.assertEqual("passed", result["windowsMsiValidation"])

    def test_receipt_cannot_substitute_equal_bytes_from_different_package_path(self):
        packages = self.packages(self.layout)
        report = self.receipt(self.layout, packages)
        report["assets"][0]["path"] = str(self.base / packages[0][0].name)
        self.write(self.layout.bundle_dir / "installer-verification.json", json.dumps(report).encode())
        with patch.object(RELEASE, "verify_build") as verify:
            with self.assertRaisesRegex(ValueError, "leaves selected layout"):
                RELEASE.installer_verification(packages, target_dir=self.target)
        verify.assert_not_called()

    def test_default_and_external_packages_cannot_be_mixed(self):
        packages = self.packages(self.layout)
        self.receipt(self.layout, packages)
        legacy = self.packages(self.default)
        with patch.object(RELEASE, "verify_build") as verify:
            with self.assertRaises(ValueError):
                RELEASE.installer_verification([legacy[0], packages[1]], target_dir=self.target)
        verify.assert_not_called()

    def android_fixture(self):
        self.write(self.root / "package.json", b'{"version":"1.0.0"}')
        apk = self.root / "android-client/app/build/outputs/apk/debug/app-debug.apk"
        apk.parent.mkdir(parents=True)
        with zipfile.ZipFile(apk, "w") as archive:
            archive.writestr("AndroidManifest.xml", b"fixture APK")
        self.write(apk.parent / "output-metadata.json", json.dumps({
            "applicationId": "com.friday.mobile", "elements": [{"versionName": "1.2", "versionCode": 3}],
        }).encode())
        self.signing = {"androidApkSha256": RELEASE.file_record(apk)["sha256"]}
        self.jar = self.write(self.root / "apksigner.jar", b"fixture only")
        return apk

    def prepare(self):
        with patch.object(sys, "argv", ["prepare", "--target-dir", str(self.target), "--apksigner-jar", str(self.jar)]):
            RELEASE.main()

    def test_preparer_does_not_mutate_existing_staging_on_missing_selected_receipt(self):
        self.android_fixture()
        self.receipt(self.default, self.packages(self.default))
        sentinel = self.write(self.layout.release_upload_dir / "retained.txt", b"existing external candidate")
        with patch.object(RELEASE, "git", return_value=b"a" * 40), \
                patch.object(RELEASE, "apk_signing", return_value=self.signing), \
                patch.object(RELEASE, "verify_build") as verify:
            with self.assertRaisesRegex(ValueError, "Build and validate"):
                self.prepare()
        self.assertEqual([sentinel], list(self.layout.release_upload_dir.iterdir()))
        self.assertEqual(b"existing external candidate", sentinel.read_bytes())
        verify.assert_not_called()

    def test_preparer_uses_external_packages_archive_and_output_without_legacy_writes(self):
        self.android_fixture()
        packages = self.packages(self.layout)
        self.receipt(self.layout, packages)
        legacy = self.write(self.default.release_upload_dir / "retained.txt", b"legacy staging")
        for name in RELEASE.DOC_PATHS + ["scripts/companion-requirements.txt"]:
            self.write(self.root / name, b"fixture document")

        def source_archive(*args, **options):
            self.assertEqual(self.layout.release_upload_dir.parent, options["output"].parent)
            self.assertTrue(options["output"].name.startswith(".friday-release-stage-"))
            self.assertEqual(self.layout.identity(), options["layout"].identity())
            self.write(options["output"] / RELEASE.SOURCE_NAME, b"fixture archive")
            return 1

        environment = dict(os.environ)
        with patch.object(RELEASE, "git", return_value=b"a" * 40), \
                patch.object(RELEASE, "apk_signing", return_value=self.signing) as signer, \
                patch.object(RELEASE, "verify_build", return_value=self.provenance) as verify, \
                patch.object(RELEASE, "source_archive", side_effect=source_archive):
            self.prepare()
        self.assertEqual(environment, dict(os.environ))
        self.assertEqual(2, signer.call_count)
        self.assertEqual(self.layout.environment(), signer.call_args.kwargs["env"])
        self.assertEqual(2, verify.call_count)
        verify.assert_called_with(self.root, self.provenance, target_dir=self.target)
        self.assertEqual([legacy], list(self.default.release_upload_dir.iterdir()))
        self.assertEqual(b"legacy staging", legacy.read_bytes())
        output = self.layout.release_upload_dir
        self.assertFalse(any(output.parent.glob(".friday-release-stage-*")))
        self.assertEqual(packages[0][0].read_bytes(), (output / packages[0][1]).read_bytes())
        manifest = json.loads((output / "release-manifest.json").read_text())
        self.assertEqual(self.layout.identity(), manifest["buildLayout"])
        self.assertEqual(self.provenance, manifest["verification"]["buildProvenance"])
        self.assertEqual((self.root / "docs/releases/preview-2026-10-30.md").read_bytes(),
                         (output / "RELEASE-NOTES.md").read_bytes())
        self.assertNotIn("RELEASE-NOTES.md", [asset["name"] for asset in manifest["assets"]])
        self.assertNotIn("RELEASE-NOTES.md", (output / "SHA256SUMS.txt").read_text())
        self.assertTrue((output / "SHA256SUMS.txt").is_file())

    def test_preparer_refuses_same_size_copy_corruption_before_promotion(self):
        self.android_fixture()
        self.receipt(self.layout, self.packages(self.layout))
        for name in RELEASE.DOC_PATHS + ["scripts/companion-requirements.txt"]:
            self.write(self.root / name, b"fixture document")
        output = self.layout.release_upload_dir
        sentinel = self.write(output / "RELEASE-NOTES.md", b"old release notes")
        original_copy = RELEASE.shutil.copyfile
        for name in ("friday-release-cover.png", "INSTALL.md", "companion-requirements.txt", "RELEASE-NOTES.md"):
            def corrupt_copy(source, destination, **options):
                result = original_copy(source, destination, **options)
                if destination.name == name:
                    destination.write_bytes(b"!" * source.stat().st_size)
                return result

            with self.subTest(name=name), patch.object(RELEASE, "git", return_value=b"a" * 40), \
                    patch.object(RELEASE, "apk_signing", return_value=self.signing), \
                    patch.object(RELEASE, "verify_build", return_value=self.provenance), \
                    patch.object(RELEASE.shutil, "copyfile", side_effect=corrupt_copy), \
                    patch.object(RELEASE, "source_archive") as archive:
                with self.assertRaisesRegex(ValueError, "Release copy hash mismatch: " + re.escape(name)):
                    self.prepare()
                archive.assert_not_called()
                self.assertEqual([sentinel], list(output.iterdir()))
                self.assertEqual(b"old release notes", sentinel.read_bytes())
                self.assertFalse(list(output.parent.glob(".friday-release-stage-*")))

    def test_preparer_late_archive_or_metadata_failure_preserves_entire_previous_release(self):
        self.android_fixture()
        self.receipt(self.layout, self.packages(self.layout))
        for name in RELEASE.DOC_PATHS + ["scripts/companion-requirements.txt"]:
            self.write(self.root / name, b"fixture document")
        output = self.layout.release_upload_dir
        retained = {name: self.write(output / name, b"previous " + name.encode()).read_bytes()
                    for name in ("FRIDAY-1.0.0-windows-x64-setup.exe", RELEASE.SOURCE_NAME,
                                 "release-manifest.json", "SHA256SUMS.txt", "user-notes.txt")}
        original_write = Path.write_text

        for failed_name in ("archive", "release-manifest.json", "SHA256SUMS.txt"):
            def archive_fixture(*args, **options):
                self.write(options["output"] / RELEASE.SOURCE_NAME, b"new archive")
                if failed_name == "archive":
                    raise ValueError("injected archive failure")
                return 1

            def fail_metadata(path, *args, **options):
                if path.name == failed_name and path.parent.name.startswith(".friday-release-stage-"):
                    raise OSError("injected metadata failure")
                return original_write(path, *args, **options)

            with self.subTest(failed_name=failed_name), \
                    patch.object(RELEASE, "git", return_value=b"a" * 40), \
                    patch.object(RELEASE, "apk_signing", return_value=self.signing), \
                    patch.object(RELEASE, "verify_build", return_value=self.provenance), \
                    patch.object(RELEASE, "source_archive", side_effect=archive_fixture), \
                    patch.object(Path, "write_text", new=fail_metadata):
                with self.assertRaisesRegex((OSError, ValueError), "injected"):
                    self.prepare()
            self.assertEqual(retained, {path.name: path.read_bytes() for path in output.iterdir()})
            self.assertFalse(any(output.parent.glob(".friday-release-stage-*")))

    def test_release_promotion_rejects_windows_collisions_and_reserved_names(self):
        output = self.layout.release_upload_dir
        staged = output.parent / ".friday-release-stage-invalid"
        for names in (["asset.exe", "ASSET.EXE"], ["CON.txt"], ["CON.part.txt"],
                      ["asset?.exe"], ["asset with spaces.exe"]):
            with self.subTest(names=names):
                with self.assertRaisesRegex(ValueError, "Unsafe release asset name|duplicate names"):
                    RELEASE.promote_release_files(self.layout, staged, output, names)
        self.assertFalse(output.exists())

    def test_release_promotion_cleans_in_progress_copy_after_copy_failure(self):
        output = self.layout.release_upload_dir
        staged = output.parent / ".friday-release-stage-copy-failure"
        retained = self.write(output / "first.exe", b"old asset").read_bytes()
        self.write(staged / "first.exe", b"new asset")
        original_copy2 = RELEASE.shutil.copy2

        def fail_after_partial_copy(source, destination):
            original_copy2(source, destination)
            if destination.name.endswith(".pending"):
                raise OSError("injected copy failure")
            return destination

        with patch.object(RELEASE.shutil, "copy2", side_effect=fail_after_partial_copy):
            with self.assertRaisesRegex(OSError, "injected copy failure"):
                RELEASE.promote_release_files(self.layout, staged, output, ["first.exe"])
        self.assertEqual(retained, (output / "first.exe").read_bytes())
        self.assertEqual(["first.exe"], [path.name for path in output.iterdir()])

    def test_release_promotion_preserves_destination_changed_after_backup(self):
        output = self.layout.release_upload_dir
        staged = output.parent / ".friday-release-stage-concurrent"
        self.write(output / "first.exe", b"old asset")
        self.write(staged / "first.exe", b"new asset")
        original_copy2 = RELEASE.shutil.copy2

        def change_after_backup(source, destination):
            original_copy2(source, destination)
            if destination.name.endswith(".previous"):
                self.write(output / "first.exe", b"concurrent change")
            return destination

        with patch.object(RELEASE.shutil, "copy2", side_effect=change_after_backup):
            with self.assertRaisesRegex(ValueError, "destination changed before promotion"):
                RELEASE.promote_release_files(self.layout, staged, output, ["first.exe"])
        self.assertEqual(b"concurrent change", (output / "first.exe").read_bytes())
        self.assertEqual(["first.exe"], [path.name for path in output.iterdir()])

    def test_release_promotion_rolls_back_keyboard_interrupt_during_replace(self):
        output = self.layout.release_upload_dir
        staged = output.parent / ".friday-release-stage-interrupt"
        retained = {name: self.write(output / name, b"old " + name.encode()).read_bytes()
                    for name in ("first.exe", "release-manifest.json")}
        names = ["first.exe", "release-manifest.json"]
        for name in names:
            self.write(staged / name, b"new " + name.encode())
        original_replace = Path.replace
        interrupted = False

        def interrupt_after_replace(source, destination):
            nonlocal interrupted
            result = original_replace(source, destination)
            if destination.name == "release-manifest.json" and not interrupted:
                interrupted = True
                raise KeyboardInterrupt
            return result

        with patch.object(Path, "replace", new=interrupt_after_replace):
            with self.assertRaises(KeyboardInterrupt):
                RELEASE.promote_release_files(self.layout, staged, output, names)
        self.assertEqual(retained, {name: (output / name).read_bytes() for name in retained})
        self.assertFalse(list(output.glob("*.pending")))
        self.assertFalse(list(output.glob("*.previous")))

    def test_release_promotion_rechecks_pending_copy_just_before_replacement(self):
        output = self.layout.release_upload_dir
        staged = output.parent / ".friday-release-stage-fixture"
        names = ["first.exe", "RELEASE-NOTES.md"]
        for name in names:
            self.write(output / name, b"previous")
            self.write(staged / name, b"original")
        original_replace = Path.replace

        def edit_pending_file(source, destination):
            result = original_replace(source, destination)
            if source.name.endswith(".pending") and destination.name == "first.exe":
                next(output.glob("RELEASE-NOTES.md.*.pending")).write_bytes(b"modified")
            return result

        with patch.object(Path, "replace", new=edit_pending_file):
            with self.assertRaisesRegex(ValueError, "Release candidate changed before promotion"):
                RELEASE.promote_release_files(self.layout, staged, output, names)
        self.assertEqual({name: b"previous" for name in names},
                         {path.name: path.read_bytes() for path in output.iterdir()})

    def test_rollback_keeps_concurrent_edits_and_previous_backup(self):
        output = self.layout.release_upload_dir
        staged = output.parent / ".friday-release-stage-fixture"
        names = ["first.exe", "new.exe", "release-manifest.json"]
        self.write(output / "first.exe", b"previous")
        for name in names:
            self.write(staged / name, b"original")
        original_replace = Path.replace

        def edit_before_later_failure(source, destination):
            if destination.name == "release-manifest.json":
                for name in names[:2]:
                    (output / name).write_bytes(b"modified")
                raise OSError("cannot replace manifest")
            return original_replace(source, destination)

        with patch.object(Path, "replace", new=edit_before_later_failure):
            with self.assertRaisesRegex(OSError, "destination changed after promotion"):
                RELEASE.promote_release_files(self.layout, staged, output, names)
        for name in names[:2]:
            self.assertEqual(b"modified", (output / name).read_bytes())
        backups = list(output.glob("*.previous"))
        self.assertEqual(1, len(backups))
        self.assertEqual(b"previous", backups[0].read_bytes())
        self.assertFalse(list(output.glob("*.pending")))

    def test_release_promotion_failure_rolls_back_assets_manifest_and_checksums(self):
        original_replace = Path.replace
        for layout in (self.default, self.layout):
            for failed_name in ("new-asset.exe", "release-manifest.json", "SHA256SUMS.txt"):
                with self.subTest(external=layout.external, failed_name=failed_name):
                    output = layout.release_upload_dir
                    staged = output.parent / ".friday-release-stage-fixture"
                    names = ["first.exe", "new-asset.exe", "release-manifest.json", "SHA256SUMS.txt"]
                    retained = {name: self.write(output / name, b"previous " + name.encode()).read_bytes()
                                for name in ("first.exe", "release-manifest.json", "SHA256SUMS.txt", "user.txt")}
                    for name in names:
                        self.write(staged / name, b"replacement " + name.encode())

                    def fail_promotion(source, destination):
                        if source.name.endswith(".pending") and destination.name == failed_name:
                            raise OSError("injected promotion failure")
                        return original_replace(source, destination)

                    with patch.object(Path, "replace", new=fail_promotion):
                        with self.assertRaisesRegex(OSError, "injected promotion failure"):
                            RELEASE.promote_release_files(layout, staged, output, names)
                    self.assertEqual(retained, {path.name: path.read_bytes() for path in output.iterdir()})

    def test_release_promotion_retains_recovery_backup_if_rollback_fails(self):
        output = self.layout.release_upload_dir
        staged = output.parent / ".friday-release-stage-fixture"
        self.write(output / "first.exe", b"old EXE")
        self.write(output / "release-manifest.json", b"old manifest")
        for name in ("first.exe", "release-manifest.json"):
            self.write(staged / name, b"replacement")
        original_replace = Path.replace

        def fail_promotion_and_rollback(source, destination):
            if destination.name == "release-manifest.json" or source.name.endswith(".previous"):
                raise OSError("injected locked destination")
            return original_replace(source, destination)

        with patch.object(Path, "replace", new=fail_promotion_and_rollback):
            with self.assertRaisesRegex(OSError, "rollback is incomplete"):
                RELEASE.promote_release_files(self.layout, staged, output,
                                              ["first.exe", "release-manifest.json"])
        backups = list(output.glob("first.exe.*.previous"))
        self.assertEqual(1, len(backups))
        self.assertEqual(b"old EXE", backups[0].read_bytes())
        self.assertEqual(b"old manifest", (output / "release-manifest.json").read_bytes())

    def test_source_archive_writes_only_selected_external_destination(self):
        source = self.write(self.root / "source.txt", b"fixture source")
        self.write(self.root / "public/friday-mobile.apk", b"external fixture resource")
        self.layout.release_upload_dir.mkdir(parents=True)
        with patch.object(RELEASE, "source_candidates", return_value=[source]), \
                patch.object(RELEASE, "planner_source_records", return_value={}):
            count = RELEASE.source_archive("fixture", "fixture",
                                           output=self.layout.release_upload_dir, layout=self.layout)
        self.assertEqual(1, count)
        with zipfile.ZipFile(self.layout.release_upload_dir / RELEASE.SOURCE_NAME) as archive:
            self.assertEqual(b"fixture source", archive.read("FRIDAY-preview-2026-10-30/source.txt"))
            self.assertIsNone(archive.testzip())
        self.assertFalse(self.default.release_upload_dir.exists())


if __name__ == "__main__":
    unittest.main()
