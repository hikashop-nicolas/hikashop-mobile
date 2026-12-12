import { describe, it, expect } from 'vitest';
import { ApiError } from './api';
import { MemoryKeyValueStore } from './storage';
import { ticketQueue, flushQueue } from './pos-sale';
import type { SealedSale, FlushResult } from './pos-sale';
import { abandonBody, journalAbandon, localReceipt, markPrinted, ratePercent, receiptBody, tryUnpair, unsentCount, unsentExport } from './pos-receipt';
import type { UnpairDeps } from './pos-receipt';

const payload = JSON.stringify({
	number: 'T1-4', type: 'sale', created_at: 1765540000000, currency: 'EUR', coupon: '', discount: '0.00000',
	lines: [{ product: 1, quantity: 2, name: 'Tea', unit_price: '2.10000', total: '4.20000' }],
	taxes: [{ name: 'VAT', rate: '0.20000', base: '3.50000', amount: '0.70000' }],
	total: '4.20000', tenders: [{ type: 'cash', amount: '4.20000', given: '5.00000' }], rounding: '0.00000',
	offline: true, previous_hash: 'a'.repeat(64), signing: '1.0.0',
});
const sealed = (hash: string, extra: Partial<SealedSale> = {}): SealedSale => ({
	kind: 'sale', payload, signature: 'SIG' + hash, hash, sequence: 4, quote: {} as never, settlement: {} as never, ...extra,
});
const session = { register: { id: 5, name: 'Front', code: 'T1' }, operator: { id: 7, name: 'Ann' } };
const shop = { name: 'Shop', address: ['1 Street'] };

describe('receipts', () => {
	it('reads lines, taxes and tenders from the signed text', () => {
		const r = localReceipt(sealed('h1'), session, shop);
		const b = receiptBody(r);
		expect(r.number).toBe('T1-4');
		expect(r.previous_hash).toBe('a'.repeat(64));
		expect(r.signing).toBe('1.0.0');
		expect(r.duplicate).toBe(false);
		expect(r.local).toBe(true);
		expect(b.lines[0]).toEqual({ name: 'Tea', quantity: 2, unit_price: '2.10000', total: '4.20000' });
		expect(b.taxes[0].rate).toBe('0.20000');
		expect(b.tenders[0].given).toBe('5.00000');
		expect(b.offline).toBe(true);
		expect(b.created).toBe(1765540000000);
	});

	it('survives an unreadable ticket', () => {
		const b = receiptBody({ ...localReceipt(sealed('h1'), session, shop), payload: '{', received: 10 });
		expect(b.lines).toEqual([]);
		expect(b.created).toBe(10000);
	});

	it('shows rates as percentages', () => {
		expect(ratePercent('0.20000')).toBe('20 %');
		expect(ratePercent('0.05500')).toBe('5.5 %');
		expect(ratePercent('x')).toBe('0 %');
	});

	it('tells the shop a queued ticket was printed on the till', async () => {
		const q = ticketQueue(new MemoryKeyValueStore(), 's');
		await q.save([sealed('h1', { printed: true }), sealed('h2')]);
		const bodies: { printed?: boolean }[] = [];
		await flushQueue({
			queue: q, seal: async () => { throw new Error('no reseal'); }, head: async () => { throw new Error('no head'); },
			send: async (b) => { bodies.push(b); return { id: 1, number: 'T1-4', sequence: 4, hash: 'h', order_id: 0, order_number: '', total: '0', change: '0', received: 0, verifier: '1', replay: false }; },
		}, { register: { code: 'T1' } } as never);
		expect(bodies.map((b) => b.printed)).toEqual([true, undefined]);
	});

	it('marks a queued ticket as printed, and only that one', async () => {
		const q = ticketQueue(new MemoryKeyValueStore(), 's');
		await q.save([sealed('h1'), sealed('h2')]);
		expect(await markPrinted(q, 'h2')).toBe(true);
		expect(await markPrinted(q, 'nope')).toBe(false);
		const list = await q.list();
		expect(list.map((t) => !!t.printed)).toEqual([false, true]);
	});
});

describe('unpairing', () => {
	function deps(q: ReturnType<typeof ticketQueue>, flush: UnpairDeps['flush'], abandon: UnpairDeps['abandon'] = async () => ({ recorded: 0, already: 0, kept: 0 })): UnpairDeps {
		return { queue: q, flush, abandon };
	}

	it('lets an empty till go', async () => {
		const q = ticketQueue(new MemoryKeyValueStore(), 's');
		const r = await tryUnpair(deps(q, null));
		expect(r.ok).toBe(true);
	});

	it('sends the queue first, and lets go once it is empty', async () => {
		const q = ticketQueue(new MemoryKeyValueStore(), 's');
		await q.save([sealed('h1')]);
		const r = await tryUnpair(deps(q, async () => { await q.save([]); return { sent: [], stuck: [], left: 0, head: null } as FlushResult; }));
		expect(r.ok).toBe(true);
	});

	it('refuses while the shop is out of reach', async () => {
		const q = ticketQueue(new MemoryKeyValueStore(), 's');
		await q.save([sealed('h1'), sealed('h2')]);
		const r = await tryUnpair(deps(q, async () => { throw new ApiError('network', 'down', 0); }));
		expect(r.ok).toBe(false);
		expect(r.stopped).toBe('network');
		expect(unsentCount(r.unsent)).toBe(2);
	});

	it('refuses for tickets the shop set aside, even with nothing queued', async () => {
		const q = ticketQueue(new MemoryKeyValueStore(), 's');
		await q.addStuck({ ticket: sealed('h3'), code: 'chain_break', message: 'x', at: 1 });
		let flushed = false;
		const r = await tryUnpair(deps(q, async () => { flushed = true; return { sent: [], stuck: [], left: 0, head: null }; }));
		expect(r.ok).toBe(false);
		expect(flushed).toBe(false);
		expect(r.unsent.stuck).toHaveLength(1);
	});

	it('refuses when the till cannot send (no kept session)', async () => {
		const q = ticketQueue(new MemoryKeyValueStore(), 's');
		await q.save([sealed('h1')]);
		expect((await tryUnpair(deps(q, null))).ok).toBe(false);
	});

	it('journals every unsent ticket with forget set', async () => {
		const q = ticketQueue(new MemoryKeyValueStore(), 's');
		await q.save([sealed('h1')]);
		await q.addStuck({ ticket: sealed('h3'), code: 'chain_break', message: 'x', at: 1 });
		const u = { queued: await q.list(), stuck: await q.stuck() };
		const body = abandonBody(u, 'unpair');
		expect(body.forget).toBe(true);
		expect(body.tickets.map((t) => t.code)).toEqual(['unsent', 'chain_break']);
		const seen: unknown[] = [];
		expect(await journalAbandon(deps(q, null, async (b) => { seen.push(b); return { recorded: 2, already: 0, kept: 0 }; }), u, 'unpair')).toBe(true);
		expect(seen).toHaveLength(1);
		expect(await journalAbandon(deps(q, null, async () => { throw new ApiError('network', 'down', 0); }), u, 'unpair')).toBe(false);
	});

	it('exports a copy with the signed text and signatures', () => {
		const text = unsentExport({ queued: [sealed('h1')], stuck: [] }, { name: 'Shop', baseUrl: 'https://x' }, 0);
		const j = JSON.parse(text);
		expect(j.kind).toBe('hikashop-pos-unsent');
		expect(j.exported).toBe('1970-01-01T00:00:00.000Z');
		expect(j.tickets[0]).toEqual({ payload, signature: 'SIGh1', code: 'unsent' });
	});
});
