"""Read-only FRIDAY handoff inventory. Optional JSON output must stay in the checkout."""
import argparse
import hashlib
import json
import shutil
import subprocess
from datetime import datetime, timezone
from pathlib import Path

ANCHORS = (
    "AGENTS.md", "DESIGN.md", "package.json", "pnpm-lock.yaml", "vite.config.ts",
    "src/App.tsx", "src/lib/store.ts", "src/lib/ai.ts", "src/lib/ipc.ts",
    "src/lib/workbench.ts", "src/components/workbench/WorkbenchShell.tsx",
    "src/components/intelligent-ui/IntelligentUIRenderer.tsx",
    "src-tauri/Cargo.toml", "src-tauri/tauri.conf.json", "src-tauri/src/lib.rs",
    "src-tauri/src/agent/runs.rs", "src-tauri/src/agent/loop_legacy.rs",
    "src-tauri/src/tools/mod.rs", "src-tauri/src/memory/db.rs",
    "src-tauri/src/settings.rs", "src-tauri/src/voice/discovery.rs",
    "src-tauri/src/companion.rs", "src-tauri/src/companion_setup.rs",
    "scripts/remote_gateway.py", "scripts/build-windows-installers.ps1",
    "scripts/brand-windows-installers.py", "src-tauri/test-native.ps1",
    "android-client/app/build.gradle.kts", "android-client/gradlew.bat",
    "core/stt_daemon.py", "docs/adr/024-workbench-extensions.md",
)
TEXT_SUFFIXES = {".ts", ".tsx", ".css", ".rs", ".py", ".ps1", ".mjs", ".cjs", ".kt", ".kts", ".md", ".json", ".toml", ".yaml", ".yml", ".html", ".xml", ".wxs", ".txt"}
SOURCE_ROOTS = {"src", "src-tauri", "android-client", "core", "scripts", "tests", "docs", "skills", "bench"}
EXCLUDED_PARTS = {"target", "node_modules", "build", ".gradle", ".venv", ".companion-venv", "__pycache__", ".git"}
EXCLUDED_NAMES = {"companion-local.json", "local.properties"}


def find_root(value):
    if value:
        candidates = [Path(value).resolve()]
    else:
        candidates = [Path.cwd(), *Path.cwd().parents, *Path(__file__).resolve().parents]
    for candidate in candidates:
        package = candidate / "package.json"
        if package.is_file() and (candidate / "src-tauri/Cargo.toml").is_file():
            if json.loads(package.read_text(encoding="utf-8-sig")).get("name") == "friday":
                return candidate.resolve()
    raise ValueError("FRIDAY checkout not found; pass --root with its directory")


def git(root, *args):
    result = subprocess.run(["git", "-C", str(root), *args], capture_output=True, check=True)
    return result.stdout.decode("utf-8", errors="replace")


def source_record(root, status, relative, output):
    record = {"status": status, "path": relative}
    path = root / relative
    parts = Path(relative).parts
    resolved = path.resolve()
    allowed = (len(parts) == 1 or parts[0] in SOURCE_ROOTS) and not any(part in EXCLUDED_PARTS for part in parts)
    if not allowed or path.name in EXCLUDED_NAMES or path.name.startswith(".env"):
        record["contentInspected"] = False
        return record
    if resolved == output or root not in resolved.parents or not path.is_file():
        return record
    record["size"] = path.stat().st_size
    if path.suffix in TEXT_SUFFIXES and record["size"] <= 2_000_000:
        record["sha256"] = hashlib.sha256(path.read_bytes()).hexdigest()
    return record


def report(root, output):
    entries = git(root, "status", "--porcelain=v1", "-z", "--untracked-files=all").split("\0")
    changes = []
    index = 0
    while index < len(entries):
        entry = entries[index]
        index += 1
        if not entry:
            continue
        status, relative = entry[:2], entry[3:]
        changes.append(source_record(root, status, relative, output))
        if "R" in status or "C" in status:
            index += 1  # Porcelain -z puts the original rename/copy path next.
    return {
        "generatedAtUtc": datetime.now(timezone.utc).isoformat(),
        "repository": str(root),
        "branch": git(root, "branch", "--show-current").strip(),
        "head": git(root, "rev-parse", "HEAD").strip(),
        "changedFileCount": len(changes),
        "changes": changes,
        "missingAnchors": [name for name in ANCHORS if not (root / name).is_file()],
        "commands": {name: shutil.which(name) for name in ("git", "node", "pnpm", "cargo", "python", "java")},
        "nativePrerequisites": {name: (root / name).exists() for name in ("models", "vendor/sherpa-onnx/sherpa-onnx/rust/sherpa-onnx", ".companion-venv/Scripts/python.exe")},
        "notice": "File inventory only. No tests, package validation, uploads, installs, or application commands were run. No environment values or file contents are included.",
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", help="FRIDAY checkout; defaults to discovery from cwd or this script")
    parser.add_argument("--output", help="Optional JSON path inside the checkout; relative paths use the checkout root")
    args = parser.parse_args()
    root = find_root(args.root)
    output = (root / args.output).resolve() if args.output else None
    if output and root not in output.parents:
        raise ValueError("--output must resolve inside the FRIDAY checkout")
    payload = json.dumps(report(root, output), ensure_ascii=False, indent=2) + "\n"
    if output:
        output.parent.mkdir(parents=True, exist_ok=True)
        output.write_text(payload, encoding="utf-8")
        print(f"Saved handoff inventory: {output}")
    else:
        print(payload, end="")


if __name__ == "__main__":
    main()
