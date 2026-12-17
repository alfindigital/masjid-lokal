import { useId, useState, type ChangeEvent } from 'react';
import { nowIso } from '../../app/boundary';
import { APP_VERSION } from '../../app/version';
import type { Dataset } from '../../domain/model';
import { startDownload } from '../../ui/download';
import { StatusBanner, type StatusTone } from '../../ui/StatusBanner';
import { yieldToPaint } from '../../ui/yield';
import {
  downloadRequested, identityOf, readBackSucceeded, type BackupSession,
} from '../status/backup-identity';
import { backupStatusView } from '../status/backup-status';
import { readBackMessage } from './backup-view';
import { backupFileName, encodeBackup } from './codec';
import { readBackBackup } from './read-back';
import { readBackupFile } from './read-file';

// Data → Simpan cadangan (FR-08, FLOW-03, DESIGN_SPEC §6/§7). "Simpan
// cadangan" only starts a Blob download and records the requested identity:
// the copy says "unduhan dimulai", never "tersimpan". "Uji file cadangan"
// reads the chosen file back with the real codec; only an identical book
// (bookId, revision, digest, whole dataset) becomes verified. The file is
// plaintext and includes private notes and reasons; this is disclosed.

interface BackupPageProps {
  data: Dataset;
  session: BackupSession;
  onSession: (update: (session: BackupSession) => BackupSession) => void;
}

interface Status { message: string; tone: StatusTone }

export function BackupPage({ data, session, onSession }: BackupPageProps) {
  const prefix = useId();
  const [status, setStatus] = useState<Status | null>(null);
  const [checking, setChecking] = useState(false);
  const current = backupStatusView(session, data);

  const download = () => {
    const at = nowIso();
    const text = encodeBackup(data, APP_VERSION, at);
    if (!text.ok) {
      setStatus({ message: text.error.message, tone: 'warning' });
      return;
    }
    startDownload(text.value, backupFileName(data, at), 'application/json');
    onSession((previous) => downloadRequested(previous, identityOf(data), at));
    setStatus({ message: 'Unduhan cadangan dimulai. Periksa file di folder unduhan.', tone: 'info' });
  };

  async function check(event: ChangeEvent<HTMLInputElement>): Promise<void> {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (file === undefined) return;
    setChecking(true);
    setStatus(null);
    await yieldToPaint();
    const text = await readBackupFile(file);
    input.value = '';
    if (!text.ok) {
      setChecking(false);
      setStatus({ message: text.error.message, tone: 'warning' });
      return;
    }
    const result = readBackBackup(text.value, data);
    setChecking(false);
    if (!result.ok) {
      setStatus({ message: `${result.error.message} Status cadangan tidak berubah.`, tone: 'warning' });
      return;
    }
    const { status: outcome, identity } = result.value;
    if (outcome === 'identical') onSession((previous) => readBackSucceeded(previous, identity, nowIso()));
    const message = readBackMessage(result.value);
    setStatus({ message: message.text, tone: message.tone === 'success' ? 'success' : 'warning' });
  }

  return (
    <section className="panel" aria-labelledby={`${prefix}-title`}>
      <h2 id={`${prefix}-title`}>Simpan cadangan</h2>
      <p className={`banner banner-${current.tone}`} data-testid="backup-status">{current.text}</p>
      <p id={`${prefix}-disclosure`}>
        File cadangan berisi seluruh buku, termasuk catatan internal dan alasan koreksi, sebagai teks biasa yang tidak dienkripsi.
        Simpan di tempat yang hanya dibuka pengurus, dan jangan bagikan ke jamaah.
      </p>
      <div className="actions">
        <button type="button" className="button-primary" aria-describedby={`${prefix}-disclosure`} onClick={download}>Simpan cadangan</button>
      </div>
      <h3>Uji file cadangan</h3>
      <p id={`${prefix}-check-hint`} className="field-hint">
        Mulai unduhan belum berarti file tersimpan. Pilih file yang tadi diunduh; aplikasi membacanya ulang dan membandingkan seluruh isinya dengan buku ini. Buku tidak diubah.
      </p>
      <div className="field">
        <label htmlFor={`${prefix}-check`}>Pilih file cadangan untuk diuji</label>
        <input id={`${prefix}-check`} type="file" accept="application/json,.json" disabled={checking} aria-describedby={`${prefix}-check-hint`}
          onChange={(event) => { void check(event); }} />
      </div>
      <StatusBanner message={checking ? 'Membaca file cadangan…' : status?.message ?? null} tone={checking ? 'info' : status?.tone ?? 'info'} />
    </section>
  );
}
