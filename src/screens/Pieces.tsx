import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useStores } from '../app/store-context';
import { useCached } from '../app/use-cached';
import { useT, tError } from '../i18n';
import { ApiError } from '../core';
import type { Piece, PieceState, ProductDetail } from '../core';
import { Screen, Button, Spinner, Icon, Field, Modal, LoadMore } from '../ui';

const PAGE = 100;
const STATES: PieceState[] = ['service', 'repair', 'retired'];
const TONE = { service: 'ok', repair: 'warn', retired: 'neutral' } as const;

// The numbered pieces of a product: which ones there are, their state, adding some. Labels are
// printed from the site.
export function Pieces() {
	const { id } = useParams();
	const nav = useNavigate();
	const { client, active, cache } = useStores();
	const t = useT();
	const storeId = active?.id ?? '';
	const productId = Number(id);
	const canManage = active?.permissions?.booking_pieces?.manage !== false;
	const [items, setItems] = useState<Piece[] | null>(null);
	const [total, setTotal] = useState(0);
	const [more, setMore] = useState(false);
	const [error, setError] = useState('');
	const [moreError, setMoreError] = useState('');
	const [warning, setWarning] = useState('');
	const [editing, setEditing] = useState<Piece | null>(null);
	const [adding, setAdding] = useState(false);

	const { data: product } = useCached<ProductDetail>({
		enabled: !!client && !!active && !!id,
		read: () => cache.getProduct(storeId, productId),
		fetch: () => client!.getProduct(productId),
		write: async (p) => { await cache.putProduct(storeId, productId, p); },
		deps: [storeId, productId],
	});

	const load = useCallback(async (start = 0) => {
		if (!client) return;
		setMore(start > 0);
		try {
			const r = await client.getPieces({ product_id: productId, start, limit: PAGE });
			setItems((old) => (start > 0 && old ? [...old, ...r.items] : r.items));
			setTotal(r.total);
			setError('');
			setMoreError('');
		} catch (e) {
			const code = e instanceof ApiError ? e.code : 'generic';
			if (start > 0) setMoreError(code); else setError(code);
		} finally {
			setMore(false);
		}
	}, [client, productId]);
	useEffect(() => { void load(); }, [load]);

	// The coming days with more bookings than pieces left.
	function warn(days: string[]) {
		setWarning(days.length ? t('pieces.oversold', { name: product?.name ?? '', days: days.slice(0, 10).join(', ') + (days.length > 10 ? '…' : '') }) : '');
	}

	return (
		<Screen
			title={t('pieces.title')}
			left={<button className="hk-iconbtn" onClick={() => nav(`/products/${productId}`)} aria-label={t('common.back')}><Icon name="back" size={24} /></button>}
			right={canManage ? <Button variant="pri" size="sm" onClick={() => setAdding(true)} data-hk-new><Icon name="plus" size={16} /> {t('pieces.add')}</Button> : undefined}
		>
			{warning && <div className="hk-counter-note hk-counter-note--warning" role="status">{warning}</div>}
			{error && <div className="hk-error-note">{tError(t, error)}</div>}
			{!items ? (!error && <div className="hk-center-col"><Spinner /></div>) : items.length === 0 ? (
				<div className="hk-empty">{t('pieces.none')}</div>
			) : (
				<div>
					{items.map((p) => {
						const body = (
							<>
								<div className="hk-row-grow">
									<span className="hk-row-title">{p.code}</span>
									<span className="hk-row-sub">{p.name} · {t(p.out ? 'counter.out' : 'counter.in')}{p.out && p.order_number ? ` (${p.order_number})` : ''}{p.note ? ` · ${p.note}` : ''}</span>
								</div>
								<span className={`hk-status hk-status--${TONE[p.state]}`}>{t(`pieces.${p.state}`)}</span>
							</>
						);
						return canManage
							? <button key={p.piece_id} type="button" className="hk-row hk-row--btn" onClick={() => setEditing(p)}>{body}</button>
							: <div key={p.piece_id} className="hk-row">{body}</div>;
					})}
					<LoadMore shown={items.length} total={total} hasMore={items.length < total} loading={more} error={moreError} onLoad={() => void load(items.length)} />
				</div>
			)}
			{editing && (
				<PieceModal piece={editing} onClose={() => setEditing(null)} onSaved={(p, days) => {
					setItems((old) => (old ?? []).map((x) => (x.piece_id === p.piece_id ? { ...x, ...p } : x)));
					setEditing(null);
					warn(days);
				}} />
			)}
			{adding && product && (
				<AddModal productId={productId} variants={(product?.variants ?? []).map((v) => ({ id: v.id, name: v.values.map((x) => x.value).join(' ') || v.code }))}
					onClose={() => setAdding(false)} onFailed={() => void load()} onAdded={(days) => { setAdding(false); warn(days); void load(); }} />
			)}
		</Screen>
	);
}

function messageOf(t: ReturnType<typeof useT>, e: unknown): string {
	if (e instanceof ApiError && e.status === 400) return e.message;
	return tError(t, e instanceof ApiError ? e.code : 'generic');
}

function PieceModal({ piece, onClose, onSaved }: { piece: Piece; onClose: () => void; onSaved: (p: Piece, oversold: string[]) => void }) {
	const { client } = useStores();
	const t = useT();
	const [state, setState] = useState<PieceState>(piece.state);
	const [note, setNote] = useState(piece.note);
	const [busy, setBusy] = useState(false);
	const [err, setErr] = useState('');
	async function save() {
		if (!client || busy) return;
		setBusy(true);
		setErr('');
		try {
			const r = await client.savePiece(piece.piece_id, { state, note });
			onSaved(r.piece, r.oversold);
		} catch (e) {
			setErr(messageOf(t, e));
			setBusy(false);
		}
	}
	return (
		<Modal title={piece.code} onClose={onClose}>
			<div className="hk-form">
				<div className="hk-row-sub">{piece.name}</div>
				<Field label={t('pieces.state')}>
					<select className="hk-select" value={state} onChange={(e) => setState(e.target.value as PieceState)}>
						{STATES.map((s) => <option key={s} value={s}>{t(`pieces.${s}`)}</option>)}
					</select>
				</Field>
				<Field label={t('pieces.note')}><input className="hk-input" maxLength={255} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
				{err && <div className="hk-error-note">{err}</div>}
				<Button variant="pri" block disabled={busy} onClick={() => void save()}><Icon name="save" size={16} /> {t('common.save')}</Button>
			</div>
		</Modal>
	);
}

function AddModal({ productId, variants, onClose, onAdded, onFailed }: { productId: number; variants: { id: number; name: string }[]; onClose: () => void; onAdded: (oversold: string[]) => void; onFailed: () => void }) {
	const { client } = useStores();
	const t = useT();
	const [count, setCount] = useState('1');
	const [variant, setVariant] = useState(String(variants[0]?.id ?? 0));
	// Left empty, the shop's own start is used.
	const [prefix, setPrefix] = useState('');
	const [busy, setBusy] = useState(false);
	const [err, setErr] = useState('');
	async function add() {
		if (!client || busy) return;
		setBusy(true);
		setErr('');
		try {
			const r = await client.addPieces({ product_id: productId, variant_id: Number(variant), count: Math.max(1, parseInt(count, 10) || 1), ...(prefix.trim() ? { prefix: prefix.trim() } : {}) });
			onAdded(r.oversold);
		} catch (e) {
			setErr(messageOf(t, e));
			setBusy(false);
			// The answer may be lost and the pieces made: the list says.
			onFailed();
		}
	}
	return (
		<Modal title={t('pieces.add')} onClose={onClose}>
			<div className="hk-form">
				<Field label={t('counter.quantity')}><input className="hk-input" type="number" inputMode="numeric" min={1} max={500} value={count} onChange={(e) => setCount(e.target.value)} /></Field>
				{variants.length > 0 && (
					<Field label={t('pieces.variant')}>
						<select className="hk-select" value={variant} onChange={(e) => setVariant(e.target.value)}>
							{variants.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
							<option value="0">-</option>
						</select>
					</Field>
				)}
				<Field label={t('pieces.prefix')}><input className="hk-input" maxLength={40} value={prefix} onChange={(e) => setPrefix(e.target.value)} /></Field>
				{err && <div className="hk-error-note">{err}</div>}
				<Button variant="pri" block disabled={busy} onClick={() => void add()}><Icon name="plus" size={16} /> {t('common.add')}</Button>
			</div>
		</Modal>
	);
}
