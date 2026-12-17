import hashlib
import importlib.util
import json
from pathlib import Path
import unittest


ROOT = Path(__file__).resolve().parents[2]
PLANNER = ROOT / "src-tauri/resources/harness-schedule-planner"
RUNTIME = ROOT / "src-tauri/resources/harness-schedule-runtime/win-x64"
SPEC = importlib.util.spec_from_file_location(
    "release_build_provenance", ROOT / "scripts/release_build_provenance.py"
)
PROVENANCE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(PROVENANCE)
NODE_PINS = {
    "node.exe": (87077704, "247e9693d316da9857e44990e5e11709f596f18112251b8026ec6eed80bdf38a"),
    "LICENSE": (148217, "8cc9bb466b19fc7e7cc99d03e9df1132021fda8b01eea2624c58bb372dbef576"),
}
INVENTORY_SHA256 = "0cc64489d72cc8d98edc7e6c89e431aa21e5cee803bb2af69116806a9dead558"


def sha256(path):
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


class HarnessScheduleBundlePreflightTests(unittest.TestCase):
    def test_bundle_declares_exact_independent_resource_directories(self):
        config = json.loads((ROOT / "src-tauri/tauri.conf.json").read_text(encoding="utf-8"))
        resources = config["bundle"]["resources"]
        self.assertIsInstance(resources, list)
        declared = [path for path in resources if "harness-schedule" in path]
        self.assertEqual(declared, [
            "resources/harness-schedule-planner/",
            "resources/harness-schedule-runtime/win-x64/",
        ])

    def test_staged_runtime_contains_only_independently_pinned_node_and_license(self):
        self.assertTrue(RUNTIME.is_dir())
        self.assertFalse(RUNTIME.is_symlink())
        self.assertEqual({path.name for path in RUNTIME.iterdir()}, set(NODE_PINS))
        for name, (size, digest) in NODE_PINS.items():
            with self.subTest(file=name):
                path = RUNTIME / name
                self.assertTrue(path.is_file())
                self.assertFalse(path.is_symlink())
                self.assertEqual(path.stat().st_size, size)
                self.assertEqual(sha256(path), digest)

    def test_complete_planner_and_runtime_bytes_are_provenance_inputs(self):
        inventory_path = PLANNER / "inventory.json"
        self.assertEqual(sha256(inventory_path), INVENTORY_SHA256)
        inventory = json.loads(inventory_path.read_text(encoding="utf-8"))
        expected = {file["relativePath"]: file for file in inventory["files"]}
        planner_paths = PROVENANCE.tree_files(PLANNER, complete_subtrees=(PLANNER,))
        observed = {path.relative_to(PLANNER).as_posix(): path for path in planner_paths}
        self.assertEqual(set(observed), set(expected) | {"inventory.json"})
        for name, entry in expected.items():
            with self.subTest(payload=name):
                self.assertEqual(observed[name].stat().st_size, entry["bytes"])
                self.assertEqual(sha256(observed[name]), entry["sha256"])
        resource_records = PROVENANCE.records(
            ROOT, planner_paths + PROVENANCE.tree_files(RUNTIME)
        )
        self.assertEqual(len(resource_records), 29)
        self.assertEqual(sum("/node_modules/" in file["name"] for file in resource_records), 10)
        self.assertEqual(
            {file["name"] for file in resource_records if "/harness-schedule-runtime/" in file["name"]},
            {path.relative_to(ROOT).as_posix() for path in RUNTIME.iterdir()},
        )


if __name__ == "__main__":
    unittest.main()
