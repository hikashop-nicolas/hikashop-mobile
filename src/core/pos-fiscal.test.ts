import { describe, it, expect } from 'vitest';
import { awaitFiscal, fiscalLines, readFiscal, readRegisterFiscal } from './pos-fiscal';
import type { PosFiscal } from './pos-fiscal';
import { localReceipt } from './pos-receipt';
import type { SealedSale } from './pos-sale';

// As plg_hikashop_pos sends it for a German register signed by fiskaltrust.
const signed = {
	provider: 'fiskaltrust', country: 'DE', status: 'signed', late: false, degraded: false,
	identification: '#4711', signed: 1765540000,
	items: [
		{ format: 'qr', caption: 'www.fiskaltrust.de', data: 'V0;123;Kassenbeleg-V1;Beleg^4.20', position: -1, optional: false },
		{ format: 'text', caption: 'TSE-Signatur', data: 'MEUCIQ', position: 1, optional: true },
		{ format: 'code128', caption: 'Seriennummer', data: 'ABC123', position: 2, optional: false },
		{ format: 'pdf417', caption: 'Extra', data: 'XYZ', position: 3, optional: true },
	],
	qr: 'V0;123;Kassenbeleg-V1;Beleg^4.20', header: ['Kasse 1'], footer: ['Danke'], mention: '',
};
const pending = { ...signed, status: 'pending', items: [], qr: null, mention: 'TSE unavailable: signature follows' };
const read = (v: unknown) => readFiscal(v) as PosFiscal;

describe('fiscal signatures on a receipt', () => {
	it('reads the shop block and drops what it cannot use', () => {
		expect(readFiscal(null)).toBeNull();
		expect(readFiscal({ status: 'weird' })).toBeNull();
		const f = read({ ...signed, items: [...signed.items, { format: 'text', caption: 'Empty', data: '' }, 'junk'], header: ['Kasse 1', 3, ''] });
		expect(f.items).toHaveLength(4);
		expect(f.header).toEqual(['Kasse 1']);
		expect(f.identification).toBe('#4711');
	});

	it('prints header, QR, text items as caption: data, then footer', () => {
		expect(fiscalLines(read(signed), 'Signed late')).toEqual([
			{ kind: 'text', text: 'Kasse 1' },
			{ kind: 'qr', data: signed.qr, caption: 'www.fiskaltrust.de' },
			{ kind: 'text', text: 'TSE-Signatur: MEUCIQ' },
			{ kind: 'text', text: 'Seriennummer: ABC123' },
			{ kind: 'text', text: 'Danke' },
		]);
	});

	it('says a late signature was late', () => {
		const lines = fiscalLines(read({ ...signed, late: true }), 'Signed late');
		expect(lines[1]).toEqual({ kind: 'text', text: 'Signed late' });
	});

	it('prints the QR the shop gives even without a QR item', () => {
		const lines = fiscalLines(read({ ...signed, items: [] }), '');
		expect(lines).toContainEqual({ kind: 'qr', data: signed.qr, caption: '' });
	});

	it('prints the mention while not signed, and no signature', () => {
		expect(fiscalLines(read(pending), '')).toEqual([{ kind: 'text', text: 'Kasse 1' }, { kind: 'text', text: 'TSE unavailable: signature follows' }]);
		expect(fiscalLines(read({ ...pending, status: 'failed' }), '').map((l) => l.kind === 'text' && l.text)).toContain('TSE unavailable: signature follows');
	});

	it('reads the register settings, wait capped', () => {
		expect(readRegisterFiscal(null)).toBeNull();
		expect(readRegisterFiscal({ provider: '' })).toBeNull();
		expect(readRegisterFiscal({ provider: 'fiskaltrust', country: 'DE', offline_mention: 'Offline', wait: 10 })).toMatchObject({ wait: 10, offline_mention: 'Offline' });
		expect(readRegisterFiscal({ provider: 'fiskaltrust', wait: 600 })!.wait).toBe(60);
	});

	it('marks a ticket printed before the shop saw it with the offline mention', () => {
		const sealed = { kind: 'sale', payload: '{}', signature: 'S', hash: 'h', sequence: 1, quote: {}, settlement: {} } as unknown as SealedSale;
		const session = { register: { id: 1, name: 'Front', code: 'T1', fiscal: { provider: 'fiskaltrust', country: 'DE', status: 'ok', training: false, offline: 'allowed_marked', offline_mention: 'Ohne TSE erstellt', wait: 10 } }, operator: { id: 7, name: 'Ann' } };
		expect(localReceipt(sealed, session, { name: 'S', address: [] }).fiscal_offline).toBe('Ohne TSE erstellt');
		expect(localReceipt(sealed, { ...session, register: { id: 1, name: 'Front', code: 'T1' } }, { name: 'S', address: [] }).fiscal_offline).toBeUndefined();
	});
});

describe('waiting for the signature before printing', () => {
	const clock = () => {
		let t = 0;
		return { now: () => t, sleep: async (ms: number) => { t += ms; } };
	};

	it('asks again until the service signs', async () => {
		let asked = 0;
		const out = await awaitFiscal(read(pending), async () => (++asked < 3 ? read(pending) : read(signed)), 10, clock());
		expect(out?.status).toBe('signed');
		expect(asked).toBe(3);
	});

	it('gives up after the register wait and prints pending', async () => {
		let asked = 0;
		const c = clock();
		const out = await awaitFiscal(read(pending), async () => { asked++; return read(pending); }, 3, { ...c, every: 1000 });
		expect(out?.status).toBe('pending');
		expect(asked).toBe(3);
		expect(c.now()).toBe(3000);
	});

	it('keeps waiting through a network error', async () => {
		let asked = 0;
		const out = await awaitFiscal(read(pending), async () => { if (++asked === 1) throw new Error('network'); return read(signed); }, 10, clock());
		expect(out?.status).toBe('signed');
	});

	it('does not wait for a signed, failed or absent block', async () => {
		const ask = async () => { throw new Error('asked'); };
		expect((await awaitFiscal(read(signed), ask, 10, clock()))?.status).toBe('signed');
		expect((await awaitFiscal(read({ ...pending, status: 'failed' }), ask, 10, clock()))?.status).toBe('failed');
		expect(await awaitFiscal(null, ask, 10, clock())).toBeNull();
		expect((await awaitFiscal(read(pending), ask, 0, clock()))?.status).toBe('pending');
	});
});
