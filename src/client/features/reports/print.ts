import { t } from '../../ui/i18n';
import type { TimeZone } from '../../../domain/model';
import type { PublicReportLineDto, ReportResponseDto } from '../../../shared/contracts';
import { formatDate, formatDateTime, formatRupiah } from '../../ui/format';
import {
  oneLine,
  PUBLIC_TRANSFER_NOTE,
  publicLineKindLabel,
  REPORT_MODE_LABELS,
  reportSummaryRows,
} from './csv';
import type { ReceiptData } from './receipt-canvas';

export const PRINT_ROOT_ID = 'print-report';
export const PRINT_BODY_CLASS = 'has-print-report';

export interface PrintReportContext {
  masjidName: string;
  timeZone?: TimeZone;
  fundLabel?: string;
  accountLabel?: string;
}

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

function buildSummaryTable(doc: Document, report: ReportResponseDto): HTMLElement {
  const table = el(doc, 'table', undefined, 'print-summary');
  const tbody = el(doc, 'tbody');
  for (const row of reportSummaryRows(report.summary)) {
    const tr = el(doc, 'tr', undefined, row.isTotal ? 'print-total' : undefined);
    const th = el(doc, 'th', row.label);
    th.setAttribute('scope', 'row');
    tr.append(th, el(doc, 'td', row.valueText, 'print-amount'));
    tbody.append(tr);
  }
  table.append(tbody);
  return table;
}

function buildCategoryBreakdownSection(doc: Document, report: ReportResponseDto): HTMLElement | null {
  const breakdown = report.categoryBreakdown;
  if (breakdown === undefined) return null;

  const wrapper = el(doc, 'section');
  wrapper.append(el(doc, 'h2', t("Ringkasan Per Kategori", "Category summary")));

  if (breakdown.income.length === 0 && breakdown.expense.length === 0) {
    wrapper.append(el(doc, 'p', t("Tidak ada transaksi masuk atau keluar pada periode ini.", "No income or expenses in this period.")));
    return wrapper;
  }

  const table = el(doc, 'table', undefined, 'print-lines');
  const thead = el(doc, 'thead');
  appendTableRow(
    doc,
    thead,
    [t("Jenis", "Type"), t("Kategori", "Category"), t("Jumlah Transaksi", "Transactions"), 'Total', t("Persen", "Percent")],
    'th',
    [undefined, undefined, 'print-amount', 'print-amount', 'print-amount'],
  );
  const tbody = el(doc, 'tbody');

  for (const item of breakdown.income) {
    appendTableRow(
      doc,
      tbody,
      [
        t("Uang masuk", "Income"),
        oneLine(item.categoryName),
        String(item.count),
        formatRupiah(item.total),
        `${String(item.percent)}%`,
      ],
      'td',
      [undefined, undefined, 'print-amount', 'print-amount', 'print-amount'],
    );
  }
  for (const item of breakdown.expense) {
    appendTableRow(
      doc,
      tbody,
      [
        t("Uang keluar", "Expenses"),
        oneLine(item.categoryName),
        String(item.count),
        formatRupiah(item.total),
        `${String(item.percent)}%`,
      ],
      'td',
      [undefined, undefined, 'print-amount', 'print-amount', 'print-amount'],
    );
  }

  table.append(thead, tbody);
  wrapper.append(table);
  return wrapper;
}

function lineCells(line: PublicReportLineDto): string[] {
  const category = line.categoryName !== null ? oneLine(line.categoryName) : '';
  return [
    formatDate(line.date),
    publicLineKindLabel(line),
    category,
    `${oneLine(line.fundName)} / ${oneLine(line.accountName)}`,
    oneLine(line.publicNote),
    line.amount > 0 ? formatRupiah(line.amount) : '',
    line.amount < 0 ? formatRupiah(-line.amount) : '',
  ];
}

const LINE_HEADERS = [
  t("Tanggal", "Date"),
  t("Jenis", "Type"),
  t("Kategori", "Category"),
  t("Dana / Akun", "Fund / Account"),
  t("Keterangan", "Description"),
  t("Masuk", "Income"),
  t("Keluar", "Expenses"),
] as const;

const LINE_CLASSES = [
  undefined,
  undefined,
  undefined,
  undefined,
  'print-note-cell',
  'print-amount',
  'print-amount',
] as const;

function buildLinesTable(doc: Document, report: ReportResponseDto): HTMLElement {
  const table = el(doc, 'table', undefined, 'print-lines');
  const thead = el(doc, 'thead');
  appendTableRow(doc, thead, LINE_HEADERS, 'th', LINE_CLASSES);
  const tbody = el(doc, 'tbody');
  for (const line of report.lines) {
    appendTableRow(doc, tbody, lineCells(line), 'td', LINE_CLASSES);
  }
  table.append(thead, tbody);
  return table;
}

export function unmountPrintReport(doc: Document = document): void {
  doc.getElementById(PRINT_ROOT_ID)?.remove();
  doc.body.classList.remove(PRINT_BODY_CLASS);
}

/**
 * Mounts an A4 public report DOM built exclusively with createElement and textContent.
 * Never includes privateNote, reason, donorName, or inline styles.
 */
export function mountPrintReport(
  report: ReportResponseDto,
  context: PrintReportContext,
  doc: Document = document,
): void {
  unmountPrintReport(doc);
  const timeZone: TimeZone = context.timeZone ?? 'Asia/Jakarta';
  const fundLabel = oneLine(context.fundLabel ?? t("Semua dana", "All funds"));
  const accountLabel = oneLine(context.accountLabel ?? t("Semua akun", "All accounts"));

  const root = el(doc, 'section', undefined, 'print-report');
  root.id = PRINT_ROOT_ID;

  const header = el(doc, 'header');
  header.append(
    el(doc, 'h1', `${t("Laporan Kas", "Cash report")} ${oneLine(context.masjidName)}`),
    el(doc, 'p', `Mode: ${REPORT_MODE_LABELS[report.mode]}`),
    el(doc, 'p', `${t("Periode", "Period")}: ${formatDate(report.period.from)} ${t("s.d.", "to")} ${formatDate(report.period.to)}`),
    el(doc, 'p', `${t("Dana", "Fund")}: ${fundLabel} | ${t("Akun", "Account")}: ${accountLabel}`),
  );
  root.append(header, buildSummaryTable(doc, report), el(doc, 'p', PUBLIC_TRANSFER_NOTE, 'print-note'));

  const breakdownSection = buildCategoryBreakdownSection(doc, report);
  if (breakdownSection !== null) {
    root.append(breakdownSection);
  }

  root.append(el(doc, 'h2', t("Rincian Transaksi", "Transaction details")));
  root.append(
    report.lines.length === 0
      ? el(doc, 'p', t("Tidak ada catatan dalam periode ini.", "No entries during this period."))
      : buildLinesTable(doc, report),
  );

  const footer = el(doc, 'footer');
  footer.append(
    el(
      doc,
      'p',
      `${t("Versi buku", "Ledger version")} ${String(report.revision)} | ${t("Diterbitkan", "Issued")} ${formatDateTime(report.issuedAt, timeZone)}`,
    ),
  );
  root.append(footer);

  doc.body.append(root);
  doc.body.classList.add(PRINT_BODY_CLASS);
}

/**
 * Mounts an A4 donation receipt DOM built exclusively with createElement and textContent.
 * Never includes privateNote or reason.
 */
export function mountPrintReceipt(receipt: ReceiptData, doc: Document = document): void {
  unmountPrintReport(doc);

  const root = el(doc, 'section', undefined, 'print-report print-receipt');
  root.id = PRINT_ROOT_ID;

  const header = el(doc, 'header');
  header.append(
    el(doc, 'h1', `Kuitansi Donasi - ${receipt.masjidName}`),
    ...(receipt.masjidCity !== '' ? [el(doc, 'p', receipt.masjidCity)] : []),
    el(doc, 'p', `${t("Nomor Referensi", "Reference")}: ${receipt.referenceNumber}`),
  );

  const table = el(doc, 'table', undefined, 'print-summary');
  const tbody = el(doc, 'tbody');
  const rows: [string, string][] = [
    [t("Tanggal", "Date"), receipt.dateLabel],
    [t("Telah diterima dari", "Received from"), receipt.donorName],
    [t("Kategori / Dana", "Category / Fund"), `${receipt.categoryName} | ${receipt.fundName} (${receipt.accountName})`],
    [t("Keterangan", "Description"), receipt.publicNote !== '' ? receipt.publicNote : '-'],
    [t("Nominal", "Amount"), receipt.amountText],
    [t("Terbilang", "In words"), receipt.terbilangText],
  ];
  for (const [label, value] of rows) {
    const tr = el(doc, 'tr', undefined, label === t("Nominal", "Amount") ? 'print-total' : undefined);
    const th = el(doc, 'th', label);
    th.setAttribute('scope', 'row');
    tr.append(th, el(doc, 'td', value, 'print-note-cell'));
    tbody.append(tr);
  }
  table.append(tbody);

  const footer = el(doc, 'footer');
  footer.append(
    el(doc, 'p', t("Jazakumullahu khairan katsiran. Semoga menjadi amal jariyah yang berkah.", "Thank you for your donation. May Allah reward you."), 'print-note'),
    el(doc, 'p', receipt.issuedLabel, 'print-note'),
  );

  root.append(header, table, footer);
  doc.body.append(root);
  doc.body.classList.add(PRINT_BODY_CLASS);
}

export function triggerPrintWithCleanup(doc: Document = document, win: Window = window): void {
  const onAfterPrint = () => {
    unmountPrintReport(doc);
  };
  win.addEventListener('afterprint', onAfterPrint, { once: true });
  win.print();
}
