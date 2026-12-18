import { useEffect, useId, useMemo, useState, type SubmitEvent } from 'react';
import {
  formatInventoryHandoverCsv,
  inventoryConditionLabel,
  inventorySourceLabel,
  summarizeInventory,
  type InventoryCondition,
  type InventorySource,
} from '../../../domain/inventory';
import type { TimeZone } from '../../../domain/model';
import type {
  InventoryItemDto,
  InventoryListResponseDto,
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
  SOURCE_OPTIONS,
  validateInventoryForm,
  type InventoryFormState,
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

type InventoryLoadState =
  | {
      key: string;
      status: 'ready';
      data: InventoryListResponseDto;
    }
  | {
      key: string;
      status: 'error';
      errorMessage: string;
    };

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
  { value: '', label: 'Semua kondisi' },
  ...CONDITION_OPTIONS,
];

const SOURCE_FILTER_OPTIONS: readonly SelectOption[] = [
  { value: '', label: 'Semua sumber' },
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
  const [loadState, setLoadState] = useState<InventoryLoadState | null>(null);
  const [lastReady, setLastReady] = useState<{
    masjidId: string;
    data: InventoryListResponseDto;
  } | null>(null);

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
      setLastReady({ masjidId, data: res.data });
      setLoadState({
        key: requestKey,
        status: 'ready',
        data: res.data,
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
  const readyData =
    activeState?.status === 'ready'
      ? activeState.data
      : lastReady?.masjidId === masjidId
        ? lastReady.data
        : null;
  const isFetching = activeState === null && readyData !== null;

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
    if (readyData === null) return;
    setStatusBanner(null);
    setErrorBanner(null);
    const exportSummary = hasActiveFilter
      ? summarizeInventory(readyData.items)
      : readyData.summary;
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
    if (readyData === null) return;
    setErrorBanner(null);
    const csv = formatInventoryHandoverCsv(readyData.items, {
      masjidName,
      issuedAt: new Date().toISOString(),
      delimiter: ';',
    });
    const fileName = handoverCsvFileName(masjidName, today);
    startDownload(csv, fileName, 'text/csv;charset=utf-8');
    setStatusBanner('Unduhan dimulai.');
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
      setAlertMessage('Belum ada perubahan data yang dilakukan.');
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
      <section className="panel" aria-label="Ringkasan dan ekspor inventaris aset">
        <div className="hub-page-head">
          <div>
            <h2>Inventaris Aset & Wakaf</h2>
            <p className="muted">
              Kelola aset masjid, riwayat perubahan, dan daftar serah terima pengurus.
            </p>
          </div>
          <button type="button" className="button-secondary button-compact" onClick={onBack}>
            Kembali
          </button>
        </div>

        {readyData !== null ? (
          <>
            <div className="summary-stats">
              <div className="stat-card inventory-stat-card">
                <span className="stat-label">Jenis aktif</span>
                <span className="stat-value tabular-nums">
                  {String(readyData.summary.activeTypes)}
                </span>
              </div>
              <div className="stat-card inventory-stat-card">
                <span className="stat-label">Total unit aktif</span>
                <span className="stat-value stat-income tabular-nums">
                  {String(readyData.summary.totalActiveUnits)}
                </span>
              </div>
            </div>

            <div className="inventory-summary-chips" aria-label="Ringkasan kondisi aset">
              <span className="entry-badge entry-badge-primary tabular-nums">
                Baik: {String(readyData.summary.byCondition.good)}
              </span>
              <span className="entry-badge entry-badge-warning tabular-nums">
                Perlu Perbaikan: {String(readyData.summary.byCondition.needs_repair)}
              </span>
              <span className="entry-badge entry-badge-danger tabular-nums">
                Rusak: {String(readyData.summary.byCondition.damaged)}
              </span>
              {readyData.summary.byCondition.disposed > 0 ? (
                <span className="entry-badge entry-badge-neutral tabular-nums">
                  Dihapuskan: {String(readyData.summary.byCondition.disposed)}
                </span>
              ) : null}
            </div>
          </>
        ) : null}

        {canWrite && !formOpen ? (
          <button type="button" className="button-primary" onClick={openCreateForm}>
            + Tambah Aset
          </button>
        ) : null}

        <div className="inventory-export-actions">
          <button
            type="button"
            className="button-secondary button-compact"
            disabled={readyData === null}
            onClick={handlePrintHandover}
          >
            <PrinterIcon />
            <span>Cetak Serah Terima</span>
          </button>
          <button
            type="button"
            className="button-secondary button-compact"
            disabled={readyData === null}
            onClick={handleDownloadCsv}
          >
            <DownloadIcon />
            <span>Unduh CSV</span>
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
        <section className="panel" aria-label="Formulir aset inventaris">
          <h3>{editingItem === null ? 'Tambah Aset Inventaris' : 'Ubah Aset Inventaris'}</h3>
          <FormAlert message={alertMessage} items={alertItems} />

          <form className="form" noValidate onSubmit={(e) => void handleSubmit(e)}>
            <div className="field-row">
              <TextField
                id={`${prefix}-code`}
                label="Kode aset"
                value={form.code}
                onChange={(val) => {
                  setForm((prev) => ({ ...prev, code: val }));
                }}
                placeholder="Contoh: INV-001"
                required
                disabled={busy}
                error={fieldErrors['code']}
              />
              <TextField
                id={`${prefix}-acquiredYear`}
                label="Tahun perolehan (opsional)"
                value={form.acquiredYear}
                inputMode="numeric"
                onChange={(val) => {
                  setForm((prev) => ({ ...prev, acquiredYear: val }));
                }}
                placeholder="Contoh: 2024"
                disabled={busy}
                error={fieldErrors['acquiredYear']}
              />
            </div>

            <TextField
              id={`${prefix}-name`}
              label="Nama aset"
              value={form.name}
              onChange={(val) => {
                setForm((prev) => ({ ...prev, name: val }));
              }}
              placeholder="Contoh: Mikrofon Wireless Ruang Utama"
              required
              disabled={busy}
              error={fieldErrors['name']}
            />

            <div className="field-row">
              <TextField
                id={`${prefix}-category`}
                label="Kategori (opsional)"
                value={form.category}
                onChange={(val) => {
                  setForm((prev) => ({ ...prev, category: val }));
                }}
                placeholder="Contoh: Audio & Elektronik"
                disabled={busy}
                error={fieldErrors['category']}
              />
              <TextField
                id={`${prefix}-location`}
                label="Lokasi (opsional)"
                value={form.location}
                onChange={(val) => {
                  setForm((prev) => ({ ...prev, location: val }));
                }}
                placeholder="Contoh: Ruang Utama"
                disabled={busy}
                error={fieldErrors['location']}
              />
            </div>

            <div className="field-row">
              <TextField
                id={`${prefix}-quantity`}
                label="Jumlah"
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
                label="Satuan"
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
                label="Kondisi"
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
                label="Sumber perolehan"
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
              label="Catatan aset (opsional)"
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
              label="Catatan perubahan untuk riwayat (opsional)"
              value={form.logNote}
              onChange={(val) => {
                setForm((prev) => ({ ...prev, logNote: val }));
              }}
              placeholder={
                editingItem === null
                  ? 'Contoh: Pencatatan aset baru hasil wakaf jamaah'
                  : 'Contoh: Stok disesuaikan atau dipindahkan ke gudang'
              }
              hint="Untuk menghapus aset tanpa menghilangkan jejak riwayat, ubah kondisi ke Dihapuskan, atur jumlah ke 0, lalu isi catatan perubahan."
              disabled={busy}
              error={fieldErrors['logNote']}
            />

            <div className="actions">
              <button type="submit" className="button-primary" disabled={busy}>
                {busy
                  ? 'Menyimpan...'
                  : editingItem === null
                    ? 'Simpan Aset'
                    : 'Simpan Perubahan'}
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
              >
                Batal
              </button>
            </div>
          </form>
        </section>
      ) : null}

      <section className="panel ledger-filter-panel" aria-label="Pencarian dan filter inventaris">
        <div className="search-row">
          <div className="field search-field">
            <label htmlFor={`${prefix}-search`}>Cari aset</label>
            <input
              id={`${prefix}-search`}
              type="text"
              value={filter.q}
              placeholder="Cari kode, nama, kategori, lokasi..."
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
            label="Kondisi"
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
            label="Sumber"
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
            >
              Muat ulang
            </button>
          </div>
        </section>
      ) : null}

      {readyData === null && activeState === null ? (
        <section className="panel" aria-live="polite">
          <p className="muted">Memuat daftar inventaris aset...</p>
        </section>
      ) : null}

      {readyData !== null ? (
        <section className="home-section" aria-label="Daftar aset inventaris">
          <div className="entries-header-row">
            <h3 className="section-label">Daftar Aset</h3>
            <span className="muted tabular-nums">
              {isFetching ? 'Mencari...' : `${String(readyData.items.length)} aset`}
            </span>
          </div>

          {readyData.items.length === 0 ? (
            <section className="panel">
              {hasActiveFilter ? (
                <>
                  <p className="muted">Tidak ada aset yang cocok dengan filter pencarian ini.</p>
                  <div className="actions">
                    <button
                      type="button"
                      className="button-secondary button-compact"
                      onClick={resetFilters}
                    >
                      Reset filter
                    </button>
                  </div>
                </>
              ) : (
                <p className="muted">
                  Belum ada aset inventaris yang dicatat untuk masjid ini.
                </p>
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
                      <p className="entry-row-internal">Catatan: {item.notes}</p>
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
                      >
                        Riwayat
                      </button>
                      {canWrite ? (
                        <button
                          type="button"
                          className="button-secondary button-compact"
                          disabled={busy}
                          onClick={() => {
                            openEditForm(item);
                          }}
                        >
                          Ubah
                        </button>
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
            {historyItem.code} · Stok saat ini: {String(historyItem.quantity)} {historyItem.unit} ·{' '}
            {inventoryConditionLabel(historyItem.condition)}
          </p>

          {activeLogsState === null ? (
            <p className="muted" role="status">
              Memuat riwayat perubahan...
            </p>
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
                >
                  Muat ulang
                </button>
              </div>
            </div>
          ) : activeLogsState.logs.length === 0 ? (
            <p className="muted">Belum ada catatan riwayat perubahan untuk aset ini.</p>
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
                    <span>Oleh: {log.actorName}</span>
                    <span>
                      Delta stok: {formatInventoryDeltaQty(log.deltaQty)} {historyItem.unit}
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
            >
              Tutup
            </button>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
