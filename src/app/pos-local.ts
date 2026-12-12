import { WebKeyValueStore, EMPTY_BASKET } from '../core';
import type { Basket, Store } from '../core';
import { deviceKeys } from './pos-keys';

// What the till keeps on this device, per shop: the basket being rung up, the sale waiting for an
// answer and whether a session is open here. Small, so localStorage.
export const posKv = new WebKeyValueStore('hk.pos.');

// The shop sells in person, and this device was paired to sell (P9).
export function canSell(store: Store | null | undefined): boolean {
	return !!store && store.capabilities?.pos === true && !!store.scopes?.includes('pos');
}

// Paired as a till only: the till is its home screen.
export function tillOnly(store: Store | null | undefined): boolean {
	return canSell(store) && !store!.scopes!.includes('write');
}

export async function loadBasket(storeId: string): Promise<Basket> {
	const raw = await posKv.get(`basket.${storeId}`);
	if (!raw) return EMPTY_BASKET;
	try {
		const b = JSON.parse(raw) as Basket;
		return Array.isArray(b.lines) ? { lines: b.lines, coupon: b.coupon ?? '', customer: b.customer ?? null } : EMPTY_BASKET;
	} catch {
		return EMPTY_BASKET;
	}
}

export function saveBasket(storeId: string, b: Basket): Promise<void> {
	return b.lines.length || b.coupon || b.customer ? posKv.set(`basket.${storeId}`, JSON.stringify(b)) : posKv.remove(`basket.${storeId}`);
}

// A session is open on this device for that shop: switching shops is refused meanwhile (P11).
export function markSession(storeId: string, sessionId: number | null): void {
	if (sessionId) localStorage.setItem(`hk.pos.session.${storeId}`, String(sessionId));
	else localStorage.removeItem(`hk.pos.session.${storeId}`);
}

export function sessionOpenOn(storeId: string | undefined): boolean {
	return !!storeId && !!localStorage.getItem(`hk.pos.session.${storeId}`);
}

export async function forgetTill(storeId: string): Promise<void> {
	markSession(storeId, null);
	await posKv.remove(`basket.${storeId}`);
	await posKv.remove(`pos.pending.${storeId}`);
	await deviceKeys.remove(storeId);
}
