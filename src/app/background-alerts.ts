import { useEffect, useRef } from 'react';
import { Capacitor, registerPlugin } from '@capacitor/core';
import type { PluginListenerHandle } from '@capacitor/core';
import { API_PATH } from '../core/api';
import type { Store, NotifySettings } from '../core';
import type { StoreRegistry } from '../core/stores';
import type { TFunc } from '../i18n';

// The Android app's alerts while it is closed (D5): a scheduled job in the app (AlertsWorker.java)
// polls every paired shop as the open app does. The open app hands it the shops, the settings and
// how far it got, and takes back how far the job got, so an alert never shows twice.

interface Cursor { order?: number; inbox?: number; low?: Record<string, number>; lowAt?: number; kinds?: string }
interface AlertsPlugin {
	sync(data: {
		enabled: boolean;
		stores: { id: string; api: string; token: string }[];
		settings: { newOrders: boolean; lowStock: boolean; threshold: number; sound: boolean; kinds: string[] };
		strings: Record<string, string>;
		active: string;
		foregroundUntil: number;
		cursors: Record<string, Cursor>;
	}): Promise<void>;
	cursor(o: { store: string }): Promise<Cursor>;
	put(o: { store: string; cursor: Cursor }): Promise<void>;
	pending(): Promise<{ path?: string; store?: string }>;
	monitor(): Promise<{ on: boolean }>;
	setMonitor(o: { on: boolean }): Promise<void>;
	clear(): Promise<void>;
	addListener(event: 'alertOpened', fn: (o: { path?: string; store?: string }) => void): Promise<PluginListenerHandle>;
}

const Alerts = registerPlugin<AlertsPlugin>('Alerts');
const native = () => Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';

// Whether alerts can come with the app closed: the Android app's scheduled job.
export const backgroundAlertsSupported = native;

// The store monitor: a round about every minute, with a notification on while it runs.
export async function monitorOn(): Promise<boolean> {
	if (!native()) return false;
	try {
		return (await Alerts.monitor()).on;
	} catch {
		return false;
	}
}

export async function setMonitor(on: boolean): Promise<boolean> {
	if (!native()) return false;
	try {
		await Alerts.setMonitor({ on });
		return on;
	} catch {
		return false;
	}
}

// The keys the open app keeps its own progress under (use-order-poll.ts).
export const cursorKeys = (id: string) => ({
	order: `hk.notify.cursor.${id}`,
	low: `hk.notify.lowstock.${id}`,
	lowAt: `hk.notify.lowstock.at.${id}`,
	inbox: `hk.notify.inbox.${id}`,
	kinds: `hk.notify.inboxkinds.${id}`,
});

// While the app is visible it polls the active shop itself; the job leaves that one alone until a
// little after the last word from the app.
const FOREGROUND_MS = 90_000;
const SYNC_MS = 30_000;

export function localCursor(id: string): Cursor {
	const k = cursorKeys(id);
	const c: Cursor = {};
	const order = Number(localStorage.getItem(k.order) || '0');
	if (order > 0) c.order = order;
	const inbox = localStorage.getItem(k.inbox);
	if (inbox !== null) c.inbox = Number(inbox);
	const low = localStorage.getItem(k.low);
	if (low !== null) {
		try { c.low = JSON.parse(low) as Record<string, number>; c.lowAt = Number(localStorage.getItem(k.lowAt) || '0'); } catch { /* ignore */ }
	}
	const kinds = localStorage.getItem(k.kinds);
	if (kinds !== null) c.kinds = kinds;
	return c;
}

// Take what the job moved since: the furthest order and inbox alert, the newer low stock list.
export function mergeCursor(id: string, theirs: Cursor): void {
	const k = cursorKeys(id);
	if (typeof theirs.order === 'number' && theirs.order > Number(localStorage.getItem(k.order) || '0')) localStorage.setItem(k.order, String(theirs.order));
	if (typeof theirs.inbox === 'number') {
		const mine = localStorage.getItem(k.inbox);
		if (mine !== null && theirs.inbox > Number(mine)) localStorage.setItem(k.inbox, String(theirs.inbox));
	}
	if (theirs.low && (theirs.lowAt ?? 0) > Number(localStorage.getItem(k.lowAt) || '0')) {
		localStorage.setItem(k.low, JSON.stringify(theirs.low));
		localStorage.setItem(k.lowAt, String(theirs.lowAt));
	}
}

// Before the open app polls a shop, on Android.
export async function takeBackgroundCursor(id: string): Promise<void> {
	if (!native()) return;
	try {
		mergeCursor(id, await Alerts.cursor({ store: id }));
	} catch {
		// an older build without the job
	}
}

// After the open app polls a shop: what it showed, the job must not show again.
export async function giveBackgroundCursor(id: string): Promise<void> {
	if (!native()) return;
	try {
		await Alerts.put({ store: id, cursor: localCursor(id) });
	} catch {
		// an older build without the job
	}
}

export function useBackgroundAlerts(stores: Store[], registry: StoreRegistry, active: Store | null, enabled: boolean, settings: NotifySettings, t: TFunc): void {
	const latest = useRef({ stores, registry, active, enabled, settings, t });
	latest.current = { stores, registry, active, enabled, settings, t };

	useEffect(() => {
		if (!native()) return;
		let cancelled = false;
		const sync = async (visible: boolean) => {
			const { stores: list, registry: reg, active: act, enabled: on, settings: s, t: tr } = latest.current;
			const shops: { id: string; api: string; token: string }[] = [];
			for (const st of list) {
				const token = await reg.token(st.id);
				if (token) shops.push({ id: st.id, api: st.baseUrl.replace(/\/+$/, '') + API_PATH, token });
			}
			if (cancelled) return;
			const cursors: Record<string, Cursor> = {};
			if (act) cursors[act.id] = localCursor(act.id);
			await Alerts.sync({
				enabled: on,
				stores: shops,
				settings: { newOrders: s.newOrders, lowStock: s.lowStock, threshold: s.lowStockThreshold, sound: s.sound, kinds: Object.keys(s.kinds).filter((k) => s.kinds[k]).sort() },
				strings: {
					newOrder: tr('notify.newOrder', { number: '{number}' }),
					lowStock: tr('notify.lowStock'),
					lowStockBody: tr('notify.lowStockBody', { name: '{name}', count: '{count}' }),
					guest: tr('common.guest'),
					channel: tr('notifications.title'),
					monitorChannel: tr('notifications.monitor'),
					monitorTitle: tr('notifications.monitorTitle'),
					monitorText: tr('notifications.monitorText', { count: '{count}', time: '{time}' }),
					monitorStop: tr('notifications.monitorStop'),
				},
				active: act?.id ?? '',
				foregroundUntil: visible ? Date.now() + FOREGROUND_MS : 0,
				cursors,
			}).catch(() => undefined);
		};
		void sync(document.visibilityState === 'visible');
		const timer = setInterval(() => { if (document.visibilityState === 'visible') void sync(true); }, SYNC_MS);
		const onVisible = () => void sync(document.visibilityState === 'visible');
		document.addEventListener('visibilitychange', onVisible);
		return () => {
			cancelled = true;
			clearInterval(timer);
			document.removeEventListener('visibilitychange', onVisible);
		};
	}, [stores, registry, active, enabled, settings]);
}

// A tapped background alert: where it leads, as path?store=<id>.
export function onBackgroundAlertOpened(go: (to: string) => void): () => void {
	if (!native()) return () => undefined;
	const open = (o: { path?: string; store?: string }) => {
		if (!o || typeof o.path !== 'string') return;
		const path = o.path.startsWith('/') ? o.path : '/';
		go(path + (o.store ? `?store=${encodeURIComponent(o.store)}` : ''));
	};
	let handle: PluginListenerHandle | null = null;
	let gone = false;
	void Alerts.addListener('alertOpened', open).then((h) => { if (gone) void h.remove(); else handle = h; });
	void Alerts.pending().then(open, () => undefined);
	return () => { gone = true; void handle?.remove(); };
}
