import { useEffect, useState } from 'react';
import { useStores } from '../../app/store-context';
import { useT } from '../../i18n';
import { Button, Field, Icon, Spinner } from '../../ui';
import { fromUnits } from '../../core';
import type { PosOperator, PosRegister, PosSession } from '../../core';
import { CashCounter } from './CashCounter';
import type { CashCount } from './CashCounter';
import { codeOf, posError, useClockTime, usePosMoney } from './shared';

// Opening a till: which register, who is selling (their PIN), and the float counted in the drawer.
export function PosOpen({ currency, decimals, increment, onOpened, onKeyMissing }: {
	currency?: string;
	onKeyMissing?: () => Promise<void>;
	decimals: number;
	increment: number;
	onOpened: (s: PosSession) => void;
}) {
	const { client } = useStores();
	const t = useT();
	const clock = useClockTime();
	const money = usePosMoney(currency);
	const [registers, setRegisters] = useState<PosRegister[] | null>(null);
	const [operators, setOperators] = useState<PosOperator[]>([]);
	const [register, setRegister] = useState<number>(0);
	const [operator, setOperator] = useState<number>(0);
	const [pin, setPin] = useState('');
	const [float, setFloat] = useState<CashCount>({ units: 0 });
	const [busy, setBusy] = useState(false);
	const [err, setErr] = useState('');

	useEffect(() => {
		if (!client) return;
		let alive = true;
		void Promise.all([client.getPosRegisters(), client.getPosOperators()]).then(([r, o]) => {
			if (!alive) return;
			setRegisters(r);
			setOperators(o);
			// The obvious choice is made for the operator: the only free register.
			const free = r.filter((x) => !x.open_session || x.open_session.this_device);
			if (free.length === 1) setRegister(free[0].id);
			if (o.filter((x) => !x.locked).length === 1) setOperator(o.find((x) => !x.locked)!.id);
		}).catch((e) => { if (alive) { setRegisters([]); setErr(posError(t, codeOf(e))); } });
		return () => { alive = false; };
	}, [client, t]);

	async function open() {
		if (!client || busy) return;
		setErr('');
		setBusy(true);
		const body = () => ({
			register_id: register,
			operator_id: operator,
			pin,
			opening_float: fromUnits(float.units),
			device_time: Date.now(),
			...(float.denominations?.length ? { denominations: float.denominations } : {}),
		});
		try {
			let s: PosSession;
			try {
				s = await client.openPosSession(body());
			} catch (e) {
				// The shop has no key for this till: send it, then open.
				if (codeOf(e) !== 'device_key_missing' || !onKeyMissing) throw e;
				await onKeyMissing();
				s = await client.openPosSession(body());
			}
			onOpened(s);
		} catch (e) {
			setErr(posError(t, codeOf(e)));
			setPin('');
			setBusy(false);
		}
	}

	if (registers === null) return <div className="hk-pos-center"><Spinner /></div>;

	const ready = register > 0 && operator > 0 && pin.length >= 4 && !busy;
	return (
		// A form, so Enter in any field opens the till once everything is chosen.
		<form className="hk-pos-open" onSubmit={(e) => { e.preventDefault(); if (ready) void open(); }}>
			<h1 className="hk-pos-h1">{t('pos.open.title')}</h1>

			<section className="hk-pos-step" aria-labelledby="pos-reg">
				<h2 id="pos-reg" className="hk-pos-label">{t('pos.open.register')}</h2>
				{registers.length === 0 && <p className="hk-muted">{t('pos.open.noRegisters')}</p>}
				<div className="hk-pos-pick">
					{registers.map((r) => {
						const busyElsewhere = !!r.open_session && !r.open_session.this_device;
						return (
							<button key={r.id} type="button" className={`hk-pos-pickbtn${register === r.id ? ' hk-on' : ''}`} aria-pressed={register === r.id}
								disabled={busyElsewhere} onClick={() => setRegister(r.id)}>
								<b>{r.name}</b>
								<span className="hk-muted">{busyElsewhere ? t('pos.open.busy', { name: r.open_session!.operator.name, time: clock(r.open_session!.opened) }) : r.code}</span>
							</button>
						);
					})}
				</div>
			</section>

			<section className="hk-pos-step" aria-labelledby="pos-op">
				<h2 id="pos-op" className="hk-pos-label">{t('pos.open.operator')}</h2>
				{operators.length === 0 && <p className="hk-muted">{t('pos.open.noOperators')}</p>}
				<div className="hk-pos-pick">
					{operators.map((o) => (
						<button key={o.id} type="button" className={`hk-pos-pickbtn${operator === o.id ? ' hk-on' : ''}`} aria-pressed={operator === o.id}
							disabled={o.locked} onClick={() => { setOperator(o.id); setPin(''); }}>
							<b>{o.name}</b>
							{o.locked && <span className="hk-muted">{t('pos.open.locked')}</span>}
						</button>
					))}
				</div>
				{operator > 0 && (
					<Field label={t('pos.open.pin')}>
						<input className="hk-input hk-pos-pin" type="password" inputMode="numeric" autoComplete="off" pattern="[0-9]*" maxLength={12}
							value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} />
					</Field>
				)}
			</section>

			<section className="hk-pos-step">
				<CashCounter label={t('pos.open.float')} value={float} onChange={setFloat} currency={currency} decimals={decimals} increment={increment} format={money} />
				<p className="hk-muted hk-pos-hint">{t('pos.open.floatHint')}</p>
			</section>

			{err && <div className="hk-error-note" role="alert">{err}</div>}
			<Button type="submit" variant="pri" block disabled={!ready} className="hk-pos-big">
				<Icon name="check" size={20} /> {busy ? t('pos.open.opening') : t('pos.open.submit')}
			</Button>
		</form>
	);
}
