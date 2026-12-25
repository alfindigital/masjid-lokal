import { t, english, languageLink } from '../../ui/i18n';
import { selectCurrency } from '../../ui/book-money';
import { useEffect, useState } from 'react';
import { dayOfWeekLabel } from '../../../domain/schedule';
import type { PublicTvDto } from '../../../shared/contracts';
import { apiClient } from '../../api/client';
import { readTvSnapshot, writeTvSnapshot, forgetSnapshot } from '../../api/read-cache';
import { StatusBanner } from '../../ui/StatusBanner';
import { formatDate, formatDateTime, formatRupiah } from '../../ui/format';
import { BrandMark } from '../../ui/icons';
import {
  buildTvSlides,
  computeTvPrayerDisplay,
  extractLocalClock,
  formatCountdown,
  resolveSlideIndex,
  sanitizeTvSlideSeconds,
  TV_REFRESH_INTERVAL_MS,
  type TvSlide,
} from './tv-helpers';

interface TvDisplayPageProps {
  slug: string;
}

type TvDisplayState =
  | { slug: string; status: 'ready'; data: PublicTvDto; waitingSignal: boolean; savedAt: string }
  | { slug: string; status: 'not-found' }
  | { slug: string; status: 'error'; message: string };

const MAX_TV_FUNDS = 6;
const MAX_TV_FRIDAYS = 3;
const MAX_TV_STUDIES = 5;
const MAX_TV_TARGETS = 4;
const MAX_TV_ANNOUNCEMENTS = 3;

export function TvDisplayPage({ slug }: TvDisplayPageProps) {
  const [displayState, setDisplayState] = useState<TvDisplayState | null>(null);
  const [retryTick, setRetryTick] = useState(0);
  const [now, setNow] = useState<Date>(() => new Date());
  const [slideIndex, setSlideIndex] = useState(0);
  const [isPaused, setIsPaused] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(
    () => typeof document !== 'undefined' && document.fullscreenElement !== null,
  );

  // 1-second local clock ticker (drives digital clock, midnight rollover, and prayer countdown)
  useEffect(() => {
    const id = window.setInterval(() => {
      setNow(new Date());
    }, 1000);
    return () => {
      window.clearInterval(id);
    };
  }, []);

  // Fullscreen status synchronization
  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(document.fullscreenElement !== null);
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => {
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
    };
  }, []);

  // Initial load + 5-minute refresh + online/offline resilience with snapshot fallback
  useEffect(() => {
    let active = true;
    let latestSeq = 0;

    const syncFromServer = async () => {
      const seq = ++latestSeq;
      const res = await apiClient.getPublicTv(slug);
      if (!active || seq !== latestSeq) return;

      if (res.ok) {
        writeTvSnapshot(slug, res.data);
        setDisplayState({ slug, status: 'ready', data: res.data, waitingSignal: false, savedAt: new Date().toISOString() });
        return;
      }

      if (res.error.code === 'NOT_FOUND') {
        forgetSnapshot('tv',slug);
        setDisplayState({ slug, status: 'not-found' });
        return;
      }

      setDisplayState((prev) => {
        if (prev?.slug === slug && prev.status === 'ready') {
          return { ...prev, waitingSignal: true };
        }
        const cached = readTvSnapshot(slug);
        if (cached !== null) {
          return { slug, status: 'ready', data: cached.data, waitingSignal: true, savedAt: cached.cachedAt };
        }
        return { slug, status: 'error', message: res.error.message };
      });
    };

    void syncFromServer();

    const refreshId = window.setInterval(() => {
      void syncFromServer();
    }, TV_REFRESH_INTERVAL_MS);

    const handleOnline = () => {
      void syncFromServer();
    };
    const handleOffline = () => {
      setDisplayState((prev) =>
        prev?.slug === slug && prev.status === 'ready'
          ? { ...prev, waitingSignal: true }
          : prev,
      );
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      active = false;
      window.clearInterval(refreshId);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [slug, retryTick]);

  const activeState = displayState?.slug === slug ? displayState : null;
  const readyData = activeState?.status === 'ready' ? activeState.data : null;
  const slides: TvSlide[] = readyData !== null ? buildTvSlides(readyData) : [];
  const slidesCount = slides.length;
  const slideSeconds = sanitizeTvSlideSeconds(readyData?.settings.slideSeconds);

  // Auto-rotate slides every slideSeconds seconds unless paused or single slide
  useEffect(() => {
    if (isPaused || slidesCount <= 1) {
      return undefined;
    }
    const id = window.setInterval(() => {
      setSlideIndex((prev) => (prev + 1) % slidesCount);
    }, slideSeconds * 1000);
    return () => {
      window.clearInterval(id);
    };
  }, [isPaused, slidesCount, slideSeconds]);

  async function handleToggleFullscreen() {
    try {
      if (document.fullscreenElement === null) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Ignore fullscreen rejection in unsupported or restricted kiosk contexts.
    }
  }

  if (activeState === null) {
    return (
      <main
        className="tv-screen tv-screen-state"
        data-tv-theme="dark_emerald"
        aria-label={t("Memuat Layar TV Masjid", "Loading display")}
      >
        <section className="tv-state-card" aria-live="polite">
          <BrandMark className="tv-brand-mark" />
          <h1>{t("Layar TV Masjid", "Mosque display")}</h1>
          <p className="tv-state-text">{t("Menyiapkan jadwal sholat dan informasi masjid...", "Preparing prayer times and mosque updates...")}</p>
        </section>
      </main>
    );
  }

  if (activeState.status === 'not-found') {
    return (
      <main
        className="tv-screen tv-screen-state"
        data-tv-theme="dark_emerald"
        aria-label={t("Layar TV tidak tersedia", "Display unavailable")}
      >
        <section className="tv-state-card">
          <BrandMark className="tv-brand-mark" />
          <h1>{t("Layar TV Belum Tersedia", "Display unavailable")}</h1>
          <p className="tv-state-text"> {t("Layar TV masjid ini tidak ditemukan atau halaman publik masjid belum diaktifkan oleh pengurus.", "This display was not found or is not public.")} </p>
        </section>
      </main>
    );
  }

  if (activeState.status === 'error') {
    return (
      <main
        className="tv-screen tv-screen-state"
        data-tv-theme="dark_emerald"
        aria-label={t("Gagal memuat Layar TV", "Cannot load display")}
      >
        <section className="tv-state-card">
          <BrandMark className="tv-brand-mark" />
          <h1>{t("Layar TV Masjid", "Mosque display")}</h1>
          <StatusBanner tone="danger" message={activeState.message} />
          <div className="actions">
            <button
              type="button"
              className="tv-control-btn tv-control-btn-primary"
              onClick={() => {
                setDisplayState(null);
                setRetryTick((c) => c + 1);
              }}
            > {t("Coba lagi", "Retry")} </button>
          </div>
        </section>
      </main>
    );
  }

  const tv = activeState.data;
  const { masjid, settings, cash, targets, fridaySchedules, regularStudies, announcements } = tv;
  selectCurrency(masjid.currency);
  const clock = extractLocalClock(now, masjid.timeZone);
  const prayerDisplay = computeTvPrayerDisplay(tv, clock);
  const currentSlideIndex = resolveSlideIndex(slideIndex, slidesCount);
  const currentSlide: TvSlide = slides[currentSlideIndex] ?? {
    id: 'welcome',
    kind: 'welcome',
    label: t("Informasi Masjid", "Mosque information"),
  };
  const showQrisPanel = settings.showQris && masjid.qrisDataUrl !== null;
  const weekConventionLabel =
    masjid.fridayWeekMode === 'fri_thu' ? t("Jumat - Kamis", "Friday to Thursday") : t("Sabtu - Jumat", "Saturday to Friday");

  return (
    <main
      className="tv-screen"
      data-tv-theme={settings.theme}
      aria-label={`Layar TV ${masjid.name}`}
    >
      <header className="tv-header">
        <div className="tv-identity">
          {masjid.logoDataUrl !== null ? (
            <img className="tv-logo" src={masjid.logoDataUrl} alt={`Logo ${masjid.name}`} />
          ) : (
            <BrandMark className="tv-brand-mark" />
          )}
          <div className="tv-identity-text">
            <h1>{masjid.name}</h1>
            {masjid.city !== '' ? <p className="tv-city">{masjid.city}</p> : null}
          </div>
        </div>

        <div className="tv-header-right">
            <a href={languageLink()} hrefLang={english ? "id" : "en"}>{english ? "Indonesia" : "English"}</a>
          <div className="tv-header-status">
            {activeState.waitingSignal ? (
              <span className="tv-signal-pill" role="status" data-testid="tv-signal-status"> {t("Menunggu sinyal", "Waiting for connection")} | {t("Data lama, belum terverifikasi", "Unverified snapshot")} | {masjid.name} | {masjid.currency} | {activeState.savedAt}</span>
            ) : null}
            <button
              type="button"
              className="tv-control-btn"
              aria-pressed={isFullscreen}
              onClick={() => {
                void handleToggleFullscreen();
              }}
            >
              {isFullscreen ? t("Keluar Layar Penuh", "Exit full screen") : t("Layar Penuh", "Full screen")}
            </button>
          </div>

          <div className="tv-clock-block">
            <div className="tv-clock-row">
              <time className="tv-clock tabular-nums" data-testid="tv-clock">
                {clock.timeText}
              </time>
              <span className="tv-clock-zone">{clock.zoneShortLabel}</span>
            </div>
            <p className="tv-date" data-testid="tv-date">
              {clock.dateLabel}
            </p>
          </div>
        </div>
      </header>

      <section className="tv-prayer-strip" aria-label={t("Jadwal waktu sholat lokal", "Local prayer times")}>
        <div className="tv-next-prayer" data-testid="tv-next-prayer">
          <span className="tv-next-label"> {t("Menuju", "Until")} {prayerDisplay.nextPrayer.label}
            {prayerDisplay.nextPrayer.isTomorrow ? ' (Besok)' : ''}
          </span>
          <span className="tv-countdown tabular-nums" data-testid="tv-countdown">
            {formatCountdown(prayerDisplay.nextPrayer.remainingSeconds)}
          </span>
          <span className="tv-next-meta tabular-nums"> {t("Pukul", "At")} {prayerDisplay.nextPrayer.time} {clock.zoneShortLabel} {t("· Terbit", "· Sunrise")}{' '}
            {prayerDisplay.terbitTime}
          </span>
        </div>

        <ul className="tv-prayer-grid">
          {prayerDisplay.obligatory.map((item) => (
            <li
              key={item.key}
              className={item.isNext ? 'tv-prayer-card tv-prayer-card-next' : 'tv-prayer-card'}
              data-prayer-key={item.key}
              data-next={item.isNext ? 'true' : undefined}
            >
              <span className="tv-prayer-name">{item.label}</span>
              <span className="tv-prayer-time tabular-nums">{item.time}</span>
            </li>
          ))}
        </ul>
      </section>

      <div className={showQrisPanel ? 'tv-stage tv-stage-with-qris' : 'tv-stage tv-stage-single'}>
        <section
          className="tv-slide-panel"
          aria-label={`Slide ${currentSlide.label}`}
          data-slide-kind={currentSlide.kind}
        >
          <div className="tv-slide-head">
            <div className="tv-slide-title-group">
              <span className="tv-slide-eyebrow">{t("Informasi Masjid", "Mosque information")}</span>
              <h2>{currentSlide.label}</h2>
            </div>

            {slidesCount > 1 ? (
              <div className="tv-slide-controls" role="group" aria-label={t("Kontrol slide layar TV", "Slide controls")}>
                <span className="tv-slide-counter tabular-nums" data-testid="tv-slide-counter">
                  {String(currentSlideIndex + 1)} / {String(slidesCount)}
                </span>
                <button
                  type="button"
                  className="tv-control-btn"
                  onClick={() => {
                    setSlideIndex((prev) => resolveSlideIndex(prev - 1, slidesCount));
                  }}
                > {t("Sebelumnya", "Previous")} </button>
                <button
                  type="button"
                  className="tv-control-btn"
                  aria-pressed={isPaused}
                  onClick={() => {
                    setIsPaused((prev) => !prev);
                  }}
                >
                  {isPaused ? t("Lanjutkan", "Resume") : t("Jeda", "Pause")}
                </button>
                <button
                  type="button"
                  className="tv-control-btn"
                  onClick={() => {
                    setSlideIndex((prev) => resolveSlideIndex(prev + 1, slidesCount));
                  }}
                > {t("Berikutnya", "Next")} </button>
              </div>
            ) : null}
          </div>

          <div className="tv-slide-body">
            {currentSlide.kind === 'cash' && cash !== null ? (
              <div className="tv-cash-layout">
                <div className="tv-cash-hero">
                  <span className="tv-cash-label">{t("Saldo Kas Masjid", "Mosque balance")}</span>
                  <span className="tv-cash-balance tabular-nums" data-testid="tv-cash-balance">
                    {formatRupiah(cash.summary.closingBalance)}
                  </span>
                  <p className="tv-cash-period"> {t("Periode", "Period")} {formatDate(cash.period.from)} {t("s.d.", "to")} {formatDate(cash.period.to)} (
                    {weekConventionLabel})
                  </p>
                </div>

                <div className="tv-cash-stats">
                  <div className="tv-stat-box">
                    <span className="tv-stat-label">{t("Uang Masuk", "Income")}</span>
                    <span className="tv-stat-value tv-stat-income tabular-nums">
                      {formatRupiah(cash.summary.income)}
                    </span>
                  </div>
                  <div className="tv-stat-box">
                    <span className="tv-stat-label">{t("Uang Keluar", "Expenses")}</span>
                    <span className="tv-stat-value tv-stat-expense tabular-nums">
                      {formatRupiah(cash.summary.expense)}
                    </span>
                  </div>
                </div>

                {cash.fundBalances.length > 0 ? (
                  <ul className="tv-fund-grid" aria-label={t("Saldo per dana masjid", "Balances by fund")}>
                    {cash.fundBalances.slice(0, MAX_TV_FUNDS).map((fund) => (
                      <li key={fund.fundId} className="tv-fund-item">
                        <span className="tv-fund-name">{fund.fundName}</span>
                        <span className="tv-fund-amount tabular-nums">
                          {formatRupiah(fund.balance)}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : null}

                <p className="tv-slide-footnote"> {t("Diperbarui", "Updated")} {formatDateTime(cash.issuedAt, masjid.timeZone)}
                </p>
              </div>
            ) : null}

            {currentSlide.kind === 'schedules' ? (
              <div className="tv-schedules-grid">
                {fridaySchedules.length > 0 ? (
                  <div className="tv-schedule-col">
                    <h3 className="tv-col-heading">{t("Jadwal Khutbah Jumat", "Friday sermons")}</h3>
                    <div className="tv-card-stack">
                      {fridaySchedules.slice(0, MAX_TV_FRIDAYS).map((item, idx) => {
                        const officers = [
                          item.imam.trim() !== '' ? `Imam: ${item.imam}` : '',
                          item.muazin.trim() !== '' ? `Muazin: ${item.muazin}` : '',
                          item.bilal.trim() !== '' ? `Bilal: ${item.bilal}` : '',
                        ].filter((part) => part !== '');
                        return (
                          <article key={item.id} className="tv-info-card">
                            <div className="tv-info-head">
                              <span className="tv-info-date">{formatDate(item.fridayDate)}</span>
                              {idx === 0 ? <span className="tv-badge">{t("Terdekat", "Upcoming")}</span> : null}
                            </div>
                            <p className="tv-info-primary">{t("Khatib:", "Speaker:")} {item.khatib}</p>
                            {officers.length > 0 ? (
                              <p className="tv-info-sub">{officers.join(' · ')}</p>
                            ) : null}
                            {item.topic.trim() !== '' ? (
                              <p className="tv-info-sub">{t("Topik:", "Topic:")} {item.topic}</p>
                            ) : null}
                          </article>
                        );
                      })}
                    </div>
                  </div>
                ) : null}

                {regularStudies.length > 0 ? (
                  <div className="tv-schedule-col">
                    <h3 className="tv-col-heading">{t("Kajian Rutin", "Study groups")}</h3>
                    <div className="tv-card-stack">
                      {regularStudies.slice(0, MAX_TV_STUDIES).map((study) => {
                        const dayLabel =
                          Number.isInteger(study.dayOfWeek) &&
                          study.dayOfWeek >= 0 &&
                          study.dayOfWeek <= 6
                            ? dayOfWeekLabel(study.dayOfWeek, english)
                            : '';
                        const timeMeta = [dayLabel, study.startTime]
                          .filter((part) => part !== '')
                          .join(' ');
                        const detailParts = [
                          `${t('Pemateri', 'Teacher')}: ${study.speaker}`,
                          study.location.trim() !== '' ? `${t('Lokasi', 'Location')}: ${study.location}` : '',
                        ].filter((part) => part !== '');
                        return (
                          <article key={study.id} className="tv-info-card">
                            <div className="tv-info-head">
                              <span className="tv-info-primary">{study.title}</span>
                              {timeMeta !== '' ? (
                                <span className="tv-badge tabular-nums">{timeMeta}</span>
                              ) : null}
                            </div>
                            <p className="tv-info-sub">{detailParts.join(' · ')}</p>
                          </article>
                        );
                      })}
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}

            {currentSlide.kind === 'targets' ? (
              <div className="tv-targets-grid">
                {targets.slice(0, MAX_TV_TARGETS).map((target) => {
                  const clampedPercent = Math.max(0, Math.min(100, target.percent));
                  return (
                    <article key={target.id} className="tv-info-card tv-target-card">
                      <div className="tv-info-head">
                        <span className="tv-info-primary">{target.title}</span>
                        <span className="tv-target-percent tabular-nums">
                          {String(target.percent)}%
                        </span>
                      </div>
                      {target.description !== '' ? (
                        <p className="tv-info-sub">{target.description}</p>
                      ) : null}
                      <progress
                        className="tv-progress"
                        max={100}
                        value={clampedPercent}
                        aria-label={`Progres ${target.title}`}
                      />
                      <div className="tv-target-meta tabular-nums">
                        <span> {t("Terkumpul", "Raised")} {formatRupiah(target.collectedAmount)} {t("dari", "of")}{' '}
                          {formatRupiah(target.targetAmount)}
                        </span>
                        <span>{t("Sisa", "Remaining")} {formatRupiah(target.remainingAmount)}</span>
                      </div>
                    </article>
                  );
                })}
              </div>
            ) : null}

            {currentSlide.kind === 'announcements' ? (
              <div className="tv-announcements-list">
                {announcements.slice(0, MAX_TV_ANNOUNCEMENTS).map((ann) => (
                  <article key={ann.id} className="tv-info-card tv-announcement-card">
                    <h3 className="tv-announcement-title">{ann.title}</h3>
                    <p className="tv-announcement-body">{ann.body}</p>
                    <p className="tv-info-sub"> {t("Berlaku", "Valid")} {formatDate(ann.startsAt)}
                      {ann.endsAt !== null ? ` ${t("s.d.", "to")} ${formatDate(ann.endsAt)}` : t(" hingga selesai", " until further notice")}
                    </p>
                  </article>
                ))}
              </div>
            ) : null}

            {currentSlide.kind === 'welcome' ? (
              <div className="tv-welcome-card">
                <h3>{t("Selamat Datang di", "Welcome to")} {masjid.name}</h3>
                {masjid.address !== '' ? <p className="tv-welcome-address">{masjid.address}</p> : null}
                <p className="tv-welcome-note"> {t("Luruskan dan rapatkan shaf, nonaktifkan nada dering ponsel selama ibadah berlangsung.", "Straighten the rows and silence your phone.")} </p>
              </div>
            ) : null}
          </div>

          {slidesCount > 1 ? (
            <div className="tv-slide-dots" role="group" aria-label={t("Pilih slide layar TV", "Select slide")}>
              {slides.map((slide, idx) => (
                <button
                  key={slide.id}
                  type="button"
                  className={
                    idx === currentSlideIndex ? 'tv-slide-dot tv-slide-dot-active' : 'tv-slide-dot'
                  }
                  aria-current={idx === currentSlideIndex ? 'true' : undefined}
                  onClick={() => {
                    setSlideIndex(idx);
                  }}
                >
                  {slide.label}
                </button>
              ))}
            </div>
          ) : null}
        </section>

        {showQrisPanel && masjid.qrisDataUrl !== null ? (
          <aside className="tv-qris-panel" aria-label={t("QRIS donasi masjid", "Mosque donation QRIS")}>
            <h2>{t("Infak via QRIS", "Donate via QRIS")}</h2>
            <div className="tv-qris-plate">
              <img
                className="tv-qris-img"
                src={masjid.qrisDataUrl}
                alt={`QRIS ${masjid.name}`}
              />
            </div>
            {masjid.qrisLabel.trim() !== '' ? (
              <p className="tv-qris-label">{masjid.qrisLabel}</p>
            ) : null}
            <p className="tv-qris-hint"> {t("Pindai kode QRIS dengan aplikasi pembayaran atau mobile banking Anda.", "Scan QRIS with your payment or banking app.")} </p>
          </aside>
        ) : null}
      </div>
    </main>
  );
}
