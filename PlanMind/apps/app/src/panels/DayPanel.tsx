import { View } from 'react-native';
import { useCtx } from '../store';
import { Box } from '../ui';
import { ScheduleSection } from './day/ScheduleSection';

/** TEMP (drop at merge): the Day panel shows only the schedule, so the schedule can be tried before the lists area's DayPanel lands. */
export function DayPanel() {
  const ctx = useCtx();
  return (
    <Box className="day-panel" data={{ panel: 'day', layout: ctx.phone ? 'phone' : 'wide', tab: ctx.phone ? 'schedule' : null }} style={{ flex: 1, minHeight: 0 }}>
      <View style={[{ flex: 1, minHeight: 0, flexDirection: 'column' }, ctx.phone ? { paddingTop: 6, paddingHorizontal: 12, paddingBottom: 4 } : { width: '50%', paddingRight: 12 }]}>
        <ScheduleSection />
      </View>
    </Box>
  );
}
