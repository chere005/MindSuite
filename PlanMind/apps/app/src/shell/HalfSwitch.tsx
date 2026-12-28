import { StyleSheet, View } from 'react-native';
import { RING, ringPad } from '../ring';
import { T, themed } from '../theme';
import { Box, Btn, FONT, Txt } from '../ui';
import { ui, useUi } from '../ui-state';
import { useTurnSpot } from '../panels/day/todoDrop';
import { announce } from './Shell';

/** The width the switch takes on the date row. */
export const HALF_WIDTH = 88;

/**
 * The phone's AM | PM switch, at the right end of the date row on the Day's Schedule tab (the owner, 2026-12-28: "am/pm switch needs to be on
 * the planmind page itself not behind hamburger"). It is on the row that is there already, so the schedule loses no height. The half is
 * ui-state's, the same one a desktop's switch on the Schedule heading sets; ScheduleSection saves an entry being edited before it turns.
 * A 34px face in 44px targets, as the date beside it is. A to-do held over the other half turns to it (day/todoDrop.ts).
 */
export function HalfSwitch() {
  const { half } = useUi();
  const spots = { am: useTurnSpot('am', half !== 'am'), pm: useTurnSpot('pm', half !== 'pm') };
  return (
    <Box className="day-half" role="group" aria-label="Part of the day" style={s.group}>
      <View style={s.face} pointerEvents="none" />
      {(['am', 'pm'] as const).map(h => {
        const on = half === h;
        return (
          <Btn key={h} ref={spots[h].ref} onLayout={spots[h].onLayout} data={{ half: h }} aria={{ pressed: String(on) }} style={s.target}
            onPress={() => { ui.setHalf(h); announce(h === 'pm' ? 'PM: the schedule shows 9p to 7a.' : 'AM: the schedule shows 7a to 9p.'); }}>
            <Box className="day-half-face" style={[s.part, h === 'am' ? s.first : s.last, on && s.partOn]}><Txt style={[s.text, on && { color: T.text }]}>{h === 'am' ? 'AM' : 'PM'}</Txt></Box>
          </Btn>
        );
      })}
    </Box>
  );
}

const s = themed(() => StyleSheet.create({
  group: { position: 'relative', width: HALF_WIDTH, height: 44, flexDirection: 'row', alignItems: 'center', flexShrink: 0 },
  face: { position: 'absolute', left: 0, right: 0, top: 5, height: 34, borderWidth: RING, borderColor: T.line, borderRadius: 999 },
  target: { flex: 1, height: 44, justifyContent: 'center', borderRadius: 22 },
  part: { height: 30, borderRadius: 999, borderWidth: RING, borderColor: 'transparent', alignItems: 'center', justifyContent: 'center', paddingHorizontal: ringPad(2) },
  first: { marginLeft: 2 },
  last: { marginRight: 2 },
  partOn: { backgroundColor: T.accentSoft, borderColor: T.accent },
  text: { fontSize: 13, color: T.dim, fontFamily: FONT },
}));
