"""Assemble/verify a private offline Windows speech runtime. Never downloads.

Run prepare with a full Python installation containing the locked packages.
The output must not exist. Package RECORDs and model inputs are verified before
the staged directory is published; source installations are only read.
"""
import argparse
import base64
import hashlib
import importlib.metadata as metadata
import json
import os
from pathlib import Path, PurePosixPath
import shutil
import struct
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
LOCK = Path(__file__).with_name("speech-runtime-lock.json")
IGNORED_STDLIB = {"site-packages", "__pycache__", "test", "tests", "idlelib", "tkinter", "turtledemo", "ensurepip"}
ROOT_PACKAGES = ("cactus-needle", "numpy", "sounddevice", "piper-tts", "onnxruntime")


def digest(path):
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def safe_file(root, name):
    relative = PurePosixPath(name)
    if not name or "\\" in name or ":" in name or relative.is_absolute() or ".." in relative.parts:
        raise ValueError(f"Invalid speech bundle path: {name}")
    target = root / relative
    if not target.resolve().is_relative_to(root.resolve()) or target.is_symlink():
        raise ValueError(f"Speech bundle path escapes its root: {name}")
    return target


def inventory(root):
    result = []
    for path in sorted(root.rglob("*")):
        if path.is_symlink():
            raise ValueError(f"Speech bundle cannot contain links: {path}")
        if path.is_file() and path != root / "manifest.json":
            name = path.relative_to(root).as_posix()
            safe_file(root, name)
            result.append({"name": name, "size": path.stat().st_size, "sha256": digest(path)})
    return result


def verify(root, lock_path=LOCK):
    root = root.resolve()
    manifest = json.loads((root / "manifest.json").read_text(encoding="utf-8"))
    lock = json.loads(lock_path.read_text(encoding="utf-8"))
    if manifest.get("schemaVersion") != 1 or manifest.get("lockSha256") != digest(lock_path):
        raise ValueError("Speech runtime lock changed or manifest is invalid; prepare a fresh bundle")
    for item in manifest["files"]:
        safe_file(root, item["name"])
    if manifest["files"] != inventory(root):
        raise ValueError("Speech bundle files changed, are missing, or include unexpected files; prepare a fresh bundle")
    for name, expected in lock["assets"].items():
        if digest(safe_file(root, name)) != expected:
            raise ValueError(f"Speech model does not match the lock: {name}")
    for name, expected in lock.get("vcRuntime", {}).items():
        if digest(safe_file(root, "python/" + name)) != expected:
            raise ValueError(f"Speech C++ runtime does not match the lock: {name}")
    if manifest["packages"] != lock["packages"] or manifest["pythonAbi"] != lock["pythonAbi"]:
        raise ValueError("Speech dependency versions differ from the lock")
    return manifest


def copy_file(source, destination):
    if not source.is_file() or source.is_symlink():
        raise ValueError(f"Required speech input is missing or linked: {source}")
    destination.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(source, destination)


def copy_packages(destination, lock):
    # Build-time only; packaging is already required by onnxruntime and locked.
    from packaging.requirements import Requirement
    from packaging.utils import canonicalize_name
    queue, found = list(ROOT_PACKAGES), {}
    pins = {canonicalize_name(name): version for name, version in lock["packages"].items()}
    while queue:
        name = canonicalize_name(queue.pop())
        if name in found:
            continue
        dist = metadata.distribution(name)
        if pins.get(name) != dist.version:
            raise ValueError(f"Expected {name}=={pins.get(name)}, found {dist.version}")
        found[name] = dist
        for raw in dist.requires or []:
            requirement = Requirement(raw)
            # Needle imports Hub only inside download helpers. Managed speech
            # supplies every asset explicitly and intentionally cannot fetch.
            if canonicalize_name(requirement.name) in lock["offlineExclusions"]:
                continue
            if requirement.marker is None or requirement.marker.evaluate({"extra": ""}):
                version = metadata.version(requirement.name)
                if requirement.specifier and version not in requirement.specifier:
                    raise ValueError(f"Unsatisfied speech dependency: {raw}")
                queue.append(requirement.name)
    if set(found) != set(pins):
        raise ValueError("Speech lock must contain exactly the runtime dependency closure")
    for name, dist in sorted(found.items()):
        site = Path(dist.locate_file("")).resolve()
        if not dist.files:
            raise ValueError(f"No installed RECORD for {name}")
        for entry in dist.files:
            # Entry point launchers are unused; pip itself is never bundled.
            if ".." in entry.parts or entry.suffix == ".pyc" or "__pycache__" in entry.parts:
                continue
            source = safe_file(site, entry.as_posix())
            if entry.hash:
                if entry.hash.mode != "sha256":
                    raise ValueError(f"Unsupported RECORD hash in {name}: {entry}")
                actual = base64.urlsafe_b64encode(bytes.fromhex(digest(source))).decode().rstrip("=")
                if actual != entry.hash.value:
                    raise ValueError(f"Installed package differs from RECORD: {name}/{entry}")
            elif entry.name not in {"RECORD", "INSTALLER", "REQUESTED", "direct_url.json"}:
                raise ValueError(f"Unhashed package input: {name}/{entry}")
            copy_file(source, safe_file(destination, entry.as_posix()))


def prepare(output, whistle, needle_library, piper_models, lock_path=LOCK, vc_runtime=None, vc_redist_notice=None):
    lock = json.loads(lock_path.read_text(encoding="utf-8"))
    if os.name != "nt" or struct.calcsize("P") != 8:
        raise ValueError("Prepare the speech bundle using 64-bit Windows CPython")
    abi = f"{sys.version_info.major}.{sys.version_info.minor}"
    if abi != lock["pythonAbi"]:
        raise ValueError(f"Speech lock requires Python {lock['pythonAbi']}; found {abi}")
    output = output.resolve()
    if output.exists():
        raise ValueError("Speech output already exists; verify it or choose a new output directory")
    if vc_runtime is None or vc_redist_notice is None:
        raise ValueError("A local x64 Visual C++ redistributable directory and its Redist.txt are required")
    output.parent.mkdir(parents=True, exist_ok=True)
    # The temporary root is newly created within this explicit output parent.
    with tempfile.TemporaryDirectory(prefix=".speech-build-", dir=output.parent) as temporary:
        stage = Path(temporary) / "speech"
        python = stage / "python"
        source = Path(sys.base_prefix).resolve()
        for name in ("python.exe", "python3.dll", f"python{abi.replace('.', '')}.dll", "LICENSE.txt"):
            copy_file(source / name, python / name)
        for name, expected in lock["vcRuntime"].items():
            path = vc_redist_notice if name == "VC-REDIST.txt" else vc_runtime / name
            if digest(path) != expected:
                raise ValueError(f"C++ runtime differs from the lock: {name}")
            copy_file(path, python / name)
        for folder in ("Lib", "DLLs"):
            for path in (source / folder).rglob("*"):
                relative = path.relative_to(source / folder)
                if path.is_file() and not (set(relative.parts) & IGNORED_STDLIB) and path.suffix not in {".pyc", ".pyo"}:
                    copy_file(path, python / folder / relative)
        copy_packages(python / "Lib/site-packages", lock)
        (python / f"python{abi.replace('.', '')}._pth").write_text(".\nDLLs\nLib\nLib/site-packages\n", encoding="utf-8")
        inputs = {"whistle/whistle.cact": whistle, "whistle/libneedle.dll": needle_library}
        for name in lock["assets"]:
            if name.startswith("models/piper/"):
                inputs[name] = piper_models / PurePosixPath(name).name
        for name, path in inputs.items():
            if digest(path) != lock["assets"][name]:
                raise ValueError(f"Speech asset differs from the lock: {name}")
            copy_file(path, safe_file(stage, name))
        manifest = {"schemaVersion": 1, "provenance": "local-installed-inputs",
                    "pythonVersion": sys.version.split()[0], "pythonAbi": abi,
                    "lockSha256": digest(lock_path), "packages": lock["packages"], "files": inventory(stage)}
        (stage / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
        verify(stage, lock_path)
        stage.rename(output)
    return manifest


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("prepare", "verify"))
    parser.add_argument("--output", type=Path, default=ROOT / "resources/speech")
    parser.add_argument("--whistle", type=Path)
    parser.add_argument("--needle-library", type=Path)
    parser.add_argument("--piper-models", type=Path, default=ROOT / "models/piper")
    parser.add_argument("--vc-runtime", type=Path, help="Existing x64 Microsoft.VC*.CRT redistributable directory")
    parser.add_argument("--vc-redist-notice", type=Path, help="Visual Studio's existing Licenses/1033/Redist.txt")
    args = parser.parse_args()
    if args.command == "prepare":
        if args.whistle is None or args.needle_library is None:
            parser.error("prepare requires --whistle and --needle-library with existing local files")
        manifest = prepare(args.output, args.whistle, args.needle_library, args.piper_models,
                           vc_runtime=args.vc_runtime, vc_redist_notice=args.vc_redist_notice)
    else:
        manifest = verify(args.output)
    print(f"Verified {len(manifest['files'])} files; Python {manifest['pythonVersion']}; {len(manifest['packages'])} pinned speech packages")


if __name__ == "__main__":
    main()
