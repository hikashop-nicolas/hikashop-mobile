// Receipts, X and Z reports, and the guard that keeps unpairing from losing signed tickets
// (MOBILE_POS_PLAN.md, step 8).
import { ApiError } from './api';
import type { SealedSale, StuckTicket, TicketQueue, FlushResult } from './pos-sale';
import type { PosClockSummary, PosSession, PosTender } from './pos';
import type { PosFiscal } from './pos-fiscal';

export interface PosShopIdentity {
	name: string;
	address: string[];
}

// A ticket as the shop prints it, or as the till prints a sale the shop has not seen yet.
export interface PosReceipt {
	number: string;
	type: 'sale' | 'refund' | 'training';
	// 1 for the original; more is a duplicate.
	copy: number;
	duplicate: boolean;
	payload: string;
	hash: string;
	previous_hash: string;
	signature: string;
	signing: string;
	received: number;
	order_number: string;
	invoice_number: string;
	register: { name: string; code: string };
	operator: { id: number; name: string };
	shop: PosShopIdentity;
	// Printed by the till from its own copy: the shop has not recorded it yet.
	local?: boolean;
	// Integrated card payments or refunds of the ticket, as the card receipt prints them.
	cards?: PosReceiptCard[];
	// The fiscal signing service's evidence (fiskaltrust...), and what a ticket printed before the
	// shop had it says instead.
	fiscal?: PosFiscal | null;
	fiscal_offline?: string;
}

export interface PosReceiptCard { kind: 'payment' | 'refund'; provider: string; id: string; amount: string; brand: string; last4: string; auth: string; entry: string; application: string; aid: string; account_type?: string }

// The card a card_terminal tender was paid with, from the receipt's card list.
export function cardOfTender(r: Pick<PosReceipt, 'cards'>, tender: PosTender): PosReceiptCard | null {
	if (tender.type !== 'card_terminal') return null;
	const id = tender.refund_id ?? tender.payment_id;
	return r.cards?.find((c) => c.id === id) ?? null;
}

export interface ReceiptLine { name: string; quantity: number; unit_price: string; total: string; detail?: string; of?: string }
export interface ReceiptTax { name: string; rate: string; base: string; amount: string }

// What a receipt says, read from its signed text.
export interface ReceiptBody {
	created: number;
	lines: ReceiptLine[];
	taxes: ReceiptTax[];
	tenders: PosTender[];
	total: string;
	discount: string;
	coupon: string;
	rounding: string;
	currency: string;
	original: string;
	offline: boolean;
	// a tip (outside the total) and a share of a table's bill, when the ticket has them
	tips: { type: string; amount: string }[];
	share: { bill: string; before: string } | null;
}

export function receiptBody(r: PosReceipt): ReceiptBody {
	let p: Record<string, unknown> = {};
	try { p = JSON.parse(r.payload) as Record<string, unknown>; } catch { /* an unreadable ticket prints its header alone */ }
	const str = (v: unknown, d = '') => (typeof v === 'string' ? v : d);
	const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
	return {
		created: typeof p.created_at === 'number' ? p.created_at : r.received * 1000,
		lines: arr<Record<string, unknown>>(p.lines).map((l) => ({ name: str(l.name), quantity: Number(l.quantity) || 0, unit_price: str(l.unit_price, '0'), total: str(l.total, '0'), ...(str(l.detail) ? { detail: str(l.detail) } : {}), ...(str(l.of) ? { of: str(l.of) } : {}) })),
		taxes: arr<Record<string, unknown>>(p.taxes).map((t) => ({ name: str(t.name), rate: str(t.rate, '0'), base: str(t.base, '0'), amount: str(t.amount, '0') })),
		tenders: arr<PosTender>(p.tenders),
		total: str(p.total, '0'),
		discount: str(p.discount, '0'),
		coupon: str(p.coupon),
		rounding: str(p.rounding, '0'),
		currency: str(p.currency),
		original: str(p.original),
		offline: p.offline === true,
		tips: arr<Record<string, unknown>>(p.tips).map((x) => ({ type: str(x.type), amount: str(x.amount, '0') })),
		share: p.share && typeof p.share === 'object' ? { bill: str((p.share as Record<string, unknown>).bill, '0'), before: str((p.share as Record<string, unknown>).before, '0') } : null,
	};
}

// A tax rate as people read it: "0.2" is 20 %.
export function ratePercent(rate: string): string {
	const n = Math.round(Number(rate) * 100000) / 1000;
	return `${Number.isFinite(n) ? String(n) : '0'} %`;
}

// The original receipt of a ticket still on the till: the shop journals the print when the ticket
// reaches it (sent with printed: true).
export function localReceipt(t: SealedSale, session: Pick<PosSession, 'register' | 'operator'>, shop: PosShopIdentity): PosReceipt {
	let p: { number?: unknown; previous_hash?: unknown; signing?: unknown } = {};
	try { p = JSON.parse(t.payload) as typeof p; } catch { /* left blank */ }
	return {
		number: typeof p.number === 'string' ? p.number : '',
		type: t.kind ?? 'sale',
		copy: 1,
		duplicate: false,
		payload: t.payload,
		hash: t.hash,
		previous_hash: typeof p.previous_hash === 'string' ? p.previous_hash : '',
		signature: t.signature,
		signing: typeof p.signing === 'string' ? p.signing : '',
		received: Math.floor((t.created ?? Date.now()) / 1000),
		order_number: '',
		invoice_number: '',
		register: { name: session.register.name, code: session.register.code },
		operator: { id: session.operator.id, name: session.operator.name },
		shop,
		local: true,
		...(session.register.fiscal?.offline_mention ? { fiscal_offline: session.register.fiscal.offline_mention } : {}),
	};
}

// Marks a queued ticket as printed on the till, so its first print is journalled when it is sent.
export async function markPrinted(queue: TicketQueue, hash: string): Promise<boolean> {
	const list = await queue.list();
	const i = list.findIndex((t) => t.hash === hash);
	if (i < 0) return false;
	list[i] = { ...list[i], printed: true };
	await queue.save(list);
	return true;
}

// ---- reports ----

export interface PosAmountCount { count: number; total: string; tax?: string }

export interface PosReportTotals {
	tickets: number;
	sales: PosAmountCount;
	refunds: PosAmountCount;
	total: string;
	tax: string;
	net: string;
	discount: string;
	rounding: string;
	untaxed: string;
	taxes: { name: string; rate: string; base: string; tax: string; total: string }[];
	tenders: { type: string; count: number; amount: string }[];
	ranges: { register: string; first: string; last: string; count: number; gaps: number; head: string }[];
	flags: { offline: number; queued: number; price_difference: number; no_order: number };
	movements: { count: number; in: string; out: string; drop: string };
	cancellations: { count: number; total: string };
	// tips: paid with the tenders above, not sales (shops from round 3 on)
	tips?: { count: number; total: string; tenders: { type: string; amount: string }[] };
}

export interface PosSessionReport {
	v: number;
	kind: 'x' | 'z';
	session: number;
	register: { id: number; name: string; code: string };
	operator: { id: number; name: string };
	device: number;
	currency: string;
	opened: number;
	closed: number;
	cash: { float: string; taken: string; refunded: string; in: string; out: string; drop: string; expected: string; counted: string | null; difference: string | null };
	totals: PosReportTotals;
	perpetual: { total: string; tax: string; sales: string; refunds: string };
	// Sealed reports only.
	created?: number;
	late?: boolean;
	fiscal?: string;
}

export interface PosReport {
	kind: 'x' | 'z';
	report: PosSessionReport;
	hash: string;
	previous_hash: string;
	closure_id: number;
	// Beside the sealed report, never in it: training tickets and clock problems of the session.
	training?: { count: number; total: string; switched_on: number };
	clock?: PosClockSummary;
	// card payments started and not kept: declined, cancelled, given back, failed
	cards?: { declined: number; cancelled: number; voided: number; failed: number } | null;
}

// ---- unpairing (carry-over of step 7) ----

export interface UnsentTickets {
	queued: SealedSale[];
	stuck: StuckTicket[];
}

export function unsentCount(u: UnsentTickets): number {
	return u.queued.length + u.stuck.length;
}

export async function unsentOf(queue: TicketQueue): Promise<UnsentTickets> {
	return { queued: await queue.list(), stuck: await queue.stuck() };
}

export interface UnpairDeps {
	queue: TicketQueue;
	// Sends the queue; null when this till cannot (no session or no shop key kept).
	flush: (() => Promise<FlushResult>) | null;
	abandon: (body: AbandonBody) => Promise<{ recorded: number; already: number; kept: number }>;
}

export interface AbandonBody {
	tickets: { payload: string; signature: string; code?: string }[];
	reason: string;
	forget: boolean;
}

// Tries to send what waits, then says whether anything signed is still only on this device.
export async function tryUnpair(deps: UnpairDeps): Promise<{ ok: boolean; unsent: UnsentTickets; stopped?: string }> {
	let stopped: string | undefined;
	let u = await unsentOf(deps.queue);
	if (u.queued.length && deps.flush) {
		try {
			const res = await deps.flush();
			stopped = res.stopped?.code;
		} catch (e) {
			stopped = e instanceof ApiError ? e.code : 'network';
		}
		u = await unsentOf(deps.queue);
	}
	return { ok: unsentCount(u) === 0, unsent: u, stopped };
}

export function abandonBody(u: UnsentTickets, reason: string): AbandonBody {
	return {
		tickets: [
			...u.queued.map((t) => ({ payload: t.payload, signature: t.signature, code: 'unsent' })),
			...u.stuck.map((s) => ({ payload: s.ticket.payload, signature: s.ticket.signature, code: s.code })),
		],
		reason,
		forget: true,
	};
}

// The shop journals the tickets this till gives up on. False when it cannot be reached: the
// caller keeps a file copy instead.
export async function journalAbandon(deps: UnpairDeps, u: UnsentTickets, reason: string): Promise<boolean> {
	try {
		await deps.abandon(abandonBody(u, reason));
		return true;
	} catch {
		return false;
	}
}

// A copy of what this till never sent, for the back office, as a file the merchant keeps.
export function unsentExport(u: UnsentTickets, store: { name: string; baseUrl: string }, now = Date.now()): string {
	return JSON.stringify({
		kind: 'hikashop-pos-unsent',
		v: 1,
		shop: store.name,
		url: store.baseUrl,
		exported: new Date(now).toISOString(),
		tickets: abandonBody(u, '').tickets,
	}, null, 2);
}
