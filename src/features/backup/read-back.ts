import { deepEqual } from '../../domain/command-support';
import { ok, type Result } from '../../domain/errors';
import type { BackupIdentity, Dataset } from '../../domain/model';
import { backupIdentity, identityOf, sameIdentity } from '../status/backup-identity';
import { decodeBackup } from './codec';

// "Uji file cadangan" (FLOW-03, A03): the operator picks the file they saved;
// it is decoded with the real codec and compared with the current book by
// identity (bookId, revision, digest) and a deep dataset comparison. Only
// 'identical' may mark the book verified. A backup carries no installation
// metadata (TECH_SPEC §2.2), so the whole dataset is compared.

export type ReadBackStatus =
  /** Same book, revision and content: the saved file restores this exact book. */
  | 'identical'
  /** A valid backup of this book from an earlier revision: valid, but not the latest. */
  | 'older'
  /** Same book, but the same or a newer revision with other content. */
  | 'different'
  /** A valid backup of another book. */
  | 'other-book';

export interface ReadBack { status: ReadBackStatus; identity: BackupIdentity }

export function readBackBackup(text: string, current: Dataset): Result<ReadBack> {
  const decoded = decodeBackup(text);
  if (!decoded.ok) return decoded;
  const file = decoded.value.dataset;
  const identity = backupIdentity(file);
  if (file.book.id !== current.book.id) return ok({ status: 'other-book', identity });
  if (sameIdentity(identity, identityOf(current)) && deepEqual(file, current)) return ok({ status: 'identical', identity });
  return ok({ status: file.revision < current.revision ? 'older' : 'different', identity });
}
