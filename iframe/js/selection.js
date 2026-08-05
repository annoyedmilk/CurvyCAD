(function () {
// The selected PCB primitives, turned into the path the pattern follows.
//
// Whatever was selected arrives as an unordered bag of lines and arcs in mil,
// Y down. It leaves as one ordered chain in mm, Y up, expressed as a start point
// plus a run of straights and curves. Both flips happen here, so nothing
// downstream has to know the editor's units.

	const { distance } = window.Math2D;

	// Endpoints drawn by hand never meet exactly. This is how close two ends have
	// to be before they count as the same point.
	const JOIN_TOLERANCE_MM = 0.05;

	// EasyEDA measures arcs clockwise-positive and the path is Y up, so both the
	// Y axis and the arc direction reverse together.
	const toMmX = mil => eda.sys_Unit.milToMm(mil);
	const toMmY = mil => -eda.sys_Unit.milToMm(mil);

	function meets(a, b) {
		return distance(a[0], a[1], b[0], b[1]) < JOIN_TOLERANCE_MM;
	}

	const startOf = seg => [seg.startX, seg.startY];
	const endOf = seg => [seg.endX, seg.endY];

	function reverse(seg) {
		return {
			kind: seg.kind,
			startX: seg.endX,
			startY: seg.endY,
			endX: seg.startX,
			endY: seg.startY,
			arcAngleDeg: seg.arcAngleDeg === undefined ? undefined : -seg.arcAngleDeg,
		};
	}

	// Grow a chain from the first segment, taking whichever loose segment touches
	// either end of it. Segments are reversed when they join back to front, since
	// nothing says the selection was drawn in order or in one direction.
	function orderSegments(segments) {
		if (segments.length <= 1)
			return segments;

		const remaining = segments.slice();
		const chain = [remaining.shift()];

		while (remaining.length > 0) {
			const head = chain[0];
			const tail = chain[chain.length - 1];
			let joined = false;

			for (let i = 0; i < remaining.length; i++) {
				const seg = remaining[i];

				if (meets(startOf(seg), endOf(tail)))
					chain.push(seg);
				else if (meets(endOf(seg), endOf(tail)))
					chain.push(reverse(seg));
				else if (meets(endOf(seg), startOf(head)))
					chain.unshift(seg);
				else if (meets(startOf(seg), startOf(head)))
					chain.unshift(reverse(seg));
				else
					continue;

				remaining.splice(i, 1);
				joined = true;
				break;
			}

			if (!joined) {
				throw new Error(
					`Path is broken: ${remaining.length} piece(s) do not connect to the rest. `
					+ 'Every piece has to meet the next one end to end.',
				);
			}
		}

		return chain;
	}

	// Radius from the chord and the sweep: the chord subtends the sweep angle at
	// the centre, so half the chord over the sine of half the angle is the radius.
	function arcRadius(seg) {
		const chord = distance(seg.startX, seg.startY, seg.endX, seg.endY);
		const angle = seg.arcAngleDeg * (Math.PI / 180);
		if (Math.abs(angle) < 1e-12 || chord < 1e-12)
			return null;
		return chord / (2 * Math.abs(Math.sin(angle / 2)));
	}

	function toPathElement(seg) {
		if (seg.kind === 'line')
			return { type: 'straight', length: distance(seg.startX, seg.startY, seg.endX, seg.endY) };

		const radius = arcRadius(seg);
		if (radius === null) {
			// A zero sweep is a straight line drawn with the arc tool.
			return { type: 'straight', length: distance(seg.startX, seg.startY, seg.endX, seg.endY) };
		}

		return { type: 'curve', angle: seg.arcAngleDeg * (Math.PI / 180), radius };
	}

	// Which way the pattern sets off. For a straight that is just the chord
	// direction; for an arc it is the tangent at the start, which is the radius
	// to the start point turned a quarter turn in the direction of travel.
	function initialTheta(seg) {
		const chordAngle = Math.atan2(seg.endY - seg.startY, seg.endX - seg.startX);
		if (seg.kind === 'line')
			return chordAngle;

		const radius = arcRadius(seg);
		if (radius === null)
			return chordAngle;

		const angle = seg.arcAngleDeg * (Math.PI / 180);
		const chord = distance(seg.startX, seg.startY, seg.endX, seg.endY);
		const sagitta = radius - Math.sqrt(Math.max(0, (radius * radius) - ((chord / 2) ** 2)));
		const toCentre = angle > 0 ? chordAngle + (Math.PI / 2) : chordAngle - (Math.PI / 2);
		const cx = ((seg.startX + seg.endX) / 2) + ((radius - sagitta) * Math.cos(toCentre));
		const cy = ((seg.startY + seg.endY) / 2) + ((radius - sagitta) * Math.sin(toCentre));
		const radial = Math.atan2(seg.startY - cy, seg.startX - cx);

		return angle > 0 ? radial + (Math.PI / 2) : radial - (Math.PI / 2);
	}

	// Heading on the way out of a segment. A straight leaves the way it arrived;
	// an arc has turned by its own sweep.
	function finalTheta(seg) {
		if (seg.kind === 'line')
			return initialTheta(seg);
		return initialTheta(seg) + (seg.arcAngleDeg * (Math.PI / 180));
	}

	// The pattern is carried along the path by a heading that only arcs change,
	// so a corner between two pieces cannot be represented: the track would run
	// straight through it. The original tool states the same requirement, that
	// every segment be tangent to the one before it.
	//
	// Nothing checked it, and the failure is silent and total, so a path with a
	// corner produced a track that ignored the corner. This refuses instead.
	const TANGENT_TOLERANCE_DEG = 1.0;

	function checkTangency(chain) {
		const wrap = (a) => {
			let d = a % (2 * Math.PI);
			if (d > Math.PI)
				d -= 2 * Math.PI;
			if (d < -Math.PI)
				d += 2 * Math.PI;
			return d;
		};

		let worst = 0;
		let worstAt = -1;

		for (let i = 0; i + 1 < chain.length; i++) {
			const kink = Math.abs(wrap(initialTheta(chain[i + 1]) - finalTheta(chain[i])));
			if (kink > worst) {
				worst = kink;
				worstAt = i;
			}
		}

		const worstDeg = worst * 180 / Math.PI;
		if (worstDeg > TANGENT_TOLERANCE_DEG) {
			throw new Error(
				`Piece ${worstAt + 1} meets piece ${worstAt + 2} at a ${worstDeg.toFixed(1)} degree corner. `
				+ 'The pattern can only follow a path whose pieces run smoothly into each other, '
				+ 'so round the corner off with an arc.',
			);
		}

		return worstDeg;
	}

	// Polygon source arrays mix mode tokens with numbers, so each mode has to
	// consume exactly its own token count or everything after it shifts.
	// `ARC angle x y` is four tokens; a bare pair of numbers continues a line.
	function parsePolygonSource(source) {
		const segments = [];
		if (!Array.isArray(source) || source.length === 0)
			return segments;

		// A circle has no ends to chain, so it is split into two half turns.
		if (source[0] === 'CIRCLE' && source.length >= 4) {
			const cx = toMmX(source[1]);
			const cy = toMmY(source[2]);
			const r = eda.sys_Unit.milToMm(source[3]);
			segments.push({ kind: 'arc', startX: cx, startY: cy + r, endX: cx, endY: cy - r, arcAngleDeg: 180 });
			segments.push({ kind: 'arc', startX: cx, startY: cy - r, endX: cx, endY: cy + r, arcAngleDeg: 180 });
			return segments;
		}

		let i = 0;
		let cursor = null;

		if (typeof source[0] === 'number' && typeof source[1] === 'number') {
			cursor = [toMmX(source[0]), toMmY(source[1])];
			i = 2;
		}

		const lineTo = (x, y) => {
			if (cursor)
				segments.push({ kind: 'line', startX: cursor[0], startY: cursor[1], endX: x, endY: y });
			cursor = [x, y];
		};

		while (i < source.length) {
			const token = source[i];

			if (token === 'L') {
				i++;
				while (i + 1 < source.length && typeof source[i] === 'number' && typeof source[i + 1] === 'number') {
					lineTo(toMmX(source[i]), toMmY(source[i + 1]));
					i += 2;
				}
			}
			else if (token === 'ARC' || token === 'CARC') {
				if (i + 3 >= source.length) {
					i++;
					continue;
				}
				const endX = toMmX(source[i + 2]);
				const endY = toMmY(source[i + 3]);
				if (cursor) {
					segments.push({
						kind: 'arc',
						startX: cursor[0],
						startY: cursor[1],
						endX,
						endY,
						arcAngleDeg: -source[i + 1],
					});
				}
				cursor = [endX, endY];
				i += 4;
			}
			else if (typeof token === 'number' && typeof source[i + 1] === 'number') {
				lineTo(toMmX(token), toMmY(source[i + 1]));
				i += 2;
			}
			else {
				i++;
			}
		}

		return segments;
	}

	function polygonSource(primitive, type) {
		try {
			if (type === 'Region' || type === 'Fill') {
				const polygon = primitive.getState_ComplexPolygon();
				const source = polygon && polygon.getSource();
				return Array.isArray(source) ? source : null;
			}
			if (type === 'Polyline') {
				const polygon = primitive.getState_Polygon();
				const source = polygon && polygon.getSource();
				return Array.isArray(source) ? source : null;
			}
		}
		catch {
			// A primitive that will not give up its polygon is simply skipped.
		}
		return null;
	}

	// Arc sweeps do not survive the selection.
	//
	// The same arc reports three different ways. Measured against a running
	// editor on an arc created with a 90 degree sweep: the object create()
	// returned said 90, getAll() said 90, and getAllSelectedPrimitives() said
	// 5156.62, which is 90 times 180/pi. The selection route has already turned
	// the angle from radians into degrees once too often.
	//
	// Rather than divide that back out and hope it never changes, the selection
	// is used only for the list of primitive ids. The geometry is then read from
	// getAll(), which reports what was drawn.
	const PRIMITIVE_CLASSES = {
		Line: 'pcb_PrimitiveLine',
		Arc: 'pcb_PrimitiveArc',
		Polyline: 'pcb_PrimitivePolyline',
		Region: 'pcb_PrimitiveRegion',
		Fill: 'pcb_PrimitiveFill',
	};

	// The type the selection reports cannot be trusted either. A circle drawn in
	// the editor is stored as a Polyline, the editor's own panel calls it a Line,
	// and the selection calls it a Region. Looking it up in the class the
	// selection named therefore found nothing at all, and the path came back
	// empty.
	//
	// So every class we can read is indexed by primitive id, and whichever one
	// actually holds it decides how it is read.
	async function primitivesById() {
		const byId = new Map();

		for (const [type, className] of Object.entries(PRIMITIVE_CLASSES)) {
			let all = [];
			try {
				all = await eda[className].getAll();
			}
			catch {
				continue;
			}
			for (const p of all || [])
				byId.set(p.getState_PrimitiveId(), { type, primitive: p });
		}

		return byId;
	}

	async function readPath() {
		const selected = await eda.pcb_SelectControl.getAllSelectedPrimitives();
		if (!selected || selected.length === 0)
			throw new Error('Nothing selected. Draw a path with the line or arc tool and select it.');

		const segments = [];
		const originals = [];
		const seenTypes = [];
		const unreadable = [];

		const byId = await primitivesById();

		for (const p of selected) {
			const id = p.getState_PrimitiveId();
			const found = byId.get(id);
			if (!found) {
				unreadable.push(p.getState_PrimitiveType());
				continue;
			}
			if (!seenTypes.includes(found.type))
				seenTypes.push(found.type);
			originals.push({ type: found.type, id });
		}

		for (const original of originals) {
			const type = original.type;
			const primitive = byId.get(original.id).primitive;

			if (type === 'Line') {
				segments.push({
					kind: 'line',
					startX: toMmX(primitive.getState_StartX()),
					startY: toMmY(primitive.getState_StartY()),
					endX: toMmX(primitive.getState_EndX()),
					endY: toMmY(primitive.getState_EndY()),
				});
			}
			else if (type === 'Arc') {
				segments.push({
					kind: 'arc',
					startX: toMmX(primitive.getState_StartX()),
					startY: toMmY(primitive.getState_StartY()),
					endX: toMmX(primitive.getState_EndX()),
					endY: toMmY(primitive.getState_EndY()),
					arcAngleDeg: -primitive.getState_ArcAngle(),
				});
			}
			else if (type === 'Polyline' || type === 'Region' || type === 'Fill') {
				const source = polygonSource(primitive, type);
				if (source)
					segments.push(...parsePolygonSource(source));
			}
		}

		if (segments.length === 0) {
			const found = seenTypes.concat(unreadable).join(', ') || 'nothing';
			throw new Error(
				`Nothing usable in the selection (found ${found}). `
				+ 'Draw the path with the line, arc or polyline tool.',
			);
		}

		const ordered = orderSegments(segments);
		const worstKinkDeg = checkTangency(ordered);

		const path = [{
			type: 'start',
			location: [ordered[0].startX, ordered[0].startY],
			theta: initialTheta(ordered[0]),
		}];
		for (const seg of ordered)
			path.push(toPathElement(seg));

		return { path, originals, segmentCount: ordered.length, worstKinkDeg };
	}

	window.Selection = { readPath };
})();
