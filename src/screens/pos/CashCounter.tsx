import { useState } from 'react';
import { useT } from '../../i18n';
import { Field } from '../../ui';
import { fromUnits, parseAmount, toUnits } from '../../core';
import type { PosDenomination } from '../../core';

// Notes and coins, largest first; those finer than the currency's smallest coin are left out.
const VALUES = [500, 200, 100, 50, 20, 10, 5, 2, 1, 0.5, 0.2, 0.1, 0.05, 0.02, 0.01];

export function denominationsFor(decimals: number, increment: number): number[] {
	const smallest = Math.max(10 ** -decimals, increment || 0);
	return VALUES.filter((v) => v >= smallest - 1e-9);
}

export interface CashCount {
	units: number;
	denominations?: PosDenomination[];
	// Something was typed in, even a zero: an empty counter has counted nothing yet.
	entered?: boolean;
}

// Counting a drawer by note and coin, which is what the operator is physically doing, or typing
// the amount when that is quicker.
export function CashCounter({ value, onChange, decimals = 2, increment = 0, format, label }: {
	value: CashCount;
	onChange: (c: CashCount) => void;
	decimals?: number;
	increment?: number;
	format: (units: number) => string;
	label: string;
}) {
	const t = useT();
	const [byCoin, setByCoin] = useState(true);
	const [counts, setCounts] = useState<Record<string, string>>({});
	const [typed, setTyped] = useState('');
	const values = denominationsFor(decimals, increment);

	function fromCounts(next: Record<string, string>) {
		setCounts(next);
		let units = 0;
		const denominations: PosDenomination[] = [];
		for (const v of values) {
			const n = parseInt(next[v] ?? '', 10);
			if (!(n > 0)) continue;
			const value = fromUnits(toUnits(v.toFixed(5)));
			units += toUnits(value) * n;
			denominations.push({ value, count: n });
		}
		onChange({ units, denominations, entered: values.some((v) => (next[v] ?? '') !== '') });
	}

	return (
		<fieldset className="hk-pos-cash">
			<legend className="hk-pos-label">{label}</legend>
			<div className="hk-pos-chips" role="group">
				<button type="button" className={`hk-chip${byCoin ? ' hk-on' : ''}`} aria-pressed={byCoin} onClick={() => { setByCoin(true); fromCounts(counts); }}>{t('pos.cash.byCoin')}</button>
				<button type="button" className={`hk-chip${!byCoin ? ' hk-on' : ''}`} aria-pressed={!byCoin} onClick={() => { setByCoin(false); onChange({ units: parseAmount(typed, decimals) ?? 0, entered: typed.trim() !== '' }); }}>{t('pos.cash.byAmount')}</button>
			</div>
			{byCoin ? (
				<div className="hk-pos-coins">
					{values.map((v) => {
						const shown = format(toUnits(v.toFixed(5)));
						return (
							<label key={v} className="hk-pos-coin">
								<span>{shown}</span>
								<input className="hk-input" inputMode="numeric" pattern="[0-9]*" placeholder="0" aria-label={t('pos.cash.count', { value: shown })}
									value={counts[v] ?? ''} onChange={(e) => fromCounts({ ...counts, [v]: e.target.value.replace(/\D/g, '').slice(0, 5) })} />
							</label>
						);
					})}
				</div>
			) : (
				<Field label={t('pos.tender.amount')}>
					<input className="hk-input hk-pos-amount-input" inputMode="decimal" value={typed} autoFocus
						onChange={(e) => { setTyped(e.target.value); onChange({ units: parseAmount(e.target.value, decimals) ?? 0, entered: e.target.value.trim() !== '' }); }} />
				</Field>
			)}
			<div className="hk-pos-cash-total"><span>{t('pos.cash.total')}</span><b>{format(value.units)}</b></div>
		</fieldset>
	);
}
