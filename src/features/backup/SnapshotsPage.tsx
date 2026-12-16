import { useEffect, useId, useState } from 'react';
import { basisOf, type Basis } from '../../app/application';
import { nowIso } from '../../app/boundary';
import { APP_VERSION } from '../../app/version';
import type { Result } from '../../domain/errors';
import type { Dataset } from '../../domain/model';
import { startDownload } from '../../ui/download';
import { formatDateTime, formatRupiah } from '../../ui/format';
import { StatusBanner, type StatusTone } from '../../ui/StatusBanner';
import {
  bookFacts, factRows, loadSnapshotItems, restoreErrorCopy, snapshotListKey, snapshotTriggerLabel, type RestoreSource, type SnapshotActions, type SnapshotItem,
  type SnapshotListState,
} from './backup-view';
import { backupFileName, encodeBackup } from './codec';
import { FactList } from './FactList';
import { TypedConfirmDialog } from './TypedConfirmDialog';
import { useDirtySource } from '../status/dirty';
import { yieldToPaint } from '../../ui/yield';

// Data → Riwayat cadangan lokal (A09, USER_FLOW FLOW-09, DESIGN_SPEC §7).
// Lists the (at most three) snapshots taken before a book was replaced, with
// name/time/trigger/count/balance; preview and export never mutate. Restoring
// asks for the snapshot's book name and is bound to the active book's basis
// captured when the preview opened. Snapshots are not an external backup;
// in the portable build they only live for this session.

interface SnapshotsPageProps {
  data: Dataset;
  portable: boolean;
  /** Must be referentially stable (the list reloads when it changes, another book opens or the book is replaced). */
  actions: SnapshotActions;
  onRestored: (restored: Dataset, source: RestoreSource) => void;
  /** Reloads the stored book after a stale preview (never writes the old candidate). */
  onReload: () => Promise<Result<Dataset | null>>;
}

interface Selected { item: SnapshotItem & { dataset: Dataset }; base: Basis }

export function SnapshotsPage({ data, portable, actions, onRestored, onReload }: SnapshotsPageProps) {
  const prefix = useId();
  const [list, setList] = useState<SnapshotListState>({ phase: 'loading' });
  const [selected, setSelected] = useState<Selected | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ message: string; tone: StatusTone } | null>(null);
  const [stale, setStale] = useState(false);
  const timeZone = data.book.timeZone;
  // F6: not data.revision. Only a replace (import, restore, snapshot restore) or another book changes the snapshots.
  const listKey = snapshotListKey(data);
  useDirtySource(selected !== null);

  useEffect(() => {
    let active = true;
    void loadSnapshotItems(actions).then((next) => {
      if (active) setList(next);
    });
    return () => { active = false; };
  }, [actions, listKey]);

  const exportSnapshot = (dataset: Dataset) => {
    const at = nowIso();
    const text = encodeBackup(dataset, APP_VERSION, at);
    if (!text.ok) {
      setStatus({ message: text.error.message, tone: 'warning' });
      return;
    }
    startDownload(text.value, `snapshot-${backupFileName(dataset, at)}`, 'application/json');
    setStatus({ message: 'Unduhan snapshot dimulai. Periksa file di folder unduhan.', tone: 'info' });
  };

  /** After a stale preview: reload the book; a failed reload is shown and the reload stays available (FR-12). */
  async function reloadBook(): Promise<void> {
    const loaded = await onReload();
    if (!loaded.ok) {
      setStatus({ message: restoreErrorCopy(loaded.error), tone: 'warning' });
      return;
    }
    setStale(false);
    setStatus(null);
  }

  async function restore(): Promise<void> {
    if (selected === null || busy) return;
    setBusy(true);
    await yieldToPaint();
    const result = await actions.restore(selected.item.info.id, selected.base);
    setBusy(false);
    setConfirming(false);
    if (result.ok) {
      setSelected(null);
      setStatus(null);
      onRestored(result.value, 'snapshot');
      return;
    }
    const isStale = result.error.code === 'STALE_REVISION';
    if (isStale) setSelected(null);
    setStale(isStale);
    setStatus({ message: isStale ? 'Buku aktif berubah sejak pratinjau dibuka (catatan baru atau tab lain). Snapshot tidak dipulihkan. Muat ulang buku, lalu buka pratinjau lagi.' : restoreErrorCopy(result.error), tone: 'warning' });
  }

  return (
    <section className="panel" aria-labelledby={`${prefix}-title`}>
      <h2 id={`${prefix}-title`}>Riwayat cadangan lokal</h2>
      <p className="muted">
        Snapshot dibuat otomatis sebelum buku diganti (pulihkan cadangan, impor, pulihkan snapshot). Hanya tiga terbaru disimpan.
        Snapshot bukan cadangan eksternal dan tidak menggantikan file cadangan.
      </p>
      {portable ? <p className="banner banner-warning">Mode portable: snapshot hanya ada selama sesi ini dan hilang saat file ditutup.</p> : null}
      {list.phase === 'loading' ? <p className="muted">Memuat snapshot…</p> : null}
      {list.phase === 'failed' ? <div role="alert" className="form-alert"><p className="form-alert-title">{list.message}</p></div> : null}
      {list.phase === 'ready' && list.items.length === 0 ? <p className="muted">Belum ada snapshot.</p> : null}
      {list.phase === 'ready' && list.items.length > 0 ? (
        <ol className="entries" aria-label="Daftar snapshot">
          {list.items.map((item) => (
            <li key={item.info.id} className="entry">
              <div className="entry-head">
                <span className="entry-kind">{item.info.bookName}</span>
                <span>{formatDateTime(item.info.createdAt, timeZone)}</span>
                <span>{snapshotTriggerLabel(item.info.trigger)}</span>
              </div>
              <p>{`${String(item.info.entryCount)} catatan · versi buku ${String(item.info.sourceRevision)}`}</p>
              <p className="entry-amount">{item.dataset === null ? item.problem : `Saldo ${formatRupiah(bookFacts(item.dataset).balance)}`}</p>
              {item.dataset === null ? null : (
                <div className="entry-actions">
                  <button type="button" className="button-secondary"
                    onClick={() => { if (item.dataset !== null) setSelected({ item: { ...item, dataset: item.dataset }, base: basisOf(data) }); setStatus(null); }}>
                    Pratinjau
                  </button>
                </div>
              )}
            </li>
          ))}
        </ol>
      ) : null}
      {selected === null ? null : (
        <div role="group" aria-label="Pratinjau snapshot">
          <h3>Pratinjau snapshot</h3>
          <FactList label="Isi snapshot" rows={[
            ...factRows(bookFacts(selected.item.dataset)),
            { label: 'Dibuat', value: formatDateTime(selected.item.info.createdAt, timeZone) },
            { label: 'Pemicu', value: snapshotTriggerLabel(selected.item.info.trigger) },
          ]} />
          <div className="actions">
            <button type="button" className="button-danger" disabled={busy} onClick={() => { setConfirming(true); }}>Pulihkan snapshot ini</button>
            <button type="button" className="button-secondary" onClick={() => { exportSnapshot(selected.item.dataset); }}>Unduh snapshot sebagai file</button>
            <button type="button" className="button-secondary" disabled={busy} onClick={() => { setSelected(null); }}>Tutup pratinjau</button>
          </div>
        </div>
      )}
      <StatusBanner message={status?.message ?? null} tone={status?.tone ?? 'info'} />
      {stale ? (
        <button type="button" className="button-secondary" onClick={() => { void reloadBook(); }}>Muat ulang buku</button>
      ) : null}
      {confirming && selected !== null ? (
        <TypedConfirmDialog title="Pulihkan snapshot" expectedName={selected.item.dataset.book.name}
          confirmLabel="Ya, pulihkan snapshot" busyLabel="Memulihkan…" busy={busy}
          onConfirm={() => { void restore(); }} onCancel={() => { setConfirming(false); }}>
          <p>{`Buku aktif "${data.book.name}" akan diganti dengan snapshot "${selected.item.dataset.book.name}". Buku aktif disimpan dulu sebagai snapshot baru.`}</p>
        </TypedConfirmDialog>
      ) : null}
    </section>
  );
}
