param([Parameter(Mandatory)][ValidateRange(1,999)][int]$Build, [switch]$NoInstall, [switch]$Stable)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
Set-Location "$PSScriptRoot/../.."
$mpv = 'desktop/mpv/build/mpv/x86_64'
if (!(Test-Path -LiteralPath "$env:FELZY_WINDOWS_MPV/libmpv-2.dll")) { throw 'Missing Windows mpv input' }
New-Item -ItemType Directory -Path $mpv -Force | Out-Null
Copy-Item -LiteralPath "$env:FELZY_WINDOWS_MPV/libmpv-2.dll","$env:FELZY_WINDOWS_MPV/licenses" -Destination $mpv -Recurse -Force
./gradlew.bat --no-configuration-cache -I build/client/android/export.gradle -I build/client/portable/cast/export.gradle :shared:exportLabCore :shared:exportCast
$install = !$env:CI -and !$env:GITHUB_ACTIONS -and !$NoInstall
$out = Join-Path (Get-Location) $(if ($Stable) { 'stable-output' } else { 'beta-output' })
if (!$env:CI -and !$env:GITHUB_ACTIONS) {
    $out = Join-Path $out "windows-$Build-$([guid]::NewGuid())"
}
New-Item -ItemType Directory -Path $out | Out-Null
Set-Location build/client/portable
node web.cjs
node test-production.cjs --built
$edition = if ($Stable) { @{StableVersion='1.0.1'} } else { @{BetaVersion='1.0.1-beta.1'} }
./package-windows.ps1 -Destination "$out/Felzy" @edition -Build $Build
python ../check-package.py windows "$out/Felzy"
if (!$env:CI -and !$env:GITHUB_ACTIONS) {
    $setup = & "$PSScriptRoot/windows-installer.ps1" -Source "$out/Felzy" -Destination $out
    Write-Output "Installer: $setup"
    if ($install) {
        $process = Start-Process -FilePath $setup -ArgumentList '/VERYSILENT','/NORESTART','/SUPPRESSMSGBOXES' -Wait -PassThru
        if ($process.ExitCode) { throw "Setup failed with code $($process.ExitCode)" }
    }
}
