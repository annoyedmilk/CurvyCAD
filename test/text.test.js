import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const files = readdirSync('src', { recursive: true }).filter(file => file.endsWith('.ts'));
const code = files.map(file => readFileSync(`src/${file}`, 'utf8')).join('\n');
const page = readFileSync('src/panel/index.html', 'utf8').replace(/[^]*<body>/, '').replace(/<script>[^]*/, '');

test('every text has a Chinese translation, and no translation is left over', () => {
	const chinese = JSON.parse(readFileSync('locales/zh-Hans.json', 'utf8'));
	const shown = [
		...[...page.matchAll(/>([^<>]+)</g), ...page.matchAll(/(?:title|aria-label)="([^"]+)"/g)].map(match => match[1].trim()),
		...[...code.matchAll(/\bt\('([^']+)'/g)].map(match => match[1]),
	].filter(text => /[a-z]{3}/i.test(text));
	assert.deepEqual(shown.filter(text => !chinese[text]), []);
	assert.deepEqual(Object.keys(chinese).filter(text => !shown.includes(text) && !code.includes(`'${text}'`)), []);
	for (const [english, translation] of Object.entries(chinese))
		assert.deepEqual(translation.match(/\$\{\d\}/g)?.sort(), english.match(/\$\{\d\}/g)?.sort(), english);
});
