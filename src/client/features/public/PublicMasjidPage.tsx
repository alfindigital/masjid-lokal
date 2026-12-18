import { useEffect, useState } from 'react';
import { dayOfWeekLabel } from '../../../domain/schedule';
import { formatRiceGrams } from '../../../domain/seasonal';
import type { PublicSummaryDto } from '../../../shared/contracts';
import { apiClient } from '../../api/client';
import { readReadCache, writeReadCache } from '../../api/read-cache';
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
  | { slug: string; status: 'ready'; summary: PublicSummaryDto; fromCache: boolean }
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
        writeReadCache(`public:${slug}`, res.data);
        setLoadState({ slug, status: 'ready', summary: res.data, fromCache: false });
        return;
      }

      if (res.error.code === 'NOT_FOUND') {
        setLoadState({ slug, status: 'not-found' });
        return;
      }

      if (res.error.code === 'NETWORK_ERROR') {
        const cached = readReadCache<PublicSummaryDto>(`public:${slug}`);
        if (cached !== null) {
          setLoadState({ slug, status: 'ready', summary: cached.data, fromCache: true });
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
              <h1>Transparansi Masjid</h1>
              <p className="muted">Halaman publik jamaah</p>
            </div>
          </div>
        </header>
        <section className="panel" aria-live="polite">
          <p className="muted">Memuat informasi publik masjid...</p>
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
              <p className="muted">Halaman Publik Masjid</p>
            </div>
          </div>
        </header>
        <section className="panel" aria-label="Halaman publik tidak tersedia">
          <h2>Halaman Belum Tersedia</h2>
          <p className="muted">Halaman publik masjid tidak tersedia atau belum diaktifkan.</p>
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
              <h1>Transparansi Masjid</h1>
              <p className="muted">Halaman publik jamaah</p>
            </div>
          </div>
        </header>
        <section className="panel" aria-label="Gagal memuat halaman publik">
          <StatusBanner tone="danger" message={activeState.message} />
          <div className="actions">
            <button
              type="button"
              className="button-primary"
              onClick={() => {
                setLoadState(null);
                setReloadTick((c) => c + 1);
              }}
            >
              Coba lagi
            </button>
          </div>
        </section>
      </main>
    );
  }

  const { summary, fromCache } = activeState;
  const { masjid, cash, targets } = summary;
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
    masjid.fridayWeekMode === 'fri_thu' ? 'Jumat - Kamis' : 'Sabtu - Jumat';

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
            {masjid.city !== '' ? <p className="muted">{masjid.city}</p> : null}
            {masjid.address !== '' ? <p className="public-address">{masjid.address}</p> : null}
          </div>
        </div>
      </header>

      {fromCache ? (
        <StatusBanner
          tone="warning"
          message="Menampilkan ringkasan publik tersimpan terakhir karena sinyal sedang terputus."
        />
      ) : null}

      <div className="data-stack">
        {cash === null ? (
          showCashHiddenNotice ? (
            <section className="panel" aria-label="Informasi kas publik">
              <h2>Transparansi Kas</h2>
              <p className="muted">
                Masjid tidak menampilkan ringkasan kas pada halaman publik ini.
              </p>
            </section>
          ) : null
        ) : (
          <>
            <section className="panel" aria-label="Ringkasan kas Jumat">
              <div className="report-period-head">
                <h2>Ringkasan Kas Jumat</h2>
                <p className="muted">
                  Periode {formatDate(cash.period.from)} s.d. {formatDate(cash.period.to)} (
                  {weekConventionLabel})
                </p>
              </div>

              <div className="balance">
                <span className="balance-label">Saldo kas masjid</span>
                <span className="balance-value tabular-nums" data-testid="public-closing-balance">
                  {formatRupiah(cash.summary.closingBalance)}
                </span>
              </div>

              <div className="summary-stats">
                <div className="stat-card">
                  <span className="stat-label">Uang masuk</span>
                  <span className="stat-value stat-income tabular-nums">
                    {formatRupiah(cash.summary.income)}
                  </span>
                </div>
                <div className="stat-card">
                  <span className="stat-label">Uang keluar</span>
                  <span className="stat-value stat-expense tabular-nums">
                    {formatRupiah(cash.summary.expense)}
                  </span>
                </div>
              </div>

              <dl className="report-summary-list">
                <div className="report-summary-row">
                  <dt>Saldo sebelum periode</dt>
                  <dd className="tabular-nums">{formatRupiah(cash.summary.openingBalance)}</dd>
                </div>
                {cash.summary.openingMovements !== 0 ? (
                  <div className="report-summary-row">
                    <dt>Saldo awal dicatat</dt>
                    <dd className="tabular-nums">{formatRupiah(cash.summary.openingMovements)}</dd>
                  </div>
                ) : null}
                {cash.summary.adjustments !== 0 ? (
                  <div className="report-summary-row">
                    <dt>Koreksi saldo awal</dt>
                    <dd className="tabular-nums">{formatRupiah(cash.summary.adjustments)}</dd>
                  </div>
                ) : null}
                {cash.summary.transferIn !== 0 || cash.summary.transferOut !== 0 ? (
                  <div className="report-summary-row">
                    <dt>Transfer</dt>
                    <dd className="tabular-nums">
                      Masuk {formatRupiah(cash.summary.transferIn)} / Keluar{' '}
                      {formatRupiah(cash.summary.transferOut)}
                    </dd>
                  </div>
                ) : null}
              </dl>

              {cash.summary.transferIn !== 0 || cash.summary.transferOut !== 0 ? (
                <p className="field-hint">{PUBLIC_TRANSFER_NOTE}</p>
              ) : null}

              <p className="field-hint">
                Diperbarui {formatDateTime(cash.issuedAt, masjid.timeZone)}
              </p>
            </section>

            {cash.fundBalances.length > 0 ? (
              <section className="panel" aria-label="Saldo per dana">
                <h2>Saldo per Dana</h2>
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

            <section className="panel" aria-label="Grafik kas per kategori">
              <h2>Grafik Kas Per Kategori</h2>
              <CategoryChartSvg breakdown={cash.categoryBreakdown} />
            </section>

            <section className="panel" aria-label="Catatan transaksi publik terbaru">
              <div className="entries-header-row">
                <h2>Catatan Transaksi Terbaru</h2>
                <span className="muted tabular-nums">
                  {String(cash.recentLines.length)} catatan
                </span>
              </div>
              {cash.recentLines.length === 0 ? (
                <p className="muted">Belum ada catatan transaksi pada periode ini.</p>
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
          <section className="panel" aria-label="Target dana program masjid">
            <h2>Target Dana Program</h2>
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
                        {target.status === 'completed' ? 'Tercapai' : 'Aktif'}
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
                      <span className="tabular-nums">
                        Terkumpul {formatRupiah(target.collectedAmount)} dari{' '}
                        {formatRupiah(target.targetAmount)}
                      </span>
                      <span className="tabular-nums">
                        Sisa {formatRupiah(target.remainingAmount)}
                      </span>
                    </div>
                    <p className="field-hint">
                      Periode {formatDate(target.startDate)}
                      {target.endDate !== null ? ` s.d. ${formatDate(target.endDate)}` : ''}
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
              <section className="panel" aria-label="Jadwal khutbah Jumat">
                <h2>Jadwal Khutbah Jumat</h2>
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
                            <span className="entry-badge entry-badge-primary">Terdekat</span>
                          ) : null}
                        </div>
                        <p className="hub-row-title">Khatib: {item.khatib}</p>
                        {officers.length > 0 ? (
                          <p className="hub-row-sub">{officers.join(' · ')}</p>
                        ) : null}
                        {item.topic.trim() !== '' ? (
                          <p className="hub-row-sub">Topik: {item.topic}</p>
                        ) : null}
                      </article>
                    );
                  })}
                </div>
              </section>
            ) : null}

            {regularStudies.length > 0 ? (
              <section className="panel" aria-label="Jadwal kajian rutin">
                <h2>Kajian Rutin</h2>
                <div className="public-targets-list">
                  {regularStudies.map((study) => {
                    const dayLabel =
                      Number.isInteger(study.dayOfWeek) &&
                      study.dayOfWeek >= 0 &&
                      study.dayOfWeek <= 6
                        ? dayOfWeekLabel(study.dayOfWeek)
                        : '';
                    const scheduleTime = [dayLabel, study.startTime]
                      .filter((part) => part !== '')
                      .join(' ');
                    const metaParts = [
                      `Pemateri: ${study.speaker}`,
                      study.location.trim() !== '' ? `Lokasi: ${study.location}` : '',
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
              <section className="panel" aria-label="Pengumuman masjid">
                <h2>Pengumuman Masjid</h2>
                <div className="public-targets-list">
                  {announcements.map((ann) => (
                    <article key={ann.id} className="public-target-card">
                      <h3>{ann.title}</h3>
                      <p className="schedule-ann-body">{ann.body}</p>
                      <p className="field-hint">
                        Berlaku {formatDate(ann.startsAt)}
                        {ann.endsAt !== null
                          ? ` s.d. ${formatDate(ann.endsAt)}`
                          : ' hingga selesai'}
                      </p>
                    </article>
                  ))}
                </div>
              </section>
            ) : null}
          </>
        ) : null}

        {masjid.qrisDataUrl !== null ? (
          <section className="panel public-qris-card" aria-label="QRIS donasi masjid">
            <h2>Infak & Donasi via QRIS</h2>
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
              Pindai kode QRIS di atas menggunakan aplikasi pembayaran atau mobile banking Anda.
            </p>
          </section>
        ) : null}

        {seasonal !== null && hasSeasonalItems ? (
          <section className="panel" aria-label="Rekap agregat Zakat dan Kurban">
            <h2>Rekap Zakat & Kurban</h2>
            <p className="field-hint">
              Hanya menampilkan angka total agregat. Identitas muzaki, mustahik, dan peserta kurban
              dijaga privat dan terpisah dari kas operasional.
            </p>
            <div className="public-targets-list">
              {seasonal.zakat !== null ? (
                <article className="public-target-card" aria-label="Rekap agregat Zakat">
                  <div className="target-mini-head">
                    <h3>Zakat: {seasonal.zakat.periodTitle}</h3>
                    <span
                      className={
                        seasonal.zakat.status === 'open'
                          ? 'entry-badge entry-badge-primary'
                          : 'entry-badge entry-badge-neutral'
                      }
                    >
                      {seasonal.zakat.status === 'open' ? 'Aktif' : 'Ditutup'} ·{' '}
                      {String(seasonal.zakat.year)}
                    </span>
                  </div>
                  <div className="summary-stats">
                    <div className="stat-card">
                      <span className="stat-label">Uang terkumpul</span>
                      <span className="stat-value stat-income tabular-nums">
                        {formatRupiah(seasonal.zakat.summary.collectedMoneyAmount)}
                      </span>
                    </div>
                    <div className="stat-card">
                      <span className="stat-label">Uang tersalurkan</span>
                      <span className="stat-value tabular-nums">
                        {formatRupiah(seasonal.zakat.summary.distributedMoneyAmount)}
                      </span>
                    </div>
                  </div>
                  <dl className="report-summary-list">
                    <div className="report-summary-row">
                      <dt>Beras terkumpul</dt>
                      <dd className="tabular-nums">
                        {formatRiceGrams(seasonal.zakat.summary.collectedRiceGrams)}
                      </dd>
                    </div>
                    <div className="report-summary-row">
                      <dt>Beras tersalurkan</dt>
                      <dd className="tabular-nums">
                        {formatRiceGrams(seasonal.zakat.summary.distributedRiceGrams)}
                      </dd>
                    </div>
                    <div className="report-summary-row">
                      <dt>Penerimaan</dt>
                      <dd className="tabular-nums">
                        {String(seasonal.zakat.summary.receiptCount)} transaksi ·{' '}
                        {String(seasonal.zakat.summary.totalSouls)} jiwa
                      </dd>
                    </div>
                    <div className="report-summary-row">
                      <dt>Mustahik & penyaluran</dt>
                      <dd className="tabular-nums">
                        {String(seasonal.zakat.summary.mustahikCount)} mustahik ·{' '}
                        {String(seasonal.zakat.summary.distributedCount)} tersalurkan
                        {seasonal.zakat.summary.plannedCount > 0
                          ? ` · ${String(seasonal.zakat.summary.plannedCount)} direncanakan`
                          : ''}
                      </dd>
                    </div>
                  </dl>
                </article>
              ) : null}

              {seasonal.qurban !== null ? (
                <article className="public-target-card" aria-label="Rekap agregat Kurban">
                  <div className="target-mini-head">
                    <h3>Kurban: {seasonal.qurban.periodTitle}</h3>
                    <span
                      className={
                        seasonal.qurban.status === 'open'
                          ? 'entry-badge entry-badge-primary'
                          : 'entry-badge entry-badge-neutral'
                      }
                    >
                      {seasonal.qurban.status === 'open' ? 'Aktif' : 'Ditutup'} ·{' '}
                      {String(seasonal.qurban.year)}
                    </span>
                  </div>
                  <div className="summary-stats">
                    <div className="stat-card">
                      <span className="stat-label">Total hewan</span>
                      <span className="stat-value stat-income tabular-nums">
                        {String(seasonal.qurban.summary.animalCount)} ekor
                      </span>
                    </div>
                    <div className="stat-card">
                      <span className="stat-label">Kantong daging disalurkan</span>
                      <span className="stat-value tabular-nums">
                        {String(seasonal.qurban.summary.totalPackets)} kantong
                      </span>
                    </div>
                  </div>
                  <dl className="report-summary-list">
                    <div className="report-summary-row">
                      <dt>Rincian hewan</dt>
                      <dd className="tabular-nums">
                        {String(seasonal.qurban.summary.cowCount)} sapi ·{' '}
                        {String(seasonal.qurban.summary.goatSheepCount)} kambing/domba
                      </dd>
                    </div>
                    <div className="report-summary-row">
                      <dt>Jumlah peserta</dt>
                      <dd className="tabular-nums">
                        {String(seasonal.qurban.summary.participantCount)} peserta
                        {seasonal.qurban.summary.totalSharesMax > 0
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
