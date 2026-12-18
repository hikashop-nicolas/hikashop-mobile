import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useStores } from '../app/store-context';
import { useCached } from '../app/use-cached';
import { useDataChanged } from '../app/data-changed';
import { useI18n, tError } from '../i18n';
import type { AuctionBid, AuctionDetail as AuctionDetailType } from '../core';
import { Screen, Spinner, Icon, Button, DeleteButton } from '../ui';
import { fmtDate } from '../app/utils';
import { toneClass } from '../app/auctions';

function errorCode(e: unknown): string {
	return (e && typeof e === 'object' && typeof (e as { code?: unknown }).code === 'string') ? (e as { code: string }).code : 'generic';
}

// One auction: where it stands, its bids (each can be deleted, as in the backend) and its restart.
export function AuctionDetail() {
	const { id } = useParams();
	const nav = useNavigate();
	const { client, active, cache } = useStores();
	const { t, locale } = useI18n();
	const changed = useDataChanged();
	const storeId = active?.id ?? '';
	const auctionId = Number(id);

	const { data: fetched, loading, error } = useCached<AuctionDetailType>({
		enabled: !!client && !!active && auctionId > 0,
		read: () => cache.getAuction(storeId, auctionId),
		fetch: () => client!.getAuction(auctionId),
		write: async (a) => { await cache.putAuction(storeId, auctionId, a); },
		deps: [storeId, auctionId, changed.version('auctions')],
	});
	const [auction, setAuction] = useState<AuctionDetailType | null>(null);
	useEffect(() => { if (fetched) setAuction(fetched); }, [fetched]);
	const [busy, setBusy] = useState(false);
	const [actionErr, setActionErr] = useState('');

	async function reload() {
		const fresh = await client!.getAuction(auctionId);
		setAuction(fresh);
		await cache.putAuction(storeId, auctionId, fresh);
		changed.bump('auctions');
	}

	async function act(run: () => Promise<unknown>) {
		if (!client || busy) return;
		setBusy(true);
		setActionErr('');
		try {
			await run();
			await reload();
		} catch (e) {
			setActionErr(tError(t, errorCode(e)));
		} finally {
			setBusy(false);
		}
	}

	function bidLabel(b: AuctionBid): string {
		if (b.type === 'claim' || b.type === 'drawn') return t('auction.wantsIt');
		return b.amount_text;
	}

	const ended = auction?.status === 'sold' || auction?.status === 'unsold';

	return (
		<Screen
			title={auction?.name || t('auction.detailTitle')}
			left={<button className="hk-iconbtn" onClick={() => nav('/auctions')} aria-label={t('common.back')}><Icon name="back" size={24} /></button>}
		>
			{loading && !auction ? (
				<div className="hk-center-col"><Spinner /></div>
			) : error && !auction ? (
				<div className="hk-error-note">{tError(t, error)}</div>
			) : !auction ? (
				<div className="hk-empty">{t('auctions.none')}</div>
			) : (
				<>
					<div className="hk-card hk-card--pad hk-form">
						<div className="hk-row" style={{ padding: 0 }}>
							<div className="hk-row-grow">
								<span className="hk-row-title">{auction.current_price_text}</span>
								<span className="hk-row-sub">{auction.status_text}</span>
							</div>
							<span className={toneClass(auction.badge.tone)}>{auction.badge.text}</span>
						</div>
						{auction.leader && (
							<div className="hk-row-sub">
								{t(ended ? 'auction.winner' : 'auction.leader')}:{' '}
								{auction.leader.customer_id > 0
									? <Link to={`/customers/${auction.leader.customer_id}`}>{auction.leader.name}</Link>
									: auction.leader.name}
							</div>
						)}
						<div className="hk-row-sub">
							{auction.sale_start > 0 && <>{t('auction.starts')}: {fmtDate(auction.sale_start, locale)}<br /></>}
							{auction.sale_end > 0 && <>{t('auction.ends')}: {fmtDate(auction.sale_end, locale)}</>}
						</div>
						<div className="hk-form-row">
							<Button size="sm" onClick={() => nav(`/products/${auction.id}`)}><Icon name="products" size={15} /> {t('auction.openProduct')}</Button>
							{(ended || auction.can_restart) && (
								<Button size="sm" variant="pri" disabled={busy || !auction.can_restart} onClick={() => void act(() => client!.restartAuction(auction.id))}>
									<Icon name="play" size={15} /> {t('auction.restart')}
								</Button>
							)}
						</div>
						{ended && !auction.can_restart && <span className="hk-row-sub">{t('auction.restartNeedsNoBids')}</span>}
						{actionErr && <div className="hk-error-note" role="alert">{actionErr}</div>}
					</div>

					<div className="hk-card hk-card--pad">
						<div className="hk-card-head"><span className="hk-muted hk-row-grow">{t('auction.bidsTitle')}</span></div>
						{auction.bids.length === 0 ? (
							<div className="hk-empty">{t('auction.noBids')}</div>
						) : auction.bids.map((b) => (
							<div key={b.id} className="hk-row">
								<div className="hk-row-grow">
									<span className="hk-row-title">
										{bidLabel(b)}
										{!b.active && <span className="hk-status hk-status--crit" style={{ marginLeft: 'var(--hk-s2)' }}>{t('auction.cancelled')}</span>}
										{b.type === 'buynow' && <span className="hk-status hk-status--ok" style={{ marginLeft: 'var(--hk-s2)' }}>{t('auction.buyNow')}</span>}
									</span>
									<span className="hk-row-sub">{b.bidder.name} · {fmtDate(b.created, locale)}</span>
								</div>
								<DeleteButton mode="icon" label={t('auction.deleteBid')} disabled={busy}
									confirmMessage={t('auction.deleteBidConfirm', { name: b.bidder.name, amount: bidLabel(b) })}
									onConfirm={() => act(() => client!.deleteAuctionBid(b.id))} />
							</div>
						))}
					</div>
				</>
			)}
		</Screen>
	);
}
