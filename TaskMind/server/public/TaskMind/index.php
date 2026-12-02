<?php
declare(strict_types=1);
$instance = preg_match('/^(test|dev)\.seancheren\.com(?::\d+)?$/i', $_SERVER['HTTP_HOST'] ?? '', $m) ? '-' . strtolower($m[1]) : '';
// This file and its lib are one release: the lib is found by THIS directory's name (.taskmind/<stamp>/ holds this
// file, releases/<stamp>/lib the lib), never through a pointer. A stale cached copy of this file therefore still
// pairs with its own lib. TASKMIND_LIB_DIR (local preview, tests) wins; with neither, fail closed without a path.
$stamp = preg_match('/^\d{14}-\d+$/', basename(__DIR__)) ? basename(__DIR__) : '';
$lib = getenv('TASKMIND_LIB_DIR') ?: ($stamp !== '' ? '/home/protected/taskmind' . $instance . '/releases/' . $stamp . '/lib' : '');
if ($lib === '' || !is_file($lib . '/bootstrap.php')) { http_response_code(503); echo 'TaskMind is temporarily unavailable.'; exit; }
require $lib . '/bootstrap.php';
// The shared sign-in is the only sign-in: the gate has already sent a visitor with no session to the account page, a write without the
// session's token away with a 403, and an instance that is off or TaskMind held away with a 503. What runs below is a signed-in person.
try { tm_gate(); }
catch (\TaskMind\RequestError $e) { http_response_code($e->status); echo 'TaskMind is temporarily unavailable.'; exit; }
$error = '';
if (!in_array($_SERVER['REQUEST_METHOD'], ['GET', 'HEAD'], true)) {
    // Signing in and out happens at the account page; a post here would be a second door. The one post this page's own Sign out button
    // makes is handed on to the account page untouched (307 keeps the method and the form, token included), which signs the person out
    // there: nothing here ends a session. Anything else is refused.
    if ($_SERVER['REQUEST_METHOD'] === 'POST' && ($_POST['action'] ?? null) === 'logout') { header('Location: ' . mss_url_prefix(app_config(), $_SERVER) . '/account/', true, 307); exit; }
    header('Allow: GET, HEAD'); http_response_code(405); echo 'Sign in and out on the account page.'; exit;
}
// Signed in is not enough: the person must be on the team (the gate reads the workspace on every request). Anyone else sees a
// Sign out, with the reason, and no app.
$member = null;
try { $member = tm_member(); }
catch (\TaskMind\RequestError $e) { http_response_code($e->status); $error = $e->getMessage(); }
catch (\Throwable $e) { error_log('TaskMind gate failed: ' . get_class($e)); http_response_code(503); $error = 'TaskMind is temporarily unavailable.'; }
// Where a Sign out form posts, and where the account page then sends the browser: the sign-in it asks for.
// In an installed shell (a native_<app> cookie, mss_native_context()) Sign out posts native_signout to this page instead, which the
// gate answers by revoking that app session only; Account is a plain link to the account page, which the shell opens in the system browser.
$native = \function_exists('mss_native_context') ? mss_native_context() : null;
$prefix = mss_url_prefix(app_config(), $_SERVER);
$signOut = $native !== null
    ? ['action' => tm_page_path(), 'next' => '', 'op' => 'native_signout', 'account' => $prefix . '/account/']
    : ['action' => $prefix . '/account/', 'next' => mss_account_url(app_config(), $_SERVER, tm_page_path()), 'op' => 'logout', 'account' => ''];
?><!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover">
<meta name="theme-color" content="#111111"><meta name="robots" content="noindex,nofollow">
<title>TaskMind</title><link rel="icon" type="image/svg+xml" href="./icon.svg">
<link rel="stylesheet" href="./assets/app.css">
</head><body>
<?php if ($member === null): ?>
<main class="login"><img class="brand-mark" src="./icon.svg" alt="" width="72" height="72"><h1>TaskMind</h1>
<form method="post" action="<?= tm_escape($signOut['action']) ?>" class="login-form">
<input type="hidden" name="action" value="<?= tm_escape($signOut['op']) ?>"><?php if ($signOut['next'] !== ''): ?><input type="hidden" name="next" value="<?= tm_escape($signOut['next']) ?>"><?php endif; ?><input type="hidden" name="csrf" value="<?= tm_escape($_SESSION['csrf']) ?>">
<p class="error" role="alert"><?= tm_escape($error) ?></p>
<button class="primary" type="submit">Sign out</button></form></main>
<?php else: ?>
<div id="app"<?php if ($native !== null): ?> data-signout-action="<?= tm_escape($signOut['action']) ?>" data-signout-op="native_signout" data-account-href="<?= tm_escape($signOut['account']) ?>"<?php else: ?> data-signout-action="<?= tm_escape($signOut['action']) ?>" data-signout-next="<?= tm_escape($signOut['next']) ?>"<?php endif; ?>><div id="root"><p class="loading" role="status">Opening TaskMind…</p></div></div>
<script src="./assets/app.js" defer></script>
<?php endif; ?>
</body></html>
