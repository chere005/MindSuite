import { StyleSheet } from 'react-native';
import { useCtx } from '../../store';
import { T, themed } from '../../theme';
import { Box, Txt } from '../../ui';
import { DayChores } from '../chores/DayChores';

/**
 * A desktop Day's Chores (the DOM app's day/ChoresSection.ts): while the Schedule's Chores switch is on, the Day panel draws this in place of
 * the To-do section (the same box, the same height, under Priorities) and it lists the day's chores as the phone's Chores page does: today's,
 * Missed (Fri / Let go) or Friday's Catch-up, turns sent to Friday or let go with their undo chips, the done pile at the bottom, a cadence
 * badge on a weekly, Week A / B or monthly one, and Saturday as a day off. Chores ignore the picker's lists: both of us see every chore, while
 * the Schedule, Priorities and Notes keep following the selection. The list scrolls inside itself when it is long (it keeps the To-do list's
 * 13 lines of height).
 */
export function ChoresSection() {
  const ctx = useCtx();
  return (
    <Box className="day-sec day-chores" role="region" aria-label="Chores" style={s.sec}>
      <Box className="day-todohead" style={s.head}>
        <Txt className="day-label" heading={2} style={s.label}>Chores</Txt>
      </Box>
      <DayChores ctx={ctx} phone={false} />
    </Box>
  );
}

const s = themed(() => StyleSheet.create({
  sec: { minWidth: 0, marginTop: 10, flexGrow: 3, flexShrink: 1, flexBasis: 'auto', flexDirection: 'column' },
  head: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 },
  label: { fontSize: 12, fontWeight: '500', color: T.dim, marginBottom: 4 },
}));
