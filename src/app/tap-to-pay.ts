// Tap to Pay on Android: the phone is the reader (POS_CARD_TERMINALS_PLAN.md, SDK transport).
// The shop creates the payment and gives connection tokens; this only reads the card on the phone.
import { Capacitor } from '@capacitor/core';
import type { ApiClient } from '../core';

type Plugin = typeof import('@capacitor-community/stripe-terminal');

let mod: Promise<Plugin> | null = null;
let inited: Promise<void> | null = null;
let initedTest: boolean | null = null;
let listening: Promise<unknown> | null = null;
let ready: Promise<void> | null = null;
let readyFor = '';
let tokenFor: { client: ApiClient; provider: string } | null = null;
let location = '';
const CANCEL_WAIT = 4000;

// Only the Android app reads cards on the phone; the web till uses the shop's readers.
export function tapToPayAvailable(): boolean {
	return Capacitor.getPlatform() === 'android' && Capacitor.isPluginAvailable('StripeTerminal');
}

function plugin(): Promise<Plugin> {
	if (!mod) mod = import('@capacitor-community/stripe-terminal');
	return mod;
}

// A token is asked of the shop each time the SDK needs one; it is never kept or logged.
async function fetchToken(): Promise<void> {
	const { StripeTerminal } = await plugin();
	if (!tokenFor) return;
	const r = await tokenFor.client.posCardToken(tokenFor.provider);
	if (r.location) location = r.location;
	await StripeTerminal.setConnectionToken({ token: r.secret });
}

// Initialise once, then find and connect the phone's own reader at the shop's location.
async function connect(client: ApiClient, provider: string, test: boolean): Promise<void> {
	const { StripeTerminal, TerminalEventsEnum, TerminalConnectTypes } = await plugin();
	tokenFor = { client, provider };
	const id = `${provider}:${test ? 1 : 0}`;
	if (ready && readyFor === id) return ready;
	readyFor = id;
	ready = (async () => {
		// the SDK is initialised once per app run; test and live cannot be switched without a restart
		if (!inited) {
			initedTest = test;
			if (!listening) listening = StripeTerminal.addListener(TerminalEventsEnum.RequestedConnectionToken, () => { void fetchToken().catch(() => undefined); });
			inited = listening.then(() => StripeTerminal.initialize({ isTest: test }));
			inited.catch(() => { inited = null; });
		}
		await inited;
		if (initedTest !== test) throw Object.assign(new Error('restart'), { code: 'card_phone_restart' });
		await StripeTerminal.disconnectReader().catch(() => undefined);
		if (!location) {
			// the first token also names the location the phone reader belongs to
			const r = await client.posCardToken(provider);
			location = r.location;
		}
		if (!location) throw Object.assign(new Error('location'), { code: 'card_no_location' });
		const { readers } = await StripeTerminal.discoverReaders({ type: TerminalConnectTypes.TapToPay, locationId: location });
		if (!readers.length) throw Object.assign(new Error('reader'), { code: 'card_phone_unsupported' });
		await StripeTerminal.connectReader({ reader: readers[0], autoReconnectOnUnexpectedDisconnect: true });
	})();
	ready.catch(() => { ready = null; readyFor = ''; });
	return ready;
}

// Read the card for a payment the shop created; the shop then reads the result from Stripe.
export async function collectOnPhone(client: ApiClient, provider: string, test: boolean, clientSecret: string): Promise<void> {
	await connect(client, provider, test);
	const { StripeTerminal } = await plugin();
	await StripeTerminal.collectPaymentMethod({ paymentIntent: clientSecret });
	await StripeTerminal.confirmPaymentIntent();
}

// Stop waiting for a card; the shop cancels the payment itself.
export async function cancelOnPhone(): Promise<void> {
	if (!mod) return;
	const { StripeTerminal } = await plugin();
	// The SDK never answers a cancel once Android has closed its card screen, so it is not waited for long.
	const gaveUp = new Promise<void>((ok) => setTimeout(ok, CANCEL_WAIT));
	await Promise.race([StripeTerminal.cancelCollectPaymentMethod().catch(() => undefined), gaveUp]);
}
