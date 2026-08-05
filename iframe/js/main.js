(function () {
// Orchestration and UI wiring.
//
// A path comes from one of two places: a drawing imported as SVG, or primitives
// selected in the editor. Either way it is kept, and edits rebuild the track
// from it, so the preview stays live without touching the board. Generate runs
// the same build and sends it, which is what makes the preview trustworthy.

	const PREVIEW_DEBOUNCE_MS = 90;

	// How the drawing is fitted to the board is the only thing to choose. The
	// track geometry and the layers it is built on are both fixed by the design
	// it came from; see pattern.js.
	const IMPORT_FIELDS = ['boardHeight', 'arcTolerance'];

	const $ = id => document.getElementById(id);

	const App = {
		path: null,
		originals: [],
		segmentCount: 0,
		built: null,
		previewTimer: null,
		importTimer: null,
		// Kept so the drawing can be rebuilt when the board size or the track
		// parameters change, without asking for the file again.
		svgText: null,
		svgName: '',
		guide: null,

		init() {
			try {
				this.bind();
				this.showTrackSpec();
				if (typeof eda === 'undefined' || !eda)
					this.status('Editor API unavailable, reading and generating will not work', 'error');
			}
			catch (err) {
				this.status(`Startup failed: ${err && err.message ? err.message : err}`, 'error');
				console.error('[curvycad] init failed', err);
			}
		},

		bind() {
			$('readSelection').addEventListener('click', () => this.readSelection());
			$('generate').addEventListener('click', () => this.generate());
			$('importSvg').addEventListener('click', () => $('svgFile').click());
			$('svgFile').addEventListener('change', e => this.loadSvg(e.target.files[0]));

			// A drawing has to be rebuilt when these change, not merely redrawn,
			// because they set the scale and how hard the corners are rounded.
			for (const id of IMPORT_FIELDS)
				$(id).addEventListener('input', () => this.scheduleImport());

			window.addEventListener('resize', () => this.render());
		},

		// The fixed geometry, spelled out so it is visible rather than implied.
		showTrackSpec() {
			const t = window.Pattern.TRACK;
			$('trackSpec').textContent
				= `${t.width} mm wide, ${t.pitch} mm pitch, ${t.lineWidth} mm traces, `
					+ `${t.viaDrill}/${t.viaPad} mm vias, ${t.guideRailWidth} mm rails. `
					+ `Fixed by the car that runs on it. Needs corners no tighter than `
					+ `${window.Pattern.MIN_RADIUS_MM.toFixed(1)} mm radius.`;
		},

		async loadSvg(file) {
			if (!file)
				return;

			try {
				this.status(`Reading ${file.name}`);
				this.svgText = await file.text();
				this.svgName = file.name;
				this.buildFromSvg();
			}
			catch (err) {
				this.status(`Could not read that file: ${err && err.message ? err.message : err}`, 'error');
			}
			finally {
				// Clear it so choosing the same file again still fires.
				$('svgFile').value = '';
			}
		},

		scheduleImport() {
			if (!this.svgText)
				return;
			clearTimeout(this.importTimer);
			this.importTimer = setTimeout(() => this.buildFromSvg(), PREVIEW_DEBOUNCE_MS);
		},

		buildFromSvg() {
			if (!this.svgText)
				return;

			try {
				const result = window.SvgPath.pathFromSvg(this.svgText, {
					boardHeightMm: Math.max(20, Number.parseFloat($('boardHeight').value) || 200),
					arcToleranceMm: Math.max(0.05, Number.parseFloat($('arcTolerance').value) || 0.5),
					minRadiusMm: window.Pattern.MIN_RADIUS_MM,
				});

				this.path = result.path;
				this.guide = result.guide;
				this.originals = [];
				this.segmentCount = result.info.segments;

				$('pathName').textContent = `${this.svgName}, ${result.info.segments} arcs`;
				$('generate').disabled = false;
				this.showImportInfo(result.info);
				this.status('');
				this.render();
			}
			catch (err) {
				this.path = null;
				this.guide = null;
				this.built = null;
				$('generate').disabled = true;
				$('pathName').textContent = 'No path yet';
				this.clearCanvas();
				this.status(err && err.message ? err.message : String(err), 'error');
			}
		},

		// What the drawing had to give up to become buildable. Rounding is the
		// part people are surprised by, so it is spelled out rather than implied.
		showImportInfo(info) {
			const el = $('importInfo');
			const bits = [
				`${info.widthMm.toFixed(0)} x ${info.heightMm.toFixed(0)} mm board, 1 to ${Math.round(1 / info.scale)} of the drawing.`,
			];

			if (info.cornersRounded > 0) {
				bits.push(
					`${info.cornersRounded} corner${info.cornersRounded === 1 ? '' : 's'} opened out from `
					+ `${info.tracedMinRadiusMm.toFixed(1)} mm to ${info.minRadiusMm.toFixed(1)} mm radius, `
					+ 'which is the tightest the coils can bend around.',
				);
			}

			if (!info.closed)
				bits.push(`The drawing does not close: its ends are ${info.closingGapMm.toFixed(2)} mm apart.`);
			else if (info.worstJoinGapMm > 0.2)
				bits.push(`Joined across gaps of up to ${info.worstJoinGapMm.toFixed(2)} mm.`);

			el.textContent = bits.join(' ');
			el.className = info.closed ? 'note' : 'note warn';
		},

		async readSelection() {
			if (typeof eda === 'undefined' || !eda) {
				this.status('Editor API unavailable', 'error');
				return;
			}

			try {
				this.status('Reading selection');
				const result = await window.Selection.readPath();

				// One source at a time: a selection replaces any loaded drawing.
				this.svgText = null;
				this.svgName = '';
				this.guide = null;
				$('importInfo').textContent = '';

				this.path = result.path;
				this.originals = result.originals;
				this.segmentCount = result.segmentCount;

				$('pathName').textContent = `${result.segmentCount} segment${result.segmentCount === 1 ? '' : 's'} selected`;
				$('generate').disabled = false;
				this.status('');
				this.render();
			}
			catch (err) {
				this.path = null;
				this.originals = [];
				$('pathName').textContent = 'No path yet';
				$('generate').disabled = true;
				this.built = null;
				this.clearCanvas();
				this.status(err && err.message ? err.message : String(err), 'error');
			}
		},

		schedulePreview() {
			clearTimeout(this.previewTimer);
			this.previewTimer = setTimeout(() => this.render(), PREVIEW_DEBOUNCE_MS);
		},

		// Build and draw. The same call produces what Generate sends, so a preview
		// that looks wrong is a track that would be wrong.
		render() {
			if (!this.path) {
				this.clearCanvas();
				return;
			}

			try {
				const pattern = window.Pattern.buildPattern();
				this.built = window.Builder.project(this.path, window.Pattern.TRACK.pitch, pattern);

				const canvas = this.sizeCanvas();
				const drawn = window.Preview.draw(canvas, this.built.primitives, this.path, this.guide);

				this.renderLegend(drawn.layers);
				this.showInfo();
			}
			catch (err) {
				this.built = null;
				this.status(`Could not build the track: ${err && err.message ? err.message : err}`, 'error');
			}
		},

		// The canvas has to match its box in device pixels or the drawing comes
		// out soft and the fit is computed against the wrong size.
		sizeCanvas() {
			const canvas = $('previewCanvas');
			const stage = $('stage');
			const style = window.getComputedStyle(stage);
			const padX = Number.parseFloat(style.paddingLeft) + Number.parseFloat(style.paddingRight);
			const padY = Number.parseFloat(style.paddingTop) + Number.parseFloat(style.paddingBottom);

			canvas.width = Math.max(1, Math.floor(stage.clientWidth - padX));
			canvas.height = Math.max(1, Math.floor(stage.clientHeight - padY));
			return canvas;
		},

		clearCanvas() {
			const canvas = this.sizeCanvas();
			canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
			this.renderLegend([]);
			$('info').textContent = '';
		},

		renderLegend(layers) {
			const legend = $('legend');
			legend.innerHTML = '';

			for (const entry of layers) {
				const item = document.createElement('span');
				const bar = document.createElement('i');
				bar.style.background = entry.color;
				item.append(bar, document.createTextNode(entry.name));
				legend.append(item);
			}
		},

		// The pitch actually used is not the pitch asked for: the pattern has to
		// close on a whole number of cycles. That adjustment used to be invisible,
		// and it is the first thing to look at when a track comes out unexpected.
		showInfo() {
			const built = this.built;
			if (!built) {
				$('info').textContent = '';
				return;
			}

			const bits = [
				`${this.segmentCount} segment${this.segmentCount === 1 ? '' : 's'}, ${built.length.toFixed(1)} mm`,
				`${built.cycles} cycle${built.cycles === 1 ? '' : 's'}`,
				`pitch ${built.pitch.toFixed(3)} mm`,
			];

			const drift = Math.abs(built.pitch - window.Pattern.TRACK.pitch);
			if (drift > 0.0005)
				bits.push(`stretched from ${window.Pattern.TRACK.pitch} to fit`);

			bits.push(`${built.primitives.length} primitives`);

			if (built.cycles === 0)
				bits.push('path is shorter than one pitch, nothing to draw');

			$('info').textContent = bits.join(' | ');
		},

		async generate() {
			const button = $('generate');
			button.disabled = true;

			try {
				if (!this.path)
					throw new Error('Read a selection first');

				this.render();
				if (!this.built || this.built.primitives.length === 0)
					throw new Error('Nothing to draw. Check the pitch against the path length.');

				const primitives = this.built.primitives;

				// The path is consumed: it is replaced by the track that follows it.
				// Deleting first keeps the board from briefly holding both.
				const failedDeletes = await window.Emitter.deleteOriginals(this.originals);

				const result = await window.Emitter.emitAll(primitives, {
					onProgress: (i, n) => this.status(`Drawing ${i + 1} of ${n}`),
				});

				// A path read from the board has just been deleted, so the cached
				// copy matches nothing and has to be read again. An imported
				// drawing was never on the board, so it stays loaded and can be
				// generated again somewhere else.
				if (this.originals.length > 0) {
					this.path = null;
					this.originals = [];
					$('pathName').textContent = 'No path yet';
				}

				if (result.failed > 0) {
					this.status(`Drew ${result.created} of ${primitives.length}, ${result.failed} failed`, 'warn');
				}
				else if (failedDeletes > 0) {
					this.status(`Drew ${result.created} primitives, but ${failedDeletes} of the original path could not be removed`, 'warn');
				}
				else {
					this.status(`Done, ${result.created} primitives`, 'ok');
					eda.sys_Message.showToastMessage(`CurvyCAD: ${result.created} primitives`, 'success');
				}
			}
			catch (err) {
				this.status(err && err.message ? err.message : String(err), 'error');
			}
			finally {
				button.disabled = this.path === null;
			}
		},

		status(text, kind = '') {
			const el = $('status');
			el.textContent = text;
			el.className = kind;
		},
	};

	window.App = App;
})();
