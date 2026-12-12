import { describe, expect, it } from 'vitest';
import { phpRound, shopRoundF } from './pos-coupon';

describe('phpRound and shopRoundF', () => {
	it('rounds like PHP', () => {
		expect(phpRound(0.285, 2)).toBe(0.29);
		expect(phpRound(954.7749999999999, 2)).toBe(954.77);
		expect(phpRound(-2.5, 0)).toBe(-3);
		expect(phpRound(5.4, 0)).toBe(5);
	});
	it('rounds to the increment in mode 1 only', () => {
		const p = { round_calculations: 1, decimals: 2, increment: '0.05000', floating_tax_prices: 0 };
		expect(shopRoundF(0.27, p)).toBe(0.25);
		expect(shopRoundF(0.27, { ...p, round_calculations: 2 })).toBe(0.27);
		expect(shopRoundF(0.271, { ...p, round_calculations: 0 })).toBe(0.271);
	});
});
