<?php
/**
 * The e2e static server: one `php -S` serving the EXPORTED web app under the
 * production prefix (/calmind/, matching the baked baseUrl), routing its api/
 * calls into the real endpoint against a scratch data dir, and serving the
 * REAL /account/ page of the site checkout, because the suite's shared sign-in
 * is the app's only one: a browser goes app -> /account/ -> app the way it does
 * on the test instance. The closest thing to the live test instance that runs
 * on a laptop. e2e/serve.cjs starts it with the environment below.
 *
 *   CALMIND_DATA_DIR      CalMind's data directory (scratch)
 *   CALMIND_SITE_LIB      the site lib (seancheren-site/lib); the site's public/ is its sibling
 *   CALMIND_SITE_CONFIG   the scratch site config the API reads (no hold)
 *   SUITE_DATA_DIR        the site's data directory (scratch): the shared store lives under it
 *   SUITE_MINDSUITE_AUTH_TEST=1   the site's fixture switch
 *   CALMIND_E2E_DIST      optional: an exported bundle to serve instead of apps/app/dist
 *
 * One route is the harness's own: POST /__e2e/account {"user","password"}
 * plants an account in the scratch shared store, as /account/'s enrollment
 * would leave it (e2e/account.ts). It answers only under the fixture switch,
 * whose store is the scratch one.
 */

$uri = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH) ?: '/';
$root = dirname(__DIR__);

// WebKit keeps no Secure cookie from plain http, even on loopback (Chromium does), and the suite cookie is always Secure:
// so the WebKit harness (CALMIND_E2E_LOOPBACK_COOKIE=1, playwright.webkit.config.ts) drops that one attribute from what
// this loopback server sends. Nothing else about the cookie changes.
if (getenv('CALMIND_E2E_LOOPBACK_COOKIE') === '1') {
    header_register_callback(static function (): void {
        $cookies = array_values(array_filter(headers_list(), static fn(string $h): bool => stripos($h, 'Set-Cookie:') === 0));
        if ($cookies === []) { return; }
        header_remove('Set-Cookie');
        foreach ($cookies as $h) { header(preg_replace('/;\s*secure(?=;|$)/i', '', $h), false); }
    });
}
$lib = rtrim((string) getenv('CALMIND_SITE_LIB'), '/');
$sitePublic = dirname($lib) . '/public';

if ($uri === '/__e2e/account') {
    header('Content-Type: application/json');
    if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST' || getenv('SUITE_MINDSUITE_AUTH_TEST') !== '1' || !getenv('SUITE_DATA_DIR') || $lib === '') {
        http_response_code(403);
        echo '{"ok":false}';
        return true;
    }
    $in = json_decode((string) file_get_contents('php://input'), true);
    $user = strtolower((string) ($in['user'] ?? ''));
    $password = (string) ($in['password'] ?? '');
    if (!preg_match('/^[a-z0-9_.-]{1,40}$/D', $user) || $password === '') {
        http_response_code(400);
        echo '{"ok":false,"error":"bad user or password"}';
        return true;
    }
    require $lib . '/auth.php';
    $cfg = mss_config(app_config());
    \MindSuite\Files\ensure_directory($cfg['data_dir']);
    $made = msa_lock($cfg, static function () use ($cfg, $user, $password, $in): bool {
        $db = is_file($cfg['data_dir'] . '/auth.json') ? msa_store_read($cfg)
            : ['version' => 1, 'accounts' => [], 'sessions' => [], 'passkeys' => [], 'challenges' => []];
        if (isset($db['accounts'][$user])) { return false; }
        $email = (string) ($in['email'] ?? '') ?: $user . '@example.invalid';
        $db['accounts'][$user] = ['email' => $email, 'hash' => password_hash($password, PASSWORD_BCRYPT, ['cost' => 4]), 'created' => time()];
        msa_store_write($cfg, $db);
        return true;
    });
    http_response_code($made ? 200 : 409);
    echo json_encode(['ok' => $made]);
    return true;
}
if ($uri === '/account' || $uri === '/account/' || $uri === '/account/index.php') {
    chdir($sitePublic . '/account');
    require $sitePublic . '/account/index.php';
    return true;
}
if ($uri === '/account/app' || $uri === '/account/app/' || $uri === '/account/app/index.php') {
    chdir($sitePublic . '/account/app');
    require $sitePublic . '/account/app/index.php';
    return true;
}
if ($uri === '/account/account.js' && is_file($sitePublic . '/account/account.js')) {
    header('Content-Type: text/javascript');
    readfile($sitePublic . '/account/account.js');
    return true;
}

if (preg_match('#^/calmind/api/#', $uri)) {
    require $root . '/server/public/api/index.php';
    return true;
}
if (str_starts_with($uri, '/calmind')) {
    $rel = substr($uri, strlen('/calmind'));
    if ($rel === '' || $rel === '/') { $rel = '/index.html'; }
    // The public request page is the SPA at a second path — the deployed
    // instance does the same with a RewriteRule in web.htaccess.
    if ($rel === '/request') { $rel = '/index.html'; }
    // CALMIND_E2E_DIST: a staged bundle to serve instead of this checkout's
    // export (tools/carryover-gate.sh --dist DIR; e2e/serve.cjs checks it).
    $dist = getenv('CALMIND_E2E_DIST') ?: ($root . '/apps/app/dist');
    $file = $dist . $rel;
    if (is_file($file)) {
        $types = ['html' => 'text/html', 'js' => 'text/javascript', 'css' => 'text/css', 'woff2' => 'font/woff2', 'ico' => 'image/x-icon', 'png' => 'image/png', 'json' => 'application/json'];
        $ext = pathinfo($file, PATHINFO_EXTENSION);
        header('Content-Type: ' . ($types[$ext] ?? 'application/octet-stream'));
        readfile($file);
        return true;
    }
}
http_response_code(404);
echo 'not found';
return true;
