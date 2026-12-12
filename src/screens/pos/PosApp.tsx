import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { sealTicket } from 'hikashop-pos-signing';
import { useStores } from '../../app/store-context';
import { useT } from '../../i18n';
import { Button, Icon, Spinner, useCurrency } from '../../ui';
import { EMPTY_BASKET, addToBasket, pendingStore, recoveryOf, submitSale, toUnits } from '../../core';
import type { Basket, PosChainHead, PosQuote, PosSession, SaleOutcome, SealedSale, Settlement } from '../../core';
import { canSell, tillOnly, loadBasket, saveBasket, markSession, posKv } from '../../app/pos-local';
import { deviceKeys, ensureDeviceKey } from '../../app/pos-keys';
import type { DeviceKeyRecord } from '../../app/pos-keys';
import { PosOpen } from './PosOpen';
import { Catalogue, Cart, useLiveQuote } from './PosSell';
import { PosTender } from './PosTender';
import type { TenderPhase } from './PosTender';
import { PosClose, PosClosed } from './PosClose';
import { codeOf, posError, clockTime, usePosMoney } from './shared';
import './pos.css';

type Phase = 'loading' | 'blocked' | 'open' | 'sell' | 'close' | 'closed';

function useOnline(): boolean {
	const [on, setOn] = useState(() => navigator.onLine);
	useEffect(() => {
		const up = () => setOn(true);
		const down = () => setOn(false);
		window.addEventListener('online', up);
		window.addEventListener('offline', down);
		return () => { window.removeEventListener('online', up); window.removeEventListener('offline', down); };
	}, []);
	return on;
}

// The till: a full-screen mode of its own, entered and left on purpose (MOBILE_POS_PLAN.md, POS
// interface). Online only for now: opening, selling and closing all talk to the shop.
export default function PosApp() {
	const { client, active } = useStores();
	const t = useT();
	const nav = useNavigate();
	const online = useOnline();
	const [phase, setPhase] = useState<Phase>('loading');
	const [blocked, setBlocked] = useState('');
	const [session, setSession] = useState<PosSession | null>(null);
	const [closed, setClosed] = useState<PosSession | null>(null);
	const [head, setHead] = useState<PosChainHead | null>(null);
	const [key, setKey] = useState<DeviceKeyRecord | null>(null);
	const [mainCurrency, setMainCurrency] = useState<number>();
	const [basket, setBasketState] = useState<Basket>(EMPTY_BASKET);
	const [fresh, setFresh] = useState<PosQuote | null>(null);
	const [nonce, setNonce] = useState(0);
	const [notice, setNotice] = useState<{ text: string; undo?: Basket } | null>(null);
	const [tender, setTender] = useState<{ quote: PosQuote; phase: TenderPhase } | null>(null);
	const [waiting, setWaiting] = useState<SealedSale | null>(null);
	const [view, setView] = useState<'catalogue' | 'cart'>('catalogue');
	const storeId = active?.id ?? '';
	const pending = useMemo(() => pendingStore(posKv, storeId), [storeId]);

	const cur = useCurrency(mainCurrency);
	const currency = session?.currency ?? cur?.code;
	const decimals = cur?.decimals ?? 2;
	const increment = cur?.rounding_increment ?? 0;
	const money = usePosMoney(currency);
	const quote = useLiveQuote(basket, fresh, nonce);

	const setBasket = useCallback((b: Basket) => {
		setBasketState(b);
		setFresh(null);
		void saveBasket(storeId, b);
	}, [storeId]);

	const enterSession = useCallback((s: PosSession | null) => {
		setSession(s);
		markSession(storeId, s?.id ?? null);
		if (s) { setHead(s.chain ?? null); setPhase('sell'); } else setPhase('open');
	}, [storeId]);

	const start = useCallback(async () => {
		if (!client || !active) return;
		setPhase('loading');
		if (!canSell(active)) { setBlocked(t('pos.notAvailable')); setPhase('blocked'); return; }
		try {
			const site = await client.getSite();
			setMainCurrency(site.currency?.default);
			if (!site.capabilities?.pos) { setBlocked(t('pos.notAvailable')); setPhase('blocked'); return; }
			setKey(await ensureDeviceKey(deviceKeys, active.id, (k) => client.registerPosKey(k)));
			const s = await client.getPosSession();
			setBasketState(await loadBasket(active.id));
			setWaiting(await pending.get());
			enterSession(s);
		} catch (e) {
			setBlocked(posError(t, codeOf(e)));
			setPhase('blocked');
		}
	}, [client, active, t, pending, enterSession]);

	useEffect(() => { void start(); }, [start]);

	// The shop lost or never took this till's key: send it again.
	const repairKey = useCallback(async () => {
		if (!client || !key) return;
		await deviceKeys.put(storeId, { ...key, registered: false });
		setKey(await ensureDeviceKey(deviceKeys, storeId, (k) => client.registerPosKey(k)));
	}, [client, key, storeId]);

	const refreshSession = useCallback(() => {
		client?.getPosSession().then((s) => { if (s) setSession(s); }).catch(() => undefined);
	}, [client]);

	async function send(q: PosQuote, s: Settlement, keyRepaired = false): Promise<void> {
		if (!client || !session || !head || !key) return;
		setTender({ quote: q, phase: { kind: 'sending' } });
		let out: SaleOutcome;
		try {
			out = await submitSale({
				send: (body) => client.posSale(body),
				head: async () => (await client.getPosSession())?.chain ?? head,
				seal: (payload, prev) => sealTicket(payload as never, prev, key.pair.privateKey),
				pending,
			}, session, head, q, s);
		} catch (e) {
			out = { kind: 'refused', code: codeOf(e), message: String(e) };
		}
		setWaiting(await pending.get());
		if (out.kind === 'done') {
			setHead(out.head);
			setTender({ quote: q, phase: { kind: 'done', result: out.result, change: toUnits(out.result.change) } });
			refreshSession();
			return;
		}
		if (out.kind === 'retry') { setTender({ quote: q, phase: { kind: 'retry', message: posError(t, out.code) } }); return; }
		setTender(null);
		if (out.kind === 'requote') {
			setFresh(out.quote);
			setNotice({ text: t('pos.requote', { amount: money(out.quote.total) }) });
			return;
		}
		const rec = recoveryOf(out.code);
		if (rec === 'key' && !keyRepaired) {
			try { await repairKey(); return send(q, s, true); } catch (e) { setNotice({ text: posError(t, codeOf(e)) }); return; }
		}
		if (rec === 'session') { setNotice({ text: posError(t, out.code) }); void start(); return; }
		const details = (out.details as { messages?: { message: string }[] } | undefined)?.messages?.map((m) => m.message).join(' ') ?? '';
		setNotice({ text: `${posError(t, out.code)}${details ? ` ${details}` : ''}` });
		// The shop's answer may have moved: price the basket again.
		setNonce((n) => n + 1);
	}

	function nextSale() {
		setTender(null);
		setBasket(EMPTY_BASKET);
		setNotice(null);
		setView('catalogue');
	}

	function clear() {
		const was = basket;
		setBasket(EMPTY_BASKET);
		setNotice({ text: t('pos.cart.cleared'), undo: was });
	}

	// The undo offer goes away on its own, as a toast does.
	const undoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
	useEffect(() => {
		if (undoTimer.current) clearTimeout(undoTimer.current);
		if (notice?.undo) undoTimer.current = setTimeout(() => setNotice(null), 6000);
	}, [notice]);

	function leave() {
		nav(tillOnly(active) ? '/stores' : '/dashboard');
	}

	const count = basket.lines.reduce((a, l) => a + l.quantity, 0);
	const q = quote.quote;

	return (
		<div className="hk-pos" data-view={view}>
			<header className="hk-pos-bar">
				<Icon name="till" size={22} />
				{session ? (
					<div className="hk-pos-bar-who">
						<b>{session.register.name}</b>
						<span>{session.operator.name} · {t('pos.bar.since', { time: clockTime(session.opened) })}{session.sales ? ` · ${t('pos.bar.sales', { count: session.sales.count })}` : ''}</span>
					</div>
				) : <b className="hk-pos-bar-who">{t('pos.title')}</b>}
				<div className="hk-grow" />
				<span className={`hk-pos-net${online ? '' : ' hk-pos-net--off'}`} role="status">{online ? t('pos.bar.online') : t('pos.bar.offline')}</span>
				{phase === 'sell' && <Button size="sm" onClick={() => setPhase('close')}>{t('pos.bar.close')}</Button>}
				<button type="button" className="hk-iconbtn" onClick={leave} aria-label={t('pos.leave')} title={t('pos.leave')}><Icon name="close" size={22} /></button>
			</header>

			{phase === 'loading' && <div className="hk-pos-center"><Spinner /><span className="hk-muted">{t('pos.loading')}</span></div>}

			{phase === 'blocked' && (
				<div className="hk-pos-center hk-pos-blocked">
					<div className="hk-error-note" role="alert">{blocked}</div>
					<div className="hk-pos-actions">
						<Button onClick={leave}>{t('pos.leave')}</Button>
						<Button variant="pri" onClick={() => void start()}>{t('pos.retry')}</Button>
					</div>
				</div>
			)}

			{phase === 'open' && (
				<PosOpen currency={currency} decimals={decimals} increment={increment} onKeyMissing={repairKey}
					onOpened={(s) => {
						enterSession(s);
						const drift = s.warnings?.find((w) => w.code === 'clock_drift');
						if (drift) setNotice({ text: t('pos.clockDrift', { seconds: Math.abs(drift.drift ?? 0) }) });
					}} />
			)}

			{phase === 'close' && session && (
				<PosClose session={session} decimals={decimals} increment={increment} pending={!!waiting}
					onBack={() => setPhase('sell')}
					onClosed={(s) => { markSession(storeId, null); setSession(null); setClosed(s); setPhase('closed'); }} />
			)}

			{phase === 'closed' && closed && <PosClosed session={closed} onAgain={() => { setClosed(null); setPhase('open'); }} />}

			{phase === 'sell' && session && (
				<div className="hk-pos-sell">
					{(notice || waiting) && (
						<div className="hk-pos-notices">
							{waiting && (
								<div className="hk-pos-notice hk-pos-notice--warn" role="alert">
									<span>{t('pos.pending.text', { number: `${session.register.code}-${waiting.sequence}`, amount: money(waiting.quote.total) })}</span>
									<Button size="sm" variant="pri" onClick={() => void send(waiting.quote, waiting.settlement)}>{t('pos.tender.sendAgain')}</Button>
								</div>
							)}
							{notice && (
								<div className="hk-pos-notice" role="status">
									<span>{notice.text}</span>
									{notice.undo && <Button size="sm" onClick={() => { setBasket(notice.undo!); setNotice(null); }}>{t('pos.cart.undo')}</Button>}
									{!notice.undo && <button type="button" className="hk-iconbtn" aria-label={t('common.close')} onClick={() => setNotice(null)}><Icon name="close" size={16} /></button>}
								</div>
							)}
						</div>
					)}
					<div className="hk-pos-panes">
						<Catalogue onAdd={(p) => setBasket(addToBasket(basket, p))} />
						<Cart basket={basket} onChange={setBasket} quote={quote} currency={currency} onClear={clear}
							payDisabled={!!waiting || !online}
							onPay={() => { if (q) setTender({ quote: q, phase: { kind: 'paying' } }); }} />
					</div>
					{/* Phone: the catalogue and the sale are two views, and the total stays in sight. */}
					<div className="hk-pos-phonebar">
						<button type="button" className="hk-pos-phonebar-toggle" onClick={() => setView(view === 'cart' ? 'catalogue' : 'cart')}>
							{view === 'cart' ? t('pos.cart.catalogue') : t('pos.cart.show')} · {t('pos.cart.items', { count })}
						</button>
						<Button variant="pri" disabled={!q || quote.pricing || !!waiting || !online}
							onClick={() => { if (q) setTender({ quote: q, phase: { kind: 'paying' } }); }}>
							{q ? t('pos.cart.pay', { amount: money(q.total) }) : money(0)}
						</Button>
					</div>
				</div>
			)}

			{tender && (
				<PosTender quote={tender.quote} decimals={decimals} phase={tender.phase}
					onConfirm={(s) => void send(tender.quote, s)}
					onRetry={() => { if (waiting) void send(waiting.quote, waiting.settlement); }}
					onClose={() => setTender(null)}
					onNext={nextSale} />
			)}
		</div>
	);
}
