import { adjustOpening } from '../../src/domain/adjustments';
import { postEntry } from '../../src/domain/commands';
import { addMaster, archiveMaster } from '../../src/domain/masters';
import type { Dataset } from '../../src/domain/model';
import type { RestoreStamp } from '../../src/features/backup/restore';
import { cashInput, goldenBook, opCash, openingAdjustment, testUuid, unwrap } from './book';

// Backup fixtures (T06). `richBook` exercises every Dataset field a backup must
// carry: public and private notes, transfer and correction reasons, an opening
// adjustment, an added and an archived master and every audit action the
// commands produce. Built through domain commands only.

export const APP_VERSION_FIXTURE = '0.1.0';
export const EXPORTED_AT = '2026-10-23T10:00:00.000Z';

/** Golden book plus notes, an opening adjustment and master add/archive (revision 0). */
export function richBook(): Dataset {
  let data = goldenBook();
  data = unwrap(postEntry(data, {
    ...cashInput('income', 7, '2026-10-21', opCash(150_000)),
    publicNote: 'Kotak Jumat "pekan 3"', privateNote: 'Titipan Pak RT <b>tunai</b>\nbaris kedua',
  }));
  data = unwrap(adjustOpening(data, openingAdjustment(1_200_000)));
  data = unwrap(addMaster(data, { collection: 'funds', id: testUuid(0x0b1), name: 'Ramadan', commandId: testUuid(0x2b1), at: '2026-10-21T05:00:00.000Z' }));
  data = unwrap(archiveMaster(data, { collection: 'funds', masterId: testUuid(0x0b1), id: testUuid(0x0b2), commandId: testUuid(0x2b2), at: '2026-10-21T06:00:00.000Z' }));
  return data;
}

/** A persisted copy: the repository assigns revision ≥ 1. */
export function persisted(data: Dataset, revision: number): Dataset {
  return { ...data, revision };
}

/** Ids and time of one restore confirmation, as the UI boundary would create them. */
export function restoreStamp(n = 0): RestoreStamp {
  return { auditId: testUuid(0x7000 + n), commandId: testUuid(0x7100 + n), at: '2026-10-24T08:00:00.000Z' };
}
