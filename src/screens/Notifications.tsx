import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useStores } from '../app/store-context';
import { useT } from '../i18n';
import { clampThreshold } from '../core';
import type { PushKind } from '../core';
import { Screen, Field, Button, Icon } from '../ui';
import { playChime, primeAudio } from '../app/chime';
import { needsHomeScreen, webPushSupported } from '../app/web-push';
import { backgroundAlertsSupported, monitorOn, setMonitor } from '../app/background-alerts';

// Alerting preferences: which events raise a notification, the low-stock threshold and the
// sound. Permission is requested here too, since that is what actually enables delivery.
export function Notifications() {
	const nav = useNavigate();
	const t = useT();
	const {
		notifyEnabled, notifySupported, enableNotifications, disableNotifications,
		notifySettings: s, setNotifySettings, active, client,
	} = useStores();
	const homeScreen = needsHomeScreen();
	const background = webPushSupported() && !!active?.capabilities?.push;
	const android = backgroundAlertsSupported();
	const [monitor, setMonitorState] = useState(false);
	const [monitorFailed, setMonitorFailed] = useState(false);
	// the notification's Stop button turns it off too: read it again when the app comes back
	useEffect(() => {
		if (!android) return;
		const read = () => { void monitorOn().then(setMonitorState); };
		read();
		document.addEventListener('visibilitychange', read);
		return () => document.removeEventListener('visibilitychange', read);
	}, [android]);
	async function toggleMonitor(on: boolean) {
		const now = await setMonitor(on);
		setMonitorState(now);
		setMonitorFailed(on && !now);
	}
	// what the shop's add-ons can notify: by Web Push, or from the inbox the app reads while open
	const [kinds, setKinds] = useState<PushKind[]>([]);
	useEffect(() => {
		if (!client) { setKinds([]); return; }
		let live = true;
		client.getPushKey()
			.then((k) => { if (live) setKinds(background || k.inbox ? k.kinds ?? [] : []); })
			.catch(() => { if (live) setKinds([]); });
		return () => { live = false; };
	}, [background, client]);

	async function togglePermission() {
		if (notifyEnabled) { disableNotifications(); return; }
		// Enabling happens inside a tap, which is also the only moment browsers let us unlock audio.
		await primeAudio();
		await enableNotifications();
	}

	return (
		<Screen
			title={t('notifications.title')}
			left={<button className="hk-iconbtn" onClick={() => nav(-1)} aria-label={t('common.back')}><Icon name="back" size={24} /></button>}
		>
			<div className="hk-card hk-card--pad hk-form">
				<div className="hk-row">
					<div className="hk-row-grow">
						<span className="hk-row-title">{t('notifications.enable')}</span>
						<span className="hk-row-sub">
							{homeScreen
								? t('notifications.homeScreen')
								: !notifySupported
								? t('notifications.unsupported')
								: notifyEnabled ? t('notifications.on') : t('notifications.off')}
						</span>
					</div>
					<Button variant={notifyEnabled ? 'default' : 'pri'} size="sm" disabled={!notifySupported} onClick={() => void togglePermission()}><Icon name="bell" size={15} /> 
						{notifyEnabled ? t('notifications.turnOff') : t('notifications.turnOn')}
					</Button>
				</div>
			</div>

			<div className="hk-card hk-card--pad hk-form">
				<div className="hk-card-head"><span className="hk-muted hk-row-grow">{t('notifications.alertMe')}</span></div>

				<label className="hk-check">
					<input type="checkbox" checked={s.newOrders} onChange={(e) => setNotifySettings({ ...s, newOrders: e.target.checked })} />
					<span>{t('notifications.newOrders')}</span>
				</label>

				<label className="hk-check">
					<input type="checkbox" checked={s.lowStock} onChange={(e) => setNotifySettings({ ...s, lowStock: e.target.checked })} />
					<span>{t('notifications.lowStock')}</span>
				</label>

				{s.lowStock && (
					<Field label={t('notifications.threshold')} hint={t('notifications.thresholdHint')}>
						<input className="hk-input" type="number" inputMode="numeric" min="0" max="999"
							value={String(s.lowStockThreshold)}
							onChange={(e) => setNotifySettings({ ...s, lowStockThreshold: clampThreshold(Number(e.target.value)) })} />
					</Field>
				)}

				{kinds.map((k) => (
					<label className="hk-check hk-check--hint" key={k.key}>
						<input type="checkbox" checked={!!s.kinds[k.key]}
							onChange={(e) => {
								const next = { ...s.kinds };
								if (e.target.checked) next[k.key] = true; else delete next[k.key];
								setNotifySettings({ ...s, kinds: next });
							}} />
						<span>{k.label || k.key}{k.description && <span className="hk-check-hint">{k.description}</span>}</span>
					</label>
				))}
			</div>

			<div className="hk-card hk-card--pad hk-form">
				<div className="hk-card-head"><span className="hk-muted hk-row-grow">{t('notifications.sound')}</span></div>
				<label className="hk-check">
					<input type="checkbox" checked={s.sound} onChange={(e) => { setNotifySettings({ ...s, sound: e.target.checked }); if (e.target.checked) void playChime(); }} />
					<span>{t('notifications.playSound')}</span>
				</label>
				{/* alignSelf keeps it button-sized: hk-form is a column flex, which stretches children. */}
				<Button size="sm" style={{ alignSelf: 'flex-start' }} onClick={() => void playChime()}><Icon name="play" size={15} /> {t('notifications.testSound')}</Button>
				<span className="hk-row-sub">{t(android ? 'notifications.androidBackground' : background ? 'notifications.background' : 'notifications.foregroundOnly')}</span>
			</div>

			{android && notifyEnabled && (
				<div className="hk-card hk-card--pad hk-form">
					<label className="hk-check hk-check--hint">
						<input type="checkbox" checked={monitor} onChange={(e) => void toggleMonitor(e.target.checked)} />
						<span>{t('notifications.monitor')}<span className="hk-check-hint">{t('notifications.monitorHint')}</span></span>
					</label>
					{monitorFailed && <span className="hk-row-sub" role="alert">{t('notifications.monitorFailed')}</span>}
				</div>
			)}
		</Screen>
	);
}
