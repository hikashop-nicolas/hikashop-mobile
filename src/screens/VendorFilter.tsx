import { useEffect, useState } from 'react';
import { useStores } from '../app/store-context';
import { NONE_VENDOR, type VendorFilterState } from '../app/vendor-filter';
import { useI18n } from '../i18n';
import type { MarketVendor } from '../core';
import { Icon, Search, Spinner } from '../ui';

// onToggle: the listing closes its other filter panel
export function VendorFilterChips({ f, onToggle }: { f: VendorFilterState; onToggle?: () => void }) {
	const { t } = useI18n();
	if (!f.enabled) return null;
	return (
		<>
			<button type="button" className={`hk-chip${f.vendor.id ? ' hk-on' : ''}`} aria-expanded={f.open} onClick={() => { onToggle?.(); f.setOpen((v) => !v); }}>
				{f.vendor.id ? f.vendor.name : t('market.filterByVendor')}
				<Icon name="chevron" size={14} className={f.open ? 'hk-rot90' : ''} />
			</button>
			{f.vendor.id > 0 && (
				<button type="button" className="hk-chip" onClick={() => { f.setVendor(NONE_VENDOR); f.setOpen(() => false); }}>
					{t('market.allVendorsFilter')} <Icon name="close" size={13} />
				</button>
			)}
		</>
	);
}

export function VendorFilterPanel({ f }: { f: VendorFilterState }) {
	const { client } = useStores();
	const { t } = useI18n();
	const [search, setSearch] = useState('');
	const [list, setList] = useState<MarketVendor[] | null>(null);
	const [error, setError] = useState(false);
	const show = f.enabled && f.open;

	useEffect(() => {
		if (!show || !client) return;
		let live = true;
		const timer = setTimeout(() => {
			client.getMarketVendors({ search: search || undefined, limit: 30 })
				.then((p) => { if (live) { setList(p.items); setError(false); } })
				.catch(() => { if (live) setError(true); });
		}, search ? 300 : 0);
		return () => { live = false; clearTimeout(timer); };
	}, [show, client, search]);

	if (!show) return null;
	return (
		<div className="hk-card" style={{ marginBottom: 'var(--hk-s3)', overflow: 'hidden', flexShrink: 0 }}>
			<Search value={search} onChange={setSearch} placeholder={t('market.search')} />
			{error ? (
				<div className="hk-error-note">{t('market.vendorsUnavailable')}</div>
			) : list === null ? (
				<div className="hk-center-col"><Spinner /></div>
			) : list.length === 0 ? (
				<div className="hk-empty">{t('market.noVendors')}</div>
			) : list.map((v) => (
				<button key={v.id} type="button" className="hk-row hk-row--btn" style={{ paddingInline: 'var(--hk-s4)' }} aria-pressed={f.vendor.id === v.id}
					onClick={() => { f.setVendor({ id: v.id, name: v.name }); f.setOpen(() => false); }}>
					<span className="hk-row-grow"><span className="hk-row-title">{v.name}</span></span>
					{f.vendor.id === v.id && <Icon name="check" size={16} />}
				</button>
			))}
		</div>
	);
}
