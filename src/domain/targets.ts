import type { Dataset, Id, LocalDate } from './model';

// Automated Fund Target progress calculation (FR-08, TECH_SPEC §2.4).
// Deterministic from net income entries matching target fundId/categoryId since target.startDate.

export interface FundTargetRule {
  fundId: Id | null;
  categoryId: Id | null;
  targetAmount: number;
  startDate: LocalDate;
  endDate?: LocalDate | null;
}

export interface TargetProgress {
  collectedAmount: number;
  targetAmount: number;
  remainingAmount: number;
  /** Integer percentage (0..100+); only reaches 100 once collectedAmount >= targetAmount. */
  percent: number;
  /** Percentage clamped to 0..100 for progress bar rendering. */
  clampedPercent: number;
  entryCount: number;
  isReached: boolean;
}

/**
 * Computes deterministic fundraising progress from net income postings matching the target rule.
 * Reversed originals, reversals, openings, adjustments, expenses, and transfers are excluded.
 */
export function computeTargetProgress(target: FundTargetRule, data: Dataset): TargetProgress {
  const reversedIds = new Set<Id>();
  for (const entry of data.entries) {
    if (entry.kind === 'reversal' && entry.reversalOf !== null) {
      reversedIds.add(entry.reversalOf);
    }
  }

  let collectedAmount = 0;
  let entryCount = 0;
  const endDate = target.endDate ?? null;

  for (const entry of data.entries) {
    if (entry.kind !== 'income') continue;
    if (reversedIds.has(entry.id)) continue;
    if (entry.date < target.startDate) continue;
    if (endDate !== null && entry.date > endDate) continue;
    if (target.categoryId !== null && entry.categoryId !== target.categoryId) continue;

    let matchedEntry = false;
    for (const posting of entry.postings) {
      if (target.fundId !== null && posting.fundId !== target.fundId) continue;
      if (posting.amount <= 0) continue;
      collectedAmount += posting.amount;
      matchedEntry = true;
    }
    if (matchedEntry) {
      entryCount += 1;
    }
  }

  const targetAmount = target.targetAmount;
  if (targetAmount <= 0) {
    return {
      collectedAmount,
      targetAmount,
      remainingAmount: 0,
      percent: 0,
      clampedPercent: 0,
      entryCount,
      isReached: false,
    };
  }

  const remainingAmount = Math.max(0, targetAmount - collectedAmount);
  const percent = Math.floor((collectedAmount * 100) / targetAmount);
  const clampedPercent = Math.min(100, percent);
  const isReached = collectedAmount >= targetAmount;

  return {
    collectedAmount,
    targetAmount,
    remainingAmount,
    percent,
    clampedPercent,
    entryCount,
    isReached,
  };
}
