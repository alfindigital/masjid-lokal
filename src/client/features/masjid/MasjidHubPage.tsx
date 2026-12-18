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
  { value: 'light', label: 'Terang' },
  { value: 'dark', label: 'Gelap' },
  { value: 'system', label: 'Sistem' },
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
  const publicPath = `/m/${encodeURIComponent(activeSlug)}`;
  const publicFullUrl =
    typeof window !== 'undefined' ? `${window.location.origin}${publicPath}` : publicPath;
  const tvPath = `/tv/${encodeURIComponent(activeSlug)}`;
  const tvFullUrl =
    typeof window !== 'undefined' ? `${window.location.origin}${tvPath}` : tvPath;
  const isPublicEnabled = masjid?.publicEnabled ?? false;

  async function handleCopyPublicLink() {
    const copied = await writeClipboard(publicFullUrl);
    if (copied) {
      setStatusBanner('Link halaman publik disalin ke papan klip.');
      return;
    }
    setCopyFallback({
      title: 'Salin Link Halaman Publik',
      description: 'Salin alamat halaman publik masjid di bawah ini:',
      fieldLabel: 'Tautan halaman publik',
      url: publicFullUrl,
    });
  }

  async function handleCopyTvLink() {
    const copied = await writeClipboard(tvFullUrl);
    if (copied) {
      setStatusBanner('Link Layar TV disalin ke papan klip.');
      return;
    }
    setCopyFallback({
      title: 'Salin Link Layar TV',
      description: 'Salin alamat Layar TV masjid di bawah ini:',
      fieldLabel: 'Tautan layar TV masjid',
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
    setStatusBanner(notice ?? 'Peran keanggotaan Anda pada masjid ini telah diperbarui.');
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
          <p className="muted">Memuat data target dana...</p>
          <button type="button" className="button-secondary button-compact" onClick={goBackToHub}>
            Kembali
          </button>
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
          <p className="muted">Memuat pengaturan masjid...</p>
          <button type="button" className="button-secondary button-compact" onClick={goBackToHub}>
            Kembali
          </button>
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
          <p className="muted">Memuat master kas masjid...</p>
          <button type="button" className="button-secondary button-compact" onClick={goBackToHub}>
            Kembali
          </button>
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
          <p className="muted">Memuat data impor & ekspor...</p>
          <button type="button" className="button-secondary button-compact" onClick={goBackToHub}>
            Kembali
          </button>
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
        <section className="panel" aria-label="Link cepat halaman publik jamaah">
          <div className="hub-row">
            <div className="hub-row-main">
              <span className="hub-row-title">Halaman Publik Jamaah</span>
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
                <span>Salin Link</span>
              </button>
              <button
                type="button"
                className="button-secondary button-compact"
                onClick={() => {
                  onOpenPublicPage(activeSlug);
                }}
              >
                Buka
              </button>
            </div>
          </div>
        </section>
      ) : null}

      <section className="panel" aria-label="Operasional dan program masjid">
        <h2>Operasional & Program</h2>
        <ul className="hub-list">
          <li className="hub-row">
            <div className="hub-row-main">
              <span className="hub-row-title">Jadwal Khatib, Kajian & Pengumuman</span>
              <span className="hub-row-sub">
                {upcomingFriday !== null
                  ? `Jumat terdekat: ${formatDate(upcomingFriday.fridayDate)} (${upcomingFriday.khatib})`
                  : canWriteSchedules
                    ? 'Atur jadwal khatib Jumat, kajian rutin, dan pengumuman jamaah'
                    : 'Lihat jadwal Jumat, kajian rutin, dan salin pengumuman gabungan'}
              </span>
            </div>
            <button
              type="button"
              className="button-secondary button-compact"
              onClick={() => {
                setSubView('schedules');
              }}
            >
              Buka
            </button>
          </li>

          <li className="hub-row">
            <div className="hub-row-main">
              <span className="hub-row-title">Inventaris Aset & Wakaf</span>
              <span className="hub-row-sub">
                {canWriteInventory
                  ? 'Catat aset, wakaf, log perubahan, dan daftar serah terima'
                  : 'Lihat daftar aset, riwayat perubahan, dan ekspor serah terima'}
              </span>
            </div>
            <button
              type="button"
              className="button-secondary button-compact"
              onClick={() => {
                setSubView('inventory');
              }}
            >
              Buka
            </button>
          </li>

          <li className="hub-row">
            <div className="hub-row-main">
              <span className="hub-row-title">Zakat & Kurban</span>
              <span className="hub-row-sub">
                {canWriteSeasonal
                  ? 'Kelola periode zakat, mustahik 8 asnaf, dan hewan kurban · Terpisah dari kas operasional'
                  : 'Lihat rekap zakat, mustahik 8 asnaf, dan kurban · Terpisah dari kas operasional'}
              </span>
            </div>
            <button
              type="button"
              className="button-secondary button-compact"
              onClick={() => {
                setSubView('seasonal');
              }}
            >
              Buka
            </button>
          </li>
        </ul>
      </section>

      <section className="panel" aria-label="Layar TV Masjid">
        <div className="hub-row">
          <div className="hub-row-main">
            <h2>Layar TV Masjid ({tvPath})</h2>
            <p className="hub-row-sub">
              {canWriteTv
                ? 'Atur jadwal sholat lokal (Kemenag RI), rotasi slide kas/jadwal/target, tema TV, dan panel QRIS.'
                : 'Lihat pengaturan jadwal sholat lokal dan tautan tampilan TV 16:9 masjid.'}
            </p>
            {!isPublicEnabled ? (
              <p className="field-hint">
                Aktifkan Halaman Publik masjid agar tautan Layar TV dapat dibuka jamaah.
              </p>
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
            Pengaturan TV
          </button>
          <button
            type="button"
            className="button-secondary button-compact"
            onClick={() => {
              void handleCopyTvLink();
            }}
          >
            <CopyIcon />
            <span>Salin Link TV</span>
          </button>
          <button
            type="button"
            className="button-secondary button-compact"
            onClick={() => {
              onOpenTvDisplay(activeSlug);
            }}
          >
            Buka Layar TV
          </button>
        </div>
      </section>

      <section className="panel" aria-label="Program dan tata kelola kas">
        <h2>Program & Kas Masjid</h2>
        <ul className="hub-list">
          <li className="hub-row">
            <div className="hub-row-main">
              <span className="hub-row-title">Target Dana Program</span>
              <span className="hub-row-sub">
                {activeTargetCount > 0
                  ? `${String(activeTargetCount)} target aktif`
                  : 'Belum ada target aktif'}
                {canWriteTargets ? ' - kelola & pantau progres' : ' - lihat progres'}
              </span>
            </div>
            <button
              type="button"
              className="button-secondary button-compact"
              onClick={() => {
                setSubView('targets');
              }}
            >
              Buka
            </button>
          </li>

          <li className="hub-row">
            <div className="hub-row-main">
              <span className="hub-row-title">Master Kas (Dana, Akun & Kategori)</span>
              <span className="hub-row-sub">
                {ledger !== null
                  ? `${String(ledger.funds.length)} dana, ${String(ledger.accounts.length)} akun, ${String(ledger.categories.length)} kategori`
                  : 'Dana terikat, akun kas/bank, dan ikon kategori'}
              </span>
            </div>
            <button
              type="button"
              className="button-secondary button-compact"
              onClick={() => {
                setSubView('masters');
              }}
            >
              Buka
            </button>
          </li>

          {canImportOrExport ? (
            <li className="hub-row">
              <div className="hub-row-main">
                <span className="hub-row-title">Impor & Ekspor Data</span>
                <span className="hub-row-sub">
                  {canImport
                    ? 'Impor CSV bank, migrasi v0.1.0, dan ekspor cadangan JSON'
                    : 'Unduh cadangan penuh masjid dalam format JSON terbuka'}
                </span>
              </div>
              <button
                type="button"
                className="button-secondary button-compact"
                onClick={() => {
                  setSubView('import-export');
                }}
              >
                Buka
              </button>
            </li>
          ) : null}
        </ul>
      </section>

      {canAdminMasjid || canAdminMembers ? (
        <section className="panel" aria-label="Publikasi dan tim pengurus">
          <h2>Publikasi & Tim Pengurus</h2>
          <ul className="hub-list">
            {canAdminMasjid ? (
              <li className="hub-row">
                <div className="hub-row-main">
                  <span className="hub-row-title">Halaman Publik, Logo & QRIS</span>
                  <span className="hub-row-sub">
                    {masjid !== null
                      ? `${masjid.publicEnabled ? 'Publik aktif' : 'Publik nonaktif'} · ${
                          masjid.fridayWeekMode === 'fri_thu' ? 'Jumat - Kamis' : 'Sabtu - Jumat'
                        }`
                      : 'Profil masjid, mode pekan Jumat, logo, dan QRIS'}
                  </span>
                </div>
                <button
                  type="button"
                  className="button-secondary button-compact"
                  onClick={() => {
                    setSubView('public-settings');
                  }}
                >
                  Atur
                </button>
              </li>
            ) : null}

            {canAdminMembers ? (
              <li className="hub-row">
                <div className="hub-row-main">
                  <span className="hub-row-title">Tim Pengurus & Undangan WA</span>
                  <span className="hub-row-sub">
                    Buat link undangan WhatsApp dan atur peran pengurus masjid
                  </span>
                </div>
                <button
                  type="button"
                  className="button-secondary button-compact"
                  onClick={() => {
                    setSubView('team');
                  }}
                >
                  Kelola
                </button>
              </li>
            ) : null}
          </ul>
        </section>
      ) : null}

      <section className="panel" aria-label="Tema tampilan">
        <div className="theme-card-head">
          <h2>Tema Tampilan</h2>
          <p className="hub-row-sub">
            Pilih tampilan terang, gelap, atau ikuti pengaturan tema perangkat.
          </p>
        </div>
        <div className="theme-switcher" role="group" aria-label="Pilihan tema tampilan">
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

      <section className="panel" aria-label="Profil masjid dan akun">
        <h2>Masjid & Akun</h2>
        <ul className="hub-list">
          <li className="hub-row">
            <div className="hub-row-main">
              <span className="hub-row-title">{masjid?.name ?? activeMembership.name}</span>
              <span className="hub-row-sub">
                {(masjid?.city ?? activeMembership.city) || 'Kota belum diisi'}
                {masjid !== null ? ` · ${formatTimeZoneLabel(masjid.timeZone)}` : ''}
              </span>
            </div>
            <span className="role-pill">{formatRoleLabel(role)}</span>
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
              onClick={onCreateMasjid}
            >
              + Buat masjid baru
            </button>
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
            >
              Keluar
            </button>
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
