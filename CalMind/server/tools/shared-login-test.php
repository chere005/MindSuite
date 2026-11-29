<?php
/**
 * The CalMind API in each sign-in mode, over real HTTP (`php -S` on scratch dirs):
 *   - site lib missing        legacy, unchanged
 *   - shared sign-in off      legacy (the instance is not in mindsuite_auth_instances)
 *   - on                      the shared store only: calmind-scoped bearer tokens, same-origin cookie + CSRF
 *   - calmind held            legacy again (mindsuite_auth_hold), a malformed hold too
 *   - chef space              follows the mealmind hold instead (all four combinations)
 *   - on but unreadable       503, never legacy
 *
 *   CALMIND_SITE_LIB_TEST=<seancheren-site checkout>/lib php server/tools/shared-login-test.php
 *
 * The site's library is loaded from that directory, never copied (default: a seancheren-site checkout beside this
 * repository's). Without one only the lib-missing mode runs and the run says so (exit 0, "SKIPPED" printed): a checkout without the site cannot test it.
 * The site config is a scratch file the harness rewrites between cases (the API reads it on every request), with
 * SUITE_DATA_DIR as its data directory, so nothing here reads or writes a real site config or store.
 */

$root = dirname(__DIR__);
date_default_timezone_set('America/Chicago');
$scratch = sys_get_temp_dir() . '/calmind-shared-test-' . getmypid();
@mkdir($scratch . '/data', 0700, true);
@mkdir($scratch . '/site', 0700, true);
@mkdir($scratch . '/data-missing', 0700, true);
// The site checkout beside this repository's, when CALMIND_SITE_LIB_TEST does not name one.
$siteLib = rtrim((string) (getenv('CALMIND_SITE_LIB_TEST') ?: dirname($root, 3) . '/seancheren-site/lib'), '/');
$siteConfig = $scratch . '/site-config.php';
$servers = [];

register_shutdown_function(function () use (&$servers, $scratch) {
    foreach ($servers as $p) { if (is_resource($p)) { proc_terminate($p); proc_close($p); } }
    exec('rm -rf ' . escapeshellarg($scratch));
});

function boot(array $env): int
{
    global $root, $servers, $scratch;
    $sock = stream_socket_server('tcp://127.0.0.1:0', $e1, $e2);
    $port = (int) explode(':', stream_socket_get_name($sock, false))[1];
    fclose($sock);
    $servers[] = proc_open(
        [PHP_BINARY, '-d', 'display_errors=1', '-d', 'error_reporting=E_ALL', '-d', 'opcache.enable=0', '-d', 'opcache.enable_cli=0', '-S', '127.0.0.1:' . $port, '-t', $root . '/public'],
        [1 => ['file', '/dev/null', 'w'], 2 => ['file', $scratch . '/server-' . $port . '.log', 'w']],
        $pipes, null, array_merge(getenv(), ['CALMIND_MEETREQ_USER' => 'mrowner', 'CALMIND_DEBUG_LOG_CODES' => '1'], $env)
    );
    for ($i = 0; $i < 100; $i++) {
        $c = @fsockopen('127.0.0.1', $port, $x, $y, 0.2);
        if ($c) { fclose($c); break; }
        usleep(100000);
    }
    return $port;
}

/** POST one action; $headers are extra request headers. Returns status, decoded body, raw body and response headers. */
function call(int $port, array $body, array $headers = []): array
{
    $hdr = "Content-Type: application/json\r\n";
    foreach ($headers as $k => $v) { $hdr .= "$k: $v\r\n"; }
    $ctx = stream_context_create(['http' => ['method' => 'POST', 'header' => $hdr, 'content' => json_encode($body), 'ignore_errors' => true]]);
    $raw = (string) @file_get_contents("http://127.0.0.1:$port/api/index.php", false, $ctx);
    $status = 0;
    foreach ($http_response_header ?? [] as $h) { if (preg_match('#^HTTP/\S+ (\d{3})#', $h, $m)) { $status = (int) $m[1]; } }
    $data = json_decode($raw, true);
    if (!is_array($data)) { throw new RuntimeException("non-JSON reply ($status): " . substr($raw, 0, 300)); }
    return ['status' => $status, 'body' => $data, 'raw' => $raw, 'head' => $http_response_header ?? []];
}
function bearer(string $t): array { return ['Authorization' => "Bearer $t"]; }

$pass = 0; $fail = 0; $skipped = false;
function t(string $label, callable $fn): void
{
    global $pass, $fail;
    try { $fn(); $pass++; echo "  \033[32m✓\033[0m $label\n"; }
    catch (Throwable $e) { $fail++; echo "  \033[31m✗ $label — {$e->getMessage()}\033[0m\n"; }
}
function ok($cond, string $why): void { if (!$cond) { throw new RuntimeException($why); } }
function eq($want, $got, string $why = ''): void
{
    if ($want !== $got) { throw new RuntimeException("$why: expected " . var_export($want, true) . ', got ' . var_export($got, true)); }
}

/** The scratch site config the API reads on its next request. */
function site(array $cfg): void
{
    global $siteConfig;
    file_put_contents($siteConfig . '.tmp', '<?php return ' . var_export(['base' => 'test'] + $cfg, true) . ';');
    rename($siteConfig . '.tmp', $siteConfig);
    clearstatcache();
}
const KEY = 'calmind-shared-test-key';
const ON = ['mindsuite_auth_instances' => ['test'], 'mindsuite_auth_keys' => ['test' => KEY]];
// The API's words, pinned here so a change to them is a deliberate one (lib/app.php SUITE_RESET_OFF, RESET_CODE_BAD).
const SUITE_RESET_OFF_WORDS = 'Email reset is not available here. Ask the operator to unlock your account or to set a new password for you.';
const RESET_CODE_BAD_WORDS = "that code doesn't match or has expired. Ask for a new one";

/** The legacy store, read the way the server reads it (encrypted at rest). */
function legacy(string $dir, string $file): array
{
    return store_read(['data_dir' => $dir], $dir . '/' . $file);
}

function codes(string $dir): array
{
    preg_match_all('/code=(\d{6})/', (string) @file_get_contents($dir . '/mail.log'), $m);
    return $m[1];
}
function wait_code(string $dir, int $before): string
{
    for ($i = 0; $i < 100; $i++) { $c = codes($dir); if (count($c) > $before) { return (string) end($c); } usleep(50000); }
    return '';
}

require_once $root . '/lib/store.php';
require_once $root . '/lib/records.php';
/** Does $user have a store in $space under $data — whichever records driver the run uses (CALMIND_STORAGE). */
function has_store(string $data, string $user, string $space = ''): bool { return rs_export(['data_dir' => $data], $user, $space) !== null; }

echo "CalMind shared sign-in, mode by mode\n";

// ---------------------------------------------------------------- site lib missing
$missing = boot(['CALMIND_DATA_DIR' => $scratch . '/data-missing', 'CALMIND_SITE_LIB' => $scratch . '/no-such-lib']);
t('site lib missing: legacy sign-up, sign-in and sync, tokens in the legacy store', function () use ($missing, $scratch) {
    $s = call($missing, ['action' => 'signup', 'username' => 'Alex', 'email' => 'alex@example.invalid', 'password' => 'passw0rd']);
    eq(200, $s['status'], 'signup');
    eq('Alex', $s['body']['username'] ?? null, 'legacy keeps the spelling');
    $l = call($missing, ['action' => 'login', 'username' => 'Alex', 'password' => 'passw0rd']);
    eq(200, $l['status'], 'login');
    eq(200, call($missing, ['action' => 'whoami'], bearer($l['body']['token']))['status'], 'whoami');
    eq(200, call($missing, ['action' => 'sync', 'cursor' => 0, 'changes' => []], bearer($l['body']['token']))['status'], 'sync');
    ok(isset(legacy($scratch . '/data-missing', 'tokens.json')[hash('sha256', $l['body']['token'])]), 'the token is in tokens.json');
    $who = call($missing, ['action' => 'whoami']);
    eq(401, $who['status'], 'anonymous');
    ok(!array_key_exists('shared', $who['body']), 'a legacy 401 says nothing of shared sign-in');
});

if ($siteLib === '' || !is_file($siteLib . '/mindsuite-site-auth.php')) {
    $skipped = true;
    echo "  SKIPPED: off, on, held and unreadable modes (set CALMIND_SITE_LIB_TEST to a seancheren-site lib directory)\n";
} else {
    // Two views of the site lib, as links to its files: one WITH the shared reset core (the site's own copy, or this
    // repository's canon file while the site checkout predates it) and one WITHOUT it (an older site lib).
    $resetLib = $scratch . '/sitelib-reset';
    $oldLib = $scratch . '/sitelib-old';
    foreach ([$resetLib, $oldLib] as $dir) {
        mkdir($dir, 0700);
        foreach (glob($siteLib . '/*') ?: [] as $f) { if (basename($f) !== 'mindsuite-reset-core.php') { symlink($f, $dir . '/' . basename($f)); } }
    }
    $core = is_file($siteLib . '/mindsuite-reset-core.php') ? $siteLib . '/mindsuite-reset-core.php' : dirname($root, 2) . '/packages/mind-server/lib/mindsuite-reset-core.php';
    symlink($core, $resetLib . '/mindsuite-reset-core.php');
    $outbox = $scratch . '/reset-outbox.jsonl';
    require_once $siteLib . '/mindsuite-auth.php';
    require_once $siteLib . '/mindsuite-passkeys.php';
    require_once $resetLib . '/mindsuite-reset-core.php';
    $data = $scratch . '/data';
    site([]);
    $port = boot(['CALMIND_DATA_DIR' => $data, 'CALMIND_SITE_LIB' => $resetLib, 'CALMIND_SITE_CONFIG' => $siteConfig,
        'SUITE_DATA_DIR' => $scratch . '/site', 'SUITE_MINDSUITE_RESET_OUTBOX' => $outbox]);
    // The store the API opens on: the same instance, key and root, so the harness can plant what the importer plants.
    $acfg = msa_app_config('test', ON + ['mindsuite_store_root' => $scratch . '/site/protected'], 'calmind', '/', true);
    // An instance is switched on only over an initialised store (the importer makes it); an empty one here.
    \MindSuite\Files\ensure_directory($acfg['data_dir']);
    msa_lock($acfg, fn() => msa_store_write($acfg, ['version' => 1, 'accounts' => [], 'sessions' => [], 'passkeys' => [], 'challenges' => []]));
    $account = function (string $user, string $password) use ($acfg): void {
        msa_lock($acfg, function () use ($acfg, $user, $password) {
            $db = msa_store_read($acfg);
            $db['accounts'][$user] = ['email' => $user . '@example.invalid', 'hash' => password_hash($password, PASSWORD_BCRYPT), 'created' => time()];
            msa_store_write($acfg, $db);
        });
    };
    $plant = function (string $user, string $scope) use ($acfg): string {
        $tok = bin2hex(random_bytes(32));
        msa_lock($acfg, function () use ($acfg, $tok, $user, $scope) {
            $db = msa_store_read($acfg);
            $row = ['user' => $user, 'device' => 'planted', 'created' => time() - 86400 * 400, 'last_seen' => time(), 'csrf' => bin2hex(random_bytes(32))];
            if ($scope !== '') { $row['scope'] = $scope; }
            $db['sessions'][hash('sha256', $tok)] = $row;
            msa_store_write($acfg, $db);
        });
        return $tok;
    };
    $row = function (string $tok) use ($acfg): ?array { return msa_store_read($acfg)['sessions'][hash('sha256', $tok)] ?? null; };
    $csrfOf = function (string $tok) use ($row): string { return (string) ($row($tok)['csrf'] ?? ''); };
    $legacyTok = '';

    // ------------------------------------------------------------ off
    t('off: the site lib is there but the instance is not switched on: legacy, unchanged', function () use ($port, $data, &$legacyTok) {
        site([]);
        $s = call($port, ['action' => 'signup', 'username' => 'Sam', 'email' => 'sam@example.invalid', 'password' => 'passw0rd']);
        eq(200, $s['status'], 'signup');
        $legacyTok = (string) $s['body']['token'];
        eq('Sam', call($port, ['action' => 'whoami'], bearer($legacyTok))['body']['username'] ?? null, 'whoami');
        ok(isset(legacy($data, 'accounts.json')['Sam']), 'legacy account');
    });

    t('off: mindsuite_signup_closed closes CalMind\'s legacy sign-up too (closed before the import)', function () use ($port) {
        site(['mindsuite_signup_closed' => true]);
        $r = call($port, ['action' => 'signup', 'username' => 'max', 'email' => 'max@example.invalid', 'password' => 'passw0rd']);
        eq(403, $r['status'], 'closed');
        eq('sign-up is closed', $r['body']['error'] ?? null, 'message');
        site([]);
    });

    // ------------------------------------------------------------ on
    $alex = ''; $alexPw = 'shared-passw0rd';
    t('on: a legacy token is refused (no second door) and every 401 says shared', function () use ($port, &$legacyTok) {
        site(ON);
        $r = call($port, ['action' => 'whoami'], bearer($legacyTok));
        eq(401, $r['status'], 'legacy token');
        eq(['ok' => false, 'error' => 'bad token', 'shared' => true], $r['body'], 'reply');
        eq(['ok' => false, 'error' => 'auth required', 'shared' => true], call($port, ['action' => 'sync', 'cursor' => 0, 'changes' => []])['body'], 'anonymous');
        eq(401, call($port, ['action' => 'login', 'username' => 'Sam', 'password' => 'passw0rd'])['status'], 'a legacy-only password does not sign in');
    });

    t('on: sign-up writes the shared store (canonical name) and returns a calmind-scoped token', function () use ($port, $data, $row, &$alex, $alexPw) {
        $s = call($port, ['action' => 'signup', 'username' => 'Alex', 'email' => 'alex@example.invalid', 'password' => $alexPw]);
        eq(200, $s['status'], 'signup ' . $s['raw']);
        eq('alex', $s['body']['username'] ?? null, 'canonical name');
        $alex = (string) $s['body']['token'];
        eq(64, strlen($alex), 'token shape');
        eq('calmind', $row($alex)['scope'] ?? null, 'scoped row');
        ok(!isset(legacy($data, 'accounts.json')['alex']) && !isset(legacy($data, 'tokens.json')[hash('sha256', $alex)]), 'nothing legacy written');
        eq('alex', call($port, ['action' => 'whoami'], bearer($alex))['body']['username'] ?? null, 'whoami');
        $sync = call($port, ['action' => 'sync', 'cursor' => 0, 'changes' => [['id' => 'r1', 'type' => 'reminder', 'updated' => 5, 'payload' => ['t' => 1]]]], bearer($alex));
        eq(200, $sync['status'], 'sync');
        ok(has_store($data, 'alex'), 'records under the canonical name');
    });

    t('on: a name still held by a legacy CalMind account (any case) is never signed up to someone new', function () use ($port) {
        eq(409, call($port, ['action' => 'signup', 'username' => 'sam', 'email' => 'x@example.invalid', 'password' => 'passw0rd'])['status'], 'legacy Sam');
        eq(409, call($port, ['action' => 'signup', 'username' => 'ALEX', 'email' => 'x@example.invalid', 'password' => 'passw0rd'])['status'], 'shared alex');
    });

    t('on: sign-up closed answers 403 and creates nothing', function () use ($port, $acfg) {
        site(ON + ['mindsuite_signup_closed' => true]);
        eq(403, call($port, ['action' => 'signup', 'username' => 'val', 'email' => 'n@example.invalid', 'password' => 'passw0rd'])['status'], 'closed');
        ok(!msa_account_exists($acfg, 'val'), 'no account');
        site(ON);
    });

    t('on: login is msa_login with scope calmind; wrong password 401; unknown name the same 401', function () use ($port, $row, $alexPw) {
        $l = call($port, ['action' => 'login', 'username' => 'ALEX', 'password' => $alexPw]);
        eq(200, $l['status'], 'login');
        eq('alex', $l['body']['username'] ?? null, 'canonical');
        eq('calmind', $row((string) $l['body']['token'])['scope'] ?? null, 'scoped');
        $w = call($port, ['action' => 'login', 'username' => 'alex', 'password' => 'nope-nope']);
        $u = call($port, ['action' => 'login', 'username' => 'nobody-here', 'password' => 'nope-nope']);
        eq([401, 'wrong username or password'], [$w['status'], $w['body']['error'] ?? null], 'wrong');
        eq($w['raw'], $u['raw'], 'unknown name answers byte for byte the same');
    });

    t('on: the lock ignores a forged X-Forwarded-For: five wrong from "different" addresses lock, 429 keeps the wait label', function () use ($port, $account) {
        $account('otto', 'right-passw0rd');
        for ($i = 0; $i < 5; $i++) {
            eq(401, call($port, ['action' => 'login', 'username' => 'otto', 'password' => 'wrong-' . $i], ['X-Forwarded-For' => "203.0.113.$i"])['status'], "wrong $i");
        }
        $r = call($port, ['action' => 'login', 'username' => 'otto', 'password' => 'right-passw0rd'], ['X-Forwarded-For' => '198.51.100.7']);
        eq(429, $r['status'], 'locked whatever the header says');
        ok(preg_match('/^too many attempts — locked for \d+m$/u', (string) ($r['body']['error'] ?? '')) === 1, 'label: ' . ($r['body']['error'] ?? ''));
    });

    t('on: imported tokens: a calmind row is a bearer here; a full-account row, another app\'s row and a calmind row as a cookie are not', function () use ($port, $plant) {
        $imp = $plant('alex', 'calmind');
        eq('alex', call($port, ['action' => 'whoami'], bearer($imp))['body']['username'] ?? null, 'imported calmind token');
        eq(200, call($port, ['action' => 'sync', 'cursor' => 0, 'changes' => []], bearer($imp))['status'], 'imported token syncs');
        eq(401, call($port, ['action' => 'whoami'], bearer($plant('alex', '')))['status'], 'full-account bearer');
        eq(401, call($port, ['action' => 'whoami'], bearer($plant('alex', 'planmind')))['status'], 'another app\'s bearer');
        eq(401, call($port, ['action' => 'whoami'], ['Cookie' => 'MSSESS_TEST=' . $imp])['status'], 'calmind token as a cookie');
    });

    t('on: same-origin cookie: whoami hands its CSRF secret; every other action needs X-CSRF-Token; cross-site refused', function () use ($port, $plant, $csrfOf, $row) {
        $c = $plant('alex', '');
        $ck = ['Cookie' => 'MSSESS_TEST=' . $c];
        $who = call($port, ['action' => 'whoami'], $ck);
        eq(200, $who['status'], 'whoami');
        eq($csrfOf($c), $who['body']['csrf'] ?? null, 'csrf');
        $sync = ['action' => 'sync', 'cursor' => 0, 'changes' => []];
        eq([403, 'csrf'], [call($port, $sync, $ck)['status'], call($port, $sync, $ck)['body']['error'] ?? null], 'no header');
        eq(200, call($port, $sync, $ck + ['X-CSRF-Token' => $csrfOf($c)])['status'], 'with header');
        eq(403, call($port, $sync, $ck + ['X-CSRF-Token' => $csrfOf($c), 'Sec-Fetch-Site' => 'cross-site'])['status'], 'cross-site');
        eq(403, call($port, $sync, $ck + ['X-CSRF-Token' => $csrfOf($c), 'Origin' => 'https://evil.example'])['status'], 'foreign Origin');
        eq(403, call($port, ['action' => 'whoami'], $ck + ['Sec-Fetch-Site' => 'cross-site'])['status'], 'cross-site whoami');
        ok(!isset(call($port, ['action' => 'whoami'], bearer($plant('alex', 'calmind')))['body']['csrf']), 'a bearer is told no csrf');
        eq(403, call($port, ['action' => 'logout'], $ck)['status'], 'logout without csrf');
        $out = call($port, ['action' => 'logout'], $ck + ['X-CSRF-Token' => $csrfOf($c)]);
        eq(200, $out['status'], 'logout');
        ok($row($c) === null, 'the cookie session is gone');
        ok((bool) preg_grep('/^Set-Cookie: MSSESS_TEST=deleted|^Set-Cookie: MSSESS_TEST=;/i', $out['head']), 'the cookie is cleared');
    });

    t('on: logout revokes only that token', function () use ($port, $plant, $row) {
        $a = $plant('alex', 'calmind'); $b = $plant('alex', 'calmind');
        eq(200, call($port, ['action' => 'logout'], bearer($a))['status'], 'logout');
        eq(401, call($port, ['action' => 'whoami'], bearer($a))['status'], 'gone');
        eq(200, call($port, ['action' => 'whoami'], bearer($b))['status'], 'the other device stays');
    });

    t('on: change_password is refused for a calmind token and a cookie alike (403 shared, change it at /account/); nothing changes', function () use ($port, $plant, $csrfOf, $alexPw, &$alex) {
        eq(401, call($port, ['action' => 'change_password', 'old' => $alexPw, 'new' => 'new-passw0rd'])['status'], 'no session: 401');
        $imp = $plant('alex', 'calmind');
        $r = call($port, ['action' => 'change_password', 'old' => $alexPw, 'new' => 'new-passw0rd'], bearer($alex));
        eq([403, true], [$r['status'], $r['body']['shared'] ?? null], 'calmind token refused');
        $c = $plant('alex', '');
        $r = call($port, ['action' => 'change_password', 'old' => $alexPw, 'new' => 'new-passw0rd'], ['Cookie' => 'MSSESS_TEST=' . $c, 'X-CSRF-Token' => $csrfOf($c)]);
        eq([403, true], [$r['status'], $r['body']['shared'] ?? null], 'cookie refused');
        eq(200, call($port, ['action' => 'whoami'], bearer($alex))['status'], 'the token still works');
        eq(200, call($port, ['action' => 'whoami'], bearer($imp))['status'], 'the imported token still works');
        eq(200, call($port, ['action' => 'whoami'], ['Cookie' => 'MSSESS_TEST=' . $c])['status'], 'the browser session still works');
        eq(401, call($port, ['action' => 'login', 'username' => 'alex', 'password' => 'new-passw0rd'])['status'], 'the new password was not set');
        eq(200, call($port, ['action' => 'login', 'username' => 'alex', 'password' => $alexPw])['status'], 'the current password still signs in');
    });

    // ------------------------------------------------------------ on: the suite's one reset code (msr_*, the site's mail gate)
    $mailOn = ON + ['mail_enabled' => true];
    /** The reset jobs the API (or the harness, standing in for /account/) handed to the site's worker, in order. */
    $jobs = function () use ($outbox): array {
        return array_values(array_filter(array_map(fn($l) => json_decode($l, true), @file($outbox, FILE_IGNORE_NEW_LINES) ?: []), 'is_array'));
    };
    /** The newest mailed code for an address, as the mail shows it (ABCD-EFGH-JKLM), or ''. */
    $mailed = function (string $to) use ($jobs): string {
        $code = '';
        foreach ($jobs() as $j) {
            if (($j['kind'] ?? '') === 'mail' && ($j['to'] ?? '') === $to && preg_match('/^Code: ([A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4})$/m', (string) $j['body'], $m)) { $code = $m[1]; }
        }
        return $code;
    };
    /** /account/'s "Recover your account", in-process on the same store: the site's wrapper is msr_request with its own URL. */
    $accountDoor = function (string $user) use ($acfg, $outbox): void {
        ok(msr_request($acfg, $user, true, static function (array $job) use ($outbox): void {
            file_put_contents($outbox, json_encode($job, JSON_UNESCAPED_SLASHES) . "\n", FILE_APPEND | LOCK_EX);
        }, time(), 'https://test.seancheren.com/account/'), '/account/ request');
    };
    $resetState = $acfg['data_dir'] . '/reset.json';
    /** Forget the reset limits between cases (the state file is the canon's; the harness owns this scratch store). */
    $freshLimits = function () use ($resetState): void { @unlink($resetState); };

    t('on, site mail off: recover and reset answer "unavailable" for every name; nothing written, no job, no legacy row', function () use ($port, $data, $outbox, $resetState) {
        site(ON);
        $before = (string) @file_get_contents($outbox);
        $replies = [];
        foreach (['ALEX', 'outsider', 'not a name!'] as $u) { $replies[] = call($port, ['action' => 'recover', 'username' => $u]); }
        foreach ($replies as $r) { eq([403, true, SUITE_RESET_OFF_WORDS], [$r['status'], $r['body']['shared'] ?? null, $r['body']['error'] ?? null], 'recover'); }
        eq($replies[0]['raw'], $replies[1]['raw'], 'the same bytes for a real and a made-up name');
        $r = call($port, ['action' => 'reset', 'username' => 'alex', 'code' => 'AAAA-BBBB-CCCC', 'password' => 'reset-passw0rd']);
        eq([403, SUITE_RESET_OFF_WORDS], [$r['status'], $r['body']['error'] ?? null], 'reset');
        eq($before, (string) @file_get_contents($outbox), 'no job');
        ok(!is_file($resetState), 'no reset state');
        ok(legacy($data, 'recover.json') === [], 'no legacy recover row');
    });

    t('on: recover answers the same for a real, an unknown, an address-less and an invalid name, one job each, the code made by the canon', function () use ($port, $acfg, $data, $jobs, $mailed, $freshLimits, $mailOn) {
        site($mailOn);
        $freshLimits();
        msa_lock($acfg, function () use ($acfg) { $db = msa_store_read($acfg); $db['accounts']['noaddr'] = ['hash' => password_hash('noaddr-pw', PASSWORD_BCRYPT), 'created' => time()]; msa_store_write($acfg, $db); });
        $n = count($jobs());
        $limiters = array_map(fn($f) => (string) @file_get_contents($data . '/' . $f), ['abuse-recover.json', 'caps-recover.json']);
        $replies = [];
        foreach (['ALEX', 'outsider', 'noaddr', str_repeat('x', 300)] as $u) { $replies[] = call($port, ['action' => 'recover', 'username' => $u]); }
        foreach ($replies as $i => $r) { eq([200, $replies[0]['raw']], [$r['status'], $r['raw']], "reply $i"); }
        eq(['ok' => true], $replies[0]['body'], 'body');
        $new = array_slice($jobs(), $n);
        eq(['mail', 'none', 'none', 'none'], array_map(fn($j) => $j['kind'] ?? '', $new), 'one job per request, mail only for the real one');
        eq('alex@example.invalid', $new[0]['to'] ?? null, 'to the shared store\'s address');
        eq('Your MindSuite reset code', $new[0]['subject'] ?? null, 'the canon subject');
        ok(str_contains((string) $new[0]['body'], 'at https://test.seancheren.com/account/ under "Recover your account"'), 'the mail sends the person to this instance\'s /account/: ' . $new[0]['body']);
        ok(str_contains((string) $new[0]['body'], 'MindSuite account "alex"'), 'it names the canonical account');
        ok($mailed('alex@example.invalid') !== '', 'a 12-character code');
        ok(legacy($data, 'recover.json') === [], 'recover.json untouched in shared mode');
        eq($limiters, array_map(fn($f) => (string) @file_get_contents($data . '/' . $f), ['abuse-recover.json', 'caps-recover.json']), 'no IP, address or CalMind cap rule counted');
    });

    t('on: a wrong code and a missing one get the same 403; the 12-character code resets once (lower case, dashes), revokes every session, clears the lock', function () use ($port, $acfg, $plant, $mailed, &$alex) {
        $imp = $plant('alex', 'calmind');
        $full = $plant('alex', '');
        $code = $mailed('alex@example.invalid');
        $wrong = call($port, ['action' => 'reset', 'username' => 'alex', 'code' => 'AAAA-BBBB-CCCC', 'password' => 'reset-passw0rd']);
        $none = call($port, ['action' => 'reset', 'username' => 'outsider', 'code' => 'AAAA-BBBB-CCCC', 'password' => 'reset-passw0rd']);
        $empty = call($port, ['action' => 'reset', 'username' => 'noaddr', 'password' => 'reset-passw0rd']);
        eq([403, RESET_CODE_BAD_WORDS], [$wrong['status'], $wrong['body']['error'] ?? null], 'wrong code');
        eq($wrong['raw'], $none['raw'], 'an unknown name answers the same bytes');
        eq($wrong['raw'], $empty['raw'], 'no code at all answers the same bytes');
        eq(400, call($port, ['action' => 'reset', 'username' => 'alex', 'code' => $code, 'password' => 'short'])['status'], 'a refused password spends nothing');
        // Lock the account wide first: the reset is the way out of it.
        msa_lock($acfg, function () use ($acfg) { $db = msa_store_read($acfg); $db['accounts']['alex']['wide'] = ['until' => time() + 3600]; msa_store_write($acfg, $db); });
        $r = call($port, ['action' => 'reset', 'username' => 'Alex', 'code' => strtolower($code), 'password' => 'reset-passw0rd']);
        eq(200, $r['status'], 'reset ' . $r['raw']);
        eq('alex', $r['body']['username'] ?? null, 'canonical');
        ok(!isset(msa_store_read($acfg)['accounts']['alex']['wide']), 'the account-wide lock is cleared');
        eq(401, call($port, ['action' => 'whoami'], bearer($imp))['status'], 'imported (scoped) token revoked');
        eq(401, call($port, ['action' => 'whoami'], ['Cookie' => 'MSSESS_TEST=' . $full])['status'], 'browser session revoked');
        eq(401, call($port, ['action' => 'whoami'], bearer($alex))['status'], 'earlier token revoked');
        $alex = (string) $r['body']['token'];
        eq(200, call($port, ['action' => 'whoami'], bearer($alex))['status'], 'the reset token works');
        eq(403, call($port, ['action' => 'reset', 'username' => 'alex', 'code' => $code, 'password' => 'again-passw0rd'])['status'], 'a code works once');
        eq(200, call($port, ['action' => 'login', 'username' => 'alex', 'password' => 'reset-passw0rd'])['status'], 'the new password signs in');
    });

    t('on: one code for both doors: /account/\'s code resets through the API, the API\'s through /account/, one budget', function () use ($port, $acfg, $account, $jobs, $mailed, $accountDoor, $freshLimits) {
        $freshLimits();
        $account('dora', 'dora-first-pw');
        $accountDoor('dora');
        $r = call($port, ['action' => 'reset', 'username' => 'dora', 'code' => $mailed('dora@example.invalid'), 'password' => 'dora-second-pw']);
        eq(200, $r['status'], '/account/ code through the API ' . $r['raw']);
        $freshLimits();
        eq(200, call($port, ['action' => 'recover', 'username' => 'dora'])['status'], 'API recover');
        eq('ok', msr_finish($acfg, 'dora', $mailed('dora@example.invalid'), 'dora-third-pw', true, time()), 'API code through /account/');
        eq(200, call($port, ['action' => 'login', 'username' => 'dora', 'password' => 'dora-third-pw'])['status'], 'that password signs in');
        // The account's hourly budget (MSR_ACCOUNT_HOUR) is one for both doors: API + /account/ + API, then nothing more from either.
        $freshLimits();
        $n = count($jobs());
        $state = function (int $back) use ($acfg): void {   // step past the minimum gap between two codes
            msr_locked($acfg, time(), static function (array $s) use ($back): array {
                foreach ($s['sent'] as $k => $ts) { $s['sent'][$k] = array_map(fn($t) => $t - $back, $ts); }
                return $s;
            });
        };
        call($port, ['action' => 'recover', 'username' => 'dora']); $state(MSR_GAP + 1);
        $accountDoor('dora'); $state(MSR_GAP + 1);
        call($port, ['action' => 'recover', 'username' => 'dora']); $state(MSR_GAP + 1);
        $accountDoor('dora'); $state(MSR_GAP + 1);
        $r = call($port, ['action' => 'recover', 'username' => 'dora']);
        eq(200, $r['status'], 'a limited request answers the same');
        eq(['mail', 'mail', 'mail', 'none', 'none'], array_map(fn($j) => $j['kind'] ?? '', array_slice($jobs(), $n)), 'three sends an hour across both doors');
    });

    t('on: a code from before a password change at /account/ is refused; a passkeys-only account resets', function () use ($port, $acfg, $account, $mailed, $freshLimits) {
        $freshLimits();
        $account('pia', 'pia-first-pw');
        eq(200, call($port, ['action' => 'recover', 'username' => 'pia'])['status'], 'recover');
        $old = $mailed('pia@example.invalid');
        // /account/'s password change moves the stored hash (and so the account's reset stamp): the same write, in-process.
        msa_lock($acfg, function () use ($acfg) { $db = msa_store_read($acfg); $db['accounts']['pia']['hash'] = password_hash('pia-changed-pw', PASSWORD_BCRYPT); msa_store_write($acfg, $db); });
        eq([403, RESET_CODE_BAD_WORDS], [($r = call($port, ['action' => 'reset', 'username' => 'pia', 'code' => $old, 'password' => 'pia-hijack-pw']))['status'], $r['body']['error'] ?? null], 'stale code');
        eq(200, call($port, ['action' => 'login', 'username' => 'pia', 'password' => 'pia-changed-pw'])['status'], 'the changed password stands');
        $freshLimits();
        $account('kip', 'kip-unused-pw');
        msa_lock($acfg, function () use ($acfg) { $db = msa_store_read($acfg); $db['accounts']['kip']['password_login'] = false; msa_store_write($acfg, $db); });
        eq(200, call($port, ['action' => 'recover', 'username' => 'kip'])['status'], 'recover a passkeys-only account');
        $r = call($port, ['action' => 'reset', 'username' => 'kip', 'code' => $mailed('kip@example.invalid'), 'password' => 'kip-new-passw0rd']);
        eq(200, $r['status'], 'passkeys-only reset ' . $r['raw']);
        eq(200, call($port, ['action' => 'login', 'username' => 'kip', 'password' => 'kip-new-passw0rd'])['status'], 'and its new password signs in');
    });

    t('on: forged client addresses change nothing: the limits are the account\'s, whoever asks', function () use ($port, $account, $jobs, $freshLimits) {
        $freshLimits();
        $account('fay', 'fay-pw-123');
        $n = count($jobs());
        for ($i = 0; $i < 3; $i++) { call($port, ['action' => 'recover', 'username' => 'fay'], ['X-Forwarded-For' => "203.0.113.$i"]); }
        eq(['mail', 'none', 'none'], array_map(fn($j) => $j['kind'] ?? '', array_slice($jobs(), $n)), 'the gap holds whatever address is claimed');
    });

    t('on: the reset state is encrypted beside the store, with no name, address or code in it', function () use ($resetState, $mailed) {
        $raw = (string) file_get_contents($resetState);
        foreach (['fay', 'dora', 'alex', '@example.invalid', str_replace('-', '', $mailed('alex@example.invalid'))] as $needle) { ok(!str_contains($raw, $needle), "no $needle in reset.json"); }
        eq('0600', substr(sprintf('%o', fileperms($resetState)), -4), 'reset.json mode');
    });

    t('on: a damaged reset state fails closed (503), spends nothing and never falls back to recover.json', function () use ($port, $data, $resetState, $jobs) {
        $keep = (string) file_get_contents($resetState);
        file_put_contents($resetState, 'garbage');
        try {
            $n = count($jobs());
            eq([503, true], [($r = call($port, ['action' => 'recover', 'username' => 'fay']))['status'], $r['body']['shared'] ?? null], 'recover');
            eq(503, call($port, ['action' => 'reset', 'username' => 'fay', 'code' => 'AAAA-BBBB-CCCC', 'password' => 'fay-new-pw'])['status'], 'reset');
            eq($n, count($jobs()), 'no job');
            ok(legacy($data, 'recover.json') === [], 'no legacy row');
        } finally {
            file_put_contents($resetState, $keep);
        }
    });

    t('on: a site lib without the reset core: recover and reset "unavailable", the API stays shared, other actions work', function () use ($scratch, $oldLib, $siteConfig, $outbox, $mailOn, &$alex) {
        $old = boot(['CALMIND_DATA_DIR' => $scratch . '/data', 'CALMIND_SITE_LIB' => $oldLib, 'CALMIND_SITE_CONFIG' => $siteConfig,
            'SUITE_DATA_DIR' => $scratch . '/site', 'SUITE_MINDSUITE_RESET_OUTBOX' => $outbox]);
        site($mailOn);
        $before = (string) @file_get_contents($outbox);
        eq([403, true, SUITE_RESET_OFF_WORDS], [($r = call($old, ['action' => 'recover', 'username' => 'alex']))['status'], $r['body']['shared'] ?? null, $r['body']['error'] ?? null], 'recover');
        eq(403, call($old, ['action' => 'reset', 'username' => 'alex', 'code' => 'AAAA-BBBB-CCCC', 'password' => 'reset-passw0rd'])['status'], 'reset');
        eq($before, (string) @file_get_contents($outbox), 'no job');
        eq('alex', call($old, ['action' => 'whoami'], bearer($alex))['body']['username'] ?? null, 'still the shared door');
        eq(200, call($old, ['action' => 'login', 'username' => 'alex', 'password' => 'reset-passw0rd'])['status'], 'password sign-in still works');
    });

    t('held: calmind (and the chef space with mealmind) on hold keeps the legacy 6-digit path', function () use ($port, $data, $jobs, $mailOn) {
        site([]);
        eq(200, call($port, ['action' => 'signup', 'username' => 'Hal', 'email' => 'hal@example.invalid', 'password' => 'hal-legacy-pw'])['status'], 'legacy Hal');
        foreach ([[[], 'calmind'], [['space' => 'chef'], 'mealmind']] as [$extra, $app]) {
            site($mailOn + ['mindsuite_auth_hold' => ['test' => [$app]]]);
            $n = count($jobs());
            $before = count(codes($data));
            @unlink($data . '/abuse-recover.json');   // the legacy per-name gap would hold the second app's request back
            eq(200, call($port, ['action' => 'recover', 'username' => 'Hal'] + $extra)['status'], "$app held: legacy recover");
            $code = wait_code($data, $before);
            ok(preg_match('/^\d{6}$/', $code) === 1, "$app held: a legacy 6-digit code");
            eq($n, count($jobs()), "$app held: nothing for the shared worker");
            $r = call($port, ['action' => 'reset', 'username' => 'Hal', 'code' => $code === '000000' ? '111111' : '000000', 'password' => 'hal-legacy-pw'] + $extra);
            eq([403, RESET_CODE_BAD_WORDS], [$r['status'], $r['body']['error'] ?? null], "$app held: one message for a wrong code");
            eq(200, call($port, ['action' => 'reset', 'username' => 'Hal', 'code' => $code, 'password' => 'hal-legacy-pw'] + $extra)['status'], "$app held: the legacy code resets");
        }
        site(ON);
    });

    t('a reset code mailed for the legacy account never resets the shared one', function () use ($port, $data, $account, $mailOn) {
        site([]);                                            // off: a lowercase legacy account, so only the code's mode can tell
        eq(200, call($port, ['action' => 'signup', 'username' => 'ben', 'email' => 'ben@example.invalid', 'password' => 'ben-legacy-pw'])['status'], 'legacy ben');
        $before = count(codes($data));
        eq(200, call($port, ['action' => 'recover', 'username' => 'ben'])['status'], 'legacy recover');
        $code = wait_code($data, $before);
        ok($code !== '', 'legacy code');
        site($mailOn);
        $account('ben', 'ben-shared-pw');
        eq(403, call($port, ['action' => 'reset', 'username' => 'ben', 'code' => $code, 'password' => 'hijack-passw0rd'])['status'], 'legacy code in shared mode');
        eq(401, call($port, ['action' => 'login', 'username' => 'ben', 'password' => 'hijack-passw0rd'])['status'], 'password unchanged');
        eq(200, call($port, ['action' => 'login', 'username' => 'ben', 'password' => 'ben-shared-pw'])['status'], 'the shared password still signs in');
        site(ON);
    });

    t('a shared row an older deploy left in recover.json never resets the legacy account across a hold', function () use ($port, $data) {
        site([]);
        $cfg = ['data_dir' => $data];
        $r = store_read($cfg, $data . '/recover.json');
        $r['Hal'] = ['hash' => hash_hmac('sha256', "Hal\0" . '424242', store_key($cfg)), 'expires' => time() + 600, 'tries' => 0, 'shared' => true];
        store_write($cfg, $data . '/recover.json', $r);
        eq([403, RESET_CODE_BAD_WORDS], [($x = call($port, ['action' => 'reset', 'username' => 'Hal', 'code' => '424242', 'password' => 'hijack-pw']))['status'], $x['body']['error'] ?? null], 'refused');
        eq(200, call($port, ['action' => 'login', 'username' => 'Hal', 'password' => 'hal-legacy-pw'])['status'], 'the legacy password stands');
        site(ON);
    });

    t('on: neither a calmind token nor a browser cookie alone can enroll a shared-account passkey', function () use ($port, $plant, $csrfOf, &$alex) {
        eq([403, true], [call($port, ['action' => 'passkey_register_begin'], bearer($alex))['status'], call($port, ['action' => 'passkey_register_begin'], bearer($alex))['body']['shared'] ?? null], 'register begin');
        eq(403, call($port, ['action' => 'passkey_register_finish', 'clientDataJSON' => 'x', 'attestationObject' => 'y'], bearer($alex))['status'], 'register finish');
        $l = call($port, ['action' => 'passkey_list'], bearer($alex));
        eq([200, []], [$l['status'], $l['body']['passkeys'] ?? null], 'list');
        eq(404, call($port, ['action' => 'passkey_remove', 'id' => 'whatever'], bearer($alex))['status'], 'remove');
        $c = $plant('alex', '');
        $b = call($port, ['action' => 'passkey_register_begin'], ['Cookie' => 'MSSESS_TEST=' . $c, 'X-CSRF-Token' => $csrfOf($c)]);
        eq(403, $b['status'], 'cookie-only enrollment must use fresh verification at /account/: ' . $b['raw']);
        ok(!isset($b['body']['challenge']), 'no unverified registration challenge is issued');
    });

    t('on: a passkey sign-in hands a phone a calmind-scoped token, never a full-account one', function () use ($port, $acfg, $row) {
        $key = openssl_pkey_new(['private_key_type' => OPENSSL_KEYTYPE_EC, 'curve_name' => 'prime256v1']);
        $pem = openssl_pkey_get_details($key)['key'];
        $id = rtrim(strtr(base64_encode(random_bytes(16)), '+/', '-_'), '=');
        msa_lock($acfg, function () use ($acfg, $id, $pem) { $db = msa_store_read($acfg); $db['passkeys'][$id] = ['user' => 'alex', 'pem' => $pem, 'signCount' => 0, 'label' => 'k', 'created' => time()]; msa_store_write($acfg, $db); });
        $b64u = fn(string $s) => rtrim(strtr(base64_encode($s), '+/', '-_'), '=');
        $begin = call($port, ['action' => 'passkey_login_begin']);
        eq(200, $begin['status'], 'begin');
        $cd = json_encode(['type' => 'webauthn.get', 'challenge' => $begin['body']['challenge'], 'origin' => 'https://test.seancheren.com', 'crossOrigin' => false]);
        $ad = hash('sha256', 'test.seancheren.com', true) . chr(0x05) . pack('N', 1);
        openssl_sign($ad . hash('sha256', $cd, true), $sig, $key, OPENSSL_ALGO_SHA256);
        $f = call($port, ['action' => 'passkey_login_finish', 'id' => $id, 'clientDataJSON' => $b64u($cd), 'authenticatorData' => $b64u($ad), 'signature' => $b64u($sig)]);
        eq(200, $f['status'], 'finish ' . $f['raw']);
        $tok = (string) $f['body']['token'];
        eq('calmind', $row($tok)['scope'] ?? null, 'scoped before it left the server');
        eq('alex', call($port, ['action' => 'whoami'], bearer($tok))['body']['username'] ?? null, 'works here');
        eq(401, call($port, ['action' => 'whoami'], ['Cookie' => 'MSSESS_TEST=' . $tok])['status'], 'and not as a browser session');
        eq(401, call($port, ['action' => 'passkey_login_finish', 'id' => $id, 'clientDataJSON' => $b64u($cd), 'authenticatorData' => $b64u($ad), 'signature' => $b64u($sig)])['status'], 'replay');
    });

    t('on: delete_account is refused (no suite account is deleted from CalMind) and the account keeps working', function () use ($port, &$alex) {
        $r = call($port, ['action' => 'delete_account'], bearer($alex));
        eq([403, true], [$r['status'], $r['body']['shared'] ?? null], 'refused');
        eq(200, call($port, ['action' => 'whoami'], bearer($alex))['status'], 'still signed in');
    });

    t('on: the public request page only knows the canonical owner name', function () use ($port, $account, $data) {
        $account('mrowner', 'owner-pw-123');
        $date = date('Y-m-d', strtotime('next monday'));
        eq(200, call($port, ['action' => 'meetreq_create', 'user' => 'MROWNER', 'name' => 'A', 'email' => 'a@example.invalid', 'date' => $date, 'time' => '11:00'])['status'], 'quiet ok');
        ok(!has_store($data, 'MROWNER'), 'no record file for a spelling that is not the account');
        eq(200, call($port, ['action' => 'meetreq_create', 'user' => 'mrowner', 'name' => 'A', 'email' => 'a@example.invalid', 'date' => $date, 'time' => '11:00'])['status'], 'owner');
        ok(has_store($data, 'mrowner'), 'stored for the owner');
    });

    // ------------------------------------------------------------ held
    t('held: calmind on hold is legacy again: the legacy token works, a shared one does not', function () use ($port, &$legacyTok, &$alex) {
        site(ON + ['mindsuite_auth_hold' => ['test' => ['calmind', 'mealmind']]]);
        eq('Sam', call($port, ['action' => 'whoami'], bearer($legacyTok))['body']['username'] ?? null, 'legacy');
        $r = call($port, ['action' => 'whoami'], bearer($alex));
        eq(401, $r['status'], 'shared token');
        ok(!array_key_exists('shared', $r['body']), 'a legacy 401');
        site(ON + ['mindsuite_auth_hold' => ['test' => ['planmind']]]);
        eq(401, call($port, ['action' => 'whoami'], bearer($legacyTok))['status'], 'another app\'s hold does not hold calmind');
    });

    t('held: a malformed hold holds every app, calmind included (fails closed to legacy)', function () use ($port, &$legacyTok) {
        site(ON + ['mindsuite_auth_hold' => ['calmind']]);   // a flat list: malformed
        eq(200, call($port, ['action' => 'whoami'], bearer($legacyTok))['status'], 'legacy');
        site(ON + ['mindsuite_auth_hold' => 'calmind']);
        eq(200, call($port, ['action' => 'whoami'], bearer($legacyTok))['status'], 'legacy (string)');
    });

    // MealMind's calls name space 'chef' on every action and follow the mealmind hold; CalMind's follow the calmind hold.
    t('held: the chef space follows the mealmind hold and the calmind space the calmind hold, in all four combinations', function () use ($port, $plant, $row, $data, &$legacyTok) {
        $shared = $plant('alex', 'calmind');
        $chef = ['space' => 'chef'];
        $sync = ['cursor' => 0, 'changes' => []];
        foreach ([
            'neither held' => [['planmind'], true, true],
            'calmind held' => [['calmind'], false, true],
            'mealmind held' => [['mealmind'], true, false],
            'both held' => [['calmind', 'mealmind'], false, false],
        ] as $why => [$hold, $calShared, $chefShared]) {
            site(ON + ['mindsuite_auth_hold' => ['test' => $hold]]);
            foreach (['calmind' => [[], $calShared], 'chef' => [$chef, $chefShared]] as $space => [$extra, $isShared]) {
                foreach (['whoami' => [], 'sync' => $sync] as $action => $more) {
                    $s = call($port, ['action' => $action] + $extra + $more, bearer($shared));
                    $l = call($port, ['action' => $action] + $extra + $more, bearer($legacyTok));
                    if ($isShared) {
                        eq(200, $s['status'], "$why, $space $action: the shared token");
                        eq([401, true], [$l['status'], $l['body']['shared'] ?? null], "$why, $space $action: the legacy token is a shared 401");
                    } else {
                        eq([401, false], [$s['status'], array_key_exists('shared', $s['body'])], "$why, $space $action: the shared token is a legacy 401");
                        eq(200, $l['status'], "$why, $space $action: the legacy token");
                    }
                }
                // MealMind's own recipe import, change_password and passkey sign-in follow the same hold as sync (nothing changes).
                $s = call($port, ['action' => 'recipe_fetch'] + $extra, bearer($shared));
                $l = call($port, ['action' => 'recipe_fetch'] + $extra, bearer($legacyTok));
                eq($isShared ? [400, 401, true] : [401, 400, false], [$s['status'], $l['status'], $isShared ? ($l['body']['shared'] ?? null) : array_key_exists('shared', $s['body'])], "$why, $space recipe_fetch on its own path");
                $pw = ['action' => 'change_password', 'old' => 'not-the-passw0rd', 'new' => 'other-passw0rd'] + $extra;
                $s = call($port, $pw, bearer($shared));
                $l = call($port, $pw, bearer($legacyTok));
                eq($isShared ? [[403, true], [401, true]] : [[401, null], [403, null]],
                    [[$s['status'], $s['body']['shared'] ?? null], [$l['status'], $l['body']['shared'] ?? null]], "$why, $space change_password on its own path");
                $pk = call($port, ['action' => 'passkey_login_begin'] + $extra);
                eq([200, !$isShared], [$pk['status'], ($pk['body']['rpId'] ?? '') === '127.0.0.1'], "$why, $space passkey_login_begin on its own path " . $pk['raw']);
                $in = call($port, ['action' => 'login', 'username' => $isShared ? 'alex' : 'Sam', 'password' => $isShared ? 'reset-passw0rd' : 'passw0rd'] + $extra);
                eq(200, $in['status'], "$why, $space login on its own path " . $in['raw']);
                $tok = (string) ($in['body']['token'] ?? '');
                if ($isShared) {
                    eq('calmind', $row($tok)['scope'] ?? null, "$why, $space login: a calmind-scoped session (chef-space tokens keep the calmind scope)");
                    ok(!isset(legacy($data, 'tokens.json')[hash('sha256', $tok)]), "$why, $space login: nothing legacy written");
                } else {
                    ok($row($tok) === null && isset(legacy($data, 'tokens.json')[hash('sha256', $tok)]), "$why, $space login: a legacy token, not a shared session");
                }
            }
        }
        // C5's scope rule is intact on the chef space: only a row scoped exactly 'calmind' opens it.
        site(ON);
        foreach (['a mealmind-scoped row' => $plant('alex', 'mealmind'), 'a full-account row' => $plant('alex', ''), 'another app\'s row' => $plant('alex', 'planmind')] as $what => $tok) {
            $r = call($port, ['action' => 'whoami'] + $chef, bearer($tok));
            eq([401, 'bad token', true], [$r['status'], $r['body']['error'] ?? null, $r['body']['shared'] ?? null], "chef space, $what");
        }
        // With a record: a sync that changes nothing no longer rewrites (or creates) the store (lib/records.php).
        $one = ['cursor' => 0, 'changes' => [['id' => 'c1', 'type' => 'note', 'updated' => 5, 'payload' => ['t' => 1]]]];
        eq(200, call($port, ['action' => 'sync'] + $chef + $one, bearer($shared))['status'], 'chef space, the calmind-scoped row');
        ok(has_store($data, 'alex', 'chef'), 'chef records under the canonical name');
        // An unknown space follows calmind's hold (and sync still refuses it).
        site(ON + ['mindsuite_auth_hold' => ['test' => ['mealmind']]]);
        eq(200, call($port, ['action' => 'whoami', 'space' => 'Chef'], bearer($shared))['status'], 'an unknown space is calmind\'s');
        eq(400, call($port, ['action' => 'sync', 'space' => 'Chef'] + $sync, bearer($shared))['status'], 'and sync refuses it');
        // space 'chef' picks the hold only for sync/shared_*/login/logout/whoami: CalMind's own and account-wide actions
        // follow calmind's hold whatever the body says, so the chef space is never a second door into CalMind.
        $day = ['action' => 'meetreq_day', 'date' => '2026-01-05'];
        $del = ['action' => 'delete_account'];
        $reg = ['action' => 'passkey_register_begin'];
        $rm = ['action' => 'passkey_remove', 'id' => 'none'];
        site(ON + ['mindsuite_auth_hold' => ['test' => ['mealmind']]]);
        foreach ([$day, $del, $reg, $rm] as $body) {
            $r = call($port, $body + $chef, bearer($legacyTok));
            eq([401, true], [$r['status'], $r['body']['shared'] ?? null], "calmind on, mealmind held: a legacy token on {$body['action']} with space chef is a shared 401 " . $r['raw']);
        }
        eq(200, call($port, ['action' => 'whoami'] + $chef, bearer($legacyTok))['status'], 'and the legacy token still opens the chef space itself');
        site(ON + ['mindsuite_auth_hold' => ['test' => ['calmind']]]);
        $r = call($port, $day + $chef, bearer($shared));
        eq([401, false], [$r['status'], array_key_exists('shared', $r['body'])], 'calmind held, mealmind on: a shared token on meetreq_day with space chef is a legacy 401 ' . $r['raw']);
        foreach ([$del, $reg, $rm] as $body) {
            $r = call($port, $body + $chef, bearer($shared));
            eq([401, false], [$r['status'], array_key_exists('shared', $r['body'])], "calmind held, mealmind on: a shared token on {$body['action']} with space chef is a legacy 401 " . $r['raw']);
        }
        // Sign-up from MealMind's Login screen lands on mealmind's path: legacy while it is held, shared while it is not.
        foreach ([[['mealmind'], 'cid', false], [['calmind'], 'cia', true]] as [$hold, $name, $isShared]) {
            site(ON + ['mindsuite_auth_hold' => ['test' => $hold]]);
            $r = call($port, ['action' => 'signup', 'username' => $name, 'email' => $name . '@example.invalid', 'password' => 'passw0rd'] + $chef);
            $tok = (string) ($r['body']['token'] ?? '');
            eq([200, $isShared, !$isShared], [$r['status'], $row($tok) !== null, isset(legacy($data, 'tokens.json')[hash('sha256', $tok)])], 'chef sign-up with ' . $hold[0] . ' held ' . $r['raw']);
        }
        site(ON);
        eq(200, call($port, ['action' => 'whoami'], bearer($shared))['status'], 'the shared account survived');
        site(['mindsuite_auth_instances' => []]);
        eq(200, call($port, ['action' => 'whoami'], bearer($legacyTok))['status'], 'the legacy account survived');
        site(ON);
    });

    // ------------------------------------------------------------ on but unreadable
    t('on with no key for the instance: 503 for every door, never the legacy one', function () use ($port, &$legacyTok) {
        site(['mindsuite_auth_instances' => ['test']]);
        foreach ([['action' => 'whoami'], ['action' => 'login', 'username' => 'Sam', 'password' => 'passw0rd'],
                  ['action' => 'signup', 'username' => 'cee', 'email' => 'z@example.invalid', 'password' => 'passw0rd'],
                  ['action' => 'recover', 'username' => 'Sam']] as $body) {
            $r = call($port, $body, bearer($legacyTok));
            eq([503, 'sign-in unavailable'], [$r['status'], $r['body']['error'] ?? null], $body['action']);
        }
    });

    t('on with the wrong key: the store will not decrypt, 503, never legacy', function () use ($port, &$legacyTok) {
        site(['mindsuite_auth_instances' => ['test'], 'mindsuite_auth_keys' => ['test' => 'not-the-key']]);
        eq(503, call($port, ['action' => 'whoami'], bearer($legacyTok))['status'], 'whoami');
        eq(503, call($port, ['action' => 'login', 'username' => 'Sam', 'password' => 'passw0rd'])['status'], 'login');
        site(ON);
    });

    t('a site config that will not load: 503, never legacy', function () use ($port, &$legacyTok, $siteConfig) {
        file_put_contents($siteConfig, '<?php return "not an array";');
        eq(503, call($port, ['action' => 'whoami'], bearer($legacyTok))['status'], 'whoami');
        site([]);
        eq(200, call($port, ['action' => 'whoami'], bearer($legacyTok))['status'], 'off again: legacy');
    });

    // The c+ open itself lives in the site library (msa_lock_shared); CalMind opens no lock of the shared store. What
    // C5 owns is the outcome: a lock file the request cannot open read-write fails closed (503 shared), never legacy and
    // never a 500, and the same token works again once the file is writable. A read-only open ('r') would pass the
    // 0444 step and turn this red. Telling 'c+' from 'c' needs NFS byte-range locks; the library's own test pins that.
    t('on: a store lock file that cannot be opened read-write fails closed (503), then recovers', function () use ($port, $scratch, &$alex) {
        $lock = $scratch . '/site/protected/mindsuite-auth-test/auth.lock';
        site(ON);
        eq(200, call($port, ['action' => 'whoami'], bearer($alex))['status'], 'before');
        ok(is_file($lock), 'lock file exists');
        chmod($lock, 0444);
        try {
            $r = call($port, ['action' => 'whoami'], bearer($alex));
            eq([503, true], [$r['status'], $r['body']['shared'] ?? null], 'read-only lock: whoami');
            $r = call($port, ['action' => 'login', 'username' => 'alex', 'password' => 'reset-passw0rd']);
            eq([503, true], [$r['status'], $r['body']['shared'] ?? null], 'read-only lock: login');
        } finally {
            chmod($lock, 0600);
        }
        eq(200, call($port, ['action' => 'whoami'], bearer($alex))['status'], 'writable again');
        site([]);
    });

    t('public sign-up reserves suite names even when both apps are held', function () use ($scratch, $siteLib, $siteConfig) {
        $data = $scratch . '/data-public';
        mkdir($data, 0700);
        $public = boot(['CALMIND_DATA_DIR' => $data, 'CALMIND_SITE_LIB' => $siteLib, 'CALMIND_SITE_CONFIG' => $siteConfig,
            'SUITE_DATA_DIR' => $scratch . '/site', 'CALMIND_PUBLIC_ACCOUNTS' => '1', 'CALMIND_STORAGE' => 'sql']);
        site(ON);
        eq(true, call($public, ['action' => 'signin_info'])['body']['public_accounts'] ?? null, 'public form on a shared server');
        site(ON + ['mindsuite_auth_hold' => ['test' => ['calmind', 'mealmind']]]);
        foreach (['', 'chef'] as $space) {
            $r = call($public, ['action' => 'public_signup', 'space' => $space, 'account_ids' => true,
                'username' => 'alex', 'email' => 'alex@example.invalid', 'password' => 'passw0rd']);
            eq(409, $r['status'], 'existing suite name is still reserved');
        }
    });
}

foreach (glob($scratch . '/server-*.log') ?: [] as $log) {
    $text = trim((string) file_get_contents($log));
    // The unreadable-store cases log their reason on purpose (one line each, class and message, no secret).
    $noise = preg_replace('/^.*(Development Server|Accepted|Closing|\[\d{3}\]: POST|calmind shared sign-in: |Closed without sending a request|calmind shared reset: ).*$/m', '', $text);
    if (trim((string) $noise) !== '') { $fail++; echo "  \033[31m✗ server log has warnings: " . substr(trim((string) $noise), 0, 400) . "\033[0m\n"; }
}
echo "\n$pass passed, $fail failed" . ($skipped ? ' (shared modes SKIPPED)' : '') . "\n";
exit($fail > 0 ? 1 : 0);
