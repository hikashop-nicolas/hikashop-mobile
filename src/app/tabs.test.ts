import { describe, it, expect } from 'vitest';
import { visibleTabs } from './tabs';
import type { Store } from '../core';

const base: Store = { id: 's', name: 'Shop', baseUrl: 'https://shop.test', role: 'admin', createdAt: 0 };
const caps = (pos: boolean) => ({ pos, push: false, multivendor: false });
const keys = (s: Store | null) => visibleTabs(s).map((d) => d.key);

describe('visible tabs', () => {
	it('offers the till where the shop sells and the device was paired to sell', () => {
		expect(keys({ ...base, capabilities: caps(true), scopes: ['read', 'write', 'pos'] })).toContain('pos');
	});
	it('hides the till when the shop has the point of sale off', () => {
		expect(keys({ ...base, capabilities: caps(false), scopes: ['read', 'write', 'pos'] })).not.toContain('pos');
	});
	it('hides the till on a record paired before capabilities were reported', () => {
		expect(keys({ ...base, scopes: ['read', 'write', 'pos'] })).not.toContain('pos');
		expect(keys({ ...base })).not.toContain('pos');
	});
	it('hides the till once a refreshed site says the point of sale was turned off', () => {
		const paired: Store = { ...base, capabilities: caps(true), scopes: ['read', 'write', 'pos'] };
		expect(keys(paired)).toContain('pos');
		expect(keys({ ...paired, capabilities: caps(false) })).not.toContain('pos');
	});
	it('hides the till on a device paired without the pos scope', () => {
		expect(keys({ ...base, capabilities: caps(true), scopes: ['read', 'write'] })).not.toContain('pos');
	});
	it('offers Auctions only where the shop reports HikaAuction for this operator', () => {
		expect(keys({ ...base, capabilities: { ...caps(false), auction: true } })).toContain('auctions');
		expect(keys({ ...base, capabilities: { ...caps(false), auction: false } })).not.toContain('auctions');
		expect(keys({ ...base })).not.toContain('auctions');
	});
	it('keeps the other tabs either way', () => {
		expect(keys({ ...base, capabilities: caps(false) })).toEqual(['dashboard', 'orders', 'products', 'categories', 'customers', 'discounts', 'stores']);
	});
});
