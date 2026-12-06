<?php
declare(strict_types=1);
/**
 * The preview's router (tools/fixture.mjs starts `php -S ... -t dist/public tools/preview-router.php` with the environment below): the
 * built PlanMind is served from the docroot as PHP's built-in server serves it, and the site checkout's REAL /account/ pages beside it,
 * because the suite's shared sign-in is PlanMind's only one: a browser goes PlanMind -> /account/ -> PlanMind as it does on the site.
 *
 *   PLANMIND_SITE_LIB          the site lib (seancheren-site/lib); the site's public/ is its sibling
 *   SUITE_CONFIG_FILE          the scratch site config (instance test, nothing held, the two people)
 *   SUITE_DATA_DIR             the site's scratch data directory: the shared store lives under it
 *   SUITE_MINDSUITE_AUTH_TEST=1   the site's fixture switch
 *
 * Two routes are the harness's own: GET /__e2e/ready (200 once the fixture planted the two people), and POST /__e2e/account
 * {"user","password"}, which plants an account in the scratch shared store as the account page's enrollment would leave it
 * (e2e/helpers.ts plantAccount). It answers only under the fixture switch, whose store is the scratch one.
 */
$uri = parse_url((string)($_SERVER['REQUEST_URI'] ?? '/'), PHP_URL_PATH) ?: '/';
$lib = rtrim((string)getenv('PLANMIND_SITE_LIB'), '/');
$sitePublic = dirname($lib) . '/public';

// WebKit keeps no Secure cookie from plain http, even on loopback (Chromium does), and the suite cookie is always Secure: the WebKit run
// (PLANMIND_E2E_WEBKIT=1, playwright.config.ts) drops that one attribute from what this loopback server sends. Nothing else changes.
if (getenv('PLANMIND_E2E_LOOPBACK_COOKIE') === '1') {
    header_register_callback(static function (): void {
        $cookies = array_values(array_filter(headers_list(), static fn(string $h): bool => stripos($h, 'Set-Cookie:') === 0));
        if ($cookies === []) { return; }
        header_remove('Set-Cookie');
        foreach ($cookies as $h) { header((string)preg_replace('/;\s*secure(?=;|$)/i', '', $h), false); }
    });
}

// The preview is ready once the fixture has planted the two people (it writes PLANMIND_E2E_READY then): what Playwright's webServer waits for.
if ($uri === '/__e2e/ready') {
    $ready = (string)getenv('PLANMIND_E2E_READY');
    http_response_code($ready !== '' && is_file($ready) ? 200 : 503);
    header('Cache-Control: no-store');
    echo 'ready';
    return true;
}
if ($uri === '/__e2e/account') {
    header('Content-Type: application/json');
    header('Cache-Control: no-store');
    if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST' || getenv('SUITE_MINDSUITE_AUTH_TEST') !== '1' || !getenv('SUITE_DATA_DIR') || !getenv('SUITE_CONFIG_FILE') || $lib === '') {
        http_response_code(403);
        echo '{"ok":false}';
        return true;
    }
    $in = json_decode((string)file_get_contents('php://input'), true);
    $user = strtolower((string)($in['user'] ?? ''));
    $password = (string)($in['password'] ?? '');
    if (!preg_match('/^[a-z0-9_-]{2,20}$/D', $user) || $password === '') {
        http_response_code(400);
        echo '{"ok":false,"error":"bad user or password"}';
        return true;
    }
    require $lib . '/auth.php';
    $cfg = mss_config(app_config());
    \MindSuite\Files\ensure_directory($cfg['data_dir']);
    $made = msa_lock($cfg, static function () use ($cfg, $user, $password): bool {
        $db = is_file($cfg['data_dir'] . '/auth.json') ? msa_store_read($cfg)
            : ['version' => 1, 'accounts' => [], 'sessions' => [], 'passkeys' => [], 'challenges' => []];
        if (isset($db['accounts'][$user])) { return false; }
        $db['accounts'][$user] = ['email' => $user . '@example.invalid', 'hash' => password_hash($password, PASSWORD_BCRYPT, ['cost' => 4]), 'created' => time()];
        msa_store_write($cfg, $db);
        return true;
    });
    http_response_code($made ? 200 : 409);
    echo json_encode(['ok' => $made]);
    return true;
}
foreach (['/account' => 'account', '/account/app' => 'account/app'] as $path => $page) {
    if ($uri === $path || $uri === "$path/" || $uri === "$path/index.php") {
        chdir("$sitePublic/$page");
        require "$sitePublic/$page/index.php";
        return true;
    }
}
// The native apps' sign-in finishes here: they trade the one-use code for their app credential (session.ts signInNative).
if ($uri === '/account/app/session.php') {
    chdir("$sitePublic/account/app");
    require "$sitePublic/account/app/session.php";
    return true;
}
if ($uri === '/account/account.js' && is_file($sitePublic . '/account/account.js')) {
    header('Content-Type: text/javascript');
    readfile($sitePublic . '/account/account.js');
    return true;
}
// Everything else is the built PlanMind in the docroot, served as the built-in server serves it.
return false;
