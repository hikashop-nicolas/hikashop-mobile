// The till's copy of the catalogue (MOBILE_POS_PLAN.md, Catalogue sync): which buckets are stale
// against the shop's fingerprint, and how a basket is priced from the copy when the shop cannot be
// reached, the way HikaShop's cart prices it. No React, no network.

import { fromUnits, roundUnits, toUnits } from './pos';
import type { Basket, PosQuote } from './pos';
import type { KeyValueStore } from './storage';
import { applyCoupon } from './pos-coupon';
import type { CatalogCoupon, CLine, CTax, CTotal, CouponRefusal } from './pos-coupon';

export const CATALOG_BUCKETS = 64;
export const CATALOG_BUCKETS_PER_CALL = 16;

export interface CatalogPricing {
	currency: string;
	zone: number;
	round_calculations: number;
	decimals: number;
	increment: string;
	discount_before_tax: number;
	// From shops whose catalogue carries coupons.
	coupon_before_tax?: number;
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
	// The unit price from a quantity on, lowest first (shops that send them).
	tiers?: { min: number; price: CatalogPrice }[];
	// A variant priced by its parent: its tier is chosen on the quantity of all that parent's variants.
	tier_parent?: number;
	// Its categories and brand, for a coupon's scope.
	cats?: number[];
	brand?: number;
}

export interface CatalogFingerprint {
	hash: string;
	global: string;
	// The hash of the coupons the till may take offline (shops from 6.9.0 on).
	coupons?: string;
	buckets: string[];
	pricing: CatalogPricing;
}

export interface CatalogMeta {
	hash: string;
	global: string;
	coupons?: string;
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
	coupons(storeId: string): Promise<CatalogCoupon[]>;
	putCoupons(storeId: string, list: CatalogCoupon[]): Promise<void>;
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
		coupons: (id) => read(`${id}.coupons`, [] as CatalogCoupon[]),
		putCoupons: (id, list) => kv.set(`${id}.coupons`, JSON.stringify(list)),
		async clear(id) {
			for (const k of await kv.keys()) if (k.startsWith(`${id}.`)) await kv.remove(k);
		},
	};
}

export interface CatalogApi {
	fingerprint(): Promise<CatalogFingerprint>;
	buckets(list: number[]): Promise<{ pricing: CatalogPricing; buckets: Record<string, { hash: string; rows: CatalogItem[] }> }>;
	coupons?(): Promise<{ hash: string; coupons: CatalogCoupon[] }>;
}

// Bring the copy up to date: one call when nothing changed, the changed buckets otherwise. The
// meta is written last, so a sync cut half way is finished by the next one.
export async function syncCatalog(api: CatalogApi, store: CatalogStore, storeId: string, now = Date.now): Promise<{ meta: CatalogMeta; fetched: number }> {
	const local = await store.meta(storeId);
	const remote = await api.fingerprint();
	const stale = staleBuckets({ ...local, hash: local.coupons === remote.coupons ? local.hash : '' }, remote);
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
	let coupons = local.coupons ?? '';
	if (remote.coupons !== undefined && remote.coupons !== coupons && api.coupons) {
		const got = await api.coupons();
		await store.putCoupons(storeId, got.coupons);
		coupons = got.hash;
	}
	// The hashes read with the rows win; any that moved meanwhile are caught by the next sync.
	const same = hashes.every((h, i) => h === remote.buckets[i]) && (remote.coupons === undefined || coupons === remote.coupons);
	const meta: CatalogMeta = { hash: same ? remote.hash : '', global: remote.global, coupons, buckets: hashes, pricing: remote.pricing, syncedAt: now() };
	await store.putMeta(storeId, meta);
	return { meta, fetched: stale.length };
}

export async function loadCatalog(store: CatalogStore, storeId: string): Promise<{ meta: CatalogMeta; items: Map<number, CatalogItem>; coupons: CatalogCoupon[] }> {
	const meta = await store.meta(storeId);
	const items = new Map<number, CatalogItem>();
	if (!meta.pricing) return { meta, items, coupons: [] };
	for (let b = 0; b < CATALOG_BUCKETS; b++) for (const it of await store.bucket(storeId, b)) items.set(it.id, it);
	return { meta, items, coupons: await store.coupons(storeId) };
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

// Why a basket cannot be priced offline. customer: offline sales are to the walk-in customer only.
export type OfflineRefusal = 'empty' | 'no_price' | 'customer' | 'coupon_unknown' | CouponRefusal;

// The unit figures a line sells at: the tier its quantity reaches, counted with every variant of the
// same parent (priced by it or not) when it is priced by that parent, as HikaShop's cart counts it.
export function unitPriceOf(items: Map<number, CatalogItem>, b: Basket, product: number): CatalogPrice | null {
	const it = items.get(product);
	if (!it?.price) return null;
	if (!it.tiers?.length) return it.price;
	let q = 0;
	for (const l of b.lines) {
		if (l.product === product) q += l.quantity;
		else if (it.tier_parent && items.get(l.product)?.parent === it.tier_parent) q += l.quantity;
	}
	let price = it.price;
	for (const t of it.tiers) if (t.min <= q) price = t.price;
	return price;
}

// The quote the shop would give for this basket, worked out from the copy: each line from the
// unit figures of its tier times the quantity, the sale's taxes per rate from the lines, the total as
// the lines without tax plus the taxes, then the coupon (typed, or one the shop loads by itself), every
// figure rounded to the coin at the end. Refused when a line has no price in the copy, a customer is
// attached, or the coupon is not one the till can check alone.
export function offlinePrice(items: Map<number, CatalogItem>, b: Basket, p: CatalogPricing, coupons: CatalogCoupon[] = [], now = Date.now()): { quote: PosQuote } | { refused: OfflineRefusal } {
	if (!b.lines.length) return { refused: 'empty' };
	if (b.customer) return { refused: 'customer' };
	const step = 10 ** Math.max(0, 5 - p.decimals);
	const S = (u: number) => roundUnits(u, step);
	const rates = new Map<string, { rate: string; amount: number; base: number }>();
	let net = 0;
	let gross = 0;
	const lines: PosQuote['lines'] = [];
	const clines: CLine[] = [];
	for (const l of b.lines) {
		const it = items.get(l.product);
		const pr = unitPriceOf(items, b, l.product);
		if (!it || !pr) return { refused: 'no_price' };
		const q = l.quantity;
		const unit = shopRound(toUnits(pr.unit), p);
		const lineTaxes: { name: string; base: string; amount: string }[] = [];
		const ctaxes = new Map<string, CTax>();
		for (const tx of pr.taxes) {
			const a = shopRound(shopRound(toUnits(tx.amount), p) * q, p);
			const base = shopRound(shopRound(toUnits(tx.base), p) * q, p);
			lineTaxes.push({ name: tx.name, base: fromUnits(S(base)), amount: fromUnits(S(a)) });
			ctaxes.set(tx.name, { rate: Number(tx.rate), amount: a / 1e5, base: base / 1e5 });
			const r = rates.get(tx.name) ?? { rate: tx.rate, amount: 0, base: 0 };
			r.amount += a;
			r.base += base;
			rates.set(tx.name, r);
		}
		const lineNet = shopRound(shopRound(toUnits(pr.net), p) * q, p);
		net += lineNet;
		const lineTotal = shopRound(unit * q, p);
		gross += lineTotal;
		lines.push({ product: l.product, quantity: q, name: pr.name, unit_price: fromUnits(S(unit)), total: fromUnits(S(lineTotal)), taxes: lineTaxes });
		clines.push({ product: l.product, parent: it.parent, qty: q, net: lineNet / 1e5, gross: lineTotal / 1e5, taxes: ctaxes, cats: it.cats ?? [], brand: it.brand ?? 0 });
	}
	let taxRaw = 0;
	for (const r of rates.values()) taxRaw += r.amount;
	const total: CTotal = { net: net / 1e5, gross: (rates.size ? net + taxRaw : gross) / 1e5, taxes: new Map() };
	for (const [name, r] of rates) total.taxes.set(name, { rate: Number(r.rate), amount: r.amount / 1e5, base: r.base / 1e5 });

	let discount = 0;
	let final = total;
	const typed = b.coupon.trim();
	const parentOf = (id: number) => { const it = items.get(id); return it ? { cats: it.cats ?? [], brand: it.brand ?? 0 } : null; };
	if (typed) {
		const c = coupons.find((x) => x.code.toLowerCase() === typed.toLowerCase());
		if (!c) return { refused: 'coupon_unknown' };
		const r = applyCoupon(c, clines, total, parentOf, p, now);
		if (!r.ok) return { refused: r.reason };
		final = r.total;
		discount = r.discount;
	} else {
		// No coupon typed: the first one the shop loads by itself that applies.
		for (const c of coupons) {
			if (!c.auto) continue;
			const r = applyCoupon(c, clines, total, parentOf, p, now);
			if (r.ok) { final = r.total; discount = r.discount; break; }
		}
	}
	const U = (x: number) => S(toUnits(x));
	const names = [...final.taxes.keys()].sort();
	let tax = 0;
	const taxes = names.map((name) => {
		const r = final.taxes.get(name)!;
		const amount = U(r.amount);
		tax += amount;
		return { name, rate: rates.get(name)?.rate ?? fromUnits(toUnits(r.rate)), base: fromUnits(U(r.base)), amount: fromUnits(amount) };
	});
	const coupon = typed ? coupons.find((x) => x.code.toLowerCase() === typed.toLowerCase())!.code : '';
	return { quote: {
		currency: p.currency,
		customer: 0,
		coupon,
		lines,
		discount: fromUnits(U(discount)),
		taxes,
		tax: fromUnits(tax),
		total: fromUnits(U(final.gross)),
		cash_increment: p.increment,
	} };
}

export function offlineQuote(items: Map<number, CatalogItem>, b: Basket, p: CatalogPricing, coupons: CatalogCoupon[] = [], now = Date.now()): PosQuote | null {
	const r = offlinePrice(items, b, p, coupons, now);
	return 'quote' in r ? r.quote : null;
}
