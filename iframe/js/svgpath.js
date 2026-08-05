(function () {
// An SVG outline turned into a path the pattern can follow.
//
// A drawing traced from a map is the wrong shape twice over. It is made of
// Bezier curves, which the path model cannot express, and its corners are far
// tighter than a track this wide can bend around. So:
//
//   parse -> chain -> resample -> round the illegal corners -> scale -> arcs
//
// Everything up to the scale step works in the drawing's own millimetres.
// Pure module, no EDA calls.

	// minRadiusMm has no default: it comes from the track geometry in pattern.js,
	// which is what decides how sharply the coils can bend.
	const DEFAULTS = {
		boardHeightMm: 200,
		// How far a fitted arc may stray from the smoothed centreline.
		arcToleranceMm: 0.5,
		// Spacing the path is resampled to, in drawing millimetres.
		sampleStepMm: 0.25,
		// Ends this close are treated as joined. It has to be generous: Inkscape
		// rounds coordinates to whole millimetres on export, which pulled five
		// joins in a traced circuit apart by up to 1.4 mm and split the loop into
		// five separate chains.
		joinToleranceMm: 2.0,
	};

	// --- parsing -----------------------------------------------------------

	function parsePath(d) {
		const tokens = d.match(/[MmCcLlZzHhVv]|-?\d*\.?\d+(?:e-?\d+)?/g);
		if (!tokens)
			return [];

		const subpaths = [];
		let current = null;
		let pos = [0, 0];
		let cmd = null;
		let i = 0;
		const num = () => Number.parseFloat(tokens[i++]);

		while (i < tokens.length) {
			// Only asking whether this token is a command; which case it is decides
			// relative against absolute, and that is read from the token itself.
			if (/[mclzhv]/i.test(tokens[i]))
				cmd = tokens[i++];
			if (!cmd)
				break;

			const relative = cmd === cmd.toLowerCase();
			const base = relative ? pos : [0, 0];

			if (cmd === 'M' || cmd === 'm') {
				pos = [base[0] + num(), base[1] + num()];
				current = { segments: [] };
				subpaths.push(current);
				// Further coordinate pairs after a moveto continue as a lineto.
				cmd = relative ? 'l' : 'L';
			}
			else if (cmd === 'C' || cmd === 'c') {
				const c1 = [base[0] + num(), base[1] + num()];
				const c2 = [base[0] + num(), base[1] + num()];
				const end = [base[0] + num(), base[1] + num()];
				current.segments.push({ p0: pos.slice(), c1, c2, p1: end.slice() });
				pos = end;
			}
			else if (cmd === 'L' || cmd === 'l') {
				const end = [base[0] + num(), base[1] + num()];
				// A straight is a cubic with its handles laid along it.
				current.segments.push({
					p0: pos.slice(),
					c1: [pos[0] + ((end[0] - pos[0]) / 3), pos[1] + ((end[1] - pos[1]) / 3)],
					c2: [pos[0] + ((2 * (end[0] - pos[0])) / 3), pos[1] + ((2 * (end[1] - pos[1])) / 3)],
					p1: end.slice(),
				});
				pos = end;
			}
			else {
				i++;
			}
		}

		return subpaths.filter(s => s.segments.length > 0);
	}

	const pointOn = (c, t) => {
		const m = 1 - t;
		return [
			(m ** 3 * c.p0[0]) + (3 * m * m * t * c.c1[0]) + (3 * m * t * t * c.c2[0]) + (t ** 3 * c.p1[0]),
			(m ** 3 * c.p0[1]) + (3 * m * m * t * c.c1[1]) + (3 * m * t * t * c.c2[1]) + (t ** 3 * c.p1[1]),
		];
	};

	const reverseCubic = c => ({ p0: c.p1, c1: c.c2, c2: c.c1, p1: c.p0 });

	// --- chaining ----------------------------------------------------------

	// The subpaths arrive in no order and in no direction, so the chain grows
	// from both ends and flips whatever joins back to front.
	function chain(subpaths, tolerance) {
		const pieces = subpaths.map(s => ({
			cubics: s.segments,
			start: s.segments[0].p0,
			end: s.segments[s.segments.length - 1].p1,
		}));

		const gap = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
		const near = (a, b) => gap(a, b) < tolerance;
		const flip = p => ({
			cubics: p.cubics.slice().reverse().map(reverseCubic),
			start: p.end,
			end: p.start,
		});

		const remaining = pieces.slice();
		const ordered = [remaining.shift()];
		let worstGap = 0;

		while (remaining.length) {
			const head = ordered[0];
			const tail = ordered[ordered.length - 1];
			let found = -1;

			for (let k = 0; k < remaining.length; k++) {
				const p = remaining[k];
				if (near(p.start, tail.end)) {
					worstGap = Math.max(worstGap, gap(p.start, tail.end));
					ordered.push(p);
				}
				else if (near(p.end, tail.end)) {
					worstGap = Math.max(worstGap, gap(p.end, tail.end));
					ordered.push(flip(p));
				}
				else if (near(p.end, head.start)) {
					worstGap = Math.max(worstGap, gap(p.end, head.start));
					ordered.unshift(p);
				}
				else if (near(p.start, head.start)) {
					worstGap = Math.max(worstGap, gap(p.start, head.start));
					ordered.unshift(flip(p));
				}
				else {
					continue;
				}

				found = k;
				break;
			}

			if (found < 0) {
				throw new Error(
					`The drawing is in ${remaining.length + 1} pieces that do not join up. `
					+ 'Every piece has to meet the next one end to end.',
				);
			}
			remaining.splice(found, 1);
		}

		const closingGap = gap(ordered[ordered.length - 1].end, ordered[0].start);
		return { ordered, closed: closingGap < tolerance, closingGap, worstGap };
	}

	// --- sampling ----------------------------------------------------------

	function flatten(ordered, step) {
		const pts = [];
		for (const piece of ordered) {
			for (const c of piece.cubics) {
				// The control polygon bounds the curve, so it sizes the sampling.
				const rough = Math.hypot(c.c1[0] - c.p0[0], c.c1[1] - c.p0[1])
					+ Math.hypot(c.c2[0] - c.c1[0], c.c2[1] - c.c1[1])
					+ Math.hypot(c.p1[0] - c.c2[0], c.p1[1] - c.c2[1]);
				const n = Math.max(8, Math.ceil(rough / (step / 4)));
				for (let k = 0; k < n; k++)
					pts.push(pointOn(c, k / n));
			}
		}
		return pts;
	}

	function resample(pts, step, closed) {
		const loop = closed ? pts.concat([pts[0]]) : pts;
		const out = [loop[0]];
		let carry = 0;

		for (let i = 1; i < loop.length; i++) {
			let a = loop[i - 1];
			const b = loop[i];
			let seg = Math.hypot(b[0] - a[0], b[1] - a[1]);
			if (seg < 1e-12)
				continue;

			while (carry + seg >= step) {
				const t = (step - carry) / seg;
				a = [a[0] + ((b[0] - a[0]) * t), a[1] + ((b[1] - a[1]) * t)];
				out.push(a.slice());
				seg = Math.hypot(b[0] - a[0], b[1] - a[1]);
				carry = 0;
			}
			carry += seg;
		}

		// A closed loop must not repeat its own first point.
		if (closed && out.length > 1) {
			const d = Math.hypot(out[out.length - 1][0] - out[0][0], out[out.length - 1][1] - out[0][1]);
			if (d < step / 2)
				out.pop();
		}

		return out;
	}

	// --- curvature ---------------------------------------------------------

	// Radius through three consecutive points, from their circumcircle, which is
	// steadier on a polyline than differencing twice.
	function radiusAt(a, b, c) {
		const ab = Math.hypot(b[0] - a[0], b[1] - a[1]);
		const bc = Math.hypot(c[0] - b[0], c[1] - b[1]);
		const ca = Math.hypot(a[0] - c[0], a[1] - c[1]);
		const area2 = Math.abs(((b[0] - a[0]) * (c[1] - a[1])) - ((b[1] - a[1]) * (c[0] - a[0])));
		return area2 < 1e-12 ? Infinity : (ab * bc * ca) / (2 * area2);
	}

	function radii(pts) {
		const n = pts.length;
		const out = [];
		for (let i = 0; i < n; i++)
			out.push(radiusAt(pts[(i - 1 + n) % n], pts[i], pts[(i + 1) % n]));
		return out;
	}

	function minRadius(pts) {
		return Math.min(...radii(pts).filter(Number.isFinite));
	}

	function spacing(pts) {
		const n = pts.length;
		let total = 0;
		for (let i = 0; i < n; i++) {
			const a = pts[i];
			const b = pts[(i + 1) % n];
			total += Math.hypot(b[0] - a[0], b[1] - a[1]);
		}
		return { ds: total / n, perimeter: total };
	}

	// Signed turn per unit length at each sample.
	function curvature(pts, ds) {
		const n = pts.length;
		const k = [];
		for (let i = 0; i < n; i++) {
			const prev = pts[(i - 1 + n) % n];
			const next = pts[(i + 1) % n];
			const incoming = Math.atan2(pts[i][1] - prev[1], pts[i][0] - prev[0]);
			const outgoing = Math.atan2(next[1] - pts[i][1], next[0] - pts[i][0]);
			let turn = outgoing - incoming;
			while (turn > Math.PI)
				turn -= 2 * Math.PI;
			while (turn < -Math.PI)
				turn += 2 * Math.PI;
			k.push(turn / ds);
		}
		return k;
	}

	// Rebuild positions by walking the curvature: heading is its running
	// integral, position the running integral of the heading.
	function integrate(k, ds, startPoint, startTheta, shutTheLoop) {
		const n = k.length;
		const pts = [];
		let theta = startTheta;
		let x = startPoint[0];
		let y = startPoint[1];

		// Each step follows its arc exactly rather than setting off along the
		// tangent and turning at the end. A tangent step leaves an error every
		// time, and across thousands of samples it built into a closing gap big
		// enough that shearing the loop shut visibly rotated the whole circuit,
		// by about 15 degrees on a traced racetrack.
		for (let i = 0; i < n; i++) {
			pts.push([x, y]);
			const dtheta = k[i] * ds;
			if (Math.abs(k[i]) < 1e-12) {
				x += Math.cos(theta) * ds;
				y += Math.sin(theta) * ds;
			}
			else {
				x += (Math.sin(theta + dtheta) - Math.sin(theta)) / k[i];
				y += (Math.cos(theta) - Math.cos(theta + dtheta)) / k[i];
			}
			theta += dtheta;
		}

		if (shutTheLoop) {
			// Spread the little that is left over evenly, so the loop shuts
			// without a step anywhere in particular.
			const ex = x - startPoint[0];
			const ey = y - startPoint[1];
			for (let i = 0; i < n; i++) {
				pts[i][0] -= (ex * i) / n;
				pts[i][1] -= (ey * i) / n;
			}
		}

		return pts;
	}

	// --- rounding the corners ----------------------------------------------

	// Smoothing the whole loop does not work, however it is done. A filter wide
	// enough to open a hairpin also flattens the straights, and the centreline
	// wanders far from what was traced; the result still closes and still has the
	// right length, so the numbers look right while the shape is gone. Relaxing
	// it repeatedly instead drifts, because every pass rebuilds the positions
	// from the curvature and the error compounds.
	//
	// A corner is therefore replaced outright by the arc it has to become: the
	// same total turn, at the tightest legal radius, which makes it longer than
	// the corner was and so reaches into its neighbours on both sides. That is
	// what a fillet does. Total turn is untouched, so the loop still comes back
	// to its own heading, and nothing already legal is altered at all.
	function filletTightCorners(pts, targetRadius, closed) {
		const n = pts.length;
		const { ds } = spacing(pts);
		const k = curvature(pts, ds);
		const limit = 1 / targetRadius;

		const mask = Array.from({ length: n }, () => false);
		let corners = 0;
		let i = 0;

		while (i < n) {
			if (Math.abs(k[i]) <= limit) {
				i++;
				continue;
			}

			let j = i;
			while (j < n && Math.abs(k[j]) > limit)
				j++;

			let turn = 0;
			for (let m = i; m < j; m++)
				turn += k[m] * ds;

			// How long an arc at the legal radius needs to be to turn this far.
			const needed = Math.abs(turn) / limit;
			const have = (j - i) * ds;
			const grow = Math.max(0, Math.ceil(((needed - have) / 2) / ds));

			for (let m = i - grow; m < j + grow; m++)
				mask[((m % n) + n) % n] = true;

			corners++;
			i = j;
		}

		if (corners === 0)
			return { pts: pts.map(p => p.slice()), corners: 0, kappa: k, ds };

		// Stretches that grew into each other become a single arc.
		const out = k.slice();
		const seen = Array.from({ length: n }, () => false);
		for (let s = 0; s < n; s++) {
			if (!mask[s] || seen[s] || mask[(s - 1 + n) % n])
				continue;

			const run = [];
			let m = s;
			while (mask[m] && !seen[m]) {
				seen[m] = true;
				run.push(m);
				m = (m + 1) % n;
			}

			let turn = 0;
			for (const idx of run)
				turn += k[idx] * ds;

			const constant = turn / (run.length * ds);
			for (const idx of run)
				out[idx] = constant;
		}

		const theta0 = Math.atan2(pts[1][1] - pts[0][1], pts[1][0] - pts[0][0]);
		return { pts: integrate(out, ds, pts[0], theta0, closed), corners, kappa: out, ds };
	}

	// One pass can leave a stretch marginally tight where two corners merged, so
	// it is repeated. Unlike relaxing, this converges: each pass either finds an
	// illegal corner or stops.
	function roundCorners(pts, targetRadius, closed, maxPasses = 8) {
		let current = pts.map(p => p.slice());
		let kappa = curvature(current, spacing(current).ds);
		let ds = spacing(current).ds;
		let corners = 0;

		for (let pass = 0; pass < maxPasses; pass++) {
			if (minRadius(current) >= targetRadius)
				return { pts: current, passes: pass, corners, kappa, ds };

			const step = filletTightCorners(current, targetRadius, closed);
			kappa = step.kappa;
			ds = step.ds;
			if (step.corners === 0)
				return { pts: current, passes: pass, corners, kappa, ds };

			corners = step.corners;
			current = step.pts;
		}

		return { pts: current, passes: maxPasses, corners, kappa, ds };
	}

	// Put the rounded path back where the drawing had it.
	//
	// Rounding the corners rebuilds every point by integrating the curvature, and
	// it does that once per pass. Each rebuild drifts a little, and the drift is
	// global: on a traced racetrack the finished loop came out rotated about 13
	// degrees from the drawing, which is glaring even though its shape, closure
	// and radii were all correct.
	//
	// Rather than chase the drift, the result is squarely fitted back onto what
	// was traced. Turning and sliding a shape changes nothing about whether it can
	// be built, so this is safe in a way that adjusting the geometry would not be.
	function alignTo(moved, reference) {
		const n = Math.min(moved.length, reference.length);
		if (n < 2)
			return moved;

		let mx = 0;
		let my = 0;
		let rx = 0;
		let ry = 0;
		for (let i = 0; i < n; i++) {
			mx += moved[i][0];
			my += moved[i][1];
			rx += reference[i][0];
			ry += reference[i][1];
		}
		mx /= n;
		my /= n;
		rx /= n;
		ry /= n;

		// The rotation that lines the two up best, from the summed cross and dot
		// products about their centres.
		let cross = 0;
		let dot = 0;
		for (let i = 0; i < n; i++) {
			const ax = moved[i][0] - mx;
			const ay = moved[i][1] - my;
			const bx = reference[i][0] - rx;
			const by = reference[i][1] - ry;
			cross += (ax * by) - (ay * bx);
			dot += (ax * bx) + (ay * by);
		}

		const angle = Math.atan2(cross, dot);
		const c = Math.cos(angle);
		const sn = Math.sin(angle);

		return moved.map((p) => {
			const ax = p[0] - mx;
			const ay = p[1] - my;
			return [rx + (c * ax) - (sn * ay), ry + (sn * ax) + (c * ay)];
		});
	}

	// --- arcs --------------------------------------------------------------

	// The rounded profile is piecewise constant curvature, which is to say it is
	// already a run of arcs; consecutive samples are merged while replacing their
	// curvature by its average would not move the path further than the
	// tolerance. Fitting arcs to sampled points instead cannot split a run of
	// constant curvature, and so could not be tightened below several
	// millimetres of error however hard it was pushed.
	function segmentsFromCurvature(kappa, ds, floorRadius, tolerance) {
		const n = kappa.length;
		const segments = [];
		let start = 0;

		const flush = (end) => {
			const length = (end - start) * ds;
			if (length <= 0)
				return;

			let turn = 0;
			for (let i = start; i < end; i++)
				turn += kappa[i] * ds;

			if (Math.abs(turn) < 1e-9) {
				segments.push({ type: 'straight', length });
				return;
			}
			segments.push({
				type: 'curve',
				angle: turn,
				radius: Math.max(Math.abs(length / turn), floorRadius),
			});
		};

		let lo = kappa[0];
		let hi = kappa[0];
		for (let i = 1; i <= n; i++) {
			if (i === n) {
				flush(n);
				break;
			}

			const nextLo = Math.min(lo, kappa[i]);
			const nextHi = Math.max(hi, kappa[i]);
			const length = (i - start + 1) * ds;
			// Replacing a curvature that varies by dk over a length L bulges the
			// middle by about dk * L^2 / 8.
			const bulge = ((nextHi - nextLo) * length * length) / 8;

			if (bulge > tolerance && i > start) {
				flush(i);
				start = i;
				lo = kappa[i];
				hi = kappa[i];
			}
			else {
				lo = nextLo;
				hi = nextHi;
			}
		}

		return segments;
	}

	// --- closing the loop --------------------------------------------------

	const segLength = seg => (seg.type === 'straight' ? seg.length : Math.abs(seg.angle) * seg.radius);
	const segCurvature = seg => (seg.type === 'straight' ? 0 : Math.sign(seg.angle) / seg.radius);

	// Where walking the segments ends up, relative to where it started.
	function walkError(segments) {
		let x = 0;
		let y = 0;
		let theta = 0;

		for (const seg of segments) {
			const length = segLength(seg);
			const k = segCurvature(seg);
			if (Math.abs(k) < 1e-12) {
				x += Math.cos(theta) * length;
				y += Math.sin(theta) * length;
				continue;
			}
			const dtheta = k * length;
			x += (Math.sin(theta + dtheta) - Math.sin(theta)) / k;
			y += (Math.cos(theta) - Math.cos(theta + dtheta)) / k;
			theta += dtheta;
		}

		return [x, y];
	}

	// Bend every arc by a whisker, following one cycle of a sine and one of a
	// cosine laid along the loop.
	function bend(segments, phases, a, b) {
		return segments.map((seg, i) => {
			const length = segLength(seg);
			const k = segCurvature(seg) + (a * Math.cos(phases[i])) + (b * Math.sin(phases[i]));
			if (Math.abs(k) < 1e-12)
				return { type: 'straight', length };
			return { type: 'curve', angle: k * length, radius: 1 / Math.abs(k) };
		});
	}

	// The smoothed centreline closes, but grouping it into a manageable number of
	// arcs does not: replacing a varying curvature by its average over each run
	// leaves the walk ending a little away from where it began, and on a racetrack
	// that shows as a step in the pattern at the start line.
	//
	// A sine and a cosine over one full loop both integrate to nothing, so adding
	// them to the curvature closes the gap without changing how far the track
	// turns and without putting a visible kink at any one joint. Two unknowns and
	// two equations, solved by measuring how the endpoint responds.
	function closeLoop(segments) {
		const perimeter = segments.reduce((total, seg) => total + segLength(seg), 0);
		if (!(perimeter > 0))
			return segments;

		const phases = [];
		let travelled = 0;
		for (const seg of segments) {
			const length = segLength(seg);
			phases.push((2 * Math.PI * (travelled + (length / 2))) / perimeter);
			travelled += length;
		}

		let current = segments;
		for (let pass = 0; pass < 8; pass++) {
			const base = walkError(current);
			if (Math.hypot(base[0], base[1]) < 1e-9)
				break;

			// Curvature is per millimetre, so the probe is scaled to the loop.
			const step = 1e-6 / perimeter;
			const withA = walkError(bend(current, phases, step, 0));
			const withB = walkError(bend(current, phases, 0, step));

			const j11 = (withA[0] - base[0]) / step;
			const j21 = (withA[1] - base[1]) / step;
			const j12 = (withB[0] - base[0]) / step;
			const j22 = (withB[1] - base[1]) / step;
			const det = (j11 * j22) - (j12 * j21);
			if (!Number.isFinite(det) || Math.abs(det) < 1e-24)
				break;

			const a = ((j12 * base[1]) - (j22 * base[0])) / det;
			const b = ((j21 * base[0]) - (j11 * base[1])) / det;
			current = bend(current, phases, a, b);
		}

		return current;
	}

	// --- the whole thing ---------------------------------------------------

	function pathFromSvg(svgText, options = {}) {
		const opt = { ...DEFAULTS, ...options };
		if (!(opt.minRadiusMm > 0))
			throw new Error('a minimum radius is required');

		const match = svgText.match(/\sd="([^"]+)"/);
		if (!match)
			throw new Error('No path found in that SVG. Draw the track as a single path.');

		const subpaths = parsePath(match[1]);
		if (subpaths.length === 0)
			throw new Error('That SVG path has no curves or lines in it.');

		const { ordered, closed, closingGap, worstGap } = chain(subpaths, opt.joinToleranceMm);
		const sampled = resample(flatten(ordered, opt.sampleStepMm), opt.sampleStepMm, closed);
		if (sampled.length < 8)
			throw new Error('That path is too short to build a track along.');

		const xs = sampled.map(p => p[0]);
		const ys = sampled.map(p => p[1]);
		const drawingHeight = Math.max(...ys) - Math.min(...ys);
		if (!(drawingHeight > 0))
			throw new Error('That path has no height.');

		// Scale is fixed by the board, so the radius limit is converted back into
		// the drawing's units and the rounding happens before scaling.
		const scale = opt.boardHeightMm / drawingHeight;
		const tracedMin = minRadius(sampled);

		// Aim a little wider than the limit. Curvature is measured across three
		// samples and the fillet lands on it from above, so aiming exactly at the
		// limit finishes a few hundredths of a millimetre under it.
		const rounded = roundCorners(sampled, (opt.minRadiusMm * 1.02) / scale, closed);
		const settled = alignTo(rounded.pts, sampled);

		// Curvature is unchanged by turning and sliding, so the profile still
		// describes the aligned path.
		const kappa = rounded.kappa.map(v => v / scale);
		const ds = rounded.ds * scale;
		const points = settled.map(p => [p[0] * scale, p[1] * scale]);

		const grouped = segmentsFromCurvature(kappa, ds, opt.minRadiusMm, opt.arcToleranceMm);
		const segments = closed ? closeLoop(grouped) : grouped;
		const closingErr = walkError(segments);

		// Into the path model. SVG counts Y downward and the path model counts it
		// upward, but the emitter flips it back on the way to the board, so
		// mirroring here as well turned the finished track upside down. The
		// drawing's own coordinates are carried straight through instead.
		const start = points[0];
		const theta = Math.atan2(points[1][1] - points[0][1], points[1][0] - points[0][0]);
		const path = [{ type: 'start', location: [start[0], start[1]], theta }];
		for (const seg of segments) {
			path.push(seg.type === 'straight'
				? { type: 'straight', length: seg.length }
				: { type: 'curve', angle: seg.angle, radius: seg.radius });
		}

		const lengthOf = (pts) => {
			let t = 0;
			for (let i = 1; i < pts.length; i++)
				t += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
			return t + (closed ? Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) : 0);
		};

		return {
			path,
			// Same frame as the path, for drawing the guide line in the preview.
			guide: points.map(p => [p[0], p[1]]),
			info: {
				closed,
				closingGapMm: closingGap,
				trackClosesToMm: Math.hypot(closingErr[0], closingErr[1]),
				worstJoinGapMm: worstGap,
				scale,
				cornersRounded: rounded.corners,
				segments: segments.length,
				lengthMm: lengthOf(points),
				widthMm: (Math.max(...xs) - Math.min(...xs)) * scale,
				heightMm: opt.boardHeightMm,
				tracedMinRadiusMm: tracedMin * scale,
				minRadiusMm: minRadius(points),
			},
		};
	}

	window.SvgPath = { pathFromSvg };
})();
