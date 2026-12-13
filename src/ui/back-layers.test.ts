// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { renderHook, render } from '@testing-library/react';
import { createElement } from 'react';
import { useBackLayer, closeTopLayer, CloseOnBack } from './back-layers';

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
	it('lets a menu or a till screen close on Back only while it is shown', () => {
		const close = vi.fn();
		const r = render(createElement(CloseOnBack, { onClose: close }));
		expect(closeTopLayer()).toBe(true);
		expect(close).toHaveBeenCalledTimes(1);
		r.unmount();
		expect(closeTopLayer()).toBe(false);
	});
});
