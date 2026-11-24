# Use the already-installed, pinned toolchain; never download a runtime here.
$ErrorActionPreference = 'Stop'
$filmRoot = $PSScriptRoot
$cliPath = 'C:/Users/anesx/AppData/Local/npm-cache/_npx/702923228c2ce1e6/node_modules/hyperframes/bin/hyperframes.mjs'
$ffmpegFolder = 'C:/Users/anesx/AppData/Local/Microsoft/WinGet/Packages/Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe/ffmpeg-9.0-full_build/bin'
$env:HYPERFRAMES_FFMPEG_PATH = Join-Path $ffmpegFolder 'ffmpeg.exe'
$env:HYPERFRAMES_FFPROBE_PATH = Join-Path $ffmpegFolder 'ffprobe.exe'
$env:HYPERFRAMES_BROWSER_PATH = 'C:/Users/anesx/.cache/hyperframes/chrome/chrome-headless-shell/win64-152.0.7977.30/chrome-headless-shell-win64/chrome-headless-shell.exe'
foreach ($toolPath in @($cliPath,$env:HYPERFRAMES_FFMPEG_PATH,$env:HYPERFRAMES_FFPROBE_PATH,$env:HYPERFRAMES_BROWSER_PATH)) {
  if (-not (Test-Path -LiteralPath $toolPath -PathType Leaf)) { throw "Installed tool missing: $toolPath" }
}
Set-Location -LiteralPath $filmRoot
New-Item -ItemType Directory -Path (Join-Path $filmRoot 'renders') -Force | Out-Null
& node ./build.mjs --export
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
foreach ($format in @('landscape','reels')) {
  & node $cliPath check "qa/render-inputs/$format" *> "qa/check-$format-render.log"
  if ($LASTEXITCODE -ne 0) { Get-Content "qa/check-$format-render.log" -Tail 35; exit $LASTEXITCODE }
  Get-Content "qa/check-$format-render.log" -Tail 5
}
Write-Output 'Rendering widescreen at 1920x1080 / 60fps / high quality / 2 workers.'
& node $cliPath render qa/render-inputs/landscape --output (Join-Path $filmRoot 'renders/friday-signal-16x9.mp4') --fps 60 --quality high --workers 2 --strict *> qa/render-landscape.log
if ($LASTEXITCODE -ne 0) { Get-Content qa/render-landscape.log -Tail 35; exit $LASTEXITCODE }
Get-Content qa/render-landscape.log -Tail 12
Write-Output 'Rendering Reels at 1080x1920 / 60fps / high quality / 2 workers.'
& node $cliPath render qa/render-inputs/reels --output (Join-Path $filmRoot 'renders/friday-signal-reels.mp4') --fps 60 --quality high --workers 2 --strict *> qa/render-reels.log
if ($LASTEXITCODE -ne 0) { Get-Content qa/render-reels.log -Tail 35; exit $LASTEXITCODE }
Get-Content qa/render-reels.log -Tail 12
