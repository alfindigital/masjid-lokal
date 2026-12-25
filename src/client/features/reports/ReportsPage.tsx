import { RamadanPanel } from './RamadanPanel';
import { t } from '../../ui/i18n';
import { useEffect, useId, useMemo, useState } from 'react';
import { isLocalDate } from '../../../domain/primitives';
import type { CategorySubtotal } from '../../../domain/report-modes';
import type {
  EntryDto,
  PublicReportLineDto,
  ReportMode,
  ReportResponseDto,
} from '../../../shared/contracts';
import { apiClient, type LedgerResponseDto, type ReportQuery } from '../../api/client';
import { readReadCache, writeReadCache } from '../../api/read-cache';
import { StatusBanner } from '../../ui/StatusBanner';
import { writeClipboard } from '../../ui/clipboard';
import { startDownload } from '../../ui/download';
import { SelectField, TextField, type SelectOption } from '../../ui/fields';
import { formatDate, formatDateTime, formatRupiah, todayIn } from '../../ui/format';
import { CopyIcon, DownloadIcon, PrinterIcon } from '../../ui/icons';
import { CategoryChartSvg } from './CategoryChartSvg';
import { CopyFallbackModal } from './CopyFallbackModal';
import { buildCombinedFridayWaText } from '../schedules/combined-friday-wa';
import { downloadPngBlob } from './canvas-utils';
import {
  formatPublicReportCsv,
  formatPublicReportText,
  PUBLIC_TRANSFER_NOTE,
  publicLineKindLabel,
  REPORT_MODE_LABELS,
  reportCsvFileName,
  reportSummaryRows,
  resolveReportFilterLabels,
  type CsvDelimiter,
} from './csv';
import {
  buildPosterReportData,
  posterFileName,
  renderFridayPosterPng,
} from './poster-canvas';
import { mountPrintReport, triggerPrintWithCleanup, unmountPrintReport } from './print';

interface ReportsPageProps {
  ledger: LedgerResponseDto;
  onOpenReceipt: (entry: EntryDto) => void;
}

type ReportLoadState =
  | {
      key: string;
      status: 'ready';
      data: ReportResponseDto;
      fromCache: boolean;
      warningMessage: string | null;
    }
  | {
      key: string;
      status: 'error';
      errorMessage: string;
    };

const MONTH_NAMES = [
  t("Januari", "January"),
  t("Februari", "February"),
  t("Maret", "March"),
  'April',
  t("Mei", "May"),
  t("Juni", "June"),
  t("Juli", "July"),
  t("Agustus", "August"),
  'September',
  t("Oktober", "October"),
  'November',
  t("Desember", "December"),
] as const;

const MODE_OPTIONS: { id: ReportMode; label: string }[] = [
  { id: 'friday', label: t("Pekan Jumat", "Friday week") },
  { id: 'category', label: t("Per Kategori", "By category") },
  { id: 'monthly', label: t("Bulanan", "Monthly") },
];

function previousYearMonth(year: number, month: number): { year: number; month: number } {
  if (month <= 1) {
    return { year: year - 1, month: 12 };
  }
  return { year, month: month - 1 };
}

function buildEntryFallbackFromLine(
  line: PublicReportLineDto,
  createdByUserId: string,
): EntryDto {
  return {
    id: line.entryId,
    commandId: line.entryId,
    kind: 'income',
    date: line.date,
    categoryId: line.categoryId,
    publicNote: line.publicNote,
    privateNote: '',
    donorName: '',
    postings: [
      {
        fundId: line.fundId,
        accountId: line.accountId,
        amount: line.amount,
      },
    ],
    reversalOf: null,
    replacesId: null,
    adjustmentOf: null,
    reason: null,
    createdByUserId,
    createdAt: '',
  };
}

function CategorySubtotalTable({
  heading,
  items,
  total,
}: {
  heading: string;
  items: readonly CategorySubtotal[];
  total: number;
}) {
  return (
    <div className="report-cat-block">
      <div className="report-cat-head">
        <h3>{heading}</h3>
        <span className="tabular-nums report-cat-total">{formatRupiah(total)}</span>
      </div>
      {items.length === 0 ? (
        <p className="muted">{t("Tidak ada transaksi pada periode ini.", "No transactions during this period.")}</p>
      ) : (
        <ul className="hub-list">
          {items.map((item) => (
            <li key={`${item.kind}:${item.categoryId}`} className="hub-row">
              <div className="hub-row-main">
                <span className="hub-row-title">{item.categoryName}</span>
                <span className="hub-row-sub tabular-nums">
                  {String(item.count)} {t("transaksi (", "transactions (")}{String(item.percent)}%)
                </span>
              </div>
              <span className="entry-amount tabular-nums">{formatRupiah(item.total)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function ReportsPage({ ledger, onOpenReceipt }: ReportsPageProps) {
  const prefix = useId();
  const today = todayIn(ledger.masjid.timeZone);
  const currentYear = Number(today.slice(0, 4));
  const currentMonth = Number(today.slice(5, 7));

  const [mode, setMode] = useState<ReportMode>('friday');
  const [fundId, setFundId] = useState('');
  const [accountId, setAccountId] = useState('');
  const [rangeOverride, setRangeOverride] = useState<{ from: string; to: string } | null>(null);
  const [selectedYear, setSelectedYear] = useState(currentYear);
  const [selectedMonth, setSelectedMonth] = useState(currentMonth);
  const [reloadTick, setReloadTick] = useState(0);

  const [loadState, setLoadState] = useState<ReportLoadState | null>(null);
  const [posterBusy, setPosterBusy] = useState(false);
  const [combinedCopyBusy, setCombinedCopyBusy] = useState(false);
  const [actionBanner, setActionBanner] = useState<{
    tone: 'success' | 'danger';
    text: string;
  } | null>(null);
  const [copyFallback, setCopyFallback] = useState<{
    kind: 'report' | 'combined';
    text: string;
  } | null>(null);

  useEffect(() => {
    return () => {
      unmountPrintReport();
    };
  }, []);

  const effectiveFundId =
    fundId === '' || ledger.funds.some((item) => item.id === fundId) ? fundId : '';
  const effectiveAccountId =
    accountId === '' || ledger.accounts.some((item) => item.id === accountId) ? accountId : '';

  const rangeValidationError = useMemo(() => {
    if (mode === 'monthly' || rangeOverride === null) return null;
    if (!isLocalDate(rangeOverride.from) || !isLocalDate(rangeOverride.to)) {
      return t("Tanggal awal dan akhir harus berformat YYYY-MM-DD yang valid.", "Use YYYY-MM-DD for both dates.");
    }
    if (rangeOverride.from > rangeOverride.to) {
      return t("Tanggal awal harus sebelum atau sama dengan tanggal akhir.", "Start date must be on or before end date.");
    }
    return null;
  }, [mode, rangeOverride]);

  const query = useMemo<ReportQuery>(() => {
    const base: ReportQuery = {
      mode,
      ...(effectiveFundId !== '' ? { fundId: effectiveFundId } : {}),
      ...(effectiveAccountId !== '' ? { accountId: effectiveAccountId } : {}),
    };
    if (mode === 'monthly') {
      return { ...base, year: selectedYear, month: selectedMonth };
    }
    if (rangeOverride !== null && rangeValidationError === null) {
      return { ...base, from: rangeOverride.from, to: rangeOverride.to };
    }
    return base;
  }, [
    mode,
    effectiveFundId,
    effectiveAccountId,
    selectedYear,
    selectedMonth,
    rangeOverride,
    rangeValidationError,
  ]);

  const queryKey = [
    ledger.masjid.id,
    String(ledger.revision),
    query.mode ?? 'friday',
    query.from ?? '',
    query.to ?? '',
    String(query.year ?? ''),
    String(query.month ?? ''),
    query.fundId ?? '',
    query.accountId ?? '',
    String(reloadTick),
  ].join('|');

  const cacheKey = [
    'report',
    ledger.masjid.id,
    query.mode ?? 'friday',
    query.from ?? 'auto',
    query.to ?? 'auto',
    String(query.year ?? ''),
    String(query.month ?? ''),
    query.fundId ?? 'all',
    query.accountId ?? 'all',
  ].join(':');

  useEffect(() => {
    if (rangeValidationError !== null) {
      return undefined;
    }

    let active = true;
    const currency = ledger.masjid.currency ?? 'IDR';
    void apiClient.getReport(ledger.masjid.id, query).then((res) => {
      if (!active) return;
      if (res.ok) {
        writeReadCache(cacheKey, res.data, currency);
        setLoadState({
          key: queryKey,
          status: 'ready',
          data: res.data,
          fromCache: false,
          warningMessage: null,
        });
        return;
      }

      if (res.error.code === 'NETWORK_ERROR') {
        const cached = readReadCache<ReportResponseDto>(cacheKey, currency);
        if (cached !== null) {
          setLoadState({
            key: queryKey,
            status: 'ready',
            data: cached.data,
            fromCache: true,
            warningMessage: t("Sinyal terputus. Menampilkan laporan tersimpan terakhir.", "Offline. Showing the last saved report."),
          });
          return;
        }
      }

      setLoadState({
        key: queryKey,
        status: 'error',
        errorMessage: res.error.message,
      });
    });

    return () => {
      active = false;
    };
  }, [ledger.masjid.id, ledger.masjid.currency, query, queryKey, cacheKey, rangeValidationError]);

  const activeState = loadState?.key === queryKey ? loadState : null;
  const report = activeState?.status === 'ready' ? activeState.data : null;

  const fromValue = rangeOverride?.from ?? report?.period.from ?? '';
  const toValue = rangeOverride?.to ?? report?.period.to ?? '';

  const fundOptions = useMemo<SelectOption[]>(
    () => [
      { value: '', label: t("Semua dana", "All funds") },
      ...ledger.funds.map((item) => ({
        value: item.id,
        label: item.archived ? `${item.name} (diarsipkan)` : item.name,
      })),
    ],
    [ledger.funds],
  );

  const accountOptions = useMemo<SelectOption[]>(
    () => [
      { value: '', label: t("Semua akun", "All accounts") },
      ...ledger.accounts.map((item) => ({
        value: item.id,
        label: item.archived ? `${item.name} (diarsipkan)` : item.name,
      })),
    ],
    [ledger.accounts],
  );

  const monthOptions = useMemo<SelectOption[]>(
    () =>
      MONTH_NAMES.map((label, index) => ({
        value: String(index + 1),
        label,
      })),
    [],
  );

  const yearOptions = useMemo<SelectOption[]>(() => {
    const startYear = Number(ledger.masjid.startDate.slice(0, 4)) || currentYear;
    const minYear = Math.min(startYear, currentYear - 3);
    const maxYear = currentYear + 1;
    const out: SelectOption[] = [];
    for (let y = maxYear; y >= minYear; y -= 1) {
      out.push({ value: String(y), label: String(y) });
    }
    return out;
  }, [ledger.masjid.startDate, currentYear]);

  const filterLabels = useMemo(
    () =>
      report !== null
        ? resolveReportFilterLabels(report, ledger.funds, ledger.accounts)
        : { fundLabel: t("Semua dana", "All funds"), accountLabel: t("Semua akun", "All accounts") },
    [report, ledger.funds, ledger.accounts],
  );

  const summaryRows = useMemo(
    () => (report !== null ? reportSummaryRows(report.summary) : []),
    [report],
  );

  const weekConventionText =
    ledger.masjid.fridayWeekMode === 'fri_thu'
      ? t("Konvensi pekan masjid: Jumat - Kamis", "Reporting week: Friday to Thursday")
      : t("Konvensi pekan masjid: Sabtu - Jumat", "Reporting week: Saturday to Friday");

  const prevMonth = previousYearMonth(currentYear, currentMonth);
  const isCurrentMonthSelected = selectedYear === currentYear && selectedMonth === currentMonth;
  const isPrevMonthSelected =
    selectedYear === prevMonth.year && selectedMonth === prevMonth.month;

  function handleDateChange(edge: 'from' | 'to', value: string) {
    const baseFrom = rangeOverride?.from ?? report?.period.from ?? today;
    const baseTo = rangeOverride?.to ?? report?.period.to ?? today;
    setActionBanner(null);
    setRangeOverride({
      from: edge === 'from' ? value : baseFrom,
      to: edge === 'to' ? value : baseTo,
    });
  }

  async function handleDownloadPoster() {
    if (report === null || posterBusy) return;
    setPosterBusy(true);
    setActionBanner(null);
    try {
      const model = buildPosterReportData(report, {
        masjidName: ledger.masjid.name,
        masjidCity: ledger.masjid.city,
        timeZone: ledger.masjid.timeZone,
        fundLabel: filterLabels.fundLabel,
        accountLabel: filterLabels.accountLabel,
      });
      const blob = await renderFridayPosterPng(model);
      const fileName = posterFileName(report);
      downloadPngBlob(blob, fileName);
      setActionBanner({ tone: 'success', text: `Unduhan dimulai: ${fileName}` });
    } catch (err) {
      setActionBanner({
        tone: 'danger',
        text: err instanceof Error ? err.message : t("Gagal membuat Poster WA (PNG).", "Could not create the poster."),
      });
    } finally {
      setPosterBusy(false);
    }
  }

  async function handleCopyText() {
    if (report === null) return;
    setActionBanner(null);
    const text = formatPublicReportText(report, {
      masjidName: ledger.masjid.name,
      timeZone: ledger.masjid.timeZone,
      fundLabel: filterLabels.fundLabel,
      accountLabel: filterLabels.accountLabel,
    });
    const copied = await writeClipboard(text);
    if (copied) {
      setActionBanner({ tone: 'success', text: t("Teks laporan disalin ke papan klip.", "Report copied.") });
      return;
    }
    setCopyFallback({ kind: 'report', text });
  }

  async function handleCopyCombinedFriday() {
    if (report === null) return;
    if (report.mode !== 'friday' || combinedCopyBusy) return;
    setCombinedCopyBusy(true);
    setActionBanner(null);
    try {
      const [fridayRes, studiesRes, annRes] = await Promise.all([
        apiClient.listFridaySchedules(ledger.masjid.id),
        apiClient.listStudies(ledger.masjid.id),
        apiClient.listAnnouncements(ledger.masjid.id),
      ]);
      if (!fridayRes.ok) {
        setActionBanner({ tone: 'danger', text: fridayRes.error.message });
        return;
      }
      if (!studiesRes.ok) {
        setActionBanner({ tone: 'danger', text: studiesRes.error.message });
        return;
      }
      if (!annRes.ok) {
        setActionBanner({ tone: 'danger', text: annRes.error.message });
        return;
      }
      const text = buildCombinedFridayWaText({
        masjid: ledger.masjid,
        report,
        ...(report.period.fundId !== undefined ? { fundLabel: filterLabels.fundLabel } : {}),
        ...(report.period.accountId !== undefined
          ? { accountLabel: filterLabels.accountLabel }
          : {}),
        fridaySchedules: fridayRes.data,
        studies: studiesRes.data,
        announcements: annRes.data,
        today,
        preferPeriodMatch: rangeOverride !== null,
      });
      const copied = await writeClipboard(text);
      if (copied) {
        setActionBanner({
          tone: 'success',
          text: t("Pengumuman Jumat gabungan disalin ke papan klip.", "Friday announcement copied."),
        });
        return;
      }
      setCopyFallback({ kind: 'combined', text });
    } finally {
      setCombinedCopyBusy(false);
    }
  }

  function handleDownloadCsv(delimiter: CsvDelimiter) {
    if (report === null) return;
    setActionBanner(null);
    const csv = formatPublicReportCsv(report, {
      delimiter,
      fundLabel: filterLabels.fundLabel,
      accountLabel: filterLabels.accountLabel,
    });
    const fileName = reportCsvFileName(report, filterLabels.fundLabel, filterLabels.accountLabel);
    startDownload(csv, fileName, 'text/csv;charset=utf-8');
    setActionBanner({ tone: 'success', text: `Unduhan dimulai: ${fileName}` });
  }

  function handlePrintA4() {
    if (report === null) return;
    setActionBanner(null);
    mountPrintReport(report, {
      masjidName: ledger.masjid.name,
      timeZone: ledger.masjid.timeZone,
      fundLabel: filterLabels.fundLabel,
      accountLabel: filterLabels.accountLabel,
    });
    triggerPrintWithCleanup();
  }

  function handleOpenLineReceipt(line: PublicReportLineDto) {
    const matched = ledger.entries.find((item) => item.id === line.entryId);
    onOpenReceipt(matched ?? buildEntryFallbackFromLine(line, ''));
  }

  return (
    <div className="home-section">
      <RamadanPanel key={ledger.masjid.id} ledger={ledger}/>
      <section className="panel" aria-label={t("Pilih mode laporan kas", "Choose a report")}>
        <div className="report-header-row">
          <h2>{t("Laporan Kas", "Cash report")}</h2>
          {report !== null ? (
            <span className="role-pill">{REPORT_MODE_LABELS[report.mode]}</span>
          ) : null}
        </div>

        <div className="choice-track" role="group" aria-label={t("Sudut pandang laporan", "Report type")}>
          {MODE_OPTIONS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={
                mode === item.id ? 'report-mode-btn report-mode-btn-active' : 'report-mode-btn'
              }
              aria-pressed={mode === item.id}
              onClick={() => {
                setActionBanner(null);
                setMode(item.id);
              }}
            >
              {item.label}
            </button>
          ))}
        </div>

        {mode === 'friday' ? (
          <p className="field-hint">{weekConventionText}</p>
        ) : null}

        {mode === 'monthly' ? (
          <div className="form">
            <div className="actions">
              <button
                type="button"
                className={isCurrentMonthSelected ? 'opening-mode-btn opening-mode-btn-active' : 'opening-mode-btn'}
                onClick={() => {
                  setActionBanner(null);
                  setSelectedYear(currentYear);
                  setSelectedMonth(currentMonth);
                }}
              > {t("Bulan Ini", "This month")} </button>
              <button
                type="button"
                className={isPrevMonthSelected ? 'opening-mode-btn opening-mode-btn-active' : 'opening-mode-btn'}
                onClick={() => {
                  setActionBanner(null);
                  setSelectedYear(prevMonth.year);
                  setSelectedMonth(prevMonth.month);
                }}
              > {t("Bulan Lalu", "Last month")} </button>
            </div>
            <div className="field-row">
              <SelectField
                id={`${prefix}-month`}
                label={t("Bulan", "Month")}
                value={String(selectedMonth)}
                options={monthOptions}
                onChange={(val) => {
                  setActionBanner(null);
                  setSelectedMonth(Number(val));
                }}
              />
              <SelectField
                id={`${prefix}-year`}
                label={t("Tahun", "Year")}
                value={String(selectedYear)}
                options={yearOptions}
                onChange={(val) => {
                  setActionBanner(null);
                  setSelectedYear(Number(val));
                }}
              />
            </div>
          </div>
        ) : (
          <div className="form">
            <div className="field-row">
              <TextField
                id={`${prefix}-from`}
                label={t("Dari tanggal", "From")}
                type="date"
                value={fromValue}
                onChange={(val) => {
                  handleDateChange('from', val);
                }}
              />
              <TextField
                id={`${prefix}-to`}
                label={t("Sampai tanggal", "To")}
                type="date"
                value={toValue}
                onChange={(val) => {
                  handleDateChange('to', val);
                }}
              />
            </div>
            {rangeOverride !== null ? (
              <div className="actions">
                <button
                  type="button"
                  className="button-secondary button-compact"
                  onClick={() => {
                    setActionBanner(null);
                    setRangeOverride(null);
                  }}
                > {t("Gunakan usulan pekan ini", "Use this week")} </button>
              </div>
            ) : null}
          </div>
        )}

        <div className="field-row report-filters">
          <SelectField
            id={`${prefix}-fund`}
            label={t("Filter Dana", "Filter funds")}
            value={effectiveFundId}
            options={fundOptions}
            onChange={(val) => {
              setActionBanner(null);
              setFundId(val);
            }}
          />
          <SelectField
            id={`${prefix}-account`}
            label={t("Filter Akun", "Filter accounts")}
            value={effectiveAccountId}
            options={accountOptions}
            onChange={(val) => {
              setActionBanner(null);
              setAccountId(val);
            }}
          />
        </div>
      </section>

      {rangeValidationError !== null ? (
        <StatusBanner tone="danger" message={rangeValidationError} />
      ) : null}

      {actionBanner !== null ? (
        <StatusBanner tone={actionBanner.tone} message={actionBanner.text} />
      ) : null}

      {activeState?.status === 'ready' && activeState.fromCache ? (
        <StatusBanner tone="warning" message={activeState.warningMessage} />
      ) : null}

      {activeState?.status === 'error' ? (
        <section className="panel">
          <StatusBanner tone="danger" message={activeState.errorMessage} />
          <div className="actions">
            <button
              type="button"
              className="button-secondary"
              onClick={() => {
                setLoadState(null);
                setReloadTick((c) => c + 1);
              }}
            > {t("Coba lagi", "Retry")} </button>
          </div>
        </section>
      ) : null}

      {activeState === null && rangeValidationError === null ? (
        <section className="panel" aria-live="polite">
          <p className="muted">{t("Menyusun laporan kas masjid...", "Preparing report...")}</p>
        </section>
      ) : null}

      {report !== null ? (
        <>
          <section className="panel" aria-label={t("Ringkasan periode laporan", "Reporting period")}>
            <div className="report-period-head">
              <h2>
                {formatDate(report.period.from)} {t("s.d.", "to")} {formatDate(report.period.to)}
              </h2>
              <p className="muted"> {t("Dana:", "Fund:")} {filterLabels.fundLabel} {t("| Akun:", "Account:")} {filterLabels.accountLabel}
              </p>
            </div>

            <dl className="report-summary-list">
              {summaryRows.map((row) => (
                <div
                  key={row.key}
                  className={
                    row.isTotal
                      ? 'report-summary-row report-summary-total'
                      : 'report-summary-row'
                  }
                >
                  <dt>{row.label}</dt>
                  <dd className="tabular-nums">{row.valueText}</dd>
                </div>
              ))}
            </dl>

            <p className="field-hint">{PUBLIC_TRANSFER_NOTE}</p>
            <p className="field-hint"> {t("Versi buku", "Ledger version")} {String(report.revision)} {t("| Diterbitkan", "Issued")}{' '}
              {formatDateTime(report.issuedAt, ledger.masjid.timeZone)}
            </p>
          </section>

          {report.mode === 'category' && report.categoryBreakdown !== undefined ? (
            <section className="panel" aria-label={t("Grafik dan rincian per kategori", "Chart and breakdown")}>
              <h2>{t("Rincian Per Kategori", "By category")}</h2>
              <CategoryChartSvg breakdown={report.categoryBreakdown} />
              <CategorySubtotalTable
                heading="Kategori Uang Masuk"
                items={report.categoryBreakdown.income}
                total={report.categoryBreakdown.incomeTotal}
              />
              <CategorySubtotalTable
                heading="Kategori Uang Keluar"
                items={report.categoryBreakdown.expense}
                total={report.categoryBreakdown.expenseTotal}
              />
            </section>
          ) : null}

          <section className="panel" aria-label={t("Daftar transaksi laporan publik", "Public report transactions")}>
            <div className="entries-header-row">
              <h2>{t("Rincian Transaksi Publik", "Public transactions")}</h2>
              <span className="muted tabular-nums">{String(report.lines.length)} {t("baris", "rows")}</span>
            </div>

            {report.lines.length === 0 ? (
              <p className="muted">{t("Tidak ada catatan transaksi pada periode dan filter ini.", "No transactions match this period and filter.")}</p>
            ) : (
              <ol className="hub-list">
                {report.lines.map((line, index) => {
                  const amountText =
                    line.amount >= 0
                      ? `+${formatRupiah(line.amount)}`
                      : `-${formatRupiah(-line.amount)}`;
                  const amountClass =
                    line.kind === 'income'
                      ? 'entry-amount entry-amount-income'
                      : line.kind === 'expense'
                        ? 'entry-amount entry-amount-expense'
                        : 'entry-amount';
                  return (
                    <li
                      key={`${line.entryId}:${line.fundId}:${line.accountId}:${String(index)}`}
                      className="report-line-item"
                    >
                      <div className="entry-row-top">
                        <div className="entry-row-title-wrap">
                          <span className="entry-row-title">
                            {line.publicNote.trim() !== ''
                              ? line.publicNote.trim()
                              : (line.categoryName ?? publicLineKindLabel(line))}
                          </span>
                          <span className="hub-row-sub">
                            {[
                              formatDate(line.date),
                              publicLineKindLabel(line),
                              line.categoryName ?? '',
                              `${line.fundName} / ${line.accountName}`,
                            ]
                              .filter((part) => part !== '')
                              .join(' · ')}
                          </span>
                        </div>
                        <span className={`${amountClass} tabular-nums`}>{amountText}</span>
                      </div>
                      {line.kind === 'income' && line.amount > 0 ? (
                        <div className="entry-row-actions">
                          <button
                            type="button"
                            className="button-secondary button-compact"
                            onClick={() => {
                              handleOpenLineReceipt(line);
                            }}
                          > {t("Kuitansi", "Receipt")} </button>
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ol>
            )}
          </section>

          <div className="bottom-dock report-dock" aria-label={t("Ekspor dan bagikan laporan", "Export and share")}>
            <div className="report-dock-primary">
              <button
                type="button"
                className="quick-btn quick-income"
                disabled={posterBusy}
                onClick={() => {
                  void handleDownloadPoster();
                }}
              >
                <DownloadIcon />
                <span>{posterBusy ? t("Menyiapkan...", "Preparing...") : t("Poster WA (PNG)", "WhatsApp poster (PNG)")}</span>
              </button>
              <button
                type="button"
                className="quick-btn quick-transfer"
                onClick={() => {
                  void handleCopyText();
                }}
              >
                <CopyIcon />
                <span>{t("Salin Teks", "Copy text")}</span>
              </button>
            </div>
            {report.mode === 'friday' ? (
              <button
                type="button"
                className="report-sub-btn report-combined-btn"
                disabled={combinedCopyBusy}
                onClick={() => {
                  void handleCopyCombinedFriday();
                }}
              >
                <CopyIcon />
                <span>
                  {combinedCopyBusy
                    ? t("Menyiapkan pengumuman...", "Preparing announcement...")
                    : t("Salin Pengumuman Jumat Gabungan", "Copy combined Friday announcement")}
                </span>
              </button>
            ) : null}
            <div className="report-dock-secondary">
              <button
                type="button"
                className="report-sub-btn"
                onClick={handlePrintA4}
              >
                <PrinterIcon />
                <span>{t("Cetak A4", "Print A4")}</span>
              </button>
              <button
                type="button"
                className="report-sub-btn"
                onClick={() => {
                  handleDownloadCsv(';');
                }}
              >
                <span>CSV (;)</span>
              </button>
              <button
                type="button"
                className="report-sub-btn"
                onClick={() => {
                  handleDownloadCsv(',');
                }}
              >
                <span>CSV (,)</span>
              </button>
            </div>
          </div>
        </>
      ) : null}

      {copyFallback !== null ? (
        <CopyFallbackModal
          title={
            copyFallback.kind === 'combined'
              ? t("Salin Pengumuman Jumat Gabungan", "Copy combined Friday announcement")
              : t("Salin Teks Laporan", "Copy report")
          }
          description={
            copyFallback.kind === 'combined'
              ? t("Akses papan klip dibatasi browser. Salin seluruh teks pengumuman dari kotak di bawah ini.", "Clipboard blocked. Copy the full text below.")
              : t("Akses papan klip dibatasi browser. Salin seluruh teks laporan dari kotak di bawah ini.", "Clipboard blocked. Copy the full announcement below.")
          }
          value={copyFallback.text}
          fieldLabel={
            copyFallback.kind === 'combined'
              ? t("Teks pengumuman Jumat gabungan", "Combined Friday announcement")
              : t("Teks laporan publik", "Public report")
          }
          multiline
          onClose={() => {
            setCopyFallback(null);
          }}
        />
      ) : null}
    </div>
  );
}
