import { describe, it, expect } from 'vitest';
import { shipmentLinesText, hasShipments, parcelDraft, parcelItems, parcelRequest } from './parcels';

const remaining = [
	{ line_id: 93, name: 'Over-Ear Headphones', quantity: 2 },
	{ line_id: 94, name: 'Merino Socks', quantity: 1 },
];

describe('shipmentLinesText', () => {
	it('lists quantity and name on one line', () => {
		expect(shipmentLinesText(remaining)).toBe('2 × Over-Ear Headphones, 1 × Merino Socks');
		expect(shipmentLinesText([])).toBe('');
	});
});

describe('hasShipments', () => {
	it('is false on a shop that records no parcels, and when there is nothing to show', () => {
		expect(hasShipments(null)).toBe(false);
		expect(hasShipments(undefined)).toBe(false);
		expect(hasShipments({ parcels: [], remaining: [] })).toBe(false);
	});
	it('is true with parcels or lines left', () => {
		expect(hasShipments({ parcels: [], remaining })).toBe(true);
	});
});

describe('parcelDraft', () => {
	it('starts with everything left ticked, a blank tracking and the customer notified', () => {
		const d = parcelDraft(remaining);
		expect(d.lines).toEqual([
			{ line_id: 93, left: 2, checked: true, quantity: 2 },
			{ line_id: 94, left: 1, checked: true, quantity: 1 },
		]);
		expect(d.tracking).toEqual([{ number: '', url: '' }]);
		expect(d.notify).toBe(true);
	});
});

describe('parcelItems', () => {
	it('keeps the ticked lines within what is left, and drops a line at 0', () => {
		const d = parcelDraft(remaining);
		d.lines[0].quantity = 5;
		d.lines[1].quantity = 0;
		expect(parcelItems(d)).toEqual([{ line_id: 93, quantity: 2 }]);
		d.lines[0].checked = false;
		expect(parcelItems(d)).toEqual([]);
	});
});

describe('parcelRequest', () => {
	it('names the lines, and leaves out the empty texts and tracking rows', () => {
		const d = parcelDraft(remaining);
		d.lines[0].quantity = 1;
		d.lines[1].checked = false;
		d.carrier = '  Colissimo ';
		d.tracking = [{ number: ' 6A12345678901 ', url: '' }, { number: '', url: 'https://tracking.example/' }];
		expect(parcelRequest(d)).toEqual({
			items: [{ line_id: 93, quantity: 1 }],
			notify: true,
			carrier: 'Colissimo',
			tracking: [{ number: '6A12345678901', url: '' }],
		});
	});
	it('sends the message and a notify turned off', () => {
		const d = parcelDraft(remaining);
		d.message = 'The rest follows next week.';
		d.notify = false;
		const body = parcelRequest(d);
		expect(body.message).toBe('The rest follows next week.');
		expect(body.notify).toBe(false);
		expect(body.items).toHaveLength(2);
		expect(body.tracking).toBeUndefined();
	});
});
