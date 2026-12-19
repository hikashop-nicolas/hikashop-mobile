import { execFileSync } from 'node:child_process';
import { defineConfig } from 'cypress';

// End-to-end smoke suite. It drives the real app (Vite dev server) against a real connector,
// so it needs both running plus a cypress.env.json with a paired store's token (see
// cypress.env.example.json). Point baseUrl at the dev server; the connector URL + token come
// from the env file and are seeded into localStorage by the visitApp command.
export default defineConfig({
	e2e: {
		baseUrl: 'http://localhost:5173',
		supportFile: 'cypress/support/e2e.ts',
		specPattern: 'cypress/e2e/**/*.cy.ts',
		fixturesFolder: false,
		video: false,
		screenshotOnRunFailure: false,
		defaultCommandTimeout: 10000,
		setupNodeEvents(on, config) {
			// The POS suite makes its own register and device per run (tools/pos-e2e-till.php), on
			// the local site posSite, or the folder of posStoreUrl under /usr/local/var/www.
			const site = (config.env.posSite as string | undefined)
				?? (config.env.posStoreUrl ? `/usr/local/var/www/${new URL(config.env.posStoreUrl as string).pathname.replace(/^\/+|\/+$/g, '')}` : '');
			const made: { deviceId: number; registerId: number }[] = [];
			const till = (args: string[]) => execFileSync('php', ['tools/pos-e2e-till.php', `--site=${site}`, ...args], { encoding: 'utf8' });
			const teardown = (t: { deviceId: number; registerId: number }) => {
				till(['--teardown', `--device=${t.deviceId}`, `--register=${t.registerId}`]);
				const i = made.findIndex((m) => m.deviceId === t.deviceId);
				if (i >= 0) made.splice(i, 1);
				return null;
			};
			on('task', {
				posTillSetup() {
					if (!site) return null;
					const t = JSON.parse(till(['--setup'])) as { posToken: string; posRegister: string; deviceId: number; registerId: number };
					made.push({ deviceId: t.deviceId, registerId: t.registerId });
					return t;
				},
				posTillTeardown: teardown,
			});
			// The vendor suite makes a throwaway HikaMarket vendor and its device (tools/vendor-e2e-device.php),
			// on the local site vendorSite, or the folder of storeUrl under /usr/local/var/www.
			const vendorSite = (config.env.vendorSite as string | undefined)
				?? (config.env.storeUrl ? `/usr/local/var/www/${new URL(config.env.storeUrl as string).pathname.replace(/^\/+|\/+$/g, '')}` : '');
			const vendors: number[] = [];
			const vendorTool = (args: string[]) => execFileSync('php', ['tools/vendor-e2e-device.php', `--site=${vendorSite}`, ...args], { encoding: 'utf8' });
			const vendorTeardown = (id: number) => {
				vendorTool(['--teardown', `--vendor=${id}`]);
				vendors.splice(vendors.indexOf(id) >>> 0, 1);
				return null;
			};
			on('task', {
				vendorSetup() {
					if (!vendorSite) return null;
					const v = JSON.parse(vendorTool(['--setup'])) as { vendorToken: string; vendorId: number; vendorName: string; vendorProduct: string };
					vendors.push(v.vendorId);
					return v;
				},
				vendorTeardown,
			});
			// Whatever a crashed spec left behind.
			on('after:run', () => {
				for (const t of [...made]) teardown(t);
				for (const id of [...vendors]) vendorTeardown(id);
			});
			return config;
		},
	},
});
