import assert from 'node:assert/strict';
import { test } from 'node:test';
import { distance, endOf } from '../src/geometry.ts';
import { chain, readPolygon, toPath } from '../src/selection.ts';

const line = (start, end) => ({ start, end, sweep: 0 });

test('lines and arcs join into one path, whatever their order', () => {
	const strokes = [
		line([0, 0], [100, 0]),
		{ start: [0, 60], end: [0, 0], sweep: Math.PI },
		line([0, 60], [100, 60]),
		{ start: [100, 0], end: [100, 60], sweep: Math.PI },
	];
	const path = toPath(chain(strokes));
	assert.equal(path.segments.length, 4);
	assert.ok(distance(endOf(path).position, path.start) < 1e-9);
});

test('gaps and sharp corners are refused', () => {
	assert.throws(() => chain([line([0, 0], [10, 0]), line([20, 0], [30, 0])]), /gap/);
	assert.throws(() => toPath(chain([line([0, 0], [10, 0]), line([10, 0], [10, 10])])), /sharp corner/);
});

test('polygons are read in mils', () => {
	assert.deepEqual(readPolygon([0, 0, 'L', 1000, 0, 'ARC', 180, 1000, 1000]).map(s => Math.round(s.sweep * 180 / Math.PI)), [0, 180]);
	const circle = toPath(readPolygon(['CIRCLE', 0, 0, 1000]));
	assert.ok(circle.segments.every(segment => Math.abs(segment.radius - 25.4) < 1e-9));
});

test('a closed path stays closed when its ends are slightly off', () => {
	const oval = (y, sweep) => toPath(chain([
		line([0, 0], [100, 0]),
		{ start: [100, y], end: [100, 60], sweep },
		line([100, 60], [0, 60]),
		{ start: [0, 60], end: [0, 0], sweep: Math.PI },
	]));
	for (const path of [oval(0.02, Math.PI), oval(0, Math.PI - 0.015)])
		assert.ok(distance(endOf(path).position, path.start) < 1e-6);
});

test('a curve made of short lines is still a curve', () => {
	const point = i => [100 * Math.cos(i * Math.PI / 200), 100 * Math.sin(i * Math.PI / 200)];
	const circle = count => toPath(chain(Array.from({ length: count }, (_, i) => line(point(i), point(i + 1)))));
	assert.ok(circle(400).segments.every(segment => Math.abs(segment.radius - 100) < 0.01));
	assert.ok(distance(endOf(circle(400)).position, [100, 0]) < 1e-6);
	assert.ok(distance(endOf(circle(200)).position, [-100, 0]) < 1);
});
