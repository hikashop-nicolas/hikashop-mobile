// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, act } from '@testing-library/react';
import { createRef } from 'react';
import { I18nProvider } from '../../i18n';
import { StoreContext } from '../../app/store-context';
import { PosCardPay } from './PosCardPay';
import type { PosCardPayment, PosCardSetup } from '../../core';

beforeAll(() => {
	const store = new Map<string, string>();
	vi.stubGlobal('localStorage', {
		getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
		setItem: (k: string, v: string) => { store.set(k, String(v)); },
		removeItem: (k: string) => { store.delete(k); },
		clear: () => store.clear(),
		key: (i: number) => [...store.keys()][i] ?? null,
		get length() { return store.size; },
	});
});

afterEach(cleanup);

const setup: PosCardSetup = {
	providers: [{ name: 'stripe', label: 'Stripe', transports: ['server'], test: true, simulate: false, capture: 'automatic', readers: [{ id: 'r1', label: 'Counter', simulated: false }] }],
	reference_required: false,
	training: false,
};
const payment = (state: PosCardPayment['state']): PosCardPayment => ({
	id: 5, provider: 'stripe', payment_id: 'pi_1', kind: 'payment', state, amount: '10.00000', currency: 'EUR', reader: 'r1',
	ticket: 0, brand: '', last4: '', receipt: {}, decline: state === 'declined' ? 'generic_decline' : '', message: '',
});

function mount(client: Record<string, unknown>) {
	const leave = createRef<(() => Promise<boolean>) | null>() as React.RefObject<(() => Promise<boolean>) | null>;
	const value = { client, active: { id: 's1' }, ready: true } as unknown as NonNullable<React.ContextType<typeof StoreContext>>;
	render(
		<I18nProvider>
			<StoreContext.Provider value={value}>
				<PosCardPay setup={setup} units={1000} tip={0} money={(v) => String(v)} saleKey="k" onTaken={() => {}} onBack={() => {}} leaveRef={leave} />
			</StoreContext.Provider>
		</I18nProvider>,
	);
	return leave;
}

describe('Closing the payment window during a card payment', () => {
	it('cancels a declined attempt, as Other payment does, then lets the window close', async () => {
		const client = { posCardStart: vi.fn(async () => payment('declined')), posCardCancel: vi.fn(async () => payment('cancelled')) };
		const leave = mount(client);
		fireEvent.click(screen.getByRole('button', { name: /Counter/ }));
		await screen.findByRole('alert');
		// The alert shows a moment before the window stops being busy, and a busy close does nothing.
		await waitFor(async () => {
			let ok = false;
			await act(async () => { ok = await leave.current!(); });
			expect(ok).toBe(true);
		});
		expect(client.posCardCancel).toHaveBeenCalledWith(5);
	});

	it('closes after a cancelled attempt without asking the shop again', async () => {
		const client = { posCardStart: vi.fn(async () => payment('cancelled')), posCardCancel: vi.fn() };
		const leave = mount(client);
		fireEvent.click(screen.getByRole('button', { name: /Counter/ }));
		await screen.findByRole('alert');
		await waitFor(async () => expect(await leave.current!()).toBe(true));
		expect(client.posCardCancel).not.toHaveBeenCalled();
	});

	it('stays open while the card is being read', async () => {
		const client = { posCardStart: vi.fn(async () => payment('waiting')), posCardCancel: vi.fn(), posCardPayment: vi.fn(async () => payment('waiting')) };
		const leave = mount(client);
		fireEvent.click(screen.getByRole('button', { name: /Counter/ }));
		await screen.findByText(/Counter/);
		await waitFor(async () => expect(await leave.current!()).toBe(false));
		expect(client.posCardCancel).not.toHaveBeenCalled();
	});
});
