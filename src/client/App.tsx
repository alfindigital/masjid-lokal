import { useCallback, useEffect, useState, type ReactNode } from 'react';
import type {
  MasjidDto,
  MasjidMembershipSummaryDto,
  MeDto,
  PublicSummaryDto,
} from '../shared/contracts';
import { canPerform } from '../shared/rbac';
import { apiClient, type LedgerResponseDto } from './api/client';
import {
  clearMasjidReadCache,
  getLastMasjidId,
  readReadCache,
  setLastMasjidId,
  writeReadCache,
} from './api/read-cache';
import { AcceptInvitePage } from './features/auth/AcceptInvitePage';
import { AuthPage } from './features/auth/AuthPage';
import { CreateMasjidPage } from './features/onboarding/CreateMasjidPage';
import { StatusBanner } from './ui/StatusBanner';
import { formatDate, formatRoleLabel, formatRupiah, formatTimeZoneLabel } from './ui/format';
import {
  ArrowDownLeftIcon,
  ArrowLeftRightIcon,
  ArrowUpRightIcon,
  BrandMark,
  BuildingIcon,
  FileTextIcon,
  HomeIcon,
  LayersIcon,
  PlusCircleIcon,
  WalletIcon,
} from './ui/icons';

import { parseAppLocation, type AppLocation, type AppTab } from './routing';

export { parseAppLocation, type AppLocation, type AppTab };

function selectPreferredMasjidId(
  memberships: readonly MasjidMembershipSummaryDto[],
  preferredId: string | null,
): string | null {
  const active = memberships.filter((item) => item.status === 'active');
  if (active.length === 0) return null;
  if (preferredId !== null && active.some((item) => item.masjidId === preferredId)) {
    return preferredId;
  }
  return active[0]?.masjidId ?? null;
}

type PublicLoadResult =
  | { slug: string; status: 'ready'; summary: PublicSummaryDto; fromCache: boolean }
  | { slug: string; status: 'error'; errorMessage: string };

interface PublicRoutePlaceholderProps {
  slug: string;
  onGoHome: () => void;
}

function PublicRoutePlaceholder({ slug, onGoHome }: PublicRoutePlaceholderProps) {
  const [result, setResult] = useState<PublicLoadResult | null>(null);
  const [reloadCount, setReloadCount] = useState(0);

  useEffect(() => {
    let active = true;
    void apiClient.getPublicSummary(slug).then((res) => {
      if (!active) return;
      if (res.ok) {
        writeReadCache(`public:${slug}`, res.data);
        setResult({ slug, status: 'ready', summary: res.data, fromCache: false });
        return;
      }

      if (res.error.code === 'NETWORK_ERROR') {
        const cached = readReadCache<PublicSummaryDto>(`public:${slug}`);
        if (cached !== null) {
          setResult({ slug, status: 'ready', summary: cached.data, fromCache: true });
          return;
        }
      }

      setResult({
        slug,
        status: 'error',
        errorMessage:
          res.error.code === 'NOT_FOUND'
            ? 'Halaman publik masjid tidak ditemukan atau belum diaktifkan.'
            : res.error.message,
      });
    });
    return () => {
      active = false;
    };
  }, [slug, reloadCount]);

  const activeResult = result?.slug === slug ? result : null;
  const summary = activeResult?.status === 'ready' ? activeResult.summary : null;

  return (
    <main className="public-shell">
      <header className="public-head">
        <div className="public-head-brand">
          <BrandMark />
          <div>
            <h1>{summary?.masjid.name ?? 'Transparansi Masjid'}</h1>
            {summary !== null && summary.masjid.city.length > 0 ? (
              <p className="muted">{summary.masjid.city}</p>
            ) : null}
          </div>
        </div>
        <button type="button" className="button-secondary button-compact" onClick={onGoHome}>
          Masuk pengurus
        </button>
      </header>

      {activeResult?.status === 'ready' && activeResult.fromCache ? (
        <StatusBanner
          tone="warning"
          message="Menampilkan ringkasan publik tersimpan terakhir karena sinyal sedang terputus."
        />
      ) : null}

      {activeResult === null ? (
        <section className="panel" aria-live="polite">
          <p className="muted">Memuat informasi publik masjid...</p>
        </section>
      ) : null}

      {activeResult?.status === 'error' ? (
        <section className="panel">
          <p className="banner banner-danger">{activeResult.errorMessage}</p>
          <div className="actions">
            <button
              type="button"
              className="button-primary"
              onClick={() => {
                setResult(null);
                setReloadCount((c) => c + 1);
              }}
            >
              Coba lagi
            </button>
            <button type="button" className="button-secondary" onClick={onGoHome}>
              Kembali ke beranda
            </button>
          </div>
        </section>
      ) : null}

      {activeResult?.status === 'ready' ? (
        <div className="data-stack">
          {activeResult.summary.masjid.address.length > 0 ? (
            <section className="panel">
              <h2>Alamat Masjid</h2>
              <p className="muted">{activeResult.summary.masjid.address}</p>
            </section>
          ) : null}

          {activeResult.summary.cash === null ? (
            <section className="panel">
              <h2>Ringkasan Kas</h2>
              <p className="muted">Masjid tidak menampilkan ringkasan kas pada halaman publik.</p>
            </section>
          ) : (
            <section className="panel">
              <h2>Ringkasan Kas Jumat</h2>
              <p className="muted">
                Periode {formatDate(activeResult.summary.cash.period.from)} -{' '}
                {formatDate(activeResult.summary.cash.period.to)}
              </p>
              <p className="balance-value">
                {formatRupiah(activeResult.summary.cash.summary.closingBalance)}
              </p>
              <div className="summary-stats">
                <div className="stat-card">
                  <span className="stat-label">Uang masuk</span>
                  <span className="stat-value stat-income">
                    {formatRupiah(activeResult.summary.cash.summary.income)}
                  </span>
                </div>
                <div className="stat-card">
                  <span className="stat-label">Uang keluar</span>
                  <span className="stat-value stat-expense">
                    {formatRupiah(activeResult.summary.cash.summary.expense)}
                  </span>
                </div>
              </div>
            </section>
          )}

          {activeResult.summary.targets.length > 0 ? (
            <section className="panel">
              <h2>Target Dana Aktif</h2>
              <p className="muted">
                {activeResult.summary.targets.length} program dana dipublikasikan.
              </p>
            </section>
          ) : null}
        </div>
      ) : null}
    </main>
  );
}

type LedgerLoadResult =
  | {
      masjidId: string;
      status: 'ready';
      data: LedgerResponseDto;
      fromCache: boolean;
      errorMessage: string | null;
    }
  | {
      masjidId: string;
      status: 'error';
      data: null;
      fromCache: false;
      errorMessage: string;
    };

export function App() {
  const [locationState, setLocationState] = useState<AppLocation>(() =>
    parseAppLocation(window.location.pathname),
  );
  const [authState, setAuthState] = useState<'idle' | 'guest' | 'authenticated' | 'offline'>(
    'idle',
  );
  const [authError, setAuthError] = useState<string | null>(null);
  const [sessionReloadCount, setSessionReloadCount] = useState(0);
  const [me, setMe] = useState<MeDto | null>(null);
  const [activeMasjidId, setActiveMasjidId] = useState<string | null>(() => getLastMasjidId());
  const [creatingMasjid, setCreatingMasjid] = useState(false);
  const [activeTab, setActiveTab] = useState<AppTab>('ringkasan');
  const [ledgerResult, setLedgerResult] = useState<LedgerLoadResult | null>(null);
  const [ledgerReloadCount, setLedgerReloadCount] = useState(0);

  useEffect(() => {
    const handlePopState = () => {
      setLocationState(parseAppLocation(window.location.pathname));
    };
    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
    };
  }, []);

  const navigatePath = useCallback((path: string) => {
    if (window.location.pathname !== path) {
      window.history.pushState(null, '', path);
    }
    setLocationState(parseAppLocation(path));
    window.scrollTo(0, 0);
  }, []);

  useEffect(() => {
    if (locationState.kind === 'public' || authState !== 'idle') {
      return undefined;
    }
    let active = true;
    void apiClient.getMe().then((res) => {
      if (!active) return;
      if (!res.ok) {
        if (res.error.code === 'UNAUTHORIZED') {
          setMe(null);
          setAuthState('guest');
          return;
        }
        setAuthError(res.error.message);
        setAuthState('offline');
        return;
      }

      const nextMe = res.data;
      setMe(nextMe);
      const selected = selectPreferredMasjidId(nextMe.memberships, getLastMasjidId());
      setActiveMasjidId(selected);
      setLastMasjidId(selected);
      setAuthState('authenticated');
    });
    return () => {
      active = false;
    };
  }, [locationState.kind, authState, sessionReloadCount]);

  const activeMemberships = me?.memberships.filter((item) => item.status === 'active') ?? [];
  const activeMembership =
    activeMemberships.find((item) => item.masjidId === activeMasjidId) ??
    activeMemberships[0] ??
    null;

  useEffect(() => {
    if (
      locationState.kind !== 'app' ||
      authState !== 'authenticated' ||
      creatingMasjid ||
      activeMembership === null
    ) {
      return undefined;
    }

    const masjidId = activeMembership.masjidId;
    let active = true;
    void apiClient.getLedger(masjidId).then((res) => {
      if (!active) return;
      if (res.ok) {
        writeReadCache(`ledger:${masjidId}`, res.data);
        setLedgerResult({
          masjidId,
          status: 'ready',
          data: res.data,
          fromCache: false,
          errorMessage: null,
        });
        return;
      }

      if (res.error.code === 'NETWORK_ERROR') {
        const cached = readReadCache<LedgerResponseDto>(`ledger:${masjidId}`);
        if (cached !== null) {
          setLedgerResult({
            masjidId,
            status: 'ready',
            data: cached.data,
            fromCache: true,
            errorMessage: 'Sinyal terputus. Menampilkan data kas tersimpan terakhir.',
          });
          return;
        }
      }

      setLedgerResult({
        masjidId,
        status: 'error',
        data: null,
        fromCache: false,
        errorMessage: res.error.message,
      });
    });

    return () => {
      active = false;
    };
  }, [locationState.kind, authState, creatingMasjid, activeMembership, ledgerReloadCount]);

  const handleAuthenticated = useCallback((nextMe: MeDto) => {
    setMe(nextMe);
    const selected = selectPreferredMasjidId(nextMe.memberships, getLastMasjidId());
    setActiveMasjidId(selected);
    setLastMasjidId(selected);
    setCreatingMasjid(false);
    setAuthState('authenticated');
  }, []);

  const handleLogout = useCallback(async () => {
    await apiClient.logout();
    clearMasjidReadCache();
    setMe(null);
    setActiveMasjidId(null);
    setCreatingMasjid(false);
    setActiveTab('ringkasan');
    setLedgerResult(null);
    setAuthState('guest');
  }, []);

  const handleMasjidCreated = useCallback(
    async (masjid: MasjidDto) => {
      setLastMasjidId(masjid.id);
      setActiveMasjidId(masjid.id);
      const refreshed = await apiClient.getMe();
      if (refreshed.ok) {
        setMe(refreshed.data);
      } else {
        setMe((prev) => {
          if (prev === null) return prev;
          const summary: MasjidMembershipSummaryDto = {
            masjidId: masjid.id,
            slug: masjid.slug,
            name: masjid.name,
            city: masjid.city,
            role: 'admin',
            status: 'active',
          };
          const exists = prev.memberships.some((item) => item.masjidId === masjid.id);
          return {
            ...prev,
            memberships: exists
              ? prev.memberships.map((item) => (item.masjidId === masjid.id ? summary : item))
              : [...prev.memberships, summary],
          };
        });
      }
      setCreatingMasjid(false);
      setActiveTab('ringkasan');
      navigatePath('/');
    },
    [navigatePath],
  );

  const handleInviteAccepted = useCallback(
    async (membership: MasjidMembershipSummaryDto) => {
      setLastMasjidId(membership.masjidId);
      setActiveMasjidId(membership.masjidId);
      const refreshed = await apiClient.getMe();
      if (refreshed.ok) {
        setMe(refreshed.data);
      } else {
        setMe((prev) => {
          if (prev === null) return prev;
          const exists = prev.memberships.some((item) => item.masjidId === membership.masjidId);
          return {
            ...prev,
            memberships: exists
              ? prev.memberships.map((item) =>
                  item.masjidId === membership.masjidId ? membership : item,
                )
              : [...prev.memberships, membership],
          };
        });
      }
      setCreatingMasjid(false);
      setActiveTab('ringkasan');
      navigatePath('/');
    },
    [navigatePath],
  );

  if (locationState.kind === 'public') {
    return (
      <PublicRoutePlaceholder
        slug={locationState.slug}
        onGoHome={() => {
          navigatePath('/');
        }}
      />
    );
  }

  if (locationState.kind === 'invite') {
    return (
      <AcceptInvitePage
        token={locationState.token}
        currentUser={me}
        authChecked={authState !== 'idle'}
        onAuthenticated={handleAuthenticated}
        onAccepted={handleInviteAccepted}
        onLogout={handleLogout}
        onGoHome={() => {
          navigatePath('/');
        }}
      />
    );
  }

  if (authState === 'idle') {
    return (
      <main className="shell">
        <header className="shell-head">
          <BrandMark />
          <h1>Masjid Lokal</h1>
          <p className="shell-subtitle" role="status">
            Menyiapkan ruang kerja masjid...
          </p>
        </header>
      </main>
    );
  }

  if (authState === 'offline') {
    return (
      <main className="shell">
        <header className="shell-head">
          <BrandMark />
          <h1>Masjid Lokal</h1>
          <p className="shell-subtitle">Koneksi ke server sedang terganggu.</p>
        </header>
        <section className="panel">
          <StatusBanner
            tone="warning"
            message={authError ?? 'Belum dapat terhubung ke server. Periksa sinyal lalu coba lagi.'}
          />
          <button
            type="button"
            className="button-primary"
            onClick={() => {
              setAuthState('idle');
              setAuthError(null);
              setSessionReloadCount((c) => c + 1);
            }}
          >
            Coba lagi
          </button>
        </section>
      </main>
    );
  }

  if (authState === 'guest' || me === null) {
    return <AuthPage onAuthenticated={handleAuthenticated} />;
  }

  if (activeMemberships.length === 0 || creatingMasjid || activeMembership === null) {
    return (
      <CreateMasjidPage
        userName={me.user.name}
        canCancel={activeMemberships.length > 0}
        onCancel={() => {
          setCreatingMasjid(false);
        }}
        onCreated={handleMasjidCreated}
        onLogout={handleLogout}
      />
    );
  }

  const canWriteLedger = canPerform(activeMembership.role, 'ledger:write');
  const effectiveTab: AppTab = !canWriteLedger && activeTab === 'catat' ? 'ringkasan' : activeTab;

  const navItems: { id: AppTab; label: string; icon: () => ReactNode }[] = [
    { id: 'ringkasan', label: 'Ringkasan', icon: () => <HomeIcon /> },
    ...(canWriteLedger
      ? [{ id: 'catat' as const, label: 'Catat', icon: () => <PlusCircleIcon /> }]
      : []),
    { id: 'laporan', label: 'Laporan', icon: () => <FileTextIcon /> },
    { id: 'masjid', label: 'Masjid', icon: () => <BuildingIcon /> },
  ];

  const activeLedgerState =
    ledgerResult?.masjidId === activeMembership.masjidId ? ledgerResult : null;
  const ledger = activeLedgerState?.status === 'ready' ? activeLedgerState.data : null;
  const totalBalanceText = ledger !== null ? formatRupiah(ledger.balances.total) : 'Memuat...';

  function switchTab(nextTab: AppTab) {
    setActiveTab(nextTab);
    window.scrollTo(0, 0);
  }

  function handleSelectMasjid(nextId: string) {
    setActiveMasjidId(nextId);
    setLastMasjidId(nextId);
    setActiveTab('ringkasan');
  }

  return (
    <div className={`layout ${effectiveTab === 'ringkasan' ? 'layout-home' : 'layout-subpage'}`}>
      <header className="book-header">
        <div className="book-header-top">
          <div className="book-brand-row">
            <BrandMark />
            <p className="brand">Masjid Lokal - {me.user.name}</p>
          </div>
          <div className="header-user-actions">
            <span className="role-pill">{formatRoleLabel(activeMembership.role)}</span>
            <button
              type="button"
              className="button-secondary button-compact"
              onClick={() => {
                void handleLogout();
              }}
            >
              Keluar
            </button>
          </div>
        </div>

        <div className="masjid-switcher">
          <label htmlFor="active-masjid-select" className="sr-only">
            Pilih masjid aktif
          </label>
          <select
            id="active-masjid-select"
            aria-label="Pilih masjid aktif"
            value={activeMembership.masjidId}
            onChange={(event) => {
              handleSelectMasjid(event.currentTarget.value);
            }}
          >
            {activeMemberships.map((item) => (
              <option key={item.masjidId} value={item.masjidId}>
                {item.city.length > 0 ? `${item.name} (${item.city})` : item.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="button-secondary button-compact"
            onClick={() => {
              setCreatingMasjid(true);
            }}
          >
            + Buat masjid baru
          </button>
        </div>

        <div className="book-header-main">
          <div>
            <h1>{activeMembership.name}</h1>
            {effectiveTab === 'ringkasan' && activeMembership.city.length > 0 ? (
              <p className="masjid-meta-line">{activeMembership.city}</p>
            ) : null}
          </div>
          <p className="balance">
            <span className="balance-label">Saldo kas</span>
            <span className="balance-value" data-testid="total-balance">
              {totalBalanceText}
            </span>
          </p>
        </div>
      </header>

      <div className="layout-banners">
        {activeLedgerState?.status === 'ready' && activeLedgerState.fromCache ? (
          <StatusBanner tone="warning" message={activeLedgerState.errorMessage} />
        ) : null}
        {activeLedgerState?.status === 'error' ? (
          <div className="panel">
            <StatusBanner tone="danger" message={activeLedgerState.errorMessage} />
            <button
              type="button"
              className="button-secondary"
              onClick={() => {
                setLedgerResult(null);
                setLedgerReloadCount((c) => c + 1);
              }}
            >
              Muat ulang kas
            </button>
          </div>
        ) : null}
      </div>

      <main className="content">
        {effectiveTab === 'ringkasan' ? (
          <div className="home-section">
            <div className="summary-stats">
              <div className="stat-card">
                <span className="stat-label">Uang masuk</span>
                <span className="stat-value stat-income">
                  {ledger !== null ? formatRupiah(ledger.summary.income) : '-'}
                </span>
              </div>
              <div className="stat-card">
                <span className="stat-label">Uang keluar</span>
                <span className="stat-value stat-expense">
                  {ledger !== null ? formatRupiah(ledger.summary.expense) : '-'}
                </span>
              </div>
            </div>

            {ledger !== null ? (
              <section className="balance-card" aria-label="Saldo per akun dan dana">
                <div className="balance-group">
                  <div className="balance-group-title">
                    <WalletIcon />
                    <span>Akun</span>
                  </div>
                  <ul>
                    {ledger.accounts
                      .filter((account) => !account.archived)
                      .map((account) => (
                        <li key={account.id} className="balance-item">
                          <span className="balance-item-name">{account.name}</span>
                          <span className="balance-item-amount">
                            {formatRupiah(ledger.balances.byAccount[account.id] ?? 0)}
                          </span>
                        </li>
                      ))}
                  </ul>
                </div>

                <div className="balance-group">
                  <div className="balance-group-title">
                    <LayersIcon />
                    <span>Dana</span>
                  </div>
                  <ul>
                    {ledger.funds
                      .filter((fund) => !fund.archived)
                      .map((fund) => (
                        <li key={fund.id} className="balance-item">
                          <span className="balance-item-name">{fund.name}</span>
                          <span className="balance-item-amount">
                            {formatRupiah(ledger.balances.byFund[fund.id] ?? 0)}
                          </span>
                        </li>
                      ))}
                  </ul>
                </div>
              </section>
            ) : null}

            <section className="panel" aria-label="Slot ringkasan kas">
              <h2>Ringkasan Kas</h2>
              <p className="muted">
                {ledger === null
                  ? 'Memuat catatan kas masjid...'
                  : `${String(ledger.totalEntries)} catatan kas tersimpan pada masjid ini.`}
              </p>
            </section>

            {canWriteLedger ? (
              <div className="bottom-dock" aria-label="Aksi cepat catat kas">
                <div className="quick-actions">
                  <button
                    type="button"
                    className="quick-btn quick-income"
                    onClick={() => {
                      switchTab('catat');
                    }}
                  >
                    <ArrowDownLeftIcon />
                    <span>Masuk</span>
                  </button>
                  <button
                    type="button"
                    className="quick-btn quick-expense"
                    onClick={() => {
                      switchTab('catat');
                    }}
                  >
                    <ArrowUpRightIcon />
                    <span>Keluar</span>
                  </button>
                  <button
                    type="button"
                    className="quick-btn quick-transfer"
                    onClick={() => {
                      switchTab('catat');
                    }}
                  >
                    <ArrowLeftRightIcon />
                    <span>Pindah</span>
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        ) : null}

        {effectiveTab === 'catat' && canWriteLedger ? (
          <section className="panel" aria-label="Slot catat transaksi">
            <h2>Catat Transaksi Kas</h2>
            <p className="muted">
              Masjid aktif: {activeMembership.name}. Ruang pencatatan cepat Rupiah siap terpasang di
              tahap berikutnya.
            </p>
            <button
              type="button"
              className="button-secondary"
              onClick={() => {
                switchTab('ringkasan');
              }}
            >
              Kembali ke Ringkasan
            </button>
          </section>
        ) : null}

        {effectiveTab === 'laporan' ? (
          <section className="panel" aria-label="Slot laporan kas">
            <h2>Laporan Kas Masjid</h2>
            <p className="muted">
              Mode Pekan Jumat, Per Kategori, Bulanan, dan Poster WA siap terpasang di tahap
              berikutnya.
            </p>
          </section>
        ) : null}

        {effectiveTab === 'masjid' ? (
          <div className="data-stack">
            <section className="panel" aria-label="Informasi masjid aktif">
              <h2>Profil Masjid Aktif</h2>
              <ul className="hub-list">
                <li className="hub-row">
                  <div className="hub-row-main">
                    <span className="hub-row-title">{activeMembership.name}</span>
                    <span className="hub-row-sub">
                      {activeMembership.city.length > 0 ? activeMembership.city : 'Kota belum diisi'}
                      {ledger !== null ? ` - ${formatTimeZoneLabel(ledger.masjid.timeZone)}` : ''}
                    </span>
                  </div>
                  <span className="role-pill">{formatRoleLabel(activeMembership.role)}</span>
                </li>
                <li className="hub-row">
                  <div className="hub-row-main">
                    <span className="hub-row-title">Halaman Publik Jamaah</span>
                    <span className="hub-row-sub">/m/{activeMembership.slug}</span>
                  </div>
                  <button
                    type="button"
                    className="button-secondary button-compact"
                    onClick={() => {
                      navigatePath(`/m/${encodeURIComponent(activeMembership.slug)}`);
                    }}
                  >
                    Lihat halaman publik
                  </button>
                </li>
              </ul>
            </section>

            <section className="panel" aria-label="Kelola masjid dan akun">
              <h2>Akun & Pengurus</h2>
              <ul className="hub-list">
                <li className="hub-row">
                  <div className="hub-row-main">
                    <span className="hub-row-title">{me.user.name}</span>
                    <span className="hub-row-sub">{me.user.email}</span>
                  </div>
                  <button
                    type="button"
                    className="button-secondary button-compact"
                    onClick={() => {
                      void handleLogout();
                    }}
                  >
                    Keluar
                  </button>
                </li>
                <li className="hub-row">
                  <div className="hub-row-main">
                    <span className="hub-row-title">Tambah masjid baru</span>
                    <span className="hub-row-sub">
                      Kelola lebih dari satu masjid atau musala dari satu akun.
                    </span>
                  </div>
                  <button
                    type="button"
                    className="button-secondary button-compact"
                    onClick={() => {
                      setCreatingMasjid(true);
                    }}
                  >
                    + Buat masjid baru
                  </button>
                </li>
              </ul>
            </section>
          </div>
        ) : null}
      </main>

      <nav className={canWriteLedger ? 'nav' : 'nav nav-3'} aria-label="Navigasi utama">
        <ul>
          {navItems.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                className="nav-tab"
                aria-current={item.id === effectiveTab ? 'page' : undefined}
                onClick={() => {
                  switchTab(item.id);
                }}
              >
                {item.icon()}
                <span>{item.label}</span>
              </button>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}

export default App;
