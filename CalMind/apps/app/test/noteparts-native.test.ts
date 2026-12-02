import { expect, test, vi } from 'vitest';
import type { AnyRec, Snapshot } from '@calmind/core';

// The native part cache (src/notePartCache.ts) against an expo-file-system that behaves like the real one on iOS and
// Android: File.move is an ASYNC native function (AsyncFunction("move")) that runs on another queue while JS goes on,
// File.delete throws for a path that does not exist, and the File's uri changes only once the move has finished.
//
// Not awaited, the move raced the temp cleanup. Depending on which landed first, either the cleanup threw `path does
// not exist` (every save of the account snapshot failed: "This device cannot save its copy", the red dot by the name),
// or it deleted the temp before the move (the part never landed, yet a snapshot naming it was saved: text lost on the
// next launch). The race is modelled step by step: the queued move advances one step per native call JS makes, and
// drains whenever JS yields.

const disk = new Map<string, Uint8Array>();
const queue: (() => void)[] = [];
let stepEvery = 0;
let calls = 0;
const unhandled: unknown[] = [];
process.on('unhandledRejection', (e) => { unhandled.push(e); });

/** One native call: the background queue moves on by a step every `stepEvery` calls. */
function nativeCall() {
  if (stepEvery > 0 && ++calls % stepEvery === 0) queue.shift()?.();
}
function drainSoon() {
  setTimeout(() => { while (queue.length) queue.shift()!(); }, 0);
}

vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('expo-file-system', () => {
  const join = (base: string | { uri: string }, ...names: string[]) =>
    [typeof base === 'string' ? base : base.uri, ...names].join('/');
  class Directory {
    uri: string;
    constructor(base: string | { uri: string }, ...names: string[]) { this.uri = join(base, ...names); }
    get exists() { return [...disk.keys()].some((k) => k.startsWith(this.uri + '/')); }
    create() {}
    delete() { for (const k of [...disk.keys()]) if (k.startsWith(this.uri + '/')) disk.delete(k); }
    list() {
      return [...disk.keys()].filter((k) => k.startsWith(this.uri + '/') && !k.slice(this.uri.length + 1).includes('/'))
        .map((k) => new File(k));
    }
  }
  class File {
    #uri: string;
    constructor(base: string | { uri: string }, ...names: string[]) { this.#uri = join(base, ...names); }
    get uri() { nativeCall(); return this.#uri; }
    get exists() { const there = disk.has(this.#uri); nativeCall(); return there; }
    get name() { return this.#uri.split('/').pop()!; }
    async bytes() { nativeCall(); return disk.get(this.#uri)!.slice(); }
    write(bytes: Uint8Array) { disk.set(this.#uri, bytes.slice()); nativeCall(); }
    delete() {
      if (!disk.has(this.#uri)) throw new Error('UnableToDeleteException: path does not exist');
      disk.delete(this.#uri);
      nativeCall();
    }
    move(to: File): Promise<void> {
      const destination = to.uri;
      return new Promise<void>((resolve, reject) => {
        let failed: Error | null = null;
        queue.push(() => {
          // FileManager.moveItem
          if (!disk.has(this.#uri)) failed = new Error('move: source does not exist');
          else if (disk.has(destination)) failed = new Error('move: destination exists');
          else { disk.set(destination, disk.get(this.#uri)!); disk.delete(this.#uri); }
        });
        queue.push(() => {
          // url = destinationUrl, then the promise settles
          if (failed) return reject(failed);
          this.#uri = destination;
          resolve();
        });
        drainSoon();
      });
    }
  }
  return { Directory, File, Paths: { document: 'mem://doc', cache: 'mem://cache' } };
});

const nd = await import('../src/noteDocuments');
const { notePartHash, NOTE_PART_BYTES } = await import('@calmind/core');

function note(id: string, body: string, deleted = false): AnyRec {
  return {
    id, type: 'note', updated: 1_700_000_000_000, deleted,
    payload: { title: `Note ${id}`, body, date: '2026-11-29', folderId: 'f1', sectionId: '', ord: 'a0' },
  } as unknown as AnyRec;
}

/** A snapshot from before note documents (bodies inline): what an updated phone has stored. */
function legacySnapshot(): Snapshot {
  const long = 'Ünïcode lines, a long recipe or journal.\n'.repeat(Math.ceil((NOTE_PART_BYTES * 2.5) / 40));
  return {
    cursor: 1383,
    dirty: ['n2'],
    recs: [
      note('n1', 'Shopping: eggs, flour, milk'),
      note('n2', 'An unsent edit 🥚'),
      note('n3', long),
      note('n4', ''),
      ...Array.from({ length: 24 }, (_, i) => note(`d${i}`, `A deleted note's text, number ${i}.`, true)),
    ],
  };
}

const partsOnDisk = (scope: string) =>
  [...disk.keys()].filter((k) => k.startsWith(`mem://doc/CalMind Note Documents/${encodeURIComponent(scope)}/`));

// 0: the move only runs once JS yields (the cleanup came first: the part never landed).
// 1-4: the move lands between the cleanup's checks (the cleanup threw: nothing was saved).
for (const every of [0, 1, 2, 3, 4]) {
  test(`a legacy snapshot saves whole, every note body kept (move steps every ${every || 'yield'})`, async () => {
    stepEvery = every;
    calls = 0;
    unhandled.length = 0;
    const scope = `calmind.snapshot.someone@example.test_${every}`;
    const original = legacySnapshot();
    let stored: string | null = JSON.stringify(original);
    const snapshot = await nd.decodeNoteSnapshot(scope, stored);

    await nd.saveNoteSnapshot(scope, snapshot, { write: async (raw) => { stored = raw; }, read: async () => stored });
    await new Promise((resolve) => setTimeout(resolve, 5));

    expect(unhandled).toEqual([]);
    const saved = JSON.parse(stored!) as Snapshot & { noteDocuments?: 1 };
    expect(saved.noteDocuments).toBe(1);
    // Every part the saved snapshot names is on disk, whole, and no temp file is left behind.
    const named = new Set(saved.recs.flatMap((r) => (r.type === 'note' ? r.payload.document?.text.parts ?? [] : [])));
    const files = partsOnDisk(scope);
    for (const file of files) expect(file.split('/').pop()).toMatch(/^[0-9a-f]{64}$/);
    for (const hash of named) {
      const bytes = disk.get(`mem://doc/CalMind Note Documents/${encodeURIComponent(scope)}/${hash}`);
      expect(bytes && notePartHash(bytes)).toBe(hash);
    }
    // Read back as a relaunch would (no session): every body, nothing held, the cursor kept.
    const back = await nd.decodeNoteSnapshot(scope, stored!);
    expect(back.cursor).toBe(original.cursor);
    expect(back.dirty).toEqual(original.dirty);
    expect(back.recs.map((r) => [r.id, r.type === 'note' ? r.payload.body : null]))
      .toEqual(original.recs.map((r) => [r.id, r.type === 'note' ? r.payload.body : null]));

    // And a second save in the same process (every part known) lands too.
    await nd.saveNoteSnapshot(scope, back, { write: async (raw) => { stored = raw; }, read: async () => stored });
    expect(JSON.parse(stored!).noteDocuments).toBe(1);
  });
}
