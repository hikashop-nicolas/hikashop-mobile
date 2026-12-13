import { describe, expect, it } from 'vitest';
import { cardKey, cardProblem, cardSettled, cardTaken, serverReaders, trainingCard } from './pos-card';
import { refundSettlement, settle } from './pos';
import { cardOfTender } from './pos-receipt';

const U = 100000;

describe('card payments', () => {
	it('names each attempt with a fresh key the shop accepts', () => {
		const a = cardKey();
		expect(a).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
		expect(cardKey()).not.toBe(a);
	});

	it('knows a taken payment from one still on the reader', () => {
		expect(cardTaken({ state: 'captured' })).toBe(true);
		expect(cardTaken({ state: 'declined' })).toBe(false);
		expect(cardSettled({ state: 'waiting' })).toBe(false);
		expect(cardSettled({ state: 'declined' })).toBe(true);
	});

	it('words a decline from its code', () => {
		expect(cardProblem({ state: 'declined', decline: 'insufficient_funds' })).toBe('insufficient_funds');
		expect(cardProblem({ state: 'declined', decline: 'generic_decline' })).toBe('declined');
		expect(cardProblem({ state: 'cancelled', decline: '' })).toBe('cancelled');
	});

	it('lists the server-driven readers only', () => {
		const setup = { reference_required: false, training: false, providers: [
			{ name: 'stripe', label: 'Stripe', transports: ['server'], test: true, simulate: true, capture: 'automatic' as const, readers: [{ id: 'tmr_1', label: 'Front', simulated: true }] },
			{ name: 'phone', label: 'Phone', transports: ['sdk'], test: true, simulate: false, capture: 'automatic' as const, readers: [{ id: 'x', label: 'x', simulated: false }] },
		] };
		expect(serverReaders(setup).map((r) => r.reader.id)).toEqual(['tmr_1']);
		expect(serverReaders(null)).toEqual([]);
		// on the Android app the phone itself comes last, once per provider taking cards that way
		const all = serverReaders(setup, true);
		expect(all.map((r) => [r.provider.name, !!r.reader.phone])).toEqual([['stripe', false], ['phone', true]]);
		expect(all[1].reader.simulated).toBe(true);
	});

	it('puts the card payment on the tender, its tip included', () => {
		const s = settle(10 * U, 0, [{ type: 'card_terminal', units: 11 * U, card: { provider: 'stripe', paymentId: 'pi_1', id: 3 } }], 1 * U);
		expect(s.complete).toBe(true);
		expect(s.tenders).toEqual([{ type: 'card_terminal', amount: '11.00000', provider: 'stripe', payment_id: 'pi_1' }]);
		expect(s.tips).toEqual([{ type: 'card_terminal', amount: '1.00000' }]);
	});

	it('splits a bill between a card and cash', () => {
		const s = settle(10 * U, 0, [{ type: 'card_terminal', units: 6 * U, card: { provider: 'stripe', paymentId: 'pi_2', id: 4 } }, { type: 'cash', units: 5 * U }]);
		expect(s.complete).toBe(true);
		expect(s.change).toBe(1 * U);
	});

	it('simulates a training card with the training provider', () => {
		const c = trainingCard(5 * U);
		expect(c.provider).toBe('training');
		expect(c.paymentId).toMatch(/^training_[0-9a-f]{16}$/);
	});

	it('names the card refund on a refund tender', () => {
		const s = refundSettlement(4 * U, 5000, 'card_terminal', 'ignored', { provider: 'stripe', payment_id: 'pi_1', refund_id: 're_1' });
		expect(s.tenders).toEqual([{ type: 'card_terminal', amount: '4.00000', provider: 'stripe', payment_id: 'pi_1', refund_id: 're_1' }]);
	});

	it('finds the card of a tender on the receipt', () => {
		const card = { kind: 'payment' as const, provider: 'stripe', id: 'pi_1', amount: '11.00000', brand: 'visa', last4: '4242', auth: '123456', entry: 'contactless', application: 'VISA CREDIT', aid: 'A0000000031010' };
		expect(cardOfTender({ cards: [card] }, { type: 'card_terminal', amount: '11.00000', payment_id: 'pi_1' })).toBe(card);
		expect(cardOfTender({ cards: [card] }, { type: 'cash', amount: '1.00000' })).toBeNull();
	});
});
