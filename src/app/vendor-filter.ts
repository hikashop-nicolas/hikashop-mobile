import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useStores } from './store-context';
import { useSticky } from './use-sticky';

export interface VendorChoice { id: number; name: string }

export interface VendorFilterState {
	enabled: boolean;
	vendor: VendorChoice;
	setVendor: (v: VendorChoice) => void;
	open: boolean;
	setOpen: (fn: (v: boolean) => boolean) => void;
}

export const NONE_VENDOR: VendorChoice = { id: 0, name: '' };

// A listing narrowed to one vendor of a HikaMarket shop. A vendor page opens it with ?vendor=&vendorName=.
export function useVendorFilter(listing: 'orders' | 'products'): VendorFilterState {
	const { active } = useStores();
	const storeId = active?.id ?? '';
	const enabled = active?.capabilities?.market === true;
	const [vendor, setVendor] = useSticky<VendorChoice>(`${listing}.vendor.${storeId}`, NONE_VENDOR);
	const [open, setOpen] = useState(false);
	const [params, setParams] = useSearchParams();
	const fromLink = Number(params.get('vendor') || 0);
	const nameFromLink = params.get('vendorName') || '';

	useEffect(() => {
		if (!fromLink) return;
		setVendor({ id: fromLink, name: nameFromLink || `#${fromLink}` });
		setParams({}, { replace: true });
	}, [fromLink, nameFromLink, setVendor, setParams]);

	// the link's vendor counts from the first render, so the listing never asks for every order first
	const current = fromLink ? { id: fromLink, name: nameFromLink || `#${fromLink}` } : vendor;
	return { enabled, vendor: enabled ? current : NONE_VENDOR, setVendor, open, setOpen };
}
