import { describe, it, expect } from 'vitest';
import { MemoryKeyValueStore } from './storage';
import { CATALOG_BUCKETS, EMPTY_META, catalogStore, findByCode, loadCatalog, offlineQuote, searchCatalog, staleBuckets, syncCatalog, tilePrice, applyStock } from './pos-catalog';
import type { CatalogApi, CatalogFingerprint, CatalogItem, CatalogPricing } from './pos-catalog';
import { EMPTY_BASKET } from './pos';
import type { Basket } from './pos';

const pricing: CatalogPricing = { currency: 'EUR', zone: 1, round_calculations: 0, decimals: 2, increment: '0.00000', discount_before_tax: 0, floating_tax_prices: 0 };

// Figures as the shop sends them for prices entered with tax: unrounded, 5 decimals.
const tea: CatalogItem = {
	id: 64, parent: 0, name: 'Tea', code: 'TEA', gtin: '3760000000017', quantity: -1, has_variants: false, values: [], image: '',
	price: { name: 'Tea', unit: '10.01000', net: '9.10000', taxes: [{ name: 'vat10', rate: '0.10000', amount: '0.91000', base: '9.10000' }] },
};
const book: CatalogItem = {
	id: 65, parent: 0, name: 'Book', code: 'BOOK', gtin: '', quantity: 3, has_variants: false, values: [], image: '',
	price: { name: 'Book', unit: '3.33000', net: '3.15640', taxes: [{ name: 'vat55', rate: '0.05500', amount: '0.17360', base: '3.15640' }] },
};
const shirt: CatalogItem = { id: 66, parent: 0, name: 'Shirt', code: 'SH', gtin: '', quantity: 5, has_variants: true, values: [], image: '', price: null };
const shirtS: CatalogItem = { ...shirt, id: 130, parent: 66, name: 'Shirt S', code: 'SH-S', gtin: '111', has_variants: false, values: ['S'], price: { name: 'Shirt S', unit: '20.00000', net: '20.00000', taxes: [] } };
const shirtL: CatalogItem = { ...shirtS, id: 194, code: 'SH-L', gtin: '222', values: ['L'], quantity: 0, price: { name: 'Shirt L', unit: '22.00000', net: '22.00000', taxes: [] } };
const items = new Map([tea, book, shirt, shirtS, shirtL].map((i) => [i.id, i]));
const basket = (lines: [number, number][]): Basket => ({ ...EMPTY_BASKET, lines: lines.map(([product, quantity]) => ({ product, quantity, label: '' })) });

describe('pricing a basket offline', () => {
	it('works each line from the unit figures, and the total from the lines without tax plus the taxes', () => {
		const q = offlineQuote(items, basket([[64, 3], [65, 2]]), pricing)!;
		expect(q.lines[0]).toMatchObject({ unit_price: '10.01000', total: '30.03000', taxes: [{ name: 'vat10', base: '27.30000', amount: '2.73000' }] });
		expect(q.lines[1]).toMatchObject({ unit_price: '3.33000', total: '6.66000', taxes: [{ name: 'vat55', base: '6.31000', amount: '0.35000' }] });
		expect(q.taxes).toEqual([
			{ name: 'vat10', rate: '0.10000', base: '27.30000', amount: '2.73000' },
			{ name: 'vat55', rate: '0.05500', base: '6.31000', amount: '0.35000' },
		]);
		expect(q.tax).toBe('3.08000');
		// 27.30 + 6.3128 + 2.73 + 0.3472 = 36.69
		expect(q.total).toBe('36.69000');
	});

	it('sums the lines when nothing is taxed', () => {
		const q = offlineQuote(items, basket([[130, 1], [194, 2]]), pricing)!;
		expect(q.total).toBe('64.00000');
		expect(q.tax).toBe('0.00000');
		expect(q.taxes).toEqual([]);
	});

	it('cannot price what it has no price for, nor a coupon', () => {
		expect(offlineQuote(items, basket([[66, 1]]), pricing)).toBeNull();
		expect(offlineQuote(items, { ...basket([[64, 1]]), coupon: 'SAVE' }, pricing)).toBeNull();
		expect(offlineQuote(items, EMPTY_BASKET, pricing)).toBeNull();
	});

	it('rounds each step when the shop rounds its calculations', () => {
		const q = offlineQuote(items, basket([[65, 2]]), { ...pricing, round_calculations: 1 })!;
		// net 3.16 x 2 + tax 0.17 x 2
		expect(q.total).toBe('6.66000');
		expect(q.tax).toBe('0.34000');
	});
});

describe('finding products', () => {
	it('searches products, not variants, by every word', () => {
		expect(searchCatalog(items, '').map((i) => i.id)).toEqual([65, 66, 64]);
		expect(searchCatalog(items, 'sh').map((i) => i.id)).toEqual([66]);
		expect(searchCatalog(items, '3760000000017').map((i) => i.id)).toEqual([64]);
	});

	it('finds a scanned code on a variant', () => {
		expect(findByCode(items, '222')?.id).toBe(194);
		expect(findByCode(items, 'BOOK')?.id).toBe(65);
		expect(findByCode(items, 'nope')).toBeNull();
	});

	it('shows the lowest variant price as a from price', () => {
		expect(tilePrice(items, shirt)).toEqual({ units: 2000000, from: true });
		expect(tilePrice(items, tea)).toEqual({ units: 1001000, from: false });
	});

	it('takes fresh stock without touching the rest', () => {
		const next = applyStock(items, [[65, 0], [999, 4]]);
		expect(next.get(65)?.quantity).toBe(0);
		expect(next.get(64)).toBe(tea);
	});
});

describe('syncing the copy', () => {
	const hashes = (c: string) => Array.from({ length: CATALOG_BUCKETS }, (_, i) => `${c}${i}`);
	function fp(buckets: string[], global = 'g1'): CatalogFingerprint {
		return { hash: buckets.join('') + global, global, buckets, pricing };
	}
	function api(remote: CatalogFingerprint) {
		const asked: number[][] = [];
		const a: CatalogApi = {
			fingerprint: async () => remote,
			buckets: async (list) => {
				asked.push(list);
				const out: Record<string, { hash: string; rows: CatalogItem[] }> = {};
				for (const b of list) out[String(b)] = { hash: remote.buckets[b], rows: [...items.values()].filter((i) => i.id % 64 === b) };
				return { pricing, buckets: out };
			},
		};
		return { a, asked };
	}

	it('fetches everything the first time, 16 buckets a call', async () => {
		const store = catalogStore(new MemoryKeyValueStore());
		const { a, asked } = api(fp(hashes('a')));
		const r = await syncCatalog(a, store, 's1', () => 5);
		expect(r.fetched).toBe(64);
		expect(asked).toHaveLength(4);
		expect(r.meta.hash).toBe(fp(hashes('a')).hash);
		const { items: got } = await loadCatalog(store, 's1');
		expect(got.size).toBe(5);
	});

	it('fetches only the buckets that moved, and nothing when none did', async () => {
		const store = catalogStore(new MemoryKeyValueStore());
		await syncCatalog(api(fp(hashes('a'))).a, store, 's1');
		const moved = hashes('a');
		moved[1] = 'x1';
		const { a, asked } = api(fp(moved));
		expect((await syncCatalog(a, store, 's1')).fetched).toBe(1);
		expect(asked).toEqual([[1]]);
		const again = api(fp(moved));
		expect((await syncCatalog(again.a, store, 's1')).fetched).toBe(0);
		expect(again.asked).toEqual([]);
	});

	it('fetches everything again when what prices every product moved', () => {
		const local = { ...EMPTY_META, hash: 'h', global: 'g1', buckets: hashes('a') };
		expect(staleBuckets(local, fp(hashes('a'), 'g2'))).toHaveLength(64);
	});
});
