import { RING, ringPad } from './ring';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from './Typography';
import type { AssignMode } from '@acctmind/core';
import { DollarIcon, FlagIcon } from './Icons';
import { T, TAP } from './theme';

export function AssignmentButtons({ prefix, off = false, scoped = false, tall = false, onAssign }: {
  prefix: string;
  off?: boolean;
  scoped?: boolean;
  /** On the phone budget's bar: pills the height of All and Clear beside them (the owner, 2026-12-23). */
  tall?: boolean;
  onAssign: (mode: AssignMode) => void;
}) {
  return (
    <>
      <AssignBtn onPress={() => onAssign('zero')} label="Set available to zero" off={off} wide={scoped} tall={tall} testID={`${prefix}-zero`}>
        <Text {...(tall ? { step: 'keep' as const, maxFontSizeMultiplier: 1.35 } : null)} style={[styles.assignZero, tall && styles.assignEqTall]}>0</Text>
      </AssignBtn>
      <AssignBtn onPress={() => onAssign('needs')} label="Assign up to what is needed" off={off} wide={scoped} tall={tall} testID={`${prefix}-needs`}>
        <FlagIcon />
      </AssignBtn>
      <AssignBtn onPress={() => onAssign('spent')} label="Assign what was spent" off={off} wide={scoped} tall={tall} testID={`${prefix}-spent`}>
        <DollarIcon color={T.positive} />
      </AssignBtn>
      {!scoped && (
        <AssignBtn onPress={() => onAssign('add-needs')} label="Add full Needs to Assigned" off={off} sign="+" tall={tall} testID={`${prefix}-add-needs`}>
          <FlagIcon />
        </AssignBtn>
      )}
    </>
  );
}

/**
 * One assignment action: an operator and the amount it uses.
 *
 * Drawn as All and Clear are drawn — the same pill inside the same 44pt
 * target — because it is the same kind of control at the same size, and a
 * row of buttons that agree about their shape is a row you can aim at
 * without reading. Disabled with nothing picked, for the reason Delete is:
 * a live control that does nothing is the one that gets pressed twice.
 */
function AssignBtn({ onPress, label, testID, off = false, wide = false, tall = false, sign = '=', children }: {
  onPress: () => void;
  label: string;
  testID: string;
  /** Nothing is picked, so there is nothing for this to assign to. */
  off?: boolean;
  wide?: boolean;
  tall?: boolean;
  sign?: '=' | '+';
  children: ReactNode;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={off}
      style={[styles.assignHit, wide && styles.assignWide]}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: off }}
      testID={testID}
    >
      <View style={[styles.assign, tall && styles.assignTall, off && styles.assignOff]}>
        <Text {...(tall ? { step: 'keep' as const, maxFontSizeMultiplier: 1.35 } : null)} style={[styles.assignEq, tall && styles.assignEqTall]}>{sign}</Text>
        {children}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  // Assignment actions use the same pill as All and Clear inside
  // the same 44pt target, because hitSlop is a no-op on the web and a row of
  // buttons that agree about their shape is a row you can aim at.
  assignHit: { minHeight: TAP, justifyContent: 'center', flexShrink: 0 },
  assignWide: { minWidth: TAP, alignItems: 'center' },
  // TIGHTER than All and Clear, and that is a measurement rather than a
  // taste: three of these plus All, Clear and Delete overran a 393-point
  // phone by 49 points, and the bar's count is what gives — it gave down to
  // `2…`. 5 either side of an `=` and a 14pt mark is as small as the pair
  // reads at; the height is still TAP, which is the target.
  assign: {
    flexDirection: 'row', alignItems: 'center', gap: 2,
    borderRadius: 999, paddingHorizontal: ringPad(5), paddingVertical: ringPad(6),
    borderWidth: RING, borderColor: T.cardEdge,
  },
  // Dimmed AND disabled with nothing picked — Delete's rule, for Delete's
  // reason: a live control that does nothing is the one that gets pressed
  // twice.
  assignTall: { minHeight: 34, justifyContent: 'center', borderColor: T.pillEdge, paddingHorizontal: ringPad(9) },
  assignEqTall: { fontSize: 14 },
  assignOff: { opacity: 0.4 },
  assignEq: { color: T.dim, fontSize: 12, fontWeight: '600' },
  // The one button whose right half is a NUMBER rather than a column's mark.
  assignZero: { color: T.dim, fontSize: 13, fontWeight: '600', fontVariant: ['tabular-nums'] },
});
