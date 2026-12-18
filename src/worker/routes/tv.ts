import { Hono } from 'hono';
import type { PublicTvSettingsDto, TvSettingsDto, TvTheme } from '../../shared/contracts';
import { newId } from '../auth/crypto';
import { requireMasjidRole, requireUser, type WorkerAppEnv } from '../auth/middleware';
import { errorJson, okJson, readJsonObject } from '../lib/response';

const DEFAULT_LATITUDE = -6.2088;
const DEFAULT_LONGITUDE = 106.8456;
const DEFAULT_CALC_METHOD = 'kemenag' as const;
const DEFAULT_SLIDE_SECONDS = 12;
const DEFAULT_THEME: TvTheme = 'dark_emerald';

const MIN_OFFSET_MINUTES = -60;
const MAX_OFFSET_MINUTES = 60;
const MIN_SLIDE_SECONDS = 5;
const MAX_SLIDE_SECONDS = 120;
const VALID_TV_THEMES: readonly TvTheme[] = ['dark_emerald', 'high_contrast_light'];

export interface TvSettingsRow {
  masjid_id: string;
  latitude: number;
  longitude: number;
  calc_method: 'kemenag';
  offset_subuh: number;
  offset_dzuhur: number;
  offset_ashar: number;
  offset_maghrib: number;
  offset_isya: number;
  slide_seconds: number;
  show_cash: number;
  show_schedules: number;
  show_targets: number;
  show_announcements: number;
  show_qris: number;
  theme: TvTheme;
  updated_at: string;
}

export const TV_SETTINGS_COLUMNS = `masjid_id, latitude, longitude, calc_method,
  offset_subuh, offset_dzuhur, offset_ashar, offset_maghrib, offset_isya,
  slide_seconds, show_cash, show_schedules, show_targets,
  show_announcements, show_qris, theme, updated_at`;

export function toPublicTvSettingsDto(row: TvSettingsRow): PublicTvSettingsDto {
  return {
    latitude: row.latitude,
    longitude: row.longitude,
    calcMethod: row.calc_method,
    offsetSubuh: row.offset_subuh,
    offsetDzuhur: row.offset_dzuhur,
    offsetAshar: row.offset_ashar,
    offsetMaghrib: row.offset_maghrib,
    offsetIsya: row.offset_isya,
    slideSeconds: row.slide_seconds,
    showCash: row.show_cash === 1,
    showSchedules: row.show_schedules === 1,
    showTargets: row.show_targets === 1,
    showAnnouncements: row.show_announcements === 1,
    showQris: row.show_qris === 1,
    theme: row.theme,
    updatedAt: row.updated_at,
  };
}

export function toTvSettingsDto(row: TvSettingsRow): TvSettingsDto {
  return {
    masjidId: row.masjid_id,
    ...toPublicTvSettingsDto(row),
  };
}

export function defaultPublicTvSettingsDto(updatedAt: string): PublicTvSettingsDto {
  return {
    latitude: DEFAULT_LATITUDE,
    longitude: DEFAULT_LONGITUDE,
    calcMethod: DEFAULT_CALC_METHOD,
    offsetSubuh: 0,
    offsetDzuhur: 0,
    offsetAshar: 0,
    offsetMaghrib: 0,
    offsetIsya: 0,
    slideSeconds: DEFAULT_SLIDE_SECONDS,
    showCash: true,
    showSchedules: true,
    showTargets: true,
    showAnnouncements: true,
    showQris: true,
    theme: DEFAULT_THEME,
    updatedAt,
  };
}

export function defaultTvSettingsDto(masjidId: string, updatedAt: string): TvSettingsDto {
  return {
    masjidId,
    ...defaultPublicTvSettingsDto(updatedAt),
  };
}

function parseFiniteCoordinate(
  raw: unknown,
  fieldKey: 'latitude' | 'longitude',
  label: string,
  min: number,
  max: number,
  fieldErrors: Record<string, string>,
): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < min || raw > max) {
    fieldErrors[fieldKey] = `${label} harus berupa angka antara ${String(min)} hingga ${String(max)}.`;
    return null;
  }
  return raw === 0 ? 0 : raw;
}

function parseOptionalIntInRange(
  raw: unknown,
  defaultValue: number,
  fieldKey: string,
  label: string,
  min: number,
  max: number,
  fieldErrors: Record<string, string>,
): number | null {
  if (raw === undefined) return defaultValue;
  if (typeof raw !== 'number' || !Number.isSafeInteger(raw) || raw < min || raw > max) {
    fieldErrors[fieldKey] =
      `${label} harus bilangan bulat antara ${String(min)} hingga ${String(max)}.`;
    return null;
  }
  return raw === 0 ? 0 : raw;
}

function parseOptionalBoolean(
  raw: unknown,
  defaultValue: boolean,
  fieldKey: string,
  label: string,
  fieldErrors: Record<string, string>,
): boolean | null {
  if (raw === undefined) return defaultValue;
  if (typeof raw !== 'boolean') {
    fieldErrors[fieldKey] = `Nilai ${label} harus berupa boolean.`;
    return null;
  }
  return raw;
}

function parseCalcMethod(
  raw: unknown,
  fieldErrors: Record<string, string>,
): 'kemenag' | null {
  if (raw === undefined) return DEFAULT_CALC_METHOD;
  if (raw !== 'kemenag') {
    fieldErrors['calcMethod'] = "Metode hisab jadwal sholat harus 'kemenag'.";
    return null;
  }
  return raw;
}

function parseTheme(raw: unknown, fieldErrors: Record<string, string>): TvTheme | null {
  if (raw === undefined) return DEFAULT_THEME;
  if (typeof raw !== 'string' || !(VALID_TV_THEMES as readonly string[]).includes(raw)) {
    fieldErrors['theme'] = "Tema layar TV harus 'dark_emerald' atau 'high_contrast_light'.";
    return null;
  }
  return raw as TvTheme;
}

export function createTvRoutes(): Hono<WorkerAppEnv> {
  const routes = new Hono<WorkerAppEnv>();

  routes.get('/:id/tv-settings', requireUser, requireMasjidRole('ledger:read'), async (c) => {
    const masjidId = c.get('masjidId');

    const results = await c.env.DB.batch([
      c.env.DB.prepare('SELECT created_at FROM masjids WHERE id = ?').bind(masjidId),
      c.env.DB.prepare(
        `SELECT ${TV_SETTINGS_COLUMNS}
         FROM tv_settings
         WHERE masjid_id = ?`,
      ).bind(masjidId),
    ]);

    const masjidRow = (results[0]?.results[0] as { created_at: string } | undefined) ?? null;
    if (masjidRow === null) {
      return errorJson(c, 404, 'NOT_FOUND', 'Masjid tidak ditemukan.');
    }

    const tvRow = (results[1]?.results[0] as TvSettingsRow | undefined) ?? null;
    if (tvRow === null) {
      return okJson(c, defaultTvSettingsDto(masjidId, masjidRow.created_at), 200);
    }

    return okJson(c, toTvSettingsDto(tvRow), 200);
  });

  routes.put('/:id/tv-settings', requireUser, requireMasjidRole('tv:write'), async (c) => {
    const parsed = await readJsonObject(c);
    if (!parsed.ok) {
      return errorJson(c, 400, 'VALIDATION_ERROR', 'Format permintaan JSON tidak valid.');
    }

    const body = parsed.value;
    const fieldErrors: Record<string, string> = {};

    const latitude = parseFiniteCoordinate(
      body['latitude'],
      'latitude',
      'Lintang (latitude)',
      -90,
      90,
      fieldErrors,
    );
    const longitude = parseFiniteCoordinate(
      body['longitude'],
      'longitude',
      'Bujur (longitude)',
      -180,
      180,
      fieldErrors,
    );
    const calcMethod = parseCalcMethod(body['calcMethod'], fieldErrors);
    const offsetSubuh = parseOptionalIntInRange(
      body['offsetSubuh'],
      0,
      'offsetSubuh',
      'Koreksi menit Subuh',
      MIN_OFFSET_MINUTES,
      MAX_OFFSET_MINUTES,
      fieldErrors,
    );
    const offsetDzuhur = parseOptionalIntInRange(
      body['offsetDzuhur'],
      0,
      'offsetDzuhur',
      'Koreksi menit Dzuhur',
      MIN_OFFSET_MINUTES,
      MAX_OFFSET_MINUTES,
      fieldErrors,
    );
    const offsetAshar = parseOptionalIntInRange(
      body['offsetAshar'],
      0,
      'offsetAshar',
      'Koreksi menit Ashar',
      MIN_OFFSET_MINUTES,
      MAX_OFFSET_MINUTES,
      fieldErrors,
    );
    const offsetMaghrib = parseOptionalIntInRange(
      body['offsetMaghrib'],
      0,
      'offsetMaghrib',
      'Koreksi menit Maghrib',
      MIN_OFFSET_MINUTES,
      MAX_OFFSET_MINUTES,
      fieldErrors,
    );
    const offsetIsya = parseOptionalIntInRange(
      body['offsetIsya'],
      0,
      'offsetIsya',
      'Koreksi menit Isya',
      MIN_OFFSET_MINUTES,
      MAX_OFFSET_MINUTES,
      fieldErrors,
    );
    const slideSeconds = parseOptionalIntInRange(
      body['slideSeconds'],
      DEFAULT_SLIDE_SECONDS,
      'slideSeconds',
      'Durasi slide layar TV (detik)',
      MIN_SLIDE_SECONDS,
      MAX_SLIDE_SECONDS,
      fieldErrors,
    );
    const showCash = parseOptionalBoolean(
      body['showCash'],
      true,
      'showCash',
      'tampilkan kas di TV',
      fieldErrors,
    );
    const showSchedules = parseOptionalBoolean(
      body['showSchedules'],
      true,
      'showSchedules',
      'tampilkan jadwal di TV',
      fieldErrors,
    );
    const showTargets = parseOptionalBoolean(
      body['showTargets'],
      true,
      'showTargets',
      'tampilkan target dana di TV',
      fieldErrors,
    );
    const showAnnouncements = parseOptionalBoolean(
      body['showAnnouncements'],
      true,
      'showAnnouncements',
      'tampilkan pengumuman di TV',
      fieldErrors,
    );
    const showQris = parseOptionalBoolean(
      body['showQris'],
      true,
      'showQris',
      'tampilkan QRIS di TV',
      fieldErrors,
    );
    const theme = parseTheme(body['theme'], fieldErrors);

    if (
      Object.keys(fieldErrors).length > 0 ||
      latitude === null ||
      longitude === null ||
      calcMethod === null ||
      offsetSubuh === null ||
      offsetDzuhur === null ||
      offsetAshar === null ||
      offsetMaghrib === null ||
      offsetIsya === null ||
      slideSeconds === null ||
      showCash === null ||
      showSchedules === null ||
      showTargets === null ||
      showAnnouncements === null ||
      showQris === null ||
      theme === null
    ) {
      return errorJson(c, 400, 'VALIDATION_ERROR', 'Pengaturan layar TV tidak valid.', {
        fieldErrors,
      });
    }

    const masjidId = c.get('masjidId');
    const actorUserId = c.get('user').id;
    const updatedAt = new Date().toISOString();

    const row: TvSettingsRow = {
      masjid_id: masjidId,
      latitude,
      longitude,
      calc_method: calcMethod,
      offset_subuh: offsetSubuh,
      offset_dzuhur: offsetDzuhur,
      offset_ashar: offsetAshar,
      offset_maghrib: offsetMaghrib,
      offset_isya: offsetIsya,
      slide_seconds: slideSeconds,
      show_cash: showCash ? 1 : 0,
      show_schedules: showSchedules ? 1 : 0,
      show_targets: showTargets ? 1 : 0,
      show_announcements: showAnnouncements ? 1 : 0,
      show_qris: showQris ? 1 : 0,
      theme,
      updated_at: updatedAt,
    };

    const results = await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO tv_settings (
           masjid_id, latitude, longitude, calc_method,
           offset_subuh, offset_dzuhur, offset_ashar, offset_maghrib, offset_isya,
           slide_seconds, show_cash, show_schedules, show_targets,
           show_announcements, show_qris, theme, updated_at
         )
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
         WHERE EXISTS (SELECT 1 FROM masjids WHERE id = ?)
         ON CONFLICT(masjid_id) DO UPDATE SET
           latitude = excluded.latitude,
           longitude = excluded.longitude,
           calc_method = excluded.calc_method,
           offset_subuh = excluded.offset_subuh,
           offset_dzuhur = excluded.offset_dzuhur,
           offset_ashar = excluded.offset_ashar,
           offset_maghrib = excluded.offset_maghrib,
           offset_isya = excluded.offset_isya,
           slide_seconds = excluded.slide_seconds,
           show_cash = excluded.show_cash,
           show_schedules = excluded.show_schedules,
           show_targets = excluded.show_targets,
           show_announcements = excluded.show_announcements,
           show_qris = excluded.show_qris,
           theme = excluded.theme,
           updated_at = excluded.updated_at`,
      ).bind(
        row.masjid_id,
        row.latitude,
        row.longitude,
        row.calc_method,
        row.offset_subuh,
        row.offset_dzuhur,
        row.offset_ashar,
        row.offset_maghrib,
        row.offset_isya,
        row.slide_seconds,
        row.show_cash,
        row.show_schedules,
        row.show_targets,
        row.show_announcements,
        row.show_qris,
        row.theme,
        row.updated_at,
        masjidId,
      ),
      c.env.DB.prepare(
        `INSERT INTO audit_events (
           id, masjid_id, actor_user_id, module, action, entity_ids_json,
           reason, command_id, revision_after, created_at
         )
         SELECT ?, ?, ?, 'tv', 'upsert_tv_settings', ?, '', ?, NULL, ?
         WHERE EXISTS (SELECT 1 FROM tv_settings WHERE masjid_id = ?)`,
      ).bind(
        newId(),
        masjidId,
        actorUserId,
        JSON.stringify([masjidId]),
        newId(),
        updatedAt,
        masjidId,
      ),
    ]);

    const upsertRes = results[0];
    if (upsertRes === undefined || upsertRes.meta.changes === 0) {
      return errorJson(c, 404, 'NOT_FOUND', 'Masjid tidak ditemukan.');
    }

    return okJson(c, toTvSettingsDto(row), 200);
  });

  return routes;
}
