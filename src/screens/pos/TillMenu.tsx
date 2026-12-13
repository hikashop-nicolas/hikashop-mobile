import { useEffect, useRef, useState } from 'react';
import { useT } from '../../i18n';
import { Icon } from '../../ui';
import { CloseOnBack } from '../../ui/back-layers';
import type { IconName } from '../../ui';

export type TillPick = 'refund' | 'cash' | 'tickets' | 'report' | 'close' | 'training';
type Pick = TillPick;
const ITEMS: { key: Pick; icon: IconName; label: string }[] = [
	{ key: 'refund', icon: 'refund', label: 'pos.menu.refund' },
	{ key: 'cash', icon: 'cash', label: 'pos.menu.cash' },
	{ key: 'tickets', icon: 'print', label: 'pos.menu.tickets' },
	{ key: 'report', icon: 'report', label: 'pos.menu.report' },
	{ key: 'close', icon: 'till', label: 'pos.bar.close' },
];

export interface TillTraining { on: boolean; allowed: boolean; disabled: boolean }

// What the till does besides selling, one tap away from the bar and out of the way of the sale.
// In training, what would make a real record (refund, cash) is not offered.
export function TillMenu({ onPick, training }: { onPick: (p: Pick) => void; training?: TillTraining }) {
	const t = useT();
	const [open, setOpen] = useState(false);
	const box = useRef<HTMLDivElement>(null);
	const first = useRef<HTMLButtonElement>(null);

	useEffect(() => {
		if (!open) return;
		first.current?.focus();
		const away = (e: PointerEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
		const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
		document.addEventListener('pointerdown', away);
		document.addEventListener('keydown', esc);
		return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc); };
	}, [open]);

	return (
		<div className="hk-pos-menu" ref={box}>
			<button type="button" className="hk-btn hk-btn--sm hk-pos-menu-btn" aria-label={t('pos.menu.title')} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
				<Icon name="menu" size={18} /> <span>{t('pos.menu.title')}</span>
			</button>
			{open && <CloseOnBack onClose={() => setOpen(false)} />}
			{open && (
				<div className="hk-pos-menu-list" role="menu">
					{ITEMS.map((it, i) => (
						<button key={it.key} ref={i === 0 ? first : undefined} type="button" role="menuitem" className="hk-pos-menu-item"
							disabled={!!training?.on && (it.key === 'refund' || it.key === 'cash')}
							onClick={() => { setOpen(false); onPick(it.key); }}>
							<Icon name={it.icon} size={20} /> {t(it.label)}
						</button>
					))}
					{training?.allowed && (
						<button type="button" role="menuitemcheckbox" aria-checked={training.on} className="hk-pos-menu-item hk-pos-menu-item--training" disabled={training.disabled}
							onClick={() => { setOpen(false); onPick('training'); }}>
							<Icon name="report" size={20} /> {training.on ? t('pos.training.stop') : t('pos.training.start')}
						</button>
					)}
				</div>
			)}
		</div>
	);
}
