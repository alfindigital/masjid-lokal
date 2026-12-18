import type { InventoryItemDto, InventorySummaryDto } from '../shared/contracts';

// Pure Wave 2 inventory status, summary, and handover CSV export helpers (FR-12).
// Zero DOM, React, Worker, D1, or Node API dependencies.

export const INVENTORY_CONDITIONS = ['good', 'needs_repair', 'damaged', 'disposed'] as const;
export type InventoryCondition = (typeof INVENTORY_CONDITIONS)[number];

export const INVENTORY_SOURCES = ['wakaf', 'beli', 'hibah'] as const;
export type InventorySource = (typeof INVENTORY_SOURCES)[number];

export const INVENTORY_LOG_ACTIONS = [
  'create',
  'update',
  'adjust_qty',
  'condition_change',
] as const;
export type InventoryLogAction = (typeof INVENTORY_LOG_ACTIONS)[number];

const CONDITION_LABELS: Record<InventoryCondition, string> = {
  good: 'Baik',
  needs_repair: 'Perlu Perbaikan',
  damaged: 'Rusak',
  disposed: 'Dihapuskan',
};

const SOURCE_LABELS: Record<InventorySource, string> = {
  wakaf: 'Wakaf',
  beli: 'Beli',
  hibah: 'Hibah',
};

export const INVENTORY_HANDOVER_CSV_HEADERS = [
  'Kode',
  'Nama Aset',
  'Kategori',
  'Jumlah',
  'Satuan',
  'Lokasi',
  'Kondisi',
  'Sumber',
  'Tahun Perolehan',
  'Catatan',
] as const;

const BOM = '\uFEFF';
const RECORD_END = '\r\n';
const FORMULA_AFTER_WHITESPACE = /^\s*[=+\-@\uFF1D\uFF0B\uFF0D\uFF20]/u;
const LEADING_TAB_OR_CR = /^[ \u00A0]*[\t\r]/;

function neutralizeFormula(value: string): string {
  return LEADING_TAB_OR_CR.test(value) || FORMULA_AFTER_WHITESPACE.test(value)
    ? `'${value}`
    : value;
}

function csvCell(value: string): string {
  return `"${neutralizeFormula(value).replace(/"/g, '""')}"`;
}

/** Returns Indonesian display label for an inventory condition. */
export function inventoryConditionLabel(condition: InventoryCondition): string {
  return CONDITION_LABELS[condition];
}

/** Returns Indonesian display label for an inventory acquisition source. */
export function inventorySourceLabel(source: InventorySource): string {
  return SOURCE_LABELS[source];
}

/** Summarizes inventory item types, active types, active units (excluding disposed), condition, and source counts. */
export function summarizeInventory(
  items: readonly Pick<InventoryItemDto, 'quantity' | 'condition' | 'source'>[],
): InventorySummaryDto {
  const byCondition: Record<InventoryCondition, number> = {
    good: 0,
    needs_repair: 0,
    damaged: 0,
    disposed: 0,
  };
  const bySource: Record<InventorySource, number> = {
    wakaf: 0,
    beli: 0,
    hibah: 0,
  };

  let activeTypes = 0;
  let totalActiveUnits = 0;

  for (const item of items) {
    byCondition[item.condition] += 1;
    bySource[item.source] += 1;
    if (item.condition !== 'disposed') {
      activeTypes += 1;
      totalActiveUnits += Math.max(0, Math.trunc(item.quantity));
    }
  }

  return {
    totalTypes: items.length,
    activeTypes,
    totalActiveUnits,
    byCondition,
    bySource,
  };
}

/**
 * Formats an RFC 4180 UTF-8 BOM CSV for inventory handover lists with formula neutralization.
 */
export function formatInventoryHandoverCsv(
  items: readonly InventoryItemDto[],
  meta: { masjidName: string; issuedAt: string; delimiter?: ';' | ',' },
): string {
  const delimiter: ';' | ',' = meta.delimiter ?? ';';
  const paddingCount = INVENTORY_HANDOVER_CSV_HEADERS.length - 2;
  const emptyPadding = Array.from({ length: paddingCount }, () => '');

  const rows: string[] = [
    [csvCell('Masjid'), csvCell(meta.masjidName), ...emptyPadding].join(delimiter),
    [csvCell('Diterbitkan'), csvCell(meta.issuedAt), ...emptyPadding].join(delimiter),
    INVENTORY_HANDOVER_CSV_HEADERS.join(delimiter),
    ...items.map((item) => {
      const qtyText = item.quantity < 0 ? csvCell(String(item.quantity)) : String(item.quantity);
      const yearText =
        item.acquiredYear === null
          ? ''
          : item.acquiredYear < 0
            ? csvCell(String(item.acquiredYear))
            : String(item.acquiredYear);

      return [
        csvCell(item.code),
        csvCell(item.name),
        csvCell(item.category),
        qtyText,
        csvCell(item.unit),
        csvCell(item.location),
        csvCell(inventoryConditionLabel(item.condition)),
        csvCell(inventorySourceLabel(item.source)),
        yearText,
        csvCell(item.notes),
      ].join(delimiter);
    }),
  ];

  return `${BOM}${rows.join(RECORD_END)}${RECORD_END}`;
}
