import { useEffect, useMemo, useRef, useState } from 'react';
import { useT } from '../../i18n';
import { Button, Icon, Spinner } from '../../ui';
import { BADGE_PX, CHAIR_D, badgeFit, chairs, fromUnits, isReady, labelWidth, parseAmount, pendingPayment, readyRounds, roundFeed, tabLeft, tabTables, tableReady, tableState, toUnits } from '../../core';
import type { BasketLine, FloorRoom, FloorTable, RoundStatus, ShareWant, TableRound, TableRoundLine, TableTab, TablesFloor } from '../../core';
import { useClockTime, codeOf, posError } from './shared';

export interface TablesActions {
	open: (table: number, guests: number) => Promise<void>;
	close: (table: number, reason: string) => Promise<void>;
	mark: (round: number, status: RoundStatus) => Promise<void>;
	join: (table: number, other: number) => Promise<void>;
	unjoin: (table: number) => Promise<void>;
	removePhone: (phone: number) => Promise<void>;
	pay: (table: FloorTable, tab: TableTab) => void;
	payPart: (table: FloorTable, tab: TableTab, part: TablePartPick) => void;
	cancelPayment: (payment: number) => Promise<void>;
}

// A part of a bill to pay at the till: dishes picked, or a share of what is left.
export type TablePartPick = { kind: 'items'; lines: BasketLine[] } | { kind: 'share'; share: ShareWant };

// Splitting a bill: by dishes (until a share is paid), in equal shares, or an amount.
function SplitPanel({ table, tab, actions, money, decimals }: { table: FloorTable; tab: TableTab; actions: TablesActions; money: (v: string) => string; decimals: number }) {
	const t = useT();
	const [mode, setMode] = useState<'items' | 'equal' | 'amount'>(tab.shared ? 'equal' : 'items');
	const [picked, setPicked] = useState<Record<number, number>>({});
	const [people, setPeople] = useState(Math.max(2, tab.guests || 2));
	const [amount, setAmount] = useState('');
	const lines = tab.left_lines ?? tab.lines;
	const left = tabLeft(tab);
	const typed = parseAmount(amount, decimals);
	const pickedLines: BasketLine[] = lines.map((l, i) => ({ l, q: picked[i] ?? 0 })).filter((x) => x.q > 0).map(({ l, q }) => ({ product: l.product, quantity: q, label: l.name, ...(l.fields && Object.keys(l.fields).length ? { fields: l.fields, ...(l.detail ? { detail: l.detail } : {}) } : {}) }));
	const modes: ('items' | 'equal' | 'amount')[] = tab.shared ? ['equal', 'amount'] : ['items', 'equal', 'amount'];
	return (
		<section className="hk-tables-split" aria-labelledby="hk-tables-split-h">
			<h3 id="hk-tables-split-h" className="hk-pos-label">{t('pos.split.title')}</h3>
			<div className="hk-pos-chips" role="tablist" aria-label={t('pos.split.title')}>
				{modes.map((m) => <button key={m} type="button" role="tab" aria-selected={mode === m} className={`hk-chip${mode === m ? ' hk-on' : ''}`} onClick={() => setMode(m)}>{t(`pos.split.${m}`)}</button>)}
			</div>
			{tab.shared && <p className="hk-muted hk-pos-hint">{t('pos.split.sharedHint')}</p>}
			{mode === 'items' && (
				<>
					<ul className="hk-tables-splitlines">
						{lines.map((l, i) => (
							<li key={i}>
								<span className="hk-tables-dish">{l.name}{l.detail && <small>{l.detail}</small>}</span>
								<div className="hk-pos-qty" role="group" aria-label={t('pos.split.pickOf', { name: l.name })}>
									<button type="button" className="hk-iconbtn" aria-label={t('pos.cart.less')} disabled={!picked[i]} onClick={() => setPicked({ ...picked, [i]: (picked[i] ?? 0) - 1 })}>−</button>
									<output aria-live="polite">{t('pos.split.nOf', { n: picked[i] ?? 0, of: l.quantity })}</output>
									<button type="button" className="hk-iconbtn" aria-label={t('pos.cart.more')} disabled={(picked[i] ?? 0) >= l.quantity} onClick={() => setPicked({ ...picked, [i]: (picked[i] ?? 0) + 1 })}>+</button>
								</div>
							</li>
						))}
					</ul>
					<Button variant="pri" disabled={!pickedLines.length} onClick={() => actions.payPart(table, tab, { kind: 'items', lines: pickedLines })}>{t('pos.split.payItems')}</Button>
				</>
			)}
			{mode === 'equal' && (
				<div className="hk-pos-step">
					<span className="hk-pos-label" id="hk-split-people-l">{t('pos.split.people')}</span>
					<div className="hk-pos-qty" role="group" aria-labelledby="hk-split-people-l">
						<button type="button" className="hk-iconbtn" aria-label={t('pos.tables.guestsLess')} disabled={people <= 2} onClick={() => setPeople(people - 1)}>−</button>
						<output className="hk-tables-guests" aria-live="polite">{people}</output>
						<button type="button" className="hk-iconbtn" aria-label={t('pos.tables.guestsMore')} disabled={people >= 50} onClick={() => setPeople(people + 1)}>+</button>
					</div>
					<p className="hk-muted">{t('pos.split.each', { amount: money(fromUnits(Math.round(left / people))) })}</p>
					<Button variant="pri" onClick={() => actions.payPart(table, tab, { kind: 'share', share: { parts: people } })}>{t('pos.split.payShare')}</Button>
				</div>
			)}
			{mode === 'amount' && (
				<form className="hk-pos-step" onSubmit={(e) => { e.preventDefault(); if (typed && typed <= left) actions.payPart(table, tab, { kind: 'share', share: { amount: fromUnits(typed) } }); }}>
					<label className="hk-pos-label" htmlFor="hk-split-amount">{t('pos.split.amountLabel', { amount: money(fromUnits(left)) })}</label>
					<input id="hk-split-amount" className="hk-input" inputMode="decimal" autoComplete="off" value={amount} onChange={(e) => setAmount(e.target.value)} />
					{typed !== null && typed > left && <p className="hk-error-note" role="alert">{t('pos.split.tooHigh')}</p>}
					<Button type="submit" variant="pri" disabled={!typed || typed > left}>{t('pos.split.payAmount')}</Button>
				</form>
			)}
		</section>
	);
}

// The floor as the Restaurant plugin draws it (media/js/floor.js), each table coloured by its sitting.
function FloorPlan({ room, selected, onPick, label, money }: { room: FloorRoom; selected: number; onPick: (id: number) => void; label: (t: FloorTable) => string; money: (v: string) => string }) {
	const w = room.width + 60;
	const h = room.height + 60;
	return (
		<svg className="hk-tables-plan" viewBox={`-30 -30 ${w} ${h}`} style={{ aspectRatio: `${w} / ${h}` }} role="group" aria-label={room.name}>
			<rect x={0} y={0} width={room.width} height={room.height} className="hk-tables-paper" />
			{room.imageUrl && <image href={room.imageUrl} x={0} y={0} width={room.width} height={room.height} preserveAspectRatio="none" opacity={0.5} />}
			{room.tables.map((t) => {
				const stool = t.shape === 'stool';
				const st = tableState(t);
				const unseen = t.tab?.unseen ?? 0;
				const ready = tableReady(t);
				const badge = t.tab && !stool ? badgeFit(labelWidth(t), unseen, money(t.tab.total)) : null;
				const corner = t.shape === 'round' ? Math.min(t.w, t.h) * 0.35 : 0;
				return (
					<g key={t.id}>
						<g className={`hk-tables-table is-${st}${ready ? ' is-ready' : ''}${selected === t.id ? ' is-sel' : ''}`} transform={`translate(${t.x} ${t.y}) rotate(${t.rotation || 0})`}
							tabIndex={0} role="button" aria-pressed={selected === t.id} aria-label={label(t)} data-table={t.name}
							onClick={() => onPick(t.id)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(t.id); } }}>
							{chairs(t).map((c, i) => {
								const cw = Math.max(16, c[3]);
								return (
									<g key={i} transform={`translate(${c[0]} ${c[1]}) rotate(${c[2]})`}>
										<rect x={-cw / 2} y={-CHAIR_D / 2} width={cw} height={CHAIR_D} rx={7} className="hk-tables-seat" />
										<rect x={-cw / 2} y={CHAIR_D / 2 - 9} width={cw} height={9} rx={4} className="hk-tables-back" />
									</g>
								);
							})}
							{stool ? <circle cx={0} cy={0} r={Math.min(t.w, t.h) / 2} className="hk-tables-top" />
								: t.shape === 'round' ? <ellipse cx={0} cy={0} rx={t.w / 2} ry={t.h / 2} className="hk-tables-top" />
								: <rect x={-t.w / 2} y={-t.h / 2} width={t.w} height={t.h} rx={6} className="hk-tables-top" />}
						</g>
						<text x={t.x} y={t.y + (stool ? 6 : t.tab ? -2 : 8)} className="hk-tables-name" textAnchor="middle" aria-hidden="true">{t.name}</text>
						{badge && <text x={t.x} y={t.y + 20} className="hk-tables-badge" textAnchor="middle" aria-hidden="true" style={badge.size !== BADGE_PX ? { fontSize: `${badge.size}px` } : undefined}>{badge.text}</text>}
						{ready > 0 && (
							<g className="hk-tables-readymark" transform={`translate(${t.x + (corner || t.w / 2 - 4)} ${t.y - (corner || t.h / 2 - 4)})`} aria-hidden="true">
								<circle r={14} />
								<text y={6} textAnchor="middle">✓</text>
							</g>
						)}
					</g>
				);
			})}
		</svg>
	);
}

// A dish's options and choices in words: "Fries · Cooking: Rare".
function lineExtras(l: TableRoundLine): string {
	return [...(l.options ?? []).map((o) => o.name), ...(l.fields ?? []).map((f) => (f.name ? `${f.name}: ` : '') + f.text)].join(' · ');
}

// In the feed (table given) a round is seen or served; in the table's panel it can also be cancelled.
function RoundCard({ round, money, onMark, busy, table, locked }: { round: TableRound; money: (v: string) => string; onMark: (s: RoundStatus) => void; busy: boolean; table?: string; locked?: boolean }) {
	const t = useT();
	const clock = useClockTime();
	return (
		<li className={`hk-tables-round is-${round.status}${isReady(round) ? ' is-ready' : ''}`}>
			<div className="hk-tables-round-head">
				<b id={`hk-round-${round.id}${table ? 'f' : 'p'}`}>{table ? t('pos.tables.roundOf', { table, number: round.number }) : t('pos.tables.round', { number: round.number })}</b>
				<span className="hk-muted">{clock(round.created)}</span>
				{isReady(round) ? <span className="hk-tables-prep is-ready">{t('pos.tables.ready')}</span>
					: round.prep === 'started' && (round.status === 'sent' || round.status === 'seen') ? <span className="hk-tables-prep is-started">{t('pos.tables.preparing')}</span> : null}
				<span className={`hk-tables-status is-${round.status}`}>{t(`pos.tables.status.${round.status}`)}</span>
			</div>
			<ul className="hk-tables-lines">
				{round.lines.map((l, i) => {
					const extra = lineExtras(l);
					return (
						<li key={i}>
							<span className="hk-tables-qty">{l.quantity} ×</span>
							<span className="hk-tables-dish">{l.name}{extra && <small>{extra}</small>}{l.note && <small>{l.note}</small>}</span>
							<span className="hk-tables-amount">{money(String((Number(l.unit) + (l.options ?? []).reduce((s, o) => s + Number(o.unit), 0)) * l.quantity))}</span>
						</li>
					);
				})}
			</ul>
			{round.status !== 'served' && round.status !== 'cancelled' && (
				<div className="hk-tables-round-acts">
					{round.status === 'sent' && <Button size="sm" variant="pri" disabled={busy} onClick={() => onMark('seen')}>{t('pos.tables.markSeen')}</Button>}
					<Button size="sm" disabled={busy} onClick={() => onMark('served')}>{t('pos.tables.markServed')}</Button>
					{!table && !locked && <Button size="sm" variant="danger" disabled={busy} className="hk-tables-cancel" aria-describedby={`hk-round-${round.id}p`} onClick={() => onMark('cancelled')}>{t('common.cancel')}</Button>}
				</div>
			)}
		</li>
	);
}

// The panel of the table picked: open it, follow its rounds, pay or close it.
function TablePanel({ table, actions, money, free, decimals }: { table: FloorTable; actions: TablesActions; money: (v: string) => string; free: FloorTable[]; decimals: number }) {
	const t = useT();
	const clock = useClockTime();
	const [joining, setJoining] = useState(0);
	const [guests, setGuests] = useState(Math.max(1, table.min || 2));
	const [busy, setBusy] = useState(false);
	const [err, setErr] = useState('');
	const [closing, setClosing] = useState(false);
	const [reason, setReason] = useState('');
	const [splitting, setSplitting] = useState(false);
	const tab = table.tab;
	useEffect(() => { setGuests(Math.max(1, table.min || 2)); setClosing(false); setReason(''); setErr(''); setJoining(0); setSplitting(false); }, [table.id, table.min]);

	async function run(f: () => Promise<void>) {
		setBusy(true);
		setErr('');
		try { await f(); } catch (e) { setErr(posError(t, codeOf(e))); } finally { setBusy(false); }
	}
	const live = tab ? tab.rounds.filter((r) => r.status !== 'cancelled') : [];
	const parts = tab?.parts ?? [];
	const paying = tab ? pendingPayment(tab) : null;
	const left = tab ? (parts.length ? fromUnits(tabLeft(tab)) : tab.total) : '0';

	return (
		<section className="hk-tables-panel" aria-labelledby="hk-tables-panel-h">
			<div className="hk-tables-panel-head">
				<h2 id="hk-tables-panel-h" className="hk-pos-h1">{t('pos.tables.table', { name: tabTables(table) })}</h2>
				<span className={`hk-tables-state is-${tableState(table)}`}>{t(`pos.tables.state.${tableState(table)}`)}</span>
				{tableReady(table) > 0 && <span className="hk-tables-prep is-ready">{t('pos.tables.ready')}</span>}
			</div>
			{err && <div className="hk-error-note" role="alert">{err}</div>}
			{!tab && (
				<div className="hk-pos-step">
					<span className="hk-pos-label" id="hk-tables-guests-l">{t('pos.tables.guests')}</span>
					<div className="hk-pos-qty" role="group" aria-labelledby="hk-tables-guests-l">
						<button type="button" className="hk-iconbtn" aria-label={t('pos.tables.guestsLess')} disabled={guests <= 1} onClick={() => setGuests(guests - 1)}>−</button>
						<output className="hk-tables-guests" aria-live="polite">{guests}</output>
						<button type="button" className="hk-iconbtn" aria-label={t('pos.tables.guestsMore')} disabled={guests >= 99} onClick={() => setGuests(guests + 1)}>+</button>
					</div>
					<Button variant="pri" className="hk-pos-big" disabled={busy} onClick={() => void run(() => actions.open(table.id, guests))}>{t('pos.tables.open')}</Button>
					<p className="hk-muted hk-pos-hint">{t('pos.tables.openHint')}</p>
				</div>
			)}
			{tab && (
				<>
					<dl className="hk-pos-summary">
						<div><dt>{t('pos.tables.opened')}</dt><dd>{clock(tab.opened)}{tab.opened_by_name ? ` · ${tab.opened_by_name}` : ''}</dd></div>
						<div><dt>{t('pos.tables.guests')}</dt><dd>{tab.guests || '-'}{tab.phones ? ` · ${t('pos.tables.phones', { count: tab.phones })}` : ''}</dd></div>
						<div><dt>{t('pos.tables.total')}</dt><dd><b>{money(tab.total)}</b></dd></div>
						{parts.length > 0 && <div><dt>{t('pos.split.paid')}</dt><dd>{money(tab.paid ?? '0')}</dd></div>}
						{parts.length > 0 && <div><dt>{t('pos.split.left')}</dt><dd><b>{money(left)}</b></dd></div>}
					</dl>
					{parts.length > 0 && (
						<ul className="hk-tables-parts" aria-label={t('pos.split.parts')}>
							{parts.map((p) => (
								<li key={p.id}>
									<span>{p.ticket}{p.online ? ` · ${t('pos.tender.online')}` : ''}{toUnits(p.tip) > 0 ? ` · ${t('pos.split.tip', { amount: money(p.tip) })}` : ''}</span>
									<b>{money(p.total)}</b>
								</li>
							))}
						</ul>
					)}
					{paying && (
						<div className="hk-tables-paying" role="status">
							<span>{paying.status === 'pending' ? t('pos.split.payingOnline', { amount: money(paying.amount) }) : t('pos.split.paidOnlineWait', { amount: money(paying.amount) })}</span>
							{paying.status === 'pending' && <Button size="sm" variant="danger" disabled={busy} onClick={() => void run(() => actions.cancelPayment(paying.id))}>{t('pos.split.cancelOnline')}</Button>}
						</div>
					)}
					<div className="hk-tables-join">
						{(tab.tables ?? []).length > 1 && (tab.tables ?? []).map((x) => (
							<Button key={x.id} size="sm" disabled={busy} onClick={() => void run(() => actions.unjoin(x.id))}>{t('pos.tables.unjoin', { name: x.name })}</Button>
						))}
						{free.length > 0 && (
							<form className="hk-tables-joinform" onSubmit={(e) => { e.preventDefault(); if (joining) void run(() => actions.join(table.id, joining)); }}>
								<label className="hk-sr-only" htmlFor="hk-tables-join">{t('pos.tables.joinWith')}</label>
								<select id="hk-tables-join" className="hk-input" value={joining} onChange={(e) => setJoining(Number(e.target.value))}>
									<option value={0}>{t('pos.tables.joinWith')}</option>
									{free.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
								</select>
								<Button type="submit" size="sm" disabled={busy || !joining}>{t('pos.tables.join')}</Button>
							</form>
						)}
					</div>
					{(tab.phone_list ?? []).length > 0 && (
						<section className="hk-tables-phones" aria-labelledby="hk-tables-phones-h">
							<h3 id="hk-tables-phones-h" className="hk-pos-label">{t('pos.tables.phonesTitle')}</h3>
							<ul>
								{(tab.phone_list ?? []).map((p, i) => {
									const name = p.label || t('pos.tables.phoneN', { n: i + 1 });
									const at = (tab.tables ?? []).find((x) => x.id === p.table);
									return (
										<li key={p.id} className={p.removed ? 'is-removed' : ''}>
											<span className="hk-tables-phone-name">{name}<small>{[at && (tab.tables ?? []).length > 1 ? at.name : '', clock(p.joined), t('pos.tables.phoneRounds', { count: p.rounds })].filter(Boolean).join(' · ')}</small></span>
											{p.removed ? <span className="hk-muted">{t('pos.tables.phoneRemoved')}</span>
												: <Button size="sm" variant="danger" disabled={busy} aria-label={t('pos.tables.removePhoneX', { name })} onClick={() => void run(() => actions.removePhone(p.id))}>{t('pos.tables.removePhone')}</Button>}
										</li>
									);
								})}
							</ul>
						</section>
					)}
					{tab.rounds.length === 0 ? <p className="hk-muted">{t('pos.tables.noRounds')}</p> : (
						<ol className="hk-tables-rounds" aria-label={t('pos.tables.rounds')}>
							{tab.rounds.slice().reverse().map((r) => <RoundCard key={r.id} round={r} money={money} busy={busy} locked={parts.length > 0} onMark={(s) => void run(() => actions.mark(r.id, s))} />)}
						</ol>
					)}
					<div className="hk-tables-panel-acts">
						<Button variant="pri" className="hk-pos-big" disabled={busy || live.length === 0 || !!paying} onClick={() => actions.pay(table, tab)}>{parts.length ? t('pos.split.payRest', { amount: money(left) }) : t('pos.tables.pay', { amount: money(tab.total) })}</Button>
						{live.length > 0 && <Button disabled={busy || !!paying} aria-expanded={splitting} onClick={() => setSplitting(!splitting)}>{t('pos.split.open')}</Button>}
						{!closing && !parts.length && <Button disabled={busy} onClick={() => (live.length ? setClosing(true) : void run(() => actions.close(table.id, '')))}>{live.length ? t('pos.tables.closeUnpaid') : t('pos.tables.close')}</Button>}
					</div>
					{splitting && !paying && <SplitPanel table={table} tab={tab} actions={actions} money={money} decimals={decimals} />}
					{closing && (
						<form className="hk-pos-step" onSubmit={(e) => { e.preventDefault(); if (reason.trim()) void run(() => actions.close(table.id, reason.trim())); }}>
							<label className="hk-pos-label" htmlFor="hk-tables-reason">{t('pos.tables.reason')}</label>
							<textarea id="hk-tables-reason" className="hk-input hk-pos-note" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={255} required autoFocus />
							<p className="hk-muted hk-pos-hint">{t('pos.tables.reasonHint')}</p>
							<div className="hk-pos-actions">
								<Button onClick={() => setClosing(false)}>{t('common.cancel')}</Button>
								<Button type="submit" variant="danger" disabled={busy || !reason.trim()}>{t('pos.tables.closeUnpaid')}</Button>
							</div>
						</form>
					)}
				</>
			)}
		</section>
	);
}

// Tables: the floor with each sitting, the rounds the guests sent, the bills to pay (PHASE_R_PLAN.md, App).
export function PosTables({ floor, error, actions, money, onBack, decimals = 2 }: {
	floor: TablesFloor | null;
	decimals?: number;
	error: string;
	actions: TablesActions;
	money: (v: string) => string;
	onBack: () => void;
}) {
	const t = useT();
	const [roomId, setRoomId] = useState(0);
	const [selected, setSelected] = useState(0);
	const [marking, setMarking] = useState(0);
	const panelRef = useRef<HTMLDivElement>(null);
	const rooms = useMemo(() => (floor?.rooms ?? []).filter((r) => r.tables.length > 0), [floor]);
	const room = rooms.find((r) => r.id === roomId) ?? rooms[0];
	const table = rooms.flatMap((r) => r.tables).find((x) => x.id === selected) ?? null;
	// a round the kitchen made is listed under Ready to serve only
	const feed = roundFeed(floor).filter((x) => !isReady(x.round));
	const ready = readyRounds(floor);

	const label = (x: FloorTable) => {
		const st = tableState(x);
		const parts = [t('pos.tables.table', { name: x.name }), t(`pos.tables.state.${st}`)];
		if (x.tab && (x.tab.tables ?? []).length > 1) parts.push(t('pos.tables.joinedWith', { names: tabTables(x) }));
		if (x.tab?.unseen) parts.push(t('pos.tables.unseen', { count: x.tab.unseen }));
		if (tableReady(x)) parts.push(t('pos.tables.readyN', { count: tableReady(x) }));
		if (x.tab) parts.push(t('pos.tables.totalIs', { amount: money(x.tab.total) }));
		return parts.join(', ');
	};
	function pick(id: number) {
		setSelected(id);
		const r = rooms.find((x) => x.tables.some((y) => y.id === id));
		if (r) setRoomId(r.id);
		// on a phone the panel is under the plan: bring it in view
		requestAnimationFrame(() => panelRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
	}

	return (
		<div className="hk-tables">
			<div className="hk-pos-head hk-tables-head">
				<button type="button" className="hk-iconbtn" onClick={onBack} aria-label={t('pos.tables.back')}><Icon name="back" size={22} /></button>
				<h1 className="hk-pos-h1">{t('pos.tables.title')}</h1>
				{rooms.length > 1 && (
					<div className="hk-pos-chips hk-tables-rooms" role="tablist" aria-label={t('pos.tables.rooms')}>
						{rooms.map((r) => (
							<button key={r.id} type="button" role="tab" aria-selected={room?.id === r.id} className={`hk-pos-chip${room?.id === r.id ? ' hk-on' : ''}`} onClick={() => setRoomId(r.id)}>
								{r.name}{r.tables.some((x) => x.tab?.unseen) ? ' ●' : ''}
							</button>
						))}
					</div>
				)}
			</div>
			{error && <div className="hk-error-note" role="alert">{error}</div>}
			{!floor && !error && <div className="hk-pos-center"><Spinner /></div>}
			{floor && !rooms.length && <p className="hk-pos-center hk-muted">{t('pos.tables.noFloor')}</p>}
			{floor && room && (
				<div className="hk-tables-body">
					<div className="hk-tables-floor">
						<FloorPlan room={room} selected={selected} onPick={pick} label={label} money={money} />
						<ul className="hk-tables-legend" aria-hidden="true">
							<li><span className="hk-tables-dot is-free" />{t('pos.tables.state.free')}</li>
							<li><span className="hk-tables-dot is-open" />{t('pos.tables.state.open')}</li>
							<li><span className="hk-tables-dot is-alert" />{t('pos.tables.state.alert')}</li>
							<li><span className="hk-tables-dot is-ready" />{t('pos.tables.readyFeed')}</li>
						</ul>
					</div>
					<div className="hk-tables-side" ref={panelRef}>
						{ready.length > 0 && (
							<section className="hk-tables-feed hk-tables-readyfeed" aria-labelledby="hk-tables-ready-h">
								<h2 id="hk-tables-ready-h" className="hk-pos-label">{t('pos.tables.readyFeed')}</h2>
								<ol className="hk-tables-rounds" aria-live="polite">
									{ready.map(({ table: x, round }) => (
										<RoundCard key={round.id} round={round} money={money} table={x.name} busy={marking === round.id}
											onMark={(s) => { setMarking(round.id); void actions.mark(round.id, s).finally(() => setMarking(0)); }} />
									))}
								</ol>
							</section>
						)}
						<section className="hk-tables-feed" aria-labelledby="hk-tables-feed-h">
							<h2 id="hk-tables-feed-h" className="hk-pos-label">{t('pos.tables.feed')}</h2>
							{feed.length === 0 ? <p className="hk-muted">{t('pos.tables.feedEmpty')}</p> : (
								<ol className="hk-tables-rounds" aria-live="polite">
									{feed.map(({ table: x, round }) => (
										<RoundCard key={round.id} round={round} money={money} table={x.name} busy={marking === round.id}
											onMark={(s) => { setMarking(round.id); void actions.mark(round.id, s).finally(() => setMarking(0)); }} />
									))}
								</ol>
							)}
						</section>
						{table ? <TablePanel table={table} actions={actions} money={money} decimals={decimals} free={rooms.flatMap((r) => r.tables).filter((x) => !x.tab)} /> : <p className="hk-muted hk-tables-pickhint">{t('pos.tables.pick')}</p>}
					</div>
				</div>
			)}
		</div>
	);
}
