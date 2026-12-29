import { RING, ringPad } from '../ring';
import { useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text, TextInput } from '../Typography';
import {
  canSaveCategoryRule, DESC_MAX, filterByName, INCOME, normalizeCategoryMatch, type CategoryRule,
} from '@acctmind/core';
import type { CategoryRulesProps } from '../AutoCategorize';
import { Dot } from '../Dot';
import { Arrow } from '../Icons';
import { SPACE, T, TAP } from '../theme';
import { useUnsaved } from '../unsaved';
import { Btn, SELECTED_ROW } from './shared';
import { WideDialog } from './WideDialog';

type Destination = { id: string; name: string; color: string };

export function WideCategoryRules({
  categories, lines, rules, onSave, onRemove, onClose, initialDraft,
}: CategoryRulesProps) {
  const [match, setMatch] = useState(() => initialDraft?.match.slice(0, DESC_MAX) ?? '');
  const [category, setCategory] = useState(() => initialDraft?.category ?? null);
  const [editing, setEditing] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const pickerButton = useRef<View>(null);
  const destinations = lines.map((line): Destination => {
    const group = categories.find(({ id }) => id === line.category);
    const name = line.name || 'Untitled';
    return {
      id: line.id,
      name: group ? `${group.name || 'Untitled'} / ${name}` : name,
      color: line.id === INCOME ? T.positive : group?.color ?? T.dim,
    };
  });
  const chosen = destinations.find(({ id }) => id === category);
  const ready = canSaveCategoryRule(match, chosen?.id ?? null);
  const existing = rules.find((rule) => rule.match === normalizeCategoryMatch(match));
  // What it opened with, or emptied to by a save, is not the person's.
  const start = editing === null ? initialDraft : rules.find((rule) => rule.match === editing);
  useUnsaved((match !== '' || category !== null)
    && (match !== (start?.match.slice(0, DESC_MAX) ?? '') || category !== (start?.category ?? null)));

  const closePicker = () => {
    setPickerOpen(false);
    pickerButton.current?.focus();
  };
  const reset = () => {
    setMatch('');
    setCategory(null);
    setEditing(null);
    setPickerOpen(false);
  };
  const edit = (rule: CategoryRule) => {
    setMatch(rule.match);
    setCategory(rule.category);
    setEditing(rule.match);
    setRemoving(null);
    setPickerOpen(false);
    setNotice('');
  };
  const save = () => {
    if (!ready || chosen === undefined) return;
    onSave(match, chosen.id);
    reset();
    setRemoving(null);
    setNotice(existing ? 'Rule updated.' : 'Rule added.');
  };
  const remove = (rule: CategoryRule) => {
    onRemove(rule.match);
    if (editing === rule.match) reset();
    setRemoving(null);
    setNotice('Rule removed. Existing assignments are kept.');
  };
  const formTitle = editing === null ? 'Add a rule' : 'Edit destination';

  return (
    <WideDialog
      title="Auto-categorize rules" testID="wide-category-rules" maxWidth={860} maxHeight={560}
      onClose={pickerOpen ? closePicker : onClose}
      actions={<Btn label="Done" onPress={onClose} testID="auto-category-done" />}
    >
      <View style={styles.columns}>
        <View style={styles.saved}>
          <Text style={styles.heading} accessibilityRole="header">Saved rules</Text>
          <ScrollView style={styles.scroll} contentContainerStyle={styles.list}>
            {rules.length === 0 && <Text style={styles.hint}>No saved rules.</Text>}
            {rules.map((rule) => {
              const destination = destinations.find(({ id }) => id === rule.category);
              const confirming = removing === rule.match;
              return (
                <View key={rule.match} style={[styles.rule, editing === rule.match && styles.ruleEditing]} testID="wide-category-rule">
                  <Text style={styles.ruleMatch} numberOfLines={2}>{rule.match}</Text>
                  {destination && (
                    <View style={styles.path}>
                      <Dot colors={[destination.color]} size={9} />
                      <Text style={styles.pathText} numberOfLines={2}>{destination.name}</Text>
                    </View>
                  )}
                  <View style={styles.rowActions}>
                    {confirming ? (
                      <>
                        <Btn label="Cancel" onPress={() => setRemoving(null)} />
                        <RuleAction label="Remove rule" name={`Confirm removal of rule for ${rule.match}`} onPress={() => remove(rule)} danger />
                      </>
                    ) : (
                      <>
                        <RuleAction label="Edit" name={`Edit rule for ${rule.match}`} onPress={() => edit(rule)} />
                        <RuleAction label="Remove" name={`Remove rule for ${rule.match}`} onPress={() => setRemoving(rule.match)} danger />
                      </>
                    )}
                  </View>
                </View>
              );
            })}
          </ScrollView>
        </View>
        <ScrollView style={styles.form} contentContainerStyle={styles.formContent} keyboardShouldPersistTaps="handled">
          <Text style={styles.heading} accessibilityRole="header">{formTitle}</Text>
          <Text style={styles.hint}>Matches names and descriptions. Existing unfiled matches are assigned for review.</Text>
          <View style={styles.field}>
            <Text style={styles.label}>Transaction contains</Text>
            <TextInput
              accessibilityLabel="Transaction contains"
              value={match} editable={editing === null}
              onChangeText={(value) => { setMatch(value); setNotice(''); }}
              onSubmitEditing={save}
              placeholder="Name or description" placeholderTextColor={T.dim}
              autoCapitalize="none" autoCorrect={false} maxLength={DESC_MAX}
              style={[styles.input, editing !== null && styles.locked]} testID="auto-category-match"
            />
          </View>
          <View style={styles.field}>
            <Text style={styles.label}>Assign to</Text>
            <Pressable
              ref={pickerButton}
              accessibilityRole="button"
              accessibilityLabel={chosen ? `Assign to ${chosen.name}` : 'Choose a budget line'}
              aria-expanded={pickerOpen}
              onPress={() => setPickerOpen(!pickerOpen)} style={[styles.input, styles.path]} testID="category-button"
            >
              {chosen && <Dot colors={[chosen.color]} size={10} />}
              <Text style={[styles.pathText, styles.pickValue, chosen === undefined && styles.hint]} numberOfLines={2} testID="category-value">
                {chosen?.name ?? 'Choose a budget line'}
              </Text>
              <Arrow to={pickerOpen ? 'up' : 'down'} />
            </Pressable>
            {pickerOpen && (
              <DestinationPicker
                destinations={destinations} selected={chosen?.id}
                onPick={(id) => { setCategory(id); closePicker(); setNotice(''); }}
              />
            )}
          </View>
          <View style={styles.formActions}>
            {editing !== null && <Btn label="Cancel edit" onPress={reset} />}
            <Btn label={existing ? 'Update rule' : 'Save rule'} onPress={save} disabled={!ready} primary testID="auto-category-save" />
          </View>
          <View accessibilityLiveRegion="polite">
            {notice !== '' && <Text style={styles.notice} testID="auto-category-status">{notice}</Text>}
          </View>
        </ScrollView>
      </View>
    </WideDialog>
  );
}

function RuleAction({ label, name, onPress, danger = false }: {
  label: string; name: string; onPress: () => void; danger?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress} accessibilityRole="button" accessibilityLabel={name}
      style={({ pressed }) => [styles.ruleAction, pressed && styles.highlighted]}
    >
      <Text style={[styles.actionText, danger && styles.danger]}>{label}</Text>
    </Pressable>
  );
}

function DestinationPicker({ destinations, selected, onPick }: {
  destinations: readonly Destination[];
  selected: string | undefined;
  onPick: (id: string) => void;
}) {
  const [query, setQuery] = useState('');
  const shown = filterByName(destinations, query);
  return (
    <View style={styles.picker}>
      <TextInput
        autoFocus accessibilityLabel="Filter budget lines"
        placeholder="Filter by group or line" placeholderTextColor={T.dim}
        value={query} onChangeText={setQuery} autoCorrect={false}
        style={styles.filter} testID="category-filter"
        onSubmitEditing={() => { if (shown.length === 1) onPick(shown[0]!.id); }}
      />
      <ScrollView style={styles.options} keyboardShouldPersistTaps="handled">
        {shown.map(({ id, name, color }) => (
          <Pressable
            key={id} accessibilityRole="button" aria-pressed={id === selected}
            onPress={() => onPick(id)}
            style={({ pressed }) => [styles.option, (pressed || id === selected) && styles.highlighted]}
            testID={id === INCOME ? 'category-income' : `category-opt-${id}`}
          >
            <Dot colors={[color]} size={9} />
            <Text style={styles.pathText} numberOfLines={2}>{name}</Text>
          </Pressable>
        ))}
        {shown.length === 0 && <Text style={[styles.hint, styles.noMatch]} testID="category-nomatch">No matching budget lines.</Text>}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  columns: { flex: 1, minHeight: 0, flexDirection: 'row' },
  heading: { color: T.text, fontSize: 16, fontWeight: '500' },
  saved: { flex: 1, minWidth: 0, padding: SPACE.lg, borderRightColor: T.cardEdge, borderRightWidth: StyleSheet.hairlineWidth, gap: SPACE.md },
  scroll: { flex: 1, minHeight: 0 },
  list: { gap: SPACE.sm },
  rule: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: T.cardEdge, padding: SPACE.sm, gap: SPACE.xs },
  ruleEditing: { backgroundColor: SELECTED_ROW, borderRadius: 8 },
  ruleMatch: { color: T.text, fontSize: 15, fontWeight: '500' },
  path: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  pathText: { color: T.dim, fontSize: 13, flex: 1, minWidth: 0 },
  rowActions: { flexDirection: 'row', alignItems: 'center', gap: SPACE.xs },
  ruleAction: { minHeight: TAP, justifyContent: 'center', paddingHorizontal: SPACE.sm, borderRadius: 8 },
  highlighted: { backgroundColor: T.cardEdge },
  actionText: { color: T.text, fontSize: 13, fontWeight: '500' },
  danger: { color: T.danger },
  form: { flex: 1, minWidth: 0 },
  formContent: { padding: SPACE.lg, gap: SPACE.md },
  field: { gap: SPACE.xs },
  label: { color: T.dim, fontSize: 13 },
  hint: { color: T.dim, fontSize: 13, lineHeight: 18 },
  input: {
    minHeight: TAP, color: T.text, fontSize: 14, backgroundColor: T.card,
    borderWidth: RING, borderColor: T.faint, borderRadius: 8, paddingHorizontal: ringPad(SPACE.md),
  },
  locked: { color: T.dim },
  pickValue: { color: T.text, fontSize: 14 },
  picker: { backgroundColor: T.card, borderWidth: RING, borderColor: T.faint, borderRadius: 8, overflow: 'hidden' },
  filter: {
    minHeight: TAP, color: T.text, fontSize: 14, paddingHorizontal: SPACE.md,
    borderBottomColor: T.cardEdge, borderBottomWidth: StyleSheet.hairlineWidth,
  },
  options: { maxHeight: 168 },
  option: { minHeight: TAP, flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, paddingHorizontal: SPACE.md },
  noMatch: { padding: SPACE.md },
  formActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: SPACE.sm },
  notice: { color: T.positive, fontSize: 13 },
});
