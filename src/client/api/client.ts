import { english } from '../ui/i18n';
import { bookCurrency } from '../ui/book-money';
import type { BankPresetId } from '../../domain/bank-presets';
import type { EntryKind, Id, LocalDate, Posting, Summary, TimeZone } from '../../domain/model';
import type { FridayWeekMode } from '../../domain/report-modes';
import type {
  AccountDto,
  AnnouncementDto,
  ApiError,
  ApiResult,
  CategoryDto,
  EntryDto,
  ErrorCode,
  FridayScheduleDto,
  FundDto,
  ImportResultDto,
  InventoryCondition,
  InventoryItemDto,
  InventoryListResponseDto,
  InventoryLogDto,
  InventorySource,
  InviteDto,
  InvitePreviewDto,
  MasjidDto,
  MasjidExportDto,
  MasjidMembershipSummaryDto,
  MeDto,
  MemberDto,
  MembershipStatus,
  PublicSummaryDto,
  PublicTvDto,
  QurbanAnimalDto,
  QurbanAnimalStatus,
  QurbanDistributionDto,
  QurbanParticipantDto,
  QurbanPaymentStatus,
  QurbanPeriodDto,
  QurbanSpecies,
  QurbanSummaryDto,
  RegularStudyDto,
  ReportMode,
  ReportResponseDto,
  SeasonalPeriodStatus,
  TargetDto,
  TargetStatus,
  TvSettingsDto,
  TvTheme,
  ZakatAsnaf,
  ZakatDistributionDto,
  ZakatDistributionStatus,
  ZakatKind,
  ZakatMustahikDto,
  ZakatPeriodDto,
  ZakatReceiptDto,
  ZakatSummaryDto,
} from '../../shared/contracts';
import type { Role } from '../../shared/rbac';

export interface HealthDto {
  status: string;
}

export interface RegisterRequest {
  name: string;
  email: string;
  password: string;
}

export interface LoginRequest {
  email: string;
  password: string;
}

export interface LogoutResponseDto {
  loggedOut: boolean;
}

export interface CreateMasjidRequest {
  currency?: import('../../domain/money').Currency;
  name: string;
  slug: string;
  city?: string;
  address?: string;
  timeZone?: TimeZone;
  fridayWeekMode?: FridayWeekMode;
  startDate: LocalDate;
  logoDataUrl?: string | null;
  qrisDataUrl?: string | null;
  qrisLabel?: string;
}

export interface UpdateMasjidRequest {
  name?: string;
  slug?: string;
  city?: string;
  address?: string;
  timeZone?: TimeZone;
  fridayWeekMode?: FridayWeekMode;
  logoDataUrl?: string | null;
  qrisDataUrl?: string | null;
  qrisLabel?: string;
  publicEnabled?: boolean;
  publicShowCash?: boolean;
  publicShowTargets?: boolean;
  publicShowSchedules?: boolean;
  publicShowSeasonal?: boolean;
}

export interface UpdateMemberRequest {
  role?: Role;
  status?: MembershipStatus;
}

export interface CreateInviteRequest {
  role: Role;
  expiresInDays?: number;
}

export interface CreatedInviteDto extends InviteDto {
  token: string;
  invitePath: string;
}

export interface LedgerBalancesDto {
  total: number;
  byFund: Record<string, number>;
  byAccount: Record<string, number>;
}

export interface LedgerResponseDto {
  masjid: MasjidDto;
  role: Role;
  revision: number;
  summary: Summary;
  balances: LedgerBalancesDto;
  funds: FundDto[];
  accounts: AccountDto[];
  categories: CategoryDto[];
  entries: EntryDto[];
  totalEntries: number;
  hasMore: boolean;
}

export interface LedgerQuery {
  q?: string;
  fundId?: Id;
  accountId?: Id;
  categoryId?: Id;
  kind?: EntryKind;
  from?: LocalDate;
  to?: LocalDate;
  limit?: number;
  offset?: number;
}

export interface CreateOpeningRequest {
  kind: 'opening';
  commandId: Id;
  expectedRevision: number;
  fundId: Id;
  accountId: Id;
  amount: number;
  date?: LocalDate;
  id?: Id;
  createdAt?: string;
}

export interface CreateCashEntryRequest {
  kind: 'income' | 'expense';
  commandId: Id;
  expectedRevision: number;
  date: LocalDate;
  categoryId: Id;
  publicNote?: string;
  privateNote?: string;
  donorName?: string;
  postings: [Posting];
  id?: Id;
  createdAt?: string;
}

export interface CreateTransferRequest {
  kind: 'transfer';
  commandId: Id;
  expectedRevision: number;
  date: LocalDate;
  reason: string;
  publicNote?: string;
  privateNote?: string;
  donorName?: string;
  confirmRestrictedTransfer?: boolean;
  postings: [Posting, Posting];
  id?: Id;
  createdAt?: string;
}

export type CreateEntryRequest =
  | CreateOpeningRequest
  | CreateCashEntryRequest
  | CreateTransferRequest;

export interface EntryMutationResultDto {
  entry: EntryDto;
  revision: number;
}

export interface CorrectReplacementRequest {
  id?: Id;
  commandId?: Id;
  createdAt?: string;
  kind: 'income' | 'expense' | 'transfer';
  date: LocalDate;
  categoryId?: Id | null;
  publicNote?: string;
  privateNote?: string;
  donorName?: string;
  reason?: string;
  postings: Posting[];
}

export interface CorrectEntryRequest {
  commandId: Id;
  expectedRevision: number;
  reason: string;
  reversalId?: Id;
  at?: string;
  confirmRestrictedTransfer?: boolean;
  replacement: CorrectReplacementRequest;
}

export interface CorrectEntryResultDto {
  reversal: EntryDto;
  replacement: EntryDto;
  revision: number;
}

export interface AdjustOpeningRequest {
  id?: Id;
  commandId: Id;
  expectedRevision: number;
  correctOpeningAmount: number;
  reason: string;
  at?: string;
}

export type MasterType = 'funds' | 'accounts' | 'categories';

export type CreateMasterRequest =
  | {
      type: 'funds';
      name: string;
      commandId: Id;
      expectedRevision: number;
      id?: Id;
      at?: string;
      isRestricted?: boolean;
      sortOrder?: number;
    }
  | {
      type: 'accounts';
      name: string;
      commandId: Id;
      expectedRevision: number;
      id?: Id;
      at?: string;
      sortOrder?: number;
    }
  | {
      type: 'categories';
      name: string;
      kind: 'income' | 'expense';
      commandId: Id;
      expectedRevision: number;
      id?: Id;
      at?: string;
      icon?: string;
      color?: string;
      sortOrder?: number;
    };

export interface UpdateMasterRequest {
  commandId: Id;
  expectedRevision: number;
  at?: string;
  name?: string;
  archived?: boolean;
  sortOrder?: number;
  isRestricted?: boolean;
  icon?: string;
  color?: string;
}

export interface MasterMutationResultDto {
  type: MasterType;
  item: FundDto | AccountDto | CategoryDto;
  revision: number;
}

export interface ReportQuery {
  mode?: ReportMode;
  from?: LocalDate;
  to?: LocalDate;
  year?: number;
  month?: number;
  fundId?: Id;
  accountId?: Id;
}

export interface CreateTargetRequest {
  title: string;
  description?: string;
  targetAmount: number;
  startDate: LocalDate;
  endDate?: LocalDate | null;
  fundId?: Id | null;
  categoryId?: Id | null;
  isPublic?: boolean;
  status?: TargetStatus;
}

export interface UpdateTargetRequest {
  title?: string;
  description?: string;
  targetAmount?: number;
  startDate?: LocalDate;
  endDate?: LocalDate | null;
  fundId?: Id | null;
  categoryId?: Id | null;
  isPublic?: boolean;
  status?: TargetStatus;
}

export interface CsvImportMapping {
  delimiter?: ';' | ',';
  date?: string;
  kind?: string;
  amount?: string;
  debit?: string;
  credit?: string;
  fund?: string;
  account?: string;
  category?: string;
  publicNote?: string;
}

export interface CsvImportMasters {
  funds?: Record<string, string>;
  accounts?: Record<string, string>;
  categories?: Record<string, string>;
}

export interface CsvImportRequestBase {
  csvText: string;
  expectedRevision?: number;
  commandId?: Id;
  fundId?: Id;
  accountId?: Id;
  defaultIncomeCategoryId?: Id;
  defaultExpenseCategoryId?: Id;
  mapping?: CsvImportMapping;
  masters?: CsvImportMasters;
}

export interface CsvImportPreviewDto extends ImportResultDto {
  preset: BankPresetId | null;
  delimiter: ';' | ',';
  sourceSha256: string;
}

export type ImportV1JsonRequest =
  | { backupText: string; commandId?: Id; expectedRevision?: number }
  | { backup: unknown; commandId?: Id; expectedRevision?: number };

export interface DeletedEntityDto {
  deletedId: Id;
}

export interface FridayScheduleQuery {
  from?: LocalDate;
  to?: LocalDate;
}

export interface UpsertFridayScheduleRequest {
  fridayDate: LocalDate;
  khatib: string;
  imam?: string;
  muazin?: string;
  bilal?: string;
  topic?: string;
  notes?: string;
}

export interface CreateStudyRequest {
  title: string;
  dayOfWeek: number;
  startTime: string;
  speaker: string;
  location?: string;
  isActive?: boolean;
  notes?: string;
}

export interface UpdateStudyRequest {
  title?: string;
  dayOfWeek?: number;
  startTime?: string;
  speaker?: string;
  location?: string;
  isActive?: boolean;
  notes?: string;
}

export interface CreateAnnouncementRequest {
  title: string;
  body: string;
  startsAt: LocalDate;
  endsAt?: LocalDate | null;
  showOnPublic?: boolean;
  showOnTv?: boolean;
}

export interface UpdateAnnouncementRequest {
  title?: string;
  body?: string;
  startsAt?: LocalDate;
  endsAt?: LocalDate | null;
  showOnPublic?: boolean;
  showOnTv?: boolean;
}

export interface InventoryQuery {
  q?: string;
  condition?: InventoryCondition;
  source?: InventorySource;
  location?: string;
}

export interface CreateInventoryItemRequest {
  code: string;
  name: string;
  category?: string;
  quantity: number;
  unit?: string;
  location?: string;
  condition?: InventoryCondition;
  acquiredYear?: number | null;
  source?: InventorySource;
  notes?: string;
  logNote?: string;
}

export interface UpdateInventoryItemRequest {
  code?: string;
  name?: string;
  category?: string;
  quantity?: number;
  unit?: string;
  location?: string;
  condition?: InventoryCondition;
  acquiredYear?: number | null;
  source?: InventorySource;
  notes?: string;
  logNote?: string;
}

export interface InventoryMutationResultDto {
  item: InventoryItemDto;
  log: InventoryLogDto;
}

// Wave 3: Zakat, Kurban & TV Settings DTOs / Requests

export type ZakatPeriodWithSummaryDto = ZakatPeriodDto & {
  summary: ZakatSummaryDto;
};

export interface CreateZakatPeriodRequest {
  title: string;
  year: number;
  fitrahMoneyPerPerson: number;
  fitrahRiceGramsPerPerson?: number;
}

export interface UpdateZakatPeriodRequest {
  title?: string;
  year?: number;
  fitrahMoneyPerPerson?: number;
  fitrahRiceGramsPerPerson?: number;
  status?: SeasonalPeriodStatus;
}

export interface SeasonalPeriodQuery {
  periodId?: Id;
}

export interface ZakatReceiptsResponseDto {
  receipts: ZakatReceiptDto[];
  summary: ZakatSummaryDto;
}

export interface CreateZakatReceiptRequest {
  periodId: Id;
  commandId: Id;
  date: LocalDate;
  kind: ZakatKind;
  muzakiName: string;
  soulCount?: number;
  moneyAmount?: number;
  riceGrams?: number;
  note?: string;
}

export interface ZakatMustahiksQuery {
  periodId?: Id;
  asnaf?: ZakatAsnaf;
}

export interface CreateZakatMustahikRequest {
  periodId: Id;
  name: string;
  asnaf: ZakatAsnaf;
  area?: string;
  priorityNote?: string;
}

export interface UpdateZakatMustahikRequest {
  name?: string;
  asnaf?: ZakatAsnaf;
  area?: string;
  priorityNote?: string;
}

export interface CreateZakatDistributionRequest {
  periodId: Id;
  mustahikId: Id;
  date: LocalDate;
  moneyAmount?: number;
  riceGrams?: number;
  status?: ZakatDistributionStatus;
  confirmOverDistribution?: boolean;
}

export interface UpdateZakatDistributionRequest {
  date?: LocalDate;
  moneyAmount?: number;
  riceGrams?: number;
  status?: ZakatDistributionStatus;
  confirmOverDistribution?: boolean;
}

export type QurbanPeriodWithSummaryDto = QurbanPeriodDto & {
  summary: QurbanSummaryDto;
};

export type QurbanAnimalWithParticipantsDto = QurbanAnimalDto & {
  participantCount: number;
  participants: QurbanParticipantDto[];
};

export interface CreateQurbanPeriodRequest {
  title: string;
  year: number;
}

export interface UpdateQurbanPeriodRequest {
  title?: string;
  year?: number;
  status?: SeasonalPeriodStatus;
}

export interface CreateQurbanAnimalRequest {
  periodId: Id;
  code: string;
  species: QurbanSpecies;
  maxShares?: number;
  pricePerShare?: number;
  notes?: string;
}

export interface UpdateQurbanAnimalRequest {
  code?: string;
  maxShares?: number;
  pricePerShare?: number;
  status?: QurbanAnimalStatus;
  notes?: string;
}

export interface CreateQurbanParticipantRequest {
  animalId: Id;
  participantName: string;
  onBehalfOf?: string;
  paidAmount?: number;
  paymentStatus?: QurbanPaymentStatus;
}

export interface UpdateQurbanParticipantRequest {
  participantName?: string;
  onBehalfOf?: string;
  paidAmount?: number;
  paymentStatus?: QurbanPaymentStatus;
}

export interface CreateQurbanDistributionRequest {
  periodId: Id;
  recipientGroup: string;
  packetCount: number;
  distributedAt?: string;
  note?: string;
}

export interface TvSettingsInput {
  latitude: number;
  longitude: number;
  calcMethod: 'kemenag';
  offsetSubuh: number;
  offsetDzuhur: number;
  offsetAshar: number;
  offsetMaghrib: number;
  offsetIsya: number;
  slideSeconds: number;
  showCash: boolean;
  showSchedules: boolean;
  showTargets: boolean;
  showAnnouncements: boolean;
  showQris: boolean;
  theme: TvTheme;
}

const KNOWN_ERROR_CODES = new Set<string>([
  'VALIDATION_ERROR',
  'STALE_REVISION',
  'DUPLICATE_COMMAND',
  'STORAGE_FAILED',
  'LIMIT_EXCEEDED',
  'INVALID_BACKUP',
  'UNSUPPORTED_VERSION',
  'INVALID_REFERENCE',
  'ALREADY_REVERSED',
  'CSV_INVALID',
  'RESTORE_CANCELLED',
  'SNAPSHOT_NOT_FOUND',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'NOT_FOUND',
  'CONFLICT',
  'RATE_LIMITED',
  'EMAIL_EXISTS',
  'INVALID_CREDENTIALS',
  'SLUG_TAKEN',
  'INVITE_NOT_FOUND',
  'INVITE_USED',
  'INVITE_EXPIRED',
  'INVITE_REVOKED',
  'LAST_ADMIN_REQUIRED',
  'RESTRICTED_FUND_CONFIRM_REQUIRED',
  'DUPLICATE_IMPORT',
  'PAYLOAD_TOO_LARGE',
  'MASJID_NOT_EMPTY',
  'INVALID_IMAGE',
  'ANIMAL_FULL',
  'OVER_DISTRIBUTION_CONFIRM_REQUIRED',
  'PERIOD_CLOSED',
  'NETWORK_ERROR',
  'INTERNAL_ERROR',
]);

const MUTATION_NETWORK_MESSAGE = english ? "Not saved. Check your connection and retry using the form." :
  'Belum tersimpan ke server. Catatanmu masih di formulir - periksa sinyal lalu coba lagi.';
const READ_NETWORK_MESSAGE = english ? "Cannot reach the server. Check your connection and retry." :
  'Belum dapat terhubung ke server. Periksa sinyal lalu coba lagi.';
const SERVER_ERROR_MESSAGE = english ? "Server error. Please try again." :
  'Terjadi kesalahan pada server. Silakan coba lagi.';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toErrorCode(raw: unknown, status: number): ErrorCode {
  if (typeof raw === 'string' && KNOWN_ERROR_CODES.has(raw)) {
    return raw as ErrorCode;
  }
  if (status === 401) return 'UNAUTHORIZED';
  if (status === 403) return 'FORBIDDEN';
  if (status === 404) return 'NOT_FOUND';
  if (status === 409) return 'CONFLICT';
  if (status === 413) return 'PAYLOAD_TOO_LARGE';
  if (status === 429) return 'RATE_LIMITED';
  return 'INTERNAL_ERROR';
}

function parseFieldErrors(raw: unknown): Record<string, string> | undefined {
  if (!isRecord(raw)) return undefined;
  const out: Record<string, string> = {};
  for (const [key, val] of Object.entries(raw)) {
    if (typeof val === 'string') {
      out[key] = val;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function parseApiError(raw: unknown, status: number): ApiError {
  if (!isRecord(raw)) {
    return { code: toErrorCode(undefined, status), message: SERVER_ERROR_MESSAGE };
  }
  const code = toErrorCode(raw['code'], status);
  const message =
    typeof raw['message'] === 'string' && raw['message'].trim().length > 0
      ? raw['message']
      : SERVER_ERROR_MESSAGE;
  const fieldErrors = parseFieldErrors(raw['fieldErrors']);
  const currentRevision =
    typeof raw['currentRevision'] === 'number' && Number.isSafeInteger(raw['currentRevision'])
      ? raw['currentRevision']
      : undefined;

  const translated: Record<ErrorCode, string> = {
    VALIDATION_ERROR: 'Check your entries and try again.',
    DUPLICATE_COMMAND: 'This request was already processed. Reload before retrying.',
    STORAGE_FAILED: 'Could not save your changes. Please retry.',
    LIMIT_EXCEEDED: status === 409
      ? 'You reached the limit of 5 mosques. This includes mosques you created and those where you are an active admin.'
      : 'This operation exceeds the permitted limit.',
    INVALID_BACKUP: 'Choose a valid backup for this ledger.',
    UNSUPPORTED_VERSION: 'Unsupported data version. Update the app.',
    INVALID_REFERENCE: 'A referenced record is missing. Reload your ledger.',
    ALREADY_REVERSED: 'This transaction has already been reversed.',
    CSV_INVALID: 'Check CSV columns, dates and amounts.',
    RESTORE_CANCELLED: 'Restore cancelled.',
    SNAPSHOT_NOT_FOUND: 'Snapshot not found.',
    NOT_FOUND: 'This item could not be found.',
    CONFLICT: 'This record has changed. Reload and try again.',
    RATE_LIMITED: message.startsWith('Batas 15 akun ')
      ? 'This network has reached the limit of 15 accounts per hour. Try again later or use mobile data.'
      : 'Too many attempts. Wait before retrying.',
    INVITE_NOT_FOUND: 'Invitation not found.',
    INVITE_USED: 'This invitation was already used.',
    INVITE_EXPIRED: 'This invitation expired. Ask for a new link.',
    INVITE_REVOKED: 'This invitation was revoked.',
    LAST_ADMIN_REQUIRED: 'Keep at least one active administrator.',
    RESTRICTED_FUND_CONFIRM_REQUIRED: 'Confirm this restricted fund transfer.',
    DUPLICATE_IMPORT: 'This file was already imported.',
    PAYLOAD_TOO_LARGE: 'Choose a smaller file.',
    MASJID_NOT_EMPTY: 'This import requires an empty ledger.',
    INVALID_IMAGE: 'Choose a supported image.',
    ANIMAL_FULL: 'All shares for this animal are taken.',
    OVER_DISTRIBUTION_CONFIRM_REQUIRED: 'Distribution exceeds available receipts. Check the totals before confirming.',
    PERIOD_CLOSED: 'Reopen this period before editing.',
    NETWORK_ERROR: READ_NETWORK_MESSAGE,
    INTERNAL_ERROR: SERVER_ERROR_MESSAGE,
    INVALID_CREDENTIALS: 'Check your email and password.',
    EMAIL_EXISTS: 'This email is already registered.',
    SLUG_TAKEN: 'This public link is already taken.',
    UNAUTHORIZED: 'Sign in to continue.',
    FORBIDDEN: 'You do not have permission for this action.',
    STALE_REVISION: 'The ledger changed. Reload it before saving.',
  };
  const error: ApiError = { code, message: english ? translated[code] : message };
  if (fieldErrors !== undefined) {
    error.fieldErrors = english
      ? Object.fromEntries(Object.keys(fieldErrors).map(key => [key, 'Check this field.']))
      : fieldErrors;
  }
  if (currentRevision !== undefined) {
    error.currentRevision = currentRevision;
  }
  return error;
}

function buildQuery(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) continue;
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (trimmed.length === 0) continue;
      search.set(key, trimmed);
    } else if (Number.isFinite(value)) {
      search.set(key, String(value));
    }
  }
  const qs = search.toString();
  return qs.length > 0 ? `?${qs}` : '';
}

function encodeSegment(segment: string): string {
  return encodeURIComponent(segment);
}

export function createApiClient(fetchImpl: typeof fetch = (...args) => globalThis.fetch(...args)) {
  async function request<T>(
    path: string,
    options?: {
      method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
      body?: unknown;
    },
  ): Promise<ApiResult<T>> {
    const method = options?.method ?? 'GET';
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'X-Money-Version': '2',
    };
    if (method !== 'GET' && path.startsWith('/api/masjids')) {
      headers['X-Currency'] = path === '/api/masjids'
        ? (options?.body as CreateMasjidRequest).currency ?? 'IDR' : bookCurrency();
    }
    const init: RequestInit = {
      method,
      credentials: 'same-origin',
      headers,
    };

    if (options?.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(options.body);
    }

    let response: Response;
    try {
      response = await fetchImpl(path, init);
    } catch {
      return {
        ok: false,
        error: {
          code: 'NETWORK_ERROR',
          message: method === 'GET' ? READ_NETWORK_MESSAGE : MUTATION_NETWORK_MESSAGE,
        },
      };
    }

    let parsed: unknown;
    try {
      parsed = await response.json();
    } catch {
      return {
        ok: false,
        error: {
          code: toErrorCode(undefined, response.status),
          message: SERVER_ERROR_MESSAGE,
        },
      };
    }

    if (!isRecord(parsed)) {
      return {
        ok: false,
        error: {
          code: toErrorCode(undefined, response.status),
          message: SERVER_ERROR_MESSAGE,
        },
      };
    }

    if (parsed['ok'] === true && Object.hasOwn(parsed, 'data')) {
      if (path.startsWith('/api/public/')) {
        const identity = response.headers.get('X-Snapshot-Id');
        const data = parsed['data'];
        if (identity && isRecord(data) && isRecord(data['masjid'])) {
          data['masjid']['snapshotId'] = identity;
        }
      }
      return { ok: true, data: parsed['data'] as T };
    }

    if (parsed['ok'] === false && Object.hasOwn(parsed, 'error')) {
      return { ok: false, error: parseApiError(parsed['error'], response.status) };
    }

    return {
      ok: false,
      error: {
        code: toErrorCode(undefined, response.status),
        message: SERVER_ERROR_MESSAGE,
      },
    };
  }

  return {
    getHealth: () => request<HealthDto>('/api/health'),

    // Auth
    register: (input: RegisterRequest) =>
      request<MeDto>('/api/auth/register', { method: 'POST', body: input }),
    login: (input: LoginRequest) =>
      request<MeDto>('/api/auth/login', { method: 'POST', body: input }),
    logout: () => request<LogoutResponseDto>('/api/auth/logout', { method: 'POST', body: {} }),
    getMe: () => request<MeDto>('/api/auth/me'),

    // Masjids, Members & Invites
    listMasjids: () => request<MasjidMembershipSummaryDto[]>('/api/masjids'),
    createMasjid: (input: CreateMasjidRequest) =>
      request<MasjidDto>('/api/masjids', { method: 'POST', body: input }),
    getMasjid: (masjidId: Id) => request<MasjidDto>(`/api/masjids/${encodeSegment(masjidId)}`),
    updateMasjid: (masjidId: Id, patch: UpdateMasjidRequest) =>
      request<MasjidDto>(`/api/masjids/${encodeSegment(masjidId)}`, {
        method: 'PATCH',
        body: patch,
      }),
    listMembers: (masjidId: Id) =>
      request<MemberDto[]>(`/api/masjids/${encodeSegment(masjidId)}/members`),
    updateMember: (masjidId: Id, memberId: Id, patch: UpdateMemberRequest) =>
      request<MemberDto>(
        `/api/masjids/${encodeSegment(masjidId)}/members/${encodeSegment(memberId)}`,
        { method: 'PATCH', body: patch },
      ),
    revokeMember: (masjidId: Id, memberId: Id) =>
      request<MemberDto>(
        `/api/masjids/${encodeSegment(masjidId)}/members/${encodeSegment(memberId)}`,
        { method: 'DELETE' },
      ),
    listInvites: (masjidId: Id) =>
      request<InviteDto[]>(`/api/masjids/${encodeSegment(masjidId)}/invites`),
    createInvite: (masjidId: Id, input: CreateInviteRequest) =>
      request<CreatedInviteDto>(`/api/masjids/${encodeSegment(masjidId)}/invites`, {
        method: 'POST',
        body: input,
      }),
    revokeInvite: (masjidId: Id, inviteId: Id) =>
      request<InviteDto>(
        `/api/masjids/${encodeSegment(masjidId)}/invites/${encodeSegment(inviteId)}`,
        { method: 'DELETE' },
      ),
    getInvitePreview: (token: string) =>
      request<InvitePreviewDto>(`/api/invites/${encodeSegment(token)}`),
    acceptInvite: (token: string) =>
      request<MasjidMembershipSummaryDto>(`/api/invites/${encodeSegment(token)}/accept`, {
        method: 'POST',
        body: {},
      }),

    // Ledger & Masters
    getLedger: (masjidId: Id, query?: LedgerQuery) => {
      const qs =
        query === undefined
          ? ''
          : buildQuery({
              q: query.q,
              fundId: query.fundId,
              accountId: query.accountId,
              categoryId: query.categoryId,
              kind: query.kind,
              from: query.from,
              to: query.to,
              limit: query.limit,
              offset: query.offset,
            });
      return request<LedgerResponseDto>(`/api/masjids/${encodeSegment(masjidId)}/ledger${qs}`);
    },
    createEntry: (masjidId: Id, input: CreateEntryRequest) =>
      request<EntryMutationResultDto>(`/api/masjids/${encodeSegment(masjidId)}/entries`, {
        method: 'POST',
        body: input,
      }),
    correctEntry: (masjidId: Id, entryId: Id, input: CorrectEntryRequest) =>
      request<CorrectEntryResultDto>(
        `/api/masjids/${encodeSegment(masjidId)}/entries/${encodeSegment(entryId)}/correct`,
        { method: 'POST', body: input },
      ),
    adjustOpening: (masjidId: Id, openingId: Id, input: AdjustOpeningRequest) =>
      request<EntryMutationResultDto>(
        `/api/masjids/${encodeSegment(masjidId)}/openings/${encodeSegment(openingId)}/adjust`,
        { method: 'POST', body: input },
      ),
    createMaster: (masjidId: Id, input: CreateMasterRequest) =>
      request<MasterMutationResultDto>(`/api/masjids/${encodeSegment(masjidId)}/masters`, {
        method: 'POST',
        body: input,
      }),
    updateMaster: (
      masjidId: Id,
      type: MasterType,
      itemId: Id,
      input: UpdateMasterRequest,
    ) =>
      request<MasterMutationResultDto>(
        `/api/masjids/${encodeSegment(masjidId)}/masters/${type}/${encodeSegment(itemId)}`,
        { method: 'PATCH', body: input },
      ),

    // Reports
    getReport: (masjidId: Id, query?: ReportQuery) => {
      const qs =
        query === undefined
          ? ''
          : buildQuery({
              mode: query.mode,
              from: query.from,
              to: query.to,
              year: query.year,
              month: query.month,
              fundId: query.fundId,
              accountId: query.accountId,
            });
      return request<ReportResponseDto>(`/api/masjids/${encodeSegment(masjidId)}/reports${qs}`);
    },

    // Fund Targets
    listTargets: (masjidId: Id) =>
      request<TargetDto[]>(`/api/masjids/${encodeSegment(masjidId)}/targets`),
    createTarget: (masjidId: Id, input: CreateTargetRequest) =>
      request<TargetDto>(`/api/masjids/${encodeSegment(masjidId)}/targets`, {
        method: 'POST',
        body: input,
      }),
    updateTarget: (masjidId: Id, targetId: Id, patch: UpdateTargetRequest) =>
      request<TargetDto>(
        `/api/masjids/${encodeSegment(masjidId)}/targets/${encodeSegment(targetId)}`,
        { method: 'PATCH', body: patch },
      ),

    // Import / Export
    previewCsvImport: (masjidId: Id, input: CsvImportRequestBase) =>
      request<CsvImportPreviewDto>(`/api/masjids/${encodeSegment(masjidId)}/import/csv`, {
        method: 'POST',
        body: { ...input, mode: 'preview' },
      }),
    commitCsvImport: (masjidId: Id, input: CsvImportRequestBase) =>
      request<ImportResultDto>(`/api/masjids/${encodeSegment(masjidId)}/import/csv`, {
        method: 'POST',
        body: { ...input, mode: 'commit' },
      }),
    importV1Json: (masjidId: Id, input: ImportV1JsonRequest) =>
      request<ImportResultDto>(`/api/masjids/${encodeSegment(masjidId)}/import/v1-json`, {
        method: 'POST',
        body: input,
      }),
    exportMasjidJson: (masjidId: Id) =>
      request<MasjidExportDto>(`/api/masjids/${encodeSegment(masjidId)}/export/json`),

    // Wave 2: Schedules, Regular Studies & Announcements (Modul B)
    listFridaySchedules: (masjidId: Id, filters?: FridayScheduleQuery) => {
      const qs =
        filters === undefined
          ? ''
          : buildQuery({
              from: filters.from,
              to: filters.to,
            });
      return request<FridayScheduleDto[]>(
        `/api/masjids/${encodeSegment(masjidId)}/friday-schedules${qs}`,
      );
    },
    upsertFridaySchedule: (masjidId: Id, input: UpsertFridayScheduleRequest) =>
      request<FridayScheduleDto>(
        `/api/masjids/${encodeSegment(masjidId)}/friday-schedules`,
        { method: 'PUT', body: input },
      ),
    deleteFridaySchedule: (masjidId: Id, scheduleId: Id) =>
      request<DeletedEntityDto>(
        `/api/masjids/${encodeSegment(masjidId)}/friday-schedules/${encodeSegment(scheduleId)}`,
        { method: 'DELETE' },
      ),

    listStudies: (masjidId: Id) =>
      request<RegularStudyDto[]>(`/api/masjids/${encodeSegment(masjidId)}/studies`),
    createStudy: (masjidId: Id, input: CreateStudyRequest) =>
      request<RegularStudyDto>(`/api/masjids/${encodeSegment(masjidId)}/studies`, {
        method: 'POST',
        body: input,
      }),
    updateStudy: (masjidId: Id, studyId: Id, input: UpdateStudyRequest) =>
      request<RegularStudyDto>(
        `/api/masjids/${encodeSegment(masjidId)}/studies/${encodeSegment(studyId)}`,
        { method: 'PATCH', body: input },
      ),
    deleteStudy: (masjidId: Id, studyId: Id) =>
      request<DeletedEntityDto>(
        `/api/masjids/${encodeSegment(masjidId)}/studies/${encodeSegment(studyId)}`,
        { method: 'DELETE' },
      ),

    listAnnouncements: (masjidId: Id) =>
      request<AnnouncementDto[]>(`/api/masjids/${encodeSegment(masjidId)}/announcements`),
    createAnnouncement: (masjidId: Id, input: CreateAnnouncementRequest) =>
      request<AnnouncementDto>(`/api/masjids/${encodeSegment(masjidId)}/announcements`, {
        method: 'POST',
        body: input,
      }),
    updateAnnouncement: (masjidId: Id, announcementId: Id, input: UpdateAnnouncementRequest) =>
      request<AnnouncementDto>(
        `/api/masjids/${encodeSegment(masjidId)}/announcements/${encodeSegment(announcementId)}`,
        { method: 'PATCH', body: input },
      ),
    deleteAnnouncement: (masjidId: Id, announcementId: Id) =>
      request<DeletedEntityDto>(
        `/api/masjids/${encodeSegment(masjidId)}/announcements/${encodeSegment(announcementId)}`,
        { method: 'DELETE' },
      ),

    // Wave 2: Inventory Items & History Logs (Modul C)
    listInventory: (masjidId: Id, filters?: InventoryQuery) => {
      const qs =
        filters === undefined
          ? ''
          : buildQuery({
              q: filters.q,
              condition: filters.condition,
              source: filters.source,
              location: filters.location,
            });
      return request<InventoryListResponseDto>(
        `/api/masjids/${encodeSegment(masjidId)}/inventory${qs}`,
      );
    },
    createInventoryItem: (masjidId: Id, input: CreateInventoryItemRequest) =>
      request<InventoryMutationResultDto>(`/api/masjids/${encodeSegment(masjidId)}/inventory`, {
        method: 'POST',
        body: input,
      }),
    updateInventoryItem: (masjidId: Id, itemId: Id, input: UpdateInventoryItemRequest) =>
      request<InventoryMutationResultDto>(
        `/api/masjids/${encodeSegment(masjidId)}/inventory/${encodeSegment(itemId)}`,
        { method: 'PATCH', body: input },
      ),
    listInventoryLogs: (masjidId: Id, itemId: Id) =>
      request<InventoryLogDto[]>(
        `/api/masjids/${encodeSegment(masjidId)}/inventory/${encodeSegment(itemId)}/logs`,
      ),

    // Wave 3: Seasonal Zakat & Kurban (Modul D)
    listZakatPeriods: (masjidId: Id) =>
      request<ZakatPeriodWithSummaryDto[]>(`/api/masjids/${encodeSegment(masjidId)}/zakat/periods`),
    createZakatPeriod: (masjidId: Id, input: CreateZakatPeriodRequest) =>
      request<ZakatPeriodWithSummaryDto>(`/api/masjids/${encodeSegment(masjidId)}/zakat/periods`, {
        method: 'POST',
        body: input,
      }),
    updateZakatPeriod: (masjidId: Id, periodId: Id, patch: UpdateZakatPeriodRequest) =>
      request<ZakatPeriodWithSummaryDto>(
        `/api/masjids/${encodeSegment(masjidId)}/zakat/periods/${encodeSegment(periodId)}`,
        { method: 'PATCH', body: patch },
      ),
    listZakatReceipts: (masjidId: Id, filters?: SeasonalPeriodQuery) => {
      const qs =
        filters === undefined
          ? ''
          : buildQuery({
              periodId: filters.periodId,
            });
      return request<ZakatReceiptsResponseDto>(
        `/api/masjids/${encodeSegment(masjidId)}/zakat/receipts${qs}`,
      );
    },
    createZakatReceipt: (masjidId: Id, input: CreateZakatReceiptRequest) =>
      request<ZakatReceiptDto>(`/api/masjids/${encodeSegment(masjidId)}/zakat/receipts`, {
        method: 'POST',
        body: input,
      }),
    listZakatMustahiks: (masjidId: Id, filters?: ZakatMustahiksQuery) => {
      const qs =
        filters === undefined
          ? ''
          : buildQuery({
              periodId: filters.periodId,
              asnaf: filters.asnaf,
            });
      return request<ZakatMustahikDto[]>(
        `/api/masjids/${encodeSegment(masjidId)}/zakat/mustahiks${qs}`,
      );
    },
    createZakatMustahik: (masjidId: Id, input: CreateZakatMustahikRequest) =>
      request<ZakatMustahikDto>(`/api/masjids/${encodeSegment(masjidId)}/zakat/mustahiks`, {
        method: 'POST',
        body: input,
      }),
    updateZakatMustahik: (masjidId: Id, mustahikId: Id, patch: UpdateZakatMustahikRequest) =>
      request<ZakatMustahikDto>(
        `/api/masjids/${encodeSegment(masjidId)}/zakat/mustahiks/${encodeSegment(mustahikId)}`,
        { method: 'PATCH', body: patch },
      ),
    listZakatDistributions: (masjidId: Id, filters?: SeasonalPeriodQuery) => {
      const qs =
        filters === undefined
          ? ''
          : buildQuery({
              periodId: filters.periodId,
            });
      return request<ZakatDistributionDto[]>(
        `/api/masjids/${encodeSegment(masjidId)}/zakat/distributions${qs}`,
      );
    },
    createZakatDistribution: (masjidId: Id, input: CreateZakatDistributionRequest) =>
      request<ZakatDistributionDto>(
        `/api/masjids/${encodeSegment(masjidId)}/zakat/distributions`,
        { method: 'POST', body: input },
      ),
    updateZakatDistribution: (
      masjidId: Id,
      distributionId: Id,
      patch: UpdateZakatDistributionRequest,
    ) =>
      request<ZakatDistributionDto>(
        `/api/masjids/${encodeSegment(masjidId)}/zakat/distributions/${encodeSegment(distributionId)}`,
        { method: 'PATCH', body: patch },
      ),

    listQurbanPeriods: (masjidId: Id) =>
      request<QurbanPeriodWithSummaryDto[]>(
        `/api/masjids/${encodeSegment(masjidId)}/qurban/periods`,
      ),
    createQurbanPeriod: (masjidId: Id, input: CreateQurbanPeriodRequest) =>
      request<QurbanPeriodWithSummaryDto>(
        `/api/masjids/${encodeSegment(masjidId)}/qurban/periods`,
        { method: 'POST', body: input },
      ),
    updateQurbanPeriod: (masjidId: Id, periodId: Id, patch: UpdateQurbanPeriodRequest) =>
      request<QurbanPeriodWithSummaryDto>(
        `/api/masjids/${encodeSegment(masjidId)}/qurban/periods/${encodeSegment(periodId)}`,
        { method: 'PATCH', body: patch },
      ),
    listQurbanAnimals: (masjidId: Id, filters?: SeasonalPeriodQuery) => {
      const qs =
        filters === undefined
          ? ''
          : buildQuery({
              periodId: filters.periodId,
            });
      return request<QurbanAnimalWithParticipantsDto[]>(
        `/api/masjids/${encodeSegment(masjidId)}/qurban/animals${qs}`,
      );
    },
    createQurbanAnimal: (masjidId: Id, input: CreateQurbanAnimalRequest) =>
      request<QurbanAnimalWithParticipantsDto>(
        `/api/masjids/${encodeSegment(masjidId)}/qurban/animals`,
        { method: 'POST', body: input },
      ),
    updateQurbanAnimal: (masjidId: Id, animalId: Id, patch: UpdateQurbanAnimalRequest) =>
      request<QurbanAnimalWithParticipantsDto>(
        `/api/masjids/${encodeSegment(masjidId)}/qurban/animals/${encodeSegment(animalId)}`,
        { method: 'PATCH', body: patch },
      ),
    createQurbanParticipant: (masjidId: Id, input: CreateQurbanParticipantRequest) =>
      request<QurbanParticipantDto>(
        `/api/masjids/${encodeSegment(masjidId)}/qurban/participants`,
        { method: 'POST', body: input },
      ),
    updateQurbanParticipant: (
      masjidId: Id,
      participantId: Id,
      patch: UpdateQurbanParticipantRequest,
    ) =>
      request<QurbanParticipantDto>(
        `/api/masjids/${encodeSegment(masjidId)}/qurban/participants/${encodeSegment(participantId)}`,
        { method: 'PATCH', body: patch },
      ),
    listQurbanDistributions: (masjidId: Id, filters?: SeasonalPeriodQuery) => {
      const qs =
        filters === undefined
          ? ''
          : buildQuery({
              periodId: filters.periodId,
            });
      return request<QurbanDistributionDto[]>(
        `/api/masjids/${encodeSegment(masjidId)}/qurban/distributions${qs}`,
      );
    },
    createQurbanDistribution: (masjidId: Id, input: CreateQurbanDistributionRequest) =>
      request<QurbanDistributionDto>(
        `/api/masjids/${encodeSegment(masjidId)}/qurban/distributions`,
        { method: 'POST', body: input },
      ),

    // Wave 3: TV Settings (Modul E)
    getTvSettings: (masjidId: Id) =>
      request<TvSettingsDto>(`/api/masjids/${encodeSegment(masjidId)}/tv-settings`),
    updateTvSettings: (masjidId: Id, input: TvSettingsInput) =>
      request<TvSettingsDto>(`/api/masjids/${encodeSegment(masjidId)}/tv-settings`, {
        method: 'PUT',
        body: input,
      }),

    // Public Allowlist
    getPublicSummary: (slug: string) =>
      request<PublicSummaryDto>(`/api/public/${encodeSegment(slug)}/summary`),
    getPublicTv: (slug: string) =>
      request<PublicTvDto>(`/api/public/${encodeSegment(slug)}/tv`),
  };
}

export const apiClient = createApiClient();
