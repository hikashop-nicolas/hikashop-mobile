import { describe, it, expect } from 'vitest';
import { clockTime, dateTime } from './shared';

describe('till clock', () => {
	// 17:51 UTC on 13 December 2026
	const at = Date.UTC(2026, 11, 13, 17, 51) / 1000;
	it('reads in the app language, not the device one', () => {
		const fr = clockTime(at, 'fr');
		expect(fr).toBe(new Date(at * 1000).toLocaleTimeString('fr', { hour: '2-digit', minute: '2-digit' }));
		expect(fr).not.toMatch(/AM|PM/);
		expect(dateTime(at * 1000, 'de-DE')).not.toMatch(/AM|PM/);
	});
});
