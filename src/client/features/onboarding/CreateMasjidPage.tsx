import { t, locale } from '../../ui/i18n';
import { CURRENCIES, type Currency, formatMoney } from '../../../domain/money';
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
  const [currency, setCurrency] = useState<Currency>('IDR');
  const [confirmed, setConfirmed] = useState(false);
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
    if (!isLocalDate(startDate.trim())) {
      localErrors['startDate'] = t("Tanggal mulai pembukuan harus berformat YYYY-MM-DD yang valid.", "Enter a valid start date in YYYY-MM-DD format.");
    }

    if (Object.keys(localErrors).length > 0) {
      setFieldErrors(localErrors);
      setAlertMessage(t("Periksa kembali data masjid di bawah ini.", "Check your mosque details below."));
      return;
    }

    if (currency !== 'IDR' && !confirmed) { setAlertMessage(t("Konfirmasi mata uang terlebih dahulu.", "Confirm the currency first.")); return; }
    setBusy(true);
    setAlertMessage(null);
    setFieldErrors({});

    try {
      const result = await apiClient.createMasjid({
        currency,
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
        <h1>{t("Buat Masjid Baru", "Create a mosque")}</h1>
        <p className="shell-subtitle">
          {t("Siapkan ruang kas, laporan Jumat, dan halaman transparansi untuk masjid Anda.", "Set up your ledger, Friday reports and public page.")}
        </p>
      </header>

      <section className="panel" aria-label={t("Formulir buat masjid", "Create mosque form")}>
        <div className="account-strip">
          <span>
            {t("Masuk sebagai", "Signed in as")} <strong>{userName}</strong>
          </span>
          {canCancel && onCancel !== undefined ? (
            <button
              type="button"
              className="button-secondary button-compact"
              disabled={busy}
              onClick={onCancel}
            > {t("Batal", "Cancel")} </button>
          ) : (
            <button
              type="button"
              className="button-secondary button-compact"
              disabled={busy}
              onClick={() => {
                void onLogout();
              }}
            > {t("Keluar", "Sign out")} </button>
          )}
        </div>

        <FormAlert message={alertMessage} items={summaryItems} />

        <form className="form" noValidate onSubmit={(e) => void handleSubmit(e)}>
          <TextField
            id="masjid-name"
            label={t("Nama masjid", "Mosque name")}
            value={name}
            onChange={handleNameChange}
            placeholder={t("Contoh: Masjid Al-Ikhlas", "Example: Al-Ikhlas Mosque")}
            required
            disabled={busy}
            error={fieldErrors['name']}
          />

          <TextField
            id="masjid-slug"
            label={t("Tautan publik (slug)", "Public link (slug)")}
            value={slug}
            onChange={handleSlugChange}
            placeholder="masjid-al-ikhlas"
            required
            disabled={busy}
            hint={`${t("Alamat halaman jamaah","Community page")}: /m/${slug.trim() || 'nama-masjid'}`}
            error={fieldErrors['slug']}
          />

          <TextField
            id="masjid-city"
            label={t("Kota / Kabupaten (opsional)", "City or district (optional)")}
            value={city}
            onChange={setCity}
            placeholder={t("Contoh: Bekasi", "Example: Bekasi")}
            disabled={busy}
            error={fieldErrors['city']}
          />

          <TextField
            id="masjid-address"
            label={t("Alamat lengkap (opsional)", "Street address (optional)")}
            value={address}
            onChange={setAddress}
            placeholder={t("Jl. Masjid No. 1, Kelurahan...", "Street address and district")}
            multiline
            disabled={busy}
            error={fieldErrors['address']}
          />

          <div className="field-row">
            <SelectField
              id="masjid-currency"
              label={t("Mata uang", "Currency")}
              value={currency}
              options={CURRENCIES.map(value => ({ value, label: value }))}
              onChange={value => { setCurrency(value as Currency); setConfirmed(false); }}
              disabled={busy}
            />
            <p>{t("Mata uang tidak bisa diubah setelah disimpan. Contoh", "Currency is permanent. Example")} {formatMoney(1250, currency, locale)}{t(". Zona waktu tersedia untuk Indonesia.", ". Only Indonesian time zones are available.")}</p>
            {currency !== 'IDR' && <label><input type="checkbox" checked={confirmed}
              onChange={event => { setConfirmed(event.target.checked); }} /> {t("Saya memilih", "I choose")} {currency} {t("untuk seluruh buku ini", "for this entire ledger")}</label>}
            <SelectField
              id="masjid-timeZone"
              label={t("Zona waktu", "Time zone")}
              value={timeZone}
              options={TIME_ZONE_OPTIONS}
              onChange={handleTimeZoneChange}
              disabled={busy}
              error={fieldErrors['timeZone']}
            />

            <TextField
              id="masjid-startDate"
              label={t("Mulai pembukuan", "Start date")}
              type="date"
              value={startDate}
              onChange={handleStartDateChange}
              required
              disabled={busy}
              error={fieldErrors['startDate']}
            />
          </div>

          <button type="submit" className="button-primary" disabled={busy}>
            {busy ? t("Menyimpan masjid...", "Saving mosque...") : t("Buat masjid & mulai", "Create mosque")}
          </button>
        </form>
      </section>
    </main>
  );
}
