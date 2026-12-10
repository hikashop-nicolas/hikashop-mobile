// Pure helpers for the parcels of an order (partial shipments).
import type { NewParcel, OrderShipments, ShipmentLine } from './models';

// "2 × Over-Ear Headphones, 1 × Merino Socks": what a parcel holds or what is left, on one line.
export function shipmentLinesText(lines: ShipmentLine[]): string {
	return lines.map((l) => `${l.quantity} × ${l.name}`).join(', ');
}

// Whether the order screen has anything to show: a shop before 6.9.0 says null.
export function hasShipments(s: OrderShipments | null | undefined): s is OrderShipments {
	return !!s && (s.parcels.length > 0 || s.remaining.length > 0);
}

// One remaining line in the New parcel form.
export interface ParcelLineDraft {
	line_id: number;
	left: number;
	checked: boolean;
	quantity: number;
}

export interface ParcelDraft {
	lines: ParcelLineDraft[];
	carrier: string;
	tracking: { number: string; url: string }[];
	message: string;
	notify: boolean;
}

// A form for everything left: each line ticked, its whole quantity.
export function parcelDraft(remaining: ShipmentLine[]): ParcelDraft {
	return {
		lines: remaining.map((l) => ({ line_id: l.line_id, left: l.quantity, checked: true, quantity: l.quantity })),
		carrier: '',
		tracking: [{ number: '', url: '' }],
		message: '',
		notify: true,
	};
}

// The lines that go in, each within 1..left; a line ticked at 0 does not.
export function parcelItems(draft: ParcelDraft): { line_id: number; quantity: number }[] {
	return draft.lines
		.filter((l) => l.checked)
		.map((l) => ({ line_id: l.line_id, quantity: Math.min(l.left, Math.floor(l.quantity)) }))
		.filter((l) => l.quantity > 0);
}

// The POST body: always the lines chosen, never "everything", so a line shipped meanwhile from
// the backend is refused rather than silently put in this parcel. Empty texts are left out.
export function parcelRequest(draft: ParcelDraft): NewParcel {
	const body: NewParcel = { items: parcelItems(draft), notify: draft.notify };
	const carrier = draft.carrier.trim();
	if (carrier) body.carrier = carrier;
	const tracking = draft.tracking
		.map((t) => ({ number: t.number.trim(), url: t.url.trim() }))
		.filter((t) => t.number);
	if (tracking.length) body.tracking = tracking;
	const message = draft.message.trim();
	if (message) body.message = message;
	return body;
}
