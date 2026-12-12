import { useCallback, useEffect, useRef, useState } from 'react';
import { applyStock, loadCatalog, syncCatalog } from '../../core';
import type { ApiClient, CatalogItem, CatalogMeta } from '../../core';
import { EMPTY_META } from '../../core';
import { posCatalog } from '../../app/pos-local';

export interface TillCatalog {
	items: Map<number, CatalogItem>;
	meta: CatalogMeta;
	syncing: boolean;
	// Ask the shop whether the copy moved; resolves false when the shop could not be reached.
	sync: () => Promise<boolean>;
}

const STOCK_EVERY = 60_000;
const SYNC_EVERY = 5 * 60_000;

// The catalogue the till sells from when the shop is out of reach: read from the device at once,
// brought up to date on open and every few minutes, its stock polled more often.
export function useTillCatalog(client: ApiClient | null, storeId: string, active: boolean, onReach: (ok: boolean) => void): TillCatalog {
	const [items, setItems] = useState<Map<number, CatalogItem>>(new Map());
	const [meta, setMeta] = useState<CatalogMeta>(EMPTY_META);
	const [syncing, setSyncing] = useState(false);
	const busy = useRef(false);
	const reach = useRef(onReach);
	reach.current = onReach;

	useEffect(() => {
		if (!storeId) return;
		let alive = true;
		void loadCatalog(posCatalog, storeId).then((c) => { if (alive) { setItems(c.items); setMeta(c.meta); } });
		return () => { alive = false; };
	}, [storeId]);

	const sync = useCallback(async (): Promise<boolean> => {
		if (!client || !storeId || busy.current) return true;
		busy.current = true;
		setSyncing(true);
		try {
			const r = await syncCatalog({
				fingerprint: () => client.posCatalogFingerprint(),
				buckets: (list) => client.posCatalog(list),
			}, posCatalog, storeId);
			if (r.fetched > 0) setItems((await loadCatalog(posCatalog, storeId)).items);
			setMeta(r.meta);
			reach.current(true);
			return true;
		} catch (e) {
			const network = (e as { code?: string }).code === 'network';
			if (network) reach.current(false);
			return !network;
		} finally {
			busy.current = false;
			setSyncing(false);
		}
	}, [client, storeId]);

	useEffect(() => {
		if (!active) return;
		void sync();
		const id = setInterval(() => void sync(), SYNC_EVERY);
		return () => clearInterval(id);
	}, [active, sync]);

	useEffect(() => {
		if (!active || !client) return;
		const id = setInterval(() => {
			client.posCatalogStock().then((s) => { setItems((m) => applyStock(m, s)); reach.current(true); })
				.catch((e) => { if ((e as { code?: string }).code === 'network') reach.current(false); });
		}, STOCK_EVERY);
		return () => clearInterval(id);
	}, [active, client]);

	return { items, meta, syncing, sync };
}
