import { useEffect, useId, useMemo, useState, type SubmitEvent } from 'react';
import type { LocalDate, TimeZone } from '../../../domain/model';
import { isLocalDate, textLength } from '../../../domain/primitives';
import {
  dayOfWeekLabel,
  isAnnouncementActiveOn,
  isFridayDate,
  isValidClockTime,
  pickUpcomingFridaySchedule,
} from '../../../domain/schedule';
import type {
  AnnouncementDto,
  FridayScheduleDto,
  RegularStudyDto,
  ReportResponseDto,
} from '../../../shared/contracts';
import { canPerform, type Role } from '../../../shared/rbac';
import { apiClient } from '../../api/client';
import { readReadCache } from '../../api/read-cache';
import { ConfirmDialog } from '../../ui/ConfirmDialog';
import { StatusBanner } from '../../ui/StatusBanner';
import { writeClipboard } from '../../ui/clipboard';
import { FormAlert, SelectField, TextField, type SelectOption } from '../../ui/fields';
import { formatDate, todayIn } from '../../ui/format';
import { CopyIcon } from '../../ui/icons';
import { buildAlertItems } from '../ledger/ledger-helpers';
import { CopyFallbackModal } from '../reports/CopyFallbackModal';
import { buildCombinedFridayWaText, nextUpcomingFriday } from './combined-friday-wa';

type ScheduleSubTab = 'friday' | 'studies' | 'announcements';

interface SchedulesPageProps {
  masjidId: string;
  masjidName: string;
  masjidCity: string;
  masjidSlug: string;
  publicEnabled: boolean;
  timeZone: TimeZone;
  role: Role;
  onSchedulesChanged?: (() => void) | undefined;
  onBack: () => void;
}

type SchedulesLoadState =
  | {
      key: string;
      status: 'ready';
      fridays: FridayScheduleDto[];
      studies: RegularStudyDto[];
      announcements: AnnouncementDto[];
    }
  | {
      key: string;
      status: 'error';
      errorMessage: string;
    };

type DeleteCandidate =
  | { kind: 'friday'; item: FridayScheduleDto }
  | { kind: 'study'; item: RegularStudyDto }
  | { kind: 'announcement'; item: AnnouncementDto };

interface FridayFormState {
  editingId: string | null;
  fridayDate: string;
  khatib: string;
  imam: string;
  muazin: string;
  bilal: string;
  topic: string;
  notes: string;
}

interface StudyFormState {
  editingId: string | null;
  title: string;
  dayOfWeek: string;
  startTime: string;
  speaker: string;
  location: string;
  isActive: boolean;
  notes: string;
}

interface AnnouncementFormState {
  editingId: string | null;
  title: string;
  body: string;
  startsAt: string;
  endsAt: string;
  showOnPublic: boolean;
}

const SUB_TABS: readonly { id: ScheduleSubTab; label: string }[] = [
  { id: 'friday', label: 'Jumat' },
  { id: 'studies', label: 'Kajian' },
  { id: 'announcements', label: 'Pengumuman' },
];

const DAY_OPTIONS: readonly SelectOption[] = [0, 1, 2, 3, 4, 5, 6].map((day) => ({
  value: String(day),
  label: dayOfWeekLabel(day),
}));

const PERSON_NAME_MAX = 120;
const TOPIC_MAX = 200;
const TITLE_MAX = 160;
const LOCATION_MAX = 160;
const BODY_MAX = 2000;
const NOTES_MAX = 500;

function emptyFridayForm(today: LocalDate): FridayFormState {
  return {
    editingId: null,
    fridayDate: nextUpcomingFriday(today),
    khatib: '',
    imam: '',
    muazin: '',
    bilal: '',
    topic: '',
    notes: '',
  };
}

function fridayFormFromItem(item: FridayScheduleDto): FridayFormState {
  return {
    editingId: item.id,
    fridayDate: item.fridayDate,
    khatib: item.khatib,
    imam: item.imam,
    muazin: item.muazin,
    bilal: item.bilal,
    topic: item.topic,
    notes: item.notes,
  };
}

function emptyStudyForm(): StudyFormState {
  return {
    editingId: null,
    title: '',
    dayOfWeek: '0',
    startTime: '05:30',
    speaker: '',
    location: '',
    isActive: true,
    notes: '',
  };
}

function studyFormFromItem(item: RegularStudyDto): StudyFormState {
  return {
    editingId: item.id,
    title: item.title,
    dayOfWeek: String(item.dayOfWeek),
    startTime: item.startTime,
    speaker: item.speaker,
    location: item.location,
    isActive: item.isActive,
    notes: item.notes,
  };
}

function emptyAnnouncementForm(today: LocalDate): AnnouncementFormState {
  return {
    editingId: null,
    title: '',
    body: '',
    startsAt: today,
    endsAt: '',
    showOnPublic: true,
  };
}

function announcementFormFromItem(item: AnnouncementDto): AnnouncementFormState {
  return {
    editingId: item.id,
    title: item.title,
    body: item.body,
    startsAt: item.startsAt,
    endsAt: item.endsAt ?? '',
    showOnPublic: item.showOnPublic,
  };
}

function announcementStatusBadge(
  ann: AnnouncementDto,
  today: LocalDate,
): { label: string; className: string } {
  if (ann.startsAt > today) {
    return { label: 'Terjadwal', className: 'entry-badge entry-badge-warning' };
  }
  if (ann.endsAt !== null && ann.endsAt < today) {
    return { label: 'Berakhir', className: 'entry-badge entry-badge-neutral' };
  }
  if (isAnnouncementActiveOn(ann, today)) {
    return { label: 'Aktif', className: 'entry-badge entry-badge-primary' };
  }
  return { label: 'Berakhir', className: 'entry-badge entry-badge-neutral' };
}

function groupStudiesByDay(
  studies: readonly RegularStudyDto[],
): { dayOfWeek: number; label: string; items: RegularStudyDto[] }[] {
  const sorted = studies
    .slice()
    .sort(
      (a, b) =>
        a.dayOfWeek - b.dayOfWeek ||
        a.startTime.localeCompare(b.startTime) ||
        a.title.localeCompare(b.title, 'id-ID'),
    );
  const groups = new Map<number, RegularStudyDto[]>();
  for (const item of sorted) {
    const bucket = groups.get(item.dayOfWeek);
    if (bucket === undefined) {
      groups.set(item.dayOfWeek, [item]);
    } else {
      bucket.push(item);
    }
  }
  return [...groups.entries()].map(([dayOfWeek, items]) => ({
    dayOfWeek,
    label: dayOfWeekLabel(dayOfWeek),
    items,
  }));
}

export function SchedulesPage({
  masjidId,
  masjidName,
  masjidCity,
  masjidSlug,
  publicEnabled,
  timeZone,
  role,
  onSchedulesChanged,
  onBack,
}: SchedulesPageProps) {
  const prefix = useId();
  const today = todayIn(timeZone);
  const canWrite = canPerform(role, 'schedules:write');

  const [subTab, setSubTab] = useState<ScheduleSubTab>('friday');
  const [reloadTick, setReloadTick] = useState(0);
  const [loadState, setLoadState] = useState<SchedulesLoadState | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [fridayForm, setFridayForm] = useState<FridayFormState>(() => emptyFridayForm(today));
  const [studyForm, setStudyForm] = useState<StudyFormState>(() => emptyStudyForm());
  const [announcementForm, setAnnouncementForm] = useState<AnnouncementFormState>(() =>
    emptyAnnouncementForm(today),
  );

  const [busy, setBusy] = useState(false);
  const [combinedCopyBusy, setCombinedCopyBusy] = useState(false);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [alertMessage, setAlertMessage] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [deleteTarget, setDeleteTarget] = useState<DeleteCandidate | null>(null);
  const [copyFallbackText, setCopyFallbackText] = useState<string | null>(null);

  const requestKey = `${masjidId}:${String(reloadTick)}`;

  useEffect(() => {
    let active = true;
    void Promise.all([
      apiClient.listFridaySchedules(masjidId),
      apiClient.listStudies(masjidId),
      apiClient.listAnnouncements(masjidId),
    ]).then(([fridaysRes, studiesRes, annRes]) => {
      if (!active) return;
      if (!fridaysRes.ok) {
        setLoadState({
          key: requestKey,
          status: 'error',
          errorMessage: fridaysRes.error.message,
        });
        return;
      }
      if (!studiesRes.ok) {
        setLoadState({
          key: requestKey,
          status: 'error',
          errorMessage: studiesRes.error.message,
        });
        return;
      }
      if (!annRes.ok) {
        setLoadState({
          key: requestKey,
          status: 'error',
          errorMessage: annRes.error.message,
        });
        return;
      }
      setLoadState({
        key: requestKey,
        status: 'ready',
        fridays: fridaysRes.data,
        studies: studiesRes.data,
        announcements: annRes.data,
      });
    });

    return () => {
      active = false;
    };
  }, [masjidId, requestKey]);

  const activeState = loadState?.key === requestKey ? loadState : null;
  const fridays = useMemo(
    () => (activeState?.status === 'ready' ? activeState.fridays : []),
    [activeState],
  );
  const studies = useMemo(
    () => (activeState?.status === 'ready' ? activeState.studies : []),
    [activeState],
  );
  const announcements = useMemo(
    () => (activeState?.status === 'ready' ? activeState.announcements : []),
    [activeState],
  );

  const upcomingFridayId = useMemo(
    () => pickUpcomingFridaySchedule(fridays, today)?.id ?? null,
    [fridays, today],
  );
  const groupedStudies = useMemo(() => groupStudiesByDay(studies), [studies]);

  function clearFormMessages() {
    setAlertMessage(null);
    setFieldErrors({});
  }

  function handleSwitchSubTab(nextTab: ScheduleSubTab) {
    setSubTab(nextTab);
    setFormOpen(false);
    clearFormMessages();
    setErrorBanner(null);
  }

  function openFridayCreate() {
    setFridayForm(emptyFridayForm(today));
    clearFormMessages();
    setStatusBanner(null);
    setErrorBanner(null);
    setFormOpen(true);
  }

  function openFridayEdit(item: FridayScheduleDto) {
    setFridayForm(fridayFormFromItem(item));
    clearFormMessages();
    setStatusBanner(null);
    setErrorBanner(null);
    setFormOpen(true);
  }

  function openStudyCreate() {
    setStudyForm(emptyStudyForm());
    clearFormMessages();
    setStatusBanner(null);
    setErrorBanner(null);
    setFormOpen(true);
  }

  function openStudyEdit(item: RegularStudyDto) {
    setStudyForm(studyFormFromItem(item));
    clearFormMessages();
    setStatusBanner(null);
    setErrorBanner(null);
    setFormOpen(true);
  }

  function openAnnouncementCreate() {
    setAnnouncementForm(emptyAnnouncementForm(today));
    clearFormMessages();
    setStatusBanner(null);
    setErrorBanner(null);
    setFormOpen(true);
  }

  function openAnnouncementEdit(item: AnnouncementDto) {
    setAnnouncementForm(announcementFormFromItem(item));
    clearFormMessages();
    setStatusBanner(null);
    setErrorBanner(null);
    setFormOpen(true);
  }

  async function handleCopyCombined() {
    if (combinedCopyBusy) return;
    setCombinedCopyBusy(true);
    setStatusBanner(null);
    setErrorBanner(null);
    try {
      const [reportRes, fridayRes, studiesRes, annRes] = await Promise.all([
        apiClient.getReport(masjidId, { mode: 'friday' }),
        apiClient.listFridaySchedules(masjidId),
        apiClient.listStudies(masjidId),
        apiClient.listAnnouncements(masjidId),
      ]);

      let report: ReportResponseDto | null = reportRes.ok ? reportRes.data : null;
      if (report === null && !reportRes.ok && reportRes.error.code === 'NETWORK_ERROR') {
        const cached = readReadCache<ReportResponseDto>(
          `report:${masjidId}:friday:auto:auto:::all:all`,
        );
        if (cached !== null) {
          report = cached.data;
        }
      }
      if (report === null) {
        setErrorBanner(
          reportRes.ok
            ? 'Gagal menyusun laporan kas Jumat.'
            : reportRes.error.message,
        );
        return;
      }

      if (!fridayRes.ok && activeState?.status !== 'ready') {
        setErrorBanner(fridayRes.error.message);
        return;
      }
      if (!studiesRes.ok && activeState?.status !== 'ready') {
        setErrorBanner(studiesRes.error.message);
        return;
      }
      if (!annRes.ok && activeState?.status !== 'ready') {
        setErrorBanner(annRes.error.message);
        return;
      }

      const text = buildCombinedFridayWaText({
        masjid: {
          name: masjidName,
          city: masjidCity,
          slug: masjidSlug,
          timeZone,
          publicEnabled,
        },
        report,
        fridaySchedules: fridayRes.ok ? fridayRes.data : fridays,
        studies: studiesRes.ok ? studiesRes.data : studies,
        announcements: annRes.ok ? annRes.data : announcements,
        today,
      });

      const copied = await writeClipboard(text);
      if (copied) {
        setStatusBanner('Pengumuman Jumat gabungan disalin ke papan klip.');
        return;
      }
      setCopyFallbackText(text);
    } finally {
      setCombinedCopyBusy(false);
    }
  }

  async function handleSubmitFriday(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !canWrite) return;

    const fridayDate = fridayForm.fridayDate.trim();
    const khatib = fridayForm.khatib.trim();
    const imam = fridayForm.imam.trim();
    const muazin = fridayForm.muazin.trim();
    const bilal = fridayForm.bilal.trim();
    const topic = fridayForm.topic.trim();
    const notes = fridayForm.notes.trim();

    const localErrors: Record<string, string> = {};
    if (!isLocalDate(fridayDate)) {
      localErrors['fridayDate'] = 'Tanggal Jumat harus berformat YYYY-MM-DD yang valid.';
    } else if (!isFridayDate(fridayDate)) {
      localErrors['fridayDate'] = 'Tanggal jadwal Jumat harus jatuh pada hari Jumat.';
    }
    if (textLength(khatib) < 1 || textLength(khatib) > PERSON_NAME_MAX) {
      localErrors['khatib'] = `Nama khatib wajib diisi 1 hingga ${String(PERSON_NAME_MAX)} karakter.`;
    }
    if (textLength(imam) > PERSON_NAME_MAX) {
      localErrors['imam'] = `Nama imam maksimal ${String(PERSON_NAME_MAX)} karakter.`;
    }
    if (textLength(muazin) > PERSON_NAME_MAX) {
      localErrors['muazin'] = `Nama muazin maksimal ${String(PERSON_NAME_MAX)} karakter.`;
    }
    if (textLength(bilal) > PERSON_NAME_MAX) {
      localErrors['bilal'] = `Nama bilal maksimal ${String(PERSON_NAME_MAX)} karakter.`;
    }
    if (textLength(topic) > TOPIC_MAX) {
      localErrors['topic'] = `Topik khutbah maksimal ${String(TOPIC_MAX)} karakter.`;
    }
    if (textLength(notes) > NOTES_MAX) {
      localErrors['notes'] = `Catatan internal maksimal ${String(NOTES_MAX)} karakter.`;
    }

    if (Object.keys(localErrors).length > 0) {
      setFieldErrors(localErrors);
      setAlertMessage('Periksa kembali isian jadwal Jumat di bawah ini.');
      return;
    }

    setBusy(true);
    clearFormMessages();
    setStatusBanner(null);
    setErrorBanner(null);
    try {
      const res = await apiClient.upsertFridaySchedule(masjidId, {
        fridayDate,
        khatib,
        imam,
        muazin,
        bilal,
        topic,
        notes,
      });
      if (!res.ok) {
        setAlertMessage(res.error.message);
        setFieldErrors(res.error.fieldErrors ?? {});
        return;
      }
      setFormOpen(false);
      setStatusBanner(`Jadwal Jumat ${formatDate(res.data.fridayDate)} berhasil disimpan.`);
      setReloadTick((c) => c + 1);
      onSchedulesChanged?.();
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmitStudy(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !canWrite) return;

    const title = studyForm.title.trim();
    const dayOfWeekNum = Number(studyForm.dayOfWeek);
    const startTime = studyForm.startTime.trim();
    const speaker = studyForm.speaker.trim();
    const location = studyForm.location.trim();
    const notes = studyForm.notes.trim();

    const localErrors: Record<string, string> = {};
    if (textLength(title) < 1 || textLength(title) > TITLE_MAX) {
      localErrors['title'] = `Judul kajian wajib diisi 1 hingga ${String(TITLE_MAX)} karakter.`;
    }
    if (!Number.isInteger(dayOfWeekNum) || dayOfWeekNum < 0 || dayOfWeekNum > 6) {
      localErrors['dayOfWeek'] = 'Pilih hari kajian yang valid (Ahad sampai Sabtu).';
    }
    if (!isValidClockTime(startTime)) {
      localErrors['startTime'] = 'Jam mulai kajian harus berformat HH:MM (contoh 05:30).';
    }
    if (textLength(speaker) < 1 || textLength(speaker) > PERSON_NAME_MAX) {
      localErrors['speaker'] = `Nama pemateri wajib diisi 1 hingga ${String(PERSON_NAME_MAX)} karakter.`;
    }
    if (textLength(location) > LOCATION_MAX) {
      localErrors['location'] = `Lokasi kajian maksimal ${String(LOCATION_MAX)} karakter.`;
    }
    if (textLength(notes) > NOTES_MAX) {
      localErrors['notes'] = `Catatan internal maksimal ${String(NOTES_MAX)} karakter.`;
    }

    if (Object.keys(localErrors).length > 0) {
      setFieldErrors(localErrors);
      setAlertMessage('Periksa kembali isian kajian rutin di bawah ini.');
      return;
    }

    setBusy(true);
    clearFormMessages();
    setStatusBanner(null);
    setErrorBanner(null);
    try {
      const payload = {
        title,
        dayOfWeek: dayOfWeekNum,
        startTime,
        speaker,
        location,
        isActive: studyForm.isActive,
        notes,
      };
      const res =
        studyForm.editingId === null
          ? await apiClient.createStudy(masjidId, payload)
          : await apiClient.updateStudy(masjidId, studyForm.editingId, payload);
      if (!res.ok) {
        setAlertMessage(res.error.message);
        setFieldErrors(res.error.fieldErrors ?? {});
        return;
      }
      setFormOpen(false);
      setStatusBanner(
        studyForm.editingId === null
          ? `Kajian "${res.data.title}" berhasil ditambahkan.`
          : `Kajian "${res.data.title}" berhasil diperbarui.`,
      );
      setReloadTick((c) => c + 1);
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmitAnnouncement(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !canWrite) return;

    const title = announcementForm.title.trim();
    const body = announcementForm.body.trim();
    const startsAt = announcementForm.startsAt.trim();
    const endsAt = announcementForm.endsAt.trim();

    const localErrors: Record<string, string> = {};
    if (textLength(title) < 1 || textLength(title) > TITLE_MAX) {
      localErrors['title'] = `Judul pengumuman wajib diisi 1 hingga ${String(TITLE_MAX)} karakter.`;
    }
    if (textLength(body) < 1 || textLength(body) > BODY_MAX) {
      localErrors['body'] = `Isi pengumuman wajib diisi 1 hingga ${String(BODY_MAX)} karakter.`;
    }
    if (!isLocalDate(startsAt)) {
      localErrors['startsAt'] = 'Tanggal mulai harus berformat YYYY-MM-DD yang valid.';
    }
    if (endsAt !== '') {
      if (!isLocalDate(endsAt)) {
        localErrors['endsAt'] = 'Tanggal berakhir harus berformat YYYY-MM-DD yang valid.';
      } else if (isLocalDate(startsAt) && endsAt < startsAt) {
        localErrors['endsAt'] = 'Tanggal berakhir harus sama atau setelah tanggal mulai.';
      }
    }

    if (Object.keys(localErrors).length > 0) {
      setFieldErrors(localErrors);
      setAlertMessage('Periksa kembali isian pengumuman di bawah ini.');
      return;
    }

    setBusy(true);
    clearFormMessages();
    setStatusBanner(null);
    setErrorBanner(null);
    try {
      const payload = {
        title,
        body,
        startsAt,
        endsAt: endsAt === '' ? null : endsAt,
        showOnPublic: announcementForm.showOnPublic,
      };
      const res =
        announcementForm.editingId === null
          ? await apiClient.createAnnouncement(masjidId, payload)
          : await apiClient.updateAnnouncement(masjidId, announcementForm.editingId, payload);
      if (!res.ok) {
        setAlertMessage(res.error.message);
        setFieldErrors(res.error.fieldErrors ?? {});
        return;
      }
      setFormOpen(false);
      setStatusBanner(
        announcementForm.editingId === null
          ? `Pengumuman "${res.data.title}" berhasil dibuat.`
          : `Pengumuman "${res.data.title}" berhasil diperbarui.`,
      );
      setReloadTick((c) => c + 1);
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmDelete() {
    if (deleteTarget === null || busy || !canWrite) return;
    const candidate = deleteTarget;
    setDeleteTarget(null);
    setBusy(true);
    setStatusBanner(null);
    setErrorBanner(null);

    try {
      if (candidate.kind === 'friday') {
        const res = await apiClient.deleteFridaySchedule(masjidId, candidate.item.id);
        if (!res.ok) {
          setErrorBanner(res.error.message);
          return;
        }
        if (fridayForm.editingId === candidate.item.id) {
          setFormOpen(false);
        }
        setStatusBanner(`Jadwal Jumat ${formatDate(candidate.item.fridayDate)} telah dihapus.`);
        setReloadTick((c) => c + 1);
        onSchedulesChanged?.();
        return;
      }

      if (candidate.kind === 'study') {
        const res = await apiClient.deleteStudy(masjidId, candidate.item.id);
        if (!res.ok) {
          setErrorBanner(res.error.message);
          return;
        }
        if (studyForm.editingId === candidate.item.id) {
          setFormOpen(false);
        }
        setStatusBanner(`Kajian "${candidate.item.title}" telah dihapus.`);
        setReloadTick((c) => c + 1);
        return;
      }

      const res = await apiClient.deleteAnnouncement(masjidId, candidate.item.id);
      if (!res.ok) {
        setErrorBanner(res.error.message);
        return;
      }
      if (announcementForm.editingId === candidate.item.id) {
        setFormOpen(false);
      }
      setStatusBanner(`Pengumuman "${candidate.item.title}" telah dihapus.`);
      setReloadTick((c) => c + 1);
    } finally {
      setBusy(false);
    }
  }

  const alertItems = buildAlertItems(prefix, fieldErrors);

  return (
    <div className="data-stack">
      <section className="panel" aria-label="Jadwal khatib, kajian, dan pengumuman">
        <div className="hub-page-head">
          <div>
            <h2>Jadwal & Pengumuman</h2>
            <p className="muted">
              Atur jadwal khatib Jumat, kajian rutin, dan pengumuman jamaah.
            </p>
          </div>
          <button type="button" className="button-secondary button-compact" onClick={onBack}>
            Kembali
          </button>
        </div>

        <button
          type="button"
          className="button-primary"
          disabled={combinedCopyBusy}
          onClick={() => {
            void handleCopyCombined();
          }}
        >
          <CopyIcon />
          <span>
            {combinedCopyBusy
              ? 'Menyiapkan pengumuman...'
              : 'Salin Pengumuman Jumat Gabungan'}
          </span>
        </button>

        <div className="choice-track" role="group" aria-label="Sub-halaman jadwal">
          {SUB_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              className={
                subTab === tab.id
                  ? 'report-mode-btn report-mode-btn-active'
                  : 'report-mode-btn'
              }
              aria-pressed={subTab === tab.id}
              onClick={() => {
                handleSwitchSubTab(tab.id);
              }}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </section>

      {!canWrite ? (
        <StatusBanner
          tone="info"
          message="Hanya Ketua dan Sekretaris yang dapat mengubah jadwal dan pengumuman."
        />
      ) : null}

      <StatusBanner tone="success" message={statusBanner} />
      <StatusBanner tone="danger" message={errorBanner} />

      {activeState?.status === 'error' ? (
        <section className="panel">
          <StatusBanner tone="danger" message={activeState.errorMessage} />
          <div className="actions">
            <button
              type="button"
              className="button-secondary"
              onClick={() => {
                setLoadState(null);
                setReloadTick((c) => c + 1);
              }}
            >
              Muat ulang
            </button>
          </div>
        </section>
      ) : activeState === null ? (
        <section className="panel" aria-live="polite">
          <p className="muted">Memuat jadwal dan pengumuman masjid...</p>
        </section>
      ) : null}

      {activeState?.status === 'ready' && subTab === 'friday' ? (
        <>
          {canWrite && !formOpen ? (
            <div className="actions">
              <button
                type="button"
                className="button-primary button-compact-primary"
                onClick={openFridayCreate}
              >
                + Jadwal Jumat
              </button>
            </div>
          ) : null}

          {canWrite && formOpen ? (
            <section className="panel" aria-label="Formulir jadwal Jumat">
              <h3>{fridayForm.editingId === null ? 'Tambah Jadwal Jumat' : 'Ubah Jadwal Jumat'}</h3>
              <FormAlert message={alertMessage} items={alertItems} />

              <form className="form" noValidate onSubmit={(e) => void handleSubmitFriday(e)}>
                <TextField
                  id={`${prefix}-fridayDate`}
                  label="Tanggal Jumat"
                  type="date"
                  value={fridayForm.fridayDate}
                  onChange={(val) => {
                    setFridayForm((prev) => ({ ...prev, fridayDate: val }));
                  }}
                  required
                  disabled={busy}
                  hint="Harus jatuh pada hari Jumat. Tanggal yang sama akan memperbarui jadwal yang ada."
                  error={fieldErrors['fridayDate']}
                />
                <TextField
                  id={`${prefix}-khatib`}
                  label="Khatib"
                  value={fridayForm.khatib}
                  onChange={(val) => {
                    setFridayForm((prev) => ({ ...prev, khatib: val }));
                  }}
                  placeholder="Contoh: Ust. Ahmad Fauzi"
                  required
                  disabled={busy}
                  error={fieldErrors['khatib']}
                />
                <div className="field-row">
                  <TextField
                    id={`${prefix}-imam`}
                    label="Imam (opsional)"
                    value={fridayForm.imam}
                    onChange={(val) => {
                      setFridayForm((prev) => ({ ...prev, imam: val }));
                    }}
                    disabled={busy}
                    error={fieldErrors['imam']}
                  />
                  <TextField
                    id={`${prefix}-muazin`}
                    label="Muazin (opsional)"
                    value={fridayForm.muazin}
                    onChange={(val) => {
                      setFridayForm((prev) => ({ ...prev, muazin: val }));
                    }}
                    disabled={busy}
                    error={fieldErrors['muazin']}
                  />
                </div>
                <div className="field-row">
                  <TextField
                    id={`${prefix}-bilal`}
                    label="Bilal (opsional)"
                    value={fridayForm.bilal}
                    onChange={(val) => {
                      setFridayForm((prev) => ({ ...prev, bilal: val }));
                    }}
                    disabled={busy}
                    error={fieldErrors['bilal']}
                  />
                  <TextField
                    id={`${prefix}-topic`}
                    label="Topik khutbah (opsional)"
                    value={fridayForm.topic}
                    onChange={(val) => {
                      setFridayForm((prev) => ({ ...prev, topic: val }));
                    }}
                    disabled={busy}
                    error={fieldErrors['topic']}
                  />
                </div>
                <TextField
                  id={`${prefix}-notes`}
                  label="Catatan internal pengurus (opsional)"
                  value={fridayForm.notes}
                  onChange={(val) => {
                    setFridayForm((prev) => ({ ...prev, notes: val }));
                  }}
                  multiline
                  disabled={busy}
                  hint="Hanya terlihat oleh pengurus, tidak tampil di halaman publik atau pengumuman WA."
                  error={fieldErrors['notes']}
                />
                <div className="actions">
                  <button type="submit" className="button-primary" disabled={busy}>
                    {busy ? 'Menyimpan...' : 'Simpan Jadwal Jumat'}
                  </button>
                  <button
                    type="button"
                    className="button-secondary"
                    disabled={busy}
                    onClick={() => {
                      setFormOpen(false);
                      clearFormMessages();
                    }}
                  >
                    Batal
                  </button>
                </div>
              </form>
            </section>
          ) : null}

          {fridays.length === 0 ? (
            <section className="panel">
              <p className="muted">Belum ada jadwal Jumat yang dicatat untuk masjid ini.</p>
            </section>
          ) : (
            <div className="data-stack">
              {fridays.map((item) => {
                const isUpcoming = item.id === upcomingFridayId;
                const isPast = item.fridayDate < today;
                const metaParts = [
                  item.imam.trim() !== '' ? `Imam: ${item.imam}` : '',
                  item.muazin.trim() !== '' ? `Muazin: ${item.muazin}` : '',
                  item.bilal.trim() !== '' ? `Bilal: ${item.bilal}` : '',
                ].filter((part) => part !== '');
                return (
                  <section
                    key={item.id}
                    className="panel"
                    aria-label={`Jadwal Jumat ${formatDate(item.fridayDate)}`}
                  >
                    <div className="target-mini-head">
                      <h3>{formatDate(item.fridayDate)}</h3>
                      <span
                        className={
                          isUpcoming
                            ? 'entry-badge entry-badge-primary'
                            : 'entry-badge entry-badge-neutral'
                        }
                      >
                        {isUpcoming ? 'Terdekat' : isPast ? 'Lewat' : 'Mendatang'}
                      </span>
                    </div>

                    <p className="hub-row-title">Khatib: {item.khatib}</p>
                    {metaParts.length > 0 ? (
                      <p className="hub-row-sub">{metaParts.join(' · ')}</p>
                    ) : null}
                    {item.topic.trim() !== '' ? (
                      <p className="hub-row-sub">Topik: {item.topic}</p>
                    ) : null}
                    {item.notes.trim() !== '' ? (
                      <p className="entry-row-internal">
                        Catatan internal pengurus: {item.notes}
                      </p>
                    ) : null}

                    {canWrite ? (
                      <div className="actions">
                        <button
                          type="button"
                          className="button-secondary button-compact"
                          disabled={busy}
                          onClick={() => {
                            openFridayEdit(item);
                          }}
                        >
                          Ubah
                        </button>
                        <button
                          type="button"
                          className="button-secondary button-compact"
                          disabled={busy}
                          onClick={() => {
                            setDeleteTarget({ kind: 'friday', item });
                          }}
                        >
                          Hapus
                        </button>
                      </div>
                    ) : null}
                  </section>
                );
              })}
            </div>
          )}
        </>
      ) : null}

      {activeState?.status === 'ready' && subTab === 'studies' ? (
        <>
          {canWrite && !formOpen ? (
            <div className="actions">
              <button
                type="button"
                className="button-primary button-compact-primary"
                onClick={openStudyCreate}
              >
                + Kajian Rutin
              </button>
            </div>
          ) : null}

          {canWrite && formOpen ? (
            <section className="panel" aria-label="Formulir kajian rutin">
              <h3>{studyForm.editingId === null ? 'Tambah Kajian Rutin' : 'Ubah Kajian Rutin'}</h3>
              <FormAlert message={alertMessage} items={alertItems} />

              <form className="form" noValidate onSubmit={(e) => void handleSubmitStudy(e)}>
                <TextField
                  id={`${prefix}-title`}
                  label="Judul kajian"
                  value={studyForm.title}
                  onChange={(val) => {
                    setStudyForm((prev) => ({ ...prev, title: val }));
                  }}
                  placeholder="Contoh: Kajian Tafsir Al-Quran"
                  required
                  disabled={busy}
                  error={fieldErrors['title']}
                />
                <div className="field-row">
                  <SelectField
                    id={`${prefix}-dayOfWeek`}
                    label="Hari"
                    value={studyForm.dayOfWeek}
                    options={DAY_OPTIONS}
                    onChange={(val) => {
                      setStudyForm((prev) => ({ ...prev, dayOfWeek: val }));
                    }}
                    disabled={busy}
                    error={fieldErrors['dayOfWeek']}
                  />
                  <TextField
                    id={`${prefix}-startTime`}
                    label="Jam mulai (HH:MM)"
                    value={studyForm.startTime}
                    onChange={(val) => {
                      setStudyForm((prev) => ({ ...prev, startTime: val }));
                    }}
                    placeholder="05:30"
                    required
                    disabled={busy}
                    hint="Format 24 jam, contoh 05:30."
                    error={fieldErrors['startTime']}
                  />
                </div>
                <div className="field-row">
                  <TextField
                    id={`${prefix}-speaker`}
                    label="Pemateri"
                    value={studyForm.speaker}
                    onChange={(val) => {
                      setStudyForm((prev) => ({ ...prev, speaker: val }));
                    }}
                    placeholder="Contoh: Ust. Ali Mansur"
                    required
                    disabled={busy}
                    error={fieldErrors['speaker']}
                  />
                  <TextField
                    id={`${prefix}-location`}
                    label="Lokasi (opsional)"
                    value={studyForm.location}
                    onChange={(val) => {
                      setStudyForm((prev) => ({ ...prev, location: val }));
                    }}
                    placeholder="Contoh: Ruang Utama"
                    disabled={busy}
                    error={fieldErrors['location']}
                  />
                </div>
                <div className="field-check">
                  <input
                    id={`${prefix}-isActive`}
                    type="checkbox"
                    checked={studyForm.isActive}
                    disabled={busy}
                    onChange={(event) => {
                      const checked = event.currentTarget.checked;
                      setStudyForm((prev) => ({ ...prev, isActive: checked }));
                    }}
                  />
                  <label htmlFor={`${prefix}-isActive`}>
                    Kajian aktif (tampil di halaman publik & pengumuman gabungan)
                  </label>
                </div>
                <TextField
                  id={`${prefix}-notes`}
                  label="Catatan internal pengurus (opsional)"
                  value={studyForm.notes}
                  onChange={(val) => {
                    setStudyForm((prev) => ({ ...prev, notes: val }));
                  }}
                  multiline
                  disabled={busy}
                  hint="Hanya terlihat oleh pengurus, tidak tampil di halaman publik atau pengumuman WA."
                  error={fieldErrors['notes']}
                />
                <div className="actions">
                  <button type="submit" className="button-primary" disabled={busy}>
                    {busy
                      ? 'Menyimpan...'
                      : studyForm.editingId === null
                        ? 'Simpan Kajian'
                        : 'Simpan Perubahan'}
                  </button>
                  <button
                    type="button"
                    className="button-secondary"
                    disabled={busy}
                    onClick={() => {
                      setFormOpen(false);
                      clearFormMessages();
                    }}
                  >
                    Batal
                  </button>
                </div>
              </form>
            </section>
          ) : null}

          {groupedStudies.length === 0 ? (
            <section className="panel">
              <p className="muted">Belum ada jadwal kajian rutin yang dicatat.</p>
            </section>
          ) : (
            <div className="day-groups">
              {groupedStudies.map((group) => (
                <section
                  key={group.dayOfWeek}
                  className="day-group"
                  aria-label={`Kajian hari ${group.label}`}
                >
                  <h3 className="day-heading">{group.label}</h3>
                  <ol className="day-card">
                    {group.items.map((study) => (
                      <li key={study.id} className="entry-row">
                        <div className="entry-row-body">
                          <div className="entry-row-top">
                            <div className="entry-row-title-wrap">
                              <span className="entry-row-title">
                                {study.startTime} · {study.title}
                              </span>
                              <div className="entry-badges">
                                <span
                                  className={
                                    study.isActive
                                      ? 'entry-badge entry-badge-primary'
                                      : 'entry-badge entry-badge-neutral'
                                  }
                                >
                                  {study.isActive ? 'Aktif' : 'Nonaktif'}
                                </span>
                              </div>
                            </div>
                          </div>

                          <p className="entry-row-sub">
                            Pemateri: {study.speaker}
                            {study.location.trim() !== '' ? ` · Lokasi: ${study.location}` : ''}
                          </p>
                          {study.notes.trim() !== '' ? (
                            <p className="entry-row-internal">
                              Catatan internal pengurus: {study.notes}
                            </p>
                          ) : null}

                          {canWrite ? (
                            <div className="entry-row-actions">
                              <button
                                type="button"
                                className="button-secondary button-compact"
                                disabled={busy}
                                onClick={() => {
                                  openStudyEdit(study);
                                }}
                              >
                                Ubah
                              </button>
                              <button
                                type="button"
                                className="button-secondary button-compact"
                                disabled={busy}
                                onClick={() => {
                                  setDeleteTarget({ kind: 'study', item: study });
                                }}
                              >
                                Hapus
                              </button>
                            </div>
                          ) : null}
                        </div>
                      </li>
                    ))}
                  </ol>
                </section>
              ))}
            </div>
          )}
        </>
      ) : null}

      {activeState?.status === 'ready' && subTab === 'announcements' ? (
        <>
          {canWrite && !formOpen ? (
            <div className="actions">
              <button
                type="button"
                className="button-primary button-compact-primary"
                onClick={openAnnouncementCreate}
              >
                + Pengumuman
              </button>
            </div>
          ) : null}

          {canWrite && formOpen ? (
            <section className="panel" aria-label="Formulir pengumuman masjid">
              <h3>
                {announcementForm.editingId === null
                  ? 'Tambah Pengumuman'
                  : 'Ubah Pengumuman'}
              </h3>
              <FormAlert message={alertMessage} items={alertItems} />

              <form
                className="form"
                noValidate
                onSubmit={(e) => void handleSubmitAnnouncement(e)}
              >
                <TextField
                  id={`${prefix}-title`}
                  label="Judul pengumuman"
                  value={announcementForm.title}
                  onChange={(val) => {
                    setAnnouncementForm((prev) => ({ ...prev, title: val }));
                  }}
                  placeholder="Contoh: Kerja Bakti Masjid"
                  required
                  disabled={busy}
                  error={fieldErrors['title']}
                />
                <TextField
                  id={`${prefix}-body`}
                  label="Isi pengumuman"
                  value={announcementForm.body}
                  onChange={(val) => {
                    setAnnouncementForm((prev) => ({ ...prev, body: val }));
                  }}
                  multiline
                  required
                  disabled={busy}
                  error={fieldErrors['body']}
                />
                <div className="field-row">
                  <TextField
                    id={`${prefix}-startsAt`}
                    label="Tanggal mulai"
                    type="date"
                    value={announcementForm.startsAt}
                    onChange={(val) => {
                      setAnnouncementForm((prev) => ({ ...prev, startsAt: val }));
                    }}
                    required
                    disabled={busy}
                    error={fieldErrors['startsAt']}
                  />
                  <TextField
                    id={`${prefix}-endsAt`}
                    label="Tanggal berakhir (opsional)"
                    type="date"
                    value={announcementForm.endsAt}
                    onChange={(val) => {
                      setAnnouncementForm((prev) => ({ ...prev, endsAt: val }));
                    }}
                    disabled={busy}
                    error={fieldErrors['endsAt']}
                  />
                </div>
                <div className="field-check">
                  <input
                    id={`${prefix}-showOnPublic`}
                    type="checkbox"
                    checked={announcementForm.showOnPublic}
                    disabled={busy}
                    onChange={(event) => {
                      const checked = event.currentTarget.checked;
                      setAnnouncementForm((prev) => ({ ...prev, showOnPublic: checked }));
                    }}
                  />
                  <label htmlFor={`${prefix}-showOnPublic`}>
                    Tampilkan di halaman publik & pengumuman gabungan
                  </label>
                </div>
                <div className="actions">
                  <button type="submit" className="button-primary" disabled={busy}>
                    {busy
                      ? 'Menyimpan...'
                      : announcementForm.editingId === null
                        ? 'Simpan Pengumuman'
                        : 'Simpan Perubahan'}
                  </button>
                  <button
                    type="button"
                    className="button-secondary"
                    disabled={busy}
                    onClick={() => {
                      setFormOpen(false);
                      clearFormMessages();
                    }}
                  >
                    Batal
                  </button>
                </div>
              </form>
            </section>
          ) : null}

          {announcements.length === 0 ? (
            <section className="panel">
              <p className="muted">Belum ada pengumuman yang dibuat untuk masjid ini.</p>
            </section>
          ) : (
            <div className="data-stack">
              {announcements.map((ann) => {
                const statusBadge = announcementStatusBadge(ann, today);
                return (
                  <section key={ann.id} className="panel" aria-label={ann.title}>
                    <div className="entry-badges">
                      <span className={statusBadge.className}>{statusBadge.label}</span>
                      <span
                        className={
                          ann.showOnPublic
                            ? 'entry-badge entry-badge-neutral'
                            : 'entry-badge entry-badge-warning'
                        }
                      >
                        {ann.showOnPublic ? 'Publik' : 'Internal'}
                      </span>
                    </div>

                    <h3>{ann.title}</h3>
                    <p className="schedule-ann-body">{ann.body}</p>
                    <p className="field-hint">
                      Berlaku {formatDate(ann.startsAt)}
                      {ann.endsAt !== null ? ` s.d. ${formatDate(ann.endsAt)}` : ' hingga selesai'}
                    </p>

                    {canWrite ? (
                      <div className="actions">
                        <button
                          type="button"
                          className="button-secondary button-compact"
                          disabled={busy}
                          onClick={() => {
                            openAnnouncementEdit(ann);
                          }}
                        >
                          Ubah
                        </button>
                        <button
                          type="button"
                          className="button-secondary button-compact"
                          disabled={busy}
                          onClick={() => {
                            setDeleteTarget({ kind: 'announcement', item: ann });
                          }}
                        >
                          Hapus
                        </button>
                      </div>
                    ) : null}
                  </section>
                );
              })}
            </div>
          )}
        </>
      ) : null}

      {deleteTarget !== null ? (
        <ConfirmDialog
          title={
            deleteTarget.kind === 'friday'
              ? 'Hapus Jadwal Jumat?'
              : deleteTarget.kind === 'study'
                ? 'Hapus Kajian Rutin?'
                : 'Hapus Pengumuman?'
          }
          confirmLabel="Hapus"
          destructive
          onConfirm={() => {
            void handleConfirmDelete();
          }}
          onCancel={() => {
            setDeleteTarget(null);
          }}
        >
          <p>
            {deleteTarget.kind === 'friday' ? (
              <>
                Jadwal Jumat tanggal{' '}
                <strong>{formatDate(deleteTarget.item.fridayDate)}</strong> akan dihapus.
              </>
            ) : deleteTarget.kind === 'study' ? (
              <>
                Kajian <strong>{deleteTarget.item.title}</strong> akan dihapus dari daftar kajian
                rutin.
              </>
            ) : (
              <>
                Pengumuman <strong>{deleteTarget.item.title}</strong> akan dihapus.
              </>
            )}
          </p>
        </ConfirmDialog>
      ) : null}

      {copyFallbackText !== null ? (
        <CopyFallbackModal
          title="Salin Pengumuman Jumat Gabungan"
          description="Akses papan klip dibatasi browser. Salin seluruh teks pengumuman dari kotak di bawah ini."
          value={copyFallbackText}
          fieldLabel="Teks pengumuman Jumat gabungan"
          multiline
          onClose={() => {
            setCopyFallbackText(null);
          }}
        />
      ) : null}
    </div>
  );
}
