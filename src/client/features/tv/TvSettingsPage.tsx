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

  const tvPath = `/tv/${encodeURIComponent(masjidSlug)}`;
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
      setStatusMessage('Tautan Layar TV disalin ke papan klip.');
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
      setAlertMessage('Periksa kembali pengaturan Layar TV di bawah ini.');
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
      setStatusMessage('Pengaturan Layar TV berhasil disimpan.');
    } finally {
      setBusy(false);
    }
  }

  const alertItems = buildAlertItems(prefix, fieldErrors);

  return (
    <div className="data-stack">
      <section className="panel" aria-label="Pengaturan Layar TV Masjid">
        <div className="hub-page-head">
          <div>
            <h2>Pengaturan Layar TV</h2>
            <p className="muted">
              Atur jadwal sholat lokal (Kemenag RI), rotasi slide, tema, dan panel QRIS untuk layar
              TV 16:9 {masjidName}.
            </p>
          </div>
          <button type="button" className="button-secondary button-compact" onClick={onBack}>
            Kembali
          </button>
        </div>

        <div className="invite-summary">
          <p className="hub-row-title">Tautan Layar TV Masjid</p>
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
              <span>Salin Link TV</span>
            </button>
            <button
              type="button"
              className="button-secondary button-compact"
              onClick={() => {
                onOpenTvDisplay(masjidSlug);
              }}
            >
              Buka Layar TV
            </button>
            <button
              type="button"
              className="button-secondary button-compact"
              disabled={busy || view.isRefreshing}
              onClick={handleRefresh}
            >
              {view.isRefreshing ? 'Memuat...' : 'Muat ulang'}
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
        <section className="panel" aria-label="Memuat pengaturan layar TV">
          <p className="muted" role="status">
            Memuat pengaturan Layar TV masjid...
          </p>
        </section>
      ) : view.readySettings === null && view.errorMessage !== null ? (
        <section className="panel" aria-label="Gagal memuat pengaturan layar TV">
          <StatusBanner tone="danger" message={view.errorMessage} />
          <div className="actions">
            <button type="button" className="button-primary" onClick={handleRefresh}>
              Coba lagi
            </button>
          </div>
        </section>
      ) : form !== null ? (
        <section className="panel" aria-label="Formulir pengaturan layar TV">
          <form className="form" noValidate onSubmit={(e) => void handleSubmit(e)}>
            <div className="form-section-box">
              <h3>Lokasi & Jadwal Sholat Lokal (Kemenag RI)</h3>
              <p className="field-hint">
                Jadwal sholat dihitung 100% lokal di layar TV menggunakan koordinat masjid dan zona
                waktu {formatTimeZoneLabel(timeZone)} tanpa API eksternal.
              </p>

              <div className="field">
                <span className="tv-settings-sublabel">Pilih cepat kota Indonesia</span>
                <div className="tv-city-presets" role="group" aria-label="Preset kota Indonesia">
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
                  label="Lintang (latitude)"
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
                  label="Bujur (longitude)"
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
                <span className="tv-settings-sublabel">Koreksi waktu sholat (menit)</span>
                <div className="tv-offsets-grid">
                  <TextField
                    id={`${prefix}-offsetSubuh`}
                    label="Subuh"
                    value={form.offsetSubuh}
                    onChange={(val) => {
                      updateForm((prev) => ({ ...prev, offsetSubuh: val }));
                    }}
                    disabled={!canWrite || busy}
                    error={fieldErrors['offsetSubuh']}
                  />
                  <TextField
                    id={`${prefix}-offsetDzuhur`}
                    label="Dzuhur"
                    value={form.offsetDzuhur}
                    onChange={(val) => {
                      updateForm((prev) => ({ ...prev, offsetDzuhur: val }));
                    }}
                    disabled={!canWrite || busy}
                    error={fieldErrors['offsetDzuhur']}
                  />
                  <TextField
                    id={`${prefix}-offsetAshar`}
                    label="Ashar"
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
                    label="Isya"
                    value={form.offsetIsya}
                    onChange={(val) => {
                      updateForm((prev) => ({ ...prev, offsetIsya: val }));
                    }}
                    disabled={!canWrite || busy}
                    error={fieldErrors['offsetIsya']}
                  />
                </div>
                <p className="field-hint">
                  Rentang -60 hingga 60 menit. Nilai 0 memakai standar Kemenag RI (termasuk ihtiyati
                  2 menit).
                </p>
              </div>

              {previewSchedule !== null ? (
                <div className="tv-prayer-preview" aria-label="Pratinjau jadwal sholat hari ini">
                  <span className="tv-settings-sublabel">
                    Pratinjau jadwal hari ini ({previewSchedule.date})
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
              <h3>Tampilan & Rotasi Slide TV</h3>

              <div className="field-row">
                <TextField
                  id={`${prefix}-slideSeconds`}
                  label="Durasi slide (detik)"
                  value={form.slideSeconds}
                  inputMode="numeric"
                  onChange={(val) => {
                    updateForm((prev) => ({ ...prev, slideSeconds: val }));
                  }}
                  required
                  disabled={!canWrite || busy}
                  hint="Antara 5 hingga 120 detik."
                  error={fieldErrors['slideSeconds']}
                />
                <SelectField
                  id={`${prefix}-theme`}
                  label="Tema layar TV"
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
                <label htmlFor={`${prefix}-showCash`}>Tampilkan slide Ringkasan Kas Jumat</label>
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
                <label htmlFor={`${prefix}-showSchedules`}>
                  Tampilkan slide Jadwal Khatib & Kajian
                </label>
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
                <label htmlFor={`${prefix}-showTargets`}>
                  Tampilkan slide Progres Target Dana
                </label>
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
                <label htmlFor={`${prefix}-showAnnouncements`}>
                  Tampilkan slide Pengumuman Masjid
                </label>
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
                <label htmlFor={`${prefix}-showQris`}>
                  Tampilkan panel QRIS donasi di samping layar
                </label>
              </div>

              <p className="field-hint">
                Konten TV juga mengikuti pengaturan privasi Halaman Publik masjid dan tidak pernah
                menampilkan catatan internal atau data pribadi.
              </p>
              {view.readySettings !== null ? (
                <p className="field-hint">
                  Terakhir diperbarui {formatDateTime(view.readySettings.updatedAt, timeZone)}
                </p>
              ) : null}
            </div>

            {canWrite ? (
              <button type="submit" className="button-primary" disabled={busy}>
                {busy ? 'Menyimpan...' : 'Simpan Pengaturan TV'}
              </button>
            ) : null}
          </form>
        </section>
      ) : null}

      {copyFallbackUrl !== null ? (
        <CopyFallbackModal
          title="Salin Link Layar TV"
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
