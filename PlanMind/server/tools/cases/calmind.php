<?php
declare(strict_types=1);
// CalMind's events on the Day schedule: the read-only reader of CalMind's store (planner_calmind.php). Decryption the way CalMind
// writes, fail-closed reads, repeats as CalMind's spec has them, the 7a-to-7a planner day, and the share rules (own calendars
// whole, the other person's shared calendars only while both name each other).
use function PlanMind\{calmind_allday_pieces, calmind_both_calendar, calmind_events, calmind_tag, calmind_marks, calmind_pieces, calmind_records, calmind_reminder_pieces, calmind_repeat_step, op_mark_calmind, op_set_calmind};

/** A CalMind data dir written as CalMind's store_write does: ENC1, a random IV, AES-256-CBC under SHA-256 of .datakey. */
$cm_write = function (string $dir, string $user, array $recs): void {
    $key = trim((string)file_get_contents($dir . '/.datakey'));
    $iv = random_bytes(16);
    $ct = openssl_encrypt(json_encode(['seq' => 1, 'recs' => $recs]), 'aes-256-cbc', hash('sha256', $key, true), OPENSSL_RAW_DATA, $iv);
    file_put_contents("$dir/records-$user.json", 'ENC1:' . base64_encode($iv . $ct));
};
$ev = fn(string $id, string $date, ?string $time, array $more = []) => [$id => ['id' => $id, 'type' => 'event', 'updated' => 1,
    'payload' => $more + ['text' => "T $id", 'date' => $date, 'time' => $time, 'repeat' => null, 'calendarId' => 'c1', 'ord' => 'a']]];
$cal = fn(string $id, string $color) => [$id => ['id' => $id, 'type' => 'calendar', 'updated' => 1, 'payload' => ['name' => $id, 'color' => $color, 'ord' => 'a']]];
$share = fn(array $partners, array $calendars, array $sel = []) => ['share' => ['id' => 'share', 'type' => 'share', 'updated' => 1,
    'payload' => ['partners' => $partners, 'calendars' => $calendars, 'folders' => [], 'notefolders' => []] + ($sel ? ['sel' => $sel] : [])]];

$dir = harness_dir();
file_put_contents("$dir/.datakey", bin2hex(random_bytes(32)) . "\n");

// ---- 1. Reading the store ----
check(calmind_records($dir, 'alex') === [], 'no store is no records');
$cm_write($dir, 'alex', $cal('c1', '#3366CC') + $ev('e1', '2026-11-10', '09:00', ['end' => '10:30']));
check(array_keys(calmind_records($dir, 'alex')) === ['c1', 'e1'], 'an ENC1 store decrypts with the .datakey');
fails(fn() => calmind_records($dir, '../alex'), 'not a person');
fails(fn() => calmind_records($dir, 'outsider'), 'not a person');
file_put_contents("$dir/records-sam.json", 'ENC1:' . base64_encode(random_bytes(33)));
fails(fn() => calmind_records($dir, 'sam'), 'decrypt');
file_put_contents("$dir/records-sam.json", 'ENC1:abc');
fails(fn() => calmind_records($dir, 'sam'), 'truncated');
$bare = harness_dir();
file_put_contents("$bare/records-alex.json", 'ENC1:' . base64_encode(random_bytes(64)));
fails(fn() => calmind_records($bare, 'alex'), 'data key missing');
file_put_contents("$bare/records-alex.json", json_encode(['recs' => $ev('p', '2026-11-10', '08:00')]));
check(array_keys(calmind_records($bare, 'alex')) === ['p'], 'a plaintext store (CalMind reads those too) is read');

// ---- 2. Repeats: CalMind's spec/repeats.json step vectors ----
foreach ([['2026-01-31', 'month', 1, 1, '2026-02-28'], ['2026-01-31', 'month', 1, 2, '2026-03-31'], ['2024-01-31', 'month', 1, 1, '2024-02-29'],
          ['2024-02-29', 'year', 1, 1, '2025-02-28'], ['2026-12-30', 'week', 1, 1, '2027-01-06'], ['2026-11-10', 'day', 3, 2, '2026-11-16'],
          ['2026-10-31', 'month', 2, 1, '2026-12-31']] as [$start, $unit, $n, $i, $want]) {
    check(calmind_repeat_step($start, $n, $unit, $i) === $want, "repeat step $start +$i×$n $unit");
}

// ---- 3. Pieces: placement on the 7a-to-7a planner day ----
$one = fn(array $recs, string $from, string $to) => array_map(fn($p) => [$p['date'], $p['start'], $p['length']], calmind_pieces($recs, 'alex', null, $from, $to));
check($one($ev('a', '2026-11-10', '09:00', ['end' => '10:30']), '2026-11-01', '2026-11-30') === [['2026-11-10', 540, 90]], 'a 9a-10:30a event');
check($one($ev('a', '2026-11-10', '09:00'), '2026-11-01', '2026-11-30') === [['2026-11-10', 540, 60]], 'no end is an hour');
check($one($ev('a', '2026-11-10', null), '2026-11-01', '2026-11-30') === [], 'an all-day event is not drawn');
check($one($ev('a', '2026-11-11', '01:00', ['end' => '02:00']), '2026-11-01', '2026-11-30') === [['2026-11-10', 1500, 60]], 'an event at 1a is on the night of the evening before');
check($one($ev('a', '2026-11-11', '01:00', ['end' => '02:00']), '2026-11-10', '2026-11-10') === [['2026-11-10', 1500, 60]], 'the next date is read for the small hours of the last day asked');
check($one($ev('a', '2026-11-10', '23:00', ['end' => '01:00']), '2026-11-01', '2026-11-30') === [['2026-11-10', 1380, 120]], 'an end past midnight is the small hours');
check($one($ev('a', '2026-11-10', '06:00', ['end' => '08:00']), '2026-11-01', '2026-11-30') === [['2026-11-09', 1800, 60], ['2026-11-10', 420, 60]], 'an event across 7a is cut in two');
check($one($ev('a', '2026-11-10', '20:00', ['end' => '09:00', 'endDate' => '2026-11-12']), '2026-11-01', '2026-11-30')
    === [['2026-11-10', 1200, 660], ['2026-11-11', 420, 1440], ['2026-11-12', 420, 120]], 'a multi-day event is a piece on each planner day');
check($one($ev('a', '2026-11-10', '09:00', ['end' => '10:00']), '2026-11-11', '2026-11-30') === [], 'outside the range is left out');
check($one($ev('a', '2026-11-02', '18:00', ['end' => '19:00', 'repeat' => ['n' => 1, 'unit' => 'week']]), '2026-11-08', '2026-11-24')
    === [['2026-11-09', 1080, 60], ['2026-11-16', 1080, 60], ['2026-11-23', 1080, 60]], 'a weekly repeat is expanded over the range');
check($one($ev('a', '2026-11-02', '18:00', ['end' => '19:00', 'repeat' => ['n' => 1, 'unit' => 'week', 'until' => '2026-11-16']]), '2026-11-08', '2026-11-24')
    === [['2026-11-09', 1080, 60], ['2026-11-16', 1080, 60]], 'a repeat with an until stops on it');
check($one($ev('a', '2024-01-01', '18:00', ['end' => '19:00', 'repeat' => ['n' => 1, 'unit' => 'day']]), '2026-11-08', '2026-11-09')
    === [['2026-11-08', 1080, 60], ['2026-11-09', 1080, 60]], 'a daily repeat years old still lands (the cap is per window)');
check($one($ev('a', '2026-11-02', '18:00', ['end' => '19:00', 'endDate' => '2026-11-30', 'repeat' => ['n' => 2, 'unit' => 'week']]), '2026-11-01', '2026-12-31')
    === [['2026-11-02', 1080, 60], ['2026-11-16', 1080, 60], ['2026-11-30', 1080, 60]], 'a fortnightly event with an end date weeks out ends the series there, one day each (CalMind eventSeries)');
check(count($one($ev('a', '2026-11-02', '18:00', ['repeat' => ['n' => 0, 'unit' => 'week']]), '2026-11-01', '2026-11-30')) === 1, 'a rule that does not advance is a one-off');
check(count($one($ev('a', '2026-11-02', '18:00', ['repeat' => ['n' => 1, 'unit' => 'fortnight']]), '2026-11-01', '2026-11-30')) === 1, 'an unknown unit is a one-off');
check($one($ev('a', '2026-11-10', '09:00') + ['x' => ['id' => 'x', 'type' => 'event', 'deleted' => true, 'payload' => ['date' => '2026-11-10', 'time' => '10:00']]], '2026-11-01', '2026-11-30')
    === [['2026-11-10', 540, 60]], 'a deleted event is left out');
check($one($ev('a', '2026-11-10', '9:00') + $ev('b', '2026-13-01', '09:00') + $ev('c', 'soon', '09:00'), '2026-11-01', '2026-11-30') === [], 'malformed dates and times are left out');
$p = calmind_pieces($cal('c1', '#3366CC') + $ev('a', '2026-11-10', '09:00', ['text' => str_repeat('é', 600)]), 'alex', null, '2026-11-10', '2026-11-10')[0];
check($p['color'] === '#3366cc' && mb_strlen($p['text']) === 500 && $p['owner'] === 'alex' && $p['id'] === 'alex:a:2026-11-10:2026-11-10', 'color, owner, id and the text cap');
check(calmind_pieces($cal('c1', 'red;x') + $ev('a', '2026-11-10', '09:00'), 'alex', null, '2026-11-10', '2026-11-10')[0]['color'] === '', 'a color that is not #rrggbb is left out');
check(calmind_pieces($ev('a', '2026-11-10', '09:00'), 'alex', ['c2'], '2026-11-10', '2026-11-10') === [], 'only the calendars asked for');

// ---- 4. Who sees what ----
$cm_write($dir, 'alex', $cal('c1', '#3366cc') + $cal('c9', '#000000') + $ev('mine', '2026-11-10', '09:00') + $ev('secret', '2026-11-10', '11:00', ['calendarId' => 'c9']) + $share(['sam'], ['c1']));
$cm_write($dir, 'sam', $cal('k1', '#aa0000') + $cal('k2', '#00aa00') + $ev('shared', '2026-11-10', '12:00', ['calendarId' => 'k1']) + $ev('private', '2026-11-10', '13:00', ['calendarId' => 'k2']) + $share(['alex'], ['k1']));
$ids = fn(string $viewer) => array_map(fn($e) => $e['owner'] . ':' . explode(':', $e['id'])[1], calmind_events($dir, $viewer, '2026-11-10', '2026-11-10')['events']);
check($ids('alex') === ['alex:mine', 'alex:secret', 'sam:shared'], 'Alex sees all of his own and what Sam shares with him: ' . json_encode($ids('alex')));
check($ids('sam') === ['sam:shared', 'sam:private', 'alex:mine'], 'Sam sees all of hers and only his shared calendar: ' . json_encode($ids('sam')));
$planDir = harness_dir();
$placement = "$planDir/calmind-both-calendar.json";
check(calmind_both_calendar($planDir) === null, 'a missing Both calendar config leaves placement unchanged');
foreach (['not json', '{"owner":"outsider","calendarId":"c1"}', '{"owner":"alex","calendarId":"../c1"}'] as $bad) {
    file_put_contents($placement, $bad);
    check(calmind_both_calendar($planDir) === null, 'invalid Both calendar config leaves placement unchanged');
}
$both = ['owner' => 'alex', 'calendarId' => 'c1'];
file_put_contents($placement, json_encode($both, JSON_THROW_ON_ERROR));
check(calmind_both_calendar($planDir) === $both, 'the protected config selects one owner and calendar ID');
$bothIds = fn(string $viewer, array $map) => array_column(array_filter(
    calmind_events($dir, $viewer, '2026-11-10', '2026-11-10', $map)['events'], fn($e) => !empty($e['both'])
), 'id');
check($bothIds('alex', $both) === ['alex:mine:2026-11-10:2026-11-10'], 'only the selected calendar spans Both for its owner');
check($bothIds('sam', $both) === ['alex:mine:2026-11-10:2026-11-10'], 'the same placement applies to an authorized partner');
check($bothIds('sam', ['owner' => 'alex', 'calendarId' => 'c9']) === [], 'Both placement never grants access to an unshared calendar');
check(!isset(calmind_pieces($ev('other', '2026-11-10', '09:00'), 'sam', null, '2026-11-10', '2026-11-10', $both)[0]['both']),
    'the same ID in a different account keeps its original lane');
$cm_write($dir, 'sam', $cal('k1', '#aa0000') + $cal('k2', '#00aa00') + $ev('shared', '2026-11-10', '12:00', ['calendarId' => 'k1']) + $ev('private', '2026-11-10', '13:00', ['calendarId' => 'k2']) + $share(['alex'], ['k1', 'k2'], ['alex' => ['calendars' => ['k2'], 'folders' => [], 'notefolders' => []]]));
check($ids('alex') === ['alex:mine', 'alex:secret', 'sam:private'], 'a per-partner selection wins over the flat list');
$cm_write($dir, 'sam', $cal('k1', '#aa0000') + $ev('shared', '2026-11-10', '12:00', ['calendarId' => 'k1']) + $share([], ['k1']));
check($ids('alex') === ['alex:mine', 'alex:secret'], 'no partnership on her side: nothing of hers');
check($ids('sam') === ['sam:shared'], 'and nothing of his for her, though he names her');
unlink("$dir/records-sam.json");
check($ids('alex') === ['alex:mine', 'alex:secret'], 'no CalMind store for the other person: only one\'s own');
refuses(fn() => calmind_events($dir, 'outsider', '2026-11-10', '2026-11-10'), 403, 'forbidden');
foreach ([[null, '2026-11-10'], ['2026-11-10', null], ['2026-11-11', '2026-11-10'], ['2026-11-01', '2027-01-15'], ['10/11/2026', '2026-11-10'], [['x'], '2026-11-10']] as [$f, $t]) {
    refuses(fn() => calmind_events($dir, 'alex', $f, $t), 400, 'invalid');
}
file_put_contents("$dir/records-alex.json", 'ENC1:' . base64_encode(random_bytes(33)));
fails(fn() => calmind_events($dir, 'alex', '2026-11-10', '2026-11-10'), 'decrypt');

// ---- 5. The hide preference ----
$stored = false;
$set = function (bool $h) use (&$stored) { $stored = $h; };
$get = function () use (&$stored) { return $stored; };
check(op_set_calmind(['hidden' => true], 'alex', $set, $get) === ['calmind' => 'hidden'] && $stored === true, 'hidden is saved');
check(op_set_calmind(['hidden' => false], 'sam', $set, $get) === ['calmind' => 'shown'] && $stored === false, 'shown is saved');
foreach ([null, 'true', 1, 0, [], 'hidden'] as $bad) { refuses(fn() => op_set_calmind(['hidden' => $bad], 'alex', $set, $get), 400, 'invalid'); }
refuses(fn() => op_set_calmind(['hidden' => true], 'outsider', $set, $get), 403, 'forbidden');
refuses(fn() => op_set_calmind(['hidden' => true], 'alex', fn() => null, fn() => false), 503, 'unavailable');
refuses(fn() => op_set_calmind(['hidden' => true], 'alex', function () { throw new RuntimeException('disk'); }, $get), 503, 'unavailable');

// ---- 6. All-day events: a strip above the grid, not pieces of it (#171) ----
// Planner day D is D 7a to D+1 7a, so an all-day date D belongs to planner day D; a later endDate runs through that day, inclusive.
$day = fn(array $recs, string $from, string $to, ?array $cals = null) => array_map(fn($p) => [$p['date'], $p['text']], calmind_allday_pieces($recs, 'alex', $cals, $from, $to));
$ad = fn(string $id, string $date, array $more = []) => $ev($id, $date, null, $more + ['text' => "AD $id"]);
check($day($ad('a', '2026-11-10'), '2026-11-01', '2026-11-30') === [['2026-11-10', 'AD a']], 'an all-day event is on its own planner day');
check($day($ad('a', '2026-11-10'), '2026-11-11', '2026-11-30') === [] && $day($ad('a', '2026-11-10'), '2026-11-01', '2026-11-09') === [], 'and on no other day');
check($day($ad('a', '2026-11-10', ['time' => '']) + $ad('b', '2026-11-10', ['time' => 'soon']) + $ad('c', '2026-11-10', ['time' => '25:00']), '2026-11-10', '2026-11-10')
    === [['2026-11-10', 'AD a'], ['2026-11-10', 'AD b'], ['2026-11-10', 'AD c']], 'no usable time is all-day (an empty or malformed one too)');
check($day($ev('t', '2026-11-10', '09:00'), '2026-11-10', '2026-11-10') === [], 'a timed event is never in the strip');
check(calmind_pieces($ad('a', '2026-11-10'), 'alex', null, '2026-11-10', '2026-11-10') === [], 'and an all-day one never on the grid');
check($day($ad('a', '2026-11-10', ['endDate' => '2026-11-12']), '2026-11-01', '2026-11-30') === [['2026-11-10', 'AD a'], ['2026-11-11', 'AD a'], ['2026-11-12', 'AD a']], 'a multi-day event is on each day, the end date included');
check($day($ad('a', '2026-11-10', ['endDate' => '2026-11-12']), '2026-11-12', '2026-11-12') === [['2026-11-12', 'AD a']], 'its last day is found from a range that starts on it');
check($day($ad('a', '2026-11-10', ['endDate' => '2026-11-12']), '2026-11-11', '2026-11-11') === [['2026-11-11', 'AD a']], 'and a middle one');
check($day($ad('a', '2026-11-10', ['endDate' => '2026-11-10']) + $ad('b', '2026-11-10', ['endDate' => '2026-11-09']) + $ad('c', '2026-11-10', ['endDate' => 'x']), '2026-11-01', '2026-11-30')
    === [['2026-11-10', 'AD a'], ['2026-11-10', 'AD b'], ['2026-11-10', 'AD c']], 'an end date that is not after the start is the one day');
check(count($day($ad('a', '2026-01-01', ['endDate' => '2030-01-01']), '2026-01-01', '2026-03-31')) === 60 && count($day($ad('a', '2026-01-01', ['endDate' => '2030-01-01']), '2026-04-01', '2026-04-30')) === 0, 'a span is cut at 60 days');
check($day($ad('a', '2026-11-02', ['endDate' => '2026-11-03', 'repeat' => ['n' => 1, 'unit' => 'week']]), '2026-11-08', '2026-11-24')
    === [['2026-11-09', 'AD a'], ['2026-11-10', 'AD a'], ['2026-11-16', 'AD a'], ['2026-11-17', 'AD a'], ['2026-11-23', 'AD a'], ['2026-11-24', 'AD a']], 'a repeating multi-day event covers each occurrence\'s days');
check($day($ad('a', '2026-11-08', ['endDate' => '2026-11-10', 'repeat' => ['n' => 1, 'unit' => 'week']]), '2026-11-10', '2026-11-10') === [['2026-11-10', 'AD a']], 'an occurrence that began before the range still reaches into it');
check($day($ad('a', '2026-11-10', ['text' => '  ']), '2026-11-10', '2026-11-10') === [['2026-11-10', 'Event']], 'no words read Event');
check($day($ad('a', '2026-11-10') + ['x' => ['id' => 'x', 'type' => 'event', 'deleted' => true, 'payload' => ['date' => '2026-11-10', 'text' => 'gone']]], '2026-11-10', '2026-11-10') === [['2026-11-10', 'AD a']], 'a deleted one is left out');
$p = calmind_allday_pieces($cal('c1', '#3366CC') + $ad('a', '2026-11-10', ['text' => str_repeat('é', 600)]), 'alex', null, '2026-11-10', '2026-11-10')[0];
check($p === ['id' => 'alex:a:2026-11-10:2026-11-10', 'owner' => 'alex', 'date' => '2026-11-10', 'text' => str_repeat('é', 500), 'color' => '#3366cc'], 'owner, id, color and the text cap');
check($day($ad('a', '2026-11-10'), '2026-11-10', '2026-11-10', ['c2']) === [], 'only the calendars asked for');
$both = ['owner' => 'alex', 'calendarId' => 'c1'];
check(!empty(calmind_allday_pieces($ad('a', '2026-11-10'), 'alex', null, '2026-11-10', '2026-11-10', $both)[0]['both']) && !isset(calmind_allday_pieces($ad('a', '2026-11-10'), 'sam', null, '2026-11-10', '2026-11-10', $both)[0]['both']), 'the designated Both calendar marks its owner\'s all-day events');
// Visibility is the timed events\': the viewer\'s own whole, the other person\'s only what they share with the viewer.
$cm_write($dir, 'alex', $cal('c1', '#3366cc') + $cal('c9', '#000000') + $ad('mine', '2026-11-10') + $ad('secret', '2026-11-10', ['calendarId' => 'c9']) + $share(['sam'], ['c1']));
$cm_write($dir, 'sam', $cal('k1', '#aa0000') + $cal('k2', '#00aa00') + $ad('shared', '2026-11-10', ['calendarId' => 'k1']) + $ad('private', '2026-11-10', ['calendarId' => 'k2']) + $share(['alex'], ['k1']));
$adIds = fn(string $viewer) => array_map(fn($e) => $e['owner'] . ':' . explode(':', $e['id'])[1], calmind_events($dir, $viewer, '2026-11-10', '2026-11-10')['allDay']);
check($adIds('alex') === ['alex:mine', 'alex:secret', 'sam:shared'], 'Alex sees his own and what Sam shares: ' . json_encode($adIds('alex')));
check($adIds('sam') === ['sam:private', 'sam:shared', 'alex:mine'], 'Sam sees hers and only his shared calendar: ' . json_encode($adIds('sam')));
check(calmind_events($dir, 'alex', '2026-11-10', '2026-11-10')['events'] === [], 'and the grid\'s list has none of them');
$cm_write($dir, 'sam', $cal('k1', '#aa0000') + $ad('shared', '2026-11-10', ['calendarId' => 'k1']) + $share([], ['k1']));
check($adIds('alex') === ['alex:mine', 'alex:secret'] && $adIds('sam') === ['sam:shared'], 'no partnership on her side: nothing crosses');

// ---- Reminders: the to-dos of a day, as CalMind's calendar has them (the owner, 2026-12-14) ----
$folder = fn(string $id, array $more = []) => [$id => ['id' => $id, 'type' => 'folder', 'updated' => 1, 'payload' => $more + ['name' => $id, 'color' => '#111111', 'ord' => 'a']]];
$rem = fn(string $id, ?string $due, array $more = []) => [$id => ['id' => $id, 'type' => 'reminder', 'updated' => 1,
    'payload' => $more + ['text' => "R $id", 'due' => $due, 'time' => null, 'done' => false, 'repeat' => null, 'folderId' => 'f1', 'ord' => 'a']]];
$rows = fn(array $recs, array $marks = [], array $modes = [], ?array $folders = null, string $today = '2026-11-10') => array_map(
    fn($r) => [$r['date'], explode(':', $r['id'])[1], $r['done']],
    calmind_reminder_pieces($recs, 'alex', $folders, $modes, $marks, '2026-11-08', '2026-11-14', $today));
$f = $folder('f1') + $folder('ride', ['rideAlong' => true]) + $folder('n', ['app' => 'notes']);
check($rows($f + $rem('a', '2026-11-12')) === [['2026-11-12', 'a', false]], 'a dated reminder is on its day');
check($rows($f + $rem('a', '2026-11-09')) === [['2026-11-10', 'a', false]], 'a late open one is moved onto today, off its own day');
check($rows($f + $rem('a', '2026-10-01')) === [['2026-11-10', 'a', false]], 'and one late from before the window');
check(calmind_reminder_pieces($f + $rem('a', '2026-11-09'), 'alex', null, [], [], '2026-11-10', '2026-11-10', '2026-11-10')[0]['from'] === '2026-11-09', 'the late row says from when');
check($rows($f + $rem('a', '2026-11-09', ['done' => true])) === [['2026-11-09', 'a', true]], 'a done one stays on its own day');
check($rows($f + $rem('a', null) + $rem('b', null, ['folderId' => 'ride']) + $rem('c', null, ['folderId' => 'ride', 'done' => true])) === [['2026-11-10', 'b', false]], 'an undated one rides on today only from a riding folder');
check($rows($f + $rem('a', '2026-11-12'), [], ['f1' => 'none']) === [] && $rows($f + $rem('a', null), [], ['f1' => 'all']) === [['2026-11-10', 'a', false]], 'CalMind\'s folder modes are obeyed');
check($rows($f + $rem('a', '2026-11-12'), [], [], ['other']) === [], 'only the folders asked for');
check($rows($f + $rem('a', '2026-11-08', ['repeat' => ['n' => 2, 'unit' => 'day']])) === [['2026-11-10', 'a', false], ['2026-11-12', 'a', false], ['2026-11-14', 'a', false]], 'a repeat falls on each of its days from today, once; its open past one is not listed');
check(array_map(fn($p) => [$p['date'], $p['from'] ?? null], calmind_reminder_pieces($f + $rem('a', '2026-11-08', ['repeat' => ['n' => 2, 'unit' => 'day']]), 'alex', null, [], [], '2026-11-08', '2026-11-12', '2026-11-10')) === [['2026-11-10', '2026-11-08'], ['2026-11-12', null]], 'a late repeat whose occurrence is today: that row says from its due date, as CalMind paints it overdue; the next one does not');
check((calmind_reminder_pieces($f + $rem('a', '2026-11-08', ['repeat' => ['n' => 2, 'unit' => 'day']]), 'alex', null, [], ['alex:a:2026-11-08' => ['done' => true]], '2026-11-10', '2026-11-10', '2026-11-10')[0]['from'] ?? null) === null, 'and not once its due occurrence is ticked in the planner');
check($rows($f + $rem('a', '2026-11-07', ['repeat' => ['n' => 2, 'unit' => 'day']])) === [['2026-11-10', 'a', false], ['2026-11-11', 'a', false], ['2026-11-13', 'a', false]], 'a late repeat with no occurrence today: moved onto today, on no past occurrence, on the ones ahead');
check($rows($f + $rem('a', '2026-11-12', ['time' => '15:30'])) === [['2026-11-12', 'a', false]]
    && calmind_reminder_pieces($f + $rem('a', '2026-11-12', ['time' => '15:30']), 'alex', null, [], [], '2026-11-12', '2026-11-12', '2026-11-10')[0]['time'] === 930, 'its time is in minutes');
check($rows($f + $rem('a', '2026-11-09'), ['alex:a:2026-11-09' => ['hidden' => true]]) === [], 'deleted in the planner: gone from its day and from today');
check($rows($f + $rem('a', '2026-11-08', ['repeat' => ['n' => 2, 'unit' => 'day']]), ['alex:a:2026-11-12' => ['hidden' => true]]) === [['2026-11-10', 'a', false], ['2026-11-14', 'a', false]], 'a delete takes that one occurrence');
check($rows($f + $rem('a', '2026-11-09'), ['alex:a:2026-11-09' => ['done' => true, 'on' => '2026-11-10']], [], null, '2026-11-11') === [['2026-11-09', 'a', true], ['2026-11-10', 'a', true]], 'a late one ticked in the planner is done on the day it was ticked, and stops being carried');
check($rows($f + $rem('b', null, ['folderId' => 'ride']), ['alex:b:' => ['done' => true, 'on' => '2026-11-09']]) === [['2026-11-09', 'b', true]], 'a riding one ticked stays on that day');
check($rows($f + $rem('a', '2026-11-12', ['done' => true]), ['alex:a:2026-11-12' => ['done' => false]]) === [['2026-11-12', 'a', false]], 'an untick in the planner wins over CalMind');

$marksDir = harness_dir();
check(calmind_marks($marksDir) === [], 'no marks file is no marks');
$mark = fn(array $in) => op_mark_calmind($in, 'alex', $marksDir);
$mark(['id' => 'alex:a:2026-11-12', 'mark' => 'done', 'date' => '2026-11-12']);
$mark(['id' => 'sam:b:', 'mark' => 'hidden', 'date' => '2026-11-10']);
check(calmind_marks($marksDir) === ['alex:a:2026-11-12' => ['done' => true, 'on' => '2026-11-12'], 'sam:b:' => ['hidden' => true]], 'marks are kept');
fails(fn() => $mark(['id' => 'outsider:a:', 'mark' => 'done', 'date' => '2026-11-12']), 'Invalid');
fails(fn() => $mark(['id' => 'alex:a:', 'mark' => 'gone', 'date' => '2026-11-12']), 'Invalid');
fails(fn() => $mark(['id' => 'alex:a', 'mark' => 'done', 'date' => '2026-11-12']), 'Invalid');
fails(fn() => op_mark_calmind(['id' => 'alex:a:', 'mark' => 'done', 'date' => '2026-11-12'], 'outsider', $marksDir), 'denied');
file_put_contents("$marksDir/calmind-reminders.json", '{');
fails(fn() => calmind_marks($marksDir), 'unreadable');

$cm_write($dir, 'alex', $f + $rem('mine', '2026-11-10') + $share(['sam'], []));
$theirs = $folder('s1') + $folder('s2') + $rem('open', '2026-11-10', ['folderId' => 's1']) + $rem('kept', '2026-11-10', ['folderId' => 's2']) + $share(['alex'], []);
$theirs['share']['payload']['folders'] = ['s1'];
$cm_write($dir, 'sam', $theirs);
$seen = fn(array $marks = []) => array_map(fn($r) => $r['owner'] . ':' . explode(':', $r['id'])[1], calmind_events($dir, 'alex', '2026-11-10', '2026-11-10', null, $marks, '2026-11-10')['reminders']);
$bytes = [file_get_contents("$dir/records-alex.json"), file_get_contents("$dir/records-sam.json")];
check($seen() === ['alex:mine', 'sam:open'], 'the partner\'s reminders only from shared folders: ' . json_encode($seen()));
check($seen(['alex:mine:2026-11-10' => ['hidden' => true]]) === ['sam:open'] && $bytes === [file_get_contents("$dir/records-alex.json"), file_get_contents("$dir/records-sam.json")], 'a planner delete never writes CalMind');

// ---- The reply tag: the Day view asks every poll, and only a CalMind change costs a decrypt ----
$tagDir = harness_dir(); $tagPlan = harness_dir(); $tagMarks = harness_dir();
file_put_contents("$tagDir/.datakey", bin2hex(random_bytes(32)) . "\n");
$tag = fn(string $viewer = 'alex', string $from = '2026-11-10', string $to = '2026-11-12', string $today = '2026-11-10')
    => calmind_tag($tagDir, $viewer, $from, $to, $tagMarks, $tagPlan, $today);
$t0 = $tag();
check($t0 === $tag() && strlen($t0) === 32, 'nothing moved: the same tag');
$cm_write($tagDir, 'alex', $ev('a', '2026-11-10', '09:00'));
$t1 = $tag();
check($t1 !== $t0, 'a CalMind store appearing moves it');
// CalMind commits by rename (a new inode) and writes its sequence sidecar after: either one alone moves the tag.
$tmp = "$tagDir/records-alex.json.tmp";
copy("$tagDir/records-alex.json", $tmp);
rename($tmp, "$tagDir/records-alex.json");
$t2 = $tag();
check($t2 !== $t1, 'a commit (the store renamed into place) moves it');
file_put_contents("$tagDir/records-sam.json.seq", '7');
$t3 = $tag();
check($t3 !== $t2, 'the partner\'s sequence head moving moves it');
check($tag() === $t3, 'and then it holds');
file_put_contents("$tagMarks/calmind-reminders.json", '{}');
check($tag() !== $t3, 'a planner mark moves it');
$t4 = $tag();
file_put_contents("$tagPlan/calmind-both-calendar.json", '{}');
check($tag() !== $t4, 'the Both calendar config moves it');
$t5 = $tag();
check($tag('sam') !== $t5 && $tag('alex', '2026-11-11') !== $t5 && $tag('alex', '2026-11-10', '2026-11-12', '2026-11-11') !== $t5,
    'another viewer, range or planner day is another tag');
refuses(fn() => calmind_tag($tagDir, 'outsider', '2026-11-10', '2026-11-10', $tagMarks, $tagPlan, '2026-11-10'), 403, 'forbidden');
