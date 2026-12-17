import type { Summary, TimeZone } from '../../../domain/model';
import type {
  AccountDto,
  FundDto,
  PublicReportLineDto,
  ReportMode,
  ReportResponseDto,
} from '../../../shared/contracts';
import { formatDate, formatDateTime, formatRupiah } from '../../ui/format';

export type CsvDelimiter = ';' | ',';

export interface PublicReportContext {
  masjidName: string;
  timeZone?: TimeZone;
  fundLabel?: string;
  accountLabel?: string;
}

export interface PublicCsvOptions {
  delimiter?: CsvDelimiter;
  fundLabel?: string;
  accountLabel?: string;
}

export interface SummaryDisplayRow {
  key:
    | 'openingBalance'
    | 'openingMovements'
    | 'adjustments'
    | 'income'
    | 'expense'
    | 'transfer'
    | 'closingBalance';
  label: string;
  valueText: string;
  isTotal: boolean;
}

export const CSV_HEADER = [
  'date',
  'kind',
  'category',
  'fund',
  'account',
  'amount',
  'public_note',
  'revision',
  'issued_at',
] as const;

export const REPORT_MODE_LABELS: Record<ReportMode, string> = {
  friday: 'Pekan Jumat',
  category: 'Per Kategori',
  monthly: 'Bulanan',
};

export const PUBLIC_TRANSFER_NOTE =
  'Pindah dana antar akun atau dana bukan uang masuk atau uang keluar.';

const BOM = '\uFEFF';
const RECORD_END = '\r\n';
const FORMULA_AFTER_WHITESPACE = /^\s*[=+\-@\uFF1D\uFF0B\uFF0D\uFF20]/u;
const LEADING_TAB_OR_CR = /^[\t\r]/;
const LINE_BREAK_RUN = new RegExp(
  `[\\r\\n\\v\\f${String.fromCharCode(0x85, 0x2028, 0x2029)}]+`,
  'g',
);

/** Collapses line breaks in user-supplied text so a single field never fakes extra lines. */
export function oneLine(value: string): string {
  return value.replace(LINE_BREAK_RUN, ' / ');
}

export function neutralizeFormula(value: string): string {
  return LEADING_TAB_OR_CR.test(value) || FORMULA_AFTER_WHITESPACE.test(value)
    ? `'${value}`
    : value;
}

export function csvCell(value: string): string {
  return `"${neutralizeFormula(value).replace(/"/g, '""')}"`;
}

export function publicLineKindLabel(line: Pick<PublicReportLineDto, 'kind' | 'amount'>): string {
  switch (line.kind) {
    case 'opening':
      return 'Saldo awal dicatat';
    case 'adjustment':
      return 'Koreksi saldo awal';
    case 'income':
      return 'Uang masuk';
    case 'expense':
      return 'Uang keluar';
    case 'transfer':
      return line.amount >= 0 ? 'Pindah dana masuk' : 'Pindah dana keluar';
    case 'reversal':
      return 'Pembalik';
  }
}

export function reportSummaryRows(summary: Summary): SummaryDisplayRow[] {
  return [
    {
      key: 'openingBalance',
      label: 'Saldo sebelum periode',
      valueText: formatRupiah(summary.openingBalance),
      isTotal: false,
    },
    {
      key: 'openingMovements',
      label: 'Saldo awal dicatat',
      valueText: formatRupiah(summary.openingMovements),
      isTotal: false,
    },
    {
      key: 'adjustments',
      label: 'Koreksi saldo awal',
      valueText: formatRupiah(summary.adjustments),
      isTotal: false,
    },
    {
      key: 'income',
      label: 'Uang masuk',
      valueText: formatRupiah(summary.income),
      isTotal: false,
    },
    {
      key: 'expense',
      label: 'Uang keluar',
      valueText: formatRupiah(summary.expense),
      isTotal: false,
    },
    {
      key: 'transfer',
      label: 'Transfer',
      valueText: `Masuk ${formatRupiah(summary.transferIn)} / Keluar ${formatRupiah(summary.transferOut)}`,
      isTotal: false,
    },
    {
      key: 'closingBalance',
      label: 'Saldo akhir',
      valueText: formatRupiah(summary.closingBalance),
      isTotal: true,
    },
  ];
}

export function resolveReportFilterLabels(
  report: Pick<ReportResponseDto, 'period'>,
  funds: readonly Pick<FundDto, 'id' | 'name'>[],
  accounts: readonly Pick<AccountDto, 'id' | 'name'>[],
): { fundLabel: string; accountLabel: string } {
  const fundLabel =
    report.period.fundId === undefined
      ? 'Semua dana'
      : (funds.find((item) => item.id === report.period.fundId)?.name ?? 'Dana terpilih');
  const accountLabel =
    report.period.accountId === undefined
      ? 'Semua akun'
      : (accounts.find((item) => item.id === report.period.accountId)?.name ?? 'Akun terpilih');
  return { fundLabel, accountLabel };
}

function slugPart(value: string): string {
  const cleaned = value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'semua';
}

export function reportCsvFileName(
  report: Pick<ReportResponseDto, 'mode' | 'period' | 'revision'>,
  fundLabel: string,
  accountLabel: string,
): string {
  const fundSlug = report.period.fundId === undefined ? 'semua' : slugPart(fundLabel);
  const accountSlug = report.period.accountId === undefined ? 'semua' : slugPart(accountLabel);
  return `laporan-kas-${report.mode}-${report.period.from}-sd-${report.period.to}-dana-${fundSlug}-akun-${accountSlug}-versi-${String(report.revision)}.csv`;
}

function csvRow(
  fields: {
    date: string;
    kind: string;
    category: string;
    fund: string;
    account: string;
    amount: number;
    publicNote: string;
    revision: number | null;
    issuedAt: string;
  },
  delimiter: CsvDelimiter,
): string {
  return [
    csvCell(fields.date),
    csvCell(fields.kind),
    csvCell(fields.category),
    csvCell(fields.fund),
    csvCell(fields.account),
    String(fields.amount),
    csvCell(fields.publicNote),
    fields.revision === null ? '' : String(fields.revision),
    csvCell(fields.issuedAt),
  ].join(delimiter);
}

/**
 * Formats a strictly public CSV export from a server ReportResponseDto.
 * Never outputs privateNote, reason, or donorName.
 */
export function formatPublicReportCsv(
  report: ReportResponseDto,
  options: PublicCsvOptions = {},
): string {
  const delimiter: CsvDelimiter = options.delimiter ?? ';';
  const fundLabel = options.fundLabel ?? 'Semua dana';
  const accountLabel = options.accountLabel ?? 'Semua akun';

  const rows: string[] = [
    CSV_HEADER.join(delimiter),
    csvRow(
      {
        date: report.period.from,
        kind: 'balance_before_period',
        category: '',
        fund: fundLabel,
        account: accountLabel,
        amount: report.summary.openingBalance,
        publicNote: '',
        revision: report.revision,
        issuedAt: report.issuedAt,
      },
      delimiter,
    ),
    ...report.lines.map((line) =>
      csvRow(
        {
          date: line.date,
          kind: line.kind,
          category: line.categoryName ?? '',
          fund: line.fundName,
          account: line.accountName,
          amount: line.amount,
          publicNote: line.publicNote,
          revision: null,
          issuedAt: '',
        },
        delimiter,
      ),
    ),
  ];

  return `${BOM}${rows.join(RECORD_END)}${RECORD_END}`;
}

function lineAmountLabel(line: Pick<PublicReportLineDto, 'amount'>): string {
  return line.amount >= 0
    ? `Masuk ${formatRupiah(line.amount)}`
    : `Keluar ${formatRupiah(-line.amount)}`;
}

function formatLineForText(line: PublicReportLineDto): string[] {
  const categoryPart =
    line.categoryName !== null && line.categoryName.trim() !== ''
      ? [oneLine(line.categoryName.trim())]
      : [];
  const head = `- ${[
    formatDate(line.date),
    publicLineKindLabel(line),
    ...categoryPart,
    `${oneLine(line.fundName)} / ${oneLine(line.accountName)}`,
    lineAmountLabel(line),
  ].join(' | ')}`;
  const cleanNote = oneLine(line.publicNote.trim());
  return cleanNote === '' ? [head] : [head, `  Keterangan: ${cleanNote}`];
}

/**
 * Formats plain-text public report copy ready for WhatsApp/chat sharing.
 * Never includes privateNote, reason, or donorName.
 */
export function formatPublicReportText(
  report: ReportResponseDto,
  context: PublicReportContext,
): string {
  const timeZone: TimeZone = context.timeZone ?? 'Asia/Jakarta';
  const fundLabel = oneLine(context.fundLabel ?? 'Semua dana');
  const accountLabel = oneLine(context.accountLabel ?? 'Semua akun');
  const summaryLines = reportSummaryRows(report.summary).map(
    (row) => `${row.label}: ${row.valueText}`,
  );

  const breakdownLines: string[] = [];
  if (report.mode === 'category' && report.categoryBreakdown !== undefined) {
    breakdownLines.push('', 'Ringkasan per kategori:');
    if (report.categoryBreakdown.income.length > 0) {
      breakdownLines.push('Uang masuk:');
      for (const item of report.categoryBreakdown.income) {
        breakdownLines.push(
          `- ${oneLine(item.categoryName)}: ${formatRupiah(item.total)} (${String(item.percent)}%)`,
        );
      }
    }
    if (report.categoryBreakdown.expense.length > 0) {
      breakdownLines.push('Uang keluar:');
      for (const item of report.categoryBreakdown.expense) {
        breakdownLines.push(
          `- ${oneLine(item.categoryName)}: ${formatRupiah(item.total)} (${String(item.percent)}%)`,
        );
      }
    }
    if (
      report.categoryBreakdown.income.length === 0 &&
      report.categoryBreakdown.expense.length === 0
    ) {
      breakdownLines.push('- Tidak ada transaksi kategori dalam periode ini.');
    }
  }

  const detailLines =
    report.lines.length === 0
      ? ['Rincian: tidak ada catatan dalam periode ini.']
      : ['Rincian:', ...report.lines.flatMap(formatLineForText)];

  return [
    `Laporan Kas ${oneLine(context.masjidName)}`,
    `Mode: ${REPORT_MODE_LABELS[report.mode]}`,
    `Periode: ${formatDate(report.period.from)} s.d. ${formatDate(report.period.to)}`,
    `Dana: ${fundLabel} | Akun: ${accountLabel}`,
    '',
    ...summaryLines,
    '',
    PUBLIC_TRANSFER_NOTE,
    ...breakdownLines,
    '',
    ...detailLines,
    '',
    `Versi buku ${String(report.revision)} | Diterbitkan ${formatDateTime(report.issuedAt, timeZone)}`,
  ].join('\n');
}
