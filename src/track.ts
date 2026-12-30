// Lays the pattern along a path.
//
// The method comes from curvycad by Jeff McBride:
// https://github.com/mcbridejc/curvycad

import type { Path, Point, Segment } from './geometry.ts';
import type { Element, Layer } from './pattern.ts';
import { add, bendOntoArc, distance, endOf, rotate, segmentLength } from './geometry.ts';
import { t } from './text.ts';

export type Shape =
	| { type: 'line'; start: Point; end: Point; width: number; layer: Layer; net: string }
	| { type: 'arc'; start: Point; middle: Point; end: Point; width: number; layer: Layer; net: string }
	| { type: 'via'; at: Point; net: string };

export interface Track {
	shapes: Shape[];
	length: number;
	cycles: number;
	pitch: number;
	closed: boolean;
	// Where the coils begin.
	start: Point;
}

// EasyEDA refuses copper shorter than its own resolution. Such slivers appear
// where a segment ends just inside a cycle, and their neighbors cover the gap.
const MIN_LENGTH = 0.01;
const EPSILON = 1e-9;

export function layTrack(path: Path, requestedPitch: number, pattern: Element[]): Track {
	const segments = joinStraights(path.segments);
	const length = segments.reduce((sum, segment) => sum + segmentLength(segment), 0);

	// The pattern has to end on a whole cycle, so the pitch gives way a little.
	const cycles = Math.round(length / requestedPitch);
	if (cycles === 0)
		throw new Error(t('This drawing is too short for a track. Choose a longer outline.'));
	const pitch = length / cycles;
	const closed = distance(endOf(path).position, path.start) < 0.01;
	const shapes: Shape[] = [];

	let start = path.start;
	let heading = path.heading;
	// A lap that starts in the middle of a straight would leave its rails in two
	// touching pieces, which EasyEDA merges. Start at the end of that straight.
	const [first] = segments;
	const last = segments.at(-1);
	if (closed && first?.type === 'straight' && last?.type === 'straight') {
		start = add(start, rotate([first.length, 0], heading));
		segments.shift();
		segments[segments.length - 1] = { type: 'straight', length: last.length + first.length };
	}
	let position = start;
	let phase = 0;
	let cycle = 0;

	for (const segment of segments) {
		const total = segmentLength(segment);
		const radius = segment.type === 'curve' ? segment.radius * Math.sign(segment.angle) : 0;
		const place = (along: number, offset: number): Point =>
			add(position, rotate(radius ? bendOntoArc([along, offset], radius) : [along, offset], heading));

		// Stretches of copper that continue from one cycle to the next are drawn in
		// one piece. EasyEDA would merge them anyway, and lines it merges on its own
		// stay on the board after an undo.
		const open = new Map<string, { element: Element & { type: 'along' }; from: number; to: number }>();
		const finish = (key: string): void => {
			const { element: { offset, width, layer, net }, from, to } = open.get(key)!;
			open.delete(key);
			if (to - from < MIN_LENGTH)
				return;
			const start = place(from, offset);
			const end = place(to, offset);
			shapes.push(radius
				? { type: 'arc', start, middle: place((from + to) / 2, offset), end, width, layer, net }
				: { type: 'line', start, end, width, layer, net });
		};

		let travelled = 0;
		while (total - travelled > EPSILON) {
			const step = Math.min(total - travelled, (1 - phase) * pitch);
			const next = phase + step / pitch;
			const distanceTo = (at: number): number => travelled + (at - phase) * pitch;

			// Something exactly on the seam between two steps belongs to the later
			// step, except at the end of the cycle, which has no later step.
			const inside = (at: number): boolean =>
				at >= phase - EPSILON && (at < next - EPSILON || (at === 1 && next > 1 - EPSILON));

			for (const element of pattern) {
				if (element.type === 'via') {
					if (inside(element.at))
						shapes.push({ type: 'via', at: place(distanceTo(element.at), element.offset), net: element.net });
				}
				else if (element.type === 'across') {
					const { at, from, to, width, layer, net } = element;
					if (inside(at))
						shapes.push({ type: 'line', start: place(distanceTo(at), from), end: place(distanceTo(at), to), width, layer, net });
				}
				else if (!closed || !element.open || cycle !== (element.open === 'first' ? 0 : cycles - 1)) {
					const from = distanceTo(Math.max(phase, element.from));
					const to = distanceTo(Math.min(next, element.to));
					if (to - from < EPSILON)
						continue;
					const key = `${element.layer} ${element.offset}`;
					const before = open.get(key);
					// Half a turn at most, so that three points still describe the arc.
					if (before && from - before.to < EPSILON && (!radius || (to - before.from) / Math.abs(radius) < Math.PI)) {
						before.to = to;
						continue;
					}
					if (before)
						finish(key);
					open.set(key, { element, from, to });
				}
			}

			travelled += step;
			phase = next;
			if (1 - next < EPSILON) {
				phase = 0;
				cycle++;
			}
		}
		for (const key of [...open.keys()])
			finish(key);

		position = place(total, 0);
		if (radius)
			heading += total / radius;
	}

	return { shapes, length, cycles, pitch, closed, start };
}

function joinStraights(segments: Segment[]): Segment[] {
	const joined: Segment[] = [];
	for (const segment of segments) {
		const last = joined.at(-1);
		if (segment.type === 'straight' && last?.type === 'straight')
			joined[joined.length - 1] = { type: 'straight', length: last.length + segment.length };
		else
			joined.push(segment);
	}
	return joined;
}
