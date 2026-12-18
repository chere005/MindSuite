<?php
/**
 * Detached push sender (lib/push.php), started by push_after_commit through worker_spawn, as the mail worker is and for
 * the same reason: NearlyFreeSpeech runs PHP as CGI, so nothing can be sent after the reply, and a sync must not wait
 * for APNs. The job ({"kind":"push","user"}) arrives on stdin; the worker waits for the scheduled moment (the end of
 * the pacing gap, at most PUSH_GAP seconds), then sends one background push to each of that account's devices.
 */
if (PHP_SAPI === 'cli' || PHP_SAPI === 'cgi' || PHP_SAPI === 'cgi-fcgi') {
    require_once __DIR__ . '/app.php';
    $job = json_decode((string) @file_get_contents('php://stdin'), true);
    if (is_array($job) && ($job['kind'] ?? '') === 'push' && is_string($job['user'] ?? null) && preg_match('/\A[A-Za-z0-9_.-]{1,64}\z/', $job['user'])) {
        app_clock();
        push_run(app_config(), $job['user']);
    }
}
