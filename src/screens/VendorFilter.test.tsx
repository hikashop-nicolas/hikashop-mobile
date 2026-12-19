// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { I18nProvider } from '../i18n';
import { StoreContext } from '../app/store-context';
import { useVendorFilter } from '../app/vendor-filter';
import { VendorFilterChips, VendorFilterPanel } from './VendorFilter';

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
afterEach(() => { cleanup(); sessionStorage.clear(); });

function Listing() {
	const f = useVendorFilter('orders');
	const loc = useLocation();
	return (
		<>
			<VendorFilterChips f={f} />
			<VendorFilterPanel f={f} />
			<output data-testid="vendor">{f.vendor.id}</output>
			<output data-testid="query">{loc.search}</output>
		</>
	);
}

function show(path: string, market = true) {
	const getMarketVendors = vi.fn().mockResolvedValue({ items: [
		{ id: 3, name: 'Atelier Blum', email: '', published: true, created: 0, image: '', due: [] },
		{ id: 5, name: 'Studio Verde', email: '', published: true, created: 0, image: '', due: [] },
	], total: 2, start: 0, limit: 30 });
	const value = {
		client: { getMarketVendors },
		active: { id: 's1', capabilities: { market }, scopes: ['read'] }, ready: true,
	} as unknown as NonNullable<React.ContextType<typeof StoreContext>>;
	render(
		<MemoryRouter initialEntries={[path]}>
			<I18nProvider>
				<StoreContext.Provider value={value}>
					<Routes><Route path="/orders" element={<Listing />} /></Routes>
				</StoreContext.Provider>
			</I18nProvider>
		</MemoryRouter>,
	);
	return getMarketVendors;
}

describe('VendorFilter', () => {
	it('is not offered without HikaMarket', () => {
		show('/orders?vendor=3', false);
		expect(screen.queryByRole('button', { name: /Vendor/ })).toBeNull();
		expect(screen.getByTestId('vendor').textContent).toBe('0');
	});

	it('picks a vendor from the list, then clears it', async () => {
		const list = show('/orders');
		fireEvent.click(screen.getByRole('button', { name: /Vendor/ }));
		fireEvent.click(await screen.findByRole('button', { name: 'Studio Verde' }));
		expect(screen.getByTestId('vendor').textContent).toBe('5');
		expect(list).toHaveBeenCalledWith({ search: undefined, limit: 30 });
		expect(screen.getByRole('button', { name: /Studio Verde/ })).toBeTruthy();
		fireEvent.click(screen.getByRole('button', { name: /All vendors/ }));
		expect(screen.getByTestId('vendor').textContent).toBe('0');
	});

	it('takes the vendor a vendor page links with, and drops it from the address', () => {
		show('/orders?vendor=3&vendorName=Atelier%20Blum');
		expect(screen.getByTestId('vendor').textContent).toBe('3');
		expect(screen.getByRole('button', { name: /Atelier Blum/ })).toBeTruthy();
		expect(screen.getByTestId('query').textContent).toBe('');
	});
});
