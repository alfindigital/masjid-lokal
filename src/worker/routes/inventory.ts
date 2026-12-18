import { Hono } from 'hono';
import {
  INVENTORY_CONDITIONS,
  INVENTORY_SOURCES,
  summarizeInventory,
  type InventoryCondition,
  type InventoryLogAction,
  type InventorySource,
} from '../../domain/inventory';
import { textLength } from '../../domain/primitives';
import type {
  InventoryItemDto,
  InventoryListResponseDto,
  InventoryLogDto,
} from '../../shared/contracts';
import { newId } from '../auth/crypto';
import { requireMasjidRole, requireUser, type WorkerAppEnv } from '../auth/middleware';
import { errorJson, isUniqueConstraintError, okJson, readJsonObject } from '../lib/response';

const CODE_MAX = 40;
const NAME_MAX = 160;
const CATEGORY_MAX = 80;
const UNIT_MAX = 32;
const LOCATION_MAX = 160;
const NOTES_MAX = 500;
const MAX_QUANTITY = 1_000_000;
const MIN_ACQUIRED_YEAR = 1900;
const MAX_ACQUIRED_YEAR = 2100;
const DEFAULT_CREATE_LOG_NOTE = 'Aset baru dicatat.';

export interface InventoryItemRow {
  id: string;
  masjid_id: string;
  code: string;
  name: string;
  category: string;
  quantity: number;
  unit: string;
  location: string;
  condition: InventoryCondition;
  acquired_year: number | null;
  source: InventorySource;
  notes: string;
  updated_at: string;
}

export interface InventoryLogRow {
  id: string;
  masjid_id: string;
  item_id: string;
  actor_user_id: string;
  actor_name: string;
  action: InventoryLogAction;
  delta_qty: number;
  condition_after: InventoryCondition;
  note: string;
  created_at: string;
}

export const INVENTORY_ITEM_COLUMNS = `id, masjid_id, code, name, category, quantity, unit,
  location, condition, acquired_year, source, notes, updated_at`;

export const INVENTORY_LOG_COLUMNS = `l.id, l.masjid_id, l.item_id, l.actor_user_id,
  u.name AS actor_name, l.action, l.delta_qty, l.condition_after, l.note, l.created_at`;

export function toInventoryItemDto(row: InventoryItemRow): InventoryItemDto {
  return {
    id: row.id,
    masjidId: row.masjid_id,
    code: row.code,
    name: row.name,
    category: row.category,
    quantity: row.quantity,
    unit: row.unit,
    location: row.location,
    condition: row.condition,
    acquiredYear: row.acquired_year,
    source: row.source,
    notes: row.notes,
    updatedAt: row.updated_at,
  };
}

export function toInventoryLogDto(row: InventoryLogRow): InventoryLogDto {
  return {
    id: row.id,
    masjidId: row.masjid_id,
    itemId: row.item_id,
    actorUserId: row.actor_user_id,
    actorName: row.actor_name,
    action: row.action,
    deltaQty: row.delta_qty,
    conditionAfter: row.condition_after,
    note: row.note,
    createdAt: row.created_at,
  };
}

function isInventoryCondition(value: unknown): value is InventoryCondition {
  return typeof value === 'string' && (INVENTORY_CONDITIONS as readonly string[]).includes(value);
}

function isInventorySource(value: unknown): value is InventorySource {
  return typeof value === 'string' && (INVENTORY_SOURCES as readonly string[]).includes(value);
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

function parseQuantity(raw: unknown, fieldErrors: Record<string, string>): number | null {
  if (
    typeof raw !== 'number' ||
    !Number.isSafeInteger(raw) ||
    raw < 0 ||
    raw > MAX_QUANTITY
  ) {
    fieldErrors['quantity'] =
      `Jumlah aset harus bilangan bulat antara 0 hingga ${String(MAX_QUANTITY)}.`;
    return null;
  }
  return raw;
}

function parseCondition(
  raw: unknown,
  fieldErrors: Record<string, string>,
): InventoryCondition | null {
  if (!isInventoryCondition(raw)) {
    fieldErrors['condition'] =
      'Kondisi aset harus salah satu dari: good, needs_repair, damaged, atau disposed.';
    return null;
  }
  return raw;
}

function parseSource(raw: unknown, fieldErrors: Record<string, string>): InventorySource | null {
  if (!isInventorySource(raw)) {
    fieldErrors['source'] = 'Sumber aset harus salah satu dari: wakaf, beli, atau hibah.';
    return null;
  }
  return raw;
}

function parseAcquiredYear(
  raw: unknown,
  fieldErrors: Record<string, string>,
): number | null | undefined {
  if (raw === null) return null;
  if (
    typeof raw !== 'number' ||
    !Number.isSafeInteger(raw) ||
    raw < MIN_ACQUIRED_YEAR ||
    raw > MAX_ACQUIRED_YEAR
  ) {
    fieldErrors['acquiredYear'] =
      `Tahun perolehan harus bilangan bulat antara ${String(MIN_ACQUIRED_YEAR)} hingga ${String(MAX_ACQUIRED_YEAR)}.`;
    return undefined;
  }
  return raw;
}

export function createInventoryRoutes(): Hono<WorkerAppEnv> {
  const routes = new Hono<WorkerAppEnv>();

  routes.get('/:id/inventory', requireUser, requireMasjidRole('ledger:read'), async (c) => {
    const fieldErrors: Record<string, string> = {};
    const qRaw = c.req.query('q')?.trim() ?? '';
    const conditionRaw = c.req.query('condition')?.trim() ?? '';
    const sourceRaw = c.req.query('source')?.trim() ?? '';
    const locationRaw = c.req.query('location')?.trim() ?? '';

    let conditionFilter: InventoryCondition | null = null;
    if (conditionRaw.length > 0) {
      if (!isInventoryCondition(conditionRaw)) {
        fieldErrors['condition'] = 'Filter kondisi aset tidak valid.';
      } else {
        conditionFilter = conditionRaw;
      }
    }

    let sourceFilter: InventorySource | null = null;
    if (sourceRaw.length > 0) {
      if (!isInventorySource(sourceRaw)) {
        fieldErrors['source'] = 'Filter sumber aset tidak valid.';
      } else {
        sourceFilter = sourceRaw;
      }
    }

    if (Object.keys(fieldErrors).length > 0) {
      return errorJson(c, 400, 'VALIDATION_ERROR', 'Parameter filter inventaris tidak valid.', {
        fieldErrors,
      });
    }

    const masjidId = c.get('masjidId');
    const rows = await c.env.DB.prepare(
      `SELECT ${INVENTORY_ITEM_COLUMNS}
       FROM inventory_items
       WHERE masjid_id = ?
       ORDER BY CASE condition WHEN 'disposed' THEN 1 ELSE 0 END, name ASC, code ASC`,
    )
      .bind(masjidId)
      .all<InventoryItemRow>();

    const allItems = rows.results.map(toInventoryItemDto);
    const summary = summarizeInventory(allItems);

    const qNeedle = qRaw.toLocaleLowerCase('id-ID');
    const locationNeedle = locationRaw.toLocaleLowerCase('id-ID');

    const items = allItems.filter((item) => {
      if (conditionFilter !== null && item.condition !== conditionFilter) {
        return false;
      }
      if (sourceFilter !== null && item.source !== sourceFilter) {
        return false;
      }
      if (
        locationNeedle.length > 0 &&
        !item.location.toLocaleLowerCase('id-ID').includes(locationNeedle)
      ) {
        return false;
      }
      if (qNeedle.length > 0) {
        const matchesQuery =
          item.code.toLocaleLowerCase('id-ID').includes(qNeedle) ||
          item.name.toLocaleLowerCase('id-ID').includes(qNeedle) ||
          item.category.toLocaleLowerCase('id-ID').includes(qNeedle) ||
          item.location.toLocaleLowerCase('id-ID').includes(qNeedle) ||
          item.notes.toLocaleLowerCase('id-ID').includes(qNeedle);
        if (!matchesQuery) return false;
      }
      return true;
    });

    const response: InventoryListResponseDto = { items, summary };
    return okJson(c, response, 200);
  });

  routes.post('/:id/inventory', requireUser, requireMasjidRole('inventory:write'), async (c) => {
    const parsed = await readJsonObject(c);
    if (!parsed.ok) {
      return errorJson(c, 400, 'VALIDATION_ERROR', 'Format permintaan JSON tidak valid.');
    }

    const body = parsed.value;
    const fieldErrors: Record<string, string> = {};

    const code = parseRequiredText(body['code'], 'code', 'Kode aset', CODE_MAX, fieldErrors);
    const name = parseRequiredText(body['name'], 'name', 'Nama aset', NAME_MAX, fieldErrors);
    const category =
      body['category'] === undefined
        ? ''
        : parseOptionalText(
            body['category'],
            'category',
            'Kategori aset',
            CATEGORY_MAX,
            true,
            fieldErrors,
          );
    const quantity = parseQuantity(body['quantity'], fieldErrors);
    const unit =
      body['unit'] === undefined
        ? 'unit'
        : parseRequiredText(body['unit'], 'unit', 'Satuan aset', UNIT_MAX, fieldErrors);
    const location =
      body['location'] === undefined
        ? ''
        : parseOptionalText(
            body['location'],
            'location',
            'Lokasi aset',
            LOCATION_MAX,
            true,
            fieldErrors,
          );
    const condition =
      body['condition'] === undefined
        ? 'good'
        : parseCondition(body['condition'], fieldErrors);
    const acquiredYear =
      body['acquiredYear'] === undefined
        ? null
        : parseAcquiredYear(body['acquiredYear'], fieldErrors);
    const source =
      body['source'] === undefined ? 'beli' : parseSource(body['source'], fieldErrors);
    const notes =
      body['notes'] === undefined
        ? ''
        : parseOptionalText(body['notes'], 'notes', 'Catatan aset', NOTES_MAX, true, fieldErrors);
    const rawLogNote =
      body['logNote'] === undefined || body['logNote'] === null
        ? DEFAULT_CREATE_LOG_NOTE
        : parseOptionalText(
            body['logNote'],
            'logNote',
            'Catatan riwayat',
            NOTES_MAX,
            false,
            fieldErrors,
          );
    const logNote =
      rawLogNote === null
        ? null
        : rawLogNote.length === 0
          ? DEFAULT_CREATE_LOG_NOTE
          : rawLogNote;

    if (
      Object.keys(fieldErrors).length > 0 ||
      code === null ||
      name === null ||
      category === null ||
      quantity === null ||
      unit === null ||
      location === null ||
      condition === null ||
      acquiredYear === undefined ||
      source === null ||
      notes === null ||
      logNote === null
    ) {
      return errorJson(c, 400, 'VALIDATION_ERROR', 'Data aset inventaris tidak valid.', {
        fieldErrors,
      });
    }

    const masjidId = c.get('masjidId');
    const actor = c.get('user');
    const itemId = newId();
    const logId = newId();
    const nowIso = new Date().toISOString();

    const itemRow: InventoryItemRow = {
      id: itemId,
      masjid_id: masjidId,
      code,
      name,
      category,
      quantity,
      unit,
      location,
      condition,
      acquired_year: acquiredYear,
      source,
      notes,
      updated_at: nowIso,
    };

    const logRow: InventoryLogRow = {
      id: logId,
      masjid_id: masjidId,
      item_id: itemId,
      actor_user_id: actor.id,
      actor_name: actor.name,
      action: 'create',
      delta_qty: quantity,
      condition_after: condition,
      note: logNote,
      created_at: nowIso,
    };

    try {
      await c.env.DB.batch([
        c.env.DB.prepare(
          `INSERT INTO inventory_items (
             id, masjid_id, code, name, category, quantity, unit, location,
             condition, acquired_year, source, notes, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).bind(
          itemRow.id,
          itemRow.masjid_id,
          itemRow.code,
          itemRow.name,
          itemRow.category,
          itemRow.quantity,
          itemRow.unit,
          itemRow.location,
          itemRow.condition,
          itemRow.acquired_year,
          itemRow.source,
          itemRow.notes,
          itemRow.updated_at,
        ),
        c.env.DB.prepare(
          `INSERT INTO inventory_logs (
             id, masjid_id, item_id, actor_user_id, action, delta_qty,
             condition_after, note, created_at
           )
           SELECT ?, ?, ?, ?, 'create', ?, ?, ?, ?
           WHERE EXISTS (
             SELECT 1 FROM inventory_items WHERE id = ? AND masjid_id = ?
           )`,
        ).bind(
          logRow.id,
          masjidId,
          itemId,
          actor.id,
          quantity,
          condition,
          logNote,
          nowIso,
          itemId,
          masjidId,
        ),
        c.env.DB.prepare(
          `INSERT INTO audit_events (
             id, masjid_id, actor_user_id, module, action, entity_ids_json,
             reason, command_id, revision_after, created_at
           )
           SELECT ?, ?, ?, 'inventory', 'create_inventory_item', ?, '', ?, NULL, ?
           WHERE EXISTS (
             SELECT 1 FROM inventory_items WHERE id = ? AND masjid_id = ?
           )`,
        ).bind(
          newId(),
          masjidId,
          actor.id,
          JSON.stringify([itemId]),
          newId(),
          nowIso,
          itemId,
          masjidId,
        ),
      ]);
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        return errorJson(
          c,
          409,
          'CONFLICT',
          'Kode aset sudah dipakai oleh barang lain di masjid ini.',
          { fieldErrors: { code: 'Kode aset sudah dipakai di masjid ini.' } },
        );
      }
      throw err;
    }

    return okJson(
      c,
      {
        item: toInventoryItemDto(itemRow),
        log: toInventoryLogDto(logRow),
      },
      201,
    );
  });

  routes.patch(
    '/:id/inventory/:itemId',
    requireUser,
    requireMasjidRole('inventory:write'),
    async (c) => {
      const itemId = c.req.param('itemId').trim();
      if (itemId.length === 0) {
        return errorJson(c, 404, 'NOT_FOUND', 'Aset inventaris tidak ditemukan.');
      }

      const parsed = await readJsonObject(c);
      if (!parsed.ok) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Format permintaan JSON tidak valid.');
      }

      const body = parsed.value;
      const fieldErrors: Record<string, string> = {};
      const assignments: string[] = [];
      const bindings: unknown[] = [];

      let hasAnyPatchField = false;
      let nextQuantity: number | null = null;
      let nextCondition: InventoryCondition | null = null;
      let logNote = '';

      if (body['code'] !== undefined) {
        hasAnyPatchField = true;
        const code = parseRequiredText(body['code'], 'code', 'Kode aset', CODE_MAX, fieldErrors);
        if (code !== null) {
          assignments.push('code = ?');
          bindings.push(code);
        }
      }

      if (body['name'] !== undefined) {
        hasAnyPatchField = true;
        const name = parseRequiredText(body['name'], 'name', 'Nama aset', NAME_MAX, fieldErrors);
        if (name !== null) {
          assignments.push('name = ?');
          bindings.push(name);
        }
      }

      if (body['category'] !== undefined) {
        hasAnyPatchField = true;
        const category = parseOptionalText(
          body['category'],
          'category',
          'Kategori aset',
          CATEGORY_MAX,
          false,
          fieldErrors,
        );
        if (category !== null) {
          assignments.push('category = ?');
          bindings.push(category);
        }
      }

      if (body['quantity'] !== undefined) {
        hasAnyPatchField = true;
        const quantity = parseQuantity(body['quantity'], fieldErrors);
        if (quantity !== null) {
          nextQuantity = quantity;
          assignments.push('quantity = ?');
          bindings.push(quantity);
        }
      }

      if (body['unit'] !== undefined) {
        hasAnyPatchField = true;
        const unit = parseRequiredText(
          body['unit'],
          'unit',
          'Satuan aset',
          UNIT_MAX,
          fieldErrors,
        );
        if (unit !== null) {
          assignments.push('unit = ?');
          bindings.push(unit);
        }
      }

      if (body['location'] !== undefined) {
        hasAnyPatchField = true;
        const location = parseOptionalText(
          body['location'],
          'location',
          'Lokasi aset',
          LOCATION_MAX,
          false,
          fieldErrors,
        );
        if (location !== null) {
          assignments.push('location = ?');
          bindings.push(location);
        }
      }

      if (body['condition'] !== undefined) {
        hasAnyPatchField = true;
        const condition = parseCondition(body['condition'], fieldErrors);
        if (condition !== null) {
          nextCondition = condition;
          assignments.push('condition = ?');
          bindings.push(condition);
        }
      }

      if (body['acquiredYear'] !== undefined) {
        hasAnyPatchField = true;
        const acquiredYear = parseAcquiredYear(body['acquiredYear'], fieldErrors);
        if (acquiredYear !== undefined) {
          assignments.push('acquired_year = ?');
          bindings.push(acquiredYear);
        }
      }

      if (body['source'] !== undefined) {
        hasAnyPatchField = true;
        const source = parseSource(body['source'], fieldErrors);
        if (source !== null) {
          assignments.push('source = ?');
          bindings.push(source);
        }
      }

      if (body['notes'] !== undefined) {
        hasAnyPatchField = true;
        const notes = parseOptionalText(
          body['notes'],
          'notes',
          'Catatan aset',
          NOTES_MAX,
          false,
          fieldErrors,
        );
        if (notes !== null) {
          assignments.push('notes = ?');
          bindings.push(notes);
        }
      }

      if (body['logNote'] !== undefined) {
        hasAnyPatchField = true;
        const parsedNote = parseOptionalText(
          body['logNote'],
          'logNote',
          'Catatan riwayat',
          NOTES_MAX,
          false,
          fieldErrors,
        );
        if (parsedNote !== null) {
          logNote = parsedNote;
        }
      }

      if (Object.keys(fieldErrors).length > 0) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Perubahan aset inventaris tidak valid.', {
          fieldErrors,
        });
      }

      if (!hasAnyPatchField) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Tidak ada perubahan yang dikirim.');
      }

      const masjidId = c.get('masjidId');
      const actor = c.get('user');
      const logId = newId();
      const updatedAt = new Date().toISOString();

      assignments.push('updated_at = ?');
      bindings.push(updatedAt, itemId, masjidId);

      // Insert log BEFORE UPDATE in a single atomic batch so delta_qty and condition_after
      // always reflect the committed row state inside the transaction, and roll back cleanly on error.
      let results: D1Result[];
      try {
        results = await c.env.DB.batch([
          c.env.DB.prepare(
            `INSERT INTO inventory_logs (
               id, masjid_id, item_id, actor_user_id, action, delta_qty,
               condition_after, note, created_at
             )
             SELECT
               ?,
               masjid_id,
               id,
               ?,
               CASE
                 WHEN ? IS NOT NULL AND ? != condition THEN 'condition_change'
                 WHEN ? IS NOT NULL AND ? != quantity THEN 'adjust_qty'
                 ELSE 'update'
               END,
               CASE
                 WHEN ? IS NOT NULL THEN (? - quantity)
                 ELSE 0
               END,
               COALESCE(?, condition),
               ?,
               ?
             FROM inventory_items
             WHERE id = ? AND masjid_id = ?`,
          ).bind(
            logId,
            actor.id,
            nextCondition,
            nextCondition,
            nextQuantity,
            nextQuantity,
            nextQuantity,
            nextQuantity,
            nextCondition,
            logNote,
            updatedAt,
            itemId,
            masjidId,
          ),
          c.env.DB.prepare(
            `UPDATE inventory_items SET ${assignments.join(', ')} WHERE id = ? AND masjid_id = ?`,
          ).bind(...bindings),
          c.env.DB.prepare(
            `INSERT INTO audit_events (
               id, masjid_id, actor_user_id, module, action, entity_ids_json,
               reason, command_id, revision_after, created_at
             )
             SELECT ?, ?, ?, 'inventory', 'update_inventory_item', ?, '', ?, NULL, ?
             WHERE EXISTS (
               SELECT 1 FROM inventory_items WHERE id = ? AND masjid_id = ?
             )`,
          ).bind(
            newId(),
            masjidId,
            actor.id,
            JSON.stringify([itemId]),
            newId(),
            updatedAt,
            itemId,
            masjidId,
          ),
          c.env.DB.prepare(
            `SELECT ${INVENTORY_ITEM_COLUMNS}
             FROM inventory_items
             WHERE id = ? AND masjid_id = ?`,
          ).bind(itemId, masjidId),
          c.env.DB.prepare(
            `SELECT ${INVENTORY_LOG_COLUMNS}
             FROM inventory_logs l
             JOIN users u ON u.id = l.actor_user_id
             WHERE l.id = ? AND l.masjid_id = ?`,
          ).bind(logId, masjidId),
        ]);
      } catch (err) {
        if (isUniqueConstraintError(err)) {
          return errorJson(
            c,
            409,
            'CONFLICT',
            'Kode aset sudah dipakai oleh barang lain di masjid ini.',
            { fieldErrors: { code: 'Kode aset sudah dipakai di masjid ini.' } },
          );
        }
        throw err;
      }

      const updateResult = results[1];
      const updatedRow = (results[3]?.results[0] as InventoryItemRow | undefined) ?? null;
      const createdLogRow = (results[4]?.results[0] as InventoryLogRow | undefined) ?? null;
      if (
        updateResult === undefined ||
        updateResult.meta.changes === 0 ||
        updatedRow === null ||
        createdLogRow === null
      ) {
        return errorJson(c, 404, 'NOT_FOUND', 'Aset inventaris tidak ditemukan.');
      }

      return okJson(
        c,
        {
          item: toInventoryItemDto(updatedRow),
          log: toInventoryLogDto(createdLogRow),
        },
        200,
      );
    },
  );

  routes.get(
    '/:id/inventory/:itemId/logs',
    requireUser,
    requireMasjidRole('ledger:read'),
    async (c) => {
      const itemId = c.req.param('itemId').trim();
      if (itemId.length === 0) {
        return errorJson(c, 404, 'NOT_FOUND', 'Aset inventaris tidak ditemukan.');
      }

      const masjidId = c.get('masjidId');
      const results = await c.env.DB.batch([
        c.env.DB.prepare(
          `SELECT id FROM inventory_items WHERE id = ? AND masjid_id = ?`,
        ).bind(itemId, masjidId),
        c.env.DB.prepare(
          `SELECT ${INVENTORY_LOG_COLUMNS}
           FROM inventory_logs l
           JOIN users u ON u.id = l.actor_user_id
           WHERE l.masjid_id = ? AND l.item_id = ?
           ORDER BY l.created_at DESC, l.rowid DESC`,
        ).bind(masjidId, itemId),
      ]);

      const existsRows = results[0]?.results ?? [];
      if (existsRows.length === 0) {
        return errorJson(c, 404, 'NOT_FOUND', 'Aset inventaris tidak ditemukan.');
      }

      const logRows = (results[1]?.results ?? []) as InventoryLogRow[];
      return okJson(c, logRows.map(toInventoryLogDto), 200);
    },
  );

  return routes;
}
