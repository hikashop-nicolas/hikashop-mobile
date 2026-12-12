// The till's logic, with no React: amounts, cash rounding, tenders, the ticket payload and what to
// do with each refusal of the shop (MOBILE_POS_PLAN.md, step 5). Online only.

export type TenderType = 'cash' | 'card_external' | 'meal_voucher' | 'cheque';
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
	register: { id: number; name: string; code: string };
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
	// Closed sessions only.
	counted_cash?: string;
	difference?: string;
	warnings?: { code: string; message: string; drift?: number }[];
}

export interface PosQuoteLine {
	product: number;
	quantity: number;
	name: string;
	unit_price: string;
	total: string;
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
}

export interface PosTender {
	type: TenderType;
	amount: string;
	given?: string;
	reference?: string;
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
}

export interface Basket {
	lines: BasketLine[];
	coupon: string;
	customer: { id: number; name: string } | null;
}

export const EMPTY_BASKET: Basket = { lines: [], coupon: '', customer: null };

// One line per product: the shop refuses a product twice, so adding again raises the quantity.
export function addToBasket(b: Basket, item: { product: number; label: string; code?: string }, quantity = 1): Basket {
	const at = b.lines.findIndex((l) => l.product === item.product);
	if (at >= 0) {
		const lines = b.lines.slice();
		lines[at] = { ...lines[at], quantity: lines[at].quantity + quantity };
		return { ...b, lines };
	}
	return { ...b, lines: [...b.lines, { product: item.product, quantity, label: item.label, code: item.code }] };
}

export function setQuantity(b: Basket, product: number, quantity: number): Basket {
	if (quantity <= 0) return { ...b, lines: b.lines.filter((l) => l.product !== product) };
	return { ...b, lines: b.lines.map((l) => (l.product === product ? { ...l, quantity: Math.min(quantity, 100000) } : l)) };
}

// What POST /pos/quote takes, and nothing more: a field the shop does not act on is refused.
export function quoteRequest(b: Basket): { lines: { product: number; quantity: number }[]; customer?: number; coupon?: string } {
	const req: { lines: { product: number; quantity: number }[]; customer?: number; coupon?: string } = {
		lines: b.lines.map((l) => ({ product: l.product, quantity: l.quantity })),
	};
	if (b.customer) req.customer = b.customer.id;
	if (b.coupon.trim()) req.coupon = b.coupon.trim();
	return req;
}

// Whether a quote prices exactly this basket (a slow answer for an older basket is ignored).
export function quoteMatches(q: PosQuote, b: Basket): boolean {
	if (q.lines.length !== b.lines.length) return false;
	if ((b.customer?.id ?? 0) !== q.customer) return false;
	if (b.coupon.trim().toLowerCase() !== q.coupon.toLowerCase()) return false;
	return b.lines.every((l, i) => q.lines[i].product === l.product && q.lines[i].quantity === l.quantity);
}

// ---- tenders ----

export interface Payment {
	type: TenderType;
	// Cash: what the customer handed over. Others: what was charged.
	units: number;
	reference?: string;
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
}

// What cash should be asked for when `nonCash` is already paid.
export function cashDue(total: number, nonCash: number, increment: number): number {
	const due = total - nonCash;
	return increment > 0 ? roundUnits(due, increment) : due;
}

// The payments of a sale as the shop checks them: tenders add up to total + rounding, the cash
// rounded to the coin, and change only ever on cash.
export function settle(total: number, increment: number, payments: Payment[]): Settlement {
	const nonCashList = payments.filter((p) => p.type !== 'cash' && p.units > 0);
	const cashGiven = payments.filter((p) => p.type === 'cash').reduce((s, p) => s + p.units, 0);
	const nonCash = nonCashList.reduce((s, p) => s + p.units, 0);
	const tenders: PosTender[] = nonCashList.map((p) => {
		const t: PosTender = { type: p.type, amount: fromUnits(p.units) };
		if (p.reference?.trim()) t.reference = p.reference.trim().slice(0, 64);
		return t;
	});
	if (nonCash > total) {
		return { rounding: 0, remaining: 0, change: 0, complete: false, overpaid: true, tenders };
	}
	const due = total - nonCash;
	if (cashGiven <= 0 || due === 0) {
		return { rounding: 0, remaining: due, change: 0, complete: due === 0 && nonCashList.length > 0, overpaid: false, tenders };
	}
	const askCash = cashDue(total, nonCash, increment);
	const rounding = askCash - due;
	if (cashGiven < askCash) {
		return { rounding, remaining: askCash - cashGiven, change: 0, complete: false, overpaid: false, tenders };
	}
	// One cash tender however many times cash was handed over.
	tenders.unshift({ type: 'cash', amount: fromUnits(askCash), given: fromUnits(cashGiven) });
	return { rounding, remaining: 0, change: cashGiven - askCash, complete: askCash > 0, overpaid: false, tenders };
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
export function ticketPayload(ctx: TicketContext, quote: PosQuote, s: Settlement): Record<string, unknown> {
	const code = ctx.session.register.code;
	return {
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
		lines: quote.lines.map((l) => ({ product: l.product, quantity: l.quantity, name: l.name, unit_price: l.unit_price, total: l.total })),
		taxes: quote.taxes.map((t) => ({ name: t.name, rate: t.rate, base: t.base, amount: t.amount })),
		tax: quote.tax,
		total: quote.total,
		tenders: s.tenders,
		rounding: fromUnits(s.rounding),
	};
}

// ---- refusals ----

export type Recovery =
	| 'requote' // the shop priced it differently: show its new figures
	| 'resync' // the chain moved: take the head from the shop and seal again
	| 'key' // this till has no key on file: register it
	| 'basket' // fix the basket and try again
	| 'retry' // nothing happened, or it may have: send the same ticket again
	| 'session' // no open session any more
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
			return 'basket';
		case 'no_session': case 'session_closed': return 'session';
		case 'network': case 'sale_failed': case 'bad_response': case 'http_error': return 'retry';
	}
	if (status >= 500) return 'retry';
	return 'stop';
}
