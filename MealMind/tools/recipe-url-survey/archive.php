<?php
/**
 * Recipe-link survey, Internet Archive half: runs the app's own recipe_archive_read() (CalMind/server/lib/fetchurl.php:
 * the availability API, then the id_ snapshot, both through the guarded fetch_url held to archive.org's hosts) over
 * the corpus, one link at a time, and saves each copy for archive-analyse.mjs.
 *
 *   php archive.php <fetchurl.php> <corpus.json> <outdir> [id ...]
 *
 * Writes <outdir>/archive/<id>.html.gz and prints one JSON line per link. Bodies stay in <outdir> (a scratch folder):
 * they are other people's pages and are never committed.
 */
if ($argc < 4) {
    fwrite(STDERR, "usage: php archive.php <fetchurl.php> <corpus.json> <outdir> [id ...]\n");
    exit(2);
}
require_once $argv[1];
$corpus = json_decode((string) file_get_contents($argv[2]), true, 512, JSON_THROW_ON_ERROR);
$dir = rtrim($argv[3], '/') . '/archive';
$only = array_slice($argv, 4);
@mkdir($dir, 0700, true);
foreach ($corpus as $c) {
    if ($only && !in_array($c['id'], $only, true)) {
        continue;
    }
    $t = microtime(true);
    $r = recipe_archive_read($c['url']);
    $ms = (int) round((microtime(true) - $t) * 1000);
    if ($r['ok']) {
        file_put_contents("$dir/{$c['id']}.html.gz", gzencode($r['html']));
    }
    echo json_encode(['id' => $c['id'], 'ok' => $r['ok'], 'ms' => $ms, 'date' => $r['archived']['date'] ?? null,
        'error' => $r['error'] ?? '', 'bytes' => strlen($r['html'] ?? '')]), "\n";
    usleep(1_500_000); // one link at a time, gently: archive.org rate-limits bursts
}
