import { describe, it, expect } from 'vitest';
import { settle, ticketPayload, toUnits, quoteBody, quoteMatches, recoveryOf, EMPTY_BASKET } from './pos';
import type { PosQuote, PosSession } from './pos';
import { tabLeft, pendingPayment, paymentsToSign, basketOfTab } from './pos-tables';
import type { TableTab, TablesFloor } from './pos-tables';

const U = (s: string) => toUnits(s);
const session = { id: 3, register: { code: 'R1' }, operator: { id: 2 }, device_id: 9 } as unknown as PosSession;
const quote: PosQuote = {
	currency: 'EUR', customer: 0, coupon: '', lines: [{ product: 1, quantity: 2, name: 'Steak', unit_price: '20.00000', total: '20.00000', of: '40.00000' }],
	discount: '0.00000', taxes: [{ name: 'tva_10', rate: '0.10000', base: '18.18182', amount: '1.81818' }], tax: '1.81818', total: '20.00000', cash_increment: '0.05000',
	share: { bill: '40.00000', before: '0.00000' }, share_left: '20.00000', share_complete: false,
};

describe('tips', () => {
	it('adds the tip to what is due, on the cash tender', () => {
		const s = settle(U('10'), U('0.05'), [{ type: 'cash', units: U('20') }], U('1.50'));
		expect(s.complete).toBe(true);
		expect(s.tenders[0]).toMatchObject({ type: 'cash', amount: '11.50000' });
		expect(s.change).toBe(U('8.50'));
		expect(s.tips).toEqual([{ type: 'cash', amount: '1.50000' }]);
	});
	it('puts a card tip on the card', () => {
		const s = settle(U('10'), U('0.05'), [{ type: 'card_external', units: U('11') }], U('1'));
		expect(s.complete).toBe(true);
		expect(s.tips).toEqual([{ type: 'card_external', amount: '1.00000' }]);
	});
	it('refuses a card over the bill and its tip', () => {
		expect(settle(U('10'), 0, [{ type: 'card_external', units: U('12') }], U('1')).overpaid).toBe(true);
	});
	it('has no tips without one', () => {
		expect(settle(U('10'), 0, [{ type: 'cash', units: U('10') }]).tips).toEqual([]);
	});
});

describe('a share of a bill', () => {
	it('signs its share, its lines of, and its tips', () => {
		const s = settle(U('20'), 0, [{ type: 'online', units: U('22') }], U('2'));
		const p = ticketPayload({ session, sequence: 4, createdAt: 1 }, quote, s);
		expect(p.share).toEqual({ bill: '40.00000', before: '0.00000' });
		expect((p.lines as { of?: string }[])[0].of).toBe('40.00000');
		expect(p.tips).toEqual([{ type: 'online', amount: '2.00000' }]);
		expect(p.total).toBe('20.00000');
	});
	it('quotes a share from the tab, not from the basket', () => {
		const b = { ...EMPTY_BASKET, lines: [{ product: 1, quantity: 2, label: 'Steak' }], tab: { id: 5, rounds: [7], name: 'T1', part: 'share' as const, share: { parts: 2 } } };
		expect(quoteBody(b)).toEqual({ tab: { id: 5, rounds: [7], part: 'share' }, share: { parts: 2 } });
		expect(quoteMatches(quote, b)).toBe(true);
		const plain = { ...b, tab: null };
		expect('lines' in quoteBody(plain)).toBe(true);
		expect(quoteMatches(quote, plain)).toBe(false);
	});
	it('knows the new refusals', () => {
		for (const c of ['tab_parts', 'part_exceeds', 'payment_pending', 'share_offline']) expect(recoveryOf(c)).toBe('basket');
	});
});

describe('a bill in parts', () => {
	const tab = {
		id: 5, table: 1, status: 'open', opened: 0, opened_by: 0, opened_by_name: '', guests: 2, phones: 0, unseen: 0, total: '55.00000', rounds: [],
		lines: [{ product: 1, quantity: 2, name: 'Steak' }, { product: 2, quantity: 2, name: 'Soup' }],
		parts: [{ id: 1, kind: 'items', ticket: 'R1-3', total: '20.00000', tip: '0.00000', online: false, created: 0 }], paid: '20.00000',
		left_lines: [{ product: 1, quantity: 1, name: 'Steak' }, { product: 2, quantity: 2, name: 'Soup' }],
		payments: [{ id: 8, tab: 5, status: 'pending', amount: '10.00000', tip: '0.00000', order_number: 'X', method: 'Card', created: 0, paid: 0, ticket: '', overpaid: false }],
	} as TableTab;
	it('leaves the total less the parts', () => expect(tabLeft(tab)).toBe(U('35')));
	it('bills what is left by dishes', () => expect(basketOfTab(tab).lines.map((l) => l.quantity)).toEqual([1, 2]));
	it('sees a phone paying', () => expect(pendingPayment(tab)?.id).toBe(8));
	it('signs each paid online payment once', () => {
		const floor = { rooms: [], now: 0, currency: 1, payments_due: [{ ...tab.payments![0], status: 'paid' }] } as TablesFloor;
		expect(paymentsToSign(floor, new Set()).length).toBe(1);
		expect(paymentsToSign(floor, new Set([8])).length).toBe(0);
	});
});
