import importlib.util
import json
from pathlib import Path
import re
import tempfile
import unittest


SCRIPT = Path(__file__).resolve().parents[1] / "release_build_provenance.py"
SPEC = importlib.util.spec_from_file_location("release_build_provenance", SCRIPT)
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


class NativeEmbeddedInputProvenanceTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name).resolve()
        for name in MODULE.SOURCE_FILES + MODULE.NATIVE_EMBEDDED_INPUTS:
            self.write(name, b"fixture source")
        self.office = self.write(
            "src-tauri/resources/dsh-office-downloads-v1.json", b'{"version":1}'
        )

    def write(self, name, data):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
        return path

    def test_same_size_embedded_office_change_invalidates_source_capture(self):
        before = MODULE.source_inputs(self.root)
        self.office.write_bytes(b'{"version":2}')
        with self.assertRaisesRegex(ValueError, "source changed since build capture"):
            MODULE.require_equal(before, MODULE.source_inputs(self.root), "source")

    def test_missing_required_embedded_office_input_fails_capture(self):
        self.office.unlink()
        with self.assertRaisesRegex(ValueError, "Build input is missing or outside"):
            MODULE.source_inputs(self.root)

    def test_every_required_embedded_input_is_captured_once_and_byte_bound(self):
        before = MODULE.source_inputs(self.root)
        names = [record["name"] for record in before]
        for name in MODULE.NATIVE_EMBEDDED_INPUTS:
            with self.subTest(input=name):
                self.assertEqual(1, names.count(name))
                path = self.root / name
                original = path.read_bytes()
                path.write_bytes(b"x" * len(original))
                with self.assertRaisesRegex(ValueError, "source changed since build capture"):
                    MODULE.require_equal(before, MODULE.source_inputs(self.root), "source")
                path.write_bytes(original)
                self.assertEqual(before, MODULE.source_inputs(self.root))

    def test_embedded_input_symlink_escape_fails_capture(self):
        with tempfile.TemporaryDirectory() as directory:
            outside = Path(directory) / "manifest.json"
            outside.write_bytes(b"outside workspace")
            self.office.unlink()
            try:
                self.office.symlink_to(outside)
            except (OSError, NotImplementedError) as error:
                self.skipTest(f"Symlink creation is unavailable: {error}")
            with self.assertRaisesRegex(ValueError, "outside the workspace"):
                MODULE.source_inputs(self.root)

    def test_current_direct_literal_native_includes_are_covered(self):
        # This is a conservative guard over today's ordinary literal includes,
        # not a Rust parser. New macro bodies/spellings require an explicit review.
        root = SCRIPT.parents[1].resolve()
        embedded = {root / name for name in MODULE.NATIVE_EMBEDDED_INPUTS}
        captured = {root / record["name"] for record in MODULE.source_inputs(root)}
        seen = set()
        sources = [root / "src-tauri/build.rs", *(root / "src-tauri/src").rglob("*.rs")]
        for source in sources:
            content = source.read_text(encoding="utf-8")
            starts = re.findall(r'\binclude_(?:str|bytes)\s*!', content)
            literals = re.findall(r'\binclude_(?:str|bytes)!\s*\(\s*"([^"\r\n]+)"\s*\)', content)
            self.assertEqual(len(starts), len(literals), f"Review native include syntax: {source}")
            for literal in literals:
                path = (source.parent / literal).resolve()
                self.assertTrue(path.is_file(), f"Missing native include: {path}")
                self.assertTrue(path.is_relative_to(root), f"External native include: {path}")
                self.assertIn(path, captured,
                                f"Add native embedded input to provenance: {path.relative_to(root)}")
                seen.add(path)
        self.assertTrue(embedded.issubset(seen), "Remove stale entries from native include inventory")


class PlannerResourceProvenanceTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)
        self.planner = self.root / "src-tauri/resources/harness-schedule-planner"
        self.write("src-tauri/resources/harness-schedule-planner/inventory.json", b"{}")
        self.write("src-tauri/resources/harness-schedule-planner/index.mjs", b"export {}")
        self.dependency = self.write(
            "src-tauri/resources/harness-schedule-planner/node_modules/@js-temporal/polyfill/dist/index.esm.js",
            b"pinned dependency",
        )
        self.write("src-tauri/resources/other/readme.txt", b"ordinary resource")
        self.write("src-tauri/resources/other/node_modules/ignored.js", b"unrelated dependency")
        self.configure(["resources/"])

    def write(self, name, data):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
        return path

    def configure(self, resources):
        path = self.root / "src-tauri/tauri.conf.json"
        path.write_text(json.dumps({"bundle": {"resources": resources}}), encoding="utf-8")

    def names(self):
        return {record["name"] for record in MODULE.resource_inputs(self.root)}

    def test_ancestor_resource_pattern_captures_planner_dependencies_only(self):
        names = self.names()
        self.assertIn(self.dependency.relative_to(self.root).as_posix(), names)
        self.assertIn("src-tauri/resources/other/readme.txt", names)
        self.assertNotIn("src-tauri/resources/other/node_modules/ignored.js", names)

    def test_mapping_resource_pattern_captures_complete_planner_tree(self):
        self.configure({"resources/harness-schedule-planner/": "harness-schedule-planner/"})
        extra = self.write(
            "src-tauri/resources/harness-schedule-planner/target/__pycache__/unexpected.pyc",
            b"unexpected resource must change provenance",
        )
        self.assertEqual(self.names(), {
            path.relative_to(self.root).as_posix()
            for path in self.planner.rglob("*") if path.is_file()
        })
        self.assertIn(extra.relative_to(self.root).as_posix(), self.names())

    def test_dependency_change_addition_and_removal_invalidate_capture(self):
        before = MODULE.resource_inputs(self.root)
        original = self.dependency.read_bytes()
        self.dependency.write_bytes(b"changed dependenc")
        self.assertEqual(len(original), self.dependency.stat().st_size)
        with self.assertRaisesRegex(ValueError, "resources changed since build capture"):
            MODULE.require_equal(before, MODULE.resource_inputs(self.root), "resources")
        self.dependency.write_bytes(original)
        self.assertEqual(before, MODULE.resource_inputs(self.root))
        added = self.write(
            "src-tauri/resources/harness-schedule-planner/node_modules/extra/index.js", b"extra"
        )
        with self.assertRaisesRegex(ValueError, "resources changed since build capture"):
            MODULE.require_equal(before, MODULE.resource_inputs(self.root), "resources")
        added.unlink()
        self.dependency.unlink()
        with self.assertRaisesRegex(ValueError, "resources changed since build capture"):
            MODULE.require_equal(before, MODULE.resource_inputs(self.root), "resources")

    def test_source_and_unrelated_resource_walks_keep_existing_exclusions(self):
        self.assertNotIn(self.dependency, MODULE.tree_files(self.root / "src-tauri/resources"))
        source = self.write("src/index.ts", b"export {}")
        dependency = self.write("src/node_modules/ignored.ts", b"ignored")
        generated = self.write("src/target/ignored.ts", b"ignored")
        self.assertEqual(MODULE.tree_files(self.root / "src"), [source])
        self.assertNotIn(dependency, MODULE.tree_files(self.root / "src"))
        self.assertNotIn(generated, MODULE.tree_files(self.root / "src"))


if __name__ == "__main__":
    unittest.main()
