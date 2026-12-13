import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  blankAim, blankThirds, bothOwners, canonicalOwners, defaultBase, isSolo, newChoreOwners, newOwners, nextOwners, otherPerson, parsePeople, people, personLists,
  pickerColors, pickerRows, resolveLanes, resolveSelection, setPeople, switchBase, toggleOverlay,
  type ListRecord, type Settings,
} from '../src/planner';

// A solo planner: an account that is neither the owner nor the partner plans alone. One person, no partner, no Both.
const CAMP = '11111111-1111-4111-8111-111111111111';
const stamp = { revision: 1, updatedAt: '2026-10-30T00:00:00Z' };
const lists: ListRecord[] = [
  { id: 'guest', kind: 'person', name: 'Guest', color: 'green', order: 0, ...stamp },
  { id: CAMP, kind: 'custom', name: 'Camping', color: 'blue', order: 1, ...stamp },
];
const settings: Settings = { bothColor: 'purple', revision: 1, updatedAt: '2026-10-30T00:00:00Z' };
const household = { ...people() };

beforeEach(() => { setPeople({ owner: 'guest', partner: null }); });
afterEach(() => { setPeople(household); });

describe('solo people', () => {
  it('parses one account with no partner, and still the household', () => {
    expect(parsePeople({ owner: 'guest', partner: null })).toEqual({ owner: 'guest', partner: null });
    expect(parsePeople({ owner: 'guest' })).toBeNull();
    expect(parsePeople({ owner: 'guest', partner: undefined })).toBeNull();
    expect(parsePeople({ owner: 'both', partner: null })).toBeNull();
    expect(parsePeople({ owner: 'guest', partner: 'guest' })).toBeNull();
    expect(parsePeople({ owner: 'alex', partner: 'sam' })).toEqual({ owner: 'alex', partner: 'sam' });
  });
  it('is one person list, with no Both and no other person', () => {
    expect(isSolo()).toBe(true);
    expect(personLists()).toEqual(['guest']);
    expect(defaultBase()).toBe('guest');
    expect(() => bothOwners()).toThrow();
    expect(() => otherPerson('guest')).toThrow();
    setPeople(household);
    expect(isSolo()).toBe(false);
    expect(defaultBase()).toBe('both');
    expect(personLists()).toHaveLength(2);
  });
  it('has no linked owners', () => {
    expect(canonicalOwners(['guest'])).toEqual(['guest']);
    expect(canonicalOwners(['guest', 'sam'])).toBeNull();
    expect(canonicalOwners(['alex', 'sam'])).toBeNull();
  });
});

describe('solo selection', () => {
  it('resolves Both, an unknown list and nothing to the person\'s own list', () => {
    expect(resolveSelection({ base: 'both', overlays: [] }, lists)).toEqual({ base: 'guest', overlays: [] });
    expect(resolveSelection({ base: 'gone', overlays: [] }, lists)).toEqual({ base: 'guest', overlays: [] });
    expect(resolveSelection(undefined as never, lists)).toEqual({ base: 'guest', overlays: [] });
    expect(resolveSelection({ base: CAMP, overlays: [CAMP] }, lists)).toEqual({ base: CAMP, overlays: [] });
  });
  it('lists the person and the custom lists, never a Both row', () => {
    const rows = pickerRows(lists, { base: 'guest', overlays: [] });
    expect(rows.map(r => r.id)).toEqual(['guest', CAMP]);
    expect(rows.some(r => r.kind === 'both')).toBe(false);
    expect(rows[0]).toMatchObject({ selected: true, checked: true });
  });
  it('one lane for the default view, and a custom list ticked on top is a second', () => {
    expect(resolveLanes({ base: 'both', overlays: [] }, lists, 'guest').map(l => l.listId)).toEqual(['guest']);
    expect(resolveLanes({ base: 'guest', overlays: [CAMP] }, lists, 'guest').map(l => l.listId)).toEqual(['guest', CAMP]);
  });
  it('switching to Both is ignored, and unticking the base custom list returns to the person', () => {
    expect(switchBase({ base: 'guest', overlays: [] }, 'both', lists)).toEqual({ base: 'guest', overlays: [] });
    expect(toggleOverlay({ base: CAMP, overlays: [] }, CAMP, lists).selection.base).toBe('guest');
  });
  it('colors the base by the list, never by Both', () => {
    expect(pickerColors({ base: 'both', overlays: [CAMP] }, lists, settings)).toEqual(['green', 'blue']);
  });
  it('new items are the person\'s, with no thirds on a blank line', () => {
    const sel = { base: 'guest', overlays: [] };
    const lanes = resolveLanes(sel, lists, 'guest');
    expect(newOwners(sel, lists, settings)).toEqual({ owners: ['guest'], color: 'green' });
    expect(newOwners({ base: 'both', overlays: [] }, lists, settings).owners).toEqual(['guest']);
    expect(blankThirds(sel, lists, settings, lanes)).toBe(false);
    for (const across of [0, 0.5, 0.99, NaN]) expect(blankAim(sel, lists, settings, lanes, across)).toMatchObject({ side: 'only', owners: ['guest'] });
    const two = resolveLanes({ base: 'guest', overlays: [CAMP] }, lists, 'guest');
    expect(blankAim({ base: 'guest', overlays: [CAMP] }, lists, settings, two, 0.9)).toMatchObject({ side: 'lane', lane: 1, owners: [CAMP] });
  });
});

describe('solo chores', () => {
  it('belong to the person: nothing cycles to a partner or Both', () => {
    expect(newChoreOwners()).toEqual(['guest']);
    expect(nextOwners(['guest'])).toEqual(['guest']);
    expect(nextOwners(['alex', 'sam'])).toEqual(['guest']);
  });
});
