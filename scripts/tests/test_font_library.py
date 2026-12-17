import importlib.util
import json
from pathlib import Path
import struct
import tempfile
import unittest
from unittest.mock import patch


SCRIPT = Path(__file__).resolve().parents[1] / "provision-font-library.py"
SPEC = importlib.util.spec_from_file_location("font_provision", SCRIPT)
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


def font_bytes():
    values = [(1, "Fixture Family"), (2, "Regular"), (4, "Fixture Family Regular"), (16, "Fixture Family")]
    records, strings = b"", b""
    for name_id, text in values:
        encoded = text.encode("utf-16-be")
        records += struct.pack(">HHHHHH", 3, 1, 1033, name_id, len(encoded), len(strings))
        strings += encoded
    table = struct.pack(">HHH", 0, len(values), 6 + len(records)) + records + strings
    return b"\0\1\0\0" + struct.pack(">HHHH", 1, 16, 0, 0) + struct.pack(">4sIII", b"name", 0, 28, len(table)) + table


class FontLibraryTests(unittest.TestCase):
    def test_extracts_real_sfnt_names_without_a_font_parser_dependency(self):
        self.assertEqual(MODULE.font_names(font_bytes()), {"family": "Fixture Family", "style": "Regular", "fullName": "Fixture Family Regular", "postscriptName": ""})

    def test_rejects_truncated_tables_and_out_of_bounds_strings(self):
        data = font_bytes()
        for corrupt in [b"", b"not a font", data[:16], data[:-1], data[:20] + struct.pack(">I", 999999) + data[24:]]:
            with self.subTest(length=len(corrupt)):
                with self.assertRaises(ValueError):
                    MODULE.font_names(corrupt)

    def test_pinned_download_verifies_git_blob_hash_before_writing(self):
        import hashlib
        data = font_bytes()
        entry = {"path": "ofl/fixture/Regular.ttf", "size": len(data), "sha": hashlib.sha1(b"blob " + str(len(data)).encode() + b"\0" + data).hexdigest()}
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            with patch.object(MODULE, "fetch", return_value=data):
                target, original = MODULE.verified_file(root, entry)
            self.assertEqual(original, data)
            self.assertEqual(target.read_bytes(), data)
            target.write_bytes(b"changed")
            with self.assertRaisesRegex(ValueError, "hash mismatch"):
                MODULE.verified_file(root, entry)
            self.assertEqual(target.read_bytes(), b"changed")

    def test_inventory_verification_rejects_font_and_license_changes(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            font, license_data = font_bytes(), b"SIL OPEN FONT LICENSE"
            (root / "Regular.ttf").write_bytes(font)
            (root / "OFL.txt").write_bytes(license_data)
            catalog = {"families": [{"license": "OFL.txt", "licenseSha256": MODULE.digest(license_data), "fonts": [{"file": "Regular.ttf", "sha256": MODULE.digest(font), "bytes": len(font)}]}]}
            self.assertEqual(MODULE.verify_library(root, catalog)["fonts"], 1)
            (root / "OFL.txt").write_bytes(b"changed")
            with self.assertRaisesRegex(ValueError, "License integrity"):
                MODULE.verify_library(root, catalog)
            (root / "OFL.txt").write_bytes(license_data)
            (root / "Regular.ttf").write_bytes(b"changed")
            with self.assertRaisesRegex(ValueError, "Font integrity"):
                MODULE.verify_library(root, catalog)


if __name__ == "__main__":
    unittest.main()
