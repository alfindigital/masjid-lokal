import { Hono, type Context } from 'hono';
import { MAX_RUPIAH } from '../../domain/limits';
import type { Dataset, LocalDate } from '../../domain/model';
import { isLocalDate, textLength } from '../../domain/primitives';
import { computeTargetProgress } from '../../domain/targets';
import type { TargetDto, TargetStatus } from '../../shared/contracts';
import { newId } from '../auth/crypto';
import { requireMasjidRole, requireUser, type WorkerAppEnv } from '../auth/middleware';
import { loadMasjidDataset, type MasjidDatasetEnvelope } from '../db/ledger-repo';
import { errorJson, okJson, readJsonObject } from '../lib/response';

const TARGET_TITLE_MAX = 120;
const TARGET_DESCRIPTION_MAX = 500;
const VALID_STATUSES: readonly TargetStatus[] = ['active', 'completed', 'archived'];

interface TargetRow {
  id: string;
  masjid_id: string;
  title: string;
  description: string;
  fund_id: string | null;
  category_id: string | null;
  target_amount: number;
  start_date: LocalDate;
  end_date: LocalDate | null;
  is_public: number;
  status: TargetStatus;
  created_at: string;
}

const TARGET_COLUMNS = `id, masjid_id, title, description, fund_id, category_id,
  target_amount, start_date, end_date, is_public, status, created_at`;

function isTargetStatus(value: unknown): value is TargetStatus {
  return typeof value === 'string' && (VALID_STATUSES as readonly string[]).includes(value);
}

function toTargetDto(row: TargetRow, dataset: Dataset): TargetDto {
  return {
    id: row.id,
    masjidId: row.masjid_id,
    title: row.title,
    description: row.description,
    fundId: row.fund_id,
    categoryId: row.category_id,
    targetAmount: row.target_amount,
    startDate: row.start_date,
    endDate: row.end_date,
    isPublic: row.is_public === 1,
    status: row.status,
    createdAt: row.created_at,
    progress: computeTargetProgress(
      {
        fundId: row.fund_id,
        categoryId: row.category_id,
        targetAmount: row.target_amount,
        startDate: row.start_date,
        endDate: row.end_date,
      },
      dataset,
    ),
  };
}

function parseTitle(
  raw: unknown,
  fieldErrors: Record<string, string>,
): string | null {
  if (typeof raw !== 'string') {
    fieldErrors['title'] = `Judul target wajib diisi antara 1 hingga ${String(TARGET_TITLE_MAX)} karakter.`;
    return null;
  }
  const trimmed = raw.trim();
  const len = textLength(trimmed);
  if (len < 1 || len > TARGET_TITLE_MAX) {
    fieldErrors['title'] = `Judul target wajib diisi antara 1 hingga ${String(TARGET_TITLE_MAX)} karakter.`;
    return null;
  }
  return trimmed;
}

function parseDescription(
  raw: unknown,
  allowNull: boolean,
  fieldErrors: Record<string, string>,
): string | null {
  if (allowNull && raw === null) return '';
  if (typeof raw !== 'string') {
    fieldErrors['description'] = 'Deskripsi target harus berupa teks.';
    return null;
  }
  const trimmed = raw.trim();
  if (textLength(trimmed) > TARGET_DESCRIPTION_MAX) {
    fieldErrors['description'] = `Deskripsi target maksimal ${String(TARGET_DESCRIPTION_MAX)} karakter.`;
    return null;
  }
  return trimmed;
}

function parseTargetAmount(
  raw: unknown,
  fieldErrors: Record<string, string>,
): number | null {
  if (typeof raw !== 'number' || !Number.isSafeInteger(raw) || raw < 1 || raw > MAX_RUPIAH) {
    fieldErrors['targetAmount'] = 'Nominal target harus bilangan bulat dalam satuan terkecil antara 1 hingga 1.000.000.000.000.';
    return null;
  }
  return raw;
}

function parseNullableRefId(
  raw: unknown,
  fieldKey: 'fundId' | 'categoryId',
  label: string,
  fieldErrors: Record<string, string>,
): string | null | undefined {
  if (raw === null) return null;
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    fieldErrors[fieldKey] = `ID ${label} tidak valid.`;
    return undefined;
  }
  return raw.trim();
}

function parseNullableEndDate(
  raw: unknown,
  fieldErrors: Record<string, string>,
): LocalDate | null | undefined {
  if (raw === null) return null;
  if (typeof raw !== 'string' || !isLocalDate(raw.trim())) {
    fieldErrors['endDate'] = 'Tanggal selesai harus berformat YYYY-MM-DD yang valid.';
    return undefined;
  }
  return raw.trim();
}

function checkTargetReferences(
  c: Context<WorkerAppEnv>,
  envelope: MasjidDatasetEnvelope,
  fundId: string | null | undefined,
  categoryId: string | null | undefined,
): Response | null {
  if (fundId !== undefined && fundId !== null) {
    if (!envelope.funds.some((fund) => fund.id === fundId)) {
      return errorJson(c, 400, 'INVALID_REFERENCE', 'Dana tidak ditemukan pada masjid ini.', {
        fieldErrors: { fundId: 'Dana tidak ditemukan.' },
      });
    }
  }
  if (categoryId !== undefined && categoryId !== null) {
    const category = envelope.categories.find((cat) => cat.id === categoryId);
    if (category === undefined) {
      return errorJson(c, 400, 'INVALID_REFERENCE', 'Kategori tidak ditemukan pada masjid ini.', {
        fieldErrors: { categoryId: 'Kategori tidak ditemukan.' },
      });
    }
    if (category.kind !== 'income') {
      return errorJson(
        c,
        400,
        'INVALID_REFERENCE',
        'Target dana hanya dapat dikaitkan dengan kategori pemasukan.',
        { fieldErrors: { categoryId: 'Kategori harus berjenis pemasukan.' } },
      );
    }
  }
  return null;
}

export function createTargetRoutes(): Hono<WorkerAppEnv> {
  const routes = new Hono<WorkerAppEnv>();

  routes.get('/:id/targets', requireUser, requireMasjidRole('ledger:read'), async (c) => {
    const masjidId = c.get('masjidId');
    const envelope = await loadMasjidDataset(c.env.DB, masjidId);
    if (envelope === null) {
      return errorJson(c, 404, 'NOT_FOUND', 'Masjid tidak ditemukan.');
    }

    const rows = await c.env.DB.prepare(
      `SELECT ${TARGET_COLUMNS}
       FROM fund_targets
       WHERE masjid_id = ?
       ORDER BY
         CASE status WHEN 'active' THEN 0 WHEN 'completed' THEN 1 ELSE 2 END,
         created_at DESC,
         rowid DESC`,
    )
      .bind(masjidId)
      .all<TargetRow>();

    const targets = rows.results.map((row) => toTargetDto(row, envelope.dataset));
    return okJson(c, targets, 200);
  });

  routes.post('/:id/targets', requireUser, requireMasjidRole('targets:write'), async (c) => {
    const parsed = await readJsonObject(c);
    if (!parsed.ok) {
      return errorJson(c, 400, 'VALIDATION_ERROR', 'Format permintaan JSON tidak valid.');
    }

    const body = parsed.value;
    const fieldErrors: Record<string, string> = {};

    const title = parseTitle(body['title'], fieldErrors);
    const description =
      body['description'] === undefined
        ? ''
        : parseDescription(body['description'], true, fieldErrors);
    const targetAmount = parseTargetAmount(body['targetAmount'], fieldErrors);

    const startDateRaw = typeof body['startDate'] === 'string' ? body['startDate'].trim() : '';
    if (!isLocalDate(startDateRaw)) {
      fieldErrors['startDate'] = 'Tanggal mulai target harus berformat YYYY-MM-DD yang valid.';
    }

    const endDate =
      body['endDate'] === undefined ? null : parseNullableEndDate(body['endDate'], fieldErrors);
    if (isLocalDate(startDateRaw) && typeof endDate === 'string' && endDate < startDateRaw) {
      fieldErrors['endDate'] = 'Tanggal selesai harus sama atau setelah tanggal mulai.';
    }

    const fundId =
      body['fundId'] === undefined
        ? null
        : parseNullableRefId(body['fundId'], 'fundId', 'dana', fieldErrors);
    const categoryId =
      body['categoryId'] === undefined
        ? null
        : parseNullableRefId(body['categoryId'], 'categoryId', 'kategori', fieldErrors);

    let isPublic = true;
    if (body['isPublic'] !== undefined) {
      if (typeof body['isPublic'] !== 'boolean') {
        fieldErrors['isPublic'] = 'Nilai publikasi target harus berupa boolean.';
      } else {
        isPublic = body['isPublic'];
      }
    }

    let status: TargetStatus = 'active';
    if (body['status'] !== undefined) {
      if (!isTargetStatus(body['status'])) {
        fieldErrors['status'] = 'Status target harus active, completed, atau archived.';
      } else {
        status = body['status'];
      }
    }

    if (
      Object.keys(fieldErrors).length > 0 ||
      title === null ||
      description === null ||
      targetAmount === null ||
      !isLocalDate(startDateRaw) ||
      endDate === undefined ||
      fundId === undefined ||
      categoryId === undefined
    ) {
      return errorJson(c, 400, 'VALIDATION_ERROR', 'Data target dana tidak valid.', {
        fieldErrors,
      });
    }

    const masjidId = c.get('masjidId');
    const actorUserId = c.get('user').id;
    const envelope = await loadMasjidDataset(c.env.DB, masjidId);
    if (envelope === null) {
      return errorJson(c, 404, 'NOT_FOUND', 'Masjid tidak ditemukan.');
    }

    const refError = checkTargetReferences(c, envelope, fundId, categoryId);
    if (refError !== null) {
      return refError;
    }

    const targetId = newId();
    const auditId = newId();
    const commandId = newId();
    const createdAt = new Date().toISOString();
    const row: TargetRow = {
      id: targetId,
      masjid_id: masjidId,
      title,
      description,
      fund_id: fundId,
      category_id: categoryId,
      target_amount: targetAmount,
      start_date: startDateRaw,
      end_date: endDate,
      is_public: isPublic ? 1 : 0,
      status,
      created_at: createdAt,
    };

    await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO fund_targets (
           id, masjid_id, title, description, fund_id, category_id,
           target_amount, start_date, end_date, is_public, status, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        row.id,
        row.masjid_id,
        row.title,
        row.description,
        row.fund_id,
        row.category_id,
        row.target_amount,
        row.start_date,
        row.end_date,
        row.is_public,
        row.status,
        row.created_at,
      ),
      c.env.DB.prepare(
        `INSERT INTO audit_events (
           id, masjid_id, actor_user_id, module, action, entity_ids_json,
           reason, command_id, revision_after, created_at
         )
         SELECT ?, ?, ?, 'targets', 'create_target', ?, '', ?, NULL, ?
         WHERE EXISTS (
           SELECT 1 FROM fund_targets WHERE id = ? AND masjid_id = ?
         )`,
      ).bind(
        auditId,
        masjidId,
        actorUserId,
        JSON.stringify([targetId]),
        commandId,
        createdAt,
        targetId,
        masjidId,
      ),
    ]);

    return okJson(c, toTargetDto(row, envelope.dataset), 201);
  });

  routes.patch(
    '/:id/targets/:targetId',
    requireUser,
    requireMasjidRole('targets:write'),
    async (c) => {
      const targetId = c.req.param('targetId').trim();
      if (targetId.length === 0) {
        return errorJson(c, 404, 'NOT_FOUND', 'Target dana tidak ditemukan.');
      }

      const parsed = await readJsonObject(c);
      if (!parsed.ok) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Format permintaan JSON tidak valid.');
      }

      const body = parsed.value;
      const fieldErrors: Record<string, string> = {};
      const assignments: string[] = [];
      const bindings: unknown[] = [];

      let startDatePatch: LocalDate | undefined;
      let endDatePatch: LocalDate | null | undefined;
      let fundIdPatch: string | null | undefined;
      let categoryIdPatch: string | null | undefined;

      if (body['title'] !== undefined) {
        const title = parseTitle(body['title'], fieldErrors);
        if (title !== null) {
          assignments.push('title = ?');
          bindings.push(title);
        }
      }

      if (body['description'] !== undefined) {
        const description = parseDescription(body['description'], false, fieldErrors);
        if (description !== null) {
          assignments.push('description = ?');
          bindings.push(description);
        }
      }

      if (body['targetAmount'] !== undefined) {
        const targetAmount = parseTargetAmount(body['targetAmount'], fieldErrors);
        if (targetAmount !== null) {
          assignments.push('target_amount = ?');
          bindings.push(targetAmount);
        }
      }

      if (body['startDate'] !== undefined) {
        const raw = typeof body['startDate'] === 'string' ? body['startDate'].trim() : '';
        if (!isLocalDate(raw)) {
          fieldErrors['startDate'] = 'Tanggal mulai target harus berformat YYYY-MM-DD yang valid.';
        } else {
          startDatePatch = raw;
          assignments.push('start_date = ?');
          bindings.push(raw);
        }
      }

      if (body['endDate'] !== undefined) {
        const endDate = parseNullableEndDate(body['endDate'], fieldErrors);
        if (endDate !== undefined) {
          endDatePatch = endDate;
          assignments.push('end_date = ?');
          bindings.push(endDate);
        }
      }

      if (body['fundId'] !== undefined) {
        const fundId = parseNullableRefId(body['fundId'], 'fundId', 'dana', fieldErrors);
        if (fundId !== undefined) {
          fundIdPatch = fundId;
          assignments.push('fund_id = ?');
          bindings.push(fundId);
        }
      }

      if (body['categoryId'] !== undefined) {
        const categoryId = parseNullableRefId(
          body['categoryId'],
          'categoryId',
          'kategori',
          fieldErrors,
        );
        if (categoryId !== undefined) {
          categoryIdPatch = categoryId;
          assignments.push('category_id = ?');
          bindings.push(categoryId);
        }
      }

      if (body['isPublic'] !== undefined) {
        if (typeof body['isPublic'] !== 'boolean') {
          fieldErrors['isPublic'] = 'Nilai publikasi target harus berupa boolean.';
        } else {
          assignments.push('is_public = ?');
          bindings.push(body['isPublic'] ? 1 : 0);
        }
      }

      if (body['status'] !== undefined) {
        if (!isTargetStatus(body['status'])) {
          fieldErrors['status'] = 'Status target harus active, completed, atau archived.';
        } else {
          assignments.push('status = ?');
          bindings.push(body['status']);
        }
      }

      if (Object.keys(fieldErrors).length > 0) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Perubahan target dana tidak valid.', {
          fieldErrors,
        });
      }

      if (assignments.length === 0) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Tidak ada perubahan yang dikirim.');
      }

      const masjidId = c.get('masjidId');
      const actorUserId = c.get('user').id;
      const envelope = await loadMasjidDataset(c.env.DB, masjidId);
      if (envelope === null) {
        return errorJson(c, 404, 'NOT_FOUND', 'Masjid tidak ditemukan.');
      }

      const existing = await c.env.DB.prepare(
        `SELECT ${TARGET_COLUMNS}
         FROM fund_targets
         WHERE id = ? AND masjid_id = ?`,
      )
        .bind(targetId, masjidId)
        .first<TargetRow>();

      if (existing === null) {
        return errorJson(c, 404, 'NOT_FOUND', 'Target dana tidak ditemukan.');
      }

      const effectiveStartDate = startDatePatch ?? existing.start_date;
      const effectiveEndDate = endDatePatch !== undefined ? endDatePatch : existing.end_date;
      if (effectiveEndDate !== null && effectiveEndDate < effectiveStartDate) {
        const errField =
          startDatePatch !== undefined && endDatePatch === undefined
            ? { startDate: 'Tanggal mulai tidak boleh setelah tanggal selesai target.' }
            : { endDate: 'Tanggal selesai harus sama atau setelah tanggal mulai.' };
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Rentang tanggal target tidak valid.', {
          fieldErrors: errField,
        });
      }

      const refError = checkTargetReferences(c, envelope, fundIdPatch, categoryIdPatch);
      if (refError !== null) {
        return refError;
      }

      const auditId = newId();
      const commandId = newId();
      const updatedAt = new Date().toISOString();
      const sql = `UPDATE fund_targets SET ${assignments.join(', ')} WHERE id = ? AND masjid_id = ?`;
      bindings.push(targetId, masjidId);

      const results = await c.env.DB.batch([
        c.env.DB.prepare(sql).bind(...bindings),
        c.env.DB.prepare(
          `INSERT INTO audit_events (
             id, masjid_id, actor_user_id, module, action, entity_ids_json,
             reason, command_id, revision_after, created_at
           )
           SELECT ?, ?, ?, 'targets', 'update_target', ?, '', ?, NULL, ?
           WHERE EXISTS (
             SELECT 1 FROM fund_targets WHERE id = ? AND masjid_id = ?
           )`,
        ).bind(
          auditId,
          masjidId,
          actorUserId,
          JSON.stringify([targetId]),
          commandId,
          updatedAt,
          targetId,
          masjidId,
        ),
        c.env.DB.prepare(
          `SELECT ${TARGET_COLUMNS}
           FROM fund_targets
           WHERE id = ? AND masjid_id = ?`,
        ).bind(targetId, masjidId),
      ]);

      const updateResult = results[0];
      const updatedRow = (results[2]?.results[0] as TargetRow | undefined) ?? null;
      if (updateResult === undefined || updateResult.meta.changes === 0 || updatedRow === null) {
        return errorJson(c, 404, 'NOT_FOUND', 'Target dana tidak ditemukan.');
      }

      return okJson(c, toTargetDto(updatedRow, envelope.dataset), 200);
    },
  );

  return routes;
}
