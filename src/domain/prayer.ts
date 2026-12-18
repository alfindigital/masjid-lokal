import type { LocalDate, TimeZone } from './model';
import { isLocalDate } from './primitives';

// Pure Wave 3 Kemenag RI local prayer-time calculator & countdown helper (FR-15).
// Zero DOM, React, Worker, D1, external API, or Node API dependencies.

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const MINUTES_PER_DAY = 1440;
const SECONDS_PER_DAY = 86_400;
const LOCAL_DATE_PARTS = /^(\d{4})-(\d{2})-(\d{2})$/;

// Kemenag RI standard calculation angles & ihtiyati safety margins (minutes)
const FAJR_ANGLE_DEG = 20;
const ISHA_ANGLE_DEG = 18;
const SUNRISE_SUNSET_DEPRESSION_DEG = 0.833;
const ASR_SHADOW_FACTOR = 1; // Shafi'i

const IHTIYATI_MINUTES = {
  subuh: 2,
  terbit: -2,
  dzuhur: 2,
  ashar: 2,
  maghrib: 2,
  isya: 2,
} as const;

export type PrayerKey = 'subuh' | 'terbit' | 'dzuhur' | 'ashar' | 'maghrib' | 'isya';
export type ObligatoryPrayerKey = 'subuh' | 'dzuhur' | 'ashar' | 'maghrib' | 'isya';

export interface CityPreset {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  timeZone: TimeZone;
}

export const INDONESIAN_CITY_PRESETS: readonly CityPreset[] = [
  { id: 'jakarta', name: 'Jakarta', latitude: -6.2088, longitude: 106.8456, timeZone: 'Asia/Jakarta' },
  { id: 'bandung', name: 'Bandung', latitude: -6.9175, longitude: 107.6191, timeZone: 'Asia/Jakarta' },
  { id: 'surabaya', name: 'Surabaya', latitude: -7.2575, longitude: 112.7521, timeZone: 'Asia/Jakarta' },
  { id: 'yogyakarta', name: 'Yogyakarta', latitude: -7.7956, longitude: 110.3695, timeZone: 'Asia/Jakarta' },
  { id: 'semarang', name: 'Semarang', latitude: -6.9667, longitude: 110.4167, timeZone: 'Asia/Jakarta' },
  { id: 'medan', name: 'Medan', latitude: 3.5952, longitude: 98.6722, timeZone: 'Asia/Jakarta' },
  { id: 'makassar', name: 'Makassar', latitude: -5.1477, longitude: 119.4327, timeZone: 'Asia/Makassar' },
  { id: 'denpasar', name: 'Denpasar', latitude: -8.6705, longitude: 115.2126, timeZone: 'Asia/Makassar' },
  { id: 'jayapura', name: 'Jayapura', latitude: -2.5916, longitude: 140.669, timeZone: 'Asia/Jayapura' },
] as const;

export interface PrayerOffsets {
  subuh?: number | undefined;
  dzuhur?: number | undefined;
  ashar?: number | undefined;
  maghrib?: number | undefined;
  isya?: number | undefined;
}

export interface PrayerCalculationInput {
  date: LocalDate;
  latitude: number;
  longitude: number;
  timeZone: TimeZone;
  offsets?: PrayerOffsets | undefined;
}

export interface PrayerTimeEntry {
  key: PrayerKey;
  label: string;
  time: string;
  minutes: number;
}

export interface PrayerTimesSchedule {
  date: LocalDate;
  timeZone: TimeZone;
  subuh: PrayerTimeEntry;
  terbit: PrayerTimeEntry;
  dzuhur: PrayerTimeEntry;
  ashar: PrayerTimeEntry;
  maghrib: PrayerTimeEntry;
  isya: PrayerTimeEntry;
}

export interface NextPrayerCountdown {
  key: ObligatoryPrayerKey;
  label: string;
  time: string;
  remainingSeconds: number;
  isTomorrow: boolean;
}

const PRAYER_LABELS: Record<PrayerKey, string> = {
  subuh: 'Subuh',
  terbit: 'Terbit',
  dzuhur: 'Dzuhur',
  ashar: 'Ashar',
  maghrib: 'Maghrib',
  isya: 'Isya',
};

/** Maps canonical Indonesian `TimeZone` values to fixed UTC hour offsets (no DST). */
export function timeZoneOffsetHours(timeZone: TimeZone): number {
  switch (timeZone) {
    case 'Asia/Jakarta':
      return 7;
    case 'Asia/Makassar':
      return 8;
    case 'Asia/Jayapura':
      return 9;
  }
}

function fixAngle(deg: number): number {
  const modded = deg % 360;
  return modded < 0 ? modded + 360 : modded;
}

function fixHour(hour: number): number {
  const modded = hour % 24;
  return modded < 0 ? modded + 24 : modded;
}

function sinDeg(deg: number): number {
  return Math.sin(deg * DEG_TO_RAD);
}

function cosDeg(deg: number): number {
  return Math.cos(deg * DEG_TO_RAD);
}

function tanDeg(deg: number): number {
  return Math.tan(deg * DEG_TO_RAD);
}

function julianDayAtZeroUt(date: LocalDate): number {
  const match = LOCAL_DATE_PARTS.exec(date);
  if (match === null || !isLocalDate(date)) {
    throw new RangeError(`Tanggal jadwal sholat tidak valid: ${date}`);
  }
  let year = Number(match[1]);
  let month = Number(match[2]);
  const day = Number(match[3]);

  if (month <= 2) {
    year -= 1;
    month += 12;
  }
  const a = Math.floor(year / 100);
  const b = 2 - a + Math.floor(a / 4);
  return Math.floor(365.25 * (year + 4716)) + Math.floor(30.6001 * (month + 1)) + day + b - 1524.5;
}

interface SolarPosition {
  declinationDeg: number;
  equationOfTimeHours: number;
}

/** Low-precision USNO solar ephemeris accurate to ~0.01 deg for prayer-time calculation. */
function solarPositionAtJd(jd: number): SolarPosition {
  const d = jd - 2451545.0;
  const g = fixAngle(357.529 + 0.98560028 * d);
  const q = fixAngle(280.459 + 0.98564736 * d);
  const lSun = fixAngle(q + 1.915 * sinDeg(g) + 0.02 * sinDeg(2 * g));
  const obliquity = 23.439 - 0.00000036 * d;

  const raDeg = Math.atan2(cosDeg(obliquity) * sinDeg(lSun), cosDeg(lSun)) * RAD_TO_DEG;
  const raHours = fixHour(raDeg / 15);
  const declinationDeg = Math.asin(sinDeg(obliquity) * sinDeg(lSun)) * RAD_TO_DEG;

  // Wrap difference cleanly into [-12, +12) across 0h/24h boundary
  const equationOfTimeHours = ((((q / 15 - raHours) % 24) + 36) % 24) - 12;

  return { declinationDeg, equationOfTimeHours };
}

function sunAngleHours(latitude: number, declinationDeg: number, altitudeDeg: number): number {
  const numerator = sinDeg(altitudeDeg) - sinDeg(latitude) * sinDeg(declinationDeg);
  const denominator = cosDeg(latitude) * cosDeg(declinationDeg);
  if (Math.abs(denominator) < 1e-12) {
    return 6;
  }
  const cosH = Math.max(-1, Math.min(1, numerator / denominator));
  return (Math.acos(cosH) * RAD_TO_DEG) / 15;
}

function asrAltitudeDeg(latitude: number, declinationDeg: number, shadowFactor: number): number {
  const diffDeg = Math.abs(latitude - declinationDeg);
  const shadow = shadowFactor + tanDeg(diffDeg);
  return Math.atan(1 / shadow) * RAD_TO_DEG;
}

function solarNoonLocalHours(
  jd0: number,
  longitude: number,
  tzHours: number,
  estLocalHour: number,
): number {
  const pos = solarPositionAtJd(jd0 + (estLocalHour - tzHours) / 24);
  return 12 + tzHours - longitude / 15 - pos.equationOfTimeHours;
}

function validateOffset(name: string, value: number | undefined): number {
  const offset = value ?? 0;
  if (!Number.isInteger(offset) || offset < -60 || offset > 60) {
    throw new RangeError(`Offset ${name} harus bilangan bulat antara -60 dan 60 menit.`);
  }
  return offset;
}

function buildEntry(key: PrayerKey, decimalHours: number, adjustmentMinutes: number): PrayerTimeEntry {
  const rawMinutes = Math.round(decimalHours * 60) + adjustmentMinutes;
  const minutes = ((rawMinutes % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  const hh = String(Math.floor(minutes / 60)).padStart(2, '0');
  const mm = String(minutes % 60).padStart(2, '0');
  return {
    key,
    label: PRAYER_LABELS[key],
    time: `${hh}:${mm}`,
    minutes,
  };
}

/**
 * Computes daily prayer times locally using Kemenag RI astronomical angles
 * (Subuh 20 deg, Isya 18 deg, Shafi'i Ashar 1x, Terbit/Maghrib 0.833 deg)
 * plus standard ihtiyati margins and masjid-configured minute offsets.
 */
export function calculatePrayerTimes(input: PrayerCalculationInput): PrayerTimesSchedule {
  if (!Number.isFinite(input.latitude) || input.latitude < -90 || input.latitude > 90) {
    throw new RangeError(`Latitude di luar rentang -90..90: ${String(input.latitude)}`);
  }
  if (!Number.isFinite(input.longitude) || input.longitude < -180 || input.longitude > 180) {
    throw new RangeError(`Longitude di luar rentang -180..180: ${String(input.longitude)}`);
  }

  const offsetSubuh = validateOffset('subuh', input.offsets?.subuh);
  const offsetDzuhur = validateOffset('dzuhur', input.offsets?.dzuhur);
  const offsetAshar = validateOffset('ashar', input.offsets?.ashar);
  const offsetMaghrib = validateOffset('maghrib', input.offsets?.maghrib);
  const offsetIsya = validateOffset('isya', input.offsets?.isya);

  const jd0 = julianDayAtZeroUt(input.date);
  const tzHours = timeZoneOffsetHours(input.timeZone);
  const { latitude, longitude } = input;

  // Two-pass ephemeris evaluation around approximate local prayer times
  const noonEst = solarNoonLocalHours(jd0, longitude, tzHours, 12);
  const noonPos = solarPositionAtJd(jd0 + (noonEst - tzHours) / 24);

  const estSubuh = noonEst - sunAngleHours(latitude, noonPos.declinationDeg, -FAJR_ANGLE_DEG);
  const estTerbit =
    noonEst - sunAngleHours(latitude, noonPos.declinationDeg, -SUNRISE_SUNSET_DEPRESSION_DEG);
  const estAshar =
    noonEst +
    sunAngleHours(
      latitude,
      noonPos.declinationDeg,
      asrAltitudeDeg(latitude, noonPos.declinationDeg, ASR_SHADOW_FACTOR),
    );
  const estMaghrib =
    noonEst + sunAngleHours(latitude, noonPos.declinationDeg, -SUNRISE_SUNSET_DEPRESSION_DEG);
  const estIsya = noonEst + sunAngleHours(latitude, noonPos.declinationDeg, -ISHA_ANGLE_DEG);

  const subuhPos = solarPositionAtJd(jd0 + (estSubuh - tzHours) / 24);
  const subuhNoon = 12 + tzHours - longitude / 15 - subuhPos.equationOfTimeHours;
  const subuhHours = subuhNoon - sunAngleHours(latitude, subuhPos.declinationDeg, -FAJR_ANGLE_DEG);

  const terbitPos = solarPositionAtJd(jd0 + (estTerbit - tzHours) / 24);
  const terbitNoon = 12 + tzHours - longitude / 15 - terbitPos.equationOfTimeHours;
  const terbitHours =
    terbitNoon - sunAngleHours(latitude, terbitPos.declinationDeg, -SUNRISE_SUNSET_DEPRESSION_DEG);

  const dzuhurHours = noonEst;

  const asharPos = solarPositionAtJd(jd0 + (estAshar - tzHours) / 24);
  const asharNoon = 12 + tzHours - longitude / 15 - asharPos.equationOfTimeHours;
  const asharHours =
    asharNoon +
    sunAngleHours(
      latitude,
      asharPos.declinationDeg,
      asrAltitudeDeg(latitude, asharPos.declinationDeg, ASR_SHADOW_FACTOR),
    );

  const maghribPos = solarPositionAtJd(jd0 + (estMaghrib - tzHours) / 24);
  const maghribNoon = 12 + tzHours - longitude / 15 - maghribPos.equationOfTimeHours;
  const maghribHours =
    maghribNoon + sunAngleHours(latitude, maghribPos.declinationDeg, -SUNRISE_SUNSET_DEPRESSION_DEG);

  const isyaPos = solarPositionAtJd(jd0 + (estIsya - tzHours) / 24);
  const isyaNoon = 12 + tzHours - longitude / 15 - isyaPos.equationOfTimeHours;
  const isyaHours = isyaNoon + sunAngleHours(latitude, isyaPos.declinationDeg, -ISHA_ANGLE_DEG);

  return {
    date: input.date,
    timeZone: input.timeZone,
    subuh: buildEntry('subuh', subuhHours, IHTIYATI_MINUTES.subuh + offsetSubuh),
    terbit: buildEntry('terbit', terbitHours, IHTIYATI_MINUTES.terbit),
    dzuhur: buildEntry('dzuhur', dzuhurHours, IHTIYATI_MINUTES.dzuhur + offsetDzuhur),
    ashar: buildEntry('ashar', asharHours, IHTIYATI_MINUTES.ashar + offsetAshar),
    maghrib: buildEntry('maghrib', maghribHours, IHTIYATI_MINUTES.maghrib + offsetMaghrib),
    isya: buildEntry('isya', isyaHours, IHTIYATI_MINUTES.isya + offsetIsya),
  };
}

/**
 * Finds the next obligatory prayer (`subuh`, `dzuhur`, `ashar`, `maghrib`, `isya`),
 * intentionally excluding `terbit` and wrapping past Isya to tomorrow's Subuh.
 */
export function findNextPrayer(
  todaySchedule: PrayerTimesSchedule,
  tomorrowSchedule: PrayerTimesSchedule,
  nowSecondsSinceMidnight: number,
): NextPrayerCountdown {
  if (
    !Number.isFinite(nowSecondsSinceMidnight) ||
    nowSecondsSinceMidnight < 0 ||
    nowSecondsSinceMidnight >= SECONDS_PER_DAY
  ) {
    throw new RangeError(
      `nowSecondsSinceMidnight harus antara 0 dan 86399: ${String(nowSecondsSinceMidnight)}`,
    );
  }

  const nowSec = Math.floor(nowSecondsSinceMidnight);
  const candidates: readonly { key: ObligatoryPrayerKey; entry: PrayerTimeEntry }[] = [
    { key: 'subuh', entry: todaySchedule.subuh },
    { key: 'dzuhur', entry: todaySchedule.dzuhur },
    { key: 'ashar', entry: todaySchedule.ashar },
    { key: 'maghrib', entry: todaySchedule.maghrib },
    { key: 'isya', entry: todaySchedule.isya },
  ];

  for (const candidate of candidates) {
    const targetSec = candidate.entry.minutes * 60;
    if (targetSec > nowSec) {
      return {
        key: candidate.key,
        label: candidate.entry.label,
        time: candidate.entry.time,
        remainingSeconds: targetSec - nowSec,
        isTomorrow: false,
      };
    }
  }

  return {
    key: 'subuh',
    label: tomorrowSchedule.subuh.label,
    time: tomorrowSchedule.subuh.time,
    remainingSeconds: SECONDS_PER_DAY - nowSec + tomorrowSchedule.subuh.minutes * 60,
    isTomorrow: true,
  };
}
