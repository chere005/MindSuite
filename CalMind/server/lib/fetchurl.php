<?php

/**
 * Fetching a URL the user supplied.
 *
 * Both routes into somebody else's calendar need this and nothing else is
 * decided yet: a subscribed .ics link is a GET, and CalDAV is a GET with
 * different verbs on top. So it is built once, carefully, and wired to
 * nothing until the owner says which route.
 *
 * The care is the point. A URL typed into an app becomes a request made BY
 * THE SERVER, from inside the host, which is a different thing from a request
 * made by a browser: it can reach addresses the user cannot. That is
 * server-side request forgery, and the defence is to resolve the name first
 * and refuse anything that is not a public address — on every redirect hop,
 * not just the first, because a redirect is exactly how the check gets walked
 * around.
 *
 * Also bounded in time and size. A calendar someone points at a 4GB file, or
 * at a socket that accepts and never answers, must not take the server with
 * it.
 */

const FETCH_TIMEOUT   = 15;               // seconds, whole request
const FETCH_MAX_BYTES = 32 * 1024 * 1024; // room for large calendars and CalDAV XML overhead
const FETCH_MAX_HOPS  = 4;

/** True when this address is one the server should never be asked to reach. */
function fetch_ip_is_private(string $ip): bool
{
    // IPv6 first: the flags below cover ::1, fc00::/7 and fe80::/10, but an
    // address that CARRIES an IPv4 one (::ffff:127.0.0.1, ::127.0.0.1,
    // 64:ff9b::7f00:1) reaches that IPv4 address, so it is judged by it.
    if (str_contains($ip, ':')) {
        $b = @inet_pton($ip);
        if ($b === false || strlen($b) !== 16) {
            return true;
        }
        $v4 = inet_ntop(substr($b, 12));
        if (str_starts_with($b, str_repeat("\0", 10) . "\xff\xff")   // ::ffff:0:0/96, mapped
            || str_starts_with($b, str_repeat("\0", 12))                // ::/96, compatible (and :: and ::1)
            || str_starts_with($b, "\x00\x64\xff\x9b" . str_repeat("\0", 8))) { // 64:ff9b::/96, NAT64
            return $v4 === false || fetch_ip_is_private($v4); // :: and ::1 land on 0.0.0.0/8, refused
        }
        $first = ord($b[0]);
        if ($first === 0xff || ($first & 0xfe) === 0xfc || ($first === 0xfe && (ord($b[1]) & 0xc0) === 0x80)) {
            return true;  // multicast, unique-local fc00::/7, link-local fe80::/10
        }
        if (str_starts_with($b, "\x20\x01\x0d\xb8")) {
            return true;  // 2001:db8::/32, documentation only
        }
    }
    // Loopback, private, link-local, and anything reserved. FILTER_FLAG_NO_*
    // does the work; the explicit checks cover what it does not.
    if (filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE) === false) {
        return true;
    }
    if ($ip === '0.0.0.0' || str_starts_with($ip, '127.') || str_starts_with($ip, '169.254.')) {
        return true;
    }
    // The cloud metadata address, which is the classic target and is NOT in
    // any private range.
    return $ip === '169.254.169.254';
}

/**
 * The absolute URL a Location header means, given the request it answers.
 *
 * Pulled out of the redirect branch so it can be tested: a redirect cannot be
 * exercised locally (every reachable test server is on 127.0.0.1, which the
 * address guard refuses before any of this runs), so this arithmetic was the
 * part with no cover at all. Mutation found it — replacing the recursive call
 * outright broke nothing.
 *
 * Two things it got wrong, both found by writing the cases down:
 *
 *  · THE PORT WAS DROPPED. 'https://example.com:8443/a' redirecting to '/c'
 *    resolved to 'https://example.com/c' — port 443, a different service on
 *    the same host, fetched without anyone saying so.
 *  · A PROTOCOL-RELATIVE Location ('//other.example/x') is not matched by
 *    ^https?:// so it was treated as a path, giving
 *    'https://example.com//other.example/x'. Safe — it stays on the host
 *    already checked — and wrong: it silently fetched something nobody meant.
 *    It takes the current scheme now, and the host it names is re-checked by
 *    fetch_url like any other.
 */
function fetch_next_url(array $u, string $location): string
{
    if (preg_match('#^https?://#i', $location)) {
        return $location;
    }
    if (str_starts_with($location, '//')) {
        return $u['scheme'] . ':' . $location;
    }
    $authority = $u['host'] . (isset($u['port']) ? ':' . $u['port'] : '');
    return $u['scheme'] . '://' . $authority . (str_starts_with($location, '/') ? '' : '/') . $location;
}

/**
 * The addresses a host may be fetched at: every A and AAAA answer, each one
 * public, or null when there is none or ANY is private. Every address, not
 * the first: a name that answers with one public and one loopback address is
 * a way through otherwise. AAAA as well as A, because curl will happily
 * connect over IPv6 to an address an IPv4-only check never saw.
 *
 * The list is then PINNED into curl (CURLOPT_RESOLVE), so the connection goes
 * to exactly the addresses checked here. Without that curl resolves the name
 * a second time, and a name with a short TTL can answer public to this check
 * and private to curl a moment later (DNS rebinding).
 *
 * @param null|callable(string):array{0:string[],1:string[]} $resolve  [A answers, AAAA answers]; tests stub it.
 * @return string[]|null
 */
/** A name's A and AAAA answers, as [A, AAAA]: the look-up fetch_resolve_pinned and the archive step use. */
function fetch_dns_answers(string $h): array
{
    $aaaa = [];
    foreach (@dns_get_record($h, DNS_AAAA) ?: [] as $r) {
        if (isset($r['ipv6'])) {
            $aaaa[] = (string) $r['ipv6'];
        }
    }
    return [gethostbynamel($h) ?: [], $aaaa];
}

function fetch_resolve_pinned(string $host, ?callable $resolve = null): ?array
{
    if ($host === '') {
        return null;
    }
    $literal = trim($host, '[]');
    if (filter_var($literal, FILTER_VALIDATE_IP)) {
        return fetch_ip_is_private($literal) ? null : [$literal];
    }
    $resolve ??= 'fetch_dns_answers';
    [$a, $aaaa] = $resolve($host);
    $ips = array_values(array_unique(array_merge($a, $aaaa)));
    if (!$ips) {
        return null;
    }
    foreach ($ips as $ip) {
        if (!filter_var($ip, FILTER_VALIDATE_IP) || fetch_ip_is_private($ip)) {
            return null;
        }
    }
    return $ips;
}

/** True when the host resolves to public addresses only (fetch_resolve_pinned, kept for its callers). */
function fetch_host_is_public(string $host): bool
{
    return fetch_resolve_pinned($host) !== null;
}

/**
 * The sink fetch_url writes the body into: appends to $buf and aborts the
 * transfer (curl error 23) once the body passes $max bytes. Counted on what
 * curl hands over, which is the DECODED body when compression is on, so a
 * small gzip that inflates to gigabytes stops at the cap exactly like a large
 * plain body does; the progress callback alone counts wire bytes and would
 * not.
 */
function fetch_body_sink(string &$buf, int $max): callable
{
    return function ($ch, string $chunk) use (&$buf, $max): int {
        if (strlen($buf) + strlen($chunk) > $max) {
            return -1;
        }
        $buf .= $chunk;
        return strlen($chunk);
    };
}

/**
 * The options a recipe page fetch sends. Measured from the web host on
 * 2026-11-29 (MealMind/docs/RECIPE-URLS.md): foodnetwork.com answers 403 to any
 * client that does not offer compression and 200 to one that does, and that
 * one change moved 3 of 75 recipe links from refused to read. Browser-style
 * headers made it WORSE (Cloudflare challenged 17 of 75 instead of 5), so the
 * request stays an honest one that says it is MealMind.
 */
const FETCH_RECIPE_OPTS = [
    'ua'     => 'MealMind/1.0 (recipe import)',
    'accept' => 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
    'decode' => true,
];

/** The Internet Archive's two hosts, and nothing else, for the archive fallback's every hop. */
const ARCHIVE_HOSTS = ['archive.org', 'web.archive.org'];

/**
 * The snapshot the Wayback Machine's availability answer names, or null: a 14-digit timestamp of an archived 200.
 * Only the TIMESTAMP is taken from the answer; the snapshot URL is built here from it and the person's own link, so
 * nothing in the answer can point the next request anywhere else.
 *
 * @return array{timestamp:string,date:string,url:string}|null
 */
function recipe_archive_snapshot(string $answer, string $url): ?array
{
    $j = json_decode($answer, true);
    $c = is_array($j) ? ($j['archived_snapshots']['closest'] ?? null) : null;
    if (!is_array($c) || ($c['available'] ?? false) !== true) {
        return null;
    }
    $ts = (string) ($c['timestamp'] ?? '');
    $status = (string) ($c['status'] ?? '200');
    if (!preg_match('/^(\d{4})(\d{2})(\d{2})\d{6}$/', $ts, $m) || $status !== '200') {
        return null;
    }
    return [
        'timestamp' => $ts,
        'date' => "$m[1]-$m[2]-$m[3]",
        // id_ : the page as it was archived, without the Wayback toolbar or rewritten links.
        'url' => 'https://web.archive.org/web/' . $ts . 'id_/' . $url,
    ];
}

/**
 * The LAST way a recipe link is read (the owner approved it on 2026-11-29): the Internet Archive's copy. MealMind asks
 * for it only after the server's fetch, the device's own fetch and the in-app browser reader have all failed to find
 * a recipe, so a link goes to archive.org only when nothing else worked. Two requests, both through the guarded
 * fetch_url with the recipe options and both held to the archive's own hosts: the availability API
 * (archive.org/wayback/available), then the snapshot it names (web.archive.org/web/<timestamp>id_/<link>). The answer
 * carries the snapshot's date so the app can say the recipe came from an older copy.
 *
 * $get is the fetch (tests stub it); an import of this kind is counted with recipe_fetch's.
 *
 * The link itself goes to archive.org, so a link that is not a public page's is never asked about: a private or
 * local-network host (by number, by a local name such as router.lan or a one-word host, or by a name that resolves to
 * a private address), and a link carrying a credential in its query (a private share link's token). A name that does
 * not resolve at all IS asked about: a site that has gone is what the archive is for. $resolve is the look-up (tests
 * stub it), as in fetch_resolve_pinned.
 *
 * @param null|callable(string,array):array $get
 * @param null|callable(string):array{0:string[],1:string[]} $resolve
 * @return array{ok:true,html:string,archived:array{timestamp:string,date:string,url:string}}|array{ok:false,error:string}
 */
function recipe_archive_read(string $url, ?callable $get = null, ?callable $resolve = null): array
{
    $get ??= static fn(string $u, array $opt): array => fetch_url($u, 0, $opt);
    $url = (string) preg_replace('/#.*$/s', '', $url); // a fragment is the browser's, never part of an archived address
    $u = parse_url($url);
    if (!is_array($u) || !in_array(strtolower((string) ($u['scheme'] ?? '')), ['http', 'https'], true) || ($u['host'] ?? '') === ''
        || isset($u['user']) || isset($u['pass'])) {
        return ['ok' => false, 'error' => 'that does not look like a web link'];
    }
    // A link to this computer's or a private network's address has no public copy, and is not sent anywhere.
    if (recipe_archive_link_is_private((string) $u['host'], (string) ($u['query'] ?? ''), $resolve)) {
        return ['ok' => false, 'error' => 'the Internet Archive has no copy of that page'];
    }
    $opt = FETCH_RECIPE_OPTS + ['hosts' => ARCHIVE_HOSTS];
    $q = $get('https://archive.org/wayback/available?url=' . rawurlencode($url), ['accept' => 'application/json'] + $opt);
    if (!($q['ok'] ?? false)) {
        return ['ok' => false, 'error' => 'the Internet Archive did not answer'];
    }
    $snap = recipe_archive_snapshot((string) $q['body'], $url);
    if ($snap === null) {
        return ['ok' => false, 'error' => 'the Internet Archive has no copy of that page'];
    }
    $p = $get($snap['url'], $opt);
    $body = (string) ($p['body'] ?? '');
    if (!($p['ok'] ?? false) || (stripos($body, '<html') === false && stripos($body, '<script') === false)) {
        return ['ok' => false, 'error' => "the Internet Archive's copy did not open"];
    }
    return ['ok' => true, 'html' => $body, 'archived' => $snap];
}

/** Local-network names: never a public site's, so never one the Internet Archive is asked about. */
const PRIVATE_NAME_SUFFIXES = ['.localhost', '.local', '.lan', '.home.arpa', '.internal', '.localdomain', '.home', '.corp', '.intranet', '.private'];

/** Query keys that carry a credential: a link with one is a private share, and is not handed to archive.org. */
const CREDENTIAL_QUERY_KEY = '/^(?:token|access_?token|auth|auth_?token|api_?key|apikey|key|secret|sig|signature|password|passwd|pwd|session|sessionid|sid|code|x-amz-signature|x-amz-credential)$/i';

/**
 * True when a link must not leave this server for the archive: see recipe_archive_read.
 *
 * @param null|callable(string):array{0:string[],1:string[]} $resolve
 */
function recipe_archive_link_is_private(string $host, string $query, ?callable $resolve = null): bool
{
    $host = rtrim(strtolower(trim($host, '[]')), '.');
    if ($host === '' || $host === 'localhost') {
        return true;
    }
    foreach (PRIVATE_NAME_SUFFIXES as $suffix) {
        if (str_ends_with($host, $suffix)) {
            return true;
        }
    }
    if (filter_var($host, FILTER_VALIDATE_IP)) {
        return fetch_ip_is_private($host);
    }
    if (!str_contains($host, '.')) {
        return true; // printer/, wiki/: the local network's search domain finds those
    }
    foreach (explode('&', $query) as $pair) {
        $key = urldecode(explode('=', $pair, 2)[0]);
        if ($key !== '' && preg_match(CREDENTIAL_QUERY_KEY, $key)) {
            return true;
        }
    }
    // A name: private if ANY answer is (fetch_resolve_pinned's rule); no answer at all is a gone site, and is asked.
    $resolve ??= 'fetch_dns_answers';
    [$a, $aaaa] = $resolve($host);
    $ips = array_merge($a, $aaaa);
    return $ips !== [] && fetch_resolve_pinned($host, static fn(string $h): array => [$a, $aaaa]) === null;
}

/**
 * @param array{ua?:string,accept?:string,decode?:bool,hosts?:string[]} $opt  Request options; none of them loosens the
 *        guards. Calendar callers pass nothing and get the request they always got. `hosts` NARROWS them: every hop's
 *        host must be one of these (the Internet Archive fallback, which must never be walked off archive.org).
 * @return array{ok:bool,status:int,body:string,error:string}
 */
function fetch_url(string $url, int $hops = 0, array $opt = []): array
{
    $no = fn(string $why): array => ['ok' => false, 'status' => 0, 'body' => '', 'error' => $why];

    if ($hops > FETCH_MAX_HOPS) {
        return $no('too many redirects');
    }
    $u = parse_url($url);
    if (!is_array($u) || !isset($u['scheme'])) {
        return $no('that does not look like a URL');
    }
    // The SCHEME is checked before the host, so file:///etc/passwd — which
    // parses with no host at all — is refused for the reason that is actually
    // true rather than for looking malformed. http as well as https: plenty
    // of calendar feeds are still plain, and refusing those would be a
    // surprise rather than a protection. What matters is WHERE it points.
    if (!in_array(strtolower($u['scheme']), ['http', 'https'], true)) {
        return $no('only http and https');
    }
    if (!isset($u['host'])) {
        return $no('that does not look like a URL');
    }
    if (isset($opt['hosts']) && !in_array(strtolower($u['host']), $opt['hosts'], true)) {
        return $no('that address is not one this request may go to');
    }
    $pinned = fetch_resolve_pinned($u['host']);
    if ($pinned === null) {
        return $no('that address is not one this server will fetch');
    }
    $port = (int) ($u['port'] ?? (strtolower($u['scheme']) === 'https' ? 443 : 80));

    $t = fetch_transfer($url, $opt, $u['host'], $port, $pinned, FETCH_MAX_BYTES);
    if ($t['error'] !== '') {
        return $no($t['error']);
    }
    [$status, $headers, $body] = [$t['status'], $t['headers'], $t['body']];

    if ($status >= 300 && $status < 400 && preg_match('/^Location:\s*(\S+)/mi', $headers, $m)) {
        // Re-entering fetch_url is what re-checks the address, so a redirect
        // to a private host is refused exactly like a direct one. That is
        // structural rather than tested: every server this harness can reach
        // lives on 127.0.0.1, which the first guard refuses, so no local test
        // can drive a real redirect at all. What CAN be tested is the address
        // this hands it, which is why that is now its own function.
        return fetch_url(fetch_next_url($u, $m[1]), $hops + 1, $opt);
    }
    if (strlen($body) > FETCH_MAX_BYTES) {
        return $no('that file is too big');
    }
    // A non-2xx used to come back with error:'' — technically true, since
    // nothing went wrong at THIS end, and useless to everyone above. The
    // recipe importer showed a blank message for a site that had plainly
    // refused it, which read to the user as a dead button. Every caller of
    // this deserves a sentence, so say it here once rather than in each of
    // them.
    $ok = $status >= 200 && $status < 300;
    $why = $ok ? '' : fetch_refusal_reason($status, $headers, $body);
    return ['ok' => $ok, 'status' => $status, 'body' => $body, 'error' => $why];
}

/**
 * The curl options one hop is made with. Its own function so the request a
 * calendar makes, and the address pinning, can be checked without a network.
 *
 *  - CURLOPT_RESOLVE pins $host:$port to the addresses fetch_resolve_pinned
 *    vetted, so curl never looks the name up again (DNS rebinding). An IP
 *    literal needs no pin: there is no name to look up.
 *  - http and https only, at the transport too, whatever the URL says.
 *  - $opt (FETCH_RECIPE_OPTS) changes what is SENT: the User-Agent, an Accept
 *    header, compression. Calendar callers pass nothing and send what they
 *    always sent: no Accept header, no Accept-Encoding.
 *
 * @param string[] $pinned
 */
function fetch_curl_options(array $opt, string $host, int $port, array $pinned, int $max, string &$headers, string &$body): array
{
    // Without the extension the CURLOPT_ constants are undefined: say so rather than die on the first one.
    if (!function_exists('curl_init')) { throw new RuntimeException('Fetching a page needs the server’s cURL extension'); }
    $set = [
        CURLOPT_FOLLOWLOCATION => false,   // hops are followed BY HAND, re-checked
        CURLOPT_TIMEOUT        => FETCH_TIMEOUT,
        CURLOPT_CONNECTTIMEOUT => 5,
        CURLOPT_PROXY          => '',      // no proxy from the environment: the pin is the connection, as in caldav_curl
        CURLOPT_USERAGENT      => $opt['ua'] ?? 'CalMind/1.0 (+calendar subscription)',
        // Headers and body arrive separately, so the body's size is counted
        // as it comes (fetch_body_sink) rather than after it has all landed.
        CURLOPT_HEADERFUNCTION => function ($c, string $h) use (&$headers): int { $headers .= $h; return strlen($h); },
        CURLOPT_WRITEFUNCTION  => fetch_body_sink($body, $max),
        // Stop reading once it is clearly too big, rather than after.
        CURLOPT_BUFFERSIZE     => 16384,
        CURLOPT_NOPROGRESS     => false,
        CURLOPT_PROGRESSFUNCTION => fn($c, $dlTotal, $dlNow) => $dlNow > $max ? 1 : 0,
    ];
    if (defined('CURLOPT_PROTOCOLS_STR')) {
        $set[CURLOPT_PROTOCOLS_STR] = 'http,https';
        $set[CURLOPT_REDIR_PROTOCOLS_STR] = 'http,https';
    } else {
        $set[CURLOPT_PROTOCOLS] = CURLPROTO_HTTP | CURLPROTO_HTTPS;
        $set[CURLOPT_REDIR_PROTOCOLS] = CURLPROTO_HTTP | CURLPROTO_HTTPS;
    }
    if (!filter_var(trim($host, '[]'), FILTER_VALIDATE_IP)) {
        $addrs = array_map(fn(string $ip): string => str_contains($ip, ':') ? "[$ip]" : $ip, $pinned);
        $set[CURLOPT_RESOLVE] = [$host . ':' . $port . ':' . implode(',', $addrs)];
    }
    if (isset($opt['accept'])) {
        $set[CURLOPT_HTTPHEADER] = ['Accept: ' . $opt['accept']];
    }
    if (!empty($opt['decode'])) {
        $set[CURLOPT_ENCODING] = '';       // offer what this curl can decode, and decode it
    }
    return $set;
}

/**
 * One hop, with no address check of its own: fetch_url has made it and passes
 * the pinned addresses. The error is a sentence, '' when an answer came.
 *
 * @param string[] $pinned
 * @return array{status:int,headers:string,body:string,error:string}
 */
function fetch_transfer(string $url, array $opt, string $host, int $port, array $pinned, int $max): array
{
    if (!function_exists('curl_init')) {
        return ['status' => 0, 'headers' => '', 'body' => '', 'error' => 'this server cannot fetch pages (its PHP has no cURL extension)'];
    }
    $headers = '';
    $body = '';
    $ch = curl_init($url);
    curl_setopt_array($ch, fetch_curl_options($opt, $host, $port, $pinned, $max, $headers, $body));
    $raw = curl_exec($ch);
    if ($raw === false) {
        // CURLE_WRITE_ERROR (23) and CURLE_ABORTED_BY_CALLBACK (42) are OUR
        // size cap firing, and curl reports them as 'Callback aborted' — true,
        // and meaningless to whoever pasted the link. Name the actual limit.
        // Same for a timeout, which is the other cap this sets and the other
        // thing a person can act on.
        $errno = curl_errno($ch);
        $err = match ($errno) {
            23, 42 => 'that page is too large to read (over ' . round($max / 1024 / 1024, 1) . 'MB)',
            28 => 'that page took too long to answer (over ' . FETCH_TIMEOUT . 's)',
            default => curl_error($ch) ?: 'the request failed',
        };
        return ['status' => 0, 'headers' => $headers, 'body' => '', 'error' => $err];
    }
    return ['status' => (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE), 'headers' => $headers, 'body' => $body, 'error' => ''];
}

/**
 * The sentence for a non-2xx answer, specific enough to act on. A check page
 * (Cloudflare's "Just a moment", Vercel's checkpoint) is told apart from a
 * flat refusal: the first wants a browser, which the app then tries on the
 * person's own device; the second blocks servers outright. Measured on the
 * recipe-link survey, 2026-11-29 (MealMind/docs/RECIPE-URLS.md).
 */
function fetch_refusal_reason(int $status, string $headers, string $body): string
{
    $head = substr($body, 0, 65536);
    $check = preg_match('/^(cf-mitigated|x-vercel-mitigated):\s*challenge/mi', $headers)
        || preg_match('/<title>\s*(just a moment|attention required|vercel security checkpoint)/i', $head)
        || preg_match('/challenge-platform|cf-turnstile/i', $head);
    return match (true) {
        $status === 0   => 'that page did not answer',
        $check          => "that site shows servers a browser check ($status) — it needs a browser to open",
        // 402 is People Inc's (allrecipes, seriouseats, simplyrecipes,
        // eatingwell…) answer to every server, measured 2026-11-29.
        $status === 403,
        $status === 402,
        $status === 401 => "that site blocks servers like this one ($status)",
        $status === 404 => 'there is nothing at that address (404)',
        $status === 429 => 'that site is limiting requests right now (429)',
        $status >= 500  => "that site is having trouble ($status)",
        default         => "that site answered $status",
    };
}
