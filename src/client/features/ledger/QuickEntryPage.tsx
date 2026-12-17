import { useId, useMemo, useRef, useState, type SubmitEvent } from 'react';
import { formatRupiahInput } from '../../../domain/calculator';
import { isLocalDate, isMeaningfulReason } from '../../../domain/primitives';
import { apiClient, type CreateEntryRequest, type LedgerResponseDto } from '../../api/client';
import { ConfirmDialog } from '../../ui/ConfirmDialog';
import { StatusBanner } from '../../ui/StatusBanner';
import { FormAlert, SelectField, TextField } from '../../ui/fields';
import { formatDate, formatRupiah, todayIn } from '../../ui/format';
import {
  ArrowDownLeftIcon,
  ArrowLeftRightIcon,
  ArrowUpRightIcon,
  FlagIcon,
} from '../../ui/icons';
import { suggestFromHistory, type HistorySuggestion } from './history-suggest';
import {
  activeAccountOptions,
  activeCategoryOptions,
  activeFundOptions,
  activeOrFallbackId,
  appendThousandZeros,
  buildAlertItems,
  createCommandIds,
  evaluatePositiveAmount,
  firstActiveId,
  formatLiveAmountText,
  hasArithmeticOperator,
  mapApiFieldErrors,
  masterDisplayName,
  parseSignedOpeningAmount,
  type CommandIds,
} from './ledger-helpers';

export type QuickEntryKind = 'income' | 'expense' | 'transfer' | 'opening';
type SubmitMode = 'save' | 'continue';

interface QuickEntryPageProps {
  ledger: LedgerResponseDto;
  kind: QuickEntryKind;
  onKindChange: (kind: QuickEntryKind) => void;
  onReloadLedger: () => Promise<LedgerResponseDto | null>;
  onSavedAndExit: (message: string) => Promise<void> | void;
  onSavedContinue: () => Promise<void> | void;
}

const CALC_TOKENS: readonly { token: string; label: string; ariaLabel: string }[] = [
  { token: ' + ', label: '+', ariaLabel: 'Tambah' },
  { token: ' - ', label: '-', ariaLabel: 'Kurang' },
  { token: ' \u00D7 ', label: '\u00D7', ariaLabel: 'Kali' },
  { token: ' / ', label: '/', ariaLabel: 'Bagi' },
  { token: '(', label: '(', ariaLabel: 'Kurung buka' },
  { token: ')', label: ')', ariaLabel: 'Kurung tutup' },
];

export function QuickEntryPage({
  ledger,
  kind,
  onKindChange,
  onReloadLedger,
  onSavedAndExit,
  onSavedContinue,
}: QuickEntryPageProps) {
  const prefix = useId();
  const [date, setDate] = useState(() => todayIn(ledger.masjid.timeZone));
  const [amountText, setAmountText] = useState('');
  const [calculatorOpen, setCalculatorOpen] = useState(false);
  const [negativeOpening, setNegativeOpening] = useState(false);

  const [fundId, setFundId] = useState(() => firstActiveId(ledger.funds));
  const [accountId, setAccountId] = useState(() => firstActiveId(ledger.accounts));
  const [toFundId, setToFundId] = useState(() => firstActiveId(ledger.funds));
  const [toAccountId, setToAccountId] = useState(() =>
    firstActiveId(ledger.accounts, firstActiveId(ledger.accounts)),
  );
  const [categoryId, setCategoryId] = useState(() =>
    firstActiveId(ledger.categories.filter((c) => c.kind === 'income')),
  );

  const [publicNote, setPublicNote] = useState('');
  const [appliedSuggestionNote, setAppliedSuggestionNote] = useState<string | null>(null);
  const [privateNote, setPrivateNote] = useState('');
  const [donorName, setDonorName] = useState('');
  const [reason, setReason] = useState('');
  const [confirmRestricted, setConfirmRestricted] = useState(false);

  const [confirmDialog, setConfirmDialog] = useState<
    { type: 'restricted'; mode: SubmitMode } | { type: 'negative-opening'; mode: SubmitMode; amount: number } | null
  >(null);

  const [busyMode, setBusyMode] = useState<SubmitMode | null>(null);
  const [reloading, setReloading] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [alertMessage, setAlertMessage] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [generalErrors, setGeneralErrors] = useState<string[]>([]);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [lastMode, setLastMode] = useState<SubmitMode>('save');

  const busyRef = useRef(false);
  const pendingIdsRef = useRef<CommandIds | null>(null);

  const effectiveFundId = activeOrFallbackId(ledger.funds, fundId);
  const effectiveAccountId = activeOrFallbackId(ledger.accounts, accountId);
  const effectiveToFundId = activeOrFallbackId(ledger.funds, toFundId);
  const effectiveToAccountId = activeOrFallbackId(
    ledger.accounts,
    toAccountId,
    effectiveAccountId,
  );
  const effectiveCategoryId =
    kind === 'income' || kind === 'expense'
      ? activeOrFallbackId(
          ledger.categories.filter((c) => c.kind === kind),
          categoryId,
        )
      : '';

  const fundOptions = useMemo(() => activeFundOptions(ledger.funds), [ledger.funds]);
  const accountOptions = useMemo(() => activeAccountOptions(ledger.accounts), [ledger.accounts]);
  const categoryOptions = useMemo(
    () =>
      kind === 'income' || kind === 'expense'
        ? activeCategoryOptions(ledger.categories, kind)
        : [],
    [ledger.categories, kind],
  );

  const hasAnyOpening = useMemo(
    () =>
      ledger.entries.some((entry) => entry.kind === 'opening') ||
      ledger.summary.openingBalance !== 0 ||
      ledger.summary.openingMovements !== 0,
    [ledger.entries, ledger.summary.openingBalance, ledger.summary.openingMovements],
  );

  const openingExistsForCell = useMemo(
    () =>
      kind === 'opening' &&
      ledger.entries.some((entry) => {
        const firstPosting = entry.postings[0];
        return (
          entry.kind === 'opening' &&
          firstPosting?.fundId === effectiveFundId &&
          firstPosting.accountId === effectiveAccountId
        );
      }),
    [kind, ledger.entries, effectiveFundId, effectiveAccountId],
  );

  const selectedFund = ledger.funds.find((f) => f.id === effectiveFundId);
  const sourceIsRestricted = kind === 'transfer' && selectedFund?.isRestricted === true;

  const isExpression = hasArithmeticOperator(amountText);
  const amountEvaluation = useMemo(() => {
    if (amountText.trim() === '') return null;
    if (kind === 'opening') {
      return parseSignedOpeningAmount(amountText, negativeOpening);
    }
    return isExpression || calculatorOpen ? evaluatePositiveAmount(amountText) : null;
  }, [amountText, kind, negativeOpening, isExpression, calculatorOpen]);

  const suggestions = useMemo(() => {
    if (kind !== 'income' && kind !== 'expense') return [];
    if (appliedSuggestionNote !== null && publicNote === appliedSuggestionNote) return [];
    return suggestFromHistory(publicNote, ledger.entries, kind);
  }, [kind, appliedSuggestionNote, publicNote, ledger.entries]);

  function clearErrorAfterEdit() {
    if (errorCode !== null && errorCode !== 'NETWORK_ERROR') {
      pendingIdsRef.current = null;
      setErrorCode(null);
      setAlertMessage(null);
    }
  }

  function switchKind(nextKind: QuickEntryKind) {
    if (busyRef.current) return;
    if (nextKind !== kind) {
      pendingIdsRef.current = null;
      setErrorCode(null);
      setAlertMessage(null);
    } else {
      clearErrorAfterEdit();
    }
    onKindChange(nextKind);
    setConfirmRestricted(false);
    setNegativeOpening(false);
    setAppliedSuggestionNote(null);
    setStatusMessage(null);
    setFieldErrors({});
    setGeneralErrors([]);
  }

  function applySuggestion(item: HistorySuggestion) {
    setPublicNote(item.publicNote);
    setAppliedSuggestionNote(item.publicNote);
    if (
      (kind === 'income' || kind === 'expense') &&
      ledger.categories.some((c) => c.id === item.categoryId && !c.archived && c.kind === kind)
    ) {
      setCategoryId(item.categoryId);
    }
    if (ledger.funds.some((f) => f.id === item.fundId && !f.archived)) {
      setFundId(item.fundId);
    }
    if (ledger.accounts.some((a) => a.id === item.accountId && !a.archived)) {
      setAccountId(item.accountId);
    }
    clearErrorAfterEdit();
  }

  function appendCalcToken(token: string) {
    setAmountText((prev) => `${prev}${token}`);
    clearErrorAfterEdit();
  }

  function applyCalculatorResult() {
    const res = evaluatePositiveAmount(amountText);
    if (!res.ok) {
      setFieldErrors((prev) => ({ ...prev, amount: res.error.message }));
      return;
    }
    setAmountText(formatRupiahInput(String(res.value)));
    setFieldErrors((prev) => {
      const next = { ...prev };
      delete next['amount'];
      return next;
    });
  }

  async function executeSubmit(
    mode: SubmitMode,
    options?: { forceConfirmRestricted?: boolean; forceNegativeOpening?: boolean },
  ) {
    if (busyRef.current) return;
    setLastMode(mode);

    const localErrors: Record<string, string> = {};
    const trimmedDate = date.trim();

    if (effectiveFundId === '') {
      localErrors['fundId'] = 'Dana wajib dipilih.';
    }
    if (effectiveAccountId === '') {
      localErrors['accountId'] = 'Akun wajib dipilih.';
    }

    if (kind === 'opening') {
      const parsedOpening = parseSignedOpeningAmount(amountText, negativeOpening);
      if (!parsedOpening.ok) {
        localErrors['amount'] = parsedOpening.error.message;
      }

      if (Object.keys(localErrors).length > 0 || !parsedOpening.ok) {
        setFieldErrors(localErrors);
        setGeneralErrors([]);
        setAlertMessage('Periksa kembali isian saldo awal di bawah ini.');
        setErrorCode('VALIDATION_ERROR');
        return;
      }

      if (parsedOpening.value < 0 && options?.forceNegativeOpening !== true) {
        setConfirmDialog({ type: 'negative-opening', mode, amount: parsedOpening.value });
        return;
      }

      await sendRequest(mode, {
        kind: 'opening',
        ids: pendingIdsRef.current ?? createCommandIds(),
        buildPayload: (ids) => ({
          kind: 'opening',
          id: ids.id,
          commandId: ids.commandId,
          createdAt: ids.createdAt,
          expectedRevision: ledger.revision,
          fundId: effectiveFundId,
          accountId: effectiveAccountId,
          amount: parsedOpening.value,
          date: ledger.masjid.startDate,
        }),
      });
      return;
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
      if (effectiveToFundId === '') {
        localErrors['toFundId'] = 'Dana tujuan wajib dipilih.';
      }
      if (effectiveToAccountId === '') {
        localErrors['toAccountId'] = 'Akun tujuan wajib dipilih.';
      }
      if (effectiveFundId === effectiveToFundId && effectiveAccountId === effectiveToAccountId) {
        localErrors['toAccountId'] = 'Dana atau akun tujuan harus berbeda dengan sumber.';
      }
      if (!isMeaningfulReason(reason.trim())) {
        localErrors['reason'] = 'Alasan pemindahan dana wajib diisi.';
      }
    } else if (effectiveCategoryId === '') {
      localErrors['categoryId'] = 'Kategori wajib dipilih.';
    }

    if (Object.keys(localErrors).length > 0 || !parsedAmount.ok) {
      setFieldErrors(localErrors);
      setGeneralErrors([]);
      setAlertMessage('Periksa kembali isian transaksi di bawah ini.');
      setErrorCode('VALIDATION_ERROR');
      return;
    }

    const confirmedRestricted = options?.forceConfirmRestricted === true || confirmRestricted;
    if (kind === 'transfer' && sourceIsRestricted && !confirmedRestricted) {
      setConfirmDialog({ type: 'restricted', mode });
      return;
    }

    const amountValue = parsedAmount.value;
    const activeKind = kind;

    await sendRequest(mode, {
      kind: activeKind,
      ids: pendingIdsRef.current ?? createCommandIds(),
      buildPayload: (ids) =>
        activeKind === 'transfer'
          ? {
              kind: 'transfer',
              id: ids.id,
              commandId: ids.commandId,
              createdAt: ids.createdAt,
              expectedRevision: ledger.revision,
              date: trimmedDate,
              reason: reason.trim(),
              publicNote: publicNote.trim(),
              privateNote: privateNote.trim(),
              ...(confirmedRestricted ? { confirmRestrictedTransfer: true } : {}),
              postings: [
                { fundId: effectiveFundId, accountId: effectiveAccountId, amount: -amountValue },
                {
                  fundId: effectiveToFundId,
                  accountId: effectiveToAccountId,
                  amount: amountValue,
                },
              ],
            }
          : {
              kind: activeKind,
              id: ids.id,
              commandId: ids.commandId,
              createdAt: ids.createdAt,
              expectedRevision: ledger.revision,
              date: trimmedDate,
              categoryId: effectiveCategoryId,
              publicNote: publicNote.trim(),
              privateNote: privateNote.trim(),
              donorName: activeKind === 'income' ? donorName.trim() : '',
              postings: [
                {
                  fundId: effectiveFundId,
                  accountId: effectiveAccountId,
                  amount: activeKind === 'expense' ? -amountValue : amountValue,
                },
              ],
            },
    });
  }

  async function sendRequest(
    mode: SubmitMode,
    spec: {
      kind: QuickEntryKind;
      ids: CommandIds;
      buildPayload: (ids: CommandIds) => CreateEntryRequest;
    },
  ) {
    pendingIdsRef.current = spec.ids;
    busyRef.current = true;
    setBusyMode(mode);
    setAlertMessage(null);
    setFieldErrors({});
    setGeneralErrors([]);
    setErrorCode(null);
    setStatusMessage(null);

    try {
      const result = await apiClient.createEntry(ledger.masjid.id, spec.buildPayload(spec.ids));
      if (!result.ok) {
        if (result.error.code === 'RESTRICTED_FUND_CONFIRM_REQUIRED') {
          setConfirmDialog({ type: 'restricted', mode });
          setAlertMessage(result.error.message);
          return;
        }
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

      if (mode === 'continue') {
        setAmountText('');
        setPublicNote('');
        setPrivateNote('');
        setDonorName('');
        setReason('');
        setNegativeOpening(false);
        setConfirmRestricted(false);
        setAppliedSuggestionNote(null);
        setStatusMessage('Tersimpan. Lanjut catat berikutnya.');
        await onSavedContinue();
        return;
      }

      await onSavedAndExit('Catatan kas tersimpan.');
    } finally {
      busyRef.current = false;
      setBusyMode(null);
    }
  }

  async function handleReload() {
    if (reloading || busyRef.current) return;
    setReloading(true);
    try {
      const fresh = await onReloadLedger();
      if (fresh === null) {
        setAlertMessage('Gagal memuat ulang data kas terbaru. Periksa sinyal lalu coba lagi.');
        return;
      }
      pendingIdsRef.current = null;
      setErrorCode(null);
      setAlertMessage(null);
      setFieldErrors({});
      setGeneralErrors([]);
      setStatusMessage('Data kas terbaru dimuat. Periksa isian Anda lalu klik Simpan lagi.');
    } finally {
      setReloading(false);
    }
  }

  function handleFormSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    void executeSubmit('save');
  }

  const busy = busyMode !== null;
  const summaryItems = buildAlertItems(prefix, fieldErrors, generalErrors);

  return (
    <section className="panel entry-page" aria-labelledby={`${prefix}-heading`}>
      <div className="entry-page-head">
        <div>
          <h2 id={`${prefix}-heading`}>Catat Kas</h2>
          <p className="muted">{ledger.masjid.name}</p>
        </div>
        <button
          type="button"
          className={
            kind === 'opening'
              ? 'button-compact opening-mode-btn opening-mode-btn-active'
              : 'button-compact opening-mode-btn'
          }
          aria-pressed={kind === 'opening'}
          disabled={busy}
          onClick={() => {
            switchKind(kind === 'opening' ? 'income' : 'opening');
          }}
        >
          <FlagIcon />
          <span>Saldo Awal</span>
        </button>
      </div>

      {!hasAnyOpening && kind !== 'opening' ? (
        <div className="opening-hint-strip">
          <span>Belum mencatat saldo awal masjid?</span>
          <button
            type="button"
            className="link-button"
            disabled={busy}
            onClick={() => {
              switchKind('opening');
            }}
          >
            Catat Saldo Awal
          </button>
        </div>
      ) : null}

      <StatusBanner message={statusMessage} />

      <FormAlert message={alertMessage} items={summaryItems}>
        {errorCode === 'NETWORK_ERROR' ? (
          <div className="actions">
            <button
              type="button"
              className="button-secondary button-compact"
              disabled={busy}
              onClick={() => {
                void executeSubmit(lastMode);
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
          <legend>Jenis transaksi</legend>
          <div className="choice-track">
            <div className="choice-item choice-income">
              <input
                id={`${prefix}-kind-income`}
                type="radio"
                name={`${prefix}-kind`}
                value="income"
                checked={kind === 'income'}
                disabled={busy}
                onChange={() => {
                  switchKind('income');
                }}
              />
              <label htmlFor={`${prefix}-kind-income`}>
                <ArrowDownLeftIcon />
                <span>Masuk</span>
              </label>
            </div>
            <div className="choice-item choice-expense">
              <input
                id={`${prefix}-kind-expense`}
                type="radio"
                name={`${prefix}-kind`}
                value="expense"
                checked={kind === 'expense'}
                disabled={busy}
                onChange={() => {
                  switchKind('expense');
                }}
              />
              <label htmlFor={`${prefix}-kind-expense`}>
                <ArrowUpRightIcon />
                <span>Keluar</span>
              </label>
            </div>
            <div className="choice-item choice-transfer">
              <input
                id={`${prefix}-kind-transfer`}
                type="radio"
                name={`${prefix}-kind`}
                value="transfer"
                checked={kind === 'transfer'}
                disabled={busy}
                onChange={() => {
                  switchKind('transfer');
                }}
              />
              <label htmlFor={`${prefix}-kind-transfer`}>
                <ArrowLeftRightIcon />
                <span>Pindah</span>
              </label>
            </div>
          </div>
        </fieldset>

        {kind === 'opening' ? (
          <div className="banner banner-info">
            Saldo awal dicatat pada tanggal mulai pembukuan ({formatDate(ledger.masjid.startDate)})
            untuk satu kombinasi Dana & Akun.
          </div>
        ) : null}

        <div className="field-amount">
          <TextField
            id={`${prefix}-amount`}
            label={kind === 'opening' ? 'Nominal saldo awal (Rp)' : 'Nominal (Rp)'}
            value={amountText}
            onChange={(next) => {
              setAmountText(formatLiveAmountText(next));
              clearErrorAfterEdit();
            }}
            inputMode={calculatorOpen || isExpression ? 'text' : 'numeric'}
            placeholder="0"
            required
            disabled={busy}
            hint={
              calculatorOpen
                ? 'Contoh hitung: 50000*8 + 20000*15 (tanpa tanda titik desimal).'
                : 'Ketik angka rupiah atau buka kalkulator untuk hitung cepat.'
            }
            error={fieldErrors['amount']}
          />

          <div className="amount-toolbar">
            <button
              type="button"
              className="button-secondary button-compact"
              disabled={busy}
              onClick={() => {
                setAmountText((prev) => appendThousandZeros(prev));
                clearErrorAfterEdit();
              }}
            >
              +000
            </button>
            <button
              type="button"
              className={
                calculatorOpen
                  ? 'button-compact calc-toggle-btn calc-toggle-btn-active'
                  : 'button-compact calc-toggle-btn'
              }
              aria-expanded={calculatorOpen}
              disabled={busy}
              onClick={() => {
                setCalculatorOpen((open) => !open);
              }}
            >
              Kalkulator
            </button>
          </div>

          {calculatorOpen ? (
            <div className="calc-pad" role="group" aria-label="Tombol kalkulator rupiah">
              {CALC_TOKENS.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  className="calc-key"
                  aria-label={item.ariaLabel}
                  disabled={busy}
                  onClick={() => {
                    appendCalcToken(item.token);
                  }}
                >
                  {item.label}
                </button>
              ))}
              {kind !== 'opening' ? (
                <button
                  type="button"
                  className="calc-key calc-key-apply"
                  aria-label="Terapkan hasil perhitungan"
                  disabled={busy || amountText.trim() === ''}
                  onClick={applyCalculatorResult}
                >
                  =
                </button>
              ) : null}
            </div>
          ) : null}

          {amountEvaluation !== null ? (
            <p
              aria-live="polite"
              className={
                amountEvaluation.ok
                  ? 'calc-preview calc-preview-valid'
                  : 'calc-preview calc-preview-hint'
              }
            >
              {amountEvaluation.ok
                ? `= ${formatRupiah(amountEvaluation.value)}`
                : amountEvaluation.error.message}
            </p>
          ) : null}
        </div>

        {kind === 'opening' ? (
          <div className="field-check">
            <input
              id={`${prefix}-opening-negative`}
              type="checkbox"
              checked={negativeOpening}
              disabled={busy}
              onChange={(event) => {
                setNegativeOpening(event.currentTarget.checked);
                clearErrorAfterEdit();
              }}
            />
            <label htmlFor={`${prefix}-opening-negative`}>Saldo awal di bawah nol (minus)</label>
          </div>
        ) : null}

        {kind === 'income' || kind === 'expense' ? (
          <div className="field">
            <TextField
              id={`${prefix}-publicNote`}
              label="Keterangan publik (opsional)"
              value={publicNote}
              onChange={(value) => {
                setPublicNote(value);
                if (value !== appliedSuggestionNote) {
                  setAppliedSuggestionNote(null);
                }
                clearErrorAfterEdit();
              }}
              placeholder={
                kind === 'income'
                  ? 'Contoh: Kotak Jumat Pekan 1'
                  : 'Contoh: Token listrik & air bulan ini'
              }
              disabled={busy}
              hint="Tampil di laporan jamaah. Ketik kata kunci untuk saran dari riwayat masjid."
              error={fieldErrors['publicNote']}
            />
            {suggestions.length > 0 ? (
              <div className="suggestion-list" role="region" aria-label="Saran dari riwayat kas">
                {suggestions.map((item) => {
                  const catName = masterDisplayName(ledger.categories, item.categoryId);
                  const fName = masterDisplayName(ledger.funds, item.fundId);
                  const aName = masterDisplayName(ledger.accounts, item.accountId);
                  return (
                    <button
                      key={`${item.publicNote}-${item.categoryId}`}
                      type="button"
                      className="suggestion-item"
                      disabled={busy}
                      onClick={() => {
                        applySuggestion(item);
                      }}
                    >
                      <span className="suggestion-note">{item.publicNote}</span>
                      <span className="suggestion-meta">
                        {[catName, fName, aName].filter((s) => s !== '').join(' · ')} ({item.count}x)
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="field-row">
          <SelectField
            id={`${prefix}-fundId`}
            label={kind === 'transfer' ? 'Dana asal' : 'Dana'}
            value={effectiveFundId}
            options={fundOptions}
            onChange={(value) => {
              setFundId(value);
              setConfirmRestricted(false);
              clearErrorAfterEdit();
            }}
            disabled={busy}
            error={fieldErrors['fundId']}
          />
          <SelectField
            id={`${prefix}-accountId`}
            label={kind === 'transfer' ? 'Akun asal' : 'Akun'}
            value={effectiveAccountId}
            options={accountOptions}
            onChange={(value) => {
              setAccountId(value);
              clearErrorAfterEdit();
            }}
            disabled={busy}
            error={fieldErrors['accountId']}
          />
        </div>

        {openingExistsForCell ? (
          <p className="banner banner-warning">
            Kombinasi Dana & Akun ini sudah memiliki saldo awal. Gunakan tombol Sesuaikan di
            Ringkasan jika ingin mengubahnya.
          </p>
        ) : null}

        {kind === 'transfer' ? (
          <>
            <div className="field-row">
              <SelectField
                id={`${prefix}-toFundId`}
                label="Dana tujuan"
                value={effectiveToFundId}
                options={fundOptions}
                onChange={(value) => {
                  setToFundId(value);
                  clearErrorAfterEdit();
                }}
                disabled={busy}
                error={fieldErrors['toFundId']}
              />
              <SelectField
                id={`${prefix}-toAccountId`}
                label="Akun tujuan"
                value={effectiveToAccountId}
                options={accountOptions}
                onChange={(value) => {
                  setToAccountId(value);
                  clearErrorAfterEdit();
                }}
                disabled={busy}
                error={fieldErrors['toAccountId']}
              />
            </div>

            {sourceIsRestricted ? (
              <div className="restricted-box" role="note">
                <p className="restricted-box-title">Peringatan Dana Terikat</p>
                <p className="muted">
                  Dana asal ({selectedFund.name}) bertanda Dana Terikat. Pastikan pemindahan ini
                  sesuai amanah peruntukan dana.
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
                    Konfirmasi pemindahan dari Dana Terikat
                  </label>
                </div>
              </div>
            ) : null}

            <TextField
              id={`${prefix}-reason`}
              label="Alasan pemindahan dana"
              value={reason}
              onChange={(value) => {
                setReason(value);
                clearErrorAfterEdit();
              }}
              multiline
              required
              disabled={busy}
              placeholder="Contoh: Setor tunai kotak Jumat ke rekening bank"
              hint="Wajib diisi. Disimpan sebagai catatan internal."
              error={fieldErrors['reason']}
            />

            <TextField
              id={`${prefix}-publicNote`}
              label="Keterangan publik (opsional)"
              value={publicNote}
              onChange={(value) => {
                setPublicNote(value);
                clearErrorAfterEdit();
              }}
              disabled={busy}
              error={fieldErrors['publicNote']}
            />
          </>
        ) : null}

        {kind === 'income' || kind === 'expense' ? (
          <SelectField
            id={`${prefix}-categoryId`}
            label="Kategori"
            value={effectiveCategoryId}
            options={categoryOptions}
            onChange={(value) => {
              setCategoryId(value);
              clearErrorAfterEdit();
            }}
            disabled={busy}
            error={fieldErrors['categoryId']}
          />
        ) : null}

        {kind !== 'opening' ? (
          <>
            <TextField
              id={`${prefix}-date`}
              label="Tanggal transaksi"
              type="date"
              value={date}
              onChange={(value) => {
                setDate(value);
                clearErrorAfterEdit();
              }}
              required
              disabled={busy}
              error={fieldErrors['date']}
            />

            {kind === 'income' ? (
              <TextField
                id={`${prefix}-donorName`}
                label="Nama donatur (opsional)"
                value={donorName}
                onChange={(value) => {
                  setDonorName(value);
                  clearErrorAfterEdit();
                }}
                placeholder="Untuk keperluan kuitansi donasi"
                disabled={busy}
                error={fieldErrors['donorName']}
              />
            ) : null}

            <TextField
              id={`${prefix}-privateNote`}
              label="Catatan internal (tidak tampil di laporan publik)"
              value={privateNote}
              onChange={(value) => {
                setPrivateNote(value);
                clearErrorAfterEdit();
              }}
              multiline
              disabled={busy}
              error={fieldErrors['privateNote']}
            />
          </>
        ) : null}

        <div className="bottom-dock">
          <div className="quick-submit-actions">
            <button type="submit" className="button-primary" disabled={busy}>
              {busyMode === 'save' ? 'Menyimpan...' : 'Simpan'}
            </button>
            <button
              type="button"
              className="button-secondary"
              disabled={busy}
              onClick={() => {
                void executeSubmit('continue');
              }}
            >
              {busyMode === 'continue' ? 'Menyimpan...' : 'Simpan & catat lagi'}
            </button>
          </div>
        </div>
      </form>

      {confirmDialog?.type === 'restricted' ? (
        <ConfirmDialog
          title="Konfirmasi Transfer Dana Terikat"
          confirmLabel="Ya, lanjutkan transfer"
          onCancel={() => {
            setConfirmDialog(null);
          }}
          onConfirm={() => {
            const pendingMode = confirmDialog.mode;
            setConfirmDialog(null);
            setConfirmRestricted(true);
            void executeSubmit(pendingMode, { forceConfirmRestricted: true });
          }}
        >
          <p>
            Dana asal <strong>{selectedFund?.name ?? 'Dana Terikat'}</strong> ditandai sebagai Dana
            Terikat. Lanjutkan pemindahan dana ini?
          </p>
        </ConfirmDialog>
      ) : null}

      {confirmDialog?.type === 'negative-opening' ? (
        <ConfirmDialog
          title="Saldo awal di bawah nol?"
          confirmLabel="Ya, simpan"
          onCancel={() => {
            setConfirmDialog(null);
          }}
          onConfirm={() => {
            const pendingMode = confirmDialog.mode;
            setConfirmDialog(null);
            void executeSubmit(pendingMode, { forceNegativeOpening: true });
          }}
        >
          <p>
            Saldo awal untuk {masterDisplayName(ledger.funds, effectiveFundId)} /{' '}
            {masterDisplayName(ledger.accounts, effectiveAccountId)} akan tercatat{' '}
            <strong>{formatRupiah(confirmDialog.amount)}</strong>.
          </p>
        </ConfirmDialog>
      ) : null}
    </section>
  );
}
