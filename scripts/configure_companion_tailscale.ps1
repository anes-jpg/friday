# Configure private Tailscale HTTPS for an already-running FRIDAY companion.
param(
    [string]$TargetDir = '',
    [string]$PythonPath = ''
)
$ErrorActionPreference = 'Stop'
$companionRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
if (-not $PythonPath) { $PythonPath = Join-Path $companionRoot '.companion-venv/Scripts/python.exe' }
if (-not (Test-Path -LiteralPath $PythonPath -PathType Leaf)) {
    throw 'Release layout selection needs an existing Python interpreter to validate build provenance.'
}
$layoutArguments = @()
if ($TargetDir) { $layoutArguments += @('--target-dir', $TargetDir) }
$layoutOutput = & $PythonPath (Join-Path $PSScriptRoot 'native_build_layout.py') @layoutArguments
if ($LASTEXITCODE -ne 0) { throw 'Native release build layout selection failed.' }
$layout = ($layoutOutput -join "`n") | ConvertFrom-Json
$releaseDir = [IO.Path]::GetFullPath([string]$layout.releaseDir)
$provenancePath = Join-Path $releaseDir 'build-provenance.json'
if (-not (Test-Path -LiteralPath $provenancePath -PathType Leaf)) {
    throw "Selected release has no build provenance: $provenancePath"
}
$provenance = Get-Content -LiteralPath $provenancePath -Raw -Encoding UTF8 | ConvertFrom-Json
$expectedLayout = [pscustomobject][ordered]@{
    mode = $(if ($layout.external) { 'external' } else { 'workspace' })
    targetDir = ([string]$layout.targetDir).Replace('\', '/')
    buildDir = ([string]$layout.buildDir).Replace('\', '/')
    targetTriple = $layout.targetTriple
    releaseDir = ([string]$layout.releaseDir).Replace('\', '/')
}
$recordedLayout = $provenance.PSObject.Properties['buildLayout']
if (-not $recordedLayout -or $null -eq $recordedLayout.Value -or
    @($recordedLayout.Value.PSObject.Properties).Count -ne @($expectedLayout.PSObject.Properties).Count) {
    throw 'Selected release provenance has a missing or unexpected buildLayout.'
}
foreach ($property in $expectedLayout.PSObject.Properties) {
    $recordedProperty = $recordedLayout.Value.PSObject.Properties[$property.Name]
    if (-not $recordedProperty -or [string]$recordedProperty.Value -cne [string]$property.Value) {
        if ($layout.external) {
            throw 'Selected external release provenance differs from the requested target directory.'
        }
        throw 'Selected workspace release provenance differs from the default layout.'
    }
}
$provenanceArguments = @('verify') + $layoutArguments
$null = & $PythonPath (Join-Path $PSScriptRoot 'release_build_provenance.py') @provenanceArguments
if ($LASTEXITCODE -ne 0) {
    throw 'Current native build provenance does not match the selected release layout.'
}
$deployedScripts = Join-Path $releaseDir '_up_/scripts'
if ($layout.external -and -not (Test-Path -LiteralPath $deployedScripts -PathType Container)) {
    throw "Selected external release does not contain packaged companion scripts: $deployedScripts"
}
$tailscaleCommand = (Get-Command tailscale -ErrorAction Stop).Source
$tailState = (& $tailscaleCommand status --json | ConvertFrom-Json)
if ($LASTEXITCODE -ne 0 -or $tailState.BackendState -ne 'Running') {
    throw 'Connect Tailscale on the laptop before configuring the companion.'
}
$companionDns = $tailState.Self.DNSName.TrimEnd('.')
if (-not $companionDns.EndsWith('.ts.net') -or $tailState.CertDomains -notcontains $companionDns) {
    throw 'Enable HTTPS Certificates in https://console.tailscale.com/admin/dns first.'
}
$serveState = (& $tailscaleCommand serve status --json | ConvertFrom-Json)
if ($LASTEXITCODE -ne 0) { throw 'Could not read the existing Tailscale Serve configuration.' }
$serveHostKey = $companionDns + ':443'
$existingWeb = $serveState.PSObject.Properties['Web']
$existingRoute = $null
if ($existingWeb) {
    $hostConfig = $existingWeb.Value.PSObject.Properties[$serveHostKey]
    if ($hostConfig) { $existingRoute = $hostConfig.Value.Handlers.PSObject.Properties['/'] }
}
if ($existingRoute -and $existingRoute.Value.Proxy -ne 'http://127.0.0.1:18420') {
    throw 'Another service already uses the root HTTPS address. Review that configuration before replacing it.'
}
if (-not $existingRoute) {
    & $tailscaleCommand serve --bg --https=443 --yes http://127.0.0.1:18420
    if ($LASTEXITCODE -ne 0) { throw 'Tailscale Serve could not be configured.' }
}
$companionSettings = @{
    remoteUrl = 'https://' + $companionDns
    apkPath = Join-Path $companionRoot 'android-client/app/build/outputs/apk/debug/app-debug.apk'
} | ConvertTo-Json
$settingsPath = Join-Path $PSScriptRoot 'companion-local.json'
Set-Content -LiteralPath $settingsPath -Value $companionSettings -Encoding UTF8
if (Test-Path -LiteralPath $deployedScripts -PathType Container) {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'companion_gateway.py') -Destination (Join-Path $deployedScripts 'companion_gateway.py')
    Copy-Item -LiteralPath $settingsPath -Destination (Join-Path $deployedScripts 'companion-local.json')
}
Write-Output ('Private companion address: https://' + $companionDns)
Write-Output 'Reload the gateway by stopping and enabling Android companion in FRIDAY settings. Use the fresh pairing code.'
