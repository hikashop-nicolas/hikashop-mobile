import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useStores } from '../app/store-context';
import { useI18n, tError } from '../i18n';
import type { VendorEarnings as Earnings } from '../core';
import { Screen, Spinner, Button, Icon } from '../ui';
import { fmtDate } from '../app/utils';

const codeOf = (e: unknown) => (e as { code?: string })?.code ?? 'generic';

// A vendor's device: what the market owes the vendor, asking to be paid, and its payments.
export function VendorEarnings() {
	const nav = useNavigate();
	const { t, locale } = useI18n();
	const { client } = useStores();
	const [earnings, setEarnings] = useState<Earnings | null>(null);
	const [error, setError] = useState('');
	const [busy, setBusy] = useState(false);
	const [sent, setSent] = useState(false);
	const [requestError, setRequestError] = useState('');

	useEffect(() => {
		if (!client) return;
		let alive = true;
		client.getVendorEarnings()
			.then((e) => { if (alive) setEarnings(e); })
			.catch((e) => { if (alive) setError(tError(t, codeOf(e))); });
		return () => { alive = false; };
	}, [client, t]);

	async function request() {
		if (!client || busy) return;
		setBusy(true);
		setRequestError('');
		try {
			setEarnings(await client.requestVendorPayment());
			setSent(true);
		} catch (e) {
			setRequestError(tError(t, codeOf(e)));
		} finally {
			setBusy(false);
		}
	}

	return (
		<Screen title={t('vendor.earnings')}
			left={<button className="hk-iconbtn" onClick={() => nav(-1)} aria-label={t('common.back')}><Icon name="back" size={24} /></button>}>
			{!earnings && !error ? <Spinner /> : null}
			{error && <div className="hk-error-note" role="alert">{error}</div>}
			{earnings && (
				<>
					<div className="hk-card hk-card--pad">
						<span className="hk-muted">{t('vendor.owed')}</span>
						<div className="hk-row-title" style={{ fontSize: '1.5rem', marginTop: 'var(--hk-s1)' }}>{earnings.owed.text}</div>
						<span className="hk-row-sub">{t('vendor.unpaidOrders', { count: earnings.owed.count })}</span>
						{earnings.may_request && (
							<div style={{ marginTop: 'var(--hk-s3)' }}>
								{sent ? (
									<p role="status">{t('vendor.requestSent')}</p>
								) : earnings.can_request ? (
									<Button variant="pri" disabled={busy} onClick={() => void request()}>
										<Icon name="cash" size={16} /> {t('vendor.requestPayment')}
									</Button>
								) : earnings.owed.value > 0 && earnings.min.value > 0 ? (
									<p className="hk-muted">{t('vendor.requestMin', { amount: earnings.min.text })}</p>
								) : null}
								{requestError && <div className="hk-error-note" role="alert" style={{ marginTop: 'var(--hk-s3)' }}>{requestError}</div>}
							</div>
						)}
					</div>
					{earnings.payments && (
						<div className="hk-card hk-card--pad">
							<div className="hk-card-head"><span className="hk-row-title">{t('market.payments')}</span></div>
							{earnings.payments.length ? earnings.payments.map((p) => (
								<div key={p.id} className="hk-row" style={{ padding: 0 }}>
									<div className="hk-row-grow">
										<span className="hk-row-title">{p.number}</span>
										<span className="hk-row-sub">{fmtDate(p.date, locale)} · {p.status_text}</span>
									</div>
									<span className="hk-row-title">{p.total_text}</span>
								</div>
							)) : <div className="hk-empty-inline">{t('market.noPayments')}</div>}
						</div>
					)}
				</>
			)}
		</Screen>
	);
}
