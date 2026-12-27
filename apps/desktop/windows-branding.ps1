# Apply edition resources to the unpacked Electron binary before signing.
param([Parameter(Mandatory)][string]$Destination)
$ErrorActionPreference = 'Stop'
$app = Join-Path $Destination 'resources/app'
$meta = Get-Content -LiteralPath "$app/package.json" -Raw | ConvertFrom-Json
$product = $meta.productName
if ($product -notin @('Felzy','Felzy Beta')) { throw 'Unknown edition' }
$exe = Join-Path $Destination "$product.exe"
$asset = if ($product -eq 'Felzy') { 'felzy-app-icon.png' } else { 'felzy-beta-app-icon.png' }
$cache = (New-Item -ItemType Directory -Force "$PSScriptRoot/build/electron").FullName
$archive = "$cache/rcedit-4.0.1.tgz"
if (!(Test-Path -LiteralPath $archive)) {
    Invoke-WebRequest https://registry.npmjs.org/rcedit/-/rcedit-4.0.1.tgz -OutFile $archive
}
if ((Get-FileHash $archive).Hash -ne 'A5C469283EA9D55727EEF46A27A0D57A0BEAE58F262B697545F1491C2CF56D0B') {
    throw 'Unexpected rcedit archive'
}
tar.exe -xf $archive -C $cache package/bin/rcedit-x64.exe package/LICENSE
if ($LASTEXITCODE) { throw 'Could not extract rcedit' }
Add-Type -AssemblyName System.Drawing
$art = "$PSScriptRoot/../../assets/branding/$asset"
if (!(Test-Path -LiteralPath $art)) { $art = "$PSScriptRoot/../../../assets/branding/$asset" }
$source = [Drawing.Image]::FromFile((Resolve-Path -LiteralPath $art).Path)
$sizes = 16,20,24,32,40,48,64,96,128,256
$writer = [IO.BinaryWriter]::new([IO.File]::Create("$app/icon.ico"))
try {
    $writer.Write([uint16]0)
    $writer.Write([uint16]1)
    $writer.Write([uint16]$sizes.Count)
    $offset = 6 + 16 * $sizes.Count
    $images = foreach ($size in $sizes) {
        $bitmap = [Drawing.Bitmap]::new($size,$size)
        $graphics = [Drawing.Graphics]::FromImage($bitmap)
        $stream = [IO.MemoryStream]::new()
        try {
            $graphics.InterpolationMode = [Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
            $graphics.DrawImage($source,0,0,$size,$size)
            $bitmap.Save($stream,[Drawing.Imaging.ImageFormat]::Png)
            $writer.Write([uint32](($size % 256) * 257))
            $writer.Write([uint16]1)
            $writer.Write([uint16]32)
            $writer.Write([uint32]$stream.Length)
            $writer.Write([uint32]$offset)
            $offset += $stream.Length
            ,$stream.ToArray()
        } finally { $graphics.Dispose(); $bitmap.Dispose(); $stream.Dispose() }
    }
    foreach ($image in $images) { $writer.Write([byte[]]$image) }
} finally { $writer.Dispose(); $source.Dispose() }
$version = ($meta.version -split '-')[0] + '.' + $meta.buildNumber
& "$cache/package/bin/rcedit-x64.exe" $exe --set-icon "$app/icon.ico" --set-file-version $version --set-product-version $version --set-version-string ProductName $product --set-version-string FileDescription $product --set-version-string CompanyName Felzy --set-version-string InternalName $product --set-version-string OriginalFilename "$product.exe"
if ($LASTEXITCODE -or (Get-Item -LiteralPath $exe).VersionInfo.ProductName -ne $product) {
    throw 'Windows executable branding failed'
}
