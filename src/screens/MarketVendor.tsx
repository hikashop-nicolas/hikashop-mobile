import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useStores } from '../app/store-context';
import { useDataChanged } from '../app/data-changed';
import { useI18n, tError } from '../i18n';
import { ApiError } from '../core';
import type { MarketVendorDetail } from '../core';
import { Screen, Spinner, Button, Icon, Modal } from '../ui';
import { fmtDate } from '../app/utils';
import { useMarketManage } from '../app/market';
import { visibleTabs } from '../app/tabs';

function errorCode(e: unknown): string {
	return e instanceof ApiError ? e.code : 'generic';
}

// One vendor of the marketplace: what is owed to it, recording its payment, and its last payments.
export function MarketVendorScreen() {
	const { id } = useParams();
	const { client, active } = useStores();
	const tabs = new Set(visibleTabs(active).map((d) => d.key));
	const { t, locale } = useI18n();
	const nav = useNavigate();
	const changed = useDataChanged();
	const manage = useMarketManage();
	const vendorId = Number(id);
	const [v, setV] = useState<MarketVendorDetail | null>(null);
	const [error, setError] = useState('');
	const [paying, setPaying] = useState(false);
	const [notify, setNotify] = useState(true);
	const [busy, setBusy] = useState(false);
	const [actionError, setActionError] = useState('');
	const [done, setDone] = useState('');

	useEffect(() => {
		if (!client || !vendorId) return;
		let live = true;
		client.getMarketVendor(vendorId)
			.then((d) => { if (live) { setV(d); setError(''); } })
			.catch((e) => { if (live) setError(errorCode(e)); });
		return () => { live = false; };
	}, [client, vendorId]);

	// the shop pays only when, all currencies together, the market owes the vendor
	const owed = v?.total ? v.total.value : (v?.due ?? []).reduce((sum, d) => sum + d.value, 0);
	const listing = (path: string) => nav(`${path}?${new URLSearchParams({ vendor: String(vendorId), vendorName: v?.name ?? '' })}`);

	async function act(run: () => Promise<MarketVendorDetail>, after?: (d: MarketVendorDetail) => void) {
		if (busy) return;
		setBusy(true);
		setActionError('');
		try {
			const d = await run();
			setV(d);
			after?.(d);
			changed.bump('market');
		} catch (e) {
			setActionError(tError(t, errorCode(e)));
		} finally {
			setBusy(false);
		}
	}

	const pay = () => act(() => client!.payMarketVendor(vendorId, notify), (d) => {
		setPaying(false);
		setDone(t('market.paid', { number: d.paid_order?.number ?? '', total: d.paid_order?.total_text ?? '' }));
	});

	return (
		<Screen
			title={v?.name || t('market.vendor')}
			left={<button className="hk-iconbtn" onClick={() => nav('/market')} aria-label={t('common.back')}><Icon name="back" size={24} /></button>}
		>
			{error && !v ? (
				<div className="hk-error-note">{tError(t, error)}</div>
			) : !v ? (
				<div className="hk-center-col"><Spinner /></div>
			) : (
				<>
					<div className="hk-card hk-card--pad hk-form">
						<div className="hk-row" style={{ padding: 0 }}>
							{v.image ? <img className="hk-avatar-img" src={v.image} alt="" /> : <div className="hk-avatar">{(v.name || '?').charAt(0).toUpperCase()}</div>}
							<div className="hk-row-grow">
								<span className="hk-row-title">{v.name}</span>
								<span className="hk-row-sub">{v.email}</span>
								<span className="hk-row-sub">
									{t('market.vendorSince', { date: fmtDate(v.created, locale) })} · {t('market.productCount', { count: v.products })}
									{v.waiting > 0 && ` · ${t('market.productsToApprove', { count: v.waiting })}`}
								</span>
							</div>
							{!v.published && <span className="hk-status hk-status--warn">{t('market.waitingApproval')}</span>}
						</div>
						<div className="hk-btn-row">
							{manage && !v.published && (
								<Button size="sm" variant="pri" disabled={busy} onClick={() => void act(() => client!.publishMarketVendor(vendorId))}><Icon name="check" size={15} /> {t('market.publish')}</Button>
							)}
							{tabs.has('orders') && <Button size="sm" onClick={() => listing('/orders')}><Icon name="orders" size={15} /> {t('market.vendorOrders')}</Button>}
							{tabs.has('products') && <Button size="sm" onClick={() => listing('/products')}><Icon name="products" size={15} /> {t('market.vendorProducts')}</Button>}
						</div>
					</div>

					<div className="hk-card hk-card--pad hk-form">
						<div className="hk-card-head"><span className="hk-row-title">{t('market.owed')}</span></div>
						{v.due.length ? v.due.map((d) => (
							<div key={d.currency_id} className="hk-row" style={{ padding: 0 }}>
								<div className="hk-row-grow">
									<span className="hk-row-title">{d.text}</span>
									<span className="hk-row-sub">{t('market.transactions', { count: d.count })}</span>
								</div>
							</div>
						)) : <div className="hk-empty-inline">{t('market.nothingOwed')}</div>}
						{manage && owed > 0 && (
							<div className="hk-btn-row">
								<Button size="sm" variant="pri" disabled={busy} onClick={() => { setDone(''); setPaying(true); }}><Icon name="cash" size={15} /> {t('market.recordPayment')}</Button>
							</div>
						)}
						{done && <div role="status"><span className="hk-status hk-status--ok">{done}</span></div>}
					</div>

					<div className="hk-card hk-card--pad">
						<div className="hk-card-head"><span className="hk-row-title">{t('market.payments')}</span></div>
						{v.payments.length ? v.payments.map((p) => (
							<div key={p.id} className="hk-row" style={{ padding: 0 }}>
								<div className="hk-row-grow">
									<span className="hk-row-title">{p.number}</span>
									<span className="hk-row-sub">{fmtDate(p.date, locale)} · {p.status_text}</span>
								</div>
								<span className="hk-row-title">{p.total_text}</span>
							</div>
						)) : <div className="hk-empty-inline">{t('market.noPayments')}</div>}
					</div>
					{actionError && !paying && <div className="hk-error-note" role="alert">{actionError}</div>}
				</>
			)}
			{paying && v && (
				<Modal title={t('market.recordPayment')} onClose={() => setPaying(false)}
					footer={<>
						<Button onClick={() => setPaying(false)}>{t('common.cancel')}</Button>
						<Button variant="pri" disabled={busy} onClick={() => void pay()}>{t('market.confirmPayment')}</Button>
					</>}>
					<div className="hk-form">
						<p>{t('market.payQuestion', { vendor: v.name, total: v.total?.text || v.due.map((d) => d.text).join(' + ') })}</p>
						<p className="hk-row-sub">{t('market.payHint')}</p>
						<label className="hk-check">
							<input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} />
							<span>{t('market.notifyVendor')}</span>
						</label>
						{actionError && <div className="hk-error-note" role="alert">{actionError}</div>}
					</div>
				</Modal>
			)}
		</Screen>
	);
}
