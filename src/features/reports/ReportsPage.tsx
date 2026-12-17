import { useEffect, useId, useState } from 'react';
import { nowIso, todayIn } from '../../app/boundary';
import type { Dataset } from '../../domain/model';
import { writeClipboard } from '../../ui/clipboard';
import { startDownload } from '../../ui/download';
import { SelectField, TextField, type Option } from '../../ui/fields';
import { formatDate, formatRupiah } from '../../ui/format';
import { ArrowDownLeftIcon, ArrowLeftRightIcon, ArrowUpRightIcon, CopyIcon, DownloadIcon, FlagIcon, PrinterIcon, RotateCcwIcon } from '../../ui/icons';
import { Modal } from '../../ui/Modal';
import { StatusBanner, type StatusTone } from '../../ui/StatusBanner';
import { masterName } from '../ledger/ledger-view';
import { DEFAULT_DELIMITER, DELIMITER_OPTIONS, type CsvDelimiter } from './csv';
import { reportCsv, reportText } from './exports';
import { mountPrintReport, unmountPrintReport } from './print';
import {
  buildReport, correctedLabel, csvFileName, isProposal, lineLabel, periodLabel, proposalLabel, reportPageState, selectionPeriod,
  SUMMARY_FIELDS, syncReportPageState, TRANSFER_NOTE, versionLabel, type ReportLine, type ReportPageState, type ReportSelection,
} from './report-view';
import { lineAmountText } from './text';

// Laporan (FR-05/FR-06, USER_FLOW FLOW-02): the Friday proposal in the book's
// time zone, always visible and editable; fund/account filters; summary and
// counted lines; copy text (selectable fallback), CSV download and the
// browser print dialog. Every figure comes from report-view (domain summarize).

interface ReportsPageProps { data: Dataset }

interface Status { message: string; tone: StatusTone }

function masterOptions(list: Dataset['funds'], all: string): Option[] {
  return [{ value: '', label: all }, ...list.map((item) => ({ value: item.id, label: masterName(list, item.id) }))];
}

function ReportLineIcon({ kind }: { kind: ReportLine['kind'] }) {
  if (kind === 'income') return <ArrowDownLeftIcon />;
  if (kind === 'expense') return <ArrowUpRightIcon />;
  if (kind === 'transfer') return <ArrowLeftRightIcon />;
  if (kind === 'opening') return <FlagIcon />;
  return <RotateCcwIcon />;
}

function reportAmountTone(line: ReportLine): string {
  if (line.kind === 'income') return ' entry-amount-income';
  if (line.kind === 'expense') return ' entry-amount-expense';
  return '';
}

function LineItem({ line }: { line: ReportLine }) {
  return (
    <li className="entry">
      <span className={`entry-icon entry-icon-${line.kind}`} aria-hidden="true">
        <ReportLineIcon kind={line.kind} />
      </span>
      <div className="entry-main">
        <div className="entry-top">
          <div className="entry-head">
            <span className="entry-kind">{lineLabel(line)}</span>
            {line.category === '' ? null : <span className="entry-category">{line.category}</span>}
          </div>
          <p className={`entry-amount${reportAmountTone(line)}`}>{lineAmountText(line)}</p>
        </div>
        <p className="entry-cells">
          <span className="entry-date">{formatDate(line.date)}</span>
          {' · '}
          {`${line.fund} / ${line.account}`}
        </p>
        {line.publicNote === '' ? null : <p className="entry-note">Keterangan: {line.publicNote}</p>}
      </div>
    </li>
  );
}

function CopyFallback({ text, onClose }: { text: string; onClose: () => void }) {
  const id = useId();
  const textId = `${id}-text`;
  const selectAll = () => {
    const area = document.getElementById(textId);
    if (area instanceof HTMLTextAreaElement) {
      area.focus();
      area.select();
    }
  };
  return (
    <Modal title="Salin teks laporan" onClose={onClose} initialFocusId={textId}>
      <p id={`${id}-hint`}>Browser tidak mengizinkan salin otomatis. Pilih semua teks di bawah lalu salin (Ctrl+C, atau tekan lama lalu pilih Salin).</p>
      <div className="field">
        <label htmlFor={textId}>Teks laporan</label>
        <textarea id={textId} className="report-text" readOnly rows={12} value={text} aria-describedby={`${id}-hint`}
          onFocus={(event) => { event.currentTarget.select(); }} />
      </div>
      <div className="actions">
        <button type="button" className="button-primary" onClick={selectAll}>Pilih semua teks</button>
        <button type="button" className="button-secondary" onClick={onClose}>Tutup</button>
      </div>
    </Modal>
  );
}

export function ReportsPage({ data }: ReportsPageProps) {
  const prefix = useId();
  const [stored, setStored] = useState<ReportPageState>(() => reportPageState(data, todayIn(data.book.timeZone)));
  // Another book (restore) or a missing fund/account id: derive a valid state instead of keeping stale ids (fix 6).
  const { proposal, selection } = syncReportPageState(stored, data, () => todayIn(data.book.timeZone));
  const [delimiter, setDelimiter] = useState<CsvDelimiter>(DEFAULT_DELIMITER);
  const [status, setStatus] = useState<Status | null>(null);
  const [fallback, setFallback] = useState<string | null>(null);
  const period = selectionPeriod(selection);
  const report = buildReport(data, period);

  // A mounted print report belongs to one dataset and selection; drop it when either changes or the page closes.
  useEffect(() => () => { unmountPrintReport(); }, [data, selection]);

  const select = (next: ReportSelection) => {
    setStored({ ...syncReportPageState(stored, data, () => todayIn(data.book.timeZone)), selection: next });
    setStatus(null);
  };
  const update = (key: keyof ReportSelection, value: string) => {
    select({ ...selection, [key]: value });
  };

  const copy = async () => {
    const text = reportText(data, period, { issuedAt: nowIso() });
    if (!text.ok) {
      setStatus({ message: text.error.message, tone: 'warning' });
      return;
    }
    if (await writeClipboard(text.value)) {
      setStatus({ message: 'Teks laporan disalin. Tempel di aplikasi pesan.', tone: 'success' });
    } else {
      setStatus(null);
      setFallback(text.value);
    }
  };

  const downloadCsv = () => {
    const content = reportCsv(data, period, { delimiter, issuedAt: nowIso() });
    if (!content.ok || !report.ok) {
      setStatus({ message: content.ok ? 'Laporan tidak dapat dibuat.' : content.error.message, tone: 'warning' });
      return;
    }
    startDownload(content.value, csvFileName(report.value), 'text/csv;charset=utf-8');
    setStatus({ message: 'Unduhan CSV dimulai. Periksa file di folder unduhan.', tone: 'info' });
  };

  const print = () => {
    const mounted = mountPrintReport(data, period, { issuedAt: nowIso() });
    if (!mounted.ok) {
      setStatus({ message: mounted.error.message, tone: 'warning' });
      return;
    }
    window.print();
    setStatus({ message: 'Dialog cetak browser dibuka. Pilih printer, atau pilih "Simpan sebagai PDF".', tone: 'info' });
  };

  return (
    <section className="panel report" aria-labelledby={`${prefix}-title`}>
      <div className="report-proposal-row">
        <h2 id={`${prefix}-title`}>Laporan Jumat</h2>
        <p className="report-proposal">{proposalLabel(selection, proposal)}</p>
      </div>
      <div className="filters report-filters">
        <TextField id={`${prefix}-from`} label="Dari tanggal" type="date" value={selection.from} onChange={(value) => { update('from', value); }} />
        <TextField id={`${prefix}-to`} label="Sampai tanggal" type="date" value={selection.to} onChange={(value) => { update('to', value); }} />
        <SelectField id={`${prefix}-fund`} label="Dana" value={selection.fundId} options={masterOptions(data.funds, 'Semua dana')}
          onChange={(value) => { update('fundId', value); }} />
        <SelectField id={`${prefix}-account`} label="Akun" value={selection.accountId} options={masterOptions(data.accounts, 'Semua akun')}
          onChange={(value) => { update('accountId', value); }} />
      </div>
      {isProposal(selection, proposal) ? null : (
        <button type="button" className="link-button report-reset"
          onClick={() => { select({ ...selection, from: proposal.period.from, to: proposal.period.to }); }}>
          Pakai usulan Jumat
        </button>
      )}
      {report.ok ? (
        <div className="report-statement">
          <div className="report-statement-head">
            <h3 className="report-period">{`Periode: ${periodLabel(report.value.period)}`}</h3>
            <p className="muted">{`Dana: ${report.value.fundLabel} | Akun: ${report.value.accountLabel}`}</p>
          </div>
          <dl className="report-summary" aria-label="Ringkasan laporan">
            {SUMMARY_FIELDS.map((field) => (
              <div key={field.key} className={field.key === 'closingBalance' ? 'report-total' : undefined}>
                <dt>{field.label}</dt>
                <dd className="amount">{formatRupiah(report.value.summary[field.key])}</dd>
              </div>
            ))}
          </dl>
          <p className="muted">{TRANSFER_NOTE}</p>
          <h3>Rincian</h3>
          {report.value.lines.length === 0 ? <p className="muted">Tidak ada catatan dalam periode ini.</p> : (
            <ol className="entries" aria-label="Rincian laporan">
              {report.value.lines.map((line, index) => <LineItem key={`${line.entryId}-${String(index)}`} line={line} />)}
            </ol>
          )}
          {correctedLabel(report.value) === null ? null : <p className="muted">{correctedLabel(report.value)}</p>}
          <p className="muted">{versionLabel(report.value, {})}</p>
        </div>
      ) : (
        <div role="alert" className="form-alert">
          <p className="form-alert-title">{report.error.message}</p>
          <p>Perbaiki rentang tanggal atau filter untuk membuat laporan.</p>
        </div>
      )}
      <StatusBanner message={status?.message ?? null} tone={status?.tone ?? 'success'} />
      <div className="report-csv-setting">
        <SelectField id={`${prefix}-delimiter`} label="Pemisah kolom CSV" value={delimiter} options={DELIMITER_OPTIONS}
          hint="Pilih titik koma untuk Excel berbahasa Indonesia, koma untuk spreadsheet lain."
          onChange={(value) => { setDelimiter(value === ',' ? ',' : ';'); }} />
        <p id={`${prefix}-print-hint`} className="field-hint">
          Cetak membuka dialog cetak browser; untuk PDF pilih &quot;Simpan sebagai PDF&quot; di dialog itu. Catatan internal dan alasan tidak ikut dicetak atau disalin.
        </p>
      </div>
      <div className="bottom-dock report-dock">
        <button type="button" className="button-primary" disabled={!report.ok} onClick={() => { void copy(); }}>
          <CopyIcon />
          <span>Salin teks</span>
        </button>
        <button type="button" className="button-secondary" disabled={!report.ok} onClick={downloadCsv}>
          <DownloadIcon />
          <span>Unduh CSV</span>
        </button>
        <button type="button" className="button-secondary" disabled={!report.ok} onClick={print} aria-describedby={`${prefix}-print-hint`}>
          <PrinterIcon />
          <span>Cetak / Simpan PDF</span>
        </button>
      </div>
      {fallback === null ? null : <CopyFallback text={fallback} onClose={() => { setFallback(null); }} />}
    </section>
  );
}
