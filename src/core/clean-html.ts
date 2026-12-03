// HTML written in a shop, made safe to put in the page. The app holds the keys of every paired shop,
// so a script in one product description must never run here.
//
// Only what can run is taken out. The rest stays as it is: the text is saved back to the shop, and an
// editor that dropped the tables or the embedded videos of a description would damage it.

const DROP = 'script,object,embed,applet,base,meta,link,noscript,template,animate,set,animatemotion,animatetransform,frame,frameset';
const URLS = new Set(['href', 'src', 'action', 'formaction', 'xlink:href', 'data', 'poster', 'background', 'cite', 'longdesc', 'ping']);

function safeUrl(name: string, value: string): boolean {
	// Browsers ignore spaces and control characters inside a scheme.
	const v = value.replace(/[\u0000-\u0020\u007f-\u00a0]/g, '').toLowerCase();
	const scheme = /^([a-z][a-z0-9+.-]*):/.exec(v)?.[1];
	if (!scheme) return true;
	if (['http', 'https', 'mailto', 'tel'].includes(scheme)) return true;
	return name === 'src' && /^data:image\/(png|jpe?g|gif|webp|avif);/.test(v);
}

export function cleanHtml(html: string): string {
	if (!html) return '';
	const doc = new DOMParser().parseFromString(html, 'text/html');
	doc.body.querySelectorAll(DROP).forEach((el) => el.remove());
	doc.body.querySelectorAll('*').forEach((el) => {
		for (const attr of [...el.attributes]) {
			const name = attr.name.toLowerCase();
			if (name.startsWith('on') || name === 'srcdoc' || name === 'srcset' && /javascript:/i.test(attr.value)
				|| (URLS.has(name) && !safeUrl(name, attr.value))) el.removeAttribute(attr.name);
		}
	});
	return doc.body.innerHTML;
}
