// EasyEDA calls this function by the name given in extension.json.
export function openPanel(): void {
	void eda.sys_IFrame.openIFrame('/iframe/index.html', 960, 640, 'curvycad', {
		title: 'CurvyCAD',
		minimizeButton: true,
	});
}
