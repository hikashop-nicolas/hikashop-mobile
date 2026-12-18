import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useStores } from '../app/store-context';
import { useI18n, tError } from '../i18n';
import { ApiError } from '../core';
import type { CounterLists, CounterFound, CounterAnswer, CounterLine, CounterMovement } from '../core';
import { Screen, Button, Spinner, Icon, Modal, Field, QrScanner, isQrScanSupported, StatusChip } from '../ui';
import { useDataChanged } from '../app/data-changed';

// The lists are read again this often while the counter is on screen: somebody else may be handing
// things over on another device.
const REFRESH_MS = 60000;

type GiveInput = { line: number; piece?: string; quantity?: number; anyway?: boolean };
type Note = { tone: 'success' | 'warning' | 'error'; text: string; movement?: number; again?: GiveInput };

// The rental counter: what to hand over, what comes back, what is late. Every move is done by the
// shop and nothing is queued, so without a network a move is refused rather than done later, when
// the piece may have gone out to somebody else.
export function Counter() {
	const { client, active } = useStores();
	const { t, locale } = useI18n();
	const changed = useDataChanged();
	const canMove = active?.permissions?.booking_counter?.manage !== false;
	const [lists, setLists] = useState<CounterLists | null>(null);
	const [error, setError] = useState('');
	const [found, setFound] = useState<CounterFound | null>(null);
	const [scanning, setScanning] = useState(false);
	const [text, setText] = useState('');
	const [busy, setBusy] = useState(false);
	const [note, setNote] = useState<Note | null>(null);
	const inputRef = useRef<HTMLInputElement>(null);
	// Moves in flight and done: a list asked for before a move must not replace the one after it.
	const moves = useRef(0);
	const loads = useRef(0);

	const load = useCallback(async () => {
		if (!client) return;
		const at = moves.current;
		const mine = ++loads.current;
		try {
			const next = await client.getCounter();
			// Another list was asked for since, or something was moved.
			if (at !== moves.current || mine !== loads.current) return;
			setLists(next);
			setError('');
		} catch (e) {
			if (mine !== loads.current) return;
			// The counter was turned off in the shop.
			if (e instanceof ApiError && (e.status === 404 || e.status === 403)) { setLists(null); setFound(null); }
			setError(e instanceof ApiError ? e.code : 'generic');
		}
	}, [client]);

	// A reader types in the field; a phone must not open its keyboard.
	useEffect(() => { if (window.matchMedia?.('(pointer: fine)').matches) inputRef.current?.focus(); }, []);

	useEffect(() => {
		setLists(null);
		setFound(null);
		setNote(null);
		void load();
		const timer = setInterval(() => { if (!document.hidden) void load(); }, REFRESH_MS);
		const onVisible = () => { if (!document.hidden) void load(); };
		document.addEventListener('visibilitychange', onVisible);
		return () => { clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); };
	}, [load]);

	// The shop's own sentence when it refuses, the app's when the shop was not reached.
	function refused(e: unknown): Note {
		if (e instanceof ApiError && e.status === 400) return { tone: 'error', text: e.message };
		return { tone: 'error', text: tError(t, e instanceof ApiError ? e.code : 'generic') };
	}

	async function look(value: string) {
		const v = value.trim();
		if (!client || !v || busy) return;
		setScanning(false);
		setBusy(true);
		setNote(null);
		try {
			const f = await client.scanCounter(v);
			if (f.type === 'none') setNote({ tone: 'error', text: t('counter.unknown', { code: v }) });
			else setFound(f);
			setText('');
		} catch (e) {
			setNote(refused(e));
		} finally {
			setBusy(false);
		}
	}

	async function move(run: () => Promise<CounterAnswer>, again?: GiveInput) {
		if (busy) return;
		setBusy(true);
		setNote(null);
		moves.current++;
		try {
			const a = await run();
			moves.current++;
			setLists(a.counter);
			setError('');
			setNote({ tone: a.type, text: a.text, movement: a.movement || undefined, again: a.anyway ? again : undefined });
			if (!a.anyway) {
				setFound(null);
				changed.bump('orders');
			}
		} catch (e) {
			moves.current++;
			setNote(refused(e));
			// Somebody else was faster: show how things are now, and scan again.
			if (e instanceof ApiError && e.status === 400) setFound(null);
			void load();
		} finally {
			setBusy(false);
		}
	}

	const give = (input: GiveInput) => move(() => client!.handOver(input), input);
	const undo = (movement: number) => move(() => client!.undoMove(movement));
	const back = (movement: number, quantity: number, state: 'good' | 'repair', words: string) =>
		move(() => client!.takeBack({ movement, quantity, state, note: words }));

	function submit(e: FormEvent) {
		e.preventDefault();
		void look(text);
	}

	const late = (lists?.out ?? []).filter((m) => m.late);
	const today = (lists?.out ?? []).filter((m) => !m.late && m.due_today);
	const later = (lists?.out ?? []).filter((m) => !m.late && !m.due_today);
	// A movement opened from a list shows as a scan of its piece would.
	const open = (m: CounterMovement) => { setNote(null); setFound({ type: 'orders', text: m.piece, piece: null, movement: null, lines: [], movements: [m] }); };

	const message = note && (
		<div className={`hk-counter-note hk-counter-note--${note.tone}`} role={note.tone === 'error' ? 'alert' : 'status'}>
			<span>{note.text}</span>
			{note.again && canMove && <Button size="sm" disabled={busy} onClick={() => void give({ ...note.again!, anyway: true })}>{t('counter.anyway')}</Button>}
			{note.movement && canMove && <Button size="sm" disabled={busy} onClick={() => void undo(note.movement!)}><Icon name="undo" size={15} /> {t('counter.undo')}</Button>}
		</div>
	);

	return (
		<Screen title={t('tabs.counter')}>
			<form className="hk-counter-search" onSubmit={submit}>
				<input ref={inputRef} className="hk-input" value={text} onChange={(e) => setText(e.target.value)} placeholder={t('counter.search')}
					aria-label={t('counter.search')} autoCapitalize="off" autoCorrect="off" enterKeyHint="search" data-hk-search />
				{isQrScanSupported() && <Button type="button" variant="pri" onClick={() => { setNote(null); setScanning(true); }}><Icon name="scan" size={18} /> {t('scan.action')}</Button>}
			</form>
			{!found && message}
			{!lists ? (
				error ? <div className="hk-error-note">{tError(t, error)}</div> : <div className="hk-center-col"><Spinner /></div>
			) : (
				<>
					{error && <div className="hk-error-note">{tError(t, error)}</div>}
					<div className="hk-stats">
						<Count n={lists.today.length} label={t('counter.nGive')} />
						<Count n={today.length} label={t('counter.nBack')} />
						<Count n={late.length} label={t('counter.nLate')} alert={late.length > 0} />
						<Count n={lists.out.length} label={t('counter.nOut')} />
					</div>
					<OutList title={t('counter.listLate')} rows={late} canMove={canMove} onOpen={open} />
					<GiveList title={t('counter.listGive')} rows={lists.today} canMove={canMove} busy={busy} onGive={give} />
					<OutList title={t('counter.listBack')} rows={today} canMove={canMove} onOpen={open} />
					<GiveList title={t('counter.listTomorrow')} rows={lists.tomorrow} canMove={canMove} busy={busy} onGive={give} />
					<OutList title={t('counter.listOut')} rows={later} canMove={canMove} onOpen={open} />
					{lists.today.length + lists.tomorrow.length + lists.out.length === 0 && <div className="hk-empty">{t('counter.nothing')}</div>}
					{lists.moves.length > 0 && (
						<section>
							<h2 className="hk-counter-title">{t('counter.listMoves')}</h2>
							{lists.moves.map((m) => (
								<div key={m.movement} className="hk-row">
									<div className="hk-row-grow">
										<span className="hk-row-title hk-wrap">{m.piece || `${m.name} × ${m.quantity}`}</span>
										<span className="hk-row-sub">
											{new Date((m.in || m.out) * 1000).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}
											{' · '}{t(m.in ? 'counter.back' : 'counter.out')}{' · '}{m.order_number}{m.note ? ` · ${m.note}` : ''}{m.by ? ` · ${m.by}` : ''}
										</span>
									</div>
									{canMove && <Button size="sm" disabled={busy} onClick={() => void undo(m.movement)}>{t('counter.undo')}</Button>}
								</div>
							))}
						</section>
					)}
				</>
			)}
			{scanning && (
				<Modal title={t('scan.action')} onClose={() => setScanning(false)}>
					<QrScanner title={t('counter.scanOne')} onResult={(v) => void look(v)} onClose={() => setScanning(false)} />
				</Modal>
			)}
			{found && (
				<Modal title={found.piece ? found.piece.code : found.text || t('tabs.counter')} onClose={() => { setFound(null); setNote(null); }}>
					<div className="hk-form">
						{message}
						{found.piece && <PieceHead found={found} />}
						{found.movement && <ReturnForm key={found.movement.movement} m={found.movement} canMove={canMove} busy={busy} onBack={back} />}
						{found.lines.map((l) => <GiveRow key={l.line} l={l} piece={found.piece?.code} canMove={canMove} busy={busy} onGive={give} />)}
						{found.movements.map((m) => <ReturnForm key={m.movement} m={m} canMove={canMove} busy={busy} onBack={back} />)}
						{!found.movement && !found.piece && isQrScanSupported() && found.lines.some((l) => l.needs_piece) && (
							<Button block onClick={() => { setFound(null); setScanning(true); }}><Icon name="scan" size={16} /> {t('counter.scanOne')}</Button>
						)}
					</div>
				</Modal>
			)}
		</Screen>
	);
}

function Count({ n, label, alert }: { n: number; label: string; alert?: boolean }) {
	return (
		<div className={`hk-stat${alert ? ' hk-stat--alert' : ''}`}>
			<span className="hk-stat-n">{n}</span>
			<span className="hk-stat-k">{label}</span>
		</div>
	);
}

function PieceHead({ found }: { found: CounterFound }) {
	const { t } = useI18n();
	const p = found.piece!;
	const tone = p.out ? 'warn' : p.state === 'service' ? 'ok' : p.state === 'repair' ? 'warn' : 'neutral';
	return (
		<>
			<div className="hk-row">
				<div className="hk-row-grow">
					<span className="hk-row-title hk-wrap">{p.name}</span>
					{p.note && <span className="hk-row-sub">{p.note}</span>}
				</div>
				<span className={`hk-status hk-status--${tone}`}>{p.out ? t('counter.out') : p.state === 'service' ? t('counter.in') : t(`pieces.${p.state}`)}</span>
			</div>
			{!p.out && p.state !== 'service' && <div className="hk-error-note">{t(p.state === 'repair' ? 'counter.inRepair' : 'counter.inRetired', { code: p.code })}</div>}
			{!p.out && p.state === 'service' && (found.lines.length === 0
				? <div className="hk-error-note">{t('counter.nobody', { code: p.code })}</div>
				: <span className="hk-muted">{t('counter.who')}</span>)}
		</>
	);
}

type OnGive = (input: GiveInput) => Promise<void>;

function GiveList({ title, rows, canMove, busy, onGive }: { title: string; rows: CounterLine[]; canMove: boolean; busy: boolean; onGive: OnGive }) {
	if (!rows.length) return null;
	return (
		<section>
			<h2 className="hk-counter-title">{title}</h2>
			{rows.map((l) => <GiveRow key={l.line} l={l} canMove={canMove} busy={busy} onGive={onGive} />)}
		</section>
	);
}

function Who({ name, phone, order, number }: { name: string; phone: string; order: number; number: string }) {
	return (
		<span className="hk-row-sub">
			<Link to={`/orders/${order}`}>{number}</Link>{' · '}{name}{phone && <>{' · '}<a dir="ltr" href={`tel:${phone.replace(/[^0-9+]/g, '')}`}>{phone}</a></>}
		</span>
	);
}

// A line of an order to hand over. With a piece scanned, the button hands over that piece.
function GiveRow({ l, piece, canMove, busy, onGive }: { l: CounterLine; piece?: string; canMove: boolean; busy: boolean; onGive: OnGive }) {
	const { t } = useI18n();
	const left = l.quantity - l.given;
	const [quantity, setQuantity] = useState(String(left));
	useEffect(() => setQuantity(String(left)), [left]);
	const n = Math.min(left, Math.max(1, parseInt(quantity, 10) || 1));
	return (
		<div className={`hk-row hk-counter-row${l.other_variant ? ' hk-counter-row--other' : ''}`}>
			<div className="hk-row-grow">
				<span className="hk-row-title hk-wrap">{l.name} <b>{l.given} / {l.quantity}</b></span>
				<Who name={l.customer} phone={l.phone} order={l.order_id} number={l.order_number} />
				<span className="hk-row-sub">{l.dates}</span>
			</div>
			{!l.can_go_out ? <StatusChip status={l.order_status} />
				: l.needs_piece && !piece ? <span className="hk-row-sub">{t('counter.scanOne')}</span>
				: canMove && (
					<div className="hk-counter-do">
						{!piece && left > 1 && (
							<input className="hk-input" type="number" inputMode="numeric" min={1} max={left} value={quantity}
								aria-label={t('counter.quantity')} onChange={(e) => setQuantity(e.target.value)} />
						)}
						<Button variant={l.other_variant ? 'default' : 'pri'} disabled={busy} onClick={() => void onGive(piece ? { line: l.line, piece } : { line: l.line, quantity: n })}>{t('counter.give')}</Button>
					</div>
				)}
		</div>
	);
}

function OutList({ title, rows, canMove, onOpen }: { title: string; rows: CounterMovement[]; canMove: boolean; onOpen: (m: CounterMovement) => void }) {
	const { t } = useI18n();
	if (!rows.length) return null;
	return (
		<section>
			<h2 className="hk-counter-title">{title}</h2>
			{rows.map((m) => (
				<div key={m.movement} className="hk-row hk-counter-row">
					<div className="hk-row-grow">
						<span className="hk-row-title hk-wrap">{m.name} <b>{m.piece || `× ${m.quantity}`}</b></span>
						<Who name={m.customer} phone={m.phone} order={m.order_id} number={m.order_number} />
						<span className="hk-row-sub">{t('counter.due')}: {m.due_text} {m.late && <span className="hk-status hk-status--crit">{t('counter.late')}</span>}</span>
					</div>
					{canMove && <Button onClick={() => onOpen(m)}>{t('counter.takeBack')}</Button>}
				</div>
			))}
		</section>
	);
}

function ReturnForm({ m, canMove, busy, onBack }: { m: CounterMovement; canMove: boolean; busy: boolean; onBack: (movement: number, quantity: number, state: 'good' | 'repair', words: string) => Promise<void> }) {
	const { t } = useI18n();
	const [quantity, setQuantity] = useState(String(m.quantity));
	const [words, setWords] = useState('');
	const n = Math.min(m.quantity, Math.max(1, parseInt(quantity, 10) || 1));
	return (
		<div className="hk-form">
			<div className="hk-row">
				<div className="hk-row-grow">
					<span className="hk-row-title hk-wrap">{m.name} <b>{m.piece || `× ${m.quantity}`}</b></span>
					<Who name={m.customer} phone={m.phone} order={m.order_id} number={m.order_number} />
					<span className="hk-row-sub">{t('counter.due')}: {m.due_text}</span>
				</div>
				{m.late && <span className="hk-status hk-status--crit">{t('counter.late')}</span>}
			</div>
			{canMove && (
				<>
					{m.quantity > 1 && (
						<Field label={t('counter.quantity')}><input className="hk-input" type="number" inputMode="numeric" min={1} max={m.quantity} value={quantity} onChange={(e) => setQuantity(e.target.value)} /></Field>
					)}
					<Field label={t('pieces.note')}><input className="hk-input" maxLength={255} value={words} placeholder={t('counter.note')} onChange={(e) => setWords(e.target.value)} /></Field>
					<Button variant="pri" block disabled={busy} onClick={() => void onBack(m.movement, n, 'good', words)}><Icon name="check" size={16} /> {t('counter.good')}</Button>
					{m.piece && <Button block disabled={busy} onClick={() => void onBack(m.movement, n, 'repair', words)}>{t('counter.repair')}</Button>}
				</>
			)}
		</div>
	);
}
