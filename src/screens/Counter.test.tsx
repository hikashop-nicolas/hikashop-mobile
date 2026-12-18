// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { I18nProvider } from '../i18n';
import { StoreContext } from '../app/store-context';
import { Counter } from './Counter';
import { ApiClient, ApiError } from '../core';
import type { CounterLine, CounterLists, CounterMovement, Piece } from '../core';

beforeAll(() => {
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
afterEach(cleanup);

const line = (over: Partial<CounterLine> = {}): CounterLine => ({
	line: 7, order_id: 3, order_number: 'B3', order_status: 'confirmed', can_go_out: true, customer: 'Anna Martin', phone: '', product_id: 1, variant_id: 0,
	name: 'Helmet', quantity: 2, given: 0, dates: '11/06 - 14/06', needs_piece: false, other_variant: false, ...over,
});
const out = (over: Partial<CounterMovement> = {}): CounterMovement => ({
	movement: 9, piece: 'B-006', name: 'Gravel bike, L', quantity: 1, order_id: 4, order_number: 'B4', customer: 'Paul Weiss', phone: '555', out: 1, due: 2,
	due_text: '10/06', in: 0, late: true, due_today: false, state: '', note: '', by: '', ...over,
});
const piece: Piece = { piece_id: 1, code: 'B-001', product_id: 1, variant_id: 0, name: 'Gravel bike, M', state: 'service', note: '', out: false, order_id: 0, order_number: '', due: 0 };
const lists = (over: Partial<CounterLists> = {}): CounterLists => ({ day: '2027-06-11', today: [line()], tomorrow: [], out: [out()], moves: [], ...over });

function show(client: Partial<ApiClient>, manage = true) {
	const value = {
		client: { getCounter: vi.fn().mockResolvedValue(lists()), ...client },
		active: { id: 's1', permissions: { booking_counter: { view: true, manage, delete: false } } }, ready: true,
	} as unknown as NonNullable<React.ContextType<typeof StoreContext>>;
	render(<MemoryRouter><I18nProvider><StoreContext.Provider value={value}><Counter /></StoreContext.Provider></I18nProvider></MemoryRouter>);
}
const search = (text: string) => {
	const box = screen.getByRole('textbox');
	fireEvent.change(box, { target: { value: text } });
	fireEvent.submit(box.closest('form')!);
};

describe('Counter', () => {
	it('lists what to hand over and what is late', async () => {
		show({});
		expect(await screen.findByText(/Helmet/)).toBeTruthy();
		expect(screen.getByText(/Anna Martin/)).toBeTruthy();
		expect(screen.getByText('B-006')).toBeTruthy();
		expect(screen.getAllByText('Late').length).toBeGreaterThan(0);
	});

	it('hands over a quantity and can undo it', async () => {
		const handOver = vi.fn().mockResolvedValue({ type: 'success', code: 'handed', text: 'Handed over', movement: 12, anyway: false, counter: lists({ today: [] }) });
		const undoMove = vi.fn().mockResolvedValue({ type: 'success', code: 'undone', text: 'Undone', movement: 0, anyway: false, counter: lists() });
		show({ handOver, undoMove });
		await screen.findByText(/Helmet/);
		fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '1' } });
		fireEvent.click(screen.getByRole('button', { name: 'Hand over' }));
		expect(await screen.findByText('Handed over')).toBeTruthy();
		expect(handOver).toHaveBeenCalledWith({ line: 7, quantity: 1 });
		expect(screen.queryByText(/Helmet/)).toBeNull();
		fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
		await waitFor(() => expect(undoMove).toHaveBeenCalledWith(12));
	});

	it('asks before handing over another size, then sends it again', async () => {
		const handOver = vi.fn()
			.mockResolvedValueOnce({ type: 'warning', code: 'other_size', text: 'Not the size ordered', movement: 0, anyway: true, counter: lists() })
			.mockResolvedValueOnce({ type: 'success', code: 'handed', text: 'Handed over', movement: 12, anyway: false, counter: lists() });
		const scanCounter = vi.fn().mockResolvedValue({ type: 'piece', text: 'B-001', piece, movement: null, lines: [line({ name: 'Gravel bike, L', needs_piece: true, other_variant: true })], movements: [] });
		show({ handOver, scanCounter });
		await screen.findByText(/Helmet/);
		search(' B-001 ');
		await screen.findByRole('dialog');
		expect(scanCounter).toHaveBeenCalledWith('B-001');
		fireEvent.click(screen.getAllByRole('button', { name: 'Hand over' }).at(-1)!);
		fireEvent.click(await screen.findByRole('button', { name: /anyway/i }));
		await waitFor(() => expect(handOver).toHaveBeenLastCalledWith({ line: 7, piece: 'B-001', anyway: true }));
	});

	it('shows the refusal of the shop, and the app\'s words without a network', async () => {
		const handOver = vi.fn().mockRejectedValueOnce(new ApiError('is_out', 'B-001 is already out.', 400)).mockRejectedValueOnce(new ApiError('network', 'x', 0));
		show({ handOver });
		await screen.findByText(/Helmet/);
		fireEvent.click(screen.getByRole('button', { name: 'Hand over' }));
		expect(await screen.findByText('B-001 is already out.')).toBeTruthy();
		fireEvent.click(screen.getByRole('button', { name: 'Hand over' }));
		expect(await screen.findByText(/Could not reach the store/)).toBeTruthy();
	});

	it('takes back to repair with a note', async () => {
		const takeBack = vi.fn().mockResolvedValue({ type: 'success', code: 'back_repair', text: 'Back', movement: 9, anyway: false, counter: lists({ out: [] }) });
		show({ takeBack });
		fireEvent.click(await screen.findByRole('button', { name: 'Return' }));
		fireEvent.change(await screen.findByLabelText('Note'), { target: { value: 'chain' } });
		fireEvent.click(screen.getByRole('button', { name: /to repair/i }));
		await waitFor(() => expect(takeBack).toHaveBeenCalledWith({ movement: 9, quantity: 1, state: 'repair', note: 'chain' }));
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
	});

	it('only shows things to somebody who may not move them', async () => {
		show({}, false);
		await screen.findByText(/Helmet/);
		expect(screen.queryByRole('button', { name: 'Hand over' })).toBeNull();
	});

	it('keeps the last list asked for, whatever the order of the answers', async () => {
		const waits: ((l: CounterLists) => void)[] = [];
		show({ getCounter: vi.fn().mockImplementation(() => new Promise<CounterLists>((r) => { waits.push(r); })) });
		document.dispatchEvent(new Event('visibilitychange'));
		await waitFor(() => expect(waits.length).toBe(2));
		waits[1](lists({ today: [line({ name: 'Newer' })] }));
		expect(await screen.findByText(/Newer/)).toBeTruthy();
		waits[0](lists({ today: [line({ name: 'Older' })] }));
		await new Promise((r) => setTimeout(r, 20));
		expect(screen.queryByText(/Older/)).toBeNull();
	});

	it('closes what was refused, so it is not offered again', async () => {
		show({ takeBack: vi.fn().mockRejectedValue(new ApiError('not_out', 'This is already back.', 400)) });
		fireEvent.click(await screen.findByRole('button', { name: 'Return' }));
		fireEvent.click(await screen.findByRole('button', { name: /all good/i }));
		expect(await screen.findByText('This is already back.')).toBeTruthy();
		expect(screen.queryByRole('dialog')).toBeNull();
	});

	it('empties when the shop turns its counter off', async () => {
		const getCounter = vi.fn().mockResolvedValueOnce(lists()).mockRejectedValue(new ApiError('not_found', 'x', 404));
		show({ getCounter });
		await screen.findByText(/Helmet/);
		document.dispatchEvent(new Event('visibilitychange'));
		await waitFor(() => expect(screen.queryByText(/Helmet/)).toBeNull());
	});

	it('says when nothing is known by that name', async () => {
		show({ scanCounter: vi.fn().mockResolvedValue({ type: 'none', text: 'zz', piece: null, movement: null, lines: [], movements: [] }) });
		await screen.findByText(/Helmet/);
		search('zz');
		expect(await screen.findByText(/zz is not known/)).toBeTruthy();
	});
});

describe('a move is sent once', () => {
	it('is not repeated when the answer is lost, as a reading is', async () => {
		const fetchFn = vi.fn().mockRejectedValue(new Error('gone'));
		const client = new ApiClient('https://shop.example', 't', fetchFn);
		await expect(client.handOver({ line: 1, quantity: 1 })).rejects.toThrow();
		expect(fetchFn).toHaveBeenCalledTimes(1);
	});
});
