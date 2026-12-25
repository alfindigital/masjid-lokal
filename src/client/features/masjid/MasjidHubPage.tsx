import { english } from '../../ui/i18n';
import { t } from '../../ui/i18n';
import { useState } from 'react';
import type {
  FridayScheduleDto,
  MasjidMembershipSummaryDto,
  MeDto,
  TargetDto,
} from '../../../shared/contracts';
import { canPerform } from '../../../shared/rbac';
import type { LedgerResponseDto } from '../../api/client';
import type { ThemePreference } from '../../api/read-cache';
import { StatusBanner } from '../../ui/StatusBanner';
import { writeClipboard } from '../../ui/clipboard';
import { formatDate, formatRoleLabel, formatTimeZoneLabel } from '../../ui/format';
import { CopyIcon } from '../../ui/icons';
import { CopyFallbackModal } from '../reports/CopyFallbackModal';
import { InventoryPage } from '../inventory/InventoryPage';
import { SchedulesPage } from '../schedules/SchedulesPage';
import { SeasonalPage } from '../seasonal/SeasonalPage';
import { TvSettingsPage } from '../tv/TvSettingsPage';
import { ImportExportPage } from './ImportExportPage';
import { MastersPage } from './MastersPage';
import { PublicSettingsPage } from './PublicSettingsPage';
import { TargetsPage } from './TargetsPage';
import { TeamInvitesPage } from './TeamInvitesPage';

type HubSubView =
  | 'hub'
  | 'schedules'
  | 'inventory'
  | 'seasonal'
  | 'tv-settings'
  | 'targets'
  | 'public-settings'
  | 'team'
  | 'masters'
  | 'import-export';

const THEME_OPTIONS: readonly { value: ThemePreference; label: string }[] = [
  { value: 'light', label: t("Terang", "Light") },
  { value: 'dark', label: t("Gelap", "Dark") },
  { value: 'system', label: t("Sistem", "System") },
];

interface MasjidHubPageProps {
  me: MeDto;
  activeMembership: MasjidMembershipSummaryDto;
  ledger: LedgerResponseDto | null;
  targets: readonly TargetDto[];
  upcomingFriday?: FridayScheduleDto | null | undefined;
  themePreference?: ThemePreference | undefined;
  onThemePreferenceChange?: ((next: ThemePreference) => void) | undefined;
  onSchedulesChanged?: (() => void) | undefined;
  onReloadWorkspace: () => Promise<LedgerResponseDto | null>;
  onSelfMembershipChanged: (notice?: string) => Promise<void>;
  onOpenPublicPage: (slug: string) => void;
  onOpenTvDisplay: (slug: string) => void;
  onCreateMasjid: () => void;
  onLogout: () => Promise<void>;
}

interface CopyFallbackInfo {
  title: string;
  description: string;
  fieldLabel: string;
  url: string;
}

export function MasjidHubPage({
  me,
  activeMembership,
  ledger,
  targets,
  upcomingFriday = null,
  themePreference = 'system',
  onThemePreferenceChange,
  onSchedulesChanged,
  onReloadWorkspace,
  onSelfMembershipChanged,
  onOpenPublicPage,
  onOpenTvDisplay,
  onCreateMasjid,
  onLogout,
}: MasjidHubPageProps) {
  const [subView, setSubView] = useState<HubSubView>('hub');
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [copyFallback, setCopyFallback] = useState<CopyFallbackInfo | null>(null);

  const role = activeMembership.role;
  const canWriteSchedules = canPerform(role, 'schedules:write');
  const canWriteInventory = canPerform(role, 'inventory:write');
  const canWriteSeasonal = canPerform(role, 'seasonal:write');
  const canWriteTv = canPerform(role, 'tv:write');
  const canWriteTargets = canPerform(role, 'targets:write');
  const canWriteMasters = canPerform(role, 'masters:write');
  const canAdminMasjid = canPerform(role, 'masjid:admin');
  const canAdminMembers = canPerform(role, 'members:admin');
  const canImport = canPerform(role, 'import:write');
  const canExport = canPerform(role, 'export:read');
  const canImportOrExport = canImport || canExport;

  const masjid = ledger?.masjid ?? null;
  const activeSlug = masjid?.slug ?? activeMembership.slug;
  const publicPath = `/m/${encodeURIComponent(activeSlug)}${english ? '?lang=en' : ''}`;
  const publicFullUrl =
    typeof window !== 'undefined' ? `${window.location.origin}${publicPath}` : publicPath;
  const tvPath = `/tv/${encodeURIComponent(activeSlug)}${english ? '?lang=en' : ''}`;
  const tvFullUrl =
    typeof window !== 'undefined' ? `${window.location.origin}${tvPath}` : tvPath;
  const isPublicEnabled = masjid?.publicEnabled ?? false;

  async function handleCopyPublicLink() {
    const copied = await writeClipboard(publicFullUrl);
    if (copied) {
      setStatusBanner(t("Link halaman publik disalin ke papan klip.", "Public page link copied."));
      return;
    }
    setCopyFallback({
      title: t("Salin Link Halaman Publik", "Copy public link"),
      description: t("Salin alamat halaman publik masjid di bawah ini:", "Copy the public address below:"),
      fieldLabel: t("Tautan halaman publik", "Public link"),
      url: publicFullUrl,
    });
  }

  async function handleCopyTvLink() {
    const copied = await writeClipboard(tvFullUrl);
    if (copied) {
      setStatusBanner(t("Link Layar TV disalin ke papan klip.", "Display link copied."));
      return;
    }
    setCopyFallback({
      title: t("Salin Link Layar TV", "Copy display link"),
      description: t("Salin alamat Layar TV masjid di bawah ini:", "Copy the display address below:"),
      fieldLabel: t("Tautan layar TV masjid", "Display link"),
      url: tvFullUrl,
    });
  }

  function goBackToHub() {
    setSubView('hub');
    window.scrollTo(0, 0);
  }

  async function handleSelfMembershipChanged(notice?: string) {
    await onSelfMembershipChanged(notice);
    setSubView('hub');
    setStatusBanner(notice ?? t("Peran keanggotaan Anda pada masjid ini telah diperbarui.", "Your role changed."));
    window.scrollTo(0, 0);
  }

  if (subView === 'schedules') {
    return (
      <SchedulesPage
        key={activeMembership.masjidId}
        masjidId={activeMembership.masjidId}
        masjidName={masjid?.name ?? activeMembership.name}
        masjidCity={masjid?.city ?? activeMembership.city}
        masjidSlug={activeSlug}
        publicEnabled={isPublicEnabled}
        timeZone={masjid?.timeZone ?? 'Asia/Jakarta'}
        role={role}
        onSchedulesChanged={onSchedulesChanged}
        onBack={goBackToHub}
      />
    );
  }

  if (subView === 'inventory') {
    return (
      <InventoryPage
        key={activeMembership.masjidId}
        masjidId={activeMembership.masjidId}
        masjidName={masjid?.name ?? activeMembership.name}
        masjidCity={masjid?.city ?? activeMembership.city}
        timeZone={masjid?.timeZone ?? 'Asia/Jakarta'}
        role={role}
        onBack={goBackToHub}
      />
    );
  }

  if (subView === 'seasonal') {
    return (
      <SeasonalPage
        key={activeMembership.masjidId}
        masjidId={activeMembership.masjidId}
        timeZone={masjid?.timeZone ?? 'Asia/Jakarta'}
        role={role}
        onBack={goBackToHub}
      />
    );
  }

  if (subView === 'tv-settings') {
    return (
      <TvSettingsPage
        key={activeMembership.masjidId}
        masjidId={activeMembership.masjidId}
        masjidName={masjid?.name ?? activeMembership.name}
        masjidSlug={activeSlug}
        publicEnabled={isPublicEnabled}
        timeZone={masjid?.timeZone ?? 'Asia/Jakarta'}
        role={role}
        onOpenTvDisplay={onOpenTvDisplay}
        onBack={goBackToHub}
      />
    );
  }

  if (subView === 'targets') {
    if (ledger === null) {
      return (
        <section className="panel">
          <p className="muted">{t("Memuat data target dana...", "Loading goals...")}</p>
          <button type="button" className="button-secondary button-compact" onClick={goBackToHub}> {t("Kembali", "Back")} </button>
        </section>
      );
    }
    return (
      <TargetsPage
        masjidId={ledger.masjid.id}
        timeZone={ledger.masjid.timeZone}
        canWrite={canWriteTargets}
        targets={targets}
        funds={ledger.funds}
        categories={ledger.categories}
        onReloadWorkspace={onReloadWorkspace}
        onBack={goBackToHub}
      />
    );
  }

  if (subView === 'public-settings' && canAdminMasjid) {
    if (masjid === null) {
      return (
        <section className="panel">
          <p className="muted">{t("Memuat pengaturan masjid...", "Loading settings...")}</p>
          <button type="button" className="button-secondary button-compact" onClick={goBackToHub}> {t("Kembali", "Back")} </button>
        </section>
      );
    }
    return (
      <PublicSettingsPage
        key={masjid.id}
        masjid={masjid}
        onReloadWorkspace={onReloadWorkspace}
        onOpenPublicPage={onOpenPublicPage}
        onBack={goBackToHub}
      />
    );
  }

  if (subView === 'team' && canAdminMembers) {
    return (
      <TeamInvitesPage
        masjidId={activeMembership.masjidId}
        currentUserId={me.user.id}
        timeZone={masjid?.timeZone ?? 'Asia/Jakarta'}
        onSelfMembershipChanged={handleSelfMembershipChanged}
        onBack={goBackToHub}
      />
    );
  }

  if (subView === 'masters') {
    if (ledger === null) {
      return (
        <section className="panel">
          <p className="muted">{t("Memuat master kas masjid...", "Loading categories...")}</p>
          <button type="button" className="button-secondary button-compact" onClick={goBackToHub}> {t("Kembali", "Back")} </button>
        </section>
      );
    }
    return (
      <MastersPage
        ledger={ledger}
        canWrite={canWriteMasters}
        onReloadWorkspace={onReloadWorkspace}
        onBack={goBackToHub}
      />
    );
  }

  if (subView === 'import-export' && canImportOrExport) {
    if (ledger === null) {
      return (
        <section className="panel">
          <p className="muted">{t("Memuat data impor & ekspor...", "Loading data...")}</p>
          <button type="button" className="button-secondary button-compact" onClick={goBackToHub}> {t("Kembali", "Back")} </button>
        </section>
      );
    }
    return (
      <ImportExportPage
        ledger={ledger}
        canImport={canImport}
        canExport={canExport}
        onReloadWorkspace={onReloadWorkspace}
        onBack={goBackToHub}
      />
    );
  }

  const activeTargetCount = targets.filter((item) => item.status === 'active').length;

  return (
    <div className="data-stack">
      <StatusBanner tone="success" message={statusBanner} />

      {isPublicEnabled ? (
        <section className="panel" aria-label={t("Link cepat halaman publik jamaah", "Public page shortcut")}>
          <div className="hub-row">
            <div className="hub-row-main">
              <span className="hub-row-title">{t("Halaman Publik Jamaah", "Public community page")}</span>
              <span className="hub-row-sub">{publicPath}</span>
            </div>
            <div className="actions">
              <button
                type="button"
                className="button-secondary button-compact"
                onClick={() => {
                  void handleCopyPublicLink();
                }}
              >
                <CopyIcon />
                <span>{t("Salin Link", "Copy link")}</span>
              </button>
              <button
                type="button"
                className="button-secondary button-compact"
                onClick={() => {
                  onOpenPublicPage(activeSlug);
                }}
              > {t("Buka", "Open")} </button>
            </div>
          </div>
        </section>
      ) : null}

      <section className="panel" aria-label={t("Operasional dan program masjid", "Mosque activities")}>
        <h2>{t("Operasional & Program", "Activities and programs")}</h2>
        <ul className="hub-list">
          <li className="hub-row">
            <div className="hub-row-main">
              <span className="hub-row-title">{t("Jadwal Khatib, Kajian & Pengumuman", "Speakers, study groups and announcements")}</span>
              <span className="hub-row-sub">
                {upcomingFriday !== null
                  ? `Jumat terdekat: ${formatDate(upcomingFriday.fridayDate)} (${upcomingFriday.khatib})`
                  : canWriteSchedules
                    ? t("Atur jadwal khatib Jumat, kajian rutin, dan pengumuman jamaah", "Manage Friday speakers, study groups and announcements")
                    : t("Lihat jadwal Jumat, kajian rutin, dan salin pengumuman gabungan", "View schedules and copy announcements")}
              </span>
            </div>
            <button
              type="button"
              className="button-secondary button-compact"
              onClick={() => {
                setSubView('schedules');
              }}
            > {t("Buka", "Open")} </button>
          </li>

          <li className="hub-row">
            <div className="hub-row-main">
              <span className="hub-row-title">{t("Inventaris Aset & Wakaf", "Assets and endowments")}</span>
              <span className="hub-row-sub">
                {canWriteInventory
                  ? t("Catat aset, wakaf, log perubahan, dan daftar serah terima", "Track assets, endowments, changes and handovers")
                  : t("Lihat daftar aset, riwayat perubahan, dan ekspor serah terima", "View inventory, changes and exports")}
              </span>
            </div>
            <button
              type="button"
              className="button-secondary button-compact"
              onClick={() => {
                setSubView('inventory');
              }}
            > {t("Buka", "Open")} </button>
          </li>

          <li className="hub-row">
            <div className="hub-row-main">
              <span className="hub-row-title">{t("Zakat & Kurban", "Zakat and Qurban")}</span>
              <span className="hub-row-sub">
                {canWriteSeasonal
                  ? t("Kelola periode zakat, mustahik 8 asnaf, dan hewan kurban · Terpisah dari kas operasional", "Manage zakat periods, recipients and Qurban animals")
                  : t("Lihat rekap zakat, mustahik 8 asnaf, dan kurban · Terpisah dari kas operasional", "View zakat and Qurban records")}
              </span>
            </div>
            <button
              type="button"
              className="button-secondary button-compact"
              onClick={() => {
                setSubView('seasonal');
              }}
            > {t("Buka", "Open")} </button>
          </li>
        </ul>
      </section>

      <section className="panel" aria-label={t("Layar TV Masjid", "Mosque display")}>
        <div className="hub-row">
          <div className="hub-row-main">
            <h2>{t("Layar TV Masjid (", "Mosque display (")}{tvPath})</h2>
            <p className="hub-row-sub">
              {canWriteTv
                ? t("Atur jadwal sholat lokal (Kemenag RI), rotasi slide kas/jadwal/target, tema TV, dan panel QRIS.", "Set local prayer times, slides and theme")
                : t("Lihat pengaturan jadwal sholat lokal dan tautan tampilan TV 16:9 masjid.", "View prayer times and display link")}
            </p>
            {!isPublicEnabled ? (
              <p className="field-hint"> {t("Aktifkan Halaman Publik masjid agar tautan Layar TV dapat dibuka jamaah.", "Enable the public page to share the display.")} </p>
            ) : null}
          </div>
        </div>
        <div className="actions">
          <button
            type="button"
            className="button-secondary button-compact"
            onClick={() => {
              setSubView('tv-settings');
            }}
          >
            {t("Pengaturan TV", "Display settings")}
          </button>
          <button
            type="button"
            className="button-secondary button-compact"
            onClick={() => {
              void handleCopyTvLink();
            }}
          >
            <CopyIcon />
            <span>{t("Salin Link TV", "Copy display link")}</span>
          </button>
          <button
            type="button"
            className="button-secondary button-compact"
            onClick={() => {
              onOpenTvDisplay(activeSlug);
            }}
          >
            {t("Buka Layar TV", "Open display")}
          </button>
        </div>
      </section>

      <section className="panel" aria-label={t("Program dan tata kelola kas", "Programs and funds")}>
        <h2>{t("Program & Kas Masjid", "Programs and funds")}</h2>
        <ul className="hub-list">
          <li className="hub-row">
            <div className="hub-row-main">
              <span className="hub-row-title">{t("Target Dana Program", "Fundraising goals")}</span>
              <span className="hub-row-sub">
                {activeTargetCount > 0
                  ? `${String(activeTargetCount)} target aktif`
                  : t("Belum ada target aktif", "No active goals")}
                {canWriteTargets ? ' - kelola & pantau progres' : ' - lihat progres'}
              </span>
            </div>
            <button
              type="button"
              className="button-secondary button-compact"
              onClick={() => {
                setSubView('targets');
              }}
            > {t("Buka", "Open")} </button>
          </li>

          <li className="hub-row">
            <div className="hub-row-main">
              <span className="hub-row-title">{t("Master Kas (Dana, Akun & Kategori)", "Funds, accounts and categories")}</span>
              <span className="hub-row-sub">
                {ledger !== null
                  ? `${String(ledger.funds.length)} dana, ${String(ledger.accounts.length)} akun, ${String(ledger.categories.length)} kategori`
                  : t("Dana terikat, akun kas/bank, dan ikon kategori", "Restricted funds, cash accounts and category icons")}
              </span>
            </div>
            <button
              type="button"
              className="button-secondary button-compact"
              onClick={() => {
                setSubView('masters');
              }}
            > {t("Buka", "Open")} </button>
          </li>

          {canImportOrExport ? (
            <li className="hub-row">
              <div className="hub-row-main">
                <span className="hub-row-title">{t("Impor & Ekspor Data", "Import and export data")}</span>
                <span className="hub-row-sub">
                  {canImport
                    ? t("Impor CSV bank, migrasi v0.1.0, dan ekspor cadangan JSON", "Bank CSV, legacy migration and backups")
                    : t("Unduh cadangan penuh masjid dalam format JSON terbuka", "Download a full JSON backup")}
                </span>
              </div>
              <button
                type="button"
                className="button-secondary button-compact"
                onClick={() => {
                  setSubView('import-export');
                }}
              > {t("Buka", "Open")} </button>
            </li>
          ) : null}
        </ul>
      </section>

      {canAdminMasjid || canAdminMembers ? (
        <section className="panel" aria-label={t("Publikasi dan tim pengurus", "Publishing and team")}>
          <h2>{t("Publikasi & Tim Pengurus", "Publishing and team")}</h2>
          <ul className="hub-list">
            {canAdminMasjid ? (
              <li className="hub-row">
                <div className="hub-row-main">
                  <span className="hub-row-title">{t("Halaman Publik, Logo & QRIS", "Public page, logo and QRIS")}</span>
                  <span className="hub-row-sub">
                    {masjid !== null
                      ? `${masjid.publicEnabled ? t("Publik aktif", "Public page on") : t("Publik nonaktif", "Public page off")} · ${
                          masjid.fridayWeekMode === 'fri_thu' ? t("Jumat - Kamis", "Friday to Thursday") : t("Sabtu - Jumat", "Saturday to Friday")
                        }`
                      : t("Profil masjid, mode pekan Jumat, logo, dan QRIS", "Mosque profile, reporting week, logo and QRIS")}
                  </span>
                </div>
                <button
                  type="button"
                  className="button-secondary button-compact"
                  onClick={() => {
                    setSubView('public-settings');
                  }}
                > {t("Atur", "Settings")} </button>
              </li>
            ) : null}

            {canAdminMembers ? (
              <li className="hub-row">
                <div className="hub-row-main">
                  <span className="hub-row-title">{t("Tim Pengurus & Undangan WA", "Team and WhatsApp invitations")}</span>
                  <span className="hub-row-sub"> {t("Buat link undangan WhatsApp dan atur peran pengurus masjid", "Invite administrators via WhatsApp and assign roles")} </span>
                </div>
                <button
                  type="button"
                  className="button-secondary button-compact"
                  onClick={() => {
                    setSubView('team');
                  }}
                > {t("Kelola", "Manage")} </button>
              </li>
            ) : null}
          </ul>
        </section>
      ) : null}

      <section className="panel" aria-label={t("Tema tampilan", "Theme")}>
        <div className="theme-card-head">
          <h2>{t("Tema Tampilan", "Theme")}</h2>
          <p className="hub-row-sub"> {t("Pilih tampilan terang, gelap, atau ikuti pengaturan tema perangkat.", "Choose light, dark or your device theme.")} </p>
        </div>
        <div className="theme-switcher" role="group" aria-label={t("Pilihan tema tampilan", "Theme options")}>
          {THEME_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              className={`theme-option-btn${
                themePreference === option.value ? ' theme-option-btn-active' : ''
              }`}
              aria-pressed={themePreference === option.value}
              onClick={() => {
                onThemePreferenceChange?.(option.value);
              }}
            >
              {option.label}
            </button>
          ))}
        </div>
      </section>

      <section className="panel" aria-label={t("Profil masjid dan akun", "Mosque profile and account")}>
        <h2>{t("Masjid & Akun", "Mosque and account")}</h2>
        <ul className="hub-list">
          <li className="hub-row">
            <div className="hub-row-main">
              <span className="hub-row-title">{masjid?.name ?? activeMembership.name}</span>
              <span className="hub-row-sub">
                {(masjid?.city ?? activeMembership.city) || t("Kota belum diisi", "No city provided")}
                {masjid !== null ? ` · ${formatTimeZoneLabel(masjid.timeZone)}` : ''}
              </span>
            </div>
            <span className="role-pill">{formatRoleLabel(role)}</span>
          </li>

          <li className="hub-row">
            <div className="hub-row-main">
              <span className="hub-row-title">{t("Tambah masjid baru", "Add mosque")}</span>
              <span className="hub-row-sub"> {t("Kelola lebih dari satu masjid atau musala dari satu akun.", "Manage several mosques from one account.")} </span>
            </div>
            <button
              type="button"
              className="button-secondary button-compact"
              onClick={onCreateMasjid}
            > {t("+ Buat masjid baru", "+ Create mosque")} </button>
          </li>

          <li className="hub-row">
            <div className="hub-row-main">
              <span className="hub-row-title">{me.user.name}</span>
              <span className="hub-row-sub">{me.user.email}</span>
            </div>
            <button
              type="button"
              className="button-secondary button-compact"
              onClick={() => {
                void onLogout();
              }}
            > {t("Keluar", "Sign out")} </button>
          </li>
        </ul>
      </section>

      {copyFallback !== null ? (
        <CopyFallbackModal
          title={copyFallback.title}
          description={copyFallback.description}
          value={copyFallback.url}
          fieldLabel={copyFallback.fieldLabel}
          onClose={() => {
            setCopyFallback(null);
          }}
        />
      ) : null}
    </div>
  );
}
