import { expect, test, vi } from 'vitest';

// The component file imports react-native, the store and the theme; only the two pure functions are under test.
vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  StyleSheet: { create: (x: unknown) => x },
  Text: 'Text', TextInput: 'TextInput', View: 'View',
}));
vi.mock('../src/store', () => ({ useStore: () => ({}) }));
vi.mock('../src/theme', () => ({ themed: (f: () => unknown) => f(), T: { danger: 'danger', gold: 'gold', accent: 'accent', dim: 'dim' } }));
vi.mock('../src/ui', () => ({ SYNC_DOT: 8 }));
import { syncLook, syncWord } from '../src/components/SyncDot';

// What the one dot and the one word say, in every combination that matters for
// a refused write into a partner's list (sharedTrouble).

const L = (sync: Parameters<typeof syncLook>[0], persist: boolean, shared: boolean, refused: string[] = []) =>
  syncLook(sync, persist, refused, 'too_large', shared);

test('a take-back on the partner list says so, not "offline"', () => {
  expect(L('idle', false, true).text).toMatch(/partner.*not saved/i);
  expect(L('idle', false, true).text).not.toMatch(/offline/i);
  expect(syncWord('idle', false, true)).toBe('Not saved');
});

test('it is told even while the own sync is offline or syncing', () => {
  expect(L('offline', false, true).text).toMatch(/partner.*not saved/i);
  expect(L('syncing', false, true).text).toMatch(/partner.*not saved/i);
  expect(syncWord('offline', false, true)).toBe('Not saved');
});

test('it never hides a standing refusal or a device that cannot save', () => {
  expect(L('refused', false, true, ['Long note']).text).toMatch(/Long note.*too long/);
  expect(L('idle', true, true).text).toMatch(/cannot save its copy/);
  expect(L('idle', true, true).color).toBe(L('idle', true, false).color);
});

test('without it nothing changes', () => {
  expect(L('offline', false, false).text).toMatch(/^Offline/);
  expect(L('idle', false, false).text).toMatch(/^Online/);
  expect(syncWord('idle', false)).toBe('Saved');
  expect(syncWord('offline', false)).toBe('Offline');
});

test('a lost reply says unconfirmed until the partner list can be checked', () => {
  expect(syncLook('idle', false, [], 'too_large', 'unconfirmed')).toEqual({ color: 'gold', text: 'Could not confirm whether a change to your partner’s list was saved.' });
  expect(syncWord('idle', false, 'unconfirmed')).toBe('Unconfirmed');
  expect(syncWord('refused', false, 'unconfirmed')).toBe('Not saved');
});

test('local mode (no account) never claims to be synced, and never hides a failed save', () => {
  const local = syncLook('idle', false, [], 'too_large', false, true);
  expect(local.text).toMatch(/this device only/i);
  expect(local.text).not.toMatch(/synced/i);
  expect(local.color).toBe('dim');
  expect(syncLook('idle', true, [], 'too_large', false, true).text).toMatch(/cannot save its copy/);
  expect(syncLook('idle', false).text).toMatch(/^Online/); // off by default
});

test('a full note storage says so in its own words: no "too long", no 64 KB, no split', () => {
  const one = syncLook('refused', false, ['Trip photos'], 'storage_full');
  expect(one).toEqual({ color: 'danger', text: '“Trip photos” could not sync — your account’s storage for note attachments is full. This note is on this device only for now. Remove photos, files or long notes you no longer need; the space comes back within an hour.' });
  const none = syncLook('refused', false, [], 'storage_full');
  expect(none.text).toBe('A note could not sync — your account’s storage for note attachments is full. This note is on this device only for now. Remove photos, files or long notes you no longer need; the space comes back within an hour.');
  for (const t of [one.text, none.text]) expect(t).not.toMatch(/too long|KB|split|shorten|malformed/i);
  // The other two kinds keep their words.
  expect(syncLook('refused', false, ['Long note'], 'too_large').text).toBe('“Long note” is too long to save — it is on this device only. Shorten it to sync.');
  expect(syncLook('refused', false, ['Odd'], 'invalid').text).toMatch(/malformed/);
  // It never outranks a device that cannot save its own copy.
  expect(syncLook('refused', true, ['Trip photos'], 'storage_full').text).toMatch(/cannot save its copy/);
});

test('a refused change that is kept on this device says so and where, and is still not saved', () => {
  const look = syncLook('idle', false, [], 'too_large', 'kept');
  expect(look.color).toBe('danger');
  expect(look.text).toMatch(/partner.*not saved.*kept on this device.*Settings/i);
  expect(syncWord('idle', false, 'kept')).toBe('Not saved');
});
