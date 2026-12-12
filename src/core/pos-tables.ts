// Ordering at the table (hikashop _plans/inprogress/PHASE_R_PLAN.md): the floor the Restaurant plugin draws, each
// table with its open tab, the rounds guests send from their phones, and the bill paid as one sale of the till.

import type { Basket } from './pos';

export type RoundStatus = 'sent' | 'seen' | 'served' | 'cancelled';
export type TableShape = 'round' | 'square' | 'long' | 'banquette' | 'stool';

export interface TableRoundLine {
	product: number;
	quantity: number;
	name: string;
	unit: string;
	note: string;
}

export interface TableRound {
	id: number;
	tab: number;
	number: number;
	status: RoundStatus;
	created: number;
	total: string;
	lines: TableRoundLine[];
}

export interface TableTab {
	id: number;
	table: number;
	status: 'open' | 'paid' | 'closed';
	opened: number;
	opened_by: number;
	opened_by_name: string;
	guests: number;
	phones: number;
	pin: string;
	pin_locked: boolean;
	unseen: number;
	total: string;
	rounds: TableRound[];
	// the dishes of the rounds not cancelled, summed by product: the basket of the bill
	lines: { product: number; quantity: number; name: string }[];
	closed?: number;
	ticket?: string;
	order_id?: number;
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
	pin: boolean;
	now: number;
	currency: number;
}

// A table's state on the plan: free, open, or open with rounds nobody has looked at yet.
export function tableState(t: FloorTable): 'free' | 'open' | 'alert' {
	if (!t.tab) return 'free';
	return t.tab.unseen > 0 ? 'alert' : 'open';
}

export function allTables(floor: TablesFloor | null): FloorTable[] {
	return floor ? floor.rooms.flatMap((r) => r.tables) : [];
}

// The rounds not seen yet, oldest first, each with its table: the feed of the till.
export function roundFeed(floor: TablesFloor | null): { table: FloorTable; round: TableRound }[] {
	const out: { table: FloorTable; round: TableRound }[] = [];
	for (const t of allTables(floor)) {
		for (const r of t.tab?.rounds ?? []) if (r.status === 'sent') out.push({ table: t, round: r });
	}
	return out.sort((a, b) => a.round.created - b.round.created || a.round.id - b.round.id);
}

// The ids of the rounds sent since the last look: what rings the till's chime.
export function newRoundIds(before: Set<number> | null, floor: TablesFloor): number[] {
	const now = roundFeed(floor).map((x) => x.round.id);
	if (!before) return [];
	return now.filter((id) => !before.has(id));
}

// The rounds the bill pays: every one not cancelled. The shop refuses the sale if one is missing.
export function payableRounds(tab: TableTab): number[] {
	return tab.rounds.filter((r) => r.status !== 'cancelled').map((r) => r.id);
}

// The basket of a table's bill: its dishes summed by product.
export function basketOfTab(tab: TableTab): Basket {
	return {
		lines: tab.lines.filter((l) => l.quantity > 0).map((l) => ({ product: l.product, quantity: l.quantity, label: l.name })),
		coupon: '',
		customer: null,
	};
}

// The basket again after the guests sent more: the new rounds' dishes added to what the operator has.
export function mergeRounds(basket: Basket, rounds: TableRound[]): Basket {
	const lines = basket.lines.map((l) => ({ ...l }));
	for (const r of rounds) {
		if (r.status === 'cancelled') continue;
		for (const l of r.lines) {
			const at = lines.findIndex((x) => x.product === l.product);
			if (at >= 0) lines[at].quantity += l.quantity;
			else lines.push({ product: l.product, quantity: l.quantity, label: l.name });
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
