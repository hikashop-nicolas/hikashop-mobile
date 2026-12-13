<?php
// A throwaway till for one run of the Cypress POS suite (cypress/e2e/pos.cy.ts), on a LOCAL TEST shop.
// The suite calls it itself through cypress.config.ts: --setup before the specs, --teardown after.
//
//   php tools/pos-e2e-till.php --site=/usr/local/var/www/pos_j6 --setup
//   php tools/pos-e2e-till.php --site=/usr/local/var/www/pos_j6 --teardown --device=ID --register=ID
//
// --setup adds a register and a paired device of its own (the test browser makes a new signing
// key every run, and the shop keeps one key per device), and prints them as JSON. --teardown
// closes what that register left open and unpublishes both. It never touches another device,
// another register or an operator (PIN included). Database credentials are never printed.

$opts = getopt('', array('site:', 'setup', 'teardown', 'device::', 'register::'));
if(empty($opts['site']) || (!isset($opts['setup']) && !isset($opts['teardown']))) {
	fwrite(STDERR, "usage: php tools/pos-e2e-till.php --site=/path/to/site --setup | --teardown --device=ID --register=ID\n");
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
$q = function($sql) use ($db) { $r = $db->query($sql); if($r === false) { fwrite(STDERR, $db->error."\n"); exit(3); } return $r; };
$now = time();

if(isset($opts['teardown'])) {
	$device = isset($opts['device']) ? (int)$opts['device'] : 0;
	$register = isset($opts['register']) ? (int)$opts['register'] : 0;
	// Only what --setup made: its names say so.
	if($register > 0) {
		$q("UPDATE {$p}hikashop_pos_session SET session_status = 'closed', session_open_register = NULL, session_open_device = NULL, session_closed = $now, session_note = 'closed by tools/pos-e2e-till.php' WHERE session_register_id = $register AND session_status = 'open'");
		$q("UPDATE {$p}hikashop_pos_register SET register_published = 0, register_modified = $now WHERE register_id = $register AND register_name = 'Cypress run till'");
	}
	if($device > 0)
		$q("UPDATE {$p}hikashop_api_device SET device_published = 0 WHERE device_id = $device AND device_name = 'cypress-pos-run'");
	echo "{}\n";
	exit(0);
}

$on = $q("SELECT config_value FROM {$p}hikashop_config WHERE config_namekey = 'connector_pos'")->fetch_row();
if(empty($on) || $on[0] !== '1') { fwrite(STDERR, "The point of sale is off on this shop: run tools/pos-fixture.php once first.\n"); exit(4); }

// The device belongs to the operator the suite signs in as, who must already exist.
$op = $q("SELECT operator_user_id FROM {$p}hikashop_pos_operator WHERE operator_published = 1 ORDER BY operator_id LIMIT 1")->fetch_row();
if(empty($op)) { fwrite(STDERR, "The shop has no till operator: run tools/pos-fixture.php once first.\n"); exit(5); }
$userId = (int)$op[0];

// Ticket numbers take a register code of 8 characters at most.
do {
	$code = 'E2E'.strtoupper(substr(bin2hex(random_bytes(3)), 0, 5));
	$taken = $q("SELECT 1 FROM {$p}hikashop_pos_register WHERE register_code = '$code'")->fetch_row();
} while($taken);
$q("INSERT INTO {$p}hikashop_pos_register (register_name, register_code, register_published, register_created) VALUES ('Cypress run till', '$code', 1, $now)");
$registerId = (int)$db->insert_id;

$token = bin2hex(random_bytes(24));
$q("INSERT INTO {$p}hikashop_api_device (device_name, device_token_hash, device_scopes, device_user_id, device_platform, device_created, device_published) VALUES ('cypress-pos-run', '".hash('sha256', $token)."', 'read,pos', $userId, 'e2e', $now, 1)");
$deviceId = (int)$db->insert_id;

echo json_encode(array('posToken' => $token, 'posRegister' => $code, 'deviceId' => $deviceId, 'registerId' => $registerId), JSON_UNESCAPED_SLASHES)."\n";
