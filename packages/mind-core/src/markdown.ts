import type { Event, Note, Reminder } from './types';
import { eventChip, eventSeries } from './day';
import { noteBodyText, noteType } from './dailylog';
import { timeLabel } from './parse';
import { repeatLabel } from './repeats';

/**
 * The reminders list, as markdown — the ⧉ button on the Reminders toolbar.
 *
 * This is a straight lift of what that button already did inline, moved here
 * so it can be tested. The OUTPUT IS UNCHANGED, deliberately: the owner pastes it
 * somewhere, and quietly reformatting his clipboard would be a worse thing to
 * do than leaving it where it was.
 *
 * Worth knowing that it is NOT the suite's format, which is:
 *
 *     ## Section
 *     - [] text (due time)
 *
 * with done rows dropped, empty sections omitted, and no folder headings.
 * Ours carries folders as '##' with sections under them as '###', keeps done
 * rows as '- [x]' when Completed is showing, adds the repeat to the chip, and
 * indents a subtask. Richer, and divergent. Which one the owner actually wants on
 * his clipboard is his call, not something to settle by refactor.
 */
export type MarkdownRow = {
  text: string;
  due?: string | null;
  time?: string | null;
  repeat?: string | null;   // already spoken, e.g. 'every week'
  done?: boolean;
  indent?: number;
};
export type MarkdownSection = { name: string; rows: MarkdownRow[] };
export type MarkdownFolder = { name: string; sections: MarkdownSection[] };

export function remindersMarkdown(folders: MarkdownFolder[], showDone: boolean): string {
  const lines: string[] = [];
  for (const f of folders) {
    lines.push(`## ${f.name}`);
    for (const sec of f.sections) {
      lines.push(`### ${sec.name}`);
      for (const r of sec.rows) {
        if (!showDone && r.done) continue;
        const chip = [r.due, r.time, r.repeat].filter((b): b is string => !!b).join(' · ');
        const pad = (r.indent ?? 0) > 0 ? '  ' : '';
        lines.push(`${pad}- [${r.done ? 'x' : ' '}] ${r.text}${chip ? ` (${chip})` : ''}`);
      }
    }
  }
  return lines.join('\n');
}

/**
 * A VIEW as markdown — one heading, then its groups, then their lines.
 *
 * The owner, 2026-08-12: Copy as Markdown belongs on every tab, not just
 * Reminders. The calendar's copy is "all events and reminders that appear in
 * that view", which is a different shape from the folders/sections one above:
 * its groups are days or kinds, and an EVENT has no checkbox to tick.
 *
 * So this is deliberately the plainer format — `- line`, with whatever chip
 * the screen already shows appended in brackets. `remindersMarkdown` stays
 * exactly as it was, because its output is what the owner already pastes and
 * quietly reformatting his clipboard is not a thing to do by refactor.
 *
 * Empty groups are dropped; a view with nothing in it is its heading alone,
 * which is more useful on a clipboard than an empty string.
 */
export type MarkdownGroup = { name: string; lines: { text: string; chip?: string | null }[] };

export function viewMarkdown(title: string, groups: MarkdownGroup[]): string {
  const out: string[] = [`## ${title}`];
  for (const g of groups) {
    if (g.lines.length === 0) continue;
    out.push('', `### ${g.name}`);
    for (const l of g.lines) out.push(`- ${l.text}${l.chip ? ` (${l.chip})` : ''}`);
  }
  return out.join('\n');
}

/** What the calendar's copy says after an event: the chip its row shows on `day`, then how it repeats. */
export function eventDetail(p: Event, day: string, clock24 = false): string {
  return [eventChip(p, day, clock24), repeatLabel(eventSeries(p).repeat)].filter(Boolean).join(' · ');
}

/** …and after a reminder: its time, how it repeats, the day it was due when that has passed, and whether it is done. */
export function reminderDetail(p: Reminder, overdue = false, clock24 = false): string {
  return [timeLabel(p.time, clock24), repeatLabel(p.repeat), overdue && p.due ? `due ${p.due}` : '', p.done ? 'done' : '']
    .filter(Boolean).join(' · ');
}

/** …and the habits' copy after a habit: how often, then the days of the page on screen it was ticked. */
export function habitDetail(frequency: string, ticked: string[]): string {
  return [frequency === 'always' ? '' : frequency, ticked.length ? `ticked ${ticked.map((d) => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}`).join(', ')}` : '']
    .filter(Boolean).join(' · ');
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/**
 * ONE NOTE as markdown: its title, date, text (a daily log's days with it) and
 * variants. A clipboard of text cannot hold a file, so attachments are listed
 * by name, and `stays` is the sentence for what is not in the copy: null when
 * everything is.
 */
export function noteMarkdown(note: Note): { text: string; stays: string | null } {
  const files = note.document?.attachments ?? [];
  // Days of a daily log that was given another type: the note no longer shows them, so neither does its copy.
  const days = noteType(note) === 'daily-log' ? 0
    : (note.logCards ?? []).filter((c) => [c.food, c.exercise, c.mood, c.graffirmations].some((x) => x?.trim())).length;
  const text = [
    `# ${note.title}`,
    note.date ? `Date: ${note.date}` : '',
    noteBodyText(note),
    note.variants?.length
      ? ['Variants:', ...note.variants.map((v) => `- ${v.name}${v.sections.length ? `: ${v.sections.map((x) => x.replace(/:$/, '')).join(', ')}` : ''}`)].join('\n')
      : '',
    files.length ? ['Attachments (not in this copy):', ...files.map((f) => `- ${f.name}`)].join('\n') : '',
  ].filter(Boolean).join('\n\n');
  const left = [files.length ? count(files.length, 'attachment') : '', days ? count(days, 'log day') : ''].filter(Boolean);
  return { text, stays: left.length ? `${left.join(' and ')} ${files.length + days === 1 ? 'stays' : 'stay'} in the note.` : null };
}
