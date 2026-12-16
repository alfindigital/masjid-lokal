import { failIssues, ok, type Issue, type Result } from './errors';
import { checkLedger } from './ledger';
import type { Dataset } from './model';
import { parseDatasetShape } from './schema';
import { sealValidated } from './trusted';

export {
  isCommandId, isLocalDate, isMeaningfulReason, isUtcTimestamp, isUuidV4, textLength,
} from './primitives';

/**
 * Validates any value as a complete Dataset (TECH_SPEC §3.2, §4): strict
 * schema, then every ledger invariant of §2.4 including balance limits.
 * On success returns a fresh copy that shares no object with the input; the
 * copy is deep-frozen and branded as trusted (src/domain/trusted.ts), so it is
 * immutable and may be shared by reference with the facade, repository and UI.
 */
export function validateDataset(value: unknown): Result<Dataset> {
  const { dataset, issues } = collectDatasetIssues(value);
  return dataset !== null && issues.length === 0 ? ok(dataset) : failIssues(issues);
}

/**
 * Same checks as validateDataset, returning raw issues so commands can relabel paths.
 * Only a dataset without issues is sealed (deep-frozen + trusted).
 */
export function collectDatasetIssues(value: unknown): { dataset: Dataset | null; issues: Issue[] } {
  const issues: Issue[] = [];
  const dataset = parseDatasetShape(value, issues);
  if (dataset !== null) checkLedger(dataset, issues);
  if (dataset !== null && issues.length === 0) sealValidated(dataset);
  return { dataset, issues };
}
