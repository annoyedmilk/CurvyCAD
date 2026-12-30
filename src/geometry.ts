// Plane geometry. Lengths are in millimeters, angles in radians, and y points
// up, exactly as on the board.

export type Point = [x: number, y: number];

export type Segment =
	| { type: 'straight'; length: number }
	// A positive angle turns left.
	| { type: 'curve'; angle: number; radius: number };

export interface Path {
	start: Point;
	heading: number;
	segments: Segment[];
}

export function add(a: Point, b: Point): Point {
	return [a[0] + b[0], a[1] + b[1]];
}

export function distance(a: Point, b: Point): number {
	return Math.hypot(b[0] - a[0], b[1] - a[1]);
}

export function rotate([x, y]: Point, angle: number): Point {
	const c = Math.cos(angle);
	const s = Math.sin(angle);
	return [c * x - s * y, s * x + c * y];
}

// Wraps an angle to the range -π to π.
export function wrapAngle(angle: number): number {
	return Math.atan2(Math.sin(angle), Math.cos(angle));
}

export function segmentLength(segment: Segment): number {
	return segment.type === 'straight' ? segment.length : Math.abs(segment.angle) * segment.radius;
}

// Bends a point beside a straight line onto a circle. The point is given as the
// distance traveled and the offset to the left. A positive radius turns left.
export function bendOntoArc([along, offset]: Point, signedRadius: number): Point {
	const [x, y] = rotate([0, offset - signedRadius], along / signedRadius);
	return [x, y + signedRadius];
}

// Evenly spaced points along a path, from its start.
export function pointsAlong({ start, heading, segments }: Path, step: number): Point[] {
	const points: Point[] = [];
	let position = start;
	let direction = heading;
	let offset = 0;
	for (const segment of segments) {
		const length = segmentLength(segment);
		const radius = segment.type === 'curve' ? segment.radius * Math.sign(segment.angle) : 0;
		const place = (along: number): Point =>
			add(position, rotate(radius ? bendOntoArc([along, 0], radius) : [along, 0], direction));
		for (; offset < length; offset += step)
			points.push(place(offset));
		offset -= length;
		position = place(length);
		if (segment.type === 'curve')
			direction += segment.angle;
	}
	return points;
}

// Follows a path and returns where it ends.
export function endOf({ start, heading, segments }: Path): { position: Point; heading: number } {
	let position = start;
	for (const segment of segments) {
		const step: Point = segment.type === 'straight'
			? [segment.length, 0]
			: bendOntoArc([segmentLength(segment), 0], segment.radius * Math.sign(segment.angle));
		position = add(position, rotate(step, heading));
		if (segment.type === 'curve')
			heading += segment.angle;
	}
	return { position, heading };
}

export interface Arc {
	center: Point;
	radius: number;
	from: number;
	// Positive runs counterclockwise.
	sweep: number;
}

// The arc through three points, or null if they lie on a line.
export function arcThrough(a: Point, b: Point, c: Point): Arc | null {
	// Measured from the first point, which keeps the numbers small and precise.
	const bx = b[0] - a[0];
	const by = b[1] - a[1];
	const cx = c[0] - a[0];
	const cy = c[1] - a[1];
	const cross = bx * cy - by * cx;
	if (Math.abs(cross) < 1e-12)
		return null;

	const b2 = bx * bx + by * by;
	const c2 = cx * cx + cy * cy;
	const ux = (cy * b2 - by * c2) / (2 * cross);
	const uy = (bx * c2 - cx * b2) / (2 * cross);
	const from = Math.atan2(-uy, -ux);

	// The turn from a to b to c tells which way around the arc runs.
	let sweep = Math.atan2(cy - uy, cx - ux) - from;
	if (cross > 0 && sweep <= 0)
		sweep += 2 * Math.PI;
	else if (cross < 0 && sweep >= 0)
		sweep -= 2 * Math.PI;

	return { center: [a[0] + ux, a[1] + uy], radius: Math.hypot(ux, uy), from, sweep };
}
