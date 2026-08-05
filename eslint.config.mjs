import antfu from '@antfu/eslint-config';

export default antfu({
	stylistic: {
		indent: 'tab',
		quotes: 'single',
		semi: true,
	},

	typescript: true,

	ignores: ['build/dist/', 'coverage/', 'dist/', 'node_modules/', '.eslintcache', 'debug.log'],

	rules: {
		'no-console': ['warn', { allow: ['log', 'warn', 'error'] }],
	},
}, {
	// The iframe runs as plain classic scripts, not modules. `eda` is injected by
	// the host editor; our own modules are reached through `window.*` so they do
	// not need to be declared here.
	files: ['iframe/js/**/*.js'],
	languageOptions: {
		globals: {
			eda: 'readonly',
		},
	},
});
