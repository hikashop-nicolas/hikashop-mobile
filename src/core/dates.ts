// HikaShop stores dates as unix seconds; the app's date inputs use yyyy-mm-dd.
export function tsToDate(ts: number): string {
	return ts > 0 ? new Date(ts * 1000).toISOString().slice(0, 10) : '';
}

export function dateToTs(s: string): number {
	return s ? Math.floor(new Date(`${s}T00:00:00Z`).getTime() / 1000) : 0;
}

// A date and time of day in the device's time zone (a datetime-local input), for the sale dates
// whose hour matters: an auction ends at a time, not on a day.
export function tsToDateTime(ts: number): string {
	if (!(ts > 0)) return '';
	const d = new Date(ts * 1000);
	const p = (n: number) => String(n).padStart(2, '0');
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function dateTimeToTs(s: string): number {
	const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/.exec((s || '').trim());
	if (!m) return 0;
	const d = new Date(+m[1], +m[2] - 1, +m[3], m[4] ? +m[4] : 0, m[5] ? +m[5] : 0);
	return Math.floor(d.getTime() / 1000);
}

// HikaShop's advanced date picker stores the value in altFormat "yy/mm/dd"
// (e.g. 2026/08/15). Convert to/from the ISO yyyy-mm-dd that a native date input uses.
export function hikaDateToIso(v: string): string {
	const m = /^(\d{4})\/(\d{2})\/(\d{2})$/.exec((v || '').trim());
	return m ? `${m[1]}-${m[2]}-${m[3]}` : '';
}

export function isoToHikaDate(iso: string): string {
	const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((iso || '').trim());
	return m ? `${m[1]}/${m[2]}/${m[3]}` : '';
}

// A yyyy-mm-dd string shifted by a number of days from today (UTC), for min/max bounds.
export function isoFromToday(days: number): string {
	const now = new Date();
	const utc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) + days * 86400000;
	return new Date(utc).toISOString().slice(0, 10);
}
