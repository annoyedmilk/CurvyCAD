import assert from 'node:assert/strict';
import { test } from 'node:test';
import { arcThrough, distance } from '../src/geometry.ts';
import { LAYER, MIN_RADIUS, PATTERN, TRACK } from '../src/pattern.ts';
import { layTrack } from '../src/track.ts';

const circle = radius => ({
	start: [0, 0],
	heading: 0,
	segments: Array.from({ length: 4 }, () => ({ type: 'curve', angle: Math.PI / 2, radius })),
});
const oval = {
	start: [0, 0],
	heading: 0,
	segments: [
		{ type: 'straight', length: 101.3 },
		{ type: 'curve', angle: Math.PI, radius: 30 },
		{ type: 'straight', length: 101.3 },
		{ type: 'curve', angle: Math.PI, radius: 30 },
	],
};

test('the pattern repeats a whole number of times', () => {
	const track = layTrack(oval, TRACK.pitch, PATTERN);
	assert.equal(Math.round(track.length / track.pitch * 1e6) / 1e6, track.cycles);
	assert.ok(Math.abs(track.pitch - TRACK.pitch) < 0.05);
});

test('every cycle has the same crossings and vias, also across joins', () => {
	const { shapes, cycles } = layTrack(oval, TRACK.pitch, PATTERN);
	assert.equal(shapes.filter(shape => shape.type === 'via').length, 4 * cycles);
	const across = shapes.filter(shape => shape.type === 'line' && Math.abs(distance(shape.start, shape.end) - 10.675) < 0.01);
	assert.equal(across.length, 4 * cycles);
});

test('each coil is one conductor with two ends', () => {
	const { shapes } = layTrack(oval, TRACK.pitch, PATTERN);
	for (const net of ['PHASE_A', 'PHASE_B']) {
		const ends = shapes.filter(shape => shape.net === net && shape.type !== 'via').flatMap(shape => [shape.start, shape.end]);
		const loose = ends.filter((end, i) => !ends.some((other, k) => k !== i && distance(end, other) < 0.02));
		assert.equal(loose.length, 2, `${net} has ${loose.length} loose ends`);
	}
});

test('coils keep their clearance in the tightest bend', () => {
	const { shapes } = layTrack(circle(MIN_RADIUS), TRACK.pitch, PATTERN);
	const coils = shapes.filter(shape => shape.type !== 'via' && shape.net.startsWith('PHASE')).map(shape => ({ ...shape, points: sample(shape) }));
	let closest = Infinity;
	for (const a of coils) {
		for (const b of coils) {
			if (a.net < b.net && a.layer === b.layer) {
				for (const p of a.points) {
					for (const q of b.points)
						closest = Math.min(closest, distance(p, q));
				}
			}
		}
	}
	assert.ok(closest - TRACK.traceWidth > TRACK.clearance - 0.01, `closest copper is ${closest - TRACK.traceWidth} mm apart`);

	// Vias go through every layer, so they keep away from all copper but their own.
	let nearest = Infinity;
	for (const via of shapes.filter(shape => shape.type === 'via')) {
		for (const other of shapes.filter(shape => shape.type !== 'via' && shape.layer !== LAYER.silkscreen && shape.net !== via.net)) {
			for (const p of sample(other))
				nearest = Math.min(nearest, distance(via.at, p) - (TRACK.viaPad + other.width) / 2);
		}
	}
	assert.ok(nearest > TRACK.clearance - 0.01, `closest via is ${nearest} mm away`);
});

test('straight lines never continue each other, because EasyEDA would merge them', () => {
	const [straight, ...rest] = oval.segments;
	const half = { type: 'straight', length: straight.length / 2 };
	const heading = ({ start, end }) => Math.atan2(end[1] - start[1], end[0] - start[0]);
	for (const path of [oval, { ...oval, segments: [half, ...rest, half] }]) {
		const lines = layTrack(path, TRACK.pitch, PATTERN).shapes.filter(shape => shape.type === 'line' && shape.layer !== LAYER.silkscreen);
		for (const a of lines)
			assert.ok(!lines.some(b => a !== b && a.layer === b.layer && distance(a.end, b.start) < 0.02 && Math.abs(heading(a) - heading(b)) < 0.1));
	}
});

test('arcs run the right way around', () => {
	const left = arcThrough([1, 0], [0, 1], [-1, 0]);
	assert.ok(Math.abs(left.sweep - Math.PI) < 1e-9 && Math.abs(left.radius - 1) < 1e-9);
	assert.ok(Math.abs(arcThrough([1, 0], [0, -1], [-1, 0]).sweep + Math.PI) < 1e-9);
	assert.equal(arcThrough([0, 0], [1, 0], [2, 0]), null);
});

function sample(shape) {
	const arc = shape.type === 'arc' ? arcThrough(shape.start, shape.middle, shape.end) : null;
	return Array.from({ length: 21 }, (_, i) => {
		const t = i / 20;
		if (arc) {
			const angle = arc.from + arc.sweep * t;
			return [arc.center[0] + arc.radius * Math.cos(angle), arc.center[1] + arc.radius * Math.sin(angle)];
		}
		return [shape.start[0] + (shape.end[0] - shape.start[0]) * t, shape.start[1] + (shape.end[1] - shape.start[1]) * t];
	});
}
