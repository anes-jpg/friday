import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
CARGO_LAYOUT_KEYS = ('CARGO_TARGET_DIR', 'CARGO_BUILD_TARGET_DIR', 'CARGO_BUILD_BUILD_DIR', 'CARGO_BUILD_TARGET')


class ExternalReleasePathTests(unittest.TestCase):
    def read(self, relative):
        return (ROOT / relative).read_text(encoding='utf-8')

    def copy_layout_fixture(self, base, script):
        workspace = base / 'workspace'
        scripts = workspace / 'scripts'
        scripts.mkdir(parents=True)
        shutil.copy2(ROOT / 'scripts/native_build_layout.py', scripts)
        destination = workspace / script
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(ROOT / script, destination)
        return workspace, destination

    def isolated_environment(self, base):
        environment = {key: value for key, value in os.environ.items() if key not in CARGO_LAYOUT_KEYS}
        # The two permitted programs, PowerShell and Python, use absolute paths.
        environment.update(PATH=str(base), CARGO_HOME=str(base / 'cargo-home'), NO_COLOR='1')
        return environment

    @unittest.skipUnless(shutil.which('pwsh'), 'PowerShell Core is not installed')
    def test_selected_provenance_is_verified_before_publishing_or_configuring_companion(self):
        for publisher in (False, True):
            for external in (False, True):
                with self.subTest(publisher=publisher, external=external), tempfile.TemporaryDirectory() as directory:
                    base = Path(directory)
                    entry = 'publish-preview-release.ps1' if publisher else 'configure_companion_tailscale.ps1'
                    workspace, script = self.copy_layout_fixture(base, 'scripts/' + entry)
                    environment = self.isolated_environment(base)
                    target = str(base / 'external target')
                    arguments = ['--target-dir', target] if external else []
                    layout = json.loads(subprocess.run([
                        sys.executable, str(script.with_name('native_build_layout.py')), *arguments,
                    ], cwd=workspace, env=environment, capture_output=True, text=True, check=True).stdout)
                    identity = {key: Path(layout[key]).as_posix() for key in ('targetDir', 'buildDir', 'releaseDir')}
                    identity.update(mode='external' if external else 'workspace', targetTriple=layout['targetTriple'])
                    record = (Path(layout['releaseUploadDir']) / 'release-manifest.json' if publisher
                              else Path(layout['recordPath']))
                    record.parent.mkdir(parents=True)
                    record.write_text(json.dumps({'buildLayout': identity}), encoding='utf-8')
                    script.with_name('release_build_provenance.py').write_text(
                        'import json, sys\nfrom pathlib import Path\n'
                        'Path("verification.json").write_text(json.dumps(sys.argv[1:]), encoding="utf-8")\n'
                        'sys.exit(1)\n', encoding='utf-8')
                    invocation = [shutil.which('pwsh'), '-NoProfile', '-File', str(script), '-PythonPath', sys.executable]
                    expected = ['verify']
                    if publisher:
                        invocation.append('-VerifyOnly')
                        expected.extend(['--prepared-manifest', str(record)])
                    if external:
                        invocation.extend(['-TargetDir', target])
                    result = subprocess.run(invocation, cwd=workspace, env=environment, capture_output=True, text=True)
                    self.assertNotEqual(0, result.returncode)
                    self.assertIn('Current native build provenance does not match', result.stdout + result.stderr)
                    actual = json.loads((workspace / 'verification.json').read_text(encoding='utf-8'))
                    self.assertEqual(expected + arguments, actual)
                    self.assertFalse(script.with_name('companion-local.json').exists())

    @unittest.skipUnless(shutil.which('pwsh'), 'PowerShell Core is not installed')
    def test_external_wrapper_only_redirects_temp_for_noncompiler_checks(self):
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            if shutil.disk_usage(base).free < 6 * 1024 ** 3:
                self.skipTest('Wrapper requires 6 GiB free on the selected target volume')
            workspace, script = self.copy_layout_fixture(base, 'scripts/build-windows-installers.ps1')
            target = base / 'external target'
            environment = self.isolated_environment(base)
            environment['CARGO_TARGET_DIR'] = str(base / 'unrelated target')
            observed = (*CARGO_LAYOUT_KEYS, 'TEMP', 'TMP', 'TMPDIR')
            script.with_name('prepare_speech_runtime.py').write_text(
                'import json, os, sys\nfrom pathlib import Path\n'
                f'values = {{key: os.environ.get(key) for key in {observed!r}}}\n'
                'Path("environment.json").write_text(json.dumps(values), encoding="utf-8")\n'
                'sys.exit(1)\n', encoding='utf-8')
            result = subprocess.run([
                shutil.which('pwsh'), '-NoProfile', '-File', str(script), '-PythonPath', sys.executable,
                '-TargetDir', str(target), '-TauriToolsRoot', str(base / 'installer-tools'),
            ], cwd=workspace, env=environment, capture_output=True, text=True)
            self.assertNotEqual(0, result.returncode)
            self.assertIn('The portable speech bundle is missing or changed', result.stdout + result.stderr)
            actual = json.loads((workspace / 'environment.json').read_text(encoding='utf-8'))
            self.assertTrue((target / 'friday-temp').is_dir())
            for key in CARGO_LAYOUT_KEYS:
                self.assertEqual(environment.get(key), actual[key], key)
            for key in ('TEMP', 'TMP', 'TMPDIR'):
                self.assertEqual(target / 'friday-temp', Path(actual[key]), key)

    def test_windows_wrapper_routes_selected_layout_and_preserves_external_cache(self):
        source = self.read('scripts/build-windows-installers.ps1')
        self.assertIn('[string]$TargetDir', source)
        self.assertIn('-CleanDebugCache is unavailable with an external -TargetDir', source)
        self.assertIn('Assert-FridayBuildSpace $fridayTargetRoot', source)
        self.assertIn('Assert-FridaySupportSpace', source)
        self.assertIn("'--output', $fridayBundleDir", source)
        self.assertIn("$fridayBrandArguments += @('--target-dir', $fridayTargetRoot)", source)
        self.assertLess(source.index('Native build layout selection failed.'), source.index('Remove-Item -LiteralPath $fridayResolvedCache'))
        self.assertIn('$fridayLayout.environment.PSObject.Properties', source)
        self.assertIn('New-Item -ItemType Directory -Path $fridayLayout.tempDir -Force', source)

    def test_native_test_runner_routes_target_and_restores_environment(self):
        source = self.read('src-tauri/test-native.ps1')
        self.assertIn('[string]$TargetDir', source)
        self.assertIn('native_build_layout.py', source)
        self.assertIn('$cargoArgs += @($layout.cargoArgs)', source)
        self.assertIn('$fridayOriginalEnvironment = @{}', source)
        self.assertIn('Remove-Item -Path ("Env:{0}" -f $name)', source)

    def test_publisher_checks_external_manifest_before_git_or_github(self):
        source = self.read('scripts/publish-preview-release.ps1')
        self.assertIn('[string]$TargetDir', source)
        self.assertIn('releaseUploadDir', source)
        self.assertIn('Prepared release buildLayout differs from the selected target', source)
        layout_check = source.index('Prepared release buildLayout differs from the selected target')
        git_call = source.index('function Invoke-Git')
        gh_call = source.index('function Invoke-Gh')
        self.assertLess(layout_check, git_call)
        self.assertLess(layout_check, gh_call)

    def test_readme_verifier_and_tailscale_use_explicit_external_layout(self):
        readme = self.read('scripts/verify-release-readme.mjs')
        self.assertIn('targetDir', readme)
        self.assertIn('spawnSync(pythonPath, layoutArguments', readme)
        self.assertIn('layout.releaseUploadDir', readme)
        self.assertNotIn('realpath(targetDir)', readme)

        tailscale = self.read('scripts/configure_companion_tailscale.ps1')
        self.assertIn('[string]$TargetDir', tailscale)
        self.assertIn('build-provenance.json', tailscale)
        self.assertIn('Selected external release provenance differs from the requested target directory', tailscale)
        self.assertIn("$provenanceArguments = @('verify') + $layoutArguments", tailscale)
        self.assertIn("Selected workspace release provenance differs from the default layout", tailscale)
        self.assertLess(
            tailscale.index("$null = & $PythonPath (Join-Path $PSScriptRoot 'release_build_provenance.py')"),
            tailscale.index('$tailscaleCommand = (Get-Command tailscale -ErrorAction Stop).Source'),
        )

    def test_manifest_identity_shape_matches_layout_helper(self):
        helper = ROOT / 'scripts/native_build_layout.py'
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory) / 'workspace'
            target = Path(directory) / 'external-target'
            root.mkdir()
            result = subprocess.run(
                [sys.executable, str(helper), '--target-dir', str(target)],
                cwd=ROOT, check=True, capture_output=True, text=True)
            layout = json.loads(result.stdout)
            self.assertEqual(layout['external'], True)
            target_posix = target.as_posix()
            expected_layout = {
                'mode': 'external',
                'targetDir': target_posix,
                'buildDir': target_posix,
                'targetTriple': 'x86_64-pc-windows-msvc',
                'releaseDir': '{}/x86_64-pc-windows-msvc/release'.format(target_posix),
            }
            self.assertEqual(layout['targetDir'].replace('\\', '/'), expected_layout['targetDir'])
            self.assertEqual(layout['buildDir'].replace('\\', '/'), expected_layout['buildDir'])
            self.assertEqual(layout['targetTriple'], expected_layout['targetTriple'])
            self.assertEqual(layout['releaseDir'].replace('\\', '/'), expected_layout['releaseDir'])

    @unittest.skipUnless(shutil.which('pwsh'), 'PowerShell Core is not installed')
    def test_publisher_rejects_mismatched_external_manifest_before_remote_checks(self):
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / 'external-target'
            package = target / 'friday-release-upload'
            package.mkdir(parents=True)
            selected_layout = json.loads(subprocess.run(
                [sys.executable, str(ROOT / 'scripts/native_build_layout.py'), '--target-dir', str(target)],
                cwd=ROOT, check=True, capture_output=True, text=True).stdout)
            (package / 'release-manifest.json').write_text(json.dumps({
                'repository': 'anes-jpg/friday',
                'tag': 'v1.0.0-preview.20261030',
                'buildLayout': {
                    'mode': 'external',
                    'targetDir': selected_layout['targetDir'].replace('\\', '/'),
                    'buildDir': selected_layout['buildDir'].replace('\\', '/'),
                    'targetTriple': selected_layout['targetTriple'],
                    'releaseDir': selected_layout['releaseDir'].replace('\\', '/') + '-other',
                },
            }), encoding='utf-8')
            result = subprocess.run([
                shutil.which('pwsh'), '-NoProfile', '-File',
                str(ROOT / 'scripts/publish-preview-release.ps1'),
                '-VerifyOnly', '-TargetDir', str(target), '-PythonPath', sys.executable,
            ], cwd=ROOT, capture_output=True, text=True)
            self.assertNotEqual(0, result.returncode)
            self.assertIn('buildLayout differs from the selected target', result.stdout + result.stderr)

    @unittest.skipUnless(shutil.which('pwsh'), 'PowerShell Core is not installed')
    def test_publisher_does_not_fall_back_to_workspace_package(self):
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / 'external-target'
            target.mkdir()
            result = subprocess.run([
                shutil.which('pwsh'), '-NoProfile', '-File',
                str(ROOT / 'scripts/publish-preview-release.ps1'),
                '-VerifyOnly', '-TargetDir', str(target), '-PythonPath', sys.executable,
            ], cwd=ROOT, capture_output=True, text=True)
            self.assertNotEqual(0, result.returncode)
            self.assertIn('Prepared release manifest is missing from the selected layout', result.stdout + result.stderr)
            self.assertIn('friday-release-upload', result.stdout + result.stderr)

    @unittest.skipUnless(shutil.which('pwsh'), 'PowerShell Core is not installed')
    def test_build_wrapper_rejects_ambient_layout_before_cleanup(self):
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            workspace, script = self.copy_layout_fixture(base, 'scripts/build-windows-installers.ps1')
            marker = workspace / 'src-tauri/target/debug/preserved.txt'
            marker.parent.mkdir(parents=True)
            marker.write_text('existing debug evidence', encoding='utf-8')
            environment = {**os.environ, 'CARGO_TARGET_DIR': str(base / 'ambient-target')}
            result = subprocess.run([
                shutil.which('pwsh'), '-NoProfile', '-File', str(script),
                '-ResumePackaging', '-CleanDebugCache', '-PythonPath', sys.executable,
            ], cwd=workspace, env=environment, capture_output=True, text=True)
            self.assertNotEqual(0, result.returncode)
            self.assertIn('Ambient CARGO_TARGET_DIR changes native layout', result.stdout + result.stderr)
            self.assertEqual('existing debug evidence', marker.read_text(encoding='utf-8'))

    @unittest.skipUnless(shutil.which('pwsh'), 'PowerShell Core is not installed')
    def test_build_wrapper_whatif_is_read_only_without_a_python_runtime(self):
        with tempfile.TemporaryDirectory() as directory:
            workspace, script = self.copy_layout_fixture(Path(directory), 'scripts/build-windows-installers.ps1')
            marker = workspace / 'src-tauri/target/debug/preserved.txt'
            marker.parent.mkdir(parents=True)
            marker.write_text('existing debug evidence', encoding='utf-8')
            result = subprocess.run([
                shutil.which('pwsh'), '-NoProfile', '-File', str(script),
                '-ResumePackaging', '-CleanDebugCache', '-WhatIf',
                '-PythonPath', str(workspace / 'does-not-exist.exe'),
            ], cwd=workspace, capture_output=True, text=True)
            self.assertEqual(0, result.returncode, result.stdout + result.stderr)
            self.assertIn('No checks or builds were run', result.stdout)
            self.assertEqual('existing debug evidence', marker.read_text(encoding='utf-8'))

    @unittest.skipUnless(shutil.which('node'), 'Node is not installed')
    def test_readme_verifier_uses_selected_helper_path_without_workspace_fallback(self):
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            workspace, script = self.copy_layout_fixture(base, 'scripts/verify-release-readme.mjs')
            (workspace / 'README.md').write_text('## 2026 rollout roadmap\n' + '\n'.join('<img src="image.png">' for _ in range(12)), encoding='utf-8')
            (workspace / 'image.png').write_bytes(b'image fixture')
            legacy = workspace / 'scratch/release-upload'
            legacy.mkdir(parents=True)
            (legacy / 'release-manifest.json').write_text('{"legacy":"must not read"}', encoding='utf-8')
            runtime = base / 'runtime'
            for name in ('marked', 'playwright'):
                module = runtime / 'node_modules' / name
                module.mkdir(parents=True)
                (module / 'package.json').write_text(json.dumps({'main': 'index.cjs'}), encoding='utf-8')
            (runtime / 'package.json').write_text('{}', encoding='utf-8')
            (runtime / 'node_modules/marked/index.cjs').write_text(
                'exports.marked = { parse: () => \'<img src="image.png">\'.repeat(12) };', encoding='utf-8')
            (runtime / 'node_modules/playwright/index.cjs').write_text(
                'exports.chromium = { launch() { throw Error("Browser must not launch before layout validation"); } };', encoding='utf-8')
            target = base / 'external-target'
            target.mkdir()
            result = subprocess.run([
                shutil.which('node'), str(script), str(runtime / 'package.json'),
                'unused-chromium.exe', str(target), sys.executable,
            ], cwd=workspace, capture_output=True, text=True)
            self.assertNotEqual(0, result.returncode)
            self.assertIn('friday-release-upload', result.stdout + result.stderr)
            self.assertNotIn('must not launch', result.stdout + result.stderr)
            self.assertFalse((workspace / 'scratch/readme-preview.html').exists())


if __name__ == '__main__':
    unittest.main()
