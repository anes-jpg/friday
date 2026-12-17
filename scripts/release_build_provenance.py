"""Bind a Windows build to its source, bundled resources and embedded frontend.

This is local build evidence, not a signature or a reproducible-build attestation.
Only the build command writes evidence, after both actual build commands succeed.
Acceptance-config builds use production code with different compiled directories;
they are internal acceptance artifacts, not shipping release candidates.
"""
import argparse
from datetime import datetime, timezone
import glob
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import xml.etree.ElementTree as ET

# Tests and archive tooling load this script by filename without sys.path edits.
_layout_spec = importlib.util.spec_from_file_location(
    "friday_native_build_layout", Path(__file__).with_name("native_build_layout.py"))
_layout_module = importlib.util.module_from_spec(_layout_spec)
_layout_spec.loader.exec_module(_layout_module)
select_layout = _layout_module.select_layout

ROOT = Path(__file__).resolve().parents[1]
RECORD_PATH = Path("src-tauri/target/release/build-provenance.json")
SCHEMA_VERSION = 3
OVERRIDE_PATH = Path("scratch/installer-build/tauri-build-config.json")
SHIPPING_OVERRIDE = b'{"build":{"beforeBuildCommand":""}}\n'
APP_DIRECTORY_KEYS = {"config", "data", "localData", "cache", "log"}
MAX_CONFIG_BYTES = 64 * 1024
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
# Exact local include_str!/include_bytes! inputs outside SOURCE_ROOTS. Keep this
# bounded: unrelated examples and private visual references are not build inputs.
# Test-only includes are retained so native test evidence has the same closure.
# Planner inventory is also resource-bound, but the source archive needs it too.
NATIVE_EMBEDDED_INPUTS = (
    "src-tauri/resources/dsh-office-downloads-v1.json",
    "src-tauri/resources/harness-schedule-planner/inventory.json",
    "examples/brand-identity-studies/civic-assembly/import/identity-study.json",
    "examples/brand-identity-studies/civic-assembly/import/primary-symbol.svg",
    "examples/brand-identity-studies/civic-assembly/import/primary-wordmark.svg",
    "examples/brand-identity-studies/civic-assembly/import/primary-horizontal-lockup.svg",
    "examples/brand-identity-studies/civic-assembly/import/reverse-symbol.svg",
    "examples/brand-identity-studies/civic-assembly/import/reverse-wordmark.svg",
    "examples/brand-identity-studies/civic-assembly/import/reverse-horizontal-lockup.svg",
    "tests/fixtures/activity-artwork.png",
)
EXCLUDED_PARTS = {".git", "node_modules", "target", "__pycache__", ".venv"}
# The native planner verifies an exact bundled dependency closure. Every file
# within this one resource subtree must bind the build, including an unexpected
# file whose name the general source/resource walker would normally exclude.
COMPLETE_RESOURCE_SUBTREES = ("src-tauri/resources/harness-schedule-planner",)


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


def tree_files(path, *, complete_subtrees=()):
    if not path.exists():
        return []
    complete_subtrees = tuple(subtree.absolute() for subtree in complete_subtrees)
    retained = []
    for item in path.rglob("*"):
        if not item.is_file():
            continue
        if any(item.absolute().is_relative_to(subtree) for subtree in complete_subtrees):
            retained.append(item)
        elif (not (set(item.relative_to(path).parts) & EXCLUDED_PARTS)
              and item.suffix not in {".pyc", ".pyo"}):
            retained.append(item)
    return retained


def source_inputs(root):
    paths = [root / name for name in SOURCE_FILES + NATIVE_EMBEDDED_INPUTS]
    for name in SOURCE_ROOTS:
        paths.extend(path for path in tree_files(root / name)
                     if not path.name.startswith(".env")
                     and path.name not in {"companion-local.json", "local.properties"}
                     and path.suffix not in {".db", ".sqlite", ".sqlite3", ".log", ".key", ".pem", ".pfx", ".p12", ".jks", ".keystore"})
    # Tauri can automatically merge platform-specific configuration.
    paths.extend((root / "src-tauri").glob("tauri.*.conf.*"))
    return records(root, paths)


def resource_inputs(root, config=None):
    if config is None:
        config = json.loads((root / "src-tauri/tauri.conf.json").read_text(encoding="utf-8"))
    resources = config.get("bundle", {}).get("resources", [])
    patterns = resources.keys() if isinstance(resources, dict) else resources
    complete_subtrees = tuple(root / name for name in COMPLETE_RESOURCE_SUBTREES)
    paths = []
    for pattern in patterns:
        matches = [Path(path) for path in glob.glob(str(root / "src-tauri" / pattern), recursive=True)]
        if not matches:
            raise ValueError(f"Bundled resource has no matching input: {pattern}")
        for path in matches:
            paths.extend(tree_files(path, complete_subtrees=complete_subtrees)
                         if path.is_dir() else [path])
    return records(root, paths)


def frontend_inputs(root):
    if not (root / "dist/index.html").is_file():
        raise ValueError("The frontend build did not produce dist/index.html")
    return records(root, tree_files(root / "dist"))


def native_outputs(root, layout=None):
    layout = layout or select_layout(root)
    release = layout.release_dir
    paths = [release / "friday.exe", release / "nsis/x64/installer.nsi", release / "wix/x64/main.wxs"]
    paths.extend((release / "nsis/x64").glob("*.nsh"))
    paths.extend((release / "wix/x64").glob("*.wxl"))
    for path in paths:
        layout.check_path(path)
    result = {item["name"]: item for item in
              (file_record(root, path, allow_external=layout.external) for path in sorted(set(paths)))}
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


def reject_ambient_config():
    # The CLI supplies its own child TAURI_CONFIG. An inherited merge would not
    # be represented by this wrapper's explicit, file-backed input identity.
    if os.environ.get("TAURI_CONFIG"):
        raise ValueError("Ambient TAURI_CONFIG is set; remove it before build or verification")


def load_config(path):
    raw = path.read_bytes()
    if len(raw) > MAX_CONFIG_BYTES:
        raise ValueError(f"Configuration exceeds {MAX_CONFIG_BYTES} bytes: {path}")

    def unique_keys(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError(f"Duplicate configuration key: {key}")
            result[key] = value
        return result

    value = json.loads(raw.decode("utf-8"), object_pairs_hook=unique_keys)
    if not isinstance(value, dict):
        raise ValueError(f"Configuration must be an object: {path}")
    return value


def merge_patch(target, patch):
    """Apply the same RFC 7396 merge order used by Tauri's Windows build."""
    if not isinstance(patch, dict):
        return patch
    result = dict(target) if isinstance(target, dict) else {}
    for key, value in patch.items():
        if value is None:
            result.pop(key, None)
        else:
            result[key] = merge_patch(result.get(key), value)
    return result


def acceptance_override(root, path, *, require_fresh=False):
    path = Path(path)
    if not path.is_absolute():
        path = root / path
    path = path.resolve()
    scratch = (root / "scratch").resolve()
    if path == scratch or not path.is_relative_to(scratch):
        raise ValueError("Acceptance config must be a file beneath this workspace's scratch directory")
    if path == (root / OVERRIDE_PATH).resolve():
        raise ValueError("Acceptance input must be separate from the wrapper-owned generated override")
    config = load_config(path)
    if set(config) not in ({"app"}, {"app", "build"}):
        raise ValueError("Acceptance config permits only app directories and optional empty beforeBuildCommand")
    app = config.get("app")
    if not isinstance(app, dict) or set(app) != {"appDirectoriesOverride"}:
        raise ValueError("Acceptance app config permits only appDirectoriesOverride")
    build_config = config.get("build", {"beforeBuildCommand": ""})
    if build_config != {"beforeBuildCommand": ""}:
        raise ValueError("Acceptance build config permits only beforeBuildCommand set to an empty string")
    directories = app["appDirectoriesOverride"]
    if not isinstance(directories, dict) or set(directories) != APP_DIRECTORY_KEYS:
        raise ValueError("Acceptance config requires all five app directory overrides")
    resolved = []
    for key, value in directories.items():
        if not isinstance(value, str) or not value.strip() or not Path(value).is_absolute():
            raise ValueError(f"Acceptance directory {key} must be a nonempty absolute path")
        directory = Path(value).resolve()
        if directory == path.parent or not directory.is_relative_to(path.parent):
            raise ValueError(f"Acceptance directory {key} must stay beneath the config's own directory")
        if directory.exists() and not directory.is_dir():
            raise ValueError(f"Acceptance directory {key} is not a directory")
        if require_fresh and directory.exists() and next(directory.iterdir(), None) is not None:
            raise ValueError(f"Acceptance directory {key} must be absent or empty before building")
        if any(directory == previous or directory.is_relative_to(previous)
               or previous.is_relative_to(directory) for previous in resolved):
            raise ValueError("Acceptance directories must be distinct and must not overlap")
        resolved.append(directory)
    override = {"app": app, "build": {"beforeBuildCommand": ""}}
    return path, override


def configuration_inputs(root, purpose, acceptance_config=None, *,
                         check_override=True, require_fresh=False, layout=None):
    layout = layout or select_layout(root)
    reject_ambient_config()
    base = root / "src-tauri/tauri.conf.json"
    platform = root / "src-tauri/tauri.windows.conf.json"
    # This repository uses JSON. Fail closed rather than approximate JSON5/TOML
    # semantics or add a dependency to the release-evidence script.
    for name in ("tauri.windows.conf.json5", "Tauri.windows.toml"):
        if (root / "src-tauri" / name).exists():
            raise ValueError("Build provenance supports Windows platform config in JSON only")
    inputs = [base]
    merged = load_config(base)
    if platform.exists():
        merged = merge_patch(merged, load_config(platform))
        inputs.append(platform)
    acceptance_record = None
    if purpose == "acceptance":
        if acceptance_config is None:
            raise ValueError("Acceptance build provenance requires its supplied config input")
        path, override = acceptance_override(root, acceptance_config, require_fresh=require_fresh)
        acceptance_record = file_record(root, path)
        override_bytes = (json.dumps(override, sort_keys=True, separators=(",", ":")) + "\n").encode("utf-8")
    elif purpose == "shipping" and acceptance_config is None:
        override = {"build": {"beforeBuildCommand": ""}}
        override_bytes = SHIPPING_OVERRIDE
    else:
        raise ValueError("Build purpose and acceptance config do not agree")
    override_path = layout.check_path(layout.override_path)
    if check_override and (not override_path.is_file() or override_path.read_bytes() != override_bytes):
        raise ValueError("buildConfiguration generated override changed since build capture; rebuild before packaging")
    merged = merge_patch(merged, override)
    canonical = json.dumps(merged, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    identity = {
        "target": "windows", "mergeAlgorithm": "RFC7396",
        "inputs": records(root, inputs), "acceptanceInput": acceptance_record,
        "generatedOverride": {"name": ("external:" + override_path.as_posix() if layout.external
                                      else OVERRIDE_PATH.as_posix()), "size": len(override_bytes),
                              "sha256": hashlib.sha256(override_bytes).hexdigest()},
        # This hashes merged configuration INPUTS, not all resolved Tauri defaults.
        "mergedConfigInputSha256": hashlib.sha256(canonical).hexdigest(),
    }
    return identity, merged, override_bytes


def require_configuration_equal(expected, current):
    if expected != current:
        raise ValueError("buildConfiguration changed since build capture; rebuild before packaging")


def build_invocation(layout):
    return {"frontend": ["build"],
            "native": ["tauri", "build", "--bundles", "nsis,msi", "--config",
                       str(layout.override_path), *layout.tauri_args()],
            "environment": layout.environment_overrides()}


def verify_build(root, evidence=None, *, allow_acceptance=False, target_dir=None):
    layout = select_layout(root, target_dir)
    if evidence is None:
        path = layout.check_path(layout.record_path)
        if not path.is_file():
            raise ValueError("No build provenance. Rebuild with scripts/build-windows-installers.ps1")
        evidence = json.loads(path.read_text(encoding="utf-8"))
    if evidence.get("schemaVersion") != SCHEMA_VERSION or evidence.get("status") != "built":
        raise ValueError("Build provenance is missing or incomplete; rebuild before packaging")
    if evidence.get("buildLayout") != layout.identity():
        raise ValueError("Build layout differs from caller selection; rebuild with the selected --target-dir")
    if evidence.get("buildInvocation") != build_invocation(layout):
        raise ValueError("Build invocation differs from selected layout; rebuild before packaging")
    purpose = evidence.get("buildPurpose")
    if purpose not in {"shipping", "acceptance"} or evidence.get("distributionEligible") is not (purpose == "shipping"):
        raise ValueError("Build provenance has an invalid purpose or shipping eligibility")
    if purpose == "acceptance" and not allow_acceptance:
        raise ValueError("Acceptance build is not eligible for shipping branding or release; run a normal shipping rebuild")
    expected = evidence.get("buildConfiguration")
    if not isinstance(expected, dict):
        raise ValueError("Build provenance lacks its configuration identity; rebuild before packaging")
    acceptance_input = expected.get("acceptanceInput")
    acceptance_config = None
    if acceptance_input is not None:
        if not isinstance(acceptance_input, dict) or not isinstance(acceptance_input.get("name"), str):
            raise ValueError("Build provenance has an invalid acceptance config record")
        acceptance_config = root / acceptance_input["name"]
    current, merged, _ = configuration_inputs(root, purpose, acceptance_config, layout=layout)
    require_configuration_equal(expected, current)
    for key, current in (("source", source_inputs(root)), ("resources", resource_inputs(root, merged)),
                         ("frontend", frontend_inputs(root)), ("nativeOutputs", native_outputs(root, layout))):
        require_equal(evidence.get(key, []), current, key)
    return evidence


def verify_prepared_manifest(evidence, manifest_path):
    """Require a prepared release to embed the exact checked build record."""
    manifest = json.loads(Path(manifest_path).read_text(encoding="utf-8"))
    if not isinstance(manifest, dict):
        raise ValueError("Prepared release manifest must be an object")
    verification = manifest.get("verification")
    embedded = verification.get("buildProvenance") if isinstance(verification, dict) else None
    if embedded != evidence:
        raise ValueError("Prepared release provenance differs from the current verified build record")


def write_evidence(path, evidence, layout=None):
    if layout is not None:
        layout.check_path(path)
        layout.check_path(path.with_suffix(".tmp"))
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(evidence, indent=2) + "\n", encoding="utf-8")
    temporary.replace(path)


def build(root, acceptance_config=None, *, target_dir=None):
    layout = select_layout(root, target_dir)
    record_path = layout.check_path(layout.record_path)
    purpose = "acceptance" if acceptance_config is not None else "shipping"
    # A failed or rejected new build must invalidate earlier shipping evidence.
    write_evidence(record_path, {"schemaVersion": SCHEMA_VERSION, "status": "building",
                                 "buildLayout": layout.identity(),
                                 "buildPurpose": purpose, "distributionEligible": False}, layout)
    configuration, merged, override_bytes = configuration_inputs(
        root, purpose, acceptance_config, check_override=False, require_fresh=True, layout=layout)
    source, resources = source_inputs(root), resource_inputs(root, merged)
    pnpm = shutil.which("pnpm.cmd" if os.name == "nt" else "pnpm")
    if pnpm is None:
        raise ValueError("pnpm is required to build FRIDAY")
    child_options = {}
    if layout.external:
        layout.check_path(layout.temp_dir).mkdir(parents=True, exist_ok=True)
        child_options["env"] = layout.environment()
    invocation = build_invocation(layout)
    subprocess.run([pnpm, *invocation["frontend"]], cwd=root, check=True, **child_options)
    require_equal(source, source_inputs(root), "source")
    current, current_merged, _ = configuration_inputs(root, purpose, acceptance_config, check_override=False, layout=layout)
    require_configuration_equal(configuration, current)
    require_equal(resources, resource_inputs(root, current_merged), "resources")
    frontend = frontend_inputs(root)
    override = layout.check_path(layout.override_path)
    override.parent.mkdir(parents=True, exist_ok=True)
    # Preserve the exact no-flag shipping bytes and build command. The frontend
    # must not regenerate between capture and Rust's embedding step.
    override.write_bytes(override_bytes)
    current, _, _ = configuration_inputs(root, purpose, acceptance_config, layout=layout)
    require_configuration_equal(configuration, current)
    subprocess.run([pnpm, *invocation["native"]], cwd=root, check=True, **child_options)
    evidence = {"schemaVersion": SCHEMA_VERSION, "status": "built",
                "buildLayout": layout.identity(), "buildInvocation": invocation,
                "buildPurpose": purpose, "distributionEligible": purpose == "shipping",
                "buildConfiguration": configuration,
                "builtAtUtc": datetime.now(timezone.utc).isoformat(),
                "source": source, "resources": resources, "frontend": frontend,
                "nativeOutputs": native_outputs(root, layout)}
    verify_build(root, evidence, allow_acceptance=purpose == "acceptance", target_dir=target_dir)
    write_evidence(layout.check_path(record_path), evidence, layout)
    label = "internal acceptance (not shipping)" if purpose == "acceptance" else "shipping"
    print(f"Recorded verified {label} build inputs in {record_path}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("build", "verify"))
    parser.add_argument("--target-dir", type=Path, help="explicit dedicated external native build directory")
    parser.add_argument("--acceptance-config", type=Path,
                        help="build only: scoped fresh app-directory override for internal acceptance")
    parser.add_argument("--allow-acceptance", action="store_true",
                        help="verify only: explicitly allow a non-shipping acceptance build record")
    parser.add_argument("--prepared-manifest", type=Path,
                        help="verify only: require this release manifest to embed the checked build record")
    args = parser.parse_args()
    selection = {"target_dir": args.target_dir} if args.target_dir is not None else {}
    if args.command == "build":
        if args.allow_acceptance or args.prepared_manifest is not None:
            parser.error("--allow-acceptance and --prepared-manifest are valid only with verify")
        build(ROOT, args.acceptance_config, **selection)
    else:
        if args.acceptance_config is not None:
            parser.error("--acceptance-config is valid only with build")
        evidence = verify_build(ROOT, allow_acceptance=args.allow_acceptance, **selection)
        if args.prepared_manifest is not None:
            verify_prepared_manifest(evidence, args.prepared_manifest)
        label = "internal acceptance (not shipping)" if evidence["buildPurpose"] == "acceptance" else "shipping"
        print(f"Current inputs and native payload match the {label} build record.")


if __name__ == "__main__":
    main()
