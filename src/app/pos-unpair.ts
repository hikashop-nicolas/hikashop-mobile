import { sealTicket } from 'hikashop-pos-signing';
import { ApiClient, flushQueue, ticketQueue } from '../core';
import type { Store, StoreRegistry, UnpairDeps, SaleDeps } from '../core';
import { posKv, loadTill } from './pos-local';
import { deviceKeys } from './pos-keys';

// What unpairing a shop needs to send its queue first: the shop's connection, the till's kept
// session and its key. Without a kept session the queue cannot be sent from here.
export async function unpairDeps(store: Store, registry: StoreRegistry): Promise<UnpairDeps> {
	const client = new ApiClient(store.baseUrl, await registry.token(store.id));
	const queue = ticketQueue(posKv, store.id);
	const till = await loadTill(store.id);
	const key = await deviceKeys.get(store.id).catch(() => null);
	let flush: UnpairDeps['flush'] = null;
	if (till?.session && till.head && key) {
		const deps: SaleDeps = {
			send: (body, kind) => (kind === 'refund' ? client.posRefund(body) : client.posSale(body)),
			head: async () => (await client.getPosSession())?.chain ?? till.head!,
			seal: (payload, prev) => sealTicket(payload as never, prev, key.pair.privateKey),
			queue,
		};
		flush = () => flushQueue(deps, till.session);
	}
	return { queue, flush, abandon: (body) => client.posAbandon(body) };
}

// Pairing again: the shop revokes the device this till was, so it does not stay listed as a live
// device. Best effort: an older shop, a token already revoked or no network leave it as it was.
export async function revokeTill(store: Store, registry: StoreRegistry): Promise<boolean> {
	try {
		await new ApiClient(store.baseUrl, await registry.token(store.id)).unpairPosDevice();
		return true;
	} catch {
		return false;
	}
}

// Hands the merchant a file: the copy of what this till never sent.
export function downloadText(name: string, text: string): void {
	const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
	const a = document.createElement('a');
	a.href = url;
	a.download = name;
	document.body.appendChild(a);
	a.click();
	a.remove();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}
