import { useEffect, useState } from 'react';
import { dayOfWeekLabel } from '../../../domain/schedule';
import type { PublicTvDto } from '../../../shared/contracts';
import { apiClient } from '../../api/client';
import { readTvSnapshot, writeTvSnapshot } from '../../api/read-cache';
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
  | { slug: string; status: 'ready'; data: PublicTvDto; waitingSignal: boolean }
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
        setDisplayState({ slug, status: 'ready', data: res.data, waitingSignal: false });
        return;
      }

      if (res.error.code === 'NOT_FOUND') {
        setDisplayState({ slug, status: 'not-found' });
        return;
      }

      setDisplayState((prev) => {
        if (prev?.slug === slug && prev.status === 'ready') {
          return { ...prev, waitingSignal: true };
        }
        const cached = readTvSnapshot(slug);
        if (cached !== null) {
          return { slug, status: 'ready', data: cached.data, waitingSignal: true };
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
        aria-label="Memuat Layar TV Masjid"
      >
        <section className="tv-state-card" aria-live="polite">
          <BrandMark className="tv-brand-mark" />
          <h1>Layar TV Masjid</h1>
          <p className="tv-state-text">Menyiapkan jadwal sholat dan informasi masjid...</p>
        </section>
      </main>
    );
  }

  if (activeState.status === 'not-found') {
    return (
      <main
        className="tv-screen tv-screen-state"
        data-tv-theme="dark_emerald"
        aria-label="Layar TV tidak tersedia"
      >
        <section className="tv-state-card">
          <BrandMark className="tv-brand-mark" />
          <h1>Layar TV Belum Tersedia</h1>
          <p className="tv-state-text">
            Layar TV masjid ini tidak ditemukan atau halaman publik masjid belum diaktifkan oleh
            pengurus.
          </p>
        </section>
      </main>
    );
  }

  if (activeState.status === 'error') {
    return (
      <main
        className="tv-screen tv-screen-state"
        data-tv-theme="dark_emerald"
        aria-label="Gagal memuat Layar TV"
      >
        <section className="tv-state-card">
          <BrandMark className="tv-brand-mark" />
          <h1>Layar TV Masjid</h1>
          <StatusBanner tone="danger" message={activeState.message} />
          <div className="actions">
            <button
              type="button"
              className="tv-control-btn tv-control-btn-primary"
              onClick={() => {
                setDisplayState(null);
                setRetryTick((c) => c + 1);
              }}
            >
              Coba lagi
            </button>
          </div>
        </section>
      </main>
    );
  }

  const tv = activeState.data;
  const { masjid, settings, cash, targets, fridaySchedules, regularStudies, announcements } = tv;
  const clock = extractLocalClock(now, masjid.timeZone);
  const prayerDisplay = computeTvPrayerDisplay(tv, clock);
  const currentSlideIndex = resolveSlideIndex(slideIndex, slidesCount);
  const currentSlide: TvSlide = slides[currentSlideIndex] ?? {
    id: 'welcome',
    kind: 'welcome',
    label: 'Informasi Masjid',
  };
  const showQrisPanel = settings.showQris && masjid.qrisDataUrl !== null;
  const weekConventionLabel =
    masjid.fridayWeekMode === 'fri_thu' ? 'Jumat - Kamis' : 'Sabtu - Jumat';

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
          <div className="tv-header-status">
            {activeState.waitingSignal ? (
              <span className="tv-signal-pill" role="status" data-testid="tv-signal-status">
                Menunggu sinyal
              </span>
            ) : null}
            <button
              type="button"
              className="tv-control-btn"
              aria-pressed={isFullscreen}
              onClick={() => {
                void handleToggleFullscreen();
              }}
            >
              {isFullscreen ? 'Keluar Layar Penuh' : 'Layar Penuh'}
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

      <section className="tv-prayer-strip" aria-label="Jadwal waktu sholat lokal">
        <div className="tv-next-prayer" data-testid="tv-next-prayer">
          <span className="tv-next-label">
            Menuju {prayerDisplay.nextPrayer.label}
            {prayerDisplay.nextPrayer.isTomorrow ? ' (Besok)' : ''}
          </span>
          <span className="tv-countdown tabular-nums" data-testid="tv-countdown">
            {formatCountdown(prayerDisplay.nextPrayer.remainingSeconds)}
          </span>
          <span className="tv-next-meta tabular-nums">
            Pukul {prayerDisplay.nextPrayer.time} {clock.zoneShortLabel} · Terbit{' '}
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
              <span className="tv-slide-eyebrow">Informasi Masjid</span>
              <h2>{currentSlide.label}</h2>
            </div>

            {slidesCount > 1 ? (
              <div className="tv-slide-controls" role="group" aria-label="Kontrol slide layar TV">
                <span className="tv-slide-counter tabular-nums" data-testid="tv-slide-counter">
                  {String(currentSlideIndex + 1)} / {String(slidesCount)}
                </span>
                <button
                  type="button"
                  className="tv-control-btn"
                  onClick={() => {
                    setSlideIndex((prev) => resolveSlideIndex(prev - 1, slidesCount));
                  }}
                >
                  Sebelumnya
                </button>
                <button
                  type="button"
                  className="tv-control-btn"
                  aria-pressed={isPaused}
                  onClick={() => {
                    setIsPaused((prev) => !prev);
                  }}
                >
                  {isPaused ? 'Lanjutkan' : 'Jeda'}
                </button>
                <button
                  type="button"
                  className="tv-control-btn"
                  onClick={() => {
                    setSlideIndex((prev) => resolveSlideIndex(prev + 1, slidesCount));
                  }}
                >
                  Berikutnya
                </button>
              </div>
            ) : null}
          </div>

          <div className="tv-slide-body">
            {currentSlide.kind === 'cash' && cash !== null ? (
              <div className="tv-cash-layout">
                <div className="tv-cash-hero">
                  <span className="tv-cash-label">Saldo Kas Masjid</span>
                  <span className="tv-cash-balance tabular-nums" data-testid="tv-cash-balance">
                    {formatRupiah(cash.summary.closingBalance)}
                  </span>
                  <p className="tv-cash-period">
                    Periode {formatDate(cash.period.from)} s.d. {formatDate(cash.period.to)} (
                    {weekConventionLabel})
                  </p>
                </div>

                <div className="tv-cash-stats">
                  <div className="tv-stat-box">
                    <span className="tv-stat-label">Uang Masuk</span>
                    <span className="tv-stat-value tv-stat-income tabular-nums">
                      {formatRupiah(cash.summary.income)}
                    </span>
                  </div>
                  <div className="tv-stat-box">
                    <span className="tv-stat-label">Uang Keluar</span>
                    <span className="tv-stat-value tv-stat-expense tabular-nums">
                      {formatRupiah(cash.summary.expense)}
                    </span>
                  </div>
                </div>

                {cash.fundBalances.length > 0 ? (
                  <ul className="tv-fund-grid" aria-label="Saldo per dana masjid">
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

                <p className="tv-slide-footnote">
                  Diperbarui {formatDateTime(cash.issuedAt, masjid.timeZone)}
                </p>
              </div>
            ) : null}

            {currentSlide.kind === 'schedules' ? (
              <div className="tv-schedules-grid">
                {fridaySchedules.length > 0 ? (
                  <div className="tv-schedule-col">
                    <h3 className="tv-col-heading">Jadwal Khutbah Jumat</h3>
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
                              {idx === 0 ? <span className="tv-badge">Terdekat</span> : null}
                            </div>
                            <p className="tv-info-primary">Khatib: {item.khatib}</p>
                            {officers.length > 0 ? (
                              <p className="tv-info-sub">{officers.join(' · ')}</p>
                            ) : null}
                            {item.topic.trim() !== '' ? (
                              <p className="tv-info-sub">Topik: {item.topic}</p>
                            ) : null}
                          </article>
                        );
                      })}
                    </div>
                  </div>
                ) : null}

                {regularStudies.length > 0 ? (
                  <div className="tv-schedule-col">
                    <h3 className="tv-col-heading">Kajian Rutin</h3>
                    <div className="tv-card-stack">
                      {regularStudies.slice(0, MAX_TV_STUDIES).map((study) => {
                        const dayLabel =
                          Number.isInteger(study.dayOfWeek) &&
                          study.dayOfWeek >= 0 &&
                          study.dayOfWeek <= 6
                            ? dayOfWeekLabel(study.dayOfWeek)
                            : '';
                        const timeMeta = [dayLabel, study.startTime]
                          .filter((part) => part !== '')
                          .join(' ');
                        const detailParts = [
                          `Pemateri: ${study.speaker}`,
                          study.location.trim() !== '' ? `Lokasi: ${study.location}` : '',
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
                        <span>
                          Terkumpul {formatRupiah(target.collectedAmount)} dari{' '}
                          {formatRupiah(target.targetAmount)}
                        </span>
                        <span>Sisa {formatRupiah(target.remainingAmount)}</span>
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
                    <p className="tv-info-sub">
                      Berlaku {formatDate(ann.startsAt)}
                      {ann.endsAt !== null ? ` s.d. ${formatDate(ann.endsAt)}` : ' hingga selesai'}
                    </p>
                  </article>
                ))}
              </div>
            ) : null}

            {currentSlide.kind === 'welcome' ? (
              <div className="tv-welcome-card">
                <h3>Selamat Datang di {masjid.name}</h3>
                {masjid.address !== '' ? <p className="tv-welcome-address">{masjid.address}</p> : null}
                <p className="tv-welcome-note">
                  Luruskan dan rapatkan shaf, nonaktifkan nada dering ponsel selama ibadah
                  berlangsung.
                </p>
              </div>
            ) : null}
          </div>

          {slidesCount > 1 ? (
            <div className="tv-slide-dots" role="group" aria-label="Pilih slide layar TV">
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
          <aside className="tv-qris-panel" aria-label="QRIS donasi masjid">
            <h2>Infak via QRIS</h2>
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
            <p className="tv-qris-hint">
              Pindai kode QRIS dengan aplikasi pembayaran atau mobile banking Anda.
            </p>
          </aside>
        ) : null}
      </div>
    </main>
  );
}
