import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Result } from '../domain/errors';
import type { Dataset, Id } from '../domain/model';
import type { Repository } from '../storage/repository';
import { BackupPage } from '../features/backup/BackupPage';
import { RestorePage } from '../features/backup/RestorePage';
import { restoredNotice, type RestoreSource, type SnapshotActions } from '../features/backup/backup-view';
import { SnapshotsPage } from '../features/backup/SnapshotsPage';
import { BookSetup } from '../features/book/BookSetup';
import { ImportPage } from '../features/import/ImportPage';
import { Masters } from '../features/book/Masters';
import { entryDraftDirty, withKind, type EntryChoice } from '../features/ledger/entry-draft';
import { EntryForm, newEntryState, type EntryState } from '../features/ledger/EntryForm';
import { balances } from '../features/ledger/ledger-view';
import { LedgerPage } from '../features/ledger/LedgerPage';
import { ReportsPage } from '../features/reports/ReportsPage';
import { EMPTY_BACKUP_SESSION, identityOf, invalidated, type BackupSession } from '../features/status/backup-identity';
import { discardChanges, portableDirty, shouldGuardUnload } from '../features/status/backup-status';
import { DirtyContext, useBeforeUnload, useDirtyRegistry, useDirtySource } from '../features/status/dirty';
import { OfflineStatus } from '../features/status/OfflineStatus';
import { RecoveryScreen } from '../features/status/RecoveryScreen';
import { ResetBook } from '../features/status/ResetBook';
import { StorageStatus } from '../features/status/StorageStatus';
import { storageStatusView, type StorageIssue } from '../features/status/storage-status';
import type { OfflineController } from '../offline/register';
import { formatRupiah } from '../ui/format';
import { BrandMark, DatabaseIcon, FileTextIcon, HomeIcon, PlusCircleIcon } from '../ui/icons';
import type { Basis } from './application';
import { nowIso } from './boundary';
import type { DistributionMode } from './mode';
import { useBook, type BookActions } from './useBook';
import { ROUTES, routeHref, useRoute, type Route } from './useRoute';

const ROUTE_ICON: Record<Route, () => ReactNode> = {
  ringkasan: () => <HomeIcon />,
  catat: () => <PlusCircleIcon />,
  laporan: () => <FileTextIcon />,
  data: () => <DatabaseIcon />,
};

const MODE_LABEL: Record<DistributionMode, string> = {
  portable: 'Mode portable',
  pwa: 'Mode aplikasi web',
};

/** DESIGN_SPEC §6: shown when the URL protocol does not fit the build's mode. */
const MISMATCH_COPY: Record<DistributionMode, string> = {
  portable: 'File offline ini dibuka dari situs. Data tetap hanya di sesi ini dan tidak disimpan di browser.',
  pwa: 'Versi aplikasi web ini perlu dibuka dari situsnya. Untuk tanpa internet, pakai file offline.',
};

interface AppProps {
  /** Mode fixed by the build constant `__DISTRIBUTION__`; never derived from the protocol. */
  mode: DistributionMode;
  /** From resolveMode: the protocol does not fit `mode`. Only adds a warning. */
  mismatch: boolean;
  /** Storage chosen by the build constant (src/storage/select.ts); only the facade uses it. */
  repository: Promise<Repository>;
  /** PWA build only (src/offline/register.ts); null in the portable build and the dev server. */
  offline: OfflineController | null;
}

function MismatchBanner({ mode, mismatch }: { mode: DistributionMode; mismatch: boolean }) {
  return mismatch ? <p className="banner banner-warning" role="status">{MISMATCH_COPY[mode]}</p> : null;
}

/** Shown after a restore replaced the book (the restore page itself may have unmounted). */
function RestoreNotice({ notice, onDismiss }: { notice: string | null; onDismiss: () => void }) {
  return (
    <div role="status" className="status-region">
      {notice === null ? null : (
        <p className="banner banner-success">
          {notice}{' '}
          <button type="button" className="link-button" onClick={onDismiss}>Tutup pesan</button>
        </p>
      )}
    </div>
  );
}

/** Backup status of one book (T09): persisted per bookId; `touched` = changed here since loading. */
interface BackupMemory { bookId: Id | null; session: BackupSession; touched: boolean; persistFailed: boolean; loadFailed: boolean }

const NO_MEMORY: BackupMemory = { bookId: null, session: EMPTY_BACKUP_SESSION, touched: false, persistFailed: false, loadFailed: false };

/**
 * Loads the persisted backup status of the open book and saves every change.
 * A failed save keeps the status for this page and is disclosed; it never touches the ledger.
 */
function useBackupSession(bookId: Id | null, actions: BookActions) {
  const [memory, setMemory] = useState<BackupMemory>(NO_MEMORY);
  const session = memory.bookId === bookId ? memory.session : EMPTY_BACKUP_SESSION;
  const latest = useRef(session);
  useEffect(() => { latest.current = session; });
  const { query } = actions;

  useEffect(() => {
    if (bookId === null) return;
    let active = true;
    void query((app) => app.loadBackupSession(bookId)).then((loaded) => {
      if (!active) return;
      setMemory((previous) => (previous.bookId === bookId && previous.touched ? previous : {
        bookId, session: loaded.ok ? loaded.value : EMPTY_BACKUP_SESSION, touched: false, persistFailed: false, loadFailed: !loaded.ok,
      }));
    });
    return () => { active = false; };
  }, [bookId, query]);

  const store = useCallback((target: Id, next: BackupSession) => {
    setMemory({ bookId: target, session: next, touched: true, persistFailed: false, loadFailed: false });
    void query((app) => app.saveBackupSession(target, next)).then((saved) => {
      if (!saved.ok) setMemory((previous) => (previous.bookId === target ? { ...previous, persistFailed: true } : previous));
    });
  }, [query]);

  const update = useCallback((change: (current: BackupSession) => BackupSession) => {
    if (bookId !== null) store(bookId, change(latest.current));
  }, [bookId, store]);

  const own = memory.bookId === bookId;
  return { session, persistFailed: own && memory.persistFailed, loadFailed: own && memory.loadFailed, update, store };
}

interface WorkspaceProps {
  mode: DistributionMode; mismatch: boolean; data: Dataset; actions: BookActions; offline: OfflineController | null;
  session: BackupSession; onSession: (update: (session: BackupSession) => BackupSession) => void;
  persistFailed: boolean; loadFailed: boolean; issue: StorageIssue | null; pageDirty: boolean;
  notice: string | null; onDismissNotice: () => void; onRestored: (restored: Dataset, source?: RestoreSource) => void;
  onReset: (basis: Basis) => Promise<Result<null>>;
}

function Workspace(props: WorkspaceProps) {
  const { mode, mismatch, data, actions, offline, session, onSession, persistFailed, loadFailed, issue, pageDirty, notice, onDismissNotice, onRestored, onReset } = props;
  const [route, navigate] = useRoute();
  useEffect(() => { window.scrollTo(0, 0); }, [route]);
  // The entry draft belongs to one book: after a restore of another book it is not offered.
  const [draft, setDraft] = useState<{ bookId: string; state: EntryState } | null>(null);
  const entry = draft?.bookId === data.book.id ? draft.state : null;
  useDirtySource(entry !== null && entryDraftDirty(entry.draft));
  const setEntry = (state: EntryState) => { setDraft({ bookId: data.book.id, state }); };
  const { run, reload, query } = actions;
  const snapshotActions = useMemo<SnapshotActions>(() => ({
    list: () => query((app) => app.listSnapshots()),
    read: (id) => query((app) => app.readSnapshot(id)),
    restore: (id, basis) => run((app) => app.restoreSnapshot(id, basis)),
  }), [query, run]);
  const portable = mode === 'portable';
  const status = storageStatusView({ mode, data, session, now: nowIso(), issue, persistFailed, loadFailed });
  const record = (kind: EntryChoice) => {
    setEntry(entry === null ? newEntryState(data, kind) : { ...entry, draft: withKind(entry.draft, data, kind) });
    navigate('catat');
  };
  const pages: Record<Route, () => ReactNode> = {
    ringkasan: () => (
      // Keyed by book: a restored other book starts from the first rows with no filters.
      <LedgerPage key={data.book.id} data={data} onRecord={record} onReload={reload}
        onCorrect={(input, basis) => run((app) => app.correct(input, basis))}
        onAdjust={(input, basis) => run((app) => app.adjustOpening(input, basis))} />
    ),
    catat: () => (
      <EntryForm data={data} state={entry ?? newEntryState(data, 'income')} onState={setEntry} onReload={reload}
        onPost={(input, basis) => run((app) => app.post(input, basis))} />
    ),
    // Keyed by book: a restored other book starts a fresh report page (proposal, filters, delimiter, messages).
    laporan: () => <ReportsPage key={data.book.id} data={data} />,
    data: () => (
      <div className="data-hub">
        <div className="data-column">
          <BackupPage data={data} session={session} onSession={onSession} />
          <RestorePage data={data} portable={portable} onRestored={onRestored} onReload={reload}
            onRestore={(text, basis, stamp, digest) => run((app) => app.restoreBackup(text, basis, stamp, digest))} />
          <SnapshotsPage data={data} portable={portable} actions={snapshotActions} onRestored={onRestored} onReload={reload} />
          {/* Keyed by book: a restored other book starts a fresh import (file, mapping, preview). */}
          <ImportPage key={data.book.id} data={data} portable={portable} onReload={reload}
            onImport={(preview, basis, confirmation) => run((app) => app.importCsv(preview, basis, confirmation))} />
          <ResetBook key={data.book.id} data={data} session={session} portable={portable} onReset={onReset} />
        </div>
        <div className="data-column">
          <Masters data={data}
            onAdd={(input, basis) => run((app) => app.addMaster(input, basis))}
            onArchive={(input, basis) => run((app) => app.archiveMaster(input, basis))}
            onOpening={(input, basis) => run((app) => app.postOpening(input, basis))} />
        </div>
      </div>
    ),
  };

  return (
    <div className={`layout ${route === 'ringkasan' ? 'layout-home' : 'layout-subpage'}`}>
      <header className="book-header">
        <div className="book-header-top">
          <div className="book-brand-row">
            <BrandMark />
            <p className="brand"><span className="book-brand-app">Masjid Lokal · </span>{MODE_LABEL[mode]}</p>
          </div>
          <p className="book-version-pill">Versi buku {data.revision}</p>
        </div>
        <div className="book-header-main">
          <h1>{data.book.name}</h1>
          <p className="balance">
            <span className="balance-label">Saldo semua catatan</span>
            <span className="balance-value" data-testid="total-balance">{formatRupiah(balances(data).total)}</span>
          </p>
        </div>
      </header>
      <div className="layout-banners">
        <MismatchBanner mode={mode} mismatch={mismatch} />
        <StorageStatus view={status} onReload={() => { void reload(); }}
          onDiscard={() => { onSession((current) => discardChanges(current, identityOf(data))); }} />
        {offline === null ? null : <OfflineStatus offline={offline} dirty={pageDirty} />}
        <RestoreNotice notice={notice} onDismiss={onDismissNotice} />
      </div>
      <nav className="nav" aria-label="Menu utama">
        <div className="nav-inner">
          <div className="nav-brand" aria-hidden="true">
            <BrandMark />
            <div>
              <p className="nav-brand-name">Masjid Lokal</p>
              <p className="nav-brand-mode">Buku kas lokal</p>
            </div>
          </div>
          <ul>
            {ROUTES.map((item) => (
              <li key={item.route}>
                <a href={routeHref(item.route)} aria-current={item.route === route ? 'page' : undefined}>
                  {ROUTE_ICON[item.route]()}
                  <span>{item.label}</span>
                </a>
              </li>
            ))}
          </ul>
        </div>
      </nav>
      <main className="content">{pages[route]()}</main>
    </div>
  );
}

export function App(props: AppProps) {
  const registry = useDirtyRegistry();
  return (
    <DirtyContext.Provider value={registry.report}>
      <AppBody {...props} editorDirty={registry.editorDirty} />
    </DirtyContext.Provider>
  );
}

function AppBody({ mode, mismatch, repository, offline, editorDirty }: AppProps & { editorDirty: boolean }) {
  const [book, actions, issue] = useBook(repository);
  const [notice, setNotice] = useState<string | null>(null);
  const portable = mode === 'portable';
  const data = book.phase === 'ready' ? book.data : null;
  const backup = useBackupSession(data?.book.id ?? null, actions);
  const { store } = backup;
  // TECH_SPEC §5: editorDirty (any form or preview) OR the portable session still needing a file save.
  const needsFileSave = portable && data !== null && portableDirty(data, backup.session);
  const pageDirty = shouldGuardUnload({ editorDirty, needsFileSave });
  useBeforeUnload(pageDirty);
  // TECH_SPEC §5: a restore or book switch invalidates every earlier download/verification status.
  const onRestored = useCallback((restored: Dataset, source: RestoreSource = 'backup') => {
    store(restored.book.id, invalidated());
    setNotice(restoredNotice(restored, portable, source));
  }, [portable, store]);
  const onDismissNotice = useCallback(() => { setNotice(null); }, []);
  const onReset = useCallback(async (basis: Basis) => {
    const result = await actions.replaceBook((app) => app.resetBook(basis));
    if (result.ok) {
      store(basis.bookId, invalidated());
      setNotice(null);
    }
    return result.ok ? { ok: true as const, value: null } : result;
  }, [actions, store]);

  if (data !== null) {
    return (
      <Workspace mode={mode} mismatch={mismatch} data={data} actions={actions} offline={offline}
        session={backup.session} onSession={backup.update} persistFailed={backup.persistFailed} loadFailed={backup.loadFailed} issue={issue} pageDirty={pageDirty}
        notice={notice} onDismissNotice={onDismissNotice} onRestored={onRestored} onReset={onReset} />
    );
  }
  return (
    <div className="shell-frame">
      <aside className="shell-aside">
        <header className="shell-aside-brand">
          <BrandMark />
          <div>
            <h1>Masjid Lokal</h1>
            <p className="mode-label">{MODE_LABEL[mode]}</p>
          </div>
        </header>
        <p className="shell-aside-lead">
          Buku kas masjid dan musala yang bekerja langsung di perangkat pengurus. Catat pemasukan, pengeluaran, pindah dana, hingga Laporan Jumat siap cetak.
        </p>
        <ul className="shell-pillars">
          <li>Tanpa login dan akun</li>
          <li>Data tetap di perangkat ini</li>
          <li>Cadangan file JSON terbuka</li>
        </ul>
      </aside>
      <main className="shell">
        <MismatchBanner mode={mode} mismatch={mismatch} />
        {portable ? <p className="banner banner-warning" data-testid="portable-banner">Perubahan ada di sesi ini. Simpan cadangan sebelum menutup.</p> : null}
        {offline === null ? null : <OfflineStatus offline={offline} dirty={pageDirty} />}
        {book.phase === 'loading' ? <p className="muted" role="status">Menyiapkan buku…</p> : null}
        {book.phase === 'failed' ? <RecoveryScreen error={book.error} actions={actions} onRecovered={onRestored} /> : null}
        {book.phase === 'empty' ? <BookSetup portable={portable} onCreate={actions.createBook} /> : null}
        {book.phase === 'empty' ? (
          <RestorePage data={null} portable={portable} onRestored={onRestored} onReload={actions.reload}
            onRestore={(text, basis, stamp, digest) => actions.run((app) => app.restoreBackup(text, basis, stamp, digest))} />
        ) : null}
      </main>
    </div>
  );
}
