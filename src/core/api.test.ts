import { describe, it, expect } from 'vitest';
import { ApiClient } from './api';
import type { FetchLike } from './api';

const jsonResponse = (body: unknown, status = 200): Response =>
	new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const respondWith = (body: unknown, status = 200): FetchLike => async () => jsonResponse(body, status);

describe('ApiClient', () => {
	it('getSite returns the envelope data', async () => {
		const site = { app: 'hikashop-connector', cms: { name: 'joomla' } };
		const c = new ApiClient('http://x', 'tok', respondWith({ data: site, meta: null, error: null }));
		expect((await c.getSite()).cms.name).toBe('joomla');
	});

	it('getOrders maps meta into pagination', async () => {
		const c = new ApiClient('http://x', 'tok', respondWith({ data: [{ id: 1 }], meta: { total: 16, start: 0, limit: 3 }, error: null }));
		const p = await c.getOrders({ limit: 3 });
		expect(p.total).toBe(16);
		expect(p.items.length).toBe(1);
		expect(p.limit).toBe(3);
	});

	it('throws ApiError on an error envelope, carrying code + status', async () => {
		const c = new ApiClient('http://x', null, respondWith({ data: null, error: { code: 'unauthorized', message: 'no' } }, 401));
		await expect(c.getSite()).rejects.toMatchObject({ name: 'ApiError', code: 'unauthorized', status: 401 });
	});

	it('sends the bearer token and builds the index.php URL', async () => {
		let seenUrl = '';
		let seenAuth: string | undefined;
		const fetchFn: FetchLike = async (url, init) => {
			seenUrl = url;
			seenAuth = (init?.headers as Record<string, string>)?.Authorization;
			return jsonResponse({ data: {}, meta: null });
		};
		await new ApiClient('http://shop/', 'ABC', fetchFn).getSite();
		expect(seenUrl).toBe('http://shop/index.php/hikashop-api/v1/site');
		expect(seenAuth).toBe('Bearer ABC');
	});

	it('unpairPosDevice posts to the till unpair route with its own token', async () => {
		let seen = '';
		const fetchFn: FetchLike = async (url, init) => {
			seen = `${init?.method} ${url} ${(init?.headers as Record<string, string>)?.Authorization}`;
			return jsonResponse({ data: { id: 7, revoked: true }, meta: null, error: null });
		};
		await new ApiClient('http://shop', 'TILL', fetchFn).unpairPosDevice();
		expect(seen).toBe('POST http://shop/index.php/hikashop-api/v1/pos/device/unpair Bearer TILL');
	});

	it('getOrders builds a query string from filters', async () => {
		let seenUrl = '';
		const fetchFn: FetchLike = async (url) => {
			seenUrl = url;
			return jsonResponse({ data: [], meta: { total: 0 } });
		};
		await new ApiClient('http://shop', 't', fetchFn).getOrders({ limit: 20, status: 'confirmed', search: '' });
		expect(seenUrl).toContain('limit=20');
		expect(seenUrl).toContain('status=confirmed');
		expect(seenUrl).not.toContain('search='); // empty filters are dropped
	});

	it('pair posts code + device_name and returns the token (no auth header)', async () => {
		let seenBody: Record<string, string> = {};
		let hadAuth = false;
		const fetchFn: FetchLike = async (_url, init) => {
			seenBody = JSON.parse(String(init?.body));
			hadAuth = 'Authorization' in ((init?.headers as Record<string, string>) ?? {});
			return jsonResponse({ data: { token: 'T', scopes: ['read'], device_id: 5 }, meta: null });
		};
		const r = await ApiClient.pair('http://shop', 'K7P-4M2-9RX', 'Pixel', 'android', fetchFn);
		expect(r.token).toBe('T');
		expect(seenBody.code).toBe('K7P-4M2-9RX');
		expect(seenBody.device_name).toBe('Pixel');
		expect(hadAuth).toBe(false);
	});

	it('setOrderStatus posts the status/notify/reason and returns the result', async () => {
		let seenUrl = '';
		let seenBody: Record<string, unknown> = {};
		const fetchFn: FetchLike = async (url, init) => {
			seenUrl = url;
			seenBody = JSON.parse(String(init?.body));
			return jsonResponse({ data: { id: 5, status: 'shipped', changed: true, notified: true }, meta: null });
		};
		const r = await new ApiClient('http://shop', 'tok', fetchFn).setOrderStatus(5, 'shipped', { notify: true, reason: 'Sent' });
		expect(seenUrl).toBe('http://shop/index.php/hikashop-api/v1/orders/5/status');
		expect(seenBody).toEqual({ status: 'shipped', notify: true, reason: 'Sent' });
		expect(r.changed).toBe(true);
		expect(r.notified).toBe(true);
	});

	it('getOrderShipments reads the parcels and what is left', async () => {
		let seen = '';
		const data = {
			parcels: [{ id: 13, created: 1796929050, state: 'shipped', carrier: 'Colissimo', source: 'manual', notified: true,
				tracking: [{ number: '6A12345678901', url: 'https://tracking.example/6A12345678901' }],
				items: [{ line_id: 93, name: 'Over-Ear Headphones', quantity: 2 }] }],
			remaining: [{ line_id: 94, name: 'Merino Socks', quantity: 1 }],
		};
		const fetchFn: FetchLike = async (url, init) => { seen = `${init?.method} ${url}`; return jsonResponse({ data, meta: null, error: null }); };
		const r = await new ApiClient('http://shop', 'tok', fetchFn).getOrderShipments(39);
		expect(seen).toBe('GET http://shop/index.php/hikashop-api/v1/orders/39/shipments');
		expect(r.parcels[0].tracking[0].number).toBe('6A12345678901');
		expect(r.remaining).toEqual([{ line_id: 94, name: 'Merino Socks', quantity: 1 }]);
	});

	it('getOrderShipments says not_supported on a shop before 6.9.0', async () => {
		const c = new ApiClient('http://shop', 'tok', respondWith({ data: null, error: { code: 'not_supported', message: 'Needs HikaShop 6.9.0.' } }, 501));
		await expect(c.getOrderShipments(39)).rejects.toMatchObject({ code: 'not_supported', status: 501 });
	});

	it('createOrderShipment posts the parcel once and returns the new status', async () => {
		let calls = 0;
		let seenUrl = '';
		let seenBody: Record<string, unknown> = {};
		const fetchFn: FetchLike = async (url, init) => {
			calls++;
			seenUrl = url;
			seenBody = JSON.parse(String(init?.body));
			return jsonResponse({ data: { id: 40, status: 'shipped', notified: false }, meta: null, error: null });
		};
		const parcel = { items: [{ line_id: 101, quantity: 1 }], carrier: 'Colissimo', tracking: [{ number: '6A00000000000', url: '' }], notify: false };
		const r = await new ApiClient('http://shop', 'tok', fetchFn).createOrderShipment(41, parcel);
		expect(seenUrl).toBe('http://shop/index.php/hikashop-api/v1/orders/41/shipments');
		expect(seenBody).toEqual(parcel);
		expect(r).toEqual({ id: 40, status: 'shipped', notified: false });
		expect(calls).toBe(1);
	});

	it('createOrderShipment is never sent twice, since the parcel may have been recorded', async () => {
		let calls = 0;
		const fetchFn: FetchLike = async () => { calls++; return jsonResponse({ data: null, error: null }, 503); };
		await expect(new ApiClient('http://shop', 'tok', fetchFn).createOrderShipment(41, {})).rejects.toBeTruthy();
		expect(calls).toBe(1);
	});

	it('createOrderShipment carries the shop\'s reason for a refusal', async () => {
		const c = new ApiClient('http://shop', 'tok', respondWith({ data: null, error: { code: 'refused', message: 'A quantity is more than what is left to ship of its product.' } }, 400));
		await expect(c.createOrderShipment(41, { items: [{ line_id: 101, quantity: 9 }] }))
			.rejects.toMatchObject({ code: 'refused', status: 400, message: 'A quantity is more than what is left to ship of its product.' });
	});

	it('getProducts maps meta into pagination and builds the search query', async () => {
		let seenUrl = '';
		const fetchFn: FetchLike = async (url) => {
			seenUrl = url;
			return jsonResponse({ data: [{ id: 1 }], meta: { total: 4, start: 0, limit: 30 } });
		};
		const p = await new ApiClient('http://shop', 't', fetchFn).getProducts({ search: 'shirt', limit: 30 });
		expect(seenUrl).toContain('products?');
		expect(seenUrl).toContain('search=shirt');
		expect(p.total).toBe(4);
		expect(p.items.length).toBe(1);
	});

	it('setProductStock posts the quantity to the stock endpoint', async () => {
		let seenUrl = '';
		let seenBody: Record<string, unknown> = {};
		const fetchFn: FetchLike = async (url, init) => {
			seenUrl = url;
			seenBody = JSON.parse(String(init?.body));
			return jsonResponse({ data: { id: 7, quantity: -1 }, meta: null });
		};
		const r = await new ApiClient('http://shop', 't', fetchFn).setProductStock(7, -1);
		expect(seenUrl).toBe('http://shop/index.php/hikashop-api/v1/products/7/stock');
		expect(seenBody).toEqual({ quantity: -1 });
		expect(r.quantity).toBe(-1);
	});

	it('browseMedia builds the folder + type query', async () => {
		let seenUrl = '';
		const fetchFn: FetchLike = async (url) => { seenUrl = url; return jsonResponse({ data: { folder: 'season', folders: [], images: [] }, meta: null }); };
		const r = await new ApiClient('http://shop', 't', fetchFn).browseMedia('season', 'file');
		expect(seenUrl).toContain('media/browse?');
		expect(seenUrl).toContain('folder=season');
		expect(seenUrl).toContain('type=file');
		expect(r.folder).toBe('season');
	});

	it('attachProductMedia posts the path to the images endpoint', async () => {
		let seenUrl = ''; let seenBody: Record<string, unknown> = {}; let seenMethod = '';
		const fetchFn: FetchLike = async (url, init) => { seenUrl = url; seenMethod = String(init?.method); seenBody = JSON.parse(String(init?.body)); return jsonResponse({ data: { id: 9, name: 'a.png' }, meta: null }); };
		await new ApiClient('http://shop', 't', fetchFn).attachProductMedia(5, 'images', { path: 'season/a.png', name: 'a.png' });
		expect(seenUrl).toBe('http://shop/index.php/hikashop-api/v1/products/5/images');
		expect(seenMethod).toBe('POST');
		expect(seenBody).toEqual({ path: 'season/a.png', name: 'a.png' });
	});

	it('updateProductFile PUTs the options to the file endpoint', async () => {
		let seenUrl = ''; let seenMethod = ''; let seenBody: Record<string, unknown> = {};
		const fetchFn: FetchLike = async (url, init) => { seenUrl = url; seenMethod = String(init?.method); seenBody = JSON.parse(String(init?.body)); return jsonResponse({ data: { id: 3 }, meta: null }); };
		await new ApiClient('http://shop', 't', fetchFn).updateProductFile(5, 3, { name: 'x', access: { mode: 'all', groups: [] } });
		expect(seenUrl).toBe('http://shop/index.php/hikashop-api/v1/products/5/files/3');
		expect(seenMethod).toBe('PUT');
		expect(seenBody).toEqual({ name: 'x', access: { mode: 'all', groups: [] } });
	});

	it('setProductMediaOrder PUTs the ordered ids', async () => {
		let seenUrl = ''; let seenBody: Record<string, unknown> = {};
		const fetchFn: FetchLike = async (url, init) => { seenUrl = url; seenBody = JSON.parse(String(init?.body)); return jsonResponse({ data: { images: [], files: [] }, meta: null }); };
		await new ApiClient('http://shop', 't', fetchFn).setProductMediaOrder(5, { images: [3, 1, 2] });
		expect(seenUrl).toBe('http://shop/index.php/hikashop-api/v1/products/5/media/order');
		expect(seenBody).toEqual({ images: [3, 1, 2] });
	});

	it('retries a transient 503 and then succeeds', async () => {
		let calls = 0;
		const fetchFn: FetchLike = async () => {
			calls += 1;
			if (calls < 3) return new Response('busy', { status: 503 });
			return jsonResponse({ data: { app: 'ok' }, meta: null });
		};
		const site = await new ApiClient('http://x', 't', fetchFn).getSite();
		expect(calls).toBe(3);
		expect((site as { app?: string }).app).toBe('ok');
	});

	it('wraps a transport failure as ApiError(network)', async () => {
		const fetchFn: FetchLike = async () => {
			throw new Error('boom');
		};
		await expect(new ApiClient('http://x', 't', fetchFn).getSite()).rejects.toMatchObject({ code: 'network' });
	});

	// Regression: the default transport must call the global fetch with the global as receiver.
	// Storing native fetch and invoking it as this.fetchFn(...) passes the ApiClient as `this`,
	// which the real fetch rejects with "Illegal invocation" (every request failed as 'network').
	it('default transport calls global fetch with the correct receiver', async () => {
		const realFetch = globalThis.fetch;
		const receivers: unknown[] = [];
		globalThis.fetch = function (this: unknown) {
			receivers.push(this);
			return Promise.resolve(jsonResponse({ data: { app: 'x' }, meta: null }));
		} as typeof fetch;
		try {
			await new ApiClient('http://shop', 'tok').getSite(); // no fetchFn -> default transport
		} finally {
			globalThis.fetch = realFetch;
		}
		expect(receivers.length).toBe(1);
		expect(receivers[0] === undefined || receivers[0] === globalThis).toBe(true);
	});
});
