<?php
// Prepares a LOCAL TEST shop for the offline pricing check (src/core/pos-pricing.live.test.ts): products
// with quantity tiers, variants priced by their parent, three tax rates and coupons of each kind.
// Never point it at a real shop. --teardown removes all of it and puts the settings back.
//
//   php tools/pos-pricing-fixture.php --site=/usr/local/var/www/pos_j6 --setup [--round=1] [--coupon-before-tax=0] [--increment=0.05]
//   php tools/pos-pricing-fixture.php --site=/usr/local/var/www/pos_j6 --teardown
//
// Database credentials are read from the site and never printed.

$opts = getopt('', array('site:', 'setup', 'teardown', 'round::', 'coupon-before-tax::', 'increment::'));
if(empty($opts['site']) || (!isset($opts['setup']) && !isset($opts['teardown']))) {
	fwrite(STDERR, "usage: php tools/pos-pricing-fixture.php --site=/path/to/site --setup|--teardown [--round=0|1|2] [--coupon-before-tax=0|1]\n");
	exit(1);
}
$site = rtrim($opts['site'], '/');
if(is_file("$site/wp-config.php")) {
	$cfg = file_get_contents("$site/wp-config.php");
	$get = function($n) use ($cfg) { return preg_match('/define\(\s*[\'"]'.$n.'[\'"]\s*,\s*[\'"](.*?)[\'"]\s*\)/', $cfg, $m) ? $m[1] : ''; };
	$p = preg_match('/\$table_prefix\s*=\s*[\'"](.*?)[\'"]/', $cfg, $m) ? $m[1] : 'wp_';
	$db = new mysqli($get('DB_HOST'), $get('DB_USER'), $get('DB_PASSWORD'), $get('DB_NAME'));
} elseif(is_file("$site/configuration.php")) {
	define('_JEXEC', 1);
	require "$site/configuration.php";
	$c = new JConfig();
	$p = $c->dbprefix;
	$db = new mysqli($c->host, $c->user, $c->password, $c->db);
} else {
	fwrite(STDERR, "No Joomla or WordPress site at $site\n");
	exit(1);
}
if($db->connect_errno) { fwrite(STDERR, "DB connect failed\n"); exit(2); }
$db->query("SET SESSION sql_mode = ''");
$q = function($sql) use ($db) { $r = $db->query($sql); if($r === false) { fwrite(STDERR, $db->error."\n"); exit(3); } return $r; };
$one = function($sql) use ($q) { $r = $q($sql)->fetch_row(); return $r ? $r[0] : null; };
$state = sys_get_temp_dir().'/pos-pricing-fixture-'.md5($site).'.json';
$keys = array('round_calculations', 'coupon_before_tax', 'floating_tax_prices', 'discount_before_tax');
$setConfig = function($k, $v) use ($q, $db, $p) {
	$q("DELETE FROM {$p}hikashop_config WHERE config_namekey = '".$db->real_escape_string($k)."'");
	if($v !== null)
		$q("INSERT INTO {$p}hikashop_config (config_namekey, config_value, config_default) VALUES ('".$db->real_escape_string($k)."', '".$db->real_escape_string($v)."', '')");
};

// Everything made here is named PX / pos_px so teardown finds it again.
$teardown = function() use ($q, $one, $p, $state, $setConfig, $db) {
	$ids = array();
	$r = $q("SELECT product_id FROM {$p}hikashop_product WHERE product_code LIKE 'pos_px_%'");
	while($row = $r->fetch_row()) $ids[] = (int)$row[0];
	if($ids) {
		$in = implode(',', $ids);
		$orders = array();
		$r = $q("SELECT DISTINCT order_id FROM {$p}hikashop_order_product WHERE product_id IN ($in)");
		while($row = $r->fetch_row()) $orders[] = (int)$row[0];
		if($orders) {
			$o = implode(',', $orders);
			$q("DELETE FROM {$p}hikashop_order_product WHERE order_id IN ($o)");
			$q("DELETE FROM {$p}hikashop_history WHERE history_order_id IN ($o)");
			$q("DELETE FROM {$p}hikashop_order WHERE order_id IN ($o)");
		}
		$q("DELETE FROM {$p}hikashop_cart_product WHERE product_id IN ($in)");
		$q("DELETE FROM {$p}hikashop_price WHERE price_product_id IN ($in)");
		$q("DELETE FROM {$p}hikashop_product_category WHERE product_id IN ($in)");
		$q("DELETE FROM {$p}hikashop_variant WHERE variant_product_id IN ($in)");
		$q("DELETE FROM {$p}hikashop_product WHERE product_id IN ($in)");
	}
	$q("DELETE FROM {$p}hikashop_characteristic WHERE characteristic_alias LIKE 'pos_px%'");
	$q("DELETE FROM {$p}hikashop_discount WHERE discount_code LIKE 'PX%' OR discount_code LIKE 'pos_px_%'");
	$q("DELETE FROM {$p}hikashop_taxation WHERE tax_namekey LIKE 'pos_px_%'");
	$q("DELETE FROM {$p}hikashop_tax WHERE tax_namekey LIKE 'pos_px_%'");
	$q("DELETE FROM {$p}hikashop_category WHERE category_namekey LIKE 'pos_px_%'");
	if(is_file($state)) {
		foreach(json_decode(file_get_contents($state), true) as $k => $v) {
			if($k === '__currency_locale') {
				$q("UPDATE {$p}hikashop_currency SET currency_locale = '".$db->real_escape_string($v['locale'])."' WHERE currency_id = ".(int)$v['id']);
				continue;
			}
			$setConfig($k, $v);
		}
		unlink($state);
	}
};

if(isset($opts['teardown'])) {
	$teardown();
	echo "removed\n";
	exit(0);
}

$teardown();
$saved = array();
foreach($keys as $k)
	$saved[$k] = $one("SELECT config_value FROM {$p}hikashop_config WHERE config_namekey = '$k'");
$currencyId = (int)($one("SELECT config_value FROM {$p}hikashop_config WHERE config_namekey = 'main_currency'") ?: 1);
if(isset($opts['increment'])) {
	// The cash increment lives in the currency's locale, a serialized array.
	$locale = (string)$one("SELECT currency_locale FROM {$p}hikashop_currency WHERE currency_id = $currencyId");
	$saved['__currency_locale'] = array('id' => $currencyId, 'locale' => $locale);
	$arr = @unserialize($locale);
	$arr = is_array($arr) ? $arr : array();
	$arr['rounding_increment'] = (string)(float)$opts['increment'];
	$q("UPDATE {$p}hikashop_currency SET currency_locale = '".$db->real_escape_string(serialize($arr))."' WHERE currency_id = $currencyId");
}
file_put_contents($state, json_encode($saved));
$setConfig('round_calculations', isset($opts['round']) ? (string)(int)$opts['round'] : '0');
if(isset($opts['coupon-before-tax']))
	$setConfig('coupon_before_tax', (string)(int)$opts['coupon-before-tax']);

$now = time();
$zone = (int)$one("SELECT config_value FROM {$p}hikashop_config WHERE config_namekey = 'main_tax_zone'");
$zoneKey = (string)$one("SELECT zone_namekey FROM {$p}hikashop_zone WHERE zone_id = $zone");
if($zoneKey === '') { fwrite(STDERR, "The shop has no main tax zone.\n"); exit(4); }
$currency = (int)($one("SELECT config_value FROM {$p}hikashop_config WHERE config_namekey = 'main_currency'") ?: 1);
$productRoot = (int)$one("SELECT category_id FROM {$p}hikashop_category WHERE category_type = 'product' AND category_parent_id IN (SELECT category_id FROM {$p}hikashop_category WHERE category_type = 'root') ORDER BY category_id LIMIT 1");
$taxRoot = (int)$one("SELECT category_id FROM {$p}hikashop_category WHERE category_type = 'tax' AND category_parent_id IN (SELECT category_id FROM {$p}hikashop_category WHERE category_type = 'root') ORDER BY category_id LIMIT 1");

$taxCat = array();
foreach(array('20' => '0.20000', '10' => '0.10000', '55' => '0.05500') as $name => $rate) {
	$q("INSERT INTO {$p}hikashop_category (category_parent_id, category_type, category_name, category_namekey, category_published, category_created, category_modified) VALUES ($taxRoot, 'tax', 'PX tax $name', 'pos_px_tax$name', 1, $now, $now)");
	$taxCat[$name] = (int)$db->insert_id;
	$q("INSERT INTO {$p}hikashop_tax (tax_namekey, tax_rate) VALUES ('pos_px_vat$name', $rate)");
	$q("INSERT INTO {$p}hikashop_taxation (zone_namekey, category_namekey, tax_namekey, taxation_published, taxation_type, taxation_access) VALUES ('".$db->real_escape_string($zoneKey)."', 'pos_px_tax$name', 'pos_px_vat$name', 1, '', 'all')");
}
$q("INSERT INTO {$p}hikashop_category (category_parent_id, category_type, category_name, category_namekey, category_published, category_created, category_modified) VALUES ($productRoot, 'product', 'PX category', 'pos_px_cat', 1, $now, $now)");
$pxCat = (int)$db->insert_id;

$product = function($code, $name, $tax, $prices, $parent = 0, $cat = true) use ($q, $db, $p, $now, $taxCat, $currency, $productRoot, $pxCat) {
	$type = $parent ? 'variant' : 'main';
	$q("INSERT INTO {$p}hikashop_product (product_name, product_code, product_published, product_type, product_parent_id, product_quantity, product_tax_id, product_created, product_modified, product_access, product_min_per_order, product_max_per_order)
		VALUES ('".$db->real_escape_string($name)."', 'pos_px_$code', 1, '$type', $parent, -1, ".($tax ? $taxCat[$tax] : 0).", $now, $now, 'all', 0, 0)");
	$id = (int)$db->insert_id;
	foreach($prices as $min => $value)
		$q("INSERT INTO {$p}hikashop_price (price_product_id, price_value, price_currency_id, price_min_quantity, price_access) VALUES ($id, $value, $currency, $min, 'all')");
	if($cat) {
		$q("INSERT INTO {$p}hikashop_product_category (category_id, product_id, ordering) VALUES ($productRoot, $id, 1)");
		if($code === 'book' || $code === 'wine')
			$q("INSERT INTO {$p}hikashop_product_category (category_id, product_id, ordering) VALUES ($pxCat, $id, 2)");
	}
	return $id;
};
$product('tier', 'PX tiered soap', '20', array(0 => '4.99000', 5 => '4.49000', 10 => '3.99000'));
$product('book', 'PX book', '55', array(0 => '3.33000', 3 => '3.17000'));
$product('wine', 'PX wine', '10', array(0 => '7.77000'));
$product('odd', 'PX odd cents', '20', array(0 => '0.83333'));
// A parent whose variants have no price of their own: they share its tiers, counted together.
$shirt = $product('shirt', 'PX shirt', '20', array(0 => '12.50000', 4 => '11.00000'));
$q("INSERT INTO {$p}hikashop_characteristic (characteristic_parent_id, characteristic_value, characteristic_alias) VALUES (0, 'PX size', 'pos_px_size')");
$size = (int)$db->insert_id;
$q("INSERT INTO {$p}hikashop_variant (variant_characteristic_id, variant_product_id, ordering) VALUES ($size, $shirt, 1)");
foreach(array('S', 'M', 'L') as $i => $v) {
	$q("INSERT INTO {$p}hikashop_characteristic (characteristic_parent_id, characteristic_value, characteristic_alias, characteristic_ordering) VALUES ($size, '$v', 'pos_px_size_$v', $i)");
	$cid = (int)$db->insert_id;
	// L has a price of its own.
	$vid = $product('shirt_'.strtolower($v), 'PX shirt '.$v, '20', $v === 'L' ? array(0 => '13.70000') : array(), $shirt, false);
	$q("INSERT INTO {$p}hikashop_variant (variant_characteristic_id, variant_product_id, ordering) VALUES ($cid, $vid, 1)");
}

$coupon = function($code, $fields) use ($q, $db, $p, $currency) {
	$f = $fields + array('discount_type' => 'coupon', 'discount_code' => $code, 'discount_published' => 1, 'discount_currency_id' => $currency, 'discount_access' => 'all', 'discount_flat_amount' => 0, 'discount_percent_amount' => 0, 'discount_tax_id' => 0);
	$q("INSERT INTO {$p}hikashop_discount (".implode(',', array_keys($f)).") VALUES ('".implode("','", array_map(array($db, 'real_escape_string'), array_values($f)))."')");
};
$coupon('PXPCT10', array('discount_percent_amount' => 10));
$coupon('PXFLAT3', array('discount_flat_amount' => 3));
$coupon('PXFLAT3T', array('discount_flat_amount' => 3, 'discount_tax_id' => $taxCat['20']));
$coupon('PXPTAX12', array('discount_percent_amount' => 12, 'discount_tax' => 1));
$coupon('PXCAT15', array('discount_percent_amount' => 15, 'discount_category_id' => ",$pxCat,"));
$coupon('PXALL7', array('discount_percent_amount' => 7, 'discount_category_id' => ",$productRoot,", 'discount_category_childs' => 1));
$coupon('PXBOOK20', array('discount_percent_amount' => 20, 'discount_product_id' => ','.(int)$one("SELECT product_id FROM {$p}hikashop_product WHERE product_code = 'pos_px_book'").',', 'discount_coupon_product_only' => 1));
$coupon('PXMIN30', array('discount_flat_amount' => 5, 'discount_minimum_order' => 30));
$coupon('PXQTY4', array('discount_percent_amount' => 5, 'discount_minimum_products' => 4));
$coupon('PXFUTURE', array('discount_percent_amount' => 50, 'discount_start' => time() + 86400));
// Not for offline use: a use limit, and a per-customer quota.
$coupon('PXLIMIT', array('discount_percent_amount' => 10, 'discount_quota' => 100));
$coupon('PXPERUSER', array('discount_percent_amount' => 10, 'discount_quota_per_user' => 1));
echo "ready\n";
