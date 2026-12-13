// Card payments on an integrated reader (POS_CARD_TERMINALS_PLAN.md): started on the shop, followed
// until the card is taken, then named by the ticket's card_terminal tender. No React here.

export interface PosCardReader { id: string; label: string; simulated: boolean; phone?: boolean }

export interface PosCardProvider {
	name: string;
	label: string;
	// server: a smart reader the shop drives; sdk: a reader the device drives (Tap to Pay)
	transports: string[];
	test: boolean;
	// test cards can be shown to a simulated reader
	simulate: boolean;
	capture: 'automatic' | 'manual';
	readers: PosCardReader[];
}

export interface PosCardSetup {
	providers: PosCardProvider[];
	reference_required: boolean;
	training: boolean;
}

export type PosCardState =
	| 'creating' | 'waiting' | 'declined' | 'cancelled' | 'failed' | 'authorised' | 'captured' | 'voided'
	| 'refund_started' | 'refund_pending' | 'refunded' | 'refund_failed';

export interface PosCardPayment {
	id: number;
	provider: string;
	payment_id: string;
	kind: 'payment' | 'refund';
	state: PosCardState;
	amount: string;
	currency: string;
	reader: string;
	ticket: number;
	brand: string;
	last4: string;
	receipt: Record<string, string>;
	decline: string;
	message: string;
	refund_id?: string;
	// sdk transport: what the device's reader needs to collect the payment
	client_secret?: string;
}

export type PosTestCard = 'visa' | 'mastercard' | 'decline' | 'insufficient_funds';
export const TEST_CARDS: PosTestCard[] = ['visa', 'mastercard', 'decline', 'insufficient_funds'];

// The money is taken: the payment can go on a ticket.
export function cardTaken(p: Pick<PosCardPayment, 'state'>): boolean {
	return p.state === 'captured' || p.state === 'authorised';
}

// Nothing more will happen on the reader without the operator.
export function cardSettled(p: Pick<PosCardPayment, 'state'>): boolean {
	return p.state !== 'creating' && p.state !== 'waiting' && p.state !== 'refund_started' && p.state !== 'refund_pending';
}

// A key naming one attempt: the same key sent again answers the same payment, never a second charge.
export function cardKey(): string {
	const b = new Uint8Array(12);
	crypto.getRandomValues(b);
	return `pc_${Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')}`;
}

// The readers a till can use: those of its register and those of any register, then the phone
// itself (Tap to Pay) when the app can read cards and the provider takes them that way.
export function serverReaders(setup: PosCardSetup | null, phone = false): { provider: PosCardProvider; reader: PosCardReader }[] {
	if (!setup) return [];
	const out: { provider: PosCardProvider; reader: PosCardReader }[] = [];
	for (const p of setup.providers) {
		if (!p.transports.includes('server')) continue;
		for (const r of p.readers) out.push({ provider: p, reader: r });
	}
	if (phone) {
		for (const p of setup.providers) {
			if (p.transports.includes('sdk')) out.push({ provider: p, reader: { id: '', label: '', simulated: p.test, phone: true } });
		}
	}
	return out;
}

// Training: no provider is asked, the till makes a practice payment of its own.
export function trainingCard(units: number): { provider: string; paymentId: string; id: number; brand: string; last4: string; units: number } {
	return { provider: 'training', paymentId: `training_${cardKey().slice(3, 19)}`, id: 0, brand: 'visa', last4: '4242', units };
}

// The words for a payment that was not taken, from the provider's decline code.
export function cardProblem(p: Pick<PosCardPayment, 'state' | 'decline'>): string {
	if (p.state === 'cancelled') return 'cancelled';
	if (p.state === 'failed') return 'failed';
	const d = p.decline;
	if (d === 'insufficient_funds') return 'insufficient_funds';
	if (d === 'expired_card') return 'expired_card';
	if (d === 'incorrect_pin' || d === 'invalid_pin' || d === 'offline_pin_required' || d === 'online_or_offline_pin_required') return 'pin';
	return 'declined';
}
