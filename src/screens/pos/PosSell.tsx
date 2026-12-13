import { useCallback, useEffect, useRef, useState } from 'react';
import { useStores } from '../../app/store-context';
import { useT } from '../../i18n';
import type { TFunc } from '../../i18n';
import { Button, Icon, Modal, Spinner, QrScanner, BARCODE_FORMATS, isQrScanSupported } from '../../ui';
import { setQuantity, quoteBody, quoteMatches, ApiError, offlinePrice, searchCatalog, findByCode, tilePrice, variantsOf as catalogVariants, variantLabel } from '../../core';
import type { Basket, CatalogItem, OfflineRefusal, PosQuote, ProductSummary, ProductVariant } from '../../core';
import type { TillCatalog } from './useTillCatalog';
import { SearchPicker } from '../SearchPicker';
import { codeOf, posError, usePosMoney } from './shared';

export interface QuoteState {
	quote: PosQuote | null;
	pricing: boolean;
	error: string;
	// The shop's notes per product, when it refused the basket.
	lineNotes: Record<number, string>;
	// Worked out on the till from its catalogue, the shop being out of reach.
	offline: boolean;
}

const NO_QUOTE: QuoteState = { quote: null, pricing: false, error: '', lineNotes: {}, offline: false };

// Prices the basket through the shop as it changes, so the cart shows the shop's own figures and
// Pay opens on a total the shop has already confirmed (MOBILE_POS_PLAN.md, the pricing round trip).
// Without the shop, the till prices from its catalogue copy: walk-in, cash only, offline coupons only.
export function useLiveQuote(basket: Basket, fresh: PosQuote | null, nonce: number, catalog: TillCatalog, offline: boolean, onReach: (ok: boolean) => void): QuoteState {
	const { client } = useStores();
	const t = useT();
	const [state, setState] = useState<QuoteState>(NO_QUOTE);
	const key = JSON.stringify(quoteBody(basket));
	const reach = useRef(onReach);
	reach.current = onReach;
	const local = useCallback((): QuoteState => {
		const p = catalog.meta.pricing;
		const r = p ? offlinePrice(catalog.items, basket, p, catalog.coupons) : { refused: 'no_price' as const };
		if ('quote' in r) return { quote: r.quote, pricing: false, error: '', lineNotes: {}, offline: true };
		return { ...NO_QUOTE, offline: true, error: t(offlineMessage(r.refused)) };
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [catalog.items, catalog.meta, catalog.coupons, key, t]);
	useEffect(() => {
		if (!client || !basket.lines.length) { setState(NO_QUOTE); return; }
		// a share of a table's bill is priced by the shop alone
		if (offline && basket.tab?.part === 'share') { setState({ ...NO_QUOTE, offline: true, error: posError(t, 'share_offline') }); return; }
		if (offline) { setState(local()); return; }
		// A quote the shop just sent with a refusal is the one to show.
		if (fresh && quoteMatches(fresh, basket)) { setState({ quote: fresh, pricing: false, error: '', lineNotes: {}, offline: false }); return; }
		let alive = true;
		setState((s) => ({ ...s, pricing: true }));
		const id = setTimeout(() => {
			client.posQuote(JSON.parse(key)).then((q) => {
				reach.current(true);
				if (alive) setState({ quote: q, pricing: false, error: '', lineNotes: {}, offline: false });
			}).catch((e) => {
				if (!alive) return;
				if (codeOf(e) === 'network') { reach.current(false); setState(local()); return; }
				const notes = e instanceof ApiError && e.code === 'basket_refused' ? refusedLines(basket, e.details, t, (id) => catalog.items.get(id)?.quantity) : {};
				setState({ quote: null, pricing: false, error: posError(t, codeOf(e)), lineNotes: notes, offline: false });
			});
		}, 250);
		return () => { alive = false; clearTimeout(id); };
		// The request body says everything the quote depends on.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [client, key, fresh, nonce, t, offline, local]);
	return state;
}

// What the shop could fill of each refused line, in the app's words. The shop's own sentences are
// in its language, not the merchant's, so they stay out: its `lines` (product -> quantity) say enough.
// HikaShop drops a line it cannot fill in full rather than lowering it, so a 0 there can still
// mean "some left": the catalogue's stock, when it knows, says how many.
export function refusedLines(basket: Basket, details: unknown, t: TFunc, stockOf?: (product: number) => number | undefined): Record<number, string> {
	const d = details as { messages?: { product?: number }[]; lines?: Record<string, number> | unknown[] } | undefined;
	// an empty PHP array arrives as [], which is "nothing can be sold"; no lines at all says nothing
	const known = d?.lines !== undefined;
	const can = d?.lines && !Array.isArray(d.lines) ? d.lines : {};
	const asked: Record<number, number> = {};
	for (const l of basket.lines) asked[l.product] = (asked[l.product] ?? 0) + l.quantity;
	const named = new Set((d?.messages ?? []).map((m) => m.product).filter(Boolean) as number[]);
	const out: Record<number, string> = {};
	for (const [id, want] of Object.entries(asked)) {
		const product = Number(id);
		if (!known) { if (named.has(product)) out[product] = t('pos.error.basket_refused'); continue; }
		let left = Number(can[id] ?? 0);
		const stock = stockOf?.(product);
		if (left <= 0 && stock !== undefined && stock > 0 && stock < want) left = stock;
		if (left >= want && !named.has(product)) continue;
		out[product] = left > 0 && left < want ? t('product.inStock', { count: left }) : left <= 0 ? t('pos.sell.outOfStock') : t('pos.error.basket_refused');
	}
	return out;
}

// Why the till cannot price a basket on its own, in words.
function offlineMessage(r: OfflineRefusal): string {
	if (r === 'customer') return 'pos.offline.noCustomer';
	if (r === 'coupon_unknown') return 'pos.offline.couponUnknown';
	if (r === 'empty' || r === 'no_price') return 'pos.offline.cannotPrice';
	return 'pos.offline.couponNotApplicable';
}

interface Pick { product: number; label: string; code?: string }

// Focus the search only where typing is cheap: on a touch phone it opens the keyboard over the till
const typingDevice = () => typeof window.matchMedia !== 'function' || window.matchMedia('(pointer: fine)').matches;

// The catalogue: search, a grid of what matches, variants, and the scanner. On a desk till adding
// keeps focus in the search for the next word; a reader is caught anywhere by the key listener.
export function Catalogue({ onAdd, catalog, offline, currency }: { onAdd: (p: Pick) => void; catalog: TillCatalog; offline: boolean; currency?: string }) {
	const { client } = useStores();
	const t = useT();
	const money = usePosMoney(currency);
	const [query, setQuery] = useState('');
	const [items, setItems] = useState<ProductSummary[] | null>(null);
	const [err, setErr] = useState('');
	const [variantsOf, setVariantsOf] = useState<ProductSummary | null>(null);
	const [scanning, setScanning] = useState(false);
	const search = useRef<HTMLInputElement>(null);
	// The till's own copy, once it has one: prices on the tiles, and no round trip per key.
	const copy = catalog.meta.pricing && catalog.items.size > 0;
	const local = copy ? searchCatalog(catalog.items, query) : null;

	useEffect(() => {
		if (!client || copy) return;
		let alive = true;
		const id = setTimeout(() => {
			client.getProducts({ search: query.trim() || undefined, limit: 48 })
				.then((r) => { if (alive) { setItems(r.items.filter((p) => p.published)); setErr(''); } })
				.catch((e) => { if (alive) { setItems([]); setErr(posError(t, codeOf(e))); } });
		}, query ? 250 : 0);
		return () => { alive = false; clearTimeout(id); };
	}, [client, query, t, copy]);

	const add = useCallback((p: Pick) => {
		onAdd(p);
		setQuery('');
		if (typingDevice()) search.current?.focus();
	}, [onAdd]);

	// A barcode, from the camera, a reader typing into the search, or a reader typing anywhere.
	const byBarcode = useCallback(async (code: string): Promise<boolean> => {
		if (!client || !code.trim()) return false;
		if (copy) {
			const hit = findByCode(catalog.items, code);
			if (hit) { pickLocal(hit); return true; }
			if (offline) { setErr(t('pos.sell.scanNoMatch', { code })); return false; }
		}
		try {
			const m = await client.lookupBarcode(code.trim());
			if (m.variant_id > 0) add({ product: m.variant_id, label: m.name, code: m.code });
			else {
				const p = (await client.getProducts({ ids: [m.id] })).items[0];
				if (p?.has_variants) setVariantsOf(p);
				else add({ product: m.id, label: m.name, code: m.code });
			}
			return true;
		} catch (e) {
			setErr(codeOf(e) === 'not_found' ? t('pos.sell.scanNoMatch', { code }) : posError(t, codeOf(e)));
			return false;
		}
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [client, add, t, copy, catalog.items, offline]);

	// A reader is a keyboard: keys arriving fast and ending in Enter, while focus is elsewhere.
	useEffect(() => {
		let buf = '';
		let last = 0;
		const onKey = (e: KeyboardEvent) => {
			const el = e.target as HTMLElement | null;
			if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
			if (document.querySelector('.hk-modal')) return;
			const now = Date.now();
			if (now - last > 60) buf = '';
			last = now;
			if (e.key === 'Enter') {
				if (buf.length >= 4) { e.preventDefault(); void byBarcode(buf); }
				buf = '';
			} else if (e.key.length === 1) buf += e.key;
		};
		window.addEventListener('keydown', onKey, true);
		return () => window.removeEventListener('keydown', onKey, true);
	}, [byBarcode]);

	function pickLocal(it: CatalogItem) {
		if (it.has_variants) setVariantsOf({ id: it.id, name: it.name, code: it.code, has_variants: true } as ProductSummary);
		else add({ product: it.id, label: it.parent ? variantLabel(catalog.items.get(it.parent), it) : it.name, code: it.code });
	}

	function pick(p: ProductSummary) {
		if (p.has_variants) setVariantsOf(p);
		else add({ product: p.id, label: p.name, code: p.code });
	}

	async function enter() {
		const q = query.trim();
		if (!q) return;
		if (local) {
			const exact = local.find((p) => p.code === q);
			if (exact) return pickLocal(exact);
			if (local.length === 1) return pickLocal(local[0]);
			if (await byBarcode(q)) setQuery('');
			return;
		}
		const list = items ?? [];
		const exact = list.find((p) => p.code === q);
		if (exact) return pick(exact);
		if (list.length === 1) return pick(list[0]);
		if (await byBarcode(q)) setQuery('');
	}

	return (
		<div className="hk-pos-cat">
			<div className="hk-pos-searchbar">
				<Icon name="search" size={20} />
				<input ref={search} className="hk-pos-search" value={query} autoFocus={typingDevice()} placeholder={t('pos.sell.search')} aria-label={t('pos.sell.search')}
					autoCapitalize="off" autoCorrect="off" onChange={(e) => setQuery(e.target.value)}
					onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void enter(); } }} />
				{isQrScanSupported() && (
					<button type="button" className="hk-iconbtn" onClick={() => setScanning(true)} aria-label={t('pos.sell.scan')}><Icon name="scan" size={22} /></button>
				)}
			</div>
			{err && <div className="hk-error-note" role="alert">{err}</div>}
			{local ? (local.length === 0 ? <p className="hk-muted hk-pos-center">{t('pos.sell.noProducts')}</p> : (
				<div className="hk-pos-grid">
					{local.map((p) => {
						const price = tilePrice(catalog.items, p);
						const out = !p.has_variants && p.quantity === 0;
						return (
							<button key={p.id} type="button" className="hk-pos-tile" onClick={() => pickLocal(p)}>
								{p.image ? <img src={p.image} alt="" loading="lazy" /> : <span className="hk-pos-tile-ph"><Icon name="products" size={28} /></span>}
								<span className="hk-pos-tile-name">{p.name}</span>
								{price && <span className="hk-pos-tile-price">{price.from ? t('pos.sell.from', { amount: money(price.units) }) : money(price.units)}</span>}
								<span className="hk-pos-tile-sub">
									{p.has_variants ? t('pos.sell.variants') : out ? <span className="hk-pos-out">{t('pos.sell.outOfStock')}</span> : p.code}
								</span>
							</button>
						);
					})}
				</div>
			)) : offline ? <p className="hk-muted hk-pos-center">{t('pos.offline.noCatalogue')}</p> : items === null ? <div className="hk-pos-center"><Spinner /></div> : items.length === 0 ? (
				<p className="hk-muted hk-pos-center">{t('pos.sell.noProducts')}</p>
			) : (
				<div className="hk-pos-grid">
					{items.map((p) => (
						<button key={p.id} type="button" className="hk-pos-tile" onClick={() => pick(p)}>
							{p.image ? <img src={p.image} alt="" loading="lazy" /> : <span className="hk-pos-tile-ph"><Icon name="products" size={28} /></span>}
							<span className="hk-pos-tile-name">{p.name}</span>
							<span className="hk-pos-tile-sub">
								{p.has_variants ? t('pos.sell.variants') : p.quantity === 0 ? <span className="hk-pos-out">{t('pos.sell.outOfStock')}</span> : p.code}
							</span>
						</button>
					))}
				</div>
			)}
			{variantsOf && copy && <LocalVariantPicker product={variantsOf} catalog={catalog} currency={currency} onClose={() => { setVariantsOf(null); if (typingDevice()) search.current?.focus(); }}
				onPick={(v) => { setVariantsOf(null); add({ product: v.id, label: variantLabel(catalog.items.get(v.parent), v), code: v.code }); }} />}
			{variantsOf && !copy && <VariantPicker product={variantsOf} onClose={() => { setVariantsOf(null); if (typingDevice()) search.current?.focus(); }}
				onPick={(v, label) => { setVariantsOf(null); add({ product: v.id, label, code: v.code }); }} />}
			{scanning && (
				<Modal title={t('pos.sell.scan')} onClose={() => setScanning(false)}>
					<QrScanner formats={BARCODE_FORMATS} title={t('scan.productHint')} onResult={(text) => { setScanning(false); void byBarcode(text); }} onClose={() => setScanning(false)} />
				</Modal>
			)}
		</div>
	);
}

function LocalVariantPicker({ product, catalog, currency, onPick, onClose }: { product: ProductSummary; catalog: TillCatalog; currency?: string; onPick: (v: CatalogItem) => void; onClose: () => void }) {
	const t = useT();
	const money = usePosMoney(currency);
	const variants = catalogVariants(catalog.items, product.id);
	return (
		<Modal title={`${product.name}: ${t('pos.sell.chooseVariant')}`} onClose={onClose}>
			{variants.length === 0 ? <p className="hk-muted">{t('pos.sell.noVariants')}</p> : (
				<div className="hk-pos-variants">
					{variants.map((v) => (
						<button key={v.id} type="button" className="hk-pos-pickbtn" disabled={!v.price} onClick={() => onPick(v)}>
							<b>{v.values.join(' / ') || v.code}</b>
							{v.price && <span>{money(v.price.unit)}</span>}
							<span className="hk-muted">{v.quantity === 0 ? t('pos.sell.outOfStock') : v.code}</span>
						</button>
					))}
				</div>
			)}
		</Modal>
	);
}

function VariantPicker({ product, onPick, onClose }: { product: ProductSummary; onPick: (v: ProductVariant, label: string) => void; onClose: () => void }) {
	const { client } = useStores();
	const t = useT();
	const [variants, setVariants] = useState<ProductVariant[] | null>(null);
	const [err, setErr] = useState('');
	useEffect(() => {
		if (!client) return;
		let alive = true;
		client.getProduct(product.id).then((d) => { if (alive) setVariants(d.variants.filter((v) => v.published)); })
			.catch((e) => { if (alive) { setVariants([]); setErr(posError(t, codeOf(e))); } });
		return () => { alive = false; };
	}, [client, product.id, t]);
	const label = (v: ProductVariant) => v.values.map((x) => x.value).join(' / ') || v.code;
	return (
		<Modal title={`${product.name}: ${t('pos.sell.chooseVariant')}`} onClose={onClose}>
			{err && <div className="hk-error-note">{err}</div>}
			{variants === null ? <div className="hk-pos-center"><Spinner /></div> : variants.length === 0 ? <p className="hk-muted">{t('pos.sell.noVariants')}</p> : (
				<div className="hk-pos-variants">
					{variants.map((v) => (
						<button key={v.id} type="button" className="hk-pos-pickbtn" onClick={() => onPick(v, `${product.name}: ${label(v)}`)}>
							<b>{label(v)}</b>
							<span className="hk-muted">{v.quantity === 0 ? t('pos.sell.outOfStock') : v.code}</span>
						</button>
					))}
				</div>
			)}
		</Modal>
	);
}

// The sale being rung up: the shop's figures beside each line, the total always in view.
export function Cart({ basket, onChange, quote, currency, onPay, onClear, payDisabled, offline }: {
	basket: Basket;
	offline?: boolean;
	payDisabled?: boolean;
	onChange: (b: Basket) => void;
	quote: QuoteState;
	currency?: string;
	onPay: () => void;
	onClear: () => void;
}) {
	const { client } = useStores();
	const t = useT();
	const money = usePosMoney(currency);
	const [picking, setPicking] = useState(false);
	const [couponOpen, setCouponOpen] = useState(false);
	const [coupon, setCoupon] = useState(basket.coupon);
	const empty = basket.lines.length === 0 && !basket.coupon;
	// a new basket (cleared, or after a sale) starts with an empty coupon box
	useEffect(() => {
		if (empty) { setCoupon(''); setCouponOpen(false); }
	}, [empty]);
	const q = quote.quote && quoteMatches(quote.quote, basket) ? quote.quote : null;
	const count = basket.lines.reduce((s, l) => s + l.quantity, 0);
	// a share of a table's bill: the shop's lines, each a part of a dish, nothing to change here
	const share = basket.tab?.part === 'share';

	return (
		<section className="hk-pos-cart" aria-label={t('pos.cart.title')}>
			<header className="hk-pos-cart-head">
				{basket.tab && (
					<span className="hk-pos-chip hk-on hk-pos-chip--table">
						<Icon name="table" size={16} /> {t('pos.tables.table', { name: basket.tab.name })}{basket.tab.part ? ` · ${t(basket.tab.part === 'share' ? 'pos.split.shareChip' : 'pos.split.itemsChip')}` : ''}
						<button type="button" className="hk-pos-chip-x" aria-label={t('pos.tables.detach', { name: basket.tab.name })} onClick={() => onChange({ ...basket, tab: null })}><Icon name="close" size={14} /></button>
					</span>
				)}
				{share ? null : basket.customer ? (
					<span className="hk-pos-chip hk-on">
						<Icon name="customers" size={16} /> {basket.customer.name}
						<button type="button" className="hk-pos-chip-x" aria-label={t('pos.cart.detach')} onClick={() => onChange({ ...basket, customer: null })}><Icon name="close" size={14} /></button>
					</span>
				) : (
					<button type="button" className="hk-pos-chip" disabled={offline} onClick={() => setPicking(true)}><Icon name="customers" size={16} /> {t('pos.cart.walkIn')}</button>
				)}
				{share ? null : basket.coupon ? (
					<span className="hk-pos-chip hk-on">
						<Icon name="discount" size={16} /> {basket.coupon}
						<button type="button" className="hk-pos-chip-x" aria-label={t('pos.cart.couponRemove')} onClick={() => { setCoupon(''); onChange({ ...basket, coupon: '' }); }}><Icon name="close" size={14} /></button>
					</span>
				) : (
					<button type="button" className="hk-pos-chip" onClick={() => setCouponOpen((o) => !o)} aria-expanded={couponOpen}><Icon name="discount" size={16} /> {t('pos.cart.couponAdd')}</button>
				)}
				<div className="hk-grow" />
				{basket.lines.length > 0 && <button type="button" className="hk-appbar-act" onClick={() => { setCoupon(''); setCouponOpen(false); onClear(); }}>{t('pos.cart.clear')}</button>}
			</header>
			{couponOpen && !basket.coupon && (
				<form className="hk-pos-coupon" onSubmit={(e) => { e.preventDefault(); if (coupon.trim()) { onChange({ ...basket, coupon: coupon.trim() }); setCouponOpen(false); } }}>
					<input className="hk-input" autoFocus value={coupon} placeholder={t('pos.cart.couponPlaceholder')} aria-label={t('pos.cart.coupon')} autoCapitalize="characters" onChange={(e) => setCoupon(e.target.value)} />
					<Button type="submit" variant="pri">{t('pos.cart.couponApply')}</Button>
				</form>
			)}

			{share ? (
				<ul className="hk-pos-lines">
					{!q && <li className="hk-pos-empty hk-muted">{quote.pricing ? t('pos.cart.pricing') : ''}</li>}
					{q?.lines.map((l, i) => (
						<li key={i} className="hk-pos-line">
							<div className="hk-pos-line-main">
								<span className="hk-pos-line-name">{l.name}</span>
								{l.detail && <span className="hk-pos-line-sub">{l.detail}</span>}
								{l.of !== undefined && <span className="hk-pos-line-sub">{t('pos.split.shareOf', { amount: money(l.of) })}</span>}
							</div>
							<span className="hk-pos-line-total">{money(l.total)}</span>
						</li>
					))}
				</ul>
			) : <ul className="hk-pos-lines">
				{basket.lines.length === 0 && <li className="hk-pos-empty hk-muted">{t('pos.cart.empty')}</li>}
				{basket.lines.map((l, i) => {
					const ql = q?.lines[i];
					const name = ql?.name || l.label;
					return (
						<li key={`${l.product}${l.fields ? JSON.stringify(l.fields) : ''}`} className={`hk-pos-line${quote.lineNotes[l.product] ? ' hk-pos-line--warn' : ''}`}>
							<div className="hk-pos-line-main">
								<span className="hk-pos-line-name">{name}</span>
								{(ql?.detail || l.detail) && <span className="hk-pos-line-sub">{ql?.detail || l.detail}</span>}
								<span className="hk-pos-line-sub">{ql ? `${l.quantity} × ${money(ql.unit_price)}` : l.code ?? ''}</span>
								{quote.lineNotes[l.product] && <span className="hk-pos-line-note" role="alert">{quote.lineNotes[l.product]}</span>}
							</div>
							<div className="hk-pos-qty">
								<button type="button" className="hk-iconbtn" aria-label={l.quantity === 1 ? t('pos.cart.remove', { name }) : t('pos.cart.less')} onClick={() => onChange(setQuantity(basket, l.product, l.quantity - 1, l.fields))}>
									{l.quantity === 1 ? <Icon name="trash" size={18} /> : <span aria-hidden="true">−</span>}
								</button>
								<input className="hk-pos-qty-input" inputMode="numeric" aria-label={t('pos.cart.quantity', { name })} value={l.quantity}
									onChange={(e) => { const n = parseInt(e.target.value.replace(/\D/g, ''), 10); if (n > 0) onChange(setQuantity(basket, l.product, n, l.fields)); }} />
								<button type="button" className="hk-iconbtn" aria-label={t('pos.cart.more')} onClick={() => onChange(setQuantity(basket, l.product, l.quantity + 1, l.fields))}><Icon name="plus" size={18} /></button>
							</div>
							<span className="hk-pos-line-total">{ql ? money(ql.total) : ''}</span>
						</li>
					);
				})}
			</ul>}

			<footer className="hk-pos-totals" aria-live="polite">
				{q?.share && (<>
					<div className="hk-pos-trow hk-muted"><span>{t('pos.split.bill')}</span><span>{money(q.share.bill)}</span></div>
					{Number(q.share.before) > 0 && <div className="hk-pos-trow hk-muted"><span>{t('pos.split.before')}</span><span>{money(q.share.before)}</span></div>}
					{q.share_left !== undefined && <div className="hk-pos-trow hk-muted"><span>{t('pos.split.after')}</span><span>{money(q.share_left)}</span></div>}
				</>)}
				{quote.error && <div className="hk-error-note" role="alert">{quote.error}</div>}
				{q && quote.offline && <div className="hk-pos-offline-note" role="status">{t('pos.offline.priced')}</div>}
				{q && Number(q.discount) > 0 && <div className="hk-pos-trow"><span>{t('pos.cart.discount')}</span><span>-{money(q.discount)}</span></div>}
				{q && <div className="hk-pos-trow"><span>{t('pos.cart.tax')}</span><span>{money(q.tax)}</span></div>}
				<div className="hk-pos-trow hk-pos-total">
					<span>{t('pos.cart.total')} <small className="hk-muted">{t('pos.cart.items', { count })}</small></span>
					<span>{quote.pricing ? t('pos.cart.pricing') : q ? money(q.total) : money(0)}</span>
				</div>
				<Button variant="pri" block className="hk-pos-pay" disabled={!q || quote.pricing || payDisabled} onClick={onPay}>
					{q ? t('pos.cart.pay', { amount: money(q.total) }) : t('pos.tender.title')}
				</Button>
			</footer>

			{picking && (
				<SearchPicker title={t('pos.cart.attach')} placeholder={t('customers.search')} minChars={1}
					search={async (s) => (await client!.getCustomers({ search: s, limit: 20 })).items.map((c) => ({ id: c.id, label: c.name || c.email, sub: c.email }))}
					onClose={() => setPicking(false)}
					onPick={(c) => { setPicking(false); onChange({ ...basket, customer: { id: c.id, name: c.label } }); }} />
			)}
		</section>
	);
}

