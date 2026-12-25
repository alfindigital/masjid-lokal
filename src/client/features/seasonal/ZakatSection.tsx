import { t } from '../../ui/i18n';
import { unit, foreign } from '../../ui/book-money';
import { useEffect, useId, useMemo, useRef, useState, type SubmitEvent } from 'react';
import type { TimeZone } from '../../../domain/model';
import {
  asnafLabel,
  formatRiceGrams,
  zakatDistributionStatusLabel,
  zakatKindLabel,
  type ZakatAsnaf,
  type ZakatKind,
} from '../../../domain/seasonal';
import type {
  ApiError,
  ZakatDistributionDto,
  ZakatMustahikDto,
  ZakatReceiptDto,
  ZakatSummaryDto,
} from '../../../shared/contracts';
import {
  apiClient,
  type CreateZakatDistributionRequest,
  type UpdateZakatDistributionRequest,
  type ZakatPeriodWithSummaryDto,
} from '../../api/client';
import { ConfirmDialog } from '../../ui/ConfirmDialog';
import { StatusBanner } from '../../ui/StatusBanner';
import { FormAlert, SelectField, TextField, type SelectOption } from '../../ui/fields';
import { formatDate, formatDateTime, formatRupiah, todayIn } from '../../ui/format';
import { buildAlertItems, formatLiveAmountText } from '../ledger/ledger-helpers';
import {
  buildCreateMustahikPayload,
  buildCreateZakatDistPayload,
  buildUpdateMustahikPayload,
  buildUpdateZakatDistPayload,
  classifySeasonalMutationError,
  computeStandardFitrahTexts,
  emptyZakatDistributionForm,
  emptyZakatMustahikForm,
  emptyZakatPeriodForm,
  emptyZakatReceiptForm,
  formatZakatMoneyAndRice,
  mapSeasonalFieldErrors,
  PAYMENT_FORM_OPTIONS,
  resolveScopedSnapshotView,
  resolveSelectedPeriodId,
  seasonalPeriodBadgeClass,
  seasonalPeriodStatusLabel,
  shouldKeepReceiptCommandId,
  validateZakatDistributionForm,
  validateZakatMustahikForm,
  validateZakatPeriodForm,
  validateZakatReceiptForm,
  ZAKAT_ASNAF_FILTER_OPTIONS,
  ZAKAT_ASNAF_OPTIONS,
  ZAKAT_DIST_STATUS_OPTIONS,
  ZAKAT_KIND_OPTIONS,
  zakatDistBadgeClass,
  zakatDistributionFormFromItem,
  zakatMustahikFormFromItem,
  type ScopedLoadState,
  type ScopedReadySnapshot,
  type SeasonalPaymentForm,
  type ZakatDistributionFormState,
  type ZakatMustahikFormState,
  type ZakatPeriodFormState,
  type ZakatReceiptFormState,
} from './seasonal-helpers';

interface ZakatSectionProps {
  masjidId: string;
  timeZone: TimeZone;
  canWrite: boolean;
}

interface ZakatPeriodDetailSnapshot {
  receipts: ZakatReceiptDto[];
  summary: ZakatSummaryDto;
  mustahiks: ZakatMustahikDto[];
  distributions: ZakatDistributionDto[];
}

type PeriodsLoadState = ScopedLoadState<ZakatPeriodWithSummaryDto[]>;
type DetailLoadState = ScopedLoadState<ZakatPeriodDetailSnapshot>;

type OverDistributionPending =
  | { mode: 'create'; payload: CreateZakatDistributionRequest; message: string }
  | {
      mode: 'update';
      distributionId: string;
      payload: UpdateZakatDistributionRequest;
      message: string;
    };

export function ZakatSection({ masjidId, timeZone, canWrite }: ZakatSectionProps) {
  const prefix = useId();
  const today = todayIn(timeZone);

  const [periodsTick, setPeriodsTick] = useState(0);
  const [periodsState, setPeriodsState] = useState<PeriodsLoadState | null>(null);
  const [lastReadyPeriods, setLastReadyPeriods] = useState<
    ScopedReadySnapshot<ZakatPeriodWithSummaryDto[]> | null
  >(null);
  const [selectedPeriodId, setSelectedPeriodId] = useState<string | null>(null);

  const [detailTick, setDetailTick] = useState(0);
  const [detailState, setDetailState] = useState<DetailLoadState | null>(null);
  const [lastReadyDetail, setLastReadyDetail] = useState<
    ScopedReadySnapshot<ZakatPeriodDetailSnapshot> | null
  >(null);

  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Period create form
  const [periodFormOpen, setPeriodFormOpen] = useState(false);
  const [periodForm, setPeriodForm] = useState<ZakatPeriodFormState>(() =>
    emptyZakatPeriodForm(today),
  );
  const [periodAlert, setPeriodAlert] = useState<string | null>(null);
  const [periodErrors, setPeriodErrors] = useState<Record<string, string>>({});

  // Receipt form + idempotent commandId
  const [receiptFormOpen, setReceiptFormOpen] = useState(false);
  const [receiptForm, setReceiptForm] = useState<ZakatReceiptFormState>(() =>
    emptyZakatReceiptForm(today),
  );
  const [receiptAlert, setReceiptAlert] = useState<string | null>(null);
  const [receiptErrors, setReceiptErrors] = useState<Record<string, string>>({});
  const [receiptErrorCode, setReceiptErrorCode] = useState<string | null>(null);
  const receiptCmdRef = useRef<string | null>(null);

  // Mustahik filter + form
  const [asnafFilter, setAsnafFilter] = useState<'' | ZakatAsnaf>('');
  const [mustahikFormOpen, setMustahikFormOpen] = useState(false);
  const [editingMustahik, setEditingMustahik] = useState<ZakatMustahikDto | null>(null);
  const [mustahikForm, setMustahikForm] = useState<ZakatMustahikFormState>(() =>
    emptyZakatMustahikForm(),
  );
  const [mustahikAlert, setMustahikAlert] = useState<string | null>(null);
  const [mustahikErrors, setMustahikErrors] = useState<Record<string, string>>({});

  // Distribution form + over-distribution confirm dialog
  const [distFormOpen, setDistFormOpen] = useState(false);
  const [editingDist, setEditingDist] = useState<ZakatDistributionDto | null>(null);
  const [distForm, setDistForm] = useState<ZakatDistributionFormState>(() =>
    emptyZakatDistributionForm(today, ''),
  );
  const [distAlert, setDistAlert] = useState<string | null>(null);
  const [distErrors, setDistErrors] = useState<Record<string, string>>({});
  const [overDistPending, setOverDistPending] = useState<OverDistributionPending | null>(null);

  const periodsScopeKey = masjidId;
  const periodsRequestKey = `${masjidId}:zp:${String(periodsTick)}`;

  useEffect(() => {
    let active = true;
    void apiClient.listZakatPeriods(masjidId).then((res) => {
      if (!active) return;
      if (!res.ok) {
        setPeriodsState({
          key: periodsRequestKey,
          status: 'error',
          errorMessage: res.error.message,
        });
        return;
      }
      setLastReadyPeriods({ scopeKey: periodsScopeKey, data: res.data });
      setPeriodsState({
        key: periodsRequestKey,
        status: 'ready',
        data: res.data,
      });
    });
    return () => {
      active = false;
    };
  }, [masjidId, periodsScopeKey, periodsRequestKey]);

  const activePeriodsState = periodsState?.key === periodsRequestKey ? periodsState : null;
  const periodsView = useMemo(
    () =>
      resolveScopedSnapshotView({
        scopeKey: periodsScopeKey,
        activeState: activePeriodsState,
        lastReady: lastReadyPeriods,
      }),
    [periodsScopeKey, activePeriodsState, lastReadyPeriods],
  );
  const periods = useMemo(() => periodsView.readyData ?? [], [periodsView.readyData]);
  const activePeriodId = useMemo(
    () => resolveSelectedPeriodId(periods, selectedPeriodId),
    [periods, selectedPeriodId],
  );
  const selectedPeriod = useMemo(
    () => periods.find((p) => p.id === activePeriodId) ?? null,
    [periods, activePeriodId],
  );

  const detailScopeKey = activePeriodId === null ? null : `${masjidId}:${activePeriodId}`;
  const detailRequestKey =
    activePeriodId === null ? '' : `${masjidId}:zd:${activePeriodId}:${String(detailTick)}`;

  useEffect(() => {
    if (activePeriodId === null || detailScopeKey === null) return undefined;
    let active = true;
    const currentKey = detailRequestKey;
    const currentScopeKey = detailScopeKey;
    const periodId = activePeriodId;

    void Promise.all([
      apiClient.listZakatReceipts(masjidId, { periodId }),
      apiClient.listZakatMustahiks(masjidId, { periodId }),
      apiClient.listZakatDistributions(masjidId, { periodId }),
    ]).then(([receiptsRes, mustahiksRes, distRes]) => {
      if (!active) return;
      if (!receiptsRes.ok) {
        setDetailState({
          key: currentKey,
          status: 'error',
          errorMessage: receiptsRes.error.message,
        });
        return;
      }
      if (!mustahiksRes.ok) {
        setDetailState({
          key: currentKey,
          status: 'error',
          errorMessage: mustahiksRes.error.message,
        });
        return;
      }
      if (!distRes.ok) {
        setDetailState({
          key: currentKey,
          status: 'error',
          errorMessage: distRes.error.message,
        });
        return;
      }
      const nextDetail: ZakatPeriodDetailSnapshot = {
        receipts: receiptsRes.data.receipts,
        summary: receiptsRes.data.summary,
        mustahiks: mustahiksRes.data,
        distributions: distRes.data,
      };
      setLastReadyDetail({ scopeKey: currentScopeKey, data: nextDetail });
      setDetailState({
        key: currentKey,
        status: 'ready',
        data: nextDetail,
      });
    });

    return () => {
      active = false;
    };
  }, [masjidId, activePeriodId, detailScopeKey, detailRequestKey]);

  const activeDetailState =
    activePeriodId !== null && detailState?.key === detailRequestKey ? detailState : null;
  const detailView = useMemo(
    () =>
      resolveScopedSnapshotView({
        scopeKey: detailScopeKey,
        activeState: activeDetailState,
        lastReady: lastReadyDetail,
      }),
    [detailScopeKey, activeDetailState, lastReadyDetail],
  );
  const isRefreshing = periodsView.isRefreshing || detailView.isRefreshing;

  const isPeriodOpen = selectedPeriod?.status === 'open';
  const canMutatePeriod = canWrite && isPeriodOpen;

  const periodOptions = useMemo<SelectOption[]>(
    () =>
      periods.map((p) => ({
        value: p.id,
        label: `${p.title} (${String(p.year)}) - ${p.status === 'open' ? t("Dibuka", "Open") : t("Ditutup", "Closed")}`,
      })),
    [periods],
  );

  const receipts = useMemo(
    () => detailView.readyData?.receipts ?? [],
    [detailView.readyData],
  );
  const mustahiks = useMemo(
    () => detailView.readyData?.mustahiks ?? [],
    [detailView.readyData],
  );
  const distributions = useMemo(
    () => detailView.readyData?.distributions ?? [],
    [detailView.readyData],
  );
  const summary =
    activeDetailState?.status === 'ready'
      ? activeDetailState.data.summary
      : (selectedPeriod?.summary ?? detailView.readyData?.summary ?? null);

  const mustahikById = useMemo(
    () => new Map(mustahiks.map((item) => [item.id, item])),
    [mustahiks],
  );

  const filteredMustahiks = useMemo(
    () =>
      asnafFilter === '' ? mustahiks : mustahiks.filter((item) => item.asnaf === asnafFilter),
    [mustahiks, asnafFilter],
  );

  const mustahikSelectOptions = useMemo<SelectOption[]>(
    () =>
      mustahiks.map((item) => ({
        value: item.id,
        label: `${item.name} (${asnafLabel(item.asnaf)})`,
      })),
    [mustahiks],
  );

  function closeItemForms() {
    setReceiptFormOpen(false);
    setReceiptAlert(null);
    setReceiptErrors({});
    setReceiptErrorCode(null);
    receiptCmdRef.current = null;

    setMustahikFormOpen(false);
    setEditingMustahik(null);
    setMustahikAlert(null);
    setMustahikErrors({});

    setDistFormOpen(false);
    setEditingDist(null);
    setDistAlert(null);
    setDistErrors({});
    setOverDistPending(null);
  }

  function refreshZakatData() {
    setPeriodsTick((c) => c + 1);
    setDetailTick((c) => c + 1);
  }

  function handleZakatItemError(
    error: ApiError,
    options: {
      hasOpenForm: boolean;
      setAlert?: (msg: string | null) => void;
      setErrors?: (errs: Record<string, string>) => void;
      isReceipt?: boolean;
    },
  ) {
    const outcome = classifySeasonalMutationError(error, {
      hasOpenForm: options.hasOpenForm,
    });
    if (options.isReceipt === true) {
      setReceiptErrorCode(outcome.closeItemForms ? null : error.code);
      if (!outcome.keepReceiptCommandId) {
        receiptCmdRef.current = null;
      }
    }
    if (outcome.closeItemForms) {
      closeItemForms();
    }
    if (outcome.target === 'banner') {
      setErrorBanner(outcome.bannerMessage);
    } else {
      options.setAlert?.(outcome.formAlert);
      options.setErrors?.(outcome.formFieldErrors);
    }
    if (outcome.shouldRefresh) {
      refreshZakatData();
    }
  }

  function onReceiptFieldEdited() {
    if (receiptErrorCode !== null && !shouldKeepReceiptCommandId(receiptErrorCode)) {
      receiptCmdRef.current = null;
      setReceiptErrorCode(null);
      setReceiptAlert(null);
    }
  }

  async function handleCreatePeriod(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canWrite || busy) return;

    const validated = validateZakatPeriodForm(periodForm);
    if (!validated.ok) {
      setPeriodAlert(validated.message);
      setPeriodErrors(validated.fieldErrors);
      return;
    }

    setBusy(true);
    setPeriodAlert(null);
    setPeriodErrors({});
    setStatusBanner(null);
    setErrorBanner(null);

    try {
      const res = await apiClient.createZakatPeriod(masjidId, validated.value);
      if (!res.ok) {
        setPeriodAlert(res.error.message);
        setPeriodErrors(mapSeasonalFieldErrors(res.error.fieldErrors));
        return;
      }
      setPeriodFormOpen(false);
      setPeriodForm(emptyZakatPeriodForm(today));
      closeItemForms();
      setSelectedPeriodId(res.data.id);
      setStatusBanner(`Periode zakat "${res.data.title}" berhasil dibuat.`);
      setPeriodsTick((c) => c + 1);
    } finally {
      setBusy(false);
    }
  }

  async function handleTogglePeriodStatus() {
    if (!canWrite || selectedPeriod === null || busy) return;
    const nextStatus = selectedPeriod.status === 'open' ? 'closed' : 'open';

    setBusy(true);
    setStatusBanner(null);
    setErrorBanner(null);
    try {
      const res = await apiClient.updateZakatPeriod(masjidId, selectedPeriod.id, {
        status: nextStatus,
      });
      if (!res.ok) {
        setErrorBanner(res.error.message);
        return;
      }
      if (nextStatus === 'closed') {
        closeItemForms();
      }
      setStatusBanner(
        nextStatus === 'closed'
          ? `Periode "${res.data.title}" telah ditutup.`
          : `Periode "${res.data.title}" telah dibuka kembali.`,
      );
      refreshZakatData();
    } finally {
      setBusy(false);
    }
  }

  function applyStandardFitrahSuggestion() {
    if (selectedPeriod === null) return;
    const suggestion = computeStandardFitrahTexts(selectedPeriod, receiptForm.soulCount);
    if (suggestion === null) {
      setReceiptErrors((prev) => ({
        ...prev,
        soulCount: t("Isi jumlah jiwa dengan bilangan bulat 1 hingga 1000 terlebih dahulu.", "Enter a whole number of people within the allowed range."),
      }));
      return;
    }
    onReceiptFieldEdited();
    setReceiptErrors((prev) => {
      const next = { ...prev };
      delete next['soulCount'];
      delete next['moneyText'];
      delete next['riceKgText'];
      return next;
    });
    setReceiptForm((prev) => ({
      ...prev,
      moneyText:
        prev.paymentForm === 'money' || prev.paymentForm === 'both'
          ? suggestion.moneyText
          : prev.moneyText,
      riceKgText:
        prev.paymentForm === 'rice' || prev.paymentForm === 'both'
          ? suggestion.riceKgText
          : prev.riceKgText,
    }));
  }

  async function handleSubmitReceipt(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canMutatePeriod || busy) return;

    const cmdId = receiptCmdRef.current ?? crypto.randomUUID();
    const validated = validateZakatReceiptForm(receiptForm, selectedPeriod.id, cmdId);
    if (!validated.ok) {
      setReceiptAlert(validated.message);
      setReceiptErrors(validated.fieldErrors);
      return;
    }

    receiptCmdRef.current = cmdId;
    setBusy(true);
    setReceiptAlert(null);
    setReceiptErrors({});
    setReceiptErrorCode(null);
    setStatusBanner(null);
    setErrorBanner(null);

    try {
      const res = await apiClient.createZakatReceipt(masjidId, validated.value);
      if (!res.ok) {
        handleZakatItemError(res.error, {
          hasOpenForm: true,
          setAlert: setReceiptAlert,
          setErrors: setReceiptErrors,
          isReceipt: true,
        });
        return;
      }

      receiptCmdRef.current = null;
      setReceiptErrorCode(null);
      setReceiptFormOpen(false);
      setReceiptForm(emptyZakatReceiptForm(today));
      setStatusBanner(`Penerimaan zakat dari "${res.data.muzakiName}" berhasil dicatat.`);
      refreshZakatData();
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmitMustahik(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canMutatePeriod || busy) return;

    const validated = validateZakatMustahikForm(mustahikForm);
    if (!validated.ok) {
      setMustahikAlert(validated.message);
      setMustahikErrors(validated.fieldErrors);
      return;
    }

    if (editingMustahik === null) {
      setBusy(true);
      setMustahikAlert(null);
      setMustahikErrors({});
      setStatusBanner(null);
      setErrorBanner(null);
      try {
        const res = await apiClient.createZakatMustahik(
          masjidId,
          buildCreateMustahikPayload(selectedPeriod.id, validated.value),
        );
        if (!res.ok) {
          handleZakatItemError(res.error, {
            hasOpenForm: true,
            setAlert: setMustahikAlert,
            setErrors: setMustahikErrors,
          });
          return;
        }
        setMustahikFormOpen(false);
        setMustahikForm(emptyZakatMustahikForm());
        setStatusBanner(`Mustahik "${res.data.name}" berhasil ditambahkan.`);
        refreshZakatData();
      } finally {
        setBusy(false);
      }
      return;
    }

    const patch = buildUpdateMustahikPayload(editingMustahik, validated.value);
    if (Object.keys(patch).length === 0) {
      setMustahikErrors({});
      setMustahikAlert(t("Belum ada perubahan data mustahik yang dilakukan.", "No recipient changes."));
      return;
    }

    setBusy(true);
    setMustahikAlert(null);
    setMustahikErrors({});
    setStatusBanner(null);
    setErrorBanner(null);
    try {
      const res = await apiClient.updateZakatMustahik(masjidId, editingMustahik.id, patch);
      if (!res.ok) {
        handleZakatItemError(res.error, {
          hasOpenForm: true,
          setAlert: setMustahikAlert,
          setErrors: setMustahikErrors,
        });
        return;
      }
      setMustahikFormOpen(false);
      setEditingMustahik(null);
      setStatusBanner(`Data mustahik "${res.data.name}" berhasil diperbarui.`);
      refreshZakatData();
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmitDistribution(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canMutatePeriod || busy) return;

    const validated = validateZakatDistributionForm(distForm);
    if (!validated.ok) {
      setDistAlert(validated.message);
      setDistErrors(validated.fieldErrors);
      return;
    }

    if (editingDist === null) {
      const payload = buildCreateZakatDistPayload(selectedPeriod.id, validated.value);
      setBusy(true);
      setDistAlert(null);
      setDistErrors({});
      setStatusBanner(null);
      setErrorBanner(null);
      try {
        const res = await apiClient.createZakatDistribution(masjidId, payload);
        if (!res.ok) {
          if (res.error.code === 'OVER_DISTRIBUTION_CONFIRM_REQUIRED') {
            setOverDistPending({ mode: 'create', payload, message: res.error.message });
            return;
          }
          handleZakatItemError(res.error, {
            hasOpenForm: true,
            setAlert: setDistAlert,
            setErrors: setDistErrors,
          });
          return;
        }
        setDistFormOpen(false);
        setDistForm(emptyZakatDistributionForm(today, mustahiks[0]?.id ?? ''));
        setStatusBanner(t("Distribusi zakat berhasil dicatat.", "Distribution saved."));
        refreshZakatData();
      } finally {
        setBusy(false);
      }
      return;
    }

    const patch = buildUpdateZakatDistPayload(editingDist, validated.value);
    if (Object.keys(patch).length === 0) {
      setDistErrors({});
      setDistAlert(t("Belum ada perubahan data distribusi yang dilakukan.", "No distribution changes."));
      return;
    }

    const targetId = editingDist.id;
    setBusy(true);
    setDistAlert(null);
    setDistErrors({});
    setStatusBanner(null);
    setErrorBanner(null);
    try {
      const res = await apiClient.updateZakatDistribution(masjidId, targetId, patch);
      if (!res.ok) {
        if (res.error.code === 'OVER_DISTRIBUTION_CONFIRM_REQUIRED') {
          setOverDistPending({
            mode: 'update',
            distributionId: targetId,
            payload: patch,
            message: res.error.message,
          });
          return;
        }
        handleZakatItemError(res.error, {
          hasOpenForm: true,
          setAlert: setDistAlert,
          setErrors: setDistErrors,
        });
        return;
      }
      setDistFormOpen(false);
      setEditingDist(null);
      setStatusBanner(t("Distribusi zakat berhasil diperbarui.", "Distribution updated."));
      refreshZakatData();
    } finally {
      setBusy(false);
    }
  }

  async function handleQuickMarkDistributed(dist: ZakatDistributionDto) {
    if (!canMutatePeriod || busy) return;
    const patch: UpdateZakatDistributionRequest = { status: 'distributed' };

    setBusy(true);
    setStatusBanner(null);
    setErrorBanner(null);
    try {
      const res = await apiClient.updateZakatDistribution(masjidId, dist.id, patch);
      if (!res.ok) {
        if (res.error.code === 'OVER_DISTRIBUTION_CONFIRM_REQUIRED') {
          setOverDistPending({
            mode: 'update',
            distributionId: dist.id,
            payload: patch,
            message: res.error.message,
          });
          return;
        }
        handleZakatItemError(res.error, { hasOpenForm: false });
        return;
      }
      setStatusBanner(t("Status penyaluran zakat diperbarui menjadi Disalurkan.", "Marked as distributed."));
      refreshZakatData();
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmOverDistribution() {
    if (overDistPending === null || !canMutatePeriod || busy) return;
    const pending = overDistPending;
    setOverDistPending(null);
    setBusy(true);
    setStatusBanner(null);
    setErrorBanner(null);

    try {
      if (pending.mode === 'create') {
        const res = await apiClient.createZakatDistribution(masjidId, {
          ...pending.payload,
          confirmOverDistribution: true,
        });
        if (!res.ok) {
          handleZakatItemError(res.error, {
            hasOpenForm: distFormOpen,
            setAlert: setDistAlert,
            setErrors: setDistErrors,
          });
          return;
        }
        setDistFormOpen(false);
        setDistForm(emptyZakatDistributionForm(today, mustahiks[0]?.id ?? ''));
        setStatusBanner(t("Distribusi zakat (melebihi penerimaan saat ini) berhasil dicatat.", "Distribution above current receipts saved."));
        refreshZakatData();
        return;
      }

      const res = await apiClient.updateZakatDistribution(masjidId, pending.distributionId, {
        ...pending.payload,
        confirmOverDistribution: true,
      });
      if (!res.ok) {
        handleZakatItemError(res.error, {
          hasOpenForm: distFormOpen,
          setAlert: setDistAlert,
          setErrors: setDistErrors,
        });
        return;
      }
      setDistFormOpen(false);
      setEditingDist(null);
      setStatusBanner(t("Distribusi zakat (melebihi penerimaan saat ini) berhasil diperbarui.", "Distribution above current receipts updated."));
      refreshZakatData();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="data-stack">
      <StatusBanner tone="success" message={statusBanner} />
      <StatusBanner tone="danger" message={errorBanner} />

      <section className="panel" aria-label={t("Periode zakat", "Zakat period")}>
        <div className="hub-page-head">
          <div>
            <h3>{t("Periode Zakat", "Zakat period")}</h3>
            <p className="muted"> {t("Kelola penerimaan zakat, daftar mustahik 8 asnaf, dan penyaluran per musim.", "Manage receipts, eight categories of recipients and distributions.")} </p>
          </div>
          {canWrite && !periodFormOpen ? (
            <button
              type="button"
              className="button-primary button-compact-primary"
              disabled={busy}
              onClick={() => {
                setPeriodForm(emptyZakatPeriodForm(today));
                setPeriodAlert(null);
                setPeriodErrors({});
                setPeriodFormOpen(true);
              }}
            > {t("+ Buat Periode Zakat", "+ Create zakat period")} </button>
          ) : null}
        </div>

        {periodsView.errorMessage !== null ? (
          <>
            <StatusBanner tone="danger" message={periodsView.errorMessage} />
            <div className="actions">
              <button
                type="button"
                className="button-secondary button-compact"
                onClick={() => {
                  setPeriodsTick((c) => c + 1);
                }}
              > {t("Muat ulang periode", "Reload periods")} </button>
            </div>
          </>
        ) : null}

        {periodsView.isInitialLoading ? (
          <p className="muted" aria-live="polite"> {t("Memuat periode zakat...", "Loading periods...")} </p>
        ) : null}

        {periodsView.readyData !== null ? (
          periods.length === 0 ? (
            <>
              <p className="muted"> {t("Belum ada periode zakat. Buat periode baru (misalnya Ramadhan 1448H) untuk mulai mencatat penerimaan dan mustahik.", "Create your first zakat period.")} </p>
              {periodsView.isRefreshing ? (
                <p className="muted" role="status" aria-live="polite"> {t("Memperbarui daftar periode...", "Refreshing periods...")} </p>
              ) : null}
            </>
          ) : (
            <>
              <SelectField
                id={`${prefix}-zakat-period`}
                label={t("Pilih periode zakat", "Select zakat period")}
                value={activePeriodId ?? ''}
                options={periodOptions}
                disabled={busy}
                onChange={(val) => {
                  setSelectedPeriodId(val);
                  closeItemForms();
                }}
              />

              {selectedPeriod !== null ? (
                <div className="seasonal-period-meta">
                  <div className="entry-badges">
                    <span className={seasonalPeriodBadgeClass(selectedPeriod.status)}>
                      {seasonalPeriodStatusLabel(selectedPeriod.status)}
                    </span>
                    <span className="entry-badge entry-badge-neutral tabular-nums"> {t("Standar Fitrah:", "Fitrah rate:")} {formatRupiah(selectedPeriod.fitrahMoneyPerPerson)} /{' '}
                      {formatRiceGrams(selectedPeriod.fitrahRiceGramsPerPerson)} {t("per jiwa", "per person")} </span>
                  </div>

                  {canWrite ? (
                    <button
                      type="button"
                      className="button-secondary button-compact"
                      disabled={busy}
                      onClick={() => {
                        void handleTogglePeriodStatus();
                      }}
                    >
                      {selectedPeriod.status === 'open'
                        ? t("Tutup Periode Zakat", "Close zakat period")
                        : t("Buka Kembali Periode", "Reopen period")}
                    </button>
                  ) : null}
                </div>
              ) : null}
            </>
          )
        ) : null}

        {canWrite && periodFormOpen ? (
          <div className="form-section-box" role="region" aria-label={t("Formulir periode zakat baru", "New zakat period form")}>
            <h3>{t("Buat Periode Zakat Baru", "Create zakat period")}</h3>
            <FormAlert
              message={periodAlert}
              items={buildAlertItems(`${prefix}-zp`, periodErrors)}
            />
            <form className="form" noValidate onSubmit={(e) => void handleCreatePeriod(e)}>
              <div className="field-row">
                <TextField
                  id={`${prefix}-zp-title`}
                  label={t("Judul periode zakat", "Period title")}
                  value={periodForm.title}
                  onChange={(val) => {
                    setPeriodForm((prev) => ({ ...prev, title: val }));
                  }}
                  placeholder={t("Contoh: Ramadhan 1448H", "Example: Ramadan 1448 AH")}
                  required
                  disabled={busy}
                  error={periodErrors['title']}
                />
                <TextField
                  id={`${prefix}-zp-year`}
                  label={t("Tahun Masehi", "Gregorian year")}
                  value={periodForm.year}
                  inputMode="numeric"
                  onChange={(val) => {
                    setPeriodForm((prev) => ({ ...prev, year: val }));
                  }}
                  placeholder="2027"
                  required
                  disabled={busy}
                  error={periodErrors['year']}
                />
              </div>

              <div className="field-row">
                <TextField
                  id={`${prefix}-zp-fitrahMoneyText`}
                  label={`${t("Standar uang fitrah per jiwa", "Fitrah amount per person")} (${unit()})`}
                  value={periodForm.fitrahMoneyText}
                  inputMode={foreign() ? 'decimal' : 'numeric'}
                  onChange={(val) => {
                    setPeriodForm((prev) => ({
                      ...prev,
                      fitrahMoneyText: formatLiveAmountText(val),
                    }));
                  }}
                  placeholder={foreign() ? "12.50" : "45.000"}
                  hint={t("Isi 0 jika hanya mencatat beras.", "Enter zero for rice only.")}
                  required
                  disabled={busy}
                  error={periodErrors['fitrahMoneyText']}
                />
                <TextField
                  id={`${prefix}-zp-fitrahRiceKgText`}
                  label={t("Standar beras fitrah per jiwa (kg)", "Rice per person (kg)")}
                  value={periodForm.fitrahRiceKgText}
                  onChange={(val) => {
                    setPeriodForm((prev) => ({ ...prev, fitrahRiceKgText: val }));
                  }}
                  placeholder="2,5"
                  hint={t("Contoh: 2,5 atau 2.8 (ketelitian 1 gram).", "Example: 2.5 or 2.8 to the nearest gram.")}
                  required
                  disabled={busy}
                  error={periodErrors['fitrahRiceKgText']}
                />
              </div>

              <div className="actions">
                <button type="submit" className="button-primary" disabled={busy}>
                  {busy ? t("Menyimpan...", "Saving...") : t("Simpan Periode", "Save period")}
                </button>
                <button
                  type="button"
                  className="button-secondary"
                  disabled={busy}
                  onClick={() => {
                    setPeriodFormOpen(false);
                    setPeriodAlert(null);
                    setPeriodErrors({});
                  }}
                > {t("Batal", "Cancel")} </button>
              </div>
            </form>
          </div>
        ) : null}
      </section>

      {selectedPeriod?.status === 'closed' ? (
        <StatusBanner
          tone="warning"
          message="Periode zakat ini sudah ditutup. Form tambah dan ubah data pada periode ini dinonaktifkan sampai periode dibuka kembali."
        />
      ) : null}

      {selectedPeriod !== null && summary !== null ? (
        <section className="panel" aria-label={t("Ringkasan periode zakat", "Zakat summary")}>
          <div className="seasonal-row-head">
            <h3>{t("Ringkasan", "Overview")} {selectedPeriod.title}</h3>
            {isRefreshing ? (
              <span className="muted" role="status" aria-live="polite"> {t("Memperbarui data...", "Updating...")} </span>
            ) : null}
          </div>

          {summary.isMoneyOverDistributed || summary.isRiceOverDistributed ? (
            <StatusBanner
              tone="warning"
              message="Perhatian: total distribusi yang sudah disalurkan melebihi total penerimaan pada periode ini."
            />
          ) : null}

          <div className="summary-stats">
            <div className="stat-card seasonal-stat-card">
              <span className="stat-label">{t("Penerimaan Uang & Beras", "Money and rice received")}</span>
              <span className="stat-value stat-income tabular-nums">
                {formatRupiah(summary.collectedMoneyAmount)}
              </span>
              <span className="stat-value stat-income tabular-nums">
                {formatRiceGrams(summary.collectedRiceGrams)}
              </span>
              <span className="hub-row-sub tabular-nums">
                {String(summary.receiptCount)} {t("kwitansi ·", "receipts ·")} {String(summary.totalSouls)} {t("jiwa", "people")} </span>
            </div>

            <div className="stat-card seasonal-stat-card">
              <span className="stat-label">{t("Total Disalurkan", "Total distributed")}</span>
              <span className="stat-value tabular-nums">
                {formatRupiah(summary.distributedMoneyAmount)}
              </span>
              <span className="stat-value tabular-nums">
                {formatRiceGrams(summary.distributedRiceGrams)}
              </span>
              <span className="hub-row-sub tabular-nums">
                {String(summary.distributedCount)} {t("disalurkan ·", "distributed ·")} {String(summary.plannedCount)} {t("rencana", "planned")} </span>
            </div>

            <div className="stat-card seasonal-stat-card">
              <span className="stat-label">{t("Sisa Belum Disalurkan", "Remaining balance")}</span>
              <span
                className={`stat-value tabular-nums ${
                  summary.isMoneyOverDistributed ? 'stat-expense' : 'stat-income'
                }`}
              >
                {formatRupiah(summary.remainingMoneyAmount)}
              </span>
              <span
                className={`stat-value tabular-nums ${
                  summary.isRiceOverDistributed ? 'stat-expense' : 'stat-income'
                }`}
              >
                {formatRiceGrams(summary.remainingRiceGrams)}
              </span>
            </div>

            <div className="stat-card seasonal-stat-card">
              <span className="stat-label">{t("Rencana & Mustahik", "Plans and recipients")}</span>
              <span className="stat-value tabular-nums">
                {String(summary.mustahikCount)} {t("mustahik", "recipients")} </span>
              <span className="hub-row-sub tabular-nums"> {t("Rencana salur:", "Planned distribution:")}{' '}
                {formatZakatMoneyAndRice(summary.plannedMoneyAmount, summary.plannedRiceGrams)}
              </span>
            </div>
          </div>
        </section>
      ) : null}

      {selectedPeriod !== null && detailView.errorMessage !== null ? (
        <section className="panel">
          <StatusBanner tone="danger" message={detailView.errorMessage} />
          <div className="actions">
            <button
              type="button"
              className="button-secondary button-compact"
              onClick={() => {
                setDetailTick((c) => c + 1);
              }}
            > {t("Muat ulang data zakat", "Reload zakat")} </button>
          </div>
        </section>
      ) : null}

      {selectedPeriod !== null && detailView.isInitialLoading ? (
        <section className="panel" aria-live="polite">
          <p className="muted">{t("Memuat daftar penerimaan, mustahik, dan distribusi zakat...", "Loading receipts, recipients and distributions...")}</p>
        </section>
      ) : null}

      {selectedPeriod !== null && detailView.readyData !== null ? (
        <>
          {/* 1. Penerimaan Zakat (Muzaki) */}
          <section className="panel" aria-label={t("Penerimaan zakat dari muzaki", "Zakat receipts")}>
            <div className="hub-page-head">
              <div>
                <h3>{t("Penerimaan Zakat (Muzaki)", "Zakat received")}</h3>
                <p className="muted tabular-nums">
                  {String(receipts.length)} {t("kwitansi · identitas muzaki tetap privat", "receipts · donor names stay private")} </p>
              </div>
              {canWrite && !receiptFormOpen ? (
                <button
                  type="button"
                  className="button-primary button-compact-primary"
                  disabled={busy || !isPeriodOpen}
                  onClick={() => {
                    receiptCmdRef.current = null;
                    setReceiptErrorCode(null);
                    setReceiptForm(emptyZakatReceiptForm(today));
                    setReceiptAlert(null);
                    setReceiptErrors({});
                    setReceiptFormOpen(true);
                  }}
                > {t("+ Catat Penerimaan", "+ Record receipt")} </button>
              ) : null}
            </div>

            {canMutatePeriod && receiptFormOpen ? (
              <div
                className="form-section-box"
                role="region"
                aria-label={t("Formulir penerimaan zakat", "Receipt form")}
              >
                <h4>{t("Catat Penerimaan Zakat Baru", "Record zakat receipt")}</h4>
                <FormAlert
                  message={receiptAlert}
                  items={buildAlertItems(`${prefix}-zr`, receiptErrors)}
                />
                <form className="form" noValidate onSubmit={(e) => void handleSubmitReceipt(e)}>
                  <div className="field-row">
                    <TextField
                      id={`${prefix}-zr-date`}
                      label={t("Tanggal penerimaan", "Date received")}
                      type="date"
                      value={receiptForm.date}
                      onChange={(val) => {
                        onReceiptFieldEdited();
                        setReceiptForm((prev) => ({ ...prev, date: val }));
                      }}
                      required
                      disabled={busy}
                      error={receiptErrors['date']}
                    />
                    <SelectField
                      id={`${prefix}-zr-kind`}
                      label={t("Jenis zakat", "Zakat type")}
                      value={receiptForm.kind}
                      options={ZAKAT_KIND_OPTIONS}
                      onChange={(val) => {
                        onReceiptFieldEdited();
                        setReceiptForm((prev) => ({ ...prev, kind: val as ZakatKind }));
                      }}
                      disabled={busy}
                      error={receiptErrors['kind']}
                    />
                  </div>

                  <div className="field-row">
                    <TextField
                      id={`${prefix}-zr-muzakiName`}
                      label={t("Nama muzaki", "Donor name")}
                      value={receiptForm.muzakiName}
                      onChange={(val) => {
                        onReceiptFieldEdited();
                        setReceiptForm((prev) => ({ ...prev, muzakiName: val }));
                      }}
                      placeholder={t("Contoh: Bapak Ahmad", "Example: Ahmad")}
                      required
                      disabled={busy}
                      error={receiptErrors['muzakiName']}
                    />
                    <TextField
                      id={`${prefix}-zr-soulCount`}
                      label={t("Jumlah jiwa", "Number of people")}
                      value={receiptForm.soulCount}
                      inputMode="numeric"
                      onChange={(val) => {
                        onReceiptFieldEdited();
                        setReceiptForm((prev) => ({ ...prev, soulCount: val }));
                      }}
                      placeholder="1"
                      disabled={busy}
                      error={receiptErrors['soulCount']}
                    />
                  </div>

                  <SelectField
                    id={`${prefix}-zr-paymentForm`}
                    label={t("Bentuk pembayaran", "Payment form")}
                    value={receiptForm.paymentForm}
                    options={PAYMENT_FORM_OPTIONS}
                    onChange={(val) => {
                      onReceiptFieldEdited();
                      setReceiptForm((prev) => ({
                        ...prev,
                        paymentForm: val as SeasonalPaymentForm,
                      }));
                    }}
                    disabled={busy}
                  />

                  {receiptForm.kind === 'fitrah' ? (
                    <div className="seasonal-fitrah-helper">
                      <span className="field-hint tabular-nums"> {t("Standar periode:", "Period rate:")} {formatRupiah(selectedPeriod.fitrahMoneyPerPerson)} {t("atau", "or")}{' '}
                        {formatRiceGrams(selectedPeriod.fitrahRiceGramsPerPerson)} {t("per jiwa.", "per person.")} </span>
                      <button
                        type="button"
                        className="button-secondary button-compact"
                        disabled={busy}
                        onClick={applyStandardFitrahSuggestion}
                      > {t("Isi Sesuai Standar Fitrah", "Use fitrah rate")} </button>
                    </div>
                  ) : null}

                  <div className="field-row">
                    {receiptForm.paymentForm === 'money' || receiptForm.paymentForm === 'both' ? (
                      <TextField
                        id={`${prefix}-zr-moneyText`}
                        label={`${t("Nominal uang", "Amount")} (${unit()})`}
                        value={receiptForm.moneyText}
                        inputMode={foreign() ? 'decimal' : 'numeric'}
                        onChange={(val) => {
                          onReceiptFieldEdited();
                          setReceiptForm((prev) => ({
                            ...prev,
                            moneyText: formatLiveAmountText(val),
                          }));
                        }}
                        placeholder={foreign() ? "12.50" : "180.000"}
                        required
                        disabled={busy}
                        error={receiptErrors['moneyText']}
                      />
                    ) : null}

                    {receiptForm.paymentForm === 'rice' || receiptForm.paymentForm === 'both' ? (
                      <TextField
                        id={`${prefix}-zr-riceKgText`}
                        label={t("Berat beras (kg)", "Rice weight (kg)")}
                        value={receiptForm.riceKgText}
                        onChange={(val) => {
                          onReceiptFieldEdited();
                          setReceiptForm((prev) => ({ ...prev, riceKgText: val }));
                        }}
                        placeholder={t("Contoh: 2,5 atau 2.8", "Example: 2.5 or 2.8")}
                        hint={t("Disimpan presisi hingga ketelitian 1 gram.", "Saved to the nearest gram.")}
                        required
                        disabled={busy}
                        error={receiptErrors['riceKgText']}
                      />
                    ) : null}
                  </div>

                  <TextField
                    id={`${prefix}-zr-note`}
                    label={t("Catatan internal (opsional)", "Private notes (optional)")}
                    value={receiptForm.note}
                    onChange={(val) => {
                      onReceiptFieldEdited();
                      setReceiptForm((prev) => ({ ...prev, note: val }));
                    }}
                    multiline
                    disabled={busy}
                    error={receiptErrors['note']}
                  />

                  <div className="actions">
                    <button type="submit" className="button-primary" disabled={busy}>
                      {busy
                        ? t("Menyimpan...", "Saving...")
                        : receiptErrorCode === 'NETWORK_ERROR'
                          ? t("Coba Lagi Simpan Penerimaan", "Retry saving")
                          : t("Simpan Penerimaan", "Save receipt")}
                    </button>
                    <button
                      type="button"
                      className="button-secondary"
                      disabled={busy}
                      onClick={() => {
                        receiptCmdRef.current = null;
                        setReceiptErrorCode(null);
                        setReceiptFormOpen(false);
                        setReceiptAlert(null);
                        setReceiptErrors({});
                      }}
                    > {t("Batal", "Cancel")} </button>
                  </div>
                </form>
              </div>
            ) : null}

            {receipts.length === 0 ? (
              <p className="muted">{t("Belum ada penerimaan zakat pada periode ini.", "No receipts yet.")}</p>
            ) : (
              <ul className="hub-list">
                {receipts.map((receipt) => (
                  <li key={receipt.id} className="seasonal-list-row">
                    <div className="seasonal-row-head">
                      <div className="entry-badges">
                        <span className="entry-badge entry-badge-primary">
                          {zakatKindLabel(receipt.kind)}
                        </span>
                        <span className="entry-badge entry-badge-neutral">
                          {formatDate(receipt.date)}
                        </span>
                        <span className="entry-badge entry-badge-neutral tabular-nums">
                          {String(receipt.soulCount)} {t("jiwa", "people")} </span>
                      </div>
                      <span className="seasonal-row-amount tabular-nums">
                        {formatZakatMoneyAndRice(receipt.moneyAmount, receipt.riceGrams)}
                      </span>
                    </div>
                    <p className="hub-row-title">{receipt.muzakiName}</p>
                    {receipt.note.trim() !== '' ? (
                      <p className="entry-row-internal">{t("Catatan:", "Notes:")} {receipt.note}</p>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* 2. Daftar Mustahik (8 Asnaf) */}
          <section className="panel" aria-label={t("Daftar mustahik 8 asnaf", "Eight recipient groups")}>
            <div className="hub-page-head">
              <div>
                <h3>{t("Daftar Mustahik (8 Asnaf)", "Recipients (eight groups)")}</h3>
                <p className="muted tabular-nums">
                  {String(mustahiks.length)} {t("mustahik · nama dan wilayah tidak pernah dipublikasikan", "recipients · names and addresses stay private")} </p>
              </div>
              {canWrite && !mustahikFormOpen ? (
                <button
                  type="button"
                  className="button-primary button-compact-primary"
                  disabled={busy || !isPeriodOpen}
                  onClick={() => {
                    setEditingMustahik(null);
                    setMustahikForm(emptyZakatMustahikForm());
                    setMustahikAlert(null);
                    setMustahikErrors({});
                    setMustahikFormOpen(true);
                  }}
                > {t("+ Tambah Mustahik", "+ Add recipient")} </button>
              ) : null}
            </div>

            {canMutatePeriod && mustahikFormOpen ? (
              <div className="form-section-box" role="region" aria-label={t("Formulir mustahik zakat", "Recipient form")}>
                <h4>{editingMustahik === null ? t("Tambah Mustahik Baru", "Add recipient") : t("Ubah Data Mustahik", "Edit recipient")}</h4>
                <FormAlert
                  message={mustahikAlert}
                  items={buildAlertItems(`${prefix}-zm`, mustahikErrors)}
                />
                <form className="form" noValidate onSubmit={(e) => void handleSubmitMustahik(e)}>
                  <div className="field-row">
                    <TextField
                      id={`${prefix}-zm-name`}
                      label={t("Nama mustahik", "Recipient name")}
                      value={mustahikForm.name}
                      onChange={(val) => {
                        setMustahikForm((prev) => ({ ...prev, name: val }));
                      }}
                      placeholder={t("Contoh: Ibu Aminah", "Example: Aminah")}
                      required
                      disabled={busy}
                      error={mustahikErrors['name']}
                    />
                    <SelectField
                      id={`${prefix}-zm-asnaf`}
                      label={t("Golongan asnaf", "Recipient category")}
                      value={mustahikForm.asnaf}
                      options={ZAKAT_ASNAF_OPTIONS}
                      onChange={(val) => {
                        setMustahikForm((prev) => ({ ...prev, asnaf: val as ZakatAsnaf }));
                      }}
                      disabled={busy}
                      error={mustahikErrors['asnaf']}
                    />
                  </div>

                  <TextField
                    id={`${prefix}-zm-area`}
                    label={t("Wilayah / RT (opsional)", "Area (optional)")}
                    value={mustahikForm.area}
                    onChange={(val) => {
                      setMustahikForm((prev) => ({ ...prev, area: val }));
                    }}
                    placeholder={t("Contoh: RT 03 / RW 02", "Example: District 3")}
                    disabled={busy}
                    error={mustahikErrors['area']}
                  />

                  <TextField
                    id={`${prefix}-zm-priorityNote`}
                    label={t("Catatan prioritas (opsional)", "Priority notes (optional)")}
                    value={mustahikForm.priorityNote}
                    onChange={(val) => {
                      setMustahikForm((prev) => ({ ...prev, priorityNote: val }));
                    }}
                    multiline
                    disabled={busy}
                    error={mustahikErrors['priorityNote']}
                  />

                  <div className="actions">
                    <button type="submit" className="button-primary" disabled={busy}>
                      {busy
                        ? t("Menyimpan...", "Saving...")
                        : editingMustahik === null
                          ? t("Simpan Mustahik", "Save recipient")
                          : t("Simpan Perubahan", "Save changes")}
                    </button>
                    <button
                      type="button"
                      className="button-secondary"
                      disabled={busy}
                      onClick={() => {
                        setMustahikFormOpen(false);
                        setEditingMustahik(null);
                        setMustahikAlert(null);
                        setMustahikErrors({});
                      }}
                    > {t("Batal", "Cancel")} </button>
                  </div>
                </form>
              </div>
            ) : null}

            {mustahiks.length > 0 ? (
              <SelectField
                id={`${prefix}-zm-filter-asnaf`}
                label={t("Filter golongan asnaf", "Filter recipients")}
                value={asnafFilter}
                options={ZAKAT_ASNAF_FILTER_OPTIONS}
                onChange={(val) => {
                  setAsnafFilter(val as '' | ZakatAsnaf);
                }}
              />
            ) : null}

            {filteredMustahiks.length === 0 ? (
              <p className="muted">
                {mustahiks.length === 0
                  ? t("Belum ada data mustahik pada periode ini.", "No recipients yet.")
                  : t("Tidak ada mustahik pada golongan asnaf yang dipilih.", "No recipients in this group.")}
              </p>
            ) : (
              <ul className="hub-list">
                {filteredMustahiks.map((item) => (
                  <li key={item.id} className="seasonal-list-row">
                    <div className="seasonal-row-head">
                      <span className="entry-badge entry-badge-primary">
                        {asnafLabel(item.asnaf)}
                      </span>
                      {canWrite ? (
                        <button
                          type="button"
                          className="button-secondary button-compact"
                          disabled={busy || !isPeriodOpen}
                          onClick={() => {
                            setEditingMustahik(item);
                            setMustahikForm(zakatMustahikFormFromItem(item));
                            setMustahikAlert(null);
                            setMustahikErrors({});
                            setMustahikFormOpen(true);
                          }}
                        > {t("Ubah", "Edit")} </button>
                      ) : null}
                    </div>
                    <p className="hub-row-title">{item.name}</p>
                    {item.area.trim() !== '' ? (
                      <p className="hub-row-sub">{t("Wilayah:", "Area:")} {item.area}</p>
                    ) : null}
                    {item.priorityNote.trim() !== '' ? (
                      <p className="entry-row-internal">{t("Catatan:", "Notes:")} {item.priorityNote}</p>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* 3. Distribusi Zakat */}
          <section className="panel" aria-label={t("Distribusi zakat kepada mustahik", "Zakat distribution")}>
            <div className="hub-page-head">
              <div>
                <h3>{t("Distribusi Zakat", "Zakat distribution")}</h3>
                <p className="muted tabular-nums">
                  {String(distributions.length)} {t("catatan penyaluran", "distributions")} </p>
              </div>
              {canWrite && !distFormOpen ? (
                <button
                  type="button"
                  className="button-primary button-compact-primary"
                  disabled={busy || !isPeriodOpen || mustahiks.length === 0}
                  onClick={() => {
                    setEditingDist(null);
                    setDistForm(emptyZakatDistributionForm(today, mustahiks[0]?.id ?? ''));
                    setDistAlert(null);
                    setDistErrors({});
                    setDistFormOpen(true);
                  }}
                > {t("+ Catat Distribusi", "+ Record distribution")} </button>
              ) : null}
            </div>

            {canWrite && mustahiks.length === 0 ? (
              <p className="field-hint"> {t("Tambahkan minimal satu mustahik terlebih dahulu sebelum mencatat distribusi zakat.", "Add a recipient first.")} </p>
            ) : null}

            {canMutatePeriod && distFormOpen ? (
              <div className="form-section-box" role="region" aria-label={t("Formulir distribusi zakat", "Distribution form")}>
                <h4>
                  {editingDist === null ? t("Catat Distribusi Zakat Baru", "Record zakat distribution") : t("Ubah Distribusi Zakat", "Edit distribution")}
                </h4>
                <FormAlert
                  message={distAlert}
                  items={buildAlertItems(`${prefix}-zd`, distErrors)}
                />
                <form className="form" noValidate onSubmit={(e) => void handleSubmitDistribution(e)}>
                  {editingDist === null ? (
                    <SelectField
                      id={`${prefix}-zd-mustahikId`}
                      label={t("Mustahik penerima", "Recipient")}
                      value={distForm.mustahikId}
                      options={mustahikSelectOptions}
                      onChange={(val) => {
                        setDistForm((prev) => ({ ...prev, mustahikId: val }));
                      }}
                      disabled={busy}
                      error={distErrors['mustahikId']}
                    />
                  ) : (
                    <p className="hub-row-sub"> {t("Mustahik:", "Recipient:")}{' '}
                      <strong>
                        {mustahikById.get(editingDist.mustahikId)?.name ?? t("Mustahik", "Recipient")}
                      </strong>
                    </p>
                  )}

                  <div className="field-row">
                    <TextField
                      id={`${prefix}-zd-date`}
                      label={t("Tanggal distribusi", "Distribution date")}
                      type="date"
                      value={distForm.date}
                      onChange={(val) => {
                        setDistForm((prev) => ({ ...prev, date: val }));
                      }}
                      required
                      disabled={busy}
                      error={distErrors['date']}
                    />
                    <SelectField
                      id={`${prefix}-zd-status`}
                      label={t("Status penyaluran", "Distribution status")}
                      value={distForm.status}
                      options={ZAKAT_DIST_STATUS_OPTIONS}
                      onChange={(val) => {
                        setDistForm((prev) => ({
                          ...prev,
                          status: val as ZakatDistributionFormState['status'],
                        }));
                      }}
                      disabled={busy}
                      error={distErrors['status']}
                    />
                  </div>

                  <SelectField
                    id={`${prefix}-zd-paymentForm`}
                    label={t("Bentuk penyaluran", "Distribution form")}
                    value={distForm.paymentForm}
                    options={PAYMENT_FORM_OPTIONS}
                    onChange={(val) => {
                      setDistForm((prev) => ({
                        ...prev,
                        paymentForm: val as SeasonalPaymentForm,
                      }));
                    }}
                    disabled={busy}
                  />

                  <div className="field-row">
                    {distForm.paymentForm === 'money' || distForm.paymentForm === 'both' ? (
                      <TextField
                        id={`${prefix}-zd-moneyText`}
                        label={`${t("Nominal uang", "Amount")} (${unit()})`}
                        value={distForm.moneyText}
                        inputMode={foreign() ? 'decimal' : 'numeric'}
                        onChange={(val) => {
                          setDistForm((prev) => ({
                            ...prev,
                            moneyText: formatLiveAmountText(val),
                          }));
                        }}
                        placeholder={foreign() ? "12.50" : "100.000"}
                        required
                        disabled={busy}
                        error={distErrors['moneyText']}
                      />
                    ) : null}

                    {distForm.paymentForm === 'rice' || distForm.paymentForm === 'both' ? (
                      <TextField
                        id={`${prefix}-zd-riceKgText`}
                        label={t("Berat beras (kg)", "Rice weight (kg)")}
                        value={distForm.riceKgText}
                        onChange={(val) => {
                          setDistForm((prev) => ({ ...prev, riceKgText: val }));
                        }}
                        placeholder={t("Contoh: 2,5 atau 5", "Example: 2.5 or 5")}
                        required
                        disabled={busy}
                        error={distErrors['riceKgText']}
                      />
                    ) : null}
                  </div>

                  <div className="actions">
                    <button type="submit" className="button-primary" disabled={busy}>
                      {busy
                        ? t("Menyimpan...", "Saving...")
                        : editingDist === null
                          ? t("Simpan Distribusi", "Save distribution")
                          : t("Simpan Perubahan", "Save changes")}
                    </button>
                    <button
                      type="button"
                      className="button-secondary"
                      disabled={busy}
                      onClick={() => {
                        setDistFormOpen(false);
                        setEditingDist(null);
                        setDistAlert(null);
                        setDistErrors({});
                      }}
                    > {t("Batal", "Cancel")} </button>
                  </div>
                </form>
              </div>
            ) : null}

            {distributions.length === 0 ? (
              <p className="muted">{t("Belum ada catatan distribusi zakat pada periode ini.", "No distributions yet.")}</p>
            ) : (
              <ul className="hub-list">
                {distributions.map((dist) => {
                  const mustahik = mustahikById.get(dist.mustahikId);
                  return (
                    <li key={dist.id} className="seasonal-list-row">
                      <div className="seasonal-row-head">
                        <div className="entry-badges">
                          <span className={zakatDistBadgeClass(dist.status)}>
                            {zakatDistributionStatusLabel(dist.status)}
                          </span>
                          {mustahik !== undefined ? (
                            <span className="entry-badge entry-badge-neutral">
                              {asnafLabel(mustahik.asnaf)}
                            </span>
                          ) : null}
                          <span className="entry-badge entry-badge-neutral">
                            {formatDate(dist.date)}
                          </span>
                        </div>
                        <span className="seasonal-row-amount tabular-nums">
                          {formatZakatMoneyAndRice(dist.moneyAmount, dist.riceGrams)}
                        </span>
                      </div>
                      <p className="hub-row-title">{mustahik?.name ?? t("Mustahik", "Recipient")}</p>
                      {dist.distributedAt !== null ? (
                        <p className="hub-row-sub"> {t("Disalurkan:", "Distributed:")} {formatDateTime(dist.distributedAt, timeZone)}
                        </p>
                      ) : null}
                      {canWrite ? (
                        <div className="actions">
                          {dist.status === 'planned' ? (
                            <button
                              type="button"
                              className="button-secondary button-compact"
                              disabled={busy || !isPeriodOpen}
                              onClick={() => {
                                void handleQuickMarkDistributed(dist);
                              }}
                            > {t("Tandai Disalurkan", "Mark as distributed")} </button>
                          ) : null}
                          <button
                            type="button"
                            className="button-secondary button-compact"
                            disabled={busy || !isPeriodOpen}
                            onClick={() => {
                              setEditingDist(dist);
                              setDistForm(zakatDistributionFormFromItem(dist));
                              setDistAlert(null);
                              setDistErrors({});
                              setDistFormOpen(true);
                            }}
                          > {t("Ubah", "Edit")} </button>
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </>
      ) : null}

      {overDistPending !== null ? (
        <ConfirmDialog
          title={t("Distribusi Melebihi Penerimaan?", "Distribution exceeds receipts?")}
          confirmLabel={t("Ya, Tetap Simpan", "Yes, save anyway")}
          destructive
          onConfirm={() => {
            void handleConfirmOverDistribution();
          }}
          onCancel={() => {
            setOverDistPending(null);
          }}
        >
          <p>{overDistPending.message}</p>
          <p className="field-hint"> {t("Konfirmasi ini hanya membolehkan pencatatan melebihi total penerimaan zakat periode ini tanpa mengubah saldo kas operasional masjid.", "This confirmation permits recording an excess distribution only. It does not transfer money.")} </p>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
