"""Prepare FRIDAY's checked preview artifacts; performs no upload or Git mutation."""
import argparse
import hashlib
import json
import os
import posixpath
import re
import shlex
import shutil
import stat
import subprocess
import sys
import uuid
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from pathlib import PureWindowsPath
from urllib.parse import unquote, urlsplit
from native_build_layout import select_layout
from release_build_provenance import NATIVE_EMBEDDED_INPUTS, verify_build

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "scratch/release-upload"
TAG = "v1.0.0-preview.20261030"
SOURCE_NAME = "FRIDAY-preview-2026-10-30-source.zip"
EXPECTED_ANDROID_CERTIFICATE_SHA256 = "dd4ad2336e2afe01985ed58d93935c915a6408e221e687ec0563600a0473b98d"
# The selected prepared preview channel is versionCode 2.  A replacement must
# carry a strictly newer Android version before it can be considered an update.
PREVIOUS_PREVIEW_ANDROID_VERSION_CODE = 2
DOC_PATHS = [
    "README.md", "android-client/README.md", "docs/plans/release-downloads.md",
    "docs/releases/INSTALL.md", "docs/releases/preview-2026-10-30.md",
    "scripts/create-release-covers.py", "scripts/prepare-preview-release.py",
    "scripts/publish-preview-release.ps1", "scripts/verify-release-readme.mjs",
    "docs/images/releases/friday-windows-exe-cover.png",
    "docs/images/releases/friday-windows-msi-cover.png",
    "docs/images/releases/friday-android-cover.png",
    "docs/images/releases/friday-release-cover.png",
]
SOURCE_ROOTS = [
    "src", "src-tauri/src", "src-tauri/capabilities", "src-tauri/icons", "src-tauri/windows", "core",
    "android-client/app/src", "android-client/gradle", "tests", "public",
    "agent-workspace", "plugins_and_skills", "desktop",
    "docs", "scripts", "bench",
    "skills/friday-continuity",
]
SOURCE_FILES = [
    *NATIVE_EMBEDDED_INPUTS,
    ".gitignore", "AGENTS.md", "DESIGN.md", "FRIDAY_HANDOFF.md", "package.json", "pnpm-lock.yaml",
    "index.html", "tsconfig.json", "tsconfig.node.json", "vite.config.ts",
    "components.json", "src-tauri/Cargo.toml", "src-tauri/Cargo.lock",
    "src-tauri/build.rs", "src-tauri/tauri.conf.json", "src-tauri/windows.manifest",
    "android-client/build.gradle.kts", "android-client/settings.gradle.kts",
    "android-client/gradle.properties", "android-client/gradlew",
    "android-client/gradlew.bat", "android-client/app/build.gradle.kts",
    "scripts/remote_gateway.py",
    "scripts/companion_gateway.py", "scripts/companion_protocol.py",
    "scripts/companion-requirements.txt", "scripts/companion-test-requirements.txt",
    "scripts/configure_companion_tailscale.ps1", "scripts/piper_server.py",
    "scripts/speech_service.ps1", "scripts/ocr_service.ps1",
    "scripts/verify-workspace-ui.mjs", "scripts/capture-repository-ui.mjs",
    "scripts/build-windows-installers.ps1", "scripts/brand-windows-installers.py",
    "scripts/create-installer-artwork.py", "docs/plans/harness-companion-installers.md",
    "scripts/package-friday-handoff.py", "scripts/verify-workbench-ui.mjs",
    "scripts/verify-workspace-refinement.mjs", "src-tauri/test-native.ps1",
    "docs/plans/workspace-shell-2026-10-30.md",
    "docs/plans/workspace-ui-refinement-2026-10-30.md",
    "docs/plans/workspace-verification-2026-10-30.md",
]
EXCLUDED_PARTS = {
    ".git", ".agents", ".codex", "node_modules", ".venv", ".companion-venv",
    "__pycache__", "target", "build", ".gradle", ".kotlin", "models",
}
EXCLUDED_SUFFIXES = {
    ".apk", ".exe", ".dll", ".msi", ".onnx", ".bin", ".db", ".sqlite",
    ".sqlite3", ".log", ".pyc", ".pyd", ".wav", ".mp4", ".zip", ".jks",
    ".keystore", ".pfx", ".p12", ".pem", ".key",
}
SECRET_PATTERN = re.compile(rb"(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,}|sk-proj-[A-Za-z0-9_-]{30,}|AIza[A-Za-z0-9_-]{35})")
# Keep these bounds/pins aligned with harness_schedule_planner/resources.rs.
# This one audited package is source; its separate Node runtime stays external.
PLANNER_SOURCE_ROOT = "src-tauri/resources/harness-schedule-planner"
PLANNER_INVENTORY_SHA256 = "0cc64489d72cc8d98edc7e6c89e431aa21e5cee803bb2af69116806a9dead558"
PLANNER_MAX_INVENTORY = 16 * 1024
PLANNER_MAX_FILES = 128
PLANNER_MAX_FILE = 256 * 1024
PLANNER_MAX_TOTAL = 1024 * 1024


def git(*args):
    return subprocess.run(["git", "-C", str(ROOT), *args], check=True,
        capture_output=True).stdout


def file_record(path, name=None):
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return {"name": name or path.name, "size": path.stat().st_size, "sha256": digest.hexdigest()}


def planner_relative_path(value):
    if (not isinstance(value, str) or not value or len(value) > 512
            or not value.isascii() or "\\" in value or ":" in value
            or value.startswith("/") or value.endswith("/")):
        raise ValueError("Unsafe planner source path")
    for part in value.split("/"):
        stem = part.split(".", 1)[0].upper()
        if (part in {"", ".", ".."} or part.endswith((".", " "))
                or any(ord(char) < 32 or char in '<>"|?*' for char in part)
                or stem in {"CON", "PRN", "AUX", "NUL", "CLOCK$"}
                or re.fullmatch(r"(?:COM|LPT)[1-9]", stem)):
            raise ValueError("Unsafe planner source path")
    return value


def planner_source_path(name, *, directory=False):
    """Reject links/reparse points in every ancestor before reading a payload."""
    path = ROOT / name
    current = Path(path.anchor)
    for index, part in enumerate(path.parts[1:]):
        current /= part
        metadata = current.lstat()
        if (stat.S_ISLNK(metadata.st_mode)
                or getattr(metadata, "st_file_attributes", 0)
                & getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0x400)):
            raise ValueError(f"Planner source cannot contain links/reparse points: {name}")
        final = index == len(path.parts) - 2
        expected = stat.S_ISDIR if not final or directory else stat.S_ISREG
        if not expected(metadata.st_mode):
            raise ValueError(f"Planner source has an invalid file type: {name}")
    if not path.resolve().is_relative_to(ROOT.resolve()):
        raise ValueError(f"Planner source leaves workspace: {name}")
    return path


def planner_source_content(name, expected):
    path = planner_source_path(name)
    if path.stat().st_size != expected["size"]:
        raise ValueError(f"Planner source differs from its inventory: {name}")
    with path.open("rb") as source:
        content = source.read(expected["size"] + 1)
    if (len(content) != expected["size"]
            or hashlib.sha256(content).hexdigest() != expected["sha256"]):
        raise ValueError(f"Planner source differs from its inventory: {name}")
    return content


def planner_source_records():
    """Return expected records only after checking the exact pinned package.

    Callers that write another archive must compare its actual written bytes
    with these expected records; selecting paths alone does not freeze them.
    """
    inventory_name = PLANNER_SOURCE_ROOT + "/inventory.json"
    inventory_path = planner_source_path(inventory_name)
    with inventory_path.open("rb") as source:
        content = source.read(PLANNER_MAX_INVENTORY + 1)
    if (len(content) > PLANNER_MAX_INVENTORY
            or hashlib.sha256(content).hexdigest() != PLANNER_INVENTORY_SHA256):
        raise ValueError("Planner source inventory differs from its native pin")

    def unique_object(pairs):
        value = {}
        for key, item in pairs:
            if key in value:
                raise ValueError("Duplicate planner source inventory key")
            value[key] = item
        return value

    inventory = json.loads(content, object_pairs_hook=unique_object)
    fields = {"schemaVersion", "protocolVersion", "plannerIdentity", "dialect", "files"}
    if (not isinstance(inventory, dict) or set(inventory) != fields
            or type(inventory["schemaVersion"]) is not int or inventory["schemaVersion"] != 1
            or type(inventory["protocolVersion"]) is not int or inventory["protocolVersion"] != 1
            or inventory["plannerIdentity"] != "friday-harness-schedule-planner/1.0.0"
            or inventory["dialect"] != "dsh-schedule-0.2.2-rc.2"
            or not isinstance(inventory["files"], list)
            or not 1 <= len(inventory["files"]) <= PLANNER_MAX_FILES):
        raise ValueError("Invalid planner source inventory schema")
    records = {inventory_name: {"name": inventory_name, "size": len(content),
                                "sha256": PLANNER_INVENTORY_SHA256}}
    names = set()
    directories = set()
    total = 0
    for entry in inventory["files"]:
        if not isinstance(entry, dict) or set(entry) != {"relativePath", "bytes", "sha256"}:
            raise ValueError("Invalid planner source inventory entry")
        relative = planner_relative_path(entry["relativePath"])
        if (relative.lower() == "inventory.json" or relative.lower() in names
                or type(entry["bytes"]) is not int or not 0 <= entry["bytes"] <= PLANNER_MAX_FILE
                or not isinstance(entry["sha256"], str)
                or not re.fullmatch("[a-f0-9]{64}", entry["sha256"])):
            raise ValueError("Invalid or colliding planner source inventory entry")
        names.add(relative.lower())
        total += entry["bytes"]
        if total > PLANNER_MAX_TOTAL:
            raise ValueError("Planner source payload exceeds its bound")
        parent = posixpath.dirname(relative)
        while parent:
            directories.add(parent)
            parent = posixpath.dirname(parent)
        name = PLANNER_SOURCE_ROOT + "/" + relative
        records[name] = {"name": name, "size": entry["bytes"], "sha256": entry["sha256"]}
    if "index.mjs" not in names:
        raise ValueError("Planner source entry point is missing")
    expected_files = {name.removeprefix(PLANNER_SOURCE_ROOT + "/") for name in records}
    pending = [""]
    actual_files = set()
    actual_directories = set()
    while pending:
        relative = pending.pop()
        directory = planner_source_path(PLANNER_SOURCE_ROOT + ("/" + relative if relative else ""), directory=True)
        sibling_names = set()
        for path in directory.iterdir():
            child = (relative + "/" if relative else "") + path.name
            planner_relative_path(child)
            if path.name.lower() in sibling_names:
                raise ValueError(f"Case-colliding planner source entry: {child}")
            sibling_names.add(path.name.lower())
            if child in directories:
                planner_source_path(PLANNER_SOURCE_ROOT + "/" + child, directory=True)
                actual_directories.add(child)
                pending.append(child)
            elif child in expected_files:
                expected = records[PLANNER_SOURCE_ROOT + "/" + child]
                planner_source_content(expected["name"], expected)
                actual_files.add(child)
            else:
                raise ValueError(f"Unexpected planner source entry: {child}")
    if actual_files != expected_files or actual_directories != directories:
        raise ValueError("Required planner source is missing")
    return records


def installer_verification(packages, *, target_dir=None):
    layout = select_layout(ROOT, target_dir)
    report = layout.bundle_dir / "installer-verification.json"
    layout.check_path(report)
    if not report.is_file():
        raise ValueError("Build and validate the branded installers with scripts/build-windows-installers.ps1 before preparing this release")
    verification = json.loads(report.read_text(encoding="utf-8"))
    if not isinstance(verification, dict):
        raise ValueError("Installer validation must be an object")
    if verification.get("branded") is not True or verification.get("msiValidation") != "passed":
        raise ValueError("Branded installer compilation and MSI validation have not passed")
    assets = verification.get("assets", [])
    if (not isinstance(assets, list)
            or any(not isinstance(record, dict) or not isinstance(record.get("path"), str)
                   or not Path(record["path"]).is_absolute() for record in assets)):
        raise ValueError("Installer validation has invalid package records")
    records = {Path(record["path"]).name: record for record in assets}
    expected_names = {path.name for path, _ in packages if path.suffix in {".exe", ".msi"}}
    if len(records) != len(assets) or set(records) != expected_names:
        raise ValueError("Installer validation package set differs from the selected EXE/MSI pair")
    for path, _ in packages:
        if path.suffix not in {".exe", ".msi"}:
            continue
        layout.check_path(path)
        if not path.resolve().is_relative_to(layout.bundle_dir):
            raise ValueError("Installer is outside the selected build bundle directory")
        record = records.get(path.name)
        current = file_record(path)
        if record:
            layout.check_path(Path(record["path"]))
        if (not record or Path(record["path"]).resolve() != path.resolve()
                or current["sha256"] != record.get("sha256") or current["size"] != record.get("size")):
            raise ValueError(f"Installer changed after validation: {path.name}")
    provenance = verification.get("buildProvenance")
    if not provenance:
        raise ValueError("Installer validation lacks build provenance; rebuild before preparing this release")
    verify_options = {"target_dir": layout.target_dir} if layout.external else {}
    verify_build(ROOT, provenance, **verify_options)
    return {
        "windowsInstallerCompilation": "passed",
        "windowsMsiValidation": "passed",
        "wizardVisualInspection": verification.get("visualInspection", "not recorded"),
        "buildProvenance": provenance,
        "testResults": "Packaging checks file integrity; it does not rerun or certify application tests. See the current build logs.",
        "pending": ["Clean-machine Windows installation", "Physical Android and instrumentation",
            "Native speech and latency", "Remote network and Tailscale end-to-end"],
    }


def validate_source_selection(included, planner_records=None):
    omitted = sorted(set(NATIVE_EMBEDDED_INPUTS) - included)
    if omitted:
        raise ValueError(f"Required native embedded source is missing: {', '.join(omitted)}")
    omitted_planner = sorted(set(planner_source_records() if planner_records is None else planner_records) - included)
    if omitted_planner:
        raise ValueError(f"Required planner source is missing: {', '.join(omitted_planner)}")
    required_notices = {
        "src/lib/opencut/": ("src/lib/opencut/README.md", "docs/notices/opencut-MIT.txt"),
        "src/surfaces/palette/": ("docs/notices/deepseek-harness-MIT.txt",),
    }
    for prefix, notices in required_notices.items():
        if any(name.startswith(prefix) for name in included):
            for notice in notices:
                if notice not in included:
                    raise ValueError(f"Source attribution is missing: {notice}")
    package = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
    if "mediabunny" in package.get("dependencies", {}) and "docs/notices/mediabunny-MPL-2.0.txt" not in included:
        raise ValueError("Source attribution is missing: docs/notices/mediabunny-MPL-2.0.txt")
    for name, command in package.get("scripts", {}).items():
        for token in shlex.split(command):
            target = token.split("=", 1)[-1].removeprefix("./")
            if "/" in target and Path(target).suffix in {".js", ".mjs", ".cjs", ".ts", ".py", ".ps1", ".sh"}:
                if target not in included:
                    raise ValueError(f"Package script {name} references omitted source: {target}")
    # Check the documents users enter through, including adaptation provenance.
    for document in ("README.md", "android-client/README.md", "docs/creative-suite.md", "src/lib/opencut/README.md"):
        if document not in included:
            raise ValueError(f"Required source document is missing: {document}")
        content = (ROOT / document).read_text(encoding="utf-8")
        for link in re.findall(r"\]\(([^)]+)\)", content):
            target = link.strip().strip("<>").split(' "', 1)[0]
            parsed = urlsplit(target)
            if parsed.scheme or parsed.netloc or not parsed.path:
                continue
            relative = posixpath.normpath(posixpath.join(posixpath.dirname(document), unquote(parsed.path)))
            if relative not in included and not any(name.startswith(relative.rstrip("/") + "/") for name in included):
                raise ValueError(f"Source document {document} links to omitted source: {relative}")


def source_candidates():
    planner_records = planner_source_records()
    names = git("ls-files", "-z", "--cached", "--others", "--exclude-standard",
        "--", *SOURCE_ROOTS).decode().split("\0")
    paths = {ROOT / name for name in names if name}
    paths.update(ROOT / name for name in SOURCE_FILES + DOC_PATHS)
    paths.update(ROOT / name for name in planner_records)
    vendor = ROOT / "vendor/sherpa-onnx"
    paths.add(vendor / "LICENSE")
    paths.add(vendor / "sherpa-onnx/rust/Cargo.toml")
    for crate in ("sherpa-onnx", "sherpa-onnx-sys"):
        paths.update((vendor / "sherpa-onnx/rust" / crate).rglob("*"))
    selected = []
    for path in sorted(paths):
        relative = path.relative_to(ROOT)
        excluded_parts = set(relative.parts) & EXCLUDED_PARTS
        if relative.as_posix() in planner_records:
            excluded_parts.discard("node_modules")
        if excluded_parts or path.suffix.lower() in EXCLUDED_SUFFIXES:
            continue
        if path.name.startswith(".env") or path.name in {"local.properties", "companion-local.json"}:
            continue
        if path.is_symlink() or not path.is_file():
            continue
        if not path.resolve().is_relative_to(ROOT.resolve()):
            raise ValueError(f"Source path leaves workspace: {relative}")
        if path.stat().st_size > 32 * 1024 * 1024:
            raise ValueError(f"Review oversized source file before packaging: {relative}")
        if SECRET_PATTERN.search(path.read_bytes()):
            raise ValueError(f"Possible credential in source file; review before packaging: {relative}")
        selected.append(path)
    required = ["src-tauri/src/companion.rs", "src-tauri/src/tools/web_content.rs",
        "src-tauri/windows/FridayUI.wxs", "src-tauri/windows/artwork/wix-background.bmp",
        "scripts/build-windows-installers.ps1", "scripts/brand-windows-installers.py",
        "scripts/create-installer-artwork.py",
        "android-client/app/src/main/java/com/example/fridaymobile/network/CompanionEndpoint.kt",
        "vendor/sherpa-onnx/sherpa-onnx/rust/sherpa-onnx-sys/build.rs"]
    included = {path.relative_to(ROOT).as_posix() for path in selected}
    if not set(required).issubset(included):
        raise ValueError("Required development source is missing")
    for name in SOURCE_FILES + DOC_PATHS:
        if not (ROOT / name).is_file():
            raise ValueError(f"Required source file is missing: {name}")
    validate_source_selection(included, planner_records)
    return selected


def source_archive(base_commit, generated_at, *, output=None, layout=None):
    output = OUTPUT if output is None else output
    paths = source_candidates()
    planner_records = planner_source_records()
    planner_content = {name: planner_source_content(name, expected) for name, expected in planner_records.items()}
    records = [planner_records[name] if (name := path.relative_to(ROOT).as_posix()) in planner_records
               else file_record(path, name) for path in paths]
    captured = {record["name"]: record for record in records}
    if any(captured.get(name) != expected for name, expected in planner_records.items()):
        raise ValueError("Planner source changed before archive manifest capture")
    resources = [file_record(path, path.relative_to(ROOT).as_posix())
        for path in sorted((ROOT / "models").rglob("*")) if path.is_file() and not path.is_symlink()]
    resources.append(file_record(ROOT / "public/friday-mobile.apk", "public/friday-mobile.apk"))
    manifest = {
        "repository": "https://github.com/anes-jpg/friday",
        "repositoryBaseCommit": base_commit, "generatedAtUtc": generated_at,
        "includesUncommittedDevelopmentSource": True,
        "scope": "Desktop, Android, helpers, tests, docs, and local Rust speech-wrapper crates",
        "excluded": "Models, environments, credentials, local settings, builds, user records",
        "externalBuildResources": resources, "files": records,
    }
    prefix = "FRIDAY-preview-2026-10-30/"
    destination = output / SOURCE_NAME
    if layout is not None:
        layout.check_path(destination)
    with zipfile.ZipFile(destination, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
        for path, record in zip(paths, records):
            if record["name"] in planner_content:
                archive.writestr(prefix + record["name"], planner_content[record["name"]])
                continue
            if file_record(path)["sha256"] != record["sha256"]:
                raise ValueError(f"Source changed during packaging: {record['name']}")
            archive.write(path, prefix + record["name"])
        archive.writestr(prefix + "SOURCE-MANIFEST.json", json.dumps(manifest, indent=2) + "\n")
    with zipfile.ZipFile(destination) as archive:
        if archive.testzip() is not None:
            raise ValueError("Source archive integrity check failed")
        for record in records:
            content = archive.read(prefix + record["name"])
            if hashlib.sha256(content).hexdigest() != record["sha256"]:
                raise ValueError(f"Archived source hash mismatch: {record['name']}")
    return len(records)


def apksigner_jar():
    sdk = os.environ.get("ANDROID_SDK_ROOT") or os.environ.get("ANDROID_HOME")
    if not sdk:
        properties = ROOT / "android-client/local.properties"
        if properties.is_file():
            for line in properties.read_text(encoding="utf-8").splitlines():
                if line.startswith("sdk.dir="):
                    sdk = line.partition("=")[2].replace("\\:", ":").replace("\\\\", "\\")
                    break
    if not sdk:
        raise ValueError("Pass --apksigner-jar or configure the Android SDK to verify the actual APK signature")
    candidates = list((Path(sdk) / "build-tools").glob("*/lib/apksigner.jar"))
    if not candidates:
        raise ValueError("Android build-tools apksigner.jar is missing; pass --apksigner-jar")
    return max(candidates, key=lambda path: tuple(int(n) for n in re.findall(r"\d+", path.parent.parent.name)))


def apk_signing(apk, jar, expected=EXPECTED_ANDROID_CERTIFICATE_SHA256, *, env=None):
    if not jar.is_file():
        raise ValueError(f"APK signing verifier is missing: {jar}")
    java = Path(os.environ["JAVA_HOME"]) / "bin" / ("java.exe" if os.name == "nt" else "java") if os.environ.get("JAVA_HOME") else shutil.which("java")
    if not java:
        raise ValueError("Java is required to verify the APK signature")
    apk_record = file_record(apk)
    options = {} if env is None else {"env": env}
    verified = subprocess.run([str(java), "-jar", str(jar), "verify", "--verbose", "--print-certs", str(apk)],
                              check=True, capture_output=True, text=True, encoding="utf-8", **options)
    if file_record(apk) != apk_record:
        raise ValueError("APK changed during signature verification")
    output = verified.stdout
    certificates = re.findall(r"^Signer #\d+ certificate SHA-256 digest:\s*([a-fA-F0-9]{64})\s*$", output, re.MULTILINE)
    if len(certificates) != 1:
        raise ValueError("Expected exactly one verified APK signer")
    certificate = certificates[0].lower()
    if certificate != expected.lower():
        raise ValueError("APK signer differs from this release's expected update identity; review the release definition")
    schemes = re.findall(r"^Verified using (v[\d.]+) scheme[^:]*:\s*true\s*$", output, re.MULTILINE)
    if not schemes:
        raise ValueError("APK verifier did not report a verified signing scheme")
    subject = re.search(r"^Signer #1 certificate DN:\s*(.+)$", output, re.MULTILINE)
    return {"android": "APK " + ", ".join(schemes), "androidCertificateSha256": certificate,
            "androidSignerSubject": subject.group(1).strip() if subject else None, "androidSchemes": schemes,
            "androidApkSha256": apk_record["sha256"]}


def preflight_source_apk(apk, jar, *, env=None):
    """Authenticate the source APK before any release staging can mutate."""
    if not apk.is_file():
        raise ValueError(f"Missing package: {apk.relative_to(ROOT)}")
    if not zipfile.is_zipfile(apk):
        raise ValueError("Invalid APK archive")
    options = {} if env is None else {"env": env}
    return apk_signing(apk, jar, **options)


def promote_release_files(layout, staged, output, names):
    """Promote a complete managed release set, rolling back on replacement failure."""
    output = layout.check_path(output)
    staged = layout.check_path(staged)
    safe_names = []
    seen_names = set()
    windows_devices = {"CON", "PRN", "AUX", "NUL"}
    windows_devices.update(f"{prefix}{index}" for prefix in ("COM", "LPT") for index in range(1, 10))
    for name in names:
        if (not isinstance(name, str) or not name or PureWindowsPath(name).name != name
                or name in {".", ".."} or name.endswith((".", " "))
                or any(ord(char) < 32 or char in '<>:"/\\|?*' for char in name)
                or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]*", name)
                or name.split(".", 1)[0].rstrip(" .").upper() in windows_devices):
            raise ValueError(f"Unsafe release asset name: {name!r}")
        folded_name = name.casefold()
        if folded_name in seen_names:
            raise ValueError("Release asset list contains duplicate names")
        seen_names.add(folded_name)
        safe_names.append(name)
    output.mkdir(parents=True, exist_ok=True)
    identifier = uuid.uuid4().hex
    prepared = []
    attempted = []
    retained_backups = set()

    try:
        for name in safe_names:
            source = layout.check_path(staged / name)
            destination = layout.check_path(output / name)
            if not source.is_file():
                raise ValueError(f"Staged release asset is missing: {name}")
            if destination.exists() and not destination.is_file():
                raise ValueError(f"Release destination is not a regular file: {destination}")
            original = file_record(destination) if destination.exists() else None
            candidate = destination.with_name(destination.name + f".{identifier}.pending")
            backup = destination.with_name(destination.name + f".{identifier}.previous")
            for temporary in (candidate, backup):
                layout.check_path(temporary)
                if temporary.exists():
                    raise ValueError(f"Release promotion path already exists: {temporary}")
            existed = original is not None
            prepared.append((destination, candidate, backup, existed, original, None))
            shutil.copy2(source, candidate)
            source_record = file_record(source)
            candidate_record = file_record(candidate)
            if (source_record["size"], source_record["sha256"]) != (
                    candidate_record["size"], candidate_record["sha256"]):
                raise ValueError(f"Release asset copy changed: {name}")
            prepared[-1] = (destination, candidate, backup, existed, original, candidate_record)
            if existed:
                shutil.copy2(destination, backup)
                backup_record = file_record(backup)
                if (original["size"], original["sha256"]) != (
                        backup_record["size"], backup_record["sha256"]):
                    raise ValueError(f"Existing release asset changed while backing it up: {name}")

        for destination, candidate, backup, existed, original, candidate_record in prepared:
            layout.check_path(destination)
            layout.check_path(candidate)
            if not candidate.is_file() or file_record(candidate) != candidate_record:
                raise ValueError(f"Release candidate changed before promotion: {destination.name}")
            if destination.exists():
                if not existed or not destination.is_file() or file_record(destination) != original:
                    raise ValueError(f"Release destination changed before promotion: {destination}")
            elif existed:
                raise ValueError(f"Release destination disappeared before promotion: {destination}")
            # Record intent before replace so cancellation between the filesystem
            # operation and the next Python statement can still be rolled back.
            attempted.append((destination, backup, existed, original, candidate_record))
            candidate.replace(destination)
    except BaseException as failure:
        rollback_errors = []
        for destination, backup, existed, original, candidate_record in reversed(attempted):
            try:
                layout.check_path(destination)
                if destination.exists():
                    if not destination.is_file():
                        raise OSError(f"Release rollback conflict; destination is not a regular file: {destination}")
                    current = file_record(destination)
                    if existed and (current["size"], current["sha256"]) == (
                            original["size"], original["sha256"]):
                        continue
                    if (current["size"], current["sha256"]) != (
                            candidate_record["size"], candidate_record["sha256"]):
                        raise OSError(f"Release rollback conflict; destination changed after promotion: {destination}")
                if existed:
                    layout.check_path(backup)
                    if backup.is_file():
                        backup.replace(destination)
                    else:
                        raise OSError(f"Release rollback backup is missing: {backup}")
                elif destination.exists():
                    destination.unlink()
            except BaseException as rollback_error:
                rollback_errors.append(str(rollback_error))
                if existed:
                    retained_backups.add(backup)
        for _, candidate, backup, _, _, _ in prepared:
            for temporary in (candidate, backup):
                if temporary in retained_backups:
                    continue
                try:
                    layout.check_path(temporary)
                    if temporary.is_file():
                        temporary.unlink()
                except (OSError, ValueError):
                    pass
        if rollback_errors and isinstance(failure, (OSError, ValueError)):
            raise OSError("Release promotion failed and rollback is incomplete; retained backups: "
                          + "; ".join(rollback_errors)) from failure
        raise

    for _, _, backup, existed, _, _ in prepared:
        if existed:
            try:
                layout.check_path(backup)
                backup.unlink()
            except (OSError, ValueError) as error:
                print(f"Release set promoted; previous backup retained at {backup}: {error}", file=sys.stderr)
    return [destination for destination, _, _, _, _, _ in prepared]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apksigner-jar", type=Path)
    parser.add_argument("--target-dir", type=Path, help="explicit external native build directory")
    args = parser.parse_args()
    layout = select_layout(ROOT, args.target_dir)
    output = layout.release_upload_dir if layout.external else OUTPUT
    layout.check_path(output)
    verify_options = {"target_dir": layout.target_dir} if layout.external else {}
    staging = None

    def output_file(name):
        destination = (staging or output) / name
        layout.check_path(destination)
        return destination

    desktop = json.loads((ROOT / "package.json").read_text())["version"]
    apk = ROOT / "android-client/app/build/outputs/apk/debug/app-debug.apk"
    metadata = json.loads((apk.parent / "output-metadata.json").read_text())
    android = metadata["elements"][0]
    android_version_name = str(android.get("versionName", "")).strip()
    try:
        android_version_code = int(android["versionCode"])
    except (KeyError, TypeError, ValueError) as error:
        raise ValueError("Android package is missing a numeric versionCode") from error
    if desktop != "1.0.0":
        raise ValueError("Desktop package version changed; update the preview release definition")
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]*", android_version_name):
        raise ValueError("Android package has an invalid versionName for release metadata")
    if android_version_code <= PREVIOUS_PREVIEW_ANDROID_VERSION_CODE:
        raise ValueError(
            "Android versionCode must be greater than the selected preview channel "
            f"({PREVIOUS_PREVIEW_ANDROID_VERSION_CODE})"
        )
    if metadata["applicationId"] != "com.friday.mobile":
        raise ValueError("Unexpected Android application ID")
    apk_jar = args.apksigner_jar or apksigner_jar()
    signing_options = {}
    if layout.external:
        layout.check_path(layout.temp_dir)
        layout.temp_dir.mkdir(parents=True, exist_ok=True)
        signing_options["env"] = layout.environment()
    source_signing = preflight_source_apk(apk, apk_jar, **signing_options)
    base_commit = git("rev-parse", "HEAD").decode().strip()
    generated_at = datetime.now(timezone.utc).isoformat()
    packages = [
        (layout.bundle_dir / "nsis/friday_1.0.0_x64-setup.exe", "FRIDAY-1.0.0-windows-x64-setup.exe"),
        (layout.bundle_dir / "msi/friday_1.0.0_x64_en-US.msi", "FRIDAY-1.0.0-windows-x64.msi"),
        (apk, f"FRIDAY-Companion-{android_version_name}-android-debug.apk"),
    ]
    verification = installer_verification(packages, **verify_options)
    layout.check_path(output)
    output.parent.mkdir(parents=True, exist_ok=True)
    staging = output.parent / (".friday-release-stage-" + uuid.uuid4().hex)
    layout.check_path(staging)
    staging_created = False
    try:
        staging.mkdir()
        staging_created = True
        for path, name in packages:
            if not path.is_file():
                raise ValueError(f"Missing package: {path}")
            with path.open("rb") as source:
                header = source.read(8)
            if name.endswith(".exe") and not header.startswith(b"MZ"):
                raise ValueError("Invalid EXE header")
            if name.endswith(".msi") and header != bytes.fromhex("D0CF11E0A1B11AE1"):
                raise ValueError("Invalid MSI header")
            if name.endswith(".apk") and not zipfile.is_zipfile(path):
                raise ValueError("Invalid APK archive")
            shutil.copyfile(path, output_file(name))
            if file_record(path)["sha256"] != file_record(output_file(name))["sha256"]:
                raise ValueError(f"Package copy hash mismatch: {name}")
        signing = apk_signing(output_file(packages[-1][1]), apk_jar, **signing_options)
        if signing["androidApkSha256"] != source_signing["androidApkSha256"]:
            raise ValueError("Staged APK differs from the authenticated source APK")
        def copy_checked(source, name):
            destination = output_file(name)
            shutil.copyfile(source, destination)
            source_record = file_record(source, name)
            destination_record = file_record(destination, name)
            if (source_record["size"], source_record["sha256"]) != (
                    destination_record["size"], destination_record["sha256"]):
                raise ValueError(f"Release copy hash mismatch: {name}")

        for path in sorted((ROOT / "docs/images/releases").glob("*.png")):
            copy_checked(path, path.name)
        copy_checked(ROOT / "scripts/companion-requirements.txt", "companion-requirements.txt")
        copy_checked(ROOT / "docs/releases/INSTALL.md", "INSTALL.md")
        copy_checked(ROOT / "docs/releases/preview-2026-10-30.md", "RELEASE-NOTES.md")
        archive_options = {"output": staging, "layout": layout}
        source_count = source_archive(base_commit, generated_at, **archive_options)
        # Recheck after archive/copy work, before writing metadata that could be
        # published: source or payload changes during preparation invalidate it.
        installer_verification(packages, **verify_options)
        names = [name for _, name in packages] + [SOURCE_NAME, "INSTALL.md", "companion-requirements.txt"]
        names += [path.name for path in sorted((ROOT / "docs/images/releases").glob("*.png"))]
        assets = [file_record(output_file(name)) for name in names]
        if next(asset["sha256"] for asset in assets if asset["name"] == packages[-1][1]) != signing["androidApkSha256"]:
            raise ValueError("Prepared APK changed after signature verification")
        docs = [file_record(ROOT / name, name) for name in DOC_PATHS]
        manifest = {
            "schemaVersion": 1, "repository": "anes-jpg/friday", "tag": TAG,
            "buildLayout": layout.identity(),
            "title": f"FRIDAY preview — Windows 1.0.0 + Android {android_version_name}",
            "repositoryBaseCommit": base_commit, "createdAtUtc": generated_at,
            "sourceArchive": SOURCE_NAME, "sourceFileCount": source_count,
            "sourceIncludesDevelopmentChanges": True,
            "versions": {"windows": desktop, "android": android_version_name, "androidVersionCode": android_version_code},
            "signing": {"windows": "NotSigned", **signing},
            "verification": verification,
            "documentsToPublish": docs, "assets": assets,
        }
        manifest_path = output_file("release-manifest.json")
        manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
        checksums = assets + [file_record(manifest_path)]
        output_file("SHA256SUMS.txt").write_text("".join(
            f"{record['sha256']}  {record['name']}\n" for record in checksums), encoding="ascii")
        # The publisher verifies these release notes independently from the
        # manifest asset/checksum set; promote them as a managed output too.
        managed_names = names + ["RELEASE-NOTES.md", "release-manifest.json", "SHA256SUMS.txt"]
        promote_release_files(layout, staging, output, managed_names)
        print(f"Prepared {len(checksums) + 1} upload assets and {source_count} source files in {output}")
        for record in assets[:3]:
            print(f"{record['name']}: {record['size']:,} bytes / SHA256 {record['sha256']}")
    finally:
        if staging_created and staging.exists():
            shutil.rmtree(layout.check_path(staging), ignore_errors=True)
            if staging.exists():
                print(f"Release staging cleanup was incomplete; retained files: {staging}", file=sys.stderr)


if __name__ == "__main__":
    main()
