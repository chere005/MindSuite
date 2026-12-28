/**
 * The suite's swatch tray: tapping a row's colour swatch opens the app's
 * palette as a row of dots; tapping one sets it and the tray folds away.
 * The swatch never moves — the tray drops in beneath the row, or with
 * `beside` opens along it, where nothing can cut it or lie over it.
 */
import { RING, ringPad } from '../ring';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { themed, T } from '../theme';

export function SwatchTray({
  palette,
  color,
  onPick,
  size = 22,
  testID,
  label,
  open: held,
  onOpen,
  beside = false,
}: {
  palette: readonly string[];
  color: string;
  onPick: (hex: string) => void;
  size?: number;
  testID?: string;
  /** What a screen reader calls the swatch; the dots then have names too. */
  label?: string;
  /** Whether it is open, for a caller that closes it (Escape, a click elsewhere). */
  open?: boolean;
  onOpen?: (open: boolean) => void;
  beside?: boolean;
}) {
  const [own, setOwn] = useState(false);
  const open = held ?? own;
  const setOpen = onOpen ?? setOwn;
  const named = label !== undefined;
  return (
    <View>
      <Pressable
        testID={testID}
        accessibilityRole={named ? 'button' : undefined}
        accessibilityLabel={label}
        aria-expanded={named ? open : undefined}
        onPress={() => setOpen(!open)}
        hitSlop={8}
        style={[s.swatch, { width: size, height: size, borderRadius: size / 2, backgroundColor: color }, open && s.swatchOpen]}
      />
      {open && (
        <View style={[s.tray, beside && { top: (size - 36) / 2, left: size + 6 }]}>
          {palette.map((hex, i) => (
            <Pressable
              key={hex}
              testID={testID ? `${testID}-${hex.slice(1)}` : undefined}
              accessibilityRole={named ? 'button' : undefined}
              accessibilityLabel={named ? `Color ${i + 1}` : undefined}
              aria-current={named && hex === color ? 'true' : undefined}
              onPress={() => { onPick(hex); setOpen(false); }}
              hitSlop={4}
              style={[s.trayDot, { backgroundColor: hex }, hex === color && s.trayDotOn]}
            />
          ))}
        </View>
      )}
    </View>
  );
}

const s = themed(() => StyleSheet.create({
  swatch: { borderWidth: RING, borderColor: T.line },
  swatchOpen: { borderColor: T.accent, borderWidth: 2 },
  tray: {
    position: 'absolute', top: 26, left: -4, zIndex: 50,
    flexDirection: 'row', gap: 7, padding: ringPad(7),
    backgroundColor: T.surface2, borderWidth: RING, borderColor: T.line, borderRadius: 999,
  },
  trayDot: { width: 20, height: 20, borderRadius: 10 },
  trayDotOn: { borderWidth: 2, borderColor: T.text },
}));
