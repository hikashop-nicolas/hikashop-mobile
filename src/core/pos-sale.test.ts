import { describe, it, expect, beforeAll } from 'vitest';
import { generateDeviceKey, sealTicket, GENESIS_HASH, parseCanonical } from 'hikashop-pos-signing';
import { ApiError } from './api';
import { MemoryKeyValueStore } from './storage';
import { submitSale, submitTicket, ticketQueue, draftOf, enqueue, flushQueue, relinked, reportStuck } from './pos-sale';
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
function deps(answers: ((body: { payload: string }) => PosSaleResult | Error)[], serverHead: PosChainHead = head0, kv = new MemoryKeyValueStore()) {
	const sent: string[] = [];
	const kinds: string[] = [];
	const queued: boolean[] = [];
	const d: SaleDeps = {
		send: async (body, kind) => {
			sent.push(body.payload);
			kinds.push(kind);
			queued.push(!!body.queued);
			const a = answers.shift()!(body);
			if (a instanceof Error) throw a;
			return a;
		},
		head: async () => serverHead,
		seal: (payload, prev) => sealTicket(payload as never, prev, privateKey),
		queue: ticketQueue(kv, 's1'),
		now: () => 1797070115000,
	};
	return { d, sent, kinds, queued, kv };
}
const waiting = async (d: SaleDeps) => (await d.queue.list()).length;

describe('sending a sale', () => {
	it('seals on the head it is given and moves the head on', async () => {
		const { d, sent } = deps([() => result(1, 'a'.repeat(64))]);
		const out = await submitSale(d, session, head0, quote, paid);
		expect(out.kind).toBe('done');
		if (out.kind === 'done') expect(out.head).toEqual({ last_sequence: 1, last_number: 'T1-1', last_hash: 'a'.repeat(64), next_sequence: 2 });
		const t = parseCanonical(sent[0]);
		expect(t).toMatchObject({ sequence: 1, number: 'T1-1', previous_hash: GENESIS_HASH, signing: '1.0.0' });
		expect(await waiting(d)).toBe(0);
	});

	it('keeps the ticket when the answer is lost, and sends the same bytes again as queued', async () => {
		const { d, sent, queued } = deps([
			() => new ApiError('network', 'down', 0),
			() => result(1, 'b'.repeat(64), true),
		]);
		const first = await submitSale(d, session, head0, quote, paid);
		expect(first.kind).toBe('queued');
		if (first.kind === 'queued') expect(first.head.next_sequence).toBe(2);
		expect(await waiting(d)).toBe(1);
		const res = await flushQueue(d, session);
		expect(res.sent).toHaveLength(1);
		expect(sent[1]).toBe(sent[0]);
		expect(queued).toEqual([false, true]);
		expect(await waiting(d)).toBe(0);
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
		expect(await waiting(d)).toBe(0);
	});

	it('hands back the shop\'s fresh quote on a price difference', async () => {
		const fresh = { ...quote, total: '4.50000' };
		const { d } = deps([() => new ApiError('total_mismatch', 'prices differ', 409, { quote: fresh })]);
		const out = await submitSale(d, session, head0, quote, paid);
		expect(out).toEqual({ kind: 'requote', quote: fresh });
		expect(await waiting(d)).toBe(0);
	});

	it('drops a ticket the shop refused, with its reason', async () => {
		const { d } = deps([() => new ApiError('basket_refused', 'only 1 left', 409, { messages: [{ message: 'only 1 left', product: 12 }] })]);
		const out = await submitSale(d, session, head0, quote, paid);
		expect(out).toMatchObject({ kind: 'refused', code: 'basket_refused' });
		expect(await waiting(d)).toBe(0);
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

	it('sends a waiting sale first, then chains the refund after it', async () => {
		const { d, kinds, sent } = deps([() => new ApiError('network', 'down', 0), () => result(1, 'e'.repeat(64), true), () => result(2, 'f'.repeat(64))]);
		const first = await submitSale(d, session, head0, quote, paid);
		expect(first.kind).toBe('queued');
		const out = await submitTicket(d, session, head0, { kind: 'refund', quote: rq, settlement: back, restock: true, reason: '' });
		expect(out.kind).toBe('done');
		expect(kinds).toEqual(['sale', 'sale', 'refund']);
		expect(parseCanonical(sent[2])).toMatchObject({ sequence: 2 });
	});

	it('reads a ticket kept by an older app as a sale', () => {
		const old = { payload: '{}', signature: 's', hash: 'h', sequence: 1, quote, settlement: paid };
		expect(draftOf(old).kind).toBe('sale');
		expect(draftOf({ ...old, kind: 'refund', quote: rq, restock: false })).toMatchObject({ kind: 'refund', restock: false, reason: '' });
	});
});

describe('the offline queue', () => {
	it('sends the table bill beside the signed ticket, never inside it, also when queued', async () => {
		const bodies: unknown[] = [];
		const { d, sent } = deps([(b) => { bodies.push(b); return new ApiError('network', 'down', 0); }, (b) => { bodies.push(b); return result(1, 'c'.repeat(64)); }]);
		const tab = { id: 7, rounds: [3, 4] };
		const out = await submitTicket(d, session, head0, { kind: 'sale', quote, settlement: paid, tab });
		expect(out.kind).toBe('queued');
		const kept = (await d.queue.list())[0];
		expect(kept.tab).toEqual(tab);
		expect(draftOf(kept)).toMatchObject({ kind: 'sale', tab });
		await flushQueue(d, session);
		expect(bodies.map((b) => (b as { tab?: unknown }).tab)).toEqual([tab, tab]);
		expect(sent[0]).not.toContain('rounds');
	});

	it('chains offline sales locally and marks them offline in the signed ticket', async () => {
		const { d } = deps([]);
		const a = await enqueue(d, session, head0, { kind: 'sale', quote, settlement: paid, offline: true });
		const b = await enqueue(d, session, head0, { kind: 'sale', quote, settlement: paid, offline: true });
		expect(a.ticket.sequence).toBe(1);
		expect(b.ticket.sequence).toBe(2);
		const pb = parseCanonical(b.ticket.payload) as Record<string, unknown>;
		expect(pb).toMatchObject({ offline: true, previous_hash: a.ticket.hash });
		expect(b.head).toMatchObject({ last_hash: b.ticket.hash, next_sequence: 3 });
	});

	it('sends the queue in order when the shop is back, flagged as queued', async () => {
		const { d, sent, queued } = deps([() => result(1, 'a'.repeat(64)), () => result(2, 'b'.repeat(64))]);
		await enqueue(d, session, head0, { kind: 'sale', quote, settlement: paid, offline: true });
		await enqueue(d, session, head0, { kind: 'sale', quote, settlement: paid, offline: true });
		const res = await flushQueue(d, session);
		expect(res.sent.map((r) => r.sequence)).toEqual([1, 2]);
		expect(res.head?.next_sequence).toBe(3);
		expect(queued).toEqual([true, true]);
		expect((parseCanonical(sent[1]) as Record<string, unknown>).sequence).toBe(2);
		expect(await waiting(d)).toBe(0);
	});

	it('stops at the first ticket the shop cannot be reached for, and keeps the rest', async () => {
		const { d } = deps([() => result(1, 'a'.repeat(64)), () => new ApiError('network', 'down', 0)]);
		for (let i = 0; i < 3; i++) await enqueue(d, session, head0, { kind: 'sale', quote, settlement: paid, offline: true });
		const res = await flushQueue(d, session);
		expect(res.sent).toHaveLength(1);
		expect(res.left).toBe(2);
		expect(res.stopped?.code).toBe('network');
		expect((await d.queue.list())[0].sent).toBe(true);
	});

	it('seals the whole queue again on a moved chain, keeping when each sale was made', async () => {
		const moved: PosChainHead = { last_sequence: 4, last_number: 'T1-4', last_hash: 'c'.repeat(64), next_sequence: 5 };
		const { d, sent } = deps([
			() => new ApiError('chain_gap', 'expects 5', 409, { chain: moved }),
			() => result(5, 'd'.repeat(64)),
			() => result(6, 'e'.repeat(64)),
		]);
		await enqueue(d, session, head0, { kind: 'sale', quote, settlement: paid, offline: true });
		await enqueue(d, session, head0, { kind: 'sale', quote, settlement: paid, offline: true });
		const res = await flushQueue(d, session);
		expect(res.sent).toHaveLength(2);
		const t5 = parseCanonical(sent[1]) as Record<string, unknown>;
		const t6 = parseCanonical(sent[2]) as Record<string, unknown>;
		expect(t5).toMatchObject({ sequence: 5, previous_hash: 'c'.repeat(64), offline: true });
		expect(t6.sequence).toBe(6);
		expect(t6.created_at).toBe(t5.created_at);
	});

	it('sets aside a queued ticket the shop refuses for good, and goes on', async () => {
		const { d } = deps([() => new ApiError('tenders_mismatch', 'no', 409), () => result(2, 'b'.repeat(64))]);
		await enqueue(d, session, head0, { kind: 'sale', quote, settlement: paid, offline: true });
		await enqueue(d, session, head0, { kind: 'sale', quote, settlement: paid, offline: true });
		const res = await flushQueue(d, session);
		expect(res.stuck.map((s) => s.code)).toEqual(['tenders_mismatch']);
		expect(res.sent).toHaveLength(1);
		expect(await d.queue.stuck()).toHaveLength(1);
	});

	it('never seals a printed ticket again: it goes first as printed, the others are sealed after it', async () => {
		const moved: PosChainHead = { last_sequence: 4, last_number: 'T1-4', last_hash: 'c'.repeat(64), next_sequence: 5 };
		const after: PosChainHead = { last_sequence: 4, last_number: 'T1-4', last_hash: 'c'.repeat(64), next_sequence: 5 };
		const printedBack = (n: number, h: string) => ({ ...result(n, h), flags: ['queued', 'chain_anomaly'] }) as PosSaleResult;
		const { d, sent, kv } = deps([
			() => new ApiError('chain_break', 'not on the head', 409, { chain: moved }),
			() => printedBack(2, 'f'.repeat(64)),
			() => result(5, 'd'.repeat(64)),
		], after);
		await enqueue(d, session, head0, { kind: 'sale', quote, settlement: paid, offline: true });
		const { ticket: t2 } = await enqueue(d, session, head0, { kind: 'sale', quote, settlement: paid, offline: true });
		const list = await d.queue.list();
		await d.queue.save(list.map((k) => (k.hash === t2.hash ? { ...k, printed: true } : k)));
		const res = await flushQueue(d, session);
		expect(res.sent).toHaveLength(2);
		// The printed ticket went with its own bytes and number, flagged printed.
		expect(sent[1]).toBe(t2.payload);
		expect(parseCanonical(sent[2])).toMatchObject({ sequence: 5, previous_hash: 'c'.repeat(64) });
		expect(await kv.get('pos.queue.s1')).toBeNull();
	});

	it('orders a moved queue printed first and marks the others to be sealed again', () => {
		const k = (sequence: number, printed = false) => ({ payload: '', signature: '', hash: String(sequence), sequence, quote, settlement: paid, printed });
		const out = relinked([k(1), k(2, true), k(3), k(4, true)]);
		expect(out.map((x) => [x.sequence, !!x.printed, !!x.reseal])).toEqual([[2, true, false], [4, true, false], [1, false, true], [3, false, true]]);
	});

	it('lets go of a printed ticket the shop set aside, as reported', async () => {
		const { d } = deps([() => new ApiError('set_aside', 'number taken', 409), () => result(2, 'b'.repeat(64))]);
		const { ticket } = await enqueue(d, session, head0, { kind: 'sale', quote, settlement: paid, offline: true });
		await enqueue(d, session, head0, { kind: 'sale', quote, settlement: paid, offline: true });
		await d.queue.save((await d.queue.list()).map((k) => (k.hash === ticket.hash ? { ...k, printed: true } : k)));
		const res = await flushQueue(d, session);
		expect(res.stuck).toMatchObject([{ code: 'set_aside', reported: true }]);
		expect(res.sent).toHaveLength(1);
		expect(await d.queue.stuck()).toHaveLength(0);
	});

	it('reports set-aside tickets to the shop, and keeps them when it cannot be reached', async () => {
		const { d } = deps([() => new ApiError('tenders_mismatch', 'no', 409)]);
		await enqueue(d, session, head0, { kind: 'sale', quote, settlement: paid, offline: true });
		await flushQueue(d, session);
		const bodies: unknown[] = [];
		expect(await reportStuck(d.queue, async () => { throw new ApiError('network', 'down', 0); })).toBe(false);
		expect(await d.queue.stuck()).toHaveLength(1);
		expect(await reportStuck(d.queue, async (b) => { bodies.push(b); return {}; })).toBe(true);
		expect(bodies).toMatchObject([{ reason: 'set_aside', forget: false, tickets: [{ code: 'tenders_mismatch' }] }]);
		expect(await d.queue.stuck()).toHaveLength(0);
	});

	it('takes over the single ticket an older app kept', async () => {
		const kv = new MemoryKeyValueStore();
		await kv.set('pos.pending.s1', JSON.stringify({ payload: '{}', signature: 's', hash: 'h', sequence: 1, quote, settlement: paid }));
		const q = ticketQueue(kv, 's1');
		const list = await q.list();
		expect(list).toHaveLength(1);
		expect(list[0].sent).toBe(true);
		expect(await kv.get('pos.pending.s1')).toBeNull();
	});
});

describe('a queue met by training mode', () => {
	it('stays on the till, in order, until training is switched off', async () => {
		const { d } = deps([() => new ApiError('training_on', 'training', 409)]);
		await enqueue(d, session, head0, { kind: 'sale', quote, settlement: paid, offline: true });
		const res = await flushQueue(d, session);
		expect(res.stopped?.code).toBe('training_on');
		expect(await waiting(d)).toBe(1);
		expect(await d.queue.stuck()).toHaveLength(0);
	});
});
