import { describe, it, expect } from 'vitest';
import { defaultNoteTitle, insertTimestamp, looksLikeDefaultNoteTitle, stampParts, parseClockField, parseTimeFromText, parseTimeRangeFromText, timeLabel } from '../src/parse';

describe('insertTimestamp — the clock pill in the note editor', () => {
  const at = new Date(2026, 9, 26, 15, 4);
  it('into an empty note, caret after it', () => {
    expect(insertTimestamp('', 0, 0, at)).toEqual({ body: 'Oct 26, 2026 at 3:04pm ', caret: 23 });
  });
  it('after a word gets a space before it, and before one that follows', () => {
    expect(insertTimestamp('Called', 6, 6, at).body).toBe('Called Oct 26, 2026 at 3:04pm ');
    expect(insertTimestamp('ab', 1, 1, at).body).toBe('a Oct 26, 2026 at 3:04pm b');
  });
  it('adds no doubled space where whitespace already sits', () => {
    expect(insertTimestamp('Called \nnext', 7, 7, at)).toEqual({ body: 'Called Oct 26, 2026 at 3:04pm\nnext', caret: 29 });
  });
  it('replaces a selection, and survives a stale one past the end', () => {
    expect(insertTimestamp('a XX b', 2, 4, at).body).toBe('a Oct 26, 2026 at 3:04pm b');
    expect(insertTimestamp('hi', 9, 9, at).body).toBe('hi Oct 26, 2026 at 3:04pm ');
  });
  it('honours the 24-hour clock', () => {
    expect(insertTimestamp('', 0, 0, at, true).body).toBe('Oct 26, 2026 at 15:04 ');
  });
});


describe('defaultNoteTitle — a new note arrives readable', () => {
  it('speaks the app style, not a locale format', () => {
    expect(defaultNoteTitle(new Date(2026, 7, 9, 15, 4))).toBe('Aug 9, 2026 at 3:04pm');
  });
  it('noon and midnight are the two that catch 12-hour clocks out', () => {
    expect(defaultNoteTitle(new Date(2026, 0, 1, 12, 0))).toBe('Jan 1, 2026 at 12pm');
    expect(defaultNoteTitle(new Date(2026, 0, 1, 0, 30))).toBe('Jan 1, 2026 at 12:30am');
  });
});

describe('stampParts — where the read view draws a stamp card', () => {
  it('cuts a stamp out of the words around it', () => {
    expect(stampParts('Called Oct 26, 2026 at 3:04pm done')).toEqual([
      { text: 'Called ', stamp: false },
      { text: 'Oct 26, 2026 at 3:04pm', stamp: true },
      { text: ' done', stamp: false },
    ]);
  });
  it('finds what insertTimestamp writes, in both clocks and on the hour', () => {
    const at = new Date(2026, 9, 26, 15, 0);
    for (const c24 of [false, true]) {
      const { body } = insertTimestamp('', 0, 0, at, c24);
      expect(stampParts(body).filter((p) => p.stamp).map((p) => p.text)).toEqual([body.trim()]);
    }
  });
  it('two stamps, punctuation beside them', () => {
    expect(stampParts('(Oct 1, 2026 at 9am), Oct 2, 2026 at 09:30.').filter((p) => p.stamp).map((p) => p.text))
      .toEqual(['Oct 1, 2026 at 9am', 'Oct 2, 2026 at 09:30']);
  });
  it('leaves plain text and near-misses alone', () => {
    expect(stampParts('Dentist 8/3')).toEqual([{ text: 'Dentist 8/3', stamp: false }]);
    expect(stampParts('')).toEqual([{ text: '', stamp: false }]);
    expect(stampParts('Oct 26, 2026 at 3:045pm').some((p) => p.stamp)).toBe(false);
    expect(stampParts('Octo 26, 2026 at 3pm').some((p) => p.stamp)).toBe(false);
  });
});

describe('looksLikeDefaultNoteTitle', () => {
  it('recognises what defaultNoteTitle writes, at any hour', () => {
    for (const d of [new Date(2026, 7, 9, 15, 4), new Date(2026, 0, 1, 12, 0), new Date(2026, 11, 31, 0, 30)]) {
      expect(looksLikeDefaultNoteTitle(defaultNoteTitle(d))).toBe(true);
    }
  });
  it('leaves a real name alone — including one with a date in it', () => {
    expect(looksLikeDefaultNoteTitle('Dentist 8/3')).toBe(false);
    expect(looksLikeDefaultNoteTitle('Aug 9 shopping')).toBe(false);
    expect(looksLikeDefaultNoteTitle('')).toBe(false);
  });
});

describe('timeLabel — 12- or 24-hour, per the owner\'s Settings choice', () => {
  // One setting on 'suite', honoured by web, iOS, the watch and the widget.
  // The native two cannot read a pref record, so watchFeed carries the flag;
  // this is the rule they all implement.
  it('12-hour by default — an account that never touches the setting sees no change', () => {
    expect(timeLabel('15:30')).toBe('3:30pm');
    expect(timeLabel('14:00')).toBe('2pm');
    expect(timeLabel('09:05')).toBe('9:05am');
    expect(timeLabel('00:00')).toBe('12am');
    expect(timeLabel('12:00')).toBe('12pm');
  });

  it('24-hour keeps the leading zero AND the minutes', () => {
    // "9" on a 24-hour clock reads like a number, not a time — dropping
    // ':00' is a 12-hour habit and does not carry over.
    expect(timeLabel('15:30', true)).toBe('15:30');
    expect(timeLabel('14:00', true)).toBe('14:00');
    expect(timeLabel('09:05', true)).toBe('09:05');
    expect(timeLabel('00:00', true)).toBe('00:00');
    expect(timeLabel('12:00', true)).toBe('12:00');
  });

  it('empty stays empty in both', () => {
    expect(timeLabel(null)).toBe('');
    expect(timeLabel(null, true)).toBe('');
  });
});

/**
 * THE TIME FIELDS — the owner, 2026-09-03: "in all input fields that allow a time
 * specification ... also allow a specification like 12:30 (which would assume
 * pm) or 5:00 (would assume PM).. 6-8 will assume pm unless specified, then
 * 9-11 will assume am.. 12-5 is pm".
 *
 * The hour's own half of the day is pinned in spec/parse.json, which the
 * native cores replay. What is HERE is the second door: a box whose only job
 * is a time can read the lone number the add line deliberately will not.
 */
describe('parseClockField — a box that can only be holding a time', () => {
  it('reads the lone hour, and puts it in the half of the day the owner means', () => {
    // 9, 10, 11 morning; noon through eight afternoon and evening.
    const want: Record<string, string> = {
      '9': '09:00', '10': '10:00', '11': '11:00',
      '12': '12:00', '1': '13:00', '2': '14:00', '5': '17:00',
      '6': '18:00', '7': '19:00', '8': '20:00',
    };
    for (const [typed, expected] of Object.entries(want)) {
      expect(parseClockField(typed)).toBe(expected);
    }
  });
  it('reads a clock time the same way, with or without the meridiem', () => {
    expect(parseClockField('12:30')).toBe('12:30');
    expect(parseClockField('5:00')).toBe('17:00');
    expect(parseClockField('9:15')).toBe('09:15');
    expect(parseClockField(' 2:30 pm ')).toBe('14:30');
    expect(parseClockField('5:00am')).toBe('05:00');   // said out loud, and believed
  });
  it('takes an unambiguous 24-hour time at its word', () => {
    expect(parseClockField('15:30')).toBe('15:30');
    expect(parseClockField('23')).toBe('23:00');
    expect(parseClockField('0')).toBe('00:00');
  });
  it('refuses what is not a time at all', () => {
    for (const junk of ['', '  ', 'abc', '24', '25', '12:60', '5 apples', '9-10']) {
      expect(parseClockField(junk)).toBeNull();
    }
  });
});

describe('the add line is not a time field', () => {
  it('leaves a lone number alone — it is a count, a page, an aisle', () => {
    // The looser rule must not leak out of parseClockField. This is the half
    // The owner chose (2026-09-03) when asked where the bare hour should apply.
    expect(parseTimeFromText('buy 3 apples')[1]).toBeNull();
    expect(parseTimeFromText('read pages 9-10')[1]).toBeNull();
    expect(parseTimeRangeFromText('lunch 6-8')[1]).toBeNull();
  });
  it('but reads a written clock time, because a colon is not a quantity', () => {
    expect(parseTimeFromText('Lunch 12:30')).toEqual(['Lunch', '12:30']);
    expect(parseTimeRangeFromText('Lunch 12:30-2:00')).toEqual(['Lunch', '12:30', '14:00']);
  });
  it('flips a bare range that would otherwise read backwards', () => {
    // 1 assumes pm and 11 assumes am, which runs backwards; the END moves.
    expect(parseTimeRangeFromText('1:00-11:00')).toEqual(['', '13:00', '23:00']);
  });
});

describe('noon — the one time said as a word (the owner, 2026-12-27)', () => {
  it('is 12:00 in any case, with or without its 12', () => {
    for (const said of ['noon', 'Noon', 'NOON', 'nOoN', '12 noon', '12noon', '12 Noon']) {
      expect(parseTimeFromText(`lunch ${said}`), said).toEqual(['lunch', '12:00']);
      expect(parseClockField(said), said).toBe('12:00');
    }
  });
  it('takes the word that hands it in, and only at or on', () => {
    expect(parseTimeFromText('Lunch at Noon with Sam')).toEqual(['Lunch with Sam', '12:00']);
    expect(parseTimeFromText('report due by noon')).toEqual(['report due by', '12:00']);
  });
  it('is not found inside another word', () => {
    expect(parseTimeFromText('free afternoon')).toEqual(['free afternoon', null]);
    expect(parseTimeFromText('noontime walk')).toEqual(['noontime walk', null]);
    expect(parseClockField('afternoon')).toBeNull();
  });
  it('gives way to a time written in figures', () => {
    expect(parseTimeFromText('High Noon 8pm')).toEqual(['High Noon', '20:00']);
    expect(parseTimeFromText('High Noon 20:15')).toEqual(['High Noon', '20:15']);
  });
  it('stands on either side of a range, and lends its pm', () => {
    expect(parseTimeRangeFromText('lunch noon-1pm')).toEqual(['lunch', '12:00', '13:00']);
    expect(parseTimeRangeFromText('lunch Noon to 1')).toEqual(['lunch', '12:00', '13:00']);
    expect(parseTimeRangeFromText('NOON – 2:30')).toEqual(['', '12:00', '14:30']);
    expect(parseTimeRangeFromText('class 11am-noon')).toEqual(['class', '11:00', '12:00']);
    expect(parseTimeRangeFromText('class 10 until Noon')).toEqual(['class', '10:00', '12:00']);
    expect(parseTimeRangeFromText('class 10:30-12 noon')).toEqual(['class', '10:30', '12:00']);
    expect(parseTimeRangeFromText('free afternoon-2pm')).toEqual(['free afternoon-2pm', null, null]);
  });
  it('leaves every range written in figures as it was read before', () => {
    expect(parseTimeRangeFromText('9am-10am')).toEqual(['', '09:00', '10:00']);
    expect(parseTimeRangeFromText('lunch 12-1pm')).toEqual(['lunch', '12:00', '13:00']);
    expect(parseTimeRangeFromText('11-1pm')).toEqual(['', '11:00', '13:00']);
    expect(parseTimeRangeFromText('11am-1')).toEqual(['', '11:00', '13:00']);
    expect(parseTimeRangeFromText('12:30-2:00')).toEqual(['', '12:30', '14:00']);
    expect(parseTimeRangeFromText('score 9-10')).toEqual(['score 9-10', null, null]);
    expect(parseTimeRangeFromText('3 p.m. to 4:30 P.M')).toEqual(['', '15:00', '16:30']);
  });
  it('reads a range whatever the case of its words', () => {
    expect(parseTimeRangeFromText('3PM TO 4PM')).toEqual(['', '15:00', '16:00']);
    expect(parseTimeRangeFromText('3pm Until 4')).toEqual(['', '15:00', '16:00']);
  });
});

describe('midnight and midday — the other times with names (the owner, 2026-12-27)', () => {
  it('midnight is 00:00 and midday 12:00, in any case, with or without a 12', () => {
    for (const said of ['midnight', 'Midnight', 'MIDNIGHT', '12 midnight', '12midnight']) {
      expect(parseTimeFromText(`fireworks at ${said}`), said).toEqual(['fireworks', '00:00']);
      expect(parseClockField(said), said).toBe('00:00');
    }
    for (const said of ['midday', 'Midday', 'MID-DAY', 'mid-day', '12 midday']) {
      expect(parseTimeFromText(`lunch ${said}`), said).toEqual(['lunch', '12:00']);
      expect(parseClockField(said), said).toBe('12:00');
    }
  });
  it('is not found inside another word, and gives way to figures', () => {
    expect(parseTimeFromText('midnights are long')).toEqual(['midnights are long', null]);
    expect(parseTimeFromText('Midnight Mass 11pm')).toEqual(['Midnight Mass', '23:00']);
  });
  it('stands on either side of a range, and lends its half of the day', () => {
    expect(parseTimeRangeFromText('party 8pm-midnight')).toEqual(['party', '20:00', '00:00']);
    expect(parseTimeRangeFromText('party 10 until Midnight')).toEqual(['party', '22:00', '00:00']);
    expect(parseTimeRangeFromText('watch midnight-2')).toEqual(['watch', '00:00', '02:00']);
    expect(parseTimeRangeFromText('shift noon to midnight')).toEqual(['shift', '12:00', '00:00']);
    expect(parseTimeRangeFromText('shift MIDNIGHT – Noon')).toEqual(['shift', '00:00', '12:00']);
    expect(parseTimeRangeFromText('lunch midday-1:30')).toEqual(['lunch', '12:00', '13:30']);
  });
  it('names no hour for the vague words', () => {
    for (const said of ['morning', 'evening', 'tonight', 'afternoon']) expect(parseTimeFromText(`call ${said}`), said).toEqual([`call ${said}`, null]);
  });
});

