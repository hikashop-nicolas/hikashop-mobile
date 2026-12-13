// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { useState } from 'react';
import { I18nProvider } from '../../i18n';
import { StoreContext } from '../../app/store-context';
import { Cart, type QuoteState } from './PosSell';
import { EMPTY_BASKET, type Basket } from '../../core/pos';
import { CurrencyProvider } from '../../ui';
import type { Currency } from '../../core';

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

const EUR: Currency = { id: 1, code: 'EUR', symbol: '€', name: 'Euro', decimals: 2, decimal_sep: ',', thousands_sep: ' ', symbol_before: false, space: true, rounding_increment: 0 };
const USD: Currency = { id: 2, code: 'USD', symbol: '$', name: 'US dollar', decimals: 2, decimal_sep: '.', thousands_sep: ',', symbol_before: true, space: false, rounding_increment: 0 };

describe('Cart total of a refused basket', () => {
	const value = { client: null, active: { id: 's1' }, ready: true } as unknown as NonNullable<React.ContextType<typeof StoreContext>>;
	const refused = { quote: null, pricing: false, error: 'refused', lineNotes: { 1: 'Out of stock' }, offline: false } as QuoteState;
	const basket: Basket = { ...EMPTY_BASKET, lines: [{ product: 1, quantity: 3, label: 'Book' }] };
	const total = (currencies: Currency[]) => {
		const { container } = render(<I18nProvider><StoreContext.Provider value={value}><CurrencyProvider currencies={currencies}>
			<Cart basket={basket} onChange={() => {}} quote={refused} currency="EUR" onPay={() => {}} onClear={() => {}} />
		</CurrencyProvider></StoreContext.Provider></I18nProvider>);
		return container.querySelector('.hk-pos-total span:last-child')?.textContent;
	};

	it('says zero in the session currency, not in another one the shop has', () => {
		expect(total([USD, EUR])).toBe('0,00 €');
	});

	it('never borrows a dollar sign before the currencies are loaded', () => {
		expect(total([])).not.toContain('$');
	});
});
