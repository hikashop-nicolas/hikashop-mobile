import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useStores } from '../app/store-context';
import { vendorOf } from '../app/endpoints';
import { useI18n, LOCALES } from '../i18n';
import { Screen, Button, Icon, DeleteButton, StoreLogo } from '../ui';
import { hostOf } from '../app/utils';
import { appBuild } from '../app/register-sw';
import { useTheme } from '../app/theme';
import type { ThemeChoice } from '../app/theme';
import { sessionOpenOn, tillOnly, UnsentTicketsError } from '../app/pos-local';
import { tryUnpair } from '../core';
import type { Store } from '../core';
import { unpairDeps } from '../app/pos-unpair';
import { UnsentGuard } from './UnsentGuard';
import type { UnsentState } from './UnsentGuard';

export function Stores() {
	const { stores, active, setActive, remove, registry, notifyEnabled, notifySupported } = useStores();
	const { t, locale, setLocale } = useI18n();
	const { theme, setTheme } = useTheme();
	const nav = useNavigate();
	const [refused, setRefused] = useState('');
	const [guard, setGuard] = useState<UnsentState | null>(null);

	// Signed tickets still on this device go to the shop first; if they cannot, unpairing waits.
	async function unpair(s: Store) {
		try {
			await remove(s.id);
		} catch (e) {
			if (!(e instanceof UnsentTicketsError)) throw e;
			const r = await tryUnpair(await unpairDeps(s, registry));
			if (r.ok) await remove(s.id);
			else setGuard({ store: s, unsent: r.unsent, stopped: r.stopped });
		}
	}

	// A till with an open session stays on its shop until it is closed (P11).
	function open(id: string) {
		if (active && active.id !== id && sessionOpenOn(active.id)) return setRefused(t('pos.switchRefused', { name: active.name }));
		setRefused('');
		const next = stores.find((x) => x.id === id);
		void setActive(id).then(() => nav(next && tillOnly(next) ? '/pos' : '/dashboard'));
	}

	return (
		<Screen title={t('stores.title')}>
			{refused && <div className="hk-error-note" role="alert">{refused}</div>}
			{guard && (
				<UnsentGuard state={guard} registry={registry}
					onRetry={(next) => { setGuard(next); if (!next) void remove(guard.store.id); }}
					onForget={async () => { await remove(guard.store.id, { abandoned: true }); setGuard(null); }}
					onCancel={() => setGuard(null)} />
			)}
			{stores.map((s) => (
				<div key={s.id} className="hk-row">
					<StoreLogo src={s.logo} className="hk-logo-avatar"
						fallback={<div className="hk-avatar">{s.name.charAt(0).toUpperCase()}</div>} />
					<button
						type="button"
						className="hk-row-grow hk-row-btn"
						onClick={() => open(s.id)}
					>
						<span className="hk-row-title">{s.name}</span>
						<span className="hk-row-sub">{hostOf(s.baseUrl)} · {vendorOf(s) ? t('vendor.of', { name: vendorOf(s)!.name }) : s.role}</span>
					</button>
					<div className="hk-row-rt">
						{active?.id === s.id && <span className="hk-status hk-status--ok">{t('stores.active')}</span>}
						<DeleteButton size="sm" label={t('stores.remove')}
							confirmMessage={t('stores.removeConfirm', { name: s.name })}
							onConfirm={() => unpair(s)} />
					</div>
				</div>
			))}
			<Button block onClick={() => nav('/connect')}><Icon name="plus" size={18} /> {t('stores.add')}</Button>

			{vendorOf(active) && (
				<div className="hk-card hk-card--pad" style={{ marginTop: 'var(--hk-s4)' }}>
					<button type="button" className="hk-row hk-row--btn" style={{ borderBottom: 'none', padding: 0, width: '100%' }} onClick={() => nav('/vendor')}>
						<span className="hk-lead-ic"><Icon name="store" size={20} /></span>
						<div className="hk-row-grow">
							<span className="hk-row-title">{t('vendor.profile')}</span>
							<span className="hk-row-sub">{vendorOf(active)!.name}</span>
						</div>
						<Icon name="chevron" size={16} />
					</button>
					{vendorOf(active)!.earnings && (
						<button type="button" className="hk-row hk-row--btn" style={{ borderBottom: 'none', padding: 0, width: '100%', marginTop: 'var(--hk-s3)' }} onClick={() => nav('/vendor/earnings')}>
							<span className="hk-lead-ic"><Icon name="cash" size={20} /></span>
							<div className="hk-row-grow"><span className="hk-row-title">{t('vendor.earnings')}</span></div>
							<Icon name="chevron" size={16} />
						</button>
					)}
				</div>
			)}

			{notifySupported && (
				<div className="hk-card hk-card--pad" style={{ marginTop: 'var(--hk-s4)' }}>
					<button type="button" className="hk-row hk-row--btn" style={{ borderBottom: 'none', padding: 0, width: '100%' }} onClick={() => nav('/notifications')}>
						<span className="hk-lead-ic"><Icon name="bell" size={20} /></span>
						<div className="hk-row-grow">
							<span className="hk-row-title">{t('notifications.title')}</span>
							<span className="hk-row-sub">{notifyEnabled ? t('notifications.on') : t('notifications.off')}</span>
						</div>
						<Icon name="chevron" size={16} />
					</button>
				</div>
			)}

			<div className="hk-card hk-card--pad" style={{ marginTop: 'var(--hk-s4)' }}>
				<div className="hk-row" style={{ borderBottom: 'none', padding: 0 }}>
					<span className="hk-lead-ic"><Icon name="store" size={20} /></span>
					<div className="hk-row-grow">
						<span className="hk-row-title">{t('stores.language')}</span>
					</div>
					<select className="hk-select" aria-label={t('stores.language')} value={locale} onChange={(e) => setLocale(e.target.value)}>
						{/* By name rather than by tag: somebody looking for their language scans for
						    "Deutsch", not for "de-DE". */}
						{Object.entries(LOCALES)
							.sort(([, a], [, b]) => a.name.localeCompare(b.name))
							.map(([code, def]) => (
								<option key={code} value={code}>{def.name}</option>
							))}
					</select>
				</div>

				<div className="hk-row" style={{ borderBottom: 'none', padding: 'var(--hk-s3) 0 0' }}>
					<span className="hk-lead-ic"><Icon name="dashboard" size={20} /></span>
					<div className="hk-row-grow">
						<span className="hk-row-title">{t('stores.appearance')}</span>
					</div>
					<select className="hk-select" aria-label={t('stores.appearance')} value={theme} onChange={(e) => setTheme(e.target.value as ThemeChoice)}>
						<option value="auto">{t('stores.themeAuto')}</option>
						<option value="light">{t('stores.themeLight')}</option>
						<option value="dark">{t('stores.themeDark')}</option>
					</select>
				</div>

				{/* Which build is running. An installed app can go a long time without being closed,
				    so "did you get the fix?" is otherwise unanswerable. */}
				<div className="hk-row" style={{ borderBottom: 'none', padding: 'var(--hk-s3) 0 0' }}>
					<span className="hk-lead-ic"><Icon name="check" size={20} /></span>
					<div className="hk-row-grow">
						<span className="hk-row-title">{t('stores.build')}</span>
						<span className="hk-row-sub">{appBuild()}</span>
					</div>
				</div>
			</div>
		</Screen>
	);
}
