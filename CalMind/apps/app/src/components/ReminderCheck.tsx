import { Platform, Pressable, StyleSheet } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { T, themed } from '../theme';
import { WebHitSlop } from '../ui';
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

// The calendar keeps its small face and the list its larger one. Both use
// the same centred stroke, independent of the font and its line metrics.
export function ReminderCheck({ testID, label, checked, overdue, compact, onPress }: Props) {
  const size = compact ? 11 : 16;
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
      aria-checked={checked} onPress={onPress} hitSlop={8}
      style={[s.circle, compact && s.compact, overdue && s.overdue, checked && s.checked]}>
      <WebHitSlop />
      {checked && (
        <Svg accessible={false} aria-hidden width={size} height={size} viewBox="0 0 12 12">
          <Path d="M2 6 L4.65 8.65 L10 3.35" fill="none" stroke={T.accentInk}
            strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" />
        </Svg>
      )}
    </Pressable>
  );
}

const s = themed(() => StyleSheet.create({
  circle: {
    width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: T.muted,
    alignItems: 'center', justifyContent: 'center',
  },
  compact: { width: 16, height: 16, borderRadius: 8 },
  overdue: { borderColor: T.overdue },
  checked: { backgroundColor: T.accent, borderColor: T.accent },
}));
