import { auditFor, duplicateCommand, finalize, priorCommand } from './command-support';
import { fail, ok, type Result } from './errors';
import { NAME_MAX } from './limits';
import type { Category, Dataset, Id, Master } from './model';
import { textLength } from './primitives';

// Master commands (TECH_SPEC §2.2): masters are never hard deleted; archiving
// blocks new input while history keeps its names. Like every command these are
// pure, never mutate their input and never change `revision`.
//
// - addMaster records `add_master` (TECH_SPEC §2.2 v0.3) and archiveMaster
//   records `archive_master`, both atomically with the change, with reason
//   `<collection>:<id>` and no entryIds. The add audit id is the master id
//   (T02 ruling: an audit id reuses the id of what the command creates).
// - Idempotency is by commandId like every command: the same command with the
//   same content returns the same object; anything else is DUPLICATE_COMMAND.
// - Names are unique per collection (case and outer spaces ignored), so a name
//   always identifies one master (CSV mapping, T07).
// - The last active fund, account, or income/expense category cannot be
//   archived, so a new entry stays possible.

export type MasterCollection = 'funds' | 'accounts' | 'categories';

interface AddMasterBase { id: Id; name: string; commandId: Id; at: string }

export type AddMasterInput =
  | (AddMasterBase & { collection: 'funds' | 'accounts' })
  | (AddMasterBase & { collection: 'categories'; kind: Category['kind'] });

export interface ArchiveMasterInput {
  collection: MasterCollection; masterId: Id; id: Id; commandId: Id; at: string;
}

const LABEL: Record<MasterCollection, string> = { funds: 'Dana', accounts: 'Akun', categories: 'Kategori' };

function normalized(name: string): string {
  return name.trim().toLocaleLowerCase('id-ID');
}

function listOf(data: Dataset, collection: MasterCollection): readonly (Master | Category)[] {
  return data[collection];
}

function newMaster(input: AddMasterInput): Master | Category {
  const base = { id: input.id, name: input.name.trim(), archived: false };
  return input.collection === 'categories' ? { ...base, kind: input.kind } : base;
}

function withMaster(data: Dataset, input: AddMasterInput, master: Master | Category): Dataset {
  if (input.collection === 'categories') return { ...data, categories: [...data.categories, master as Category] };
  return { ...data, [input.collection]: [...data[input.collection], master] };
}

function checkName(data: Dataset, input: AddMasterInput): Result<null> {
  const length = textLength(input.name.trim());
  if (length < 1 || length > NAME_MAX) {
    return fail('VALIDATION_ERROR', `Nama ${LABEL[input.collection].toLowerCase()} wajib 1–${String(NAME_MAX)} karakter.`, { name: `Wajib 1–${String(NAME_MAX)} karakter.` });
  }
  if (listOf(data, input.collection).some((master) => normalized(master.name) === normalized(input.name))) {
    return fail('VALIDATION_ERROR', `${LABEL[input.collection]} dengan nama ini sudah ada.`, { name: 'Nama sudah dipakai.' });
  }
  return ok(null);
}

function sameMaster(stored: Master | Category | undefined, master: Master | Category): boolean {
  if (stored?.name !== master.name) return false;
  return 'kind' in master ? 'kind' in stored && stored.kind === master.kind : !('kind' in stored);
}

export function addMaster(data: Dataset, input: AddMasterInput): Result<Dataset> {
  const master = newMaster(input);
  const audit = auditFor('add_master', input.id, input.at, [], `${input.collection}:${input.id}`, input.commandId);
  const existing = listOf(data, input.collection).find((item) => item.id === input.id);
  const prior = priorCommand(data, input.commandId, audit, []);
  if (prior === 'same') return sameMaster(existing, master) ? ok(data) : duplicateCommand();
  if (prior === 'conflict') return duplicateCommand();
  if (existing !== undefined) return duplicateCommand('id');
  const name = checkName(data, input);
  if (!name.ok) return name;
  const next = withMaster(data, input, master);
  return finalize({ ...next, auditEvents: [...next.auditEvents, audit] }, new Map(), 'write');
}

function isLastActive(data: Dataset, collection: MasterCollection, target: Master | Category): boolean {
  const peers = listOf(data, collection).filter((master) => !master.archived && master.id !== target.id
    && (collection !== 'categories' || (master as Category).kind === (target as Category).kind));
  return peers.length === 0;
}

function archived(data: Dataset, collection: MasterCollection, masterId: Id): Dataset {
  const flag = <T extends Master>(master: T): T => (master.id === masterId ? { ...master, archived: true } : master);
  if (collection === 'categories') return { ...data, categories: data.categories.map(flag) };
  return { ...data, [collection]: data[collection].map(flag) };
}

export function archiveMaster(data: Dataset, input: ArchiveMasterInput): Result<Dataset> {
  const audit = auditFor('archive_master', input.id, input.at, [], `${input.collection}:${input.masterId}`, input.commandId);
  const prior = priorCommand(data, input.commandId, audit, []);
  if (prior === 'same') return ok(data);
  if (prior === 'conflict') return duplicateCommand();
  const target = listOf(data, input.collection).find((master) => master.id === input.masterId);
  if (target === undefined) {
    return fail('INVALID_REFERENCE', `${LABEL[input.collection]} tidak ditemukan.`, { masterId: 'Tidak ditemukan.' });
  }
  if (target.archived) {
    return fail('VALIDATION_ERROR', `${LABEL[input.collection]} ini sudah diarsipkan.`, { masterId: 'Sudah diarsipkan.' });
  }
  if (isLastActive(data, input.collection, target)) {
    return fail('VALIDATION_ERROR', `${LABEL[input.collection]} aktif terakhir tidak dapat diarsipkan; tambahkan penggantinya dahulu.`, { masterId: 'Aktif terakhir.' });
  }
  const next = archived(data, input.collection, input.masterId);
  return finalize({ ...next, auditEvents: [...next.auditEvents, audit] }, new Map(), 'write');
}
