import { useCallback } from 'react';
import { formatMoney, useCurrencyByCode } from '../../ui';
import { dateLocale, tError, useI18n } from '../../i18n';
import type { TFunc } from '../../i18n';
import { toUnits, unitsToNumber } from '../../core';
import type { Currency } from '../../core';

export function codeOf(e: unknown): string {
	return (e && typeof e === 'object' && typeof (e as { code?: unknown }).code === 'string') ? (e as { code: string }).code : 'generic';
}

const TICKET_REFUSED = new Set(['bad_signature', 'bad_signature_encoding', 'not_canonical', 'invalid_ticket', 'chain_gap', 'chain_break', 'sequence_conflict']);

// The till's own wording for the shop's refusals, then the app's.
export function posError(t: TFunc, code: string): string {
	if (TICKET_REFUSED.has(code)) return t('pos.error.ticket', { code });
	const key = `pos.error.${code}`;
	const msg = t(key);
	return msg === key ? tError(t, code) : msg;
}

// Amounts as the shop sends them (5-decimal strings) or as till units, in the session's currency.
// Shown exactly: the till rounds cash itself, where it applies.
export function usePosMoney(code?: string): (v: string | number) => string {
	const cur = useCurrencyByCode(code);
	return useCallback((v) => formatMoney(unitsToNumber(typeof v === 'number' ? v : toUnits(v)), cur, 1), [cur]);
}

export function useSessionCurrency(code?: string): Currency | undefined {
	return useCurrencyByCode(code);
}

// In the app's language, not the device's: a French till reads 17:51, not 05:51 PM.
export function clockTime(unixSeconds: number, locale?: string): string {
	return new Date(unixSeconds * 1000).toLocaleTimeString(locale ? dateLocale(locale) : [], { hour: '2-digit', minute: '2-digit' });
}

export function useClockTime(): (unixSeconds: number) => string {
	const { locale } = useI18n();
	return useCallback((s: number) => clockTime(s, locale), [locale]);
}

export function dateTime(ms: number, locale?: string): string {
	return new Date(ms).toLocaleString(locale ? dateLocale(locale) : [], { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}
