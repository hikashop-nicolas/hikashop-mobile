<?php
// A throwaway HikaMarket vendor for one run of the Cypress vendor suite (cypress/e2e/vendor.cy.ts),
// on a LOCAL TEST shop with HikaMarket 6.2.0 or later. The suite calls it through cypress.config.ts.
//
//   php tools/vendor-e2e-device.php --site=/usr/local/var/www/joomla6 --setup
//   php tools/vendor-e2e-device.php --site=/usr/local/var/www/joomla6 --setup --code
//   php tools/vendor-e2e-device.php --site=/usr/local/var/www/joomla6 --teardown --vendor=ID
//
// --setup adds a login, a vendor it runs, one product of that vendor, a link to one of the shop's
// customers, a sub-order of that customer with its own address, an amount owed to the vendor and
// a past payment, and a device paired to it, and lets vendors create orders of their own until
// --teardown puts the setting back. It prints them as JSON for Cypress. --teardown removes exactly those, found by the vendor id
// and the names --setup gives them. With --code, --setup makes a one-time pairing code for the vendor
// instead of the device, as the vendor's control panel does, for tools/device/run.mjs --vendor to
// type into the phone. Database credentials are never printed.

$opts = getopt('', array('site:', 'setup', 'teardown', 'vendor::', 'code'));
if(empty($opts['site']) || (!isset($opts['setup']) && !isset($opts['teardown']))) {
	fwrite(STDERR, "usage: php tools/vendor-e2e-device.php --site=/path/to/site --setup | --teardown --vendor=ID\n");
	exit(1);
}
$site = rtrim($opts['site'], '/');
if(!is_file("$site/configuration.php")) {
	fwrite(STDERR, "No Joomla site at $site\n");
	exit(1);
}
define('_JEXEC', 1);
require "$site/configuration.php";
$c = new JConfig();
$p = $c->dbprefix;
$db = new mysqli($c->host, $c->user, $c->password, $c->db);
if($db->connect_errno) { fwrite(STDERR, "DB connect failed\n"); exit(2); }
$q = function($sql) use ($db) { $r = $db->query($sql); if($r === false) { fwrite(STDERR, $db->error."\n"); exit(3); } return $r; };
$db->query("SET SESSION sql_mode = ''");
$now = time();

if(isset($opts['teardown'])) {
	$v = isset($opts['vendor']) ? (int)$opts['vendor'] : 0;
	$row = $v > 0 ? $q("SELECT vendor_admin_id FROM {$p}hikamarket_vendor WHERE vendor_id = $v AND vendor_email LIKE 'cypress-vendor-%@example.invalid'")->fetch_row() : null;
	if(empty($row)) { echo "{}\n"; exit(0); }
	$hk = (int)$row[0];
	$cms = (int)($q("SELECT user_cms_id FROM {$p}hikashop_user WHERE user_id = $hk")->fetch_row()[0] ?? 0);
	// the sub-order, its parent, the payment, and the addresses they point at (edits make new ones)
	$orders = array();
	$addresses = array();
	$res = $q("SELECT order_id, order_parent_id, order_billing_address_id, order_shipping_address_id FROM {$p}hikashop_order WHERE order_vendor_id = $v AND order_type IN ('subsale', 'vendorpayment', 'sale')");
	while($o = $res->fetch_row()) {
		$orders[] = (int)$o[0];
		if((int)$o[1] > 0) $orders[] = (int)$o[1];
		$addresses[] = (int)$o[2]; $addresses[] = (int)$o[3];
	}
	if(count($orders)) {
		$ids = implode(',', array_unique($orders));
		$res = $q("SELECT order_billing_address_id, order_shipping_address_id FROM {$p}hikashop_order WHERE order_id IN ($ids)");
		while($o = $res->fetch_row()) { $addresses[] = (int)$o[0]; $addresses[] = (int)$o[1]; }
		$q("DELETE FROM {$p}hikashop_order_product WHERE order_id IN ($ids)");
		$q("DELETE FROM {$p}hikashop_history WHERE history_order_id IN ($ids)");
		$q("DELETE FROM {$p}hikamarket_order_transaction WHERE order_id IN ($ids)");
		$q("DELETE FROM {$p}hikashop_order WHERE order_id IN ($ids)");
	}
	$addresses = array_filter(array_unique($addresses));
	if(count($addresses))
		$q("DELETE FROM {$p}hikashop_address WHERE address_id IN (".implode(',', $addresses).") AND address_street LIKE 'Cypress street %'");
	$q("DELETE FROM {$p}hikamarket_order_transaction WHERE vendor_id = $v");
	$q("DELETE FROM {$p}hikashop_api_device WHERE device_kind = 'vendor' AND device_ref = $v");
	$q("DELETE FROM {$p}hikashop_api_pairing WHERE pairing_kind = 'vendor' AND pairing_ref = $v");
	$q("DELETE FROM {$p}hikashop_product WHERE product_vendor_id = $v");
	$q("DELETE FROM {$p}hikashop_discount WHERE discount_target_vendor = $v");
	$q("DELETE FROM {$p}hikamarket_customer_vendor WHERE vendor_id = $v");
	$q("DELETE FROM {$p}hikamarket_vendor WHERE vendor_id = $v");
	// vendors creating orders: back as it was before the run
	$saved = $q("SELECT config_value FROM {$p}hikamarket_config WHERE config_namekey = 'cypress_vendor_edit_order'")->fetch_row();
	if(!empty($saved)) {
		if($saved[0] === '-')
			$q("DELETE FROM {$p}hikamarket_config WHERE config_namekey = 'vendor_edit_order'");
		else
			$q("UPDATE {$p}hikamarket_config SET config_value = '".$db->real_escape_string($saved[0])."' WHERE config_namekey = 'vendor_edit_order'");
		$q("DELETE FROM {$p}hikamarket_config WHERE config_namekey = 'cypress_vendor_edit_order'");
	}
	if($hk > 0) $q("DELETE FROM {$p}hikashop_user WHERE user_id = $hk");
	if($cms > 0) {
		$q("DELETE FROM {$p}user_usergroup_map WHERE user_id = $cms");
		$q("DELETE FROM {$p}users WHERE id = $cms AND email LIKE 'cypress-vendor-%@example.invalid'");
	}
	echo "{}\n";
	exit(0);
}

$run = 'cy'.bin2hex(random_bytes(3));
$email = "cypress-vendor-$run@example.invalid";
$hash = $db->real_escape_string(password_hash(bin2hex(random_bytes(12)), PASSWORD_BCRYPT));
$q("INSERT INTO {$p}users (name, username, email, password, block, registerDate, params) VALUES ('Cypress vendor', '$run', '$email', '$hash', 0, '".date('Y-m-d H:i:s')."', '{}')");
$cms = (int)$db->insert_id;
$q("INSERT INTO {$p}user_usergroup_map (user_id, group_id) VALUES ($cms, 2)");
$q("INSERT INTO {$p}hikashop_user (user_cms_id, user_email, user_created) VALUES ($cms, '$email', $now)");
$hk = (int)$db->insert_id;
$currency = (int)($q("SELECT config_value FROM {$p}hikashop_config WHERE config_namekey = 'main_currency'")->fetch_row()[0] ?? 1);
$name = "Cypress Atelier $run";
$q("INSERT INTO {$p}hikamarket_vendor (vendor_name, vendor_email, vendor_published, vendor_admin_id, vendor_currency_id, vendor_created, vendor_params, vendor_access, vendor_description, vendor_terms)
	VALUES ('$name', '$email', 1, $hk, $currency, $now, '', 'all', '', '')");
$vendor = (int)$db->insert_id;
// vendors may create orders of their own for the run; the first run's value is the one put back
$old = $q("SELECT config_value FROM {$p}hikamarket_config WHERE config_namekey = 'vendor_edit_order'")->fetch_row();
$q("INSERT IGNORE INTO {$p}hikamarket_config (config_namekey, config_value, config_default) VALUES ('cypress_vendor_edit_order', '".(empty($old) ? '-' : $db->real_escape_string($old[0]))."', '')");
$q("INSERT INTO {$p}hikamarket_config (config_namekey, config_value, config_default) VALUES ('vendor_edit_order', '1', '0') ON DUPLICATE KEY UPDATE config_value = '1'");
$product = "Cypress vendor lamp $run";
$q("INSERT INTO {$p}hikashop_product (product_name, product_code, product_type, product_published, product_vendor_id, product_created, product_modified, product_parent_id, product_quantity, product_description, product_url, product_keywords, product_meta_description, product_average_score, product_vendor_params)
	VALUES ('$product', '$run-lamp', 'main', 1, $vendor, $now, $now, 0, 10, '', '', '', '', 0, '')");

// one of the shop's customers who bought from the vendor: a link row only, the customer is untouched
$customer = $q("SELECT user_id, user_email FROM {$p}hikashop_user WHERE user_cms_id > 0 AND user_id <> $hk ORDER BY user_id LIMIT 1")->fetch_row();
$order = '';
if(!empty($customer)) {
	$cid = (int)$customer[0];
	$q("INSERT INTO {$p}hikamarket_customer_vendor (customer_id, vendor_id) VALUES ($cid, $vendor)");
	// a sub-order of that customer, on an address of its own, so the customer's addresses are untouched
	$zone = $q("SELECT c.zone_namekey, s.zone_namekey FROM {$p}hikashop_zone AS c INNER JOIN {$p}hikashop_zone_link AS l ON l.zone_parent_namekey = c.zone_namekey
		INNER JOIN {$p}hikashop_zone AS s ON s.zone_namekey = l.zone_child_namekey AND s.zone_type = 'state' AND s.zone_published = 1
		WHERE c.zone_type = 'country' AND c.zone_published = 1 ORDER BY c.zone_id LIMIT 1")->fetch_row();
	$q("INSERT INTO {$p}hikashop_address (address_user_id, address_title, address_firstname, address_lastname, address_street, address_city, address_post_code, address_telephone, address_country, address_state, address_published, address_type)
		VALUES ($cid, 'Mr', 'Cypress', 'Buyer', 'Cypress street $run', 'Oldtown', '10000', '0100000000', '".$db->real_escape_string((string)$zone[0])."', '".$db->real_escape_string((string)$zone[1])."', 0, 'billing')");
	$addr = (int)$db->insert_id;
	$productId = (int)$q("SELECT product_id FROM {$p}hikashop_product WHERE product_vendor_id = $vendor LIMIT 1")->fetch_row()[0];
	$parentId = 0;
	foreach(array('sale' => 'P', 'subsale' => '') as $type => $prefix) {
		$number = $prefix.strtoupper($run);
		$q("INSERT INTO {$p}hikashop_order (order_number, order_type, order_status, order_user_id, order_vendor_id, order_parent_id, order_currency_id, order_full_price, order_created, order_modified, order_billing_address_id, order_shipping_address_id)
			VALUES ('$number', '$type', 'confirmed', $cid, ".($type === 'sale' ? 0 : $vendor).", $parentId, $currency, 20, $now, $now, $addr, $addr)");
		$id = (int)$db->insert_id;
		$q("INSERT INTO {$p}hikashop_order_product (order_id, product_id, order_product_name, order_product_code, order_product_quantity, order_product_price, order_product_tax)
			VALUES ($id, $productId, '".$db->real_escape_string($product)."', '$run-lamp', 2, 10, 0)");
		if($type === 'sale') $parentId = $id;
		else { $order = $number; $subId = $id; }
	}
	// what the market owes the vendor for it, and an earlier payment
	$q("INSERT INTO {$p}hikamarket_order_transaction (order_id, vendor_id, order_transaction_created, order_transaction_status, order_transaction_price, order_transaction_currency_id, order_transaction_paid, order_transaction_valid)
		VALUES ($subId, $vendor, ".($now - 86400 * 400).", 'confirmed', 12.5, $currency, 0, 1)");
	$q("INSERT INTO {$p}hikashop_order (order_number, order_type, order_status, order_user_id, order_vendor_id, order_parent_id, order_currency_id, order_full_price, order_created, order_modified, order_billing_address_id, order_shipping_address_id)
		VALUES ('PAY".strtoupper($run)."', 'vendorpayment', 'confirmed', $hk, $vendor, 0, $currency, 30, ".($now - 86400).", $now, 0, 0)");
}

if(isset($opts['code'])) {
	$code = strtoupper(bin2hex(random_bytes(4)));
	$q("INSERT INTO {$p}hikashop_api_pairing (pairing_code_hash, pairing_scopes, pairing_user_id, pairing_created, pairing_expires, pairing_used, pairing_attempts, pairing_created_by, pairing_kind, pairing_ref)
		VALUES ('".hash('sha256', $code)."', 'read,write', $cms, $now, ".($now + 900).", 0, 0, $cms, 'vendor', $vendor)");
	echo json_encode(array('vendorCode' => $code, 'vendorId' => $vendor, 'vendorName' => $name, 'vendorProduct' => $product, 'vendorCustomer' => empty($customer) ? '' : (string)$customer[1], 'vendorOrder' => $order), JSON_UNESCAPED_SLASHES)."\n";
	exit(0);
}

$token = bin2hex(random_bytes(24));
$q("INSERT INTO {$p}hikashop_api_device (device_name, device_token_hash, device_scopes, device_user_id, device_platform, device_created, device_published, device_kind, device_ref)
	VALUES ('cypress-vendor-run', '".hash('sha256', $token)."', 'read,write', $cms, 'e2e', $now, 1, 'vendor', $vendor)");

echo json_encode(array('vendorToken' => $token, 'vendorId' => $vendor, 'vendorName' => $name, 'vendorProduct' => $product, 'vendorCustomer' => empty($customer) ? '' : (string)$customer[1], 'vendorOrder' => $order), JSON_UNESCAPED_SLASHES)."\n";
