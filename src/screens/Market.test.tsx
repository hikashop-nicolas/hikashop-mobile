// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { I18nProvider } from '../i18n';
import { StoreContext } from '../app/store-context';
import { Market } from './Market';
import { MarketVendorScreen } from './MarketVendor';
import { ApiClient } from '../core';
import type { MarketApprovals, MarketVendorDetail, MarketWaitingProduct } from '../core';

beforeAll(() => {
	// jsdom has no scrolling
	Element.prototype.scrollTo = () => {};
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
afterEach(() => { cleanup(); sessionStorage.clear(); });

const product = (over: Partial<MarketWaitingProduct> = {}): MarketWaitingProduct => ({
	id: 12, name: 'Linen apron', code: 'APR-1', published: true, created: 1700000000, image: '', vendor: { id: 3, name: 'Atelier Blum' }, open: true, ...over,
});
const approvals = (over: Partial<MarketApprovals> = {}): MarketApprovals => ({
	products: [product()],
	vendors: [{ id: 9, name: 'Studio Nord', email: 'nord@example.invalid', published: false, created: 1700000000, image: '', due: [] }],
	...over,
});
const vendor = (over: Partial<MarketVendorDetail> = {}): MarketVendorDetail => ({
	id: 3, name: 'Atelier Blum', email: 'blum@example.invalid', published: true, created: 1700000000, image: '',
	due: [{ currency_id: 1, value: 19.75, text: '€19.75', count: 2 }], products: 14, waiting: 1, currency: 'EUR', payments: [], ...over,
});

function show(client: Partial<ApiClient>, path = '/market', scopes = ['read', 'write']) {
	const value = {
		client: { getMarketApprovals: vi.fn().mockResolvedValue(approvals()), ...client },
		active: { id: 's1', scopes, permissions: { market: { view: true, manage: true, delete: false } } }, ready: true,
	} as unknown as NonNullable<React.ContextType<typeof StoreContext>>;
	render(
		<MemoryRouter initialEntries={[path]}>
			<I18nProvider>
				<StoreContext.Provider value={value}>
					<Routes>
						<Route path="/market" element={<Market />} />
						<Route path="/market/vendors/:id" element={<MarketVendorScreen />} />
					</Routes>
				</StoreContext.Provider>
			</I18nProvider>
		</MemoryRouter>,
	);
}

describe('Market', () => {
	it('lists what waits for approval', async () => {
		show({});
		expect(await screen.findByText('Linen apron')).toBeTruthy();
		expect(screen.getByText('1 product to approve')).toBeTruthy();
		expect(screen.getByText('1 vendor to approve')).toBeTruthy();
		expect(screen.getByText('Studio Nord')).toBeTruthy();
	});

	it('approves a product with a message and no email', async () => {
		const decideMarketProduct = vi.fn().mockResolvedValue(product({ waiting: false }));
		show({ decideMarketProduct });
		await screen.findByText('Linen apron');
		fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Welcome aboard' } });
		fireEvent.click(screen.getByRole('checkbox'));
		fireEvent.click(screen.getByRole('button', { name: /Approve/ }));
		expect(await screen.findByText('Approved')).toBeTruthy();
		expect(decideMarketProduct).toHaveBeenCalledWith(12, 'approve', { message: 'Welcome aboard', notify: false });
		expect(screen.queryByRole('button', { name: /Decline/ })).toBeNull();
	});

	it('accepts a vendor waiting for approval', async () => {
		const publishMarketVendor = vi.fn().mockResolvedValue(vendor({ id: 9, published: true }));
		show({ publishMarketVendor });
		fireEvent.click(await screen.findByRole('button', { name: /Accept/ }));
		expect(await screen.findByText('Accepted')).toBeTruthy();
		expect(publishMarketVendor).toHaveBeenCalledWith(9);
	});

	it('only looks from a read-only device', async () => {
		show({}, '/market', ['read']);
		await screen.findByText('Linen apron');
		expect(screen.queryByRole('button', { name: /Approve/ })).toBeNull();
		expect(screen.queryByRole('button', { name: /Accept/ })).toBeNull();
	});

	it('lists the vendors with what is owed, and filters those to pay', async () => {
		const getMarketVendors = vi.fn().mockResolvedValue({ items: [vendor()], total: 1, start: 0, limit: 30 });
		show({ getMarketVendors });
		await screen.findByText('Linen apron');
		fireEvent.click(screen.getByRole('button', { name: 'Vendors' }));
		expect(await screen.findByText('€19.75')).toBeTruthy();
		fireEvent.click(screen.getByRole('button', { name: 'To pay' }));
		await waitFor(() => expect(getMarketVendors).toHaveBeenLastCalledWith(expect.objectContaining({ due: true })));
	});
});

describe('MarketVendorScreen', () => {
	it('records a payment after asking', async () => {
		const paid = { id: 70, number: 'PAY-3', date: 1700000100, status: 'confirmed', status_text: 'Confirmed', total_text: '€19.75' };
		const payMarketVendor = vi.fn().mockResolvedValue(vendor({ due: [], payments: [paid], paid_order: paid }));
		show({ getMarketVendor: vi.fn().mockResolvedValue(vendor()), payMarketVendor }, '/market/vendors/3');
		expect(await screen.findByText('2 sales')).toBeTruthy();
		fireEvent.click(screen.getByRole('button', { name: /Record a payment/ }));
		expect(screen.getByText('Record a payment of €19.75 to Atelier Blum?')).toBeTruthy();
		expect(payMarketVendor).not.toHaveBeenCalled();
		fireEvent.click(screen.getByRole('button', { name: 'Record the payment' }));
		expect(await screen.findByText('Payment PAY-3 of €19.75 recorded')).toBeTruthy();
		expect(payMarketVendor).toHaveBeenCalledWith(3, true);
		expect(screen.getByText('Nothing owed')).toBeTruthy();
		expect(screen.queryByRole('button', { name: /Record a payment/ })).toBeNull();
	});

	it('offers no payment when nothing is owed', async () => {
		show({ getMarketVendor: vi.fn().mockResolvedValue(vendor({ due: [] })) }, '/market/vendors/3');
		expect(await screen.findByText('Nothing owed')).toBeTruthy();
		expect(screen.queryByRole('button', { name: /Record a payment/ })).toBeNull();
	});
});
