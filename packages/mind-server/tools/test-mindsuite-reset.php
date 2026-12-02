<?php
declare(strict_types=1);

// The shared reset-code core (packages/mind-server/lib/mindsuite-reset-core.php). Run: php packages/mind-server/tools/test-mindsuite-reset.php
// A scratch store under the system temp dir, removed at the end. Accounts are the placeholders alex, sam and keyonly.
// With the arguments `child <store root> <key> <now>` it is the second process of the lock case.

// Cheap bcrypt for the library's own hashes and its dummy verify; production keeps PHP's default cost.
define('MSA_BCRYPT_COST', 4);
require_once __DIR__ . '/../lib/mindsuite-reset-core.php';

$GLOBALS['checklog'] = '';
function check(bool $ok, string $description): void
{
    if (!$ok) {
        fwrite(STDOUT, $GLOBALS['checklog']);
        fwrite(STDERR, "FAIL - $description\n");
        exit(1);
    }
    $GLOBALS['checklog'] .= "ok - $description\n";
}

function threw(callable $fn): bool
{
    try { $fn(); return false; } catch (RuntimeException | InvalidArgumentException) { return true; }
}

function erase(string $dir): void
{
    foreach (new FilesystemIterator($dir) as $file) {
        if ($file->isDir() && !$file->isLink()) { erase($file->getPathname()); }
        else { unlink($file->getPathname()); }
    }
    rmdir($dir);
}

const URL = 'https://example.test/account/';

if (($argv[1] ?? '') === 'child') {
    // A second process: ask and finish while the parent is waiting; both locks must be free again when this ends.
    $cfg = msa_config('dev', $argv[3], $argv[2]);
    $jobs = [];
    $at = (int) $argv[4];
    msr_request($cfg, 'sam', true, static function (array $j) use (&$jobs): void { $jobs[] = $j; }, $at, URL);
    preg_match('/Code: ([A-Z0-9-]+)/', $jobs[0]['body'] ?? '', $m);
    echo msr_finish($cfg, 'sam', $m[1] ?? '', 'child-password', true, $at + 1);
    exit(0);
}

require_once __DIR__ . '/test-dir.php';
// msa_config takes a POSIX absolute store root; test-dir.php gives one on Windows too.
$root = msa_test_dir('mindsuite-reset-test-');
try {
    $key = bin2hex(random_bytes(16));
    $cfg = msa_config('dev', $key, $root);
    $now = 1_900_000_000;
    $db = ['version' => 1, 'accounts' => [], 'sessions' => [], 'passkeys' => [], 'challenges' => []];
    foreach (['alex' => 'alex@example.test', 'sam' => 'sam@example.test', 'keyonly' => 'keyonly@example.test', 'nomail' => null] as $u => $mail) {
        $db['accounts'][$u] = ['hash' => password_hash('old-password', PASSWORD_BCRYPT, ['cost' => 4]), 'created' => $now - 86400] + ($mail ? ['email' => $mail] : []);
    }
    $db['accounts']['keyonly']['password_login'] = false;
    $s1 = msa_issue_session($db, 'alex', 'web', time());
    $s2 = msa_issue_session($db, 'alex', 'phone', time(), 'calmind');
    $db['accounts']['alex']['wide'] = ['until' => time() + 3600];
    msa_store_write($cfg, $db);
    $stateFile = $cfg['data_dir'] . '/reset.json';

    $jobs = [];
    $send = static function (array $job) use (&$jobs): void { $jobs[] = $job; };
    $codeOf = static function (array $job): string {
        preg_match('/Code: ([A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4})/', $job['body'] ?? '', $m);
        return $m[1] ?? '';
    };
    $ask = static fn(string $user, int $at, bool $on = true): bool => msr_request($cfg, $user, $on, $send, $at, URL);

    // Codes.
    $seen = [];
    for ($i = 0; $i < 200; $i++) { $seen[msr_new_code()] = true; }
    check(count($seen) === 200 && preg_match('/\A[' . MSR_ALPHABET . ']{12}\z/', array_key_first($seen)) === 1, '12 characters of the alphabet, no repeats in 200');
    check(msr_clean_code(' abcd-efgh jklm ') === 'ABCDEFGHJKLM' && msr_show_code('ABCDEFGHJKLM') === 'ABCD-EFGH-JKLM', 'typed codes are cleaned and shown in fours');
    check(threw(static fn() => msr_request($cfg, 'alex', true, $send, $now, 'not a url')) && $jobs === [] && !file_exists($stateFile),
        'an account URL that is not absolute is refused before anything happens');

    // Mail off: nothing made, written or started.
    check($ask('alex', $now, false) === false && $jobs === [] && !file_exists($stateFile), 'mail off makes, writes and calls nothing');
    check(msr_finish($cfg, 'alex', 'ABCD', 'new-password', false, $now) === 'code' && !file_exists($stateFile), 'mail off finishes nothing');

    // One answer for every name, one job each.
    foreach (['alex', 'outsider', 'nomail', 'not a name!'] as $i => $name) {
        $before = is_file($stateFile) ? file_get_contents($stateFile) : null;
        check($ask($name, $now + $i * 100) === true && count($jobs) === $i + 1 && file_get_contents($stateFile) !== $before,
            "a request for '$name' answers true, writes the state and starts one job");
    }
    check($jobs[0]['kind'] === 'mail' && $jobs[0]['to'] === 'alex@example.test' && str_contains($jobs[0]['body'], URL . ' under "Recover your account"') &&
        str_contains($jobs[0]['body'], '"alex"') && $jobs[1] === ['kind' => 'none'] && $jobs[2] === ['kind' => 'none'] && $jobs[3] === ['kind' => 'none'],
        'only a real account with an address gets mail, which names the account and the /account/ page');
    $code = $codeOf($jobs[0]);
    $raw = file_get_contents($stateFile);
    check(str_starts_with($raw, 'MSR1:') && !str_contains($raw, 'alex') && !str_contains($raw, str_replace('-', '', $code)), 'the state file is encrypted');
    $state = msr_read($cfg);
    $plain = json_encode($state);
    check(!str_contains($plain, 'alex') && !str_contains($plain, 'outsider') && !str_contains($plain, str_replace('-', '', $code)) &&
        isset($state['codes'][msr_name_key($cfg, 'ALEX')]), 'and inside it names and codes are only HMACs');
    check(PHP_OS_FAMILY === 'Windows' || (fileperms($stateFile) & 0777) === 0600, 'the state file is 0600'); // Windows has no POSIX mode bits

    // Limits: the gap, 3 an hour, 6 a day per account.
    $jobs = [];
    $ask('alex', $now + 30);
    check($jobs === [['kind' => 'none']], 'a second code inside the gap is not sent');
    $ask('alex', $now + 120); $ask('alex', $now + 240); $ask('alex', $now + 360);
    check(count(array_filter($jobs, static fn($j) => $j['kind'] === 'mail')) === 2, 'three codes an hour per account');
    foreach ([3700, 3800, 3900, 7500, 7600] as $t) { $ask('alex', $now + $t); }
    check(count(array_filter($jobs, static fn($j) => $j['kind'] === 'mail')) === 5, 'six codes a day per account');
    $ask('alex', $now + 90000);
    check(end($jobs)['kind'] === 'mail', 'a day later the account may ask again');

    // Site-wide: 20 an hour.
    $site = msa_config('test', $key, $root);
    $sdb = ['version' => 1, 'accounts' => [], 'sessions' => [], 'passkeys' => [], 'challenges' => []];
    for ($i = 0; $i < 22; $i++) { $sdb['accounts']["user$i"] = ['email' => "u$i@example.test", 'hash' => password_hash('x-password', PASSWORD_BCRYPT, ['cost' => 4]), 'created' => $now - 10]; }
    msa_store_write($site, $sdb);
    $sjobs = [];
    for ($i = 0; $i < 22; $i++) { msr_request($site, "user$i", true, static function (array $j) use (&$sjobs): void { $sjobs[] = $j; }, $now + $i, URL); }
    check(count(array_filter($sjobs, static fn($j) => $j['kind'] === 'mail')) === MSR_SITE_HOUR && count($sjobs) === 22, 'twenty codes an hour for the whole instance');
    check(threw(static fn() => msr_read(['data_dir' => $cfg['data_dir']] + $site)), 'a state file from another instance does not decrypt');

    // Finish: wrong password shape, expiry, single use, the reset itself.
    $jobs = [];
    $t = $now + 200000;
    $ask('alex', $t);
    $code = $codeOf($jobs[0]);
    $bytes = file_get_contents($stateFile);
    check(msr_finish($cfg, 'alex', $code, 'short', true, $t) === 'password' && file_get_contents($stateFile) === $bytes, "'password' writes nothing");
    check(msr_finish($cfg, 'alex', $code, 'new-password', true, $t + MSR_TTL) === 'code', 'a code is dead at its expiry');
    $jobs = [];
    $t += 90000;
    $ask('alex', $t);
    $first = $codeOf($jobs[0]);
    $ask('alex', $t + 100);
    $second = $codeOf($jobs[1]);
    $genBefore = msa_account_gen(msa_store_read($cfg), 'alex');
    check(msr_finish($cfg, 'Alex', strtolower($second), 'new-password', true, $t + 200) === 'ok', 'the code resets once, typed in lower case with dashes, the name in any case');
    $after = msa_store_read($cfg);
    check(password_verify('new-password', $after['accounts']['alex']['hash']) && !isset($after['accounts']['alex']['wide']) &&
        array_filter($after['sessions'], static fn($r) => $r['user'] === 'alex') === [] && msa_account_gen($after, 'alex') === $genBefore + 1,
        'a reset sets the password, revokes every session (scoped too), raises gen and clears the lock');
    check(msr_finish($cfg, 'alex', $second, 'other-password', true, $t + 300) === 'code' && msr_finish($cfg, 'alex', $first, 'other-password', true, $t + 300) === 'code',
        'the code is single use and the other live code of the account is void');

    // Stamps: a password change, a sign-out-everywhere, a delete and recreate.
    $stale = static function (callable $change, string $what) use ($cfg, $ask, &$jobs, $codeOf, &$t): void {
        $jobs = [];
        $t += 90000;
        $ask('sam', $t);
        $code = $codeOf($jobs[0]);
        $change();
        check(msr_finish($cfg, 'sam', $code, 'stale-password', true, $t + 10) === 'code', "a code from before $what is refused");
    };
    $stale(static function () use ($cfg): void {
        $db = msa_store_read($cfg); $s = msa_issue_session($db, 'sam', 'web', time()); msa_store_write($cfg, $db);
        msa_change_password($cfg, msa_session($cfg, ['HTTP_AUTHORIZATION' => 'Bearer ' . $s['token']], []), 'old-password', 'sam-password');
    }, 'a password change');
    $stale(static function () use ($cfg): void {
        $db = msa_store_read($cfg); $s = msa_issue_session($db, 'sam', 'web', time()); msa_store_write($cfg, $db);
        msa_revoke_all($cfg, msa_session($cfg, ['HTTP_AUTHORIZATION' => 'Bearer ' . $s['token']], []));
    }, 'a sign-out-everywhere');
    $stale(static function () use ($cfg): void {
        $db = msa_store_read($cfg); $acct = $db['accounts']['sam']; unset($db['accounts']['sam']); msa_store_write($cfg, $db);
        $db = msa_store_read($cfg); $db['accounts']['sam'] = $acct; msa_store_write($cfg, $db);   // the same row back: the stamp still holds
        $db = msa_store_read($cfg); $db['accounts']['sam']['created'] = $acct['created'] + 1; msa_store_write($cfg, $db);  // recreated
    }, 'a delete and recreate of the name');
    check(password_verify('sam-password', msa_store_read($cfg)['accounts']['sam']['hash']), 'and none of those codes changed the password');

    // A passkeys-only account can reset.
    $jobs = [];
    $t += 90000;
    $ask('keyonly', $t);
    check(msr_finish($cfg, 'keyonly', $codeOf($jobs[0]), 'keyonly-password', true, $t + 5) === 'ok' &&
        msa_password_enabled(msa_store_read($cfg)['accounts']['keyonly']), 'a passkeys-only account resets and gets password sign-in back');

    // Wrong codes: 10 per name an hour, and then the right code is not checked.
    $jobs = [];
    $t += 90000;
    for ($i = 0; $i < MSR_FAILS_HOUR; $i++) { msr_finish($cfg, 'alex', 'AAAA-AAAA-AAAA', 'whatever-pw', true, $t - 3000 + $i); }
    $ask('alex', $t);
    $good = $codeOf($jobs[0]);
    check(msr_finish($cfg, 'alex', $good, 'locked-password', true, $t + 20) === 'code' && !password_verify('locked-password', msa_store_read($cfg)['accounts']['alex']['hash']),
        'after ten wrong codes in an hour the right code is not checked');
    check(msr_finish($cfg, 'alex', $good, 'later-password', true, $t + 700) === 'ok', 'a wrong code does not void a good one, and the limit ends with the hour');
    $wide = msa_config('prod', $key, $root);
    msa_store_write($wide, $db);
    for ($i = 0; $i < MSR_SITE_FAILS_HOUR; $i++) { msr_finish($wide, "name$i", 'AAAA-AAAA-AAAA', 'whatever-pw', true, $now + $i); }
    $wjobs = [];
    msr_request($wide, 'sam', true, static function (array $j) use (&$wjobs): void { $wjobs[] = $j; }, $now + 200, URL);
    check(msr_finish($wide, 'sam', $codeOf($wjobs[0]), 'wide-password', true, $now + 201) === 'code', 'after a hundred wrong codes on the instance no code is checked');

    // Fail closed.
    $jobs = [];
    $t += 90000;
    $ask('sam', $t);
    $code = $codeOf($jobs[0]);
    $saved = file_get_contents($stateFile);
    file_put_contents($stateFile, 'MSR1:damaged');
    check(threw(static fn() => $ask('sam', $t + 100)) && threw(static fn() => msr_finish($cfg, 'sam', $code, 'damage-password', true, $t + 100)) &&
        file_get_contents($stateFile) === 'MSR1:damaged', 'a damaged reset.json throws on request and finish and is kept as it was');
    check(!msr_void($cfg, 'sam', $t), 'and a void reports failure');
    file_put_contents($stateFile, $saved);
    $authFile = $cfg['data_dir'] . '/auth.json';
    $authBytes = file_get_contents($authFile);
    file_put_contents($authFile, 'MSA1:damaged');
    $threw = threw(static fn() => msr_finish($cfg, 'sam', $code, 'damage-password', true, $t + 100));
    file_put_contents($authFile, $authBytes);
    check($threw && isset(msr_read($cfg)['codes'][msr_name_key($cfg, 'sam')]), 'an unreadable store throws in finish and the code is put back');
    $saved = file_get_contents($stateFile);
    $failing = static function (array $c, array $s): void { throw new RuntimeException('disk full'); };
    check(threw(static fn() => msr_finish($cfg, 'sam', $code, 'damage-password', true, $t + 100, $failing)) && file_get_contents($stateFile) === $saved &&
        !password_verify('damage-password', msa_store_read($cfg)['accounts']['sam']['hash']), 'a state write that fails spends nothing and changes no password');
    check(msr_void($cfg, 'SAM', $t + 100) && msr_finish($cfg, 'sam', $code, 'void-password', true, $t + 101) === 'code', 'a void kills the account\'s pending codes');
    check(threw(static fn() => msr_request(msa_config('dev', $key, $root . '/missing'), 'sam', true, $send, $t, URL)), 'a store that is not there throws');

    // Two lock files, and a real second process finishes while this one holds neither.
    check(is_file($cfg['data_dir'] . '/reset.lock') && is_file($cfg['data_dir'] . '/auth.lock'), 'the reset lock is its own file beside the store lock');
    $proc = proc_open([PHP_BINARY, __FILE__, 'child', $root, $key, (string) ($t + 90000)], [1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes);
    $deadline = microtime(true) + 30;
    while (proc_get_status($proc)['running'] && microtime(true) < $deadline) { usleep(50_000); }
    $running = proc_get_status($proc)['running'];
    if ($running) { proc_terminate($proc, 9); }
    $out = stream_get_contents($pipes[1]);
    proc_close($proc);
    check(!$running && $out === 'ok', 'a second process asks and finishes without waiting on itself (no msa_lock re-entry)');
    check(password_verify('child-password', msa_store_read($cfg)['accounts']['sam']['hash']), 'and its reset went through');
    $jobs = [];
    $t += 180000;
    $ask('sam', $t);
    check(msr_finish($cfg, 'sam', $codeOf($jobs[0]), 'final-password', true, $t + 1) === 'ok', 'finish completes in this process too');
} finally {
    erase($root);
}
echo $GLOBALS['checklog'];
echo "mindsuite-reset-core: all checks passed\n";
