import { CIRCLE_STROKE } from '@mind/core/checkcircle';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { T, themed } from '../theme';
import { useCircle } from '../listlayout';
import { CheckMark } from './CheckMark';
import { mixHex } from './panecolors';

// Fade the folder hue toward the theme's secondary text. Fading toward
// the background made pale colours nearly disappear in the light theme.
export function completedLabel(color: string) {
  return /^#[0-9a-f]{6}$/i.test(color) ? mixHex(T.dim, color, 0.32) : T.dim;
}

type Props = {
  testID: string;
  label: string;
  checked: boolean;
  overdue?: boolean;
  compact?: boolean;
  onPress: () => void;
};

// The suite's check circle (listlayout.ts, @mind/core/checkcircle) in the day list (`compact`) and the Reminders list: it
// grows with the text and stands level with its capitals, and the tap reaches further than the drawing. Both use the same
// centred stroke, independent of the font and its line metrics.
export function ReminderCheck({ testID, label, checked, overdue, compact, onPress }: Props) {
  const { size, ring, tick, raise, slop } = useCircle(compact ? 'day' : 'list');
  // React Native Web handles Space for buttons but skips role="checkbox".
  const keyboard = Platform.OS === 'web' ? {
    onKeyDown(event: React.KeyboardEvent) {
      if (event.key !== ' ') return;
      event.preventDefault();
      if (!event.repeat) onPress();
    },
  } : {};
  return (
    <Pressable {...keyboard} testID={testID} accessibilityRole="checkbox" accessibilityLabel={label}
      aria-checked={checked} onPress={onPress} hitSlop={slop}
      style={[s.circle, { width: size, height: size, borderRadius: size / 2, borderWidth: ring, transform: [{ translateY: raise }] }, overdue && s.overdue, checked && s.checked]}>
      {/* hitSlop does nothing on the web: a transparent child past the edges takes the press there (ui's WebHitSlop). */}
      {Platform.OS === 'web' && <View style={{ position: 'absolute', top: -slop.top, bottom: -slop.bottom, left: -slop.left, right: -slop.right }} />}
      {checked && <CheckMark size={tick} stroke={CIRCLE_STROKE} color={T.accentInk} />}
    </Pressable>
  );
}

const s = themed(() => StyleSheet.create({
  circle: {
    borderColor: T.muted,
    alignItems: 'center', justifyContent: 'center',
  },
  overdue: { borderColor: T.overdue },
  checked: { backgroundColor: T.accent, borderColor: T.accent },
}));
