import type { Currency } from './money';

// Canonical data model, copied from TECH_SPEC §2.2 and §3.2 (v0.3).
// Pure types: no React, browser or storage imports (TECH_SPEC §1.3).

export type Id = string;
export type LocalDate = string;
export type TimeZone = 'Asia/Jakarta' | 'Asia/Makassar' | 'Asia/Jayapura';
export type EntryKind = 'opening' | 'income' | 'expense' | 'transfer' | 'reversal' | 'adjustment';

export interface Book {
  id: Id; name: string; startDate: LocalDate; timeZone: TimeZone;
  currency: Currency; createdAt: string;
}
export interface Master { id: Id; name: string; archived: boolean; }
export interface Category extends Master { kind: 'income' | 'expense'; }
export interface Posting { fundId: Id; accountId: Id; amount: number; }
export interface Entry {
  id: Id; commandId: Id; kind: EntryKind; date: LocalDate;
  categoryId: Id | null; publicNote: string; privateNote: string;
  postings: Posting[]; reversalOf: Id | null;
  replacesId: Id | null; adjustmentOf: Id | null; reason: string | null;
  createdAt: string;
}
export type AuditAction = 'create_book' | 'post' | 'correct' | 'import' | 'restore'
  | 'add_master' | 'archive_master' | 'adjust_opening' | 'restore_snapshot';
export interface AuditEvent {
  id: Id; at: string; action: AuditAction;
  entryIds: Id[]; reason: string; commandId: string;
}
export interface Dataset {
  book: Book; revision: number;
  funds: Master[]; accounts: Master[]; categories: Category[];
  entries: Entry[]; auditEvents: AuditEvent[];
}
export interface BackupEnvelope {
  format: 'masjid-lokal'; schemaVersion: 1;
  appVersion: string; exportedAt: string; dataset: Dataset;
}

export interface EntryInputBase {
  id: Id; commandId: Id; date: LocalDate;
  publicNote: string; privateNote: string; createdAt: string;
}
export type CashInput = EntryInputBase & {
  kind: 'income' | 'expense'; categoryId: Id; postings: [Posting];
};
export type TransferInput = EntryInputBase & {
  kind: 'transfer'; categoryId: null; postings: [Posting, Posting]; reason: string;
};
export type PostInput = CashInput | TransferInput;
export interface BackupIdentity {
  bookId: Id; revision: number; datasetDigest: string;
}
export interface AdjustOpeningInput {
  id: Id; commandId: Id; openingId: Id; correctOpeningAmount: number;
  reason: string; at: string;
}
export interface SnapshotInfo {
  id: Id; bookId: Id; bookName: string; sourceRevision: number;
  createdAt: string; trigger: 'import' | 'restore' | 'restore_snapshot';
  entryCount: number; byteLength: number;
}
export interface CorrectInput {
  commandId: Id; targetId: Id; reason: string;
  reversalId: Id; replacement: PostInput; at: string;
}
export interface Summary {
  openingBalance: number; openingMovements: number; adjustments: number;
  income: number; expense: number;
  transferIn: number; transferOut: number; closingBalance: number;
}
export interface Period { from: LocalDate; to: LocalDate; fundId?: Id; accountId?: Id; }

// Extensions not named in TECH_SPEC §3.2 (which has no book-creation or opening
// command). Ids and timestamps are injected by the caller, like every command.
export interface CreateBookInput {
  commandId: Id;
  book: Omit<Book, 'currency'> & { currency?: Currency };
  funds: Master[]; accounts: Master[]; categories: Category[];
}
export interface OpeningInput {
  id: Id; commandId: Id; fundId: Id; accountId: Id; amount: number; createdAt: string;
}
