param([Parameter(Mandatory)][string]$Source, [switch]$DesktopIcon)
$ErrorActionPreference = 'Stop'
$Source = (Resolve-Path -LiteralPath $Source).Path
$parent = Join-Path $env:LOCALAPPDATA 'Programs'
$target = Join-Path $parent 'Felzy Beta'
$exe = 'Felzy Beta.exe'
$manifest = Get-Content "$Source/resources/app/package.json" -Raw | ConvertFrom-Json
if ($manifest.productName -ne 'Felzy Beta' -or $manifest.version -notmatch '-beta\.') { throw 'Expected Felzy Beta' }
if (Get-Process 'Felzy Beta','FelzyPlayer' -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$target\*" }) {
    throw 'Close Felzy Beta before updating.'
}
if (Test-Path -LiteralPath $target) {
    if ((Get-Item $target).LinkType -or !(Test-Path "$target/$exe") -or
        (Get-Content "$target/resources/app/package.json" -Raw | ConvertFrom-Json).productName -ne 'Felzy Beta') {
        throw 'Unexpected installation folder'
    }
}
$stage = "$target.new-$([guid]::NewGuid())"
$old = "$target.old-$([guid]::NewGuid())"
New-Item -ItemType Directory -Path $parent -Force | Out-Null
Copy-Item -LiteralPath $Source -Destination $stage -Recurse
foreach ($file in $exe,'resources/app/icon.ico','resources/app/player/FelzyPlayer.exe','resources/app/jre/bin/java.exe','resources/app/web/app.js') {
    if ((Get-FileHash "$stage/$file").Hash -ne (Get-FileHash "$Source/$file").Hash) { throw "Copy failed for $file" }
}
if (Test-Path $target) { Move-Item -LiteralPath $target -Destination $old }
try { Move-Item -LiteralPath $stage -Destination $target }
catch {
    if (Test-Path $old) { Move-Item -LiteralPath $old -Destination $target }
    throw
}
$folders = @('Programs')
if ($DesktopIcon) { $folders += 'Desktop' }
foreach ($folder in $folders) {
    $link = Join-Path ([Environment]::GetFolderPath($folder)) 'Felzy Beta.lnk'
    $shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($link)
    $shortcut.TargetPath = Join-Path $target $exe
    $shortcut.WorkingDirectory = $target
    $shortcut.Arguments = ''
    $shortcut.IconLocation = "$target\resources\app\icon.ico,0"
    $shortcut.Save()
}
if (Test-Path $old) { Remove-Item -LiteralPath $old -Recurse -Force }
Write-Output "Installed $($manifest.version) in $target"
