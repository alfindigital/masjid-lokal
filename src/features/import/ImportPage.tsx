import { useId, useMemo, useState, type ChangeEvent } from 'react';
import type { Basis, ImportConfirmation } from '../../app/application';
import { newId, nowIso, todayIn } from '../../app/boundary';
import type { Result } from '../../domain/errors';
import type { Dataset } from '../../domain/model';
import { CheckboxField, SelectField, type Option } from '../../ui/fields';
import { StatusBanner } from '../../ui/StatusBanner';
import { guessDelimiter, type CsvDelimiter } from './csv-parser';
import {
  importErrorCopy, importErrorView, inspectCsv, isStalePreview, masterMappingRows, previewView, readCsvFile, withChoice,
  type ErrorView,
} from './import-view';
import { MAPPING_FIELDS, guessMapping, withColumn, type ImportMapping, type MappingField, type MasterChoices } from './mapping';
import { parseImport, type ImportPreview } from './preview';
import { useDirtySource } from '../status/dirty';
import { yieldToPaint } from '../../ui/yield';

// Data → Impor CSV (FR-07, USER_FLOW FLOW-05, DESIGN_SPEC §3 "Preview import").
// File → delimiter → column mapping → master-name mapping → preview (rows,
// totals, warnings) → explicit confirmation → one snapshot+replace through the
// facade, bound to the book the preview was built from. Any change to the
// file, delimiter or mappings discards the preview; a book that changed since
// the preview needs a new one. Nothing is written before the confirmation and
// a refused file writes nothing at all. File content is rendered as text only.

interface ImportPageProps {
  data: Dataset;
  portable: boolean;
  onImport: (preview: ImportPreview, basis: Basis, confirmation: ImportConfirmation) => Promise<Result<Dataset>>;
  /** Reloads the stored book (another tab may have changed it) so a NEW preview can be built. */
  onReload: () => Promise<Result<Dataset | null>>;
}

interface Source { name: string; text: string }

const DELIMITERS: readonly Option[] = [
  { value: ';', label: 'Titik koma ( ; ) – Excel Indonesia' },
  { value: ',', label: 'Koma ( , )' },
];

function columnOptions(header: readonly string[], required: boolean): Option[] {
  const empty = { value: '', label: required ? '— pilih kolom —' : '(tidak dipakai)' };
  return [empty, ...header.filter((name) => name !== '').map((name) => ({ value: name, label: name }))];
}

function successNotice(count: number, fileName: string, saved: Dataset, portable: boolean): string {
  const tail = portable
    ? 'Di mode portable, simpan cadangan file sebelum menutup sesi ini.'
    : 'Buku sebelum impor tersimpan sebagai snapshot lokal (Riwayat cadangan lokal).';
  return `${String(count)} transaksi dari "${fileName}" diimpor (versi buku ${String(saved.revision)}). ${tail}`;
}

export function ImportPage({ data, portable, onImport, onReload }: ImportPageProps) {
  const prefix = useId();
  const [source, setSource] = useState<Source | null>(null);
  const [delimiter, setDelimiter] = useState<CsvDelimiter>(';');
  const [mapping, setMapping] = useState<ImportMapping | null>(null);
  const [choices, setChoices] = useState<MasterChoices>({});
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [problem, setProblem] = useState<ErrorView | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [storeChanged, setStoreChanged] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [busy, setBusy] = useState(false);
  // T09: a chosen file with its mapping/preview is unsaved operator work.
  useDirtySource(source !== null);

  const table = useMemo(() => (source === null ? null : inspectCsv(source.text, delimiter)), [source, delimiter]);
  const header = table?.ok === true ? table.value.header : [];
  const masterRows = table?.ok === true && mapping !== null ? masterMappingRows(data, table.value, mapping, choices) : [];
  const stale = preview !== null && (storeChanged || isStalePreview(preview, data));

  const discardPreview = () => {
    setPreview(null);
    setConfirmed(false);
    setStoreChanged(false);
    setProblem(null);
  };

  async function choose(event: ChangeEvent<HTMLInputElement>): Promise<void> {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (file === undefined) return;
    setReading(true);
    setNotice(null);
    discardPreview();
    setSource(null);
    const text = await readCsvFile(file);
    input.value = '';
    setReading(false);
    if (!text.ok) {
      setProblem({ message: text.error.message, details: [] });
      return;
    }
    const guessed = guessDelimiter(text.value);
    const inspected = inspectCsv(text.value, guessed);
    setSource({ name: file.name, text: text.value });
    setDelimiter(guessed);
    setChoices({});
    setMapping(guessMapping(inspected.ok ? inspected.value.header : [], guessed));
  }

  const changeDelimiter = (value: string) => {
    const next: CsvDelimiter = value === ',' ? ',' : ';';
    discardPreview();
    setDelimiter(next);
    if (source === null) return;
    const inspected = inspectCsv(source.text, next);
    setMapping(guessMapping(inspected.ok ? inspected.value.header : [], next));
  };

  const changeColumn = (field: MappingField, value: string) => {
    if (mapping === null) return;
    discardPreview();
    setMapping(withColumn(mapping, field, value));
  };

  function build(book: Dataset): void {
    if (source === null || mapping === null) return;
    setStoreChanged(false);
    setConfirmed(false);
    const built = parseImport(source.text, mapping, book, {
      stamp: { at: nowIso(), newId }, masters: choices, today: todayIn(book.book.timeZone),
    });
    if (!built.ok) {
      setPreview(null);
      setProblem(importErrorView(built.error));
      return;
    }
    setProblem(null);
    setPreview(built.value);
  }

  /** After a stale preview: reload when another tab changed the store, then build a new preview to confirm again. */
  async function rebuild(): Promise<void> {
    if (!storeChanged) {
      build(data);
      return;
    }
    const loaded = await onReload();
    if (!loaded.ok || loaded.value === null) {
      setProblem({ message: loaded.ok ? 'Buku tidak ditemukan lagi. Muat ulang halaman.' : importErrorCopy(loaded.error), details: [] });
      return;
    }
    build(loaded.value);
  }

  async function confirm(): Promise<void> {
    if (preview === null || source === null || busy || stale) return;
    setBusy(true);
    await yieldToPaint();
    const result = await onImport(preview, { bookId: preview.baseBookId, revision: preview.baseRevision }, { warningsConfirmed: confirmed });
    setBusy(false);
    if (result.ok) {
      setNotice(successNotice(preview.addedCount, source.name, result.value, portable));
      setSource(null);
      setMapping(null);
      setChoices({});
      discardPreview();
      return;
    }
    setProblem({ message: importErrorCopy(result.error), details: [] });
    setStoreChanged(result.error.code === 'STALE_REVISION' || result.error.fields?.['candidateDigest'] !== undefined);
  }

  const cancel = () => {
    setSource(null);
    setMapping(null);
    setChoices({});
    discardPreview();
    setNotice('Impor dibatalkan. Buku tidak diubah.');
  };

  const view = preview === null ? null : previewView(preview);
  const needsConfirmation = view !== null && view.warnings.length > 0;
  return (
    <section className="panel" aria-labelledby={`${prefix}-title`}>
      <h2 id={`${prefix}-title`}>Impor CSV</h2>
      <p className="muted">
        Pindahkan catatan lama dari spreadsheet. Kolom wajib: tanggal (TTTT-BB-HH, contoh 2026-10-17), jenis (income/expense atau
        pemasukan/pengeluaran), nominal (12500 atau 12.500), dana, akun dan kategori yang sudah ada di buku; keterangan publik boleh
        ada. Pemindahan dana, saldo awal dan koreksi tidak diimpor. File Excel: simpan dulu sebagai CSV UTF-8. Satu baris salah berarti
        tidak ada yang diimpor.
      </p>
      <div className="field">
        <label htmlFor={`${prefix}-file`}>Pilih file CSV</label>
        <input id={`${prefix}-file`} type="file" accept=".csv,text/csv" disabled={busy || reading}
          onChange={(event) => { void choose(event); }} />
      </div>
      <StatusBanner message={reading ? 'Membaca file…' : notice} tone={reading ? 'info' : 'success'} />
      {problem === null ? null : (
        <div role="alert" className="form-alert">
          <p className="form-alert-title">{problem.message}</p>
          {problem.details.length === 0 ? null : (
            <ul aria-label="Masalah per baris">{problem.details.map((detail) => <li key={detail}>{detail}</li>)}</ul>
          )}
        </div>
      )}
      {source === null || mapping === null ? null : (
        <div className="form" role="group" aria-label="Pemetaan impor">
          <p className="muted">File: {source.name}</p>
          <SelectField id={`${prefix}-delimiter`} label="Pemisah kolom" value={delimiter} options={DELIMITERS} onChange={changeDelimiter} />
          {table?.ok === false ? <p className="field-error" role="alert">{table.error.message}</p> : null}
          {table?.ok === true ? (
            <fieldset>
              <legend>Pemetaan kolom</legend>
              <p className="field-hint">Pilih kolom file untuk setiap isian. Pilihan awal ditebak dari nama kolom; periksa sebelum lanjut.</p>
              {MAPPING_FIELDS.map(({ field, label, required }) => (
                <SelectField key={field} id={`${prefix}-col-${field}`} label={label} value={mapping[field] ?? ''}
                  options={columnOptions(header, required)} onChange={(value) => { changeColumn(field, value); }} />
              ))}
            </fieldset>
          ) : null}
          {masterRows.length === 0 ? null : (
            <fieldset>
              <legend>Pemetaan nama dana, akun dan kategori</legend>
              <p className="field-hint">Nama di file dicocokkan dengan dana, akun dan kategori aktif di buku. Impor tidak membuat yang baru.</p>
              {masterRows.map((row) => (
                <SelectField key={`${row.kind}-${row.key}`} id={`${prefix}-master-${row.kind}-${row.key}`}
                  label={`${row.kindLabel} untuk "${row.name}"`} value={row.selected} hint={row.hint ?? undefined}
                  options={[{ value: '', label: '— pilih —' }, ...row.options.map((option) => ({ value: option.id, label: option.label }))]}
                  onChange={(value) => { discardPreview(); setChoices(withChoice(choices, row.kind, row.key, value)); }} />
              ))}
            </fieldset>
          )}
          <div className="actions">
            <button type="button" className="button-primary" disabled={table?.ok !== true || busy} onClick={() => { build(data); }}>Lihat pratinjau impor</button>
            <button type="button" className="button-secondary" disabled={busy} onClick={cancel}>Batal</button>
          </div>
        </div>
      )}
      {preview === null || view === null ? null : (
        <div role="group" aria-label="Pratinjau impor" className="preview">
          <h3>Pratinjau impor</h3>
          <dl className="report-summary" aria-label="Ringkasan impor">
            <div><dt>Transaksi yang akan ditambahkan</dt><dd>{view.count}</dd></div>
            <div><dt>Total pemasukan</dt><dd>{view.incomeTotal}</dd></div>
            <div><dt>Total pengeluaran</dt><dd>{view.expenseTotal}</dd></div>
          </dl>
          <ol className="entries" aria-label="Baris yang akan diimpor">
            {view.rows.map((row) => (
              <li key={row.rowNumber} className="entry">
                <p className="entry-head"><span>Baris {row.rowNumber} · {row.date} · {row.kind}</span> <span className="entry-amount">{row.amount}</span></p>
                <p className="entry-cells">{row.fund} · {row.account} · {row.category}</p>
                {row.note === '' ? null : <p>{row.note}</p>}
              </li>
            ))}
          </ol>
          {view.hidden > 0 ? <p className="muted">Dan {view.hidden} baris lain.</p> : null}
          {view.warnings.length === 0 ? null : (
            <div className="banner banner-warning">
              <p>Periksa sebelum mengimpor; baris ini tidak dihapus otomatis:</p>
              <ul aria-label="Peringatan impor">{view.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>
              {view.hiddenWarnings > 0 ? <p>Dan {view.hiddenWarnings} peringatan lain.</p> : null}
            </div>
          )}
          {needsConfirmation ? (
            <CheckboxField id={`${prefix}-confirm`} label="Saya sudah memeriksa peringatan di atas dan tetap ingin mengimpor"
              checked={confirmed} onChange={setConfirmed} />
          ) : null}
          <p className="muted">
            Buku saat ini disimpan sebagai snapshot lokal sebelum impor; snapshot bukan cadangan eksternal.
            {portable ? ' Di mode portable, buku dan snapshot hanya ada selama sesi ini.' : ''}
          </p>
          {stale ? (
            <div role="alert" className="form-alert">
              <p className="form-alert-title">Buku berubah sejak pratinjau dibuat. Buat pratinjau ulang sebelum mengimpor.</p>
              <button type="button" className="button-secondary" onClick={() => { void rebuild(); }}>Buat pratinjau ulang</button>
            </div>
          ) : null}
          <div className="actions">
            <button type="button" className="button-primary" disabled={stale || busy || (needsConfirmation && !confirmed)}
              onClick={() => { void confirm(); }}>
              {busy ? 'Mengimpor…' : `Impor ${String(view.count)} transaksi`}
            </button>
            <button type="button" className="button-secondary" disabled={busy} onClick={cancel}>Batal</button>
          </div>
        </div>
      )}
    </section>
  );
}
