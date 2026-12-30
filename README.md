# CurvyCAD

Turn the outline of a racetrack into a circuit board that drives a small magnetic car.
CurvyCAD is an extension for EasyEDA Pro.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/panel-dark.png">
  <img src="images/panel-light.png" alt="The CurvyCAD panel with a preview of a track">
</picture>

## Install

1. Download the `.eext` file from the
   [latest release](https://github.com/annoyedmilk/CurvyCAD/releases/latest).
2. In EasyEDA Pro 4.1.93 or later, open the Extension Manager and import the file.

To show CurvyCAD in the top menu bar, open the Extension Manager, select CurvyCAD, and
turn on "Show at header menu" under Config.

## Create a track

1. Open a board, then choose Advanced > CurvyCAD > Create Track.
2. Drop an SVG of your track on the panel. Draw the track as a single line, which
   becomes its center. To use a path on the board instead, select it and click Use
   Selection.
3. Set the height and the smallest corner in millimeters (mm), and check the preview.
4. Click Create Track.

CurvyCAD draws the coils, rails, and border, then runs the design rule check. To remove
the track, undo once. Copper layers that were added stay on the board.

![A close view of the coils and rails](images/coils.png)

## Before you order

- **Corners.** The original track uses corners of 45 mm or more. In tighter corners, the
  magnets of a car no longer line up with the coils. In a simulation, a car keeps 93% of
  its force at 45 mm, 85% at 30 mm, and 51% at 16 mm.
- **Copper.** Order four layers with 1 oz inner copper. Thin inner copper doubles the
  resistance of the coils.
- **Layer stack.** Choose a stack with a thin layer, about 0.2 mm, between the top and
  the first inner layer. It keeps the coils close to the car.
- **Driver.** The two coils work like a stepper motor. On a closed track, each coil is
  open at the start, marked in the preview. Connect your driver there.
- **Board outline.** Add the outline of the board yourself.

## Print a car

Gauss Speedway includes two cars to 3D print, as STL files:

- [MagnetCar202211](https://github.com/mcbridejc/GaussSpeedway/blob/main/doc/MagnetCar202211.stl)
  holds four magnets, 5 mm apart across the track and 8 mm apart along it.
- [SkinnyCar](https://github.com/mcbridejc/GaussSpeedway/blob/main/doc/SkinnyCar.stl) holds
  three magnets in a row, about 4 mm apart.

## Build

With Node.js 22.18 or later, run `npm install`, `npm test`, and `npm run build`. The
extension is saved in `dist`.

## Credits

CurvyCAD is based on [curvycad](https://github.com/mcbridejc/curvycad) and
[Gauss Speedway](https://github.com/mcbridejc/GaussSpeedway) by Jeff McBride. The track in
the pictures is a simplified circuit from
[f1-circuits](https://github.com/bacinger/f1-circuits) by Tomislav Bacinger.

Licensed under the [Apache License 2.0](LICENSE). See [NOTICE](NOTICE) for the licenses of
the original work.
