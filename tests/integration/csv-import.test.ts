import 'fake-indexeddb/auto';
import { describe, expect, test } from 'vitest';
import { basisOf, createApplication } from '../../src/app/application';
import type { Dataset } from '../../src/domain/model';
import { commitImport, parseImport } from '../../src/features/import/preview';
import { createIndexedRepository } from '../../src/storage/indexed-db';
import type { Repository } from '../../src/storage/repository';
import { BANK_ID, BOOK_ID, makeBook, unwrap } from '../fixtures/book';
import { abortAfterWrite } from '../fixtures/idb-faults';
import { MAPPING, context, csv, previewOf } from '../fixtures/import';
import { IMPLEMENTATIONS, otherBook, uniqueDbName, withIncome } from '../fixtures/repository';

// FR-07 / TECH_SPEC §3.1, §4, §5.1 / USER_FLOW FLOW-05: an import commits as
// one snapshot+replace bound to the book AND revision its preview was built
// from, after re-checking the candidate digest. A refused preview, a stale
// preview, a changed candidate or a storage failure write nothing: the active
// book and the snapshot list stay exactly as they were. One failure per test.

const INCOME = '2026-10-17;income;200000;Operasional;Kas;Donasi;infak';
const EXPENSE = '2026-10-18;expense;50.000;Operasional;Bank;Pemeliharaan;sapu';

async function state(repo: Repository) {
  return { active: unwrap(await repo.load()), snapshots: unwrap(await repo.listSnapshots()) };
}

async function stored(repo: Repository): Promise<Dataset> {
  const loaded = unwrap(await repo.load());
  if (loaded === null) throw new Error('store empty');
  return loaded;
}

/** A repository holding makeBook at revision 1. */
async function seeded(create: (label: string) => Promise<Repository>, label: string): Promise<Repository> {
  const repo = await create(label);
  unwrap(await repo.commit(null, makeBook()));
  return repo;
}

describe.each(IMPLEMENTATIONS)('$name: commitImport', ({ create }) => {
  test('a valid preview commits once: revision+1, the imported entries, and a snapshot of the old book with trigger import', async () => {
    const repo = await seeded(create, 'import-ok');
    const before = await stored(repo);
    const preview = previewOf(csv(INCOME, EXPENSE), before);
    const saved = unwrap(await commitImport(repo, preview, preview.baseRevision));
    expect(saved.revision).toBe(2);
    expect({ ...saved, revision: preview.candidate.revision }).toEqual(preview.candidate);
    const snapshots = unwrap(await repo.listSnapshots());
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0]).toMatchObject({ trigger: 'import', sourceRevision: 1, bookId: BOOK_ID });
    expect(unwrap(await repo.readSnapshot(snapshots[0]?.id ?? ''))).toEqual(before);
  });

  test('a two-row batch with one invalid row produces no preview and therefore zero writes', async () => {
    const repo = await seeded(create, 'import-invalid-batch');
    const before = await state(repo);
    const result = parseImport(csv(INCOME, '2026-10-18;income;12,5;Operasional;Kas;Donasi;'), MAPPING, await stored(repo), context());
    expect(result).toMatchObject({ ok: false, error: { code: 'CSV_INVALID' } });
    expect(await state(repo)).toEqual(before);
  });

  test('the same file imported a second time is refused as a duplicate and the book is unchanged', async () => {
    const repo = await seeded(create, 'import-duplicate');
    const text = csv(INCOME, EXPENSE);
    const first = previewOf(text, await stored(repo));
    unwrap(await commitImport(repo, first, first.baseRevision));
    const before = await state(repo);
    const again = parseImport(text, MAPPING, await stored(repo), context(1));
    expect(again).toMatchObject({ ok: false, error: { code: 'DUPLICATE_COMMAND' } });
    expect(again.ok ? '' : again.error.message).toContain('sudah pernah diimpor');
    expect(await state(repo)).toEqual(before);
  });

  test('a preview made before another write (revision moved) is refused as stale without writing', async () => {
    const repo = await seeded(create, 'import-stale-revision');
    const preview = previewOf(csv(INCOME), await stored(repo));
    unwrap(await repo.commit(1, withIncome(await stored(repo), 9, 5_000)));
    const before = await state(repo);
    expect(await commitImport(repo, preview, preview.baseRevision)).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
    expect(await state(repo)).toEqual(before);
  });

  test('a preview made for a book that was since replaced by another book is refused as stale', async () => {
    const repo = await seeded(create, 'import-stale-book');
    const preview = previewOf(csv(INCOME), await stored(repo));
    unwrap(await repo.replace(1, otherBook(), { expectedBookId: BOOK_ID, trigger: 'restore' }));
    // The other book now also sits at a revision the preview might name; only book + revision together pass.
    const before = await state(repo);
    expect(await commitImport(repo, { ...preview, baseRevision: 2 }, 2)).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
    expect(await state(repo)).toEqual(before);
  });

  test('an expected revision other than the preview base is refused before storage is touched', async () => {
    const repo = await seeded(create, 'import-expected-mismatch');
    const before = await state(repo);
    const preview = previewOf(csv(INCOME), await stored(repo));
    expect(await commitImport(repo, preview, preview.baseRevision + 1)).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
    expect(await state(repo)).toEqual(before);
  });

  test('a candidate changed after the preview (digest mismatch) is refused without writing', async () => {
    const repo = await seeded(create, 'import-digest');
    const before = await state(repo);
    const preview = previewOf(csv(INCOME), await stored(repo));
    const tampered = { ...preview, candidate: { ...preview.candidate, book: { ...preview.candidate.book, name: 'Masjid Lain' } } };
    const result = await commitImport(repo, tampered, tampered.baseRevision);
    expect(result).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fields: { candidateDigest: expect.any(String) as string } } });
    expect(await state(repo)).toEqual(before);
  });
});

describe('IndexedDB failure during the import transaction', () => {
  test('a commit-time abort leaves the old book and no snapshot', async () => {
    const name = uniqueDbName('import-abort');
    const healthy = await createIndexedRepository(name);
    unwrap(await healthy.commit(null, makeBook()));
    const before = await state(healthy);
    const faulty = await createIndexedRepository(name, { transaction: abortAfterWrite('datasets', () => new DOMException('quota', 'QuotaExceededError')) });
    const preview = previewOf(csv(INCOME), await stored(healthy));
    expect(await commitImport(faulty, preview, preview.baseRevision)).toMatchObject({ ok: false, error: { code: 'STORAGE_FAILED' } });
    expect(await state(healthy)).toEqual(before);
  });
});

describe.each(IMPLEMENTATIONS)('$name: Application.importCsv', ({ create }) => {
  async function app(label: string) {
    const repo = await seeded(create, label);
    const application = createApplication(repo);
    const loaded = unwrap(await application.load());
    if (loaded === null) throw new Error('empty');
    return { repo, application, loaded };
  }

  test('imports through the facade bound to the basis the preview was built from', async () => {
    const { repo, application, loaded } = await app('facade-import');
    const preview = previewOf(csv(INCOME), loaded);
    const saved = unwrap(await application.importCsv(preview, basisOf(loaded), { warningsConfirmed: false }));
    expect(saved.revision).toBe(2);
    expect(await stored(repo)).toEqual(saved);
  });

  test('a retry of a confirmation that already succeeded returns the book without a second write', async () => {
    const { repo, application, loaded } = await app('facade-retry');
    const preview = previewOf(csv(INCOME), loaded);
    const first = unwrap(await application.importCsv(preview, basisOf(loaded), { warningsConfirmed: false }));
    const second = unwrap(await application.importCsv(preview, basisOf(loaded), { warningsConfirmed: false }));
    expect(second).toEqual(first);
    expect((await stored(repo)).revision).toBe(2);
    expect(unwrap(await repo.listSnapshots())).toHaveLength(1);
  });

  test('a preview with warnings is refused until the operator confirms them, then imports', async () => {
    const { repo, application, loaded } = await app('facade-warnings');
    const firstPreview = previewOf(csv(INCOME), loaded);
    const afterFirst = unwrap(await application.importCsv(firstPreview, basisOf(loaded), { warningsConfirmed: false }));
    const similar = previewOf(csv(INCOME.replace('infak', 'infak lagi')), afterFirst, 1);
    expect(similar.warnings).toHaveLength(1);
    const before = await state(repo);
    const refused = await application.importCsv(similar, basisOf(afterFirst), { warningsConfirmed: false });
    expect(refused).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fields: { warnings: expect.any(String) as string } } });
    expect(await state(repo)).toEqual(before);
    expect(unwrap(await application.importCsv(similar, basisOf(afterFirst), { warningsConfirmed: true })).revision).toBe(3);
  });

  test('a basis that is not the facade book is refused as stale without writing', async () => {
    const { repo, application, loaded } = await app('facade-stale');
    const preview = previewOf(csv(INCOME), loaded);
    unwrap(await application.post({
      kind: 'income', id: '00000000-0000-4000-8000-00000000a001', commandId: '00000000-0000-4000-8000-00000000a002', date: '2026-10-17',
      categoryId: loaded.categories[0]?.id ?? '', publicNote: '', privateNote: '', createdAt: '2026-10-17T00:00:00.000Z',
      postings: [{ fundId: loaded.funds[0]?.id ?? '', accountId: loaded.accounts[0]?.id ?? '', amount: 1_000 }],
    }, basisOf(loaded)));
    const before = await state(repo);
    expect(await application.importCsv(preview, basisOf(loaded), { warningsConfirmed: false })).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
    expect(await state(repo)).toEqual(before);
  });

  test('a basis that differs from the preview base is refused as stale', async () => {
    const { application, loaded } = await app('facade-basis-preview');
    const preview = previewOf(csv(INCOME), { ...loaded, revision: 0 });
    expect(await application.importCsv(preview, basisOf(loaded), { warningsConfirmed: false })).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
  });
});

describe.each(IMPLEMENTATIONS)('$name: corrected re-import after restoring the import snapshot', ({ create }) => {
  test('restoring the "Sebelum impor CSV" snapshot lets the same file be imported again with a corrected mapping', async () => {
    const repo = await seeded(create, 'import-corrected');
    const first = previewOf(csv(INCOME), await stored(repo));
    const imported = unwrap(await commitImport(repo, first, first.baseRevision));
    const [snapshot] = unwrap(await repo.listSnapshots());
    if (snapshot === undefined) throw new Error('no snapshot');
    expect(snapshot.trigger).toBe('import');
    const restored = unwrap(await repo.restoreSnapshot(snapshot.id, imported.revision, { expectedBookId: BOOK_ID }));
    const corrected = parseImport(csv(INCOME), { ...MAPPING, publicNote: '' }, restored, context(1, { masters: { accounts: { kas: BANK_ID } } }));
    if (!corrected.ok) throw new Error(corrected.error.message);
    const saved = unwrap(await commitImport(repo, corrected.value, corrected.value.baseRevision));
    const added = saved.entries.at(-1);
    expect(added?.postings[0]?.accountId).toBe(BANK_ID);
    expect(added?.publicNote).toBe('');
    expect(saved.entries.filter((entry) => entry.kind === 'income')).toHaveLength(1);
  });
});
