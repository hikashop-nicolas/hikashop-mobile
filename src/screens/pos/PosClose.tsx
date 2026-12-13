import { useEffect, useState } from 'react';
import { useStores } from '../../app/store-context';
import { useT } from '../../i18n';
import { Button, Icon, Spinner } from '../../ui';
import { fromUnits, toUnits } from '../../core';
import type { PosSession } from '../../core';
import { CashCounter } from './CashCounter';
import type { CashCount } from './CashCounter';
import { codeOf, posError, usePosMoney } from './shared';

// Closing: count the drawer, see it against what the shop expects, and confirm.
export function PosClose({ session, decimals, increment, unsynced, onBack, onClosed }: {
	session: PosSession;
	decimals: number;
	increment: number;
	// Tickets still queued on this till: closing anyway is the operator's call, and journalled.
	unsynced: number;
	onBack: () => void;
	onClosed: (s: PosSession) => void;
}) {
	const { client } = useStores();
	const t = useT();
	const money = usePosMoney(session.currency);
	const [live, setLive] = useState<PosSession | null>(null);
	const [counted, setCounted] = useState<CashCount>({ units: 0 });
	const [note, setNote] = useState('');
	const [busy, setBusy] = useState(false);
	const [err, setErr] = useState('');
	const [anyway, setAnyway] = useState(false);

	// The expected figure is the shop's, read now rather than added up here.
	useEffect(() => {
		if (!client) return;
		let alive = true;
		client.getPosSession().then((s) => { if (alive) setLive(s); }).catch((e) => { if (alive) setErr(posError(t, codeOf(e))); });
		return () => { alive = false; };
	}, [client, t]);

	async function close() {
		if (!client || busy) return;
		setBusy(true);
		setErr('');
		try {
			const s = await client.closePosSession(session.id, {
				counted_cash: fromUnits(counted.units),
				...(counted.denominations?.length ? { denominations: counted.denominations } : {}),
				...(note.trim() ? { note: note.trim() } : {}),
				...(unsynced > 0 ? { unsynced, override_unsynced: anyway } : {}),
			});
			onClosed(s);
		} catch (e) {
			setErr(posError(t, codeOf(e)));
			setBusy(false);
		}
	}

	const s = live ?? session;
	const expected = s.expected_cash !== undefined ? toUnits(s.expected_cash) : null;
	// Nothing counted yet is not a shortfall: the difference shows once counting starts.
	const diff = expected === null || !counted.entered ? null : counted.units - expected;
	const cash = s.cash;
	const moved = s.movements;
	return (
		<div className="hk-pos-open">
			<h1 className="hk-pos-h1">{t('pos.close.title')}</h1>
			{!live && !err && <Spinner />}
			<dl className="hk-pos-summary">
				<div><dt>{t('pos.close.float')}</dt><dd>{money(s.opening_float)}</dd></div>
				{expected !== null && !cash && <div><dt>{t('pos.close.cashIn')}</dt><dd>{money(expected - toUnits(s.opening_float))}</dd></div>}
				{cash && <div><dt>{t('pos.close.cashIn')}</dt><dd>{money(cash.taken)}</dd></div>}
				{cash && toUnits(cash.refunded) > 0 && <div><dt>{t('pos.close.cashRefunded')}</dt><dd>−{money(cash.refunded)}</dd></div>}
				{moved && toUnits(moved.in) > 0 && <div><dt>{t('pos.close.movedIn')}</dt><dd>+{money(moved.in)}</dd></div>}
				{moved && toUnits(moved.out) > 0 && <div><dt>{t('pos.close.movedOut')}</dt><dd>−{money(moved.out)}</dd></div>}
				{expected !== null && <div><dt>{t('pos.close.expected')}</dt><dd><b>{money(expected)}</b></dd></div>}
				{s.sales && <div className="hk-muted"><dt>{t('pos.close.salesTotal')} ({t('pos.bar.sales', { count: s.sales.count })})</dt><dd>{money(s.sales.total)}</dd></div>}
				{s.refunds && s.refunds.count > 0 && <div className="hk-muted"><dt>{t('pos.close.refundsTotal')} ({t('pos.close.refunds', { count: s.refunds.count })})</dt><dd>−{money(s.refunds.total)}</dd></div>}
				{s.training && s.training.count > 0 && <div className="hk-muted" data-testid="pos-close-training"><dt>{t('pos.training.tickets', { count: s.training.count })} ({t('pos.training.notSaleShort')})</dt><dd>{money(s.training.total)}</dd></div>}
			</dl>
			<CashCounter label={t('pos.close.counted')} value={counted} onChange={setCounted} currency={session.currency} decimals={decimals} increment={increment} format={money} />
			{diff !== null && (
				<div className={`hk-pos-diff${diff === 0 ? ' hk-pos-diff--ok' : ' hk-pos-diff--off'}`} aria-live="polite">
					<span>{t('pos.close.difference')}</span><b>{diff > 0 ? '+' : ''}{money(diff)}</b>
				</div>
			)}
			<label className="hk-pos-label" htmlFor="pos-note">{t('pos.close.note')}</label>
			<textarea id="pos-note" className="hk-input hk-pos-note" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
			{unsynced > 0 && (
				<div className="hk-error-note" role="alert">
					<p>{t('pos.close.unsynced', { count: unsynced })}</p>
					<label className="hk-check"><input type="checkbox" checked={anyway} onChange={(e) => setAnyway(e.target.checked)} /> <span>{t('pos.close.anyway')}</span></label>
				</div>
			)}
			{err && <div className="hk-error-note" role="alert">{err}</div>}
			<div className="hk-pos-actions">
				<Button onClick={onBack} disabled={busy}><Icon name="back" size={18} /> {t('pos.close.back')}</Button>
				<Button variant="pri" onClick={() => void close()} disabled={busy || (unsynced > 0 && !anyway) || !live}>
					<Icon name="check" size={18} /> {busy ? t('pos.close.closing') : t('pos.close.submit')}
				</Button>
			</div>
		</div>
	);
}

// What a closed session came to.
export function PosClosed({ session, onAgain, onReport }: { session: PosSession; onAgain: () => void; onReport?: () => void }) {
	const t = useT();
	const money = usePosMoney(session.currency);
	const diff = session.difference ? toUnits(session.difference) : 0;
	return (
		<div className="hk-pos-open">
			<h1 className="hk-pos-h1">{t('pos.close.done')}</h1>
			<dl className="hk-pos-summary">
				<div><dt>{t('pos.close.expected')}</dt><dd>{money(session.expected_cash ?? '0')}</dd></div>
				<div><dt>{t('pos.close.counted')}</dt><dd>{money(session.counted_cash ?? '0')}</dd></div>
				<div className={diff === 0 ? 'hk-pos-diff--ok' : 'hk-pos-diff--off'}><dt>{t('pos.close.difference')}</dt><dd><b>{diff > 0 ? '+' : ''}{money(diff)}</b></dd></div>
			</dl>
			{onReport && <Button block onClick={onReport}><Icon name="report" size={18} /> {t('pos.report.z')}</Button>}
			<Button variant="pri" block className="hk-pos-big" onClick={onAgain}>{t('pos.close.again')}</Button>
		</div>
	);
}
