import { fromUnits, toUnits } from './pos';
import type { PosDenomination } from './pos';

// Notes and coins a till counts, by ISO code, largest first. Values are decimal strings turned
// into exact units by toUnits, so nothing drifts on its way to the shop. Only what a till
// really holds today: legal tender that is no longer issued or that cashiers rarely see is left
// out, and a value that exists as both a note and a coin is listed once.
const TABLE: Record<string, string[]> = {
	// EUR 500 no longer issued since 2019. 1 and 2 cent kept: rounding countries use the increment.
	EUR: ['200', '100', '50', '20', '10', '5', '2', '1', '0.5', '0.2', '0.1', '0.05', '0.02', '0.01'],
	// No $2 note, 50c or $1 coin: printed or minted, but almost never in a drawer.
	USD: ['100', '50', '20', '10', '5', '1', '0.25', '0.1', '0.05', '0.01'],
	GBP: ['50', '20', '10', '5', '2', '1', '0.5', '0.2', '0.1', '0.05', '0.02', '0.01'],
	// CHF 1000 note left out as rare at a till; no coin below 5 centimes.
	CHF: ['200', '100', '50', '20', '10', '5', '2', '1', '0.5', '0.2', '0.1', '0.05'],
	// Penny withdrawn in 2013; 50c coin rarely seen.
	CAD: ['100', '50', '20', '10', '5', '2', '1', '0.25', '0.1', '0.05'],
	// 1c and 2c withdrawn in 1992.
	AUD: ['100', '50', '20', '10', '5', '2', '1', '0.5', '0.2', '0.1', '0.05'],
	// No decimals. The 2000 yen note is rarely seen.
	JPY: ['10000', '5000', '1000', '500', '100', '50', '10', '5', '1'],
	// Ore coins gone since 2010; 1000 kr note rare.
	SEK: ['500', '200', '100', '50', '20', '10', '5', '2', '1'],
	// No 50 ore since 2012; 1000 kr note rare.
	NOK: ['500', '200', '100', '50', '20', '10', '5', '1'],
	// 1000 kr note rare; 50 ore is the smallest coin.
	DKK: ['500', '200', '100', '50', '20', '10', '5', '2', '1', '0.5'],
	// 500 zl note rare.
	PLN: ['200', '100', '50', '20', '10', '5', '2', '1', '0.5', '0.2', '0.1', '0.05', '0.02', '0.01'],
	// 5000 Kc note rare; no haler coins since 2008.
	CZK: ['2000', '1000', '500', '200', '100', '50', '20', '10', '5', '2', '1'],
	// Cash is whole forints, smallest coin 5 Ft.
	HUF: ['20000', '10000', '5000', '2000', '1000', '500', '200', '100', '50', '20', '10', '5'],
	// 500 lei note rare.
	RON: ['200', '100', '50', '10', '5', '1', '0.5', '0.1', '0.05', '0.01'],
	// Last lev series; Bulgaria moved to the euro in 2026, kept for shops still in BGN.
	BGN: ['100', '50', '20', '10', '5', '2', '1', '0.5', '0.2', '0.1', '0.05', '0.02', '0.01'],
	// 1000 peso note rare; 20 peso counted once; 10 and 20 centavos rarely used.
	MXN: ['500', '200', '100', '50', '20', '10', '5', '2', '1', '0.5'],
	// 200 real note rare; 1 centavo no longer minted.
	BRL: ['100', '50', '20', '10', '5', '2', '1', '0.5', '0.25', '0.1', '0.05'],
	// 2000 rupee note withdrawn in 2023; 10 and 20 counted once; paise coins unused.
	INR: ['500', '200', '100', '50', '20', '10', '5', '2', '1'],
	// 1 yuan counted once; fen and jiao notes rarely seen.
	CNY: ['100', '50', '20', '10', '5', '1', '0.5', '0.1'],
	// 5c no longer minted since 2012.
	ZAR: ['200', '100', '50', '20', '10', '5', '2', '1', '0.5', '0.2', '0.1'],
	// 5c withdrawn in 2006.
	NZD: ['100', '50', '20', '10', '5', '2', '1', '0.5', '0.2', '0.1'],
	// 1000 and 10000 dollar notes rare; no 20 dollar note in circulation.
	SGD: ['100', '50', '10', '5', '2', '1', '0.5', '0.2', '0.1', '0.05'],
};

// The denominations to count for a currency, in units, largest first. Anything finer than the
// currency's decimals or its cash increment is left out. An unknown currency gets none, so the
// counter falls back to typing the amount rather than offering notes that may not exist.
export function denominationsFor(code: string | undefined, decimals: number, increment = 0): number[] {
	const list = code ? TABLE[code.toUpperCase()] : undefined;
	if (!list) return [];
	const smallest = Math.max(toUnits(10 ** -Math.max(0, Math.min(5, decimals))), increment > 0 ? toUnits(increment) : 0);
	return list.map((v) => toUnits(v)).filter((u) => u >= smallest);
}

export function knownCashCurrencies(): string[] {
	return Object.keys(TABLE);
}

// The drawer from counts keyed by denomination units: exact sums, no float on the way.
export function countDrawer(values: number[], counts: Record<string, string>): { units: number; denominations: PosDenomination[]; entered: boolean } {
	let units = 0;
	const denominations: PosDenomination[] = [];
	for (const v of values) {
		const n = parseInt(counts[v] ?? '', 10);
		if (!(n > 0)) continue;
		units += v * n;
		denominations.push({ value: fromUnits(v), count: n });
	}
	return { units, denominations, entered: values.some((v) => (counts[v] ?? '') !== '') };
}
