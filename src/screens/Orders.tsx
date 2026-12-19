import { useState } from 'react';
import { useNavigate, NavLink } from 'react-router-dom';
import { useStores } from '../app/store-context';
import { allowed } from '../app/endpoints';
import { usePaged } from '../app/use-paged';
import { useSticky } from '../app/use-sticky';
import { useVendorFilter } from '../app/vendor-filter';
import { VendorFilterChips, VendorFilterPanel } from './VendorFilter';
import { useI18n, tError } from '../i18n';
import { ordersFilterKey } from '../core';
import type { OrderSummary } from '../core';
import { Screen, Search, StatusChip, Money, Spinner, NewButton, LoadMore } from '../ui';
import { fmtDate } from '../app/utils';
import { NewOrderModal } from './NewOrderModal';
import { useStatuses } from '../app/statuses';
import { ListingFields } from './ListingFields';
import { useDataChanged } from '../app/data-changed';
import { useMassActions } from '../app/use-massactions';
import { MassActionBar, PickBox } from './MassActionBar';

// Rows per request. The connector caps a page at 100.
const PAGE = 30;

export function Orders() {
	const { client, active, cache } = useStores();
	const changed = useDataChanged();
	const { t, locale } = useI18n();
	const { statuses, statusLabel } = useStatuses();
	const nav = useNavigate();
	const [creating, setCreating] = useState(false);
	const storeId = active?.id ?? '';
	// Kept while you step away to another tab, per store, the way the backend keeps its own.
	const [status, setStatus] = useSticky(`orders.status.${storeId}`, '');
	const [search, setSearch] = useSticky(`orders.search.${storeId}`, '');
	const vendorFilter = useVendorFilter('orders');
	const vendorId = vendorFilter.vendor.id;
	const filterKey = ordersFilterKey(status, search) + (vendorId ? `|v${vendorId}` : '');
	// The shop's own bulk operations over a picked set of rows.
	const mass = useMassActions('order', filterKey);

	const { items, total, fields, loading, error, hasMore, loadingMore, moreError, loadMore } = usePaged<OrderSummary>({
		enabled: !!client && !!active,
		read: () => cache.getOrders(storeId, filterKey),
		fetch: (start) => client!.getOrders({ status: status || undefined, search: search || undefined, vendor_id: vendorId || undefined, limit: PAGE, start }),
		write: async (p) => { await cache.putOrders(storeId, filterKey, p); },
		deps: [storeId, status, search, vendorId, changed.version('orders')],
		debounceMs: search ? 300 : 0,
	});


	return (
		<Screen
			scrollResetKey={`${status}|${search}|${vendorId}`}
			title={t('orders.title')}
			right={allowed(active, 'orders.create') ? <NewButton onClick={() => setCreating(true)} /> : undefined}
		>
			<Search value={search} onChange={setSearch} placeholder={t('orders.search')} />
			{/* A chip per status is fine for a shop with four of them and fills the screen for a
			    shop with fifteen, so this is the same select the order form changes a status with. */}
			<div className="hk-filter-bar">
				<select className="hk-select hk-filter-select" value={status} onChange={(e) => setStatus(e.target.value)}
					aria-label={t('orders.filterByStatus')}>
					<option value="">{t('orders.filter.all')}</option>
					{statuses.map((s) => (
						<option key={s.namekey} value={s.namekey}>{statusLabel(s.namekey)}</option>
					))}
				</select>
				<VendorFilterChips f={vendorFilter} />
			</div>
			<VendorFilterPanel f={vendorFilter} />
			<MassActionBar state={mass} />
			{loading ? (
				<div className="hk-center-col"><Spinner /></div>
			) : error ? (
				<div className="hk-error-note">{tError(t, error)}</div>
			) : items.length === 0 ? (
				<div className="hk-empty">{t('orders.none')}</div>
			) : (
				<div>
					{items.map((o) => (
						<div key={o.id} className={`hk-row${mass.chosen.has(o.id) ? ' hk-row--picked' : ''}`}>
							{mass.available && <PickBox id={o.id} state={mass} label={`#${o.number}`} />}
							<NavLink to={`/orders/${o.id}`} className={({ isActive }) => `hk-rowmain${isActive ? ' hk-row--on' : ''}`}>
							<div className="hk-avatar">{(o.customer.name || o.customer.email || '?').charAt(0).toUpperCase()}</div>
							<div className="hk-row-grow">
								<span className="hk-row-title">#{o.number} · {o.customer.name || o.customer.email || t('common.guest')}</span>
								<span className="hk-row-sub">{fmtDate(o.created, locale)}</span>
								<ListingFields fields={fields} values={o.custom_fields} />
							</div>
							<div className="hk-row-rt"><StatusChip status={o.status} /><Money value={o.total} currency={o.currency_id} /></div>
							</NavLink>
						</div>
					))}
					<LoadMore shown={items.length} total={total} hasMore={hasMore} loading={loadingMore} error={moreError} onLoad={loadMore} />
				</div>
			)}
			{creating && (
				<NewOrderModal
					onClose={() => setCreating(false)}
					onCreated={(orderId) => { setCreating(false); nav(`/orders/${orderId}`); }}
				/>
			)}
		</Screen>
	);
}
