// The pattern that repeats along the track.
//
// The track is a linear motor with two phases. Each phase is a flat coil that
// runs along one edge, crosses the track, and returns on another layer. The
// phases sit a quarter of a cycle apart, so the magnetic field moves forward and
// takes the car with it.
//
// Dimensions come from Gauss Speedway by Jeff McBride. The magnet and the car
// set them, so they are fixed: https://github.com/mcbridejc/GaussSpeedway
// Only the vias are larger, to pass the design rules of a new board.

export const TRACK = {
	width: 10,
	pitch: 4,
	traceWidth: 0.45,
	viaDrill: 0.3,
	viaPad: 0.5,
	railWidth: 1.25,
	railGap: 6,
	clearance: 0.2,
	borderWidth: 2,
};

export const LAYER = {
	top: 1,
	silkscreen: 3,
	inner1: 15,
	inner2: 16,
} as const;

export type Layer = (typeof LAYER)[keyof typeof LAYER];

// The four magnets of a car sit 8 mm apart in length and 5 mm in width. In a bend,
// the coils fan out and the magnets no longer line up with them. At 45 mm, the
// tightest bend of Gauss Speedway, a simulated car keeps 93 percent of its force. At
// 30 mm it keeps 85 percent, and at 16 mm only 51 percent.
export const GOOD_RADIUS = 45;

// In a tighter bend, the copper on the inside comes closer than the clearance
// allows. Measured on circles: 15 mm leaves 0.162 mm, 16 mm leaves the full 0.2.
export const MIN_RADIUS = 16;

// Named nets tell the design rule check that the crossings are intentional.
const PHASE_A = 'PHASE_A';
const PHASE_B = 'PHASE_B';

// Positions along the cycle run from 0 to 1. Offsets across the track are in
// millimeters, positive to the left.
export type Element =
	// On a closed track, a piece marked as open is left out of that cycle.
	| { type: 'along'; from: number; to: number; offset: number; width: number; layer: Layer; net: string; open?: 'first' | 'last' }
	| { type: 'across'; at: number; from: number; to: number; width: number; layer: Layer; net: string }
	| { type: 'via'; at: number; offset: number; net: string };

const inner = TRACK.width / 2;
// Far enough out to clear the vias, which sit on the inner line.
const outer = inner + TRACK.viaPad / 2 + TRACK.clearance + TRACK.traceWidth / 2;
const border = outer + TRACK.borderWidth / 2;
const rail = (TRACK.railGap + TRACK.railWidth) / 2;

// From the middle of the track to the edge of its copper.
export const HALF_WIDTH = outer + TRACK.traceWidth / 2;

const { inner1, inner2 } = LAYER;
const coil = TRACK.traceWidth;

const along = (from: number, to: number, offset: number, width: number, layer: Layer, net: string, open?: 'first' | 'last'): Element =>
	({ type: 'along', from, to, offset, width, layer, net, open });
const across = (at: number, from: number, to: number, net: string): Element =>
	({ type: 'across', at, from, to, width: coil, layer: inner1, net });
const via = (at: number, offset: number, net: string): Element =>
	({ type: 'via', at, offset, net });

// A coil that closes into a ring has no ends to connect a driver to, so each coil
// is left open at the start of the track.
export const PATTERN: Element[] = [
	along(0, 1, border, TRACK.borderWidth, LAYER.silkscreen, ''),
	along(0, 1, -border, TRACK.borderWidth, LAYER.silkscreen, ''),

	along(0, 1, rail, TRACK.railWidth, LAYER.top, ''),
	along(0, 1, -rail, TRACK.railWidth, LAYER.top, ''),

	across(0, inner, -outer, PHASE_A),
	along(0, 0.5, -outer, coil, inner1, PHASE_A, 'first'),
	across(0.5, -outer, inner, PHASE_A),
	via(0.5, inner, PHASE_A),
	along(0.5, 1, inner, coil, inner2, PHASE_A),
	via(1, inner, PHASE_A),

	along(0, 0.25, outer, coil, inner1, PHASE_B, 'first'),
	across(0.25, outer, -inner, PHASE_B),
	via(0.25, -inner, PHASE_B),
	along(0.25, 0.75, -inner, coil, inner2, PHASE_B),
	via(0.75, -inner, PHASE_B),
	across(0.75, -inner, outer, PHASE_B),
	along(0.75, 1, outer, coil, inner1, PHASE_B, 'last'),
];
