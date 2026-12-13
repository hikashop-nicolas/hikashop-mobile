import { describe, it, expect } from 'vitest';
import { badgeFit, basketOfTab, chairs, labelWidth, mergeRounds, newReadyIds, newRoundIds, payableRounds, readyRounds, roundFeed, tabTables, tableReady, tableState } from './pos-tables';
import { quoteRequest, sameLine, setQuantity } from './pos';
import type { FloorTable, TableRound, TableTab, TablesFloor } from './pos-tables';

const round = (id: number, status: TableRound['status'], created: number, lines: [number, number, string][] = []): TableRound => ({
	id, tab: 1, number: id, status, created, total: '0', lines: lines.map(([product, quantity, name]) => ({ product, quantity, name, unit: '1', note: '' })),
});
const tab = (rounds: TableRound[], lines: TableTab['lines'] = [], unseen = 0, id = 0): TableTab => ({
	id: id || 1 + Math.max(0, ...rounds.map((r) => r.id)), table: 1, status: 'open', opened: 0, opened_by: 0, opened_by_name: '', guests: 2, phones: 0, unseen, total: '0', rounds, lines,
});
const table = (id: number, t: TableTab | null, extra: Partial<FloorTable> = {}): FloorTable => ({
	id, name: `T${id}`, min: 1, max: 4, joins: [], x: 0, y: 0, w: 80, h: 80, rotation: 0, shape: 'square', tab: t, ...extra,
});
const floor = (tables: FloorTable[]): TablesFloor => ({ rooms: [{ id: 1, name: 'Room', width: 800, height: 600, imageUrl: '', tables }], now: 0, currency: 1 });

describe('tables at the till', () => {
	it('colours a table by its sitting', () => {
		expect(tableState(table(1, null))).toBe('free');
		expect(tableState(table(1, tab([])))).toBe('open');
		expect(tableState(table(1, tab([round(1, 'sent', 5)], [], 1)))).toBe('alert');
	});

	it('lists the rounds nobody has seen, oldest first, across tables', () => {
		const f = floor([
			table(1, tab([round(3, 'sent', 30), round(1, 'seen', 10)])),
			table(2, tab([round(2, 'sent', 20)])),
		]);
		expect(roundFeed(f).map((x) => [x.table.name, x.round.id])).toEqual([['T2', 2], ['T1', 3]]);
	});

	it('rings only for rounds sent since the last look, and not on the first', () => {
		const f = floor([table(1, tab([round(1, 'sent', 1), round(2, 'sent', 2)]))]);
		expect(newRoundIds(null, f)).toEqual([]);
		expect(newRoundIds(new Set([1]), f)).toEqual([2]);
	});

	it('pays every round but the cancelled ones', () => {
		expect(payableRounds(tab([round(1, 'served', 1), round(2, 'cancelled', 2), round(3, 'sent', 3)]))).toEqual([1, 3]);
	});

	it('fills the basket from the bill, and adds the rounds sent since', () => {
		const b = basketOfTab(tab([], [{ product: 7, quantity: 2, name: 'Soup' }, { product: 8, quantity: 0, name: 'Gone' }]));
		expect(b.lines).toEqual([{ product: 7, quantity: 2, label: 'Soup' }]);
		const m = mergeRounds(b, [round(4, 'sent', 4, [[7, 1, 'Soup'], [9, 3, 'Wine']]), round(5, 'cancelled', 5, [[9, 9, 'Wine']])]);
		expect(m.lines).toEqual([{ product: 7, quantity: 3, label: 'Soup' }, { product: 9, quantity: 3, label: 'Wine' }]);
		expect(b.lines[0].quantity).toBe(2);
	});

	it('lists a joined sitting\'s round once, under the table that sent it', () => {
		const shared = tab([{ ...round(6, 'sent', 6), table: 2 }], [], 1, 50);
		shared.tables = [{ id: 1, name: 'T1' }, { id: 2, name: 'T2' }];
		const f = floor([table(1, shared), table(2, shared)]);
		expect(roundFeed(f).map((x) => [x.table.name, x.round.id])).toEqual([['T2', 6]]);
		expect(tabTables(f.rooms[0].tables[0])).toBe('T1 + T2');
	});

	it('keeps a dish\'s choices on its own line, and its options as lines of their own', () => {
		const b = basketOfTab(tab([], [{ product: 7, quantity: 2, name: 'Steak', fields: { cook: 'rare' }, detail: 'Cooking: Rare' }]));
		expect(b.lines).toEqual([{ product: 7, quantity: 2, label: 'Steak', fields: { cook: 'rare' }, detail: 'Cooking: Rare' }]);
		const r = round(8, 'sent', 8);
		r.lines = [
			{ product: 7, quantity: 1, name: 'Steak', unit: '20', note: '', fields: [{ key: 'cook', name: 'Cooking', value: 'rare', text: 'Rare' }], options: [{ product: 11, quantity: 1, name: 'Fries', unit: '3' }] },
			{ product: 7, quantity: 1, name: 'Steak', unit: '20', note: '', fields: [{ key: 'cook', name: 'Cooking', value: 'well', text: 'Well done' }] },
		];
		const m = mergeRounds(b, [r]);
		expect(m.lines.map((l) => [l.product, l.quantity, l.fields?.cook ?? ''])).toEqual([[7, 3, 'rare'], [11, 1, ''], [7, 1, 'well']]);
		expect(m.lines[2].detail).toBe('Cooking: Well done');
		expect(quoteRequest(m).lines[0]).toEqual({ product: 7, quantity: 3, fields: { cook: 'rare' } });
		expect(quoteRequest(m).lines[1]).toEqual({ product: 11, quantity: 1 });
		const less = setQuantity(m, 7, 0, { cook: 'well' });
		expect(less.lines).toHaveLength(2);
		expect(sameLine(less.lines[0], 7, { cook: 'rare' }) && !sameLine(less.lines[0], 7)).toBe(true);
	});

	it('seats a table as the Restaurant plugin draws it', () => {
		expect(chairs({ shape: 'stool', max: 1, w: 40, h: 40 })).toHaveLength(0);
		expect(chairs({ shape: 'round', max: 6, w: 120, h: 120 })).toHaveLength(6);
		expect(chairs({ shape: 'square', max: 4, w: 80, h: 80 })).toHaveLength(4);
		// a banquette shows the chairs on its front side only
		expect(chairs({ shape: 'banquette', max: 6, w: 180, h: 60 })).toHaveLength(3);
		const long = chairs({ shape: 'long', max: 8, w: 240, h: 80 });
		expect(long).toHaveLength(8);
		expect(long.filter((c) => c[1] < 0)).toHaveLength(4);
	});

	it('lists the rounds the kitchen made and nobody served, and rings once a round', () => {
		const r = (id: number, status: TableRound['status'], created: number, prep: TableRound['prep']) => ({ ...round(id, status, created), prep });
		const f = floor([
			table(1, tab([r(1, 'seen', 10, 'ready'), r(2, 'served', 5, 'ready'), r(3, 'sent', 20, 'started')])),
			table(2, tab([r(4, 'sent', 8, 'ready'), r(5, 'cancelled', 1, 'ready')])),
		]);
		expect(readyRounds(f).map((x) => [x.table.name, x.round.id])).toEqual([['T2', 4], ['T1', 1]]);
		expect(tableReady(f.rooms[0].tables[0])).toBe(1);
		expect(tableReady(table(3, null))).toBe(0);
		expect(newReadyIds(null, f)).toEqual([]);
		expect(newReadyIds(new Set([4]), f)).toEqual([1]);
		expect(newReadyIds(new Set([1, 4]), f)).toEqual([]);
	});

	it('fits the label under a table\'s name: count and total, else the total shrunk', () => {
		expect(badgeFit(200, 2, '€123.50')).toEqual({ text: '● 2 · €123.50', size: 15 });
		const small = badgeFit(60, 2, '€123.50');
		expect(small.text).toBe('€123.50');
		expect(small.size).toBeLessThan(15);
		expect(small.text.length * 0.6 * small.size).toBeLessThanOrEqual(52);
		expect(badgeFit(10, 0, '€1,234,567.00').size).toBe(8);
		expect(labelWidth({ w: 120, h: 60, rotation: 90, shape: 'long' })).toBe(60);
		expect(labelWidth({ w: 120, h: 60, rotation: 180, shape: 'long' })).toBe(120);
	});
});
