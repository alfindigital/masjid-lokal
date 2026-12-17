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
      localErrors['reason'] = 'Alasan penyesuaian saldo awal wajib diisi.';
    }

    if (Object.keys(localErrors).length > 0 || !deltaEval.ok) {
      setFieldErrors(localErrors);
      setGeneralErrors([]);
      setAlertMessage('Periksa kembali isian penyesuaian saldo awal.');
      setErrorCode('VALIDATION_ERROR');
      return;
    }

    const nextDelta = sign === 'plus' ? deltaEval.value : -deltaEval.value;
    const correctOpeningAmount = recordedTotal + nextDelta;

    if (!Number.isSafeInteger(correctOpeningAmount) || Math.abs(correctOpeningAmount) > MAX_RUPIAH) {
      setFieldErrors({ amount: 'Hasil saldo awal melebihi batas Rp1.000.000.000.000.' });
      setGeneralErrors([]);
      setAlertMessage('Nominal saldo awal di luar batas aman.');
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
      await onSaved('Penyesuaian saldo awal tersimpan. Saldo awal asli tetap tercatat.');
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
      const deepAdjustments = fresh.hasMore
        ? await fetchAllEntriesByKind(fresh.masjid.id, 'adjustment')
        : [];
      setReloadedEntries(mergeUniqueEntries(fresh.entries, deepAdjustments));
      pendingIdsRef.current = null;
      setErrorCode(null);
      setAlertMessage(null);
      setFieldErrors({});
      setGeneralErrors([]);
      setReloadNotice('Data kas terbaru dimuat. Periksa selisih lalu simpan lagi.');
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
    <Modal title="Sesuaikan saldo awal" onClose={onClose} initialFocusId={`${prefix}-amount`}>
      <p className="muted">
        Saldo awal <strong>{cellLabel}</strong> tidak diedit langsung. Sistem mencatat penyesuaian
        terpisah pada tanggal mulai buku, bukan uang masuk atau keluar.
      </p>

      <div className="opening-summary-box">
        <div className="opening-summary-row">
          <span className="muted">Saldo awal tercatat saat ini</span>
          <strong className="tabular-nums">{formatRupiah(recordedTotal)}</strong>
        </div>
        {signedDelta !== null && projectedTotal !== null ? (
          <>
            <div className="opening-summary-row">
              <span className="muted">Selisih penyesuaian</span>
              <strong className="tabular-nums">{formatSignedRupiah(signedDelta)}</strong>
            </div>
            <div className="opening-summary-row">
              <span className="muted">Saldo awal menjadi</span>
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
        <fieldset className="choice">
          <legend>Arah penyesuaian</legend>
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
            >
              + Tambah
            </button>
            <button
              type="button"
              className={sign === 'minus' ? 'auth-tab auth-tab-active' : 'auth-tab'}
              aria-pressed={sign === 'minus'}
              disabled={busy}
              onClick={() => {
                setSign('minus');
                if (errorCode !== 'NETWORK_ERROR') pendingIdsRef.current = null;
              }}
            >
              - Kurangi
            </button>
          </div>
        </fieldset>

        <div className="field-amount">
          <TextField
            id={`${prefix}-amount`}
            label="Nominal selisih (Rp)"
            value={deltaText}
            onChange={(next) => {
              setDeltaText(formatLiveAmountText(next));
              if (errorCode !== 'NETWORK_ERROR') pendingIdsRef.current = null;
            }}
            inputMode={isExpression ? 'text' : 'numeric'}
            placeholder="0"
            required
            disabled={busy}
            hint="Masukkan selisih penambahan atau pengurangan, contoh 200.000."
            error={fieldErrors['amount']}
          />
          <div className="amount-toolbar">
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
          </div>
        </div>

        <TextField
          id={`${prefix}-reason`}
          label="Alasan penyesuaian"
          value={reason}
          onChange={(next) => {
            setReason(next);
            if (errorCode !== 'NETWORK_ERROR') pendingIdsRef.current = null;
          }}
          multiline
          required
          disabled={busy}
          placeholder="Contoh: Selisih kas tunai setelah audit fisik awal bulan"
          hint="Wajib diisi. Disimpan sebagai catatan internal."
          error={fieldErrors['reason']}
        />

        <div className="actions">
          <button type="button" className="button-secondary" disabled={busy} onClick={onClose}>
            Batal
          </button>
          <button type="submit" className="button-primary" disabled={busy}>
            {busy ? 'Menyimpan...' : 'Simpan penyesuaian'}
          </button>
        </div>
      </form>

      {confirmNegative && projectedTotal !== null ? (
        <ConfirmDialog
          title="Saldo awal di bawah nol?"
          confirmLabel="Ya, tetap simpan"
          onCancel={() => {
            setConfirmNegative(false);
          }}
          onConfirm={() => {
            setConfirmNegative(false);
            void executeSubmit(true);
          }}
        >
          <p>
            Setelah penyesuaian ini, saldo awal {cellLabel} menjadi{' '}
            <strong>{formatRupiah(projectedTotal)}</strong> (di bawah nol).
          </p>
        </ConfirmDialog>
      ) : null}
    </Modal>
  );
}
