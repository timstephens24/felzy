# Run after building web.cjs. Produces an unpacked, private Windows package.
[CmdletBinding(DefaultParameterSetName="Beta")]
param([Parameter(Mandatory)][string]$Destination, [ValidateRange(1,2147483647)][int]$Build = 6,
    [Parameter(ParameterSetName="Beta")][ValidatePattern('^1[.]0[.][01]-beta[.][1-9][0-9]*(?:[.][1-9][0-9]*)?$')][string]$BetaVersion,
    [Parameter(Mandatory,ParameterSetName="Stable")][ValidatePattern('^[0-9]+[.][0-9]+[.][0-9]+$')][string]$StableVersion)
$product = if ($StableVersion) { 'Felzy' } else { 'Felzy Beta' }
$ErrorActionPreference = 'Stop'
$runtime = Join-Path $PSScriptRoot 'build/electron'
$archive = 'electron-v45.7.0-win32-x64.zip'
$digest = '911cf1d9f6f0af55971f53a3e316b5c22706eaba6c54095f976446932c3cfd82'
if (Test-Path -LiteralPath $Destination) { throw 'Choose a new output directory' }
New-Item -ItemType Directory -Force -Path $runtime | Out-Null
$zip = Join-Path $runtime $archive
if (!(Test-Path -LiteralPath $zip)) {
    Invoke-WebRequest "https://github.com/electron/electron/releases/download/v45.7.0/$archive" -OutFile $zip
}
if ((Get-FileHash -LiteralPath $zip).Hash -ne $digest) { throw 'Electron checksum mismatch' }
New-Item -ItemType Directory -Path $Destination | Out-Null
tar.exe -xf $zip -C $Destination
if ($LASTEXITCODE) { throw 'Electron extraction failed' }
# The stock Electron launcher is not part of Felzy.
Remove-Item -LiteralPath (Join-Path $Destination 'resources/default_app.asar')
Rename-Item -LiteralPath (Join-Path $Destination 'electron.exe') -NewName "$product.exe"
$app = Join-Path $Destination 'resources/app'
New-Item -ItemType Directory -Path $app | Out-Null
$version = if ($StableVersion) { $StableVersion } elseif ($BetaVersion) { $BetaVersion } else { "1.0.1-beta.1" }
[ordered]@{name='felzy-home';productName=$product;version=$version;buildNumber=$Build;main='desktop.cjs'} | ConvertTo-Json -Compress |
    Set-Content -LiteralPath (Join-Path $app 'package.json') -Encoding ascii
foreach ($name in 'desktop.cjs','profile-link.cjs','profile-host.cjs','windows-profile.cjs','services.cjs','downloads.cjs','accounts.cjs','library.cjs','dvr.cjs','native.cjs','preferences.js','serverAddress.js','vod.cjs','hls-license.txt','openwatchparty-license.txt','react-license.txt','live.cjs','cast.cjs','receiver.cjs','account.html') {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot $name) -Destination $app
}
& "$PSScriptRoot/windows-branding.ps1" -Destination $Destination
# Never ship the fixture renderer, sample videos or stale files from a previous build.
$web = Join-Path $app 'web'
New-Item -ItemType Directory -Path $web | Out-Null
foreach ($name in 'index.html','account.js','felzy-mark.png','shade.png') {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot "build/web/$name") -Destination $web
}
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'build/web/desktop.js') -Destination (Join-Path $web 'app.js')
if ($StableVersion) {
    foreach ($file in 'account.html','web/index.html','web/account.js','web/app.js') {
        $path = Join-Path $app $file
        $content = [IO.File]::ReadAllText($path)
        [IO.File]::WriteAllText($path, $content.Replace('Felzy Beta', $product))
    }
}
$player = Join-Path $app 'player'
$mpv = Join-Path $PSScriptRoot '../../../desktop/mpv/build/mpv/x86_64'
$dll = Join-Path $mpv 'libmpv-2.dll'
if ((Get-FileHash -LiteralPath $dll).Hash -ne 'DB39F37DF07386E10CEDC959F200FA38C1A07349BEFBE4634BF23FAD12E6FD87') { throw 'Unexpected libmpv build' }
New-Item -ItemType Directory -Path $player | Out-Null
Copy-Item -LiteralPath $dll -Destination $player
Copy-Item -LiteralPath (Join-Path $PSScriptRoot '../../../android/mpv/src/main/assets/shaders') -Destination $player -Recurse
$java = if ($env:JAVA_HOME) { Join-Path $env:JAVA_HOME 'bin/java.exe' } else { 'java.exe' }
Copy-Item -LiteralPath "$PSScriptRoot/../android/generated/cast" -Destination "$app/cast" -Recurse
$castRuntime = $env:FELZY_CAST_JRE
if (!$castRuntime -or !(Test-Path "$castRuntime/bin/java.exe")) { throw 'Set FELZY_CAST_JRE to the Windows x64 Java 21 runtime' }
Copy-Item -LiteralPath $castRuntime -Destination "$app/jre" -Recurse
& $java -cp "$PSScriptRoot/../android/generated/runtime/*" "$PSScriptRoot/ExportAmbient.java" "$player/shaders/ambient.glsl"
if ($LASTEXITCODE) { throw 'Export the shared client core before packaging the player' }
Copy-Item -LiteralPath (Join-Path $mpv 'licenses') -Destination $player -Recurse
& "$env:windir/Microsoft.NET/Framework64/v4.0.30319/csc.exe" /nologo /optimize+ /nowarn:0649 /platform:x64 /target:exe "/win32icon:$app/icon.ico" "/out:$player/FelzyPlayer.exe" /reference:System.Web.Extensions.dll /reference:System.Windows.Forms.dll /reference:System.Drawing.dll "$PSScriptRoot\NativePlayer.cs" "$PSScriptRoot\WindowsOutput.cs"
if ($LASTEXITCODE) { throw 'Native player build failed' }
Get-Item -LiteralPath (Join-Path $Destination "$product.exe") | Select-Object FullName
