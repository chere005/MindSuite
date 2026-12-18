// CalMind consumer boundary, client side (AGENTS.md, "CalMind consumer only"): the app reads CalMind's reminders and events only
// through PlanMind's own api.php (GET ?calmind=1); its ticks and deletes are PlanMind's markCalmind action and the show/hide
// preference its setCalmind action, both kept by PlanMind. It never calls CalMind, and its helpers never change what they read.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { applyCalmindMark, calmindTodos, type CalmindReminder } from '../src/calmind';
import type { Lane } from '../src/model';

const SRC = fileURLToPath(new URL('../../../apps/app/src', import.meta.url));
const sources = (dir: string): [string, string][] => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? sources(join(dir, e.name)) : /\.(ts|tsx)$/.test(e.name) ? [[join(dir, e.name), readFileSync(join(dir, e.name), 'utf8')] as [string, string]] : []);

describe('CalMind consumer boundary (client)', () => {
  const files = sources(SRC);
  const api = readFileSync(join(SRC, 'api.ts'), 'utf8');

  it('the app has sources to scan', () => {
    expect(files.length).toBeGreaterThan(20);
  });

  it('no source names a CalMind endpoint, store or data path', () => {
    const hits = files.filter(([, text]) => /\/calmind\/|calmind\/api|calmind-(prod|dev|test)|records-[a-z]|sync\.php/i.test(text)).map(([f]) => f);
    expect(hits).toEqual([]);
  });

  it('every CalMind request goes to PlanMind\'s own api.php: a read, markCalmind and setCalmind', () => {
    expect(api).toMatch(/fetch\(`\$\{base\}api\.php`/);
    const actions = [...api.matchAll(/action: '([A-Za-z]+)'/g)].map((m) => m[1]).filter((a) => /calmind/i.test(a!));
    expect(actions.sort()).toEqual(['markCalmind', 'setCalmind']);
    expect([...api.matchAll(/`calmind=1[^`]*`/g)]).toHaveLength(1);
    const fetchers = files.filter(([, text]) => /\bfetch\(/.test(text)).map(([f]) => f.slice(SRC.length + 1)).sort();
    expect(fetchers).toEqual(['api.ts', 'session.ts']);
  });

  it('the helpers never change the reminders they are given', () => {
    const r = (id: string, done = false, date = '2026-12-18', from?: string): CalmindReminder =>
      Object.freeze({ id, owner: 'alex', date, text: id, done, ...(from ? { from } : {}) }) as CalmindReminder;
    const list = Object.freeze([r('alex:a:2026-12-10', false, '2026-12-18', '2026-12-10'), r('alex:b:2026-12-18', true), r('alex:c:', false)]);
    const lanes = [{ listId: 'alex', name: 'Alex', color: 'green', you: true }] as Lane[];
    const { open, done } = calmindTodos(list, '2026-12-18', lanes);
    expect(open.map((x) => x.id)).toEqual(['alex:a:2026-12-10', 'alex:c:']);
    expect(open[0]!.from).toBe('2026-12-10');
    expect(done.map((x) => x.id)).toEqual(['alex:b:2026-12-18']);
    expect(applyCalmindMark(list, 'alex:a:2026-12-10', 'done').find((x) => x.id === 'alex:a:2026-12-10')!.done).toBe(true);
    expect(applyCalmindMark(list, 'alex:a:2026-12-10', 'hidden').map((x) => x.id)).toEqual(['alex:b:2026-12-18', 'alex:c:']);
    expect(list[0]!.done).toBe(false);
  });
});
