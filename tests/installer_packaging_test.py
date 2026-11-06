"""Installer failures must preserve existing packages and invalidate release evidence."""
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]


def load_script(name):
    spec = importlib.util.spec_from_file_location(name, ROOT / "scripts" / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


brand = load_script("brand-windows-installers")
release = load_script("prepare-preview-release")


class InstallerPackagingTests(unittest.TestCase):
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

            with patch.object(brand, "ROOT", root), patch.object(brand, "ART", root / "art"), patch.object(brand, "run", side_effect=compile_fixture), patch.object(sys, "argv", ["brand", "--output", str(output)]):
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
                self.assertEqual("passed", release.installer_verification(packages)["windowsMsiValidation"])
                package.write_bytes(b"different installer")
                with self.assertRaisesRegex(ValueError, "changed after validation"):
                    release.installer_verification(packages)


if __name__ == "__main__":
    unittest.main()
