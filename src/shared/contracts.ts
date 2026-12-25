import type { ErrorCode as DomainErrorCode } from '../domain/errors';
import type {
  InventoryCondition,
  InventoryLogAction,
  InventorySource,
} from '../domain/inventory';
import type { Entry, EntryKind, Id, LocalDate, Period, Summary, TimeZone } from '../domain/model';
import type { CategoryBreakdown, FridayWeekMode } from '../domain/report-modes';
import type {
  QurbanAnimalStatus,
  QurbanPaymentStatus,
  QurbanSpecies,
  SeasonalPeriodStatus,
  ZakatAsnaf,
  ZakatDistributionStatus,
  ZakatKind,
} from '../domain/seasonal';
import type { TargetProgress } from '../domain/targets';
import type { Role } from './rbac';

export type {
  InventoryCondition,
  InventoryLogAction,
  InventorySource,
  QurbanAnimalStatus,
  QurbanPaymentStatus,
  QurbanSpecies,
  SeasonalPeriodStatus,
  ZakatAsnaf,
  ZakatDistributionStatus,
  ZakatKind,
};

// Shared v2.0 cloud API DTOs and response contracts (TECH_SPEC §3.1, Design Spec §4-§5).
// Pure TypeScript only: consumed by both Cloudflare Worker and React client.

export type ErrorCode =
  | DomainErrorCode
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'RATE_LIMITED'
  | 'EMAIL_EXISTS'
  | 'INVALID_CREDENTIALS'
  | 'SLUG_TAKEN'
  | 'INVITE_NOT_FOUND'
  | 'INVITE_USED'
  | 'INVITE_EXPIRED'
  | 'INVITE_REVOKED'
  | 'LAST_ADMIN_REQUIRED'
  | 'RESTRICTED_FUND_CONFIRM_REQUIRED'
  | 'DUPLICATE_IMPORT'
  | 'PAYLOAD_TOO_LARGE'
  | 'MASJID_NOT_EMPTY'
  | 'INVALID_IMAGE'
  | 'ANIMAL_FULL'
  | 'OVER_DISTRIBUTION_CONFIRM_REQUIRED'
  | 'PERIOD_CLOSED'
  | 'NETWORK_ERROR'
  | 'INTERNAL_ERROR';

export interface ApiError {
  code: ErrorCode;
  message: string;
  fieldErrors?: Record<string, string>;
  currentRevision?: number;
}

export type ApiResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: ApiError };

// Auth, User, Membership & Invites

export type MembershipStatus = 'active' | 'revoked';

export interface UserDto {
  id: Id;
  email: string;
  name: string;
  createdAt: string;
}

export interface MasjidMembershipSummaryDto {
  currency?: import('../domain/money').Currency;
  masjidId: Id;
  slug: string;
  name: string;
  city: string;
  role: Role;
  status: MembershipStatus;
}

export interface MeDto {
  user: UserDto;
  memberships: MasjidMembershipSummaryDto[];
}

export interface MemberDto {
  id: Id;
  masjidId: Id;
  userId: Id;
  name: string;
  email: string;
  role: Role;
  status: MembershipStatus;
  createdAt: string;
}

export interface InviteDto {
  id: Id;
  masjidId: Id;
  role: Role;
  expiresAt: string;
  usedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
  invitePath?: string;
}

export interface InvitePreviewDto {
  masjidName: string;
  masjidCity: string;
  role: Role;
  expiresAt: string;
}

// Masjid Profile & Settings

export interface MasjidDto {
  currency?: import('../domain/money').Currency;
  id: Id;
  slug: string;
  name: string;
  city: string;
  address: string;
  timeZone: TimeZone;
  fridayWeekMode: FridayWeekMode;
  startDate: LocalDate;
  ledgerRevision: number;
  logoDataUrl: string | null;
  qrisDataUrl: string | null;
  qrisLabel: string;
  publicEnabled: boolean;
  publicShowCash: boolean;
  publicShowTargets: boolean;
  publicShowSchedules: boolean;
  publicShowSeasonal: boolean;
  createdAt: string;
}

// Cloud Ledger DTOs (extends v0.1.0 Dataset entities without breaking v0.1.0 backup model)

export interface FundDto {
  id: Id;
  name: string;
  isRestricted: boolean;
  archived: boolean;
  sortOrder: number;
}

export interface AccountDto {
  id: Id;
  name: string;
  archived: boolean;
  sortOrder: number;
}

export interface CategoryDto {
  id: Id;
  name: string;
  kind: 'income' | 'expense';
  icon: string;
  color: string;
  archived: boolean;
  sortOrder: number;
}

export interface EntryDto extends Entry {
  donorName: string;
  createdByUserId: Id;
}

export interface AuditEventDto {
  id: Id;
  masjidId: Id;
  actorUserId: Id;
  module: string;
  action: string;
  entityIds: Id[];
  reason: string;
  commandId: string;
  revisionAfter: number | null;
  createdAt: string;
}

export interface LedgerSnapshotDto {
  masjid: MasjidDto;
  role: Role;
  revision: number;
  funds: FundDto[];
  accounts: AccountDto[];
  categories: CategoryDto[];
  entries: EntryDto[];
  summary: Summary;
}

// Reports (3 modes: Friday, Category, Monthly)

export type ReportMode = 'friday' | 'category' | 'monthly';

/** Strict public report line DTO: intentionally omits privateNote, reason, and donorName. */
export interface PublicReportLineDto {
  entryId: Id;
  date: LocalDate;
  kind: EntryKind;
  fundId: Id;
  fundName: string;
  accountId: Id;
  accountName: string;
  categoryId: Id | null;
  categoryName: string | null;
  publicNote: string;
  amount: number;
}

export interface ReportResponseDto {
  mode: ReportMode;
  period: Period;
  summary: Summary;
  lines: PublicReportLineDto[];
  categoryBreakdown?: CategoryBreakdown;
  revision: number;
  issuedAt: string;
}

// Fund Targets (FR-08)

export type TargetStatus = 'active' | 'completed' | 'archived';

export interface TargetDto {
  id: Id;
  masjidId: Id;
  title: string;
  description: string;
  fundId: Id | null;
  categoryId: Id | null;
  targetAmount: number;
  startDate: LocalDate;
  endDate: LocalDate | null;
  isPublic: boolean;
  status: TargetStatus;
  createdAt: string;
  progress: TargetProgress;
}

// Import / Export DTOs (FR-09)

export interface ImportResultDto {
  addedCount: number;
  revision: number;
  warnings: string[];
}

export interface MasjidExportDto {
  format: 'masjid-lokal-cloud';
  schemaVersion: 2;
  exportedAt: string;
  masjid: MasjidDto;
  funds: FundDto[];
  accounts: AccountDto[];
  categories: CategoryDto[];
  entries: EntryDto[];
  targets: Omit<TargetDto, 'progress'>[];
  auditEvents: AuditEventDto[];
  fridaySchedules: FridayScheduleDto[];
  regularStudies: RegularStudyDto[];
  announcements: AnnouncementDto[];
  inventoryItems: InventoryItemDto[];
  inventoryLogs: InventoryLogDto[];
  zakatPeriods: ZakatPeriodDto[];
  zakatReceipts: ZakatReceiptDto[];
  zakatMustahiks: ZakatMustahikDto[];
  zakatDistributions: ZakatDistributionDto[];
  qurbanPeriods: QurbanPeriodDto[];
  qurbanAnimals: QurbanAnimalDto[];
  qurbanParticipants: QurbanParticipantDto[];
  qurbanDistributions: QurbanDistributionDto[];
  tvSettings: TvSettingsDto | null;
}

// Wave 2: Schedules, Regular Studies & Announcements (FR-11)

export interface FridayScheduleDto {
  id: Id;
  masjidId: Id;
  fridayDate: LocalDate;
  khatib: string;
  imam: string;
  muazin: string;
  bilal: string;
  topic: string;
  notes: string;
  updatedByUserId: Id;
  updatedAt: string;
}

export interface RegularStudyDto {
  id: Id;
  masjidId: Id;
  title: string;
  dayOfWeek: number;
  startTime: string;
  speaker: string;
  location: string;
  isActive: boolean;
  notes: string;
  updatedAt: string;
}

export interface AnnouncementDto {
  id: Id;
  masjidId: Id;
  title: string;
  body: string;
  startsAt: LocalDate;
  endsAt: LocalDate | null;
  showOnPublic: boolean;
  showOnTv: boolean;
  createdByUserId: Id;
  createdAt: string;
}

// Wave 2: Inventory Items & History Logs (FR-12)

export interface InventoryItemDto {
  id: Id;
  masjidId: Id;
  code: string;
  name: string;
  category: string;
  quantity: number;
  unit: string;
  location: string;
  condition: InventoryCondition;
  acquiredYear: number | null;
  source: InventorySource;
  notes: string;
  updatedAt: string;
}

export interface InventoryLogDto {
  id: Id;
  masjidId: Id;
  itemId: Id;
  actorUserId: Id;
  actorName: string;
  action: InventoryLogAction;
  deltaQty: number;
  conditionAfter: InventoryCondition;
  note: string;
  createdAt: string;
}

export interface InventorySummaryDto {
  totalTypes: number;
  activeTypes: number;
  totalActiveUnits: number;
  byCondition: Record<InventoryCondition, number>;
  bySource: Record<InventorySource, number>;
}

export interface InventoryListResponseDto {
  items: InventoryItemDto[];
  summary: InventorySummaryDto;
}

// Strict Public Allowlist DTOs (FR-10, FR-11, NFR-01, Review Focus #2, #3)
// Never includes privateNote, reason, donorName, member emails, internal audit logs, schedule notes, or inventory.

export interface PublicMasjidProfileDto {
  snapshotId?: string;
  currency?: import('../domain/money').Currency;
  slug: string;
  name: string;
  city: string;
  address: string;
  timeZone: TimeZone;
  fridayWeekMode: FridayWeekMode;
  logoDataUrl: string | null;
  qrisDataUrl: string | null;
  qrisLabel: string;
}

export interface PublicFundBalanceDto {
  fundId: Id;
  fundName: string;
  balance: number;
}

export interface PublicCashSummaryDto {
  period: Period;
  summary: Summary;
  fundBalances: PublicFundBalanceDto[];
  categoryBreakdown: CategoryBreakdown;
  recentLines: PublicReportLineDto[];
  issuedAt: string;
}

export interface PublicTargetDto {
  id: Id;
  title: string;
  description: string;
  targetAmount: number;
  collectedAmount: number;
  remainingAmount: number;
  percent: number;
  startDate: LocalDate;
  endDate: LocalDate | null;
  status: TargetStatus;
}

export interface PublicFridayScheduleDto {
  id: Id;
  fridayDate: LocalDate;
  khatib: string;
  imam: string;
  muazin: string;
  bilal: string;
  topic: string;
}

export interface PublicRegularStudyDto {
  id: Id;
  title: string;
  dayOfWeek: number;
  startTime: string;
  speaker: string;
  location: string;
}

export interface PublicAnnouncementDto {
  id: Id;
  title: string;
  body: string;
  startsAt: LocalDate;
  endsAt: LocalDate | null;
}

export interface PublicSchedulesDto {
  fridaySchedules: PublicFridayScheduleDto[];
  regularStudies: PublicRegularStudyDto[];
  announcements: PublicAnnouncementDto[];
}

export interface PublicSummaryDto {
  masjid: PublicMasjidProfileDto;
  cash: PublicCashSummaryDto | null;
  targets: PublicTargetDto[];
  schedules: PublicSchedulesDto | null;
  seasonal: PublicSeasonalAggregateDto | null;
}

// Wave 3: Zakat (FR-13)

export interface ZakatPeriodDto {
  id: Id;
  masjidId: Id;
  title: string;
  year: number;
  fitrahMoneyPerPerson: number;
  fitrahRiceGramsPerPerson: number;
  status: SeasonalPeriodStatus;
  createdAt: string;
}

export interface ZakatReceiptDto {
  id: Id;
  masjidId: Id;
  periodId: Id;
  commandId: Id;
  date: LocalDate;
  kind: ZakatKind;
  muzakiName: string;
  soulCount: number;
  moneyAmount: number;
  riceGrams: number;
  note: string;
  createdByUserId: Id;
  createdAt: string;
}

export interface ZakatMustahikDto {
  id: Id;
  masjidId: Id;
  periodId: Id;
  name: string;
  asnaf: ZakatAsnaf;
  area: string;
  priorityNote: string;
  createdAt: string;
}

export interface ZakatDistributionDto {
  id: Id;
  masjidId: Id;
  periodId: Id;
  mustahikId: Id;
  date: LocalDate;
  moneyAmount: number;
  riceGrams: number;
  status: ZakatDistributionStatus;
  distributedAt: string | null;
  actorUserId: Id;
}

export interface ZakatSummaryDto {
  collectedMoneyAmount: number;
  collectedRiceGrams: number;
  distributedMoneyAmount: number;
  distributedRiceGrams: number;
  plannedMoneyAmount: number;
  plannedRiceGrams: number;
  remainingMoneyAmount: number;
  remainingRiceGrams: number;
  isMoneyOverDistributed: boolean;
  isRiceOverDistributed: boolean;
  receiptCount: number;
  totalSouls: number;
  mustahikCount: number;
  distributedCount: number;
  plannedCount: number;
}

// Wave 3: Kurban (FR-14)

export interface QurbanPeriodDto {
  id: Id;
  masjidId: Id;
  title: string;
  year: number;
  status: SeasonalPeriodStatus;
  createdAt: string;
}

export interface QurbanAnimalDto {
  id: Id;
  masjidId: Id;
  periodId: Id;
  code: string;
  species: QurbanSpecies;
  maxShares: number;
  pricePerShare: number;
  status: QurbanAnimalStatus;
  notes: string;
}

export interface QurbanParticipantDto {
  id: Id;
  masjidId: Id;
  animalId: Id;
  participantName: string;
  onBehalfOf: string;
  paidAmount: number;
  paymentStatus: QurbanPaymentStatus;
  createdAt: string;
}

export interface QurbanDistributionDto {
  id: Id;
  masjidId: Id;
  periodId: Id;
  recipientGroup: string;
  packetCount: number;
  distributedAt: string;
  note: string;
}

export interface QurbanSummaryDto {
  animalCount: number;
  cowCount: number;
  goatSheepCount: number;
  totalSharesMax: number;
  participantCount: number;
  totalPaidAmount: number;
  totalPackets: number;
}

// Wave 3: TV Settings & Zero-PII Public Aggregates (FR-13, FR-14, FR-15)

export type TvTheme = 'dark_emerald' | 'high_contrast_light';

export interface TvSettingsDto {
  masjidId: Id;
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
  updatedAt: string;
}

export type PublicTvSettingsDto = Omit<TvSettingsDto, 'masjidId'>;

/** Strict public aggregate only: intentionally omits muzaki/mustahik identities, areas, and notes. */
export interface PublicZakatAggregateDto {
  periodTitle: string;
  year: number;
  status: SeasonalPeriodStatus;
  summary: ZakatSummaryDto;
}

/** Strict public aggregate only: intentionally omits participant names, onBehalfOf, recipientGroup, and notes. */
export interface PublicQurbanAggregateDto {
  periodTitle: string;
  year: number;
  status: SeasonalPeriodStatus;
  summary: QurbanSummaryDto;
}

export interface PublicSeasonalAggregateDto {
  zakat: PublicZakatAggregateDto | null;
  qurban: PublicQurbanAggregateDto | null;
}

export interface PublicTvDto {
  masjid: PublicMasjidProfileDto;
  settings: PublicTvSettingsDto;
  cash: PublicCashSummaryDto | null;
  targets: PublicTargetDto[];
  fridaySchedules: PublicFridayScheduleDto[];
  regularStudies: PublicRegularStudyDto[];
  announcements: PublicAnnouncementDto[];
  seasonal: PublicSeasonalAggregateDto | null;
  generatedAt: string;
}
