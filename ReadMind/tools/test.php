<?php
/**
 * ReadMind's tests — no framework, all or nothing, same shape as the site's.
 *
 * The login is CalMind's, so the harness runs a MOCK CalMind API and points
 * the app at it: the test proves this side of the conversation — the right
 * action POSTed, ok+token believed, anything else refused — without a network
 * or a real account. The baseline rule stands: every check here was watched
 * failing first (wrong password, missing token, dead API).
 *
 * The second half drives the SHARED sign-in (seancheren-site docs/MINDSUITE-LOGIN.md, "The app entry points"):
 * the real public/index.php under PHP's built-in server against a disposable copy of the site library, with a
 * disposable store of accounts. It needs the site's lib/ directory: READMIND_TEST_SITE_LIB=<seancheren-site>/lib
 * (without it: the paired worktree seancheren-site-<suffix> beside a MindSuite-<suffix> worktree, then
 * <parent of the repository>/seancheren-site; a found library whose door still declares the older `?array` fails the run).
 * Without a site library the run fails loudly on its first shared check rather than skipping the half that matters.
 */

declare(strict_types=1);
$ROOT = dirname(__DIR__);
$pass = 0; $fail = 0;

/** A port nothing is listening on (asked of the OS, so the suite's reserved lane ports and a leftover run are never in the way). */
function free_port(): int
{
    $s = stream_socket_server('tcp://127.0.0.1:0');
    $port = (int) explode(':', (string) stream_socket_get_name($s, false))[1];
    fclose($s);
    return $port;
}
/** Remove a directory tree, dotfiles (the data key) included. */
function rm_rf(string $path): void
{
    if (is_link($path) || is_file($path)) { @unlink($path); return; }
    foreach (@scandir($path) ?: [] as $f) { if ($f !== '.' && $f !== '..') { rm_rf("$path/$f"); } }
    @rmdir($path);
}
/**
 * `$path` as the sign-in library takes a store root: unchanged on macOS and Linux; on Windows without its drive letter and with
 * forward slashes (a path from the root of the current drive, where this process then stands), because msa_config() takes a
 * POSIX absolute root and that check is the sign-in contract's (docs/AUTH-CONTRACT.md), not this harness's to loosen. The
 * same rule as packages/mind-server/tools/test-dir.php and CalMind's fx_posix().
 */
function posix_path(string $path): string
{
    if (PHP_OS_FAMILY !== 'Windows' || preg_match('#\A([A-Za-z]):[/\\\\]#', $path, $m) !== 1) { return $path; }
    if (!preg_match('#\A' . $m[1] . ':#i', (string) getcwd())) { chdir($m[1] . ':\\'); }
    return str_replace('\\', '/', substr($path, 2));
}
/**
 * `php -r $code` in a process of its own, started from an argv array with `$env` laid over this process's environment: no shell,
 * so no POSIX `VAR=x cmd` prefix and no escapeshellarg (which on Windows turns every " of the code into a space). Its output,
 * with stderr unless `$quiet`.
 */
function php_code(string $code, array $env = [], bool $quiet = false): string
{
    $null = PHP_OS_FAMILY === 'Windows' ? 'NUL' : '/dev/null';
    $proc = proc_open([PHP_BINARY, '-r', $code], [0 => ['file', $null, 'r'], 1 => ['pipe', 'w'], 2 => $quiet ? ['file', $null, 'w'] : ['redirect', 1]],
        $pipes, null, $env + getenv());
    if (!is_resource($proc)) { return ''; }
    $out = (string) stream_get_contents($pipes[1]);
    fclose($pipes[1]);
    proc_close($proc);
    return $out;
}
$PORT = free_port();
do { $MOCK = free_port(); } while ($MOCK === $PORT);

// Everything this run makes lives under ONE directory, and every server it starts is stopped, on every way out: a failed check, an
// uncaught error, exit() (a killed process cannot run this, but nothing else leaves anything behind).
$TMP = posix_path(sys_get_temp_dir() . '/readmind-run-' . getmypid());
@mkdir($TMP, 0700, true);
$p1 = $p2 = $p3 = null;
register_shutdown_function(function () use (&$p1, &$p2, &$p3, $TMP) {
    foreach ([$p1, $p2, $p3] as $p) { if (is_resource($p)) { proc_terminate($p); proc_close($p); } }
    if (function_exists('sl_stop_all')) { sl_stop_all(); }
    rm_rf($TMP);
});

function t(string $name, callable $fn): void
{
    global $pass, $fail;
    try { $fn(); $pass++; echo "  \033[32m✓\033[0m $name\n"; }
    catch (Throwable $e) { $fail++; echo "  \033[31m✗\033[0m $name\n      {$e->getMessage()}\n"; }
}
function ok(bool $c, string $why): void { if (!$c) { throw new RuntimeException($why); } }
function has(string $needle, string $hay, string $why): void
{
    ok(str_contains($hay, $needle), "$why (missing: $needle)");
}

// ------------------------------------------------------------------- lint
t('every PHP file parses', function () use ($ROOT) {
    foreach (glob("$ROOT/{public,lib,tools}/*.php", GLOB_BRACE) as $f) {
        exec('php -l ' . escapeshellarg($f) . ' 2>&1', $o, $rc);
        ok($rc === 0, "$f: " . implode(' ', $o));
    }
});

// ------------------------------------------------------------ phone text
// The sizes as drawn are measured in a browser (node tools/phone-text.mjs); this holds the stylesheet to the same floor.
t('phone text is never under 13px: every smaller size has a phone one, and no phone size is smaller', function () use ($ROOT) {
    $css = (string) file_get_contents("$ROOT/public/index.php") . (string) file_get_contents("$ROOT/lib/app.php") . (string) file_get_contents("$ROOT/lib/richtext.php");
    $css = (string) preg_replace('#/\*.*?\*/#s', '', $css);
    $block = '#@media \(max-width: (?:559|359)px\) \{(?:[^{}]*\{[^{}]*\})*\s*\}#';
    ok(preg_match_all($block, $css, $m) >= 2, 'the phone blocks are there');
    $rules = function (string $text): array {
        preg_match_all('/([^{}<>;]+)\{([^{}]*)\}/', $text, $found, PREG_SET_ORDER);
        $out = [];
        foreach ($found as [, $selectors, $body]) {
            if (!preg_match('/(?<![-\w])font(?:-size)?:\s*([\d.]+)(px|rem)/', $body, $size)) { continue; }
            foreach (explode(',', $selectors) as $selector) { $out[] = [trim($selector), (float) $size[1] * ($size[2] === 'rem' ? 16 : 1)]; }
        }
        return $out;
    };
    $phone = $rules(implode("\n", array_map(fn($b) => substr($b, strpos($b, '{') + 1, -1), $m[0])));
    ok(count($phone) > 40, 'the phone sizes are read (got ' . count($phone) . ')');
    foreach ($phone as [$selector, $px]) { ok($px >= 13, "$selector is {$px}px on a phone"); }
    $resized = array_column($phone, 0);
    $small = 0;
    foreach ($rules((string) preg_replace($block, '', $css)) as [$selector, $px]) {
        if ($px >= 13) { continue; }
        $small++;
        ok((bool) array_filter($resized, fn($p) => $p === $selector || str_ends_with($p, " $selector")), "$selector is {$px}px and has no phone size");
    }
    ok($small > 10, "the small sizes of the wide layout are read (got $small)");
});

// ------------------------------------------------- the deploy lane's gates
// deploy.sh itself, in a scratch tree with stand-ins for node, rsync and ssh: what it runs, in which order, and what stops it.
t('no deploy sends anything before the rounded corners are measured, and a failed or empty check sends nothing', function () use ($ROOT) {
    if (PHP_OS_FAMILY === 'Windows') { echo "      (skipped: the deploy lane is a bash script, run from a Mac or Linux)\n"; return; }
    $d = $GLOBALS['TMP'] . '/lane';
    foreach (['public', 'lib', 'tools', 'bin'] as $sub) { @mkdir("$d/$sub", 0700, true); }
    copy("$ROOT/deploy.sh", "$d/deploy.sh");
    foreach (['public', 'lib', 'tools'] as $sub) { file_put_contents("$d/$sub/x.php", "<?php\n"); }
    file_put_contents("$d/deploy.conf", "HOST=host.invalid\n");
    file_put_contents("$d/bin/node", "#!/bin/sh\necho \"node \$*\" >> \"\$LANE_CALLS\"\nprintf '%s\\n' \"\$LANE_NODE_SAYS\"\nexit \"\$LANE_NODE_RC\"\n");
    foreach (['rsync', 'ssh'] as $tool) { file_put_contents("$d/bin/$tool", "#!/bin/sh\necho \"$tool\" >> \"\$LANE_CALLS\"\n"); }
    foreach (['node', 'rsync', 'ssh'] as $tool) { chmod("$d/bin/$tool", 0755); }
    $okLine = 'ok: 0 rounded-corner defects; 28011 corners on 8164 boxes measured in 858 views.';
    $deploy = function (string $args, int $rc, string $says) use ($d): array {
        @unlink("$d/calls"); touch("$d/calls");
        $cmd = 'cd ' . escapeshellarg($d) . ' && PATH=' . escapeshellarg("$d/bin") . ':"$PATH" MIND_DEPLOY_LOCK=off TMPDIR=' . escapeshellarg($d)
             . ' LANE_CALLS=' . escapeshellarg("$d/calls") . ' LANE_NODE_RC=' . $rc . ' LANE_NODE_SAYS=' . escapeshellarg($says) . ' bash deploy.sh ' . $args . ' 2>&1';
        $out = []; exec($cmd, $out, $code);
        return [$code, implode("\n", $out), array_values(array_filter(explode("\n", (string) file_get_contents("$d/calls"))))];
    };
    [$code, $out, $calls] = $deploy('all', 0, $okLine);
    ok($code === 0, "a passed check deploys (got $code): $out");
    ok(($calls[0] ?? '') === 'node tools/round-check.mjs' && in_array('rsync', $calls, true), 'the whole matrix first, then the upload: ' . implode(', ', $calls));
    has('==> rounded corners at every display scale', $out, 'it says so');
    has('28011 corners on 8164 boxes in 858 views', $out, 'and how much it measured');
    ok(glob("$d/readmind-round.*") === [], 'the log of a passed check is removed');
    [$code, $out, $calls] = $deploy('all --quick', 0, $okLine);
    ok($code === 0 && ($calls[0] ?? '') === 'node tools/round-check.mjs --quick' && in_array('rsync', $calls, true), '--quick measures the short matrix, and still measures: ' . implode(', ', $calls));
    [$code, $out, $calls] = $deploy('', 0, $okLine);
    ok($code === 0 && ($calls[0] ?? '') === 'node tools/round-check.mjs', 'a deploy to test alone is measured too');
    $refused = [
        'a pixelated corner' => [1, "FAIL button.addbook \"Add book\" [border, 1 device px]\n     top left: the curve is thin\n     see: /tmp/crops/001.png\nFAILED: 1 rounded-corner defects; 9 corners on 3 boxes measured in 2 views."],
        'a check that could not run' => [1, 'Playwright was not found in /nowhere. Pass --playwright <a folder that has it installed>.'],
        'a failed run that prints the passing line' => [1, $okLine],
        'a run that exits 0 and says nothing' => [0, ''],
        'a run that exits 0 having measured nothing' => [0, 'ok: 0 rounded-corner defects; 0 corners on 0 boxes measured in 858 views.'],
        'a run that exits 0 with defects' => [0, 'FAILED: 3 rounded-corner defects; 9 corners on 3 boxes measured in 2 views.'],
    ];
    foreach ($refused as $what => [$rc, $says]) {
        foreach (['all', 'all --quick', 'prod', ''] as $args) {
            [$code, $out, $calls] = $deploy($args, $rc, $says);
            ok($code !== 0 && count($calls) === 1 && str_starts_with($calls[0], 'node tools/round-check.mjs'), "$what stops ./deploy.sh $args before anything is sent (exit $code; ran: " . implode(', ', $calls) . ')');
            has('not deploying', $out, "$what says why");
        }
    }
    [$code, $out] = $deploy('all', 1, $refused['a pixelated corner'][1]);
    has('FAIL button.addbook', $out, 'the failing box is named');
    has('see: /tmp/crops/001.png', $out, 'with its crop');
    [$code, $out, $calls] = $deploy('all --dry-run', 1, '');
    ok($code === 0 && !in_array('node tools/round-check.mjs', $calls, true), 'a dry run sends nothing and measures nothing: ' . implode(', ', $calls));
    $lane = (string) file_get_contents("$ROOT/deploy.sh");
    ok(preg_match('/round-check\.mjs[^\n]*(\|\| *(true|:)|; *true)/', $lane) === 0 && !str_contains($lane, 'SKIP_ROUND') && !str_contains($lane, 'NO_ROUND'), 'no variable or fallback skips it');
    $dtp = (string) file_get_contents("$ROOT/tools/dtp.sh");
    has('if [ "$FULL" = 1 ]; then ./deploy.sh all; else ./deploy.sh all --quick; fi', $dtp, 'tdtp measures every scale, dtp the short matrix');
    ok(substr_count($dtp, './deploy.sh all') === 3 && strpos($dtp, 'if [ "$FULL" = 1 ]; then ./deploy.sh all') < strpos($dtp, 'git tag -a'), 'and nothing is tagged before it');
    $config = (string) file_get_contents("$ROOT/tools/round-check.config.mjs");
    ok(preg_match_all('/\{ match: /', $config) === 1 && str_contains($config, "{ match: 'span.coverbox > img'"), 'one thing on the page is excused, the cover photo, and nothing else');
    rm_rf($d);
});

t('the manifest the page links is there, reads as JSON and names icons that exist', function () use ($ROOT) {
    has('/ReadMind/manifest.webmanifest', (string) file_get_contents("$ROOT/public/index.php"), 'the page links the manifest');
    $m = json_decode((string) @file_get_contents("$ROOT/public/manifest.webmanifest"), true);
    ok(is_array($m) && ($m['name'] ?? '') === 'ReadMind' && ($m['start_url'] ?? '') === './', 'public/manifest.webmanifest reads as the app\'s manifest');
    foreach ($m['icons'] ?? [] as $i) { ok(is_file("$ROOT/public/" . substr((string) $i['src'], 2)), 'icon ' . $i['src'] . ' exists'); }
    ok(count($m['icons'] ?? []) >= 2, 'at least two icons');
});

// ------------------------------------------------------------- the store
t('the store round-trips, encrypted at rest', function () use ($ROOT) {
    $dir = $GLOBALS['TMP'] . '/store';
    @mkdir($dir, 0700, true);
    // app_config() is derived, so the store is exercised directly with a
    // hand-built cfg — same functions the page calls.
    require_once "$ROOT/lib/store.php";
    if (!function_exists('app_config')) {
        function app_config(): array { return ['data_dir' => $GLOBALS['__tdir'], 'data_key' => '']; }
    }
    $GLOBALS['__tdir'] = $dir;
    store_write("$dir/books-x.json", [['id' => 'b1', 'title' => 'Dune']]);
    $raw = (string) file_get_contents("$dir/books-x.json");
    ok(str_starts_with($raw, 'ENC1:'), 'file is encrypted at rest');
    $back = store_read("$dir/books-x.json");
    ok(($back[0]['title'] ?? '') === 'Dune', 'and reads back');
    rm_rf($dir);
});

// ------------------------------------------------------ the hit-log owner lane
t('the owner lane comes from people.owner and is absent without it', function () use ($ROOT) {
    // A child process: the store test above already defined a stub app_config().
    $probe = function (string $cfgEnv, array $row) use ($ROOT): string {
        $code = 'require ' . var_export("$ROOT/lib/app.php", true) . '; echo json_encode([app_people(), hit_lane('
              . var_export($row, true) . ')]);';
        return php_code($code, ['READMIND_CONFIG' => $cfgEnv]);
    };
    $cfg = $GLOBALS['TMP'] . '/people-config.php';
    file_put_contents($cfg, "<?php return ['people' => ['owner' => 'alex']];");
    $r = $probe($cfg, ['instance' => 'prod', 'user' => 'alex']);
    ok($r === '[{"owner":"alex"},"owner"]', "configured owner is the owner lane, got $r");
    $r = $probe($cfg, ['instance' => 'prod', 'user' => 'sam']);
    ok($r === '[{"owner":"alex"},"other"]', "anyone else is other, got $r");
    file_put_contents($cfg, "<?php return ['people' => ['owner' => 'bad id!']];");
    $r = $probe($cfg, ['instance' => 'prod', 'user' => 'alex']);
    ok($r === '[[],"other"]', "invalid config: no owner lane, got $r");
    $r = $probe($cfg . '.missing', ['instance' => 'prod', 'user' => 'alex']);
    ok($r === '[[],"other"]', "missing config: no owner lane, got $r");
    @unlink($cfg);
});

// ------------------------------------------- the login conversation, mocked
$mockRoot = "$TMP/mock";
@mkdir($mockRoot, 0700, true);
file_put_contents("$mockRoot/index.php", <<<'PHP'
<?php
// Mock CalMind API: exactly one good account, answers like the real one, except that it matches the name without regard to
// case (the real CalMind matches exactly today, so this is the harder case) and the reply carries CalMind's OWN spelling of
// it ("alex"), which is what the app must file the shelf under. A
// `mode` file beside this one makes it misbehave: `other` names a different account, `none` leaves the name out,
// `bad` names something that is not a username, `any` takes any name and echoes it back. Every login attempt is counted
// in `calls`.
$in = json_decode((string) file_get_contents('php://input'), true) ?: [];
header('Content-Type: application/json');
$mode = trim((string) @file_get_contents(__DIR__ . '/mode')) ?: 'canonical';
if (($in['action'] ?? '') === 'login') { file_put_contents(__DIR__ . '/calls', "login\n", FILE_APPEND | LOCK_EX); }
if (($in['action'] ?? '') === 'login'
    && ($mode === 'any' || strcasecmp((string) ($in['username'] ?? ''), 'alex') === 0)
    && ($in['password'] ?? '') === 'readerpw') {
    $reply = ['ok' => true, 'token' => 'mock-token'];
    if ($mode === 'canonical') { $reply['username'] = 'alex'; }
    if ($mode === 'any')       { $reply['username'] = (string) ($in['username'] ?? ''); }
    if ($mode === 'other')     { $reply['username'] = 'eve'; }
    if ($mode === 'bad')       { $reply['username'] = 'a b!'; }
    echo json_encode($reply);
} else {
    http_response_code(401);
    echo json_encode(['ok' => false, 'error' => 'bad credentials']);
}
PHP);


$dataDir = "$TMP/data";
@mkdir($dataDir, 0700, true);
// The app under test: READMIND_TEST reroutes config at the top of app.php.
putenv("READMIND_TEST_API=http://127.0.0.1:$MOCK/index.php");
putenv("READMIND_TEST_DATA=$dataDir");

// The servers' fds go to /dev/null, NOT inherited: a child holding this
// process's stdout keeps every pipe and log file open after the harness
// exits, and the dtp lane hung on exactly that — a release waiting forever
// on two mock servers nobody needed any more.
$sink = [0 => ['file', PHP_OS_FAMILY === 'Windows' ? 'NUL' : '/dev/null', 'r'], 1 => ['file', PHP_OS_FAMILY === 'Windows' ? 'NUL' : '/dev/null', 'w'], 2 => ['file', PHP_OS_FAMILY === 'Windows' ? 'NUL' : '/dev/null', 'w']];
$p1 = proc_open([PHP_BINARY, '-S', "127.0.0.1:$MOCK", '-t', $mockRoot], $sink, $x1);
// The app itself runs only behind the shared sign-in (the second half below); req() talks to that server.
for ($i = 0; $i < 200 && !($up = @fsockopen('127.0.0.1', $MOCK, $errno, $errstr, 0.2)); $i++) { usleep(25000); }
if ($up) { fclose($up); }

function req(string $method, string $path, array $post = [], array &$jar = [], array $extra = []): array
{
    global $PORT;
    $headers = ['Connection: close', ...$extra];
    if ($jar) {
        $bits = [];
        foreach ($jar as $k => $v) { $bits[] = "$k=$v"; }
        $headers[] = 'Cookie: ' . implode('; ', $bits);
    }
    $body = '';
    if ($method === 'POST') {
        $body = http_build_query($post);
        $headers[] = 'Content-Type: application/x-www-form-urlencoded';
        $headers[] = 'Content-Length: ' . strlen($body);
    }
    $ctx = stream_context_create(['http' => ['method' => $method, 'header' => implode("\r\n", $headers),
        'content' => $body, 'ignore_errors' => true, 'follow_location' => 0]]);
    $out = (string) @file_get_contents("http://127.0.0.1:$PORT$path", false, $ctx);
    $status = 0;
    foreach ($http_response_header ?? [] as $h) {
        if (preg_match('#^HTTP/\S+\s+(\d+)#', $h, $m)) { $status = (int) $m[1]; }
        if (preg_match('/^Set-Cookie:\s*([^=]+)=([^;]+)/i', $h, $m)) { $jar[$m[1]] = $m[2]; }
    }
    return ['status' => $status, 'body' => $out];
}







t('the redirect target is this page\'s own path, collapsed to a single leading slash', function () use ($ROOT) {
    $probe = function (string $uri) use ($ROOT): string {
        $code = '$_SERVER["REQUEST_URI"] = ' . var_export($uri, true) . '; require ' . var_export("$ROOT/lib/app.php", true) . '; echo bm_self_path();';
        return php_code($code);
    };
    ok($probe('/ReadMind/?book=1') === '/ReadMind/', 'query dropped');
    ok($probe('//evil.example/x?y=1') === '/evil.example/x', 'a protocol-relative request line stays on this host');
    ok($probe('/') === '/', 'root stays root');
    ok($probe('/\\evil.example/x') === '/evil.example/x' && $probe('/\\/evil.example') === '/evil.example', 'a backslash a browser reads as a slash does not make it protocol-relative');
});





// ----------------------------------------- the legacy login files the shelf under CalMind's own spelling

// ------------------------------------------ a big shelf stays one page, and stays cheap to open



// ------------------------------------------------ a shelf belongs to the exact spelling of its account, never to its case-twin
//
// CalMind matches usernames exactly, so 'Alex' and 'alex' can be two people (anyone can register the lowercase twin of an
// existing account). The shelf lookup therefore never falls back to "the file that differs only in case".
/** Does this filesystem treat `a` and `A` as one name (the default on a Mac)? Two shelves differing in case cannot exist there. */
function fs_case_insensitive(): bool
{
    global $dataDir;
    $f = "$dataDir/.case-probe-a"; touch($f); $same = is_file("$dataDir/.case-probe-A"); unlink($f);
    return $same;
}

t('the shelf file is the exact spelling of the account, whatever else the directory holds', function () use ($ROOT) {
    $pick = function (string $user, string $base = 'books') use ($ROOT): string {
        // The directory is a real one that holds every near miss: no spelling, kind or prefix of this reader may be picked up.
        $dir = $GLOBALS['TMP'] . '/names';
        @mkdir($dir, 0700, true);
        foreach (['books-Alex.json', 'books-ALEX.json', 'booknotes-Alex.json', 'books-alexs.json', 'books-alex2.json', 'books-alex-x.json', 'prefs-Alex.json'] as $f) { touch("$dir/$f"); }
        $code = 'require ' . var_export("$ROOT/lib/app.php", true) . '; echo basename(user_data_file(' . var_export($dir, true) . ', '
              . var_export($base, true) . ', ' . var_export($user, true) . '));';
        return trim(php_code($code, [], true));
    };
    ok($pick('alex') === 'books-alex.json', 'the lowercase account gets its own file, not the Alex one (got ' . $pick('alex') . ')');
    ok($pick('Alex') === 'books-Alex.json' && $pick('ALEX') === 'books-ALEX.json', 'a spelling with capitals is exactly that file');
    ok($pick('alex', 'booknotes') === 'booknotes-alex.json' && $pick('alex', 'prefs') === 'prefs-alex.json', 'and so is every kind of file of that account');
    ok($pick('alex3') === 'books-alex3.json' && $pick('alexs') === 'books-alexs.json', 'another reader keeps their own file');
    ok($pick('alex/../x') === 'books-alex____x.json', 'and the name stays filename-safe (got ' . $pick('alex/../x') . ')');
    rm_rf($GLOBALS['TMP'] . '/names');
});



// ============================================================================================ the shared sign-in
//
//   1. Legacy, exactly as before, in every way ReadMind keeps it: the instance is off, ReadMind is held (several spellings), a
//      malformed hold, another instance only, a site library older than the door.
//   2. Shared, no session: 303 to /account/?next= for a page, 401 JSON for a background call, nothing of ours behind it: no form,
//      no PHP session, no CalMind call, no data written. A password posted to the page is never looked at.
//   3. Shared, a session: the page, posts that carry the session's token (form field, or the X-CSRF-Token header for a background
//      post), the shelf under the account's name, Sign out as a post to the account page.
//   4. Shared, no second door: a legacy PHP session, a bearer (scoped or not), a scoped token as a cookie, a GET ?logout.
//   5. Shared but unable to work (store, key, library, configuration, the door's answer): 503 and nothing else, never legacy.
//   6. The sandbox instances: where the redirect and the Sign out form point under a test subdomain and a /test/ path.

// The door this app calls. Its return type is `array` since the retire track (the door never answers null: off and
// unusable both end the request); an older library declared `?array` and answered null for "off". Both are matched
// so the copies below can rename the door whatever it declares.
const SL_DOOR_RE = '/function mss_app_gate_with\\(array \\$site, string \\$app, array \\$opts\\): (\\??array)/';
/** The door's declared return type in a library file's text ('array', '?array'), or null when it has no such door. */
function sl_door_type(string $text): ?string
{
    return preg_match_all(SL_DOOR_RE, $text, $m) === 1 ? $m[1][0] : null;
}
$SITE_LIB = getenv('READMIND_TEST_SITE_LIB') ?: '';
$siteLibWhy = '';
if ($SITE_LIB === '') {
    // A worktree named MindSuite-<suffix> pairs with the site worktree seancheren-site-<suffix> first; then the main
    // checkout. A fallback whose door is the older `?array` one is refused out loud, never tested against silently: it is
    // not the library this branch ships with.
    $suffix = preg_match('/^MindSuite(-.+)$/', basename(dirname($ROOT)), $mm) ? $mm[1] : '';
    $cands = [];
    foreach ([dirname($ROOT, 2), dirname($ROOT, 3)] as $base) {
        if ($suffix !== '') { $cands[] = "$base/seancheren-site$suffix/lib"; }
        $cands[] = "$base/seancheren-site/lib";
    }
    foreach ($cands as $c) {
        if (!is_file("$c/mindsuite-site-auth.php")) { continue; }
        if (sl_door_type((string) file_get_contents("$c/mindsuite-site-auth.php")) === 'array') { $SITE_LIB = $c; break; }
        if ($siteLibWhy === '') { $siteLibWhy = "the sibling site library at '$c' has the older ?array door; set READMIND_TEST_SITE_LIB=<seancheren-site>/lib"; }
    }
    if ($SITE_LIB !== '') { $siteLibWhy = ''; }
}
$haveSiteLib = $SITE_LIB !== '' && is_file("$SITE_LIB/mindsuite-site-auth.php") && is_file("$SITE_LIB/mindsuite-auth.php")
    && sl_door_type((string) file_get_contents("$SITE_LIB/mindsuite-site-auth.php")) !== null;
t('the site library is there to test the shared sign-in against (set READMIND_TEST_SITE_LIB=<seancheren-site>/lib)', function () use ($haveSiteLib, $SITE_LIB, $siteLibWhy) {
    ok($siteLibWhy === '', $siteLibWhy);
    ok($haveSiteLib, "no site library with mss_app_gate_with() at '$SITE_LIB'");
});
t('the door signature is matched whether it declares array or ?array, and only once', function () {
    $sig = 'function mss_app_gate_with(array $site, string $app, array $opts)';
    ok(sl_door_type("<?php\n$sig: array\n{}") === 'array', 'the retire door (: array) is matched');
    ok(sl_door_type("<?php\n$sig: ?array\n{}") === '?array', 'an older door (: ?array) is matched');
    ok(sl_door_type("<?php\n$sig: string\n{}") === null, 'another return type is not the door');
    ok(sl_door_type("<?php\n$sig: array\n{}\n$sig: array\n{}") === null, 'two doors are not one');
});

if ($haveSiteLib) {
$sb = "$TMP/shared";
$F = ['sb' => $sb, 'key' => 'disposable-readmind-fixture-key', 'procs' => [], 'port' => 0];
foreach (['', '/acct', '/sessions', '/data', '/data-main'] as $d) { @mkdir($sb . $d, 0700, true); }

function sl_php_flags(string $errLog): array
{
    $flags = ['-d', 'display_errors=1', '-d', 'html_errors=0', '-d', 'error_reporting=-1', '-d', 'log_errors=1', '-d', "error_log=$errLog",
              '-d', 'opcache.enable=0', '-d', 'opcache.enable_cli=0', '-d', 'session.save_path=' . $GLOBALS['F']['sb'] . '/sessions'];
    foreach (['openssl', 'mbstring'] as $extension) {
        if (!extension_loaded($extension)) { array_push($flags, '-d', "extension=$extension"); }
    }
    return $flags;
}
/** The real public/index.php under PHP's built-in server, on a free port, with its own site library and data directory. */
function sl_start(string $name, string $lib, string $data, ?string $router = null): int
{
    global $F, $ROOT, $MOCK;
    $port = free_port();
    // SUITE_DATA_DIR is the site library's own fixture switch: it puts the account store under <the configuration's data_dir>/protected
    // instead of /home/protected, and nothing else (the instance switch, the hold and the key still come from the configuration).
    $env = ['READMIND_TEST_API' => "http://127.0.0.1:$MOCK/index.php", 'READMIND_TEST_DATA' => $data, 'READMIND_SITE_LIB' => $lib,
            'SUITE_DATA_DIR' => $F['sb'] . '/acct'] + getenv();
    if ($lib === '') { unset($env['READMIND_SITE_LIB']); }
    $log = $F['sb'] . "/$name.out";
    $serve = $router === null ? ['-t', "$ROOT/public"] : [$router];
    $proc = proc_open([PHP_BINARY, ...sl_php_flags($F['sb'] . "/$name.err"), '-S', "127.0.0.1:$port", ...$serve],
        [0 => ['file', PHP_OS_FAMILY === 'Windows' ? 'NUL' : '/dev/null', 'r'], 1 => ['file', $log, 'w'], 2 => ['file', $log, 'a']], $pipes, null, $env);
    ok(is_resource($proc), "the $name server started");
    $F['procs'][] = $proc;
    for ($i = 0; $i < 200; ++$i) {
        $c = @fsockopen('127.0.0.1', $port, $errno, $errstr, 0.2);
        if ($c) { fclose($c); return $port; }
        usleep(25000);
    }
    throw new RuntimeException("the $name server did not come up");
}
// A server with workers leaves them running when it is stopped, so they are stopped first (no workers on Windows).
function sl_stop_all(): void {
    global $F;
    foreach ($F['procs'] as $p) {
        if (!is_resource($p)) { continue; }
        if (PHP_OS_FAMILY !== 'Windows') { exec('pkill -TERM -P ' . (int) proc_get_status($p)['pid']); }
        proc_terminate($p); proc_close($p);
    }
    $F['procs'] = [];
}
/** One request, no redirects: status, lowercase header lists, every Set-Cookie as name => value, body, location. */
function sh(int $port, string $method, string $path, array $headers = [], ?string $body = null): array
{
    $ctx = stream_context_create(['http' => ['method' => $method, 'header' => implode("\r\n", ['Connection: close', ...$headers]),
        'content' => $body ?? '', 'ignore_errors' => true, 'follow_location' => 0, 'max_redirects' => 0, 'timeout' => 30]]);
    $text = @file_get_contents("http://127.0.0.1:$port$path", false, $ctx);
    $lines = function_exists('http_get_last_response_headers') ? (http_get_last_response_headers() ?? []) : ($http_response_header ?? []);
    ok($text !== false && $lines !== [], "$method $path got an answer");
    preg_match('#^HTTP/\S+ (\d{3})#', (string) $lines[0], $m);
    $out = ['status' => (int) ($m[1] ?? 0), 'headers' => [], 'cookies' => [], 'body' => $text, 'location' => null];
    foreach (array_slice($lines, 1) as $line) {
        if (!str_contains($line, ':')) { continue; }
        [$n, $v] = array_map('trim', explode(':', $line, 2));
        $out['headers'][strtolower($n)][] = $v;
        if (strtolower($n) === 'set-cookie' && preg_match('/^([^=]+)=([^;]*)/', $v, $c)) { $out['cookies'][$c[1]] = $c[2]; }
    }
    $out['location'] = $out['headers']['location'][0] ?? null;
    ok(preg_match('~(?:^|\n)(?:PHP )?(?:Warning|Notice|Deprecated|Fatal error|Parse error|Uncaught \w+): ~', $text) !== 1,
       "$method $path ran without a PHP diagnostic: " . substr($text, 0, 300));
    return $out;
}
define('FORM', 'Content-Type: application/x-www-form-urlencoded');
function mock_calls(): int { global $mockRoot; return substr_count((string) @file_get_contents("$mockRoot/calls"), "\n"); }

// ---- the disposable site library: a copy of the real files with a configuration of its own
function sl_copy_lib(string $source, string $to, string $variant = ''): void
{
    mkdir($to);
    foreach (scandir($source) ?: [] as $name) {
        if ($name === '.' || $name === '..' || preg_match('/^config(?:\.[^\/]*)?\.php$/', $name) || !is_file("$source/$name")) { continue; }
        copy("$source/$name", "$to/$name");
    }
    $file = "$to/mindsuite-site-auth.php";
    $text = (string) file_get_contents($file);
    $type = sl_door_type($text);
    ok($type !== null, 'the door has the signature this app calls');
    // Rename the door keeping its own declared return type, so the renamed copy is the same function under another name.
    $rename = fn (string $to) => (string) preg_replace(SL_DOOR_RE, "function $to(array \$site, string \$app, array \$opts): $type", $text, 1);
    if ($variant === 'older') {          // a library from before the door: the same files, the one entry point gone
        file_put_contents($file, $rename('mss_app_gate_with_gone'));
    } elseif ($variant === 'odd') {      // a door that answers whatever odd-answer.json says, null included (an older
        // library's "off"), so it declares ?array whatever the real door declares
        file_put_contents($file, $rename('mss_app_gate_with_real')
            . "\nfunction mss_app_gate_with(array \$site, string \$app, array \$opts): ?array { return json_decode((string) file_get_contents(__DIR__ . '/odd-answer.json'), true); }\n");
    }
    $out = (string) file_get_contents($file);
    ok(sl_door_type($out) === ($variant === 'older' ? null : ($variant === 'odd' ? '?array' : $type)), "the " . ($variant ?: "plain") . " copy has exactly the door it should");
}
/** Write the library's configuration (read on every request): the standard one with $extra laid over it and $drop removed. */
function sl_config(string $lib, array $extra = [], array $drop = []): void
{
    global $F;
    $c = array_replace(['base' => '', 'timezone' => 'America/Chicago', 'mindsuite_auth_instances' => ['prod'],
        'mindsuite_auth_keys' => ['prod' => $F['key'], 'test' => $F['key'], 'dev' => $F['key']], 'data_dir' => $F['sb'] . '/acct'], $extra);
    foreach ($drop as $k) { unset($c[$k]); }
    file_put_contents("$lib/config.php", '<?php return ' . var_export($c, true) . ';');
}
$lib = "$sb/lib"; $oldLib = "$sb/oldlib"; $oddLib = "$sb/oddlib"; $noDoorLib = "$sb/nodoorlib"; $noConfLib = "$sb/noconflib";
sl_copy_lib($SITE_LIB, $lib); sl_copy_lib($SITE_LIB, $oldLib, 'older'); sl_copy_lib($SITE_LIB, $oddLib, 'odd');
sl_copy_lib($SITE_LIB, $noDoorLib); unlink("$noDoorLib/mindsuite-site-auth.php");
sl_copy_lib($SITE_LIB, $noConfLib);
file_put_contents("$oddLib/odd-answer.json", 'null');

// ---- the shared store: two readers in each of production's and the test instance's, made by the library itself in a process of its own
file_put_contents("$sb/seed.php", <<<'PHP'
<?php
[, $lib, $root, $key] = $argv;
require $lib . '/mindsuite-auth.php';
$out = [];
foreach (['prod', 'test'] as $env) {
    $cfg = msa_config($env, $key, $root);
    $cfg['invite_code'] = '5678';
    @mkdir($cfg['data_dir'], 0700, true);
    msa_store_write($cfg, ['version' => 1, 'accounts' => [], 'sessions' => [], 'passkeys' => [], 'challenges' => []]);
    foreach (['alex', 'sam'] as $name) {
        if (!msa_signup($cfg, $name, $name . '@example.invalid', $name . '-password-1', '5678')) { fwrite(STDERR, "signup $name failed\n"); exit(1); }
        $out[$env][$name] = msa_login($cfg, $name, $name . '-password-1', 'Firefox', '203.0.113.1');
    }
    // What a phone holds: a token scoped to CalMind. It must never open this app, as a bearer or as a cookie.
    $out[$env]['alex-calmind'] = msa_login($cfg, 'alex', 'alex-password-1', 'phone', '203.0.113.1', 'calmind');
}
echo json_encode($out);
PHP);
$seedProc = proc_open([PHP_BINARY, ...sl_php_flags("$sb/seed.err"), "$sb/seed.php", $lib, "$sb/acct/protected", $F['key']],
    [0 => ['file', PHP_OS_FAMILY === 'Windows' ? 'NUL' : '/dev/null', 'r'], 1 => ['pipe', 'w'], 2 => ['redirect', 1]], $seedPipes);
$seeded = is_resource($seedProc) ? (string) stream_get_contents($seedPipes[1]) : '';
if (is_resource($seedProc)) { fclose($seedPipes[1]); proc_close($seedProc); }
$tok = json_decode($seeded, true);
$haveTokens = is_array($tok) && isset($tok['prod']['alex']['token'], $tok['prod']['sam']['token'], $tok['prod']['alex-calmind']['token'], $tok['test']['alex']['token']);
t('the shared store is seeded by the library (two readers, a phone token, a test instance)', function () use ($haveTokens, $seeded) { ok($haveTokens, 'seed said: ' . substr($seeded, 0, 300)); });

if ($haveTokens) {
$web = fn(string $who) => 'MSSESS=' . $tok['prod'][$who]['token'];

// A legacy PHP session of the reader's, written the way PHP stores one: the second door a shared instance must keep shut.
$legacyId = bin2hex(random_bytes(16));
file_put_contents("$sb/sessions/sess_$legacyId", 'user|s:4:"alex";csrf|s:32:"' . bin2hex(random_bytes(16)) . '";rm_greeted|b:1;');

try {
    $main = sl_start('main', $lib, "$sb/data-main"); $F['port'] = $main;
    $dataMain = "$sb/data-main";
    $legacyData = "$sb/data";
    $old = sl_start('older', $oldLib, "$sb/data"); $odd = sl_start('odd', $oddLib, "$sb/data");
    $nolib = sl_start('nolib', "$sb/no-such-library", "$sb/data"); $nodoor = sl_start('nodoor', $noDoorLib, "$sb/data"); $noconf = sl_start('noconf', $noConfLib, "$sb/data");
    sl_config($lib); sl_config($oldLib); sl_config($oddLib); sl_config($noDoorLib);       // $noConfLib gets none

    // Every mode that used to be the legacy sign-in is now a 503: no form, no session of ours, CalMind never asked.
    $legacy = function (string $why, int $port) {
        $before = mock_calls();
        $r = sh($port, 'GET', '/');
        ok($r['status'] === 503 && $r['location'] === null && !str_contains($r['body'], 'bm_pass') && !isset($r['cookies']['BMSESS']), "$why: the page is a 503, no form, no session (got {$r['status']})");
        $in = sh($port, 'POST', '/', [FORM], http_build_query(['bm_user' => 'alex', 'bm_pass' => 'readerpw']));
        ok($in['status'] === 503 && !isset($in['cookies']['BMSESS']) && mock_calls() === $before, "$why: a posted password signs nobody in and CalMind is not asked (got {$in['status']})");
    };
    t('off (503): the instance is off (no instance is switched on)', function () use ($legacy, $lib, $main) { sl_config($lib, ['mindsuite_auth_instances' => []]); $legacy('off', $main); });
    t('off (503): ReadMind is held (the list, mixed case, among other apps)', function () use ($legacy, $lib, $main) {
        foreach ([['readmind'], ['ReadMind'], ['planmind', 'readmind', 'calmind']] as $held) {
            sl_config($lib, ['mindsuite_auth_hold' => ['prod' => $held]]);
            $legacy('held ' . implode(',', $held), $main);
        }
    });
    t('off (503): a malformed hold holds every app', function () use ($legacy, $lib, $main) {
        foreach (['readmind', ['readmind'], ['prod' => 'readmind'], ['prod' => [1]]] as $bad) {
            sl_config($lib, ['mindsuite_auth_hold' => $bad]);
            $legacy('malformed hold ' . json_encode($bad), $main);
        }
    });
    t('off (503): only another instance is switched on', function () use ($legacy, $lib, $main) { sl_config($lib, ['mindsuite_auth_instances' => ['test', 'dev']]); $legacy('another instance', $main); });
    t('off (503): a site library older than the door', function () use ($legacy, $old) { $legacy('older library', $old); });

    // ---- 2. shared, no session
    t('shared, no session: a page redirects to the account page, with nothing of ours behind it', function () use ($lib, $main, $dataMain) {
        sl_config($lib);
        $before = mock_calls();
        foreach (['/', '/?book=abc&shelf=want', '/index.php', '/?action=search&q=x', '/?logout'] as $path) {
            $r = sh($main, 'GET', $path);
            ok($r['status'] === 303 && $r['location'] === '/account/?next=%2FReadMind%2F', "GET $path: 303 to the account page (got {$r['status']} " . ($r['location'] ?? '-') . ')');
            ok($r['cookies'] === [] && !str_contains($r['body'], 'bm_pass') && !str_contains($r['body'], 'Sign in with your CalMind') && !str_contains($r['body'], '"results"'),
               "GET $path: no cookie, no form, no search result");
            ok(str_contains(implode(',', $r['headers']['cache-control'] ?? []), 'no-store'), "GET $path: kept out of caches");
        }
        $r = sh($main, 'GET', '/ReadMind/deep/page?x=1', ['Host: attacker.example', 'X-Forwarded-Host: attacker.example']);
        ok($r['location'] === '/account/?next=%2FReadMind%2Fdeep%2F', 'the return target is this site\'s own path, whatever Host says (got ' . ($r['location'] ?? '-') . ')');
        $r = sh($main, 'GET', '/%2e%2e/x/');
        ok(!str_starts_with((string) $r['location'], '//') && ($r['status'] === 303 || $r['status'] === 404), 'an odd path never makes a protocol-relative target');
        ok(mock_calls() === $before, 'CalMind was not asked anything');
        ok(glob("$dataMain/*.json") === [] && !is_file("$dataMain/.datakey"), 'and no data was read or written');
    });
    t('shared, no session: a background call gets 401 JSON, never a redirect', function () use ($main) {
        $r = sh($main, 'POST', '/', [FORM, 'X-Requested-With: XMLHttpRequest'], http_build_query(['action' => 'set_book_theme', 'theme' => 'sage', 'csrf' => 'x']));
        $j = json_decode($r['body'], true);
        ok($r['status'] === 401 && is_array($j) && ($j['ok'] ?? null) === false && ($j['signin'] ?? '') === '/account/?next=%2FReadMind%2F' && $r['location'] === null, "got {$r['status']}: " . substr($r['body'], 0, 150));
        $r = sh($main, 'GET', '/?action=search&q=dune', ['Accept: application/json']);
        ok($r['status'] === 401 && !str_contains($r['body'], '"results"'), 'the search is behind the gate too');
    });
    t('shared: a password posted to the page is never looked at', function () use ($main, $lib) {
        $before = mock_calls();
        $r = sh($main, 'POST', '/', [FORM], http_build_query(['bm_user' => 'alex', 'bm_pass' => 'readerpw']));
        ok($r['status'] === 303 && $r['cookies'] === [] && mock_calls() === $before, "no sign-in here, CalMind not asked (got {$r['status']}, calls " . (mock_calls() - $before) . ')');
        $r = sh($main, 'POST', '/', [FORM, 'Cookie: ' . 'MSSESS=' . str_repeat('a', 64)], http_build_query(['bm_user' => 'alex', 'bm_pass' => 'readerpw']));
        ok($r['status'] === 303 && mock_calls() === $before, 'nor with a made-up session cookie');
    });

    // ---- 3a. the shelf itself, behind the shared sign-in (req() on the main server, alex's shared session in the jar)
    $GLOBALS['PORT'] = $main; $GLOBALS['dataDir'] = $dataMain;
    $alexJar = ['MSSESS' => $tok['prod']['alex']['token']];
    /** The CSRF token the page embeds in its first form. */
    function page_csrf(string $html): string
    {
        ok(preg_match('/name="csrf" value="([a-f0-9]{32,})"/', $html, $m) === 1, 'the page carries a CSRF token');
        return $m[1];
    }

    /** Empty the app's data directory of shelves and prefs (the key file stays, or nothing already written would read back). */
    function reset_shelves(): void { global $dataDir; foreach (glob("$dataDir/*.json") ?: [] as $f) { unlink($f); } }

    /** Write alex's shelf of $n books, each with an Open Library cover id (and every third one rated), from a process of its own. */
    function seed_many(int $n): array
    {
        global $ROOT, $dataDir;
        $code = 'require ' . var_export("$ROOT/lib/app.php", true) . '; $b = []; for ($i = 0; $i < ' . $n . '; $i++) { $b[] = ["id" => sprintf("b%04d", $i), "title" => "Title $i", "author" => "Author $i", "cover" => 1000 + $i, "rating" => $i % 3 === 0 ? 4 : 0, "created" => 1700000000 + $i, "updated" => 1700000000 + $i]; }'
              . ' store_write(user_data_file(app_config()["data_dir"], "books", "alex"), $b);';
        php_code($code, ['READMIND_TEST_DATA' => $dataDir]);
        return array_map(fn($i) => sprintf('b%04d', $i), range(0, $n - 1));
    }

    t('a signed-in reader can post an action: the page redirects back to itself, not a fatal', function () use ($dataMain, $alexJar) {
        $jar = $alexJar;
        $csrf = page_csrf(req('GET', '/', [], $jar)['body']);
        // A plain form post: add a book, expect POST -> redirect -> GET back to the shelf.
        $r = req('POST', '/', ['csrf' => $csrf, 'action' => 'add_book', 'title' => 'Dune', 'author' => 'F. Herbert'], $jar);
        ok($r['status'] === 302, "add_book redirects (got {$r['status']}: " . substr(strip_tags($r['body']), 0, 120) . ')');
        $shelf = req('GET', '/?shelf=library', [], $jar);
        has('Dune', $shelf['body'], 'the new book is on the shelf');
        ok(is_file("$dataMain/books-alex.json"), 'and filed under the reader');
    });
    t('the background theme post answers JSON', function () use ($dataMain, $alexJar) {
        $jar = $alexJar;
        $csrf = page_csrf(req('GET', '/', [], $jar)['body']);
        $xhr = ['csrf' => $csrf, 'action' => 'set_book_theme', 'theme' => 'sage'];
        $r = req('POST', '/', $xhr, $jar, ['X-Requested-With: XMLHttpRequest', 'X-CSRF-Token: ' . $csrf]);   // as the page's fetch() sends it
        ok($r['status'] === 200 && trim($r['body']) === '{"ok":true,"theme":"sage"}', "theme pick answers JSON (got {$r['status']}: " . substr($r['body'], 0, 120) . ')');
        ok(is_file("$dataMain/prefs-alex.json"), 'and is remembered in the reader\'s prefs file');
    });
    t('a post with a wrong CSRF token is still refused', function () use ($alexJar) {
        $jar = $alexJar;
        $r = req('POST', '/', ['csrf' => str_repeat('0', 32), 'action' => 'add_book', 'title' => 'Nope'], $jar);
        ok($r['status'] === 403, "refused by the shared write guard (got {$r['status']})");
    });
    t('a shelf renders every book, with lazy covers and cards the browser may skip while offscreen', function () use ($dataMain, $alexJar) {
        reset_shelves();
        $ids = seed_many(60);
        $jar = $alexJar;
        foreach (['/?shelf=library', '/?shelf=read'] as $path) {
            $page = req('GET', $path, [], $jar)['body'];
            $want = $path === '/?shelf=read' ? 20 : 60;
            ok(substr_count($page, 'class="bookcard"') === $want, "$path: every book is a card in the page, not a page of them ($want)");
            preg_match_all('#<img src="https://covers\.openlibrary\.org/[^"]+"[^>]*>#', $page, $imgs);
            ok(count($imgs[0]) === $want, "$path: one cover image per card");
            foreach ($imgs[0] as $img) {
                ok(str_contains($img, 'loading="lazy"') && str_contains($img, 'decoding="async"') && str_contains($img, 'width="') && str_contains($img, 'height="'),
                   "$path: a cover is lazy, async-decoded and sized: $img");
            }
            ok(!str_contains($page, 'loading="eager"'), "$path: no cover is forced eager");
            // Every card still has its own delete form: the four fields, and a button that needs the second press.
            ok(substr_count($page, 'name="action" value="delete_book"') === $want, "$path: every card keeps its own delete form");
        }
        $page = req('GET', '/?shelf=library', [], $jar)['body'];
        foreach ($ids as $id) { has('data-id="' . $id . '"', $page, 'a book is missing from the page'); }
        // Cards a viewer cannot see cost no layout, and still keep their padding for the cover's shadow.
        has('content-visibility: auto', $page, 'cards are skipped while offscreen');
        ok(preg_match('/\.bookcard \{[^}]*contain-intrinsic-block-size: auto \d+px/s', $page) === 1, 'with a size estimate to hold the scrollbar steady');
        ok(preg_match('/\.bookcard \{[^}]*padding: 12px 12px 0; margin: -12px -12px 0;/s', $page) === 1, 'and room for the drop shadow that paint containment would clip');
        ok(!str_contains($page, "forEach(a => {\n    a.addEventListener('click', e => { if (document.body.classList.contains('editing'))"), 'no listener per book link');
    });
    t('a card\'s delete form deletes exactly one book, and only on the confirmed press', function () use ($dataMain, $alexJar) {
        reset_shelves(); seed_many(5);
        $jar = $alexJar;
        $page = req('GET', '/?shelf=library', [], $jar)['body'];
        $csrf = page_csrf($page);
        // The four fields a card's form sends for b0002.
        $fields = ['csrf' => $csrf, 'action' => 'delete_book', 'shelf' => 'library', 'book' => 'b0002'];
        $r = req('POST', '/', $fields, $jar);
        ok($r['status'] === 302, 'an unconfirmed press redirects');
        ok(str_contains(req('GET', '/?shelf=library', [], $jar)['body'], 'data-id="b0002"'), 'and deletes nothing');
        $r = req('POST', '/', $fields + ['confirm' => '1', 'edit' => '1'], $jar);
        ok($r['status'] === 302, 'the confirmed press redirects');
        $page = req('GET', '/?shelf=library', [], $jar)['body'];
        ok(!str_contains($page, 'data-id="b0002"'), 'and removes that book');
        foreach (['b0000', 'b0001', 'b0003', 'b0004'] as $id) { has('data-id="' . $id . '"', $page, 'the other books stay'); }
    });

    // ---- 3b. the store never loses a shelf: a file that cannot be read is refused, never treated as empty
    /** Write one of alex's files with the app's own store, from a process of its own. */
    function put_store(string $base, array $data): string
    {
        global $ROOT, $dataDir;
        $code = 'require ' . var_export("$ROOT/lib/app.php", true) . '; store_write(user_data_file(app_config()["data_dir"], ' . var_export($base, true) . ', "alex"), json_decode(' . var_export(json_encode($data), true) . ', true));';
        $said = php_code($code, ['READMIND_TEST_DATA' => $dataDir]);
        ok($said === '', "the store wrote $base: $said");
        return "$dataDir/$base-alex.json";
    }
    /** What is stored, decrypted here from first principles (the format every deployed version reads), not with the app's code. */
    function raw_store(string $base): mixed
    {
        global $dataDir;
        $raw = (string) file_get_contents("$dataDir/$base-alex.json");
        ok(str_starts_with($raw, 'ENC1:'), "$base is encrypted at rest");
        $blob = (string) base64_decode(substr($raw, 5), true);
        $key = hash('sha256', trim((string) file_get_contents("$dataDir/.datakey")), true);
        return json_decode((string) openssl_decrypt(substr($blob, 16), 'aes-256-cbc', $key, OPENSSL_RAW_DATA, substr($blob, 0, 16)), true);
    }
    $book = fn(string $id, array $over = []) => $over + ['id' => $id, 'title' => "Title $id", 'author' => 'A', 'rating' => 0, 'created' => 1700000000, 'updated' => 1700000000];
    $note = fn(string $id, array $over = []) => $over + ['id' => $id, 'title' => "Note $id", 'body' => '<div>text</div>', 'created' => 1700000000, 'updated' => 1700000000];
    $xhr = function (array $fields, ?int $port = null) use ($alexJar, $main): array {
        $jar = $alexJar; $cookie = 'Cookie: MSSESS=' . $jar['MSSESS'];
        static $csrf = null;
        if ($csrf === null) { reset_shelves(); $csrf = page_csrf(sh($main, 'GET', '/', [$cookie])['body']); }
        $r = sh($port ?? $main, 'POST', '/', [FORM, $cookie, 'Origin: https://seancheren.com', 'X-Requested-With: XMLHttpRequest', "X-CSRF-Token: $csrf"], http_build_query(['csrf' => $csrf] + $fields));
        return $r + ['json' => json_decode($r['body'], true), 'csrf' => $csrf];
    };
    $xhr(['action' => 'set_book_theme', 'theme' => 'sage']);

    t('a damaged shelf or notes file is refused on every path and keeps its bytes', function () use ($book, $note, $xhr, $alexJar, $main) {
        $cookie = 'Cookie: MSSESS=' . $alexJar['MSSESS'];
        foreach (['books', 'booknotes'] as $base) {
            reset_shelves();
            put_store('books', [$book('b1'), $book('b2')]); put_store('booknotes', ['b1' => [$note('n1')], 'b2' => [$note('n2')]]);
            $file = $GLOBALS['dataDir'] . "/$base-alex.json"; $good = (string) file_get_contents($file);
            $damage = ['cut short' => substr($good, 0, -40), 'empty' => '', 'not base64' => 'ENC1:!!!!', 'another key' => 'ENC1:' . base64_encode(random_bytes(80)), 'cut plain JSON' => '[{"id":"b1"'];
            foreach ($damage as $why => $bytes) {
                file_put_contents($file, $bytes);
                $r = sh($main, 'GET', $base === 'books' ? '/' : '/?book=b1', [$cookie]);
                ok($r['status'] === 503 && !str_contains($r['body'], 'class="bookcard"'), "$base $why: the page is a 503, not an empty shelf (got {$r['status']})");
                $r = $xhr(['action' => 'save_note', 'ajax' => '1', 'book' => 'b1', 'id' => 'n1', 'title' => 'T', 'body' => '<div>new</div>']);
                ok($r['status'] === 503 && ($r['json']['ok'] ?? null) === false, "$base $why: a save is refused as JSON (got {$r['status']}: " . substr($r['body'], 0, 80) . ')');
                if ($base === 'books') { ok($xhr(['action' => 'add_book', 'title' => 'New'])['status'] === 503, "$why: adding a book is refused"); }
                clearstatcache(); ok(file_get_contents($file) === $bytes, "$base $why: the damaged file is left exactly as it was");
            }
        }
        reset_shelves(); file_put_contents($GLOBALS['dataDir'] . '/prefs-alex.json', 'ENC1:broken');
        ok(sh($main, 'GET', '/', [$cookie])['status'] === 200, 'a damaged colour theme never closes the shelf');
    });
    t('files from the deployed version still read, plain JSON included', function () use ($alexJar, $main) {
        reset_shelves(); $cookie = 'Cookie: MSSESS=' . $alexJar['MSSESS']; $dir = $GLOBALS['dataDir'];
        $json = '[{"id":"b9","title":"Older Dune","rating":0}]'; $iv = random_bytes(16);
        $key = hash('sha256', trim((string) file_get_contents("$dir/.datakey")), true);
        foreach (['ENC1:' . base64_encode($iv . openssl_encrypt($json, 'aes-256-cbc', $key, OPENSSL_RAW_DATA, $iv)), "\n$json"] as $bytes) {
            file_put_contents("$dir/books-alex.json", $bytes);
            has('Older Dune', sh($main, 'GET', '/', [$cookie])['body'], 'the older file opens');
        }
        put_store('books', [['id' => 'b1', 'title' => 'Dune']]);
        ok(raw_store('books') === [['id' => 'b1', 'title' => 'Dune']], 'and what is written now is the same format');
        ok(glob("$dir/*.tmp") === [] , 'no temporary file is left behind');
    });
    t('the data key is made once, and never replaced while files depend on it', function () use ($ROOT) {
        $dir = $GLOBALS['TMP'] . '/keys'; @mkdir($dir, 0700, true);
        $run = fn(string $php) => php_code('require ' . var_export("$ROOT/lib/app.php", true) . '; try { ' . $php . ' } catch (Throwable $e) { echo "refused"; }', ['READMIND_TEST_DATA' => $dir], true);
        // Eight first requests at once: one key, and every file reads back.
        $null = PHP_OS_FAMILY === 'Windows' ? 'NUL' : '/dev/null'; $procs = [];
        for ($i = 0; $i < 8; $i++) {
            $code = 'require ' . var_export("$ROOT/lib/app.php", true) . "; store_write('$dir/books-u$i.json', [['id' => '$i']]);";
            $procs[] = proc_open([PHP_BINARY, '-r', $code], [0 => ['file', $null, 'r'], 1 => ['file', $null, 'w'], 2 => ['file', $null, 'w']], $x, null, ['READMIND_TEST_DATA' => $dir] + getenv());
        }
        foreach ($procs as $p) { proc_close($p); }
        for ($i = 0; $i < 8; $i++) { ok($run("echo json_encode(store_read('$dir/books-u$i.json'));") === "[{\"id\":\"$i\"}]", "file $i of eight made at once reads back"); }
        $files = array_map('md5_file', glob("$dir/*.json"));
        foreach (['', "  \n"] as $bad) {
            file_put_contents("$dir/.datakey", $bad);
            ok($run("store_write('$dir/books-u1.json', []); echo 'wrote';") === 'refused', 'an empty key refuses a write');
            ok($run("store_read('$dir/books-u1.json'); echo 'read';") === 'refused', 'and a read');
            ok(file_get_contents("$dir/.datakey") === $bad, 'and is not replaced');
        }
        unlink("$dir/.datakey");
        ok($run("store_write('$dir/books-u9.json', []); echo 'wrote';") === 'refused' && !is_file("$dir/.datakey"), 'a missing key is not made anew beside files it once opened');
        ok(array_map('md5_file', glob("$dir/*.json")) === $files, 'and no file changed');
        rm_rf($dir);
    });
    t('a reader beside a writer sees the old file or the new one, never an empty shelf', function () use ($ROOT) {
        $dir = $GLOBALS['TMP'] . '/race'; @mkdir($dir, 0700, true); $env = ['READMIND_TEST_DATA' => $dir] + getenv();
        $null = PHP_OS_FAMILY === 'Windows' ? 'NUL' : '/dev/null'; $lib = 'require ' . var_export("$ROOT/lib/app.php", true) . '; ';
        php_code($lib . "store_write('$dir/books-x.json', array_fill(0, 40, str_repeat('x', 100000)));", ['READMIND_TEST_DATA' => $dir]);
        $w = proc_open([PHP_BINARY, '-r', $lib . "for (\$i = 0; \$i < 60; \$i++) { store_write('$dir/books-x.json', array_fill(0, 40, str_repeat('y', 100000))); }"], [0 => ['file', $null, 'r'], 1 => ['file', $null, 'w'], 2 => ['file', $null, 'w']], $x, null, $env);
        $size = filesize("$dir/books-x.json"); $n = 0; $bad = 0; $end = microtime(true) + 2.5;
        while (microtime(true) < $end) { $n++; $h = fopen("$dir/books-x.json", 'rb'); $now = fstat($h)['size']; fclose($h); if ($now !== $size) { $bad++; } }
        $said = "$bad bad of $n";
        proc_terminate($w); proc_close($w); rm_rf($dir);
        ok(str_starts_with($said, '0 bad of '), "every read was whole (got $said)");
    });
    t('simultaneous saves from one reader all land', function () use ($book, $note, $xhr, $alexJar, $lib, $dataMain) {
        if (PHP_OS_FAMILY === 'Windows') { echo "      (skipped: PHP's built-in server has no workers on Windows)\n"; return; }
        putenv('PHP_CLI_SERVER_WORKERS=6'); $port = sl_start('workers', $lib, $dataMain); putenv('PHP_CLI_SERVER_WORKERS');
        reset_shelves(); $ids = array_map(fn($i) => "b$i", range(0, 11)); $csrf = $xhr(['action' => 'set_book_theme', 'theme' => 'sage'])['csrf'];
        put_store('books', array_map(fn($id) => $book($id), $ids)); put_store('booknotes', array_combine($ids, array_map(fn($id) => [$note("n$id")], $ids)));
        for ($round = 1; $round <= 5; $round++) {
            $m = curl_multi_init(); $hs = [];
            foreach ($ids as $i => $id) {
                $f = $i % 2 ? ['action' => 'set_rating', 'book' => $id, 'rating' => $round] : ['action' => 'save_note', 'ajax' => '1', 'book' => $id, 'id' => "n$id", 'title' => 'T', 'body' => "<div>round $round</div>"];
                $h = curl_init("http://127.0.0.1:$port/");
                curl_setopt_array($h, [CURLOPT_RETURNTRANSFER => true, CURLOPT_POSTFIELDS => http_build_query(['csrf' => $csrf] + $f), CURLOPT_HTTPHEADER => ['Cookie: MSSESS=' . $alexJar['MSSESS'], 'Origin: https://seancheren.com', 'X-Requested-With: XMLHttpRequest', "X-CSRF-Token: $csrf"]]);
                curl_multi_add_handle($m, $h); $hs[] = $h;
            }
            do { curl_multi_exec($m, $on); curl_multi_select($m, 0.05); } while ($on);
            foreach ($hs as $h) { ok(str_contains((string) curl_multi_getcontent($h), '"ok":true'), 'each save answers ok: ' . substr((string) curl_multi_getcontent($h), 0, 100)); }
            $books = array_column(raw_store('books'), 'rating', 'id'); $notes = raw_store('booknotes');
            foreach ($ids as $i => $id) { ok($i % 2 ? $books[$id] === $round : ($notes[$id][0]['body'] ?? '') === "<div>round $round</div>", "round $round: the save to $id is stored"); }
        }
    });
    t('a lock that cannot be taken refuses the save', function () use ($book, $xhr) {
        reset_shelves(); $file = put_store('books', [$book('b1')]); $before = md5_file($file);
        $lock = $GLOBALS['dataDir'] . '/.lock-alex'; @unlink($lock); mkdir($lock);
        $r = $xhr(['action' => 'set_rating', 'book' => 'b1', 'rating' => 3]);
        rmdir($lock);
        ok($r['status'] === 503 && ($r['json']['ok'] ?? null) === false && md5_file($file) === $before, "refused, nothing written (got {$r['status']})");
    });

    // ---- 3c. a save says Saved only when the words are stored
    t('a change to a book or note that is gone is refused, and an odd id wipes nothing', function () use ($book, $note, $xhr) {
        reset_shelves(); $books = put_store('books', [$book('b1')]); $notes = put_store('booknotes', ['b1' => [$note('n1')]]); $was = [md5_file($books), md5_file($notes)];
        foreach ([['action' => 'set_rating', 'book' => 'gone', 'rating' => 4], ['action' => 'set_want', 'book' => 'gone', 'value' => '1'], ['action' => 'reorder_notes', 'book' => "b\xff1", 'order' => '[]'],
                  ['action' => 'save_note', 'ajax' => '1', 'book' => 'b1', 'id' => 'gone', 'title' => 'T', 'body' => 'x'], ['action' => 'save_note', 'ajax' => '1', 'book' => "b\xff1", 'id' => 'n1', 'title' => 'T', 'body' => 'x']] as $f) {
            $r = $xhr($f);
            ok($r['status'] === 404 && ($r['json']['ok'] ?? null) === false && ($r['json']['why'] ?? '') === 'gone', "{$f['action']} is refused as gone (got {$r['status']}: " . substr($r['body'], 0, 80) . ')');
        }
        ok([md5_file($books), md5_file($notes)] === $was, 'and neither file was touched');
    });
    t('a stale copy of a note never replaces a newer one, and the same words twice are fine', function () use ($book, $note, $xhr, $alexJar, $main) {
        reset_shelves(); put_store('books', [$book('b1')]); put_store('booknotes', ['b1' => [$note('n1')]]);
        $page = sh($main, 'GET', '/?book=b1&note=n1', ['Cookie: MSSESS=' . $alexJar['MSSESS']])['body'];
        ok(preg_match('/data-rev="([a-f0-9]{16,})"/', $page, $m) === 1, 'the editor knows which copy it opened'); $rev = $m[1];
        $save = fn(string $body, string $rev, array $more = []) => $xhr(['action' => 'save_note', 'ajax' => '1', 'book' => 'b1', 'id' => 'n1', 'title' => 'Note n1', 'section' => '', 'body' => $body, 'rev' => $rev] + $more);
        $a = $save('<div>laptop</div>', $rev);
        ok($a['status'] === 200 && ($a['json']['rev'] ?? $rev) !== $rev, 'the first save lands and answers the new copy');
        $b = $save('<div>old phone tab</div>', $rev);
        ok($b['status'] === 409 && ($b['json']['why'] ?? '') === 'stale', "the stale save is refused (got {$b['status']})");
        ok(raw_store('booknotes')['b1'][0]['body'] === '<div>laptop</div>', 'and the newer words stay');
        ok($save('<div>laptop</div>', $rev)['status'] === 200, 'a repeat of what is stored is not a conflict');
        // Leaving while a save is still on its way: the last one names the words that save carries.
        $c = $save('<div>laptop, more</div>', $rev, ['prev' => [['title' => 'Note n1', 'section' => '', 'body' => '<div>never arrived</div>'], ['title' => 'Note n1', 'section' => '', 'body' => '<div>laptop</div>']]]);
        ok($c['status'] === 200 && raw_store('booknotes')['b1'][0]['body'] === '<div>laptop, more</div>', 'the last words before leaving land after the save before them');
        ok($xhr(['action' => 'save_note', 'ajax' => '1', 'book' => 'b1', 'id' => 'n1', 'title' => 'T', 'body' => '<div>page from before</div>'])['status'] === 200, 'a page opened before this version still saves');
    });
    t('the editor\'s save loop, driven through lost answers, conflicts and leaving', function () use ($ROOT) {
        $node = trim((string) shell_exec(PHP_OS_FAMILY === 'Windows' ? 'where node 2>NUL' : 'command -v node 2>/dev/null'));
        if ($node === '') { echo "      (skipped: no node here)\n"; return; }
        exec('node ' . escapeshellarg("$ROOT/tools/editor-test.mjs") . ' 2>&1', $said, $code);
        ok($code === 0, implode("\n      ", $said));
    });
    t('a long note is stored whole, or refused; it is never cut', function () use ($book, $note, $xhr) {
        reset_shelves(); put_store('books', [$book('b1')]); put_store('booknotes', ['b1' => [$note('n1')]]);
        $long = '<div>' . str_repeat('word ', 30000) . 'THE END</div>';
        ok($xhr(['action' => 'save_note', 'ajax' => '1', 'book' => 'b1', 'id' => 'n1', 'title' => 'T', 'body' => $long])['status'] === 200 && raw_store('booknotes')['b1'][0]['body'] === $long, '150,000 characters are stored whole');
        $r = $xhr(['action' => 'save_note', 'ajax' => '1', 'book' => 'b1', 'id' => 'n1', 'title' => 'T', 'body' => '<div>' . str_repeat('x', 600000) . '</div>']);
        ok($r['status'] === 413 && ($r['json']['why'] ?? '') === 'long' && raw_store('booknotes')['b1'][0]['body'] === $long, "longer than the limit is refused and the stored note kept (got {$r['status']})");
    });
    t('one line with & and < reads the same however often it is opened and saved', function () use ($book, $note, $xhr, $alexJar, $main) {
        reset_shelves(); put_store('books', [$book('b1')]); put_store('booknotes', ['b1' => [$note('n1')]]);
        $body = 'Q&amp;A: 3 &lt; 5';   // what the browser hands over for a typed "Q&A: 3 < 5"
        for ($i = 0; $i < 3; $i++) {
            ok($xhr(['action' => 'save_note', 'ajax' => '1', 'book' => 'b1', 'id' => 'n1', 'title' => 'T', 'body' => $body])['status'] === 200, 'saved');
            $page = sh($main, 'GET', '/?book=b1&note=n1', ['Cookie: MSSESS=' . $alexJar['MSSESS']])['body'];
            ok(preg_match('#<div class="rt-body"[^>]*>(.*?)</div>\s*<input type="hidden" class="rt-value"#s', $page, $m) === 1, 'the note opens'); $body = $m[1];
            ok(html_entity_decode(strip_tags($body)) === 'Q&A: 3 < 5', "open $i shows what was typed (got $body)");
        }
        put_store('booknotes', ['b1' => [$note('n1', ['body' => "old plain\nQ&A"])]]);
        has("old plain<br>\nQ&amp;A", sh($main, 'GET', '/?book=b1&note=n1', ['Cookie: MSSESS=' . $alexJar['MSSESS']])['body'], 'an old plain-text note still opens as text');
        reset_shelves();
    });

    // ---- 3. shared, a session
    t('shared, a session: the shelf opens for the account, with Account, Settings, Sign out and no PHP session of ours', function () use ($main, $web) {
        $r = sh($main, 'GET', '/', ["Cookie: {$web('alex')}"]);
        ok($r['status'] === 200 && str_contains($r['body'], '<span class="ms-app-account-label">alex</span>'), "the page opens for alex (got {$r['status']})");
        ok(str_contains($r['body'], '<header class="ms-app-bar">')
           && preg_match('#<link rel="stylesheet" href="/ReadMind/suite-topbar.css\?v=[a-f0-9]{16}">#', $r['body']) === 1
           && preg_match('#<script defer src="/ReadMind/suite-topbar.js\?v=[a-f0-9]{16}"></script>#', $r['body']) === 1,
           'the app bar uses the versioned same-origin shared styles and menu controller');
        ok(preg_match('#href="/account/\?next=%2FReadMind%2F">Account</a>.*?>Settings</button>.*?>Sign out</button>#s', $r['body']) === 1,
           'the username menu uses the shared Account, Settings, Sign out order and returns here');
        ok(!isset($r['cookies']['BMSESS']) && !preg_grep('/^BMSESS|^PHPSESSID/', array_keys($r['cookies'])), 'no PHP session cookie of ours');
        ok(str_contains(implode(',', $r['headers']['cache-control'] ?? []), 'no-store') && !str_contains($r['body'], 'Sign in with your CalMind'), 'kept out of caches, no form');
        ok(!str_contains($r['body'], '?logout') && preg_match('#<form method="post" action="/account/">\s*<input type="hidden" name="action" value="logout">\s*<input type="hidden" name="next" value="/account/\?next=%2FReadMind%2F">\s*<input type="hidden" name="csrf" value="[a-f0-9]{32,}">#', $r['body']) === 1,
           'Sign out is a post to the account page, returning to the sign-in that comes back here');
        ok(str_contains($r['body'], 'your MindSuite account') && !str_contains($r['body'], 'Password changes live in CalMind'), 'and the settings window says whose account it is');
        $xhrs = substr_count($r['body'], "'X-Requested-With': 'XMLHttpRequest'");
        ok($xhrs >= 3 && substr_count($r['body'], "'X-Requested-With': 'XMLHttpRequest', 'X-CSRF-Token': ") === $xhrs, "every background post the page makes ($xhrs) sends the token header");
        ok(!isset($r['cookies']['RMGREET']) && stripos($r['body'], 'lovebanner') === false && stripos($r['body'], 'love you') === false, 'and no greeting');
    });
    t('shared, a session: posts need the session\'s token, from the form field or (background posts) the header', function () use ($main, $web, $dataMain) {
        $cookie = "Cookie: {$web('alex')}"; $origin = 'Origin: https://seancheren.com';
        $csrf = page_csrf(sh($main, 'GET', '/', [$cookie])['body']);
        $form = fn(array $f) => http_build_query($f);
        // A form post: POST -> redirect -> GET, filed under the account.
        $r = sh($main, 'POST', '/', [FORM, $cookie, $origin], $form(['csrf' => $csrf, 'action' => 'add_book', 'title' => 'Dune']));
        ok($r['status'] === 302 && $r['location'] === '/?shelf=library', "add_book redirects back to the shelf (got {$r['status']} " . ($r['location'] ?? '-') . ': ' . substr(strip_tags($r['body']), 0, 100) . ')');
        ok(is_file("$dataMain/books-alex.json") && str_contains(sh($main, 'GET', '/?shelf=library', [$cookie])['body'], 'Dune'), 'the book is on alex\'s shelf');
        ok(!str_contains(sh($main, 'GET', '/', ["Cookie: {$web('sam')}"])['body'], 'Dune') && !is_file("$dataMain/books-sam.json"), 'and not on anyone else\'s');
        // A background post: the page\'s script sends the header.
        $xhr = [FORM, $cookie, $origin, 'X-Requested-With: XMLHttpRequest'];
        $r = sh($main, 'POST', '/', [...$xhr, "X-CSRF-Token: $csrf"], $form(['csrf' => $csrf, 'action' => 'set_book_theme', 'theme' => 'sage']));
        ok($r['status'] === 200 && trim($r['body']) === '{"ok":true,"theme":"sage"}', "theme pick with the header answers JSON (got {$r['status']}: " . substr($r['body'], 0, 100) . ')');
        ok(is_file("$dataMain/prefs-alex.json"), 'and is remembered');
        // A multipart post (the note autosave): the form field is enough.
        $boundary = 'b' . bin2hex(random_bytes(6));
        $multi = "--$boundary\r\nContent-Disposition: form-data; name=\"csrf\"\r\n\r\n$csrf\r\n--$boundary\r\nContent-Disposition: form-data; name=\"action\"\r\n\r\nset_book_theme\r\n--$boundary\r\nContent-Disposition: form-data; name=\"theme\"\r\n\r\nplum\r\n--$boundary--\r\n";
        $r = sh($main, 'POST', '/', ["Content-Type: multipart/form-data; boundary=$boundary", $cookie, $origin], $multi);
        ok($r['status'] === 302, "a multipart post with the token field goes through (got {$r['status']}: " . substr($r['body'], 0, 100) . ')');
        // What must be refused, each on its own.
        $bad = [
            'a form post with no token'                  => [[FORM, $cookie, $origin], $form(['action' => 'add_book', 'title' => 'X1'])],
            'a form post with another token'             => [[FORM, $cookie, $origin], $form(['csrf' => str_repeat('0', 64), 'action' => 'add_book', 'title' => 'X2'])],
            'a background post with the token only in the body' => [[...$xhr], $form(['csrf' => $csrf, 'action' => 'set_book_theme', 'theme' => 'dusk'])],
            'a background post with another token'       => [[...$xhr, 'X-CSRF-Token: ' . str_repeat('1', 64)], $form(['action' => 'set_book_theme', 'theme' => 'dusk'])],
            'a post from another origin'                 => [[FORM, $cookie, 'Origin: https://attacker.example'], $form(['csrf' => $csrf, 'action' => 'add_book', 'title' => 'X3'])],
            'a cross-site post'                          => [[FORM, $cookie, $origin, 'Sec-Fetch-Site: cross-site'], $form(['csrf' => $csrf, 'action' => 'add_book', 'title' => 'X4'])],
        ];
        foreach ($bad as $why => [$headers, $body]) {
            $r = sh($main, 'POST', '/', $headers, $body);
            ok($r['status'] === 403, "$why is refused with 403 (got {$r['status']})");
        }
        $page = sh($main, 'GET', '/?shelf=library', [$cookie])['body'];
        ok(!preg_match('/X[1-4]/', strip_tags($page)) && trim((string) sh($main, 'GET', '/', [$cookie])['status']) === '200', 'and none of them changed anything');
    });
    t('shared, a session: the search is behind the gate and answers once signed in', function () use ($main, $web) {
        $r = sh($main, 'GET', '/?action=search&q=', ["Cookie: {$web('alex')}"]);
        ok($r['status'] === 200 && trim($r['body']) === '{"ok":true,"results":[]}', "got {$r['status']}: " . substr($r['body'], 0, 100));
    });
    t('Open Library being down is said, not shown as no matches', function () use ($web, $lib, $dataMain) {
        foreach (['https_proxy', 'HTTPS_PROXY'] as $v) { putenv("$v=http://127.0.0.1:1"); }   // nothing listens there, so the search cannot leave this machine
        $port = sl_start('offline', $lib, $dataMain);
        foreach (['https_proxy', 'HTTPS_PROXY'] as $v) { putenv($v); }
        $from = microtime(true);
        $r = sh($port, 'GET', '/?action=search&q=dune', ["Cookie: {$web('alex')}"]);
        ok(trim($r['body']) === '{"ok":false,"results":[]}', 'got ' . substr($r['body'], 0, 100));
        ok(microtime(true) - $from < 9, 'and only one wait');
    });
    t('shared: a shelf filed under another case belongs to another account and is not shown (needs a case-sensitive filesystem)', function () use ($main, $web, $dataMain, $ROOT) {
        if (fs_case_insensitive()) { echo "      (skipped: this filesystem cannot hold both spellings; the file name rule is covered above)\n"; return; }
        foreach (glob("$dataMain/*.json") ?: [] as $f) { unlink($f); }
        $code = 'require ' . var_export("$ROOT/lib/app.php", true) . '; store_write(user_data_file(app_config()["data_dir"], "books", "Alex"), [["id" => "s", "title" => "Old Dune", "rating" => 0]]);';
        php_code($code, ['READMIND_TEST_DATA' => $dataMain]);
        $before = md5_file("$dataMain/books-Alex.json");
        $cookie = "Cookie: {$web('alex')}";
        $page = sh($main, 'GET', '/', [$cookie])['body'];
        ok(!str_contains($page, 'Old Dune'), 'alex (lowercase) does not see the mixed-case twin\'s shelf');
        sh($main, 'POST', '/', [FORM, $cookie, 'Origin: https://seancheren.com'], http_build_query(['csrf' => page_csrf($page), 'action' => 'add_book', 'title' => 'Fresh Emma']));
        ok(md5_file("$dataMain/books-Alex.json") === $before, 'and the twin\'s file is untouched by alex\'s writes');
        ok(is_file("$dataMain/books-alex.json") && str_contains(sh($main, 'GET', '/', [$cookie])['body'], 'Fresh Emma'), 'alex has a shelf of its own');
        ok(!str_contains(sh($main, 'GET', '/', ["Cookie: {$web('sam')}"])['body'], 'Old Dune'), 'and sam sees neither');
        foreach (glob("$dataMain/*.json") ?: [] as $f) { unlink($f); }
    });
    t('shared: Sign out is a post, so a GET ?logout ends nothing', function () use ($main, $web) {
        $r = sh($main, 'GET', '/?logout', ["Cookie: {$web('alex')}"]);
        ok($r['status'] === 200 && str_contains($r['body'], '<span class="ms-app-account-label">alex</span>'), 'still signed in after ?logout');
    });
    t('shared: a hold on other apps does not hold ReadMind', function () use ($main, $lib) {
        sl_config($lib, ['mindsuite_auth_hold' => ['prod' => ['calmind', 'planmind'], 'test' => ['readmind']]]);
        ok(sh($main, 'GET', '/')['status'] === 303, 'still the shared sign-in');
        sl_config($lib);
    });

    // ---- 4. shared, no second door
    t('shared: nothing but the shared cookie opens the shelf (a legacy session, bearers, a scoped token, an odd header)', function () use ($main, $tok, $web, $legacyId, $dataMain) {
        $before = mock_calls();
        $attempts = [
            'a legacy PHP session cookie'                  => ["Cookie: BMSESS=$legacyId"],
            'a PHP session cookie on the default name'     => ["Cookie: PHPSESSID=$legacyId"],
            'a CalMind-scoped token as a bearer'           => ['Authorization: Bearer ' . $tok['prod']['alex-calmind']['token']],
            'a full-account token as a bearer'             => ['Authorization: Bearer ' . $tok['prod']['alex']['token']],
            'a scoped token as the cookie'                 => ['Cookie: MSSESS=' . $tok['prod']['alex-calmind']['token']],
            'the shared cookie with an Authorization header' => ["Cookie: {$web('alex')}", 'Authorization: Bearer ' . str_repeat('a', 64)],
            'the test instance\'s cookie'                  => ['Cookie: MSSESS_TEST=' . $tok['test']['alex']['token']],
            'the test instance\'s token as the prod cookie' => ['Cookie: MSSESS=' . $tok['test']['alex']['token']],
        ];
        foreach ($attempts as $why => $headers) {
            $r = sh($main, 'GET', '/', $headers);
            ok($r['status'] === 303 && $r['location'] === '/account/?next=%2FReadMind%2F' && !str_contains($r['body'], 'ReadMind</title>'), "$why opens nothing (got {$r['status']})");
            $p = sh($main, 'POST', '/', [FORM, ...$headers], http_build_query(['csrf' => 'x', 'action' => 'add_book', 'title' => 'Sneaked']));
            ok($p['status'] === 303 || $p['status'] === 401 || $p['status'] === 403, "$why cannot post either (got {$p['status']})");
        }
        ok(mock_calls() === $before, 'CalMind was not asked anything');
        ok(!str_contains((string) json_encode(array_map('file_get_contents', glob("$dataMain/books-*.json") ?: [])), 'Sneaked'), 'and nothing was written');
    });

    // ---- 5. shared, but unable to work
    $closed = function (string $why, int $port, array $headers = [], bool $post = false) {
        $r = $post ? sh($port, 'POST', '/', [FORM, ...$headers], http_build_query(['bm_user' => 'alex', 'bm_pass' => 'readerpw', 'csrf' => 'x', 'action' => 'add_book', 'title' => 'T']))
                   : sh($port, 'GET', '/', $headers);
        ok($r['status'] === 503 && str_contains($r['body'], 'temporarily unavailable'), "$why: 503, unavailable (got {$r['status']}: " . substr($r['body'], 0, 80) . ')');
        ok(!str_contains($r['body'], 'bm_pass') && !str_contains($r['body'], 'Sign in with your CalMind') && !str_contains($r['body'], 'ReadMind</title>') && $r['cookies'] === [] && $r['location'] === null,
           "$why: no form, no shelf, no cookie, no redirect");
    };
    t('shared but unable to work: closed with a logged 503, never the legacy sign-in', function () use ($closed, $main, $lib, $odd, $oddLib, $nolib, $nodoor, $noconf, $web, $sb, $tok) {
        $before = mock_calls();
        // The store is unreadable (damaged), so a presented session cannot be judged.
        $store = "$sb/acct/protected/mindsuite-auth/auth.json"; $keep = file_get_contents($store);
        file_put_contents($store, 'not a store');
        sl_config($lib);
        $closed('damaged store', $main, ["Cookie: {$web('alex')}"]);
        $closed('damaged store, a post', $main, ["Cookie: {$web('alex')}"], true);
        file_put_contents($store, $keep);
        ok(sh($main, 'GET', '/', ["Cookie: {$web('alex')}"])['status'] === 200, 'the restored store opens again (control)');
        // No key for the instance.
        sl_config($lib, [], ['mindsuite_auth_keys']);
        $closed('no key', $main); $closed('no key, with a session', $main, ["Cookie: {$web('alex')}"]);
        sl_config($lib, ['mindsuite_auth_keys' => ['prod' => '']]);
        $closed('an empty key', $main);
        // A configuration for another instance, or one that is not a configuration.
        sl_config($lib, ['base' => '/test']);
        $closed('a configuration for the test instance', $main);
        file_put_contents("$lib/config.php", '<?php return "nope";');
        $closed('a configuration that is not an array', $main);
        file_put_contents("$lib/config.php", '<?php throw new RuntimeException("broken config");');
        $closed('a configuration that throws', $main);
        file_put_contents("$lib/config.php", '<?php this is not php');
        $closed('a configuration that does not parse', $main);
        sl_config($lib);
        // The library is not usable.
        $closed('no site library at the named directory', $nolib);
        $closed('no gate file in the library', $nodoor);
        $closed('no configuration in the library', $noconf);
        // The door answers with something this app cannot use.
        sl_config($oddLib);
        foreach (['{"user":"","csrf":"x"}', '{"user":"alex"}', '{"user":"alex","csrf":""}', '{"user":"Bad Name!","csrf":"x"}', '{"user":"R","csrf":"x"}', '{"csrf":"x"}', '[]', '{"user":["alex"],"csrf":"x"}', '{"user":"alex","csrf":7}'] as $answer) {
            file_put_contents("$oddLib/odd-answer.json", $answer);
            $closed("an unusable door answer $answer", $odd);
        }
        file_put_contents("$oddLib/odd-answer.json", '{"user":"alex","csrf":"' . str_repeat('c', 64) . '"}');
        $r = sh($odd, 'GET', '/');
        ok($r['status'] === 200 && str_contains($r['body'], '<span class="ms-app-account-label">alex</span>'), 'a usable answer opens the shelf (control)');
        file_put_contents("$oddLib/odd-answer.json", 'null');
        $r = sh($odd, 'GET', '/');
        ok($r['status'] === 503 && !str_contains($r['body'], 'bm_pass'), 'and a door that says null (an older library\'s "off") is a 503 too, never a form');
        ok(mock_calls() === $before, 'CalMind was never asked while closed');
        $errors = (string) @file_get_contents("$sb/main.err");
        ok(str_contains($errors, 'ReadMind sign-in unavailable: RuntimeException: the site configuration is for another instance')
            && str_contains($errors, 'broken config') && str_contains($errors, 'not an array'), 'and each refusal is logged with its reason');
    });

    // ---- 6. the sandbox instances. The test mirror finds its lib the host's way, so the instance is driven through the gate alone: a router
    //         script that runs require_login() and says who is signed in, asked with real Host headers and paths.
    t('the sandbox instances: where the redirect and the Sign out form point', function () use ($ROOT, $lib, $tok, $sb) {
        file_put_contents("$sb/router.php", '<?php require ' . var_export("$ROOT/lib/app.php", true) . "; require_login('ReadMind'); header('Content-Type: application/json'); echo json_encode(['user' => current_user(), 'signout' => bm_signout()]);");
        $srv = sl_start('probe', $lib, "$sb/data", "$sb/router.php");
        $ask = fn(string $host, string $uri, array $cookies = []) => sh($srv, 'GET', $uri, ["Host: $host", ...($cookies ? ['Cookie: ' . implode('; ', $cookies)] : [])]);
        $test = ['mindsuite_auth_instances' => ['test'], 'base' => '/test'];
        sl_config($lib, $test);
        $r = $ask('test.seancheren.com', '/ReadMind/');
        ok($r['status'] === 303 && $r['location'] === '/account/?next=%2FReadMind%2F', 'test subdomain, no session: ' . $r['status'] . ' ' . ($r['location'] ?? '-'));
        $r = $ask('seancheren.com', '/test/ReadMind/?book=1');
        ok($r['status'] === 303 && $r['location'] === '/test/account/?next=%2Ftest%2FReadMind%2F', 'test path, no session: ' . $r['status'] . ' ' . ($r['location'] ?? '-'));
        $r = $ask('test.seancheren.com', '/ReadMind/', ['MSSESS_TEST=' . $tok['test']['alex']['token']]);
        $j = json_decode($r['body'], true);
        ok(($j['user'] ?? '') === 'alex' && ($j['signout']['action'] ?? '') === '/account/' && ($j['signout']['next'] ?? '') === '/account/?next=%2FReadMind%2F',
           'test subdomain, a session: ' . substr($r['body'], 0, 200));
        $r = $ask('seancheren.com', '/test/ReadMind/', ['MSSESS_TEST=' . $tok['test']['alex']['token']]);
        $j = json_decode($r['body'], true);
        ok(($j['user'] ?? '') === 'alex' && ($j['signout']['action'] ?? '') === '/test/account/' && ($j['signout']['next'] ?? '') === '/test/account/?next=%2Ftest%2FReadMind%2F',
           'test path, a session: ' . substr($r['body'], 0, 200));
        // Production's cookie opens nothing on the test instance (another store, another key, another cookie name).
        $r = $ask('test.seancheren.com', '/ReadMind/', ['MSSESS=' . $tok['prod']['alex']['token'], 'MSSESS_TEST=' . $tok['prod']['alex']['token']]);
        ok($r['status'] === 303, 'production\'s token opens nothing on test (got ' . $r['status'] . ')');
        sl_config($lib, ['mindsuite_auth_instances' => ['dev'], 'base' => '/dev']);
        $r = $ask('dev.seancheren.com', '/ReadMind/');
        ok($r['status'] === 303 && $r['location'] === '/account/?next=%2FReadMind%2F', 'dev subdomain, no session: ' . $r['status'] . ' ' . ($r['location'] ?? '-'));
        // A production configuration answering for the test host is not believed.
        sl_config($lib);
        $r = $ask('test.seancheren.com', '/ReadMind/');
        ok($r['status'] === 503 && str_contains($r['body'], 'temporarily unavailable'), 'a prod configuration under the test host is refused (got ' . $r['status'] . ')');
        sl_config($lib);
    });
} finally {
    sl_stop_all();
}
}   // $haveTokens
}   // $haveSiteLib

// The shutdown function above stops every server and removes the run directory, on this way out and on every other.

echo "\n────────────────────────────────\n$pass passed, $fail failed\n";
exit($fail === 0 ? 0 : 1);
