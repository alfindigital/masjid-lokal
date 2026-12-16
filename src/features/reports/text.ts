import { ok, type Result } from '../../domain/errors';
import type { Dataset, Period } from '../../domain/model';
import { formatDate, formatRupiah } from '../../ui/format';
import {
  buildReport, correctedLabel, lineLabel, periodLabel, SUMMARY_FIELDS, TRANSFER_NOTE, versionLabel,
  type ReportLine, type ReportMeta, type ReportModel,
} from './report-view';

// Plain-text Friday report for "Salin teks" (FR-06): book name, visible
// period, filter, every summary field, counted lines with positive
// Masuk/Keluar amounts and public notes, then book version and issue time.
// No privateNote or internal reason (the model has neither).
// Every user text (book, master names, public note) is collapsed to one line
// so a multi-line note cannot fake an unindented "Saldo akhir: ..." line.

/** Line separators chat apps may render: CR, LF, VT, FF, NEL, LS, PS. */
const LINE_BREAK_RUN = new RegExp(`[\\r\\n\\v\\f${String.fromCharCode(0x85, 0x2028, 0x2029)}]+`, 'g');

/** User text on one line: every run of line breaks becomes " / ". */
export function oneLine(value: string): string {
  return value.replace(LINE_BREAK_RUN, ' / ');
}

export function lineAmountText(line: ReportLine): string {
  return line.amount > 0 ? `Masuk ${formatRupiah(line.amount)}` : `Keluar ${formatRupiah(-line.amount)}`;
}

function lineText(line: ReportLine): string[] {
  const parts = [formatDate(line.date), lineLabel(line), ...(line.category === '' ? [] : [oneLine(line.category)]), `${oneLine(line.fund)} / ${oneLine(line.account)}`, lineAmountText(line)];
  const head = `- ${parts.join(' | ')}`;
  return line.publicNote === '' ? [head] : [head, `  Keterangan: ${oneLine(line.publicNote)}`];
}

export function renderText(model: ReportModel, meta: ReportMeta): string {
  const corrected = correctedLabel(model);
  return [
    `Laporan Kas ${oneLine(model.bookName)}`,
    `Periode: ${periodLabel(model.period)}`,
    `Dana: ${oneLine(model.fundLabel)} | Akun: ${oneLine(model.accountLabel)}`,
    '',
    ...SUMMARY_FIELDS.map((field) => `${field.label}: ${formatRupiah(model.summary[field.key])}`),
    '',
    TRANSFER_NOTE,
    '',
    ...(model.lines.length === 0 ? ['Rincian: tidak ada catatan dalam periode ini.'] : ['Rincian:', ...model.lines.flatMap(lineText)]),
    ...(corrected === null ? [] : [corrected]),
    '',
    versionLabel(model, meta),
  ].join('\n');
}

export function reportText(data: Dataset, period: Period, meta: ReportMeta = {}): Result<string> {
  const model = buildReport(data, period);
  if (!model.ok) return model;
  return ok(renderText(model.value, meta));
}
