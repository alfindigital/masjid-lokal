import { useId, useRef, useState, type SubmitEvent } from 'react';
import { draftNewBook, type NewBookIds } from '../../app/application';
import { newId, nowIso } from '../../app/boundary';
import type { Result } from '../../domain/errors';
import type { Dataset } from '../../domain/model';
import { ConfirmDialog } from '../../ui/ConfirmDialog';
import { errorCopy } from '../../ui/error-copy';
import { CheckboxField, FormAlert, SelectField, TextField, type SummaryItem } from '../../ui/fields';
import { formatRupiah } from '../../ui/format';
import { emptySetup, setupDraftDirty, setupToForm, TIME_ZONES, type SetupDraft, type SetupField } from './setup-draft';
import { useDirtySource } from '../status/dirty';
import { yieldToPaint } from '../../ui/yield';

// FLOW-01 / FR-01: create a book without an account. The opening goes to the
// default operational fund / cash account; zero is valid, negative needs a
// confirmation. The home screen appears only after the commit succeeded.

const LABELS: Record<SetupField, string> = {
  name: 'Nama masjid', startDate: 'Tanggal mulai', timeZone: 'Zona waktu', opening: 'Saldo awal',
};

function newBookIds(): NewBookIds {
  return {
    bookId: newId(), commandId: newId(), fundId: newId(), cashId: newId(), bankId: newId(),
    donationId: newId(), maintenanceId: newId(), openingId: newId(), openingCommandId: newId(), createdAt: nowIso(),
  };
}

interface BookSetupProps {
  portable: boolean;
  onCreate: (data: Dataset) => Promise<Result<Dataset>>;
}

export function BookSetup({ portable, onCreate }: BookSetupProps) {
  const prefix = useId();
  const [draft, setDraft] = useState<SetupDraft>(emptySetup);
  const [errors, setErrors] = useState<Partial<Record<SetupField, string>>>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [pending, setPending] = useState<Dataset | null>(null);
  const [busy, setBusy] = useState(false);
  const ids = useRef<NewBookIds | null>(null);
  const busyRef = useRef(false);
  useDirtySource(setupDraftDirty(draft));
  const fieldId = (field: SetupField) => `${prefix}-${field}`;
  const change = (patch: Partial<SetupDraft>) => { setDraft((current) => ({ ...current, ...patch })); };

  async function create(data: Dataset): Promise<void> {
    busyRef.current = true;
    setBusy(true);
    await yieldToPaint();
    const result = await onCreate(data);
    busyRef.current = false;
    setBusy(false);
    if (!result.ok) setFailure(errorCopy(result.error));
  }

  function submit(event: SubmitEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (busyRef.current) return;
    setFailure(null);
    const form = setupToForm(draft);
    ids.current ??= newBookIds();
    const data = form.ok ? draftNewBook(form.value, ids.current) : form;
    if (!data.ok) {
      const fields = data.error.fields ?? {};
      setErrors({ ...fields, ...(fields['openingAmount'] === undefined ? {} : { opening: fields['openingAmount'] }) });
      if (Object.keys(fields).length === 0) setFailure(errorCopy(data.error));
      return;
    }
    setErrors({});
    if (openingOf(data.value) < 0) {
      setPending(data.value);
      return;
    }
    void create(data.value);
  }

  const items: SummaryItem[] = (Object.keys(LABELS) as SetupField[]).flatMap((field) => {
    const message = errors[field];
    return message === undefined ? [] : [{ fieldId: fieldId(field), text: `${LABELS[field]}: ${message}` }];
  });

  return (
    <section className="panel setup" aria-labelledby={`${prefix}-heading`}>
      <h2 id={`${prefix}-heading`}>Buat buku kas</h2>
      <p className="muted">
        Tanpa akun dan tanpa login. {portable ? 'Buku ini hanya ada di sesi ini sampai kamu menyimpan cadangan.' : 'Buku disimpan di browser perangkat ini.'}
      </p>
      <form noValidate onSubmit={submit} className="form">
        <FormAlert message={failure} items={items} />
        <TextField id={fieldId('name')} label={LABELS.name} value={draft.name} required error={errors.name} onChange={(name) => { change({ name }); }} />
        <TextField id={fieldId('startDate')} label={LABELS.startDate} type="date" value={draft.startDate} required error={errors.startDate}
          hint="Tanggal pertama yang dicatat di buku ini (format tahun-bulan-tanggal)." onChange={(startDate) => { change({ startDate }); }} />
        <SelectField id={fieldId('timeZone')} label={LABELS.timeZone} value={draft.timeZone} options={TIME_ZONES}
          onChange={(value) => { change({ timeZone: TIME_ZONES.find((zone) => zone.value === value)?.value ?? 'Asia/Jakarta' }); }} />
        <TextField id={fieldId('opening')} label={LABELS.opening} inputMode="numeric" value={draft.opening} required error={errors.opening}
          hint="Saldo kas dana Operasional saat ini, contoh 1.000.000. Isi 0 bila belum ada." onChange={(opening) => { change({ opening }); }} />
        <CheckboxField id={`${prefix}-negative`} label="Nilai minus (di bawah nol)" checked={draft.negative} onChange={(negative) => { change({ negative }); }} />
        <div className="setup-submit">
          <button type="submit" className="button-primary" disabled={busy}>{busy ? 'Menyimpan…' : 'Buat buku'}</button>
        </div>
      </form>
      {pending === null ? null : (
        <ConfirmDialog
          title="Saldo awal di bawah nol?"
          confirmLabel="Ya, buat buku"
          onCancel={() => { setPending(null); }}
          onConfirm={() => {
            const data = pending;
            setPending(null);
            void create(data);
          }}
        >
          <p>Saldo awal kas Operasional akan tercatat {formatRupiah(openingOf(pending))}. Saldo negatif tetap tersimpan dan ditampilkan apa adanya.</p>
        </ConfirmDialog>
      )}
    </section>
  );
}

function openingOf(dataset: Dataset): number {
  return dataset.entries[0]?.postings[0]?.amount ?? 0;
}
