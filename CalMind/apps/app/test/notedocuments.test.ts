import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync, unlinkSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { exportStore, notePartHash, salvageSnapshot, SyncEngine, type AnyRec, type Rec, type Snapshot } from '@calmind/core';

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
    list() {
      return [...disk.keys()].filter((k) => k.startsWith(this.uri + '/') && !k.slice(this.uri.length + 1).includes('/'))
        .map((k) => new File(k));
    }
  }
  class File {
    uri: string;
    constructor(base: string | { uri: string }, ...names: string[]) { this.uri = join2(base, ...names); }
    get exists() { return disk.has(this.uri); }
    get name() { return this.uri.split('/').pop()!; }
    async bytes() { return disk.get(this.uri)!.slice(); }
    write(bytes: Uint8Array) { disk.set(this.uri, bytes.slice()); }
    async move(to: File) { disk.set(to.uri, disk.get(this.uri)!); disk.delete(this.uri); this.uri = to.uri; } // AsyncFunction natively
    delete() { disk.delete(this.uri); }
  }
  return { Directory, File, Paths: { document: 'mem://doc', cache: 'mem://cache' } };
});

const nd = await import('../src/noteDocuments');
const cache = await import('../src/notePartCache');
const { apiPost, ApiError } = await import('../src/api');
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
    // Every part of a snapshot the engine keeps, whatever is added to it later.
    const { recs: _r, ...kept } = engine.toSnapshot();
    expect(back).toMatchObject(kept);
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
    expect(engine.refusals()).toEqual([{ id: 'one-too-many', why: 'storage_full' }]);
    expect(engine.toSnapshot().dirty).toEqual(['one-too-many']);
  });
});

const partsIn = (scope: string) => [...disk.keys()].filter((k) => k.startsWith(`mem://doc/CalMind Note Documents/${encodeURIComponent(scope)}/`)).length;
const ownerDir = () => join(data, 'api', 'note-parts', createHash('sha256').update('alice').digest('hex'));

describe('review fixes', () => {
  test('editing near the top of a long note keeps the part cache bounded (old revisions are collected)', async () => {
    const scope = 'scope-growth';
    const body = 'Ü'.repeat(100_000); // 200 KB of UTF-8: 5 parts
    const engine = new SyncEngine();
    const stored = { raw: null as string | null };
    const storage = { write: async (raw: string) => { stored.raw = raw; }, read: async () => stored.raw };
    engine.put(note('growing', body));
    await nd.saveNoteSnapshot(scope, engine.toSnapshot(), storage);
    // An attachment cached just before the note naming it is saved must survive the collections meanwhile.
    const asset = await nd.cacheNoteAttachment(scope, 'Late ✓.png', 'image/png', PHOTO);
    let most = 0;
    for (let i = 0; i < 60; i++) {
      const rec = engine.all().find((r) => r.id === 'growing') as Rec<'note'>;
      engine.put({ ...rec, payload: { ...rec.payload, body: `${i} ${rec.payload.body}` } });
      await nd.saveNoteSnapshot(scope, engine.toSnapshot(), storage);
      most = Math.max(most, partsIn(scope));
    }
    // 60 saves × 5 new parts each would be 300; collection keeps it to the live parts plus one batch of new ones.
    expect(most).toBeLessThanOrEqual(5 + 2 + 32 + 5);
    expect(await nd.loadNoteAttachment(scope, asset)).toEqual(PHOTO);
    const back = await nd.decodeNoteSnapshot(scope, stored.raw!);
    const latest = (engine.all().find((r) => r.id === 'growing') as Rec<'note'>).payload.body;
    expect(latest.startsWith('59 58 57 ')).toBe(true);
    expect((back.recs.find((r) => r.id === 'growing') as Rec<'note'>).payload.body, 'the latest revision reloads whole').toBe(latest);
  });

  test('collection spares the parts a damaged copy names, and waits when what is stored cannot be read', async () => {
    const big = Array.from({ length: 300_000 }, (_, i) => `${i}`).join(' '); // over 32 parts: enough to collect
    const lost = `unsent ✓ ${'words '.repeat(3000)}`;
    for (const [scope, others] of Object.entries({
      'scope-damaged': (cut: string) => ({ read: async () => null, kept: async () => [cut] }),
      'scope-refused': () => ({ read: async () => { throw new Error('refused'); } }),
    })) {
      let raw = '';
      const write = async (text: string) => { raw = text; };
      const before = new SyncEngine();
      before.put(note('unsent', lost));
      await nd.saveNoteSnapshot(scope, before.toSnapshot(), { write });
      const cut = raw.slice(0, -3); // damaged, moved aside; the app went on with another store
      const after = new SyncEngine();
      after.put(note('other', big));
      await nd.saveNoteSnapshot(scope, after.toSnapshot(), { write, ...others(cut) });
      const rec = salvageSnapshot(cut).recs[0]!;
      const back = await nd.decodeNoteSnapshot(scope, JSON.stringify({ cursor: 0, recs: [rec], dirty: ['unsent'], noteDocuments: 1 }));
      expect((back.recs[0] as Rec<'note'>).payload.body, scope).toBe(lost);
    }
  });

  test('typing at the end of a long note re-hashes only the last part, and a title edit none', async () => {
    const scope = 'scope-rehash';
    const engine = new SyncEngine();
    engine.put(note('rehash', LONG));
    await nd.encodeNoteSnapshot(scope, engine.toSnapshot());
    const core = await import('@calmind/core');
    const spy = vi.spyOn(core, 'notePartHash');
    const rec = engine.all().find((r) => r.id === 'rehash') as Rec<'note'>;
    engine.put({ ...rec, payload: { ...rec.payload, title: 'Renamed' } });
    await nd.encodeNoteSnapshot(scope, engine.toSnapshot());
    const renamed = spy.mock.calls.length;
    const again = engine.all().find((r) => r.id === 'rehash') as Rec<'note'>;
    engine.put({ ...again, payload: { ...again.payload, body: `${LONG}!` } });
    await nd.encodeNoteSnapshot(scope, engine.toSnapshot());
    const typed = spy.mock.calls.length - renamed;
    spy.mockRestore();
    expect(renamed, 'a title edit hashes nothing').toBe(0);
    expect(typed, 'only the edited last part').toBe(1);
  });

  test("a live note whose part the server lost does not wedge sync: the rest lands, the note keeps its manifest", async () => {
    const engine = new SyncEngine();
    engine.put(note('lost-live', 'its part goes missing ✓'));
    await engine.sync(nd.documentSyncTransport('scope-l1', alice), nd.checkDocumentNote);
    const bytes = new TextEncoder().encode('its part goes missing ✓');
    unlinkSync(join(ownerDir(), `${notePartHash(bytes)}.${bytes.length}.json`));
    const fresh = new SyncEngine();
    await fresh.sync(nd.documentSyncTransport('scope-l2', alice), nd.checkDocumentNote);
    expect(fresh.all().some((r) => r.id === 'photo-note'), 'the rest of the account arrived').toBe(true);
    const lost = fresh.all().find((r) => r.id === 'lost-live') as Rec<'note'>;
    expect([lost.deleted, lost.payload.body, lost.payload.document?.text.parts]).toEqual([false, '', [notePartHash(bytes)]]);
    // Saved, it names the server's manifest, never an empty text written over it.
    const raw = await nd.encodeNoteSnapshot('scope-l2', fresh.toSnapshot());
    const saved = (JSON.parse(raw) as Snapshot).recs.find((r) => r.id === 'lost-live') as Rec<'note'>;
    expect(saved.payload.document?.text).toEqual({ bytes: bytes.length, parts: [notePartHash(bytes)] });
  });

  test('a part the server lost after this device uploaded it is offered again in the same sync, not refused', async () => {
    const engine = new SyncEngine();
    engine.put(note('reupload', 'first text ✓'));
    await engine.sync(nd.documentSyncTransport('scope-u', alice), nd.checkDocumentNote);
    const rec = engine.all().find((r) => r.id === 'reupload') as Rec<'note'>;
    engine.put({ ...rec, payload: { ...rec.payload, body: 'second text ✓' } });
    // Uploaded (this device remembers so), then collected on the server before the sync that names it.
    const bytes = new TextEncoder().encode('second text ✓');
    await nd.documentNoteForSync('scope-u', alice, engine.all().find((r) => r.id === 'reupload')!);
    unlinkSync(join(ownerDir(), `${notePartHash(bytes)}.${bytes.length}.json`));
    await engine.sync(nd.documentSyncTransport('scope-u', alice), nd.checkDocumentNote);
    expect(engine.refusals()).toEqual([]);
    expect(engine.toSnapshot().dirty).toEqual([]);
  });

  test('undo of a deleted note whose photo was collected everywhere drops the photo, and the note syncs', async () => {
    const engine = new SyncEngine();
    const photo = Uint8Array.from({ length: 900 }, (_, i) => (i * 7) & 255);
    const asset = await nd.cacheNoteAttachment('scope-d1', 'Gone.png', 'image/png', photo);
    engine.put(note('undo-me', 'text ✓', { document: { version: 1, text: { bytes: 0, parts: [] }, attachments: [asset] } }));
    await engine.sync(nd.documentSyncTransport('scope-d1', alice), nd.checkDocumentNote);
    engine.del('undo-me');
    await engine.sync(nd.documentSyncTransport('scope-d1', alice), nd.checkDocumentNote);
    unlinkSync(join(ownerDir(), `${asset.parts[0]}.${asset.bytes}.json`)); // collected with the deleted note
    const fresh = new SyncEngine();
    await fresh.sync(nd.documentSyncTransport('scope-d2', alice), nd.checkDocumentNote);
    const tomb = fresh.toSnapshot().recs.find((r) => r.id === 'undo-me')!;
    const back = { ...tomb, deleted: false } as AnyRec;
    const fixed = await nd.repairRestoredNote('scope-d2', back, alice) as Rec<'note'>;
    expect(fixed.payload.document?.attachments).toEqual([]);
    fresh.put(fixed);
    await fresh.sync(nd.documentSyncTransport('scope-d2', alice), nd.checkDocumentNote);
    expect(fresh.refusals()).toEqual([]);
    // A photo still on the server is kept.
    expect(await nd.repairRestoredNote('scope-d3', photoNote.type === 'note' ? { ...photoNote, payload: { ...photoNote.payload } } : photoNote, alice)).toBeNull();
  });

  test('attachment names lose control and bidi characters', () => {
    expect(nd.attachmentName('photo‮gpj.exe')).toBe('photogpj.exe');
    expect(nd.attachmentName('a\u0000b\n')).toBe('ab');
    expect(nd.attachmentName('‏')).toBe('Attachment');
  });

  test('a server that said it has no note documents is asked again later', async () => {
    const real = globalThis.fetch;
    let documents = false;
    globalThis.fetch = (async () => new Response(JSON.stringify({ ok: true, ...(documents ? { note_documents: 1 } : {}) }), { status: 200 })) as typeof fetch;
    const now = vi.spyOn(Date, 'now');
    try {
      const s = { serverUrl: 'http://capability.test/api/index.php', token: 't', username: 'x' } as Session;
      now.mockReturnValue(1_000_000);
      expect(await nd.noteDocumentsAvailable(s)).toBe(false);
      documents = true;
      expect(await nd.noteDocumentsAvailable(s)).toBe(false);
      now.mockReturnValue(1_000_000 + 6 * 60_000);
      expect(await nd.noteDocumentsAvailable(s)).toBe(true);
    } finally {
      now.mockRestore();
      globalThis.fetch = real;
    }
  });
});

describe('two devices with documents', () => {
  const texts = (engine: SyncEngine, id: string) => engine.all()
    .filter((r): r is Rec<'note'> => r.type === 'note' && (r.id === id || r.payload.title.startsWith(`${id} (`))).map((r) => r.payload.body).sort();

  test('editing the same note on both keeps both texts, with nothing refused', async () => {
    const a = new SyncEngine();
    a.put(note('both', 'start ✓'));
    await a.sync(nd.documentSyncTransport('scope-both-a', alice), nd.checkDocumentNote);
    const b = new SyncEngine();
    await b.sync(nd.documentSyncTransport('scope-both-b', alice), nd.checkDocumentNote);
    const onA = a.all().find((r) => r.id === 'both') as Rec<'note'>;
    const onB = b.all().find((r) => r.id === 'both') as Rec<'note'>;
    a.put({ ...onA, payload: { ...onA.payload, body: 'edited on A — 甲' } }, onA.updated + 10);
    b.put({ ...onB, payload: { ...onB.payload, body: 'edited on B — 乙' } }, onB.updated + 20);
    await a.sync(nd.documentSyncTransport('scope-both-a', alice), nd.checkDocumentNote);
    await b.sync(nd.documentSyncTransport('scope-both-b', alice), nd.checkDocumentNote);
    await a.sync(nd.documentSyncTransport('scope-both-a', alice), nd.checkDocumentNote);
    expect([a.refusals(), b.refusals()]).toEqual([[], []]);
    for (const engine of [a, b]) expect(texts(engine, 'both')).toEqual(['edited on A — 甲', 'edited on B — 乙']);
  });

  test('pushing at the same moment loses neither text: the server hands back what the second had not seen', async () => {
    const a = new SyncEngine(), b = new SyncEngine();
    const via = { a: nd.documentSyncTransport('scope-race-a', alice), b: nd.documentSyncTransport('scope-race-b', alice) };
    a.put(note('race', 'start'));
    await a.sync(via.a, nd.checkDocumentNote);
    await b.sync(via.b, nd.checkDocumentNote);
    const on = (e: SyncEngine) => e.all().find((r) => r.id === 'race') as Rec<'note'>;
    a.put({ ...on(a), payload: { ...on(a).payload, body: 'from A 甲' } }, on(a).updated + 10);
    b.put({ ...on(b), payload: { ...on(b).payload, body: 'from B 乙' } }, on(b).updated + 20);
    let raced = false;
    await b.sync(async (req) => {
      if (req.changes.length && !raced) { raced = true; await a.sync(via.a, nd.checkDocumentNote); }
      return via.b(req);
    }, nd.checkDocumentNote);
    expect([raced, b.hasPending()]).toEqual([true, false]);
    await a.sync(via.a, nd.checkDocumentNote);
    for (const e of [a, b]) expect(texts(e, 'race')).toEqual(['from A 甲', 'from B 乙']);
  });
});

describe('telling a full note storage from a too-long note', () => {
  test('storageFull: the reason, or an older server\'s message; any other 413 stays too long', () => {
    // Today's server: 413 with reason storage_full (and the same message).
    expect(nd.storageFull(new ApiError('note document storage is full', 413, false, 'storage_full'))).toBe(true);
    // A server from before `reason`: the message alone.
    expect(nd.storageFull(new ApiError('note document storage is full', 413))).toBe(true);
    // Any other 413, with no reason or another one: too long, as before.
    expect(nd.storageFull(new ApiError('request too large', 413))).toBe(false);
    expect(nd.storageFull(new ApiError('request too large', 413, false, 'something_else'))).toBe(false);
    // Not a 413 at all: never storage full, whatever it says.
    expect(nd.storageFull(new ApiError('note document storage is full', 400, false, 'storage_full'))).toBe(false);
  });

  test('apiPost carries the reply\'s reason onto ApiError, and only a string one', async () => {
    const replies: unknown[] = [
      { ok: false, error: 'note document storage is full', reason: 'storage_full' },
      { ok: false, error: 'request too large' },
      { ok: false, error: 'request too large', reason: 7 },
    ];
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(replies.shift()), {
      status: 413, headers: { 'Content-Type': 'application/json' },
    })));
    try {
      const caught = async () => apiPost('https://fixture.invalid/api', { action: 'note_part_put' }, 'tok').then(() => null, (e) => e);
      const full = await caught();
      expect(full).toBeInstanceOf(ApiError);
      expect([full.status, full.message, full.reason, nd.storageFull(full)]).toEqual([413, 'note document storage is full', 'storage_full', true]);
      const long = await caught();
      expect([long.status, long.reason, nd.storageFull(long)]).toEqual([413, undefined, false]);
      const odd = await caught();
      expect([odd.reason, nd.storageFull(odd)]).toEqual([undefined, false]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
