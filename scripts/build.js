// Bundles the extension and packs it into a single .eext file, ready to install.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { build } from 'esbuild';
import { zipSync } from 'fflate';

const { name, version } = JSON.parse(readFileSync('extension.json', 'utf8'));

async function bundle(entry, options = {}) {
	const result = await build({
		entryPoints: [entry],
		bundle: true,
		write: false,
		format: 'iife',
		target: 'chrome120',
		charset: 'utf8',
		...options,
	});
	return result.outputFiles[0].text;
}

// EasyEDA looks for the exported menu functions under this global name.
const entry = await bundle('src/index.ts', { globalName: 'edaEsbuildExportName' });

// The panel is one self-contained page, because EasyEDA does not reliably load
// the files a page refers to.
const script = await bundle('src/panel/main.ts');
const style = await bundle('src/panel/style.css');
const page = readFileSync('src/panel/index.html', 'utf8')
	.replace('/* style */', () => style)
	.replace('/* script */', () => script);

const files = {
	'dist/index.js': Buffer.from(entry),
	'iframe/index.html': Buffer.from(page),
};
// EasyEDA needs a file for English too. There, every text is its own translation.
for (const folder of ['locales', 'locales/extensionJson']) {
	const chinese = readFileSync(`${folder}/zh-Hans.json`);
	const english = Object.fromEntries(Object.keys(JSON.parse(chinese)).map(text => [text, text]));
	files[`${folder}/zh-Hans.json`] = chinese;
	files[`${folder}/en.json`] = Buffer.from(JSON.stringify(english));
}
for (const path of ['extension.json', 'images/logo.png', 'CHANGELOG.md', 'LICENSE', 'NOTICE'])
	files[path] = readFileSync(path);

// EasyEDA shows the README, but only pictures in Markdown that are in the package.
const readme = readFileSync('README.md', 'utf8')
	.replace(/<picture>.*?<img src="(.*?)" alt="(.*?)">.*?<\/picture>/s, '![$2]($1)');
files['README.md'] = Buffer.from(readme);
for (const [, path] of readme.matchAll(/!\[.*?\]\((.*?)\)/g))
	files[path] = readFileSync(path);

rmSync('dist', { recursive: true, force: true });
mkdirSync('dist');
writeFileSync('dist/panel.html', page);
writeFileSync(`dist/${name}-${version}.eext`, zipSync(files, { level: 9 }));
console.log(`Built dist/${name}-${version}.eext`);
