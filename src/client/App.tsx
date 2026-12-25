import { t, english, languageLink } from './ui/i18n';
import { selectCurrency } from './ui/book-money';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { pickUpcomingFridaySchedule } from '../domain/schedule';
import type {
  EntryDto,
  FridayScheduleDto,
  MasjidDto,
  MasjidMembershipSummaryDto,
  MeDto,
} from '../shared/contracts';
import { canPerform } from '../shared/rbac';
import { apiClient, type LedgerResponseDto } from './api/client';
import {
  clearMasjidReadCache,
  getLastMasjidId,
  readThemePreference,
  setLastMasjidId,
  writeThemePreference,
  type ThemePreference,
} from './api/read-cache';
import { AcceptInvitePage } from './features/auth/AcceptInvitePage';
import { AuthPage } from './features/auth/AuthPage';
import { QuickEntryPage, type QuickEntryKind } from './features/ledger/QuickEntryPage';
import { SummaryPage } from './features/ledger/SummaryPage';
import { MasjidHubPage } from './features/masjid/MasjidHubPage';
import { CreateMasjidPage } from './features/onboarding/CreateMasjidPage';
import { PublicMasjidPage } from './features/public/PublicMasjidPage';
import { ReceiptModal } from './features/reports/ReceiptModal';
import { ReportsPage } from './features/reports/ReportsPage';
import { TvDisplayPage } from './features/tv/TvDisplayPage';
import { StatusBanner } from './ui/StatusBanner';
import { formatRoleLabel, formatRupiah, todayIn } from './ui/format';
import {
  BrandMark,
  BuildingIcon,
  FileTextIcon,
  HomeIcon,
  MoonIcon,
  PlusCircleIcon,
  SunIcon,
} from './ui/icons';
import {
  applyThemePreference,
  readSystemPrefersDark,
  resolveThemePreference,
} from './ui/theme';

import { parseAppLocation, type AppLocation, type AppTab } from './routing';
import {
  loadMasjidWorkspace,
  resolveFreshReloadLedger,
  type LedgerLoadResult,
  type TargetsLoadResult,
} from './workspace';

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
  const [quickKind, setQuickKind] = useState<QuickEntryKind>('income');
  const [ledgerFlash, setLedgerFlash] = useState<string | null>(null);
  const [receiptEntry, setReceiptEntry] = useState<EntryDto | null>(null);
  const [ledgerResult, setLedgerResult] = useState<LedgerLoadResult | null>(null);
  const [targetsResult, setTargetsResult] = useState<TargetsLoadResult | null>(null);
  const [ledgerReloadCount, setLedgerReloadCount] = useState(0);
  const [schedulesReloadCount, setSchedulesReloadCount] = useState(0);
  const [fridaySchedulesState, setFridaySchedulesState] = useState<{
    masjidId: string;
    items: FridayScheduleDto[];
  } | null>(null);
  const [themePreference, setThemePreference] = useState<ThemePreference>(() =>
    readThemePreference(),
  );
  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(() =>
    readSystemPrefersDark(),
  );
  const resolvedTheme = resolveThemePreference(themePreference, systemPrefersDark);
  const activeMasjidRef = useRef<string | null>(null);

  useEffect(() => {
    return applyThemePreference(themePreference, (nextResolved) => {
      setSystemPrefersDark(nextResolved === 'dark');
    });
  }, [themePreference]);

  const handleThemePreferenceChange = useCallback((next: ThemePreference) => {
    setThemePreference(next);
    writeThemePreference(next);
  }, []);

  const handleQuickThemeToggle = useCallback(() => {
    const next: ThemePreference = resolvedTheme === 'dark' ? 'light' : 'dark';
    setThemePreference(next);
    writeThemePreference(next);
  }, [resolvedTheme]);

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
      window.history.pushState(null, '', english ? path + '?lang=en' : path);
    }
    setLocationState(parseAppLocation(path));
    window.scrollTo(0, 0);
  }, []);

  useEffect(() => {
    if (locationState.kind === 'public' || locationState.kind === 'tv' || authState !== 'idle') {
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
  selectCurrency(activeMembership?.currency);
  const resolvedMasjidId = activeMembership?.masjidId ?? null;

  useEffect(() => {
    activeMasjidRef.current = resolvedMasjidId;
  }, [resolvedMasjidId]);

  useEffect(() => {
    if (
      locationState.kind !== 'app' ||
      authState !== 'authenticated' ||
      creatingMasjid ||
      resolvedMasjidId === null
    ) {
      return undefined;
    }

    const masjidId = resolvedMasjidId;
    let active = true;
    void loadMasjidWorkspace(masjidId).then(({ ledgerState, targetsState }) => {
      if (!active) return;
      setLedgerResult(ledgerState);
      setTargetsResult(targetsState);
    });

    return () => {
      active = false;
    };
  }, [locationState.kind, authState, creatingMasjid, resolvedMasjidId, ledgerReloadCount]);

  useEffect(() => {
    if (
      locationState.kind !== 'app' ||
      authState !== 'authenticated' ||
      creatingMasjid ||
      resolvedMasjidId === null
    ) {
      return undefined;
    }

    const masjidId = resolvedMasjidId;
    let active = true;
    void apiClient.listFridaySchedules(masjidId).then((res) => {
      if (!active) return;
      if (res.ok) {
        setFridaySchedulesState({ masjidId, items: res.data });
      } else {
        setFridaySchedulesState((prev) =>
          prev?.masjidId === masjidId ? prev : { masjidId, items: [] },
        );
      }
    });

    return () => {
      active = false;
    };
  }, [locationState.kind, authState, creatingMasjid, resolvedMasjidId, schedulesReloadCount]);

  const reloadActiveWorkspace = useCallback(async (): Promise<LedgerResponseDto | null> => {
    const masjidId = activeMasjidRef.current;
    if (masjidId === null) return null;
    const { ledgerState, targetsState } = await loadMasjidWorkspace(masjidId, {
      allowCacheFallback: false,
    });
    if (activeMasjidRef.current !== masjidId) return null;
    if (targetsState.fromServer) {
      setTargetsResult(targetsState);
    }
    const freshLedger = resolveFreshReloadLedger(ledgerState);
    if (freshLedger === null) {
      return null;
    }
    setLedgerResult(ledgerState);
    const freshMasjid = freshLedger.masjid;
    setMe((prev) => {
      if (prev === null) return prev;
      const freshRole = freshLedger.role;
      const needsUpdate = prev.memberships.some(
        (item) =>
          item.masjidId === freshMasjid.id &&
          (item.name !== freshMasjid.name ||
            item.slug !== freshMasjid.slug ||
            item.city !== freshMasjid.city ||
            item.role !== freshRole),
      );
      if (!needsUpdate) return prev;
      return {
        ...prev,
        memberships: prev.memberships.map((item) =>
          item.masjidId === freshMasjid.id
            ? {
                ...item,
                name: freshMasjid.name,
                slug: freshMasjid.slug,
                city: freshMasjid.city,
                role: freshRole,
              }
            : item,
        ),
      };
    });
    return freshLedger;
  }, []);

  const handleSelfMembershipChanged = useCallback(async (notice?: string): Promise<void> => {
    const previousMasjidId = activeMasjidRef.current;
    const res = await apiClient.getMe();
    if (!res.ok) {
      if (res.error.code === 'UNAUTHORIZED') {
        clearMasjidReadCache();
        setMe(null);
        setActiveMasjidId(null);
        setAuthState('guest');
      }
      return;
    }

    const nextMe = res.data;
    setMe(nextMe);
    const active = nextMe.memberships.filter((item) => item.status === 'active');
    const stillActiveOnPrevious =
      previousMasjidId !== null && active.some((item) => item.masjidId === previousMasjidId);
    if (stillActiveOnPrevious) {
      setLedgerReloadCount((c) => c + 1);
      return;
    }

    const nextSelected = selectPreferredMasjidId(nextMe.memberships, null);
    setActiveMasjidId(nextSelected);
    setLastMasjidId(nextSelected);
    setLedgerResult(null);
    setTargetsResult(null);
    setFridaySchedulesState(null);
    setReceiptEntry(null);
    setQuickKind('income');
    setActiveTab('ringkasan');
    if (nextSelected !== null) {
      setLedgerFlash(notice ?? t("Akses Anda pada masjid sebelumnya telah dicabut.", "Your previous mosque access was revoked."));
    }
  }, []);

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
    setQuickKind('income');
    setLedgerFlash(null);
    setReceiptEntry(null);
    setLedgerResult(null);
    setTargetsResult(null);
    setFridaySchedulesState(null);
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
            currency: masjid.currency ?? 'IDR',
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
    return <PublicMasjidPage slug={locationState.slug} />;
  }

  if (locationState.kind === 'tv') {
    return <TvDisplayPage slug={locationState.slug} />;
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

  if (authState === 'idle' && getLastMasjidId() === null) {
    // No previous session in this browser: show the same signed-out screen that was
    // prerendered, so guests see no change while /api/auth/me is checked.
    return <AuthPage onAuthenticated={handleAuthenticated} />;
  }

  if (authState === 'idle') {
    return (
      <main className="shell">
        <header className="shell-head">
          <BrandMark />
          <h1>Masjid Lokal</h1>
          <p className="shell-subtitle" role="status"> {t("Menyiapkan ruang kerja masjid...", "Preparing your workspace...")} </p>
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
          <p className="shell-subtitle">{t("Koneksi ke server sedang terganggu.", "Server connection interrupted.")}</p>
        </header>
        <section className="panel">
          <StatusBanner
            tone="warning"
            message={authError ?? t("Belum dapat terhubung ke server. Periksa sinyal lalu coba lagi.", "Check your connection and retry.")}
          />
          <button
            type="button"
            className="button-primary"
            onClick={() => {
              setAuthState('idle');
              setAuthError(null);
              setSessionReloadCount((c) => c + 1);
            }}
          > {t("Coba lagi", "Retry")} </button>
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
    { id: 'ringkasan', label: t("Ringkasan", "Overview"), icon: () => <HomeIcon /> },
    ...(canWriteLedger
      ? [{ id: 'catat' as const, label: t("Catat", "Record"), icon: () => <PlusCircleIcon /> }]
      : []),
    { id: 'laporan', label: t("Laporan", "Reports"), icon: () => <FileTextIcon /> },
    { id: 'masjid', label: t("Masjid", "Mosque"), icon: () => <BuildingIcon /> },
  ];

  const activeLedgerState =
    ledgerResult?.masjidId === activeMembership.masjidId ? ledgerResult : null;
  const ledger = activeLedgerState?.status === 'ready' ? activeLedgerState.data : null;
  const activeTargets =
    targetsResult?.masjidId === activeMembership.masjidId ? targetsResult.targets : [];
  const activeFridaySchedules =
    fridaySchedulesState?.masjidId === activeMembership.masjidId
      ? fridaySchedulesState.items
      : [];
  const upcomingFriday =
    ledger !== null
      ? pickUpcomingFridaySchedule(activeFridaySchedules, todayIn(ledger.masjid.timeZone))
      : null;
  const totalBalanceText = ledger !== null ? formatRupiah(ledger.balances.total) : t("Memuat...", "Loading...");

  function switchTab(nextTab: AppTab) {
    if (nextTab !== 'ringkasan') {
      setLedgerFlash(null);
    }
    setActiveTab(nextTab);
    window.scrollTo(0, 0);
  }

  function handleSelectMasjid(nextId: string) {
    setActiveMasjidId(nextId);
    setLastMasjidId(nextId);
    setLedgerFlash(null);
    setReceiptEntry(null);
    setQuickKind('income');
    setActiveTab('ringkasan');
  }

  function handleQuickCreate(kind: QuickEntryKind) {
    setQuickKind(kind);
    switchTab('catat');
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
            <a href={languageLink()} hrefLang={english ? "id" : "en"}>{english ? "Indonesia" : "English"}</a>
            <span className="role-pill">{formatRoleLabel(activeMembership.role)}</span>
            <button
              type="button"
              className="button-secondary button-compact theme-toggle-btn"
              aria-pressed={resolvedTheme === 'dark'}
              onClick={handleQuickThemeToggle}
            >
              {resolvedTheme === 'dark' ? <SunIcon /> : <MoonIcon />}
              <span>{t("Mode Gelap", "Dark mode")}</span>
            </button>
            <button
              type="button"
              className="button-secondary button-compact"
              onClick={() => {
                void handleLogout();
              }}
            > {t("Keluar", "Sign out")} </button>
          </div>
        </div>

        <div className="masjid-switcher">
          <label htmlFor="active-masjid-select" className="sr-only"> {t("Pilih masjid aktif", "Select mosque")} </label>
          <select
            id="active-masjid-select"
            aria-label={t("Pilih masjid aktif", "Select mosque")}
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
          > {t("+ Buat masjid baru", "+ Create mosque")} </button>
        </div>

        <div className="book-header-main">
          <div>
            <h1>{ledger?.masjid.name ?? activeMembership.name}</h1>
            {effectiveTab === 'ringkasan' &&
            (ledger?.masjid.city ?? activeMembership.city).length > 0 ? (
              <p className="masjid-meta-line">{ledger?.masjid.city ?? activeMembership.city}</p>
            ) : null}
          </div>
          <p className="balance">
            <span className="balance-label">{t("Saldo kas", "Cash balance")}</span>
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
            > {t("Muat ulang kas", "Refresh ledger")} </button>
          </div>
        ) : null}
      </div>

      <main className="content">
        {effectiveTab === 'ringkasan' ? (
          ledger !== null ? (
            <SummaryPage
              key={ledger.masjid.id}
              ledger={ledger}
              targets={activeTargets}
              upcomingFriday={upcomingFriday}
              canWrite={canWriteLedger}
              flashMessage={ledgerFlash}
              onQuickCreate={handleQuickCreate}
              onReloadLedger={reloadActiveWorkspace}
              onOpenReceipt={(entry) => {
                setReceiptEntry(entry);
              }}
            />
          ) : activeLedgerState?.status === 'error' ? null : (
            <section className="panel" aria-label={t("Memuat ringkasan kas", "Loading summary")}>
              <h2>{t("Ringkasan Kas", "Cash overview")}</h2>
              <p className="muted">{t("Memuat catatan kas masjid...", "Loading entries...")}</p>
            </section>
          )
        ) : null}

        {effectiveTab === 'catat' && canWriteLedger ? (
          ledger !== null ? (
            <QuickEntryPage
              key={ledger.masjid.id}
              ledger={ledger}
              kind={quickKind}
              onKindChange={setQuickKind}
              onReloadLedger={reloadActiveWorkspace}
              onSavedAndExit={async (message) => {
                await reloadActiveWorkspace();
                setLedgerFlash(message);
                setActiveTab('ringkasan');
                window.scrollTo(0, 0);
              }}
              onSavedContinue={async () => {
                await reloadActiveWorkspace();
              }}
            />
          ) : (
            <section className="panel" aria-label={t("Memuat formulir catat", "Loading form")}>
              <h2>{t("Catat Kas", "Record transaction")}</h2>
              <p className="muted">
                {activeLedgerState?.status === 'error'
                  ? t("Data kas belum berhasil dimuat.", "Unable to load ledger.")
                  : t("Memuat data kas untuk pencatatan...", "Loading ledger...")}
              </p>
            </section>
          )
        ) : null}

        {effectiveTab === 'laporan' ? (
          ledger !== null ? (
            <ReportsPage
              key={ledger.masjid.id}
              ledger={ledger}
              onOpenReceipt={(entry) => {
                setReceiptEntry(entry);
              }}
            />
          ) : (
            <section className="panel" aria-label={t("Memuat laporan kas", "Loading reports")}>
              <h2>{t("Laporan Kas Masjid", "Mosque cash report")}</h2>
              <p className="muted">
                {activeLedgerState?.status === 'error'
                  ? t("Data kas belum berhasil dimuat.", "Unable to load ledger.")
                  : t("Memuat data kas untuk laporan...", "Loading data for reports...")}
              </p>
            </section>
          )
        ) : null}

        {effectiveTab === 'masjid' ? (
          <MasjidHubPage
            key={activeMembership.masjidId}
            me={me}
            activeMembership={activeMembership}
            ledger={ledger}
            targets={activeTargets}
            upcomingFriday={upcomingFriday}
            themePreference={themePreference}
            onThemePreferenceChange={handleThemePreferenceChange}
            onSchedulesChanged={() => {
              setSchedulesReloadCount((c) => c + 1);
            }}
            onReloadWorkspace={reloadActiveWorkspace}
            onSelfMembershipChanged={handleSelfMembershipChanged}
            onOpenPublicPage={(slug) => {
              navigatePath(`/m/${encodeURIComponent(slug)}`);
            }}
            onOpenTvDisplay={(slug) => {
              navigatePath(`/tv/${encodeURIComponent(slug)}`);
            }}
            onCreateMasjid={() => {
              setCreatingMasjid(true);
            }}
            onLogout={handleLogout}
          />
        ) : null}
      </main>

      {receiptEntry !== null && ledger !== null ? (
        <ReceiptModal
          masjid={ledger.masjid}
          entry={receiptEntry}
          funds={ledger.funds}
          accounts={ledger.accounts}
          categories={ledger.categories}
          onClose={() => {
            setReceiptEntry(null);
          }}
        />
      ) : null}

      <nav className={canWriteLedger ? 'nav' : 'nav nav-3'} aria-label={t("Navigasi utama", "Main navigation")}>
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
