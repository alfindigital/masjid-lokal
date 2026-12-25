import { t } from '../../ui/i18n';
import { useEffect, useId, useMemo, useState, type SubmitEvent } from 'react';
import {
  formatInventoryHandoverCsv,
  inventoryConditionLabel,
  inventorySourceLabel,
  type InventoryCondition,
  type InventorySource,
} from '../../../domain/inventory';
import type { TimeZone } from '../../../domain/model';
import type {
  InventoryItemDto,
  InventoryLogDto,
} from '../../../shared/contracts';
import { canPerform, type Role } from '../../../shared/rbac';
import { apiClient, type InventoryQuery } from '../../api/client';
import { Modal } from '../../ui/Modal';
import { StatusBanner } from '../../ui/StatusBanner';
import { startDownload } from '../../ui/download';
import { FormAlert, SelectField, TextField, type SelectOption } from '../../ui/fields';
import { formatDateTime, todayIn } from '../../ui/format';
import { DownloadIcon, PrinterIcon } from '../../ui/icons';
import { buildAlertItems } from '../ledger/ledger-helpers';
import { unmountPrintReport } from '../reports/print';
import { printInventoryHandover } from './handover-print';
import {
  buildCreateInventoryPayload,
  buildUpdateInventoryPayload,
  CONDITION_OPTIONS,
  emptyInventoryForm,
  formatInventoryDeltaQty,
  handoverCsvFileName,
  inventoryConditionBadgeClass,
  inventoryFormFromItem,
  inventoryLogActionLabel,
  isInventoryQueryFiltered,
  resolveInventoryExportSummary,
  resolveInventoryExportView,
  SOURCE_OPTIONS,
  validateInventoryForm,
  type InventoryFormState,
  type InventoryReadySnapshot,
  type InventoryViewLoadState,
} from './inventory-helpers';

interface InventoryPageProps {
  masjidId: string;
  masjidName: string;
  masjidCity: string;
  timeZone: TimeZone;
  role: Role;
  onBack: () => void;
}

interface FilterState {
  q: string;
  condition: '' | InventoryCondition;
  source: '' | InventorySource;
}

type LogsLoadState =
  | {
      key: string;
      status: 'ready';
      logs: InventoryLogDto[];
    }
  | {
      key: string;
      status: 'error';
      errorMessage: string;
    };

const CONDITION_FILTER_OPTIONS: readonly SelectOption[] = [
  { value: '', label: t("Semua kondisi", "All conditions") },
  ...CONDITION_OPTIONS,
];

const SOURCE_FILTER_OPTIONS: readonly SelectOption[] = [
  { value: '', label: t("Semua sumber", "All sources") },
  ...SOURCE_OPTIONS,
];

const EMPTY_FILTER: FilterState = {
  q: '',
  condition: '',
  source: '',
};

export function InventoryPage({
  masjidId,
  masjidName,
  masjidCity,
  timeZone,
  role,
  onBack,
}: InventoryPageProps) {
  const prefix = useId();
  const today = todayIn(timeZone);
  const canWrite = canPerform(role, 'inventory:write');

  const [filter, setFilter] = useState<FilterState>(EMPTY_FILTER);
  const [debouncedQ, setDebouncedQ] = useState('');
  const [reloadTick, setReloadTick] = useState(0);
  const [loadState, setLoadState] = useState<InventoryViewLoadState | null>(null);
  const [lastReady, setLastReady] = useState<InventoryReadySnapshot | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<InventoryItemDto | null>(null);
  const [form, setForm] = useState<InventoryFormState>(() => emptyInventoryForm());
  const [busy, setBusy] = useState(false);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [alertMessage, setAlertMessage] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const [historyItem, setHistoryItem] = useState<InventoryItemDto | null>(null);
  const [logsReloadTick, setLogsReloadTick] = useState(0);
  const [logsState, setLogsState] = useState<LogsLoadState | null>(null);

  useEffect(() => {
    return () => {
      unmountPrintReport();
    };
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQ(filter.q.trim());
    }, 180);
    return () => {
      window.clearTimeout(timer);
    };
  }, [filter.q]);

  const activeQuery = useMemo<InventoryQuery>(
    () => ({
      ...(debouncedQ !== '' ? { q: debouncedQ } : {}),
      ...(filter.condition !== '' ? { condition: filter.condition } : {}),
      ...(filter.source !== '' ? { source: filter.source } : {}),
    }),
    [debouncedQ, filter.condition, filter.source],
  );

  const requestKey = [
    masjidId,
    activeQuery.q ?? '',
    activeQuery.condition ?? '',
    activeQuery.source ?? '',
    String(reloadTick),
  ].join('|');

  useEffect(() => {
    let active = true;
    const wasFiltered = isInventoryQueryFiltered(activeQuery);
    void apiClient.listInventory(masjidId, activeQuery).then((res) => {
      if (!active) return;
      if (!res.ok) {
        setLoadState({
          key: requestKey,
          status: 'error',
          errorMessage: res.error.message,
        });
        return;
      }
      setLastReady({ masjidId, data: res.data, wasFiltered });
      setLoadState({
        key: requestKey,
        status: 'ready',
        data: res.data,
        wasFiltered,
      });
    });

    return () => {
      active = false;
    };
  }, [masjidId, activeQuery, requestKey]);

  const historyLogKey =
    historyItem === null ? '' : `${masjidId}:${historyItem.id}:${String(logsReloadTick)}`;

  useEffect(() => {
    if (historyItem === null) return undefined;
    let active = true;
    const targetId = historyItem.id;
    const currentKey = historyLogKey;

    void apiClient.listInventoryLogs(masjidId, targetId).then((res) => {
      if (!active) return;
      if (!res.ok) {
        setLogsState({
          key: currentKey,
          status: 'error',
          errorMessage: res.error.message,
        });
        return;
      }
      setLogsState({
        key: currentKey,
        status: 'ready',
        logs: res.data,
      });
    });

    return () => {
      active = false;
    };
  }, [masjidId, historyItem, historyLogKey]);

  const activeState = loadState?.key === requestKey ? loadState : null;
  const { readyData, wasFiltered, isFetching, exportDisabled } = resolveInventoryExportView({
    masjidId,
    activeState,
    lastReady,
  });

  const hasActiveFilter =
    filter.q.trim() !== '' || filter.condition !== '' || filter.source !== '';

  const activeLogsState =
    historyItem !== null && logsState?.key === historyLogKey ? logsState : null;

  function clearFormMessages() {
    setAlertMessage(null);
    setFieldErrors({});
  }

  function resetFilters() {
    setFilter(EMPTY_FILTER);
    setDebouncedQ('');
    setErrorBanner(null);
  }

  function openCreateForm() {
    if (!canWrite) return;
    setEditingItem(null);
    setForm(emptyInventoryForm());
    clearFormMessages();
    setStatusBanner(null);
    setErrorBanner(null);
    setFormOpen(true);
    window.scrollTo(0, 0);
  }

  function openEditForm(item: InventoryItemDto) {
    if (!canWrite) return;
    setEditingItem(item);
    setForm(inventoryFormFromItem(item));
    clearFormMessages();
    setStatusBanner(null);
    setErrorBanner(null);
    setFormOpen(true);
    window.scrollTo(0, 0);
  }

  function handlePrintHandover() {
    if (readyData === null || exportDisabled) return;
    setStatusBanner(null);
    setErrorBanner(null);
    const exportSummary = resolveInventoryExportSummary(readyData, wasFiltered);
    printInventoryHandover({
      masjidName,
      masjidCity,
      items: readyData.items,
      summary: exportSummary,
      issuedAt: new Date().toISOString(),
      timeZone,
    });
  }

  function handleDownloadCsv() {
    if (readyData === null || exportDisabled) return;
    setErrorBanner(null);
    const csv = formatInventoryHandoverCsv(readyData.items, {
      masjidName,
      issuedAt: new Date().toISOString(),
      delimiter: ';',
    });
    const fileName = handoverCsvFileName(masjidName, today);
    startDownload(csv, fileName, 'text/csv;charset=utf-8');
    setStatusBanner(t("Unduhan dimulai.", "Download started."));
  }

  async function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !canWrite) return;

    const validated = validateInventoryForm(form);
    if (!validated.ok) {
      setFieldErrors(validated.fieldErrors);
      setAlertMessage(validated.message);
      return;
    }

    if (editingItem === null) {
      setBusy(true);
      clearFormMessages();
      setStatusBanner(null);
      setErrorBanner(null);
      try {
        const res = await apiClient.createInventoryItem(
          masjidId,
          buildCreateInventoryPayload(validated.parsed),
        );
        if (!res.ok) {
          setAlertMessage(res.error.message);
          setFieldErrors(res.error.fieldErrors ?? {});
          return;
        }
        setFormOpen(false);
        setEditingItem(null);
        setStatusBanner(`Aset "${res.data.item.name}" berhasil ditambahkan.`);
        setReloadTick((c) => c + 1);
      } finally {
        setBusy(false);
      }
      return;
    }

    const patch = buildUpdateInventoryPayload(editingItem, validated.parsed);
    if (Object.keys(patch).length === 0) {
      setFieldErrors({});
      setAlertMessage(t("Belum ada perubahan data yang dilakukan.", "No changes made."));
      return;
    }

    setBusy(true);
    clearFormMessages();
    setStatusBanner(null);
    setErrorBanner(null);
    try {
      const res = await apiClient.updateInventoryItem(masjidId, editingItem.id, patch);
      if (!res.ok) {
        setAlertMessage(res.error.message);
        setFieldErrors(res.error.fieldErrors ?? {});
        return;
      }
      setFormOpen(false);
      setEditingItem(null);
      setStatusBanner(`Aset "${res.data.item.name}" berhasil diperbarui.`);
      setReloadTick((c) => c + 1);
    } finally {
      setBusy(false);
    }
  }

  const alertItems = buildAlertItems(prefix, fieldErrors);

  return (
    <div className="data-stack">
      <section className="panel" aria-label={t("Ringkasan dan ekspor inventaris aset", "Inventory overview and export")}>
        <div className="hub-page-head">
          <div>
            <h2>{t("Inventaris Aset & Wakaf", "Assets and endowments")}</h2>
            <p className="muted"> {t("Kelola aset masjid, riwayat perubahan, dan daftar serah terima pengurus.", "Track assets, changes and handovers.")} </p>
          </div>
          <button type="button" className="button-secondary button-compact" onClick={onBack}> {t("Kembali", "Back")} </button>
        </div>

        {readyData !== null ? (
          <>
            <div className="summary-stats">
              <div className="stat-card inventory-stat-card">
                <span className="stat-label">{t("Jenis aktif", "Active types")}</span>
                <span className="stat-value tabular-nums">
                  {String(readyData.summary.activeTypes)}
                </span>
              </div>
              <div className="stat-card inventory-stat-card">
                <span className="stat-label">{t("Total unit aktif", "Active units")}</span>
                <span className="stat-value stat-income tabular-nums">
                  {String(readyData.summary.totalActiveUnits)}
                </span>
              </div>
            </div>

            <div className="inventory-summary-chips" aria-label={t("Ringkasan kondisi aset", "Asset condition")}>
              <span className="entry-badge entry-badge-primary tabular-nums"> {t("Baik:", "Good:")} {String(readyData.summary.byCondition.good)}
              </span>
              <span className="entry-badge entry-badge-warning tabular-nums"> {t("Perlu Perbaikan:", "Needs repair:")} {String(readyData.summary.byCondition.needs_repair)}
              </span>
              <span className="entry-badge entry-badge-danger tabular-nums"> {t("Rusak:", "Damaged:")} {String(readyData.summary.byCondition.damaged)}
              </span>
              {readyData.summary.byCondition.disposed > 0 ? (
                <span className="entry-badge entry-badge-neutral tabular-nums"> {t("Dihapuskan:", "Retired:")} {String(readyData.summary.byCondition.disposed)}
                </span>
              ) : null}
            </div>
          </>
        ) : null}

        {canWrite && !formOpen ? (
          <button type="button" className="button-primary" onClick={openCreateForm}> {t("+ Tambah Aset", "+ Add asset")} </button>
        ) : null}

        <div className="inventory-export-actions">
          <button
            type="button"
            className="button-secondary button-compact"
            disabled={exportDisabled}
            onClick={handlePrintHandover}
          >
            <PrinterIcon />
            <span>{t("Cetak Serah Terima", "Print handover")}</span>
          </button>
          <button
            type="button"
            className="button-secondary button-compact"
            disabled={exportDisabled}
            onClick={handleDownloadCsv}
          >
            <DownloadIcon />
            <span>{t("Unduh CSV", "Download CSV")}</span>
          </button>
        </div>
      </section>

      {!canWrite ? (
        <StatusBanner
          tone="info"
          message="Hanya Ketua dan Sekretaris yang dapat mengubah data inventaris."
        />
      ) : null}

      <StatusBanner tone="success" message={statusBanner} />
      <StatusBanner tone="danger" message={errorBanner} />

      {canWrite && formOpen ? (
        <section className="panel" aria-label={t("Formulir aset inventaris", "Asset form")}>
          <h3>{editingItem === null ? t("Tambah Aset Inventaris", "Add asset") : t("Ubah Aset Inventaris", "Edit asset")}</h3>
          <FormAlert message={alertMessage} items={alertItems} />

          <form className="form" noValidate onSubmit={(e) => void handleSubmit(e)}>
            <div className="field-row">
              <TextField
                id={`${prefix}-code`}
                label={t("Kode aset", "Asset code")}
                value={form.code}
                onChange={(val) => {
                  setForm((prev) => ({ ...prev, code: val }));
                }}
                placeholder={t("Contoh: INV-001", "Example: INV-001")}
                required
                disabled={busy}
                error={fieldErrors['code']}
              />
              <TextField
                id={`${prefix}-acquiredYear`}
                label={t("Tahun perolehan (opsional)", "Year acquired (optional)")}
                value={form.acquiredYear}
                inputMode="numeric"
                onChange={(val) => {
                  setForm((prev) => ({ ...prev, acquiredYear: val }));
                }}
                placeholder={t("Contoh: 2024", "Example: 2024")}
                disabled={busy}
                error={fieldErrors['acquiredYear']}
              />
            </div>

            <TextField
              id={`${prefix}-name`}
              label={t("Nama aset", "Asset name")}
              value={form.name}
              onChange={(val) => {
                setForm((prev) => ({ ...prev, name: val }));
              }}
              placeholder={t("Contoh: Mikrofon Wireless Ruang Utama", "Example: Wireless microphone")}
              required
              disabled={busy}
              error={fieldErrors['name']}
            />

            <div className="field-row">
              <TextField
                id={`${prefix}-category`}
                label={t("Kategori (opsional)", "Category (optional)")}
                value={form.category}
                onChange={(val) => {
                  setForm((prev) => ({ ...prev, category: val }));
                }}
                placeholder={t("Contoh: Audio & Elektronik", "Example: Audio equipment")}
                disabled={busy}
                error={fieldErrors['category']}
              />
              <TextField
                id={`${prefix}-location`}
                label={t("Lokasi (opsional)", "Location (optional)")}
                value={form.location}
                onChange={(val) => {
                  setForm((prev) => ({ ...prev, location: val }));
                }}
                placeholder={t("Contoh: Ruang Utama", "Example: Main room")}
                disabled={busy}
                error={fieldErrors['location']}
              />
            </div>

            <div className="field-row">
              <TextField
                id={`${prefix}-quantity`}
                label={t("Jumlah", "Quantity")}
                value={form.quantity}
                inputMode="numeric"
                onChange={(val) => {
                  setForm((prev) => ({ ...prev, quantity: val }));
                }}
                placeholder="0"
                required
                disabled={busy}
                error={fieldErrors['quantity']}
              />
              <TextField
                id={`${prefix}-unit`}
                label={t("Satuan", "Unit")}
                value={form.unit}
                onChange={(val) => {
                  setForm((prev) => ({ ...prev, unit: val }));
                }}
                placeholder="unit"
                required
                disabled={busy}
                error={fieldErrors['unit']}
              />
            </div>

            <div className="field-row">
              <SelectField
                id={`${prefix}-condition`}
                label={t("Kondisi", "Condition")}
                value={form.condition}
                options={CONDITION_OPTIONS}
                onChange={(val) => {
                  setForm((prev) => ({ ...prev, condition: val as InventoryCondition }));
                }}
                disabled={busy}
                error={fieldErrors['condition']}
              />
              <SelectField
                id={`${prefix}-source`}
                label={t("Sumber perolehan", "Acquisition source")}
                value={form.source}
                options={SOURCE_OPTIONS}
                onChange={(val) => {
                  setForm((prev) => ({ ...prev, source: val as InventorySource }));
                }}
                disabled={busy}
                error={fieldErrors['source']}
              />
            </div>

            <TextField
              id={`${prefix}-notes`}
              label={t("Catatan aset (opsional)", "Asset notes (optional)")}
              value={form.notes}
              onChange={(val) => {
                setForm((prev) => ({ ...prev, notes: val }));
              }}
              multiline
              disabled={busy}
              error={fieldErrors['notes']}
            />

            <TextField
              id={`${prefix}-logNote`}
              label={t("Catatan perubahan untuk riwayat (opsional)", "Change notes (optional)")}
              value={form.logNote}
              onChange={(val) => {
                setForm((prev) => ({ ...prev, logNote: val }));
              }}
              placeholder={
                editingItem === null
                  ? t("Contoh: Pencatatan aset baru hasil wakaf jamaah", "Example: New donated equipment")
                  : t("Contoh: Stok disesuaikan atau dipindahkan ke gudang", "Example: Moved to storage")
              }
              hint={t("Untuk menghapus aset tanpa menghilangkan jejak riwayat, ubah kondisi ke Dihapuskan, atur jumlah ke 0, lalu isi catatan perubahan.", "Retire an asset to keep its history.")}
              disabled={busy}
              error={fieldErrors['logNote']}
            />

            <div className="actions">
              <button type="submit" className="button-primary" disabled={busy}>
                {busy
                  ? t("Menyimpan...", "Saving...")
                  : editingItem === null
                    ? t("Simpan Aset", "Save asset")
                    : t("Simpan Perubahan", "Save changes")}
              </button>
              <button
                type="button"
                className="button-secondary"
                disabled={busy}
                onClick={() => {
                  setFormOpen(false);
                  setEditingItem(null);
                  clearFormMessages();
                }}
              > {t("Batal", "Cancel")} </button>
            </div>
          </form>
        </section>
      ) : null}

      <section className="panel ledger-filter-panel" aria-label={t("Pencarian dan filter inventaris", "Search inventory")}>
        <div className="search-row">
          <div className="field search-field">
            <label htmlFor={`${prefix}-search`}>{t("Cari aset", "Find asset")}</label>
            <input
              id={`${prefix}-search`}
              type="text"
              value={filter.q}
              placeholder={t("Cari kode, nama, kategori, lokasi...", "Search code, name, category, location...")}
              onChange={(event) => {
                setFilter((prev) => ({ ...prev, q: event.currentTarget.value }));
              }}
            />
          </div>
          <button
            type="button"
            className="button-secondary button-compact search-reset-btn"
            onClick={resetFilters}
          >
            Reset
          </button>
        </div>

        <div className="ledger-filters-grid">
          <SelectField
            id={`${prefix}-filter-condition`}
            label={t("Kondisi", "Condition")}
            value={filter.condition}
            options={CONDITION_FILTER_OPTIONS}
            onChange={(val) => {
              setFilter((prev) => ({
                ...prev,
                condition: val as '' | InventoryCondition,
              }));
            }}
          />
          <SelectField
            id={`${prefix}-filter-source`}
            label={t("Sumber", "Source")}
            value={filter.source}
            options={SOURCE_FILTER_OPTIONS}
            onChange={(val) => {
              setFilter((prev) => ({
                ...prev,
                source: val as '' | InventorySource,
              }));
            }}
          />
        </div>
      </section>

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
            > {t("Muat ulang", "Reload")} </button>
          </div>
        </section>
      ) : null}

      {readyData === null && activeState === null ? (
        <section className="panel" aria-live="polite">
          <p className="muted">{t("Memuat daftar inventaris aset...", "Loading assets...")}</p>
        </section>
      ) : null}

      {readyData !== null ? (
        <section className="home-section" aria-label={t("Daftar aset inventaris", "Inventory")}>
          <div className="entries-header-row">
            <h3 className="section-label">{t("Daftar Aset", "Assets")}</h3>
            <span className="muted tabular-nums">
              {isFetching ? t("Mencari...", "Searching...") : `${String(readyData.items.length)} aset`}
            </span>
          </div>

          {readyData.items.length === 0 ? (
            <section className="panel">
              {hasActiveFilter ? (
                <>
                  <p className="muted">{t("Tidak ada aset yang cocok dengan filter pencarian ini.", "No matching assets.")}</p>
                  <div className="actions">
                    <button
                      type="button"
                      className="button-secondary button-compact"
                      onClick={resetFilters}
                    > {t("Reset filter", "Reset filters")} </button>
                  </div>
                </>
              ) : (
                <p className="muted"> {t("Belum ada aset inventaris yang dicatat untuk masjid ini.", "No assets recorded yet.")} </p>
              )}
            </section>
          ) : (
            <div className="data-stack">
              {readyData.items.map((item) => {
                const metaParts = [
                  item.category.trim() !== '' ? `Kategori: ${item.category}` : '',
                  item.location.trim() !== '' ? `Lokasi: ${item.location}` : '',
                  item.acquiredYear !== null ? `Tahun ${String(item.acquiredYear)}` : '',
                ].filter((part) => part !== '');

                return (
                  <section key={item.id} className="panel" aria-label={item.name}>
                    <div className="inventory-item-head">
                      <div className="entry-badges">
                        <span className="entry-badge entry-badge-neutral inventory-code">
                          {item.code}
                        </span>
                        <span className={inventoryConditionBadgeClass(item.condition)}>
                          {inventoryConditionLabel(item.condition)}
                        </span>
                        <span className="entry-badge entry-badge-neutral">
                          {inventorySourceLabel(item.source)}
                        </span>
                      </div>
                      <span className="inventory-qty tabular-nums">
                        {String(item.quantity)} {item.unit}
                      </span>
                    </div>

                    <h3 className="inventory-item-name">{item.name}</h3>

                    {metaParts.length > 0 ? (
                      <p className="hub-row-sub">{metaParts.join(' · ')}</p>
                    ) : null}

                    {item.notes.trim() !== '' ? (
                      <p className="entry-row-internal">{t("Catatan:", "Notes:")} {item.notes}</p>
                    ) : null}

                    <div className="actions">
                      <button
                        type="button"
                        className="button-secondary button-compact"
                        disabled={busy}
                        onClick={() => {
                          setHistoryItem(item);
                          setLogsState(null);
                        }}
                      > {t("Riwayat", "History")} </button>
                      {canWrite ? (
                        <button
                          type="button"
                          className="button-secondary button-compact"
                          disabled={busy}
                          onClick={() => {
                            openEditForm(item);
                          }}
                        > {t("Ubah", "Edit")} </button>
                      ) : null}
                    </div>
                  </section>
                );
              })}
            </div>
          )}
        </section>
      ) : null}

      {historyItem !== null ? (
        <Modal
          title={`Riwayat Perubahan: ${historyItem.name}`}
          onClose={() => {
            setHistoryItem(null);
            setLogsState(null);
          }}
        >
          <p className="muted inventory-log-subtitle">
            {historyItem.code} {t("· Stok saat ini:", "· Stock:")} {String(historyItem.quantity)} {historyItem.unit} ·{' '}
            {inventoryConditionLabel(historyItem.condition)}
          </p>

          {activeLogsState === null ? (
            <p className="muted" role="status"> {t("Memuat riwayat perubahan...", "Loading changes...")} </p>
          ) : activeLogsState.status === 'error' ? (
            <div className="data-stack">
              <StatusBanner tone="danger" message={activeLogsState.errorMessage} />
              <div className="actions">
                <button
                  type="button"
                  className="button-secondary button-compact"
                  onClick={() => {
                    setLogsState(null);
                    setLogsReloadTick((c) => c + 1);
                  }}
                > {t("Muat ulang", "Reload")} </button>
              </div>
            </div>
          ) : activeLogsState.logs.length === 0 ? (
            <p className="muted">{t("Belum ada catatan riwayat perubahan untuk aset ini.", "No changes yet.")}</p>
          ) : (
            <ol className="hub-list">
              {activeLogsState.logs.map((log) => (
                <li key={log.id} className="inventory-log-row">
                  <div className="inventory-log-head">
                    <span className="entry-badge entry-badge-neutral">
                      {inventoryLogActionLabel(log.action)}
                    </span>
                    <span className="inventory-log-date">
                      {formatDateTime(log.createdAt, timeZone)}
                    </span>
                  </div>
                  <p className="inventory-log-meta">
                    <span>{t("Oleh:", "By:")} {log.actorName}</span>
                    <span> {t("Delta stok:", "Stock change:")} {formatInventoryDeltaQty(log.deltaQty)} {historyItem.unit}
                    </span>
                    <span className={inventoryConditionBadgeClass(log.conditionAfter)}>
                      {inventoryConditionLabel(log.conditionAfter)}
                    </span>
                  </p>
                  {log.note.trim() !== '' ? (
                    <p className="inventory-log-note">{log.note}</p>
                  ) : null}
                </li>
              ))}
            </ol>
          )}

          <div className="actions">
            <button
              type="button"
              className="button-secondary"
              onClick={() => {
                setHistoryItem(null);
                setLogsState(null);
              }}
            > {t("Tutup", "Close")} </button>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
