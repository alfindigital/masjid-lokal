import { useState } from 'react';
import { routeHref } from '../../app/useRoute';
import { ConfirmDialog } from '../../ui/ConfirmDialog';
import type { StorageStatusView } from './storage-status';

// Persistent storage/backup status under the book header (T09; FR-12,
// DESIGN_SPEC §3 "Status storage", §6). The status lines sit in a live region
// (role=status) that stays mounted. A failed write stays visible here with its
// recovery path until a write or reload succeeds; it is not a live region, because
// the form or preview that failed already announces the same failure as an alert
// (two assertive announcements of one failure would be noise). In portable
// mode the banner is always shown, whatever the browser does with beforeunload;
// it only turns clean after an identical read-back or an explicit, confirmed
// "Buang perubahan".

interface StorageStatusProps {
  view: StorageStatusView;
  onReload: () => void;
  onDiscard: () => void;
}

function IssueAlert({ issue, onReload }: { issue: NonNullable<StorageStatusView['issue']>; onReload: () => void }) {
  return (
    <div className="form-alert" data-testid="storage-issue">
      <p className="form-alert-title">{issue.text}</p>
      {issue.actions.includes('open-backup') ? <a className="action-link" href={routeHref('data')}>Buka Simpan cadangan</a> : null}
      {issue.actions.includes('reload') ? <button type="button" className="button-secondary" onClick={onReload}>Ambil versi buku terbaru</button> : null}
    </div>
  );
}

export function StorageStatus({ view, onReload, onDiscard }: StorageStatusProps) {
  const [confirming, setConfirming] = useState(false);
  const { storage, backup, issue, note, loadNote, portable } = view;
  return (
    <section className="storage-status" aria-label="Status penyimpanan dan cadangan">
      <div className="storage-bar">
        <div role="status" className="status-stack">
          <p className={`banner banner-${storage.tone}`} data-testid={portable === null ? 'storage-line' : 'portable-banner'}>{storage.text}</p>
          <div className={`storage-callout storage-callout-${backup.tone}`}>
            <p className={`banner banner-${backup.tone}`} data-testid="backup-reminder">{backup.text}</p>
            {backup.tone !== 'success' || portable?.canDiscard === true ? (
              <div className="storage-actions">
                {backup.tone === 'success' ? null : <a className="action-link action-pill" href={routeHref('data')}>Simpan cadangan</a>}
                {portable?.canDiscard === true ? (
                  <button type="button" className="button-secondary" onClick={() => { setConfirming(true); }}>Buang perubahan</button>
                ) : null}
              </div>
            ) : null}
          </div>
          {note === null ? null : <p className="banner banner-warning" data-testid="backup-persist-note">{note}</p>}
          {loadNote === null ? null : <p className="banner banner-warning" data-testid="backup-load-note">{loadNote}</p>}
        </div>
      </div>
      {issue === null ? null : <IssueAlert issue={issue} onReload={onReload} />}
      {confirming ? (
        <ConfirmDialog title="Buang perubahan sesi ini?" confirmLabel="Ya, buang perubahan" destructive
          onCancel={() => { setConfirming(false); }}
          onConfirm={() => { setConfirming(false); onDiscard(); }}>
          <p>Perubahan sejak cadangan terakhir yang diuji tidak akan disimpan ke file.</p>
          <p>Peringatan sebelum menutup dimatikan sampai ada perubahan baru. Buku tetap terbuka selama file ini terbuka; menutup file menghilangkan perubahan itu.</p>
        </ConfirmDialog>
      ) : null}
    </section>
  );
}
