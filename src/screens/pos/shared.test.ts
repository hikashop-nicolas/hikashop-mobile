import { describe, it, expect } from 'vitest';
import { translate } from '../../i18n';
import { EMPTY_BASKET, type Basket } from '../../core/pos';
import { clockTime, dateTime } from './shared';
import { refusedLines } from './PosSell';

describe('till clock', () => {
	// 17:51 UTC on 13 December 2026
	const at = Date.UTC(2026, 11, 13, 17, 51) / 1000;
	it('reads in the app language, not the device one', () => {
		const fr = clockTime(at, 'fr');
		expect(fr).toBe(new Date(at * 1000).toLocaleTimeString('fr', { hour: '2-digit', minute: '2-digit' }));
		expect(fr).not.toMatch(/AM|PM/);
		expect(dateTime(at * 1000, 'de-DE')).not.toMatch(/AM|PM/);
	});
	it('writes English dates the British way, day first and in 24 hours', () => {
		const d = dateTime(Date.UTC(2026, 11, 13, 12, 0), 'en');
		expect(d).toMatch(/^13\/12\/2026/);
		expect(d).not.toMatch(/AM|PM/);
		expect(clockTime(at, 'en')).not.toMatch(/AM|PM/);
	});
});

describe('refused basket', () => {
	const t = (k: string, p?: Record<string, string | number>) => translate('de-DE', k, p);
	const basket: Basket = { ...EMPTY_BASKET, lines: [
		{ product: 7, quantity: 3, label: 'Camera' },
		{ product: 8, quantity: 1, label: 'Film' },
		{ product: 9, quantity: 1, label: 'Lens' },
	] };
	it('says what the shop could fill in the app language, never the shop sentence', () => {
		const notes = refusedLines(basket, { messages: [{ message: 'There is not enough stock for the product Camera', product: 7 }], lines: { 7: 1, 9: 1 } }, t);
		expect(notes[7]).toBe(translate('de-DE', 'product.inStock', { count: 1 }));
		expect(notes[8]).toBe(translate('de-DE', 'pos.sell.outOfStock'));
		expect(notes[9]).toBeUndefined();
		expect(Object.values(notes).join(' ')).not.toMatch(/enough stock/);
	});
	it('reads the stock left from the catalogue when the shop dropped the whole line', () => {
		const stock: Record<number, number> = { 7: 2, 8: 0, 9: -1 };
		const notes = refusedLines(basket, { messages: [], lines: [] }, t, (id) => stock[id]);
		expect(notes[7]).toBe(translate('de-DE', 'product.inStock', { count: 2 }));
		expect(notes[8]).toBe(translate('de-DE', 'pos.sell.outOfStock'));
		expect(notes[9]).toBe(translate('de-DE', 'pos.sell.outOfStock'));
	});
	it('flags only the named lines when an older shop sends no quantities', () => {
		const notes = refusedLines(basket, { messages: [{ message: 'x', product: 8 }] }, t);
		expect(Object.keys(notes)).toEqual(['8']);
	});
});
