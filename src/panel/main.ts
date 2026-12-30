import type { Path, Point } from '../geometry.ts';
import type { Originals } from '../selection.ts';
import type { Track } from '../track.ts';
import type { View } from '../zoom.ts';
import type { CopperWeight } from '../coil.ts';
import { checkBoard, drawTrack } from '../board.ts';
import { measureCoil, overlaps } from '../coil.ts';
import { outlineFromSvg } from '../outline.ts';
import { GOOD_RADIUS, MIN_RADIUS, PATTERN, TRACK } from '../pattern.ts';
import { drawPreview, extent } from '../preview.ts';
import { readSelection } from '../selection.ts';
import { layTrack } from '../track.ts';
import { enableZoom } from '../zoom.ts';
import { t, translatePage } from '../text.ts';

const element = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const canvas = element<HTMLCanvasElement>('preview');
const file = element<HTMLInputElement>('file');
const height = element<HTMLInputElement>('height');
const radius = element<HTMLInputElement>('radius');
const tolerance = element<HTMLInputElement>('tolerance');
const copper = element<HTMLSelectElement>('copper');
const create = element<HTMLButtonElement>('create');
const progress = element<HTMLProgressElement>('progress');
const controls = [element<HTMLButtonElement>('import'), element<HTMLButtonElement>('select'), height, radius, tolerance, copper, create];

// How far a track may be from its drawing, as a share of the height.
const STRAY = 0.12;

// The drawing, if the track comes from one. It is kept so that the track can be
// rebuilt when the size changes.
let drawing: string | null = null;
let track: Track | null = null;
let guide: Point[] = [];
let view: View = { scale: 1, x: 0, y: 0 };
// Objects on the board that the track replaces.
let replace: Originals | null = null;
let busy = false;
// How long to wait after typing, so that a half-typed number does nothing.
const TYPING = 1000;
let timer = 0;

// Nothing may change while the board is read or drawn.
function setBusy(value: boolean): void {
	busy = value;
	for (const control of controls)
		control.disabled = value;
}

function tightestCorner(path: Path): number {
	return Math.min(...path.segments.map(segment => segment.type === 'curve' ? segment.radius : Infinity));
}

function show(message: string, isError = false): void {
	const status = element('status');
	status.textContent = message;
	status.classList.toggle('error', isError);
}

function fail(error: unknown): void {
	show(error instanceof Error ? error.message : t('Something went wrong. Try again.'), true);
}

function update(path: Path | null, message = ''): void {
	track = path && layTrack(path, TRACK.pitch, PATTERN);
	element('empty').hidden = track !== null;
	element('facts').hidden = track === null;
	element('legend').hidden = track === null;
	element('size').hidden = drawing === null;
	element('guide-key').hidden = guide.length === 0;
	element('start-key').hidden = !track?.closed;
	const collides = path !== null && overlaps(path, track!.closed);
	create.disabled = path === null || collides || tightestCorner(path) < MIN_RADIUS * 0.99;
	show([
		collides ? t('The track runs into itself. Increase the height, or allow smaller corners.') : '',
		message,
	].filter(Boolean).join(' '), collides);

	if (track) {
		const { left, right, top, bottom } = extent(track);
		element('extent').textContent = `${Math.ceil(right - left)} × ${Math.ceil(top - bottom)} mm`;
		element('lap').textContent = `${Math.round(track.length)} mm`;
	}
	showCoil();
	redraw();
}

function showCoil(): void {
	if (!track)
		return;
	const { resistance, inductance } = measureCoil(track, copper.value as CopperWeight);
	element('resistance').textContent = t('${1} Ω each', resistance.toFixed(1));
	element('inductance').textContent = t('${1} µH each', inductance.toFixed(1));
}

function redraw(): void {
	drawPreview(canvas, track ?? { shapes: [], length: 0, cycles: 0, pitch: 0, closed: false, start: [0, 0] }, guide, view);
}

function clear(error: unknown): void {
	guide = [];
	replace = null;
	update(null);
	fail(error);
}

function fromDrawing(): void {
	clearTimeout(timer);
	timer = 0;
	if (drawing === null)
		return;
	for (const field of [height, radius, tolerance]) {
		// Not checkValidity, which allows an empty field and only whole steps.
		if (!(field.valueAsNumber >= Number(field.min) && field.valueAsNumber <= Number(field.max))) {
			create.disabled = true;
			show(t('Enter a number from ${1} to ${2}.', field.min, field.max), true);
			return;
		}
	}
	try {
		const outline = outlineFromSvg(drawing, {
			height: height.valueAsNumber,
			tolerance: tolerance.valueAsNumber,
			minRadius: radius.valueAsNumber,
		});
		guide = outline.guide;
		replace = null;

		const notes: string[] = [];
		if (!outline.fits)
			notes.push(t('Some corners are still too tight. Increase the height.'));
		if (outline.cornersOpened > 0)
			notes.push(outline.cornersOpened === 1 ? t('Widened 1 corner to ${1} mm.', radius.value) : t('Widened ${1} corners to ${2} mm.', outline.cornersOpened, radius.value));
		if (outline.stray > STRAY * height.valueAsNumber)
			notes.push(t('The track differs from your drawing. Increase the height, or allow smaller corners.'));
		if (!outline.closed)
			notes.push(t('The track is open. Its ends are ${1} mm apart.', Math.round(outline.gap)));
		update(outline.path, notes.join(' '));
	}
	catch (error) {
		clear(error);
	}
}

translatePage();

element('import').addEventListener('click', () => file.click());

async function open(chosen: File | undefined): Promise<void> {
	if (!chosen || busy)
		return;
	drawing = await chosen.text();
	update(null);
	showAll();
	fromDrawing();
}

file.addEventListener('change', async () => {
	await open(file.files?.[0]);
	// Allows the same file to be chosen again after an edit.
	file.value = '';
});

const main = document.querySelector('main')!;
const showAll = enableZoom(main, (next) => {
	view = next;
	redraw();
});

document.addEventListener('dragover', (event) => {
	event.preventDefault();
	main.classList.add('drop');
});
document.addEventListener('dragleave', () => main.classList.remove('drop'));
document.addEventListener('drop', (event) => {
	event.preventDefault();
	main.classList.remove('drop');
	void open(event.dataTransfer?.files[0]);
});

element('select').addEventListener('click', async () => {
	drawing = null;
	try {
		setBusy(true);
		const selection = await readSelection().finally(() => setBusy(false));
		guide = [];
		replace = selection.originals;
		const tightest = tightestCorner(selection.path);
		if (tightest < MIN_RADIUS * 0.99)
			throw new Error(t('The smallest corner is ${1} mm. Use corners of at least ${2} mm, then try again.', tightest.toFixed(1), MIN_RADIUS));
		showAll();
		update(selection.path, tightest < GOOD_RADIUS ? t('The smallest corner is ${1} mm. The original track uses ${2} mm or more.', Math.round(tightest), GOOD_RADIUS) : '');
	}
	catch (error) {
		clear(error);
	}
});

copper.addEventListener('change', showCoil);

for (const field of [height, radius, tolerance]) {
	field.addEventListener('input', () => {
		clearTimeout(timer);
		timer = window.setTimeout(fromDrawing, TYPING);
	});
	// Enter, or leaving the field, applies the number at once.
	field.addEventListener('change', fromDrawing);
}

create.addEventListener('click', async () => {
	// The last number may not be in the preview yet.
	if (timer)
		fromDrawing();
	if (!track || create.disabled)
		return;
	setBusy(true);
	progress.hidden = false;
	show(t('Drawing the track'));

	let finished = false;
	try {
		const layersAdded = await drawTrack(track.shapes, {
			replace,
			onProgress(done, total) {
				progress.max = total;
				progress.value = done;
			},
		});
		finished = true;
		show(t('Checking the board'));
		const passed = await checkBoard();
		show([
			t('Track created.'),
			layersAdded ? t('The board now has four copper layers.') : '',
			passed ? t('The design rule check found no errors.') : t('The design rule check found errors on the board. Open DRC in EasyEDA to see them.'),
		].filter(Boolean).join(' '));
	}
	catch (error) {
		fail(error);
	}

	progress.hidden = true;
	setBusy(false);
	// The selected path is gone from the board, so it cannot be replaced twice.
	if (finished && replace) {
		replace = null;
		create.disabled = true;
	}
});

new ResizeObserver(redraw).observe(canvas);
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', redraw);

// Match the editor, which can differ from the system.
eda.sys_Window.getCurrentTheme().then((theme) => {
	document.documentElement.dataset.theme = theme;
	redraw();
}, () => {});
