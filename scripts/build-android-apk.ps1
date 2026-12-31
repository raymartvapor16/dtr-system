<#
.SYNOPSIS
  Builds the Universal DTR Scanner Android APK installer package (with embedded native SQLite)
  and publishes it to public/downloads/universal-dtr-scanner.apk and release/universal-dtr-scanner.apk.
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\build-android-apk.ps1
#>
param(
  [ValidateSet('debug', 'release')]
  [string]$Variant = 'debug'
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

Write-Host "[1/4] Building production web bundle..." -ForegroundColor Cyan
npm run build
if ($LASTEXITCODE -ne 0) { throw "Web build failed." }

Write-Host "[2/4] Syncing Capacitor Android native project (SQLite, Camera, Filesystem)..." -ForegroundColor Cyan
npx cap sync android
if ($LASTEXITCODE -ne 0) { throw "Capacitor sync failed." }

# Verify Java 17+ and Android SDK
$javaVer = & java -version 2>&1 | Select-Object -First 1
Write-Host "Detected Java: $javaVer" -ForegroundColor Gray
if (-not $env:ANDROID_HOME -and -not (Test-Path "$env:LOCALAPPDATA\Android\Sdk")) {
  throw "Android SDK not found. Install Android Studio (SDK + JDK 17+) or run the included GitHub Actions workflow (.github/workflows/build-android-apk.yml) to build the APK in the cloud."
}

Write-Host "[3/4] Compiling Android APK ($Variant) via Gradle..." -ForegroundColor Cyan
Push-Location "$root\android"
try {
  $task = if ($Variant -eq 'release') { 'assembleRelease' } else { 'assembleDebug' }
  .\gradlew.bat $task
  if ($LASTEXITCODE -ne 0) { throw "Gradle $task failed." }
} finally {
  Pop-Location
}

$apkSource = if ($Variant -eq 'release') {
  "$root\android\app\build\outputs\apk\release\app-release-unsigned.apk"
} else {
  "$root\android\app\build\outputs\apk\debug\app-debug.apk"
}

if (-not (Test-Path $apkSource)) {
  throw "Expected APK not found at $apkSource"
}

Write-Host "[4/4] Publishing downloadable APK installer..." -ForegroundColor Cyan
New-Item -ItemType Directory -Force -Path "$root\public\downloads" | Out-Null
New-Item -ItemType Directory -Force -Path "$root\release" | Out-Null

Copy-Item $apkSource "$root\public\downloads\universal-dtr-scanner.apk" -Force
Copy-Item $apkSource "$root\release\universal-dtr-scanner.apk" -Force

Write-Host ""
Write-Host "SUCCESS! Android APK installer ready:" -ForegroundColor Green
Write-Host "  - $root\release\universal-dtr-scanner.apk"
Write-Host "  - $root\public\downloads\universal-dtr-scanner.apk (served automatically by the in-app Download button)"
