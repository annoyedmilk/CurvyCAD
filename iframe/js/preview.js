(function () {
// Draws the built primitives on the canvas.
//
// This renders the same array that emit.js sends to the board, so what is on
// screen is what will be drawn. Millimetres are mapped to canvas pixels once,
// fitted to whatever the track turned out to be.

	const { threePointArcToAngle } = window.Math2D;

	// Rough visual match to the editor: copper orange, inner copper violet,
	// silkscreen white. Vias are drawn as rings so the drill stays visible.
	const LAYER_COLORS = {
		1: '#ff9840', // TOP
		2: '#4a9eff', // BOTTOM
		3: '#ffffff', // TOP_SILKSCREEN
		4: '#d0d0d0', // BOTTOM_SILKSCREEN
		15: '#b06bff', // INNER_1
		16: '#39d0ff', // INNER_2
	};

	const LAYER_NAMES = {
		1: 'top copper',
		2: 'bottom copper',
		3: 'top silk',
		4: 'bottom silk',
		15: 'inner 1',
		16: 'inner 2',
	};

	const VIA_COLOR = '#f5f5a0';
	const PATH_COLOR = '#5a5a60';
	const MARGIN_PX = 14;

	function colorFor(layer) {
		return LAYER_COLORS[layer] || '#9a9aa0';
	}

	function nameFor(layer) {
		return LAYER_NAMES[layer] || `layer ${layer}`;
	}

	// Everything drawn, in millimetres, so the fit covers the track rather than
	// just the path it was built from.
	function boundsOf(primitives) {
		let minX = Infinity;
		let minY = Infinity;
		let maxX = -Infinity;
		let maxY = -Infinity;

		const include = (p, pad) => {
			minX = Math.min(minX, p[0] - pad);
			minY = Math.min(minY, p[1] - pad);
			maxX = Math.max(maxX, p[0] + pad);
			maxY = Math.max(maxY, p[1] + pad);
		};

		for (const p of primitives) {
			if (p.kind === 'via') {
				include(p.position, p.pad / 2);
			}
			else {
				const half = p.width / 2;
				include(p.start, half);
				include(p.end, half);
				if (p.mid)
					include(p.mid, half);
			}
		}

		if (!Number.isFinite(minX))
			return null;

		return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
	}

	// One transform for the whole drawing: fit the bounds into the canvas, keep
	// the aspect, and flip Y because the canvas counts downwards.
	function fitTransform(bounds, canvas) {
		const usableW = Math.max(1, canvas.width - (2 * MARGIN_PX));
		const usableH = Math.max(1, canvas.height - (2 * MARGIN_PX));
		const scale = Math.min(
			usableW / Math.max(bounds.width, 1e-6),
			usableH / Math.max(bounds.height, 1e-6),
		);

		const offsetX = ((canvas.width - (bounds.width * scale)) / 2) - (bounds.minX * scale);
		const offsetY = ((canvas.height - (bounds.height * scale)) / 2) + (bounds.maxY * scale);

		return {
			scale,
			toCanvas: p => [(p[0] * scale) + offsetX, offsetY - (p[1] * scale)],
		};
	}

	// The canvas arc call wants a centre, a radius and two angles, but the
	// builder produced three points on the arc. Solving the circumcircle here
	// keeps builder.js free of drawing concerns.
	function strokeArc(ctx, tf, p) {
		const start = tf.toCanvas(p.start);
		const mid = tf.toCanvas(p.mid);
		const end = tf.toCanvas(p.end);

		const d = 2 * ((start[0] * (mid[1] - end[1])) + (mid[0] * (end[1] - start[1])) + (end[0] * (start[1] - mid[1])));
		if (Math.abs(d) < 1e-9) {
			ctx.beginPath();
			ctx.moveTo(start[0], start[1]);
			ctx.lineTo(end[0], end[1]);
			ctx.stroke();
			return;
		}

		const sq = q => (q[0] * q[0]) + (q[1] * q[1]);
		const cx = ((sq(start) * (mid[1] - end[1])) + (sq(mid) * (end[1] - start[1])) + (sq(end) * (start[1] - mid[1]))) / d;
		const cy = ((sq(start) * (end[0] - mid[0])) + (sq(mid) * (start[0] - end[0])) + (sq(end) * (mid[0] - start[0]))) / d;
		const radius = Math.hypot(start[0] - cx, start[1] - cy);

		// Canvas angles run clockwise on a Y-down surface, and threePointArcToAngle
		// reports the sweep in the same frame, so its sign gives the direction.
		const sweep = threePointArcToAngle(start, mid, end);
		ctx.beginPath();
		ctx.arc(cx, cy, radius, Math.atan2(start[1] - cy, start[0] - cx), Math.atan2(end[1] - cy, end[0] - cx), sweep < 0);
		ctx.stroke();
	}

	// Layers are drawn back to front so the marks a person reads sit on top:
	// inner copper, then outer copper, then silkscreen, then the vias.
	const DRAW_ORDER = [16, 15, 2, 1, 4, 3];

	function layerRank(layer) {
		const i = DRAW_ORDER.indexOf(layer);
		return i < 0 ? -1 : i;
	}

	function draw(canvas, primitives, path, guide) {
		const ctx = canvas.getContext('2d');
		ctx.clearRect(0, 0, canvas.width, canvas.height);

		const bounds = boundsOf(primitives);
		if (!bounds)
			return { layers: [], scale: 0 };

		const tf = fitTransform(bounds, canvas);

		// The centreline the track was built along, faint and underneath. On an
		// imported drawing this is the smoothed line rather than the one traced,
		// so seeing it is the quickest way to tell what the rounding did.
		if (guide && guide.length > 1) {
			ctx.strokeStyle = PATH_COLOR;
			ctx.lineWidth = 1;
			ctx.setLineDash([5, 4]);
			ctx.beginPath();
			guide.forEach((p, i) => {
				const c = tf.toCanvas(p);
				ctx[i === 0 ? 'moveTo' : 'lineTo'](c[0], c[1]);
			});
			ctx.stroke();
			ctx.setLineDash([]);
		}

		// Where the pattern starts, which is where a seam would show.
		const startEl = path && path.find(el => el.type === 'start');
		if (startEl) {
			const p = tf.toCanvas(startEl.location);
			ctx.strokeStyle = '#73d13d';
			ctx.lineWidth = 2;
			ctx.beginPath();
			ctx.arc(p[0], p[1], 5, 0, Math.PI * 2);
			ctx.stroke();
		}

		ctx.lineCap = 'round';
		ctx.lineJoin = 'round';

		const traces = primitives.filter(p => p.kind !== 'via');
		traces.sort((a, b) => layerRank(a.layer) - layerRank(b.layer));

		const used = [];
		for (const p of traces) {
			if (!used.includes(p.layer))
				used.push(p.layer);

			ctx.strokeStyle = colorFor(p.layer);
			// Real width, so a line too thin to build looks too thin to build.
			ctx.lineWidth = Math.max(1, p.width * tf.scale);

			if (p.kind === 'arc') {
				strokeArc(ctx, tf, p);
			}
			else {
				const start = tf.toCanvas(p.start);
				const end = tf.toCanvas(p.end);
				ctx.beginPath();
				ctx.moveTo(start[0], start[1]);
				ctx.lineTo(end[0], end[1]);
				ctx.stroke();
			}
		}

		for (const p of primitives) {
			if (p.kind !== 'via')
				continue;
			const c = tf.toCanvas(p.position);
			ctx.fillStyle = VIA_COLOR;
			ctx.beginPath();
			ctx.arc(c[0], c[1], Math.max(1.5, (p.pad / 2) * tf.scale), 0, Math.PI * 2);
			ctx.fill();

			// The drill, so a via reads as a hole rather than a dot.
			ctx.fillStyle = '#1b1b1d';
			ctx.beginPath();
			ctx.arc(c[0], c[1], Math.max(0.5, (p.drill / 2) * tf.scale), 0, Math.PI * 2);
			ctx.fill();
		}

		const layers = used
			.slice()
			.sort((a, b) => layerRank(b) - layerRank(a))
			.map(layer => ({ layer, name: nameFor(layer), color: colorFor(layer) }));

		if (primitives.some(p => p.kind === 'via'))
			layers.push({ layer: 'via', name: 'vias', color: VIA_COLOR });

		return { layers, scale: tf.scale, bounds };
	}

	window.Preview = { draw };
})();
