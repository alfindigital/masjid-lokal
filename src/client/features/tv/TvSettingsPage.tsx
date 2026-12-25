import { english } from '../../ui/i18n';
import { t } from '../../ui/i18n';
import { useEffect, useId, useState, type SubmitEvent } from 'react';
import type { TimeZone } from '../../../domain/model';
import { INDONESIAN_CITY_PRESETS } from '../../../domain/prayer';
import type { TvTheme } from '../../../shared/contracts';
import { canPerform, type Role } from '../../../shared/rbac';
import { apiClient } from '../../api/client';
import { StatusBanner } from '../../ui/StatusBanner';
import { writeClipboard } from '../../ui/clipboard';
import { FormAlert, SelectField, TextField } from '../../ui/fields';
import { formatDateTime, formatTimeZoneLabel, todayIn } from '../../ui/format';
import { CopyIcon } from '../../ui/icons';
import { buildAlertItems } from '../ledger/ledger-helpers';
import { CopyFallbackModal } from '../reports/CopyFallbackModal';
import {
  applyCityPreset,
  findMatchingCityPresetId,
  previewPrayerTimesFromForm,
  resolveTvSettingsView,
  TV_THEME_OPTIONS,
  tvSettingsToFormState,
  validateTvSettingsForm,
  type TvSettingsFormState,
  type TvSettingsLoadState,
  type TvSettingsReadySnapshot,
} from './tv-helpers';

interface TvSettingsPageProps {
  masjidId: string;
  masjidName: string;
  masjidSlug: string;
  publicEnabled: boolean;
  timeZone: TimeZone;
  role: Role;
  onOpenTvDisplay: (slug: string) => void;
  onBack: () => void;
}

interface ScopedFormState {
  masjidId: string;
  values: TvSettingsFormState;
}

export function TvSettingsPage({
  masjidId,
  masjidName,
  masjidSlug,
  publicEnabled,
  timeZone,
  role,
  onOpenTvDisplay,
  onBack,
}: TvSettingsPageProps) {
  const prefix = useId();
  const canWrite = canPerform(role, 'tv:write');

  const [reloadTick, setReloadTick] = useState(0);
  const [loadState, setLoadState] = useState<TvSettingsLoadState | null>(null);
  const [lastReady, setLastReady] = useState<TvSettingsReadySnapshot | null>(null);
  const [scopedForm, setScopedForm] = useState<ScopedFormState | null>(null);

  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [alertMessage, setAlertMessage] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [copyFallbackUrl, setCopyFallbackUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void apiClient.getTvSettings(masjidId).then((res) => {
      if (!active) return;
      if (res.ok) {
        setLoadState({ masjidId, status: 'ready', data: res.data });
        setLastReady({ masjidId, data: res.data });
        setScopedForm({ masjidId, values: tvSettingsToFormState(res.data) });
        return;
      }
      setLoadState({ masjidId, status: 'error', errorMessage: res.error.message });
    });

    return () => {
      active = false;
    };
  }, [masjidId, reloadTick]);

  const view = resolveTvSettingsView({ masjidId, loadState, lastReady });
  const form: TvSettingsFormState | null =
    scopedForm?.masjidId === masjidId
      ? scopedForm.values
      : view.readySettings !== null
        ? tvSettingsToFormState(view.readySettings)
        : null;

  const tvPath = `/tv/${encodeURIComponent(masjidSlug)}${english ? '?lang=en' : ''}`;
  const tvFullUrl =
    typeof window !== 'undefined' ? `${window.location.origin}${tvPath}` : tvPath;

  const activePresetId =
    form !== null ? findMatchingCityPresetId(form.latitude, form.longitude) : null;

  const previewSchedule =
    form !== null ? previewPrayerTimesFromForm(form, timeZone, todayIn(timeZone)) : null;

  function updateForm(updater: (prev: TvSettingsFormState) => TvSettingsFormState) {
    if (form === null) return;
    setScopedForm({ masjidId, values: updater(form) });
  }

  async function handleCopyTvLink() {
    const copied = await writeClipboard(tvFullUrl);
    if (copied) {
      setStatusMessage(t("Tautan Layar TV disalin ke papan klip.", "Display link copied."));
      return;
    }
    setCopyFallbackUrl(tvFullUrl);
  }

  function handleRefresh() {
    if (busy || view.isRefreshing) return;
    setLoadState(null);
    setStatusMessage(null);
    setAlertMessage(null);
    setFieldErrors({});
    setReloadTick((c) => c + 1);
  }

  async function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canWrite || busy || form === null) return;

    const validated = validateTvSettingsForm(form);
    if (!validated.ok) {
      setFieldErrors(validated.fieldErrors);
      setAlertMessage(t("Periksa kembali pengaturan Layar TV di bawah ini.", "Check the display settings."));
      setStatusMessage(null);
      return;
    }

    setBusy(true);
    setAlertMessage(null);
    setFieldErrors({});
    setStatusMessage(null);

    try {
      const res = await apiClient.updateTvSettings(masjidId, validated.input);
      if (!res.ok) {
        setAlertMessage(res.error.message);
        setFieldErrors({ ...(res.error.fieldErrors ?? {}) });
        return;
      }

      setLoadState({ masjidId, status: 'ready', data: res.data });
      setLastReady({ masjidId, data: res.data });
      setScopedForm({ masjidId, values: tvSettingsToFormState(res.data) });
      setStatusMessage(t("Pengaturan Layar TV berhasil disimpan.", "Display settings saved."));
    } finally {
      setBusy(false);
    }
  }

  const alertItems = buildAlertItems(prefix, fieldErrors);

  return (
    <div className="data-stack">
      <section className="panel" aria-label={t("Pengaturan Layar TV Masjid", "Mosque display settings")}>
        <div className="hub-page-head">
          <div>
            <h2>{t("Pengaturan Layar TV", "Display settings")}</h2>
            <p className="muted"> {t("Atur jadwal sholat lokal (Kemenag RI), rotasi slide, tema, dan panel QRIS untuk layar TV 16:9", "Set local prayer times, rotation and theme.")} {masjidName}.
            </p>
          </div>
          <button type="button" className="button-secondary button-compact" onClick={onBack}> {t("Kembali", "Back")} </button>
        </div>

        <div className="invite-summary">
          <p className="hub-row-title">{t("Tautan Layar TV Masjid", "Display link")}</p>
          <p className="hub-row-sub">{tvFullUrl}</p>
          <div className="actions">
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
                onOpenTvDisplay(masjidSlug);
              }}
            >
              {t("Buka Layar TV", "Open display")}
            </button>
            <button
              type="button"
              className="button-secondary button-compact"
              disabled={busy || view.isRefreshing}
              onClick={handleRefresh}
            >
              {view.isRefreshing ? t("Memuat...", "Loading...") : t("Muat ulang", "Reload")}
            </button>
          </div>
        </div>

        {!publicEnabled ? (
          <StatusBanner
            tone="warning"
            message="Halaman publik masjid sedang nonaktif. Aktifkan Halaman Publik pada menu Halaman Publik, Logo & QRIS agar Layar TV (/tv/:slug) dapat dibuka."
          />
        ) : null}
      </section>

      {!canWrite ? (
        <StatusBanner
          tone="info"
          message="Mode hanya-baca: hanya Ketua / Admin atau Sekretaris yang dapat mengubah pengaturan Layar TV."
        />
      ) : null}

      <StatusBanner tone="success" message={statusMessage} />
      {view.errorMessage !== null && view.readySettings !== null ? (
        <StatusBanner tone="warning" message={view.errorMessage} />
      ) : null}
      <FormAlert message={alertMessage} items={alertItems} />

      {view.isInitialLoading ? (
        <section className="panel" aria-label={t("Memuat pengaturan layar TV", "Loading settings")}>
          <p className="muted" role="status"> {t("Memuat pengaturan Layar TV masjid...", "Loading display settings...")} </p>
        </section>
      ) : view.readySettings === null && view.errorMessage !== null ? (
        <section className="panel" aria-label={t("Gagal memuat pengaturan layar TV", "Cannot load display settings")}>
          <StatusBanner tone="danger" message={view.errorMessage} />
          <div className="actions">
            <button type="button" className="button-primary" onClick={handleRefresh}> {t("Coba lagi", "Retry")} </button>
          </div>
        </section>
      ) : form !== null ? (
        <section className="panel" aria-label={t("Formulir pengaturan layar TV", "Display settings form")}>
          <form className="form" noValidate onSubmit={(e) => void handleSubmit(e)}>
            <div className="form-section-box">
              <h3>{t("Lokasi & Jadwal Sholat Lokal (Kemenag RI)", "Location and local prayer times (Kemenag RI)")}</h3>
              <p className="field-hint"> {t("Jadwal sholat dihitung 100% lokal di layar TV menggunakan koordinat masjid dan zona waktu", "Prayer times are calculated on this display using")} {formatTimeZoneLabel(timeZone)} {t("tanpa API eksternal.", "without external services.")} </p>

              <div className="field">
                <span className="tv-settings-sublabel">{t("Pilih cepat kota Indonesia", "Select Indonesian city")}</span>
                <div className="tv-city-presets" role="group" aria-label={t("Preset kota Indonesia", "Indonesian city presets")}>
                  {INDONESIAN_CITY_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      className={`seasonal-pill-btn${
                        activePresetId === preset.id ? ' seasonal-pill-btn-active' : ''
                      }`}
                      aria-pressed={activePresetId === preset.id}
                      disabled={!canWrite || busy}
                      onClick={() => {
                        updateForm((prev) => applyCityPreset(prev, preset));
                        setFieldErrors((prev) => {
                          const next = { ...prev };
                          delete next['latitude'];
                          delete next['longitude'];
                          return next;
                        });
                      }}
                    >
                      {preset.name}
                    </button>
                  ))}
                </div>
              </div>

              <div className="field-row">
                <TextField
                  id={`${prefix}-latitude`}
                  label={t("Lintang (latitude)", "Latitude")}
                  value={form.latitude}
                  onChange={(val) => {
                    updateForm((prev) => ({ ...prev, latitude: val }));
                  }}
                  placeholder="-6.2088"
                  required
                  disabled={!canWrite || busy}
                  error={fieldErrors['latitude']}
                />
                <TextField
                  id={`${prefix}-longitude`}
                  label={t("Bujur (longitude)", "Longitude")}
                  value={form.longitude}
                  onChange={(val) => {
                    updateForm((prev) => ({ ...prev, longitude: val }));
                  }}
                  placeholder="106.8456"
                  required
                  disabled={!canWrite || busy}
                  error={fieldErrors['longitude']}
                />
              </div>

              <div className="tv-offsets-block">
                <span className="tv-settings-sublabel">{t("Koreksi waktu sholat (menit)", "Prayer adjustments (minutes)")}</span>
                <div className="tv-offsets-grid">
                  <TextField
                    id={`${prefix}-offsetSubuh`}
                    label={t("Subuh", "Fajr")}
                    value={form.offsetSubuh}
                    onChange={(val) => {
                      updateForm((prev) => ({ ...prev, offsetSubuh: val }));
                    }}
                    disabled={!canWrite || busy}
                    error={fieldErrors['offsetSubuh']}
                  />
                  <TextField
                    id={`${prefix}-offsetDzuhur`}
                    label={t("Dzuhur", "Dhuhr")}
                    value={form.offsetDzuhur}
                    onChange={(val) => {
                      updateForm((prev) => ({ ...prev, offsetDzuhur: val }));
                    }}
                    disabled={!canWrite || busy}
                    error={fieldErrors['offsetDzuhur']}
                  />
                  <TextField
                    id={`${prefix}-offsetAshar`}
                    label={t("Ashar", "Asr")}
                    value={form.offsetAshar}
                    onChange={(val) => {
                      updateForm((prev) => ({ ...prev, offsetAshar: val }));
                    }}
                    disabled={!canWrite || busy}
                    error={fieldErrors['offsetAshar']}
                  />
                  <TextField
                    id={`${prefix}-offsetMaghrib`}
                    label="Maghrib"
                    value={form.offsetMaghrib}
                    onChange={(val) => {
                      updateForm((prev) => ({ ...prev, offsetMaghrib: val }));
                    }}
                    disabled={!canWrite || busy}
                    error={fieldErrors['offsetMaghrib']}
                  />
                  <TextField
                    id={`${prefix}-offsetIsya`}
                    label={t("Isya", "Isha")}
                    value={form.offsetIsya}
                    onChange={(val) => {
                      updateForm((prev) => ({ ...prev, offsetIsya: val }));
                    }}
                    disabled={!canWrite || busy}
                    error={fieldErrors['offsetIsya']}
                  />
                </div>
                <p className="field-hint"> {t("Rentang -60 hingga 60 menit. Nilai 0 memakai standar Kemenag RI (termasuk ihtiyati 2 menit).", "From -60 to 60 minutes. Zero uses the standard time.")} </p>
              </div>

              {previewSchedule !== null ? (
                <div className="tv-prayer-preview" aria-label={t("Pratinjau jadwal sholat hari ini", "Preview prayer times")}>
                  <span className="tv-settings-sublabel"> {t("Pratinjau jadwal hari ini (", "Today’s prayer times (")}{previewSchedule.date})
                  </span>
                  <div className="tv-prayer-preview-grid tabular-nums">
                    {[
                      previewSchedule.subuh,
                      previewSchedule.dzuhur,
                      previewSchedule.ashar,
                      previewSchedule.maghrib,
                      previewSchedule.isya,
                    ].map((item) => (
                      <div key={item.key} className="tv-prayer-preview-item">
                        <span className="tv-prayer-preview-name">{item.label}</span>
                        <span className="tv-prayer-preview-time">{item.time}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>

            <div className="form-section-box">
              <h3>{t("Tampilan & Rotasi Slide TV", "Display and rotation")}</h3>

              <div className="field-row">
                <TextField
                  id={`${prefix}-slideSeconds`}
                  label={t("Durasi slide (detik)", "Slide duration (seconds)")}
                  value={form.slideSeconds}
                  inputMode="numeric"
                  onChange={(val) => {
                    updateForm((prev) => ({ ...prev, slideSeconds: val }));
                  }}
                  required
                  disabled={!canWrite || busy}
                  hint={t("Antara 5 hingga 120 detik.", "Between 5 and 120 seconds.")}
                  error={fieldErrors['slideSeconds']}
                />
                <SelectField
                  id={`${prefix}-theme`}
                  label={t("Tema layar TV", "Theme")}
                  value={form.theme}
                  options={TV_THEME_OPTIONS}
                  onChange={(val) => {
                    updateForm((prev) => ({ ...prev, theme: val as TvTheme }));
                  }}
                  disabled={!canWrite || busy}
                  error={fieldErrors['theme']}
                />
              </div>

              <div className="field-check">
                <input
                  id={`${prefix}-showCash`}
                  type="checkbox"
                  checked={form.showCash}
                  disabled={!canWrite || busy}
                  onChange={(e) => {
                    const checked = e.currentTarget.checked;
                    updateForm((prev) => ({ ...prev, showCash: checked }));
                  }}
                />
                <label htmlFor={`${prefix}-showCash`}>{t("Tampilkan slide Ringkasan Kas Jumat", "Show Friday cash summary")}</label>
              </div>

              <div className="field-check">
                <input
                  id={`${prefix}-showSchedules`}
                  type="checkbox"
                  checked={form.showSchedules}
                  disabled={!canWrite || busy}
                  onChange={(e) => {
                    const checked = e.currentTarget.checked;
                    updateForm((prev) => ({ ...prev, showSchedules: checked }));
                  }}
                />
                <label htmlFor={`${prefix}-showSchedules`}> {t("Tampilkan slide Jadwal Khatib & Kajian", "Show speakers and study groups")} </label>
              </div>

              <div className="field-check">
                <input
                  id={`${prefix}-showTargets`}
                  type="checkbox"
                  checked={form.showTargets}
                  disabled={!canWrite || busy}
                  onChange={(e) => {
                    const checked = e.currentTarget.checked;
                    updateForm((prev) => ({ ...prev, showTargets: checked }));
                  }}
                />
                <label htmlFor={`${prefix}-showTargets`}> {t("Tampilkan slide Progres Target Dana", "Show fundraising progress")} </label>
              </div>

              <div className="field-check">
                <input
                  id={`${prefix}-showAnnouncements`}
                  type="checkbox"
                  checked={form.showAnnouncements}
                  disabled={!canWrite || busy}
                  onChange={(e) => {
                    const checked = e.currentTarget.checked;
                    updateForm((prev) => ({ ...prev, showAnnouncements: checked }));
                  }}
                />
                <label htmlFor={`${prefix}-showAnnouncements`}> {t("Tampilkan slide Pengumuman Masjid", "Show mosque announcements")} </label>
              </div>

              <div className="field-check">
                <input
                  id={`${prefix}-showQris`}
                  type="checkbox"
                  checked={form.showQris}
                  disabled={!canWrite || busy}
                  onChange={(e) => {
                    const checked = e.currentTarget.checked;
                    updateForm((prev) => ({ ...prev, showQris: checked }));
                  }}
                />
                <label htmlFor={`${prefix}-showQris`}> {t("Tampilkan panel QRIS donasi di samping layar", "Show QRIS donation panel")} </label>
              </div>

              <p className="field-hint"> {t("Konten TV juga mengikuti pengaturan privasi Halaman Publik masjid dan tidak pernah menampilkan catatan internal atau data pribadi.", "The display follows the public page privacy settings.")} </p>
              {view.readySettings !== null ? (
                <p className="field-hint"> {t("Terakhir diperbarui", "Last updated")} {formatDateTime(view.readySettings.updatedAt, timeZone)}
                </p>
              ) : null}
            </div>

            {canWrite ? (
              <button type="submit" className="button-primary" disabled={busy}>
                {busy ? t("Menyimpan...", "Saving...") : t("Simpan Pengaturan TV", "Save display settings")}
              </button>
            ) : null}
          </form>
        </section>
      ) : null}

      {copyFallbackUrl !== null ? (
        <CopyFallbackModal
          title={t("Salin Link Layar TV", "Copy display link")}
          description="Salin alamat Layar TV masjid di bawah ini:"
          value={copyFallbackUrl}
          fieldLabel="Tautan layar TV masjid"
          onClose={() => {
            setCopyFallbackUrl(null);
          }}
        />
      ) : null}
    </div>
  );
}
