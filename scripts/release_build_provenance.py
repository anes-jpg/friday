"""Bind a Windows build to its source, bundled resources and embedded frontend.

This is local build evidence, not a signature or a reproducible-build attestation.
Only the build command writes evidence, after both actual build commands succeed.
"""
import argparse
from datetime import datetime, timezone
import glob
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
RECORD_PATH = Path("src-tauri/target/release/build-provenance.json")
SOURCE_ROOTS = (
    "src", "src-tauri/src", "src-tauri/capabilities", "src-tauri/icons",
    "src-tauri/windows", "scripts", "core", "public",
    "vendor/sherpa-onnx/sherpa-onnx/rust", ".cargo", "src-tauri/.cargo",
)
SOURCE_FILES = (
    "package.json", "pnpm-lock.yaml", "index.html", "tsconfig.json",
    "tsconfig.node.json", "vite.config.ts", "components.json",
    "src-tauri/Cargo.toml", "src-tauri/Cargo.lock", "src-tauri/build.rs",
    "src-tauri/tauri.conf.json", "src-tauri/windows.manifest",
)
EXCLUDED_PARTS = {".git", "node_modules", "target", "__pycache__", ".venv"}


def file_record(root, path, *, allow_external=False):
    path = path.resolve()
    in_workspace = path.is_relative_to(root.resolve())
    if not path.is_file() or not (in_workspace or allow_external):
        raise ValueError(f"Build input is missing or outside the workspace: {path}")
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    name = path.relative_to(root.resolve()).as_posix() if in_workspace else "external:" + path.as_posix()
    return {"name": name,
            "size": path.stat().st_size, "sha256": digest.hexdigest()}


def records(root, paths):
    return [file_record(root, path) for path in sorted(set(paths))]


def tree_files(path):
    if not path.exists():
        return []
    return [item for item in path.rglob("*") if item.is_file()
            and not (set(item.relative_to(path).parts) & EXCLUDED_PARTS)
            and item.suffix not in {".pyc", ".pyo"}]


def source_inputs(root):
    paths = [root / name for name in SOURCE_FILES]
    for name in SOURCE_ROOTS:
        paths.extend(path for path in tree_files(root / name)
                     if not path.name.startswith(".env")
                     and path.name not in {"companion-local.json", "local.properties"}
                     and path.suffix not in {".db", ".sqlite", ".sqlite3", ".log", ".key", ".pem", ".pfx", ".p12", ".jks", ".keystore"})
    # Tauri can automatically merge platform-specific configuration.
    paths.extend((root / "src-tauri").glob("tauri.*.conf.*"))
    return records(root, paths)


def resource_inputs(root):
    config = json.loads((root / "src-tauri/tauri.conf.json").read_text(encoding="utf-8"))
    resources = config.get("bundle", {}).get("resources", [])
    patterns = resources.keys() if isinstance(resources, dict) else resources
    paths = []
    for pattern in patterns:
        matches = [Path(path) for path in glob.glob(str(root / "src-tauri" / pattern), recursive=True)]
        if not matches:
            raise ValueError(f"Bundled resource has no matching input: {pattern}")
        for path in matches:
            paths.extend(tree_files(path) if path.is_dir() else [path])
    return records(root, paths)


def frontend_inputs(root):
    if not (root / "dist/index.html").is_file():
        raise ValueError("The frontend build did not produce dist/index.html")
    return records(root, tree_files(root / "dist"))


def native_outputs(root):
    release = root / "src-tauri/target/release"
    paths = [release / "friday.exe", release / "nsis/x64/installer.nsi", release / "wix/x64/main.wxs"]
    paths.extend((release / "nsis/x64").glob("*.nsh"))
    paths.extend((release / "wix/x64").glob("*.wxl"))
    result = {item["name"]: item for item in records(root, paths)}
    # Bind every actual WiX payload input as well as the generated setup sources.
    # Tauri may reference runtime DLLs directly from its external dependency cache.
    # Only generated payload inputs may be external; source/resources stay scoped.
    document = ET.parse(release / "wix/x64/main.wxs")
    for element in document.iter():
        if element.tag.rsplit("}", 1)[-1] == "File" and element.get("Source"):
            item = file_record(root, Path(element.attrib["Source"]), allow_external=True)
            result[item["name"]] = item
    return [result[name] for name in sorted(result)]


def require_equal(expected, current, label):
    if expected != current:
        previous = {item["name"]: item for item in expected}
        present = {item["name"]: item for item in current}
        changed = sorted(name for name in previous.keys() | present.keys()
                         if previous.get(name) != present.get(name))
        raise ValueError(f"{label} changed since build capture; rebuild before packaging: {', '.join(changed[:5])}")


def verify_build(root, evidence=None):
    if evidence is None:
        path = root / RECORD_PATH
        if not path.is_file():
            raise ValueError("No build provenance. Rebuild with scripts/build-windows-installers.ps1")
        evidence = json.loads(path.read_text(encoding="utf-8"))
    if evidence.get("schemaVersion") != 1 or evidence.get("status") != "built":
        raise ValueError("Build provenance is missing or incomplete; rebuild before packaging")
    for key, current in (("source", source_inputs(root)), ("resources", resource_inputs(root)),
                         ("frontend", frontend_inputs(root)), ("nativeOutputs", native_outputs(root))):
        require_equal(evidence.get(key, []), current, key)
    return evidence


def write_evidence(path, evidence):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(evidence, indent=2) + "\n", encoding="utf-8")
    temporary.replace(path)


def build(root):
    record_path = root / RECORD_PATH
    # A failed new build must not leave earlier provenance eligible for branding.
    write_evidence(record_path, {"schemaVersion": 1, "status": "building"})
    source, resources = source_inputs(root), resource_inputs(root)
    pnpm = shutil.which("pnpm.cmd" if os.name == "nt" else "pnpm")
    if pnpm is None:
        raise ValueError("pnpm is required to build FRIDAY")
    subprocess.run([pnpm, "build"], cwd=root, check=True)
    require_equal(source, source_inputs(root), "source")
    require_equal(resources, resource_inputs(root), "resources")
    frontend = frontend_inputs(root)
    override = root / "scratch/installer-build/tauri-build-config.json"
    override.parent.mkdir(parents=True, exist_ok=True)
    # The frontend was built and captured above. Do not regenerate it between
    # capture and Rust's embedding step. Tauri merges this documented override.
    override.write_text('{"build":{"beforeBuildCommand":""}}\n', encoding="utf-8")
    subprocess.run([pnpm, "tauri", "build", "--bundles", "nsis,msi", "--config", str(override)], cwd=root, check=True)
    evidence = {"schemaVersion": 1, "status": "built",
                "builtAtUtc": datetime.now(timezone.utc).isoformat(),
                "source": source, "resources": resources, "frontend": frontend,
                "nativeOutputs": native_outputs(root)}
    verify_build(root, evidence)
    write_evidence(record_path, evidence)
    print(f"Recorded verified build inputs in {record_path}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("build", "verify"))
    args = parser.parse_args()
    if args.command == "build":
        build(ROOT)
    else:
        verify_build(ROOT)
        print("Current source, resources, frontend and native payload match the build record.")


if __name__ == "__main__":
    main()
