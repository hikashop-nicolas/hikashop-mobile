import { useCallback, useEffect, useRef, useState } from 'react';
import type { ApiClient, TablesFloor } from '../../core';
import { newReadyIds, newRoundIds, readyRounds, roundFeed } from '../../core';
import { playChime } from '../../app/chime';

// Rounds come in by polling the shop (D5): every 4 s while the till is in sight, every 15 s behind
// another app. A round not seen before rings the chime, when the sound is on; so does a round the kitchen made ready.
const VISIBLE_MS = 4_000;
const HIDDEN_MS = 15_000;

export function useTables(client: ApiClient | null, enabled: boolean, sound: boolean, onError?: (code: string) => void) {
	const [floor, setFloor] = useState<TablesFloor | null>(null);
	const [error, setError] = useState('');
	const seen = useRef<Set<number> | null>(null);
	const readySeen = useRef<Set<number> | null>(null);
	const soundRef = useRef(sound);
	soundRef.current = sound;
	const errRef = useRef(onError);
	errRef.current = onError;

	const refresh = useCallback(async () => {
		if (!client) return;
		try {
			const f = await client.getPosTables();
			const fresh = newRoundIds(seen.current, f);
			seen.current = new Set(roundFeed(f).map((x) => x.round.id));
			const ready = newReadyIds(readySeen.current, f);
			// kept for the session, so a round rings once
			readySeen.current = new Set([...(readySeen.current ?? []), ...readyRounds(f).map((x) => x.round.id)]);
			setFloor(f);
			setError('');
			if ((fresh.length || ready.length) && soundRef.current) void playChime();
		} catch (e) {
			const code = (e as { code?: string }).code ?? 'generic';
			setError(code);
			errRef.current?.(code);
		}
	}, [client]);

	useEffect(() => {
		if (!enabled || !client) return;
		let timer: ReturnType<typeof setTimeout> | null = null;
		let alive = true;
		let busy = false;
		const tick = async () => {
			if (busy) return;
			busy = true;
			await refresh();
			busy = false;
			if (timer) clearTimeout(timer);
			if (alive) timer = setTimeout(tick, document.hidden ? HIDDEN_MS : VISIBLE_MS);
		};
		void tick();
		const wake = () => { if (!document.hidden) { if (timer) clearTimeout(timer); void tick(); } };
		document.addEventListener('visibilitychange', wake);
		return () => { alive = false; if (timer) clearTimeout(timer); document.removeEventListener('visibilitychange', wake); };
	}, [enabled, client, refresh]);

	const unseen = roundFeed(floor).length;
	const ready = readyRounds(floor).length;
	return { floor, error, refresh, unseen, ready, setFloor };
}
