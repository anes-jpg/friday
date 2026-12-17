"""Planner source selection only; never writes a release archive or runs a runtime."""
import hashlib
import importlib.util
import json
from pathlib import Path
import shutil
import stat
import sys
import tempfile
import unittest
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
SPEC = importlib.util.spec_from_file_location(
    "planner_source_release", ROOT / "scripts/prepare-preview-release.py"
)
RELEASE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(RELEASE)
PLANNER = "src-tauri/resources/harness-schedule-planner"


class PlannerSourceArchiveTests(unittest.TestCase):
    def test_real_selection_keeps_exact_pinned_package_and_notices(self):
        inventory_path = ROOT / PLANNER / "inventory.json"
        inventory = json.loads(inventory_path.read_text(encoding="utf-8"))
        expected = {f"{PLANNER}/{entry['relativePath']}" for entry in inventory["files"]}
        expected.add(f"{PLANNER}/inventory.json")
        selected = {path.relative_to(ROOT).as_posix() for path in RELEASE.source_candidates()}
        observed = {name for name in selected if name.startswith(PLANNER + "/")}
        self.assertEqual(expected, observed)
        self.assertEqual(27, len(observed))
        self.assertEqual(10, sum("/node_modules/" in name for name in observed))
        self.assertEqual(491625, sum((ROOT / name).stat().st_size for name in observed))
        self.assertIn(f"{PLANNER}/THIRD_PARTY_NOTICES.md", observed)
        self.assertIn(f"{PLANNER}/source-manifest.json", observed)
        self.assertEqual(7, sum("/licenses/" in name for name in observed))
        self.assertFalse(any("/harness-schedule-runtime/" in name for name in selected))


class PlannerSourceValidationTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name).resolve()
        self.planner = self.root / PLANNER
        shutil.copytree(ROOT / PLANNER, self.planner)
        self.inventory = json.loads((self.planner / "inventory.json").read_text(encoding="utf-8"))
        root_patch = patch.object(RELEASE, "ROOT", self.root)
        root_patch.start()
        self.addCleanup(root_patch.stop)

    def alter_inventory(self, value=None, raw=None):
        content = json.dumps(self.inventory if value is None else value).encode() if raw is None else raw
        (self.planner / "inventory.json").write_bytes(content)
        pin_patch = patch.object(RELEASE, "PLANNER_INVENTORY_SHA256", hashlib.sha256(content).hexdigest())
        pin_patch.start()
        self.addCleanup(pin_patch.stop)

    def source_fixture(self, extra=()):
        required = [
            "src-tauri/src/companion.rs", "src-tauri/src/tools/web_content.rs",
            "src-tauri/windows/FridayUI.wxs", "src-tauri/windows/artwork/wix-background.bmp",
            "scripts/build-windows-installers.ps1", "scripts/brand-windows-installers.py",
            "scripts/create-installer-artwork.py",
            "android-client/app/src/main/java/com/example/fridaymobile/network/CompanionEndpoint.kt",
            "vendor/sherpa-onnx/sherpa-onnx/rust/sherpa-onnx-sys/build.rs",
            "vendor/sherpa-onnx/LICENSE", "vendor/sherpa-onnx/sherpa-onnx/rust/Cargo.toml",
            "docs/creative-suite.md", "src/lib/opencut/README.md", "docs/notices/opencut-MIT.txt",
        ]
        for name in set(RELEASE.SOURCE_FILES + RELEASE.DOC_PATHS + required + list(extra)):
            path = self.root / name
            if not path.exists():
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(b"fixture source")
        (self.root / "package.json").write_text("{}", encoding="utf-8")
        def selected_git_paths(*args):
            self.assertEqual(tuple(RELEASE.SOURCE_ROOTS), args[args.index("--") + 1:])
            names = [name for name in required + list(extra) if any(
                name.startswith(source_root + "/") for source_root in RELEASE.SOURCE_ROOTS
            )]
            return ("\0".join(names) + "\0").encode()

        git_patch = patch.object(RELEASE, "git", side_effect=selected_git_paths)
        git_patch.start()
        self.addCleanup(git_patch.stop)

    def test_records_match_native_inventory_pin_and_actual_payloads(self):
        records = RELEASE.planner_source_records()
        self.assertEqual(27, len(records))
        self.assertEqual(491625, sum(record["size"] for record in records.values()))
        native = (ROOT / "src-tauri/src/harness_schedule_planner/resources.rs").read_text(encoding="utf-8")
        self.assertIn(f'const INVENTORY_SHA256: &str = "{RELEASE.PLANNER_INVENTORY_SHA256}";', native)
        for name, record in records.items():
            self.assertEqual(name, record["name"])
            self.assertEqual(record["size"], (self.root / name).stat().st_size)
            self.assertEqual(record["sha256"], hashlib.sha256((self.root / name).read_bytes()).hexdigest())

    def test_same_size_payload_mutation_is_rejected(self):
        payload = self.planner / "node_modules/tslib/tslib.js"
        original = payload.read_bytes()
        payload.write_bytes(bytes([original[0] ^ 1]) + original[1:])
        with self.assertRaisesRegex(ValueError, "differs from its inventory"):
            RELEASE.planner_source_records()

    def test_oversized_payload_is_rejected_before_content_read(self):
        payload = self.planner / "planner.mjs"
        payload.write_bytes(payload.read_bytes() + b"extra")
        original_open = Path.open

        def guarded_open(path, *args, **kwargs):
            self.assertNotEqual(payload, path, "Wrong-size payload must not be read")
            return original_open(path, *args, **kwargs)

        with patch.object(Path, "open", guarded_open), self.assertRaisesRegex(ValueError, "differs from its inventory"):
            RELEASE.planner_source_records()

    def test_missing_payload_is_rejected(self):
        (self.planner / "planner.mjs").unlink()
        with self.assertRaisesRegex(ValueError, "Required planner source is missing"):
            RELEASE.planner_source_records()

    def test_missing_inventory_is_rejected(self):
        (self.planner / "inventory.json").unlink()
        with self.assertRaises(FileNotFoundError):
            RELEASE.planner_source_records()

    def test_changed_or_oversized_inventory_cannot_mint_a_new_pin(self):
        path = self.planner / "inventory.json"
        for content in (path.read_bytes() + b" ", b" " * (RELEASE.PLANNER_MAX_INVENTORY + 1)):
            with self.subTest(bytes=len(content)):
                path.write_bytes(content)
                with self.assertRaisesRegex(ValueError, "differs from its native pin"):
                    RELEASE.planner_source_records()

    def test_schema_identity_versions_and_fields_are_strict(self):
        variants = [[], {**self.inventory, "extra": 1}]
        for field, invalid in (("schemaVersion", True), ("schemaVersion", 2),
                               ("protocolVersion", True), ("protocolVersion", 2),
                               ("plannerIdentity", "other"), ("dialect", "other"),
                               ("files", {}), ("files", [])):
            variants.append({**self.inventory, field: invalid})
        for value in variants:
            with self.subTest(value=str(value)[:80]):
                self.alter_inventory(value)
                with self.assertRaisesRegex(ValueError, "inventory schema"):
                    RELEASE.planner_source_records()

    def test_duplicate_json_keys_are_rejected(self):
        for raw in (b'{"schemaVersion":1,"schemaVersion":1}',
                    b'{"files":[{"bytes":1,"bytes":1}]}'):
            with self.subTest(raw=raw):
                self.alter_inventory(raw=raw)
                with self.assertRaisesRegex(ValueError, "Duplicate planner source inventory key"):
                    RELEASE.planner_source_records()

    def test_entry_fields_types_hashes_and_bounds_are_strict(self):
        original = self.inventory["files"][0]
        variants = [None, {**original, "extra": 1}, {"relativePath": "index.mjs"}]
        for field, invalid in (("bytes", True), ("bytes", -1), ("bytes", 1.0),
                               ("bytes", RELEASE.PLANNER_MAX_FILE + 1),
                               ("sha256", "A" * 64), ("sha256", "a" * 63),
                               ("sha256", 1)):
            variants.append({**original, field: invalid})
        for entry in variants:
            with self.subTest(entry=entry):
                self.alter_inventory({**self.inventory, "files": [entry]})
                with self.assertRaisesRegex(ValueError, "inventory entry"):
                    RELEASE.planner_source_records()

    def test_case_collisions_inventory_alias_and_missing_entrypoint_are_rejected(self):
        entry = self.inventory["files"][0]
        variants = [
            [entry, {**entry, "relativePath": entry["relativePath"].upper()}],
            [{**entry, "relativePath": "inventory.json"}],
            [{**entry, "relativePath": "INVENTORY.JSON"}],
            [entry],
        ]
        for files in variants:
            with self.subTest(files=files):
                self.alter_inventory({**self.inventory, "files": files})
                with self.assertRaises(ValueError):
                    RELEASE.planner_source_records()

    def test_file_count_and_aggregate_bound_are_rejected(self):
        entry = self.inventory["files"][0]
        self.alter_inventory({**self.inventory, "files": [
            {**entry, "relativePath": f"payload-{index}", "bytes": RELEASE.PLANNER_MAX_FILE}
            for index in range(5)
        ]})
        with self.assertRaisesRegex(ValueError, "payload exceeds its bound"):
            RELEASE.planner_source_records()
        self.alter_inventory({**self.inventory, "files": [{}] * (RELEASE.PLANNER_MAX_FILES + 1)})
        with self.assertRaisesRegex(ValueError, "inventory schema"):
            RELEASE.planner_source_records()

    def test_native_unsafe_path_aliases_are_rejected(self):
        for name in (None, "", "../a", "a//b", "a/./b", "a\\b", "C:/a", "/a", "a:b",
                     "AUX.txt", "COM1.js", "LPT9", "CLOCK$", "a.", "a ", "a/../b", "a/",
                     "é", "a?", "a\n", "a" * 513):
            with self.subTest(name=name), self.assertRaisesRegex(ValueError, "Unsafe planner source path"):
                RELEASE.planner_relative_path(name)
        for name in (".gitignore", "index.mjs", "node_modules/@js-temporal/polyfill/package.json"):
            self.assertEqual(name, RELEASE.planner_relative_path(name))

    def test_unexpected_private_file_or_directory_is_rejected(self):
        extra = self.planner / "private-client-notes.txt"
        extra.write_text("private material")
        with self.assertRaisesRegex(ValueError, "Unexpected planner source entry"):
            RELEASE.planner_source_records()
        extra.unlink()
        extra.mkdir()
        with self.assertRaisesRegex(ValueError, "Unexpected planner source entry"):
            RELEASE.planner_source_records()

    def test_case_colliding_directory_entries_are_rejected(self):
        index = self.planner / "index.mjs"
        original_iterdir = Path.iterdir

        def colliding_entries(path):
            if path == self.planner:
                return iter([index, self.planner / "INDEX.MJS"])
            return original_iterdir(path)

        with patch.object(Path, "iterdir", colliding_entries), \
                self.assertRaisesRegex(ValueError, "Case-colliding planner source entry"):
            RELEASE.planner_source_records()

    def test_payload_file_symlink_is_rejected(self):
        path = self.planner / "planner.mjs"
        target = self.root / "outside-planner.mjs"
        path.replace(target)
        try:
            path.symlink_to(target)
        except (OSError, NotImplementedError) as error:
            self.skipTest(f"Symlink creation unavailable: {error}")
        with self.assertRaisesRegex(ValueError, "links/reparse points"):
            RELEASE.planner_source_records()

    def test_ancestor_directory_symlink_is_rejected(self):
        path = self.planner / "node_modules"
        target = self.root / "outside-dependencies"
        path.replace(target)
        try:
            path.symlink_to(target, target_is_directory=True)
        except (OSError, NotImplementedError) as error:
            self.skipTest(f"Directory symlink creation unavailable: {error}")
        with self.assertRaisesRegex(ValueError, "links/reparse points"):
            RELEASE.planner_source_records()

    def test_reparse_ancestor_is_rejected_without_following_it(self):
        original = Path.lstat
        ancestor = self.root / "src-tauri/resources"

        class ReparseMetadata:
            st_mode = stat.S_IFDIR
            st_file_attributes = 0x400

        def metadata(path, *args, **kwargs):
            return ReparseMetadata() if path == ancestor else original(path, *args, **kwargs)

        with patch.object(Path, "lstat", metadata), self.assertRaisesRegex(ValueError, "links/reparse points"):
            RELEASE.planner_source_records()

    def test_only_exact_node_modules_exception_survives_existing_generic_filters(self):
        extras = ["src/node_modules/private.js", "src/target/private.ts",
                  "src-tauri/resources/other/private.txt", "src-tauri/resources/other/node_modules/private.js"]
        self.source_fixture(extras)
        selected = {path.relative_to(self.root).as_posix() for path in RELEASE.source_candidates()}
        self.assertEqual(10, sum("/node_modules/" in name for name in selected))
        for name in extras:
            self.assertNotIn(name, selected)
        # Unrelated resources have no newly added root; no broad exception is introduced.
        self.assertNotIn("src-tauri/resources", RELEASE.SOURCE_ROOTS)
        self.assertNotIn("src-tauri/resources/other", RELEASE.SOURCE_ROOTS)

    def test_required_planner_file_cannot_be_silently_filtered(self):
        self.source_fixture()
        for field, value in (("EXCLUDED_SUFFIXES", RELEASE.EXCLUDED_SUFFIXES | {".mjs"}),
                             ("EXCLUDED_PARTS", RELEASE.EXCLUDED_PARTS | {"licenses"})):
            with self.subTest(filter=field), patch.object(RELEASE, field, value):
                with self.assertRaisesRegex(ValueError, "Required planner source is missing"):
                    RELEASE.source_candidates()

    def test_secret_screening_still_rejects_a_pinned_package(self):
        self.source_fixture()
        path = self.planner / "planner.mjs"
        content = b"ghp_" + b"A" * 35
        path.write_bytes(content)
        inventory = json.loads(json.dumps(self.inventory))
        entry = next(item for item in inventory["files"] if item["relativePath"] == "planner.mjs")
        entry.update(bytes=len(content), sha256=hashlib.sha256(content).hexdigest())
        self.alter_inventory(inventory)
        with self.assertRaisesRegex(ValueError, "Possible credential"):
            RELEASE.source_candidates()

    def test_source_archive_rechecks_after_selection_before_manifest_or_archive(self):
        paths = [self.root / name for name in RELEASE.planner_source_records()]

        def change_after_selection():
            (self.planner / "planner.mjs").write_bytes(b"changed after selection")
            return paths

        with patch.object(RELEASE, "source_candidates", side_effect=change_after_selection), \
                patch.object(RELEASE.zipfile, "ZipFile") as archive:
            with self.assertRaisesRegex(ValueError, "differs from its inventory"):
                RELEASE.source_archive("fixture", "fixture")
            archive.assert_not_called()

    def test_source_archive_rejects_mutation_after_record_verification(self):
        records = RELEASE.planner_source_records()
        paths = [self.root / name for name in records]

        def change_after_verification():
            (self.planner / "planner.mjs").write_bytes(b"changed before snapshot")
            return records

        with patch.object(RELEASE, "source_candidates", return_value=paths), \
                patch.object(RELEASE, "planner_source_records", side_effect=change_after_verification), \
                patch.object(RELEASE.zipfile, "ZipFile") as archive:
            with self.assertRaisesRegex(ValueError, "differs from its inventory"):
                RELEASE.source_archive("fixture", "fixture")
            archive.assert_not_called()

    def test_source_archive_writes_verified_snapshot_when_source_changes_later(self):
        records = RELEASE.planner_source_records()
        paths = [self.root / name for name in records]
        (self.root / "public").mkdir()
        (self.root / "public/friday-mobile.apk").write_bytes(b"external fixture only")
        target_name = PLANNER + "/planner.mjs"
        original = (self.root / target_name).read_bytes()
        written = {}
        expected_prefix = "FRIDAY-preview-2026-10-30/"

        class MemoryArchive:
            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

            def writestr(self, name, content):
                written[name] = content.encode() if isinstance(content, str) else content

            def write(self, *args):
                raise AssertionError("Pinned source must be written from its verified bytes")

            def testzip(self):
                return None

            def read(self, name):
                return written[name]

        def archive_constructor(*args, **kwargs):
            (self.root / target_name).write_bytes(b"changed after snapshot")
            return MemoryArchive()

        with patch.object(RELEASE, "source_candidates", return_value=paths), \
                patch.object(RELEASE.zipfile, "ZipFile", side_effect=archive_constructor):
            self.assertEqual(27, RELEASE.source_archive("fixture", "fixture"))
        self.assertEqual(original, written[expected_prefix + target_name])
        manifest = json.loads(written[expected_prefix + "SOURCE-MANIFEST.json"])
        self.assertEqual(records, {record["name"]: record for record in manifest["files"]})


if __name__ == "__main__":
    unittest.main()
