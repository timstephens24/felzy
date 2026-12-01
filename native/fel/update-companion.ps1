# Refresh only the diagnostic companion; preserve the existing patched mpv/FFmpeg.
[CmdletBinding()]
param(
    [string]$InputAar = "$env:LOCALAPPDATA\Felzy\mpv-onn-companion\mpv-android-fel-onn.aar",
    [string]$Libdovi = "$env:USERPROFILE\Documents\felzy\build\app\libdovi\armeabi-v7a\lib\libdovi.a",
    [string]$OutputAar = "$env:LOCALAPPDATA\Felzy\mpv-onn-companion\mpv-android-fel-info.aar"
)
$ErrorActionPreference = 'Stop'
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$sdkRoot = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { "$env:LOCALAPPDATA\Android\sdk" }
$ndkRoot = Get-ChildItem -LiteralPath (Join-Path $sdkRoot 'ndk') -Directory | Sort-Object Name -Descending | Select-Object -First 1
$cmakeExe = Get-ChildItem -Path (Join-Path $sdkRoot 'cmake\*\bin\cmake.exe') | Sort-Object FullName -Descending | Select-Object -First 1
foreach ($required in @($InputAar, $Libdovi)) {
    if (!(Test-Path -LiteralPath $required -PathType Leaf)) { throw "Missing $required. Supply -InputAar and -Libdovi for your existing native build." }
}
if (!$ndkRoot -or !$cmakeExe) { throw 'Install Android NDK and CMake through Android Studio SDK Tools.' }
if ([IO.Path]::GetFullPath($InputAar) -eq [IO.Path]::GetFullPath($OutputAar)) { throw 'Choose a separate output AAR; the input is preserved.' }
$buildRoot = Join-Path $repoRoot 'build\fel-info-companion'
& $cmakeExe.FullName -S (Join-Path $repoRoot 'android\mpv\src\main\cpp') -B $buildRoot -G Ninja `
    "-DCMAKE_MAKE_PROGRAM=$($cmakeExe.DirectoryName)\ninja.exe" `
    "-DCMAKE_TOOLCHAIN_FILE=$($ndkRoot.FullName)\build\cmake\android.toolchain.cmake" `
    '-DANDROID_ABI=armeabi-v7a' '-DANDROID_PLATFORM=android-26' '-DCMAKE_BUILD_TYPE=RelWithDebInfo' "-DFELZY_LIBDOVI=$Libdovi"
if ($LASTEXITCODE) { throw 'Companion configuration failed.' }
& $cmakeExe.FullName --build $buildRoot --target felzy_dvfel felzy_mpv_control
if ($LASTEXITCODE) { throw 'Companion compilation failed.' }
Add-Type -AssemblyName System.IO.Compression.FileSystem
$outputDirectory = Split-Path -Parent ([IO.Path]::GetFullPath($OutputAar))
[IO.Directory]::CreateDirectory($outputDirectory) | Out-Null
$temporaryAar = Join-Path $outputDirectory ([IO.Path]::GetRandomFileName() + '.aar')
Copy-Item -LiteralPath $InputAar -Destination $temporaryAar
try {
    $archive = [IO.Compression.ZipFile]::Open($temporaryAar, [IO.Compression.ZipArchiveMode]::Update)
    try {
        foreach ($libraryName in @('libfelzy_dvfel.so', 'libfelzy_mpv_control.so')) {
            $entryName = "jni/armeabi-v7a/$libraryName"
            $entry = $archive.GetEntry($entryName)
            if ($entry) { $entry.Delete() }
            [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, (Join-Path $buildRoot $libraryName), $entryName) | Out-Null
        }
    } finally { $archive.Dispose() }
    Move-Item -LiteralPath $temporaryAar -Destination $OutputAar -Force
} finally {
    if (Test-Path -LiteralPath $temporaryAar) { Remove-Item -LiteralPath $temporaryAar }
}
$checksum = (Get-FileHash -LiteralPath $OutputAar -Algorithm SHA256).Hash.ToLowerInvariant()
Write-Output "Updated companion: $OutputAar"
Write-Output "Use these arguments with your usual local Gradle build:"
Write-Output "-Pfelzy.nativeFel=true -Pfelzy.mpvAar=$OutputAar -Pfelzy.mpvAarSha256=$checksum"
