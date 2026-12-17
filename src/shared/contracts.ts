import type { ErrorCode as DomainErrorCode } from '../domain/errors';
import type { Entry, EntryKind, Id, LocalDate, Period, Summary, TimeZone } from '../domain/model';
import type { CategoryBreakdown, FridayWeekMode } from '../domain/report-modes';
import type { TargetProgress } from '../domain/targets';
import type { Role } from './rbac';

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
}

// Strict Public Allowlist DTOs (FR-10, NFR-01, Review Focus #2)
// Never includes privateNote, reason, donorName, member emails, or internal audit logs.

export interface PublicMasjidProfileDto {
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

export interface PublicSummaryDto {
  masjid: PublicMasjidProfileDto;
  cash: PublicCashSummaryDto | null;
  targets: PublicTargetDto[];
}
