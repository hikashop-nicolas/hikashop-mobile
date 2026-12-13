import { useEffect, useRef } from 'react';

// Open overlays, newest last. The Android Back button closes the top one before it navigates.
const layers: Array<{ close: () => void }> = [];

export function useBackLayer(onClose: () => void): void {
	const ref = useRef(onClose);
	ref.current = onClose;
	useEffect(() => {
		const layer = { close: () => ref.current() };
		layers.push(layer);
		return () => {
			const i = layers.lastIndexOf(layer);
			if (i >= 0) layers.splice(i, 1);
		};
	}, []);
}

// Closes the newest overlay; false when there is none.
export function closeTopLayer(): boolean {
	const top = layers[layers.length - 1];
	if (!top) return false;
	top.close();
	return true;
}

// Rendered while something is open that Back should close: a menu, or a screen within the till.
export function CloseOnBack({ onClose }: { onClose: () => void }): null {
	useBackLayer(onClose);
	return null;
}
