/**
 * iOS cuts the top of the letters in a line shorter than about 1.26 times their size (Source Sans 3); a browser does not, so only
 * this and the simulator show it. Every lineHeight a phone can draw, after the phone mapping (Typography.tsx), is at least 1.2
 * times its size, or is listed here with why it is not cut. A style named xPhone is judged over x, as the screens apply them.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

const SRC = fileURLToPath(new URL('../src', import.meta.url));

const ALLOWED: Record<string, string> = {
  "panels/chores/ChoreRow.tsx inline": "computed: 16 over 12.5, which is 19 over 15 on a phone",
  "panels/chores/WeekChores.tsx sym": "a single mark: ✓ ○ – ·",
  "panels/day/PrioritiesSection.tsx moveText": "a single ↑ or ↓",
  "panels/day/ScheduleCalmind.tsx inline": "computed: 16 over the 13 of calText, which is 18 over 15 on a phone",
  "panels/month/MonthGrid.tsx more": "digits after a +, in a month cell",
  "panels/month/MonthGrid.tsx numTextPhone": "month grid day numbers: digits only",
};

/** Typography.tsx's map of a written size to a phone's. */
const phoneSize = (size: number) => (size < 12 ? 13 : size < 15 ? 15 : size < 18 ? 18 : size < 23 ? 20 : Math.max(size, 28));

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const path = join(dir, e.name);
  // A wide layout keeps the sizes it was written with.
  if (e.isDirectory()) return e.name === 'wide' || e.name === 'node_modules' ? [] : files(path);
  return /\.tsx?$/.test(e.name) && !/^(Wide|Typography)/.test(e.name) ? [path] : [];
});

/** The object literal around a position. */
function around(source: string, at: number): [number, number] {
  let from = at;
  for (let depth = 0; from > 0; from--) {
    if (source[from] === '}') depth++;
    else if (source[from] === '{' && depth-- === 0) break;
  }
  let to = at;
  for (let depth = 0; to < source.length; to++) {
    if (source[to] === '{') depth++;
    else if (source[to] === '}' && depth-- === 0) break;
  }
  return [from, to + 1];
}

const last = (text: string, key: string) => [...text.matchAll(new RegExp(`\\b${key}\\s*:\\s*([^,}\\n]+)`, 'g'))].at(-1)?.[1]?.trim();

function short(): string[] {
  const found: string[] = [];
  for (const path of files(SRC)) {
    const source = readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\/|(?<![:'"])\/\/.*$/gm, '');
    const named = new Map<string, string>();
    const loose: [string, string][] = [];
    for (const match of source.matchAll(/\blineHeight\s*:/g)) {
      const [from, to] = around(source, match.index);
      const name = /([\w-]+)\s*:\s*$/.exec(source.slice(Math.max(0, from - 60), from))?.[1];
      if (name && name !== 'style') named.set(name, source.slice(from, to));
      else loose.push(['inline', source.slice(from, to)]);
    }
    /** A style's object by its name, whether or not it sets a line. */
    const style = (name: string) => {
      const at = new RegExp(`(?<![\\w-])${name}\\s*:\\s*\\{`).exec(source);
      return at ? source.slice(...around(source, at.index + at[0].length)) : '';
    };
    const judged = [...loose];
    for (const name of new Set([...named.keys()].map((n) => n.replace(/Phone$/, '')))) {
      const phone = style(`${name}Phone`);
      if (phone) judged.push([`${name}Phone`, `${style(name)} ${phone}`]);
      else if (named.has(name)) judged.push([name, named.get(name)!]);
    }
    for (const [name, text] of judged) {
      const line = last(text, 'lineHeight')!;
      if (line === 'undefined') continue;
      const size = Number(last(text, 'fontSize'));
      const height = Number(line);
      if (size && height) {
        const drawn = phoneSize(size);
        if (Math.round(height * drawn / size) >= 1.2 * drawn) continue;
      }
      found.push(`${path.slice(SRC.length).replace(/\\/g, '/').replace(/^\//, '')} ${name}`);
    }
  }
  return [...new Set(found)].sort();
}

test('no phone line is shorter than its letters need, but for the listed glyphs and digits', () => {
  const found = short();
  expect(found.filter((key) => !(key in ALLOWED)), 'lines under 1.2 times their size').toEqual([]);
  expect(Object.keys(ALLOWED).filter((key) => !found.includes(key)), 'listed, but no longer there').toEqual([]);
});
