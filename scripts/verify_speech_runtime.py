"""Silent relocated speech check. No microphone, audio playback, or downloads."""
import argparse
import io
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import time
import urllib.error
import urllib.request
import uuid
import wave

from prepare_speech_runtime import ROOT, verify


def run(bundle, output):
    manifest = verify(bundle)
    if output.exists():
        raise ValueError("Choose a new verification output directory")
    output.mkdir(parents=True)
    relocated = output / "relocated speech"
    shutil.copytree(bundle, relocated)
    scripts = output / "scripts"
    scripts.mkdir()
    for name, source in (("piper_server.py", ROOT / "scripts/piper_server.py"), ("stt_daemon.py", ROOT / "core/stt_daemon.py")):
        shutil.copyfile(source, scripts / name)
    empty = output / "empty-profile"
    empty.mkdir()
    environment = {**os.environ, "USERPROFILE": str(empty), "HOME": str(empty),
                   "LOCALAPPDATA": str(empty), "APPDATA": str(empty),
                   "PYTHONHOME": str(empty / "invalid"), "PYTHONPATH": str(empty / "invalid"),
                   "PATH": str(Path(os.environ["SystemRoot"]) / "System32"),
                   "NEEDLE_TELEMETRY": "0", "HF_HUB_OFFLINE": "1",
                   "NEEDLE3_LIB_PATH": str(relocated / "whistle/libneedle.dll"),
                   "NEEDLE_WHISTLE_WEIGHTS": str(relocated / "whistle/whistle.cact"),
                   "FRIDAY_PIPER_MODELS": str(relocated / "models/piper"),
                   "FRIDAY_PIPER_INSTANCE": str(uuid.uuid4())}
    python = relocated / "python/python.exe"
    flags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
    # Verify imports before starting a service; no installed user packages qualify.
    imports = subprocess.run([str(python), "-B", "-c",
        "import sys,importlib.util; sys.path.insert(0, sys.argv[1]); "
        "import piper_server; import numpy,sounddevice,piper,needle; "
        "assert sys.flags.isolated; assert importlib.util.find_spec('huggingface_hub') is None; "
        "assert importlib.util.find_spec('pip') is None; print(sys.path)", str(scripts)],
        cwd=empty, env=environment, capture_output=True, text=True, timeout=30, check=True, creationflags=flags)
    with socket.socket() as reservation:
        reservation.bind(("127.0.0.1", 0))
        port = reservation.getsockname()[1]
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    health_url = f"http://127.0.0.1:{port}/v1/health"
    with (output / "piper.log").open("wb") as log:
        process = subprocess.Popen([str(python), "-B", "-u", str(scripts / "piper_server.py"), str(port), "--parent-stdin"],
            cwd=empty, env=environment, stdin=subprocess.PIPE, stdout=log, stderr=log, creationflags=flags)
        try:
            started = time.perf_counter()
            deadline = started + 30
            health = None
            while time.perf_counter() < deadline:
                if process.poll() is not None:
                    raise RuntimeError("Relocated Piper exited before readiness; inspect piper.log")
                try:
                    with opener.open(health_url, timeout=0.5) as response:
                        health = json.load(response)
                    break
                except (OSError, urllib.error.URLError):
                    time.sleep(0.15)
            if not health or health.get("instance") != environment["FRIDAY_PIPER_INSTANCE"] or health.get("pid") != process.pid or health.get("engine") != "piper-tts":
                raise RuntimeError("Relocated service failed its instance health check")
            startup_ms = (time.perf_counter() - started) * 1000
            inspection = f"(Get-Process -Id {process.pid} -ErrorAction Stop).Modules | Where-Object {{ $_.ModuleName -in @('msvcp140.dll','msvcp140_1.dll','vcruntime140.dll','vcruntime140_1.dll') }} | Select-Object ModuleName,FileName | ConvertTo-Json"
            powershell = Path(os.environ["SystemRoot"]) / "System32/WindowsPowerShell/v1.0/powershell.exe"
            modules = json.loads(subprocess.run([str(powershell), "-NoProfile", "-Command", inspection],
                capture_output=True, text=True, timeout=15, check=True, creationflags=flags).stdout)
            if len(modules) != 4 or any(not Path(module["FileName"]).resolve().is_relative_to(relocated) for module in modules):
                raise RuntimeError("Piper loaded C++ runtime DLLs outside its private bundle")
            payload = json.dumps({"input": "Friday is ready for a local speech check.", "voice": "alba"}).encode()
            request = urllib.request.Request(f"http://127.0.0.1:{port}/v1/audio/speech", data=payload, headers={"Content-Type": "application/json"})
            with opener.open(request, timeout=30) as response:
                audio = response.read()
            # Convert the generated 22.05kHz voice to the adapter's PCM16 16kHz
            # fixture with NumPy inside the relocated runtime, not a host SDK.
            (output / "piper.wav").write_bytes(audio)
            with wave.open(io.BytesIO(audio)) as wav:
                if wav.getnchannels() != 1 or wav.getsampwidth() != 2 or wav.getnframes() == 0:
                    raise RuntimeError("Piper returned invalid PCM audio")
            convert = "import sys,wave,numpy as n; w=wave.open(sys.argv[1]); r=w.getframerate(); a=n.frombuffer(w.readframes(w.getnframes()),dtype='<i2'); w.close(); b=n.interp(n.arange(int(len(a)*16000/r))*r/16000,n.arange(len(a)),a).astype('<i2'); o=wave.open(sys.argv[2],'wb'); o.setparams((1,2,16000,0,'NONE','not compressed')); o.writeframes(b.tobytes()); o.close()"
            subprocess.run([str(python), "-B", "-c", convert, str(output / "piper.wav"), str(output / "fixture.wav")], cwd=empty, env=environment, timeout=30, check=True, creationflags=flags)
            result = subprocess.run([str(python), "-B", "-u", str(scripts / "stt_daemon.py"), "--fixture", str(output / "fixture.wav")],
                cwd=empty, env=environment, capture_output=True, text=True, encoding="utf-8", timeout=30, check=True, creationflags=flags)
            event = next(json.loads(line) for line in result.stdout.splitlines() if json.loads(line).get("type") == "fixture")
            if event["text"].strip().lower().rstrip(".") != "friday is ready for a local speech check":
                raise RuntimeError(f"Unexpected fixture transcript: {event['text']}")
            process.stdin.close()
            if process.wait(timeout=5) != 0:
                raise RuntimeError("Piper did not exit cleanly when its parent pipe closed")
            verify(relocated)
            report = {"passed": True, "evidence": "synthetic-no-hardware", "pythonVersion": manifest["pythonVersion"],
                      "startup_ms": startup_ms, "recognition": event, "parent_pipe_shutdown": True,
                      "private_cpp_runtime_modules": modules,
                      "isolated_module_paths": imports.stdout.strip(), "bundle_files": len(manifest["files"])}
            (output / "report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
            print(json.dumps(report, indent=2))
        finally:
            if process.poll() is None:
                process.kill(); process.wait(timeout=5)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bundle", type=Path, default=ROOT / "resources/speech")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    run(args.bundle.resolve(), args.output.resolve())
