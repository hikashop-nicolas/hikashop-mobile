import { NavLink, useNavigate } from 'react-router-dom';
import { useStores } from '../app/store-context';
import { usePaged } from '../app/use-paged';
import { useSticky } from '../app/use-sticky';
import { useDataChanged } from '../app/data-changed';
import { useT, tError } from '../i18n';
import type { AuctionItem } from '../core';
import { toneClass } from '../app/auctions';
import { Screen, Search, Spinner, LoadMore, Button, Icon } from '../ui';

const PAGE = 30;
type Filter = 'running' | 'upcoming' | 'ended' | 'all';

// HikaAuction's auctions by state (the auction/ routes of HikaAuction 6.3.0).
export function Auctions() {
	const { client, active, cache } = useStores();
	const t = useT();
	const nav = useNavigate();
	const changed = useDataChanged();
	const storeId = active?.id ?? '';
	const [search, setSearch] = useSticky(`auctions.search.${storeId}`, '');
	const [status, setStatus] = useSticky<Filter>(`auctions.status.${storeId}`, 'running');
	const filterKey = `${status}|${search}`;

	const { items, total, loading, error, hasMore, loadingMore, moreError, loadMore } = usePaged<AuctionItem>({
		enabled: !!client && !!active,
		read: () => cache.getAuctions(storeId, filterKey),
		fetch: (start) => client!.getAuctions({ status, search: search || undefined, limit: PAGE, start }),
		write: async (p) => { await cache.putAuctions(storeId, filterKey, p); },
		deps: [storeId, search, status, changed.version('auctions')],
		debounceMs: search ? 300 : 0,
	});

	const filters: [Filter, string][] = [['running', 'auctions.filterRunning'], ['upcoming', 'auctions.filterUpcoming'], ['ended', 'auctions.filterEnded'], ['all', 'auctions.filterAll']];

	return (
		<Screen scrollResetKey={filterKey} title={t('auctions.title')}
			right={<Button size="sm" onClick={() => nav('/auctions/approvals')}><Icon name="check" size={15} /> {t('auctions.approvals')}</Button>}>
			<Search value={search} onChange={setSearch} placeholder={t('auctions.search')} />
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
				<div className="hk-empty">{t('auctions.none')}</div>
			) : (
				<div>
					{items.map((a) => (
						<NavLink key={a.id} to={`/auctions/${a.id}`} className={({ isActive }) => `hk-row${isActive ? ' hk-row--on' : ''}`}>
							<div className="hk-row-grow">
								<span className="hk-row-title">{a.name}</span>
								<span className="hk-row-sub">{a.status_text} · {t('auctions.bids', { count: a.number_bids })}{a.leader ? ` · ${a.leader.name}` : ''}</span>
							</div>
							<div className="hk-row-rt">
								<span className="hk-row-title">{a.current_price_text}</span>
								<span className={toneClass(a.badge.tone)}>{a.badge.text}</span>
							</div>
						</NavLink>
					))}
					<LoadMore shown={items.length} total={total} hasMore={hasMore} loading={loadingMore} error={moreError} onLoad={loadMore} />
				</div>
			)}
		</Screen>
	);
}
