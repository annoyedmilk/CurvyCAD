// Turns a drawing into a path the coils can follow.
//
// A drawing is made of free curves, and its corners are often tighter than the
// coils can bend. The outline is scaled to the board, sampled evenly, opened out
// where it bends too sharply, and written as straights and arcs.

import type { Path, Point, Segment } from './geometry.ts';
import { add, distance, endOf, pointsAlong, rotate, segmentLength, wrapAngle } from './geometry.ts';
import { readSvg } from './svg.ts';
import { t } from './text.ts';

export interface OutlineOptions {
	// Height of the outline on the board.
	height: number;
	// How far the arcs may stray from the outline.
	tolerance: number;
	minRadius: number;
}

export interface Outline {
	path: Path;
	// The drawing itself, at the size of the board.
	guide: Point[];
	closed: boolean;
	// Distance between the two ends of an open outline.
	gap: number;
	cornersOpened: number;
	// The largest distance between the path and the drawing.
	stray: number;
	// False if the board is too small for its corners.
	fits: boolean;
}

// Millimeters on the board between two samples.
const SAMPLE = 0.1;
// Drawing apps round coordinates, so ends that should meet can miss by a little.
// This is the largest miss that still counts, as a share of the height.
const JOIN = 0.003;
// Length over which a bend begins and ends, in millimeters.
const EASING = 20;
// The bend is measured from samples and scatters slightly, so aim a bit wider.
const MARGIN = 1.02;

export function outlineFromSvg(svg: string, options: OutlineOptions): Outline {
	const pieces = readSvg(svg, height => height / options.height * SAMPLE / 5);
	const xs = pieces.flat().map(point => point[0]);
	const ys = pieces.flat().map(point => point[1]);
	const left = xs.reduce((a, b) => Math.min(a, b));
	const top = ys.reduce((a, b) => Math.min(a, b));
	const bottom = ys.reduce((a, b) => Math.max(a, b));

	// The drawing counts y downward and the board counts it upward. The lower-left
	// corner of the drawing lands on the origin of the board.
	const scale = options.height / (bottom - top);
	const placed = pieces.map(piece =>
		piece.map(([x, y]): Point => [(x - left) * scale, (bottom - y) * scale]));

	const { points, gap } = join(placed, options.height * JOIN);
	const closed = gap < options.height * JOIN;
	const samples = resample(points, closed);

	const opened = openCorners(samples, options.minRadius * MARGIN, closed);
	const fitted = toSegments(ease(opened.bends, opened.step, closed), opened.step, options.tolerance);
	const segments = closed ? closeLoop(fitted) : fitted;

	const path = layOver(segments, samples);
	// Every tenth sample is close enough for this.
	const guide = samples.filter((_, i) => i % 10 === 0);
	const along = pointsAlong(path, 5);
	return {
		path,
		guide: closed ? [...samples, samples[0]!] : samples,
		closed,
		gap,
		cornersOpened: opened.corners,
		stray: Math.max(...along.map(point => Math.min(...guide.map(other => distance(point, other))))),
		fits: segments.every(s => s.type === 'straight' || s.radius >= options.minRadius * 0.99),
	};
}

function direction(a: Point, b: Point): number {
	return Math.atan2(b[1] - a[1], b[0] - a[0]);
}

// Puts the pieces end to end. They can come in any order and any direction.
function join(pieces: Point[][], tolerance: number): { points: Point[]; gap: number } {
	const rest = pieces.slice(1);
	let points = pieces[0]!;
	while (rest.length > 0) {
		const head = points[0]!;
		const tail = points.at(-1)!;
		const index = rest.findIndex(piece =>
			[head, tail].some(end => distance(end, piece[0]!) < tolerance || distance(end, piece.at(-1)!) < tolerance));
		if (index < 0)
			throw new Error(t('The drawing has separate lines. Draw the track as a single line, then export it again.'));

		const piece = rest.splice(index, 1)[0]!;
		if (distance(tail, piece[0]!) < tolerance)
			points = [...points, ...piece];
		else if (distance(tail, piece.at(-1)!) < tolerance)
			points = [...points, ...piece.toReversed()];
		else if (distance(head, piece.at(-1)!) < tolerance)
			points = [...piece, ...points];
		else
			points = [...piece.toReversed(), ...points];
	}
	return { points, gap: distance(points[0]!, points.at(-1)!) };
}

// Evenly spaced points along the outline. The spacing is adjusted so that a
// whole number of steps fits. A closed outline does not repeat its first point.
function resample(points: Point[], closed: boolean): Point[] {
	const line = closed ? [...points, points[0]!] : points;
	const travelled = [0];
	for (let i = 1; i < line.length; i++)
		travelled.push(travelled[i - 1]! + distance(line[i - 1]!, line[i]!));

	const total = travelled.at(-1)!;
	const steps = Math.max(1, Math.round(total / SAMPLE));
	const samples: Point[] = [];
	let k = 1;
	for (let i = 0; i < (closed ? steps : steps + 1); i++) {
		const target = total * i / steps;
		while (k < line.length - 1 && travelled[k]! < target)
			k++;
		const a = line[k - 1]!;
		const b = line[k]!;
		const span = travelled[k]! - travelled[k - 1]!;
		const t = span > 0 ? (target - travelled[k - 1]!) / span : 0;
		samples.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
	}
	return samples;
}

// The turn at every sample, in radians. The ends of an open outline do not turn.
function turns(points: Point[], closed: boolean): number[] {
	const n = points.length;
	return points.map((point, i) => {
		if (!closed && (i === 0 || i === n - 1))
			return 0;
		return wrapAngle(direction(point, points[(i + 1) % n]!) - direction(points[(i + n - 1) % n]!, point));
	});
}

interface Opened {
	// The turn over every step.
	bends: number[];
	step: number;
	corners: number;
}

// Replaces every corner that is too tight with an arc at the smallest radius.
// The arc turns as far as the corner did, so it is longer and reaches into the
// outline on both sides. Everything else keeps its shape.
function openCorners(samples: Point[], radius: number, closed: boolean): Opened {
	const n = samples.length;
	const step = samples.slice(1).reduce((sum, point, i) => sum + distance(samples[i]!, point), 0) / (n - 1);
	const limit = step / radius;
	const tight = (bend: number): boolean => Math.abs(bend) > limit * 1.0001;

	const bends = turns(samples, closed);
	const corners = countCorners(ease(ease(bends, step, closed), step, closed), limit, closed);

	// Corners that grow into each other can end up too tight again.
	for (let pass = 0; pass < 20; pass++) {
		const marked = new Uint8Array(n);
		// A corner can span the start of a closed outline, so begin between corners.
		const first = closed ? Math.max(0, bends.findIndex(bend => !tight(bend))) : 0;
		for (let i = first; i < first + n; i++) {
			if (!tight(bends[i % n]!))
				continue;
			let end = i;
			let turn = 0;
			while (end < first + n && tight(bends[end % n]!))
				turn += bends[end++ % n]!;

			const grow = Math.max(1, Math.ceil((Math.abs(turn) / limit - (end - i)) / 2));
			for (let k = i - grow; k < end + grow; k++) {
				if (closed)
					marked[((k % n) + n) % n] = 1;
				else if (k > 0 && k < n - 1)
					marked[k] = 1;
			}
			i = end;
		}
		if (!marked.includes(1))
			break;
		even(bends, marked);
	}

	// An open outline has one step less than it has samples.
	return { bends: closed ? bends : bends.slice(0, -1), step, corners };
}

// Counts on eased bends, because a corner can be drawn as many short lines.
function countCorners(eased: number[], limit: number, closed: boolean): number {
	const side = (bend: number): number => Math.abs(bend) > limit * 1.05 ? Math.sign(bend) : 0;
	return eased.filter((bend, i) => {
		const before = i > 0 || closed ? side(eased.at(i - 1)!) : 0;
		return side(bend) !== 0 && side(bend) !== before;
	}).length;
}

// Spreads the turn evenly over each marked stretch.
function even(bends: number[], marked: Uint8Array): void {
	const n = bends.length;
	const first = Math.max(0, marked.indexOf(0));
	for (let i = first; i < first + n; i++) {
		if (!marked[i % n])
			continue;
		let end = i;
		let turn = 0;
		while (end < first + n && marked[end % n])
			turn += bends[end++ % n]!;
		for (let k = i; k < end; k++)
			bends[k % n] = turn / (end - i);
		i = end;
	}
}

// Lets every bend begin and end gradually, so a car is not thrown sideways. Each
// turn is shared with its neighbors, which adds nothing to the turn as a whole. At
// the ends of an open outline, the share that would fall outside folds back in.
function ease(bends: number[], step: number, closed: boolean): number[] {
	const n = bends.length;
	const reach = Math.min(Math.round(EASING / 2 / step), Math.floor((n - 1) / 2));
	const eased = new Array<number>(n).fill(0);
	bends.forEach((bend, i) => {
		for (let k = i - reach; k <= i + reach; k++) {
			const inside = closed ? (k + n) % n : k < 0 ? -k - 1 : k >= n ? 2 * n - 1 - k : k;
			eased[inside]! += bend / (2 * reach + 1);
		}
	});
	return eased;
}

// Opening the corners shifts the outline as a whole. This turns and moves the
// path to where it matches the drawing best.
function layOver(segments: Segment[], target: Point[]): Path {
	const length = segments.reduce((sum, segment) => sum + segmentLength(segment), 0);
	const points = pointsAlong({ start: [0, 0], heading: 0, segments }, length / target.length);
	// Rounding can leave one point more or less than the drawing has.
	points.length = Math.min(points.length, target.length);
	target = target.slice(0, points.length);
	const middle = (list: Point[]): Point => [
		list.reduce((sum, p) => sum + p[0], 0) / list.length,
		list.reduce((sum, p) => sum + p[1], 0) / list.length,
	];
	const [ax, ay] = middle(points);
	const [bx, by] = middle(target);
	let cross = 0;
	let dot = 0;
	points.forEach(([x, y], i) => {
		const [tx, ty] = target[i]!;
		cross += (x - ax) * (ty - by) - (y - ay) * (tx - bx);
		dot += (x - ax) * (tx - bx) + (y - ay) * (ty - by);
	});
	const heading = Math.atan2(cross, dot);
	return { start: add([bx, by], rotate([-ax, -ay], heading)), heading, segments };
}

// Merges neighboring samples into one arc while the arc stays close enough.
function toSegments(bends: number[], step: number, tolerance: number): Segment[] {
	const segments: Segment[] = [];
	let start = 0;
	let low = bends[0]!;
	let high = low;

	const finish = (end: number): void => {
		const length = (end - start) * step;
		const angle = bends.slice(start, end).reduce((sum, bend) => sum + bend, 0);
		segments.push(toSegment(length, angle));
		start = end;
		low = high = bends[end % bends.length]!;
	};

	for (let i = 1; i < bends.length; i++) {
		low = Math.min(low, bends[i]!);
		high = Math.max(high, bends[i]!);
		// An arc in place of a changing bend misses by about this much.
		const length = (i + 1 - start) * step;
		if ((high - low) / step * length ** 2 / 8 > tolerance)
			finish(i);
	}
	finish(bends.length);
	return segments;
}

function toSegment(length: number, angle: number): Segment {
	return Math.abs(angle) < 1e-9
		? { type: 'straight', length }
		: { type: 'curve', angle, radius: length / Math.abs(angle) };
}

// Merging leaves a small gap at the start line, and so can a path drawn by hand. A
// gentle wave added to the bends closes it without a visible kink, because over a
// full lap a wave adds no turn.
export function closeLoop(segments: Segment[]): Segment[] {
	const total = segments.reduce((sum, segment) => sum + segmentLength(segment), 0);
	const angles = segments.map(segment => segment.type === 'curve' ? segment.angle : 0);

	// Bring the full turn to exactly one lap, clockwise or counterclockwise.
	const turn = angles.reduce((sum, angle) => sum + angle, 0);
	const missing = Math.round(turn / (2 * Math.PI)) * 2 * Math.PI - turn;

	let travelled = 0;
	const middles = segments.map((segment) => {
		const length = segmentLength(segment);
		travelled += length;
		return 2 * Math.PI * (travelled - length / 2) / total;
	});
	const waves = [Math.cos, Math.sin].map((wave) => {
		const weights = segments.map((segment, i) => wave(middles[i]!) * segmentLength(segment) / total);
		const mean = weights.reduce((sum, weight) => sum + weight, 0);
		return weights.map((weight, i) => weight - mean * segmentLength(segments[i]!) / total);
	});

	const bend = (a: number, b: number): Segment[] => segments.map((segment, i) => {
		const length = segmentLength(segment);
		return toSegment(length, angles[i]! + missing * length / total + a * waves[0]![i]! + b * waves[1]![i]!);
	});

	const at = (a: number, b: number): Path => ({ start: [0, 0], heading: 0, segments: bend(a, b) });

	let a = 0;
	let b = 0;
	const probe = 1e-6;
	for (let pass = 0; pass < 10; pass++) {
		const [x, y] = endOf(at(a, b)).position;
		if (Math.hypot(x, y) < 1e-9)
			break;
		const [ax, ay] = endOf(at(a + probe, b)).position;
		const [bx, by] = endOf(at(a, b + probe)).position;
		const m = [(ax - x) / probe, (bx - x) / probe, (ay - y) / probe, (by - y) / probe] as const;
		const det = m[0] * m[3] - m[1] * m[2];
		if (Math.abs(det) < 1e-12)
			break;
		a -= (m[3] * x - m[1] * y) / det;
		b -= (m[0] * y - m[2] * x) / det;
	}
	return bend(a, b);
}
