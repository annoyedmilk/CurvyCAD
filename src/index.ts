// Entry point. All logic lives in iframe/js/; this only opens the window.
// Every registerFn in extension.json must be exported here.
import extensionConfig from '../extension.json' with { type: 'json' };

// eslint-disable-next-line unused-imports/no-unused-vars
export function activate(status?: 'onStartupFinished', arg?: string): void {}

export function openCurvyCad(): void {
	eda.sys_IFrame.openIFrame('/iframe/index.html', 900, 700, undefined, {
		minimizeButton: true,
	});
}

export function about(): void {
	eda.sys_Dialog.showInformationMessage(
		eda.sys_I18n.text('CurvyCAD v', undefined, undefined, extensionConfig.version),
		eda.sys_I18n.text('About'),
	);
}
