#!/usr/bin/env bash
# Fetch libfreenect (OpenKinect, Apache-2.0 / GPL-2.0 dual) at a pinned commit.
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
dest="$here/vendor/libfreenect"
rev=09a1f098040d00e6070c18174904547ec31d2774   # v0.7.5
if [ -d "$dest/.git" ] && [ "$(git -C "$dest" rev-parse HEAD)" = "$rev" ]; then exit 0; fi
rm -rf "$dest"
git clone --quiet https://github.com/OpenKinect/libfreenect.git "$dest"
git -C "$dest" checkout --quiet "$rev"
