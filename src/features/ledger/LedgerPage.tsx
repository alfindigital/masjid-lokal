import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { Basis } from '../../app/application';
import type { Result } from '../../domain/errors';
import type { AdjustOpeningInput, CorrectInput, Dataset, Id } from '../../domain/model';
import { SelectField, TextField, type Option } from '../../ui/fields';
import { formatDate, formatRupiah, formatSignedRupiah } from '../../ui/format';
import { ArrowDownLeftIcon, ArrowLeftRightIcon, ArrowUpRightIcon, FlagIcon, LayersIcon, RotateCcwIcon, WalletIcon } from '../../ui/icons';
import { StatusBanner } from '../../ui/StatusBanner';
import { CorrectionDialog } from './CorrectionDialog';
import type { EntryChoice } from './entry-draft';
import { KIND_CHOICES } from './EntryFields';
import {
  balances, capacityNotice, entryCells, KIND_LABEL, LEDGER_PAGE_SIZE, ledgerRows, ledgerWindowFor, ledgerWindowText, masterName, type LedgerFilter, type LedgerRow,
} from './ledger-view';
import { OpeningAdjustmentDialog } from './OpeningAdjustmentDialog';

// Ringkasan (DESIGN_SPEC §3): quick actions, balances per account/fund and the
// ledger with date/fund/account filters. Corrections are labelled "Dikoreksi"
// with a link to their pair; the original always stays in the list.
// F5 (NFR-02): the list renders a window of the newest rows (100, then +100 per
// "Tampilkan lebih banyak"); a pair link outside the window widens it first.

interface LedgerPageProps {
  data: Dataset;
  onRecord: (kind: EntryChoice) => void;
  onCorrect: (input: CorrectInput, basis: Basis) => Promise<Result<Dataset>>;
  onAdjust: (input: AdjustOpeningInput, basis: Basis) => Promise<Result<Dataset>>;
  onReload: () => Promise<Result<Dataset | null>>;
}

type Dialog = { type: 'correct'; id: Id } | { type: 'opening'; id: Id } | null;

const BADGE: Partial<Record<LedgerRow['status'], string>> = { corrected: 'Dikoreksi', replacement: 'Pengganti' };
const PAIR_LABEL: Partial<Record<LedgerRow['status'], string>> = {
  corrected: 'Lihat pembalik', reversal: 'Lihat catatan asal', replacement: 'Lihat catatan asal',
};

function amountText(row: LedgerRow): string {
  return row.kind === 'adjustment' || row.kind === 'reversal' ? formatSignedRupiah(row.amount) : formatRupiah(row.amount);
}

function focusEntry(id: Id): void {
  document.getElementById(`entry-${id}`)?.focus();
}

function KindIcon({ kind }: { kind: LedgerRow['kind'] }) {
  if (kind === 'income') return <ArrowDownLeftIcon />;
  if (kind === 'expense') return <ArrowUpRightIcon />;
  if (kind === 'transfer') return <ArrowLeftRightIcon />;
  if (kind === 'opening') return <FlagIcon />;
  return <RotateCcwIcon />;
}

function amountTone(row: LedgerRow): string {
  if (row.status === 'corrected') return '';
  if (row.kind === 'income') return ' entry-amount-income';
  if (row.kind === 'expense') return ' entry-amount-expense';
  return '';
}

function EntryItem({ row, onDialog, onPair }: { row: LedgerRow; onDialog: (dialog: Dialog) => void; onPair: (id: Id) => void }) {
  const badge = BADGE[row.status];
  const pairLabel = PAIR_LABEL[row.status];
  return (
    <li id={`entry-${row.id}`} tabIndex={-1} className={`entry entry-${row.status}`}>
      <span className={`entry-icon entry-icon-${row.kind}`} aria-hidden="true">
        <KindIcon kind={row.kind} />
      </span>
      <div className="entry-main">
        <div className="entry-top">
          <div className="entry-head">
            <span className="entry-kind">{KIND_LABEL[row.kind]}</span>
            {row.category === '' ? null : <span className="entry-category">{row.category}</span>}
            {badge === undefined ? null : <span className="badge">{badge}</span>}
          </div>
          <p className={`entry-amount${amountTone(row)}`}>{amountText(row)}</p>
        </div>
        <div className="entry-bottom">
          <div className="entry-meta">
            <p className="entry-cells">
              <span className="entry-date">{formatDate(row.date)}</span>
              {' · '}
              {row.cells}
            </p>
            {row.publicNote === '' ? null : <p className="entry-note">Keterangan: {row.publicNote}</p>}
            {row.privateNote === '' ? null : <p className="muted">Catatan internal: {row.privateNote}</p>}
            {row.reason === null ? null : <p className="muted">Alasan: {row.reason}</p>}
          </div>
          {(row.pairId !== null && pairLabel !== undefined) || row.correctable || row.openingAdjustable ? (
            <div className="entry-actions">
              {row.pairId === null || pairLabel === undefined ? null : (
                <button type="button" className="link-button" onClick={() => { if (row.pairId !== null) onPair(row.pairId); }}>{pairLabel}</button>
              )}
              {row.correctable ? <button type="button" className="button-secondary" onClick={() => { onDialog({ type: 'correct', id: row.id }); }}>Koreksi</button> : null}
              {row.openingAdjustable ? <button type="button" className="button-secondary" onClick={() => { onDialog({ type: 'opening', id: row.id }); }}>Koreksi saldo awal</button> : null}
            </div>
          ) : null}
        </div>
      </div>
    </li>
  );
}

function masterOptions(list: Dataset['funds'], all: string): Option[] {
  return [{ value: '', label: all }, ...list.map((item) => ({ value: item.id, label: masterName(list, item.id) }))];
}

export function LedgerPage({ data, onRecord, onCorrect, onAdjust, onReload }: LedgerPageProps) {
  const prefix = useId();
  const [filter, setFilter] = useState<LedgerFilter>({});
  const [dialog, setDialog] = useState<Dialog>(null);
  const [status, setStatus] = useState<string | null>(null);
  const view = balances(data);
  const capacity = capacityNotice(data);
  const rows = useMemo(() => ledgerRows(data, filter), [data, filter]);
  const [limit, setLimit] = useState(LEDGER_PAGE_SIZE);
  const shown = rows.length > limit ? rows.slice(0, limit) : rows;
  // A pair outside the window: widen it, then focus once the row is rendered.
  const pendingFocus = useRef<Id | null>(null);
  useEffect(() => {
    const id = pendingFocus.current;
    if (id === null) return;
    pendingFocus.current = null;
    focusEntry(id);
  });
  const showPair = (id: Id) => {
    const index = rows.findIndex((row) => row.id === id);
    if (index < 0) return;
    if (index < limit) {
      focusEntry(id);
      return;
    }
    pendingFocus.current = id;
    setLimit(ledgerWindowFor(index, limit));
  };
  const target = dialog === null ? undefined : data.entries.find((entry) => entry.id === dialog.id);
  const setFilterValue = (key: keyof LedgerFilter, value: string) => {
    setLimit(LEDGER_PAGE_SIZE);
    setFilter((current) => {
      const rest = Object.fromEntries(Object.entries(current).filter(([name]) => name !== key)) as LedgerFilter;
      return value === '' ? rest : { ...rest, [key]: value };
    });
  };
  const saved = (message: string) => {
    setDialog(null);
    setStatus(message);
  };

  return (
    <>
      <section className="panel quick-actions-panel" aria-labelledby={`${prefix}-actions`}>
        <h2 id={`${prefix}-actions`}>Catat cepat</h2>
        <StatusBanner message={status} />
        {capacity.message === null ? null : <p className="banner banner-warning">{capacity.message}</p>}
        <div className="quick-actions">
          {KIND_CHOICES.map((choice) => (
            <button key={choice.kind} type="button" className={`quick-btn quick-${choice.kind}`} disabled={!capacity.intakeOpen} onClick={() => { onRecord(choice.kind); }}>
              <span className="quick-icon" aria-hidden="true">
                <KindIcon kind={choice.kind} />
              </span>
              <span>{choice.label}</span>
            </button>
          ))}
        </div>
      </section>
      <section className="panel" aria-labelledby={`${prefix}-balances`}>
        <h2 id={`${prefix}-balances`}>Saldo per akun dan dana</h2>
        <div className="balance-groups">
          <div className="balance-group-card">
            <h3 className="balance-group-title"><WalletIcon /> Akun</h3>
            <ul aria-label="Saldo per akun">
              {view.accounts.map((line) => (
                <li key={line.id} className="balance-item">
                  <span className="balance-item-name">{masterName(data.accounts, line.id)}<span className="sr-only">: </span></span>
                  <span className="amount balance-item-amount">{formatRupiah(line.amount)}</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="balance-group-card">
            <h3 className="balance-group-title"><LayersIcon /> Dana</h3>
            <ul aria-label="Saldo per dana">
              {view.funds.map((line) => (
                <li key={line.id} className="balance-item">
                  <span className="balance-item-name">{masterName(data.funds, line.id)}<span className="sr-only">: </span></span>
                  <span className="amount balance-item-amount">{formatRupiah(line.amount)}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>
      <section className="panel" aria-labelledby={`${prefix}-ledger`}>
        <h2 id={`${prefix}-ledger`}>Daftar catatan</h2>
        <div className="filters">
          <TextField id={`${prefix}-from`} label="Dari tanggal" type="date" value={filter.from ?? ''} onChange={(value) => { setFilterValue('from', value); }} />
          <TextField id={`${prefix}-to`} label="Sampai tanggal" type="date" value={filter.to ?? ''} onChange={(value) => { setFilterValue('to', value); }} />
          <SelectField id={`${prefix}-fund`} label="Tampilkan dana" value={filter.fundId ?? ''} options={masterOptions(data.funds, 'Semua dana')}
            onChange={(value) => { setFilterValue('fundId', value); }} />
          <SelectField id={`${prefix}-account`} label="Tampilkan akun" value={filter.accountId ?? ''} options={masterOptions(data.accounts, 'Semua akun')}
            onChange={(value) => { setFilterValue('accountId', value); }} />
        </div>
        {rows.length === 0 ? <p className="muted">Tidak ada catatan untuk filter ini.</p> : (
          <ol aria-label="Daftar catatan" className="entries">
            {shown.map((row) => <EntryItem key={row.id} row={row} onDialog={setDialog} onPair={showPair} />)}
          </ol>
        )}
        {rows.length > LEDGER_PAGE_SIZE ? (
          <div className="ledger-window">
            <p className="muted" aria-live="polite">{ledgerWindowText(shown.length, rows.length)}</p>
            {shown.length < rows.length ? (
              <button type="button" className="button-secondary" onClick={() => { setLimit(limit + LEDGER_PAGE_SIZE); }}>Tampilkan lebih banyak</button>
            ) : null}
          </div>
        ) : null}
      </section>
      {dialog?.type === 'correct' && target !== undefined ? (
        <CorrectionDialog data={data} target={target} onClose={() => { setDialog(null); }} onCorrect={onCorrect} onSaved={saved} onReload={onReload} />
      ) : null}
      {dialog?.type === 'opening' && target !== undefined ? (
        <OpeningAdjustmentDialog data={data} opening={target} cell={entryCells(data, target)}
          onClose={() => { setDialog(null); }} onAdjust={onAdjust} onSaved={saved} />
      ) : null}
    </>
  );
}
