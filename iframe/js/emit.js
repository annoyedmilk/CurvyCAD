(function () {
// Built primitives onto the board.
//
// Everything arrives in mm, Y up. The editor works in mil, Y down, so this is
// where both flip back. Nothing above this file knows the editor's units.

	const { threePointArcToAngle } = window.Math2D;

	// Silkscreen will not take a Line or an Arc: those create tracks, which are
	// copper objects, and on a silkscreen layer they come out unselectable. A
	// Polyline carrying the same geometry does work, so legend marks take that
	// route while copper takes the direct one.
	const SILKSCREEN_LAYERS = [3, 4];

	// The editor repaints between awaits, so yielding now and then keeps it
	// responsive on a long track. Every primitive would be slower than the work
	// itself; this is often enough to stay interactive.
	const YIELD_EVERY = 25;

	const toMil = mm => eda.sys_Unit.mmToMil(mm);

	// Copper that meets on purpose has to say so. Without a net the editor reads
	// every crossover as two unrelated nets touching and DRC reports a clearance
	// violation of 0 mm at each one.
	const netOf = p => p.net || '';
	const toBoard = p => [eda.sys_Unit.mmToMil(p[0]), eda.sys_Unit.mmToMil(-p[1])];

	const yieldToEditor = () => new Promise(resolve => setTimeout(resolve, 0));

	async function createLine(p) {
		const [sx, sy] = toBoard(p.start);
		const [ex, ey] = toBoard(p.end);

		if (SILKSCREEN_LAYERS.includes(p.layer)) {
			const polygon = eda.pcb_MathPolygon.createPolygon([sx, sy, 'L', ex, ey]);
			return polygon ? eda.pcb_PrimitivePolyline.create(netOf(p), p.layer, polygon, toMil(p.width)) : null;
		}

		return eda.pcb_PrimitiveLine.create(netOf(p), p.layer, sx, sy, ex, ey, toMil(p.width));
	}

	async function createArc(p) {
		const start = toBoard(p.start);
		const mid = toBoard(p.mid);
		const end = toBoard(p.end);
		const sweep = threePointArcToAngle(start, mid, end);

		if (SILKSCREEN_LAYERS.includes(p.layer)) {
			const polygon = eda.pcb_MathPolygon.createPolygon([start[0], start[1], 'ARC', sweep, end[0], end[1]]);
			return polygon ? eda.pcb_PrimitivePolyline.create(netOf(p), p.layer, polygon, toMil(p.width)) : null;
		}

		return eda.pcb_PrimitiveArc.create(netOf(p), p.layer, start[0], start[1], end[0], end[1], sweep, toMil(p.width));
	}

	async function createVia(p) {
		const [x, y] = toBoard(p.position);
		return eda.pcb_PrimitiveVia.create(netOf(p), x, y, toMil(p.drill), toMil(p.pad));
	}

	// The path the track replaces. Deletes are batched per type because each
	// primitive class has its own delete call and each takes a list.
	async function deleteOriginals(originals) {
		const byType = {};
		for (const o of originals) {
			if (!byType[o.type])
				byType[o.type] = [];
			byType[o.type].push(o.id);
		}

		const deleters = {
			Line: ids => eda.pcb_PrimitiveLine.delete(ids),
			Arc: ids => eda.pcb_PrimitiveArc.delete(ids),
			Polyline: ids => eda.pcb_PrimitivePolyline.delete(ids),
			Region: ids => eda.pcb_PrimitiveRegion.delete(ids),
			Fill: ids => eda.pcb_PrimitiveFill.delete(ids),
			Via: ids => eda.pcb_PrimitiveVia.delete(ids),
		};

		let failed = 0;
		for (const [type, ids] of Object.entries(byType)) {
			const deleter = deleters[type];
			if (!deleter) {
				failed += ids.length;
				continue;
			}
			try {
				await deleter(ids);
			}
			catch (err) {
				failed += ids.length;
				console.error('[curvycad] could not delete', type, err);
			}
		}

		return failed;
	}

	async function emitAll(primitives, options = {}) {
		const onProgress = options.onProgress || (() => {});
		let created = 0;
		let failed = 0;

		for (let i = 0; i < primitives.length; i++) {
			const p = primitives[i];

			try {
				let result = null;
				if (p.kind === 'line')
					result = await createLine(p);
				else if (p.kind === 'arc')
					result = await createArc(p);
				else if (p.kind === 'via')
					result = await createVia(p);

				if (result)
					created++;
				else
					failed++;
			}
			catch (err) {
				failed++;
				console.error('[curvycad] could not create', p.kind, err);
			}

			if (i % YIELD_EVERY === 0) {
				onProgress(i, primitives.length);
				await yieldToEditor();
			}
		}

		return { created, failed };
	}

	window.Emitter = { emitAll, deleteOriginals };
})();
