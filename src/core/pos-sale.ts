// Sending tickets, sales and refunds: seal each on the till's chain, keep it in the queue, and send
// the queue in order (MOBILE_POS_PLAN.md, Offline). A sealed ticket stays queued until the shop has
// answered for it, so a lost answer is settled by sending the very same bytes again (the shop
// answers a replay), never by sealing a second ticket. A sale the till made, online or not, is a
// sale: when the shop cannot be reached it waits in the queue and the till moves on.

import { ApiError } from './api';
import type { KeyValueStore } from './storage';
import { recoveryOf, refundPayload, ticketPayload } from './pos';
import type { PosChainHead, PosQuote, PosRefundQuote, PosRefundResult, PosSaleResult, PosSession, Settlement } from './pos';

// What a ticket is made from, before it has a number. offline: priced from the till's catalogue.
// tab: the table's bill this sale pays, sent beside the signed ticket (never inside it).
export type TabRef = { id: number; rounds: number[]; part?: 'items' | 'share'; payment?: number };
export type TicketDraft =
	| { kind: 'sale'; quote: PosQuote; settlement: Settlement; offline?: boolean; tab?: TabRef }
	| { kind: 'refund'; quote: PosRefundQuote; settlement: Settlement; restock: boolean; reason: string };

export interface SealedSale {
	// Absent on a ticket kept by an app from before refunds: a sale.
	kind?: 'sale' | 'refund';
	payload: string;
	signature: string;
	hash: string;
	sequence: number;
	quote: PosQuote | PosRefundQuote;
	settlement: Settlement;
	restock?: boolean;
	reason?: string;
	offline?: boolean;
	tab?: TabRef;
	// Its receipt was printed on the till: the shop journals that print when the ticket arrives.
	printed?: boolean;
	// Sent at least once: the shop may hold it already, and must take it at its signed price.
	sent?: boolean;
	// Its link moved: sealed again on the shop's head just before it is sent (never a printed one).
	reseal?: boolean;
	created?: number;
	session?: number;
}

// A ticket the shop refused for good after the sale was made: kept, for the back office to settle.
// reported: the shop holds it among its set-aside tickets already (a printed ticket it set aside).
export interface StuckTicket {
	ticket: SealedSale;
	code: string;
	message: string;
	at: number;
	reported?: boolean;
}

export interface SaleDeps {
	send: (body: SaleBody, kind: 'sale' | 'refund') => Promise<PosSaleResult | PosRefundResult>;
	// The chain head as the shop has it now.
	head: () => Promise<PosChainHead>;
	seal: (payload: Record<string, unknown>, previousHash: string) => Promise<{ payload: string; signature: string; hash: string }>;
	queue: TicketQueue;
	now?: () => number;
}

export interface SaleBody { payload: string; signature: string; queued?: boolean; printed?: boolean; tab?: TabRef }

export type SaleOutcome =
	| { kind: 'done'; result: PosSaleResult | PosRefundResult; head: PosChainHead }
	// Sealed and kept: the shop could not be reached, the queue sends it later.
	| { kind: 'queued'; ticket: SealedSale; head: PosChainHead }
	| { kind: 'requote'; quote: PosQuote | PosRefundQuote }
	| { kind: 'refused'; code: string; message: string; details?: unknown };

export interface FlushResult {
	sent: (PosSaleResult | PosRefundResult)[];
	stuck: StuckTicket[];
	left: number;
	head: PosChainHead | null;
	// Why it stopped with tickets left: the shop is out of reach, or the key or session needs care.
	stopped?: { code: string; message: string };
	// The answer for the ticket the caller is waiting on, when the shop refused it.
	live?: SaleOutcome;
}

export function nextHead(r: PosSaleResult): PosChainHead {
	return { last_sequence: r.sequence, last_number: r.number, last_hash: r.hash, next_sequence: r.sequence + 1 };
}

export function headOf(t: SealedSale, registerCode: string): PosChainHead {
	return { last_sequence: t.sequence, last_number: `${registerCode}-${t.sequence}`, last_hash: t.hash, next_sequence: t.sequence + 1 };
}

// The draft a kept ticket was sealed from, so it can be sealed again on a moved chain.
export function draftOf(t: SealedSale): TicketDraft {
	if (t.kind === 'refund') return { kind: 'refund', quote: t.quote as PosRefundQuote, settlement: t.settlement, restock: t.restock ?? true, reason: t.reason ?? '' };
	return { kind: 'sale', quote: t.quote as PosQuote, settlement: t.settlement, offline: !!t.offline, ...(t.tab ? { tab: t.tab } : {}) };
}

function chainOf(details: unknown): PosChainHead | null {
	const c = (details as { chain?: PosChainHead } | null)?.chain;
	return c && typeof c.last_hash === 'string' && typeof c.next_sequence === 'number' ? c : null;
}

async function seal(deps: SaleDeps, session: PosSession, head: PosChainHead, draft: TicketDraft, created?: number): Promise<SealedSale> {
	const ctx = { session, sequence: head.next_sequence, createdAt: created ?? (deps.now ?? Date.now)() };
	const offline = draft.kind === 'sale' && !!draft.offline;
	const payload = draft.kind === 'refund'
		? refundPayload(ctx, draft.quote, draft.settlement, draft.restock, draft.reason)
		: ticketPayload(ctx, draft.quote, draft.settlement, offline);
	const sealed = await deps.seal(payload, head.last_hash);
	const out: SealedSale = { ...sealed, kind: draft.kind, sequence: head.next_sequence, quote: draft.quote, settlement: draft.settlement, created: ctx.createdAt, session: session.id };
	if (draft.kind === 'refund') { out.restock = draft.restock; out.reason = draft.reason; }
	if (offline) out.offline = true;
	if (draft.kind === 'sale' && draft.tab) out.tab = draft.tab;
	return out;
}

// The head the next ticket goes on: after the last queued ticket, else the shop's.
export async function chainHead(queue: TicketQueue, session: PosSession, known: PosChainHead): Promise<PosChainHead> {
	const list = await queue.list();
	const last = list[list.length - 1];
	return last && last.sequence >= known.next_sequence ? headOf(last, session.register.code) : known;
}

// Seal a ticket and put it at the end of the queue, without sending anything.
export async function enqueue(deps: SaleDeps, session: PosSession, known: PosChainHead, draft: TicketDraft): Promise<{ ticket: SealedSale; head: PosChainHead }> {
	const head = await chainHead(deps.queue, session, known);
	const ticket = await seal(deps, session, head, draft);
	await deps.queue.save([...await deps.queue.list(), ticket]);
	return { ticket, head: headOf(ticket, session.register.code) };
}

// Send the queue in order until it is empty or the shop cannot take more. live: the hash of the
// ticket a sale is waiting on; its refusal goes back to the operator rather than aside.
export async function flushQueue(deps: SaleDeps, session: PosSession, live = ''): Promise<FlushResult> {
	const out: FlushResult = { sent: [], stuck: [], left: 0, head: null };
	let resealed = false;
	for (;;) {
		const list = await deps.queue.list();
		let t = list[0];
		if (!t) return out;
		if (t.reseal && !t.printed) {
			// Sealed again on the head the shop has now, the printed tickets before it included.
			const n = await seal(deps, session, out.head ?? await deps.head(), draftOf(t), t.created);
			if (t.hash === live) live = n.hash;
			t = n;
			list[0] = t;
			await deps.queue.save(list);
		}
		const isLive = t.hash === live && !t.sent;
		if (!t.sent) { list[0] = { ...t, sent: true }; await deps.queue.save(list); }
		try {
			const body: SaleBody = { payload: t.payload, signature: t.signature };
			if (!isLive) body.queued = true;
			if (t.printed) body.printed = true;
			if (t.tab) body.tab = t.tab;
			const result = await deps.send(body, t.kind ?? 'sale');
			await deps.queue.save((await deps.queue.list()).slice(1));
			out.sent.push(result);
			// A printed ticket kept off the chain may sit behind the head: the shop is asked for it then.
			out.head = (result as { flags?: string[] }).flags?.includes('chain_anomaly') ? null : nextHead(result);
			resealed = false;
			if (t.hash === live) out.live = { kind: 'done', result, head: out.head ?? nextHead(result) };
			continue;
		} catch (e) {
			if (!(e instanceof ApiError)) throw e;
			const rec = recoveryOf(e.code, e.status);
			if (rec === 'retry' || rec === 'key' || rec === 'session' || rec === 'training') {
				// A live ticket the shop never answered is now a kept ticket like the others.
				out.left = list.length;
				out.stopped = { code: e.code, message: e.message };
				return out;
			}
			if (rec === 'resync' && !resealed) {
				// The queue goes again on the shop's head. A printed ticket keeps its bytes and number and
				// goes first (MOBILE_POS_PLAN.md, printed tickets); the others are sealed again after it.
				resealed = true;
				const head = chainOf(e.details);
				if (head) out.head = head;
				await deps.queue.save(relinked(await deps.queue.list()));
				continue;
			}
			if (e.code === 'set_aside') {
				// A printed ticket whose number another ticket holds: the shop keeps it for its back office.
				await deps.queue.save((await deps.queue.list()).slice(1));
				out.stuck.push({ ticket: t, code: e.code, message: e.message, at: (deps.now ?? Date.now)(), reported: true });
				continue;
			}
			await deps.queue.save((await deps.queue.list()).slice(1));
			if (isLive) {
				const q = (e.details as { quote?: PosQuote | PosRefundQuote } | null)?.quote;
				out.live = rec === 'requote' && q ? { kind: 'requote', quote: q } : { kind: 'refused', code: e.code, message: e.message, details: e.details };
				// What follows was sealed after it, on a link that is gone now.
				const rest = await deps.queue.list();
				if (rest.length) { resealed = false; out.head = null; await deps.queue.save(relinked(rest)); }
				continue;
			}
			const s: StuckTicket = { ticket: t, code: e.code, message: e.message, at: (deps.now ?? Date.now)() };
			await deps.queue.addStuck(s);
			out.stuck.push(s);
		}
	}
}

// A queue whose links moved: printed tickets first, as they are; the others marked to be sealed again
// when their turn comes, on the head the shop has then.
export function relinked(list: SealedSale[]): SealedSale[] {
	return [
		...list.filter((k) => k.printed),
		...list.filter((k) => !k.printed).map((k) => ({ ...k, reseal: true })),
	];
}

// Reports the tickets set aside on this till to the shop, which lists them for its back office, then
// lets them go. False when the shop could not be reached: they stay, and go next time.
export async function reportStuck(queue: TicketQueue, abandon: (body: { tickets: { payload: string; signature: string; code?: string }[]; reason: string; forget: boolean }) => Promise<unknown>): Promise<boolean> {
	const list = await queue.stuck();
	if (!list.length) return true;
	try {
		await abandon({ tickets: list.map((s) => ({ payload: s.ticket.payload, signature: s.ticket.signature, code: s.code })), reason: 'set_aside', forget: false });
	} catch {
		return false;
	}
	// Set aside while the report was on its way: kept for the next one.
	const now = await queue.stuck();
	await queue.clearStuck();
	for (const s of now.filter((x) => !list.some((y) => y.ticket.hash === x.ticket.hash))) await queue.addStuck(s);
	return true;
}

// Seal a new ticket after anything queued and send the queue. A ticket the shop could not be
// reached for stays queued: the sale is made, the queue sends it later.
export async function submitTicket(deps: SaleDeps, session: PosSession, head: PosChainHead, draft: TicketDraft): Promise<SaleOutcome> {
	const { ticket } = await enqueue(deps, session, head, draft);
	const res = await flushQueue(deps, session, ticket.hash);
	if (res.live) return res.live;
	const kept = (await deps.queue.list()).find((k) => k.sequence === ticket.sequence) ?? ticket;
	return { kind: 'queued', ticket: kept, head: await chainHead(deps.queue, session, res.head ?? head) };
}

export function submitSale(deps: SaleDeps, session: PosSession, head: PosChainHead, quote: PosQuote, s: Settlement, offline = false): Promise<SaleOutcome> {
	return submitTicket(deps, session, head, { kind: 'sale', quote, settlement: s, offline });
}

// The tickets sealed and not yet answered for, oldest first, kept per shop so a reload loses none.
export interface TicketQueue {
	list(): Promise<SealedSale[]>;
	save(list: SealedSale[]): Promise<void>;
	stuck(): Promise<StuckTicket[]>;
	addStuck(s: StuckTicket): Promise<void>;
	clearStuck(): Promise<void>;
}

export function ticketQueue(kv: KeyValueStore, storeId: string): TicketQueue {
	const key = `pos.queue.${storeId}`;
	const old = `pos.pending.${storeId}`;
	const stuckKey = `pos.stuck.${storeId}`;
	const read = async <T>(k: string): Promise<T | null> => {
		const raw = await kv.get(k);
		if (!raw) return null;
		try { return JSON.parse(raw) as T; } catch { return null; }
	};
	return {
		async list() {
			const list = (await read<SealedSale[]>(key)) ?? [];
			// The one ticket an app from before the queue kept.
			const waiting = await read<SealedSale>(old);
			if (waiting) {
				const merged = list.some((t) => t.hash === waiting.hash) ? list : [{ ...waiting, sent: true }, ...list];
				await kv.set(key, JSON.stringify(merged));
				await kv.remove(old);
				return merged;
			}
			return list;
		},
		save: (list) => (list.length ? kv.set(key, JSON.stringify(list)) : kv.remove(key)),
		stuck: async () => (await read<StuckTicket[]>(stuckKey)) ?? [],
		async addStuck(s) {
			const list = (await read<StuckTicket[]>(stuckKey)) ?? [];
			await kv.set(stuckKey, JSON.stringify([...list, s]));
		},
		clearStuck: () => kv.remove(stuckKey),
	};
}
