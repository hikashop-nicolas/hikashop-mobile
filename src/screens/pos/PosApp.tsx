import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { sealTicket } from 'hikashop-pos-signing';
import { useStores } from '../../app/store-context';
import { useT } from '../../i18n';
import { Button, Icon, Spinner, useCurrency } from '../../ui';
import { EMPTY_BASKET, tryUnpair, paymentsToSign, settle, addToBasket, basketOfTab, chainHead, enqueue, flushQueue, localReceipt, markPrinted, mergeRounds, payableRounds, tabTables, recoveryOf, reportStuck, submitTicket, submitTraining, ticketQueue, toUnits, fromUnits, trainingReceipt, readFiscal, readRegisterFiscal, awaitFiscal } from '../../core';
import type { Basket, FloorTable, Store, PosCardSetup, PosChainHead, PosQuote, PosReceipt, PosSession, SaleDeps, SaleOutcome, SealedSale, Settlement, TableRound, TableTab, TicketDraft, TrainingTicket } from '../../core';
import { canSell, tillOnly, loadBasket, saveBasket, markSession, posKv, loadTill, saveTill, loadShopIdentity, saveShopIdentity } from '../../app/pos-local';
import { deviceKeys, ensureDeviceKey } from '../../app/pos-keys';
import { revokeTill, unpairDeps } from '../../app/pos-unpair';
import { UnsentGuard } from '../UnsentGuard';
import type { UnsentState } from '../UnsentGuard';
import type { DeviceKeyRecord } from '../../app/pos-keys';
import { PosOpen } from './PosOpen';
import { Catalogue, Cart, useLiveQuote } from './PosSell';
import { PosTender } from './PosTender';
import type { TenderPhase } from './PosTender';
import { PosClose, PosClosed } from './PosClose';
import { PosRefund } from './PosRefund';
import { PosCash } from './PosCash';
import { TillMenu } from './TillMenu';
import { ReceiptSheet, ReportScreen } from './PosPrint';
import { PosTickets } from './PosTickets';
import { codeOf, posError, useClockTime, usePosMoney } from './shared';
import { useTillCatalog } from './useTillCatalog';
import { PosTables } from './PosTables';
import type { TablePartPick, TablesActions } from './PosTables';
import { useTables } from './useTables';
import { CloseOnBack } from '../../ui/back-layers';
import './pos.css';

type Phase = 'loading' | 'blocked' | 'open' | 'sell' | 'tables' | 'refund' | 'cash' | 'tickets' | 'report' | 'close' | 'closed' | 'zreport';
// Where Android Back leads from a screen within the till; selling and opening leave the till as before.
const BACK_TO: Partial<Record<Phase, Phase>> = { tables: 'sell', refund: 'sell', cash: 'sell', tickets: 'sell', report: 'sell', close: 'sell', zreport: 'closed' };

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

const PROBE_EVERY = 20_000;

// The till: a full-screen mode of its own, entered and left on purpose (MOBILE_POS_PLAN.md, POS
// interface). Opening, closing, refunds and cash movements need the shop; cash sales go on without
// it, priced from the till's catalogue and queued until the shop answers again.
export default function PosApp() {
	const { client, active, notifySettings, registry, remove } = useStores();
	const t = useT();
	const clock = useClockTime();
	const nav = useNavigate();
	const network = useOnline();
	// The shop answered the last call: false from the first call it could not be reached for.
	const [reachable, setReachable] = useState(true);
	const online = network && reachable;
	const [phase, setPhase] = useState<Phase>('loading');
	const [blocked, setBlocked] = useState('');
	// The shop holds another signing key for this pairing (P8): only a new pairing gets the till selling.
	const [keyConflict, setKeyConflict] = useState(false);
	const [guard, setGuard] = useState<UnsentState | null>(null);
	const [session, setSession] = useState<PosSession | null>(null);
	const [closed, setClosed] = useState<PosSession | null>(null);
	const [printing, setPrinting] = useState<PosReceipt | null>(null);
	const [head, setHead] = useState<PosChainHead | null>(null);
	const [key, setKey] = useState<DeviceKeyRecord | null>(null);
	const [mainCurrency, setMainCurrency] = useState<number>();
	const [basket, setBasketState] = useState<Basket>(EMPTY_BASKET);
	const [fresh, setFresh] = useState<PosQuote | null>(null);
	const [nonce, setNonce] = useState(0);
	const [notice, setNotice] = useState<{ text: string; undo?: Basket } | null>(null);
	const [tender, setTender] = useState<{ quote: PosQuote; phase: TenderPhase; offline?: boolean } | null>(null);
	const [queued, setQueued] = useState<SealedSale[]>([]);
	const [stuck, setStuck] = useState(0);
	const [flushing, setFlushing] = useState(false);
	const [view, setView] = useState<'catalogue' | 'cart'>('catalogue');
	// ordering at the table: the shop has the Restaurant plugin's tables switched on
	const [tablesOn, setTablesOn] = useState(false);
	// tips at the till: the percentages offered (Connector setting), null when off
	const [tipPresets, setTipPresets] = useState<number[] | null>(null);
	// integrated card readers: the providers the shop has (capability), then their readers once a session is open
	const [cardsCap, setCardsCap] = useState(false);
	// The shop signs tickets with a fiscal service (fiskaltrust...) and sends its evidence to print.
	const [fiscalOn, setFiscalOn] = useState(false);
	const [cards, setCards] = useState<PosCardSetup | null>(null);
	// training mode: the last training ticket, printed by the till itself
	const [trainingTicket, setTrainingTicket] = useState<TrainingTicket | null>(null);
	const [switching, setSwitching] = useState(false);
	const storeId = active?.id ?? '';
	const queue = useMemo(() => ticketQueue(posKv, storeId), [storeId]);
	const onReach = useCallback((ok: boolean) => setReachable(ok), []);
	const catalog = useTillCatalog(client, storeId, !!session && network, onReach);

	const cur = useCurrency(mainCurrency);
	const currency = session?.currency ?? cur?.code;
	const decimals = cur?.decimals ?? 2;
	const increment = cur?.rounding_increment ?? 0;
	const money = usePosMoney(currency);
	const quote = useLiveQuote(basket, fresh, nonce, catalog, !online, onReach);
	const training = !!session?.training?.on;
	const tables = useTables(client, tablesOn && !training && !!session && online && (phase === 'sell' || phase === 'tables'), notifySettings.sound !== false);

	const setBasket = useCallback((b: Basket) => {
		setBasketState(b);
		setFresh(null);
		void saveBasket(storeId, b);
	}, [storeId]);

	const enterSession = useCallback((s: PosSession | null, cur?: number) => {
		setSession(s);
		markSession(storeId, s?.id ?? null);
		void saveTill(storeId, s ? { session: s, head: s.chain ?? null, mainCurrency: cur } : null);
		if (s) { setHead(s.chain ?? null); setPhase('sell'); } else setPhase('open');
	}, [storeId]);

	// The head moves with every ticket sealed here, kept so a till started offline chains on.
	const moveHead = useCallback((h: PosChainHead) => {
		setHead(h);
		void loadTill(storeId).then((t) => { if (t) void saveTill(storeId, { ...t, head: h }); });
	}, [storeId]);

	const readQueue = useCallback(async () => {
		setQueued(await queue.list());
		setStuck((await queue.stuck()).length);
	}, [queue]);

	const start = useCallback(async () => {
		if (!client || !active) return;
		setPhase('loading');
		setKeyConflict(false);
		if (!canSell(active)) { setBlocked(t('pos.notAvailable')); setPhase('blocked'); return; }
		setBasketState(await loadBasket(active.id));
		await readQueue();
		try {
			const site = await client.getSite();
			setMainCurrency(site.currency?.default);
			setTablesOn(!!site.capabilities?.tables);
			setTipPresets(Array.isArray(site.capabilities?.pos_tips) ? site.capabilities.pos_tips : null);
			setCardsCap((site.capabilities?.pos_cards?.length ?? 0) > 0 || !!site.capabilities?.pos_card_reference);
			setFiscalOn(!!site.capabilities?.pos_fiscal);
			if (!site.capabilities?.pos) { setBlocked(t('pos.notAvailable')); setPhase('blocked'); return; }
			setKey(await ensureDeviceKey(deviceKeys, active.id, (k) => client.registerPosKey(k)));
			const s = await client.getPosSession();
			setReachable(true);
			enterSession(s, site.currency?.default);
		} catch (e) {
			// Out of reach with a session open here: sell on, from what the device kept.
			const kept = codeOf(e) === 'network' ? await loadTill(active.id) : null;
			const k = kept ? await deviceKeys.get(active.id) : null;
			if (kept && k?.registered) {
				setReachable(false);
				setKey(k);
				setMainCurrency(kept.mainCurrency);
				setSession(kept.session);
				setHead(kept.head);
				setPhase('sell');
				return;
			}
			const code = codeOf(e);
			setKeyConflict(code === 'key_exists' || code === 'key_taken');
			setBlocked(code === 'key_exists' ? t('pos.keyConflict.text') : posError(t, code));
			setPhase('blocked');
		}
	}, [client, active, t, readQueue, enterSession]);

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

	function deps(): SaleDeps | null {
		if (!client || !key) return null;
		return {
			send: (body, kind) => (kind === 'refund' ? client.posRefund(body) : client.posSale(body)),
			head: async () => (await client.getPosSession())?.chain ?? head!,
			seal: (payload, prev) => sealTicket(payload as never, prev, key.pair.privateKey),
			queue,
		};
	}

	// Send what is queued, in order. A lost key is sent again once; a session gone sends the till
	// back to opening.
	const flushing$ = useRef(false);
	async function flush(keyRepaired = false): Promise<void> {
		const d = deps();
		if (!d || !session || flushing$.current) return;
		flushing$.current = true;
		setFlushing(true);
		try {
			const res = await flushQueue(d, session);
			if (res.head) moveHead(await chainHead(queue, session, res.head));
			else if (res.sent.length) moveHead(await chainHead(queue, session, await d.head()));
			if (res.sent.length) { setReachable(true); refreshSession(); }
			// Set-aside tickets go to the shop's back office as soon as it answers.
			const reported = res.stuck.filter((s) => s.reported).length;
			const kept = res.stuck.length - reported;
			const waiting = (await queue.stuck()).length;
			const reach = !res.stopped || recoveryOf(res.stopped.code) !== 'retry';
			if (waiting && reach && client && await reportStuck(queue, (b) => client.posAbandon(b)))
				setNotice({ text: t('pos.queue.reported') });
			else if (kept) setNotice({ text: t('pos.queue.setAside', { count: kept }) });
			else if (reported) setNotice({ text: t('pos.queue.reported') });
			const why = res.stopped ? recoveryOf(res.stopped.code) : null;
			if (why === 'retry') setReachable(false);
			if (why === 'key' && !keyRepaired) {
				try { await repairKey(); flushing$.current = false; await flush(true); return; } catch { /* stays queued */ }
			}
			if (why === 'session') { setNotice({ text: posError(t, res.stopped!.code) }); void start(); }
			if (why === 'training') setNotice({ text: posError(t, 'training_on') });
		} catch {
			// A fault of the device, not of the shop: the queue stays as it is.
		} finally {
			flushing$.current = false;
			setFlushing(false);
			await readQueue();
		}
	}

	// Seal a ticket and send it with the queue. A lost key is sent again once.
	async function submit(draft: TicketDraft, keyRepaired = false): Promise<SaleOutcome> {
		const d = deps();
		if (!d || !session || !head) return { kind: 'refused', code: 'no_session', message: '' };
		let out: SaleOutcome;
		try {
			out = await submitTicket(d, session, head, draft);
		} catch (e) {
			out = { kind: 'refused', code: codeOf(e), message: String(e) };
		}
		await readQueue();
		if (out.kind === 'done') {
			setReachable(true);
			moveHead(await chainHead(queue, session, out.head));
			refreshSession();
			return out;
		}
		if (out.kind === 'queued') {
			moveHead(out.head);
			setReachable(false);
			return out;
		}
		moveHead(await chainHead(queue, session, head));
		if (out.kind === 'refused') {
			const rec = recoveryOf(out.code);
			if (rec === 'key' && !keyRepaired) {
				try { await repairKey(); return submit(draft, true); } catch (e) { return { kind: 'refused', code: codeOf(e), message: String(e) }; }
			}
			if (rec === 'session') { setNotice({ text: posError(t, out.code) }); void start(); }
		}
		return out;
	}

	// Training on or off: online only, with nothing of the real chain waiting to be sent.
	async function toggleTraining(): Promise<void> {
		if (!client || !session || switching) return;
		setSwitching(true);
		try {
			const st = await client.posTraining(!training);
			setSession({ ...session, training: st });
			setNotice({ text: st.on ? t('pos.training.started') : t('pos.training.stopped') });
			if (st.on) setBasket({ ...basket, tab: null });
		} catch (e) {
			setNotice({ text: posError(t, codeOf(e)) });
		} finally {
			setSwitching(false);
		}
	}

	// A training ticket: signed on the training chain, sent at once, printed by the till.
	// The readers of this register, asked again each time a sale is paid (a reader may have been paired).
	const paying = tender?.phase.kind === 'paying' && !tender.offline;
	useEffect(() => {
		if (!client || !cardsCap || !session || !online || (phase !== 'sell' && phase !== 'tables') || !paying) return;
		let alive = true;
		client.posCardSetup().then((c) => { if (alive) setCards(c); }).catch(() => { if (alive) setCards(null); });
		return () => { alive = false; };
	}, [client, cardsCap, session?.id, online, phase, paying]);

	async function sendTraining(q: PosQuote, s: Settlement): Promise<void> {
		if (!client || !key || !session) return;
		if (!online) { setTender(null); setNotice({ text: posError(t, 'training_offline') }); return; }
		if (basket.tab) { setTender(null); setNotice({ text: posError(t, 'training_tab') }); return; }
		setTender({ quote: q, phase: { kind: 'sending' } });
		const head = session.training?.chain ?? { last_sequence: 0, last_number: '', last_hash: '0'.repeat(64), next_sequence: 1 };
		const out = await submitTraining({ send: (b) => client.posTrainingSale(b), seal: (payload, prev) => sealTicket(payload as never, prev, key.pair.privateKey) }, session, head, q, s);
		if (out.kind === 'done') {
			setTrainingTicket(out.ticket);
			const tr = session.training!;
			setSession({ ...session, training: { ...tr, chain: out.head, count: tr.count + 1, total: fromUnits(toUnits(tr.total) + toUnits(q.total)) } });
			setTender({ quote: q, phase: { kind: 'done', result: out.ticket.result, change: toUnits(out.ticket.result.change) } });
			return;
		}
		setTender(null);
		if (out.kind === 'requote') { setFresh(out.quote); setNotice({ text: t('pos.requote', { amount: money(out.quote.total) }) }); return; }
		if (out.code === 'training_off') refreshSession();
		setNotice({ text: posError(t, out.code) });
		setNonce((n) => n + 1);
	}

	async function printTraining(): Promise<void> {
		if (!trainingTicket || !session) return;
		const shop = (await loadShopIdentity(storeId)) ?? { name: active?.name ?? '', address: [] };
		setPrinting(withFiscal(trainingReceipt(trainingTicket, session, shop)));
	}

	async function send(q: PosQuote, s: Settlement, offline: boolean): Promise<void> {
		if (training) return sendTraining(q, s);
		setTender({ quote: q, phase: { kind: 'sending' }, offline });
		const bt = basket.tab;
		const tab = bt ? { id: bt.id, rounds: bt.rounds, ...(bt.part ? { part: bt.part } : {}), ...(bt.payment ? { payment: bt.payment } : {}) } : undefined;
		if (offline) {
			// Priced by the till: sealed and queued at once, sent when the shop answers again.
			const d = deps();
			if (!d || !session || !head) { setTender(null); return; }
			try {
				const { ticket, head: h } = await enqueue(d, session, head, { kind: 'sale', quote: q, settlement: s, offline: true, ...(tab ? { tab } : {}) });
				moveHead(h);
				await readQueue();
				setTender({ quote: q, phase: { kind: 'queued', number: `${session.register.code}-${ticket.sequence}`, change: s.change, hash: ticket.hash } });
				void flush();
			} catch (e) {
				setTender(null);
				setNotice({ text: posError(t, codeOf(e)) });
			}
			return;
		}
		const out = await submit({ kind: 'sale', quote: q, settlement: s, ...(tab ? { tab } : {}) });
		if (out.kind === 'done') {
			setTender({ quote: q, phase: { kind: 'done', result: out.result, change: toUnits(out.result.change) } });
			if (tab) void tables.refresh();
			return;
		}
		if (out.kind === 'queued') {
			setTender({ quote: q, phase: { kind: 'queued', number: `${session!.register.code}-${out.ticket.sequence}`, change: s.change, hash: out.ticket.hash } });
			return;
		}
		// A card was taken for this sale: the payments stay, for the operator to settle or give back.
		if (s.tenders.some((x) => x.type === 'card_terminal')) {
			const nq = out.kind === 'requote' ? out.quote as PosQuote : q;
			if (out.kind === 'requote') setFresh(nq);
			else setNonce((n) => n + 1);
			const error = out.kind === 'requote' ? t('pos.requote', { amount: money(nq.total) }) : posError(t, out.code);
			setTender({ quote: nq, phase: { kind: 'paying', error } });
			return;
		}
		setTender(null);
		if (out.kind === 'requote') {
			setFresh(out.quote as PosQuote);
			setNotice({ text: t('pos.requote', { amount: money(out.quote.total) }) });
			return;
		}
		if (recoveryOf(out.code) === 'session') return;
		// The table's bill moved: rounds sent since the basket was filled are added, a bill settled already is let go.
		if (basket.tab && out.code === 'tab_changed') {
			const more = (out.details as { rounds?: TableRound[] } | undefined)?.rounds ?? [];
			const b = mergeRounds(basket, more);
			setBasket({ ...b, tab: { ...basket.tab, rounds: [...basket.tab.rounds, ...more.filter((r) => r.status !== 'cancelled').map((r) => r.id)] } });
			setNotice({ text: t('pos.tables.changed', { count: more.length }) });
			return;
		}
		if (basket.tab && (out.code === 'tab_closed' || out.code === 'tab_unknown' || out.code === 'payment_ticketed' || out.code === 'payment_claimed')) {
			setBasket({ ...basket, tab: null });
			setNotice({ text: posError(t, out.code) });
			void tables.refresh();
			return;
		}
		// The shop's own sentences are in its language, not the merchant's: the code says it.
		setNotice({ text: posError(t, out.code) });
		// The shop's answer may have moved: price the basket again.
		setNonce((n) => n + 1);
	}

	// The fiscal lines print only where the shop says it signs with a service.
	const withFiscal = (r: PosReceipt): PosReceipt => (fiscalOn
		? { ...r, fiscal: readFiscal(r.fiscal) }
		: { ...r, fiscal: null, fiscal_offline: undefined });

	// A receipt from the shop: it counts the print, a second one is a duplicate.
	async function printFromShop(number: string): Promise<void> {
		if (!client) return;
		try {
			let r = withFiscal(await client.posPrint(number));
			void saveShopIdentity(storeId, r.shop);
			// Not signed yet: the shop is still waiting for the service, give it the register's time.
			const wait = fiscalOn ? readRegisterFiscal(session?.register.fiscal)?.wait ?? 0 : 0;
			if (r.fiscal?.status === 'pending' && wait > 0) {
				setNotice({ text: t('pos.fiscal.waiting') });
				r = { ...r, fiscal: await awaitFiscal(r.fiscal, async () => readFiscal((await client.getPosTicket(number)).fiscal), wait) };
				setNotice(null);
			}
			setPrinting(r);
		} catch (e) {
			setNotice({ text: posError(t, codeOf(e)) });
		}
	}

	// A sale still on the till prints from its own copy; the shop journals that print when it arrives.
	async function printQueued(number: string, hash?: string): Promise<void> {
		const kept = hash ? (await queue.list()).find((k) => k.hash === hash) : undefined;
		if (!kept || !session) return printFromShop(number);
		await markPrinted(queue, kept.hash);
		const shop = (await loadShopIdentity(storeId)) ?? { name: active?.name ?? '', address: [] };
		setPrinting(withFiscal(localReceipt({ ...kept, printed: true }, session, shop)));
	}

	// Tickets set aside earlier, with nothing else to send: reported once the shop answers.
	useEffect(() => {
		if (!online || !client || !stuck || queued.length) return;
		void reportStuck(queue, (b) => client.posAbandon(b)).then((ok) => { if (ok) { setNotice({ text: t('pos.queue.reported') }); void readQueue(); } });
	}, [online, client, stuck, queued.length, queue, readQueue, t]);

	// Back in reach, or still out: the queue goes when it can, the shop is asked now and then.
	const flushRef = useRef(flush);
	flushRef.current = flush;
	const probe = catalog.sync;
	useEffect(() => {
		if (phase !== 'sell' || !network || training) return;
		if (online && queued.length) void flushRef.current();
		if (online && !queued.length) return;
		const id = setInterval(() => {
			if (queued.length) void flushRef.current();
			else void probe();
		}, PROBE_EVERY);
		return () => clearInterval(id);
	}, [phase, network, online, queued.length, probe, training]);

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

	// What the Tables screen does: each answer redraws the floor.
	const tableActions: TablesActions = {
		open: async (table, guests) => { if (client) { await client.openTable(table, guests); await tables.refresh(); } },
		close: async (table, reason) => { if (client) { await client.closeTable(table, reason); await tables.refresh(); } },
		mark: async (round, status) => { if (client) { await client.setRoundStatus(round, status); await tables.refresh(); } },
		join: async (table, other) => { if (client) { await client.joinTable(table, other); await tables.refresh(); } },
		unjoin: async (table) => { if (client) { await client.unjoinTable(table); await tables.refresh(); } },
		removePhone: async (phone) => { if (client) { await client.removeTablePhone(phone); await tables.refresh(); } },
		pay: (table: FloorTable, tab: TableTab) => {
			if (training) { setNotice({ text: posError(t, 'training_tab') }); setPhase('sell'); return; }
			if (basket.lines.length && basket.tab?.id !== tab.id) setNotice({ text: t('pos.cart.cleared'), undo: basket });
			// once a share is paid, the rest is a share too
			const rest = tab.shared ? { part: 'share' as const, share: { all: true as const } } : tab.parts?.length ? { part: 'items' as const } : {};
			setBasket({ ...basketOfTab(tab), tab: { id: tab.id, rounds: payableRounds(tab), name: tabTables(table), ...rest } });
			setView('cart');
			setPhase('sell');
		},
		// a part of the bill: dishes picked, or a share (equal parts or an amount) of what is left
		payPart: (table: FloorTable, tab: TableTab, part: TablePartPick) => {
			if (training) { setNotice({ text: posError(t, 'training_tab') }); setPhase('sell'); return; }
			if (basket.lines.length && basket.tab?.id !== tab.id) setNotice({ text: t('pos.cart.cleared'), undo: basket });
			const ref = { id: tab.id, rounds: payableRounds(tab), name: tabTables(table) };
			if (part.kind === 'items') setBasket({ lines: part.lines, coupon: '', customer: null, tab: { ...ref, part: 'items' } });
			else setBasket({ ...basketOfTab(tab), tab: { ...ref, part: 'share', share: part.share } });
			setView('cart');
			setPhase('sell');
		},
		cancelPayment: async (payment) => { if (client) { await client.cancelTablePayment(payment); await tables.refresh(); } },
	};

	function leave() {
		nav(tillOnly(active) ? '/stores' : '/dashboard');
	}

	// Pairing again: this pairing is forgotten here, its unsent tickets sent or given up on purpose
	// first, as when a shop is removed, then the pairing form opens on the shop's address.
	const repairAt = useCallback(() => nav('/connect', { state: { url: active?.baseUrl ?? '' } }), [nav, active]);
	async function pairAgain() {
		if (!active) return;
		// Tickets go first: once the old device is revoked they could never be sent.
		const r = await tryUnpair(await unpairDeps(active, registry));
		if (!r.ok) { setGuard({ store: active, unsent: r.unsent, stopped: r.stopped }); return; }
		await letGo(active);
	}

	// Nothing left to send (or given up on purpose): revoke the old device, forget it here, pair again.
	async function letGo(store: Store, opts?: { abandoned?: boolean }) {
		await revokeTill(store, registry);
		await remove(store.id, opts);
		repairAt();
	}

	// Paid from a guest's phone: the first till that sees it signs its ticket (a share paid online), once.
	const signing = useRef(false);
	const tried = useRef(new Set<number>());
	const due = paymentsToSign(tables.floor, tried.current);
	useEffect(() => {
		if (!due.length || signing.current || !client || !session || !online || training || tender || phase === 'loading') return;
		const p = due[0];
		tried.current.add(p.id);
		signing.current = true;
		void (async () => {
			try {
				const c = await client.claimTablePayment(p.id);
				const ref = { id: c.tab, rounds: c.rounds, part: 'share' as const, payment: c.id };
				const q = await client.posQuote({ tab: ref, share: { amount: c.amount } });
				const s = settle(toUnits(q.total), 0, [{ type: 'online', units: toUnits(c.amount) + toUnits(c.tip), reference: c.order_number }], toUnits(c.tip));
				const out = await submit({ kind: 'sale', quote: q, settlement: s, tab: ref });
				if (out.kind === 'done') setNotice({ text: t('pos.tables.paidOnline', { amount: money(c.amount), number: out.result.number }) });
				else if (out.kind === 'refused' && out.code !== 'payment_claimed' && out.code !== 'payment_ticketed') { tried.current.delete(p.id); setNotice({ text: posError(t, out.code) }); }
				void tables.refresh();
			} catch (e) {
				const code = codeOf(e);
				// another till took it, or it has its ticket: nothing to do here
				if (code !== 'payment_claimed' && code !== 'payment_ticketed') tried.current.delete(p.id);
			} finally {
				signing.current = false;
			}
		})();
	});

	const count = basket.lines.reduce((a, l) => a + l.quantity, 0);
	// Named for a screen reader too, now that the bar no longer prints it.
	const who = session ? [session.register.name, session.operator.name, t('pos.bar.since', { time: clock(session.opened) }), session.sales ? t('pos.bar.sales', { count: session.sales.count }) : ''].filter(Boolean).join(' · ') : '';
	const q = quote.quote;

	return (
		<div className={`hk-pos${training ? ' hk-pos--training' : ''}`} data-view={view}>
			<header className="hk-pos-bar">
				{/* The register and the operator stay one hover or long press away, and on the X report and the close screen. */}
				{session ? (
					<span className="hk-pos-bar-id" role="img" aria-label={who} title={who}>
						<Icon name="till" size={22} />
					</span>
				) : <><Icon name="till" size={22} /><b className="hk-pos-bar-who">{t('pos.title')}</b></>}
				<div className="hk-grow" />
				<span className={`hk-pos-net${online ? '' : ' hk-pos-net--off'}`} role="status">{online ? t('pos.bar.online') : t('pos.bar.offline')}</span>
				{queued.length > 0 && (
					<button type="button" className="hk-pos-queue" onClick={() => void flush()} disabled={flushing || !network}
						title={t('pos.queue.sendNow')} aria-label={`${t('pos.queue.count', { count: queued.length })}. ${t('pos.queue.sendNow')}`}>
						<Icon name="upload" size={16} />
						<span className="hk-pos-queue-text">{flushing ? t('pos.queue.sending') : t('pos.queue.count', { count: queued.length })}</span>
						<span className="hk-pos-queue-n" aria-hidden="true">{queued.length}</span>
					</button>
				)}
				{stuck > 0 && <span className="hk-pos-net hk-pos-net--off" role="status">{t('pos.queue.stuck', { count: stuck })}</span>}
				{tablesOn && session && !training && (phase === 'sell' || phase === 'tables') && (
					<button type="button" className={`hk-btn hk-btn--sm hk-pos-tables-btn${phase === 'tables' ? ' hk-btn--pri' : ''}`} aria-pressed={phase === 'tables'}
						aria-label={[t('pos.tables.title'), tables.unseen ? t('pos.tables.unseen', { count: tables.unseen }) : '', tables.ready ? t('pos.tables.readyN', { count: tables.ready }) : ''].filter(Boolean).join(', ')}
						onClick={() => setPhase(phase === 'tables' ? 'sell' : 'tables')}>
						<Icon name="table" size={18} /> <span className="hk-pos-tables-label">{t('pos.tables.title')}</span>
						{tables.unseen > 0 && <span className="hk-pos-tables-n" aria-hidden="true">{tables.unseen}</span>}
						{tables.ready > 0 && <span className="hk-pos-tables-n is-ready" aria-hidden="true">{tables.ready}</span>}
					</button>
				)}
				{phase === 'sell' && (
					<TillMenu onPick={(p) => (p === 'training' ? void toggleTraining() : setPhase(p))}
						training={session?.training ? { on: training, allowed: session.training.allowed, disabled: switching || !online || (!training && queued.length > 0) } : undefined} />
				)}
				<button type="button" className="hk-iconbtn" onClick={leave} aria-label={t('pos.leave')} title={t('pos.leave')}><Icon name="close" size={22} /></button>
			</header>

			{training && session && (
				<div className="hk-pos-training" role="status" data-testid="pos-training-banner">
					<b>{t('pos.training.banner')}</b>
					<span>{t('pos.training.bannerText', { count: session.training?.count ?? 0 })}</span>
				</div>
			)}

			{BACK_TO[phase] && <CloseOnBack key={phase} onClose={() => setPhase(BACK_TO[phase]!)} />}
			{phase === 'loading' && <div className="hk-pos-center"><Spinner /><span className="hk-muted">{t('pos.loading')}</span></div>}

			{phase === 'blocked' && (
				<div className="hk-pos-center hk-pos-blocked">
					<div className="hk-error-note" role="alert">{blocked}</div>
					{guard && (
						<UnsentGuard state={guard} registry={registry}
							onRetry={(next) => { setGuard(next); if (!next) void letGo(guard.store); }}
							onForget={async () => { setGuard(null); await letGo(guard.store, { abandoned: true }); }}
							onCancel={() => setGuard(null)} />
					)}
					<div className="hk-pos-actions">
						<Button onClick={leave}>{t('pos.leave')}</Button>
						{keyConflict
							? <Button variant="pri" disabled={!!guard} onClick={() => void pairAgain()}>{t('pos.keyConflict.repair')}</Button>
							: <Button variant="pri" onClick={() => void start()}>{t('pos.retry')}</Button>}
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
				<PosClose session={session} decimals={decimals} increment={increment} unsynced={queued.length}
					onBack={() => setPhase('sell')}
					onClosed={(s) => { markSession(storeId, null); setSession(null); setClosed(s); setPhase('closed'); }} />
			)}

			{phase === 'refund' && session && (
				<PosRefund currency={currency} fiscal={fiscalOn} registerCode={session.register.code} waiting={queued.length > 0} offline={!online} submit={submit} onBack={() => setPhase('sell')} />
			)}

			{phase === 'cash' && session && (
				<PosCash currency={currency} decimals={decimals} expected={session.expected_cash} onBack={() => setPhase('sell')} onChanged={refreshSession} />
			)}

			{phase === 'closed' && closed && <PosClosed session={closed} onAgain={() => { setClosed(null); setPhase('open'); }} onReport={() => setPhase('zreport')} />}

			{phase === 'zreport' && closed && (
				<ReportScreen client={client} sessionId={closed.id} backLabel={t('pos.report.back')} onBack={() => setPhase('closed')} />
			)}

			{phase === 'report' && session && (
				<ReportScreen client={client} sessionId={session.id} backLabel={t('pos.close.back')} onBack={() => setPhase('sell')} />
			)}

			{phase === 'tables' && session && (
				<PosTables floor={tables.floor} error={tables.error ? posError(t, tables.error) : ''} actions={tableActions} money={money} decimals={decimals} onBack={() => setPhase('sell')} />
			)}

			{phase === 'tickets' && session && (
				<PosTickets client={online ? client : null} currency={session.currency} onPrinted={(r) => { void saveShopIdentity(storeId, r.shop); setPrinting(withFiscal(r)); }} onBack={() => setPhase('sell')} />
			)}

			{phase === 'sell' && session && (
				<div className="hk-pos-sell">
					{(notice || (!online && queued.length > 0)) && (
						<div className="hk-pos-notices">
							{!online && queued.length > 0 && (
								<div className="hk-pos-notice hk-pos-notice--warn" role="status">
									<span>{t('pos.queue.offlineText', { count: queued.length })}</span>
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
						<Catalogue onAdd={(p) => setBasket(addToBasket(basket, p))} catalog={catalog} offline={!online} currency={currency} />
						<Cart basket={basket} onChange={setBasket} quote={quote} currency={currency} onClear={clear} offline={!online}
							payDisabled={tender !== null}
							onPay={() => { if (q) setTender({ quote: q, phase: { kind: 'paying' }, offline: quote.offline }); }} />
					</div>
					{/* Phone: the catalogue and the sale are two views, and the total stays in sight. */}
					<div className="hk-pos-phonebar">
						<button type="button" className="hk-pos-phonebar-toggle" onClick={() => setView(view === 'cart' ? 'catalogue' : 'cart')}>
							{view === 'cart' ? t('pos.cart.catalogue') : t('pos.cart.show')} · {t('pos.cart.items', { count })}
						</button>
						<Button variant="pri" disabled={!q || quote.pricing}
							onClick={() => { if (q) setTender({ quote: q, phase: { kind: 'paying' }, offline: quote.offline }); }}>
							{q ? t('pos.cart.pay', { amount: money(q.total) }) : money(0)}
						</Button>
					</div>
				</div>
			)}

			{tender && (
				<PosTender quote={tender.quote} decimals={decimals} phase={tender.phase} cashOnly={!!tender.offline} tipPresets={tender.offline ? null : tipPresets} cards={cards}
					onConfirm={(s) => void send(tender.quote, s, !!tender.offline)}
					onClose={() => setTender(null)}
					onNext={nextSale}
					training={training}
					onPrint={training && tender.phase.kind === 'done' ? () => void printTraining()
						: tender.phase.kind === 'done' ? () => void printFromShop((tender.phase as { result: { number: string } }).result.number)
						: tender.phase.kind === 'queued' ? () => void printQueued((tender.phase as { number: string }).number, (tender.phase as { hash?: string }).hash) : undefined} />
			)}

			{printing && <ReceiptSheet receipt={printing} client={online ? client : null} onClose={() => setPrinting(null)} />}
		</div>
	);
}
