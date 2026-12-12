import { describe, it, expect } from 'vitest';
import { canonicalize, generateDeviceKey, sealTicket, verifyTicket, GENESIS_HASH } from 'hikashop-pos-signing';
import {
	toUnits, fromUnits, parseAmount, roundUnits, addToBasket, setQuantity, quoteRequest, quoteMatches,
	settle, cashDue, quickCash, ticketPayload, recoveryOf, EMPTY_BASKET,
	refundRequest, refundQuoteMatches, refundSettlement, refundPayload, normalizeTicketNumber,
} from './pos';
import type { PosQuote, PosRefundQuote, PosSession } from './pos';

const U = (s: string) => toUnits(s);

const quote: PosQuote = {
	currency: 'EUR', customer: 0, coupon: '',
	lines: [
		{ product: 12, quantity: 2, name: 'Tea "Earl Grey"', unit_price: '4.20000', total: '8.40000' },
		{ product: 31, quantity: 1, name: 'Mug', unit_price: '6.53000', total: '6.53000' },
	],
	discount: '0.00000',
	taxes: [{ name: 'tva_20', rate: '0.20000', base: '12.44000', amount: '2.49000' }],
	tax: '2.49000', total: '14.93000', cash_increment: '0.05000',
};

const session = { id: 9, register: { id: 5, name: 'Front', code: 'T1' }, operator: { id: 157, name: 'Ann' }, device_id: 42 } as PosSession;

describe('amounts', () => {
	it('reads and writes the shop\'s five-decimal strings', () => {
		expect(toUnits('12.30000')).toBe(1230000);
		expect(toUnits('-0.05')).toBe(-5000);
		expect(toUnits('7')).toBe(700000);
		expect(fromUnits(1230000)).toBe('12.30000');
		expect(fromUnits(-5000)).toBe('-0.05000');
		expect(fromUnits(0)).toBe('0.00000');
		expect(Number.isNaN(toUnits('1e3'))).toBe(true);
	});

	it('takes what an operator types, with a comma or a point', () => {
		expect(parseAmount('12,5')).toBe(1250000);
		expect(parseAmount(' 20 ')).toBe(2000000);
		expect(parseAmount('0.05')).toBe(5000);
		expect(parseAmount('1.234')).toBeNull();
		expect(parseAmount('abc')).toBeNull();
		expect(parseAmount('')).toBeNull();
	});

	it('rounds half away from zero, like the shop', () => {
		expect(roundUnits(U('14.93'), U('0.05'))).toBe(U('14.95'));
		expect(roundUnits(U('14.92'), U('0.05'))).toBe(U('14.90'));
		expect(roundUnits(U('12.375'), U('0.05'))).toBe(U('12.40'));
		expect(roundUnits(U('-12.375'), U('0.05'))).toBe(U('-12.40'));
		expect(roundUnits(U('3.21'), 0)).toBe(U('3.21'));
	});
});

describe('the basket', () => {
	it('keeps one line per product and drops a line at zero', () => {
		let b = addToBasket(EMPTY_BASKET, { product: 12, label: 'Tea' });
		b = addToBasket(b, { product: 12, label: 'Tea' }, 2);
		b = addToBasket(b, { product: 31, label: 'Mug' });
		expect(b.lines.map((l) => [l.product, l.quantity])).toEqual([[12, 3], [31, 1]]);
		b = setQuantity(b, 31, 0);
		expect(b.lines.map((l) => l.product)).toEqual([12]);
	});

	it('asks for a quote with only what the shop acts on', () => {
		const b = addToBasket(EMPTY_BASKET, { product: 12, label: 'Tea' });
		expect(quoteRequest(b)).toEqual({ lines: [{ product: 12, quantity: 1 }] });
		expect(quoteRequest({ ...b, coupon: ' SUMMER ', customer: { id: 4, name: 'Bo' } })).toEqual({ lines: [{ product: 12, quantity: 1 }], customer: 4, coupon: 'SUMMER' });
	});

	it('tells a quote of this basket from a quote of an older one', () => {
		let b = addToBasket(EMPTY_BASKET, { product: 12, label: 'Tea' }, 2);
		b = addToBasket(b, { product: 31, label: 'Mug' });
		expect(quoteMatches(quote, b)).toBe(true);
		expect(quoteMatches(quote, setQuantity(b, 31, 2))).toBe(false);
		expect(quoteMatches(quote, { ...b, coupon: 'X' })).toBe(false);
	});
});

describe('tenders', () => {
	const total = U(quote.total);
	const inc = U(quote.cash_increment);

	it('rounds cash to the coin and gives change from the rounded figure', () => {
		expect(cashDue(total, 0, inc)).toBe(U('14.95'));
		const s = settle(total, inc, [{ type: 'cash', units: U('20') }]);
		expect(s.complete).toBe(true);
		expect(s.rounding).toBe(U('0.02'));
		expect(s.change).toBe(U('5.05'));
		expect(s.tenders).toEqual([{ type: 'cash', amount: '14.95000', given: '20.00000' }]);
	});

	it('is not complete while cash falls short, and says how much is left', () => {
		const s = settle(total, inc, [{ type: 'cash', units: U('10') }]);
		expect(s.complete).toBe(false);
		expect(s.remaining).toBe(U('4.95'));
	});

	it('takes a card for the exact amount, with no rounding', () => {
		const s = settle(total, inc, [{ type: 'card_external', units: total, reference: ' 0042 ' }]);
		expect(s).toMatchObject({ complete: true, rounding: 0, change: 0 });
		expect(s.tenders).toEqual([{ type: 'card_external', amount: '14.93000', reference: '0042' }]);
	});

	it('rounds only the cash part of a split payment', () => {
		const s = settle(total, inc, [{ type: 'meal_voucher', units: U('10') }, { type: 'cash', units: U('5') }]);
		// 4.93 left in cash, rounded to 4.95.
		expect(s.rounding).toBe(U('0.02'));
		expect(s.change).toBe(U('0.05'));
		expect(s.tenders).toEqual([
			{ type: 'cash', amount: '4.95000', given: '5.00000' },
			{ type: 'meal_voucher', amount: '10.00000' },
		]);
		// What the shop checks: the tenders add up to the total plus the rounding.
		expect(s.tenders.reduce((a, t) => a + U(t.amount), 0)).toBe(total + s.rounding);
	});

	it('refuses a card over the total, since a card gives no change', () => {
		expect(settle(total, inc, [{ type: 'cheque', units: U('20') }]).overpaid).toBe(true);
	});

	it('offers the exact cash, then round notes above it', () => {
		expect(quickCash(total, inc).map(fromUnits)).toEqual(['14.95000', '15.00000', '20.00000', '50.00000', '100.00000']);
		expect(quickCash(U('20'), 0).map(fromUnits)).toEqual(['20.00000', '50.00000', '100.00000', '200.00000']);
	});
});

describe('the ticket', () => {
	it('carries the quote\'s figures and the session, and nothing the shop would refuse', () => {
		const s = settle(U(quote.total), U(quote.cash_increment), [{ type: 'cash', units: U('20') }]);
		const p = ticketPayload({ session, sequence: 7, createdAt: 1797070115000 }, quote, s);
		expect(Object.keys(p).sort()).toEqual(['coupon', 'created_at', 'currency', 'customer', 'device', 'discount', 'lines', 'number', 'operator', 'register', 'rounding', 'sequence', 'session', 'tax', 'taxes', 'tenders', 'total', 'type', 'v']);
		expect(p).toMatchObject({ v: 1, type: 'sale', register: 'T1', number: 'T1-7', session: 9, operator: 157, device: 42, total: '14.93000', rounding: '0.02000' });
		// Integers and strings only: it has a canonical form.
		expect(() => canonicalize(p)).not.toThrow();
	});

	it('seals onto the chain and verifies with the device\'s public key', async () => {
		const keys = await generateDeviceKey();
		const s = settle(U(quote.total), 0, [{ type: 'card_external', units: U(quote.total) }]);
		const sealed = await sealTicket(ticketPayload({ session, sequence: 1, createdAt: 1 }, quote, s) as never, GENESIS_HASH, keys.privateKey);
		const v = await verifyTicket(sealed.payload, sealed.signature, keys.publicKey, GENESIS_HASH);
		expect(v.ok).toBe(true);
		expect(v.value?.signing).toBe('1.0.0');
	});
});

describe('refusals', () => {
	it('names the way out of each one', () => {
		expect(recoveryOf('total_mismatch')).toBe('requote');
		expect(recoveryOf('chain_gap')).toBe('resync');
		expect(recoveryOf('chain_break')).toBe('resync');
		expect(recoveryOf('sequence_conflict')).toBe('resync');
		expect(recoveryOf('device_key_missing')).toBe('key');
		expect(recoveryOf('basket_refused')).toBe('basket');
		expect(recoveryOf('coupon_needs_customer')).toBe('basket');
		expect(recoveryOf('network')).toBe('retry');
		expect(recoveryOf('whatever', 503)).toBe('retry');
		expect(recoveryOf('unsupported_field', 400)).toBe('stop');
	});
});

describe('refunds', () => {
	const rq: PosRefundQuote = {
		currency: 'EUR', original: 'T1-7', original_hash: 'a'.repeat(64),
		lines: [{ product: 31, quantity: 1, name: 'Mug', unit_price: '6.53000', total: '6.53000' }],
		taxes: [{ name: 'tva_20', rate: '0.20000', base: '5.44000', amount: '1.09000' }],
		tax: '1.09000', total: '6.53000', complete: false, cash_increment: '0.05000',
	};
	const session = { id: 9, register: { id: 5, name: 'Front', code: 'T1' }, operator: { id: 157, name: 'Ann' }, device_id: 42 } as PosSession;

	it('asks for the lines picked, and only those', () => {
		expect(refundRequest('T1-7', { 12: 0, 31: 1 })).toEqual({ original: 'T1-7', lines: [{ product: 31, quantity: 1 }] });
		expect(refundQuoteMatches(rq, 'T1-7', { 31: 1, 12: 0 })).toBe(true);
		expect(refundQuoteMatches(rq, 'T1-7', { 31: 2 })).toBe(false);
		expect(refundQuoteMatches(rq, 'T1-8', { 31: 1 })).toBe(false);
	});

	it('gives cash back rounded to the coin, and anything else exactly', () => {
		const cash = refundSettlement(U('6.53'), U('0.05'), 'cash');
		expect(cash.tenders).toEqual([{ type: 'cash', amount: '6.55000' }]);
		expect(cash.rounding).toBe(U('0.02'));
		expect(cash.change).toBe(0);
		const card = refundSettlement(U('6.53'), U('0.05'), 'card_external', ' 0042 ');
		expect(card.tenders).toEqual([{ type: 'card_external', amount: '6.53000', reference: '0042' }]);
		expect(card.rounding).toBe(0);
		expect(refundSettlement(0, 0, 'cash').complete).toBe(false);
	});

	it('makes a refund ticket that names its sale and verifies once sealed', async () => {
		const s = refundSettlement(U(rq.total), U(rq.cash_increment), 'cash');
		const p = refundPayload({ session, sequence: 8, createdAt: 1797070115000 }, rq, s, false, '  Broken  ');
		expect(p).toMatchObject({ type: 'refund', number: 'T1-8', original: 'T1-7', original_hash: 'a'.repeat(64), restock: false, reason: 'Broken', rounding: '0.02000' });
		expect(p).not.toHaveProperty('customer');
		expect(refundPayload({ session, sequence: 8, createdAt: 1 }, rq, s, true, ' ')).not.toHaveProperty('reason');
		const key = await generateDeviceKey();
		const sealed = await sealTicket(p as never, GENESIS_HASH, key.privateKey);
		expect((await verifyTicket(sealed.payload, sealed.signature, key.publicKey)).ok).toBe(true);
		expect(canonicalize(JSON.parse(sealed.payload))).toBe(sealed.payload);
	});

	it('reads ticket numbers the way they are typed or scanned', () => {
		expect(normalizeTicketNumber(' e2e-12 ')).toBe('E2E-12');
		expect(normalizeTicketNumber('T1 - 4')).toBe('T1-4');
		expect(normalizeTicketNumber('12')).toBeNull();
		expect(normalizeTicketNumber('T1-')).toBeNull();
	});

	it('treats a refund refused for its quantities as something to fix, and a lost one as a retry', () => {
		expect(recoveryOf('refund_exceeds')).toBe('basket');
		expect(recoveryOf('not_a_sale')).toBe('basket');
		expect(recoveryOf('refund_failed')).toBe('retry');
	});
});
