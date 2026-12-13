// Ordering at the table (hikashop _plans/inprogress/PHASE_R_PLAN.md): the floor the Restaurant plugin draws, each
// table with its open tab, the rounds guests send from their phones, and the bill paid as one sale of the till.

import type { Basket, BasketLine } from './pos';
import { sameLine, toUnits } from './pos';

export type RoundStatus = 'sent' | 'seen' | 'served' | 'cancelled';
export type TableShape = 'round' | 'square' | 'long' | 'banquette' | 'stool';

export interface TableRoundOption {
	product: number;
	quantity: number;
	name: string;
	unit: string;
}

// a choice of a dish (a HikaShop item custom field): its value as stored, and in words
export interface TableRoundField {
	key: string;
	name: string;
	value: string;
	text: string;
}

export interface TableRoundLine {
	product: number;
	quantity: number;
	name: string;
	unit: string;
	note: string;
	options?: TableRoundOption[];
	fields?: TableRoundField[];
}

export interface TableRound {
	id: number;
	tab: number;
	// the table whose QR code sent it, and the phone (0 when not known)
	table?: number;
	phone?: number;
	number: number;
	status: RoundStatus;
	created: number;
	total: string;
	lines: TableRoundLine[];
	// the kitchen screens' progress: ready once every line is (Restaurant kitchen display)
	prep?: '' | 'started' | 'ready';
}

export interface TableTab {
	id: number;
	table: number;
	status: 'open' | 'paid' | 'closed';
	opened: number;
	opened_by: number;
	opened_by_name: string;
	guests: number;
	// the tables of the sitting, first opened first: more than one when joined
	tables?: { id: number; name: string }[];
	claim?: number;
	phones: number;
	phone_list?: TablePhone[];
	unseen: number;
	total: string;
	rounds: TableRound[];
	// the dishes of the rounds not cancelled, summed by product and choices, each option a line: the bill's basket
	lines: { product: number; quantity: number; name: string; fields?: Record<string, string>; detail?: string }[];
	closed?: number;
	ticket?: string;
	order_id?: number;
	// parts of the bill paid by their own tickets, what is left of it by dishes, and the phones' payments
	parts?: TablePart[];
	paid?: string;
	shared?: boolean;
	left_lines?: TableTab['lines'];
	payments?: TablePayment[];
}

export interface TablePart {
	id: number;
	kind: 'items' | 'share';
	ticket: string;
	total: string;
	tip: string;
	online: boolean;
	created: number;
}

// a guest paying from the table's page: pending until the shop's payment plugin confirms it
export interface TablePayment {
	id: number;
	tab: number;
	status: 'pending' | 'paid' | 'cancelled';
	amount: string;
	tip: string;
	order_number: string;
	method: string;
	created: number;
	paid: number;
	ticket: string;
	overpaid: boolean;
}

export interface TablePaymentClaim extends TablePayment { rounds: number[] }

// a phone that joined the sitting with the table's QR code
export interface TablePhone {
	id: number;
	label: string;
	table: number;
	joined: number;
	seen: number;
	removed: boolean;
	rounds: number;
}

export interface FloorTable {
	id: number;
	name: string;
	min: number;
	max: number;
	joins: number[];
	x: number;
	y: number;
	w: number;
	h: number;
	rotation: number;
	shape: TableShape;
	tab: TableTab | null;
}

export interface FloorRoom {
	id: number;
	name: string;
	width: number;
	height: number;
	imageUrl: string;
	tables: FloorTable[];
}

export interface TablesFloor {
	rooms: FloorRoom[];
	now: number;
	currency: number;
	// paid online, waiting for a till to sign their ticket
	payments_due?: TablePayment[];
}

// A table's state on the plan: free, open, or open with rounds nobody has looked at yet.
export function tableState(t: FloorTable): 'free' | 'open' | 'alert' {
	if (!t.tab) return 'free';
	return t.tab.unseen > 0 ? 'alert' : 'open';
}

export function allTables(floor: TablesFloor | null): FloorTable[] {
	return floor ? floor.rooms.flatMap((r) => r.tables) : [];
}

// The names of a sitting's tables: "T1 + T2" when joined.
export function tabTables(t: FloorTable): string {
	const list = t.tab?.tables ?? [];
	return list.length > 1 ? list.map((x) => x.name).join(' + ') : t.name;
}

// The rounds not seen yet, oldest first, each with its table: the feed of the till. A joined sitting's round once,
// under the table whose QR code sent it.
export function roundFeed(floor: TablesFloor | null): { table: FloorTable; round: TableRound }[] {
	const out: { table: FloorTable; round: TableRound }[] = [];
	const done = new Set<number>();
	const tables = allTables(floor);
	for (const t of tables) {
		if (!t.tab || done.has(t.tab.id)) continue;
		done.add(t.tab.id);
		for (const r of t.tab.rounds) {
			if (r.status !== 'sent') continue;
			out.push({ table: tables.find((x) => x.id === r.table && x.tab?.id === t.tab?.id) ?? t, round: r });
		}
	}
	return out.sort((a, b) => a.round.created - b.round.created || a.round.id - b.round.id);
}

// The ids of the rounds sent since the last look: what rings the till's chime.
export function newRoundIds(before: Set<number> | null, floor: TablesFloor): number[] {
	const now = roundFeed(floor).map((x) => x.round.id);
	if (!before) return [];
	return now.filter((id) => !before.has(id));
}

// A round the kitchen made and nobody served yet.
export function isReady(r: TableRound): boolean {
	return r.prep === 'ready' && (r.status === 'sent' || r.status === 'seen');
}

// The rounds ready to serve, oldest first, each with its table: the till's "Ready to serve" list.
export function readyRounds(floor: TablesFloor | null): { table: FloorTable; round: TableRound }[] {
	const out: { table: FloorTable; round: TableRound }[] = [];
	const done = new Set<number>();
	const tables = allTables(floor);
	for (const t of tables) {
		if (!t.tab || done.has(t.tab.id)) continue;
		done.add(t.tab.id);
		for (const r of t.tab.rounds) {
			if (isReady(r)) out.push({ table: tables.find((x) => x.id === r.table && x.tab?.id === t.tab?.id) ?? t, round: r });
		}
	}
	return out.sort((a, b) => a.round.created - b.round.created || a.round.id - b.round.id);
}

// The ids of the rounds ready since the last look: each rings the chime once.
export function newReadyIds(before: Set<number> | null, floor: TablesFloor): number[] {
	if (!before) return [];
	return readyRounds(floor).map((x) => x.round.id).filter((id) => !before.has(id));
}

// How many of a table's rounds wait to be served.
export function tableReady(t: FloorTable): number {
	return t.tab ? t.tab.rounds.filter(isReady).length : 0;
}

// The text under a table's name: count and total when they fit its width, else the total alone, shrunk to fit.
export const BADGE_PX = 15;
const BADGE_MIN_PX = 8;
// a bold digit of the system font is about 0.6 of its size wide
const BADGE_CHAR = 0.6;
export function badgeFit(width: number, unseen: number, total: string): { text: string; size: number } {
	const room = Math.max(BADGE_MIN_PX, width - 8);
	const full = unseen ? `● ${unseen} · ${total}` : total;
	if (full.length * BADGE_CHAR * BADGE_PX <= room) return { text: full, size: BADGE_PX };
	const size = Math.min(BADGE_PX, room / (Math.max(1, total.length) * BADGE_CHAR));
	return { text: total, size: Math.max(BADGE_MIN_PX, Math.floor(size * 2) / 2) };
}

// The width a label can take on a table: its width, or its depth when turned a quarter.
export function labelWidth(t: Pick<FloorTable, 'w' | 'h' | 'rotation' | 'shape'>): number {
	const quarter = Math.round(((((t.rotation || 0) % 180) + 180) % 180) / 90) % 2 === 1;
	const w = quarter ? t.h : t.w;
	return t.shape === 'round' || t.shape === 'stool' ? Math.min(t.w, t.h) * 0.85 : w;
}

// The rounds the bill pays: every one not cancelled. The shop refuses the sale if one is missing.
export function payableRounds(tab: TableTab): number[] {
	return tab.rounds.filter((r) => r.status !== 'cancelled').map((r) => r.id);
}

// The basket of a table's bill: its dishes summed by product and choices, each option a line of its own.
// Once parts are paid, what is left of it.
export function basketOfTab(tab: TableTab): Basket {
	return {
		lines: (tab.parts?.length && tab.left_lines ? tab.left_lines : tab.lines).filter((l) => l.quantity > 0).map((l) => {
			const line: BasketLine = { product: l.product, quantity: l.quantity, label: l.name };
			if (l.fields && Object.keys(l.fields).length) {
				line.fields = l.fields;
				if (l.detail) line.detail = l.detail;
			}
			return line;
		}),
		coupon: '',
		customer: null,
	};
}

// The choices of a round's line as the till's basket keeps them: name key => value.
function fieldsOf(l: TableRoundLine): Record<string, string> | undefined {
	if (!l.fields?.length) return undefined;
	const out: Record<string, string> = {};
	for (const f of l.fields) out[f.key] = f.value;
	return out;
}

// The basket again after the guests sent more: the new rounds' dishes added to what the operator has.
export function mergeRounds(basket: Basket, rounds: TableRound[]): Basket {
	const lines = basket.lines.map((l) => ({ ...l }));
	const add = (product: number, quantity: number, label: string, fields?: Record<string, string>, detail?: string) => {
		const at = lines.findIndex((x) => sameLine(x, product, fields));
		if (at >= 0) lines[at].quantity += quantity;
		else lines.push(fields ? { product, quantity, label, fields, detail } : { product, quantity, label });
	};
	for (const r of rounds) {
		if (r.status === 'cancelled') continue;
		for (const l of r.lines) {
			const f = fieldsOf(l);
			add(l.product, l.quantity, l.name, f, f ? l.fields?.map((x) => (x.name ? `${x.name}: ` : '') + x.text).join(', ') : undefined);
			for (const o of l.options ?? []) add(o.product, o.quantity, o.name);
		}
	}
	return { ...basket, lines };
}

// ---- the plan, drawn as the Restaurant plugin draws it (its media/js/floor.js) ----

// A chair about 42 x 40 cm (1 unit = 1 cm), tucked 6 under the table.
export const CHAIR_W = 42;
export const CHAIR_D = 40;
const CHAIR_IN = 6;

// The chairs around a table, in its own frame (centre 0,0, before the turn): [x, y, turn, width].
export function chairs(t: Pick<FloorTable, 'shape' | 'max' | 'w' | 'h'>): [number, number, number, number][] {
	if (t.shape === 'stool') return [];
	const n = Math.max(1, t.max || 1);
	const out: [number, number, number, number][] = [];
	const d = CHAIR_D / 2 - CHAIR_IN;
	if (t.shape === 'round') {
		const r = Math.min(t.w, t.h) / 2 + d;
		const cw = Math.min(CHAIR_W, (2 * Math.PI * r) / n - 4);
		for (let i = 0; i < n; i++) {
			const a = (2 * Math.PI * i) / n - Math.PI / 2;
			out.push([Math.cos(a) * (t.w / 2 + d), Math.sin(a) * (t.h / 2 + d), (a * 180) / Math.PI - 90, cw]);
		}
		return out;
	}
	const hw = t.w / 2 + d;
	const hh = t.h / 2 + d;
	// at a banquette, the guests on the bench are not drawn: chairs on the front side only
	if (t.shape === 'banquette') {
		const k = Math.ceil(n / 2);
		const pb = t.w / k;
		for (let i = 0; i < k; i++) out.push([-t.w / 2 + pb * (i + 0.5), hh, 0, Math.min(CHAIR_W, pb - 4)]);
		return out;
	}
	const along = t.w >= t.h;
	const len = along ? t.w : t.h;
	let top = Math.ceil(n / 2);
	let bottom = n - top;
	if (n === 1) { top = 1; bottom = 0; }
	// a small table: one chair a side
	if (n <= 4 && len / top < CHAIR_W) {
		const sides: [number, number, number][] = along ? [[0, -hh, 180], [0, hh, 0], [-hw, 0, 90], [hw, 0, -90]] : [[-hw, 0, 90], [hw, 0, -90], [0, -hh, 180], [0, hh, 0]];
		for (let i = 0; i < n; i++) out.push([...sides[i], Math.min(CHAIR_W, (i < 2 ? len : along ? t.h : t.w) - 4)]);
		return out;
	}
	// along the long sides, an odd one on the first
	const pt = len / top;
	const pb2 = bottom ? len / bottom : len;
	for (let i = 0; i < top; i++) {
		const p = -len / 2 + pt * (i + 0.5);
		out.push(along ? [p, -hh, 180, Math.min(CHAIR_W, pt - 4)] : [-hw, p, 90, Math.min(CHAIR_W, pt - 4)]);
	}
	for (let i = 0; i < bottom; i++) {
		const q = -len / 2 + pb2 * (i + 0.5);
		out.push(along ? [q, hh, 0, Math.min(CHAIR_W, pb2 - 4)] : [hw, q, -90, Math.min(CHAIR_W, pb2 - 4)]);
	}
	return out;
}

// What is left of a bill to pay: its total less the parts paid.
export function tabLeft(tab: TableTab): number {
	return Math.max(0, toUnits(tab.total) - toUnits(tab.paid ?? '0'));
}

// Whether a bill is being paid from a phone: the till waits, or cancels that payment.
export function pendingPayment(tab: TableTab): TablePayment | null {
	return (tab.payments ?? []).find((p) => p.status === 'pending' || (p.status === 'paid' && !p.ticket && !p.overpaid)) ?? null;
}

// The paid online payments this till should sign, oldest first, each once (claimed: tried already).
export function paymentsToSign(floor: TablesFloor | null, tried: Set<number>): TablePayment[] {
	return (floor?.payments_due ?? []).filter((p) => !tried.has(p.id));
}
