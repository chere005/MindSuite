import { RING } from '../ring';
import type { ReactNode } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../Typography';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SPACE, T } from '../theme';

export function WideDialog({
  title, titleTestID, testID, onClose, actions, children, maxWidth = 680, maxHeight = 560,
}: {
  title: string;
  titleTestID?: string;
  testID?: string;
  onClose: () => void;
  actions?: ReactNode;
  children: ReactNode;
  maxWidth?: number;
  maxHeight?: number;
}) {
  const insets = useSafeAreaInsets();
  return (
    <Modal transparent animationType="none" accessibilityLabel={title} onRequestClose={onClose}>
      <View style={[
        styles.overlay,
        {
          paddingTop: SPACE.xl + insets.top, paddingBottom: SPACE.xl + insets.bottom,
          paddingLeft: SPACE.xl + insets.left, paddingRight: SPACE.xl + insets.right,
        },
      ]}>
        <Pressable style={StyleSheet.absoluteFill} focusable={false} accessible={false} onPress={onClose} />
        <View style={[styles.dialog, { maxWidth, height: maxHeight }]} testID={testID}>
          <View style={styles.header}>
            <Text style={styles.title} accessibilityRole="header" testID={titleTestID}>{title}</Text>
            {actions !== undefined && <View style={styles.actions}>{actions}</View>}
          </View>
          <View style={styles.body}>{children}</View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0, 0, 0, 0.58)',
  },
  dialog: {
    width: '100%', maxHeight: '100%', overflow: 'hidden',
    backgroundColor: T.card, borderWidth: RING, borderColor: T.faint, borderRadius: 16,
  },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: SPACE.md,
    padding: SPACE.lg, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: T.cardEdge,
  },
  title: { flex: 1, minWidth: 0, color: T.text, fontSize: 20, fontWeight: '500' },
  actions: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  body: { flex: 1, minHeight: 0 },
});
