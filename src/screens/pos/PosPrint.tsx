import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { useT } from '../../i18n';
import type { TFunc } from '../../i18n';
import { Button, Icon, Modal } from '../../ui';
import { cardOfTender, clockProblems, receiptBody, ratePercent, toUnits, fromUnits } from '../../core';
import type { ApiClient, PosReceipt, PosReceiptCard, PosReport, PosSessionReport } from '../../core';
import { codeOf, posError, usePosMoney } from './shared';

// Prints only the paper on screen, at receipt width (print.css rules under .hk-printing).
export function printPaper(): void {
	document.body.classList.add('hk-printing');
	const done = () => { document.body.classList.remove('hk-printing'); window.removeEventListener('afterprint', done); };
	window.addEventListener('afterprint', done);
	window.print();
	// Some browsers print synchronously and never fire afterprint.
	setTimeout(done, 1000);
}

function tenderLabel(t: TFunc, type: string): string {
	const key = `pos.tender.${type}`;
	const s = t(key);
	return s === key ? type : s;
}

// Under a card tender: the card, how it was read, the application, account type and authorisation.
function CardLines({ card, t }: { card: PosReceiptCard | null; t: TFunc }) {
	if (!card) return null;
	return (
		<div className="hk-paper-card">
			{card.last4 && <div>{card.brand ? `${card.brand.toUpperCase()} ` : ''}**** **** **** {card.last4}{card.entry ? ` · ${card.entry.replace(/_/g, ' ')}` : ''}</div>}
			{(card.application || card.aid || card.account_type) && <div>{[card.application, card.aid ? `${t('pos.card.aid')} ${card.aid}` : '', card.account_type ?? ''].filter(Boolean).join(' · ')}</div>}
			{card.auth && <div>{t('pos.card.auth')} {card.auth}</div>}
			<div>{t('pos.card.ref')} {card.id}</div>
		</div>
	);
}

function dateTime(ms: number): string {
	return new Date(ms).toLocaleString([], { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

const short = (s: string, n = 16) => (s.length > n ? s.slice(0, n) : s);

function Row({ label, value, strong }: { label: ReactNode; value: ReactNode; strong?: boolean }) {
	return <div className={`hk-paper-row${strong ? ' hk-paper-row--strong' : ''}`}><span>{label}</span><span>{value}</span></div>;
}

// One ticket as the customer gets it: shop, number, lines, taxes per rate, tenders, chain reference.
export function ReceiptPaper({ receipt }: { receipt: PosReceipt }) {
	const t = useT();
	const b = receiptBody(receipt);
	const money = usePosMoney(b.currency || undefined);
	const refund = receipt.type === 'refund';
	const training = receipt.type === 'training';
	const mark = training ? <p className="hk-paper-dup hk-paper-training">{t('pos.training.receipt')}</p> : null;
	return (
		<div className={`hk-paper${training ? ' hk-paper--training' : ''}`} data-testid="pos-receipt">
			{mark}
			{receipt.duplicate && <p className="hk-paper-dup">{t('pos.print.duplicate', { copy: receipt.copy })}</p>}
			<p className="hk-paper-center"><b>{receipt.shop.name}</b>{receipt.shop.address.map((l, i) => <span key={i}><br />{l}</span>)}</p>
			<hr />
			<p>
				{training ? t('pos.training.ticket') : refund ? t('pos.print.refund') : t('pos.print.sale')} <b>{receipt.number}</b><br />
				{dateTime(b.created)}<br />
				{t('pos.print.register', { name: `${receipt.register.name} (${receipt.register.code})` })}<br />
				{t('pos.print.operator', { name: receipt.operator.name })}
				{refund && b.original && <><br />{t('pos.print.refundOf', { number: b.original })}</>}
				{receipt.order_number && <><br />{t('pos.receipt.order', { number: receipt.order_number })}</>}
				{receipt.invoice_number && <><br />{t('pos.print.invoice', { number: receipt.invoice_number })}</>}
			</p>
			<hr />
			{b.lines.map((l, i) => (
				<div key={i} className="hk-paper-line">
					<div>{l.name}{l.detail && <><br /><small>{l.detail}</small></>}{l.of && <><br /><small>{t('pos.split.shareOf', { amount: money(l.of) })}</small></>}</div>
					<Row label={`${l.quantity} x ${money(l.unit_price)}`} value={money(l.total)} />
				</div>
			))}
			<hr />
			{b.coupon && <Row label={t('pos.print.coupon', { code: b.coupon })} value={`-${money(b.discount)}`} />}
			<Row label={t('pos.print.total')} value={money(b.total)} strong />
			{b.share && (<>
				<Row label={t('pos.split.bill')} value={money(b.share.bill)} />
				{toUnits(b.share.before) > 0 && <Row label={t('pos.split.before')} value={money(b.share.before)} />}
				<Row label={t('pos.split.after')} value={money(fromUnits(Math.max(0, toUnits(b.share.bill) - toUnits(b.share.before) - toUnits(b.total))))} />
			</>)}
			<table className="hk-paper-taxes">
				<thead><tr><th>{t('pos.print.rate')}</th><th>{t('pos.print.base')}</th><th>{t('pos.print.tax')}</th><th>{t('pos.print.gross')}</th></tr></thead>
				<tbody>
					{b.taxes.length === 0 && <tr><td colSpan={3}>{t('pos.print.untaxed')}</td><td>{money(b.total)}</td></tr>}
					{b.taxes.map((x, i) => (
						<tr key={i}><td>{ratePercent(x.rate)}</td><td>{money(x.base)}</td><td>{money(x.amount)}</td><td>{money(fromUnits(toUnits(x.base) + toUnits(x.amount)))}</td></tr>
					))}
				</tbody>
			</table>
			<hr />
			{b.tenders.map((p, i) => (
				<div key={i}>
					<Row label={tenderLabel(t, p.type)} value={money(p.amount)} />
					<CardLines card={cardOfTender(receipt, p)} t={t} />
					{p.given && toUnits(p.given) > toUnits(p.amount) && (<>
						<Row label={t('pos.print.given')} value={money(p.given)} />
						<Row label={t('pos.tender.change')} value={money(toUnits(p.given) - toUnits(p.amount))} />
					</>)}
				</div>
			))}
			{toUnits(b.rounding) !== 0 && <Row label={t('pos.tender.rounding')} value={money(b.rounding)} />}
			{b.tips.map((x, i) => <Row key={`tip${i}`} label={t('pos.tender.tipOn', { method: tenderLabel(t, x.type) })} value={money(x.amount)} />)}
			<hr />
			<p className="hk-paper-small">
				{t('pos.print.signature')}: {receipt.signature.slice(0, 8)}...{receipt.signature.slice(-8)}<br />
				{t('pos.print.hash')}: {short(receipt.hash)}<br />
				{receipt.previous_hash && <>{t('pos.print.previous')}: {short(receipt.previous_hash)}<br /></>}
				{receipt.signing && t('pos.print.signing', { version: receipt.signing })}
			</p>
			{b.offline && <p className="hk-paper-small">{t('pos.print.offline')}</p>}
			{receipt.local && <p className="hk-paper-small">{t('pos.print.local')}</p>}
			{mark}
		</div>
	);
}

// The receipt sheet: print, email, invoice. A receipt printed from the till's own copy has the
// shop's answers to come, so only printing is offered.
export function ReceiptSheet({ receipt: first, client, onClose }: { receipt: PosReceipt; client: ApiClient | null; onClose: () => void }) {
	const t = useT();
	const [receipt, setReceipt] = useState(first);
	const [email, setEmail] = useState('');
	const [busy, setBusy] = useState('');
	const [note, setNote] = useState('');
	const [err, setErr] = useState('');
	const online = !!client && !receipt.local && receipt.type !== 'training';

	async function send() {
		if (!client) return;
		setBusy('email'); setErr(''); setNote('');
		try {
			await client.posEmail(receipt.number, email.trim());
			setNote(t('pos.print.emailed', { email: email.trim() }));
			setEmail('');
		} catch (e) { setErr(posError(t, codeOf(e))); } finally { setBusy(''); }
	}

	async function invoice() {
		if (!client) return;
		setBusy('invoice'); setErr(''); setNote('');
		try {
			const r = await client.posInvoice(receipt.number);
			setReceipt({ ...receipt, invoice_number: r.invoice_number });
			setNote(t('pos.print.invoice', { number: r.invoice_number }));
		} catch (e) { setErr(posError(t, codeOf(e))); } finally { setBusy(''); }
	}

	return (
		<Modal title={receipt.duplicate ? t('pos.print.copyTitle', { number: receipt.number }) : t('pos.print.title', { number: receipt.number })} onClose={onClose}>
			<div className="hk-pos-print">
				<ReceiptPaper receipt={receipt} />
				<Button variant="pri" block autoFocus onClick={printPaper}><Icon name="print" size={18} /> {t('pos.print.print')}</Button>
				{online && (
					<form className="hk-pos-pay-row" onSubmit={(e) => { e.preventDefault(); void send(); }}>
						<input className="hk-input" type="email" required autoComplete="off" value={email} placeholder={t('pos.print.emailPlaceholder')} aria-label={t('pos.print.emailLabel')} onChange={(e) => setEmail(e.target.value)} />
						<Button type="submit" disabled={!email.trim() || !!busy}><Icon name="mail" size={18} /> {busy === 'email' ? t('pos.print.sending') : t('pos.print.email')}</Button>
					</form>
				)}
				{online && receipt.type === 'sale' && receipt.order_number && !receipt.invoice_number && (
					<Button block disabled={!!busy} onClick={() => void invoice()}>{busy === 'invoice' ? t('pos.print.invoicing') : t('pos.print.askInvoice')}</Button>
				)}
				{note && <p className="hk-pos-ok-note" role="status">{note}</p>}
				{err && <div className="hk-error-note" role="alert">{err}</div>}
			</div>
		</Modal>
	);
}

// An X (mid-session) or Z (sealed at close) report, as the backend prints it.
export function ReportPaper({ report }: { report: PosReport }) {
	const t = useT();
	const r: PosSessionReport = report.report;
	const money = usePosMoney(r.currency || undefined);
	const neg = (v: string) => (toUnits(v) === 0 ? money(v) : `-${money(v)}`);
	const tt = r.totals;
	return (
		<div className="hk-paper hk-paper--report" data-testid="pos-report">
			<p className="hk-paper-center"><b>{report.kind === 'z' ? t('pos.report.z') : t('pos.report.x')}</b></p>
			{report.kind === 'x' && <p className="hk-paper-small hk-paper-center">{t('pos.report.xNote')}</p>}
			<Row label={t('pos.print.registerLabel')} value={`${r.register.name} (${r.register.code})`} />
			<Row label={t('pos.print.operatorLabel')} value={r.operator.name} />
			<Row label={t('pos.report.opened')} value={dateTime(r.opened * 1000)} />
			{r.closed > 0 && <Row label={t('pos.report.closed')} value={dateTime(r.closed * 1000)} />}
			{r.created && <Row label={t('pos.report.sealed')} value={`${dateTime(r.created * 1000)}${r.late ? ` (${t('pos.report.late')})` : ''}`} />}
			<h3>{t('pos.report.totals')}</h3>
			<Row label={t('pos.report.sales', { count: tt.sales.count })} value={money(tt.sales.total)} />
			<Row label={t('pos.report.refunds', { count: tt.refunds.count })} value={neg(tt.refunds.total)} />
			<Row label={t('pos.report.net')} value={money(tt.total)} strong />
			<Row label={t('pos.report.netHt')} value={money(tt.net)} />
			<Row label={t('pos.print.tax')} value={money(tt.tax)} />
			{toUnits(tt.discount) !== 0 && <Row label={t('pos.report.discount')} value={money(tt.discount)} />}
			<h3>{t('pos.report.byRate')}</h3>
			<table className="hk-paper-taxes">
				<thead><tr><th>{t('pos.print.rate')}</th><th>{t('pos.print.base')}</th><th>{t('pos.print.tax')}</th><th>{t('pos.print.gross')}</th></tr></thead>
				<tbody>
					{tt.taxes.map((x, i) => <tr key={i}><td>{ratePercent(x.rate)}</td><td>{money(x.base)}</td><td>{money(x.tax)}</td><td>{money(x.total)}</td></tr>)}
					{toUnits(tt.untaxed) !== 0 && <tr><td colSpan={3}>{t('pos.print.untaxed')}</td><td>{money(tt.untaxed)}</td></tr>}
				</tbody>
			</table>
			<h3>{t('pos.report.tenders')}</h3>
			{tt.tenders.map((p) => <Row key={p.type} label={`${tenderLabel(t, p.type)} (${p.count})`} value={money(p.amount)} />)}
			{tt.tips && tt.tips.count > 0 && (<>
				<h3>{t('pos.tender.tip')} ({tt.tips.count})</h3>
				{tt.tips.tenders.map((p) => <Row key={`tip${p.type}`} label={t('pos.tender.tipOn', { method: tenderLabel(t, p.type) })} value={money(p.amount)} />)}
			</>)}
			<h3>{t('pos.report.drawer')}</h3>
			<Row label={t('pos.close.float')} value={money(r.cash.float)} />
			<Row label={t('pos.report.cashTaken')} value={money(r.cash.taken)} />
			<Row label={t('pos.close.cashRefunded')} value={neg(r.cash.refunded)} />
			<Row label={t('pos.close.movedIn')} value={money(r.cash.in)} />
			<Row label={t('pos.close.movedOut')} value={neg(r.cash.out)} />
			{toUnits(r.cash.drop) !== 0 && <Row label={t('pos.report.drop')} value={neg(r.cash.drop)} />}
			<Row label={t('pos.close.expected')} value={money(r.cash.expected)} strong />
			{r.cash.counted !== null && <Row label={t('pos.close.counted')} value={money(r.cash.counted)} strong />}
			{r.cash.difference !== null && <Row label={t('pos.close.difference')} value={money(r.cash.difference)} strong />}
			<h3>{t('pos.report.tickets')}</h3>
			<Row label={t('pos.report.ticketCount')} value={tt.tickets} />
			{tt.ranges.map((g) => <Row key={g.register} label={t('pos.report.range', { register: g.register })} value={`${g.first} - ${g.last}`} />)}
			{tt.ranges.some((g) => g.gaps > 0) && <Row label={t('pos.report.gaps')} value={tt.ranges.reduce((a, g) => a + g.gaps, 0)} />}
			{tt.cancellations.count > 0 && <Row label={t('pos.report.voided', { count: tt.cancellations.count })} value={money(tt.cancellations.total)} />}
			{tt.flags.offline > 0 && <Row label={t('pos.report.offline')} value={tt.flags.offline} />}
			{tt.flags.price_difference > 0 && <Row label={t('pos.report.priceDifference')} value={tt.flags.price_difference} />}
			<h3>{t('pos.report.perpetual')}</h3>
			<Row label={t('pos.report.net')} value={money(r.perpetual.total)} strong />
			<Row label={t('pos.report.salesAll')} value={money(r.perpetual.sales)} />
			<Row label={t('pos.report.refundsAll')} value={money(r.perpetual.refunds)} />
			{report.training && (report.training.count > 0 || report.training.switched_on > 0) && (
				<div data-testid="pos-report-training">
					<h3>{t('pos.training.title')}</h3>
					<p className="hk-paper-small">{t('pos.training.notInTotals')}</p>
					<Row label={t('pos.training.tickets', { count: report.training.count })} value={money(report.training.total)} />
					<Row label={t('pos.training.switchedOn')} value={report.training.switched_on} />
				</div>
			)}
			{report.cards && (
				<div data-testid="pos-report-cards">
					<h3>{t('pos.card.notKept')}</h3>
					{(['declined', 'cancelled', 'voided', 'failed'] as const).map((k) => report.cards![k] > 0 && <Row key={k} label={t(`pos.card.attempt.${k}`)} value={report.cards![k]} />)}
				</div>
			)}
			{clockProblems(report.clock) > 0 && (
				<div data-testid="pos-report-clock">
					<h3>{t('pos.clock.title')}</h3>
					{report.clock!.clock_order > 0 && <Row label={t('pos.clock.order')} value={report.clock!.clock_order} />}
					{report.clock!.clock_back > 0 && <Row label={t('pos.clock.back')} value={report.clock!.clock_back} />}
					{report.clock!.clock_drift > 0 && <Row label={t('pos.clock.drift')} value={report.clock!.clock_drift} />}
					{report.clock!.clock_jump > 0 && <Row label={t('pos.clock.jump')} value={report.clock!.clock_jump} />}
				</div>
			)}
			{report.hash && (
				<p className="hk-paper-small">
					{t('pos.print.hash')}: {short(report.hash)}<br />
					{t('pos.print.previous')}: {short(report.previous_hash)}
				</p>
			)}
		</div>
	);
}

// Fetches and shows the report of a session: X while it is open, Z once closed.
export function ReportScreen({ client, sessionId, onBack, backLabel }: { client: ApiClient | null; sessionId: number; onBack: () => void; backLabel: string }) {
	const t = useT();
	const [report, setReport] = useState<PosReport | null>(null);
	const [err, setErr] = useState('');
	useEffect(() => {
		if (!client) return;
		let alive = true;
		client.getPosReport(sessionId).then((r) => { if (alive) setReport(r); }, (e) => { if (alive) setErr(posError(t, codeOf(e))); });
		return () => { alive = false; };
	}, [client, sessionId, t]);
	return (
		<div className="hk-pos-open hk-pos-print">
			<h1 className="hk-pos-h1">{report?.kind === 'z' ? t('pos.report.z') : t('pos.report.x')}</h1>
			{!report && !err && <p className="hk-muted">{t('pos.loading')}</p>}
			{err && <div className="hk-error-note" role="alert">{err}</div>}
			{report && <ReportPaper report={report} />}
			<div className="hk-pos-actions">
				<Button onClick={onBack}><Icon name="back" size={18} /> {backLabel}</Button>
				<Button variant="pri" disabled={!report} onClick={printPaper}><Icon name="print" size={18} /> {t('pos.print.print')}</Button>
			</div>
		</div>
	);
}
