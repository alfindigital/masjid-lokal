import { t } from '../../ui/i18n';
import { foreign, bookCurrency } from '../../ui/book-money';
import { useId, useMemo, useRef, useState, type ChangeEvent } from 'react';
import type { BankPresetId } from '../../../domain/bank-presets';
import { utf8ByteLength } from '../../../domain/capacity';
import { CSV_MAX_BYTES } from '../../../domain/limits';
import {
  apiClient,
  type CsvImportMapping,
  type CsvImportPreviewDto,
  type CsvImportRequestBase,
  type LedgerResponseDto,
} from '../../api/client';
import { StatusBanner } from '../../ui/StatusBanner';
import { startDownload } from '../../ui/download';
import { FormAlert, SelectField, TextField, type SelectOption, type SummaryItem } from '../../ui/fields';
import { DownloadIcon } from '../../ui/icons';
import {
  activeAccountOptions,
  activeCategoryOptions,
  activeFundOptions,
  firstActiveId,
} from '../ledger/ledger-helpers';

interface ImportExportPageProps {
  ledger: LedgerResponseDto;
  canImport: boolean;
  canExport: boolean;
  onReloadWorkspace: () => Promise<LedgerResponseDto | null>;
  onBack: () => void;
}

const PRESET_LABEL: Record<BankPresetId, string> = {
  bca: t("Preset Bank BCA", "BCA preset"),
  bsi: t("Preset Bank BSI", "BSI preset"),
  mandiri: t("Preset Bank Mandiri", "Mandiri preset"),
};

const DELIMITER_OPTIONS: readonly SelectOption[] = [
  { value: 'auto', label: t("Deteksi otomatis", "Auto-detect") },
  { value: ';', label: t("Titik koma (;)", "Semicolon (;)") },
  { value: ',', label: t("Koma (,)", "Comma (,)") },
];

function exportJsonFileName(slug: string, revision: number): string {
  const safeSlug = slug.replace(/[^a-z0-9-]/gi, '-') || 'masjid';
  return `cadangan-${safeSlug}-versi-${String(revision)}.json`;
}

function summarizeApiFieldErrors(fieldErrors: Record<string, string> | undefined): SummaryItem[] {
  if (fieldErrors === undefined) return [];
  return Object.values(fieldErrors)
    .slice(0, 12)
    .map((text) => ({ fieldId: null, text }));
}

export function ImportExportPage({
  ledger,
  canImport,
  canExport,
  onReloadWorkspace,
  onBack,
}: ImportExportPageProps) {
  const prefix = useId();
  const [exportBusy, setExportBusy] = useState(false);

  // CSV Import state
  const [csvFileName, setCsvFileName] = useState('');
  const [csvText, setCsvText] = useState('');
  const [delimiterChoice, setDelimiterChoice] = useState<'auto' | ';' | ','>('auto');
  const [fundId, setFundId] = useState(() => firstActiveId(ledger.funds));
  const [accountId, setAccountId] = useState(() => firstActiveId(ledger.accounts));
  const [defaultIncomeCatId, setDefaultIncomeCatId] = useState(() =>
    firstActiveId(ledger.categories.filter((c) => c.kind === 'income')),
  );
  const [defaultExpenseCatId, setDefaultExpenseCatId] = useState(() =>
    firstActiveId(ledger.categories.filter((c) => c.kind === 'expense')),
  );
  const [mapDate, setMapDate] = useState('');
  const [mapKind, setMapKind] = useState('');
  const [mapAmount, setMapAmount] = useState('');
  const [mapDebit, setMapDebit] = useState('');
  const [mapCredit, setMapCredit] = useState('');
  const [mapNote, setMapNote] = useState('');

  const [csvPreview, setCsvPreview] = useState<CsvImportPreviewDto | null>(null);
  const [warningsConfirmed, setWarningsConfirmed] = useState(false);
  const [csvBusy, setCsvBusy] = useState<'preview' | 'commit' | null>(null);
  const csvCmdRef = useRef<string | null>(null);

  // v0.1.0 JSON Import state
  const [v1FileName, setV1FileName] = useState('');
  const [v1Text, setV1Text] = useState('');
  const [v1Busy, setV1Busy] = useState(false);
  const v1CmdRef = useRef<string | null>(null);

  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [alertMessage, setAlertMessage] = useState<string | null>(null);
  const [alertItems, setAlertItems] = useState<SummaryItem[]>([]);

  const fundOptions = useMemo<SelectOption[]>(
    () => [{ value: '', label: t("Tidak dipilih (pakai kolom CSV)", "Use CSV column") }, ...activeFundOptions(ledger.funds)],
    [ledger.funds],
  );
  const accountOptions = useMemo<SelectOption[]>(
    () => [
      { value: '', label: t("Tidak dipilih (pakai kolom CSV)", "Use CSV column") },
      ...activeAccountOptions(ledger.accounts),
    ],
    [ledger.accounts],
  );
  const incomeCatOptions = useMemo<SelectOption[]>(
    () => [
      { value: '', label: t("Tidak dipilih (pakai kolom CSV)", "Use CSV column") },
      ...activeCategoryOptions(ledger.categories, 'income'),
    ],
    [ledger.categories],
  );
  const expenseCatOptions = useMemo<SelectOption[]>(
    () => [
      { value: '', label: t("Tidak dipilih (pakai kolom CSV)", "Use CSV column") },
      ...activeCategoryOptions(ledger.categories, 'expense'),
    ],
    [ledger.categories],
  );

  function clearCsvPreview() {
    setCsvPreview(null);
    setWarningsConfirmed(false);
    csvCmdRef.current = null;
  }

  function buildCsvRequestBase(): CsvImportRequestBase {
    const mapping: CsvImportMapping = {};
    if (delimiterChoice !== 'auto') mapping.delimiter = delimiterChoice;
    if (mapDate.trim() !== '') mapping.date = mapDate.trim();
    if (mapKind.trim() !== '') mapping.kind = mapKind.trim();
    if (mapAmount.trim() !== '') mapping.amount = mapAmount.trim();
    if (mapDebit.trim() !== '') mapping.debit = mapDebit.trim();
    if (mapCredit.trim() !== '') mapping.credit = mapCredit.trim();
    if (mapNote.trim() !== '') mapping.publicNote = mapNote.trim();

    return {
      csvText,
      ...(fundId !== '' ? { fundId } : {}),
      ...(accountId !== '' ? { accountId } : {}),
      ...(defaultIncomeCatId !== '' ? { defaultIncomeCategoryId: defaultIncomeCatId } : {}),
      ...(defaultExpenseCatId !== '' ? { defaultExpenseCategoryId: defaultExpenseCatId } : {}),
      ...(Object.keys(mapping).length > 0 ? { mapping } : {}),
    };
  }

  async function handleExportJson() {
    if (!canExport || exportBusy) return;
    setExportBusy(true);
    setStatusBanner(null);
    setAlertMessage(null);
    setAlertItems([]);
    try {
      const res = await apiClient.exportMasjidJson(ledger.masjid.id);
      if (!res.ok) {
        setAlertMessage(res.error.message);
        return;
      }
      const fileName = exportJsonFileName(ledger.masjid.slug, res.data.masjid.ledgerRevision);
      startDownload(JSON.stringify(res.data, null, 2), fileName, 'application/json');
      setStatusBanner(`Unduhan dimulai: ${fileName}`);
    } finally {
      setExportBusy(false);
    }
  }

  async function handleCsvFileChange(event: ChangeEvent<HTMLInputElement>) {
    const inputEl = event.currentTarget;
    const file = inputEl.files?.[0];
    inputEl.value = '';
    if (file === undefined) return;

    setStatusBanner(null);
    setAlertMessage(null);
    setAlertItems([]);
    clearCsvPreview();

    if (file.size > CSV_MAX_BYTES) {
      setAlertMessage(t("Ukuran file CSV melebihi batas maksimal 5 MiB.", "CSV exceeds 5 MiB."));
      return;
    }

    const text = await file.text();
    if (utf8ByteLength(text) > CSV_MAX_BYTES) {
      setAlertMessage(t("Ukuran file CSV melebihi batas maksimal 5 MiB.", "CSV exceeds 5 MiB."));
      return;
    }

    setCsvFileName(file.name);
    setCsvText(text);
  }

  async function handlePreviewCsv() {
    if (!canImport || csvBusy !== null) return;
    if (csvText.trim() === '') {
      setAlertMessage(t("Pilih file CSV terlebih dahulu sebelum membuat pratinjau.", "Choose a CSV before previewing."));
      setAlertItems([]);
      return;
    }

    setCsvBusy('preview');
    setStatusBanner(null);
    setAlertMessage(null);
    setAlertItems([]);
    clearCsvPreview();

    try {
      const res = await apiClient.previewCsvImport(ledger.masjid.id, buildCsvRequestBase());
      if (!res.ok) {
        setAlertMessage(res.error.message);
        setAlertItems(summarizeApiFieldErrors(res.error.fieldErrors));
        return;
      }
      setCsvPreview(res.data);
      setWarningsConfirmed(res.data.warnings.length === 0);
    } finally {
      setCsvBusy(null);
    }
  }

  async function handleCommitCsv() {
    if (!canImport || csvPreview === null || csvBusy !== null) return;
    if (csvPreview.warnings.length > 0 && !warningsConfirmed) {
      setAlertMessage(t("Centang konfirmasi peringatan terlebih dahulu sebelum menyimpan impor.", "Confirm the warnings first."));
      setAlertItems([]);
      return;
    }

    const cmdId = csvCmdRef.current ?? crypto.randomUUID();
    csvCmdRef.current = cmdId;

    setCsvBusy('commit');
    setStatusBanner(null);
    setAlertMessage(null);
    setAlertItems([]);

    try {
      const res = await apiClient.commitCsvImport(ledger.masjid.id, {
        ...buildCsvRequestBase(),
        commandId: cmdId,
        expectedRevision: csvPreview.revision,
      });

      if (!res.ok) {
        if (res.error.code === 'STALE_REVISION') {
          clearCsvPreview();
          await onReloadWorkspace();
          setAlertMessage(
            t("Data kas telah diubah pengurus lain. Data terbaru sudah dimuat ulang, silakan klik Pratinjau Impor CSV kembali.", "Ledger changed. Review the latest data."),
          );
          return;
        }
        if (res.error.code !== 'NETWORK_ERROR') {
          csvCmdRef.current = null;
        }
        setAlertMessage(res.error.message);
        setAlertItems(summarizeApiFieldErrors(res.error.fieldErrors));
        return;
      }

      clearCsvPreview();
      setCsvFileName('');
      setCsvText('');
      await onReloadWorkspace();
      setStatusBanner(`Berhasil mengimpor ${String(res.data.addedCount)} transaksi dari CSV.`);
    } finally {
      setCsvBusy(null);
    }
  }

  async function handleV1FileChange(event: ChangeEvent<HTMLInputElement>) {
    const inputEl = event.currentTarget;
    const file = inputEl.files?.[0];
    inputEl.value = '';
    if (file === undefined) return;

    setStatusBanner(null);
    setAlertMessage(null);
    setAlertItems([]);
    v1CmdRef.current = null;

    if (file.size > CSV_MAX_BYTES) {
      setAlertMessage(t("Ukuran file cadangan v0.1.0 melebihi batas maksimal 5 MiB.", "Backup exceeds 5 MiB."));
      return;
    }

    const text = await file.text();
    if (utf8ByteLength(text) > CSV_MAX_BYTES) {
      setAlertMessage(t("Ukuran file cadangan v0.1.0 melebihi batas maksimal 5 MiB.", "Backup exceeds 5 MiB."));
      return;
    }

    setV1FileName(file.name);
    setV1Text(text);
  }

  async function handleCommitV1Json() {
    if (!canImport || v1Busy) return;
    if (v1Text.trim() === '') {
      setAlertMessage(t("Pilih file JSON cadangan v0.1.0 terlebih dahulu.", "Choose a v0.1.0 JSON backup."));
      setAlertItems([]);
      return;
    }

    try {
      JSON.parse(v1Text);
    } catch {
      setAlertMessage(t("File yang dipilih bukan JSON yang valid.", "Invalid JSON file."));
      setAlertItems([]);
      return;
    }

    const cmdId = v1CmdRef.current ?? crypto.randomUUID();
    v1CmdRef.current = cmdId;

    setV1Busy(true);
    setStatusBanner(null);
    setAlertMessage(null);
    setAlertItems([]);

    try {
      const res = await apiClient.importV1Json(ledger.masjid.id, {
        backupText: v1Text,
        commandId: cmdId,
        expectedRevision: ledger.revision,
      });

      if (!res.ok) {
        if (res.error.code === 'STALE_REVISION') {
          v1CmdRef.current = null;
          await onReloadWorkspace();
          setAlertMessage(
            t("Data masjid baru saja berubah. Data terbaru sudah dimuat ulang, silakan coba impor kembali.", "Mosque data changed. Review the latest version."),
          );
          return;
        }
        if (res.error.code !== 'NETWORK_ERROR') {
          v1CmdRef.current = null;
        }
        setAlertMessage(res.error.message);
        setAlertItems(summarizeApiFieldErrors(res.error.fieldErrors));
        return;
      }

      v1CmdRef.current = null;
      setV1FileName('');
      setV1Text('');
      await onReloadWorkspace();
      setStatusBanner(
        `Migrasi cadangan v0.1.0 selesai: ${String(res.data.addedCount)} catatan berhasil dipindahkan.`,
      );
    } finally {
      setV1Busy(false);
    }
  }

  const busy = exportBusy || csvBusy !== null || v1Busy;

  return (
    <div className="data-stack">
      <section className="panel" aria-label={t("Impor dan ekspor data masjid", "Import and export")}>
        <div className="hub-page-head">
          <div>
            <h2>{t("Impor & Ekspor Data", "Import and export data")}</h2>
            <p className="muted"> {t("Unduh cadangan penuh JSON atau impor transaksi CSV.", "Download a JSON backup or import CSV entries.")} </p>
          </div>
          <button type="button" className="button-secondary button-compact" onClick={onBack}> {t("Kembali", "Back")} </button>
        </div>
      </section>

      <StatusBanner tone="success" message={statusBanner} />
      <FormAlert message={alertMessage} items={alertItems} />

      {canExport ? (
        <section className="panel" aria-label={t("Ekspor cadangan JSON penuh", "Full JSON export")}>
          <h3>{t("Ekspor Cadangan JSON Penuh", "Full JSON backup")}</h3>
          <p className="muted"> {t("Menyertakan profil masjid, dana, akun, kategori, seluruh catatan kas, target dana, jadwal Jumat, kajian rutin, pengumuman, inventaris aset dan riwayatnya, data Zakat & Kurban, pengaturan Layar TV, serta riwayat audit dalam format JSON terbuka.", "Includes profile, funds, accounts, categories and private records. Store securely.")} </p>
          <button
            type="button"
            className="button-primary"
            disabled={busy}
            onClick={() => {
              void handleExportJson();
            }}
          >
            <DownloadIcon />
            <span>{exportBusy ? t("Menyiapkan cadangan...", "Preparing backup...") : t("Unduh Cadangan JSON", "Download JSON backup")}</span>
          </button>
        </section>
      ) : null}

      {canImport ? (
        <>
          <section className="panel" aria-label={t("Impor CSV mutasi bank atau umum", "Bank or general CSV import")}>
            <h3>{foreign() ? t("Impor CSV", "Import CSV") : t("Impor CSV (Mutasi Bank BCA/BSI/Mandiri & Umum)", "Import bank or general CSV")}</h3>
            {foreign() ? <p>{t("Gunakan CSV umum UTF-8 hingga 5 MiB. Isi kolom currency dengan", "Use UTF-8 CSV up to 5 MiB. Set the currency column to")} {bookCurrency()} {t("dan satu kolom nominal, contoh 12.50. Cadangan lama hanya untuk IDR.", "and use a single amount column such as 12.50. Legacy backups require IDR.")}</p> : (
            <p className="muted"> {t("Pilih file CSV UTF-8 (maksimal 5 MiB). Sistem mendeteksi format preset BCA, BSI, Mandiri, maupun CSV umum secara otomatis.", "Choose a UTF-8 CSV up to 5 MiB. Review the preview before importing.")} </p>)}

            <div className="form">
              <div className="field">
                <label htmlFor={`${prefix}-csvFile`}>{t("Pilih file CSV", "Choose CSV")}</label>
                <input
                  id={`${prefix}-csvFile`}
                  type="file"
                  accept=".csv,text/csv"
                  disabled={busy}
                  onChange={(e) => {
                    void handleCsvFileChange(e);
                  }}
                />
                {csvFileName !== '' ? (
                  <p className="field-hint">{t("File terpilih:", "Selected file:")} {csvFileName}</p>
                ) : null}
              </div>

              <SelectField
                id={`${prefix}-delimiter`}
                label={t("Pemisah kolom", "Delimiter")}
                value={delimiterChoice}
                options={DELIMITER_OPTIONS}
                onChange={(val) => {
                  clearCsvPreview();
                  setDelimiterChoice(val as 'auto' | ';' | ',');
                }}
                disabled={busy}
              />

              <div className="field-row">
                <SelectField
                  id={`${prefix}-fundId`}
                  label={t("Dana bawaan", "Default fund")}
                  value={fundId}
                  options={fundOptions}
                  onChange={(val) => {
                    clearCsvPreview();
                    setFundId(val);
                  }}
                  disabled={busy}
                />
                <SelectField
                  id={`${prefix}-accountId`}
                  label={t("Akun bawaan", "Default account")}
                  value={accountId}
                  options={accountOptions}
                  onChange={(val) => {
                    clearCsvPreview();
                    setAccountId(val);
                  }}
                  disabled={busy}
                />
              </div>

              <div className="field-row">
                <SelectField
                  id={`${prefix}-defaultIncomeCat`}
                  label={t("Kategori pemasukan bawaan", "Default income category")}
                  value={defaultIncomeCatId}
                  options={incomeCatOptions}
                  onChange={(val) => {
                    clearCsvPreview();
                    setDefaultIncomeCatId(val);
                  }}
                  disabled={busy}
                />
                <SelectField
                  id={`${prefix}-defaultExpenseCat`}
                  label={t("Kategori pengeluaran bawaan", "Default expense category")}
                  value={defaultExpenseCatId}
                  options={expenseCatOptions}
                  onChange={(val) => {
                    clearCsvPreview();
                    setDefaultExpenseCatId(val);
                  }}
                  disabled={busy}
                />
              </div>

              <details className="import-mapping-details">
                <summary>{t("Sesuaikan nama kolom CSV secara manual (opsional)", "Map CSV columns manually (optional)")}</summary>
                <div className="form import-mapping-body">
                  <div className="field-row">
                    <TextField
                      id={`${prefix}-mapDate`}
                      label={t("Kolom tanggal", "Date column")}
                      value={mapDate}
                      onChange={(val) => {
                        clearCsvPreview();
                        setMapDate(val);
                      }}
                      placeholder={t("Tanggal", "Date")}
                      disabled={busy}
                    />
                    <TextField
                      id={`${prefix}-mapKind`}
                      label={t("Kolom jenis", "Type column")}
                      value={mapKind}
                      onChange={(val) => {
                        clearCsvPreview();
                        setMapKind(val);
                      }}
                      placeholder={t("Jenis", "Type")}
                      disabled={busy}
                    />
                  </div>
                  <div className="field-row">
                    <TextField
                      id={`${prefix}-mapAmount`}
                      label={t("Kolom nominal tunggal", "Single amount column")}
                      value={mapAmount}
                      onChange={(val) => {
                        clearCsvPreview();
                        setMapAmount(val);
                      }}
                      placeholder={t("Jumlah", "Quantity")}
                      disabled={busy}
                    />
                    <TextField
                      id={`${prefix}-mapNote`}
                      label={t("Kolom keterangan", "Description column")}
                      value={mapNote}
                      onChange={(val) => {
                        clearCsvPreview();
                        setMapNote(val);
                      }}
                      placeholder={t("Keterangan", "Description")}
                      disabled={busy}
                    />
                  </div>
                  <div className="field-row">
                    <TextField
                      id={`${prefix}-mapDebit`}
                      label={t("Kolom Debit (keluar)", "Debit column (expense)")}
                      value={mapDebit}
                      onChange={(val) => {
                        clearCsvPreview();
                        setMapDebit(val);
                      }}
                      placeholder="Debit"
                      disabled={busy}
                    />
                    <TextField
                      id={`${prefix}-mapCredit`}
                      label={t("Kolom Kredit (masuk)", "Credit column (income)")}
                      value={mapCredit}
                      onChange={(val) => {
                        clearCsvPreview();
                        setMapCredit(val);
                      }}
                      placeholder={t("Kredit", "Credit")}
                      disabled={busy}
                    />
                  </div>
                </div>
              </details>

              <button
                type="button"
                className="button-secondary"
                disabled={busy || csvText.trim() === ''}
                onClick={() => {
                  void handlePreviewCsv();
                }}
              >
                {csvBusy === 'preview' ? t("Memeriksa CSV...", "Checking CSV...") : t("Pratinjau Impor CSV", "Preview import")}
              </button>

              {csvPreview !== null ? (
                <div className="invite-summary" role="region" aria-label={t("Hasil pratinjau impor CSV", "Import preview")}>
                  <p className="hub-row-title"> {t("Siap mengimpor", "Ready to import")} {String(csvPreview.addedCount)} {t("transaksi", "transactions")} </p>
                  <p className="hub-row-sub"> {t("Format:", "Format:")}{' '}
                    {csvPreview.preset !== null ? PRESET_LABEL[csvPreview.preset] : t("CSV Umum", "General CSV")} |{' '} {t("Pemisah &quot;", "Delimiter “")}{csvPreview.delimiter}{t("&quot;", "”")} </p>
                  <p className="field-hint"> {t("Sidik sumber:", "Source fingerprint:")} {csvPreview.sourceSha256.slice(0, 12)}...
                  </p>

                  {csvPreview.warnings.length > 0 ? (
                    <div className="restricted-box">
                      <p className="restricted-box-title"> {t("Peringatan kemiripan transaksi (", "Possible duplicates (")}{String(csvPreview.warnings.length)})
                      </p>
                      <ul className="import-warning-list">
                        {csvPreview.warnings.slice(0, 8).map((warn) => (
                          <li key={warn}>{warn}</li>
                        ))}
                      </ul>
                      <div className="field-check">
                        <input
                          id={`${prefix}-confirmCsvWarnings`}
                          type="checkbox"
                          checked={warningsConfirmed}
                          disabled={busy}
                          onChange={(e) => {
                            setWarningsConfirmed(e.currentTarget.checked);
                          }}
                        />
                        <label htmlFor={`${prefix}-confirmCsvWarnings`}> {t("Saya sudah memeriksa peringatan dan tetap ingin mengimpor", "I checked the warnings and want to proceed.")} </label>
                      </div>
                    </div>
                  ) : null}

                  <button
                    type="button"
                    className="button-primary"
                    disabled={
                      busy || (csvPreview.warnings.length > 0 && !warningsConfirmed)
                    }
                    onClick={() => {
                      void handleCommitCsv();
                    }}
                  >
                    {csvBusy === 'commit'
                      ? t("Menyimpan impor...", "Saving import...")
                      : `Simpan ${String(csvPreview.addedCount)} Transaksi`}
                  </button>
                </div>
              ) : null}
            </div>
          </section>

          {!foreign() && <section className="panel" aria-label={t("Migrasi cadangan v0.1.0 JSON", "Migrate v0.1.0 JSON backup")}>
            <h3>{t("Migrasi Buku Masjid Lokal v0.1.0 (JSON)", "Migrate Masjid Lokal v0.1.0 (JSON)")}</h3>
            <p className="muted"> {t("Khusus masjid yang masih kosong (belum punya catatan kas atau target dana). Seluruh master, saldo, dan riwayat koreksi v0.1.0 akan dipindahkan sekaligus.", "Only available for empty ledgers. Review the backup before proceeding.")} </p>

            {ledger.totalEntries > 0 ? (
              <StatusBanner
                tone="warning"
                message="Masjid aktif ini sudah memiliki transaksi kas. Buat masjid baru yang kosong untuk memigrasikan buku v0.1.0."
              />
            ) : null}

            <div className="form">
              <div className="field">
                <label htmlFor={`${prefix}-v1File`}>{t("Pilih file cadangan JSON v0.1.0", "Choose v0.1.0 backup")}</label>
                <input
                  id={`${prefix}-v1File`}
                  type="file"
                  accept=".json,application/json"
                  disabled={busy || ledger.totalEntries > 0}
                  onChange={(e) => {
                    void handleV1FileChange(e);
                  }}
                />
                {v1FileName !== '' ? (
                  <p className="field-hint">{t("File terpilih:", "Selected file:")} {v1FileName}</p>
                ) : null}
              </div>

              <button
                type="button"
                className="button-primary"
                disabled={busy || ledger.totalEntries > 0 || v1Text.trim() === ''}
                onClick={() => {
                  void handleCommitV1Json();
                }}
              >
                {v1Busy ? t("Memigrasikan data...", "Migrating...") : t("Impor Cadangan v0.1.0", "Import v0.1.0 backup")}
              </button>
            </div>
          </section>}
        </>
      ) : null}
    </div>
  );
}
