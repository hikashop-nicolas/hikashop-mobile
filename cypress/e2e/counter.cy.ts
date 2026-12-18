// The rental counter. The shop's answers are stubbed: the suite runs against any shop, and most
// have no rentals. The tab itself only shows when the shop says it has a counter.
const line = { line: 7, order_id: 3, order_number: 'B3', order_status: 'confirmed', can_go_out: true, customer: 'Anna Martin', phone: '555', product_id: 1, variant_id: 0, name: 'Helmet', quantity: 2, given: 0, dates: '11/06 - 14/06', needs_piece: false, other_variant: false };
const lists = (today: unknown[]) => ({ day: '2027-06-11', today, tomorrow: [], out: [], moves: [] });
const reply = (data: unknown) => ({ data, meta: null, error: null });

function stub(on: boolean) {
	cy.intercept('GET', '**/hikashop-api/v1/site', (req) => req.continue((res) => {
		res.body.data.capabilities.booking_counter = on;
		res.body.data.permissions = { ...res.body.data.permissions, booking_counter: { view: true, manage: true, delete: false } };
	}));
	cy.intercept('GET', '**/booking/counter', reply(lists([line])));
	cy.intercept('POST', '**/booking/hand-over', reply({ type: 'success', code: 'handed', text: 'Helmet x 2 is handed over.', movement: 12, anyway: false, counter: lists([]) })).as('give');
}

describe('Counter', () => {
	it('is not offered by a shop without one', () => {
		stub(false);
		cy.visitApp('/dashboard');
		cy.contains('.hk-navitem', 'Orders');
		cy.contains('.hk-navitem', 'Counter').should('not.exist');
	});

	it('hands over from the list', () => {
		stub(true);
		cy.visitApp('/dashboard');
		cy.contains('.hk-navitem', 'Counter').click();
		cy.contains('Anna Martin');
		cy.contains('button', 'Hand over').click();
		cy.wait('@give').its('request.body').should('deep.equal', { line: 7, quantity: 2 });
		cy.contains('Helmet x 2 is handed over.');
		cy.contains('Nothing to hand over');
	});
});
