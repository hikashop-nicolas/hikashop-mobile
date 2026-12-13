// Phase R exit test (hikashop _plans/inprogress/PHASE_R_PLAN.md) on a LOCAL TEST shop: staff open a table at the
// till and join a second one, phones get their codes and order (a dish with an option and a choice among them), a
// removed phone is refused, the bill of both tables is paid as one signed ticket and HikaShop order, old codes stop
// working, and a seated booking opens its tables. Needs the app's dev server and playwright-core.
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
const fixture = JSON.parse(readFileSync(arg('tables'), 'utf8'));
const tables = fixture.tables;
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
const check = (table, more = []) => JSON.parse(execFileSync('php', [new URL('./phase-r-check.php', import.meta.url).pathname, `--site=${site}`, ...(table ? [`--table=${table}`] : []), ...more], { encoding: 'utf8' }));

const t1 = tables.find((t) => t.name === 'PR1');
const t2 = tables.find((t) => t.name === 'PR2');
const apiBase = t1.url.split('index.php')[0].split('?')[0];
// a round sent straight to the shop with a phone's code
const post = (page, token, code, key) => page.evaluate(async ([tk, base, c, k]) => {
	const r = await fetch(`${base}index.php/hikashop-api/v1/table/${tk}/rounds`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ guest: c, key: k, lines: [{ product: 1, quantity: 1 }] }) });
	return { status: r.status, body: await r.json().catch(() => null) };
}, [token, apiBase, code, key]);
const codeOf = (page, token) => page.evaluate((tk) => { try { return JSON.parse(localStorage.getItem('hk.rst.' + tk) || '{}').guest || ''; } catch { return ''; } }, token);
const before = check();
ok('integrity is clean before the test', before.integrity.ok, JSON.stringify(before.integrity));

const browser = await pw.chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
const errors = [];
const pages = [];
try {
	// ---- the till, at tablet width ----
	const staffCtx = await browser.newContext(onPhone ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true } : { viewport: { width: 1180, height: 820 } });
	const staff = await staffCtx.newPage();
	staff.on('pageerror', (e) => errors.push(`staff: ${e.message}`));
	pages.push(['staff', staff]);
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
	// ---- joined tables: PR2 shares PR1's bill ----
	await staff.locator('#hk-tables-join').selectOption({ label: 'PR2' });
	await staff.locator('.hk-tables-joinform').getByRole('button', { name: 'Join' }).click();
	await staff.locator('#hk-tables-panel-h', { hasText: 'PR1 + PR2' }).waitFor({ timeout: 10000 });
	ok('staff join PR2 to PR1: one bill', true);

	const phone = async (name, url = t1.url) => {
		const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
		const p = await ctx.newPage();
		p.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
		pages.push([name, p]);
		await p.goto(url, { waitUntil: 'networkidle' });
		return p;
	};
	const plain = (p) => p.locator(`.rst-dish:not(.is-soldout):not([data-dish="${fixture.steak}"])`);
	const sendRound = async (p, picks) => {
		// by dish: an added dish swaps its Add button for a stepper
		for (const i of picks) await plain(p).nth(i).locator('button.rst-add').click();
		await p.click('#rst-bar-btn');
		await p.click('#rst-send');
		await p.waitForSelector('#rst-ordered:not([hidden])');
		return Date.now();
	};
	const feed = staff.locator('.hk-tables-feed .hk-tables-round');
	const a = await phone('phone A');
	const b = await phone('phone B');
	const codeA = await codeOf(a, t1.token);
	const codeB = await codeOf(b, t1.token);
	ok('each phone gets its own code of the sitting on its first visit', /^[0-9a-f]{16}\.[0-9a-f]{32}$/.test(codeA) && /^[0-9a-f]{16}\./.test(codeB) && codeA !== codeB);
	await shot(a, 'guest-1-menu');
	// phone A: the steak with fries and its cooking, and a plain dish
	await a.locator(`.rst-dish[data-dish="${fixture.steak}"] button.rst-add`).click();
	await a.locator('#rst-choose:not([hidden])').waitFor();
	await a.locator('#rst-choose-body input[data-option]').first().check();
	await a.locator('#rst-choose-body label', { hasText: 'Rare' }).locator('input').check();
	await shot(a, 'guest-1b-choices');
	await a.locator('#rst-choose-form button[type="submit"]').click();
	const sentA = await sendRound(a, [0]);
	await feed.first().waitFor({ timeout: 15000 });
	const lagA = Date.now() - sentA;
	ok(`the till shows phone A's round (${lagA} ms)`, lagA < 10000);
	const steakLine = staff.locator('.hk-tables-feed .hk-tables-dish', { hasText: 'PR Steak' });
	ok('the till shows the dish with its option and choice', /PR Fries/.test(await steakLine.first().textContent() ?? '') && /Rare/.test(await steakLine.first().textContent() ?? ''));
	const sentB = await sendRound(b, [1]);
	await staff.waitForFunction(() => document.querySelectorAll('.hk-tables-feed .hk-tables-round').length >= 2, null, { timeout: 15000 });
	const lagB = Date.now() - sentB;
	ok(`the till shows phone B's round (${lagB} ms)`, lagB < 10000);
	// phone C at PR2, the joined table, orders on the same bill
	const c = await phone('phone C', t2.url);
	ok('the joined table\'s page says it shares the bill', /PR1/.test(await c.locator('#rst-joined').textContent() ?? ''));
	await sendRound(c, [0]);
	await staff.waitForFunction(() => document.querySelectorAll('.hk-tables-feed .hk-tables-round').length >= 3, null, { timeout: 15000 });
	ok('a round from the joined table lands on the same tab', (await staff.locator('.hk-tables-feed .hk-tables-round', { hasText: 'PR2' }).count()) === 1);
	ok('the bar counts the rounds nobody has seen', (await staff.locator('.hk-pos-tables-n').textContent())?.trim() === '3');
	await shot(staff, 'staff-2-rounds');
	await a.waitForTimeout(300);
	await shot(a, 'guest-2-sent');
	await a.reload({ waitUntil: 'networkidle' });
	ok('a phone sees every round of its sitting', (await a.locator('#rst-rounds > li').count()) === 3);
	ok('a phone keeps its code across a reload', (await codeOf(a, t1.token)) === codeA);

	// staff take phone B off the table: its code stops working
	const phones = staff.locator('.hk-tables-phones li');
	ok('the panel lists the three phones', (await phones.count()) === 3);
	await shot(staff, 'staff-2b-phones');
	await phones.nth(1).getByRole('button', { name: 'Remove' }).click();
	await staff.locator('.hk-tables-phones li.is-removed').waitFor({ timeout: 10000 });
	const removed = await post(b, t1.token, codeB, 'exit-removed-0001');
	ok('a removed phone is refused', removed.status === 403 && removed.body?.error?.code === 'phone_removed', JSON.stringify(removed));
	await b.reload({ waitUntil: 'networkidle' });
	ok('the removed phone is told so', /off the table/i.test(await b.locator('#rst-notice').textContent() ?? ''));
	await shot(b, 'guest-2c-removed');

	// mark them seen, one served
	for (let i = 0; i < 3; i++) {
		await feed.first().getByRole('button', { name: 'Mark seen' }).click();
		await staff.waitForFunction((n) => document.querySelectorAll('.hk-tables-feed .hk-tables-round').length === n, 2 - i);
	}
	await staff.locator('.hk-tables-panel .hk-tables-round').first().getByRole('button', { name: 'Mark served' }).click();
	await staff.locator('.hk-tables-panel .hk-tables-status.is-served').first().waitFor();
	ok('rounds are marked seen and served', (await staff.locator('.hk-tables-feed .hk-tables-round').count()) === 0);
	await shot(staff, 'staff-3-panel');

	// PR2 leaves the joined bill before it is paid: its round stays on it
	await staff.locator('.hk-tables-join').getByRole('button', { name: 'Unjoin PR2' }).click();
	await staff.locator('#hk-tables-panel-h', { hasText: /^Table PR1$/ }).waitFor({ timeout: 10000 });
	ok('PR2 is taken out, its round stays on the bill', (await staff.locator('.hk-tables-panel .hk-tables-round').count()) === 3);

	// phone A fills a basket it will try to send after the bill
	await plain(a).first().locator('button.rst-add').click();
	ok('a phone keeps a basket to send later', await a.locator('#rst-bar').isVisible());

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
	const steakRow = after.order_lines.find((l) => Number(l.product_id) === fixture.steak);
	const friesRow = after.order_lines.find((l) => Number(l.product_id) === fixture.fries);
	ok('the HikaShop order has the steak with its cooking, and the fries', steakRow?.prcooking === 'rare' && Number(friesRow?.order_product_quantity) === 1, JSON.stringify(after.order_lines));
	// the shop's own prices (18 and 4 in the fixture, with whatever discount or tax the shop applies to both)
	const sp = Number(steakRow?.order_product_price), fp = Number(friesRow?.order_product_price);
	ok('the order prices the steak and its option by the shop\'s own prices', sp > 0 && fp > 0 && Math.abs(sp / fp - 18 / 4) < 0.01, JSON.stringify(after.order_lines));
	ok('the order has the dishes of all three rounds', after.order_lines.length === 4, JSON.stringify(after.order_lines));
	await modal.getByRole('button', { name: /New sale|Next sale|Done/ }).first().click().catch(() => {});

	// ---- the closed table refuses, and the old codes stop ----
	await a.click('#rst-bar-btn');
	await a.click('#rst-send');
	await a.waitForFunction(() => /not open|closed/i.test(document.querySelector('#rst-basket-list .rst-guest__notice')?.textContent ?? document.querySelector('#rst-notice')?.textContent ?? ''), null, { timeout: 10000 });
	ok('a phone sending after the bill is told the table is closed', true);
	await shot(a, 'guest-3-refused');
	const direct = await post(a, t1.token, codeA, 'exit-after-close');
	ok('the shop refuses a round on the paid table', direct.status >= 400 && direct.body?.error?.code === 'table_closed', JSON.stringify(direct));
	await staff.locator('.hk-pos-tables-btn').click();
	await staff.locator('[data-table="PR1"]').click();
	ok('the till shows the table free again', await staff.locator('.hk-tables-state.is-free').isVisible());
	await staff.getByRole('button', { name: 'Open the table' }).click();
	await staff.locator('.hk-tables-state.is-open').waitFor();
	const stale = await post(a, t1.token, codeA, 'exit-new-sitting');
	ok('the code of the paid sitting is refused on the next one', stale.status === 409 && stale.body?.error?.code === 'tab_changed', JSON.stringify(stale));
	await a.reload({ waitUntil: 'networkidle' });
	await shot(a, 'guest-4-stale');
	ok('the phone is offered to join the new sitting', (await a.locator('#rst-notice button').count()) === 1);
	await staff.locator('.hk-tables-panel').getByRole('button', { name: 'Close the table' }).click();
	await staff.locator('.hk-tables-state.is-free').waitFor();

	// ---- a booking seated: its tables open, joined ----
	const seat = check(0, [`--seat=${fixture.line}`]).seat;
	ok('a booking seated opens its two tables on one bill', seat?.set && seat.tables.join('+') === 'PR2+PR3', JSON.stringify(seat));
	await staff.locator('[data-table="PR3"]').click();
	await staff.locator('#hk-tables-panel-h', { hasText: 'PR2 + PR3' }).waitFor({ timeout: 10000 });
	ok('the till shows the seated tables open and joined', (await staff.locator('.hk-tables-panel dd', { hasText: '5' }).count()) >= 1);
	await shot(staff, 'staff-6-seated');
	await staff.locator('.hk-tables-panel').getByRole('button', { name: 'Close the table' }).click();
	await staff.locator('.hk-tables-state.is-free').waitFor();

	// ==== round 3: the kitchen display, split bills, tips, paying at the table ====
	const toTables = async () => {
		if (await staff.locator('.hk-tables').count() === 0) await staff.locator('.hk-pos-tables-btn').click();
		await staff.locator('[data-table="PR1"]').click();
	};
	// a sale made from the cart at the till: cash exact, or card exact with a tip
	const tillSale = async (shotName, { card = false, tip = '' } = {}) => {
		const payBtn = staff.locator(onPhone ? '.hk-pos-phonebar .hk-btn--pri:not([disabled])' : 'button.hk-pos-pay:not([disabled])');
		await payBtn.waitFor({ timeout: 20000 });
		await payBtn.click();
		const m = staff.locator('.hk-modal');
		if (tip) await m.locator('.hk-pos-tips button', { hasText: tip }).click();
		if (card) await m.getByRole('tab', { name: 'Card', exact: true }).click();
		const ex = m.locator('.hk-pos-quickbtn--exact');
		await (await ex.count() ? ex : m.locator('.hk-pos-quickbtn').first()).click();
		if (shotName) await shot(staff, shotName);
		await m.getByRole('button', { name: 'Record the sale' }).click();
		const no = m.locator('.hk-pos-ticketno');
		await no.waitFor({ timeout: 30000 });
		const n = ((await no.textContent()) ?? '').match(/[A-Z0-9]+-\d+/)?.[0] ?? '';
		await m.getByRole('button', { name: /New sale|Next sale|Done/ }).first().click().catch(() => {});
		return n;
	};
	await toTables();
	await staff.getByRole('button', { name: 'Open the table' }).click();
	await staff.locator('.hk-tables-state.is-open').waitFor();
	const d = await phone('phone D');
	const e = await phone('phone E');
	await sendRound(d, [0, 1]);
	await sendRound(e, [0, 1]);
	await staff.waitForFunction(() => document.querySelectorAll('.hk-tables-panel .hk-tables-round').length >= 2, null, { timeout: 15000 });

	// the kitchen: started, then ready, and the till hears it
	const kctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
	const kitchen = await kctx.newPage();
	kitchen.on('pageerror', (x) => errors.push(`kitchen: ${x.message}`));
	pages.push(['kitchen', kitchen]);
	await kitchen.goto(fixture.kitchen, { waitUntil: 'networkidle' });
	// the newest card: this sitting's last round (rounds of earlier sittings not served stay on the screen)
	await kitchen.locator('.rst-kds-card').first().waitFor({ timeout: 15000 });
	const roundId = await kitchen.locator('.rst-kds-card').last().getAttribute('data-round');
	const card = kitchen.locator(`.rst-kds-card[data-round="${roundId}"]`);
	ok('the kitchen screen shows the rounds sent', (await kitchen.locator('.rst-kds-card').count()) >= 2);
	await card.locator('.rst-kds-btn--start').click();
	await kitchen.locator(`.rst-kds-card--started[data-round="${roundId}"]`).waitFor({ timeout: 10000 });
	await shot(kitchen, 'kitchen-1-started');
	await staff.locator('.hk-tables-prep.is-started').first().waitFor({ timeout: 15000 });
	ok('the till sees a round started in the kitchen', true);
	await card.locator('.rst-kds-btn--ready').click();
	await staff.locator('.hk-pos-tables-n.is-ready').waitFor({ timeout: 15000 });
	ok('ready in the kitchen: the till shows it ready', (await staff.locator('.hk-tables-readyfeed .hk-tables-round').count()) >= 1);
	await shot(kitchen, 'kitchen-2-ready');
	await shot(staff, 'staff-7-ready');

	// split by dishes: one of the first dish, paid in cash
	await staff.locator('.hk-tables-panel').getByRole('button', { name: 'Split the bill' }).click();
	await staff.locator('.hk-tables-split').waitFor();
	await staff.locator('.hk-tables-splitlines li').first().getByRole('button', { name: 'More' }).click();
	await shot(staff, 'staff-8-split-items');
	await staff.getByRole('button', { name: 'Pay these dishes' }).click();
	await staff.locator('.hk-pos-chip--table', { hasText: 'dishes' }).waitFor();
	const p1 = await tillSale('staff-9-items-tender');
	let st = check(t1.id);
	ok(`a part by dishes is its own ticket ${p1}, the table stays open`, p1 !== '' && st.parts.length === 1 && st.parts[0].part_kind === 'items' && st.tab.tab_status === 'open', JSON.stringify(st.parts));

	// an equal share, by card with a 10 % tip
	await toTables();
	await staff.locator('.hk-tables-panel').getByRole('button', { name: 'Split the bill' }).click();
	await staff.getByRole('tab', { name: 'Equal shares' }).click();
	await shot(staff, 'staff-10-split-equal');
	await staff.getByRole('button', { name: 'Pay one share' }).click();
	await staff.locator('.hk-pos-chip--table', { hasText: 'share' }).waitFor();
	await staff.locator('.hk-pos-totals', { hasText: 'Left after this share' }).waitFor({ timeout: 20000 });
	await shot(staff, 'staff-11-share-cart');
	const p2 = await tillSale('staff-12-tip', { card: true, tip: '10 %' });
	st = check(t1.id);
	const t2k = st.tickets.find((x) => x.ticket_number === p2);
	ok(`an equal share is ticket ${p2}, signed as a share with a card tip`, !!t2k?.share && t2k.tips.length === 1 && t2k.tips[0].type === 'card_external', JSON.stringify(t2k));
	const tipRow = st.tenders.find((x) => x.ticket_number === p2 && Number(x.tender_tip) > 0);
	ok('the tip is on the card tender, outside the ticket total', !!tipRow && Math.abs(Number(tipRow.tender_amount) - Number(t2k.ticket_total) - Number(tipRow.tender_tip)) < 0.00001, JSON.stringify(st.tenders));

	// refund of one part: the share, without restocking
	await staff.locator('.hk-tables-head .hk-iconbtn').click().catch(() => {});
	await staff.getByRole('button', { name: 'Menu' }).click();
	await staff.getByRole('menuitem', { name: 'Refund a sale' }).click();
	await staff.getByLabel('Ticket number').fill(p2);
	await staff.getByRole('button', { name: 'Find' }).click();
	await staff.getByRole('button', { name: 'Everything' }).click();
	ok('a share is refunded without restocking', !(await staff.locator('.hk-pos-check input').isChecked()) && await staff.locator('.hk-pos-check input').isDisabled());
	const refundBtn = staff.locator('button.hk-pos-big:not([disabled])', { hasText: /Refund\s/ });
	await refundBtn.waitFor({ timeout: 20000 });
	await shot(staff, 'staff-13-refund-share');
	await refundBtn.click();
	await staff.getByText(/Refund .+ recorded/).waitFor({ timeout: 30000 });
	ok('the refund of one part is recorded', true);
	await staff.getByRole('button', { name: 'Back to selling' }).click();
	await staff.locator('.hk-pos-tables-btn').waitFor({ timeout: 30000 });

	// two phones paying the rest at once: one holds it, the other is told to wait
	const codeD = await codeOf(d, t1.token), codeE = await codeOf(e, t1.token);
	const payPost = (p, c, k) => p.evaluate(async ([tk, base, cc, kk, m]) => {
		const r = await fetch(`${base}index.php/hikashop-api/v1/table/${tk}/pay`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Table-Guest': cc }, body: JSON.stringify({ key: kk, all: true, method: m }) });
		return { status: r.status, body: await r.json().catch(() => null) };
	}, [t1.token, apiBase, c, k, fixture.payment]);
	const [r1, r2] = await Promise.all([payPost(d, codeD, 'race-payer-0001'), payPost(e, codeE, 'race-payer-0002')]);
	const won = [r1, r2].filter((r) => r.status === 200), lost = [r1, r2].filter((r) => r.status === 409 && r.body?.error?.code === 'payment_pending');
	ok('two phones paying at once: one payment, the other waits', won.length === 1 && lost.length === 1, JSON.stringify([r1, r2]));
	await toTables();
	const paying = staff.locator('.hk-tables-paying');
	await paying.waitFor({ timeout: 15000 });
	ok('the till sees the table being paid online and holds its own sale', await staff.locator('.hk-tables-panel-acts .hk-btn--pri').isDisabled());
	await shot(staff, 'staff-14-paying-online');
	await paying.getByRole('button', { name: 'Cancel that payment' }).click();
	await paying.waitFor({ state: 'detached', timeout: 15000 });
	ok('staff cancel a payment a phone left', true);

	// phone D pays the rest from its page with a tip, through the shop's check method
	await d.reload({ waitUntil: 'networkidle' });
	await d.locator('#rst-pay-btn:not([hidden])').click();
	await d.locator('#rst-pay-go:not([disabled])').waitFor({ timeout: 15000 });
	await d.locator('.rst-pay__tips button[data-pct="5"]').click();
	await shot(d, 'guest-5-pay');
	await d.click('#rst-pay-go');
	await d.waitForURL(/payment[=-]\d+/, { timeout: 45000 });
	await d.waitForLoadState('networkidle');
	await shot(d, 'guest-6-paid');
	ok('back from paying, the phone is on its table\'s page', /task=table/.test(d.url()) || /\/table/.test(d.url()));
	await d.locator('#rst-notice', { hasText: /Payment received|confirmed/ }).waitFor({ timeout: 30000 }).catch(() => {});
	ok('the phone is told the payment arrived', /Payment received/.test(await d.locator('#rst-notice').textContent() ?? ''), await d.locator('#rst-notice').textContent());
	// the till signs its ticket by itself
	await staff.locator('.hk-pos-tables-btn').waitFor();
	await staff.waitForFunction(() => /paid online at a table/.test(document.body.textContent ?? ''), null, { timeout: 30000 }).catch(() => {});
	let waited = 0;
	while (check(t1.id).tab?.tab_status !== 'paid' && waited++ < 20) await staff.waitForTimeout(1000);
	st = check(t1.id);
	const online = st.tickets.find((x) => x.tenders.some((y) => y.type === 'online'));
	ok('the online payment is a signed share ticket with an online tender and its tip', !!online?.share && online.tips[0]?.type === 'online', JSON.stringify(st.tickets));
	ok('the table closes when the rest is paid', st.tab?.tab_status === 'paid' && st.parts.length === 3, JSON.stringify([st.tab, st.parts]));
	ok('one payment paid with its ticket, the other cancelled', st.payments.filter((x) => x.payment_status === 'paid' && x.payment_ticket).length === 1 && st.payments.filter((x) => x.payment_status === 'cancelled').length === 1, JSON.stringify(st.payments));
	ok('the chain and the integrity check stay clean', st.integrity.ok, JSON.stringify(st.integrity));
	await shot(staff, 'staff-15-closed');

	// the X report keeps tips apart
	await staff.locator('.hk-tables-head .hk-iconbtn').click().catch(() => {});
	await staff.getByRole('button', { name: 'Menu' }).click();
	await staff.getByRole('menuitem', { name: 'X report' }).click();
	await staff.getByText(/Tip \(\d+\)/).first().waitFor({ timeout: 20000 });
	ok('the X report lists tips apart from the tenders', (await staff.getByText(/Tip \(\d+\)/).count()) >= 1);
	await shot(staff, 'staff-16-xreport');
	await staff.getByRole('button', { name: /Back/ }).first().click();
	await staff.locator('.hk-pos-tables-btn').click();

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
	for (const [name, p] of pages) await shot(p, `fail-${name.replace(/\W+/g, '-')}`).catch(() => {});
} finally {
	await browser.close();
}
ok('no page error on the till or the phones', errors.length === 0, errors.join(' | '));
console.log(`\n== ${tag}: ${passed} passed, ${failed} failed ==`);
process.exit(failed ? 1 : 0);
