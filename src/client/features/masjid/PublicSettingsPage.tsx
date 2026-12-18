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
  { value: 'sat_fri', label: 'Sabtu - Jumat (berakhir hari Jumat)' },
  { value: 'fri_thu', label: 'Jumat - Kamis (berakhir hari Kamis)' },
];

function formatKbLabel(dataUrl: string | null): string {
  if (dataUrl === null) return '';
  const bytes = decodedDataUrlBytes(dataUrl);
  if (bytes === null) return 'Gambar tersimpan';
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

  const publicPath = `/m/${encodeURIComponent(masjid.slug)}`;
  const publicFullUrl =
    typeof window !== 'undefined' ? `${window.location.origin}${publicPath}` : publicPath;

  async function handleCopyLink() {
    const copied = await writeClipboard(publicFullUrl);
    if (copied) {
      setStatusMessage('Tautan halaman publik disalin ke papan klip.');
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
      const message = err instanceof Error ? err.message : 'Logo gagal diproses.';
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
      const message = err instanceof Error ? err.message : 'Gambar QRIS gagal diproses.';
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
      localErrors['name'] = 'Nama masjid harus diisi antara 2 hingga 120 karakter.';
    }
    if (trimmedSlug.length < 3 || trimmedSlug.length > 64) {
      localErrors['slug'] = 'Slug masjid harus terdiri dari 3 hingga 64 karakter.';
    } else if (!SLUG_PATTERN.test(trimmedSlug)) {
      localErrors['slug'] = 'Slug hanya boleh berisi huruf kecil, angka, dan tanda hubung tunggal.';
    } else if (RESERVED_SLUGS.has(trimmedSlug)) {
      localErrors['slug'] = 'Slug tersebut dicadangkan oleh sistem. Pilih slug lain.';
    }
    if (textLength(trimmedCity) > 100) {
      localErrors['city'] = 'Nama kota maksimal 100 karakter.';
    }
    if (textLength(trimmedAddress) > 300) {
      localErrors['address'] = 'Alamat masjid maksimal 300 karakter.';
    }
    if (textLength(trimmedQrisLabel) > 120) {
      localErrors['qrisLabel'] = 'Label QRIS maksimal 120 karakter.';
    }

    if (Object.keys(localErrors).length > 0) {
      setFieldErrors(localErrors);
      setAlertMessage('Periksa kembali pengaturan masjid di bawah ini.');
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
      setStatusMessage('Tidak ada perubahan pengaturan untuk disimpan.');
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
      setStatusMessage('Pengaturan profil masjid dan halaman publik berhasil disimpan.');
    } finally {
      setBusy(false);
    }
  }

  const alertItems = buildAlertItems(prefix, fieldErrors);

  return (
    <div className="data-stack">
      <section className="panel" aria-label="Pengaturan publik, logo, dan QRIS">
        <div className="hub-page-head">
          <div>
            <h2>Halaman Publik, Logo & QRIS</h2>
            <p className="muted">
              Atur profil masjid, tautan transparansi jamaah, logo, serta QRIS infak.
            </p>
          </div>
          <button type="button" className="button-secondary button-compact" onClick={onBack}>
            Kembali
          </button>
        </div>

        <div className="invite-summary">
          <p className="hub-row-title">Tautan Halaman Publik</p>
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
              <span>Salin Link</span>
            </button>
            <button
              type="button"
              className="button-secondary button-compact"
              onClick={() => {
                onOpenPublicPage(masjid.slug);
              }}
            >
              Buka Halaman Publik
            </button>
          </div>
        </div>
      </section>

      <StatusBanner tone="success" message={statusMessage} />
      <FormAlert message={alertMessage} items={alertItems} />

      <section className="panel" aria-label="Formulir pengaturan masjid">
        <form className="form" noValidate onSubmit={(e) => void handleSubmit(e)}>
          <TextField
            id={`${prefix}-name`}
            label="Nama masjid"
            value={name}
            onChange={setName}
            required
            disabled={busy}
            error={fieldErrors['name']}
          />

          <TextField
            id={`${prefix}-slug`}
            label="Slug tautan publik"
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
            label="Kota / Kabupaten"
            value={city}
            onChange={setCity}
            disabled={busy}
            error={fieldErrors['city']}
          />

          <TextField
            id={`${prefix}-address`}
            label="Alamat masjid"
            value={address}
            onChange={setAddress}
            multiline
            disabled={busy}
            error={fieldErrors['address']}
          />

          <div className="field-row">
            <SelectField
              id={`${prefix}-timeZone`}
              label="Zona waktu"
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
              label="Konvensi pekan Jumat"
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
            <h3>Privasi Halaman Publik (/m/:slug)</h3>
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
              <label htmlFor={`${prefix}-publicEnabled`}>
                Aktifkan halaman publik jamaah
              </label>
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
              <label htmlFor={`${prefix}-publicShowCash`}>
                Tampilkan ringkasan kas Jumat dan grafik kategori
              </label>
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
              <label htmlFor={`${prefix}-publicShowTargets`}>
                Tampilkan progres target dana publik
              </label>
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
              <label htmlFor={`${prefix}-publicShowSchedules`}>
                Tampilkan jadwal khatib, kajian & pengumuman di halaman publik
              </label>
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
              <label htmlFor={`${prefix}-publicShowSeasonal`}>
                Tampilkan total rekap Zakat & Kurban di halaman publik
              </label>
              <p id={`${prefix}-publicShowSeasonal-hint`} className="field-hint">
                Hanya angka total agregat yang tampil. Nama muzaki, mustahik, dan peserta kurban
                selalu dijaga privat.
              </p>
            </div>
          </div>

          <div className="form-section-box">
            <h3>Logo Masjid (Maksimal 100 KB)</h3>
            <div className="field">
              <label htmlFor={`${prefix}-logoFile`}>Unggah logo (PNG, JPEG, WebP)</label>
              <input
                id={`${prefix}-logoFile`}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                disabled={busy || logoBusy}
                onChange={(e) => {
                  void handleLogoFile(e);
                }}
              />
              <p className="field-hint">
                Dikompres otomatis di perangkat sebelum dikirim ke server.
              </p>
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
                  >
                    Hapus Logo
                  </button>
                </div>
              </div>
            ) : null}
          </div>

          <div className="form-section-box">
            <h3>QRIS Donasi Masjid (Maksimal 100 KB)</h3>
            <div className="field">
              <label htmlFor={`${prefix}-qrisFile`}>Unggah gambar QRIS (PNG, JPEG, WebP)</label>
              <input
                id={`${prefix}-qrisFile`}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                disabled={busy || qrisBusy}
                onChange={(e) => {
                  void handleQrisFile(e);
                }}
              />
              <p className="field-hint">
                Dikompres otomatis menjadi WebP/PNG maks 100 KB agar tetap tajam dipindai.
              </p>
              {fieldErrors['qrisDataUrl'] !== undefined ? (
                <p className="field-error">{fieldErrors['qrisDataUrl']}</p>
              ) : null}
            </div>
            {qrisDataUrl !== null ? (
              <div className="media-preview-row">
                <img
                  src={qrisDataUrl}
                  alt="Pratinjau QRIS donasi masjid"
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
                  >
                    Hapus QRIS
                  </button>
                </div>
              </div>
            ) : null}

            <TextField
              id={`${prefix}-qrisLabel`}
              label="Keterangan / NMID QRIS (opsional)"
              value={qrisLabel}
              onChange={setQrisLabel}
              placeholder="Contoh: QRIS Resmi Masjid Al-Ikhlas"
              disabled={busy}
              error={fieldErrors['qrisLabel']}
            />
          </div>

          <button
            type="submit"
            className="button-primary"
            disabled={busy || logoBusy || qrisBusy}
          >
            {busy ? 'Menyimpan...' : 'Simpan Pengaturan'}
          </button>
        </form>
      </section>

      {copyFallbackUrl !== null ? (
        <CopyFallbackModal
          title="Salin Tautan Publik"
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
