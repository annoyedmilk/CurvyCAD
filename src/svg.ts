// Reads the first visible path of an SVG drawing as lists of points, one per subpath.
// Points stay in the units of the drawing, and y points down.

import type { Point } from './geometry.ts';
import { add, distance, rotate } from './geometry.ts';
import { t } from './text.ts';

type Cubic = [Point, Point, Point, Point];

const TAG = /<!--.*?-->|<(\/?)([\w:-]+)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/gs;
// What these hold is not drawn where it stands.
const HIDDEN = /^(defs|clipPath|mask|marker|pattern|symbol)$/;
// A drawing this many times wider than high is a line, not a track.
const FLAT = 50;

export function readSvg(svg: string, step: (height: number) => number): Point[][] {
	const path = findPath(svg);
	if (!path)
		throw new Error(t('This SVG has no path. In your drawing app, convert the shape to a path, then export it again.'));

	const place = readTransforms(path.transforms);
	const subpaths = parsePath(path.data).filter(curves => curves.length > 0)
		.map(curves => curves.map(curve => curve.map(place) as Cubic));
	if (subpaths.length === 0)
		throw new Error(t('The path in this SVG is empty. Choose a drawing with a line to follow.'));

	const [width, height] = ([0, 1] as const).map((axis) => {
		const values = subpaths.flat(2).map(point => point[axis]);
		return values.reduce((a, b) => Math.max(a, b)) - values.reduce((a, b) => Math.min(a, b));
	}) as Point;
	if (!(height > width / FLAT))
		throw new Error(t('This drawing is a flat line. Choose a drawing of a track.'));
	const spacing = step(height);
	return subpaths.map(curves => flatten(curves, spacing));
}

// The first path that is drawn, with its own transforms after those around it. If
// every path is hidden, such as one drawn by a use element, the first one counts.
function findPath(svg: string): { data: string; transforms: string } | undefined {
	const groups = [{ hidden: false, transforms: '' }];
	let fallback;
	for (const [, close, name, attributes, empty] of svg.matchAll(TAG)) {
		if (!name)
			continue;
		if (close) {
			groups.pop();
			continue;
		}
		const read = (key: string): string =>
			new RegExp(`\\s${key}\\s*=\\s*(["'])(.*?)\\1`, 's').exec(attributes!)?.[2] ?? '';
		const around = groups.at(-1);
		const hidden = around?.hidden || HIDDEN.test(name);
		const transforms = `${around?.transforms ?? ''} ${read('transform')}`;
		const data = name === 'path' && read('d');
		if (data) {
			if (!hidden)
				return { data, transforms };
			fallback ??= { data, transforms };
		}
		if (!empty)
			groups.push({ hidden, transforms });
	}
	return fallback;
}

// The last transform in the list comes first.
function readTransforms(list: string): (point: Point) => Point {
	const steps = [...list.matchAll(/(\w+)\s*\(([^)]*)\)/g)].reverse().map(([, name, text]) => {
		const values = (text!.match(/[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/gi) ?? []).map(Number);
		const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0] = values;
		const angle = a * Math.PI / 180;
		return ([x, y]: Point): Point => {
			switch (name) {
				case 'matrix': return [a * x + c * y + e, b * x + d * y + f];
				case 'translate': return [x + a, y + b];
				case 'scale': return [x * a, y * (values[1] ?? a)];
				case 'rotate': return add([b, c], rotate([x - b, y - c], angle));
				case 'skewX': return [x + y * Math.tan(angle), y];
				case 'skewY': return [x, y + x * Math.tan(angle)];
				default: return [x, y];
			}
		};
	});
	return point => steps.reduce((moved, step) => step(moved), point);
}

// Every command becomes cubic curves, so there is only one kind of piece.
export function parsePath(data: string): Cubic[][] {
	const subpaths: Cubic[][] = [];
	let curves: Cubic[] = [];
	let index = 0;
	let position: Point = [0, 0];
	let origin: Point = [0, 0];
	let control: Point | null = null;
	let command = '';
	let previous = '';

	const match = (pattern: RegExp): string | undefined => {
		pattern.lastIndex = index;
		const found = pattern.exec(data);
		if (found)
			index = pattern.lastIndex;
		return found?.[1];
	};
	const required = (text: string | undefined): number => {
		if (text === undefined)
			throw new Error(t('The path in this SVG is damaged. Export it again from your drawing app.'));
		return Number(text);
	};
	const number = (): number => required(match(/[\s,]*([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)/iy));
	const flag = (): boolean => required(match(/[\s,]*([01])/y)) === 1;
	const relative = (): boolean => command === command.toLowerCase();
	const point = (): Point => {
		const x = number();
		const y = number();
		return relative() ? [position[0] + x, position[1] + y] : [x, y];
	};
	const curveTo = (a: Point, b: Point, end: Point): void => {
		curves.push([position, a, b, end]);
		position = end;
	};
	const lineTo = (end: Point): void => {
		if (distance(position, end) > 0)
			curveTo(mix(position, end, 1 / 3), mix(position, end, 2 / 3), end);
	};
	const quadTo = (c: Point, end: Point): void => {
		curveTo(mix(position, c, 2 / 3), mix(end, c, 2 / 3), end);
		control = c;
	};
	// The mirror image of the last control point, for the smooth commands.
	const reflected = (after: string): Point =>
		control && after.includes(previous) ? mix(control, position, 2) : position;

	while (index < data.length) {
		const next = match(/[\s,]*([mlhvcsqtaz])/iy);
		if (next) {
			command = next;
		}
		else if (/^[\s,]*$/.test(data.slice(index))) {
			break;
		}
		else if (command === '' || command.toLowerCase() === 'z') {
			required(undefined);
		}

		const kind = command.toLowerCase();
		if (kind === 'm') {
			position = point();
			origin = position;
			curves = [];
			subpaths.push(curves);
			// More points after a move are lines.
			command = relative() ? 'l' : 'L';
		}
		else if (kind === 'z') {
			lineTo(origin);
		}
		else if (kind === 'l') {
			lineTo(point());
		}
		else if (kind === 'h') {
			const x = number();
			lineTo([relative() ? position[0] + x : x, position[1]]);
		}
		else if (kind === 'v') {
			const y = number();
			lineTo([position[0], relative() ? position[1] + y : y]);
		}
		else if (kind === 'c' || kind === 's') {
			const a = kind === 'c' ? point() : reflected('cs');
			const b = point();
			curveTo(a, b, point());
			control = b;
		}
		else if (kind === 'q') {
			const c = point();
			quadTo(c, point());
		}
		else if (kind === 't') {
			const c = reflected('qt');
			quadTo(c, point());
		}
		else if (kind === 'a') {
			const rx = number();
			const ry = number();
			const tilt = number() * Math.PI / 180;
			const large = flag();
			const clockwise = flag();
			for (const [a, b, end] of arcToCubics(position, point(), rx, ry, tilt, large, clockwise))
				curveTo(a, b, end);
		}
		previous = kind;
	}

	return subpaths;
}

function mix(a: Point, b: Point, t: number): Point {
	return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

// Follows the arc conversion in the SVG specification, appendix B.2.4.
function arcToCubics(start: Point, end: Point, radiusX: number, radiusY: number, tilt: number, large: boolean, sweep: boolean): [Point, Point, Point][] {
	let rx = Math.abs(radiusX);
	let ry = Math.abs(radiusY);
	if (distance(start, end) === 0)
		return [];
	if (rx === 0 || ry === 0)
		return [[mix(start, end, 1 / 3), mix(start, end, 2 / 3), end]];

	const cos = Math.cos(tilt);
	const sin = Math.sin(tilt);
	const dx = (start[0] - end[0]) / 2;
	const dy = (start[1] - end[1]) / 2;
	const x = cos * dx + sin * dy;
	const y = cos * dy - sin * dx;

	// Radii too small to reach both ends grow until they do.
	const grow = Math.sqrt(Math.max(1, (x / rx) ** 2 + (y / ry) ** 2));
	rx *= grow;
	ry *= grow;

	const spread = (rx * y) ** 2 + (ry * x) ** 2;
	const factor = Math.sqrt(Math.max(0, (rx * ry) ** 2 / spread - 1)) * (large === sweep ? -1 : 1);
	const cx = factor * rx * y / ry;
	const cy = -factor * ry * x / rx;

	const from = Math.atan2((y - cy) / ry, (x - cx) / rx);
	let turn = Math.atan2((-y - cy) / ry, (-x - cx) / rx) - from;
	if (sweep && turn < 0)
		turn += 2 * Math.PI;
	else if (!sweep && turn > 0)
		turn -= 2 * Math.PI;

	const place = (px: number, py: number): Point => [
		cos * (cx + rx * px) - sin * (cy + ry * py) + (start[0] + end[0]) / 2,
		sin * (cx + rx * px) + cos * (cy + ry * py) + (start[1] + end[1]) / 2,
	];

	const count = Math.max(1, Math.ceil(Math.abs(turn) / (Math.PI / 4) - 1e-9));
	const part = turn / count;
	const handle = 4 / 3 * Math.tan(part / 4);
	return Array.from({ length: count }, (_, i): [Point, Point, Point] => {
		const a = from + i * part;
		const b = a + part;
		return [
			place(Math.cos(a) - handle * Math.sin(a), Math.sin(a) + handle * Math.cos(a)),
			place(Math.cos(b) + handle * Math.sin(b), Math.sin(b) - handle * Math.cos(b)),
			i === count - 1 ? end : place(Math.cos(b), Math.sin(b)),
		];
	});
}

function flatten(curves: Cubic[], spacing: number): Point[] {
	const points: Point[] = [curves[0]![0]];
	for (const [a, b, c, d] of curves) {
		const steps = Math.max(1, Math.ceil((distance(a, b) + distance(b, c) + distance(c, d)) / spacing));
		for (let i = 1; i <= steps; i++) {
			const t = i / steps;
			const ab = mix(a, b, t);
			const bc = mix(b, c, t);
			const cd = mix(c, d, t);
			points.push(mix(mix(ab, bc, t), mix(bc, cd, t), t));
		}
	}
	return points;
}
