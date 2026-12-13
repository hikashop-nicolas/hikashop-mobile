import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';
import { closeTopLayer } from '../ui/back-layers';

// The home screen: Back there leaves the app, as on any Android home destination.
const HOME = new Set(['', '#', '#/', '#/dashboard', '#/connect']);

// What Back does: close the open dialog, else walk back, else put the app in the background.
export function backAction(hash: string, canGoBack: boolean): 'layer' | 'back' | 'leave' {
	if (closeTopLayer()) return 'layer';
	return canGoBack && !HOME.has(hash) ? 'back' : 'leave';
}

export function installHardwareBack(): void {
	if (!Capacitor.isNativePlatform()) return;
	void App.addListener('backButton', ({ canGoBack }) => {
		const action = backAction(window.location.hash, canGoBack);
		if (action === 'back') window.history.back();
		// Minimized rather than finished, so an open till and its sale are where they were left.
		else if (action === 'leave') void App.minimizeApp();
	});
}
