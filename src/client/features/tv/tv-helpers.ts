import { locale } from '../../ui/i18n';
import { t } from '../../ui/i18n';
import type { LocalDate, TimeZone } from '../../../domain/model';
import {
  calculatePrayerTimes,
  findNextPrayer,
  INDONESIAN_CITY_PRESETS,
  type CityPreset,
  type NextPrayerCountdown,
  type ObligatoryPrayerKey,
  type PrayerTimesSchedule,
} from '../../../domain/prayer';
import type {
  PublicSeasonalAggregateDto,
  PublicTvDto,
  TvSettingsDto,
  TvTheme,
} from '../../../shared/contracts';
import type { TvSettingsInput } from '../../api/client';

export const TV_OFFSET_MIN_MINUTES = -60;
export const TV_OFFSET_MAX_MINUTES = 60;
export const TV_SLIDE_MIN_SECONDS = 5;
export const TV_SLIDE_MAX_SECONDS = 120;
export const DEFAULT_TV_SLIDE_SECONDS = 12;
export const TV_REFRESH_INTERVAL_MS = 300_000;

const DEFAULT_LATITUDE = -6.2088;
const DEFAULT_LONGITUDE = 106.8456;
const PRESET_MATCH_TOLERANCE_DEG = 0.0005;
const DECIMAL_INPUT_PATTERN = /^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)$/;
const SIGNED_INT_PATTERN = /^[+-]?\d+$/;
const UNSIGNED_INT_PATTERN = /^\d+$/;

const ZONE_SHORT_LABEL: Record<TimeZone, 'WIB' | 'WITA' | 'WIT'> = {
  'Asia/Jakarta': 'WIB',
  'Asia/Makassar': 'WITA',
  'Asia/Jayapura': 'WIT',
};

const VALID_TV_THEMES = new Set<string>(['dark_emerald', 'high_contrast_light']);

export const TV_THEME_OPTIONS: readonly { value: TvTheme; label: string }[] = [
  { value: 'dark_emerald', label: t("Hijau Gelap (Dark Emerald)", "Dark emerald") },
  { value: 'high_contrast_light', label: t("Terang Kontras Tinggi", "High contrast light") },
];

export interface LocalClockSnapshot {
  date: LocalDate;
  tomorrowDate: LocalDate;
  hours: number;
  minutes: number;
  seconds: number;
  secondsSinceMidnight: number;
  timeText: string;
  timeShortText: string;
  dateLabel: string;
  zoneShortLabel: 'WIB' | 'WITA' | 'WIT';
}

export interface TvPrayerCardItem {
  key: ObligatoryPrayerKey;
  label: string;
  time: string;
  isNext: boolean;
}

export interface TvPrayerDisplay {
  todaySchedule: PrayerTimesSchedule;
  tomorrowSchedule: PrayerTimesSchedule;
  nextPrayer: NextPrayerCountdown;
  obligatory: TvPrayerCardItem[];
  terbitTime: string;
}

export type TvSlideKind = 'cash' | 'schedules' | 'targets' | 'announcements' | 'welcome';

export interface TvSlide {
  id: TvSlideKind;
  kind: TvSlideKind;
  label: string;
}

export interface TvSettingsFormState {
  latitude: string;
  longitude: string;
  offsetSubuh: string;
  offsetDzuhur: string;
  offsetAshar: string;
  offsetMaghrib: string;
  offsetIsya: string;
  slideSeconds: string;
  showCash: boolean;
  showSchedules: boolean;
  showTargets: boolean;
  showAnnouncements: boolean;
  showQris: boolean;
  theme: TvTheme;
}

export type TvSettingsValidationResult =
  | { ok: true; input: TvSettingsInput }
  | { ok: false; fieldErrors: Record<string, string> };

export type TvSettingsLoadState =
  | { masjidId: string; status: 'ready'; data: TvSettingsDto }
  | { masjidId: string; status: 'error'; errorMessage: string };

export interface TvSettingsReadySnapshot {
  masjidId: string;
  data: TvSettingsDto;
}

export interface ResolvedTvSettingsView {
  readySettings: TvSettingsDto | null;
  isInitialLoading: boolean;
  isRefreshing: boolean;
  errorMessage: string | null;
}

export function addDaysToLocalDate(date: LocalDate, days: number): LocalDate {
  const [yearPart, monthPart, dayPart] = date.split('-').map(Number);
  if (yearPart === undefined || monthPart === undefined || dayPart === undefined) {
    return date;
  }
  const shifted = new Date(Date.UTC(yearPart, monthPart - 1, dayPart + days));
  const y = String(shifted.getUTCFullYear()).padStart(4, '0');
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function extractLocalClock(now: Date, timeZone: TimeZone): LocalClockSnapshot {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);

  const part = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((item) => item.type === type)?.value ?? '00';

  const date: LocalDate = `${part('year')}-${part('month')}-${part('day')}`;
  const tomorrowDate = addDaysToLocalDate(date, 1);
  const rawHours = Number(part('hour'));
  const hours = Number.isFinite(rawHours) ? ((Math.trunc(rawHours) % 24) + 24) % 24 : 0;
  const rawMinutes = Number(part('minute'));
  const minutes = Number.isFinite(rawMinutes) ? Math.max(0, Math.min(59, Math.trunc(rawMinutes))) : 0;
  const rawSeconds = Number(part('second'));
  const seconds = Number.isFinite(rawSeconds) ? Math.max(0, Math.min(59, Math.trunc(rawSeconds))) : 0;
  const secondsSinceMidnight = hours * 3600 + minutes * 60 + seconds;

  const hh = String(hours).padStart(2, '0');
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');

  const dateLabel = new Intl.DateTimeFormat(locale, {
    timeZone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  })
    .format(now)
    .replace(/\s+/g, ' ');

  return {
    date,
    tomorrowDate,
    hours,
    minutes,
    seconds,
    secondsSinceMidnight,
    timeText: `${hh}:${mm}:${ss}`,
    timeShortText: `${hh}:${mm}`,
    dateLabel,
    zoneShortLabel: ZONE_SHORT_LABEL[timeZone],
  };
}

export function formatCountdown(remainingSeconds: number): string {
  const safe = Number.isFinite(remainingSeconds) ? Math.max(0, Math.trunc(remainingSeconds)) : 0;
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function sanitizeCoordinate(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value) || value < min || value > max) {
    return fallback;
  }
  return value === 0 ? 0 : value;
}

function sanitizeOffset(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const rounded = Math.trunc(value);
  return Math.max(TV_OFFSET_MIN_MINUTES, Math.min(TV_OFFSET_MAX_MINUTES, rounded));
}

export function computeTvPrayerDisplay(
  tv: Pick<PublicTvDto, 'masjid' | 'settings'>,
  clock: LocalClockSnapshot,
): TvPrayerDisplay {
  const latitude = sanitizeCoordinate(tv.settings.latitude, -90, 90, DEFAULT_LATITUDE);
  const longitude = sanitizeCoordinate(tv.settings.longitude, -180, 180, DEFAULT_LONGITUDE);
  const offsets = {
    subuh: sanitizeOffset(tv.settings.offsetSubuh),
    dzuhur: sanitizeOffset(tv.settings.offsetDzuhur),
    ashar: sanitizeOffset(tv.settings.offsetAshar),
    maghrib: sanitizeOffset(tv.settings.offsetMaghrib),
    isya: sanitizeOffset(tv.settings.offsetIsya),
  };

  const todaySchedule = calculatePrayerTimes({
    date: clock.date,
    latitude,
    longitude,
    timeZone: tv.masjid.timeZone,
    offsets,
  });
  const tomorrowSchedule = calculatePrayerTimes({
    date: clock.tomorrowDate,
    latitude,
    longitude,
    timeZone: tv.masjid.timeZone,
    offsets,
  });
  const nextPrayer = findNextPrayer(todaySchedule, tomorrowSchedule, clock.secondsSinceMidnight);

  const obligatory: TvPrayerCardItem[] = [
    {
      key: 'subuh',
      label: todaySchedule.subuh.label,
      time: nextPrayer.isTomorrow ? tomorrowSchedule.subuh.time : todaySchedule.subuh.time,
      isNext: nextPrayer.key === 'subuh',
    },
    {
      key: 'dzuhur',
      label: todaySchedule.dzuhur.label,
      time: todaySchedule.dzuhur.time,
      isNext: nextPrayer.key === 'dzuhur',
    },
    {
      key: 'ashar',
      label: todaySchedule.ashar.label,
      time: todaySchedule.ashar.time,
      isNext: nextPrayer.key === 'ashar',
    },
    {
      key: 'maghrib',
      label: todaySchedule.maghrib.label,
      time: todaySchedule.maghrib.time,
      isNext: nextPrayer.key === 'maghrib',
    },
    {
      key: 'isya',
      label: todaySchedule.isya.label,
      time: todaySchedule.isya.time,
      isNext: nextPrayer.key === 'isya',
    },
  ];

  return {
    todaySchedule,
    tomorrowSchedule,
    nextPrayer,
    obligatory,
    terbitTime: todaySchedule.terbit.time,
  };
}

export function buildTvSlides(
  tv: Pick<
    PublicTvDto,
    'settings' | 'cash' | 'targets' | 'fridaySchedules' | 'regularStudies' | 'announcements'
  >,
): TvSlide[] {
  const slides: TvSlide[] = [];

  if (tv.settings.showCash && tv.cash !== null) {
    slides.push({ id: 'cash', kind: 'cash', label: t("Ringkasan Kas Jumat", "Friday cash summary") });
  }
  if (
    tv.settings.showSchedules &&
    (tv.fridaySchedules.length > 0 || tv.regularStudies.length > 0)
  ) {
    slides.push({ id: 'schedules', kind: 'schedules', label: t("Jadwal Khatib & Kajian", "Speakers and study groups") });
  }
  if (tv.settings.showTargets && tv.targets.length > 0) {
    slides.push({ id: 'targets', kind: 'targets', label: t("Progres Target Dana", "Fundraising progress") });
  }
  if (tv.settings.showAnnouncements && tv.announcements.length > 0) {
    slides.push({ id: 'announcements', kind: 'announcements', label: t("Pengumuman Masjid", "Mosque announcements") });
  }

  if (slides.length === 0) {
    slides.push({ id: 'welcome', kind: 'welcome', label: t("Informasi Masjid", "Mosque information") });
  }

  return slides;
}

export function resolveSlideIndex(currentIndex: number, totalSlides: number): number {
  if (totalSlides <= 0) return 0;
  return ((currentIndex % totalSlides) + totalSlides) % totalSlides;
}

export function sanitizeTvSlideSeconds(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return DEFAULT_TV_SLIDE_SECONDS;
  }
  const truncated = Math.trunc(raw);
  return Math.max(TV_SLIDE_MIN_SECONDS, Math.min(TV_SLIDE_MAX_SECONDS, truncated));
}

export function tvSettingsToFormState(dto: TvSettingsDto): TvSettingsFormState {
  return {
    latitude: String(dto.latitude),
    longitude: String(dto.longitude),
    offsetSubuh: String(dto.offsetSubuh),
    offsetDzuhur: String(dto.offsetDzuhur),
    offsetAshar: String(dto.offsetAshar),
    offsetMaghrib: String(dto.offsetMaghrib),
    offsetIsya: String(dto.offsetIsya),
    slideSeconds: String(dto.slideSeconds),
    showCash: dto.showCash,
    showSchedules: dto.showSchedules,
    showTargets: dto.showTargets,
    showAnnouncements: dto.showAnnouncements,
    showQris: dto.showQris,
    theme: dto.theme,
  };
}

export function applyCityPreset(
  form: TvSettingsFormState,
  preset: CityPreset,
): TvSettingsFormState {
  return {
    ...form,
    latitude: String(preset.latitude),
    longitude: String(preset.longitude),
  };
}

function parseStrictDecimal(raw: string): number | null {
  const trimmed = raw.trim();
  if (!DECIMAL_INPUT_PATTERN.test(trimmed)) return null;
  const parsed = Number(trimmed.replace(',', '.'));
  if (!Number.isFinite(parsed)) return null;
  return parsed === 0 ? 0 : parsed;
}

export function findMatchingCityPresetId(latitudeText: string, longitudeText: string): string | null {
  const lat = parseStrictDecimal(latitudeText);
  const lng = parseStrictDecimal(longitudeText);
  if (lat === null || lng === null) return null;

  for (const preset of INDONESIAN_CITY_PRESETS) {
    if (
      Math.abs(preset.latitude - lat) <= PRESET_MATCH_TOLERANCE_DEG &&
      Math.abs(preset.longitude - lng) <= PRESET_MATCH_TOLERANCE_DEG
    ) {
      return preset.id;
    }
  }
  return null;
}

function parseOffsetField(
  raw: string,
  fieldKey: string,
  label: string,
  fieldErrors: Record<string, string>,
): number | null {
  const trimmed = raw.trim();
  if (!SIGNED_INT_PATTERN.test(trimmed)) {
    fieldErrors[fieldKey] = `${label} harus berupa bilangan bulat antara -60 hingga 60 menit.`;
    return null;
  }
  const value = Number(trimmed);
  if (
    !Number.isSafeInteger(value) ||
    value < TV_OFFSET_MIN_MINUTES ||
    value > TV_OFFSET_MAX_MINUTES
  ) {
    fieldErrors[fieldKey] = `${label} harus berupa bilangan bulat antara -60 hingga 60 menit.`;
    return null;
  }
  return value === 0 ? 0 : value;
}

export function validateTvSettingsForm(form: TvSettingsFormState): TvSettingsValidationResult {
  const fieldErrors: Record<string, string> = {};

  const latitude = parseStrictDecimal(form.latitude);
  if (latitude === null || latitude < -90 || latitude > 90) {
    fieldErrors['latitude'] = t("Lintang (latitude) harus berupa angka antara -90 hingga 90.", "Latitude must be between -90 and 90.");
  }

  const longitude = parseStrictDecimal(form.longitude);
  if (longitude === null || longitude < -180 || longitude > 180) {
    fieldErrors['longitude'] = t("Bujur (longitude) harus berupa angka antara -180 hingga 180.", "Longitude must be between -180 and 180.");
  }

  const offsetSubuh = parseOffsetField(form.offsetSubuh, 'offsetSubuh', t("Koreksi Subuh", "Fajr adjustment"), fieldErrors);
  const offsetDzuhur = parseOffsetField(
    form.offsetDzuhur,
    'offsetDzuhur',
    t("Koreksi Dzuhur", "Dhuhr adjustment"),
    fieldErrors,
  );
  const offsetAshar = parseOffsetField(form.offsetAshar, 'offsetAshar', t("Koreksi Ashar", "Asr adjustment"), fieldErrors);
  const offsetMaghrib = parseOffsetField(
    form.offsetMaghrib,
    'offsetMaghrib',
    t("Koreksi Maghrib", "Maghrib adjustment"),
    fieldErrors,
  );
  const offsetIsya = parseOffsetField(form.offsetIsya, 'offsetIsya', t("Koreksi Isya", "Isha adjustment"), fieldErrors);

  const slideRaw = form.slideSeconds.trim();
  let slideSeconds: number | null = null;
  if (!UNSIGNED_INT_PATTERN.test(slideRaw)) {
    fieldErrors['slideSeconds'] =
      t("Durasi slide harus bilangan bulat antara 5 hingga 120 detik.", "Choose 5 to 120 whole seconds.");
  } else {
    const parsedSlide = Number(slideRaw);
    if (
      !Number.isSafeInteger(parsedSlide) ||
      parsedSlide < TV_SLIDE_MIN_SECONDS ||
      parsedSlide > TV_SLIDE_MAX_SECONDS
    ) {
      fieldErrors['slideSeconds'] =
        t("Durasi slide harus bilangan bulat antara 5 hingga 120 detik.", "Choose 5 to 120 whole seconds.");
    } else {
      slideSeconds = parsedSlide;
    }
  }

  if (!VALID_TV_THEMES.has(form.theme)) {
    fieldErrors['theme'] = t("Pilih tema layar TV yang tersedia.", "Choose a valid theme.");
  }

  if (
    Object.keys(fieldErrors).length > 0 ||
    latitude === null ||
    longitude === null ||
    offsetSubuh === null ||
    offsetDzuhur === null ||
    offsetAshar === null ||
    offsetMaghrib === null ||
    offsetIsya === null ||
    slideSeconds === null
  ) {
    return { ok: false, fieldErrors };
  }

  return {
    ok: true,
    input: {
      latitude,
      longitude,
      calcMethod: 'kemenag',
      offsetSubuh,
      offsetDzuhur,
      offsetAshar,
      offsetMaghrib,
      offsetIsya,
      slideSeconds,
      showCash: form.showCash,
      showSchedules: form.showSchedules,
      showTargets: form.showTargets,
      showAnnouncements: form.showAnnouncements,
      showQris: form.showQris,
      theme: form.theme,
    },
  };
}

export function previewPrayerTimesFromForm(
  form: TvSettingsFormState,
  timeZone: TimeZone,
  date: LocalDate,
): PrayerTimesSchedule | null {
  const latitude = parseStrictDecimal(form.latitude);
  const longitude = parseStrictDecimal(form.longitude);
  if (
    latitude === null ||
    latitude < -90 ||
    latitude > 90 ||
    longitude === null ||
    longitude < -180 ||
    longitude > 180
  ) {
    return null;
  }

  const offsetErrors: Record<string, string> = {};
  const subuh = parseOffsetField(form.offsetSubuh, 'offsetSubuh', t("Koreksi Subuh", "Fajr adjustment"), offsetErrors);
  const dzuhur = parseOffsetField(form.offsetDzuhur, 'offsetDzuhur', t("Koreksi Dzuhur", "Dhuhr adjustment"), offsetErrors);
  const ashar = parseOffsetField(form.offsetAshar, 'offsetAshar', t("Koreksi Ashar", "Asr adjustment"), offsetErrors);
  const maghrib = parseOffsetField(
    form.offsetMaghrib,
    'offsetMaghrib',
    t("Koreksi Maghrib", "Maghrib adjustment"),
    offsetErrors,
  );
  const isya = parseOffsetField(form.offsetIsya, 'offsetIsya', t("Koreksi Isya", "Isha adjustment"), offsetErrors);

  if (
    subuh === null ||
    dzuhur === null ||
    ashar === null ||
    maghrib === null ||
    isya === null
  ) {
    return null;
  }

  try {
    return calculatePrayerTimes({
      date,
      latitude,
      longitude,
      timeZone,
      offsets: { subuh, dzuhur, ashar, maghrib, isya },
    });
  } catch {
    return null;
  }
}

export function resolveTvSettingsView(params: {
  masjidId: string;
  loadState: TvSettingsLoadState | null;
  lastReady: TvSettingsReadySnapshot | null;
}): ResolvedTvSettingsView {
  const scopedLoad = params.loadState?.masjidId === params.masjidId ? params.loadState : null;
  const activeReady = scopedLoad?.status === 'ready' ? scopedLoad.data : null;
  const preservedReady =
    activeReady === null && params.lastReady?.masjidId === params.masjidId
      ? params.lastReady.data
      : null;
  const readySettings = activeReady ?? preservedReady;
  const errorMessage = scopedLoad?.status === 'error' ? scopedLoad.errorMessage : null;

  return {
    readySettings,
    isInitialLoading: scopedLoad === null && readySettings === null,
    isRefreshing: scopedLoad === null && readySettings !== null,
    errorMessage,
  };
}

export function hasPublicSeasonalContent(
  seasonal: PublicSeasonalAggregateDto | null | undefined,
): boolean {
  if (seasonal === null || seasonal === undefined) return false;
  return seasonal.zakat !== null || seasonal.qurban !== null;
}
