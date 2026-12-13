// Training mode (MOBILE_POS_PLAN.md, fiscal follow-ups): practice tickets signed on a chain of their
// own, sent online only, never queued, never a sale.
import { ApiError } from './api';
import { trainingPayload } from './pos';
import type { PosChainHead, PosQuote, PosSaleResult, PosSession, Settlement } from './pos';
import type { PosReceipt, PosShopIdentity } from './pos-receipt';

export interface PosTrainingResult extends PosSaleResult { training: true }

export interface TrainingDeps {
	send: (body: { payload: string; signature: string }) => Promise<PosTrainingResult>;
	seal: (payload: Record<string, unknown>, previousHash: string) => Promise<{ payload: string; signature: string; hash: string }>;
	now?: () => number;
}

export interface TrainingTicket { payload: string; signature: string; hash: string; previous: string; result: PosTrainingResult }

export type TrainingOutcome =
	| { kind: 'done'; ticket: TrainingTicket; head: PosChainHead }
	| { kind: 'requote'; quote: PosQuote }
	| { kind: 'refused'; code: string; message: string; details?: unknown };

function chainOf(details: unknown): PosChainHead | null {
	const c = (details as { chain?: PosChainHead } | null)?.chain;
	return c && typeof c.last_hash === 'string' && typeof c.next_sequence === 'number' ? c : null;
}

// Seal and send one training ticket; a moved training chain is taken from the answer and sealed again once.
export async function submitTraining(deps: TrainingDeps, session: PosSession, head: PosChainHead, quote: PosQuote, s: Settlement): Promise<TrainingOutcome> {
	let h = head;
	for (let attempt = 0; ; attempt++) {
		const ctx = { session, sequence: h.next_sequence, createdAt: (deps.now ?? Date.now)() };
		const sealed = await deps.seal(trainingPayload(ctx, quote, s), h.last_hash);
		try {
			const result = await deps.send({ payload: sealed.payload, signature: sealed.signature });
			const next = { last_sequence: result.sequence, last_number: result.number, last_hash: result.hash, next_sequence: result.sequence + 1 };
			return { kind: 'done', ticket: { ...sealed, previous: h.last_hash, result }, head: next };
		} catch (e) {
			if (!(e instanceof ApiError)) return { kind: 'refused', code: 'network', message: String(e) };
			const moved = chainOf(e.details);
			if (attempt === 0 && moved && ['chain_gap', 'chain_break', 'sequence_conflict'].includes(e.code)) { h = moved; continue; }
			const q = (e.details as { quote?: PosQuote } | null)?.quote;
			if (e.code === 'total_mismatch' && q) return { kind: 'requote', quote: q };
			return { kind: 'refused', code: e.code, message: e.message, details: e.details };
		}
	}
}

// A training ticket printed by the till: marked training on the paper, never sent to a customer.
export function trainingReceipt(t: TrainingTicket, session: Pick<PosSession, 'register' | 'operator'>, shop: PosShopIdentity): PosReceipt {
	let p: { signing?: unknown } = {};
	try { p = JSON.parse(t.payload) as typeof p; } catch { /* left blank */ }
	return {
		number: t.result.number,
		type: 'training',
		copy: 1,
		duplicate: false,
		payload: t.payload,
		hash: t.hash,
		previous_hash: t.previous,
		signature: t.signature,
		signing: typeof p.signing === 'string' ? p.signing : '',
		received: t.result.received,
		order_number: '',
		invoice_number: '',
		register: { name: session.register.name, code: session.register.code },
		operator: { id: session.operator.id, name: session.operator.name },
		shop,
		fiscal: t.result.fiscal ?? null,
	};
}
