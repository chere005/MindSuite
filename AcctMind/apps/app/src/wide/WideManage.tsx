import { RING, ringPad } from '../ring';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text, TextInput } from '../Typography';
import { nextColor, PALETTE } from '@acctmind/core';
import { Dot } from '../Dot';
import type { ManageDraft, ManageProps } from '../Manage';
import { SPACE, T, TAP } from '../theme';
import { useUnsaved } from '../unsaved';
import { Btn } from './shared';
import { WideDialog } from './WideDialog';

const COLOR_NAMES: Record<(typeof PALETTE)[number], string> = {
  '#4c8bf0': 'Blue',
  '#ea5853': 'Red',
  '#66d695': 'Green',
  '#f39849': 'Orange',
  '#9e5ce0': 'Violet',
  '#929aaa': 'Gray',
};

type Mode = { kind: 'new' } | { kind: 'edit' | 'delete'; id: string };

export function WideManage({
  label, rows, onClose, onAdd, onChange, onDelete, onRules,
}: Omit<ManageProps, 'wide' | 'visible'>) {
  const [mode, setMode] = useState<Mode | null>(null);
  const isCategory = label === 'Categories';
  const item = isCategory ? 'category' : 'account';
  const lastAccount = !isCategory && rows.length <= 1;
  const cancel = () => setMode(null);

  return (
    <WideDialog
      title={label} titleTestID="manage-title" testID="wide-manage" maxHeight={508} onClose={onClose}
      actions={
        <>
          {onRules !== undefined && <Btn label="Auto-categorize rules" onPress={onRules} testID="manage-rules" />}
          <Btn label={`New ${item}`} primary onPress={() => setMode({ kind: 'new' })} testID="manage-add" />
          <Btn label="Done" onPress={onClose} testID="manage-done" />
        </>
      }
    >
      <ScrollView contentContainerStyle={styles.list} keyboardShouldPersistTaps="handled">
        {mode?.kind === 'new' && (
          <ItemForm
            id="new" noun={item} item={{ name: '', color: nextColor(rows.map((row) => row.color)) }}
            onSave={(draft) => { onAdd(draft); cancel(); }} onCancel={cancel}
          />
        )}
        {rows.length === 0 && mode?.kind !== 'new' && <Text style={styles.dim}>No {label.toLowerCase()} yet.</Text>}
        {rows.map((row) => {
          const name = row.name || 'Untitled';
          const rowMode = mode !== null && mode.kind !== 'new' && mode.id === row.id ? mode.kind : null;
          return (
            <View key={row.id} style={styles.entry} testID={`manage-row-${row.id}`}>
              <View style={styles.row}>
                <Dot colors={[row.color]} size={14} />
                <Text style={styles.name} numberOfLines={1}>{name}</Text>
                {row.lineCount !== undefined && (
                  <Text style={styles.dim}>{row.lineCount} budget {row.lineCount === 1 ? 'line' : 'lines'}</Text>
                )}
                {rowMode === null && (
                  <Btn label="Edit" onPress={() => setMode({ kind: 'edit', id: row.id })} testID={`manage-edit-${row.id}`} />
                )}
              </View>
              {rowMode === 'edit' && (
                <ItemForm
                  id={row.id} noun={item} item={row}
                  onSave={(draft) => {
                    if (draft.name !== row.name || draft.color !== row.color) onChange({ ...row, ...draft });
                    cancel();
                  }}
                  onCancel={cancel}
                  onDelete={lastAccount ? undefined : () => setMode({ kind: 'delete', id: row.id })}
                />
              )}
              {rowMode === 'delete' && (
                <View style={styles.form}>
                  <Text style={styles.label}>Delete {name}?</Text>
                  {isCategory && (row.lineCount ?? 0) > 0 && (
                    <Text style={styles.dim}>Its budget lines will be removed. Transactions filed there will become uncategorized.</Text>
                  )}
                  <View style={styles.buttons}>
                    <Btn label="Cancel" onPress={cancel} testID={`manage-cancel-${row.id}`} />
                    <Btn label={`Delete ${item}`} danger onPress={() => { onDelete(row); cancel(); }} testID={`manage-confirm-delete-${row.id}`} />
                  </View>
                </View>
              )}
            </View>
          );
        })}
        {lastAccount && <Text style={styles.dim}>At least one account is required.</Text>}
      </ScrollView>
    </WideDialog>
  );
}

function ItemForm({ id, noun, item, onSave, onCancel, onDelete }: {
  id: string;
  noun: string;
  item: ManageDraft;
  onSave: (draft: ManageDraft) => void;
  onCancel: () => void;
  onDelete?: (() => void) | undefined;
}) {
  const [nameDraft, setName] = useState<string>();
  const [colorDraft, setColor] = useState<string>();
  const name = nameDraft ?? item.name;
  const color = colorDraft ?? item.color;
  useUnsaved(name !== item.name || (colorDraft !== undefined && colorDraft !== item.color));
  const submit = () => { if (name.trim() !== '') onSave({ name: name.trim(), color }); };

  return (
    <View style={styles.form} testID={`manage-form-${id}`}>
      <View style={styles.field}>
        <Text style={styles.label}>{id === 'new' ? `New ${noun} name` : 'Name'}</Text>
        <TextInput
          accessibilityLabel={`${noun} name`} autoFocus selectTextOnFocus
          style={styles.input} value={name} onChangeText={setName} onSubmitEditing={submit}
          testID={`manage-name-${id}`}
        />
      </View>
      <View style={styles.field}>
        <Text style={styles.label}>Color</Text>
        <View style={styles.palette}>
          {PALETTE.map((hex) => (
            <Pressable
              key={hex} onPress={() => setColor(hex)} style={styles.swatch}
              accessibilityRole="button" accessibilityLabel={hex === color ? `${COLOR_NAMES[hex]}, selected` : COLOR_NAMES[hex]}
              testID={`manage-swatch-${hex.slice(1)}`}
            >
              <View style={[styles.swatchRing, hex === color && styles.activeSwatch]}>
                <Dot colors={[hex]} size={20} />
              </View>
            </Pressable>
          ))}
        </View>
      </View>
      <View style={styles.footer}>
        {onDelete !== undefined && <Btn label="Delete" danger onPress={onDelete} testID={`manage-delete-${id}`} />}
        <View style={styles.buttons}>
          <Btn label="Cancel" onPress={onCancel} testID={`manage-cancel-${id}`} />
          <Btn label={id === 'new' ? 'Create' : 'Save'} primary disabled={name.trim() === ''} onPress={submit} testID={`manage-save-${id}`} />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  list: { paddingHorizontal: SPACE.lg, paddingVertical: SPACE.md, gap: SPACE.sm },
  entry: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: T.cardEdge },
  row: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: SPACE.md },
  name: { flex: 1, minWidth: 0, color: T.text, fontSize: 15, fontWeight: '600' },
  dim: { color: T.dim, fontSize: 13, lineHeight: 19 },
  form: {
    padding: ringPad(SPACE.md), gap: SPACE.md, backgroundColor: T.bg, borderRadius: 10,
    borderWidth: RING, borderColor: T.cardEdge, marginBottom: SPACE.sm,
  },
  field: { gap: SPACE.xs },
  label: { color: T.text, fontSize: 13, fontWeight: '600' },
  input: {
    minHeight: TAP, paddingHorizontal: ringPad(SPACE.md), backgroundColor: T.field, color: T.text,
    fontSize: 15, borderRadius: 8, borderWidth: RING, borderColor: T.faint,
  },
  palette: { flexDirection: 'row', flexWrap: 'wrap' },
  swatch: { height: TAP, width: TAP, alignItems: 'center', justifyContent: 'center' },
  swatchRing: {
    height: 32, width: 32, alignItems: 'center', justifyContent: 'center', borderRadius: 16,
    borderWidth: 2, borderColor: 'transparent',
  },
  activeSwatch: { borderColor: T.text },
  footer: { flexDirection: 'row', alignItems: 'center' },
  buttons: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: SPACE.sm,
  },
});
