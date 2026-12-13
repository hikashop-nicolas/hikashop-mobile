import { useEffect, useState } from 'react';
import { useT } from '../../i18n';
import { Button, Icon } from '../../ui';
import type { ApiClient, PosReceipt, PosTicketSummary } from '../../core';
import { codeOf, posError, useClockTime, usePosMoney } from './shared';

// This session's tickets, to print one again: the shop counts the copy and marks it as one.
export function PosTickets({ client, currency, onPrinted, onBack }: {
	client: ApiClient | null;
	currency?: string;
	onPrinted: (r: PosReceipt) => void;
	onBack: () => void;
}) {
	const t = useT();
	const clock = useClockTime();
	const money = usePosMoney(currency);
	const [list, setList] = useState<PosTicketSummary[] | null>(null);
	const [err, setErr] = useState('');
	const [busy, setBusy] = useState('');

	useEffect(() => {
		if (!client) return;
		let alive = true;
		client.getPosTickets().then((l) => { if (alive) setList(l); }, (e) => { if (alive) setErr(posError(t, codeOf(e))); });
		return () => { alive = false; };
	}, [client, t]);

	async function print(number: string) {
		if (!client) return;
		setBusy(number); setErr('');
		try { onPrinted(await client.posPrint(number)); } catch (e) { setErr(posError(t, codeOf(e))); } finally { setBusy(''); }
	}

	return (
		<div className="hk-pos-open">
			<h1 className="hk-pos-h1">{t('pos.tickets.title')}</h1>
			{err && <div className="hk-error-note" role="alert">{err}</div>}
			{!list && !err && <p className="hk-muted">{t('pos.loading')}</p>}
			{list && list.length === 0 && <p className="hk-muted">{t('pos.tickets.none')}</p>}
			{list && list.length > 0 && (
				<ul className="hk-pos-history">
					{list.map((x) => (
						<li key={x.number}>
							<span className="hk-pos-history-no"><b>{x.number}</b> <small>{x.type === 'refund' ? t('pos.print.refund') : t('pos.print.sale')} · {clock(Math.floor(x.created / 1000))}</small></span>
							<span>{money(x.total)}</span>
							<Button size="sm" disabled={!!busy} onClick={() => void print(x.number)} aria-label={t('pos.tickets.printOne', { number: x.number })}>
								<Icon name="print" size={16} /> {busy === x.number ? t('pos.print.sending') : t('pos.tickets.print')}
							</Button>
						</li>
					))}
				</ul>
			)}
			<div className="hk-pos-actions">
				<Button onClick={onBack}><Icon name="back" size={18} /> {t('pos.close.back')}</Button>
			</div>
		</div>
	);
}
