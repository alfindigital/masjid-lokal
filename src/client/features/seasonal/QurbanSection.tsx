import { useEffect, useId, useMemo, useState, type SubmitEvent } from 'react';
import { formatRupiahInput } from '../../../domain/calculator';
import type { TimeZone } from '../../../domain/model';
import {
  defaultMaxSharesForSpecies,
  qurbanAnimalStatusLabel,
  qurbanPaymentStatusLabel,
  qurbanSpeciesLabel,
  type QurbanAnimalStatus,
  type QurbanPaymentStatus,
  type QurbanSpecies,
} from '../../../domain/seasonal';
import type {
  ApiError,
  QurbanDistributionDto,
  QurbanParticipantDto,
} from '../../../shared/contracts';
import {
  apiClient,
  type QurbanAnimalWithParticipantsDto,
  type QurbanPeriodWithSummaryDto,
} from '../../api/client';
import { StatusBanner } from '../../ui/StatusBanner';
import { FormAlert, SelectField, TextField, type SelectOption } from '../../ui/fields';
import { formatDate, formatDateTime, formatRupiah, todayIn } from '../../ui/format';
import { buildAlertItems, formatLiveAmountText } from '../ledger/ledger-helpers';
import {
  buildCreateQurbanAnimalPayload,
  buildCreateQurbanParticipantPayload,
  buildUpdateQurbanAnimalPayload,
  buildUpdateQurbanParticipantPayload,
  canAddParticipantToAnimal,
  classifySeasonalMutationError,
  emptyQurbanAnimalForm,
  emptyQurbanDistributionForm,
  emptyQurbanParticipantForm,
  emptyQurbanPeriodForm,
  isAnimalFull,
  mapSeasonalFieldErrors,
  QURBAN_ANIMAL_STATUS_OPTIONS,
  QURBAN_PAYMENT_STATUS_OPTIONS,
  QURBAN_SPECIES_OPTIONS,
  qurbanAnimalBadgeClass,
  qurbanAnimalFormFromItem,
  qurbanParticipantFormFromItem,
  qurbanPaymentBadgeClass,
  resolveScopedSnapshotView,
  resolveSelectedPeriodId,
  seasonalPeriodBadgeClass,
  seasonalPeriodStatusLabel,
  validateQurbanAnimalForm,
  validateQurbanDistributionForm,
  validateQurbanParticipantForm,
  validateQurbanPeriodForm,
  type QurbanAnimalFormState,
  type QurbanDistributionFormState,
  type QurbanParticipantFormState,
  type QurbanPeriodFormState,
  type ScopedLoadState,
  type ScopedReadySnapshot,
} from './seasonal-helpers';

interface QurbanSectionProps {
  masjidId: string;
  timeZone: TimeZone;
  canWrite: boolean;
}

interface QurbanPeriodDetailSnapshot {
  animals: QurbanAnimalWithParticipantsDto[];
  distributions: QurbanDistributionDto[];
}

type PeriodsLoadState = ScopedLoadState<QurbanPeriodWithSummaryDto[]>;
type DetailLoadState = ScopedLoadState<QurbanPeriodDetailSnapshot>;

function formatDistributionTimestamp(value: string, timeZone: TimeZone): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return formatDate(value);
  }
  return formatDateTime(value, timeZone);
}

export function QurbanSection({ masjidId, timeZone, canWrite }: QurbanSectionProps) {
  const prefix = useId();
  const today = todayIn(timeZone);

  const [periodsTick, setPeriodsTick] = useState(0);
  const [periodsState, setPeriodsState] = useState<PeriodsLoadState | null>(null);
  const [lastReadyPeriods, setLastReadyPeriods] = useState<
    ScopedReadySnapshot<QurbanPeriodWithSummaryDto[]> | null
  >(null);
  const [selectedPeriodId, setSelectedPeriodId] = useState<string | null>(null);

  const [detailTick, setDetailTick] = useState(0);
  const [detailState, setDetailState] = useState<DetailLoadState | null>(null);
  const [lastReadyDetail, setLastReadyDetail] = useState<
    ScopedReadySnapshot<QurbanPeriodDetailSnapshot> | null
  >(null);

  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Period create form
  const [periodFormOpen, setPeriodFormOpen] = useState(false);
  const [periodForm, setPeriodForm] = useState<QurbanPeriodFormState>(() =>
    emptyQurbanPeriodForm(today),
  );
  const [periodAlert, setPeriodAlert] = useState<string | null>(null);
  const [periodErrors, setPeriodErrors] = useState<Record<string, string>>({});

  // Animal create/edit form
  const [animalFormOpen, setAnimalFormOpen] = useState(false);
  const [editingAnimal, setEditingAnimal] = useState<QurbanAnimalWithParticipantsDto | null>(null);
  const [animalForm, setAnimalForm] = useState<QurbanAnimalFormState>(() =>
    emptyQurbanAnimalForm(),
  );
  const [animalAlert, setAnimalAlert] = useState<string | null>(null);
  const [animalErrors, setAnimalErrors] = useState<Record<string, string>>({});

  // Participant create/edit form
  const [participantFormOpen, setParticipantFormOpen] = useState(false);
  const [participantHostAnimalId, setParticipantHostAnimalId] = useState<string | null>(null);
  const [editingParticipant, setEditingParticipant] = useState<QurbanParticipantDto | null>(null);
  const [participantForm, setParticipantForm] = useState<QurbanParticipantFormState>(() =>
    emptyQurbanParticipantForm(''),
  );
  const [participantAlert, setParticipantAlert] = useState<string | null>(null);
  const [participantErrors, setParticipantErrors] = useState<Record<string, string>>({});

  // Meat packet distribution form
  const [distFormOpen, setDistFormOpen] = useState(false);
  const [distForm, setDistForm] = useState<QurbanDistributionFormState>(() =>
    emptyQurbanDistributionForm(today),
  );
  const [distAlert, setDistAlert] = useState<string | null>(null);
  const [distErrors, setDistErrors] = useState<Record<string, string>>({});

  const periodsScopeKey = masjidId;
  const periodsRequestKey = `${masjidId}:qp:${String(periodsTick)}`;

  useEffect(() => {
    let active = true;
    void apiClient.listQurbanPeriods(masjidId).then((res) => {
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
    activePeriodId === null ? '' : `${masjidId}:qd:${activePeriodId}:${String(detailTick)}`;

  useEffect(() => {
    if (activePeriodId === null || detailScopeKey === null) return undefined;
    let active = true;
    const currentKey = detailRequestKey;
    const currentScopeKey = detailScopeKey;
    const periodId = activePeriodId;

    void Promise.all([
      apiClient.listQurbanAnimals(masjidId, { periodId }),
      apiClient.listQurbanDistributions(masjidId, { periodId }),
    ]).then(([animalsRes, distRes]) => {
      if (!active) return;
      if (!animalsRes.ok) {
        setDetailState({
          key: currentKey,
          status: 'error',
          errorMessage: animalsRes.error.message,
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
      const nextDetail: QurbanPeriodDetailSnapshot = {
        animals: animalsRes.data,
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
        label: `${p.title} (${String(p.year)}) - ${p.status === 'open' ? 'Dibuka' : 'Ditutup'}`,
      })),
    [periods],
  );

  const animals = useMemo(() => detailView.readyData?.animals ?? [], [detailView.readyData]);
  const distributions = useMemo(
    () => detailView.readyData?.distributions ?? [],
    [detailView.readyData],
  );

  const paidParticipantCount = useMemo(
    () =>
      animals.reduce(
        (sum, animal) =>
          sum + animal.participants.filter((p) => p.paymentStatus === 'paid').length,
        0,
      ),
    [animals],
  );

  const animalSelectOptions = useMemo<SelectOption[]>(
    () =>
      animals.map((animal) => ({
        value: animal.id,
        label: `${animal.code} (${qurbanSpeciesLabel(animal.species)}, ${String(animal.participantCount)}/${String(animal.maxShares)})`,
      })),
    [animals],
  );

  const selectedParticipantAnimal = useMemo(
    () => animals.find((a) => a.id === participantForm.animalId) ?? null,
    [animals, participantForm.animalId],
  );

  function closeItemForms() {
    setAnimalFormOpen(false);
    setEditingAnimal(null);
    setAnimalAlert(null);
    setAnimalErrors({});

    setParticipantFormOpen(false);
    setParticipantHostAnimalId(null);
    setEditingParticipant(null);
    setParticipantAlert(null);
    setParticipantErrors({});

    setDistFormOpen(false);
    setDistAlert(null);
    setDistErrors({});
  }

  function refreshQurbanData() {
    setPeriodsTick((c) => c + 1);
    setDetailTick((c) => c + 1);
  }

  function handleQurbanItemError(
    error: ApiError,
    options: {
      hasOpenForm: boolean;
      setAlert?: (msg: string | null) => void;
      setErrors?: (errs: Record<string, string>) => void;
      alwaysRefreshOnError?: boolean;
    },
  ) {
    const outcome = classifySeasonalMutationError(error, {
      hasOpenForm: options.hasOpenForm,
      ...(options.alwaysRefreshOnError === true ? { alwaysRefreshOnError: true } : {}),
    });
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
      refreshQurbanData();
    }
  }

  async function handleCreatePeriod(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canWrite || busy) return;

    const validated = validateQurbanPeriodForm(periodForm);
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
      const res = await apiClient.createQurbanPeriod(masjidId, validated.value);
      if (!res.ok) {
        setPeriodAlert(res.error.message);
        setPeriodErrors(mapSeasonalFieldErrors(res.error.fieldErrors));
        return;
      }
      setPeriodFormOpen(false);
      setPeriodForm(emptyQurbanPeriodForm(today));
      closeItemForms();
      setSelectedPeriodId(res.data.id);
      setStatusBanner(`Periode kurban "${res.data.title}" berhasil dibuat.`);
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
      const res = await apiClient.updateQurbanPeriod(masjidId, selectedPeriod.id, {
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
      refreshQurbanData();
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmitAnimal(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canMutatePeriod || busy) return;

    const validated = validateQurbanAnimalForm(animalForm);
    if (!validated.ok) {
      setAnimalAlert(validated.message);
      setAnimalErrors(validated.fieldErrors);
      return;
    }

    if (editingAnimal === null) {
      setBusy(true);
      setAnimalAlert(null);
      setAnimalErrors({});
      setStatusBanner(null);
      setErrorBanner(null);
      try {
        const res = await apiClient.createQurbanAnimal(
          masjidId,
          buildCreateQurbanAnimalPayload(selectedPeriod.id, validated.value),
        );
        if (!res.ok) {
          handleQurbanItemError(res.error, {
            hasOpenForm: true,
            setAlert: setAnimalAlert,
            setErrors: setAnimalErrors,
          });
          return;
        }
        setAnimalFormOpen(false);
        setAnimalForm(emptyQurbanAnimalForm());
        setStatusBanner(`Hewan kurban "${res.data.code}" berhasil ditambahkan.`);
        refreshQurbanData();
      } finally {
        setBusy(false);
      }
      return;
    }

    const patch = buildUpdateQurbanAnimalPayload(editingAnimal, validated.value);
    if (Object.keys(patch).length === 0) {
      setAnimalErrors({});
      setAnimalAlert('Belum ada perubahan data hewan kurban yang dilakukan.');
      return;
    }

    setBusy(true);
    setAnimalAlert(null);
    setAnimalErrors({});
    setStatusBanner(null);
    setErrorBanner(null);
    try {
      const res = await apiClient.updateQurbanAnimal(masjidId, editingAnimal.id, patch);
      if (!res.ok) {
        handleQurbanItemError(res.error, {
          hasOpenForm: true,
          setAlert: setAnimalAlert,
          setErrors: setAnimalErrors,
        });
        return;
      }
      setAnimalFormOpen(false);
      setEditingAnimal(null);
      setStatusBanner(`Data hewan "${res.data.code}" berhasil diperbarui.`);
      refreshQurbanData();
    } finally {
      setBusy(false);
    }
  }

  async function handleChangeAnimalStatus(
    animal: QurbanAnimalWithParticipantsDto,
    nextStatus: QurbanAnimalStatus,
  ) {
    if (!canMutatePeriod || busy || nextStatus === animal.status) return;

    setBusy(true);
    setStatusBanner(null);
    setErrorBanner(null);
    try {
      const res = await apiClient.updateQurbanAnimal(masjidId, animal.id, { status: nextStatus });
      if (!res.ok) {
        handleQurbanItemError(res.error, {
          hasOpenForm: false,
          alwaysRefreshOnError: true,
        });
        return;
      }
      setStatusBanner(
        `Status hewan ${res.data.code} diubah menjadi ${qurbanAnimalStatusLabel(res.data.status)}.`,
      );
      refreshQurbanData();
    } finally {
      setBusy(false);
    }
  }

  function openAddParticipantForAnimal(animal: QurbanAnimalWithParticipantsDto) {
    if (!canMutatePeriod || busy) return;
    setEditingParticipant(null);
    setParticipantHostAnimalId(animal.id);
    setParticipantForm(emptyQurbanParticipantForm(animal.id));
    setParticipantAlert(null);
    setParticipantErrors({});
    setParticipantFormOpen(true);
  }

  async function handleSubmitParticipant(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canMutatePeriod || busy) return;

    const validated = validateQurbanParticipantForm(participantForm);
    if (!validated.ok) {
      setParticipantAlert(validated.message);
      setParticipantErrors(validated.fieldErrors);
      return;
    }

    if (editingParticipant === null) {
      setBusy(true);
      setParticipantAlert(null);
      setParticipantErrors({});
      setStatusBanner(null);
      setErrorBanner(null);
      try {
        const res = await apiClient.createQurbanParticipant(
          masjidId,
          buildCreateQurbanParticipantPayload(validated.value),
        );
        if (!res.ok) {
          handleQurbanItemError(res.error, {
            hasOpenForm: true,
            setAlert: setParticipantAlert,
            setErrors: setParticipantErrors,
          });
          return;
        }
        setParticipantFormOpen(false);
        setParticipantHostAnimalId(null);
        setParticipantForm(emptyQurbanParticipantForm(''));
        setStatusBanner(`Peserta "${res.data.participantName}" berhasil didaftarkan.`);
        refreshQurbanData();
      } finally {
        setBusy(false);
      }
      return;
    }

    const patch = buildUpdateQurbanParticipantPayload(editingParticipant, validated.value);
    if (Object.keys(patch).length === 0) {
      setParticipantErrors({});
      setParticipantAlert('Belum ada perubahan data peserta kurban yang dilakukan.');
      return;
    }

    setBusy(true);
    setParticipantAlert(null);
    setParticipantErrors({});
    setStatusBanner(null);
    setErrorBanner(null);
    try {
      const res = await apiClient.updateQurbanParticipant(
        masjidId,
        editingParticipant.id,
        patch,
      );
      if (!res.ok) {
        handleQurbanItemError(res.error, {
          hasOpenForm: true,
          setAlert: setParticipantAlert,
          setErrors: setParticipantErrors,
        });
        return;
      }
      setParticipantFormOpen(false);
      setParticipantHostAnimalId(null);
      setEditingParticipant(null);
      setStatusBanner(`Data peserta "${res.data.participantName}" berhasil diperbarui.`);
      refreshQurbanData();
    } finally {
      setBusy(false);
    }
  }

  async function handleQuickPaymentStatus(
    participant: QurbanParticipantDto,
    nextStatus: QurbanPaymentStatus,
  ) {
    if (!canMutatePeriod || busy || participant.paymentStatus === nextStatus) return;

    setBusy(true);
    setStatusBanner(null);
    setErrorBanner(null);
    try {
      const res = await apiClient.updateQurbanParticipant(masjidId, participant.id, {
        paymentStatus: nextStatus,
      });
      if (!res.ok) {
        handleQurbanItemError(res.error, { hasOpenForm: false });
        return;
      }
      setStatusBanner(
        `Status pembayaran ${res.data.participantName} diubah menjadi ${qurbanPaymentStatusLabel(res.data.paymentStatus)}.`,
      );
      refreshQurbanData();
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmitDistribution(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canMutatePeriod || busy) return;

    const validated = validateQurbanDistributionForm(distForm, selectedPeriod.id);
    if (!validated.ok) {
      setDistAlert(validated.message);
      setDistErrors(validated.fieldErrors);
      return;
    }

    setBusy(true);
    setDistAlert(null);
    setDistErrors({});
    setStatusBanner(null);
    setErrorBanner(null);

    try {
      const res = await apiClient.createQurbanDistribution(masjidId, validated.value);
      if (!res.ok) {
        handleQurbanItemError(res.error, {
          hasOpenForm: true,
          setAlert: setDistAlert,
          setErrors: setDistErrors,
        });
        return;
      }
      setDistFormOpen(false);
      setDistForm(emptyQurbanDistributionForm(today));
      setStatusBanner(
        `Distribusi ${String(res.data.packetCount)} kantong daging untuk "${res.data.recipientGroup}" tercatat.`,
      );
      refreshQurbanData();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="data-stack">
      <StatusBanner tone="success" message={statusBanner} />
      <StatusBanner tone="danger" message={errorBanner} />

      <section className="panel" aria-label="Periode kurban">
        <div className="hub-page-head">
          <div>
            <h3>Periode Kurban</h3>
            <p className="muted">
              Kelola hewan kurban (sapi maksimal 7 bagian, kambing/domba 1 bagian), peserta, dan
              distribusi daging.
            </p>
          </div>
          {canWrite && !periodFormOpen ? (
            <button
              type="button"
              className="button-primary button-compact-primary"
              disabled={busy}
              onClick={() => {
                setPeriodForm(emptyQurbanPeriodForm(today));
                setPeriodAlert(null);
                setPeriodErrors({});
                setPeriodFormOpen(true);
              }}
            >
              + Buat Periode Kurban
            </button>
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
              >
                Muat ulang periode
              </button>
            </div>
          </>
        ) : null}

        {periodsView.isInitialLoading ? (
          <p className="muted" aria-live="polite">
            Memuat periode kurban...
          </p>
        ) : null}

        {periodsView.readyData !== null ? (
          periods.length === 0 ? (
            <>
              <p className="muted">
                Belum ada periode kurban. Buat periode baru (misalnya Iduladha 1448H) untuk mulai
                mencatat hewan dan peserta kurban.
              </p>
              {periodsView.isRefreshing ? (
                <p className="muted" role="status" aria-live="polite">
                  Memperbarui daftar periode...
                </p>
              ) : null}
            </>
          ) : (
            <>
              <SelectField
                id={`${prefix}-qurban-period`}
                label="Pilih periode kurban"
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
                  <span className={seasonalPeriodBadgeClass(selectedPeriod.status)}>
                    {seasonalPeriodStatusLabel(selectedPeriod.status)}
                  </span>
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
                        ? 'Tutup Periode Kurban'
                        : 'Buka Kembali Periode'}
                    </button>
                  ) : null}
                </div>
              ) : null}
            </>
          )
        ) : null}

        {canWrite && periodFormOpen ? (
          <div className="form-section-box" role="region" aria-label="Formulir periode kurban baru">
            <h4>Buat Periode Kurban Baru</h4>
            <FormAlert
              message={periodAlert}
              items={buildAlertItems(`${prefix}-qp`, periodErrors)}
            />
            <form className="form" noValidate onSubmit={(e) => void handleCreatePeriod(e)}>
              <div className="field-row">
                <TextField
                  id={`${prefix}-qp-title`}
                  label="Judul periode kurban"
                  value={periodForm.title}
                  onChange={(val) => {
                    setPeriodForm((prev) => ({ ...prev, title: val }));
                  }}
                  placeholder="Contoh: Iduladha 1448H"
                  required
                  disabled={busy}
                  error={periodErrors['title']}
                />
                <TextField
                  id={`${prefix}-qp-year`}
                  label="Tahun Masehi"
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

              <div className="actions">
                <button type="submit" className="button-primary" disabled={busy}>
                  {busy ? 'Menyimpan...' : 'Simpan Periode'}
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
                >
                  Batal
                </button>
              </div>
            </form>
          </div>
        ) : null}
      </section>

      {selectedPeriod?.status === 'closed' ? (
        <StatusBanner
          tone="warning"
          message="Periode kurban ini sudah ditutup. Form tambah dan ubah data hewan, peserta, serta distribusi dinonaktifkan sampai periode dibuka kembali."
        />
      ) : null}

      {selectedPeriod !== null ? (
        <section className="panel" aria-label="Ringkasan periode kurban">
          <div className="seasonal-row-head">
            <h3>Ringkasan {selectedPeriod.title}</h3>
            {isRefreshing ? (
              <span className="muted" role="status" aria-live="polite">
                Memperbarui data...
              </span>
            ) : null}
          </div>
          <div className="summary-stats">
            <div className="stat-card seasonal-stat-card">
              <span className="stat-label">Jumlah Hewan</span>
              <span className="stat-value tabular-nums">
                {String(selectedPeriod.summary.animalCount)} ekor
              </span>
              <span className="hub-row-sub tabular-nums">
                {String(selectedPeriod.summary.cowCount)} sapi ·{' '}
                {String(selectedPeriod.summary.goatSheepCount)} kambing/domba
              </span>
            </div>

            <div className="stat-card seasonal-stat-card">
              <span className="stat-label">Peserta & Lunas</span>
              <span className="stat-value tabular-nums">
                {String(selectedPeriod.summary.participantCount)} /{' '}
                {String(selectedPeriod.summary.totalSharesMax)} bagian
              </span>
              <span className="hub-row-sub tabular-nums">
                {detailView.readyData !== null
                  ? `${String(paidParticipantCount)} peserta lunas`
                  : 'Memuat rincian peserta...'}
              </span>
            </div>

            <div className="stat-card seasonal-stat-card">
              <span className="stat-label">Total Setoran Peserta</span>
              <span className="stat-value stat-income tabular-nums">
                {formatRupiah(selectedPeriod.summary.totalPaidAmount)}
              </span>
            </div>

            <div className="stat-card seasonal-stat-card">
              <span className="stat-label">Kantong Daging</span>
              <span className="stat-value tabular-nums">
                {String(selectedPeriod.summary.totalPackets)} kantong
              </span>
              <span className="hub-row-sub tabular-nums">
                {detailView.readyData !== null
                  ? `${String(distributions.length)} penyaluran tercatat`
                  : 'Memuat rincian penyaluran...'}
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
            >
              Muat ulang data kurban
            </button>
          </div>
        </section>
      ) : null}

      {selectedPeriod !== null && detailView.isInitialLoading ? (
        <section className="panel" aria-live="polite">
          <p className="muted">Memuat daftar hewan, peserta, dan distribusi kurban...</p>
        </section>
      ) : null}

      {selectedPeriod !== null && detailView.readyData !== null ? (
        <>
          {/* 1. Hewan & Peserta Kurban */}
          <section className="panel" aria-label="Hewan dan peserta kurban">
            <div className="hub-page-head">
              <div>
                <h3>Hewan & Peserta Kurban</h3>
                <p className="muted tabular-nums">
                  {String(animals.length)} hewan · identitas peserta tetap privat
                </p>
              </div>
              {canWrite && !animalFormOpen ? (
                <button
                  type="button"
                  className="button-primary button-compact-primary"
                  disabled={busy || !isPeriodOpen}
                  onClick={() => {
                    setEditingAnimal(null);
                    setAnimalForm(emptyQurbanAnimalForm());
                    setAnimalAlert(null);
                    setAnimalErrors({});
                    setAnimalFormOpen(true);
                  }}
                >
                  + Tambah Hewan
                </button>
              ) : null}
            </div>

            {canMutatePeriod && animalFormOpen ? (
              <div className="form-section-box" role="region" aria-label="Formulir hewan kurban">
                <h4>
                  {editingAnimal === null ? 'Tambah Hewan Kurban Baru' : 'Ubah Data Hewan Kurban'}
                </h4>
                <FormAlert
                  message={animalAlert}
                  items={buildAlertItems(`${prefix}-qa`, animalErrors)}
                />
                <form className="form" noValidate onSubmit={(e) => void handleSubmitAnimal(e)}>
                  <div className="field-row">
                    <TextField
                      id={`${prefix}-qa-code`}
                      label="Kode hewan"
                      value={animalForm.code}
                      onChange={(val) => {
                        setAnimalForm((prev) => ({ ...prev, code: val }));
                      }}
                      placeholder="Contoh: SAPI-01"
                      required
                      disabled={busy}
                      error={animalErrors['code']}
                    />
                    <SelectField
                      id={`${prefix}-qa-species`}
                      label="Jenis hewan"
                      value={animalForm.species}
                      options={QURBAN_SPECIES_OPTIONS}
                      disabled={busy || editingAnimal !== null}
                      onChange={(val) => {
                        const species = val as QurbanSpecies;
                        setAnimalForm((prev) => ({
                          ...prev,
                          species,
                          maxShares: String(defaultMaxSharesForSpecies(species)),
                        }));
                      }}
                      error={animalErrors['species']}
                    />
                  </div>

                  <div className="field-row">
                    <TextField
                      id={`${prefix}-qa-maxShares`}
                      label="Kuota peserta (bagian)"
                      value={animalForm.maxShares}
                      inputMode="numeric"
                      onChange={(val) => {
                        setAnimalForm((prev) => ({ ...prev, maxShares: val }));
                      }}
                      hint={
                        animalForm.species === 'cow'
                          ? 'Sapi maksimal 7 bagian.'
                          : 'Kambing dan domba wajib 1 bagian.'
                      }
                      required
                      disabled={busy || animalForm.species !== 'cow'}
                      error={animalErrors['maxShares']}
                    />
                    <TextField
                      id={`${prefix}-qa-pricePerShareText`}
                      label="Iuran per bagian (Rp, opsional)"
                      value={animalForm.pricePerShareText}
                      inputMode="numeric"
                      onChange={(val) => {
                        setAnimalForm((prev) => ({
                          ...prev,
                          pricePerShareText: formatLiveAmountText(val),
                        }));
                      }}
                      placeholder="3.000.000"
                      disabled={busy}
                      error={animalErrors['pricePerShareText']}
                    />
                  </div>

                  <TextField
                    id={`${prefix}-qa-notes`}
                    label="Catatan hewan (opsional)"
                    value={animalForm.notes}
                    onChange={(val) => {
                      setAnimalForm((prev) => ({ ...prev, notes: val }));
                    }}
                    multiline
                    disabled={busy}
                    error={animalErrors['notes']}
                  />

                  <div className="actions">
                    <button type="submit" className="button-primary" disabled={busy}>
                      {busy
                        ? 'Menyimpan...'
                        : editingAnimal === null
                          ? 'Simpan Hewan'
                          : 'Simpan Perubahan'}
                    </button>
                    <button
                      type="button"
                      className="button-secondary"
                      disabled={busy}
                      onClick={() => {
                        setAnimalFormOpen(false);
                        setEditingAnimal(null);
                        setAnimalAlert(null);
                        setAnimalErrors({});
                      }}
                    >
                      Batal
                    </button>
                  </div>
                </form>
              </div>
            ) : null}

            {animals.length === 0 ? (
              <p className="muted">Belum ada hewan kurban pada periode ini.</p>
            ) : (
              <div className="data-stack">
                {animals.map((animal) => {
                  const full = isAnimalFull(animal);
                  const canAddParticipant = canAddParticipantToAnimal(
                    animal,
                    selectedPeriod.status,
                  );
                  const showParticipantFormHere =
                    canMutatePeriod &&
                    participantFormOpen &&
                    participantHostAnimalId === animal.id;

                  return (
                    <article
                      key={animal.id}
                      className="seasonal-animal-card"
                      aria-label={`Hewan ${animal.code}`}
                    >
                      <div className="seasonal-row-head">
                        <div className="entry-badges">
                          <span className="entry-badge entry-badge-neutral inventory-code">
                            {animal.code}
                          </span>
                          <span className="entry-badge entry-badge-neutral">
                            {qurbanSpeciesLabel(animal.species)}
                          </span>
                          <span className={qurbanAnimalBadgeClass(animal.status)}>
                            {qurbanAnimalStatusLabel(animal.status)}
                          </span>
                        </div>
                        <span className="seasonal-quota-label tabular-nums">
                          {String(animal.participantCount)} / {String(animal.maxShares)}
                        </span>
                      </div>

                      <progress
                        className="target-progress"
                        max={animal.maxShares}
                        value={Math.min(animal.participantCount, animal.maxShares)}
                        aria-label={`Kuota peserta ${animal.code}`}
                      />

                      <div className="target-mini-meta">
                        <span className="tabular-nums">
                          {animal.pricePerShare > 0
                            ? `Iuran per bagian: ${formatRupiah(animal.pricePerShare)}`
                            : 'Iuran per bagian belum ditentukan'}
                        </span>
                        <span className="tabular-nums">
                          {full
                            ? 'Kuota penuh'
                            : `Sisa ${String(Math.max(0, animal.maxShares - animal.participantCount))} bagian`}
                        </span>
                      </div>

                      {animal.notes.trim() !== '' ? (
                        <p className="entry-row-internal">Catatan: {animal.notes}</p>
                      ) : null}

                      {canWrite ? (
                        <div className="seasonal-animal-controls">
                          <div className="actions">
                            <button
                              type="button"
                              className="button-secondary button-compact"
                              disabled={busy || !canAddParticipant}
                              onClick={() => {
                                openAddParticipantForAnimal(animal);
                              }}
                            >
                              + Tambah Peserta
                            </button>
                            <button
                              type="button"
                              className="button-secondary button-compact"
                              disabled={busy || !isPeriodOpen}
                              onClick={() => {
                                setEditingAnimal(animal);
                                setAnimalForm(qurbanAnimalFormFromItem(animal));
                                setAnimalAlert(null);
                                setAnimalErrors({});
                                setAnimalFormOpen(true);
                              }}
                            >
                              Ubah Hewan
                            </button>
                          </div>

                          <SelectField
                            id={`${prefix}-qa-status-${animal.id}`}
                            label={`Status ${animal.code}`}
                            value={animal.status}
                            options={QURBAN_ANIMAL_STATUS_OPTIONS}
                            disabled={busy || !isPeriodOpen}
                            onChange={(val) => {
                              void handleChangeAnimalStatus(animal, val as QurbanAnimalStatus);
                            }}
                          />
                        </div>
                      ) : null}

                      {showParticipantFormHere ? (
                        <div
                          className="form-section-box"
                          role="region"
                          aria-label="Formulir peserta kurban"
                        >
                          <h4>
                            {editingParticipant === null
                              ? `Tambah Peserta (${animal.code})`
                              : `Ubah Peserta (${animal.code})`}
                          </h4>
                          <FormAlert
                            message={participantAlert}
                            items={buildAlertItems(`${prefix}-qpar`, participantErrors)}
                          />
                          <form
                            className="form"
                            noValidate
                            onSubmit={(e) => void handleSubmitParticipant(e)}
                          >
                            {editingParticipant === null ? (
                              <SelectField
                                id={`${prefix}-qpar-animalId`}
                                label="Hewan kurban"
                                value={participantForm.animalId}
                                options={animalSelectOptions}
                                onChange={(val) => {
                                  setParticipantForm((prev) => ({ ...prev, animalId: val }));
                                }}
                                disabled={busy}
                                error={participantErrors['animalId']}
                              />
                            ) : null}

                            <div className="field-row">
                              <TextField
                                id={`${prefix}-qpar-participantName`}
                                label="Nama peserta (mudhohi)"
                                value={participantForm.participantName}
                                onChange={(val) => {
                                  setParticipantForm((prev) => ({
                                    ...prev,
                                    participantName: val,
                                  }));
                                }}
                                placeholder="Contoh: Bapak Budi"
                                required
                                disabled={busy}
                                error={participantErrors['participantName']}
                              />
                              <TextField
                                id={`${prefix}-qpar-onBehalfOf`}
                                label="Atas nama (opsional)"
                                value={participantForm.onBehalfOf}
                                onChange={(val) => {
                                  setParticipantForm((prev) => ({ ...prev, onBehalfOf: val }));
                                }}
                                placeholder="Contoh: Keluarga Bapak Budi"
                                disabled={busy}
                                error={participantErrors['onBehalfOf']}
                              />
                            </div>

                            <div className="field-row">
                              <TextField
                                id={`${prefix}-qpar-paidAmountText`}
                                label="Nominal setoran (Rp)"
                                value={participantForm.paidAmountText}
                                inputMode="numeric"
                                onChange={(val) => {
                                  setParticipantForm((prev) => ({
                                    ...prev,
                                    paidAmountText: formatLiveAmountText(val),
                                  }));
                                }}
                                placeholder="0"
                                disabled={busy}
                                error={participantErrors['paidAmountText']}
                              />
                              <SelectField
                                id={`${prefix}-qpar-paymentStatus`}
                                label="Status pembayaran"
                                value={participantForm.paymentStatus}
                                options={QURBAN_PAYMENT_STATUS_OPTIONS}
                                onChange={(val) => {
                                  setParticipantForm((prev) => ({
                                    ...prev,
                                    paymentStatus: val as QurbanPaymentStatus,
                                  }));
                                }}
                                disabled={busy}
                                error={participantErrors['paymentStatus']}
                              />
                            </div>

                            {selectedParticipantAnimal !== null &&
                            selectedParticipantAnimal.pricePerShare > 0 ? (
                              <div className="seasonal-fitrah-helper">
                                <span className="field-hint tabular-nums">
                                  Iuran standar hewan {selectedParticipantAnimal.code}:{' '}
                                  {formatRupiah(selectedParticipantAnimal.pricePerShare)}
                                </span>
                                <button
                                  type="button"
                                  className="button-secondary button-compact"
                                  disabled={busy}
                                  onClick={() => {
                                    setParticipantForm((prev) => ({
                                      ...prev,
                                      paidAmountText: formatRupiahInput(
                                        String(selectedParticipantAnimal.pricePerShare),
                                      ),
                                      paymentStatus: 'paid',
                                    }));
                                  }}
                                >
                                  Isi Lunas ({formatRupiah(selectedParticipantAnimal.pricePerShare)})
                                </button>
                              </div>
                            ) : null}

                            <div className="actions">
                              <button type="submit" className="button-primary" disabled={busy}>
                                {busy
                                  ? 'Menyimpan...'
                                  : editingParticipant === null
                                    ? 'Simpan Peserta'
                                    : 'Simpan Perubahan'}
                              </button>
                              <button
                                type="button"
                                className="button-secondary"
                                disabled={busy}
                                onClick={() => {
                                  setParticipantFormOpen(false);
                                  setParticipantHostAnimalId(null);
                                  setEditingParticipant(null);
                                  setParticipantAlert(null);
                                  setParticipantErrors({});
                                }}
                              >
                                Batal
                              </button>
                            </div>
                          </form>
                        </div>
                      ) : null}

                      <div className="seasonal-participants-wrap">
                        <p className="section-label">
                          Daftar Peserta ({String(animal.participants.length)})
                        </p>
                        {animal.participants.length === 0 ? (
                          <p className="muted">Belum ada peserta terdaftar pada hewan ini.</p>
                        ) : (
                          <ul className="hub-list">
                            {animal.participants.map((participant) => (
                              <li key={participant.id} className="seasonal-participant-row">
                                <div className="seasonal-row-head">
                                  <div className="hub-row-main">
                                    <span className="hub-row-title">
                                      {participant.participantName}
                                    </span>
                                    {participant.onBehalfOf.trim() !== '' ? (
                                      <span className="hub-row-sub">
                                        a.n. {participant.onBehalfOf}
                                      </span>
                                    ) : null}
                                  </div>
                                  <div className="seasonal-participant-amount">
                                    <span
                                      className={qurbanPaymentBadgeClass(participant.paymentStatus)}
                                    >
                                      {qurbanPaymentStatusLabel(participant.paymentStatus)}
                                    </span>
                                    <span className="seasonal-row-amount tabular-nums">
                                      {formatRupiah(participant.paidAmount)}
                                    </span>
                                  </div>
                                </div>

                                {canWrite ? (
                                  <div className="seasonal-participant-actions">
                                    <div
                                      className="seasonal-status-pills"
                                      role="group"
                                      aria-label={`Ubah status pembayaran ${participant.participantName}`}
                                    >
                                      {QURBAN_PAYMENT_STATUS_OPTIONS.map((opt) => {
                                        const optStatus = opt.value as QurbanPaymentStatus;
                                        const active = participant.paymentStatus === optStatus;
                                        return (
                                          <button
                                            key={opt.value}
                                            type="button"
                                            className={`seasonal-pill-btn${
                                              active ? ' seasonal-pill-btn-active' : ''
                                            }`}
                                            aria-pressed={active}
                                            disabled={busy || !isPeriodOpen}
                                            onClick={() => {
                                              void handleQuickPaymentStatus(participant, optStatus);
                                            }}
                                          >
                                            {opt.label}
                                          </button>
                                        );
                                      })}
                                    </div>
                                    <button
                                      type="button"
                                      className="button-secondary button-compact"
                                      disabled={busy || !isPeriodOpen}
                                      onClick={() => {
                                        setEditingParticipant(participant);
                                        setParticipantHostAnimalId(animal.id);
                                        setParticipantForm(
                                          qurbanParticipantFormFromItem(participant),
                                        );
                                        setParticipantAlert(null);
                                        setParticipantErrors({});
                                        setParticipantFormOpen(true);
                                      }}
                                    >
                                      Ubah
                                    </button>
                                  </div>
                                ) : null}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          {/* 2. Distribusi Kantong Daging */}
          <section className="panel" aria-label="Distribusi kantong daging kurban">
            <div className="hub-page-head">
              <div>
                <h3>Distribusi Kantong Daging</h3>
                <p className="muted tabular-nums">
                  {String(selectedPeriod.summary.totalPackets)} kantong tersalurkan · daftar
                  penerima tetap privat
                </p>
              </div>
              {canWrite && !distFormOpen ? (
                <button
                  type="button"
                  className="button-primary button-compact-primary"
                  disabled={busy || !isPeriodOpen}
                  onClick={() => {
                    setDistForm(emptyQurbanDistributionForm(today));
                    setDistAlert(null);
                    setDistErrors({});
                    setDistFormOpen(true);
                  }}
                >
                  + Catat Distribusi Daging
                </button>
              ) : null}
            </div>

            {canMutatePeriod && distFormOpen ? (
              <div
                className="form-section-box"
                role="region"
                aria-label="Formulir distribusi kantong daging"
              >
                <h4>Catat Distribusi Kantong Daging</h4>
                <FormAlert
                  message={distAlert}
                  items={buildAlertItems(`${prefix}-qd`, distErrors)}
                />
                <form className="form" noValidate onSubmit={(e) => void handleSubmitDistribution(e)}>
                  <TextField
                    id={`${prefix}-qd-recipientGroup`}
                    label="Kelompok penerima"
                    value={distForm.recipientGroup}
                    onChange={(val) => {
                      setDistForm((prev) => ({ ...prev, recipientGroup: val }));
                    }}
                    placeholder="Contoh: Warga RT 02 / Panti Asuhan"
                    required
                    disabled={busy}
                    error={distErrors['recipientGroup']}
                  />

                  <div className="field-row">
                    <TextField
                      id={`${prefix}-qd-packetCount`}
                      label="Jumlah kantong"
                      value={distForm.packetCount}
                      inputMode="numeric"
                      onChange={(val) => {
                        setDistForm((prev) => ({ ...prev, packetCount: val }));
                      }}
                      placeholder="40"
                      required
                      disabled={busy}
                      error={distErrors['packetCount']}
                    />
                    <TextField
                      id={`${prefix}-qd-distributedAt`}
                      label="Tanggal distribusi"
                      type="date"
                      value={distForm.distributedAt}
                      onChange={(val) => {
                        setDistForm((prev) => ({ ...prev, distributedAt: val }));
                      }}
                      required
                      disabled={busy}
                      error={distErrors['distributedAt']}
                    />
                  </div>

                  <TextField
                    id={`${prefix}-qd-note`}
                    label="Catatan distribusi (opsional)"
                    value={distForm.note}
                    onChange={(val) => {
                      setDistForm((prev) => ({ ...prev, note: val }));
                    }}
                    multiline
                    disabled={busy}
                    error={distErrors['note']}
                  />

                  <div className="actions">
                    <button type="submit" className="button-primary" disabled={busy}>
                      {busy ? 'Menyimpan...' : 'Simpan Distribusi'}
                    </button>
                    <button
                      type="button"
                      className="button-secondary"
                      disabled={busy}
                      onClick={() => {
                        setDistFormOpen(false);
                        setDistAlert(null);
                        setDistErrors({});
                      }}
                    >
                      Batal
                    </button>
                  </div>
                </form>
              </div>
            ) : null}

            {distributions.length === 0 ? (
              <p className="muted">Belum ada catatan distribusi kantong daging pada periode ini.</p>
            ) : (
              <ul className="hub-list">
                {distributions.map((dist) => (
                  <li key={dist.id} className="seasonal-list-row">
                    <div className="seasonal-row-head">
                      <span className="entry-badge entry-badge-neutral">
                        {formatDistributionTimestamp(dist.distributedAt, timeZone)}
                      </span>
                      <span className="seasonal-row-amount tabular-nums">
                        {String(dist.packetCount)} kantong
                      </span>
                    </div>
                    <p className="hub-row-title">{dist.recipientGroup}</p>
                    {dist.note.trim() !== '' ? (
                      <p className="entry-row-internal">Catatan: {dist.note}</p>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      ) : null}
    </div>
  );
}
