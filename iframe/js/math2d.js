(function () {
// 2D geometry in math space: millimetres, Y up, angles in radians CCW.
//
// The PCB is Y down and works in mil, so both flips happen at the edges, in
// selection.js on the way in and emit.js on the way out. Everything between
// them is one consistent space. Pure module, no EDA calls.

	// Rotate about the origin. Standard matrix, written out because the pattern
	// projection calls this per element per cycle and a matrix object per call
	// would dominate the cost on a long path.
	function rotate(p, theta) {
		const c = Math.cos(theta);
		const s = Math.sin(theta);
		return [
			(c * p[0]) - (s * p[1]),
			(s * p[0]) + (c * p[1]),
		];
	}

	function add(a, b) {
		return [a[0] + b[0], a[1] + b[1]];
	}

	// Bend a point off a straight cycle onto a curved one.
	//
	//   u             distance travelled along the path
	//   v             transverse offset from the centreline, positive to the left
	//   signedRadius  positive turns left, negative turns right
	//
	// The centre of curvature sits at (0, radius) in the local frame and the
	// start point (0, 0) is directly below it. A point at transverse offset v
	// rides a circle of radius (radius - v), which is why the pattern stretches
	// on the outside of a bend and compresses on the inside.
	function warpPointOnArc(p, signedRadius) {
		const [u, v] = p;
		const theta = u / signedRadius;
		const rEff = signedRadius - v;
		const rotated = rotate([0, -rEff], theta);
		return [rotated[0], signedRadius + rotated[1]];
	}

	// Sweep angle in degrees for the three points, which is what
	// pcb_PrimitiveArc.create and the ARC polygon token both want.
	//
	// The builder produces start, mid and end rather than a centre and a sweep,
	// so the circumcircle is solved here. The cross product decides the winding:
	// without it the sweep is ambiguous between the short way round and the long
	// way, and picking wrong turns a gentle bend into a near-full circle.
	function threePointArcToAngle(start, mid, end) {
		const [ax, ay] = start;
		const [bx, by] = mid;
		const [cx, cy] = end;

		const d = 2 * ((ax * (by - cy)) + (bx * (cy - ay)) + (cx * (ay - by)));
		if (Math.abs(d) < 1e-12)
			return 0; // Collinear, so it is a straight line, not an arc.

		const ux = (((ax * ax) + (ay * ay)) * (by - cy)
			+ ((bx * bx) + (by * by)) * (cy - ay)
			+ ((cx * cx) + (cy * cy)) * (ay - by)) / d;
		const uy = (((ax * ax) + (ay * ay)) * (cx - bx)
			+ ((bx * bx) + (by * by)) * (ax - cx)
			+ ((cx * cx) + (cy * cy)) * (bx - ax)) / d;

		const startAngle = Math.atan2(ay - uy, ax - ux);
		const endAngle = Math.atan2(cy - uy, cx - ux);
		const cross = ((bx - ax) * (cy - ay)) - ((by - ay) * (cx - ax));

		let sweep = endAngle - startAngle;
		if (cross > 0 && sweep <= 0)
			sweep += 2 * Math.PI;
		else if (cross <= 0 && sweep >= 0)
			sweep -= 2 * Math.PI;

		return sweep * (180 / Math.PI);
	}

	function distance(x1, y1, x2, y2) {
		return Math.hypot(x2 - x1, y2 - y1);
	}

	window.Math2D = { rotate, add, warpPointOnArc, threePointArcToAngle, distance };
})();
