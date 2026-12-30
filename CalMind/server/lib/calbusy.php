<?php
/**
 * The busy minutes of an imported calendar (.ics text), for the public request page (app.php, meetreq_busy).
 *
 * What the calendar SHOWS is core's: parseIcal, expandRrule and subOccurrences. The request page is answered with no
 * client in reach, so the same days are worked out here. spec/calbusy.json holds both to the same dates: core's test
 * reads its `drawn`, server/tools/test.php its `busy`.
 *
 * Three things matter only here: an event marked free (TRANSP:TRANSPARENT) or cancelled blocks nothing, a timed event
 * blocks every day it runs on, and one with no length counts as an hour, as an event typed in CalMind does.
 *
 * The text is read a line at a time and only what reaches the window is kept: a feed may be 32 MB.
 */

/** Whole days since 1970-01-01, or null for anything that is not a date. */
function calbusy_day(string $ymd): ?int
{
    if (!preg_match('/^(\d{4})-(\d{2})-(\d{2})$/D', $ymd, $m) || !checkdate((int) $m[2], (int) $m[3], (int) $m[1])) { return null; }
    return intdiv(gmmktime(12, 0, 0, (int) $m[2], (int) $m[3], (int) $m[1]) - 43200, 86400);
}

function calbusy_ymd(int $day): string
{
    return gmdate('Y-m-d', $day * 86400);
}

/** The unfolded lines: a line that starts with a space or a tab goes on from the one before. */
function calbusy_lines(string $ics): Generator
{
    $n = strlen($ics);
    $line = null;
    for ($at = 0; $at < $n;) {
        $len = strcspn($ics, "\r\n", $at);
        $raw = substr($ics, $at, $len);
        $at += $len;
        $at += substr($ics, $at, 2) === "\r\n" ? 2 : 1;
        if ($line !== null && $raw !== '' && ($raw[0] === ' ' || $raw[0] === "\t")) { $line .= substr($raw, 1); continue; }
        if ($line !== null) { yield $line; }
        $line = $raw;
    }
    if ($line !== null) { yield $line; }
}

/** NAME;PARAM="a:b";PARAM=c:VALUE, or null. @return array{0:string,1:array<string,string>,2:string}|null */
function calbusy_prop(string $line): ?array
{
    if (!preg_match('/^((?:[^":]|"[^"]*")*+):(.*)$/s', $line, $m)) { return null; }
    preg_match_all('/(?:[^";]|"[^"]*")+/', $m[1], $parts);
    $params = [];
    foreach (array_slice($parts[0], 1) as $p) {
        $kv = explode('=', $p, 2);
        if (count($kv) === 2) { $params[strtoupper($kv[0])] = str_replace('"', '', $kv[1]); }
    }
    return [strtoupper($parts[0][0] ?? ''), $params, $m[2]];
}

/** A DATE or DATE-TIME on the wall clock of $tz. @return array{0:int,1:?int}|null the day, and its minute (null: a whole day) */
function calbusy_moment(array $params, string $value, DateTimeZone $tz): ?array
{
    $value = trim($value);
    if (!preg_match('/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})\d{2}(Z?))?$/D', $value, $m)) { return null; }
    $day = calbusy_day("$m[1]-$m[2]-$m[3]");
    if ($day === null) { return null; }
    if (!isset($m[4]) || strtoupper($params['VALUE'] ?? '') === 'DATE') { return [$day, null]; }
    $from = null;
    if (($m[6] ?? '') === 'Z') { $from = new DateTimeZone('UTC'); }
    elseif (($params['TZID'] ?? '') !== '' && $params['TZID'] !== $tz->getName()) {
        // An unknown zone is not worth losing the event over: its clock is read as written.
        try { $from = new DateTimeZone($params['TZID']); } catch (Exception) { $from = null; }
    }
    if ($from === null) { return [$day, (int) $m[4] * 60 + (int) $m[5]]; }
    $at = (new DateTimeImmutable("$m[1]-$m[2]-$m[3] $m[4]:$m[5]:00", $from))->setTimezone($tz);
    return [calbusy_day($at->format('Y-m-d')), (int) $at->format('G') * 60 + (int) $at->format('i')];
}

/** The days of the month a BYDAY token names ('FR', '3FR', '-1FR'). @return int[] */
function calbusy_month_byday(int $first, int $days, string $token): array
{
    if (!preg_match('/^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/D', $token, $m)) { return []; }
    $want = array_search($m[2], ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'], true);
    $all = range($first + ($want - calbusy_dow($first) + 7) % 7, $first + $days - 1, 7);
    $nth = (int) ($m[1] ?? 0);
    if ($nth === 0) { return $all; }
    $i = $nth > 0 ? $nth - 1 : count($all) + $nth;
    return isset($all[$i]) ? [$all[$i]] : [];
}

/** 0 = Sunday; 1970-01-01 was a Thursday. */
function calbusy_dow(int $day): int
{
    return (($day + 4) % 7 + 7) % 7;
}

/**
 * core's expandRrule, over day numbers: the days in [$from, $to] on which an event that starts on $start begins. A rule
 * that says nothing we read is the one day it starts. A date a month does not have is skipped, never moved.
 *
 * @return int[]
 */
function calbusy_starts(int $start, ?string $rrule, array $exdays, int $from, int $to): array
{
    $keep = fn(int $d): bool => $d >= $from && $d <= $to && !isset($exdays[$d]);
    $r = [];
    foreach (explode(';', $rrule ?? '') as $part) {
        $kv = explode('=', $part, 2);
        if (count($kv) === 2) { $r[strtoupper(trim($kv[0]))] = strtoupper(trim($kv[1])); }
    }
    $freq = $r['FREQ'] ?? '';
    if (!in_array($freq, ['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'], true)) { return $keep($start) ? [$start] : []; }
    $every = max(1, (int) ($r['INTERVAL'] ?? 1));
    $left  = isset($r['COUNT']) ? max(0, (int) $r['COUNT']) : null;
    $last  = $to;
    if (preg_match('/^(\d{4})(\d{2})(\d{2})/', $r['UNTIL'] ?? '', $m)) { $last = min($last, calbusy_day("$m[1]-$m[2]-$m[3]") ?? $last); }

    $out = [];
    // Whether to go on. COUNT counts every occurrence from the first, those before the window and the skipped ones too.
    $take = function (int $d) use (&$out, &$left, $start, $last, $keep): bool {
        if ($left === 0 || $d > $last) { return false; }
        if ($d < $start) { return true; }
        if ($left !== null) { $left--; }
        if ($keep($d)) { $out[] = $d; }
        return true;
    };

    if ($freq === 'DAILY' || $freq === 'WEEKLY') {
        $step = $freq === 'DAILY' ? $every : 7 * $every;
        $base = $start;
        $offsets = [0];
        if ($freq === 'WEEKLY') {
            // Weeks run from WKST, which decides which days share a week once INTERVAL is above 1.
            $names = ['SU' => 0, 'MO' => 1, 'TU' => 2, 'WE' => 3, 'TH' => 4, 'FR' => 5, 'SA' => 6];
            $wkst = $names[$r['WKST'] ?? 'MO'] ?? 0;
            $base = $start - (calbusy_dow($start) - $wkst + 7) % 7;
            $offsets = [];
            foreach (explode(',', $r['BYDAY'] ?? '') as $token) {
                $name = substr(trim($token), -2);
                if (isset($names[$name])) { $offsets[] = ($names[$name] - $wkst + 7) % 7; }
            }
            if (!$offsets) {
                if (($r['BYDAY'] ?? '') !== '') { return []; }
                $offsets = [$start - $base];
            }
            sort($offsets);
        }
        // With nothing to count, the steps that end before the window need no walk.
        if ($left === null && $from > $base + $step) { $base += intdiv($from - $base, $step) * $step - $step; }
        for ($at = $base; $at <= $last; $at += $step) {
            foreach ($offsets as $o) { if (!$take($at + $o)) { return $out; } }
        }
        return $out;
    }

    [$y, $m, $dom] = array_map('intval', explode('-', calbusy_ymd($start)));
    $months = $freq === 'MONTHLY' ? $every : 12 * $every;
    for ($i = $y * 12 + $m - 1;; $i += $months) {
        $first = calbusy_day(sprintf('%04d-%02d-01', intdiv($i, 12), $i % 12 + 1));
        if ($first === null || $first > $last) { return $out; }
        $count = (int) gmdate('t', $first * 86400);
        $days = [];
        if (($r['BYDAY'] ?? '') !== '') {
            foreach (explode(',', $r['BYDAY']) as $token) { array_push($days, ...calbusy_month_byday($first, $count, trim($token))); }
            sort($days);
        } else {
            foreach (($r['BYMONTHDAY'] ?? '') !== '' ? explode(',', $r['BYMONTHDAY']) : [$dom] as $n) {
                $n = (int) $n;
                $d = $n > 0 ? $n : $count + $n + 1;
                if ($n !== 0 && $d >= 1 && $d <= $count) { $days[] = $first + $d - 1; }
            }
        }
        foreach ($days as $d) { if (!$take($d) && $left === 0) { return $out; } }
    }
}

/** One event's minutes, put into $busy for each day of the window it runs on. */
function calbusy_event(array $ev, int $from, int $to, array &$busy): void
{
    if (!isset($ev['start']) || $ev['free']) { return; }
    [$start, $s] = $ev['start'];
    [$end, $e] = $ev['end'] ?? [$start, null];
    if ($s === null) {
        // DTEND is the day after the last one, and a feed that leaves it out or repeats the start means the one day.
        $span = max(0, min(60, $end - $start) - 1);
        $e = 1440;
    } else {
        if (isset($ev['minutes']) && !isset($ev['end'])) {
            $total = $s + $ev['minutes'];
            $end = $start + intdiv($total, 1440);
            $e = $total % 1440;
        }
        if ($e === null || $end < $start || ($end === $start && $e <= $s)) { $end = $start; $e = min(1440, $s + 60); }
        $span = min(60, $end - $start);
    }
    foreach (calbusy_starts($start, $ev['rrule'], $ev['ex'], $from - $span, $to) as $d) {
        for ($i = max(0, $from - $d); $i <= $span && $d + $i <= $to; $i++) {
            $one = [$i === 0 ? (int) $s : 0, $i === $span ? $e : 1440];
            if ($one[1] > $one[0]) { $busy[calbusy_ymd($d + $i)][] = $one; }
        }
    }
}

/** The busy minutes of each day in [$from, $to], both YYYY-MM-DD. @return array<string, list<array{0:int,1:int}>> */
function calbusy_days(string $ics, string $from, string $to, DateTimeZone $tz): array
{
    $first = calbusy_day($from);
    $last = calbusy_day($to);
    $busy = [];
    if ($first === null || $last === null) { return $busy; }
    $ev = null;
    $inside = 0;   // an alarm within an event has lines of its own
    foreach (calbusy_lines($ics) as $line) {
        // Most lines are descriptions and guests: only the ones read below are taken apart.
        if (!preg_match('/^(BEGIN|END|DTSTART|DTEND|DURATION|RRULE|EXDATE|TRANSP|STATUS)[;:]/i', $line, $m)) { continue; }
        $p = calbusy_prop($line);
        if ($p === null) { continue; }
        [$name, $params, $value] = $p;
        $value = trim($value);
        if ($name === 'BEGIN') {
            if ($ev !== null) { $inside++; }
            elseif (strtoupper($value) === 'VEVENT') { $ev = ['rrule' => null, 'ex' => [], 'free' => false]; $inside = 0; }
            continue;
        }
        if ($ev === null) { continue; }
        if ($name === 'END') {
            if ($inside > 0) { $inside--; continue; }
            calbusy_event($ev, $first, $last, $busy);
            $ev = null;
            continue;
        }
        if ($inside > 0) { continue; }
        switch ($name) {
            case 'DTSTART': $ev['start'] = calbusy_moment($params, $value, $tz) ?? $ev['start'] ?? null; break;
            case 'DTEND': $ev['end'] = calbusy_moment($params, $value, $tz) ?? $ev['end'] ?? null; break;
            case 'DURATION':
                if (preg_match('/^\+?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:\d+S)?)?$/Di', $value, $d)) {
                    $ev['minutes'] = (int) ($d[1] ?? 0) * 10080 + (int) ($d[2] ?? 0) * 1440 + (int) ($d[3] ?? 0) * 60 + (int) ($d[4] ?? 0);
                }
                break;
            case 'RRULE': $ev['rrule'] = $value; break;
            case 'EXDATE':
                foreach (explode(',', $value) as $one) {
                    $at = calbusy_moment($params, $one, $tz);
                    if ($at !== null) { $ev['ex'][$at[0]] = true; }
                }
                break;
            case 'TRANSP': $ev['free'] = $ev['free'] || strtoupper($value) === 'TRANSPARENT'; break;
            case 'STATUS': $ev['free'] = $ev['free'] || strtoupper($value) === 'CANCELLED'; break;
        }
    }
    return $busy;
}
