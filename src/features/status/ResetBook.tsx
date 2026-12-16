import { useId, useState } from 'react';
import { basisOf, type Basis } from '../../app/application';
import type { Result } from '../../domain/errors';
import type { Dataset } from '../../domain/model';
import { errorCopy } from '../../ui/error-copy';
import { TypedConfirmDialog } from '../backup/TypedConfirmDialog';
import type { BackupSession } from './backup-identity';
import { resetAvailability } from './storage-status';
import { yieldToPaint } from '../../ui/yield';

// Data → Kosongkan buku (T09; TECH_SPEC §5): offered only after the current
// version's backup file was verified by an identical read-back ("fungsi export
// terbukti"). Typed book name, backup reminder and disclosure that browser data
// is removed; the delete is bound to the book and revision shown when the
// dialog opened. Snapshots are kept.

interface ResetBookProps {
  data: Dataset;
  session: BackupSession;
  portable: boolean;
  onReset: (basis: Basis) => Promise<Result<null>>;
}

export function ResetBook({ data, session, portable, onReset }: ResetBookProps) {
  const prefix = useId();
  const [basis, setBasis] = useState<Basis | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const availability = resetAvailability(data, session);
  const place = portable ? 'sesi ini' : 'browser perangkat ini';

  async function confirm(): Promise<void> {
    if (basis === null || busy) return;
    setBusy(true);
    await yieldToPaint();
    const result = await onReset(basis);
    setBusy(false);
    if (!result.ok) {
      setBasis(null);
      setError(errorCopy(result.error));
    }
  }

  return (
    <section className="panel" aria-labelledby={`${prefix}-title`}>
      <h2 id={`${prefix}-title`}>Kosongkan buku di perangkat ini</h2>
      <p>Menghapus buku &quot;{data.book.name}&quot; dari {place}, misalnya sebelum memulai buku baru. Tidak bisa dibatalkan dari aplikasi; buku hanya bisa kembali dari file cadangan.</p>
      {availability.reason === null ? null : <p id={`${prefix}-reason`} className="field-hint">{availability.reason}</p>}
      <div className="actions">
        <button type="button" className="button-danger" disabled={!availability.available}
          aria-describedby={availability.reason === null ? undefined : `${prefix}-reason`}
          onClick={() => { setError(null); setBasis(basisOf(data)); }}>
          Kosongkan buku ini
        </button>
      </div>
      {error === null ? null : <div role="alert" className="form-alert"><p className="form-alert-title">{error}</p></div>}
      {basis === null ? null : (
        <TypedConfirmDialog title="Kosongkan buku" expectedName={data.book.name} confirmLabel="Ya, kosongkan" busyLabel="Mengosongkan…" busy={busy}
          onConfirm={() => { void confirm(); }} onCancel={() => { setBasis(null); }}>
          <p>Buku &quot;{data.book.name}&quot; (versi buku {String(basis.revision)}, {String(data.entries.length)} catatan) akan dihapus dari {place}.</p>
          <p>Pastikan file cadangan yang sudah diuji tersimpan di tempat aman sebelum melanjutkan. Snapshot lokal tidak ikut dihapus.</p>
        </TypedConfirmDialog>
      )}
    </section>
  );
}
