<!-- ghost-arcade-channel: compatibility -->
# Ghost Arcade Studio 2.0.7

## MIDI in Mapping

- MIDI learn now offers an ordinary layer's **Opacity** in Mapping, not only a group's. A fader moves the selected layer's opacity and the slider follows.
- The selected layer's eye button can be learned too. A pad press shows or hides the layer once; letting go of the pad no longer flips it back.
- Mapping composition effects (such as Selective Color) can be learned and keep following the controller whichever layer is selected. Menus and colour pickers are not learnable.
- Controller moves are live performance and do not add undo steps; dragging the slider still does.

## Tempo and MIDI clock

- MIDI clock out no longer runs slow. A receiving DAW or drum machine now holds the tempo you set instead of drifting 5–12% behind it.
- The detected tempo follows a band by fractions of a BPM, so tempo readouts can show values like 120.3.

## Mesh warp

- Option-click (Alt-click on Windows) inside a mesh adds a point exactly there: a new row and column pass through it, and the picture does not move. One undo takes it back.
- Option/Alt-drag an inner point to slide its row or column along the surface while the picture stays put.
- Uneven grids such as 4 × 5 show in the Grid Size menu. Meshes from older projects open unchanged.
- Over the mesh, Option/Alt-click now adds a point; off the mesh it still pans the view.

## Projects across Mac and Windows

- On Windows, saving a project made on a Mac keeps its media links, so it still finds its media when it goes back to the Mac.
