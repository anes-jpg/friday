# Build current app sources, then apply FRIDAY's native setup UI.
[CmdletBinding(SupportsShouldProcess = $true)]
param(
    [string]$PythonPath = '',
    [string]$TauriToolsRoot = (Join-Path $env:LOCALAPPDATA 'tauri'),
    [string]$TargetDir = '',
    [switch]$ResumePackaging,
    [switch]$CleanDebugCache
)
$ErrorActionPreference = 'Stop'
$fridayRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))

function Assert-FridayBuildSpace([string]$BuildPath) {
    $fridayDrive = [IO.DriveInfo]::new([IO.Path]::GetPathRoot($BuildPath))
    $fridayFreeGB = $fridayDrive.AvailableFreeSpace / 1GB
    # Release archives, linker output and two staged installers need headroom.
    # This is a minimum for a warm build, not an estimate for a clean toolchain.
    if ($fridayFreeGB -lt 6) {
        throw ('Only {0:N2} GB free on {1}; Windows packaging needs at least 6 GB free. After successful checks on unchanged sources, rerun with -ResumePackaging -CleanDebugCache, or free more disk space.' -f $fridayFreeGB, $fridayDrive.Name)
    }
    Write-Output ('Build drive has {0:N2} GB free.' -f $fridayFreeGB)
}

function Assert-FridaySupportSpace([string[]]$SupportPaths) {
    $fridayMinimumSupportBytes = 1GB
    $fridayCheckedRoots = @{}
    foreach ($fridaySupportPath in $SupportPaths) {
        $fridayDriveRoot = [IO.Path]::GetPathRoot([IO.Path]::GetFullPath($fridaySupportPath))
        if (-not $fridayDriveRoot) { throw "Cannot determine the support volume for $fridaySupportPath." }
        if ($fridayCheckedRoots.ContainsKey($fridayDriveRoot)) { continue }
        $fridayCheckedRoots[$fridayDriveRoot] = $true
        $fridayDrive = [IO.DriveInfo]::new($fridayDriveRoot)
        if (-not $fridayDrive.IsReady -or $fridayDrive.AvailableFreeSpace -lt $fridayMinimumSupportBytes) {
            $fridayFreeGB = if ($fridayDrive.IsReady) { $fridayDrive.AvailableFreeSpace / 1GB } else { 0 }
            throw ('Workspace/tool-cache volume {0} has {1:N2} GB free; external-target builds require at least 1 GB for workspace and installed-tool activity.' -f $fridayDrive.Name, $fridayFreeGB)
        }
        Write-Output ('Workspace/tool-cache volume {0} has {1:N2} GB free.' -f $fridayDrive.Name, ($fridayDrive.AvailableFreeSpace / 1GB))
    }
}

$fridayOriginalEnvironment = @{}
Push-Location $fridayRoot
try {
    if ($CleanDebugCache -and -not $ResumePackaging) {
        throw '-CleanDebugCache requires -ResumePackaging so verification does not immediately regenerate the deleted debug cache.'
    }
    if ($TargetDir -and $CleanDebugCache) {
        throw '-CleanDebugCache is unavailable with an external -TargetDir; external build caches are preserved.'
    }
    if ($WhatIfPreference) {
        $fridayPreviewTarget = if ($TargetDir) { $TargetDir } else { Join-Path $fridayRoot 'src-tauri\target' }
        Write-Output ("Preview only for native target {0}. No checks or builds were run." -f $fridayPreviewTarget)
        return
    }
    if (-not $PythonPath) { $PythonPath = Join-Path $fridayRoot '.companion-venv/Scripts/python.exe' }
    if (-not (Test-Path -LiteralPath $PythonPath -PathType Leaf)) { throw 'Pass -PythonPath with an existing Python installation that has Pillow.' }
    $fridayLayoutArguments = @()
    if ($TargetDir) { $fridayLayoutArguments += @('--target-dir', $TargetDir) }
    $fridayLayoutJson = & $PythonPath (Join-Path $PSScriptRoot 'native_build_layout.py') @fridayLayoutArguments
    if ($LASTEXITCODE -ne 0) { throw 'Native build layout selection failed.' }
    $fridayLayout = ($fridayLayoutJson -join "`n") | ConvertFrom-Json
    $fridayTargetRoot = [IO.Path]::GetFullPath([string]$fridayLayout.targetDir)
    $fridayBundleDir = [IO.Path]::GetFullPath([string]$fridayLayout.bundleDir)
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
    Assert-FridayBuildSpace $fridayTargetRoot
    if ($fridayLayout.external) {
        $fridayCargoHome = if ($env:CARGO_HOME) { $env:CARGO_HOME } else { Join-Path $env:USERPROFILE '.cargo' }
        Assert-FridaySupportSpace @($fridayRoot, $fridayCargoHome, $TauriToolsRoot)
        # Native tests, provenance and branding each apply their own selected
        # Cargo layout. Only share temporary storage with unrelated checks.
        foreach ($fridayEntry in $fridayLayout.environment.PSObject.Properties) {
            if ($fridayEntry.Name -notin @('TEMP', 'TMP', 'TMPDIR')) { continue }
            $fridayOriginalEnvironment[$fridayEntry.Name] = [Environment]::GetEnvironmentVariable($fridayEntry.Name, 'Process')
            Set-Item -Path ("Env:{0}" -f $fridayEntry.Name) -Value ([string]$fridayEntry.Value)
        }
        $null = New-Item -ItemType Directory -Path $fridayLayout.tempDir -Force
    }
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
            $fridayTestArguments = @{ Filter = $fridayFilter; PythonPath = $PythonPath }
            if ($fridayLayout.external) {
                $fridayTestArguments.TargetDir = $fridayTargetRoot
            }
            & (Join-Path $fridayRoot 'src-tauri/test-native.ps1') @fridayTestArguments
            if ($LASTEXITCODE -ne 0) { throw "Native regression tests failed: $fridayFilter" }
        }
    }
    Assert-FridayBuildSpace $fridayTargetRoot
    & $PythonPath (Join-Path $PSScriptRoot 'create-installer-artwork.py')
    if ($LASTEXITCODE -ne 0) { throw 'Installer artwork failed.' }
    $fridayProvenanceArguments = @((Join-Path $PSScriptRoot 'release_build_provenance.py'), 'build')
    if ($fridayLayout.external) { $fridayProvenanceArguments += @('--target-dir', $fridayTargetRoot) }
    & $PythonPath @fridayProvenanceArguments
    if ($LASTEXITCODE -ne 0) { throw 'Verified frontend/native build failed.' }
    $fridayBrandArguments = @((Join-Path $PSScriptRoot 'brand-windows-installers.py'), '--tauri-tools-root', $TauriToolsRoot, '--output', $fridayBundleDir)
    if ($fridayLayout.external) { $fridayBrandArguments += @('--target-dir', $fridayTargetRoot) }
    & $PythonPath @fridayBrandArguments
    if ($LASTEXITCODE -ne 0) { throw 'Branded installer compilation failed.' }
    Write-Output ("Compiled the current app and branded EXE/MSI packages in {0}. Inspect both setup wizards before publishing." -f $fridayBundleDir)
} finally {
    foreach ($fridayName in $fridayOriginalEnvironment.Keys) {
        $fridayPreviousValue = $fridayOriginalEnvironment[$fridayName]
        if ($null -eq $fridayPreviousValue) {
            Remove-Item -Path ("Env:{0}" -f $fridayName) -ErrorAction SilentlyContinue
        } else {
            Set-Item -Path ("Env:{0}" -f $fridayName) -Value $fridayPreviousValue
        }
    }
    Pop-Location
}
