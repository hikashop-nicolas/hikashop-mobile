// Card terminal exit test (hikashop _plans/inprogress/POS_CARD_TERMINALS_PLAN.md) on a LOCAL TEST shop with the
// Stripe stand-in or Stripe test mode and a simulated reader: a full card sale, a decline then a second card, a
// cancel then cash, a tip on the card, a share of a table's bill, a refund to the card, lost answers that never
// charge twice, and training, which simulates and asks no reader. Needs the app's dev server and playwright-core.
//
//   php tools/pos-fixture.php --site=S --url=U > pos.json
//   php tools/phase-r-fixture.php --site=S --url=U > tables.json
//   php ../hikashop/plugins/plg_hikashoppayment_stripecheckout/tests/terminal_setup.php --site=S
//   node tools/card-exit.mjs --site=S --pos=pos.json --tables=tables.json --app=http://localhost:5173 [--standin-state=F] [--shots=dir]
//
// On Stripe's test mode, run it under the Atlas wrapper (php ~/dev/atlas/bin/sandbox-env.php stripe-terminal -- node ...):
// the charges are then counted from Stripe with SANDBOX_SECRET_KEY. The device token in pos.json and the key are
// only handed to the browser and to Stripe, never printed.
import { readFileSync, mkdirSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const arg = (n, d) => { const a = process.argv.find((x) => x.startsWith(`--${n}=`)); return a ? a.slice(n.length + 3) : d; };
const site = arg('site');
const pos = JSON.parse(readFileSync(arg('pos'), 'utf8'));
const fixture = JSON.parse(readFileSync(arg('tables'), 'utf8'));
const app = arg('app', 'http://localhost:5173');
const shots = arg('shots', '');
// the stand-in's state file: lets the test count what the "provider" charged
const standinState = arg('standin-state', '');
const tag = site.split('/').pop();
if (shots) mkdirSync(shots, { recursive: true });

let pw;
for (const from of [import.meta.url, process.env.PLAYWRIGHT_FROM && join(process.env.PLAYWRIGHT_FROM, 'x.js')].filter(Boolean)) {
	try { pw = createRequire(from)('playwright-core'); break; } catch { /* next */ }
}
if (!pw) { console.error('playwright-core not found: set PLAYWRIGHT_FROM'); process.exit(2); }

let passed = 0, failed = 0;
const ok = (name, cond, more = '') => { if (cond) passed++; else failed++; console.log(`${cond ? '\x1b[32mPASS' : '\x1b[31mFAIL'}\x1b[0m ${name}${!cond && more ? `  ${more}` : ''}`); };
const shot = async (page, name) => { if (shots) await page.screenshot({ path: join(shots, `${tag}-${name}.png`) }); };
const since = Math.floor(Date.now() / 1000) - 2;
const check = () => JSON.parse(execFileSync('php', [new URL('./card-check.php', import.meta.url).pathname, `--site=${site}`, `--since=${since}`], { encoding: 'utf8' }));
// what the provider charged for this test: payment intents with a card row of the shop, oldest first
const stripeKey = process.env.SANDBOX_SECRET_KEY ?? '';
const charged = async () => {
	if (stripeKey.startsWith('sk_test_') && !standinState) {
		const out = [];
		let after = '';
		for (let i = 0; i < 10; i++) {
			const r = await fetch(`https://api.stripe.com/v1/payment_intents?limit=100&created[gte]=${since}${after ? `&starting_after=${after}` : ''}`, { headers: { Authorization: `Bearer ${stripeKey}` } });
			const j = await r.json();
			out.push(...(j.data ?? []));
			if (!j.has_more || !j.data?.length) break;
			after = j.data[j.data.length - 1].id;
		}
		// the account may serve other shops: only this shop's payments
		const mine = new Set(check().cards.map((c) => c.card_payment_id));
		return out.filter((p) => mine.has(p.id)).reverse();
	}
	if (!standinState || !existsSync(standinState)) return null;
	const s = JSON.parse(readFileSync(standinState, 'utf8'));
	return Object.values(s.pi ?? {}).filter((p) => Number(p.metadata?.hk_card ?? 0) > 0);
};
const chargedBefore = (await charged())?.length ?? 0;
const newCharges = async () => ((await charged()) ?? []).slice(chargedBefore);

const t1 = fixture.tables.find((t) => t.name === 'PR1');
const browser = await pw.chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
const errors = [];
const pages = [];
try {
	const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 } });
	const staff = await ctx.newPage();
	staff.on('pageerror', (e) => errors.push(`till: ${e.message}`));
	if (process.env.CARD_EXIT_DEBUG) staff.on('console', (msg) => console.log('console', msg.type(), msg.text().slice(0, 300)));
	if (process.env.CARD_EXIT_DEBUG) staff.on('response', (r) => { if (r.url().includes('hikashop-api') && r.status() >= 400) console.log('http', r.status(), r.url().split('v1/')[1]); });
	pages.push(['till', staff]);
	const store = { id: 'e2e-cards', name: 'E2E cards', baseUrl: pos.posStoreUrl, role: 'admin', createdAt: 0, capabilities: { pos: true, push: false, multivendor: false }, scopes: ['read', 'pos'] };
	await ctx.addInitScript(([s, token]) => {
		if (sessionStorage.getItem('seeded')) return;
		sessionStorage.setItem('seeded', '1');
		for (const k of Object.keys(localStorage)) if (k.startsWith('hk.') || k.startsWith('hk-pos')) localStorage.removeItem(k);
		localStorage.setItem('hk.data.stores', JSON.stringify([s]));
		localStorage.setItem('hk.data.activeStore', s.id);
		localStorage.setItem('hk.secret.token.' + s.id, token);
		localStorage.setItem('hk.locale', 'en');
	}, [store, pos.posToken]);
	await staff.goto(`${app}/#/pos`);
	await staff.getByRole('heading', { name: 'Open the till' }).waitFor({ timeout: 30000 });
	await staff.locator('.hk-pos-pickbtn', { hasText: pos.posRegister }).click();
	// exact: another register's button may say "Open by <operator>"
	await staff.locator('.hk-pos-pickbtn').filter({ has: staff.getByText(pos.posOperator, { exact: true }) }).click();
	await staff.locator('input[type="password"]').fill(String(pos.posPin));
	await staff.getByRole('button', { name: 'Type the amount' }).click();
	await staff.locator('.hk-pos-cash .hk-pos-amount-input').fill('100');
	await staff.locator('.hk-pos-cash .hk-pos-amount-input').press('Enter');
	await staff.locator('.hk-pos-tile-price').first().waitFor({ timeout: 30000 });

	const m = staff.locator('.hk-modal');
	// a priced tile into the cart, tapped again if the till was busy re-rendering
	const addItem = async () => {
		const tile = staff.locator('.hk-pos-tile').filter({ hasNot: staff.getByText('Choose a variant') }).filter({ hasNot: staff.getByText('Out of stock') }).filter({ has: staff.locator('.hk-pos-tile-price') }).first();
		for (let i = 0; i < 3; i++) {
			await tile.click();
			if (await staff.locator('button.hk-pos-pay:not([disabled])').waitFor({ timeout: 8000 }).then(() => true, () => false)) return;
		}
	};
	const openTender = async () => {
		const pay = staff.locator('button.hk-pos-pay:not([disabled])');
		await pay.waitFor({ timeout: 20000 });
		await pay.click();
		await m.locator('.hk-pos-tender').waitFor();
	};
	// the card tab, the exact amount, then the reader's charge button
	const toReader = async () => {
		await m.getByRole('tab', { name: 'Card reader' }).click();
		await m.locator('.hk-pos-quickbtn--exact').click();
		await m.getByRole('button', { name: /^Charge / }).click();
		await m.getByText(/Present the card on/).waitFor({ timeout: 20000 });
	};
	const present = async (card) => m.locator('.hk-pos-card-test').getByRole('button', { name: card, exact: true }).click();
	const record = async () => {
		await m.getByRole('button', { name: /Record the (sale|training)/ }).click();
		const no = m.locator('.hk-pos-ticketno');
		await no.waitFor({ timeout: 30000 });
		return ((await no.textContent()) ?? '').match(/[A-Z0-9]+-F?\d+/)?.[0] ?? '';
	};
	const next = async () => m.getByRole('button', { name: 'Next sale' }).click();
	const receiptText = async () => {
		await m.getByRole('button', { name: 'Print the receipt' }).click();
		const paper = staff.locator('[data-testid="pos-receipt"]');
		await paper.waitFor({ timeout: 20000 });
		const text = (await paper.textContent()) ?? '';
		return text;
	};

	// ---- 1. a full sale by card ----
	await addItem();
	await openTender();
	ok('the tender offers the card reader', await m.getByRole('tab', { name: 'Card reader' }).waitFor({ timeout: 15000 }).then(() => true, () => false));
	await shot(staff, '01-tender');
	await m.getByRole('tab', { name: 'Card reader' }).click();
	await m.locator('.hk-pos-quickbtn--exact').click();
	await shot(staff, '02-reader');
	await m.getByRole('button', { name: /^Charge / }).click();
	await m.getByText(/Present the card on/).waitFor({ timeout: 20000 });
	await shot(staff, '03-waiting');
	await present('Visa');
	await m.locator('.hk-pos-payments', { hasText: '4242' }).waitFor({ timeout: 20000 });
	await shot(staff, '04-taken');
	const s1 = await record();
	ok(`a card sale is ticket ${s1}`, /-\d+$/.test(s1));
	const r1 = await receiptText();
	await shot(staff, '05-receipt');
	ok('the receipt prints the card, its last digits and the authorisation', /4242/.test(r1) && /Auth\.\s*\d{6}/.test(r1), r1.slice(0, 400));
	await staff.keyboard.press('Escape');
	await staff.locator('[data-testid="pos-receipt"]').waitFor({ state: 'detached', timeout: 5000 }).catch(async () => { await staff.getByRole('button', { name: /Close|Done/ }).last().click().catch(() => {}); });
	await next().catch(() => {});
	let st = check();
	const c1 = st.cards.find((c) => c.ticket_number === s1);
	ok('the shop holds the card payment, captured and on the ticket', c1?.card_state === 'captured' && c1.card_last4 === '4242', JSON.stringify(st.cards));

	// ---- 2. a decline, then a second card on the same payment ----
	await addItem();
	await openTender();
	await toReader();
	await present('Declined card');
	await m.getByText('The card was declined.').waitFor({ timeout: 20000 });
	await shot(staff, '06-declined');
	ok('a declined card says so', true);
	await m.getByRole('button', { name: 'Present a card again' }).click();
	await m.getByText(/Present the card on/).waitFor({ timeout: 20000 });
	await present('Mastercard');
	await m.locator('.hk-pos-payments', { hasText: '4444' }).waitFor({ timeout: 20000 });
	const s2 = await record();
	await next();
	st = check();
	const c2 = st.cards.filter((c) => c.ticket_number === s2);
	ok(`after a decline the second card pays ${s2} on one payment`, c2.length === 1 && c2[0].card_last4 === '4444', JSON.stringify(st.cards));

	// ---- 3. a cancel on the reader, then cash ----
	await addItem();
	await openTender();
	await toReader();
	await m.getByRole('button', { name: 'Cancel the payment' }).click();
	await m.getByText('The payment was cancelled.').waitFor({ timeout: 20000 });
	await shot(staff, '07-cancelled');
	await m.getByRole('button', { name: 'Other payment' }).click();
	await m.getByRole('tab', { name: 'Cash' }).click();
	await m.locator('.hk-pos-quickbtn--exact').click();
	const s3 = await record();
	await next();
	st = check();
	ok(`a cancelled card payment is on no ticket, the sale ${s3} is paid in cash`, st.cards.some((c) => c.card_state === 'cancelled' && !c.ticket_number) && !st.tenders.some((x) => x.ticket_number === s3), JSON.stringify(st.cards.slice(-2)));

	// ---- 4. a tip on the card ----
	await addItem();
	await openTender();
	await m.locator('.hk-pos-tips button', { hasText: '10 %' }).click();
	await m.getByRole('tab', { name: 'Card reader' }).click();
	await m.locator('.hk-pos-quickbtn--exact').click();
	await m.getByText(/Tip included/).waitFor();
	await shot(staff, '08-tip');
	await m.getByRole('button', { name: /^Charge / }).click();
	await present('Visa');
	await m.locator('.hk-pos-payments', { hasText: '4242' }).waitFor({ timeout: 20000 });
	const s4 = await record();
	await next();
	st = check();
	const tip4 = st.tenders.find((x) => x.ticket_number === s4);
	ok(`the tip rides on the card tender of ${s4}, outside the ticket total`, !!tip4 && Number(tip4.tender_tip) > 0 && Math.abs(Number(tip4.tender_amount) - Number(tip4.ticket_total) - Number(tip4.tender_tip)) < 0.00001, JSON.stringify(tip4));
	const card4 = st.cards.find((c) => c.ticket_number === s4);
	ok('the reader was asked for the bill and its tip', !!card4 && Math.abs(Number(card4.card_amount) - Number(tip4?.tender_amount)) < 0.00001 && Number(card4.card_tip) > 0, JSON.stringify(card4));

	// ---- 5. a lost answer: the card payment and the ticket are answered again, never charged twice ----
	await addItem();
	await openTender();
	let lostStart = 0;
	await staff.route('**/pos/card/payments', async (route) => {
		if (route.request().method() === 'POST' && lostStart++ === 0) { await route.fetch(); await route.abort('connectionreset'); return; }
		await route.continue();
	});
	await toReader();
	await present('Visa');
	await m.locator('.hk-pos-payments', { hasText: '4242' }).waitFor({ timeout: 20000 });
	await staff.unroute('**/pos/card/payments');
	let lostSale = 0;
	await staff.route('**/pos/sales', async (route) => {
		if (route.request().method() === 'POST' && lostSale++ === 0) { await route.fetch(); await route.abort('connectionreset'); return; }
		await route.continue();
	});
	const s5 = await record();
	await staff.unroute('**/pos/sales');
	await next();
	// the queue sends the same ticket again: wait until it is answered
	await staff.waitForFunction(() => !document.querySelector('.hk-pos-queue-n'), null, { timeout: 30000 }).catch(() => {});
	st = check();
	const c5 = st.cards.filter((c) => c.ticket_number && c.ticket_number.replace(/^.*-/, '') === s5.replace(/^.*-/, ''));
	ok(`a lost answer is sent again: one card payment, one ticket (${s5})`, lostStart >= 2 && c5.length === 1 && st.tenders.filter((x) => x.ticket_number === c5[0]?.ticket_number).length === 1, JSON.stringify({ lostStart, lostSale, c5 }));
	const ch = await newCharges();
	if (ch.length) ok('the provider charged each sale once', ch.filter((p) => p.status === 'succeeded').length === st.cards.filter((c) => c.card_kind === 'payment' && ['captured'].includes(c.card_state)).length, JSON.stringify(ch.map((p) => [p.metadata.hk_card, p.status])));

	// ---- 6. a refund to the card ----
	await staff.getByRole('button', { name: 'Menu' }).click();
	await staff.getByRole('menuitem', { name: 'Refund a sale' }).click();
	await staff.getByLabel('Ticket number').fill(s1);
	await staff.getByRole('button', { name: 'Find' }).click();
	await staff.getByRole('button', { name: 'Everything' }).click();
	await staff.getByRole('radio', { name: 'Card reader' }).click();
	await staff.getByText(/Back to visa/i).waitFor({ timeout: 10000 });
	const refundBtn = staff.locator('button.hk-pos-big:not([disabled])', { hasText: /Refund\s/ });
	await refundBtn.waitFor({ timeout: 20000 });
	await shot(staff, '09-refund');
	await refundBtn.click();
	await staff.getByText(/Refund .+ recorded/).waitFor({ timeout: 30000 });
	await shot(staff, '10-refunded');
	st = check();
	const rf = st.cards.find((c) => c.card_kind === 'refund' && c.card_parent_id === c1?.card_id);
	ok('the money went back to the card and the refund ticket names it', rf?.card_state === 'refunded' && !!rf.ticket_number, JSON.stringify(st.cards.filter((c) => c.card_kind === 'refund')));
	await staff.getByRole('button', { name: 'Back to selling' }).click();

	// ---- 7. a share of a table's bill, by card ----
	const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
	const phone = await phoneCtx.newPage();
	pages.push(['phone', phone]);
	await staff.locator('.hk-pos-tables-btn').click();
	await staff.locator('[data-table="PR1"]').click();
	await staff.getByRole('button', { name: 'Open the table' }).click();
	await staff.locator('.hk-tables-state.is-open').waitFor();
	await phone.goto(t1.url, { waitUntil: 'networkidle' });
	await phone.locator(`.rst-dish:not(.is-soldout):not([data-dish="${fixture.steak}"]) button.rst-add`).first().click();
	await phone.locator(`.rst-dish:not(.is-soldout):not([data-dish="${fixture.steak}"]) button.rst-add`).first().click().catch(() => {});
	await phone.click('#rst-bar-btn');
	await phone.click('#rst-send');
	await phone.waitForSelector('#rst-ordered:not([hidden])');
	await staff.locator('.hk-tables-panel .hk-tables-round').first().waitFor({ timeout: 15000 });
	await staff.locator('.hk-tables-panel').getByRole('button', { name: 'Split the bill' }).click();
	await staff.getByRole('tab', { name: 'Equal shares' }).click();
	await staff.getByRole('button', { name: 'Pay one share' }).click();
	await staff.locator('.hk-pos-totals', { hasText: 'Left after this share' }).waitFor({ timeout: 20000 });
	await openTender();
	await toReader();
	await present('Visa');
	await m.locator('.hk-pos-payments', { hasText: '4242' }).waitFor({ timeout: 20000 });
	await shot(staff, '11-share');
	const s7 = await record();
	await m.getByRole('button', { name: /New sale|Next sale|Done/ }).first().click().catch(() => {});
	st = check();
	ok(`a share of the table's bill is paid by card on ticket ${s7}`, st.cards.some((c) => c.ticket_number === s7 && c.card_state === 'captured'), JSON.stringify(st.cards.slice(-1)));
	// the rest in cash, so the table closes
	if (await staff.locator('.hk-tables').count() === 0) await staff.locator('.hk-pos-tables-btn').click();
	await staff.locator('[data-table="PR1"]').click();
	await staff.locator('.hk-tables-panel').getByRole('button', { name: /^Pay the rest/ }).click({ timeout: 30000 });
	await openTender();
	await m.getByRole('tab', { name: 'Cash' }).click();
	await m.locator('.hk-pos-quickbtn--exact').click();
	const rest = await record();
	await m.getByRole('button', { name: /New sale|Next sale|Done/ }).first().click().catch(() => {});
	ok(`the rest of the bill is paid in cash on ${rest}`, /-\d+$/.test(rest));
	if (await staff.locator('.hk-tables').count()) await staff.locator('.hk-tables-head .hk-iconbtn').click().catch(() => {});
	await staff.locator('button.hk-pos-pay').waitFor({ timeout: 20000 });

	// ---- 8. training: simulated on the till, no reader asked ----
	const before = (await newCharges()).length;
	await staff.getByRole('button', { name: 'Menu' }).click();
	await staff.getByRole('menuitemcheckbox', { name: 'Start training' }).click();
	await staff.getByRole('button', { name: /Start training|Switch on/ }).last().click().catch(() => {});
	await staff.locator('.hk-pos-training').first().waitFor({ timeout: 20000 });
	await addItem();
	await openTender();
	await m.getByRole('tab', { name: 'Card reader' }).click();
	await m.locator('.hk-pos-quickbtn--exact').click();
	await m.getByText(/no card is charged/).waitFor();
	await shot(staff, '12-training');
	await m.getByRole('button', { name: 'Simulate the card payment' }).click();
	const s8 = await record();
	await next();
	st = check();
	const tr = st.training.find((x) => x.number === s8);
	ok(`training ${s8}: a practice card tender, no provider asked`, tr?.tenders.some((x) => x.type === 'card_terminal' && x.provider === 'training') && (await newCharges()).length === before, JSON.stringify(tr));
	await staff.getByRole('button', { name: 'Menu' }).click();
	await staff.getByRole('menuitemcheckbox', { name: 'Stop training' }).click();
	await staff.getByRole('button', { name: /Stop training|Switch off/ }).last().click().catch(() => {});

	// ---- the X report counts the card payments not kept ----
	await staff.getByRole('button', { name: 'Menu' }).click();
	await staff.getByRole('menuitem', { name: /X report/ }).click();
	await staff.locator('[data-testid="pos-report-cards"]').waitFor({ timeout: 20000 }).catch(() => {});
	await shot(staff, '13-xreport');
	ok('the X report lists the card payments not kept', await staff.locator('[data-testid="pos-report-cards"]').count() === 1);
	await staff.getByRole('button', { name: 'Back' }).first().click();

	// close the till level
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
	for (const [name, p] of pages) await shot(p, `fail-${name}`).catch(() => {});
} finally {
	await browser.close();
}
ok('no page error on the till', errors.length === 0, errors.join(' | '));
console.log(`\n== ${tag}: ${passed} passed, ${failed} failed ==`);
process.exit(failed ? 1 : 0);
