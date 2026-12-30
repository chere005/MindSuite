<?php
/**
 * The server test run — the suite's harness idea: boot `php -S` on a scratch data
 * dir and drive the real endpoint over real HTTP. `php server/tools/test.php`.
 */

$root    = dirname(__DIR__);
// The harness asks what day it is and compares that against what the SERVER
// says, so both have to keep the same clock or the run turns red every evening
// between 7pm Chicago and midnight UTC — which is exactly how the missing
// timezone announced itself. The config is read the way app_config() reads it
// rather than including app.php, which would collide with the store the specs
// require directly further down.
$tzCfg = is_file($root . '/lib/config.php') ? require $root . '/lib/config.php' : [];
date_default_timezone_set((string) ($tzCfg['timezone'] ?? 'America/Chicago'));

// The data files are ENCRYPTED (store.php, ENC1: + AES). Reading one with
// json_decode returns null, and a spec that then counted `?: []` would pass on
// an empty array while proving nothing — which is exactly how the first
// version of the cap spec below went green against a cap that did not work.
require_once $root . '/lib/store.php';
// The records seam (lib/records.php). The harness seeds and inspects stores through it rather than by filename, so
// the same run proves either driver: `CALMIND_STORAGE=sql php server/tools/test.php` runs every spec on the database.
require_once $root . '/lib/records.php';
$driver = getenv('CALMIND_STORAGE') ?: 'json';
echo "records driver: $driver\n";
// Pure functions, no state: the SSRF guard is worth testing directly rather
// than through an endpoint that does not exist yet.
require_once $root . '/lib/fetchurl.php';
require_once $root . '/lib/calbusy.php';

$scratch = sys_get_temp_dir() . '/calmind-api-test-' . getmypid();
@mkdir($scratch, 0700, true);
// The shared sign-in is the only sign-in: a scratch site config and store beside the data dir, the real site library.
require_once __DIR__ . '/shared-fixture.php';
require_once __DIR__ . '/fs-tools.php';
$fx = fx_shared($scratch . '-site');

$sock = stream_socket_server('tcp://127.0.0.1:0', $e1, $e2);
$port = (int) explode(':', stream_socket_get_name($sock, false))[1];
fclose($sock);
$srv = proc_open(
    [PHP_BINARY, '-d', 'display_errors=1', '-d', 'error_reporting=E_ALL', '-S', '127.0.0.1:' . $port, '-t', $root . '/public'],
    // Whose request page this instance serves. The availability editor is
    // the owner's alone, so the harness has to be able to BE the owner; the
    // scratch dir is new every run, so a fixed name never collides.
    [1 => ['file', PHP_OS_FAMILY === 'Windows' ? 'NUL' : '/dev/null', 'w'], 2 => ['file', $scratch . '/server.log', 'w']],
    // Pushes (lib/push.php) go to an outbox file instead of APNs, with a 2 s pacing gap instead of 30.
    $pipes, null, array_merge(getenv(), ['CALMIND_DATA_DIR' => $scratch, 'CALMIND_MEETREQ_USER' => 'mrowner',
        'CALMIND_PUSH_OUTBOX' => $scratch . '-push', 'CALMIND_PUSH_GAP' => '2'], $fx['env'])
);
register_shutdown_function(function () use (&$srv, $scratch) {
    if (is_resource($srv)) { proc_terminate($srv); proc_close($srv); }
    rs_pdo_close(); gc_collect_cycles();   // Windows will not delete an SQLite file that is still open
    tools_rmtree($scratch, $scratch . '-site', $scratch . '-push', $scratch . '-apns');
});
for ($i = 0; $i < 100; $i++) {
    $c = @fsockopen('127.0.0.1', $port, $x, $y, 0.2);
    if ($c) { fclose($c); break; }
    usleep(100000);
}

$pass = 0; $fail = 0;

function api(array $body, string $token = ''): array
{
    global $port;
    $hdr = "Content-Type: application/json\r\n" . ($token !== '' ? "Authorization: Bearer $token\r\n" : '');
    $ctx = stream_context_create(['http' => [
        'method' => 'POST', 'header' => $hdr, 'content' => json_encode($body), 'ignore_errors' => true,
    ]]);
    $raw    = (string) @file_get_contents("http://127.0.0.1:$port/api/index.php", false, $ctx);
    $status = 0;
    foreach ($http_response_header ?? [] as $h) {
        if (preg_match('#^HTTP/\S+ (\d{3})#', $h, $m)) { $status = (int) $m[1]; }
    }
    // The harness runs the server with display_errors on: a warning would corrupt
    // the JSON, so decoding doubles as the page-is-quiet check.
    $data = json_decode($raw, true);
    if (!is_array($data)) { throw new RuntimeException("non-JSON reply ($status): " . substr($raw, 0, 200)); }
    return ['status' => $status, 'body' => $data, 'raw' => $raw];
}

/**
 * The same POST, but with the Authorization header written out verbatim.
 *
 * api() always spells a correct `Bearer <token>`, which is exactly why nothing
 * noticed that require_auth's anchors were doing no work — every header it had
 * ever been sent was the right shape.
 */
function api_raw_auth(array $body, string $authHeader): array
{
    global $port;
    $hdr = "Content-Type: application/json\r\nAuthorization: $authHeader\r\n";
    $ctx = stream_context_create(['http' => [
        'method' => 'POST', 'header' => $hdr, 'content' => json_encode($body), 'ignore_errors' => true,
    ]]);
    $raw    = (string) @file_get_contents("http://127.0.0.1:$port/api/index.php", false, $ctx);
    $status = 0;
    foreach ($http_response_header ?? [] as $h) {
        if (preg_match('#^HTTP/\S+ (\d{3})#', $h, $m)) { $status = (int) $m[1]; }
    }
    $data = json_decode($raw, true);
    if (!is_array($data)) { throw new RuntimeException("non-JSON reply ($status): " . substr($raw, 0, 200)); }
    return ['status' => $status, 'body' => $data];
}

/**
 * An account and a calmind-scoped token, in the shape the API's old sign-up answered: the account goes into the shared
 * store (as /account/'s enrollment leaves it) and the token comes from the API's password `login`. 409 for a name taken.
 */
function signup(string $user, string $email, string $password): array
{
    global $fx;
    if (!fx_account($fx['acfg'], $user, $password, $email)) { return ['status' => 409, 'body' => ['ok' => false, 'error' => 'that username is taken']]; }
    return api(['action' => 'login', 'username' => $user, 'password' => $password]);
}

function t(string $label, callable $fn): void
{
    global $pass, $fail;
    try { $fn(); $pass++; echo "  \033[32m✓\033[0m $label\n"; }
    catch (Throwable $e) { $fail++; echo "  \033[31m✗ $label — {$e->getMessage()}\033[0m\n"; }
}
/** A test that cannot run on this platform: named, counted and reported as skipped, never as passed. */
function skip(string $label, string $why): void
{
    global $skipped;
    $skipped = ($skipped ?? 0) + 1;
    echo "  \033[33m- SKIP $label: $why\033[0m\n";
}
/** t() for a test that judges elapsed time, in quiet time (tools/quiet-time.sh): on a machine too busy to judge it is a skip. */
function t_quiet(string $label, callable $fn): void
{
    global $unjudged;
    $quiet = 'sh ' . escapeshellarg(dirname(__DIR__, 2) . '/tools/quiet-time.sh');
    exec("$quiet begin " . getmypid() . ' ' . escapeshellarg($label), $said, $code);
    if ($code === 77) {
        $unjudged = ($unjudged ?? 0) + 1;
        fwrite(STDERR, implode("\n", $said) . "\n"); // the deploy sends stdout away
        skip($label, substr(implode(' ', $said), strlen("SKIPPED $label: ")));
        return;
    }
    try { t($label, $fn); } finally { exec("$quiet end " . getmypid()); }
}
function ok($cond, string $why): void { if (!$cond) { throw new RuntimeException($why); } }
function eq($want, $got, string $why = ''): void
{
    if ($want !== $got) { throw new RuntimeException("$why: expected " . var_export($want, true) . ", got " . var_export($got, true)); }
}

$rec = fn(string $id, int $updated, string $text, bool $deleted = false) => [
    'id' => $id, 'type' => 'reminder', 'updated' => $updated, 'deleted' => $deleted,
    'payload' => ['text' => $text, 'due' => null, 'time' => null, 'done' => false,
                  'repeat' => null, 'folderId' => 'f', 'sectionId' => 's', 'indent' => 0, 'ord' => 'V'],
];

echo "\n\033[1maccounts\033[0m\n";
$tokenA = '';
t('the API makes no account: its sign-up is closed (the site holds no invite); accounts come from /account/', function () use (&$tokenA) {
    eq(400, api(['action' => 'signup', 'username' => 'x', 'email' => 'a@b.c', 'password' => 'longenough'])['status'], 'short name');
    eq(400, api(['action' => 'signup', 'username' => 'alice', 'email' => 'nope', 'password' => 'longenough'])['status'], 'bad email');
    eq(400, api(['action' => 'signup', 'username' => 'alice', 'email' => 'a@b.c', 'password' => 'tiny'])['status'], 'short pass');
    $r = api(['action' => 'signup', 'username' => 'alice', 'email' => 'alice@example.com', 'password' => 'alicepass']);
    eq([403, 'sign-up is closed'], [$r['status'], $r['body']['error'] ?? null], 'a good sign-up is refused');
    global $fx;
    ok(!msa_account_exists($fx['acfg'], 'alice'), 'and makes no account');
    $r = signup('alice', 'alice@example.com', 'alicepass');
    eq(200, $r['status'], 'an enrolled account signs in through the API');
    ok(strlen($r['body']['token'] ?? '') === 64, 'token issued');
    $tokenA = $r['body']['token'];
});
t('login is the shared store\'s, the token is calmind-scoped, and no legacy file is written', function () use (&$tokenA) {
    eq(401, api(['action' => 'login', 'username' => 'alice', 'password' => 'wrong'])['status'], 'wrong pass');
    $r = api(['action' => 'login', 'username' => 'alice', 'password' => 'alicepass']);
    eq(200, $r['status'], 'right pass');
    global $scratch, $fx;
    eq('calmind', msa_store_read($fx['acfg'])['sessions'][hash('sha256', $r['body']['token'])]['scope'] ?? null, 'a calmind-scoped row');
    foreach (['accounts.json', 'tokens.json', 'lockouts.json', 'recover.json'] as $f) { ok(!file_exists($scratch . '/' . $f), "no $f"); }
});
t('whoami answers the token and rejects garbage', function () use ($tokenA) {
    eq('alice', api(['action' => 'whoami'], $tokenA)['body']['username'], 'whoami');
    eq(401, api(['action' => 'whoami'], str_repeat('0', 64))['status'], 'bad token');
    eq(401, api(['action' => 'whoami'])['status'], 'no token');
});

t('a name that begins with a space and a dash is refused — its CalMind file would be that space\'s store of another name', function () use ($rec) {
    $victim = signup('victim', 'victim@example.com', 'victimpass');
    eq(200, $victim['status'], 'the victim signs up');
    api(['action' => 'sync', 'space' => 'chef', 'cursor' => 0, 'changes' => [$rec('recipe1', 1000, 'private recipe')]], $victim['body']['token']);
    foreach (['chef-victim', 'CHEF-victim', 'Chef-x'] as $name) {
        eq(400, api(['action' => 'signup', 'username' => $name, 'email' => 'x@example.com', 'password' => 'attackpass'])['status'], "sign-up refuses $name");
    }
    global $scratch;
    $threw = false;
    try { records_file(['data_dir' => $scratch], 'chef-victim'); } catch (RuntimeException) { $threw = true; }
    ok($threw, 'and no road reaches the file: records_file refuses the name for CalMind\'s space');
    eq('recipe1', rs_view(['data_dir' => $scratch], 'victim', 'chef')->get('recipe1')['id'] ?? null, "the victim's recipe is where it was");
});

echo "\n\033[1msync\033[0m\n";
t('push then pull round-trips through the cursor', function () use ($tokenA, $rec) {
    $r = api(['action' => 'sync', 'cursor' => 0, 'changes' => [$rec('r1', 1000, 'buy milk')]], $tokenA);
    eq(200, $r['status'], 'push');
    eq(1, count($r['body']['changes']), 'my own push comes back in the tail');
    $cursor = $r['body']['cursor'];
    $r2 = api(['action' => 'sync', 'cursor' => $cursor, 'changes' => []], $tokenA);
    eq(0, count($r2['body']['changes']), 'nothing new past my cursor');
});
t('LWW: the later write wins, the earlier is refused', function () use ($tokenA, $rec) {
    api(['action' => 'sync', 'cursor' => 0, 'changes' => [$rec('r1', 3000, 'newer')]], $tokenA);
    $r = api(['action' => 'sync', 'cursor' => 0, 'changes' => [$rec('r1', 2000, 'stale')]], $tokenA);
    $texts = array_column(array_column($r['body']['changes'], 'payload'), 'text');
    eq(['newer'], $texts, 'stale write lost');
});
t('a client that merges cannot write over a version it has not pulled; one that does not say so is served as ever', function () use ($tokenA, $rec) {
    $push = fn(array $c, int $cursor, array $more = []) => api(['action' => 'sync', 'cursor' => $cursor, 'changes' => [$c]] + $more, $tokenA)['body'];
    $text = fn(array $body) => array_column($body['changes'], null, 'id')['race1']['payload']['text'] ?? null;
    $start = $push($rec('race1', 6000, 'start'), 0)['cursor'];
    // Both devices pulled at $start. The first push lands; the second, later by its stamp, is handed the first.
    $a = $push($rec('race1', 6100, 'from A'), $start, ['merges' => 1]);
    eq([], $a['unseen'], 'the version it had seen is replaced');
    $b = $push($rec('race1', 6200, 'from B'), $start, ['merges' => 1]);
    eq([['race1'], []], [$b['unseen'], $b['rejected']], 'an unseen version is named, and is no refusal');
    eq('from A', $text($b), 'and comes back in the same reply');
    eq($a['cursor'], $b['cursor'], 'nothing was written');
    $c = $push($rec('race1', 6200, 'A and B'), $b['cursor'], ['merges' => 1]);
    eq([[], 'A and B'], [$c['unseen'], $text($c)], 'the merge, sent from the new cursor, is taken');
    eq([], $push($rec('race1', 6200, 'A and B'), 0, ['merges' => 1])['unseen'], 'the same content again is no clash');
    $old = $push($rec('race1', 6300, 'old client'), 0);
    eq(['old client', false], [$text($old), array_key_exists('unseen', $old)], 'a client that does not merge gets the old rule and the old reply');
});

t('an EQUAL stamp with different content is accepted — the server breaks the tie', function () use ($tokenA, $rec) {
    // "Two devices can disagree forever": strictly-newer on both sides meant a
    // tie left every party holding its own copy, silently and permanently,
    // and neither would push again because neither was dirty. The owner's call,
    // 2026-08-11 — the server arbitrates, because it is the one thing both
    // devices agree on. The winner is whichever edit reached here last.
    api(['action' => 'sync', 'cursor' => 0, 'changes' => [$rec('tie1', 7000, 'from A')]], $tokenA);
    $r = api(['action' => 'sync', 'cursor' => 0, 'changes' => [$rec('tie1', 7000, 'from B')]], $tokenA);
    $byId = [];
    foreach ($r['body']['changes'] as $c) { $byId[$c['id']] = $c; }
    eq('from B', $byId['tie1']['payload']['text'] ?? null, 'the equal-stamped write that arrived second wins');
});
t('an EQUAL stamp with the SAME content is ignored, so echoes do not churn the sequence', function () use ($tokenA, $rec) {
    // Without this, every re-push of a record the server already holds would
    // bump seq and re-broadcast it to every device on every sync — a tie that
    // is not one, forever.
    api(['action' => 'sync', 'cursor' => 0, 'changes' => [$rec('echo1', 7100, 'same')]], $tokenA);
    $c1 = api(['action' => 'sync', 'cursor' => 0, 'changes' => []], $tokenA)['body']['cursor'];
    $c2 = api(['action' => 'sync', 'cursor' => 0, 'changes' => [$rec('echo1', 7100, 'same')]], $tokenA)['body']['cursor'];
    eq($c1, $c2, 'an identical re-push does not advance the sequence');
});
t('a superseded tombstone keeps its flag across the round trip', function () use ($tokenA) {
    // The record is REBUILT from a fixed list of keys, so a top-level field
    // that is not named there is dropped without a word. `superseded` marks a
    // tombstone left by a CONVERSION rather than a deletion, so undo does not
    // offer to resurrect something the user never deleted — and it is useless
    // unless it survives a sync. Without the server half this test fails and
    // the client half would have worked on one device and quietly stopped
    // working the moment it synced.
    $conv = ['id' => 'sup1', 'type' => 'reminder', 'updated' => 7300, 'deleted' => true,
             'superseded' => true, 'payload' => ['text' => 'converted away']];
    $r = api(['action' => 'sync', 'cursor' => 0, 'changes' => [$conv]], $tokenA);
    $byId = [];
    foreach ($r['body']['changes'] as $c) { $byId[$c['id']] = $c; }
    ok(!empty($byId['sup1']['superseded']), 'the flag comes back');
});
t('…and an ordinary tombstone does not grow one', function () use ($tokenA) {
    // The other half. Without it the test above passes just as well against a
    // server that stamps every record superseded, which would hide every
    // deletion from undo instead of only the conversions.
    $del = ['id' => 'sup2', 'type' => 'reminder', 'updated' => 7310, 'deleted' => true,
            'payload' => ['text' => 'really deleted']];
    $r = api(['action' => 'sync', 'cursor' => 0, 'changes' => [$del]], $tokenA);
    $byId = [];
    foreach ($r['body']['changes'] as $c) { $byId[$c['id']] = $c; }
    ok(!empty($byId['sup2']['deleted']), 'it is a tombstone');
    ok(empty($byId['sup2']['superseded']), 'but not a superseded one');
});
t('an unrecognised top-level field is still dropped', function () use ($tokenA) {
    // The default has to STAY the default: naming superseded must not turn the
    // rebuild into a pass-through, or a malformed row becomes stored state.
    $odd = ['id' => 'sup3', 'type' => 'reminder', 'updated' => 7320,
            'nonsense' => 'do not store me', 'payload' => ['text' => 'x']];
    $r = api(['action' => 'sync', 'cursor' => 0, 'changes' => [$odd]], $tokenA);
    $byId = [];
    foreach ($r['body']['changes'] as $c) { $byId[$c['id']] = $c; }
    ok(isset($byId['sup3']), 'the record landed');
    ok(!isset($byId['sup3']['nonsense']), 'the stray field did not');
});
t('key ORDER is not content — a reordered payload is still an echo', function () use ($tokenA) {
    // The canonicalisation, checked rather than assumed: a client that
    // serialises the same object in a different order must not read as a
    // conflict on every sync.
    $a = ['id' => 'ord1', 'type' => 'note', 'updated' => 7200,
          'payload' => ['title' => 't', 'body' => 'b', 'folderId' => 'f']];
    $b = ['id' => 'ord1', 'type' => 'note', 'updated' => 7200,
          'payload' => ['folderId' => 'f', 'body' => 'b', 'title' => 't']];
    api(['action' => 'sync', 'cursor' => 0, 'changes' => [$a]], $tokenA);
    $c1 = api(['action' => 'sync', 'cursor' => 0, 'changes' => []], $tokenA)['body']['cursor'];
    $c2 = api(['action' => 'sync', 'cursor' => 0, 'changes' => [$b]], $tokenA)['body']['cursor'];
    eq($c1, $c2, 'the same payload with its keys shuffled is not a difference');
});
t('a tombstone syncs like any edit', function () use ($tokenA, $rec) {
    api(['action' => 'sync', 'cursor' => 0, 'changes' => [$rec('r1', 4000, 'newer', true)]], $tokenA);
    $r = api(['action' => 'sync', 'cursor' => 0, 'changes' => []], $tokenA);
    // Found by id, not by position. This read changes[0] and so depended on
    // r1 happening to be the lowest sequence in the whole file — adding any
    // test above it moved the tail and failed this one for a reason that had
    // nothing to do with tombstones.
    $byId = [];
    foreach ($r['body']['changes'] as $c) { $byId[$c['id']] = $c; }
    ok(isset($byId['r1']), 'r1 is in the tail at all');
    eq(true, $byId['r1']['deleted'] ?? null, 'delete arrived');
});
t('malformed rows drop; the rest of the batch still lands', function () use ($tokenA, $rec) {
    $bad = ['id' => '../evil', 'type' => 'reminder', 'updated' => 1, 'payload' => null];
    $r = api(['action' => 'sync', 'cursor' => 0, 'changes' => [$bad, $rec('r2', 1000, 'good row')]], $tokenA);
    $ids = array_column($r['body']['changes'], 'id');
    ok(!in_array('../evil', $ids, true), 'traversal id refused');
    ok(in_array('r2', $ids, true), 'good row landed');
});
t('malformed records are explicitly rejected by id', function () use ($tokenA, $rec) {
    $badId = ['id' => '../bad-id', 'type' => 'reminder', 'updated' => 10, 'payload' => null];
    $badType = ['id' => 'badtype', 'type' => 'bad-type', 'updated' => 10, 'payload' => null];
    $badUpdated = ['id' => 'badstamp', 'type' => 'reminder', 'updated' => 0, 'payload' => null];
    $r = api(['action' => 'sync', 'cursor' => 0,
        'changes' => [$badId, $badType, $badUpdated, $rec('r_valid_after_rejections', 1000, 'good row')]], $tokenA);
    eq(['../bad-id', 'badtype', 'badstamp'], $r['body']['rejected'] ?? null, 'all identifiable malformed ids are reported');
    $ids = array_column($r['body']['changes'], 'id');
    ok(!in_array('../bad-id', $ids, true), 'invalid id did not land');
    ok(!in_array('badtype', $ids, true), 'invalid type did not land');
    ok(!in_array('badstamp', $ids, true), 'invalid updated did not land');
    ok(in_array('r_valid_after_rejections', $ids, true), 'valid row after rejections landed');
    // The reason travels with each id, so the client can tell "too long"
    // (the user's to fix) from a malformed record (the app's bug) instead of
    // calling every refusal a note that is too long.
    eq(['../bad-id' => 'bad_id', 'badtype' => 'bad_type', 'badstamp' => 'bad_updated'],
        $r['body']['rejectedWhy'] ?? null, 'each rejection carries its reason');
    eq(0, $r['body']['dropped'] ?? null, 'and nothing went uncounted');
});
t('a row with no string id is COUNTED, never lost without a word', function () use ($tokenA, $rec) {
    $noId = ['type' => 'reminder', 'updated' => 10, 'payload' => null];
    $numId = ['id' => 42, 'type' => 'reminder', 'updated' => 10, 'payload' => null];
    $emptyId = ['id' => '', 'type' => 'reminder', 'updated' => 10, 'payload' => null];
    $r = api(['action' => 'sync', 'cursor' => 0,
        'changes' => [$noId, $numId, $emptyId, 'not a row', $rec('r_valid_after_dropped', 1000, 'good row')]], $tokenA);
    eq(200, $r['status'], 'the batch still answers');
    eq(4, $r['body']['dropped'] ?? null, 'all four unnameable rows are counted');
    eq([], $r['body']['rejected'] ?? null, 'none of them can be named');
    ok(in_array('r_valid_after_dropped', array_column($r['body']['changes'], 'id'), true), 'the valid row still landed');
});
t("users are walls — bob never sees alice's records", function () use ($rec) {
    $tokenB = signup('bob', 'bob@example.com', 'bobpassword')['body']['token'];
    $r = api(['action' => 'sync', 'cursor' => 0, 'changes' => []], $tokenB);
    eq(0, count($r['body']['changes']), 'empty for bob');
});
t('the cursor only ever advances', function () use ($tokenA, $rec) {
    $c1 = api(['action' => 'sync', 'cursor' => 0, 'changes' => []], $tokenA)['body']['cursor'];
    $c2 = api(['action' => 'sync', 'cursor' => 0, 'changes' => [$rec('r3', 5000, 'later')]], $tokenA)['body']['cursor'];
    ok($c2 > $c1, "a push advances it ($c1 -> $c2)");
    eq($c2, api(['action' => 'sync', 'cursor' => 0, 'changes' => []], $tokenA)['body']['cursor'], 'a pull leaves it');
});
t('probe: the head is the cursor the next sync answers; it moves exactly when a commit lands (spec/protocol.json probeRule)', function () use ($rec, $scratch, $driver) {
    global $root;
    $spec = json_decode((string) file_get_contents($root . '/../../packages/mind-core/spec/protocol.json'), true);
    $tok = signup('prober', 'prober@example.com', 'proberpass')['body']['token'];
    $p = api($spec['probeRequest'], $tok);
    eq(200, $p['status'], 'the spec request is answered');
    eq(array_keys($spec['probeResponse']), array_keys($p['body']), 'the reply has the spec keys, in order');
    eq([0, ['chef' => 0]], [$p['body']['cursor'], $p['body']['spaces']], 'an account with no store is at 0 everywhere');
    ok(str_contains(api(['action' => 'probe'], $tok)['raw'], '"spaces":{}'), 'no spaces asked: an object, never a list');
    $r = api(['action' => 'probe', 'spaces' => ['nope', 7, '../x']], $tok);
    ok($r['status'] === 200 && str_contains($r['raw'], '"spaces":{}'), 'an unknown space is left out, not a 400');
    $s1 = api(['action' => 'sync', 'cursor' => 0, 'changes' => [$rec('p1', 1000, 'one'), $rec('p2', 1000, 'two')]], $tok)['body']['cursor'];
    eq($s1, api(['action' => 'probe'], $tok)['body']['cursor'], 'after a push the probe says what the sync said');
    api(['action' => 'sync', 'cursor' => $s1, 'changes' => [$rec('p1', 1000, 'one')]], $tok);
    api(['action' => 'sync', 'cursor' => $s1, 'changes' => [$rec('p2', 900, 'older')]], $tok);
    api(['action' => 'sync', 'cursor' => $s1, 'changes' => []], $tok);
    eq($s1, api(['action' => 'probe'], $tok)['body']['cursor'], 'an echo, a stale write and a pull do not move it');
    $s2 = api(['action' => 'sync', 'cursor' => $s1, 'changes' => [$rec('p1', 2000, 'edited')]], $tok)['body']['cursor'];
    ok($s2 > $s1, 'the edit advanced the store');
    eq($s2, api(['action' => 'probe'], $tok)['body']['cursor'], 'and the probe with it');
    $c = api(['action' => 'sync', 'space' => 'chef', 'cursor' => 0, 'changes' => [$rec('pc', 1000, 'recipe')]], $tok)['body']['cursor'];
    $p = api(['action' => 'probe', 'spaces' => ['chef']], $tok)['body'];
    eq([$s2, ['chef' => $c]], [$p['cursor'], $p['spaces']], 'each space has its own head');
    if ($driver === 'json') {
        // A store from before the probe has no sidecar: it is rebuilt from the store, once, and then read as the hint.
        $side = $scratch . '/records-prober.json.seq';
        ok(is_file($side), 'every commit writes the sidecar');
        ok(!str_contains((string) file_get_contents($side), 'edited'), 'the sidecar is a number, no content');
        @unlink($side);
        file_put_contents($scratch . '/records-chef-prober.json.seq', 'garbage');
        $p = api(['action' => 'probe', 'spaces' => ['chef']], $tok)['body'];
        eq([$s2, ['chef' => $c]], [$p['cursor'], $p['spaces']], 'a missing or damaged sidecar is rebuilt from the store');
        eq((string) $s2, (string) file_get_contents($side), 'and written back');
        // Break the guarded thing: a stale hint would be believed (it is a hint), which is why only commits write it.
        file_put_contents($side, '1');
        eq(1, api(['action' => 'probe'], $tok)['body']['cursor'], 'the hint is what is read (no decrypt)');
        $s3 = api(['action' => 'sync', 'cursor' => $s2, 'changes' => [$rec('p3', 3000, 'three')]], $tok)['body']['cursor'];
        eq($s3, api(['action' => 'probe'], $tok)['body']['cursor'], 'the next commit puts it right');
    }
    if ($driver === 'json') {
        // A space with no store yet (MealMind's, for anyone who never used it) has no sidecar either. It used to be
        // "rebuilt" under the store's exclusive lock on every probe, i.e. every 4 s of every open surface, for nothing.
        $tok2 = signup('prober2', 'prober2@example.com', 'proberpass')['body']['token'];
        $p = api(['action' => 'probe', 'spaces' => ['chef']], $tok2)['body'];
        eq([0, ['chef' => 0]], [$p['cursor'], $p['spaces']], 'no store anywhere: 0 everywhere');
        ok(!is_file($scratch . '/.records-chef-prober2.lock') && !is_file($scratch . '/.records-prober2.lock'),
            'a store that does not exist is answered without taking its lock');
    }
    eq(401, api(['action' => 'probe'], str_repeat('0', 64))['status'], 'a dead token is 401, as for sync');
    eq(401, api(['action' => 'probe'])['status'], 'no token is 401');
});
t('carry-over: an old open reminder survives sync, later writes and the ENC1 store byte for byte (read-time only, I4)', function () use ($tokenA, $rec) {
    // CalMind's most critical rule (packages/mind-core/src/day.ts, CARRY-OVER):
    // an open reminder from an earlier day is on today because the CLIENT
    // reads it there. The server must never prune, re-date, finish or reorder
    // such a row, however old — its stored due/done/repeat are the rule's input.
    $old = date('Y-m-d', strtotime('-5 years'));
    $late = ['id' => 'carry_old', 'type' => 'reminder', 'updated' => 8000, 'deleted' => false,
             'payload' => ['text' => 'carried for years', 'due' => $old, 'time' => '09:15', 'done' => false,
                           'repeat' => ['n' => 1, 'unit' => 'week', 'until' => null], 'folderId' => 'f', 'sectionId' => 's', 'indent' => 0, 'ord' => 'a0V']];
    $yday = ['id' => 'carry_yday', 'type' => 'reminder', 'updated' => 8001, 'deleted' => false,
             'payload' => ['text' => 'due yesterday', 'due' => date('Y-m-d', strtotime('-1 day')), 'time' => null, 'done' => false,
                           'repeat' => null, 'folderId' => 'f', 'sectionId' => 's', 'indent' => 0, 'ord' => 'b0V']];
    eq(200, api(['action' => 'sync', 'cursor' => 0, 'changes' => [$late, $yday]], $tokenA)['status'], 'push');
    $pulled = function (string $token) {
        $byId = [];
        foreach (api(['action' => 'sync', 'cursor' => 0, 'changes' => []], $token)['body']['changes'] as $c) { $byId[$c['id']] = $c; }
        return $byId;
    };
    // A fresh session (a new device) from cursor 0.
    $fresh = api(['action' => 'login', 'username' => 'alice', 'password' => 'alicepass'])['body']['token'];
    $byId = $pulled($fresh);
    eq($late['payload'], $byId['carry_old']['payload'] ?? null, 'a fresh device gets the old reminder exactly');
    eq($yday['payload'], $byId['carry_yday']['payload'] ?? null, 'and yesterday\'s');
    eq(false, $byId['carry_old']['deleted'] ?? null, 'not tombstoned');
    // An unrelated later write.
    api(['action' => 'sync', 'cursor' => 0, 'changes' => [$rec('carry_other', 9000, 'something else')]], $fresh);
    $byId = $pulled($tokenA);
    eq($late['payload'], $byId['carry_old']['payload'] ?? null, 'still exact after another write');
    eq(8000, $byId['carry_old']['updated'] ?? null, 'and its stamp untouched');
    // Straight from the encrypted file, through the store's own read path.
    global $scratch;
    $stored = rs_view(['data_dir' => $scratch], 'alice', '')->get('carry_old');
    eq($late['payload'], $stored['payload'] ?? null, 'the store on disk holds it exactly');
    $file = records_file(['data_dir' => $scratch], 'alice');
    if (getenv('CALMIND_STORAGE') !== 'sql') {
        ok(str_starts_with((string) file_get_contents($file), 'ENC1:'), 'the store is encrypted at rest');
    }
});
t('an oversized batch is refused whole; an oversized payload drops alone', function () use ($tokenA, $rec) {
    $batch = array_map(fn($i) => $rec("b$i", 1000, 'x'), range(0, 500));
    eq(400, api(['action' => 'sync', 'cursor' => 0, 'changes' => $batch], $tokenA)['status'], '501 rows is too many');
    $fat = $rec('fat', 1000, str_repeat('x', 70000));
    $r = api(['action' => 'sync', 'cursor' => 0, 'changes' => [$fat, $rec('slim', 1000, 'fits')]], $tokenA);
    $ids = array_column($r['body']['changes'], 'id');
    ok(!in_array('fat', $ids, true), 'the fat row was dropped');
    ok(in_array('slim', $ids, true), 'the slim row landed');
});
t('records rest encrypted — no plaintext content on disk', function () use ($scratch, $driver) {
    if ($driver === 'sql') {
        $raw = (string) file_get_contents($scratch . '/records.sqlite');
        $pdo = new PDO('sqlite:' . $scratch . '/records.sqlite');
        $seals = $pdo->query("SELECT payload FROM rs_records WHERE owner = 'alice'")->fetchAll(PDO::FETCH_COLUMN);
        ok($seals !== [], 'alice has rows');
        ok(array_filter($seals, fn($p) => !str_starts_with((string) $p, 'ENC2:')) === [], 'every payload sealed (ENC2)');
    } else {
        $raw = (string) file_get_contents($scratch . '/records-alice.json');
        ok(str_starts_with($raw, 'ENC1:'), 'the store prefix');
    }
    ok(!str_contains($raw, 'buy milk') && !str_contains($raw, 'newer'), 'no reminder text readable');
});
t('logout revokes exactly that token', function () {
    $t1 = api(['action' => 'login', 'username' => 'bob', 'password' => 'bobpassword'])['body']['token'];
    $t2 = api(['action' => 'login', 'username' => 'bob', 'password' => 'bobpassword'])['body']['token'];
    api(['action' => 'logout'], $t1);
    eq(401, api(['action' => 'whoami'], $t1)['status'], 'the logged-out token is dead');
    eq(200, api(['action' => 'whoami'], $t2)['status'], 'the other device stays signed in');
});

echo "\n\033[1msilent push (lib/push.php)\033[0m\n";
require_once $root . '/lib/push.php';
/** The outbox's pushes so far, optionally waiting until there are at least $n (the worker is detached). */
function pushes(int $n = 0, float $wait = 6.0): array
{
    global $scratch;
    $until = microtime(true) + $wait;
    do {
        $lines = @file($scratch . '-push/outbox.jsonl', FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) ?: [];
        $all = array_map(fn($l) => json_decode($l, true), $lines);
        if (count($all) >= $n) { return $all; }
        usleep(100000);
    } while (microtime(true) < $until);
    return $all;
}
function push_tok(string $c): string { return str_repeat($c, 64); }
t('a change made on one device wakes the account\'s other phones, once, and never the writer', function () use ($rec, $scratch) {
    $tok = signup('pusher', 'pusher@example.com', 'pusherpass')['body']['token'];
    eq(400, api(['action' => 'push_register', 'token' => 'nothex'], $tok)['status'], 'a malformed token is refused');
    eq(401, api(['action' => 'push_register', 'token' => push_tok('a')])['status'], 'auth required');
    $r = api(['action' => 'push_register', 'token' => push_tok('a'), 'env' => 'sandbox'], $tok);
    eq([200, true], [$r['status'], $r['body']['push'] ?? null], 'phone A registers, and the server says it pushes');
    api(['action' => 'push_register', 'token' => strtoupper(push_tok('b'))], $tok);
    // Phone A edits: phone B is woken, A is not.
    api(['action' => 'sync', 'cursor' => 0, 'push' => push_tok('a'), 'changes' => [$rec('pu1', 1000, 'one')]], $tok);
    $p = pushes(1);
    eq([push_tok('b')], array_column($p, 'token'), 'only the other phone');
    eq('production', $p[0]['env'], 'its environment as registered (default production)');
    eq(['aps' => ['content-available' => 1]], $p[0]['payload'], 'a background push: nothing shown');
    eq(['background', '5', 'calmind-fresh'], [$p[0]['headers']['apns-push-type'], $p[0]['headers']['apns-priority'], $p[0]['headers']['apns-collapse-id']], 'background, low priority, collapsed');
    sleep(3); // past the gap
    // Nothing committed: a pull, an echo, MealMind's space. No push.
    $c = api(['action' => 'sync', 'cursor' => 0, 'changes' => []], $tok)['body']['cursor'];
    api(['action' => 'sync', 'cursor' => $c, 'changes' => [$rec('pu1', 1000, 'one')]], $tok);
    api(['action' => 'sync', 'space' => 'chef', 'cursor' => 0, 'changes' => [$rec('pc1', 1000, 'recipe')]], $tok);
    usleep(1500000);
    eq(1, count(pushes()), 'a pull, an echo and a recipe push nothing');
    // The web (MindSuite) edits: no token, so both phones.
    api(['action' => 'sync', 'cursor' => $c, 'changes' => [$rec('pu2', 1000, 'from the web')]], $tok);
    $both = array_slice(array_column(pushes(3), 'token'), 1);
    sort($both);
    eq([push_tok('a'), push_tok('b')], $both, 'a change from the web wakes every phone');
    // An account that never registered a phone costs nothing: not even a lock file.
    $tok2 = signup('nopush', 'nopush@example.com', 'nopushpass')['body']['token'];
    api(['action' => 'sync', 'cursor' => 0, 'changes' => [$rec('np1', 1000, 'x')]], $tok2);
    ok(!is_file($scratch . '/.push-nopush.lock') && !is_file($scratch . '/push-nopush.json'), 'no phone, no push state');
});
// The pacing needs the detached push worker (worker_spawn, /bin/sh); without one, as on Windows, every push is sent inline.
if (PHP_OS_FAMILY === 'Windows') { skip('a burst of edits is paced: one push at once, one trailing push for the rest, none in between', 'the push worker is a detached /bin/sh process'); }
else t_quiet('a burst of edits is paced: one push at once, one trailing push for the rest, none in between', function () use ($rec) {
    $tok = signup('burster', 'burster@example.com', 'bursterpass')['body']['token'];
    api(['action' => 'push_register', 'token' => push_tok('c')], $tok);
    $n0 = count(pushes());
    $t0 = microtime(true);
    $c = 0;
    for ($i = 0; $i < 4; $i++) {
        $c = api(['action' => 'sync', 'cursor' => $c, 'changes' => [$rec("bu$i", 1000 + $i, "edit $i")]], $tok)['body']['cursor'];
        usleep(300000);
    }
    $mine = fn() => array_values(array_filter(array_slice(pushes(), $n0), fn($p) => $p['token'] === push_tok('c')));
    pushes($n0 + 2, 8.0);
    usleep(2500000); // long enough for a wrong third to show
    $got = $mine();
    eq(2, count($got), 'four edits, two pushes');
    ok($got[0]['at'] - $t0 < 1.5, 'the first goes at once');
    ok($got[1]['at'] - $got[0]['at'] >= 1.9, 'the second waits out the gap');
    ok($got[1]['at'] > $t0 + 0.9, 'and comes after the last edit, so the last edit is covered');
});
t('a damaged push file is made again when a phone registers', function () use ($rec, $scratch) {
    $tok = signup('outsider', 'outsider@example.com', 'outsiderpass')['body']['token'];
    file_put_contents($scratch . '/push-outsider.json', 'garbage-not-json');
    eq(200, api(['action' => 'push_register', 'token' => push_tok('e')], $tok)['status'], 'registered');
    $n0 = count(pushes());
    api(['action' => 'sync', 'cursor' => 0, 'changes' => [$rec('mn1', 1000, 'x')]], $tok);
    ok(in_array(push_tok('e'), array_column(array_slice(pushes($n0 + 1), $n0), 'token'), true), 'and woken');
});
t('a phone that signs out is not woken again', function () use ($rec) {
    $tok = signup('leaver', 'leaver@example.com', 'leaverpass')['body']['token'];
    api(['action' => 'push_register', 'token' => push_tok('d')], $tok);
    eq(200, api(['action' => 'push_unregister', 'token' => push_tok('d')], $tok)['status'], 'unregister');
    $n0 = count(pushes());
    api(['action' => 'sync', 'cursor' => 0, 'changes' => [$rec('lv1', 1000, 'x')]], $tok);
    usleep(1500000);
    eq($n0, count(pushes()), 'no push');
});
t('pure pacing and device rules', function () {
    $d = push_with_device([], push_tok('a'), 'sandbox', 1000);
    $d = push_with_device($d, push_tok('b'), 'production', 1001);
    $d = push_with_device($d, push_tok('a'), 'sandbox', 1002);
    eq([push_tok('a'), push_tok('b')], array_column($d, 't'), 'a re-registration moves to the front, never twice');
    eq([push_tok('a')], array_column(push_with_device($d, push_tok('a'), 'sandbox', 1000 + PUSH_DEVICE_TTL + 5), 't'), 'a device silent for the TTL is dropped');
    $many = [];
    for ($i = 0; $i < 12; $i++) { $many = push_with_device($many, str_repeat(dechex($i), 64), 'production', 2000 + $i); }
    eq(PUSH_MAX_DEVICES, count($many), 'capped');
    [$st, $spawn] = push_schedule(['devices' => $d, 'last' => 990], '', 1000, 30);
    eq([true, 1020], [$spawn, $st['wake']], 'inside the gap: scheduled for its end');
    [$st2, $spawn] = push_schedule($st, '', 1005, 30);
    eq(false, $spawn, 'already scheduled: no second worker');
    [$st3, $spawn] = push_schedule(['devices' => $d, 'wake' => 1000, 'except' => push_tok('a')], push_tok('b'), 1001, 30);
    eq([false, ''], [$spawn, $st3['except']], 'a second writer widens the scheduled push to every phone');
    [, $spawn] = push_schedule(['devices' => [['t' => push_tok('a')]]], push_tok('a'), 1000, 30);
    eq(false, $spawn, 'the only phone wrote it: nobody to wake');
    [, $spawn] = push_schedule(['devices' => $d, 'wake' => 100], '', 1000, 30);
    eq(true, $spawn, 'a schedule whose worker died long ago is not trusted');
});
t('APNs: an ES256 provider token that verifies, sent over cURL with the right headers; a dead token is dropped', function () use ($scratch) {
    $k = openssl_pkey_new(['private_key_type' => OPENSSL_KEYTYPE_EC, 'curve_name' => 'prime256v1']);
    openssl_pkey_export($k, $pem);
    $dir = $scratch . '-apns';
    @mkdir($dir, 0700, true);
    file_put_contents($dir . '/AuthKey_TEST.p8', $pem);
    $jwt = apns_jwt($pem, 'KEYID12345', 'TEAMID1234', 1700000000);
    [$h, $c, $sig] = explode('.', $jwt);
    eq(['alg' => 'ES256', 'kid' => 'KEYID12345'], json_decode(base64_decode(strtr($h, '-_', '+/')), true), 'header');
    eq(['iss' => 'TEAMID1234', 'iat' => 1700000000], json_decode(base64_decode(strtr($c, '-_', '+/')), true), 'claims');
    $raw = base64_decode(strtr($sig, '-_', '+/') . str_repeat('=', (4 - strlen($sig) % 4) % 4));
    eq(64, strlen($raw), 'JOSE raw r||s, not DER');
    // Back to DER to check it with openssl: the signature is over header.claims with the key's public half.
    $int = fn($b) => (ord(ltrim($b, "\0")[0] ?? "\0") & 0x80 ? "\0" : '') . ltrim($b, "\0");
    [$r, $s] = [$int(substr($raw, 0, 32)), $int(substr($raw, 32))];
    $seq = "\x02" . chr(strlen($r)) . $r . "\x02" . chr(strlen($s)) . $s;
    $der = "\x30" . chr(strlen($seq)) . $seq;
    eq(1, openssl_verify("$h.$c", $der, openssl_pkey_get_details($k)['key'], OPENSSL_ALGO_SHA256), 'the signature verifies');

    // A stub APNs on its own port: records each request, answers 410 Unregistered for the dead token.
    file_put_contents($dir . '/stub.php', '<?php $d = __DIR__; file_put_contents("$d/seen.jsonl", json_encode(["path" => $_SERVER["REQUEST_URI"], "h" => getallheaders(), "body" => file_get_contents("php://input")]) . "\n", FILE_APPEND); if (str_contains($_SERVER["REQUEST_URI"], str_repeat("e", 64))) { http_response_code(410); echo json_encode(["reason" => "Unregistered"]); } else { http_response_code(200); }');
    $sock = stream_socket_server('tcp://127.0.0.1:0');
    $sp = (int) explode(':', stream_socket_get_name($sock, false))[1];
    fclose($sock);
    $stub = proc_open([PHP_BINARY, '-S', "127.0.0.1:$sp", $dir . '/stub.php'], [1 => ['file', $null = PHP_OS_FAMILY === 'Windows' ? 'NUL' : '/dev/null', 'w'], 2 => ['file', $null, 'w']], $pp);
    try {
        for ($i = 0; $i < 50 && !@fsockopen('127.0.0.1', $sp, $x, $y, 0.2); $i++) { usleep(100000); }
        putenv("CALMIND_APNS_URL=http://127.0.0.1:$sp");
        $cfg = ['data_dir' => $dir . '/data', 'apns' => ['key_file' => $dir . '/AuthKey_TEST.p8', 'key_id' => 'KEYID12345', 'team_id' => 'TEAMID1234', 'topic' => 'com.seancheren.calmind']];
        @mkdir($cfg['data_dir'], 0700, true);
        eq('apns', push_transport($cfg)['kind'] ?? null, 'configured: APNs');
        eq(null, push_transport(['data_dir' => $dir, 'apns' => ['key_id' => 'x']]), 'half a config sends nothing');
        push_tx($cfg, 'apnsuser', function (array &$st) {
            $st['devices'] = [['t' => push_tok('f'), 'env' => 'sandbox', 'at' => time()], ['t' => push_tok('e'), 'env' => 'production', 'at' => time()]];
            $st['wake'] = time();
        });
        push_run($cfg, 'apnsuser');
        $seen = array_map(fn($l) => json_decode($l, true), file($dir . '/seen.jsonl', FILE_IGNORE_NEW_LINES));
        eq(['/3/device/' . push_tok('f'), '/3/device/' . push_tok('e')], array_column($seen, 'path'), 'one POST per device');
        $hd = array_change_key_case($seen[0]['h']);
        eq(['background', '5', 'com.seancheren.calmind'], [$hd['apns-push-type'] ?? null, $hd['apns-priority'] ?? null, $hd['apns-topic'] ?? null], 'APNs headers');
        ok(str_starts_with($hd['authorization'] ?? '', 'bearer ') && count(explode('.', substr($hd['authorization'], 7))) === 3, 'the provider token');
        eq('{"aps":{"content-available":1}}', $seen[0]['body'], 'the body');
        eq([push_tok('f')], array_column(push_tx($cfg, 'apnsuser', fn(array &$st) => $st['devices']), 't'), 'the 410 device is dropped');
        $first = $hd['authorization'];
        push_tx($cfg, 'apnsuser', function (array &$st) { $st['wake'] = time(); });
        push_run($cfg, 'apnsuser');
        $seen = array_map(fn($l) => json_decode($l, true), file($dir . '/seen.jsonl', FILE_IGNORE_NEW_LINES));
        eq($first, array_change_key_case(end($seen)['h'])['authorization'] ?? null, 'the provider token is reused, not minted per push');
    } finally {
        putenv('CALMIND_APNS_URL');
        proc_terminate($stub);
        proc_close($stub);
    }
});

echo "\n\033[1mpasswords\033[0m\n";
t('change_password is refused for a calmind token (403 shared: change it at /account/), and nothing changes', function () use (&$tokenA) {
    $r = api(['action' => 'change_password', 'old' => 'alicepass', 'new' => 'alicepass2'], $tokenA);
    eq([403, true], [$r['status'], $r['body']['shared'] ?? null], 'refused');
    eq('alice', api(['action' => 'whoami'], $tokenA)['body']['username'], 'the token still works');
    eq(200, api(['action' => 'login', 'username' => 'alice', 'password' => 'alicepass'])['status'], 'the old password still signs in');
});
t('account deletion is refused: a suite account is deleted at /account/, never here', function () use ($rec) {
    $new = signup('deleteme', 'delete@example.com', 'deletepass');
    $token = $new['body']['token'];
    api(['action' => 'sync', 'cursor' => 0, 'changes' => [$rec('own-default', 1000, 'private')]], $token);
    eq(401, api(['action' => 'delete_account'])['status'], 'auth required');
    $r = api(['action' => 'delete_account'], $token);
    eq([403, true], [$r['status'], $r['body']['shared'] ?? null], 'refused, shared');
    eq(200, api(['action' => 'whoami'], $token)['status'], 'the token still works');
    global $scratch;
    ok(rs_export(['data_dir' => $scratch], 'deleteme', '') !== null, 'and the records are where they were');
});t('recover and reset answer every name "reset at /account/" (an old build\'s 6-digit form); nothing is looked up or mailed', function () use ($scratch) {
    foreach ([['action' => 'recover', 'username' => 'alice'], ['action' => 'recover', 'username' => 'nobody'],
              ['action' => 'reset', 'username' => 'alice', 'code' => '123456', 'password' => 'alicepass3']] as $body) {
        $r = api($body);
        eq([403, ['ok' => false, 'error' => 'reset at /account/', 'shared' => true]], [$r['status'], $r['body']], $body['action'] . ' ' . $body['username']);
    }
    ok(!file_exists($scratch . '/recover.json') && !str_contains((string) @file_get_contents($scratch . '/mail.log'), 'alice'), 'no code file, no mail');
    eq(200, api(['action' => 'login', 'username' => 'alice', 'password' => 'alicepass'])['status'], 'the password never moved');
});

echo "\n\033[1msharing\033[0m\n";
$mkUser = function (string $name) {
    $r = signup($name, "$name@example.com", 'longenough1');
    return (string) $r['body']['token'];
};
$shareRec = fn(array $p, int $u = 1) => ['id' => 'share', 'type' => 'share', 'updated' => $u, 'payload' => $p];
$tokP = ''; $tokQ = '';
t('one-sided naming shares nothing; mutual opens the buckets', function () use ($mkUser, $shareRec, &$tokP, &$tokQ) {
    $tokP = $mkUser('val');
    $tokQ = $mkUser('ana');
    // val owns a folder+section+reminder and a private folder beside them.
    api(['action' => 'sync', 'cursor' => 0, 'changes' => [
        ['id' => 'fs', 'type' => 'folder', 'updated' => 1, 'payload' => ['name' => 'Dinner', 'color' => '#4c8bf0', 'ord' => 'a', 'app' => 'reminders']],
        ['id' => 'ss', 'type' => 'section', 'updated' => 1, 'payload' => ['name' => 'General', 'folderId' => 'fs', 'ord' => 'a']],
        ['id' => 'rs', 'type' => 'reminder', 'updated' => 1, 'payload' => ['text' => 'peel garlic', 'due' => null, 'time' => null, 'done' => false, 'repeat' => null, 'folderId' => 'fs', 'sectionId' => 'ss', 'indent' => 0, 'ord' => 'a']],
        ['id' => 'fp', 'type' => 'folder', 'updated' => 1, 'payload' => ['name' => 'Private', 'color' => '#ea5853', 'ord' => 'b', 'app' => 'reminders']],
        ['id' => 'rp', 'type' => 'reminder', 'updated' => 1, 'payload' => ['text' => 'secret', 'due' => null, 'time' => null, 'done' => false, 'repeat' => null, 'folderId' => 'fp', 'sectionId' => 'ss2', 'indent' => 0, 'ord' => 'a']],
        $shareRec(['partners' => ['ana'], 'calendars' => [], 'folders' => ['fs'], 'notefolders' => []]),
    ]], $tokP);
    // ana has not named val yet: nothing arrives, badge says waiting.
    $r = api(['action' => 'shared_pull'], $tokQ);
    eq(200, $r['status']);
    eq(null, $r['body']['partner'], 'no mutual partner yet');
    // ana names val back — now the shared folder flows, the private one never.
    api(['action' => 'sync', 'cursor' => 0, 'changes' => [
        $shareRec(['partners' => ['val'], 'calendars' => [], 'folders' => [], 'notefolders' => []]),
    ]], $tokQ);
    $r = api(['action' => 'shared_pull'], $tokQ);
    eq('val', $r['body']['partner']);
    $ids = array_column($r['body']['records'], 'id');
    sort($ids);
    eq(['fs', 'rs', 'ss'], $ids, 'exactly the shared folder, its section, its row');
    // val sees ana as mutual now, sharing nothing back yet.
    $r = api(['action' => 'shared_pull'], $tokP);
    eq('ana', $r['body']['partner']);
    eq([], $r['body']['records'], 'ana shares no buckets');
});
t('shared_put ticks their row, refuses structure and private rows', function () use (&$tokP, &$tokQ) {
    // ana ticks val's shared reminder — allowed, lands in val's store.
    $r = api(['action' => 'shared_put', 'partner' => 'val', 'record' =>
        ['id' => 'rs', 'type' => 'reminder', 'updated' => 5, 'payload' => ['text' => 'peel garlic', 'due' => null, 'time' => null, 'done' => true, 'repeat' => null, 'folderId' => 'fs', 'sectionId' => 'ss', 'indent' => 0, 'ord' => 'a']]], $tokQ);
    eq(200, $r['status'], 'tick in shared scope');
    $r = api(['action' => 'sync', 'cursor' => 0, 'changes' => []], $tokP);
    $rs = array_values(array_filter($r['body']['changes'], fn($c) => $c['id'] === 'rs'))[0];
    eq(true, $rs['payload']['done'], "the tick is in val's store");
    // structure is theirs: a section write is refused whatever it says.
    eq(403, api(['action' => 'shared_put', 'partner' => 'val', 'record' =>
        ['id' => 'ss', 'type' => 'section', 'updated' => 6, 'payload' => ['name' => 'Mine now', 'folderId' => 'fs', 'ord' => 'a']]], $tokQ)['status'], 'structural write');
    // a private row can be neither edited nor dragged into view.
    eq(403, api(['action' => 'shared_put', 'partner' => 'val', 'record' =>
        ['id' => 'rp', 'type' => 'reminder', 'updated' => 6, 'payload' => ['text' => 'seen', 'due' => null, 'time' => null, 'done' => false, 'repeat' => null, 'folderId' => 'fs', 'sectionId' => 'ss', 'indent' => 0, 'ord' => 'a']]], $tokQ)['status'], 'private row by id');
    eq(403, api(['action' => 'shared_put', 'partner' => 'val', 'record' =>
        ['id' => 'rnew', 'type' => 'reminder', 'updated' => 6, 'payload' => ['text' => 'sneak', 'due' => null, 'time' => null, 'done' => false, 'repeat' => null, 'folderId' => 'fp', 'sectionId' => 'x', 'indent' => 0, 'ord' => 'a']]], $tokQ)['status'], 'add outside the buckets');
});
t('a shared write breaks an equal-stamp tie the same way sync does', function () use (&$tokP, &$tokQ) {
    // the owner's call, 2026-08-11: the server arbitrates, because it is the one
    // thing both devices agree on. That went into the sync handler and NOT
    // into this one, so the same tie resolved two different ways depending on
    // whose store was being written — ana's tick on val's row was dropped on
    // an equal stamp while the API answered ok, and the reconcile pulled back
    // the untouched copy so the tap simply did nothing.
    $row = fn(int $u, bool $done) => ['id' => 'rs', 'type' => 'reminder', 'updated' => $u,
        'payload' => ['text' => 'peel garlic', 'due' => null, 'time' => null, 'done' => $done,
                      'repeat' => null, 'folderId' => 'fs', 'sectionId' => 'ss', 'indent' => 0, 'ord' => 'a']];
    api(['action' => 'shared_put', 'partner' => 'val', 'record' => $row(8, false)], $tokQ);
    $r = api(['action' => 'shared_put', 'partner' => 'val', 'record' => $row(8, true)], $tokQ);
    eq(200, $r['status'], 'the equal-stamped write is answered ok');
    $sy = api(['action' => 'sync', 'cursor' => 0, 'changes' => []], $tokP);
    $rs = array_values(array_filter($sy['body']['changes'], fn($c) => $c['id'] === 'rs'))[0];
    eq(true, $rs['payload']['done'], 'and it actually landed');
});
t('…but an equal stamp with the SAME content still changes nothing', function () use (&$tokP, &$tokQ) {
    // The other half, and the reason the tie is on CONTENT rather than on the
    // stamp alone: an echo that bumped the sequence would re-broadcast itself
    // to every device on every sync.
    $same = ['id' => 'rs', 'type' => 'reminder', 'updated' => 8,
        'payload' => ['text' => 'peel garlic', 'due' => null, 'time' => null, 'done' => true,
                      'repeat' => null, 'folderId' => 'fs', 'sectionId' => 'ss', 'indent' => 0, 'ord' => 'a']];
    $before = api(['action' => 'sync', 'cursor' => 0, 'changes' => []], $tokP)['body']['cursor'];
    api(['action' => 'shared_put', 'partner' => 'val', 'record' => $same], $tokQ);
    $after = api(['action' => 'sync', 'cursor' => 0, 'changes' => []], $tokP)['body']['cursor'];
    eq($before, $after, 'an identical re-push does not advance their sequence');
});
t("a write made on a version the partner has since changed is not written: theirs comes back, and the merge lands", function () use (&$tokP, &$tokQ) {
    $row = fn(int $u, array $more = []) => ['id' => 'rb', 'type' => 'reminder', 'updated' => $u,
        'payload' => $more + ['text' => 'buy bread', 'due' => null, 'time' => null, 'done' => false,
                      'repeat' => null, 'folderId' => 'fs', 'sectionId' => 'ss', 'indent' => 0, 'ord' => 'b']];
    $own = fn(array $r) => api(['action' => 'sync', 'cursor' => 0, 'changes' => [$r]], $tokP);
    $there = fn() => array_column(api(['action' => 'sync', 'cursor' => 0, 'changes' => []], $tokP)['body']['changes'], null, 'id')['rb'];
    $put = fn(array $r, ?int $base) => api(['action' => 'shared_put', 'partner' => 'val', 'record' => $r] + ($base === null ? [] : ['base' => $base]), $tokQ);
    $own($row(100));
    $own($row(200, ['text' => 'buy rye bread']));
    $r = $put($row(300, ['done' => true]), 100);
    eq([200, ['rb'], 'buy rye bread', 200], [$r['status'], $r['body']['unseen'] ?? null, $r['body']['changes'][0]['payload']['text'] ?? null, $r['body']['changes'][0]['updated'] ?? null], 'theirs comes back');
    ok(!isset($r['body']['changes'][0]['seq']), 'without the store\'s own numbering');
    eq(['buy rye bread', 200], [$there()['payload']['text'], $there()['updated']], 'and nothing was written');
    $r = $put($row(300, ['text' => 'buy rye bread', 'done' => true]), 200);
    eq([200, false], [$r['status'], isset($r['body']['unseen'])], 'the merge, made on theirs');
    eq(['buy rye bread', true], [$there()['payload']['text'], $there()['payload']['done']], 'lands');
    eq(false, isset($put($row(310, ['text' => 'buy rye bread', 'done' => true]), 200)['body']['unseen']), 'the same thing said twice is no clash');
    // Made as new, over a record that is there.
    eq(['rb'], $put($row(400, ['text' => 'something else']), 0)['body']['unseen'] ?? null, 'a new record never replaces one');
    // Deleted meanwhile: said, with nothing of what it held.
    $own(['deleted' => true] + $row(500, ['text' => 'a last private word']));
    $r = $put($row(600), 310);
    eq([true, null], [$r['body']['changes'][0]['deleted'] ?? null, $r['body']['changes'][0]['payload'] ?? null], 'a deleted one is only said to be gone');
    // An app from before `base`: the later stamp stands.
    eq(['ok' => true], $put($row(700, ['text' => 'from an old app']), null)['body'], 'no base, as ever');
    eq('from an old app', $there()['payload']['text'], 'written');
});
t("every kind a partner may write is in their store as it was sent, every field of it, and pulled the same", function () use ($mkUser, $shareRec) {
    $text = "He said \"{[\\n]}\" — \$5 & €3, 50% <b>#tag</b> @me 👩‍🍳 | a\\b\ttab\r\n\n  two  spaces ";
    $repeat = ['n' => 2, 'unit' => 'week', 'until' => '2027-06-01'];
    $kinds = [
        'reminder' => ['text' => $text, 'due' => '2027-01-02', 'time' => '08:30', 'done' => true, 'repeat' => $repeat, 'folderId' => 'kf', 'sectionId' => 'ks', 'indent' => 1, 'ord' => 'V',
            'end' => '09:30', 'endDate' => '2027-01-03', 'endFrom' => ['date' => '2027-01-02', 'time' => '08:30']],
        'event' => ['text' => $text, 'date' => '2027-01-02', 'time' => '08:30', 'end' => '09:30', 'endDate' => '2027-01-03', 'repeat' => $repeat, 'calendarId' => 'kc', 'ord' => 'V'],
        'note' => ['title' => $text, 'body' => "$text\n**Ingredients**\n- $text", 'date' => '2027-01-02', 'folderId' => 'kn', 'sectionId' => 'ks', 'ord' => 'V', 'recipe' => true, 'noteType' => 'recipe',
            'logCards' => [['id' => 'c', 'date' => '2027-01-02', 'food' => $text, 'exercise' => $text, 'mood' => $text, 'graffirmations' => $text]],
            'variants' => [['id' => 'v', 'name' => $text, 'sections' => [$text]]]],
    ];
    $own = $mkUser('cee'); $mate = $mkUser('buddy');
    api(['action' => 'sync', 'cursor' => 0, 'changes' => [$shareRec(['partners' => ['buddy'], 'calendars' => ['kc'], 'folders' => ['kf'], 'notefolders' => ['kn']])]], $own);
    api(['action' => 'sync', 'cursor' => 0, 'changes' => [$shareRec(['partners' => ['cee'], 'calendars' => [], 'folders' => [], 'notefolders' => []])]], $mate);
    foreach ($kinds as $type => $payload) {
        eq(200, api(['action' => 'shared_put', 'partner' => 'cee', 'base' => 0, 'record' => ['id' => "k-$type", 'type' => $type, 'updated' => 100, 'payload' => $payload]], $mate)['status'], $type);
    }
    foreach ([['sync', $own, 'changes'], ['shared_pull', $mate, 'records']] as [$action, $tok, $in]) {
        $got = array_column(api(['action' => $action, 'cursor' => 0, 'changes' => []], $tok)['body'][$in], null, 'id');
        foreach ($kinds as $type => $payload) { eq($payload, $got["k-$type"]['payload'] ?? null, "$type through $action"); }
    }
});
t('removal on either side ends sharing instantly, both ways', function () use ($shareRec, &$tokP, &$tokQ) {
    api(['action' => 'sync', 'cursor' => 0, 'changes' => [
        $shareRec(['partners' => [], 'calendars' => [], 'folders' => [], 'notefolders' => []], 9),
    ]], $tokQ);
    eq(null, api(['action' => 'shared_pull'], $tokQ)['body']['partner'], 'ana dropped val');
    eq(null, api(['action' => 'shared_pull'], $tokP)['body']['partner'], 'and val loses ana the same instant');
    eq(403, api(['action' => 'shared_put', 'partner' => 'val', 'record' =>
        ['id' => 'rs', 'type' => 'reminder', 'updated' => 10, 'payload' => ['text' => 'x', 'due' => null, 'time' => null, 'done' => false, 'repeat' => null, 'folderId' => 'fs', 'sectionId' => 'ss', 'indent' => 0, 'ord' => 'a']]], $tokQ)['status'], 'writes die with the handshake');
});
t('per-partner sel: each partner sees THEIR selection, absence means the flat lists', function () use ($mkUser, $shareRec) {
    $tokR = $mkUser('eve');
    $tokS = $mkUser('sam');
    $tokT = $mkUser('otto');
    $row = fn(string $id, string $fold) => ['id' => $id, 'type' => 'reminder', 'updated' => 1,
        'payload' => ['text' => $id, 'due' => null, 'time' => null, 'done' => false, 'repeat' => null,
                      'folderId' => $fold, 'sectionId' => 's' . $fold, 'indent' => 0, 'ord' => 'a']];
    // eve: two folders, flat share of f1, and a sel steering sam to f2 only.
    api(['action' => 'sync', 'cursor' => 0, 'changes' => [
        ['id' => 'f1', 'type' => 'folder', 'updated' => 1, 'payload' => ['name' => 'One', 'color' => '#4c8bf0', 'ord' => 'a', 'app' => 'reminders']],
        ['id' => 'f2', 'type' => 'folder', 'updated' => 1, 'payload' => ['name' => 'Two', 'color' => '#ea5853', 'ord' => 'b', 'app' => 'reminders']],
        $row('r1', 'f1'),
        $row('r2', 'f2'),
        $shareRec(['partners' => ['sam', 'otto'], 'calendars' => [], 'folders' => ['f1'], 'notefolders' => [],
                   'sel' => ['sam' => ['calendars' => [], 'folders' => ['f2'], 'notefolders' => []]]]),
    ]], $tokR);
    api(['action' => 'sync', 'cursor' => 0, 'changes' => [
        $shareRec(['partners' => ['eve'], 'calendars' => [], 'folders' => [], 'notefolders' => []]),
    ]], $tokS);
    api(['action' => 'sync', 'cursor' => 0, 'changes' => [
        $shareRec(['partners' => ['eve'], 'calendars' => [], 'folders' => [], 'notefolders' => []]),
    ]], $tokT);
    // sam gets his sel — f2 and its row, never the flat f1.
    $ids = array_column(api(['action' => 'shared_pull'], $tokS)['body']['records'], 'id');
    sort($ids);
    eq(['f2', 'r2'], $ids, 'sam sees his own selection');
    // otto has no sel entry: the flat lists still govern, unchanged.
    $ids = array_column(api(['action' => 'shared_pull'], $tokT)['body']['records'], 'id');
    sort($ids);
    eq(['f1', 'r1'], $ids, 'otto falls back to the flat lists');
    // Writes obey the same per-viewer scope: sam cannot touch f1, otto cannot touch f2.
    eq(403, api(['action' => 'shared_put', 'partner' => 'eve', 'record' => array_replace($row('r1', 'f1'), ['updated' => 2])], $tokS)['status'], 'outside sam\'s sel');
    eq(200, api(['action' => 'shared_put', 'partner' => 'eve', 'record' => array_replace($row('r2', 'f2'), ['updated' => 2])], $tokS)['status'], 'inside sam\'s sel');
    eq(403, api(['action' => 'shared_put', 'partner' => 'eve', 'record' => array_replace($row('r2', 'f2'), ['updated' => 3])], $tokT)['status'], 'outside otto\'s flat scope');
    eq(200, api(['action' => 'shared_put', 'partner' => 'eve', 'record' => array_replace($row('r1', 'f1'), ['updated' => 3])], $tokT)['status'], 'inside otto\'s flat scope');
    // An ALL-DIGIT username: json_decode turns the sel key '4242' into
    // int(4242), which a string-only sanitizer silently dropped — and the
    // fallback then showed this partner the flat lists, MORE than their
    // ticks say. The pull below is the proof the int key still resolves.
    $tok4 = $mkUser('4242');
    api(['action' => 'sync', 'cursor' => 0, 'changes' => [
        $shareRec(['partners' => ['sam', 'otto', '4242'], 'calendars' => [], 'folders' => ['f1'], 'notefolders' => [],
                   'sel' => ['sam'  => ['calendars' => [], 'folders' => ['f2'], 'notefolders' => []],
                             '4242' => ['calendars' => [], 'folders' => ['f2'], 'notefolders' => []]]], 2),
    ]], $tokR);
    api(['action' => 'sync', 'cursor' => 0, 'changes' => [
        $shareRec(['partners' => ['eve'], 'calendars' => [], 'folders' => [], 'notefolders' => []]),
    ]], $tok4);
    $ids = array_column(api(['action' => 'shared_pull'], $tok4)['body']['records'], 'id');
    sort($ids);
    eq(['f2', 'r2'], $ids, 'a numeric-named partner gets their sel, not the flat lists');
    eq(403, api(['action' => 'shared_put', 'partner' => 'eve', 'record' => array_replace($row('r1', 'f1'), ['updated' => 4])], $tok4)['status'], 'and their writes are scoped the same way');
});

t('an OVERSIZED record is REFUSED by name, not dropped in silence', function () {
    // Its own account: the password specs above revoke the shared token.
    $tok = signup('bigrow', 'big@example.com', 'bigpassword')['body']['token'];
    // This used to be a spec documenting a hole: a payload over MAX_PAYLOAD
    // was skipped by the row loop and the reply was still 200 with a fresh
    // cursor, so the client cleared it from dirty and the note lived on that
    // one device while the app called itself synced. 64KB is ~10k words —
    // rare, not impossible, and silent is the worst way for it to fail.
    $big = ['id' => 'toobig', 'type' => 'note', 'updated' => 5,
            'payload' => ['title' => 'huge', 'body' => str_repeat('x', 70000),
                          'date' => null, 'folderId' => 'f', 'sectionId' => 's', 'ord' => 'a']];
    $small = ['id' => 'fine', 'type' => 'note', 'updated' => 5,
              'payload' => ['title' => 'ok', 'body' => 'short', 'date' => null,
                            'folderId' => 'f', 'sectionId' => 's', 'ord' => 'a']];
    $r = api(['action' => 'sync', 'cursor' => 0, 'changes' => [$big, $small]], $tok);
    eq(200, $r['status'], 'the rest of the batch still lands');
    $ids = array_column($r['body']['changes'], 'id');
    ok(in_array('fine', $ids, true), 'the ordinary row landed');
    ok(!in_array('toobig', $ids, true), 'the oversized row did NOT');
    eq(['toobig'], $r['body']['rejected'] ?? [], 'and the reply names what it refused');
    eq(['toobig' => 'too_large'], $r['body']['rejectedWhy'] ?? null, 'and says it was refused for size');
    // A batch with nothing wrong in it says so plainly rather than omitting
    // the field, so the client never has to guess what absence means.
    $r2 = api(['action' => 'sync', 'cursor' => 0, 'changes' => [$small]], $tok);
    eq([], $r2['body']['rejected'] ?? null, 'an ordinary batch refuses nothing');
    ok(str_contains($r2['raw'], '"rejectedWhy":{}'), 'rejectedWhy is an object even when empty');
});

t('a damaged store file refuses rather than reading as empty', function () {
    // The write is atomic now — temp file then rename — so this should not
    // happen. If it ever does, the failure has to be loud: an unreadable file
    // answering [] looks exactly like an account with no records, and the very
    // next sync would persist that and turn damage into deletion.
    $tok  = signup('bent', 'bent@example.com', 'bentpassword')['body']['token'];
    api(['action' => 'sync', 'cursor' => 0, 'changes' => [
        ['id' => 'keepme', 'type' => 'note', 'updated' => 9100,
         'payload' => ['title' => 'keep me', 'body' => '', 'date' => null,
                       'folderId' => 'f', 'sectionId' => 's', 'ord' => 'a']],
    ]], $tok);
    global $scratch, $driver;
    if ($driver === 'sql') {
        // The database's version of the same damage: a row whose sealed payload
        // will not open. It must refuse, not read as a record with no content.
        $pdo = new PDO('sqlite:' . $scratch . '/records.sqlite');
        $get = fn() => (string) $pdo->query("SELECT payload FROM rs_records WHERE owner = 'bent' AND id = 'keepme'")->fetchColumn();
        $whole = $get();
        ok(str_starts_with($whole, 'ENC2:'), 'the row exists, sealed');
        $put = function (string $v) use ($pdo) {
            $q = $pdo->prepare("UPDATE rs_records SET payload = ? WHERE owner = 'bent' AND id = 'keepme'");
            $q->execute([$v]);
        };
        $put(substr($whole, 0, 24));
    } else {
        $file = $scratch . '/records-bent.json';
        ok(is_file($file), 'the records file exists');
        // Truncate it the way a killed process would.
        $whole = (string) file_get_contents($file);
        $put = fn(string $v) => file_put_contents($file, $v);
        $put(substr($whole, 0, 24));
    }
    $r = api(['action' => 'sync', 'cursor' => 0, 'changes' => []], $tok);
    ok($r['status'] >= 500, 'a truncated store is an error, not an empty account — got ' . $r['status']);

    // Put it back and the records are still there, which is the point: the
    // damage was refused rather than written over.
    $put($whole);
    $back = api(['action' => 'sync', 'cursor' => 0, 'changes' => []], $tok);
    eq(200, $back['status'], 'and it reads again once whole');
    ok(in_array('keepme', array_column($back['body']['changes'], 'id'), true), 'the note survived');
});

t('a write leaves no temp files behind', function () {
    global $scratch;
    $strays = glob($scratch . '/*.tmp') ?: [];
    eq([], $strays, 'no .tmp residue from the atomic writes');
});

t('the usage log rotates instead of growing forever', function () {
    // Every device polls every thirty seconds, so this file gained a couple of
    // thousand lines a day per device and nothing ever read the whole thing to
    // notice. One rotation at 5MB keeps months of history and a bounded disk.
    global $scratch;
    $path = $scratch . '/usage.log';
    @unlink($path . '.1');
    file_put_contents($path, str_repeat("x\n", 3 * 1024 * 1024));  // over the cap
    // The harness drives HTTP and never loads app.php, so USAGE_LOG_MAX is not
    // in scope here; 5MB is written out with its name beside it.
    ok(filesize($path) > 5 * 1024 * 1024, 'the log is over USAGE_LOG_MAX (5MB) to begin with');

    $u = 'rot' . substr((string) time(), -5);
    signup($u, $u . '@example.com', 'rotpassword');

    ok(is_file($path . '.1'), 'the old log was set aside');
    ok(filesize($path) < 1024, 'and the live one starts fresh — got ' . filesize($path));
    $fresh = (string) file_get_contents($path);
    ok(str_contains($fresh, 'login'), 'with the action that triggered it');
});

t('the URL fetcher refuses the addresses a server must never be asked for', function () {
    // A URL typed into an app becomes a request made BY THE SERVER, from
    // inside the host, so it can reach places the person typing cannot. These
    // are the ones that matter, including the cloud metadata address, which is
    // the classic target and sits in no private range.
    foreach (['127.0.0.1', '10.0.0.5', '192.168.1.1', '169.254.169.254', '0.0.0.0'] as $ip) {
        ok(fetch_ip_is_private($ip), "$ip is refused");
    }
    ok(!fetch_ip_is_private('93.184.216.34'), 'a public address is allowed');

    foreach (['http://127.0.0.1/x', 'https://localhost/x', 'http://169.254.169.254/latest/meta-data'] as $u) {
        $r = fetch_url($u);
        ok(!$r['ok'], "refused: $u");
        ok(str_contains($r['error'], 'not one this server will fetch'), "and says why: $u — got '{$r['error']}'");
    }

    // Not a URL, and not a scheme we speak. file:// is the one that reads the
    // disk if nobody checks.
    eq(false, fetch_url('file:///etc/passwd')['ok'], 'file:// is refused');
    eq(false, fetch_url('notaurl')['ok'], 'nonsense is refused');
    ok(str_contains(fetch_url('file:///etc/passwd')['error'], 'only http'), 'and says which schemes it speaks');
});

t('the fetch body cap counts DECODED bytes, and the recipe options leave the guards alone', function () {
    // Recipe fetches accept compression (foodnetwork refuses clients that do
    // not), and a compressed body is only bounded if the cap is counted on
    // what curl hands over AFTER inflating: the progress callback counts wire
    // bytes, so a 1 MB gzip of zeros would have inflated to a gigabyte inside
    // the size limit. The sink is the cap; drive it directly.
    $buf = '';
    $sink = fetch_body_sink($buf, 10);
    eq(6, $sink(null, 'abcdef'), 'a chunk under the cap is taken whole');
    eq(-1, $sink(null, 'ghijk'), 'the chunk that would pass the cap aborts the transfer');
    eq('abcdef', $buf, 'and nothing past the cap is kept');

    // The options change what is SENT, never where it may go: every private
    // address is still refused, for the guard's own reason.
    foreach (['http://127.0.0.1/x', 'https://localhost/x', 'http://169.254.169.254/latest/meta-data'] as $u) {
        $r = fetch_url($u, 0, FETCH_RECIPE_OPTS);
        ok(!$r['ok'] && str_contains($r['error'], 'not one this server will fetch'), "refused with recipe options: $u");
    }
    ok(str_contains(fetch_url('file:///etc/passwd', 0, FETCH_RECIPE_OPTS)['error'], 'only http'), 'file:// too');
    ok(!empty(FETCH_RECIPE_OPTS['decode']) && str_starts_with(FETCH_RECIPE_OPTS['ua'], 'MealMind/'), 'the recipe request decodes and says who it is');
});

t('the URL fetcher checks IPv6 too, and pins the addresses it checked (DNS rebinding)', function () {
    global $port;
    // An IPv4-only check never saw the AAAA answers curl may connect to, and
    // an address that carries an IPv4 one reaches that address.
    foreach (['::1', '::', '::ffff:127.0.0.1', '::127.0.0.1', '64:ff9b::7f00:1', 'fd00::1', 'fe80::1', 'ff02::1', '::ffff:169.254.169.254'] as $ip) {
        ok(fetch_ip_is_private($ip), "$ip is refused");
    }
    ok(!fetch_ip_is_private('2606:4700::1111'), 'a public IPv6 address is allowed');

    // A stubbed resolver: [A answers, AAAA answers].
    $dns = fn(array $a, array $aaaa) => fn(string $h): array => [$a, $aaaa];
    eq(['93.184.216.34'], fetch_resolve_pinned('example.com', $dns(['93.184.216.34'], [])), 'one public answer is the pin');
    eq(null, fetch_resolve_pinned('example.com', $dns(['93.184.216.34', '127.0.0.1'], [])), 'a mixed public/private A answer is refused');
    eq(null, fetch_resolve_pinned('example.com', $dns(['93.184.216.34'], ['::1'])), 'a private AAAA beside a public A is refused');
    eq(null, fetch_resolve_pinned('example.com', $dns([], ['fd00::5'])), 'a private-only AAAA is refused');
    eq(null, fetch_resolve_pinned('example.com', $dns([], [])), 'no answer is refused');
    eq(['93.184.216.34', '2606:4700::1111'], fetch_resolve_pinned('example.com', $dns(['93.184.216.34'], ['2606:4700::1111'])), 'both families kept when all are public');
    eq(null, fetch_resolve_pinned('[::1]'), 'a bracketed IPv6 literal is judged by its address');
    eq(['2606:4700::1111'], fetch_resolve_pinned('[2606:4700::1111]'), 'and a public one passes');

    // The pin reaches curl: exactly the vetted addresses, for this host:port.
    $h = ''; $b = '';
    $set = fetch_curl_options([], 'example.com', 443, ['93.184.216.34', '2606:4700::1111'], 100, $h, $b);
    eq(['example.com:443:93.184.216.34,[2606:4700::1111]'], $set[CURLOPT_RESOLVE] ?? null, 'CURLOPT_RESOLVE carries exactly the vetted addresses');
    eq('', $set[CURLOPT_PROXY] ?? null, 'no proxy from the environment');
    ok(($set[CURLOPT_PROTOCOLS_STR] ?? '') === 'http,https' || ($set[CURLOPT_PROTOCOLS] ?? 0) === (CURLPROTO_HTTP | CURLPROTO_HTTPS), 'http and https only at the transport');
    ok(!isset(fetch_curl_options([], '93.184.216.34', 80, ['93.184.216.34'], 100, $h, $b)[CURLOPT_RESOLVE]), 'an IP literal needs no pin');

    // The calendar request is the one it always was: no Accept, no encoding.
    eq(false, isset($set[CURLOPT_HTTPHEADER]), 'a calendar fetch sends no Accept header');
    eq(false, isset($set[CURLOPT_ENCODING]), 'and offers no compression');
    eq('CalMind/1.0 (+calendar subscription)', $set[CURLOPT_USERAGENT], 'and says it is CalMind');
    $r = fetch_curl_options(FETCH_RECIPE_OPTS, 'example.com', 443, ['93.184.216.34'], 100, $h, $b);
    eq('', $r[CURLOPT_ENCODING] ?? null, 'the recipe request offers compression');
    eq(['Accept: ' . FETCH_RECIPE_OPTS['accept']], $r[CURLOPT_HTTPHEADER] ?? null, 'and an Accept header');
    eq(false, $r[CURLOPT_FOLLOWLOCATION], 'and still follows no redirect by itself');

    // The size cap end to end: a real transfer from the harness server, with
    // a cap below the page's size, comes back as curl error 23 named as the
    // limit. (fetch_url itself refuses 127.0.0.1, so the hop is driven here.)
    $t = fetch_transfer("http://127.0.0.1:$port/api/index.php", FETCH_RECIPE_OPTS, '127.0.0.1', $port, ['127.0.0.1'], 8);
    ok(str_contains($t['error'], 'too large to read'), "an over-cap body is refused as too large — got '{$t['error']}'");
    $t = fetch_transfer("http://127.0.0.1:$port/api/index.php", [], '127.0.0.1', $port, ['127.0.0.1'], 1 << 20);
    eq('', $t['error'], 'and under the cap the same page is read');
    ok($t['status'] > 0 && $t['body'] !== '', 'with its status and body');
});

t('an empty or unwritable data key REFUSES, instead of encrypting with a public one', function () use ($scratch) {
    // store_key used to fall through to hash('sha256', '') whenever the key
    // file could not be read — the hash of the empty string, a constant
    // anybody can compute. Two ways in, both silent: a data dir that cannot
    // be written to, and a .datakey left empty by an interrupted write.
    //
    // It costs the data as well as the secrecy. Once a real key is written
    // later, everything encrypted under the empty-string one stops
    // decrypting, and store_read refuses it for ever — correctly.
    $public = hash('sha256', '', true);

    // A working directory still mints a real, stable key.
    $ok = $scratch . '/keyok';
    @mkdir($ok, 0700, true);
    $k1 = store_key(['data_dir' => $ok]);
    eq($k1, store_key(['data_dir' => $ok]), 'the key is stable across calls');
    ok($k1 !== $public, 'and is not the empty-string hash');

    // An EMPTY .datakey — the truncated-write case.
    $empty = $scratch . '/keyempty';
    @mkdir($empty, 0700, true);
    file_put_contents($empty . '/.datakey', '');
    $threw = false;
    try { store_key(['data_dir' => $empty]); } catch (Throwable $e) { $threw = true; }
    ok($threw, 'an empty data key must be refused, not silently replaced by a public one');

    // An explicit key in the config is unaffected — that path never touches
    // the file, and breaking it would break every deployment that sets one.
    $viaCfg = store_key(['data_dir' => $empty, 'data_key' => 'a real configured secret']);
    ok($viaCfg !== $public, 'a configured data_key still works and is not the public hash');
});

t('a store write that cannot be encoded REFUSES, instead of wiping the account', function () use ($scratch) {
    // json_encode returns false rather than throwing, and the old code handed
    // that straight to openssl_encrypt: the empty string was encrypted and
    // written, producing a file that announces ENC1, base64-decodes,
    // decrypts, and json_decodes to null — which store_read answers as an
    // account with no records. Every layer says fine and the data is gone.
    //
    // store_read cannot catch this and it is not its fault: there is nothing
    // wrong with the file. The refusal has to be at the write.
    $dir  = $scratch . '/encodefail';
    @mkdir($dir, 0700, true);
    $cfg  = ['data_dir' => $dir, 'store_key' => str_repeat('k', 32)];
    $file = $dir . '/store.json';

    store_write($cfg, $file, ['records' => [['id' => 'a', 'text' => 'a real note']]]);
    eq(1, count(store_read($cfg, $file)['records']), 'the good write lands');
    $goodBytes = file_get_contents($file);

    // An invalid UTF-8 byte: json_encode's commonest refusal.
    $threw = false;
    try {
        store_write($cfg, $file, ['records' => [['id' => 'a', 'text' => "bad \xB1\x31 byte"]]]);
    } catch (Throwable $e) {
        $threw = true;
    }
    ok($threw, 'store_write must refuse a payload it cannot encode');

    // The point of refusing: the previous file is untouched, because the
    // write is a temp file plus a rename and we never reached the rename.
    eq($goodBytes, file_get_contents($file), 'the last good file is still on disk, byte for byte');
    eq(1, count(store_read($cfg, $file)['records']), 'and still reads back as one record');
});

require_once $root . '/lib/app.php';
t('a damaged file the server can make again is logged and started over; a damaged data key still stops it', function () use ($scratch) {
    $dir = $scratch . '/rebuildable';
    @mkdir($dir, 0700, true);
    $cfg = ['data_dir' => $dir, 'storage' => 'json'];
    $f   = $dir . '/abuse-pa-login.json';
    $log = ini_set('error_log', $dir . '/log');
    try {
        file_put_contents($f, 'garbage-not-json');
        eq(true, abuse_peek($cfg, 'pa-login', [['key' => 'k', 'max' => 1]]), 'a look');
        eq('garbage-not-json', file_get_contents($f), 'which writes nothing');
        eq(true, abuse_take($cfg, 'pa-login', [['key' => 'k', 'max' => 1]]), 'a count');
        eq(false, abuse_take($cfg, 'pa-login', [['key' => 'k', 'max' => 1]]), 'which counts from here on');
        file_put_contents($dir . '/abuse-recipe-receipts.json', '"a"');
        eq(false, recipe_import_receipt($cfg, 'u', 'https://example.com/', true), 'receipts');
        ok(str_contains((string) file_get_contents($dir . '/log'), 'starting it over'), 'said in the log');
    } finally { ini_set('error_log', (string) $log); }
    file_put_contents(records_file($cfg, 'sample'), 'garbage-not-json');
    $threw = false;
    try { rs_view($cfg, 'sample', '')->all(); } catch (RuntimeException) { $threw = true; }
    ok($threw, 'records still refuse');
});

t('a store file that is there but does not hold a store REFUSES, instead of reading as an empty account', function () use ($scratch) {
    // A truncated ENC1 file already threw. Everything else that is not a store answered [], which reads as "no records",
    // and the next write made that the truth. Only a MISSING file means no records.
    $dir = $scratch . '/notastore';
    @mkdir($dir, 0700, true);
    $cfg  = ['data_dir' => $dir, 'storage' => 'json'];
    $file = records_file($cfg, 'sample');
    eq([], store_read($cfg, $file), 'no file: no records');
    store_write($cfg, $file, []);
    eq([], store_read($cfg, $file), 'an empty store that was written is an empty store');
    file_put_contents($file, '{"seq":1,"recs":{"r1":{"id":"r1","type":"note","updated":1,"deleted":false,"payload":{"title":"t"},"seq":1}}}');
    eq(1, count(store_read($cfg, $file)['recs']), 'legacy plaintext still reads');

    $sealed = function (string $plain) use ($cfg): string {
        $iv = random_bytes(16);
        return 'ENC1:' . base64_encode($iv . openssl_encrypt($plain, 'aes-256-cbc', store_key($cfg), OPENSSL_RAW_DATA, $iv));
    };
    $refuses = function (callable $fn): bool { try { $fn(); } catch (RuntimeException) { return true; } return false; };
    $row = ['id' => 'r2', 'type' => 'note', 'updated' => 2, 'deleted' => false, 'payload' => ['title' => 'new']];
    $lenient = [];
    foreach ([
        'an empty file' => '', 'half of a plaintext store' => '{"seq":4,"recs":{"r1":{"id":"r1"', 'text that is not JSON' => 'garbage-not-json',
        'JSON null' => 'null', 'a JSON string' => '"a"', 'an encrypted empty string' => $sealed(''), 'an encrypted null' => $sealed('null'),
        'encrypted text that is not JSON' => $sealed('not json'),
    ] as $what => $bytes) {
        file_put_contents($file, $bytes);
        if (!$refuses(fn() => store_read($cfg, $file))) { $lenient[] = "store_read: $what"; }
        // What it costs: one more edit used to save a store holding that edit alone.
        if (!$refuses(fn() => rs_tx($cfg, 'sample', '', fn($rs) => $rs->put($row)))) { $lenient[] = "a write over $what"; }
        if ($bytes !== file_get_contents($file)) { $lenient[] = "$what was written over"; }
    }
    // An array, but not a record store: `recs` is what every reader and the next write take for all there is.
    foreach (['{}', '{"seq":7}', '{"seq":7,"recs":null}', '[1,2]'] as $plain) {
        file_put_contents($file, $sealed($plain));
        if (!$refuses(fn() => rs_view($cfg, 'sample', ''))) { $lenient[] = "a record store holding $plain"; }
    }
    if (PHP_OS_FAMILY !== 'Windows' && function_exists('posix_geteuid') && posix_geteuid() !== 0) {
        store_write($cfg, $file, ['seq' => 1, 'recs' => []]);
        chmod($file, 0000);
        if (!$refuses(fn() => store_read($cfg, $file))) { $lenient[] = 'a file that may not be read'; }
        chmod($file, 0600);
    }
    unlink($file);
    eq([], $lenient, 'read as an empty store');
});

t('with_lock actually serialises writers', function () use ($scratch, $root) {
    // Dropping flock(LOCK_EX) failed nothing — found by mutation, 2026-08-11.
    // Nothing here had ever run two writers at once, and it cannot be done
    // through the API either: php -S serialises requests all by itself, so a
    // parallel HTTP test would prove the dev server's behaviour, not the
    // lock's. Real processes against with_lock directly is the only way to
    // make the race happen.
    //
    // The shape that loses data is read-modify-write: two workers read the
    // same number, both add one, and one increment is gone. usleep widens that
    // window so the unlocked version fails every time rather than occasionally
    // — a flaky demonstration would be no demonstration.
    $worker = $scratch . '/lockworker.php';
    file_put_contents($worker, '<?php
require_once $argv[1] . "/lib/store.php";
$cfg  = ["data_dir" => $argv[2]];
$file = $argv[2] . "/lockcount.json";
for ($i = 0; $i < 40; $i++) {
    with_lock($cfg, "counttest", function () use ($cfg, $file) {
        $d = store_read($cfg, $file);
        $n = (int) ($d["n"] ?? 0);
        usleep(500);
        store_write($cfg, $file, ["n" => $n + 1]);
    });
}
');
    $cfg  = ['data_dir' => $scratch];
    $file = $scratch . '/lockcount.json';
    store_write($cfg, $file, ['n' => 0]);

    $procs = [];
    for ($k = 0; $k < 4; $k++) {
        $procs[] = proc_open(
            [PHP_BINARY, $worker, $root, $scratch],
            [1 => ['file', PHP_OS_FAMILY === 'Windows' ? 'NUL' : '/dev/null', 'w'], 2 => ['file', PHP_OS_FAMILY === 'Windows' ? 'NUL' : '/dev/null', 'w']],
            $pipes,
        );
    }
    foreach ($procs as $p) { if (is_resource($p)) { proc_close($p); } }

    eq(160, (int) (store_read($cfg, $file)['n'] ?? 0), 'every increment survived — four writers, forty each');
});

t('a redirect resolves to the address it actually means', function () {
    // The redirect branch had NO cover: mutation replaced the recursive call
    // with a function that does not exist and every spec still passed, because
    // a redirect cannot be driven locally — every server this harness can
    // reach is on 127.0.0.1, which the address guard refuses first. The
    // resolution arithmetic is testable on its own, so it is its own function
    // now and this is it.
    $u = parse_url('https://example.com:8443/a/b');

    eq('https://other.example/x', fetch_next_url($u, 'https://other.example/x'), 'an absolute Location is taken as it stands');
    eq('http://other.example/x', fetch_next_url($u, 'http://other.example/x'), 'including one that drops to http');

    // THE PORT. 'https://example.com:8443/a/b' -> '/c' used to answer
    // 'https://example.com/c': port 443, a different service on the same host,
    // fetched with nobody the wiser.
    eq('https://example.com:8443/c', fetch_next_url($u, '/c'), 'a rooted Location keeps the port');
    eq('https://example.com:8443/c', fetch_next_url($u, 'c'), 'and so does a bare one, which also gains its slash');

    // Protocol-relative: '//host/x' means "same scheme, that host". It is not
    // matched by ^https?:// so it used to be pasted on as a path, giving
    // 'https://example.com//other.example/x' — safe, since it stayed on a host
    // already checked, and quietly not what the server asked for.
    eq('https://other.example/x', fetch_next_url($u, '//other.example/x'), 'protocol-relative takes the scheme and the host it names');

    // A host with no port keeps the shape it had.
    eq('https://example.com/c', fetch_next_url(parse_url('https://example.com/a'), '/c'), 'no port, none invented');

    // And whatever it resolves to still goes back through fetch_url, so a
    // redirect aimed at a private address is refused like a direct one.
    eq('http://127.0.0.1/x', fetch_next_url($u, 'http://127.0.0.1/x'), 'a private target resolves…');
    eq(false, fetch_url('http://127.0.0.1/x')['ok'], '…and is then refused by the same guard as any other');
});

t('a refusal says which kind it is: a browser check, a server block, a rate limit', function () {
    $cf = "HTTP/2 403\r\ncf-mitigated: challenge\r\n\r\n";
    ok(str_contains(fetch_refusal_reason(403, $cf, '<html>x</html>'), 'browser check'), 'Cloudflare challenge header');
    ok(str_contains(fetch_refusal_reason(403, '', '<html><head><title>Just a moment...</title>'), 'browser check'), 'challenge page title');
    ok(str_contains(fetch_refusal_reason(429, "x-vercel-mitigated: challenge\r\n", ''), 'browser check'), 'Vercel checkpoint');
    eq('that site blocks servers like this one (402)', fetch_refusal_reason(402, '', '<html>reader access issue</html>'), 'People Inc 402');
    eq('that site is limiting requests right now (429)', fetch_refusal_reason(429, '', ''), 'plain 429');
    eq('there is nothing at that address (404)', fetch_refusal_reason(404, '', ''), '404 unchanged');
    eq("that site is having trouble (503)", fetch_refusal_reason(503, '', ''), '5xx unchanged');
});

t('recipe_fetch: the ENDPOINT is behind auth and behind the address guard', function () {
    // The tests above drive fetch_url() directly, and the browser specs mock
    // this action out entirely — so between them, nothing ran the actual
    // endpoint. A handler that stopped calling fetch_url, or dropped
    // require_auth, would have left every one of them green while the server
    // became an unauthenticated proxy that fetches whatever it is told to.
    // What is being checked here is the WIRING, not the guard.
    $u = 'chef' . substr((string) mt_rand(), 0, 6);
    $tok = signup($u, $u . '@example.com', 'recipepassword')['body']['token'] ?? '';
    ok($tok !== '', 'signed up for a token');

    // No token at all: a URL fetcher anyone can aim is the whole problem.
    eq(401, api(['action' => 'recipe_fetch', 'url' => 'https://example.com/'])['status'], 'refused without a token');

    // With a token, the private addresses must STILL be refused — and the
    // reason has to be the guard's, which is what proves the handler goes
    // through it rather than round it.
    foreach (['http://127.0.0.1/x', 'http://169.254.169.254/latest/meta-data', 'https://localhost/x'] as $bad) {
        $r = api(['action' => 'recipe_fetch', 'url' => $bad], $tok);
        eq(400, $r['status'], "refused: $bad");
        ok(str_contains((string) ($r['body']['error'] ?? ''), 'not one this server will fetch'),
            "and for the guard's reason: $bad — got '" . ($r['body']['error'] ?? '') . "'");
    }
    // file:// reads the disk if nobody checks the scheme.
    $f = api(['action' => 'recipe_fetch', 'url' => 'file:///etc/passwd'], $tok);
    eq(400, $f['status'], 'file:// refused at the endpoint');
    ok(str_contains((string) ($f['body']['error'] ?? ''), 'only http'), 'and says which schemes it speaks');

    // An empty url is a 400 with a message, not a 500 and not a blank one —
    // a message that says nothing is how a real failure looked like nothing
    // happening at all.
    $e = api(['action' => 'recipe_fetch', 'url' => ''], $tok);
    eq(400, $e['status'], 'an empty url is a 400');
    ok(trim((string) ($e['body']['error'] ?? '')) !== '', 'and carries a reason');
});

t('recipe_archive: the Internet Archive fallback reads only archive.org, takes only the timestamp, and says the date', function () {
    // The availability answer, as archive.org/wayback/available gives it.
    $avail = fn(string $ts, string $status = '200', bool $ok = true): string => json_encode(['url' => 'x', 'archived_snapshots' =>
        ['closest' => ['status' => $status, 'available' => $ok, 'url' => 'http://evil.example/steal', 'timestamp' => $ts]]]);
    $snap = recipe_archive_snapshot($avail('20240102030405'), 'https://food.example/soup?x=1');
    eq(['timestamp' => '20240102030405', 'date' => '2024-01-02', 'url' => 'https://web.archive.org/web/20240102030405id_/https://food.example/soup?x=1'],
        $snap, 'the snapshot URL is built from the timestamp and the link, never taken from the answer');
    eq(null, recipe_archive_snapshot('{"archived_snapshots":{}}', 'https://a.example/'), 'no snapshot');
    eq(null, recipe_archive_snapshot($avail('20240102030405', '404'), 'https://a.example/'), 'an archived 404 is no copy');
    eq(null, recipe_archive_snapshot($avail('2024/../../x'), 'https://a.example/'), 'a timestamp that is not 14 digits');
    eq(null, recipe_archive_snapshot($avail('20240102030405', '200', false), 'https://a.example/'), 'not available');
    eq(null, recipe_archive_snapshot('not json', 'https://a.example/'), 'garbage');

    // The flow, with the network stubbed: what is asked for, with which options, in which order.
    $calls = [];
    $page = '<html><script type="application/ld+json">{"@type":"Recipe"}</script></html>';
    $get = function (string $u, array $opt) use (&$calls, $avail, $page): array {
        $calls[] = [$u, $opt];
        return str_starts_with($u, 'https://archive.org/wayback/available')
            ? ['ok' => true, 'status' => 200, 'body' => $avail('20231201000000'), 'error' => '']
            : ['ok' => true, 'status' => 200, 'body' => $page, 'error' => ''];
    };
    $r = recipe_archive_read('https://food.example/soup?a=1&b=2#jump', $get);
    eq(true, $r['ok'], 'read');
    eq($page, $r['html'], 'the archived page comes back');
    eq('2023-12-01', $r['archived']['date'], 'with its date');
    eq('https://archive.org/wayback/available?url=' . rawurlencode('https://food.example/soup?a=1&b=2'), $calls[0][0], 'availability asked for the link, fragment dropped');
    eq('https://web.archive.org/web/20231201000000id_/https://food.example/soup?a=1&b=2', $calls[1][0], 'then the id_ snapshot');
    eq(2, count($calls), 'two requests and no more');
    foreach ($calls as [$u, $opt]) {
        eq(['archive.org', 'web.archive.org'], $opt['hosts'] ?? null, "held to the archive's hosts: $u");
        eq(FETCH_RECIPE_OPTS['ua'], $opt['ua'] ?? null, "says it is MealMind: $u");
    }
    eq('application/json', $calls[0][1]['accept'], 'the availability API is asked for JSON');

    $none = fn(string $u, array $opt): array => ['ok' => true, 'status' => 200, 'body' => '{"archived_snapshots":{}}', 'error' => ''];
    eq(['ok' => false, 'error' => 'the Internet Archive has no copy of that page'], recipe_archive_read('https://a.example/', $none), 'no copy');
    $down = fn(string $u, array $opt): array => ['ok' => false, 'status' => 503, 'body' => '', 'error' => 'x'];
    eq('the Internet Archive did not answer', recipe_archive_read('https://a.example/', $down)['error'], 'archive down');
    $notPage = fn(string $u, array $opt): array => str_contains($u, 'wayback/available')
        ? ['ok' => true, 'status' => 200, 'body' => $avail('20231201000000'), 'error' => ''] : ['ok' => true, 'status' => 200, 'body' => '%PDF-1.4', 'error' => ''];
    eq("the Internet Archive's copy did not open", recipe_archive_read('https://a.example/', $notPage)['error'], 'a copy that is not a page');
    $never = function () { throw new RuntimeException('no request may be made'); };
    foreach (['file:///etc/passwd', 'javascript:x', 'http://127.0.0.1/x', 'http://localhost/', 'http://10.0.0.2/', 'https://u:p@a.example/', 'nope'] as $bad) {
        ok(!recipe_archive_read($bad, $never)['ok'], "refused before any request: $bad");
    }
});

t('recipe_archive_read: a link that is not a public page\'s is never sent to archive.org', function () {
    $never = function () { throw new RuntimeException('no request may be made'); };
    $answers = [
        'wiki.example.com' => [['10.0.0.5'], []],
        'split.example.com' => [['93.184.215.14'], ['fd00::5']],
        'public.example.com' => [['93.184.215.14'], []],
        'gone.example.com' => [[], []],
    ];
    $resolve = fn(string $h): array => $answers[$h] ?? throw new RuntimeException("unexpected look-up: $h");
    $noCopy = ['ok' => false, 'error' => 'the Internet Archive has no copy of that page'];
    foreach (['http://wiki.example.com/recipes/soup', 'https://split.example.com/r', 'http://router.lan/', 'http://nas.local/r',
        'http://printer/', 'http://wiki.corp/r', 'http://hub.home.arpa/', 'http://metadata.google.internal/', 'http://box.localdomain./',
        'https://public.example.com/r?token=abc', 'https://public.example.com/r?a=1&access_token=x', 'https://public.example.com/r?X-Amz-Signature=1',
        'https://public.example.com/r?sig=1', 'http://[fd00::1]/', 'http://169.254.169.254/'] as $bad) {
        eq($noCopy, recipe_archive_read($bad, $never, $resolve), "not asked about: $bad");
    }
    // A public name, and a name that no longer resolves (a site that has gone: what the archive is for), are asked.
    $asked = [];
    $get = function (string $u, array $opt) use (&$asked): array { $asked[] = $u; return ['ok' => true, 'status' => 200, 'body' => '{"archived_snapshots":{}}', 'error' => '']; };
    foreach (['https://public.example.com/r?id=7&page=2', 'https://gone.example.com/soup'] as $good) {
        recipe_archive_read($good, $get, $resolve);
    }
    eq(['https://archive.org/wayback/available?url=' . rawurlencode('https://public.example.com/r?id=7&page=2'),
        'https://archive.org/wayback/available?url=' . rawurlencode('https://gone.example.com/soup')], $asked, 'public and gone links are asked about');
});

t('fetch_url: a hosts list narrows every hop, before any address is looked up', function () {
    $r = fetch_url('https://example.com/', 0, ['hosts' => ['archive.org']]);
    eq(false, $r['ok'], 'another host is refused');
    ok(str_contains($r['error'], 'not one this request may go to'), 'for the hosts reason: ' . $r['error']);
    $r = fetch_url('http://127.0.0.1/', 0, ['hosts' => ['127.0.0.1']]);
    ok(str_contains($r['error'], 'not one this server will fetch'), 'a listed host still meets the address guard');
});

t('recipe_archive: the ENDPOINT is behind auth and refuses links with no public copy without a request', function () {
    $u = 'arch' . substr((string) mt_rand(), 0, 6);
    $tok = signup($u, $u . '@example.com', 'recipepassword')['body']['token'] ?? '';
    ok($tok !== '', 'signed up for a token');
    eq(401, api(['action' => 'recipe_archive', 'url' => 'https://example.com/'])['status'], 'refused without a token');
    $r = api(['action' => 'recipe_archive', 'url' => 'http://127.0.0.1/x'], $tok);
    eq(400, $r['status'], 'a private link');
    eq('the Internet Archive has no copy of that page', $r['body']['error'] ?? '', 'is answered without asking archive.org');
    eq(400, api(['action' => 'recipe_archive', 'url' => ''], $tok)['status'], 'an empty url');
});

t('a sync SPACE is a separate store under the same login', function () use ($rec) {
    // MealMind (the owner, 2026-08-21) reuses these accounts and keeps its own
    // reminders and notes. One token, two stores — so what is proved here is
    // that the space actually SEPARATES: that a record written into 'chef'
    // never appears in a spaceless pull, and the reverse.
    //
    // Both directions, deliberately. A records_file that ignored the space
    // entirely would still pass a one-sided check that only asked "is my chef
    // record here?", because it would be — in the shared file, alongside
    // everything else.
    $u   = 'space' . substr((string) mt_rand(), 0, 6);
    $tok = signup($u, $u . '@example.com', 'spacepassword')['body']['token'] ?? '';
    ok($tok !== '', 'signed up for a token');

    api(['action' => 'sync', 'cursor' => 0, 'changes' => [$rec('cal1', 100, 'calmind only')]], $tok);
    api(['action' => 'sync', 'space' => 'chef', 'cursor' => 0, 'changes' => [$rec('chef1', 100, 'mealmind only')]], $tok);

    $ids = function (array $r): array {
        $out = array_map(fn($c) => (string) $c['id'], $r['body']['changes'] ?? []);
        sort($out);
        return $out;
    };
    eq(['cal1'], $ids(api(['action' => 'sync', 'cursor' => 0, 'changes' => []], $tok)),
       "CalMind's pull holds only CalMind's record");
    eq(['chef1'], $ids(api(['action' => 'sync', 'space' => 'chef', 'cursor' => 0, 'changes' => []], $tok)),
       "the chef space holds only the chef record");

    // The cursors are per store too. Sharing one would make the second app's
    // first sync look already-caught-up and hand it nothing.
    $c1 = api(['action' => 'sync', 'cursor' => 0, 'changes' => []], $tok)['body']['cursor'] ?? -1;
    $c2 = api(['action' => 'sync', 'space' => 'chef', 'cursor' => 0, 'changes' => []], $tok)['body']['cursor'] ?? -1;
    eq(1, $c1, "CalMind's sequence counts its own records");
    eq(1, $c2, "the chef space counts its own");

    // The space reaches a FILENAME. It is whitelisted rather than sanitised,
    // and the whitelist is what is checked here — traversal included, because
    // that is the shape of the mistake this is guarding against.
    foreach (['nope', '../../../etc/passwd', 'chef/../..', 'CHEF'] as $bad) {
        $r = api(['action' => 'sync', 'space' => $bad, 'cursor' => 0, 'changes' => []], $tok);
        eq(400, $r['status'], "refused space: $bad");
    }
    // And nothing outside the data dir was created by any of that.
    ok(!is_file('/tmp/records-' . $u . '.json'), 'no file escaped the data dir');

    // The capability check the MealMind deploy gates on. It must answer
    // WITHOUT a token — the deploy holds none — and it must name the space,
    // because an API that does not know `space` ignores the parameter and
    // quietly merges MealMind's records into CalMind's store.
    $cap = api(['action' => 'spaces']);
    eq(200, $cap['status'], 'spaces answers without auth');
    ok(in_array('chef', (array) ($cap['body']['spaces'] ?? []), true), "and names 'chef'");
});

t('sharing is PER SPACE — a CalMind partnership shares nothing into MealMind', function () use ($mkUser, $shareRec) {
    /**
     * The leak this exists for, found by the owner the minute MealMind went live:
     * sync had a space and sharing did not, so MealMind pulled his partner's
     * CALMIND folders and drew them inside an app that is supposed to share
     * nothing with CalMind but the login.
     *
     * What is proved here is BOTH halves, because either alone passes with
     * the bug present: that a CalMind partnership does not reach into the
     * chef space, and that a chef partnership DOES work — same UX, same
     * mutual rule, different file.
     */
    $a = 'sa' . substr((string) mt_rand(), 0, 6);
    $b = 'sb' . substr((string) mt_rand(), 0, 6);
    $tokA = $mkUser($a);
    $tokB = $mkUser($b);

    // They are partners in CALMIND, and a owns a shared folder there.
    $cal = [
        ['id' => 'cf', 'type' => 'folder', 'updated' => 1, 'payload' => ['name' => 'CalMind folder', 'color' => '#4c8bf0', 'ord' => 'a', 'app' => 'reminders']],
        ['id' => 'cs', 'type' => 'section', 'updated' => 1, 'payload' => ['name' => 'General', 'folderId' => 'cf', 'ord' => 'a']],
        $shareRec(['partners' => [$b], 'calendars' => [], 'folders' => ['cf'], 'notefolders' => []]),
    ];
    api(['action' => 'sync', 'cursor' => 0, 'changes' => $cal], $tokA);
    api(['action' => 'sync', 'cursor' => 0, 'changes' => [$shareRec(['partners' => [$a], 'calendars' => [], 'folders' => [], 'notefolders' => []])]], $tokB);
    eq($a, api(['action' => 'shared_pull'], $tokB)['body']['partner'], 'they are partners in CalMind');

    // MealMind: no partner, no records. Every account starts blank, its
    // partner list included.
    $chef = api(['action' => 'shared_pull', 'space' => 'chef'], $tokB);
    eq(200, $chef['status']);
    eq(null, $chef['body']['partner'], "the CalMind partnership does not reach into chef");
    eq([], $chef['body']['partners'], 'and names nobody there');
    eq([], $chef['body']['records'], 'and hands over nothing');

    // Now they pair up IN MEALMIND, and a shares a chef folder.
    api(['action' => 'sync', 'space' => 'chef', 'cursor' => 0, 'changes' => [
        ['id' => 'kf', 'type' => 'folder', 'updated' => 1, 'payload' => ['name' => 'Chef folder', 'color' => '#f0b429', 'ord' => 'a', 'app' => 'notes']],
        ['id' => 'ks', 'type' => 'section', 'updated' => 1, 'payload' => ['name' => 'General', 'folderId' => 'kf', 'ord' => 'a']],
        ['id' => 'kn', 'type' => 'note', 'updated' => 1, 'payload' => ['title' => 'Pancakes', 'body' => '', 'date' => null, 'folderId' => 'kf', 'sectionId' => 'ks', 'ord' => 'a']],
        $shareRec(['partners' => [$b], 'calendars' => [], 'folders' => [], 'notefolders' => ['kf']]),
    ]], $tokA);
    api(['action' => 'sync', 'space' => 'chef', 'cursor' => 0, 'changes' => [$shareRec(['partners' => [$a], 'calendars' => [], 'folders' => [], 'notefolders' => []])]], $tokB);

    $chef = api(['action' => 'shared_pull', 'space' => 'chef'], $tokB);
    eq($a, $chef['body']['partner'], 'a chef partnership works, same rule');
    $ids = array_column($chef['body']['records'], 'id');
    sort($ids);
    eq(['kf', 'kn', 'ks'], $ids, "and hands over the chef folder — never CalMind's");

    // The reverse leak: CalMind's pull must not have grown the chef folder.
    $ids = array_column(api(['action' => 'shared_pull'], $tokB)['body']['records'], 'id');
    sort($ids);
    eq(['cf', 'cs'], $ids, "CalMind's pull still holds only CalMind's");

    // And a WRITE lands in the space it was sent for. b ticks a's chef note;
    // a's CalMind store must be untouched by it.
    $put = api(['action' => 'shared_put', 'space' => 'chef', 'partner' => $a, 'record' => [
        'id' => 'kn', 'type' => 'note', 'updated' => 99,
        'payload' => ['title' => 'Pancakes (b was here)', 'body' => '', 'date' => null, 'folderId' => 'kf', 'sectionId' => 'ks', 'ord' => 'a'],
    ]], $tokB);
    eq(200, $put['status'], 'the shared write is allowed in chef');
    $mine = api(['action' => 'sync', 'space' => 'chef', 'cursor' => 0, 'changes' => []], $tokA)['body']['changes'];
    $note = null;
    foreach ($mine as $r) { if ($r['id'] === 'kn') { $note = $r; } }
    ok($note !== null && ($note['payload']['title'] ?? '') === 'Pancakes (b was here)', "and a sees it in chef");
    foreach (api(['action' => 'sync', 'cursor' => 0, 'changes' => []], $tokA)['body']['changes'] as $r) {
        ok($r['id'] !== 'kn', "a's CalMind store never grew the chef note");
    }

    // A chef write with NO space would land in CalMind. There is no chef
    // partnership at '' , so it is refused rather than misfiled.
    eq(403, api(['action' => 'shared_put', 'partner' => $a, 'record' => [
        'id' => 'kn', 'type' => 'note', 'updated' => 100,
        'payload' => ['title' => 'wrong store', 'body' => '', 'date' => null, 'folderId' => 'kf', 'sectionId' => 'ks', 'ord' => 'a'],
    ]], $tokB)['status'], 'a spaceless write is refused, not misfiled');
});

t("the server's day is Chicago's, not UTC", function () {
    // Anything here that asks what day it is gets this answer. Left on UTC it
    // turned over at 7pm Chicago, so every server-decided date was a day early
    // all evening. Found through the widget feed, since removed; repeats and
    // dated reads still ask, so the rule outlived the thing that exposed it.
    eq('America/Chicago', date_default_timezone_get(), 'the default the config can move');
    // And the answer itself: the server's date must equal Chicago's date,
    // which is the thing that actually bit — not merely a string setting.
    $chicago = (new DateTime('now', new DateTimeZone('America/Chicago')))->format('Y-m-d');
    eq($chicago, date('Y-m-d'), "date('Y-m-d') is the Chicago day");
});

// ---------------------------------------------------------------- passkeys
//
// Passkeys are the suite's (the shared store's ceremonies and the canon webauthn.php's CBOR bounds are tested in
// packages/mind-server/tools); what is left here is the password way in through the API.

$pkUser = 'pk' . substr((string) time(), -6);
signup($pkUser, $pkUser . '@example.com', 'passkeypw');

t('the password is still a way in', function () use ($pkUser) {
    // Password sign-in through the API stays on (the owner, 2026-11-28): the native clients and old builds use it.
    $r = api(['action' => 'login', 'username' => $pkUser, 'password' => 'passkeypw']);
    eq(200, $r['status'], 'password login works');
});

t('the Authorization header must BE a bearer token, not merely contain one', function () use ($pkUser) {
    // require_auth anchors its match: ^Bearer <64 hex>$. Loosening it to a
    // bare search passed every test here — found by mutation, 2026-08-11 —
    // because nothing ever sent a header of the wrong shape carrying a real
    // token. Low stakes on its own (you still need the secret) and worth a
    // line anyway: the anchors are the difference between a header this
    // server defines and any string a proxy or a client library might put
    // there.
    $r = api(['action' => 'login', 'username' => $pkUser, 'password' => 'passkeypw']);
    eq(200, $r['status'], 'a password login to get a real token');
    $tok = $r['body']['token'];
    eq(200, api(['action' => 'whoami'], $tok)['status'], 'the token itself works');
    foreach (['Basic ' . $tok, 'Bearer ' . $tok . ' extra', 'x' . $tok, $tok] as $hdr) {
        eq(401, api_raw_auth(['action' => 'whoami'], $hdr)['status'], "header: $hdr");
    }
});



t('calsub_fetch: authed, guarded, and webcal:// means https', function () {
    // Same wiring proof as recipe_fetch's: the guard itself is tested above,
    // so what matters here is that the ENDPOINT goes through it and through
    // require_auth, rather than around either.
    $u = 'cal' . substr((string) mt_rand(), 0, 6);
    $tok = signup($u, $u . '@example.com', 'calsubpassword')['body']['token'] ?? '';
    ok($tok !== '', 'signed up for a token');

    eq(401, api(['action' => 'calsub_fetch', 'url' => 'https://example.com/cal.ics'])['status'], 'refused without a token');

    $r = api(['action' => 'calsub_fetch', 'url' => 'http://127.0.0.1/cal.ics'], $tok);
    eq(400, $r['status'], 'a private address is refused through the endpoint');
    ok(str_contains((string) ($r['body']['error'] ?? ''), 'not one this server will fetch'), "for the guard's reason");

    // webcal:// is what calendar apps hand out; it MEANS https. Proven by the
    // guard refusing the ADDRESS rather than the scheme: a handler that did
    // not normalise would answer 'only http(s)' here instead.
    $w = api(['action' => 'calsub_fetch', 'url' => 'webcal://127.0.0.1/cal.ics'], $tok);
    eq(400, $w['status'], 'webcal to a private address is still refused');
    ok(str_contains((string) ($w['body']['error'] ?? ''), 'not one this server will fetch'),
        "and by the address guard, so the scheme was normalised first — got '" . ($w['body']['error'] ?? '') . "'");

    $e = api(['action' => 'calsub_fetch', 'url' => ''], $tok);
    eq(400, $e['status'], 'an empty url is a 400');
    ok(trim((string) ($e['body']['error'] ?? '')) !== '', 'and carries a reason');
});

t('calsub_fetch: a fresh cache answers without fetching; a stale one is the fallback', function () use ($scratch) {
    // Every reachable test server is on 127.0.0.1, which the SSRF guard
    // rightly refuses — the fetchurl tests above say so — so the cache is the
    // one path that CAN be driven end-to-end offline, by seeding the file the
    // handler reads. That inversion is also the proof that the cache is
    // consulted BEFORE the network: a handler that fetched first would 400 on
    // this URL instead of answering.
    $u = 'cch' . substr((string) mt_rand(), 0, 6);
    $tok = signup($u, $u . '@example.com', 'cachepassword')['body']['token'] ?? '';
    $cfg = ['data_dir' => $scratch];
    $url = 'https://127.0.0.1/seeded.ics';
    $ics = "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:seeded\r\nSUMMARY:Seeded\r\nDTSTART:20260819T170000Z\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
    $file = $scratch . '/icscache/' . sha1($url) . '.json';

    store_write($cfg, $file, ['at' => time(), 'ics' => $ics]);
    $r = api(['action' => 'calsub_fetch', 'url' => $url], $tok);
    eq(200, $r['status'], 'a fresh cache answers');
    eq(true, $r['body']['cached'] ?? null, 'and says it was the cache');
    ok(str_contains((string) ($r['body']['ics'] ?? ''), 'SUMMARY:Seeded'), 'with the seeded calendar');
    foreach (['ical', 'google'] as $source) {
        $explicit = api(['action' => 'calsub_fetch', 'source' => $source, 'url' => $url], $tok);
        eq(200, $explicit['status'], "the UI's explicit $source source is accepted");
        eq($ics, $explicit['body']['ics'] ?? null, "$source uses the existing feed cache");
    }

    // Stale: the fetch runs, the guard refuses it, and last week's calendar
    // beats an error on a train.
    // 960 = CALSUB_CACHE_TTL (900, app.php — not included here; the API is
    // driven over HTTP) plus a minute of slack.
    store_write($cfg, $file, ['at' => time() - 960, 'ics' => $ics]);
    $s = api(['action' => 'calsub_fetch', 'url' => $url], $tok);
    eq(200, $s['status'], 'a stale cache still answers when the fetch fails');
    eq(true, $s['body']['stale'] ?? null, 'and admits it is stale');
    ok(str_contains((string) ($s['body']['ics'] ?? ''), 'SUMMARY:Seeded'), 'with the old copy');

    // And the cache file is ENC1 at rest — a private feed's content is
    // someone's calendar, and this is the same trade the record store makes.
    ok(str_starts_with((string) file_get_contents($file), 'ENC1:'), 'the cache is encrypted at rest');
});

require __DIR__ . '/caldav-tests.php';

t('CalDAV API requires login and validates HTTPS, credentials and public addresses', function () {
    $u = 'dav' . substr((string) mt_rand(), 0, 6);
    $tok = signup($u, $u . '@example.com', 'caldavpassword')['body']['token'] ?? '';
    ok($tok !== '', 'disposable account has a valid token');
    eq(401, api(['action' => 'calsub_discover', 'url' => 'https://127.0.0.1/'])['status']);
    foreach (['calsub_discover', 'calsub_fetch'] as $action) {
        $base = ['action' => $action, 'source' => 'caldav', 'url' => 'https://127.0.0.1/', 'username' => 'alice', 'password' => 'secret'];
        $blocked = api($base, $tok);
        eq(400, $blocked['status']);
        ok(str_contains($blocked['body']['error'], 'not one this server will fetch'), 'private host refused before network');
        eq(400, api(array_merge($base, ['url' => 'http://127.0.0.1/']), $tok)['status'], 'no HTTP credentials');
        eq(400, api(array_merge($base, ['password' => '']), $tok)['status'], 'credentials required');
    }
    eq(400, api(['action' => 'calsub_fetch', 'source' => 'unknown', 'url' => 'https://127.0.0.1/'], $tok)['status']);
});

t('CalDAV API uses encrypted credential-specific cache and retains stale calendars offline', function () use ($scratch) {
    $u = 'dvc' . substr((string) mt_rand(), 0, 6);
    $tok = signup($u, $u . '@example.com', 'caldavpassword')['body']['token'] ?? '';
    ok($tok !== '', 'disposable account has a valid token');
    $cfg = ['data_dir' => $scratch];
    $url = 'https://127.0.0.1/private-caldav/';
    $file = caldav_cache_file($cfg, $u, $url, 'davuser', 'app-secret');
    $ics = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n";
    $body = ['action' => 'calsub_fetch', 'source' => 'caldav', 'url' => $url, 'username' => 'davuser', 'password' => 'app-secret'];
    store_write($cfg, $file, ['at' => time(), 'ics' => $ics]);
    eq($ics, api($body, $tok)['body']['ics'] ?? null, 'fresh cache answers');
    store_write($cfg, $file, ['at' => time() - 960, 'ics' => $ics]);
    eq(true, api($body, $tok)['body']['stale'] ?? null, 'offline refresh retains last good copy');
    eq(400, api(array_merge($body, ['password' => 'different-password']), $tok)['status'], 'new credentials cannot reuse old cache');
    ok(str_starts_with(file_get_contents($file), 'ENC1:'), 'private calendar cache encrypted');
});


// ---------------------------------------------------------------- meeting requests

/** The configured public owner, with a cleared calendar for an isolated request-page case. */
function meetreq_owner_token(): string
{
    global $fx, $scratch;
    fx_account($fx['acfg'], 'mrowner', 'meetreq-pw-1', 'mrowner@x.com');
    rs_drop(['data_dir' => $scratch], 'mrowner', '');
    $r = api(['action' => 'login', 'username' => 'mrowner', 'password' => 'meetreq-pw-1']);
    if ($r['status'] !== 200 || !is_string($r['body']['token'] ?? null)) { throw new RuntimeException('configured meeting owner did not sign in'); }
    return $r['body']['token'];
}

t('the public slot list is the window minus the calendar, and only open/closed leaves', function () use ($scratch) {
    $u = 'mru' . time();
    $tok = meetreq_owner_token();
    // Two events on a fixed weekday — the window varies by day now, so the
    // expectation below is only right on a 10am–7pm day. 'next monday' is
    // always strictly in the future (from a Monday it means +7), so no
    // passed-hours-today arithmetic can leak in. A timed event at 14:00
    // blocks 14:00; one with an end spanning two slots (10:30–12:10) blocks
    // 10:00, 11:00 and 12:00.
    $d = date('Y-m-d', strtotime('next monday'));
    api(['action' => 'sync', 'cursor' => 0, 'changes' => [
        ['id' => 'ev1', 'type' => 'event', 'updated' => 1, 'payload' => ['text' => 'SECRET-TITLE', 'date' => $d, 'time' => '14:00', 'repeat' => null, 'calendarId' => 'c', 'ord' => 'a']],
        ['id' => 'ev2', 'type' => 'event', 'updated' => 2, 'payload' => ['text' => 'x', 'date' => $d, 'time' => '10:30', 'end' => '12:10', 'repeat' => null, 'calendarId' => 'c', 'ord' => 'b']],
    ]], $tok);
    $r = api(['action' => 'meetreq_slots', 'user' => $u, 'from' => $d, 'days' => 1]);
    eq(200, $r['status'], 'public, no auth');
    $slots = $r['body']['days'][$d] ?? null;
    eq(['13:00', '15:00', '16:00', '17:00', '18:00'], $slots, 'window minus the busy hours');
    ok(!str_contains(json_encode($r['body']), 'SECRET-TITLE'), 'and no event content leaks');
    $same = api(['action' => 'meetreq_slots', 'from' => $d, 'days' => 1]);
    eq($slots, $same['body']['days'][$d], 'a supplied username cannot select a different calendar');
    // Yesterday offers nothing, however empty the calendar was.
    $y = api(['action' => 'meetreq_slots', 'user' => $u, 'from' => date('Y-m-d', strtotime('-1 day')), 'days' => 1]);
    eq([], array_values($y['body']['days'])[0], 'the past is closed');
});

// ---- the owner's availability overrides (the owner, 2026-08-21) ----------------
//
// The half that only the server can prove: that his settings are the FINAL
// SAY on what a stranger may ask for. core's meetavail.test.ts pins the same
// arithmetic for the screen he taps; these pin what the endpoint enforces,
// which is the one that matters — a rule the server does not run is a rule
// anyone can post straight past.

/** Push one availability record for a day, as his client would. */
function avail_put(string $tok, string $date, array $off, array $on, int $updated = 1): void
{
    api(['action' => 'sync', 'cursor' => 0, 'changes' => [[
        'id' => 'meetavail_' . $date, 'type' => 'meetavail', 'updated' => $updated,
        'payload' => ['date' => $date, 'off' => $off, 'on' => $on],
    ]]], $tok);
}

t('the owner sees his whole window, busy hours included; nobody else has an editor', function () {
    $tok = meetreq_owner_token();
    $d = date('Y-m-d', strtotime('next monday'));   // a 10am–7pm day
    api(['action' => 'sync', 'cursor' => 0, 'changes' => [
        ['id' => 'av-ev1', 'type' => 'event', 'updated' => 1, 'payload' => ['text' => 'Standup', 'date' => $d, 'time' => '14:00', 'repeat' => null, 'calendarId' => 'c', 'ord' => 'a']],
    ]], $tok);

    eq(401, api(['action' => 'meetreq_day', 'date' => $d])['status'], 'the editor needs a session');

    $r = api(['action' => 'meetreq_day', 'date' => $d], $tok);
    eq(200, $r['status']);
    ok($r['body']['owner'] === true, 'the request page is his, so he gets the editor');
    $times = array_column($r['body']['slots'], 'time');
    eq(['10:00','11:00','12:00','13:00','14:00','15:00','16:00','17:00','18:00'], $times,
        'the WHOLE window — the busy hour is not omitted from his own view');
    $busy = array_column($r['body']['slots'], 'busy', 'time');
    ok($busy['14:00'] === true && $busy['13:00'] === false, 'and the clash is flagged rather than removed');
    // The public page, same day, same moment: the busy hour IS omitted there.
    $pub = api(['action' => 'meetreq_slots', 'user' => 'mrowner', 'from' => $d, 'days' => 1])['body']['days'][$d];
    ok(!in_array('14:00', $pub, true), 'a stranger is never told about the clash');

    // Anyone else: no editor, and no way to ask about a day of his either.
    $u2 = 'mrother' . time();
    $t2 = signup($u2, "$u2@x.com", 'meetreq-pw-1')['body']['token'];
    $other = api(['action' => 'meetreq_day', 'date' => $d], $t2);
    ok($other['body']['owner'] === false && $other['body']['slots'] === [], 'no request page behind that account, no editor');
    // The `user` parameter the PUBLIC pair honours must do nothing here.
    $pry = api(['action' => 'meetreq_day', 'date' => $d, 'user' => 'mrowner'], $t2);
    ok($pry['body']['owner'] === false && $pry['body']['slots'] === [], 'and it cannot be pointed at someone else');
});

t('his settings are the final say — closed hours vanish, opened clashes come back', function () {
    $tok = meetreq_owner_token();
    $d = date('Y-m-d', strtotime('next monday'));   // 14:00 is busy, from above
    api(['action' => 'sync', 'cursor' => 0, 'changes' => [
        ['id' => 'av-test-busy', 'type' => 'event', 'updated' => 1, 'payload' => ['text' => 'busy', 'date' => $d, 'time' => '14:00', 'repeat' => null, 'calendarId' => 'c', 'ord' => 'a']],
    ]], $tok);
    $slots = fn() => api(['action' => 'meetreq_slots', 'user' => 'mrowner', 'from' => $d, 'days' => 1])['body']['days'][$d];

    // Closing an hour the rules opened takes it off the public page…
    avail_put($tok, $d, ['15:00'], [], 2);
    ok(!in_array('15:00', $slots(), true), 'a closed hour leaves the public list');
    // …and refuses a create for it, not just hides it. Drawing is not enforcing.
    $no = api(['action' => 'meetreq_create', 'user' => 'mrowner', 'name' => 'X', 'email' => 'x@x.com', 'date' => $d, 'time' => '15:00']);
    eq(409, $no['status'], 'and posting straight at it is refused');

    // Opening an hour his own calendar had taken puts it back — the override
    // he asked for, over the top of a real clash.
    avail_put($tok, $d, [], ['14:00'], 3);
    ok(in_array('14:00', $slots(), true), 'the clash he overrode is offered');
    $yes = api(['action' => 'meetreq_create', 'user' => 'mrowner', 'name' => 'X', 'email' => 'x@x.com', 'date' => $d, 'time' => '14:00']);
    eq(200, $yes['status'], 'and a stranger may take it');
    ok(in_array('15:00', $slots(), true), 'the hour he re-opened is back');

    // A day switched off entirely offers nothing at all.
    avail_put($tok, $d, ['10:00','11:00','12:00','13:00','14:00','15:00','16:00','17:00','18:00'], [], 4);
    eq([], $slots(), 'All-off empties the day');

    // A tombstoned record is no override: the rules resume, clash and all.
    api(['action' => 'sync', 'cursor' => 0, 'changes' => [[
        'id' => 'meetavail_' . $d, 'type' => 'meetavail', 'updated' => 5, 'deleted' => true, 'payload' => null,
    ]]], $tok);
    $back = $slots();
    ok(in_array('15:00', $back, true), 'deleting the record restores the rules');
    ok(!in_array('14:00', $back, true), 'including the clash it had been overriding');

    // Nothing overrides the past. A day gone is gone however it was set.
    $past = date('Y-m-d', strtotime('-1 day'));
    avail_put($tok, $past, [], ['10:00','11:00'], 6);
    eq([], api(['action' => 'meetreq_slots', 'user' => 'mrowner', 'from' => $past, 'days' => 1])['body']['days'][$past],
        'yesterday cannot be opened');
});

t('a create is validated against the same rule, lands as a record, and syncs back', function () use ($scratch) {
    $u = 'mrc' . time();
    $tok = meetreq_owner_token();
    $d = date('Y-m-d', strtotime('+2 day'));
    api(['action' => 'sync', 'cursor' => 0, 'changes' => [
        ['id' => 'ev1', 'type' => 'event', 'updated' => 1, 'payload' => ['text' => 'busy', 'date' => $d, 'time' => '14:00', 'repeat' => null, 'calendarId' => 'c', 'ord' => 'a']],
    ]], $tok);
    // The busy hour refuses; the open one lands.
    $bad = api(['action' => 'meetreq_create', 'user' => $u, 'name' => 'Sam', 'email' => 'sam@example.test', 'date' => $d, 'time' => '14:00']);
    eq(409, $bad['status'], 'a taken slot refuses');
    foreach ([['', 'sam@example.test', 'a name is required'], ['Sam', 'not-an-email', 'a real email'], ['Sam', 'sam@example.test', 'on the hour', '14:30'], ['Sam', 'sam@example.test', 'on the hour', '09:00']] as $case) {
        $r = api(['action' => 'meetreq_create', 'user' => $u, 'name' => $case[0], 'email' => $case[1], 'date' => $d, 'time' => $case[3] ?? '15:00']);
        eq(400, $r['status'], 'refused: ' . $case[2]);
        ok(str_contains((string) $r['body']['error'], $case[2]), 'and says why: ' . $case[2]);
    }
    $okr = api(['action' => 'meetreq_create', 'user' => $u, 'name' => 'Sam', 'email' => 'sam@example.test', 'date' => $d, 'time' => '15:00']);
    eq(200, $okr['status'], 'an open slot lands');
    // …and the OWNER sees it through ordinary sync — the whole point.
    $pull = api(['action' => 'sync', 'cursor' => 0, 'changes' => []], $tok);
    $reqs = array_values(array_filter($pull['body']['changes'], fn($c) => $c['type'] === 'meetreq'));
    eq(1, count($reqs), 'one request record in the store');
    eq('Sam', $reqs[0]['payload']['name']);
    eq('15:00', $reqs[0]['payload']['time']);
    eq('new', $reqs[0]['payload']['status']);
    // A pending request does NOT block the slot — only an accepted one has
    // become an event; anything else lets a stranger squat the calendar.
    $again = api(['action' => 'meetreq_slots', 'user' => $u, 'from' => $d, 'days' => 1]);
    ok(in_array('15:00', $again['body']['days'][$d], true), 'a pending request leaves its slot open');
    // A legacy user value cannot redirect the write away from the configured owner.
    $ghost = api(['action' => 'meetreq_create', 'user' => 'nobody' . time(), 'name' => 'X', 'email' => 'x@x.com', 'date' => $d, 'time' => '15:00']);
    eq(200, $ghost['status'], 'a legacy arbitrary user value is ignored');
    $afterGhost = api(['action' => 'sync', 'cursor' => 0, 'changes' => []], $tok);
    eq(2, count(array_filter($afterGhost['body']['changes'], fn($c) => $c['type'] === 'meetreq' && !$c['deleted'])), 'the request still lands only in the configured owner account');
});

t('request hours run from 10am to 7pm Sunday–Thursday and to 10pm Friday–Saturday', function () {
    meetreq_owner_token();
    $from = date('Y-m-d', strtotime('next sunday'));
    $week = api(['action' => 'meetreq_slots', 'from' => $from, 'days' => 7])['body']['days'];
    foreach (['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as $i => $day) {
        $date = date('Y-m-d', strtotime("$from +$i days"));
        $starts = array_map(fn($h) => "$h:00", range(10, $i < 5 ? 18 : 21));
        eq($starts, $week[$date], "$day offers every full hour inside the window");
    }
    foreach ([['tuesday', '09:00', '7pm'], ['sunday', '19:00', '7pm'], ['friday', '22:00', '10pm']] as [$day, $time, $close]) {
        $r = api(['action' => 'meetreq_create', 'name' => 'W', 'email' => 'w@x.com',
            'date' => date('Y-m-d', strtotime("next $day")), 'time' => $time]);
        eq(400, $r['status'], "$day refuses $time");
        ok(str_contains((string) $r['body']['error'], "10am to $close"), "$day names its hours");
    }
});

t('all-day events block whole dates, including spans and repeated occurrences', function () use ($scratch) {
    $tok = meetreq_owner_token();
    $day = fn(int $i) => date('Y-m-d', strtotime("+$i days"));
    $event = fn(string $id, int $i, array $extra) => [
        'id' => $id, 'type' => 'event', 'updated' => 1,
        'payload' => $extra + ['text' => 'PRIVATE', 'date' => $day($i), 'time' => null,
            'repeat' => null, 'calendarId' => 'c', 'ord' => $id],
    ];
    api(['action' => 'sync', 'cursor' => 0, 'changes' => [
        $event('single', 2, []),
        $event('trip', 4, ['endDate' => $day(6)]),
        $event('weekly', 8, ['repeat' => ['unit' => 'week', 'n' => 1, 'until' => $day(15)]]),
    ]], $tok);
    $owner = api(['action' => 'meetreq_day', 'date' => $day(2)], $tok);
    eq([true], array_values(array_unique(array_column($owner['body']['slots'], 'busy'))), 'every owner slot is busy');
    $week = api(['action' => 'meetreq_slots', 'from' => $day(1), 'days' => 22])['body']['days'];
    foreach (range(1, 22) as $i) {
        eq(in_array($i, [2, 4, 5, 6, 8, 15], true), $week[$day($i)] === [], "closed dates match the calendar on day $i");
    }
    @unlink($scratch . '/meetreq-ips.json');
    $r = api(['action' => 'meetreq_create', 'name' => 'Guest', 'email' => 'guest@example.test', 'date' => $day(2), 'time' => '10:00']);
    eq(409, $r['status'], 'a direct request cannot book an all-day event');
    api(['action' => 'sync', 'cursor' => 0, 'changes' => [
        ['id' => 'single', 'type' => 'event', 'updated' => 2, 'deleted' => true, 'payload' => null],
    ]], $tok);
    $open = api(['action' => 'meetreq_slots', 'from' => $day(2), 'days' => 1]);
    ok(in_array('10:00', $open['body']['days'][$day(2)], true), 'deleting the event reopens its date');
});

t('an imported calendar closes the hours spec/calbusy.json says', function () {
    $spec = json_decode((string) file_get_contents(dirname(__DIR__, 2) . '/spec/calbusy.json'), true);
    ok(count($spec['cases'] ?? []) > 10, 'the cases are there');
    foreach ($spec['cases'] as $c) {
        foreach (["\r\n", "\n"] as $eol) {
            $ics = "BEGIN:VCALENDAR\r\nBEGIN:VTIMEZONE\r\nBEGIN:DAYLIGHT\r\nDTSTART:19700308T020000\r\nRRULE:FREQ=YEARLY\r\nEND:DAYLIGHT\r\nEND:VTIMEZONE\r\n";
            foreach ($c['events'] as $lines) {
                // An alarm's own lines are not the event's.
                $ics .= "BEGIN:VEVENT\r\n" . implode("\r\n", $lines) . "\r\nBEGIN:VALARM\r\nDURATION:PT9H\r\nEND:VALARM\r\nEND:VEVENT\r\n";
            }
            $got = calbusy_days(str_replace("\r\n", $eol, $ics . "END:VCALENDAR\r\n"), $c['from'], $c['to'], new DateTimeZone($spec['zone']));
            ksort($got);
            eq($c['busy'], $got, $c['name']);
        }
    }
});

t('an imported calendar is read without holding all of it', function () {
    $one = "BEGIN:VEVENT\r\nDTSTART:20200107T180000Z\r\nDESCRIPTION:" . str_repeat('x', 900) . "\r\nEND:VEVENT\r\n";
    $ics = "BEGIN:VCALENDAR\r\n" . str_repeat($one, 8000) . "BEGIN:VEVENT\r\nDTSTART:20270105T180000Z\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
    $before = memory_get_usage();
    memory_reset_peak_usage();
    eq(['2027-01-05' => [[720, 780]]], calbusy_days($ics, '2027-01-01', '2027-01-31', new DateTimeZone('America/Chicago')));
    ok(memory_get_peak_usage() - $before < 2_000_000, 'under 2 MB beside the text itself');
});

/** The hours one day offers strangers. */
function meetreq_open(string $day): array
{
    return api(['action' => 'meetreq_slots', 'from' => $day, 'days' => 1])['body']['days'][$day];
}

t('timed events block every day they repeat on and every day they run on', function () {
    $tok = meetreq_owner_token();
    $mon = strtotime('next monday');
    $day = fn(int $i) => date('Y-m-d', strtotime("+$i days", $mon));
    $event = fn(string $id, int $i, array $extra) => ['id' => $id, 'type' => 'event', 'updated' => 1,
        'payload' => $extra + ['text' => 'x', 'date' => $day($i), 'repeat' => null, 'calendarId' => 'c', 'ord' => $id]];
    api(['action' => 'sync', 'cursor' => 0, 'changes' => [
        $event('weekly', -28, ['time' => '14:00', 'end' => '15:30', 'repeat' => ['unit' => 'week', 'n' => 1, 'until' => $day(7)]]),
        $event('away', 1, ['time' => '16:00', 'end' => '11:00', 'endDate' => $day(3)]),
        $event('daily', -400, ['time' => '10:00', 'repeat' => ['unit' => 'day', 'n' => 14]]),
    ]], $tok);
    $all = array_map(fn($h) => "$h:00", range(10, 18));
    $but = fn(array $gone) => array_values(array_diff($all, $gone));
    $every14 = fn(int $i) => ($i + 400) % 14 === 0 ? ['10:00'] : [];
    eq($but(['14:00', '15:00', ...$every14(0)]), meetreq_open($day(0)), 'a series weeks old closes this Monday');
    eq($but(['14:00', '15:00', ...$every14(7)]), meetreq_open($day(7)), 'and the last one it has');
    eq($but($every14(14)), meetreq_open($day(14)), 'and not the Monday after it ended');
    eq($but(['16:00', '17:00', '18:00', ...$every14(1)]), meetreq_open($day(1)), 'a trip closes its first day from when it starts');
    eq([], meetreq_open($day(2)), 'all of the day between');
    eq($but(['10:00']), meetreq_open($day(3)), 'and its last day until it ends');
    $hit = 14 - (400 % 14);
    eq(true, !in_array('10:00', meetreq_open($day($hit)), true), 'every fourteenth day, over a year on');
});

t('only the calendars he ticked close hours: his own, a partner\'s and imported ones', function () use ($scratch) {
    global $fx;
    $tok = meetreq_owner_token();
    $d = date('Y-m-d', strtotime('next monday'));
    $cfg = ['data_dir' => $scratch];
    $event = fn(string $id, string $cal, string $time) => ['id' => $id, 'type' => 'event', 'updated' => 1,
        'payload' => ['text' => 'SECRET', 'date' => $d, 'time' => $time, 'repeat' => null, 'calendarId' => $cal, 'ord' => $id]];
    $cal = fn(string $id) => ['id' => $id, 'type' => 'calendar', 'updated' => 1, 'payload' => ['name' => $id, 'color' => '#fff', 'ord' => $id]];

    fx_account($fx['acfg'], 'partner', 'meetreq-pw-2', 'partner@x.com');
    rs_drop($cfg, 'partner', '');
    $theirs = api(['action' => 'login', 'username' => 'partner', 'password' => 'meetreq-pw-2'])['body']['token'];
    $share = fn(string $with, array $cals, int $at) => ['id' => 'share', 'type' => 'share', 'updated' => $at,
        'payload' => ['partners' => [$with], 'calendars' => $cals, 'folders' => [], 'notefolders' => []]];
    api(['action' => 'sync', 'cursor' => 0, 'changes' => [
        $cal('both'), $cal('private'), $event('p1', 'both', '12:00'), $event('p2', 'private', '13:00'), $share('mrowner', ['both'], 1),
    ]], $theirs);

    $url = 'https://127.0.0.1/mr-imported.ics';
    $file = $scratch . '/icscache/' . sha1($url) . '.json';
    $ics = "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nSUMMARY:SECRET\r\nDTSTART;TZID=America/Chicago:" . str_replace('-', '', $d) . "T170000\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
    store_write($cfg, $file, ['at' => time(), 'ics' => $ics]);
    api(['action' => 'sync', 'cursor' => 0, 'changes' => [
        $cal('work'), $cal('fun'), $event('e1', 'work', '10:00'), $event('e2', 'fun', '11:00'), $share('partner', [], 1),
        ['id' => 'feed', 'type' => 'calsub', 'updated' => 1, 'payload' => ['url' => $url, 'name' => 'Feed', 'color' => '#fff', 'ord' => 'a']],
    ]], $tok);

    $at = 1;
    $tick = function (mixed $busy) use ($tok, &$at): void {
        api(['action' => 'sync', 'cursor' => 0, 'changes' => [['id' => 'prefs_calendar', 'type' => 'pref', 'updated' => ++$at,
            'payload' => ['lastView' => 'all', 'hidden' => ['work']] + ($busy === null ? [] : ['requestBusy' => $busy])]]], $tok);
    };
    $all = array_map(fn($h) => "$h:00", range(10, 18));
    $shut = fn() => array_values(array_diff($all, meetreq_open($d)));

    $tick(null);
    eq(['10:00', '11:00'], $shut(), 'nothing chosen: every calendar of his, hidden or not, and no other');
    $tick(['mine' => ['work'], 'shared' => [], 'subs' => []]);
    eq(['10:00'], $shut(), 'only the ticked one');
    @unlink($scratch . '/meetreq-ips.json'); @unlink($scratch . '/caps-meetreq.json');
    $ask = fn(string $time) => api(['action' => 'meetreq_create', 'name' => 'G', 'email' => 'g@example.test', 'date' => $d, 'time' => $time])['status'];
    eq([409, 200], [$ask('10:00'), $ask('11:00')], 'and a request is held to the same ticks');
    $tick(['mine' => [], 'shared' => ['both', 'private'], 'subs' => []]);
    eq(['12:00'], $shut(), 'a partner\'s, when they share it');
    $tick(['mine' => ['fun'], 'shared' => ['both'], 'subs' => ['feed']]);
    eq(['11:00', '12:00', '17:00'], $shut(), 'one of each');
    $tick(['mine' => [], 'shared' => [], 'subs' => []]);
    eq([], $shut(), 'none ticked closes nothing');

    // A choice with nothing left of it is no choice, or one deleted calendar would offer the whole page.
    $tick(['mine' => ['gone'], 'shared' => ['private'], 'subs' => ['gone']]);
    eq(['10:00', '11:00'], $shut(), 'all of it gone: every calendar of his again');
    $tick(['mine' => 'work', 'shared' => null, 'subs' => [['x']]]);
    eq([], $shut(), 'a damaged list is an empty one');
    $tick('work');
    eq(['10:00', '11:00'], $shut(), 'and a damaged choice is no choice');

    // His own screen: the ticks it has now answer before they are stored, and change nothing for a stranger.
    $tick(['mine' => ['work'], 'shared' => [], 'subs' => []]);
    $mine = api(['action' => 'meetreq_day', 'date' => $d, 'busy' => ['mine' => ['fun'], 'shared' => [], 'subs' => ['feed']]], $tok)['body'];
    eq(['11:00', '17:00'], array_keys(array_filter(array_column($mine['slots'], 'busy', 'time'))), 'the day as he has just ticked it');
    eq([], $mine['unread']);
    eq(['10:00'], $shut(), 'the public page waits for what is stored');
    $pry = api(['action' => 'meetreq_slots', 'from' => $d, 'days' => 1, 'busy' => ['mine' => [], 'shared' => [], 'subs' => []]])['body'];
    ok(!in_array('10:00', $pry['days'][$d], true), 'and nobody else may choose');

    // The host cannot be reached: the old copy still closes its hours, asked for once and not again at each visit.
    $tick(['mine' => [], 'shared' => [], 'subs' => ['feed']]);
    store_write($cfg, $file, ['at' => time() - 5000, 'ics' => $ics]);
    eq(['17:00'], $shut(), 'an old copy is used');
    $tried = store_read($cfg, $file);
    ok($tried['ics'] === $ics && $tried['at'] < time() - 4000 && ($tried['tried'] ?? 0) > time() - 100, 'it is kept, and says when it was last asked for');
    store_write($cfg, $file, ['tried' => time() - 100] + $tried);
    $shut();
    ok(store_read($cfg, $file)['tried'] < time() - 50, 'no second try so soon');
    // No copy at all: it closes nothing, a stranger's page still answers, and his says which one.
    unlink($file);
    eq([], $shut(), 'never read');
    eq(['feed'], api(['action' => 'meetreq_day', 'date' => $d], $tok)['body']['unread'], 'his screen can name it');
    ok(!str_contains(json_encode(api(['action' => 'meetreq_slots', 'from' => $d, 'days' => 1])['body']), 'feed'), 'a stranger is told nothing of it');

    // The partner stops sharing.
    $tick(['mine' => ['work'], 'shared' => ['both'], 'subs' => []]);
    eq(['10:00', '12:00'], $shut());
    api(['action' => 'sync', 'cursor' => 0, 'changes' => [$share('mrowner', [], 2)]], $theirs);
    eq(['10:00'], $shut(), 'what is no longer shared closes nothing');
});

t('all-day monthly repeats clamp to month end and keep their original anchor', function () {
    $tok = meetreq_owner_token();
    $year = (int) date('Y') + 1;
    $feb = date('Y-m-t', strtotime("$year-02-01"));
    api(['action' => 'sync', 'cursor' => 0, 'changes' => [[
        'id' => 'monthly', 'type' => 'event', 'updated' => 1,
        'payload' => ['text' => 'Away', 'date' => "$year-01-31", 'time' => null,
            'repeat' => ['unit' => 'month', 'n' => 1], 'calendarId' => 'c', 'ord' => 'a'],
    ]]], $tok);
    $dates = api(['action' => 'meetreq_slots', 'from' => $feb, 'days' => 32])['body']['days'];
    eq([$feb, "$year-03-31"], array_keys(array_filter($dates, fn($slots) => !$slots)), 'February then March');
});

t('the create throttle holds, per IP, and the mail stub logs without sending', function () use ($scratch) {
    $u = 'mrt' . time();
    $tok = meetreq_owner_token();
    $d = date('Y-m-d', strtotime('next monday'));
    // The bucket is emptied first, and that is not tidiness. The whole
    // harness is ONE IP, so this used to start from "the tests above spent
    // three of this hour's budget" and expect the leftovers — a number that
    // silently became wrong the moment any earlier test made one more
    // request, which is exactly how it broke when the availability tests
    // were added. Counting from zero here is a test that stays true.
    @unlink($scratch . '/meetreq-ips.json'); @unlink($scratch . '/caps-meetreq.json');
    $landed = 0;
    $throttled = false;
    foreach (['10:00', '11:00', '12:00', '13:00', '15:00', '16:00'] as $tm) {
        $r = api(['action' => 'meetreq_create', 'user' => $u, 'name' => 'N', 'email' => 'n@x.com', 'date' => $d, 'time' => $tm]);
        if ($r['status'] === 200) { $landed++; }
        if ($r['status'] === 429) { $throttled = true; }
    }
    eq(5, $landed, 'a whole hour\'s budget lands');   // MEETREQ_IP_MAX, which this side cannot see
    ok($throttled, 'and the one past it refuses 429');
    // The mail STUB: authenticated, always logs, sends nothing unconfigured. Only the
    // request-page owner may mail an address that is on one of his requests.
    $noauth = api(['action' => 'meetreq_mail', 'to' => 'sam@example.test', 'kind' => 'accepted', 'when' => "$d 15:00"]);
    eq(401, $noauth['status'], 'the mail answer needs the owner');
    $ow = api(['action' => 'login', 'username' => 'mrowner', 'password' => 'meetreq-pw-1'])['body']['token'];
    @unlink($scratch . '/meetreq-ips.json'); @unlink($scratch . '/caps-meetreq.json');
    $mk = api(['action' => 'meetreq_create', 'user' => 'mrowner', 'name' => 'Sam', 'email' => 'sam@example.test', 'date' => date('Y-m-d', strtotime('next monday')), 'time' => '16:00']);
    eq(200, $mk['status'], 'a request from sam@example.test reaches the owner');
    $m = api(['action' => 'meetreq_mail', 'to' => 'sam@example.test', 'kind' => 'accepted', 'when' => "$d 15:00"], $ow);
    eq(200, $m['status']);
    eq('log-only', $m['body']['sent'], 'stubbed: logged, not sent');
    $log = (string) @file_get_contents($scratch . '/meetreq-mail.log');
    ok(str_contains($log, 'to=sam@example.test') && str_contains($log, 'kind=accepted'), 'the line is in meetreq-mail.log');
    $bk = api(['action' => 'meetreq_mail', 'to' => 'sam@example.test', 'kind' => 'shouted', 'when' => ''], $ow);
    eq(400, $bk['status'], 'an unknown kind refuses');
});

if (PHP_OS_FAMILY === 'Windows') {
    // The detached mail worker is POSIX-only by design (/bin/sh, an absolute /path php_bin, a php named php*), so on
    // Windows the health answer is honestly 'missing' for every mail-on case; this test proves the POSIX rules.
    skip('health: mailWorker is ok|missing and nothing else', 'the mail worker is POSIX-only (lib/app.php worker_spawn); run on macOS/Linux');
} else
t('health: mailWorker is ok|missing and nothing else, and says missing only when mail is on with no usable worker binary', function () use ($root) {
    // PHP_BINARY under mod_php/php-fpm is httpd/php-fpm, which cannot run the worker: the server here is started
    // from a link named "httpd" so only a usable php_bin can make the answer ok. One server per config.
    $dir = sys_get_temp_dir() . '/calmind-api-test-health-' . getmypid();
    @mkdir($dir . '/data', 0700, true);
    tools_copytree($root . '/lib', $dir . '/lib');
    tools_copytree($root . '/public', $dir . '/public');
    $odd = $dir . '/httpd';
    @unlink($odd); @link(PHP_BINARY, $odd) || copy(PHP_BINARY, $odd);
    chmod($odd, 0755);
    $mail = ['mail_enabled' => true, 'smtp_host' => 'smtp-marker.example.test', 'smtp_user' => 'user-marker', 'smtp_pass' => 'pass-marker'];
    $cases = [
        'mail off'                      => [[], 'ok'],
        'mail off, a broken php_bin'    => [['php_bin' => 'php'], 'ok'],
        'mail on, php_bin usable'       => [$mail + ['php_bin' => PHP_BINARY], 'ok'],
        'mail on, no php_bin'           => [$mail, 'missing'],
        'mail on, php_bin relative'     => [$mail + ['php_bin' => 'php'], 'missing'],
        'mail on, php_bin not a file'   => [$mail + ['php_bin' => $dir . '/no-such-php'], 'missing'],
        'mail on, php_bin a directory'  => [$mail + ['php_bin' => $dir], 'missing'],
        'mail truthy but not true'      => [['mail_enabled' => 'yes', 'smtp_host' => 'smtp-marker.example.test'], 'ok'],
    ];
    foreach ($cases as $label => [$config, $want]) {
        file_put_contents($dir . '/lib/config.php', '<?php return ' . var_export($config + ['data_dir' => $dir . '/data'], true) . ';');
        $s = stream_socket_server('tcp://127.0.0.1:0', $e1, $e2);
        $p = (int) explode(':', stream_socket_get_name($s, false))[1];
        fclose($s);
        $proc = proc_open(
            [$odd, '-d', 'display_errors=1', '-d', 'error_reporting=E_ALL', '-S', '127.0.0.1:' . $p, '-t', $dir . '/public'],
            [1 => ['file', PHP_OS_FAMILY === 'Windows' ? 'NUL' : '/dev/null', 'w'], 2 => ['file', $dir . '/server.log', 'w']],
            $pipes, null, array_merge(getenv(), ['CALMIND_DATA_DIR' => $dir . '/data'])
        );
        try {
            for ($i = 0; $i < 100; $i++) {
                $c = @fsockopen('127.0.0.1', $p, $x, $y, 0.2);
                if ($c) { fclose($c); break; }
                usleep(100000);
            }
            $ctx = stream_context_create(['http' => ['method' => 'POST', 'header' => "Content-Type: application/json\r\n", 'content' => '{"action":"health"}', 'ignore_errors' => true]]);
            $raw = (string) @file_get_contents("http://127.0.0.1:$p/api/index.php", false, $ctx);
            $status = 0;
            foreach ($http_response_header ?? [] as $h) {
                if (preg_match('#^HTTP/\S+ (\d{3})#', $h, $m)) { $status = (int) $m[1]; }
            }
            eq(200, $status, "$label: answers without auth");
            eq(['ok' => true, 'mailWorker' => $want], json_decode($raw, true), "$label: exactly ok + mailWorker=$want");
            ok(!str_contains($raw, 'marker') && !str_contains($raw, $dir) && !str_contains($raw, 'php'), "$label: no config value, path or binary name in the answer");
        } finally {
            if (is_resource($proc)) { proc_terminate($proc); proc_close($proc); }
        }
    }
    tools_rmtree($dir);
});

t('an instance with no usable meetreq_user serves no request page, whatever account the caller names', function () use ($root, $fx) {
    // The key has no built-in default (an instance names its owner in config.php or the env), so a
    // host without one must fail closed: no slot list, no request written, and the `user`
    // parameter the page also accepts must not open it again. A broken value (an array, a number,
    // a malformed name) counts as missing. Each case is its own server on a copy of the app with
    // its own config.php; CALMIND_MEETREQ_USER is set to '' rather than dropped, so a value in the
    // caller's shell cannot configure one.
    $dir = sys_get_temp_dir() . '/calmind-api-test-nomr-' . getmypid();
    @mkdir($dir . '/data', 0700, true);
    tools_copytree($root . '/lib', $dir . '/lib');
    tools_copytree($root . '/public', $dir . '/public');
    @unlink($dir . '/lib/config.php');
    $snapshot = function () use ($dir): array {
        $all = [];
        foreach (array_diff(scandir($dir . '/data') ?: [], ['.', '..']) as $f) { $all[$f] = md5_file($dir . '/data/' . $f); }
        ksort($all);
        return $all;
    };
    $cases = [
        'no key at all'          => '<?php return [];',
        'an array'               => "<?php return ['meetreq_user' => ['alex']];",
        'an integer'             => "<?php return ['meetreq_user' => 4242];",
        'a name that is no name' => "<?php return ['meetreq_user' => 'not a name!'];",
    ];
    foreach ($cases as $label => $config) {
        tools_rmtree($dir . '/data');
        mkdir($dir . '/data', 0700);
        chmod($dir . '/data', 0700);   // as mkdir -m: the mode exactly, whatever the umask
        file_put_contents($dir . '/lib/config.php', $config);
        $s = stream_socket_server('tcp://127.0.0.1:0', $e1, $e2);
        $p = (int) explode(':', stream_socket_get_name($s, false))[1];
        fclose($s);
        $proc = proc_open(
            [PHP_BINARY, '-d', 'display_errors=1', '-d', 'error_reporting=E_ALL', '-S', '127.0.0.1:' . $p, '-t', $dir . '/public'],
            [1 => ['file', PHP_OS_FAMILY === 'Windows' ? 'NUL' : '/dev/null', 'w'], 2 => ['file', $dir . '/server.log', 'w']],
            $pipes, null, array_merge(getenv(), ['CALMIND_DATA_DIR' => $dir . '/data', 'CALMIND_MEETREQ_USER' => ''], $fx['env'])
        );
        try {
            for ($i = 0; $i < 100; $i++) {
                $c = @fsockopen('127.0.0.1', $p, $x, $y, 0.2);
                if ($c) { fclose($c); break; }
                usleep(100000);
            }
            $post = function (array $body) use ($p): array {
                $ctx = stream_context_create(['http' => [
                    'method' => 'POST', 'header' => "Content-Type: application/json\r\n", 'content' => json_encode($body), 'ignore_errors' => true,
                ]]);
                $raw = (string) @file_get_contents("http://127.0.0.1:$p/api/index.php", false, $ctx);
                $status = 0;
                foreach ($http_response_header ?? [] as $h) {
                    if (preg_match('#^HTTP/\S+ (\d{3})#', $h, $m)) { $status = (int) $m[1]; }
                }
                return ['status' => $status, 'raw' => $raw, 'body' => json_decode($raw, true) ?? []];
            };
            // An account that exists, so a write would have somewhere to land.
            fx_account($fx['acfg'], 'alex', 'meetreq-pw-1', 'alex@x.com');
            eq(200, $post(['action' => 'login', 'username' => 'alex', 'password' => 'meetreq-pw-1'])['status'], "$label: the instance runs");
            $before = $snapshot();
            $d = date('Y-m-d', strtotime('+2 day'));
            foreach ([[], ['user' => 'alex']] as $named) {
                $who = $named === [] ? 'no account named' : 'an existing account named';
                $slots = $post(array_merge(['action' => 'meetreq_slots', 'from' => $d, 'days' => 1], $named));
                eq(404, $slots['status'], "$label, $who: the slot list is off");
                eq('not configured', $slots['body']['error'] ?? null, "$label, $who: and says so");
                $make = $post(array_merge(['action' => 'meetreq_create', 'name' => 'Sam', 'email' => 'sam@example.test', 'date' => $d, 'time' => '15:00'], $named));
                eq(404, $make['status'], "$label, $who: a request is refused");
                eq('not configured', $make['body']['error'] ?? null, "$label, $who: and says so");
                ok(!str_contains($make['raw'] . $slots['raw'], 'Warning') && !str_contains($make['raw'] . $slots['raw'], '.php'), "$label, $who: no PHP warning or path in the answer");
            }
            eq($before, $snapshot(), "$label: nothing was written to the data dir, the account's records included");
        } finally {
            proc_terminate($proc);
            proc_close($proc);
        }
    }
    tools_rmtree($dir);
});

echo "\n\033[1mwidget_pull (the widget's own records)\033[0m\n";
/** What a pull must never change: the store's bytes, inode, mtime and sidecar (json), or its rows and head (sql). */
$wpStore = function (string $user) use ($scratch, $driver): array {
    if ($driver === 'json') {
        $f = $scratch . "/records-$user.json";
        clearstatcache(true, $f);
        $st = @stat($f);
        return [is_file($f) ? md5_file($f) : null, $st['ino'] ?? null, $st['mtime'] ?? null, @file_get_contents($f . '.seq')];
    }
    $pdo = rs_pdo(['data_dir' => $scratch]);
    $q = $pdo->prepare('SELECT id, type, updated, deleted, seq, payload FROM rs_records WHERE owner = ? ORDER BY id');
    $q->execute([$user]);
    $h = $pdo->prepare('SELECT seq FROM rs_heads WHERE owner = ?');
    $h->execute([$user]);
    return [md5(json_encode($q->fetchAll())), $h->fetchColumn()];
};
$wpRem = fn(string $id, ?string $due, bool $done = false, int $u = 1) => ['id' => $id, 'type' => 'reminder', 'updated' => $u,
    'payload' => ['text' => "secret $id", 'due' => $due, 'time' => null, 'done' => $done, 'repeat' => null, 'folderId' => 'wf', 'sectionId' => 'ws', 'indent' => 0, 'ord' => 'a']];
$wpEv = fn(string $id, string $date, ?array $repeat = null, string $cal = 'wc', int $u = 1, ?string $endDate = null) => ['id' => $id, 'type' => 'event', 'updated' => $u,
    'payload' => array_merge(['text' => "event $id", 'date' => $date, 'time' => '09:00', 'repeat' => $repeat, 'calendarId' => $cal, 'ord' => 'a'], $endDate ? ['endDate' => $endDate] : [])];
$wpDay = fn(int $n) => date('Y-m-d', strtotime("$n days"));
$wpTokW = ''; $wpTokZ = '';
t('widget_pull: auth, what travels and what does not', function () use ($mkUser, $shareRec, $wpRem, $wpEv, $wpDay, &$wpTokW, &$wpTokZ) {
    eq(401, api(['action' => 'widget_pull'])['status'], 'no bearer is 401');
    eq(401, api(['action' => 'widget_pull'], str_repeat('0', 64))['status'], 'a dead token is 401');
    $wpTokW = $mkUser('max');
    $wpTokZ = $mkUser('ben');
    api(['action' => 'sync', 'cursor' => 0, 'changes' => [
        ['id' => 'wf', 'type' => 'folder', 'updated' => 1, 'payload' => ['name' => 'R', 'color' => '#4c8bf0', 'ord' => 'a', 'app' => 'reminders']],
        ['id' => 'ws', 'type' => 'section', 'updated' => 1, 'payload' => ['name' => 'General', 'folderId' => 'wf', 'ord' => 'a']],
        ['id' => 'wc', 'type' => 'calendar', 'updated' => 1, 'payload' => ['name' => 'Personal', 'color' => '#0379f6', 'ord' => 'a']],
        ['id' => 'prefs_calendar', 'type' => 'pref', 'updated' => 1, 'payload' => ['folderModes' => ['wf' => 'all']]],
        $wpRem('open', $wpDay(-40)), $wpRem('done', $wpDay(0), true), $wpRem('gone', null), $wpEv('soon', $wpDay(2)),
        $wpEv('old', $wpDay(-10)), $wpEv('oldrep', $wpDay(-400), ['n' => 1, 'unit' => 'week']), $wpEv('span', $wpDay(-10), null, 'wc', 1, $wpDay(1)),
        ['id' => 'n1', 'type' => 'note', 'updated' => 1, 'payload' => ['text' => 'private note', 'folderId' => 'nf', 'sectionId' => 'ns', 'ord' => 'a', 'date' => null]],
        $shareRec(['partners' => ['ben'], 'calendars' => [], 'folders' => [], 'notefolders' => []]),
    ]], $wpTokW);
    api(['action' => 'sync', 'cursor' => 0, 'changes' => [['id' => 'gone', 'type' => 'reminder', 'updated' => 5, 'deleted' => true, 'payload' => null]]], $wpTokW);
    $r = api(['action' => 'widget_pull'], $wpTokW);
    eq(200, $r['status'], 'answered');
    eq(['ok', 'user', 'tag', 'recs', 'shared'], array_keys($r['body']), 'the reply keys');
    eq('max', $r['body']['user'], 'whose records');
    $ids = array_column($r['body']['recs'], 'id');
    sort($ids);
    eq(['oldrep', 'open', 'prefs_calendar', 'share', 'soon', 'span', 'wc', 'wf', 'ws'], $ids,
        'open reminders, live events (a repeat however old, a span still running), containers, prefs and the share record; no note, no done or deleted reminder, no one-off long over');
    ok(!str_contains($r['raw'], 'private note'), 'a note never travels');
    eq(null, $r['body']['shared'], 'no mutual partner yet');
    ok(!array_key_exists('seq', $r['body']['recs'][0]), 'no store bookkeeping');
});
t('widget_pull is read-only: the store and its head are untouched by a computed and an unchanged pull', function () use ($wpStore, &$wpTokW) {
    $before = $wpStore('max');
    $a = api(['action' => 'widget_pull'], $wpTokW)['body'];
    $b = api(['action' => 'widget_pull', 'tag' => $a['tag']], $wpTokW)['body'];
    eq(true, $b['unchanged'] ?? null, 'the second is unchanged');
    eq(['ok', 'unchanged', 'tag'], array_keys($b), 'and says only that');
    eq($a['tag'], $b['tag'], 'with the same tag');
    eq($before, $wpStore('max'), 'bytes, inode, mtime and sidecar (rows and head) unchanged');
});
t('widget_pull answers `unchanged` from the heads alone: an undecryptable store still answers it', function () use ($wpStore, $scratch, $driver, &$wpTokW) {
    $tag = api(['action' => 'widget_pull'], $wpTokW)['body']['tag'];
    if ($driver === 'json') {
        $f = $scratch . '/records-max.json';
        $keep = file_get_contents($f);
        file_put_contents($f, 'ENC1:' . base64_encode(random_bytes(64)));
        try {
            $u = api(['action' => 'widget_pull', 'tag' => $tag], $wpTokW);
            eq([200, true], [$u['status'], $u['body']['unchanged'] ?? null], 'unchanged, without reading the store');
            ok(api(['action' => 'widget_pull'], $wpTokW)['status'] >= 500, 'while a computed answer would have had to decrypt it');
        } finally {
            file_put_contents($f, $keep);
        }
    } else {
        $pdo = rs_pdo(['data_dir' => $scratch]);
        $rows = $pdo->prepare("SELECT id, payload FROM rs_records WHERE owner = 'max'");
        $rows->execute();
        $keep = $rows->fetchAll(PDO::FETCH_KEY_PAIR);
        $pdo->prepare("UPDATE rs_records SET payload = 'x' WHERE owner = 'max'")->execute();
        try {
            $u = api(['action' => 'widget_pull', 'tag' => $tag], $wpTokW);
            eq([200, true], [$u['status'], $u['body']['unchanged'] ?? null], 'unchanged, without reading the rows');
            ok(api(['action' => 'widget_pull'], $wpTokW)['status'] >= 500, 'while a computed answer would have had to decrypt them');
        } finally {
            $put = $pdo->prepare("UPDATE rs_records SET payload = ? WHERE owner = 'max' AND id = ?");
            foreach ($keep as $id => $p) { $put->execute([$p, $id]); }
        }
    }
    eq(200, api(['action' => 'widget_pull'], $wpTokW)['status'], 'and the store reads again');
});
t('widget_pull: an own write, a partner write, a partner un-share and a forged or foreign tag each give a new feed', function () use ($shareRec, $wpEv, $wpDay, $wpStore, &$wpTokW, &$wpTokZ) {
    $pull = fn(?string $tag, string $tok) => api(array_merge(['action' => 'widget_pull'], $tag === null ? [] : ['tag' => $tag]), $tok)['body'];
    $t0 = $pull(null, $wpTokW)['tag'];
    // The partner names me back and shares a calendar: the feed must move, though MY store did not.
    api(['action' => 'sync', 'cursor' => 0, 'changes' => [
        ['id' => 'zc', 'type' => 'calendar', 'updated' => 1, 'payload' => ['name' => 'Theirs', 'color' => '#ff00aa', 'ord' => 'a']],
        ['id' => 'zc2', 'type' => 'calendar', 'updated' => 1, 'payload' => ['name' => 'Private', 'color' => '#ff0000', 'ord' => 'b']],
        $wpEv('ze', $wpDay(1), null, 'zc'), $wpEv('zold', $wpDay(-30), null, 'zc'), $wpEv('zpriv', $wpDay(1), null, 'zc2'),
        ['id' => 'zf', 'type' => 'folder', 'updated' => 1, 'payload' => ['name' => 'Shared list', 'color' => '#4c8bf0', 'ord' => 'a', 'app' => 'reminders']],
        ['id' => 'zr', 'type' => 'reminder', 'updated' => 1, 'payload' => ['text' => 'their reminder', 'due' => null, 'time' => null, 'done' => false, 'repeat' => null, 'folderId' => 'zf', 'sectionId' => 'zs', 'indent' => 0, 'ord' => 'a']],
        $shareRec(['partners' => ['max'], 'calendars' => ['zc'], 'folders' => ['zf'], 'notefolders' => []]),
    ]], $wpTokZ);
    $zBefore = $wpStore('ben');
    $p1 = $pull($t0, $wpTokW);
    ok(!isset($p1['unchanged']), 'a partner write is a new feed');
    eq('ben', $p1['shared']['partner'] ?? null, 'the mutual partner');
    $sids = array_column($p1['shared']['recs'], 'id');
    sort($sids);
    eq(['zc', 'ze'], $sids, 'their shared calendar and its live event: not the private calendar, not their reminders, not a one-off long over');
    // The same scope shared_pull gives, narrowed to the two types the feed reads.
    $sp = array_values(array_filter(api(['action' => 'shared_pull'], $wpTokW)['body']['records'],
        fn($r) => in_array($r['type'], ['calendar', 'event'], true) && $r['id'] !== 'zold'));
    $spIds = array_column($sp, 'id');
    sort($spIds);
    eq($spIds, $sids, "shared_pull's scope");
    eq($zBefore, $wpStore('ben'), "the partner's store is untouched too");
    eq(true, $pull($p1['tag'], $wpTokW)['unchanged'] ?? null, 'then unchanged');
    // My own write.
    api(['action' => 'sync', 'cursor' => 0, 'changes' => [$wpEv('mine2', $wpDay(3), null, 'wc', 2)]], $wpTokW);
    $p2 = $pull($p1['tag'], $wpTokW);
    ok(!isset($p2['unchanged']) && in_array('mine2', array_column($p2['recs'], 'id'), true), 'an own write is a new feed, with the record');
    // A partner write alone.
    api(['action' => 'sync', 'cursor' => 0, 'changes' => [$wpEv('ze2', $wpDay(4), null, 'zc', 2)]], $wpTokZ);
    $p3 = $pull($p2['tag'], $wpTokW);
    ok(!isset($p3['unchanged']) && in_array('ze2', array_column($p3['shared']['recs'], 'id'), true), 'a partner write is a new feed, with their record');
    // The partner un-shares.
    api(['action' => 'sync', 'cursor' => 0, 'changes' => [$shareRec(['partners' => [], 'calendars' => [], 'folders' => [], 'notefolders' => []], 9)]], $wpTokZ);
    $p4 = $pull($p3['tag'], $wpTokW);
    ok(!isset($p4['unchanged']), 'an un-share is a new feed');
    eq(null, $p4['shared'], 'and nothing of theirs travels');
    // A forged tag, a foreign one, garbage: each is a full answer, never `unchanged`, never an error.
    [$body, $sig] = explode('.', $p4['tag']);
    $forged = $body . '.' . ($sig[0] === 'A' ? 'B' : 'A') . substr($sig, 1);
    ok(!isset($pull($forged, $wpTokW)['unchanged']), 'a forged signature');
    $theirs = $pull(null, $wpTokZ)['tag'];
    ok(!isset($pull($theirs, $wpTokW)['unchanged']), "another account's tag");
    foreach (['', 'x', str_repeat('a', 5000), '..', 7] as $bad) {
        $r = api(['action' => 'widget_pull', 'tag' => $bad], $wpTokW);
        ok($r['status'] === 200 && !isset($r['body']['unchanged']) && isset($r['body']['recs']), 'garbage tag ' . var_export(is_string($bad) ? substr($bad, 0, 8) : $bad, true));
    }
});

require __DIR__ . '/keep-tests.php';

echo "\n────────────────────────────────\n$pass passed, $fail failed" . (($skipped ?? 0) > 0 ? ", $skipped skipped" : '') . (($unjudged ?? 0) > 0 ? ", $unjudged of them for load" : '') . "\n";
exit($fail === 0 ? 0 : 1);
