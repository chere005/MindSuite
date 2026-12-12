<?php
declare(strict_types=1);
// Solo planners (server/lib/people.php): every signed-in account that is not the owner or the partner plans alone, in a store of its own
// under <data dir>/solo/<account>/. The household's store, bytes and answers never change; nothing crosses between households.
use function PlanMind\{fresh_db, mutate, pm_both_owners, pm_default_base, pm_household_resolve, pm_is_solo, pm_people, pm_people_use, pm_person_lists, pm_role_of, pm_solo_use, pm_store_for, snapshot};

$household = harness_people();
$dir = harness_dir();
$today = '2026-11-12';
$todo = fn(int $n, array $owners, string $title = 'Errand') => ['action' => 'add', 'kind' => 'todo', 'id' => harness_id($n), 'scope' => 'day', 'date' => $today, 'owners' => $owners, 'title' => $title];

try {
    // ---- 1. resolution: the household's two people are not solo, anyone else is ----
    foreach ($household as $id) {
        check(pm_household_resolve($id) && !pm_is_solo() && pm_people() === $household, 'the owner and the partner resolve to the household');
    }
    $store = pm_store_for($dir, $household['owner']);
    check($store->directory() === $dir && !is_dir($dir . '/solo'), 'the household store is the data directory itself, and no solo directory is made for it');
    $household_db = $store->transaction('tasks', fn($db) => mutate($db, $todo(1, [$household['owner']], 'Household errand'), $household['owner'], $today));
    $householdFile = file_get_contents($dir . '/tasks.enc');
    $householdBytes = [$householdFile, file_get_contents($dir . '/.key'), file_get_contents($dir . '/tasks.version')];

    check(pm_household_resolve('guest') && pm_is_solo() && pm_people() === ['owner' => 'guest', 'partner' => null], 'any other account is solo, with no partner');
    check(pm_person_lists() === ['guest'] && pm_role_of('guest') === 'owner' && pm_role_of($household['owner']) === null && pm_default_base() === 'guest', 'solo: one person list, the owner role, a default base that is the person\'s own list');
    fails(fn() => pm_both_owners(), 'no Both');

    // ---- 2. a solo store: path, privacy, a fresh empty planner ----
    $guest = pm_store_for($dir, 'guest');
    check($guest->directory() === $dir . '/solo/guest' && harness_mode_is($dir . '/solo/guest', 0710) && harness_mode_is($dir . '/solo', 0750), 'the solo store lives in <data>/solo/<account>/, created owner-only for the data (group-searchable for the deploy marker)');
    // A data directory nothing has been stored in yet (a new instance, a first sign-in that is solo) is made, as the household's first lock makes it.
    $empty = $dir . '/unmade/planner';
    check(pm_store_for($empty, 'erin')->directory() === $empty . '/solo/erin' && harness_mode_is($empty, 0700), 'a solo store in a data directory that does not exist yet makes it, owner-only');
    pm_household_resolve('guest');
    $fresh = fresh_db('2026-11-12T00:00:00+00:00');
    check(array_keys($fresh['lists']) === ['guest'] && $fresh['lists']['guest']['kind'] === 'person' && $fresh['lists']['guest']['name'] === 'Guest' && $fresh['lists']['guest']['order'] === 0
        && $fresh['lists']['guest']['color'] === 'green' && $fresh['chores'] === [] && $fresh['rhythm']['updatedBy'] === 'guest' && isset($fresh['settings']['bothColor']), 'a fresh solo db: one permanent list, no chores, a valid rhythm');
    PlanMind\validate_db($fresh);
    $view = snapshot($guest->transaction('tasks', fn($db) => $db), 'guest');
    check(array_column($view['lists'], 'id') === ['guest'] && $view['chores'] === [] && $view['tasks'] === [] && $view['prefs']['selection'] === ['base' => 'guest', 'overlays' => []], 'the empty solo snapshot, selection on the person\'s own list');
    check(!file_exists($dir . '/solo/guest/tasks.enc'), 'a read writes no planner file');

    // ---- 3. solo writes: stored beside the person, never in the household ----
    $db = $guest->transaction('tasks', fn($db) => mutate($db, $todo(2, ['guest'], 'Solo errand'), 'guest', $today));
    check(count($db['tasks']) === 1 && is_file($dir . '/solo/guest/tasks.enc') && is_file($dir . '/solo/guest/tasks.version') && trim((string)file_get_contents($dir . '/solo/guest/tasks.version')) === (string)PlanMind\MODEL['storeVersion'], 'the write is in the solo store, with its own version marker');
    check([file_get_contents($dir . '/tasks.enc'), file_get_contents($dir . '/.key'), file_get_contents($dir . '/tasks.version')] === $householdBytes, 'the household files are byte for byte what they were');
    check(!str_contains(json_encode(snapshot($guest->transaction('tasks', fn($d) => $d), 'guest')), 'Household errand'), 'nothing of the household is readable from a solo request');

    // ---- 4. two solo accounts never meet ----
    pm_household_resolve('tester');
    $tester = pm_store_for($dir, 'tester');
    check($tester->directory() === $dir . '/solo/tester' && $tester->transaction('tasks', fn($d) => $d) === [], 'another account has a store of its own, empty');
    $testerView = snapshot(fresh_db(), 'tester');
    check(array_column($testerView['lists'], 'id') === ['tester'] && $testerView['tasks'] === [], 'and its own list');
    fails(fn() => snapshot($db, 'tester'), 'permanent list');
    check($tester->transaction('tasks', fn($d) => mutate($d, $todo(3, ['tester'], 'Tester errand'), 'tester', $today))['tasks'] !== [] && count($guest->transaction('tasks', fn($d) => $d)['tasks']) === 1, 'a write by one never shows in the other');
    check(array_column($guest->transaction('tasks', fn($d) => $d)['tasks'], 'title') === ['Solo errand'], 'guest still holds only guest\'s');
    pm_household_resolve('guest');
    refuses(fn() => mutate($tester->transaction('tasks', fn($d) => $d), $todo(4, ['tester']), 'tester'), 403, 'forbidden');

    // ---- 5. no Both in a solo planner; chores and owners are the person's ----
    $db = fresh_db();
    foreach ([['guest', $household['owner']], ['guest', 'both'], [$household['owner'], $household['partner']], ['guest', 'guest']] as $owners) {
        refuses(fn() => mutate($db, $todo(5, $owners), 'guest', $today), 400, 'invalid');
    }
    refuses(fn() => mutate($db, ['action' => 'add', 'kind' => 'priority', 'id' => harness_id(6), 'date' => $today, 'owners' => [$household['owner'], 'guest'], 'slots' => [$household['owner'] => 1, 'guest' => 2], 'text' => 'x'], 'guest', $today), 400, 'invalid');
    $chore = fn(array $owners) => ['action' => 'saveChore', 'id' => harness_id(7), 'revision' => 0, 'title' => 'Dishes', 'owners' => $owners, 'cadence' => ['kind' => 'daily']];
    foreach ([[$household['owner']], [$household['partner']], ['guest', $household['owner']], ['both']] as $owners) { refuses(fn() => mutate($db, $chore($owners), 'guest'), 400, 'invalid'); }
    $withChore = mutate($db, $chore(['guest']), 'guest');
    check(array_values($withChore['chores'])[0]['owners'] === ['guest'], 'a solo chore belongs to the person');
    refuses(fn() => mutate($withChore, ['action' => 'saveSettings', 'bothColor' => 'blue', 'revision' => 1], 'guest'), 400, 'invalid');
    refuses(fn() => PlanMind\op_set_both_color(['bothColor' => 'blue'], 'guest', fn() => null, fn() => 'blue'), 400, 'invalid');
    // A stored record with two owners is an invariant failure on load.
    $bad = $withChore;
    $bad['tasks'][harness_id(8)] = harness_stamp(['id' => harness_id(8), 'scope' => 'day', 'date' => $today, 'owners' => ['guest', 'tester'], 'title' => 'Linked', 'done' => false, 'pos' => 1024], 'guest');
    fails(fn() => PlanMind\Invariants::load($bad));
    $badChore = $withChore;
    foreach ($badChore['chores'] as $k => $r) { $badChore['chores'][$k]['owners'] = [$household['owner']]; }
    fails(fn() => PlanMind\Invariants::load($badChore));
    // Custom lists work as usual.
    $withList = mutate($db, ['action' => 'saveList', 'id' => HARNESS_CUSTOM, 'name' => 'Camping', 'color' => 'blue', 'revision' => 0], 'guest');
    $withItem = mutate($withList, ['action' => 'add', 'kind' => 'event', 'id' => harness_id(9), 'date' => $today, 'owners' => [HARNESS_CUSTOM], 'text' => 'Tent', 'start' => 720], 'guest', $today);
    check(count($withItem['events']) === 1 && count($withItem['lists']) === 2, 'custom lists work in a solo planner');
    refuses(fn() => mutate($db, ['action' => 'saveList', 'id' => HARNESS_OTHER, 'name' => 'Guest', 'color' => 'blue', 'revision' => 0], 'guest'), 409, 'name_taken');

    // ---- 6. selection: Both resolves to the person's own list ----
    $sel = fn($base, $overlays = []) => mutate($withList, ['action' => 'savePrefs', 'selection' => ['base' => $base, 'overlays' => $overlays]], 'guest');
    check(snapshot($sel('both'), 'guest')['prefs']['selection']['base'] === 'guest' && snapshot($sel('nonsense'), 'guest')['prefs']['selection']['base'] === 'guest', 'a stored or sent base of both (or a dangling one) is the person\'s own list');
    check(snapshot($sel(HARNESS_CUSTOM), 'guest')['prefs']['selection']['base'] === HARNESS_CUSTOM, 'a custom base stays');
    $old = $withList;
    $old['prefs']['guest'] = ['selection' => ['base' => 'both', 'overlays' => []]];
    check(snapshot($old, 'guest')['prefs']['selection']['base'] === 'guest', 'a stored both is served as the own list');
    $picked = mutate($sel(HARNESS_CUSTOM), ['action' => 'deleteList', 'id' => HARNESS_CUSTOM, 'confirm' => true, 'revision' => 1], 'guest');
    check($picked['prefs']['guest']['selection']['base'] === 'guest', 'deleting the selected list falls back to the own list');

    // ---- 7. an old-format solo store never migrates or seeds ----
    $v1 = ['revision' => 3, 'tasks' => [harness_id(10) => ['id' => harness_id(10), 'title' => 'Old', 'date' => $today, 'person' => 'both', 'done' => false, 'revision' => 1, 'createdBy' => 'guest', 'updatedAt' => '2026-01-01T00:00:00+00:00']], 'notes' => []];
    fails(fn() => PlanMind\Invariants::load($v1), 'current version');
    $v4 = $withChore; $v4['v'] = 4;
    fails(fn() => PlanMind\Invariants::load($v4), 'current version');
    fails(fn() => PlanMind\ChoreSeed::rules('2026-11-12T00:00:00+00:00'), 'household');

    // ---- 8. account ids: refused for paths ----
    foreach (['', '../x', 'a/b', 'A', 'Guest', '1abc', 'both', 'all', 'owner', 'partner', str_repeat('a', 33), "a\n", 'a b', '.', '..'] as $bad) {
        check(!PlanMind\pm_account_ok($bad) && !pm_household_resolve($bad), "account id " . json_encode($bad) . " is refused");
        refuses(fn() => pm_store_for($dir, $bad), 403, 'forbidden');
    }
    check(array_map('basename', glob($dir . '/solo/*')) === ['guest', 'tester'], 'only the two real solo directories exist');

    // ---- 9. no people config: 503 for everyone, solo included ----
    foreach ([null, [], ['owner' => $household['owner']]] as $config) {
        pm_people_use($config);
        foreach (['guest', $household['owner'], $household['partner']] as $who) {
            refuses(fn() => pm_household_resolve($who), 503, 'unavailable');
            refuses(fn() => pm_store_for($dir, $who), 503, 'unavailable');
        }
    }
} finally {
    pm_people_use($household);
    pm_solo_use(null);
}
check(!pm_is_solo() && pm_people() === $household, 'the harness is back on the household');
