import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

// The scanner's own hint speaks of the pairing QR code; a barcode scanner has to say what to aim at.
function sources(dir: string): string[] {
	return readdirSync(dir).flatMap((f) => {
		const p = path.join(dir, f);
		return statSync(p).isDirectory() ? sources(p) : p.endsWith('.tsx') && !p.endsWith('.test.tsx') ? [p] : [];
	});
}

describe('barcode scanners', () => {
	it('each pass a hint of their own instead of the pairing one', () => {
		const bare: string[] = [];
		for (const file of sources(path.resolve(import.meta.dirname))) {
			for (const m of readFileSync(file, 'utf8').matchAll(/<QrScanner\b[\s\S]*?\/>/g)) {
				if (m[0].includes('BARCODE_FORMATS') && !/\btitle=/.test(m[0])) bare.push(path.basename(file));
			}
		}
		expect(bare).toEqual([]);
	});
});
