#!/usr/bin/env bash
# Link preview for one guide: its own photo, full bleed 1200x630, VIZA logo top left.
# Run on the laptop (needs local Chrome), commit the JPEG.
#   scripts/og-blog.sh <guide-slug> [photo]
# The photo defaults to the guide's hero on the page: public/assets/heroes/<first /visa slug of the guide>.jpg.
set -euo pipefail
slug="${1:?usage: og-blog.sh <guide-slug> [photo]}"
cd "$(dirname "$0")/.."
photo="${2:-}"
if [ -z "$photo" ]; then
  first=$(awk -v s="$slug" '$0 ~ "slug: \""s"\"" {f=1} f && /visa: \[/ {print; exit}' lib/guides/index.ts | sed -E 's/.*visa: \["([^"]+)".*/\1/')
  photo="public/assets/heroes/${first}.jpg"
fi
mkdir -p public/og/guides
python3 "$HOME/Images/Logos/_tools/og_blog.py" viza --image "$photo" --out "public/og/guides/${slug}.jpg"
ls -l "public/og/guides/${slug}.jpg"
