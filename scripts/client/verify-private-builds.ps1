# Inspect local, unpacked QA artifacts. No signing, uploading or publishing.
param(
    [Parameter(Mandatory)][string]$WindowsFolder,
    [Parameter(Mandatory)][string]$AndroidApk,
    [Parameter(Mandatory)][string]$AppleArchive,
    [Parameter(Mandatory)][string]$BuildTools,
    [ValidatePattern('^[a-fA-F0-9]{64}$')][string]$CandidateSigner,
    [ValidatePattern('^[a-fA-F0-9]{64}$')][string]$AlphaSigner,
    [ValidatePattern('^[a-fA-F0-9]{64}$')][string]$BetaSigner
)
$ErrorActionPreference = 'Stop'
$app = Join-Path $WindowsFolder 'resources/app'
$exe = Join-Path $WindowsFolder 'Felzy Beta.exe'
$player = Join-Path $app 'player/FelzyPlayer.exe'
$web = Join-Path $app 'web'
$expected = 'app.js','account.js','index.html','felzy-mark.png','shade.png'
if (Compare-Object $expected (Get-ChildItem -LiteralPath $web -Name)) { throw 'Unexpected web payload' }
foreach ($name in $expected) {
    $source = if ($name -eq 'app.js') { 'desktop.js' } else { $name }
    if ((Get-FileHash -LiteralPath (Join-Path $web $name)).Hash -ne
        (Get-FileHash -LiteralPath (Join-Path $PSScriptRoot "build/web/$source")).Hash) { throw "Stale $name" }
}
if ((Get-ChildItem -LiteralPath $app -Recurse -File | Where-Object Name -Match '^(servers|downloads|pending-downloads)\.bin$|\.(pfx|jks|keystore|mobileprovision)$')) {
    throw 'Unexpected private file in desktop package'
}
$apkInfo = & (Join-Path $BuildTools 'aapt.exe') dump badging $AndroidApk
if (@($CandidateSigner, $AlphaSigner, $BetaSigner | Where-Object { $_ }).Count -gt 1) { throw 'Choose one signing identity' }
$packageId = if ($BetaSigner) { 'com.timstephens24.felzy.dev' } elseif ($AlphaSigner) { 'com.timstephens24.felzy.alpha' } elseif ($CandidateSigner) { 'com.timstephens24.felzy' } else { 'com.timstephens24.felzy.rnlab' }
if ($LASTEXITCODE -or $apkInfo[0] -notmatch "name='$([regex]::Escape($packageId))' versionCode='(\d+)'") { throw 'Unexpected Android identity' }
$androidBuild = $Matches[1]
$cert = & (Join-Path $BuildTools 'apksigner.bat') verify --print-certs $AndroidApk
if ($LASTEXITCODE) { throw 'Invalid APK signature' }
if ($BetaSigner) {
    if (!($apkInfo -contains "application-label:'Felzy Beta'")) { throw "Unexpected beta application label" }
    if (($cert -match 'CN=Android Debug') -or !($cert -match "^Signer #1 certificate SHA-256 digest: $BetaSigner$")) {
        throw 'Unexpected beta signing certificate'
    }
    if ($apkInfo[0] -notmatch "versionName='1[.]0[.]0-beta[.]([1-9][0-9]{0,4})[+]build[.]([1-9][0-9]{0,2})'") {
        throw 'Unexpected beta version'
    }
    $baseCode = [int]$Matches[1] * 10000 + [int]$Matches[2]
    $abi = ($apkInfo -match '^native-code:') -replace "^native-code: '([^']+)'$", '$1'
    $offset = @{'armeabi-v7a'=1000; 'arm64-v8a'=2000; 'x86_64'=4000}["$abi"]
    if (!$offset -or [int]$androidBuild -ne ($baseCode + $offset) -or ($apkInfo -match '^application-debuggable')) {
        throw 'Unexpected beta architecture, version code or debug flag'
    }
}
if ($AlphaSigner -and (($cert -match 'CN=Android Debug') -or !($cert -match "^Signer #1 certificate SHA-256 digest: $AlphaSigner$"))) {
    throw 'Unexpected alpha signing certificate'
}
if ($CandidateSigner -and !($cert -match "^Signer #1 certificate SHA-256 digest: $CandidateSigner$")) {
    throw 'Unexpected candidate signing certificate'
}
$appleHash = (Get-FileHash -LiteralPath $AppleArchive).Hash
$check = Get-Content -Raw -LiteralPath (Join-Path (Split-Path $AppleArchive) 'checksum.json') | ConvertFrom-Json
if ($appleHash -ne $check.Hash) { throw 'Apple archive hash mismatch' }
$entries = tar.exe -tf $AppleArchive
if ($LASTEXITCODE -or !($entries -match 'FelzyPortable\.app/_CodeSignature/CodeResources$')) { throw 'Missing Apple signature data' }
[ordered]@{
    Distribution = 'Private QA only'
    Windows = (Get-Content -Raw -LiteralPath (Join-Path $app 'package.json') | ConvertFrom-Json).version
    WindowsSignature = (Get-AuthenticodeSignature -LiteralPath $exe).Status.ToString()
    AndroidIdentity = $packageId
    AndroidBuild = $androidBuild
    AndroidDebugCertificate = [bool]($cert -match 'CN=Android Debug')
    AndroidSHA256 = (Get-FileHash -LiteralPath $AndroidApk).Hash
    AppleArchiveSHA256 = $appleHash
    PlayerSHA256 = (Get-FileHash -LiteralPath $player).Hash
    DesktopBundleSHA256 = (Get-FileHash -LiteralPath (Join-Path $web 'app.js')).Hash
} | ConvertTo-Json
