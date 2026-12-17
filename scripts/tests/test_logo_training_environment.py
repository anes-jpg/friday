import importlib.util
import importlib.metadata as metadata
import ensurepip
import json
import os
from pathlib import Path
import subprocess
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch


spec = importlib.util.spec_from_file_location('logo_training_environment', Path(__file__).parents[1] / 'logo_training_environment.py')
environment = importlib.util.module_from_spec(spec)
spec.loader.exec_module(environment)


class EnvironmentTests(unittest.TestCase):
    def test_probe_uses_clean_bounded_subprocess_and_reports_timeout(self):
        info = {'torch': '2.11.0+cu130', 'cudaBuilt': True, 'cudaBuild': '13.0', 'cuda': True, 'cudaOperation': True}
        with patch.object(environment.subprocess, 'run', return_value=SimpleNamespace(returncode=0, stdout=json.dumps(info), stderr='')) as run:
            self.assertEqual(environment.probe_cuda_runtime('runtime-python', 'Kaggle host'), info)
            self.assertIn('-I', run.call_args.args[0])
            self.assertEqual(run.call_args.kwargs['timeout'], 90)
        with patch.object(environment.subprocess, 'run', side_effect=subprocess.TimeoutExpired('runtime-python', 90)):
            with self.assertRaisesRegex(RuntimeError, 'preflight exceeded90seconds'):
                environment.probe_cuda_runtime('runtime-python', 'Kaggle host')

    def test_cpu_torch_has_actionable_gpu_recovery(self):
        result = {'torch': '2.11.0+cpu', 'cudaBuilt': False, 'cudaBuild': None, 'cuda': False, 'torchFile': '/host/torch/__init__.py'}
        with self.assertRaisesRegex(RuntimeError, 'CPU-only PyTorch.*2.11.0\\+cpu') as failure:
            environment.validate_cuda_runtime(result, 'Kaggle host')
        self.assertIn('Session options', str(failure.exception))
        self.assertIn('save', str(failure.exception).lower())

    def test_cuda_build_without_a_visible_gpu_is_distinct_from_cpu_build(self):
        result = {'torch': '2.11.0+cu130', 'cudaBuilt': True, 'cudaBuild': '13.0', 'cuda': False}
        with self.assertRaisesRegex(RuntimeError, 'CUDA-enabled PyTorch.*no usable CUDA GPU'):
            environment.validate_cuda_runtime(result, 'Kaggle host')

    def test_real_cuda_operation_and_version_must_match(self):
        result = {'torch': '2.11.0+cu130', 'cudaBuilt': True, 'cudaBuild': '13.0', 'cuda': True, 'cudaOperation': True}
        self.assertEqual(environment.validate_cuda_runtime(result, 'Kaggle host', expected_version=result['torch']), result)
        with self.assertRaisesRegex(RuntimeError, 'version mismatch'):
            environment.validate_cuda_runtime(result, 'Kaggle host', expected_version='2.11.0+cpu')
        with self.assertRaisesRegex(RuntimeError, 'CUDA operation failed'):
            environment.validate_cuda_runtime({**result, 'cudaOperation': False, 'cudaError': 'driver error'}, 'Kaggle host')

    def test_cpu_host_stops_before_runtime_creation_or_pip(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / 'runtime'
            real_path = Path
            def paths(value):
                return SimpleNamespace(is_dir=lambda: True, resolve=lambda: real_path(tmp)) if str(value) == '/kaggle/working' else real_path(value)
            with patch.object(environment, 'Path', side_effect=paths), patch.object(environment, 'os', SimpleNamespace(name='posix', environ=os.environ)), patch.object(environment, 'probe_cuda_runtime', side_effect=RuntimeError('CPU-only PyTorch')) as probe, patch.object(environment, 'torch_foundation') as foundation, patch.object(environment, 'prepare_virtual_environment') as create, patch.object(environment.subprocess, 'run') as run:
                with self.assertRaisesRegex(RuntimeError, 'CPU-only'):
                    environment.prepare_training_environment(root)
            probe.assert_called_once()
            foundation.assert_not_called()
            create.assert_not_called()
            run.assert_not_called()
            self.assertFalse(root.exists())

    def offline_pip_environment(self):
        wheel = Path(ensurepip.__file__).parent / '_bundled' / ('pip-' + metadata.version('pip') + '-py3-none-any.whl')
        if not wheel.is_file():
            self.skipTest('Real offline bootstrap needs a bundled wheel matching the host pip version.')
        return {'PIP_NO_INDEX': '1', 'PIP_FIND_LINKS': str(wheel.parent), 'PIP_DISABLE_PIP_VERSION_CHECK': '1'}

    def test_fresh_venv_works_when_ensurepip_is_unavailable(self):
        with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, self.offline_pip_environment()):
            root = Path(tmp) / 'runtime'
            with patch.object(environment.venv.EnvBuilder, '_setup_pip', side_effect=subprocess.CalledProcessError(1, ['ensurepip'])) as blocked:
                python = environment.prepare_virtual_environment(root)
            blocked.assert_not_called()
            version = subprocess.check_output([str(python), '-I', '-m', 'pip', '--version'], env=environment.isolated_child_environment(), text=True)
            self.assertIn(str(root).lower(), version.lower())

    def test_partial_venv_recovers_without_deleting_existing_files(self):
        with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, self.offline_pip_environment()):
            root = Path(tmp) / 'runtime'
            environment.venv.EnvBuilder(with_pip=False, symlinks=os.name != 'nt').create(root)
            sentinel = root / 'keep-existing-run.txt'
            sentinel.write_text('preserve')
            before = metadata.version('pip')
            python = environment.prepare_virtual_environment(root)
            subprocess.run([str(python), '-I', '-m', 'pip', 'check'], env=environment.isolated_child_environment(), check=True, capture_output=True)
            self.assertEqual(environment.prepare_virtual_environment(root), python)
            self.assertEqual(sentinel.read_text(), 'preserve')
            self.assertEqual(metadata.version('pip'), before)

    def test_bootstrap_failure_exposes_output_and_retains_diagnostics(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            identity = json.dumps({'prefix': str(root), 'base': str(root.parent), 'site': str(root / 'site-packages')})
            with patch.object(environment.venv, 'EnvBuilder'), patch.object(environment.subprocess, 'check_output', return_value=identity), patch.object(environment.subprocess, 'run', side_effect=[SimpleNamespace(returncode=1, stdout='No module named pip'), SimpleNamespace(returncode=1, stdout='Offline wheel missing')]) as run:
                with self.assertRaisesRegex(RuntimeError, 'Offline wheel missing'):
                    environment.prepare_virtual_environment(root)
            self.assertEqual((root / 'pip-bootstrap.log').read_text(), 'Offline wheel missing')
            command = run.call_args_list[1].args[0]
            self.assertEqual(command[command.index('--python') + 1], str(root / ('Scripts/python.exe' if os.name == 'nt' else 'bin/python')))

    def test_bootstrap_refuses_an_interpreter_outside_the_target(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            identity = json.dumps({'prefix': str(root.parent), 'base': str(root.parent), 'site': str(root / 'site-packages')})
            with patch.object(environment.venv, 'EnvBuilder'), patch.object(environment.subprocess, 'check_output', return_value=identity), patch.object(environment.subprocess, 'run') as run:
                with self.assertRaisesRegex(RuntimeError, 'not confined'):
                    environment.prepare_virtual_environment(root)
                run.assert_not_called()

    def test_only_torch_and_active_dependency_closure_are_borrowed(self):
        distributions = {
            'torch': SimpleNamespace(version='2.11.0', requires=['filelock>=3', 'triton>=3; platform_system == "Linux"', 'gradio; extra == "unrelated"']),
            'filelock': SimpleNamespace(version='3.20', requires=[]),
            'triton': SimpleNamespace(version='3.5', requires=[]),
        }
        result = environment.torch_foundation(lambda name: distributions[name])
        self.assertIn('torch', result)
        self.assertIn('filelock', result)
        self.assertNotIn('gradio', result)
        self.assertNotIn('diffusers', result)

    def test_incompatible_foundation_or_model_dependency_is_rejected(self):
        with self.assertRaisesRegex(RuntimeError, 'incompatible'):
            environment.torch_foundation(lambda name: SimpleNamespace(version='2.0', requires=['filelock>=3'] if name == 'torch' else []))
        distributions = {'torch': SimpleNamespace(version='2.11', requires=['diffusers']), 'diffusers': SimpleNamespace(version='0.42', requires=[])}
        with self.assertRaisesRegex(RuntimeError, 'Unexpected'):
            environment.torch_foundation(lambda name: distributions[name])

    def test_root_plan_omits_scripts_outside_site_packages(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for name in ['torch', 'torch-2.11.dist-info', 'nvidia']:
                (root / name).mkdir()
            dist = SimpleNamespace(files=['torch/__init__.py', 'torch-2.11.dist-info/METADATA', 'nvidia/cuda/runtime.so', '../../../bin/torchrun'], locate_file=lambda name: root / name)
            plan = environment.borrowed_roots({'torch': dist})
            self.assertEqual(set(plan), {'torch', 'torch-2.11.dist-info', 'nvidia'})
            self.assertFalse(any('..' in p.parts for p in plan.values()))

    def test_child_disables_unneeded_frameworks_and_python_path_leakage(self):
        child = environment.isolated_child_environment()
        self.assertEqual(child['USE_TF'], '0')
        self.assertEqual(child['USE_FLAX'], '0')
        self.assertEqual(child['CUDA_VISIBLE_DEVICES'], '0')
        self.assertEqual(child['PYTHONDONTWRITEBYTECODE'], '1')
        self.assertNotIn('PYTHONPATH', child)
        self.assertNotIn('PYTHONHOME', child)

    def test_setup_is_refused_outside_kaggle(self):
        with tempfile.TemporaryDirectory() as tmp, self.assertRaises(RuntimeError):
            environment.prepare_training_environment(tmp)


if __name__ == '__main__':
    unittest.main()
