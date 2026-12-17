"""Environment filtering for credential-isolated FRIDAY GUI acceptance."""
from collections.abc import Mapping


INHERITED_ENVIRONMENT_ALLOWLIST = frozenset({
    "APPDATA",
    "COMSPEC",
    "HOMEDRIVE",
    "HOMEPATH",
    "LOCALAPPDATA",
    "PATH",
    "PATHEXT",
    "PROGRAMDATA",
    "SYSTEMROOT",
    "TEMP",
    "TMP",
    "USERPROFILE",
    "WINDIR",
})
ACCEPTANCE_OVERRIDE_ALLOWLIST = frozenset({
    "FRIDAY_BOOT_TRACE",
    "FRIDAY_DATA_DIR",
    "FRIDAY_DISABLE_CREDENTIAL_ACCESS",
})


def credential_free_environment(parent: Mapping[str, str], overrides: Mapping[str, str]) -> dict[str, str]:
    """Build a minimal Windows app environment without inheriting credentials."""
    normalized_overrides: dict[str, tuple[str, str]] = {}
    for name, value in overrides.items():
        normalized_name = name.upper()
        if normalized_name not in ACCEPTANCE_OVERRIDE_ALLOWLIST or normalized_name in normalized_overrides:
            raise ValueError("Unsupported acceptance environment override.")
        normalized_overrides[normalized_name] = (name, value)
    if normalized_overrides.get("FRIDAY_DISABLE_CREDENTIAL_ACCESS", (None, None))[1] != "1":
        raise ValueError("Credential access must be disabled for acceptance.")

    filtered: dict[str, str] = {}
    for name, value in parent.items():
        normalized_name = name.upper()
        if normalized_name in INHERITED_ENVIRONMENT_ALLOWLIST:
            filtered[name] = value
    for name, value in overrides.items():
        filtered[name] = value
    return filtered
