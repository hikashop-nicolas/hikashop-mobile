// A coupon on a basket priced offline, worked out the way HikaShop's discount and currency classes
// do it (class.discount check() and recalculateDiscountValue(), class.currency addCoupon()), for the
// coupons the shop lets the till take offline (GET pos/catalog/coupons). No React, no network.

export interface CatalogCoupon {
	code: string;
	// Unix seconds; 0 for none.
	start: number;
	end: number;
	flat: string;
	percent: string;
	// products: its taxes come from the products it covers; rates: the rates of its own tax category.
	tax: 'none' | 'category' | 'products';
	rates: { name: string; rate: string }[];
	product_only: boolean;
	products: number[];
	exclude_products: number[];
	// Already widened to every sub-category when the coupon covers them.
	categories: number[];
	exclude_categories: number[];
	min_order: string;
	max_order: string;
	min_products: number;
	max_products: number;
	auto: boolean;
}

export interface CouponSettings {
	round_calculations: number;
	decimals: number;
	increment: string;
	coupon_before_tax?: number;
	floating_tax_prices: number;
}

export interface CTax { rate: number; amount: number; base: number }

// A line as HikaShop's cart holds it: figures for the whole line, without and with tax.
export interface CLine {
	product: number;
	parent: number;
	qty: number;
	net: number;
	gross: number;
	taxes: Map<string, CTax>;
	cats: number[];
	brand: number;
}

export interface CTotal { net: number; gross: number; taxes: Map<string, CTax> }

export type CouponRefusal = 'not_yet' | 'expired' | 'products' | 'excluded' | 'categories' | 'min_order' | 'max_order' | 'min_products' | 'max_products' | 'too_big';

export type CouponOutcome = { ok: true; total: CTotal; discount: number } | { ok: false; reason: CouponRefusal };

// PHP's round(): half away from zero on the shortest decimal form of the number, as PHP 8.4+ does.
export function phpRound(x: number, places: number): number {
	if (!Number.isFinite(x) || x === 0) return x;
	let s = String(x);
	if (/e/i.test(s)) s = x.toFixed(20);
	const neg = s.startsWith('-');
	if (neg) s = s.slice(1);
	const [i, f = ''] = s.split('.');
	const digits = (f + '0'.repeat(places + 1)).slice(0, places + 1);
	let n = BigInt(i + digits.slice(0, places));
	if (Number(digits[places]) >= 5) n += 1n;
	const r = Number(n) / 10 ** places;
	return neg ? -r : r;
}

// class.currency round() with the currency's rounding: nothing unless round_calculations says so.
export function shopRoundF(x: number, p: CouponSettings): number {
	if (!p.round_calculations) return x;
	const inc = Number(p.increment);
	if (inc > 0.00001 && p.round_calculations !== 2) {
		const k = 1 / inc;
		return phpRound(x * k, 0) / k;
	}
	return phpRound(x, p.decimals);
}

interface Rate { name: string; rate: number; ratio: number; tax_amount: number; amount: number }

// getTaxedPrice(): rates from a tax category (none: the price alone), or a list made from products.
function taxed(price: number, rates: Rate[] | null, p: CouponSettings, float: boolean): { taxed: number; price: number; rates: Rate[] } {
	const R = (v: number) => shopRoundF(v, p);
	if (rates === null) return { taxed: R(price), price, rates: [] };
	let tax = 0;
	if (!float) {
		for (const r of rates) {
			if (!r.ratio) r.ratio = 1;
			r.tax_amount = R(price * r.ratio * r.rate);
			r.amount = R(price * r.ratio);
			tax += r.tax_amount;
		}
		return { taxed: R(price + R(tax)), price, rates };
	}
	for (const r of rates) {
		if (!r.ratio) r.ratio = 1;
		r.tax_amount = R(price * r.ratio * r.rate / (1 + r.rate));
		r.amount = R(price * r.ratio);
		tax += r.tax_amount;
	}
	return { taxed: price, price: R(price - R(tax)), rates };
}

// getUntaxedPrice().
function untaxed(price: number, rates: Rate[] | null, p: CouponSettings): { price: number; rates: Rate[] } {
	const R = (v: number) => shopRoundF(v, p);
	if (rates === null) return { price: R(price), rates: [] };
	let tax = 0;
	for (const r of rates) {
		if (!r.ratio) r.ratio = 1;
		r.tax_amount = R(price * r.ratio * r.rate / (1 + r.rate));
		r.amount = R(price * r.ratio - r.tax_amount);
		tax += r.tax_amount;
	}
	return { price: R(price - R(tax)), rates };
}

// getProductTaxes(): each rate weighted by the share of the covered lines it applies to.
function productTaxes(lines: CLine[], withTax: boolean): Rate[] {
	const val = (l: CLine) => (withTax ? l.gross : l.net);
	let total = 0;
	for (const l of lines) if (l.qty) total += val(l);
	if (!total) return [];
	const out = new Map<string, Rate>();
	for (const l of lines) {
		if (!l.qty || !l.taxes.size) continue;
		const ratio = val(l) / total;
		for (const [name, t] of l.taxes) {
			const r = out.get(name);
			if (r) r.ratio += ratio;
			else out.set(name, { name, rate: t.rate, ratio, tax_amount: 0, amount: 0 });
		}
	}
	return [...out.values()];
}

// check() and couponChecks(): whether the coupon applies, and to which lines.
export function couponLines(c: CatalogCoupon, lines: CLine[], parentOf: (id: number) => { cats: number[]; brand: number } | null, p: CouponSettings, now: number): { lines: CLine[]; all: boolean } | CouponRefusal {
	const sec = Math.floor(now / 1000);
	if (c.start > sec) return 'not_yet';
	if (c.end && c.end < sec) return 'expired';
	const ids = new Set<number>();
	for (const l of lines) { ids.add(l.product); if (l.parent) ids.add(l.parent); }
	if (c.products.length && !c.products.some((id) => ids.has(id))) return 'products';
	if (c.exclude_products.length && c.exclude_products.some((id) => ids.has(id))) return 'excluded';
	const facts = (id: number) => {
		const l = lines.find((x) => x.product === id);
		return l ? { cats: l.cats, brand: l.brand } : parentOf(id);
	};
	const inSet = (set: number[], id: number) => { const f = facts(id); return !!f && (f.cats.some((x) => set.includes(x))); };
	const brandIn = (set: number[], id: number) => { const f = facts(id); return !!f && f.brand > 0 && set.includes(f.brand); };
	let matched: number[] = [];
	if (c.categories.length) {
		matched = [...ids].filter((id) => inSet(c.categories, id));
		if (!matched.length && ![...ids].some((id) => brandIn(c.categories, id))) return 'categories';
	}
	if (c.exclude_categories.length && [...ids].some((id) => inSet(c.exclude_categories, id) || brandIn(c.exclude_categories, id))) return 'excluded';
	let covered: CLine[];
	let all = false;
	if (c.products.length) covered = lines.filter((l) => c.products.includes(l.product));
	else if (matched.length) covered = lines.filter((l) => matched.includes(l.product));
	else { covered = lines.slice(); all = true; }
	const minOrder = Number(c.min_order);
	const maxOrder = Number(c.max_order);
	if (minOrder || maxOrder) {
		const before = p.coupon_before_tax ?? 1;
		let sum = 0;
		for (const l of covered) if (l.qty > 0) sum += before ? l.net : l.gross;
		if (minOrder > 0 && minOrder > sum) return 'min_order';
		if (maxOrder > 0 && maxOrder < sum) return 'max_order';
	}
	if (c.min_products > 0 || c.max_products > 0) {
		let qty = 0;
		for (const l of covered) qty += l.qty;
		if (c.min_products > 0 && c.min_products > qty) return 'min_products';
		if (c.max_products > 0 && c.max_products < qty) return 'max_products';
	}
	return { lines: covered, all };
}

function cloneTotal(t: CTotal): CTotal {
	const taxes = new Map<string, CTax>();
	for (const [k, v] of t.taxes) taxes.set(k, { ...v });
	return { net: t.net, gross: t.gross, taxes };
}

// The coupon on the sale's total: recalculateDiscountValue(), then class.currency addCoupon().
export function applyCoupon(c: CatalogCoupon, lines: CLine[], total: CTotal, parentOf: (id: number) => { cats: number[]; brand: number } | null, p: CouponSettings, now: number): CouponOutcome {
	const scope = couponLines(c, lines, parentOf, p, now);
	if (typeof scope === 'string') return { ok: false, reason: scope };
	const R = (v: number) => shopRoundF(v, p);
	const before = p.coupon_before_tax ?? 1;
	const floating = !!p.floating_tax_prices;
	let flat = Number(c.flat);
	let percent = Number(c.percent);

	// A percentage of some products only becomes a flat amount worked out on those lines.
	if (percent && (c.product_only || (scope.lines.length && !scope.all))) {
		flat = 0;
		const withTax = ((c.tax !== 'none') && !before) || floating;
		const val = (l: CLine) => (withTax ? l.gross : l.net);
		const reversed = lines.slice().reverse();
		if (c.products.length) {
			for (const l of reversed) {
				if (!l.qty) continue;
				if (c.products.includes(l.product) || (l.parent && c.products.includes(l.parent))) flat += (percent * val(l)) / 100;
			}
		} else if (scope.lines.length) {
			for (const l of reversed) {
				if (!l.qty) continue;
				for (const prod of scope.lines) {
					const pid = prod.parent || prod.product;
					if (l.product === pid || (l.parent && l.parent === pid)) { flat += (percent * val(l)) / 100; break; }
				}
			}
		}
		if (flat < 0) flat = 0;
		if (flat !== 0) percent = 0;
		flat = R(flat);
	}

	const out = cloneTotal(total);
	const categoryRates = (): Rate[] | null => (c.rates.length ? c.rates.map((r) => ({ name: r.name, rate: Number(r.rate), ratio: 1, tax_amount: 0, amount: 0 })) : null);
	const rates = (): Rate[] | null => (c.tax === 'products' && scope.lines.length ? productTaxes(scope.lines, !before) : categoryRates());
	const grossBefore = out.gross;
	let netOff = 0;
	if (flat !== 0) {
		netOff = flat;
		let off: number | null = null;
		let dtaxes: Rate[] | undefined;
		if (before) {
			const r = taxed(flat, rates(), p, floating);
			dtaxes = r.rates;
			off = flat;
			flat = r.taxed;
		} else if (floating) {
			off = flat;
		} else {
			const list = rates();
			if (list !== null && list.length) {
				const r = untaxed(flat, list, p);
				if (r.rates.length) { dtaxes = r.rates; netOff = r.price; off = r.price; }
			}
		}
		if (off !== null) {
			if (dtaxes === undefined) {
				for (const t of out.taxes.values()) {
					const a = R(off * t.rate);
					const b = R(off);
					t.amount -= a;
					t.base -= b;
				}
			} else {
				for (const d of dtaxes) {
					const t = out.taxes.get(d.name) ?? { rate: d.rate, amount: 0, base: 0 };
					t.amount -= d.tax_amount;
					t.base -= d.amount;
					out.taxes.set(d.name, t);
				}
			}
		}
		out.gross = out.gross - flat;
	} else if (percent !== 0) {
		let calc: number;
		if (before) {
			netOff = (out.net * percent) / 100;
			calc = out.gross !== 0 ? (out.gross * netOff) / out.gross : 0;
		} else {
			netOff = ((floating ? out.net : out.gross) * percent) / 100;
			calc = netOff;
		}
		if (before || floating) calc = taxed(calc, rates(), p, false).taxed;
		else netOff = taxed(calc, rates(), p, true).price;
		for (const t of out.taxes.values()) {
			t.amount -= R((t.amount * percent) / 100);
			t.base -= R((t.base * percent) / 100);
		}
		out.gross = out.gross - calc;
	}
	const discount = grossBefore - out.gross;
	out.net = out.net - netOff;
	// More off than the sale holds: HikaShop clamps it; the till leaves that to the shop.
	if (out.gross < 0) return { ok: false, reason: 'too_big' };
	return { ok: true, total: out, discount };
}
