import { useEffect, useState } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { useStores } from '../app/store-context';
import { useMarketManage } from '../app/market';
import { usePaged } from '../app/use-paged';
import { useSticky } from '../app/use-sticky';
import { useDataChanged } from '../app/data-changed';
import { useI18n, tError } from '../i18n';
import { ApiError } from '../core';
import type { MarketApprovals, MarketVendor, MarketWaitingProduct } from '../core';
import { Screen, Search, Spinner, LoadMore, Button, Icon, Field } from '../ui';
import { fmtDate } from '../app/utils';

const PAGE = 30;
type View = 'approvals' | 'vendors';

function errorCode(e: unknown): string {
	return e instanceof ApiError ? e.code : 'generic';
}

// HikaMarket for the owner of the marketplace: what waits for approval, and the vendors with what is owed to them.
export function Market() {
	const { active } = useStores();
	const { t } = useI18n();
	const storeId = active?.id ?? '';
	const [view, setView] = useSticky<View>(`market.view.${storeId}`, 'approvals');
	const views: [View, string][] = [['approvals', 'market.toApprove'], ['vendors', 'market.vendors']];

	return (
		<Screen scrollResetKey={view} title={t('market.title')}>
			<div className="hk-filter-bar">
				{views.map(([v, key]) => (
					<button key={v} type="button" className={`hk-chip${view === v ? ' hk-on' : ''}`} onClick={() => setView(v)}>{t(key)}</button>
				))}
			</div>
			{view === 'approvals' ? <Approvals /> : <Vendors />}
		</Screen>
	);
}

function Approvals() {
	const { client } = useStores();
	const { t } = useI18n();
	const changed = useDataChanged();
	const [data, setData] = useState<MarketApprovals | null>(null);
	const [error, setError] = useState('');
	const version = changed.version('market');

	useEffect(() => {
		if (!client) return;
		let live = true;
		client.getMarketApprovals()
			.then((d) => { if (live) { setData(d); setError(''); } })
			.catch((e) => { if (live) setError(errorCode(e)); });
		return () => { live = false; };
	}, [client, version]);

	if (error && !data) return <div className="hk-error-note">{tError(t, error)}</div>;
	if (!data) return <div className="hk-center-col"><Spinner /></div>;
	if (!data.products.length && !data.vendors.length) return <div className="hk-empty">{t('market.nothingWaiting')}</div>;
	return (
		<div>
			{data.products.length > 0 && <h2 className="hk-list-head">{t('market.productsWaiting', { count: data.products.length })}</h2>}
			{data.products.map((p) => <ProductCard key={p.id} product={p} />)}
			{data.vendors.length > 0 && <h2 className="hk-list-head">{t('market.vendorsWaiting', { count: data.vendors.length })}</h2>}
			{data.vendors.map((v) => <VendorCard key={v.id} vendor={v} />)}
		</div>
	);
}

function ProductCard({ product }: { product: MarketWaitingProduct }) {
	const { client } = useStores();
	const { t, locale } = useI18n();
	const changed = useDataChanged();
	const manage = useMarketManage();
	const [p, setP] = useState(product);
	const [decided, setDecided] = useState<'approved' | 'declined' | null>(null);
	const [message, setMessage] = useState('');
	const [notify, setNotify] = useState(true);
	const [busy, setBusy] = useState(false);
	const [err, setErr] = useState('');

	async function decide(decision: 'approve' | 'decline') {
		if (!client || busy) return;
		setBusy(true);
		setErr('');
		try {
			setP(await client.decideMarketProduct(p.id, decision, { message, notify }));
			setDecided(decision === 'approve' ? 'approved' : 'declined');
			changed.bump('products');
		} catch (e) {
			setErr(tError(t, errorCode(e)));
		} finally {
			setBusy(false);
		}
	}

	return (
		<div className="hk-card hk-card--pad hk-form">
			<div className="hk-row" style={{ padding: 0 }}>
				{p.image ? <img className="hk-avatar-img" src={p.image} alt="" loading="lazy" /> : <div className="hk-avatar">{(p.name || '?').charAt(0).toUpperCase()}</div>}
				<div className="hk-row-grow">
					<span className="hk-row-title">{p.open ? <Link to={`/products/${p.id}`}>{p.name}</Link> : p.name}</span>
					<span className="hk-row-sub">{p.vendor.name} · {fmtDate(p.created, locale)}{p.code ? ` · ${p.code}` : ''}</span>
				</div>
				{decided
					? <span className={`hk-status hk-status--${decided === 'approved' ? 'ok' : 'crit'}`}>{t(`market.${decided}`)}</span>
					: !p.published && <span className="hk-status hk-status--neutral">{t('product.unpublished')}</span>}
			</div>
			{manage && !decided && (
				<>
					<Field label={t('market.message')}>
						<textarea className="hk-input" rows={2} value={message} onChange={(e) => setMessage(e.target.value)} />
					</Field>
					<label className="hk-check">
						<input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} />
						<span>{t('market.notifyVendor')}</span>
					</label>
					<div className="hk-form-row">
						<Button size="sm" variant="pri" disabled={busy} onClick={() => void decide('approve')}><Icon name="check" size={15} /> {t('market.approve')}</Button>
						<Button size="sm" disabled={busy} onClick={() => void decide('decline')}><Icon name="close" size={15} /> {t('market.decline')}</Button>
					</div>
				</>
			)}
			{err && <div className="hk-error-note" role="alert">{err}</div>}
		</div>
	);
}

function VendorCard({ vendor }: { vendor: MarketVendor }) {
	const { client } = useStores();
	const { t, locale } = useI18n();
	const manage = useMarketManage();
	const [published, setPublished] = useState(vendor.published);
	const [busy, setBusy] = useState(false);
	const [err, setErr] = useState('');

	async function publish() {
		if (!client || busy) return;
		setBusy(true);
		setErr('');
		try {
			setPublished((await client.publishMarketVendor(vendor.id)).published);
		} catch (e) {
			setErr(tError(t, errorCode(e)));
		} finally {
			setBusy(false);
		}
	}

	return (
		<div className="hk-card hk-card--pad hk-form">
			<div className="hk-row" style={{ padding: 0 }}>
				<div className="hk-row-grow">
					<span className="hk-row-title"><Link to={`/market/vendors/${vendor.id}`}>{vendor.name}</Link></span>
					<span className="hk-row-sub">{vendor.email} · {fmtDate(vendor.created, locale)}</span>
				</div>
				{published && <span className="hk-status hk-status--ok">{t('market.published')}</span>}
			</div>
			{manage && !published && (
				<div className="hk-btn-row">
					<Button size="sm" variant="pri" disabled={busy} onClick={() => void publish()}><Icon name="check" size={15} /> {t('market.publish')}</Button>
				</div>
			)}
			{err && <div className="hk-error-note" role="alert">{err}</div>}
		</div>
	);
}

function Vendors() {
	const { client, active } = useStores();
	const { t } = useI18n();
	const changed = useDataChanged();
	const storeId = active?.id ?? '';
	const [search, setSearch] = useSticky(`market.search.${storeId}`, '');
	const [due, setDue] = useSticky<boolean>(`market.due.${storeId}`, false);

	const { items, total, loading, error, hasMore, loadingMore, moreError, loadMore } = usePaged<MarketVendor>({
		enabled: !!client && !!active,
		// what is owed changes with every order: always asked to the shop
		read: async () => null,
		fetch: (start) => client!.getMarketVendors({ search: search || undefined, due, limit: PAGE, start }),
		write: async () => {},
		deps: [storeId, search, due, changed.version('market')],
		debounceMs: search ? 300 : 0,
	});

	return (
		<>
			<Search value={search} onChange={setSearch} placeholder={t('market.search')} />
			<div className="hk-filter-bar">
				<button type="button" className={`hk-chip${!due ? ' hk-on' : ''}`} onClick={() => setDue(false)}>{t('market.allVendors')}</button>
				<button type="button" className={`hk-chip${due ? ' hk-on' : ''}`} onClick={() => setDue(true)}>{t('market.owedOnly')}</button>
			</div>
			{loading ? (
				<div className="hk-center-col"><Spinner /></div>
			) : error ? (
				<div className="hk-error-note">{tError(t, error)}</div>
			) : items.length === 0 ? (
				<div className="hk-empty">{t('market.noVendors')}</div>
			) : (
				<div>
					{items.map((v) => (
						<NavLink key={v.id} to={`/market/vendors/${v.id}`} className={({ isActive }) => `hk-row${isActive ? ' hk-row--on' : ''}`}>
							{v.image ? <img className="hk-avatar-img" src={v.image} alt="" loading="lazy" /> : <div className="hk-avatar">{(v.name || '?').charAt(0).toUpperCase()}</div>}
							<div className="hk-row-grow">
								<span className="hk-row-title">{v.name}</span>
								<span className="hk-row-sub">{v.published ? v.email : t('market.waitingApproval')}</span>
							</div>
							<div className="hk-row-rt">
								{v.due.length
									? v.due.map((d) => <span key={d.currency_id} className="hk-row-title">{d.text}</span>)
									: <span className="hk-row-sub">{t('market.nothingOwed')}</span>}
							</div>
						</NavLink>
					))}
					<LoadMore shown={items.length} total={total} hasMore={hasMore} loading={loadingMore} error={moreError} onLoad={loadMore} />
				</div>
			)}
		</>
	);
}
