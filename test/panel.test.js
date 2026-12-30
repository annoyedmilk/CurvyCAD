// Runs the panel on a page and an editor that only pretend to be real.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { beforeEach, test } from 'node:test';

const wait = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));

class Element {
	constructor(attributes = '') {
		const read = name => new RegExp(`\\b${name}="([^"]*)"`).exec(attributes)?.[1];
		Object.assign(this, { value: read('value') ?? '', min: read('min'), max: read('max') });
		this.hidden = /\bhidden\b/.test(attributes);
		this.disabled = /\bdisabled\b/.test(attributes);
		this.style = {};
		this.dataset = {};
		this.classList = { add() {}, remove() {}, toggle: (name, on) => { this[name] = on; } };
		this.listeners = {};
		this.clientWidth = 600;
		this.clientHeight = 400;
	}

	get valueAsNumber() { return this.value === '' ? NaN : Number(this.value); }
	addEventListener(type, listener) { this.listeners[type] = listener; }
	fire(type, event = {}) { return this.disabled ? undefined : this.listeners[type]({ preventDefault() {}, ...event }); }
	getContext() { return context; }
	getBoundingClientRect() { return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight }; }
}

// Remembers where the board is on the canvas.
let place;
const context = new Proxy({
	scale: (x, y) => { place = { ...place, sx: place.sx * x, sy: place.sy * y }; },
	translate: (x, y) => { place = { ...place, x: place.x + x * place.sx, y: place.y + y * place.sy }; },
}, { get: (target, key) => target[key] ?? (() => {}), set: () => true });
const { getContext } = Element.prototype;
Element.prototype.getContext = function () {
	place = { x: 0, y: 0, sx: 1, sy: 1 };
	return getContext.call(this);
};

const ids = Object.fromEntries([...readFileSync('src/panel/index.html', 'utf8').matchAll(/<\w+ [^>]*?\bid="([\w-]+)"[^>]*>/g)]
	.map(([tag, id]) => [id, new Element(tag.replace(/ (id|class|type)="[^"]*"/g, ''))]));
ids.copper.value = '1';
const main = new Element();
const document = Object.assign(new Element(), {
	getElementById: id => ids[id],
	querySelector: () => main,
	querySelectorAll: () => [],
	createTreeWalker: () => ({ nextNode: () => false }),
	documentElement: new Element(),
});

const line = id => ({
	getState_PrimitiveId: () => id,
	getState_StartX: () => 0,
	getState_StartY: () => 0,
	getState_EndX: () => 4000,
	getState_EndY: () => 0,
});
let calls;
let layers;
let selecting;
let create;
const nothing = async () => [];
const eda = {
	sys_I18n: { text: (text, _space, _language, ...values) => text.replace(/\$\{(\d)\}/g, (_, i) => values[i - 1]) },
	sys_Window: { getCurrentTheme: async () => 'light' },
	dmt_EditorControl: { zoomToAllPrimitives: nothing },
	pcb_Drc: { check: async () => true },
	pcb_Document: {
		beginCommandGroup: async () => (calls.push('begin'), { groupId: '1' }),
		commitCommandGroup: async () => calls.push('commit'),
		rollbackCommandGroup: async () => calls.push('rollback'),
	},
	pcb_Layer: { getTheNumberOfCopperLayers: async () => layers, setTheNumberOfCopperLayers: async (count) => { layers = count; return true; } },
	pcb_SelectControl: { getAllSelectedPrimitives: () => selecting },
	pcb_MathPolygon: { createPolygon: source => source },
	pcb_PrimitiveLine: { getAll: async () => [line('a')], delete: async () => true, create: (...shape) => create(...shape) },
	pcb_PrimitiveArc: { getAll: nothing, create: (...shape) => create(...shape) },
	pcb_PrimitivePolyline: { getAll: nothing, create: (...shape) => create(...shape) },
	pcb_PrimitiveVia: { create: (...shape) => create(...shape) },
};
Object.assign(globalThis, {
	document,
	eda,
	window: { devicePixelRatio: 1, setTimeout },
	getComputedStyle: () => ({ color: '' }),
	ResizeObserver: class { observe() {} },
	matchMedia: () => new Element(),
	NodeFilter: {},
});
await import('../src/panel/main.ts');

const drop = d => document.fire('drop', { dataTransfer: { files: [{ text: async () => `<svg><path d="${d}"/></svg>` }] } });
const RECTANGLE = 'M0 0H300V200H0Z';

async function type(id, value) {
	ids[id].value = value;
	ids[id].fire('input');
	ids[id].fire('change');
}

beforeEach(async () => {
	calls = [];
	layers = 4;
	selecting = Promise.resolve([line('a')]);
	create = async () => ({});
	Object.assign(ids.height, { value: '200' });
	Object.assign(ids.radius, { value: '45' });
	drop(RECTANGLE);
	await wait(10);
	assert.equal(ids.create.disabled, false);
});

test('every size in range is accepted, and an empty field is not', async () => {
	await type('height', '205.5');
	assert.equal(ids.create.disabled, false);
	for (const value of ['', '49', '1001']) {
		await type('height', value);
		assert.equal(ids.create.disabled, true);
		assert.equal(ids.status.textContent, 'Enter a number from 50 to 1000.');
	}
});

test('a half-typed number does nothing', async () => {
	const before = ids.status.textContent;
	ids.height.value = '3';
	ids.height.fire('input');
	await wait(200);
	assert.equal(ids.status.textContent, before);
	await type('height', '300');
});

test('an old size is never drawn', async () => {
	const before = ids.extent.textContent;
	ids.height.value = '300';
	ids.height.fire('input');
	await ids.create.fire('click');
	assert.deepEqual(calls.slice(0, 1), ['begin']);
	assert.notEqual(ids.extent.textContent, before);
});

test('a wrong size can be corrected after a selection', async () => {
	await type('height', '5');
	await ids.select.fire('click');
	assert.equal(ids.size.hidden, true);
	drop(RECTANGLE);
	await wait(10);
	assert.equal(ids.size.hidden, false);
	assert.equal(ids.facts.hidden, true);
	await type('height', '200');
	assert.equal(ids.create.disabled, false);
});

test('nothing can be drawn or dropped while the selection is read', async () => {
	let finish;
	selecting = new Promise((resolve) => { finish = resolve; });
	const reading = ids.select.fire('click');
	ids.create.fire('click');
	drop(RECTANGLE);
	await wait(10);
	finish([line('a')]);
	await reading;
	assert.deepEqual(calls, []);
	assert.equal(ids.size.hidden, true);
	assert.equal(ids.create.disabled, false);
});

test('a line too short for a track is refused, not deleted', async () => {
	eda.pcb_PrimitiveLine.getAll = async () => [{ ...line('a'), getState_EndX: () => 40 }];
	await ids.select.fire('click');
	assert.equal(ids.create.disabled, true);
	assert.match(ids.status.textContent, /too short/);
	eda.pcb_PrimitiveLine.getAll = async () => [line('a')];
});

test('corners the coils cannot follow are not drawn', async () => {
	Object.assign(ids.height, { value: '60' });
	Object.assign(ids.radius, { value: '16' });
	drop('M119.13,19.86L68.19,75.25L-21.01,100.05L-98.29,108.17L-91.25,26.83L-145.54,-133.88L-57.29,-177.12L22.37,-56.03L166.99,-110.04Z');
	await wait(10);
	assert.match(ids.status.textContent, /still too tight/);
	assert.equal(ids.create.disabled, true);
});

test('ends that nearly meet are explained', async () => {
	drop('M200 100A100 100 0 1 1 199.8 95');
	await wait(10);
	assert.match(ids.status.textContent, /runs into itself.*Its ends are 5 mm apart/);
});

test('a failed track leaves no copper layers behind', async () => {
	layers = 2;
	create = async () => undefined;
	await ids.create.fire('click');
	assert.deepEqual(calls, ['begin', 'rollback']);
	assert.equal(layers, 2);
	assert.match(ids.status.textContent, /could not be drawn/);
});

test('zooming keeps the point under the pointer in place', () => {
	const pointer = { clientX: 450, clientY: 90 };
	const under = () => [(pointer.clientX - place.x) / place.sx, (pointer.clientY - place.y) / place.sy];
	const before = under();
	main.fire('wheel', { ...pointer, deltaY: -800 });
	under().forEach((value, i) => assert.ok(Math.abs(value - before[i]) < 1e-6));
});
