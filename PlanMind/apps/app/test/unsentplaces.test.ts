import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

/**
 * Every field words can be typed into, and what keeps them until they are saved (the owner, 2026-12-28: nothing typed may be lost to a quit, an update
 * or a crash). A new field, or a new store of open edits, fails here until it is given a holder in panels/unsent.ts.
 */
const PLACES: Record<string, { fields: number; kept: string[] }> = {
  'inplace/Inline.tsx': { fields: 1, kept: ['dayEdits', 'periodEdits'] }, // InField itself: the rows that draw it are below
  'panels/day/PrioritiesSection.tsx': { fields: 1, kept: ['dayEdits'] },
  'panels/day/ScheduleBlocks.tsx': { fields: 1, kept: ['dayEdits'] },
  'panels/day/DayNotes.tsx': { fields: 1, kept: ['notes'] },
  'panels/NoteSection.tsx': { fields: 1, kept: ['notes'] },
  'panels/day/TodoSection.tsx': { fields: 3, kept: ['dayAdd', 'dayEdits'] }, // the add field, a row, a new row
  'panels/week/PeriodTodos.tsx': { fields: 3, kept: ['periodAdds', 'periodEdits'] },
  'picker/ListManager.tsx': { fields: 2, kept: ['listNames'] },
  'picker/RhythmEditor.tsx': { fields: 2, kept: ['choreNames'] },
  'components/LicenseNotices.tsx': { fields: 1, kept: [] }, // a search
};
const src = fileURLToPath(new URL('../src/', import.meta.url));
const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).map(f => f.replaceAll('\\', '/')).filter(f => /\.tsx?$/.test(f));
const read = (file: string) => readFileSync(join(src, file), 'utf8');

it('every field that takes words keeps them', () => {
  const found: Record<string, number> = {};
  for (const file of files.filter(f => f.endsWith('.tsx') && f !== 'Typography.tsx')) {
    const fields = read(file).replace(/^\s*\*.*$/gm, '').match(/<TextInput(?=\s)(?! \|)|<InField\b|<(?:Dom tag=")?(?:textarea|input)\b(?![^>]*type="(?:checkbox|hidden|date)")|contentEditable=/g)?.length ?? 0;
    if (fields) { found[file] = fields; }
  }
  expect(found).toEqual(Object.fromEntries(Object.entries(PLACES).map(([file, { fields }]) => [file, fields])));
  const holders = [...read('panels/unsent.ts').matchAll(/\bname: '(\w+)'/g)].map(m => m[1]!);
  expect(new Set(Object.values(PLACES).flatMap(p => p.kept))).toEqual(new Set(holders));
});
it('every store of open edits has a holder', () => {
  expect(files.filter(f => /= createEdits[<(]/.test(read(f))).sort()).toEqual(['panels/day/edits.ts', 'panels/week/edits.ts']);
});
