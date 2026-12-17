param(
    [string]$Filter = 'workspace',
    [string]$ManifestTool = '',
    [string]$TargetDir = '',
    [string]$PythonPath = '',
    [switch]$IncludeIgnored,
    [switch]$LowMemory,
    [ValidateRange(0, 4096)]
    [int]$TestCodegenUnits = 0
)

$ErrorActionPreference = 'Stop'
$cargoManifest = Join-Path $PSScriptRoot 'Cargo.toml'
$testManifest = Join-Path $PSScriptRoot 'windows.manifest'
if (-not $PythonPath) { $PythonPath = Join-Path $PSScriptRoot '../.companion-venv/Scripts/python.exe' }
if (-not (Test-Path -LiteralPath $PythonPath -PathType Leaf)) {
    throw 'Native tests need an existing Python interpreter to validate the selected build layout.'
}
$layoutHelper = Join-Path $PSScriptRoot '../scripts/native_build_layout.py'
$layoutArguments = @()
if ($TargetDir) { $layoutArguments += @('--target-dir', $TargetDir) }
$layoutOutput = & $PythonPath $layoutHelper @layoutArguments
if ($LASTEXITCODE -ne 0) { throw 'Native test build layout selection failed.' }
$layout = ($layoutOutput -join "`n") | ConvertFrom-Json
if ($TargetDir -and -not $layout.external) { throw 'An explicit native test target must select an external build layout.' }

# Tauri links Common Controls v6 resources into application bins, but not Rust
# unit-test executables. Activate v6 only in the test runner, after Cargo links it.
if (-not $ManifestTool) {
    $installedTool = Get-Command mt.exe -ErrorAction SilentlyContinue
    if ($installedTool) {
        $ManifestTool = $installedTool.Source
    } else {
        $sdkBin = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits/10/bin'
        $sdkVersions = Get-ChildItem -LiteralPath $sdkBin -Directory |
            Where-Object { $_.Name -match '^\d+\.\d+\.\d+\.\d+$' } |
            Sort-Object { [version]$_.Name } -Descending
        foreach ($sdkVersion in $sdkVersions) {
            $candidate = Join-Path $sdkVersion.FullName 'x64/mt.exe'
            if (Test-Path -LiteralPath $candidate -PathType Leaf) {
                $ManifestTool = $candidate
                break
            }
        }
    }
}
if (-not $ManifestTool -or -not (Test-Path -LiteralPath $ManifestTool -PathType Leaf)) {
    throw 'Windows SDK mt.exe is required. Install the SDK or pass -ManifestTool with its path.'
}

$cargoArgs = @('test', '--manifest-path', $cargoManifest, '--lib', '--no-run', '--message-format=json')
$cargoArgs += @($layout.cargoArgs)
if ($LowMemory) {
    # Only FRIDAY's large test crate changes; retain cached dependency builds,
    # debug assertions and the full test selection on memory-limited machines.
    $cargoArgs += @(
        '--jobs', '1',
        '--config', 'profile.test.package.friday.debug=0',
        '--config', 'profile.test.package.friday.incremental=false'
    )
}
if ($TestCodegenUnits -gt 0) {
    # Explicit, opt-in test-crate trial; dependency and release profiles stay intact.
    $cargoArgs += @('--config', "profile.test.package.friday.codegen-units=$TestCodegenUnits")
}
$fridayOriginalEnvironment = @{}
try {
    if ($layout.external) {
        foreach ($entry in $layout.environment.PSObject.Properties) {
            $fridayOriginalEnvironment[$entry.Name] = [Environment]::GetEnvironmentVariable($entry.Name, 'Process')
            Set-Item -Path ("Env:{0}" -f $entry.Name) -Value ([string]$entry.Value)
        }
        $null = New-Item -ItemType Directory -Path $layout.environment.TEMP -Force
    }
    $executables = @(& cargo @cargoArgs | ForEach-Object {
        $message = $_ | ConvertFrom-Json
        if ($message.reason -eq 'compiler-message') {
            Write-Host $message.message.rendered
        } elseif ($message.reason -eq 'compiler-artifact' -and
            $message.target.name -eq 'friday_lib' -and $message.profile.test -and $message.executable) {
            $message.executable
        }
    })
    $cargoExitCode = $LASTEXITCODE
    if ($cargoExitCode -ne 0) { exit $cargoExitCode }
    if ($executables.Count -ne 1) {
        throw "Expected one friday_lib unit-test executable, found $($executables.Count)."
    }

    $testExecutable = $executables[0]
    Write-Host "Embedding Common Controls v6 into test runner: $testExecutable"
    & $ManifestTool -manifest $testManifest "-outputresource:$testExecutable;#1"
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    $testArgs = @($Filter, '--nocapture')
    if ($IncludeIgnored) { $testArgs += '--ignored' }
    if ($LowMemory) { $testArgs += @('--test-threads', '1') }
    & $testExecutable @testArgs
    exit $LASTEXITCODE
} finally {
    foreach ($name in $fridayOriginalEnvironment.Keys) {
        $previousValue = $fridayOriginalEnvironment[$name]
        if ($null -eq $previousValue) {
            Remove-Item -Path ("Env:{0}" -f $name) -ErrorAction SilentlyContinue
        } else {
            Set-Item -Path ("Env:{0}" -f $name) -Value $previousValue
        }
    }
}
