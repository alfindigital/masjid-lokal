import { useEffect, useId, useState } from 'react';
import type { BookActions } from '../../app/useBook';
import { nowIso } from '../../app/boundary';
import { fail, type DomainError, type Result } from '../../domain/errors';
import type { Dataset, Id } from '../../domain/model';
import { startDownload } from '../../ui/download';
import { errorCopy } from '../../ui/error-copy';
import { StatusBanner, type StatusTone } from '../../ui/StatusBanner';
import { bookFacts, factRows, loadSnapshotItems, restoreErrorCopy, type RestoreSource, type SnapshotItem } from '../backup/backup-view';
import { FactList } from '../backup/FactList';
import { RestorePage } from '../backup/RestorePage';
import { TypedConfirmDialog } from '../backup/TypedConfirmDialog';
import { TextField } from '../../ui/fields';
import { yieldToPaint } from '../../ui/yield';
import { CORRUPT_ACK_WORD, bootFailureView, corruptBookName, corruptRecoveryGate, type CorruptRecoveryGate, type RawExportPhase } from './storage-status';

// The book cannot be opened (T09; TECH_SPEC §3.3 storage-blocked, §5).
// - Storage failure (quota/blocked/denied/closed/unavailable): copy per kind and
//   "Coba lagi"; never a silent fallback to memory.
// - Minor 4: a database from a newer app version (VersionError) gets its own copy
//   (no reload loop) and a raw export of the stored data; nothing is migrated down.
// - Corrupt stored book: 1) download the raw stored data, 2) replace it with a
//   backup file or 3) the newest valid snapshot, or 4) after the export step,
//   empty it with the typed book name. Every write is atomic and keeps the
//   snapshots; nothing is deleted without that confirmation.
// - Fix round 1: steps 2, 3 and 4 all overwrite the corrupt value, which may hold
//   entries newer than any backup or snapshot, so all three wait for step 1
//   (corruptRecoveryGate). If the export fails, only a typed acknowledgement opens them.

interface RecoveryScreenProps {
  error: DomainError;
  actions: BookActions;
  onRecovered: (data: Dataset, source?: RestoreSource) => void;
}

export function RecoveryScreen({ error, actions, onRecovered }: RecoveryScreenProps) {
  const view = bootFailureView(error);
  return (
    <>
      <section className="panel" role="alert">
        <h2>Buku tidak dapat dibuka</h2>
        <p>{view.text}</p>
        <button type="button" className="button-primary" onClick={() => { void actions.reload(); }}>Coba lagi</button>
      </section>
      {view.kind === 'corrupt' ? <CorruptRecovery actions={actions} onRecovered={onRecovered} /> : null}
      {view.kind === 'newer' ? <NewerVersionExport actions={actions} /> : null}
    </>
  );
}

/** Minor 4 (TECH_SPEC §5): data from a newer app version is never opened or migrated down; it can be exported as is. */
function NewerVersionExport({ actions }: { actions: BookActions }) {
  const prefix = useId();
  const [status, setStatus] = useState<Message | null>(null);

  async function exportRaw(): Promise<void> {
    const result = await actions.query((app) => app.exportStoredRaw());
    if (!result.ok) {
      setStatus({ message: `Data tersimpan tidak dapat diunduh. ${errorCopy(result.error)}`, tone: 'warning' });
      return;
    }
    if (result.value === null) {
      setStatus({ message: 'Tidak ada data buku tersimpan untuk diunduh.', tone: 'info' });
      return;
    }
    startDownload(result.value, `masjid-lokal-data-tersimpan-${nowIso().slice(0, 10)}.json`, 'application/json');
    setStatus({ message: 'Unduhan data tersimpan dimulai. Periksa file di folder unduhan. File ini salinan apa adanya untuk versi aplikasi yang lebih baru.', tone: 'info' });
  }

  return (
    <section className="panel" aria-labelledby={`${prefix}-newer`}>
      <h2 id={`${prefix}-newer`}>Unduh data tersimpan</h2>
      <p>Salinan data apa adanya, tanpa diubah. Isinya teks biasa yang tidak dienkripsi, termasuk catatan internal.</p>
      <button type="button" className="button-secondary" onClick={() => { void exportRaw(); }}>Unduh data tersimpan</button>
      <StatusBanner message={status?.message ?? null} tone={status?.tone ?? 'info'} />
    </section>
  );
}

type RawExport = { phase: 'idle' } | { phase: Exclude<RawExportPhase, 'idle'>; text: string | null };

interface Message { message: string; tone: StatusTone }

function datasetOnly(result: Result<Dataset | null>): Result<Dataset> {
  if (!result.ok) return result;
  return result.value === null ? fail('VALIDATION_ERROR', 'Pemulihan tidak menghasilkan buku.') : { ok: true, value: result.value };
}

function CorruptRecovery({ actions, onRecovered }: { actions: BookActions; onRecovered: (data: Dataset, source?: RestoreSource) => void }) {
  const prefix = useId();
  const [raw, setRaw] = useState<RawExport>({ phase: 'idle' });
  const [status, setStatus] = useState<Message | null>(null);
  const [resetting, setResetting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [acknowledgement, setAcknowledgement] = useState('');
  const gate = corruptRecoveryGate(raw.phase, acknowledgement);

  async function exportRaw(): Promise<void> {
    const result = await actions.query((app) => app.exportStoredRaw());
    if (!result.ok) {
      setRaw({ phase: 'failed', text: null });
      setStatus({ message: `Data tersimpan tidak dapat diunduh. ${errorCopy(result.error)}`, tone: 'warning' });
      return;
    }
    if (result.value === null) {
      setRaw({ phase: 'empty', text: null });
      setStatus({ message: 'Tidak ada data buku tersimpan untuk diunduh. Muat ulang halaman.', tone: 'info' });
      return;
    }
    startDownload(result.value, `masjid-lokal-data-tersimpan-${nowIso().slice(0, 10)}.json`, 'application/json');
    setRaw({ phase: 'requested', text: result.value });
    setStatus({ message: 'Unduhan data tersimpan dimulai. Periksa file di folder unduhan. File ini salinan data yang rusak, bukan cadangan yang pasti bisa dipulihkan.', tone: 'info' });
  }

  async function reset(): Promise<void> {
    if (busy) return;
    setBusy(true);
    await yieldToPaint();
    const result = await actions.replaceBook((app) => app.recoverCorrupt({ kind: 'reset' }));
    setBusy(false);
    setResetting(false);
    if (!result.ok) setStatus({ message: `Buku tidak dikosongkan. ${errorCopy(result.error)}`, tone: 'warning' });
  }

  const expectedName = corruptBookName(raw.phase === 'idle' ? null : raw.text);
  return (
    <>
      <section className="panel" aria-labelledby={`${prefix}-export`}>
        <h2 id={`${prefix}-export`}>1. Unduh data tersimpan</h2>
        <p>Simpan salinan data yang tidak lolos pemeriksaan sebelum mengubah apa pun. Isinya teks biasa yang tidak dienkripsi, termasuk catatan internal.</p>
        <button type="button" className="button-secondary" onClick={() => { void exportRaw(); }}>Unduh data tersimpan</button>
        <StatusBanner message={status?.message ?? null} tone={status?.tone ?? 'info'} />
        {gate.needsAck ? (
          <TextField id={`${prefix}-ack`} label="Lanjutkan tanpa salinan data rusak" value={acknowledgement} onChange={setAcknowledgement}
            hint={`Data rusak akan hilang tanpa salinan. Ketik persis: ${CORRUPT_ACK_WORD}`} />
        ) : null}
      </section>
      <RestorePage data={null} portable={false} onReload={actions.reload} onRestored={onRecovered} lockedHint={gate.hint}
        intro="2. Ganti data yang rusak dengan file cadangan. Snapshot lokal tetap disimpan."
        onRestore={(text, _basis, stamp, candidateDigest) => actions.replaceBook((app) => app.recoverCorrupt({ kind: 'backup', text, stamp, candidateDigest })).then(datasetOnly)} />
      <LatestSnapshot actions={actions} onRecovered={onRecovered} gate={gate} />
      <section className="panel" aria-labelledby={`${prefix}-reset`}>
        <h2 id={`${prefix}-reset`}>4. Kosongkan buku yang rusak</h2>
        <p>Menghapus data buku yang rusak dari browser perangkat ini agar bisa membuat buku baru atau membuka cadangan. Tidak bisa dibatalkan. Snapshot lokal tidak dihapus.</p>
        {gate.hint === null ? null : <p id={`${prefix}-reset-hint`} className="field-hint">{gate.hint}</p>}
        <button type="button" className="button-danger" disabled={!gate.open}
          aria-describedby={gate.hint === null ? undefined : `${prefix}-reset-hint`} onClick={() => { setResetting(true); }}>
          Kosongkan buku rusak
        </button>
      </section>
      {resetting ? (
        <TypedConfirmDialog title="Kosongkan buku yang rusak" expectedName={expectedName} confirmLabel="Ya, kosongkan" busyLabel="Mengosongkan…" busy={busy}
          onConfirm={() => { void reset(); }} onCancel={() => { setResetting(false); }}>
          <p>Data buku yang rusak akan dihapus dari browser perangkat ini. Pastikan file data tersimpan atau file cadangan ada di tempat aman.</p>
        </TypedConfirmDialog>
      ) : null}
    </>
  );
}

function LatestSnapshot({ actions, onRecovered, gate }: { actions: BookActions; onRecovered: (data: Dataset, source?: RestoreSource) => void; gate: CorruptRecoveryGate }) {
  const prefix = useId();
  const [latest, setLatest] = useState<SnapshotItem | null | 'loading'>('loading');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void loadSnapshotItems({
      list: () => actions.query((app) => app.listSnapshots()),
      read: (id: Id) => actions.query((app) => app.readSnapshot(id)),
      restore: () => Promise.resolve(fail('SNAPSHOT_NOT_FOUND', 'Tidak dipakai.')),
    }).then((state) => {
      if (!active) return;
      setLatest(state.phase === 'ready' ? state.items.find((item) => item.dataset !== null) ?? null : null);
    });
    return () => { active = false; };
  }, [actions]);

  if (latest === 'loading' || latest?.dataset == null) {
    return (
      <section className="panel" aria-labelledby={`${prefix}-title`}>
        <h2 id={`${prefix}-title`}>3. Pulihkan snapshot lokal</h2>
        <p className="muted">{latest === 'loading' ? 'Memeriksa snapshot lokal…' : 'Tidak ada snapshot lokal yang dapat dibaca.'}</p>
      </section>
    );
  }
  const item = latest;
  const dataset = latest.dataset;
  async function restore(): Promise<void> {
    if (busy) return;
    setBusy(true);
    await yieldToPaint();
    const result = await actions.replaceBook((app) => app.recoverCorrupt({ kind: 'snapshot', id: item.info.id }));
    setBusy(false);
    setConfirming(false);
    const restored = datasetOnly(result);
    if (restored.ok) onRecovered(restored.value, 'snapshot');
    else setError(restoreErrorCopy(restored.error));
  }
  return (
    <section className="panel" aria-labelledby={`${prefix}-title`}>
      <h2 id={`${prefix}-title`}>3. Pulihkan snapshot lokal terbaru</h2>
      <p>Snapshot lokal dibuat sebelum pemulihan atau impor terakhir. Ini bukan cadangan file.</p>
      <FactList rows={factRows(bookFacts(dataset))} label="Isi snapshot terbaru" />
      {gate.hint === null ? null : <p id={`${prefix}-hint`} className="field-hint">{gate.hint}</p>}
      <button type="button" className="button-danger" disabled={!gate.open} aria-describedby={gate.hint === null ? undefined : `${prefix}-hint`}
        onClick={() => { setError(null); setConfirming(true); }}>Pulihkan snapshot ini</button>
      {error === null ? null : <div role="alert" className="form-alert"><p className="form-alert-title">{error}</p></div>}
      {confirming ? (
        <TypedConfirmDialog title="Pulihkan snapshot lokal" expectedName={item.info.bookName} confirmLabel="Ya, pulihkan" busyLabel="Memulihkan…" busy={busy}
          onConfirm={() => { void restore(); }} onCancel={() => { setConfirming(false); }}>
          <p>Data yang rusak diganti dengan snapshot buku &quot;{item.info.bookName}&quot;. Snapshot lain tetap disimpan.</p>
        </TypedConfirmDialog>
      ) : null}
    </section>
  );
}
