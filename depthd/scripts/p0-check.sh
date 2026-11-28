#!/usr/bin/env bash
# P0 check on a real Kinect v1 (macOS first).
#   scripts/p0-check.sh [OUT_DIR] [SOAK_SECS]
# 1. builds ga-depthd + ga-depth-view
# 2. starts ga-depthd and waits for the Kinect
# 3. saves a still (depth | RGB) to OUT_DIR/still.png
# 4. soaks for SOAK_SECS (default 1800 = 30 min): per-second fps/gaps to soak.csv, PASS/FAIL
# The cable-pull test is separate: run the viewer window and pull/replug the USB lead.
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
out="${1:-$here/p0-out}"; secs="${2:-1800}"
mkdir -p "$out"
cd "$here" && cargo build --release --quiet
bin="$here/target/release"
"$bin/ga-depthd" > "$out/depthd.log" 2>&1 &
pid=$!
trap 'kill -TERM $pid 2>/dev/null || true' EXIT
echo "waiting for the Kinect (log: $out/depthd.log)..."
for _ in $(seq 1 60); do grep -q '"event":"open"' "$out/depthd.log" && break; sleep 1; done
grep '"event":"open"' "$out/depthd.log" || { echo "no Kinect opened:"; cat "$out/depthd.log"; exit 1; }
"$bin/ga-depth-view" --snapshot "$out/still.ppm"
sips -s format png "$out/still.ppm" --out "$out/still.png" >/dev/null && rm "$out/still.ppm"
echo "still: $out/still.png"
echo "soaking for $secs s..."
caffeinate -i "$bin/ga-depth-view" --soak "$secs" --csv "$out/soak.csv" | tee "$out/soak-result.txt"
