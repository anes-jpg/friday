"""Kaggle-only isolated training environment; reuse installed Torch packages.

No global pip install and no system-site-packages. Only Torch's declared active
dependency closure is linked; Gradio, Diffusers and TensorFlow are not exposed.
"""
import importlib.metadata as metadata
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import venv

TRAINING_PINS = {"transformers": "4.57.6", "peft": "0.18.0", "accelerate": "1.12.0", "safetensors": "0.7.0"}


def normalize_name(name):
    return re.sub(r"[-_.]+", "-", name).lower()


def torch_foundation(distribution=metadata.distribution):
    try:
        from packaging.requirements import Requirement
    except ImportError:
        from pip._vendor.packaging.requirements import Requirement
    pending, found = [("torch", set())], {}
    while pending:
        name, extras = pending.pop()
        name = normalize_name(name)
        if name in {"pip", "setuptools", "wheel"}:
            continue  # Keep venv's bootstrap tools; pip can satisfy build helpers locally.
        if name in found:
            continue
        dist = distribution(name)
        found[name] = dist
        for text in dist.requires or []:
            requirement = Requirement(text)
            if requirement.marker and not any(requirement.marker.evaluate({"extra": extra}) for extra in extras | {""}):
                continue
            if normalize_name(requirement.name) in {"pip", "setuptools", "wheel"}:
                continue
            dependency = distribution(requirement.name)
            if requirement.specifier and not requirement.specifier.contains(dependency.version, prereleases=True):
                raise RuntimeError("Kaggle Torch's installed dependency is incompatible: " + str(requirement) + ". Use a fresh GPU image.")
            pending.append((requirement.name, set(requirement.extras)))
    forbidden = {"transformers", "peft", "accelerate", "safetensors", "huggingface-hub", "gradio", "gradio-client", "diffusers", "tensorflow"}
    if forbidden & found.keys():
        raise RuntimeError("Unexpected model/UI package in Torch's dependency closure. Refuse a mixed environment.")
    return found


def borrowed_roots(distributions):
    roots = {}
    for dist in distributions.values():
        if dist.files is None:
            raise RuntimeError("Installed Torch dependency has no file inventory.")
        for entry in dist.files:
            parts = Path(str(entry)).parts
            if not parts or parts[0] in {".", "..", "bin", "__pycache__"} or Path(str(entry)).is_absolute():
                continue
            name = parts[0]
            source = Path(dist.locate_file(name)).resolve()
            if not source.exists():
                continue
            if name in roots and roots[name] != source:
                raise RuntimeError("Conflicting installed Torch package roots: " + name)
            roots[name] = source
    if not any(name.startswith("torch-") and name.endswith(".dist-info") for name in roots) or "torch" not in roots:
        raise RuntimeError("Could not identify the installed Torch package and metadata.")
    return roots


def isolated_child_environment():
    child = os.environ.copy()
    child.pop("PYTHONPATH", None)
    child.pop("PYTHONHOME", None)
    child.update({"CUDA_VISIBLE_DEVICES": "0", "USE_TF": "0", "USE_FLAX": "0", "TOKENIZERS_PARALLELISM": "false", "HF_HUB_DISABLE_TELEMETRY": "1", "DO_NOT_TRACK": "1", "WANDB_DISABLED": "true", "PYTHONNOUSERSITE": "1", "PYTHONDONTWRITEBYTECODE": "1"})
    return child


def validate_cuda_runtime(info, label, expected_version=None):
    version = str(info.get("torch", "unknown"))
    recovery = "Save/download existing outputs before restarting. In Kaggle Session options, select a GPU accelerator (for example T4x2), then start a GPU session and rerun setup. If a GPU is already selected, use a fresh consistent GPU runtime; do not blindly reinstall global Torch."
    if not info.get("cudaBuilt") or info.get("cudaBuild") is None:
        raise RuntimeError(label + " imported CPU-only PyTorch " + version + ". " + recovery + " Details: " + repr(info))
    if not info.get("cuda"):
        raise RuntimeError(label + " has CUDA-enabled PyTorch " + version + " but no usable CUDA GPU. Check accelerator/driver/device visibility. " + recovery + " Details: " + repr(info))
    if expected_version is not None and version != expected_version:
        raise RuntimeError(label + " Torch version mismatch: imported " + version + ", expected " + expected_version + ". Keep the existing runtime and select a fresh owned ENV_DIR after checking the host GPU session. Details: " + repr(info))
    if info.get("cudaOperation") is False:
        raise RuntimeError(label + " CUDA operation failed: " + str(info.get("cudaError", "unknown error")) + ". " + recovery)
    return info


def probe_cuda_runtime(python, label):
    source = '''import json, torch
info = {"torch":torch.__version__, "torchFile":torch.__file__, "cudaBuilt":torch.backends.cuda.is_built(), "cudaBuild":torch.version.cuda, "cuda":torch.cuda.is_available(), "deviceCount":torch.cuda.device_count()}
if info["cuda"]:
    try:
        torch.ones(1, device="cuda:0").sum().item()
        info.update(cudaOperation=True, deviceName=torch.cuda.get_device_name(0))
    except Exception as error:
        info.update(cudaOperation=False, cudaError=str(error))
print(json.dumps(info))
'''
    try:
        result = subprocess.run([str(python), "-I", "-c", source], env=isolated_child_environment(), capture_output=True, text=True, timeout=90)
    except subprocess.TimeoutExpired as error:
        raise RuntimeError(label + " Torch/CUDA preflight exceeded90seconds; no model was loaded. Inspect the GPU runtime before retrying setup.") from error
    if result.stderr:
        print(result.stderr, file=sys.stderr, end="")
    if result.returncode:
        raise RuntimeError(label + " Torch/CUDA preflight failed (exit " + str(result.returncode) + "):\n" + (result.stdout + result.stderr)[-12000:])
    try:
        info = json.loads(result.stdout)
    except json.JSONDecodeError as error:
        raise RuntimeError(label + " returned invalid Torch/CUDA probe output:\n" + result.stdout[-12000:]) from error
    print("[setup] " + label + " preflight: " + json.dumps(info))
    return validate_cuda_runtime(info, label)


def prepare_virtual_environment(root):
    """Create an owned runtime. The caller validates its marker and location."""
    root = Path(root).resolve()
    python = root / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    # A failed ensurepip leaves python behind. Recomplete the owned venv on
    # every retry, without clearing its files or invoking ensurepip at all.
    venv.EnvBuilder(system_site_packages=False, clear=False, with_pip=False, symlinks=os.name != "nt").create(root)
    child = isolated_child_environment()
    identity = json.loads(subprocess.check_output([str(python), "-I", "-c", "import json, sys, sysconfig; print(json.dumps({'prefix':sys.prefix,'base':sys.base_prefix,'site':sysconfig.get_path('purelib')}))"], env=child, text=True))
    if Path(identity["prefix"]).resolve() != root or Path(identity["base"]).resolve() == root or not Path(identity["site"]).resolve().is_relative_to(root):
        raise RuntimeError("Refuse pip bootstrap: the Python interpreter is not confined to the owned venv.")
    probe = subprocess.run([str(python), "-I", "-m", "pip", "--version"], env=child, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    if probe.returncode:
        host_pip = metadata.version("pip")
        version = re.match(r"^(\d+)\.(\d+)", host_pip)
        if not version or tuple(map(int, version.groups())) < (22, 3):
            raise RuntimeError("Kaggle's host pip must be at least22.3 to bootstrap a pip-less venv. No global package was changed.")
        # pip --python explicitly supports targets without their own pip.
        # Seed the host's exact pip version into the target, not into the kernel.
        command = [sys.executable, "-I", "-m", "pip", "--python", str(python), "install", "--disable-pip-version-check", "--no-deps", "pip==" + host_pip]
        result = subprocess.run(command, env=child, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        output = result.stdout or ""
        (root / "pip-bootstrap.log").write_text(output, encoding="utf-8")
        if result.returncode:
            raise RuntimeError("Pip bootstrap into the isolated runtime failed (exit " + str(result.returncode) + "). Details in " + str(root / "pip-bootstrap.log") + ":\n" + output[-12000:])
        print(output, end="")
        verified = subprocess.run([str(python), "-I", "-m", "pip", "--version"], env=child, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        if verified.returncode:
            raise RuntimeError("The target pip bootstrap finished but pip is not usable:\n" + (verified.stdout or "")[-12000:])
    return python


def prepare_training_environment(root):
    if os.name != "posix" or not Path("/kaggle/working").is_dir():
        raise RuntimeError("Run this setup in a Kaggle Linux notebook, not on the laptop.")
    root = Path(root).resolve()
    temporary_root = (Path(tempfile.gettempdir()) / "friday-logo-runtime").resolve()
    if not root.is_relative_to(Path("/kaggle/working").resolve()) and not root.is_relative_to(temporary_root):
        raise RuntimeError("Use the owned temporary runtime folder or a folder inside /kaggle/working.")
    print("[setup] Checking host Torch/CUDA before creating the runtime or installing model packages…")
    host = probe_cuda_runtime(sys.executable, "Kaggle host")
    distributions = torch_foundation()
    validate_cuda_runtime(host, "Kaggle host", expected_version=distributions["torch"].version)
    roots = borrowed_roots(distributions)
    recipe = {"version": 2, "python": sys.version.split()[0], "baseExecutable": str(Path(sys.executable).resolve()), "borrowed": {name: dist.version for name, dist in sorted(distributions.items())}, "pins": TRAINING_PINS}
    marker = root / "friday-owned-environment.json"
    if root.exists():
        if not marker.is_file() or json.loads(marker.read_text()) != recipe:
            raise RuntimeError("Keep the existing environment. Select a new ENV_DIR or start a fresh Kaggle session.")
    else:
        root.mkdir(parents=True, exist_ok=False)
        marker.write_text(json.dumps(recipe, indent=2))
    (root / "host-gpu-preflight.json").write_text(json.dumps(host, indent=2), encoding="utf-8")
    python = prepare_virtual_environment(root)
    child = isolated_child_environment()
    site = Path(subprocess.check_output([str(python), "-I", "-c", "import sysconfig; print(sysconfig.get_path('purelib'))"], env=child, text=True).strip())
    if not site.resolve().is_relative_to(root):
        raise RuntimeError("The venv package path escaped the owned environment.")
    for name, source in roots.items():
        target = site / name
        if target.is_symlink():
            if target.resolve() != source:
                raise RuntimeError("A borrowed package points at a different installation: " + name)
        elif target.exists():
            raise RuntimeError("Refuse to overwrite a local environment package: " + name)
        else:
            target.symlink_to(source, target_is_directory=source.is_dir())
    constraints = root / "borrowed-constraints.txt"
    constraints.write_text("".join(name + "==" + dist.version + "\n" for name, dist in sorted(distributions.items())))
    report = root / "dependency-install.json"
    subprocess.run([str(python), "-I", "-m", "pip", "install", "--disable-pip-version-check", "--constraint", str(constraints), "--report", str(report), *[name + "==" + version for name, version in TRAINING_PINS.items()]], env=child, check=True)
    # Check only this environment, not the notebook image's unrelated packages.
    subprocess.run([str(python), "-I", "-m", "pip", "check"], env=child, check=True)
    probe = "import importlib.metadata as m, importlib.util, json, torch; import transformers, peft, accelerate, safetensors; print(json.dumps({'torch':torch.__version__,'torchFile':torch.__file__,'cudaBuilt':torch.backends.cuda.is_built(),'cudaBuild':torch.version.cuda,'cuda':torch.cuda.is_available(),'packages':{n:m.version(n) for n in ['transformers','peft','accelerate','safetensors']},'unrelatedVisible': [n for n in ['gradio','diffusers','tensorflow'] if importlib.util.find_spec(n) is not None]}))"
    result = json.loads(subprocess.check_output([str(python), "-I", "-c", probe], env=child, text=True))
    validate_cuda_runtime(result, "Isolated runtime", expected_version=host["torch"])
    if result["packages"] != TRAINING_PINS or result["unrelatedVisible"]:
        raise RuntimeError("Isolated runtime validation failed: " + repr(result))
    (root / "ready.json").write_text(json.dumps(result, indent=2))
    print("Isolated model packages ready; Kaggle's global packages unchanged.")
    print(json.dumps(result, indent=2))
    return python, report
