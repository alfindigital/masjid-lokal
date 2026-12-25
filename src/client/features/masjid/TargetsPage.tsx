import { t } from '../../ui/i18n';
import { unit, foreign } from '../../ui/book-money';
import { useId, useMemo, useState, type SubmitEvent } from 'react';
import { formatRupiahInput } from '../../ui/book-money';
import type { TimeZone } from '../../../domain/model';
import { parseRupiah } from '../../ui/book-money';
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
  active: t("Aktif", "Active"),
  completed: t("Tercapai", "Reached"),
  archived: t("Diarsipkan", "Archived"),
};

const TARGET_STATUS_BADGE: Record<TargetStatus, string> = {
  active: 'entry-badge entry-badge-primary',
  completed: 'entry-badge entry-badge-neutral',
  archived: 'entry-badge entry-badge-warning',
};

const STATUS_OPTIONS: readonly SelectOption[] = [
  { value: 'active', label: t("Aktif", "Active") },
  { value: 'completed', label: t("Tercapai", "Reached") },
  { value: 'archived', label: t("Diarsipkan", "Archived") },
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
      { value: '', label: t("Semua dana pemasukan", "All income funds") },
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
      { value: '', label: t("Semua kategori pemasukan", "All income categories") },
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
      localErrors['title'] = t("Judul target wajib diisi 1 hingga 120 karakter.", "Use 1 to 120 characters.");
    }
    if (textLength(trimmedDesc) > 500) {
      localErrors['description'] = t("Deskripsi target maksimal 500 karakter.", "Use up to 500 characters.");
    }

    const parsedAmount = parseRupiah(form.amountText.trim());
    if (!parsedAmount.ok) {
      localErrors['targetAmount'] = parsedAmount.error.message;
    } else if (parsedAmount.value < 1) {
      localErrors['targetAmount'] = t("Nominal target harus lebih dari 0.", "Enter a positive goal.");
    }

    if (!isLocalDate(trimmedStart)) {
      localErrors['startDate'] = t("Tanggal mulai harus berformat YYYY-MM-DD yang valid.", "Use YYYY-MM-DD for the start date.");
    }
    if (trimmedEnd !== '') {
      if (!isLocalDate(trimmedEnd)) {
        localErrors['endDate'] = t("Tanggal selesai harus berformat YYYY-MM-DD yang valid.", "Use YYYY-MM-DD for the end date.");
      } else if (isLocalDate(trimmedStart) && trimmedEnd < trimmedStart) {
        localErrors['endDate'] = t("Tanggal selesai harus sama atau setelah tanggal mulai.", "End date must be on or after the start date.");
      }
    }

    if (Object.keys(localErrors).length > 0 || !parsedAmount.ok) {
      setFieldErrors(localErrors);
      setAlertMessage(t("Periksa kembali isian target dana di bawah ini.", "Check your goal details."));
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
      <section className="panel" aria-label={t("Target dana program masjid", "Mosque fundraising goals")}>
        <div className="hub-page-head">
          <div>
            <h2>{t("Target Dana Program", "Fundraising goals")}</h2>
            <p className="muted"> {t("Progres dihitung otomatis dari pemasukan bersih yang sesuai dana dan kategori.", "Progress uses net income matching the selected filters.")} </p>
          </div>
          <div className="actions">
            <button type="button" className="button-secondary button-compact" onClick={onBack}> {t("Kembali", "Back")} </button>
            {canWrite && !formOpen ? (
              <button
                type="button"
                className="button-primary button-compact-primary"
                onClick={openCreateForm}
              > {t("+ Tambah Target", "+ Add goal")} </button>
            ) : null}
          </div>
        </div>
      </section>

      <StatusBanner tone="success" message={statusBanner} />

      {!formOpen ? <FormAlert message={alertMessage} items={alertItems} /> : null}

      {formOpen && canWrite ? (
        <section className="panel" aria-label={t("Formulir target dana", "Goal form")}>
          <h3>{form.editingId === null ? t("Buat Target Dana Baru", "New goal") : t("Ubah Target Dana", "Edit goal")}</h3>
          <FormAlert message={alertMessage} items={alertItems} />

          <form className="form" noValidate onSubmit={(e) => void handleSubmit(e)}>
            <TextField
              id={`${prefix}-title`}
              label={t("Judul program target", "Program title")}
              value={form.title}
              onChange={(val) => {
                setForm((prev) => ({ ...prev, title: val }));
              }}
              placeholder={t("Contoh: Renovasi Tempat Wudhu", "Example: Ablution facilities")}
              required
              disabled={busy}
              error={fieldErrors['title']}
            />

            <TextField
              id={`${prefix}-description`}
              label={t("Keterangan singkat (opsional)", "Short description (optional)")}
              value={form.description}
              onChange={(val) => {
                setForm((prev) => ({ ...prev, description: val }));
              }}
              multiline
              disabled={busy}
              error={fieldErrors['description']}
            />

            <div className="field field-amount">
              <label htmlFor={`${prefix}-targetAmount`}>{t("Target nominal (", "Goal amount (")}{unit()})</label>
              <input
                id={`${prefix}-targetAmount`}
                type="text"
                inputMode={foreign() ? 'decimal' : 'numeric'}
                value={form.amountText}
                placeholder={foreign() ? "12.50" : "10.000.000"}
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
                label={t("Tanggal mulai", "Start date")}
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
                label={t("Tanggal selesai (opsional)", "End date (optional)")}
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
                label={t("Hitung dari Dana", "Fund")}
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
                label={t("Hitung dari Kategori", "Category")}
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
                label={t("Status target", "Goal status")}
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
              <label htmlFor={`${prefix}-isPublic`}> {t("Tampilkan progres di halaman publik masjid", "Show progress publicly")} </label>
            </div>

            <div className="actions">
              <button type="submit" className="button-primary" disabled={busy}>
                {busy ? t("Menyimpan...", "Saving...") : form.editingId === null ? t("Simpan Target", "Save goal") : t("Simpan Perubahan", "Save changes")}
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
              > {t("Batal", "Cancel")} </button>
            </div>
          </form>
        </section>
      ) : null}

      {targets.length === 0 ? (
        <section className="panel">
          <p className="muted">{t("Belum ada target dana program yang dibuat untuk masjid ini.", "No goals created yet.")}</p>
        </section>
      ) : (
        <div className="data-stack">
          {targets.map((target) => {
            const linkedFund =
              target.fundId !== null
                ? (fundNameById.get(target.fundId) ?? t("Dana", "Fund"))
                : t("Semua dana", "All funds");
            const linkedCat =
              target.categoryId !== null
                ? (categoryNameById.get(target.categoryId) ?? t("Kategori", "Category"))
                : t("Semua kategori masuk", "All income categories");
            return (
              <section key={target.id} className="panel" aria-label={target.title}>
                <div className="target-mini-head">
                  <div className="entry-badges">
                    <span className={TARGET_STATUS_BADGE[target.status]}>
                      {TARGET_STATUS_LABEL[target.status]}
                    </span>
                    <span className="entry-badge entry-badge-neutral">
                      {target.isPublic ? t("Publik", "Public") : 'Internal'}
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
                  <span className="tabular-nums"> {t("Terkumpul", "Raised")} {formatRupiah(target.progress.collectedAmount)} {t("dari", "of")}{' '}
                    {formatRupiah(target.targetAmount)}
                  </span>
                  <span className="tabular-nums"> {t("Sisa", "Remaining")} {formatRupiah(target.progress.remainingAmount)}
                  </span>
                </div>

                <p className="field-hint"> {t("Sumber:", "Source:")} {linkedFund} · {linkedCat} {t("· Periode", "· Period")} {formatDate(target.startDate)}
                  {target.endDate !== null ? ` ${t("s.d.", "to")} ${formatDate(target.endDate)}` : ' - selesai'}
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
                    > {t("Ubah", "Edit")} </button>
                    {target.status !== 'archived' ? (
                      <button
                        type="button"
                        className="button-secondary button-compact"
                        disabled={busy}
                        onClick={() => {
                          setArchiveCandidate(target);
                        }}
                      > {t("Arsipkan", "Archive")} </button>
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
          title={t("Arsipkan Target Dana?", "Archive this goal?")}
          confirmLabel={t("Arsipkan", "Archive")}
          onConfirm={() => {
            void handleConfirmArchive();
          }}
          onCancel={() => {
            setArchiveCandidate(null);
          }}
        >
          <p> {t("Target", "Goal")} <strong>{archiveCandidate.title}</strong> {t("akan diarsipkan dan disembunyikan dari halaman publik. Riwayat transaksi kas tetap aman.", "will be archived and hidden from the public page.")} </p>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
