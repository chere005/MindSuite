import { StyleSheet } from 'react-native';
import { monthChores } from '@planmind/core';
import { useCtx } from '../../store';
import { T, themed } from '../../theme';
import { Box, Txt } from '../../ui';
import { ChoreRowView } from './ChoreRow';

/**
 * The Month's chores as a list (the DOM app's MonthChores.ts): a "Monthly" group with the month's monthly turns, then a group for each
 * Monday-to-Sunday week that touches the month, named "Nov 2–8 · Week A", with that week's Week A / Week B turns that fall in the month. Every
 * row is a chip tinted by its owner that says its day ("Thu 12"), a button that opens that Day. A phone draws it under the planner's Month grid
 * (inside its `.wm-chorelist`) and on the Chores tab; a desktop has no list, its calendar carries the same turns in each day (ChoreChip).
 */
export function MonthChoresList() {
  const ctx = useCtx();
  const month = monthChores(ctx.choreInput, ctx.date);
  const groups = [
    { key: 'monthly', label: 'Monthly', rows: month.monthly, letter: true },
    ...month.weeks.map(week => ({ key: week.monday, label: week.label, rows: week.rows, letter: false })),
  ].filter(group => group.rows.length);
  return (
    <Box className="ch-month">
      {groups.map((group, i) => [
        <Txt key={`h-${group.key}`} className="ch-label" heading={3} style={[s.label, i > 0 && s.labelNext]}>{group.label}</Txt>,
        <Box key={`l-${group.key}`} className="ch-list" role="list" style={s.list}>
          {group.rows.map(row => <ChoreRowView key={row.id} row={row} ctx={ctx} options={{ chip: true, date: true, letter: group.letter, size: 'big' }} />)}
        </Box>,
      ])}
    </Box>
  );
}

const s = themed(() => StyleSheet.create({
  label: { margin: 0, paddingTop: 8, paddingBottom: 3, fontSize: 12, fontWeight: '500', lineHeight: 16, color: T.dim },
  labelNext: { paddingTop: 12 },
  list: { flexDirection: 'column', gap: 6 },
}));
