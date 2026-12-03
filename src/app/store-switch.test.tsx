// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';

const shops = [{ id: 'a', name: 'A', baseUrl: 'http://a', role: 'admin', createdAt: 0 }, { id: 'b', name: 'B', baseUrl: 'http://b', role: 'admin', createdAt: 0 }];
const reg = vi.hoisted(() => ({ active: 'a', updates: [] as unknown[] }));
vi.mock('../core', async (load) => {
	const core = await load<typeof import('../core')>();
	class Registry {
		async list() { return shops; }
		async getActive() { return shops.find((s) => s.id === reg.active)!; }
		async setActive(id: string) { reg.active = id; }
		// a keystore takes its time
		async token(id: string) { await new Promise((r) => setTimeout(r, 30)); return 'token-' + id; }
		async update(id: string, patch: { name: string }) { reg.updates.push([id, patch.name]); }
		async remove() {}
	}
	return { ...core, StoreRegistry: Registry };
});

beforeAll(() => {
	const store = new Map<string, string>();
	vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: () => {}, clear: () => {}, key: () => null, length: 0 });
});

describe('switching shop', () => {
	it('never holds one shop with the connection to another', async () => {
		const asked: string[] = [];
		vi.stubGlobal('fetch', vi.fn(async (url: string) => { asked.push(new URL(url).host); return { status: 200, ok: true, json: async () => ({ data: { site_name: 'Name of ' + new URL(url).host, capabilities: {} }, error: null }) }; }));
		const { StoreProvider, useStores } = await import('./store-context');
		const pairs: string[] = [];
		const Probe = () => {
			const s = useStores();
			if (s.active && s.client) pairs.push(`${s.active.baseUrl}>${(s.client as unknown as { baseUrl: string }).baseUrl}`);
			return <button onClick={() => void s.setActive('b')}>{s.active?.id ?? '-'}</button>;
		};
		render(<StoreProvider><Probe /></StoreProvider>);
		await screen.findByText('a');
		fireEvent.click(screen.getByRole('button'));
		await screen.findByText('b');
		await waitFor(() => expect(asked).toContain('b'));
		expect(new Set(pairs)).toEqual(new Set(['http://a>http://a', 'http://b>http://b']));
		await waitFor(() => expect(reg.updates).toContainEqual(['b', 'Name of b']));
		expect(reg.updates).not.toContainEqual(['b', 'Name of a']);
	});
});
