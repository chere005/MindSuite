<?php
/**
 * Recipe-link survey, fetch half. Measures how recipe pages answer a server-side fetch, so changes to the
 * importer's fetch are argued from numbers. Not part of any deployed path.
 *
 *   php fetch.php <fetchurl.php> <corpus.json> <outdir> <variant> [id ...]
 *
 * Writes <outdir>/<variant>/<id>.body.gz and <id>.hdr, and prints one JSON line per URL. Variant 'v0' is the
 * shipped fetch_url() untouched and 'v7' is fetch_url() with FETCH_RECIPE_OPTS (this branch's fetchurl.php); every other variant goes through survey_fetch(), which re-checks every hop with
 * the same fetch_resolve_pinned() guard and pins curl to the addresses it checked, so the survey never relaxes the
 * SSRF rule it is measuring around.
 *
 * Every variant says it is MealMind or CalMind. The browser-header variants measured once on 2026-11-29 (v3, v4:
 * a desktop Chrome User-Agent with Sec-Fetch-* and Sec-CH-UA headers) were taken out of this script: their result
 * is kept in docs/RECIPE-URLS.md (worse: 37 of 75, Cloudflare challenged 17), and a server dressing up as a browser
 * is not a request this project makes, measured or shipped.
 * Variant 'fb' is the fallback pass: for each URL it tries the cheap same-site alternatives (AMP, WordPress
 * REST, print views, ?format=json) with the best plain variant's settings.
 *
 * Bodies stay in <outdir> (a scratch folder): they are other people's pages and are never committed.
 */

if ($argc < 5) {
    fwrite(STDERR, "usage: php fetch.php <fetchurl.php> <corpus.json> <outdir> <variant> [id ...]\n");
    exit(2);
}
require_once $argv[1];
$corpus  = json_decode((string) file_get_contents($argv[2]), true, 512, JSON_THROW_ON_ERROR);
$outdir  = rtrim($argv[3], '/');
$variant = $argv[4];
$only    = array_slice($argv, 5);

const HONEST_UA = 'MealMind/1.0 (recipe import)';
const SURVEY_MAX_BYTES = 8 * 1024 * 1024;

/** The variants. Each is a set of options for survey_fetch; 'v0' is not here because it is fetch_url() itself. */
function variants(): array
{
    $honestHdr = ['Accept: text/html,application/xhtml+xml;q=0.9,*/*;q=0.8', 'Accept-Language: en-US,en;q=0.9'];
    $base = ['ua' => HONEST_UA, 'hdr' => $honestHdr, 'h2' => false, 'jar' => false, 'retry' => false, 'timeout' => 15];
    return [
        // One change at a time from the shipped request, then the combinations worth shipping.
        'v1' => ['ua' => 'CalMind/1.0 (+calendar subscription)', 'hdr' => $honestHdr] + $base,        // + Accept, Accept-Language, gzip
        'v2' => $base,                                                                                // + an honest recipe UA
        'v5' => ['h2' => true, 'jar' => true] + $base,                                                // honest + HTTP/2 + cookie jar
        'v6' => ['h2' => true, 'jar' => true, 'retry' => true, 'timeout' => 30] + $base,              // v5 + one retry on 429/503 + 30 s
        'fb' => ['h2' => true, 'jar' => true, 'retry' => true, 'timeout' => 30] + $base,              // fallbacks use v6's settings
    ];
}

/**
 * fetch_url() with options. Same guards: http(s) only, public address on every hop, redirects by hand, hop and
 * size bounds. Returns what the survey records rather than what the app needs.
 */
function survey_fetch(string $url, array $o, int $hops = 0, ?string $jar = null, array $trail = []): array
{
    $trail[] = $url;
    $no = fn(string $why, int $status = 0): array => ['ok' => false, 'status' => $status, 'body' => '', 'hdr' => '', 'error' => $why, 'trail' => $trail, 'retried' => false];
    if ($hops > FETCH_MAX_HOPS) { return $no('too many redirects'); }
    $u = parse_url($url);
    if (!is_array($u) || !isset($u['scheme'], $u['host']) || !in_array(strtolower($u['scheme']), ['http', 'https'], true)) {
        return $no('not an http(s) URL');
    }
    $pinned = fetch_resolve_pinned($u['host']);
    if ($pinned === null) { return $no('not a public address'); }
    $port = (int) ($u['port'] ?? (strtolower($u['scheme']) === 'https' ? 443 : 80));
    if ($o['jar'] && $jar === null) {
        // curl writes the jar again when its handle is freed, after any unlink here, and a redirect's early return
        // skipped that unlink: on 2026-11-29 the host run left 623 jars in /home/tmp. So every jar is removed when
        // the run ends instead, whichever way it ends.
        $jar = tempnam(sys_get_temp_dir(), 'rsjar');
        static $jars = null;
        if ($jars === null) { $jars = new ArrayObject(); register_shutdown_function(function () use ($jars) { foreach ($jars as $j) { @unlink($j); } }); }
        $jars[] = $jar;
    }

    $retried = false;
    for ($attempt = 0; ; $attempt++) {
        $ch = curl_init($url);
        // fetch_curl_options is the app's own: the address pin, http(s) only, and the size cap counted on the
        // DECODED body (fetch_body_sink), so a small gzip that inflates past the cap stops at it. Survey settings go
        // on top; none of them touches the guards.
        $hdr = '';
        $body = '';
        $opts = fetch_curl_options([], $u['host'], $port, $pinned, SURVEY_MAX_BYTES, $hdr, $body);
        $opts = [
            CURLOPT_TIMEOUT        => $o['timeout'],
            CURLOPT_USERAGENT      => $o['ua'],
            CURLOPT_HTTPHEADER     => $o['hdr'],
            CURLOPT_ENCODING       => '',      // offer what this curl can decode, and decode it
            CURLOPT_HTTP_VERSION   => $o['h2'] ? CURL_HTTP_VERSION_2TLS : CURL_HTTP_VERSION_1_1,
        ] + $opts;
        if ($jar !== null) { $opts[CURLOPT_COOKIEFILE] = $jar; $opts[CURLOPT_COOKIEJAR] = $jar; }
        curl_setopt_array($ch, $opts);
        $raw = curl_exec($ch);
        if ($raw === false) {
            $err = curl_errno($ch) . ' ' . curl_error($ch);
            return ['retried' => $retried] + $no($err);
        }
        $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        if ($o['retry'] && $attempt === 0 && ($status === 429 || $status === 503)) {
            $wait = preg_match('/^Retry-After:\s*(\d+)/mi', $hdr, $m) ? min(5, (int) $m[1]) : 2;
            sleep(max(1, $wait));
            $retried = true;
            continue;
        }
        break;
    }
    if ($status >= 300 && $status < 400 && preg_match('/^Location:\s*(\S+)/mi', $hdr, $m)) {
        $r = survey_fetch(fetch_next_url($u, $m[1]), $o, $hops + 1, $jar, $trail);
        $r['retried'] = $r['retried'] || $retried;
        return $r;
    }
    return ['ok' => $status >= 200 && $status < 300, 'status' => $status, 'body' => $body, 'hdr' => $hdr, 'error' => '', 'trail' => $trail, 'retried' => $retried];
}

/** The same-site alternatives to try when the page itself gave no recipe. Order is cheapest-first. */
function fallback_urls(string $url, string $html): array
{
    $out = [];
    $u = parse_url($url);
    $origin = $u['scheme'] . '://' . $u['host'];
    $path = rtrim($u['path'] ?? '/', '/');
    if ($html !== '' && preg_match('/<link[^>]+rel=["\']amphtml["\'][^>]*>/i', $html, $l) && preg_match('/href=["\']([^"\']+)/i', $l[0], $h)) {
        $out['amp-link'] = html_entity_decode($h[1]);
    }
    if ($html !== '' && preg_match('#/wprm_print/[^"\'\s<>]+#', $html, $m)) {
        $out['wprm-print'] = $origin . $m[0];
    }
    if ($html !== '' && preg_match('#(https?://[^"\'\s<>]+)?/tasty-recipes/print/[^"\'\s<>]+#', $html, $m)) {
        $out['tasty-print'] = str_starts_with($m[0], 'http') ? $m[0] : $origin . $m[0];
    }
    $out['amp-path']  = $origin . $path . '/amp/';
    $out['amp-query'] = $url . (str_contains($url, '?') ? '&' : '?') . 'amp=1';
    $slug = basename($path);
    if ($slug !== '' && $slug !== '.') {
        $out['wp-rest'] = $origin . '/wp-json/wp/v2/posts?slug=' . rawurlencode($slug) . '&_fields=title,content,yoast_head_json';
    }
    $out['format-json'] = $url . (str_contains($url, '?') ? '&' : '?') . 'format=json';
    $out['print-query'] = $url . (str_contains($url, '?') ? '&' : '?') . 'print=1';
    return $out;
}

function save(string $dir, string $name, array $r): void
{
    @mkdir($dir, 0700, true);
    // Gzipped: a full pass is ~50 MB of HTML, and the host's /home/tmp is billed storage.
    file_put_contents("$dir/$name.body.gz", gzencode($r['body'], 6));
    file_put_contents("$dir/$name.hdr", $r['hdr'] ?? '');
}

$all = variants();
foreach ($corpus as $row) {
    $id = $row['id'];
    if ($only && !in_array($id, $only, true)) { continue; }
    $url = $row['url'];
    $t0 = microtime(true);
    if ($variant === 'v0') {
        $r = fetch_url($url);
        $r += ['hdr' => '', 'trail' => [$url], 'retried' => false];
    } elseif ($variant === 'v7') {
        // The fetch this branch ships: fetch_url() with the recipe options (needs this branch's fetchurl.php).
        $r = fetch_url($url, 0, FETCH_RECIPE_OPTS);
        $r += ['hdr' => '', 'trail' => [$url], 'retried' => false];
    } elseif ($variant === 'fb') {
        // The page as v6 sees it, then each alternative. All recorded; the analysis decides which one helped.
        $page = survey_fetch($url, $all['fb']);
        save("$outdir/fb", $id . '.page', $page);
        $tries = fallback_urls($url, $page['ok'] ? $page['body'] : '');
        foreach ($tries as $kind => $alt) {
            $a0 = microtime(true);
            $a = survey_fetch($alt, $all['fb']);
            save("$outdir/fb", "$id.$kind", $a);
            echo json_encode(['id' => $id, 'variant' => 'fb', 'kind' => $kind, 'url' => $alt, 'status' => $a['status'],
                'ok' => $a['ok'], 'bytes' => strlen($a['body']), 'ms' => (int) ((microtime(true) - $a0) * 1000),
                'final' => end($a['trail']), 'error' => $a['error']], JSON_UNESCAPED_SLASHES) . "\n";
        }
        continue;
    } else {
        $r = survey_fetch($url, $all[$variant]);
    }
    save("$outdir/$variant", $id, $r);
    echo json_encode(['id' => $id, 'variant' => $variant, 'url' => $url, 'status' => $r['status'], 'ok' => $r['ok'],
        'bytes' => strlen($r['body']), 'ms' => (int) ((microtime(true) - $t0) * 1000), 'final' => end($r['trail']),
        'hops' => count($r['trail']) - 1, 'retried' => $r['retried'], 'error' => $r['error']], JSON_UNESCAPED_SLASHES) . "\n";
}
