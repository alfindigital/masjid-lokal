import { t } from '../../ui/i18n';
import { unit, foreign } from '../../ui/book-money';
import { useId, useRef, useState, type SubmitEvent } from 'react';
import { formatRupiahInput } from '../../ui/book-money';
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
      localErrors['reason'] = t("Alasan koreksi wajib diisi.", "Enter a reason for the correction.");
    }
    if (!isLocalDate(trimmedDate)) {
      localErrors['date'] = t("Tanggal transaksi harus valid (YYYY-MM-DD).", "Use a valid date (YYYY-MM-DD).");
    } else if (trimmedDate < ledger.masjid.startDate) {
      localErrors['date'] = `Tanggal tidak boleh sebelum mulai pembukuan (${formatDate(ledger.masjid.startDate)}).`;
    }

    const parsedAmount = evaluatePositiveAmount(amountText);
    if (!parsedAmount.ok) {
      localErrors['amount'] = parsedAmount.error.message;
    }

    if (kind === 'transfer') {
      if (fundId === toFundId && accountId === toAccountId) {
        localErrors['toAccountId'] = t("Dana atau akun tujuan harus berbeda dengan sumber.", "Choose a different destination account or fund.");
      }
      if (!isMeaningfulReason(transferReason.trim())) {
        localErrors['transferReason'] = t("Alasan pemindahan dana wajib diisi.", "Enter a transfer reason.");
      }
    } else if (categoryId === '') {
      localErrors['categoryId'] = t("Kategori wajib dipilih.", "Select a category.");
    }

    if (Object.keys(localErrors).length > 0 || !parsedAmount.ok) {
      setFieldErrors(localErrors);
      setGeneralErrors([]);
      setAlertMessage(t("Periksa kembali isian koreksi di bawah ini.", "Check the correction details."));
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
      await onSaved(t("Koreksi tersimpan. Catatan asal tetap terlihat dengan penanda Dikoreksi.", "Correction saved. The original remains visible."));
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
        setAlertMessage(t("Gagal memuat ulang data kas terbaru. Periksa sinyal lalu coba lagi.", "Unable to reload. Check your connection."));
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
          ? t("Data kas terbaru dimuat. Periksa isian Anda lalu klik Simpan koreksi.", "Ledger updated. Check and save again.")
          : targetStatus === 'corrected'
            ? t("Data kas terbaru dimuat, namun transaksi ini sudah dikoreksi oleh pengurus lain.", "This transaction was already corrected.")
            : t("Data kas terbaru dimuat, namun transaksi ini tidak ditemukan lagi.", "This transaction is unavailable."),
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
    <Modal title={t("Koreksi catatan kas", "Correct transaction")} onClose={onClose} initialFocusId={`${prefix}-reason`}>
      <p className="muted"> {t("Asal:", "Original:")} {ENTRY_KIND_LABEL[target.kind]} {formatDate(target.date)} ({formatRupiah(origAmount)}){' '}
        {entryCellsLabel(target, ledger.funds, ledger.accounts)}{t(". Catatan asal tidak dihapus; sistem membuat pembalik dan pengganti sekaligus.", ". Corrections reverse and replace the original.")} </p>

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
            > {t("Coba lagi", "Retry")} </button>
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
              {reloading ? t("Memuat ulang...", "Reloading...") : t("Muat ulang data terbaru", "Reload latest data")}
            </button>
          </div>
        ) : null}
      </FormAlert>

      <form className="form" noValidate onSubmit={handleFormSubmit}>
        <TextField
          id={`${prefix}-reason`}
          label={t("Alasan koreksi", "Reason for correction")}
          value={reason}
          onChange={(value) => {
            setReason(value);
            if (errorCode !== 'NETWORK_ERROR') resetNonNetworkIds();
          }}
          multiline
          required
          disabled={busy}
          placeholder={t("Contoh: Salah nominal kotak Jumat atau salah akun", "Example: Wrong amount or account")}
          hint={t("Wajib diisi. Disimpan sebagai catatan internal.", "Required. Kept private.")}
          error={fieldErrors['reason']}
        />

        <fieldset className="choice">
          <legend>{t("Jenis catatan pengganti", "Replacement type")}</legend>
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
                <span>{t("Masuk", "Income")}</span>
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
                <span>{t("Keluar", "Expenses")}</span>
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
                <span>{t("Pindah", "Transfer")}</span>
              </label>
            </div>
          </div>
        </fieldset>

        <div className="field-amount">
          <TextField
            id={`${prefix}-amount`}
            label={`Nominal pengganti (${unit()})`}
            value={amountText}
            onChange={(next) => {
              setAmountText(formatLiveAmountText(next));
              if (errorCode !== 'NETWORK_ERROR') resetNonNetworkIds();
            }}
            inputMode={foreign() ? 'decimal' : isExpression ? 'text' : 'numeric'}
            required
            disabled={busy}
            placeholder="0"
            error={fieldErrors['amount']}
          />
          {!foreign() && <div className="amount-toolbar">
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
          </div>}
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
            label={kind === 'transfer' ? t("Dana asal", "Source fund") : t("Dana", "Fund")}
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
            label={kind === 'transfer' ? t("Akun asal", "Source account") : t("Akun", "Account")}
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
                label={t("Dana tujuan", "Destination fund")}
                value={toFundId}
                options={fundOptions}
                onChange={setToFundId}
                disabled={busy}
                error={fieldErrors['toFundId']}
              />
              <SelectField
                id={`${prefix}-toAccountId`}
                label={t("Akun tujuan", "Destination account")}
                value={toAccountId}
                options={accountOptions}
                onChange={setToAccountId}
                disabled={busy}
                error={fieldErrors['toAccountId']}
              />
            </div>
            {sourceIsRestricted ? (
              <div className="restricted-box" role="note">
                <p className="restricted-box-title">{t("Peringatan Dana Terikat", "Restricted fund warning")}</p>
                <p className="muted"> {t("Dana asal (", "Source fund (")}{selectedSourceFund.name}{t(") ditandai sebagai Dana Terikat.", ") is restricted.")} </p>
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
                  <label htmlFor={`${prefix}-confirm-restricted`}> {t("Konfirmasi transfer dari Dana Terikat", "Confirm transfer from restricted fund")} </label>
                </div>
              </div>
            ) : null}
            <TextField
              id={`${prefix}-transferReason`}
              label={t("Alasan pemindahan dana", "Reason for transfer")}
              value={transferReason}
              onChange={setTransferReason}
              required
              disabled={busy}
              placeholder={t("Contoh: Setor tunai ke rekening bank", "Example: Cash deposit")}
              error={fieldErrors['transferReason']}
            />
          </>
        ) : (
          <SelectField
            id={`${prefix}-categoryId`}
            label={t("Kategori", "Category")}
            value={categoryId}
            options={categoryOptions}
            onChange={setCategoryId}
            disabled={busy}
            error={fieldErrors['categoryId']}
          />
        )}

        <TextField
          id={`${prefix}-date`}
          label={t("Tanggal transaksi", "Transaction date")}
          type="date"
          value={date}
          onChange={setDate}
          required
          disabled={busy}
          error={fieldErrors['date']}
        />

        <TextField
          id={`${prefix}-publicNote`}
          label={t("Keterangan publik (opsional)", "Public description (optional)")}
          value={publicNote}
          onChange={setPublicNote}
          disabled={busy}
          error={fieldErrors['publicNote']}
        />

        {kind === 'income' ? (
          <TextField
            id={`${prefix}-donorName`}
            label={t("Nama donatur (opsional)", "Donor name (optional)")}
            value={donorName}
            onChange={setDonorName}
            disabled={busy}
            error={fieldErrors['donorName']}
          />
        ) : null}

        <TextField
          id={`${prefix}-privateNote`}
          label={t("Catatan internal (tidak tampil di laporan publik)", "Internal notes (excluded from public reports)")}
          value={privateNote}
          onChange={setPrivateNote}
          multiline
          disabled={busy}
          error={fieldErrors['privateNote']}
        />

        <div className="actions">
          <button type="button" className="button-secondary" disabled={busy} onClick={onClose}> {t("Batal", "Cancel")} </button>
          <button type="submit" className="button-primary" disabled={busy}>
            {busy ? t("Menyimpan...", "Saving...") : t("Simpan koreksi", "Save correction")}
          </button>
        </div>
      </form>

      {confirmRestrictedDialog ? (
        <ConfirmDialog
          title={t("Konfirmasi Transfer Dana Terikat", "Confirm restricted transfer")}
          confirmLabel={t("Ya, lanjutkan transfer", "Yes, transfer")}
          onCancel={() => {
            setConfirmRestrictedDialog(false);
          }}
          onConfirm={() => {
            setConfirmRestrictedDialog(false);
            setConfirmRestricted(true);
            void executeSubmit(true);
          }}
        >
          <p> {t("Dana asal", "Source fund")} <strong>{selectedSourceFund?.name ?? t("Dana Terikat", "Restricted fund")}</strong> {t("ditandai sebagai Dana Terikat. Pastikan pemindahan ini sesuai peruntukannya.", "is restricted. Verify permitted use.")} </p>
        </ConfirmDialog>
      ) : null}
    </Modal>
  );
}
