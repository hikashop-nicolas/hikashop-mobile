// Typed client for the HikaShop connector API. Transport is injectable (default: global fetch)
// so native builds can swap in a CORS-free HTTP bridge and tests can mock responses.

import type {
	PairResult, SiteInfo, Settings, ZoneItem, UserItem, OrderSummary, OrderDetail, OrderAddress, OrderAddressForm, OrderItem, OrderFees, OrderMethods, OrderProductPrecompute, Coupon, OrderStatusDef, DashboardStats, Paginated, OrderStatusResult,
	OrderShipments, NewParcel, NewParcelResult,
	ProductSummary, ProductDetail, ProductMeta, ProductPrice, ProductImage, ProductFile, ProductCharacteristic, ProductVariant,
	CategoryInput, CategoryListItem, CategoryDetail, MediaListing, FieldFile,
	CustomerSummary, CustomerDetail, CustomerAddressForm, UserGroup, Discount, DiscountInput, DiscountType, BarcodeMatch,
	Access,
	ProductField,
	MassAction, MassActionResult,
	ShopLanguages, ContentTranslations, TranslationValues,
	PushKey, PushInbox,
	AuctionItem, AuctionDetail, AuctionApproval, ApprovalStatus,
	SerialPack, SerialItem, SerialDetail, SerialScan,
	MarketApprovals, MarketWaitingProduct, MarketVendor, MarketVendorDetail, VendorProfile, VendorEarnings,
	PushSubscriptionBody,
	CounterLists, CounterFound, CounterAnswer, Piece, PieceState,
} from './models';
import type { LowStockItem } from './notify-settings';
import type { PosRegister, PosOperator, PosSession, PosQuote, PosSaleResult, PosDenomination, PosTicketSummary, PosTicketDetail, PosRefundQuote, PosRefundResult, PosMovement, MovementType } from './pos';
import type { CatalogFingerprint, CatalogPricing, CatalogItem } from './pos-catalog';
import type { CatalogCoupon } from './pos-coupon';
import type { PosCardPayment, PosCardSetup, PosTestCard } from './pos-card';
import type { AbandonBody, PosReceipt, PosReport } from './pos-receipt';
import type { TablesFloor, TableTab, TableRound, RoundStatus, TablePaymentClaim } from './pos-tables';
import type { PosTrainingResult } from './pos-training';
import type { PosTrainingState } from './pos';

export class ApiError extends Error {
	code: string;
	status: number;
	// What the shop added to its refusal (a fresh quote, the chain head, the fields it refused...), when it did.
	details?: unknown;
	constructor(code: string, message: string, status: number, details?: unknown) {
		super(message);
		this.name = 'ApiError';
		this.code = code;
		this.status = status;
		this.details = details;
	}
}

export interface OrderFilters {
	start?: number;
	limit?: number;
	status?: string;
	search?: string;
	vendor_id?: number;
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

// The connector always answers on the index.php path, which works regardless of the
// merchant's SEF/rewrite settings (and before any SEF redirect).
export const API_PATH = '/index.php/hikashop-api/v1';

// Native fetch must run with the global as receiver; a stored reference invoked as
// this.fetchFn(...) would pass the wrong `this` and throw "Illegal invocation". Wrap it.
const defaultFetch: FetchLike = (input, init) => fetch(input, init);

const delay = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

type Query = Record<string, string | number | undefined>;

export class ApiClient {
	private baseUrl: string;
	private token: string | null;
	private fetchFn: FetchLike;

	constructor(baseUrl: string, token: string | null = null, fetchFn: FetchLike = defaultFetch) {
		this.baseUrl = baseUrl;
		this.token = token;
		this.fetchFn = fetchFn;
	}

	private url(path: string, query?: Query): string {
		const base = this.baseUrl.replace(/\/+$/, '') + API_PATH + '/' + path.replace(/^\/+/, '');
		if (!query) return base;
		const q = Object.entries(query)
			.filter(([, v]) => v !== undefined && v !== '')
			.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
			.join('&');
		return q ? `${base}?${q}` : base;
	}

	private async request<T>(
		method: string,
		path: string,
		// again: may be sent a second time when the answer is lost. Off for what creates or does something:
		// it may have been done, and would be done twice.
		opts: { query?: Query; body?: unknown; auth?: boolean; again?: boolean } = {},
	): Promise<{ data: T; meta: Record<string, unknown> | null }> {
		const headers: Record<string, string> = { Accept: 'application/json' };
		if (opts.auth !== false && this.token) headers['Authorization'] = `Bearer ${this.token}`;
		if (opts.body !== undefined) headers['Content-Type'] = 'application/json';

		const url = this.url(path, opts.query);
		// The app has its own cache layer (cache-then-network), so bypass the browser's HTTP
		// cache to avoid serving stale reads (e.g. an address form fetched before an edit).
		const init: RequestInit = { method, headers, cache: 'no-store', body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined };

		// Retry transient upstream failures (a busy server returns 502/503/504, and the request
		// usually did not run) a couple of times with a short backoff before giving up.
		const TRANSIENT = new Set([502, 503, 504]);
		let res: Response | null = null;
		const attempts = (opts.again ?? method !== 'POST') ? 3 : 1;
		let attempt = 1;
		for (; attempt <= attempts; attempt++) {
			try {
				res = await this.fetchFn(url, init);
			} catch {
				if (attempt < attempts) { await delay(attempt * 300); continue; }
				throw new ApiError('network', 'Could not reach the store. Check the connection and the address.', 0);
			}
			if (TRANSIENT.has(res.status) && attempt < attempts) { await delay(attempt * 300); continue; }
			break;
		}
		if (res === null) throw new ApiError('network', 'Could not reach the store. Check the connection and the address.', 0);

		let json: { data?: T; meta?: Record<string, unknown> | null; error?: { code?: string; message?: string; details?: unknown } };
		try {
			json = await res.json();
		} catch {
			throw new ApiError('bad_response', 'The store returned an unexpected response.', res.status);
		}
		// Gone at the second try: the first one did it, and its answer was lost.
		if (method === 'DELETE' && res.status === 404 && attempt > 1) return { data: {} as T, meta: null };
		if (json && json.error) {
			throw new ApiError(json.error.code || 'error', json.error.message || 'The request failed.', res.status, json.error.details);
		}
		if (!res.ok) {
			throw new ApiError('http_error', `Request failed (HTTP ${res.status}).`, res.status);
		}
		return { data: json.data as T, meta: json.meta ?? null };
	}

	// ---- The point of sale (MOBILE_POS_PLAN.md). Selling posts once and is never sent again by
	// the transport: the till decides, and resends the same sealed ticket itself.
	async registerPosKey(publicKey: string): Promise<{ id: number; algorithm: string; fingerprint: string; created: number }> {
		return (await this.request<{ id: number; algorithm: string; fingerprint: string; created: number }>('POST', 'pos/device/key', { body: { algorithm: 'ES256', public_key: publicKey } })).data;
	}

	// The till lets go of its own pairing on the shop (6.9.0 and later): its token stops working.
	async unpairPosDevice(): Promise<void> {
		await this.request<unknown>('POST', 'pos/device/unpair');
	}

	async getPosRegisters(): Promise<PosRegister[]> {
		return (await this.request<PosRegister[]>('GET', 'pos/registers')).data || [];
	}

	async getPosOperators(): Promise<PosOperator[]> {
		return (await this.request<PosOperator[]>('GET', 'pos/operators')).data || [];
	}

	async getPosSession(): Promise<PosSession | null> {
		return (await this.request<PosSession | null>('GET', 'pos/sessions/current')).data ?? null;
	}

	async openPosSession(body: { register_id: number; operator_id: number; pin: string; opening_float: string; device_time: number; denominations?: PosDenomination[] }): Promise<PosSession> {
		return (await this.request<PosSession>('POST', 'pos/sessions', { body })).data;
	}

	async closePosSession(id: number, body: { counted_cash: string; denominations?: PosDenomination[]; note?: string; unsynced?: number; override_unsynced?: boolean }): Promise<PosSession> {
		return (await this.request<PosSession>('POST', `pos/sessions/${id}/close`, { body })).data;
	}

	// Pricing changes nothing, so it may be sent again.
	async posQuote(body: { lines: { product: number; quantity: number }[]; customer?: number; coupon?: string } | { tab: { id: number; rounds: number[]; part: 'share'; payment?: number }; share: unknown }): Promise<PosQuote> {
		return (await this.request<PosQuote>('POST', 'pos/quote', { body, again: true })).data;
	}

	// The till's copy of the catalogue: its fingerprint, up to 16 buckets of priced rows, and stock.
	async posCatalogFingerprint(): Promise<CatalogFingerprint> {
		return (await this.request<CatalogFingerprint>('GET', 'pos/catalog/fingerprint')).data;
	}

	async posCatalog(buckets: number[]): Promise<{ pricing: CatalogPricing; buckets: Record<string, { hash: string; rows: CatalogItem[] }> }> {
		return (await this.request<{ pricing: CatalogPricing; buckets: Record<string, { hash: string; rows: CatalogItem[] }> }>('GET', 'pos/catalog', { query: { buckets: buckets.join(',') } })).data;
	}

	async posCatalogStock(): Promise<[number, number][]> {
		return (await this.request<{ items: [number, number][] }>('GET', 'pos/catalog/stock')).data?.items || [];
	}

	// queued: a ticket kept by the till and sent again, accepted at its signed price.
	async posSale(body: { payload: string; signature: string; queued?: boolean; printed?: boolean; tab?: { id: number; rounds: number[]; part?: 'items' | 'share'; payment?: number } }): Promise<PosSaleResult> {
		return (await this.request<PosSaleResult>('POST', 'pos/sales', { body })).data;
	}

	// Training mode on or off for the open session; the shop journals the switch.
	async posTraining(on: boolean): Promise<PosTrainingState> {
		return (await this.request<PosTrainingState>('POST', 'pos/training', { body: { on }, again: true })).data;
	}

	// A signed training ticket: kept apart by the shop, in no total, order or stock.
	async posTrainingSale(body: { payload: string; signature: string }): Promise<PosTrainingResult> {
		return (await this.request<PosTrainingResult>('POST', 'pos/training/sales', { body })).data;
	}

	// ---- card payments on an integrated reader ----

	async posCardSetup(): Promise<PosCardSetup> {
		return (await this.request<PosCardSetup>('GET', 'pos/card/providers')).data;
	}

	// Sent again with the same key after a lost answer: the shop answers the same payment.
	async posCardStart(body: { provider: string; reader: string; amount: string; tip?: string; key: string; sale_key?: string; transport?: 'server' | 'sdk' }): Promise<PosCardPayment> {
		return (await this.request<PosCardPayment>('POST', 'pos/card/payments', { body, again: true })).data;
	}

	async posCardPayment(id: number): Promise<PosCardPayment> {
		return (await this.request<PosCardPayment>('GET', `pos/card/payments/${id}`)).data;
	}

	async posCardRetry(id: number): Promise<PosCardPayment> {
		return (await this.request<PosCardPayment>('POST', `pos/card/payments/${id}/retry`, { body: {}, again: true })).data;
	}

	// Stops a payment on its reader, or gives back one taken and on no ticket.
	async posCardCancel(id: number): Promise<PosCardPayment> {
		return (await this.request<PosCardPayment>('POST', `pos/card/payments/${id}/cancel`, { body: {}, again: true })).data;
	}

	async posCardSimulate(id: number, card: PosTestCard): Promise<PosCardPayment> {
		return (await this.request<PosCardPayment>('POST', `pos/card/payments/${id}/simulate`, { body: { card } })).data;
	}

	async posCardRefund(body: { original: string; payment_id: string; amount: string; key: string }): Promise<PosCardPayment> {
		return (await this.request<PosCardPayment>('POST', 'pos/card/refunds', { body, again: true })).data;
	}

	// A short-lived token for a reader the device drives itself (Tap to Pay).
	async posCardToken(provider: string): Promise<{ secret: string; location: string }> {
		return (await this.request<{ secret: string; location: string }>('POST', `pos/card/${encodeURIComponent(provider)}/connection-token`, { body: {} })).data;
	}

	// Ordering at the table: the floor with each open tab, a sitting opened or closed, a round marked.
	async getPosTables(): Promise<TablesFloor> {
		return (await this.request<TablesFloor>('GET', 'pos/tables')).data;
	}

	async openTable(table: number, guests: number): Promise<TableTab> {
		return (await this.request<TableTab>('POST', `pos/tables/${table}/open`, { body: { guests } })).data;
	}

	async closeTable(table: number, reason: string): Promise<TableTab> {
		return (await this.request<TableTab>('POST', `pos/tables/${table}/close`, { body: { reason } })).data;
	}

	// Join a table to an open table's sitting (one bill), or take it out again before the bill is paid.
	async joinTable(table: number, other: number): Promise<TableTab> {
		return (await this.request<TableTab>('POST', `pos/tables/${table}/join`, { body: { table: other } })).data;
	}

	async unjoinTable(table: number): Promise<TableTab> {
		return (await this.request<TableTab>('POST', `pos/tables/${table}/unjoin`, { body: {} })).data;
	}

	// Take a phone off its table: its code stops working.
	async removeTablePhone(id: number): Promise<TableTab> {
		return (await this.request<TableTab>('POST', `pos/tables/phones/${id}/remove`, { body: {} })).data;
	}

	// A guest's online payment of a bill: a till takes it to sign its ticket, or the staff give it up.
	async claimTablePayment(id: number): Promise<TablePaymentClaim> {
		return (await this.request<TablePaymentClaim>('POST', `pos/tables/payments/${id}/claim`, { body: {} })).data;
	}

	async cancelTablePayment(id: number): Promise<TableTab> {
		return (await this.request<TableTab>('POST', `pos/tables/payments/${id}/cancel`, { body: {} })).data;
	}

	async getTableTab(id: number): Promise<TableTab> {
		return (await this.request<TableTab>('GET', `pos/tables/tabs/${id}`)).data;
	}

	// Marking again is harmless, so the transport may resend it.
	async setRoundStatus(id: number, status: RoundStatus): Promise<TableRound> {
		return (await this.request<TableRound>('POST', `pos/tables/rounds/${id}`, { body: { status }, again: true })).data;
	}

	// This session's tickets, newest first; one ticket by its number, with what is left to refund.
	async getPosTickets(): Promise<PosTicketSummary[]> {
		return (await this.request<PosTicketSummary[]>('GET', 'pos/tickets')).data || [];
	}

	async getPosTicket(number: string): Promise<PosTicketDetail> {
		return (await this.request<PosTicketDetail>('GET', `pos/tickets/${encodeURIComponent(number)}`)).data;
	}

	async posRefundQuote(body: { original: string; lines: { product: number; quantity: number }[] }): Promise<PosRefundQuote> {
		return (await this.request<PosRefundQuote>('POST', 'pos/refunds/quote', { body, again: true })).data;
	}

	async posRefund(body: { payload: string; signature: string }): Promise<PosRefundResult> {
		return (await this.request<PosRefundResult>('POST', 'pos/refunds', { body })).data;
	}

	async getPosMovements(): Promise<PosMovement[]> {
		return (await this.request<PosMovement[]>('GET', 'pos/movements')).data || [];
	}

	// The key makes a second send of the same movement harmless, so the transport may resend it.
	async posMovement(body: { type: MovementType; amount: string; reason?: string; key: string }): Promise<PosMovement> {
		return (await this.request<PosMovement>('POST', 'pos/movements', { body, again: true })).data;
	}

	// X report while the session is open, its sealed Z once it is closed.
	async getPosReport(sessionId: number): Promise<PosReport> {
		return (await this.request<PosReport>('GET', `pos/sessions/${sessionId}/report`)).data;
	}

	// Each call is a print the shop counts: never resent by the transport.
	async posPrint(number: string): Promise<PosReceipt> {
		return (await this.request<PosReceipt>('POST', `pos/tickets/${encodeURIComponent(number)}/print`, { body: {} })).data;
	}

	async posEmail(number: string, email: string): Promise<{ number: string; sent: boolean }> {
		return (await this.request<{ number: string; sent: boolean }>('POST', `pos/tickets/${encodeURIComponent(number)}/email`, { body: { email } })).data;
	}

	// Asking again answers the same invoice number, so it may be resent.
	async posInvoice(number: string): Promise<{ number: string; order_id: number; order_number: string; invoice_number: string; invoice_created: number; replay: boolean }> {
		return (await this.request<{ number: string; order_id: number; order_number: string; invoice_number: string; invoice_created: number; replay: boolean }>('POST', `pos/tickets/${encodeURIComponent(number)}/invoice`, { body: {}, again: true })).data;
	}

	// Signed tickets this till gives up on, journalled before it forgets them. Recording twice is harmless.
	// The coupons the till may take offline, with their scope resolved (shops from 6.9.0 on).
	async posCatalogCoupons(): Promise<{ hash: string; coupons: CatalogCoupon[]; withheld: number }> {
		return (await this.request<{ hash: string; coupons: CatalogCoupon[]; withheld: number }>('GET', 'pos/catalog/coupons')).data;
	}

	async posAbandon(body: AbandonBody): Promise<{ recorded: number; already: number; kept: number }> {
		return (await this.request<{ recorded: number; already: number; kept: number }>('POST', 'pos/tickets/abandoned', { body, again: true })).data;
	}

	// ---- The rental counter (Booking plugin). The shop decides everything, so a refusal comes
	// back as an ApiError whose message is the shop's own sentence.
	async getCounter(): Promise<CounterLists> {
		return (await this.request<CounterLists>('GET', 'booking/counter')).data;
	}

	async scanCounter(text: string): Promise<CounterFound> {
		return (await this.request<CounterFound>('GET', 'booking/scan', { query: { text } })).data;
	}

	async handOver(body: { line: number; piece?: string; quantity?: number; anyway?: boolean }): Promise<CounterAnswer> {
		return (await this.request<CounterAnswer>('POST', 'booking/hand-over', { body })).data;
	}

	async takeBack(body: { movement: number; quantity?: number; state: 'good' | 'repair'; note?: string }): Promise<CounterAnswer> {
		return (await this.request<CounterAnswer>('POST', 'booking/return', { body })).data;
	}

	async undoMove(movement: number): Promise<CounterAnswer> {
		return (await this.request<CounterAnswer>('POST', 'booking/undo', { body: { movement } })).data;
	}

	async getPieces(params: { product_id?: number; state?: string; search?: string; start?: number; limit?: number } = {}): Promise<{ items: Piece[]; total: number }> {
		const { data, meta } = await this.request<Piece[]>('GET', 'booking/pieces', { query: params });
		return { items: data || [], total: Number(meta?.total ?? 0) };
	}

	async addPieces(body: { product_id: number; variant_id?: number; count: number; prefix?: string }): Promise<{ added: number; oversold: string[] }> {
		return (await this.request<{ added: number; oversold: string[] }>('POST', 'booking/pieces', { body })).data;
	}

	async savePiece(id: number, body: { state?: PieceState; note?: string }): Promise<{ piece: Piece; oversold: string[] }> {
		return (await this.request<{ piece: Piece; oversold: string[] }>('PUT', `booking/pieces/${id}`, { body })).data;
	}

	// Public pairing exchange: no token, returns the device token once.
	static async pair(
		baseUrl: string,
		code: string,
		deviceName: string,
		platform: string,
		fetchFn: FetchLike = defaultFetch,
	): Promise<PairResult> {
		const client = new ApiClient(baseUrl, null, fetchFn);
		const { data } = await client.request<PairResult>('POST', 'pair', {
			auth: false,
			body: { code, device_name: deviceName, platform },
		});
		return data;
	}

	// The shop's own bulk operations for a listing (read scope), and running one over a
	// selection (write). The app never learns what they do; the shop does the work.
	async getMassActions(table: string): Promise<MassAction[]> {
		return (await this.request<MassAction[]>('GET', 'massactions', { query: { table } })).data || [];
	}

	async runMassAction(id: number, ids: number[]): Promise<MassActionResult> {
		return (await this.request<MassActionResult>('POST', `massactions/${id}`, { body: { ids } })).data;
	}

	async getSite(): Promise<SiteInfo> {
		return (await this.request<SiteInfo>('GET', 'site')).data;
	}

	// Whitelisted shop config flags used to gate UI.
	async getSettings(): Promise<Settings> {
		return (await this.request<Settings>('GET', 'settings')).data;
	}

	// Search zones by name, or resolve a specific id list (for the price zone picker).
	async getZones(params: { search?: string; ids?: number[]; namekeys?: string[]; type?: string; parent?: string } = {}): Promise<ZoneItem[]> {
		const query: Query = { search: params.search, ids: params.ids?.join(','), namekeys: params.namekeys?.join(','), type: params.type, parent: params.parent };
		return (await this.request<ZoneItem[]>('GET', 'zones', { query })).data;
	}

	// Read an order's billing/shipping address form (fields + values + zone display names).
	async getOrderAddress(id: number, type: 'billing' | 'shipping'): Promise<OrderAddressForm> {
		return (await this.request<OrderAddressForm>('GET', `orders/${id}/address/${type}`)).data;
	}

	// Save an order's billing/shipping address (write scope). Returns the new values + summary.
	async saveOrderAddress(id: number, type: 'billing' | 'shipping', fields: Record<string, string>): Promise<{ address_id: number; values: Record<string, string>; country_name: string; state_name: string; summary: OrderAddress }> {
		return (await this.request<{ address_id: number; values: Record<string, string>; country_name: string; state_name: string; summary: OrderAddress }>('PUT', `orders/${id}/address/${type}`, { body: { fields } })).data;
	}

	// Search users, or resolve a specific id list (for the price user picker).
	async getUsers(params: { search?: string; ids?: number[] } = {}): Promise<UserItem[]> {
		const query: Query = { search: params.search, ids: params.ids?.join(',') };
		return (await this.request<UserItem[]>('GET', 'users', { query })).data;
	}

	// The shop's customers (read scope), searchable and paginated, each with an order count.
	async getCustomers(params: { start?: number; limit?: number; search?: string } = {}): Promise<Paginated<CustomerSummary>> {
		const query: Query = { start: params.start, limit: params.limit, search: params.search };
		const { data, meta } = await this.request<CustomerSummary[]>('GET', 'customers', { query });
		return {
			items: data || [],
			total: Number(meta?.total ?? 0),
			start: Number(meta?.start ?? 0),
			limit: Number(meta?.limit ?? 0),
		};
	}

	// A single customer's profile with their addresses and orders (read scope).
	async getCustomer(id: number): Promise<CustomerDetail> {
		return (await this.request<CustomerDetail>('GET', `customers/${id}`)).data;
	}

	// Delete a customer (write scope). The store refuses (409 has_orders) if they have orders.
	async deleteCustomer(id: number): Promise<{ deleted: number }> {
		return (await this.request<{ deleted: number }>('DELETE', `customers/${id}`)).data;
	}

	// Create a new (guest) customer from an email and optional name (write scope). A login can be
	// added afterwards from the customer's detail. Returns the new customer id.
	async createCustomer(customer: { email: string; name?: string }): Promise<{ id: number }> {
		return (await this.request<{ id: number }>('POST', 'customers', { body: customer })).data;
	}

	// Edit a customer's profile (write scope). Any omitted field is left unchanged; username,
	// password and groups apply to registered customers only. Returns the refreshed detail.
	async updateCustomer(id: number, patch: { name?: string; email?: string; username?: string; password?: string; groups?: number[]; custom_fields?: Record<string, string> }): Promise<CustomerDetail> {
		return (await this.request<CustomerDetail>('PUT', `customers/${id}`, { body: patch })).data;
	}

	// Give a guest a real account, promoting them to a registered customer (write scope).
	async createCustomerAccount(id: number, account: { username: string; password: string; groups?: number[] }): Promise<CustomerDetail> {
		return (await this.request<CustomerDetail>('POST', `customers/${id}/account`, { body: account })).data;
	}

	// Load a customer address-book entry's edit form (aid = 0 for a new address; read scope).
	async getCustomerAddress(id: number, addressId: number): Promise<CustomerAddressForm> {
		return (await this.request<CustomerAddressForm>('GET', `customers/${id}/addresses/${addressId}`)).data;
	}

	// Create or update a customer address (write scope). Returns the refreshed customer detail.
	async saveCustomerAddress(id: number, addressId: number, body: { fields: Record<string, string>; types?: string[]; default?: boolean }): Promise<CustomerDetail> {
		const path = addressId > 0 ? `customers/${id}/addresses/${addressId}` : `customers/${id}/addresses`;
		return (await this.request<CustomerDetail>(addressId > 0 ? 'PUT' : 'POST', path, { body })).data;
	}

	// Unpublish a customer address (write scope). Returns the refreshed customer detail.
	async deleteCustomerAddress(id: number, addressId: number): Promise<CustomerDetail> {
		return (await this.request<CustomerDetail>('DELETE', `customers/${id}/addresses/${addressId}`)).data;
	}

	// Make a customer address the default for its type (write scope). Returns the refreshed detail.
	async setDefaultCustomerAddress(id: number, addressId: number): Promise<CustomerDetail> {
		return (await this.request<CustomerDetail>('PUT', `customers/${id}/addresses/${addressId}/default`)).data;
	}

	// The CMS user groups the operator can assign, from HikaShop's portable acl source (read scope).
	async getGroups(): Promise<UserGroup[]> {
		return (await this.request<UserGroup[]>('GET', 'groups')).data;
	}

	// Promotions (read scope), searchable and paginated. Omit `type` for both coupons and
	// automatic discounts.
	async getDiscounts(params: { start?: number; limit?: number; search?: string; type?: DiscountType } = {}): Promise<Paginated<Discount>> {
		const query: Query = { start: params.start, limit: params.limit, search: params.search, type: params.type };
		const { data, meta } = await this.request<Discount[]>('GET', 'discounts', { query });
		return { items: data || [], total: Number(meta?.total ?? 0), start: Number(meta?.start ?? 0), limit: Number(meta?.limit ?? 0) };
	}

	async getDiscount(id: number): Promise<Discount> {
		return (await this.request<Discount>('GET', `discounts/${id}`)).data;
	}

	// Create a coupon (write scope). Returns the saved coupon.
	async createDiscount(input: DiscountInput): Promise<Discount> {
		return (await this.request<Discount>('POST', 'discounts', { body: input })).data;
	}

	// Update a coupon (write scope). Returns the saved coupon. Partial: the connector keeps every
	// column the payload does not mention.
	async updateDiscount(id: number, input: Partial<DiscountInput>): Promise<Discount> {
		return (await this.request<Discount>('PUT', `discounts/${id}`, { body: input })).data;
	}

	// Delete a coupon (write scope).
	async deleteDiscount(id: number): Promise<{ deleted: number }> {
		return (await this.request<{ deleted: number }>('DELETE', `discounts/${id}`)).data;
	}

	async getOrders(filters: OrderFilters = {}): Promise<Paginated<OrderSummary>> {
		const query: Query = { start: filters.start, limit: filters.limit, status: filters.status, search: filters.search, vendor_id: filters.vendor_id };
		const { data, meta } = await this.request<OrderSummary[]>('GET', 'orders', { query });
		return {
			items: data || [],
			total: Number(meta?.total ?? 0),
			start: Number(meta?.start ?? 0),
			limit: Number(meta?.limit ?? 0),
			fields: (meta?.fields as ProductField[] | undefined) ?? [],
		};
	}

	async getOrder(id: number): Promise<OrderDetail> {
		return (await this.request<OrderDetail>('GET', `orders/${id}`)).data;
	}

	// Create a blank order for a customer (write scope): either an existing user_id, or a guest
	// (name optional, email required). Returns the new order id to open its detail.
	async createOrder(customer: { user_id: number } | { guest: { name?: string; email: string } }): Promise<{ id: number }> {
		return (await this.request<{ id: number }>('POST', 'orders', { body: customer })).data;
	}

	// Change an order's status (write scope). notify asks the store to email the customer.
	async setOrderStatus(id: number, status: string, opts: { notify?: boolean; reason?: string } = {}): Promise<OrderStatusResult> {
		const { data } = await this.request<OrderStatusResult>('POST', `orders/${id}/status`, {
			body: { status, notify: !!opts.notify, reason: opts.reason ?? '' },
		});
		return data;
	}

	// Change a product line's quantity (write scope; 0 removes the line). Stock + totals adjust.
	async setOrderProductQuantity(id: number, lineId: number, quantity: number): Promise<{ id: number; items: OrderItem[]; totals: OrderDetail['totals'] }> {
		const { data } = await this.request<{ id: number; items: OrderItem[]; totals: OrderDetail['totals'] }>('PUT', `orders/${id}/products/${lineId}`, { body: { quantity } });
		return data;
	}

	// An order's parcels and the lines still to ship (read scope). not_supported before HikaShop 6.9.0.
	async getOrderShipments(id: number): Promise<OrderShipments> {
		return (await this.request<OrderShipments>('GET', `orders/${id}/shipments`)).data;
	}

	// Record a parcel (write scope); the order status may follow. Refused (code refused, the
	// message says why) when nothing is left to ship or a quantity is above what is left.
	async createOrderShipment(id: number, parcel: NewParcel): Promise<NewParcelResult> {
		return (await this.request<NewParcelResult>('POST', `orders/${id}/shipments`, { body: parcel })).data;
	}

	// Price a product in this order's context so the app can pre-fill an editable line (read scope).
	async precomputeOrderProduct(id: number, productId: number, quantity = 1): Promise<OrderProductPrecompute> {
		return (await this.request<OrderProductPrecompute>('GET', `orders/${id}/products/precompute`, { query: { product_id: productId, quantity } })).data;
	}

	// Add a product line to the order (write scope). price is ex-tax; tax is recomputed from the rates.
	async addOrderProduct(id: number, line: { product_id: number; quantity: number; price: number; tax_namekeys: string[] }): Promise<{ id: number; items: OrderItem[]; totals: OrderDetail['totals'] }> {
		const { data } = await this.request<{ id: number; items: OrderItem[]; totals: OrderDetail['totals'] }>('POST', `orders/${id}/products`, { body: line });
		return data;
	}

	// Cheap change tokens for the app's cacheable resources (read scope), so big payloads are
	// only re-downloaded when they actually change on the site.
	async getVersion(lang: string): Promise<{ i18n: string; statuses: string; languages: string }> {
		return (await this.request<{ i18n: string; statuses: string; languages: string }>('GET', 'version', { query: { lang } })).data;
	}

	// The shop's languages, and whether content translation is possible at all (read scope).
	async getShopLanguages(): Promise<ShopLanguages> {
		return (await this.request<ShopLanguages>('GET', 'languages')).data;
	}

	// What can be translated on one product or category, and what each language says today.
	async getContentTranslations(type: 'products' | 'categories', id: number): Promise<ContentTranslations> {
		return (await this.request<ContentTranslations>('GET', `${type}/${id}/translations`)).data;
	}

	// Save translated text, keyed by language id then column (write scope). Send only what changed.
	async setContentTranslations(type: 'products' | 'categories', id: number, values: TranslationValues): Promise<{ id: number; saved: number }> {
		return (await this.request<{ id: number; saved: number }>('PUT', `${type}/${id}/translations`, { body: values })).data;
	}

	// The shop's published order statuses in configured order (read scope).
	async getStatuses(): Promise<OrderStatusDef[]> {
		return (await this.request<OrderStatusDef[]>('GET', 'statuses')).data;
	}

	// HikaShop's full translation dictionary for a locale (read scope), so the app can render
	// HikaShop-sourced strings in the operator's language and reflect the merchant's overrides.
	async getTranslations(lang: string): Promise<{ locale: string; strings: Record<string, string> }> {
		return (await this.request<{ locale: string; strings: Record<string, string> }>('GET', 'i18n', { query: { lang } })).data;
	}

	// List the shop's published coupons (read scope).
	async getCoupons(search?: string): Promise<Coupon[]> {
		return (await this.request<Coupon[]>('GET', 'coupons', { query: { search } })).data;
	}

	// Apply a coupon code to an order (write scope); the store validates and computes it.
	async applyOrderCoupon(id: number, code: string): Promise<{ id: number; fees: OrderFees; totals: OrderDetail['totals'] }> {
		const { data } = await this.request<{ id: number; fees: OrderFees; totals: OrderDetail['totals'] }>('POST', `orders/${id}/coupon`, { body: { code } });
		return data;
	}

	// Remove the discount/coupon from an order (write scope).
	async removeOrderCoupon(id: number): Promise<{ id: number; fees: OrderFees; totals: OrderDetail['totals'] }> {
		const { data } = await this.request<{ id: number; fees: OrderFees; totals: OrderDetail['totals'] }>('DELETE', `orders/${id}/coupon`);
		return data;
	}

	// Set the order-level discount / shipping / payment fees (write scope). amount is ex-tax;
	// tax is recomputed by the store from the chosen rate namekeys. Returns the new fees + totals.
	// The shipping / payment methods this order can be moved to (read scope). Built by the shop's
	// own plugins, so it includes the services a carrier plugin expands from one stored method.
	async getOrderMethods(id: number): Promise<OrderMethods> {
		return (await this.request<OrderMethods>('GET', `orders/${id}/methods`)).data;
	}

	async saveOrderFees(id: number, fees: Record<'discount' | 'shipping' | 'payment', {
		amount: number;
		tax_namekeys: string[];
		code?: string;
		method?: string;
		// One entry per shipment, for an order that ships from several warehouses.
		groups?: { key: string; method: string; price: number; tax: number }[];
	}>): Promise<{ id: number; fees: OrderFees; totals: OrderDetail['totals'] }> {
		const { data } = await this.request<{ id: number; fees: OrderFees; totals: OrderDetail['totals'] }>('PUT', `orders/${id}/fees`, { body: { fees } });
		return data;
	}

	// Save custom order field values (write scope). Returns the persisted values + files.
	async saveOrderFields(id: number, fields: Record<string, string>): Promise<{ id: number; custom_fields: Record<string, string | null>; custom_field_files: Record<string, FieldFile[]> }> {
		const { data } = await this.request<{ id: number; custom_fields: Record<string, string | null>; custom_field_files: Record<string, FieldFile[]> }>('PUT', `orders/${id}/fields`, {
			body: { fields },
		});
		return data;
	}

	async getDashboard(range = 'week'): Promise<DashboardStats> {
		return (await this.request<DashboardStats>('GET', 'stats/dashboard', { query: { range } })).data;
	}

	async getProducts(filters: { start?: number; limit?: number; search?: string; category_id?: number; ids?: number[]; vendor_id?: number } = {}): Promise<Paginated<ProductSummary>> {
		const query: Query = { start: filters.start, limit: filters.limit, search: filters.search, category_id: filters.category_id, ids: filters.ids?.join(','), vendor_id: filters.vendor_id };
		const { data, meta } = await this.request<ProductSummary[]>('GET', 'products', { query });
		return {
			items: data || [],
			total: Number(meta?.total ?? 0),
			start: Number(meta?.start ?? 0),
			limit: Number(meta?.limit ?? 0),
			fields: (meta?.fields as ProductField[] | undefined) ?? [],
		};
	}

	// Resolve a scanned barcode (GTIN or SKU) to a single product (read scope). Throws a
	// not_found ApiError when nothing matches, which the caller shows as "unknown barcode".
	async lookupBarcode(barcode: string): Promise<BarcodeMatch> {
		return (await this.request<BarcodeMatch>('GET', 'products/lookup', { query: { barcode } })).data;
	}

	// HikaAuction: the auctions by state, one with its bids, and what the shop can do to them.
	async getAuctions(params: { status?: 'running' | 'upcoming' | 'ended' | 'all'; search?: string; start?: number; limit?: number } = {}): Promise<Paginated<AuctionItem>> {
		const query: Query = { status: params.status, search: params.search, start: params.start, limit: params.limit };
		const { data, meta } = await this.request<AuctionItem[]>('GET', 'auction/list', { query });
		return { items: data || [], total: Number(meta?.total ?? 0), start: Number(meta?.start ?? 0), limit: Number(meta?.limit ?? 0) };
	}

	async getAuction(id: number): Promise<AuctionDetail> {
		return (await this.request<AuctionDetail>('GET', `auction/${id}`)).data;
	}

	async restartAuction(id: number): Promise<AuctionItem> {
		return (await this.request<AuctionItem>('POST', `auction/${id}/restart`, { body: {} })).data;
	}

	async deleteAuctionBid(id: number): Promise<void> {
		await this.request('DELETE', `auction/bids/${id}`);
	}

	async getAuctionApprovals(params: { status?: ApprovalStatus | 'all'; start?: number; limit?: number } = {}): Promise<Paginated<AuctionApproval>> {
		const query: Query = { status: params.status, start: params.start, limit: params.limit };
		const { data, meta } = await this.request<AuctionApproval[]>('GET', 'auction/approvals', { query });
		return { items: data || [], total: Number(meta?.total ?? 0), start: Number(meta?.start ?? 0), limit: Number(meta?.limit ?? 0) };
	}

	// The bidder is told by email, as from the backend, unless notify is false.
	async decideAuctionApproval(id: number, decision: 'approve' | 'decline', body: { note?: string; notify?: boolean } = {}): Promise<AuctionApproval> {
		return (await this.request<AuctionApproval>('POST', `auction/approvals/${id}/${decision}`, { body })).data;
	}

	// HikaMarket: what waits for the owner's approval, the vendors and what is owed to them, and paying one.
	async getMarketApprovals(): Promise<MarketApprovals> {
		return (await this.request<MarketApprovals>('GET', 'market/approvals')).data;
	}

	// The vendor is told by email, as from the backend, unless notify is false.
	async decideMarketProduct(id: number, decision: 'approve' | 'decline', body: { message?: string; notify?: boolean } = {}): Promise<MarketWaitingProduct> {
		return (await this.request<MarketWaitingProduct>('POST', `market/products/${id}/${decision}`, { body })).data;
	}

	async getMarketVendors(params: { search?: string; due?: boolean; start?: number; limit?: number } = {}): Promise<Paginated<MarketVendor>> {
		const query: Query = { search: params.search, due: params.due ? 1 : undefined, start: params.start, limit: params.limit };
		const { data, meta } = await this.request<MarketVendor[]>('GET', 'market/vendors', { query });
		return { items: data || [], total: Number(meta?.total ?? 0), start: Number(meta?.start ?? 0), limit: Number(meta?.limit ?? 0) };
	}

	// HikaMarket: the profile of the vendor this device works for (a vendor's device only).
	async getVendorProfile(): Promise<VendorProfile> {
		return (await this.request<VendorProfile>('GET', 'market/vendor')).data;
	}

	async saveVendorProfile(patch: Partial<Pick<VendorProfile, 'name' | 'description' | 'terms'>>): Promise<VendorProfile> {
		return (await this.request<VendorProfile>('PUT', 'market/vendor', { body: patch })).data;
	}

	// HikaMarket, a vendor's device: what the market owes it, and asking to be paid.
	async getVendorEarnings(): Promise<VendorEarnings> {
		return (await this.request<VendorEarnings>('GET', 'market/earnings')).data;
	}

	async requestVendorPayment(): Promise<VendorEarnings> {
		return (await this.request<VendorEarnings>('POST', 'market/earnings/request')).data;
	}

	async getMarketVendor(id: number): Promise<MarketVendorDetail> {
		return (await this.request<MarketVendorDetail>('GET', `market/vendors/${id}`)).data;
	}

	async publishMarketVendor(id: number): Promise<MarketVendorDetail> {
		return (await this.request<MarketVendorDetail>('POST', `market/vendors/${id}/publish`, { body: {} })).data;
	}

	// Records the payment of all that is owed, as Pay then a manual payment in the backend.
	async payMarketVendor(id: number, notify: boolean): Promise<MarketVendorDetail> {
		return (await this.request<MarketVendorDetail>('POST', `market/vendors/${id}/pay`, { body: { notify } })).data;
	}

	// HikaSerial: its packs, a serial by code, and the check at the door (with consume, marks it used).
	async getSerialPacks(): Promise<SerialPack[]> {
		return (await this.request<SerialPack[]>('GET', 'serial/packs')).data;
	}

	async findSerials(code: string): Promise<{ items: SerialItem[]; exact: boolean }> {
		const { data, meta } = await this.request<SerialItem[]>('GET', 'serial/find', { query: { code } });
		return { items: data, exact: meta?.exact === true };
	}

	async getSerial(id: number): Promise<SerialDetail> {
		return (await this.request<SerialDetail>('GET', `serial/${id}`)).data;
	}

	async scanSerial(code: string, consume: boolean): Promise<SerialScan> {
		return (await this.request<SerialScan>('POST', 'serial/scan', { body: { code, consume } })).data;
	}

	async consumeSerial(id: number): Promise<SerialScan> {
		return (await this.request<SerialScan>('POST', `serial/${id}/consume`, { body: {} })).data;
	}

	// Web Push: the shop's own VAPID public key, then registering or dropping this browser.
	async getPushKey(): Promise<PushKey> {
		return (await this.request<PushKey>('GET', 'push/key')).data;
	}

	// The inbox: add-on alerts the shop keeps for a device without Web Push (the Android app).
	// Without since, only the id to start from comes back.
	async getPushInbox(since?: number): Promise<PushInbox> {
		const query: Query = { since };
		const data = (await this.request<PushInbox>('GET', 'push/inbox', { query })).data;
		return { items: data?.items || [], last: Number(data?.last ?? since ?? 0) };
	}

	// Which add-on kinds the shop keeps in this device's inbox; none empties it.
	async putPushInbox(kinds: string[]): Promise<string[]> {
		const body = { kinds: Object.fromEntries(kinds.map((k) => [k, true])) };
		return (await this.request<{ kinds: string[] }>('PUT', 'push/inbox', { body })).data?.kinds || [];
	}

	async putPushSubscription(body: PushSubscriptionBody): Promise<void> {
		await this.request('PUT', 'push/subscription', { body });
	}

	async deletePushSubscription(endpoint: string): Promise<void> {
		await this.request('DELETE', 'push/subscription', { body: { endpoint } });
	}

	// Sellable items at or below a stock threshold, lowest first (read scope), for stock alerts.
	async getLowStock(params: { threshold?: number; limit?: number } = {}): Promise<LowStockItem[]> {
		const query: Query = { threshold: params.threshold, limit: params.limit };
		return (await this.request<LowStockItem[]>('GET', 'products/low-stock', { query })).data || [];
	}

	async getProduct(id: number): Promise<ProductDetail> {
		return (await this.request<ProductDetail>('GET', `products/${id}`)).data;
	}

	// Reference data for the product editor (currencies, taxes, categories, access levels...).
	async getProductMeta(): Promise<ProductMeta> {
		return (await this.request<ProductMeta>('GET', 'products/meta')).data;
	}

	// Update a product's core fields (write scope). Returns the full refreshed product.
	async updateProduct(id: number, fields: Record<string, unknown>): Promise<ProductDetail> {
		return (await this.request<ProductDetail>('PUT', `products/${id}`, { body: fields })).data;
	}

	async createProduct(fields: Record<string, unknown>): Promise<ProductDetail> {
		return (await this.request<ProductDetail>('POST', 'products', { body: fields })).data;
	}

	async deleteProduct(id: number): Promise<{ id: number; deleted: boolean }> {
		return (await this.request<{ id: number; deleted: boolean }>('DELETE', `products/${id}`)).data;
	}

	async setProductPrices(id: number, prices: unknown[]): Promise<ProductPrice[]> {
		return (await this.request<ProductPrice[]>('PUT', `products/${id}/prices`, { body: { prices } })).data;
	}

	async setProductCategories(id: number, categories: number[]): Promise<{ id: number; name: string }[]> {
		return (await this.request<{ id: number; name: string }[]>('PUT', `products/${id}/categories`, { body: { categories } })).data;
	}

	async uploadProductMedia(id: number, kind: 'images' | 'files', file: { name: string; data: string; description?: string; access?: Access }): Promise<ProductFile> {
		return (await this.request<ProductFile>('POST', `products/${id}/${kind}`, { body: file })).data;
	}

	// Attach an already-uploaded file (from the media browser) by its path.
	async attachProductMedia(id: number, kind: 'images' | 'files', file: { path: string; name?: string; description?: string; access?: Access }): Promise<ProductFile> {
		return (await this.request<ProductFile>('POST', `products/${id}/${kind}`, { body: file })).data;
	}

	// Edit a file's options (name, description, access, free_download).
	async updateProductFile(id: number, fileId: number, opts: { name?: string; description?: string; access?: Access; free_download?: boolean }): Promise<ProductFile> {
		return (await this.request<ProductFile>('PUT', `products/${id}/files/${fileId}`, { body: opts })).data;
	}

	async deleteProductFile(id: number, fileId: number): Promise<{ id: number; deleted: boolean }> {
		return (await this.request<{ id: number; deleted: boolean }>('DELETE', `products/${id}/files/${fileId}`)).data;
	}

	// Browse the shop's upload folder for the media picker: images (public folder) or
	// downloadable files (secure folder).
	async browseMedia(folder = '', type: 'image' | 'file' = 'image', opts: { search?: string; limit?: number; offset?: number } = {}): Promise<MediaListing> {
		const query: Record<string, string | number> = { folder, type };
		if (opts.search) query.search = opts.search;
		if (opts.limit != null) query.limit = opts.limit;
		if (opts.offset) query.offset = opts.offset;
		return (await this.request<MediaListing>('GET', 'media/browse', { query })).data;
	}

	// One image's bytes, through the API rather than from the shop's own url.
	//
	// The site serves its images with no cross-origin header, so an <img> from there taints any
	// canvas it is drawn into and the edited result cannot be read back. Here they arrive from
	// the API, which does send one, and become a blob the editor can both show and export.
	async mediaContent(path: string): Promise<Blob> {
		const url = this.url('media/content', { path });
		const res = await fetch(url, {
			headers: this.token ? { Authorization: `Bearer ${this.token}` } : {},
			cache: 'no-store',
		});
		if (!res.ok) throw Object.assign(new Error('media_content'), { code: res.status === 404 ? 'not_found' : 'generic' });
		return await res.blob();
	}

	// Upload a file for an ajax image/file custom field; returns its stored path + url.
	async uploadFieldFile(table: 'product' | 'category' | 'order', namekey: string, file: { data: string; name: string }): Promise<FieldFile> {
		return (await this.request<FieldFile>('POST', `fields/${table}/${namekey}/file`, { body: file })).data;
	}

	// Reorder a product's images and/or files (write scope); ids in the desired order.
	async setProductMediaOrder(id: number, order: { images?: number[]; files?: number[] }): Promise<{ images: ProductImage[]; files: ProductFile[] }> {
		return (await this.request<{ images: ProductImage[]; files: ProductFile[] }>('PUT', `products/${id}/media/order`, { body: order })).data;
	}

	async createCharacteristic(body: { parent_id?: number; value: string }): Promise<{ id: number; value: string; parent_id: number }> {
		return (await this.request<{ id: number; value: string; parent_id: number }>('POST', 'products/characteristics', { body })).data;
	}

	// Create a product category (write scope). No parent_id creates a top-level one.
	async createCategory(body: CategoryInput): Promise<{ id: number; name: string; parent_id: number; published: boolean }> {
		return (await this.request<{ id: number; name: string; parent_id: number; published: boolean }>('POST', 'products/categories', { body })).data;
	}

	// Create a manufacturer / brand (write scope).
	async createManufacturer(body: CategoryInput): Promise<{ id: number; name: string; parent_id: number; published: boolean }> {
		return (await this.request<{ id: number; name: string; parent_id: number; published: boolean }>('POST', 'products/manufacturers', { body })).data;
	}

	// Category management (read/write scope).
	// One level of the category tree. Without a parent this is the top level; `search` instead
	// looks through the whole tree and returns each match with its ancestors.
	async listCategories(opts: {
		type?: 'product' | 'manufacturer';
		parent_id?: number;
		search?: string;
		start?: number;
		limit?: number;
		all?: boolean; // every category of the type, flat, rather than one level
		ids?: number[]; // resolve a stored selection back to names
	} = {}): Promise<Paginated<CategoryListItem>> {
		const query: Query = {
			type: opts.type ?? 'product',
			parent_id: opts.parent_id,
			search: opts.search,
			start: opts.start,
			limit: opts.limit,
			all: opts.all ? 1 : undefined,
			ids: opts.ids?.length ? opts.ids.join(',') : undefined,
		};
		const { data, meta } = await this.request<CategoryListItem[]>('GET', 'categories', { query });
		return {
			items: data || [],
			total: Number(meta?.total ?? 0),
			start: Number(meta?.start ?? 0),
			limit: Number(meta?.limit ?? 0),
		};
	}

	// The whole tree, for the pickers that render one (a product's categories, a discount's).
	// It pages through rather than asking for everything at once, so the server never builds an
	// unbounded response. A picker still holds every category in memory, which is the next thing
	// to address for a shop with thousands of them.
	async listAllCategories(type: 'product' | 'manufacturer' = 'product'): Promise<CategoryListItem[]> {
		const all: CategoryListItem[] = [];
		for (let start = 0; start < 20000; ) {
			const page = await this.listCategories({ type, start, limit: 200, all: true });
			all.push(...page.items);
			if (page.items.length === 0 || all.length >= page.total) break;
			start += page.items.length;
		}
		return all;
	}

	async getCategory(id: number): Promise<CategoryDetail> {
		return (await this.request<CategoryDetail>('GET', `categories/${id}`)).data;
	}

	// Partial: the connector writes only the fields the payload carries.
	async updateCategory(id: number, body: Partial<CategoryInput>): Promise<CategoryDetail> {
		return (await this.request<CategoryDetail>('PUT', `categories/${id}`, { body })).data;
	}

	async deleteCategory(id: number): Promise<{ id: number; deleted: boolean }> {
		return (await this.request<{ id: number; deleted: boolean }>('DELETE', `categories/${id}`)).data;
	}

	async setProductVariants(id: number, variants: unknown[]): Promise<{ characteristics: ProductCharacteristic[]; variants: ProductVariant[] }> {
		return (await this.request<{ characteristics: ProductCharacteristic[]; variants: ProductVariant[] }>('PUT', `products/${id}/variants`, { body: { variants }, again: false })).data;
	}

	// Edit a single variant (write scope). Returns the refreshed variant as a product detail.
	async updateVariant(productId: number, variantId: number, body: Record<string, unknown>): Promise<ProductDetail> {
		return (await this.request<ProductDetail>('PUT', `products/${productId}/variants/${variantId}`, { body })).data;
	}

	// Set a product's tracked quantity (write scope). A negative value means "unlimited".
	async setProductStock(id: number, quantity: number): Promise<{ id: number; quantity: number }> {
		const { data } = await this.request<{ id: number; quantity: number }>('POST', `products/${id}/stock`, {
			again: true,
			body: { quantity },
		});
		return data;
	}
}
