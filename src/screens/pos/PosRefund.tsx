import { useEffect, useRef, useState } from 'react';
import { useStores } from '../../app/store-context';
import { useT } from '../../i18n';
import { Button, Icon, Spinner } from '../../ui';
import { TENDER_TYPES, cardKey, fromUnits, normalizeTicketNumber, refundQuoteMatches, refundRequest, refundSettlement, toUnits, readFiscal } from '../../core';
import type { PosRefundQuote, PosRefundResult, PosTicketDetail, PosTicketSummary, SaleOutcome, Settlement, TenderType, TicketDraft } from '../../core';
import { useClockTime, codeOf, posError, usePosMoney } from './shared';
import { FiscalStatus } from './FiscalPaper';

type Step =
	| { kind: 'find' }
	| { kind: 'pick'; ticket: PosTicketDetail }
	| { kind: 'sending'; ticket: PosTicketDetail }
	| { kind: 'done'; result: PosRefundResult; given: number; type: TenderType; queued?: boolean };

// A refund: find the sale (this session's list, its number typed or scanned), pick what comes back,
// say how the money goes back, and seal it as a ticket of its own (MOBILE_POS_PLAN.md, P4).
export function PosRefund({ currency, registerCode, waiting, offline, submit, onBack, fiscal = false }: {
	currency?: string;
	registerCode: string;
	// A ticket of this till is still waiting for the shop: it goes first.
	waiting: boolean;
	// Refunds need the shop: they are checked against the sale it holds.
	offline: boolean;
	submit: (draft: TicketDraft) => Promise<SaleOutcome>;
	onBack: () => void;
	// the shop signs with a fiscal service: show where the ticket's signature stands
	fiscal?: boolean;
}) {
	const { client } = useStores();
	const t = useT();
	const clock = useClockTime();
	const money = usePosMoney(currency);
	const [step, setStep] = useState<Step>({ kind: 'find' });
	const [recent, setRecent] = useState<PosTicketSummary[] | null>(null);
	const [number, setNumber] = useState('');
	const [finding, setFinding] = useState(false);
	const [err, setErr] = useState('');
	const [picked, setPicked] = useState<Record<number, number>>({});
	const [quote, setQuote] = useState<PosRefundQuote | null>(null);
	const [pricing, setPricing] = useState(false);
	const [type, setType] = useState<TenderType>('cash');
	const [reference, setReference] = useState('');
	const [restock, setRestock] = useState(true);
	const [reason, setReason] = useState('');
	const [notice, setNotice] = useState('');
	const numberInput = useRef<HTMLInputElement>(null);
	// the card payment of the sale the money goes back to, and the key of that refund attempt
	const [cardPick, setCardPick] = useState(0);
	const refundKey = useRef<{ for: string; key: string } | null>(null);

	useEffect(() => {
		if (!client || step.kind !== 'find') return;
		let alive = true;
		client.getPosTickets().then((list) => { if (alive) setRecent(list.filter((x) => x.type === 'sale')); }).catch((e) => { if (alive) { setRecent([]); setErr(posError(t, codeOf(e))); } });
		numberInput.current?.focus();
		return () => { alive = false; };
	}, [client, t, step.kind]);

	async function open(no: string) {
		if (!client) return;
		const n = normalizeTicketNumber(no);
		if (!n) { setErr(t('pos.refund.badNumber')); return; }
		setErr('');
		setFinding(true);
		try {
			const ticket = await client.getPosTicket(n);
			setPicked({});
			setQuote(null);
			setNotice('');
			setReason('');
			// a share of a table's bill moves no stock; money paid online goes back at the till in its own tender
			setRestock(!ticket.share);
			setReference('');
			setType(ticket.tenders[0]?.type && ticket.tenders[0].type !== 'online' ? ticket.tenders[0].type : 'cash');
			setCardPick(0);
			setStep({ kind: 'pick', ticket });
		} catch (e) {
			setErr(posError(t, codeOf(e)));
		} finally {
			setFinding(false);
		}
	}

	// The shop works the refund out from the sale ticket; the till signs exactly that.
	const ticket = step.kind === 'pick' || step.kind === 'sending' ? step.ticket : null;
	const wanted = Object.values(picked).some((q) => q > 0);
	useEffect(() => {
		if (!client || !ticket || step.kind !== 'pick') return;
		if (!wanted) { setQuote(null); setPricing(false); return; }
		let alive = true;
		setPricing(true);
		const timer = setTimeout(() => {
			client.posRefundQuote(refundRequest(ticket.number, picked))
				.then((q) => { if (alive && refundQuoteMatches(q, ticket.number, picked)) { setQuote(q); setErr(''); } })
				.catch((e) => { if (alive) { setQuote(null); setErr(posError(t, codeOf(e))); } })
				.finally(() => { if (alive) setPricing(false); });
		}, 250);
		return () => { alive = false; clearTimeout(timer); };
		// step.kind is left out on purpose: sending must not price again
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [client, ticket, picked, wanted, t]);

	const total = quote ? toUnits(quote.total) : 0;
	const inc = quote ? toUnits(quote.cash_increment) : 0;
	const settlement = quote ? refundSettlement(total, inc, type, reference) : null;
	const given = settlement ? toUnits(settlement.tenders[0].amount) : 0;
	// the sale's payments on a reader, each with what is left to give back to its card
	const cardTenders = (ticket?.tenders ?? []).filter((x) => x.type === 'card_terminal' && x.payment_id && x.provider && x.card);
	const card = type === 'card_terminal' ? cardTenders[cardPick] ?? null : null;
	const cardShort = !!card && given > toUnits(card.card!.left);
	const types: TenderType[] = cardTenders.length ? TENDER_TYPES.flatMap((k): TenderType[] => (k === 'card_external' ? [k, 'card_terminal'] : [k])) : TENDER_TYPES;

	// The money goes back to the card first; the refund ticket then names that refund.
	async function cardRefund(): Promise<Settlement | null> {
		if (!client || !ticket || !card) return null;
		const amount = fromUnits(given);
		const id = `${ticket.number}:${card.payment_id}:${amount}`;
		if (refundKey.current?.for !== id) refundKey.current = { for: id, key: cardKey() };
		try {
			const r = await client.posCardRefund({ original: ticket.number, payment_id: card.payment_id!, amount, key: refundKey.current.key });
			if (r.state === 'refund_failed' || !r.refund_id) { refundKey.current = null; setErr(t('pos.card.refundFailed', { error: r.message || r.decline })); return null; }
			return refundSettlement(total, inc, 'card_terminal', '', { provider: card.provider!, payment_id: card.payment_id!, refund_id: r.refund_id });
		} catch (e) {
			const code = codeOf(e);
			if (code !== 'network') refundKey.current = null;
			setErr(posError(t, code));
			return null;
		}
	}

	async function confirm() {
		if (!ticket || !quote || !settlement) return;
		setStep({ kind: 'sending', ticket });
		setNotice('');
		setErr('');
		const paid = type === 'card_terminal' ? await cardRefund() : settlement;
		if (!paid) { setStep({ kind: 'pick', ticket }); return; }
		const out = await submit({ kind: 'refund', quote, settlement: paid, restock, reason });
		if (out.kind === 'done') {
			setStep({ kind: 'done', result: out.result as PosRefundResult, given, type });
			return;
		}
		if (out.kind === 'queued') {
			// Given back and kept on the till: the shop records it with the queue.
			setStep({ kind: 'done', result: { number: `${registerCode}-${out.ticket.sequence}`, original: quote.original, order_number: '' } as PosRefundResult, given, type, queued: true });
			return;
		}
		setStep({ kind: 'pick', ticket });
		if (out.kind === 'requote') {
			const q = out.quote as PosRefundQuote;
			setQuote(q);
			setNotice(t('pos.refund.requote', { amount: money(q.total) }));
			return;
		}
		setErr(posError(t, out.code));
		// What is left to refund may have moved: read the ticket again.
		client?.getPosTicket(ticket.number).then((fresh) => setStep({ kind: 'pick', ticket: fresh })).catch(() => undefined);
	}

	if (step.kind === 'done') {
		const r = step.result;
		return (
			<div className="hk-pos-open">
				<div className="hk-pos-receipt">
					<p className="hk-pos-ticketno"><Icon name="check" size={20} /> {t('pos.refund.done', { number: r.number })}</p>
					<div className="hk-pos-change-label">{step.type === 'cash' ? t('pos.refund.giveBack') : t('pos.refund.giveBackOn', { method: t(`pos.tender.${step.type}`) })}</div>
					<div className="hk-pos-change" aria-live="assertive">{money(step.given)}</div>
					<p className="hk-muted">{t('pos.refund.of', { number: r.original })}{r.order_number ? ` · ${t('pos.receipt.order', { number: r.order_number })}` : ''}</p>
					{step.queued && <p className="hk-pos-offline-note" role="status">{t('pos.receipt.queued')}</p>}
					<Button autoFocus variant="pri" block className="hk-pos-big" onClick={onBack}>{t('pos.refund.backToSelling')}</Button>
					<Button block onClick={() => { setNumber(''); setStep({ kind: 'find' }); }}>{t('pos.refund.another')}</Button>
				</div>
			</div>
		);
	}

	if (step.kind === 'find' || !ticket) {
		return (
			<div className="hk-pos-open">
				<div className="hk-pos-head">
					<button type="button" className="hk-iconbtn" onClick={onBack} aria-label={t('pos.close.back')}><Icon name="back" size={22} /></button>
					<h1 className="hk-pos-h1">{t('pos.refund.title')}</h1>
				</div>
				<form className="hk-pos-step" onSubmit={(e) => { e.preventDefault(); void open(number); }}>
					<label className="hk-pos-label" htmlFor="pos-ticket-no">{t('pos.refund.number')}</label>
					<div className="hk-pos-pay-row">
						<input id="pos-ticket-no" ref={numberInput} className="hk-input hk-pos-amount-input" autoComplete="off" autoCapitalize="characters" spellCheck={false}
							placeholder={t('pos.refund.numberPlaceholder')} value={number} onChange={(e) => setNumber(e.target.value)} />
						<Button type="submit" variant="pri" disabled={!number.trim() || finding}>{finding ? <Spinner /> : t('pos.refund.find')}</Button>
					</div>
					<p className="hk-muted hk-pos-hint">{t('pos.refund.numberHint', { example: `${registerCode}-12` })}</p>
				</form>
				{err && <div className="hk-error-note" role="alert">{err}</div>}
				<section className="hk-pos-step" aria-labelledby="pos-recent">
					<h2 id="pos-recent" className="hk-pos-label">{t('pos.refund.recent')}</h2>
					{recent === null ? <Spinner /> : recent.length === 0 ? <p className="hk-muted">{t('pos.refund.noRecent')}</p> : (
						<ul className="hk-pos-tickets">
							{recent.map((r) => (
								<li key={r.id}>
									<button type="button" className="hk-pos-ticketrow" onClick={() => void open(r.number)} disabled={finding}>
										<b>{r.number}</b>
										<span className="hk-muted">{clock(Math.round(r.created / 1000))} · {t('pos.cart.items', { count: r.items })}</span>
										<span className="hk-pos-ticketrow-total">{money(r.total)}</span>
									</button>
								</li>
							))}
						</ul>
					)}
				</section>
			</div>
		);
	}

	const sending = step.kind === 'sending';
	const setLine = (product: number, q: number, max: number) => setPicked({ ...picked, [product]: Math.max(0, Math.min(max, q)) });
	const all = () => setPicked(Object.fromEntries(ticket.lines.map((l) => [l.product, l.refundable])));
	const quoted = (product: number) => quote?.lines.find((l) => l.product === product);
	return (
		<div className="hk-pos-open">
			<div className="hk-pos-head">
				<button type="button" className="hk-iconbtn" onClick={() => setStep({ kind: 'find' })} disabled={sending} aria-label={t('pos.refund.otherTicket')}><Icon name="back" size={22} /></button>
				<div className="hk-pos-head-text">
					<h1 className="hk-pos-h1">{t('pos.refund.ticket', { number: ticket.number })}</h1>
					<span className="hk-muted">{clock(Math.round(ticket.created / 1000))} · {money(ticket.total)}{ticket.order_number ? ` · ${t('pos.receipt.order', { number: ticket.order_number })}` : ''}</span>
				</div>
			</div>
			{fiscal && <FiscalStatus fiscal={readFiscal(ticket.fiscal)} t={t} />}

			{!ticket.refundable ? (
				<div className="hk-error-note" role="status">{t('pos.refund.nothingLeft')}</div>
			) : (<>
				<div className="hk-pos-refund-head">
					<span className="hk-pos-label">{t('pos.refund.what')}</span>
					<Button size="sm" onClick={all} disabled={sending}>{t('pos.refund.all')}</Button>
				</div>
				<ul className="hk-pos-lines hk-pos-refund-lines">
					{ticket.lines.map((l) => {
						const q = picked[l.product] ?? 0;
						const ql = quoted(l.product);
						return (
							<li key={l.product} className="hk-pos-line">
								<div className="hk-pos-line-main">
									<span className="hk-pos-line-name">{l.name}</span>
									<span className="hk-pos-line-sub">{t('pos.refund.sold', { count: l.quantity, amount: money(l.total) })}{l.refunded > 0 ? ` · ${t('pos.refund.already', { count: l.refunded })}` : ''}</span>
								</div>
								{l.refundable > 0 ? (
									<div className="hk-pos-qty">
										<button type="button" className="hk-iconbtn" aria-label={t('pos.cart.less')} disabled={sending || q <= 0} onClick={() => setLine(l.product, q - 1, l.refundable)}>−</button>
										<input className="hk-pos-qty-input" inputMode="numeric" aria-label={t('pos.refund.quantity', { name: l.name })} value={q} disabled={sending}
											onChange={(e) => setLine(l.product, parseInt(e.target.value.replace(/\D/g, '') || '0', 10), l.refundable)} />
										<button type="button" className="hk-iconbtn" aria-label={t('pos.cart.more')} disabled={sending || q >= l.refundable} onClick={() => setLine(l.product, q + 1, l.refundable)}>+</button>
									</div>
								) : <span className="hk-muted">{t('pos.refund.lineDone')}</span>}
								<span className="hk-pos-line-total">{ql ? money(ql.total) : ''}</span>
							</li>
						);
					})}
				</ul>

				<label className="hk-pos-check">
					<input type="checkbox" checked={restock} disabled={sending || (step.kind === 'pick' && !!step.ticket.share)} onChange={(e) => setRestock(e.target.checked)} />
					<span>{t('pos.refund.restock')}</span>
				</label>
				<div className="hk-pos-step">
					<label className="hk-pos-label" htmlFor="pos-refund-reason">{t('pos.refund.reason')}</label>
					<input id="pos-refund-reason" className="hk-input" maxLength={255} value={reason} disabled={sending} onChange={(e) => setReason(e.target.value)} />
				</div>

				<div className="hk-pos-step">
					<span className="hk-pos-label">{t('pos.refund.how')}</span>
					<div className="hk-pos-chips" role="radiogroup" aria-label={t('pos.refund.how')}>
						{types.map((k) => (
							<button key={k} type="button" role="radio" aria-checked={type === k} className={`hk-chip${type === k ? ' hk-on' : ''}`} disabled={sending} onClick={() => setType(k)}>{t(`pos.tender.${k}`)}</button>
						))}
					</div>
					{type === 'card_terminal' && cardTenders.length > 1 && (
						<div className="hk-pos-chips" role="radiogroup" aria-label={t('pos.card.which')}>
							{cardTenders.map((c, i) => (
								<button key={c.payment_id} type="button" role="radio" aria-checked={cardPick === i} className={`hk-chip${cardPick === i ? ' hk-on' : ''}`} disabled={sending} onClick={() => setCardPick(i)}>
									{c.card!.brand} •••• {c.card!.last4} · {money(c.card!.left)}
								</button>
							))}
						</div>
					)}
					{card && <p className="hk-muted">{t('pos.card.refundTo', { card: `${card.card!.brand} •••• ${card.card!.last4}`, left: money(card.card!.left) })}</p>}
					{cardShort && <div className="hk-error-note" role="alert">{t('pos.card.refundTooMuch')}</div>}
					{type !== 'cash' && type !== 'card_terminal' && <input className="hk-input" value={reference} maxLength={64} placeholder={t('pos.tender.reference')} aria-label={t('pos.tender.reference')} disabled={sending} onChange={(e) => setReference(e.target.value)} />}
				</div>

				<div className="hk-pos-totals hk-pos-refund-total">
					{quote && toUnits(quote.tax) > 0 && <div className="hk-pos-trow"><span>{t('pos.cart.tax')}</span><span>{money(quote.tax)}</span></div>}
					{settlement && settlement.rounding !== 0 && <div className="hk-pos-trow"><span>{t('pos.tender.rounding')}</span><span>{money(settlement.rounding)}</span></div>}
					<div className="hk-pos-trow hk-pos-total"><span>{t('pos.refund.total')}</span><span>{pricing ? <Spinner /> : money(quote ? given : 0)}</span></div>
				</div>
			</>)}

			{notice && <div className="hk-pos-notice" role="status"><span>{notice}</span></div>}
			{offline ? <div className="hk-error-note" role="alert">{t('pos.refund.offline')}</div> : waiting && <div className="hk-error-note" role="alert">{t('pos.refund.waiting')}</div>}
			{err && <div className="hk-error-note" role="alert">{err}</div>}
			{ticket.refundable && (
				<Button variant="pri" block className="hk-pos-big" disabled={!quote || pricing || sending || waiting || offline || !settlement?.complete || cardShort}
					onClick={() => void confirm()}>
					<Icon name="refund" size={20} /> {sending ? t('pos.refund.recording') : t('pos.refund.confirm', { amount: money(given) })}
				</Button>
			)}
		</div>
	);
}
