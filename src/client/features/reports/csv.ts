import { t } from '../../ui/i18n';
import { foreign, bookCurrency } from '../../ui/book-money';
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
  friday: t("Pekan Jumat", "Friday week"),
  category: t("Per Kategori", "By category"),
  monthly: t("Bulanan", "Monthly"),
};

export const PUBLIC_TRANSFER_NOTE =
  t("Pindah dana antar akun atau dana bukan uang masuk atau uang keluar.", "Transfers between accounts or funds do not count as income or expenses.");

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
      return t("Saldo awal dicatat", "Opening balance recorded");
    case 'adjustment':
      return t("Koreksi saldo awal", "Opening balance adjustment");
    case 'income':
      return t("Uang masuk", "Income");
    case 'expense':
      return t("Uang keluar", "Expenses");
    case 'transfer':
      return line.amount >= 0 ? t("Pindah dana masuk", "Incoming transfer") : t("Pindah dana keluar", "Outgoing transfer");
    case 'reversal':
      return t("Pembalik", "Reversal");
  }
}

export function reportSummaryRows(summary: Summary): SummaryDisplayRow[] {
  return [
    {
      key: 'openingBalance',
      label: t("Saldo sebelum periode", "Previous balance"),
      valueText: formatRupiah(summary.openingBalance),
      isTotal: false,
    },
    {
      key: 'openingMovements',
      label: t("Saldo awal dicatat", "Opening balance recorded"),
      valueText: formatRupiah(summary.openingMovements),
      isTotal: false,
    },
    {
      key: 'adjustments',
      label: t("Koreksi saldo awal", "Opening balance adjustment"),
      valueText: formatRupiah(summary.adjustments),
      isTotal: false,
    },
    {
      key: 'income',
      label: t("Uang masuk", "Income"),
      valueText: formatRupiah(summary.income),
      isTotal: false,
    },
    {
      key: 'expense',
      label: t("Uang keluar", "Expenses"),
      valueText: formatRupiah(summary.expense),
      isTotal: false,
    },
    {
      key: 'transfer',
      label: 'Transfer',
      valueText: `${t("Masuk", "In")} ${formatRupiah(summary.transferIn)} / ${t("Keluar", "Out")} ${formatRupiah(summary.transferOut)}`,
      isTotal: false,
    },
    {
      key: 'closingBalance',
      label: t("Saldo akhir", "Closing balance"),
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
      ? t("Semua dana", "All funds")
      : (funds.find((item) => item.id === report.period.fundId)?.name ?? t("Dana terpilih", "Selected fund"));
  const accountLabel =
    report.period.accountId === undefined
      ? t("Semua akun", "All accounts")
      : (accounts.find((item) => item.id === report.period.accountId)?.name ?? t("Akun terpilih", "Selected account"));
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
    foreign() ? (fields.amount / 100).toFixed(2) : String(fields.amount),
    ...(foreign() ? [bookCurrency()] : []),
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
  const fundLabel = options.fundLabel ?? t("Semua dana", "All funds");
  const accountLabel = options.accountLabel ?? t("Semua akun", "All accounts");

  const rows: string[] = [
    CSV_HEADER.flatMap(key => key === 'amount' && foreign() ? [key,'currency'] : [key]).join(delimiter),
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
    ? `${t("Masuk", "In")} ${formatRupiah(line.amount)}`
    : `${t("Keluar", "Out")} ${formatRupiah(-line.amount)}`;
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
  return cleanNote === '' ? [head] : [head, `  ${t("Keterangan", "Description")}: ${cleanNote}`];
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
  const fundLabel = oneLine(context.fundLabel ?? t("Semua dana", "All funds"));
  const accountLabel = oneLine(context.accountLabel ?? t("Semua akun", "All accounts"));
  const summaryLines = reportSummaryRows(report.summary).map(
    (row) => `${row.label}: ${row.valueText}`,
  );

  const breakdownLines: string[] = [];
  if (report.mode === 'category' && report.categoryBreakdown !== undefined) {
    breakdownLines.push('', t("Ringkasan per kategori:", "Category summary:"));
    if (report.categoryBreakdown.income.length > 0) {
      breakdownLines.push(t("Uang masuk:", "Income:"));
      for (const item of report.categoryBreakdown.income) {
        breakdownLines.push(
          `- ${oneLine(item.categoryName)}: ${formatRupiah(item.total)} (${String(item.percent)}%)`,
        );
      }
    }
    if (report.categoryBreakdown.expense.length > 0) {
      breakdownLines.push(t("Uang keluar:", "Expenses:"));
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
      ? [t("Rincian: tidak ada catatan dalam periode ini.", "Details: No entries during this period.")]
      : [t("Rincian:", "Details:"), ...report.lines.flatMap(formatLineForText)];

  return [
    `${t("Laporan Kas", "Cash report")} ${oneLine(context.masjidName)}`,
    `Mode: ${REPORT_MODE_LABELS[report.mode]}`,
    `${t("Periode", "Period")}: ${formatDate(report.period.from)} ${t("s.d.", "to")} ${formatDate(report.period.to)}`,
    `${t("Dana", "Fund")}: ${fundLabel} | ${t("Akun", "Account")}: ${accountLabel}`,
    '',
    ...summaryLines,
    '',
    PUBLIC_TRANSFER_NOTE,
    ...breakdownLines,
    '',
    ...detailLines,
    '',
    `${t("Versi buku", "Ledger version")} ${String(report.revision)} | ${t("Diterbitkan", "Issued")} ${formatDateTime(report.issuedAt, timeZone)}`,
  ].join('\n');
}
