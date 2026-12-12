// Phase R exit test (hikashop _plans/inprogress/PHASE_R_PLAN.md) on a LOCAL TEST shop: staff open a table at the
// till, two phones order a round each, the till sees both, the bill is paid as one signed ticket, and the
// closed table refuses the next order. Needs the app's dev server and playwright-core.
//
//   php tools/pos-fixture.php --site=S --url=U > pos.json
//   php tools/phase-r-fixture.php --site=S --url=U > tables.json
//   node tools/phase-r-exit.mjs --site=S --pos=pos.json --tables=tables.json --app=http://localhost:5173 [--shots=dir]
//
// The device token in pos.json is only handed to the browser, never printed.
import { readFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const arg = (n, d) => { const a = process.argv.find((x) => x.startsWith(`--${n}=`)); return a ? a.slice(n.length + 3) : d; };
const site = arg('site');
const pos = JSON.parse(readFileSync(arg('pos'), 'utf8'));
const tables = JSON.parse(readFileSync(arg('tables'), 'utf8')).tables;
const app = arg('app', 'http://localhost:5173');
const shots = arg('shots', '');
// --phone: the till on a phone, else a tablet
const onPhone = process.argv.includes('--phone');
const tag = site.split('/').pop() + (onPhone ? '-phone' : '');
if (shots) mkdirSync(shots, { recursive: true });

// playwright-core from this project, else from PLAYWRIGHT_FROM (a folder whose node_modules has it)
let pw;
for (const from of [import.meta.url, process.env.PLAYWRIGHT_FROM && join(process.env.PLAYWRIGHT_FROM, 'x.js')].filter(Boolean)) {
	try { pw = createRequire(from)('playwright-core'); break; } catch { /* next */ }
}
if (!pw) { console.error('playwright-core not found: set PLAYWRIGHT_FROM'); process.exit(2); }

let passed = 0, failed = 0;
const ok = (name, cond, more = '') => { if (cond) passed++; else failed++; console.log(`${cond ? '\x1b[32mPASS' : '\x1b[31mFAIL'}\x1b[0m ${name}${!cond && more ? `  ${more}` : ''}`); };
const shot = async (page, name) => { if (shots) await page.screenshot({ path: join(shots, `${tag}-${name}.png`) }); };
const check = (table) => JSON.parse(execFileSync('php', [new URL('./phase-r-check.php', import.meta.url).pathname, `--site=${site}`, ...(table ? [`--table=${table}`] : [])], { encoding: 'utf8' }));

const t1 = tables.find((t) => t.name === 'PR1');
const before = check();
ok('integrity is clean before the test', before.integrity.ok, JSON.stringify(before.integrity));

const browser = await pw.chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
const errors = [];
try {
	// ---- the till, at tablet width ----
	const staffCtx = await browser.newContext(onPhone ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true } : { viewport: { width: 1180, height: 820 } });
	const staff = await staffCtx.newPage();
	staff.on('pageerror', (e) => errors.push(`staff: ${e.message}`));
	const store = { id: 'e2e-tables', name: 'E2E tables', baseUrl: pos.posStoreUrl, role: 'admin', createdAt: 0, capabilities: { pos: true, push: false, multivendor: false }, scopes: ['read', 'pos'] };
	await staffCtx.addInitScript(([s, token]) => {
		if (sessionStorage.getItem('seeded')) return;
		sessionStorage.setItem('seeded', '1');
		for (const k of Object.keys(localStorage)) if (k.startsWith('hk.')) localStorage.removeItem(k);
		localStorage.setItem('hk.data.stores', JSON.stringify([s]));
		localStorage.setItem('hk.data.activeStore', s.id);
		localStorage.setItem('hk.secret.token.' + s.id, token);
		localStorage.setItem('hk.locale', 'en');
	}, [store, pos.posToken]);
	await staff.goto(`${app}/#/pos`);
	await staff.getByRole('heading', { name: 'Open the till' }).waitFor({ timeout: 30000 });
	await staff.locator('.hk-pos-pickbtn', { hasText: pos.posRegister }).click();
	await staff.locator('.hk-pos-pickbtn', { hasText: pos.posOperator }).click();
	await staff.locator('input[type="password"]').fill(String(pos.posPin));
	await staff.getByRole('button', { name: 'Type the amount' }).click();
	await staff.locator('.hk-pos-cash .hk-pos-amount-input').fill('100');
	await staff.locator('.hk-pos-cash .hk-pos-amount-input').press('Enter');
	const tablesBtn = staff.locator('.hk-pos-tables-btn');
	await tablesBtn.waitFor({ timeout: 30000 });
	ok('the till offers Tables when the shop orders at the table', await tablesBtn.isVisible());
	await tablesBtn.click();
	await staff.locator('[data-table="PR1"]').click();
	await shot(staff, 'staff-1-free');
	await staff.getByRole('button', { name: 'Open the table' }).click();
	await staff.locator('.hk-tables-state.is-open').waitFor();
	ok('staff open table PR1', true);

	// ---- two phones ----
	const phone = async (name) => {
		const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
		const p = await ctx.newPage();
		p.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
		await p.goto(t1.url, { waitUntil: 'networkidle' });
		return p;
	};
	const sendRound = async (p, picks) => {
		// by dish: an added dish swaps its Add button for a stepper
		const dishes = p.locator('.rst-dish:not(.is-soldout)');
		for (const i of picks) await dishes.nth(i).locator('button.rst-add').click();
		await p.click('#rst-bar-btn');
		await p.click('#rst-send');
		await p.waitForSelector('#rst-ordered:not([hidden])');
		return Date.now();
	};
	const feed = staff.locator('.hk-tables-feed .hk-tables-round');
	const a = await phone('phone A');
	const b = await phone('phone B');
	await shot(a, 'guest-1-menu');
	const sentA = await sendRound(a, [0, 1]);
	await feed.first().waitFor({ timeout: 15000 });
	const lagA = Date.now() - sentA;
	ok(`the till shows phone A's round (${lagA} ms)`, lagA < 10000);
	const sentB = await sendRound(b, [1]);
	await staff.waitForFunction(() => document.querySelectorAll('.hk-tables-feed .hk-tables-round').length >= 2, null, { timeout: 15000 });
	const lagB = Date.now() - sentB;
	ok(`the till shows phone B's round (${lagB} ms)`, lagB < 10000);
	ok('the bar counts the rounds nobody has seen', (await staff.locator('.hk-pos-tables-n').textContent())?.trim() === '2');
	await shot(staff, 'staff-2-rounds');
	await a.waitForTimeout(300);
	await shot(a, 'guest-2-sent');
	// phone A sees what the whole table ordered once it looks again
	await a.reload({ waitUntil: 'networkidle' });
	ok('a phone sees both rounds of its table', (await a.locator('#rst-rounds > li').count()) === 2);

	// mark one seen and one served
	await feed.first().getByRole('button', { name: 'Mark seen' }).click();
	await staff.waitForFunction(() => document.querySelectorAll('.hk-tables-feed .hk-tables-round').length === 1);
	await staff.locator('.hk-tables-panel .hk-tables-round').first().getByRole('button', { name: 'Mark served' }).click();
	await staff.locator('.hk-tables-panel .hk-tables-status.is-served').first().waitFor();
	ok('rounds are marked seen and served', (await staff.locator('.hk-tables-feed .hk-tables-round').count()) === 0);
	await shot(staff, 'staff-3-panel');

	// phone B fills a basket it will try to send after the bill
	await b.locator('.rst-dish:not(.is-soldout) button.rst-add').first().click();

	// ---- the bill, one ticket ----
	await staff.locator('.hk-tables-panel').getByRole('button', { name: /^Pay the bill/ }).click();
	await staff.locator('.hk-pos-chip--table').waitFor();
	ok('the bill fills the sale, with the table on it', (await staff.locator('.hk-pos-chip--table').textContent()).includes('PR1'));
	const pay = staff.locator(onPhone ? '.hk-pos-phonebar .hk-btn--pri:not([disabled])' : 'button.hk-pos-pay:not([disabled])');
	await pay.waitFor({ timeout: 20000 });
	await shot(staff, 'staff-4-bill');
	await pay.click();
	const modal = staff.locator('.hk-modal');
	const exact = modal.locator('.hk-pos-quickbtn--exact');
	await (await exact.count() ? exact : modal.locator('.hk-pos-quickbtn').first()).click();
	await modal.getByRole('button', { name: 'Record the sale' }).click();
	const ticketNo = modal.locator('.hk-pos-ticketno');
	await ticketNo.waitFor({ timeout: 30000 });
	const number = ((await ticketNo.textContent()) ?? '').match(/[A-Z0-9]+-\d+/)?.[0] ?? '';
	await shot(staff, 'staff-5-paid');
	ok(`the bill is paid as ticket ${number}`, number !== '');
	const after = check(t1.id);
	ok('the table bill is paid with that ticket', after.tab?.tab_status === 'paid' && after.tab?.tab_ticket === number, JSON.stringify(after.tab));
	ok('one signed ticket pays it', after.tickets.length === 1 && after.tickets[0].ticket_number === number, JSON.stringify(after.tickets));
	ok('the journal has the sitting opened and paid', after.events.includes('tab_opened') && after.events.includes('tab_paid') && !after.events.includes('tab_anomaly'), after.events.join(','));
	ok('the ticket chain and the integrity check are clean', after.integrity.ok && after.integrity.tickets.errors === 0, JSON.stringify(after.integrity));
	await modal.getByRole('button', { name: /New sale|Next sale|Done/ }).first().click().catch(() => {});

	// ---- the closed table refuses ----
	await b.click('#rst-bar-btn');
	await b.click('#rst-send');
	await b.waitForFunction(() => /not open|closed/i.test(document.querySelector('#rst-notice')?.textContent ?? ''), null, { timeout: 10000 });
	ok('a phone sending after the bill is told the table is closed', true);
	await shot(b, 'guest-3-refused');
	const direct = await a.evaluate(async ([token, base]) => {
		const r = await fetch(`${base}index.php/hikashop-api/v1/table/${token}/rounds`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: 'exit-after-close', lines: [{ product: 1, quantity: 1 }] }) });
		return { status: r.status, body: await r.json().catch(() => null) };
	}, [t1.token, t1.url.split('index.php')[0].split('?')[0]]);
	ok('the shop refuses a round on the closed table', direct.status >= 400 && ['table_closed', 'not_joined'].includes(direct.body?.error?.code), JSON.stringify(direct));
	await a.reload({ waitUntil: 'networkidle' });
	await shot(a, 'guest-4-closed');
	ok('a phone opening the page again sees the table closed', /not open|closed/i.test(await a.locator('#rst-notice').textContent() ?? ''));
	await staff.locator('.hk-pos-tables-btn').click();
	await staff.locator('[data-table="PR1"]').click();
	ok('the till shows the table free again', await staff.locator('.hk-tables-state.is-free').isVisible());

	// close the till level, as the fixture opened it
	await staff.locator('.hk-tables-head .hk-iconbtn').click();
	await staff.getByRole('button', { name: 'Menu' }).click();
	await staff.getByRole('menuitem', { name: 'Close the till' }).click();
	const expected = (await staff.locator('dt', { hasText: 'Expected in the drawer' }).locator('xpath=following-sibling::dd').textContent()) ?? '';
	await staff.getByRole('button', { name: 'Type the amount' }).click();
	await staff.locator('.hk-pos-cash .hk-pos-amount-input').fill(expected.replace(/[^0-9.,-]/g, ''));
	await staff.getByRole('button', { name: 'Close the till' }).click();
	await staff.getByRole('heading', { name: 'The till is closed' }).waitFor({ timeout: 30000 });
	ok('the till closes', true);
} catch (e) {
	ok(`the run finished (${e.message.split('\n')[0]})`, false);
} finally {
	await browser.close();
}
ok('no page error on the till or the phones', errors.length === 0, errors.join(' | '));
console.log(`\n== ${tag}: ${passed} passed, ${failed} failed ==`);
process.exit(failed ? 1 : 0);
