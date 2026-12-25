import { t } from '../../ui/i18n';
import {
  inventoryConditionLabel,
  inventorySourceLabel,
} from '../../../domain/inventory';
import type { TimeZone } from '../../../domain/model';
import type { InventoryItemDto, InventorySummaryDto } from '../../../shared/contracts';
import { formatDateTime } from '../../ui/format';
import { oneLine } from '../reports/csv';
import {
  PRINT_BODY_CLASS,
  PRINT_ROOT_ID,
  triggerPrintWithCleanup,
  unmountPrintReport,
} from '../reports/print';

export interface PrintInventoryHandoverInput {
  masjidName: string;
  masjidCity: string;
  items: readonly InventoryItemDto[];
  summary: InventorySummaryDto;
  issuedAt: string;
  timeZone?: TimeZone | undefined;
}

const HANDOVER_HEADERS = [
  'No',
  t("Kode", "Code"),
  t("Nama Aset", "Asset name"),
  t("Kategori", "Category"),
  t("Jumlah & Satuan", "Quantity and unit"),
  t("Lokasi", "Location"),
  t("Kondisi", "Condition"),
  t("Sumber", "Source"),
  t("Tahun", "Year"),
  t("Catatan", "Notes"),
] as const;

const HANDOVER_COLUMN_CLASSES = [
  'print-amount',
  'print-note-cell',
  'print-note-cell',
  'print-note-cell',
  'print-handover-qty',
  'print-note-cell',
  undefined,
  undefined,
  'print-amount',
  'print-note-cell',
] as const;

const SIGNATURE_ROLES = [
  t("Yang Menyerahkan", "Handed over by"),
  t("Yang Menerima", "Received by"),
  t("Mengetahui (Ketua DKM)", "Approved by (chair)"),
] as const;

function el(doc: Document, tag: string, text?: string, className?: string): HTMLElement {
  const node = doc.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className !== undefined) node.className = className;
  return node;
}

function appendTableRow(
  doc: Document,
  parent: HTMLElement,
  cells: readonly string[],
  cellTag: 'td' | 'th',
  classes: readonly (string | undefined)[] = [],
): void {
  const tr = el(doc, 'tr');
  cells.forEach((text, index) => {
    tr.append(el(doc, cellTag, text, classes[index]));
  });
  parent.append(tr);
}

function formatIssuedLabel(issuedAt: string, timeZone: TimeZone): string {
  const trimmed = issuedAt.trim();
  if (trimmed === '') return '-';
  if (Number.isNaN(Date.parse(trimmed))) return oneLine(trimmed);
  return formatDateTime(trimmed, timeZone);
}

function buildSummaryTable(doc: Document, summary: InventorySummaryDto): HTMLElement {
  const table = el(doc, 'table', undefined, 'print-summary');
  const tbody = el(doc, 'tbody');
  const rows: readonly [string, number][] = [
    [t("Total Jenis Aktif", "Active types"), summary.activeTypes],
    [t("Total Unit Aktif", "Active units"), summary.totalActiveUnits],
    [t("Baik", "Good"), summary.byCondition.good],
    [t("Perlu Perbaikan", "Needs repair"), summary.byCondition.needs_repair],
    [t("Rusak", "Damaged"), summary.byCondition.damaged],
    [t("Dihapuskan", "Retired"), summary.byCondition.disposed],
  ];

  for (const [label, count] of rows) {
    const tr = el(doc, 'tr');
    const th = el(doc, 'th', label);
    th.setAttribute('scope', 'row');
    tr.append(th, el(doc, 'td', String(count), 'print-amount'));
    tbody.append(tr);
  }

  table.append(tbody);
  return table;
}

function buildItemsTable(doc: Document, items: readonly InventoryItemDto[]): HTMLElement {
  const table = el(doc, 'table', undefined, 'print-lines print-handover-table');
  const thead = el(doc, 'thead');
  appendTableRow(doc, thead, HANDOVER_HEADERS, 'th', HANDOVER_COLUMN_CLASSES);

  const tbody = el(doc, 'tbody');
  items.forEach((item, index) => {
    appendTableRow(
      doc,
      tbody,
      [
        String(index + 1),
        oneLine(item.code),
        oneLine(item.name),
        item.category.trim() !== '' ? oneLine(item.category) : '-',
        `${String(item.quantity)} ${oneLine(item.unit)}`,
        item.location.trim() !== '' ? oneLine(item.location) : '-',
        inventoryConditionLabel(item.condition),
        inventorySourceLabel(item.source),
        item.acquiredYear !== null ? String(item.acquiredYear) : '-',
        item.notes.trim() !== '' ? oneLine(item.notes) : '-',
      ],
      'td',
      HANDOVER_COLUMN_CLASSES,
    );
  });

  table.append(thead, tbody);
  return table;
}

function buildSignaturesFooter(doc: Document): HTMLElement {
  const footer = el(doc, 'footer', undefined, 'print-signatures');
  for (const roleLabel of SIGNATURE_ROLES) {
    const box = el(doc, 'div', undefined, 'print-signature-box');
    box.append(
      el(doc, 'p', roleLabel, 'print-signature-role'),
      el(doc, 'div', undefined, 'print-signature-space'),
      el(doc, 'p', '( .............................. )', 'print-signature-name'),
    );
    footer.append(box);
  }
  return footer;
}

/**
 * Mounts an A4 inventory handover DOM built exclusively with createElement and textContent.
 * Zero innerHTML and zero inline styles.
 */
export function mountPrintInventoryHandover(
  input: PrintInventoryHandoverInput,
  doc: Document = document,
): void {
  unmountPrintReport(doc);

  const timeZone: TimeZone = input.timeZone ?? 'Asia/Jakarta';
  const cleanName = oneLine(input.masjidName.trim()) || t("Masjid", "Mosque");
  const cleanCity = oneLine(input.masjidCity.trim());
  const masjidLine = cleanCity !== '' ? `${cleanName} - ${cleanCity}` : cleanName;

  const root = el(doc, 'section', undefined, 'print-report print-handover');
  root.id = PRINT_ROOT_ID;

  const header = el(doc, 'header');
  header.append(
    el(doc, 'h1', t("Daftar Serah Terima Inventaris Masjid", "Mosque inventory handover")),
    el(doc, 'p', masjidLine),
    el(doc, 'p', `Diterbitkan ${formatIssuedLabel(input.issuedAt, timeZone)}`),
  );

  root.append(header, el(doc, 'h2', t("Ringkasan Inventaris", "Inventory overview")), buildSummaryTable(doc, input.summary));
  root.append(el(doc, 'h2', t("Daftar Aset Inventaris", "Asset list")));
  root.append(
    input.items.length === 0
      ? el(doc, 'p', t("Belum ada data aset inventaris pada daftar ini.", "No assets yet."))
      : buildItemsTable(doc, input.items),
  );
  root.append(buildSignaturesFooter(doc));

  doc.body.append(root);
  doc.body.classList.add(PRINT_BODY_CLASS);
}

/**
 * Mounts the A4 handover document and triggers browser printing with afterprint cleanup.
 */
export function printInventoryHandover(input: PrintInventoryHandoverInput): void {
  mountPrintInventoryHandover(input, document);
  triggerPrintWithCleanup(document, window);
}
