<?php
/**
 * The bench's server: MealMind's own e2e-router.php for /MealMind, and CalMind's
 * e2e router (CalMind/e2e/router.php) for everything else, which is the API at
 * /calmind/api, the site's REAL /account/ pages (the suite's shared sign-in, the
 * app's only one) and the test-only POST /__e2e/account that plants an account
 * in the scratch shared store. bench.mjs starts it with the same scratch
 * environment CalMind/e2e/serve.cjs uses; nothing here reads a real config.
 *
 *   CALMIND_REPO   the CalMind checkout (default: the sibling ../CalMind)
 */

$uri = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH) ?: '/';
if (str_starts_with($uri, '/MealMind')) {
    return require dirname(__DIR__, 2) . '/e2e-router.php';
}
$calmind = getenv('CALMIND_REPO') ?: dirname(__DIR__, 3) . '/CalMind';
return require $calmind . '/e2e/router.php';
