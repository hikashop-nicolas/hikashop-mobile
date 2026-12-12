import { useState } from 'react';
import { useT } from '../i18n';
import { Button, Icon } from '../ui';
import { journalAbandon, tryUnpair, unsentCount, unsentExport } from '../core';
import type { Store, StoreRegistry, UnsentTickets } from '../core';
import { unpairDeps, downloadText } from '../app/pos-unpair';

export interface UnsentState {
	store: Store;
	unsent: UnsentTickets;
	stopped?: string;
}

// Shown when unpairing a shop would lose signed tickets: send them, keep a copy, or give them up on
// purpose, journalled by the shop when it can be reached.
export function UnsentGuard({ state, registry, onRetry, onForget, onCancel }: {
	state: UnsentState;
	registry: StoreRegistry;
	onRetry: (next: UnsentState | null) => void;
	onForget: () => Promise<void>;
	onCancel: () => void;
}) {
	const t = useT();
	const [busy, setBusy] = useState(false);
	const [saved, setSaved] = useState(false);
	const [sure, setSure] = useState(false);
	const [note, setNote] = useState('');
	const count = unsentCount(state.unsent);
	const fileName = `hikashop-pos-unsent-${new Date().toISOString().slice(0, 10)}.json`;

	function save() {
		downloadText(fileName, unsentExport(state.unsent, state.store));
		setSaved(true);
	}

	async function retry() {
		setBusy(true);
		setNote('');
		try {
			const r = await tryUnpair(await unpairDeps(state.store, registry));
			onRetry(r.ok ? null : { store: state.store, unsent: r.unsent, stopped: r.stopped });
		} finally {
			setBusy(false);
		}
	}

	async function forget() {
		setBusy(true);
		try {
			const journalled = await journalAbandon(await unpairDeps(state.store, registry), state.unsent, 'unpair');
			// Out of reach: the file is the only trace left, so it is never skipped.
			if (!journalled && !saved) save();
			await onForget();
		} catch {
			setNote(t('stores.unsent.failed'));
			setBusy(false);
		}
	}

	return (
		<div className="hk-card hk-card--pad hk-unsent" role="alertdialog" aria-labelledby="hk-unsent-title" aria-describedby="hk-unsent-text">
			<h2 id="hk-unsent-title" className="hk-unsent-title">{t('stores.unsent.title')}</h2>
			<p id="hk-unsent-text">{t('stores.unsent.text', { count, name: state.store.name })}</p>
			{state.stopped && <p className="hk-muted">{t('stores.unsent.unreachable')}</p>}
			<div className="hk-unsent-actions">
				<Button variant="pri" onClick={() => void retry()} disabled={busy}><Icon name="upload" size={18} /> {t('stores.unsent.retry')}</Button>
				<Button onClick={save} disabled={busy}><Icon name="save" size={18} /> {saved ? t('stores.unsent.saved') : t('stores.unsent.save')}</Button>
			</div>
			<div className="hk-error-note">
				<label className="hk-check"><input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} /> <span>{t('stores.unsent.understand', { count })}</span></label>
				<Button variant="danger" size="sm" disabled={!sure || busy} onClick={() => void forget()}>{t('stores.unsent.forget')}</Button>
			</div>
			{note && <div className="hk-error-note" role="alert">{note}</div>}
			<Button size="sm" onClick={onCancel} disabled={busy}>{t('common.cancel')}</Button>
		</div>
	);
}
