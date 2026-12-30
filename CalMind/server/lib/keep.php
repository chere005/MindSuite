<?php
/**
 * What an older app would lose, kept for it here. An app of today merges for itself (core's conflict.ts; `merges` on a
 * sync, `base` on a shared_put) and says which fields it knows (`knows`); one from before that can do neither, and its
 * whole-record write used to replace what it had never seen or did not know.
 *
 *  - keep_fields: a field the writer does not know stays as stored, instead of going with a record rebuilt without it.
 *  - keep_write: a version the writer had not seen when it wrote stands beside the one that replaces it, by core's rules
 *    for two versions whose common start is unknown. Its id is core's too (spec/keep.json holds the two to each other),
 *    so the same clash met by an app and by this server is one copy.
 *
 * What an app had seen is only what it was given: one that pulls while a field stands open, and then writes that field's
 * older text over the newer one it holds, is taken to have read it.
 */

/**
 * What an app that merges and names no fields knows: CalMind 4.11 and MealMind 4.7 and 4.8 (spec/protocol.json fieldsBefore).
 * Never add to it. A field made since is known only to an app that says so.
 */
const KEEP_FIELDS = [
    'folder' => ['name', 'color', 'ord', 'app', 'rideAlong', 'shopping', 'pantry'],
    'section' => ['name', 'folderId', 'ord'],
    'reminder' => ['text', 'due', 'time', 'done', 'repeat', 'folderId', 'sectionId', 'indent', 'ord', 'end', 'endDate', 'endFrom'],
    'event' => ['text', 'date', 'time', 'end', 'endDate', 'repeat', 'calendarId', 'ord'],
    'note' => ['title', 'body', 'date', 'document', 'folderId', 'sectionId', 'ord', 'recipe', 'noteType', 'logCards', 'variants'],
    'calendar' => ['name', 'color', 'ord'],
    'habit' => ['name', 'sectionId', 'ord', 'frequency'],
    'habitsection' => ['name', 'color', 'ord'],
    'tick' => ['habitId', 'date'],
    'pref' => ['lastView', 'hidden', 'hiddenShared', 'hiddenSubs', 'sharedColors', 'defaultSectionId', 'defaultCalendarId', 'folderModes', 'view',
        'theme', 'clock24', 'searchKinds', 'chefDates'],
    'calsub' => ['url', 'name', 'color', 'ord', 'source', 'username', 'password'],
    'meetreq' => ['name', 'email', 'date', 'time', 'status'],
    'meetavail' => ['date', 'off', 'on'],
];
/** The ones an app from before `merges` (CalMind 4.10, MealMind 4.5 and older) has never heard of. */
const KEEP_NEWER = ['reminder' => ['end', 'endDate', 'endFrom']];
/** core's WRITTEN: the fields people write in. */
const KEEP_WRITTEN = [
    'note' => ['title', 'body', 'date', 'document', 'variants', 'logCards'],
    'reminder' => ['text', 'due', 'time', 'repeat', 'end', 'endDate', 'endFrom'],
    'event' => ['text', 'date', 'time', 'end', 'endDate', 'repeat'],
];
const KEEP_OTHER = '(other version)';
/** The longest text compared word by word, in bytes. */
const KEEP_TEXT = 1048576;

// ---------------------------------------------------------------- fields

/** The payload fields the app behind a request knows, by type. */
function keep_known(array $in): array
{
    if (is_array($in['knows'] ?? null)) {
        return array_map(fn($names) => array_filter((array) $names, 'is_string'), $in['knows']);
    }
    $known = KEEP_FIELDS;
    if (($in['merges'] ?? null) === 1 || is_int($in['base'] ?? null)) { return $known; }
    foreach (KEEP_NEWER as $type => $names) { $known[$type] = array_values(array_diff($known[$type], $names)); }
    return $known;
}

/**
 * The fields of the stored record that $c leaves out and its writer does not know: to be stored with it all the same. Only
 * a field that is absent counts, never one sent empty. `share` is not among them: who may see what is exactly what its
 * writer says. Nor is a note's document, which has rules of its own (note_inline_document), nor anything of a deleted
 * record: its writer may be a partner, to whom what was deleted is only said to be gone.
 */
function keep_fields(?array $cur, array $c, array $known): array
{
    $type = (string) ($c['type'] ?? '');
    if (!empty($cur['deleted']) || $type === 'share' || !isset($known[$type]) || ($cur['type'] ?? null) !== $type
        || !is_array($cur['payload'] ?? null) || !is_array($c['payload'] ?? null)) { return []; }
    $kept = [];
    foreach ($cur['payload'] as $k => $v) {
        if ($k !== 'document' && !array_key_exists($k, $c['payload']) && !in_array((string) $k, $known[$type], true)) { $kept[$k] = $v; }
    }
    return $kept;
}

// ---------------------------------------------------------------- versions

/** core's canon: keys sorted; null, missing, {} and [] all nothing. */
function keep_canon(mixed $v): string
{
    if (is_array($v)) {
        if ($v === []) { return ''; }
        if (array_is_list($v)) { return '[' . implode(',', array_map('keep_canon', $v)) . ']'; }
        ksort($v, SORT_STRING);
        $out = [];
        foreach ($v as $k => $one) {
            $c = keep_canon($one);
            if ($c !== '') { $out[] = keep_json((string) $k) . ':' . $c; }
        }
        return $out === [] ? '' : '{' . implode(',', $out) . '}';
    }
    return $v === null ? '' : keep_json($v);
}

/** JSON.stringify's bytes. */
function keep_json(mixed $v): string
{
    return json_encode($v, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_LINE_TERMINATORS | JSON_THROW_ON_ERROR);
}

function keep_same(mixed $a, mixed $b): bool { return keep_canon($a) === keep_canon($b); }

/** core's digest: 32 hex digits of a string, over its UTF-16 units. Read in pieces: a note can be megabytes. */
function keep_digest(string $s): string
{
    $imul = fn(int $a, int $b): int => (((($a >> 16) * $b & 0xffff) << 16) + ($a & 0xffff) * $b) & 0xffffffff;
    $utf16 = mb_convert_encoding($s, 'UTF-16LE', 'UTF-8');
    $out = '';
    foreach ([0, 1] as $seed) {
        $a = 0xdeadbeef ^ $seed; $b = 0x41c6ce57 ^ $seed;
        for ($at = 0, $n = strlen($utf16); $at < $n; $at += 16384) {
            foreach (unpack('v*', substr($utf16, $at, 16384)) as $c) {
                $x = $a ^ $c; $y = $b ^ $c;   // Math.imul, written out: this runs once per letter
                $a = (((($x >> 16) * 2654435761 & 0xffff) << 16) + ($x & 0xffff) * 2654435761) & 0xffffffff;
                $b = (((($y >> 16) * 1597334677 & 0xffff) << 16) + ($y & 0xffff) * 1597334677) & 0xffffffff;
            }
        }
        $a = $imul($a ^ ($a >> 16), 2246822507) ^ $imul($b ^ ($b >> 13), 3266489909);
        $b = $imul($b ^ ($b >> 16), 2246822507) ^ $imul($a ^ ($a >> 13), 3266489909);
        $out .= sprintf('%08x', $a);
    }
    return $out;
}

/** Is all of $some in $all: written on from its end, or with a passage of whole words added somewhere? (core's contains) */
function keep_contains(mixed $all, mixed $some): bool
{
    if (!is_string($all) || !is_string($some)) { return false; }
    if (str_starts_with($all, $some)) { return true; }
    if (strlen($all) > KEEP_TEXT) { return false; }   // too long to take word by word: kept beside it instead
    // JavaScript's \s, which is more than PCRE's.
    $space = '/([\x{9}-\x{d} \x{a0}\x{1680}\x{2000}-\x{200a}\x{2028}\x{2029}\x{202f}\x{205f}\x{3000}\x{feff}]+)/u';
    $whole = preg_split($space, $all, -1, PREG_SPLIT_DELIM_CAPTURE);
    $part = preg_split($space, $some, -1, PREG_SPLIT_DELIM_CAPTURE);
    if ($whole === false || $part === false) { return false; }
    [$n, $m, $head, $tail] = [count($whole), count($part), 0, 0];
    while ($head < $m && $head < $n && $part[$head] === $whole[$head]) { $head++; }
    while ($tail < $m - $head && $tail < $n - $head && $part[$m - 1 - $tail] === $whole[$n - 1 - $tail]) { $tail++; }
    return $head + $tail === $m;
}

/** A payload as compared: a note's document names its text by hash as well as holding it in `body`, so only its attachments count. */
function keep_comparable(string $type, array $payload): array
{
    if ($type === 'note' && is_array($payload['document'] ?? null)) { $payload['document'] = $payload['document']['attachments'] ?? null; }
    return $payload;
}

/** Does $a say everything written in $b? Both comparable payloads of $type. (core's covers) */
function keep_covers(string $type, array $a, array $b): bool
{
    foreach (KEEP_WRITTEN[$type] ?? [] as $k) {
        [$x, $y] = [$a[$k] ?? null, $b[$k] ?? null];
        if (keep_same($x, $y) || (($k === 'body' || $k === 'text') && keep_contains($x, $y)) || ($k === 'logCards' && keep_covers_cards($x, $y))) { continue; }
        return false;
    }
    return true;
}

/** The same of a daily log's days. */
function keep_covers_cards(mixed $all, mixed $some): bool
{
    if (!is_array($all) || !is_array($some)) { return false; }
    foreach ($some as $card) {
        if (!is_array($card)) { return false; }
        $found = false;
        foreach ($all as $one) {
            if (!is_array($one) || ($one['id'] ?? null) !== ($card['id'] ?? null)) { continue; }
            $found = true;
            foreach ($card as $k => $v) {
                if (!keep_same($one[$k] ?? null, $v) && ($k === 'id' || $k === 'date' || !keep_contains($one[$k] ?? null, $v))) { $found = false; break; }
            }
            if ($found) { break; }
        }
        if (!$found) { return false; }
    }
    return true;
}

/** Do two payloads differ in something written? */
function keep_rewritten(string $type, array $a, array $b): bool
{
    foreach (KEEP_WRITTEN[$type] ?? [] as $k) { if (!keep_same($a[$k] ?? null, $b[$k] ?? null)) { return true; } }
    return false;
}

/** Do two payloads lie in the same folder or calendar? That, and nothing else of a record, says who may see it. */
function keep_together(array $a, array $b): bool
{
    return ($a['folderId'] ?? null) === ($b['folderId'] ?? null) && ($a['calendarId'] ?? null) === ($b['calendarId'] ?? null);
}

/** A stamp after all of these. */
function keep_after(int ...$stamps): int { return min(max($stamps), PHP_INT_MAX - 1) + 1; }

/** How the ids of the copies of record $id begin (core's copyPrefix). */
function keep_prefix(string $id): string { return 'c_' . keep_digest($id) . '_'; }

/** The version that lost, as a record of its own right after the one it came from (core's conflictCopy). $as: its payload as compared. */
function keep_copy(array $lost, array $as, int $updated): array
{
    $payload = $lost['payload'];
    $payload['ord'] = (is_string($payload['ord'] ?? null) ? $payload['ord'] : '') . 'V';
    if ($lost['type'] === 'note') {
        $title = trim((string) ($payload['title'] ?? ''));
        $payload['title'] = str_ends_with($title, KEEP_OTHER) ? $title : trim($title . ' ' . KEEP_OTHER);
    }
    return ['id' => keep_prefix((string) $lost['id']) . keep_digest(keep_canon($as)), 'type' => $lost['type'], 'updated' => $updated, 'deleted' => false, 'payload' => $payload];
}

/** The day after $from by a repeat's own step, $k times on (a month's last days are cut short, as core has it). */
function keep_step(string $from, array $repeat, int $k): string
{
    $n = $k * max(1, (int) ($repeat['n'] ?? 1));
    [$y, $m, $d] = array_map('intval', explode('-', $from));
    $unit = $repeat['unit'] ?? 'day';
    if ($unit === 'day' || $unit === 'week') { return gmdate('Y-m-d', gmmktime(0, 0, 0, $m, $d + $n * ($unit === 'week' ? 7 : 1), $y)); }
    $at = $y * 12 + $m - 1 + ($unit === 'year' ? 12 * $n : $n);
    [$y, $m] = [intdiv($at, 12), $at % 12 + 1];
    return sprintf('%04d-%02d-%02d', $y, $m, min($d, (int) gmdate('t', gmmktime(0, 0, 0, $m, 1, $y))));
}

/**
 * Two versions of a repeating reminder that differ in nothing written but the day, and the later day is where ticking the
 * other would have put it by its stamp: ticked, not given another day. A day beyond that was chosen, and is writing.
 */
function keep_ticked(string $type, array $a, array $b, int $aAt, int $bAt): bool
{
    [$x, $y] = [$a['due'] ?? null, $b['due'] ?? null];
    if ($type !== 'reminder' || !is_array($a['repeat'] ?? null) || !is_string($x) || !is_string($y) || $x === $y
        || !preg_match('/^\d{4}-\d\d-\d\d$/', $x) || !preg_match('/^\d{4}-\d\d-\d\d$/', $y)
        || keep_rewritten($type, ['due' => null] + $a, ['due' => null] + $b)) { return false; }
    [$from, $to, $at] = $x < $y ? [$x, $y, $bAt] : [$y, $x, $aAt];
    // The stamp is UTC; the day where it was ticked can be one later.
    $day = max($from, $at < 4_000_000_000_000 ? gmdate('Y-m-d', intdiv($at, 1000) + 86400) : $from);
    for ($k = 1; $k < 4000; $k++) {
        $next = keep_step($from, $a['repeat'], $k);
        if ($next === $to) { return true; }
        if ($next > $day || $next > $to) { return false; }
    }
    return false;
}

/** The device behind a request, as far as it can be told: a short hash of its session. '' for none (a cookie). */
function keep_device(): string
{
    $auth = (string) ($_SERVER['HTTP_AUTHORIZATION'] ?? '');
    return $auth === '' ? '' : substr(hash('sha256', "calmind-device\0" . $auth), 0, 16);
}

/**
 * Store $row after $cur, saying which version its writing dates from: $cur's, when only its place, tick or look changed.
 * $by is the older app it came from ('' for one that merges), so that app's own writing is never taken for another's.
 */
function keep_put(RecordSet $rs, ?array $cur, array $row, string $by): void
{
    $type = (string) $row['type'];
    if ($cur !== null && isset(KEEP_WRITTEN[$type]) && $cur['type'] === $type && empty($cur['deleted']) && empty($row['deleted'])
        && is_array($cur['payload'] ?? null) && is_array($row['payload'] ?? null)
        && (!keep_rewritten($type, $cur['payload'], $row['payload'])
            || keep_ticked($type, $cur['payload'], $row['payload'], (int) $cur['updated'], (int) $row['updated']))) {
        $rs->put($row, keep_words($rs, $cur));
        return;
    }
    $rs->put($row, $by === '' ? null : ['seq' => 0, 'updated' => (int) $row['updated'], 'by' => $by]);
}

/** The version the stored writing dates from: its own, unless something else was said (keep_put). */
function keep_words(RecordSet $rs, array $cur): array
{
    return $rs->words((string) $cur['id']) ?? ['seq' => (int) ($cur['seq'] ?? 0), 'updated' => (int) $cur['updated'], 'by' => ''];
}

/**
 * Write $row, sent by the app $by that cannot merge, over $cur. $words: had it seen what is written there; $all: had it
 * seen that very version. $kept: the fields of $row that keep_fields put there. $behind: its writes come one by one, so
 * an earlier stamp on a version it had seen is only a slow clock.
 */
function keep_write(RecordSet $rs, ?array $cur, array $row, string $by, bool $words, bool $all, callable $text, array $kept = [], bool $behind = false): void
{
    $type = (string) $row['type'];
    if ($cur === null) { keep_put($rs, null, $row, $by); return; }
    $later = $row['updated'] >= (int) $cur['updated'];
    if (rec_same($cur, $row)) {
        if ($row['updated'] > (int) $cur['updated']) { keep_put($rs, $cur, $row, $by); }
        return;
    }
    $said = keep_words($rs, $cur);
    $own = $by !== '' && $said['by'] === $by;
    if (!$words && !$own) {
        keep_unseen($rs, $cur, $row, $by, $text, $kept);
    } elseif ($later) {
        keep_put($rs, $cur, $row, $by);
    } elseif ($behind && ($all || ($own && $said['seq'] === (int) ($cur['seq'] ?? 0)) || ($words && !empty($row['deleted'])))) {
        keep_put($rs, $cur, ['updated' => keep_after((int) $cur['updated'])] + $row, $by);
    } elseif (($words || ($own && ($behind || $row['updated'] > $said['updated']))) && !$all && isset(KEEP_WRITTEN[$type]) && $cur['type'] === $type && empty($cur['deleted']) && empty($row['deleted'])
        && is_array($cur['payload'] ?? null) && is_array($row['payload'] ?? null) && keep_rewritten($type, $cur['payload'], $row['payload'])) {
        // Written on what it had seen, and only moved or ticked since: its words, in the place the other gave them. Never in
        // another folder than it wrote them in, which other people may see: there they are kept beside it.
        if (!keep_together($row['payload'], $cur['payload'])) { keep_unseen($rs, $cur, $row, $by, $text, $kept); return; }
        keep_put($rs, $cur, ['updated' => keep_after((int) $cur['updated']), 'payload' => keep_wording($type, $row['payload'], $cur['payload'])] + $cur, $by);
    }
}

/** $place with everything written in it taken from $words. */
function keep_wording(string $type, array $words, array $place): array
{
    $written = array_flip(KEEP_WRITTEN[$type] ?? []);
    return array_intersect_key($words, $written) + array_diff_key($place, $written);
}

/**
 * $row over a version its app had not seen. The version that loses goes first, so whoever is told of one is told of both.
 * $text gives a note's payload with its text in `body`. The later stamp stands as it does for any write; a delete made
 * without seeing what was written since gives way to it, and writing made without seeing a delete stands. $kept as in
 * keep_write: a field the app did not know is one it had not seen.
 */
function keep_unseen(RecordSet $rs, array $cur, array $row, string $by, callable $text, array $kept): void
{
    $type = (string) $row['type'];
    $mineLater = $row['updated'] >= (int) $cur['updated'];
    $plain = function () use ($rs, $cur, &$row, $by, $mineLater) { if ($mineLater) { keep_put($rs, $cur, $row, $by); } };
    if (!isset(KEEP_WRITTEN[$type]) || $cur['type'] !== $type) { $plain(); return; }
    $top = keep_after($row['updated'], (int) $cur['updated']);
    [$had, $has] = [is_array($cur['payload'] ?? null), is_array($row['payload'] ?? null)];
    $as = fn(array $r): array => keep_comparable($type, $text($r));
    if (!empty($cur['deleted']) || !empty($row['deleted'])) {
        if (!empty($cur['deleted']) && !empty($row['deleted'])) { $plain(); return; }
        if ($had && $has && !keep_rewritten($type, $as($cur), array_diff_key($as($row), $kept))) { $plain(); return; }   // only moved or ticked since
        if (empty($row['deleted'])) {
            if ($has) { keep_put($rs, $cur, ['updated' => $mineLater ? $row['updated'] : $top] + $row, $by); }
        } elseif ($had) {
            keep_put($rs, $cur, ['updated' => $top] + $cur, '');
        } else {
            $plain();
        }
        return;
    }
    if (!$had || !$has) { $plain(); return; }
    // A field kept from a version in another folder stays there, with that version.
    if (!keep_together($row['payload'], $cur['payload'])) { $row['payload'] = array_diff_key($row['payload'], $kept); }
    [$there, $mine] = [$as($cur), $as($row)];
    if (keep_ticked($type, $there, $mine, (int) $cur['updated'], (int) $row['updated'])) { $plain(); return; }
    [$won, $lost, $lostRow, $lostBy] = $mineLater ? [$mine, $there, $cur, ''] : [$there, $mine, $row, $by];
    if (keep_covers($type, $won, $lost)) { $plain(); return; }
    $copy = keep_copy($lostRow, $lost, $top);
    if ($rs->get($copy['id']) === null) {   // else kept before: written on since, or deleted there
        // A copy that holds the start of this one is brought up to it instead of joined by another: only in the folder
        // this one lay in, so nobody is shown it who was not shown it there.
        $from = keep_prefix((string) $lostRow['id']);
        $was = null;
        foreach ($rs->all($type) as $r) {
            if (str_starts_with((string) $r['id'], $from) && empty($r['deleted']) && is_array($r['payload'] ?? null) && keep_together($r['payload'], $lost)
                && keep_covers($type, ['title' => $copy['payload']['title'] ?? null] + $lost, $as($r))) {
                $was = $r;
                $copy = ['updated' => max($top, keep_after((int) $r['updated'])), 'payload' => keep_wording($type, $copy['payload'], $r['payload'])] + $r;
                break;
            }
        }
        // Brought up, it is nobody's own: the app's edit of the copy may be the next one in this very batch.
        keep_put($rs, $was, $copy, $was === null ? $lostBy : '');
    }
    $plain();
}

/** keep_unseen's $text for $owner's store. A text that is missing here, or too long to compare, is named by its parts. */
function keep_text(array $cfg, string $owner, string $space): callable
{
    return function (array $r) use ($cfg, $owner, $space): array {
        $payload = $r['payload'];
        $document = $space === '' && $r['type'] === 'note' ? note_document_canonical($payload['document'] ?? null) : null;
        if ($document === null) { return $payload; }
        $named = ['body' => "\0" . json_encode($document['text']['parts'])] + $payload;
        if ($document['text']['bytes'] > KEEP_TEXT) { return $named; }
        $body = '';
        foreach (note_content_parts($document['text'], NOTE_DOCUMENT_BYTES) ?? [] as [$hash, $size]) {
            $part = note_part_read($cfg, $owner, $hash, $size);
            if ($part === null) { return $named; }
            $body .= base64_decode($part, true);
        }
        return ['body' => $body] + $payload;
    };
}

// ---------------------------------------------------------------- what an older app was given

/**
 * Two things an older app cannot say, by device, for each account (older-<user>.json, encrypted as every store):
 *  - how far a partner's store went at its last pulls, and when each was first answered. The record it sends back holds
 *    `seen`, the stamp shared_pull put on it, when the app only changed that record; its item window builds a new one, and
 *    then this answers, by the last pull before the edit's own stamp: an edit can wait, unsent, while the app pulls again.
 *  - the cursor of a sync that refused a record another device had rewritten. The reply moves the app's cursor on all the
 *    same, so without this its next try would pass for one that had seen that version.
 * Not kept for an app that merges. A lost file only means one copy too many.
 */
function keep_older_file(array $cfg, string $user): string { return $cfg['data_dir'] . '/older-' . $user . '.json'; }
const KEEP_OLDER_MAX = 400;
const KEEP_PULLS = 8;

/** $what: 'pull' (id: the partner) or 'sync' (id: the record). */
function keep_older_key(string $what, string $space, string $id): string
{
    return hash('sha256', implode("\0", [keep_device(), $what, $space, $id]));
}

/** key => the pulls, each [how far, when], or the cursor, for every device of the account. */
function keep_older(array $cfg, string $user): array { return store_read_rebuildable($cfg, keep_older_file($cfg, $user)); }

/** Set some of them; null forgets one. */
function keep_older_set(array $cfg, string $user, array $set): void
{
    with_lock($cfg, 'older-' . $user, function () use ($cfg, $user, $set) {
        if (!account_exists($cfg, $user)) { return; }   // deleted meanwhile, this file with it
        $was = $now = keep_older($cfg, $user);
        foreach ($set as $key => $n) {
            unset($now[$key]);
            if ($n !== null) { $now[$key] = $n; }
        }
        if ($now !== $was) { store_write($cfg, keep_older_file($cfg, $user), array_slice($now, -KEEP_OLDER_MAX, null, true)); }
    });
}

/** This device was just given $partner's store as it stands at $head. */
function keep_pulled(array $cfg, string $me, string $space, string $partner, int $head): void
{
    $key = keep_older_key('pull', $space, $partner);
    $pulls = keep_older($cfg, $me)[$key] ?? [];
    if (($pulls[count($pulls) - 1][0] ?? null) === $head) { return; }
    keep_older_set($cfg, $me, [$key => array_slice([...$pulls, [$head, (int) (microtime(true) * 1000)]], -KEEP_PULLS)]);
}

/** How far this device had read $partner's store at $updated; null: not known. */
function keep_read(array $cfg, string $me, string $space, string $partner, int $updated): ?int
{
    $head = null;
    foreach (keep_older($cfg, $me)[keep_older_key('pull', $space, $partner)] ?? [] as [$n, $at]) { if ($at <= $updated) { $head = $n; } }
    return $head;
}
