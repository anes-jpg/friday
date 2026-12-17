import importlib.util
from pathlib import Path
import unittest


SCRIPT = Path(__file__).resolve().parents[1] / "acceptance_environment.py"
SPEC = importlib.util.spec_from_file_location("friday_acceptance_environment", SCRIPT)
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


class AcceptanceEnvironmentTests(unittest.TestCase):
    def test_filters_provider_and_host_credentials_without_recording_values(self):
        result = MODULE.credential_free_environment(
            {
                "PATH": "C:/Windows",
                "SystemRoot": "C:/Windows",
                "GLM_API_KEY": "fixture-provider-secret",
                "OPENAI_API_KEY": "fixture-gateway-secret",
                "AWS_ACCESS_KEY_ID": "fixture-cloud-access-key",
                "OPENAI_KEY": "fixture-alternate-provider-secret",
                "FRIDAY_DSH_PROVIDER_API_KEY": "fixture-harness-secret",
                "FRIDAY_DSH_HOST_TOKEN": "fixture-host-token",
                "GOOGLE_APPLICATION_CREDENTIALS": "C:/fixture/credential.json",
                "CUSTOM_HEADER_SECRET": "fixture-header-secret",
            },
            {
                "FRIDAY_DATA_DIR": "C:/acceptance/database",
                "FRIDAY_BOOT_TRACE": "C:/acceptance/boot-trace.log",
                "FRIDAY_DISABLE_CREDENTIAL_ACCESS": "1",
            },
        )
        self.assertEqual(result["PATH"], "C:/Windows")
        self.assertEqual(result["SystemRoot"], "C:/Windows")
        self.assertEqual(result["FRIDAY_DISABLE_CREDENTIAL_ACCESS"], "1")
        self.assertEqual(result["FRIDAY_DATA_DIR"], "C:/acceptance/database")
        self.assertEqual(set(result), {"PATH", "SystemRoot", "FRIDAY_DATA_DIR", "FRIDAY_BOOT_TRACE", "FRIDAY_DISABLE_CREDENTIAL_ACCESS"})

    def test_rejects_secret_environment_overrides(self):
        with self.assertRaises(ValueError):
            MODULE.credential_free_environment(
                {"PATH": "C:/Windows"},
                {
                    "FRIDAY_DATA_DIR": "C:/acceptance/database",
                    "FRIDAY_BOOT_TRACE": "C:/acceptance/boot-trace.log",
                    "FRIDAY_DISABLE_CREDENTIAL_ACCESS": "1",
                    "OPENAI_API_KEY": "fixture-provider-secret",
                },
            )

    def test_requires_the_native_credential_access_switch(self):
        with self.assertRaises(ValueError):
            MODULE.credential_free_environment(
                {"PATH": "C:/Windows"},
                {
                    "FRIDAY_DATA_DIR": "C:/acceptance/database",
                    "FRIDAY_BOOT_TRACE": "C:/acceptance/boot-trace.log",
                },
            )


if __name__ == "__main__":
    unittest.main()
