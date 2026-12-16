import 'fake-indexeddb/auto';
import { writeFile } from 'node:fs/promises';
import { cpus, release, totalmem, type, version as osVersion } from 'node:os';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { expect, test } from 'vitest';
import { basisOf, createApplication, type Application } from '../../src/app/application';
import { serializedByteLength } from '../../src/domain/capacity';
import { BACKUP_MAX_BYTES, INTAKE_BYTE_LIMIT } from '../../src/domain/limits';
import type { Dataset, Entry } from '../../src/domain/model';
import { summarize } from '../../src/domain/report';
import { backupByteLength, decodeBackup, encodeBackup } from '../../src/features/backup/codec';
import { buildRestorePreview } from '../../src/features/backup/backup-view';
import { readBackBackup } from '../../src/features/backup/read-back';
import { balances, capacityNotice, entryWarnings, ledgerRows } from '../../src/features/ledger/ledger-view';
import { buildReport } from '../../src/features/reports/report-view';
import { backupIdentity } from '../../src/features/status/backup-identity';
import { createIndexedRepository } from '../../src/storage/indexed-db';
import { createMemoryRepository } from '../../src/storage/memory';
import type { Repository } from '../../src/storage/repository';
import { cashInput, opCash, testUuid, unwrap } from '../fixtures/book';
import { belowQuota, makeMaximumBook } from '../fixtures/maximum-book';
import { uniqueDbName } from '../fixtures/repository';

// T10 NFR-01/NFR-02 measurement (not part of `npm test`; run `npm run measure:capacity`).
// Writes docs/release/capacity-measurements.json. Node-side only: domain, the
// Application facade over the memory repository and over fake-indexeddb. These are
// NOT real-browser timings (see tests/perf/browser.measure.spec.ts) and say nothing
// about Android or real IndexedDB quota/eviction.

const RUNS = 30;
const WEEK = { from: '2027-09-25', to: '2027-10-01' } as const;
const YEAR = { from: '2026-10-01', to: '2027-09-30' } as const;

function stats(samples: number[]) {
  const sorted = [...samples].sort((a, b) => a - b);
  const at = (p: number) => sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] ?? NaN;
  const round = (n: number) => Math.round(n * 100) / 100;
  return {
    runs: samples.length, minMs: round(sorted[0] ?? NaN), medianMs: round(at(50)), p95Ms: round(at(95)), maxMs: round(sorted.at(-1) ?? NaN),
    samplesMs: samples.map(round),
  };
}

function time<T>(work: () => T): { value: T; ms: number } {
  const start = performance.now();
  const value = work();
  return { value, ms: performance.now() - start };
}

async function timeAsync<T>(work: () => Promise<T>): Promise<{ value: T; ms: number }> {
  const start = performance.now();
  const value = await work();
  return { value, ms: performance.now() - start };
}

/**
 * What the UI recomputes after a save (final fix wave: corrected composition). Header balances and
 * the capacity notice always; ledgerRows when Ringkasan is open (all rows are built, 100 rendered);
 * the week report only when Laporan is open (kept as a conservative upper bound). No backup digest:
 * after a save the revision differs from any requested/verified identity, so the UI never hashes
 * (backupStateOf/portableDirty compare book+revision first). The digest is measured separately.
 */
function summaryAfterSave(data: Dataset): void {
  balances(data);
  capacityNotice(data);
  ledgerRows(data, {});
  unwrap(buildReport(data, WEEK));
}

/** Corrections only (allowed when intake is full): target i-th uncorrected income. */
function correctionTargets(data: Dataset): Entry[] {
  const reversed = new Set(data.entries.map((entry) => entry.reversalOf).filter((id) => id !== null));
  return data.entries.filter((entry) => entry.kind === 'income' && entry.replacesId === null && !reversed.has(entry.id)).slice(-RUNS);
}

function correctionInput(target: Entry, n: number) {
  return {
    commandId: testUuid(0x900000 + n), targetId: target.id, reason: 'nominal salah', reversalId: testUuid(0x910000 + n), at: '2027-10-01T00:00:00.000Z',
    replacement: { ...cashInput('income', 0, target.date, opCash(1000)), id: testUuid(0x920000 + n), commandId: testUuid(0x930000 + n), createdAt: '2027-10-01T00:00:00.000Z' },
  };
}

function present(data: Dataset | null): Dataset {
  if (data === null) throw new Error('empty store');
  return data;
}

async function seeded(repository: Repository, data: Dataset): Promise<Application> {
  const app = createApplication(repository);
  unwrap(await app.load());
  unwrap(await app.createBook(data));
  return app;
}

async function measureSaves(label: string, create: () => Promise<Repository>, maximum: Dataset) {
  // Corrections on the full book (10.000 regular + corrections).
  const corrections = await seeded(await create(), maximum);
  let current = unwrap(await corrections.load());
  if (current === null) throw new Error('empty');
  const targets = correctionTargets(current);
  const saveSamples: number[] = [];
  const summarySamples: number[] = [];
  for (const [n, target] of targets.entries()) {
    const saved = await timeAsync(() => corrections.correct(correctionInput(target, n), basisOf(present(current))));
    current = unwrap(saved.value);
    saveSamples.push(saved.ms);
    summarySamples.push(time(() => { summaryAfterSave(present(current)); }).ms);
  }
  // Intake from 9.970 to 10.000 regular transactions.
  const intake = await seeded(await create(), belowQuota(maximum, RUNS));
  let book = unwrap(await intake.load());
  const intakeSamples: number[] = [];
  const intakeTotal: number[] = [];
  for (let n = 0; n < RUNS; n += 1) {
    const input = { ...cashInput('income', 0, '2027-09-30', opCash(25_000)), id: testUuid(0x940000 + n), commandId: testUuid(0x950000 + n) };
    const saved = await timeAsync(() => intake.post(input, basisOf(present(book))));
    book = unwrap(saved.value);
    const summary = time(() => { summaryAfterSave(present(book)); });
    intakeSamples.push(saved.ms);
    intakeTotal.push(saved.ms + summary.ms);
  }
  return {
    repository: label,
    correctionSaveAtMaximum: stats(saveSamples),
    summaryAfterSave: stats(summarySamples),
    correctionSavePlusSummary: stats(saveSamples.map((ms, i) => ms + (summarySamples[i] ?? 0))),
    intakeSave9970to10000: stats(intakeSamples),
    intakeSavePlusSummary: stats(intakeTotal),
  };
}

test('NFR-01/NFR-02 capacity measurements on this desktop (writes docs/release/capacity-measurements.json)', { timeout: 600_000 }, async () => {
  const built = time(() => makeMaximumBook());
  const maximum = built.value;
  const text = unwrap(encodeBackup(maximum, '0.0.0', '2027-10-01T00:00:00.000Z'));

  const encode: number[] = [];
  const decode: number[] = [];
  const preview: number[] = [];
  const readBack: number[] = [];
  const yearSummary: number[] = [];
  const digest: number[] = [];
  const warnings: number[] = [];
  const warningInput = { ...cashInput('expense', 0, '2027-09-30', opCash(-25_000)), id: testUuid(0x8f0000), commandId: testUuid(0x8f1000) };
  for (let i = 0; i < 10; i += 1) {
    digest.push(time(() => backupIdentity(maximum)).ms);
    warnings.push(time(() => entryWarnings(maximum, warningInput, '2027-10-01')).ms);
    encode.push(time(() => unwrap(encodeBackup(maximum, '0.0.0', '2027-10-01T00:00:00.000Z'))).ms);
    decode.push(time(() => unwrap(decodeBackup(text))).ms);
    preview.push(time(() => unwrap(buildRestorePreview(text, null))).ms);
    readBack.push(time(() => unwrap(readBackBackup(text, maximum))).ms);
    yearSummary.push(time(() => unwrap(summarize(structuredClone(maximum), YEAR))).ms);
  }

  const restores: Record<string, ReturnType<typeof stats>> = {};
  for (const [label, create] of [
    ['memory', () => Promise.resolve(createMemoryRepository())],
    ['fake-indexeddb', () => createIndexedRepository(uniqueDbName('measure'))],
  ] as const) {
    const samples: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      const app = createApplication(await create());
      unwrap(await app.load());
      const restored = await timeAsync(async () => {
        const shown = unwrap(buildRestorePreview(text, null));
        return app.restoreBackup(text, null, { auditId: testUuid(0x960000 + i), commandId: testUuid(0x970000 + i), at: '2027-10-01T00:00:00.000Z' }, shown.candidateDigest);
      });
      unwrap(restored.value);
      samples.push(restored.ms);
    }
    restores[label] = stats(samples);
  }

  // Where the save time crosses the NFR-02 target: intake save p95 by book size (memory repository).
  const scaling = [];
  for (const regular of [1000, 2500, 5000, 7500]) {
    const app = await seeded(createMemoryRepository(), belowQuota(maximum, 10_000 - regular));
    let book = unwrap(await app.load());
    const samples: number[] = [];
    for (let n = 0; n < 10; n += 1) {
      const input = { ...cashInput('income', 0, '2027-09-30', opCash(25_000)), id: testUuid(0x980000 + regular + n), commandId: testUuid(0x990000 + regular + n) };
      const saved = await timeAsync(() => app.post(input, basisOf(present(book))));
      book = unwrap(saved.value);
      samples.push(saved.ms + time(() => { summaryAfterSave(present(book)); }).ms);
    }
    scaling.push({ regularTransactions: regular, bytes: serializedByteLength(present(book)), intakeSavePlusSummary: stats(samples) });
  }

  const saves = [
    await measureSaves('memory', () => Promise.resolve(createMemoryRepository()), maximum),
    await measureSaves('fake-indexeddb', () => createIndexedRepository(uniqueDbName('measure')), maximum),
  ];

  const cpu = cpus();
  const result = {
    measuredAt: new Date().toISOString(),
    command: 'npm run measure:capacity',
    scope: 'Node-side: domain + Application facade over memory repository and fake-indexeddb 6.2.5. Not a real browser, not Android, not real IndexedDB quota/eviction.',
    environment: {
      os: `${type()} ${release()} (${osVersion()})`, cpu: cpu[0]?.model ?? 'unknown', logicalCores: cpu.length,
      memoryGiB: Math.round((totalmem() / 1024 ** 3) * 10) / 10, node: process.version,
    },
    fixture: {
      builder: 'tests/fixtures/maximum-book.ts makeMaximumBook()', buildMs: Math.round(built.ms),
      entries: maximum.entries.length, regularTransactions: 10_000, corrections: 100, auditEvents: maximum.auditEvents.length,
    },
    size: {
      serializedByteLength: serializedByteLength(maximum), backupFileBytes: backupByteLength(text),
      intakeLimitBytes: INTAKE_BYTE_LIMIT, backupLimitBytes: BACKUP_MAX_BYTES,
      percentOfBackupLimit: Math.round((backupByteLength(text) / BACKUP_MAX_BYTES) * 1000) / 10,
      withinIntakeLimit: serializedByteLength(maximum) < INTAKE_BYTE_LIMIT, withinBackupLimit: backupByteLength(text) <= BACKUP_MAX_BYTES,
    },
    backup: {
      encode: stats(encode), decodeAndValidate: stats(decode), restorePreview: stats(preview), readBackVerify: stats(readBack),
      datasetDigest: { ...stats(digest), note: 'backupIdentity (SHA-256 of canonical JSON): download, read-back and restore preview only; never on the save path' },
    },
    entryWarningsAtMaximum: { ...stats(warnings), note: 'pre-save warnings (F1): no candidate, no validation' },
    summaryAfterSaveComposition: 'balances + capacityNotice + ledgerRows(all) + buildReport(week); no digest (see backup.datasetDigest)',
    restore: restores,
    summaryWholeYear: stats(yearSummary),
    saves,
    scaling,
    targets: { saveP95Ms: 500, summaryMs: 2000, restoreMs: 10_000 },
  };
  await writeFile(resolve('docs/release/capacity-measurements.json'), `${JSON.stringify(result, null, 2)}\n`);
  expect(result.size.withinBackupLimit).toBe(true);
});
