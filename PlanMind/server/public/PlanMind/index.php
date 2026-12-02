<?php
declare(strict_types=1);
$instance = preg_match('/^(test|dev)\.seancheren\.com(?::\d+)?$/i', $_SERVER['HTTP_HOST'] ?? '', $m) ? '-' . strtolower($m[1]) : '';
// This file and its lib are one release: the lib is found by THIS directory's name (.planmind/<stamp>/ holds this
// file, releases/<stamp>/lib the lib), never through a pointer. A stale cached copy of this file therefore still
// pairs with its own lib. PLANMIND_LIB_DIR (local preview, tests) wins; with neither, fail closed without a path.
$stamp = preg_match('/^\d{14}-\d+$/', basename(__DIR__)) ? basename(__DIR__) : '';
$lib = getenv('PLANMIND_LIB_DIR') ?: ($stamp !== '' ? '/home/protected/planmind' . $instance . '/releases/' . $stamp . '/lib' : '');
if ($lib === '' || !is_file($lib . '/bootstrap.php')) { http_response_code(503); echo 'PlanMind is temporarily unavailable.'; exit; }
require $lib . '/bootstrap.php';
// Without the two people (the private config's `people`, people.php) nobody can plan: fail closed before anything else.
if (!\PlanMind\pm_people_configured()) { http_response_code(503); echo 'PlanMind is temporarily unavailable.'; exit; }
// The shared sign-in is the only sign-in: the gate has already sent a visitor with no session to the account page, a write without the
// session's token away with a 403, and an instance that is off or PlanMind held away with a 503. What runs below is a signed-in person.
try { pm_gate(); }
catch (\PlanMind\RequestError $e) { http_response_code($e->status); echo 'PlanMind is temporarily unavailable.'; exit; }
if (!in_array($_SERVER['REQUEST_METHOD'], ['GET', 'HEAD'], true)) {
    // Signing in and out happens at the account page (the page's Sign out form posts there); a post here would be a second door.
    header('Allow: GET, HEAD'); http_response_code(405); echo 'Sign in and out on the account page.'; exit;
}
$error = '';
$user = pm_user();
if ($user === null) { http_response_code(403); $error = 'This planner is private to the two people who share it.'; }
// Where a Sign out form posts, and where the account page then sends the browser: the sign-in it asks for.
// In an installed shell (a native_<app> cookie, mss_native_context()) Sign out posts native_signout to this page instead, which the
// gate answers by revoking that app session only; Account is a plain link to the account page, which the shell opens in the system browser.
$native = \function_exists('mss_native_context') ? mss_native_context() : null;
$prefix = mss_url_prefix(app_config(), $_SERVER);
$signOut = $native !== null
    ? ['action' => pm_page_path(), 'next' => '', 'op' => 'native_signout', 'account' => $prefix . '/account/']
    : ['action' => $prefix . '/account/', 'next' => mss_account_url(app_config(), $_SERVER, pm_page_path()), 'op' => 'logout', 'account' => ''];
?><!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover">
<meta name="theme-color" content="#111111"><meta name="robots" content="noindex,nofollow">
<title>PlanMind</title><link rel="icon" type="image/svg+xml" href="./icon.svg">
<link rel="stylesheet" href="./assets/app.css">
</head><body>
<?php if ($user === null): ?>
<main class="login"><img class="brand-mark" src="./icon.svg" alt="" width="72" height="72"><h1>PlanMind</h1>
<form method="post" action="<?= pm_escape($signOut['action']) ?>" class="login-form">
<input type="hidden" name="action" value="<?= pm_escape($signOut['op']) ?>"><?php if ($signOut['next'] !== ''): ?><input type="hidden" name="next" value="<?= pm_escape($signOut['next']) ?>"><?php endif; ?><input type="hidden" name="csrf" value="<?= pm_escape($_SESSION['csrf']) ?>">
<p class="error" role="alert"><?= pm_escape($error) ?></p>
<button class="primary" type="submit">Sign out</button></form></main>
<?php else: ?>
<div id="app"<?php if ($native !== null): ?> data-signout-action="<?= pm_escape($signOut['action']) ?>" data-signout-op="native_signout" data-account-href="<?= pm_escape($signOut['account']) ?>"<?php else: ?> data-signout-action="<?= pm_escape($signOut['action']) ?>" data-signout-next="<?= pm_escape($signOut['next']) ?>"<?php endif; ?>><div id="root"><p class="loading" role="status">Opening your day…</p></div></div>
<script src="./assets/app.js" defer></script>
<?php endif; ?>
</body></html>
