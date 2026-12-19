param(
    [Parameter(Mandatory)][string]$Source,
    [Parameter(Mandatory)][string]$Destination,
    [switch]$SmokeTest
)
$ErrorActionPreference = 'Stop'
$sourcePath = (Resolve-Path -LiteralPath $Source).Path
$manifest = Get-Content -LiteralPath "$sourcePath/resources/app/package.json" -Raw | ConvertFrom-Json
if ($manifest.productName -ne 'Felzy Beta' -or $manifest.version -notmatch '^1\.0\.0-beta\.[1-9]\d*(?:\.[1-9]\d*)?$' -or
    [string]$manifest.buildNumber -notmatch '^[1-9]\d{0,2}$') {
    throw 'Expected a versioned Felzy Beta payload'
}
$number = $manifest.buildNumber
$compiler = @(
    "$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe"
    "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe"
    (Get-Command ISCC.exe -ErrorAction SilentlyContinue).Source
) | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -First 1
if (!$compiler) { throw 'Install Inno Setup 6 to package Windows builds' }
python "$PSScriptRoot/../client/check-package.py" windows "$sourcePath" | Out-Host
if ($LASTEXITCODE) { throw 'Windows payload verification failed' }
$output = (New-Item -ItemType Directory -Path $Destination -Force).FullName
if (($output + '\').StartsWith($sourcePath + '\', [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Place the installer outside the payload'
}
$version = $manifest.version
$options = @('/Qp', "/DPayload=$sourcePath", "/DOutput=$output", "/DVersion=$version", "/DBuild=$number")
if ($SmokeTest) { $options += '/DSmokeTest' }
& $compiler @options "$PSScriptRoot/windows-beta.iss" | Out-Host
if ($LASTEXITCODE) { throw 'Installer compilation failed' }
(Get-Item -LiteralPath "$output/Felzy-Beta-$version-windows-x64-Setup.exe").FullName
