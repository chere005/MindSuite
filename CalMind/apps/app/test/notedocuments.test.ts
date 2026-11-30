import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync, unlinkSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { exportStore, notePartHash, SyncEngine, type AnyRec, type Rec, type Snapshot } from '@calmind/core';

// Note documents end to end on the device side (src/noteDocuments.ts, src/notePartCache.ts) against the REAL PHP API
// on a scratch data dir and the shared sign-in fixture: a long Unicode note with a photo through save, offline
// reload, a second device, a partner's shared preview, export, legacy notes, and snapshot recovery. The native part
// cache runs on an in-memory file system, so damage can be planted and the repair seen.

const disk = new Map<string, Uint8Array>();
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('expo-file-system', () => {
  const join2 = (base: string | { uri: string }, ...names: string[]) =>
    [typeof base === 'string' ? base : base.uri, ...names].join('/');
  class Directory {
    uri: string;
    constructor(base: string | { uri: string }, ...names: string[]) { this.uri = join2(base, ...names); }
    get exists() { return [...disk.keys()].some((k) => k.startsWith(this.uri + '/')); }
    create() {}
    delete() { for (const k of [...disk.keys()]) if (k.startsWith(this.uri + '/')) disk.delete(k); }
  }
  class File {
    uri: string;
    constructor(base: string | { uri: string }, ...names: string[]) { this.uri = join2(base, ...names); }
    get exists() { return disk.has(this.uri); }
    async bytes() { return disk.get(this.uri)!.slice(); }
    write(bytes: Uint8Array) { disk.set(this.uri, bytes.slice()); }
    move(to: File) { disk.set(to.uri, disk.get(this.uri)!); disk.delete(this.uri); this.uri = to.uri; }
    delete() { disk.delete(this.uri); }
  }
  return { Directory, File, Paths: { document: 'mem://doc', cache: 'mem://cache' } };
});

const nd = await import('../src/noteDocuments');
const cache = await import('../src/notePartCache');
const { apiPost } = await import('../src/api');
type Session = import('../src/api').Session;

const ROOT = resolve(__dirname, '../../..');
let server: ChildProcess | null = null;
let data = '';
let url = '';

async function freePort(): Promise<number> {
  return new Promise((done) => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const port = (s.address() as { port: number }).port;
      s.close(() => done(port));
    });
  });
}

async function session(user: string): Promise<Session> {
  const reply = await apiPost<{ token: string }>(url, { action: 'login', username: user, password: 'fixture-password' });
  return { serverUrl: url, token: reply.token, username: user } as Session;
}

beforeAll(async () => {
  data = mkdtempSync(join(tmpdir(), 'calmind-notedocs-'));
  // The fixture is PHP (it loads the real site library); it prints the env the API needs and makes the accounts.
  const setup = spawnSync('php', ['-r', `
    require ${JSON.stringify(join(ROOT, 'server/tools/shared-fixture.php'))};
    $fx = fx_shared(${JSON.stringify(join(data, 'site'))});
    foreach (['alice', 'bob'] as $u) { fx_account($fx['acfg'], $u, 'fixture-password'); }
    echo json_encode($fx['env']);`], { encoding: 'utf8' });
  if (setup.status !== 0) throw new Error(`fixture: ${setup.stderr}${setup.stdout}`);
  const env = JSON.parse(setup.stdout) as Record<string, string>;
  const port = await freePort();
  url = `http://127.0.0.1:${port}/api/index.php`;
  server = spawn('php', ['-S', `127.0.0.1:${port}`, '-t', join(ROOT, 'server/public')], {
    env: { ...process.env, ...env, CALMIND_DATA_DIR: join(data, 'api'), CALMIND_PUBLIC_ACCOUNTS: '0',
      CALMIND_NOTE_PART_CAP: '40', CALMIND_NOTE_PART_GRACE: '0' },
    stdio: 'ignore',
  });
  for (let i = 0; i < 100; i++) {
    if (await apiPost(url, { action: 'spaces' }).then(() => true, () => false)) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('the API did not start');
}, 30_000);

afterAll(() => {
  server?.kill();
  if (data) rmSync(data, { recursive: true, force: true });
});

// 3 bytes first so a 4-byte emoji straddles the first 48 KiB part boundary.
const LONG = 'ab ' + 'CalMind 📸 é — ünïcödé ✓\n'.repeat(6000);
const PHOTO = Uint8Array.from({ length: 70_000 }, (_, i) => (i * 31 + 7) & 255); // two parts
const note = (id: string, body: string, extra: Partial<Rec<'note'>['payload']> = {}): AnyRec => ({
  id, type: 'note', updated: Date.now(), payload: { title: id, body, date: null, folderId: 'work', sectionId: 's', ord: 'V', ...extra },
} as AnyRec);
const A = 'calmind.snapshot.alice@a'; // device A's part cache scope
const B = 'calmind.snapshot.alice@b'; // a second device for the same account
const BOB = 'calmind.snapshot.bob@t';
let alice: Session;
let bob: Session;
let photoNote: AnyRec;

describe('a long Unicode note with a photo', () => {
  test('saves as a small manifest and reloads offline byte for byte', async () => {
    alice = await session('alice');
    bob = await session('bob');
    const asset = await nd.cacheNoteAttachment(A, 'Photo ✓.jpg', 'image/jpeg', PHOTO);
    photoNote = note('photo-note', LONG, { document: { version: 1, text: { bytes: 0, parts: [] }, attachments: [asset] } });
    const engine = new SyncEngine();
    engine.put(photoNote);
    const raw = await nd.encodeNoteSnapshot(A, engine.toSnapshot());
    expect(raw.length, 'the body is in parts, not the snapshot').toBeLessThan(4_000);
    expect(raw).not.toContain('ünïcödé');
    const back = await nd.decodeNoteSnapshot(A, raw); // no session: offline
    const rec = back.recs.find((r) => r.id === 'photo-note') as Rec<'note'>;
    expect(rec.payload.body).toBe(LONG);
    expect(back.dirty).toContain('photo-note');
    expect(await nd.loadNoteAttachment(A, rec.payload.document!.attachments[0]!)).toEqual(PHOTO);
  });

  test('syncs, and a second device gets the text and the photo', async () => {
    const engine = new SyncEngine();
    engine.put(photoNote);
    await engine.sync(nd.documentSyncTransport(A, alice), nd.checkDocumentNote);
    expect(engine.toSnapshot().dirty).toEqual([]);
    expect(engine.rejected()).toEqual([]);
    const other = new SyncEngine();
    await other.sync(nd.documentSyncTransport(B, alice), nd.checkDocumentNote);
    const rec = other.all().find((r) => r.id === 'photo-note') as Rec<'note'>;
    expect(rec.payload.body).toBe(LONG);
    expect(await nd.loadNoteAttachment(B, rec.payload.document!.attachments[0]!, alice)).toEqual(PHOTO);
    // …and it reloads offline on that device too: the parts it fetched were cached.
    const back = await nd.decodeNoteSnapshot(B, await nd.encodeNoteSnapshot(B, other.toSnapshot()));
    expect((back.recs.find((r) => r.id === 'photo-note') as Rec<'note'>).payload.body).toBe(LONG);
  });

  test("a partner's shared preview reads the text and the photo through the share", async () => {
    const share = (id: string, partner: string) => ({ id, type: 'share', updated: Date.now(), payload: { partners: [partner], notefolders: ['work'] } });
    await apiPost(url, { action: 'sync', note_documents: 1, cursor: 0, changes: [share('share', 'bob')] }, alice.token);
    await apiPost(url, { action: 'sync', note_documents: 1, cursor: 0, changes: [share('share', 'alice')] }, bob.token);
    const pulled = await apiPost<{ partner: string; records: AnyRec[] }>(url, { action: 'shared_pull', note_documents: 1 }, bob.token);
    const shared = pulled.records.find((r) => r.id === 'photo-note')!;
    const rec = await nd.hydrateDocumentNote(BOB, bob, shared, pulled.partner) as Rec<'note'>;
    expect(rec.payload.body).toBe(LONG);
    const source = { partner: 'alice', note: 'photo-note' };
    expect(await nd.loadNoteAttachment(BOB, rec.payload.document!.attachments[0]!, bob, source)).toEqual(PHOTO);
  });

  test('export carries the photo bytes', async () => {
    const engine = new SyncEngine();
    await engine.sync(nd.documentSyncTransport(B, alice), nd.checkDocumentNote);
    const attachments = await nd.exportNoteAttachments('calmind.snapshot.alice@fresh', engine.all(), alice); // nothing cached
    expect(attachments).toHaveLength(1);
    const file = exportStore(engine.all(), 'alice', 0, { attachments });
    expect(file.attachments![0]!.name).toBe('Photo ✓.jpg');
    expect(Buffer.from(file.attachments![0]!.data, 'base64')).toEqual(Buffer.from(PHOTO));
    expect((file.records.find((r) => r.id === 'photo-note') as Rec<'note'>).payload.body).toBe(LONG);
  });
});

describe('existing notes', () => {
  test('a snapshot from before note documents loads, saves and reloads intact', async () => {
    const old: Snapshot = { cursor: 7, dirty: ['unsent'], recs: [note('kept', 'Written before ✓'), note('unsent', 'Not sent yet é')] };
    const raw = JSON.stringify(old);
    const offline = await nd.decodeNoteSnapshot(A, raw);
    expect(offline).toEqual(old);
    const online = await nd.decodeNoteSnapshot(A, raw, alice);
    expect(online.cursor, 'signed in: refetched once, as documents').toBe(0);
    const resaved = await nd.decodeNoteSnapshot(A, await nd.encodeNoteSnapshot(A, offline));
    expect(resaved.recs.map((r) => (r as Rec<'note'>).payload.body)).toEqual(['Written before ✓', 'Not sent yet é']);
    expect(resaved.dirty).toEqual(['unsent']);
  });

  test('an inline note an old client wrote syncs down, and an edit makes it a document old clients still read', async () => {
    await apiPost(url, { action: 'sync', cursor: 0, changes: [note('old-inline', 'From an old build 📸')] }, alice.token);
    const engine = new SyncEngine();
    await engine.sync(nd.documentSyncTransport(A, alice), nd.checkDocumentNote);
    const rec = engine.all().find((r) => r.id === 'old-inline') as Rec<'note'>;
    expect(rec.payload.body).toBe('From an old build 📸');
    engine.put({ ...rec, updated: rec.updated + 1, payload: { ...rec.payload, body: 'Edited in the new build 📸' } });
    await engine.sync(nd.documentSyncTransport(A, alice), nd.checkDocumentNote);
    expect(engine.rejected()).toEqual([]);
    const legacy = await apiPost<{ changes: AnyRec[] }>(url, { action: 'sync', cursor: 0, changes: [] }, alice.token);
    const projected = legacy.changes.find((r) => r.id === 'old-inline') as Rec<'note'>;
    expect(projected.payload.body).toBe('Edited in the new build 📸');
    expect(projected.payload.document).toBeUndefined();
  });
});

describe('recovery', () => {
  test('a lost part of an UNSENT note holds the snapshot; of a synced note, drops it for a refetch', async () => {
    const engine = new SyncEngine();
    engine.put(note('unsent-doc', 'only here ✓'));
    const raw = await nd.encodeNoteSnapshot('scope-r', engine.toSnapshot());
    const textPart = (JSON.parse(raw) as Snapshot).recs[0] as Rec<'note'>;
    const hash = textPart.payload.document!.text.parts[0]!;
    disk.delete(`mem://doc/CalMind Note Documents/scope-r/${hash}`);
    await expect(nd.decodeNoteSnapshot('scope-r', raw)).rejects.toBeInstanceOf(nd.NoteSnapshotHeld);
    const clean = JSON.stringify({ ...JSON.parse(raw), dirty: [], cursor: 9 });
    const dropped = await nd.decodeNoteSnapshot('scope-r', clean);
    expect([dropped.recs.length, dropped.cursor]).toEqual([0, 0]);
  });

  test("a deleted note whose parts the server collected neither wedges a new device's sync nor its snapshot", async () => {
    const engine = new SyncEngine();
    const text = 'deleted soon — 削除 ✓';
    engine.put(note('tomb', text));
    await engine.sync(nd.documentSyncTransport('scope-t1', alice), nd.checkDocumentNote);
    engine.del('tomb');
    await engine.sync(nd.documentSyncTransport('scope-t1', alice), nd.checkDocumentNote);
    expect(engine.rejected()).toEqual([]);
    // What note_parts_gc does once the tombstone is older than its grace: the part file goes.
    const bytes = new TextEncoder().encode(text);
    const owner = createHash('sha256').update('alice').digest('hex');
    unlinkSync(join(data, 'api', 'note-parts', owner, `${notePartHash(bytes)}.${bytes.length}.json`));
    const fresh = new SyncEngine();
    await fresh.sync(nd.documentSyncTransport('scope-t2', alice), nd.checkDocumentNote);
    expect(fresh.all().some((r) => r.id === 'photo-note'), 'the rest of the account still arrived').toBe(true);
    const tomb = fresh.toSnapshot().recs.find((r) => r.id === 'tomb') as Rec<'note'>;
    expect([tomb.deleted, tomb.payload.body]).toEqual([true, '']);
    // A saved snapshot naming the lost part keeps the tombstone and its cursor.
    const raw = JSON.stringify({ cursor: 5, dirty: ['tomb'], noteDocuments: 1, recs: [{ ...tomb, payload: { ...tomb.payload, body: '', document: { version: 1, text: { bytes: bytes.length, parts: [notePartHash(bytes)] }, attachments: [] } } }] });
    const back = await nd.decodeNoteSnapshot('scope-t3', raw);
    expect([back.cursor, back.recs.length, back.dirty]).toEqual([5, 1, ['tomb']]);
  });

  test('a damaged cached part reads as missing, is deleted, and the next write repairs it', async () => {
    const bytes = new TextEncoder().encode('part bytes ✓');
    const hash = notePartHash(bytes);
    const path = `mem://doc/CalMind Note Documents/scope-c/${hash}`;
    await cache.writeNotePart('scope-c', hash, bytes);
    disk.set(path, new TextEncoder().encode('torn write'));
    expect(await cache.readNotePart('scope-c', hash)).toBeNull();
    expect(disk.has(path)).toBe(false);
    disk.set(path, new TextEncoder().encode('torn again'));
    await cache.writeNotePart('scope-c', hash, bytes);
    expect(await cache.readNotePart('scope-c', hash)).toEqual(bytes);
  });

  test('a manifest hash is checked before it becomes a path', async () => {
    await expect(cache.readNotePart('scope-c', '../../escape')).rejects.toThrow(/invalid part/);
    const evil = { name: 'x', mime: 'image/png', bytes: 3, parts: ['../' + 'a'.repeat(61)] };
    await expect(nd.loadNoteAttachment('scope-c', evil)).rejects.toThrow(/invalid part/);
    expect([...disk.keys()].some((k) => k.includes('..'))).toBe(false);
  });

  test("a full part store refuses one note by id and the rest of the batch still syncs", async () => {
    const carol = await (async () => {
      spawnSync('php', ['-r', `require ${JSON.stringify(join(ROOT, 'server/tools/shared-fixture.php'))};
        $fx = fx_shared(${JSON.stringify(join(data, 'site'))}); fx_account($fx['acfg'], 'carol', 'fixture-password');`]);
      return session('carol');
    })();
    const engine = new SyncEngine();
    // 40 one-part notes fill the cap with LIVE parts; GC cannot free any.
    for (let i = 0; i < 40; i++) engine.put(note(`fill-${i}`, `filler ${i}`));
    await engine.sync(nd.documentSyncTransport('scope-carol', carol), nd.checkDocumentNote);
    expect(engine.rejected()).toEqual([]);
    engine.put(note('one-too-many', 'no room ✓'));
    engine.put({ id: 'r1', type: 'reminder', updated: Date.now(), payload: { text: 'still syncs', due: null, time: null, done: false, repeat: null, folderId: 'f', sectionId: 's', indent: 0, ord: 'V' } } as AnyRec);
    await engine.sync(nd.documentSyncTransport('scope-carol', carol), nd.checkDocumentNote);
    expect(engine.refusals()).toEqual([{ id: 'one-too-many', why: 'too_large' }]);
    expect(engine.toSnapshot().dirty).toEqual(['one-too-many']);
  });
});
