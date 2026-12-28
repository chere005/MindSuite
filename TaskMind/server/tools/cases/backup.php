<?php
declare(strict_types=1);
// The daily backup and its read-only door (docs/BACKUP.md; the contract is dev-notes handoffs/taskmind-backup-contract.md):
// what a backup holds and its MANIFEST.json, the 30 kept, the lock taken while copying, the token kept only as a hash, the door's
// answers (401 with no detail, list, name, latest, X-Backup-Sha256, Content-Length, the strict name, the rate limit, no cookie),
// the real public backup.php under PHP's built-in server, and the two command-line tools. Disposable directories only.
require_once __DIR__ . '/../../lib/backup.php';
use TaskMind\Backup as B;

const BK_LIB = __DIR__ . '/../../lib';
const BK_PUBLIC = __DIR__ . '/../../public';
const BK_NULL = PHP_OS_FAMILY === 'Windows' ? 'NUL' : '/dev/null';

/** A data directory as the app leaves it: the store, its key, the marker, the ledger, locks, an in-flight temp file, a folder. */
function bk_data(): string {
    $d = harness_dir() . '/data';
    mkdir($d, 0700);
    file_put_contents($d . '/workspace.enc', 'TM1:' . base64_encode(random_bytes(300)));
    file_put_contents($d . '/.key', random_bytes(32));
    file_put_contents($d . '/workspace.version', "3\n");
    file_put_contents($d . '/attempts.enc', 'TM1:' . base64_encode(random_bytes(40)));
    file_put_contents($d . '/login-caps.json', '{}');
    foreach (['.workspace.lock', '.key.lock', '.attempts.lock', 'workspace.enc.0123456789abcdef01234567.tmp'] as $skip) { file_put_contents($d . '/' . $skip, ''); }
    mkdir($d . '/sub');
    file_put_contents($d . '/sub/inner.txt', 'not at the top level');
    return $d;
}
/** The interim board's data directory (seancheren.com/taskmind/, the site's data_dir) as the site leaves it: its encrypted taskmind-*.json files, their locks and temp files, and the site's other files, which are not TaskMind's. */
function bk_site(): string {
    $d = harness_dir() . '/site-data';
    mkdir($d, 0700);
    file_put_contents($d . '/taskmind-shared.json', 'ENC1:' . base64_encode(random_bytes(200)));
    file_put_contents($d . '/taskmind-me-alex.json', 'ENC1:' . base64_encode(random_bytes(50)));
    file_put_contents($d . '/taskmind-teams-index.json', 'ENC1:' . base64_encode(random_bytes(20)));
    foreach (['taskmind-shared.json.lock', 'taskmind-shared.json.0123456789abcdef.tmp', 'caps.json', 'prefs-alex.json', 'mail.log', 'usage.log', 'taskmind.txt'] as $other) { file_put_contents($d . '/' . $other, 'not a TaskMind board file'); }
    mkdir($d . '/mindsuite-auth');
    file_put_contents($d . '/mindsuite-auth/auth.json', 'accounts');
    return $d;
}
const BK_SITE_FILES = ['interim/taskmind-me-alex.json', 'interim/taskmind-shared.json', 'interim/taskmind-teams-index.json'];
function bk_out(): string { $o = harness_dir() . '/backup'; mkdir($o, 02770); return $o; }
/** name => bytes of a zip, read by ZipArchive (an independent reader); null when this PHP has none. */
function bk_unzip(string $bytes): ?array {
    if (!class_exists('ZipArchive')) { return null; }
    $f = harness_dir() . '/read.zip'; file_put_contents($f, $bytes);
    $z = new ZipArchive();
    check($z->open($f, ZipArchive::CHECKCONS) === true, 'the zip opens with a consistency check');
    $out = [];
    for ($i = 0; $i < $z->numFiles; ++$i) { $name = (string)$z->getNameIndex($i); $out[$name] = (string)$z->getFromIndex($i); check($z->statIndex($i)['crc'] === crc32($out[$name]), "$name: CRC"); }
    $z->close();
    return $out;
}
function bk_files_in(string $dir): array {
    $out = [];
    foreach (scandir($dir) ?: [] as $n) { if ($n !== '.' && $n !== '..' && is_file("$dir/$n")) { $out[$n] = (string)file_get_contents("$dir/$n"); } }
    return $out;
}
function bk_cli(string $script, array $args): array {
    $p = proc_open([PHP_BINARY, ...harness_php_flags(), BK_LIB . '/' . $script, ...$args], [0 => ['file', BK_NULL, 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes);
    check(is_resource($p), "$script started");
    $out = stream_get_contents($pipes[1]); $err = stream_get_contents($pipes[2]);
    fclose($pipes[1]); fclose($pipes[2]);
    return [proc_close($p), (string)$out, (string)$err];
}
const BK_NOW = 1797552000 + 23 * 3600 + 30 * 60;   // 2026-12-18 23:30:00 UTC: a later date in New York's evening would be the 18th, in Tokyo the 19th

// ---- 1. Names ----
foreach (['taskmind-backup-2026-12-18.zip', 'taskmind-backup-2024-02-29.zip'] as $ok) { check(B\valid_name($ok), "$ok is a backup name"); }
foreach (['taskmind-backup-2026-12-18.zip/', '../taskmind-backup-2026-12-18.zip', 'taskmind-backup-2026-12-18.zip.tmp', 'TASKMIND-BACKUP-2026-12-18.ZIP',
          'taskmind-backup-2026-02-30.zip', 'taskmind-backup-2025-02-29.zip', 'taskmind-backup-2026-13-01.zip', 'taskmind-backup-26-12-18.zip',
          "taskmind-backup-2026-12-18.zip\n", "taskmind-backup-2026-12-18.zip\0", 'latest', '', 'token.sha256', '/etc/passwd'] as $bad) {
    check(!B\valid_name($bad), 'not a backup name: ' . json_encode($bad));
}
$tz = date_default_timezone_get(); date_default_timezone_set('Asia/Tokyo');
check(B\name_for(BK_NOW) === 'taskmind-backup-2026-12-18.zip' && B\iso(BK_NOW) === '2026-12-18T23:30:00Z', 'the name and times are UTC whatever the zone');
date_default_timezone_set($tz);

// ---- 2. What a backup holds ----
$data = bk_data(); $out = bk_out();
$web = harness_dir();
$r = B\make($data, $out, BK_NOW, '2.1.0', false, B\KEEP, [$web]);
check($r['status'] === 'made' && $r['name'] === 'taskmind-backup-2026-12-18.zip' && $r['pruned'] === [], 'the first run makes today\'s backup');
$file = $out . '/' . $r['name'];
$zip = (string)file_get_contents($file);
check($r['bytes'] === strlen($zip) && $r['sha256'] === hash('sha256', $zip), 'the result names its size and sha256');
check(harness_mode_is($file, 0640), 'the backup is 0640 (the web user and the group web, nobody else)');
check(filemtime($file) === BK_NOW, 'its modification time is its creation time');
$expected = ['.key', 'attempts.enc', 'login-caps.json', 'workspace.enc', 'workspace.version'];
if (($entries = bk_unzip($zip)) === null) { echo "skip zip read-back (this PHP has no ZipArchive)\n"; }
else {
    check(array_keys($entries) === [...$expected, 'MANIFEST.json'], 'the zip holds the data files (the key with the store) and MANIFEST.json, no locks, temp files or folders: ' . implode(',', array_keys($entries)));
    foreach ($expected as $n) { check($entries[$n] === file_get_contents("$data/$n"), "$n is byte for byte the data directory's"); }
    $m = json_decode($entries['MANIFEST.json'], true, 8, JSON_THROW_ON_ERROR);
    check(array_keys($m) === ['version', 'created', 'app_version', 'files'] && $m['version'] === 1 && $m['created'] === '2026-12-18T23:30:00Z' && $m['app_version'] === '2.1.0', 'the manifest is the contract\'s shape');
    check(array_column($m['files'], 'name') === $expected, 'it lists every data file, sorted');
    foreach ($m['files'] as $f) {
        check(array_keys($f) === ['name', 'bytes', 'sha256'] && $f['bytes'] === strlen($entries[$f['name']]) && $f['sha256'] === hash('sha256', $entries[$f['name']]), "{$f['name']}: bytes and sha256");
    }
}
if (is_executable('/usr/bin/unzip')) {
    exec('/usr/bin/unzip -tq ' . escapeshellarg($file) . ' 2>&1', $lines, $code);
    check($code === 0, 'unzip -t finds no error: ' . implode(' ', $lines));
}

// ---- 2b. The interim board's data rides along, still encrypted, under interim/ ----
$site = bk_site(); $d2 = bk_data(); $o2 = bk_out();
$r2 = B\make($d2, $o2, BK_NOW, '2.1.0', false, B\KEEP, [$web], $site);
$z2 = (string)file_get_contents($o2 . '/' . $r2['name']);
if (($entries = bk_unzip($z2)) === null) { echo "skip zip read-back (this PHP has no ZipArchive)\n"; }
else {
    check(array_keys($entries) === [...$expected, ...BK_SITE_FILES, 'MANIFEST.json'], 'the board\'s taskmind-*.json files are under interim/, nothing else of the site\'s: ' . implode(',', array_keys($entries)));
    foreach (BK_SITE_FILES as $n) { check($entries[$n] === file_get_contents($site . '/' . substr($n, 8)), "$n is byte for byte the site's (still encrypted)"); }
    $m = json_decode($entries['MANIFEST.json'], true, 8, JSON_THROW_ON_ERROR);
    check(array_column($m['files'], 'name') === [...$expected, ...BK_SITE_FILES], 'the manifest lists them by their names in the zip');
}
if (is_executable('/usr/bin/unzip')) {
    $lines = [];
    exec('/usr/bin/unzip -tq ' . escapeshellarg($o2 . '/' . $r2['name']) . ' 2>&1', $lines, $code);
    check($code === 0, 'unzip -t finds no error in a zip with a folder: ' . implode(' ', $lines));
}
// The /TaskMind/ app's store may never have been opened in production: the board's data alone is a backup.
foreach (['no app data directory' => harness_dir() . '/never-opened', 'an empty app data directory' => harness_dir()] as $why => $appDir) {
    $o = bk_out();
    $r2 = B\make($appDir, $o, BK_NOW, '2.1.0', false, B\KEEP, [$web], $site);
    check($r2['status'] === 'made', "$why: the board's data is still backed up");
    check(($e = bk_unzip((string)file_get_contents($o . '/' . $r2['name']))) === null || array_keys($e) === [...BK_SITE_FILES, 'MANIFEST.json'], "$why: only the board's files and the manifest");
}
$noKey2 = bk_data(); unlink($noKey2 . '/.key');
fails(fn() => B\make($noKey2, bk_out(), BK_NOW, '2.1.0', false, B\KEEP, [$web], $site), 'no .key beside it');
$noBoard = harness_dir() . '/site-empty'; mkdir($noBoard);
fails(fn() => B\make(harness_dir() . '/never', bk_out(), BK_NOW, '2.1.0', false, B\KEEP, [$web], $noBoard), 'nothing to back up');
fails(fn() => B\make(bk_data(), bk_out(), BK_NOW, '2.1.0', false, B\KEEP, [$web], harness_dir() . '/no-site'), 'No site data directory');
$linkedSite = bk_site();
if (@symlink($linkedSite . '/taskmind-shared.json', $linkedSite . '/taskmind-other.json')) { fails(fn() => B\make(bk_data(), bk_out(), BK_NOW, '2.1.0', false, B\KEEP, [$web], $linkedSite), 'symlink'); }
// Each board file is copied under its own lock (the site's tm_flock takes <file>.lock exclusively), and no lock is made.
$site = bk_site(); $o2 = bk_out();
$ready = $site . '/../holding-site';
$holder = proc_open([PHP_BINARY, '-r', '$f = fopen($argv[1], "c"); flock($f, LOCK_EX); touch($argv[2]); usleep(1200000); file_put_contents($argv[3], "ENC1:written-under-lock"); flock($f, LOCK_UN);', '--', $site . '/taskmind-shared.json.lock', $ready, $site . '/taskmind-shared.json'], [], $pipes);
for ($i = 0; $i < 200 && !is_file($ready); ++$i) { usleep(20000); }
check(is_file($ready), 'the site holds the board\'s lock');
B\make(harness_dir() . '/never', $o2, BK_NOW, '2.1.0', false, B\KEEP, [$web], $site);
check(file_get_contents($site . '/taskmind-shared.json') === 'ENC1:written-under-lock', 'the backup waited for the board write in progress');   // written just before the lock goes
proc_close($holder);
check(($e = bk_unzip((string)file_get_contents($o2 . '/' . B\name_for(BK_NOW)))) === null || $e['interim/taskmind-shared.json'] === 'ENC1:written-under-lock', 'and copied what it wrote');
check(!file_exists($site . '/taskmind-me-alex.json.lock'), 'a board file without a lock file gets none from the job');

// ---- 3. The same day again; replace; refusals ----
file_put_contents($data . '/workspace.enc', 'TM1:changed');
$again = B\make($data, $out, BK_NOW + 60, '2.1.0', false, B\KEEP, [$web]);
check($again['status'] === 'kept' && file_get_contents($file) === $zip, 'a second run the same day keeps the day\'s backup');
$repl = B\make($data, $out, BK_NOW + 60, '2.1.0', true, B\KEEP, [$web]);
check($repl['status'] === 'replaced' && file_get_contents($file) !== $zip && filemtime($file) === BK_NOW + 60, '--replace makes a new one in its place');
check(($e = bk_unzip((string)file_get_contents($file))) === null || $e['workspace.enc'] === 'TM1:changed', 'with the data as it is now');
check(!array_filter(scandir($out) ?: [], fn($n) => str_ends_with($n, '.tmp')), 'no temporary file is left');

$noKey = bk_data(); unlink($noKey . '/.key');
fails(fn() => B\make($noKey, bk_out(), BK_NOW, '2.1.0', false, B\KEEP, [$web]), 'no .key beside it');
$empty = harness_dir() . '/empty'; mkdir($empty);
fails(fn() => B\make($empty, bk_out(), BK_NOW, '2.1.0', false, B\KEEP, [$web]), 'nothing to back up');
fails(fn() => B\make(harness_dir() . '/gone', bk_out(), BK_NOW, '2.1.0', false, B\KEEP, [$web]), 'nothing to back up');
$linked = bk_data();
if (@symlink($linked . '/workspace.enc', $linked . '/hosts')) { fails(fn() => B\make($linked, bk_out(), BK_NOW, '2.1.0', false, B\KEEP, [$web]), 'symlink'); }
else { echo "skip the symlink refusal (this system cannot make one)\n"; }
$inside = $web . '/TaskMind-backups'; mkdir($inside);
fails(fn() => B\make(bk_data(), $inside, BK_NOW, '2.1.0', false, B\KEEP, [$web]), 'inside the web root');
fails(fn() => B\make(bk_data(), $web, BK_NOW, '2.1.0', false, B\KEEP, [$web]), 'inside the web root');
$deeper = $inside . '/nightly'; mkdir($deeper);
fails(fn() => B\make(bk_data(), $deeper, BK_NOW, '2.1.0', false, B\KEEP, [$web]), 'inside the web root');
$beside = $web . '-backups'; mkdir($beside);   // shares the web root's name as a prefix, but is outside it
check(B\make(bk_data(), $beside, BK_NOW, '2.1.0', false, B\KEEP, [$web])['status'] === 'made', 'a directory beside the web root is not inside it');
harness_remove($beside);
fails(fn() => B\make(bk_data(), harness_dir() . '/missing', BK_NOW, '2.1.0', false, B\KEEP, [$web]), 'No backup directory');
check(glob($inside . '/*') === [$deeper] && !glob($deeper . '/*') && !glob($noKey . '/../backup/*.zip'), 'a refused run writes nothing');
if (function_exists('posix_geteuid') && posix_geteuid() !== 0) {
    $locked = bk_data(); chmod($locked . '/.key', 0000);
    fails(fn() => B\make($locked, bk_out(), BK_NOW, '2.1.0', false, B\KEEP, [$web]), 'run the job as the web user');
    chmod($locked . '/.key', 0600);
}

// ---- 4. The newest 30 are kept ----
$data = bk_data(); $out = bk_out();
foreach (['notes.txt', 'taskmind-backup-2026-13-01.zip', 'taskmind-backup-2026-12-01.zip.tmp', B\TOKEN_FILE] as $other) { file_put_contents("$out/$other", 'x'); }
$day = 86400;
for ($i = 0; $i < 35; ++$i) { $last = B\make($data, $out, BK_NOW + $i * $day, '2.1.0', false, B\KEEP, [$web]); }
$names = B\names($out);
check(count($names) === 30, 'thirty are kept, not ' . count($names));
check($names[0] === B\name_for(BK_NOW + 34 * $day) && end($names) === B\name_for(BK_NOW + 5 * $day), 'the newest thirty, newest first');
check($last['pruned'] === [B\name_for(BK_NOW + 4 * $day)], 'each run removes what falls off the end');
foreach (['notes.txt', 'taskmind-backup-2026-13-01.zip', 'taskmind-backup-2026-12-01.zip.tmp', B\TOKEN_FILE] as $other) { check(is_file("$out/$other"), "$other is left alone"); }
$behind = B\make($data, $out, BK_NOW - 10 * $day, '2.1.0', false, B\KEEP, [$web]);
check($behind['status'] === 'made' && is_file($out . '/' . $behind['name']) && $behind['pruned'] === [], 'a run whose clock is behind never removes the backup it just made');
$fewer = B\make($data, $out, BK_NOW + 35 * $day, '2.1.0', false, 3, [$web]);
check(count(B\names($out)) === 3 && count($fewer['pruned']) === 29, 'keep is a parameter');
fails(fn() => B\make($data, $out, BK_NOW, '2.1.0', false, 0, [$web]), 'at least one');

// ---- 5. The copy is taken under the workspace's lock (shared), and never creates the lock ----
$data = bk_data(); $out = bk_out();
$ready = $data . '/../holding';
$holder = proc_open([PHP_BINARY, '-r', '$f = fopen($argv[1], "c"); flock($f, LOCK_EX); touch($argv[2]); usleep(1200000); file_put_contents($argv[3], "TM1:written-under-lock"); flock($f, LOCK_UN);', '--', $data . '/.workspace.lock', $ready, $data . '/workspace.enc'], [], $pipes);
for ($i = 0; $i < 200 && !is_file($ready); ++$i) { usleep(20000); }
check(is_file($ready), 'the writer holds the lock');
B\make($data, $out, BK_NOW, '2.1.0', false, B\KEEP, [$web]);
check(file_get_contents($data . '/workspace.enc') === 'TM1:written-under-lock', 'the backup waited for the write in progress');
proc_close($holder);
check(($e = bk_unzip((string)file_get_contents($out . '/' . B\name_for(BK_NOW)))) === null || $e['workspace.enc'] === 'TM1:written-under-lock', 'and copied what it wrote');
$noLock = bk_data(); unlink($noLock . '/.workspace.lock');
B\make($noLock, bk_out(), BK_NOW, '2.1.0', false, B\KEEP, [$web]);
check(!file_exists($noLock . '/.workspace.lock'), 'a data directory without a lock file gets none from the job');

// ---- 6. The token: only its hash is kept ----
$out = bk_out();
check(B\stored_hash($out) === null, 'no token file: no hash');
$token = B\mint($out);
check(preg_match('/^[0-9a-f]{64}$/D', $token) === 1, 'a token is 256 random bits as 64 hex');
check(B\stored_hash($out) === hash('sha256', $token) && file_get_contents($out . '/' . B\TOKEN_FILE) === hash('sha256', $token) . "\n", 'only its sha256 is stored');
check(harness_mode_is($out . '/' . B\TOKEN_FILE, 0640), 'token.sha256 is 0640 (the web user reads it through the group)');
foreach (bk_files_in($out) as $n => $bytes) { check(!str_contains($bytes, $token), "the token is in no file ($n)"); }
check(B\mint($out) !== $token, 'a new token each time');
check(B\token_ok('abc', hash('sha256', 'abc')) && !B\token_ok('abd', hash('sha256', 'abc')) && !B\token_ok(null, hash('sha256', '')) && !B\token_ok('', null) && !B\token_ok('abc', null), 'the compare');
file_put_contents($out . '/' . B\TOKEN_FILE, strtoupper(hash('sha256', 'abc')));
check(B\stored_hash($out) === null, 'a token file that is not exactly a lowercase sha256 admits nothing');
file_put_contents($out . '/' . B\TOKEN_FILE, hash('sha256', 'abc') . "\nextra");
check(B\stored_hash($out) === null, 'nor one with anything after it');
$src = (string)file_get_contents(BK_LIB . '/backup.php');
check(str_contains($src, "return hash_equals(\$storedHash, hash('sha256', \$presented));"), 'the compare is hash_equals over the hashes (constant time)');

// ---- 7. Where a token is read from ----
$h = 'Bearer abc';
check(B\presented_token(['HTTP_AUTHORIZATION' => 'Bearer abc']) === 'abc' && B\presented_token(['HTTP_AUTHORIZATION' => 'bearer abc']) === 'abc', 'Authorization: Bearer (the scheme in any case)');
check(B\presented_token(['REDIRECT_HTTP_AUTHORIZATION' => $h]) === 'abc', 'Apache\'s REDIRECT_HTTP_AUTHORIZATION');
check(B\presented_token(['HTTP_X_TASKMIND_BACKUP_TOKEN' => 'abc']) === 'abc', 'X-TaskMind-Backup-Token, where the host drops Authorization');
check(B\presented_token(['HTTP_AUTHORIZATION' => 'Bearer abc', 'HTTP_X_TASKMIND_BACKUP_TOKEN' => 'zzz']) === 'abc', 'Authorization wins when both are sent');
foreach ([[], ['HTTP_AUTHORIZATION' => 'Basic YTpi'], ['HTTP_AUTHORIZATION' => 'Bearer'], ['HTTP_AUTHORIZATION' => 'Bearer a b'], ['HTTP_COOKIE' => 'MSSESS=abc'],
          ['QUERY_STRING' => 'token=abc'], ['HTTP_X_TASKMIND_BACKUP_TOKEN' => ''], ['HTTP_X_TASKMIND_BACKUP_TOKEN' => str_repeat('a', 513)]] as $server) {
    check(B\presented_token($server) === null, 'no token in ' . json_encode($server));
}

// ---- 8. The door ----
$out = bk_out(); $data = bk_data();
$token = B\mint($out);
$t0 = 1797552000;   // a rate window starts here
$ask = function (array $query, array $server = [], int $now = 0) use ($out, $t0) {
    return B\answer($server + ['REQUEST_METHOD' => 'GET', 'REMOTE_ADDR' => '203.0.113.5'], $query, $out, $now ?: $t0 + 10);
};
$auth = ['HTTP_AUTHORIZATION' => "Bearer $token"];
$none = $ask(['list' => '1']);
check($none['status'] === 401 && $none['body'] === '' && $none['stream'] === null && $none['headers']['WWW-Authenticate'] === 'Bearer' && $none['headers']['Content-Length'] === '0', 'no token: 401, an empty body');
check(!array_diff_key($none['headers'], array_flip(['Cache-Control', 'X-Content-Type-Options', 'X-Robots-Tag', 'Referrer-Policy', 'Content-Length', 'WWW-Authenticate'])), 'and no header that says why');
foreach (['a wrong token' => ['HTTP_AUTHORIZATION' => 'Bearer ' . str_repeat('0', 64)], 'the site session cookie' => ['HTTP_COOKIE' => 'MSSESS=' . $token . '; PHPSESSID=x'],
          'the token in the query' => ['QUERY_STRING' => "token=$token"], 'the token as Basic' => ['HTTP_AUTHORIZATION' => 'Basic ' . base64_encode("x:$token")],
          'the hash itself' => ['HTTP_AUTHORIZATION' => 'Bearer ' . hash('sha256', $token)]] as $why => $server) {
    $a = $ask(['list' => '1', 'token' => $token], $server, $t0 + 100);
    check($a['status'] === 401 && $a['body'] === '', "$why: 401");
}
$list = $ask(['list' => '1'], $auth, $t0 + 200);
check($list['status'] === 200 && $list['headers']['Content-Type'] === 'application/json; charset=utf-8' && json_decode($list['body'], true) === ['backups' => []], 'no backups yet: an empty list');
check($ask(['name' => 'latest'], $auth, $t0 + 200)['status'] === 404, 'and no latest');
foreach ([0, 1, 2] as $i) { B\make($data, $out, BK_NOW + $i * 86400, '2.1.0', false, B\KEEP, [$web]); }
file_put_contents($out . '/taskmind-backup-2026-02-30.zip', 'not a date');
$list = $ask(['list' => '1'], $auth, $t0 + 300);
$body = json_decode($list['body'], true, 8, JSON_THROW_ON_ERROR);
check($list['headers']['Content-Length'] === (string)strlen($list['body']), 'the list has its Content-Length');
check(array_column($body['backups'], 'name') === ['taskmind-backup-2026-12-20.zip', 'taskmind-backup-2026-12-19.zip', 'taskmind-backup-2026-12-18.zip'], 'the list is the backups, newest first, nothing else');
foreach ($body['backups'] as $b) {
    $bytes = (string)file_get_contents($out . '/' . $b['name']);
    check(array_keys($b) === ['name', 'bytes', 'sha256', 'created'] && $b['bytes'] === strlen($bytes) && $b['sha256'] === hash('sha256', $bytes), "{$b['name']}: name, bytes, sha256, created");
}
check($body['backups'][2]['created'] === '2026-12-18T23:30:00Z', 'created is the backup\'s creation time, ISO-8601 UTC');
$get = $ask(['name' => 'taskmind-backup-2026-12-19.zip'], $auth, $t0 + 400);
$bytes = (string)file_get_contents($out . '/taskmind-backup-2026-12-19.zip');
check($get['status'] === 200 && $get['headers']['Content-Type'] === 'application/zip' && $get['headers']['Content-Length'] === (string)strlen($bytes)
    && $get['headers']['X-Backup-Sha256'] === hash('sha256', $bytes) && $get['headers']['Content-Disposition'] === 'attachment; filename="taskmind-backup-2026-12-19.zip"', 'a named backup: zip, Content-Length, X-Backup-Sha256');
check(stream_get_contents($get['stream']) === $bytes, 'and its bytes');
fclose($get['stream']);
$latest = $ask(['name' => 'latest'], $auth, $t0 + 400);
check($latest['status'] === 200 && $latest['headers']['X-Backup-Sha256'] === hash_file('sha256', $out . '/taskmind-backup-2026-12-20.zip') && str_contains($latest['headers']['Content-Disposition'], '2026-12-20'), 'latest is the newest');
fclose($latest['stream']);
// Replacing a file another handle holds open is POSIX rename semantics (the host); Windows refuses the rename itself.
if (PHP_OS_FAMILY === 'Windows') { echo "skip replacing a backup while it is being sent (Windows cannot rename over an open file)\n"; }
else {
    $held = $ask(['name' => 'latest'], $auth, $t0 + 400);
    B\make($data, $out, BK_NOW + 2 * 86400 + 60, '2.1.0', true, B\KEEP, [$web]);
    check(hash('sha256', (string)stream_get_contents($held['stream'])) === $held['headers']['X-Backup-Sha256'], 'a backup replaced while it is being sent: the bytes sent match the hash sent');
    fclose($held['stream']);
}
foreach (['../taskmind-backup-2026-12-19.zip', 'taskmind-backup-2026-12-19.zip/', '/etc/passwd', 'TASKMIND-BACKUP-2026-12-19.ZIP', 'taskmind-backup-2026-02-30.zip',
          "taskmind-backup-2026-12-19.zip\0", 'taskmind-backup-2026-12-21.zip', 'token.sha256', '.ratelimit.json', 'last-run.json', 'LATEST', ''] as $bad) {
    check($ask(['name' => $bad], $auth, $t0 + 500)['status'] === 404, 'refused name ' . json_encode($bad));
}
foreach ([[], ['list' => '0'], ['list' => '1', 'name' => 'latest'], ['name' => ['latest']], ['list' => ['1']], ['name' => 'latest', 'x' => '1']] as $q) {
    check($ask($q, $auth, $t0 + 500)['status'] === 400, 'a malformed query: ' . json_encode($q));
}
foreach (['POST', 'PUT', 'DELETE', 'OPTIONS'] as $m) {
    $a = $ask(['list' => '1'], $auth + ['REQUEST_METHOD' => $m], $t0 + 500);
    check($a['status'] === 405 && $a['headers']['Allow'] === 'GET, HEAD', "$m: 405 (read-only)");
    check($ask(['list' => '1'], ['REQUEST_METHOD' => $m], $t0 + 500)['status'] === 401, "$m without a token: 401 first");
}
check(B\answer(['REQUEST_METHOD' => 'GET', 'REMOTE_ADDR' => '203.0.113.5'] + $auth, ['list' => '1'], harness_dir() . '/nowhere', $t0)['status'] === 503, 'a backup directory that is not there: 503, nothing said');

// ---- 9. The rate limit: the token's own allowance, and one pool for every refused request ----
// NFSN lets a client choose REMOTE_ADDR (X-Forwarded-For), so nothing is keyed on the address: a stranger, from any number of
// addresses, uses up only the refused pool and can never lock out the PC that holds the token.
$out = bk_out(); $token = B\mint($out); $auth = ['HTTP_AUTHORIZATION' => "Bearer $token"];
$from = fn(string $ip, array $server = []) => $server + ['REQUEST_METHOD' => 'GET', 'REMOTE_ADDR' => $ip];
$ip = fn(int $i) => '10.' . ($i >> 16 & 255) . '.' . ($i >> 8 & 255) . '.' . ($i & 255);
$refused = 0;
for ($i = 1; $i <= B\RATE_REFUSED; ++$i) {
    $a = B\answer($from($ip($i), $i % 2 ? [] : ['HTTP_AUTHORIZATION' => "Bearer guess$i"]), ['list' => '1'], $out, $t0 + 1);
    if ($a['status'] === 401) { ++$refused; }
}
check($refused === B\RATE_REFUSED, 'every refused request up to the pool is a plain 401, not ' . $refused);
$over = B\answer($from('192.0.2.1', ['HTTP_AUTHORIZATION' => 'Bearer guess']), ['list' => '1'], $out, $t0 + 2);
check($over['status'] === 429 && $over['body'] === '' && $over['headers']['Retry-After'] === (string)(B\RATE_WINDOW - 2), 'past the pool a request without the token is a 429 until the window ends');
check(B\answer($from('192.0.2.2'), ['list' => '1'], $out, $t0 + 2)['status'] === 429, 'from any address');
check(B\answer($from($ip(1), $auth), ['list' => '1'], $out, $t0 + 3)['status'] === 200, 'the right token still gets in, even from an address that sent refused requests');
check(B\answer($from('192.0.2.1', ['HTTP_AUTHORIZATION' => 'Bearer guess']), ['list' => '1'], $out, $t0 + B\RATE_WINDOW)['status'] === 401, 'the next window starts the pool again');
check(filesize($out . '/' . B\RATE_FILE) < 200, 'the ledger stays a few bytes however many addresses ask (' . filesize($out . '/' . B\RATE_FILE) . ')');
$w = $t0 + 2 * B\RATE_WINDOW;
for ($i = 1; $i <= B\RATE_REQUESTS; ++$i) { $a = B\answer($from($ip($i), $auth), ['list' => '1'], $out, $w); }
check($a['status'] === 200, 'sixty requests with the token a window');
$a = B\answer($from('192.0.2.9', $auth), ['list' => '1'], $out, $w + 5);
check($a['status'] === 429 && $a['headers']['Retry-After'] === (string)(B\RATE_WINDOW - 5), 'then 429 with Retry-After, from any address');
check(B\answer($from('192.0.2.9', ['HTTP_AUTHORIZATION' => 'Bearer guess']), ['list' => '1'], $out, $w + 5)['status'] === 401, 'the token\'s allowance and the refused pool are apart');
check(B\answer($from('192.0.2.9', $auth), ['list' => '1'], $out, $w + B\RATE_WINDOW)['status'] === 200, 'the next window lets it in again');
$ledger = (string)file_get_contents($out . '/' . B\RATE_FILE);
check(!str_contains($ledger, '192.0.2') && !str_contains($ledger, '10.0.') && !str_contains($ledger, $token), 'the ledger keeps neither addresses nor tokens');
check(harness_mode_is($out . '/' . B\RATE_FILE, 0600), 'the ledger is private');
file_put_contents($out . '/' . B\RATE_FILE, '{"window":' . $w . ',"ok":"x","refused":[1]}');
check(B\answer($from('192.0.2.9', $auth), ['list' => '1'], $out, $w + 1)['status'] === 200, 'a damaged ledger starts the window again');

// ---- 10. Never the site's session, never logged, never part of the web app ----
$pub = (string)file_get_contents(BK_PUBLIC . '/TaskMind/backup.php');
foreach (['bootstrap.php', 'auth.php', 'session_', '$_COOKIE', 'error_log'] as $word) { check(!str_contains($pub, $word), "public backup.php does not use $word"); }
foreach (['$_COOKIE', 'session_', 'error_log', 'syslog', 'HTTP_COOKIE', 'setcookie'] as $word) { check(!str_contains($src, $word), "lib/backup.php does not use $word"); }
foreach (['index.php', 'api.php'] as $entry) { check(!str_contains((string)file_get_contents(BK_PUBLIC . "/TaskMind/$entry"), 'backup'), "$entry knows nothing of the backup door"); }
foreach (new RecursiveIteratorIterator(new RecursiveDirectoryIterator(__DIR__ . '/../../../apps/app/src', FilesystemIterator::SKIP_DOTS)) as $f) {
    check(!str_contains((string)file_get_contents((string)$f), 'backup.php'), "the app does not call the backup door ($f)");
}

// ---- 11. The real backup.php under PHP's built-in server ----
$out = bk_out(); $data = bk_data(); $token = B\mint($out);
B\make($data, $out, BK_NOW, '2.1.0', false, B\KEEP, [$web]);
$logDir = harness_dir();
$socket = stream_socket_server('tcp://127.0.0.1:0');
$port = (int)explode(':', (string)stream_socket_get_name($socket, false))[1];
fclose($socket);
$server = proc_open([PHP_BINARY, ...harness_php_flags(), '-d', 'error_log=' . $logDir . '/errors.log', '-S', "127.0.0.1:$port", '-t', BK_PUBLIC],
    [0 => ['file', BK_NULL, 'r'], 1 => ['file', $logDir . '/server.log', 'w'], 2 => ['file', $logDir . '/server.log', 'a']], $pipes, null,
    ['TASKMIND_LIB_DIR' => realpath(BK_LIB), 'TASKMIND_BACKUP_DIR' => $out] + getenv());
try {
    for ($i = 0; $i < 200 && !($c = @fsockopen('127.0.0.1', $port, $errno, $errstr, 0.2)); ++$i) { usleep(25000); }
    check(isset($c) && $c !== false, 'the server came up'); fclose($c);
    $http = function (string $query, array $headers = [], string $method = 'GET') use ($port): array {
        $ctx = stream_context_create(['http' => ['method' => $method, 'header' => implode("\r\n", $headers), 'ignore_errors' => true, 'follow_location' => 0, 'timeout' => 30]]);
        $body = @file_get_contents("http://127.0.0.1:$port/TaskMind/backup.php$query", false, $ctx);
        $lines = function_exists('http_get_last_response_headers') ? (http_get_last_response_headers() ?? []) : ($http_response_header ?? []);
        check($body !== false && $lines !== [], "GET $query answered");
        preg_match('#^HTTP/\S+ (\d{3})#', (string)$lines[0], $m);
        $hs = [];
        foreach (array_slice($lines, 1) as $l) { if (str_contains($l, ':')) { [$k, $v] = array_map('trim', explode(':', $l, 2)); $hs[strtolower($k)] = $v; } }
        return ['status' => (int)$m[1], 'headers' => $hs, 'body' => (string)$body];
    };
    $r = $http('?list=1');
    check($r['status'] === 401 && $r['body'] === '' && !isset($r['headers']['set-cookie']), 'over HTTP: no token, 401, empty, no cookie');
    check($http('?list=1', ['Cookie: MSSESS=whatever; PHPSESSID=x'])['status'] === 401, 'over HTTP: a session cookie is not a token');
    $r = $http('?list=1', ["Authorization: Bearer $token"]);
    check($r['status'] === 200 && json_decode($r['body'], true)['backups'][0]['name'] === 'taskmind-backup-2026-12-18.zip' && !isset($r['headers']['set-cookie']), 'over HTTP: the list');
    check($http('?list=1', ["X-TaskMind-Backup-Token: $token"])['status'] === 200, 'over HTTP: the token by X-TaskMind-Backup-Token');
    foreach (['?name=latest', '?name=taskmind-backup-2026-12-18.zip'] as $q) {
        $r = $http($q, ["Authorization: Bearer $token"]);
        check($r['status'] === 200 && $r['headers']['content-type'] === 'application/zip' && (int)$r['headers']['content-length'] === strlen($r['body'])
            && $r['headers']['x-backup-sha256'] === hash('sha256', $r['body']) && $r['body'] === file_get_contents($out . '/taskmind-backup-2026-12-18.zip'), "over HTTP: $q, with its Content-Length and X-Backup-Sha256");
    }
    check(($e = bk_unzip($r['body'])) === null || $e['.key'] === file_get_contents($data . '/.key'), 'what arrives restores the key with the store');
    check($http('?name=..%2Ftoken.sha256', ["Authorization: Bearer $token"])['status'] === 404, 'over HTTP: a path is refused');
    check($http('?list=1', ["Authorization: Bearer $token"], 'POST')['status'] === 405, 'over HTTP: a POST is refused');
    $h = $http('?name=latest', ["Authorization: Bearer $token"], 'HEAD');
    check($h['status'] === 200 && $h['body'] === '' && $h['headers']['x-backup-sha256'] === hash_file('sha256', $out . '/taskmind-backup-2026-12-18.zip'), 'over HTTP: HEAD names the hash and sends nothing');
} finally {
    proc_terminate($server); proc_close($server);
}
$logs = (string)@file_get_contents($logDir . '/server.log') . (string)@file_get_contents($logDir . '/errors.log');
check(!str_contains($logs, $token), 'the token is in no log');
check(!preg_match('~(?:Warning|Notice|Deprecated|Fatal error)~', $logs), 'the door ran without a PHP diagnostic: ' . substr($logs, 0, 300));
$missing = proc_open([PHP_BINARY, ...harness_php_flags(), '-r', 'putenv("TASKMIND_LIB_DIR=" . $argv[1]); $_SERVER["HTTP_HOST"] = "seancheren.com"; register_shutdown_function(fn() => print(http_response_code())); require $argv[2];', '--', harness_dir(), realpath(BK_PUBLIC . '/TaskMind/backup.php')], [1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $p);
check(stream_get_contents($p[1]) === '503' && stream_get_contents($p[2]) === '', 'no lib: a bare 503');
proc_close($missing);

// ---- 12. The job on the command line ----
$data = bk_data(); $out = bk_out(); $site = bk_site();
[$code, $stdout, $stderr] = bk_cli('backup-job.php', ["--data=$data", "--out=$out", "--site-data=$site"]);
$today = B\name_for(time());
check($code === 0 && $stdout === '' && $stderr === '', "a scheduled run is silent on success: $code $stdout $stderr");
check(is_file("$out/$today"), 'and made today\'s backup');
check(($e = bk_unzip((string)file_get_contents("$out/$today"))) === null || preg_match('/^\d+\.\d+\.\d+$/D', json_decode($e['MANIFEST.json'], true)['app_version']) === 1, 'naming the app version');
check($e === null || isset($e['interim/taskmind-shared.json'], $e['workspace.enc']), '--site-data adds the board\'s files');
$run = json_decode((string)file_get_contents("$out/" . B\LAST_RUN_FILE), true);
check($run['result'] === 'ok' && str_contains($run['detail'], "made $today"), 'last-run.json says what the run did');
[$code, $stdout] = bk_cli('backup-job.php', ["--data=$data", "--out=$out", "--site-data=$site", '--verbose']);
check($code === 0 && str_starts_with($stdout, "kept $today"), '--verbose says what was done: ' . $stdout);
$before = file_get_contents("$out/$today");
file_put_contents($data . '/workspace.enc', 'TM1:on-demand'); touch("$out/" . B\RUN_NOW_FILE);
[$code] = bk_cli('backup-job.php', ["--data=$data", "--out=$out", "--site-data=$site"]);
check($code === 0 && !file_exists("$out/" . B\RUN_NOW_FILE) && file_get_contents("$out/$today") !== $before, 'backup-now makes a fresh one and is taken away');
[$code, , $stderr] = bk_cli('backup-job.php', ["--data=$data", "--out=$out", "--site-data=$site", '--replace', '--verbose']);
check($code === 0, '--replace runs: ' . $stderr);
unlink($data . '/.key');
[$code, $stdout, $stderr] = bk_cli('backup-job.php', ["--data=$data", "--out=$out", "--site-data=$site", '--replace']);
check($code === 1 && $stdout === '' && str_starts_with($stderr, 'TaskMind backup failed: ') && str_contains($stderr, '.key'), 'a failure is one line on stderr and exit 1 (the host mails it)');
check(json_decode((string)file_get_contents("$out/" . B\LAST_RUN_FILE), true)['result'] === 'failed', 'and last-run.json records it');
check(B\names($out) === [$today], 'a failed run keeps the last good backup');
// An hourly task mails any output: a failure that goes on is mailed once a day, not every hour.
[$code, $stdout, $stderr] = bk_cli('backup-job.php', ["--data=$data", "--out=$out", "--site-data=$site", '--replace']);
check($code === 1 && $stdout === '' && $stderr === '', 'the same failure again the same day: exit 1 and silent (no second mail): ' . $stderr);
check(json_decode((string)file_get_contents("$out/" . B\LAST_RUN_FILE), true)['result'] === 'failed', 'last-run.json still records it');
$run = json_decode((string)file_get_contents("$out/" . B\LAST_RUN_FILE), true);
file_put_contents("$out/" . B\LAST_RUN_FILE, json_encode(['at' => B\iso(time() - 86400)] + $run));
[$code, , $stderr] = bk_cli('backup-job.php', ["--data=$data", "--out=$out", "--site-data=$site", '--replace']);
check($code === 1 && str_starts_with($stderr, 'TaskMind backup failed: '), 'the next day it is mailed again');
[$code, , $stderr] = bk_cli('backup-job.php', ['--data=' . bk_data(), "--out=$out", '--site-data=' . harness_dir() . '/gone', '--replace']);
check($code === 1 && str_contains($stderr, 'No site data directory'), 'a different failure is mailed at once');
file_put_contents($data . '/.key', random_bytes(32));
[$code, , $stderr] = bk_cli('backup-job.php', ["--data=$data", "--out=$out", "--site-data=$site", '--replace']);
check($code === 0 && $stderr === '' && json_decode((string)file_get_contents("$out/" . B\LAST_RUN_FILE), true)['result'] === 'ok', 'a good run after them is silent and recorded');
unlink($data . '/.key');
[$code, , $stderr] = bk_cli('backup-job.php', ["--data=$data", "--out=$out", "--site-data=$site", '--replace']);
check($code === 1 && $stderr !== '', 'and a failure after a good run is mailed');
$o = bk_out();
[$code, , $stderr] = bk_cli('backup-job.php', ['--data=' . bk_data(), "--out=$o", '--site-data=none']);
check($code === 0 && (($e = bk_unzip((string)file_get_contents("$o/$today"))) === null || !preg_grep('#^interim/#', array_keys($e))), '--site-data=none leaves the board out: ' . $stderr);
if (!is_dir('/home/protected/data')) {
    [$code, , $stderr] = bk_cli('backup-job.php', ['--data=' . bk_data(), '--out=' . bk_out()]);
    check($code === 1 && str_contains($stderr, 'No site data directory at /home/protected/data'), 'by default the board\'s data is production\'s, and a missing one fails the run: ' . $stderr);
}
foreach ([['--bogus'], ['--instance=prod'], ['--keep=0'], ['--keep=x']] as $args) {
    check(bk_cli('backup-job.php', [...$args, "--data=$data", "--out=$out", "--site-data=$site"])[0] === 2, 'usage: ' . implode(' ', $args));
}

// ---- 13. The token tool ----
$out = bk_out();
[$code, $stdout] = bk_cli('backup-token.php', ['status', "--out=$out"]);
check($code === 0 && str_contains($stdout, 'No token'), 'status: none');
[$code, $stdout, $stderr] = bk_cli('backup-token.php', ['mint', "--out=$out"]);
check($code === 1 && $stdout === '' && str_contains($stderr, '--pipe') && !is_file("$out/" . B\TOKEN_FILE), 'mint will not print a token into a pipe unasked (a scheduled task would mail it)');
[$code, $stdout, $stderr] = bk_cli('backup-token.php', ['mint', "--out=$out", '--pipe']);
$first = trim($stdout);
check($code === 0 && preg_match('/^[0-9a-f]{64}\n$/D', $stdout) === 1 && !str_contains($stderr, $first), 'mint prints the token once, alone, on stdout');
check(B\stored_hash($out) === hash('sha256', $first), 'and stores its hash');
check(bk_cli('backup-token.php', ['mint', "--out=$out", '--pipe'])[0] === 1 && B\stored_hash($out) === hash('sha256', $first), 'mint never replaces a token');
[$code, $stdout] = bk_cli('backup-token.php', ['rotate', "--out=$out", '--pipe']);
$second = trim($stdout);
check($code === 0 && $second !== $first && B\token_ok($second, B\stored_hash($out)) && !B\token_ok($first, B\stored_hash($out)), 'rotate: the new one works, the old one at once does not');
check(str_contains(bk_cli('backup-token.php', ['status', "--out=$out"])[1], 'Token set'), 'status: set');
check(bk_cli('backup-token.php', ['revoke', "--out=$out"])[0] === 0 && !is_file("$out/" . B\TOKEN_FILE), 'revoke removes the hash');
check(B\answer(['REQUEST_METHOD' => 'GET', 'REMOTE_ADDR' => '1', 'HTTP_AUTHORIZATION' => "Bearer $second"], ['list' => '1'], $out, time())['status'] === 401, 'and the door refuses everyone');
check(bk_cli('backup-token.php', ['status', '--out=' . harness_dir() . '/none'])[0] === 1, 'a missing backup directory is an error');
check(bk_cli('backup-token.php', ['frobnicate'])[0] === 2 && bk_cli('backup-token.php', [])[0] === 2, 'usage');
