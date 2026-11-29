<?php
declare(strict_types=1);

// The canon WebAuthn primitives (packages/mind-server/lib/webauthn.php), in-process. Run: php packages/mind-server/tools/webauthn-test.php
// The passkey ceremonies built on them are tested in test-mindsuite-auth.php and test-mindsuite-passwordless.php.

require_once __DIR__ . '/../lib/webauthn.php';

$failed = 0;
function eq(mixed $want, mixed $got, string $why): void
{
    global $failed;
    if ($want === $got) { echo "ok - $why\n"; return; }
    $failed++;
    echo "FAIL - $why: expected " . var_export($want, true) . ', got ' . var_export($got, true) . "\n";
}

// CBOR bounds reject unsafe integers, offsets, nesting and containers
$max = PHP_INT_SIZE === 8 ? "\x1b" . pack('J', PHP_INT_MAX) : "\x1a" . pack('N', PHP_INT_MAX);
eq(PHP_INT_MAX, cbor_decode($max), 'largest supported unsigned integer');
eq(PHP_INT_MIN, cbor_decode(chr(ord($max[0]) | 0x20) . substr($max, 1)), 'smallest supported negative integer');
$off = 1;
eq([1 => [false, true, null, 'x']], cbor_decode("\x00\xa1\x01\x84\xf4\xf5\xf6\x61x\x00", $off), 'nested data at an offset');
eq(9, $off, 'consumes one item');

$large = "\x99\x08\x00" . str_repeat("\xf6", 2048);
foreach ([
    ['rewinding byte string', hex2bin('825bfffffffffffffff6'), 'integer out of range'],
    ['overflowing integer', hex2bin('1b8000000000000000'), 'integer out of range'],
    ['overflowing negative integer', hex2bin('3bffffffffffffffff'), 'integer out of range'],
    ['truncated integer', "\x1b\x01", 'ran off the end'],
    ['truncated text', "\x62x", 'ran off the end'],
    ['impossible array', "\x9a\x7f\xff\xff\xff\xf6", 'array length exceeds bounds'],
    ['impossible map', "\xa2\x00\xf6", 'map length exceeds bounds'],
    ['nested item budget', "\x82" . $large . $large, 'array length exceeds bounds'],
    ['excessive nesting', str_repeat("\x81", 16) . "\xf6", 'nesting limit exceeded'],
    ['container map key', "\xa1\x80\xf6", 'invalid map key'],
    ['duplicate map key', "\xa2\x01\xf6\x01\xf6", 'invalid map key'],
] as [$label, $bin, $why]) {
    $rejection = '';
    try { cbor_decode($bin); }
    catch (RuntimeException $e) { $rejection = $e->getMessage(); }
    eq('cbor: ' . $why, $rejection, $label);
}
$off = -1;
$rejection = '';
try { cbor_decode("\xf6", $off); }
catch (RuntimeException $e) { $rejection = $e->getMessage(); }
eq('cbor: ran off the end', $rejection, 'negative initial offset');

if ($failed > 0) { fwrite(STDERR, "webauthn: $failed check(s) failed\n"); exit(1); }
echo "webauthn: all checks passed\n";
