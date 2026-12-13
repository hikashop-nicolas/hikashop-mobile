import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls: string[] = [];
let tokenListener: (() => void) | null = null;

vi.mock('@capacitor/core', () => ({
	Capacitor: { getPlatform: () => 'android', isPluginAvailable: (n: string) => n === 'StripeTerminal' },
}));

vi.mock('@capacitor-community/stripe-terminal', () => ({
	TerminalEventsEnum: { RequestedConnectionToken: 'requestedConnectionToken' },
	TerminalConnectTypes: { TapToPay: 'tap-to-pay' },
	StripeTerminal: {
		addListener: vi.fn(async (_e: string, fn: () => void) => { calls.push('listen'); tokenListener = fn; return { remove: async () => undefined }; }),
		initialize: vi.fn(async (o: { isTest: boolean }) => { calls.push(`init:${o.isTest}`); }),
		disconnectReader: vi.fn(async () => { calls.push('disconnect'); }),
		discoverReaders: vi.fn(async (o: { type: string; locationId: string }) => { calls.push(`discover:${o.type}:${o.locationId}`); return { readers: [{ serialNumber: 'phone' }] }; }),
		connectReader: vi.fn(async () => { calls.push('connect'); }),
		setConnectionToken: vi.fn(async (o: { token: string }) => { calls.push(`token:${o.token}`); }),
		collectPaymentMethod: vi.fn(async (o: { paymentIntent: string }) => { calls.push(`collect:${o.paymentIntent}`); }),
		confirmPaymentIntent: vi.fn(async () => { calls.push('confirm'); }),
		cancelCollectPaymentMethod: vi.fn(async () => { calls.push('cancel'); }),
	},
}));

import { cancelOnPhone, collectOnPhone, tapToPayAvailable } from './tap-to-pay';
import type { ApiClient } from '../core';

const client = { posCardToken: vi.fn(async () => ({ secret: 'pst_test_1', location: 'tml_1' })) } as unknown as ApiClient;

describe('Tap to Pay', () => {
	beforeEach(() => { calls.length = 0; });

	it('is offered on the Android app with the plugin', () => {
		expect(tapToPayAvailable()).toBe(true);
	});

	it('listens for tokens before initialising, connects the phone at the shop location, then reads the card', async () => {
		await collectOnPhone(client, 'stripe', true, 'pi_1_secret_x');
		expect(calls).toEqual(['listen', 'init:true', 'disconnect', 'discover:tap-to-pay:tml_1', 'connect', 'collect:pi_1_secret_x', 'confirm']);
	});

	it('hands each token the SDK asks for straight from the shop', async () => {
		tokenListener?.();
		await vi.waitFor(() => expect(calls).toContain('token:pst_test_1'));
	});

	it('connects once, then only reads cards', async () => {
		await collectOnPhone(client, 'stripe', true, 'pi_2_secret_y');
		expect(calls).toEqual(['collect:pi_2_secret_y', 'confirm']);
	});

	it('refuses to switch between test and live without a restart', async () => {
		await expect(collectOnPhone(client, 'stripe', false, 'pi_3_secret_z')).rejects.toMatchObject({ code: 'card_phone_restart' });
	});

	it('stops waiting for the card', async () => {
		await cancelOnPhone();
		expect(calls).toContain('cancel');
	});
});
