import { useId, useRef, useState } from 'react';
import { basisOf, type Basis } from '../../app/application';
import { newId, nowIso } from '../../app/boundary';
import type { Result } from '../../domain/errors';
import type { AdjustOpeningInput, Dataset, Entry, Id } from '../../domain/model';
import { errorCopy } from '../../ui/error-copy';
import { CheckboxField, FormAlert, TextField, type SummaryItem } from '../../ui/fields';
import { formatRupiah, formatSignedRupiah } from '../../ui/format';
import { ConfirmDialog } from '../../ui/ConfirmDialog';
import { Modal } from '../../ui/Modal';
import { parseSignedRupiah } from '../book/setup-draft';
import { previewAdjustment, type AdjustmentPreview } from './ledger-view';
import { useDirtySource } from '../status/dirty';
import { yieldToPaint } from '../../ui/yield';

// FLOW-08 / A02: the operator states the correct opening value and a reason;
// the preview shows the delta against the opening plus earlier corrections.
// The opening is never edited, and this is not an income/expense form.

type Field = 'correctOpeningAmount' | 'reason';

const LABELS: Record<Field, string> = { correctOpeningAmount: 'Nilai saldo awal yang benar', reason: 'Alasan koreksi' };

interface OpeningAdjustmentDialogProps {
  data: Dataset;
  opening: Entry;
  cell: string;
  onClose: () => void;
  onAdjust: (input: AdjustOpeningInput, basis: Basis) => Promise<Result<Dataset>>;
  onSaved: (message: string) => void;
}

export function OpeningAdjustmentDialog({ data, opening, cell, onClose, onAdjust, onSaved }: OpeningAdjustmentDialogProps) {
  const prefix = useId();
  const [amount, setAmount] = useState('');
  const [negative, setNegative] = useState(false);
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ input: AdjustOpeningInput; view: AdjustmentPreview; basis: Basis } | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const ids = useRef<{ id: Id; commandId: Id; at: string } | null>(null);
  const fieldId = (field: Field) => `${prefix}-${field}`;
  useDirtySource(amount.trim() !== '' || reason.trim() !== '');

  function showPreview(): void {
    const parsed = parseSignedRupiah(amount, negative);
    if (!parsed.ok) {
      setErrors({ correctOpeningAmount: parsed.error.message });
      return;
    }
    ids.current ??= { id: newId(), commandId: newId(), at: nowIso() };
    const input: AdjustOpeningInput = { ...ids.current, openingId: opening.id, correctOpeningAmount: parsed.value, reason: reason.trim() };
    const view = previewAdjustment(data, input);
    if (!view.ok) {
      const fields = view.error.fields ?? {};
      const next: Partial<Record<Field, string>> = {};
      for (const field of Object.keys(LABELS) as Field[]) {
        const text = fields[field];
        if (text !== undefined) next[field] = text;
      }
      setErrors(next);
      setMessage(Object.keys(next).length === 0 ? errorCopy(view.error) : null);
      return;
    }
    setErrors({});
    setMessage(null);
    setPreview({ input, view: view.value, basis: basisOf(data) });
  }

  /** Negative values need an explicit confirmation before the write (TECH_SPEC §2.4). */
  function requestSave(): void {
    if (preview === null || busy) return;
    if (preview.view.warnings.length > 0) setConfirming(true);
    else void save();
  }

  async function save(): Promise<void> {
    if (preview === null || busy) return;
    setBusy(true);
    await yieldToPaint();
    const result = await onAdjust(preview.input, preview.basis);
    setBusy(false);
    if (!result.ok) {
      setMessage(errorCopy(result.error));
      return;
    }
    onSaved('Koreksi saldo awal tersimpan. Saldo awal asli tetap tercatat.');
  }

  const items: SummaryItem[] = (Object.keys(LABELS) as Field[]).flatMap((field) => {
    const text = errors[field];
    return text === undefined ? [] : [{ fieldId: fieldId(field), text: `${LABELS[field]}: ${text}` }];
  });

  return (
    <Modal title="Koreksi saldo awal" onClose={onClose} initialFocusId={fieldId('correctOpeningAmount')}>
      <p className="muted">
        Saldo awal {cell} tidak diubah. Selisihnya dicatat sebagai koreksi saldo awal pada tanggal mulai buku, bukan uang masuk atau keluar.
      </p>
      <FormAlert message={message} items={items} />
      {preview === null ? (
        <form noValidate className="form" onSubmit={(event) => { event.preventDefault(); showPreview(); }}>
          <TextField id={fieldId('correctOpeningAmount')} label={LABELS.correctOpeningAmount} inputMode="numeric" value={amount} required
            error={errors.correctOpeningAmount} hint="Nilai saldo awal seharusnya, contoh 1.200.000." onChange={setAmount} />
          <CheckboxField id={`${prefix}-negative`} label="Nilai minus (di bawah nol)" checked={negative} onChange={setNegative} />
          <TextField id={fieldId('reason')} label={LABELS.reason} value={reason} required multiline error={errors.reason}
            hint="Wajib. Disimpan sebagai catatan internal." onChange={setReason} />
          <div className="actions">
            <button type="button" className="button-secondary" onClick={onClose}>Batal</button>
            <button type="submit" className="button-primary">Lihat pratinjau</button>
          </div>
        </form>
      ) : (
        <section aria-label="Pratinjau koreksi saldo awal" className="preview">
          <ul>
            <li>{`Saldo awal tercatat: ${formatRupiah(preview.view.recorded)}`}</li>
            <li>{`Nilai yang benar: ${formatRupiah(preview.view.correct)}`}</li>
            <li>{`Selisih koreksi: ${formatSignedRupiah(preview.view.delta)}`}</li>
          </ul>
          <p>Alasan: {preview.input.reason}</p>
          {preview.view.warnings.map((warning) => <p key={warning} className="banner banner-warning">{warning}</p>)}
          <div className="actions">
            <button type="button" className="button-secondary" onClick={onClose}>Batal</button>
            <button type="button" className="button-secondary" onClick={() => { setPreview(null); }}>Ubah lagi</button>
            <button type="button" className="button-primary" disabled={busy} onClick={requestSave}>
              {busy ? 'Menyimpan…' : 'Simpan koreksi saldo awal'}
            </button>
          </div>
        </section>
      )}
      {confirming && preview !== null ? (
        <ConfirmDialog
          title="Saldo di bawah nol?"
          confirmLabel="Ya, simpan"
          onCancel={() => { setConfirming(false); }}
          onConfirm={() => {
            setConfirming(false);
            void save();
          }}
        >
          {preview.view.warnings.map((warning) => <p key={warning}>{warning}</p>)}
          <p>Saldo negatif tetap tersimpan dan ditampilkan apa adanya.</p>
        </ConfirmDialog>
      ) : null}
    </Modal>
  );
}
