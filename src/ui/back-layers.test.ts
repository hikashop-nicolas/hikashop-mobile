// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useBackLayer, closeTopLayer } from './back-layers';

describe('back layers', () => {
	it('closes the newest overlay first, then reports none', () => {
		const a = vi.fn(); const b = vi.fn();
		const ha = renderHook(() => useBackLayer(a));
		const hb = renderHook(() => useBackLayer(b));
		expect(closeTopLayer()).toBe(true);
		expect(b).toHaveBeenCalledTimes(1);
		expect(a).not.toHaveBeenCalled();
		hb.unmount();
		expect(closeTopLayer()).toBe(true);
		expect(a).toHaveBeenCalledTimes(1);
		ha.unmount();
		expect(closeTopLayer()).toBe(false);
	});
});
