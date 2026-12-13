// The till against a real connector: open a session, sell with a variant, take two tenders,
// refund part of the sale, move cash in and out, and close with the counted cash. Needs posStoreUrl,
// posOperator and posPin in cypress.env.json for a local test shop (tools/pos-fixture.php prepares
// one, once); skipped without them. Each run makes its own register and device and unpublishes
// them at the end (tools/pos-e2e-till.php). The offline pricing test also needs the PX products of
// tools/pos-pricing-fixture.php, and skips itself without them.
const env = (k: string) => Cypress.env(k) as string | undefined;

describe('Point of sale', () => {
	let till: { deviceId: number; registerId: number } | null = null;
	before(function () {
		if (!env('posStoreUrl') || !env('posOperator') || !env('posPin')) this.skip();
		cy.task('posTillSetup').then((t) => {
			const made = t as { posToken: string; posRegister: string; deviceId: number; registerId: number } | null;
			if (!made) throw new Error('No local site to make a till on: set posSite in cypress.env.json.');
			till = { deviceId: made.deviceId, registerId: made.registerId };
			Cypress.env('posToken', made.posToken);
			Cypress.env('posRegister', made.posRegister);
		});
	});
	after(() => {
		if (till) cy.task('posTillTeardown', till);
	});

	let fresh = true;
	function visitTill(seed?: (win: Window) => void) {
		const store = {
			id: 'e2e-pos', name: 'E2E till', baseUrl: env('posStoreUrl'), role: 'admin', createdAt: 0,
			capabilities: { pos: true, push: false, multivendor: false }, scopes: ['read', 'pos'],
		};
		cy.visit('/#/pos', {
			onBeforeLoad(win) {
				// This run's device has no key yet: drop any key a previous run kept, once, since
				// the shop keeps the key the first test registers.
				if (fresh) { fresh = false; win.indexedDB?.deleteDatabase('hikashop-pos'); }
				win.indexedDB?.deleteDatabase('hikashop-cache');
				win.indexedDB?.deleteDatabase('hikashop-pos-catalog');
				for (const k of Object.keys(win.localStorage)) if (k.startsWith('hk.')) win.localStorage.removeItem(k);
				win.localStorage.setItem('hk.data.stores', JSON.stringify([store]));
				win.localStorage.setItem('hk.data.activeStore', store.id);
				win.localStorage.setItem('hk.secret.token.' + store.id, env('posToken')!);
				win.localStorage.setItem('hk.locale', 'en');
				seed?.(win);
			},
		});
	}

	function openTill(seed?: (win: Window) => void) {
		visitTill(seed);
		cy.contains('h1', 'Open the till', { timeout: 30000 }).should('be.visible');
		// Scoped per step: a register another till has open names its operator too.
		cy.contains('[aria-labelledby="pos-reg"] .hk-pos-pickbtn', env('posRegister')!).click();
		cy.contains('[aria-labelledby="pos-op"] .hk-pos-pickbtn', env('posOperator')!).click();
		cy.get('input[type="password"]').type(env('posPin')!);
		cy.contains('button', 'Type the amount').click();
		// Enter in any field opens the till.
		cy.get('.hk-pos-cash .hk-pos-amount-input').type('100{enter}');
		cy.get('.hk-pos-bar [data-act="close"]').should('be.visible');
	}

	// Close with exactly what the shop expects.
	function closeLevel() {
		cy.get('.hk-pos-bar [data-act="close"]').click();
		cy.contains('dt', 'Expected in the drawer').next().invoke('text').then((expected) => {
			cy.contains('button', 'Type the amount').click();
			cy.get('.hk-pos-cash .hk-pos-amount-input').type(expected.replace(/[^0-9.,-]/g, ''));
			cy.get('.hk-pos-diff').should('have.class', 'hk-pos-diff--ok');
			cy.contains('button', 'Close the till').click();
			cy.contains('h1', 'The till is closed').should('be.visible');
		});
	}

	it('sells in cash while the shop is out of reach, and sends the sale when it is back', () => {
		openTill();
		// The catalogue copy is there once tiles carry prices.
		cy.get('.hk-pos-tile-price', { timeout: 30000 }).should('have.length.greaterThan', 0);

		// The shop goes away: every call to the connector fails as a dropped connection would.
		let down = true;
		cy.intercept({ url: /hikashop-api\/v1\// }, (req) => { if (down) req.destroy(); });
		cy.get('.hk-pos-tile').not(':contains("Choose a variant")').not(':contains("Out of stock")').filter(':has(.hk-pos-tile-price)').first().click();
		cy.contains('.hk-pos-offline-note', 'Priced on this till', { timeout: 20000 }).should('be.visible');
		cy.contains('.hk-pos-net', 'Offline').should('be.visible');
		cy.contains('button.hk-pos-pay', 'Pay').should('not.be.disabled').click();
		cy.get('.hk-modal').within(() => {
			cy.contains('Offline: cash only.').should('be.visible');
			cy.contains('[role="tab"]', 'Card').should('not.exist');
			cy.get('.hk-pos-quickbtn').first().click();
			cy.contains('button', 'Record the sale').click();
			cy.contains('Kept on this till').should('be.visible');
			cy.contains(new RegExp(`Ticket ${env('posRegister')}-\\d+`)).should('be.visible');
		});
		// The original prints from the till's own copy; the shop journals it when the sale arrives.
		cy.contains('button', 'Print the receipt').click();
		cy.get('[data-testid="pos-receipt"]').should('contain', 'Printed by the till before the shop recorded it').and('not.contain', 'DUPLICATA');
		cy.get('.hk-modal').last().find('button[aria-label="Close"]').click();
		cy.contains('button', 'Next sale').click();
		cy.contains('.hk-pos-queue', '1 to send').should('be.visible');

		// Back: the queue goes, the shop counts the sale.
		cy.then(() => { down = false; });
		cy.get('.hk-pos-queue').click();
		cy.get('.hk-pos-queue', { timeout: 30000 }).should('not.exist');
		cy.contains('.hk-pos-net', 'Online').should('exist');
		cy.get('.hk-pos-bar-id', { timeout: 20000 }).should('have.attr', 'title').and('contain', '1 sale');
		closeLevel();
	});

	it('opens, sells, refunds, moves cash in and out, then closes level', () => {
		openTill();

		// A product with variants, found through the API since it may not be on the first page.
		cy.request({
			url: `${env('posStoreUrl')}/index.php/hikashop-api/v1/products?limit=100&has_variants=1`,
			headers: { Authorization: `Bearer ${env('posToken')}` },
		}).then((res) => {
			const items: { name: string; has_variants?: boolean; published?: boolean }[] = res.body?.data ?? [];
			const withVariants = items.find((p) => p.has_variants && p.published !== false);
			expect(withVariants, 'a product with variants').to.not.equal(undefined);
			cy.get('.hk-pos-search').type(withVariants!.name);
			cy.contains('.hk-pos-tile', 'Choose a variant').click();
		});
		cy.get('.hk-pos-variants .hk-pos-pickbtn').not(':contains("Out of stock")').first().click();
		// Then any plain product in stock.
		cy.get('.hk-pos-search').clear();
		cy.get('.hk-pos-tile').not(':contains("Choose a variant")').not(':contains("Out of stock")').first().click();
		cy.get('.hk-pos-lines > *').should('have.length', 2);
		cy.contains('button.hk-pos-pay', 'Pay').should('not.be.disabled').click();

		// Part by card, the rest in cash with change.
		cy.get('.hk-modal').within(() => {
			cy.contains('button', 'Card').click();
			cy.get('#pos-amount').type('1');
			cy.contains('button', 'Add Card').click();
			cy.contains('button', 'Cash').click();
			cy.get('.hk-pos-quickbtn').last().click();
			cy.contains('Change due').should('be.visible');
			cy.contains('button', 'Record the sale').click();
			cy.contains('Sale recorded', { timeout: 20000 }).should('be.visible');
			cy.contains(new RegExp(`Ticket ${env('posRegister')}-\\d+`)).should('be.visible');
		});
		// The original receipt: shop, lines, taxes per rate, tender, chain reference; printed at receipt width.
		cy.window().then((win) => { cy.stub(win, 'print').as('print'); });
		cy.contains('button', 'Print the receipt').click();
		cy.get('[data-testid="pos-receipt"]').should('be.visible').and('not.contain', 'DUPLICATA')
			.and('contain', 'Excl. tax').and('contain', 'Card').and('contain', 'Signature').and('contain', 'Hash');
		cy.get('.hk-modal').last().contains('button', 'Print').click();
		cy.get('@print').should('have.been.calledOnce');
		cy.get('[data-testid="pos-receipt"]').then(($p) => { expect($p[0].getBoundingClientRect().width).to.be.lessThan(320); });
		cy.get('.hk-modal').last().find('button[aria-label="Close"]').click();
		cy.contains('button', 'Next sale').click();
		cy.get('.hk-pos-bar-id').should('have.attr', 'title').and('contain', '1 sale');

		// A second print is a duplicate, counted by the shop.
		cy.get('.hk-pos-bar [data-act="tickets"]').click();
		cy.contains('h1', 'Tickets of this session').should('be.visible');
		cy.get('.hk-pos-history li').first().contains('button', 'Print a copy').click();
		cy.get('[data-testid="pos-receipt"]').should('contain', 'DUPLICATA · copy 2');
		cy.get('.hk-modal').last().find('button[aria-label="Close"]').click();
		cy.contains('button', 'Back to selling').click();

		// The X report: figures so far, nothing reset.
		cy.get('.hk-pos-bar [data-act="report"]').click();
		cy.get('[data-testid="pos-report"]', { timeout: 20000 }).should('contain', 'X report').and('contain', 'nothing is reset')
			.and('contain', '1 sale').and('contain', 'Grand total');
		cy.contains('button', 'Back to selling').click();

		// Refund one item of that sale in cash, found in the session's list.
		cy.get('.hk-pos-bar [data-act="refund"]').click();
		cy.contains('h1', 'Refund a sale').should('be.visible');
		cy.get('.hk-pos-ticketrow').first().click();
		cy.contains('h1', new RegExp(`Ticket ${env('posRegister')}-\\d+`)).should('be.visible');
		cy.get('.hk-pos-refund-lines .hk-pos-line').first().find('button[aria-label="One more"]').click();
		cy.contains('[role="radio"]', 'Cash').click();
		cy.contains('button.hk-pos-big', 'Refund').should('not.be.disabled').click();
		cy.contains(new RegExp(`Refund ${env('posRegister')}-\\d+ recorded`), { timeout: 20000 }).should('be.visible');
		cy.contains('Give back in cash').should('be.visible');
		cy.contains('button', 'Back to selling').click();

		// The same ticket cannot give back more than is left of it.
		cy.get('.hk-pos-bar [data-act="refund"]').click();
		cy.get('.hk-pos-ticketrow b').first().invoke('text').then((no) => {
			// Typed as a scanner would, lower case and all, then Enter.
			cy.get('#pos-ticket-no').type(`${no.toLowerCase()}{enter}`);
		});
		cy.get('.hk-pos-refund-lines .hk-pos-line').first().should('contain', '1 refunded already');
		cy.get('.hk-pos-head button').first().click();
		cy.get('.hk-pos-head button').first().click();

		// Cash in, then cash out: each says why.
		cy.get('.hk-pos-bar [data-act="cash"]').click();
		cy.contains('h1', 'Cash in and out').should('be.visible');
		cy.get('#pos-mv-amount').type('20');
		cy.get('#pos-mv-reason').type('Change from the bank');
		cy.contains('button', 'Record: Cash in').click();
		cy.contains('put in the drawer').should('be.visible');
		cy.contains('[role="radio"]', 'Cash out').click();
		cy.get('#pos-mv-amount').type('5');
		cy.contains('button', 'Record: Cash out').should('be.disabled');
		cy.get('#pos-mv-reason').type('Window cleaner{enter}');
		cy.contains('taken out of the drawer').should('be.visible');
		cy.get('.hk-pos-tickets li').should('have.length', 2);
		cy.get('.hk-pos-head button').first().click();

		// Close with exactly what the shop expects; no difference shows before counting.
		cy.get('.hk-pos-bar [data-act="close"]').click();
		cy.contains('dt', 'Cash given back on refunds').should('be.visible');
		cy.contains('dt', 'Cash put in').should('be.visible');
		cy.contains('dt', 'Cash taken out').should('be.visible');
		cy.get('.hk-pos-diff').should('not.exist');
		cy.contains('dt', 'Expected in the drawer').next().invoke('text').then((expected) => {
			cy.contains('button', 'Type the amount').click();
			cy.get('.hk-pos-cash .hk-pos-amount-input').type(expected.replace(/[^0-9.,-]/g, ''));
			cy.get('.hk-pos-diff').should('have.class', 'hk-pos-diff--ok');
			cy.contains('button', 'Close the till').click();
			cy.contains('h1', 'The till is closed').should('be.visible');
		});
		// The Z report, sealed at close: hashed, chained, with the drawer counted.
		cy.contains('button', 'Z report').click();
		cy.get('[data-testid="pos-report"]', { timeout: 20000 }).should('contain', 'Z report').and('contain', 'Counted')
			.and('contain', '1 refund').and('contain', 'Hash').and('contain', 'Previous');
		cy.contains('button', 'Back').click();
		cy.contains('h1', 'The till is closed').should('be.visible');
	});

	it('trains on its own chain: banner, training receipt, nothing in the sales or the drawer', () => {
		openTill();
		cy.get('.hk-pos-tile-price', { timeout: 30000 }).should('have.length.greaterThan', 0);
		cy.get('.hk-pos-bar [data-act="training"]').should('have.attr', 'aria-pressed', 'false').click();
		cy.get('[data-testid="pos-training-banner"]', { timeout: 20000 }).should('contain', 'Training mode').and('contain', 'Training tickets: 0');
		cy.get('.hk-pos').should('have.class', 'hk-pos--training');
		// what would make a real record is not offered meanwhile
		cy.get('.hk-pos-bar [data-act="refund"]').should('be.disabled');
		cy.get('.hk-pos-bar [data-act="cash"]').should('be.disabled');

		cy.get('.hk-pos-tile').not(':contains("Choose a variant")').not(':contains("Out of stock")').filter(':has(.hk-pos-tile-price)').first().click();
		cy.contains('button.hk-pos-pay', 'Pay').should('not.be.disabled').click();
		cy.get('.hk-modal').within(() => {
			cy.contains('TRAINING: not a sale').should('be.visible');
			cy.get('.hk-pos-quickbtn').first().click();
			cy.contains('button', 'Record the training ticket').click();
			cy.contains(new RegExp(`Ticket ${env('posRegister')}-F\\d+`), { timeout: 20000 }).should('be.visible');
			cy.contains('TRAINING: not a sale').should('be.visible');
		});
		cy.contains('button', 'Print the receipt').click();
		cy.get('[data-testid="pos-receipt"]').should('contain', 'FORMATION / TRAINING, not a sale').and('contain', 'Training ticket');
		cy.get('.hk-modal').last().find('button[aria-label="Close"]').click();
		cy.contains('button', 'Next sale').click();
		cy.get('[data-testid="pos-training-banner"]').should('contain', 'Training tickets: 1');
		cy.get('.hk-pos-bar-id').should('have.attr', 'title').and('not.contain', '1 sale');

		// The X report counts it apart, outside the totals.
		cy.get('.hk-pos-bar [data-act="report"]').click();
		cy.get('[data-testid="pos-report-training"]', { timeout: 20000 }).should('contain', 'Training tickets: 1');
		cy.get('[data-testid="pos-report"]').should('contain', '0 sales');
		cy.contains('button', 'Back').click();

		cy.get('.hk-pos-bar [data-act="training"]').should('have.attr', 'aria-pressed', 'true').click();
		cy.get('[data-testid="pos-training-banner"]').should('not.exist');
		// the drawer expects the float alone: the training cash never reached it
		cy.get('.hk-pos-bar [data-act="close"]').click();
		cy.get('[data-testid="pos-close-training"]').should('contain', 'Training tickets: 1');
		cy.contains('dt', 'Expected in the drawer').next().invoke('text').should('match', /100/);
		cy.contains('button', 'Back').click();
		closeLevel();
	});

	it('prices a tier and a coupon offline exactly as the shop does', () => {
		cy.request({
			url: `${env('posStoreUrl')}/index.php/hikashop-api/v1/products?limit=20&search=PX%20tiered%20soap`,
			headers: { Authorization: `Bearer ${env('posToken')}` },
		}).then((res) => {
			if (!(res.body?.data ?? []).length) { cy.log('No PX fixture on this shop'); return; }
			let shopTotal = '';
			let ticketNo = '';
			openTill();
			cy.get('.hk-pos-tile-price', { timeout: 30000 }).should('have.length.greaterThan', 0);
			const ring = () => {
				cy.get('.hk-pos-search').clear().type('PX tiered soap');
				cy.contains('.hk-pos-tile', 'PX tiered soap').click();
				cy.get('.hk-pos-qty-input').first().type('{selectall}6');
				cy.contains('button.hk-pos-chip', 'Coupon').click();
				cy.get('.hk-pos-coupon input').clear().type('pxpct10');
				cy.contains('.hk-pos-coupon button', 'Apply').click();
			};
			// The shop's own figures first.
			ring();
			cy.get('.hk-pos-trow', { timeout: 20000 }).contains('Discount').should('be.visible');
			cy.get('.hk-pos-total span').last().invoke('text').then((text) => { shopTotal = text; });
			cy.contains('button', 'Clear').click();

			// Then the till's, the shop out of reach: the same total, at the tier, coupon off.
			let down = true;
			cy.intercept({ url: /hikashop-api\/v1\// }, (req) => { if (down) req.destroy(); });
			ring();
			cy.contains('.hk-pos-offline-note', 'Priced on this till', { timeout: 20000 }).should('be.visible');
			cy.then(() => { cy.get('.hk-pos-total span').last().should('have.text', shopTotal); });
			// A coupon the till cannot check alone is refused, not guessed.
			cy.get('.hk-pos-chip button[aria-label="Remove the coupon"]').click();
			cy.contains('button.hk-pos-chip', 'Coupon').click();
			cy.get('.hk-pos-coupon input').clear().type('PXLIMIT');
			cy.contains('.hk-pos-coupon button', 'Apply').click();
			cy.contains('.hk-error-note', 'cannot be checked offline').should('be.visible');
			cy.get('.hk-pos-chip button[aria-label="Remove the coupon"]').click();
			cy.contains('button.hk-pos-chip', 'Coupon').click();
			cy.get('.hk-pos-coupon input').clear().type('PXPCT10');
			cy.contains('.hk-pos-coupon button', 'Apply').click();
			cy.contains('.hk-pos-offline-note', 'Priced on this till').should('be.visible');

			cy.contains('button.hk-pos-pay', 'Pay').click();
			cy.get('.hk-modal').within(() => {
				cy.get('.hk-pos-quickbtn').last().click();
				cy.contains('button', 'Record the sale').click();
				cy.contains(new RegExp(`Ticket ${env('posRegister')}-\\d+`)).invoke('text').then((text) => { ticketNo = text.match(new RegExp(`${env('posRegister')}-\\d+`))![0]; });
				cy.contains('button', 'Next sale').click();
			});
			cy.then(() => { down = false; });
			cy.get('.hk-pos-queue', { timeout: 30000 }).click();
			cy.get('.hk-pos-queue', { timeout: 30000 }).should('not.exist');
			// The shop kept the ticket at the till's total, which is its own.
			cy.then(() => {
				cy.request({ url: `${env('posStoreUrl')}/index.php/hikashop-api/v1/pos/tickets/${ticketNo}`, headers: { Authorization: `Bearer ${env('posToken')}` } }).then((r) => {
					expect(Number(r.body.data.total).toFixed(2)).to.equal(shopTotal.replace(/[^0-9.,]/g, '').replace(',', '.'));
				});
			});
			closeLevel();
		});
	});

	it('reports the tickets set aside on the till to the shop', () => {
		const stuck = [{
			ticket: { payload: JSON.stringify({ v: 1, type: 'sale', number: `${env('posRegister')}-E2E-ASIDE`, total: '1.00000', lines: [] }), signature: 'e2e', hash: 'e2e-aside', sequence: 0, quote: {}, settlement: {} },
			code: 'tenders_mismatch', message: 'refused', at: Date.now(),
		}];
		openTill((win) => { win.localStorage.setItem('hk.pos.pos.stuck.e2e-pos', JSON.stringify(stuck)); });
		cy.contains('Set-aside tickets were sent to the shop', { timeout: 30000 }).should('be.visible');
		cy.window().then((win) => { expect(win.localStorage.getItem('hk.pos.pos.stuck.e2e-pos')).to.equal(null); });
		cy.contains('.hk-pos-net', 'refused').should('not.exist');
		closeLevel();
	});

	it('refuses to unpair the shop while a signed ticket has not reached it', () => {
		openTill();
		cy.get('.hk-pos-tile-price', { timeout: 30000 }).should('have.length.greaterThan', 0);
		cy.intercept({ url: /hikashop-api\/v1\// }, (req) => { req.destroy(); });
		cy.get('.hk-pos-tile').not(':contains("Choose a variant")').not(':contains("Out of stock")').filter(':has(.hk-pos-tile-price)').first().click();
		cy.contains('.hk-pos-offline-note', 'Priced on this till', { timeout: 20000 }).should('be.visible');
		cy.contains('button.hk-pos-pay', 'Pay').click();
		cy.get('.hk-modal').within(() => {
			cy.get('.hk-pos-quickbtn').first().click();
			cy.contains('button', 'Record the sale').click();
			cy.contains('button', 'Next sale').click();
		});
		cy.contains('.hk-pos-queue', '1 to send').should('be.visible');

		// Unpairing tries to send, cannot, and refuses: the ticket and the shop stay.
		cy.visit('/#/stores');
		// The row carries the shop's own name once it has answered.
		cy.contains('.hk-row button', 'Remove').click();
		cy.get('.hk-modal').contains('button', 'Delete').click();
		cy.get('.hk-unsent', { timeout: 20000 }).should('contain', '1 signed ticket of').and('contain', 'has not reached the shop');
		cy.contains('.hk-unsent button', 'Unpair anyway').should('be.disabled');
		cy.window().then((win) => { expect(win.localStorage.getItem('hk.pos.pos.queue.e2e-pos')).to.contain('payload'); });
		cy.contains('.hk-unsent button', 'Cancel').click();
		cy.contains('.hk-row button', 'Remove').should('exist');

		// Back in reach, the till sends the ticket and closes level.
		cy.intercept({ url: /hikashop-api\/v1\// }, (req) => { req.continue(); });
		cy.visit('/#/pos');
		cy.get('.hk-pos-queue', { timeout: 30000 }).click();
		cy.get('.hk-pos-queue', { timeout: 30000 }).should('not.exist');
		cy.get('.hk-pos-bar-id', { timeout: 20000 }).should('have.attr', 'title').and('contain', '1 sale');
		closeLevel();
	});

	// Last: it revokes this run's device.
	it('pairs again after a key conflict, and the shop revokes the old device', function () {
		if (!till) this.skip();
		// A new key on the same device, as after clearing the app's data: the shop refuses it.
		visitTill((win) => { win.indexedDB?.deleteDatabase('hikashop-pos'); });
		cy.contains('[role="alert"]', 'it is not the one stored here', { timeout: 30000 }).should('be.visible');
		cy.contains('button', 'Pair this till again').click();
		cy.location('hash', { timeout: 20000 }).should('contain', '/connect');
		cy.request({
			url: `${env('posStoreUrl')}/index.php/hikashop-api/v1/pos/registers`,
			headers: { Authorization: `Bearer ${env('posToken')}` },
			failOnStatusCode: false,
		}).its('status').should('eq', 401);
	});
});
