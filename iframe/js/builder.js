(function () {
// Projects the repeating pattern along a path of straights and arcs.
//
// The path is walked once, carrying a position, a heading, and how far through
// the current cycle we are. Each step lays down whatever part of the pattern
// falls inside it, so a cycle that straddles the join between two path segments
// is drawn in two pieces that meet. Pure module, no EDA calls.

	const { add, rotate, warpPointOnArc } = window.Math2D;

	// Distances below this are treated as zero. The path walk subtracts what it
	// consumed from what is left, and without a floor the remainder never quite
	// reaches zero and the loop does not end.
	const EPSILON = 1e-12;

	// Nudge past the boundary after closing a cycle, so the next step starts
	// inside the new cycle rather than exactly on the seam.
	const SEAM_NUDGE = 1e-14;

	// Shorter than this and there is no copper worth drawing.
	//
	// Slivers appear where a path segment ends a whisker into a cycle, so the
	// pattern is clipped to almost nothing. On a 192 cycle racetrack eight came
	// out under 0.01 mm and the editor refused the shortest two outright: at that
	// length they are below its own working resolution. Dropping them leaves a
	// gap a hundred times finer than the thinnest line any fab will print, and
	// the trace either side already covers the ground.
	const ZERO_LENGTH_MM = 0.01;

	function pathLength(path) {
		let total = 0;
		for (const el of path) {
			if (el.type === 'straight')
				total += el.length;
			else if (el.type === 'curve')
				total += Math.abs(el.angle) * el.radius;
		}
		return total;
	}

	// The pattern has to close: half a coil at the end of the run would leave a
	// dangling trace. So the pitch is stretched or squeezed to the nearest whole
	// number of cycles, and everything downstream uses that adjusted value rather
	// than the one that was asked for.
	function fitPitch(path, requestedPitch) {
		const length = pathLength(path);
		const cycles = Math.round(length / requestedPitch);
		return {
			length,
			cycles,
			pitch: cycles > 0 ? length / cycles : requestedPitch,
		};
	}

	function project(path, requestedPitch, pattern) {
		const fit = fitPitch(path, requestedPitch);
		const primitives = [];

		if (fit.cycles === 0)
			return { primitives, ...fit };

		// Every position below is measured in this pitch, never the requested one.
		// Mixing the two puts the crossovers and vias off the rails they belong
		// to, by the difference between them.
		const pitch = fit.pitch;

		let pos = [0, 0];
		let theta = 0;
		let cyclePos = 0;

		// Where along the current cycle this step starts and ends. A step either
		// runs out of path first, or reaches the end of the cycle first.
		function nextSpan(remaining) {
			const start = cyclePos;
			if (remaining / pitch < 1.0 - start - EPSILON) {
				const end = (remaining / pitch) + start;
				cyclePos = end + SEAM_NUDGE;
				return [start, end];
			}
			cyclePos = 0;
			return [start, 1.0];
		}

		// `place` maps a point from cycle space, where x is distance travelled and
		// y is transverse offset, into board space. It is the only thing that
		// differs between a straight and a curved step.
		function walk(distance, place, advance) {
			let remaining = distance;
			while (remaining > EPSILON) {
				const [start, end] = nextSpan(remaining);
				layCycle(start, end, place);
				const travelled = (end - start) * pitch;
				advance(travelled);
				remaining -= travelled;
			}
		}

		function layCycle(spanStart, spanEnd, place) {
			for (const el of pattern) {
				if (el.type === 'parallel') {
					// Clipped to the part of this element inside the step.
					const from = (Math.max(spanStart, el.start) - spanStart) * pitch;
					const to = (Math.min(spanEnd, el.end) - spanStart) * pitch;

					// An element whose end lands exactly on the step boundary clips
					// to nothing. Letting that through emits a primitive with no
					// length, which the editor refuses: on a 134 cycle track it cost
					// 11 rejected creations, all of them carrying no copper.
					if (to - from < ZERO_LENGTH_MM)
						continue;

					place.line(from, to, el);
				}
				else if (el.type === 'transverse') {
					if (el.offset >= spanStart && el.offset <= spanEnd)
						place.transverse((el.offset - spanStart) * pitch, el);
				}
				else if (el.type === 'via') {
					if (el.distance >= spanStart && el.distance <= spanEnd)
						place.via((el.distance - spanStart) * pitch, el);
				}
			}
		}

		// A straight step: cycle space is board space, rotated and shifted.
		function straightPlacer() {
			const toBoard = p => add(rotate(p, theta), pos);
			return {
				line(from, to, el) {
					primitives.push({
						kind: 'line',
						start: toBoard([from, el.offset]),
						end: toBoard([to, el.offset]),
						width: el.width,
						layer: el.layer,
						net: el.net,
					});
				},
				transverse(at, el) {
					primitives.push({
						kind: 'line',
						start: toBoard([at, el.start]),
						end: toBoard([at, el.end]),
						width: el.width,
						layer: el.layer,
						net: el.net,
					});
				},
				via(at, el) {
					primitives.push({
						kind: 'via',
						position: toBoard([at, el.transverse]),
						drill: el.drill,
						pad: el.pad,
						net: el.net,
					});
				},
			};
		}

		// A curved step: the same points bent onto the arc first. Lines that run
		// along the path become arcs; lines that run across it stay straight,
		// since a radial cut of a circle is a straight line.
		function curvedPlacer(signedRadius) {
			const toBoard = p => add(rotate(warpPointOnArc(p, signedRadius), theta), pos);
			return {
				line(from, to, el) {
					primitives.push({
						kind: 'arc',
						start: toBoard([from, el.offset]),
						// Midpoint of the span rather than of the chord, so the arc
						// through the three points is the one the path follows.
						mid: toBoard([(from + to) / 2, el.offset]),
						end: toBoard([to, el.offset]),
						width: el.width,
						layer: el.layer,
						net: el.net,
					});
				},
				transverse(at, el) {
					primitives.push({
						kind: 'line',
						start: toBoard([at, el.start]),
						end: toBoard([at, el.end]),
						width: el.width,
						layer: el.layer,
						net: el.net,
					});
				},
				via(at, el) {
					primitives.push({
						kind: 'via',
						position: toBoard([at, el.transverse]),
						drill: el.drill,
						pad: el.pad,
						net: el.net,
					});
				},
			};
		}

		for (const el of path) {
			if (el.type === 'start') {
				pos = [el.location[0], el.location[1]];
				theta = el.theta;
			}
			else if (el.type === 'straight') {
				walk(el.length, straightPlacer(), (travelled) => {
					pos = add(pos, rotate([travelled, 0], theta));
				});
			}
			else if (el.type === 'curve') {
				const signedRadius = el.radius * Math.sign(el.angle);
				walk(el.radius * Math.abs(el.angle), curvedPlacer(signedRadius), (travelled) => {
					pos = add(pos, rotate(warpPointOnArc([travelled, 0], signedRadius), theta));
					theta += Math.sign(el.angle) * travelled / el.radius;
				});
			}
		}

		return { primitives, ...fit };
	}

	window.Builder = { project };
})();
