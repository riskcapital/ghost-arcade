#!/bin/bash
# Two 1920x1080 monitors side by side on Xorg's dummy driver (its outputs
# DUMMY0..15 take modes through RandR, which Xvfb's single output does not):
# the editor on DUMMY0 (primary), an output display on DUMMY1.
set -e
xrandr --newmode 1920x1080_ga 173.00 1920 2048 2248 2576 1080 1083 1088 1120 -hsync +vsync
xrandr --addmode DUMMY0 1920x1080_ga
xrandr --addmode DUMMY1 1920x1080_ga
xrandr --output DUMMY0 --mode 1920x1080_ga --pos 0x0 --primary --output DUMMY1 --mode 1920x1080_ga --pos 1920x0
xrandr --listmonitors
