<?php
// A throwaway HikaMarket vendor for one run of the Cypress vendor suite (cypress/e2e/vendor.cy.ts),
// on a LOCAL TEST shop with HikaMarket 6.2.0 or later. The suite calls it through cypress.config.ts.
//
//   php tools/vendor-e2e-device.php --site=/usr/local/var/www/joomla6 --setup
//   php tools/vendor-e2e-device.php --site=/usr/local/var/www/joomla6 --setup --code
//   php tools/vendor-e2e-device.php --site=/usr/local/var/www/joomla6 --teardown --vendor=ID
//
// --setup adds a login, a vendor it runs, one product of that vendor, a link to one of the shop's
// customers and a device paired to it,
// and prints them as JSON for Cypress. --teardown removes exactly those, found by the vendor id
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
	$q("DELETE FROM {$p}hikashop_api_device WHERE device_kind = 'vendor' AND device_ref = $v");
	$q("DELETE FROM {$p}hikashop_api_pairing WHERE pairing_kind = 'vendor' AND pairing_ref = $v");
	$q("DELETE FROM {$p}hikashop_product WHERE product_vendor_id = $v");
	$q("DELETE FROM {$p}hikashop_discount WHERE discount_target_vendor = $v");
	$q("DELETE FROM {$p}hikamarket_customer_vendor WHERE vendor_id = $v");
	$q("DELETE FROM {$p}hikamarket_vendor WHERE vendor_id = $v");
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
$product = "Cypress vendor lamp $run";
$q("INSERT INTO {$p}hikashop_product (product_name, product_code, product_type, product_published, product_vendor_id, product_created, product_modified, product_parent_id, product_quantity, product_description, product_url, product_keywords, product_meta_description, product_average_score, product_vendor_params)
	VALUES ('$product', '$run-lamp', 'main', 1, $vendor, $now, $now, 0, 10, '', '', '', '', 0, '')");

// one of the shop's customers who bought from the vendor: a link row only, the customer is untouched
$customer = $q("SELECT user_id, user_email FROM {$p}hikashop_user WHERE user_cms_id > 0 AND user_id <> $hk ORDER BY user_id LIMIT 1")->fetch_row();
if(!empty($customer))
	$q("INSERT INTO {$p}hikamarket_customer_vendor (customer_id, vendor_id) VALUES (".(int)$customer[0].", $vendor)");

if(isset($opts['code'])) {
	$code = strtoupper(bin2hex(random_bytes(4)));
	$q("INSERT INTO {$p}hikashop_api_pairing (pairing_code_hash, pairing_scopes, pairing_user_id, pairing_created, pairing_expires, pairing_used, pairing_attempts, pairing_created_by, pairing_kind, pairing_ref)
		VALUES ('".hash('sha256', $code)."', 'read,write', $cms, $now, ".($now + 900).", 0, 0, $cms, 'vendor', $vendor)");
	echo json_encode(array('vendorCode' => $code, 'vendorId' => $vendor, 'vendorName' => $name, 'vendorProduct' => $product, 'vendorCustomer' => empty($customer) ? '' : (string)$customer[1]), JSON_UNESCAPED_SLASHES)."\n";
	exit(0);
}

$token = bin2hex(random_bytes(24));
$q("INSERT INTO {$p}hikashop_api_device (device_name, device_token_hash, device_scopes, device_user_id, device_platform, device_created, device_published, device_kind, device_ref)
	VALUES ('cypress-vendor-run', '".hash('sha256', $token)."', 'read,write', $cms, 'e2e', $now, 1, 'vendor', $vendor)");

echo json_encode(array('vendorToken' => $token, 'vendorId' => $vendor, 'vendorName' => $name, 'vendorProduct' => $product, 'vendorCustomer' => empty($customer) ? '' : (string)$customer[1]), JSON_UNESCAPED_SLASHES)."\n";
