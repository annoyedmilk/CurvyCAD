// Reads the lines selected in the editor as one path.

import type { Path, Point, Segment } from './geometry.ts';
import { distance, endOf, wrapAngle } from './geometry.ts';
import { closeLoop } from './outline.ts';
import { t } from './text.ts';

const MM = 0.0254;
// Ends closer than this, in millimeters, count as joined.
const JOIN = 0.05;
// The largest corner that still counts as smooth, in radians.
const SMOOTH = Math.PI / 180;
// Smaller turns, in radians, come from rounded coordinates.
const ROUNDING = 1e-3;

// One line or arc. The sweep of a line is zero. A positive sweep turns left.
export interface Stroke {
	start: Point;
	end: Point;
	sweep: number;
}

// The selected objects by type, because EasyEDA deletes each type separately.
export interface Originals {
	lines: string[];
	arcs: string[];
	polylines: string[];
}

export interface Selection {
	path: Path;
	originals: Originals;
}

type Source = (string | number)[];

const mm = (x: number, y: number): Point => [x * MM, y * MM];
const radians = (degrees: number): number => degrees * Math.PI / 180;

export async function readSelection(): Promise<Selection> {
	const selected = new Set((await eda.pcb_SelectControl.getAllSelectedPrimitives())
		.map(primitive => primitive.getState_PrimitiveId()));
	if (selected.size === 0)
		throw new Error(t('Select a path in the editor, then try again.'));

	// The selection reports wrong angles for arcs and wrong types for circles, so
	// it only tells which objects to read.
	const strokes: Stroke[] = [];
	const take = <T extends { getState_PrimitiveId: () => string }>(all: T[], read: (item: T) => Stroke[]): string[] => {
		const found = all.filter(item => selected.has(item.getState_PrimitiveId()));
		strokes.push(...found.flatMap(read));
		return found.map(item => item.getState_PrimitiveId());
	};

	const lines = take(await eda.pcb_PrimitiveLine.getAll(), line => [{
		start: mm(line.getState_StartX(), line.getState_StartY()),
		end: mm(line.getState_EndX(), line.getState_EndY()),
		sweep: 0,
	}]);
	const arcs = take(await eda.pcb_PrimitiveArc.getAll(), arc => [{
		start: mm(arc.getState_StartX(), arc.getState_StartY()),
		end: mm(arc.getState_EndX(), arc.getState_EndY()),
		sweep: radians(arc.getState_ArcAngle()),
	}]);
	const polylines = take(await eda.pcb_PrimitivePolyline.getAll(), line => readPolygon(line.getState_Polygon().getSource()));


	if (lines.length + arcs.length + polylines.length < selected.size)
		throw new Error(t('Select only lines, arcs, and polylines, then try again.'));
	return { path: toPath(chain(strokes)), originals: { lines, arcs, polylines } };
}

// A polygon is a flat list of coordinates with a letter where the mode changes.
export function readPolygon(source: Source): Stroke[] {
	const at = (i: number): number => source[i] as number;
	if (source[0] === 'CIRCLE') {
		const top = mm(at(1), at(2) + at(3));
		const bottom = mm(at(1), at(2) - at(3));
		return [{ start: top, end: bottom, sweep: Math.PI }, { start: bottom, end: top, sweep: Math.PI }];
	}

	const strokes: Stroke[] = [];
	let position: Point = mm(at(0), at(1));
	let i = 2;
	while (i < source.length) {
		const mode = source[i];
		let sweep = 0;
		if (mode === 'L') {
			i++;
			continue;
		}
		if (mode === 'ARC' || mode === 'CARC') {
			sweep = radians(at(i + 1));
			i += 2;
		}
		else if (typeof mode === 'string') {
			throw new Error(t('Select only lines, arcs, and polylines, then try again.'));
		}
		const end = mm(at(i), at(i + 1));
		if (distance(position, end) > 0)
			strokes.push({ start: position, end, sweep });
		position = end;
		i += 2;
	}
	return strokes;
}

// Puts the strokes end to end. They can come in any order and any direction.
export function chain(strokes: Stroke[]): Stroke[] {
	const rest = strokes.slice(1);
	const ordered = strokes.slice(0, 1);
	const flip = ({ start, end, sweep }: Stroke): Stroke => ({ start: end, end: start, sweep: -sweep });
	const meet = (a: Point, b: Point): boolean => distance(a, b) < JOIN;

	while (rest.length > 0) {
		const head = ordered[0]!.start;
		const tail = ordered.at(-1)!.end;
		const index = rest.findIndex(({ start, end }) =>
			meet(start, tail) || meet(end, tail) || meet(start, head) || meet(end, head));
		if (index < 0)
			throw new Error(t('The path has a gap. Connect all lines end to end, then try again.'));

		const stroke = rest.splice(index, 1)[0]!;
		if (meet(stroke.start, tail))
			ordered.push(stroke);
		else if (meet(stroke.end, tail))
			ordered.push(flip(stroke));
		else if (meet(stroke.end, head))
			ordered.unshift(stroke);
		else
			ordered.unshift(flip(stroke));
	}
	return ordered;
}

export function toPath(strokes: Stroke[]): Path {
	const chord = ({ start, end }: Stroke): number => Math.atan2(end[1] - start[1], end[0] - start[0]);
	const leaving = (stroke: Stroke): number => chord(stroke) - stroke.sweep / 2;
	const arriving = (stroke: Stroke): number => chord(stroke) + stroke.sweep / 2;

	const closed = distance(strokes[0]!.start, strokes.at(-1)!.end) < JOIN;
	const kinks = strokes.map((stroke, i) => {
		const next = strokes[i + 1] ?? (closed ? strokes[0] : undefined);
		const kink = next ? wrapAngle(leaving(next) - arriving(stroke)) : 0;
		if (Math.abs(kink) > SMOOTH) {
			const [x, y] = stroke.end;
			throw new Error(t('The path has a sharp corner at ${1}, ${2} mm. Round it with an arc, then try again.', x.toFixed(1), y.toFixed(1)));
		}
		return Math.abs(kink) < ROUNDING ? 0 : kink;
	});

	// A curve can be drawn as many short lines, which turn only where they meet. Each
	// one takes on half of the turn at both of its ends.
	const sweeps = strokes.map((stroke, i) => stroke.sweep + (kinks.at(i - 1)! + kinks[i]!) / 2);
	const path: Path = {
		start: strokes[0]!.start,
		heading: chord(strokes[0]!) - sweeps[0]! / 2,
		segments: strokes.map((stroke, i): Segment => {
			const length = distance(stroke.start, stroke.end);
			const angle = sweeps[i]!;
			return Math.abs(angle) < 1e-9
				? { type: 'straight', length }
				: { type: 'curve', angle, radius: length / (2 * Math.sin(Math.abs(angle) / 2)) };
		}),
	};
	// Leaves a path that closes on its own exactly as it was drawn.
	if (closed && distance(endOf(path).position, path.start) > 1e-3)
		path.segments = closeLoop(path.segments);
	return path;
}
