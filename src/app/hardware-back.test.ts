// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { backAction } from './hardware-back';
import { useBackLayer } from '../ui/back-layers';

describe('hardware back', () => {
	it('closes a dialog before anything else', () => {
		const close = vi.fn();
		const h = renderHook(() => useBackLayer(close));
		expect(backAction('#/pos', true)).toBe('layer');
		expect(close).toHaveBeenCalledTimes(1);
		h.unmount();
	});
	it('walks back from a detail, leaves from the dashboard or with no history', () => {
		expect(backAction('#/orders/12', true)).toBe('back');
		expect(backAction('#/dashboard', true)).toBe('leave');
		expect(backAction('#/orders', false)).toBe('leave');
	});
});
