// Sending one ticket, a sale or a refund: seal it on the chain, send it, and handle what the shop
// answers. Online only. A sealed ticket is kept until the shop has answered for it, so a lost answer
// is settled by sending the very same bytes again (the shop answers a replay), never by sealing a
// second ticket.

import { ApiError } from './api';
import type { KeyValueStore } from './storage';
import { recoveryOf, refundPayload, ticketPayload } from './pos';
import type { PosChainHead, PosQuote, PosRefundQuote, PosRefundResult, PosSaleResult, PosSession, Settlement } from './pos';

// What a ticket is made from, before it has a number.
export type TicketDraft =
	| { kind: 'sale'; quote: PosQuote; settlement: Settlement }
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
}

export interface SaleDeps {
	send: (body: { payload: string; signature: string }, kind: 'sale' | 'refund') => Promise<PosSaleResult | PosRefundResult>;
	// The chain head as the shop has it now.
	head: () => Promise<PosChainHead>;
	seal: (payload: Record<string, unknown>, previousHash: string) => Promise<{ payload: string; signature: string; hash: string }>;
	pending: PendingStore;
	now?: () => number;
}

export type SaleOutcome =
	| { kind: 'done'; result: PosSaleResult | PosRefundResult; head: PosChainHead }
	| { kind: 'requote'; quote: PosQuote | PosRefundQuote }
	| { kind: 'refused'; code: string; message: string; details?: unknown }
	// Nothing is known: the same ticket is kept and goes again on the next try.
	| { kind: 'retry'; code: string; message: string };

export function nextHead(r: PosSaleResult): PosChainHead {
	return { last_sequence: r.sequence, last_number: r.number, last_hash: r.hash, next_sequence: r.sequence + 1 };
}

// The draft a kept ticket was sealed from, so it can be sealed again on a moved chain.
export function draftOf(t: SealedSale): TicketDraft {
	if (t.kind === 'refund') return { kind: 'refund', quote: t.quote as PosRefundQuote, settlement: t.settlement, restock: t.restock ?? true, reason: t.reason ?? '' };
	return { kind: 'sale', quote: t.quote as PosQuote, settlement: t.settlement };
}

function chainOf(details: unknown): PosChainHead | null {
	const c = (details as { chain?: PosChainHead } | null)?.chain;
	return c && typeof c.last_hash === 'string' && typeof c.next_sequence === 'number' ? c : null;
}

async function seal(deps: SaleDeps, session: PosSession, head: PosChainHead, draft: TicketDraft): Promise<SealedSale> {
	const ctx = { session, sequence: head.next_sequence, createdAt: (deps.now ?? Date.now)() };
	const payload = draft.kind === 'refund'
		? refundPayload(ctx, draft.quote, draft.settlement, draft.restock, draft.reason)
		: ticketPayload(ctx, draft.quote, draft.settlement);
	const sealed = await deps.seal(payload, head.last_hash);
	const out: SealedSale = { ...sealed, kind: draft.kind, sequence: head.next_sequence, quote: draft.quote, settlement: draft.settlement };
	if (draft.kind === 'refund') { out.restock = draft.restock; out.reason = draft.reason; }
	return out;
}

// Send a new ticket, or the one still waiting for an answer when there is one: a till has one
// chain, so a waiting ticket always goes first, whatever was asked for.
export async function submitTicket(deps: SaleDeps, session: PosSession, head: PosChainHead, draft: TicketDraft): Promise<SaleOutcome> {
	let ticket = await deps.pending.get();
	if (!ticket) {
		ticket = await seal(deps, session, head, draft);
		await deps.pending.set(ticket);
	}
	// One resync at most: the second refusal of the chain is not ours to fix.
	for (let attempt = 0; ; attempt++) {
		try {
			const result = await deps.send({ payload: ticket.payload, signature: ticket.signature }, ticket.kind ?? 'sale');
			await deps.pending.clear();
			return { kind: 'done', result, head: nextHead(result) };
		} catch (e) {
			if (!(e instanceof ApiError)) throw e;
			const rec = recoveryOf(e.code, e.status);
			if (rec === 'retry') return { kind: 'retry', code: e.code, message: e.message };
			// The shop has refused this ticket for good: it is not waiting for an answer any more.
			await deps.pending.clear();
			if (rec === 'resync' && attempt === 0) {
				const fresh = chainOf(e.details) ?? await deps.head();
				ticket = await seal(deps, session, fresh, draftOf(ticket));
				await deps.pending.set(ticket);
				continue;
			}
			if (rec === 'requote') {
				const q = (e.details as { quote?: PosQuote | PosRefundQuote } | null)?.quote;
				if (q) return { kind: 'requote', quote: q };
			}
			return { kind: 'refused', code: e.code, message: e.message, details: e.details };
		}
	}
}

export function submitSale(deps: SaleDeps, session: PosSession, head: PosChainHead, quote: PosQuote, s: Settlement): Promise<SaleOutcome> {
	return submitTicket(deps, session, head, { kind: 'sale', quote, settlement: s });
}

// The ticket sealed and not yet answered for, kept per shop so a reload does not lose it.
export interface PendingStore {
	get(): Promise<SealedSale | null>;
	set(s: SealedSale): Promise<void>;
	clear(): Promise<void>;
}

export function pendingStore(kv: KeyValueStore, storeId: string): PendingStore {
	const key = `pos.pending.${storeId}`;
	return {
		async get() {
			const raw = await kv.get(key);
			if (!raw) return null;
			try { return JSON.parse(raw) as SealedSale; } catch { return null; }
		},
		set: (s) => kv.set(key, JSON.stringify(s)),
		clear: () => kv.remove(key),
	};
}
