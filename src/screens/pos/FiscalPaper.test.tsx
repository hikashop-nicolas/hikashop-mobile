// @vitest-environment jsdom
import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { readFiscal, type PosReceipt } from '../../core';
import { FiscalPaper, FiscalStatus } from './FiscalPaper';

afterEach(cleanup);
const t = (k: string, p?: Record<string, unknown>) => (p ? `${k} ${JSON.stringify(p)}` : k);
const fiscal = readFiscal({
	provider: 'fiskaltrust', country: 'DE', status: 'signed', identification: '#4711', late: false, degraded: false, signed: 1,
	items: [{ format: 'qr', caption: 'www.fiskaltrust.de', data: 'V0;123;Beleg^4.20' }, { format: 'text', caption: 'TSE-Signatur', data: 'MEUCIQ' }],
	qr: 'V0;123;Beleg^4.20', header: [], footer: ['Danke'], mention: '',
});
const receipt = (extra: Partial<PosReceipt>) => ({ fiscal: null, ...extra }) as PosReceipt;

describe('the fiscal block on paper', () => {
	it('draws the QR as an SVG and the text items as caption: data', () => {
		const { container } = render(<FiscalPaper receipt={receipt({ fiscal })} t={t as never} />);
		const svg = container.querySelector('svg.hk-paper-qr')!;
		expect(svg).not.toBeNull();
		expect(svg.querySelector('path')!.getAttribute('d')).toMatch(/^M\d+ \d+h1v1h-1z/);
		expect(container.textContent).toContain('TSE-Signatur: MEUCIQ');
		expect(container.textContent).toContain('Danke');
	});

	it('prints the offline mention on a ticket the shop has not seen', () => {
		const { container } = render(<FiscalPaper receipt={receipt({ fiscal_offline: 'Ohne TSE erstellt' })} t={t as never} />);
		expect(container.textContent).toBe('Ohne TSE erstellt');
	});

	it('prints nothing without a fiscal service', () => {
		const { container } = render(<FiscalPaper receipt={receipt({})} t={t as never} />);
		expect(container.innerHTML).toBe('');
	});

	it('shows the status and signature number on the ticket screen', () => {
		const { container } = render(<FiscalStatus fiscal={fiscal} t={t as never} />);
		expect(container.textContent).toContain('pos.fiscal.status.signed');
		expect(container.textContent).toContain('#4711');
	});
});

describe('the fiscal QR', () => {
	it('encodes text outside Latin-1 as UTF-8', () => {
		const { container } = render(<FiscalPaper receipt={receipt({ fiscal: readFiscal({ status: 'signed', items: [{ format: 'qr', caption: '', data: 'Größe € 東京' }] }) })} t={t as never} />);
		expect(container.querySelector('svg.hk-paper-qr path')!.getAttribute('d')!.length).toBeGreaterThan(100);
	});
});
