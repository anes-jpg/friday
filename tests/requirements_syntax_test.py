"""Parse optional-core requirements without importing or provisioning the core."""
from pathlib import Path
import unittest
from pip._vendor.packaging.requirements import Requirement


class CoreRequirementsTests(unittest.TestCase):
    def test_requirements_are_utf8_text_and_parse_individually(self):
        content = (Path(__file__).resolve().parents[1] / "core/requirements.txt").read_bytes()
        self.assertNotIn(b"\0", content)
        requirements = [Requirement(line.split("#", 1)[0].strip())
                        for line in content.decode("utf-8").splitlines()
                        if line.split("#", 1)[0].strip()]
        self.assertIn("pytest", {item.name for item in requirements})
        self.assertGreater(len(requirements), 15)


if __name__ == "__main__":
    unittest.main()
