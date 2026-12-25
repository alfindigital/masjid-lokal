import { t } from '../../ui/i18n';
import { foreign } from '../../ui/book-money';
import type { Id, LocalDate, TimeZone } from '../../../domain/model';
import { rupiahTerbilang } from '../../../domain/terbilang';
import type { EntryDto } from '../../../shared/contracts';
import { formatDate, formatDateTime, formatRupiah } from '../../ui/format';
import {
  CANVAS_FONT_STACK,
  CANVAS_PALETTE,
  canvasToPngBlob,
  fillRoundedRect,
  truncateCanvasText,
  wrapCanvasLines,
} from './canvas-utils';
import { oneLine } from './csv';

const RECEIPT_WIDTH = 1080;
const RECEIPT_HEIGHT = 760;

export interface BuildReceiptInput {
  masjidName: string;
  masjidCity?: string;
  entry: Pick<
    EntryDto,
    'id' | 'kind' | 'date' | 'publicNote' | 'donorName' | 'postings' | 'categoryId'
  >;
  categoryName?: string;
  fundName?: string;
  accountName?: string;
  donorNameOverride?: string;
  issuedAt?: string;
  timeZone?: TimeZone;
}

export interface ReceiptData {
  width: 1080;
  height: 760;
  referenceNumber: string;
  entryId: Id;
  masjidName: string;
  masjidCity: string;
  date: LocalDate;
  dateLabel: string;
  donorName: string;
  amount: number;
  amountText: string;
  terbilangText: string;
  categoryName: string;
  fundName: string;
  accountName: string;
  publicNote: string;
  issuedLabel: string;
}

function positiveIncomeAmount(entry: BuildReceiptInput['entry']): number {
  let total = 0;
  for (const posting of entry.postings) {
    if (posting.amount > 0) {
      total += posting.amount;
    }
  }
  return total;
}

/**
 * Builds public-safe donation receipt data for an active income entry.
 * Intentionally excludes privateNote and reason.
 */
export function buildDonationReceiptData(input: BuildReceiptInput): ReceiptData {
  if (input.entry.kind !== 'income') {
    throw new Error(t("Kuitansi hanya dapat dibuat untuk transaksi uang masuk.", "Receipts are only available for income."));
  }
  const amount = positiveIncomeAmount(input.entry);
  if (amount <= 0) {
    throw new Error(t("Nominal transaksi uang masuk harus lebih dari nol.", "Income must be positive."));
  }

  const timeZone: TimeZone = input.timeZone ?? 'Asia/Jakarta';
  const rawDonor = input.donorNameOverride ?? input.entry.donorName;
  const donorClean = oneLine(rawDonor.trim());
  const donorName = donorClean === '' ? t("Hamba Allah", "Anonymous") : donorClean;
  const masjidName = oneLine(input.masjidName.trim() || t("Masjid", "Mosque"));
  const masjidCity = oneLine(input.masjidCity?.trim() ?? '');
  const categoryName = oneLine((input.categoryName ?? '').trim() || t("Uang masuk", "Income"));
  const fundName = oneLine((input.fundName ?? '').trim() || t("Kas Masjid", "Mosque funds"));
  const accountName = oneLine((input.accountName ?? '').trim() || t("Kas", "Cash"));
  const publicNote = oneLine(input.entry.publicNote.trim());
  const dateCompact = input.entry.date.replaceAll('-', '');
  const idToken = input.entry.id.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8).toUpperCase();
  const referenceNumber = `KW-${dateCompact}-${idToken || 'DONASI'}`;
  const issuedLabel =
    input.issuedAt !== undefined && input.issuedAt !== ''
      ? `Dicetak ${formatDateTime(input.issuedAt, timeZone)}`
      : `Tanggal transaksi ${formatDate(input.entry.date)}`;

  return {
    width: RECEIPT_WIDTH,
    height: RECEIPT_HEIGHT,
    referenceNumber,
    entryId: input.entry.id,
    masjidName,
    masjidCity,
    date: input.entry.date,
    dateLabel: formatDate(input.entry.date),
    donorName,
    amount,
    amountText: formatRupiah(amount),
    terbilangText: foreign() ? formatRupiah(amount) : rupiahTerbilang(amount),
    categoryName,
    fundName,
    accountName,
    publicNote,
    issuedLabel,
  };
}

export function receiptFileName(model: Pick<ReceiptData, 'referenceNumber'>): string {
  return `kuitansi-${model.referenceNumber.toLowerCase()}.png`;
}

/**
 * Renders a donation receipt PNG locally on HTML <canvas>
 * using only the local system sans-serif stack (zero external fonts).
 */
export function renderDonationReceiptPng(model: ReceiptData): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = model.width;
  canvas.height = model.height;
  const ctx = canvas.getContext('2d');
  if (ctx === null) {
    return Promise.reject(new Error(t("Canvas 2D tidak tersedia pada browser ini.", "Canvas unavailable.")));
  }

  const outerPad = 36;
  const cardWidth = model.width - outerPad * 2;
  const cardHeight = model.height - outerPad * 2;

  ctx.fillStyle = CANVAS_PALETTE.background;
  ctx.fillRect(0, 0, model.width, model.height);

  fillRoundedRect(
    ctx,
    outerPad,
    outerPad,
    cardWidth,
    cardHeight,
    26,
    CANVAS_PALETTE.surface,
    CANVAS_PALETTE.border,
  );

  // Header band
  const bandHeight = 148;
  fillRoundedRect(ctx, outerPad, outerPad, cardWidth, bandHeight, 26, CANVAS_PALETTE.primary);
  ctx.fillStyle = CANVAS_PALETTE.primary;
  ctx.fillRect(outerPad, outerPad + bandHeight - 26, cardWidth, 26);

  ctx.textBaseline = 'top';
  ctx.fillStyle = CANVAS_PALETTE.primarySoft;
  ctx.font = `700 18px ${CANVAS_FONT_STACK}`;
  ctx.fillText('KUITANSI PENERIMAAN DONASI / INFAK', outerPad + 36, outerPad + 28);

  ctx.fillStyle = CANVAS_PALETTE.onPrimary;
  ctx.font = `800 34px ${CANVAS_FONT_STACK}`;
  ctx.fillText(
    truncateCanvasText(ctx, model.masjidName, cardWidth - 360),
    outerPad + 36,
    outerPad + 62,
  );

  if (model.masjidCity !== '') {
    ctx.fillStyle = CANVAS_PALETTE.primarySoft;
    ctx.font = `500 20px ${CANVAS_FONT_STACK}`;
    ctx.fillText(
      truncateCanvasText(ctx, model.masjidCity, cardWidth - 360),
      outerPad + 36,
      outerPad + 106,
    );
  }

  ctx.textAlign = 'right';
  ctx.fillStyle = CANVAS_PALETTE.primarySoft;
  ctx.font = `700 18px ${CANVAS_FONT_STACK}`;
  ctx.fillText('NOMOR REFERENSI', outerPad + cardWidth - 36, outerPad + 32);
  ctx.fillStyle = CANVAS_PALETTE.onPrimary;
  ctx.font = `700 22px ${CANVAS_FONT_STACK}`;
  ctx.fillText(model.referenceNumber, outerPad + cardWidth - 36, outerPad + 64);
  ctx.fillStyle = CANVAS_PALETTE.primarySoft;
  ctx.font = `600 19px ${CANVAS_FONT_STACK}`;
  ctx.fillText(model.dateLabel, outerPad + cardWidth - 36, outerPad + 102);
  ctx.textAlign = 'left';

  // Details rows
  const bodyX = outerPad + 36;
  const bodyWidth = cardWidth - 72;
  let y = outerPad + bandHeight + 34;

  const drawRow = (label: string, value: string) => {
    ctx.fillStyle = CANVAS_PALETTE.mutedText;
    ctx.font = `600 21px ${CANVAS_FONT_STACK}`;
    ctx.fillText(label, bodyX, y);

    ctx.fillStyle = CANVAS_PALETTE.text;
    ctx.font = `700 23px ${CANVAS_FONT_STACK}`;
    ctx.fillText(truncateCanvasText(ctx, value, bodyWidth - 260), bodyX + 250, y);

    y += 46;
    ctx.fillStyle = CANVAS_PALETTE.border;
    ctx.fillRect(bodyX, y - 10, bodyWidth, 1);
  };

  drawRow(t("Telah diterima dari", "Received from"), model.donorName);
  drawRow(t("Kategori / Dana", "Category / Fund"), `${model.categoryName} | ${model.fundName} (${model.accountName})`);
  drawRow(t("Keterangan", "Description"), model.publicNote !== '' ? model.publicNote : '-');

  // Amount + Terbilang highlight box
  y += 14;
  const boxHeight = 186;
  fillRoundedRect(ctx, bodyX, y, bodyWidth, boxHeight, 20, CANVAS_PALETTE.primarySoft);

  ctx.fillStyle = CANVAS_PALETTE.primary;
  ctx.font = `700 19px ${CANVAS_FONT_STACK}`;
  ctx.fillText('NOMINAL DONASI', bodyX + 28, y + 24);

  ctx.fillStyle = CANVAS_PALETTE.text;
  ctx.font = `800 48px ${CANVAS_FONT_STACK}`;
  ctx.fillText(truncateCanvasText(ctx, model.amountText, bodyWidth - 56), bodyX + 28, y + 54);

  ctx.fillStyle = CANVAS_PALETTE.primary;
  ctx.font = `600 21px ${CANVAS_FONT_STACK}`;
  const terbilangLines = wrapCanvasLines(
    ctx,
    `Terbilang: ${model.terbilangText}`,
    bodyWidth - 56,
    2,
  );
  terbilangLines.forEach((line, index) => {
    ctx.fillText(line, bodyX + 28, y + 118 + index * 28);
  });

  // Footer
  const footerY = outerPad + cardHeight - 54;
  ctx.fillStyle = CANVAS_PALETTE.mutedText;
  ctx.font = `500 18px ${CANVAS_FONT_STACK}`;
  ctx.fillText(
    t("Jazakumullahu khairan katsiran. Semoga menjadi amal jariyah yang berkah.", "Thank you for your donation. May Allah reward you."),
    bodyX,
    footerY,
  );

  ctx.textAlign = 'right';
  ctx.fillText(truncateCanvasText(ctx, model.issuedLabel, 340), bodyX + bodyWidth, footerY);
  ctx.textAlign = 'left';

  return canvasToPngBlob(canvas, t("Gagal membuat file gambar PNG kuitansi.", "Could not generate receipt PNG."));
}
