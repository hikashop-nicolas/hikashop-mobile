<?php
// Prepares a LOCAL TEST copy of a shop for the table ordering exit test (tools/phase-r-exit.mjs): the Restaurant
// plugin's table ordering switched on, a room "Phase R" with two tables and their QR tokens, no sitting left open.
// Never point it at a real shop. Run tools/pos-fixture.php first (the till, its operator and device).
//
//   php tools/phase-r-fixture.php --site=/usr/local/var/www/pos_j6 --url=http://localhost:8080/pos_j6 [--pin]
//   php tools/phase-r-fixture.php --site=... --url=... --down      (takes the room, its tables and sittings out)
//
// Prints {tables: [{id, name, token, url}]}. Database credentials are read from the site and never printed.

$opts = getopt('', array('site:', 'url:', 'pin', 'down'));
if(empty($opts['site']) || empty($opts['url'])) {
	fwrite(STDERR, "usage: php tools/phase-r-fixture.php --site=/path/to/site --url=http://localhost:8080/site [--pin] [--down]\n");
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
	$q("DELETE FROM {$p}hikashop_restaurant_tab WHERE tab_table_id IN ($list)");
}
$q("DELETE FROM {$p}hikashop_restaurant_throttle");

$params = json_decode((string)$rst[1], true);
if(!is_array($params)) $params = array();
if(isset($opts['down'])) {
	if($roomId) {
		$q("DELETE FROM {$p}hikashop_restaurant_table WHERE table_room_id = $roomId");
		$q("DELETE FROM {$p}hikashop_restaurant_room WHERE room_id = $roomId");
	}
	$params['table_ordering'] = '0';
	$params['table_pin'] = '0';
	$q("UPDATE {$p}extensions SET params = '".$db->real_escape_string(json_encode($params))."' WHERE extension_id = ".(int)$rst[0]);
	echo json_encode(array('down' => true))."\n";
	exit(0);
}

$params['table_ordering'] = '1';
$params['table_pin'] = isset($opts['pin']) ? '1' : '0';
$q("UPDATE {$p}extensions SET enabled = 1, params = '".$db->real_escape_string(json_encode($params))."' WHERE extension_id = ".(int)$rst[0]);
$q("INSERT INTO {$p}hikashop_config (config_namekey, config_value, config_default) VALUES ('connector_pos', '1', '1') ON DUPLICATE KEY UPDATE config_value = '1'");

if(!$roomId) {
	$q("INSERT INTO {$p}hikashop_restaurant_room (room_name, room_ordering, room_published, room_width, room_height) VALUES ('Phase R', 99, 1, 700, 420)");
	$roomId = (int)$db->insert_id;
}
$want = array(
	array('PR1', 2, 4, 160, 150, 110, 110, 'round'),
	array('PR2', 1, 2, 440, 150, 90, 90, 'square'),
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
echo json_encode(array('tables' => $out), JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES)."\n";
