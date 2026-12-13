// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useSideNavMini, readSideNavMini, SIDENAV_KEY } from './sidenav-mini';

describe('side menu size', () => {
	// jsdom here exposes a non-functional localStorage, so a plain map stands in for it.
	beforeEach(() => {
		const kept = new Map<string, string>();
		vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); }, removeItem: (k: string) => { kept.delete(k); }, clear: () => kept.clear(), key: () => null, length: 0 });
	});
	it('starts expanded, and the choice survives a restart', () => {
		const first = renderHook(() => useSideNavMini());
		expect(first.result.current[0]).toBe(false);
		act(() => first.result.current[1]());
		expect(first.result.current[0]).toBe(true);
		expect(localStorage.getItem(SIDENAV_KEY)).toBe('1');
		first.unmount();
		const again = renderHook(() => useSideNavMini());
		expect(again.result.current[0]).toBe(true);
		act(() => again.result.current[1]());
		expect(readSideNavMini()).toBe(false);
	});
});
