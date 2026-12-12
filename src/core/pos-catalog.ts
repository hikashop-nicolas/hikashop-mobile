// The till's copy of the catalogue (MOBILE_POS_PLAN.md, Catalogue sync): which buckets are stale
// against the shop's fingerprint, and how a basket is priced from the copy when the shop cannot be
// reached, the way HikaShop's cart prices it. No React, no network.

import { fromUnits, roundUnits, toUnits } from './pos';
import type { Basket, PosQuote } from './pos';
import type { KeyValueStore } from './storage';

export const CATALOG_BUCKETS = 64;
export const CATALOG_BUCKETS_PER_CALL = 16;

export interface CatalogPricing {
	currency: string;
	zone: number;
	round_calculations: number;
	decimals: number;
	increment: string;
	discount_before_tax: number;
	floating_tax_prices: number;
}

// One product at one of each, unrounded: unit with tax, unit without, and each tax of the unit.
export interface CatalogPrice {
	name: string;
	unit: string;
	net: string;
	taxes: { name: string; rate: string; amount: string; base: string }[];
}

export interface CatalogItem {
	id: number;
	parent: number;
	name: string;
	code: string;
	gtin: string;
	quantity: number;
	has_variants: boolean;
	values: string[];
	image: string;
	// null: the shop has no price for it, so it cannot be sold offline.
	price: CatalogPrice | null;
}

export interface CatalogFingerprint {
	hash: string;
	global: string;
	buckets: string[];
	pricing: CatalogPricing;
}

export interface CatalogMeta {
	hash: string;
	global: string;
	buckets: string[];
	pricing: CatalogPricing | null;
	syncedAt: number;
}

export const EMPTY_META: CatalogMeta = { hash: '', global: '', buckets: [], pricing: null, syncedAt: 0 };

// The buckets to fetch again: all of them when what prices everything moved.
export function staleBuckets(local: CatalogMeta, remote: CatalogFingerprint): number[] {
	if (local.hash === remote.hash && local.buckets.length === CATALOG_BUCKETS) return [];
	const all = local.global !== remote.global || local.buckets.length !== CATALOG_BUCKETS;
	const out: number[] = [];
	for (let b = 0; b < CATALOG_BUCKETS; b++) if (all || local.buckets[b] !== remote.buckets[b]) out.push(b);
	return out;
}

export function chunk<T>(list: T[], size: number): T[][] {
	const out: T[][] = [];
	for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
	return out;
}

// ---- the copy on the device ----

export interface CatalogStore {
	meta(storeId: string): Promise<CatalogMeta>;
	putMeta(storeId: string, meta: CatalogMeta): Promise<void>;
	bucket(storeId: string, b: number): Promise<CatalogItem[]>;
	putBucket(storeId: string, b: number, rows: CatalogItem[]): Promise<void>;
	clear(storeId: string): Promise<void>;
}

export function catalogStore(kv: KeyValueStore): CatalogStore {
	const read = async <T>(k: string, fallback: T): Promise<T> => {
		const raw = await kv.get(k);
		if (!raw) return fallback;
		try { return JSON.parse(raw) as T; } catch { return fallback; }
	};
	return {
		meta: (id) => read(`${id}.meta`, EMPTY_META),
		putMeta: (id, m) => kv.set(`${id}.meta`, JSON.stringify(m)),
		bucket: (id, b) => read(`${id}.b${b}`, [] as CatalogItem[]),
		putBucket: (id, b, rows) => kv.set(`${id}.b${b}`, JSON.stringify(rows)),
		async clear(id) {
			for (const k of await kv.keys()) if (k.startsWith(`${id}.`)) await kv.remove(k);
		},
	};
}

export interface CatalogApi {
	fingerprint(): Promise<CatalogFingerprint>;
	buckets(list: number[]): Promise<{ pricing: CatalogPricing; buckets: Record<string, { hash: string; rows: CatalogItem[] }> }>;
}

// Bring the copy up to date: one call when nothing changed, the changed buckets otherwise. The
// meta is written last, so a sync cut half way is finished by the next one.
export async function syncCatalog(api: CatalogApi, store: CatalogStore, storeId: string, now = Date.now): Promise<{ meta: CatalogMeta; fetched: number }> {
	const local = await store.meta(storeId);
	const remote = await api.fingerprint();
	const stale = staleBuckets(local, remote);
	const hashes = local.buckets.length === CATALOG_BUCKETS ? local.buckets.slice() : new Array<string>(CATALOG_BUCKETS).fill('');
	for (const part of chunk(stale, CATALOG_BUCKETS_PER_CALL)) {
		const got = await api.buckets(part);
		for (const b of part) {
			const data = got.buckets[String(b)];
			if (!data) continue;
			await store.putBucket(storeId, b, data.rows);
			hashes[b] = data.hash;
		}
	}
	// The hashes read with the rows win; any that moved meanwhile are caught by the next sync.
	const same = hashes.every((h, i) => h === remote.buckets[i]);
	const meta: CatalogMeta = { hash: same ? remote.hash : '', global: remote.global, buckets: hashes, pricing: remote.pricing, syncedAt: now() };
	await store.putMeta(storeId, meta);
	return { meta, fetched: stale.length };
}

export async function loadCatalog(store: CatalogStore, storeId: string): Promise<{ meta: CatalogMeta; items: Map<number, CatalogItem> }> {
	const meta = await store.meta(storeId);
	const items = new Map<number, CatalogItem>();
	if (!meta.pricing) return { meta, items };
	for (let b = 0; b < CATALOG_BUCKETS; b++) for (const it of await store.bucket(storeId, b)) items.set(it.id, it);
	return { meta, items };
}

// ---- finding things in it ----

export function variantsOf(items: Map<number, CatalogItem>, parent: number): CatalogItem[] {
	const out: CatalogItem[] = [];
	for (const it of items.values()) if (it.parent === parent) out.push(it);
	return out.sort((a, b) => a.id - b.id);
}

// What the grid shows: products, not their variants, matching every word in name, code or barcode.
export function searchCatalog(items: Map<number, CatalogItem>, query: string, limit = 48): CatalogItem[] {
	const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
	const out: CatalogItem[] = [];
	for (const it of items.values()) {
		if (it.parent > 0) continue;
		if (!it.has_variants && !it.price) continue;
		const hay = `${it.name} ${it.code} ${it.gtin}`.toLowerCase();
		if (words.every((w) => hay.includes(w))) out.push(it);
	}
	out.sort((a, b) => a.name.localeCompare(b.name));
	return out.slice(0, limit);
}

// A scanned code: a barcode first, then a product code, on products and variants alike.
export function findByCode(items: Map<number, CatalogItem>, code: string): CatalogItem | null {
	const c = code.trim();
	if (!c) return null;
	let byCode: CatalogItem | null = null;
	for (const it of items.values()) {
		if (it.gtin && it.gtin === c) return it;
		if (!byCode && it.code === c) byCode = it;
	}
	return byCode;
}

// The lowest price of a product, or of its variants: what a tile shows.
export function tilePrice(items: Map<number, CatalogItem>, it: CatalogItem): { units: number; from: boolean } | null {
	if (!it.has_variants) return it.price ? { units: toUnits(it.price.unit), from: false } : null;
	let min: number | null = null;
	let distinct = false;
	for (const v of variantsOf(items, it.id)) {
		if (!v.price) continue;
		const u = toUnits(v.price.unit);
		if (min !== null && u !== min) distinct = true;
		if (min === null || u < min) min = u;
	}
	return min === null ? null : { units: min, from: distinct };
}

export function variantLabel(parent: CatalogItem | undefined, v: CatalogItem): string {
	const values = v.values.join(' / ') || v.code;
	return parent ? `${parent.name}: ${values}` : v.name || values;
}

export function applyStock(items: Map<number, CatalogItem>, stock: [number, number][]): Map<number, CatalogItem> {
	const next = new Map(items);
	for (const [id, q] of stock) {
		const it = next.get(id);
		if (it && it.quantity !== q) next.set(id, { ...it, quantity: q });
	}
	return next;
}

// ---- pricing a basket offline ----

// HikaShop's round(): nothing while calculating unless round_calculations says so, then to the
// currency's decimals, or its cash increment in mode 1.
function shopRound(units: number, p: CatalogPricing): number {
	if (!p.round_calculations) return units;
	const inc = toUnits(p.increment);
	if (inc > 0 && p.round_calculations !== 2) return roundUnits(units, inc);
	return roundUnits(units, 10 ** Math.max(0, 5 - p.decimals));
}

// The quote the shop would give for this basket, worked out from the copy: each line from the
// unit figures times the quantity, the sale's taxes per rate from the lines, the total as the
// lines without tax plus the taxes, every figure rounded to the coin at the end. Null when a line
// has no price in the copy, or a coupon is on the basket (the shop alone can check one).
export function offlineQuote(items: Map<number, CatalogItem>, b: Basket, p: CatalogPricing): PosQuote | null {
	if (!b.lines.length || b.coupon.trim()) return null;
	const step = 10 ** Math.max(0, 5 - p.decimals);
	const S = (u: number) => roundUnits(u, step);
	const rates = new Map<string, { rate: string; amount: number; base: number }>();
	let net = 0;
	let gross = 0;
	const lines: PosQuote['lines'] = [];
	for (const l of b.lines) {
		const pr = items.get(l.product)?.price;
		if (!pr) return null;
		const q = l.quantity;
		const unit = shopRound(toUnits(pr.unit), p);
		const lineTaxes: { name: string; base: string; amount: string }[] = [];
		for (const tx of pr.taxes) {
			const a = shopRound(shopRound(toUnits(tx.amount), p) * q, p);
			const base = shopRound(shopRound(toUnits(tx.base), p) * q, p);
			lineTaxes.push({ name: tx.name, base: fromUnits(S(base)), amount: fromUnits(S(a)) });
			const r = rates.get(tx.name) ?? { rate: tx.rate, amount: 0, base: 0 };
			r.amount += a;
			r.base += base;
			rates.set(tx.name, r);
		}
		net += shopRound(shopRound(toUnits(pr.net), p) * q, p);
		const lineTotal = shopRound(unit * q, p);
		gross += lineTotal;
		lines.push({ product: l.product, quantity: q, name: pr.name, unit_price: fromUnits(S(unit)), total: fromUnits(S(lineTotal)), taxes: lineTaxes });
	}
	const names = [...rates.keys()].sort();
	let tax = 0;
	let taxRaw = 0;
	const taxes = names.map((name) => {
		const r = rates.get(name)!;
		tax += S(r.amount);
		taxRaw += r.amount;
		return { name, rate: r.rate, base: fromUnits(S(r.base)), amount: fromUnits(S(r.amount)) };
	});
	const total = names.length ? net + taxRaw : gross;
	return {
		currency: p.currency,
		customer: b.customer?.id ?? 0,
		coupon: '',
		lines,
		discount: '0.00000',
		taxes,
		tax: fromUnits(tax),
		total: fromUnits(S(total)),
		cash_increment: p.increment,
	};
}
