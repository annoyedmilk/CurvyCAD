// Draws a track on the board.

import type { Point } from './geometry.ts';
import type { Originals } from './selection.ts';
import type { Shape } from './track.ts';
import { arcThrough } from './geometry.ts';
import { LAYER, TRACK } from './pattern.ts';
import { t } from './text.ts';

const mil = (mm: number): number => mm / 0.0254;
const degrees = (radians: number): number => radians * 180 / Math.PI;

// Often enough to keep the editor responsive, rarely enough to stay quick.
const BATCH = 50;

export interface DrawOptions {
	// Objects the track replaces.
	replace: Originals | null;
	onProgress: (done: number, total: number) => void;
}

// Draws every shape as a single step in the undo history. If anything fails, the
// board goes back to the way it was. Returns true if inner layers were added.
export async function drawTrack(shapes: Shape[], { replace, onProgress }: DrawOptions): Promise<boolean> {
	const addLayers = await eda.pcb_Layer.getTheNumberOfCopperLayers() < 4;
	if (addLayers && !await eda.pcb_Layer.setTheNumberOfCopperLayers(4))
		throw new Error(t('The track needs four copper layers. Add them in Layer Manager, then try again.'));

	const { groupId } = await eda.pcb_Document.beginCommandGroup('Create Track');
	try {
		if (replace?.lines.length)
			await eda.pcb_PrimitiveLine.delete(replace.lines);
		if (replace?.arcs.length)
			await eda.pcb_PrimitiveArc.delete(replace.arcs);
		if (replace?.polylines.length)
			await eda.pcb_PrimitivePolyline.delete(replace.polylines);
		for (const [i, shape] of shapes.entries()) {
			if (i % BATCH === 0) {
				onProgress(i, shapes.length);
				await new Promise(resolve => setTimeout(resolve));
			}
			if (!await draw(shape))
				throw new Error(`EasyEDA did not draw a ${shape.type}.`);
		}
	}
	catch (error) {
		await eda.pcb_Document.rollbackCommandGroup(groupId);
		if (addLayers)
			await eda.pcb_Layer.setTheNumberOfCopperLayers(2);
		throw new Error(t('The track could not be drawn. The board is unchanged. Reopen the board, then try again.'), { cause: error });
	}
	await eda.pcb_Document.commitCommandGroup(groupId);
	return addLayers;
}

async function draw(shape: Shape): Promise<unknown> {
	if (shape.type === 'via')
		return eda.pcb_PrimitiveVia.create(shape.net, mil(shape.at[0]), mil(shape.at[1]), mil(TRACK.viaDrill), mil(TRACK.viaPad));

	const [x1, y1] = shape.start.map(mil) as Point;
	const [x2, y2] = shape.end.map(mil) as Point;
	const width = mil(shape.width);
	const arc = shape.type === 'arc' ? arcThrough(shape.start, shape.middle, shape.end) : null;
	const sweep = arc ? degrees(arc.sweep) : 0;

	// Lines and arcs are copper only. Silkscreen takes a polyline.
	if (shape.layer === LAYER.silkscreen) {
		const polygon = eda.pcb_MathPolygon.createPolygon(arc ? [x1, y1, 'ARC', sweep, x2, y2] : [x1, y1, 'L', x2, y2]);
		return polygon && eda.pcb_PrimitivePolyline.create(shape.net, shape.layer, polygon, width);
	}
	return arc
		? eda.pcb_PrimitiveArc.create(shape.net, shape.layer, x1, y1, x2, y2, sweep, width)
		: eda.pcb_PrimitiveLine.create(shape.net, shape.layer, x1, y1, x2, y2, width);
}

// Shows the result, and runs the design rule check of EasyEDA. Returns true if
// the whole board passes.
export async function checkBoard(): Promise<boolean> {
	await eda.dmt_EditorControl.zoomToAllPrimitives();
	return eda.pcb_Drc.check(true, false, false);
}
