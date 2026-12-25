import { t } from '../../ui/i18n';
import type { TimeZone } from '../../../domain/model';
import type { PublicReportLineDto, ReportResponseDto } from '../../../shared/contracts';
import { formatDate, formatDateTime, formatRupiah } from '../../ui/format';
import {
  CANVAS_FONT_STACK,
  CANVAS_PALETTE,
  canvasToPngBlob,
  fillRoundedRect,
  truncateCanvasText,
  wrapCanvasLines,
} from './canvas-utils';
import {
  oneLine,
  REPORT_MODE_LABELS,
  reportSummaryRows,
  type SummaryDisplayRow,
} from './csv';

const POSTER_WIDTH = 1080;
const POSTER_HEIGHT = 1350;

export interface PosterReportContext {
  masjidName: string;
  masjidCity?: string;
  timeZone?: TimeZone;
  fundLabel?: string;
  accountLabel?: string;
}

export interface PosterCategoryItem {
  label: string;
  kind: 'income' | 'expense';
  amount: number;
  amountText: string;
}

export interface PosterReportData {
  width: 1080;
  height: 1350;
  masjidName: string;
  masjidCity: string;
  title: string;
  modeLabel: string;
  periodLabel: string;
  filterLabel: string;
  openingBalance: number;
  openingBalanceText: string;
  openingMovements: number;
  adjustments: number;
  incomeTotal: number;
  incomeText: string;
  expenseTotal: number;
  expenseText: string;
  transferIn: number;
  transferOut: number;
  transferText: string;
  closingBalance: number;
  closingBalanceText: string;
  summaryRows: SummaryDisplayRow[];
  topCategories: PosterCategoryItem[];
  issuedLabel: string;
  versionLabel: string;
  footerText: string;
}

function extractTopCategories(
  report: Pick<ReportResponseDto, 'categoryBreakdown' | 'lines'>,
  limit = 5,
): PosterCategoryItem[] {
  const items: PosterCategoryItem[] = [];

  if (report.categoryBreakdown !== undefined) {
    for (const item of report.categoryBreakdown.income) {
      items.push({
        label: oneLine(item.categoryName.trim() || t("Tanpa kategori", "Uncategorized")),
        kind: 'income',
        amount: item.total,
        amountText: formatRupiah(item.total),
      });
    }
    for (const item of report.categoryBreakdown.expense) {
      items.push({
        label: oneLine(item.categoryName.trim() || t("Tanpa kategori", "Uncategorized")),
        kind: 'expense',
        amount: item.total,
        amountText: formatRupiah(item.total),
      });
    }
  } else {
    const grouped = new Map<string, { label: string; kind: 'income' | 'expense'; amount: number }>();
    for (const line of report.lines as readonly PublicReportLineDto[]) {
      if (line.kind !== 'income' && line.kind !== 'expense') continue;
      const rawName = line.categoryName?.trim() ?? '';
      const label = oneLine(rawName || t("Tanpa kategori", "Uncategorized"));
      const key = `${line.kind}:${label}`;
      const existing = grouped.get(key);
      const absAmount = Math.abs(line.amount);
      if (existing === undefined) {
        grouped.set(key, { label, kind: line.kind, amount: absAmount });
      } else {
        existing.amount += absAmount;
      }
    }
    for (const item of grouped.values()) {
      items.push({
        ...item,
        amountText: formatRupiah(item.amount),
      });
    }
  }

  return items
    .sort((a, b) =>
      b.amount !== a.amount ? b.amount - a.amount : a.label.localeCompare(b.label, 'id-ID'),
    )
    .slice(0, limit);
}

/**
 * Builds strictly public report poster data without privateNote, reason, or donorName.
 */
export function buildPosterReportData(
  report: ReportResponseDto,
  context: PosterReportContext,
): PosterReportData {
  const timeZone: TimeZone = context.timeZone ?? 'Asia/Jakarta';
  const rawName = context.masjidName.trim();
  const masjidName = oneLine(rawName === '' ? t("Masjid", "Mosque") : rawName);
  const masjidCity = oneLine(context.masjidCity?.trim() ?? '');
  const rawFund = context.fundLabel?.trim() ?? '';
  const fundLabel = oneLine(rawFund === '' ? t("Semua dana", "All funds") : rawFund);
  const rawAccount = context.accountLabel?.trim() ?? '';
  const accountLabel = oneLine(rawAccount === '' ? t("Semua akun", "All accounts") : rawAccount);
  const modeLabel = REPORT_MODE_LABELS[report.mode];
  const periodLabel = `${formatDate(report.period.from)} ${t("s.d.", "to")} ${formatDate(report.period.to)}`;
  const issuedLabel = `${t("Diterbitkan", "Issued")} ${formatDateTime(report.issuedAt, timeZone)}`;
  const versionLabel = `${t("Versi buku", "Ledger version")} ${String(report.revision)}`;

  return {
    width: POSTER_WIDTH,
    height: POSTER_HEIGHT,
    masjidName,
    masjidCity,
    title: `${t("Laporan Kas", "Cash report")} ${modeLabel}`,
    modeLabel,
    periodLabel,
    filterLabel: `${t("Dana", "Fund")}: ${fundLabel} | ${t("Akun", "Account")}: ${accountLabel}`,
    openingBalance: report.summary.openingBalance,
    openingBalanceText: formatRupiah(report.summary.openingBalance),
    openingMovements: report.summary.openingMovements,
    adjustments: report.summary.adjustments,
    incomeTotal: report.summary.income,
    incomeText: formatRupiah(report.summary.income),
    expenseTotal: report.summary.expense,
    expenseText: formatRupiah(report.summary.expense),
    transferIn: report.summary.transferIn,
    transferOut: report.summary.transferOut,
    transferText: `${t("Masuk", "In")} ${formatRupiah(report.summary.transferIn)} / ${t("Keluar", "Out")} ${formatRupiah(report.summary.transferOut)}`,
    closingBalance: report.summary.closingBalance,
    closingBalanceText: formatRupiah(report.summary.closingBalance),
    summaryRows: reportSummaryRows(report.summary),
    topCategories: extractTopCategories(report),
    issuedLabel,
    versionLabel,
    footerText: `${versionLabel} | ${issuedLabel}`,
  };
}

export function posterFileName(report: Pick<ReportResponseDto, 'mode' | 'period' | 'revision'>): string {
  return `poster-kas-${report.mode}-${report.period.from}-sd-${report.period.to}-versi-${String(report.revision)}.png`;
}

export interface PosterLayoutMetrics {
  width: number;
  height: number;
  pad: number;
  innerWidth: number;
  headerY: number;
  headerHeight: number;
  heroY: number;
  heroHeight: number;
  statsY: number;
  statsHeight: number;
  summaryY: number;
  summaryHeight: number;
  summaryHeaderOffset: number;
  summaryRowStep: number;
  catY: number;
  catHeight: number;
  catBottom: number;
  catHeaderOffset: number;
  catListTopOffset: number;
  pillHeight: number;
  rowStep: number;
  footerY: number;
}

export function computePosterLayoutMetrics(
  summaryRowCount: number,
  categoryCount: number,
): PosterLayoutMetrics {
  const width = POSTER_WIDTH;
  const height = POSTER_HEIGHT;
  const pad = 44;
  const innerWidth = width - pad * 2;
  const cardGap = 16;

  const headerY = pad;
  const headerHeight = 240;

  const heroY = headerY + headerHeight + cardGap;
  const heroHeight = 152;

  const statsY = heroY + heroHeight + cardGap;
  const statsHeight = 124;

  const summaryY = statsY + statsHeight + cardGap;
  const summaryHeaderOffset = 64;
  const summaryRowStep = 42;
  const normalizedSummaryCount = Math.max(0, summaryRowCount);
  const summaryHeight = 76 + normalizedSummaryCount * summaryRowStep;

  const footerY = height - pad - 24;
  const footerGap = 24;

  const catY = summaryY + summaryHeight + cardGap;
  const catHeight = Math.max(160, footerY - footerGap - catY);
  const catBottom = catY + catHeight;
  const catHeaderOffset = 24;
  const catListTopOffset = 66;
  const pillHeight = 30;

  const normalizedCategoryCount = Math.max(0, categoryCount);
  const usableCatSpace = Math.max(0, catHeight - catListTopOffset - 22);
  const rowStep =
    normalizedCategoryCount <= 1
      ? 52
      : Math.min(54, Math.floor((usableCatSpace - pillHeight) / (normalizedCategoryCount - 1)));

  return {
    width,
    height,
    pad,
    innerWidth,
    headerY,
    headerHeight,
    heroY,
    heroHeight,
    statsY,
    statsHeight,
    summaryY,
    summaryHeight,
    summaryHeaderOffset,
    summaryRowStep,
    catY,
    catHeight,
    catBottom,
    catHeaderOffset,
    catListTopOffset,
    pillHeight,
    rowStep,
    footerY,
  };
}

/**
 * Renders a 1080x1350 WhatsApp-ready PNG poster locally on HTML <canvas>
 * using only the local system sans-serif stack (zero external fonts).
 */
export function renderFridayPosterPng(model: PosterReportData): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = model.width;
  canvas.height = model.height;
  const ctx = canvas.getContext('2d');
  if (ctx === null) {
    return Promise.reject(new Error(t("Canvas 2D tidak tersedia pada browser ini.", "Canvas unavailable.")));
  }

  const summaryRowsToDraw = model.summaryRows.filter(
    (row) => row.key !== 'income' && row.key !== 'expense',
  );
  const layout = computePosterLayoutMetrics(summaryRowsToDraw.length, model.topCategories.length);
  const { pad, innerWidth } = layout;

  ctx.fillStyle = CANVAS_PALETTE.background;
  ctx.fillRect(0, 0, model.width, model.height);

  // Header emerald card
  const { headerY, headerHeight } = layout;
  fillRoundedRect(ctx, pad, headerY, innerWidth, headerHeight, 28, CANVAS_PALETTE.primary);

  ctx.textBaseline = 'top';
  ctx.fillStyle = CANVAS_PALETTE.primarySoft;
  ctx.font = `700 22px ${CANVAS_FONT_STACK}`;
  ctx.fillText(`TRANSPARANSI KAS MASJID - ${model.modeLabel.toUpperCase()}`, pad + 36, headerY + 30);

  ctx.fillStyle = CANVAS_PALETTE.onPrimary;
  ctx.font = `800 42px ${CANVAS_FONT_STACK}`;
  const titleLines = wrapCanvasLines(ctx, model.masjidName, innerWidth - 72, 2);
  titleLines.forEach((line, index) => {
    ctx.fillText(line, pad + 36, headerY + 72 + index * 48);
  });

  const subtitleY = headerY + 72 + titleLines.length * 48 + 6;
  ctx.fillStyle = CANVAS_PALETTE.primarySoft;
  ctx.font = `600 23px ${CANVAS_FONT_STACK}`;
  const metaParts = [
    ...(model.masjidCity !== '' ? [model.masjidCity] : []),
    `${t("Periode", "Period")} ${model.periodLabel}`,
  ];
  ctx.fillText(truncateCanvasText(ctx, metaParts.join(' | '), innerWidth - 72), pad + 36, subtitleY);

  ctx.font = `500 20px ${CANVAS_FONT_STACK}`;
  ctx.fillText(truncateCanvasText(ctx, model.filterLabel, innerWidth - 72), pad + 36, subtitleY + 32);

  // Hero closing balance card
  const { heroY, heroHeight } = layout;
  fillRoundedRect(
    ctx,
    pad,
    heroY,
    innerWidth,
    heroHeight,
    24,
    CANVAS_PALETTE.surface,
    CANVAS_PALETTE.border,
  );

  ctx.fillStyle = CANVAS_PALETTE.mutedText;
  ctx.font = `700 22px ${CANVAS_FONT_STACK}`;
  ctx.fillText('SALDO AKHIR PERIODE', pad + 36, heroY + 26);

  ctx.fillStyle = CANVAS_PALETTE.text;
  ctx.font = `800 58px ${CANVAS_FONT_STACK}`;
  ctx.fillText(
    truncateCanvasText(ctx, model.closingBalanceText, innerWidth - 72),
    pad + 36,
    heroY + 64,
  );

  // Two-column income & expense cards
  const { statsY, statsHeight } = layout;
  const colGap = 20;
  const colWidth = (innerWidth - colGap) / 2;

  fillRoundedRect(ctx, pad, statsY, colWidth, statsHeight, 22, CANVAS_PALETTE.primarySoft);
  ctx.fillStyle = CANVAS_PALETTE.primary;
  ctx.font = `700 21px ${CANVAS_FONT_STACK}`;
  ctx.fillText('UANG MASUK', pad + 28, statsY + 22);
  ctx.font = `800 36px ${CANVAS_FONT_STACK}`;
  ctx.fillText(truncateCanvasText(ctx, model.incomeText, colWidth - 56), pad + 28, statsY + 60);

  const rightX = pad + colWidth + colGap;
  fillRoundedRect(ctx, rightX, statsY, colWidth, statsHeight, 22, CANVAS_PALETTE.dangerSoft);
  ctx.fillStyle = CANVAS_PALETTE.danger;
  ctx.font = `700 21px ${CANVAS_FONT_STACK}`;
  ctx.fillText('UANG KELUAR', rightX + 28, statsY + 22);
  ctx.font = `800 36px ${CANVAS_FONT_STACK}`;
  ctx.fillText(truncateCanvasText(ctx, model.expenseText, colWidth - 56), rightX + 28, statsY + 60);

  // Summary breakdown card
  const { summaryY, summaryHeight, summaryHeaderOffset, summaryRowStep } = layout;
  fillRoundedRect(
    ctx,
    pad,
    summaryY,
    innerWidth,
    summaryHeight,
    24,
    CANVAS_PALETTE.surface,
    CANVAS_PALETTE.border,
  );

  ctx.fillStyle = CANVAS_PALETTE.mutedText;
  ctx.font = `700 20px ${CANVAS_FONT_STACK}`;
  ctx.fillText('RINGKASAN PERIODE', pad + 32, summaryY + 24);

  summaryRowsToDraw.forEach((row, index) => {
    const rowY = summaryY + summaryHeaderOffset + index * summaryRowStep;
    if (index > 0) {
      ctx.fillStyle = CANVAS_PALETTE.border;
      ctx.fillRect(pad + 32, rowY - 10, innerWidth - 64, 1);
    }
    ctx.fillStyle = row.isTotal ? CANVAS_PALETTE.text : CANVAS_PALETTE.mutedText;
    ctx.font = row.isTotal ? `700 23px ${CANVAS_FONT_STACK}` : `600 22px ${CANVAS_FONT_STACK}`;
    ctx.textAlign = 'left';
    ctx.fillText(row.label, pad + 32, rowY);

    ctx.fillStyle = row.isTotal ? CANVAS_PALETTE.primary : CANVAS_PALETTE.text;
    ctx.font = row.isTotal ? `800 24px ${CANVAS_FONT_STACK}` : `700 22px ${CANVAS_FONT_STACK}`;
    ctx.textAlign = 'right';
    ctx.fillText(truncateCanvasText(ctx, row.valueText, 460), pad + innerWidth - 32, rowY);
    ctx.textAlign = 'left';
  });

  // Top categories card
  const { catY, catHeight, catHeaderOffset, catListTopOffset, pillHeight, rowStep } = layout;
  fillRoundedRect(
    ctx,
    pad,
    catY,
    innerWidth,
    catHeight,
    24,
    CANVAS_PALETTE.surface,
    CANVAS_PALETTE.border,
  );

  ctx.fillStyle = CANVAS_PALETTE.mutedText;
  ctx.font = `700 20px ${CANVAS_FONT_STACK}`;
  ctx.fillText('KATEGORI UTAMA', pad + 32, catY + catHeaderOffset);

  if (model.topCategories.length === 0) {
    ctx.fillStyle = CANVAS_PALETTE.mutedText;
    ctx.font = `500 22px ${CANVAS_FONT_STACK}`;
    ctx.fillText(t("Belum ada transaksi masuk atau keluar pada periode ini.", "No income or expenses in this period."), pad + 32, catY + catListTopOffset);
  } else {
    model.topCategories.forEach((cat, index) => {
      const rowY = catY + catListTopOffset + index * rowStep;
      const pillFill =
        cat.kind === 'income' ? CANVAS_PALETTE.primarySoft : CANVAS_PALETTE.dangerSoft;
      const pillFg = cat.kind === 'income' ? CANVAS_PALETTE.primary : CANVAS_PALETTE.danger;
      const pillLabel = cat.kind === 'income' ? t("Masuk", "Income") : t("Keluar", "Expenses");

      fillRoundedRect(ctx, pad + 32, rowY, 94, pillHeight, Math.floor(pillHeight / 2), pillFill);
      ctx.fillStyle = pillFg;
      ctx.font = `700 17px ${CANVAS_FONT_STACK}`;
      ctx.textAlign = 'center';
      ctx.fillText(pillLabel, pad + 32 + 47, rowY + Math.round((pillHeight - 17) / 2));
      ctx.textAlign = 'left';

      ctx.fillStyle = CANVAS_PALETTE.text;
      ctx.font = `600 23px ${CANVAS_FONT_STACK}`;
      ctx.fillText(
        truncateCanvasText(ctx, cat.label, 520),
        pad + 144,
        rowY + Math.round((pillHeight - 23) / 2),
      );

      ctx.fillStyle = pillFg;
      ctx.font = `700 23px ${CANVAS_FONT_STACK}`;
      ctx.textAlign = 'right';
      ctx.fillText(
        truncateCanvasText(ctx, cat.amountText, 260),
        pad + innerWidth - 32,
        rowY + Math.round((pillHeight - 23) / 2),
      );
      ctx.textAlign = 'left';
    });
  }

  // Footer
  const { footerY } = layout;
  ctx.fillStyle = CANVAS_PALETTE.mutedText;
  ctx.font = `600 19px ${CANVAS_FONT_STACK}`;
  ctx.fillText('Masjid Lokal', pad, footerY);

  ctx.textAlign = 'right';
  ctx.fillText(truncateCanvasText(ctx, model.footerText, 760), model.width - pad, footerY);
  ctx.textAlign = 'left';

  return canvasToPngBlob(canvas, t("Gagal membuat file gambar PNG poster.", "Could not create poster PNG."));
}
