// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, cleanup, act } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate, type NavigateFunction } from 'react-router-dom';
import { I18nProvider } from '../i18n';
import { StoreContext } from '../app/store-context';
import { Connect } from './Connect';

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

describe('Connect', () => {
	it('fills in the address a till paired again brings, even when the screen is already open', () => {
		// Unpairing the only shop redirects here first; the address arrives with the next navigation.
		let go: NavigateFunction = () => {};
		const Grab = () => { go = useNavigate(); return null; };
		const value = { stores: [], active: null, registry: {}, refresh: vi.fn() } as unknown as NonNullable<React.ContextType<typeof StoreContext>>;
		render(
			<I18nProvider>
				<StoreContext.Provider value={value}>
					<MemoryRouter initialEntries={['/connect']}>
						<Grab />
						<Routes><Route path="/connect" element={<Connect />} /></Routes>
					</MemoryRouter>
				</StoreContext.Provider>
			</I18nProvider>,
		);
		const input = screen.getByPlaceholderText('https://myshop.com') as HTMLInputElement;
		expect(input.value).toBe('');
		act(() => { void go('/connect', { state: { url: 'https://shop.example' } }); });
		expect(input.value).toBe('https://shop.example');
	});
});
