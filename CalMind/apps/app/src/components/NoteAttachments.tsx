import { useEffect, useRef, useState } from 'react';
import { Image, Platform, StyleSheet, View } from 'react-native';
import { Text } from '../Typography';
import { File, Paths } from 'expo-file-system';
import { launchImageLibraryAsync } from 'expo-image-picker';
import * as Sharing from 'expo-sharing';
import { NOTE_ATTACHMENT_LIMIT, type NoteAttachment, type Rec } from '@calmind/core';
import { cacheNoteAttachment, loadNoteAttachment } from '../noteDocuments';
import { useStore } from '../store';
import { ConfirmDelete, ErrorLine, Pill } from '../ui';
import { themed, T } from '../theme';

async function openAsset(asset: NoteAttachment, bytes: Uint8Array) {
  if (Platform.OS === 'web') {
    const url = URL.createObjectURL(new Blob([bytes.slice().buffer], { type: asset.mime }));
    return { url, release: () => URL.revokeObjectURL(url) };
  }
  const suffix = asset.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-100);
  const file = new File(Paths.cache, `CalMind-${Date.now()}-${suffix}`);
  file.write(bytes);
  return { url: file.uri, release: () => { if (file.exists) file.delete(); } };
}

export function NoteAttachments({ note, partner, onChange }: {
  note: Rec<'note'>;
  partner?: string;
  onChange?: (update: (attachments: NoteAttachment[]) => NoteAttachment[]) => void;
}) {
  const { noteDocumentScope, session } = useStore();
  const attachments = note.payload.document?.attachments ?? [];
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<{ url: string; name: string } | null>(null);
  const release = useRef<(() => void) | null>(null);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; release.current?.(); };
  }, []);

  const run = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try { await fn(); }
    catch (e) { if (active.current) setError(e instanceof Error ? e.message : 'Could not open the attachment.'); }
    finally { if (active.current) setBusy(false); }
  };

  const addPhoto = () => run(async () => {
    const result = await launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1 });
    if (result.canceled || !active.current) return;
    const photo = result.assets[0];
    const mime = photo.mimeType ?? photo.file?.type ?? 'image/jpeg';
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(mime)) {
      throw new Error('Choose a JPEG, PNG, WebP or GIF image.');
    }
    const bytes = Platform.OS === 'web'
      ? new Uint8Array(await (photo.file ?? await (await fetch(photo.uri)).blob()).arrayBuffer())
      : await new File(photo.uri).bytes();
    const extension = mime === 'image/jpeg' ? 'jpg' : mime.slice('image/'.length);
    const asset = await cacheNoteAttachment(noteDocumentScope, (photo.fileName ?? `Photo.${extension}`).slice(0, 75), mime, bytes);
    if (active.current) onChange?.((current) => [...current, asset]);
  });

  const view = (asset: NoteAttachment) => run(async () => {
    const source = partner ? { partner, note: note.id } : undefined;
    const bytes = await loadNoteAttachment(noteDocumentScope, asset, session ?? undefined, source);
    const next = await openAsset(asset, bytes);
    if (!active.current) { next.release(); return; }
    release.current?.();
    release.current = next.release;
    if (asset.mime.startsWith('image/')) {
      setPreview({ url: next.url, name: asset.name });
    } else if (Platform.OS === 'web') {
      const link = document.createElement('a');
      link.href = next.url;
      link.download = asset.name;
      link.click();
    } else {
      await Sharing.shareAsync(next.url, { mimeType: asset.mime, dialogTitle: asset.name });
    }
  });

  if (!onChange && attachments.length === 0) return null;
  return (
    <View style={s.section}>
      {attachments.map((asset, index) => (
        <View key={`${index}:${asset.parts[0]}`} style={s.row}>
          <Pill label={asset.name} disabled={busy} onPress={() => void view(asset)} />
          {onChange && <ConfirmDelete onDelete={() => onChange((current) => current.filter((_, i) => i !== index))} />}
        </View>
      ))}
      {preview && <>
        <Image source={{ uri: preview.url }} accessibilityLabel={preview.name} resizeMode="contain" style={s.preview} />
        <Pill label="Close preview" onPress={() => { release.current?.(); release.current = null; setPreview(null); }} />
      </>}
      {onChange && attachments.length < NOTE_ATTACHMENT_LIMIT && <Pill testID="note-attach-photo" label="Attach photo" disabled={busy} onPress={() => void addPhoto()} />}
      {busy && <Text style={s.status}>Opening attachment…</Text>}
      <ErrorLine text={error} />
    </View>
  );
}

const s = themed(() => StyleSheet.create({
  section: { gap: 8, marginVertical: 8, alignItems: 'flex-start' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  preview: { width: '100%', height: 260, backgroundColor: T.bg },
  status: { color: T.muted, fontSize: 13 },
}));
