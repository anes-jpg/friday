"""Small isolated ZIP fixtures; never create a FRIDAY release or handoff archive."""
import hashlib
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import zipfile


ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location(
    "planner_handoff", ROOT / "scripts/package-friday-handoff.py"
)
HANDOFF = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(HANDOFF)


class HandoffPlannerSnapshotTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.path = self.root / "index.mjs"
        self.content = b"export const pinned = true;\n"
        self.path.write_bytes(self.content)
        self.name = "src-tauri/resources/harness-schedule-planner/index.mjs"
        self.entries = [(self.path, self.name)]
        self.expected = {self.name: {
            "name": self.name, "size": len(self.content),
            "sha256": hashlib.sha256(self.content).hexdigest(),
        }}
        self.destination = self.root / "fixture.zip"

    def test_changed_pinned_bytes_preserve_existing_destination(self):
        self.destination.write_bytes(b"previous handoff")
        self.path.write_bytes(b"x" * len(self.content))
        with self.assertRaisesRegex(ValueError, "Pinned handoff source changed"):
            HANDOFF.verified_archive(self.destination, self.entries, {},
                                     expected_records=self.expected)
        self.assertEqual(b"previous handoff", self.destination.read_bytes())

    def test_missing_or_duplicate_required_entry_preserves_destination(self):
        self.destination.write_bytes(b"previous handoff")
        for entries in ([], self.entries * 2):
            with self.subTest(entries=len(entries)), self.assertRaisesRegex(
                    ValueError, "missing or duplicated"):
                HANDOFF.verified_archive(self.destination, entries, {},
                                         expected_records=self.expected)
            self.assertEqual(b"previous handoff", self.destination.read_bytes())

    def test_source_change_after_snapshot_cannot_replace_archived_pinned_bytes(self):
        original_open = HANDOFF.zipfile.ZipFile

        def mutate_on_archive_open(*args, **kwargs):
            if len(args) > 1 and args[1] == "w":
                self.path.write_bytes(b"x" * len(self.content))
            return original_open(*args, **kwargs)

        with patch.object(HANDOFF.zipfile, "ZipFile", side_effect=mutate_on_archive_open):
            receipt = HANDOFF.verified_archive(
                self.destination, self.entries, {"notATestCertificate": True},
                expected_records=self.expected,
            )
        with zipfile.ZipFile(self.destination) as archive:
            self.assertEqual(self.content, archive.read(self.name))
            manifest = json.loads(archive.read("HANDOFF-MANIFEST.json"))
        self.assertTrue(manifest["notATestCertificate"])
        self.assertEqual(self.expected[self.name]["sha256"], manifest["files"][0]["sha256"])
        self.assertEqual(1, receipt["sourceFileCount"])
        self.assertNotEqual(self.content, self.path.read_bytes())

    def test_skill_archive_retains_unpinned_behavior(self):
        self.path.write_bytes(b"ordinary skill page")
        receipt = HANDOFF.verified_archive(self.destination, self.entries, {})
        with zipfile.ZipFile(self.destination) as archive:
            self.assertEqual(b"ordinary skill page", archive.read(self.name))
        self.assertEqual(1, receipt["sourceFileCount"])


if __name__ == "__main__":
    unittest.main()
