import { describe, it, expect } from 'vitest';
import { denominationsFor, knownCashCurrencies } from './pos-denominations';
import { fromUnits } from './pos';

const shown = (code: string, decimals = 2, increment = 0) => denominationsFor(code, decimals, increment).map((u) => fromUnits(u));

describe('notes and coins by currency', () => {
	it('counts dollars with the notes and coins a US till holds', () => {
		expect(shown('USD')).toEqual(['100.00000', '50.00000', '20.00000', '10.00000', '5.00000', '1.00000', '0.25000', '0.10000', '0.05000', '0.01000']);
	});

	it('leaves out the 500 euro note', () => {
		const eur = shown('EUR');
		expect(eur[0]).toBe('200.00000');
		expect(eur.at(-1)).toBe('0.01000');
	});

	it('counts yen in whole units', () => {
		expect(shown('JPY', 0)).toEqual(['10000.00000', '5000.00000', '1000.00000', '500.00000', '100.00000', '50.00000', '10.00000', '5.00000', '1.00000']);
	});

	it('never goes below the currency decimals or its cash increment', () => {
		expect(shown('EUR', 0).at(-1)).toBe('1.00000');
		expect(shown('EUR', 2, 0.05).at(-1)).toBe('0.05000');
		expect(shown('CHF').at(-1)).toBe('0.05000');
		expect(shown('HUF', 2).at(-1)).toBe('5.00000');
	});

	it('reads the code whatever its case', () => {
		expect(denominationsFor('usd', 2)).toEqual(denominationsFor('USD', 2));
	});

	it('offers nothing for an unknown currency, so the amount is typed', () => {
		expect(denominationsFor('XYZ', 2)).toEqual([]);
		expect(denominationsFor(undefined, 2)).toEqual([]);
	});

	it('covers the common currencies with exact, unique values, largest first', () => {
		const codes = ['EUR', 'USD', 'GBP', 'CHF', 'CAD', 'AUD', 'JPY', 'SEK', 'NOK', 'DKK', 'PLN', 'CZK', 'HUF', 'RON', 'BGN', 'MXN', 'BRL', 'INR', 'CNY', 'ZAR', 'NZD', 'SGD'];
		expect(knownCashCurrencies()).toEqual(expect.arrayContaining(codes));
		for (const code of knownCashCurrencies()) {
			const list = denominationsFor(code, 2);
			expect(list.length, code).toBeGreaterThan(4);
			expect(new Set(list).size, code).toBe(list.length);
			expect([...list].sort((a, b) => b - a), code).toEqual(list);
			for (const u of list) expect(Number.isInteger(u) && u > 0, code).toBe(true);
		}
	});
});
