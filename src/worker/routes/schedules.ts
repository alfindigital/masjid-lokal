import { Hono, type Context } from 'hono';
import type { LocalDate } from '../../domain/model';
import { isLocalDate, textLength } from '../../domain/primitives';
import { isFridayDate, isValidClockTime } from '../../domain/schedule';
import type {
  AnnouncementDto,
  FridayScheduleDto,
  RegularStudyDto,
} from '../../shared/contracts';
import { newId } from '../auth/crypto';
import { requireMasjidRole, requireUser, type WorkerAppEnv } from '../auth/middleware';
import { errorJson, okJson, readJsonObject } from '../lib/response';

const PERSON_NAME_MAX = 120;
const TOPIC_MAX = 200;
const TITLE_MAX = 160;
const LOCATION_MAX = 160;
const BODY_MAX = 2000;
const NOTES_MAX = 500;

interface FridayScheduleRow {
  id: string;
  masjid_id: string;
  friday_date: LocalDate;
  khatib: string;
  imam: string;
  muazin: string;
  bilal: string;
  topic: string;
  notes: string;
  updated_by_user_id: string;
  updated_at: string;
}

interface RegularStudyRow {
  id: string;
  masjid_id: string;
  title: string;
  day_of_week: number;
  start_time: string;
  speaker: string;
  location: string;
  is_active: number;
  notes: string;
  updated_at: string;
}

interface AnnouncementRow {
  id: string;
  masjid_id: string;
  title: string;
  body: string;
  starts_at: LocalDate;
  ends_at: LocalDate | null;
  show_on_public: number;
  show_on_tv: number;
  created_by_user_id: string;
  created_at: string;
}

const FRIDAY_SCHEDULE_COLUMNS = `id, masjid_id, friday_date, khatib, imam, muazin, bilal,
  topic, notes, updated_by_user_id, updated_at`;

const REGULAR_STUDY_COLUMNS = `id, masjid_id, title, day_of_week, start_time, speaker,
  location, is_active, notes, updated_at`;

const ANNOUNCEMENT_COLUMNS = `id, masjid_id, title, body, starts_at, ends_at,
  show_on_public, show_on_tv, created_by_user_id, created_at`;

function toFridayScheduleDto(row: FridayScheduleRow): FridayScheduleDto {
  return {
    id: row.id,
    masjidId: row.masjid_id,
    fridayDate: row.friday_date,
    khatib: row.khatib,
    imam: row.imam,
    muazin: row.muazin,
    bilal: row.bilal,
    topic: row.topic,
    notes: row.notes,
    updatedByUserId: row.updated_by_user_id,
    updatedAt: row.updated_at,
  };
}

function toRegularStudyDto(row: RegularStudyRow): RegularStudyDto {
  return {
    id: row.id,
    masjidId: row.masjid_id,
    title: row.title,
    dayOfWeek: row.day_of_week,
    startTime: row.start_time,
    speaker: row.speaker,
    location: row.location,
    isActive: row.is_active === 1,
    notes: row.notes,
    updatedAt: row.updated_at,
  };
}

function toAnnouncementDto(row: AnnouncementRow): AnnouncementDto {
  return {
    id: row.id,
    masjidId: row.masjid_id,
    title: row.title,
    body: row.body,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    showOnPublic: row.show_on_public === 1,
    showOnTv: row.show_on_tv === 1,
    createdByUserId: row.created_by_user_id,
    createdAt: row.created_at,
  };
}

function parseRequiredText(
  raw: unknown,
  fieldKey: string,
  label: string,
  maxLen: number,
  fieldErrors: Record<string, string>,
): string | null {
  if (typeof raw !== 'string') {
    fieldErrors[fieldKey] = `${label} wajib diisi antara 1 hingga ${String(maxLen)} karakter.`;
    return null;
  }
  const trimmed = raw.trim();
  const len = textLength(trimmed);
  if (len < 1 || len > maxLen) {
    fieldErrors[fieldKey] = `${label} wajib diisi antara 1 hingga ${String(maxLen)} karakter.`;
    return null;
  }
  return trimmed;
}

function parseOptionalText(
  raw: unknown,
  fieldKey: string,
  label: string,
  maxLen: number,
  allowNull: boolean,
  fieldErrors: Record<string, string>,
): string | null {
  if (allowNull && raw === null) return '';
  if (typeof raw !== 'string') {
    fieldErrors[fieldKey] = `${label} harus berupa teks.`;
    return null;
  }
  const trimmed = raw.trim();
  if (textLength(trimmed) > maxLen) {
    fieldErrors[fieldKey] = `${label} maksimal ${String(maxLen)} karakter.`;
    return null;
  }
  return trimmed;
}

function parseRequiredLocalDate(
  raw: unknown,
  fieldKey: string,
  label: string,
  fieldErrors: Record<string, string>,
): LocalDate | null {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (!isLocalDate(trimmed)) {
    fieldErrors[fieldKey] = `${label} harus berformat YYYY-MM-DD yang valid.`;
    return null;
  }
  return trimmed;
}

function parseNullableLocalDate(
  raw: unknown,
  fieldKey: string,
  label: string,
  fieldErrors: Record<string, string>,
): LocalDate | null | undefined {
  if (raw === null) return null;
  if (typeof raw !== 'string' || !isLocalDate(raw.trim())) {
    fieldErrors[fieldKey] = `${label} harus berformat YYYY-MM-DD yang valid.`;
    return undefined;
  }
  return raw.trim();
}

function parseBooleanField(
  raw: unknown,
  fieldKey: string,
  label: string,
  fieldErrors: Record<string, string>,
): boolean | null {
  if (typeof raw !== 'boolean') {
    fieldErrors[fieldKey] = `Nilai ${label} harus berupa boolean.`;
    return null;
  }
  return raw;
}

function parseFridayDate(
  raw: unknown,
  fieldErrors: Record<string, string>,
): LocalDate | null {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (!isLocalDate(trimmed)) {
    fieldErrors['fridayDate'] = 'Tanggal Jumat harus berformat YYYY-MM-DD yang valid.';
    return null;
  }
  if (!isFridayDate(trimmed)) {
    fieldErrors['fridayDate'] = 'Tanggal jadwal Jumat harus jatuh pada hari Jumat.';
    return null;
  }
  return trimmed;
}

function parseDayOfWeek(
  raw: unknown,
  fieldErrors: Record<string, string>,
): number | null {
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 0 || raw > 6) {
    fieldErrors['dayOfWeek'] = 'Hari kajian harus bilangan bulat antara 0 hingga 6.';
    return null;
  }
  return raw;
}

function parseClockTime(
  raw: unknown,
  fieldErrors: Record<string, string>,
): string | null {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (!isValidClockTime(trimmed)) {
    fieldErrors['startTime'] = 'Jam mulai kajian harus berformat HH:MM yang valid.';
    return null;
  }
  return trimmed;
}

function buildConditionalAuditInsert(
  db: D1Database,
  params: {
    masjidId: string;
    actorUserId: string;
    action:
      | 'create_study'
      | 'update_study'
      | 'create_announcement'
      | 'update_announcement';
    entityId: string;
    createdAt: string;
    table: 'regular_studies' | 'announcements';
  },
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO audit_events (
         id, masjid_id, actor_user_id, module, action, entity_ids_json,
         reason, command_id, revision_after, created_at
       )
       SELECT ?, ?, ?, 'schedules', ?, ?, '', ?, NULL, ?
       WHERE EXISTS (
         SELECT 1 FROM ${params.table} WHERE id = ? AND masjid_id = ?
       )`,
    )
    .bind(
      newId(),
      params.masjidId,
      params.actorUserId,
      params.action,
      JSON.stringify([params.entityId]),
      newId(),
      params.createdAt,
      params.entityId,
      params.masjidId,
    );
}

async function deleteScheduleEntity(
  c: Context<WorkerAppEnv>,
  config: {
    table: 'friday_schedules' | 'regular_studies' | 'announcements';
    action: 'delete_friday_schedule' | 'delete_study' | 'delete_announcement';
    notFoundMessage: string;
    entityId: string;
  },
): Promise<Response> {
  const entityId = config.entityId.trim();
  if (entityId.length === 0) {
    return errorJson(c, 404, 'NOT_FOUND', config.notFoundMessage);
  }

  const masjidId = c.get('masjidId');
  const actorUserId = c.get('user').id;
  const nowIso = new Date().toISOString();

  // Insert audit conditionally BEFORE DELETE in a single atomic batch so 0-row deletes never log audits.
  const results = await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO audit_events (
         id, masjid_id, actor_user_id, module, action, entity_ids_json,
         reason, command_id, revision_after, created_at
       )
       SELECT ?, ?, ?, 'schedules', ?, ?, '', ?, NULL, ?
       WHERE EXISTS (
         SELECT 1 FROM ${config.table} WHERE id = ? AND masjid_id = ?
       )`,
    ).bind(
      newId(),
      masjidId,
      actorUserId,
      config.action,
      JSON.stringify([entityId]),
      newId(),
      nowIso,
      entityId,
      masjidId,
    ),
    c.env.DB.prepare(`DELETE FROM ${config.table} WHERE id = ? AND masjid_id = ?`).bind(
      entityId,
      masjidId,
    ),
  ]);

  const deleteResult = results[1];
  if (deleteResult === undefined || deleteResult.meta.changes === 0) {
    return errorJson(c, 404, 'NOT_FOUND', config.notFoundMessage);
  }

  return okJson(c, { deletedId: entityId }, 200);
}

export function createScheduleRoutes(): Hono<WorkerAppEnv> {
  const routes = new Hono<WorkerAppEnv>();

  // --- Friday Schedules ---

  routes.get('/:id/friday-schedules', requireUser, requireMasjidRole('ledger:read'), async (c) => {
    const fieldErrors: Record<string, string> = {};
    const fromRaw = c.req.query('from')?.trim() ?? '';
    const toRaw = c.req.query('to')?.trim() ?? '';
    const hasFrom = fromRaw.length > 0;
    const hasTo = toRaw.length > 0;

    if (hasFrom && !isLocalDate(fromRaw)) {
      fieldErrors['from'] = 'Tanggal awal harus berformat YYYY-MM-DD yang valid.';
    }
    if (hasTo && !isLocalDate(toRaw)) {
      fieldErrors['to'] = 'Tanggal akhir harus berformat YYYY-MM-DD yang valid.';
    }
    if (hasFrom && hasTo && isLocalDate(fromRaw) && isLocalDate(toRaw) && fromRaw > toRaw) {
      fieldErrors['to'] = 'Tanggal akhir harus sama atau setelah tanggal awal.';
    }
    if (Object.keys(fieldErrors).length > 0) {
      return errorJson(c, 400, 'VALIDATION_ERROR', 'Parameter rentang tanggal tidak valid.', {
        fieldErrors,
      });
    }

    const masjidId = c.get('masjidId');
    const conditions = ['masjid_id = ?'];
    const bindings: unknown[] = [masjidId];
    if (hasFrom) {
      conditions.push('friday_date >= ?');
      bindings.push(fromRaw);
    }
    if (hasTo) {
      conditions.push('friday_date <= ?');
      bindings.push(toRaw);
    }

    const rows = await c.env.DB.prepare(
      `SELECT ${FRIDAY_SCHEDULE_COLUMNS}
       FROM friday_schedules
       WHERE ${conditions.join(' AND ')}
       ORDER BY friday_date ASC`,
    )
      .bind(...bindings)
      .all<FridayScheduleRow>();

    return okJson(c, rows.results.map(toFridayScheduleDto), 200);
  });

  routes.put('/:id/friday-schedules', requireUser, requireMasjidRole('schedules:write'), async (c) => {
    const parsed = await readJsonObject(c);
    if (!parsed.ok) {
      return errorJson(c, 400, 'VALIDATION_ERROR', 'Format permintaan JSON tidak valid.');
    }

    const body = parsed.value;
    const fieldErrors: Record<string, string> = {};

    const fridayDate = parseFridayDate(body['fridayDate'], fieldErrors);
    const khatib = parseRequiredText(body['khatib'], 'khatib', 'Nama khatib', PERSON_NAME_MAX, fieldErrors);
    const imam =
      body['imam'] === undefined
        ? ''
        : parseOptionalText(body['imam'], 'imam', 'Nama imam', PERSON_NAME_MAX, true, fieldErrors);
    const muazin =
      body['muazin'] === undefined
        ? ''
        : parseOptionalText(body['muazin'], 'muazin', 'Nama muazin', PERSON_NAME_MAX, true, fieldErrors);
    const bilal =
      body['bilal'] === undefined
        ? ''
        : parseOptionalText(body['bilal'], 'bilal', 'Nama bilal', PERSON_NAME_MAX, true, fieldErrors);
    const topic =
      body['topic'] === undefined
        ? ''
        : parseOptionalText(body['topic'], 'topic', 'Topik khutbah', TOPIC_MAX, true, fieldErrors);
    const notes =
      body['notes'] === undefined
        ? ''
        : parseOptionalText(body['notes'], 'notes', 'Catatan internal', NOTES_MAX, true, fieldErrors);

    if (
      Object.keys(fieldErrors).length > 0 ||
      fridayDate === null ||
      khatib === null ||
      imam === null ||
      muazin === null ||
      bilal === null ||
      topic === null ||
      notes === null
    ) {
      return errorJson(c, 400, 'VALIDATION_ERROR', 'Data jadwal Jumat tidak valid.', {
        fieldErrors,
      });
    }

    const masjidId = c.get('masjidId');
    const actorUserId = c.get('user').id;
    const candidateId = newId();
    const updatedAt = new Date().toISOString();

    const results = await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO friday_schedules (
           id, masjid_id, friday_date, khatib, imam, muazin, bilal, topic, notes,
           updated_by_user_id, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(masjid_id, friday_date) DO UPDATE SET
           khatib = excluded.khatib,
           imam = excluded.imam,
           muazin = excluded.muazin,
           bilal = excluded.bilal,
           topic = excluded.topic,
           notes = excluded.notes,
           updated_by_user_id = excluded.updated_by_user_id,
           updated_at = excluded.updated_at`,
      ).bind(
        candidateId,
        masjidId,
        fridayDate,
        khatib,
        imam,
        muazin,
        bilal,
        topic,
        notes,
        actorUserId,
        updatedAt,
      ),
      c.env.DB.prepare(
        `INSERT INTO audit_events (
           id, masjid_id, actor_user_id, module, action, entity_ids_json,
           reason, command_id, revision_after, created_at
         )
         SELECT ?, ?, ?, 'schedules', 'upsert_friday_schedule', json_array(fs.id), '', ?, NULL, ?
         FROM friday_schedules fs
         WHERE fs.masjid_id = ? AND fs.friday_date = ?`,
      ).bind(
        newId(),
        masjidId,
        actorUserId,
        newId(),
        updatedAt,
        masjidId,
        fridayDate,
      ),
      c.env.DB.prepare(
        `SELECT ${FRIDAY_SCHEDULE_COLUMNS}
         FROM friday_schedules
         WHERE masjid_id = ? AND friday_date = ?`,
      ).bind(masjidId, fridayDate),
    ]);

    const persistedRow = (results[2]?.results[0] as FridayScheduleRow | undefined) ?? null;
    if (persistedRow === null) {
      return errorJson(c, 500, 'INTERNAL_ERROR', 'Gagal menyimpan jadwal Jumat.');
    }

    const status = persistedRow.id === candidateId ? 201 : 200;
    return okJson(c, toFridayScheduleDto(persistedRow), status);
  });

  routes.delete(
    '/:id/friday-schedules/:scheduleId',
    requireUser,
    requireMasjidRole('schedules:write'),
    async (c) =>
      deleteScheduleEntity(c, {
        table: 'friday_schedules',
        action: 'delete_friday_schedule',
        notFoundMessage: 'Jadwal Jumat tidak ditemukan.',
        entityId: c.req.param('scheduleId'),
      }),
  );

  // --- Regular Studies ---

  routes.get('/:id/studies', requireUser, requireMasjidRole('ledger:read'), async (c) => {
    const masjidId = c.get('masjidId');
    const rows = await c.env.DB.prepare(
      `SELECT ${REGULAR_STUDY_COLUMNS}
       FROM regular_studies
       WHERE masjid_id = ?
       ORDER BY day_of_week ASC, start_time ASC, title ASC`,
    )
      .bind(masjidId)
      .all<RegularStudyRow>();

    return okJson(c, rows.results.map(toRegularStudyDto), 200);
  });

  routes.post('/:id/studies', requireUser, requireMasjidRole('schedules:write'), async (c) => {
    const parsed = await readJsonObject(c);
    if (!parsed.ok) {
      return errorJson(c, 400, 'VALIDATION_ERROR', 'Format permintaan JSON tidak valid.');
    }

    const body = parsed.value;
    const fieldErrors: Record<string, string> = {};

    const title = parseRequiredText(body['title'], 'title', 'Judul kajian', TITLE_MAX, fieldErrors);
    const dayOfWeek = parseDayOfWeek(body['dayOfWeek'], fieldErrors);
    const startTime = parseClockTime(body['startTime'], fieldErrors);
    const speaker = parseRequiredText(
      body['speaker'],
      'speaker',
      'Nama pemateri',
      PERSON_NAME_MAX,
      fieldErrors,
    );
    const location =
      body['location'] === undefined
        ? ''
        : parseOptionalText(body['location'], 'location', 'Lokasi kajian', LOCATION_MAX, true, fieldErrors);
    const isActive =
      body['isActive'] === undefined
        ? true
        : parseBooleanField(body['isActive'], 'isActive', 'status aktif kajian', fieldErrors);
    const notes =
      body['notes'] === undefined
        ? ''
        : parseOptionalText(body['notes'], 'notes', 'Catatan kajian', NOTES_MAX, true, fieldErrors);

    if (
      Object.keys(fieldErrors).length > 0 ||
      title === null ||
      dayOfWeek === null ||
      startTime === null ||
      speaker === null ||
      location === null ||
      isActive === null ||
      notes === null
    ) {
      return errorJson(c, 400, 'VALIDATION_ERROR', 'Data kajian rutin tidak valid.', {
        fieldErrors,
      });
    }

    const masjidId = c.get('masjidId');
    const actorUserId = c.get('user').id;
    const studyId = newId();
    const updatedAt = new Date().toISOString();
    const row: RegularStudyRow = {
      id: studyId,
      masjid_id: masjidId,
      title,
      day_of_week: dayOfWeek,
      start_time: startTime,
      speaker,
      location,
      is_active: isActive ? 1 : 0,
      notes,
      updated_at: updatedAt,
    };

    await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO regular_studies (
           id, masjid_id, title, day_of_week, start_time, speaker,
           location, is_active, notes, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        row.id,
        row.masjid_id,
        row.title,
        row.day_of_week,
        row.start_time,
        row.speaker,
        row.location,
        row.is_active,
        row.notes,
        row.updated_at,
      ),
      buildConditionalAuditInsert(c.env.DB, {
        masjidId,
        actorUserId,
        action: 'create_study',
        entityId: studyId,
        createdAt: updatedAt,
        table: 'regular_studies',
      }),
    ]);

    return okJson(c, toRegularStudyDto(row), 201);
  });

  routes.patch('/:id/studies/:studyId', requireUser, requireMasjidRole('schedules:write'), async (c) => {
    const studyId = c.req.param('studyId').trim();
    if (studyId.length === 0) {
      return errorJson(c, 404, 'NOT_FOUND', 'Jadwal kajian tidak ditemukan.');
    }

    const parsed = await readJsonObject(c);
    if (!parsed.ok) {
      return errorJson(c, 400, 'VALIDATION_ERROR', 'Format permintaan JSON tidak valid.');
    }

    const body = parsed.value;
    const fieldErrors: Record<string, string> = {};
    const assignments: string[] = [];
    const bindings: unknown[] = [];

    if (body['title'] !== undefined) {
      const title = parseRequiredText(body['title'], 'title', 'Judul kajian', TITLE_MAX, fieldErrors);
      if (title !== null) {
        assignments.push('title = ?');
        bindings.push(title);
      }
    }

    if (body['dayOfWeek'] !== undefined) {
      const dayOfWeek = parseDayOfWeek(body['dayOfWeek'], fieldErrors);
      if (dayOfWeek !== null) {
        assignments.push('day_of_week = ?');
        bindings.push(dayOfWeek);
      }
    }

    if (body['startTime'] !== undefined) {
      const startTime = parseClockTime(body['startTime'], fieldErrors);
      if (startTime !== null) {
        assignments.push('start_time = ?');
        bindings.push(startTime);
      }
    }

    if (body['speaker'] !== undefined) {
      const speaker = parseRequiredText(
        body['speaker'],
        'speaker',
        'Nama pemateri',
        PERSON_NAME_MAX,
        fieldErrors,
      );
      if (speaker !== null) {
        assignments.push('speaker = ?');
        bindings.push(speaker);
      }
    }

    if (body['location'] !== undefined) {
      const location = parseOptionalText(
        body['location'],
        'location',
        'Lokasi kajian',
        LOCATION_MAX,
        false,
        fieldErrors,
      );
      if (location !== null) {
        assignments.push('location = ?');
        bindings.push(location);
      }
    }

    if (body['isActive'] !== undefined) {
      const isActive = parseBooleanField(
        body['isActive'],
        'isActive',
        'status aktif kajian',
        fieldErrors,
      );
      if (isActive !== null) {
        assignments.push('is_active = ?');
        bindings.push(isActive ? 1 : 0);
      }
    }

    if (body['notes'] !== undefined) {
      const notes = parseOptionalText(
        body['notes'],
        'notes',
        'Catatan kajian',
        NOTES_MAX,
        false,
        fieldErrors,
      );
      if (notes !== null) {
        assignments.push('notes = ?');
        bindings.push(notes);
      }
    }

    if (Object.keys(fieldErrors).length > 0) {
      return errorJson(c, 400, 'VALIDATION_ERROR', 'Perubahan kajian rutin tidak valid.', {
        fieldErrors,
      });
    }

    if (assignments.length === 0) {
      return errorJson(c, 400, 'VALIDATION_ERROR', 'Tidak ada perubahan yang dikirim.');
    }

    const masjidId = c.get('masjidId');
    const actorUserId = c.get('user').id;
    const updatedAt = new Date().toISOString();
    assignments.push('updated_at = ?');
    bindings.push(updatedAt, studyId, masjidId);

    const results = await c.env.DB.batch([
      c.env.DB.prepare(
        `UPDATE regular_studies SET ${assignments.join(', ')} WHERE id = ? AND masjid_id = ?`,
      ).bind(...bindings),
      buildConditionalAuditInsert(c.env.DB, {
        masjidId,
        actorUserId,
        action: 'update_study',
        entityId: studyId,
        createdAt: updatedAt,
        table: 'regular_studies',
      }),
      c.env.DB.prepare(
        `SELECT ${REGULAR_STUDY_COLUMNS}
         FROM regular_studies
         WHERE id = ? AND masjid_id = ?`,
      ).bind(studyId, masjidId),
    ]);

    const updateResult = results[0];
    const updatedRow = (results[2]?.results[0] as RegularStudyRow | undefined) ?? null;
    if (updateResult === undefined || updateResult.meta.changes === 0 || updatedRow === null) {
      return errorJson(c, 404, 'NOT_FOUND', 'Jadwal kajian tidak ditemukan.');
    }

    return okJson(c, toRegularStudyDto(updatedRow), 200);
  });

  routes.delete(
    '/:id/studies/:studyId',
    requireUser,
    requireMasjidRole('schedules:write'),
    async (c) =>
      deleteScheduleEntity(c, {
        table: 'regular_studies',
        action: 'delete_study',
        notFoundMessage: 'Jadwal kajian tidak ditemukan.',
        entityId: c.req.param('studyId'),
      }),
  );

  // --- Announcements ---

  routes.get('/:id/announcements', requireUser, requireMasjidRole('ledger:read'), async (c) => {
    const masjidId = c.get('masjidId');
    const rows = await c.env.DB.prepare(
      `SELECT ${ANNOUNCEMENT_COLUMNS}
       FROM announcements
       WHERE masjid_id = ?
       ORDER BY starts_at DESC, created_at DESC, rowid DESC`,
    )
      .bind(masjidId)
      .all<AnnouncementRow>();

    return okJson(c, rows.results.map(toAnnouncementDto), 200);
  });

  routes.post('/:id/announcements', requireUser, requireMasjidRole('schedules:write'), async (c) => {
    const parsed = await readJsonObject(c);
    if (!parsed.ok) {
      return errorJson(c, 400, 'VALIDATION_ERROR', 'Format permintaan JSON tidak valid.');
    }

    const body = parsed.value;
    const fieldErrors: Record<string, string> = {};

    const title = parseRequiredText(
      body['title'],
      'title',
      'Judul pengumuman',
      TITLE_MAX,
      fieldErrors,
    );
    const annBody = parseRequiredText(
      body['body'],
      'body',
      'Isi pengumuman',
      BODY_MAX,
      fieldErrors,
    );
    const startsAt = parseRequiredLocalDate(
      body['startsAt'],
      'startsAt',
      'Tanggal mulai pengumuman',
      fieldErrors,
    );
    const endsAt =
      body['endsAt'] === undefined
        ? null
        : parseNullableLocalDate(body['endsAt'], 'endsAt', 'Tanggal berakhir pengumuman', fieldErrors);

    if (startsAt !== null && typeof endsAt === 'string' && endsAt < startsAt) {
      fieldErrors['endsAt'] = 'Tanggal berakhir harus sama atau setelah tanggal mulai.';
    }

    const showOnPublic =
      body['showOnPublic'] === undefined
        ? true
        : parseBooleanField(
            body['showOnPublic'],
            'showOnPublic',
            'tampil di halaman publik',
            fieldErrors,
          );
    const showOnTv =
      body['showOnTv'] === undefined
        ? true
        : parseBooleanField(body['showOnTv'], 'showOnTv', 'tampil di layar TV', fieldErrors);

    if (
      Object.keys(fieldErrors).length > 0 ||
      title === null ||
      annBody === null ||
      startsAt === null ||
      endsAt === undefined ||
      showOnPublic === null ||
      showOnTv === null
    ) {
      return errorJson(c, 400, 'VALIDATION_ERROR', 'Data pengumuman tidak valid.', {
        fieldErrors,
      });
    }

    const masjidId = c.get('masjidId');
    const actorUserId = c.get('user').id;
    const announcementId = newId();
    const createdAt = new Date().toISOString();
    const row: AnnouncementRow = {
      id: announcementId,
      masjid_id: masjidId,
      title,
      body: annBody,
      starts_at: startsAt,
      ends_at: endsAt,
      show_on_public: showOnPublic ? 1 : 0,
      show_on_tv: showOnTv ? 1 : 0,
      created_by_user_id: actorUserId,
      created_at: createdAt,
    };

    await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO announcements (
           id, masjid_id, title, body, starts_at, ends_at,
           show_on_public, show_on_tv, created_by_user_id, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        row.id,
        row.masjid_id,
        row.title,
        row.body,
        row.starts_at,
        row.ends_at,
        row.show_on_public,
        row.show_on_tv,
        row.created_by_user_id,
        row.created_at,
      ),
      buildConditionalAuditInsert(c.env.DB, {
        masjidId,
        actorUserId,
        action: 'create_announcement',
        entityId: announcementId,
        createdAt,
        table: 'announcements',
      }),
    ]);

    return okJson(c, toAnnouncementDto(row), 201);
  });

  routes.patch(
    '/:id/announcements/:announcementId',
    requireUser,
    requireMasjidRole('schedules:write'),
    async (c) => {
      const announcementId = c.req.param('announcementId').trim();
      if (announcementId.length === 0) {
        return errorJson(c, 404, 'NOT_FOUND', 'Pengumuman tidak ditemukan.');
      }

      const parsed = await readJsonObject(c);
      if (!parsed.ok) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Format permintaan JSON tidak valid.');
      }

      const body = parsed.value;
      const fieldErrors: Record<string, string> = {};
      const assignments: string[] = [];
      const bindings: unknown[] = [];

      let startsAtPatch: LocalDate | undefined;
      let endsAtPatch: LocalDate | null | undefined;

      if (body['title'] !== undefined) {
        const title = parseRequiredText(
          body['title'],
          'title',
          'Judul pengumuman',
          TITLE_MAX,
          fieldErrors,
        );
        if (title !== null) {
          assignments.push('title = ?');
          bindings.push(title);
        }
      }

      if (body['body'] !== undefined) {
        const annBody = parseRequiredText(
          body['body'],
          'body',
          'Isi pengumuman',
          BODY_MAX,
          fieldErrors,
        );
        if (annBody !== null) {
          assignments.push('body = ?');
          bindings.push(annBody);
        }
      }

      if (body['startsAt'] !== undefined) {
        const startsAt = parseRequiredLocalDate(
          body['startsAt'],
          'startsAt',
          'Tanggal mulai pengumuman',
          fieldErrors,
        );
        if (startsAt !== null) {
          startsAtPatch = startsAt;
          assignments.push('starts_at = ?');
          bindings.push(startsAt);
        }
      }

      if (body['endsAt'] !== undefined) {
        const endsAt = parseNullableLocalDate(
          body['endsAt'],
          'endsAt',
          'Tanggal berakhir pengumuman',
          fieldErrors,
        );
        if (endsAt !== undefined) {
          endsAtPatch = endsAt;
          assignments.push('ends_at = ?');
          bindings.push(endsAt);
        }
      }

      if (body['showOnPublic'] !== undefined) {
        const showOnPublic = parseBooleanField(
          body['showOnPublic'],
          'showOnPublic',
          'tampil di halaman publik',
          fieldErrors,
        );
        if (showOnPublic !== null) {
          assignments.push('show_on_public = ?');
          bindings.push(showOnPublic ? 1 : 0);
        }
      }

      if (body['showOnTv'] !== undefined) {
        const showOnTv = parseBooleanField(
          body['showOnTv'],
          'showOnTv',
          'tampil di layar TV',
          fieldErrors,
        );
        if (showOnTv !== null) {
          assignments.push('show_on_tv = ?');
          bindings.push(showOnTv ? 1 : 0);
        }
      }

      if (Object.keys(fieldErrors).length > 0) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Perubahan pengumuman tidak valid.', {
          fieldErrors,
        });
      }

      if (assignments.length === 0) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Tidak ada perubahan yang dikirim.');
      }

      const masjidId = c.get('masjidId');
      const actorUserId = c.get('user').id;

      const existing = await c.env.DB.prepare(
        `SELECT ${ANNOUNCEMENT_COLUMNS}
         FROM announcements
         WHERE id = ? AND masjid_id = ?`,
      )
        .bind(announcementId, masjidId)
        .first<AnnouncementRow>();

      if (existing === null) {
        return errorJson(c, 404, 'NOT_FOUND', 'Pengumuman tidak ditemukan.');
      }

      const effectiveStartsAt = startsAtPatch ?? existing.starts_at;
      const effectiveEndsAt = endsAtPatch !== undefined ? endsAtPatch : existing.ends_at;
      if (effectiveEndsAt !== null && effectiveEndsAt < effectiveStartsAt) {
        const errField =
          startsAtPatch !== undefined && endsAtPatch === undefined
            ? { startsAt: 'Tanggal mulai tidak boleh setelah tanggal berakhir.' }
            : { endsAt: 'Tanggal berakhir harus sama atau setelah tanggal mulai.' };
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Rentang tanggal pengumuman tidak valid.', {
          fieldErrors: errField,
        });
      }

      const updatedAt = new Date().toISOString();
      bindings.push(announcementId, masjidId);

      const results = await c.env.DB.batch([
        c.env.DB.prepare(
          `UPDATE announcements SET ${assignments.join(', ')} WHERE id = ? AND masjid_id = ?`,
        ).bind(...bindings),
        buildConditionalAuditInsert(c.env.DB, {
          masjidId,
          actorUserId,
          action: 'update_announcement',
          entityId: announcementId,
          createdAt: updatedAt,
          table: 'announcements',
        }),
        c.env.DB.prepare(
          `SELECT ${ANNOUNCEMENT_COLUMNS}
           FROM announcements
           WHERE id = ? AND masjid_id = ?`,
        ).bind(announcementId, masjidId),
      ]);

      const updateResult = results[0];
      const updatedRow = (results[2]?.results[0] as AnnouncementRow | undefined) ?? null;
      if (updateResult === undefined || updateResult.meta.changes === 0 || updatedRow === null) {
        return errorJson(c, 404, 'NOT_FOUND', 'Pengumuman tidak ditemukan.');
      }

      return okJson(c, toAnnouncementDto(updatedRow), 200);
    },
  );

  routes.delete(
    '/:id/announcements/:announcementId',
    requireUser,
    requireMasjidRole('schedules:write'),
    async (c) =>
      deleteScheduleEntity(c, {
        table: 'announcements',
        action: 'delete_announcement',
        notFoundMessage: 'Pengumuman tidak ditemukan.',
        entityId: c.req.param('announcementId'),
      }),
  );

  return routes;
}
