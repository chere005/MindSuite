import { Platform, Pressable, StyleSheet } from 'react-native';
import { T, themed } from '../theme';
import { WebHitSlop } from '../ui';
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

// The calendar keeps its small face and the list a slightly larger one, sized to
// its 16px words (24 looked too large beside them, the owner, 2026-12-22). Both use
// the same centred stroke, independent of the font and its line metrics.
export function ReminderCheck({ testID, label, checked, overdue, compact, onPress }: Props) {
  const size = compact ? 11 : 12;
  const slop = compact ? 8 : 11;   // the list's smaller face keeps the reach the larger one had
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
      style={[s.circle, compact && s.compact, overdue && s.overdue, checked && s.checked]}>
      <WebHitSlop slop={slop} />
      {checked && <CheckMark size={size} color={T.accentInk} />}
    </Pressable>
  );
}

const s = themed(() => StyleSheet.create({
  circle: {
    width: 18, height: 18, borderRadius: 9, borderWidth: 2, borderColor: T.muted,
    alignItems: 'center', justifyContent: 'center',
  },
  compact: { width: 16, height: 16, borderRadius: 8 },
  overdue: { borderColor: T.overdue },
  checked: { backgroundColor: T.accent, borderColor: T.accent },
}));
