import { useState } from 'react';
import { useT } from '../../i18n';
import { Field } from '../../ui';
import { countDrawer, denominationsFor, parseAmount } from '../../core';
import type { PosDenomination } from '../../core';

export interface CashCount {
	units: number;
	denominations?: PosDenomination[];
	// Something was typed in, even a zero: an empty counter has counted nothing yet.
	entered?: boolean;
}

// Counting a drawer by note and coin, which is what the operator is physically doing, or typing
// the amount when that is quicker. A currency with no known notes and coins is typed only.
export function CashCounter({ value, onChange, currency, decimals = 2, increment = 0, format, label }: {
	value: CashCount;
	currency?: string;
	onChange: (c: CashCount) => void;
	decimals?: number;
	increment?: number;
	format: (units: number) => string;
	label: string;
}) {
	const t = useT();
	const values = denominationsFor(currency, decimals, increment);
	const [pickedByCoin, setByCoin] = useState(true);
	const byCoin = pickedByCoin && values.length > 0;
	const [counts, setCounts] = useState<Record<string, string>>({});
	const [typed, setTyped] = useState('');

	function fromCounts(next: Record<string, string>) {
		setCounts(next);
		onChange(countDrawer(values, next));
	}

	return (
		<fieldset className="hk-pos-cash">
			<legend className="hk-pos-label">{label}</legend>
			{values.length > 0 && <div className="hk-pos-chips" role="group">
				<button type="button" className={`hk-chip${byCoin ? ' hk-on' : ''}`} aria-pressed={byCoin} onClick={() => { setByCoin(true); fromCounts(counts); }}>{t('pos.cash.byCoin')}</button>
				<button type="button" className={`hk-chip${!byCoin ? ' hk-on' : ''}`} aria-pressed={!byCoin} onClick={() => { setByCoin(false); onChange({ units: parseAmount(typed, decimals) ?? 0, entered: typed.trim() !== '' }); }}>{t('pos.cash.byAmount')}</button>
			</div>}
			{byCoin ? (
				<div className="hk-pos-coins">
					{values.map((v) => {
						const shown = format(v);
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
