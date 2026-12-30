import assert from 'node:assert/strict';
import { test } from 'node:test';
import { measureCoil, overlaps } from '../src/coil.ts';
import { PATTERN, TRACK } from '../src/pattern.ts';
import { layTrack } from '../src/track.ts';

const curve = (degrees, radius) => ({ type: 'curve', angle: degrees * Math.PI / 180, radius });
const straight = length => ({ type: 'straight', length });

test('the coils match Gauss Speedway, whose lap is 532 mm', () => {
	const path = { start: [0, 0], heading: 0, segments: [straight(124.6), curve(180, 45), straight(124.6), curve(180, 45)] };
	const track = layTrack(path, TRACK.pitch, PATTERN);
	const { resistance, inductance } = measureCoil(track, '1');
	// Its author gives about 5 ohms, connections included.
	assert.ok(resistance > 4 && resistance < 5, `${resistance} ohms`);
	assert.ok(inductance > 1 && inductance < 2, `${inductance} microhenries`);
	assert.ok(measureCoil(track, '0.5').resistance > 1.9 * resistance);
});

test('a track that runs into itself is found', () => {
	const oval = radius => ({ start: [0, 0], heading: 0, segments: [straight(100), curve(180, radius), straight(100), curve(180, radius)] });
	assert.equal(overlaps(oval(16), true), false);
	assert.equal(overlaps(oval(5), true), true);
	const crossing = { start: [0, 0], heading: 0, segments: [straight(100), curve(270, 30), straight(100)] };
	assert.equal(overlaps(crossing, false), true);
});
