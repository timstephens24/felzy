# Compile a test variant that redirects both shortcuts and skips uninstaller registration.
param([Parameter(Mandatory)][string]$Source)
$ErrorActionPreference = 'Stop'
$sourcePath = (Resolve-Path -LiteralPath $Source).Path
$work = Join-Path ([IO.Path]::GetTempPath()) "FelzySetup-$([guid]::NewGuid())"
$target = Join-Path $work 'Test Install'
$product = (Get-Content -LiteralPath "$sourcePath/resources/app/package.json" -Raw | ConvertFrom-Json).productName
$exe = "$product.exe"
$info = (Get-Item -LiteralPath "$sourcePath/$exe").VersionInfo
if ($info.ProductName -ne $product -or $info.FileDescription -ne $product -or $info.OriginalFilename -ne $exe) {
    throw 'Unexpected launcher branding'
}
$shell = New-Object -ComObject WScript.Shell
$setup = & "$PSScriptRoot/windows-installer.ps1" -Source $sourcePath -Destination $work -SmokeTest
New-Item -ItemType Directory -Path "$target/empty/nested" -Force | Out-Null
foreach ($task in @('', '/TASKS=starticon,desktopicon','/TASKS=desktopicon','/TASKS=starticon')) {
    $argsForSetup = "/VERYSILENT /NORESTART /SUPPRESSMSGBOXES /DIR=""$target"" $task"
    $proc = Start-Process -WindowStyle Hidden -FilePath $setup -ArgumentList $argsForSetup -Wait -PassThru
    if ($proc.ExitCode) { throw "Setup failed with code $($proc.ExitCode)" }
    if ((Get-FileHash "$target/$exe").Hash -ne (Get-FileHash "$sourcePath/$exe").Hash) {
        throw 'Installed executable differs from the input'
    }
    foreach ($folder in @('TestStart','TestDesktop')) {
        $path = "$target/$folder/$product.lnk"
        if (($folder -eq 'TestDesktop' -and $task -notmatch 'desktopicon') -or
            ($folder -eq 'TestStart' -and $task -and $task -notmatch 'starticon')) {
            if (Test-Path $path) { throw "Unexpected shortcut $folder" }
            continue
        }
        if (!(Test-Path $path)) { throw "Missing shortcut $folder" }
        $link = $shell.CreateShortcut($path)
        if ($link.TargetPath -ne "$target\$exe" -or $link.WorkingDirectory -ne $target -or
            $link.IconLocation -notlike "$target\resources\app\icon.ico*") {
            throw "Incorrect shortcut $folder"
        }
    }
    if (!$task) { Set-Content -LiteralPath "$target/keep.txt" -Value 'keep' }
    elseif ((Get-Content "$target/keep.txt") -ne 'keep') { throw 'Upgrade removed unrelated data' }
}
foreach ($scenario in @('Foreign','Redirect')) {
    $folder = Join-Path $work "$scenario-$([guid]::NewGuid())"
    New-Item -ItemType Directory -Path "$folder/nested" -Force | Out-Null
    if ($scenario -eq 'Foreign') {
        Set-Content -LiteralPath "$folder/nested/unrelated.txt" -Value 'keep'
    } else {
        New-Item -ItemType Junction -Path "$folder/link" -Target "$folder/nested" | Out-Null
    }
    $proc = Start-Process -WindowStyle Hidden -FilePath $setup -ArgumentList "/VERYSILENT /NORESTART /SUPPRESSMSGBOXES /DIR=""$folder"" /LOG=""$folder.log""" -Wait -PassThru
    if (!$proc.ExitCode -or (Test-Path "$folder/$exe") -or !(Select-String -LiteralPath "$folder.log" -SimpleMatch 'unrelated files or a redirected path')) {
        throw "Unsafe directory check failed for $scenario"
    }
    Write-Output "PASS $scenario"
}
Write-Output "PASS $product branding, empty folders, shortcut defaults and upgrade choices in $work"
