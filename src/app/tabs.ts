import type { IconName } from '../ui';
import type { Store } from '../core';
import { canSell } from './pos-local';

// `acl` is the kind of record in the vocabulary of HikaShop's access levels; a tab whose kind the
// operator may not view is not offered. Stores has none: it is where you go to switch or leave a
// shop, which no shop setting should be able to take away.
// `till` is offered only where the shop sells in person and this device was paired to sell.
// `capability` is offered only where the shop reports it (auction: HikaAuction 6.3.0 for this operator,
// serial: HikaSerial 6.3.0 for this operator, market: HikaMarket for an operator allowed to manage it, booking_counter: the Booking plugin with its counter on).
export interface TabDefinition { key: string; icon: IconName; labelKey: string; acl?: string; till?: boolean; capability?: 'auction' | 'serial' | 'market' | 'booking_counter' }

export const TAB_DEFS: TabDefinition[] = [
	{ key: 'dashboard', icon: 'dashboard', labelKey: 'tabs.dashboard', acl: 'dashboard' },
	{ key: 'orders', icon: 'orders', labelKey: 'tabs.orders', acl: 'order' },
	{ key: 'counter', icon: 'counter', labelKey: 'tabs.counter', acl: 'booking_counter', capability: 'booking_counter' },
	{ key: 'pos', icon: 'till', labelKey: 'tabs.pos', till: true },
	{ key: 'products', icon: 'products', labelKey: 'tabs.products', acl: 'product' },
	{ key: 'categories', icon: 'categories', labelKey: 'tabs.categories', acl: 'category' },
	{ key: 'customers', icon: 'customers', labelKey: 'tabs.customers', acl: 'user' },
	{ key: 'discounts', icon: 'discount', labelKey: 'tabs.discounts', acl: 'discount' },
	{ key: 'auctions', icon: 'gavel', labelKey: 'tabs.auctions', capability: 'auction' },
	{ key: 'serials', icon: 'ticket', labelKey: 'tabs.serials', capability: 'serial' },
	{ key: 'market', icon: 'market', labelKey: 'tabs.market', capability: 'market' },
	{ key: 'stores', icon: 'store', labelKey: 'tabs.stores' },
];

// The shop enforces this; the app only avoids offering what it would be refused. An older
// connector reports no permissions, which is read as allowed; no capabilities means no till.
export function visibleTabs(store: Store | null | undefined): TabDefinition[] {
	const perms = store?.permissions;
	const sells = canSell(store);
	return TAB_DEFS.filter((d) => (!d.till || sells) && (!d.capability || store?.capabilities?.[d.capability] === true)
		&& (!perms || !d.acl || perms[d.acl]?.view !== false));
}
