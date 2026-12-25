import { t } from '../../ui/i18n';
import { useId, useMemo, useRef, useState, type SubmitEvent } from 'react';
import { NAME_MAX } from '../../../domain/limits';
import { textLength } from '../../../domain/primitives';
import type { AccountDto, CategoryDto, FundDto } from '../../../shared/contracts';
import {
  apiClient,
  type CreateMasterRequest,
  type LedgerResponseDto,
  type MasterType,
} from '../../api/client';
import { ConfirmDialog } from '../../ui/ConfirmDialog';
import { StatusBanner } from '../../ui/StatusBanner';
import { FormAlert, SelectField, TextField, type SelectOption } from '../../ui/fields';
import { CategoryIcon } from '../../ui/icons';
import { buildAlertItems, categoryCircleClass } from '../ledger/ledger-helpers';

interface MastersPageProps {
  ledger: LedgerResponseDto;
  canWrite: boolean;
  onReloadWorkspace: () => Promise<LedgerResponseDto | null>;
  onBack: () => void;
}

const ICON_OPTIONS: readonly SelectOption[] = [
  { value: 'inbox', label: t("Kotak masuk", "Inbox") },
  { value: 'heart', label: t("Donasi / Hati", "Donations / Heart") },
  { value: 'zap', label: t("Listrik & Air", "Utilities") },
  { value: 'building', label: t("Bangunan Masjid", "Mosque") },
  { value: 'users', label: t("Petugas / Jamaah", "Staff / Community") },
  { value: 'gift', label: t("Sosial / Kegiatan", "Community activities") },
  { value: 'wallet', label: t("Dompet / Kas", "Wallet / Cash") },
  { value: 'layers', label: t("Program / Dana", "Program / Fund") },
  { value: 'tag', label: t("Label Umum", "General") },
];

const COLOR_OPTIONS: readonly SelectOption[] = [
  { value: 'emerald', label: t("Hijau Zamrud", "Emerald") },
  { value: 'teal', label: t("Hijau Toska", "Teal") },
  { value: 'blue', label: t("Biru", "Blue") },
  { value: 'amber', label: t("Kuning Emas", "Gold") },
  { value: 'violet', label: t("Ungu", "Purple") },
  { value: 'rose', label: t("Merah Mawar", "Rose") },
  { value: 'slate', label: t("Abu-abu", "Grey") },
  { value: 'indigo', label: t("Biru Indigo", "Indigo") },
];

const CATEGORY_KIND_OPTIONS: readonly SelectOption[] = [
  { value: 'income', label: t("Uang masuk", "Income") },
  { value: 'expense', label: t("Uang keluar", "Expenses") },
];

interface CreateCommandRef {
  id: string;
  commandId: string;
  at: string;
}

interface PatchCommandRef {
  commandId: string;
  at: string;
}

function newCreateCommand(): CreateCommandRef {
  return {
    id: crypto.randomUUID(),
    commandId: crypto.randomUUID(),
    at: new Date().toISOString(),
  };
}

function newPatchCommand(): PatchCommandRef {
  return {
    commandId: crypto.randomUUID(),
    at: new Date().toISOString(),
  };
}

export function MastersPage({
  ledger,
  canWrite,
  onReloadWorkspace,
  onBack,
}: MastersPageProps) {
  const prefix = useId();
  const [activeType, setActiveType] = useState<MasterType>('funds');

  // Create form state
  const [newName, setNewName] = useState('');
  const [newRestricted, setNewRestricted] = useState(false);
  const [newCatKind, setNewCatKind] = useState<'income' | 'expense'>('income');
  const [newCatIcon, setNewCatIcon] = useState('tag');
  const [newCatColor, setNewCatColor] = useState('emerald');

  // Edit form state
  const [editing, setEditing] = useState<{
    type: MasterType;
    id: string;
    name: string;
    isRestricted: boolean;
    icon: string;
    color: string;
  } | null>(null);

  const [archiveConfirm, setArchiveConfirm] = useState<{
    type: MasterType;
    id: string;
    name: string;
    nextArchived: boolean;
  } | null>(null);

  const [busy, setBusy] = useState(false);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [alertMessage, setAlertMessage] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const createCmdRef = useRef<CreateCommandRef | null>(null);
  const editCmdRef = useRef<PatchCommandRef | null>(null);

  const activeFundsCount = useMemo(
    () => ledger.funds.filter((item) => !item.archived).length,
    [ledger.funds],
  );
  const activeAccountsCount = useMemo(
    () => ledger.accounts.filter((item) => !item.archived).length,
    [ledger.accounts],
  );
  const activeIncomeCatCount = useMemo(
    () => ledger.categories.filter((item) => !item.archived && item.kind === 'income').length,
    [ledger.categories],
  );
  const activeExpenseCatCount = useMemo(
    () => ledger.categories.filter((item) => !item.archived && item.kind === 'expense').length,
    [ledger.categories],
  );

  function resetCreateCommand() {
    createCmdRef.current = null;
  }

  function resetEditCommand() {
    editCmdRef.current = null;
  }

  function switchMasterTab(next: MasterType) {
    setActiveType(next);
    setNewName('');
    setNewRestricted(false);
    setEditing(null);
    setFieldErrors({});
    setAlertMessage(null);
    resetCreateCommand();
    resetEditCommand();
  }

  async function handleCreateSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !canWrite) return;

    const trimmed = newName.trim();
    const len = textLength(trimmed);
    if (len < 1 || len > NAME_MAX) {
      setFieldErrors({ name: `Nama wajib diisi antara 1 hingga ${String(NAME_MAX)} karakter.` });
      setAlertMessage(t("Periksa kembali nama master yang akan ditambahkan.", "Check the name."));
      return;
    }

    const ids = createCmdRef.current ?? newCreateCommand();
    createCmdRef.current = ids;

    setBusy(true);
    setStatusBanner(null);
    setAlertMessage(null);
    setFieldErrors({});

    try {
      let payload: CreateMasterRequest;
      if (activeType === 'funds') {
        payload = {
          type: 'funds',
          id: ids.id,
          commandId: ids.commandId,
          expectedRevision: ledger.revision,
          at: ids.at,
          name: trimmed,
          isRestricted: newRestricted,
        };
      } else if (activeType === 'accounts') {
        payload = {
          type: 'accounts',
          id: ids.id,
          commandId: ids.commandId,
          expectedRevision: ledger.revision,
          at: ids.at,
          name: trimmed,
        };
      } else {
        payload = {
          type: 'categories',
          id: ids.id,
          commandId: ids.commandId,
          expectedRevision: ledger.revision,
          at: ids.at,
          name: trimmed,
          kind: newCatKind,
          icon: newCatIcon,
          color: newCatColor,
        };
      }

      const res = await apiClient.createMaster(ledger.masjid.id, payload);
      if (!res.ok) {
        if (res.error.code === 'STALE_REVISION') {
          resetCreateCommand();
          await onReloadWorkspace();
          setAlertMessage(
            t("Data kas telah diubah oleh pengurus lain. Revisi terbaru sudah dimuat ulang, silakan klik Tambah lagi.", "Another administrator changed the ledger. Review before saving."),
          );
          return;
        }
        if (res.error.code !== 'NETWORK_ERROR') {
          resetCreateCommand();
        }
        setAlertMessage(res.error.message);
        setFieldErrors(res.error.fieldErrors ?? {});
        return;
      }

      resetCreateCommand();
      await onReloadWorkspace();
      setNewName('');
      setNewRestricted(false);
      setStatusBanner(`"${res.data.item.name}" berhasil ditambahkan ke Master Kas.`);
    } finally {
      setBusy(false);
    }
  }

  function startEditingFund(fund: FundDto) {
    resetEditCommand();
    setFieldErrors({});
    setAlertMessage(null);
    setEditing({
      type: 'funds',
      id: fund.id,
      name: fund.name,
      isRestricted: fund.isRestricted,
      icon: 'tag',
      color: 'emerald',
    });
  }

  function startEditingAccount(account: AccountDto) {
    resetEditCommand();
    setFieldErrors({});
    setAlertMessage(null);
    setEditing({
      type: 'accounts',
      id: account.id,
      name: account.name,
      isRestricted: false,
      icon: 'tag',
      color: 'emerald',
    });
  }

  function startEditingCategory(category: CategoryDto) {
    resetEditCommand();
    setFieldErrors({});
    setAlertMessage(null);
    setEditing({
      type: 'categories',
      id: category.id,
      name: category.name,
      isRestricted: false,
      icon: category.icon,
      color: category.color,
    });
  }

  async function handleSaveEdit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !canWrite || editing === null) return;

    const trimmed = editing.name.trim();
    const len = textLength(trimmed);
    if (len < 1 || len > NAME_MAX) {
      setFieldErrors({ editName: `Nama wajib diisi antara 1 hingga ${String(NAME_MAX)} karakter.` });
      setAlertMessage(t("Periksa kembali nama master yang diubah.", "Check your changes."));
      return;
    }

    const cmd = editCmdRef.current ?? newPatchCommand();
    editCmdRef.current = cmd;

    setBusy(true);
    setStatusBanner(null);
    setAlertMessage(null);
    setFieldErrors({});

    try {
      const res = await apiClient.updateMaster(
        ledger.masjid.id,
        editing.type,
        editing.id,
        {
          commandId: cmd.commandId,
          expectedRevision: ledger.revision,
          at: cmd.at,
          name: trimmed,
          ...(editing.type === 'funds' ? { isRestricted: editing.isRestricted } : {}),
          ...(editing.type === 'categories'
            ? { icon: editing.icon, color: editing.color }
            : {}),
        },
      );

      if (!res.ok) {
        if (res.error.code === 'STALE_REVISION') {
          resetEditCommand();
          await onReloadWorkspace();
          setAlertMessage(
            t("Data kas telah diubah oleh pengurus lain. Revisi terbaru sudah dimuat ulang, silakan simpan perubahan lagi.", "The ledger changed. Review before editing."),
          );
          return;
        }
        if (res.error.code !== 'NETWORK_ERROR') {
          resetEditCommand();
        }
        setAlertMessage(res.error.message);
        const mapped = { ...(res.error.fieldErrors ?? {}) };
        if (mapped['name'] !== undefined) {
          mapped['editName'] = mapped['name'];
          delete mapped['name'];
        }
        setFieldErrors(mapped);
        return;
      }

      resetEditCommand();
      await onReloadWorkspace();
      setEditing(null);
      setStatusBanner(`Perubahan "${res.data.item.name}" berhasil disimpan.`);
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmArchive() {
    if (archiveConfirm === null || busy || !canWrite) return;
    const target = archiveConfirm;
    setArchiveConfirm(null);
    setBusy(true);
    setStatusBanner(null);
    setAlertMessage(null);
    try {
      const cmd = newPatchCommand();
      const res = await apiClient.updateMaster(ledger.masjid.id, target.type, target.id, {
        commandId: cmd.commandId,
        expectedRevision: ledger.revision,
        at: cmd.at,
        archived: target.nextArchived,
      });
      if (!res.ok) {
        if (res.error.code === 'STALE_REVISION') {
          await onReloadWorkspace();
          setAlertMessage(
            t("Data kas telah diubah oleh pengurus lain. Revisi terbaru sudah dimuat ulang, silakan coba lagi.", "The ledger changed. Review before archiving."),
          );
          return;
        }
        setAlertMessage(res.error.message);
        return;
      }
      await onReloadWorkspace();
      setStatusBanner(
        target.nextArchived
          ? `"${target.name}" diarsipkan. Riwayat transaksi lama tetap aman.`
          : `"${target.name}" diaktifkan kembali.`,
      );
    } finally {
      setBusy(false);
    }
  }

  const alertItems = buildAlertItems(prefix, fieldErrors);

  return (
    <div className="data-stack">
      <section className="panel" aria-label={t("Master kas masjid", "Ledger settings")}>
        <div className="hub-page-head">
          <div>
            <h2>{t("Master Kas (Dana, Akun & Kategori)", "Funds, accounts and categories")}</h2>
            <p className="muted"> {t("Kelola pos dana, akun kas/bank, dan kategori. Master lama diarsipkan agar riwayat tetap utuh.", "Manage funds, accounts and categories. Archived items remain in historical entries.")} </p>
          </div>
          <button type="button" className="button-secondary button-compact" onClick={onBack}> {t("Kembali", "Back")} </button>
        </div>

        <div className="choice-track" role="group" aria-label={t("Jenis master kas", "Item type")}>
          <button
            type="button"
            className={
              activeType === 'funds' ? 'report-mode-btn report-mode-btn-active' : 'report-mode-btn'
            }
            aria-pressed={activeType === 'funds'}
            onClick={() => {
              switchMasterTab('funds');
            }}
          > {t("Dana (", "Funds (")}{String(ledger.funds.length)})
          </button>
          <button
            type="button"
            className={
              activeType === 'accounts'
                ? 'report-mode-btn report-mode-btn-active'
                : 'report-mode-btn'
            }
            aria-pressed={activeType === 'accounts'}
            onClick={() => {
              switchMasterTab('accounts');
            }}
          > {t("Akun (", "Accounts (")}{String(ledger.accounts.length)})
          </button>
          <button
            type="button"
            className={
              activeType === 'categories'
                ? 'report-mode-btn report-mode-btn-active'
                : 'report-mode-btn'
            }
            aria-pressed={activeType === 'categories'}
            onClick={() => {
              switchMasterTab('categories');
            }}
          > {t("Kategori (", "Categories (")}{String(ledger.categories.length)})
          </button>
        </div>
      </section>

      <StatusBanner tone="success" message={statusBanner} />
      <FormAlert message={alertMessage} items={alertItems} />

      {canWrite ? (
        <section className="panel" aria-label={t("Tambah master kas baru", "Add item")}>
          <h3>
            {activeType === 'funds'
              ? t("Tambah Pos Dana Baru", "Add fund")
              : activeType === 'accounts'
                ? t("Tambah Akun Kas / Bank Baru", "Add cash or bank account")
                : t("Tambah Kategori Transaksi Baru", "Add category")}
          </h3>
          <form className="form" noValidate onSubmit={(e) => void handleCreateSubmit(e)}>
            <TextField
              id={`${prefix}-name`}
              label={
                activeType === 'funds'
                  ? t("Nama dana", "Fund name")
                  : activeType === 'accounts'
                    ? t("Nama akun", "Account name")
                    : t("Nama kategori", "Category name")
              }
              value={newName}
              onChange={(val) => {
                resetCreateCommand();
                setNewName(val);
              }}
              placeholder={
                activeType === 'funds'
                  ? t("Contoh: Dana Yatim & Dhuafa", "Example: Orphan relief")
                  : activeType === 'accounts'
                    ? t("Contoh: Rekening BSI", "Example: BSI account")
                    : t("Contoh: Wakaf Tunai", "Example: Endowment")
              }
              required
              disabled={busy}
              error={fieldErrors['name']}
            />

            {activeType === 'funds' ? (
              <div className="field-check">
                <input
                  id={`${prefix}-isRestricted`}
                  type="checkbox"
                  checked={newRestricted}
                  disabled={busy}
                  onChange={(e) => {
                    resetCreateCommand();
                    setNewRestricted(e.currentTarget.checked);
                  }}
                />
                <label htmlFor={`${prefix}-isRestricted`}> {t("Tandai sebagai Dana Terikat", "Mark as restricted")} </label>
                <p className="field-hint"> {t("Pindah dana keluar dari Dana Terikat akan menampilkan peringatan konfirmasi kepada pengurus.", "Transfers from this fund require confirmation.")} </p>
              </div>
            ) : null}

            {activeType === 'categories' ? (
              <>
                <SelectField
                  id={`${prefix}-kind`}
                  label={t("Jenis transaksi", "Transaction type")}
                  value={newCatKind}
                  options={CATEGORY_KIND_OPTIONS}
                  onChange={(val) => {
                    resetCreateCommand();
                    setNewCatKind(val as 'income' | 'expense');
                  }}
                  disabled={busy}
                />
                <div className="field-row">
                  <SelectField
                    id={`${prefix}-icon`}
                    label={t("Ikon", "Icon")}
                    value={newCatIcon}
                    options={ICON_OPTIONS}
                    onChange={(val) => {
                      resetCreateCommand();
                      setNewCatIcon(val);
                    }}
                    disabled={busy}
                  />
                  <SelectField
                    id={`${prefix}-color`}
                    label={t("Warna lingkaran", "Circle color")}
                    value={newCatColor}
                    options={COLOR_OPTIONS}
                    onChange={(val) => {
                      resetCreateCommand();
                      setNewCatColor(val);
                    }}
                    disabled={busy}
                  />
                </div>
                <div className="master-icon-preview">
                  <span className={`cat-circle ${categoryCircleClass(newCatColor)}`}>
                    <CategoryIcon name={newCatIcon} />
                  </span>
                  <span className="muted">{t("Pratinjau ikon kategori", "Category icon preview")}</span>
                </div>
              </>
            ) : null}

            <button type="submit" className="button-primary" disabled={busy}>
              {busy ? t("Menyimpan...", "Saving...") : '+ Tambah'}
            </button>
          </form>
        </section>
      ) : null}

      {editing?.type === activeType && canWrite ? (
        <section className="panel" aria-label={t("Ubah master kas", "Edit item")}>
          <h3>{t("Ubah Item Terpilih", "Edit selection")}</h3>
          <form className="form" noValidate onSubmit={(e) => void handleSaveEdit(e)}>
            <TextField
              id={`${prefix}-editName`}
              label={t("Nama baru", "New name")}
              value={editing.name}
              onChange={(val) => {
                resetEditCommand();
                setEditing((prev) => (prev === null ? null : { ...prev, name: val }));
              }}
              required
              disabled={busy}
              error={fieldErrors['editName']}
            />

            {editing.type === 'funds' ? (
              <div className="field-check">
                <input
                  id={`${prefix}-editRestricted`}
                  type="checkbox"
                  checked={editing.isRestricted}
                  disabled={busy}
                  onChange={(e) => {
                    resetEditCommand();
                    const checked = e.currentTarget.checked;
                    setEditing((prev) =>
                      prev === null ? null : { ...prev, isRestricted: checked },
                    );
                  }}
                />
                <label htmlFor={`${prefix}-editRestricted`}> {t("Tandai sebagai Dana Terikat", "Mark as restricted")} </label>
              </div>
            ) : null}

            {editing.type === 'categories' ? (
              <div className="field-row">
                <SelectField
                  id={`${prefix}-editIcon`}
                  label={t("Ikon", "Icon")}
                  value={editing.icon}
                  options={ICON_OPTIONS}
                  onChange={(val) => {
                    resetEditCommand();
                    setEditing((prev) => (prev === null ? null : { ...prev, icon: val }));
                  }}
                  disabled={busy}
                />
                <SelectField
                  id={`${prefix}-editColor`}
                  label={t("Warna", "Color")}
                  value={editing.color}
                  options={COLOR_OPTIONS}
                  onChange={(val) => {
                    resetEditCommand();
                    setEditing((prev) => (prev === null ? null : { ...prev, color: val }));
                  }}
                  disabled={busy}
                />
              </div>
            ) : null}

            <div className="actions">
              <button type="submit" className="button-primary" disabled={busy}>
                {busy ? t("Menyimpan...", "Saving...") : t("Simpan Perubahan", "Save changes")}
              </button>
              <button
                type="button"
                className="button-secondary"
                disabled={busy}
                onClick={() => {
                  resetEditCommand();
                  setEditing(null);
                  setFieldErrors({});
                }}
              > {t("Batal", "Cancel")} </button>
            </div>
          </form>
        </section>
      ) : null}

      {activeType === 'funds' ? (
        <section className="panel" aria-label={t("Daftar pos dana", "Fund list")}>
          <h3>{t("Daftar Pos Dana", "Funds")}</h3>
          <ul className="hub-list">
            {ledger.funds.map((fund) => {
              const cannotArchive = !fund.archived && activeFundsCount <= 1;
              return (
                <li key={fund.id} className="hub-row">
                  <div className="hub-row-main">
                    <span className="hub-row-title">{fund.name}</span>
                    <div className="entry-badges">
                      {fund.isRestricted ? (
                        <span className="restricted-tag">{t("Dana Terikat", "Restricted fund")}</span>
                      ) : (
                        <span className="entry-badge entry-badge-neutral">{t("Dana Umum", "General fund")}</span>
                      )}
                      {fund.archived ? (
                        <span className="entry-badge entry-badge-warning">{t("Diarsipkan", "Archived")}</span>
                      ) : null}
                    </div>
                  </div>
                  {canWrite ? (
                    <div className="actions">
                      <button
                        type="button"
                        className="button-secondary button-compact"
                        disabled={busy}
                        onClick={() => {
                          startEditingFund(fund);
                        }}
                      > {t("Ubah", "Edit")} </button>
                      <button
                        type="button"
                        className="button-secondary button-compact"
                        disabled={busy || cannotArchive}
                        onClick={() => {
                          setArchiveConfirm({
                            type: 'funds',
                            id: fund.id,
                            name: fund.name,
                            nextArchived: !fund.archived,
                          });
                        }}
                      >
                        {fund.archived ? t("Aktifkan", "Activate") : t("Arsipkan", "Archive")}
                      </button>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {activeType === 'accounts' ? (
        <section className="panel" aria-label={t("Daftar akun kas dan bank", "Cash and bank accounts")}>
          <h3>{t("Daftar Akun Kas / Bank", "Accounts")}</h3>
          <ul className="hub-list">
            {ledger.accounts.map((account) => {
              const cannotArchive = !account.archived && activeAccountsCount <= 1;
              return (
                <li key={account.id} className="hub-row">
                  <div className="hub-row-main">
                    <span className="hub-row-title">{account.name}</span>
                    {account.archived ? (
                      <div className="entry-badges">
                        <span className="entry-badge entry-badge-warning">{t("Diarsipkan", "Archived")}</span>
                      </div>
                    ) : null}
                  </div>
                  {canWrite ? (
                    <div className="actions">
                      <button
                        type="button"
                        className="button-secondary button-compact"
                        disabled={busy}
                        onClick={() => {
                          startEditingAccount(account);
                        }}
                      > {t("Ubah", "Edit")} </button>
                      <button
                        type="button"
                        className="button-secondary button-compact"
                        disabled={busy || cannotArchive}
                        onClick={() => {
                          setArchiveConfirm({
                            type: 'accounts',
                            id: account.id,
                            name: account.name,
                            nextArchived: !account.archived,
                          });
                        }}
                      >
                        {account.archived ? t("Aktifkan", "Activate") : t("Arsipkan", "Archive")}
                      </button>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {activeType === 'categories' ? (
        <section className="panel" aria-label={t("Daftar kategori transaksi", "Transaction categories")}>
          <h3>{t("Daftar Kategori", "Categories")}</h3>
          <ul className="hub-list">
            {ledger.categories.map((cat) => {
              const activePeerCount =
                cat.kind === 'income' ? activeIncomeCatCount : activeExpenseCatCount;
              const cannotArchive = !cat.archived && activePeerCount <= 1;
              return (
                <li key={cat.id} className="hub-row">
                  <div className="master-cat-info">
                    <span className={`cat-circle ${categoryCircleClass(cat.color)}`}>
                      <CategoryIcon name={cat.icon} />
                    </span>
                    <div className="hub-row-main">
                      <span className="hub-row-title">{cat.name}</span>
                      <div className="entry-badges">
                        <span
                          className={
                            cat.kind === 'income'
                              ? 'entry-badge entry-badge-primary'
                              : 'entry-badge entry-badge-danger'
                          }
                        >
                          {cat.kind === 'income' ? t("Uang masuk", "Income") : t("Uang keluar", "Expenses")}
                        </span>
                        {cat.archived ? (
                          <span className="entry-badge entry-badge-warning">{t("Diarsipkan", "Archived")}</span>
                        ) : null}
                      </div>
                    </div>
                  </div>
                  {canWrite ? (
                    <div className="actions">
                      <button
                        type="button"
                        className="button-secondary button-compact"
                        disabled={busy}
                        onClick={() => {
                          startEditingCategory(cat);
                        }}
                      > {t("Ubah", "Edit")} </button>
                      <button
                        type="button"
                        className="button-secondary button-compact"
                        disabled={busy || cannotArchive}
                        onClick={() => {
                          setArchiveConfirm({
                            type: 'categories',
                            id: cat.id,
                            name: cat.name,
                            nextArchived: !cat.archived,
                          });
                        }}
                      >
                        {cat.archived ? t("Aktifkan", "Activate") : t("Arsipkan", "Archive")}
                      </button>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {archiveConfirm !== null ? (
        <ConfirmDialog
          title={
            archiveConfirm.nextArchived
              ? `Arsipkan "${archiveConfirm.name}"?`
              : `Aktifkan kembali "${archiveConfirm.name}"?`
          }
          confirmLabel={archiveConfirm.nextArchived ? t("Arsipkan", "Archive") : t("Aktifkan", "Activate")}
          onConfirm={() => {
            void handleConfirmArchive();
          }}
          onCancel={() => {
            setArchiveConfirm(null);
          }}
        >
          <p>
            {archiveConfirm.nextArchived
              ? t("Item yang diarsipkan tidak muncul pada formulir pencatatan baru, tetapi riwayat transaksi lama tetap aman.", "Archived items are hidden from new entry forms.")
              : t("Item akan muncul kembali di pilihan pencatatan transaksi baru.", "The item will be available again.")}
          </p>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
