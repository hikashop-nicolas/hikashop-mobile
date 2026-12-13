<?php
// Prepares a LOCAL TEST copy of a shop for the table ordering exit test (tools/phase-r-exit.mjs): the Restaurant
// plugin's table ordering switched on, a room "Phase R" with three tables and their QR tokens, no sitting left open,
// a dish "PR Steak" with an option "PR Fries" and a required choice (item field prcooking), and a booking of PR2 and
// PR3 to seat, a kitchen screen, tips at the till and paying at the table with a local check method that confirms at once
// (round 3). Never point it at a real shop. Run tools/pos-fixture.php first (the till, its operator and device).
//
//   php tools/phase-r-fixture.php --site=/usr/local/var/www/pos_j6 --url=http://localhost:8080/pos_j6
//   php tools/phase-r-fixture.php --site=... --url=... --down      (takes all of it out again)
//
// Prints {tables: [{id, name, token, url}], steak, fries, line, kitchen, payment}. Database credentials are read from the site and never printed.

$opts = getopt('', array('site:', 'url:', 'down'));
if(empty($opts['site']) || empty($opts['url'])) {
	fwrite(STDERR, "usage: php tools/phase-r-fixture.php --site=/path/to/site --url=http://localhost:8080/site [--down]\n");
	exit(1);
}
$site = rtrim($opts['site'], '/');
$url = rtrim($opts['url'], '/');
$wp = is_file("$site/wp-config.php");
if($wp) {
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
$db->set_charset('utf8mb4');
// the shop's own columns without defaults take their implicit ones, as HikaShop's class would fill them
$db->query("SET SESSION sql_mode = ''");
$q = function($sql) use ($db) { $r = $db->query($sql); if($r === false) { fwrite(STDERR, $db->error."\n"); exit(3); } return $r; };
$rst = $q("SELECT extension_id, params FROM {$p}extensions WHERE type = 'plugin' AND folder = 'hikashop' AND element = 'restaurant'")->fetch_row();
if(!$rst) { fwrite(STDERR, "The Restaurant plugin is not installed on this site.\n"); exit(4); }
$have = $q("SHOW TABLES LIKE '{$p}hikashop_restaurant_tab'")->fetch_row();
if(!$have) {
	// its tables are made on the first request through the plugin
	@file_get_contents("$url/index.php/hikashop-api/v1/table/AAAAAAAAAAAAAAAAAAAAAA");
	if(!$q("SHOW TABLES LIKE '{$p}hikashop_restaurant_tab'")->fetch_row()) { fwrite(STDERR, "The Restaurant plugin's tables are missing: enable it and open the site once.\n"); exit(5); }
}

$room = $q("SELECT room_id FROM {$p}hikashop_restaurant_room WHERE room_name = 'Phase R'")->fetch_row();
$roomId = $room ? (int)$room[0] : 0;
$tableIds = array();
if($roomId) {
	$r = $q("SELECT table_id FROM {$p}hikashop_restaurant_table WHERE table_room_id = $roomId");
	while($row = $r->fetch_row())
		$tableIds[] = (int)$row[0];
}
// the sittings of these tables and their rounds: none left from an earlier run
if($tableIds) {
	$list = implode(',', $tableIds);
	$q("DELETE r FROM {$p}hikashop_restaurant_round r JOIN {$p}hikashop_restaurant_tab t ON t.tab_id = r.round_tab_id WHERE t.tab_table_id IN ($list)");
	$q("DELETE ph FROM {$p}hikashop_restaurant_phone ph JOIN {$p}hikashop_restaurant_tab t ON t.tab_id = ph.phone_tab_id WHERE t.tab_table_id IN ($list)");
	$q("DELETE FROM {$p}hikashop_restaurant_tab_table WHERE link_table_id IN ($list)");
	// round 3: the kitchen's progress, the parts of the bills and the phones' payments with their orders
	$tabIds = array();
	$r = $q("SELECT tab_id FROM {$p}hikashop_restaurant_tab WHERE tab_table_id IN ($list)");
	while($row = $r->fetch_row()) $tabIds[] = (int)$row[0];
	if($tabIds) {
		$tl = implode(',', $tabIds);
		foreach(array('prep', 'part', 'payment') as $tbl)
			if(!$q("SHOW TABLES LIKE '{$p}hikashop_restaurant_$tbl'")->fetch_row()) $tabIds = array();
	}
	if($tabIds) {
		$q("DELETE k FROM {$p}hikashop_restaurant_prep k JOIN {$p}hikashop_restaurant_round r ON r.round_id = k.prep_round_id WHERE r.round_tab_id IN ($tl)");
		$orders = array();
		$r = $q("SELECT payment_order_id FROM {$p}hikashop_restaurant_payment WHERE payment_tab_id IN ($tl) AND payment_order_id > 0");
		while($row = $r->fetch_row()) $orders[] = (int)$row[0];
		if($orders) {
			$ol = implode(',', $orders);
			$q("DELETE FROM {$p}hikashop_order_product WHERE order_id IN ($ol)");
			$q("DELETE FROM {$p}hikashop_history WHERE history_order_id IN ($ol)");
			$q("DELETE FROM {$p}hikashop_order WHERE order_id IN ($ol)");
		}
		$q("DELETE FROM {$p}hikashop_restaurant_payment WHERE payment_tab_id IN ($tl)");
		$q("DELETE FROM {$p}hikashop_restaurant_part WHERE part_tab_id IN ($tl)");
	}
	$q("DELETE FROM {$p}hikashop_restaurant_tab WHERE tab_table_id IN ($list)");
}
$q("DELETE FROM {$p}hikashop_restaurant_throttle");
// the booking to seat: a line of no real order, its claims on PR2 and PR3
$line = 1999999901;
$q("DELETE FROM {$p}hikashop_restaurant_claim WHERE claim_order_product_id = $line");
// the dish with an option and a required choice
$steak = (int)@$q("SELECT product_id FROM {$p}hikashop_product WHERE product_code = 'pr_steak'")->fetch_row()[0];
$fries = (int)@$q("SELECT product_id FROM {$p}hikashop_product WHERE product_code = 'pr_fries'")->fetch_row()[0];
foreach(array($steak, $fries) as $pid) {
	if(!$pid) continue;
	$q("DELETE FROM {$p}hikashop_product_category WHERE product_id = $pid");
	$q("DELETE FROM {$p}hikashop_price WHERE price_product_id = $pid");
	$q("DELETE FROM {$p}hikashop_product_related WHERE product_id = $pid OR product_related_id = $pid");
	$q("DELETE FROM {$p}hikashop_product WHERE product_id = $pid");
}
$q("DELETE FROM {$p}hikashop_field WHERE field_namekey = 'prcooking'");

$params = json_decode((string)$rst[1], true);
if(!is_array($params)) $params = array();
// round 3: the kitchen screen, the check method and the Connector's tips setting
if($q("SHOW TABLES LIKE '{$p}hikashop_restaurant_screen'")->fetch_row())
	$q("DELETE FROM {$p}hikashop_restaurant_screen WHERE screen_name = 'PR Kitchen'");
$q("DELETE FROM {$p}hikashop_payment WHERE payment_name = 'PR check'");
$con = $q("SELECT extension_id, params FROM {$p}extensions WHERE type = 'plugin' AND folder = 'system' AND element = 'hikashop_connector'")->fetch_row();
$conParams = $con ? (json_decode((string)$con[1], true) ?: array()) : array();
$setCon = function($on) use ($q, $db, $p, $con, &$conParams) {
	if(!$con) return;
	$conParams['pos_tips'] = $on ? '1' : '0';
	$conParams['pos_tip_presets'] = '5,10,15';
	$q("UPDATE {$p}extensions SET params = '".$db->real_escape_string(json_encode($conParams))."' WHERE extension_id = ".(int)$con[0]);
};
if(isset($opts['down'])) {
	if($roomId) {
		$q("DELETE FROM {$p}hikashop_restaurant_table WHERE table_room_id = $roomId");
		$q("DELETE FROM {$p}hikashop_restaurant_room WHERE room_id = $roomId");
	}
	foreach(array('cart_product', 'order_product') as $tbl) {
		if($q("SHOW COLUMNS FROM {$p}hikashop_$tbl LIKE 'prcooking'")->fetch_row())
			$q("ALTER TABLE {$p}hikashop_$tbl DROP COLUMN prcooking");
	}
	$params['table_ordering'] = '0';
	$params['table_payment'] = '0';
	$params['table_payment_methods'] = array();
	$setCon(false);
	// "Payment of orders not paid immediately" as it was before the fixture
	$was = $q("SELECT config_value FROM {$p}hikashop_config WHERE config_namekey = 'prfix_allow_payment_button'")->fetch_row();
	if($was) {
		$q("UPDATE {$p}hikashop_config SET config_value = '".$db->real_escape_string($was[0])."' WHERE config_namekey = 'allow_payment_button'");
		$q("DELETE FROM {$p}hikashop_config WHERE config_namekey = 'prfix_allow_payment_button'");
	}
	unset($params['table_pin']);
	$q("UPDATE {$p}extensions SET params = '".$db->real_escape_string(json_encode($params))."' WHERE extension_id = ".(int)$rst[0]);
	echo json_encode(array('down' => true))."\n";
	exit(0);
}

$params['table_ordering'] = '1';
unset($params['table_pin']);
$q("INSERT INTO {$p}hikashop_payment (payment_name, payment_type, payment_published, payment_access, payment_ordering, payment_params, payment_description)"
	." VALUES ('PR check', 'check', 1, 'all', 99, '".$db->real_escape_string(serialize((object)array('order_status' => 'confirmed', 'information' => '', 'status_notif_email' => 0)))."', '')");
$paymentId = (int)$db->insert_id;
$params['table_payment'] = '1';
$params['table_payment_methods'] = array((string)$paymentId);
$setCon(true);
// the guest pays through order&task=pay, which needs "Payment of orders not paid immediately"
$cur = $q("SELECT config_value FROM {$p}hikashop_config WHERE config_namekey = 'allow_payment_button'")->fetch_row();
$q("INSERT IGNORE INTO {$p}hikashop_config (config_namekey, config_value, config_default) VALUES ('prfix_allow_payment_button', '".$db->real_escape_string($cur ? $cur[0] : '1')."', '1')");
$q("INSERT INTO {$p}hikashop_config (config_namekey, config_value, config_default) VALUES ('allow_payment_button', '1', '1') ON DUPLICATE KEY UPDATE config_value = '1'");
$q("UPDATE {$p}extensions SET enabled = 1, params = '".$db->real_escape_string(json_encode($params))."' WHERE extension_id = ".(int)$rst[0]);
$q("INSERT INTO {$p}hikashop_config (config_namekey, config_value, config_default) VALUES ('connector_pos', '1', '1') ON DUPLICATE KEY UPDATE config_value = '1'");

if(!$roomId) {
	$q("INSERT INTO {$p}hikashop_restaurant_room (room_name, room_ordering, room_published, room_width, room_height) VALUES ('Phase R', 99, 1, 700, 420)");
	$roomId = (int)$db->insert_id;
}
$want = array(
	array('PR1', 2, 4, 160, 150, 110, 110, 'round'),
	array('PR2', 1, 2, 400, 150, 90, 90, 'square'),
	array('PR3', 1, 4, 580, 150, 90, 90, 'square'),
);
$out = array();
foreach($want as $i => $t) {
	$name = $t[0];
	$row = $q("SELECT table_id, table_token FROM {$p}hikashop_restaurant_table WHERE table_room_id = $roomId AND table_name = '$name'")->fetch_row();
	if(!$row) {
		$q("INSERT INTO {$p}hikashop_restaurant_table (table_room_id, table_name, table_seats_min, table_seats_max, table_published, table_ordering, table_x, table_y, table_w, table_h, table_shape)"
			." VALUES ($roomId, '$name', {$t[1]}, {$t[2]}, 1, $i, {$t[3]}, {$t[4]}, {$t[5]}, {$t[6]}, '{$t[7]}')");
		$row = array((int)$db->insert_id, '');
	}
	$token = (string)$row[1];
	if($token === '') {
		$token = rtrim(strtr(base64_encode(random_bytes(16)), '+/', '-_'), '=');
		$q("UPDATE {$p}hikashop_restaurant_table SET table_token = '$token' WHERE table_id = ".(int)$row[0]);
	}
	$guest = $wp
		? "$url/?option=com_hikashop&ctrl=restaurant&task=table&t=$token"
		: "$url/index.php?option=com_hikashop&ctrl=restaurant&task=table&t=$token";
	$out[] = array('id' => (int)$row[0], 'name' => $name, 'token' => $token, 'url' => $guest);
}
$now = time();
foreach(array('PR2', 'PR3') as $n) {
	$tid = 0;
	foreach($out as $t) if($t['name'] === $n) $tid = $t['id'];
	$q("INSERT INTO {$p}hikashop_restaurant_claim (claim_table_id, claim_order_id, claim_order_product_id, claim_from, claim_to, claim_party, claim_status, claim_created) VALUES ($tid, 0, $line, $now, ".($now + 7200).", 5, 'booked', $now)");
}

$cat = (int)$q("SELECT c.category_id FROM {$p}hikashop_category c JOIN {$p}hikashop_category r ON r.category_id = c.category_parent_id AND r.category_type = 'root' WHERE c.category_type = 'product' ORDER BY c.category_left LIMIT 1")->fetch_row()[0];
$sub = (int)@$q("SELECT category_id FROM {$p}hikashop_category WHERE category_parent_id = $cat AND category_published = 1 ORDER BY category_left LIMIT 1")->fetch_row()[0];
$currency = (int)@$q("SELECT config_value FROM {$p}hikashop_config WHERE config_namekey = 'main_currency'")->fetch_row()[0] ?: 1;
$product = function($code, $name, $price, $category) use ($q, $db, $p, $now, $currency) {
	$q("INSERT INTO {$p}hikashop_product (product_name, product_code, product_alias, product_type, product_published, product_quantity, product_access, product_created, product_modified, product_description, product_parent_id)"
		." VALUES ('$name', '$code', '".str_replace('_', '-', $code)."', 'main', 1, -1, 'all', $now, $now, '', 0)");
	$id = (int)$db->insert_id;
	if($category)
		$q("INSERT INTO {$p}hikashop_product_category (category_id, product_id, ordering) VALUES ($category, $id, 0)");
	$q("INSERT INTO {$p}hikashop_price (price_currency_id, price_product_id, price_value, price_min_quantity, price_access) VALUES ($currency, $id, $price, 0, 'all')");
	return $id;
};
$steak = $product('pr_steak', 'PR Steak', 18, $sub ?: $cat);
$fries = $product('pr_fries', 'PR Fries', 4, 0);
$q("INSERT INTO {$p}hikashop_product_related (product_id, product_related_id, product_related_type, product_related_ordering) VALUES ($steak, $fries, 'options', 1)");
$q("INSERT INTO {$p}hikashop_field (field_table, field_realname, field_namekey, field_type, field_value, field_published, field_ordering, field_options, field_required, field_default, field_access, field_categories, field_with_sub_categories, field_products, field_frontcomp, field_backend, field_display)"
	." VALUES ('item', 'Cooking', 'prcooking', 'singledropdown', 'rare::Rare\nmedium::Medium\nwell::Well done', 1, 99, '".$db->real_escape_string(serialize(array()))."', 1, '', 'all', 'all', 0, ',$steak,', 1, 1, ';front_product=1;product_cart=1;checkout=1;order_edit=1;front_order=1;')");
foreach(array('cart_product', 'order_product') as $tbl) {
	if(!$q("SHOW COLUMNS FROM {$p}hikashop_$tbl LIKE 'prcooking'")->fetch_row())
		$q("ALTER TABLE {$p}hikashop_$tbl ADD prcooking TEXT NULL");
}
$kitchenToken = rtrim(strtr(base64_encode(random_bytes(16)), '+/', '-_'), '=');
$q("INSERT INTO {$p}hikashop_restaurant_screen (screen_name, screen_token, screen_categories, screen_created) VALUES ('PR Kitchen', '$kitchenToken', '', $now)");
$kitchen = $wp ? "$url/?option=com_hikashop&ctrl=restaurant&task=kitchen&k=$kitchenToken" : "$url/index.php?option=com_hikashop&ctrl=restaurant&task=kitchen&k=$kitchenToken";
echo json_encode(array('tables' => $out, 'steak' => $steak, 'fries' => $fries, 'line' => $line, 'kitchen' => $kitchen, 'payment' => $paymentId), JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES)."\n";
