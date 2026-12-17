# Makes name-art.json: the Bengali name গোলাম drawn by Windows' Bengali font
# (Nirmala UI, bold) and sampled into "pixels" for the terminal's opening
# (board "the Golaam terminal look", 1I). A pixel is half a terminal cell, which
# is about 8.7 x 22.5 px, so a pixel is 8.7 x 11.25. Each pixel is one digit,
# 0 (empty) to 9 (full ink), one string per row of pixels.
#
# Run once by hand (the result is checked in, so Golaam needs neither this
# script nor the font):  powershell -File golaam\terminal\make-name-art.ps1
param([string]$Out = (Join-Path $PSScriptRoot 'name-art.json'))
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

function Sample([int]$Cols) {
  $text = -join ([char[]](0x0997, 0x09CB, 0x09B2, 0x09BE, 0x09AE))
  $bmp = New-Object System.Drawing.Bitmap 1400, 500
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
  $g.Clear([System.Drawing.Color]::Black)
  $font = New-Object System.Drawing.Font 'Nirmala UI', 200, ([System.Drawing.FontStyle]::Bold), ([System.Drawing.GraphicsUnit]::Pixel)
  $g.DrawString($text, $font, [System.Drawing.Brushes]::White, 20, 20)
  $minX = 9999; $minY = 9999; $maxX = 0; $maxY = 0
  for ($y = 0; $y -lt 500; $y += 2) { for ($x = 0; $x -lt 1400; $x += 2) {
    if ($bmp.GetPixel($x, $y).R -gt 100) { if ($x -lt $minX) { $minX = $x }; if ($x -gt $maxX) { $maxX = $x }; if ($y -lt $minY) { $minY = $y }; if ($y -gt $maxY) { $maxY = $y } }
  } }
  $cw = ($maxX - $minX + 1) / $Cols
  $ch = $cw * 11.25 / 8.7
  $rows = [int][math]::Ceiling(($maxY - $minY + 1) / $ch)
  $lines = @()
  for ($r = 0; $r -lt $rows; $r++) {
    $line = ''
    for ($c = 0; $c -lt $Cols; $c++) {
      $sum = 0
      for ($sy = 0; $sy -lt 4; $sy++) { for ($sx = 0; $sx -lt 4; $sx++) {
        $x = [int]($minX + ($c + ($sx + 0.5) / 4) * $cw); $y = [int]($minY + ($r + ($sy + 0.5) / 4) * $ch)
        if ($x -lt 1400 -and $y -lt 500) { $sum += $bmp.GetPixel($x, $y).R }
      } }
      $line += [string][int][math]::Round($sum / 16 / 255 * 9)
    }
    $lines += $line
  }
  $g.Dispose(); $bmp.Dispose()
  return ,$lines
}

$wide = Sample 96
$medium = Sample 72
$small = Sample 40
$json = '{"wide":' + (ConvertTo-Json -Compress -InputObject $wide) + ',"medium":' + (ConvertTo-Json -Compress -InputObject $medium) + ',"small":' + (ConvertTo-Json -Compress -InputObject $small) + '}'
[IO.File]::WriteAllText($Out, $json)
"wrote $Out"
