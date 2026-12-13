import { useCallback, useEffect, useRef, useState } from 'react';
import { useStores } from '../../app/store-context';
import { useT } from '../../i18n';
import { Button, Icon, Spinner } from '../../ui';
import { TEST_CARDS, cardKey, cardProblem, cardTaken, fromUnits, serverReaders, trainingCard } from '../../core';
import type { Payment, PosCardPayment, PosCardSetup } from '../../core';
import { codeOf, posError } from './shared';

const POLL_EVERY = 1500;
const READER_KEY = 'hk-pos-card-reader';

type Run =
	| { kind: 'pick' }
	| { kind: 'starting' }
	| { kind: 'waiting'; payment: PosCardPayment }
	| { kind: 'stopped'; payment: PosCardPayment }
	| { kind: 'error'; message: string };

// A card payment on a reader: pick the reader, present the card, wait, then the payment goes on
// the ticket. The same key is sent again after a lost answer, so the card is never charged twice.
export function PosCardPay({ setup, units, tip, money, training, saleKey, onTaken, onBack }: {
	setup: PosCardSetup;
	// what goes on the reader, the tip included, and the part of it that is a tip
	units: number;
	tip: number;
	money: (v: number | string) => string;
	training?: boolean;
	saleKey: string;
	onTaken: (p: Payment) => void;
	onBack: () => void;
}) {
	const { client } = useStores();
	const t = useT();
	const readers = serverReaders(setup);
	const [reader, setReader] = useState(() => {
		const kept = localStorage.getItem(READER_KEY);
		return readers.find((r) => `${r.provider.name}:${r.reader.id}` === kept) ?? readers[0] ?? null;
	});
	const [run, setRun] = useState<Run>({ kind: 'pick' });
	const [busy, setBusy] = useState(false);
	// one attempt, one key: kept until the attempt has an answer
	const key = useRef('');
	const alive = useRef(true);
	useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

	const follow = useCallback((p: PosCardPayment) => {
		if (!alive.current) return;
		if (cardTaken(p)) {
			onTaken({ type: 'card_terminal', units, card: { provider: p.provider, paymentId: p.payment_id, id: p.id, brand: p.brand, last4: p.last4 } });
			return;
		}
		setRun(p.state === 'waiting' || p.state === 'creating' ? { kind: 'waiting', payment: p } : { kind: 'stopped', payment: p });
	}, [onTaken, units]);

	// Follow the payment while the card is awaited; a lost answer is asked again on the next turn.
	const waitingId = run.kind === 'waiting' ? run.payment.id : 0;
	useEffect(() => {
		if (!client || !waitingId) return;
		const timer = setInterval(() => {
			client.posCardPayment(waitingId).then(follow).catch(() => undefined);
		}, POLL_EVERY);
		return () => clearInterval(timer);
	}, [client, waitingId, follow]);

	async function start() {
		if (!client || !reader) return;
		localStorage.setItem(READER_KEY, `${reader.provider.name}:${reader.reader.id}`);
		if (!key.current) key.current = cardKey();
		setRun({ kind: 'starting' });
		try {
			const p = await client.posCardStart({ provider: reader.provider.name, reader: reader.reader.id, amount: fromUnits(units), tip: fromUnits(tip), key: key.current, sale_key: saleKey });
			key.current = '';
			follow(p);
		} catch (e) {
			// the key is kept: trying again answers the payment the shop may have started
			const code = codeOf(e);
			if (code !== 'network') key.current = '';
			setRun({ kind: 'error', message: posError(t, code) });
		}
	}

	async function act(fn: () => Promise<PosCardPayment>) {
		setBusy(true);
		try { follow(await fn()); } catch (e) { setRun({ kind: 'error', message: posError(t, codeOf(e)) }); } finally { setBusy(false); }
	}

	// A declined payment is cancelled on the reader before another way to pay, so the reader is free again.
	async function giveUp(p: PosCardPayment) {
		setBusy(true);
		try { await client!.posCardCancel(p.id); onBack(); } catch (e) { setRun({ kind: 'error', message: posError(t, codeOf(e)) }); } finally { setBusy(false); }
	}

	if (training) {
		return (
			<div className="hk-pos-card" role="group" aria-label={t('pos.card.title')}>
				<p className="hk-pos-training-note" role="status">{t('pos.card.training')}</p>
				<div className="hk-pos-card-amount">{money(units)}</div>
				<Button variant="pri" block className="hk-pos-big" onClick={() => { const c = trainingCard(units); onTaken({ type: 'card_terminal', units, card: c }); }}>
					<Icon name="check" size={20} /> {t('pos.card.simulate')}
				</Button>
				<Button block onClick={onBack}>{t('pos.card.back')}</Button>
			</div>
		);
	}

	if (run.kind === 'waiting' || run.kind === 'starting') {
		const p = run.kind === 'waiting' ? run.payment : null;
		const r = reader?.reader;
		return (
			<div className="hk-pos-card" role="group" aria-label={t('pos.card.title')}>
				<div className="hk-pos-card-amount">{money(units)}</div>
				<div className="hk-pos-card-wait" aria-live="polite"><Spinner /> <span>{p ? t('pos.card.present', { reader: r?.label || r?.id || '' }) : t('pos.card.starting')}</span></div>
				{p && reader?.provider.simulate && r?.simulated && (
					<div className="hk-pos-card-test">
						<span className="hk-pos-label" id="hk-pos-testcards">{t('pos.card.testCards')}</span>
						<div className="hk-pos-chips" role="group" aria-labelledby="hk-pos-testcards">
							{TEST_CARDS.map((c) => <button key={c} type="button" className="hk-chip" disabled={busy} onClick={() => void act(() => client!.posCardSimulate(p.id, c))}>{t(`pos.card.test.${c}`)}</button>)}
						</div>
					</div>
				)}
				{p && <Button block disabled={busy} onClick={() => void act(() => client!.posCardCancel(p.id))}><Icon name="close" size={18} /> {t('pos.card.cancel')}</Button>}
			</div>
		);
	}

	if (run.kind === 'stopped') {
		const p = run.payment;
		const why = cardProblem(p);
		return (
			<div className="hk-pos-card" role="group" aria-label={t('pos.card.title')}>
				<div className="hk-pos-card-amount">{money(units)}</div>
				<div className="hk-error-note" role="alert">{t(`pos.card.problem.${why}`)}{p.message && why === 'failed' ? ` (${p.message})` : ''}</div>
				{p.state === 'declined' && <Button variant="pri" block disabled={busy} onClick={() => void act(() => client!.posCardRetry(p.id))}>{t('pos.card.retry')}</Button>}
				{p.state === 'declined' && <Button block disabled={busy} onClick={() => void act(() => client!.posCardCancel(p.id))}>{t('pos.card.cancel')}</Button>}
				{p.state !== 'declined' && <Button variant="pri" block onClick={() => setRun({ kind: 'pick' })}>{t('pos.card.again')}</Button>}
				<Button block disabled={busy} onClick={() => (p.state === 'declined' ? void giveUp(p) : onBack())}>{t('pos.card.back')}</Button>
			</div>
		);
	}

	return (
		<div className="hk-pos-card" role="group" aria-label={t('pos.card.title')}>
			<div className="hk-pos-card-amount">{money(units)}</div>
			{tip > 0 && <p className="hk-muted">{t('pos.card.withTip', { tip: money(tip) })}</p>}
			{readers.length === 0 ? <p className="hk-error-note" role="alert">{t('pos.card.noReader')}</p> : readers.length > 1 && (
				<div className="hk-pos-chips" role="radiogroup" aria-label={t('pos.card.reader')}>
					{readers.map((x) => {
						const on = reader?.provider.name === x.provider.name && reader.reader.id === x.reader.id;
						return <button key={`${x.provider.name}:${x.reader.id}`} type="button" role="radio" aria-checked={on} className={`hk-chip${on ? ' hk-on' : ''}`} onClick={() => setReader(x)}>{x.reader.label || x.reader.id}</button>;
					})}
				</div>
			)}
			{run.kind === 'error' && <div className="hk-error-note" role="alert">{run.message}</div>}
			<Button variant="pri" block className="hk-pos-big" disabled={!reader} onClick={() => void start()}>
				<Icon name="check" size={20} /> {run.kind === 'error' && key.current ? t('pos.card.tryAgain') : t('pos.card.charge', { amount: money(units), reader: reader?.reader.label || reader?.reader.id || '' })}
			</Button>
			<Button block onClick={onBack}>{t('pos.card.back')}</Button>
		</div>
	);
}
