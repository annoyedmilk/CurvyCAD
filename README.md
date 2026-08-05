# CurvyCAD

Turn the shape of a racetrack into a circuit board that can drive a car around it.

## What you get

A small magnet car sitting on a circuit board can be pushed along by coils built
into the board itself. Laying those coils out by hand is the hard part. They have
to repeat evenly, bend with every corner, and close cleanly at the end of the lap.

CurvyCAD does that. Give it the shape of a track and it fills the shape in with
everything the track needs:

- two sets of coils, offset from each other, which is what makes the magnetic
  push travel along the track rather than just sit still
- guide rails on the surface to keep the car on course
- a printed border so the edge of the track is visible on the finished board

The coils stay evenly spaced through the corners instead of bunching up on the
inside of a turn, and the two phases are wired as proper nets, so the board
passes the design rule check rather than reading as a mass of shorts.

## Two ways to give it a shape

**Import a drawing.** Trace the track in a drawing program, save it as an SVG,
and press Import SVG. A circuit traced from a map, a logo, any closed shape.

**Draw it in the editor.** Draw a path with the line and arc tools, select it,
and press Read selection. The pieces have to meet end to end and run smoothly
into each other, so round every corner off with an arc. If a corner is left
sharp, the panel says which two pieces meet at an angle rather than quietly
building a track that ignores the bend.

## Using it

1. Choose **CurvyCAD > Generate Track** from the menu.
2. Import a drawing or read a selection.
3. Set the board size. The preview follows as you type.
4. Press **Generate**.

A path drawn in the editor is replaced by the finished track. An imported drawing
is not, so it can be placed more than once.

## What you control

Less than you might expect, and on purpose.

The track itself is fixed: 10 mm wide, a 4 mm repeat, 0.45 mm traces, 0.3 mm
vias. Those numbers come from the magnet and the car that run on it, not from the
board, so changing them would give a track the car does not work on. The panel
shows them and does not let you edit them. The layers are fixed for the same
reason: the coils cross over each other and need two inner layers to do it, so
the design needs a four layer board.

What is yours to choose is the board size, and how closely the track follows an
imported drawing.

## Corners get opened out

The coils cannot bend sharply. A corner tighter than about 16 mm radius squeezes
the copper on the inside of the bend until it breaks the clearance rule, so any
corner tighter than that is opened out to the tightest radius that works.

The panel tells you how many corners were changed and by how much, and the dashed
line in the preview is the centreline the coils actually follow rather than the
one you drew. On a circuit traced from a real racetrack, expect the chicanes to
come out as gentle curves. A bigger board wins some of that back, though never
all of it.

## Worth knowing

**The repeat gets adjusted.** A coil pattern that stopped halfway through would
leave a dead end, so it is stretched very slightly to fit a whole number of
repeats along the lap. The panel shows the spacing it actually used.

**Long tracks are big.** A lap of 800 mm at a 4 mm repeat is around 3,500
separate pieces of copper, and it takes a minute or so to draw.

## Credits

Based on [curvycad](https://github.com/mcbridejc/curvycad) by Jeff McBride (MIT
licence), originally a Python tool for KiCad. The coil pattern and its dimensions
come from the same author's
[Gauss Speedway](https://github.com/mcbridejc/GaussSpeedway) racetrack.

## Licence

Apache-2.0. Copyright 2026 Marco Müller.
