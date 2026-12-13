import { useRef, useState } from 'react';
import { useStores } from '../../app/store-context';
import { useT } from '../../i18n';
import { Button, Icon, Modal } from '../../ui';
import { TENDER_TYPES, cardKey, cashDue, parseAmount, quickCash, serverReaders, settle, toUnits } from '../../core';
import type { Payment, PosCardSetup, PosQuote, PosSaleResult, Settlement, TenderType } from '../../core';
import { PosCardPay } from './PosCardPay';
import { tapToPayAvailable } from '../../app/tap-to-pay';
import { codeOf, posError, usePosMoney } from './shared';

export type TenderPhase =
	// error: the shop refused the ticket; the payments made (a card taken) are kept
	| { kind: 'paying'; error?: string }
	| { kind: 'sending' }
	| { kind: 'done'; result: PosSaleResult; change: number }
	// Made and kept on the till: the shop gets it with the queue.
	| { kind: 'queued'; number: string; change: number; hash?: string };

// The only dialog in a sale: what is due, how it is paid, the change, then the ticket.
// cashOnly: priced offline, where the plan takes cash alone.
export function PosTender({ quote, decimals, phase, cashOnly, training, tipPresets, cards, onConfirm, onClose, onNext, onPrint }: {
	quote: PosQuote;
	decimals: number;
	phase: TenderPhase;
	cashOnly?: boolean;
	// Training mode: the ticket is practice, said on every step.
	training?: boolean;
	// Tips at the till (Connector setting): the percentages offered, null when off.
	tipPresets?: number[] | null;
	// Integrated card readers of the shop (null: none, or not known yet).
	cards?: PosCardSetup | null;
	onConfirm: (s: Settlement) => void;
	onClose: () => void;
	onNext: () => void;
	// Prints the receipt of the ticket just made.
	onPrint?: () => void;
}) {
	const t = useT();
	const { client } = useStores();
	const money = usePosMoney(quote.currency);
	const total = toUnits(quote.total);
	const inc = toUnits(quote.cash_increment);
	const [payments, setPayments] = useState<Payment[]>([]);
	const [type, setType] = useState<TenderType>('cash');
	const [amount, setAmount] = useState('');
	const [reference, setReference] = useState('');
	const [tip, setTip] = useState(0);
	const [tipPick, setTipPick] = useState<number | 'other' | null>(null);
	const [tipText, setTipText] = useState('');
	// a card payment under way on a reader: the amount on it and the part that is a tip
	const [cardRun, setCardRun] = useState<{ units: number; tip: number } | null>(null);
	const [saleKey] = useState(() => cardKey());
	const [cardErr, setCardErr] = useState('');
	const [voiding, setVoiding] = useState(false);
	const cardOn = !cashOnly && !!cards && (serverReaders(cards, tapToPayAvailable()).length > 0 || !!training);
	const types: TenderType[] = cardOn ? TENDER_TYPES.flatMap((k): TenderType[] => (k === 'card_external' ? [k, 'card_terminal'] : [k])) : TENDER_TYPES;
	const referenceMissing = type === 'card_external' && !!cards?.reference_required && !reference.trim();
	const step = 10 ** (5 - decimals);
	const tipOf = (pct: number) => Math.round((total * pct) / 100 / step) * step;
	function pickTip(p: number | 'other' | null) {
		setTipPick(p);
		if (p === null) setTip(0);
		else if (p !== 'other') setTip(tipOf(p));
		else setTip(parseAmount(tipText, decimals) ?? 0);
	}

	const s = settle(total, inc, payments, tip);
	const nonCash = payments.filter((p) => p.type !== 'cash').reduce((a, p) => a + p.units, 0);
	const cashGiven = payments.filter((p) => p.type === 'cash').reduce((a, p) => a + p.units, 0);
	// What the next payment should cover, in its own terms: cash is rounded to the coin.
	const left = type === 'cash' ? Math.max(0, cashDue(total + tip, nonCash, inc) - cashGiven) : Math.max(0, total + tip - nonCash - (cashGiven > 0 ? cashGiven : 0));
	const typed = parseAmount(amount, decimals);

	function pay(units: number) {
		if (!(units > 0) || referenceMissing) return;
		if (type === 'card_terminal') {
			// the tip rides on the card amount, as far as it goes
			const tipOnCards = payments.filter((p) => p.type === 'card_terminal').reduce((a, p) => a + p.units, 0);
			setCardRun({ units, tip: Math.max(0, Math.min(units, tip - tipOnCards)) });
			setAmount('');
			return;
		}
		setPayments((p) => [...p, { type, units, reference: type === 'cash' ? undefined : reference }]);
		setAmount('');
		setReference('');
	}

	// A card taken for this sale goes back to the card when the sale is given up or the payment removed.
	async function giveBack(list: Payment[]): Promise<boolean> {
		const taken = list.filter((p) => p.card && p.card.provider !== 'training' && p.card.id > 0);
		if (!taken.length || !client) return true;
		setVoiding(true);
		setCardErr('');
		try {
			for (const p of taken) await client.posCardCancel(p.card!.id);
			return true;
		} catch (e) {
			setCardErr(t('pos.card.giveBackFailed', { error: posError(t, codeOf(e)) }));
			return false;
		} finally {
			setVoiding(false);
		}
	}
	async function remove(i: number) {
		if (await giveBack([payments[i]])) setPayments(payments.filter((_, j) => j !== i));
	}
	async function close() {
		if (cardRun || voiding) return;
		if (await giveBack(payments)) onClose();
	}
	// Closing during a card attempt first lets go of it, as "other payment" does.
	const leaveCard = useRef<(() => Promise<boolean>) | null>(null);
	async function closeFromCard() {
		if (voiding || !(await (leaveCard.current?.() ?? Promise.resolve(true)))) return;
		setCardRun(null);
		if (await giveBack(payments)) onClose();
	}

	if (phase.kind === 'done') {
		const r = phase.result;
		return (
			<Modal title={training ? t('pos.training.ticket') : t('pos.receipt.title')} onClose={onNext}>
				<div className="hk-pos-receipt">
					{phase.change > 0 ? (<>
						<div className="hk-pos-change-label">{t('pos.tender.change')}</div>
						<div className="hk-pos-change" aria-live="assertive">{money(phase.change)}</div>
					</>) : <p className="hk-pos-change-label" aria-live="assertive">{t('pos.receipt.noChange')}</p>}
					<p className="hk-pos-ticketno"><Icon name="check" size={18} /> {t('pos.receipt.ticket', { number: r.number })}{r.order_number ? ` · ${t('pos.receipt.order', { number: r.order_number })}` : ''}</p>
					{training && <p className="hk-pos-training-note" role="status">{t('pos.training.notSale')}</p>}
					<p className="hk-muted">{money(r.total)}</p>
					<Button autoFocus variant="pri" block className="hk-pos-big" onClick={onNext}>{t('pos.receipt.next')}</Button>
					{onPrint && <Button block onClick={onPrint}><Icon name="print" size={18} /> {t('pos.print.receipt')}</Button>}
				</div>
			</Modal>
		);
	}

	if (phase.kind === 'queued') {
		return (
			<Modal title={t('pos.receipt.title')} onClose={onNext}>
				<div className="hk-pos-receipt">
					{phase.change > 0 ? (<>
						<div className="hk-pos-change-label">{t('pos.tender.change')}</div>
						<div className="hk-pos-change" aria-live="assertive">{money(phase.change)}</div>
					</>) : <p className="hk-pos-change-label" aria-live="assertive">{t('pos.receipt.noChange')}</p>}
					<p className="hk-pos-ticketno"><Icon name="check" size={18} /> {t('pos.receipt.ticket', { number: phase.number })}</p>
					<p className="hk-pos-offline-note" role="status">{t('pos.receipt.queued')}</p>
					<p className="hk-muted">{money(quote.total)}</p>
					<Button autoFocus variant="pri" block className="hk-pos-big" onClick={onNext}>{t('pos.receipt.next')}</Button>
					{onPrint && <Button block onClick={onPrint}><Icon name="print" size={18} /> {t('pos.print.receipt')}</Button>}
				</div>
			</Modal>
		);
	}

	const sending = phase.kind === 'sending';
	return (
		<Modal title={t('pos.tender.title')} onClose={sending ? () => undefined : cardRun ? () => void closeFromCard() : () => void close()} size="wide">
			<div className="hk-pos-tender">
				<div className="hk-pos-due">
					<span className="hk-pos-label">{t('pos.tender.due')}</span>
					<span className="hk-pos-due-amount">{money(total)}</span>
					{inc > 0 && cashDue(total, 0, inc) !== total && <span className="hk-muted">{t('pos.tender.dueCash')}: {money(cashDue(total, 0, inc))}</span>}
					{tip > 0 && <span className="hk-pos-tipline">{t('pos.tender.tipLine', { tip: money(tip), amount: money(total + tip) })}</span>}
				</div>

				{tipPresets && !sending && !cardRun && (
					<div className="hk-pos-tips">
						<span className="hk-pos-label" id="hk-pos-tip-l">{t('pos.tender.tip')}</span>
						<div className="hk-pos-chips" role="group" aria-labelledby="hk-pos-tip-l">
							<button type="button" aria-pressed={tipPick === null} className={`hk-chip${tipPick === null ? ' hk-on' : ''}`} onClick={() => pickTip(null)}>{t('pos.tender.noTip')}</button>
							{tipPresets.map((p) => (
								<button key={p} type="button" aria-pressed={tipPick === p} className={`hk-chip${tipPick === p ? ' hk-on' : ''}`} onClick={() => pickTip(p)}>{t('pos.tender.tipPct', { pct: p })} · {money(tipOf(p))}</button>
							))}
							<button type="button" aria-pressed={tipPick === 'other'} className={`hk-chip${tipPick === 'other' ? ' hk-on' : ''}`} onClick={() => pickTip('other')}>{t('pos.tender.tipOther')}</button>
						</div>
						{tipPick === 'other' && (
							<input className="hk-input hk-pos-tipinput" inputMode="decimal" autoComplete="off" aria-label={t('pos.tender.tipAmount')} placeholder={t('pos.tender.tipAmount')} value={tipText}
								onChange={(e) => { setTipText(e.target.value); setTip(parseAmount(e.target.value, decimals) ?? 0); }} />
						)}
					</div>
				)}

				{payments.length > 0 && (
					<ul className="hk-pos-payments">
						{payments.map((p, i) => (
							<li key={i}>
								<span>{t(`pos.tender.${p.type}`)}{p.card?.last4 ? ` · ${p.card.brand ? `${p.card.brand} ` : ''}•••• ${p.card.last4}` : p.reference ? ` · ${p.reference}` : ''}</span>
								<b>{money(p.units)}</b>
								{!sending && !cardRun && <button type="button" className="hk-iconbtn" disabled={voiding} aria-label={t(p.card ? 'pos.card.remove' : 'pos.tender.removePayment')} onClick={() => void remove(i)}><Icon name="close" size={16} /></button>}
							</li>
						))}
						{s.rounding !== 0 && <li className="hk-muted"><span>{t('pos.tender.rounding')}</span><b>{money(s.rounding)}</b></li>}
						{(s.tips ?? []).map((x) => <li key={x.type} className="hk-muted"><span>{t('pos.tender.tipOn', { method: t(`pos.tender.${x.type}`) })}</span><b>{money(x.amount)}</b></li>)}
					</ul>
				)}

				{training && <div className="hk-pos-training-note" role="status">{t('pos.training.notSale')}</div>}
				{cashOnly && <div className="hk-pos-offline-note" role="status">{t('pos.offline.cashOnly')}</div>}
				{s.overpaid && <div className="hk-error-note" role="alert">{t('pos.tender.overpaid')}</div>}
				{phase.kind === 'paying' && phase.error && <div className="hk-error-note" role="alert">{phase.error}</div>}
				{cardErr && <div className="hk-error-note" role="alert">{cardErr}</div>}

				{cardRun && cards ? (
					<PosCardPay setup={cards} units={cardRun.units} tip={cardRun.tip} money={money} training={training} saleKey={saleKey}
						onTaken={(p) => { setPayments((list) => [...list, p]); setCardRun(null); }}
						onBack={() => setCardRun(null)} leaveRef={leaveCard} />
				) : s.complete ? (
					<div className="hk-pos-receipt">
						{s.change > 0 ? (<>
							<div className="hk-pos-change-label">{t('pos.tender.change')}</div>
							<div className="hk-pos-change" aria-live="assertive">{money(s.change)}</div>
						</>) : <p className="hk-pos-change-label">{t('pos.receipt.noChange')}</p>}
						<Button variant="pri" block className="hk-pos-big" disabled={sending} onClick={() => onConfirm(s)}>
							<Icon name="check" size={20} /> {sending ? t('pos.tender.recording') : t(training ? 'pos.tender.confirmTraining' : 'pos.tender.confirm')}
						</Button>
					</div>
				) : !s.overpaid && (
					<>
						<div className="hk-pos-chips" role="tablist" aria-label={t('pos.tender.title')}>
							{types.filter((k) => !cashOnly || k === 'cash').map((k) => (
								<button key={k} type="button" role="tab" aria-selected={type === k} className={`hk-chip${type === k ? ' hk-on' : ''}`} onClick={() => setType(k)}>{t(`pos.tender.${k}`)}</button>
							))}
						</div>
						<div className="hk-pos-remaining"><span>{t('pos.tender.remaining')}</span><b>{money(left)}</b></div>
						<div className="hk-pos-quick">
							{type === 'cash'
								? quickCash(left, inc).map((u, i) => (
									<button key={u} type="button" className={`hk-pos-quickbtn${i === 0 ? ' hk-pos-quickbtn--exact' : ''}`} onClick={() => pay(u)}>
										{i === 0 && <small>{t('pos.tender.exact')}</small>}{money(u)}
									</button>
								))
								: <button type="button" className="hk-pos-quickbtn hk-pos-quickbtn--exact" onClick={() => pay(left)} disabled={left <= 0 || referenceMissing}><small>{t('pos.tender.exact')}</small>{money(left)}</button>}
						</div>
						<form className="hk-pos-pay-form" onSubmit={(e) => { e.preventDefault(); if (typed) pay(typed); }}>
							<label className="hk-pos-label" htmlFor="pos-amount">{type === 'cash' ? t('pos.tender.given') : t('pos.tender.amount')}</label>
							<div className="hk-pos-pay-row">
								<input id="pos-amount" className="hk-input hk-pos-amount-input" inputMode="decimal" autoComplete="off" value={amount} onChange={(e) => setAmount(e.target.value)} />
								{type !== 'cash' && type !== 'card_terminal' && <input className="hk-input" value={reference} maxLength={64} placeholder={t('pos.tender.reference')} aria-label={t('pos.tender.reference')} onChange={(e) => setReference(e.target.value)} />}
								<Button type="submit" disabled={!typed || referenceMissing}>{t(type === 'card_terminal' ? 'pos.card.chargeTyped' : 'pos.tender.add', { method: t(`pos.tender.${type}`) })}</Button>
							</div>
							{referenceMissing && <p className="hk-muted hk-pos-hint">{t('pos.card.referenceRequired')}</p>}
						</form>
					</>
				)}
			</div>
		</Modal>
	);
}
