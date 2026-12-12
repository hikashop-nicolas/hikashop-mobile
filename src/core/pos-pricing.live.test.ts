// The till's offline prices against the shop's own quote, on a LOCAL TEST shop prepared by
// tools/pos-fixture.php and tools/pos-pricing-fixture.php. Skipped unless POS_LIVE names the JSON
// that tools/pos-fixture.php printed:
//
//   POS_LIVE=/tmp/j6.json npx vitest run src/core/pos-pricing.live.test.ts
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { CATALOG_BUCKETS, catalogStore, loadCatalog, offlinePrice, syncCatalog } from './pos-catalog';
import type { CatalogCoupon, CatalogItem, CatalogPricing } from './index';
import type { Basket, PosQuote } from './pos';
import type { KeyValueStore } from './storage';

const file = process.env.POS_LIVE;
const env = file ? JSON.parse(readFileSync(file, 'utf8')) as { posStoreUrl: string; posToken: string; posOperator: string; posPin: string; posRegister: string } : null;

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
	const res = await fetch(`${env!.posStoreUrl}/index.php/hikashop-api/v1/${path}`, {
		method,
		headers: { Authorization: `Bearer ${env!.posToken}`, 'Content-Type': 'application/json' },
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	const json = await res.json() as { data?: T; error?: { code: string; message: string } };
	if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${json.error?.code} ${json.error?.message}`);
	return json.data as T;
}

function memoryKv(): KeyValueStore {
	const m = new Map<string, string>();
	return {
		get: async (k) => m.get(k) ?? null,
		set: async (k, v) => { m.set(k, v); },
		remove: async (k) => { m.delete(k); },
		keys: async () => [...m.keys()],
	} as KeyValueStore;
}

// What both sides must agree on; the shop's line names may carry markup the copy strips.
function figures(q: PosQuote) {
	return {
		coupon: q.coupon,
		discount: q.discount,
		total: q.total,
		tax: q.tax,
		taxes: q.taxes.map((t) => ({ name: t.name, base: t.base, amount: t.amount })),
		lines: q.lines.map((l) => ({ product: l.product, quantity: l.quantity, unit_price: l.unit_price, total: l.total, taxes: l.taxes })),
	};
}

describe.skipIf(!env)('offline prices against the shop (live)', () => {
	it('prices every basket as the shop quotes it', async () => {
		// A session on the fixture's register, which needs this device's key.
		const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
		const spki = Buffer.from(await crypto.subtle.exportKey('spki', pair.publicKey)).toString('base64');
		await call('POST', 'pos/device/key', { public_key: spki }).catch(() => undefined);
		const registers = await call<{ id: number; code: string }[]>('GET', 'pos/registers');
		const operators = await call<{ id: number; name: string }[]>('GET', 'pos/operators');
		const register = registers.find((r) => r.code === env!.posRegister)!;
		const operator = operators.find((o) => o.name === env!.posOperator)!;
		const session = await call<{ id: number }>('POST', 'pos/sessions', { register_id: register.id, operator_id: operator.id, pin: env!.posPin, opening_float: '0', device_time: Date.now() });
		try {
			const store = catalogStore(memoryKv());
			await syncCatalog({
				fingerprint: () => call('GET', 'pos/catalog/fingerprint'),
				buckets: (list) => call('GET', `pos/catalog?buckets=${list.join(',')}`),
				coupons: () => call('GET', 'pos/catalog/coupons'),
			}, store, 'live');
			const { meta, items, coupons } = await loadCatalog(store, 'live');
			expect(meta.buckets.length).toBe(CATALOG_BUCKETS);
			const byCode = new Map<string, CatalogItem>();
			for (const it of items.values()) byCode.set(it.code, it);
			const id = (code: string) => { const it = byCode.get(`pos_px_${code}`); if (!it) throw new Error(`no ${code}: run tools/pos-pricing-fixture.php --setup`); return it.id; };
			const offline = coupons as CatalogCoupon[];
			expect(offline.some((c) => c.code === 'PXLIMIT' || c.code === 'PXPERUSER')).toBe(false);

			const baskets: [string, [string, number][], string][] = [
				['one of each rate', [['tier', 1], ['book', 1], ['wine', 1]], ''],
				['the first tier', [['tier', 5]], ''],
				['the second tier', [['tier', 12], ['book', 3]], ''],
				['odd cents many times', [['odd', 7], ['book', 2]], ''],
				['variants sharing their parent tier', [['shirt_s', 2], ['shirt_m', 2]], ''],
				['a variant with its own price', [['shirt_l', 3], ['shirt_s', 1]], ''],
				['10% off everything', [['tier', 3], ['book', 4], ['wine', 2]], 'PXPCT10'],
				['3 off', [['tier', 2], ['wine', 1]], 'PXFLAT3'],
				['3 off, taxed', [['tier', 2], ['book', 1]], 'PXFLAT3T'],
				['12% taxed like the products', [['tier', 6], ['book', 3], ['wine', 1]], 'PXPTAX12'],
				['15% on a category', [['tier', 2], ['book', 2], ['wine', 3]], 'PXCAT15'],
				['7% on a category and below', [['odd', 4], ['wine', 1]], 'PXALL7'],
				['20% on one product only', [['book', 5], ['tier', 1]], 'PXBOOK20'],
				['5 off from 30', [['wine', 4], ['tier', 1]], 'PXMIN30'],
				['5% from four products', [['shirt_s', 2], ['shirt_m', 2]], 'PXQTY4'],
			];
			const results: { name: string; offline: unknown; shop: unknown }[] = [];
			for (const [name, lines, coupon] of baskets) {
				const basket: Basket = { lines: lines.map(([c, q]) => ({ product: id(c), quantity: q, label: c })), customer: null, coupon } as Basket;
				const mine = offlinePrice(items, basket, meta.pricing as CatalogPricing, offline);
				const shop = await call<PosQuote>('POST', 'pos/quote', { lines: basket.lines.map((l) => ({ product: l.product, quantity: l.quantity })), customer: 0, coupon });
				results.push({ name, offline: 'quote' in mine ? figures(mine.quote) : mine, shop: figures(shop) });
			}
			// Coupons the till must refuse on its own.
			const refuse: [[string, number][], string, string][] = [
				[[['wine', 1]], 'PXMIN30', 'min_order'],
				[[['shirt_s', 1]], 'PXQTY4', 'min_products'],
				[[['tier', 1]], 'PXCAT15', 'categories'],
				[[['tier', 1]], 'PXFUTURE', 'not_yet'],
				[[['tier', 1]], 'PXLIMIT', 'coupon_unknown'],
			];
			for (const [lines, coupon, reason] of refuse) {
				const basket: Basket = { lines: lines.map(([c, q]) => ({ product: id(c), quantity: q, label: c })), customer: null, coupon } as Basket;
				expect(offlinePrice(items, basket, meta.pricing as CatalogPricing, offline)).toEqual({ refused: reason });
			}
			const differ = results.filter((r) => JSON.stringify(r.offline) !== JSON.stringify(r.shop));
			if (differ.length && process.env.POS_LIVE_DUMP) console.log(JSON.stringify(differ, null, 1));
			expect(differ.map((r) => r.name)).toEqual([]);
			expect(results.length).toBe(baskets.length);
		} finally {
			await call('POST', `pos/sessions/${session.id}/close`, { counted_cash: '0', pin: env!.posPin, override_unsynced: true }).catch(() => undefined);
		}
	}, 120000);
});
