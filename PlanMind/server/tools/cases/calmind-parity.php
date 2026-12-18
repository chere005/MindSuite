<?php
declare(strict_types=1);
// CalMind consumer parity: PlanMind's copy of CalMind's reminder rule (calmind_reminder_pieces) replays CalMind's own carry-over
// vectors, packages/mind-core/spec/carryover.json (the vectors CalMind's deploy gate replays through dayItems). For each case and
// each asked date, with no planner marks:
// - the open rows are CalMind's open rows: the same reminders, in the same order, `from` (the due date) exactly where CalMind's
//   row is overdue (late, or a late repeat whose occurrence is today);
// - the done rows are CalMind's done rows on their own occurrences. CalMind also returns a done row on today when it is late
//   (for its tick grace) or a rider; its calendar hides those unless Completed is on, and the planner never shows them.
// A difference is a PlanMind bug: fix planner_calmind.php, never the vector (CalMind's AGENTS.md: the vector changes on the
// owner's word only). A missing vector file fails; it never skips.
use function PlanMind\{calmind_folder_modes, calmind_reminder_pieces};

$specFile = __DIR__ . '/../../../../packages/mind-core/spec/carryover.json';
check(is_file($specFile), "CalMind's carry-over vectors are missing ($specFile)");
$spec = json_decode((string)file_get_contents($specFile), true, 64, JSON_THROW_ON_ERROR);
check(is_array($spec['cases'] ?? null) && count($spec['cases']) >= 30, 'the carry-over vector file has too few cases');
$owner = harness_people()['owner'];

/** A case as CalMind stores it (the same records CalMind's replayer builds, keyed by id as the store keeps them). */
$recsOf = function (array $c): array {
    $recs = [];
    foreach ($c['folders'] as $f) {
        [$id, $ride] = $f; $app = $f[2] ?? null; $deleted = $f[3] ?? false;
        $recs[$id] = ['id' => $id, 'type' => 'folder', 'updated' => 1] + ($deleted ? ['deleted' => true] : [])
            + ['payload' => ['name' => $id, 'color' => "c-$id", 'ord' => 'm', 'app' => $app ?? 'reminders'] + ($ride ? ['rideAlong' => true] : [])];
    }
    foreach ($c['reminders'] as $r) {
        [$id, $due, $time, $done, $folderId, $ord] = $r; $repeat = $r[6] ?? null; $deleted = $r[7] ?? false;
        $recs[$id] = ['id' => $id, 'type' => 'reminder', 'updated' => 1] + ($deleted ? ['deleted' => true] : [])
            + ['payload' => ['text' => $id, 'due' => $due, 'time' => $time, 'done' => $done, 'repeat' => $repeat, 'folderId' => $folderId,
                'sectionId' => "s-$folderId", 'indent' => 0, 'ord' => $ord]];
    }
    foreach ($c['events'] ?? [] as $e) {
        [$id, $date, $time] = $e; $end = $e[3] ?? null;
        $recs[$id] = ['id' => $id, 'type' => 'event', 'updated' => 1,
            'payload' => ['text' => $id, 'date' => $date, 'time' => $time, 'repeat' => null, 'calendarId' => 'cal', 'ord' => 'm'] + ($end ? ['endDate' => $end] : [])];
    }
    if (isset($c['modes'])) { $recs['prefs_calendar'] = ['id' => 'prefs_calendar', 'type' => 'pref', 'updated' => 1, 'payload' => ['folderModes' => $c['modes']]]; }
    return $recs;
};

/** CalMind's rows of one date as the planner must list them: [id, done, from|null]. */
$want = function (array $c, string $date): array {
    $done = [];
    foreach ($c['reminders'] as $r) { $done[$r[0]] = (bool)$r[3]; }
    $out = [];
    foreach ($c['expect'][$date] ?? [] as [$id, $overdue, $late, $rider]) {
        if ($done[$id] && ($late || $rider)) { continue; }
        // `from` wherever CalMind paints the row overdue (labelled with its due date): late, or a late repeat whose occurrence is today.
        $out[] = [$id, $done[$id], $overdue ? (string)array_values(array_filter($c['reminders'], fn($r) => $r[0] === $id))[0][1] : null];
    }
    return $out;
};
$got = fn(array $pieces, string $date) => array_values(array_map(
    fn($p) => [explode(':', $p['id'])[1], $p['done'], $p['from'] ?? null],
    array_filter($pieces, fn($p) => $p['date'] === $date)));

$cases = 0;
foreach ($spec['cases'] as $c) {
    $recs = $recsOf($c);
    $modes = calmind_folder_modes($recs);
    // One date at a time, as CalMind's dayItems is asked.
    foreach ($c['dates'] as $d) {
        $rows = $got(calmind_reminder_pieces($recs, $owner, null, $modes, [], $d, $d, $c['today']), $d);
        check($rows === $want($c, $d), "parity '{$c['name']}' on $d: planner " . json_encode($rows) . ', CalMind ' . json_encode($want($c, $d)));
    }
    // And the whole window at once, as the planner's request asks (a span the API allows).
    $from = min($c['dates']); $to = max($c['dates']);
    if ((strtotime("$to UTC") - strtotime("$from UTC")) / 86400 < 62) {
        $window = calmind_reminder_pieces($recs, $owner, null, $modes, [], $from, $to, $c['today']);
        foreach ($c['dates'] as $d) {
            check($got($window, $d) === $want($c, $d), "parity '{$c['name']}' on $d over $from..$to: planner " . json_encode($got($window, $d)));
        }
    }
    ++$cases;
}
check($cases === count($spec['cases']), 'every carry-over vector was replayed');
