import qrcode from 'qrcode-generator';
import type { TFunc } from '../../i18n';
import { fiscalLines, type PosFiscal, type PosReceipt } from '../../core';

// UTF-8 in, so a caption or a name outside Latin-1 survives the QR
qrcode.stringToBytes = (s: string) => Array.from(new TextEncoder().encode(s));

// A QR as squares in an SVG, sized in print.css (at least 3 cm: the German KassenSichV minimum).
export function FiscalQr({ data, label }: { data: string; label: string }) {
	const qr = qrcode(0, 'M');
	qr.addData(data);
	qr.make();
	const n = qr.getModuleCount();
	const q = 4;
	let d = '';
	for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + q} ${r + q}h1v1h-1z`;
	return (
		<svg className="hk-paper-qr" viewBox={`0 0 ${n + 2 * q} ${n + 2 * q}`} role="img" aria-label={label} shapeRendering="crispEdges">
			<rect width="100%" height="100%" fill="#fff" />
			<path d={d} fill="#000" />
		</svg>
	);
}

// The fiscal signing service's lines, after the till's own hash block: the signature once the shop
// has it, its mention while it waits, the offline mention on a ticket the shop has not seen yet.
export function FiscalPaper({ receipt, t }: { receipt: PosReceipt; t: TFunc }) {
	const f = receipt.fiscal;
	if (!f) return receipt.fiscal_offline ? <p className="hk-paper-small hk-paper-fiscal" data-testid="pos-fiscal">{receipt.fiscal_offline}</p> : null;
	const lines = fiscalLines(f, t('pos.fiscal.late'));
	if (!lines.length) return null;
	return (
		<div className="hk-paper-small hk-paper-fiscal" data-testid="pos-fiscal">
			{lines.map((l, i) => l.kind === 'qr'
				? <div key={i} className="hk-paper-center">{l.caption && <>{l.caption}<br /></>}<FiscalQr data={l.data} label={l.caption || t('pos.fiscal.qr')} /></div>
				: <div key={i}>{l.text}</div>)}
		</div>
	);
}

// On a ticket's screen: where its fiscal signature stands, and its number once signed.
export function FiscalStatus({ fiscal, t }: { fiscal: PosFiscal | null; t: TFunc }) {
	if (!fiscal) return null;
	return (
		<p className={`hk-pos-fiscal hk-pos-fiscal--${fiscal.status}`} role="status" data-testid="pos-fiscal-status">
			{t(`pos.fiscal.status.${fiscal.status}`)}
			{fiscal.status === 'signed' && fiscal.identification && <><br />{t('pos.fiscal.number', { number: fiscal.identification })}</>}
			{fiscal.status === 'signed' && fiscal.late && <><br />{t('pos.fiscal.late')}</>}
		</p>
	);
}
