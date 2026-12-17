import { useId, useRef, useState, type SubmitEvent } from 'react';
import { newId, nowIso } from '../../app/boundary';
import type { Result } from '../../domain/errors';
import type { MasterCollection } from '../../domain/masters';
import type { Category, Dataset, Id, Master } from '../../domain/model';
import { errorCopy } from '../../ui/error-copy';
import { SelectField, TextField } from '../../ui/fields';
import { useDirtySource } from '../status/dirty';
import { yieldToPaint } from '../../ui/yield';

// One master list (Dana / Akun / Kategori) with its add form. Archiving is
// requested here and confirmed by the parent; masters are never deleted.

/** Created once per submission and reused on retry (idempotent commandId). */
export interface AddIds { id: Id; commandId: Id; at: string }

export const NOUN: Record<MasterCollection, string> = { funds: 'dana', accounts: 'akun', categories: 'kategori' };

const KIND_OPTIONS = [{ value: 'income', label: 'Uang masuk' }, { value: 'expense', label: 'Uang keluar' }] as const;

interface MasterSectionProps {
  collection: MasterCollection;
  title: string;
  items: readonly (Master | Category)[];
  onAdd: (ids: AddIds, name: string, kind: Category['kind']) => Promise<Result<Dataset>>;
  onArchive: (master: Master) => void;
  onStatus: (message: string) => void;
}

function kindLabel(item: Master | Category): string | null {
  if (!('kind' in item)) return null;
  return item.kind === 'income' ? 'Uang masuk' : 'Uang keluar';
}

export function MasterSection({ collection, title, items, onAdd, onArchive, onStatus }: MasterSectionProps) {
  const prefix = useId();
  const noun = NOUN[collection];
  const [name, setName] = useState('');
  const [kind, setKind] = useState<Category['kind']>('income');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pendingIds = useRef<AddIds | null>(null);
  useDirtySource(name.trim() !== '');

  async function submit(event: SubmitEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (busy) return;
    pendingIds.current ??= { id: newId(), commandId: newId(), at: nowIso() };
    setBusy(true);
    await yieldToPaint();
    const result = await onAdd(pendingIds.current, name, kind);
    setBusy(false);
    if (!result.ok) {
      setError(result.error.fields?.['name'] ?? errorCopy(result.error));
      return;
    }
    pendingIds.current = null;
    setError(null);
    onStatus(`${noun[0]?.toUpperCase() ?? ''}${noun.slice(1)} ${name.trim()} ditambahkan.`);
    setName('');
  }

  return (
    <section className="panel" aria-labelledby={`${prefix}-title`}>
      <h2 id={`${prefix}-title`}>{title}</h2>
      <ul aria-label={`Daftar ${noun}`} className="masters">
        {items.map((item) => (
          <li key={item.id}>
            <span className="master-meta">
              <span className="master-name">{item.name}</span>
              {kindLabel(item) === null ? null : <span className="muted"> · {kindLabel(item)}</span>}
              <span className="muted"> · {item.archived ? 'Diarsipkan' : 'Aktif'}</span>
            </span>
            {item.archived ? null : (
              <button type="button" className="button-secondary" aria-label={`Arsipkan ${noun} ${item.name}`} onClick={() => { onArchive(item); }}>
                Arsipkan
              </button>
            )}
          </li>
        ))}
      </ul>
      <form noValidate className="form form-inline" onSubmit={(event) => { void submit(event); }}>
        {error === null ? null : <p role="alert" className="form-alert">{error}</p>}
        <TextField id={`${prefix}-name`} label={`Nama ${noun} baru`} value={name} required error={error ?? undefined} onChange={setName} />
        {collection === 'categories' ? (
          <SelectField id={`${prefix}-kind`} label="Jenis kategori" value={kind} options={KIND_OPTIONS}
            onChange={(value) => { setKind(value === 'expense' ? 'expense' : 'income'); }} />
        ) : null}
        <button type="submit" className="button-primary" disabled={busy}>{`Tambah ${noun}`}</button>
      </form>
    </section>
  );
}
