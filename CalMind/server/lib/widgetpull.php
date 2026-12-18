<?php
/**
 * widget_pull: the records the iPhone home-screen widget needs to draw itself, for a widget whose app is suspended or
 * force-quit (docs/api.md). Read-only: no write, no store lock, no rule. The widget runs core's own watchFeed over
 * these records (targets/appwidget/WidgetFetch.swift, the bundled mind-core), so this file decides WHICH records travel
 * and nothing about what a day holds — there is no PHP copy of dayItems/widgetDays to drift (CalMind/AGENTS.md).
 *
 *   request  {action:'widget_pull', tag?}
 *   reply    {ok, unchanged:true, tag}                                   nothing moved since `tag`
 *            {ok, user, tag, recs, shared: null | {partner, recs}}      the records
 *
 * `recs`: my CalMind store's live reminders (open only), events, folders, sections, calendars, prefs and the share
 * record. `shared`: the first mutual partner, chosen as shared_pull chooses (share_of -> share_mutual ->
 * shared_records, so the scope is the same), narrowed to calendars and events — the only partner types the feed reads.
 * Notes, habits and done reminders never travel: nothing the widget draws reads them. A one-off event that ended more
 * than WIDGET_PULL_KEEP_DAYS before the server's today does not travel either: no day the widget can draw holds it.
 * CalMind/tools/carryover-gate.sh --server proves core over this selection equals core over the whole store.
 *
 * `tag` answers "has anything changed?" from sequence heads alone (rs_head: a sidecar read, no decrypt), signed so a
 * client cannot probe another account's heads with a forged one: my head, and the head of EVERY partner my share
 * record names. My head unchanged means my share record is unchanged, so the named set is the same; a partner's head
 * covers their share selection and their records; a deleted partner's store reads head 0.
 */

/** Bump to make every widget recompute once (a change to what is selected). */
const WIDGET_PULL_VERSION = 1;
/** My record types the widget's core reads. */
const WIDGET_PULL_MINE = ['reminder', 'event', 'folder', 'section', 'calendar', 'pref', 'share'];
/** A partner's record types the widget's core reads (watchFeed: their calendars and events). */
const WIDGET_PULL_THEIRS = ['calendar', 'event'];
/** A one-off event this many days before the server's today is past every device's today. */
const WIDGET_PULL_KEEP_DAYS = 3;

/**
 * Pure: the rows the widget's core needs, as {id, type, updated, payload}. Drops only what provably cannot reach a
 * drawn day from $today on: a tombstone, a type not asked for, a reminder whose `done` is exactly true, a one-off
 * event (repeat null or absent) whose date and end date are both real dates before $today - WIDGET_PULL_KEEP_DAYS.
 * Anything odd is kept: a superset costs bytes, a missing row costs a wrong widget.
 */
function wp_select(array $rows, array $types, string $today): array
{
    $cutoff = (new DateTimeImmutable($today . ' 12:00:00', new DateTimeZone('UTC')))
        ->modify('-' . WIDGET_PULL_KEEP_DAYS . ' days')->format('Y-m-d');
    $date = fn($v) => is_string($v) && preg_match('/\A\d{4}-\d{2}-\d{2}\z/', $v);
    $out = [];
    foreach ($rows as $r) {
        if (!is_array($r) || !empty($r['deleted'])) { continue; }
        $type = (string) ($r['type'] ?? '');
        if (!in_array($type, $types, true)) { continue; }
        $p = $r['payload'] ?? null;
        if ($type === 'reminder' && is_array($p) && ($p['done'] ?? null) === true) { continue; }
        if ($type === 'event' && is_array($p) && array_key_exists('date', $p) && ($p['repeat'] ?? null) === null
            && $date($p['date']) && $p['date'] < $cutoff
            && (($p['endDate'] ?? null) === null || ($date($p['endDate']) && $p['endDate'] < $cutoff))) {
            continue;
        }
        // An empty payload is an object in JSON, never a list.
        $out[] = ['id' => (string) ($r['id'] ?? ''), 'type' => $type, 'updated' => (int) ($r['updated'] ?? 0), 'payload' => $p === [] ? new stdClass() : $p];
    }
    return $out;
}

function wp_b64(string $s): string { return rtrim(strtr(base64_encode($s), '+/', '-_'), '='); }

function wp_tag_key(array $cfg): string
{
    return hash_hmac('sha256', 'calmind-widget-tag-v1', store_key($cfg), true);
}

/** The signed tag over {v, o: my head, p: [[partner, head], ...]}. */
function wp_tag(array $cfg, string $user, array $state): string
{
    $body = wp_b64(json_encode($state, JSON_UNESCAPED_SLASHES));
    return $body . '.' . wp_b64(hash_hmac('sha256', $user . '|' . $body, wp_tag_key($cfg), true));
}

/** The state a valid tag of $user's names, or null (malformed, forged, another account's). */
function wp_tag_state(array $cfg, string $user, mixed $tag): ?array
{
    if (!is_string($tag) || strlen($tag) > 4096 || !preg_match('/\A([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{43})\z/', $tag, $m)) { return null; }
    if (!hash_equals(wp_b64(hash_hmac('sha256', $user . '|' . $m[1], wp_tag_key($cfg), true)), $m[2])) { return null; }
    $state = json_decode((string) base64_decode(strtr($m[1], '-_', '+/'), true), true);
    return is_array($state) && is_int($state['o'] ?? null) && is_array($state['p'] ?? null) ? $state : null;
}

/** The code's own stamp: a deploy of this file makes every widget recompute once. */
function wp_version(): string
{
    return WIDGET_PULL_VERSION . ':' . (int) @filemtime(__FILE__);
}

/** Every head a tag names still where it was: the reply would be the same. Sidecar reads only. */
function wp_unchanged(array $cfg, string $user, array $state): bool
{
    if (($state['v'] ?? null) !== wp_version() || rs_head($cfg, $user, '') !== $state['o']) { return false; }
    foreach ($state['p'] as $pair) {
        if (!is_array($pair) || count($pair) !== 2 || !is_string($pair[0]) || !is_int($pair[1])) { return false; }
        if (!pa_is_owner($pair[0]) && !preg_match(USERNAME_RE, $pair[0])) { return false; }
        if (rs_head($cfg, $pair[0], '') !== $pair[1]) { return false; }
    }
    return true;
}

function handle_widget_pull(array $cfg, array $in): never
{
    $me = require_auth($cfg);
    $state = wp_tag_state($cfg, $me, $in['tag'] ?? null);
    if ($state !== null && wp_unchanged($cfg, $me, $state)) {
        reply(200, ['ok' => true, 'unchanged' => true, 'tag' => $in['tag']]);
    }
    // Heads BEFORE the reads: a commit landing in between leaves a tag older than the data, so the next pull
    // recomputes once; never the other way round, which would answer `unchanged` over a change.
    $own = rs_head($cfg, $me, '');
    $share = share_of($cfg, $me, '');
    $heads = [];
    foreach ($share['partners'] as $p) {
        if (pa_is_owner($p) || preg_match(USERNAME_RE, $p)) { $heads[] = [$p, rs_head($cfg, $p, '')]; }
    }
    $today = date('Y-m-d');
    $recs = wp_select(rs_view($cfg, $me, '')->all(), WIDGET_PULL_MINE, $today);
    $shared = null;
    foreach ($share['partners'] as $p) {
        if (share_mutual($cfg, $me, $p, '')) {
            $shared = ['partner' => $p, 'recs' => wp_select(shared_records($cfg, $p, '', $me), WIDGET_PULL_THEIRS, $today)];
            break;
        }
    }
    usage_log($cfg, 'widget_pull', $me);
    reply(200, ['ok' => true, 'user' => $me, 'tag' => wp_tag($cfg, $me, ['v' => wp_version(), 'o' => $own, 'p' => $heads]),
        'recs' => $recs, 'shared' => $shared]);
}
