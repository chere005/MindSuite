<?php
declare(strict_types=1);
require_once __DIR__ . '/planner.php';

// Only operator configuration can select an auth provider; request parameters cannot.
$instance = preg_match('/^(test|dev)\.seancheren\.com(?::\d+)?$/i', $_SERVER['HTTP_HOST'] ?? '', $match) ? '-' . strtolower($match[1]) : '';
$siteLib = getenv('PLANMIND_SITE_LIB') ?: '/home/protected/lib' . $instance;
require_once $siteLib . '/auth.php';
$planDir = getenv('PLANMIND_DATA_DIR') ?: '/home/protected/planmind-data' . $instance;
$calmindDir = \PlanMind\calmind_dir($instance);
$nonce = base64_encode(random_bytes(18));
header('Cache-Control: no-store, private, max-age=0');
header('Pragma: no-cache');
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: same-origin');
// SAMEORIGIN / 'self', not DENY / 'none': seancheren.com/MindSuite shows the suite's apps as tabs, each in a
// same-origin frame (the owner, 2026-11-09). Any other origin still cannot frame the planner.
header('X-Frame-Options: SAMEORIGIN');
header('X-Robots-Tag: noindex, nofollow, noarchive');
header("Content-Security-Policy: default-src 'self'; script-src 'self' 'nonce-$nonce'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'self'; form-action 'self'");
header('Permissions-Policy: camera=(), microphone=(), geolocation=()');
ini_set('session.use_strict_mode', '1');
ini_set('session.use_only_cookies', '1');
// NFSN terminates TLS ahead of PHP. Production cookies are always Secure.
if (preg_match('/^(?:(?:test|dev)\.)?seancheren\.com(?::443)?$/i', $_SERVER['HTTP_HOST'] ?? '')) { $_SERVER['HTTPS'] = 'on'; }

/**
 * The page this app is served at (its directory, from the request path only), for the return target after the account page's sign-in and
 * sign-out. mss_next() still has the last word: anything that is not a plain same-origin path falls back to the suite's home.
 */
function pm_page_path(): string {
    $path = (string)parse_url((string)($_SERVER['REQUEST_URI'] ?? ''), PHP_URL_PATH);
    $dir = substr($path, 0, (int)strrpos($path, '/') + 1);
    return $dir === '' || $dir === '/' ? '/PlanMind/' : $dir;
}
/**
 * The shared sign-in's answer for this request (seancheren-site docs/MINDSUITE-LOGIN.md, "The app entry points"), the only sign-in
 * there is, asked once, by the first thing that needs to know who is here (pm_user(), pm_csrf(), or the page itself) and before any
 * session is read or started. api.php defines PM_API first: its callers get JSON, never a redirect.
 * It returns ['user', 'session', 'csrf'] for a request that holds a valid shared cookie session (never a bearer, scoped or not); no
 * PHP session is started. Otherwise the gate ends the request itself: 303 to /account/?next= for a page, 401 JSON for the API; a write
 * without the session's token (or from another origin) is a 403; an instance that is off, PlanMind held, or a store that cannot be
 * read is a 503. A site library without the door (an older one), or a door that answers nothing usable, is a 503 here: there is no
 * sign-in of PlanMind's own to fall back to.
 */
function pm_gate(): array {
    static $gate = null;
    if ($gate !== null) { return $gate; }
    $answer = \function_exists('mss_app_gate') ? mss_app_gate('planmind', ['json' => \defined('PM_API'), 'next' => pm_page_path()]) : null;
    if (!is_array($answer) || !(is_string($answer['user'] ?? null) && is_string($answer['csrf'] ?? null))) {
        error_log('PlanMind shared sign-in is unavailable (no door, or an unusable answer)');
        throw new \PlanMind\RequestError('PlanMind is temporarily unavailable.', 503, 'unavailable');
    }
    // What a signed-in person's session holds, built from the gate's answer alone, for this one request: a plain array, no PHP
    // session is started, so nothing the browser sends can fill it. The site's helpers (current_user(), theme_file()) and the entry
    // points read it; pm_user() below judges the account from the gate, never from `auth`.
    $_SESSION = ['auth' => true, 'user' => $answer['user'], 'csrf' => $answer['csrf']];
    return $gate = $answer;
}
/**
 * The signed-in account, after deciding whose household it plans in (people.php: the owner and partner share one, every other
 * account is solo). Resolved here, once per request, before any store is opened. Null only for an account id that may not be used
 * as a person or in a path. A `people` config that is missing or invalid is a 503 for everyone.
 */
function pm_user(): ?string {
    $gate = pm_gate();
    return \PlanMind\pm_household_resolve($gate['user']) ? $gate['user'] : null;
}
/** The planner store of this request's household: the shared one, or the signed-in account's own solo store (created on first need). */
function pm_store(): \PlanMind\Store {
    global $planDir;
    $user = pm_user();
    if ($user === null) { throw new \PlanMind\RequestError('Access denied.', 403, 'forbidden'); }
    return \PlanMind\pm_store_for($planDir, $user);
}
/** Where this request's household keeps its marks on CalMind reminders: beside its planner store. */
function pm_calmind_marks_dir(): string {
    global $planDir;
    pm_store(); // creates a solo household's directory, and refuses an account without one
    return \PlanMind\pm_is_solo() ? $planDir . '/solo/' . \PlanMind\pm_solo_account() : $planDir;
}
function pm_csrf(): void {
    pm_gate();
    $given = $_SERVER['HTTP_X_CSRF_TOKEN'] ?? $_POST['csrf'] ?? '';
    if (!is_string($given) || !hash_equals($_SESSION['csrf'], $given)) { throw new \PlanMind\RequestError('Your session changed. Reload before saving.', 403, 'csrf'); }
    if (isset($_SERVER['HTTP_SEC_FETCH_SITE']) && $_SERVER['HTTP_SEC_FETCH_SITE'] === 'cross-site') { throw new \PlanMind\RequestError('Cross-site request denied.', 403, 'csrf'); }
    if (isset($_SERVER['HTTP_ORIGIN'])) {
        $local = preg_match('/^(?:127\.0\.0\.1|localhost)(?::\d+)?$/D', $_SERVER['HTTP_HOST'] ?? '') === 1;
        $expected = ($local ? 'http://' : 'https://') . ($_SERVER['HTTP_HOST'] ?? '');
        if ($_SERVER['HTTP_ORIGIN'] !== $expected) { throw new \PlanMind\RequestError('Cross-origin request denied.', 403, 'csrf'); }
    }
}
/** Whether this account hides CalMind's events on the Day schedule: a key of the account library's prefs file, beside the theme. */
function pm_calmind_hidden(): bool { return (store_read(theme_file())['planmindCalmind'] ?? '') === 'hidden'; }
function pm_calmind_set(bool $hidden): void {
    \PlanMind\prefs_locked(function () use ($hidden): void {
        $p = store_read(theme_file());
        if ($hidden) { $p['planmindCalmind'] = 'hidden'; } else { unset($p['planmindCalmind']); }
        store_write(theme_file(), $p);
    });
}
/** The date now in the site's timezone: the day whose open to-do cap counts what the Day view carries over. */
function pm_today(): string { return \PlanMind\today_in(app_config()['timezone'] ?? 'America/Chicago'); }
function pm_escape(string $value): string { return htmlspecialchars($value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8'); }
