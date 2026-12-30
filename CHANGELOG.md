# Changelog

## 2.0.0

CurvyCAD now requires EasyEDA Pro 4.1.93 or later.

### New

- Set the smallest corner. Every bend now begins gradually.
- See the resistance and inductance of the coils for the copper you order.
- On a closed track, each coil is open at the start, so you can connect a driver.
- The whole panel is available in Simplified Chinese.
- Drop a drawing on the panel, and zoom in on the preview.
- The design rule check runs after a track is drawn.
- Undo a whole track in one step. If a track cannot be finished, the board returns to
  the way it was.
- CurvyCAD adds the inner copper layers when they are missing.
- The panel has a new design and follows the light or dark theme of EasyEDA.

### Improved

- SVG drawings can use every kind of curve, at any scale.
- Tracks use about a quarter fewer objects.
- Tracks that run into themselves are found before they are drawn.

### Fixed

- Tracks pass the default design rules. The vias are now 0.5 mm wide.
- The preview was upside down compared with the board.
- Open tracks could be widened at their ends.

### Removed

- The About window.

## 1.0.0

First release.
