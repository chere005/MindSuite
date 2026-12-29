<?php
/**
 * Silent push: wake the owner's suspended phone app when another device changes his store, so the home-screen widget
 * and the watch catch up in seconds instead of at iOS's background-refresh discretion (the owner, 2026-12-18: "calmind
 * hasn't been updating quickly on widget or watch ... when i add things in mindsuite").
 *
 * The phone registers its APNs device token (push_register). A sync that commits a change to the caller's own store
 * schedules one background push (content-available, priority 5, collapsed) to every other registered device of that
 * account. The phone wakes, runs its ordinary sync, and that sync's push feeds the widget and the watch (the same path
 * as the foreground; WatchBridgeModule.swift). iOS still decides delivery: it throttles background pushes and never
 * wakes an app the user force-quit.
 *
 * Cost and pacing: nothing at all unless APNs is configured and the account has a registered device. Then at most one
 * push per account per PUSH_GAP seconds: the first change pushes at once, later ones inside the gap are carried by one
 * trailing push at its end, so the LAST change always gets one. The send runs in a detached worker (push-worker.php,
 * spawned like the mail worker: NFSN's CGI cannot answer first and send after), never in the request.
 *
 * Config (lib/config.php, private): 'apns' => ['key_file' => '/home/private/AuthKey_XXXX.p8', 'key_id' => 'XXXX',
 * 'team_id' => 'XXXX', 'topic' => 'com.seancheren.calmind']. Without it, push_register still records devices (so
 * switching it on later needs no re-registration) and nothing is sent.
 */

/** Seconds between two pushes to one account. */
const PUSH_GAP = 30;
/** The most devices one account keeps registered (newest win). */
const PUSH_MAX_DEVICES = 8;
/** An APNs device token: hex (32 bytes today; Apple allows them to grow). */
const PUSH_TOKEN_RE = '/\A[0-9a-f]{64,200}\z/';
/** A device not re-registered in this long is dropped (the app re-registers at every launch). */
const PUSH_DEVICE_TTL = 60 * 86400;

function push_file(array $cfg, string $user): string
{
    return $cfg['data_dir'] . '/push-' . $user . '.json';
}

/** Off the host only: a test harness's override (outbox dir, stub URL, gap). Never honoured on NFSN. */
function push_test_env(string $name): string
{
    if (str_starts_with(__DIR__, '/home/protected/')) { return ''; }
    $v = getenv($name);
    return is_string($v) ? $v : '';
}

/**
 * How pushes leave this server: ['kind' => 'apns', ...config] when APNs is configured, ['kind' => 'outbox', 'dir']
 * for a test harness (each push written as one JSON line instead of sent), or null (registration only).
 */
function push_transport(array $cfg): ?array
{
    $outbox = push_test_env('CALMIND_PUSH_OUTBOX');
    if ($outbox !== '') { return ['kind' => 'outbox', 'dir' => $outbox]; }
    $a = $cfg['apns'] ?? null;
    if (!is_array($a)) { return null; }
    foreach (['key_file', 'key_id', 'team_id', 'topic'] as $k) {
        if (!is_string($a[$k] ?? null) || $a[$k] === '') { return null; }
    }
    if (!is_readable($a['key_file'])) { return null; }
    // APNs speaks only HTTP/2: a PHP whose cURL lacks it can send nothing, and says so (push_register answers push:false).
    if (!push_http2_ok() && push_test_env('CALMIND_APNS_URL') === '') {
        error_log('calmind push: APNs is configured but this PHP\'s cURL has no HTTP/2');
        return null;
    }
    return ['kind' => 'apns'] + $a;
}

function push_http2_ok(): bool
{
    return function_exists('curl_version') && defined('CURL_VERSION_HTTP2') && ((curl_version()['features'] ?? 0) & CURL_VERSION_HTTP2) !== 0;
}

function push_gap(): int
{
    $g = push_test_env('CALMIND_PUSH_GAP');
    return preg_match('/\A\d{1,4}\z/', $g) ? (int) $g : PUSH_GAP;
}

/**
 * Read-modify-write of one account's push file under its lock. $fn gets and returns the state. A damaged one starts over:
 * every phone registers again at each launch.
 */
function push_tx(array $cfg, string $user, callable $fn): mixed
{
    return with_lock($cfg, 'push-' . $user, function () use ($cfg, $user, $fn) {
        $file = push_file($cfg, $user);
        $st = store_read_rebuildable($cfg, $file);
        $st['devices'] = is_array($st['devices'] ?? null) ? array_values($st['devices']) : [];
        $before = $st;
        $out = $fn($st);
        if ($st !== $before) { store_write($cfg, $file, $st); }
        return $out;
    });
}

/** The device token a request names, or '' (absent or not a token). */
function push_token_of(mixed $v): string
{
    $t = is_string($v) ? strtolower($v) : '';
    return preg_match(PUSH_TOKEN_RE, $t) ? $t : '';
}

/**
 * Pure: add or refresh one device, newest first, expired and surplus ones dropped. `env` is the APNs environment the
 * app's own provisioning profile names (sandbox for a development build, production otherwise).
 */
function push_with_device(array $devices, string $token, string $env, int $now): array
{
    $out = [['t' => $token, 'env' => $env, 'at' => $now]];
    foreach ($devices as $d) {
        if (!is_array($d) || ($d['t'] ?? '') === $token) { continue; }
        if ((int) ($d['at'] ?? 0) < $now - PUSH_DEVICE_TTL) { continue; }
        $out[] = $d;
    }
    return array_slice($out, 0, PUSH_MAX_DEVICES);
}

/**
 * Pure: what a committed change does to the pacing state. Returns [state, spawn?]. A push already scheduled carries
 * this change too (it reads nothing from the request), so it only widens who gets it: a change from a device other
 * than the one excluded means every device. Otherwise one is scheduled for now, or for the end of the gap.
 */
function push_schedule(array $st, string $except, int $now, int $gap): array
{
    $devices = array_filter($st['devices'] ?? [], fn($d) => is_array($d) && ($d['t'] ?? '') !== $except);
    $wake = isset($st['wake']) ? (int) $st['wake'] : null;
    // A scheduled push whose worker never ran (killed, never started) is forgotten after a while, not trusted forever.
    if ($wake !== null && $wake >= $now - 2 * $gap - 60) {
        if (($st['except'] ?? '') !== $except) { $st['except'] = ''; }
        return [$st, false];
    }
    if ($devices === []) { return [$st, false]; }
    $st['wake'] = max($now, (int) ($st['last'] ?? 0) + $gap);
    $st['except'] = $except;
    return [$st, true];
}

/**
 * After a sync committed a change to $user's own store: schedule the push, and start the worker that sends it.
 * $except is the writing device's own token (it has the change already). Never throws: a push is a nicety.
 */
function push_after_commit(array $cfg, string $user, string $except): void
{
    try {
        if (push_transport($cfg) === null) { return; }
        if (!is_file(push_file($cfg, $user))) { return; }   // no device ever registered: not even the lock
        $gap = push_gap();
        $spawn = push_tx($cfg, $user, function (array &$st) use ($except, $gap) {
            [$st, $spawn] = push_schedule($st, $except, time(), $gap);
            return $spawn;
        });
        if ($spawn && !worker_spawn($cfg, __DIR__ . '/push-worker.php', ['kind' => 'push', 'user' => $user])) {
            // No process: send inline rather than not at all (slower reply, same outcome).
            push_run($cfg, $user);
        }
    } catch (Throwable $e) {
        error_log('calmind push: not scheduled: ' . $e->getMessage());
    }
}

/** The worker's job: wait for the scheduled moment, take the schedule, send to each device, drop dead tokens. */
function push_run(array $cfg, string $user): void
{
    $transport = push_transport($cfg);
    if ($transport === null) { return; }
    $wake = push_tx($cfg, $user, fn(array &$st) => isset($st['wake']) ? (int) $st['wake'] : null);
    if ($wake === null) { return; }
    $wait = $wake - microtime(true);
    if ($wait > 0) { usleep((int) (min($wait, push_gap()) * 1e6)); }
    $job = push_tx($cfg, $user, function (array &$st) {
        if (!isset($st['wake'])) { return null; }
        $except = (string) ($st['except'] ?? '');
        unset($st['wake'], $st['except']);
        // Rounded UP, so the next push waits at least the whole gap whatever the fraction of this second.
        $st['last'] = (int) ceil(microtime(true));
        return array_values(array_filter($st['devices'], fn($d) => is_array($d) && ($d['t'] ?? '') !== $except));
    });
    if (!$job) { return; }
    $dead = [];
    foreach ($job as $d) {
        $r = push_send($cfg, $transport, (string) $d['t'], (string) ($d['env'] ?? 'production'));
        // 410 Unregistered, or 400 BadDeviceToken / DeviceTokenNotForTopic: that device will never take one.
        if ($r['status'] === 410 || ($r['status'] === 400 && in_array($r['reason'], ['BadDeviceToken', 'DeviceTokenNotForTopic'], true))) {
            $dead[] = (string) $d['t'];
        } elseif ($r['status'] !== 200) {
            error_log('calmind push: APNs ' . $r['status'] . ' ' . $r['reason']);
        }
    }
    if ($dead !== []) {
        push_tx($cfg, $user, function (array &$st) use ($dead) {
            $st['devices'] = array_values(array_filter($st['devices'], fn($d) => !in_array($d['t'] ?? '', $dead, true)));
        });
    }
}

/** The one background push: no alert, no sound, nothing shown; collapsed so APNs holds only the newest. */
function push_payload(): array
{
    return ['aps' => ['content-available' => 1]];
}

/** Send one push. Returns ['status' => HTTP status (0: no answer), 'reason' => APNs reason or an error]. */
function push_send(array $cfg, array $transport, string $token, string $env): array
{
    $headers = [
        'apns-push-type' => 'background',
        'apns-priority' => '5',
        'apns-collapse-id' => 'calmind-fresh',
        'apns-expiration' => (string) (time() + 3600),
    ];
    if ($transport['kind'] === 'outbox') {
        @mkdir($transport['dir'], 0700, true);
        $line = json_encode(['token' => $token, 'env' => $env, 'at' => microtime(true), 'headers' => $headers,
            'payload' => push_payload()], JSON_UNESCAPED_SLASHES);
        file_put_contents($transport['dir'] . '/outbox.jsonl', $line . "\n", FILE_APPEND | LOCK_EX);
        return ['status' => 200, 'reason' => ''];
    }
    $headers['apns-topic'] = $transport['topic'];
    $headers['authorization'] = 'bearer ' . apns_provider_token($cfg, $transport, time());
    $host = $env === 'sandbox' ? 'https://api.sandbox.push.apple.com' : 'https://api.push.apple.com';
    $base = push_test_env('CALMIND_APNS_URL') ?: $host;
    return apns_post($base . '/3/device/' . $token, $headers, json_encode(push_payload()));
}

/** One HTTP/2 POST to APNs (HTTP/1.1 to a test stub). */
function apns_post(string $url, array $headers, string $body): array
{
    if (!function_exists('curl_init')) { return ['status' => 0, 'reason' => 'no cURL']; }
    $h = [];
    foreach ($headers as $k => $v) { $h[] = $k . ': ' . $v; }
    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_POST => true,
        CURLOPT_POSTFIELDS => $body,
        CURLOPT_HTTPHEADER => $h,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_CONNECTTIMEOUT => 10,
        CURLOPT_TIMEOUT => 20,
        // APNs speaks only HTTP/2. Over https this negotiates it (ALPN); a plain-http test stub stays on 1.1.
        CURLOPT_HTTP_VERSION => str_starts_with($url, 'https:') ? CURL_HTTP_VERSION_2TLS : CURL_HTTP_VERSION_1_1,
    ]);
    $raw = curl_exec($ch);
    $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    $err = $raw === false ? curl_error($ch) : '';
    $reason = $err;
    if (is_string($raw) && $raw !== '') {
        $j = json_decode($raw, true);
        if (is_array($j) && is_string($j['reason'] ?? null)) { $reason = $j['reason']; }
    }
    return ['status' => $status, 'reason' => $reason];
}

function push_b64url(string $bin): string
{
    return rtrim(strtr(base64_encode($bin), '+/', '-_'), '=');
}

/**
 * The APNs provider token: an ES256 JWT signed with the .p8 key. Apple refuses one older than an hour and answers
 * TooManyProviderTokenUpdates to one minted more often than every 20 minutes, so it is cached (data dir) for 40.
 */
function apns_provider_token(array $cfg, array $apns, int $now): string
{
    $cache = $cfg['data_dir'] . '/apns-jwt.json';
    return with_lock($cfg, 'apns-jwt', function () use ($cfg, $apns, $now, $cache) {
        $c = store_read_rebuildable($cfg, $cache);
        if (($c['kid'] ?? '') === $apns['key_id'] && (int) ($c['iat'] ?? 0) > $now - 40 * 60 && is_string($c['jwt'] ?? null)) {
            return $c['jwt'];
        }
        $jwt = apns_jwt((string) file_get_contents($apns['key_file']), $apns['key_id'], $apns['team_id'], $now);
        store_write($cfg, $cache, ['kid' => $apns['key_id'], 'iat' => $now, 'jwt' => $jwt]);
        return $jwt;
    });
}

/** Pure: the ES256 JWT APNs takes ({alg,kid}.{iss,iat}), its signature in JOSE's raw r||s form. */
function apns_jwt(string $p8, string $keyId, string $teamId, int $iat): string
{
    $key = openssl_pkey_get_private($p8);
    if ($key === false) { throw new RuntimeException('the APNs key does not read'); }
    $input = push_b64url(json_encode(['alg' => 'ES256', 'kid' => $keyId])) . '.' . push_b64url(json_encode(['iss' => $teamId, 'iat' => $iat]));
    if (!openssl_sign($input, $der, $key, OPENSSL_ALGO_SHA256)) { throw new RuntimeException('the APNs key does not sign'); }
    return $input . '.' . push_b64url(ecdsa_der_to_raw($der, 32));
}

/** An ECDSA signature from openssl (DER SEQUENCE of two INTEGERs) as JOSE wants it: r and s, each $n bytes. */
function ecdsa_der_to_raw(string $der, int $n): string
{
    $pos = 2;
    if ((ord($der[1]) & 0x80) !== 0) { $pos += ord($der[1]) & 0x7f; }   // long-form sequence length
    $out = '';
    for ($i = 0; $i < 2; $i++) {
        if (ord($der[$pos]) !== 0x02) { throw new RuntimeException('not an ECDSA signature'); }
        $len = ord($der[$pos + 1]);
        $int = substr($der, $pos + 2, $len);
        $pos += 2 + $len;
        $int = ltrim($int, "\0");
        if (strlen($int) > $n) { throw new RuntimeException('ECDSA integer too long'); }
        $out .= str_pad($int, $n, "\0", STR_PAD_LEFT);
    }
    return $out;
}

// ---------------------------------------------------------------- actions

/** The phone's APNs device token, recorded for this account (re-sent at every launch, so it stays fresh). */
function handle_push_register(array $cfg, array $in): never
{
    $user = require_auth($cfg);
    $token = push_token_of($in['token'] ?? null);
    if ($token === '') { fail(400, 'bad push token'); }
    $env = ($in['env'] ?? '') === 'sandbox' ? 'sandbox' : 'production';
    push_tx($cfg, $user, function (array &$st) use ($token, $env) {
        $st['devices'] = push_with_device($st['devices'], $token, $env, time());
    });
    reply(200, ['ok' => true, 'push' => push_transport($cfg) !== null]);
}

/** Sign-out: this device no longer wants this account's pushes. */
function handle_push_unregister(array $cfg, array $in): never
{
    $user = require_auth($cfg);
    $token = push_token_of($in['token'] ?? null);
    if ($token !== '' && is_file(push_file($cfg, $user))) {
        push_tx($cfg, $user, function (array &$st) use ($token) {
            $st['devices'] = array_values(array_filter($st['devices'], fn($d) => ($d['t'] ?? '') !== $token));
        });
    }
    reply(200, ['ok' => true]);
}
