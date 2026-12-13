import { useEffect, useRef, useState } from 'react';
import { useStores } from '../../app/store-context';
import { useT } from '../../i18n';
import { Button, Icon, Spinner } from '../../ui';
import { MOVEMENT_TYPES, fromUnits, parseAmount } from '../../core';
import type { MovementType, PosMovement } from '../../core';
import { useClockTime, codeOf, posError, usePosMoney } from './shared';

function newKey(): string {
	return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `mv-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

// Cash in and out of the drawer that is not a sale: change brought in, a supplier paid from the
// till, takings taken to the safe. Each says why, and each is in the expected cash at close.
export function PosCash({ currency, decimals, expected, onBack, onChanged }: {
	currency?: string;
	decimals: number;
	expected?: string;
	onBack: () => void;
	onChanged: () => void;
}) {
	const { client } = useStores();
	const t = useT();
	const clock = useClockTime();
	const money = usePosMoney(currency);
	const [type, setType] = useState<MovementType>('in');
	const [amount, setAmount] = useState('');
	const [reason, setReason] = useState('');
	const [busy, setBusy] = useState(false);
	const [err, setErr] = useState('');
	const [done, setDone] = useState('');
	const [list, setList] = useState<PosMovement[] | null>(null);
	const [drawer, setDrawer] = useState(expected);
	// One id per movement being entered, kept through a retry so it is not recorded twice.
	const key = useRef(newKey());

	useEffect(() => {
		if (!client) return;
		let alive = true;
		client.getPosMovements().then((m) => { if (alive) setList(m); }).catch((e) => { if (alive) { setList([]); setErr(posError(t, codeOf(e))); } });
		return () => { alive = false; };
	}, [client, t]);

	useEffect(() => { setDrawer(expected); }, [expected]);

	const units = parseAmount(amount, decimals);
	const needsReason = type !== 'drop';
	const ready = !!units && units > 0 && (!needsReason || reason.trim() !== '') && !busy;

	async function record() {
		if (!client || !ready || !units) return;
		setBusy(true);
		setErr('');
		setDone('');
		try {
			const m = await client.posMovement({ type, amount: fromUnits(units), key: key.current, ...(reason.trim() ? { reason: reason.trim() } : {}) });
			key.current = newKey();
			setList((l) => [m, ...(l ?? []).filter((x) => x.id !== m.id)]);
			if (m.expected_cash !== undefined) setDrawer(m.expected_cash);
			setDone(t(`pos.cash.done.${m.type}`, { amount: money(m.amount) }));
			setAmount('');
			setReason('');
			onChanged();
		} catch (e) {
			const code = codeOf(e);
			// A refusal is final: the next try is a new movement.
			if (code !== 'network' && code !== 'http_error') key.current = newKey();
			setErr(posError(t, code));
		} finally {
			setBusy(false);
		}
	}

	return (
		<div className="hk-pos-open">
			<div className="hk-pos-head">
				<button type="button" className="hk-iconbtn" onClick={onBack} aria-label={t('pos.close.back')}><Icon name="back" size={22} /></button>
				<h1 className="hk-pos-h1">{t('pos.cash.title')}</h1>
			</div>
			{drawer !== undefined && (
				<dl className="hk-pos-summary"><div><dt>{t('pos.close.expected')}</dt><dd><b>{money(drawer)}</b></dd></div></dl>
			)}
			<form className="hk-pos-step" onSubmit={(e) => { e.preventDefault(); void record(); }}>
				<div className="hk-pos-pick hk-pos-pick--3" role="radiogroup" aria-label={t('pos.cash.title')}>
					{MOVEMENT_TYPES.map((k) => (
						<button key={k} type="button" role="radio" aria-checked={type === k} className={`hk-pos-pickbtn${type === k ? ' hk-on' : ''}`} onClick={() => { setType(k); key.current = newKey(); }}>
							<b>{t(`pos.cash.type.${k}`)}</b>
							<span className="hk-muted">{t(`pos.cash.hint.${k}`)}</span>
						</button>
					))}
				</div>
				<label className="hk-pos-label" htmlFor="pos-mv-amount">{t('pos.tender.amount')}</label>
				<input id="pos-mv-amount" className="hk-input hk-pos-amount-input" inputMode="decimal" autoComplete="off" value={amount}
					onChange={(e) => { setAmount(e.target.value); key.current = newKey(); }} />
				<label className="hk-pos-label" htmlFor="pos-mv-reason">{needsReason ? t('pos.cash.reason') : t('pos.cash.reasonOptional')}</label>
				<input id="pos-mv-reason" className="hk-input" maxLength={255} value={reason} onChange={(e) => setReason(e.target.value)} />
				{err && <div className="hk-error-note" role="alert">{err}</div>}
				{done && <div className="hk-pos-notice" role="status"><Icon name="check" size={18} /><span>{done}</span></div>}
				<Button type="submit" variant="pri" block className="hk-pos-big" disabled={!ready}>
					<Icon name="cash" size={20} /> {busy ? t('pos.cash.recording') : t('pos.cash.submit', { type: t(`pos.cash.type.${type}`) })}
				</Button>
			</form>
			<section className="hk-pos-step" aria-labelledby="pos-mv-list">
				<h2 id="pos-mv-list" className="hk-pos-label">{t('pos.cash.list')}</h2>
				{list === null ? <Spinner /> : list.length === 0 ? <p className="hk-muted">{t('pos.cash.none')}</p> : (
					<ul className="hk-pos-tickets">
						{list.map((m) => (
							<li key={m.id} className="hk-pos-ticketrow hk-pos-ticketrow--static">
								<b>{t(`pos.cash.type.${m.type}`)}</b>
								<span className="hk-muted">{clock(m.created)}{m.reason ? ` · ${m.reason}` : ''}</span>
								<span className="hk-pos-ticketrow-total">{m.type === 'in' ? '+' : '−'}{money(m.amount)}</span>
							</li>
						))}
					</ul>
				)}
			</section>
		</div>
	);
}
