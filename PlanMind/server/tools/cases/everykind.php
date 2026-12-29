<?php
declare(strict_types=1);
// Every kind PlanMind stores, with every field the model gives it, sent as the app sends it, saved encrypted, read back from the disk, and received by both people
// the same. A kind or a field added to packages/core/src/model.ts fails here until it has a line.
use PlanMind\Store;
use function PlanMind\{fresh_db, mutate, snapshot, validate_db};

$model = (string)file_get_contents(__DIR__ . '/../../../packages/core/src/model.ts');
check(preg_match('/^type Stamped = \{(.*?)\};/m', $model, $m) === 1, 'Stamped found in model.ts');
preg_match_all('/(\w+)\??:/', $m[1], $m);
$stamped = $m[1];
$fields = function (string $type) use ($model, $stamped): array {
    check(preg_match('/export type ' . $type . ' = (Stamped & )?\{(.*?)\n?\};/s', $model, $m) === 1, "$type found in model.ts");
    preg_match_all('/(?:^|[;{\n])\s*(\w+)\??:/', preg_replace('#/\*.*?\*/|//[^\n]*#s', '', $m[2]), $names);
    return [...$names[1], ...($m[1] !== '' ? $stamped : [])];
};
$line = '"5\' x" \\ $5 €3 é👩‍🍳';
$text = "He said \"{[\\n]}\" — \$5 & €3, 50% <b>#tag</b> @me 👩‍🍳 e\u{301}\n\n  two  spaces\ttab | a\\b ";
$list = HARNESS_CUSTOM;
$sent = [
    'lists' => [['action' => 'saveList', 'id' => $list, 'name' => 'Trip "2" & 🏕️', 'color' => 'teal', 'revision' => 0], 'ListRecord'],
    'settings' => [['action' => 'saveSettings', 'bothColor' => 'pink', 'revision' => 0], 'Settings'],
    'tasks' => [['action' => 'add', 'kind' => 'todo', 'id' => harness_id(1), 'scope' => 'day', 'date' => '2026-10-30', 'owners' => ['alex', 'sam'], 'title' => $line], 'Task'],
    'priorities' => [['action' => 'add', 'kind' => 'priority', 'id' => harness_id(2), 'date' => '2026-10-30', 'owners' => ['alex', 'sam'], 'slots' => ['sam' => 2, 'alex' => 4], 'text' => '"A\\" $5 é 🏕️'], 'Priority'],
    'events' => [['action' => 'add', 'kind' => 'event', 'id' => harness_id(3), 'date' => '2026-10-30', 'owners' => [$list], 'text' => $line, 'start' => 720, 'length' => 45], 'ScheduleEvent'],
    'notes' => [['action' => 'saveNote', 'scope' => 'month', 'period' => '2026-10-01', 'listId' => $list, 'field' => 'notes', 'text' => $text, 'revision' => 0], 'Note'],
    'chores' => [['action' => 'saveChore', 'id' => harness_id(4), 'title' => $line, 'owners' => ['alex', 'sam'], 'cadence' => ['kind' => 'monthly', 'nth' => -1, 'day' => 5, 'months' => 'odd'], 'revision' => 0], 'ChoreRule'],
    'choreMarks' => [['action' => 'markChore', 'ruleId' => harness_id(4), 'date' => '2026-11-05', 'state' => 'done', 'moved' => true, 'owners' => ['sam'], 'revision' => 0], 'ChoreMark'],
    'rhythm' => [['action' => 'saveRhythm', 'anchor' => '2026-11-09', 'revision' => 0], 'Rhythm'],
    'prefs' => [['action' => 'savePrefs', 'selection' => ['base' => 'alex', 'overlays' => [$list]], 'sidebar' => 'hidden'], 'Prefs'],
];
check(array_values(array_diff($fields('StoredDb'), ['v', 'revision'])) === array_keys($sent), 'every kind in StoredDb has a line here: ' . implode(' ', $fields('StoredDb')));

[$store, $dir] = harness_store();
$made = [];
foreach ($sent as $kind => [$input]) {
    if ($kind === 'settings' || $kind === 'rhythm') { $input['revision'] = $store->transaction('tasks', fn(array $db) => $db ?: fresh_db())[$kind]['revision']; }
    $db = $store->transaction('tasks', fn(array $db) => mutate($db ?: fresh_db(), $input, 'alex'));
    $made[$kind] = match ($kind) {
        'settings', 'rhythm' => $db[$kind], 'prefs' => $db['prefs']['alex'], 'lists' => $db['lists'][$list],
        'notes' => $db['notes']["month:2026-10-01:$list:notes"], 'choreMarks' => array_values(array_filter($db['choreMarks'], fn($m) => $m['ruleId'] === harness_id(4)))[0],
        default => $db[$kind][$input['id']],
    };
}
$todo = $store->transaction('tasks', fn(array $db) => mutate($db, ['action' => 'complete', 'id' => harness_id(1), 'revision' => 1, 'done' => true, 'doneOn' => '2026-10-31'], 'sam', '2026-10-31'));
$made['tasks'] = $todo['tasks'][harness_id(1)];

foreach ($sent as $kind => [$input, $type]) {
    foreach ($fields($type) as $field) { check(array_key_exists($field, $made[$kind]), "$type.$field is filled in and stored"); }
    foreach (array_diff_key($input, array_flip(['action', 'kind', 'revision'])) as $field => $value) { check($made[$kind][$field] == $value, "$type.$field is stored as it was sent"); }
}

$bytes = (string)file_get_contents($dir . '/tasks.enc');
check(!str_contains($bytes, 'He said'), 'nothing readable on the disk');
$read = (new Store($dir))->transaction('tasks', fn(array $db) => $db);
validate_db($read);
foreach (['alex', 'sam'] as $who) {
    $got = json_decode((string)json_encode(snapshot($read, $who), JSON_THROW_ON_ERROR), true, 64, JSON_THROW_ON_ERROR);
    foreach ($made as $kind => $record) {
        if ($kind === 'prefs' && $who === 'sam') { continue; } // a person's own view
        $rows = in_array($kind, ['settings', 'rhythm', 'prefs'], true) ? [$got[$kind]] : $got[$kind];
        check(in_array($record, $rows, false), "$who receives the $kind as they were saved");
    }
}

// Every form a kind comes in: each cadence of a chore, each place of a to-do and of a note. A new one in model.ts fails here until it has a line.
$words = function (string $type) use ($model): array {
    check(preg_match('/export type ' . $type . ' =(.*?);\n(?=\n|export|\/\*)/s', $model, $m) === 1, "$type found in model.ts");
    return preg_match_all('/' . ($type === 'ChoreCadence' ? "kind: '(\w+)'" : "'(\w+)'") . '/', $m[1], $names) ? array_values(array_unique($names[1])) : [];
};
$run = fn(array $input) => $store->transaction('tasks', fn(array $db) => mutate($db, $input, 'alex', '2026-10-31'));
$back = fn() => (new Store($dir))->transaction('tasks', fn(array $db) => $db);
$cadences = [['kind' => 'daily'], ['kind' => 'weekly', 'day' => 0, 'weeks' => 'every'], ['kind' => 'weekly', 'day' => 3, 'weeks' => 'A'], ['kind' => 'weekly', 'day' => 5, 'weeks' => 'B'],
    ['kind' => 'monthly', 'nth' => 1, 'day' => 0, 'months' => 'every'], ['kind' => 'monthly', 'nth' => -1, 'day' => 5, 'months' => 'even']];
check(array_values(array_unique(array_column($cadences, 'kind'))) === $words('ChoreCadence'), 'every cadence has a line here');
foreach ($cadences as $i => $cadence) { $run(['action' => 'saveChore', 'id' => harness_id(20 + $i), 'title' => $line, 'owners' => ['sam'], 'cadence' => $cadence, 'revision' => 0]); }
foreach ($cadences as $i => $cadence) { check($back()['chores'][harness_id(20 + $i)]['cadence'] == $cadence, 'a chore keeps its cadence ' . json_encode($cadence)); }
$dates = ['day' => '2026-10-30', 'week' => '2026-10-26', 'month' => '2026-10-01'];
check(array_keys($dates) === $words('View'), 'every scope has a line here');
foreach (array_keys($dates) as $i => $scope) {
    $run(['action' => 'add', 'kind' => 'todo', 'id' => harness_id(40 + $i), 'scope' => $scope, 'date' => $dates[$scope], 'owners' => ['alex'], 'title' => $line]);
    $task = $back()['tasks'][harness_id(40 + $i)];
    check([$task['scope'], $task['date'], $task['title']] === [$scope, $dates[$scope], $line], "a to-do of a $scope is stored as it was sent");
}
check(preg_match('/NOTE_FIELDS = \{(.*?)\} as const/', $model, $m) === 1 && preg_match_all("/(\w+): \[(.*?)\]/", $m[1], $pairs, PREG_SET_ORDER) === count($dates), 'the note fields of every scope');
foreach ($pairs as [, $scope, $names]) {
    preg_match_all("/'(\w+)'/", $names, $n);
    foreach ($n[1] as $field) {
        $run(['action' => 'saveNote', 'scope' => $scope, 'period' => $dates[$scope], 'listId' => 'alex', 'field' => $field, 'text' => "$field $text", 'revision' => 0]);
        check($back()['notes']["$scope:{$dates[$scope]}:alex:$field"]['text'] === "$field $text", "the $scope $field text is stored as it was sent");
    }
}
