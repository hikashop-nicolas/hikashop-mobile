import { generateDeviceKey, exportPublicKey, keyFingerprint } from 'hikashop-pos-signing';

// The till's signing key, one per paired shop (MOBILE_POS_PLAN.md P8). The private half is made
// non-extractable by WebCrypto and kept as a CryptoKey in IndexedDB, which stores the handle
// without ever exposing its bytes, on the PWA and in the Android WebView alike.

export interface DeviceKeyRecord {
	pair: CryptoKeyPair;
	// SPKI DER, base64: what the shop keeps on file.
	publicKey: string;
	fingerprint: string;
	// The shop has it (POST /pos/device/key answered).
	registered: boolean;
}

export interface KeyRecordStore {
	get(storeId: string): Promise<DeviceKeyRecord | null>;
	put(storeId: string, rec: DeviceKeyRecord): Promise<void>;
	remove(storeId: string): Promise<void>;
}

export class MemoryKeyRecordStore implements KeyRecordStore {
	private map = new Map<string, DeviceKeyRecord>();
	async get(id: string) { return this.map.get(id) ?? null; }
	async put(id: string, rec: DeviceKeyRecord) { this.map.set(id, rec); }
	async remove(id: string) { this.map.delete(id); }
}

export class IdbKeyRecordStore implements KeyRecordStore {
	private dbp: Promise<IDBDatabase> | null = null;

	private open(): Promise<IDBDatabase> {
		if (!this.dbp) {
			this.dbp = new Promise((resolve, reject) => {
				if (typeof indexedDB === 'undefined') { reject(new Error('IndexedDB is not available')); return; }
				const req = indexedDB.open('hikashop-pos', 1);
				req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains('device-keys')) req.result.createObjectStore('device-keys'); };
				req.onsuccess = () => resolve(req.result);
				req.onerror = () => reject(req.error);
			});
		}
		return this.dbp;
	}

	private async run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
		const db = await this.open();
		return new Promise<T>((resolve, reject) => {
			const req = fn(db.transaction('device-keys', mode).objectStore('device-keys'));
			req.onsuccess = () => resolve(req.result as T);
			req.onerror = () => reject(req.error);
		});
	}

	async get(id: string) { return (await this.run<DeviceKeyRecord | undefined>('readonly', (s) => s.get(id))) ?? null; }
	async put(id: string, rec: DeviceKeyRecord) { await this.run('readwrite', (s) => s.put(rec, id)); }
	async remove(id: string) { await this.run('readwrite', (s) => s.delete(id)); }
}

export const deviceKeys: KeyRecordStore = new IdbKeyRecordStore();

// The key of this till for a shop, made on first use and sent to the shop once. A refusal of the
// shop (another key already on file) is thrown as it came, and the key is kept.
export async function ensureDeviceKey(
	store: KeyRecordStore,
	storeId: string,
	register: (publicKey: string) => Promise<unknown>,
): Promise<DeviceKeyRecord> {
	let rec = await store.get(storeId);
	if (!rec) {
		const pair = await generateDeviceKey();
		const publicKey = await exportPublicKey(pair.publicKey);
		rec = { pair, publicKey, fingerprint: await keyFingerprint(publicKey), registered: false };
		await store.put(storeId, rec);
	}
	if (!rec.registered) {
		await register(rec.publicKey);
		rec = { ...rec, registered: true };
		await store.put(storeId, rec);
	}
	return rec;
}
