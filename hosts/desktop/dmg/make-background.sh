#!/usr/bin/env bash
# Draws background.tiff, the picture behind the icons in the macOS installer
# window, from the courtyard art of the sign-in screens. Needs ImageMagick 7
# and nothing else. Run it after the art or the layout changes, and commit
# the result: the release build reads the committed file.
#
# The layout matches bundle.macOS.dmg in ../tauri-shell/tauri.macos.conf.json:
# a 720x500 window with the app icon at (200, 335) and the Applications link
# at (520, 335), both drawn at 128 pt with their labels under them.
#
# Finder writes the labels black in light mode and white in dark mode, over
# the picture. The frosted card under the icons is a mid tone, so both read at
# about 4:1 or better.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
art="$here/../../../ui/assets/art/wall-light-2560.webp"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# Drawn at 2x; the 1x copy is scaled down from it.
W=1440 H=1000
X0=180 Y0=500 X1=1260 Y1=880 R=52 # the card
CY=670                            # the arrow's centre line

magick "$art" -resize "x$H" -gravity northwest -crop "${W}x${H}+170+0" +repage "$tmp/art.png"
magick "$tmp/art.png" -blur 0x60 \( -size "${W}x${H}" xc:"rgba(134,118,104,0.75)" \) -composite "$tmp/frost.png"
magick -size "${W}x${H}" xc:black -fill white -draw "roundrectangle $X0,$Y0 $X1,$Y1 $R,$R" "$tmp/mask.png"
magick -size "${W}x${H}" xc:none -fill "rgba(0,0,0,0.35)" \
  -draw "roundrectangle $X0,$((Y0 + 12)) $X1,$((Y1 + 12)) $R,$R" -blur 0x24 "$tmp/shadow.png"

magick "$tmp/art.png" "$tmp/shadow.png" -composite \
  "$tmp/frost.png" "$tmp/mask.png" -composite \
  -fill none -stroke "rgba(255,255,255,0.35)" -strokewidth 2 \
  -draw "roundrectangle $X0,$Y0 $X1,$Y1 $R,$R" "$tmp/card.png"

magick "$tmp/card.png" \
  \( -size "${W}x${H}" xc:none -stroke "rgba(255,255,255,0.92)" -strokewidth 7 -fill none \
    -draw "stroke-linecap round line 610,$CY 826,$CY" \
    -draw "stroke-linecap round stroke-linejoin round polyline 792,$((CY - 32)) 830,$CY 792,$((CY + 32))" \
    \( +clone -background "rgba(0,0,0,0.7)" -shadow 60x5+0+2 \) +swap -background none -layers merge +repage \) \
  -gravity northwest -composite -alpha off "$tmp/2x.png"

# One TIFF holding both sizes at 720x500 pt, so Finder draws the sharp one on
# a Retina screen.
magick \( "$tmp/2x.png" -resize 50% -set units PixelsPerInch -set density 72 \) \
  \( "$tmp/2x.png" -set units PixelsPerInch -set density 144 \) \
  -strip -compress JPEG -quality 90 "$here/background.tiff"
