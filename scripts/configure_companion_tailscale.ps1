# Configure private Tailscale HTTPS for an already-running FRIDAY companion.
$ErrorActionPreference = 'Stop'
$companionRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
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
$deployedScripts = Join-Path $companionRoot 'src-tauri/target/release/_up_/scripts'
if (Test-Path -LiteralPath $deployedScripts -PathType Container) {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'companion_gateway.py') -Destination (Join-Path $deployedScripts 'companion_gateway.py')
    Copy-Item -LiteralPath $settingsPath -Destination (Join-Path $deployedScripts 'companion-local.json')
}
Write-Output ('Private companion address: https://' + $companionDns)
Write-Output 'Reload the gateway by stopping and enabling Android companion in FRIDAY settings. Use the fresh pairing code.'
