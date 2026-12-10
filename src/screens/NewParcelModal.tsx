import { useState } from 'react';
import { useStores } from '../app/store-context';
import { useT, tError } from '../i18n';
import type { ShipmentLine, NewParcelResult } from '../core';
import { parcelDraft, parcelItems, parcelRequest } from '../core';
import type { ParcelDraft } from '../core';
import { Modal, Field, Button, Icon } from '../ui';

function codeOf(e: unknown): string {
	return (e && typeof e === 'object' && typeof (e as { code?: unknown }).code === 'string') ? (e as { code: string }).code : 'generic';
}
function msgOf(e: unknown): string {
	return (e && typeof e === 'object' && typeof (e as { message?: unknown }).message === 'string') ? (e as { message: string }).message : '';
}

// Record a parcel: which of the lines still to ship go in it and how many, the carrier and its
// tracking. The shop checks the quantities and moves the order status as its settings say.
export function NewParcelModal({ orderId, remaining, onClose, onCreated }: {
	orderId: number;
	remaining: ShipmentLine[];
	onClose: () => void;
	onCreated: (res: NewParcelResult) => void;
}) {
	const { client } = useStores();
	const t = useT();
	const [draft, setDraft] = useState<ParcelDraft>(() => parcelDraft(remaining));
	const [busy, setBusy] = useState(false);
	const [err, setErr] = useState('');

	const setLine = (i: number, patch: Partial<ParcelDraft['lines'][number]>) =>
		setDraft((d) => ({ ...d, lines: d.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) }));
	const setTracking = (i: number, patch: Partial<ParcelDraft['tracking'][number]>) =>
		setDraft((d) => ({ ...d, tracking: d.tracking.map((tr, j) => (j === i ? { ...tr, ...patch } : tr)) }));

	const empty = parcelItems(draft).length === 0;

	async function save() {
		if (!client || busy || empty) return;
		setErr('');
		setBusy(true);
		try {
			onCreated(await client.createOrderShipment(orderId, parcelRequest(draft)));
		} catch (e) {
			// refused carries HikaShop's own reason: nothing left, or more than what is left.
			setErr(codeOf(e) === 'refused' ? (msgOf(e) || tError(t, 'generic')) : tError(t, codeOf(e)));
			setBusy(false);
		}
	}

	return (
		<Modal title={t('parcels.new')} onClose={onClose}
			footer={<>
				<Button onClick={onClose} disabled={busy}>{t('common.cancel')}</Button>
				<Button variant="pri" onClick={() => void save()} disabled={busy || empty}><Icon name="check" size={16} /> {busy ? t('product.saving') : t('parcels.record')}</Button>
			</>}
		>
			<div className="hk-form">
				<fieldset className="hk-parcel-lines">
					<legend className="hk-label">{t('parcels.contents')}</legend>
					{remaining.map((r, i) => {
						const l = draft.lines[i];
						return (
							<div key={r.line_id} className="hk-row" style={{ alignItems: 'center', gap: 'var(--hk-s2)' }}>
								<label className="hk-check hk-parcel-line">
									<input type="checkbox" checked={l.checked} disabled={busy} onChange={(e) => setLine(i, { checked: e.target.checked })} />
									<span>{r.name}</span>
								</label>
								<input className="hk-input" type="number" inputMode="numeric" min={1} max={r.quantity} step={1}
									style={{ width: '5em' }} value={l.quantity} disabled={busy || !l.checked}
									aria-label={t('parcels.quantityOf', { name: r.name })}
									onChange={(e) => setLine(i, { quantity: Math.max(0, Math.min(r.quantity, Number(e.target.value) || 0)) })} />
								<span className="hk-row-sub" aria-hidden="true">/ {r.quantity}</span>
							</div>
						);
					})}
				</fieldset>
				<Field label={t('parcels.carrier')}>
					<input className="hk-input" value={draft.carrier} disabled={busy} onChange={(e) => setDraft((d) => ({ ...d, carrier: e.target.value }))} />
				</Field>
				{draft.tracking.map((tr, i) => (
					<div key={i} className="hk-form-row" style={{ alignItems: 'end', gridTemplateColumns: draft.tracking.length > 1 ? '1fr 1fr auto' : '1fr 1fr' }}>
						<Field label={t('parcels.trackingNumber')}>
							<input className="hk-input" value={tr.number} disabled={busy} onChange={(e) => setTracking(i, { number: e.target.value })} />
						</Field>
						<Field label={t('parcels.trackingUrl')}>
							<input className="hk-input" type="url" inputMode="url" value={tr.url} disabled={busy} placeholder="https://" onChange={(e) => setTracking(i, { url: e.target.value })} />
						</Field>
						{draft.tracking.length > 1 && (
							<button type="button" className="hk-iconbtn" disabled={busy} aria-label={t('parcels.removeTracking')}
								onClick={() => setDraft((d) => ({ ...d, tracking: d.tracking.filter((_, j) => j !== i) }))}>
								<Icon name="trash" size={18} />
							</button>
						)}
					</div>
				))}
				<div>
					<Button size="sm" disabled={busy} onClick={() => setDraft((d) => ({ ...d, tracking: [...d.tracking, { number: '', url: '' }] }))}>
						<Icon name="plus" size={16} /> {t('parcels.addTracking')}
					</Button>
				</div>
				<Field label={t('parcels.message')}>
					<textarea className="hk-input hk-textarea" rows={2} value={draft.message} disabled={busy} onChange={(e) => setDraft((d) => ({ ...d, message: e.target.value }))} />
				</Field>
				<label className="hk-check">
					<input type="checkbox" checked={draft.notify} disabled={busy} onChange={(e) => setDraft((d) => ({ ...d, notify: e.target.checked }))} />
					<span>{t('order.notifyCustomer')}</span>
				</label>
				{err && <div className="hk-error-note" role="alert">{err}</div>}
			</div>
		</Modal>
	);
}
