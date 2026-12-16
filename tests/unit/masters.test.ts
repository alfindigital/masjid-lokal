import { describe, expect, test } from 'vitest';
import { postEntry } from '../../src/domain/commands';
import { addMaster, archiveMaster, type AddMasterInput, type ArchiveMasterInput } from '../../src/domain/masters';
import type { Dataset } from '../../src/domain/model';
import { validateDataset } from '../../src/domain/validate';
import {
  BANK_ID, BUILDING_ID, CASH_ID, DONATION_ID, MAINTENANCE_ID, OPERATIONAL_ID, cashInput, makeBook, opCash, testUuid, unwrap,
} from '../fixtures/book';

// Master add/archive commands (TECH_SPEC §2.2: archive blocks new input, history
// stays readable; no hard delete). Left to T04 by T02.

const AT = '2026-10-05T01:00:00.000Z';

function addInput(overrides: Partial<AddMasterInput> = {}): AddMasterInput {
  return { collection: 'categories', id: testUuid(0x050), name: 'Infak', kind: 'income', commandId: testUuid(0x240), at: AT, ...overrides };
}

function archiveInput(overrides: Partial<ArchiveMasterInput> = {}): ArchiveMasterInput {
  return { collection: 'categories', masterId: DONATION_ID, id: testUuid(0x150), commandId: testUuid(0x250), at: AT, ...overrides };
}

function withInfak(): Dataset {
  return unwrap(addMaster(makeBook(), addInput()));
}

describe('addMaster', () => {
  test('adds an active income category with a trimmed name', () => {
    const data = unwrap(addMaster(makeBook(), addInput({ name: '  Infak  ' })));
    expect(data.categories.at(-1)).toEqual({ id: testUuid(0x050), name: 'Infak', archived: false, kind: 'income' });
  });

  test('adds a fund and an account', () => {
    const fund = unwrap(addMaster(makeBook(), { collection: 'funds', id: testUuid(0x051), name: 'Zakat', commandId: testUuid(0x241), at: AT }));
    expect(fund.funds.at(-1)).toEqual({ id: testUuid(0x051), name: 'Zakat', archived: false });
    const account = unwrap(addMaster(makeBook(), { collection: 'accounts', id: testUuid(0x052), name: 'Bank Syariah', commandId: testUuid(0x242), at: AT }));
    expect(account.accounts.at(-1)).toEqual({ id: testUuid(0x052), name: 'Bank Syariah', archived: false });
  });

  test('does not mutate the input dataset', () => {
    const data = makeBook();
    const before = structuredClone(data);
    unwrap(addMaster(data, addInput()));
    expect(data).toEqual(before);
  });

  test('an identical retry returns the same dataset object (double tap)', () => {
    const once = withInfak();
    const twice = addMaster(once, addInput());
    expect(twice.ok && twice.value).toBe(once);
  });

  test('the same id with a different name is DUPLICATE_COMMAND', () => {
    expect(addMaster(withInfak(), addInput({ name: 'Sedekah' }))).toMatchObject({ ok: false, error: { code: 'DUPLICATE_COMMAND' } });
  });

  test('an empty name is rejected on field name', () => {
    expect(addMaster(makeBook(), addInput({ name: '   ' }))).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fields: { name: expect.any(String) as string } } });
  });

  test('a name over 100 characters is rejected', () => {
    expect(addMaster(makeBook(), addInput({ name: 'x'.repeat(101) }))).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fields: { name: expect.any(String) as string } } });
  });

  test('a duplicate name in the same collection is rejected, ignoring case and spaces', () => {
    expect(addMaster(makeBook(), addInput({ name: ' donasi ' }))).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fields: { name: 'Nama sudah dipakai.' } } });
  });

  test('the same name in another collection is allowed', () => {
    expect(addMaster(makeBook(), { collection: 'funds', id: testUuid(0x053), name: 'Kas', commandId: testUuid(0x243), at: AT }).ok).toBe(true);
  });

  test('a non-UUID id is rejected', () => {
    expect(addMaster(makeBook(), addInput({ id: 'not-a-uuid' })).ok).toBe(false);
  });
});

describe('master audit events (TECH_SPEC §2.2 v0.3: audit atomic with the command)', () => {
  test('addMaster appends exactly one add_master audit event', () => {
    const before = makeBook();
    const data = unwrap(addMaster(before, addInput()));
    expect(data.auditEvents).toHaveLength(before.auditEvents.length + 1);
    expect(data.auditEvents.at(-1)).toEqual({
      id: testUuid(0x050), at: AT, action: 'add_master', entryIds: [], reason: `categories:${testUuid(0x050)}`, commandId: testUuid(0x240),
    });
  });

  test('archiveMaster appends exactly one archive_master audit event', () => {
    const before = withInfak();
    const data = unwrap(archiveMaster(before, archiveInput()));
    expect(data.auditEvents).toHaveLength(before.auditEvents.length + 1);
    expect(data.auditEvents.at(-1)?.action).toBe('archive_master');
  });

  test('a failed addMaster appends no audit event and changes nothing', () => {
    const before = makeBook();
    expect(addMaster(before, addInput({ name: ' ' })).ok).toBe(false);
    expect(before.auditEvents).toHaveLength(makeBook().auditEvents.length);
  });

  test('an identical addMaster retry adds no second audit event', () => {
    const once = withInfak();
    const twice = unwrap(addMaster(once, addInput()));
    expect(twice.auditEvents.filter((event) => event.action === 'add_master')).toHaveLength(1);
  });

  test('the same command id with a different name is DUPLICATE_COMMAND', () => {
    expect(addMaster(withInfak(), addInput({ name: 'Sedekah', id: testUuid(0x054) }))).toMatchObject({ ok: false, error: { code: 'DUPLICATE_COMMAND' } });
  });

  test('a command id already used by another command is DUPLICATE_COMMAND', () => {
    const archived = unwrap(archiveMaster(withInfak(), archiveInput()));
    expect(addMaster(archived, addInput({ id: testUuid(0x055), name: 'Wakaf', commandId: testUuid(0x250) }))).toMatchObject({ ok: false, error: { code: 'DUPLICATE_COMMAND' } });
  });

  test('the validator accepts a dataset with add_master and archive_master events', () => {
    const data = unwrap(archiveMaster(withInfak(), archiveInput()));
    expect(validateDataset(structuredClone(data)).ok).toBe(true);
  });

  test('the validator still rejects an unknown audit action', () => {
    const data = withInfak();
    const auditEvents = data.auditEvents.map((event) => (event.action === 'add_master' ? { ...event, action: 'delete_master' } : event));
    expect(validateDataset({ ...data, auditEvents })).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
  });
});

describe('archiveMaster', () => {
  test('archives a category and records an archive_master audit event', () => {
    const data = unwrap(archiveMaster(withInfak(), archiveInput()));
    expect(data.categories.find((category) => category.id === DONATION_ID)?.archived).toBe(true);
    expect(data.auditEvents.at(-1)).toEqual({
      id: testUuid(0x150), at: AT, action: 'archive_master', entryIds: [], reason: `categories:${DONATION_ID}`, commandId: testUuid(0x250),
    });
  });

  test('history keeps the archived category readable', () => {
    const posted = unwrap(postEntry(withInfak(), cashInput('income', 2, '2026-10-17', opCash(200000))));
    const data = unwrap(archiveMaster(posted, archiveInput()));
    expect(data.entries.at(-1)?.categoryId).toBe(DONATION_ID);
    expect(data.categories.some((category) => category.id === DONATION_ID)).toBe(true);
  });

  test('an archived category cannot be used for a new entry', () => {
    const data = unwrap(archiveMaster(withInfak(), archiveInput()));
    expect(postEntry(data, cashInput('income', 2, '2026-10-17', opCash(200000)))).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
  });

  test('an identical retry returns the same dataset object', () => {
    const once = unwrap(archiveMaster(withInfak(), archiveInput()));
    const twice = archiveMaster(once, archiveInput());
    expect(twice.ok && twice.value).toBe(once);
  });

  test('the same command id for another master is DUPLICATE_COMMAND', () => {
    const once = unwrap(archiveMaster(withInfak(), archiveInput()));
    expect(archiveMaster(once, archiveInput({ masterId: MAINTENANCE_ID }))).toMatchObject({ ok: false, error: { code: 'DUPLICATE_COMMAND' } });
  });

  test('an unknown master is INVALID_REFERENCE', () => {
    expect(archiveMaster(makeBook(), archiveInput({ masterId: testUuid(0x0ee) }))).toMatchObject({ ok: false, error: { code: 'INVALID_REFERENCE' } });
  });

  test('an already archived master is rejected', () => {
    const once = unwrap(archiveMaster(withInfak(), archiveInput()));
    expect(archiveMaster(once, archiveInput({ id: testUuid(0x151), commandId: testUuid(0x251) }))).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
  });

  test('the last active income category cannot be archived', () => {
    expect(archiveMaster(makeBook(), archiveInput())).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fields: { masterId: expect.any(String) as string } } });
  });

  test('the last active expense category cannot be archived', () => {
    expect(archiveMaster(makeBook(), archiveInput({ masterId: MAINTENANCE_ID }))).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
  });

  test('the last active fund cannot be archived', () => {
    const one = unwrap(archiveMaster(makeBook(), archiveInput({ collection: 'funds', masterId: BUILDING_ID })));
    expect(archiveMaster(one, archiveInput({ collection: 'funds', masterId: OPERATIONAL_ID, id: testUuid(0x151), commandId: testUuid(0x251) })))
      .toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
  });

  test('the last active account cannot be archived', () => {
    const one = unwrap(archiveMaster(makeBook(), archiveInput({ collection: 'accounts', masterId: BANK_ID })));
    expect(archiveMaster(one, archiveInput({ collection: 'accounts', masterId: CASH_ID, id: testUuid(0x151), commandId: testUuid(0x251) })))
      .toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
  });

  test('does not mutate the input dataset', () => {
    const data = withInfak();
    const before = structuredClone(data);
    unwrap(archiveMaster(data, archiveInput()));
    expect(data).toEqual(before);
  });
});
