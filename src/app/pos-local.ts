import { IdbKeyValueStore, WebKeyValueStore, EMPTY_BASKET, catalogStore, ticketQueue, unsentOf, unsentCount } from '../core';
import type { Basket, PosChainHead, PosSession, PosShopIdentity, Store } from '../core';
import { deviceKeys } from './pos-keys';

// What the till keeps on this device, per shop: the basket being rung up, the sale waiting for an
// answer and whether a session is open here. Small, so localStorage.
export const posKv = new WebKeyValueStore('hk.pos.');

// The till's copy of the catalogue, too big for localStorage.
export const posCatalog = catalogStore(new IdbKeyValueStore('hikashop-pos-catalog', new WebKeyValueStore('hk.poscat.')));

// What the till needs to start without the shop: the open session, its chain head, the currency.
export interface TillState {
	session: PosSession;
	head: PosChainHead | null;
	mainCurrency?: number;
}

export async function loadTill(storeId: string): Promise<TillState | null> {
	const raw = await posKv.get(`till.${storeId}`);
	if (!raw) return null;
	try { return JSON.parse(raw) as TillState; } catch { return null; }
}

export function saveTill(storeId: string, t: TillState | null): Promise<void> {
	return t ? posKv.set(`till.${storeId}`, JSON.stringify(t)) : posKv.remove(`till.${storeId}`);
}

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

// Refused while signed tickets are only on this device, unless they were given up on deliberately.
export class UnsentTicketsError extends Error {
	count: number;
	constructor(count: number) { super(`${count} signed tickets have not reached the shop.`); this.count = count; }
}

export async function forgetTill(storeId: string, opts: { abandoned?: boolean } = {}): Promise<void> {
	const left = unsentCount(await unsentOf(ticketQueue(posKv, storeId)));
	if (left > 0 && !opts.abandoned) throw new UnsentTicketsError(left);
	markSession(storeId, null);
	await posKv.remove(`basket.${storeId}`);
	await posKv.remove(`pos.pending.${storeId}`);
	await posKv.remove(`pos.queue.${storeId}`);
	await posKv.remove(`pos.stuck.${storeId}`);
	await posKv.remove(`shop.${storeId}`);
	await posKv.remove(`till.${storeId}`);
	await posCatalog.clear(storeId);
	await deviceKeys.remove(storeId);
}

// The shop's name and address as its receipts print them, kept for receipts printed offline.
export async function loadShopIdentity(storeId: string): Promise<PosShopIdentity | null> {
	const raw = await posKv.get(`shop.${storeId}`);
	if (!raw) return null;
	try { return JSON.parse(raw) as PosShopIdentity; } catch { return null; }
}

export function saveShopIdentity(storeId: string, shop: PosShopIdentity): Promise<void> {
	return posKv.set(`shop.${storeId}`, JSON.stringify(shop));
}
