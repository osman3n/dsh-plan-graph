# Renders the Graphy Planner market icon (512x512 PNG) with Windows GDI+.
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File scripts\make-icon.ps1
param(
  [string]$Out = (Join-Path $PSScriptRoot '..\icon.png')
)
Add-Type -AssemblyName System.Drawing

$size = 512
$bmp = New-Object System.Drawing.Bitmap $size, $size, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
$g.Clear([System.Drawing.Color]::Transparent)

function New-RoundPath([single]$x, [single]$y, [single]$w, [single]$h, [single]$r) {
  $path = New-Object System.Drawing.Drawing2D.GraphicsPath
  $d = $r * 2
  $path.AddArc($x, $y, $d, $d, 180, 90)
  $path.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
  $path.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90)
  $path.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
  $path.CloseFigure()
  return $path
}

# Rounded dark tile with a soft diagonal gradient.
$tile = New-RoundPath 16 16 480 480 112
$rect = New-Object System.Drawing.RectangleF 16, 16, 480, 480
$grad = New-Object System.Drawing.Drawing2D.LinearGradientBrush $rect, ([System.Drawing.Color]::FromArgb(255, 30, 42, 60)), ([System.Drawing.Color]::FromArgb(255, 13, 17, 23)), 45.0
$g.FillPath($grad, $tile)
$edge = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(255, 58, 72, 92)), 4
$g.DrawPath($edge, $tile)

# Three ascending goal-stage columns.
$bars = @(
  @{ x = 92;  y = 318; w = 88; h = 108; c = @(118, 138, 164) },
  @{ x = 212; y = 238; w = 88; h = 188; c = @(122, 162, 247) },
  @{ x = 332; y = 152; w = 88; h = 274; c = @(126, 231, 135) }
)
foreach ($b in $bars) {
  $path = New-RoundPath $b.x $b.y $b.w $b.h 44
  $brush = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, $b.c[0], $b.c[1], $b.c[2]))
  $g.FillPath($brush, $path)
  $brush.Dispose()
  $path.Dispose()
}

# Goal markers above the first two columns.
$dot1 = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 118, 138, 164))
$g.FillEllipse($dot1, 132, 272, 28, 28)
$dot1.Dispose()
$dot2 = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 122, 162, 247))
$g.FillEllipse($dot2, 248, 192, 28, 28)
$dot2.Dispose()

# Achieved badge with a white check.
$badge = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 126, 231, 135))
$g.FillEllipse($badge, 364, 76, 56, 56)
$badge.Dispose()
$checkPen = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(255, 13, 24, 18)), 9
$checkPen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
$checkPen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
$checkPen.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round
$check = New-Object System.Drawing.Drawing2D.GraphicsPath
$check.AddLines([System.Drawing.PointF[]]@(
  (New-Object System.Drawing.PointF 378, 104),
  (New-Object System.Drawing.PointF 389, 115),
  (New-Object System.Drawing.PointF 406, 95)
))
$g.DrawPath($checkPen, $check)
$checkPen.Dispose()
$check.Dispose()

$g.Dispose()
$resolved = [System.IO.Path]::GetFullPath($Out)
$bmp.Save($resolved, [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()
Write-Output "icon -> $resolved ($((Get-Item $resolved).Length) bytes)"
