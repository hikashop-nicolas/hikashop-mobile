// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { useState } from 'react';
import { I18nProvider } from '../../i18n';
import { countDrawer, denominationsFor, fromUnits, toUnits } from '../../core';
import { CashCounter, type CashCount } from './CashCounter';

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

let last: CashCount = { units: 0 };
function Counter({ currency, decimals = 2 }: { currency?: string; decimals?: number }) {
	const [v, setV] = useState<CashCount>({ units: 0 });
	return <CashCounter label="Float" currency={currency} decimals={decimals} value={v} onChange={(c) => { last = c; setV(c); }} format={(u) => `$${fromUnits(u)}`} />;
}
const coins = () => [...document.querySelectorAll('.hk-pos-coin span')].map((e) => e.textContent);

describe('the cash counter', () => {
	it('shows a US till its own notes and coins', () => {
		render(<I18nProvider><Counter currency="USD" /></I18nProvider>);
		expect(coins()).not.toContain('$500.00000');
		expect(coins()).not.toContain('$2.00000');
		expect(coins()).toContain('$0.25000');
		const inputs = screen.getAllByRole('textbox');
		fireEvent.change(inputs[coins().indexOf('$0.25000')], { target: { value: '3' } });
		expect(last.denominations).toEqual([{ value: '0.25000', count: 3 }]);
		expect(fromUnits(last.units)).toBe('0.75000');
	});

	it('asks for the amount when the currency is unknown', () => {
		render(<I18nProvider><Counter currency="XYZ" /></I18nProvider>);
		expect(coins()).toEqual([]);
		expect(document.querySelector('.hk-pos-chips')).toBeNull();
		fireEvent.change(screen.getByRole('textbox'), { target: { value: '12.5' } });
		expect(fromUnits(last.units)).toBe('12.50000');
		expect(last.denominations).toBeUndefined();
	});
});

describe('counting the drawer', () => {
	it('adds up coins exactly and sends each value as a fixed decimal', () => {
		const usd = denominationsFor('USD', 2);
		const c = countDrawer(usd, { [toUnits('0.1')]: '3', [toUnits('0.01')]: '7', [toUnits('20')]: '2', [toUnits('5')]: '' });
		expect(fromUnits(c.units)).toBe('40.37000');
		expect(c.denominations).toEqual([{ value: '20.00000', count: 2 }, { value: '0.10000', count: 3 }, { value: '0.01000', count: 7 }]);
		expect(c.entered).toBe(true);
	});

	it('sums many small coins without float drift', () => {
		const eur = denominationsFor('EUR', 2);
		const c = countDrawer(eur, { [toUnits('0.1')]: '33333', [toUnits('0.02')]: '99999' });
		expect(fromUnits(c.units)).toBe('5333.28000');
	});

	it('has counted nothing until something is typed, even a zero', () => {
		const eur = denominationsFor('EUR', 2);
		expect(countDrawer(eur, {}).entered).toBe(false);
		expect(countDrawer(eur, { [toUnits('1')]: '0' })).toEqual({ units: 0, denominations: [], entered: true });
	});
});
