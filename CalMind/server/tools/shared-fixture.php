<?php
/**
 * The suite's shared sign-in for a CalMind test server: the only sign-in there is. A scratch site config (instance `test`
 * switched on with a disposable key), a scratch shared store under it, and the REAL site library, loaded from a
 * seancheren-site checkout (CALMIND_SITE_LIB_TEST, default the checkout beside this repository's), never copied. Accounts
 * are rows in that store (fx_account); the API's own sign-up needs the site's invite, which the site no longer has.
 *
 * Nothing here reads or writes a real site config or store: everything lives under the scratch directory the caller names.
 */

const FX_KEY = 'calmind-shared-fixture-key';

/**
 * `$path` as the site library accepts it: it takes POSIX absolute lib and store paths (the server is Linux; that check is
 * part of the sign-in contract, so the tests adapt, not the library). On Windows that is the path without its drive letter
 * and with forward slashes, which PHP resolves against the current drive; the process moves to that drive's root when it
 * is on another one. On macOS and Linux the path is returned unchanged.
 */
function fx_posix(string $path): string
{
    if (PHP_OS_FAMILY !== 'Windows' || preg_match('#\A([A-Za-z]):[/\\\\]#', $path, $m) !== 1) { return $path; }
    if (!preg_match('#\A' . $m[1] . ':#i', (string) getcwd())) { chdir($m[1] . ':\\'); }
    return str_replace('\\', '/', substr($path, 2));
}

/** The site lib directory, or the run stops: without it no CalMind account action can answer anything but 503. */
function fx_site_lib(): string
{
    $root = dirname(__DIR__);
    $lib = rtrim((string) (getenv('CALMIND_SITE_LIB_TEST') ?: dirname($root, 3) . '/seancheren-site/lib'), '/');
    if (!is_file($lib . '/mindsuite-site-auth.php') || !is_file($lib . '/mindsuite-auth.php')) {
        fwrite(STDERR, "The shared sign-in is CalMind's only sign-in, so these tests need the site library: set CALMIND_SITE_LIB_TEST=<seancheren-site checkout>/lib (looked in $lib)\n");
        exit(2);
    }
    return fx_posix($lib);
}

/** Write the scratch site config the API reads on its next request: instance `test` on with the fixture key, plus `$extra`. */
function fx_site_config(string $file, array $extra = []): void
{
    $cfg = $extra + ['base' => 'test', 'mindsuite_auth_instances' => ['test'], 'mindsuite_auth_keys' => ['test' => FX_KEY]];
    file_put_contents($file . '.tmp', '<?php return ' . var_export($cfg, true) . ';');
    rename($file . '.tmp', $file);
    clearstatcache();
}

/**
 * Set up a shared sign-in under `$siteDir` (its own directory, beside the API's data dir): the config, an empty store.
 * Returns ['env' => what the API server needs, 'acfg' => the store's library config (instance test, app calmind),
 * 'config' => the site config file]. Loads the site library into this process too (for fx_account and the cases).
 */
function fx_shared(string $siteDir, array $extra = []): array
{
    $lib = fx_site_lib();
    $siteDir = fx_posix($siteDir);
    require_once $lib . '/mindsuite-auth.php';
    require_once $lib . '/mindsuite-passkeys.php';
    @mkdir($siteDir, 0700, true);
    $file = $siteDir . '/site-config.php';
    fx_site_config($file, $extra);
    $acfg = msa_app_config('test', ['mindsuite_auth_keys' => ['test' => FX_KEY], 'mindsuite_store_root' => $siteDir . '/protected'], 'calmind', '/', true);
    \MindSuite\Files\ensure_directory($acfg['data_dir']);
    msa_lock($acfg, static function () use ($acfg): void {
        if (!is_file($acfg['data_dir'] . '/auth.json')) { msa_store_write($acfg, ['version' => 1, 'accounts' => [], 'sessions' => [], 'passkeys' => [], 'challenges' => []]); }
    });
    return ['env' => ['CALMIND_SITE_LIB' => $lib, 'CALMIND_SITE_CONFIG' => $file, 'SUITE_DATA_DIR' => $siteDir], 'acfg' => $acfg, 'config' => $file];
}

/** An account in the shared store (cheap bcrypt), as /account/'s enrollment would leave it. False when the name is taken. */
function fx_account(array $acfg, string $user, string $password, string $email = ''): bool
{
    return msa_lock($acfg, static function () use ($acfg, $user, $password, $email): bool {
        $db = msa_store_read($acfg);
        $name = strtolower($user);
        if (isset($db['accounts'][$name])) { return false; }
        $db['accounts'][$name] = ['email' => $email !== '' ? $email : $name . '@example.invalid',
            'hash' => password_hash($password, PASSWORD_BCRYPT, ['cost' => 4]), 'created' => time()];
        msa_store_write($acfg, $db);
        return true;
    });
}
