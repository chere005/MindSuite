<?php
declare(strict_types=1);

/**
 * The AcctMind doorway — the whole server side of this app.
 *
 * AcctMind stores nothing on the server. Every transaction lives in the
 * browser's own storage, so there is no API here, no database, and no user
 * data for this file to protect. What it does is decide whether to hand over
 * the app at all, and it reuses the live suite's sign-in to decide: the same
 * accounts, the same session cookie, no second password to keep.
 *
 * The suite's one sign-in is the only sign-in (seancheren-site docs/MINDSUITE-LOGIN.md, "The app entry points"):
 * `mss_app_gate('acctmind')` is asked first, on every request. No session ends the request with a 303 to
 * /account/?next=, where the person signs in (this app has no sign-in form of its own and serves no POST); a session of
 * the owner or the partner (the private config's `people`) opens the shell, any other account gets a 403 with only a
 * Sign out form. An instance that is off, AcctMind held, a store that cannot be read, or a site library older than the
 * door (no such function) is a 503: there is no legacy doorway any more, and no PHP session is started or read.
 *
 * What this DOES NOT gate: the JavaScript bundle under _expo/, which Apache
 * serves directly. That is deliberate and safe — the bundle is program text
 * with no data in it, and the ledger it reads is on the visitor's own device.
 * The app SHELL is not in the web root at all (see $shell below), so there is
 * no second door into the page itself.
 *
 * Credential handling is the SUITE's, not this app's. AcctMind never stores a
 * password, never hashes one, and never decides what counts as a match — it
 * hands the question to the suite's auth and does as it is told. Anything to
 * improve about how credentials are kept belongs in that repo, where one
 * change improves every app on the domain at once. Do not fork the check into
 * this file to "fix it here": a second implementation of a login is a second
 * thing to get wrong, and the two would drift.
 */

// ---------------------------------------------------------------- instance
//
// Which instance this is, derived from where the file is INSTALLED rather
// than from a config someone has to keep in step. Production and the sandbox
// get separate libs, separate data and separate app shells, exactly as the
// suite splits lib/lib-test and data/data-test — so a sandbox sign-in is not
// a production sign-in, and neither one can read the other's shell.
//
// The env vars exist for the test harness, which runs this file on a scratch
// directory with no /home/protected at all. The web server never sets them.
$isTest = str_starts_with(__DIR__, '/home/public/test/');

$lib = getenv('ACCTMIND_LIB');
if (!is_string($lib) || $lib === '') {
    $lib = $isTest ? '/home/protected/lib-test' : '/home/protected/lib';
}

$shell = getenv('ACCTMIND_SHELL');
if (!is_string($shell) || $shell === '') {
    $shell = $isTest ? '/home/protected/acctmind-test/app.html'
                     : '/home/protected/acctmind/app.html';
}

if (!is_file($lib . '/auth.php')) {
    http_response_code(500);
    header('Content-Type: text/plain; charset=utf-8');
    exit("AcctMind: the suite's auth library is not at $lib.\n"
       . "This app signs people in with the CalMind suite's accounts and cannot start without it.\n");
}
require_once $lib . '/auth.php';

/** `e()` — HTML escaping for the stranger's refusal page below; guarded, so a suite version that defines one wins. */
if (!function_exists('e')) {
    function e(?string $s): string { return htmlspecialchars((string) $s, ENT_QUOTES, 'UTF-8'); }
}

// ------------------------------------------------------------------- shared
//
// The suite's one door for an app, asked BEFORE anything of this file's own runs and before any session is read or
// started. It ENDS the request itself for everyone who is not signed in (a 303 to /account/?next=, a 403 for a post
// that fails its checks, a 503 when sign-in is unavailable), so a request that gets past it is signed in. The gate only
// says who; this page then admits the owner and the partner alone (`people` below).

/** Stop with a plain-text refusal that no cache may keep. */
function acctmind_refuse(int $status, string $text): never {
    http_response_code($status);
    header('Content-Type: text/plain; charset=utf-8');
    header('Cache-Control: no-store, private');
    exit($text);
}

/**
 * Where this doorway is served: its script's own URL path, never anything the visitor chose (the query and a path
 * after the script name are not part of it), so `?next=` on the request moves nothing. It is only the page to come
 * back to; the site's mss_next() still has the last word and falls back to the suite's home for anything that is
 * not a plain path on this origin and instance. The site's instance and prefix helpers remove a sandbox's internal
 * rewrite prefix on its root-relative alias; the return still comes from the script. Null leaves the gate its default.
 */
function acctmind_page_path(): ?string {
    $script = $_SERVER['SCRIPT_NAME'] ?? null;
    if (!is_string($script) || !str_starts_with($script, '/')) { return null; }
    $path = substr($script, 0, (int) strrpos($script, '/') + 1);
    $cfg = app_config();
    $instance = mss_instance($cfg);
    if (in_array($instance, ['test', 'dev'], true) && mss_url_prefix($cfg, $_SERVER) === ''
        && str_starts_with($path, '/' . $instance . '/')) {
        $path = substr($path, strlen($instance) + 1);
    }
    return $path;
}

/**
 * [owner, partner] from the private config's `'people' => ['owner' => id, 'partner' => id]` when it names two distinct,
 * well-formed accounts (PlanMind's rule, server/lib/people.php), else null.
 */
function acctmind_people(mixed $raw): ?array {
    $ok = fn(mixed $id): bool => is_string($id) && preg_match('/^[a-z][a-z0-9_-]{0,31}$/D', $id) === 1 && !in_array($id, ['both', 'all', 'owner', 'partner'], true);
    return is_array($raw) && count($raw) === 2 && $ok($raw['owner'] ?? null) && $ok($raw['partner'] ?? null) && $raw['owner'] !== $raw['partner']
        ? [$raw['owner'], $raw['partner']] : null;
}

/** A signed-in account that is neither of the two: 403, and only a Sign out form that posts to the account page. */
function acctmind_stranger(string $csrf): never {
    $cfg = app_config();
    $next = mss_account_url($cfg, $_SERVER, acctmind_page_path());
    http_response_code(403);
    header('Content-Type: text/html; charset=utf-8');
    header('Cache-Control: no-store, private');
    header('X-Content-Type-Options: nosniff');
    header('Referrer-Policy: same-origin');
    exit('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
       . '<meta name="robots" content="noindex,nofollow"><title>AcctMind</title></head><body><main><h1>AcctMind</h1>'
       . '<p role="alert">This ledger is private to the two people who share it.</p>'
       . '<form method="post" action="' . e(mss_url_prefix($cfg, $_SERVER) . '/account/') . '">'
       . '<input type="hidden" name="action" value="logout"><input type="hidden" name="next" value="' . e($next) . '">'
       . '<input type="hidden" name="csrf" value="' . e($csrf) . '"><button type="submit">Sign out</button></form></main></body></html>');
}

$gate = function_exists('mss_app_gate') ? mss_app_gate('acctmind', ['next' => acctmind_page_path()]) : null;
// No door (an older site library), or an answer without an account or a token (an older library's "off"): close, do not guess.
if (!is_array($gate) || !(is_string($gate['user'] ?? null) && $gate['user'] !== '' && is_string($gate['csrf'] ?? null) && $gate['csrf'] !== '')) {
    error_log('AcctMind shared sign-in is unavailable (no door, or an unusable answer)');
    acctmind_refuse(503, "AcctMind: sign-in is temporarily unavailable.\n");
}
{
    // This page hands over a shell and nothing else: no sign-in is posted here (that is the account page's), and
    // `?logout` is not served (a GET must not end a session; signing out is a post to the account page).
    if (!in_array(strtoupper((string) ($_SERVER['REQUEST_METHOD'] ?? 'GET')), ['GET', 'HEAD'], true)) {
        header('Allow: GET, HEAD');
        acctmind_refuse(405, "AcctMind: this page takes no posts. Sign in at the account page.\n");
    }
    // Who may be here: the owner and the partner only, named by role in the site's private config (`people`, the same
    // entry PlanMind reads; config.sample.php). A list that is missing or malformed serves nothing (503, fail closed).
    $people = acctmind_people(app_config()['people'] ?? null);
    if ($people === null) {
        error_log('AcctMind people config missing or invalid');
        acctmind_refuse(503, "AcctMind is temporarily unavailable.\n");
    }
    if (!in_array($gate['user'], $people, true)) { acctmind_stranger($gate['csrf']); }
}

// ------------------------------------------------------------------- serve
//
// The shell lives OUTSIDE the web root, so /AcctMind/app.html is not a way
// around any of the above. It is Expo's export with the head patch applied;
// `deploy.sh` puts it there and never leaves an index.html in the web root
// (Apache's DirectoryIndex would serve that ahead of this file and skip the
// sign-in entirely — see tools/check-deploy-guards.sh, which proves it).
if (!is_file($shell)) {
    http_response_code(500);
    header('Content-Type: text/plain; charset=utf-8');
    exit("AcctMind: the app shell is missing at $shell. Re-run deploy.sh.\n");
}

header('Content-Type: text/html; charset=utf-8');
// The shell must always revalidate. The bundle it names is content-hashed and
// cached forever, so a stale shell is a phone running last week's app. Behind
// the shared sign-in it is also kept out of every cache, shared ones included,
// as the gate does for the suite's other pages.
header('Cache-Control: no-store, private');
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: same-origin');
{
    $cfg = app_config();
    $accountUrl = mss_account_url($cfg, $_SERVER, acctmind_page_path());
    $account = ['username' => $gate['user'], 'csrf' => $gate['csrf'], 'accountUrl' => $accountUrl,
        'logoutAction' => mss_url_prefix($cfg, $_SERVER) . '/account/', 'logoutNext' => $accountUrl];
    $meta = '<meta name="mindsuite-account" content="' . e(json_encode($account, JSON_THROW_ON_ERROR)) . '">';
    $html = file_get_contents($shell);
    $html = str_replace('</head>', $meta . '</head>', $html, $inserted);
    if ($inserted !== 1) { acctmind_refuse(503, "AcctMind: the app shell is unavailable.\n"); }
    echo $html;
}
