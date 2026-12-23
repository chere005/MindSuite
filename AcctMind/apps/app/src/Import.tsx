/**
 * Importing a bank CSV.
 *
 * The owner, 2026-09-15: a button that takes a Wells Fargo checking export and
 * files the lines that are not already here. Every decision about what a line
 * MEANS is in `packages/core/src/csv.ts` — this screen picks a file, shows
 * what would happen, and waits to be told to do it.
 *
 * It shows the plan BEFORE writing anything, and that is the whole design.
 * An import that reports what it did after doing it is an import you have to
 * undo, and the undo for 1,952 rows is restoring a backup nobody took.
 *
 * A SECOND EXPORT OF THE SAME DAYS is the bank changing its mind out loud —
 * the owner, 2026-09-18 — so the plan has three parts now, not one: rows to add,
 * rows the file has CHANGED (a pending charge that settled, one that has now
 * cleared), and rows inside the file's own days that it no longer has at all.
 * The arithmetic is `reconcileRows` in core; what is here is showing them,
 * and making the removals take a second press.
 *
 * ON PICKING A FILE: there is no `expo-document-picker` here, deliberately —
 * it is a native dependency for a feature that is mostly used at a desk. Web
 * and the Tauri desktop shells (which ARE the web build) get a real file
 * input; iOS and Android get a paste box, because pasting a CSV into a text
 * field works on every platform and needs nothing installed. If someone ever
 * wants a phone file picker, the dependency goes in then and this screen
 * grows one branch.
 */
import { RING, ringPad } from './ring';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Modal, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text, TextInput, usePhoneText } from './Typography';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  formatAmount, planImport, readCsv, wellsFargoName,
  type Account, type CsvRead, type CsvRow, type ImportMode, type ImportPlan, type Store,
} from '@acctmind/core';
import { Dot } from './Dot';
import { SPACE, T, TAP } from './theme';

type Preview =
  | { kind: 'reading' | 'failed'; name: string }
  | { kind: 'parsed'; name: string | null; data: CsvRead };

export function Import({ visible, store, accounts, onOpen, onClose, onImport }: {
  visible: boolean;
  store: Store;
  accounts: readonly Account[];
  onOpen: () => void;
  onClose: () => void;
  onImport: (account: string, rows: readonly CsvRow[], mode: ImportMode) => boolean;
}) {
  const insets = useSafeAreaInsets();
  const phone = usePhoneText();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [destination, setDestination] = useState<{ id: string; explicit: boolean } | null>(null);
  const [pasted, setPasted] = useState('');
  /** A destructive import is confirmed against the account and ledger shown in its preview. */
  const [confirmation, setConfirmation] = useState<{ mode: ImportMode; account: string; store: Store } | null>(null);
  const [retryImport, setRetryImport] = useState(false);
  const latestRead = useRef(0);
  const onlyAccount = accounts.length === 1 ? accounts[0]?.id : undefined;

  const close = () => {
    latestRead.current++;
    setPreview(null);
    setPasted('');
    setDestination(null);
    setConfirmation(null);
    setRetryImport(false);
    onClose();
  };

  const startPreview = useCallback(() => {
    // Bind the sole account to this file so deleting it can never redirect the import.
    setDestination(onlyAccount === undefined ? null : { id: onlyAccount, explicit: false });
    setConfirmation(null);
    setRetryImport(false);
  }, [onlyAccount]);

  const takeFile = useCallback((file: File) => {
    const read = ++latestRead.current;
    startPreview();
    setPreview({ kind: 'reading', name: file.name });
    onOpen();
    void file.text().then(
      (text) => {
        if (latestRead.current === read) setPreview({ kind: 'parsed', name: file.name, data: readCsv(text) });
      },
      () => {
        if (latestRead.current === read) setPreview({ kind: 'failed', name: file.name });
      },
    );
  }, [onOpen, startPreview]);

  useEffect(() => () => { latestRead.current++; }, []);
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const dragOver = (event: DragEvent) => {
      const transfer = event.dataTransfer;
      if (!transfer?.types.includes('Files')) return;
      event.preventDefault();
      transfer.dropEffect = 'copy';
    };
    const drop = (event: DragEvent) => {
      const transfer = event.dataTransfer;
      if (!transfer?.types.includes('Files')) return;
      // Stop the browser from navigating to the file, including unsupported drops.
      event.preventDefault();
      const file = transfer.files[0];
      if (transfer.files.length === 1 && file && (/\.csv$/i.test(file.name) || file.type === 'text/csv')) {
        takeFile(file);
      }
    };
    document.addEventListener('dragover', dragOver, true);
    document.addEventListener('drop', drop, true);
    return () => {
      document.removeEventListener('dragover', dragOver, true);
      document.removeEventListener('drop', drop, true);
    };
  }, [takeFile]);

  const takePaste = () => {
    startPreview();
    setPreview({ kind: 'parsed', name: null, data: readCsv(pasted) });
  };

  const availableAccount = accounts.find((a) => a.id === destination?.id);
  const selectedAccount = destination?.explicit || accounts.length === 1 ? availableAccount : undefined;
  const account = selectedAccount?.id ?? null;
  const accountName = selectedAccount?.name.trim() || 'Untitled account';
  const confirmedMode = confirmation?.store === store && confirmation.account === account ? confirmation.mode : null;
  const armed = confirmedMode === 'replace';
  const armedAdd = confirmedMode === 'add';
  const loaded = preview?.kind === 'parsed' ? preview.data : null;
  const error = preview?.kind === 'failed' ? 'Could not read that CSV file.'
    : loaded?.rows.length === 0 ? 'No transactions found in that file.' : null;
  const plan = loaded === null || account === null
    ? null
    : planImport(store, account, loaded.rows, 'add');
  const replacing = loaded === null || account === null
    ? null
    : planImport(store, account, loaded.rows, 'replace');
  const apply = (mode: ImportMode) => {
    if (account === null || loaded === null) return;
    if (onImport(account, loaded.rows, mode)) {
      close();
    } else {
      setConfirmation(null);
      setRetryImport(true);
    }
  };

  // Mount the web dialog on open so a drop can put it above other dialogs.
  if (Platform.OS === 'web' && !visible) return null;

  return (
    <Modal visible={visible} animationType="slide" transparent={false} onRequestClose={close}>
      <View style={[styles.fill, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
        <View style={styles.bar}>
          <Text style={styles.title} testID="import-title" numberOfLines={1}>Import CSV</Text>
          <Pressable onPress={close} accessibilityRole="button" style={styles.barBtn} testID="import-close">
            <Text style={styles.barBtnText}>Done</Text>
          </Pressable>
        </View>

        <ScrollView contentContainerStyle={styles.body}>
          <Text style={styles.help}>
            A bank export with DATE, DESCRIPTION and AMOUNT columns. The bank&apos;s own
            text is kept on every row, so an import can always be checked against the
            statement it came from.
          </Text>

          {/* The file input is a real one on web, which is also both desktop
              shells. `as never` because react-native-web passes unknown props
              through to the DOM node and RN's types cannot describe that. */}
          {Platform.OS === 'web' ? (
            <View style={styles.pick}>
              {/* eslint-disable-next-line */}
              {createFileInput(takeFile)}
            </View>
          ) : (
            <>
              <Text style={styles.label}>Paste the CSV</Text>
              <TextInput
                value={pasted}
                onChangeText={(text) => {
                  setPasted(text);
                  setPreview(null);
                  setDestination(null);
                  setConfirmation(null);
                  setRetryImport(false);
                }}
                style={styles.paste}
                multiline
                placeholder={'"DATE","DESCRIPTION","AMOUNT"…'}
                placeholderTextColor={T.faint}
                testID="import-paste"
              />
              <Pressable
                onPress={takePaste}
                style={styles.btn}
                accessibilityRole="button"
                testID="import-read-paste"
              >
                <Text style={styles.btnText}>Read it</Text>
              </Pressable>
            </>
          )}

          {preview?.name && (
            <Text style={styles.note} testID="import-filename">
              {preview.kind === 'reading' ? `Reading ${preview.name}…` : preview.name}
            </Text>
          )}
          {error !== null && <Text style={styles.error} testID="import-error">{error}</Text>}

          {loaded !== null && loaded.rows.length > 0 && (
            <>
              <Text style={styles.label}>Destination account</Text>
              <View style={styles.accounts}>
                {accounts.map((a) => {
                  const name = a.name.trim() || 'Untitled account';
                  const selected = account === a.id;
                  return (
                    <Pressable
                      key={a.id}
                      onPress={() => {
                        setDestination({ id: a.id, explicit: true });
                        setConfirmation(null);
                        setRetryImport(false);
                      }}
                      style={[styles.acct, selected && styles.acctOn]}
                      accessibilityRole="button"
                      accessibilityLabel={selected ? `${name}, selected` : name}
                      accessibilityState={{ selected }}
                      testID={`import-account-${a.id}`}
                    >
                      <Dot colors={[a.color]} size={10} />
                      <Text style={styles.acctText}>{name}</Text>
                    </Pressable>
                  );
                })}
              </View>
              {account === null && (
                <Text style={styles.note} testID="import-destination-needed">
                  {accounts.length === 0 ? 'No accounts are available.'
                    : destination !== null && availableAccount === undefined ? 'That account is no longer available. Choose another account.'
                      : 'Choose an account to preview the changes.'}
                </Text>
              )}

              <Text style={styles.label}>What is in the file</Text>
              <Text style={styles.stat} testID="import-count">
                {loaded.rows.length} transaction{loaded.rows.length === 1 ? '' : 's'},{' '}
                {loaded.rows[loaded.rows.length - 1]?.date} to {loaded.rows[0]?.date}
              </Text>
              {plan !== null && (
                <Text style={styles.stat} testID="import-plan">
                  {plan.adding.length} new
                  {plan.updating.length > 0 && `, ${plan.updating.length} changed`}
                  {plan.missing.length > 0 && `, ${plan.missing.length} no longer in the file`}
                  {plan.duplicates > 0 && `, ${plan.duplicates} already here`}
                </Text>
              )}
              {loaded.skipped.length > 0 && (
                <Text style={styles.note} testID="import-skipped">
                  {loaded.skipped.length} void or returned line
                  {loaded.skipped.length === 1 ? '' : 's'} left out — money that never moved
                </Text>
              )}
              {loaded.problems.length > 0 && (
                <Text style={styles.warn} testID="import-problems">
                  {loaded.problems.length} line{loaded.problems.length === 1 ? '' : 's'} could not
                  be read and will be skipped — first: line {loaded.problems[0]?.line},{' '}
                  {loaded.problems[0]?.reason}
                </Text>
              )}

              {/*
                WHAT THE FILE HAS CHANGED, and what it has lost — listed, not
                counted. A number on its own ("3 changed") is something to
                agree to blindly; three lines with the old amount beside the
                new one is something a person can actually check against the
                statement in front of them.
              */}
              {plan !== null && plan.updating.length > 0 && (
                <>
                  <Text style={styles.label}>What the file has changed</Text>
                  {plan.updating.slice(0, LISTED).map(({ txn, row }) => (
                    <View key={txn.id} style={styles.preview} testID={`import-changed-${txn.id}`}>
                      <Text style={styles.pvName} numberOfLines={1}>{txn.name}</Text>
                      <Text style={styles.pvChange} numberOfLines={1}>{changeText(txn, row)}</Text>
                    </View>
                  ))}
                  {plan.updating.length > LISTED && (
                    <Text style={styles.note}>…and {plan.updating.length - LISTED} more</Text>
                  )}
                </>
              )}

              {plan !== null && plan.missing.length > 0 && (
                <>
                  <Text style={styles.label}>No longer in the file</Text>
                  <Text style={styles.note}>
                    Inside the days this file covers, so the bank has dropped them — an
                    authorization that never landed. Importing removes them.
                  </Text>
                  {plan.missing.slice(0, LISTED).map((t) => (
                    <View key={t.id} style={styles.preview} testID={`import-missing-${t.id}`}>
                      <Text style={[styles.pvDate, phone && styles.pvDatePhone]}>{t.date}</Text>
                      <Text style={styles.pvName} numberOfLines={1}>{t.name}</Text>
                      <Text style={[styles.pvAmt, phone && styles.pvAmtPhone, t.amount > 0 && styles.pvUp]}>
                        {formatAmount(t.amount)}
                      </Text>
                    </View>
                  ))}
                  {plan.missing.length > LISTED && (
                    <Text style={styles.note}>…and {plan.missing.length - LISTED} more</Text>
                  )}
                </>
              )}

              {/* The first few, so a person can see the parse is right before
                  agreeing to 1,952 of them. */}
              <Text style={styles.label}>The first few, as they would be filed</Text>
              {loaded.rows.slice(0, 8).map((r, i) => (
                <View key={`${r.date}-${i}`} style={styles.preview}>
                  <Text style={[styles.pvDate, phone && styles.pvDatePhone]}>{r.date}</Text>
                  <Text style={styles.pvName} numberOfLines={1}>{wellsFargoName(r.description)}</Text>
                  <Text style={[styles.pvAmt, phone && styles.pvAmtPhone, r.amount > 0 && styles.pvUp]}>
                    {formatAmount(r.amount)}
                  </Text>
                </View>
              ))}

              {/*
                ONE press while it is only adding and updating, TWO once it
                would remove something — the same bargain the budget's delete
                and Replace below both make. Removing a row the bank has
                dropped is right far more often than not, and it is still a
                row disappearing without being asked for twice.

                The file's OWN rows go, not `plan.adding`: the plan is worked
                out again from them at the other end, and handing over the
                subset would leave that second plan looking at a file that had
                lost everything it already had — every row of which it would
                then report as no longer there.
              */}
              {retryImport && (
                <Text style={styles.warn} accessibilityLiveRegion="polite" testID="import-retry">
                  The ledger changed. Review the preview before trying again.
                </Text>
              )}
              <Pressable
                onPress={() => {
                  if (account === null || plan === null) return;
                  if (plan.missing.length > 0 && !armedAdd) {
                    setConfirmation({ mode: 'add', account, store });
                    return;
                  }
                  apply('add');
                }}
                disabled={account === null}
                style={[styles.btn, armedAdd ? styles.btnDanger : styles.btnGo, account === null && styles.disabled]}
                accessibilityRole="button"
                accessibilityState={{ selected: armedAdd }}
                testID="import-add"
              >
                <Text style={styles.btnGoText}>
                  {plan === null ? 'Import transactions'
                    : armedAdd ? `Press again to ${planText(plan)} in ${accountName}`
                      : `${capital(planText(plan))} · ${accountName}`}
                </Text>
              </Pressable>

              {/*
                Replace is the destructive one, so it is armed by a first
                press and says exactly how many rows it is about to tombstone.
                Same bargain as the budget's delete: no modal, but no single
                tap either.
              */}
              <Pressable
                onPress={() => {
                  if (account === null || replacing === null) return;
                  if (!armed) { setConfirmation({ mode: 'replace', account, store }); return; }
                  apply('replace');
                }}
                disabled={account === null}
                style={[styles.btn, armed && styles.btnDanger, account === null && styles.disabled]}
                accessibilityRole="button"
                accessibilityState={{ selected: armed }}
                testID="import-replace"
              >
                <Text style={[styles.btnText, armed && styles.btnGoText]}>
                  {replacing === null ? 'Replace transactions'
                    : armed ? `Press again to delete ${replacing.removing.length} and import ${replacing.adding.length} in ${accountName}`
                      : `Replace everything in ${accountName}`}
                </Text>
              </Pressable>
            </>
          )}
        </ScrollView>
      </View>
    </Modal>
  );
}

/**
 * A real `<input type="file">`, on the platforms that have one.
 *
 * react-native-web renders unknown elements through, but RN's types have no
 * idea what an input is — hence the cast, kept in one place rather than
 * sprinkled through the screen.
 */
function createFileInput(take: (file: File) => void): React.ReactNode {
  const Input = 'input' as unknown as React.ElementType;
  return (
    <Input
      type="file"
      accept=".csv,text/csv"
      data-testid="import-file"
      style={{ color: T.text, fontSize: 15 }}
      onChange={(e: { target: { files: { 0?: File } | null } }) => {
        const file = e.target.files?.[0];
        if (file === undefined) return;
        take(file);
      }}
    />
  );
}

/** How many of a list to show before saying "…and N more". */
const LISTED = 8;

/** What the file says has changed about one row, in as few words as it takes. */
function changeText(txn: { amount: number; date: string; cleared?: true }, row: CsvRow): string {
  const bits: string[] = [];
  if (txn.amount !== row.amount) bits.push(`${formatAmount(txn.amount)} → ${formatAmount(row.amount)}`);
  if (txn.date !== row.date) bits.push(`${txn.date} → ${row.date}`);
  if ((txn.cleared === true) !== row.cleared) bits.push(row.cleared ? 'now cleared' : 'back to pending');
  return bits.join(' · ');
}

/**
 * What the button is about to do, said as a sentence rather than a count.
 *
 * Three numbers on one button is a lot; leaving out the ones that are zero is
 * what keeps the usual case reading "Add 12 new transactions" exactly as it
 * did before any of this existed.
 */
function planText(plan: ImportPlan): string {
  const bits: string[] = [];
  if (plan.adding.length > 0) {
    bits.push(`add ${plan.adding.length} new transaction${plan.adding.length === 1 ? '' : 's'}`);
  }
  if (plan.updating.length > 0) bits.push(`update ${plan.updating.length}`);
  if (plan.missing.length > 0) bits.push(`remove ${plan.missing.length}`);
  if (bits.length === 0) return 'nothing to change';
  return bits.length === 1 ? bits[0] as string
    : `${bits.slice(0, -1).join(', ')} and ${bits[bits.length - 1]}`;
}

/** Sentence case, so the same words read as a label or as a second half. */
const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: T.bg },
  bar: {
    flexDirection: 'row', alignItems: 'center', paddingHorizontal: SPACE.lg,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: T.cardEdge,
  },
  title: { color: T.text, fontSize: 17, fontWeight: '500', flex: 1, minHeight: TAP, lineHeight: TAP },
  barBtn: { minHeight: TAP, justifyContent: 'center', paddingLeft: SPACE.md },
  barBtnText: { color: T.accent, fontSize: 16 },
  body: { padding: SPACE.lg, gap: SPACE.sm, paddingBottom: 48 },
  help: { color: T.dim, fontSize: 14, lineHeight: 20 },
  label: {
    color: T.faint, fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.4,
    marginTop: SPACE.md,
  },
  pick: { paddingVertical: SPACE.sm },
  paste: {
    color: T.text, fontSize: 13, backgroundColor: T.card, borderRadius: 8, padding: ringPad(SPACE.sm),
    minHeight: 96, borderWidth: RING, borderColor: T.cardEdge,
  },
  accounts: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.xs },
  acct: {
    paddingHorizontal: ringPad(SPACE.md), minHeight: TAP, flexDirection: 'row', alignItems: 'center', gap: SPACE.sm,
    maxWidth: '100%', borderRadius: TAP / 2,
    borderWidth: RING, borderColor: T.cardEdge,
  },
  acctOn: { backgroundColor: T.card, borderColor: T.accent },
  acctText: { color: T.text, fontSize: 14, flexShrink: 1 },
  stat: { color: T.text, fontSize: 15 },
  warn: { color: T.gold, fontSize: 13, lineHeight: 18 },
  // Dim, not gold: a voided row left out is the import working, and a warning
  // colour would teach you to distrust a clean run.
  note: { color: T.dim, fontSize: 13, lineHeight: 18 },
  error: { color: T.danger, fontSize: 14 },
  preview: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, paddingVertical: 2 },
  pvDate: { color: T.faint, fontSize: 12, width: 82, fontVariant: ['tabular-nums'] },
  pvName: { color: T.text, fontSize: 13, flex: 1, minWidth: 0 },
  pvAmt: { color: T.text, fontSize: 13, width: 84, textAlign: 'right', fontVariant: ['tabular-nums'] },
  pvUp: { color: T.positive },
  // Phone text is larger: the columns grow with what they hold.
  pvDatePhone: { width: undefined, minWidth: 82 },
  pvAmtPhone: { width: undefined, minWidth: 84 },
  // GOLD, like `warn`: this is the file telling you something you did not
  // type moved, which is worth catching an eye on the way past.
  pvChange: {
    color: T.gold, fontSize: 12, textAlign: 'right', flexShrink: 0,
    fontVariant: ['tabular-nums'],
  },
  btn: {
    minHeight: TAP, borderRadius: 10, alignItems: 'center', justifyContent: 'center',
    borderWidth: RING, borderColor: T.cardEdge, marginTop: SPACE.sm,
    paddingHorizontal: ringPad(SPACE.md),
  },
  btnText: { color: T.text, fontSize: 15, textAlign: 'center' },
  btnGo: { backgroundColor: T.accent, borderColor: T.accent },
  btnGoText: { color: T.accentInk, fontSize: 15, fontWeight: '600', textAlign: 'center' },
  btnDanger: { backgroundColor: T.danger, borderColor: T.danger },
  disabled: { opacity: 0.5 },
});
