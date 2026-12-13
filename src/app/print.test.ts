// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';

const native = vi.hoisted(() => ({ on: false, print: vi.fn() }));
vi.mock('@capacitor/core', () => ({
	Capacitor: { isNativePlatform: () => native.on },
	registerPlugin: () => ({ print: native.print }),
}));

import { printPage } from './print';

beforeEach(() => {
	native.print.mockReset();
	document.body.className = '';
});

describe('printPage', () => {
	it('hands the page to the Android print dialog, keeping the print layout until it is done', async () => {
		native.on = true;
		const webPrint = vi.spyOn(window, 'print').mockImplementation(() => {});
		let finish!: () => void;
		native.print.mockReturnValue(new Promise<void>((r) => { finish = r; }));
		const job = printPage('HikaShop');
		expect(native.print).toHaveBeenCalledWith({ name: 'HikaShop' });
		expect(webPrint).not.toHaveBeenCalled();
		expect(document.body.classList.contains('hk-printing')).toBe(true);
		finish();
		await job;
		expect(document.body.classList.contains('hk-printing')).toBe(false);
	});

	it('drops the print layout when the dialog cannot open', async () => {
		native.on = true;
		native.print.mockRejectedValue(new Error('unavailable'));
		await expect(printPage('HikaShop')).rejects.toThrow('unavailable');
		expect(document.body.classList.contains('hk-printing')).toBe(false);
	});

	it('uses the browser print in a browser', () => {
		native.on = false;
		const webPrint = vi.spyOn(window, 'print').mockImplementation(() => {});
		void printPage('HikaShop');
		expect(webPrint).toHaveBeenCalled();
		expect(native.print).not.toHaveBeenCalled();
	});
});
