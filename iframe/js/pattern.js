(function () {
// The repeating unit that gets projected along the path.
//
// This is a two phase linear motor. Each phase is a flat coil that runs out
// along one edge of the track, crosses to the other edge, and returns; the
// return leg has to cross the outgoing one, so it changes layer through a via
// and crosses underneath. The two phases are a quarter cycle apart, which is
// what turns the coil currents into a travelling wave the magnet can chase.
//
// Positions along the cycle are normalised 0 to 1 and scaled by the pitch at
// projection time. Transverse positions are millimetres, positive to the left of
// travel. Pure module, no EDA calls.

	// The geometry of the Gauss track is fixed. It is set by the magnet and the
	// car that run on it, not by the board, so none of it is adjustable: change
	// a number here and the track stops being the one the car was built for.
	//
	// Values taken from generate_track.py in mcbridejc/GaussSpeedway. That file
	// also defines WIDTH_MARGIN = 1.2 and never uses it, so it is not carried
	// here; the outer coil offset comes from the via pad and clearance instead,
	// as below.
	const TRACK = {
		width: 10.0,
		pitch: 4.0,
		lineWidth: 0.45,
		viaDrill: 0.3,
		viaPad: 0.45,
		guideRailWidth: 1.25,
		guideRailGap: 6.0,
		cuClearance: 0.2,
		outerMarkingWidth: 2.0,
	};

	// Each phase is one conductor: it runs out along a coil leg, crosses to the
	// other side, drops through a via to the other layer and comes back. The via
	// therefore touches copper on both layers on purpose.
	//
	// Emitting all of it with no net at all makes the editor read every one of
	// those deliberate contacts as two unrelated nets shorted together, and DRC
	// reports a clearance violation of exactly 0 mm at every crossover. Naming
	// the nets is what makes the contact legal.
	const NETS = {
		phaseA: 'PHASE_A',
		phaseB: 'PHASE_B',
		rail: 'GUARD',
	};

	// Which layers it is built on, matching the original: guard rails on the outer
	// copper, the two coil phases on the two inner layers so they can cross over
	// each other, and the border in silkscreen. A four layer board is required.
	const LAYERS = {
		rail: 1, // TOP
		coilA: 15, // INNER_1
		coilB: 16, // INNER_2
		marking: 3, // TOP_SILKSCREEN
	};

	// The two transverse stations the coil legs run along. The minor one is the
	// track half width; the major one stands far enough beyond it to clear a
	// crossover via pad plus its copper clearance, since that is where the vias
	// land. 5.0 mm and 5.65 mm at these numbers.
	const MINOR = TRACK.width / 2;
	const MAJOR = (TRACK.width / 2) + (TRACK.viaPad / 2) + TRACK.cuClearance + (TRACK.lineWidth / 2);

	// Rails sit outside each other by their own width, so the gap is measured
	// between their inner edges rather than their centrelines.
	const RAIL_SPACING = TRACK.guideRailGap + TRACK.guideRailWidth;

	// The tightest bend the pattern can take.
	//
	// Not, as it first appears, about the pattern folding through itself. The
	// binding constraint is copper clearance: on a bend, a feature at transverse
	// offset v rides a circle of radius R-v, so everything on the inside is
	// squeezed by (R-v)/R. The crossovers and the coil legs are laid out to clear
	// each other by exactly cuClearance when straight, so any squeeze at all eats
	// into that.
	//
	// Measured by building the pattern on circles and finding the closest
	// same-layer copper: at 15 mm the worst gap is 0.162 mm against a 0.2 mm rule,
	// and from 16 mm upward it sits at 0.200 mm and stops improving. So 16 mm is
	// where the bend stops costing anything.
	const MIN_RADIUS_MM = 16.0;

	function buildPattern() {
		const l = LAYERS;
		const w = TRACK.lineWidth;

		const parallel = (start, end, offset, width, layer, net) =>
			({ type: 'parallel', start, end, offset, width, layer, net });
		const transverse = (start, end, offset, width, layer, net) =>
			({ type: 'transverse', start, end, offset, width, layer, net });
		const via = (distance, at, net) =>
			({ type: 'via', distance, transverse: at, drill: TRACK.viaDrill, pad: TRACK.viaPad, net });

		return [
			// Border marking, outside everything, so the track edge is visible on
			// the finished board.
			parallel(0, 1, MAJOR + (TRACK.outerMarkingWidth / 2), TRACK.outerMarkingWidth, l.marking, ''),
			parallel(0, 1, -(MAJOR + (TRACK.outerMarkingWidth / 2)), TRACK.outerMarkingWidth, l.marking, ''),

			// Guard rails on the outer copper, which keep the car on the track.
			parallel(0, 1, -RAIL_SPACING / 2, TRACK.guideRailWidth, l.rail, NETS.rail),
			parallel(0, 1, RAIL_SPACING / 2, TRACK.guideRailWidth, l.rail, NETS.rail),

			// Phase A. Out along the far edge for half a cycle, across, then back
			// along the near edge on the other layer.
			transverse(MINOR, -MAJOR, 0, w, l.coilA, NETS.phaseA),
			parallel(0, 0.5, -MAJOR, w, l.coilA, NETS.phaseA),
			transverse(-MAJOR, MINOR, 0.5, w, l.coilA, NETS.phaseA),
			via(0.5, MINOR, NETS.phaseA),
			parallel(0.5, 1.0, MINOR, w, l.coilB, NETS.phaseA),
			via(1.0, MINOR, NETS.phaseA),

			// Phase B, the same loop shifted a quarter cycle and mirrored.
			parallel(0, 0.25, MAJOR, w, l.coilA, NETS.phaseB),
			transverse(MAJOR, -MINOR, 0.25, w, l.coilA, NETS.phaseB),
			via(0.25, -MINOR, NETS.phaseB),
			parallel(0.25, 0.75, -MINOR, w, l.coilB, NETS.phaseB),
			via(0.75, -MINOR, NETS.phaseB),
			transverse(-MINOR, MAJOR, 0.75, w, l.coilA, NETS.phaseB),
			parallel(0.75, 1.0, MAJOR, w, l.coilA, NETS.phaseB),
		];
	}

	window.Pattern = { TRACK, LAYERS, NETS, MIN_RADIUS_MM, buildPattern };
})();
