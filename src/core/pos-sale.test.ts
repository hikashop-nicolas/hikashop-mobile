import { describe, it, expect, beforeAll } from 'vitest';
import { generateDeviceKey, sealTicket, GENESIS_HASH, parseCanonical } from 'hikashop-pos-signing';
import { ApiError } from './api';
import { MemoryKeyValueStore } from './storage';
import { submitSale, submitTicket, pendingStore, draftOf } from './pos-sale';
import type { SaleDeps } from './pos-sale';
import { refundSettlement, settle, toUnits } from './pos';
import type { PosChainHead, PosQuote, PosRefundQuote, PosSaleResult, PosSession } from './pos';

const quote: PosQuote = {
	currency: 'EUR', customer: 0, coupon: '',
	lines: [{ product: 12, quantity: 1, name: 'Tea', unit_price: '4.20000', total: '4.20000' }],
	discount: '0.00000', taxes: [], tax: '0.70000', total: '4.20000', cash_increment: '0.00000',
};
const session = { id: 9, register: { id: 5, name: 'Front', code: 'T1' }, operator: { id: 157, name: 'Ann' }, device_id: 42 } as PosSession;
const head0: PosChainHead = { last_sequence: 0, last_number: '', last_hash: GENESIS_HASH, next_sequence: 1 };
const paid = settle(toUnits(quote.total), 0, [{ type: 'cash', units: toUnits('5') }]);

let privateKey: CryptoKey;
beforeAll(async () => { privateKey = (await generateDeviceKey()).privateKey; });

function result(sequence: number, hash: string, replay = false): PosSaleResult {
	return { id: 1, number: `T1-${sequence}`, sequence, hash, order_id: 3, order_number: 'A3', total: quote.total, change: '0.80000', received: 0, verifier: '1.0.0', replay };
}

// A shop that answers from a script, and remembers what it was sent.
function deps(answers: ((body: { payload: string }) => PosSaleResult | Error)[], serverHead: PosChainHead = head0) {
	const sent: string[] = [];
	const kinds: string[] = [];
	const d: SaleDeps = {
		send: async (body, kind) => {
			sent.push(body.payload);
			kinds.push(kind);
			const a = answers.shift()!(body);
			if (a instanceof Error) throw a;
			return a;
		},
		head: async () => serverHead,
		seal: (payload, prev) => sealTicket(payload as never, prev, privateKey),
		pending: pendingStore(new MemoryKeyValueStore(), 's1'),
		now: () => 1797070115000,
	};
	return { d, sent, kinds };
}

describe('sending a sale', () => {
	it('seals on the head it is given and moves the head on', async () => {
		const { d, sent } = deps([() => result(1, 'a'.repeat(64))]);
		const out = await submitSale(d, session, head0, quote, paid);
		expect(out.kind).toBe('done');
		if (out.kind === 'done') expect(out.head).toEqual({ last_sequence: 1, last_number: 'T1-1', last_hash: 'a'.repeat(64), next_sequence: 2 });
		const t = parseCanonical(sent[0]);
		expect(t).toMatchObject({ sequence: 1, number: 'T1-1', previous_hash: GENESIS_HASH, signing: '1.0.0' });
		expect(await d.pending.get()).toBeNull();
	});

	it('keeps the ticket when the answer is lost, and sends the same bytes again', async () => {
		const { d, sent } = deps([
			() => new ApiError('network', 'down', 0),
			() => result(1, 'b'.repeat(64), true),
		]);
		const first = await submitSale(d, session, head0, quote, paid);
		expect(first.kind).toBe('retry');
		expect(await d.pending.get()).not.toBeNull();
		// The basket could have changed meanwhile: what goes is still what was sealed.
		const second = await submitSale(d, session, head0, { ...quote, total: '9.99000' }, paid);
		expect(second.kind).toBe('done');
		expect(sent[1]).toBe(sent[0]);
	});

	it('takes the head from the shop after a chain refusal, and seals once more', async () => {
		const moved: PosChainHead = { last_sequence: 4, last_number: 'T1-4', last_hash: 'c'.repeat(64), next_sequence: 5 };
		const { d, sent } = deps([
			() => new ApiError('chain_gap', 'expects 5', 409, { chain: moved }),
			() => result(5, 'd'.repeat(64)),
		]);
		const out = await submitSale(d, session, head0, quote, paid);
		expect(out.kind).toBe('done');
		expect(parseCanonical(sent[1])).toMatchObject({ sequence: 5, number: 'T1-5', previous_hash: 'c'.repeat(64) });
	});

	it('asks the shop for its head when the refusal does not carry it', async () => {
		const moved: PosChainHead = { last_sequence: 2, last_number: 'T1-2', last_hash: 'e'.repeat(64), next_sequence: 3 };
		const { d, sent } = deps([
			() => new ApiError('sequence_conflict', 'taken', 409),
			() => result(3, 'f'.repeat(64)),
		], moved);
		expect((await submitSale(d, session, head0, quote, paid)).kind).toBe('done');
		expect(parseCanonical(sent[1])).toMatchObject({ sequence: 3, previous_hash: 'e'.repeat(64) });
	});

	it('stops after a second chain refusal', async () => {
		const { d } = deps([
			() => new ApiError('chain_break', 'no', 409, { chain: head0 }),
			() => new ApiError('chain_break', 'still no', 409, { chain: head0 }),
		]);
		const out = await submitSale(d, session, head0, quote, paid);
		expect(out).toMatchObject({ kind: 'refused', code: 'chain_break' });
		expect(await d.pending.get()).toBeNull();
	});

	it('hands back the shop\'s fresh quote on a price difference', async () => {
		const fresh = { ...quote, total: '4.50000' };
		const { d } = deps([() => new ApiError('total_mismatch', 'prices differ', 409, { quote: fresh })]);
		const out = await submitSale(d, session, head0, quote, paid);
		expect(out).toEqual({ kind: 'requote', quote: fresh });
		expect(await d.pending.get()).toBeNull();
	});

	it('drops a ticket the shop refused, with its reason', async () => {
		const { d } = deps([() => new ApiError('basket_refused', 'only 1 left', 409, { messages: [{ message: 'only 1 left', product: 12 }] })]);
		const out = await submitSale(d, session, head0, quote, paid);
		expect(out).toMatchObject({ kind: 'refused', code: 'basket_refused' });
		expect(await d.pending.get()).toBeNull();
	});
});

describe('sending a refund', () => {
	const rq: PosRefundQuote = {
		currency: 'EUR', original: 'T1-1', original_hash: 'a'.repeat(64),
		lines: [{ product: 12, quantity: 1, name: 'Tea', unit_price: '4.20000', total: '4.20000' }],
		taxes: [], tax: '0.70000', total: '4.20000', complete: true, cash_increment: '0.00000',
	};
	const back = refundSettlement(toUnits(rq.total), 0, 'cash');

	it('goes to the refund endpoint as a refund ticket', async () => {
		const { d, sent, kinds } = deps([() => result(2, 'b'.repeat(64))]);
		const out = await submitTicket(d, session, head0, { kind: 'refund', quote: rq, settlement: back, restock: true, reason: '' });
		expect(out.kind).toBe('done');
		expect(kinds).toEqual(['refund']);
		expect(parseCanonical(sent[0])).toMatchObject({ type: 'refund', original: 'T1-1', restock: true, sequence: 1 });
	});

	it('is sealed again as a refund on a moved chain', async () => {
		const moved: PosChainHead = { last_sequence: 6, last_number: 'T1-6', last_hash: 'c'.repeat(64), next_sequence: 7 };
		const { d, sent, kinds } = deps([
			() => new ApiError('chain_gap', 'expects 7', 409, { chain: moved }),
			() => result(7, 'd'.repeat(64)),
		]);
		const out = await submitTicket(d, session, head0, { kind: 'refund', quote: rq, settlement: back, restock: false, reason: 'Broken' });
		expect(out.kind).toBe('done');
		expect(kinds).toEqual(['refund', 'refund']);
		expect(parseCanonical(sent[1])).toMatchObject({ type: 'refund', sequence: 7, restock: false, reason: 'Broken', previous_hash: 'c'.repeat(64) });
	});

	it('sends a waiting sale first, whatever is asked next', async () => {
		const { d, kinds } = deps([() => new ApiError('network', 'down', 0), () => result(1, 'e'.repeat(64), true)]);
		expect((await submitSale(d, session, head0, quote, paid)).kind).toBe('retry');
		const out = await submitTicket(d, session, head0, { kind: 'refund', quote: rq, settlement: back, restock: true, reason: '' });
		expect(out.kind).toBe('done');
		expect(kinds).toEqual(['sale', 'sale']);
	});

	it('reads a ticket kept by an older app as a sale', () => {
		const old = { payload: '{}', signature: 's', hash: 'h', sequence: 1, quote, settlement: paid };
		expect(draftOf(old).kind).toBe('sale');
		expect(draftOf({ ...old, kind: 'refund', quote: rq, restock: false })).toMatchObject({ kind: 'refund', restock: false, reason: '' });
	});
});
