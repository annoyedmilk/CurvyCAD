// Text in the language of EasyEDA. The English text is also the key of its
// translation in the locales folder.

export function t(text: string, ...values: (string | number)[]): string {
	// Tests run without EasyEDA.
	if (typeof eda === 'undefined')
		return text.replace(/\$\{(\d)\}/g, (_, i) => String(values[i - 1]));
	return eda.sys_I18n.text(text, undefined, undefined, ...values);
}

// Translates the text and the descriptions of a page.
export function translatePage(): void {
	const nodes = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
	while (nodes.nextNode()) {
		const node = nodes.currentNode as Text;
		const text = node.data.trim();
		if (/[a-z]{3}/i.test(text) && node.parentElement!.tagName !== 'SCRIPT')
			node.data = t(text);
	}
	for (const name of ['title', 'aria-label']) {
		for (const element of document.querySelectorAll(`[${name}]`))
			element.setAttribute(name, t(element.getAttribute(name)!));
	}
}
