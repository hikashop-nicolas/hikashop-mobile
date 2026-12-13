import { useCallback, useState } from 'react';

// Whether the side menu is shrunk to its icons; kept on the device across restarts.
export const SIDENAV_KEY = 'hk.sidenav.mini';

export function readSideNavMini(): boolean {
	try { return localStorage.getItem(SIDENAV_KEY) === '1'; } catch { return false; }
}

export function useSideNavMini(): [boolean, () => void] {
	const [mini, setMini] = useState(readSideNavMini);
	const toggle = useCallback(() => {
		setMini((was) => {
			const now = !was;
			try { localStorage.setItem(SIDENAV_KEY, now ? '1' : '0'); } catch { /* private mode: this run only */ }
			return now;
		});
	}, []);
	return [mini, toggle];
}
