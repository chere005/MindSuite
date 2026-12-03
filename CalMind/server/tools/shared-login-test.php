<?php
/**
 * The CalMind API and the suite's shared sign-in, its only sign-in, over real HTTP (`php -S` on scratch dirs):
 *   - site lib missing        503 shared for every account action
 *   - shared sign-in off      503 shared (the instance is not in mindsuite_auth_instances)
 *   - on                      the shared store only: calmind-scoped bearer tokens, same-origin cookie + CSRF; the API's
 *                             sign-up closed, recover and reset "reset at /account/"; no legacy file is read or written
 *   - calmind held            503 (mindsuite_auth_hold is a per-app off switch), a malformed hold too
 *   - chef space              follows the mealmind hold instead (all four combinations)
 *   - on but unreadable       503
 *
 *   CALMIND_SITE_LIB_TEST=<seancheren-site checkout>/lib php server/tools/shared-login-test.php
 *
 * The site's library is loaded from that directory, never copied (default: a seancheren-site checkout beside this
 * repository's). Without one only the lib-missing mode runs and the run fails (exit 1): shared sign-in is the only sign-in.
 * The site config is a scratch file the harness rewrites between cases (the API reads it on every request), with
 * SUITE_DATA_DIR as its data directory, so nothing here reads or writes a real site config or store.
 */

$root = dirname(__DIR__);
date_default_timezone_set('America/Chicago');
$scratch = sys_get_temp_dir() . '/calmind-shared-test-' . getmypid();
// fx_posix(): the site library takes POSIX absolute paths, so its lib and store go drive-less on Windows (unchanged elsewhere).
require_once __DIR__ . '/shared-fixture.php';
require_once __DIR__ . '/fs-tools.php';
@mkdir($scratch . '/data', 0700, true);
@mkdir($scratch . '/site', 0700, true);
@mkdir($scratch . '/data-missing', 0700, true);
// The site checkout beside this repository's, when CALMIND_SITE_LIB_TEST does not name one.
$siteLib = rtrim((string) (getenv('CALMIND_SITE_LIB_TEST') ?: dirname($root, 3) . '/seancheren-site/lib'), '/');
$siteConfig = $scratch . '/site-config.php';
$servers = [];

register_shutdown_function(function () use (&$servers, $scratch) {
    foreach ($servers as $p) { if (is_resource($p)) { proc_terminate($p); proc_close($p); } }
    tools_rmtree($scratch);
});

function boot(array $env): int
{
    global $root, $servers, $scratch;
    foreach (['CALMIND_SITE_LIB', 'SUITE_DATA_DIR'] as $k) { if (isset($env[$k])) { $env[$k] = fx_posix($env[$k]); } }
    $sock = stream_socket_server('tcp://127.0.0.1:0', $e1, $e2);
    $port = (int) explode(':', stream_socket_get_name($sock, false))[1];
    fclose($sock);
    $servers[] = proc_open(
        [PHP_BINARY, '-d', 'display_errors=1', '-d', 'error_reporting=E_ALL', '-d', 'opcache.enable=0', '-d', 'opcache.enable_cli=0', '-S', '127.0.0.1:' . $port, '-t', $root . '/public'],
        [1 => ['file', PHP_OS_FAMILY === 'Windows' ? 'NUL' : '/dev/null', 'w'], 2 => ['file', $scratch . '/server-' . $port . '.log', 'w']],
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

/** The legacy store, read the way the server reads it (encrypted at rest). */
function legacy(string $dir, string $file): array
{
    return store_read(['data_dir' => $dir], $dir . '/' . $file);
}


require_once $root . '/lib/store.php';
require_once $root . '/lib/records.php';
/** Does $user have a store in $space under $data — whichever records driver the run uses (CALMIND_STORAGE). */
function has_store(string $data, string $user, string $space = ''): bool { return rs_export(['data_dir' => $data], $user, $space) !== null; }

echo "CalMind shared sign-in, mode by mode\n";

// ---------------------------------------------------------------- site lib missing
$missing = boot(['CALMIND_DATA_DIR' => $scratch . '/data-missing', 'CALMIND_SITE_LIB' => $scratch . '/no-such-lib']);
t('site lib missing: every account action is a 503 shared, and nothing legacy is written', function () use ($missing, $scratch) {
    foreach ([['action' => 'signup', 'username' => 'Alex', 'email' => 'alex@example.invalid', 'password' => 'passw0rd'],
              ['action' => 'login', 'username' => 'Alex', 'password' => 'passw0rd'], ['action' => 'whoami'],
              ['action' => 'sync', 'cursor' => 0, 'changes' => []], ['action' => 'recover', 'username' => 'Alex'], ['action' => 'signin_info']] as $body) {
        $r = call($missing, $body);
        eq([503, ['ok' => false, 'error' => 'sign-in unavailable', 'shared' => true]], [$r['status'], $r['body']], $body['action']);
    }
    foreach (['accounts.json', 'tokens.json', 'recover.json', 'lockouts.json'] as $f) { ok(!file_exists($scratch . '/data-missing/' . $f), "no $f"); }
});

if ($siteLib === '' || !is_file($siteLib . '/mindsuite-site-auth.php')) {
    $skipped = true;
    $fail++;
    echo "  \033[31m✗ the off, on, held and unreadable modes need the site library (set CALMIND_SITE_LIB_TEST to a seancheren-site lib directory)\033[0m\n";
} else {
    require_once $siteLib . '/mindsuite-auth.php';
    require_once $siteLib . '/mindsuite-passkeys.php';
    $data = $scratch . '/data';
    @mkdir($data, 0700, true);
    site([]);
    $port = boot(['CALMIND_DATA_DIR' => $data, 'CALMIND_SITE_LIB' => $siteLib, 'CALMIND_SITE_CONFIG' => $siteConfig,
        'SUITE_DATA_DIR' => $scratch . '/site', 'SUITE_MINDSUITE_RESET_OUTBOX' => $scratch . '/reset-outbox.jsonl']);
    // The store the API opens on: the same instance, key and root, so the harness can plant accounts and sessions.
    $acfg = msa_app_config('test', ON + ['mindsuite_store_root' => fx_posix($scratch . '/site/protected')], 'calmind', '/', true);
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
    // What the retired legacy sign-in left in CalMind's data dir: an account with a real hash and a live-looking token.
    $legacyTok = bin2hex(random_bytes(32));
    store_write(['data_dir' => $data], $data . '/accounts.json', ['Sam' => ['email' => 'sam@example.invalid', 'hash' => password_hash('passw0rd', PASSWORD_BCRYPT, ['cost' => 4]), 'created' => 1]]);
    store_write(['data_dir' => $data], $data . '/tokens.json', [hash('sha256', $legacyTok) => ['user' => 'Sam', 'created' => time()]]);
    $alex = ''; $alexPw = 'shared-passw0rd';
    $account('alex', $alexPw);

    // ------------------------------------------------------------ off
    t('off: the site lib is there but the instance is not switched on: 503 shared for every account action, never the legacy store', function () use ($port, $legacyTok) {
        site([]);
        foreach ([[['action' => 'whoami'], bearer($legacyTok)], [['action' => 'login', 'username' => 'Sam', 'password' => 'passw0rd'], []],
                  [['action' => 'signup', 'username' => 'max', 'email' => 'max@example.invalid', 'password' => 'passw0rd'], []],
                  [['action' => 'recover', 'username' => 'Sam'], []]] as [$body, $head]) {
            $r = call($port, $body, $head);
            eq([503, true], [$r['status'], $r['body']['shared'] ?? null], $body['action']);
        }
    });

    // ------------------------------------------------------------ on
    t('on: a legacy tokens.json token is refused and a legacy accounts.json password signs nobody in; every 401 says shared', function () use ($port, $legacyTok) {
        site(ON);
        $r = call($port, ['action' => 'whoami'], bearer($legacyTok));
        eq(401, $r['status'], 'legacy token');
        eq(['ok' => false, 'error' => 'bad token', 'shared' => true], $r['body'], 'reply');
        eq(['ok' => false, 'error' => 'auth required', 'shared' => true], call($port, ['action' => 'sync', 'cursor' => 0, 'changes' => []])['body'], 'anonymous');
        eq(401, call($port, ['action' => 'login', 'username' => 'Sam', 'password' => 'passw0rd'])['status'], 'a legacy-only password does not sign in');
    });

    t('on: the API makes no account (the site holds no invite); a reserved legacy name is refused by the library too', function () use ($port, $acfg, &$alex, $alexPw, $row, $data) {
        $s = call($port, ['action' => 'signup', 'username' => 'Val', 'email' => 'val@example.invalid', 'password' => 'passw0rd']);
        eq([403, 'sign-up is closed'], [$s['status'], $s['body']['error'] ?? null], 'sign-up');
        ok(!msa_account_exists($acfg, 'val'), 'no account');
        msa_reserve_names($acfg, [msa_reserved_digest('sam')]);
        $invite = $acfg + ['invite_code' => 'process-local'];
        $was = ini_set('error_log', $data . '/../reserve.log');
        ok(!msa_signup($invite, 'SAM', 'x@example.invalid', 'passw0rd', 'process-local'), 'a reserved legacy name is never signed up to someone new');
        ini_set('error_log', $was === false ? '' : $was);
        eq(403, call($port, ['action' => 'signup', 'username' => 'sam', 'email' => 'x@example.invalid', 'password' => 'passw0rd'])['status'], 'nor through the API');
        $l = call($port, ['action' => 'login', 'username' => 'Alex', 'password' => $alexPw]);
        eq(200, $l['status'], 'an enrolled account signs in ' . $l['raw']);
        eq('alex', $l['body']['username'] ?? null, 'canonical name');
        $alex = (string) $l['body']['token'];
        eq('calmind', $row($alex)['scope'] ?? null, 'scoped row');
        $sync = call($port, ['action' => 'sync', 'cursor' => 0, 'changes' => [['id' => 'r1', 'type' => 'reminder', 'updated' => 5, 'payload' => ['t' => 1]]]], bearer($alex));
        eq(200, $sync['status'], 'sync');
        ok(has_store($data, 'alex'), 'records under the canonical name');
        ok(!isset(legacy($data, 'tokens.json')[hash('sha256', $alex)]), 'nothing legacy written');
    });

    t('on: sign-up closed answers 403 too and creates nothing', function () use ($port, $acfg) {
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

    t('on: a slowdown ignores a forged X-Forwarded-For, refuses wrong passwords and still accepts the correct one', function () use ($port, $account) {
        $account('otto', 'right-passw0rd');
        for ($i = 0; $i < 5; $i++) {
            eq(401, call($port, ['action' => 'login', 'username' => 'otto', 'password' => 'wrong-' . $i], ['X-Forwarded-For' => "203.0.113.$i"])['status'], "wrong $i");
        }
        $r = call($port, ['action' => 'login', 'username' => 'otto', 'password' => 'wrong-again'], ['X-Forwarded-For' => '198.51.100.7']);
        eq(429, $r['status'], 'wrong password is slowed whatever the header says');
        ok(preg_match('/^too many attempts — locked for \d+m$/u', (string) ($r['body']['error'] ?? '')) === 1, 'label: ' . ($r['body']['error'] ?? ''));
        eq(200, call($port, ['action' => 'login', 'username' => 'otto', 'password' => 'right-passw0rd'], ['X-Forwarded-For' => '198.51.100.7'])['status'], 'the correct password succeeds during slowdown');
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

    t('on: recover and reset answer every name "reset at /account/" (an old build\'s 6-digit form), whatever the site\'s mail; nothing is written or mailed', function () use ($port, $data, $acfg, $scratch, $alexPw) {
        foreach ([ON, ON + ['mail_enabled' => true]] as $cfg) {
            site($cfg);
            foreach ([['action' => 'recover', 'username' => 'alex'], ['action' => 'recover', 'username' => 'nobody-here'], ['action' => 'recover', 'username' => 'Sam'],
                      ['action' => 'reset', 'username' => 'alex', 'code' => 'ABCD-EFGH-JKLM', 'password' => 'new-passw0rd'],
                      ['action' => 'reset', 'username' => 'Sam', 'code' => '123456', 'password' => 'new-passw0rd']] as $body) {
                $r = call($port, $body);
                eq([403, ['ok' => false, 'error' => 'reset at /account/', 'shared' => true]], [$r['status'], $r['body']], $body['action'] . ' ' . $body['username']);
            }
        }
        site(ON);
        ok(!file_exists($scratch . '/reset-outbox.jsonl') && !file_exists($acfg['data_dir'] . '/reset.json') && !file_exists($data . '/recover.json'), 'no job, no reset state, no recover.json');
        eq(200, call($port, ['action' => 'login', 'username' => 'alex', 'password' => $alexPw])['status'], 'the password never moved');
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

    t('on: a legacy public target cannot redirect a request away from the configured owner', function () use ($port, $account, $data) {
        $account('mrowner', 'owner-pw-123');
        $date = date('Y-m-d', strtotime('next monday'));
        eq(200, call($port, ['action' => 'meetreq_create', 'user' => 'sample', 'name' => 'A', 'email' => 'a@example.invalid', 'date' => $date, 'time' => '11:00'])['status'], 'quiet ok');
        ok(!has_store($data, 'sample'), 'the legacy value cannot create another account\'s records');
        ok(has_store($data, 'mrowner'), 'the request lands for the configured owner');
        eq(200, call($port, ['action' => 'meetreq_create', 'user' => 'mrowner', 'name' => 'A', 'email' => 'a@example.invalid', 'date' => $date, 'time' => '11:00'])['status'], 'owner');
        ok(has_store($data, 'mrowner'), 'stored for the owner');
    });

    // ------------------------------------------------------------ held
    t('held: calmind on hold is off: a shared token is a 503 shared, the legacy one too; another app\'s hold does not hold calmind', function () use ($port, $legacyTok, &$alex) {
        site(ON + ['mindsuite_auth_hold' => ['test' => ['calmind', 'mealmind']]]);
        foreach ([$alex, $legacyTok] as $tok) {
            $r = call($port, ['action' => 'whoami'], bearer($tok));
            eq([503, true], [$r['status'], $r['body']['shared'] ?? null], 'held');
        }
        site(ON + ['mindsuite_auth_hold' => ['test' => ['planmind']]]);
        eq(200, call($port, ['action' => 'whoami'], bearer($alex))['status'], 'another app\'s hold');
        eq(401, call($port, ['action' => 'whoami'], bearer($legacyTok))['status'], 'and the legacy token is still nothing');
        site(ON);
    });

    t('held: a malformed hold holds every app, calmind included (503, fails closed)', function () use ($port, &$alex) {
        foreach ([['calmind'], 'calmind'] as $hold) {
            site(ON + ['mindsuite_auth_hold' => $hold]);
            eq(503, call($port, ['action' => 'whoami'], bearer($alex))['status'], 'malformed ' . json_encode($hold));
        }
        site(ON);
    });

    // MealMind's calls name space 'chef' on every action and follow the mealmind hold; CalMind's follow the calmind hold.
    t('held: the chef space follows the mealmind hold and the calmind space the calmind hold, in all four combinations', function () use ($port, $plant, $row, $data, $alexPw) {
        $shared = $plant('alex', 'calmind');
        $chef = ['space' => 'chef'];
        $sync = ['cursor' => 0, 'changes' => []];
        foreach ([
            'neither held' => [['planmind'], true, true],
            'calmind held' => [['calmind'], false, true],
            'mealmind held' => [['mealmind'], true, false],
            'both held' => [['calmind', 'mealmind'], false, false],
        ] as $why => [$hold, $calOn, $chefOn]) {
            site(ON + ['mindsuite_auth_hold' => ['test' => $hold]]);
            foreach (['calmind' => [[], $calOn], 'chef' => [$chef, $chefOn]] as $space => [$extra, $isOn]) {
                foreach (['whoami' => [], 'sync' => $sync, 'recipe_fetch' => []] as $action => $more) {
                    $s = call($port, ['action' => $action] + $extra + $more, bearer($shared));
                    $want = $isOn ? ($action === 'recipe_fetch' ? 400 : 200) : 503;
                    eq($want, $s['status'], "$why, $space $action");
                }
                $in = call($port, ['action' => 'login', 'username' => 'alex', 'password' => $alexPw] + $extra);
                eq($isOn ? 200 : 503, $in['status'], "$why, $space login " . $in['raw']);
                if ($isOn) { eq('calmind', $row((string) $in['body']['token'])['scope'] ?? null, "$why, $space login: a calmind-scoped session (chef-space tokens keep the calmind scope)"); }
                $pk = call($port, ['action' => 'passkey_login_begin'] + $extra);
                eq($isOn ? 200 : 503, $pk['status'], "$why, $space passkey_login_begin");
            }
        }
        // The scope rule is intact on the chef space: only a row scoped exactly 'calmind' opens it.
        site(ON);
        foreach (['a mealmind-scoped row' => $plant('alex', 'mealmind'), 'a full-account row' => $plant('alex', ''), 'another app\'s row' => $plant('alex', 'planmind')] as $what => $tok) {
            $r = call($port, ['action' => 'whoami'] + $chef, bearer($tok));
            eq([401, 'bad token', true], [$r['status'], $r['body']['error'] ?? null, $r['body']['shared'] ?? null], "chef space, $what");
        }
        $one = ['cursor' => 0, 'changes' => [['id' => 'c1', 'type' => 'note', 'updated' => 5, 'payload' => ['t' => 1]]]];
        eq(200, call($port, ['action' => 'sync'] + $chef + $one, bearer($shared))['status'], 'chef space, the calmind-scoped row');
        ok(has_store($data, 'alex', 'chef'), 'chef records under the canonical name');
        // An unknown space follows calmind's hold (and sync still refuses it).
        site(ON + ['mindsuite_auth_hold' => ['test' => ['mealmind']]]);
        eq(200, call($port, ['action' => 'whoami', 'space' => 'Chef'], bearer($shared))['status'], 'an unknown space is calmind\'s');
        eq(400, call($port, ['action' => 'sync', 'space' => 'Chef'] + $sync, bearer($shared))['status'], 'and sync refuses it');
        // CalMind's own and account-wide actions follow calmind's hold whatever the body says: the chef space is never a
        // way past a held calmind, and a held mealmind does not switch them off.
        $day = ['action' => 'meetreq_day', 'date' => '2026-01-05'];
        foreach ([['action' => 'delete_account'], ['action' => 'passkey_register_begin'], ['action' => 'passkey_remove', 'id' => 'none']] as $body) {
            $r = call($port, $body + $chef, bearer($shared));
            eq([403, true], [in_array($r['status'], [403, 404], true) ? 403 : $r['status'], $r['body']['shared'] ?? true], "mealmind held: {$body['action']} with space chef is calmind's");
        }
        eq(200, call($port, $day + $chef, bearer($shared))['status'], 'mealmind held: meetreq_day with space chef is calmind\'s');
        site(ON + ['mindsuite_auth_hold' => ['test' => ['calmind']]]);
        eq(503, call($port, $day + $chef, bearer($shared))['status'], 'calmind held: meetreq_day with space chef is held too');
        site(ON);
        eq(200, call($port, ['action' => 'whoami'], bearer($shared))['status'], 'the shared account survived');
    });

    // ------------------------------------------------------------ on but unreadable
    t('on with no key for the instance: 503 for every door', function () use ($port, &$alex) {
        site(['mindsuite_auth_instances' => ['test']]);
        foreach ([['action' => 'whoami'], ['action' => 'login', 'username' => 'alex', 'password' => 'passw0rd'],
                  ['action' => 'signup', 'username' => 'cee', 'email' => 'z@example.invalid', 'password' => 'passw0rd'],
                  ['action' => 'recover', 'username' => 'alex']] as $body) {
            $r = call($port, $body, bearer($alex));
            eq([503, 'sign-in unavailable'], [$r['status'], $r['body']['error'] ?? null], $body['action']);
        }
        site(ON);
    });

    t('on with the wrong key: the store will not decrypt, 503', function () use ($port, &$alex, $alexPw) {
        site(['mindsuite_auth_instances' => ['test'], 'mindsuite_auth_keys' => ['test' => 'not-the-key']]);
        eq(503, call($port, ['action' => 'whoami'], bearer($alex))['status'], 'whoami');
        eq(503, call($port, ['action' => 'login', 'username' => 'alex', 'password' => $alexPw])['status'], 'login');
        site(ON);
    });

    t('a site config that will not load: 503', function () use ($port, &$alex, $siteConfig) {
        file_put_contents($siteConfig, '<?php return "not an array";');
        eq(503, call($port, ['action' => 'whoami'], bearer($alex))['status'], 'whoami');
        site(ON);
        eq(200, call($port, ['action' => 'whoami'], bearer($alex))['status'], 'on again');
    });

    t('on: a store lock file that cannot be opened read-write fails closed (503), then recovers', function () use ($port, $scratch, &$alex, $alexPw) {
        $lock = $scratch . '/site/protected/mindsuite-auth-test/auth.lock';
        site(ON);
        eq(200, call($port, ['action' => 'whoami'], bearer($alex))['status'], 'before');
        ok(is_file($lock), 'lock file exists');
        chmod($lock, 0444);
        try {
            $r = call($port, ['action' => 'whoami'], bearer($alex));
            eq([503, true], [$r['status'], $r['body']['shared'] ?? null], 'read-only lock: whoami');
            $r = call($port, ['action' => 'login', 'username' => 'alex', 'password' => $alexPw]);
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
    // The unavailable cases log their reason on purpose (one line each, class and message, no secret).
    $noise = preg_replace('/^.*(Development Server|Accepted|Closing|\[\d{3}\]: POST|calmind shared sign-in(?: unavailable)?: |Closed without sending a request).*$/m', '', $text);
    if (trim((string) $noise) !== '') { $fail++; echo "  \033[31m✗ server log has warnings: " . substr(trim((string) $noise), 0, 400) . "\033[0m\n"; }
}
echo "\n$pass passed, $fail failed\n";
exit($fail > 0 ? 1 : 0);
