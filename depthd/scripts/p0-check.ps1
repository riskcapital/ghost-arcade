# P0 check on a real Kinect v1, Windows edition of p0-check.sh.
#   powershell -File depthd\scripts\p0-check.ps1 [-Out DIR] [-SoakSecs N]
# 1. builds ga-depthd + ga-depth-view (libusb from GA_LIBUSB_DIR, or the
#    pinned release that scripts/build-depthd.mjs fetches into depthd/vendor)
# 2. starts ga-depthd and waits for the Kinect
# 3. saves a still (depth | RGB) to OUT\still.ppm
# 4. soaks for SoakSecs (default 1800 = 30 min): per-second fps/gaps to soak.csv, PASS/FAIL
# The Kinect needs the libusbK driver (Zadig) and its power adapter first.
param([string]$Out = "", [int]$SoakSecs = 1800)
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $PSScriptRoot
$repo = Split-Path -Parent $here
if (-not $Out) { $Out = Join-Path $here 'p0-out' }
New-Item -ItemType Directory -Force $Out | Out-Null

if (-not $env:GA_LIBUSB_DIR) {
    # The build script fetches and checks the pinned libusb release.
    node (Join-Path $repo 'scripts\build-depthd.mjs') --arch=host
    $env:GA_LIBUSB_DIR = (Get-ChildItem (Join-Path $here 'vendor') -Directory -Filter 'libusb-win-*' | Select-Object -First 1).FullName
}
cargo build --manifest-path (Join-Path $here 'Cargo.toml') --release --quiet
if ($LASTEXITCODE -ne 0) { throw 'build failed' }
$bin = Join-Path $here 'target\release'

$log = Join-Path $Out 'depthd.log'
$p = Start-Process -FilePath (Join-Path $bin 'ga-depthd.exe') -RedirectStandardOutput $log -NoNewWindow -PassThru
try {
    Write-Host "waiting for the Kinect (log: $log)..."
    $opened = $false
    for ($i = 0; $i -lt 60 -and -not $opened; $i++) {
        Start-Sleep -Seconds 1
        $opened = (Test-Path $log) -and (Select-String -Path $log -Pattern '"event":"open"' -Quiet)
    }
    if (-not $opened) { Write-Host 'no Kinect opened:'; Get-Content $log; exit 1 }
    Select-String -Path $log -Pattern '"event":"open"' | Select-Object -First 1 | ForEach-Object { $_.Line }
    & (Join-Path $bin 'ga-depth-view.exe') --snapshot (Join-Path $Out 'still.ppm')
    if ($LASTEXITCODE -ne 0) { exit 1 }
    Write-Host "soaking for $SoakSecs s..."
    & (Join-Path $bin 'ga-depth-view.exe') --soak $SoakSecs --csv (Join-Path $Out 'soak.csv') | Tee-Object -FilePath (Join-Path $Out 'soak-result.txt')
    exit $LASTEXITCODE
} finally {
    if (-not $p.HasExited) { Stop-Process -Id $p.Id -Force }
}
