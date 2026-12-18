import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useStores } from '../app/store-context';
import { usePaged } from '../app/use-paged';
import { useSticky } from '../app/use-sticky';
import { useDataChanged } from '../app/data-changed';
import { useI18n, tError } from '../i18n';
import type { ApprovalStatus, AuctionApproval } from '../core';
import { Screen, Spinner, LoadMore, Button, Icon, Field } from '../ui';
import { fmtDate } from '../app/utils';

const PAGE = 30;
type Filter = ApprovalStatus | 'all';

// The bidders asking HikaAuction's approval, approved or declined as from the backend.
export function AuctionApprovals() {
	const { client, active, cache } = useStores();
	const { t, locale } = useI18n();
	const nav = useNavigate();
	const changed = useDataChanged();
	const storeId = active?.id ?? '';
	const [status, setStatus] = useSticky<Filter>(`auctions.approvals.${storeId}`, 'pending');

	const { items, total, loading, error, hasMore, loadingMore, moreError, loadMore } = usePaged<AuctionApproval>({
		enabled: !!client && !!active,
		read: () => cache.getAuctionApprovals(storeId, status),
		fetch: (start) => client!.getAuctionApprovals({ status, limit: PAGE, start }),
		write: async (p) => { await cache.putAuctionApprovals(storeId, status, p); },
		deps: [storeId, status, changed.version('auctions')],
	});

	const filters: [Filter, string][] = [['pending', 'approvals.filterPending'], ['approved', 'approvals.filterApproved'], ['declined', 'approvals.filterDeclined'], ['all', 'approvals.filterAll']];

	return (
		<Screen title={t('approvals.title')}
			left={<button className="hk-iconbtn" onClick={() => nav('/auctions')} aria-label={t('common.back')}><Icon name="back" size={24} /></button>}>
			<div className="hk-filter-bar">
				{filters.map(([v, key]) => (
					<button key={v} type="button" className={`hk-chip${status === v ? ' hk-on' : ''}`} onClick={() => setStatus(v)}>{t(key)}</button>
				))}
			</div>
			{loading ? (
				<div className="hk-center-col"><Spinner /></div>
			) : error ? (
				<div className="hk-error-note">{tError(t, error)}</div>
			) : items.length === 0 ? (
				<div className="hk-empty">{t('approvals.none')}</div>
			) : (
				<div>
					{items.map((a) => <ApprovalCard key={a.id} approval={a} locale={locale} onDone={() => changed.bump('auctions')} />)}
					<LoadMore shown={items.length} total={total} hasMore={hasMore} loading={loadingMore} error={moreError} onLoad={loadMore} />
				</div>
			)}
		</Screen>
	);
}

function ApprovalCard({ approval, locale, onDone }: { approval: AuctionApproval; locale: string; onDone: () => void }) {
	const { client } = useStores();
	const { t } = useI18n();
	const [a, setA] = useState(approval);
	const [note, setNote] = useState(approval.note);
	const [notify, setNotify] = useState(true);
	const [busy, setBusy] = useState(false);
	const [err, setErr] = useState('');

	async function decide(decision: 'approve' | 'decline') {
		if (!client || busy) return;
		setBusy(true);
		setErr('');
		try {
			setA(await client.decideAuctionApproval(a.id, decision, { note, notify }));
			onDone();
		} catch (e) {
			const code = (e && typeof e === 'object' && typeof (e as { code?: unknown }).code === 'string') ? (e as { code: string }).code : 'generic';
			setErr(tError(t, code));
		} finally {
			setBusy(false);
		}
	}

	const tone = a.status === 'approved' ? 'ok' : a.status === 'declined' ? 'crit' : 'neutral';
	return (
		<div className="hk-card hk-card--pad hk-form">
			<div className="hk-row" style={{ padding: 0 }}>
				<div className="hk-row-grow">
					<span className="hk-row-title">
						{a.bidder.customer_id > 0 ? <Link to={`/customers/${a.bidder.customer_id}`}>{a.bidder.name}</Link> : a.bidder.name}
					</span>
					<span className="hk-row-sub">{a.sale} · {fmtDate(a.created, locale)}</span>
				</div>
				<span className={`hk-status hk-status--${tone}`}>{t(`approvals.status.${a.status}`)}</span>
			</div>
			{a.answers.map((x) => (
				<div key={x.namekey} className="hk-row-sub"><strong>{x.label}</strong>{/[?:!.]$/.test(x.label) ? ' ' : ': '}{x.value}</div>
			))}
			<Field label={t('approvals.note')}>
				<textarea className="hk-input" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
			</Field>
			<label className="hk-check">
				<input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} />
				<span>{t('approvals.notify')}</span>
			</label>
			<div className="hk-form-row">
				<Button size="sm" variant="pri" disabled={busy || a.status === 'approved'} onClick={() => void decide('approve')}><Icon name="check" size={15} /> {t('approvals.approve')}</Button>
				<Button size="sm" disabled={busy || a.status === 'declined'} onClick={() => void decide('decline')}><Icon name="close" size={15} /> {t('approvals.decline')}</Button>
			</div>
			{err && <div className="hk-error-note" role="alert">{err}</div>}
		</div>
	);
}
