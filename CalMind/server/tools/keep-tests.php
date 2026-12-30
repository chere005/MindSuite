<?php
/**
 * An app of today and one from before `merges`/`base`/`knows` on the same records, through the real endpoint: nothing
 * either wrote may be gone (lib/keep.php). Included by test.php, whose helpers it uses; generated data only.
 */
echo "\n\033[1molder apps\033[0m\n";
(function () use ($mkUser, $shareRec, $root) {
    $spec = fn(string $f) => json_decode((string) file_get_contents(dirname($root, 2) . "/packages/mind-core/spec/$f"), true);
    $cli = function (string $code) use ($root) {
        // In its own process: test.php does not load the app's library, and keep.php needs only itself here.
        $p = proc_open([PHP_BINARY, '-r', 'require ' . var_export($root . '/lib/keep.php', true) . ';' . $code], [1 => ['pipe', 'w']], $pipes);
        $out = stream_get_contents($pipes[1]); proc_close($p);
        return json_decode((string) $out, true);
    };
    t('the version kept beside another is core\'s, id and all (spec/keep.json)', function () use ($spec, $cli, $root) {
        $cases = $spec('keep.json')['cases'];
        $got = $cli('$c = json_decode(file_get_contents(' . var_export(dirname($root, 2) . '/packages/mind-core/spec/keep.json', true) . '), true)["cases"];
            echo json_encode(array_map(function ($c) { [$a, $b] = [keep_comparable($c["type"], $c["stands"]), keep_comparable($c["type"], $c["other"])];
                $k = keep_copy(["id" => "r1", "type" => $c["type"], "payload" => $c["other"]], $b, 1);
                return ["covers" => keep_covers($c["type"], $a, $b), "copy" => ["id" => $k["id"], "payload" => $k["payload"]]]; }, $c));');
        ok(count($cases) > 10, 'cases');
        foreach ($cases as $i => $c) { eq([$c['covers'], $c['copy']], [$got[$i]['covers'], $got[$i]['copy']], $c['name']); }
    });
    t('what an app that does not say knows is the contract\'s list', function () use ($spec, $cli) {
        eq($spec('protocol.json')['fieldsBefore'], $cli('echo json_encode(KEEP_FIELDS);'));
    });

    $R = fn(int $u, array $p = [], string $id = 'x', array $more = []) => $more + ['id' => $id, 'type' => 'reminder', 'updated' => $u, 'payload' => $p + ['text' => 'call Mo', 'due' => '2027-01-02',
        'time' => '08:30', 'done' => false, 'repeat' => null, 'folderId' => 'kf', 'sectionId' => 'ks', 'indent' => 0, 'ord' => 'V']];
    $N = fn(int $u, array $p = [], string $id = 'n', array $more = []) => $more + ['id' => $id, 'type' => 'note', 'updated' => $u, 'payload' => $p + ['title' => 'Trip', 'body' => 'Pack.', 'date' => null, 'folderId' => 'kn', 'sectionId' => 'ks', 'ord' => 'V']];
    $end = ['end' => '09:30', 'endDate' => '2027-01-03', 'endFrom' => ['date' => '2027-01-02', 'time' => '08:30']];
    $user = 0;
    /** A fresh account: a function that syncs a change, `cursor` and all, and one that reads every live row by id. */
    $account = function () use ($mkUser, &$user) {
        $tok = $mkUser('older' . ++$user);
        $sync = fn(array $changes, int $cursor = 0, array $more = []) => api(['action' => 'sync', 'cursor' => $cursor, 'changes' => $changes] + $more, $tok)['body'];
        $all = fn() => array_filter(array_column($sync([])['changes'], null, 'id'), fn($r) => empty($r['deleted']));
        return [$sync, $all, $tok];
    };
    $new = ['merges' => 1];
    $texts = function (array $rows, string $k = 'text') { $t = array_map(fn($r) => $r['payload'][$k], array_values($rows)); sort($t); return $t; };

    t('an older app\'s edit does not take away the end it has never heard of', function () use ($account, $R, $end, $new) {
        [$sync, $all] = $account();
        $c = $sync([$R(100, $end)], 0, $new)['cursor'];
        $r = $sync([$R(200, ['text' => 'call Mo now'])], $c);
        eq($end + $R(0, ['text' => 'call Mo now'])['payload'], array_replace($end, $all()['x']['payload']), 'both are there');
        eq('09:30', $r['changes'][0]['payload']['end'] ?? null, 'and it is given back whole');
        // One that knows the field and leaves it out has cleared it; so has one that sends it empty.
        $c = $sync([$R(300, ['text' => 'no end now'])], $r['cursor'], $new)['cursor'];
        eq(false, isset($all()['x']['payload']['end']), 'an app that knows it can clear it');
        $sync([$R(400, $end)], $c, $new);
        $sync([$R(500, ['end' => null])], $c + 1, ['knows' => ['reminder' => ['text']]] + $new);
        eq([true, null], [array_key_exists('end', $all()['x']['payload']), $all()['x']['payload']['end']], 'a field sent empty is empty');
    });
    t('a field from after this build is kept for one that does not name it, and the writer is not shown it', function () use ($account, $R, $new) {
        [$sync, $all] = $account();
        $c = $sync([$R(100, ['later' => ['a' => 1]])], 0, $new)['cursor'];
        foreach ([$new, ['knows' => ['reminder' => ['text', 'due']]] + $new] as $i => $app) {
            $r = $sync([$R(200 + $i, ['text' => "edit $i"])], $c, $app);
            eq([[], false], [$r['unseen'], isset($r['changes'][0]['payload']['later'])], 'its own write comes back as it sent it');
            eq(["edit $i", ['a' => 1]], [$all()['x']['payload']['text'], $all()['x']['payload']['later'] ?? null], 'the store holds both');
            $c = $r['cursor'];
        }
        $sync([$R(300)], $c, ['knows' => ['reminder' => ['text', 'later']]] + $new);
        eq(false, isset($all()['x']['payload']['later']), 'one that names it can clear it');
    });
    t('every kind, every field, edited by an app that knows only the older ones', function () use ($account, $spec) {
        [$sync, $all] = $account();
        $kinds = $spec('protocol.json')['fieldsBefore'];
        $older = array_map(fn($names) => array_diff($names, ['end', 'endDate', 'endFrom']), array_intersect_key($kinds, ['reminder' => 1])) + $kinds;
        $row = fn(string $type, array $names, int $u, string $say) => ['id' => "k-$type", 'type' => $type, 'updated' => $u,
            'payload' => array_fill_keys(array_diff($names, ['document']), $say)];
        $c = $sync(array_map(fn($t) => $row($t, [...$kinds[$t], 'later'], 100, 'new'), array_keys($kinds)), 0, ['merges' => 1, 'knows' => array_map(fn($n) => [...$n, 'later'], $kinds)])['cursor'];
        $sync(array_map(fn($t) => $row($t, $older[$t], 200, 'old'), array_keys($kinds)), $c);
        foreach ($all() as $r) {
            $want = $row($r['type'], [...$kinds[$r['type']], 'later'], 0, 'new')['payload'];
            eq(array_replace($want, $row($r['type'], $older[$r['type']], 0, 'old')['payload']), array_replace($want, $r['payload']), $r['type']);
            eq(count($want), count($r['payload']), $r['type']);
        }
        eq(count($kinds), count($all()), 'and no copies');
    });
    t('sharing is never widened by a kept field', function () use ($account, $shareRec, $new) {
        [$sync, $all] = $account();
        $c = $sync([$shareRec(['partners' => ['a', 'b'], 'calendars' => [], 'folders' => ['f'], 'notefolders' => [], 'later' => ['x']], 100)], 0, $new)['cursor'];
        $sync([$shareRec(['partners' => ['a']], 200)], $c);
        eq(['partners' => ['a']], $all()['share']['payload'], 'exactly what was sent last');
    });
    t('two devices on one note, one of them older: both writings are there, whoever is later', function () use ($account, $N, $new, $texts) {
        foreach ([[200, 300, 'the older app later'], [300, 200, 'the older app earlier']] as [$newer, $older, $say]) {
            [$sync, $all] = $account();
            $c = $sync([$N(100)], 0, $new)['cursor'];
            $sync([$N($newer, ['body' => 'Pack the tent.'])], $c, $new);
            $r = $sync([$N($older, ['body' => 'Buy tickets.'])], $c);
            eq(['Buy tickets.', 'Pack the tent.'], $texts($all(), 'body'), $say);
            eq($older > $newer ? 'Buy tickets.' : 'Pack the tent.', $all()['n']['payload']['body'], 'the later one stands');
            eq(2, count($r['changes']), 'and the older app is given both at once');
            $copy = array_values(array_diff_key($all(), ['n' => 1]))[0];
            eq(['Trip (other version)', 'kn', 'VV'], [$copy['payload']['title'], $copy['payload']['folderId'], $copy['payload']['ord']], 'beside it, named');
            // Said again (a lost answer), it makes nothing more; and the copy, once deleted, stays deleted.
            $sync([$N($older, ['body' => 'Buy tickets.'])], $c);
            eq(2, count($all()), 'no second copy');
            $sync([['deleted' => true, 'updated' => 900] + $copy], $r['cursor'], $new);
            $sync([$N($older, ['body' => 'Buy tickets.'])], $c);
            eq(1, count($all()), 'nor one after it was deleted');
        }
    });
    t('no copy when nothing would be lost', function () use ($account, $N, $R, $new) {
        foreach ([
            'the same text' => [$N(200, ['body' => 'Pack it.']), $N(300, ['body' => 'Pack it.', 'ord' => 'W'])],
            'written on from it' => [$N(200, ['body' => 'Pack. Go.']), $N(300, ['body' => 'Pack. Go. Come back.'])],
            'only moved' => [$N(200, ['ord' => 'a']), $N(300, ['sectionId' => 'other'])],
            'only ticked' => [$R(200, ['done' => true]), $R(300, ['ord' => 'b'])],
            'a repeat ticked on both' => [$R(200, ['repeat' => ['n' => 1, 'unit' => 'day'], 'due' => '2027-01-03']), $R(300, ['repeat' => ['n' => 1, 'unit' => 'day'], 'due' => '2027-01-04'])],
        ] as $say => [$first, $second]) {
            [$sync, $all] = $account();
            $c = $sync([$first['type'] === 'note' ? $N(100) : $R(100)], 0, $new)['cursor'];
            $sync([$first], $c, $new);
            $sync([$second], $c);
            eq([1, $second['payload']], [count($all()), array_values($all())[0]['payload']], $say);
        }
        // An older app writing on what it has pulled, over and over.
        [$sync, $all] = $account();
        $c = 0;
        foreach (['one', 'two', 'three'] as $i => $b) { $c = $sync([$N(100 + $i, ['body' => $b])], $c)['cursor']; }
        eq([1, 'three'], [count($all()), $all()['n']['payload']['body']], 'its own edits');
    });
    t('a delete and a rewriting that had not seen each other: the writing stands', function () use ($account, $N, $new) {
        $gone = ['deleted' => true];
        foreach ([[200, 300], [300, 200]] as [$one, $two]) {
            [$sync, $all] = $account();
            $c = $sync([$N(100)], 0, $new)['cursor'];
            $sync([$N($one, ['body' => 'Rewritten.'])], $c, $new);
            $r = $sync([$N($two, [], 'n', $gone)], $c);
            eq('Rewritten.', $all()['n']['payload']['body'] ?? null, "deleted by the older app ($one, $two)");
            ok($all()['n']['updated'] > max($one, $two) || $one > $two, 'stamped so the older app takes it');
            eq(false, $r['changes'][0]['deleted'], 'and it is told');
            [$sync, $all] = $account();
            $c = $sync([$N(100)], 0, $new)['cursor'];
            $sync([$N($one, [], 'n', $gone)], $c, $new);
            $sync([$N($two, ['body' => 'Rewritten.'])], $c);
            eq('Rewritten.', $all()['n']['payload']['body'] ?? null, "rewritten by the older app ($one, $two)");
        }
        [$sync, $all] = $account();
        $c = $sync([$N(100)], 0, $new)['cursor'];
        $sync([$N(200, ['ord' => 'a'])], $c, $new);
        $sync([$N(300, [], 'n', $gone)], $c);
        eq([], $all(), 'one that was only moved is deleted');
    });

    t('a device that is only behind makes no copies', function () use ($account, $N, $R, $new, $texts, $mkUser, &$user) {
        // Its answer was lost, and it wrote on from what it had sent.
        [$sync, $all] = $account();
        $c = $sync([$N(100)])['cursor'];
        $sync([$N(200, ['body' => 'Pack the tent and the stove.'])], $c);
        $sync([$N(300, ['body' => 'Pack the tent.'])], $c);
        eq([1, 'Pack the tent.'], [count($all()), $all()['n']['payload']['body']], 'its own words are no clash');
        // Another device only moved it: earlier or later, the words are the newer ones, and the place is kept where they are older.
        foreach ([200, 400] as $moved) {
            [$sync, $all] = $account();
            $c = $sync([$N(100)], 0, $new)['cursor'];
            $sync([$N($moved, ['sectionId' => 'moved'])], $c, $new);
            $sync([$N(300, ['body' => 'Rewritten.'])], $c);
            eq([1, 'Rewritten.', $moved > 300 ? 'moved' : 'ks'], [count($all()), $all()['n']['payload']['body'], $all()['n']['payload']['sectionId']], "moved at $moved");
        }
    });
    t('an older app\'s next words after a lost answer, on a record moved since: not dropped', function () use ($account, $N, $new) {
        [$sync, $all] = $account();
        $c = $sync([$N(100)], 0, $new)['cursor'];
        $sync([$N(200, ['body' => 'bread'])], $c);
        $sync([$N(500, ['body' => 'bread', 'sectionId' => 'moved'])], 1000, $new);
        $sync([$N(300, ['body' => 'bread and the good butter'])], $c);
        eq([1, 'bread and the good butter', 'moved'], [count($all()), $all()['n']['payload']['body'], $all()['n']['payload']['sectionId']]);
        $sync([$N(200, ['body' => 'bread'])], $c);
        eq('bread and the good butter', $all()['n']['payload']['body'], 'and the first, come late, changes nothing');
    });
    t('an older app\'s delete does not take an end it was never shown', function () use ($account, $R, $end, $new) {
        [$sync, $all] = $account();
        $c = $sync([$R(100)], 0, $new)['cursor'];
        $sync([$R(200, $end)], $c, $new);
        $sync([$R(300, [], 'x', ['deleted' => true])], $c);
        eq('09:30', $all()['x']['payload']['end'] ?? null, 'it stands');
        $sync([$R(400, [], 'x', ['deleted' => true])], 1000);
        eq([], $all(), 'and goes when it was');
    });
    t('an older app that starts from nothing, or was refused, still loses nobody\'s words', function () use ($account, $N, $new, $texts) {
        [$sync, $all] = $account();
        $sync([$N(100, ['body' => 'Theirs.'])], 0, $new);
        $sync([$N(200, ['body' => 'Mine.'])], 0);
        eq(['Mine.', 'Theirs.'], $texts($all(), 'body'), 'cursor 0');
        [$sync, $all] = $account();
        $c = $sync([$N(100)], 0, $new)['cursor'];
        $sync([$N(200, ['body' => 'Theirs.'])], $c, $new);
        $r = $sync([$N(300, ['body' => str_repeat('x', 70000)])], $c);
        eq('too_large', $r['rejectedWhy']['n'] ?? null, 'refused');
        $r = $sync([$N(301, ['body' => 'Mine.'])], $r['cursor']);
        eq(['Mine.', 'Theirs.'], $texts($all(), 'body'), 'and tried again past it');
        $sync([$N(302, ['body' => 'Another.'])], $r['cursor']);
        eq(['Another.', 'Theirs.'], $texts($all(), 'body'), 'once');
    });
    t('an older app\'s edit of a kept copy, sent with one of the note itself: all three writings are there', function () use ($account, $N, $new, $texts) {
        [$sync, $all] = $account();
        $c = $sync([$N(100)], 0, $new)['cursor'];
        $sync([$N(200, ['body' => 'Plan A.'])], $c, $new);
        $c = $sync([$N(300, ['body' => 'Plan B.'])], $c)['cursor'];
        $copy = array_values(array_diff_key($all(), ['n' => 1]))[0];
        eq('Plan A.', $copy['payload']['body'], 'the copy');
        $sync([$N(600, ['body' => 'Written later.'])], $c, $new);
        $sync([$N(500, ['body' => 'Plan A. Bring the stove.']), array_replace_recursive($copy, ['updated' => 510, 'payload' => ['body' => 'Plan A? No.']])], $c);
        eq(['Plan A. Bring the stove.', 'Plan A? No.', 'Written later.'], $texts($all(), 'body'));
    });
    t('a day somebody chose is not lost to a tick', function () use ($account, $R, $new) {
        $at = gmmktime(12, 0, 0, 1, 2, 2027) * 1000;
        $week = ['repeat' => ['n' => 1, 'unit' => 'week']];
        foreach ([['2027-03-20', 2, 'chosen'], ['2027-01-09', 1, 'ticked on both']] as [$due, $n, $say]) {
            [$sync, $all] = $account();
            $c = $sync([$R($at, $week)], 0, $new)['cursor'];
            $sync([$R($at + 1000, ['due' => $due] + $week)], $c, $new);
            $sync([$R($at + 2000, ['due' => '2027-01-09', 'ord' => 'W'] + $week)], $c);
            eq($n, count($all()), $say);
            ok(in_array($due, array_column(array_column(array_values($all()), 'payload'), 'due'), true), "$say is there");
        }
    });

    // ---- a partner's records
    /** $owner shares with $mate; answers [sync as the owner, every live row of the owner, put as the mate, pull as the mate]. */
    $pair = function () use ($account, $shareRec, &$user) {
        [$sync, $all, $tok] = $account(); $owner = sprintf('older%d', $user);
        [$mateSync, , $mate] = $account(); $name = sprintf('older%d', $user);
        $sync([$shareRec(['partners' => [$name], 'calendars' => [], 'folders' => ['kf'], 'notefolders' => ['kn']])]);
        $mateSync([$shareRec(['partners' => [$owner], 'calendars' => [], 'folders' => [], 'notefolders' => []])]);
        $rows = fn() => array_diff_key($all(), ['share' => 1]);
        $put = fn(array $rec, array $more = []) => api(['action' => 'shared_put', 'partner' => $owner, 'record' => $rec] + $more, $mate);
        $pull = fn() => array_column(api(['action' => 'shared_pull'], $mate)['body']['records'], null, 'id');
        return [$sync, $rows, $put, $pull];
    };
    t('a partner\'s older app cannot take away a field, nor a version it was not shown', function () use ($pair, $R, $N, $end, $new, $texts) {
        [$sync, $rows, $put, $pull] = $pair();
        $sync([$R(100, $end), $N(100)], 0, $new);
        $held = $pull();   // the partner's phone, and what it goes on showing
        eq(200, $put(['updated' => 200, 'payload' => $R(0, ['text' => 'call Mo now'])['payload']] + $held['x'])['status']);
        eq(['call Mo now', '09:30', $end['endFrom']], [$rows()['x']['payload']['text'], $rows()['x']['payload']['end'] ?? null, $rows()['x']['payload']['endFrom'] ?? null], 'the end is kept');
        $sync([$N(300, ['body' => 'Pack the tent.'])], 1000, $new);
        eq(['ok' => true], $put(array_replace_recursive($held['n'], ['updated' => 400, 'payload' => ['body' => 'Buy tickets.']]))['body'], 'the old answer');
        eq(['Buy tickets.', 'Pack the tent.'], $texts(array_diff_key($rows(), ['x' => 1]), 'body'), 'both notes');
        eq(3, count($pull()), 'the partner sees the kept one too, in the same folder');
        // It goes on typing without pulling: its own writes are no clash.
        foreach (['Buy.', 'Rent a car.'] as $i => $b) { $put(array_replace_recursive($held['n'], ['updated' => 500 + $i, 'payload' => ['body' => $b]])); }
        eq(['Pack the tent.', 'Rent a car.'], $texts(array_diff_key($rows(), ['x' => 1]), 'body'), 'no copy of each');
    });
    t('a note an older app made in a partner\'s folder, which they then wrote in', function () use ($pair, $N, $texts) {
        [$sync, $rows, $put] = $pair();
        $put($N(100, ['body' => '']));
        $put($N(110, ['body' => 'Pack.']));
        eq(1, count($rows()), 'written on, one note');
        $sync([$N(200, ['body' => 'Theirs.'])], 1000, ['merges' => 1]);
        $put($N(300, ['body' => 'Mine.']));
        eq(['Mine.', 'Theirs.'], $texts($rows(), 'body'), 'both');
    });
    t('a delete by a partner\'s older app gives way to what was written since', function () use ($pair, $N) {
        [$sync, $rows, $put, $pull] = $pair();
        $sync([$N(100)]);
        $held = $pull()['n'];
        $sync([$N(200, ['body' => 'Rewritten.'])]);
        $put(['deleted' => true, 'updated' => 300] + $held);
        eq('Rewritten.', $rows()['n']['payload']['body'] ?? null, 'kept');
        $put(['deleted' => true, 'updated' => 900] + $pull()['n']);
        eq([], $rows(), 'and deleted by one who had seen it');
    });
    t('a partner\'s older item window, which sends no `seen`: no copy of what it had pulled, one of what it had not', function () use ($pair, $R, $texts) {
        [$sync, $rows, $put, $pull] = $pair();
        $now = fn() => (int) ceil(microtime(true) * 1000);
        $sync([$R(100)]);
        for ($i = 1; $i <= 3; $i++) {
            $pull();
            $put($R($now() + 1, ['text' => "mate $i"]));
            $sync([$R($now() + 2, ['text' => "owner $i"])], 1000, ['merges' => 1]);
        }
        eq([1, 'owner 3'], [count($rows()), $rows()['x']['payload']['text']], 'turn and turn about');
        $put($R($now() + 3, ['text' => 'soy milk']));
        eq(['owner 3', 'soy milk'], $texts($rows()), 'not pulled: both');
        // Rewritten before a pull, and sent after it: the pull is not what it was written on.
        [$sync, $rows, $put, $pull] = $pair();
        $sync([$R(100)]);
        $pull();
        $queued = $now() + 1;
        usleep(5000);
        $sync([$R($now(), ['text' => 'owner'])], 1000, ['merges' => 1]);
        $pull();
        $pull();
        $put($R($queued, ['text' => 'mate']));
        eq(['mate', 'owner'], $texts($rows()), 'queued before the pull: both');
    });
    t('a version kept beside another is never put where more people see it', function () use ($cli, $pair, $N, $R, $new, $texts) {
        // The copy of a clash lies in the shared folder; the note itself is then put away, written on, and met by an old phone.
        [$sync, $rows, $put, $pull] = $pair();
        $c = $sync([$N(100)], 0, $new)['cursor'];
        $sync([$N(200, ['body' => 'Plan A.'])], $c, $new);
        $sync([$N(300, ['body' => 'Mine.'])], $c);
        eq(2, count($pull()), 'a copy, in the shared folder');
        $sync([$N(400, ['body' => 'Plan A. The private part.', 'folderId' => 'private'])], 1000, $new);
        $sync([$N(500, ['body' => 'Something else.', 'folderId' => 'private'])], $c);
        ok(!str_contains(json_encode($pull()), 'private part'), 'the partner is not shown it');
        ok(in_array('Plan A. The private part.', $texts($rows(), 'body'), true), 'and the owner has it');
        // A record planted by the partner under the name a copy would have.
        foreach ([$R(0)['payload'], ['text' => '', 'folderId' => 'kf'], ['folderId' => 'kf']] as $planted) {
            [$sync, $rows, $put, $pull] = $pair();
            $c = $sync([$R(100, ['folderId' => 'private', 'text' => ''])], 0, $new)['cursor'];
            $prefix = $cli('echo json_encode(keep_prefix("x"));');
            eq(200, $put(['id' => $prefix . '0000000000000000', 'type' => 'reminder', 'updated' => 150, 'payload' => $planted])['status']);
            $sync([$R(200, ['folderId' => 'private', 'text' => 'call the clinic'])], $c + 1, $new);
            $sync([$R(300, ['folderId' => 'private', 'text' => 'buy milk'])], $c);
            ok(!str_contains(json_encode($pull()), 'clinic'), 'nor by a planted record');
            ok(in_array('call the clinic', array_column(array_column($rows(), 'payload'), 'text'), true), 'and the owner has it');
        }
    });
    t('words written in one folder never end in another', function () use ($pair, $N, $R, $end, $new) {
        $has = fn(array $rows, string $text) => array_values(array_unique(array_map(fn($r) => $r['payload']['folderId'], array_filter($rows, fn($r) => str_contains(json_encode($r['payload']), $text)))));
        foreach ([[$R, 'text', 'kf'], [$N, 'body', 'kn']] as [$rec, $k, $shared]) {
            // Put away and written on by an old phone that was offline, while the partner moved it within the folder.
            [$sync, $rows, $put, $pull] = $pair();
            $c = $sync([$rec(100)], 0, $new)['cursor'];
            $id = $rec(0)['id'];
            $put(['updated' => 400, 'payload' => ['sectionId' => 'moved'] + $rec(0)['payload']] + $pull()[$id], ['base' => 100]);
            $sync([$rec(300, ['folderId' => 'private', $k => 'about the results'])], $c);
            eq([false, ['private']], [str_contains(json_encode($pull()), 'results'), $has($rows(), 'results')], "$k: put away");
            // The same after a lost answer: its first words are there, the next ones are private.
            [$sync, $rows, $put, $pull] = $pair();
            $c = $sync([$rec(100)], 0, $new)['cursor'];
            $sync([$rec(200, [$k => 'First.'])], $c);
            $sync([$rec(500, [$k => 'First.', 'sectionId' => 'moved'])], 1000, $new);
            $sync([$rec(300, ['folderId' => 'private', $k => 'First. The results.'])], $c);
            eq([false, ['private']], [str_contains(json_encode($pull()), 'results'), $has($rows(), 'results')], "$k: after a lost answer");
            // The other way round: written in a private one that another device has since moved into the shared folder.
            [$sync, $rows, $put, $pull] = $pair();
            $c = $sync([$rec(100, ['folderId' => 'private'])], 0, $new)['cursor'];
            $sync([$rec(400)], $c, $new);
            $sync([$rec(300, ['folderId' => 'private', $k => 'about the results'])], $c);
            eq([false, ['private']], [str_contains(json_encode($pull()), 'results'), $has($rows(), 'results')], "$k: moved into the shared folder");
        }
        // Nor a field the old phone does not know: the end was set in private.
        [$sync, $rows, $put, $pull] = $pair();
        $c = $sync([$R(100)], 0, $new)['cursor'];
        $sync([$R(200, ['folderId' => 'private'] + $end)], $c, $new);
        $sync([$R(300, ['done' => true])], $c);
        eq([false, ['private']], [str_contains(json_encode($pull()), '09:30'), $has($rows(), '09:30')], 'an end');
    });
    t('a stamp nobody could write after is refused, and holds up nothing', function () use ($pair, $R, $new) {
        [$sync, $rows, $put, $pull] = $pair();
        $sync([$R(100)]);
        foreach ([PHP_INT_MAX, 2 ** 53, 2 ** 52 + 1] as $u) { eq(400, $put($R($u, ['text' => 'mate']), ['base' => 100])['status'], "$u"); }
        $r = $sync([$R(PHP_INT_MAX, ['text' => 'far']), $R(200, ['text' => 'near'], 'y')], 0, $new);
        eq(['bad_updated', 'call Mo', 'near'], [$r['rejectedWhy']['x'] ?? null, $rows()['x']['payload']['text'], $rows()['y']['payload']['text']], 'the rest lands');
        $put($R(2 ** 52 - 1, ['text' => 'mate']), ['base' => 100]);
        $r = $sync([$R(300, ['text' => 'owner'])], 0);
        ok(in_array('owner', array_column(array_column($rows(), 'payload'), 'text'), true), 'and the owner goes on writing');
    });
    t('a partner\'s slow clock deletes what was only moved since', function () use ($pair, $N, $new) {
        [$sync, $rows, $put, $pull] = $pair();
        $sync([$N(100)], 0, $new);
        $held = $pull()['n'];
        $sync([$N(500, ['sectionId' => 'moved'])], 1000, $new);
        $put(['deleted' => true, 'updated' => 300] + $held);
        eq([], $rows());
    });
    t('a partner\'s slow clock does not lose an edit of what they had read', function () use ($pair, $N) {
        [$sync, $rows, $put, $pull] = $pair();
        $sync([$N(1000)]);
        $held = $pull()['n'];
        foreach (['Mine.', 'Mine again.'] as $i => $b) {
            $put(array_replace_recursive($held, ['updated' => 500 + $i, 'payload' => ['body' => $b]]));
            eq([1, $b], [count($rows()), $rows()['n']['payload']['body']], $b);
        }
    });
    t('what the owner deleted or put away is neither shown nor touched', function () use ($pair, $N, $new) {
        [$sync, $rows, $put, $pull] = $pair();
        $sync([$N(100, ['title' => 'Secret', 'body' => 'Secret.', 'later' => 'Secret.'])], 0, $new);
        $sync([$N(200, ['title' => 'Secret', 'body' => 'Secret.', 'later' => 'Secret.'], 'n', ['deleted' => true])], 1000, $new);
        foreach ([[], ['base' => 999999], ['knows' => ['note' => []]], ['knows' => ['note' => []], 'base' => 999999]] as $i => $more) {
            $r = $put(['id' => 'n', 'type' => 'note', 'updated' => 300 + $i, 'payload' => ['folderId' => 'kn']], $more);
            ok(!str_contains($r['raw'] . json_encode($pull()), 'Secret'), 'nothing of a deleted note comes back');
        }
        // The kept version of theirs, moved to a private folder and made something else by the owner.
        [$sync, $rows, $put, $pull] = $pair();
        $sync([$N(100)]);
        $held = $pull()['n'];
        $sync([$N(500, ['body' => 'Theirs.'])], 1000, $new);
        $put(array_replace_recursive($held, ['updated' => 300, 'payload' => ['body' => 'Mine.']]));
        $copy = array_values(array_diff_key($rows(), ['n' => 1]))[0];
        $away = array_replace_recursive($copy, ['updated' => 900, 'payload' => ['folderId' => 'private', 'noteType' => 'daily-log']]);
        $sync([$away], 1000, $new);
        $put(array_replace_recursive($held, ['updated' => 301, 'payload' => ['body' => 'Mine. And more.']]));
        eq($away['payload'], $rows()[$copy['id']]['payload'], 'the private one is as the owner left it');
        eq(false, isset($pull()[$copy['id']]), 'and not shown');
        ok(in_array('Mine. And more.', array_column(array_column($pull(), 'payload'), 'body'), true), 'the partner\'s words are kept in the shared folder');
        // In the shared folder it is brought up where it now lies.
        [$sync, $rows, $put, $pull] = $pair();
        $sync([$N(100)]);
        $held = $pull()['n'];
        $sync([$N(500, ['body' => 'Theirs.'])], 1000, $new);
        $put(array_replace_recursive($held, ['updated' => 300, 'payload' => ['body' => 'Mine.']]));
        $copy = array_values(array_diff_key($rows(), ['n' => 1]))[0];
        $sync([array_replace_recursive($copy, ['updated' => 900, 'payload' => ['sectionId' => 'moved']])], 1000, $new);
        $put(array_replace_recursive($held, ['updated' => 301, 'payload' => ['body' => 'Mine. And more.']]));
        eq([2, 'Mine. And more.', 'moved'], [count($rows()), $rows()[$copy['id']]['payload']['body'], $rows()[$copy['id']]['payload']['sectionId']], 'one copy, where it was put');
    });
    t('an app of today is answered as before, `seen` or not', function () use ($pair, $N, $R, $end) {
        [$sync, $rows, $put, $pull] = $pair();
        $sync([$N(100), $R(100, $end)]);
        $held = $pull()['n'];
        $sync([$N(200, ['body' => 'Theirs.'])]);
        $r = $put(array_replace_recursive($held, ['updated' => 300, 'payload' => ['body' => 'Mine.']]), ['base' => 100])['body'];
        eq([['n'], 'Theirs.', 2], [$r['unseen'], $r['changes'][0]['payload']['body'], count($rows())], 'handed back, nothing written');
        $put($R(300, ['text' => 'no end']), ['base' => 100]);
        eq(false, isset($rows()['x']['payload']['end']), 'and it can clear an end');
    });
    t('nobody may read or write more for it: outside the shared folder is still refused', function () use ($pair, $N) {
        [$sync, $rows, $put, $pull] = $pair();
        $sync([$N(100)]);
        $held = $pull()['n'];
        $sync([$N(200, ['body' => 'Private now.', 'folderId' => 'private'])]);
        eq(403, $put(array_replace_recursive($held, ['updated' => 300, 'payload' => ['body' => 'Mine.']]))['status'], 'moved out of what is shared');
        eq(['Private now.'], array_column(array_column(array_values($rows()), 'payload'), 'body'), 'untouched');
        eq([], $pull(), 'and nothing of it is shown');
        eq(403, $put(array_replace_recursive($held, ['id' => 'z', 'payload' => ['folderId' => 'private']]))['status'], 'nor into another folder');
    });
})();
