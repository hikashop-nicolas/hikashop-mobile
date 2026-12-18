import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';

// Local notifications: the browser's in the PWA, Capacitor's LocalNotifications in the Android
// app, whose WebView has no Notification API. No server, no push token: master-plan D5 tier 1.

export interface AppNotification {
	title: string;
	body: string;
	tag?: string;
	// where a tap opens (a path of the app) and in which shop; the native app only
	path?: string;
	store?: string;
}

export type NotifyPermission = 'default' | 'granted' | 'denied';

export interface Notifier {
	readonly supported: boolean;
	permission(): NotifyPermission;
	requestPermission(): Promise<boolean>;
	show(n: AppNotification): Promise<void>;
}

const ICON = '/pwa-192x192.png';

class WebNotifier implements Notifier {
	get supported(): boolean {
		return typeof window !== 'undefined' && 'Notification' in window;
	}

	permission(): NotifyPermission {
		return this.supported ? (Notification.permission as NotifyPermission) : 'denied';
	}

	async requestPermission(): Promise<boolean> {
		if (!this.supported) return false;
		if (Notification.permission === 'granted') return true;
		if (Notification.permission === 'denied') return false;
		const p = await Notification.requestPermission();
		return p === 'granted';
	}

	async show(n: AppNotification): Promise<void> {
		if (!this.supported || Notification.permission !== 'granted') return;
		// The service worker registration shows persistent notifications (needed on mobile);
		// fall back to a page-level Notification when no SW controls the page.
		try {
			const reg = await navigator.serviceWorker?.getRegistration();
			if (reg) {
				await reg.showNotification(n.title, { body: n.body, tag: n.tag, icon: ICON });
				return;
			}
		} catch {
			// fall through to the page Notification
		}
		new Notification(n.title, { body: n.body, tag: n.tag, icon: ICON });
	}
}

const GRANTED_KEY = 'hk.notify.native';

// A tag maps to a stable id, so a later alert with the same tag replaces the earlier one.
export function notificationId(tag: string | undefined): number {
	if (!tag) return Math.floor(Math.random() * 2_000_000_000);
	let h = 0;
	for (let i = 0; i < tag.length; i++) h = (Math.imul(h, 31) + tag.charCodeAt(i)) | 0;
	return Math.abs(h) % 2_000_000_000;
}

class NativeNotifier implements Notifier {
	readonly supported = true;

	constructor() {
		// The permission can change in the system settings: refresh what permission() answers.
		void LocalNotifications.checkPermissions()
			.then((p) => this.remember(p.display === 'granted'))
			.catch(() => undefined);
	}

	private remember(granted: boolean): boolean {
		localStorage.setItem(GRANTED_KEY, granted ? '1' : '0');
		return granted;
	}

	permission(): NotifyPermission {
		const v = localStorage.getItem(GRANTED_KEY);
		return v === '1' ? 'granted' : v === '0' ? 'denied' : 'default';
	}

	async requestPermission(): Promise<boolean> {
		const p = await LocalNotifications.requestPermissions().catch(() => ({ display: 'denied' }));
		return this.remember(p.display === 'granted');
	}

	async show(n: AppNotification): Promise<void> {
		if (this.permission() !== 'granted') return;
		await LocalNotifications.schedule({ notifications: [{
			id: notificationId(n.tag),
			title: n.title,
			body: n.body,
			extra: { path: n.path, store: n.store },
			// shown at once: an exact alarm would send the user to the alarm settings first
			isExactNotification: false,
		}] }).catch(() => undefined);
	}
}

export const notifier: Notifier = Capacitor.isNativePlatform() ? new NativeNotifier() : new WebNotifier();
