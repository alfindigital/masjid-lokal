import { useId, useRef, useState, type SubmitEvent } from 'react';
import { formatRupiahInput } from '../../../domain/calculator';
import { isLocalDate, isMeaningfulReason } from '../../../domain/primitives';
import type { EntryDto } from '../../../shared/contracts';
import { apiClient, type CorrectEntryRequest, type LedgerResponseDto } from '../../api/client';
import { ConfirmDialog } from '../../ui/ConfirmDialog';
import { Modal } from '../../ui/Modal';
import { StatusBanner } from '../../ui/StatusBanner';
import { FormAlert, SelectField, TextField } from '../../ui/fields';
import { formatDate, formatRupiah } from '../../ui/format';
import { ArrowDownLeftIcon, ArrowLeftRightIcon, ArrowUpRightIcon } from '../../ui/icons';
import {
  activeAccountOptions,
  activeCategoryOptions,
  activeFundOptions,
  activeOrFallbackId,
  appendThousandZeros,
  buildAlertItems,
  checkReloadedCorrectionTarget,
  entryCellsLabel,
  ENTRY_KIND_LABEL,
  evaluatePositiveAmount,
  fetchAllEntriesByKind,
  firstActiveId,
  formatLiveAmountText,
  hasArithmeticOperator,
  mapApiFieldErrors,
  mergeUniqueEntries,
} from './ledger-helpers';

type ReplacementKind = 'income' | 'expense' | 'transfer';

interface CorrectionIds {
  commandId: string;
  reversalId: string;
  replacementId: string;
  replacementCommandId: string;
  at: string;
}

function createCorrectionIds(): CorrectionIds {
  return {
    commandId: crypto.randomUUID(),
    reversalId: crypto.randomUUID(),
    replacementId: crypto.randomUUID(),
    replacementCommandId: crypto.randomUUID(),
    at: new Date().toISOString(),
  };
}

interface CorrectionDialogProps {
  ledger: LedgerResponseDto;
  target: EntryDto;
  onReloadLedger: () => Promise<LedgerResponseDto | null>;
  onSaved: (message: string) => Promise<void> | void;
  onClose: () => void;
}

function initialReplacementKind(target: EntryDto): ReplacementKind {
  if (target.kind === 'expense' || target.kind === 'transfer') return target.kind;
  return 'income';
}

function initialSourceAndDestination(
  ledger: LedgerResponseDto,
  target: EntryDto,
): {
  fundId: string;
  accountId: string;
  toFundId: string;
  toAccountId: string;
  amountText: string;
} {
  const [first, second] = target.postings;
  const isTransfer = target.kind === 'transfer' && first !== undefined && second !== undefined;
  const source = isTransfer && first.amount > 0 ? second : first;
  const dest = isTransfer ? (source === first ? second : first) : undefined;

  const fundId = activeOrFallbackId(ledger.funds, source?.fundId ?? '');
  const accountId = activeOrFallbackId(ledger.accounts, source?.accountId ?? '');
  const toFundId =
    dest !== undefined
      ? activeOrFallbackId(ledger.funds, dest.fundId)
      : firstActiveId(ledger.funds);
  const toAccountId =
    dest !== undefined
      ? activeOrFallbackId(ledger.accounts, dest.accountId)
      : firstActiveId(ledger.accounts, accountId);

  const absAmount = Math.abs(source?.amount ?? 0);
  return {
    fundId,
    accountId,
    toFundId,
    toAccountId,
    amountText: absAmount > 0 ? formatRupiahInput(String(absAmount)) : '',
  };
}

export function CorrectionDialog({
  ledger,
  target,
  onReloadLedger,
  onSaved,
  onClose,
}: CorrectionDialogProps) {
  const prefix = useId();
  const initKind = initialReplacementKind(target);
  const initCells = initialSourceAndDestination(ledger, target);
  const initCategory =
    initKind === 'transfer'
      ? firstActiveId(ledger.categories.filter((c) => c.kind === 'income'))
      : activeOrFallbackId(
          ledger.categories.filter((c) => c.kind === initKind),
          target.categoryId ?? '',
        );

  const [reason, setReason] = useState('');
  const [kind, setKind] = useState<ReplacementKind>(initKind);
  const [date, setDate] = useState(target.date);
  const [amountText, setAmountText] = useState(initCells.amountText);
  const [fundId, setFundId] = useState(initCells.fundId);
  const [accountId, setAccountId] = useState(initCells.accountId);
  const [toFundId, setToFundId] = useState(initCells.toFundId);
  const [toAccountId, setToAccountId] = useState(initCells.toAccountId);
  const [categoryId, setCategoryId] = useState(initCategory);
  const [publicNote, setPublicNote] = useState(target.publicNote);
  const [privateNote, setPrivateNote] = useState(target.privateNote);
  const [donorName, setDonorName] = useState(target.donorName);
  const [transferReason, setTransferReason] = useState(target.reason ?? '');
  const [confirmRestricted, setConfirmRestricted] = useState(false);
  const [confirmRestrictedDialog, setConfirmRestrictedDialog] = useState(false);

  const [busy, setBusy] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [reloadNotice, setReloadNotice] = useState<string | null>(null);
  const [alertMessage, setAlertMessage] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [generalErrors, setGeneralErrors] = useState<string[]>([]);
  const [errorCode, setErrorCode] = useState<string | null>(null);

  const busyRef = useRef(false);
  const pendingIdsRef = useRef<CorrectionIds | null>(null);

  const fundOptions = activeFundOptions(ledger.funds);
  const accountOptions = activeAccountOptions(ledger.accounts);
  const categoryOptions =
    kind === 'transfer' ? [] : activeCategoryOptions(ledger.categories, kind);

  const selectedSourceFund = ledger.funds.find((f) => f.id === fundId);
  const sourceIsRestricted = kind === 'transfer' && selectedSourceFund?.isRestricted === true;

  const isExpression = hasArithmeticOperator(amountText);
  const evalPreview = isExpression ? evaluatePositiveAmount(amountText) : null;

  function handleKindChange(nextKind: ReplacementKind) {
    setKind(nextKind);
    if (nextKind !== 'transfer') {
      const validCategories = ledger.categories.filter(
        (c) => !c.archived && c.kind === nextKind,
      );
      if (!validCategories.some((c) => c.id === categoryId)) {
        setCategoryId(validCategories[0]?.id ?? '');
      }
    }
  }

  function resetNonNetworkIds(clearErrors = false) {
    pendingIdsRef.current = null;
    if (clearErrors) {
      setErrorCode(null);
      setAlertMessage(null);
    }
  }

  async function executeSubmit(forceConfirmRestricted: boolean) {
    if (busyRef.current) return;

    const trimmedReason = reason.trim();
    const trimmedDate = date.trim();
    const localErrors: Record<string, string> = {};

    if (!isMeaningfulReason(trimmedReason)) {
      localErrors['reason'] = 'Alasan koreksi wajib diisi.';
    }
    if (!isLocalDate(trimmedDate)) {
      localErrors['date'] = 'Tanggal transaksi harus valid (YYYY-MM-DD).';
    } else if (trimmedDate < ledger.masjid.startDate) {
      localErrors['date'] = `Tanggal tidak boleh sebelum mulai pembukuan (${formatDate(ledger.masjid.startDate)}).`;
    }

    const parsedAmount = evaluatePositiveAmount(amountText);
    if (!parsedAmount.ok) {
      localErrors['amount'] = parsedAmount.error.message;
    }

    if (kind === 'transfer') {
      if (fundId === toFundId && accountId === toAccountId) {
        localErrors['toAccountId'] = 'Dana atau akun tujuan harus berbeda dengan sumber.';
      }
      if (!isMeaningfulReason(transferReason.trim())) {
        localErrors['transferReason'] = 'Alasan pemindahan dana wajib diisi.';
      }
    } else if (categoryId === '') {
      localErrors['categoryId'] = 'Kategori wajib dipilih.';
    }

    if (Object.keys(localErrors).length > 0 || !parsedAmount.ok) {
      setFieldErrors(localErrors);
      setGeneralErrors([]);
      setAlertMessage('Periksa kembali isian koreksi di bawah ini.');
      setErrorCode('VALIDATION_ERROR');
      return;
    }

    if (kind === 'transfer' && sourceIsRestricted && !confirmRestricted && !forceConfirmRestricted) {
      setConfirmRestrictedDialog(true);
      return;
    }

    const ids = pendingIdsRef.current ?? createCorrectionIds();
    pendingIdsRef.current = ids;

    const amountValue = parsedAmount.value;
    const confirmedRestricted = forceConfirmRestricted || confirmRestricted;

    const payload: CorrectEntryRequest = {
      commandId: ids.commandId,
      expectedRevision: ledger.revision,
      reason: trimmedReason,
      reversalId: ids.reversalId,
      at: ids.at,
      ...(kind === 'transfer' && confirmedRestricted ? { confirmRestrictedTransfer: true } : {}),
      replacement:
        kind === 'transfer'
          ? {
              id: ids.replacementId,
              commandId: ids.replacementCommandId,
              createdAt: ids.at,
              kind: 'transfer',
              date: trimmedDate,
              publicNote: publicNote.trim(),
              privateNote: privateNote.trim(),
              reason: transferReason.trim(),
              postings: [
                { fundId, accountId, amount: -amountValue },
                { fundId: toFundId, accountId: toAccountId, amount: amountValue },
              ],
            }
          : {
              id: ids.replacementId,
              commandId: ids.replacementCommandId,
              createdAt: ids.at,
              kind,
              date: trimmedDate,
              categoryId,
              publicNote: publicNote.trim(),
              privateNote: privateNote.trim(),
              donorName: kind === 'income' ? donorName.trim() : '',
              postings: [
                {
                  fundId,
                  accountId,
                  amount: kind === 'expense' ? -amountValue : amountValue,
                },
              ],
            },
    };

    busyRef.current = true;
    setBusy(true);
    setAlertMessage(null);
    setFieldErrors({});
    setGeneralErrors([]);
    setErrorCode(null);
    setReloadNotice(null);

    try {
      const result = await apiClient.correctEntry(ledger.masjid.id, target.id, payload);
      if (!result.ok) {
        if (result.error.code === 'RESTRICTED_FUND_CONFIRM_REQUIRED') {
          setConfirmRestrictedDialog(true);
          setAlertMessage(result.error.message);
          return;
        }
        const mapped = mapApiFieldErrors(result.error, 'replacement.');
        if (
          kind === 'transfer' &&
          mapped.fieldErrors['reason'] !== undefined &&
          result.error.fieldErrors?.['replacement.reason'] !== undefined
        ) {
          mapped.fieldErrors['transferReason'] = mapped.fieldErrors['reason'];
          delete mapped.fieldErrors['reason'];
        }
        setFieldErrors(mapped.fieldErrors);
        setGeneralErrors(mapped.generalErrors);
        setAlertMessage(result.error.message);
        setErrorCode(result.error.code);
        if (result.error.code !== 'NETWORK_ERROR') {
          pendingIdsRef.current = null;
        }
        return;
      }

      pendingIdsRef.current = null;
      await onSaved('Koreksi tersimpan. Catatan asal tetap terlihat dengan penanda Dikoreksi.');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function handleReload() {
    if (reloading || busyRef.current) return;
    setReloading(true);
    setReloadNotice(null);
    try {
      const fresh = await onReloadLedger();
      if (fresh === null) {
        setAlertMessage('Gagal memuat ulang data kas terbaru. Periksa sinyal lalu coba lagi.');
        return;
      }
      const deepReversals = fresh.hasMore
        ? await fetchAllEntriesByKind(fresh.masjid.id, 'reversal')
        : [];
      const targetStatus = checkReloadedCorrectionTarget(
        target.id,
        mergeUniqueEntries(fresh.entries, deepReversals),
        fresh.hasMore,
      );
      pendingIdsRef.current = null;
      setErrorCode(null);
      setAlertMessage(null);
      setFieldErrors({});
      setGeneralErrors([]);
      setReloadNotice(
        targetStatus === 'active'
          ? 'Data kas terbaru dimuat. Periksa isian Anda lalu klik Simpan koreksi.'
          : targetStatus === 'corrected'
            ? 'Data kas terbaru dimuat, namun transaksi ini sudah dikoreksi oleh pengurus lain.'
            : 'Data kas terbaru dimuat, namun transaksi ini tidak ditemukan lagi.',
      );
    } finally {
      setReloading(false);
    }
  }

  function handleFormSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    void executeSubmit(false);
  }

  const origAmount = Math.abs(target.postings[0]?.amount ?? 0);
  const summaryItems = buildAlertItems(prefix, fieldErrors, generalErrors);

  return (
    <Modal title="Koreksi catatan kas" onClose={onClose} initialFocusId={`${prefix}-reason`}>
      <p className="muted">
        Asal: {ENTRY_KIND_LABEL[target.kind]} {formatDate(target.date)} ({formatRupiah(origAmount)}){' '}
        {entryCellsLabel(target, ledger.funds, ledger.accounts)}. Catatan asal tidak dihapus; sistem
        membuat pembalik dan pengganti sekaligus.
      </p>

      <StatusBanner message={reloadNotice} tone="info" />

      <FormAlert message={alertMessage} items={summaryItems}>
        {errorCode === 'NETWORK_ERROR' ? (
          <div className="actions">
            <button
              type="button"
              className="button-secondary button-compact"
              disabled={busy}
              onClick={() => {
                void executeSubmit(false);
              }}
            >
              Coba lagi
            </button>
          </div>
        ) : null}
        {errorCode === 'STALE_REVISION' ? (
          <div className="actions">
            <button
              type="button"
              className="button-secondary button-compact"
              disabled={reloading || busy}
              onClick={() => {
                void handleReload();
              }}
            >
              {reloading ? 'Memuat ulang...' : 'Muat ulang data terbaru'}
            </button>
          </div>
        ) : null}
      </FormAlert>

      <form className="form" noValidate onSubmit={handleFormSubmit}>
        <TextField
          id={`${prefix}-reason`}
          label="Alasan koreksi"
          value={reason}
          onChange={(value) => {
            setReason(value);
            if (errorCode !== 'NETWORK_ERROR') resetNonNetworkIds();
          }}
          multiline
          required
          disabled={busy}
          placeholder="Contoh: Salah nominal kotak Jumat atau salah akun"
          hint="Wajib diisi. Disimpan sebagai catatan internal."
          error={fieldErrors['reason']}
        />

        <fieldset className="choice">
          <legend>Jenis catatan pengganti</legend>
          <div className="choice-track">
            <div className="choice-item choice-income">
              <input
                id={`${prefix}-rep-income`}
                type="radio"
                name={`${prefix}-rep-kind`}
                value="income"
                checked={kind === 'income'}
                disabled={busy}
                onChange={() => {
                  handleKindChange('income');
                }}
              />
              <label htmlFor={`${prefix}-rep-income`}>
                <ArrowDownLeftIcon />
                <span>Masuk</span>
              </label>
            </div>
            <div className="choice-item choice-expense">
              <input
                id={`${prefix}-rep-expense`}
                type="radio"
                name={`${prefix}-rep-kind`}
                value="expense"
                checked={kind === 'expense'}
                disabled={busy}
                onChange={() => {
                  handleKindChange('expense');
                }}
              />
              <label htmlFor={`${prefix}-rep-expense`}>
                <ArrowUpRightIcon />
                <span>Keluar</span>
              </label>
            </div>
            <div className="choice-item choice-transfer">
              <input
                id={`${prefix}-rep-transfer`}
                type="radio"
                name={`${prefix}-rep-kind`}
                value="transfer"
                checked={kind === 'transfer'}
                disabled={busy}
                onChange={() => {
                  handleKindChange('transfer');
                }}
              />
              <label htmlFor={`${prefix}-rep-transfer`}>
                <ArrowLeftRightIcon />
                <span>Pindah</span>
              </label>
            </div>
          </div>
        </fieldset>

        <div className="field-amount">
          <TextField
            id={`${prefix}-amount`}
            label="Nominal pengganti (Rp)"
            value={amountText}
            onChange={(next) => {
              setAmountText(formatLiveAmountText(next));
              if (errorCode !== 'NETWORK_ERROR') resetNonNetworkIds();
            }}
            inputMode={isExpression ? 'text' : 'numeric'}
            required
            disabled={busy}
            placeholder="0"
            error={fieldErrors['amount']}
          />
          <div className="amount-toolbar">
            <button
              type="button"
              className="button-secondary button-compact"
              disabled={busy}
              onClick={() => {
                setAmountText((prev) => appendThousandZeros(prev));
              }}
            >
              +000
            </button>
          </div>
          {evalPreview !== null ? (
            <p
              className={
                evalPreview.ok ? 'calc-preview calc-preview-valid' : 'calc-preview calc-preview-hint'
              }
            >
              {evalPreview.ok ? `= ${formatRupiah(evalPreview.value)}` : evalPreview.error.message}
            </p>
          ) : null}
        </div>

        <div className="field-row">
          <SelectField
            id={`${prefix}-fundId`}
            label={kind === 'transfer' ? 'Dana asal' : 'Dana'}
            value={fundId}
            options={fundOptions}
            onChange={(value) => {
              setFundId(value);
              setConfirmRestricted(false);
            }}
            disabled={busy}
            error={fieldErrors['fundId']}
          />
          <SelectField
            id={`${prefix}-accountId`}
            label={kind === 'transfer' ? 'Akun asal' : 'Akun'}
            value={accountId}
            options={accountOptions}
            onChange={setAccountId}
            disabled={busy}
            error={fieldErrors['accountId']}
          />
        </div>

        {kind === 'transfer' ? (
          <>
            <div className="field-row">
              <SelectField
                id={`${prefix}-toFundId`}
                label="Dana tujuan"
                value={toFundId}
                options={fundOptions}
                onChange={setToFundId}
                disabled={busy}
                error={fieldErrors['toFundId']}
              />
              <SelectField
                id={`${prefix}-toAccountId`}
                label="Akun tujuan"
                value={toAccountId}
                options={accountOptions}
                onChange={setToAccountId}
                disabled={busy}
                error={fieldErrors['toAccountId']}
              />
            </div>
            {sourceIsRestricted ? (
              <div className="restricted-box" role="note">
                <p className="restricted-box-title">Peringatan Dana Terikat</p>
                <p className="muted">
                  Dana asal ({selectedSourceFund.name}) ditandai sebagai Dana Terikat.
                </p>
                <div className="field-check">
                  <input
                    id={`${prefix}-confirm-restricted`}
                    type="checkbox"
                    checked={confirmRestricted}
                    disabled={busy}
                    onChange={(event) => {
                      setConfirmRestricted(event.currentTarget.checked);
                    }}
                  />
                  <label htmlFor={`${prefix}-confirm-restricted`}>
                    Konfirmasi transfer dari Dana Terikat
                  </label>
                </div>
              </div>
            ) : null}
            <TextField
              id={`${prefix}-transferReason`}
              label="Alasan pemindahan dana"
              value={transferReason}
              onChange={setTransferReason}
              required
              disabled={busy}
              placeholder="Contoh: Setor tunai ke rekening bank"
              error={fieldErrors['transferReason']}
            />
          </>
        ) : (
          <SelectField
            id={`${prefix}-categoryId`}
            label="Kategori"
            value={categoryId}
            options={categoryOptions}
            onChange={setCategoryId}
            disabled={busy}
            error={fieldErrors['categoryId']}
          />
        )}

        <TextField
          id={`${prefix}-date`}
          label="Tanggal transaksi"
          type="date"
          value={date}
          onChange={setDate}
          required
          disabled={busy}
          error={fieldErrors['date']}
        />

        <TextField
          id={`${prefix}-publicNote`}
          label="Keterangan publik (opsional)"
          value={publicNote}
          onChange={setPublicNote}
          disabled={busy}
          error={fieldErrors['publicNote']}
        />

        {kind === 'income' ? (
          <TextField
            id={`${prefix}-donorName`}
            label="Nama donatur (opsional)"
            value={donorName}
            onChange={setDonorName}
            disabled={busy}
            error={fieldErrors['donorName']}
          />
        ) : null}

        <TextField
          id={`${prefix}-privateNote`}
          label="Catatan internal (tidak tampil di laporan publik)"
          value={privateNote}
          onChange={setPrivateNote}
          multiline
          disabled={busy}
          error={fieldErrors['privateNote']}
        />

        <div className="actions">
          <button type="button" className="button-secondary" disabled={busy} onClick={onClose}>
            Batal
          </button>
          <button type="submit" className="button-primary" disabled={busy}>
            {busy ? 'Menyimpan...' : 'Simpan koreksi'}
          </button>
        </div>
      </form>

      {confirmRestrictedDialog ? (
        <ConfirmDialog
          title="Konfirmasi Transfer Dana Terikat"
          confirmLabel="Ya, lanjutkan transfer"
          onCancel={() => {
            setConfirmRestrictedDialog(false);
          }}
          onConfirm={() => {
            setConfirmRestrictedDialog(false);
            setConfirmRestricted(true);
            void executeSubmit(true);
          }}
        >
          <p>
            Dana asal <strong>{selectedSourceFund?.name ?? 'Dana Terikat'}</strong> ditandai sebagai
            Dana Terikat. Pastikan pemindahan ini sesuai peruntukannya.
          </p>
        </ConfirmDialog>
      ) : null}
    </Modal>
  );
}
