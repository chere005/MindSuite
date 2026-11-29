<?php
/**
 * Seeds one harness server's scratch world before it starts (tools/fixture.mjs): the shared-store accounts (through the site's own
 * library and config builder, so the store, key and relying party are exactly the ones /account/ and TaskMind's gate open) and
 * TaskMind's team (through TaskMind's own Store, as the app writes it). A fixture run never reads `taskmind_owners` (the site's
 * app_config() drops it beside SUITE_DATA_DIR), so the team is written into the workspace here: alex owner, sam admin.
 *
 *   TASKMIND_SITE_LIB=<site>/lib TASKMIND_LIB_DIR=<lib> TASKMIND_DATA_DIR=<scratch> SUITE_DATA_DIR=<scratch> SUITE_CONFIG_FILE=<cfg>
 *   SUITE_MINDSUITE_AUTH_TEST=1 php seed.php <user>:<password> ...
 */
declare(strict_types=1);
$lib = rtrim((string) getenv('TASKMIND_SITE_LIB'), '/');
$app = rtrim((string) getenv('TASKMIND_LIB_DIR'), '/');
$data = (string) getenv('TASKMIND_DATA_DIR');
if ($lib === '' || !is_file($lib . '/auth.php') || $app === '' || $data === '' || !getenv('SUITE_DATA_DIR') || getenv('SUITE_MINDSUITE_AUTH_TEST') !== '1') {
    fwrite(STDERR, "seed: needs TASKMIND_SITE_LIB, TASKMIND_LIB_DIR, TASKMIND_DATA_DIR, SUITE_DATA_DIR and SUITE_MINDSUITE_AUTH_TEST=1\n");
    exit(2);
}
require $app . '/taskmind.php';   // first, as bootstrap.php does: the site's atomic.php defers to the copy already loaded
require $lib . '/auth.php';
$_SERVER['HTTP_HOST'] = '127.0.0.1';
$cfg = mss_config(app_config());
\MindSuite\Files\ensure_directory($cfg['data_dir']);
msa_lock($cfg, function () use ($cfg, $argv) {
    $db = ['version' => 1, 'accounts' => [], 'sessions' => [], 'passkeys' => [], 'challenges' => []];
    foreach (array_slice($argv, 1) as $pair) {
        [$user, $password] = explode(':', $pair, 2);
        $db['accounts'][$user] = ['email' => $user . '@example.invalid', 'hash' => password_hash($password, PASSWORD_BCRYPT, ['cost' => 4]), 'created' => time()];
    }
    msa_store_write($cfg, $db);
});
$row = fn(string $id, string $role) => ['id' => $id, 'role' => $role, 'added' => 0, 'by' => '', 'name' => ''];
(new \TaskMind\Store($data))->transaction('workspace', fn() => ['v' => \TaskMind\MODEL['storeVersion'], 'members' => [$row('alex', 'owner'), $row('sam', 'admin')]]);
echo "seeded\n";
