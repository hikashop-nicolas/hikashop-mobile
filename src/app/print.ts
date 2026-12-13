import { Capacitor, registerPlugin } from '@capacitor/core';

interface PrinterPlugin {
	print(options: { name: string }): Promise<void>;
}

// The Android app's own plugin (android/app/.../PrintPlugin.java): a WebView ignores window.print().
const Printer = registerPlugin<PrinterPlugin>('Printer');

// Prints the page under the hk-printing class, which print.css narrows to the paper on screen.
// The class stays on until the print dialog is done with the page.
export async function printPage(name: string): Promise<void> {
	document.body.classList.add('hk-printing');
	const done = () => { document.body.classList.remove('hk-printing'); window.removeEventListener('afterprint', done); };
	if (Capacitor.isNativePlatform()) {
		try {
			await Printer.print({ name });
		} finally {
			done();
		}
		return;
	}
	window.addEventListener('afterprint', done);
	window.print();
	// Some browsers print synchronously and never fire afterprint.
	setTimeout(done, 1000);
}
