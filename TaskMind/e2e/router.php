<?php
/**
 * The browser harness's router (tools/fixture.mjs starts `php -S -t dist/public` with it). The built app is served from dist/public
 * exactly as before; the REAL /account/ pages of the site checkout are served beside it, because the suite's shared sign-in is
 * TaskMind's only one: a browser goes TaskMind -> /account/ -> TaskMind the way it does on the host.
 *
 *   TASKMIND_SITE_LIB            the site lib (seancheren-site/lib); the site's public/ is its sibling
 *   SUITE_CONFIG_FILE            the scratch site config (instance test, nothing held)
 *   SUITE_DATA_DIR               the site's scratch data directory: the shared store lives under it
 *   SUITE_MINDSUITE_AUTH_TEST=1  the site's fixture switch (the instance is on with a disposable key, this loopback origin is the relying party)
 *
 * One route is the harness's own: POST /__e2e/account {"user","password"} plants an account in the scratch shared store, as
 * /account/'s enrollment would leave it (e2e/helpers.ts plantAccount). It answers only under the fixture switch, whose store is the
 * scratch one. Everything else falls through to the built-in server (dist/public).
 */
$uri = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH) ?: '/';
$lib = rtrim((string) getenv('TASKMIND_SITE_LIB'), '/');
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
if ($uri === '/account' || $uri === '/account/' || $uri === '/account/index.php') {
    chdir($sitePublic . '/account');
    require $sitePublic . '/account/index.php';
    return true;
}
if ($uri === '/account/account.js' && is_file($sitePublic . '/account/account.js')) {
    header('Content-Type: text/javascript');
    readfile($sitePublic . '/account/account.js');
    return true;
}
return false;
