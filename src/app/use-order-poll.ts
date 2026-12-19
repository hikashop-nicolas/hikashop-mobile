import { useEffect, useRef } from 'react';
import type { ApiClient, Store, NotifySettings } from '../core';
import { maxOrderId, newOrdersSince, newLowStock, nextSeen } from '../core';
import { notifier } from './notifier';
import { playChime } from './chime';
import { takeBackgroundCursor, giveBackgroundCursor, cursorKeys } from './background-alerts';
import type { TFunc } from '../i18n';

// Foreground polling: while a store is active and notifications are enabled, poll the site's own
// endpoints on an interval and whenever the app regains focus, raising a local notification for
// each new order, for stock that has fallen to the configured threshold, and for each add-on
// alert the shop kept in this device's inbox (the add-on kinds turned on). On Android a scheduled
// job does the same while the app is closed (background-alerts.ts); each round starts from how far
// it got.

const POLL_MS = 30_000;
const cursorKey = (storeId: string) => `hk.notify.cursor.${storeId}`;
const lowStockKeyFor = (storeId: string) => `hk.notify.lowstock.${storeId}`;
const inboxKeyFor = (storeId: string) => `hk.notify.inbox.${storeId}`;
const inboxKindsKeyFor = (storeId: string) => `hk.notify.inboxkinds.${storeId}`;

export function useOrderPoll(
	client: ApiClient | null,
	store: Store | null,
	enabled: boolean,
	t: TFunc,
	settings: NotifySettings,
	onNew?: (count: number) => void,
	// The shop pushes to this browser: keep the cursors moving but leave the alerting to the push.
	silent = false,
): void {
	const onNewRef = useRef(onNew);
	onNewRef.current = onNew;
	const tRef = useRef(t);
	tRef.current = t;
	// Kept in a ref so changing a preference does not tear down and restart the poll loop.
	const settingsRef = useRef(settings);
	settingsRef.current = settings;
	const silentRef = useRef(silent);
	silentRef.current = silent;

	useEffect(() => {
		if (!client || !store || !enabled) return;
		let cancelled = false;
		let timer: ReturnType<typeof setTimeout> | null = null;
		const key = cursorKey(store.id);
		const readCursor = () => Number(localStorage.getItem(key) || '0');
		const writeCursor = (v: number) => localStorage.setItem(key, String(v));

		const pollOrders = async () => {
			const s = settingsRef.current;
			if (!s.newOrders) return;
			const page = await client.getOrders({ limit: 20 });
			if (cancelled) return;
			const cursor = readCursor();
			if (cursor === 0) {
				// First run for this store: baseline the cursor, don't alert for existing orders.
				writeCursor(maxOrderId(page.items));
				return;
			}
			const fresh = newOrdersSince(page.items, cursor);
			if (!fresh.length) return;
			for (const o of silentRef.current ? [] : fresh) {
				await notifier.show({
					title: tRef.current('notify.newOrder', { number: o.number }),
					body: `${o.customer.name || o.customer.email || tRef.current('common.guest')} · ${o.total.toFixed(2)}`,
					tag: `order-${o.id}`,
					path: `/orders/${o.id}`,
					store: store.id,
				});
			}
			if (s.sound && !silentRef.current) void playChime();
			writeCursor(Math.max(cursor, maxOrderId(page.items)));
			onNewRef.current?.(fresh.length);
		};

		const pollLowStock = async () => {
			const s = settingsRef.current;
			if (!s.lowStock) return;
			const items = await client.getLowStock({ threshold: s.lowStockThreshold, limit: 20 });
			if (cancelled) return;
			const seenKey = lowStockKeyFor(store.id);
			let seen: Record<string, number> = {};
			try { seen = JSON.parse(localStorage.getItem(seenKey) || '{}') as Record<string, number>; } catch { seen = {}; }
			const fresh = newLowStock(items, seen);
			for (const i of silentRef.current ? [] : fresh) {
				await notifier.show({
					title: tRef.current('notify.lowStock'),
					body: tRef.current('notify.lowStockBody', { name: i.name, count: i.quantity }),
					tag: `stock-${i.variant_id || i.id}`,
					path: `/products/${i.id}`,
					store: store.id,
				});
			}
			// Record every current item (not just the fresh ones) so recovered stock alerts again.
			localStorage.setItem(seenKey, JSON.stringify(nextSeen(items)));
			localStorage.setItem(cursorKeys(store.id).lowAt, String(Date.now()));
		};

		// Add-on alerts: tell the shop which kinds to keep (none while it pushes to this browser,
		// which delivers them already), then read what it kept since last time.
		let inbox: boolean | null = null;
		const pollInbox = async () => {
			if (inbox === null) inbox = !!(await client.getPushKey()).inbox;
			if (!inbox || cancelled) return;
			const s = settingsRef.current;
			const kinds = silentRef.current ? [] : Object.keys(s.kinds).filter((k) => s.kinds[k]).sort();
			const kindsKey = inboxKindsKeyFor(store.id);
			const want = JSON.stringify(kinds);
			if (localStorage.getItem(kindsKey) !== want) {
				await client.putPushInbox(kinds);
				localStorage.setItem(kindsKey, want);
			}
			const key = inboxKeyFor(store.id);
			if (!kinds.length) { localStorage.removeItem(key); return; }
			const cursor = localStorage.getItem(key);
			// First read for this store: start from now, not from what was kept before.
			const res = await client.getPushInbox(cursor === null ? undefined : Number(cursor));
			if (cancelled) return;
			for (const a of cursor === null ? [] : res.items) {
				await notifier.show({ title: a.title, body: a.body, tag: a.tag || `${a.kind}-${a.id}`, path: a.path, store: store.id });
			}
			if (cursor !== null && res.items.length && s.sound) void playChime();
			localStorage.setItem(key, String(res.last));
		};

		let running = false;
		const poll = async () => {
			// One loop, whatever the number of times the app comes back.
			if (running) return;
			running = true;
			if (timer) clearTimeout(timer);
			await takeBackgroundCursor(store.id);
			// One failing check must not stop the other, and a failed poll is non-fatal either way.
			await Promise.allSettled([pollOrders(), pollLowStock(), pollInbox()]);
			await giveBackgroundCursor(store.id);
			running = false;
			if (!cancelled) timer = setTimeout(poll, POLL_MS);
		};

		void poll();
		const onVisible = () => {
			if (document.visibilityState === 'visible') void poll();
		};
		document.addEventListener('visibilitychange', onVisible);

		return () => {
			cancelled = true;
			if (timer) clearTimeout(timer);
			document.removeEventListener('visibilitychange', onVisible);
		};
	}, [client, store, enabled]);
}
