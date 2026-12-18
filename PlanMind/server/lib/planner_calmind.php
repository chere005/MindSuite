<?php
declare(strict_types=1);
namespace PlanMind;

/*
 * CONSUMER ONLY (AGENTS.md): PlanMind reads CalMind's data and never writes, moves, re-encrypts or reshapes it; its own ticks and
 * deletes live in its marks file. Pinned by server/tools/cases/calmind-readonly.php, calmind-parity.php and calmind-contract.php.
 */

/**
 * CalMind's events on the Day schedule (the owner, 2026-11-09: "pull events from CalMind onto our daily planner") and the reminders on
 * CalMind's calendar as that day's to-dos (the owner, 2026-12-14). READ-ONLY: nothing
 * here writes to CalMind, and nothing of CalMind is copied into the planner store. CalMind runs on this same host as the same web
 * user, so its store is read where it lies: `records-<user>.json` in its data dir, an `ENC1:` file (AES-256-CBC, the IV first,
 * the key the SHA-256 of the trimmed `.datakey`), exactly CalMind's server/lib/store.php. The accounts are the same names (the two
 * people's ids from the config, people.php). What the planner shows:
 * - the viewer's own events, every calendar;
 * - the other person's events only in the calendars they share with the viewer in CalMind (a mutual partnership, their
 *   per-partner selection or else the flat list: CalMind's share_of / share_sel / share_in_scope), so the planner never shows
 *   more of someone's calendar than CalMind itself would.
 * Timed events are placed on the hour grid. An all-day event (no valid `time`) has no place there; it goes in `allDay`, a separate list of
 * whole days for the compact strip above the grid (#171, the owner, 2026-11-09): planner day D is D 7a to D+1 7a, so an all-day event dated
 * D belongs to planner day D (its small hours, 0 to 7a, are the night of D-1 on the grid only for timed events), and one with a later
 * `endDate` appears on every day from D to the end date inclusive (CalMind's own multi-day rule), at most CALMIND_ALLDAY_SPAN_MAX days.
 * A repeat is expanded like CalMind's core
 * repeats.ts (month and year steps clamp the day). Times are wall-clock in the site's zone, as CalMind stores them; a planner
 * day runs 7a to 7a, so an event at 1a is on the night of the date before, and an event that runs past a planner day's end is
 * cut into one piece per planner day.
 * A store that exists and will not decrypt throws (the request fails; the page keeps what it has), never "no events".
 */

const CALMIND_REPEAT_MAX = 400;
const CALMIND_TEXT_MAX = 500;
/** The household's ticks and deletes of CalMind reminders, in its own data directory: CalMind never learns of them. */
const CALMIND_MARKS_FILE = 'calmind-reminders.json';
/** The most marks kept; the oldest go first. */
const CALMIND_MARKS_MAX = 4000;
/** The zone CalMind's server dates are in (its app_clock), for a caller that does not pass the site's today. */
const CALMIND_TIMEZONE = 'America/Chicago';
/** The widest window one request may ask for, in days. */
const CALMIND_RANGE_MAX = 62;
/** The most days one all-day occurrence covers (a typo for an end date must not flood the strip). */
const CALMIND_ALLDAY_SPAN_MAX = 60;

/** CalMind's data dir for this instance: production's, or the test instance's (test.seancheren.com, dev the same). */
function calmind_dir(string $instance): string {
    $env = getenv('PLANMIND_CALMIND_DIR');
    if (is_string($env) && $env !== '') { return $env; }
    return match ($instance) { '' => '/home/protected/calmind-prod/data', '-dev' => '/home/protected/calmind-dev/data', default => '/home/protected/calmind/data' };
}

/** Optional protected operator configuration for the one calendar drawn in Both. */
function calmind_both_calendar(string $planDir): ?array {
    if (pm_is_solo()) { return null; } // the household's Both calendar is not a solo planner's
    $raw = @file_get_contents($planDir . '/calmind-both-calendar.json', false, null, 0, 1024);
    $config = is_string($raw) ? json_decode($raw, true) : null;
    if (!is_array($config) || !in_array($config['owner'] ?? null, pm_person_lists(), true)) { return null; }
    $id = $config['calendarId'] ?? null;
    return is_string($id) && preg_match('/^[A-Za-z0-9_-]{1,64}$/D', $id) ? $config : null;
}

/** One account's CalMind records (keyed by id). No file is no records; a file that will not read throws. */
function calmind_records(string $dir, string $user): array {
    if (!in_array($user, pm_person_lists(), true)) { throw new \RuntimeException('calmind: not a person'); }
    $file = $dir . '/records-' . $user . '.json';
    if (!is_file($file)) { return []; }
    $raw = @file_get_contents($file);
    if ($raw === false) { throw new \RuntimeException('calmind: store unreadable'); }
    if (str_starts_with($raw, 'ENC1:')) {
        $key = trim((string)@file_get_contents($dir . '/.datakey'));
        if ($key === '') { throw new \RuntimeException('calmind: data key missing'); }
        $bin = base64_decode(substr($raw, 5), true);
        if ($bin === false || strlen($bin) <= 16) { throw new \RuntimeException('calmind: store truncated'); }
        $raw = openssl_decrypt(substr($bin, 16), 'aes-256-cbc', hash('sha256', $key, true), OPENSSL_RAW_DATA, substr($bin, 0, 16));
        if ($raw === false) { throw new \RuntimeException('calmind: store will not decrypt'); }
    }
    $db = json_decode($raw, true);
    if (!is_array($db)) { throw new \RuntimeException('calmind: store is not JSON'); }
    return is_array($db['recs'] ?? null) ? $db['recs'] : [];
}

/** CalMind's share record of `$recs`: whom its owner names as partners, and which calendar ids `$viewer` may see. */
function calmind_share(array $recs, string $viewer): array {
    $rec = $recs['share'] ?? null;
    $p = is_array($rec) && empty($rec['deleted']) && is_array($rec['payload'] ?? null) ? $rec['payload'] : [];
    $names = fn(mixed $v) => array_values(array_filter(is_array($v) ? $v : [], 'is_string'));
    $sel = is_array($p['sel'] ?? null) && is_array($p['sel'][$viewer] ?? null) ? $p['sel'][$viewer] : null;
    $pick = fn(string $key) => $names($sel !== null ? ($sel[$key] ?? null) : ($p[$key] ?? null));
    return ['partners' => $names($p['partners'] ?? null), 'calendars' => $pick('calendars'), 'folders' => $pick('folders')];
}

/** The occurrence `i` steps after `start` (CalMind repeats.ts repeatStep: month and year steps keep the day, clamped). */
function calmind_repeat_step(string $start, int $n, string $unit, int $i): string {
    [$y, $m, $d] = array_map('intval', explode('-', $start));
    $k = $n * $i;
    $fmt = fn(int $yy, int $mm, int $dd) => (new \DateTimeImmutable('@' . gmmktime(0, 0, 0, $mm, $dd, $yy)))->format('Y-m-d');
    if ($unit === 'day') { return $fmt($y, $m, $d + $k); }
    if ($unit === 'week') { return $fmt($y, $m, $d + $k * 7); }
    $first = gmmktime(0, 0, 0, $unit === 'month' ? $m + $k : $m, 1, $unit === 'year' ? $y + $k : $y);
    $fy = (int)gmdate('Y', $first); $fm = (int)gmdate('n', $first);
    return $fmt($fy, $fm, min($d, (int)gmdate('t', $first)));
}

/** Every occurrence starting in [from, to]; a rule that does not advance (or is malformed) is a one-off, as in CalMind. */
function calmind_repeat_dates(string $start, mixed $repeat, string $from, string $to): array {
    if ($to < $from) { return []; }
    $n = is_array($repeat) && is_int($repeat['n'] ?? null) ? $repeat['n'] : 0;
    $unit = is_array($repeat) && is_string($repeat['unit'] ?? null) ? $repeat['unit'] : '';
    if ($n < 1 || !in_array($unit, ['day', 'week', 'month', 'year'], true)) { return $start >= $from && $start <= $to ? [$start] : []; }
    // CalMind repeats.ts: `until` ends the series (inclusive), never before its first occurrence.
    $until = is_string($repeat['until'] ?? null) && valid_date($repeat['until']) ? $repeat['until'] : null;
    if ($until !== null && $until < $to) { $to = $until > $start ? $until : $start; }
    if ($to < $from) { return []; }
    $out = [];
    // CalMind repeats.ts firstIdx: skip the steps that end before the window (an estimate one low, never high), so the
    // cap bounds this window's walk, not the series' life — a daily event did not stop 400 days after it began.
    $i0 = 0;
    if ($from > $start) {
        if ($unit === 'day' || $unit === 'week') {
            $i0 = intdiv(calmind_days($start, $from), $n * ($unit === 'week' ? 7 : 1));
        } else {
            [$y1, $m1] = array_map('intval', explode('-', $start));
            [$y2, $m2] = array_map('intval', explode('-', $from));
            $i0 = intdiv(($y2 - $y1) * 12 + ($m2 - $m1), $n * ($unit === 'year' ? 12 : 1));
        }
        $i0 = max(0, $i0 - 1);
    }
    for ($i = $i0; $i < $i0 + CALMIND_REPEAT_MAX; $i++) {
        $d = calmind_repeat_step($start, $n, $unit, $i);
        if ($d > $to) { break; }
        if ($d >= $from) { $out[] = $d; }
    }
    return $out;
}

/**
 * CalMind day.ts eventSeries: a repeating event whose end date is at least one step away would overlap its own next
 * occurrence; that end date is read as the series' `until` and each occurrence as one day. Returns [endDate, repeat].
 */
function calmind_event_series(array $p, string $date): array {
    $endDate = $p['endDate'] ?? null;
    $repeat = $p['repeat'] ?? null;
    if (!is_string($endDate) || !valid_date($endDate) || $endDate <= $date || !is_array($repeat)) { return [$endDate, $repeat]; }
    $n = is_int($repeat['n'] ?? null) ? $repeat['n'] : 0;
    $per = ['day' => 1, 'week' => 7, 'month' => 28, 'year' => 365][$repeat['unit'] ?? ''] ?? 0;
    if ($n < 1 || $per === 0 || calmind_days($date, $endDate) < $n * $per) { return [$endDate, $repeat]; }
    $u = is_string($repeat['until'] ?? null) && valid_date($repeat['until']) && $repeat['until'] < $endDate ? $repeat['until'] : $endDate;
    return [null, ['until' => $u] + $repeat];
}

function calmind_days(string $a, string $b): int { return (int)round((strtotime($b . ' 00:00:00 UTC') - strtotime($a . ' 00:00:00 UTC')) / 86400); }
function calmind_add(string $date, int $days): string { return gmdate('Y-m-d', strtotime($date . ' 00:00:00 UTC') + $days * 86400); }
function calmind_minutes(mixed $hhmm): ?int {
    return is_string($hhmm) && preg_match('/^([01]\d|2[0-3]):([0-5]\d)$/D', $hhmm, $m) ? (int)$m[1] * 60 + (int)$m[2] : null;
}

/** The #rrggbb color of each calendar record by id ('' when it has none or an unusable one). */
function calmind_colors(array $recs): array {
    $colors = [];
    foreach ($recs as $id => $r) {
        if (is_array($r) && ($r['type'] ?? '') === 'calendar' && empty($r['deleted'])) {
            $c = $r['payload']['color'] ?? '';
            $colors[(string)$id] = is_string($c) && preg_match('/^#[0-9a-fA-F]{6}$/D', $c) ? strtolower($c) : '';
        }
    }
    return $colors;
}

/**
 * The all-day days of `$owner`'s events on the planner days `from` to `to`: one per event occurrence and day it covers (see the header
 * for which planner day a date belongs to), `calendars` limiting them as in calmind_pieces. Sorted by date, then words.
 *
 * @return list<array{id: string, owner: string, date: string, text: string, color: string, both?: true}>
 */
function calmind_allday_pieces(array $recs, string $owner, ?array $calendars, string $from, string $to, ?array $bothCalendar = null): array {
    $colors = calmind_colors($recs);
    $allowed = $calendars === null ? null : array_flip($calendars);
    $out = [];
    foreach ($recs as $id => $r) {
        if (!is_array($r) || ($r['type'] ?? '') !== 'event' || !empty($r['deleted']) || !is_array($r['payload'] ?? null)) { continue; }
        $p = $r['payload'];
        $date = $p['date'] ?? null;
        if (!is_string($date) || !valid_date($date) || calmind_minutes($p['time'] ?? null) !== null) { continue; }
        [$p['endDate'], $p['repeat']] = calmind_event_series($p, $date);
        $cal = is_string($p['calendarId'] ?? null) ? $p['calendarId'] : '';
        if ($allowed !== null && !isset($allowed[$cal])) { continue; }
        $both = $owner === ($bothCalendar['owner'] ?? null) && $cal === ($bothCalendar['calendarId'] ?? null);
        // CalMind: a later endDate makes the event run through that day, inclusive; anything else is the one day.
        $span = is_string($p['endDate'] ?? null) && valid_date($p['endDate']) && $p['endDate'] > $date ? min(calmind_days($date, $p['endDate']), CALMIND_ALLDAY_SPAN_MAX - 1) : 0;
        $text = trim(is_string($p['text'] ?? null) ? $p['text'] : '');
        $text = mb_substr($text === '' ? 'Event' : $text, 0, CALMIND_TEXT_MAX, 'UTF-8');
        foreach (calmind_repeat_dates($date, $p['repeat'] ?? null, calmind_add($from, -$span), $to) as $on) {
            for ($k = 0; $k <= $span; $k++) {
                $day = calmind_add($on, $k);
                if ($day < $from || $day > $to) { continue; }
                $out[] = ['id' => "$owner:$id:$on:$day", 'owner' => $owner, 'date' => $day, 'text' => $text, 'color' => $colors[$cal] ?? ''] + ($both ? ['both' => true] : []);
            }
        }
    }
    usort($out, fn($x, $y) => [$x['date'], $x['text'], $x['id']] <=> [$y['date'], $y['text'], $y['id']]);
    return $out;
}

/**
 * The pieces of `$owner`'s events on the planner days `from` to `to`, as the client draws them: one piece per event occurrence and
 * planner day, `start` in planner minutes (420 is 7a, 1860 is 7a the next morning), `length` in minutes. `$calendars` limits them
 * to those calendar ids (null: every calendar).
 *
 * @return list<array{id: string, owner: string, date: string, start: int, length: int, text: string, color: string, both?: true}>
 */
function calmind_pieces(array $recs, string $owner, ?array $calendars, string $from, string $to, ?array $bothCalendar = null): array {
    $colors = calmind_colors($recs);
    $allowed = $calendars === null ? null : array_flip($calendars);
    $dayStart = LIMITS['eventStartMin'];
    $out = [];
    foreach ($recs as $id => $r) {
        if (!is_array($r) || ($r['type'] ?? '') !== 'event' || !empty($r['deleted']) || !is_array($r['payload'] ?? null)) { continue; }
        $p = $r['payload'];
        $date = $p['date'] ?? null;
        $time = calmind_minutes($p['time'] ?? null);
        if (!is_string($date) || !valid_date($date) || $time === null) { continue; }
        [$p['endDate'], $p['repeat']] = calmind_event_series($p, $date);
        $cal = is_string($p['calendarId'] ?? null) ? $p['calendarId'] : '';
        if ($allowed !== null && !isset($allowed[$cal])) { continue; }
        $both = $owner === ($bothCalendar['owner'] ?? null) && $cal === ($bothCalendar['calendarId'] ?? null);
        // The span from the occurrence's midnight: an end at or before the start is in the small hours after it, unless an end date says when.
        $endDays = is_string($p['endDate'] ?? null) && valid_date($p['endDate']) && $p['endDate'] > $date ? calmind_days($date, $p['endDate']) : 0;
        $endTime = calmind_minutes($p['end'] ?? null);
        $end = $endTime === null ? $time + 60 : $endDays * 1440 + $endTime;
        if ($endTime !== null && $endDays === 0 && $end <= $time) { $end += 1440; }
        if ($end <= $time) { $end = $time + 60; }
        $text = trim(is_string($p['text'] ?? null) ? $p['text'] : '');
        $text = mb_substr($text === '' ? 'Event' : $text, 0, CALMIND_TEXT_MAX, 'UTF-8');
        $spanDays = intdiv($end, 1440) + 1;
        foreach (calmind_repeat_dates($date, $p['repeat'] ?? null, calmind_add($from, -$spanDays), calmind_add($to, 1)) as $on) {
            // Planner day P covers [P 7a, P+1 7a): minutes measured from this occurrence's midnight, k days later.
            for ($k = -1; $k <= $spanDays; $k++) {
                $planDay = calmind_add($on, $k);
                if ($planDay < $from || $planDay > $to) { continue; }
                $winFrom = $k * 1440 + $dayStart; $winTo = $winFrom + 1440;
                $a = max($time, $winFrom); $b = min($end, $winTo);
                if ($b <= $a) { continue; }
                $out[] = ['id' => "$owner:$id:$on:$planDay", 'owner' => $owner, 'date' => $planDay, 'start' => $a - $k * 1440, 'length' => $b - $a,
                    'text' => $text, 'color' => $colors[$cal] ?? ''] + ($both ? ['both' => true] : []);
            }
        }
    }
    usort($out, fn($x, $y) => [$x['date'], $x['start'], $x['id']] <=> [$y['date'], $y['start'], $y['id']]);
    return $out;
}

/** CalMind's calendar preference: which reminder folders reach the calendar ('all', 'dated' or 'none', by folder id). */
function calmind_folder_modes(array $recs): array {
    $rec = $recs['prefs_calendar'] ?? null;
    $modes = is_array($rec) && empty($rec['deleted']) ? ($rec['payload']['folderModes'] ?? null) : null;
    return is_array($modes) ? $modes : [];
}

/**
 * The reminders of `$owner` on CalMind's calendar for the days `from` to `to`, one row per reminder and day, by CalMind's rule
 * (core day.ts dayItems): a dated reminder on each day it falls on, except that an OPEN one is on no day before `today`: a late one
 * is MOVED onto `today` (carry-over is a move, the owner 2026-12-18), its due date and past occurrences list nothing; an undated open
 * one of a folder that rides (`all`) on `today`; a folder switched to `none` nowhere. `$folders` limits them to those folder ids
 * (null: every folder); `$modes` is the VIEWER's preference, as CalMind draws a partner's rows with it too. A done one stays on its
 * own day only.
 * `$marks` are the planner's own ticks and deletes by id (owner:record:occurrence date), laid over CalMind's state.
 *
 * @return list<array{id: string, owner: string, date: string, text: string, done: bool, time?: int, from?: string}>
 */
function calmind_reminder_pieces(array $recs, string $owner, ?array $folders, array $modes, array $marks, string $from, string $to, string $today): array {
    $rides = [];
    foreach ($recs as $id => $r) {
        if (is_array($r) && ($r['type'] ?? '') === 'folder' && empty($r['deleted']) && ($r['payload']['app'] ?? 'reminders') === 'reminders') {
            $rides[(string)$id] = !empty($r['payload']['rideAlong']);
        }
    }
    $allowed = $folders === null ? null : array_flip($folders);
    $out = [];
    foreach ($recs as $id => $r) {
        if (!is_array($r) || ($r['type'] ?? '') !== 'reminder' || !empty($r['deleted']) || !is_array($r['payload'] ?? null)) { continue; }
        $p = $r['payload'];
        $folder = is_string($p['folderId'] ?? null) ? $p['folderId'] : '';
        if ($allowed !== null && !isset($allowed[$folder])) { continue; }
        // As CalMind's dayItems: a mode applies only to a live reminders folder; any other folder id is 'dated'.
        $mode = array_key_exists($folder, $rides) ? ($modes[$folder] ?? ($rides[$folder] ? 'all' : 'dated')) : 'dated';
        if ($mode === 'none') { continue; }
        $due = $p['due'] ?? null;
        if ($due === '') { $due = null; }
        if ($due !== null && (!is_string($due) || !valid_date($due))) { continue; }
        if ($due === null && $mode !== 'all') { continue; }
        $text = trim(is_string($p['text'] ?? null) ? $p['text'] : '');
        $text = mb_substr($text === '' ? 'Reminder' : $text, 0, CALMIND_TEXT_MAX, 'UTF-8');
        $time = calmind_minutes($p['time'] ?? null);
        $calDone = !empty($p['done']);
        $order = [(string)($p['time'] ?? ''), is_string($p['ord'] ?? null) ? $p['ord'] : '', (string)$id];
        $add = function (string $key, ?string $own, string $day, bool $done) use (&$out, $owner, $text, $time, $order, $due, $from, $to): void {
            if ($day < $from || $day > $to) { return; }
            $out[] = [[$day, $due ?? '', ...$order], ['id' => $key, 'owner' => $owner, 'date' => $day, 'text' => $text, 'done' => $done]
                + ($time === null ? [] : ['time' => $time]) + ($own !== null && $own < $day ? ['from' => $own] : [])];
        };
        $days = $due === null ? [] : calmind_repeat_dates($due, $p['repeat'] ?? null, $from, $to);
        // The occurrence that can be late: the stored due date itself, inside the window or not.
        if ($due !== null && !in_array($due, $days, true)) { $days[] = $due; }
        $onToday = in_array($today, $days, true);
        // Its stored due occurrence is late and open: CalMind paints the row on today overdue, labelled with that due date, also
        // when today is itself an occurrence (core reminderOnDay: overdue, not late) — so that row says `from` too.
        $dueMark = $due !== null && is_array($marks["$owner:$id:$due"] ?? null) ? $marks["$owner:$id:$due"] : [];
        $dueLate = $due !== null && $due < $today && empty($dueMark['hidden'])
            && !(is_bool($dueMark['done'] ?? null) ? $dueMark['done'] : $calDone);
        foreach ($due === null ? [null] : $days as $day) {
            $key = "$owner:$id:" . ($day ?? '');
            $mark = is_array($marks[$key] ?? null) ? $marks[$key] : [];
            if (!empty($mark['hidden'])) { continue; }
            $done = is_bool($mark['done'] ?? null) ? $mark['done'] : $calDone;
            // CalMind's I3: an open one is on no day before today (moved, below, when it is the late due one).
            if ($day !== null && ($done || $day >= $today)) { $add($key, !$done && $day === $today && $dueLate ? $due : null, $day, $done); }
            // A tick made on a later day (today's late or riding row) shows as done there as well.
            $on = $done && is_string($mark['on'] ?? null) && valid_date($mark['on']) ? $mark['on'] : null;
            if ($on !== null && $on !== $day) { $add($key, $day, $on, true); }
            elseif (!$done && ($day === null || ($day === $due && $due < $today && !$onToday))) { $add($key, $day, $today, false); }
        }
    }
    usort($out, fn($x, $y) => $x[0] <=> $y[0]);
    return array_column($out, 1);
}

/** The household's marks. No file is no marks; a file that will not read throws, so a deleted reminder cannot silently come back. */
function calmind_marks(string $dir): array {
    $file = $dir . '/' . CALMIND_MARKS_FILE;
    if (!is_file($file)) { return []; }
    $raw = @file_get_contents($file);
    $marks = is_string($raw) ? json_decode($raw, true) : null;
    if (!is_array($marks)) { throw new \RuntimeException('calmind: marks unreadable'); }
    return $marks;
}

/**
 * The markCalmind action: the household ticks, unticks or deletes a CalMind reminder in the planner only. CalMind's store is not
 * written. A reminder deleted in CalMind is gone here too, mark or no mark.
 *
 * @return array{id: string, mark: 'done'|'open'|'hidden'}
 */
function op_mark_calmind(array $input, string $user, string $dir): array {
    if (!in_array($user, pm_person_lists(), true)) { throw new RequestError('Access denied.', 403, 'forbidden'); }
    $id = $input['id'] ?? null; $mark = $input['mark'] ?? null; $date = $input['date'] ?? null;
    $parts = is_string($id) && preg_match('/^([a-z][a-z0-9_-]{0,31}):[^:\x00-\x20]{1,128}:(?:\d{4}-\d\d-\d\d)?$/D', $id, $m) ? $m : null;
    if ($parts === null || !in_array($parts[1], pm_person_lists(), true) || !in_array($mark, ['done', 'open', 'hidden'], true) || !is_string($date) || !valid_date($date)) {
        throw new RequestError('Invalid request.', 400, 'invalid');
    }
    if (!is_dir($dir) && !@mkdir($dir, 0700, true) && !is_dir($dir)) { throw new \RuntimeException('Cannot create the planner storage.'); }
    $file = $dir . '/' . CALMIND_MARKS_FILE;
    \MindSuite\Files\with_file_lock($file . '.lock', function () use ($dir, $file, $id, $mark, $date): void {
        $marks = calmind_marks($dir);
        unset($marks[$id]);
        $marks[$id] = match ($mark) { 'done' => ['done' => true, 'on' => $date], 'open' => ['done' => false], 'hidden' => ['hidden' => true] };
        \MindSuite\Files\atomic_write($file, json_encode(array_slice($marks, -CALMIND_MARKS_MAX, null, true), JSON_THROW_ON_ERROR));
    });
    return ['id' => $id, 'mark' => $mark];
}

/**
 * What the CalMind reply for `$viewer` on [from, to] depends on, as one opaque tag, read without decrypting anything: each person's
 * CalMind store as it lies (inode, size and mtime: CalMind writes by rename, so every commit is a new inode) and its clear sequence
 * sidecar (`records-<user>.json.seq`, CalMind's records.php rs_seq_note: the exact head), the household's marks file, the Both
 * calendar config, the planner day, this file, and the request itself. The client sends back the tag it holds and is answered
 * `unchanged` when nothing moved, so the Day view can ask every poll (12 s) and decrypt only when CalMind actually changed.
 */
function calmind_tag(string $dir, string $viewer, mixed $from, mixed $to, string $marksDir, string $planDir, string $today): string {
    if (!in_array($viewer, pm_person_lists(), true)) { throw new RequestError('Access denied.', 403, 'forbidden'); }
    $stat = static function (string $file): array {
        clearstatcache(true, $file);
        $st = @stat($file);
        return $st === false ? [] : [$st['ino'], $st['size'], $st['mtime']];
    };
    $parts = [__FILE__ => $stat(__FILE__), 'req' => [$viewer, $from, $to, $today]];
    foreach (pm_person_lists() as $person) {
        $file = $dir . '/records-' . $person . '.json';
        $seq = @file_get_contents($file . '.seq', false, null, 0, 32);
        $parts[$person] = [$stat($file), is_string($seq) ? $seq : null];
    }
    $parts['marks'] = $stat($marksDir . '/' . CALMIND_MARKS_FILE);
    $parts['both'] = $stat($planDir . '/calmind-both-calendar.json');
    return substr(hash('sha256', json_encode($parts, JSON_THROW_ON_ERROR)), 0, 32);
}

/**
 * GET ?calmind=1&from=&to=: the CalMind pieces `$viewer` may see on those planner days (at most CALMIND_RANGE_MAX of them). The
 * viewer's own calendars whole; the other person's only what they share with the viewer, while both name each other as partners.
 */
function calmind_events(string $dir, string $viewer, mixed $from, mixed $to, ?array $bothCalendar = null, array $marks = [], ?string $today = null): array {
    if (!in_array($viewer, pm_person_lists(), true)) { throw new RequestError('Access denied.', 403, 'forbidden'); }
    if (!is_string($from) || !is_string($to) || !valid_date($from) || !valid_date($to) || $to < $from || calmind_days($from, $to) >= CALMIND_RANGE_MAX) {
        throw new RequestError('Invalid date range.', 400, 'invalid');
    }
    $mine = calmind_records($dir, $viewer);
    $events = calmind_pieces($mine, $viewer, null, $from, $to, $bothCalendar);
    $allDay = calmind_allday_pieces($mine, $viewer, null, $from, $to, $bothCalendar);
    // CalMind's server clock is America/Chicago (its app_clock); UTC would turn the day over at 6 or 7 pm there.
    $today ??= today_in(CALMIND_TIMEZONE);
    $modes = calmind_folder_modes($mine);
    $reminders = calmind_reminder_pieces($mine, $viewer, null, $modes, $marks, $from, $to, $today);
    foreach (pm_person_lists() as $other) {
        if ($other === $viewer) { continue; }
        $theirs = calmind_records($dir, $other);
        $share = calmind_share($theirs, $viewer);
        if (!in_array($viewer, $share['partners'], true) || !in_array($other, calmind_share($mine, $other)['partners'], true)) { continue; }
        $events = [...$events, ...calmind_pieces($theirs, $other, $share['calendars'], $from, $to, $bothCalendar)];
        $allDay = [...$allDay, ...calmind_allday_pieces($theirs, $other, $share['calendars'], $from, $to, $bothCalendar)];
        $reminders = [...$reminders, ...calmind_reminder_pieces($theirs, $other, $share['folders'], $modes, $marks, $from, $to, $today)];
    }
    return ['events' => $events, 'allDay' => $allDay, 'reminders' => $reminders];
}

/**
 * The setCalmind action: whether the Day schedule shows CalMind's events, a per-account preference kept beside the theme in the
 * account library's prefs file (not the planner store, so no store version changes). Like op_set_theme it is claimed saved only when
 * it reads back.
 *
 * @param callable(bool): mixed $set
 * @param callable(): bool $get
 * @return array{calmind: 'shown'|'hidden'}
 */
function op_set_calmind(array $input, string $user, callable $set, callable $get): array {
    if (!in_array($user, pm_person_lists(), true)) { throw new RequestError('Access denied.', 403, 'forbidden'); }
    $hidden = $input['hidden'] ?? null;
    if (!is_bool($hidden)) { throw new RequestError('Invalid request.', 400, 'invalid'); }
    set_error_handler(static function (int $level, string $message): bool { throw new \ErrorException($message, 0, $level); });
    try { $set($hidden); $saved = $get() === $hidden; }
    catch (\Throwable $e) { error_log('PlanMind CalMind preference write failed: ' . get_class($e)); $saved = false; }
    finally { restore_error_handler(); }
    if (!$saved) { throw new RequestError('That could not be saved.', 503, 'unavailable'); }
    return ['calmind' => $hidden ? 'hidden' : 'shown'];
}
