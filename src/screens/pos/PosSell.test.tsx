// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { useState } from 'react';
import { I18nProvider } from '../../i18n';
import { StoreContext } from '../../app/store-context';
import { Cart, type QuoteState } from './PosSell';
import { EMPTY_BASKET, type Basket } from '../../core/pos';

const quote = { quote: null, pricing: false, error: '', lineNotes: {} } as unknown as QuoteState;

// The cart as the till holds it: Clear empties the basket.
function Till() {
	const [basket, setBasket] = useState<Basket>({ ...EMPTY_BASKET, lines: [{ product: 1, quantity: 1, label: 'Book' }] });
	return <Cart basket={basket} onChange={setBasket} quote={quote} onPay={() => {}} onClear={() => setBasket(EMPTY_BASKET)} />;
}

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

describe('Cart coupon box', () => {
	it('starts empty again after Clear', () => {
		const value = { client: null, active: { id: 's1' }, ready: true } as unknown as NonNullable<React.ContextType<typeof StoreContext>>;
		const { container } = render(<I18nProvider><StoreContext.Provider value={value}><Till /></StoreContext.Provider></I18nProvider>);
		fireEvent.click(screen.getByRole('button', { name: /coupon/i }));
		const box = () => container.querySelector('.hk-pos-coupon input') as HTMLInputElement | null;
		fireEvent.change(box()!, { target: { value: 'SPRING10' } });
		fireEvent.click(screen.getByRole('button', { name: /^clear$/i }));
		expect(box()).toBeNull();
		fireEvent.click(screen.getByRole('button', { name: /coupon/i }));
		expect(box()!.value).toBe('');
	});
});
