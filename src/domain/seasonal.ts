import type {
  QurbanAnimalDto,
  QurbanDistributionDto,
  QurbanParticipantDto,
  QurbanSummaryDto,
  ZakatDistributionDto,
  ZakatReceiptDto,
  ZakatSummaryDto,
} from '../shared/contracts';
import { fail, ok, type Result } from './errors';

// Pure Wave 3 Zakat & Kurban domain constants, converters, and aggregators (FR-13, FR-14).
// Zero DOM, React, Worker, D1, or Node API dependencies.

export const SEASONAL_PERIOD_STATUSES = ['open', 'closed'] as const;
export type SeasonalPeriodStatus = (typeof SEASONAL_PERIOD_STATUSES)[number];

export const ZAKAT_ASNAF = [
  'fakir',
  'miskin',
  'amil',
  'mualaf',
  'riqab',
  'gharimin',
  'fisabilillah',
  'ibnu_sabil',
] as const;
export type ZakatAsnaf = (typeof ZAKAT_ASNAF)[number];

export const ZAKAT_KINDS = ['fitrah', 'mal', 'fidyah', 'infak_zakat'] as const;
export type ZakatKind = (typeof ZAKAT_KINDS)[number];

export const ZAKAT_DISTRIBUTION_STATUSES = ['planned', 'distributed'] as const;
export type ZakatDistributionStatus = (typeof ZAKAT_DISTRIBUTION_STATUSES)[number];

export const QURBAN_SPECIES = ['cow', 'goat', 'sheep'] as const;
export type QurbanSpecies = (typeof QURBAN_SPECIES)[number];

export const QURBAN_ANIMAL_STATUSES = ['open', 'full', 'slaughtered', 'distributed'] as const;
export type QurbanAnimalStatus = (typeof QURBAN_ANIMAL_STATUSES)[number];

export const QURBAN_PAYMENT_STATUSES = ['unpaid', 'partial', 'paid'] as const;
export type QurbanPaymentStatus = (typeof QURBAN_PAYMENT_STATUSES)[number];

export const MAX_RICE_KG = 100_000;
export const MAX_RICE_GRAMS = MAX_RICE_KG * 1000;

const KG_INPUT_PATTERN = /^([0-9]+)(?:[.,]([0-9]+))?$/;

const ASNAF_LABELS: Record<ZakatAsnaf, string> = {
  fakir: 'Fakir',
  miskin: 'Miskin',
  amil: 'Amil',
  mualaf: 'Mualaf',
  riqab: 'Riqab',
  gharimin: 'Gharimin',
  fisabilillah: 'Fisabilillah',
  ibnu_sabil: 'Ibnu Sabil',
};

const ZAKAT_KIND_LABELS: Record<ZakatKind, string> = {
  fitrah: 'Zakat Fitrah',
  mal: 'Zakat Mal',
  fidyah: 'Fidyah',
  infak_zakat: 'Infak Zakat',
};

const ZAKAT_DISTRIBUTION_STATUS_LABELS: Record<ZakatDistributionStatus, string> = {
  planned: 'Direncanakan',
  distributed: 'Disalurkan',
};

const QURBAN_SPECIES_LABELS: Record<QurbanSpecies, string> = {
  cow: 'Sapi',
  goat: 'Kambing',
  sheep: 'Domba',
};

const QURBAN_ANIMAL_STATUS_LABELS: Record<QurbanAnimalStatus, string> = {
  open: 'Terbuka',
  full: 'Penuh',
  slaughtered: 'Disembelih',
  distributed: 'Disalurkan',
};

const QURBAN_PAYMENT_STATUS_LABELS: Record<QurbanPaymentStatus, string> = {
  unpaid: 'Belum Lunas',
  partial: 'Sebagian',
  paid: 'Lunas',
};

/** Returns Indonesian display label for one of the 8 Zakat asnaf. */
export function asnafLabel(asnaf: ZakatAsnaf): string {
  return ASNAF_LABELS[asnaf];
}

/** Returns Indonesian display label for a Zakat receipt kind. */
export function zakatKindLabel(kind: ZakatKind): string {
  return ZAKAT_KIND_LABELS[kind];
}

/** Returns Indonesian display label for a Zakat distribution status. */
export function zakatDistributionStatusLabel(status: ZakatDistributionStatus): string {
  return ZAKAT_DISTRIBUTION_STATUS_LABELS[status];
}

/** Returns Indonesian display label for a Kurban animal species. */
export function qurbanSpeciesLabel(species: QurbanSpecies): string {
  return QURBAN_SPECIES_LABELS[species];
}

/** Returns Indonesian display label for a Kurban animal status. */
export function qurbanAnimalStatusLabel(status: QurbanAnimalStatus): string {
  return QURBAN_ANIMAL_STATUS_LABELS[status];
}

/** Returns Indonesian display label for a Kurban participant payment status. */
export function qurbanPaymentStatusLabel(status: QurbanPaymentStatus): string {
  return QURBAN_PAYMENT_STATUS_LABELS[status];
}

/**
 * Parses a decimal kilogram string (`'2.8'`, `'2,8'`, `'2.50'`, `'3'`, `'0'`) into exact integer grams
 * via string splitting without IEEE-754 floating-point multiplication.
 */
export function parseKgToGrams(raw: string): Result<number> {
  const trimmed = raw.trim();
  if (trimmed === '') {
    return fail('VALIDATION_ERROR', 'Berat beras tidak boleh kosong.');
  }

  const match = KG_INPUT_PATTERN.exec(trimmed);
  if (match === null) {
    return fail(
      'VALIDATION_ERROR',
      'Berat beras harus berupa angka desimal non-negatif, contoh 2,5 atau 2.8.',
    );
  }

  const wholePart = match[1] ?? '0';
  const fracPart = match[2] ?? '';
  if (fracPart.length > 3) {
    return fail(
      'VALIDATION_ERROR',
      'Berat beras maksimal 3 angka di belakang koma (ketelitian 1 gram).',
    );
  }

  if (wholePart.length > 9) {
    return fail('LIMIT_EXCEEDED', 'Berat beras melebihi batas maksimum 100.000 kg.');
  }

  const wholeKg = Number(wholePart);
  const fracGrams = Number(fracPart.padEnd(3, '0'));
  const grams = wholeKg * 1000 + fracGrams;

  if (!Number.isSafeInteger(grams) || grams > MAX_RICE_GRAMS) {
    return fail('LIMIT_EXCEEDED', 'Berat beras melebihi batas maksimum 100.000 kg.');
  }

  return ok(grams);
}

/** Formats integer rice grams into a readable Indonesian kilogram string (`2500 -> '2,5 kg'`). */
export function formatRiceGrams(grams: number): string {
  const safeGrams = Math.trunc(Number.isFinite(grams) ? grams : 0);
  const sign = safeGrams < 0 ? '-' : '';
  const abs = Math.abs(safeGrams);
  const wholeKg = Math.floor(abs / 1000);
  const remGrams = abs % 1000;
  const wholeText = String(wholeKg).replace(/\B(?=(\d{3})+(?!\d))/g, '.');

  if (remGrams === 0) {
    return `${sign}${wholeText} kg`;
  }

  const fracText = String(remGrams).padStart(3, '0').replace(/0+$/, '');
  return `${sign}${wholeText},${fracText} kg`;
}

/** Canonical share cap per Kurban animal species (`cow -> 7`, `goat/sheep -> 1`). */
export function defaultMaxSharesForSpecies(species: QurbanSpecies): number {
  return species === 'cow' ? 7 : 1;
}

/**
 * Computes integer totals for a Zakat period, separating `distributed` from `planned`
 * distributions and flagging money/rice over-distribution.
 */
export function summarizeZakatPeriod(
  receipts: readonly Pick<ZakatReceiptDto, 'moneyAmount' | 'riceGrams' | 'soulCount'>[],
  distributions: readonly Pick<ZakatDistributionDto, 'moneyAmount' | 'riceGrams' | 'status'>[],
  mustahikCount: number,
): ZakatSummaryDto {
  let collectedMoneyAmount = 0;
  let collectedRiceGrams = 0;
  let totalSouls = 0;

  for (const receipt of receipts) {
    collectedMoneyAmount += Math.max(0, Math.trunc(receipt.moneyAmount));
    collectedRiceGrams += Math.max(0, Math.trunc(receipt.riceGrams));
    totalSouls += Math.max(0, Math.trunc(receipt.soulCount));
  }

  let distributedMoneyAmount = 0;
  let distributedRiceGrams = 0;
  let plannedMoneyAmount = 0;
  let plannedRiceGrams = 0;
  let distributedCount = 0;
  let plannedCount = 0;

  for (const dist of distributions) {
    const money = Math.max(0, Math.trunc(dist.moneyAmount));
    const rice = Math.max(0, Math.trunc(dist.riceGrams));
    if (dist.status === 'distributed') {
      distributedMoneyAmount += money;
      distributedRiceGrams += rice;
      distributedCount += 1;
    } else {
      plannedMoneyAmount += money;
      plannedRiceGrams += rice;
      plannedCount += 1;
    }
  }

  return {
    collectedMoneyAmount,
    collectedRiceGrams,
    distributedMoneyAmount,
    distributedRiceGrams,
    plannedMoneyAmount,
    plannedRiceGrams,
    remainingMoneyAmount: collectedMoneyAmount - distributedMoneyAmount,
    remainingRiceGrams: collectedRiceGrams - distributedRiceGrams,
    isMoneyOverDistributed: distributedMoneyAmount > collectedMoneyAmount,
    isRiceOverDistributed: distributedRiceGrams > collectedRiceGrams,
    receiptCount: receipts.length,
    totalSouls,
    mustahikCount: Math.max(0, Math.trunc(mustahikCount)),
    distributedCount,
    plannedCount,
  };
}

/** Computes integer totals for a Kurban period across animals, participants, and meat packet distributions. */
export function summarizeQurbanPeriod(
  animals: readonly Pick<QurbanAnimalDto, 'species' | 'maxShares'>[],
  participants: readonly Pick<QurbanParticipantDto, 'paidAmount'>[],
  distributions: readonly Pick<QurbanDistributionDto, 'packetCount'>[],
): QurbanSummaryDto {
  let cowCount = 0;
  let goatSheepCount = 0;
  let totalSharesMax = 0;

  for (const animal of animals) {
    if (animal.species === 'cow') {
      cowCount += 1;
    } else {
      goatSheepCount += 1;
    }
    totalSharesMax += Math.max(0, Math.trunc(animal.maxShares));
  }

  let totalPaidAmount = 0;
  for (const participant of participants) {
    totalPaidAmount += Math.max(0, Math.trunc(participant.paidAmount));
  }

  let totalPackets = 0;
  for (const dist of distributions) {
    totalPackets += Math.max(0, Math.trunc(dist.packetCount));
  }

  return {
    animalCount: animals.length,
    cowCount,
    goatSheepCount,
    totalSharesMax,
    participantCount: participants.length,
    totalPaidAmount,
    totalPackets,
  };
}
