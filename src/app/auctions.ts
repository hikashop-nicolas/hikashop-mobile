import type { AuctionTone } from '../core';

// The shop's words for a state carry its tone (auctions, serials); the app's status chips have their own names for them.
export function toneClass(tone: AuctionTone): string {
	return `hk-status hk-status--${tone === 'success' ? 'ok' : tone === 'warning' ? 'warn' : tone === 'danger' ? 'crit' : 'neutral'}`;
}
