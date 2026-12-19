// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { localCursor, mergeCursor, cursorKeys } from './background-alerts';

beforeEach(() => {
	const store = new Map<string, string>();
	vi.stubGlobal('localStorage', {
		getItem: (k: string) => store.get(k) ?? null,
		setItem: (k: string, v: string) => { store.set(k, String(v)); },
		removeItem: (k: string) => { store.delete(k); },
		clear: () => store.clear(),
		key: (i: number) => [...store.keys()][i] ?? null,
		get length() { return store.size; },
	});
});

describe('background alert cursors', () => {
	it('reads what the open app keeps', () => {
		const k = cursorKeys('s1');
		localStorage.setItem(k.order, '41');
		localStorage.setItem(k.inbox, '7');
		localStorage.setItem(k.low, '{"p3":2}');
		localStorage.setItem(k.lowAt, '1000');
		localStorage.setItem(k.kinds, '["auction.bid"]');
		expect(localCursor('s1')).toEqual({ order: 41, inbox: 7, low: { p3: 2 }, lowAt: 1000, kinds: '["auction.bid"]' });
		expect(localCursor('s2')).toEqual({});
	});

	it('takes the furthest order and inbox alert', () => {
		const k = cursorKeys('s1');
		localStorage.setItem(k.order, '41');
		localStorage.setItem(k.inbox, '7');
		mergeCursor('s1', { order: 45, inbox: 5 });
		expect(localStorage.getItem(k.order)).toBe('45');
		expect(localStorage.getItem(k.inbox)).toBe('7');
		mergeCursor('s1', { order: 40, inbox: 9 });
		expect(localStorage.getItem(k.order)).toBe('45');
		expect(localStorage.getItem(k.inbox)).toBe('9');
	});

	it('leaves an inbox the open app never started alone', () => {
		mergeCursor('s1', { inbox: 9 });
		expect(localStorage.getItem(cursorKeys('s1').inbox)).toBeNull();
	});

	it('keeps the newer low stock list', () => {
		const k = cursorKeys('s1');
		localStorage.setItem(k.low, '{"p3":2}');
		localStorage.setItem(k.lowAt, '2000');
		mergeCursor('s1', { low: { p3: 1 }, lowAt: 1000 });
		expect(localStorage.getItem(k.low)).toBe('{"p3":2}');
		mergeCursor('s1', { low: { p3: 1, v9: 0 }, lowAt: 3000 });
		expect(JSON.parse(localStorage.getItem(k.low)!)).toEqual({ p3: 1, v9: 0 });
		expect(localStorage.getItem(k.lowAt)).toBe('3000');
	});
});
