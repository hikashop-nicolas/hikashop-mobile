// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { cleanHtml } from './clean-html';

describe('cleanHtml', () => {
	it('takes out what can run', () => {
		for (const bad of [
			'<img src=x onerror=alert(1)>', '<script>alert(1)</script>', '<svg onload=alert(1)></svg>', '<a href="javascript:alert(1)">x</a>',
			'<a href="java&#10;script:alert(1)">x</a>', '<iframe srcdoc="<script>alert(1)</script>"></iframe>', '<iframe src="javascript:alert(1)"></iframe>',
			'<form action="javascript:alert(1)"><button formaction="javascript:alert(1)">x</button></form>', '<object data="x"></object>', '<embed src="x">',
			'<svg><a><animate attributeName="href" values="javascript:alert(1)"/><text>x</text></a></svg>', '<a href="data:text/html,<script>alert(1)</script>">x</a>',
			'<math><mtext><img src=x onerror=alert(1)></mtext></math>', '<base href="https://evil.example/">', '<IMG SRC=x OnErRoR=alert(1)>',
		]) {
			const out = cleanHtml(bad);
			expect(out, bad).not.toMatch(/\son\w+\s*=|javascript:|java\s*script:|<script|srcdoc|<object|<embed|<animate|<base|data:text/i);
		}
	});
	it('keeps the text of a merchant as it is', () => {
		for (const good of [
			'<p>Nice <b>bike</b></p>', '<table class="t"><tbody><tr><td style="color: red;">1</td></tr></tbody></table>', '<a href="https://x.example/?a=1&amp;b=2">x</a>',
			'<img src="images/a.jpg" alt="a">', '<img src="data:image/png;base64,iVBOR">', '<iframe src="https://www.youtube.com/embed/x"></iframe>', '<a href="mailto:a@b.c">x</a>', '<a href="#top">x</a>',
		]) expect(cleanHtml(good)).toBe(good);
		expect(cleanHtml('')).toBe('');
	});
});
