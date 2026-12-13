import { useEffect, useRef, useState } from 'react';
import { useT } from '../../i18n';
import { Icon } from '../../ui';
import type { IconName } from '../../ui';
import { CloseOnBack } from '../../ui/back-layers';

export type TillPick = 'refund' | 'cash' | 'tickets' | 'report' | 'close' | 'training';
type Pick = TillPick;
// `more`: on a phone held upright, this one waits behind the "more" button.
const ITEMS: { key: Pick; icon: IconName; label: string; more?: boolean }[] = [
	{ key: 'refund', icon: 'refund', label: 'pos.menu.refund' },
	{ key: 'tickets', icon: 'print', label: 'pos.menu.tickets' },
	{ key: 'cash', icon: 'cash', label: 'pos.menu.cash' },
	{ key: 'report', icon: 'report', label: 'pos.menu.report', more: true },
	{ key: 'close', icon: 'till', label: 'pos.bar.close', more: true },
];

export interface TillTraining { on: boolean; allowed: boolean; disabled: boolean }

// What the till does besides selling, one tap away in the bar and out of the way of the sale.
// In training, what would make a real record (refund, cash) is not offered.
export function TillMenu({ onPick, training }: { onPick: (p: Pick) => void; training?: TillTraining }) {
	const t = useT();
	const [open, setOpen] = useState(false);
	const box = useRef<HTMLDivElement>(null);
	const first = useRef<HTMLButtonElement>(null);
	const off = (k: Pick) => !!training?.on && (k === 'refund' || k === 'cash');

	useEffect(() => {
		if (!open) return;
		first.current?.focus();
		const away = (e: PointerEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
		const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
		document.addEventListener('pointerdown', away);
		document.addEventListener('keydown', esc);
		return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc); };
	}, [open]);

	const overflow = ITEMS.filter((it) => it.more);
	return (
		<div className="hk-pos-acts" ref={box}>
			{ITEMS.map((it) => (
				<button key={it.key} type="button" data-act={it.key} className={`hk-iconbtn hk-pos-act${it.more ? ' hk-pos-act--more' : ''}`}
					disabled={off(it.key)} onClick={() => onPick(it.key)} aria-label={t(it.label)} title={t(it.label)}>
					<Icon name={it.icon} size={22} />
				</button>
			))}
			{training?.allowed && (
				<button type="button" data-act="training" className={`hk-iconbtn hk-pos-act hk-pos-act--more hk-pos-act--training${training.on ? ' hk-on' : ''}`}
					aria-pressed={training.on} disabled={training.disabled} onClick={() => onPick('training')}
					aria-label={t('pos.training.banner')} title={training.on ? t('pos.training.stop') : t('pos.training.start')}>
					<Icon name="training" size={22} />
				</button>
			)}
			<button type="button" className="hk-iconbtn hk-pos-act-morebtn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}
				aria-label={t('pos.menu.more')} title={t('pos.menu.more')}>
				<Icon name="more" size={22} />
			</button>
			{open && <CloseOnBack onClose={() => setOpen(false)} />}
			{open && (
				<div className="hk-pos-menu-list" role="menu">
					{overflow.map((it, i) => (
						<button key={it.key} ref={i === 0 ? first : undefined} type="button" role="menuitem" className="hk-pos-menu-item"
							disabled={off(it.key)} onClick={() => { setOpen(false); onPick(it.key); }}>
							<Icon name={it.icon} size={20} /> {t(it.label)}
						</button>
					))}
					{training?.allowed && (
						<button type="button" role="menuitemcheckbox" aria-checked={training.on} className="hk-pos-menu-item hk-pos-menu-item--training" disabled={training.disabled}
							onClick={() => { setOpen(false); onPick('training'); }}>
							<Icon name="training" size={20} /> {training.on ? t('pos.training.stop') : t('pos.training.start')}
						</button>
					)}
				</div>
			)}
		</div>
	);
}
