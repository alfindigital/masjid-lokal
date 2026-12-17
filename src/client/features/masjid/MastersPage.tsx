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
  { value: 'inbox', label: 'Kotak masuk' },
  { value: 'heart', label: 'Donasi / Hati' },
  { value: 'zap', label: 'Listrik & Air' },
  { value: 'building', label: 'Bangunan Masjid' },
  { value: 'users', label: 'Petugas / Jamaah' },
  { value: 'gift', label: 'Sosial / Kegiatan' },
  { value: 'wallet', label: 'Dompet / Kas' },
  { value: 'layers', label: 'Program / Dana' },
  { value: 'tag', label: 'Label Umum' },
];

const COLOR_OPTIONS: readonly SelectOption[] = [
  { value: 'emerald', label: 'Hijau Zamrud' },
  { value: 'teal', label: 'Hijau Toska' },
  { value: 'blue', label: 'Biru' },
  { value: 'amber', label: 'Kuning Emas' },
  { value: 'violet', label: 'Ungu' },
  { value: 'rose', label: 'Merah Mawar' },
  { value: 'slate', label: 'Abu-abu' },
  { value: 'indigo', label: 'Biru Indigo' },
];

const CATEGORY_KIND_OPTIONS: readonly SelectOption[] = [
  { value: 'income', label: 'Uang masuk' },
  { value: 'expense', label: 'Uang keluar' },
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
      setAlertMessage('Periksa kembali nama master yang akan ditambahkan.');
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
            'Data kas telah diubah oleh pengurus lain. Revisi terbaru sudah dimuat ulang, silakan klik Tambah lagi.',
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
      setAlertMessage('Periksa kembali nama master yang diubah.');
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
            'Data kas telah diubah oleh pengurus lain. Revisi terbaru sudah dimuat ulang, silakan simpan perubahan lagi.',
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
            'Data kas telah diubah oleh pengurus lain. Revisi terbaru sudah dimuat ulang, silakan coba lagi.',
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
      <section className="panel" aria-label="Master kas masjid">
        <div className="hub-page-head">
          <div>
            <h2>Master Kas (Dana, Akun & Kategori)</h2>
            <p className="muted">
              Kelola pos dana, akun kas/bank, dan kategori. Master lama diarsipkan agar riwayat
              tetap utuh.
            </p>
          </div>
          <button type="button" className="button-secondary button-compact" onClick={onBack}>
            Kembali
          </button>
        </div>

        <div className="choice-track" role="group" aria-label="Jenis master kas">
          <button
            type="button"
            className={
              activeType === 'funds' ? 'report-mode-btn report-mode-btn-active' : 'report-mode-btn'
            }
            aria-pressed={activeType === 'funds'}
            onClick={() => {
              switchMasterTab('funds');
            }}
          >
            Dana ({String(ledger.funds.length)})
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
          >
            Akun ({String(ledger.accounts.length)})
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
          >
            Kategori ({String(ledger.categories.length)})
          </button>
        </div>
      </section>

      <StatusBanner tone="success" message={statusBanner} />
      <FormAlert message={alertMessage} items={alertItems} />

      {canWrite ? (
        <section className="panel" aria-label="Tambah master kas baru">
          <h3>
            {activeType === 'funds'
              ? 'Tambah Pos Dana Baru'
              : activeType === 'accounts'
                ? 'Tambah Akun Kas / Bank Baru'
                : 'Tambah Kategori Transaksi Baru'}
          </h3>
          <form className="form" noValidate onSubmit={(e) => void handleCreateSubmit(e)}>
            <TextField
              id={`${prefix}-name`}
              label={
                activeType === 'funds'
                  ? 'Nama dana'
                  : activeType === 'accounts'
                    ? 'Nama akun'
                    : 'Nama kategori'
              }
              value={newName}
              onChange={(val) => {
                resetCreateCommand();
                setNewName(val);
              }}
              placeholder={
                activeType === 'funds'
                  ? 'Contoh: Dana Yatim & Dhuafa'
                  : activeType === 'accounts'
                    ? 'Contoh: Rekening BSI'
                    : 'Contoh: Wakaf Tunai'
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
                <label htmlFor={`${prefix}-isRestricted`}>
                  Tandai sebagai Dana Terikat
                </label>
                <p className="field-hint">
                  Pindah dana keluar dari Dana Terikat akan menampilkan peringatan konfirmasi
                  kepada pengurus.
                </p>
              </div>
            ) : null}

            {activeType === 'categories' ? (
              <>
                <SelectField
                  id={`${prefix}-kind`}
                  label="Jenis transaksi"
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
                    label="Ikon"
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
                    label="Warna lingkaran"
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
                  <span className="muted">Pratinjau ikon kategori</span>
                </div>
              </>
            ) : null}

            <button type="submit" className="button-primary" disabled={busy}>
              {busy ? 'Menyimpan...' : '+ Tambah'}
            </button>
          </form>
        </section>
      ) : null}

      {editing?.type === activeType && canWrite ? (
        <section className="panel" aria-label="Ubah master kas">
          <h3>Ubah Item Terpilih</h3>
          <form className="form" noValidate onSubmit={(e) => void handleSaveEdit(e)}>
            <TextField
              id={`${prefix}-editName`}
              label="Nama baru"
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
                <label htmlFor={`${prefix}-editRestricted`}>
                  Tandai sebagai Dana Terikat
                </label>
              </div>
            ) : null}

            {editing.type === 'categories' ? (
              <div className="field-row">
                <SelectField
                  id={`${prefix}-editIcon`}
                  label="Ikon"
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
                  label="Warna"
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
                {busy ? 'Menyimpan...' : 'Simpan Perubahan'}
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
              >
                Batal
              </button>
            </div>
          </form>
        </section>
      ) : null}

      {activeType === 'funds' ? (
        <section className="panel" aria-label="Daftar pos dana">
          <h3>Daftar Pos Dana</h3>
          <ul className="hub-list">
            {ledger.funds.map((fund) => {
              const cannotArchive = !fund.archived && activeFundsCount <= 1;
              return (
                <li key={fund.id} className="hub-row">
                  <div className="hub-row-main">
                    <span className="hub-row-title">{fund.name}</span>
                    <div className="entry-badges">
                      {fund.isRestricted ? (
                        <span className="restricted-tag">Dana Terikat</span>
                      ) : (
                        <span className="entry-badge entry-badge-neutral">Dana Umum</span>
                      )}
                      {fund.archived ? (
                        <span className="entry-badge entry-badge-warning">Diarsipkan</span>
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
                      >
                        Ubah
                      </button>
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
                        {fund.archived ? 'Aktifkan' : 'Arsipkan'}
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
        <section className="panel" aria-label="Daftar akun kas dan bank">
          <h3>Daftar Akun Kas / Bank</h3>
          <ul className="hub-list">
            {ledger.accounts.map((account) => {
              const cannotArchive = !account.archived && activeAccountsCount <= 1;
              return (
                <li key={account.id} className="hub-row">
                  <div className="hub-row-main">
                    <span className="hub-row-title">{account.name}</span>
                    {account.archived ? (
                      <div className="entry-badges">
                        <span className="entry-badge entry-badge-warning">Diarsipkan</span>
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
                      >
                        Ubah
                      </button>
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
                        {account.archived ? 'Aktifkan' : 'Arsipkan'}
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
        <section className="panel" aria-label="Daftar kategori transaksi">
          <h3>Daftar Kategori</h3>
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
                          {cat.kind === 'income' ? 'Uang masuk' : 'Uang keluar'}
                        </span>
                        {cat.archived ? (
                          <span className="entry-badge entry-badge-warning">Diarsipkan</span>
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
                      >
                        Ubah
                      </button>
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
                        {cat.archived ? 'Aktifkan' : 'Arsipkan'}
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
          confirmLabel={archiveConfirm.nextArchived ? 'Arsipkan' : 'Aktifkan'}
          onConfirm={() => {
            void handleConfirmArchive();
          }}
          onCancel={() => {
            setArchiveConfirm(null);
          }}
        >
          <p>
            {archiveConfirm.nextArchived
              ? 'Item yang diarsipkan tidak muncul pada formulir pencatatan baru, tetapi riwayat transaksi lama tetap aman.'
              : 'Item akan muncul kembali di pilihan pencatatan transaksi baru.'}
          </p>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
