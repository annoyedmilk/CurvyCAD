// Electrical values of the coils, and a check that the track keeps clear of itself.

import type { Path, Point } from './geometry.ts';
import type { Track } from './track.ts';
import { arcThrough, distance, pointsAlong } from './geometry.ts';
import { HALF_WIDTH, TRACK } from './pattern.ts';

// Ohm millimeters, at room temperature.
const COPPER = 1.72e-5;
// Finished thickness of inner layers in millimeters, by copper weight in ounces.
const INNER_COPPER = { '0.5': 0.0152, '1': 0.03 } as const;
export type CopperWeight = keyof typeof INNER_COPPER;

export interface Coil {
	// Ohms and microhenries for each of the two coils.
	resistance: number;
	inductance: number;
}

export function measureCoil(track: Track, weight: CopperWeight): Coil {
	const thickness = INNER_COPPER[weight];
	let length = 0;
	let across = 0;
	for (const shape of track.shapes) {
		if (shape.type === 'via' || shape.net !== 'PHASE_A')
			continue;
		const arc = shape.type === 'arc' ? arcThrough(shape.start, shape.middle, shape.end) : null;
		const part = arc ? arc.radius * Math.abs(arc.sweep) : distance(shape.start, shape.end);
		length += part;
		if (part > TRACK.width)
			across += distance(shape.start, shape.end);
	}

	// Neighboring crossings carry current in opposite directions, half a pitch
	// apart. For an endless row of them, each has mu0 / 2 pi * ln(2 s / pi g) of
	// inductance along its length, where g is the mean distance within the copper.
	const spacing = track.pitch / 2;
	const mean = 0.2235 * (TRACK.traceWidth + thickness);
	return {
		resistance: COPPER * length / (TRACK.traceWidth * thickness),
		inductance: 0.0002 * across * Math.log(2 * spacing / (Math.PI * mean)),
	};
}

// Copper of two stretches of track needs this much between their middle lines.
const APART = 2 * HALF_WIDTH + TRACK.clearance;

// True if one part of the track runs into another.
export function overlaps(path: Path, closed: boolean): boolean {
	const step = 1;
	const points = pointsAlong(path, step);
	// Neighbors along the track are close by nature. Half a turn at the smallest
	// radius is the shortest way for the track to come back to itself.
	const skip = Math.ceil(APART * Math.PI / 2 / step);

	const cells = new Map<string, number[]>();
	const cell = ([x, y]: Point): [number, number] => [Math.floor(x / APART), Math.floor(y / APART)];
	points.forEach((point, i) => {
		const key = cell(point).join();
		cells.set(key, [...cells.get(key) ?? [], i]);
	});
	return points.some((point, i) => {
		const [cx, cy] = cell(point);
		for (let dx = -1; dx <= 1; dx++) {
			for (let dy = -1; dy <= 1; dy++) {
				for (const k of cells.get(`${cx + dx},${cy + dy}`) ?? []) {
					const along = Math.abs(i - k);
					const apart = closed ? Math.min(along, points.length - along) : along;
					if (apart > skip && distance(point, points[k]!) < APART)
						return true;
				}
			}
		}
		return false;
	});
}
