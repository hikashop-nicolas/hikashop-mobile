// @vitest-environment jsdom
//
// What a screen does when the shop answers late, or with something newer than the cache.
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, act } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { I18nProvider } from '../i18n';
import { StoreContext } from '../app/store-context';
import { StatusesProvider } from '../app/statuses';
import { ProductEdit } from './ProductEdit';
import { VariantEdit } from './VariantEdit';
import { OrderDetail } from './OrderDetail';
import { DiscountEdit } from './DiscountEdit';
import { ErrorBoundary } from '../ui/error-boundary';
import { ApiError } from '../core';

beforeAll(() => {
	const store = new Map<string, string>();
	vi.stubGlobal('localStorage', {
		getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, String(v)); },
		removeItem: (k: string) => { store.delete(k); }, clear: () => store.clear(), key: () => null, length: 0,
	});
	vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
});
afterEach(cleanup);

const product = (over: object = {}) => ({
	id: 5, name: 'OLD', code: 'c', description: '', description_type: '', published: true, quantity: 4, msrp: 0, gtin: '', condition: '', weight: 0, weight_unit: 'kg',
	width: 0, height: 0, length: 0, dimension_unit: 'cm', min_per_order: 0, max_per_order: 0, tax_id: 0, manufacturer_id: 0, contact: false, warehouse_id: 0,
	sale_start: 1796857200, sale_end: 0, page_title: '', meta_description: '', keywords: '', canonical: '', alias: '', url: '', access: { mode: 'all', groups: [] },
	categories: [], images: [], files: [], variants: [], characteristics: [], prices: [], custom_fields: {}, custom_field_files: {}, fields: [], tags: [], value_ids: [],
	bundle: [], options: [], related: [], ...over,
});
const meta = { currencies: [], main_currency_id: 1, product_fields: [], taxes: [], warehouses: [], categories: [], manufacturers: [], weight_units: [], dimension_units: [], tags: [] };

function show(path: string, at: string, el: React.ReactNode, client: object, cached: object = {}) {
	const cache = new Proxy({}, { get: (_t, name: string) => (cached as Record<string, unknown>)[name] ?? vi.fn().mockResolvedValue(null) });
	const net = new Proxy({}, { get: (_t, name: string) => (client as Record<string, unknown>)[name] ?? vi.fn().mockRejectedValue(new ApiError('network', 'x', 0)) });
	const value = { client: net, active: { id: 's1', capabilities: {} }, stores: [], cache, ready: true } as unknown as NonNullable<React.ContextType<typeof StoreContext>>;
	render(
		<MemoryRouter initialEntries={[at]}><I18nProvider><StoreContext.Provider value={value}><StatusesProvider>
			<Routes><Route path={path} element={el} /><Route path="*" element={<div>elsewhere</div>} /></Routes>
		</StatusesProvider></StoreContext.Provider></I18nProvider></MemoryRouter>,
	);
}
const later = <T,>() => { let done!: (v: T) => void; const p = new Promise<T>((r) => { done = r; }); return { p, done }; };
const inCache = (data: object) => vi.fn().mockResolvedValue({ data, fetchedAt: 1 });

describe('a product changed on the site since it was cached', () => {
	it('shows what the shop has now', async () => {
		const net = later<object>();
		show('/products/:id', '/products/5', <ProductEdit />, { getProduct: () => net.p, getProductMeta: async () => meta }, { getProduct: inCache(product()) });
		await screen.findByDisplayValue('OLD');
		await act(async () => { net.done(product({ name: 'NEW' })); });
		expect(await screen.findByDisplayValue('NEW')).toBeTruthy();
	});
	it('keeps what was typed, and sends only that', async () => {
		const net = later<object>();
		const updateProduct = vi.fn().mockImplementation(async () => product({ name: 'NEW', code: 'typed' }));
		const setProductCategories = vi.fn();
		show('/products/:id', '/products/5', <ProductEdit />, { getProduct: () => net.p, getProductMeta: async () => meta, updateProduct, setProductCategories }, { getProduct: inCache(product()) });
		await screen.findByDisplayValue('OLD');
		fireEvent.change(screen.getByDisplayValue('c'), { target: { value: 'typed' } });
		await act(async () => { net.done(product({ name: 'NEW' })); });
		fireEvent.click(screen.getByRole('button', { name: /save/i }));
		await waitFor(() => expect(updateProduct).toHaveBeenCalledTimes(1));
		// not the old name, and not the sale date, which would move to midnight
		expect(updateProduct.mock.calls[0][1]).toEqual({ code: 'typed' });
		expect(setProductCategories).not.toHaveBeenCalled();
	});
	it('does not send the stock of a variant that was not touched', async () => {
		const updateVariant = vi.fn().mockResolvedValue(product({ id: 9 }));
		show('/products/:id/variants/:vid', '/products/5/variants/9', <VariantEdit />, { getProduct: async (id: number) => product({ id, code: 'v' }), getProductMeta: async () => meta, updateVariant });
		fireEvent.change(await screen.findByDisplayValue('v'), { target: { value: 'v2' } });
		fireEvent.click(screen.getByRole('button', { name: /save/i }));
		await waitFor(() => expect(updateVariant).toHaveBeenCalledWith(5, 9, { code: 'v2' }));
	});
});

const order = (over: object = {}) => ({
	id: 1, number: 'A1', status: 'confirmed', created: 1, modified: 1, currency_id: 1, totals: { total: 10, discount: 0, shipping: 0, payment: 0, tax: 0 }, customer: { name: 'First', email: 'a@b.c' },
	payment_method: '', shipping_method: '', invoice_number: '', invoice_created: 0, items: [{ id: 10, name: 'Bike', code: 'b', quantity: 1, price: 10, editable: true }], billing_address: null, shipping_address: null,
	history: [], fields: [], custom_fields: {}, custom_field_files: {}, fees: { payment: {}, shipping: {}, discount: {} }, tax_rates: [], ...over,
});

describe('the settings of a plugin', () => {
	const group = (value: string) => [{ key: 'booking', title: 'Booking', fields: [{ namekey: 'use', type: 'boolean', raw_type: 'boolean', label: 'Use', default: '', required: false, readonly: false, description: '', multiple: false, upload_dir: '', allowed_extensions: '', date_format: '', options: [{ value: '1', label: 'Yes' }, { value: '0', label: 'No' }], value }] }];
	it('show what the shop says, even when the cache knew of none', async () => {
		const net = later<object>();
		show('/products/:id', '/products/5', <ProductEdit />, { getProduct: () => net.p, getProductMeta: async () => meta }, { getProduct: inCache(product()) });
		await screen.findByDisplayValue('OLD');
		await act(async () => { net.done(product({ extensions: group('1') })); });
		expect((await screen.findByLabelText('Use') as HTMLSelectElement).value).toBe('1');
	});
	it('save the categories even when they are refused', async () => {
		const setProductCategories = vi.fn().mockResolvedValue([{ id: 3, name: 'x' }]);
		const updateProduct = vi.fn().mockRejectedValue(new ApiError('invalid_extensions', 'x', 400, { booking: { use: 'No way' } }));
		show('/products/:id', '/products/5', <ProductEdit />, { getProduct: async () => product({ extensions: group('1') }), getProductMeta: async () => meta, updateProduct, setProductCategories });
		fireEvent.change(await screen.findByLabelText('Use'), { target: { value: '0' } });
		fireEvent.click(screen.getByRole('button', { name: /save/i }));
		await waitFor(() => expect(updateProduct).toHaveBeenCalledWith(5, { extensions: { booking: { use: '0' } } }));
		expect(await screen.findByText('No way')).toBeTruthy();
	});
});

describe('an order', () => {
	it('is not put back by an answer asked before the change', async () => {
		const net = later<object>();
		const putOrderDetail = vi.fn().mockResolvedValue(null);
		show('/orders/:id', '/orders/1', <OrderDetail />, {
			getOrder: () => net.p,
			setOrderProductQuantity: async () => ({ id: 1, items: [{ ...order().items[0], quantity: 7 }], totals: order().totals }),
		}, { getOrderDetail: inCache(order()), putOrderDetail });
		fireEvent.click(await screen.findByRole('button', { name: /increase/i }));
		expect(await screen.findByText('7')).toBeTruthy();
		await act(async () => { net.done(order()); });
		expect(screen.getByText('7')).toBeTruthy();
		expect(putOrderDetail).toHaveBeenCalledTimes(1);
	});
});

describe('the parcels of an order', () => {
	const shipments = {
		parcels: [{ id: 13, created: 1796929050, state: 'shipped', carrier: 'Colissimo', source: 'manual', notified: true,
			tracking: [{ number: '6A12345678901', url: 'https://tracking.example/6A12345678901' }],
			items: [{ line_id: 93, name: 'Over-Ear Headphones', quantity: 2 }] }],
		remaining: [{ line_id: 94, name: 'Merino Socks', quantity: 1 }],
	};
	it('are not shown by a shop that does not record them', async () => {
		show('/orders/:id', '/orders/1', <OrderDetail />, { getOrder: async () => order({ shipments: null }) }, { getOrderDetail: inCache(order({ shipments: null })) });
		await screen.findByText(/Total/);
		expect(screen.queryByRole('region', { name: 'Parcels' })).toBeNull();
		expect(screen.queryByRole('button', { name: /new parcel/i })).toBeNull();
	});
	it('list each parcel with its tracking link and what is left', async () => {
		show('/orders/:id', '/orders/1', <OrderDetail />, { getOrder: async () => order({ shipments }) }, { getOrderDetail: inCache(order({ shipments })) });
		const region = await screen.findByRole('region', { name: 'Parcels' });
		expect(region.textContent).toContain('Colissimo · Shipped');
		expect(region.textContent).toContain('2 × Over-Ear Headphones');
		expect(screen.getByRole('link', { name: '6A12345678901' }).getAttribute('href')).toBe('https://tracking.example/6A12345678901');
		expect(region.textContent).toContain('Still to ship: 1 × Merino Socks');
	});
	it('record a new parcel and read the order again', async () => {
		const createOrderShipment = vi.fn().mockResolvedValue({ id: 14, status: 'shipped', notified: true });
		const getOrder = vi.fn().mockResolvedValue(order({ shipments }));
		show('/orders/:id', '/orders/1', <OrderDetail />, { getOrder, createOrderShipment }, { getOrderDetail: inCache(order({ shipments })) });
		fireEvent.click(await screen.findByRole('button', { name: /new parcel/i }));
		fireEvent.change(screen.getByLabelText('Carrier'), { target: { value: 'Colissimo' } });
		fireEvent.change(screen.getByLabelText('Tracking number'), { target: { value: '6A00000000000' } });
		fireEvent.click(screen.getByRole('button', { name: /record the parcel/i }));
		await waitFor(() => expect(createOrderShipment).toHaveBeenCalledWith(1, {
			items: [{ line_id: 94, quantity: 1 }], notify: true, carrier: 'Colissimo', tracking: [{ number: '6A00000000000', url: '' }],
		}));
		await waitFor(() => expect(getOrder.mock.calls.length).toBeGreaterThan(1));
		expect(screen.queryByRole('dialog')).toBeNull();
	});
	it('show the shop\'s reason when it refuses the parcel', async () => {
		const createOrderShipment = vi.fn().mockRejectedValue(new ApiError('refused', 'Every product of this order is already in a parcel.', 400));
		show('/orders/:id', '/orders/1', <OrderDetail />, { getOrder: async () => order({ shipments }), createOrderShipment }, { getOrderDetail: inCache(order({ shipments })) });
		fireEvent.click(await screen.findByRole('button', { name: /new parcel/i }));
		fireEvent.click(screen.getByRole('button', { name: /record the parcel/i }));
		expect((await screen.findByRole('alert')).textContent).toBe('Every product of this order is already in a parcel.');
	});
});

describe('a discount that can not be read', () => {
	it('shows no form: saving it empty would erase the discount', async () => {
		show('/discounts/:id/edit', '/discounts/5/edit', <DiscountEdit />, {});
		expect(await screen.findByText(/could not reach/i)).toBeTruthy();
		expect(screen.queryByRole('button', { name: /save/i })).toBeNull();
	});
});

describe('a screen that fails to draw', () => {
	it('says so and leaves the rest of the app', () => {
		const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
		const Bad = () => { throw new Error('shape'); };
		render(<MemoryRouter><I18nProvider><nav>menu</nav><ErrorBoundary><Bad /></ErrorBoundary></I18nProvider></MemoryRouter>);
		expect(screen.getByText('menu')).toBeTruthy();
		expect(screen.getByRole('alert')).toBeTruthy();
		quiet.mockRestore();
	});
});
