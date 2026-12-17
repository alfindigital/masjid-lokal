import type { Dataset, Master } from '../../domain/model';
import { SelectField, TextField, type Option, type SummaryItem } from '../../ui/fields';
import { ArrowDownLeftIcon, ArrowLeftRightIcon, ArrowUpRightIcon } from '../../ui/icons';
import type { DraftField, EntryChoice, EntryDraft, FieldErrors } from './entry-draft';

// Fields of one income/expense/transfer, shared by the entry form and the
// correction dialog (DESIGN_SPEC §3: jenis → tanggal → nominal → dana/akun →
// kategori → keterangan publik; internal notes in a separate section).
// Only active masters are offered; archived ones stay readable in history.

export const KIND_CHOICES: readonly { kind: EntryChoice; label: string }[] = [
  { kind: 'income', label: 'Uang masuk' },
  { kind: 'expense', label: 'Uang keluar' },
  { kind: 'transfer', label: 'Pindahkan dana' },
];

export const FIELD_LABELS: Record<DraftField, string> = {
  kind: 'Jenis catatan', date: 'Tanggal transaksi', amount: 'Nominal', fundId: 'Dana', accountId: 'Akun',
  toFundId: 'Dana tujuan', toAccountId: 'Akun tujuan', categoryId: 'Kategori',
  publicNote: 'Keterangan publik (opsional)', privateNote: 'Catatan internal (opsional)', reason: 'Alasan pemindahan',
};

function labelOf(field: DraftField, kind: EntryChoice): string {
  if (kind === 'transfer' && field === 'fundId') return 'Dana asal';
  if (kind === 'transfer' && field === 'accountId') return 'Akun asal';
  return FIELD_LABELS[field];
}

function options(list: readonly Master[]): Option[] {
  return list.filter((item) => !item.archived).map((item) => ({ value: item.id, label: item.name }));
}

/** Error summary items in field order, each linked to its field. */
export function summaryItems(prefix: string, kind: EntryChoice, errors: FieldErrors): SummaryItem[] {
  return (Object.keys(FIELD_LABELS) as DraftField[]).flatMap((field) => {
    const message = errors[field];
    return message === undefined ? [] : [{ fieldId: `${prefix}-${field}`, text: `${labelOf(field, kind)}: ${message}` }];
  });
}

interface KindChoiceProps { prefix: string; legend: string; kind: EntryChoice; onChange: (kind: EntryChoice) => void }

function ChoiceIcon({ kind }: { kind: EntryChoice }) {
  if (kind === 'income') return <ArrowDownLeftIcon />;
  if (kind === 'expense') return <ArrowUpRightIcon />;
  return <ArrowLeftRightIcon />;
}

export function KindChoice({ prefix, legend, kind, onChange }: KindChoiceProps) {
  return (
    <fieldset className="choice">
      <legend>{legend}</legend>
      <div className="choice-track">
        {KIND_CHOICES.map((choice) => (
          <div className={`choice-item choice-${choice.kind}`} key={choice.kind}>
            <input
              id={`${prefix}-kind-${choice.kind}`}
              type="radio"
              name={`${prefix}-kind`}
              value={choice.kind}
              checked={kind === choice.kind}
              onChange={() => { onChange(choice.kind); }}
            />
            <label htmlFor={`${prefix}-kind-${choice.kind}`}>
              <ChoiceIcon kind={choice.kind} />
              <span>{choice.label}</span>
            </label>
          </div>
        ))}
      </div>
    </fieldset>
  );
}

interface EntryFieldsProps {
  prefix: string;
  data: Dataset;
  draft: EntryDraft;
  errors: FieldErrors;
  onChange: (patch: Partial<EntryDraft>) => void;
}

export function EntryFields({ prefix, data, draft, errors, onChange }: EntryFieldsProps) {
  const id = (field: DraftField) => `${prefix}-${field}`;
  const funds = options(data.funds);
  const accounts = options(data.accounts);
  const select = (field: 'fundId' | 'accountId' | 'toFundId' | 'toAccountId' | 'categoryId', list: Option[]) => (
    <SelectField id={id(field)} label={labelOf(field, draft.kind)} value={draft[field]} options={list} error={errors[field]}
      onChange={(value) => { onChange({ [field]: value }); }} />
  );
  const categories = data.categories.filter((category) => category.kind === draft.kind);
  return (
    <>
      <TextField id={id('date')} label={FIELD_LABELS.date} type="date" value={draft.date} required error={errors.date}
        onChange={(date) => { onChange({ date }); }} />
      <div className="field-amount">
        <TextField id={id('amount')} label={FIELD_LABELS.amount} inputMode="numeric" value={draft.amount} required error={errors.amount}
          hint="Rupiah tanpa koma, contoh 200000 atau 200.000." onChange={(amount) => { onChange({ amount }); }} />
      </div>
      <div className="field-row">
        {select('fundId', funds)}
        {select('accountId', accounts)}
      </div>
      {draft.kind === 'transfer' ? (
        <>
          <div className="field-row">
            {select('toFundId', funds)}
            {select('toAccountId', accounts)}
          </div>
          <TextField id={id('reason')} label={FIELD_LABELS.reason} value={draft.reason} required multiline error={errors.reason}
            hint="Wajib. Alasan tidak masuk laporan publik." onChange={(reason) => { onChange({ reason }); }} />
        </>
      ) : select('categoryId', options(categories))}
      <TextField id={id('publicNote')} label={FIELD_LABELS.publicNote} value={draft.publicNote} error={errors.publicNote}
        hint="Tampil di laporan, maksimal 250 karakter." onChange={(publicNote) => { onChange({ publicNote }); }} />
      <fieldset className="internal">
        <legend>Khusus pengurus</legend>
        <TextField id={id('privateNote')} label={FIELD_LABELS.privateNote} value={draft.privateNote} multiline error={errors.privateNote}
          hint="Tidak masuk laporan publik, maksimal 500 karakter." onChange={(privateNote) => { onChange({ privateNote }); }} />
      </fieldset>
    </>
  );
}
