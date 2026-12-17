import { useId, useMemo, useState, type SubmitEvent } from 'react';
import { formatRupiahInput } from '../../../domain/calculator';
import type { TimeZone } from '../../../domain/model';
import { parseRupiah } from '../../../domain/money';
import { isLocalDate, textLength } from '../../../domain/primitives';
import type {
  CategoryDto,
  FundDto,
  TargetDto,
  TargetStatus,
} from '../../../shared/contracts';
import { apiClient, type LedgerResponseDto } from '../../api/client';
import { ConfirmDialog } from '../../ui/ConfirmDialog';
import { StatusBanner } from '../../ui/StatusBanner';
import { FormAlert, SelectField, TextField, type SelectOption } from '../../ui/fields';
import { formatDate, formatRupiah, todayIn } from '../../ui/format';
import { buildAlertItems, formatLiveAmountText } from '../ledger/ledger-helpers';

interface TargetsPageProps {
  masjidId: string;
  timeZone: TimeZone;
  canWrite: boolean;
  targets: readonly TargetDto[];
  funds: readonly FundDto[];
  categories: readonly CategoryDto[];
  onReloadWorkspace: () => Promise<LedgerResponseDto | null>;
  onBack: () => void;
}

const TARGET_STATUS_LABEL: Record<TargetStatus, string> = {
  active: 'Aktif',
  completed: 'Tercapai',
  archived: 'Diarsipkan',
};

const TARGET_STATUS_BADGE: Record<TargetStatus, string> = {
  active: 'entry-badge entry-badge-primary',
  completed: 'entry-badge entry-badge-neutral',
  archived: 'entry-badge entry-badge-warning',
};

const STATUS_OPTIONS: readonly SelectOption[] = [
  { value: 'active', label: 'Aktif' },
  { value: 'completed', label: 'Tercapai' },
  { value: 'archived', label: 'Diarsipkan' },
];

interface TargetFormState {
  editingId: string | null;
  title: string;
  description: string;
  amountText: string;
  startDate: string;
  endDate: string;
  fundId: string;
  categoryId: string;
  isPublic: boolean;
  status: TargetStatus;
}

function emptyTargetForm(today: string): TargetFormState {
  return {
    editingId: null,
    title: '',
    description: '',
    amountText: '',
    startDate: today,
    endDate: '',
    fundId: '',
    categoryId: '',
    isPublic: true,
    status: 'active',
  };
}

function formFromTarget(target: TargetDto): TargetFormState {
  return {
    editingId: target.id,
    title: target.title,
    description: target.description,
    amountText: formatRupiahInput(String(target.targetAmount)),
    startDate: target.startDate,
    endDate: target.endDate ?? '',
    fundId: target.fundId ?? '',
    categoryId: target.categoryId ?? '',
    isPublic: target.isPublic,
    status: target.status,
  };
}

export function TargetsPage({
  masjidId,
  timeZone,
  canWrite,
  targets,
  funds,
  categories,
  onReloadWorkspace,
  onBack,
}: TargetsPageProps) {
  const prefix = useId();
  const today = todayIn(timeZone);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<TargetFormState>(() => emptyTargetForm(today));
  const [busy, setBusy] = useState(false);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [alertMessage, setAlertMessage] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [archiveCandidate, setArchiveCandidate] = useState<TargetDto | null>(null);

  const fundOptions = useMemo<SelectOption[]>(() => {
    const items = funds.filter((item) => !item.archived || item.id === form.fundId);
    return [
      { value: '', label: 'Semua dana pemasukan' },
      ...items.map((item) => ({
        value: item.id,
        label: item.archived ? `${item.name} (diarsipkan)` : item.name,
      })),
    ];
  }, [funds, form.fundId]);

  const categoryOptions = useMemo<SelectOption[]>(() => {
    const items = categories.filter(
      (item) => item.kind === 'income' && (!item.archived || item.id === form.categoryId),
    );
    return [
      { value: '', label: 'Semua kategori pemasukan' },
      ...items.map((item) => ({
        value: item.id,
        label: item.archived ? `${item.name} (diarsipkan)` : item.name,
      })),
    ];
  }, [categories, form.categoryId]);

  const fundNameById = useMemo(
    () => new Map(funds.map((item) => [item.id, item.name])),
    [funds],
  );
  const categoryNameById = useMemo(
    () => new Map(categories.map((item) => [item.id, item.name])),
    [categories],
  );

  function openCreateForm() {
    setForm(emptyTargetForm(today));
    setFieldErrors({});
    setAlertMessage(null);
    setFormOpen(true);
  }

  function openEditForm(target: TargetDto) {
    setForm(formFromTarget(target));
    setFieldErrors({});
    setAlertMessage(null);
    setFormOpen(true);
  }

  async function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !canWrite) return;

    const trimmedTitle = form.title.trim();
    const trimmedDesc = form.description.trim();
    const trimmedStart = form.startDate.trim();
    const trimmedEnd = form.endDate.trim();
    const localErrors: Record<string, string> = {};

    if (textLength(trimmedTitle) < 1 || textLength(trimmedTitle) > 120) {
      localErrors['title'] = 'Judul target wajib diisi 1 hingga 120 karakter.';
    }
    if (textLength(trimmedDesc) > 500) {
      localErrors['description'] = 'Deskripsi target maksimal 500 karakter.';
    }

    const parsedAmount = parseRupiah(form.amountText.trim());
    if (!parsedAmount.ok) {
      localErrors['targetAmount'] = parsedAmount.error.message;
    } else if (parsedAmount.value < 1) {
      localErrors['targetAmount'] = 'Nominal target harus lebih dari 0.';
    }

    if (!isLocalDate(trimmedStart)) {
      localErrors['startDate'] = 'Tanggal mulai harus berformat YYYY-MM-DD yang valid.';
    }
    if (trimmedEnd !== '') {
      if (!isLocalDate(trimmedEnd)) {
        localErrors['endDate'] = 'Tanggal selesai harus berformat YYYY-MM-DD yang valid.';
      } else if (isLocalDate(trimmedStart) && trimmedEnd < trimmedStart) {
        localErrors['endDate'] = 'Tanggal selesai harus sama atau setelah tanggal mulai.';
      }
    }

    if (Object.keys(localErrors).length > 0 || !parsedAmount.ok) {
      setFieldErrors(localErrors);
      setAlertMessage('Periksa kembali isian target dana di bawah ini.');
      return;
    }

    setBusy(true);
    setAlertMessage(null);
    setFieldErrors({});
    setStatusBanner(null);

    try {
      if (form.editingId === null) {
        const res = await apiClient.createTarget(masjidId, {
          title: trimmedTitle,
          description: trimmedDesc,
          targetAmount: parsedAmount.value,
          startDate: trimmedStart,
          endDate: trimmedEnd === '' ? null : trimmedEnd,
          fundId: form.fundId === '' ? null : form.fundId,
          categoryId: form.categoryId === '' ? null : form.categoryId,
          isPublic: form.isPublic,
        });
        if (!res.ok) {
          setAlertMessage(res.error.message);
          setFieldErrors(res.error.fieldErrors ?? {});
          return;
        }
        await onReloadWorkspace();
        setFormOpen(false);
        setStatusBanner(`Target "${res.data.title}" berhasil dibuat.`);
      } else {
        const res = await apiClient.updateTarget(masjidId, form.editingId, {
          title: trimmedTitle,
          description: trimmedDesc,
          targetAmount: parsedAmount.value,
          startDate: trimmedStart,
          endDate: trimmedEnd === '' ? null : trimmedEnd,
          fundId: form.fundId === '' ? null : form.fundId,
          categoryId: form.categoryId === '' ? null : form.categoryId,
          isPublic: form.isPublic,
          status: form.status,
        });
        if (!res.ok) {
          setAlertMessage(res.error.message);
          setFieldErrors(res.error.fieldErrors ?? {});
          return;
        }
        await onReloadWorkspace();
        setFormOpen(false);
        setStatusBanner(`Target "${res.data.title}" berhasil diperbarui.`);
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmArchive() {
    if (archiveCandidate === null || busy) return;
    const candidate = archiveCandidate;
    setArchiveCandidate(null);
    setBusy(true);
    setStatusBanner(null);
    setAlertMessage(null);
    try {
      const res = await apiClient.updateTarget(masjidId, candidate.id, { status: 'archived' });
      if (!res.ok) {
        setAlertMessage(res.error.message);
        return;
      }
      await onReloadWorkspace();
      setStatusBanner(`Target "${candidate.title}" telah diarsipkan.`);
    } finally {
      setBusy(false);
    }
  }

  const alertItems = buildAlertItems(prefix, fieldErrors);

  return (
    <div className="data-stack">
      <section className="panel" aria-label="Target dana program masjid">
        <div className="hub-page-head">
          <div>
            <h2>Target Dana Program</h2>
            <p className="muted">
              Progres dihitung otomatis dari pemasukan bersih yang sesuai dana dan kategori.
            </p>
          </div>
          <div className="actions">
            <button type="button" className="button-secondary button-compact" onClick={onBack}>
              Kembali
            </button>
            {canWrite && !formOpen ? (
              <button
                type="button"
                className="button-primary button-compact-primary"
                onClick={openCreateForm}
              >
                + Tambah Target
              </button>
            ) : null}
          </div>
        </div>
      </section>

      <StatusBanner tone="success" message={statusBanner} />

      {!formOpen ? <FormAlert message={alertMessage} items={alertItems} /> : null}

      {formOpen && canWrite ? (
        <section className="panel" aria-label="Formulir target dana">
          <h3>{form.editingId === null ? 'Buat Target Dana Baru' : 'Ubah Target Dana'}</h3>
          <FormAlert message={alertMessage} items={alertItems} />

          <form className="form" noValidate onSubmit={(e) => void handleSubmit(e)}>
            <TextField
              id={`${prefix}-title`}
              label="Judul program target"
              value={form.title}
              onChange={(val) => {
                setForm((prev) => ({ ...prev, title: val }));
              }}
              placeholder="Contoh: Renovasi Tempat Wudhu"
              required
              disabled={busy}
              error={fieldErrors['title']}
            />

            <TextField
              id={`${prefix}-description`}
              label="Keterangan singkat (opsional)"
              value={form.description}
              onChange={(val) => {
                setForm((prev) => ({ ...prev, description: val }));
              }}
              multiline
              disabled={busy}
              error={fieldErrors['description']}
            />

            <div className="field field-amount">
              <label htmlFor={`${prefix}-targetAmount`}>Target nominal (Rp)</label>
              <input
                id={`${prefix}-targetAmount`}
                type="text"
                inputMode="numeric"
                value={form.amountText}
                placeholder="10.000.000"
                disabled={busy}
                aria-invalid={fieldErrors['targetAmount'] === undefined ? undefined : true}
                onChange={(event) => {
                  const formatted = formatLiveAmountText(event.currentTarget.value);
                  setForm((prev) => ({ ...prev, amountText: formatted }));
                }}
              />
              {fieldErrors['targetAmount'] !== undefined ? (
                <p className="field-error">{fieldErrors['targetAmount']}</p>
              ) : null}
            </div>

            <div className="field-row">
              <TextField
                id={`${prefix}-startDate`}
                label="Tanggal mulai"
                type="date"
                value={form.startDate}
                onChange={(val) => {
                  setForm((prev) => ({ ...prev, startDate: val }));
                }}
                required
                disabled={busy}
                error={fieldErrors['startDate']}
              />
              <TextField
                id={`${prefix}-endDate`}
                label="Tanggal selesai (opsional)"
                type="date"
                value={form.endDate}
                onChange={(val) => {
                  setForm((prev) => ({ ...prev, endDate: val }));
                }}
                disabled={busy}
                error={fieldErrors['endDate']}
              />
            </div>

            <div className="field-row">
              <SelectField
                id={`${prefix}-fundId`}
                label="Hitung dari Dana"
                value={form.fundId}
                options={fundOptions}
                onChange={(val) => {
                  setForm((prev) => ({ ...prev, fundId: val }));
                }}
                disabled={busy}
                error={fieldErrors['fundId']}
              />
              <SelectField
                id={`${prefix}-categoryId`}
                label="Hitung dari Kategori"
                value={form.categoryId}
                options={categoryOptions}
                onChange={(val) => {
                  setForm((prev) => ({ ...prev, categoryId: val }));
                }}
                disabled={busy}
                error={fieldErrors['categoryId']}
              />
            </div>

            {form.editingId !== null ? (
              <SelectField
                id={`${prefix}-status`}
                label="Status target"
                value={form.status}
                options={STATUS_OPTIONS}
                onChange={(val) => {
                  setForm((prev) => ({ ...prev, status: val as TargetStatus }));
                }}
                disabled={busy}
              />
            ) : null}

            <div className="field-check">
              <input
                id={`${prefix}-isPublic`}
                type="checkbox"
                checked={form.isPublic}
                disabled={busy}
                onChange={(event) => {
                  const checked = event.currentTarget.checked;
                  setForm((prev) => ({ ...prev, isPublic: checked }));
                }}
              />
              <label htmlFor={`${prefix}-isPublic`}>
                Tampilkan progres di halaman publik masjid
              </label>
            </div>

            <div className="actions">
              <button type="submit" className="button-primary" disabled={busy}>
                {busy ? 'Menyimpan...' : form.editingId === null ? 'Simpan Target' : 'Simpan Perubahan'}
              </button>
              <button
                type="button"
                className="button-secondary"
                disabled={busy}
                onClick={() => {
                  setFormOpen(false);
                  setFieldErrors({});
                  setAlertMessage(null);
                }}
              >
                Batal
              </button>
            </div>
          </form>
        </section>
      ) : null}

      {targets.length === 0 ? (
        <section className="panel">
          <p className="muted">Belum ada target dana program yang dibuat untuk masjid ini.</p>
        </section>
      ) : (
        <div className="data-stack">
          {targets.map((target) => {
            const linkedFund =
              target.fundId !== null
                ? (fundNameById.get(target.fundId) ?? 'Dana')
                : 'Semua dana';
            const linkedCat =
              target.categoryId !== null
                ? (categoryNameById.get(target.categoryId) ?? 'Kategori')
                : 'Semua kategori masuk';
            return (
              <section key={target.id} className="panel" aria-label={target.title}>
                <div className="target-mini-head">
                  <div className="entry-badges">
                    <span className={TARGET_STATUS_BADGE[target.status]}>
                      {TARGET_STATUS_LABEL[target.status]}
                    </span>
                    <span className="entry-badge entry-badge-neutral">
                      {target.isPublic ? 'Publik' : 'Internal'}
                    </span>
                  </div>
                  <span className="target-mini-percent tabular-nums">
                    {String(target.progress.percent)}%
                  </span>
                </div>

                <h3>{target.title}</h3>
                {target.description !== '' ? (
                  <p className="muted">{target.description}</p>
                ) : null}

                <progress
                  className="target-progress"
                  max={100}
                  value={target.progress.clampedPercent}
                  aria-label={`Progres ${target.title}`}
                />

                <div className="target-mini-meta">
                  <span className="tabular-nums">
                    Terkumpul {formatRupiah(target.progress.collectedAmount)} dari{' '}
                    {formatRupiah(target.targetAmount)}
                  </span>
                  <span className="tabular-nums">
                    Sisa {formatRupiah(target.progress.remainingAmount)}
                  </span>
                </div>

                <p className="field-hint">
                  Sumber: {linkedFund} · {linkedCat} · Periode {formatDate(target.startDate)}
                  {target.endDate !== null ? ` s.d. ${formatDate(target.endDate)}` : ' - selesai'}
                </p>

                {canWrite ? (
                  <div className="actions">
                    <button
                      type="button"
                      className="button-secondary button-compact"
                      disabled={busy}
                      onClick={() => {
                        openEditForm(target);
                      }}
                    >
                      Ubah
                    </button>
                    {target.status !== 'archived' ? (
                      <button
                        type="button"
                        className="button-secondary button-compact"
                        disabled={busy}
                        onClick={() => {
                          setArchiveCandidate(target);
                        }}
                      >
                        Arsipkan
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </section>
            );
          })}
        </div>
      )}

      {archiveCandidate !== null ? (
        <ConfirmDialog
          title="Arsipkan Target Dana?"
          confirmLabel="Arsipkan"
          onConfirm={() => {
            void handleConfirmArchive();
          }}
          onCancel={() => {
            setArchiveCandidate(null);
          }}
        >
          <p>
            Target <strong>{archiveCandidate.title}</strong> akan diarsipkan dan disembunyikan
            dari halaman publik. Riwayat transaksi kas tetap aman.
          </p>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
