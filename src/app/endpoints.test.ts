import { describe, expect, it } from 'vitest';
import { allowed, vendorOf } from './endpoints';
import type { Store } from '../core';

const base: Store = { id: 's', name: 'Shop', baseUrl: 'https://shop.example', role: 'admin', createdAt: 0 };

describe('allowed', () => {
	it('allows everything when the shop lists nothing', () => {
		expect(allowed(base, 'orders.create')).toBe(true);
		expect(allowed(null, 'orders.create')).toBe(true);
	});
	it('refuses a listed endpoint, and a set with one listed', () => {
		const s = { ...base, refused: ['orders.create', 'coupons.list'] };
		expect(allowed(s, 'orders.create')).toBe(false);
		expect(allowed(s, 'orders.get')).toBe(true);
		expect(allowed(s, 'orders.get', 'coupons.list')).toBe(false);
	});
});

describe('vendorOf', () => {
	it('is the vendor for a vendor device only', () => {
		const vendor = { id: 7, name: 'Alpha' };
		expect(vendorOf({ ...base, deviceKind: 'vendor', capabilities: { pos: false, push: true, multivendor: true, vendor } })).toEqual(vendor);
		expect(vendorOf({ ...base, deviceKind: '', capabilities: { pos: false, push: true, multivendor: true, vendor } })).toBeNull();
		expect(vendorOf(base)).toBeNull();
	});
});
