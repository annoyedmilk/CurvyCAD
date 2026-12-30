import assert from 'node:assert/strict';
import { test } from 'node:test';
import { distance, endOf, segmentLength, wrapAngle } from '../src/geometry.ts';
import { outlineFromSvg } from '../src/outline.ts';
import { parsePath } from '../src/svg.ts';

const svg = d => `<svg xmlns="http://www.w3.org/2000/svg"><path id="d" d="${d}"/></svg>`;
const options = { height: 200, tolerance: 0.5, minRadius: 16 };
const length = path => path.segments.reduce((sum, segment) => sum + segmentLength(segment), 0);

function assertClosed({ path }) {
	const end = endOf(path);
	assert.ok(distance(end.position, path.start) < 1e-6, 'ends where it starts');
	assert.ok(Math.abs(wrapAngle(end.heading - path.heading)) < 1e-6, 'ends with the heading it started with');
}

test('a circle keeps its size', () => {
	const outline = outlineFromSvg(svg('M0 50A50 50 0 0 1 100 50A50 50 0 0 1 0 50Z'), options);
	assert.equal(outline.closed, true);
	assert.equal(outline.cornersOpened, 0);
	assert.ok(Math.abs(length(outline.path) - 200 * Math.PI) < 1);
	assertClosed(outline);
});

test('sharp corners are opened to a radius the coils can follow', () => {
	const outline = outlineFromSvg(svg('M0 0H300V200H0Z'), options);
	assert.equal(outline.cornersOpened, 4);
	assert.equal(outline.fits, true);
	assertClosed(outline);
});

test('an uneven outline with sharp corners still closes', () => {
	const outline = outlineFromSvg(svg('M0 0 L400 40 L330 180 L210 130 L120 260 L20 170Z'), options);
	assert.equal(outline.fits, true);
	assertClosed(outline);
});

test('the scale of the drawing makes no difference', () => {
	const large = outlineFromSvg(svg('M0 0H3000V2000H0Z'), options);
	const small = outlineFromSvg(svg('M0 0H3V2H0Z'), options);
	assert.ok(Math.abs(length(large.path) - length(small.path)) < 0.01);
});

test('the track is the same way up as the drawing', () => {
	// An open line that ends lower on the page than it starts.
	const { path, closed } = outlineFromSvg(svg('M0 0C100 0 100 200 200 200'), options);
	const end = endOf(path).position;
	assert.equal(closed, false);
	assert.ok(end[0] > path.start[0] && end[1] < path.start[1]);
	assert.ok(distance(path.start, [0, 200]) < 2 && distance(end, [200, 0]) < 2);
});

test('separate pieces are joined in any order and direction', () => {
	const outline = outlineFromSvg(svg('M0 50A50 50 0 0 1 50 0M100 50A50 50 0 0 0 50 0M50 100A50 50 0 0 0 100 50M50 100A50 50 0 0 1 0 50'), options);
	assert.equal(outline.closed, true);
	assertClosed(outline);
});

test('a drawing in pieces that do not meet is refused', () => {
	assert.throws(() => outlineFromSvg(svg('M0 0H10V10M50 50H60V60'), options), /separate lines/);
	assert.throws(() => outlineFromSvg('<svg><circle r="5"/></svg>', options), /no path/);
});

test('every path command is understood', () => {
	const ends = d => parsePath(d).at(-1).at(-1)[3].map(v => Math.round(v * 1e6) / 1e6);
	assert.deepEqual(ends('M10 10 20 20'), [20, 20]);
	assert.deepEqual(ends('m10,10h5v-5'), [15, 5]);
	assert.deepEqual(ends('M0 0c0 1 1 1 1 0s1-1 1 0'), [2, 0]);
	assert.deepEqual(ends('M0 0Q1 1 2 0T4 0'), [4, 0]);
	assert.deepEqual(ends('M0 0a1 1 0 012 0'), [2, 0]);
	assert.deepEqual(ends('M1 1L5 1 5 5Zm1 1h1'), [3, 2]);
	assert.deepEqual(ends('M.5.5L-1e1-2'), [-10, -2]);
	assert.throws(() => parsePath('M0 0L5'), /damaged/);
});

test('the drawing is read the way it is shown', () => {
	const curve = 'M0 0C100 0 100 200 200 200';
	const ends = (drawing) => {
		const { path } = outlineFromSvg(drawing, options);
		return [path.start, endOf(path).position].flat().map(v => Math.round(v / 10) * 10 + 0);
	};
	const down = ends(svg(curve));
	const up = [0, 0, 200, 200];
	assert.deepEqual(down, [0, 200, 200, 0]);
	assert.deepEqual(ends(`<svg><g transform="translate(0,400) scale(.1,-.1)"><path d="${curve}"/></g></svg>`), up);
	assert.deepEqual(ends(`<svg><g transform="rotate(90 5 5)"><g><path transform="matrix(-1 0 0 1 3 4)" d="${curve}"/></g></g></svg>`), [200, 0, 0, 200]);
	assert.deepEqual(ends(`<svg><!-- <path d="M0 0H9V9"/> --><defs><marker><path d="M0 0H9V9"/></marker></defs><g transform="scale(-1)"/><path d='${curve}'/></svg>`), down);
	assert.deepEqual(ends(`<svg><defs><path id="a" d="${curve}"/></defs><use href="#a"/></svg>`), down);
});

test('a flat line is refused', () => {
	for (const d of ['M0 0H100', 'M0 0L100 .001'])
		assert.throws(() => outlineFromSvg(svg(d), options), /flat line/);
});

test('a corner that spans the start counts once', () => {
	const stadium = svg('M200 100A20 20 0 0 1 180 120H20A20 20 0 0 1 20 80H180A20 20 0 0 1 200 100Z');
	assert.equal(outlineFromSvg(stadium, { ...options, height: 60, minRadius: 45 }).cornersOpened, 2);
});

test('an open outline does not bend tighter near its ends', () => {
	const { path, fits } = outlineFromSvg(svg('M0 0A50 50 0 0 1 0 100'), { height: 92, tolerance: 0.05, minRadius: 45 });
	assert.equal(fits, true);
	assert.ok(path.segments.every(segment => segment.type === 'straight' || segment.radius > 45.9));
});

test('a corner drawn as many short lines counts as one', () => {
	const end = (x, from) => Array.from({ length: 31 }, (_, i) => {
		const angle = from + Math.PI * i / 30;
		return `L${(x + 20 * Math.cos(angle)).toFixed(2)} ${(20 + 20 * Math.sin(angle)).toFixed(2)}`;
	}).join('');
	const path = `M20 0${end(320, -Math.PI / 2)}${end(20, Math.PI / 2)}Z`;
	assert.equal(outlineFromSvg(svg(path), { ...options, height: 40, minRadius: 45 }).cornersOpened, 2);
});
