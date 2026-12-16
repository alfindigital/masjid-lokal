import { fail, ok, type Result } from '../../domain/errors';
import type { Dataset, Period } from '../../domain/model';
import { formatDate, formatRupiah } from '../../ui/format';
import {
  buildReport, correctedLabel, lineLabel, periodLabel, SUMMARY_FIELDS, TRANSFER_NOTE, versionLabel,
  type ReportLine, type ReportMeta, type ReportModel,
} from './report-view';

// Print A4 report (FR-06, DESIGN_SPEC §5). The DOM is built only with
// createElement + textContent, so user text (book, master names, public
// notes) is never parsed as HTML (SECURITY: no raw HTML). It is mounted as a
// sibling of the app root; src/ui/print.css hides it on screen and, while the
// body has PRINT_BODY_CLASS, prints only it. The caller then calls
// window.print(): the browser dialog prints or saves PDF, nothing here
// generates a PDF.

export const PRINT_ROOT_ID = 'print-report';
export const PRINT_BODY_CLASS = 'has-print-report';

function element(doc: Document, tag: string, text?: string, className?: string): HTMLElement {
  const node = doc.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className !== undefined) node.className = className;
  return node;
}

function row(doc: Document, cells: readonly string[], cellTag: 'td' | 'th', classes: readonly (string | undefined)[] = []): HTMLElement {
  const tr = element(doc, 'tr');
  cells.forEach((text, index) => {
    tr.append(element(doc, cellTag, text, classes[index]));
  });
  return tr;
}

function summaryTable(doc: Document, model: ReportModel): HTMLElement {
  const table = element(doc, 'table', undefined, 'print-summary');
  const body = element(doc, 'tbody');
  for (const field of SUMMARY_FIELDS) {
    const tr = element(doc, 'tr', undefined, field.key === 'closingBalance' ? 'print-total' : undefined);
    const th = element(doc, 'th', field.label);
    th.setAttribute('scope', 'row');
    tr.append(th, element(doc, 'td', formatRupiah(model.summary[field.key]), 'print-amount'));
    body.append(tr);
  }
  table.append(body);
  return table;
}

const LINE_HEADERS = ['Tanggal', 'Jenis', 'Kategori', 'Dana / Akun', 'Keterangan', 'Masuk', 'Keluar'] as const;
const LINE_CLASSES = [undefined, undefined, undefined, undefined, 'print-note-cell', 'print-amount', 'print-amount'] as const;

function lineCells(line: ReportLine): string[] {
  return [
    formatDate(line.date), lineLabel(line), line.category, `${line.fund} / ${line.account}`, line.publicNote,
    line.amount > 0 ? formatRupiah(line.amount) : '', line.amount < 0 ? formatRupiah(-line.amount) : '',
  ];
}

function linesTable(doc: Document, model: ReportModel): HTMLElement {
  const table = element(doc, 'table', undefined, 'print-lines');
  const head = element(doc, 'thead');
  const header = row(doc, LINE_HEADERS, 'th', LINE_CLASSES);
  head.append(header);
  const body = element(doc, 'tbody');
  for (const line of model.lines) body.append(row(doc, lineCells(line), 'td', LINE_CLASSES));
  table.append(head, body);
  return table;
}

function render(doc: Document, model: ReportModel, meta: ReportMeta): HTMLElement {
  const root = element(doc, 'section', undefined, 'print-report');
  root.id = PRINT_ROOT_ID;
  const header = element(doc, 'header');
  header.append(
    element(doc, 'h1', `Laporan Kas ${model.bookName}`),
    element(doc, 'p', `Periode: ${periodLabel(model.period)}`),
    element(doc, 'p', `Dana: ${model.fundLabel} | Akun: ${model.accountLabel}`),
  );
  root.append(header, summaryTable(doc, model), element(doc, 'p', TRANSFER_NOTE, 'print-note'));
  root.append(element(doc, 'h2', 'Rincian'));
  root.append(model.lines.length === 0 ? element(doc, 'p', 'Tidak ada catatan dalam periode ini.') : linesTable(doc, model));
  const corrected = correctedLabel(model);
  if (corrected !== null) root.append(element(doc, 'p', corrected, 'print-note'));
  const footer = element(doc, 'footer');
  footer.append(element(doc, 'p', versionLabel(model, meta)));
  root.append(footer);
  return root;
}

/** Removes a mounted print report and the print-only body class. */
export function unmountPrintReport(doc: Document = document): void {
  doc.getElementById(PRINT_ROOT_ID)?.remove();
  doc.body.classList.remove(PRINT_BODY_CLASS);
}

/**
 * Builds the print report for the period and replaces any previous one. On an
 * invalid period nothing is left mounted, so a stale report cannot be printed.
 */
export function mountPrintReport(data: Dataset, period: Period, meta: ReportMeta = {}, doc: Document = document): Result<void> {
  unmountPrintReport(doc);
  const model = buildReport(data, period);
  if (!model.ok) return fail(model.error.code, model.error.message, model.error.fields);
  doc.body.append(render(doc, model.value, meta));
  doc.body.classList.add(PRINT_BODY_CLASS);
  return ok(undefined);
}
