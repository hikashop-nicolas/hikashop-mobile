// HikaShop stores price_value tax-exclusive; the editor can enter either the excl-tax
// or incl-tax amount and convert via the product's tax rate (e.g. 0.06 for 6%).
export function inclFromExcl(excl: number, rate: number): number {
	return round(excl * (1 + (rate || 0)), 2);
}

export function exclFromIncl(incl: number, rate: number): number {
	// As many decimals as HikaShop keeps: with two, 100 pieces at 10.00 would cost 999.60.
	return round(incl / (1 + (rate || 0)), 5);
}

function round(n: number, decimals: number): number {
	const f = 10 ** decimals;
	return Math.round((n + Number.EPSILON) * f) / f;
}
