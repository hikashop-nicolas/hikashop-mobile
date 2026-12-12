import { describe, it, expect, beforeAll } from 'vitest';
import { generateDeviceKey, sealTicket, GENESIS_HASH, parseCanonical } from 'hikashop-pos-signing';
import { ApiError } from './api';
import { submitTraining, trainingReceipt } from './pos-training';
import type { PosTrainingResult, TrainingDeps } from './pos-training';
import { clockProblems, recoveryOf, settle, toUnits, trainingPayload } from './pos';
import type { PosChainHead, PosQuote, PosSession } from './pos';

const quote: PosQuote = {
	currency: 'EUR', customer: 0, coupon: '',
	lines: [{ product: 12, quantity: 1, name: 'Tea', unit_price: '4.20000', total: '4.20000' }],
	discount: '0.00000', taxes: [], tax: '0.70000', total: '4.20000', cash_increment: '0.00000',
};
const session = { id: 9, register: { id: 5, name: 'Front', code: 'T1' }, operator: { id: 157, name: 'Ann' }, device_id: 42 } as PosSession;
const head0: PosChainHead = { last_sequence: 0, last_number: '', last_hash: GENESIS_HASH, next_sequence: 1 };
const paid = settle(toUnits(quote.total), 0, [{ type: 'cash', units: toUnits('5') }]);

let privateKey: CryptoKey;
beforeAll(async () => { privateKey = (await generateDeviceKey()).privateKey; });

function result(sequence: number, hash: string): PosTrainingResult {
	return { id: 1, number: `T1-F${sequence}`, sequence, hash, order_id: 0, order_number: '', total: quote.total, change: '0.80000', received: 1797070115, verifier: '1.0.0', replay: false, training: true };
}

function deps(answers: (() => PosTrainingResult | Error)[]) {
	const sent: string[] = [];
	const d: TrainingDeps = {
		send: async (body) => { sent.push(body.payload); const a = answers.shift()!(); if (a instanceof Error) throw a; return a; },
		seal: (payload, prev) => sealTicket(payload as never, prev, privateKey),
		now: () => 1797070115000,
	};
	return { d, sent };
}

describe('training tickets', () => {
	it('are a sale\'s fields on a chain of their own, numbered F', () => {
		const p = trainingPayload({ session, sequence: 3, createdAt: 1 }, quote, paid);
		expect(p).toMatchObject({ type: 'training', training: true, number: 'T1-F3', sequence: 3, register: 'T1', total: '4.20000' });
	});

	it('seal on the training head and move it on, never queued', async () => {
		const { d, sent } = deps([() => result(1, 'b'.repeat(64))]);
		const out = await submitTraining(d, session, head0, quote, paid);
		expect(out.kind).toBe('done');
		if (out.kind !== 'done') return;
		expect(out.head).toEqual({ last_sequence: 1, last_number: 'T1-F1', last_hash: 'b'.repeat(64), next_sequence: 2 });
		expect(parseCanonical(sent[0])).toMatchObject({ type: 'training', training: true, number: 'T1-F1', previous_hash: GENESIS_HASH });
		expect(out.ticket.previous).toBe(GENESIS_HASH);
	});

	it('take a moved training chain from the answer and seal again once', async () => {
		const moved: PosChainHead = { last_sequence: 4, last_number: 'T1-F4', last_hash: 'c'.repeat(64), next_sequence: 5 };
		const { d, sent } = deps([() => new ApiError('chain_gap', 'expects 5', 409, { chain: moved }), () => result(5, 'd'.repeat(64))]);
		const out = await submitTraining(d, session, head0, quote, paid);
		expect(out.kind).toBe('done');
		expect(parseCanonical(sent[1])).toMatchObject({ number: 'T1-F5', previous_hash: 'c'.repeat(64) });
	});

	it('come back refused offline, with no copy kept', async () => {
		const { d } = deps([() => new ApiError('network', 'down', 0)]);
		const out = await submitTraining(d, session, head0, quote, paid);
		expect(out).toMatchObject({ kind: 'refused', code: 'network' });
	});

	it('print marked as training, with nothing for the customer to claim', async () => {
		const { d } = deps([() => result(1, 'b'.repeat(64))]);
		const out = await submitTraining(d, session, head0, quote, paid);
		if (out.kind !== 'done') throw new Error(out.kind);
		const r = trainingReceipt(out.ticket, session, { name: 'Shop', address: [] });
		expect(r).toMatchObject({ type: 'training', number: 'T1-F1', order_number: '', invoice_number: '', previous_hash: GENESIS_HASH });
	});
});

describe('refusals of training mode', () => {
	it('keep real tickets queued while training is on, and send the till back for the others', () => {
		expect(recoveryOf('training_on', 409)).toBe('training');
		for (const c of ['training_off', 'training_offline', 'training_tab', 'training_not_allowed']) expect(recoveryOf(c, 409)).toBe('basket');
	});

	it('count clock problems by kind', () => {
		expect(clockProblems(undefined)).toBe(0);
		expect(clockProblems({ clock_order: 1, clock_back: 2, clock_drift: 0, clock_jump: 1 })).toBe(4);
	});
});
