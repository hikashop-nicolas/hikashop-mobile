// A HikaMarket vendor's device: the app names the vendor, lists only the vendor's records, hides
// what the shop refuses a vendor, saves a coupon whole and edits the vendor's profile. Each run
// makes its own vendor, product and device on the local shop of storeUrl and removes them after
// (tools/vendor-e2e-device.php). Skipped on a shop without HikaMarket 6.2.0 or later.
const VENDOR_RECORD = '.hk-detail-over, .hk-split-detail';

type Made = { vendorToken: string; vendorId: number; vendorName: string; vendorProduct: string; vendorCustomer: string; vendorOrder: string };

describe('Vendor device', () => {
	let made: Made | null = null;
	before(function () {
		cy.task('vendorSetup').then((v) => {
			made = v as Made | null;
			if (!made) this.skip();
		});
	});
	after(() => {
		if (made) cy.task('vendorTeardown', made.vendorId);
	});

	function visitVendor(hash: string) {
		const store = { id: 'e2e-vendor', name: 'E2E Store', baseUrl: Cypress.env('storeUrl'), role: 'admin', createdAt: 0 };
		cy.viewport(1280, 800);
		cy.visit('/#' + hash, {
			onBeforeLoad(win) {
				win.indexedDB?.deleteDatabase('hikashop-cache');
				for (const k of Object.keys(win.localStorage)) if (k.startsWith('hk.')) win.localStorage.removeItem(k);
				win.localStorage.setItem('hk.data.stores', JSON.stringify([store]));
				win.localStorage.setItem('hk.data.activeStore', store.id);
				win.localStorage.setItem('hk.secret.token.' + store.id, made!.vendorToken);
				win.localStorage.setItem('hk.locale', 'en');
			},
		});
	}

	it('names the vendor and lists only its products', () => {
		visitVendor('/products');
		cy.get('.hk-store-switch-name').should('contain', made!.vendorName);
		cy.contains('.hk-row', made!.vendorProduct).should('exist');
		cy.get('.hk-row-title').should('have.length', 1);
	});

	it('offers no new order, which the shop refuses a vendor', () => {
		visitVendor('/orders');
		cy.get('.hk-title').should('contain', 'Orders');
		cy.get('[data-hk-new]').should('not.exist');
	});

	it('saves a coupon without customer groups or customers to pick', () => {
		const code = `VE2E${Date.now()}`;
		visitVendor('/discounts/new');
		cy.get(VENDOR_RECORD).find('input').first().type(code);
		cy.contains('.hk-seg', 'Percentage').click();
		cy.get(VENDOR_RECORD).find('input[type=number]').first().type('5');
		cy.get(VENDOR_RECORD).contains('button', 'Show').click();
		cy.get(VENDOR_RECORD).find('select option').should('not.contain', 'Selected groups');
		cy.get(VENDOR_RECORD).contains('Customers').should('not.exist');
		cy.contains('button', 'Save').click();
		cy.hash().should('match', /#\/discounts$/);
		cy.contains('.hk-row', code).should('contain', '5%');
	});

	it('edits only the customer fields its rights allow', function () {
		if (!made!.vendorCustomer) this.skip();
		visitVendor('/customers');
		cy.contains('.hk-row', made!.vendorCustomer).click();
		cy.get('[aria-label="Edit profile"]').click();
		cy.contains('.hk-field', 'Name').find('input').should('not.exist');
		cy.contains('.hk-field', 'Email').find('input').should('have.value', made!.vendorCustomer);
		cy.contains('.hk-field', 'Username').should('not.exist');
	});

	it('edits a sub-order\'s address and never mails the customer', function () {
		if (!made!.vendorOrder) this.skip();
		visitVendor('/orders');
		cy.contains('.hk-row', made!.vendorOrder).click();
		cy.get(VENDOR_RECORD).within(() => {
			cy.get('select[aria-label="Change status"]').should('exist');
			cy.contains('Notify the customer').should('not.exist');
			cy.contains('.hk-card', 'Billing address').contains('button', 'Edit').click();
		});
		cy.contains('.hk-field', 'City').find('input').should('have.value', 'Oldtown').clear().type('Newtown');
		cy.contains('.hk-modal button', 'Save').click();
		cy.contains('.hk-card', 'Billing address').should('contain', 'Newtown');
	});

	it('shows what the market owes the vendor and its payments', () => {
		visitVendor('/stores');
		cy.contains('button', 'Earnings').click();
		cy.hash().should('include', '/vendor/earnings');
		cy.contains('Owed to you').parent().should('contain', '12').and('contain', 'Orders not paid yet: 1');
		cy.contains('Payments').parents('.hk-card').should('contain', 'PAY' + made!.vendorOrder);
		// the request email is off on a test shop: the app says it was not sent
		cy.contains('button', 'Ask for payment').click();
		cy.contains('[role="alert"]', 'could not be sent').should('exist');
	});

	it('edits the vendor profile', () => {
		const name = `${made!.vendorName} renamed`;
		visitVendor('/stores');
		cy.contains('.hk-row-sub', `Vendor: ${made!.vendorName}`).should('exist');
		cy.contains('button', 'Vendor profile').click();
		cy.hash().should('include', '/vendor');
		for (const label of ['Description', 'Terms of sale']) cy.contains('.hk-field .hk-label', label).parent().find('.hk-rte').should('exist');
		cy.contains('.hk-field', 'Name').find('input').should('have.value', made!.vendorName).clear().type(name);
		cy.contains('button', 'Save').click();
		cy.contains('button', 'Saved').should('exist');
		visitVendor('/vendor');
		cy.contains('.hk-field', 'Name').find('input').should('have.value', name);
	});
});
