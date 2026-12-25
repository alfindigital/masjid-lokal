import { t } from '../../ui/i18n';
import { unit, foreign } from '../../ui/book-money';
import { useId, useMemo, useRef, useState, type SubmitEvent } from 'react';
import { MAX_RUPIAH } from '../../../domain/limits';
import { isMeaningfulReason } from '../../../domain/primitives';
import type { EntryDto } from '../../../shared/contracts';
import { apiClient, type LedgerResponseDto } from '../../api/client';
import { ConfirmDialog } from '../../ui/ConfirmDialog';
import { Modal } from '../../ui/Modal';
import { StatusBanner } from '../../ui/StatusBanner';
import { FormAlert, TextField } from '../../ui/fields';
import { formatRupiah, formatSignedRupiah } from '../../ui/format';
import {
  appendThousandZeros,
  buildAlertItems,
  createCommandIds,
  entryCellsLabel,
  evaluatePositiveAmount,
  fetchAllEntriesByKind,
  formatLiveAmountText,
  hasArithmeticOperator,
  mapApiFieldErrors,
  mergeUniqueEntries,
  openingCurrentTotal,
  type CommandIds,
} from './ledger-helpers';

type DeltaSign = 'plus' | 'minus';

interface OpeningAdjustmentDialogProps {
  ledger: LedgerResponseDto;
  opening: EntryDto;
  allEntries?: readonly EntryDto[];
  onReloadLedger: () => Promise<LedgerResponseDto | null>;
  onSaved: (message: string) => Promise<void> | void;
  onClose: () => void;
}

export function OpeningAdjustmentDialog({
  ledger,
  opening,
  allEntries,
  onReloadLedger,
  onSaved,
  onClose,
}: OpeningAdjustmentDialogProps) {
  const prefix = useId();
  const [sign, setSign] = useState<DeltaSign>('plus');
  const [deltaText, setDeltaText] = useState('');
  const [reason, setReason] = useState('');
  const [confirmNegative, setConfirmNegative] = useState(false);
  const [reloadedEntries, setReloadedEntries] = useState<EntryDto[] | null>(null);

  const [busy, setBusy] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [reloadNotice, setReloadNotice] = useState<string | null>(null);
  const [alertMessage, setAlertMessage] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [generalErrors, setGeneralErrors] = useState<string[]>([]);
  const [errorCode, setErrorCode] = useState<string | null>(null);

  const busyRef = useRef(false);
  const pendingIdsRef = useRef<CommandIds | null>(null);

  const entriesForOpening = useMemo(
    () => mergeUniqueEntries(allEntries ?? ledger.entries, reloadedEntries ?? []),
    [allEntries, ledger.entries, reloadedEntries],
  );
  const recordedTotal = openingCurrentTotal(opening, entriesForOpening);
  const cellLabel = entryCellsLabel(opening, ledger.funds, ledger.accounts);

  const parsedDelta = deltaText.trim() !== '' ? evaluatePositiveAmount(deltaText) : null;
  const signedDelta =
    parsedDelta?.ok === true
      ? sign === 'plus'
        ? parsedDelta.value
        : -parsedDelta.value
      : null;
  const projectedTotal = signedDelta !== null ? recordedTotal + signedDelta : null;
  const isExpression = hasArithmeticOperator(deltaText);

  async function executeSubmit(allowNegativeTotal: boolean) {
    if (busyRef.current) return;

    const localErrors: Record<string, string> = {};
    const deltaEval = evaluatePositiveAmount(deltaText);
    if (!deltaEval.ok) {
      localErrors['amount'] = deltaEval.error.message;
    }

    const trimmedReason = reason.trim();
    if (!isMeaningfulReason(trimmedReason)) {
      localErrors['reason'] = t("Alasan penyesuaian saldo awal wajib diisi.", "Provide an adjustment reason.");
    }

    if (Object.keys(localErrors).length > 0 || !deltaEval.ok) {
      setFieldErrors(localErrors);
      setGeneralErrors([]);
      setAlertMessage(t("Periksa kembali isian penyesuaian saldo awal.", "Check the opening balance."));
      setErrorCode('VALIDATION_ERROR');
      return;
    }

    const nextDelta = sign === 'plus' ? deltaEval.value : -deltaEval.value;
    const correctOpeningAmount = recordedTotal + nextDelta;

    if (!Number.isSafeInteger(correctOpeningAmount) || Math.abs(correctOpeningAmount) > MAX_RUPIAH) {
      setFieldErrors({ amount: t("Hasil saldo awal melebihi batas nominal.", "Balance exceeds the limit.") });
      setGeneralErrors([]);
      setAlertMessage(t("Nominal saldo awal di luar batas aman.", "Opening amount out of range."));
      setErrorCode('LIMIT_EXCEEDED');
      return;
    }

    if (correctOpeningAmount < 0 && !allowNegativeTotal) {
      setConfirmNegative(true);
      return;
    }

    const ids = pendingIdsRef.current ?? createCommandIds();
    pendingIdsRef.current = ids;

    busyRef.current = true;
    setBusy(true);
    setAlertMessage(null);
    setFieldErrors({});
    setGeneralErrors([]);
    setErrorCode(null);
    setReloadNotice(null);

    try {
      const result = await apiClient.adjustOpening(ledger.masjid.id, opening.id, {
        id: ids.id,
        commandId: ids.commandId,
        expectedRevision: ledger.revision,
        correctOpeningAmount,
        reason: trimmedReason,
        at: ids.createdAt,
      });

      if (!result.ok) {
        const mapped = mapApiFieldErrors(result.error);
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
      await onSaved(t("Penyesuaian saldo awal tersimpan. Saldo awal asli tetap tercatat.", "Adjustment saved. Original retained."));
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
      const deepAdjustments = fresh.hasMore
        ? await fetchAllEntriesByKind(fresh.masjid.id, 'adjustment')
        : [];
      setReloadedEntries(mergeUniqueEntries(fresh.entries, deepAdjustments));
      pendingIdsRef.current = null;
      setErrorCode(null);
      setAlertMessage(null);
      setFieldErrors({});
      setGeneralErrors([]);
      setReloadNotice(t("Data kas terbaru dimuat. Periksa selisih lalu simpan lagi.", "Check the difference and save again."));
    } finally {
      setReloading(false);
    }
  }

  function handleFormSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    void executeSubmit(false);
  }

  const summaryItems = buildAlertItems(prefix, fieldErrors, generalErrors);

  return (
    <Modal title={t("Sesuaikan saldo awal", "Adjust opening balance")} onClose={onClose} initialFocusId={`${prefix}-amount`}>
      <p className="muted"> {t("Saldo awal", "Opening balance")} <strong>{cellLabel}</strong> {t("tidak diedit langsung. Sistem mencatat penyesuaian terpisah pada tanggal mulai buku, bukan uang masuk atau keluar.", "remains unchanged. An adjustment is recorded.")} </p>

      <div className="opening-summary-box">
        <div className="opening-summary-row">
          <span className="muted">{t("Saldo awal tercatat saat ini", "Current opening balance")}</span>
          <strong className="tabular-nums">{formatRupiah(recordedTotal)}</strong>
        </div>
        {signedDelta !== null && projectedTotal !== null ? (
          <>
            <div className="opening-summary-row">
              <span className="muted">{t("Selisih penyesuaian", "Adjustment amount")}</span>
              <strong className="tabular-nums">{formatSignedRupiah(signedDelta)}</strong>
            </div>
            <div className="opening-summary-row">
              <span className="muted">{t("Saldo awal menjadi", "New opening balance")}</span>
              <strong className="tabular-nums">{formatRupiah(projectedTotal)}</strong>
            </div>
          </>
        ) : null}
      </div>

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
        <fieldset className="choice">
          <legend>{t("Arah penyesuaian", "Direction")}</legend>
          <div className="auth-tabs">
            <button
              type="button"
              className={sign === 'plus' ? 'auth-tab auth-tab-active' : 'auth-tab'}
              aria-pressed={sign === 'plus'}
              disabled={busy}
              onClick={() => {
                setSign('plus');
                if (errorCode !== 'NETWORK_ERROR') pendingIdsRef.current = null;
              }}
            > {t("+ Tambah", "+ Add")} </button>
            <button
              type="button"
              className={sign === 'minus' ? 'auth-tab auth-tab-active' : 'auth-tab'}
              aria-pressed={sign === 'minus'}
              disabled={busy}
              onClick={() => {
                setSign('minus');
                if (errorCode !== 'NETWORK_ERROR') pendingIdsRef.current = null;
              }}
            > {t("- Kurangi", "- Subtract")} </button>
          </div>
        </fieldset>

        <div className="field-amount">
          <TextField
            id={`${prefix}-amount`}
            label={`Nominal selisih (${unit()})`}
            value={deltaText}
            onChange={(next) => {
              setDeltaText(formatLiveAmountText(next));
              if (errorCode !== 'NETWORK_ERROR') pendingIdsRef.current = null;
            }}
            inputMode={foreign() ? 'decimal' : isExpression ? 'text' : 'numeric'}
            placeholder="0"
            required
            disabled={busy}
            hint={t("Masukkan selisih penambahan atau pengurangan.", "Enter the difference.")}
            error={fieldErrors['amount']}
          />
          {!foreign() && <div className="amount-toolbar">
            <button
              type="button"
              className="button-secondary button-compact"
              disabled={busy}
              onClick={() => {
                setDeltaText((prev) => appendThousandZeros(prev));
              }}
            >
              +000
            </button>
          </div>}
        </div>

        <TextField
          id={`${prefix}-reason`}
          label={t("Alasan penyesuaian", "Reason for adjustment")}
          value={reason}
          onChange={(next) => {
            setReason(next);
            if (errorCode !== 'NETWORK_ERROR') pendingIdsRef.current = null;
          }}
          multiline
          required
          disabled={busy}
          placeholder={t("Contoh: Selisih kas tunai setelah audit fisik awal bulan", "Example: Cash count difference")}
          hint={t("Wajib diisi. Disimpan sebagai catatan internal.", "Required. Kept private.")}
          error={fieldErrors['reason']}
        />

        <div className="actions">
          <button type="button" className="button-secondary" disabled={busy} onClick={onClose}> {t("Batal", "Cancel")} </button>
          <button type="submit" className="button-primary" disabled={busy}>
            {busy ? t("Menyimpan...", "Saving...") : t("Simpan penyesuaian", "Save adjustment")}
          </button>
        </div>
      </form>

      {confirmNegative && projectedTotal !== null ? (
        <ConfirmDialog
          title={t("Saldo awal di bawah nol?", "Negative opening balance?")}
          confirmLabel={t("Ya, tetap simpan", "Save anyway")}
          onCancel={() => {
            setConfirmNegative(false);
          }}
          onConfirm={() => {
            setConfirmNegative(false);
            void executeSubmit(true);
          }}
        >
          <p> {t("Setelah penyesuaian ini, saldo awal", "After adjustment the opening balance of")} {cellLabel} {t("menjadi", "will be")}{' '}
            <strong>{formatRupiah(projectedTotal)}</strong> {t("(di bawah nol).", "(negative).")} </p>
        </ConfirmDialog>
      ) : null}
    </Modal>
  );
}
