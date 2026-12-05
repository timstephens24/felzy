# Build only. Never install or publish, and never leave an old APK at the install path after failure.
[CmdletBinding()]
param(
    [switch]$RefreshCompanion,
    [ValidateSet('debug', 'harness')][string]$BuildType = 'debug',
    [ValidateRange(1, 2147483647)][int]$BetaBuild = 0,
    [string]$FelAar = "$env:LOCALAPPDATA\Felzy\mpv-onn-companion\mpv-android-fel-info.aar"
)
$ErrorActionPreference = 'Stop'
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
if (!$env:JAVA_HOME) { $env:JAVA_HOME = 'C:\Program Files\Android\Android Studio\jbr' }
if (!$env:ANDROID_HOME) { $env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\sdk" }
Push-Location $repoRoot
try {
    $counterPath = Join-Path $env:LOCALAPPDATA 'Felzy\beta-build-number.txt'
    $baseBuild = [int]([regex]::Match([IO.File]::ReadAllText((Join-Path $repoRoot 'version.xcconfig')), '(?m)^CURRENT_PROJECT_VERSION\s*=\s*(\d+)').Groups[1].Value)
    $lastBuild = if (Test-Path -LiteralPath $counterPath) { [int]([IO.File]::ReadAllText($counterPath).Trim()) } else { $baseBuild }
    if (!$PSBoundParameters.ContainsKey('BetaBuild')) { $BetaBuild = [Math]::Max($baseBuild, $lastBuild) + 1 }
    [IO.Directory]::CreateDirectory((Split-Path -Parent $counterPath)) | Out-Null
    [IO.File]::WriteAllText($counterPath, [string][Math]::Max($lastBuild, $BetaBuild))
    Write-Output "Building Felzy Beta build $BetaBuild ($BuildType)"
    $apkFile = Join-Path $repoRoot "android\app\build\outputs\apk\$BuildType\app-android-armeabi-v7a-$BuildType.apk"
    if (Test-Path -LiteralPath $apkFile) { Remove-Item -LiteralPath $apkFile }
    if ($RefreshCompanion) {
        & (Join-Path $repoRoot 'native\fel\update-companion.ps1') -OutputAar $FelAar
    }
    if (!(Test-Path -LiteralPath $FelAar -PathType Leaf)) { throw "Missing FEL AAR: $FelAar. Run with -RefreshCompanion first." }
    $felHash = (Get-FileHash -LiteralPath $FelAar -Algorithm SHA256).Hash.ToLowerInvariant()
    $assembleTask = if ($BuildType -eq 'harness') { ':app-android:assembleHarness' } else { ':app-android:assembleDebug' }
    & (Join-Path $repoRoot 'gradlew.bat') $assembleTask `
        '-Pplezy.abiSplits=true' '-Pfelzy.nativeFel=true' "-Pfelzy.betaBuild=$BetaBuild" "-Pfelzy.mpvAar=$FelAar" "-Pfelzy.mpvAarSha256=$felHash"
    if ($LASTEXITCODE -ne 0) { throw 'Android build failed. No APK should be installed.' }
    if (!(Test-Path -LiteralPath $apkFile -PathType Leaf)) { throw "Build did not produce the expected APK: $apkFile" }
    Write-Output "Ready to install on Cube, Onn and Homatics: $apkFile"
    Get-FileHash -LiteralPath $apkFile -Algorithm SHA256
} finally { Pop-Location }
