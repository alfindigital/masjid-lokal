import { t } from '../../ui/i18n';
import { foreign } from '../../ui/book-money';
import { formatRupiahInput } from '../../ui/book-money';
import type { LocalDate } from '../../../domain/model';
import { parseRupiah } from '../../ui/book-money';
import { isLocalDate, textLength } from '../../../domain/primitives';
import {
  asnafLabel,
  defaultMaxSharesForSpecies,
  formatRiceGrams,
  parseKgToGrams,
  QURBAN_ANIMAL_STATUSES,
  QURBAN_PAYMENT_STATUSES,
  QURBAN_SPECIES,
  qurbanAnimalStatusLabel,
  qurbanPaymentStatusLabel,
  qurbanSpeciesLabel,
  ZAKAT_ASNAF,
  ZAKAT_DISTRIBUTION_STATUSES,
  ZAKAT_KINDS,
  zakatDistributionStatusLabel,
  zakatKindLabel,
  type QurbanAnimalStatus,
  type QurbanPaymentStatus,
  type QurbanSpecies,
  type SeasonalPeriodStatus,
  type ZakatAsnaf,
  type ZakatDistributionStatus,
  type ZakatKind,
} from '../../../domain/seasonal';
import type {
  QurbanAnimalDto,
  QurbanParticipantDto,
  ZakatDistributionDto,
  ZakatMustahikDto,
  ZakatPeriodDto,
} from '../../../shared/contracts';
import type {
  CreateQurbanAnimalRequest,
  CreateQurbanDistributionRequest,
  CreateQurbanParticipantRequest,
  CreateQurbanPeriodRequest,
  CreateZakatDistributionRequest,
  CreateZakatMustahikRequest,
  CreateZakatPeriodRequest,
  CreateZakatReceiptRequest,
  QurbanAnimalWithParticipantsDto,
  UpdateQurbanAnimalRequest,
  UpdateQurbanParticipantRequest,
  UpdateZakatDistributionRequest,
  UpdateZakatMustahikRequest,
} from '../../api/client';
import { formatRupiah } from '../../ui/format';

export interface SeasonalSelectOption {
  value: string;
  label: string;
}

export type SeasonalTab = 'zakat' | 'qurban';
export type SeasonalPaymentForm = 'money' | 'rice' | 'both';

export const SEASONAL_TITLE_MAX = 120;
export const SEASONAL_PERSON_NAME_MAX = 160;
export const SEASONAL_AREA_MAX = 160;
export const SEASONAL_CODE_MAX = 40;
export const SEASONAL_NOTES_MAX = 500;
export const SEASONAL_YEAR_MIN = 2000;
export const SEASONAL_YEAR_MAX = 2200;
export const SEASONAL_MAX_SOUL_COUNT = 1000;
export const SEASONAL_MAX_PACKET_COUNT = 1_000_000;

export const SEASONAL_TABS: readonly { id: SeasonalTab; label: string }[] = [
  { id: 'zakat', label: 'Zakat' },
  { id: 'qurban', label: t("Kurban", "Qurban") },
];

export const PAYMENT_FORM_OPTIONS: readonly SeasonalSelectOption[] = [
  { value: 'money', label: t("Uang", "Money") },
  { value: 'rice', label: t("Beras (kg)", "Rice (kg)") },
  { value: 'both', label: t("Uang & Beras", "Money and rice") },
];

export const ZAKAT_KIND_OPTIONS: readonly SeasonalSelectOption[] = ZAKAT_KINDS.map((value) => ({
  value,
  label: zakatKindLabel(value),
}));

export const ZAKAT_ASNAF_OPTIONS: readonly SeasonalSelectOption[] = ZAKAT_ASNAF.map((value) => ({
  value,
  label: asnafLabel(value),
}));

export const ZAKAT_ASNAF_FILTER_OPTIONS: readonly SeasonalSelectOption[] = [
  { value: '', label: t("Semua golongan asnaf", "All recipient groups") },
  ...ZAKAT_ASNAF_OPTIONS,
];

export const ZAKAT_DIST_STATUS_OPTIONS: readonly SeasonalSelectOption[] = ZAKAT_DISTRIBUTION_STATUSES.map(
  (value) => ({
    value,
    label: zakatDistributionStatusLabel(value),
  }),
);

export const QURBAN_SPECIES_OPTIONS: readonly SeasonalSelectOption[] = QURBAN_SPECIES.map((value) => ({
  value,
  label: qurbanSpeciesLabel(value),
}));

export const QURBAN_ANIMAL_STATUS_OPTIONS: readonly SeasonalSelectOption[] = QURBAN_ANIMAL_STATUSES.map(
  (value) => ({
    value,
    label: qurbanAnimalStatusLabel(value),
  }),
);

export const QURBAN_PAYMENT_STATUS_OPTIONS: readonly SeasonalSelectOption[] = QURBAN_PAYMENT_STATUSES.map(
  (value) => ({
    value,
    label: qurbanPaymentStatusLabel(value),
  }),
);

/** Returns Indonesian label for a seasonal period status (`open` / `closed`). */
export function seasonalPeriodStatusLabel(status: SeasonalPeriodStatus): string {
  return status === 'open' ? t("Periode Dibuka", "Period open") : t("Periode Ditutup", "Period closed");
}

/** Returns badge CSS classes for a seasonal period status. */
export function seasonalPeriodBadgeClass(status: SeasonalPeriodStatus): string {
  return status === 'open' ? 'entry-badge entry-badge-primary' : 'entry-badge entry-badge-neutral';
}

/** Returns badge CSS classes for a Zakat distribution status. */
export function zakatDistBadgeClass(status: ZakatDistributionStatus): string {
  return status === 'distributed'
    ? 'entry-badge entry-badge-primary'
    : 'entry-badge entry-badge-warning';
}

/** Returns badge CSS classes for a Kurban animal status. */
export function qurbanAnimalBadgeClass(status: QurbanAnimalStatus): string {
  switch (status) {
    case 'open':
    case 'distributed':
      return 'entry-badge entry-badge-primary';
    case 'full':
      return 'entry-badge entry-badge-warning';
    case 'slaughtered':
      return 'entry-badge entry-badge-neutral';
  }
}

/** Returns badge CSS classes for a Kurban participant payment status. */
export function qurbanPaymentBadgeClass(status: QurbanPaymentStatus): string {
  switch (status) {
    case 'paid':
      return 'entry-badge entry-badge-primary';
    case 'partial':
      return 'entry-badge entry-badge-warning';
    case 'unpaid':
      return 'entry-badge entry-badge-danger';
  }
}

/** Formats combined Zakat money (IDR) and rice (grams) amounts cleanly without em-dash. */
export function formatZakatMoneyAndRice(moneyAmount: number, riceGrams: number): string {
  const parts: string[] = [];
  if (moneyAmount > 0) parts.push(formatRupiah(moneyAmount));
  if (riceGrams > 0) parts.push(formatRiceGrams(riceGrams));
  return parts.length > 0 ? parts.join(' + ') : formatRupiah(0);
}

/** Converts integer grams to plain Indonesian decimal kg input text (e.g. `2500` -> `'2,5'`). */
export function formatGramsInputFromInt(grams: number): string {
  const safe = Math.max(0, Math.trunc(Number.isFinite(grams) ? grams : 0));
  const wholeKg = Math.floor(safe / 1000);
  const remGrams = safe % 1000;
  if (remGrams === 0) return String(wholeKg);
  const frac = String(remGrams).padStart(3, '0').replace(/0+$/, '');
  return `${String(wholeKg)},${frac}`;
}

/** Returns true when a mutation error should keep the existing idempotent `commandId`. */
export function shouldKeepReceiptCommandId(errorCode: string): boolean {
  return errorCode === 'NETWORK_ERROR';
}

/** Returns true when an animal has reached or exceeded its share capacity. */
export function isAnimalFull(
  animal: Pick<QurbanAnimalWithParticipantsDto, 'participantCount' | 'maxShares'>,
): boolean {
  return animal.participantCount >= animal.maxShares;
}

/** Returns true when new participants can be added to a Kurban animal in an open period. */
export function canAddParticipantToAnimal(
  animal: Pick<QurbanAnimalWithParticipantsDto, 'participantCount' | 'maxShares' | 'status'>,
  periodStatus: SeasonalPeriodStatus,
): boolean {
  return (
    periodStatus === 'open' &&
    !isAnimalFull(animal) &&
    (animal.status === 'open' || animal.status === 'full')
  );
}

/** Picks the active selected period ID from a list, keeping valid selection or preferring open first. */
export function resolveSelectedPeriodId(
  periods: readonly { id: string; status: SeasonalPeriodStatus }[],
  currentSelectedId: string | null,
): string | null {
  if (currentSelectedId !== null && periods.some((p) => p.id === currentSelectedId)) {
    return currentSelectedId;
  }
  return periods.find((p) => p.status === 'open')?.id ?? periods[0]?.id ?? null;
}

export type ScopedLoadState<TData> =
  | { key: string; status: 'ready'; data: TData }
  | { key: string; status: 'error'; errorMessage: string };

export interface ScopedReadySnapshot<TData> {
  scopeKey: string;
  data: TData;
}

export interface ResolvedScopedView<TData> {
  readyData: TData | null;
  isInitialLoading: boolean;
  isRefreshing: boolean;
  errorMessage: string | null;
}

/**
 * Resolves a non-destructive view snapshot for a scoped async resource (e.g. masjid periods
 * or masjid+period detail). Preserves the last ready snapshot matching `scopeKey` while a
 * background refresh is in flight or transiently errors so lists, open forms, scroll, and
 * focus remain intact, while resetting cleanly when `scopeKey` changes across masjids or periods.
 */
export function resolveScopedSnapshotView<TData>(params: {
  scopeKey: string | null;
  activeState: ScopedLoadState<TData> | null;
  lastReady: ScopedReadySnapshot<TData> | null;
}): ResolvedScopedView<TData> {
  if (params.scopeKey === null) {
    return {
      readyData: null,
      isInitialLoading: false,
      isRefreshing: false,
      errorMessage: null,
    };
  }
  const activeReady = params.activeState?.status === 'ready' ? params.activeState.data : null;
  const preservedReady =
    activeReady === null && params.lastReady?.scopeKey === params.scopeKey
      ? params.lastReady.data
      : null;
  const readyData = activeReady ?? preservedReady;
  const errorMessage =
    params.activeState?.status === 'error' ? params.activeState.errorMessage : null;
  const isInitialLoading = params.activeState === null && readyData === null;
  const isRefreshing = params.activeState === null && readyData !== null;

  return {
    readyData,
    isInitialLoading,
    isRefreshing,
    errorMessage,
  };
}

export interface SeasonalMutationErrorOutcome {
  target: 'banner' | 'form';
  bannerMessage: string | null;
  formAlert: string | null;
  formFieldErrors: Record<string, string>;
  closeItemForms: boolean;
  shouldRefresh: boolean;
  keepReceiptCommandId: boolean;
}

/**
 * Classifies a failed seasonal item mutation API error into deterministic UI actions:
 * - `PERIOD_CLOSED`: promotes the rejection message to the top error banner, closes uneditable
 *   item forms/dialogs cleanly, and triggers a background refresh for the closed period state.
 * - `ANIMAL_FULL`: keeps the open participant form alive with its alert while refreshing quotas.
 * - Other errors: routes to the form alert (with remapped fieldErrors) when a form is open,
 *   or to the top error banner for inline quick actions.
 */
export function classifySeasonalMutationError(
  error: {
    code: string;
    message: string;
    fieldErrors?: Record<string, string> | undefined;
  },
  options: {
    hasOpenForm: boolean;
    alwaysRefreshOnError?: boolean;
  },
): SeasonalMutationErrorOutcome {
  if (error.code === 'PERIOD_CLOSED') {
    return {
      target: 'banner',
      bannerMessage: error.message,
      formAlert: null,
      formFieldErrors: {},
      closeItemForms: true,
      shouldRefresh: true,
      keepReceiptCommandId: false,
    };
  }

  const shouldRefresh =
    error.code === 'ANIMAL_FULL' || options.alwaysRefreshOnError === true;

  if (!options.hasOpenForm) {
    return {
      target: 'banner',
      bannerMessage: error.message,
      formAlert: null,
      formFieldErrors: {},
      closeItemForms: false,
      shouldRefresh,
      keepReceiptCommandId: false,
    };
  }

  return {
    target: 'form',
    bannerMessage: null,
    formAlert: error.message,
    formFieldErrors: mapSeasonalFieldErrors(error.fieldErrors),
    closeItemForms: false,
    shouldRefresh,
    keepReceiptCommandId: shouldKeepReceiptCommandId(error.code),
  };
}

type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; message: string; fieldErrors: Record<string, string> };

function parseIntegerInput(
  raw: string,
  fieldKey: string,
  label: string,
  min: number,
  max: number,
  fieldErrors: Record<string, string>,
): number | null {
  const trimmed = raw.trim();
  if (!/^[0-9]+$/.test(trimmed)) {
    fieldErrors[fieldKey] = `${label} harus bilangan bulat antara ${String(min)} hingga ${String(max)}.`;
    return null;
  }
  const num = Number(trimmed);
  if (!Number.isSafeInteger(num) || num < min || num > max) {
    fieldErrors[fieldKey] = `${label} harus bilangan bulat antara ${String(min)} hingga ${String(max)}.`;
    return null;
  }
  return num;
}

function parsePaymentAmounts(
  paymentForm: SeasonalPaymentForm,
  moneyText: string,
  riceKgText: string,
  fieldErrors: Record<string, string>,
): { moneyAmount: number; riceGrams: number } {
  let moneyAmount = 0;
  let riceGrams = 0;

  if (paymentForm === 'money' || paymentForm === 'both') {
    const trimmedMoney = moneyText.trim();
    if (trimmedMoney === '') {
      fieldErrors['moneyText'] = t("Nominal uang wajib diisi.", "Enter an amount.");
    } else {
      const parsedMoney = parseRupiah(trimmedMoney);
      if (!parsedMoney.ok) {
        fieldErrors['moneyText'] = parsedMoney.error.message;
      } else {
        moneyAmount = parsedMoney.value;
      }
    }
  }

  if (paymentForm === 'rice' || paymentForm === 'both') {
    const parsedRice = parseKgToGrams(riceKgText);
    if (!parsedRice.ok) {
      fieldErrors['riceKgText'] = parsedRice.error.message;
    } else {
      riceGrams = parsedRice.value;
    }
  }

  if (
    fieldErrors['moneyText'] === undefined &&
    fieldErrors['riceKgText'] === undefined
  ) {
    if (paymentForm === 'money' && moneyAmount <= 0) {
      fieldErrors['moneyText'] = t("Nominal uang harus lebih dari 0.", "Amount must be positive.");
    } else if (paymentForm === 'rice' && riceGrams <= 0) {
      fieldErrors['riceKgText'] = t("Berat beras harus lebih dari 0 kg.", "Rice weight must be positive.");
    } else if (paymentForm === 'both' && (moneyAmount <= 0 || riceGrams <= 0)) {
      if (moneyAmount <= 0) {
        fieldErrors['moneyText'] = t("Isi nominal uang lebih dari 0, atau ubah bentuk ke Beras saja.", "Enter a positive amount or select rice only.");
      }
      if (riceGrams <= 0) {
        fieldErrors['riceKgText'] = t("Isi berat beras lebih dari 0 kg, atau ubah bentuk ke Uang saja.", "Enter a positive rice weight or select money only.");
      }
    }
  }

  return { moneyAmount, riceGrams };
}

// ---- Zakat Period Form ----

export interface ZakatPeriodFormState {
  title: string;
  year: string;
  fitrahMoneyText: string;
  fitrahRiceKgText: string;
}

export function emptyZakatPeriodForm(today: LocalDate): ZakatPeriodFormState {
  return {
    title: '',
    year: today.slice(0, 4),
    fitrahMoneyText: foreign() ? '' : '45.000',
    fitrahRiceKgText: '2,5',
  };
}

export function validateZakatPeriodForm(
  form: ZakatPeriodFormState,
): ValidationResult<CreateZakatPeriodRequest> {
  const fieldErrors: Record<string, string> = {};
  const title = form.title.trim();

  if (textLength(title) < 1 || textLength(title) > SEASONAL_TITLE_MAX) {
    fieldErrors['title'] = `Judul periode zakat wajib diisi 1 hingga ${String(SEASONAL_TITLE_MAX)} karakter.`;
  }

  const year = parseIntegerInput(
    form.year,
    'year',
    t("Tahun Masehi", "Gregorian year"),
    SEASONAL_YEAR_MIN,
    SEASONAL_YEAR_MAX,
    fieldErrors,
  );

  let fitrahMoneyPerPerson = 0;
  const trimmedMoney = form.fitrahMoneyText.trim();
  if (trimmedMoney === '') {
    fieldErrors['fitrahMoneyText'] =
      t("Nominal zakat fitrah per jiwa wajib diisi (isi 0 jika hanya beras).", "Enter the amount per person or zero for rice only.");
  } else {
    const parsedMoney = parseRupiah(trimmedMoney);
    if (!parsedMoney.ok) {
      fieldErrors['fitrahMoneyText'] = parsedMoney.error.message;
    } else {
      fitrahMoneyPerPerson = parsedMoney.value;
    }
  }

  let fitrahRiceGramsPerPerson = 2500;
  const parsedRice = parseKgToGrams(form.fitrahRiceKgText);
  if (!parsedRice.ok) {
    fieldErrors['fitrahRiceKgText'] = parsedRice.error.message;
  } else {
    fitrahRiceGramsPerPerson = parsedRice.value;
  }

  if (Object.keys(fieldErrors).length > 0 || year === null) {
    return {
      ok: false,
      message: t("Periksa kembali isian periode zakat di bawah ini.", "Check the zakat period."),
      fieldErrors,
    };
  }

  return {
    ok: true,
    value: {
      title,
      year,
      fitrahMoneyPerPerson,
      fitrahRiceGramsPerPerson,
    },
  };
}

// ---- Zakat Receipt Form ----

export interface ZakatReceiptFormState {
  date: string;
  kind: ZakatKind;
  muzakiName: string;
  soulCount: string;
  paymentForm: SeasonalPaymentForm;
  moneyText: string;
  riceKgText: string;
  note: string;
}

export function emptyZakatReceiptForm(today: LocalDate): ZakatReceiptFormState {
  return {
    date: today,
    kind: 'fitrah',
    muzakiName: '',
    soulCount: '1',
    paymentForm: 'money',
    moneyText: '',
    riceKgText: '',
    note: '',
  };
}

/** Computes integer money/rice suggestions from a period's per-person fitrah standards. */
export function computeStandardFitrahTexts(
  period: Pick<ZakatPeriodDto, 'fitrahMoneyPerPerson' | 'fitrahRiceGramsPerPerson'>,
  soulCountRaw: string,
): { moneyText: string; riceKgText: string } | null {
  const trimmed = soulCountRaw.trim();
  if (!/^[0-9]+$/.test(trimmed)) return null;
  const souls = Number(trimmed);
  if (!Number.isSafeInteger(souls) || souls < 1 || souls > SEASONAL_MAX_SOUL_COUNT) {
    return null;
  }
  return {
    moneyText: formatRupiahInput(String(souls * period.fitrahMoneyPerPerson)),
    riceKgText: formatGramsInputFromInt(souls * period.fitrahRiceGramsPerPerson),
  };
}

export function validateZakatReceiptForm(
  form: ZakatReceiptFormState,
  periodId: string,
  commandId: string,
): ValidationResult<CreateZakatReceiptRequest> {
  const fieldErrors: Record<string, string> = {};
  const date = form.date.trim();
  const muzakiName = form.muzakiName.trim();
  const note = form.note.trim();

  if (!isLocalDate(date)) {
    fieldErrors['date'] = t("Tanggal penerimaan harus berformat YYYY-MM-DD yang valid.", "Use YYYY-MM-DD for receipt date.");
  }
  if (textLength(muzakiName) < 1 || textLength(muzakiName) > SEASONAL_PERSON_NAME_MAX) {
    fieldErrors['muzakiName'] =
      `Nama muzaki wajib diisi 1 hingga ${String(SEASONAL_PERSON_NAME_MAX)} karakter.`;
  }

  const soulCount = parseIntegerInput(
    form.soulCount,
    'soulCount',
    t("Jumlah jiwa", "Number of people"),
    1,
    SEASONAL_MAX_SOUL_COUNT,
    fieldErrors,
  );

  const { moneyAmount, riceGrams } = parsePaymentAmounts(
    form.paymentForm,
    form.moneyText,
    form.riceKgText,
    fieldErrors,
  );

  if (textLength(note) > SEASONAL_NOTES_MAX) {
    fieldErrors['note'] = `Catatan zakat maksimal ${String(SEASONAL_NOTES_MAX)} karakter.`;
  }

  if (Object.keys(fieldErrors).length > 0 || soulCount === null) {
    return {
      ok: false,
      message: t("Periksa kembali isian penerimaan zakat di bawah ini.", "Check the receipt."),
      fieldErrors,
    };
  }

  return {
    ok: true,
    value: {
      periodId,
      commandId,
      date,
      kind: form.kind,
      muzakiName,
      soulCount,
      moneyAmount,
      riceGrams,
      ...(note !== '' ? { note } : {}),
    },
  };
}

// ---- Zakat Mustahik Form ----

export interface ZakatMustahikFormState {
  editingId: string | null;
  name: string;
  asnaf: ZakatAsnaf;
  area: string;
  priorityNote: string;
}

export interface ParsedZakatMustahik {
  name: string;
  asnaf: ZakatAsnaf;
  area: string;
  priorityNote: string;
}

export function emptyZakatMustahikForm(): ZakatMustahikFormState {
  return {
    editingId: null,
    name: '',
    asnaf: 'fakir',
    area: '',
    priorityNote: '',
  };
}

export function zakatMustahikFormFromItem(item: ZakatMustahikDto): ZakatMustahikFormState {
  return {
    editingId: item.id,
    name: item.name,
    asnaf: item.asnaf,
    area: item.area,
    priorityNote: item.priorityNote,
  };
}

export function validateZakatMustahikForm(
  form: ZakatMustahikFormState,
): ValidationResult<ParsedZakatMustahik> {
  const fieldErrors: Record<string, string> = {};
  const name = form.name.trim();
  const area = form.area.trim();
  const priorityNote = form.priorityNote.trim();

  if (textLength(name) < 1 || textLength(name) > SEASONAL_PERSON_NAME_MAX) {
    fieldErrors['name'] =
      `Nama mustahik wajib diisi 1 hingga ${String(SEASONAL_PERSON_NAME_MAX)} karakter.`;
  }
  if (textLength(area) > SEASONAL_AREA_MAX) {
    fieldErrors['area'] = `Wilayah/RT maksimal ${String(SEASONAL_AREA_MAX)} karakter.`;
  }
  if (textLength(priorityNote) > SEASONAL_NOTES_MAX) {
    fieldErrors['priorityNote'] =
      `Catatan prioritas maksimal ${String(SEASONAL_NOTES_MAX)} karakter.`;
  }

  if (Object.keys(fieldErrors).length > 0) {
    return {
      ok: false,
      message: t("Periksa kembali isian mustahik di bawah ini.", "Check recipient details."),
      fieldErrors,
    };
  }

  return {
    ok: true,
    value: {
      name,
      asnaf: form.asnaf,
      area,
      priorityNote,
    },
  };
}

export function buildCreateMustahikPayload(
  periodId: string,
  parsed: ParsedZakatMustahik,
): CreateZakatMustahikRequest {
  return {
    periodId,
    name: parsed.name,
    asnaf: parsed.asnaf,
    ...(parsed.area !== '' ? { area: parsed.area } : {}),
    ...(parsed.priorityNote !== '' ? { priorityNote: parsed.priorityNote } : {}),
  };
}

export function buildUpdateMustahikPayload(
  original: ZakatMustahikDto,
  parsed: ParsedZakatMustahik,
): UpdateZakatMustahikRequest {
  const patch: UpdateZakatMustahikRequest = {};
  if (parsed.name !== original.name) patch.name = parsed.name;
  if (parsed.asnaf !== original.asnaf) patch.asnaf = parsed.asnaf;
  if (parsed.area !== original.area) patch.area = parsed.area;
  if (parsed.priorityNote !== original.priorityNote) patch.priorityNote = parsed.priorityNote;
  return patch;
}

// ---- Zakat Distribution Form ----

export interface ZakatDistributionFormState {
  editingId: string | null;
  mustahikId: string;
  date: string;
  paymentForm: SeasonalPaymentForm;
  moneyText: string;
  riceKgText: string;
  status: ZakatDistributionStatus;
}

export interface ParsedZakatDistribution {
  mustahikId: string;
  date: LocalDate;
  moneyAmount: number;
  riceGrams: number;
  status: ZakatDistributionStatus;
}

export function detectPaymentForm(moneyAmount: number, riceGrams: number): SeasonalPaymentForm {
  if (moneyAmount > 0 && riceGrams > 0) return 'both';
  if (riceGrams > 0) return 'rice';
  return 'money';
}

export function emptyZakatDistributionForm(
  today: LocalDate,
  defaultMustahikId: string,
): ZakatDistributionFormState {
  return {
    editingId: null,
    mustahikId: defaultMustahikId,
    date: today,
    paymentForm: 'money',
    moneyText: '',
    riceKgText: '',
    status: 'distributed',
  };
}

export function zakatDistributionFormFromItem(
  item: ZakatDistributionDto,
): ZakatDistributionFormState {
  return {
    editingId: item.id,
    mustahikId: item.mustahikId,
    date: item.date,
    paymentForm: detectPaymentForm(item.moneyAmount, item.riceGrams),
    moneyText: item.moneyAmount > 0 ? formatRupiahInput(String(item.moneyAmount)) : '',
    riceKgText: item.riceGrams > 0 ? formatGramsInputFromInt(item.riceGrams) : '',
    status: item.status,
  };
}

export function validateZakatDistributionForm(
  form: ZakatDistributionFormState,
): ValidationResult<ParsedZakatDistribution> {
  const fieldErrors: Record<string, string> = {};
  const date = form.date.trim();

  if (form.editingId === null && form.mustahikId.trim() === '') {
    fieldErrors['mustahikId'] = t("Pilih mustahik penerima zakat terlebih dahulu.", "Select a recipient first.");
  }
  if (!isLocalDate(date)) {
    fieldErrors['date'] = t("Tanggal distribusi harus berformat YYYY-MM-DD yang valid.", "Use YYYY-MM-DD for distribution date.");
  }

  const { moneyAmount, riceGrams } = parsePaymentAmounts(
    form.paymentForm,
    form.moneyText,
    form.riceKgText,
    fieldErrors,
  );

  if (Object.keys(fieldErrors).length > 0) {
    return {
      ok: false,
      message: t("Periksa kembali isian distribusi zakat di bawah ini.", "Check distribution details."),
      fieldErrors,
    };
  }

  return {
    ok: true,
    value: {
      mustahikId: form.mustahikId.trim(),
      date,
      moneyAmount,
      riceGrams,
      status: form.status,
    },
  };
}

export function buildCreateZakatDistPayload(
  periodId: string,
  parsed: ParsedZakatDistribution,
): CreateZakatDistributionRequest {
  return {
    periodId,
    mustahikId: parsed.mustahikId,
    date: parsed.date,
    moneyAmount: parsed.moneyAmount,
    riceGrams: parsed.riceGrams,
    status: parsed.status,
  };
}

export function buildUpdateZakatDistPayload(
  original: ZakatDistributionDto,
  parsed: ParsedZakatDistribution,
): UpdateZakatDistributionRequest {
  const patch: UpdateZakatDistributionRequest = {};
  if (parsed.date !== original.date) patch.date = parsed.date;
  if (parsed.moneyAmount !== original.moneyAmount) patch.moneyAmount = parsed.moneyAmount;
  if (parsed.riceGrams !== original.riceGrams) patch.riceGrams = parsed.riceGrams;
  if (parsed.status !== original.status) patch.status = parsed.status;
  return patch;
}

// ---- Qurban Period Form ----

export interface QurbanPeriodFormState {
  title: string;
  year: string;
}

export function emptyQurbanPeriodForm(today: LocalDate): QurbanPeriodFormState {
  return {
    title: '',
    year: today.slice(0, 4),
  };
}

export function validateQurbanPeriodForm(
  form: QurbanPeriodFormState,
): ValidationResult<CreateQurbanPeriodRequest> {
  const fieldErrors: Record<string, string> = {};
  const title = form.title.trim();

  if (textLength(title) < 1 || textLength(title) > SEASONAL_TITLE_MAX) {
    fieldErrors['title'] = `Judul periode kurban wajib diisi 1 hingga ${String(SEASONAL_TITLE_MAX)} karakter.`;
  }

  const year = parseIntegerInput(
    form.year,
    'year',
    t("Tahun Masehi", "Gregorian year"),
    SEASONAL_YEAR_MIN,
    SEASONAL_YEAR_MAX,
    fieldErrors,
  );

  if (Object.keys(fieldErrors).length > 0 || year === null) {
    return {
      ok: false,
      message: t("Periksa kembali isian periode kurban di bawah ini.", "Check Qurban period."),
      fieldErrors,
    };
  }

  return {
    ok: true,
    value: { title, year },
  };
}

// ---- Qurban Animal Form ----

export interface QurbanAnimalFormState {
  editingId: string | null;
  code: string;
  species: QurbanSpecies;
  maxShares: string;
  pricePerShareText: string;
  notes: string;
}

export interface ParsedQurbanAnimal {
  code: string;
  species: QurbanSpecies;
  maxShares: number;
  pricePerShare: number;
  notes: string;
}

export function emptyQurbanAnimalForm(): QurbanAnimalFormState {
  return {
    editingId: null,
    code: '',
    species: 'cow',
    maxShares: String(defaultMaxSharesForSpecies('cow')),
    pricePerShareText: '',
    notes: '',
  };
}

export function qurbanAnimalFormFromItem(item: QurbanAnimalDto): QurbanAnimalFormState {
  return {
    editingId: item.id,
    code: item.code,
    species: item.species,
    maxShares: String(item.maxShares),
    pricePerShareText:
      item.pricePerShare > 0 ? formatRupiahInput(String(item.pricePerShare)) : '0',
    notes: item.notes,
  };
}

export function validateQurbanAnimalForm(
  form: QurbanAnimalFormState,
): ValidationResult<ParsedQurbanAnimal> {
  const fieldErrors: Record<string, string> = {};
  const code = form.code.trim();
  const notes = form.notes.trim();

  if (textLength(code) < 1 || textLength(code) > SEASONAL_CODE_MAX) {
    fieldErrors['code'] = `Kode hewan wajib diisi 1 hingga ${String(SEASONAL_CODE_MAX)} karakter.`;
  }

  let maxShares: number | null;
  if (form.species === 'cow') {
    maxShares = parseIntegerInput(
      form.maxShares,
      'maxShares',
      t("Kuota peserta sapi", "Cattle shares"),
      1,
      7,
      fieldErrors,
    );
  } else {
    const trimmedShares = form.maxShares.trim();
    if (trimmedShares !== '1') {
      fieldErrors['maxShares'] = t("Kuota peserta kambing atau domba wajib 1.", "One share per goat or sheep.");
      maxShares = null;
    } else {
      maxShares = 1;
    }
  }

  let pricePerShare = 0;
  const trimmedPrice = form.pricePerShareText.trim();
  if (trimmedPrice !== '') {
    const parsedPrice = parseRupiah(trimmedPrice);
    if (!parsedPrice.ok) {
      fieldErrors['pricePerShareText'] = parsedPrice.error.message;
    } else {
      pricePerShare = parsedPrice.value;
    }
  }

  if (textLength(notes) > SEASONAL_NOTES_MAX) {
    fieldErrors['notes'] = `Catatan hewan maksimal ${String(SEASONAL_NOTES_MAX)} karakter.`;
  }

  if (Object.keys(fieldErrors).length > 0 || maxShares === null) {
    return {
      ok: false,
      message: t("Periksa kembali isian hewan kurban di bawah ini.", "Check animal details."),
      fieldErrors,
    };
  }

  return {
    ok: true,
    value: {
      code,
      species: form.species,
      maxShares,
      pricePerShare,
      notes,
    },
  };
}

export function buildCreateQurbanAnimalPayload(
  periodId: string,
  parsed: ParsedQurbanAnimal,
): CreateQurbanAnimalRequest {
  return {
    periodId,
    code: parsed.code,
    species: parsed.species,
    maxShares: parsed.maxShares,
    pricePerShare: parsed.pricePerShare,
    ...(parsed.notes !== '' ? { notes: parsed.notes } : {}),
  };
}

export function buildUpdateQurbanAnimalPayload(
  original: QurbanAnimalDto,
  parsed: ParsedQurbanAnimal,
): UpdateQurbanAnimalRequest {
  const patch: UpdateQurbanAnimalRequest = {};
  if (parsed.code !== original.code) patch.code = parsed.code;
  if (parsed.maxShares !== original.maxShares) patch.maxShares = parsed.maxShares;
  if (parsed.pricePerShare !== original.pricePerShare) patch.pricePerShare = parsed.pricePerShare;
  if (parsed.notes !== original.notes) patch.notes = parsed.notes;
  return patch;
}

// ---- Qurban Participant Form ----

export interface QurbanParticipantFormState {
  editingId: string | null;
  animalId: string;
  participantName: string;
  onBehalfOf: string;
  paidAmountText: string;
  paymentStatus: QurbanPaymentStatus;
}

export interface ParsedQurbanParticipant {
  animalId: string;
  participantName: string;
  onBehalfOf: string;
  paidAmount: number;
  paymentStatus: QurbanPaymentStatus;
}

export function emptyQurbanParticipantForm(animalId: string): QurbanParticipantFormState {
  return {
    editingId: null,
    animalId,
    participantName: '',
    onBehalfOf: '',
    paidAmountText: '0',
    paymentStatus: 'unpaid',
  };
}

const API_FIELD_REMAP: Record<string, string> = {
  moneyAmount: 'moneyText',
  riceGrams: 'riceKgText',
  fitrahMoneyPerPerson: 'fitrahMoneyText',
  fitrahRiceGramsPerPerson: 'fitrahRiceKgText',
  pricePerShare: 'pricePerShareText',
  paidAmount: 'paidAmountText',
};

/** Maps Worker seasonal `fieldErrors` keys to local form input field keys. */
export function mapSeasonalFieldErrors(
  raw: Record<string, string> | undefined,
): Record<string, string> {
  if (raw === undefined) return {};
  const mapped: Record<string, string> = {};
  for (const [key, msg] of Object.entries(raw)) {
    const target = API_FIELD_REMAP[key] ?? key;
    mapped[target] ??= msg;
  }
  return mapped;
}

export function qurbanParticipantFormFromItem(
  item: QurbanParticipantDto,
): QurbanParticipantFormState {
  return {
    editingId: item.id,
    animalId: item.animalId,
    participantName: item.participantName,
    onBehalfOf: item.onBehalfOf,
    paidAmountText: item.paidAmount > 0 ? formatRupiahInput(String(item.paidAmount)) : '0',
    paymentStatus: item.paymentStatus,
  };
}

export function validateQurbanParticipantForm(
  form: QurbanParticipantFormState,
): ValidationResult<ParsedQurbanParticipant> {
  const fieldErrors: Record<string, string> = {};
  const participantName = form.participantName.trim();
  const onBehalfOf = form.onBehalfOf.trim();

  if (form.editingId === null && form.animalId.trim() === '') {
    fieldErrors['animalId'] = t("Pilih hewan kurban terlebih dahulu.", "Select an animal.");
  }
  if (
    textLength(participantName) < 1 ||
    textLength(participantName) > SEASONAL_PERSON_NAME_MAX
  ) {
    fieldErrors['participantName'] =
      `Nama peserta kurban wajib diisi 1 hingga ${String(SEASONAL_PERSON_NAME_MAX)} karakter.`;
  }
  if (textLength(onBehalfOf) > SEASONAL_PERSON_NAME_MAX) {
    fieldErrors['onBehalfOf'] =
      `Atas nama maksimal ${String(SEASONAL_PERSON_NAME_MAX)} karakter.`;
  }

  let paidAmount = 0;
  const trimmedPaid = form.paidAmountText.trim();
  if (trimmedPaid !== '') {
    const parsedPaid = parseRupiah(trimmedPaid);
    if (!parsedPaid.ok) {
      fieldErrors['paidAmountText'] = parsedPaid.error.message;
    } else {
      paidAmount = parsedPaid.value;
    }
  }

  if (Object.keys(fieldErrors).length > 0) {
    return {
      ok: false,
      message: t("Periksa kembali isian peserta kurban di bawah ini.", "Check participant details."),
      fieldErrors,
    };
  }

  return {
    ok: true,
    value: {
      animalId: form.animalId.trim(),
      participantName,
      onBehalfOf,
      paidAmount,
      paymentStatus: form.paymentStatus,
    },
  };
}

export function buildCreateQurbanParticipantPayload(
  parsed: ParsedQurbanParticipant,
): CreateQurbanParticipantRequest {
  return {
    animalId: parsed.animalId,
    participantName: parsed.participantName,
    ...(parsed.onBehalfOf !== '' ? { onBehalfOf: parsed.onBehalfOf } : {}),
    paidAmount: parsed.paidAmount,
    paymentStatus: parsed.paymentStatus,
  };
}

export function buildUpdateQurbanParticipantPayload(
  original: QurbanParticipantDto,
  parsed: ParsedQurbanParticipant,
): UpdateQurbanParticipantRequest {
  const patch: UpdateQurbanParticipantRequest = {};
  if (parsed.participantName !== original.participantName) {
    patch.participantName = parsed.participantName;
  }
  if (parsed.onBehalfOf !== original.onBehalfOf) {
    patch.onBehalfOf = parsed.onBehalfOf;
  }
  if (parsed.paidAmount !== original.paidAmount) {
    patch.paidAmount = parsed.paidAmount;
  }
  if (parsed.paymentStatus !== original.paymentStatus) {
    patch.paymentStatus = parsed.paymentStatus;
  }
  return patch;
}

// ---- Qurban Distribution Form ----

export interface QurbanDistributionFormState {
  recipientGroup: string;
  packetCount: string;
  distributedAt: string;
  note: string;
}

export function emptyQurbanDistributionForm(today: LocalDate): QurbanDistributionFormState {
  return {
    recipientGroup: '',
    packetCount: '',
    distributedAt: today,
    note: '',
  };
}

export function validateQurbanDistributionForm(
  form: QurbanDistributionFormState,
  periodId: string,
): ValidationResult<CreateQurbanDistributionRequest> {
  const fieldErrors: Record<string, string> = {};
  const recipientGroup = form.recipientGroup.trim();
  const distributedAt = form.distributedAt.trim();
  const note = form.note.trim();

  if (
    textLength(recipientGroup) < 1 ||
    textLength(recipientGroup) > SEASONAL_PERSON_NAME_MAX
  ) {
    fieldErrors['recipientGroup'] =
      `Kelompok penerima wajib diisi 1 hingga ${String(SEASONAL_PERSON_NAME_MAX)} karakter.`;
  }

  const packetCount = parseIntegerInput(
    form.packetCount,
    'packetCount',
    t("Jumlah kantong daging", "Meat bags"),
    1,
    SEASONAL_MAX_PACKET_COUNT,
    fieldErrors,
  );

  if (!isLocalDate(distributedAt)) {
    fieldErrors['distributedAt'] = t("Tanggal distribusi harus berformat YYYY-MM-DD yang valid.", "Use YYYY-MM-DD for distribution date.");
  }

  if (textLength(note) > SEASONAL_NOTES_MAX) {
    fieldErrors['note'] = `Catatan distribusi maksimal ${String(SEASONAL_NOTES_MAX)} karakter.`;
  }

  if (Object.keys(fieldErrors).length > 0 || packetCount === null) {
    return {
      ok: false,
      message: t("Periksa kembali isian distribusi daging kurban di bawah ini.", "Check distribution details."),
      fieldErrors,
    };
  }

  return {
    ok: true,
    value: {
      periodId,
      recipientGroup,
      packetCount,
      distributedAt,
      ...(note !== '' ? { note } : {}),
    },
  };
}
