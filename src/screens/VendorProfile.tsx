import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useStores } from '../app/store-context';
import { vendorOf } from '../app/endpoints';
import { useUnsavedChanges } from '../app/unsaved';
import { useT, tError } from '../i18n';
import type { VendorProfile as Profile } from '../core';
import { Screen, Field, Button, Icon, Spinner, RichText } from '../ui';

const codeOf = (e: unknown) => (e as { code?: string })?.code ?? 'generic';

// A vendor's device: the vendor's own name, description and terms, as on its account page.
export function VendorProfile() {
	const nav = useNavigate();
	const t = useT();
	const { client, active } = useStores();
	const vendor = vendorOf(active);
	const canEdit = !!vendor?.profile;
	const [profile, setProfile] = useState<Profile | null>(null);
	const [name, setName] = useState('');
	const [description, setDescription] = useState('');
	const [terms, setTerms] = useState('');
	const [error, setError] = useState('');
	const [busy, setBusy] = useState(false);
	const [saved, setSaved] = useState(false);

	useEffect(() => {
		if (!client) return;
		let alive = true;
		client.getVendorProfile()
			.then((p) => { if (!alive) return; setProfile(p); setName(p.name); setDescription(p.description); setTerms(p.terms); })
			.catch((e) => { if (alive) setError(tError(t, codeOf(e))); });
		return () => { alive = false; };
	}, [client, t]);

	const dirty = !!profile && (name !== profile.name || description !== profile.description || terms !== profile.terms);
	useUnsavedChanges(canEdit && dirty);

	async function save() {
		if (!client || !profile || busy) return;
		if (!name.trim()) { setError(t('vendor.nameRequired')); return; }
		const patch: Record<string, string> = {};
		if (name !== profile.name) patch.name = name.trim();
		if (description !== profile.description) patch.description = description;
		if (terms !== profile.terms) patch.terms = terms;
		setBusy(true);
		setError('');
		try {
			const p = await client.saveVendorProfile(patch);
			setProfile(p); setName(p.name); setDescription(p.description); setTerms(p.terms);
			setSaved(true);
		} catch (e) {
			setError(tError(t, codeOf(e)));
		} finally {
			setBusy(false);
		}
	}

	return (
		<Screen
			title={t('vendor.profile')}
			left={<button className="hk-iconbtn" onClick={() => nav(-1)} aria-label={t('common.back')}><Icon name="back" size={24} /></button>}
			right={canEdit && profile ? (
				<Button variant="pri" size="sm" disabled={busy || !dirty} onClick={() => void save()}>
					<Icon name="save" size={16} /> {busy ? t('product.saving') : saved && !dirty ? t('product.saved') : t('common.save')}
				</Button>
			) : undefined}
		>
			{!profile && !error ? <Spinner /> : null}
			{error && <div className="hk-error-note" role="alert">{error}</div>}
			{profile && (
				<div className="hk-card hk-card--pad hk-form">
					{canEdit ? (
						<>
							<Field label={t('vendor.name')}><input className="hk-input" value={name} onChange={(e) => { setName(e.target.value); setSaved(false); }} /></Field>
							<Field label={t('vendor.description')}><RichText label={t('vendor.description')} value={description} onChange={(v) => { setDescription(v); setSaved(false); }} /></Field>
							<Field label={t('vendor.terms')}><RichText label={t('vendor.terms')} value={terms} onChange={(v) => { setTerms(v); setSaved(false); }} /></Field>
						</>
					) : (
						<>
							<Field label={t('vendor.name')}><span>{profile.name}</span></Field>
							<p className="hk-muted">{t('vendor.readOnly')}</p>
						</>
					)}
					<Field label={t('vendor.email')}><span>{profile.email}</span></Field>
					{!profile.published && <span className="hk-status hk-status--warn">{t('vendor.unpublished')}</span>}
				</div>
			)}
		</Screen>
	);
}
