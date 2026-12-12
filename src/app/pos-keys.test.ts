import { describe, it, expect } from 'vitest';
import { ApiError } from '../core/api';
import { MemoryKeyRecordStore, ensureDeviceKey } from './pos-keys';

describe('the till key', () => {
	it('is made once, kept private, and sent to the shop once', async () => {
		const store = new MemoryKeyRecordStore();
		const sent: string[] = [];
		const a = await ensureDeviceKey(store, 's1', async (k) => { sent.push(k); });
		const b = await ensureDeviceKey(store, 's1', async (k) => { sent.push(k); });
		expect(sent).toEqual([a.publicKey]);
		expect(b.publicKey).toBe(a.publicKey);
		expect(a.pair.privateKey.extractable).toBe(false);
		expect(a.fingerprint).toMatch(/^[0-9a-f]{64}$/);
	});

	it('is sent again on the next use when the shop did not take it', async () => {
		const store = new MemoryKeyRecordStore();
		await expect(ensureDeviceKey(store, 's1', async () => { throw new ApiError('network', 'down', 0); })).rejects.toThrow('down');
		const kept = await store.get('s1');
		expect(kept?.registered).toBe(false);
		const again = await ensureDeviceKey(store, 's1', async () => undefined);
		expect(again.publicKey).toBe(kept?.publicKey);
		expect(again.registered).toBe(true);
	});

	it('is one per shop', async () => {
		const store = new MemoryKeyRecordStore();
		const a = await ensureDeviceKey(store, 's1', async () => undefined);
		const b = await ensureDeviceKey(store, 's2', async () => undefined);
		expect(a.publicKey).not.toBe(b.publicKey);
	});
});
