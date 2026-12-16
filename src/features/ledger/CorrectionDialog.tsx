import { useId, useRef, useState } from 'react';
import { basisOf, type Basis } from '../../app/application';
import { newId, nowIso } from '../../app/boundary';
import type { Result } from '../../domain/errors';
import type { CorrectInput, Dataset, Entry, Id } from '../../domain/model';
import { errorCopy } from '../../ui/error-copy';
import { FormAlert, TextField, type SummaryItem } from '../../ui/fields';
import { formatDate, formatRupiah } from '../../ui/format';
import { Modal } from '../../ui/Modal';
import { draftFromEntry, draftToInput, entryDraftChanged, normalizeDraft, withKind, type EntryDraft } from './entry-draft';
import { EntryFields, KindChoice, summaryItems } from './EntryFields';
import { draftFailure, failureOf, NO_FAILURE, type Failure } from './failure';
import { KIND_LABEL, previewCorrection, type CorrectionPreview, type PreviewLine } from './ledger-view';
import { useDirtySource } from '../status/dirty';
import { yieldToPaint } from '../../ui/yield';

// FLOW-02 / FR-04: correction = reversal of the original + replacement, saved
// atomically after a preview. The original stays in history. The preview is
// bound to the book identity (Basis) it was built from; if the book changed
// meanwhile the facade refuses with STALE_REVISION instead of re-applying it.

interface CorrectionIds { commandId: Id; reversalId: Id; replacementId: Id; replacementCommandId: Id; at: string }

function newIds(): CorrectionIds {
  return { commandId: newId(), reversalId: newId(), replacementId: newId(), replacementCommandId: newId(), at: nowIso() };
}

interface CorrectionDialogProps {
  data: Dataset;
  target: Entry;
  onClose: () => void;
  onCorrect: (input: CorrectInput, basis: Basis) => Promise<Result<Dataset>>;
  onSaved: (message: string) => void;
  onReload: () => Promise<Result<Dataset | null>>;
}

function Line({ title, line }: { title: string; line: PreviewLine }) {
  return <li><strong>{title}</strong>: {formatDate(line.date)} · <span className="amount">{formatRupiah(line.amount)}</span> · {line.cells}</li>;
}

export function CorrectionDialog({ data, target, onClose, onCorrect, onSaved, onReload }: CorrectionDialogProps) {
  const prefix = useId();
  const [initial] = useState<EntryDraft>(() => draftFromEntry(data, target));
  const [draft, setDraft] = useState<EntryDraft>(initial);
  const [reason, setReason] = useState('');
  const [failure, setFailure] = useState<Failure>(NO_FAILURE);
  const [reasonError, setReasonError] = useState<string | undefined>(undefined);
  const [preview, setPreview] = useState<{ input: CorrectInput; view: CorrectionPreview; basis: Basis } | null>(null);
  const [busy, setBusy] = useState(false);
  const ids = useRef<CorrectionIds | null>(null);
  const effective = normalizeDraft(draft, data);
  useDirtySource(reason.trim() !== '' || entryDraftChanged(initial, draft));

  function showPreview(): void {
    ids.current ??= newIds();
    const { commandId, reversalId, replacementId, replacementCommandId, at } = ids.current;
    const replacement = draftToInput(effective, { id: replacementId, commandId: replacementCommandId, createdAt: at });
    if (!replacement.ok) {
      setFailure(draftFailure(replacement.error));
      setReasonError(undefined);
      return;
    }
    const input: CorrectInput = { commandId, targetId: target.id, reason: reason.trim(), reversalId, replacement: replacement.value, at };
    const view = previewCorrection(data, input);
    if (!view.ok) {
      setFailure(failureOf(view.error, effective.kind, 'replacement.'));
      setReasonError(view.error.fields?.['reason']);
      return;
    }
    setFailure(NO_FAILURE);
    setReasonError(undefined);
    setPreview({ input, view: view.value, basis: basisOf(data) });
  }

  async function save(): Promise<void> {
    if (preview === null || busy) return;
    setBusy(true);
    await yieldToPaint();
    const result = await onCorrect(preview.input, preview.basis);
    setBusy(false);
    if (!result.ok) {
      setFailure(failureOf(result.error, effective.kind, 'replacement.'));
      return;
    }
    onSaved('Koreksi tersimpan. Catatan asal tetap terlihat dengan label Dikoreksi.');
  }

  async function reload(): Promise<void> {
    const result = await onReload();
    if (!result.ok) {
      setFailure({ ...NO_FAILURE, message: errorCopy(result.error), stale: true });
      return;
    }
    setPreview(null);
    setFailure({ ...NO_FAILURE, message: 'Buku dimuat ulang. Periksa isian, lalu buat pratinjau lagi.' });
  }

  const items: SummaryItem[] = [
    ...(reasonError === undefined ? [] : [{ fieldId: `${prefix}-correction-reason`, text: `Alasan koreksi: ${reasonError}` }]),
    ...summaryItems(prefix, effective.kind, failure.fields),
    ...failure.general.map((text) => ({ fieldId: null, text })),
  ];

  return (
    <Modal title="Koreksi catatan" onClose={onClose} initialFocusId={`${prefix}-correction-reason`}>
      <p className="muted">
        Catatan asal {KIND_LABEL[target.kind].toLowerCase()} {formatDate(target.date)} tidak dihapus. Koreksi membuat pembalik dan catatan pengganti sekaligus.
      </p>
      <FormAlert message={failure.message} items={items}>
        {failure.stale ? <button type="button" className="button-secondary" onClick={() => { void reload(); }}>Muat ulang buku</button> : null}
      </FormAlert>
      {preview === null ? (
        <form noValidate className="form" onSubmit={(event) => { event.preventDefault(); showPreview(); }}>
          <TextField id={`${prefix}-correction-reason`} label="Alasan koreksi" value={reason} required multiline error={reasonError}
            hint="Wajib. Disimpan sebagai catatan internal." onChange={setReason} />
          <KindChoice prefix={prefix} legend="Jenis pengganti" kind={effective.kind} onChange={(kind) => { setDraft(withKind(effective, data, kind)); }} />
          <EntryFields prefix={prefix} data={data} draft={effective} errors={failure.fields} onChange={(patch) => { setDraft({ ...effective, ...patch }); }} />
          <div className="actions">
            <button type="button" className="button-secondary" onClick={onClose}>Batal</button>
            <button type="submit" className="button-primary">Lihat pratinjau</button>
          </div>
        </form>
      ) : (
        <section aria-label="Pratinjau koreksi" className="preview">
          <ul>
            <Line title="Catatan asal" line={preview.view.original} />
            <Line title="Pembalik" line={preview.view.reversal} />
            <Line title="Pengganti" line={preview.view.replacement} />
          </ul>
          <p>Alasan: {preview.view.reason}</p>
          <div className="actions">
            <button type="button" className="button-secondary" onClick={onClose}>Batal</button>
            <button type="button" className="button-secondary" onClick={() => { setPreview(null); }}>Ubah lagi</button>
            <button type="button" className="button-primary" disabled={busy} onClick={() => { void save(); }}>{busy ? 'Menyimpan…' : 'Simpan koreksi'}</button>
          </div>
        </section>
      )}
    </Modal>
  );
}
