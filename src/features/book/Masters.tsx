import { useId, useRef, useState, type SubmitEvent } from 'react';
import { basisOf, type Basis } from '../../app/application';
import { newId, nowIso } from '../../app/boundary';
import type { Result } from '../../domain/errors';
import type { AddMasterInput, ArchiveMasterInput, MasterCollection } from '../../domain/masters';
import type { Dataset, Id, Master, OpeningInput } from '../../domain/model';
import { ConfirmDialog } from '../../ui/ConfirmDialog';
import { errorCopy } from '../../ui/error-copy';
import { CheckboxField, SelectField, TextField } from '../../ui/fields';
import { StatusBanner } from '../../ui/StatusBanner';
import { openingWarnings } from '../ledger/ledger-view';
import { MasterSection, NOUN } from './MasterSection';
import { activeSelection, parseSignedRupiah } from './setup-draft';
import { useDirtySource } from '../status/dirty';
import { yieldToPaint } from '../../ui/yield';

// Data → master: funds, accounts, categories and the opening of further
// fund/account cells. Archive asks for confirmation and keeps history readable.

interface MastersProps {
  data: Dataset;
  onAdd: (input: AddMasterInput, basis: Basis) => Promise<Result<Dataset>>;
  onArchive: (input: ArchiveMasterInput, basis: Basis) => Promise<Result<Dataset>>;
  onOpening: (input: OpeningInput, basis: Basis) => Promise<Result<Dataset>>;
}

const SECTIONS: readonly { collection: MasterCollection; title: string }[] = [
  { collection: 'funds', title: 'Dana' },
  { collection: 'accounts', title: 'Akun kas/bank' },
  { collection: 'categories', title: 'Kategori' },
];

interface Pending { collection: MasterCollection; master: Master; ids: { id: Id; commandId: Id; at: string } }

function OpeningForm({ data, onOpening, onStatus }: { data: Dataset; onOpening: MastersProps['onOpening']; onStatus: (message: string) => void }) {
  const prefix = useId();
  const funds = data.funds.filter((item) => !item.archived).map((item) => ({ value: item.id, label: item.name }));
  const accounts = data.accounts.filter((item) => !item.archived).map((item) => ({ value: item.id, label: item.name }));
  const [selectedFundId, setFundId] = useState(funds[0]?.value ?? '');
  const [selectedAccountId, setAccountId] = useState(accounts[0]?.value ?? '');
  const fundId = activeSelection(data.funds, selectedFundId);
  const accountId = activeSelection(data.accounts, selectedAccountId);
  const [amount, setAmount] = useState('');
  const [negative, setNegative] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<{ input: OpeningInput; warnings: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const ids = useRef<{ id: Id; commandId: Id; createdAt: string } | null>(null);
  useDirtySource(amount.trim() !== '');

  function submit(event: SubmitEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (busyRef.current) return;
    const parsed = parseSignedRupiah(amount, negative);
    if (!parsed.ok) {
      setError(parsed.error.message);
      return;
    }
    ids.current ??= { id: newId(), commandId: newId(), createdAt: nowIso() };
    const input: OpeningInput = { ...ids.current, fundId, accountId, amount: parsed.value };
    const warnings = openingWarnings(data, input);
    if (warnings.length > 0) {
      setPending({ input, warnings });
      return;
    }
    void save(input);
  }

  async function save(input: OpeningInput): Promise<void> {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    await yieldToPaint();
    const result = await onOpening(input, basisOf(data));
    busyRef.current = false;
    setBusy(false);
    if (!result.ok) {
      const fields = Object.values(result.error.fields ?? {});
      setError(fields[0] ?? errorCopy(result.error));
      return;
    }
    ids.current = null;
    setError(null);
    setAmount('');
    onStatus('Saldo awal tersimpan.');
  }

  return (
    <section className="panel" aria-labelledby={`${prefix}-title`}>
      <h2 id={`${prefix}-title`}>Saldo awal dana/akun lain</h2>
      <p className="muted">Untuk dana atau akun yang belum punya saldo awal, misalnya rekening bank. Tanggalnya tanggal mulai buku.</p>
      <form noValidate className="form" onSubmit={submit}>
        {error === null ? null : <p role="alert" className="form-alert">{error}</p>}
        <div className="field-row">
          <SelectField id={`${prefix}-fund`} label="Dana saldo awal" value={fundId} options={funds} onChange={setFundId} />
          <SelectField id={`${prefix}-account`} label="Akun saldo awal" value={accountId} options={accounts} onChange={setAccountId} />
        </div>
        <TextField id={`${prefix}-amount`} label="Jumlah saldo awal" inputMode="numeric" value={amount} required error={error ?? undefined} onChange={setAmount} />
        <CheckboxField id={`${prefix}-negative`} label="Jumlah minus (di bawah nol)" checked={negative} onChange={setNegative} />
        <button type="submit" className="button-primary" disabled={busy}>{busy ? 'Menyimpan…' : 'Simpan saldo awal'}</button>
      </form>
      {pending === null ? null : (
        <ConfirmDialog
          title="Saldo awal di bawah nol?"
          confirmLabel="Ya, simpan"
          onCancel={() => { setPending(null); }}
          onConfirm={() => {
            const input = pending.input;
            setPending(null);
            void save(input);
          }}
        >
          {pending.warnings.map((warning) => <p key={warning}>{warning}</p>)}
          <p>Saldo negatif tetap tersimpan dan ditampilkan apa adanya.</p>
        </ConfirmDialog>
      )}
    </section>
  );
}

export function Masters({ data, onAdd, onArchive, onOpening }: MastersProps) {
  const [status, setStatus] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [archiveError, setArchiveError] = useState<string | null>(null);

  async function archive(request: Pending): Promise<void> {
    setPending(null);
    const result = await onArchive({ collection: request.collection, masterId: request.master.id, ...request.ids }, basisOf(data));
    if (!result.ok) {
      setArchiveError(errorCopy(result.error));
      return;
    }
    setArchiveError(null);
    setStatus(`${request.master.name} diarsipkan. Catatan lama tetap menampilkan namanya.`);
  }

  return (
    <>
      <StatusBanner message={status} />
      {archiveError === null ? null : <p role="alert" className="form-alert">{archiveError}</p>}
      {SECTIONS.map(({ collection, title }) => (
        <MasterSection
          key={collection}
          collection={collection}
          title={title}
          items={data[collection]}
          onStatus={setStatus}
          onArchive={(master) => { setPending({ collection, master, ids: { id: newId(), commandId: newId(), at: nowIso() } }); }}
          onAdd={(ids, name, kind) => onAdd(collection === 'categories' ? { collection, ...ids, name, kind } : { collection, ...ids, name }, basisOf(data))}
        />
      ))}
      <OpeningForm data={data} onOpening={onOpening} onStatus={setStatus} />
      {pending === null ? null : (
        <ConfirmDialog
          title={`Arsipkan ${NOUN[pending.collection]} ${pending.master.name}?`}
          confirmLabel="Arsipkan"
          destructive
          onCancel={() => { setPending(null); }}
          onConfirm={() => { void archive(pending); }}
        >
          <p>{`${pending.master.name} tidak bisa dipilih untuk catatan baru. Catatan lama tetap menampilkan namanya. Arsip tidak menghapus data.`}</p>
        </ConfirmDialog>
      )}
    </>
  );
}
