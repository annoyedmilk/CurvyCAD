# Changelog

## 1.0.0

First release.

- Give it the shape of a track and it fills the shape in with a working magnetic
  racetrack: two sets of drive coils offset from each other, guide rails on the
  surface, and a printed border.
- Import the shape as an SVG drawing, or draw it in the editor with the line and
  arc tools and read it from the selection.
- A panel with a live preview of the real track, built by the same code that
  draws the board, showing both the track and the centreline the coils follow.
- The coils bend with the path and stay evenly spaced through corners instead of
  bunching up on the inside of a turn.
- Each drive phase is wired as its own net, so the crossovers read as deliberate
  connections rather than as shorts, and the board passes the design rule check.
- Corners too tight for the coils to bend around are opened out to the tightest
  radius that works, and the panel says how many were changed and by how much.
- The repeat is stretched very slightly to fit a whole number of coil cycles
  along the lap, so the pattern closes cleanly, and the panel shows the spacing
  it actually used.
- The track geometry matches the Gauss Speedway design it came from: 10 mm wide,
  4 mm repeat, 0.45 mm traces, 0.3 mm vias on 0.45 mm pads. It is fixed rather
  than adjustable, because it is set by the car that runs on the track.
- A path with a sharp corner is refused, naming the two pieces that meet and the
  angle between them, rather than building a track that runs straight through
  the bend.
