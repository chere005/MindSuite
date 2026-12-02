import { expect, test, vi } from 'vitest';

vi.mock('react', () => ({ useMemo: (f: () => unknown) => f(), useRef: (v: unknown) => ({ current: v }) }));
vi.mock('../src/store', () => ({ useStore: () => ({}) }));
import { noDestinationMessage } from '../src/addline';

test('before the first sync the destinations are "still loading"', () => {
  expect(noDestinationMessage('event', false)).toMatch(/calendars are still loading/);
  expect(noDestinationMessage('reminder', false)).toMatch(/lists are still loading/);
  expect(noDestinationMessage('note', false)).toMatch(/folders are still loading/);
});

test('after it, an account with none says there is nothing to file into, never "loading"', () => {
  expect(noDestinationMessage('event', true)).toMatch(/no calendar/);
  expect(noDestinationMessage('reminder', true)).toMatch(/no list/);
  expect(noDestinationMessage('note', true)).toMatch(/no folder/);
  for (const k of ['event', 'reminder', 'note'] as const) expect(noDestinationMessage(k, true)).not.toMatch(/loading/);
});
