// The till against a real connector: open a session, sell with a variant, take two tenders,
// close with the counted cash. Needs the pos* keys that tools/pos-fixture.php prints for a
// local test shop (merge them into cypress.env.json); skipped without them.
const env = (k: string) => Cypress.env(k) as string | undefined;

describe('Point of sale', () => {
	before(function () {
		if (!env('posToken')) this.skip();
	});

	function visitTill() {
		const store = {
			id: 'e2e-pos', name: 'E2E till', baseUrl: env('posStoreUrl'), role: 'admin', createdAt: 0,
			capabilities: { pos: true, push: false, multivendor: false }, scopes: ['read', 'pos'],
		};
		cy.visit('/#/pos', {
			onBeforeLoad(win) {
				// A fresh device from the fixture has no key yet: drop any key a previous run kept.
				win.indexedDB?.deleteDatabase('hikashop-pos');
				win.indexedDB?.deleteDatabase('hikashop-cache');
				for (const k of Object.keys(win.localStorage)) if (k.startsWith('hk.')) win.localStorage.removeItem(k);
				win.localStorage.setItem('hk.data.stores', JSON.stringify([store]));
				win.localStorage.setItem('hk.data.activeStore', store.id);
				win.localStorage.setItem('hk.secret.token.' + store.id, env('posToken')!);
				win.localStorage.setItem('hk.locale', 'en');
			},
		});
	}

	it('opens, sells a variant and a product, takes cash and card, then closes', () => {
		visitTill();
		cy.contains('h1', 'Open the till', { timeout: 30000 }).should('be.visible');
		cy.contains('.hk-pos-pickbtn', env('posRegister')!).click();
		cy.contains('.hk-pos-pickbtn', env('posOperator')!).click();
		cy.get('input[type="password"]').type(env('posPin')!);
		cy.contains('button', 'Type the amount').click();
		cy.get('.hk-pos-cash .hk-pos-amount-input').type('100');
		cy.contains('button', 'Open the till').click();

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
			cy.contains('button', 'Next sale').click();
		});
		cy.get('.hk-pos-bar').should('contain', '1 sale');

		// Close with exactly what the shop expects.
		cy.contains('.hk-pos-bar button', 'Close the till').click();
		cy.contains('dt', 'Expected in the drawer').next().invoke('text').then((expected) => {
			cy.contains('button', 'Type the amount').click();
			cy.get('.hk-pos-cash .hk-pos-amount-input').type(expected.replace(/[^0-9.,-]/g, ''));
			cy.get('.hk-pos-diff').should('have.class', 'hk-pos-diff--ok');
			cy.contains('button', 'Close the till').click();
			cy.contains('h1', 'The till is closed').should('be.visible');
		});
	});
});
