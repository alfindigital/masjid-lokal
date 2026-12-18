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
  bca: 'Preset Bank BCA',
  bsi: 'Preset Bank BSI',
  mandiri: 'Preset Bank Mandiri',
};

const DELIMITER_OPTIONS: readonly SelectOption[] = [
  { value: 'auto', label: 'Deteksi otomatis' },
  { value: ';', label: 'Titik koma (;)' },
  { value: ',', label: 'Koma (,)' },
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
    () => [{ value: '', label: 'Tidak dipilih (pakai kolom CSV)' }, ...activeFundOptions(ledger.funds)],
    [ledger.funds],
  );
  const accountOptions = useMemo<SelectOption[]>(
    () => [
      { value: '', label: 'Tidak dipilih (pakai kolom CSV)' },
      ...activeAccountOptions(ledger.accounts),
    ],
    [ledger.accounts],
  );
  const incomeCatOptions = useMemo<SelectOption[]>(
    () => [
      { value: '', label: 'Tidak dipilih (pakai kolom CSV)' },
      ...activeCategoryOptions(ledger.categories, 'income'),
    ],
    [ledger.categories],
  );
  const expenseCatOptions = useMemo<SelectOption[]>(
    () => [
      { value: '', label: 'Tidak dipilih (pakai kolom CSV)' },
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
      setAlertMessage('Ukuran file CSV melebihi batas maksimal 5 MiB.');
      return;
    }

    const text = await file.text();
    if (utf8ByteLength(text) > CSV_MAX_BYTES) {
      setAlertMessage('Ukuran file CSV melebihi batas maksimal 5 MiB.');
      return;
    }

    setCsvFileName(file.name);
    setCsvText(text);
  }

  async function handlePreviewCsv() {
    if (!canImport || csvBusy !== null) return;
    if (csvText.trim() === '') {
      setAlertMessage('Pilih file CSV terlebih dahulu sebelum membuat pratinjau.');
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
      setAlertMessage('Centang konfirmasi peringatan terlebih dahulu sebelum menyimpan impor.');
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
            'Data kas telah diubah pengurus lain. Data terbaru sudah dimuat ulang, silakan klik Pratinjau Impor CSV kembali.',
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
      setAlertMessage('Ukuran file cadangan v0.1.0 melebihi batas maksimal 5 MiB.');
      return;
    }

    const text = await file.text();
    if (utf8ByteLength(text) > CSV_MAX_BYTES) {
      setAlertMessage('Ukuran file cadangan v0.1.0 melebihi batas maksimal 5 MiB.');
      return;
    }

    setV1FileName(file.name);
    setV1Text(text);
  }

  async function handleCommitV1Json() {
    if (!canImport || v1Busy) return;
    if (v1Text.trim() === '') {
      setAlertMessage('Pilih file JSON cadangan v0.1.0 terlebih dahulu.');
      setAlertItems([]);
      return;
    }

    try {
      JSON.parse(v1Text);
    } catch {
      setAlertMessage('File yang dipilih bukan JSON yang valid.');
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
            'Data masjid baru saja berubah. Data terbaru sudah dimuat ulang, silakan coba impor kembali.',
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
      <section className="panel" aria-label="Impor dan ekspor data masjid">
        <div className="hub-page-head">
          <div>
            <h2>Impor & Ekspor Data</h2>
            <p className="muted">
              Data masjid bebas dikunci. Unduh cadangan penuh JSON kapan saja atau impor mutasi
              CSV dan buku v0.1.0.
            </p>
          </div>
          <button type="button" className="button-secondary button-compact" onClick={onBack}>
            Kembali
          </button>
        </div>
      </section>

      <StatusBanner tone="success" message={statusBanner} />
      <FormAlert message={alertMessage} items={alertItems} />

      {canExport ? (
        <section className="panel" aria-label="Ekspor cadangan JSON penuh">
          <h3>Ekspor Cadangan JSON Penuh</h3>
          <p className="muted">
            Menyertakan profil masjid, dana, akun, kategori, seluruh catatan kas, target dana, jadwal
            Jumat, kajian rutin, pengumuman, inventaris aset dan riwayatnya, data Zakat & Kurban,
            pengaturan Layar TV, serta riwayat audit dalam format JSON terbuka.
          </p>
          <button
            type="button"
            className="button-primary"
            disabled={busy}
            onClick={() => {
              void handleExportJson();
            }}
          >
            <DownloadIcon />
            <span>{exportBusy ? 'Menyiapkan cadangan...' : 'Unduh Cadangan JSON'}</span>
          </button>
        </section>
      ) : null}

      {canImport ? (
        <>
          <section className="panel" aria-label="Impor CSV mutasi bank atau umum">
            <h3>Impor CSV (Mutasi Bank BCA/BSI/Mandiri & Umum)</h3>
            <p className="muted">
              Pilih file CSV UTF-8 (maksimal 5 MiB). Sistem mendeteksi format preset BCA, BSI,
              Mandiri, maupun CSV umum secara otomatis.
            </p>

            <div className="form">
              <div className="field">
                <label htmlFor={`${prefix}-csvFile`}>Pilih file CSV</label>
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
                  <p className="field-hint">File terpilih: {csvFileName}</p>
                ) : null}
              </div>

              <SelectField
                id={`${prefix}-delimiter`}
                label="Pemisah kolom"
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
                  label="Dana bawaan"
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
                  label="Akun bawaan"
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
                  label="Kategori pemasukan bawaan"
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
                  label="Kategori pengeluaran bawaan"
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
                <summary>Sesuaikan nama kolom CSV secara manual (opsional)</summary>
                <div className="form import-mapping-body">
                  <div className="field-row">
                    <TextField
                      id={`${prefix}-mapDate`}
                      label="Kolom tanggal"
                      value={mapDate}
                      onChange={(val) => {
                        clearCsvPreview();
                        setMapDate(val);
                      }}
                      placeholder="Tanggal"
                      disabled={busy}
                    />
                    <TextField
                      id={`${prefix}-mapKind`}
                      label="Kolom jenis"
                      value={mapKind}
                      onChange={(val) => {
                        clearCsvPreview();
                        setMapKind(val);
                      }}
                      placeholder="Jenis"
                      disabled={busy}
                    />
                  </div>
                  <div className="field-row">
                    <TextField
                      id={`${prefix}-mapAmount`}
                      label="Kolom nominal tunggal"
                      value={mapAmount}
                      onChange={(val) => {
                        clearCsvPreview();
                        setMapAmount(val);
                      }}
                      placeholder="Jumlah"
                      disabled={busy}
                    />
                    <TextField
                      id={`${prefix}-mapNote`}
                      label="Kolom keterangan"
                      value={mapNote}
                      onChange={(val) => {
                        clearCsvPreview();
                        setMapNote(val);
                      }}
                      placeholder="Keterangan"
                      disabled={busy}
                    />
                  </div>
                  <div className="field-row">
                    <TextField
                      id={`${prefix}-mapDebit`}
                      label="Kolom Debit (keluar)"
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
                      label="Kolom Kredit (masuk)"
                      value={mapCredit}
                      onChange={(val) => {
                        clearCsvPreview();
                        setMapCredit(val);
                      }}
                      placeholder="Kredit"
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
                {csvBusy === 'preview' ? 'Memeriksa CSV...' : 'Pratinjau Impor CSV'}
              </button>

              {csvPreview !== null ? (
                <div className="invite-summary" role="region" aria-label="Hasil pratinjau impor CSV">
                  <p className="hub-row-title">
                    Siap mengimpor {String(csvPreview.addedCount)} transaksi
                  </p>
                  <p className="hub-row-sub">
                    Format:{' '}
                    {csvPreview.preset !== null ? PRESET_LABEL[csvPreview.preset] : 'CSV Umum'} |{' '}
                    Pemisah &quot;{csvPreview.delimiter}&quot;
                  </p>
                  <p className="field-hint">
                    Sidik sumber: {csvPreview.sourceSha256.slice(0, 12)}...
                  </p>

                  {csvPreview.warnings.length > 0 ? (
                    <div className="restricted-box">
                      <p className="restricted-box-title">
                        Peringatan kemiripan transaksi ({String(csvPreview.warnings.length)})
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
                        <label htmlFor={`${prefix}-confirmCsvWarnings`}>
                          Saya sudah memeriksa peringatan dan tetap ingin mengimpor
                        </label>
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
                      ? 'Menyimpan impor...'
                      : `Simpan ${String(csvPreview.addedCount)} Transaksi`}
                  </button>
                </div>
              ) : null}
            </div>
          </section>

          <section className="panel" aria-label="Migrasi cadangan v0.1.0 JSON">
            <h3>Migrasi Buku Masjid Lokal v0.1.0 (JSON)</h3>
            <p className="muted">
              Khusus masjid yang masih kosong (belum punya catatan kas atau target dana). Seluruh
              master, saldo, dan riwayat koreksi v0.1.0 akan dipindahkan sekaligus.
            </p>

            {ledger.totalEntries > 0 ? (
              <StatusBanner
                tone="warning"
                message="Masjid aktif ini sudah memiliki transaksi kas. Buat masjid baru yang kosong untuk memigrasikan buku v0.1.0."
              />
            ) : null}

            <div className="form">
              <div className="field">
                <label htmlFor={`${prefix}-v1File`}>Pilih file cadangan JSON v0.1.0</label>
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
                  <p className="field-hint">File terpilih: {v1FileName}</p>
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
                {v1Busy ? 'Memigrasikan data...' : 'Impor Cadangan v0.1.0'}
              </button>
            </div>
          </section>
        </>
      ) : null}
    </div>
  );
}
