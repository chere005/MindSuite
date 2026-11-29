<?php
declare(strict_types=1);
require_once __DIR__ . '/taskmind.php';
require_once __DIR__ . '/operations.php';

// Only operator configuration can select an auth provider; request parameters cannot.
$instance = \TaskMind\instance_of($_SERVER['HTTP_HOST'] ?? '');
$siteLib = getenv('TASKMIND_SITE_LIB') ?: '/home/protected/lib' . $instance;
require_once $siteLib . '/auth.php';
$dataDir = getenv('TASKMIND_DATA_DIR') ?: '/home/protected/taskmind-data' . $instance;
$store = new \TaskMind\Store($dataDir);
$nonce = base64_encode(random_bytes(18));
header('Cache-Control: no-store, private, max-age=0');
header('Pragma: no-cache');
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: same-origin');
header('X-Frame-Options: DENY');
header('X-Robots-Tag: noindex, nofollow, noarchive');
header("Content-Security-Policy: default-src 'self'; script-src 'self' 'nonce-$nonce'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
header('Permissions-Policy: camera=(), microphone=(), geolocation=()');
ini_set('session.use_strict_mode', '1');
ini_set('session.use_only_cookies', '1');
// NFSN terminates TLS ahead of PHP. Production cookies are always Secure.
if (preg_match('/^(?:(?:test|dev)\.)?seancheren\.com(?::443)?$/i', $_SERVER['HTTP_HOST'] ?? '')) { $_SERVER['HTTPS'] = 'on'; }

/**
 * The page this app is served at (its directory, from the request path only), for the return target after the account page's sign-in and
 * sign-out. mss_next() still has the last word: anything that is not a plain same-origin path falls back to the suite's home.
 */
function tm_page_path(): string {
    $path = (string)parse_url((string)($_SERVER['REQUEST_URI'] ?? ''), PHP_URL_PATH);
    $dir = substr($path, 0, (int)strrpos($path, '/') + 1);
    return $dir === '' || $dir === '/' ? '/TaskMind/' : $dir;
}
/**
 * The shared sign-in's answer for this request (seancheren-site docs/MINDSUITE-LOGIN.md, "The app entry points"), the only sign-in there
 * is, asked once, by the first thing that needs to know who is here (tm_user(), tm_csrf(), or the page itself) and before any session is
 * read or started. api.php defines TM_API first: its callers get JSON, never a redirect.
 * It returns ['user', 'session', 'csrf'] for a request that holds a valid shared cookie session (never a bearer, scoped or not); no PHP
 * session is started. Otherwise the gate ends the request itself: 303 to /account/?next= for a page, 401 JSON for the API; a write without
 * the session's token (or from another origin) is a 403; an instance that is off, TaskMind held, or a store that cannot be read is a 503.
 * A site library without the door (an older one), or a door that answers nothing usable, is a 503 here: there is no sign-in of
 * TaskMind's own. The gate says who the person is, never that they may be here: tm_member() still asks the team.
 */
function tm_gate(): array {
    static $gate = null;
    if ($gate !== null) { return $gate; }
    $answer = \function_exists('mss_app_gate') ? mss_app_gate('taskmind', ['json' => \defined('TM_API'), 'next' => tm_page_path()]) : null;
    if (!is_array($answer) || !(is_string($answer['user'] ?? null) && is_string($answer['csrf'] ?? null) && $answer['csrf'] !== '')) {
        error_log('TaskMind shared sign-in is unavailable (no door, or an unusable answer)');
        throw new \TaskMind\RequestError('TaskMind is temporarily unavailable.', 503, 'unavailable');
    }
    // What a signed-in person's session holds, built from the gate's answer alone, for this one request: a plain array, no PHP session is
    // started, so nothing the browser sends can fill it. The site's helpers (current_user(), theme_file()) and the entry points read it.
    $_SESSION = ['auth' => true, 'user' => $answer['user'], 'csrf' => $answer['csrf']];
    return $gate = $answer;
}

/** The signed-in site account. An account is not a membership: tm_member() asks the team gate. */
function tm_user(): ?string {
    // The session proves the account (the shared store holds it, with a name that is already a member id's shape); whether it may be
    // here is the team's to say, in tm_member(), on every request.
    return tm_gate()['user'];
}
/** What "an existing account" means when a member is added: a lookup into the shared store (read only when asked), never a list. */
function tm_accounts(): \Closure {
    return static fn(): array => tm_shared_accounts();
}
/** The shared store's accounts, keyed by name. A store that cannot be read is a 503 refusal: never an empty list, never the legacy one. */
function tm_shared_accounts(): array {
    try {
        $cfg = mss_config(app_config());     // loads the store functions: ask for them only after, never as one expression
        return msa_store_read($cfg)['accounts'];
    }
    catch (\Throwable $e) {
        error_log('TaskMind could not read the shared accounts: ' . get_class($e));
        throw new \TaskMind\RequestError('Accounts cannot be checked right now. Try again in a moment.', 503, 'unavailable');
    }
}
/** The signed-in person's team membership (the gate, read from the workspace on every call), or a RequestError: 401 not signed in, 403 not on the team, 503 unreadable. */
function tm_member(?array &$workspace = null): array {
    global $store;
    $user = tm_user();
    if ($user === null) { throw new \TaskMind\RequestError('Sign in to open TaskMind.', 401); }
    $workspace = \TaskMind\team_workspace($store, app_config(), $user);
    return \TaskMind\workspace_member($workspace, $user);
}
function tm_csrf(): void {
    tm_gate();
    $given = $_SERVER['HTTP_X_CSRF_TOKEN'] ?? $_POST['csrf'] ?? '';
    if (!is_string($given) || !hash_equals($_SESSION['csrf'], $given)) { throw new \TaskMind\RequestError('Your session changed. Reload before saving.', 403, 'csrf'); }
    if (isset($_SERVER['HTTP_SEC_FETCH_SITE']) && $_SERVER['HTTP_SEC_FETCH_SITE'] === 'cross-site') { throw new \TaskMind\RequestError('Cross-site request denied.', 403, 'csrf'); }
    if (isset($_SERVER['HTTP_ORIGIN'])) {
        $local = preg_match('/^(?:127\.0\.0\.1|localhost)(?::\d+)?$/D', $_SERVER['HTTP_HOST'] ?? '') === 1;
        $expected = ($local ? 'http://' : 'https://') . ($_SERVER['HTTP_HOST'] ?? '');
        if ($_SERVER['HTTP_ORIGIN'] !== $expected) { throw new \TaskMind\RequestError('Cross-origin request denied.', 403, 'csrf'); }
    }
}
function tm_escape(string $value): string { return htmlspecialchars($value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8'); }
