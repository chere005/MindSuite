import { ScrollView, StyleSheet, View } from 'react-native';
import type { Store } from '@acctmind/core';
import { ReportsBody } from '../ReportsScreen';

export function WideReports({ store }: { store: Store }) {
  return (
    <View style={styles.fill} testID="wide-reports">
      <ScrollView style={styles.fill} contentContainerStyle={styles.scroll}>
        <ReportsBody store={store} wide />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, minHeight: 0 },
  scroll: { paddingHorizontal: 16, paddingBottom: 32 },
});
