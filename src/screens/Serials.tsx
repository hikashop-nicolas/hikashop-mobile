import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useStores } from '../app/store-context';
import { useSticky } from '../app/use-sticky';
import { useI18n, tError } from '../i18n';
import { ApiError } from '../core';
import type { SerialDetail, SerialItem, SerialPack, SerialScan } from '../core';
import { toneClass as serialToneClass } from '../app/auctions';
import { Screen, Button, Spinner, Icon, Modal, QrScanner, isQrScanSupported } from '../ui';
import { fmtDate } from '../app/utils';

function errorCode(e: unknown): string {
	return e instanceof ApiError ? e.code : 'generic';
}

// HikaSerial: check a ticket or licence at the door (and mark it used), its packs, a serial's details.
// Nothing is queued: without a network a check is refused, as two doors could let the same ticket in.
export function Serials() {
	const { client, active } = useStores();
	const { t } = useI18n();
	const storeId = active?.id ?? '';
	// a device paired read-only may check but not mark used; the shop refuses it anyway
	const canUse = !!active?.scopes?.includes('write') && active?.permissions?.serial?.manage !== false;
	const [consume, setConsume] = useSticky<boolean>(`serials.consume.${storeId}`, true);
	const [text, setText] = useState('');
	const [scanning, setScanning] = useState(false);
	const [busy, setBusy] = useState(false);
	const [answer, setAnswer] = useState<SerialScan | null>(null);
	const [similar, setSimilar] = useState<SerialItem[]>([]);
	const [error, setError] = useState('');
	const [packs, setPacks] = useState<SerialPack[] | null>(null);
	const [packsError, setPacksError] = useState('');
	const [open, setOpen] = useState<number | null>(null);
	const inputRef = useRef<HTMLInputElement>(null);

	const loadPacks = useCallback(async () => {
		if (!client) return;
		try {
			setPacks(await client.getSerialPacks());
			setPacksError('');
		} catch (e) {
			setPacksError(errorCode(e));
		}
	}, [client]);

	useEffect(() => { setPacks(null); setAnswer(null); void loadPacks(); }, [loadPacks]);
	// A reader types in the field; a phone must not open its keyboard.
	useEffect(() => { if (window.matchMedia?.('(pointer: fine)').matches) inputRef.current?.focus(); }, []);

	function shown(a: SerialScan) {
		setAnswer(a);
		navigator.vibrate?.(a.tone === 'success' ? 60 : [90, 70, 90]);
		if (a.result === 'consumed') void loadPacks();
	}

	async function check(value: string) {
		const v = value.trim();
		if (!client || !v || busy) return;
		setScanning(false);
		setBusy(true);
		setError('');
		setSimilar([]);
		try {
			const a = await client.scanSerial(v, canUse && consume);
			shown(a);
			setText('');
			// a typed code that is not one: the serials whose code holds it
			if (a.result === 'unknown') {
				const found = await client.findSerials(a.code || v).catch(() => null);
				if (found && !found.exact) setSimilar(found.items);
			}
		} catch (e) {
			setAnswer(null);
			setError(errorCode(e));
		} finally {
			setBusy(false);
			if (window.matchMedia?.('(pointer: fine)').matches) inputRef.current?.focus();
		}
	}

	async function markUsed(id: number) {
		if (!client || busy) return;
		setBusy(true);
		setError('');
		try {
			shown(await client.consumeSerial(id));
		} catch (e) {
			setError(errorCode(e));
		} finally {
			setBusy(false);
		}
	}

	function submit(e: FormEvent) {
		e.preventDefault();
		void check(text);
	}

	return (
		<Screen title={t('serials.title')}>
			<form className="hk-counter-search" onSubmit={submit}>
				<input ref={inputRef} className="hk-input" value={text} onChange={(e) => setText(e.target.value)} placeholder={t('serials.search')}
					aria-label={t('serials.search')} autoCapitalize="characters" autoCorrect="off" enterKeyHint="search" data-hk-search />
				{isQrScanSupported() && <Button type="button" variant="pri" onClick={() => setScanning(true)}><Icon name="scan" size={18} /> {t('scan.action')}</Button>}
			</form>
			{canUse ? (
				<label className="hk-check">
					<input type="checkbox" checked={consume} onChange={(e) => setConsume(e.target.checked)} />
					<span>{t('serials.consume')}</span>
				</label>
			) : <div className="hk-row-sub">{t('serials.readOnly')}</div>}

			{busy && !answer && <div className="hk-center-col"><Spinner /></div>}
			{error && <div className="hk-error-note" role="alert">{tError(t, error)}</div>}
			{answer && (
				<Verdict a={answer} busy={busy} canUse={canUse} onMark={(id) => void markUsed(id)} onOpen={setOpen}
					onNext={isQrScanSupported() ? () => setScanning(true) : undefined} />
			)}
			{similar.length > 0 && (
				<section>
					<h2 className="hk-counter-title">{t('serials.similar')}</h2>
					{similar.map((s) => <SerialRow key={s.id} s={s} onOpen={setOpen} />)}
				</section>
			)}

			<section>
				<h2 className="hk-counter-title">{t('serials.packs')}</h2>
				{packs === null ? (
					packsError ? <div className="hk-error-note">{tError(t, packsError)}</div> : <div className="hk-center-col"><Spinner /></div>
				) : packs.length === 0 ? (
					<div className="hk-empty">{t('serials.nonePacks')}</div>
				) : packs.map((p) => (
					<div key={p.id} className="hk-row">
						<div className="hk-row-grow">
							<span className="hk-row-title hk-wrap">{p.name}</span>
							<span className="hk-row-sub">{t('serials.counts', { free: p.free, assigned: p.assigned, used: p.used })}</span>
						</div>
						{p.low ? <span className="hk-status hk-status--warn">{t('serials.low')}</span>
							: !p.published ? <span className="hk-status hk-status--neutral">{t('serials.unpublished')}</span> : null}
					</div>
				))}
			</section>

			{scanning && (
				<Modal title={t('serials.scanOne')} onClose={() => setScanning(false)}>
					<QrScanner title={t('serials.scanOne')} onResult={(v) => void check(v)} onClose={() => setScanning(false)} />
				</Modal>
			)}
			{open !== null && <SerialModal id={open} canUse={canUse} onClose={() => setOpen(null)} onChanged={(a) => { shown(a); setOpen(null); }} />}
		</Screen>
	);
}

// The shop's answer, large: green lets them in, red does not.
function Verdict({ a, busy, canUse, onMark, onOpen, onNext }: { a: SerialScan; busy: boolean; canUse: boolean; onMark: (id: number) => void; onOpen: (id: number) => void; onNext?: () => void }) {
	const { t, locale } = useI18n();
	const s = a.serial;
	const tone = a.tone === 'success' ? 'ok' : a.tone === 'warning' ? 'warn' : 'crit';
	return (
		<div className={`hk-verdict hk-verdict--${tone}`} role={a.tone === 'success' ? 'status' : 'alert'}>
			<div className="hk-verdict-head">
				<Icon name={a.tone === 'success' ? 'check' : 'close'} size={34} />
				<span className="hk-verdict-text">{a.text}</span>
			</div>
			{s && (
				<div className="hk-verdict-body">
					<span className="hk-verdict-code">{s.code}</span>
					<span>{s.pack.name}{s.product ? ` · ${s.product.name}` : ''}</span>
					{s.customer && <span>{s.customer.name}</span>}
					{s.order && <span>{t('serials.order')}: {s.order.open ? <Link to={`/orders/${s.order.id}`}>{s.order.number}</Link> : s.order.number}</span>}
					{s.used && a.result !== 'consumed' && <span>{t('serials.usedOn')}: {fmtDate(s.used, locale)}</span>}
				</div>
			)}
			{a.result === 'many' && (a.matches ?? []).map((m) => (
				<div key={m.id} className="hk-row">
					<button type="button" className="hk-row-grow hk-linkish" onClick={() => onOpen(m.id)}>
						<span className="hk-row-title">{m.pack.name}</span>
						<span className="hk-row-sub">{m.customer?.name ?? ''}{m.order ? ` · ${m.order.number}` : ''}</span>
					</button>
					{m.consumable && canUse ? <Button size="sm" variant="pri" disabled={busy} onClick={() => onMark(m.id)}>{t('serials.markUsed')}</Button>
						: <span className={serialToneClass(m.tone)}>{m.status_text}</span>}
				</div>
			))}
			<div className="hk-btn-row">
				{a.result === 'valid' && s?.consumable && canUse && (
					<Button variant="pri" disabled={busy} onClick={() => onMark(s.id)}><Icon name="check" size={16} /> {t('serials.markUsed')}</Button>
				)}
				{s && <Button disabled={busy} onClick={() => onOpen(s.id)}>{t('serials.details')}</Button>}
				{onNext && <Button disabled={busy} onClick={onNext}><Icon name="scan" size={16} /> {t('serials.next')}</Button>}
			</div>
		</div>
	);
}

function SerialRow({ s, onOpen }: { s: SerialItem; onOpen: (id: number) => void }) {
	return (
		<button type="button" className="hk-row hk-linkish" onClick={() => onOpen(s.id)}>
			<div className="hk-row-grow">
				<span className="hk-row-title hk-wrap">{s.code}</span>
				<span className="hk-row-sub">{s.pack.name}{s.customer ? ` · ${s.customer.name}` : ''}{s.order ? ` · ${s.order.number}` : ''}</span>
			</div>
			<span className={serialToneClass(s.tone)}>{s.status_text}</span>
		</button>
	);
}

function SerialModal({ id, canUse, onClose, onChanged }: { id: number; canUse: boolean; onClose: () => void; onChanged: (a: SerialScan) => void }) {
	const { client } = useStores();
	const { t, locale } = useI18n();
	const [s, setS] = useState<SerialDetail | null>(null);
	const [error, setError] = useState('');
	const [busy, setBusy] = useState(false);

	useEffect(() => {
		let live = true;
		client?.getSerial(id).then((d) => { if (live) setS(d); }, (e) => { if (live) setError(errorCode(e)); });
		return () => { live = false; };
	}, [client, id]);

	async function mark() {
		if (!client || !s || busy) return;
		setBusy(true);
		try {
			onChanged(await client.consumeSerial(s.id));
		} catch (e) {
			setError(errorCode(e));
			setBusy(false);
		}
	}

	return (
		<Modal title={s?.code ?? t('serials.title')} onClose={onClose}>
			{!s ? (
				error ? <div className="hk-error-note">{tError(t, error)}</div> : <div className="hk-center-col"><Spinner /></div>
			) : (
				<div className="hk-form">
					<div className="hk-row">
						<div className="hk-row-grow">
							<span className="hk-row-title hk-wrap">{s.pack.name}</span>
							{s.product && <span className="hk-row-sub">{s.product.open ? <Link to={`/products/${s.product.id}`}>{s.product.name}</Link> : s.product.name}</span>}
						</div>
						<span className={serialToneClass(s.tone)}>{s.status_text}</span>
					</div>
					{s.customer && <div className="hk-row-sub">{t('serials.customer')}: {s.customer.open ? <Link to={`/customers/${s.customer.id}`}>{s.customer.name}</Link> : s.customer.name}</div>}
					{s.order && <div className="hk-row-sub">{t('serials.order')}: {s.order.open ? <Link to={`/orders/${s.order.id}`}>{s.order.number}</Link> : s.order.number}</div>}
					{s.assigned && <div className="hk-row-sub">{t('serials.assignedOn')}: {fmtDate(s.assigned, locale)}</div>}
					{s.used && <div className="hk-row-sub">{t('serials.usedOn')}: {fmtDate(s.used, locale)}</div>}
					{s.extra.map((x, i) => <div key={i} className="hk-row-sub"><strong>{x.label}</strong>: {x.value}</div>)}
					{s.consumable && canUse && <Button variant="pri" block disabled={busy} onClick={() => void mark()}><Icon name="check" size={16} /> {t('serials.markUsed')}</Button>}
					{error && <div className="hk-error-note" role="alert">{tError(t, error)}</div>}
					{s.history.length > 0 && (
						<section>
							<h2 className="hk-counter-title">{t('serials.history')}</h2>
							{s.history.map((h, i) => (
								<div key={i} className="hk-row">
									<div className="hk-row-grow">
										<span className="hk-row-title">{h.status_text || h.type}</span>
										<span className="hk-row-sub">{fmtDate(h.date, locale)}{h.by ? ` · ${h.by}` : ''}</span>
									</div>
								</div>
							))}
						</section>
					)}
				</div>
			)}
		</Modal>
	);
}
