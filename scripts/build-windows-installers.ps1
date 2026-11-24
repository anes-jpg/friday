# Build current app sources, then apply FRIDAY's native setup UI.
[CmdletBinding(SupportsShouldProcess = $true)]
param(
    [string]$PythonPath = '',
    [string]$TauriToolsRoot = (Join-Path $env:LOCALAPPDATA 'tauri'),
    [switch]$ResumePackaging,
    [switch]$CleanDebugCache
)
$ErrorActionPreference = 'Stop'
$fridayRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))

function Assert-FridayBuildSpace {
    $fridayDrive = [IO.DriveInfo]::new([IO.Path]::GetPathRoot($fridayRoot))
    $fridayFreeGB = $fridayDrive.AvailableFreeSpace / 1GB
    # Release archives, linker output and two staged installers need headroom.
    # This is a minimum for a warm build, not an estimate for a clean toolchain.
    if ($fridayFreeGB -lt 6) {
        throw ('Only {0:N2} GB free on {1}; Windows packaging needs at least 6 GB free. After successful checks on unchanged sources, rerun with -ResumePackaging -CleanDebugCache, or free more disk space.' -f $fridayFreeGB, $fridayDrive.Name)
    }
    Write-Output ('Build drive has {0:N2} GB free.' -f $fridayFreeGB)
}

Push-Location $fridayRoot
try {
    if ($CleanDebugCache -and -not $ResumePackaging) {
        throw '-CleanDebugCache requires -ResumePackaging so verification does not immediately regenerate the deleted debug cache.'
    }
    if ($CleanDebugCache) {
        $fridayDebugCache = [IO.Path]::GetFullPath((Join-Path $fridayRoot 'src-tauri\target\debug'))
        $fridayTargetRoot = [IO.Path]::GetFullPath((Join-Path $fridayRoot 'src-tauri\target'))
        if (-not $fridayDebugCache.StartsWith($fridayTargetRoot + '\', [StringComparison]::OrdinalIgnoreCase)) {
            throw 'Debug cache is outside the build directory; refusing cleanup.'
        }
        foreach ($fridayCacheParent in @((Join-Path $fridayRoot 'src-tauri'), $fridayTargetRoot, $fridayDebugCache)) {
            if (Test-Path -LiteralPath $fridayCacheParent) {
                $fridayCacheItem = Get-Item -LiteralPath $fridayCacheParent -Force
                if (-not $fridayCacheItem.PSIsContainer -or ($fridayCacheItem.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
                    throw 'Debug cache path contains a link or non-directory; refusing cleanup.'
                }
            }
        }
        if (Test-Path -LiteralPath $fridayDebugCache) {
            $fridayResolvedCache = (Resolve-Path -LiteralPath $fridayDebugCache).ProviderPath
            if (-not $fridayResolvedCache.Equals($fridayDebugCache, [StringComparison]::OrdinalIgnoreCase)) {
                throw 'Debug cache resolves to an unexpected path; refusing cleanup.'
            }
            if (@(Get-Process -Name cargo,rustc,makensis,light -ErrorAction SilentlyContinue).Count) {
                throw 'A build is running. Wait for it to finish before clearing debug artifacts.'
            }
            if ($PSCmdlet.ShouldProcess($fridayResolvedCache, 'Remove generated Rust debug binaries and cache; future tests rebuild them')) {
                Remove-Item -LiteralPath $fridayResolvedCache -Recurse -Force
                Write-Output "Cleared generated debug cache: $fridayResolvedCache"
            }
        }
    }
    if ($WhatIfPreference) {
        Write-Output 'Preview only. No cache cleanup, checks or builds were run.'
        return
    }
    Assert-FridayBuildSpace
    if (-not $PythonPath) { $PythonPath = Join-Path $fridayRoot '.companion-venv/Scripts/python.exe' }
    if (-not (Test-Path -LiteralPath $PythonPath -PathType Leaf)) { throw 'Pass -PythonPath with an existing Python installation that has Pillow.' }
    & $PythonPath (Join-Path $PSScriptRoot 'prepare_speech_runtime.py') verify
    if ($LASTEXITCODE -ne 0) { throw 'The portable speech bundle is missing or changed. Prepare and verify it before building Windows installers.' }
    if ($ResumePackaging) {
        Write-Output 'Resuming packaging without rerunning verification. Use only after checks passed for unchanged app sources.'
    } else {
        pnpm check
        if ($LASTEXITCODE -ne 0) { throw 'Frontend type check failed.' }
        pnpm exec vitest run
        if ($LASTEXITCODE -ne 0) { throw 'Frontend tests failed.' }
        & $PythonPath -m unittest discover -s tests -p 'installer*_test.py' -v
        if ($LASTEXITCODE -ne 0) { throw 'Installer packaging tests failed.' }
        & $PythonPath -m unittest discover -s tests -p 'companion*_test.py' -v
        if ($LASTEXITCODE -ne 0) { throw 'Companion tests failed.' }
        foreach ($fridayFilter in @('harness_', 'tools::web_content::tests', 'memory::semantic_cache::tests', 'test_synthesize_operator_turn_', 'mixed_action_and_research_failure', 'companion')) {
            & (Join-Path $fridayRoot 'src-tauri/test-native.ps1') -Filter $fridayFilter
            if ($LASTEXITCODE -ne 0) { throw "Native regression tests failed: $fridayFilter" }
        }
    }
    Assert-FridayBuildSpace
    & $PythonPath (Join-Path $PSScriptRoot 'create-installer-artwork.py')
    if ($LASTEXITCODE -ne 0) { throw 'Installer artwork failed.' }
    & $PythonPath (Join-Path $PSScriptRoot 'release_build_provenance.py') build
    if ($LASTEXITCODE -ne 0) { throw 'Verified frontend/native build failed.' }
    & $PythonPath (Join-Path $PSScriptRoot 'brand-windows-installers.py') --tauri-tools-root $TauriToolsRoot --output (Join-Path $fridayRoot 'src-tauri/target/release/bundle')
    if ($LASTEXITCODE -ne 0) { throw 'Branded installer compilation failed.' }
    Write-Output 'Compiled the current app and branded EXE/MSI packages. Inspect both setup wizards before publishing.'
} finally { Pop-Location }
