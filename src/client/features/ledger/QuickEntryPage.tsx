import { t } from '../../ui/i18n';
import { unit, foreign } from '../../ui/book-money';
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
  { token: ' + ', label: '+', ariaLabel: t("Tambah", "Add") },
  { token: ' - ', label: '-', ariaLabel: t("Kurang", "Subtract") },
  { token: ' \u00D7 ', label: '\u00D7', ariaLabel: t("Kali", "Multiply") },
  { token: ' / ', label: '/', ariaLabel: t("Bagi", "Divide") },
  { token: '(', label: '(', ariaLabel: t("Kurung buka", "Open parenthesis") },
  { token: ')', label: ')', ariaLabel: t("Kurung tutup", "Close parenthesis") },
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
      localErrors['fundId'] = t("Dana wajib dipilih.", "Select a fund.");
    }
    if (effectiveAccountId === '') {
      localErrors['accountId'] = t("Akun wajib dipilih.", "Select an account.");
    }

    if (kind === 'opening') {
      const parsedOpening = parseSignedOpeningAmount(amountText, negativeOpening);
      if (!parsedOpening.ok) {
        localErrors['amount'] = parsedOpening.error.message;
      }

      if (Object.keys(localErrors).length > 0 || !parsedOpening.ok) {
        setFieldErrors(localErrors);
        setGeneralErrors([]);
        setAlertMessage(t("Periksa kembali isian saldo awal di bawah ini.", "Check the opening balance."));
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
      localErrors['date'] = t("Tanggal transaksi harus valid (YYYY-MM-DD).", "Use a valid date (YYYY-MM-DD).");
    } else if (trimmedDate < ledger.masjid.startDate) {
      localErrors['date'] = `Tanggal tidak boleh sebelum mulai pembukuan (${formatDate(ledger.masjid.startDate)}).`;
    }

    const parsedAmount = evaluatePositiveAmount(amountText);
    if (!parsedAmount.ok) {
      localErrors['amount'] = parsedAmount.error.message;
    }

    if (kind === 'transfer') {
      if (effectiveToFundId === '') {
        localErrors['toFundId'] = t("Dana tujuan wajib dipilih.", "Select a destination fund.");
      }
      if (effectiveToAccountId === '') {
        localErrors['toAccountId'] = t("Akun tujuan wajib dipilih.", "Select a destination account.");
      }
      if (effectiveFundId === effectiveToFundId && effectiveAccountId === effectiveToAccountId) {
        localErrors['toAccountId'] = t("Dana atau akun tujuan harus berbeda dengan sumber.", "Choose a different destination account or fund.");
      }
      if (!isMeaningfulReason(reason.trim())) {
        localErrors['reason'] = t("Alasan pemindahan dana wajib diisi.", "Enter a transfer reason.");
      }
    } else if (effectiveCategoryId === '') {
      localErrors['categoryId'] = t("Kategori wajib dipilih.", "Select a category.");
    }

    if (Object.keys(localErrors).length > 0 || !parsedAmount.ok) {
      setFieldErrors(localErrors);
      setGeneralErrors([]);
      setAlertMessage(t("Periksa kembali isian transaksi di bawah ini.", "Check your transaction."));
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
        setStatusMessage(t("Tersimpan. Lanjut catat berikutnya.", "Saved. Enter another transaction."));
        await onSavedContinue();
        return;
      }

      await onSavedAndExit(t("Catatan kas tersimpan.", "Entry saved."));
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
        setAlertMessage(t("Gagal memuat ulang data kas terbaru. Periksa sinyal lalu coba lagi.", "Unable to reload. Check your connection."));
        return;
      }
      pendingIdsRef.current = null;
      setErrorCode(null);
      setAlertMessage(null);
      setFieldErrors({});
      setGeneralErrors([]);
      setStatusMessage(t("Data kas terbaru dimuat. Periksa isian Anda lalu klik Simpan lagi.", "Ledger updated. Check and save again."));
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
          <h2 id={`${prefix}-heading`}>{t("Catat Kas", "Record transaction")}</h2>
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
          <span>{t("Saldo Awal", "Opening balance")}</span>
        </button>
      </div>

      {!hasAnyOpening && kind !== 'opening' ? (
        <div className="opening-hint-strip">
          <span>{t("Belum mencatat saldo awal masjid?", "Ready to set an opening balance?")}</span>
          <button
            type="button"
            className="link-button"
            disabled={busy}
            onClick={() => {
              switchKind('opening');
            }}
          > {t("Catat Saldo Awal", "Record opening balance")} </button>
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
          <legend>{t("Jenis transaksi", "Transaction type")}</legend>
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
                <span>{t("Masuk", "Income")}</span>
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
                <span>{t("Keluar", "Expenses")}</span>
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
                <span>{t("Pindah", "Transfer")}</span>
              </label>
            </div>
          </div>
        </fieldset>

        {kind === 'opening' ? (
          <div className="banner banner-info"> {t("Saldo awal dicatat pada tanggal mulai pembukuan (", "Opening balance is recorded on the start date (")}{formatDate(ledger.masjid.startDate)}{t(") untuk satu kombinasi Dana & Akun.", ") for one fund and account.")} </div>
        ) : null}

        <div className="field-amount">
          <TextField
            id={`${prefix}-amount`}
            label={kind === 'opening' ? `${t("Nominal saldo awal","Opening amount")} (${unit()})` : `${t("Nominal","Amount")} (${unit()})`}
            value={amountText}
            onChange={(next) => {
              setAmountText(formatLiveAmountText(next));
              clearErrorAfterEdit();
            }}
            inputMode={foreign() ? 'decimal' : calculatorOpen || isExpression ? 'text' : 'numeric'}
            placeholder="0"
            required
            disabled={busy}
            hint={
              foreign() ? t("Contoh 12.50, tanpa pemisah ribuan.", "Example: 12.50 without grouping.") : calculatorOpen
                ? t("Contoh hitung: 50000*8 + 20000*15 (tanpa tanda titik desimal).", "Example: 50000*8 + 20000*15 without separators.")
                : t("Ketik angka rupiah atau buka kalkulator untuk hitung cepat.", "Enter rupiah or use the calculator.")
            }
            error={fieldErrors['amount']}
          />

          {!foreign() && <div className="amount-toolbar">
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
            > {t("Kalkulator", "Calculator")} </button>
          </div>}

          {calculatorOpen ? (
            <div className="calc-pad" role="group" aria-label={t("Tombol kalkulator rupiah", "Rupiah keypad")}>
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
                  aria-label={t("Terapkan hasil perhitungan", "Use result")}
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
            <label htmlFor={`${prefix}-opening-negative`}>{t("Saldo awal di bawah nol (minus)", "Negative opening balance")}</label>
          </div>
        ) : null}

        {kind === 'income' || kind === 'expense' ? (
          <div className="field">
            <TextField
              id={`${prefix}-publicNote`}
              label={t("Keterangan publik (opsional)", "Public description (optional)")}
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
                  ? t("Contoh: Kotak Jumat Pekan 1", "Example: Friday collection")
                  : t("Contoh: Token listrik & air bulan ini", "Example: Utility bills")
              }
              disabled={busy}
              hint={t("Tampil di laporan jamaah. Ketik kata kunci untuk saran dari riwayat masjid.", "Visible to the community. Type for suggestions.")}
              error={fieldErrors['publicNote']}
            />
            {suggestions.length > 0 ? (
              <div className="suggestion-list" role="region" aria-label={t("Saran dari riwayat kas", "Suggested entries")}>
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
            label={kind === 'transfer' ? t("Dana asal", "Source fund") : t("Dana", "Fund")}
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
            label={kind === 'transfer' ? t("Akun asal", "Source account") : t("Akun", "Account")}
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
          <p className="banner banner-warning"> {t("Kombinasi Dana & Akun ini sudah memiliki saldo awal. Gunakan tombol Sesuaikan di Ringkasan jika ingin mengubahnya.", "An opening balance already exists. Adjust it from the overview.")} </p>
        ) : null}

        {kind === 'transfer' ? (
          <>
            <div className="field-row">
              <SelectField
                id={`${prefix}-toFundId`}
                label={t("Dana tujuan", "Destination fund")}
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
                label={t("Akun tujuan", "Destination account")}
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
                <p className="restricted-box-title">{t("Peringatan Dana Terikat", "Restricted fund warning")}</p>
                <p className="muted"> {t("Dana asal (", "Source fund (")}{selectedFund.name}{t(") bertanda Dana Terikat. Pastikan pemindahan ini sesuai amanah peruntukan dana.", ") is restricted. Verify permitted use.")} </p>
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
                  <label htmlFor={`${prefix}-confirm-restricted`}> {t("Konfirmasi pemindahan dari Dana Terikat", "Confirm restricted fund transfer")} </label>
                </div>
              </div>
            ) : null}

            <TextField
              id={`${prefix}-reason`}
              label={t("Alasan pemindahan dana", "Reason for transfer")}
              value={reason}
              onChange={(value) => {
                setReason(value);
                clearErrorAfterEdit();
              }}
              multiline
              required
              disabled={busy}
              placeholder={t("Contoh: Setor tunai kotak Jumat ke rekening bank", "Example: Deposit Friday collection")}
              hint={t("Wajib diisi. Disimpan sebagai catatan internal.", "Required. Kept private.")}
              error={fieldErrors['reason']}
            />

            <TextField
              id={`${prefix}-publicNote`}
              label={t("Keterangan publik (opsional)", "Public description (optional)")}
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
            label={t("Kategori", "Category")}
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
              label={t("Tanggal transaksi", "Transaction date")}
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
                label={t("Nama donatur (opsional)", "Donor name (optional)")}
                value={donorName}
                onChange={(value) => {
                  setDonorName(value);
                  clearErrorAfterEdit();
                }}
                placeholder={t("Untuk keperluan kuitansi donasi", "For the donation receipt")}
                disabled={busy}
                error={fieldErrors['donorName']}
              />
            ) : null}

            <TextField
              id={`${prefix}-privateNote`}
              label={t("Catatan internal (tidak tampil di laporan publik)", "Internal notes (excluded from public reports)")}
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
              {busyMode === 'save' ? t("Menyimpan...", "Saving...") : t("Simpan", "Save")}
            </button>
            <button
              type="button"
              className="button-secondary"
              disabled={busy}
              onClick={() => {
                void executeSubmit('continue');
              }}
            >
              {busyMode === 'continue' ? t("Menyimpan...", "Saving...") : t("Simpan & catat lagi", "Save and add another")}
            </button>
          </div>
        </div>
      </form>

      {confirmDialog?.type === 'restricted' ? (
        <ConfirmDialog
          title={t("Konfirmasi Transfer Dana Terikat", "Confirm restricted transfer")}
          confirmLabel={t("Ya, lanjutkan transfer", "Yes, transfer")}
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
          <p> {t("Dana asal", "Source fund")} <strong>{selectedFund?.name ?? t("Dana Terikat", "Restricted fund")}</strong> {t("ditandai sebagai Dana Terikat. Lanjutkan pemindahan dana ini?", "is restricted. Continue only for permitted uses.")} </p>
        </ConfirmDialog>
      ) : null}

      {confirmDialog?.type === 'negative-opening' ? (
        <ConfirmDialog
          title={t("Saldo awal di bawah nol?", "Negative opening balance?")}
          confirmLabel={t("Ya, simpan", "Yes, save")}
          onCancel={() => {
            setConfirmDialog(null);
          }}
          onConfirm={() => {
            const pendingMode = confirmDialog.mode;
            setConfirmDialog(null);
            void executeSubmit(pendingMode, { forceNegativeOpening: true });
          }}
        >
          <p> {t("Saldo awal untuk", "Opening balance for")} {masterDisplayName(ledger.funds, effectiveFundId)} /{' '}
            {masterDisplayName(ledger.accounts, effectiveAccountId)} {t("akan tercatat", "will be")}{' '}
            <strong>{formatRupiah(confirmDialog.amount)}</strong>.
          </p>
        </ConfirmDialog>
      ) : null}
    </section>
  );
}
