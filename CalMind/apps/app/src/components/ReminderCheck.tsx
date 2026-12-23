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

// The day list (`compact`) and the Reminders list each size the circle to the capitals of the words beside it
// (listlayout.ts), so it grows with the text. Only the drawing is that small: the tap reaches as far as it did. Both use
// the same centred stroke, independent of the font and its line metrics.
export function ReminderCheck({ testID, label, checked, overdue, compact, onPress }: Props) {
  const { size, raise, slop } = useCircle(compact ? 'day' : 'list');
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
      style={[s.circle, { width: size, height: size, borderRadius: size / 2, transform: [{ translateY: raise }] }, overdue && s.overdue, checked && s.checked]}>
      {/* hitSlop does nothing on the web: a transparent child past the edges takes the press there (ui's WebHitSlop). */}
      {Platform.OS === 'web' && <View style={{ position: 'absolute', top: -slop.top, bottom: -slop.bottom, left: -slop.left, right: -slop.right }} />}
      {checked && <CheckMark size={size - 2} stroke={2.2} color={T.accentInk} />}
    </Pressable>
  );
}

const s = themed(() => StyleSheet.create({
  circle: {
    borderWidth: 2, borderColor: T.muted,
    alignItems: 'center', justifyContent: 'center',
  },
  overdue: { borderColor: T.overdue },
  checked: { backgroundColor: T.accent, borderColor: T.accent },
}));
