param(
    [Parameter(Mandatory)][string]$Source,
    [Parameter(Mandatory)][string]$Destination,
    [switch]$SmokeTest
)
$ErrorActionPreference = 'Stop'
$sourcePath = (Resolve-Path -LiteralPath $Source).Path
$manifest = Get-Content -LiteralPath "$sourcePath/resources/app/package.json" -Raw | ConvertFrom-Json
$stable = $manifest.productName -eq 'Felzy' -and $manifest.version -match '^\d+\.\d+\.\d+$'
$beta = $manifest.productName -eq 'Felzy Beta' -and $manifest.version -match '^1\.0\.[01]-beta\.[1-9]\d*(?:\.[1-9]\d*)?$'
if (!($stable -or $beta) -or
    [string]$manifest.buildNumber -notmatch '^[1-9]\d{0,2}$') {
    throw 'Expected a versioned Felzy payload'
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
$numericVersion = ($version -split '-')[0]
$options = @('/Qp', "/DNumericVersion=$numericVersion", "/DPayload=$sourcePath", "/DOutput=$output", "/DVersion=$version", "/DBuild=$number")
$prefix = 'Felzy-Beta'
if ($stable) { $options += '/DStable'; $prefix = 'Felzy' }
$header = Join-Path $output 'header.bmp'
$cleanup = Join-Path $output 'cleanup.iss'
Add-Type -AssemblyName System.Drawing
$icon = [Drawing.Icon]::new("$sourcePath/resources/app/icon.ico",256,256)
$bitmap = $icon.ToBitmap()
try { $bitmap.Save($header,[Drawing.Imaging.ImageFormat]::Bmp) }
finally { $bitmap.Dispose(); $icon.Dispose() }
# Only remove known package directories, deepest first, and only if empty.
Get-ChildItem -LiteralPath $sourcePath -Directory -Recurse | Sort-Object FullName -Descending | ForEach-Object {
    $path = $_.FullName.Substring($sourcePath.Length)
    if ($path -match '[{}"*?]') { throw 'Unsafe package directory name' }
    'Type: dirifempty; Name: "{app}' + $path + '"'
} | Set-Content -LiteralPath $cleanup -Encoding UTF8
$options += @("/DHeader=$header", "/DCleanup=$cleanup")
if ($SmokeTest) { $options += '/DSmokeTest' }
& $compiler @options "$PSScriptRoot/windows-beta.iss" | Out-Host
if ($LASTEXITCODE) { throw 'Installer compilation failed' }
(Get-Item -LiteralPath "$output/$prefix-$version-windows-x64-Setup.exe").FullName
