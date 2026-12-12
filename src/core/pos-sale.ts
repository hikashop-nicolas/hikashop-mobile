// Sending one sale: seal it on the chain, send it, and handle what the shop answers. Online only.
// A sealed ticket is kept until the shop has answered for it, so a lost answer is settled by sending
// the very same bytes again (the shop answers a replay), never by sealing a second ticket.

import { ApiError } from './api';
import type { KeyValueStore } from './storage';
import { recoveryOf, ticketPayload } from './pos';
import type { PosChainHead, PosQuote, PosSaleResult, PosSession, Settlement } from './pos';

export interface SealedSale {
	payload: string;
	signature: string;
	hash: string;
	sequence: number;
	quote: PosQuote;
	settlement: Settlement;
}

export interface SaleDeps {
	send: (body: { payload: string; signature: string }) => Promise<PosSaleResult>;
	// The chain head as the shop has it now.
	head: () => Promise<PosChainHead>;
	seal: (payload: Record<string, unknown>, previousHash: string) => Promise<{ payload: string; signature: string; hash: string }>;
	pending: PendingStore;
	now?: () => number;
}

export type SaleOutcome =
	| { kind: 'done'; result: PosSaleResult; head: PosChainHead }
	| { kind: 'requote'; quote: PosQuote }
	| { kind: 'refused'; code: string; message: string; details?: unknown }
	// Nothing is known: the same ticket is kept and goes again on the next try.
	| { kind: 'retry'; code: string; message: string };

export function nextHead(r: PosSaleResult): PosChainHead {
	return { last_sequence: r.sequence, last_number: r.number, last_hash: r.hash, next_sequence: r.sequence + 1 };
}

function chainOf(details: unknown): PosChainHead | null {
	const c = (details as { chain?: PosChainHead } | null)?.chain;
	return c && typeof c.last_hash === 'string' && typeof c.next_sequence === 'number' ? c : null;
}

async function seal(deps: SaleDeps, session: PosSession, head: PosChainHead, quote: PosQuote, s: Settlement): Promise<SealedSale> {
	const payload = ticketPayload({ session, sequence: head.next_sequence, createdAt: (deps.now ?? Date.now)() }, quote, s);
	const sealed = await deps.seal(payload, head.last_hash);
	return { ...sealed, sequence: head.next_sequence, quote, settlement: s };
}

// Send a new sale, or the one still waiting for an answer when there is one.
export async function submitSale(deps: SaleDeps, session: PosSession, head: PosChainHead, quote: PosQuote, s: Settlement): Promise<SaleOutcome> {
	let ticket = await deps.pending.get();
	if (!ticket) {
		ticket = await seal(deps, session, head, quote, s);
		await deps.pending.set(ticket);
	}
	// One resync at most: the second refusal of the chain is not ours to fix.
	for (let attempt = 0; ; attempt++) {
		try {
			const result = await deps.send({ payload: ticket.payload, signature: ticket.signature });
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
				ticket = await seal(deps, session, fresh, ticket.quote, ticket.settlement);
				await deps.pending.set(ticket);
				continue;
			}
			if (rec === 'requote') {
				const q = (e.details as { quote?: PosQuote } | null)?.quote;
				if (q) return { kind: 'requote', quote: q };
			}
			return { kind: 'refused', code: e.code, message: e.message, details: e.details };
		}
	}
}

// The sale sealed and not yet answered for, kept per shop so a reload does not lose it.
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
