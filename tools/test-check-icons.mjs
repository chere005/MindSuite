import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { SUITE_ROOT, MONOGRAMS, STANDARD_M, decodeIco, desktopIcons, iconProblems, monogramProblems } from './check-icons.mjs';

function scratch(t) {
  const root = mkdtempSync(join(tmpdir(), 'check-icons-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

/** An RGBA PNG of `size` px: opaque, or with the four corner pixels transparent. */
function png(size, rounded) {
  const rows = [];
  for (let y = 0; y < size; y++) {
    const row = Buffer.alloc(1 + size * 4);
    for (let x = 0; x < size; x++) {
      const corner = (x === 0 || x === size - 1) && (y === 0 || y === size - 1);
      row.writeUInt32BE(corner && rounded ? 0x11111100 : 0x111111ff, 1 + x * 4);
    }
    rows.push(row);
  }
  const chunk = (kind, body) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(body.length, 0);
    head.write(kind, 4, 'ascii');
    return Buffer.concat([head, body, Buffer.alloc(4)]); // the decoder does not check CRCs
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}

function ico(frames) {
  const header = Buffer.alloc(6 + 16 * frames.length);
  header.writeUInt16LE(1, 2); header.writeUInt16LE(frames.length, 4);
  let offset = header.length;
  frames.forEach(([size, bytes], i) => {
    header[6 + i * 16] = size === 256 ? 0 : size;
    header.writeUInt32LE(bytes.length, 6 + i * 16 + 8); header.writeUInt32LE(offset, 6 + i * 16 + 12);
    offset += bytes.length;
  });
  return Buffer.concat([header, ...frames.map(([, bytes]) => bytes)]);
}

const SIZES = [16, 24, 32, 48, 64, 256];
const ICO = 'App/native/src-tauri/icons/icon.ico';
function writeIco(root, squareAt) {
  mkdirSync(join(root, dirname(ICO)), { recursive: true });
  writeFileSync(join(root, ICO), ico(SIZES.map((s) => [s, png(s, s !== squareAt)])));
}

test('the shipped desktop icons and monograms pass', () => {
  assert.ok(desktopIcons().some((f) => f.endsWith('TaskMind/native/src-tauri/icons/icon.ico')));
  assert.ok(desktopIcons().some((f) => f.endsWith('PlanMind/native/src-tauri/icons/icon.ico')));
  assert.deepEqual(iconProblems(), []);
  assert.deepEqual(monogramProblems(), []);
});

test('an ICO with transparent corners at every size passes', (t) => {
  const root = scratch(t);
  writeIco(root, null);
  assert.equal(decodeIco(ico([[16, png(16, true)]]))[0].alpha(0, 0), 0);
  assert.deepEqual(iconProblems(root, [ICO]), []);
});

for (const size of SIZES) {
  test(`an ICO whose ${size}px frame is the square cut fails`, (t) => {
    const root = scratch(t);
    writeIco(root, size);
    const problems = iconProblems(root, [ICO]);
    assert.equal(problems.length, 1);
    assert.match(problems[0], new RegExp(`the ${size}px image has opaque corners`));
  });
}

test('a square desktop PNG fails', (t) => {
  const root = scratch(t);
  writeIco(root, null);
  writeFileSync(join(root, 'icon.png'), png(64, false));
  assert.match(iconProblems(root, [ICO, 'icon.png']).join('\n'), /icon\.png: the 64px image has opaque corners/);
});

test("TaskMind's former M fails, in any copy", (t) => {
  const root = scratch(t);
  for (const file of MONOGRAMS) {
    mkdirSync(join(root, dirname(file)), { recursive: true });
    copyFileSync(join(SUITE_ROOT, file), join(root, file));
  }
  assert.deepEqual(monogramProblems(root), []);
  for (const file of ['TaskMind/assets/logo-square.svg', 'TaskMind/app/shell/Shell.ts', 'Desktop/assets/apps/taskmind.svg']) {
    const path = join(root, file);
    writeFileSync(path, readFileSync(path, 'utf8').replace(STANDARD_M, 'M 56 70 V 44 L 68 57 L 80 44 V 70'));
    assert.match(monogramProblems(root).join('\n'), new RegExp(`${file.replace(/[.]/g, '\\.')}: the M is not the suite's short M`));
    copyFileSync(join(SUITE_ROOT, file), path);
  }
});
