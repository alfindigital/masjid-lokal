import { english } from '../../ui/i18n';
import { t } from '../../ui/i18n';
import { useId, useState, type ChangeEvent, type SubmitEvent } from 'react';
import type { TimeZone } from '../../../domain/model';
import { textLength } from '../../../domain/primitives';
import type { FridayWeekMode } from '../../../domain/report-modes';
import type { MasjidDto } from '../../../shared/contracts';
import { apiClient, type LedgerResponseDto, type UpdateMasjidRequest } from '../../api/client';
import { StatusBanner } from '../../ui/StatusBanner';
import { writeClipboard } from '../../ui/clipboard';
import { FormAlert, SelectField, TextField, type SelectOption } from '../../ui/fields';
import { CopyIcon } from '../../ui/icons';
import { buildAlertItems } from '../ledger/ledger-helpers';
import { CopyFallbackModal } from '../reports/CopyFallbackModal';
import { compressImageToDataUrl, decodedDataUrlBytes } from './image-compress';

interface PublicSettingsPageProps {
  masjid: MasjidDto;
  onReloadWorkspace: () => Promise<LedgerResponseDto | null>;
  onOpenPublicPage: (slug: string) => void;
  onBack: () => void;
}

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const RESERVED_SLUGS = new Set(['api', 'auth', 'gabung', 'masjid', 'admin', 'tv', 'm']);

const TIME_ZONE_OPTIONS: readonly SelectOption[] = [
  { value: 'Asia/Jakarta', label: 'WIB (Asia/Jakarta)' },
  { value: 'Asia/Makassar', label: 'WITA (Asia/Makassar)' },
  { value: 'Asia/Jayapura', label: 'WIT (Asia/Jayapura)' },
];

const FRIDAY_MODE_OPTIONS: readonly SelectOption[] = [
  { value: 'sat_fri', label: t("Sabtu - Jumat (berakhir hari Jumat)", "Saturday to Friday (ends Friday)") },
  { value: 'fri_thu', label: t("Jumat - Kamis (berakhir hari Kamis)", "Friday to Thursday (ends Thursday)") },
];

function formatKbLabel(dataUrl: string | null): string {
  if (dataUrl === null) return '';
  const bytes = decodedDataUrlBytes(dataUrl);
  if (bytes === null) return t("Gambar tersimpan", "Image saved");
  return `${String(Math.max(1, Math.round(bytes / 1024)))} KB`;
}

export function PublicSettingsPage({
  masjid,
  onReloadWorkspace,
  onOpenPublicPage,
  onBack,
}: PublicSettingsPageProps) {
  const prefix = useId();
  const [name, setName] = useState(masjid.name);
  const [slug, setSlug] = useState(masjid.slug);
  const [city, setCity] = useState(masjid.city);
  const [address, setAddress] = useState(masjid.address);
  const [timeZone, setTimeZone] = useState<TimeZone>(masjid.timeZone);
  const [fridayWeekMode, setFridayWeekMode] = useState<FridayWeekMode>(masjid.fridayWeekMode);
  const [publicEnabled, setPublicEnabled] = useState(masjid.publicEnabled);
  const [publicShowCash, setPublicShowCash] = useState(masjid.publicShowCash);
  const [publicShowTargets, setPublicShowTargets] = useState(masjid.publicShowTargets);
  const [publicShowSchedules, setPublicShowSchedules] = useState(masjid.publicShowSchedules);
  const [publicShowSeasonal, setPublicShowSeasonal] = useState(masjid.publicShowSeasonal);
  const [logoDataUrl, setLogoDataUrl] = useState<string | null>(masjid.logoDataUrl);
  const [qrisDataUrl, setQrisDataUrl] = useState<string | null>(masjid.qrisDataUrl);
  const [qrisLabel, setQrisLabel] = useState(masjid.qrisLabel);

  const [logoBusy, setLogoBusy] = useState(false);
  const [qrisBusy, setQrisBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [alertMessage, setAlertMessage] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [copyFallbackUrl, setCopyFallbackUrl] = useState<string | null>(null);

  const publicPath = `/m/${encodeURIComponent(masjid.slug)}${english ? '?lang=en' : ''}`;
  const publicFullUrl =
    typeof window !== 'undefined' ? `${window.location.origin}${publicPath}` : publicPath;

  async function handleCopyLink() {
    const copied = await writeClipboard(publicFullUrl);
    if (copied) {
      setStatusMessage(t("Tautan halaman publik disalin ke papan klip.", "Public link copied."));
      return;
    }
    setCopyFallbackUrl(publicFullUrl);
  }

  async function handleLogoFile(event: ChangeEvent<HTMLInputElement>) {
    const inputEl = event.currentTarget;
    const file = inputEl.files?.[0];
    inputEl.value = '';
    if (file === undefined) return;

    setLogoBusy(true);
    setStatusMessage(null);
    setFieldErrors((prev) => {
      const next = { ...prev };
      delete next['logoDataUrl'];
      return next;
    });

    try {
      const compressed = await compressImageToDataUrl(file, { maxDimension: 512 });
      setLogoDataUrl(compressed.dataUrl);
      setStatusMessage(
        `Logo siap disimpan (${String(Math.max(1, Math.round(compressed.byteLength / 1024)))} KB). Klik Simpan Pengaturan untuk menerapkan.`,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : t("Logo gagal diproses.", "Cannot process logo.");
      setFieldErrors((prev) => ({ ...prev, logoDataUrl: message }));
      setAlertMessage(message);
    } finally {
      setLogoBusy(false);
    }
  }

  async function handleQrisFile(event: ChangeEvent<HTMLInputElement>) {
    const inputEl = event.currentTarget;
    const file = inputEl.files?.[0];
    inputEl.value = '';
    if (file === undefined) return;

    setQrisBusy(true);
    setStatusMessage(null);
    setFieldErrors((prev) => {
      const next = { ...prev };
      delete next['qrisDataUrl'];
      return next;
    });

    try {
      const compressed = await compressImageToDataUrl(file, {
        maxDimension: 720,
        fillWhiteBackground: true,
      });
      setQrisDataUrl(compressed.dataUrl);
      setStatusMessage(
        `Gambar QRIS siap disimpan (${String(Math.max(1, Math.round(compressed.byteLength / 1024)))} KB). Klik Simpan Pengaturan untuk menerapkan.`,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : t("Gambar QRIS gagal diproses.", "Cannot process QRIS image.");
      setFieldErrors((prev) => ({ ...prev, qrisDataUrl: message }));
      setAlertMessage(message);
    } finally {
      setQrisBusy(false);
    }
  }

  async function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || logoBusy || qrisBusy) return;

    const trimmedName = name.trim();
    const trimmedSlug = slug.trim().toLowerCase();
    const trimmedCity = city.trim();
    const trimmedAddress = address.trim();
    const trimmedQrisLabel = qrisLabel.trim();
    const localErrors: Record<string, string> = {};

    if (textLength(trimmedName) < 2 || textLength(trimmedName) > 120) {
      localErrors['name'] = t("Nama masjid harus diisi antara 2 hingga 120 karakter.", "Enter a mosque name between 2 and 120 characters.");
    }
    if (trimmedSlug.length < 3 || trimmedSlug.length > 64) {
      localErrors['slug'] = t("Slug masjid harus terdiri dari 3 hingga 64 karakter.", "Use 3 to 64 characters in the public link.");
    } else if (!SLUG_PATTERN.test(trimmedSlug)) {
      localErrors['slug'] = t("Slug hanya boleh berisi huruf kecil, angka, dan tanda hubung tunggal.", "Use lowercase letters, digits and single hyphens.");
    } else if (RESERVED_SLUGS.has(trimmedSlug)) {
      localErrors['slug'] = t("Slug tersebut dicadangkan oleh sistem. Pilih slug lain.", "This public link is reserved. Choose another.");
    }
    if (textLength(trimmedCity) > 100) {
      localErrors['city'] = t("Nama kota maksimal 100 karakter.", "Use up to 100 characters for the city.");
    }
    if (textLength(trimmedAddress) > 300) {
      localErrors['address'] = t("Alamat masjid maksimal 300 karakter.", "Use up to 300 characters for the address.");
    }
    if (textLength(trimmedQrisLabel) > 120) {
      localErrors['qrisLabel'] = t("Label QRIS maksimal 120 karakter.", "Use up to 120 characters.");
    }

    if (Object.keys(localErrors).length > 0) {
      setFieldErrors(localErrors);
      setAlertMessage(t("Periksa kembali pengaturan masjid di bawah ini.", "Check mosque settings."));
      return;
    }

    const patch: UpdateMasjidRequest = {};
    if (trimmedName !== masjid.name) patch.name = trimmedName;
    if (trimmedSlug !== masjid.slug) patch.slug = trimmedSlug;
    if (trimmedCity !== masjid.city) patch.city = trimmedCity;
    if (trimmedAddress !== masjid.address) patch.address = trimmedAddress;
    if (timeZone !== masjid.timeZone) patch.timeZone = timeZone;
    if (fridayWeekMode !== masjid.fridayWeekMode) patch.fridayWeekMode = fridayWeekMode;
    if (publicEnabled !== masjid.publicEnabled) patch.publicEnabled = publicEnabled;
    if (publicShowCash !== masjid.publicShowCash) patch.publicShowCash = publicShowCash;
    if (publicShowTargets !== masjid.publicShowTargets) patch.publicShowTargets = publicShowTargets;
    if (publicShowSchedules !== masjid.publicShowSchedules) {
      patch.publicShowSchedules = publicShowSchedules;
    }
    if (publicShowSeasonal !== masjid.publicShowSeasonal) {
      patch.publicShowSeasonal = publicShowSeasonal;
    }
    if (logoDataUrl !== masjid.logoDataUrl) patch.logoDataUrl = logoDataUrl;
    if (qrisDataUrl !== masjid.qrisDataUrl) patch.qrisDataUrl = qrisDataUrl;
    if (trimmedQrisLabel !== masjid.qrisLabel) patch.qrisLabel = trimmedQrisLabel;

    if (Object.keys(patch).length === 0) {
      setAlertMessage(null);
      setFieldErrors({});
      setStatusMessage(t("Tidak ada perubahan pengaturan untuk disimpan.", "No changes to save."));
      return;
    }

    setBusy(true);
    setAlertMessage(null);
    setFieldErrors({});
    setStatusMessage(null);

    try {
      const res = await apiClient.updateMasjid(masjid.id, patch);
      if (!res.ok) {
        const nextErrors = { ...(res.error.fieldErrors ?? {}) };
        if (res.error.code === 'SLUG_TAKEN' && nextErrors['slug'] === undefined) {
          nextErrors['slug'] = res.error.message;
        }
        setAlertMessage(res.error.message);
        setFieldErrors(nextErrors);
        return;
      }
      await onReloadWorkspace();
      setStatusMessage(t("Pengaturan profil masjid dan halaman publik berhasil disimpan.", "Mosque profile and public settings saved."));
    } finally {
      setBusy(false);
    }
  }

  const alertItems = buildAlertItems(prefix, fieldErrors);

  return (
    <div className="data-stack">
      <section className="panel" aria-label={t("Pengaturan publik, logo, dan QRIS", "Public settings, logo and QRIS")}>
        <div className="hub-page-head">
          <div>
            <h2>{t("Halaman Publik, Logo & QRIS", "Public page, logo and QRIS")}</h2>
            <p className="muted"> {t("Atur profil masjid, tautan transparansi jamaah, logo, serta QRIS infak.", "Manage your profile, public link, logo and QRIS.")} </p>
          </div>
          <button type="button" className="button-secondary button-compact" onClick={onBack}> {t("Kembali", "Back")} </button>
        </div>

        <div className="invite-summary">
          <p className="hub-row-title">{t("Tautan Halaman Publik", "Public page link")}</p>
          <p className="hub-row-sub">{publicFullUrl}</p>
          <div className="actions">
            <button
              type="button"
              className="button-secondary button-compact"
              onClick={() => {
                void handleCopyLink();
              }}
            >
              <CopyIcon />
              <span>{t("Salin Link", "Copy link")}</span>
            </button>
            <button
              type="button"
              className="button-secondary button-compact"
              onClick={() => {
                onOpenPublicPage(masjid.slug);
              }}
            > {t("Buka Halaman Publik", "Open public page")} </button>
          </div>
        </div>
      </section>

      <StatusBanner tone="success" message={statusMessage} />
      <FormAlert message={alertMessage} items={alertItems} />

      <section className="panel" aria-label={t("Formulir pengaturan masjid", "Mosque settings")}>
        <form className="form" noValidate onSubmit={(e) => void handleSubmit(e)}>
          <TextField
            id={`${prefix}-name`}
            label={t("Nama masjid", "Mosque name")}
            value={name}
            onChange={setName}
            required
            disabled={busy}
            error={fieldErrors['name']}
          />

          <TextField
            id={`${prefix}-slug`}
            label={t("Slug tautan publik", "Public URL slug")}
            value={slug}
            onChange={(val) => {
              setSlug(val.toLowerCase());
            }}
            required
            disabled={busy}
            hint={`Alamat publik: /m/${slug.trim() || 'nama-masjid'}`}
            error={fieldErrors['slug']}
          />

          <TextField
            id={`${prefix}-city`}
            label={t("Kota / Kabupaten", "City or district")}
            value={city}
            onChange={setCity}
            disabled={busy}
            error={fieldErrors['city']}
          />

          <TextField
            id={`${prefix}-address`}
            label={t("Alamat masjid", "Mosque address")}
            value={address}
            onChange={setAddress}
            multiline
            disabled={busy}
            error={fieldErrors['address']}
          />

          <div className="field-row">
            <SelectField
              id={`${prefix}-timeZone`}
              label={t("Zona waktu", "Time zone")}
              value={timeZone}
              options={TIME_ZONE_OPTIONS}
              onChange={(val) => {
                setTimeZone(val as TimeZone);
              }}
              disabled={busy}
              error={fieldErrors['timeZone']}
            />
            <SelectField
              id={`${prefix}-fridayWeekMode`}
              label={t("Konvensi pekan Jumat", "Reporting week")}
              value={fridayWeekMode}
              options={FRIDAY_MODE_OPTIONS}
              onChange={(val) => {
                setFridayWeekMode(val as FridayWeekMode);
              }}
              disabled={busy}
              error={fieldErrors['fridayWeekMode']}
            />
          </div>

          <div className="form-section-box">
            <h3>{t("Privasi Halaman Publik (/m/:slug)", "Public page privacy (/m/:slug)")}</h3>
            <div className="field-check">
              <input
                id={`${prefix}-publicEnabled`}
                type="checkbox"
                checked={publicEnabled}
                disabled={busy}
                onChange={(e) => {
                  setPublicEnabled(e.currentTarget.checked);
                }}
              />
              <label htmlFor={`${prefix}-publicEnabled`}> {t("Aktifkan halaman publik jamaah", "Enable public page")} </label>
            </div>
            <div className="field-check">
              <input
                id={`${prefix}-publicShowCash`}
                type="checkbox"
                checked={publicShowCash}
                disabled={busy || !publicEnabled}
                onChange={(e) => {
                  setPublicShowCash(e.currentTarget.checked);
                }}
              />
              <label htmlFor={`${prefix}-publicShowCash`}> {t("Tampilkan ringkasan kas Jumat dan grafik kategori", "Show Friday summary and category charts")} </label>
            </div>
            <div className="field-check">
              <input
                id={`${prefix}-publicShowTargets`}
                type="checkbox"
                checked={publicShowTargets}
                disabled={busy || !publicEnabled}
                onChange={(e) => {
                  setPublicShowTargets(e.currentTarget.checked);
                }}
              />
              <label htmlFor={`${prefix}-publicShowTargets`}> {t("Tampilkan progres target dana publik", "Show public fundraising progress")} </label>
            </div>
            <div className="field-check">
              <input
                id={`${prefix}-publicShowSchedules`}
                type="checkbox"
                checked={publicShowSchedules}
                disabled={busy || !publicEnabled}
                onChange={(e) => {
                  setPublicShowSchedules(e.currentTarget.checked);
                }}
              />
              <label htmlFor={`${prefix}-publicShowSchedules`}> {t("Tampilkan jadwal khatib, kajian & pengumuman di halaman publik", "Show speakers, schedules and announcements")} </label>
            </div>
            <div className="field-check">
              <input
                id={`${prefix}-publicShowSeasonal`}
                type="checkbox"
                checked={publicShowSeasonal}
                disabled={busy || !publicEnabled}
                aria-describedby={`${prefix}-publicShowSeasonal-hint`}
                onChange={(e) => {
                  setPublicShowSeasonal(e.currentTarget.checked);
                }}
              />
              <label htmlFor={`${prefix}-publicShowSeasonal`}> {t("Tampilkan total rekap Zakat & Kurban di halaman publik", "Show public zakat and Qurban totals")} </label>
              <p id={`${prefix}-publicShowSeasonal-hint`} className="field-hint"> {t("Hanya angka total agregat yang tampil. Nama muzaki, mustahik, dan peserta kurban selalu dijaga privat.", "Only totals are public. Names and private details remain hidden.")} </p>
            </div>
          </div>

          <div className="form-section-box">
            <h3>{t("Logo Masjid (Maksimal 100 KB)", "Mosque logo (up to 100 KB)")}</h3>
            <div className="field">
              <label htmlFor={`${prefix}-logoFile`}>{t("Unggah logo (PNG, JPEG, WebP)", "Upload logo (PNG, JPEG, WebP)")}</label>
              <input
                id={`${prefix}-logoFile`}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                disabled={busy || logoBusy}
                onChange={(e) => {
                  void handleLogoFile(e);
                }}
              />
              <p className="field-hint"> {t("Dikompres otomatis di perangkat sebelum dikirim ke server.", "Compressed locally before upload.")} </p>
              {fieldErrors['logoDataUrl'] !== undefined ? (
                <p className="field-error">{fieldErrors['logoDataUrl']}</p>
              ) : null}
            </div>
            {logoDataUrl !== null ? (
              <div className="media-preview-row">
                <img
                  src={logoDataUrl}
                  alt={`Pratinjau logo ${name || masjid.name}`}
                  className="masjid-media-preview"
                />
                <div className="media-preview-meta">
                  <span className="muted">{formatKbLabel(logoDataUrl)}</span>
                  <button
                    type="button"
                    className="button-secondary button-compact"
                    disabled={busy}
                    onClick={() => {
                      setLogoDataUrl(null);
                    }}
                  > {t("Hapus Logo", "Remove logo")} </button>
                </div>
              </div>
            ) : null}
          </div>

          <div className="form-section-box">
            <h3>{t("QRIS Donasi Masjid (Maksimal 100 KB)", "Donation QRIS (up to 100 KB)")}</h3>
            <div className="field">
              <label htmlFor={`${prefix}-qrisFile`}>{t("Unggah gambar QRIS (PNG, JPEG, WebP)", "Upload QRIS (PNG, JPEG, WebP)")}</label>
              <input
                id={`${prefix}-qrisFile`}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                disabled={busy || qrisBusy}
                onChange={(e) => {
                  void handleQrisFile(e);
                }}
              />
              <p className="field-hint"> {t("Dikompres otomatis menjadi WebP/PNG maks 100 KB agar tetap tajam dipindai.", "Compressed automatically to WebP or PNG up to 100 KB.")} </p>
              {fieldErrors['qrisDataUrl'] !== undefined ? (
                <p className="field-error">{fieldErrors['qrisDataUrl']}</p>
              ) : null}
            </div>
            {qrisDataUrl !== null ? (
              <div className="media-preview-row">
                <img
                  src={qrisDataUrl}
                  alt={t("Pratinjau QRIS donasi masjid", "QRIS preview")}
                  className="masjid-qris-preview"
                />
                <div className="media-preview-meta">
                  <span className="muted">{formatKbLabel(qrisDataUrl)}</span>
                  <button
                    type="button"
                    className="button-secondary button-compact"
                    disabled={busy}
                    onClick={() => {
                      setQrisDataUrl(null);
                    }}
                  > {t("Hapus QRIS", "Remove QRIS")} </button>
                </div>
              </div>
            ) : null}

            <TextField
              id={`${prefix}-qrisLabel`}
              label={t("Keterangan / NMID QRIS (opsional)", "Description / QRIS NMID (optional)")}
              value={qrisLabel}
              onChange={setQrisLabel}
              placeholder={t("Contoh: QRIS Resmi Masjid Al-Ikhlas", "Example: Official mosque QRIS")}
              disabled={busy}
              error={fieldErrors['qrisLabel']}
            />
          </div>

          <button
            type="submit"
            className="button-primary"
            disabled={busy || logoBusy || qrisBusy}
          >
            {busy ? t("Menyimpan...", "Saving...") : t("Simpan Pengaturan", "Save settings")}
          </button>
        </form>
      </section>

      {copyFallbackUrl !== null ? (
        <CopyFallbackModal
          title={t("Salin Tautan Publik", "Copy public link")}
          description="Salin alamat halaman publik masjid di bawah ini:"
          value={copyFallbackUrl}
          fieldLabel="Tautan halaman publik"
          onClose={() => {
            setCopyFallbackUrl(null);
          }}
        />
      ) : null}
    </div>
  );
}
