import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import time
from types import SimpleNamespace
import unittest
from unittest.mock import patch


spec = importlib.util.spec_from_file_location('logo_training_progress', Path(__file__).parents[1] / 'logo_training_progress.py')
progress = importlib.util.module_from_spec(spec)
spec.loader.exec_module(progress)


class ProgressTests(unittest.TestCase):
    def test_diagnostic_stack_dump_does_not_kill_real_process(self):
        result = subprocess.run([sys.executable, '-u', '-c', 'import faulthandler,time; faulthandler.dump_traceback_later(0.04); time.sleep(0.12); faulthandler.cancel_dump_traceback_later(); print("still alive")'], capture_output=True, text=True, timeout=5)
        self.assertEqual(result.returncode, 0)
        self.assertIn('Timeout', result.stderr)
        self.assertIn('still alive', result.stdout)

    def test_gpu_snapshot_preserves_unknown_values_and_does_not_invent_zero(self):
        result = SimpleNamespace(returncode=0, stdout='0, Tesla T4, N/A, 3072, 15360\n', stderr='')
        with patch.object(progress.shutil, 'which', return_value='nvidia-smi'), patch.object(progress.subprocess, 'run', return_value=result):
            snapshot = progress.gpu_snapshot()
        self.assertTrue(snapshot['available'])
        self.assertEqual(snapshot['devices'][0]['utilization.gpu'], 'N/A')

    def test_generation_progress_preserves_logits_and_reports_real_token_count(self):
        lines, ticks = [], iter([0, 11, 12])
        observer = progress.GenerationProgress('baseline 1/7', 8, 1536, interval=10, emit=lines.append, clock=lambda: next(ticks))
        scores = object()
        self.assertIs(observer(SimpleNamespace(shape=(1, 41)), scores), scores)
        observer.finish(34)
        self.assertTrue(any('33/1536' in line for line in lines))
        self.assertTrue(any('34 tokens' in line for line in lines))

    def test_gpu_query_is_bounded_and_explicit_when_unavailable(self):
        with patch.object(progress.shutil, 'which', return_value=None):
            self.assertFalse(progress.gpu_snapshot()['available'])
        with patch.object(progress.shutil, 'which', return_value='nvidia-smi'), patch.object(progress.subprocess, 'run', side_effect=subprocess.TimeoutExpired('nvidia-smi', 2)) as run:
            self.assertFalse(progress.gpu_snapshot()['available'])
            self.assertLessEqual(run.call_args.kwargs['timeout'], 2)

    def test_silent_real_worker_emits_status_and_monitor_stops(self):
        with tempfile.TemporaryDirectory() as tmp:
            status = Path(tmp) / 'worker-status.json'
            lines = []
            process = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(0.5)'], stdout=subprocess.PIPE)
            try:
                with progress.WorkerHeartbeat(process, status, interval=0.04, emit=lines.append, telemetry=lambda: {'available': False, 'reason': 'test without GPU'}) as monitor:
                    process.wait(timeout=5)
                self.assertFalse(monitor.is_running)
                saved = json.loads(status.read_text())
                self.assertEqual(saved['pid'], process.pid)
                self.assertFalse(saved['trainingProgressVerified'])
                self.assertIn('alive', lines[0])
                before = status.read_bytes()
                time.sleep(0.08)
                self.assertEqual(status.read_bytes(), before)
            finally:
                if process.poll() is None:
                    process.kill(); process.wait()
                if process.stdout is not None:
                    process.stdout.close()

    def test_monitor_does_not_terminate_worker_on_context_exit(self):
        process = SimpleNamespace(pid=42, poll=lambda: None)
        with tempfile.TemporaryDirectory() as tmp:
            with progress.WorkerHeartbeat(process, Path(tmp) / 'status.json', interval=10, telemetry=lambda: {}, emit=lambda message: None) as monitor:
                monitor.note('loading original base')
            self.assertFalse(monitor.is_running)
            self.assertIsNone(process.poll())


if __name__ == '__main__':
    unittest.main()
