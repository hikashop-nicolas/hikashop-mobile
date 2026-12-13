// The fiscal signing service's evidence on a ticket (fiskaltrust and the like, plg_hikashop_pos's
// `fiscal` block): the shop signs when it receives the ticket, the till prints what it answers.
// Generic on purpose: the shop says what to print, the app knows no country.

export type PosFiscalStatus = 'signed' | 'pending' | 'failed';

export interface PosFiscalItem {
	// text, qr, link, code128, pdf417...: anything but a QR prints as its text
	format: string;
	caption: string;
	data: string;
	position?: number;
	// may be left off narrow paper
	optional?: boolean;
}

export interface PosFiscal {
	provider: string;
	country: string;
	status: PosFiscalStatus;
	late: boolean;
	degraded: boolean;
	identification: string;
	signed: number;
	items: PosFiscalItem[];
	qr: string | null;
	header: string[];
	footer: string[];
	// printed while not signed
	mention: string;
}

// Who signs a register's receipts, told at session open.
export interface PosRegisterFiscal {
	provider: string;
	country: string;
	status: string;
	training: boolean;
	offline: string;
	offline_mention: string;
	// seconds the shop may take to answer a sale while it waits for the service
	wait: number;
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const lines = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x !== '') : []);

// A fiscal block as the shop sent it, or null when there is none or it cannot be read.
export function readFiscal(v: unknown): PosFiscal | null {
	if (!v || typeof v !== 'object') return null;
	const o = v as Record<string, unknown>;
	const status = o.status === 'signed' || o.status === 'pending' || o.status === 'failed' ? o.status : null;
	if (!status) return null;
	const items = (Array.isArray(o.items) ? o.items : [])
		.filter((i): i is Record<string, unknown> => !!i && typeof i === 'object')
		.map((i) => ({ format: str(i.format) || 'text', caption: str(i.caption), data: str(i.data), position: typeof i.position === 'number' ? i.position : 0, optional: !!i.optional }))
		.filter((i) => i.data !== '');
	return {
		provider: str(o.provider),
		country: str(o.country),
		status,
		late: !!o.late,
		degraded: !!o.degraded,
		identification: str(o.identification),
		signed: typeof o.signed === 'number' ? o.signed : 0,
		items,
		qr: typeof o.qr === 'string' && o.qr !== '' ? o.qr : null,
		header: lines(o.header),
		footer: lines(o.footer),
		mention: str(o.mention),
	};
}

export function readRegisterFiscal(v: unknown): PosRegisterFiscal | null {
	if (!v || typeof v !== 'object') return null;
	const o = v as Record<string, unknown>;
	if (!str(o.provider)) return null;
	const wait = typeof o.wait === 'number' && o.wait > 0 ? Math.min(o.wait, 60) : 0;
	return { provider: str(o.provider), country: str(o.country), status: str(o.status), training: !!o.training, offline: str(o.offline), offline_mention: str(o.offline_mention), wait };
}

export type FiscalLine = { kind: 'text'; text: string } | { kind: 'qr'; data: string; caption: string };

// What goes on the paper, in order: header, then the signature (or the mention while there is
// none), then footer. A QR stays a QR; every other item prints as "caption: data".
export function fiscalLines(f: PosFiscal, lateLabel: string): FiscalLine[] {
	const out: FiscalLine[] = f.header.map((text) => ({ kind: 'text', text }));
	if (f.status !== 'signed') {
		if (f.mention) out.push({ kind: 'text', text: f.mention });
		return out;
	}
	if (f.late && lateLabel) out.push({ kind: 'text', text: lateLabel });
	for (const i of f.items) {
		if (i.format === 'qr') out.push({ kind: 'qr', data: i.data, caption: i.caption });
		else if (!i.optional || i.format === 'text') out.push({ kind: 'text', text: i.caption ? `${i.caption}: ${i.data}` : i.data });
	}
	// an answer with a QR but no QR item still prints it
	if (f.qr && !f.items.some((i) => i.format === 'qr')) out.push({ kind: 'qr', data: f.qr, caption: '' });
	for (const text of f.footer) out.push({ kind: 'text', text });
	return out;
}

// A sale the service has not signed yet: ask the shop again (asking also makes it try again) until
// it is signed or `seconds` have passed, then print with whatever it has.
export async function awaitFiscal(
	first: PosFiscal | null,
	ask: () => Promise<PosFiscal | null>,
	seconds: number,
	{ every = 1500, now = () => Date.now(), sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)) } = {},
): Promise<PosFiscal | null> {
	if (!first || first.status !== 'pending' || seconds <= 0) return first;
	const until = now() + seconds * 1000;
	let last = first;
	while (now() < until) {
		await sleep(Math.min(every, Math.max(0, until - now())));
		try {
			const next = await ask();
			if (next) last = next;
			if (next && next.status !== 'pending') return next;
		} catch {
			// out of reach for a moment: the receipt says pending
		}
	}
	return last;
}
