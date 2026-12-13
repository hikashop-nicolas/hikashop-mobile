// The till's logic, with no React: amounts, cash rounding, tenders, the ticket payload and what to
// do with each refusal of the shop (MOBILE_POS_PLAN.md, step 5). Online only.
import type { PosFiscal, PosRegisterFiscal } from './pos-fiscal';

// online: paid by a guest from the table's page (a HikaShop order), never picked at the till
export type TenderType = 'cash' | 'card_external' | 'meal_voucher' | 'cheque' | 'online' | 'card_terminal';
export const TENDER_TYPES: TenderType[] = ['cash', 'card_external', 'meal_voucher', 'cheque'];

export interface PosChainHead {
	last_sequence: number;
	last_number: string;
	last_hash: string;
	next_sequence: number;
}

export interface PosRegister {
	id: number;
	name: string;
	code: string;
	open_session: { id: number; operator: { id: number; name: string }; opened: number; this_device: boolean } | null;
	last_ticket: { sequence: number; number: string } | null;
}

export interface PosOperator {
	id: number;
	name: string;
	locked: boolean;
}

export interface PosSession {
	id: number;
	status: 'open' | 'closed';
	// fiscal: who signs this register's receipts (fiskaltrust...), where the shop has one
	register: { id: number; name: string; code: string; fiscal?: PosRegisterFiscal | null };
	operator: { id: number; name: string };
	device_id: number;
	opened: number;
	closed: number;
	server_time: number;
	currency: string;
	opening_float: string;
	clock_drift: number;
	catalog_hash: string;
	// Open sessions only.
	chain?: PosChainHead;
	expected_cash?: string;
	sales?: { count: number; total: string };
	// Open sessions only, from step 6: refunds, cash moved outside sales, and cash taken and given back.
	refunds?: { count: number; total: string };
	movements?: { count: number; in: string; out: string };
	cash?: { taken: string; refunded: string };
	// Closed sessions only.
	counted_cash?: string;
	difference?: string;
	warnings?: { code: string; message: string; drift?: number }[];
	// Training mode (fiscal follow-ups): its own chain, never a sale.
	training?: PosTrainingState;
	// Clock problems journalled for the session, counted by kind.
	clock?: PosClockSummary;
}

export interface PosTrainingState {
	on: boolean;
	allowed: boolean;
	offline: boolean;
	tables: string;
	label: string;
	// The training chain head of the register, open sessions only.
	chain?: PosChainHead;
	count: number;
	total: string;
	switched_on: number;
}

export interface PosClockSummary { clock_order: number; clock_back: number; clock_drift: number; clock_jump: number }

export function clockProblems(c?: PosClockSummary | null): number {
	return c ? c.clock_order + c.clock_back + c.clock_drift + c.clock_jump : 0;
}

export interface PosLineTax {
	name: string;
	base: string;
	amount: string;
}

export interface PosQuoteLine {
	product: number;
	quantity: number;
	name: string;
	unit_price: string;
	total: string;
	// The line's own share of each rate (shops from step 7 on), which a refund of the line gives back.
	taxes?: PosLineTax[];
	// A dish's choices (HikaShop item custom fields), and the same in words, as the receipt shows them.
	fields?: Record<string, string>;
	detail?: string;
	// A share of a table's bill: what is left of the dish this line is a part of.
	of?: string;
}

// A line as it is signed: its taxes only when the shop sent them, its choices only when it has some.
export function signedLine(l: PosQuoteLine): Record<string, unknown> {
	const out: Record<string, unknown> = { product: l.product, quantity: l.quantity, name: l.name, unit_price: l.unit_price, total: l.total };
	if (l.taxes) out.taxes = l.taxes.map((t) => ({ name: t.name, base: t.base, amount: t.amount }));
	if (l.fields && Object.keys(l.fields).length) {
		out.fields = sortedFields(l.fields);
		out.detail = l.detail ?? '';
	}
	if (l.of !== undefined) out.of = l.of;
	return out;
}

export interface PosQuote {
	currency: string;
	customer: number;
	coupon: string;
	lines: PosQuoteLine[];
	discount: string;
	taxes: { name: string; rate: string; base: string; amount: string }[];
	tax: string;
	total: string;
	cash_increment: string;
	// A share of a table's bill (signed): the bill's total and what was paid of it before.
	share?: { bill: string; before: string };
	share_left?: string;
	share_complete?: boolean;
}

// A tip on a ticket: kept out of the total and its VAT, paid with the tenders of its type.
export interface PosTip { type: TenderType; amount: string }

export interface PosTender {
	type: TenderType;
	amount: string;
	given?: string;
	reference?: string;
	// card_terminal: the provider and its payment (a refund adds the refund the provider made)
	provider?: string;
	payment_id?: string;
	refund_id?: string;
}

export interface PosSaleResult {
	id: number;
	number: string;
	sequence: number;
	hash: string;
	order_id: number;
	order_number: string;
	total: string;
	change: string;
	received: number;
	verifier: string;
	replay: boolean;
	// the fiscal signing service's answer, where the register has one
	fiscal?: PosFiscal | null;
}

// ---- refunds and cash movements (step 6) ----

export interface PosTicketSummary {
	id: number;
	number: string;
	type: 'sale' | 'refund';
	// Milliseconds on the till that made it; received is seconds on the shop.
	created: number;
	received: number;
	total: string;
	items: number;
	// The sale a refund pays back.
	original: string;
}

export interface PosTicketLine {
	product: number;
	quantity: number;
	name: string;
	unit_price: string;
	total: string;
	refunded: number;
	refundable: number;
	detail?: string;
}

export interface PosTicketDetail extends PosTicketSummary {
	currency: string;
	hash: string;
	order_id: number;
	order_number: string;
	customer: number;
	tax: string;
	tenders: { type: TenderType; amount: string; provider?: string; payment_id?: string; card?: { left: string; brand: string; last4: string } }[];
	lines: PosTicketLine[];
	refunds: { number: string; total: string; received: number }[];
	refunded_total: string;
	refundable: boolean;
	// a share of a table's bill (no restock), and the tips it carried (never refunded)
	share?: boolean;
	tips?: PosTip[];
	fiscal?: PosFiscal | null;
}

export interface PosRefundQuote {
	currency: string;
	original: string;
	original_hash: string;
	lines: PosQuoteLine[];
	taxes: { name: string; rate: string; base: string; amount: string }[];
	tax: string;
	total: string;
	// The refund gives back what was left of the sale.
	complete: boolean;
	cash_increment: string;
}

export interface PosRefundResult extends PosSaleResult {
	type: 'refund';
	original: string;
}

export type MovementType = 'in' | 'out' | 'drop';
export const MOVEMENT_TYPES: MovementType[] = ['in', 'out', 'drop'];

export interface PosMovement {
	id: number;
	type: MovementType;
	amount: string;
	reason: string;
	operator: { id: number; name: string };
	created: number;
	replay: boolean;
	expected_cash?: string;
}

// Product id => quantity to give back, as POST /pos/refunds/quote takes it; lines at 0 are left out.
export function refundRequest(original: string, picked: Record<number, number>): { original: string; lines: { product: number; quantity: number }[] } {
	return {
		original,
		lines: Object.entries(picked).filter(([, q]) => q > 0).map(([p, q]) => ({ product: Number(p), quantity: q })),
	};
}

// Whether a refund quote is for exactly these quantities.
export function refundQuoteMatches(q: PosRefundQuote, original: string, picked: Record<number, number>): boolean {
	const want = refundRequest(original, picked).lines;
	if (q.original !== original || q.lines.length !== want.length) return false;
	return want.every((w) => q.lines.some((l) => l.product === w.product && l.quantity === w.quantity));
}

// A refund is given back in one way. Cash is rounded to the coin like a sale; nothing is handed over.
export function refundSettlement(total: number, increment: number, type: TenderType, reference = '', card?: { provider: string; payment_id: string; refund_id: string }): Settlement {
	const amount = type === 'cash' && increment > 0 ? roundUnits(total, increment) : total;
	const tender: PosTender = { type, amount: fromUnits(amount) };
	if (type === 'card_terminal' && card) Object.assign(tender, card);
	else if (type !== 'cash' && reference.trim()) tender.reference = reference.trim().slice(0, 64);
	return { rounding: amount - total, remaining: 0, change: 0, complete: amount > 0, overpaid: false, tenders: [tender] };
}

// The ticket a refund is, from the shop's refund quote.
export function refundPayload(ctx: TicketContext, quote: PosRefundQuote, s: Settlement, restock: boolean, reason: string): Record<string, unknown> {
	const code = ctx.session.register.code;
	const out: Record<string, unknown> = {
		v: 1,
		type: 'refund',
		register: code,
		sequence: ctx.sequence,
		number: `${code}-${ctx.sequence}`,
		session: ctx.session.id,
		operator: ctx.session.operator.id,
		device: ctx.session.device_id,
		created_at: ctx.createdAt,
		currency: quote.currency,
		original: quote.original,
		original_hash: quote.original_hash,
		lines: quote.lines.map(signedLine),
		taxes: quote.taxes.map((t) => ({ name: t.name, rate: t.rate, base: t.base, amount: t.amount })),
		tax: quote.tax,
		total: quote.total,
		tenders: s.tenders,
		rounding: fromUnits(s.rounding),
		restock,
	};
	if (reason.trim()) out.reason = reason.trim().slice(0, 255);
	return out;
}

// What a ticket number typed or scanned looks like to the shop: "e2e-12" is E2E-12.
export function normalizeTicketNumber(text: string): string | null {
	const s = text.trim().toUpperCase().replace(/\s+/g, '');
	return /^[A-Z0-9]{1,8}-\d{1,10}$/.test(s) ? s : null;
}

export interface PosDenomination {
	value: string;
	count: number;
}

// ---- amounts ----
// The shop writes amounts as decimal strings with 5 decimals; the till counts in those units.

const UNIT = 100000;

export function toUnits(amount: string | number): number {
	const s = typeof amount === 'number' ? amount.toFixed(5) : String(amount).trim();
	const m = /^(-)?(\d+)(?:\.(\d{1,5}))?$/.exec(s);
	if (!m) return NaN;
	const units = Number(m[2]) * UNIT + Number((m[3] ?? '').padEnd(5, '0'));
	return m[1] ? -units : units;
}

export function fromUnits(units: number): string {
	const neg = units < 0;
	const abs = Math.abs(Math.round(units));
	const out = `${Math.floor(abs / UNIT)}.${String(abs % UNIT).padStart(5, '0')}`;
	return neg && abs > 0 ? `-${out}` : out;
}

export function unitsToNumber(units: number): number {
	return units / UNIT;
}

// What an operator typed ("12,5", "12.50", "12"), in units; null when it is not an amount.
export function parseAmount(text: string, decimals = 2): number | null {
	const s = text.trim().replace(/\s/g, '').replace(',', '.');
	if (!/^\d{0,12}(\.\d*)?$/.test(s) || s === '' || s === '.') return null;
	const [int, frac = ''] = s.split('.');
	if (frac.length > decimals) return null;
	return Number(int || '0') * UNIT + Number(frac.padEnd(5, '0'));
}

// Half away from zero to a multiple of step, as the shop rounds.
export function roundUnits(units: number, step: number): number {
	if (step <= 1) return units;
	const sign = units < 0 ? -1 : 1;
	const abs = Math.abs(units);
	let r = Math.floor(abs / step) * step;
	if ((abs - r) * 2 >= step) r += step;
	return sign * r;
}

// ---- the basket ----

export interface BasketLine {
	product: number;
	quantity: number;
	// What the operator picked, shown until the shop's quote names it.
	label: string;
	code?: string;
	// a dish's choices (from a table's rounds): the line is that product with these values
	fields?: Record<string, string>;
	detail?: string;
}

export interface Basket {
	lines: BasketLine[];
	coupon: string;
	customer: { id: number; name: string } | null;
	// a table's bill this basket pays (ordering at the table): sent with the sale, outside the ticket
	tab?: BasketTab | null;
}

// What of a table's bill a sale pays: all of it, dishes picked (items), or an amount of the rest (share).
export type ShareWant = { all: true } | { parts: number } | { amount: string };
export interface BasketTab {
	id: number;
	rounds: number[];
	name: string;
	part?: 'items' | 'share';
	share?: ShareWant;
	// the online payment this ticket is made for
	payment?: number;
}

export const EMPTY_BASKET: Basket = { lines: [], coupon: '', customer: null };

// Choices with their keys in order, as the shop compares them.
export function sortedFields(f: Record<string, string>): Record<string, string> {
	const out: Record<string, string> = {};
	for (const k of Object.keys(f).sort()) if (f[k] !== '') out[k] = f[k];
	return out;
}

function fieldsKey(f?: Record<string, string>): string {
	return f ? JSON.stringify(sortedFields(f)) : '{}';
}

// Whether a basket line is this product with these choices (none: a line without choices).
export function sameLine(l: BasketLine, product: number, fields?: Record<string, string>): boolean {
	return l.product === product && fieldsKey(l.fields) === fieldsKey(fields);
}

// One line per product and choices: the shop refuses one twice, so adding again raises the quantity.
export function addToBasket(b: Basket, item: { product: number; label: string; code?: string }, quantity = 1): Basket {
	const at = b.lines.findIndex((l) => sameLine(l, item.product));
	if (at >= 0) {
		const lines = b.lines.slice();
		lines[at] = { ...lines[at], quantity: lines[at].quantity + quantity };
		return { ...b, lines };
	}
	return { ...b, lines: [...b.lines, { product: item.product, quantity, label: item.label, code: item.code }] };
}

export function setQuantity(b: Basket, product: number, quantity: number, fields?: Record<string, string>): Basket {
	if (quantity <= 0) return { ...b, lines: b.lines.filter((l) => !sameLine(l, product, fields)) };
	return { ...b, lines: b.lines.map((l) => (sameLine(l, product, fields) ? { ...l, quantity: Math.min(quantity, 100000) } : l)) };
}

type QuoteLineIn = { product: number; quantity: number; fields?: Record<string, string> };

// What POST /pos/quote takes, and nothing more: a field the shop does not act on is refused.
export function quoteRequest(b: Basket): { lines: QuoteLineIn[]; customer?: number; coupon?: string } {
	const req: { lines: QuoteLineIn[]; customer?: number; coupon?: string } = {
		lines: b.lines.map((l) => (l.fields && Object.keys(l.fields).length ? { product: l.product, quantity: l.quantity, fields: sortedFields(l.fields) } : { product: l.product, quantity: l.quantity })),
	};
	if (b.customer) req.customer = b.customer.id;
	if (b.coupon.trim()) req.coupon = b.coupon.trim();
	return req;
}

// What the quote of a basket sends: a share is priced from what is left of the bill, not from the basket.
export function quoteBody(b: Basket): ReturnType<typeof quoteRequest> | { tab: { id: number; rounds: number[]; part: 'share'; payment?: number }; share: ShareWant } {
	if (b.tab?.part === 'share' && b.tab.share) {
		return { tab: { id: b.tab.id, rounds: b.tab.rounds, part: 'share', ...(b.tab.payment ? { payment: b.tab.payment } : {}) }, share: b.tab.share };
	}
	return quoteRequest(b);
}

// Whether a quote prices exactly this basket (a slow answer for an older basket is ignored).
export function quoteMatches(q: PosQuote, b: Basket): boolean {
	if (b.tab?.part === 'share') return !!q.share && (!('amount' in (b.tab.share ?? {})) || q.total === (b.tab.share as { amount: string }).amount);
	if (q.share) return false;
	if (q.lines.length !== b.lines.length) return false;
	if ((b.customer?.id ?? 0) !== q.customer) return false;
	if (b.coupon.trim().toLowerCase() !== q.coupon.toLowerCase()) return false;
	return b.lines.every((l, i) => q.lines[i].quantity === l.quantity && sameLine(l, q.lines[i].product, q.lines[i].fields));
}

// ---- tenders ----

export interface Payment {
	type: TenderType;
	// Cash: what the customer handed over. Others: what was charged.
	units: number;
	reference?: string;
	// card_terminal: the payment taken on a reader, and what the receipt says of the card
	card?: { provider: string; paymentId: string; id: number; brand?: string; last4?: string };
}

export interface Settlement {
	// Rounding of the cash part to the coin, signed: part of the ticket.
	rounding: number;
	// What is still to pay, in the next payment's terms (cash due is rounded).
	remaining: number;
	change: number;
	complete: boolean;
	// Non-cash payments over the total: refused, there is no change on a card.
	overpaid: boolean;
	tenders: PosTender[];
	// The tip, paid on top of the total: on a tender of its type.
	tips?: PosTip[];
}

// What cash should be asked for when `nonCash` is already paid.
export function cashDue(total: number, nonCash: number, increment: number): number {
	const due = total - nonCash;
	return increment > 0 ? roundUnits(due, increment) : due;
}

// The payments of a sale as the shop checks them: tenders add up to total + rounding, the cash
// rounded to the coin, and change only ever on cash.
export function settle(bill: number, increment: number, payments: Payment[], tip = 0): Settlement {
	// a tip is paid with the bill: due is total + tip, the tip goes on the tender that can hold it
	const total = bill + Math.max(0, tip);
	const tips = (type: TenderType): PosTip[] => (tip > 0 ? [{ type, amount: fromUnits(tip) }] : []);
	const nonCashList = payments.filter((p) => p.type !== 'cash' && p.units > 0);
	const cashGiven = payments.filter((p) => p.type === 'cash').reduce((s, p) => s + p.units, 0);
	const nonCash = nonCashList.reduce((s, p) => s + p.units, 0);
	const tenders: PosTender[] = nonCashList.map((p) => {
		const t: PosTender = { type: p.type, amount: fromUnits(p.units) };
		if (p.card) { t.provider = p.card.provider; t.payment_id = p.card.paymentId; }
		else if (p.reference?.trim()) t.reference = p.reference.trim().slice(0, 64);
		return t;
	});
	const byType = new Map<TenderType, number>();
	for (const p of nonCashList) byType.set(p.type, (byType.get(p.type) ?? 0) + p.units);
	const tipType = (cash: number): TenderType => [...byType].find(([, u]) => u >= tip)?.[0] ?? (cash >= tip ? 'cash' : nonCashList[0]?.type ?? 'cash');
	if (nonCash > total) {
		return { rounding: 0, remaining: 0, change: 0, complete: false, overpaid: true, tenders, tips: tips(tipType(0)) };
	}
	const due = total - nonCash;
	if (cashGiven <= 0 || due === 0) {
		return { rounding: 0, remaining: due, change: 0, complete: due === 0 && nonCashList.length > 0, overpaid: false, tenders, tips: tips(tipType(0)) };
	}
	const askCash = cashDue(total, nonCash, increment);
	const rounding = askCash - due;
	if (cashGiven < askCash) {
		return { rounding, remaining: askCash - cashGiven, change: 0, complete: false, overpaid: false, tenders, tips: tips(tipType(askCash)) };
	}
	// One cash tender however many times cash was handed over.
	tenders.unshift({ type: 'cash', amount: fromUnits(askCash), given: fromUnits(cashGiven) });
	return { rounding, remaining: 0, change: cashGiven - askCash, complete: askCash > 0, overpaid: false, tenders, tips: tips(tipType(askCash)) };
}

// Notes to offer for a cash amount due: exact, then the next round sums above it.
export function quickCash(due: number, increment: number): number[] {
	if (due <= 0) return [];
	const exact = increment > 0 ? roundUnits(due, increment) : due;
	const out = [exact];
	for (const step of [1, 5, 10, 20, 50, 100, 200].map((v) => v * UNIT)) {
		const up = Math.ceil(exact / step) * step;
		if (up > exact && !out.includes(up)) out.push(up);
		if (out.length >= 5) break;
	}
	return out;
}

// ---- the ticket ----

export interface TicketContext {
	session: Pick<PosSession, 'id' | 'register' | 'operator' | 'device_id'>;
	sequence: number;
	createdAt: number;
}

// The ticket a sale is, from the shop's own quote; sealTicket adds previous_hash and signing.
// offline: priced from the till's copy of the catalogue, not by the shop (signed, so it says so).
export function ticketPayload(ctx: TicketContext, quote: PosQuote, s: Settlement, offline = false): Record<string, unknown> {
	const code = ctx.session.register.code;
	const out: Record<string, unknown> = {
		v: 1,
		type: 'sale',
		register: code,
		sequence: ctx.sequence,
		number: `${code}-${ctx.sequence}`,
		session: ctx.session.id,
		operator: ctx.session.operator.id,
		device: ctx.session.device_id,
		created_at: ctx.createdAt,
		currency: quote.currency,
		customer: quote.customer,
		coupon: quote.coupon,
		discount: quote.discount,
		lines: quote.lines.map(signedLine),
		taxes: quote.taxes.map((t) => ({ name: t.name, rate: t.rate, base: t.base, amount: t.amount })),
		tax: quote.tax,
		total: quote.total,
		tenders: s.tenders,
		rounding: fromUnits(s.rounding),
	};
	if (s.tips?.length) out.tips = s.tips.map((x) => ({ type: x.type, amount: x.amount }));
	if (quote.share) out.share = { bill: quote.share.bill, before: quote.share.before };
	if (offline) out.offline = true;
	return out;
}

// A training ticket: a sale's fields on the register's training chain, numbered CODE-F{n}.
export function trainingPayload(ctx: TicketContext, quote: PosQuote, s: Settlement): Record<string, unknown> {
	const code = ctx.session.register.code;
	return { ...ticketPayload(ctx, quote, s), type: 'training', training: true, number: `${code}-F${ctx.sequence}` };
}

// ---- refusals ----

export type Recovery =
	| 'requote' // the shop priced it differently: show its new figures
	| 'resync' // the chain moved: take the head from the shop and seal again
	| 'key' // this till has no key on file: register it
	| 'basket' // fix the basket and try again
	| 'retry' // nothing happened, or it may have: send the same ticket again
	| 'session' // no open session any more
	| 'training' // the till is in training mode: real tickets wait until it is switched off
	| 'repair' // only pairing again helps
	| 'stop'; // a bug or a version mismatch: say so

export function recoveryOf(code: string, status = 0): Recovery {
	switch (code) {
		case 'total_mismatch': return 'requote';
		case 'chain_gap': case 'chain_break': case 'sequence_conflict': return 'resync';
		case 'device_key_missing': return 'key';
		case 'key_exists': case 'key_taken': case 'unauthorized': return 'repair';
		case 'basket_refused': case 'coupon_needs_customer': case 'coupon_invalid': case 'coupon_refused':
		case 'customer_not_found': case 'duplicate_line': case 'empty_basket': case 'too_many_lines': case 'invalid_line':
		case 'tenders_mismatch': case 'invalid_tenders':
		case 'tab_changed': case 'tab_closed': case 'tab_unknown': case 'invalid_tab':
		case 'tab_parts': case 'tab_shared': case 'tab_has_parts': case 'part_exceeds': case 'part_empty': case 'share_too_high': case 'tab_nothing_left':
		case 'invalid_share': case 'share_offline': case 'invalid_tips': case 'share_no_restock':
		case 'payment_pending': case 'payment_claimed': case 'payment_ticketed': case 'payment_not_paid': case 'payment_unknown': case 'payment_mismatch': case 'online_needs_payment':
		case 'refund_exceeds': case 'not_a_sale': case 'ticket_not_found': case 'empty_refund': case 'currency_mismatch':
			return 'basket';
		case 'no_session': case 'session_closed': return 'session';
		case 'training_on': return 'training';
		case 'training_off': case 'training_offline': case 'training_tab': case 'training_not_allowed': return 'basket';
		case 'invalid_buckets': return 'stop';
		case 'network': case 'sale_failed': case 'refund_failed': case 'bad_response': case 'http_error': return 'retry';
	}
	if (status >= 500) return 'retry';
	return 'stop';
}
