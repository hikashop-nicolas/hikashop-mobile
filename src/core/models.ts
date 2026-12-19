// Data shapes returned by the HikaShop connector API (Phase 0), plus the local Store record.

export type Scope = 'read' | 'write' | 'pos';

export interface PairResult {
	token: string;
	scopes: Scope[];
	device_id: number;
}

export interface SiteInfo {
	app: string;
	// Semver: minor for added fields and endpoints, major for a break. A connector older than the
	// string form reports the number 1.
	api_version: string | number;
	// What the site calls itself (Joomla's sitename, the blog name on WordPress). May be empty.
	site_name?: string;
	hikashop_version: string | null;
	cms: { name: string; version: string | null };
	edition: string;
	// The shop's logo (HikaShop config > Main > Logo), absolute; '' when the merchant set none.
	logo?: string;
	currency: { default: number };
	price_with_tax: boolean;
	operator: { id: number; name: string; role: string };
	scopes: Scope[];
	// booking_*: the Booking plugin, absent without it.
	// tables: ordering at the table (the Restaurant plugin), whose bills the till pays
	// vendor: the HikaMarket vendor this device works for (a vendor's device), with whether it may edit its profile
	capabilities: { pos: boolean; push: boolean; multivendor: boolean; auction?: boolean; serial?: boolean; market?: boolean; vendor?: VendorCapability; booking_counter?: boolean; booking_pieces?: boolean; tables?: boolean; pos_tips?: number[] | false; pos_cards?: string[]; pos_card_reference?: boolean; pos_fiscal?: boolean | number };
	// What HikaShop's access levels allow this operator, by kind of record ('product', 'order',
	// 'category', 'discount', 'user', 'dashboard', ...). Absent on an older connector, which is
	// read as "allowed": the shop is the one that enforces this, the app only avoids offering
	// what it would be refused.
	permissions?: Record<string, { view: boolean; manage: boolean; delete: boolean }>;
	// '' for the shop's own devices; a plugin's kind otherwise ('vendor': a HikaMarket vendor).
	device_kind?: string;
	// The endpoints this device is refused (by name, as the connector names them), so the app
	// does not offer them. Absent: nothing is known to be refused.
	refused_endpoints?: string[];
}

export interface OrderSummary {
	id: number;
	number: string;
	status: string;
	created: number;
	total: number;
	currency_id: number;
	total_text?: string; // the total as the shop formats it (HikaShop 6.9.0)
	customer: { name: string | null; email: string | null };
	custom_fields?: Record<string, string>;
}

export interface OrderItem {
	id: number; // order_product_id
	name: string;
	code: string;
	quantity: number;
	price: number;
	tax: number;
	editable: boolean; // false for legacy "additional" fee lines
}

// How an address reads is a shop setting (Configuration > Checkout) and the right order differs
// by country, so the connector renders it with HikaShop's own format and the app shows that. The
// individual columns stay for editing and for the rare shop that empties the format.
export interface FormattedAddress {
	text: string;      // full block, newline separated
	one_line: string;  // condensed, for list rows
}

export interface OrderAddress {
	name: string;
	company: string;
	street: string;
	city: string;
	post_code: string;
	formatted?: FormattedAddress;
}

export interface OrderHistoryEntry {
	status: string;
	created: number;
	type: string;
	reason: string;
	notified: boolean;
}

// A tax rate the operator can apply to an order fee.
export interface TaxRate {
	namekey: string;
	rate: number; // fraction, e.g. 0.2 for 20%
}

// An editable order-level fee. amount is ex-tax; tax is the computed total; tax_namekeys
// are the applied rates. method is present for shipping/payment; code for discount.
export interface OrderFee {
	amount: number;
	tax: number;
	tax_namekeys: string[];
	method?: string;
	// What the merchant calls that method, from the shop's own plugins. Falls back to the stored
	// slug when the plugin is gone, and is empty for an order shipped from several warehouses,
	// which is on no single method.
	method_name?: string;
	code?: string;
}

export interface OrderFees {
	discount: OrderFee;
	shipping: OrderFee;
	payment: OrderFee;
}

// One shipment of an order that ships from several warehouses. `key` is the warehouse; price and
// tax are that shipment's own, both tax-included, as the backend edits them.
export interface OrderShippingGroup {
	key: string;
	current: string;
	price: number;
	tax: number;
}

// The methods an order can be moved to, as the shop's own plugins enumerate them. `current` and
// each option's `value` pair the method with its id ("manual_3"); '_' means none is set.
export interface OrderMethodChoice {
	current: string;
	// True when the order ships from several warehouses, in which case `groups` holds one
	// shipment each and `current` describes none of them.
	multiple: boolean;
	options: { value: string; label: string }[];
	groups?: OrderShippingGroup[];
}

export interface OrderMethods {
	shipping: OrderMethodChoice;
	payment: OrderMethodChoice;
}

// A shop order status (from GET /statuses), in the shop's configured order.
export interface OrderStatusDef {
	namekey: string; // what the status endpoint expects
	name: string; // translated name (site locale)
	label_key: string; // ORDER_STATUS_* key, for dictionary resolution
	color: string; // merchant-set hex, or ''
}

// Content translation: the merchant's own product and category text in the shop's other
// languages. Where the shop stores it (Falang rows or Joomla override files) is the connector's
// business; the app only sees columns and values.
export interface ShopLanguage {
	id: number;
	code: string; // xx-XX, the tag the shop files its pack under
	shortcode: string;
	// The language the shop itself is written in. Offered, since overriding the shop's own wording
	// is a real thing to want, but never the one the editor opens on.
	site_default?: boolean;
}

export interface ShopLanguages {
	// False when the shop has one language, or translating is off for its edition or settings.
	enabled: boolean;
	languages: ShopLanguage[];
}

export interface TranslatableColumn {
	name: string; // the shop column, e.g. product_name
	type: 'text' | 'multiline' | 'html';
	// Custom fields carry the merchant's own label; HikaShop's own columns carry none, since the
	// app already names them in the operator's language.
	label?: string;
}

// Keyed by language id (as a string, since it arrives as a JSON object key), then by column.
export type TranslationValues = Record<string, Record<string, string>>;

export interface ContentTranslations {
	enabled: boolean;
	languages: ShopLanguage[];
	columns: TranslatableColumn[];
	original: Record<string, string>; // the text being translated from
	values: TranslationValues;
}

// A shop coupon (from GET /coupons), for the operator to browse and apply to an order.
export interface Coupon {
	id: number;
	code: string;
	flat_amount: number;
	percent_amount: number;
	currency_id: number;
	start: number;
	end: number;
	quota: number;
	used_times: number;
	minimum_order: number;
}

// A product priced in an order's context, ready to be added as a line (editable first).
export interface OrderProductPrecompute {
	product_id: number;
	name: string;
	code: string;
	quantity: number;
	price: number; // ex-tax
	tax: number;
	tax_namekeys: string[];
}

export interface OrderDetail {
	id: number;
	number: string;
	status: string;
	created: number;
	modified: number;
	currency_id: number;
	totals: { total: number; discount: number; shipping: number; payment: number; tax: number };
	customer: { name: string; email: string };
	payment_method: string;
	shipping_method: string;
	invoice_number: string;
	invoice_created: number;
	items: OrderItem[];
	billing_address: OrderAddress | null;
	shipping_address: OrderAddress | null;
	// Where the parcel actually goes when the shipping method delivers somewhere other than the
	// customer: a parcel shop, a locker, a pickup point. It replaces the shipping address rather
	// than adding to it, and is not the merchant's to edit. Empty when there is none.
	shipping_address_override?: string[];
	history: OrderHistoryEntry[];
	// Shop-defined custom order fields: definitions (same shape as ProductField),
	// their current values, and resolved files for ajax image/file fields.
	fields: ProductField[];
	custom_fields: Record<string, string | null>;
	custom_field_files: Record<string, FieldFile[]>;
	fees: OrderFees;
	tax_rates: TaxRate[];
	// Its parcels and what is left to ship; null on a HikaShop before 6.9.0, which records none.
	shipments?: OrderShipments | null;
	// What the shop's plugins say of the order.
	sections?: PluginSection[];
	// HikaMarket, a vendor's device: the statuses a sub-order already paid to the vendor may move
	// between (null: any), and which of its addresses the vendor may edit.
	status_choices?: string[] | null;
	address_edit?: { billing: boolean; shipping: boolean };
	// What of its content the vendor may change: only on an order it created itself.
	content_edit?: OrderContentEdit;
}

export interface OrderContentEdit { products: boolean; coupon: boolean; shipping: boolean; payment: boolean }

// A parcel's lines, and the lines still to ship: an order line (items.id) and how many of it.
export interface ShipmentLine {
	line_id: number;
	name: string;
	quantity: number;
}

export type ParcelState = 'created' | 'labelled' | 'shipped' | 'delivered' | 'returned' | 'cancelled';

export interface Parcel {
	id: number;
	created: number;
	state: ParcelState;
	carrier: string;
	// Who recorded it: manual (the backend), app, status, massaction, or plg.<plugin>.
	source: string;
	// url is empty when the tracking page is unknown.
	tracking: { number: string; url: string }[];
	notified: boolean;
	items: ShipmentLine[];
}

export interface OrderShipments {
	parcels: Parcel[];
	remaining: ShipmentLine[];
}

// A parcel to record. items left out means everything still to ship.
export interface NewParcel {
	items?: { line_id: number; quantity: number }[];
	carrier?: string;
	tracking?: { number: string; url: string }[];
	message?: string;
	notify?: boolean;
}

export interface NewParcelResult {
	id: number;
	// The order's status now, which may have moved with the parcel.
	status: string;
	notified: boolean;
}

// Read only information a plugin of the shop adds to a record.
export interface PluginSection {
	key: string;
	title: string;
	rows: {
		label: string;
		value: string;
		url: string;
		badge: { text: string; tone: 'neutral' | 'success' | 'warning' | 'danger' } | null;
		ref: { type: 'customer' | 'order' | 'product'; id: number } | null;
	}[];
}

// Settings a plugin of the shop adds to a record, edited with the custom field widgets.
export interface PluginGroup {
	key: string;
	title: string;
	fields: (ProductField & { value: string; readonly: boolean; description: string })[];
}

// ---- The rental counter (Booking plugin) -----------------------------------

export interface CounterLine {
	line: number;
	order_id: number;
	order_number: string;
	order_status: string;
	can_go_out: boolean;
	customer: string;
	phone: string;
	product_id: number;
	variant_id: number;
	name: string;
	quantity: number;
	given: number;
	dates: string;
	needs_piece: boolean;
	other_variant: boolean;
}

export interface CounterMovement {
	movement: number;
	piece: string;
	name: string;
	quantity: number;
	order_id: number;
	order_number: string;
	customer: string;
	phone: string;
	out: number;
	due: number;
	due_text: string;
	in: number;
	late: boolean;
	due_today: boolean;
	state: string;
	note: string;
	by: string;
}

export type PieceState = 'service' | 'repair' | 'retired';

export interface Piece {
	piece_id: number;
	code: string;
	product_id: number;
	variant_id: number;
	name: string;
	state: PieceState;
	note: string;
	out: boolean;
	order_id: number;
	order_number: string;
	due: number;
}

export interface CounterLists {
	day: string;
	today: CounterLine[];
	tomorrow: CounterLine[];
	out: CounterMovement[];
	moves: CounterMovement[];
}

export interface CounterFound {
	type: 'piece' | 'orders' | 'none';
	text: string;
	piece: Piece | null;
	movement: CounterMovement | null;
	lines: CounterLine[];
	movements: CounterMovement[];
}

// What a move answers. anyway: nothing was done, the same can be sent again with anyway.
export interface CounterAnswer {
	type: 'success' | 'warning';
	code: string;
	text: string;
	movement: number;
	anyway: boolean;
	counter: CounterLists;
}

export interface DashboardStats {
	range: string;
	// The shop's currency, so the totals can be shown as money.
	currency_id?: number;
	totals: { revenue: number; orders: number; average_order: number; customers: number };
	// The same figures for the period immediately before, of the same length.
	previous?: { revenue: number; orders: number; average_order: number; customers: number };
	// How the series is bucketed, which decides how a point is labelled.
	series_granularity?: 'hour' | 'day' | 'week';
	revenue_series: { date: string; revenue: number }[];
	top_products: { name: string; quantity: number }[];
}

// A bulk operation the merchant built in the shop's backend and flagged onto a listing. The app
// does not know what any of them do: it supplies the selection and reports what came back.
export interface MassAction {
	id: number;
	name: string;
	description: string;
	table: string;
	// True when it holds a step this operator is not allowed to run (PHP, SQL, an HTTP call), so
	// running it would quietly do less than its name promises.
	restricted: boolean;
}

export interface MassActionResult {
	ok: boolean;
	count: number;
	report: string[];
}

export interface Paginated<T> {
	items: T[];
	total: number;
	start: number;
	limit: number;
	// The custom fields the merchant chose to show in this listing, if any. A phone row is
	// narrow, so this is its own setting rather than the backend listing one.
	fields?: ProductField[];
}

export interface OrderStatusResult {
	id: number;
	status: string;
	changed: boolean;
	notified: boolean;
}

export interface ProductSummary {
	id: number;
	name: string;
	code: string;
	quantity: number; // -1 means unlimited
	published: boolean;
	has_variants: boolean;
	image: string; // thumbnail URL ('' if none)
	price: number | null;
	currency_id: number;
	custom_fields?: Record<string, string>;
}

export interface ProductPrice {
	id: number;
	value: number; // always tax-exclusive
	currency_id: number;
	min_quantity: number;
	access: Access;
	users: number[]; // restrict to specific users (preserved round-trip)
	zone_ids: number[]; // restrict to zones (preserved round-trip)
	start_date: number;
	end_date: number;
}

export interface ProductImage {
	id: number;
	name: string;
	path: string;
	url: string;
	ordering: number;
	description: string;
}

export interface ProductFile extends ProductImage {
	access: Access;
	free_download: boolean;
}

// A page of the shop upload folder from GET /media/browse.
export interface MediaListing {
	folder: string;
	parent: string;
	has_parent: boolean;
	folders: { name: string; path: string }[];
	images: { name: string; path: string; url: string }[];
	// How many files the folder holds once the search is applied, and where this page starts.
	// A media folder can hold thousands, so the grid asks for them a page at a time.
	total: number;
	offset: number;
}

export interface CharacteristicValue {
	id: number;
	value: string;
}

export interface ProductCharacteristic {
	id: number;
	name: string;
	values: CharacteristicValue[];
}

export interface VariantValue {
	option_id: number;
	option_name: string;
	value_id: number;
	value: string;
}

export interface ProductVariant {
	id: number;
	code: string;
	quantity: number;
	published: boolean;
	price: number | null;
	values: VariantValue[];
}

export interface ProductDetail {
	id: number;
	// What the shop's plugins say of the product, and their settings for it.
	sections?: PluginSection[];
	extensions?: PluginGroup[];
	name: string;
	code: string;
	description: string;
	description_type: string;
	published: boolean;
	quantity: number;
	msrp: number;
	gtin: string;
	condition: string;
	weight: number;
	weight_unit: string;
	width: number;
	height: number;
	length: number;
	dimension_unit: string;
	min_per_order: number;
	max_per_order: number;
	sale_start: number;
	sale_end: number;
	page_title: string;
	meta_description: string;
	keywords: string;
	canonical: string;
	url: string;
	alias: string;
	access: Access;
	contact: boolean;
	warehouse_id: number;
	tax_rate: number; // the product's tax rate (e.g. 0.06) for excl/incl price entry
	type: string;
	parent_id: number;
	manufacturer_id: number;
	manufacturer_name: string;
	tax_id: number;
	tax_name: string;
	prices: ProductPrice[];
	images: ProductImage[];
	files: ProductFile[];
	categories: { id: number; name: string }[];
	characteristics: ProductCharacteristic[];
	variants: ProductVariant[];
	bundle: RelatedProduct[];
	options: RelatedProduct[];
	related: RelatedProduct[];
	tags: number[];
	custom_fields: Record<string, string | null>;
	custom_field_files: Record<string, FieldFile[]>;
	// The fields that apply to THIS product; a field can be restricted to certain categories
	// or products, so the set differs per row and the global meta list is only a fallback.
	fields?: ProductField[];
	value_ids?: number[]; // characteristic value ids, present when this is a variant
}

// A product linked to another as a bundle item, option or related product.
export interface RelatedProduct {
	id: number;
	name: string;
	code: string;
	quantity: number; // meaningful for bundle only
}

// A shop-defined custom field on the product (from GET /products/meta).
export interface ProductField {
	namekey: string;
	type: string; // normalized: datepicker, ajaximage, ajaxfile, wysiwyg, text...
	raw_type: string;
	label: string;
	default: string;
	required: boolean;
	options: { value: string; label: string; label_key?: string }[];
	multiple: boolean;
	upload_dir: string;
	allowed_extensions: string;
	date_format: string;
	datepicker?: DatepickerConfig;
	// HikaMarket, a vendor's device: false on an order field the vendor may only read.
	editable?: boolean;
}

// Advanced date-picker (plg.datepickerfield) constraints, mirrored from the field's
// datepicker_options so the app can honour them with a native date input.
export interface DatepickerConfig {
	allow: '' | 'future' | 'past';
	waiting: number;
	days_from_now: number;
	forbidden_days: number[]; // 0 = Sunday .. 6 = Saturday
	range: boolean;
	range_exclude_end: boolean;
	range_min_nights: number;
	range_max_nights: number;
	exclude_days: number[]; // m*100+d, any year
	exclude_dates: number[]; // y*10000+m*100+d
	exclude_ranges: [number, number, number][]; // [start, end, count(2=md,3=fd)]
	exclude_patterns: [number, number, number][]; // [month, day, year], 0 = any
}

// A resolved file for an ajax image/file custom field (from custom_field_files).
export interface FieldFile {
	path: string;
	name: string;
	url: string;
}

// A category row for the management list (includes unpublished ones).
export interface CategoryListItem {
	id: number;
	name: string;
	parent_id: number;
	published: boolean;
	// Public url of the category's image, '' when it has none.
	image?: string;
	// Whether this one can be opened. The tree is fetched a level at a time, so the app cannot
	// tell from the rows it holds whether a category has children.
	has_children?: boolean;
	// On a search result: the ancestors, outermost first, so a match can be shown in context.
	path?: { id: number; name: string }[];
}

// Full category for the editor.
export interface CategoryDetail {
	id: number;
	name: string;
	parent_id: number;
	type: string;
	description: string;
	meta_description: string;
	published: boolean;
	access: Access;
	image: string;
	custom_fields: Record<string, string | null>;
	custom_field_files: Record<string, FieldFile[]>;
	// The fields that apply to THIS category; a field can be restricted to part of the tree.
	fields?: ProductField[];
}

// Payload for creating a category or a manufacturer (both are HikaShop categories).
export interface CategoryInput {
	name: string;
	parent_id?: number;
	description?: string;
	meta_description?: string;
	published?: boolean;
	access?: Access;
	// Either uploaded bytes (image, base64) or the path of a file already in the shop's upload
	// folder picked in the media browser (image_path). Both replace the current image.
	image?: string;
	image_name?: string;
	image_path?: string;
	custom_fields?: Record<string, string>;
}

// Scalar field types the connector accepts on write; others are read-only.
export const WRITABLE_FIELD_TYPES = [
	'text', 'textarea', 'number', 'integer', 'date', 'datepicker', 'email', 'url', 'tel', 'color',
	'singledropdown', 'radio', 'multidropdown', 'checkbox', 'wysiwyg', 'ajaximage', 'ajaxfile',
];

// A shop currency plus the parts needed to render a price faithfully to its settings.
export interface Currency {
	id: number;
	code: string;
	symbol: string;
	name: string;
	decimals: number;
	decimal_sep: string;
	thousands_sep: string;
	symbol_before: boolean;
	space: boolean;
	// Cash rounding increment (0.05 where there is no 1 cent coin). 0 when the shop has none.
	rounding_increment: number;
}

export interface ProductMeta {
	currencies: Currency[];
	// The currency the shop sells in. A form defaults to this, rather than to whichever currency
	// happens to sort first in the list.
	main_currency_id?: number;
	tax_categories: { id: number; name: string; parent_id: number }[];
	characteristics: ProductCharacteristic[];
	weight_units: string[];
	dimension_units: string[];
	product_fields: ProductField[];
	category_fields: ProductField[];
	bundle_supported: boolean;
	warehouses: { id: number; name: string }[];
	tags: { id: number; name: string; parent_id: number }[];
}

// A zone (country / state / tax) for restricting a price to regions.
export interface ZoneItem {
	id: number;
	namekey: string; // what addresses store (e.g. country_France_73)
	name: string;
	type: string; // country | state | tax
}

// A billing/shipping address form for an order: the shop's published address fields,
// current values, and the resolved country/state display names (stored as namekeys).
export interface OrderAddressForm {
	type: 'billing' | 'shipping';
	address_id: number;
	fields: ProductField[];
	values: Record<string, string>;
	country_name: string;
	state_name: string;
}

// HikaShop's two promotion types: a coupon (the customer enters a code) or an automatic discount.
export type DiscountType = 'coupon' | 'discount';

// Who a row is visible to: everyone, nobody, or specific customer groups. HikaShop stores this
// identically for products, categories, prices, files and discounts.
export interface Access {
	mode: 'all' | 'none' | 'groups';
	groups: number[];
}

// A promotion: a percentage or flat-amount reduction with optional limits.
export interface Discount {
	id: number;
	type: DiscountType;
	code: string; // empty for an automatic discount
	kind: 'percent' | 'flat';
	value: number;
	currency_id: number;
	published: boolean;
	start: number; // unix, 0 = none
	end: number;   // unix, 0 = none
	minimum_order: number;
	maximum_order: number;
	quota: number; // total uses, 0 = unlimited
	quota_per_user: number; // 0 = unlimited
	used_times: number;
	tax_included: boolean; // flat amount includes tax

	tax_id: number;
	shipping_percent: number;

	minimum_products: number;
	maximum_products: number;
	product_ids: number[];
	exclude_product_ids: number[];
	category_ids: number[];
	category_childs: boolean;
	exclude_category_ids: number[];
	exclude_category_childs: boolean;
	zone_ids: number[];
	user_ids: number[];
	access: Access;
	exclude_access: Access;

	auto_load: boolean;      // the coupon applies without being entered
	product_only: boolean;   // applies to product lines only, not shipping or fees
	discounted_products: number; // 0 standard, 1 ignore discounted, 2 override them
}

// The editable subset sent when creating/updating a promotion.
export interface DiscountInput {
	type: DiscountType;
	code: string;
	kind: 'percent' | 'flat';
	value: number;
	currency_id?: number;
	published?: boolean;
	start?: number;
	end?: number;
	minimum_order?: number;
	maximum_order?: number;
	quota?: number;
	quota_per_user?: number;
	tax_included?: boolean;

	tax_id?: number;
	shipping_percent?: number;
	minimum_products?: number;
	maximum_products?: number;
	product_ids?: number[];
	exclude_product_ids?: number[];
	category_ids?: number[];
	category_childs?: boolean;
	exclude_category_ids?: number[];
	exclude_category_childs?: boolean;
	zone_ids?: number[];
	user_ids?: number[];
	access?: Access;
	exclude_access?: Access;
	auto_load?: boolean;
	product_only?: boolean;
	discounted_products?: number;
}

// A scanned barcode resolved to a product. A variant resolves to its parent, the screen that
// can act on it, with variant_id kept so the app can point at the right row.
export interface BarcodeMatch {
	id: number;
	variant_id: number;
	name: string;
	code: string;
	gtin: string;
	quantity: number;
}

// A HikaShop user for restricting a price to specific customers.
export interface UserItem {
	id: number;
	name: string;
	email: string;
}

// A customer row in the customers list.
export interface CustomerSummary {
	id: number;
	name: string;
	email: string;
	type: string; // registered | guest
	created: number;
	order_count: number;
}

// A single customer address, as shown on the customer detail screen.
export interface CustomerAddress {
	id: number;
	types: string[]; // billing and/or shipping
	name: string;
	company: string;
	street: string;
	city: string;
	post_code: string;
	telephone: string;
	default: boolean;
	formatted?: FormattedAddress;
}

// A Joomla user group the customer belongs to.
export interface UserGroup {
	id: number;
	title: string;
}

// A customer's order, as shown on the customer detail screen.
export interface CustomerOrder {
	id: number;
	number: string;
	status: string;
	created: number;
	total: number;
	currency_id: number;
}

// A user group the operator may assign (an admin group is only assignable by a super admin).
export interface AssignableGroup extends UserGroup {
	assignable: boolean;
}

// Full customer profile with their addresses, orders, groups and custom fields.
export interface CustomerDetail {
	id: number;
	cms_id: number; // 0 for guests (no Joomla account)
	name: string;
	email: string;
	username: string;
	type: string; // registered | guest
	blocked: boolean;
	can_edit_account: boolean; // false when the operator lacks the ACL to edit this account
	groups_editable: boolean; // false where the platform can't persist group changes (e.g. WordPress)
	groups: UserGroup[];
	available_groups: AssignableGroup[];
	created: number;
	addresses: CustomerAddress[];
	orders: CustomerOrder[];
	fields: ProductField[]; // custom user field definitions
	custom_fields: Record<string, string | null>;
	custom_field_files: Record<string, FieldFile[]>;
}

// A customer address-book entry's edit form (shape shared with the reusable address editor).
export interface CustomerAddressForm {
	address_id: number;
	types: string[];
	default: boolean;
	fields: ProductField[];
	values: Record<string, string>;
	country_name: string;
	state_name: string;
}

// Whitelisted shop config flags (from GET /settings) the app uses to gate UI.
export interface Settings {
	product_contact: boolean;
	product_waitlist: boolean;
	price_with_tax: boolean;
	// Prices float by zone: HikaShop then stores only the incl-tax amount.
	floating_tax_prices: boolean;
	show_original_price: boolean;
	// How the shop applies a currency's rounding increment: 1 means during calculation, so
	// prices arrive already rounded. Anything else means at display time, which is ours to do.
	round_calculations: number;
}

// A store the app has been paired with (its token is kept separately, in secure storage).
export interface Store {
	id: string;
	name: string;
	baseUrl: string;
	role: string;
	// The shop's logo, re-read from the site once per app start (see StoreProvider).
	logo?: string;
	capabilities?: SiteInfo['capabilities'];
	permissions?: SiteInfo['permissions'];
	deviceKind?: string;
	refused?: string[];
	// What this device's key may do ('read', 'write', 'pos'); absent on a record paired before.
	scopes?: Scope[];
	createdAt: number;
}

// HikaMarket: what /site tells a vendor's device of its vendor and rights.
export interface VendorCapability { id: number; name: string; profile?: boolean; customer_fields?: string[]; earnings?: boolean }

// HikaMarket: what the market owes the vendor and its payments (GET market/earnings).
export interface VendorEarnings {
	owed: { value: number; text: string; currency_id: number; count: number };
	min: { value: number; text: string };
	may_request: boolean;
	can_request: boolean;
	requested: boolean;
	// null when the vendor's rights do not show its payments
	payments: MarketPayment[] | null;
}

// HikaMarket: the profile of the vendor a vendor's device works for (GET/PUT market/vendor).
export interface VendorProfile {
	id: number;
	name: string;
	email: string;
	description: string;
	terms: string;
	currency_id: number;
	image: string;
	published: boolean;
}

// HikaAuction (6.3.0 and later): an auction as the auction/ routes give it.
export type AuctionStatus = 'running' | 'upcoming' | 'sold' | 'unsold';
export type AuctionTone = 'neutral' | 'success' | 'warning' | 'danger';
export interface AuctionPerson { name: string; customer_id: number }

export interface AuctionItem {
	id: number;
	name: string;
	code: string;
	published: boolean;
	image: string;
	status: AuctionStatus;
	badge: { text: string; tone: AuctionTone };
	status_text: string;
	sale_start: number;
	sale_end: number;
	current_price: number;
	current_price_text: string;
	number_bids: number;
	leader: AuctionPerson | null;
}

export interface AuctionBid {
	id: number;
	bidder: AuctionPerson;
	amount: number;
	amount_text: string;
	created: number;
	active: boolean;
	type: string;
}

export interface AuctionDetail extends AuctionItem {
	can_restart: boolean;
	bids: AuctionBid[];
}

export type ApprovalStatus = 'pending' | 'approved' | 'declined';
export interface AuctionApproval {
	id: number;
	status: ApprovalStatus;
	bidder: AuctionPerson;
	sale: string;
	category_id: number;
	created: number;
	modified: number;
	note: string;
	answers: { namekey: string; label: string; value: string }[];
}

// A notification an add-on of the shop can send (HikaAuction: auction.bid...), from GET push/key.
export interface PushKind {
	key: string;
	label: string;
	description: string;
}

// GET push/key: the shop's Web Push key, its add-on kinds, and whether it keeps an inbox.
export interface PushKey {
	available: boolean;
	public_key: string;
	kinds?: PushKind[];
	inbox?: boolean;
}

// An add-on alert kept for this device, and the id to ask from next time (GET push/inbox).
export interface PushInboxItem {
	id: number;
	kind: string;
	title: string;
	body: string;
	tag: string;
	path: string;
	created: number;
}
export interface PushInbox {
	items: PushInboxItem[];
	last: number;
}

// What the app registers with a shop for Web Push: the browser's subscription, which alerts it
// wants, and their texts in the operator's language (the shop fills in the placeholders).
export interface PushSubscriptionBody {
	endpoint: string;
	keys: { p256dh: string; auth: string };
	prefs: { new_orders: boolean; low_stock: boolean; threshold: number; kinds?: Record<string, boolean> };
	texts: { new_order: string; low_stock: string; low_stock_body: string; guest: string };
}

// HikaSerial (6.3.0 and later): its packs and serials, as the serial/ routes give them.
export type SerialTone = 'neutral' | 'success' | 'warning' | 'danger';
export interface SerialLink { id: number; name: string; open: boolean }
export interface SerialPack {
	id: number;
	name: string;
	published: boolean;
	free: number;
	assigned: number;
	used: number;
	other: number;
	total: number;
	stock_notify: number | null;
	low: boolean;
	consumable: boolean;
	generated: boolean;
}
export interface SerialItem {
	id: number;
	code: string;
	pack: { id: number; name: string };
	status: string;
	status_text: string;
	tone: SerialTone;
	assigned: number | null;
	used: number | null;
	consumable: boolean;
	order: { id: number; number: string; open: boolean } | null;
	customer: SerialLink | null;
	product: SerialLink | null;
}
export interface SerialDetail extends SerialItem {
	history: { date: number; status: string; status_text: string; type: string; by: string }[];
	extra: { label: string; value: string }[];
}
// POST serial/scan: what the shop made of a code, and the serial when there is one.
export type SerialResult = 'unknown' | 'many' | 'valid' | 'consumed' | 'used' | 'not_assigned' | 'refused';
export interface SerialScan {
	result: SerialResult;
	tone: SerialTone;
	text: string;
	code: string;
	serial: SerialDetail | null;
	matches?: SerialItem[];
}

// HikaMarket (its market/ routes): products and vendors waiting for the owner, and what each vendor is owed.
export interface MarketWaitingProduct {
	id: number;
	name: string;
	code: string;
	published: boolean;
	created: number;
	image: string;
	vendor: { id: number; name: string };
	open: boolean;
	waiting?: boolean;
}
export interface MarketDue { currency_id: number; value: number; text: string; count: number }
export interface MarketVendor {
	id: number;
	name: string;
	email: string;
	published: boolean;
	created: number;
	image: string;
	due: MarketDue[];
	// what a payment would be, every currency converted to the vendor's (HikaMarket 6.1.2)
	total?: { value: number; text: string };
}
export interface MarketPayment { id: number; number: string; date: number; status: string; status_text: string; total_text: string }
export interface MarketVendorDetail extends MarketVendor {
	products: number;
	waiting: number;
	currency: string;
	payments: MarketPayment[];
	paid_order?: MarketPayment | null;
}
export interface MarketApprovals { products: MarketWaitingProduct[]; vendors: MarketVendor[] }
