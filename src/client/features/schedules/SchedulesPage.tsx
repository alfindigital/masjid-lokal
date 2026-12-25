import { english } from '../../ui/i18n';
import { t } from '../../ui/i18n';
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
  { id: 'friday', label: t("Jumat", "Friday") },
  { id: 'studies', label: t("Kajian", "Study groups") },
  { id: 'announcements', label: t("Pengumuman", "Announcements") },
];

const DAY_OPTIONS: readonly SelectOption[] = [0, 1, 2, 3, 4, 5, 6].map((day) => ({
  value: String(day),
  label: dayOfWeekLabel(day, english),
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
    return { label: t("Terjadwal", "Scheduled"), className: 'entry-badge entry-badge-warning' };
  }
  if (ann.endsAt !== null && ann.endsAt < today) {
    return { label: t("Berakhir", "Ended"), className: 'entry-badge entry-badge-neutral' };
  }
  if (isAnnouncementActiveOn(ann, today)) {
    return { label: t("Aktif", "Active"), className: 'entry-badge entry-badge-primary' };
  }
  return { label: t("Berakhir", "Ended"), className: 'entry-badge entry-badge-neutral' };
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
    label: dayOfWeekLabel(dayOfWeek, english),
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
            ? t("Gagal menyusun laporan kas Jumat.", "Unable to prepare Friday report.")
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
        setStatusBanner(t("Pengumuman Jumat gabungan disalin ke papan klip.", "Friday announcement copied."));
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
      localErrors['fridayDate'] = t("Tanggal Jumat harus berformat YYYY-MM-DD yang valid.", "Use YYYY-MM-DD.");
    } else if (!isFridayDate(fridayDate)) {
      localErrors['fridayDate'] = t("Tanggal jadwal Jumat harus jatuh pada hari Jumat.", "Choose a Friday.");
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
      setAlertMessage(t("Periksa kembali isian jadwal Jumat di bawah ini.", "Check Friday details."));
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
      localErrors['dayOfWeek'] = t("Pilih hari kajian yang valid (Ahad sampai Sabtu).", "Select a valid weekday.");
    }
    if (!isValidClockTime(startTime)) {
      localErrors['startTime'] = t("Jam mulai kajian harus berformat HH:MM (contoh 05:30).", "Use HH:MM, for example 05:30.");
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
      setAlertMessage(t("Periksa kembali isian kajian rutin di bawah ini.", "Check study group details."));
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
      localErrors['startsAt'] = t("Tanggal mulai harus berformat YYYY-MM-DD yang valid.", "Use YYYY-MM-DD for the start date.");
    }
    if (endsAt !== '') {
      if (!isLocalDate(endsAt)) {
        localErrors['endsAt'] = t("Tanggal berakhir harus berformat YYYY-MM-DD yang valid.", "Use YYYY-MM-DD for the end date.");
      } else if (isLocalDate(startsAt) && endsAt < startsAt) {
        localErrors['endsAt'] = t("Tanggal berakhir harus sama atau setelah tanggal mulai.", "End date cannot precede start date.");
      }
    }

    if (Object.keys(localErrors).length > 0) {
      setFieldErrors(localErrors);
      setAlertMessage(t("Periksa kembali isian pengumuman di bawah ini.", "Check the announcement."));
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
      <section className="panel" aria-label={t("Jadwal khatib, kajian, dan pengumuman", "Speakers, study groups and announcements")}>
        <div className="hub-page-head">
          <div>
            <h2>{t("Jadwal & Pengumuman", "Schedule and announcements")}</h2>
            <p className="muted"> {t("Atur jadwal khatib Jumat, kajian rutin, dan pengumuman jamaah.", "Manage speakers, classes and public announcements.")} </p>
          </div>
          <button type="button" className="button-secondary button-compact" onClick={onBack}> {t("Kembali", "Back")} </button>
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
              ? t("Menyiapkan pengumuman...", "Preparing announcement...")
              : t("Salin Pengumuman Jumat Gabungan", "Copy combined Friday announcement")}
          </span>
        </button>

        <div className="choice-track" role="group" aria-label={t("Sub-halaman jadwal", "Schedule sections")}>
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
            > {t("Muat ulang", "Reload")} </button>
          </div>
        </section>
      ) : activeState === null ? (
        <section className="panel" aria-live="polite">
          <p className="muted">{t("Memuat jadwal dan pengumuman masjid...", "Loading schedules...")}</p>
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
              > {t("+ Jadwal Jumat", "+ Friday service")} </button>
            </div>
          ) : null}

          {canWrite && formOpen ? (
            <section className="panel" aria-label={t("Formulir jadwal Jumat", "Friday service form")}>
              <h3>{fridayForm.editingId === null ? t("Tambah Jadwal Jumat", "Add Friday service") : t("Ubah Jadwal Jumat", "Edit Friday service")}</h3>
              <FormAlert message={alertMessage} items={alertItems} />

              <form className="form" noValidate onSubmit={(e) => void handleSubmitFriday(e)}>
                <TextField
                  id={`${prefix}-fridayDate`}
                  label={t("Tanggal Jumat", "Friday date")}
                  type="date"
                  value={fridayForm.fridayDate}
                  onChange={(val) => {
                    setFridayForm((prev) => ({ ...prev, fridayDate: val }));
                  }}
                  required
                  disabled={busy}
                  hint={t("Harus jatuh pada hari Jumat. Tanggal yang sama akan memperbarui jadwal yang ada.", "Select a Friday. Existing dates are updated.")}
                  error={fieldErrors['fridayDate']}
                />
                <TextField
                  id={`${prefix}-khatib`}
                  label={t("Khatib", "Speaker")}
                  value={fridayForm.khatib}
                  onChange={(val) => {
                    setFridayForm((prev) => ({ ...prev, khatib: val }));
                  }}
                  placeholder={t("Contoh: Ust. Ahmad Fauzi", "Example: Ahmad Fauzi")}
                  required
                  disabled={busy}
                  error={fieldErrors['khatib']}
                />
                <div className="field-row">
                  <TextField
                    id={`${prefix}-imam`}
                    label={t("Imam (opsional)", "Imam (optional)")}
                    value={fridayForm.imam}
                    onChange={(val) => {
                      setFridayForm((prev) => ({ ...prev, imam: val }));
                    }}
                    disabled={busy}
                    error={fieldErrors['imam']}
                  />
                  <TextField
                    id={`${prefix}-muazin`}
                    label={t("Muazin (opsional)", "Muezzin (optional)")}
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
                    label={t("Bilal (opsional)", "Bilal (optional)")}
                    value={fridayForm.bilal}
                    onChange={(val) => {
                      setFridayForm((prev) => ({ ...prev, bilal: val }));
                    }}
                    disabled={busy}
                    error={fieldErrors['bilal']}
                  />
                  <TextField
                    id={`${prefix}-topic`}
                    label={t("Topik khutbah (opsional)", "Sermon topic (optional)")}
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
                  label={t("Catatan internal pengurus (opsional)", "Private notes (optional)")}
                  value={fridayForm.notes}
                  onChange={(val) => {
                    setFridayForm((prev) => ({ ...prev, notes: val }));
                  }}
                  multiline
                  disabled={busy}
                  hint={t("Hanya terlihat oleh pengurus, tidak tampil di halaman publik atau pengumuman WA.", "Only staff can see this note.")}
                  error={fieldErrors['notes']}
                />
                <div className="actions">
                  <button type="submit" className="button-primary" disabled={busy}>
                    {busy ? t("Menyimpan...", "Saving...") : t("Simpan Jadwal Jumat", "Save service")}
                  </button>
                  <button
                    type="button"
                    className="button-secondary"
                    disabled={busy}
                    onClick={() => {
                      setFormOpen(false);
                      clearFormMessages();
                    }}
                  > {t("Batal", "Cancel")} </button>
                </div>
              </form>
            </section>
          ) : null}

          {fridays.length === 0 ? (
            <section className="panel">
              <p className="muted">{t("Belum ada jadwal Jumat yang dicatat untuk masjid ini.", "No Friday services yet.")}</p>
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
                        {isUpcoming ? t("Terdekat", "Upcoming") : isPast ? t("Lewat", "Past") : t("Mendatang", "Upcoming")}
                      </span>
                    </div>

                    <p className="hub-row-title">{t("Khatib:", "Speaker:")} {item.khatib}</p>
                    {metaParts.length > 0 ? (
                      <p className="hub-row-sub">{metaParts.join(' · ')}</p>
                    ) : null}
                    {item.topic.trim() !== '' ? (
                      <p className="hub-row-sub">{t("Topik:", "Topic:")} {item.topic}</p>
                    ) : null}
                    {item.notes.trim() !== '' ? (
                      <p className="entry-row-internal"> {t("Catatan internal pengurus:", "Private notes:")} {item.notes}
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
                        > {t("Ubah", "Edit")} </button>
                        <button
                          type="button"
                          className="button-secondary button-compact"
                          disabled={busy}
                          onClick={() => {
                            setDeleteTarget({ kind: 'friday', item });
                          }}
                        > {t("Hapus", "Remove")} </button>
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
              > {t("+ Kajian Rutin", "+ Study group")} </button>
            </div>
          ) : null}

          {canWrite && formOpen ? (
            <section className="panel" aria-label={t("Formulir kajian rutin", "Study group form")}>
              <h3>{studyForm.editingId === null ? t("Tambah Kajian Rutin", "Add study group") : t("Ubah Kajian Rutin", "Edit study group")}</h3>
              <FormAlert message={alertMessage} items={alertItems} />

              <form className="form" noValidate onSubmit={(e) => void handleSubmitStudy(e)}>
                <TextField
                  id={`${prefix}-title`}
                  label={t("Judul kajian", "Title")}
                  value={studyForm.title}
                  onChange={(val) => {
                    setStudyForm((prev) => ({ ...prev, title: val }));
                  }}
                  placeholder={t("Contoh: Kajian Tafsir Al-Quran", "Example: Quran study")}
                  required
                  disabled={busy}
                  error={fieldErrors['title']}
                />
                <div className="field-row">
                  <SelectField
                    id={`${prefix}-dayOfWeek`}
                    label={t("Hari", "Day")}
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
                    label={t("Jam mulai (HH:MM)", "Start time (HH:MM)")}
                    value={studyForm.startTime}
                    onChange={(val) => {
                      setStudyForm((prev) => ({ ...prev, startTime: val }));
                    }}
                    placeholder="05:30"
                    required
                    disabled={busy}
                    hint={t("Format 24 jam, contoh 05:30.", "24-hour format, e.g. 05:30.")}
                    error={fieldErrors['startTime']}
                  />
                </div>
                <div className="field-row">
                  <TextField
                    id={`${prefix}-speaker`}
                    label={t("Pemateri", "Teacher")}
                    value={studyForm.speaker}
                    onChange={(val) => {
                      setStudyForm((prev) => ({ ...prev, speaker: val }));
                    }}
                    placeholder={t("Contoh: Ust. Ali Mansur", "Example: Ali Mansur")}
                    required
                    disabled={busy}
                    error={fieldErrors['speaker']}
                  />
                  <TextField
                    id={`${prefix}-location`}
                    label={t("Lokasi (opsional)", "Location (optional)")}
                    value={studyForm.location}
                    onChange={(val) => {
                      setStudyForm((prev) => ({ ...prev, location: val }));
                    }}
                    placeholder={t("Contoh: Ruang Utama", "Example: Main room")}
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
                  <label htmlFor={`${prefix}-isActive`}> {t("Kajian aktif (tampil di halaman publik & pengumuman gabungan)", "Active (shown publicly and in announcements)")} </label>
                </div>
                <TextField
                  id={`${prefix}-notes`}
                  label={t("Catatan internal pengurus (opsional)", "Private notes (optional)")}
                  value={studyForm.notes}
                  onChange={(val) => {
                    setStudyForm((prev) => ({ ...prev, notes: val }));
                  }}
                  multiline
                  disabled={busy}
                  hint={t("Hanya terlihat oleh pengurus, tidak tampil di halaman publik atau pengumuman WA.", "Only staff can see this note.")}
                  error={fieldErrors['notes']}
                />
                <div className="actions">
                  <button type="submit" className="button-primary" disabled={busy}>
                    {busy
                      ? t("Menyimpan...", "Saving...")
                      : studyForm.editingId === null
                        ? t("Simpan Kajian", "Save study group")
                        : t("Simpan Perubahan", "Save changes")}
                  </button>
                  <button
                    type="button"
                    className="button-secondary"
                    disabled={busy}
                    onClick={() => {
                      setFormOpen(false);
                      clearFormMessages();
                    }}
                  > {t("Batal", "Cancel")} </button>
                </div>
              </form>
            </section>
          ) : null}

          {groupedStudies.length === 0 ? (
            <section className="panel">
              <p className="muted">{t("Belum ada jadwal kajian rutin yang dicatat.", "No study groups yet.")}</p>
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
                                  {study.isActive ? t("Aktif", "Active") : t("Nonaktif", "Inactive")}
                                </span>
                              </div>
                            </div>
                          </div>

                          <p className="entry-row-sub"> {t("Pemateri:", "Teacher:")} {study.speaker}
                            {study.location.trim() !== '' ? ` · Lokasi: ${study.location}` : ''}
                          </p>
                          {study.notes.trim() !== '' ? (
                            <p className="entry-row-internal"> {t("Catatan internal pengurus:", "Private notes:")} {study.notes}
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
                              > {t("Ubah", "Edit")} </button>
                              <button
                                type="button"
                                className="button-secondary button-compact"
                                disabled={busy}
                                onClick={() => {
                                  setDeleteTarget({ kind: 'study', item: study });
                                }}
                              > {t("Hapus", "Remove")} </button>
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
              > {t("+ Pengumuman", "+ Announcement")} </button>
            </div>
          ) : null}

          {canWrite && formOpen ? (
            <section className="panel" aria-label={t("Formulir pengumuman masjid", "Announcement form")}>
              <h3>
                {announcementForm.editingId === null
                  ? t("Tambah Pengumuman", "Add announcement")
                  : t("Ubah Pengumuman", "Edit announcement")}
              </h3>
              <FormAlert message={alertMessage} items={alertItems} />

              <form
                className="form"
                noValidate
                onSubmit={(e) => void handleSubmitAnnouncement(e)}
              >
                <TextField
                  id={`${prefix}-title`}
                  label={t("Judul pengumuman", "Title")}
                  value={announcementForm.title}
                  onChange={(val) => {
                    setAnnouncementForm((prev) => ({ ...prev, title: val }));
                  }}
                  placeholder={t("Contoh: Kerja Bakti Masjid", "Example: Volunteer day")}
                  required
                  disabled={busy}
                  error={fieldErrors['title']}
                />
                <TextField
                  id={`${prefix}-body`}
                  label={t("Isi pengumuman", "Message")}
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
                    label={t("Tanggal mulai", "Start date")}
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
                    label={t("Tanggal berakhir (opsional)", "End date (optional)")}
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
                  <label htmlFor={`${prefix}-showOnPublic`}> {t("Tampilkan di halaman publik & pengumuman gabungan", "Show publicly and in combined announcement")} </label>
                </div>
                <div className="actions">
                  <button type="submit" className="button-primary" disabled={busy}>
                    {busy
                      ? t("Menyimpan...", "Saving...")
                      : announcementForm.editingId === null
                        ? t("Simpan Pengumuman", "Save announcement")
                        : t("Simpan Perubahan", "Save changes")}
                  </button>
                  <button
                    type="button"
                    className="button-secondary"
                    disabled={busy}
                    onClick={() => {
                      setFormOpen(false);
                      clearFormMessages();
                    }}
                  > {t("Batal", "Cancel")} </button>
                </div>
              </form>
            </section>
          ) : null}

          {announcements.length === 0 ? (
            <section className="panel">
              <p className="muted">{t("Belum ada pengumuman yang dibuat untuk masjid ini.", "No announcements yet.")}</p>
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
                        {ann.showOnPublic ? t("Publik", "Public") : 'Internal'}
                      </span>
                    </div>

                    <h3>{ann.title}</h3>
                    <p className="schedule-ann-body">{ann.body}</p>
                    <p className="field-hint"> {t("Berlaku", "Valid")} {formatDate(ann.startsAt)}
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
                        > {t("Ubah", "Edit")} </button>
                        <button
                          type="button"
                          className="button-secondary button-compact"
                          disabled={busy}
                          onClick={() => {
                            setDeleteTarget({ kind: 'announcement', item: ann });
                          }}
                        > {t("Hapus", "Remove")} </button>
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
              ? t("Hapus Jadwal Jumat?", "Remove Friday schedule?")
              : deleteTarget.kind === 'study'
                ? t("Hapus Kajian Rutin?", "Remove study group?")
                : t("Hapus Pengumuman?", "Remove announcement?")
          }
          confirmLabel={t("Hapus", "Remove")}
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
              <> {t("Jadwal Jumat tanggal", "Friday service on")}{' '}
                <strong>{formatDate(deleteTarget.item.fridayDate)}</strong> {t("akan dihapus.", "will be removed.")} </>
            ) : deleteTarget.kind === 'study' ? (
              <> {t("Kajian", "Study groups")} <strong>{deleteTarget.item.title}</strong> {t("akan dihapus dari daftar kajian rutin.", "will be removed from study groups.")} </>
            ) : (
              <> {t("Pengumuman", "Announcements")} <strong>{deleteTarget.item.title}</strong> {t("akan dihapus.", "will be removed.")} </>
            )}
          </p>
        </ConfirmDialog>
      ) : null}

      {copyFallbackText !== null ? (
        <CopyFallbackModal
          title={t("Salin Pengumuman Jumat Gabungan", "Copy combined Friday announcement")}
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
