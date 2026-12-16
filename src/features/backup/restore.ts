import { auditFor } from '../../domain/command-support';
import type { Result } from '../../domain/errors';
import type { BackupEnvelope, Dataset, Id } from '../../domain/model';
import { fail } from '../../domain/errors';
import { validateDataset } from '../../domain/validate';
import type { Repository } from '../../storage/repository';
import { datasetDigest } from '../status/backup-identity';
import { decodeBackup } from './codec';

// Restore from a backup file (FR-09, TECH_SPEC §3.1, §3.3, §5.1; USER_FLOW
// FLOW-04). State machine: parsed → validated → preview → confirmed →
// snapshot+replace → complete; every failure before complete keeps the old
// book. The candidate is the decoded dataset plus one `restore` AuditEvent
// (Repository.replace adds none). The write is bound to the book AND revision
// the preview was built from; the repository assigns the local revision and
// snapshots the replaced book in the same transaction. No merge.

/** Ids and time of one confirmation, created once by the UI boundary and kept for retries. */
export interface RestoreStamp { auditId: Id; commandId: Id; at: string }

/**
 * What the preview captured (TECH_SPEC §5.1): the active book identity (nulls
 * only for an empty store) and the digest of the previewed backup dataset.
 */
export interface RestoreBase { bookId: Id | null; revision: number | null; candidateDigest: string }

/** Ruling T06 fix 1: the confirmed file is re-decoded and its dataset digest must equal the preview's. */
export const CANDIDATE_CHANGED = 'Isi file berbeda dengan yang dipratinjau, jadi buku tidak diganti. Buat pratinjau ulang dari file yang ingin dipulihkan.';

/** The decoded dataset with the restore audit event appended, validated as a whole. */
export function restoreCandidate(envelope: BackupEnvelope, stamp: RestoreStamp): Result<Dataset> {
  const { dataset, exportedAt, appVersion } = envelope;
  const reason = `Pulihkan cadangan ${exportedAt} (revisi sumber ${String(dataset.revision)}, aplikasi ${appVersion})`;
  const audit = auditFor('restore', stamp.auditId, stamp.at, [], reason, stamp.commandId);
  return validateDataset({ ...dataset, auditEvents: [...dataset.auditEvents, audit] });
}

/** True when the candidate's restore audit event (by command id) is already in `data`: the restore already happened. */
export function containsRestore(data: Dataset, stamp: RestoreStamp): boolean {
  return data.auditEvents.some((event) => event.action === 'restore' && event.commandId === stamp.commandId && event.id === stamp.auditId);
}

/** Re-decodes the confirmed file; its dataset digest must equal the preview's, then appends the restore event. */
export function confirmedCandidate(text: string, candidateDigest: string, stamp: RestoreStamp): Result<Dataset> {
  const decoded = decodeBackup(text);
  if (!decoded.ok) return decoded;
  if (datasetDigest(decoded.value.dataset) !== candidateDigest) {
    return fail('VALIDATION_ERROR', CANDIDATE_CHANGED, { candidateDigest: 'Digest kandidat tidak sama dengan pratinjau.' });
  }
  return restoreCandidate(decoded.value, stamp);
}

export async function restoreBackup(repo: Repository, text: string, base: RestoreBase, stamp: RestoreStamp): Promise<Result<Dataset>> {
  const candidate = confirmedCandidate(text, base.candidateDigest, stamp);
  if (!candidate.ok) return candidate;
  return repo.replace(base.revision, candidate.value, { expectedBookId: base.bookId, trigger: 'restore' });
}

/** FLOW-04: the operator types the source book name exactly (outer spaces ignored, case kept). */
export function confirmsSourceName(typed: string, name: string): boolean {
  const wanted = name.trim();
  return wanted !== '' && typed.trim() === wanted;
}
