# Build only. Never install or publish, and never leave an old APK at the install path after failure.
[CmdletBinding()]
param(
    [switch]$RefreshCompanion,
    [string]$FelAar = "$env:LOCALAPPDATA\Felzy\mpv-onn-companion\mpv-android-fel-info.aar"
)
$ErrorActionPreference = 'Stop'
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
if (!$env:JAVA_HOME) { $env:JAVA_HOME = 'C:\Program Files\Android\Android Studio\jbr' }
if (!$env:ANDROID_HOME) { $env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\sdk" }
Push-Location $repoRoot
try {
    $apkFile = Join-Path $repoRoot 'android\app\build\outputs\apk\debug\app-android-armeabi-v7a-debug.apk'
    if (Test-Path -LiteralPath $apkFile) { Remove-Item -LiteralPath $apkFile }
    if ($RefreshCompanion) {
        & (Join-Path $repoRoot 'native\fel\update-companion.ps1') -OutputAar $FelAar
    }
    if (!(Test-Path -LiteralPath $FelAar -PathType Leaf)) { throw "Missing FEL AAR: $FelAar. Run with -RefreshCompanion first." }
    $felHash = (Get-FileHash -LiteralPath $FelAar -Algorithm SHA256).Hash.ToLowerInvariant()
    & (Join-Path $repoRoot 'gradlew.bat') :app-android:assembleDebug `
        '-Pplezy.abiSplits=true' '-Pfelzy.nativeFel=true' "-Pfelzy.mpvAar=$FelAar" "-Pfelzy.mpvAarSha256=$felHash"
    if ($LASTEXITCODE -ne 0) { throw 'Android build failed. No APK should be installed.' }
    if (!(Test-Path -LiteralPath $apkFile -PathType Leaf)) { throw "Build did not produce the expected APK: $apkFile" }
    Write-Output "Ready to install on Cube, Onn and Homatics: $apkFile"
    Get-FileHash -LiteralPath $apkFile -Algorithm SHA256
} finally { Pop-Location }
