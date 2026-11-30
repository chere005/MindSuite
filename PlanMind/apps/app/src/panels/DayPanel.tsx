import { View } from 'react-native';
import { useCtx } from '../store';
import { T } from '../theme';
import { Box, Btn, Txt } from '../ui';
import { ScheduleSection } from './day/ScheduleSection';

/** TEMP (drop at merge): the Day panel shows only the schedule, so the schedule can be tried before the lists area's DayPanel lands. */
export function DayPanel() {
  const ctx = useCtx();
  return (
    <Box className="day-panel" data={{ panel: 'day', layout: ctx.phone ? 'phone' : 'wide', tab: ctx.phone ? 'schedule' : null }} style={{ flex: 1, minHeight: 0 }}>
      <View style={[{ flex: 1, minHeight: 0, flexDirection: 'column' }, ctx.phone ? { paddingTop: 6, paddingHorizontal: 12, paddingBottom: 4 } : { width: '50%', paddingRight: 12 }]}>
        <ScheduleSection />
      </View>
      {/* TEMP: the phone's tab bar in its old size (no behavior), so the schedule's phone geometry is the real one. */}
      {ctx.phone && <Box className="day-tabs" role="tablist" style={{ flexDirection: 'row', paddingTop: 4, paddingHorizontal: 4, paddingBottom: 6, borderTopWidth: 1, borderTopColor: T.lineSoft, backgroundColor: T.surface }}>
        {['Schedule', 'To-do', 'Notes'].map(name => (
          <Btn key={name} role="tab" aria={{ selected: String(name === 'Schedule') }} style={{ flex: 1, minHeight: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 8 }}>
            <Txt style={{ fontSize: 11, color: T.dim }}>{name}</Txt>
          </Btn>
        ))}
      </Box>}
    </Box>
  );
}
