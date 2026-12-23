import { RING } from '../ring';
import { useEffect, useState } from 'react';
import { FlatList, Modal, Pressable, StyleSheet, View } from 'react-native';
import { Text, TextInput } from '../Typography';

/** Over half of each web app's script was these texts, so they load when somebody opens them. On a phone they are in the app. */
const loadNotices = () => import('@mind/core/licenses').then((module) => module.default);
type Notices = Awaited<ReturnType<typeof loadNotices>>;
type NoticeApp = keyof Notices['apps'];
type Colors = { background: string; text: string; muted: string; border: string };

export function LicenseNotices({ app, colors, onClose }: {
  app: NoticeApp;
  colors: Colors;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<Notices['apps'][NoticeApp][number]>();
  const [notices, setNotices] = useState<Notices | 'loading' | 'failed'>('loading');
  useEffect(() => {
    if (notices !== 'loading') return;
    let open = true;
    loadNotices().then((loaded) => { if (open) setNotices(loaded); }, () => { if (open) setNotices('failed'); });
    return () => { open = false; };
  }, [notices]);
  const term = query.trim().toLowerCase();
  const ready = typeof notices === 'object';
  const entries = ready ? notices.apps[app].filter((entry) => entry.name.toLowerCase().includes(term)) : [];
  const texts: Record<string, string> = ready ? notices.texts : {};

  return (
    <Modal transparent onRequestClose={onClose} animationType="fade">
      <View style={styles.backdrop}>
        <View accessibilityViewIsModal style={[styles.panel, { backgroundColor: colors.background }]}>
          <View style={styles.header}>
            {selected && <Pressable accessibilityRole="button" onPress={() => setSelected(undefined)} style={styles.action}>
              <Text step="body" style={{ color: colors.text }}>Back</Text>
            </Pressable>}
            <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>{selected?.name ?? 'Software licenses'}</Text>
            <Pressable accessibilityRole="button" onPress={onClose} style={styles.action}>
              <Text step="body" style={{ color: colors.text }}>Done</Text>
            </Pressable>
          </View>
          {!ready ? <View style={styles.empty}>
            <Text step="small" style={{ color: colors.muted }}>{notices === 'loading' ? 'Loading…' : 'The licenses could not be loaded.'}</Text>
            {notices === 'failed' && <Pressable accessibilityRole="button" onPress={() => setNotices('loading')} style={styles.retry}>
              <Text step="body" style={{ color: colors.text }}>Try again</Text>
            </Pressable>}
          </View> : selected ? <FlatList
            key={selected.name}
            data={texts[selected.text].split(/\n\n+/)}
            keyExtractor={(_, index) => String(index)}
            ListHeaderComponent={<View style={styles.summary}>
              <Text step="small" style={{ color: colors.text }}>{selected.license}</Text>
              <Text step="small" selectable style={{ color: colors.muted }}>{selected.source}</Text>
            </View>}
            renderItem={({ item }) => <Text selectable style={[styles.license, { color: colors.text }]}>{item}</Text>}
          /> : <>
            <TextInput
              accessibilityLabel="Search software licenses"
              autoCapitalize="none"
              autoCorrect={false}
              onChangeText={setQuery}
              placeholder="Search licenses"
              placeholderTextColor={colors.muted}
              style={[styles.input, { borderColor: colors.border, color: colors.text }]}
              value={query}
            />
            <FlatList
              data={entries}
              keyboardShouldPersistTaps="handled"
              keyExtractor={(entry) => entry.name}
              ListEmptyComponent={<Text step="small" style={[styles.empty, { color: colors.muted }]}>No matching licenses.</Text>}
              renderItem={({ item }) => <Pressable
                accessibilityRole="button"
                onPress={() => setSelected(item)}
                style={[styles.row, { borderBottomColor: colors.border }]}
              >
                <Text step="body" style={{ color: colors.text }}>{item.name}</Text>
                <Text step="small" style={{ color: colors.muted }}>{item.license}</Text>
              </Pressable>}
            />
          </>}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: '#0008', alignItems: 'center', justifyContent: 'center', padding: 12 },
  panel: { width: '100%', maxWidth: 680, height: '85%', borderRadius: 16, overflow: 'hidden' },
  header: { paddingLeft: 16, paddingRight: 4, minHeight: 52, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { flex: 1, fontSize: 18, fontWeight: '600' },
  action: { minHeight: 44, paddingHorizontal: 16, justifyContent: 'center' },
  input: { marginHorizontal: 16, marginBottom: 8, borderWidth: RING, borderRadius: 8, minHeight: 44, paddingHorizontal: 12, fontSize: 16 },
  row: { borderBottomWidth: StyleSheet.hairlineWidth, minHeight: 48, padding: 12, paddingHorizontal: 16, justifyContent: 'center', gap: 3 },
  empty: { padding: 16 },
  retry: { minHeight: 44, justifyContent: 'center' },
  summary: { paddingHorizontal: 16, paddingBottom: 8, gap: 4 },
  license: { paddingHorizontal: 16, paddingBottom: 12, fontSize: 14, lineHeight: 21 },
});
