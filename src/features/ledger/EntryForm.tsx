import { useId, useRef, useState, type SubmitEvent } from 'react';
import { basisOf, type Basis } from '../../app/application';
import { newId, nowIso, todayIn } from '../../app/boundary';
import type { Result } from '../../domain/errors';
import type { Dataset, PostInput } from '../../domain/model';
import { ConfirmDialog } from '../../ui/ConfirmDialog';
import { errorCopy } from '../../ui/error-copy';
import { FormAlert, type SummaryItem } from '../../ui/fields';
import { formatDate, formatRupiah } from '../../ui/format';
import { StatusBanner } from '../../ui/StatusBanner';
import {
  draftToInput, initialDraft, normalizeDraft, withKind, type EntryChoice, type EntryDraft, type EntryIds,
} from './entry-draft';
import { draftFailure, failureOf, NO_FAILURE, type Failure } from './failure';
import { EntryFields, KIND_CHOICES, KindChoice, summaryItems } from './EntryFields';
import { capacityNotice, entryWarnings } from './ledger-view';
import { yieldToPaint } from '../../ui/yield';

// FLOW-01 record: validate → confirm future date / negative balance → commit
// through the facade → show the result. The form keeps its text until the
// commit succeeded; ids are created once per submission and reused on retry,
// so a double tap or retry after a failure never posts twice.

export interface EntryState { draft: EntryDraft; ids: EntryIds | null }

export function newEntryState(data: Dataset, kind: EntryChoice): EntryState {
  return { draft: initialDraft(data, kind, todayIn(data.book.timeZone)), ids: null };
}

/** After success: keep kind, date and selections for the next entry; clear amount and notes. */
function nextEntryState(state: EntryState): EntryState {
  return { draft: { ...state.draft, amount: '', publicNote: '', privateNote: '', reason: '' }, ids: null };
}

function savedMessage(input: PostInput): string {
  const kind = KIND_CHOICES.find((choice) => choice.kind === input.kind)?.label ?? '';
  const amount = Math.abs(input.postings[0].amount);
  return `Catatan tersimpan: ${kind} ${formatRupiah(amount)}, ${formatDate(input.date)}.`;
}

interface EntryFormProps {
  data: Dataset;
  state: EntryState;
  onState: (state: EntryState) => void;
  onPost: (input: PostInput, basis: Basis) => Promise<Result<Dataset>>;
  onReload: () => Promise<Result<Dataset | null>>;
}

export function EntryForm({ data, state, onState, onPost, onReload }: EntryFormProps) {
  const prefix = useId();
  const [failure, setFailure] = useState<Failure>(NO_FAILURE);
  const [status, setStatus] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<{ input: PostInput; messages: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  // Mirrors state.ids synchronously: a second tap in the same task must reuse them.
  const pendingIds = useRef<EntryIds | null>(null);
  const draft = normalizeDraft(state.draft, data);
  const capacity = capacityNotice(data);

  async function save(input: PostInput): Promise<void> {
    busyRef.current = true;
    setBusy(true);
    await yieldToPaint();
    const result = await onPost(input, basisOf(data));
    busyRef.current = false;
    setBusy(false);
    if (!result.ok) {
      setFailure(failureOf(result.error, draft.kind));
      return;
    }
    pendingIds.current = null;
    setFailure(NO_FAILURE);
    setStatus(savedMessage(input));
    onState(nextEntryState({ draft, ids: null }));
  }

  function submit(event: SubmitEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (busyRef.current || !capacity.intakeOpen) return;
    const ids = state.ids ?? pendingIds.current ?? { id: newId(), commandId: newId(), createdAt: nowIso() };
    pendingIds.current = ids;
    if (state.ids === null) onState({ draft, ids });
    const input = draftToInput(draft, ids);
    if (!input.ok) {
      setStatus(null);
      setFailure(draftFailure(input.error));
      return;
    }
    const messages = entryWarnings(data, input.value, todayIn(data.book.timeZone));
    if (messages.length > 0) {
      setWarnings({ input: input.value, messages });
      return;
    }
    void save(input.value);
  }

  async function reload(): Promise<void> {
    const result = await onReload();
    if (result.ok) {
      setFailure(NO_FAILURE);
      setStatus('Buku dimuat ulang. Periksa isian, lalu simpan lagi.');
    } else {
      setFailure({ ...NO_FAILURE, message: errorCopy(result.error) });
    }
  }

  const change = (patch: Partial<EntryDraft>) => { onState({ ...state, draft: { ...draft, ...patch } }); };
  const items: SummaryItem[] = [
    ...summaryItems(prefix, draft.kind, failure.fields),
    ...failure.general.map((text) => ({ fieldId: null, text })),
  ];

  return (
    <section className="panel entry-page" aria-labelledby={`${prefix}-heading`}>
      <h2 id={`${prefix}-heading`}>Catat</h2>
      <StatusBanner message={status} />
      {capacity.message === null ? null : <p className="banner banner-warning" id={`${prefix}-capacity`}>{capacity.message}</p>}
      <form noValidate onSubmit={submit} className="form">
        <FormAlert message={failure.message} items={items}>
          {failure.stale ? <button type="button" className="button-secondary" onClick={() => { void reload(); }}>Muat ulang buku</button> : null}
        </FormAlert>
        <KindChoice prefix={prefix} legend="Jenis catatan" kind={draft.kind} onChange={(kind) => { onState({ ...state, draft: withKind(draft, data, kind) }); }} />
        <EntryFields prefix={prefix} data={data} draft={draft} errors={failure.fields} onChange={change} />
        <div className="bottom-dock">
          <button type="submit" className="button-primary" disabled={busy || !capacity.intakeOpen}
            aria-describedby={capacity.intakeOpen ? undefined : `${prefix}-capacity`}>
            {busy ? 'Menyimpan…' : 'Simpan catatan'}
          </button>
        </div>
      </form>
      {warnings === null ? null : (
        <ConfirmDialog
          title="Periksa sebelum menyimpan"
          confirmLabel="Simpan tetap"
          onCancel={() => { setWarnings(null); }}
          onConfirm={() => {
            const pending = warnings.input;
            setWarnings(null);
            void save(pending);
          }}
        >
          <ul>{warnings.messages.map((message) => <li key={message}>{message}</li>)}</ul>
        </ConfirmDialog>
      )}
    </section>
  );
}
