import { t } from '../../ui/i18n';
import {
  INVENTORY_CONDITIONS,
  INVENTORY_SOURCES,
  inventoryConditionLabel,
  inventorySourceLabel,
  summarizeInventory,
  type InventoryCondition,
  type InventoryLogAction,
  type InventorySource,
} from '../../../domain/inventory';
import { textLength } from '../../../domain/primitives';
import type {
  InventoryItemDto,
  InventoryListResponseDto,
  InventorySummaryDto,
} from '../../../shared/contracts';
import type {
  CreateInventoryItemRequest,
  InventoryQuery,
  UpdateInventoryItemRequest,
} from '../../api/client';

export interface InventorySelectOption {
  value: string;
  label: string;
}

export const INVENTORY_CODE_MAX = 40;
export const INVENTORY_NAME_MAX = 160;
export const INVENTORY_CATEGORY_MAX = 80;
export const INVENTORY_UNIT_MAX = 32;
export const INVENTORY_LOCATION_MAX = 160;
export const INVENTORY_NOTES_MAX = 500;
export const INVENTORY_MAX_QUANTITY = 1_000_000;
export const INVENTORY_MIN_YEAR = 1900;
export const INVENTORY_MAX_YEAR = 2100;

export const CONDITION_OPTIONS: readonly InventorySelectOption[] = INVENTORY_CONDITIONS.map(
  (condition) => ({
    value: condition,
    label: inventoryConditionLabel(condition),
  }),
);

export const SOURCE_OPTIONS: readonly InventorySelectOption[] = INVENTORY_SOURCES.map(
  (source) => ({
    value: source,
    label: inventorySourceLabel(source),
  }),
);

const LOG_ACTION_LABELS: Record<InventoryLogAction, string> = {
  create: t("Buat Baru", "Create"),
  adjust_qty: t("Ubah Stok", "Adjust stock"),
  condition_change: t("Ubah Kondisi", "Change condition"),
  update: t("Pembaruan", "Update"),
};

const CONDITION_BADGE_CLASS: Record<InventoryCondition, string> = {
  good: 'entry-badge entry-badge-primary',
  needs_repair: 'entry-badge entry-badge-warning',
  damaged: 'entry-badge entry-badge-danger',
  disposed: 'entry-badge entry-badge-neutral',
};

/** Returns Indonesian display label for an inventory history log action. */
export function inventoryLogActionLabel(action: InventoryLogAction): string {
  return LOG_ACTION_LABELS[action];
}

/** Formats stock quantity delta with explicit leading + for positive increases. */
export function formatInventoryDeltaQty(deltaQty: number): string {
  return deltaQty > 0 ? `+${String(deltaQty)}` : String(deltaQty);
}

/** Returns CSS badge classes corresponding to an inventory condition. */
export function inventoryConditionBadgeClass(condition: InventoryCondition): string {
  return CONDITION_BADGE_CLASS[condition];
}

/** Builds a safe lowercase ASCII filename for inventory handover CSV export. */
export function handoverCsvFileName(masjidName: string, issuedDate: string): string {
  const cleaned = masjidName
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const masjidSlug = cleaned || 'masjid';
  const safeDate = /^\d{4}-\d{2}-\d{2}$/.test(issuedDate) ? issuedDate : 'hari-ini';
  return `serah-terima-inventaris-${masjidSlug}-${safeDate}.csv`;
}

export interface InventoryReadySnapshot {
  masjidId: string;
  data: InventoryListResponseDto;
  wasFiltered: boolean;
}

export type InventoryViewLoadState =
  | {
      key: string;
      status: 'ready';
      data: InventoryListResponseDto;
      wasFiltered: boolean;
    }
  | {
      key: string;
      status: 'error';
      errorMessage: string;
    };

/** Returns true when an inventory query carries any search, condition, or source filter. */
export function isInventoryQueryFiltered(query: InventoryQuery): boolean {
  return query.q !== undefined || query.condition !== undefined || query.source !== undefined;
}

/** Computes handover summary matching whether the loaded item list came from a filtered query. */
export function resolveInventoryExportSummary(
  data: InventoryListResponseDto,
  wasFiltered: boolean,
): InventorySummaryDto {
  return wasFiltered ? summarizeInventory(data.items) : data.summary;
}

/** Resolves displayed inventory snapshot, fetching flag, and export guard from load/stale state. */
export function resolveInventoryExportView(params: {
  masjidId: string;
  activeState: InventoryViewLoadState | null;
  lastReady: InventoryReadySnapshot | null;
}): {
  readyData: InventoryListResponseDto | null;
  wasFiltered: boolean;
  isFetching: boolean;
  exportDisabled: boolean;
} {
  const readySource =
    params.activeState?.status === 'ready'
      ? params.activeState
      : params.lastReady?.masjidId === params.masjidId
        ? params.lastReady
        : null;
  const readyData = readySource?.data ?? null;
  const wasFiltered = readySource?.wasFiltered ?? false;
  const isFetching = params.activeState === null && readyData !== null;
  const exportDisabled =
    readyData === null || isFetching || params.activeState?.status === 'error';
  return { readyData, wasFiltered, isFetching, exportDisabled };
}

export interface InventoryFormState {
  editingId: string | null;
  code: string;
  name: string;
  category: string;
  quantity: string;
  unit: string;
  location: string;
  condition: InventoryCondition;
  source: InventorySource;
  acquiredYear: string;
  notes: string;
  logNote: string;
}

export interface ParsedInventoryDraft {
  code: string;
  name: string;
  category: string;
  quantity: number;
  unit: string;
  location: string;
  condition: InventoryCondition;
  source: InventorySource;
  acquiredYear: number | null;
  notes: string;
  logNote: string;
}

export function emptyInventoryForm(): InventoryFormState {
  return {
    editingId: null,
    code: '',
    name: '',
    category: '',
    quantity: '1',
    unit: 'unit',
    location: '',
    condition: 'good',
    source: 'beli',
    acquiredYear: '',
    notes: '',
    logNote: '',
  };
}

export function inventoryFormFromItem(item: InventoryItemDto): InventoryFormState {
  return {
    editingId: item.id,
    code: item.code,
    name: item.name,
    category: item.category,
    quantity: String(item.quantity),
    unit: item.unit,
    location: item.location,
    condition: item.condition,
    source: item.source,
    acquiredYear: item.acquiredYear === null ? '' : String(item.acquiredYear),
    notes: item.notes,
    logNote: '',
  };
}

export type ValidateInventoryResult =
  | { ok: true; parsed: ParsedInventoryDraft }
  | { ok: false; message: string; fieldErrors: Record<string, string> };

/** Validates inventory create/edit form inputs against Wave 2 worker bounds. */
export function validateInventoryForm(form: InventoryFormState): ValidateInventoryResult {
  const code = form.code.trim();
  const name = form.name.trim();
  const category = form.category.trim();
  const quantityRaw = form.quantity.trim();
  const unit = form.unit.trim();
  const location = form.location.trim();
  const yearRaw = form.acquiredYear.trim();
  const notes = form.notes.trim();
  const logNote = form.logNote.trim();

  const fieldErrors: Record<string, string> = {};

  if (textLength(code) < 1 || textLength(code) > INVENTORY_CODE_MAX) {
    fieldErrors['code'] =
      `Kode aset wajib diisi 1 hingga ${String(INVENTORY_CODE_MAX)} karakter.`;
  }
  if (textLength(name) < 1 || textLength(name) > INVENTORY_NAME_MAX) {
    fieldErrors['name'] =
      `Nama aset wajib diisi 1 hingga ${String(INVENTORY_NAME_MAX)} karakter.`;
  }
  if (textLength(category) > INVENTORY_CATEGORY_MAX) {
    fieldErrors['category'] =
      `Kategori aset maksimal ${String(INVENTORY_CATEGORY_MAX)} karakter.`;
  }

  let quantity = 0;
  if (!/^\d+$/.test(quantityRaw)) {
    fieldErrors['quantity'] =
      `Jumlah aset harus bilangan bulat antara 0 hingga ${String(INVENTORY_MAX_QUANTITY)}.`;
  } else {
    quantity = Number(quantityRaw);
    if (!Number.isSafeInteger(quantity) || quantity < 0 || quantity > INVENTORY_MAX_QUANTITY) {
      fieldErrors['quantity'] =
        `Jumlah aset harus bilangan bulat antara 0 hingga ${String(INVENTORY_MAX_QUANTITY)}.`;
    }
  }

  if (textLength(unit) < 1 || textLength(unit) > INVENTORY_UNIT_MAX) {
    fieldErrors['unit'] =
      `Satuan aset wajib diisi 1 hingga ${String(INVENTORY_UNIT_MAX)} karakter.`;
  }
  if (textLength(location) > INVENTORY_LOCATION_MAX) {
    fieldErrors['location'] =
      `Lokasi aset maksimal ${String(INVENTORY_LOCATION_MAX)} karakter.`;
  }

  let acquiredYear: number | null = null;
  if (yearRaw !== '') {
    if (!/^\d{4}$/.test(yearRaw)) {
      fieldErrors['acquiredYear'] =
        `Tahun perolehan harus bilangan bulat antara ${String(INVENTORY_MIN_YEAR)} hingga ${String(INVENTORY_MAX_YEAR)}.`;
    } else {
      const yearNum = Number(yearRaw);
      if (yearNum < INVENTORY_MIN_YEAR || yearNum > INVENTORY_MAX_YEAR) {
        fieldErrors['acquiredYear'] =
          `Tahun perolehan harus bilangan bulat antara ${String(INVENTORY_MIN_YEAR)} hingga ${String(INVENTORY_MAX_YEAR)}.`;
      } else {
        acquiredYear = yearNum;
      }
    }
  }

  if (textLength(notes) > INVENTORY_NOTES_MAX) {
    fieldErrors['notes'] = `Catatan aset maksimal ${String(INVENTORY_NOTES_MAX)} karakter.`;
  }
  if (textLength(logNote) > INVENTORY_NOTES_MAX) {
    fieldErrors['logNote'] =
      `Catatan riwayat maksimal ${String(INVENTORY_NOTES_MAX)} karakter.`;
  }

  if (Object.keys(fieldErrors).length > 0) {
    return {
      ok: false,
      message: t("Periksa kembali isian aset inventaris di bawah ini.", "Check the asset details."),
      fieldErrors,
    };
  }

  return {
    ok: true,
    parsed: {
      code,
      name,
      category,
      quantity,
      unit,
      location,
      condition: form.condition,
      source: form.source,
      acquiredYear,
      notes,
      logNote,
    },
  };
}

/** Builds a clean POST payload omitting empty optional strings and null acquiredYear. */
export function buildCreateInventoryPayload(
  draft: ParsedInventoryDraft,
): CreateInventoryItemRequest {
  return {
    code: draft.code,
    name: draft.name,
    quantity: draft.quantity,
    unit: draft.unit,
    condition: draft.condition,
    source: draft.source,
    ...(draft.category !== '' ? { category: draft.category } : {}),
    ...(draft.location !== '' ? { location: draft.location } : {}),
    ...(draft.acquiredYear !== null ? { acquiredYear: draft.acquiredYear } : {}),
    ...(draft.notes !== '' ? { notes: draft.notes } : {}),
    ...(draft.logNote !== '' ? { logNote: draft.logNote } : {}),
  };
}

/**
 * Builds a minimal PATCH payload: omits unchanged/empty optional string fields
 * (never sending null for strings), and sends acquiredYear: null only when cleared.
 */
export function buildUpdateInventoryPayload(
  original: InventoryItemDto,
  draft: ParsedInventoryDraft,
): UpdateInventoryItemRequest {
  const patch: UpdateInventoryItemRequest = {};

  if (draft.code !== original.code) patch.code = draft.code;
  if (draft.name !== original.name) patch.name = draft.name;
  if (draft.category !== original.category) patch.category = draft.category;
  if (draft.quantity !== original.quantity) patch.quantity = draft.quantity;
  if (draft.unit !== original.unit) patch.unit = draft.unit;
  if (draft.location !== original.location) patch.location = draft.location;
  if (draft.condition !== original.condition) patch.condition = draft.condition;
  if (draft.acquiredYear !== original.acquiredYear) patch.acquiredYear = draft.acquiredYear;
  if (draft.source !== original.source) patch.source = draft.source;
  if (draft.notes !== original.notes) patch.notes = draft.notes;
  if (draft.logNote !== '') patch.logNote = draft.logNote;

  return patch;
}
