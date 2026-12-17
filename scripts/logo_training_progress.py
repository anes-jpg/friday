"""Read-only progress for the notebook worker; liveness is not training proof."""
import csv
import json
import shutil
import subprocess
import threading
import time


def gpu_snapshot():
    executable = shutil.which("nvidia-smi")
    if not executable:
        return {"available": False, "reason": "nvidia-smi is unavailable"}
    columns = ["index", "name", "utilization.gpu", "memory.used", "memory.total"]
    try:
        result = subprocess.run([executable, "--query-gpu=" + ",".join(columns), "--format=csv,noheader,nounits"], capture_output=True, text=True, timeout=2)
    except (OSError, subprocess.TimeoutExpired) as error:
        return {"available": False, "reason": str(error)}
    if result.returncode:
        return {"available": False, "reason": (result.stderr or result.stdout or "GPU query failed")[-2000:]}
    rows = list(csv.reader(result.stdout.strip().splitlines()))
    if not rows or any(len(row) != len(columns) for row in rows):
        return {"available": False, "reason": "GPU query returned an unexpected format"}
    return {"available": True, "units": {"utilization.gpu": "percent", "memory.used": "MiB", "memory.total": "MiB"}, "devices": [dict(zip(columns, (value.strip() for value in row))) for row in rows]}


class GenerationProgress:
    """A logits-processor callable that returns the exact input scores."""
    def __init__(self, label, input_tokens, limit, interval=10, emit=print, clock=time.monotonic):
        self.label, self.input_tokens, self.limit = label, input_tokens, limit
        self.interval, self.emit, self.clock = interval, emit, clock
        self.started = self.last_report = clock()

    def __call__(self, input_ids, scores):
        now = self.clock()
        if now - self.last_report >= self.interval:
            tokens = max(0, input_ids.shape[-1] - self.input_tokens)
            self.emit(f"[tokens] {self.label}: {tokens}/{self.limit} generated; elapsed {now - self.started:.1f}s")
            self.last_report = now
        return scores

    def finish(self, tokens):
        self.emit(f"[tokens] {self.label}: finished with {tokens} tokens in {self.clock() - self.started:.1f}s")


class WorkerHeartbeat:
    """Observe one owned process. Never signal it or infer optimizer progress."""
    def __init__(self, process, status_file, interval=30, emit=print, telemetry=gpu_snapshot):
        self.process, self.status_file = process, status_file
        self.interval, self.emit, self.telemetry = interval, emit, telemetry
        self._stop, self._lock = threading.Event(), threading.Lock()
        self.started = self.last_output = time.monotonic()
        self.last_line, self._last_snapshot = "No worker output received yet", None
        self._thread = threading.Thread(target=self._observe, name="friday-logo-status", daemon=True)

    @property
    def is_running(self):
        return self._thread.is_alive()

    def note(self, line):
        with self._lock:
            self.last_output, self.last_line = time.monotonic(), line.strip()[-350:]

    def _save(self, snapshot):
        temporary = self.status_file.with_suffix(".tmp")
        temporary.write_text(json.dumps(snapshot, indent=2), encoding="utf-8")
        temporary.replace(self.status_file)
        self._last_snapshot = snapshot

    def _observe(self):
        while not self._stop.wait(self.interval):
            exit_code = self.process.poll()
            if exit_code is not None:
                break
            try:
                now = time.monotonic()
                with self._lock:
                    quiet, last_line = now - self.last_output, self.last_line
                snapshot = {"pid": self.process.pid, "observedAt": time.time(), "workerRunning": True, "monitoringActive": True, "trainingProgressVerified": False, "elapsedSeconds": now - self.started, "quietSeconds": quiet, "lastWorkerLine": last_line, "gpu": self.telemetry()}
                self._save(snapshot)
                self.emit(f"[monitor] Worker {self.process.pid} alive; no new log for {quiet:.0f}s. Liveness alone does not prove training progress. GPU: {json.dumps(snapshot['gpu'])}")
            except Exception as error:
                self.emit("[monitor] Status unavailable: " + str(error))

    def __enter__(self):
        self._thread.start()
        return self

    def __exit__(self, exc_type, exc_value, traceback):
        self._stop.set()
        self._thread.join(timeout=3)
        if self._thread.is_alive():
            self.emit("[monitor] Stop requested; the status sampler has not exited yet.")
            return
        exit_code = self.process.poll()
        snapshot = dict(self._last_snapshot or {"pid": self.process.pid, "trainingProgressVerified": False})
        snapshot.update(monitoringActive=False, workerRunning=exit_code is None, exitCode=exit_code, monitoringStoppedAt=time.time())
        try:
            self._save(snapshot)
        except OSError as error:
            self.emit("[monitor] Could not save final monitor state: " + str(error))
