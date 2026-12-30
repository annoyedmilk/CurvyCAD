// Draws a track on a canvas, the same way up as on the board.

import type { Arc, Point } from './geometry.ts';
import type { Layer } from './pattern.ts';
import type { Track } from './track.ts';
import type { View } from './zoom.ts';
import { arcThrough } from './geometry.ts';
import { LAYER, TRACK } from './pattern.ts';

// From the back of the board to the front.
const ORDER: Layer[] = [LAYER.inner2, LAYER.inner1, LAYER.top, LAYER.silkscreen];
const MARGIN = 24;
// Height of the legend below the track.
const LEGEND = 32;

export function drawPreview(canvas: HTMLCanvasElement, track: Track, guide: Point[], view: View): void {
	const ratio = window.devicePixelRatio;
	const width = canvas.clientWidth;
	const height = canvas.clientHeight;
	canvas.width = width * ratio;
	canvas.height = height * ratio;

	const context = canvas.getContext('2d')!;
	if (track.shapes.length === 0)
		return;

	// The text color resolves to the light or dark variant, a variable does not.
	const color = (name: string): string => {
		canvas.style.color = `var(--${name})`;
		return getComputedStyle(canvas).color;
	};
	const { left, right, top, bottom } = extent(track);
	const scale = view.scale * Math.min((width - 2 * MARGIN) / (right - left), (height - 2 * MARGIN - LEGEND) / (top - bottom));

	// From here on, one unit is one millimeter and y points up.
	context.scale(ratio, ratio);
	// The room for the legend grows along, so zooming keeps the point under the pointer.
	context.translate(width / 2 + view.x, height / 2 + view.y - view.scale * LEGEND / 2);
	context.scale(scale, -scale);
	context.translate(-(left + right) / 2, -(top + bottom) / 2);

	for (const layer of ORDER) {
		context.strokeStyle = color(`layer-${layer}`);
		for (const shape of track.shapes) {
			if (shape.type === 'via' || shape.layer !== layer)
				continue;
			context.lineWidth = Math.max(shape.width, 0.5 / scale);
			context.lineCap = 'round';
			context.beginPath();
			const arc = shape.type === 'arc' ? arcThrough(shape.start, shape.middle, shape.end) : null;
			if (arc) {
				context.arc(...arc.center, arc.radius, arc.from, arc.from + arc.sweep, arc.sweep < 0);
			}
			else {
				context.moveTo(...shape.start);
				context.lineTo(...shape.end);
			}
			context.stroke();
		}
	}

	context.fillStyle = color('via');
	for (const shape of track.shapes) {
		if (shape.type !== 'via')
			continue;
		context.beginPath();
		context.arc(...shape.at, TRACK.viaPad / 2, 0, 2 * Math.PI);
		context.fill();
	}

	if (track.closed) {
		context.fillStyle = color('start');
		context.beginPath();
		context.arc(...track.start, 5 / scale, 0, 2 * Math.PI);
		context.fill();
	}

	if (guide.length > 0) {
		context.strokeStyle = color('guide');
		context.lineWidth = 1.5 / scale;
		context.setLineDash([5 / scale, 4 / scale]);
		context.beginPath();
		guide.forEach(point => context.lineTo(...point));
		context.stroke();
	}
}

function alongArc({ center, radius, from, sweep }: Arc): Point[] {
	return Array.from({ length: 33 }, (_, i): Point => {
		const angle = from + sweep * i / 32;
		return [center[0] + radius * Math.cos(angle), center[1] + radius * Math.sin(angle)];
	});
}

// The outer edges of the track, including the border.
export function extent({ shapes }: Track): { left: number; right: number; top: number; bottom: number } {
	const box = { left: Infinity, right: -Infinity, top: -Infinity, bottom: Infinity };
	for (const shape of shapes) {
		if (shape.type === 'via')
			continue;
		const half = shape.width / 2;
		const arc = shape.type === 'arc' ? arcThrough(shape.start, shape.middle, shape.end) : null;
		const points = arc ? alongArc(arc) : [shape.start, shape.end];
		for (const [x, y] of points) {
			box.left = Math.min(box.left, x - half);
			box.right = Math.max(box.right, x + half);
			box.bottom = Math.min(box.bottom, y - half);
			box.top = Math.max(box.top, y + half);
		}
	}
	return box;
}
