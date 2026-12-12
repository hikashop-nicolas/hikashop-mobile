<?php
// Prepares a LOCAL TEST copy of a shop for the till's end-to-end suite (cypress/e2e/pos.cy.ts).
// Never point it at a real shop: it switches the point of sale on, closes any session left open
// on its register straight in the database, and pairs a fresh till device.
//
//   php tools/pos-fixture.php --site=/usr/local/var/www/pos_j6 --url=http://localhost:8080/pos_j6
//
// Prints the Cypress env keys for that shop (posStoreUrl, posToken, posOperator, posPin, posRegister), to be
// merged into cypress.env.json. Database credentials are read from the site and never printed.

$opts = getopt('', array('site:', 'url:', 'pin::', 'register::'));
if(empty($opts['site']) || empty($opts['url'])) {
	fwrite(STDERR, "usage: php tools/pos-fixture.php --site=/path/to/site --url=http://localhost:8080/site [--pin=2468] [--register=E2E]\n");
	exit(1);
}
$site = rtrim($opts['site'], '/');
$pin = isset($opts['pin']) ? (string)$opts['pin'] : '2468';
$code = isset($opts['register']) ? strtoupper((string)$opts['register']) : 'E2E';

if(is_file("$site/wp-config.php")) {
	$cfg = file_get_contents("$site/wp-config.php");
	$get = function($n) use ($cfg) { return preg_match('/define\(\s*[\'"]'.$n.'[\'"]\s*,\s*[\'"](.*?)[\'"]\s*\)/', $cfg, $m) ? $m[1] : ''; };
	$p = preg_match('/\$table_prefix\s*=\s*[\'"](.*?)[\'"]/', $cfg, $m) ? $m[1] : 'wp_';
	$db = new mysqli($get('DB_HOST'), $get('DB_USER'), $get('DB_PASSWORD'), $get('DB_NAME'));
	$users = "SELECT u.ID, u.display_name FROM {$p}users u JOIN {$p}usermeta m ON m.user_id = u.ID AND m.meta_key = '{$p}capabilities' AND m.meta_value LIKE '%administrator%' ORDER BY u.ID LIMIT 1";
} elseif(is_file("$site/configuration.php")) {
	define('_JEXEC', 1);
	require "$site/configuration.php";
	$c = new JConfig();
	$p = $c->dbprefix;
	$db = new mysqli($c->host, $c->user, $c->password, $c->db);
	$users = "SELECT u.id, u.name FROM {$p}users u JOIN {$p}user_usergroup_map g ON g.user_id = u.id AND g.group_id = 8 WHERE u.block = 0 ORDER BY u.id LIMIT 1";
} else {
	fwrite(STDERR, "No Joomla or WordPress site at $site\n");
	exit(1);
}
if($db->connect_errno) { fwrite(STDERR, "DB connect failed\n"); exit(2); }
$q = function($sql) use ($db) { $r = $db->query($sql); if($r === false) { fwrite(STDERR, $db->error."\n"); exit(3); } return $r; };
$now = time();

// The switch, and a main tax zone the till insists on.
foreach(array('connector_pos' => '1') as $k => $v)
	$q("INSERT INTO {$p}hikashop_config (config_namekey, config_value, config_default) VALUES ('$k', '$v', '$v') ON DUPLICATE KEY UPDATE config_value = '$v'");
$zone = $q("SELECT config_value FROM {$p}hikashop_config WHERE config_namekey = 'main_tax_zone'")->fetch_row();
if(empty($zone) || (int)$zone[0] <= 0) { fwrite(STDERR, "The shop has no main tax zone: set one first.\n"); exit(4); }

// The register, and nothing left open on it by an earlier run.
$r = $q("SELECT register_id FROM {$p}hikashop_pos_register WHERE register_code = '".$db->real_escape_string($code)."'")->fetch_row();
if($r) $registerId = (int)$r[0];
else {
	$q("INSERT INTO {$p}hikashop_pos_register (register_name, register_code, register_published, register_created) VALUES ('E2E till', '".$db->real_escape_string($code)."', 1, $now)");
	$registerId = (int)$db->insert_id;
}
$q("UPDATE {$p}hikashop_pos_session SET session_status = 'closed', session_open_register = NULL, session_open_device = NULL, session_closed = $now, session_note = 'closed by tools/pos-fixture.php' WHERE session_register_id = $registerId AND session_status = 'open'");

// An operator: the first administrator, with a known PIN.
$u = $q($users)->fetch_row();
$userId = (int)$u[0];
$userName = (string)$u[1];
$hash = $db->real_escape_string(password_hash($pin, PASSWORD_DEFAULT));
$q("DELETE FROM {$p}hikashop_pos_operator WHERE operator_user_id = $userId");
$q("INSERT INTO {$p}hikashop_pos_operator (operator_user_id, operator_pin_hash, operator_published, operator_created) VALUES ($userId, '$hash', 1, $now)");

// A fresh till: a new device has no signing key yet, so the suite registers one.
$old = $q("SELECT device_id FROM {$p}hikashop_api_device WHERE device_name = 'cypress-pos'");
while($row = $old->fetch_row())
	$q("UPDATE {$p}hikashop_pos_session SET session_status = 'closed', session_open_register = NULL, session_open_device = NULL, session_closed = $now WHERE session_device_id = ".(int)$row[0]." AND session_status = 'open'");
$q("DELETE FROM {$p}hikashop_api_device WHERE device_name = 'cypress-pos'");
$token = bin2hex(random_bytes(24));
$q("INSERT INTO {$p}hikashop_api_device (device_name, device_token_hash, device_scopes, device_user_id, device_platform, device_created, device_published) VALUES ('cypress-pos', '".hash('sha256', $token)."', 'read,pos', $userId, 'e2e', $now, 1)");

echo json_encode(array('posStoreUrl' => rtrim($opts['url'], '/'), 'posToken' => $token, 'posOperator' => $userName, 'posPin' => $pin, 'posRegister' => $code), JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES)."\n";
