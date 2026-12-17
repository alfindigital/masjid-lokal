import { useState, type SubmitEvent } from 'react';
import type { TimeZone } from '../../../domain/model';
import { isLocalDate, textLength } from '../../../domain/primitives';
import type { MasjidDto } from '../../../shared/contracts';
import { apiClient } from '../../api/client';
import { FormAlert, SelectField, TextField, type SelectOption, type SummaryItem } from '../../ui/fields';
import { todayIn } from '../../ui/format';
import { BrandMark } from '../../ui/icons';

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const RESERVED_SLUGS = new Set(['api', 'auth', 'gabung', 'masjid', 'admin', 'tv', 'm']);

const TIME_ZONE_OPTIONS: readonly SelectOption[] = [
  { value: 'Asia/Jakarta', label: 'WIB (Asia/Jakarta)' },
  { value: 'Asia/Makassar', label: 'WITA (Asia/Makassar)' },
  { value: 'Asia/Jayapura', label: 'WIT (Asia/Jayapura)' },
];

import { slugifyMasjidName } from './slug';

export { slugifyMasjidName };

interface CreateMasjidPageProps {
  userName: string;
  canCancel: boolean;
  onCancel?: () => void;
  onCreated: (masjid: MasjidDto) => Promise<void> | void;
  onLogout: () => Promise<void>;
}

export function CreateMasjidPage({
  userName,
  canCancel,
  onCancel,
  onCreated,
  onLogout,
}: CreateMasjidPageProps) {
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugEdited, setSlugEdited] = useState(false);
  const [city, setCity] = useState('');
  const [address, setAddress] = useState('');
  const [timeZone, setTimeZone] = useState<TimeZone>('Asia/Jakarta');
  const [startDate, setStartDate] = useState(() => todayIn('Asia/Jakarta'));
  const [startDateEdited, setStartDateEdited] = useState(false);
  const [busy, setBusy] = useState(false);
  const [alertMessage, setAlertMessage] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  function handleNameChange(nextName: string) {
    setName(nextName);
    if (!slugEdited) {
      setSlug(slugifyMasjidName(nextName));
    }
  }

  function handleSlugChange(nextSlug: string) {
    setSlugEdited(true);
    setSlug(nextSlug.toLowerCase());
  }

  function handleTimeZoneChange(nextZoneValue: string) {
    const nextZone = nextZoneValue as TimeZone;
    setTimeZone(nextZone);
    if (!startDateEdited) {
      setStartDate(todayIn(nextZone));
    }
  }

  function handleStartDateChange(nextDate: string) {
    setStartDateEdited(true);
    setStartDate(nextDate);
  }

  async function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;

    const trimmedName = name.trim();
    const trimmedSlug = slug.trim();
    const trimmedCity = city.trim();
    const trimmedAddress = address.trim();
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
    if (!isLocalDate(startDate.trim())) {
      localErrors['startDate'] = 'Tanggal mulai pembukuan harus berformat YYYY-MM-DD yang valid.';
    }

    if (Object.keys(localErrors).length > 0) {
      setFieldErrors(localErrors);
      setAlertMessage('Periksa kembali data masjid di bawah ini.');
      return;
    }

    setBusy(true);
    setAlertMessage(null);
    setFieldErrors({});

    try {
      const result = await apiClient.createMasjid({
        name: trimmedName,
        slug: trimmedSlug,
        city: trimmedCity,
        address: trimmedAddress,
        timeZone,
        startDate: startDate.trim(),
      });

      if (!result.ok) {
        const nextErrors = { ...(result.error.fieldErrors ?? {}) };
        if (result.error.code === 'SLUG_TAKEN' && nextErrors['slug'] === undefined) {
          nextErrors['slug'] = result.error.message;
        }
        setAlertMessage(result.error.message);
        setFieldErrors(nextErrors);
        return;
      }

      await onCreated(result.data);
    } finally {
      setBusy(false);
    }
  }

  const summaryItems: SummaryItem[] = Object.entries(fieldErrors).map(([field, text]) => ({
    fieldId: `masjid-${field}`,
    text,
  }));

  return (
    <main className="shell">
      <header className="shell-head">
        <BrandMark />
        <h1>Buat Masjid Baru</h1>
        <p className="shell-subtitle">
          Siapkan ruang kas, laporan Jumat, dan halaman transparansi untuk masjid Anda.
        </p>
      </header>

      <section className="panel" aria-label="Formulir buat masjid">
        <div className="account-strip">
          <span>
            Masuk sebagai <strong>{userName}</strong>
          </span>
          {canCancel && onCancel !== undefined ? (
            <button
              type="button"
              className="button-secondary button-compact"
              disabled={busy}
              onClick={onCancel}
            >
              Batal
            </button>
          ) : (
            <button
              type="button"
              className="button-secondary button-compact"
              disabled={busy}
              onClick={() => {
                void onLogout();
              }}
            >
              Keluar
            </button>
          )}
        </div>

        <FormAlert message={alertMessage} items={summaryItems} />

        <form className="form" noValidate onSubmit={(e) => void handleSubmit(e)}>
          <TextField
            id="masjid-name"
            label="Nama masjid"
            value={name}
            onChange={handleNameChange}
            placeholder="Contoh: Masjid Al-Ikhlas"
            required
            disabled={busy}
            error={fieldErrors['name']}
          />

          <TextField
            id="masjid-slug"
            label="Tautan publik (slug)"
            value={slug}
            onChange={handleSlugChange}
            placeholder="masjid-al-ikhlas"
            required
            disabled={busy}
            hint={`Alamat halaman jamaah: /m/${slug.trim() || 'nama-masjid'}`}
            error={fieldErrors['slug']}
          />

          <TextField
            id="masjid-city"
            label="Kota / Kabupaten (opsional)"
            value={city}
            onChange={setCity}
            placeholder="Contoh: Bekasi"
            disabled={busy}
            error={fieldErrors['city']}
          />

          <TextField
            id="masjid-address"
            label="Alamat lengkap (opsional)"
            value={address}
            onChange={setAddress}
            placeholder="Jl. Masjid No. 1, Kelurahan..."
            multiline
            disabled={busy}
            error={fieldErrors['address']}
          />

          <div className="field-row">
            <SelectField
              id="masjid-timeZone"
              label="Zona waktu"
              value={timeZone}
              options={TIME_ZONE_OPTIONS}
              onChange={handleTimeZoneChange}
              disabled={busy}
              error={fieldErrors['timeZone']}
            />

            <TextField
              id="masjid-startDate"
              label="Mulai pembukuan"
              type="date"
              value={startDate}
              onChange={handleStartDateChange}
              required
              disabled={busy}
              error={fieldErrors['startDate']}
            />
          </div>

          <button type="submit" className="button-primary" disabled={busy}>
            {busy ? 'Menyimpan masjid...' : 'Buat masjid & mulai'}
          </button>
        </form>
      </section>
    </main>
  );
}
