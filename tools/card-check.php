<?php
// Reads what the card exit test (tools/card-exit.mjs) checks on a LOCAL TEST shop: the card payments made since
// a time, the card tenders of the tickets they paid, and the training tickets of that time.
//
//   php tools/card-check.php --site=/usr/local/var/www/pos_j6 --since=1765600000
//
// Prints JSON. Database credentials are read from the site and never printed.
$opts = getopt('', array('site:', 'since:'));
if(empty($opts['site']) || !isset($opts['since'])) {
	fwrite(STDERR, "usage: php tools/card-check.php --site=/path/to/site --since=unixtime\n");
	exit(1);
}
$site = rtrim($opts['site'], '/');
$since = (int)$opts['since'];
if(is_file("$site/wp-config.php")) {
	$cfg = file_get_contents("$site/wp-config.php");
	$get = function($n) use ($cfg) { return preg_match('/define\(\s*[\'"]'.$n.'[\'"]\s*,\s*[\'"](.*?)[\'"]\s*\)/', $cfg, $m) ? $m[1] : ''; };
	$p = preg_match('/\$table_prefix\s*=\s*[\'"](.*?)[\'"]/', $cfg, $m) ? $m[1] : 'wp_';
	$db = new mysqli($get('DB_HOST'), $get('DB_USER'), $get('DB_PASSWORD'), $get('DB_NAME'));
} else {
	define('_JEXEC', 1);
	require "$site/configuration.php";
	$c = new JConfig();
	$p = $c->dbprefix;
	$db = new mysqli($c->host, $c->user, $c->password, $c->db);
}
if($db->connect_errno) { fwrite(STDERR, "DB connect failed\n"); exit(2); }
$all = function($sql) use ($db) { $r = $db->query($sql); if($r === false) { fwrite(STDERR, $db->error."\n"); exit(3); } return $r->fetch_all(MYSQLI_ASSOC); };
$cards = $all("SELECT c.card_id, c.card_kind, c.card_state, c.card_amount, c.card_tip, c.card_payment_id, c.card_parent_id, c.card_brand, c.card_last4, c.card_key, t.ticket_number
	FROM {$p}hikashop_pos_card c LEFT JOIN {$p}hikashop_pos_ticket t ON t.ticket_id = c.card_ticket_id WHERE c.card_created >= $since ORDER BY c.card_id");
$tenders = $all("SELECT t.ticket_number, t.ticket_type, t.ticket_total, d.tender_amount, d.tender_tip, d.tender_reference, d.tender_card_id
	FROM {$p}hikashop_pos_tender d JOIN {$p}hikashop_pos_ticket t ON t.ticket_id = d.tender_ticket_id WHERE d.tender_type = 'card_terminal' AND d.tender_created >= $since ORDER BY d.tender_id");
$training = $all("SELECT training_number, training_payload FROM {$p}hikashop_pos_training WHERE training_received >= $since ORDER BY training_id");
foreach($training as &$tr) {
	$pl = json_decode($tr['training_payload'], true);
	$tr = array('number' => $tr['training_number'], 'tenders' => is_array($pl) ? (array)@$pl['tenders'] : array());
}
echo json_encode(array('cards' => $cards, 'tenders' => $tenders, 'training' => $training), JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES)."\n";
