// @vitest-environment jsdom
import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { PluginSections } from './plugin-sections';

afterEach(cleanup);

const row = (over: object) => ({ label: '', value: '', url: '', badge: null, ref: null, ...over });

describe('PluginSections', () => {
	it('opens the record a row is about from the whole row', () => {
		render(<MemoryRouter><PluginSections sections={[{ key: 'a', title: 'Auction', rows: [
			row({ label: 'Highest bidder', value: 'buyer2', ref: { type: 'customer', id: 5 } }),
			row({ label: 'Number of bids', value: '2' }),
		] }]} /></MemoryRouter>);
		const link = screen.getByRole('link');
		expect(link.getAttribute('href')).toBe('/customers/5');
		expect(link.textContent).toContain('Highest bidder');
		expect(link.textContent).toContain('buyer2');
		expect(screen.getByText('Number of bids').closest('a')).toBeNull();
	});

	it('keeps an outside link on its value', () => {
		render(<MemoryRouter><PluginSections sections={[{ key: 'b', title: 'Parcel', rows: [
			row({ label: 'Tracking', value: 'AB123', url: 'https://example.com/t/AB123' }),
		] }]} /></MemoryRouter>);
		expect(screen.getByRole('link', { name: 'AB123' }).getAttribute('href')).toBe('https://example.com/t/AB123');
	});
});
