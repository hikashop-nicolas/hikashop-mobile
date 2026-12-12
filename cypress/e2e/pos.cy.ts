// The till against a real connector: open a session, sell with a variant, take two tenders,
// refund part of the sale, move cash in and out, and close with the counted cash. Needs the pos* keys that tools/pos-fixture.php prints for a
// local test shop (merge them into cypress.env.json); skipped without them.
const env = (k: string) => Cypress.env(k) as string | undefined;

describe('Point of sale', () => {
	before(function () {
		if (!env('posToken')) this.skip();
	});

	let fresh = true;
	function visitTill() {
		const store = {
			id: 'e2e-pos', name: 'E2E till', baseUrl: env('posStoreUrl'), role: 'admin', createdAt: 0,
			capabilities: { pos: true, push: false, multivendor: false }, scopes: ['read', 'pos'],
		};
		cy.visit('/#/pos', {
			onBeforeLoad(win) {
				// A fresh device from the fixture has no key yet: drop any key a previous run kept,
				// once, since the shop keeps the key the first test registers.
				if (fresh) { fresh = false; win.indexedDB?.deleteDatabase('hikashop-pos'); }
				win.indexedDB?.deleteDatabase('hikashop-cache');
				win.indexedDB?.deleteDatabase('hikashop-pos-catalog');
				for (const k of Object.keys(win.localStorage)) if (k.startsWith('hk.')) win.localStorage.removeItem(k);
				win.localStorage.setItem('hk.data.stores', JSON.stringify([store]));
				win.localStorage.setItem('hk.data.activeStore', store.id);
				win.localStorage.setItem('hk.secret.token.' + store.id, env('posToken')!);
				win.localStorage.setItem('hk.locale', 'en');
			},
		});
	}

	function openTill() {
		visitTill();
		cy.contains('h1', 'Open the till', { timeout: 30000 }).should('be.visible');
		cy.contains('.hk-pos-pickbtn', env('posRegister')!).click();
		cy.contains('.hk-pos-pickbtn', env('posOperator')!).click();
		cy.get('input[type="password"]').type(env('posPin')!);
		cy.contains('button', 'Type the amount').click();
		// Enter in any field opens the till.
		cy.get('.hk-pos-cash .hk-pos-amount-input').type('100{enter}');
		cy.contains('.hk-pos-bar button', 'Menu').should('be.visible');
	}

	// Close with exactly what the shop expects.
	function closeLevel() {
		cy.contains('.hk-pos-bar button', 'Menu').click();
		cy.contains('[role="menuitem"]', 'Close the till').click();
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
		cy.get('.hk-pos-bar', { timeout: 20000 }).should('contain', '1 sale');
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
		cy.get('.hk-pos-bar').should('contain', '1 sale');

		// A second print is a duplicate, counted by the shop.
		cy.contains('.hk-pos-bar button', 'Menu').click();
		cy.contains('[role="menuitem"]', 'Print a ticket again').click();
		cy.contains('h1', 'Tickets of this session').should('be.visible');
		cy.get('.hk-pos-history li').first().contains('button', 'Print a copy').click();
		cy.get('[data-testid="pos-receipt"]').should('contain', 'DUPLICATA · copy 2');
		cy.get('.hk-modal').last().find('button[aria-label="Close"]').click();
		cy.contains('button', 'Back to selling').click();

		// The X report: figures so far, nothing reset.
		cy.contains('.hk-pos-bar button', 'Menu').click();
		cy.contains('[role="menuitem"]', 'X report').click();
		cy.get('[data-testid="pos-report"]', { timeout: 20000 }).should('contain', 'X report').and('contain', 'nothing is reset')
			.and('contain', '1 sale').and('contain', 'Grand total');
		cy.contains('button', 'Back to selling').click();

		// Refund one item of that sale in cash, found in the session's list.
		cy.contains('.hk-pos-bar button', 'Menu').click();
		cy.contains('[role="menuitem"]', 'Refund a sale').click();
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
		cy.contains('.hk-pos-bar button', 'Menu').click();
		cy.contains('[role="menuitem"]', 'Refund a sale').click();
		cy.get('.hk-pos-ticketrow b').first().invoke('text').then((no) => {
			// Typed as a scanner would, lower case and all, then Enter.
			cy.get('#pos-ticket-no').type(`${no.toLowerCase()}{enter}`);
		});
		cy.get('.hk-pos-refund-lines .hk-pos-line').first().should('contain', '1 refunded already');
		cy.get('.hk-pos-head button').first().click();
		cy.get('.hk-pos-head button').first().click();

		// Cash in, then cash out: each says why.
		cy.contains('.hk-pos-bar button', 'Menu').click();
		cy.contains('[role="menuitem"]', 'Cash in and out').click();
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
		cy.contains('.hk-pos-bar button', 'Menu').click();
		cy.contains('[role="menuitem"]', 'Close the till').click();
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
		cy.get('.hk-pos-bar', { timeout: 20000 }).should('contain', '1 sale');
		closeLevel();
	});
});
