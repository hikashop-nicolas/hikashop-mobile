<?php
// Reads what the phase R exit test (tools/phase-r-exit.mjs) checks on a LOCAL TEST shop, in process:
// a table bill's row, the tickets that paid it, its journal events, and the shop's integrity check.
//
//   php tools/phase-r-check.php --site=/usr/local/var/www/pos_j6 [--table=15]
//
// Prints JSON. The integrity check is run without journalling it, so reading changes nothing.
$opts = getopt('', array('site:', 'table::', 'seat::'));
if(empty($opts['site'])) {
	fwrite(STDERR, "usage: php tools/phase-r-check.php --site=/path/to/site [--table=id]\n");
	exit(1);
}
$site = rtrim($opts['site'], '/');
error_reporting(E_ALL & ~E_DEPRECATED & ~E_NOTICE & ~E_WARNING);
$_SERVER['HTTP_HOST'] = 'localhost:8080';
$_SERVER['REQUEST_METHOD'] = 'GET';
$_SERVER['REQUEST_URI'] = '/';
$_SERVER['SCRIPT_NAME'] = '/index.php';
ob_start();
if(is_file("$site/wp-config.php")) {
	define('WP_USE_THEMES', false);
	require "$site/wp-load.php";
	$inc = "$site/wp-content/plugins/hikashop/back/extensions/plg_system_hikashop_connector/includes/";
} else {
	define('_JEXEC', 1);
	define('JPATH_BASE', $site);
	require_once JPATH_BASE.'/includes/defines.php';
	require_once JPATH_BASE.'/includes/framework.php';
	$container = \Joomla\CMS\Factory::getContainer();
	$container->alias('session', 'session.cli')->alias(\Joomla\CMS\Session\Session::class, 'session.cli')
		->alias(\Joomla\Session\Session::class, 'session.cli')->alias(\Joomla\Session\SessionInterface::class, 'session.cli');
	$app = $container->get(\Joomla\CMS\Application\SiteApplication::class);
	\Joomla\CMS\Factory::$application = $app;
	$app->createExtensionNamespaceMap();
	if(!defined('DS')) define('DS', DIRECTORY_SEPARATOR);
	require_once JPATH_ADMINISTRATOR.'/components/com_hikashop/helpers/helper.php';
	$inc = "$site/plugins/system/hikashop_connector/includes/";
}
foreach(array('fiscal/PosIntegrity.php', 'fiscal/PosArchives.php', 'fiscal/PosAnchors.php', 'fiscal/PosJournal.php', 'fiscal/PosClosures.php', 'pos/PosStore.php', 'ConnectorSchema.php') as $f)
	require_once $inc.$f;
ob_end_clean();
$db = \Joomla\CMS\Factory::getDBO();
$all = function($sql) use ($db) { $db->setQuery($sql); return $db->loadObjectList(); };

$out = array();
// the last sitting of that table
if(!empty($opts['table'])) {
	$tab = $all('SELECT tab_id, tab_status, tab_ticket, tab_order_id, tab_closed FROM '.hikashop_table('restaurant_tab').' WHERE tab_table_id = '.(int)$opts['table'].' ORDER BY tab_id DESC LIMIT 1');
	$out['tab'] = $tab ? $tab[0] : null;
	$id = $tab ? (int)$tab[0]->tab_id : 0;
	$number = $tab ? (string)$tab[0]->tab_ticket : '';
	$out['tickets'] = $number === '' ? array() : $all('SELECT ticket_id, ticket_number, ticket_sequence, ticket_order_id FROM '.hikashop_table('pos_ticket').' WHERE ticket_number = '.$db->quote($number));
	$events = $all('SELECT event_type, event_payload FROM '.hikashop_table('pos_event').' WHERE event_type LIKE '.$db->quote('tab\_%').' ORDER BY event_id ASC');
	$out['events'] = array();
	foreach($events as $e) {
		$p = json_decode((string)$e->event_payload, true);
		if(is_array($p) && (int)(isset($p['tab']) ? $p['tab'] : 0) === $id)
			$out['events'][] = $e->event_type;
	}
	// the lines of the HikaShop order the bill made, with the dish's choice when the shop has that field
	$order = $tab ? (int)$tab[0]->tab_order_id : 0;
	$db->setQuery('SHOW COLUMNS FROM '.hikashop_table('order_product')." LIKE 'prcooking'");
	$cooking = $db->loadResult() ? ', prcooking' : '';
	$out['order_lines'] = $order ? $all('SELECT product_id, order_product_name, order_product_quantity, order_product_price, order_product_tax'.$cooking.' FROM '.hikashop_table('order_product').' WHERE order_id = '.$order.' ORDER BY order_product_id') : array();
	$out['order_total'] = $order ? $all('SELECT order_full_price FROM '.hikashop_table('order').' WHERE order_id = '.$order)[0]->order_full_price : null;
}
// a booking marked seated, as the Tonight screen's button does it: its tables open for ordering
if(!empty($opts['seat'])) {
	$dir = is_file("$site/wp-config.php") ? "$site/wp-content/plugins/hikashop/back/extensions/plg_hikashop_restaurant/" : "$site/plugins/hikashop/restaurant/";
	require_once $dir.'restaurant_class.php';
	require_once $dir.'restaurant_tabs.php';
	$class = new hikashopPlg_restaurantClass();
	$set = $class->setClaimStatus((int)$opts['seat'], 'seated');
	$tabs = new hikashopPlg_restaurantTabs($class);
	$res = $tabs->seat((int)$opts['seat'], 0);
	$out['seat'] = array('set' => $set, 'tables' => empty($res['tab']) ? array() : array_values($tabs->tableNames($tabs->tableIdsOf($res['tab']))), 'busy' => $res['busy']);
}
$r = HikashopPosIntegrity::run(0, false);
$out['integrity'] = array('ok' => $r['ok']);
foreach($r['sections'] as $name => $s)
	$out['integrity'][$name] = array('ok' => $s['ok'], 'count' => $s['count'], 'errors' => count($s['errors']), 'sample' => array_slice($s['errors'], 0, 3));
echo json_encode($out, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES), "\n";
