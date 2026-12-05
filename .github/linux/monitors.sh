#!/bin/bash
# Three 1920x1080 monitors side by side on Xorg's dummy driver (its outputs
# DUMMY0..15 take modes through RandR, which Xvfb's single output does not):
# the editor on DUMMY0 (primary), output displays on DUMMY1 and DUMMY2 (the
# paired-overlap check needs two Screens, each on a display of its own).
set -e
xrandr --newmode 1920x1080_ga 173.00 1920 2048 2248 2576 1080 1083 1088 1120 -hsync +vsync
for output in DUMMY0 DUMMY1 DUMMY2; do xrandr --addmode "$output" 1920x1080_ga; done
xrandr --output DUMMY0 --mode 1920x1080_ga --pos 0x0 --primary \
  --output DUMMY1 --mode 1920x1080_ga --pos 1920x0 \
  --output DUMMY2 --mode 1920x1080_ga --pos 3840x0
xrandr --listmonitors
