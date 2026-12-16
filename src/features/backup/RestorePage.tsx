import { useId, useRef, useState, type ChangeEvent } from 'react';
import type { Basis } from '../../app/application';
import { newId, nowIso } from '../../app/boundary';
import type { Result } from '../../domain/errors';
import type { Dataset } from '../../domain/model';
import { formatDateTime } from '../../ui/format';
import { StatusBanner } from '../../ui/StatusBanner';
import { useDirtySource } from '../status/dirty';
import { buildRestorePreview, factRows, restoreErrorCopy, type RestorePreview } from './backup-view';
import { FactList } from './FactList';
import { readBackupFile } from './read-file';
import type { RestoreStamp } from './restore';
import { TypedConfirmDialog } from './TypedConfirmDialog';
import { yieldToPaint } from '../../ui/yield';

// Pulihkan / serah-terima (FR-09, USER_FLOW FLOW-04, DESIGN_SPEC §3 "Preview
// restore"). File → size/format/version/schema/reference/ledger checks →
// preview of the source book next to the active one → reminder to save the
// active book → typed source name → one restore call bound to the basis
// captured with the preview. Cancel, a bad file or a failed write never touch
// the active book. Stamp ids are created once per preview and reused on retry.

interface RestorePageProps {
  /** Active book, or null when nothing is stored yet (open a backup instead of creating a book). */
  data: Dataset | null;
  portable: boolean;
  onRestore: (text: string, basis: Basis | null, stamp: RestoreStamp, candidateDigest: string) => Promise<Result<Dataset>>;
  onRestored: (restored: Dataset) => void;
  /** Reloads the stored book (another tab may have changed it) so a NEW preview can be built and confirmed again. */
  onReload: () => Promise<Result<Dataset | null>>;
  /** Replaces the default introduction (T09 corrupt-store recovery). */
  intro?: string;
  /** T09 fix 1: while set, choosing a file and confirming are disabled and this hint describes why. */
  lockedHint?: string | null;
}

function newStamp(): RestoreStamp {
  return { auditId: newId(), commandId: newId(), at: nowIso() };
}

function PreviewDetails({ preview }: { preview: RestorePreview }) {
  const { source } = preview;
  const sourceRows = [
    ...factRows(source),
    { label: 'Waktu cadangan dibuat', value: formatDateTime(source.exportedAt, preview.timeZone) },
    { label: 'Versi aplikasi pembuat', value: source.appVersion },
  ];
  return (
    <>
      <h3>Isi file cadangan</h3>
      <FactList rows={sourceRows} label="Isi file cadangan" />
      {preview.active === null ? null : (
        <>
          <h3>Buku aktif yang akan diganti</h3>
          <FactList rows={factRows(preview.active)} label="Buku aktif" />
        </>
      )}
      {preview.notices.map((notice) => <p key={notice} className="banner banner-warning">{notice}</p>)}
    </>
  );
}

export function RestorePage({ data, portable, onRestore, onRestored, onReload, intro, lockedHint = null }: RestorePageProps) {
  const prefix = useId();
  const [preview, setPreview] = useState<RestorePreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const stamp = useRef<RestoreStamp | null>(null);
  // T09: an open preview is unsaved operator work (beforeunload, update gate).
  useDirtySource(preview !== null);

  const showPreview = (text: string, active: Dataset | null) => {
    stamp.current = null;
    setStale(false);
    const built = buildRestorePreview(text, active);
    if (!built.ok) {
      setPreview(null);
      setError(built.error.message);
      return;
    }
    setError(null);
    setPreview(built.value);
  };

  async function choose(event: ChangeEvent<HTMLInputElement>): Promise<void> {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (file === undefined) return;
    setReading(true);
    setNotice(null);
    setPreview(null);
    setError(null);
    const text = await readBackupFile(file);
    input.value = '';
    setReading(false);
    if (!text.ok) {
      setError(text.error.message);
      return;
    }
    showPreview(text.value, data);
  }

  const cancel = () => {
    setConfirming(false);
    setPreview(null);
    setError(null);
    setStale(false);
    stamp.current = null;
    setNotice('Pemulihan dibatalkan. Buku tidak diubah.');
  };

  /** After a stale preview: load the current book, then build a new preview that must be confirmed again. */
  async function refresh(text: string): Promise<void> {
    const loaded = await onReload();
    if (!loaded.ok) {
      setError(restoreErrorCopy(loaded.error));
      return;
    }
    showPreview(text, loaded.value);
  }

  async function confirm(): Promise<void> {
    if (preview === null || busy) return;
    stamp.current ??= newStamp();
    setBusy(true);
    await yieldToPaint();
    const result = await onRestore(preview.text, preview.base, stamp.current, preview.candidateDigest);
    setBusy(false);
    setConfirming(false);
    if (result.ok) {
      setPreview(null);
      setError(null);
      stamp.current = null;
      onRestored(result.value);
      return;
    }
    setError(restoreErrorCopy(result.error));
    // A stale basis or a candidate that is not the previewed one both need a new preview.
    setStale(result.error.code === 'STALE_REVISION' || result.error.fields?.['candidateDigest'] !== undefined);
  }

  const sourceName = preview?.source.bookName ?? '';
  return (
    <section className="panel" aria-labelledby={`${prefix}-title`}>
      <h2 id={`${prefix}-title`}>Pulihkan dari file cadangan</h2>
      <p className="muted">
        {intro ?? (data === null
          ? 'Punya file cadangan dari pengurus sebelumnya atau perangkat lain? Buka di sini untuk melanjutkan buku itu.'
          : 'Ganti buku aktif dengan isi file cadangan, misalnya saat serah-terima. Buku tidak digabung.')}
      </p>
      <div className="field">
        <label htmlFor={`${prefix}-file`}>Pilih file cadangan (JSON)</label>
        {lockedHint === null ? null : <p id={`${prefix}-locked`} className="field-hint">{lockedHint}</p>}
        <input id={`${prefix}-file`} type="file" accept="application/json,.json" disabled={busy || reading || lockedHint !== null}
          aria-describedby={lockedHint === null ? undefined : `${prefix}-locked`}
          onChange={(event) => { void choose(event); }} />
      </div>
      <StatusBanner message={reading ? 'Membaca dan memeriksa file…' : notice} tone="info" />
      {error === null ? null : (
        <div role="alert" className="form-alert">
          <p className="form-alert-title">{error}</p>
          {stale && preview !== null ? (
            <button type="button" className="button-secondary" onClick={() => { void refresh(preview.text); }}>Muat ulang buku lalu buat pratinjau ulang</button>
          ) : null}
        </div>
      )}
      {preview === null ? null : (
        <div aria-label="Pratinjau pemulihan" role="group">
          <PreviewDetails preview={preview} />
          {data === null ? null : (
            <p className="banner banner-warning">Simpan cadangan buku aktif dulu (bagian Simpan cadangan) bila belum, karena buku aktif akan diganti.</p>
          )}
          <p className="muted">
            {data === null ? '' : 'Buku aktif disimpan sebagai snapshot lokal (tiga terbaru) sebelum diganti; snapshot bukan cadangan eksternal. '}
            {portable ? 'Di mode portable, buku dan snapshot hanya ada selama sesi ini; simpan cadangan file sebelum menutup.' : ''}
          </p>
          <div className="actions">
            <button type="button" className="button-danger" disabled={stale || busy || lockedHint !== null} onClick={() => { setConfirming(true); }}>
              {data === null ? 'Buka buku dari file' : 'Ganti buku'}
            </button>
            <button type="button" className="button-secondary" disabled={busy} onClick={cancel}>Batal</button>
          </div>
        </div>
      )}
      {confirming && preview !== null ? (
        <TypedConfirmDialog title={data === null ? 'Buka buku dari file cadangan' : 'Ganti buku aktif'} expectedName={sourceName}
          confirmLabel="Ya, pulihkan" busyLabel="Memulihkan…" busy={busy}
          onConfirm={() => { void confirm(); }} onCancel={() => { setConfirming(false); }}>
          <p>
            {preview.active === null
              ? `Buku "${sourceName}" akan dibuka dari file cadangan.`
              : `Buku aktif "${preview.active.bookName}" akan diganti seluruhnya dengan buku "${sourceName}" dari file. Tidak ada penggabungan.`}
          </p>
        </TypedConfirmDialog>
      ) : null}
    </section>
  );
}
