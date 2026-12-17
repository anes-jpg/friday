import importlib.util
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

SCRIPTS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SCRIPTS))
import native_build_layout as layout_module


class NativeBuildLayoutTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.base = Path(temporary.name).resolve()
        self.root = self.base / "workspace"
        self.root.mkdir()
        self.target = self.base / "external target"
        environment = patch.dict(os.environ, {key: "" for key in layout_module.LAYOUT_ENVIRONMENT})
        environment.start()
        self.addCleanup(environment.stop)

    def test_default_keeps_legacy_paths_without_writes(self):
        layout = layout_module.select_layout(self.root)
        self.assertFalse(layout.external)
        self.assertEqual(self.root / "src-tauri/target/release", layout.release_dir)
        self.assertEqual(self.root / "scratch/installer-build", layout.work_dir)
        self.assertEqual([], layout.cargo_args())
        self.assertEqual([], layout.tauri_args())
        self.assertEqual({}, layout.environment_overrides())
        self.assertEqual([], list(self.root.iterdir()))

    def test_external_pins_same_intermediates_target_triple_and_child_environment(self):
        before = dict(os.environ)
        layout = layout_module.select_layout(self.root, self.target)
        self.assertEqual(self.target / layout_module.WINDOWS_TARGET / "release", layout.release_dir)
        self.assertEqual(layout.target_dir, layout.build_dir)
        self.assertEqual(["--target", layout_module.WINDOWS_TARGET, "--target-dir", str(self.target),
                          "--config", 'build.build-dir=' + json.dumps(self.target.as_posix())], layout.cargo_args())
        self.assertEqual(["--target", layout_module.WINDOWS_TARGET, "--", *layout.cargo_args()[2:]], layout.tauri_args())
        for key in ("CARGO_TARGET_DIR", "CARGO_BUILD_TARGET_DIR", "CARGO_BUILD_BUILD_DIR"):
            self.assertEqual(str(self.target), layout.environment()[key])
        for key in ("TEMP", "TMP", "TMPDIR"):
            self.assertEqual(str(self.target / "friday-temp"), layout.environment()[key])
        self.assertEqual(before, dict(os.environ))
        self.assertFalse(self.target.exists())

    def test_rejects_relative_root_workspace_and_overlapping_paths(self):
        for path in (Path("relative"), Path(self.target.anchor), self.root, self.root / "cache", self.base):
            with self.subTest(path=path), self.assertRaises(ValueError):
                layout_module.select_layout(self.root, path)
        with self.assertRaises(ValueError):
            layout_module.select_layout(self.root, self.target / ".." / "other")

    def test_rejects_windows_command_processor_metacharacters_in_external_target(self):
        for character in layout_module.WINDOWS_CMD_UNSAFE_PATH_CHARS:
            with self.subTest(character=character), self.assertRaisesRegex(
                    ValueError, "dedicated local directory"):
                layout_module.select_layout(self.root, self.base / f"external{character}target")

    def test_external_target_allows_plain_spaces_and_safe_path_punctuation(self):
        target = self.base / "Friday Build_cache-v2"
        layout = layout_module.select_layout(self.root, target)
        self.assertEqual(target, layout.target_dir)
        self.assertTrue(layout.external)

    def test_rejects_linked_external_target_or_output_ancestor(self):
        real = self.base / "real"
        real.mkdir()
        link = self.base / "linked"
        try:
            link.symlink_to(real, target_is_directory=True)
        except OSError as error:
            self.skipTest(f"Symlink creation unavailable: {error}")
        with self.assertRaisesRegex(ValueError, "link/reparse"):
            layout_module.select_layout(self.root, link / "target")
        self.target.mkdir()
        (self.target / "friday-packaging").symlink_to(real, target_is_directory=True)
        with self.assertRaisesRegex(ValueError, "link/reparse"):
            layout_module.select_layout(self.root, self.target)

    def test_path_checks_do_not_allow_other_selected_outputs(self):
        layout = layout_module.select_layout(self.root, self.target)
        with self.assertRaises(ValueError):
            layout.check_path(self.root / "src-tauri/target/release/friday.exe")
        with self.assertRaises(ValueError):
            layout.check_path(self.target / ".." / "other")
        self.assertEqual(self.target / "new/file.exe", layout.check_path(self.target / "new/file.exe"))

    def test_default_rejects_ambient_cargo_path_or_target_changes(self):
        for key in layout_module.LAYOUT_ENVIRONMENT:
            with self.subTest(key=key), patch.dict(os.environ, {key: str(self.target)}):
                with self.assertRaisesRegex(ValueError, "Ambient"):
                    layout_module.select_layout(self.root)
                self.assertTrue(layout_module.select_layout(self.root, self.target).external)

    def test_default_rejects_cargo_config_layout_changes(self):
        config = self.root / ".cargo/config.toml"
        config.parent.mkdir()
        for key in ("target-dir", "build-dir", "target"):
            config.write_text(f'[build]\n{key} = "elsewhere"\n', encoding="utf-8")
            with self.subTest(key=key), self.assertRaisesRegex(ValueError, "Cargo configuration"):
                layout_module.select_layout(self.root)
            self.assertTrue(layout_module.select_layout(self.root, self.target).external)

    def test_default_rejects_cargo_config_includes(self):
        config = self.root / ".cargo/config.toml"
        config.parent.mkdir()
        config.write_text('include = ["layout.toml"]\n', encoding="utf-8")
        (config.parent / "layout.toml").write_text('[build]\ntarget-dir = "elsewhere"\n', encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "includes another file"):
            layout_module.select_layout(self.root)
        self.assertTrue(layout_module.select_layout(self.root, self.target).external)


if __name__ == "__main__":
    unittest.main()
