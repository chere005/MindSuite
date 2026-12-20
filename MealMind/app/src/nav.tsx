import { createContext, useContext } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { themed, T, PAGE_MAX_WIDTH } from './theme';
import { BasketIcon, PantryIcon } from './components/ChefIcons';
import { CalendarIcon, PageIcon } from './components/KindIcons';

// The tab order also drives the phone bar. 'notes' keeps its stored key.
export const TAB_LABEL = {
  notes: 'Recipes',
  planning: 'Meal Planning',
  shopping: 'Shopping',
  pantry: 'Pantry',
};
export type Tab = keyof typeof TAB_LABEL;
const TABS = Object.keys(TAB_LABEL) as Tab[];
const TAB_ICON = { notes: PageIcon, planning: CalendarIcon, shopping: BasketIcon, pantry: PantryIcon };

export function isTab(value: string | null): value is Tab {
  return TABS.some((key) => key === value);
}

export function TabBar({ tab, onTab }: { tab: Tab; onTab: (t: Tab) => void }) {
  return (
    <View style={s.barOuter}>
      <View style={s.bar} accessibilityRole="tablist">
        {TABS.map((key) => {
          const Icon = TAB_ICON[key];
          const active = tab === key;
          return (
            <Pressable key={key} testID={`tab-${key}`} accessibilityRole="tab" accessibilityLabel={TAB_LABEL[key]}
              aria-selected={active} onPress={() => onTab(key)} style={s.tab} hitSlop={6}>
              <View style={[s.halo, active && s.haloOn]}>
                <Icon color={active ? T.text : T.dim} />
              </View>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const s = themed(() => StyleSheet.create({
  barOuter: {
    borderTopWidth: 1,
    borderTopColor: T.line,
    backgroundColor: T.bg,
    alignItems: 'center',
  },
  bar: {
    width: '100%',
    maxWidth: PAGE_MAX_WIDTH,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    // Keep the icons close together on web, including wider phone layouts.
    ...(Platform.OS === 'web' ? { alignSelf: 'center' as const, width: 85 * TABS.length, maxWidth: '100%' as const } : null),
    paddingVertical: 6,
  },
  tab: { alignItems: 'center', justifyContent: 'center' },
  halo: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  haloOn: { backgroundColor: T.surface2 },
}));

/**
 * The tiny tab-history context: App owns the stack, the TopBar's back
 * control pops it — the owner's always-goes-back button, and the remembered tab
 * a refresh restores.
 */
export const NavCtx = createContext<{ canBack: boolean; goBack: () => void; openSearch: () => void; openNote?: (id: string) => void; openTab?: (t: Tab) => void }>({
  canBack: false,
  goBack: () => {},
  openSearch: () => {},
});
export const useNav = () => useContext(NavCtx);
