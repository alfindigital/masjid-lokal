import { t, english, languageLink } from '../../ui/i18n';
import { selectCurrency } from '../../ui/book-money';
import { useEffect, useState } from 'react';
import { dayOfWeekLabel } from '../../../domain/schedule';
import { formatRiceGrams } from '../../../domain/seasonal';
import type { PublicSummaryDto } from '../../../shared/contracts';
import { apiClient } from '../../api/client';
import { loadSnapshot, saveSnapshot, forgetSnapshot } from '../../api/read-cache';
import { StatusBanner } from '../../ui/StatusBanner';
import { formatDate, formatDateTime, formatRupiah } from '../../ui/format';
import { BrandMark } from '../../ui/icons';
import { CategoryChartSvg } from '../reports/CategoryChartSvg';
import { PUBLIC_TRANSFER_NOTE, publicLineKindLabel } from '../reports/csv';
import { hasPublicSeasonalContent } from '../tv/tv-helpers';

interface PublicMasjidPageProps {
  slug: string;
}

type PublicLoadState =
  | { slug: string; status: 'ready'; summary: PublicSummaryDto; fromCache: boolean; cachedAt?: string }
  | { slug: string; status: 'not-found' }
  | { slug: string; status: 'error'; message: string };

export function PublicMasjidPage({ slug }: PublicMasjidPageProps) {
  const [loadState, setLoadState] = useState<PublicLoadState | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    let active = true;
    void apiClient.getPublicSummary(slug).then((res) => {
      if (!active) return;

      if (res.ok) {
        saveSnapshot('public', slug, res.data);
        setLoadState({ slug, status: 'ready', summary: res.data, fromCache: false });
        return;
      }

      if (res.error.code === 'NOT_FOUND') {
        forgetSnapshot('public',slug);
        setLoadState({ slug, status: 'not-found' });
        return;
      }

      if (res.error.code === 'NETWORK_ERROR') {
        const cached = loadSnapshot<PublicSummaryDto>('public', slug);
        if (cached !== null) {
          setLoadState({ slug, status: 'ready', summary: cached.data, fromCache: true, cachedAt: cached.cachedAt });
          return;
        }
      }

      setLoadState({
        slug,
        status: 'error',
        message: res.error.message,
      });
    });

    return () => {
      active = false;
    };
  }, [slug, reloadTick]);

  const activeState = loadState?.slug === slug ? loadState : null;

  if (activeState === null) {
    return (
      <main className="public-shell">
        <header className="public-head">
          <div className="public-head-brand">
            <BrandMark />
            <div>
              <h1>{t("Transparansi Masjid", "Mosque transparency")}</h1>
              <p className="muted">{t("Halaman publik jamaah", "Community page")}</p>
            </div>
          </div>
        </header>
        <section className="panel" aria-live="polite">
          <p className="muted">{t("Memuat informasi publik masjid...", "Loading mosque information...")}</p>
        </section>
      </main>
    );
  }

  if (activeState.status === 'not-found') {
    return (
      <main className="public-shell">
        <header className="public-head">
          <div className="public-head-brand">
            <BrandMark />
            <div>
              <h1>Masjid Lokal</h1>
              <p className="muted">{t("Halaman Publik Masjid", "Public mosque page")}</p>
            </div>
          </div>
        </header>
        <section className="panel" aria-label={t("Halaman publik tidak tersedia", "Public page unavailable")}>
          <h2>{t("Halaman Belum Tersedia", "Page unavailable")}</h2>
          <p className="muted">{t("Halaman publik masjid tidak tersedia atau belum diaktifkan.", "The public mosque page is unavailable or has not been enabled.")}</p>
        </section>
      </main>
    );
  }

  if (activeState.status === 'error') {
    return (
      <main className="public-shell">
        <header className="public-head">
          <div className="public-head-brand">
            <BrandMark />
            <div>
              <h1>{t("Transparansi Masjid", "Mosque transparency")}</h1>
              <p className="muted">{t("Halaman publik jamaah", "Community page")}</p>
            </div>
          </div>
        </header>
        <section className="panel" aria-label={t("Gagal memuat halaman publik", "Could not load public page")}>
          <StatusBanner tone="danger" message={activeState.message} />
          <div className="actions">
            <button
              type="button"
              className="button-primary"
              onClick={() => {
                setLoadState(null);
                setReloadTick((c) => c + 1);
              }}
            > {t("Coba lagi", "Retry")} </button>
          </div>
        </section>
      </main>
    );
  }

  const { summary, fromCache } = activeState;
  const { masjid, cash, targets } = summary;
  selectCurrency(masjid.currency);
  const schedules = summary.schedules ?? null;
  const seasonal = summary.seasonal ?? null;
  const fridaySchedules = schedules?.fridaySchedules ?? [];
  const regularStudies = schedules?.regularStudies ?? [];
  const announcements = schedules?.announcements ?? [];
  const hasScheduleItems =
    fridaySchedules.length > 0 || regularStudies.length > 0 || announcements.length > 0;
  const hasSeasonalItems = hasPublicSeasonalContent(seasonal);
  const showCashHiddenNotice =
    cash === null &&
    !(targets.length === 0 && ((schedules !== null && hasScheduleItems) || hasSeasonalItems));
  const weekConventionLabel =
    masjid.fridayWeekMode === 'fri_thu' ? t("Jumat - Kamis", "Friday to Thursday") : t("Sabtu - Jumat", "Saturday to Friday");

  return (
    <main className="public-shell">
      <header className="public-head">
        <div className="public-head-brand">
          {masjid.logoDataUrl !== null ? (
            <img className="public-logo" src={masjid.logoDataUrl} alt={`Logo ${masjid.name}`} />
          ) : (
            <BrandMark />
          )}
          <div className="public-identity">
            <h1>{masjid.name}</h1>
            <a href={languageLink()} hrefLang={english ? "id" : "en"}>{english ? "Indonesia" : "English"}</a>
            {masjid.city !== '' ? <p className="muted">{masjid.city}</p> : null}
            {masjid.address !== '' ? <p className="public-address">{masjid.address}</p> : null}
          </div>
        </div>
      </header>

      {fromCache ? (
        <StatusBanner
          tone="warning"
          message={t("Data lama, belum terverifikasi", "Unverified offline snapshot")+" | "+masjid.name+" | "+(masjid.currency ?? "IDR")+" | "+(activeState.cachedAt ?? "")}
        />
      ) : null}

      <div className="data-stack">
        {cash === null ? (
          showCashHiddenNotice ? (
            <section className="panel" aria-label={t("Informasi kas publik", "Public finances")}>
              <h2>{t("Transparansi Kas", "Cash transparency")}</h2>
              <p className="muted"> {t("Masjid tidak menampilkan ringkasan kas pada halaman publik ini.", "This mosque does not publish a cash summary.")} </p>
            </section>
          ) : null
        ) : (
          <>
            <section className="panel" aria-label={t("Ringkasan kas Jumat", "Friday cash summary")}>
              <div className="report-period-head">
                <h2>{t("Ringkasan Kas Jumat", "Friday cash summary")}</h2>
                <p className="muted"> {t("Periode", "Period")} {formatDate(cash.period.from)} {t("s.d.", "to")} {formatDate(cash.period.to)} (
                  {weekConventionLabel})
                </p>
              </div>

              <div className="balance">
                <span className="balance-label">{t("Saldo kas masjid", "Mosque balance")}</span>
                <span className="balance-value tabular-nums" data-testid="public-closing-balance">
                  {formatRupiah(cash.summary.closingBalance)}
                </span>
              </div>

              <div className="summary-stats">
                <div className="stat-card">
                  <span className="stat-label">{t("Uang masuk", "Income")}</span>
                  <span className="stat-value stat-income tabular-nums">
                    {formatRupiah(cash.summary.income)}
                  </span>
                </div>
                <div className="stat-card">
                  <span className="stat-label">{t("Uang keluar", "Expenses")}</span>
                  <span className="stat-value stat-expense tabular-nums">
                    {formatRupiah(cash.summary.expense)}
                  </span>
                </div>
              </div>

              <dl className="report-summary-list">
                <div className="report-summary-row">
                  <dt>{t("Saldo sebelum periode", "Previous balance")}</dt>
                  <dd className="tabular-nums">{formatRupiah(cash.summary.openingBalance)}</dd>
                </div>
                {cash.summary.openingMovements !== 0 ? (
                  <div className="report-summary-row">
                    <dt>{t("Saldo awal dicatat", "Opening balance recorded")}</dt>
                    <dd className="tabular-nums">{formatRupiah(cash.summary.openingMovements)}</dd>
                  </div>
                ) : null}
                {cash.summary.adjustments !== 0 ? (
                  <div className="report-summary-row">
                    <dt>{t("Koreksi saldo awal", "Opening balance adjustment")}</dt>
                    <dd className="tabular-nums">{formatRupiah(cash.summary.adjustments)}</dd>
                  </div>
                ) : null}
                {cash.summary.transferIn !== 0 || cash.summary.transferOut !== 0 ? (
                  <div className="report-summary-row">
                    <dt>Transfer</dt>
                    <dd className="tabular-nums"> {t("Masuk", "Income")} {formatRupiah(cash.summary.transferIn)} {t("/ Keluar", "/ Out")}{' '}
                      {formatRupiah(cash.summary.transferOut)}
                    </dd>
                  </div>
                ) : null}
              </dl>

              {cash.summary.transferIn !== 0 || cash.summary.transferOut !== 0 ? (
                <p className="field-hint">{PUBLIC_TRANSFER_NOTE}</p>
              ) : null}

              <p className="field-hint"> {t("Diperbarui", "Updated")} {formatDateTime(cash.issuedAt, masjid.timeZone)}
              </p>
            </section>

            {cash.fundBalances.length > 0 ? (
              <section className="panel" aria-label={t("Saldo per dana", "Balances by fund")}>
                <h2>{t("Saldo per Dana", "Balances by fund")}</h2>
                <ul className="hub-list">
                  {cash.fundBalances.map((fund) => (
                    <li key={fund.fundId} className="hub-row">
                      <span className="hub-row-title">{fund.fundName}</span>
                      <span className="entry-amount tabular-nums">{formatRupiah(fund.balance)}</span>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            <section className="panel" aria-label={t("Grafik kas per kategori", "Cash chart by category")}>
              <h2>{t("Grafik Kas Per Kategori", "Cash by category")}</h2>
              <CategoryChartSvg breakdown={cash.categoryBreakdown} />
            </section>

            <section className="panel" aria-label={t("Catatan transaksi publik terbaru", "Latest public transactions")}>
              <div className="entries-header-row">
                <h2>{t("Catatan Transaksi Terbaru", "Recent transactions")}</h2>
                <span className="muted tabular-nums">
                  {String(cash.recentLines.length)} {t("catatan", "entries")}
                </span>
              </div>
              {cash.recentLines.length === 0 ? (
                <p className="muted">{t("Belum ada catatan transaksi pada periode ini.", "No transactions during this period.")}</p>
              ) : (
                <ol className="hub-list">
                  {cash.recentLines.map((line, index) => {
                    const amountText =
                      line.amount >= 0
                        ? `+${formatRupiah(line.amount)}`
                        : `-${formatRupiah(-line.amount)}`;
                    const amountClass =
                      line.kind === 'income'
                        ? 'entry-amount entry-amount-income'
                        : line.kind === 'expense'
                          ? 'entry-amount entry-amount-expense'
                          : 'entry-amount';
                    const title =
                      line.publicNote.trim() !== ''
                        ? line.publicNote.trim()
                        : (line.categoryName ?? publicLineKindLabel(line));
                    const meta = [
                      formatDate(line.date),
                      publicLineKindLabel(line),
                      line.categoryName ?? '',
                      `${line.fundName} / ${line.accountName}`,
                    ]
                      .filter((part) => part !== '')
                      .join(' · ');

                    return (
                      <li
                        key={`${line.entryId}:${line.fundId}:${line.accountId}:${String(index)}`}
                        className="report-line-item"
                      >
                        <div className="entry-row-top">
                          <div className="entry-row-title-wrap">
                            <span className="entry-row-title">{title}</span>
                            <span className="hub-row-sub">{meta}</span>
                          </div>
                          <span className={`${amountClass} tabular-nums`}>{amountText}</span>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}
            </section>
          </>
        )}

        {targets.length > 0 ? (
          <section className="panel" aria-label={t("Target dana program masjid", "Mosque fundraising goals")}>
            <h2>{t("Target Dana Program", "Fundraising goals")}</h2>
            <div className="public-targets-list">
              {targets.map((target) => {
                const clampedPercent = Math.max(0, Math.min(100, target.percent));
                return (
                  <article key={target.id} className="public-target-card">
                    <div className="target-mini-head">
                      <span
                        className={
                          target.status === 'completed'
                            ? 'entry-badge entry-badge-neutral'
                            : 'entry-badge entry-badge-primary'
                        }
                      >
                        {target.status === 'completed' ? t("Tercapai", "Reached") : t("Aktif", "Active")}
                      </span>
                      <span className="target-mini-percent tabular-nums">
                        {String(target.percent)}%
                      </span>
                    </div>
                    <h3>{target.title}</h3>
                    {target.description !== '' ? (
                      <p className="muted">{target.description}</p>
                    ) : null}
                    <progress
                      className="target-progress"
                      max={100}
                      value={clampedPercent}
                      aria-label={`Progres ${target.title}`}
                    />
                    <div className="target-mini-meta">
                      <span className="tabular-nums"> {t("Terkumpul", "Raised")} {formatRupiah(target.collectedAmount)} {t("dari", "of")}{' '}
                        {formatRupiah(target.targetAmount)}
                      </span>
                      <span className="tabular-nums"> {t("Sisa", "Remaining")} {formatRupiah(target.remainingAmount)}
                      </span>
                    </div>
                    <p className="field-hint"> {t("Periode", "Period")} {formatDate(target.startDate)}
                      {target.endDate !== null ? ` ${t("s.d.", "to")} ${formatDate(target.endDate)}` : ''}
                    </p>
                  </article>
                );
              })}
            </div>
          </section>
        ) : null}

        {schedules !== null ? (
          <>
            {fridaySchedules.length > 0 ? (
              <section className="panel" aria-label={t("Jadwal khutbah Jumat", "Friday sermon schedule")}>
                <h2>{t("Jadwal Khutbah Jumat", "Friday sermons")}</h2>
                <div className="public-targets-list">
                  {fridaySchedules.map((item, index) => {
                    const officers = [
                      item.imam.trim() !== '' ? `Imam: ${item.imam}` : '',
                      item.muazin.trim() !== '' ? `Muazin: ${item.muazin}` : '',
                      item.bilal.trim() !== '' ? `Bilal: ${item.bilal}` : '',
                    ].filter((part) => part !== '');
                    return (
                      <article key={item.id} className="public-target-card">
                        <div className="target-mini-head">
                          <h3>{formatDate(item.fridayDate)}</h3>
                          {index === 0 ? (
                            <span className="entry-badge entry-badge-primary">{t("Terdekat", "Upcoming")}</span>
                          ) : null}
                        </div>
                        <p className="hub-row-title">{t("Khatib:", "Speaker:")} {item.khatib}</p>
                        {officers.length > 0 ? (
                          <p className="hub-row-sub">{officers.join(' · ')}</p>
                        ) : null}
                        {item.topic.trim() !== '' ? (
                          <p className="hub-row-sub">{t("Topik:", "Topic:")} {item.topic}</p>
                        ) : null}
                      </article>
                    );
                  })}
                </div>
              </section>
            ) : null}

            {regularStudies.length > 0 ? (
              <section className="panel" aria-label={t("Jadwal kajian rutin", "Study schedule")}>
                <h2>{t("Kajian Rutin", "Study groups")}</h2>
                <div className="public-targets-list">
                  {regularStudies.map((study) => {
                    const dayLabel =
                      Number.isInteger(study.dayOfWeek) &&
                      study.dayOfWeek >= 0 &&
                      study.dayOfWeek <= 6
                        ? dayOfWeekLabel(study.dayOfWeek, english)
                        : '';
                    const scheduleTime = [dayLabel, study.startTime]
                      .filter((part) => part !== '')
                      .join(' ');
                    const metaParts = [
                      `${t('Pemateri', 'Teacher')}: ${study.speaker}`,
                      study.location.trim() !== '' ? `${t('Lokasi', 'Location')}: ${study.location}` : '',
                    ].filter((part) => part !== '');
                    return (
                      <article key={study.id} className="public-target-card">
                        <div className="target-mini-head">
                          <h3>{study.title}</h3>
                          {scheduleTime !== '' ? (
                            <span className="entry-badge entry-badge-neutral tabular-nums">
                              {scheduleTime}
                            </span>
                          ) : null}
                        </div>
                        <p className="hub-row-sub">{metaParts.join(' · ')}</p>
                      </article>
                    );
                  })}
                </div>
              </section>
            ) : null}

            {announcements.length > 0 ? (
              <section className="panel" aria-label={t("Pengumuman masjid", "Mosque announcements")}>
                <h2>{t("Pengumuman Masjid", "Mosque announcements")}</h2>
                <div className="public-targets-list">
                  {announcements.map((ann) => (
                    <article key={ann.id} className="public-target-card">
                      <h3>{ann.title}</h3>
                      <p className="schedule-ann-body">{ann.body}</p>
                      <p className="field-hint"> {t("Berlaku", "Valid")} {formatDate(ann.startsAt)}
                        {ann.endsAt !== null
                          ? ` ${t("s.d.", "to")} ${formatDate(ann.endsAt)}`
                          : t(" hingga selesai", " until further notice")}
                      </p>
                    </article>
                  ))}
                </div>
              </section>
            ) : null}
          </>
        ) : null}

        {masjid.qrisDataUrl !== null ? (
          <section className="panel public-qris-card" aria-label={t("QRIS donasi masjid", "Mosque donation QRIS")}>
            <h2>{t("Infak & Donasi via QRIS", "Donate via QRIS")}</h2>
            {masjid.qrisLabel.trim() !== '' ? (
              <p className="muted">{masjid.qrisLabel}</p>
            ) : null}
            <div className="public-qris-wrap">
              <img
                className="public-qris-img"
                src={masjid.qrisDataUrl}
                alt={`QRIS ${masjid.name}`}
              />
            </div>
            <p className="field-hint">
              {t("Pindai kode QRIS di atas menggunakan aplikasi pembayaran atau mobile banking Anda.", "Scan the QRIS code with your payment or banking app.")}
            </p>
          </section>
        ) : null}

        {seasonal !== null && hasSeasonalItems ? (
          <section className="panel" aria-label={t("Rekap agregat Zakat dan Kurban", "Zakat and Qurban totals")}>
            <h2>{t("Rekap Zakat & Kurban", "Zakat and Qurban summary")}</h2>
            <p className="field-hint"> {t("Hanya menampilkan angka total agregat. Identitas muzaki, mustahik, dan peserta kurban dijaga privat dan terpisah dari kas operasional.", "Only aggregate totals are shown. Donor, recipient and participant identities remain private.")} </p>
            <div className="public-targets-list">
              {seasonal.zakat !== null ? (
                <article className="public-target-card" aria-label={t("Rekap agregat Zakat", "Zakat totals")}>
                  <div className="target-mini-head">
                    <h3>Zakat: {seasonal.zakat.periodTitle}</h3>
                    <span
                      className={
                        seasonal.zakat.status === 'open'
                          ? 'entry-badge entry-badge-primary'
                          : 'entry-badge entry-badge-neutral'
                      }
                    >
                      {seasonal.zakat.status === 'open' ? t("Aktif", "Active") : t("Ditutup", "Closed")} ·{' '}
                      {String(seasonal.zakat.year)}
                    </span>
                  </div>
                  <div className="summary-stats">
                    <div className="stat-card">
                      <span className="stat-label">{t("Uang terkumpul", "Funds received")}</span>
                      <span className="stat-value stat-income tabular-nums">
                        {formatRupiah(seasonal.zakat.summary.collectedMoneyAmount)}
                      </span>
                    </div>
                    <div className="stat-card">
                      <span className="stat-label">{t("Uang tersalurkan", "Funds distributed")}</span>
                      <span className="stat-value tabular-nums">
                        {formatRupiah(seasonal.zakat.summary.distributedMoneyAmount)}
                      </span>
                    </div>
                  </div>
                  <dl className="report-summary-list">
                    <div className="report-summary-row">
                      <dt>{t("Beras terkumpul", "Rice received")}</dt>
                      <dd className="tabular-nums">
                        {formatRiceGrams(seasonal.zakat.summary.collectedRiceGrams)}
                      </dd>
                    </div>
                    <div className="report-summary-row">
                      <dt>{t("Beras tersalurkan", "Rice distributed")}</dt>
                      <dd className="tabular-nums">
                        {formatRiceGrams(seasonal.zakat.summary.distributedRiceGrams)}
                      </dd>
                    </div>
                    <div className="report-summary-row">
                      <dt>{t("Penerimaan", "Receipts")}</dt>
                      <dd className="tabular-nums">
                        {String(seasonal.zakat.summary.receiptCount)} {t("transaksi ·", "transactions ·")}{' '}
                        {String(seasonal.zakat.summary.totalSouls)} {t("jiwa", "people")} </dd>
                    </div>
                    <div className="report-summary-row">
                      <dt>{t("Mustahik & penyaluran", "Recipients and distributions")}</dt>
                      <dd className="tabular-nums">
                        {String(seasonal.zakat.summary.mustahikCount)} {t("mustahik ·", "recipients ·")}{' '}
                        {String(seasonal.zakat.summary.distributedCount)} {t("tersalurkan", "distributed")} {seasonal.zakat.summary.plannedCount > 0
                          ? ` · ${String(seasonal.zakat.summary.plannedCount)} direncanakan`
                          : ''}
                      </dd>
                    </div>
                  </dl>
                </article>
              ) : null}

              {seasonal.qurban !== null ? (
                <article className="public-target-card" aria-label={t("Rekap agregat Kurban", "Qurban totals")}>
                  <div className="target-mini-head">
                    <h3>{t("Kurban:", "Qurban:")} {seasonal.qurban.periodTitle}</h3>
                    <span
                      className={
                        seasonal.qurban.status === 'open'
                          ? 'entry-badge entry-badge-primary'
                          : 'entry-badge entry-badge-neutral'
                      }
                    >
                      {seasonal.qurban.status === 'open' ? t("Aktif", "Active") : t("Ditutup", "Closed")} ·{' '}
                      {String(seasonal.qurban.year)}
                    </span>
                  </div>
                  <div className="summary-stats">
                    <div className="stat-card">
                      <span className="stat-label">{t("Total hewan", "Total animals")}</span>
                      <span className="stat-value stat-income tabular-nums">
                        {String(seasonal.qurban.summary.animalCount)} {t("ekor", "animals")} </span>
                    </div>
                    <div className="stat-card">
                      <span className="stat-label">{t("Kantong daging disalurkan", "Meat bags distributed")}</span>
                      <span className="stat-value tabular-nums">
                        {String(seasonal.qurban.summary.totalPackets)} {t("kantong", "bags")} </span>
                    </div>
                  </div>
                  <dl className="report-summary-list">
                    <div className="report-summary-row">
                      <dt>{t("Rincian hewan", "Animal details")}</dt>
                      <dd className="tabular-nums">
                        {String(seasonal.qurban.summary.cowCount)} {t("sapi ·", "cattle ·")}{' '}
                        {String(seasonal.qurban.summary.goatSheepCount)} {t("kambing/domba", "goats/sheep")} </dd>
                    </div>
                    <div className="report-summary-row">
                      <dt>{t("Jumlah peserta", "Participants")}</dt>
                      <dd className="tabular-nums">
                        {String(seasonal.qurban.summary.participantCount)} {t("peserta", "participants")} {seasonal.qurban.summary.totalSharesMax > 0
                          ? ` dari ${String(seasonal.qurban.summary.totalSharesMax)} slot`
                          : ''}
                      </dd>
                    </div>
                  </dl>
                </article>
              ) : null}
            </div>
          </section>
        ) : null}
      </div>
    </main>
  );
}
