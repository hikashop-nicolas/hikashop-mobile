import { lazy, Suspense, useEffect, useState } from 'react';
import type { ComponentType, CSSProperties, ReactNode } from 'react';
import { HashRouter, Routes, Route, Navigate, useNavigate, useLocation, useParams } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { StoreProvider, useStores } from './app/store-context';
import { VersionsProvider } from './app/versions';
import { HikaDictProvider } from './app/hika-dict';
import { StatusesProvider } from './app/statuses';
import { ThemeProvider } from './app/theme';
import { composeProviders } from './app/compose-providers';
import { ShortcutProvider } from './app/use-shortcuts';
import { ShortcutHelp } from './screens/ShortcutHelp';
import { useOrderPoll } from './app/use-order-poll';
import { usePushSync } from './app/use-push-sync';
import { useBackgroundAlerts, onBackgroundAlertOpened } from './app/background-alerts';
import { I18nProvider, useT } from './i18n';
import { TabBar, Spinner, Icon, CurrencyProvider, StoreLogo } from './ui';
import type { TabDef } from './ui';
import type { Currency } from './core';
import { Connect } from './screens/Connect';
import { Dashboard } from './screens/Dashboard';
import { Orders } from './screens/Orders';
import { OrderDetail } from './screens/OrderDetail';
import { Products } from './screens/Products';
import { ProductEdit } from './screens/ProductEdit';
import { ProductPricesEdit } from './screens/ProductPricesEdit';
import { ContentTranslations } from './screens/ContentTranslations';
import { VendorProfile } from './screens/VendorProfile';
import { VendorEarnings } from './screens/VendorEarnings';
import { vendorOf } from './app/endpoints';
import { OrderFeesEdit } from './screens/OrderFeesEdit';
import { ProductVariantsEdit } from './screens/ProductVariantsEdit';
import { VariantEdit } from './screens/VariantEdit';
import { Categories } from './screens/Categories';
import { CategoryEdit } from './screens/CategoryEdit';
import { Customers } from './screens/Customers';
import { CustomerDetail } from './screens/CustomerDetail';
import { Discounts } from './screens/Discounts';
import { Auctions } from './screens/Auctions';
import { AuctionDetail } from './screens/AuctionDetail';
import { AuctionApprovals } from './screens/AuctionApprovals';
import { Serials } from './screens/Serials';
import { Market } from './screens/Market';
import { MarketVendorScreen } from './screens/MarketVendor';
import { DiscountEdit } from './screens/DiscountEdit';
import { Stores } from './screens/Stores';
import { Notifications } from './screens/Notifications';
import { Counter } from './screens/Counter';
import { Pieces } from './screens/Pieces';
import { SplitView } from './ui/split';
import { UnsavedProvider, useConfirmLeave } from './app/unsaved';
import { ErrorBoundary } from './ui/error-boundary';
import { DataChangedProvider } from './app/data-changed';
import { UnsavedPrompt } from './ui/unsaved-prompt';
import { canSell, tillOnly } from './app/pos-local';
import { TAB_DEFS, visibleTabs } from './app/tabs';
import { useSideNavMini } from './app/sidenav-mini';
import type { TabDefinition } from './app/tabs';

// The till is a mode of its own, loaded only by a shop that sells in person (MOBILE_POS_PLAN.md P10).
const PosApp = lazy(() => import('./screens/pos/PosApp'));

function useVisibleTabs(): TabDefinition[] {
	const { active } = useStores();
	return visibleTabs(active);
}

// How long a section takes to change places. Shorter than opening a record, which is a bigger
// move: a tab change happens constantly and should not feel like waiting.
const SECTION_MS = 300;

function orderOf(section: string): number {
	const at = TAB_DEFS.findIndex((d) => d.key === section);
	return at < 0 ? 0 : at;
}

// Moving between sections is a change of place, so it looks like one: the section you leave slides
// away and the one you arrive at comes from the other side, up or down depending on which way you
// moved through the menu.
//
// Both are on screen at once, which is what makes it read as movement rather than a redraw. The
// one leaving keeps its key, so React keeps its subtree: it slides away still holding the data it
// had, rather than a second copy mounting and fetching everything again on the way out.
function SectionTransition({ children }: { children: ReactNode }) {
	const loc = useLocation();
	const section = activeKey(loc.pathname);
	const [current, setCurrent] = useState({ section, loc });
	const [leaving, setLeaving] = useState<{ section: string; loc: typeof loc } | null>(null);
	const [dir, setDir] = useState(1);

	useEffect(() => {
		// Staying in the same section (opening a record, changing a filter) is not a move.
		if (section === current.section) {
			if (loc !== current.loc) setCurrent({ section, loc });
			return;
		}
		setDir(orderOf(section) > orderOf(current.section) ? 1 : -1);
		setLeaving(current);
		setCurrent({ section, loc });
		const t = setTimeout(() => setLeaving(null), SECTION_MS);
		return () => clearTimeout(t);
		// Driven by the location alone; `current` is what it is compared against, and including
		// it would re-run this on the very change it makes.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [loc]);

	const style = { '--hk-dir': dir } as CSSProperties;
	return (
		<div className="hk-viewstack" style={style}>
			{leaving && (
				<div key={leaving.section} className="hk-view hk-view--leave" aria-hidden="true">
					<Routes location={leaving.loc}>{children}</Routes>
				</div>
			)}
			<div key={current.section} className={`hk-view${leaving ? ' hk-view--enter' : ''}`}>
				<Routes location={current.loc}>{children}</Routes>
			</div>
		</div>
	);
}

function activeKey(pathname: string): string {
	if (pathname.startsWith('/orders')) return 'orders';
	if (pathname.startsWith('/counter')) return 'counter';
	if (pathname.startsWith('/products')) return 'products';
	if (pathname.startsWith('/categories')) return 'categories';
	if (pathname.startsWith('/customers')) return 'customers';
	if (pathname.startsWith('/discounts')) return 'discounts';
	if (pathname.startsWith('/auctions')) return 'auctions';
	if (pathname.startsWith('/serials')) return 'serials';
	if (pathname.startsWith('/market')) return 'market';
	if (pathname.startsWith('/stores') || pathname.startsWith('/notifications')) return 'stores';
	return 'dashboard';
}

// Bottom tab bar (compact/phone widths).
function BottomTabs() {
	const nav = useNavigate();
	const loc = useLocation();
	const t = useT();
	const tabs: TabDef[] = useVisibleTabs().map((d) => ({ key: d.key, icon: d.icon, label: t(d.labelKey) }));
	const leave = useConfirmLeave();
	return <TabBar tabs={tabs} active={activeKey(loc.pathname)} onSelect={(k) => leave(() => nav(`/${k}`))} />;
}

// Left sidebar navigation (tablet/desktop widths).
function SideNav() {
	const nav = useNavigate();
	const loc = useLocation();
	const t = useT();
	const { active: store, stores } = useStores();
	const visible = useVisibleTabs();
	const tab = activeKey(loc.pathname);
	const leave = useConfirmLeave();
	const [mini, toggleMini] = useSideNavMini();
	return (
		<nav className={`hk-sidenav${mini ? ' hk-sidenav--mini' : ''}`}>
			{/* Collapsed, the labels are not painted: each icon keeps its name for a screen reader, and a tooltip. */}
			<button type="button" className="hk-navitem hk-sidenav-toggle" onClick={toggleMini} aria-expanded={!mini}
				aria-label={mini ? t('nav.expand') : undefined} title={mini ? t('nav.expand') : undefined}>
				<Icon name={mini ? 'expand' : 'collapse'} size={20} /><span>{t(mini ? 'nav.expand' : 'nav.collapse')}</span>
			</button>
			{/* The active store, tappable to switch: everything you view and create targets it.
			    The chevron only appears when there is more than one store to switch between. */}
			<button className="hk-store-switch" onClick={() => leave(() => nav('/stores'))} title={t('stores.title')}
				aria-label={mini ? store?.name : undefined}>
				{/* The shop's own logo where it has one, otherwise the generic store mark. */}
				<StoreLogo src={store?.logo} className="hk-store-switch-logo" fallback={<Icon name="store" size={20} />} />
				<span className="hk-store-switch-text">
					{/* a vendor's device: the vendor, at the shop */}
					<span className="hk-store-switch-eyebrow">{vendorOf(store) ? store?.name : 'HikaShop'}</span>
					<span className="hk-store-switch-name">{vendorOf(store)?.name || store?.name || '…'}</span>
				</span>
				{stores.length > 1 && <Icon name="chevron" size={16} className="hk-store-switch-chevron" />}
			</button>
			{visible.map((d) => (
				<button key={d.key} className={`hk-navitem${tab === d.key ? ' hk-on' : ''}`} onClick={() => leave(() => nav(`/${d.key}`))}
					aria-current={tab === d.key ? 'page' : undefined}
					aria-label={mini ? t(d.labelKey) : undefined} title={mini ? t(d.labelKey) : undefined}>
					<Icon name={d.icon} size={20} /><span>{t(d.labelKey)}</span>
				</button>
			))}
		</nav>
	);
}

// Loads the active store's currencies and its rounding mode (from cache, then network) and
// provides them so the Money atom can format prices to each currency's settings.
function CurrencyGate({ children }: { children: React.ReactNode }) {
	const { client, active, cache } = useStores();
	const [currencies, setCurrencies] = useState<Currency[]>([]);
	const [roundCalculations, setRoundCalculations] = useState(0);
	useEffect(() => {
		if (!client || !active) { setCurrencies([]); setRoundCalculations(0); return; }
		let alive = true;
		void (async () => {
			const cached = await cache.getProductMeta(active.id);
			if (alive && cached?.data) setCurrencies(cached.data.currencies ?? []);
			const cachedSettings = await cache.getSettings(active.id);
			if (alive && cachedSettings?.data) setRoundCalculations(cachedSettings.data.round_calculations ?? 0);
			try {
				const m = await client.getProductMeta();
				if (!alive) return;
				setCurrencies(m.currencies ?? []);
				await cache.putProductMeta(active.id, m);
			} catch { /* keep cached currencies */ }
			try {
				const s = await client.getSettings();
				if (!alive) return;
				setRoundCalculations(s.round_calculations ?? 0);
				await cache.putSettings(active.id, s);
			} catch { /* keep the cached mode */ }
		})();
		return () => { alive = false; };
	}, [client, active, cache]);
	return (
		<CurrencyProvider currencies={currencies} roundCalculations={roundCalculations}>
			{children}
		</CurrencyProvider>
	);
}

// A screen about one record starts again for another one: nothing of the first, an answer on its way included,
// can show on the second.
function PerRecord({ of: Screen }: { of: ComponentType }) {
	const { id, vid } = useParams();
	const { active } = useStores();
	return <Screen key={`${active?.id ?? ''}/${id ?? 'new'}/${vid ?? ''}`} />;
}

// Runs the foreground poller (new orders + low stock) whenever a store is active and
// notifications are enabled, and keeps Web Push subscribed for every shop that can push.
// A shop pushing to this browser alerts through the push, so its poll stays silent.
function OrderPoller() {
	const { client, active, stores, registry, notifyEnabled, notifySettings } = useStores();
	const t = useT();
	const pushing = usePushSync(stores, registry, notifyEnabled, notifySettings, t);
	useOrderPoll(client, active, notifyEnabled, t, notifySettings, undefined, !!active && pushing.includes(active.id));
	useBackgroundAlerts(stores, registry, active, notifyEnabled, notifySettings, t);
	useOpenFromNotification();
	return null;
}

// A tapped push notification opens #/path?store=<id>: switch to that shop, then drop the parameter.
// When the app is already open the push worker posts the address instead of opening a window.
function useOpenFromNotification() {
	const { stores, active, setActive } = useStores();
	const nav = useNavigate();
	const loc = useLocation();
	const storeParam = new URLSearchParams(loc.search).get('store');
	const leave = useConfirmLeave();

	useEffect(() => {
		if (!storeParam) return;
		const go = async () => {
			if (active?.id !== storeParam && stores.some((s) => s.id === storeParam)) await setActive(storeParam);
			nav(loc.pathname, { replace: true });
		};
		void go();
	}, [storeParam, active, stores, setActive, nav, loc.pathname]);

	useEffect(() => {
		if (!('serviceWorker' in navigator)) return;
		const onMessage = (e: MessageEvent) => {
			const data = e.data as { type?: string; url?: string } | null;
			if (data?.type !== 'hikashop-open' || typeof data.url !== 'string') return;
			const hash = data.url.indexOf('#');
			if (hash >= 0) { const to = data.url.slice(hash + 1); leave(() => nav(to)); }
		};
		navigator.serviceWorker.addEventListener('message', onMessage);
		return () => navigator.serviceWorker.removeEventListener('message', onMessage);
	}, [nav, leave]);

	// The Android app's own notifications carry the path and the shop in their extra.
	useEffect(() => {
		if (!Capacitor.isNativePlatform()) return;
		const handle = LocalNotifications.addListener('localNotificationActionPerformed', (a) => {
			const extra = (a.notification.extra || {}) as { path?: string; store?: string };
			const path = typeof extra.path === 'string' && extra.path.startsWith('/') ? extra.path : '/';
			const to = path + (extra.store ? `?store=${encodeURIComponent(extra.store)}` : '');
			leave(() => nav(to));
		});
		return () => { void handle.then((h) => h.remove()); };
	}, [nav, leave]);

	// and those the app shows while it is closed
	useEffect(() => onBackgroundAlertOpened((to) => leave(() => nav(to))), [nav, leave]);
}

function Shell() {
	const { ready, active } = useStores();
	const skipLabel = useT()('common.skipToContent');
	const loc = useLocation();
	if (!ready) {
		return (
			<div className="hk-app">
				<main className="hk-body hk-center"><Spinner /></main>
			</div>
		);
	}
	// Full screen, with no way into the management screens but the till's own exit.
	// A shop that turned the till off, or a record paired before it said, has no till to open.
	if (active && loc.pathname.startsWith('/pos') && !canSell(active)) return <Navigate to="/dashboard" replace />;
	if (active && loc.pathname.startsWith('/pos')) {
		return (
			<div className="hk-app hk-app--pos">
				<CurrencyGate>
					<ErrorBoundary>
						<Suspense fallback={<main className="hk-body hk-center"><Spinner /></main>}>
							<PosApp />
						</Suspense>
					</ErrorBoundary>
				</CurrencyGate>
			</div>
		);
	}
	return (
		<div className="hk-app">
			{/* First in the tab order, and the only way past the navigation without tabbing
			    through every section on every screen. Invisible until it has focus. */}
			<a className="hk-skip" href="#hk-main">{skipLabel}</a>
			<UnsavedPrompt />
			{active && <SideNav />}
			<div className="hk-main">
				<CurrencyGate>
					<ErrorBoundary>
					<SectionTransition>
						{!active ? (
							<>
								<Route path="/connect" element={<Connect />} />
								<Route path="*" element={<Navigate to="/connect" replace />} />
							</>
						) : (
							<>
								<Route path="/dashboard" element={<Dashboard />} />
								{/* Each section is one route with its detail nested, so the list can stay on
								    screen beside the detail where there is room. The URLs are unchanged. */}
								<Route path="/orders" element={<SplitView list={<Orders />} />}>
									<Route path=":id" element={<PerRecord of={OrderDetail} />} />
									<Route path=":id/fees" element={<PerRecord of={OrderFeesEdit} />} />
								</Route>
								<Route path="/counter" element={<Counter />} />
								<Route path="/products" element={<SplitView list={<Products />} />}>
									{/* Single product screen: the list links straight here (no read-only step). */}
									<Route path=":id" element={<PerRecord of={ProductEdit} />} />
									<Route path=":id/edit" element={<Navigate to=".." relative="path" replace />} />
									<Route path=":id/prices" element={<PerRecord of={ProductPricesEdit} />} />
									<Route path=":id/translations" element={<ContentTranslations type="products" />} />
									<Route path=":id/pieces" element={<PerRecord of={Pieces} />} />
									<Route path=":id/variants" element={<PerRecord of={ProductVariantsEdit} />} />
									<Route path=":id/variants/:vid" element={<PerRecord of={VariantEdit} />} />
								</Route>
								<Route path="/categories" element={<SplitView list={<Categories />} />}>
									<Route path="new" element={<PerRecord of={CategoryEdit} />} />
									<Route path=":id/edit" element={<PerRecord of={CategoryEdit} />} />
									<Route path=":id/translations" element={<ContentTranslations type="categories" />} />
								</Route>
								<Route path="/customers" element={<SplitView list={<Customers />} />}>
									<Route path=":id" element={<PerRecord of={CustomerDetail} />} />
								</Route>
								<Route path="/discounts" element={<SplitView list={<Discounts />} />}>
									<Route path="new" element={<PerRecord of={DiscountEdit} />} />
									<Route path=":id/edit" element={<PerRecord of={DiscountEdit} />} />
								</Route>
								<Route path="/auctions" element={<SplitView list={<Auctions />} />}>
									<Route path="approvals" element={<AuctionApprovals />} />
									<Route path=":id" element={<PerRecord of={AuctionDetail} />} />
								</Route>
								<Route path="/serials" element={<Serials />} />
								<Route path="/market" element={<SplitView list={<Market />} />}>
									<Route path="vendors/:id" element={<PerRecord of={MarketVendorScreen} />} />
								</Route>
								<Route path="/stores" element={<Stores />} />
								<Route path="/notifications" element={<Notifications />} />
								<Route path="/vendor" element={<VendorProfile />} />
								<Route path="/vendor/earnings" element={<VendorEarnings />} />
								<Route path="/connect" element={<Connect />} />
								<Route path="*" element={<Navigate to={tillOnly(active) ? '/pos' : '/dashboard'} replace />} />
							</>
						)}
					</SectionTransition>
					</ErrorBoundary>
				</CurrencyGate>
			</div>
			{active && <BottomTabs />}
			{active && <OrderPoller />}
		</div>
	);
}

// Outermost first: each provider may use the context of those listed before it.
const AppProviders = composeProviders([
	// Outermost: it only touches the document element, and everything below renders in its theme.
	ThemeProvider,
	I18nProvider,
	StoreProvider,
	VersionsProvider,
	HikaDictProvider,
	StatusesProvider,
	UnsavedProvider,
	DataChangedProvider,
]);

export default function App() {
	return (
		<AppProviders>
			<HashRouter>
				{/* Inside the router: the shortcuts navigate, so they need its context. */}
				<ShortcutProvider>
					<Shell />
					<ShortcutHelp />
				</ShortcutProvider>
			</HashRouter>
		</AppProviders>
	);
}
