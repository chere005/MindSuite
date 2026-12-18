<?php
/**
 * The one endpoint: POST JSON { action, ... }, bearer token where the action
 * needs a user. Suite-style action posts rather than REST paths, so the whole
 * API deploys as a single file behind any web server with no rewrite rules.
 * CORS is open — auth is the bearer token, so a foreign origin holds nothing.
 * With the suite's shared sign-in on, the same-origin web build may send the
 * suite cookie instead; lib/app.php (suite_session) refuses it cross-site or
 * from a foreign Origin, wants X-CSRF-Token on every action but whoami, and a
 * credentialed cross-origin read is impossible under `*` anyway.
 */

// WHICH lib — and this is per-INSTANCE, not a constant.
//
// It used to be [repo, '/home/protected/calmind/lib']. That second entry is
// the TEST instance's, and on the server no other candidate matched: the API
// lives at <webroot>/api/, so dirname(__DIR__, 2) is /home/public, and
// /home/public/lib does not exist. Prod and dev therefore served their own
// bundles and then talked to TEST's lib and TEST's data — one store behind
// three front doors. It showed up as the owner being already signed in on prod
// with his test account, while /home/protected/calmind-prod/data sat empty.
//
// instance.php is written BY THE DEPLOY into each instance's api/ directory
// and names that instance's lib. It comes first, so a deployed instance can
// never fall back to somebody else's data. The repo path stays ahead of the
// hardcoded one for local dev and the e2e harness; the hardcoded test path
// stays last, for an instance deployed before this file existed.
$__instance = is_file(__DIR__ . '/instance.php') ? (string) require __DIR__ . '/instance.php' : '';
foreach ([$__instance, dirname(__DIR__, 2) . '/lib', '/home/protected/calmind/lib'] as $__lib) {
    if ($__lib === '') { continue; }
    if (is_file($__lib . '/app.php')) {
        require_once $__lib . '/app.php';
        break;
    }
}
if (!function_exists('app_config')) {
    http_response_code(500);
    exit('lib not found');
}

header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Methods: POST, OPTIONS');
header('Access-Control-Allow-Headers: Content-Type, Authorization');

if (($_SERVER['REQUEST_METHOD'] ?? '') === 'OPTIONS') {
    http_response_code(204);
    exit;
}
if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    fail(405, 'POST only');
}

$cfg = app_config();
$in  = json_decode((string) file_get_contents('php://input'), true);
if (!is_array($in)) {
    fail(400, 'JSON body required');
}
suite_app($in);   // a request for MealMind's space follows the mealmind hold (lib/app.php, SUITE_SPACE_APPS)

// Every handler answers through reply()/fail(), which set a status and send
// JSON. A throw from deeper down — store.php refusing a damaged file, say —
// would otherwise escape as raw PHP output with whatever status the server
// felt like, and a client that expects JSON reads that as gibberish. Turn it
// into the contract everything else uses.
try {
// Explicit public requests never fall through to household credentials, even after a server switch-off.
pa_route($cfg, $in);
match ((string) ($in['action'] ?? '')) {
    'signup'          => handle_signup($cfg, $in),
    'login'           => handle_login($cfg, $in),
    'logout'          => handle_logout($cfg),
    'delete_account'  => handle_delete_account($cfg),
    'change_password' => handle_change_password($cfg, $in),
    'recover'         => handle_recover($cfg, $in),
    'reset'           => handle_reset($cfg, $in),
    'whoami'          => handle_whoami($cfg),
    // Both public: signin_info only reads the mode, and signin_redeem needs a one-time code from /account/app/ plus its PKCE verifier.
    'signin_info'     => handle_signin_info($cfg),
    'signin_redeem'   => handle_signin_redeem($cfg, $in),
    'shared_pull'     => handle_shared_pull($cfg, $in),
    'shared_put'      => handle_shared_put($cfg, $in),
    'sync'            => handle_sync($cfg, $in),
    // The cheap "has anything changed?" heartbeat of an open client (handle_probe): heads only; no record store is
    // decrypted or locked (the sign-in check still reads the site's auth store, as every action does).
    'probe'           => handle_probe($cfg, $in),
    // The home-screen widget's own records (lib/widgetpull.php): read-only, answered from the heads alone when nothing moved.
    'widget_pull'     => handle_widget_pull($cfg, $in),
    // The phone's APNs token, so a change made elsewhere wakes it (lib/push.php); unregister on sign-out.
    'push_register'   => handle_push_register($cfg, $in),
    'push_unregister' => handle_push_unregister($cfg, $in),
    'note_part_put'   => handle_note_part_put($cfg, $in),
    'note_part_get'   => handle_note_part_get($cfg, $in),
    // Public, and deliberately: the MealMind deploy asks this before it ships,
    // so a client can never go out in front of an API that would silently
    // merge its records into CalMind's store. See handle_spaces().
    'spaces'          => handle_spaces(),
    // Public and read-only: only ok|missing for the mail worker. The deploy's served-page proof asks it.
    'health'          => handle_health($cfg),
    'recipe_fetch'    => handle_recipe_fetch($cfg, $in),
    // The last fallback, asked for by MealMind only after every other reader failed: the Internet Archive's copy.
    'recipe_archive'  => handle_recipe_archive($cfg, $in),
    'calsub_fetch'    => handle_calsub_fetch($cfg, $in),
    'calsub_discover' => handle_calsub_discover($cfg, $in),
    // The meeting-request pair is PUBLIC (the page is a link anyone may
    // hold); the mail answer is the owner's client and requires auth.
    'meetreq_slots'   => handle_meetreq_slots($cfg, $in),
    'meetreq_create'  => handle_meetreq_create($cfg, $in),
    'meetreq_mail'    => handle_meetreq_mail($cfg, $in),
    // The owner's own day, clashes and all — auth'd, and about no calendar
    // but the caller's own.
    'meetreq_day'     => handle_meetreq_day($cfg, $in),
    'passkey_register_begin'  => handle_passkey_register_begin($cfg),
    'passkey_register_finish' => handle_passkey_register_finish($cfg, $in),
    'passkey_login_begin'     => handle_passkey_login_begin($cfg),
    'passkey_login_finish'    => handle_passkey_login_finish($cfg, $in),
    'passkey_list'            => handle_passkey_list($cfg),
    'passkey_remove'          => handle_passkey_remove($cfg, $in),
    default           => fail(400, 'unknown action'),
};
} catch (Throwable $e) {
    fail(500, $e->getMessage());
}
