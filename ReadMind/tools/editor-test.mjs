// The note editor's save loop (public/index.php), run on its own: a page made of a few plain objects, a clock and a
// network the test holds, and the server's rule for which copy may be replaced. tools/test.php runs this.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const php = readFileSync(new URL('../public/index.php', import.meta.url), 'utf8');
const from = php.indexOf('    // One save at a time'), to = php.indexOf('  // ---- Drag to reorder book notes');
assert(from > 0 && to > from, 'the save loop is where this test looks for it');
const code = php.slice(from, php.lastIndexOf('  }', to));
assert(!code.includes('<?'), 'and has no PHP in it');

const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
function page() {
  const listen = (o) => { const l = {}; o.addEventListener = (t, f) => { (l[t] ??= []).push(f); }; o.fire = (t, e = {}) => (l[t] ?? []).forEach((f) => f(e)); return o; };
  const el = (tagName, value = '') => listen({ tagName, value, hidden: true, textContent: '', classList: { toggle() {} } });
  const ids = { saveStatus: el('SPAN'), saveMine: el('BUTTON'), saveTheirs: el('BUTTON'), saveSignin: el('A') };
  const title = el('INPUT', 'T'), body = el('INPUT', 'v0'), section = el('SELECT');
  const rev = (n) => JSON.stringify([n.title, n.body, n.section]);
  const W = { stored: { title: 'T', body: 'v0', section: '' }, sent: [], now: 0, timers: [], reloads: 0 };
  const form = listen({ dataset: { rev: rev(W.stored) }, elements: { title, body, section, csrf: el('INPUT', 'tok'), book: el('INPUT', 'b'), id: el('INPUT', 'n') }, querySelectorAll: () => [title, body, section] });
  const document = listen({ hidden: false, activeElement: null, getElementById: (i) => ids[i] }), window = listen({});
  const answer = (p) => {
    const n = { title: p.get('title'), body: p.get('body'), section: p.get('section') }, now = rev(W.stored);
    const prev = [0, 1, 2, 3, 4].filter((i) => p.has(`prev[${i}][body]`)).map((i) => rev({ title: p.get(`prev[${i}][title]`), body: p.get(`prev[${i}][body]`), section: p.get(`prev[${i}][section]`) }));
    if (![p.get('rev'), rev(n), ...prev].includes(now)) return { status: 409, json: async () => ({ ok: false }) };
    W.stored = n; return { status: 200, json: async () => ({ ok: true, title: n.title, rev: rev(n) }) };
  };
  const fetch = (_, o) => new Promise((yes, no) => { W.sent.push({ ...o, size: o.body.toString().length, arrive: async () => { yes(answer(o.body)); await flush(); }, lose: async (landed) => { if (landed) answer(o.body); no(new Error('lost')); await flush(); }, refuse: async (status) => { yes({ status, json: async () => ({ ok: false }) }); await flush(); } }); });
  const setTimeout = (f, ms) => { W.timers.push({ f, at: W.now + ms }); return W.timers.at(-1); }, clearTimeout = (t) => { W.timers = W.timers.filter((x) => x !== t); };
  new Function('noteForm', 'titleInput', 'status', 'document', 'window', 'setTimeout', 'clearTimeout', 'fetch', 'location', code)(form, title, ids.saveStatus, document, window, setTimeout, clearTimeout, fetch, { href: '/', reload() { W.reloads++; } });
  return Object.assign(W, {
    type: (v) => { body.value = v; body.fire('input'); }, status: () => ids.saveStatus.textContent, conflict: () => !ids.saveMine.hidden,
    wait: async (ms) => { W.now += ms; for (const t of W.timers.filter((x) => x.at <= W.now)) { clearTimeout(t); t.f(); } await flush(); },
    leave: async () => { document.hidden = true; document.fire('visibilitychange'); window.fire('pagehide'); await flush(); }, back: async (persisted) => { document.hidden = false; window.fire('pageshow', { persisted }); await flush(); },
    asks: () => { let asked = false; window.fire('beforeunload', { preventDefault() { asked = true; } }); return asked; },
  });
}
const cases = {
  async 'nothing typed, nothing sent'() { const p = page(); await p.leave(); await p.wait(9999); assert.equal(p.sent.length, 0); assert(!p.asks()); },
  async 'one save at a time, the last words last'() {
    const p = page(); p.type('a'); await p.wait(800); p.type('b'); await p.wait(800); p.type('c'); await p.wait(800);
    assert.equal(p.sent.length, 1); await p.sent[0].arrive(); assert.equal(p.sent.length, 2); assert.notEqual(p.status(), 'Saved');
    await p.sent[1].arrive(); assert.equal(p.stored.body, 'c'); assert.equal(p.status(), 'Saved');
  },
  async 'a failed save says so, asks before leaving, and is tried again'() {
    const p = page(); p.type('a'); await p.wait(800); await p.sent[0].refuse(503); assert.match(p.status(), /Not saved/); assert(p.asks());
    await p.wait(5000); await p.sent[1].arrive(); assert.equal(p.status(), 'Saved'); assert(!p.asks());
  },
  async 'a save that landed but whose answer was lost is not a conflict'() {
    const p = page(); p.type('a'); await p.wait(800); p.type('ab'); await p.sent[0].lose(true);
    await p.wait(5000); await p.sent[1].arrive(); assert(!p.conflict()); assert.notEqual(p.status(), 'Saved');
    await p.sent[2].arrive(); assert.equal(p.stored.body, 'ab'); assert.equal(p.status(), 'Saved');
  },
  async 'nor is it when the one after it never arrived'() {
    const p = page(); p.type('a'); await p.wait(800); await p.sent[0].lose(true); p.type('ab'); await p.wait(5000); await p.sent[1].lose(false);
    p.type('abc'); await p.wait(10000); await p.sent[2].arrive(); assert(!p.conflict()); await p.sent[3].arrive(); assert.equal(p.stored.body, 'abc'); assert.equal(p.status(), 'Saved');
  },
  async 'nor after a long time offline, typing all the while'() {
    const p = page(); p.type('a'); await p.wait(800); await p.sent[0].lose(true);
    for (let i = 1; i <= 6; i++) { p.type('a' + i); await p.wait(60000); await p.sent[i].lose(false); }
    await p.wait(60000); await p.sent[7].arrive(); assert(!p.conflict()); await p.sent[8].arrive(); assert.equal(p.stored.body, 'a6'); assert.equal(p.status(), 'Saved'); assert.equal(p.sent.length, 9);
  },
  async 'nor after leaving and coming back offline'() {
    const p = page(); p.type('a'); await p.leave(); p.type('ab'); await p.leave(); p.type('abc'); await p.leave();
    await p.sent[0].lose(true); await p.sent[1].lose(false); await p.sent[2].lose(false); await p.back(false); p.type('abcd'); await p.wait(60000);
    await p.sent[3].arrive(); await p.sent[4].arrive(); assert(!p.conflict()); assert.equal(p.stored.body, 'abcd'); assert.equal(p.status(), 'Saved');
  },
  async 'nor when the oldest of six unanswered saves is the one that landed'() {
    const p = page(); for (let i = 0; i < 6; i++) { p.type('L' + i); await p.leave(); }
    for (let i = 0; i < 5; i++) await p.sent[i].lose(i === 0); await p.sent[5].arrive(); assert(!p.conflict()); assert.equal(p.stored.body, 'L5'); assert.equal(p.status(), 'Saved');
  },
  async 'words that were too long and have been shortened since are sent'() {
    const p = page(); p.type('long'); await p.wait(800); p.type('short'); await p.wait(800); await p.sent[0].refuse(413);
    await p.sent[1].arrive(); assert.equal(p.stored.body, 'short'); assert.equal(p.status(), 'Saved');
  },
  async 'another tab\'s words are never written over, and nothing more is sent until the reader chooses'() {
    const p = page(); p.stored = { title: 'T', body: 'theirs', section: '' }; p.type('mine'); await p.wait(800); await p.sent[0].arrive();
    assert(p.conflict()); assert.equal(p.stored.body, 'theirs'); p.type('mine 2'); await p.wait(9999); await p.leave(); assert.equal(p.sent.length, 1); assert(p.asks());
  },
  async 'leaving sends the last words, able to outlive the page, a save on its way or not'() {
    const p = page(); p.type('a'); await p.leave(); assert.equal(p.sent.length, 1); assert(p.sent[0].keepalive);
    const q = page(); q.type('a'); await q.wait(800); q.type('ab'); await q.leave(); assert.equal(q.sent.length, 2); assert(q.sent[1].keepalive);
    await q.sent[0].arrive(); await q.sent[1].arrive(); assert.equal(q.stored.body, 'ab'); assert.equal(q.status(), 'Saved'); assert(!q.conflict());
    const r = page(); r.type('a'); await r.wait(800); assert(!r.sent[0].keepalive); await r.leave(); assert(r.sent[1].keepalive, 'the browser may drop the save on its way');
    await r.sent[1].arrive(); await r.sent[0].arrive(); assert.equal(r.stored.body, 'a'); assert.equal(r.status(), 'Saved');
  },
  async 'back to a page the browser kept: the lost save is sent again, without a conflict'() {
    const p = page(); p.type('a'); await p.leave(); p.type('ab'); await p.sent[0].lose(true); await p.back(true); await p.wait(9999);
    await p.sent.at(-1).arrive(); await p.sent.at(-1).arrive(); assert(!p.conflict()); assert.equal(p.stored.body, 'ab'); assert.equal(p.status(), 'Saved');
    const q = page(); await q.leave(); await q.back(true); assert.equal(q.reloads, 1);
  },
  async 'more than a leaving page can carry is asked about, never sent and dropped'() {
    for (const [n, inFlight] of [[10000, false], [24000, true], [28000, true], [45000, false], [70000, false]]) {
      const p = page(); p.type('x'.repeat(n)); if (inFlight) { await p.wait(800); p.type('y'.repeat(n)); }
      const asked = p.asks(); await p.leave(); const all = p.sent.filter((s) => s.keepalive).reduce((sum, s) => sum + s.size, 0);
      assert(all < 65536, `${n}: ${all} bytes`); assert(asked || p.sent.at(-1).keepalive, `${n}: neither asked nor carried`);
    }
  },
};
let bad = 0;
for (const [name, run] of Object.entries(cases)) { try { await run(); } catch (e) { bad++; console.log(`${name}: ${e.message.split('\n')[0]}`); } }
if (!bad) console.log(`${Object.keys(cases).length} cases passed`);
process.exit(bad ? 1 : 0);
