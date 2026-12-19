import { useEffect, useRef, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useStores } from '../app/store-context';
import { allowed } from '../app/endpoints';
import { useCached } from '../app/use-cached';
import { useT, tError } from '../i18n';
import type { ProductDetail, ProductMeta, ProductField, ProductImage, ProductFile, FieldFile } from '../core';
import { WRITABLE_FIELD_TYPES } from '../core';
import { Screen, Spinner, Icon, Field, CustomFieldInput, Button } from '../ui';
import { ProductMediaSection } from './ProductMediaSection';
import { useUnsavedChanges, useConfirmLeave } from '../app/unsaved';

type Form = { code: string; quantity: string; price: string; currency_id: number; published: boolean };

// Edit one variant. Like the product editor but scoped to a variant: the option
// values it represents, code, stock, price, published, images and custom fields.
// No SEO and no brand / category (those belong to the parent product).
export function VariantEdit() {
	const { id, vid } = useParams();
	const nav = useNavigate();
	const { client, active, cache } = useStores();
	const t = useT();
	const storeId = active?.id ?? '';
	const productId = Number(id);
	const variantId = Number(vid);

	const { data: variant, loading, error } = useCached<ProductDetail>({
		enabled: !!client && !!active && !!vid,
		read: () => cache.getProduct(storeId, variantId),
		fetch: () => client!.getProduct(variantId),
		write: async (p) => { await cache.putProduct(storeId, variantId, p); },
		deps: [storeId, variantId],
	});
	const { data: parent } = useCached<ProductDetail>({
		enabled: !!client && !!active,
		read: () => cache.getProduct(storeId, productId),
		fetch: () => client!.getProduct(productId),
		write: async (p) => { await cache.putProduct(storeId, productId, p); },
		deps: [storeId, productId],
	});
	const { data: meta } = useCached<ProductMeta>({
		enabled: !!client && !!active,
		read: () => cache.getProductMeta(storeId),
		fetch: () => client!.getProductMeta(),
		write: async (m) => { await cache.putProductMeta(storeId, m); },
		deps: [storeId],
	});

	const [form, setForm] = useState<Form | null>(null);
	const [values, setValues] = useState<Record<number, number>>({});
	const [custom, setCustom] = useState<Record<string, string>>({});
	const [customFiles, setCustomFiles] = useState<Record<string, FieldFile[]>>({});
	const [media, setMedia] = useState<{ images: ProductImage[]; files: ProductFile[] } | null>(null);
	// See ProductEdit: keyed on the variant the form holds, so switching variant reloads it.
	const [source, setSource] = useState<ProductDetail | null>(null);
	const dirtyRef = useRef(false);
	const [loadedAs, setLoadedAs] = useState('');
	useEffect(() => {
		if (variant && parent && variant !== source && !(source && source.id === variant.id && dirtyRef.current)) {
			setSource(variant);
			setLoadedAs('');
			const p0 = variant.prices[0];
			setForm({ code: variant.code, quantity: variant.quantity >= 0 ? String(variant.quantity) : '', price: p0 ? String(p0.value) : '', currency_id: p0?.currency_id ?? 1, published: variant.published });
			const vids = variant.value_ids ?? [];
			const byOption: Record<number, number> = {};
			for (const o of parent.characteristics) byOption[o.id] = o.values.find((x) => vids.includes(x.id))?.id ?? 0;
			setValues(byOption);
			setMedia({ images: variant.images, files: variant.files });
			const cf: Record<string, string> = {};
			for (const [k, v] of Object.entries(variant.custom_fields ?? {})) cf[k] = v ?? '';
			setCustom(cf);
			setCustomFiles(variant.custom_field_files ?? {});
		}
	}, [variant, parent, source]);
	// What the form held when it was filled, so that only what changed is sent and leaving can ask.
	const signature = JSON.stringify([form, values, custom]);
	useEffect(() => { if (form && loadedAs === '') setLoadedAs(signature); }, [form, loadedAs, signature]);
	const dirty = loadedAs !== '' && signature !== loadedAs;
	dirtyRef.current = dirty;
	useUnsavedChanges(dirty);
	const confirmLeave = useConfirmLeave();

	const [busy, setBusy] = useState(false);
	const [saveErr, setSaveErr] = useState('');
	const fields: ProductField[] = meta?.product_fields ?? [];
	const isWritable = (f: ProductField) => WRITABLE_FIELD_TYPES.includes(f.type);
	function setCustomFieldFiles(namekey: string, next: FieldFile[]) {
		setCustomFiles((cf) => ({ ...cf, [namekey]: next }));
		setCustom((c) => ({ ...c, [namekey]: next.map((f) => f.path).join('|') }));
	}

	function writableCustom(): Record<string, string> {
		const out: Record<string, string> = {};
		for (const f of fields) if (isWritable(f) && f.namekey in custom) out[f.namekey] = custom[f.namekey] ?? '';
		return out;
	}

	async function save() {
		if (!client || !form || busy) return;
		setSaveErr(''); setBusy(true);
		try {
			const [form0, values0, custom0] = JSON.parse(loadedAs || '[null,{},{}]') as [Form | null, Record<number, number>, Record<string, string>];
			const body: Record<string, unknown> = {};
			if (form.code !== form0?.code) body.code = form.code;
			// The stock above all: a sale may have changed it since.
			if (form.quantity !== form0?.quantity) body.quantity = form.quantity.trim() === '' ? -1 : Number(form.quantity) || 0;
			if (form.published !== form0?.published) body.published = form.published;
			if (form.price !== form0?.price || form.currency_id !== form0?.currency_id) {
				body.price = form.price.trim() === '' ? null : Number(form.price);
				body.currency_id = form.currency_id;
			}
			if (JSON.stringify(values) !== JSON.stringify(values0)) body.value_ids = Object.values(values).filter((v) => v > 0);
			if (JSON.stringify(custom) !== JSON.stringify(custom0)) body.custom_fields = writableCustom();
			if (!Object.keys(body).length) { nav(`/products/${id}/variants`); return; }
			const updated = await client.updateVariant(productId, variantId, body);
			await cache.putProduct(storeId, variantId, updated);
			nav(`/products/${id}/variants`);
		} catch (e) {
			const code = (e && typeof e === 'object' && typeof (e as { code?: unknown }).code === 'string') ? (e as { code: string }).code : 'generic';
			setSaveErr(tError(t, code));
		} finally { setBusy(false); }
	}

	const set = (patch: Partial<Form>) => setForm((f) => (f ? { ...f, ...patch } : f));

	return (
		<Screen
			title={t('product.editVariant')}
			left={<button className="hk-iconbtn" onClick={() => confirmLeave(() => nav(`/products/${id}/variants`))} aria-label={t('common.back')}><Icon name="back" size={24} /></button>}
			right={form ? <Button variant="pri" size="sm" disabled={busy} onClick={() => void save()}><Icon name="save" size={16} /> {busy ? t('product.saving') : t('common.save')}</Button> : undefined}
		>
			{loading || !form || !parent ? (
				<div className="hk-center-col"><Spinner /></div>
			) : error ? (
				<div className="hk-error-note">{tError(t, error)}</div>
			) : (
				<div className="hk-bento">
					<div className="hk-card hk-card--pad hk-form">
						<span className="hk-muted">{t('product.options')}</span>
						{parent.characteristics.length === 0 ? (
							<div className="hk-muted">{t('product.noOptions')}</div>
						) : parent.characteristics.map((o) => (
							<Field key={o.id} label={o.name}>
								<select className="hk-select" value={values[o.id] ?? 0} onChange={(e) => setValues((m) => ({ ...m, [o.id]: Number(e.target.value) }))}>
									<option value={0}>—</option>
									{o.values.map((v) => <option key={v.id} value={v.id}>{v.value}</option>)}
								</select>
							</Field>
						))}
					</div>

					<div className="hk-card hk-card--pad hk-form">
						<span className="hk-muted">{t('product.details')}</span>
						<Field label={t('product.sku')}><input className="hk-input hk-input-mono" value={form.code} onChange={(e) => set({ code: e.target.value })} /></Field>
						<div className="hk-form-row">
							<Field label={t('product.stock')}><input className="hk-input" type="number" inputMode="numeric" value={form.quantity} placeholder={t('product.unlimited')} onChange={(e) => set({ quantity: e.target.value })} /></Field>
							<label className="hk-check"><input type="checkbox" checked={form.published} onChange={(e) => set({ published: e.target.checked })} /><span>{t('product.publishedLabel')}</span></label>
						</div>
						<div className="hk-form-row">
							<Field label={t('product.price')}><input className="hk-input" type="number" inputMode="decimal" value={form.price} onChange={(e) => set({ price: e.target.value })} /></Field>
							<Field label={t('product.currency')}>
								<select className="hk-select" value={form.currency_id} onChange={(e) => set({ currency_id: Number(e.target.value) })}>
									{(meta?.currencies ?? []).map((c) => <option key={c.id} value={c.id}>{c.code}</option>)}
								</select>
							</Field>
						</div>
					</div>

					{media && (
						<ProductMediaSection productId={variantId} images={media.images} files={media.files}
							onChange={(images, files) => setMedia({ images, files })} />
					)}

					{fields.length > 0 && (
						<div className="hk-card hk-card--pad hk-form">
							<span className="hk-muted">{t('product.customFields')}</span>
							{fields.map((f) => (
								<CustomFieldInput key={f.namekey} field={f} value={custom[f.namekey] ?? ''} files={customFiles[f.namekey] ?? []}
									readOnlyLabel={t('product.fieldReadOnly')}
									onChange={(v) => setCustom((c) => ({ ...c, [f.namekey]: v }))}
									onUpload={allowed(active, 'fields.file.upload') ? (data, name) => client!.uploadFieldFile('product', f.namekey, { data, name }) : undefined}
									onFiles={(next) => setCustomFieldFiles(f.namekey, next)} />
							))}
						</div>
					)}

					{saveErr && <div className="hk-error-note">{saveErr}</div>}
				</div>
			)}
		</Screen>
	);
}
