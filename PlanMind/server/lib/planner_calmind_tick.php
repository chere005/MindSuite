<?php
declare(strict_types=1);
namespace PlanMind;

/*
 * THE ONE PLACE PlanMind writes CalMind's data (the owner, 2026-12-18: checking off a to-do in PlanMind is the one case that also
 * checks it off in CalMind). Everything else in PlanMind stays a read-only consumer (planner_calmind.php, AGENTS.md).
 *
 * A tick in PlanMind is a client edit of one reminder, committed the way CalMind's handle_sync commits one: under CalMind's own
 * lock for that store (`.records-<user>.lock`), the row rebuilt from the fixed keys with a newer `updated` stamp (so a phone that
 * syncs pulls it and a stale client cannot undo it), the store's `seq` and its `.seq` sidecar bumped, the encrypted store written
 * whole by rename. It only ever COMPLETES: an open reminder becomes done, or, as core reminderToggle does, a repeating dated one rolls
 * its due date to the occurrence strictly after max(due, today, the ticked row's day). A reminder that is already done, deleted,
 * missing or not the ticker's own is left alone; unticking and deleting stay in PlanMind's marks file.
 */

/** The next occurrence of a repeating reminder strictly after `$after`, or null when the series has ended (core repeatNext). */
function calmind_next_due(string $due, mixed $repeat, string $after): ?string {
    if (!is_array($repeat) || !valid_date($due) || !valid_date($after)) { return null; }
    $n = is_int($repeat['n'] ?? null) ? $repeat['n'] : 0;
    if ($n < 1 || !in_array($repeat['unit'] ?? null, ['day', 'week', 'month', 'year'], true)) { return null; }
    $from = calmind_add($after, 1);
    $next = calmind_repeat_dates($due, $repeat, $from, calmind_add($from, 366 * $n + 8))[0] ?? null;
    return $next !== null && $next > $after ? $next : null;
}

/** core reminderToggle for a tick that completes: the payload after a tick of an OPEN reminder on row `$on` (null: the stored due date). */
function calmind_ticked_payload(array $p, string $today, ?string $on): array {
    $due = is_string($p['due'] ?? null) && valid_date($p['due']) ? $p['due'] : null;
    $after = $due !== null && $due > $today ? $due : $today;
    if ($on !== null && $on > $after) { $after = $on; }
    if ($due !== null && is_array($p['repeat'] ?? null)) {
        $next = calmind_next_due($due, $p['repeat'], $after);
        if ($next !== null) { return array_replace($p, ['due' => $next]); }
    }
    return array_replace($p, ['done' => true]);
}

/**
 * CalMind's store for `$user`, whole: ['seq' => int, 'recs' => array], as CalMind's store_read gives it. No file is a store with
 * nothing in it; a file that will not read or decrypt throws, never an empty store (the next write would persist the loss).
 */
function calmind_tick_read(string $dir, string $file): array {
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
    if (!is_array($db) || !is_array($db['recs'] ?? null)) { throw new \RuntimeException('calmind: store is not JSON'); }
    return ['seq' => (int)($db['seq'] ?? 0), 'recs' => $db['recs']];
}

/** CalMind's store_write: ENC1:, AES-256-CBC under the SHA-256 of the trimmed `.datakey`, written whole by rename. */
function calmind_tick_write(string $dir, string $file, array $db): void {
    $key = trim((string)@file_get_contents($dir . '/.datakey'));
    if ($key === '') { throw new \RuntimeException('calmind: data key missing'); }
    $json = json_encode($db, JSON_UNESCAPED_SLASHES);
    if ($json === false) { throw new \RuntimeException('calmind: could not encode the store'); }
    $iv = random_bytes(16);
    $enc = openssl_encrypt($json, 'aes-256-cbc', hash('sha256', $key, true), OPENSSL_RAW_DATA, $iv);
    if ($enc === false) { throw new \RuntimeException('calmind: could not encrypt the store'); }
    \MindSuite\Files\atomic_write($file, 'ENC1:' . base64_encode($iv . $enc));
    try { \MindSuite\Files\atomic_write($file . '.seq', (string)$db['seq']); }
    catch (\Throwable) { @unlink($file . '.seq'); } // as rs_seq_note: a missing hint is rebuilt, a stale one never is
}

/**
 * Completes CalMind reminder `$record` in `$user`'s own store. `$on` is the day of the row ticked. Returns 'ticked' (done), 'rolled'
 * (a repeat moved to its next date) or 'unchanged' (nothing to complete; the store is not touched).
 */
function calmind_tick(string $dir, string $user, string $record, ?string $on, string $today, ?int $nowMs = null): string {
    if (!in_array($user, pm_person_lists(), true) || $record === '') { throw new RequestError('Access denied.', 403, 'forbidden'); }
    $file = $dir . '/records-' . $user . '.json';
    if (!is_file($file)) { return 'unchanged'; }
    return \MindSuite\Files\with_file_lock($dir . '/.records-' . $user . '.lock', function () use ($dir, $file, $record, $on, $today, $nowMs): string {
        $db = calmind_tick_read($dir, $file);
        $row = $db['recs'][$record] ?? null;
        if (!is_array($row) || ($row['type'] ?? '') !== 'reminder' || !empty($row['deleted']) || !is_array($row['payload'] ?? null) || !empty($row['payload']['done'])) {
            return 'unchanged';
        }
        $payload = calmind_ticked_payload($row['payload'], $today, $on);
        $db['seq'] += 1;
        $stamp = max($nowMs ?? (int)(microtime(true) * 1000), (int)($row['updated'] ?? 0) + 1);
        // The row is rebuilt from CalMind's fixed keys (rs_row): id, type, updated, deleted, payload, seq (+ superseded when set).
        $new = ['id' => (string)$record, 'type' => 'reminder', 'updated' => $stamp, 'deleted' => false, 'payload' => $payload, 'seq' => $db['seq']];
        if (!empty($row['superseded'])) { $new['superseded'] = true; }
        $db['recs'][$record] = $new;
        calmind_tick_write($dir, $file, $db);
        return !empty($payload['done']) ? 'ticked' : 'rolled';
    });
}

/**
 * The markCalmind action's CalMind half: a tick ('done') of the ticker's OWN reminder is also made in CalMind. Any other mark, and
 * another person's reminder, leaves CalMind alone (null). Run before op_mark_calmind, so a store that will not read fails the request
 * instead of showing a tick CalMind never got.
 *
 * @return array{calmind: 'ticked'|'rolled'|'unchanged'}|null
 */
function op_tick_calmind(array $input, string $user, string $dir, ?string $today = null): ?array {
    if (!in_array($user, pm_person_lists(), true)) { throw new RequestError('Access denied.', 403, 'forbidden'); }
    $id = $input['id'] ?? null; $date = $input['date'] ?? null;
    $parts = is_string($id) && preg_match('/^([a-z][a-z0-9_-]{0,31}):([^:\x00-\x20]{1,128}):(?:\d{4}-\d\d-\d\d)?$/D', $id, $m) ? $m : null;
    if (($input['mark'] ?? null) !== 'done' || $parts === null || $parts[1] !== $user || !is_string($date) || !valid_date($date)) { return null; }
    return ['calmind' => calmind_tick($dir, $user, $parts[2], $date, $today ?? today_in(CALMIND_TIMEZONE))];
}
