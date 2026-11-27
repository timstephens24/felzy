# Generate Android density assets from the approved Felzy artwork. Windows/.NET.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$repo = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$res = Join-Path $repo 'android/app/src/main/res'
$art = Join-Path $repo 'assets/branding'

function Write-ScaledImage($source, $destination, [int]$width, [int]$height, [double]$scale = 1, [bool]$white = $false) {
    $image = [Drawing.Image]::FromFile($source)
    $bitmap = [Drawing.Bitmap]::new($width, $height, [Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $graphics = [Drawing.Graphics]::FromImage($bitmap)
    $attributes = [Drawing.Imaging.ImageAttributes]::new()
    try {
        $graphics.Clear([Drawing.Color]::Transparent)
        $graphics.InterpolationMode = [Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
        $graphics.PixelOffsetMode = [Drawing.Drawing2D.PixelOffsetMode]::HighQuality
        $ratio = [Math]::Min($width / $image.Width, $height / $image.Height) * $scale
        $w = [int][Math]::Round($image.Width * $ratio)
        $h = [int][Math]::Round($image.Height * $ratio)
        if ($white) {
            $matrix = [Drawing.Imaging.ColorMatrix]::new()
            $matrix.Matrix00 = 0; $matrix.Matrix11 = 0; $matrix.Matrix22 = 0
            $matrix.Matrix40 = 1; $matrix.Matrix41 = 1; $matrix.Matrix42 = 1
            $attributes.SetColorMatrix($matrix)
        }
        $rect = [Drawing.Rectangle]::new([int](($width - $w) / 2), [int](($height - $h) / 2), $w, $h)
        $graphics.DrawImage($image, $rect, 0, 0, $image.Width, $image.Height, [Drawing.GraphicsUnit]::Pixel, $attributes)
        [IO.Directory]::CreateDirectory((Split-Path $destination)) | Out-Null
        $bitmap.Save($destination, [Drawing.Imaging.ImageFormat]::Png)
    } finally {
        $attributes.Dispose(); $graphics.Dispose(); $bitmap.Dispose(); $image.Dispose()
    }
}

$densities = @(@('mdpi', 1), @('hdpi', 1.5), @('xhdpi', 2), @('xxhdpi', 3), @('xxxhdpi', 4))
foreach ($density in $densities) {
    $name = $density[0]; $factor = $density[1]
    # 80dp square meets Android TV's larger launcher-icon requirement too.
    Write-ScaledImage "$art/felzy-app-icon.png" "$res/mipmap-$name/ic_launcher.png" (80*$factor) (80*$factor)
    # Adaptive foreground stays inside the circular mask safe area.
    Write-ScaledImage "$art/felzy-mark.png" "$res/drawable-$name/felzy_foreground.png" (108*$factor) (108*$factor) 0.78
    Write-ScaledImage "$art/felzy-mark.png" "$res/drawable-$name/felzy_monochrome.png" (108*$factor) (108*$factor) 0.78 $true
    Write-ScaledImage "$art/felzy-mark.png" "$res/drawable-$name/ic_stat_notification.png" (24*$factor) (24*$factor) 1 $true
}
# The landscape master is padded to 16:9 with the same dark background.
foreach ($density in @(@('xhdpi', 320, 180), @('xxhdpi', 480, 270), @('xxxhdpi', 640, 360))) {
    Write-ScaledImage "$art/felzy-tv-banner.png" "$res/drawable-$($density[0])/tv_banner.png" $density[1] $density[2]
}
