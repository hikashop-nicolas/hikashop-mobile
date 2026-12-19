import type { Store } from '../core';
import { useStores } from './store-context';

// Whether the shop lets this device use every one of these endpoints. The shop enforces it; this
// only keeps the app from offering what would be refused (a vendor's device, a narrower user).
export function allowed(store: Store | null | undefined, ...names: string[]): boolean {
	const refused = store?.refused;
	return !refused || !names.some((n) => refused.includes(n));
}

export function useAllowed(...names: string[]): boolean {
	const { active } = useStores();
	return allowed(active, ...names);
}

// A HikaMarket vendor's device: its own products, sub-orders and customers, never the shop's.
export function vendorOf(store: Store | null | undefined): { id: number; name: string; profile?: boolean; customer_fields?: string[] } | null {
	return store?.deviceKind === 'vendor' ? store.capabilities?.vendor ?? null : null;
}
