// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { I18nProvider } from '../i18n';
import { StoreContext } from '../app/store-context';
import { Serials } from './Serials';
import { ApiClient } from '../core';
import type { SerialDetail, SerialPack, SerialScan } from '../core';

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

const pack = (over: Partial<SerialPack> = {}): SerialPack => ({
	id: 1, name: 'Workshop tickets', published: true, free: 3, assigned: 4, used: 1, other: 0, total: 8, stock_notify: 5, low: true, consumable: true, generated: false, ...over,
});
const serial = (over: Partial<SerialDetail> = {}): SerialDetail => ({
	id: 7, code: 'GLZ-1', pack: { id: 1, name: 'Workshop tickets' }, status: 'assigned', status_text: 'Assigned', tone: 'success', assigned: 1, used: null,
	consumable: true, order: { id: 30, number: 'B30', open: true }, customer: { id: 4, name: 'Anna Martin', open: true }, product: null, history: [], extra: [], ...over,
});
const scan = (over: Partial<SerialScan> = {}): SerialScan => ({ result: 'valid', tone: 'success', text: 'Valid', code: 'GLZ-1', serial: serial(), ...over });

function show(client: Partial<ApiClient>, scopes = ['read', 'write']) {
	const value = {
		client: { getSerialPacks: vi.fn().mockResolvedValue([pack()]), findSerials: vi.fn().mockResolvedValue({ items: [], exact: false }), ...client },
		active: { id: 's1', scopes, permissions: { serial: { view: true, manage: true, delete: false } } }, ready: true,
	} as unknown as NonNullable<React.ContextType<typeof StoreContext>>;
	render(<MemoryRouter><I18nProvider><StoreContext.Provider value={value}><Serials /></StoreContext.Provider></I18nProvider></MemoryRouter>);
}
const type = (text: string) => {
	const box = screen.getByRole('textbox');
	fireEvent.change(box, { target: { value: text } });
	fireEvent.submit(box.closest('form')!);
};

describe('Serials', () => {
	it('lists the packs with their counts and low stock', async () => {
		show({});
		expect(await screen.findByText('Workshop tickets')).toBeTruthy();
		expect(screen.getByText('3 free · 4 assigned · 1 used')).toBeTruthy();
		expect(screen.getByText('Low stock')).toBeTruthy();
	});

	it('checks and marks used in one step by default', async () => {
		const scanSerial = vi.fn().mockResolvedValue(scan({ result: 'consumed', text: 'Valid, now marked as used' }));
		show({ scanSerial });
		await screen.findByText('Workshop tickets');
		type(' GLZ-1 ');
		expect(await screen.findByText('Valid, now marked as used')).toBeTruthy();
		expect(scanSerial).toHaveBeenCalledWith('GLZ-1', true);
		expect(screen.getByText('Anna Martin')).toBeTruthy();
	});

	it('only checks when the box is off, then marks used on demand', async () => {
		const scanSerial = vi.fn().mockResolvedValue(scan());
		const consumeSerial = vi.fn().mockResolvedValue(scan({ result: 'consumed', text: 'Valid, now marked as used' }));
		show({ scanSerial, consumeSerial });
		await screen.findByText('Workshop tickets');
		fireEvent.click(screen.getByRole('checkbox'));
		type('GLZ-1');
		expect(await screen.findByText('Valid')).toBeTruthy();
		expect(scanSerial).toHaveBeenCalledWith('GLZ-1', false);
		fireEvent.click(screen.getByRole('button', { name: /Mark as used/ }));
		await waitFor(() => expect(consumeSerial).toHaveBeenCalledWith(7));
		expect(await screen.findByText('Valid, now marked as used')).toBeTruthy();
	});

	it('shows a used ticket in red with its date', async () => {
		const scanSerial = vi.fn().mockResolvedValue(scan({ result: 'used', tone: 'danger', text: 'Already used on 18 December', serial: serial({ status: 'used', used: 1766000000, consumable: false }) }));
		show({ scanSerial });
		await screen.findByText('Workshop tickets');
		type('GLZ-1');
		const box = await screen.findByRole('alert');
		expect(box.textContent).toContain('Already used on 18 December');
		expect(screen.queryByRole('button', { name: /Mark as used/ })).toBeNull();
	});

	it('offers the codes that hold an unknown one', async () => {
		const scanSerial = vi.fn().mockResolvedValue(scan({ result: 'unknown', tone: 'danger', text: 'Unknown code: GLZ', code: 'GLZ', serial: null }));
		const findSerials = vi.fn().mockResolvedValue({ items: [serial({ code: 'GLZ-2' })], exact: false });
		show({ scanSerial, findSerials });
		await screen.findByText('Workshop tickets');
		type('GLZ');
		expect(await screen.findByText('GLZ-2')).toBeTruthy();
		expect(findSerials).toHaveBeenCalledWith('GLZ');
	});

	it('a read-only device only checks', async () => {
		const scanSerial = vi.fn().mockResolvedValue(scan());
		show({ scanSerial }, ['read']);
		await screen.findByText('Workshop tickets');
		expect(screen.queryByRole('checkbox')).toBeNull();
		type('GLZ-1');
		await screen.findByText('Valid');
		expect(scanSerial).toHaveBeenCalledWith('GLZ-1', false);
		expect(screen.queryByRole('button', { name: /Mark as used/ })).toBeNull();
	});
});
