<?php
/**
 * The PHP half of the carry-over gate's --server mode (CalMind/tools/widget-pull-gate.mjs is the other): the REAL
 * wp_select (lib/widgetpull.php) applied to stores built from spec/carryover.json and the widget fuzz, for each server
 * today asked. The node half then proves core's watchFeed over what this selected equals core over the whole store.
 *
 *   php server/tools/widget-pull-gate.php IN.json OUT.json
 *   IN:  {stores: [{name, todays: [server today, ...], mine: [rec...], theirs: [rec...] | null}]}
 *   OUT: {name: {serverToday: {mine: [rec...], theirs: [rec...] | null}}}
 */
require_once dirname(__DIR__) . '/lib/widgetpull.php';

[$in, $out] = [$argv[1] ?? '', $argv[2] ?? ''];
$spec = json_decode((string) @file_get_contents($in), true);
if (!is_array($spec['stores'] ?? null) || $spec['stores'] === [] || $out === '') {
    fwrite(STDERR, "widget-pull gate: no stores in $in\n");
    exit(1);
}
$result = [];
foreach ($spec['stores'] as $s) {
    foreach ($s['todays'] as $today) {
        $result[$s['name']][$today] = [
            'mine' => wp_select($s['mine'], WIDGET_PULL_MINE, $today),
            'theirs' => is_array($s['theirs']) ? wp_select($s['theirs'], WIDGET_PULL_THEIRS, $today) : null,
        ];
    }
}
file_put_contents($out, json_encode($result, JSON_UNESCAPED_SLASHES));
echo 'widget-pull gate: selected ' . count($spec['stores']) . " stores\n";
