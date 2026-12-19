# Compile a test variant that redirects both shortcuts and skips uninstaller registration.
param([Parameter(Mandatory)][string]$Source)
$ErrorActionPreference = 'Stop'
$sourcePath = (Resolve-Path -LiteralPath $Source).Path
$work = Join-Path ([IO.Path]::GetTempPath()) "FelzySetup-$([guid]::NewGuid())"
$target = Join-Path $work 'Test Install'
$exe = 'Felzy Beta.exe'
$shell = New-Object -ComObject WScript.Shell
$setup = & "$PSScriptRoot/windows-installer.ps1" -Source $sourcePath -Destination $work -SmokeTest
foreach ($task in @('', '/TASKS=desktopicon')) {
    $argsForSetup = "/VERYSILENT /NORESTART /SUPPRESSMSGBOXES /DIR=""$target"" $task"
    $proc = Start-Process -FilePath $setup -ArgumentList $argsForSetup -Wait -PassThru
    if ($proc.ExitCode) { throw "Setup failed with code $($proc.ExitCode)" }
    if ((Get-FileHash "$target/$exe").Hash -ne (Get-FileHash "$sourcePath/$exe").Hash) {
        throw 'Installed executable differs from the input'
    }
    foreach ($folder in @('TestStart','TestDesktop')) {
        $path = "$target/$folder/Felzy Beta.lnk"
        if ($folder -eq 'TestDesktop' -and !$task) {
            if (Test-Path $path) { throw 'Default setup created a desktop shortcut' }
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
Write-Output "PASS default setup, desktop opt-in and in-place update in $work"
