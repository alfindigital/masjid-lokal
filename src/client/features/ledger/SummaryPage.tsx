import { t } from '../../ui/i18n';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { Id } from '../../../domain/model';
import type { EntryDto, FridayScheduleDto, TargetDto } from '../../../shared/contracts';
import { apiClient, type LedgerQuery, type LedgerResponseDto } from '../../api/client';
import { StatusBanner } from '../../ui/StatusBanner';
import { formatDate, formatRupiah, formatSignedRupiah, todayIn } from '../../ui/format';
import {
  ArrowDownLeftIcon,
  ArrowLeftRightIcon,
  ArrowUpRightIcon,
  CategoryIcon,
  FlagIcon,
  LayersIcon,
  RotateCcwIcon,
  WalletIcon,
} from '../../ui/icons';
import { CorrectionDialog } from './CorrectionDialog';
import { OpeningAdjustmentDialog } from './OpeningAdjustmentDialog';
import type { QuickEntryKind } from './QuickEntryPage';
import { groupEntriesByDay } from './group-entries';
import {
  categoryCircleClass,
  DISPLAY_PAGE_SIZE,
  entryCellsLabel,
  ENTRY_KIND_LABEL,
  fetchAllEntriesByKind,
  filterEntriesLocally,
  masterDisplayName,
  mergeUniqueEntries,
  reversedTargetsMap,
  type LedgerFilterValues,
} from './ledger-helpers';

interface SummaryPageProps {
  ledger: LedgerResponseDto;
  targets: readonly TargetDto[];
  upcomingFriday?: FridayScheduleDto | null | undefined;
  canWrite: boolean;
  flashMessage?: string | null;
  onQuickCreate: (kind: QuickEntryKind) => void;
  onReloadLedger: () => Promise<LedgerResponseDto | null>;
  onOpenReceipt?: (entry: EntryDto) => void;
}

type ActiveDialog =
  | { type: 'correct'; entry: EntryDto }
  | { type: 'opening'; entry: EntryDto }
  | null;

interface QueryResultState {
  key: string;
  entries: EntryDto[];
  hasMore: boolean;
  totalEntries: number;
  offlineFallback: boolean;
  errorMessage: string | null;
}

interface ExtraPagesState {
  key: string;
  entries: EntryDto[];
  hasMore: boolean;
  totalEntries: number;
}

interface DeepLedgerMetaState {
  key: string;
  reversals: EntryDto[];
  adjustments: EntryDto[];
}

function buildFilterKey(masjidId: string, revision: number, filter: LedgerFilterValues): string {
  return `${masjidId}:${String(revision)}:${filter.q.trim()}|${filter.fundId}|${filter.accountId}|${filter.categoryId}`;
}

function buildLedgerQuery(filter: LedgerFilterValues, limit: number, offset: number): LedgerQuery {
  return {
    ...(filter.q !== '' ? { q: filter.q } : {}),
    ...(filter.fundId !== '' ? { fundId: filter.fundId } : {}),
    ...(filter.accountId !== '' ? { accountId: filter.accountId } : {}),
    ...(filter.categoryId !== '' ? { categoryId: filter.categoryId } : {}),
    limit,
    offset,
  };
}

function EntryAmountDisplay({
  entry,
  isReversed,
}: {
  entry: EntryDto;
  isReversed: boolean;
}) {
  const firstAmount = entry.postings[0]?.amount ?? 0;
  let text: string;
  let toneClass = '';

  if (entry.kind === 'transfer') {
    text = formatRupiah(Math.abs(firstAmount));
  } else if (entry.kind === 'adjustment' || entry.kind === 'reversal') {
    text = formatSignedRupiah(firstAmount);
  } else if (entry.kind === 'opening') {
    text = formatRupiah(firstAmount);
  } else if (entry.kind === 'income') {
    text = `+${formatRupiah(firstAmount)}`;
    if (!isReversed) toneClass = ' entry-amount-income';
  } else {
    text = `-${formatRupiah(Math.abs(firstAmount))}`;
    if (!isReversed) toneClass = ' entry-amount-expense';
  }

  return (
    <span className={`entry-amount${toneClass}${isReversed ? ' entry-amount-reversed' : ''}`}>
      {text}
    </span>
  );
}

function EntryCircleIcon({
  entry,
  categoryIcon,
  categoryColor,
}: {
  entry: EntryDto;
  categoryIcon: string;
  categoryColor: string;
}) {
  if (entry.kind === 'income' || entry.kind === 'expense') {
    return (
      <span className={`cat-circle ${categoryCircleClass(categoryColor)}`} aria-hidden="true">
        <CategoryIcon name={categoryIcon} />
      </span>
    );
  }
  if (entry.kind === 'transfer') {
    return (
      <span className="cat-circle cat-indigo" aria-hidden="true">
        <ArrowLeftRightIcon />
      </span>
    );
  }
  if (entry.kind === 'opening') {
    return (
      <span className="cat-circle cat-teal" aria-hidden="true">
        <FlagIcon />
      </span>
    );
  }
  if (entry.kind === 'adjustment') {
    return (
      <span className="cat-circle cat-amber" aria-hidden="true">
        <FlagIcon />
      </span>
    );
  }
  return (
    <span className="cat-circle cat-rose" aria-hidden="true">
      <RotateCcwIcon />
    </span>
  );
}

export function SummaryPage({
  ledger,
  targets,
  upcomingFriday = null,
  canWrite,
  flashMessage = null,
  onQuickCreate,
  onReloadLedger,
  onOpenReceipt,
}: SummaryPageProps) {
  const prefix = useId();
  const [filter, setFilter] = useState<LedgerFilterValues>({
    q: '',
    fundId: '',
    accountId: '',
    categoryId: '',
  });
  const [debouncedQ, setDebouncedQ] = useState('');
  const [queryResult, setQueryResult] = useState<QueryResultState | null>(null);
  const [extraPages, setExtraPages] = useState<ExtraPagesState | null>(null);
  const [deepMeta, setDeepMeta] = useState<DeepLedgerMetaState | null>(null);
  const [displayLimit, setDisplayLimit] = useState(DISPLAY_PAGE_SIZE);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [localBanner, setLocalBanner] = useState<string | null>(null);
  const [dialog, setDialog] = useState<ActiveDialog>(null);
  const pendingFocusIdRef = useRef<Id | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQ(filter.q.trim());
    }, 180);
    return () => {
      clearTimeout(timer);
    };
  }, [filter.q]);

  const effectiveFilter = useMemo<LedgerFilterValues>(
    () => ({
      ...filter,
      q: debouncedQ,
    }),
    [filter, debouncedQ],
  );

  const hasAnyFilter =
    filter.q.trim() !== '' ||
    filter.fundId !== '' ||
    filter.accountId !== '' ||
    filter.categoryId !== '';

  const hasDebouncedFilter =
    effectiveFilter.q !== '' ||
    effectiveFilter.fundId !== '' ||
    effectiveFilter.accountId !== '' ||
    effectiveFilter.categoryId !== '';

  const currentFilterKey = buildFilterKey(ledger.masjid.id, ledger.revision, effectiveFilter);

  useEffect(() => {
    if (!ledger.hasMore || !hasDebouncedFilter) {
      return undefined;
    }

    let active = true;
    const query = buildLedgerQuery(effectiveFilter, DISPLAY_PAGE_SIZE, 0);

    void apiClient.getLedger(ledger.masjid.id, query).then((res) => {
      if (!active) return;
      if (res.ok) {
        setQueryResult({
          key: currentFilterKey,
          entries: res.data.entries,
          hasMore: res.data.hasMore,
          totalEntries: res.data.totalEntries,
          offlineFallback: false,
          errorMessage: null,
        });
        return;
      }

      if (res.error.code === 'NETWORK_ERROR') {
        const localMatches = filterEntriesLocally(
          ledger.entries,
          effectiveFilter,
          ledger.funds,
          ledger.accounts,
          ledger.categories,
        );
        setQueryResult({
          key: currentFilterKey,
          entries: localMatches,
          hasMore: false,
          totalEntries: localMatches.length,
          offlineFallback: true,
          errorMessage: null,
        });
        return;
      }

      setQueryResult({
        key: currentFilterKey,
        entries: [],
        hasMore: false,
        totalEntries: 0,
        offlineFallback: false,
        errorMessage: res.error.message,
      });
    });

    return () => {
      active = false;
    };
  }, [
    ledger.hasMore,
    ledger.masjid.id,
    ledger.entries,
    ledger.funds,
    ledger.accounts,
    ledger.categories,
    hasDebouncedFilter,
    effectiveFilter,
    currentFilterKey,
  ]);

  const activeServerQuery =
    ledger.hasMore && hasDebouncedFilter && queryResult?.key === currentFilterKey
      ? queryResult
      : null;

  const isSearchingRemote =
    ledger.hasMore && hasDebouncedFilter && activeServerQuery === null;

  const baseFilteredResult = useMemo(() => {
    if (!hasAnyFilter) {
      return {
        entries: ledger.entries,
        hasMore: ledger.hasMore,
        totalEntries: ledger.totalEntries,
      };
    }

    if (ledger.hasMore) {
      if (activeServerQuery !== null) {
        return {
          entries: activeServerQuery.entries,
          hasMore: activeServerQuery.hasMore,
          totalEntries: activeServerQuery.totalEntries,
        };
      }
      const interim = filterEntriesLocally(
        ledger.entries,
        filter,
        ledger.funds,
        ledger.accounts,
        ledger.categories,
      );
      return {
        entries: interim,
        hasMore: false,
        totalEntries: interim.length,
      };
    }

    const filtered = filterEntriesLocally(
      ledger.entries,
      filter,
      ledger.funds,
      ledger.accounts,
      ledger.categories,
    );
    return {
      entries: filtered,
      hasMore: false,
      totalEntries: filtered.length,
    };
  }, [
    hasAnyFilter,
    ledger.entries,
    ledger.hasMore,
    ledger.totalEntries,
    ledger.funds,
    ledger.accounts,
    ledger.categories,
    activeServerQuery,
    filter,
  ]);

  const activeExtra = extraPages?.key === currentFilterKey ? extraPages : null;

  const allLoadedEntries = useMemo(() => {
    if (activeExtra === null || activeExtra.entries.length === 0) {
      return baseFilteredResult.entries;
    }
    const seen = new Set(baseFilteredResult.entries.map((e) => e.id));
    const merged = [...baseFilteredResult.entries];
    for (const entry of activeExtra.entries) {
      if (!seen.has(entry.id)) {
        seen.add(entry.id);
        merged.push(entry);
      }
    }
    return merged;
  }, [baseFilteredResult.entries, activeExtra]);

  const effectiveHasMore =
    activeExtra !== null ? activeExtra.hasMore : baseFilteredResult.hasMore;
  const effectiveTotalEntries =
    activeExtra !== null ? activeExtra.totalEntries : baseFilteredResult.totalEntries;

  const shownEntries = useMemo(
    () =>
      allLoadedEntries.length > displayLimit
        ? allLoadedEntries.slice(0, displayLimit)
        : allLoadedEntries,
    [allLoadedEntries, displayLimit],
  );

  useEffect(() => {
    const focusTargetId = pendingFocusIdRef.current;
    if (focusTargetId === null) return;
    pendingFocusIdRef.current = null;
    document.getElementById(`entry-${focusTargetId}`)?.focus();
  }, [shownEntries]);

  const currentMetaKey = `${ledger.masjid.id}:${String(ledger.revision)}`;

  useEffect(() => {
    if (!ledger.hasMore) {
      return undefined;
    }

    let active = true;
    void Promise.all([
      fetchAllEntriesByKind(ledger.masjid.id, 'reversal'),
      fetchAllEntriesByKind(ledger.masjid.id, 'adjustment'),
    ]).then(([reversals, adjustments]) => {
      if (!active) return;
      setDeepMeta({
        key: currentMetaKey,
        reversals,
        adjustments,
      });
    });

    return () => {
      active = false;
    };
  }, [ledger.hasMore, ledger.masjid.id, currentMetaKey]);

  const activeDeepMeta = ledger.hasMore && deepMeta?.key === currentMetaKey ? deepMeta : null;

  const today = todayIn(ledger.masjid.timeZone);
  const dayGroups = useMemo(() => groupEntriesByDay(shownEntries, today), [shownEntries, today]);
  const referenceEntries = useMemo(
    () =>
      mergeUniqueEntries(
        ledger.entries,
        allLoadedEntries,
        activeDeepMeta?.reversals ?? [],
        activeDeepMeta?.adjustments ?? [],
      ),
    [ledger.entries, allLoadedEntries, activeDeepMeta],
  );
  const reversedTargets = useMemo(
    () => reversedTargetsMap(referenceEntries),
    [referenceEntries],
  );

  const categoryById = useMemo(
    () => new Map(ledger.categories.map((cat) => [cat.id, cat])),
    [ledger.categories],
  );

  const visibleAccounts = useMemo(
    () =>
      ledger.accounts.filter(
        (acc) => !acc.archived || (ledger.balances.byAccount[acc.id] ?? 0) !== 0,
      ),
    [ledger.accounts, ledger.balances.byAccount],
  );

  const visibleFunds = useMemo(
    () =>
      ledger.funds.filter(
        (fund) => !fund.archived || (ledger.balances.byFund[fund.id] ?? 0) !== 0,
      ),
    [ledger.funds, ledger.balances.byFund],
  );

  const activeTargets = useMemo(
    () => targets.filter((item) => item.status === 'active'),
    [targets],
  );
  const primaryTarget = activeTargets[0] ?? null;

  const filterFundOptions = useMemo(
    () => [
      { value: '', label: t("Semua dana", "All funds") },
      ...ledger.funds.map((f) => ({
        value: f.id,
        label: f.archived ? `${f.name} (diarsipkan)` : f.name,
      })),
    ],
    [ledger.funds],
  );

  const filterAccountOptions = useMemo(
    () => [
      { value: '', label: t("Semua akun", "All accounts") },
      ...ledger.accounts.map((a) => ({
        value: a.id,
        label: a.archived ? `${a.name} (diarsipkan)` : a.name,
      })),
    ],
    [ledger.accounts],
  );

  const filterCategoryOptions = useMemo(
    () => [
      { value: '', label: t("Semua kategori", "All categories") },
      ...ledger.categories.map((c) => ({
        value: c.id,
        label: c.archived ? `${c.name} (diarsipkan)` : c.name,
      })),
    ],
    [ledger.categories],
  );

  function updateFilter(patch: Partial<LedgerFilterValues>) {
    setDisplayLimit(DISPLAY_PAGE_SIZE);
    setLoadMoreError(null);
    setFilter((prev) => ({ ...prev, ...patch }));
  }

  function resetFilters() {
    setDisplayLimit(DISPLAY_PAGE_SIZE);
    setLoadMoreError(null);
    setFilter({ q: '', fundId: '', accountId: '', categoryId: '' });
  }

  function focusPairEntry(pairId: Id) {
    const index = allLoadedEntries.findIndex((entry) => entry.id === pairId);
    if (index < 0) return;
    if (index < displayLimit) {
      document.getElementById(`entry-${pairId}`)?.focus();
      return;
    }
    pendingFocusIdRef.current = pairId;
    setDisplayLimit(
      Math.max(displayLimit, (Math.floor(index / DISPLAY_PAGE_SIZE) + 1) * DISPLAY_PAGE_SIZE),
    );
  }

  async function handleLoadMore() {
    if (displayLimit < allLoadedEntries.length) {
      setDisplayLimit((prev) => prev + DISPLAY_PAGE_SIZE);
      return;
    }
    if (!effectiveHasMore || loadingMore) return;

    setLoadingMore(true);
    setLoadMoreError(null);
    try {
      const res = await apiClient.getLedger(
        ledger.masjid.id,
        buildLedgerQuery(effectiveFilter, DISPLAY_PAGE_SIZE, allLoadedEntries.length),
      );
      if (!res.ok) {
        setLoadMoreError(res.error.message);
        return;
      }

      const nextExtraEntries = [
        ...(activeExtra?.entries ?? []),
        ...res.data.entries,
      ];
      setExtraPages({
        key: currentFilterKey,
        entries: nextExtraEntries,
        hasMore: res.data.hasMore,
        totalEntries: res.data.totalEntries,
      });
      setDisplayLimit((prev) => prev + DISPLAY_PAGE_SIZE);
    } finally {
      setLoadingMore(false);
    }
  }

  const showLoadMoreButton = effectiveHasMore || shownEntries.length < allLoadedEntries.length;
  const activeNotice = localBanner ?? flashMessage;

  return (
    <div className="home-section">
      <StatusBanner message={activeNotice} />

      <div className="summary-stats">
        <div className="stat-card">
          <span className="stat-label">{t("Uang masuk", "Income")}</span>
          <span className="stat-value stat-income">{formatRupiah(ledger.summary.income)}</span>
        </div>
        <div className="stat-card">
          <span className="stat-label">{t("Uang keluar", "Expenses")}</span>
          <span className="stat-value stat-expense">{formatRupiah(ledger.summary.expense)}</span>
        </div>
      </div>

      <section className="balance-card" aria-label={t("Saldo per akun dan dana", "Balances by account and fund")}>
        <div className="balance-group">
          <div className="balance-group-title">
            <WalletIcon />
            <span>{t("Akun", "Account")}</span>
          </div>
          <ul>
            {visibleAccounts.map((account) => (
              <li key={account.id} className="balance-item">
                <span className="balance-item-name">
                  {masterDisplayName(ledger.accounts, account.id)}
                </span>
                <span className="balance-item-amount">
                  {formatRupiah(ledger.balances.byAccount[account.id] ?? 0)}
                </span>
              </li>
            ))}
          </ul>
        </div>

        <div className="balance-group">
          <div className="balance-group-title">
            <LayersIcon />
            <span>{t("Dana", "Fund")}</span>
          </div>
          <ul>
            {visibleFunds.map((fund) => (
              <li key={fund.id} className="balance-item">
                <span className="balance-item-label">
                  <span className="balance-item-name">
                    {masterDisplayName(ledger.funds, fund.id)}
                  </span>
                  {fund.isRestricted ? <span className="restricted-tag">{t("Dana Terikat", "Restricted fund")}</span> : null}
                </span>
                <span className="balance-item-amount">
                  {formatRupiah(ledger.balances.byFund[fund.id] ?? 0)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {primaryTarget !== null ? (
        <section className="target-mini-card" aria-label={t("Target dana aktif", "Active goals")}>
          <div className="target-mini-head">
            <span className="target-mini-eyebrow">{t("Target Dana Aktif", "Active fund goals")}</span>
            <span className="target-mini-percent tabular-nums">
              {String(primaryTarget.progress.percent)}%
            </span>
          </div>
          <p className="target-mini-title">{primaryTarget.title}</p>
          <progress
            className="target-progress"
            max={100}
            value={primaryTarget.progress.clampedPercent}
            aria-label={`Progres ${primaryTarget.title}`}
          />
          <div className="target-mini-meta">
            <span className="tabular-nums"> {t("Terkumpul", "Raised")} {formatRupiah(primaryTarget.progress.collectedAmount)} {t("dari", "of")}{' '}
              {formatRupiah(primaryTarget.targetAmount)}
            </span>
            {activeTargets.length > 1 ? (
              <span>+{String(activeTargets.length - 1)} {t("target lainnya", "more goals")}</span>
            ) : null}
          </div>
        </section>
      ) : null}

      {upcomingFriday !== null ? (
        <section className="target-mini-card" aria-label={t("Jadwal Jumat mendatang", "Upcoming Friday services")}>
          <div className="target-mini-head">
            <span className="target-mini-eyebrow">{t("Jadwal Jumat Mendatang", "Upcoming Friday services")}</span>
            <span className="schedule-mini-date">{formatDate(upcomingFriday.fridayDate)}</span>
          </div>
          <p className="target-mini-title">{t("Khatib:", "Speaker:")} {upcomingFriday.khatib}</p>
          {upcomingFriday.imam.trim() !== '' || upcomingFriday.topic.trim() !== '' ? (
            <div className="target-mini-meta">
              {upcomingFriday.imam.trim() !== '' ? <span>Imam: {upcomingFriday.imam}</span> : null}
              {upcomingFriday.topic.trim() !== '' ? (
                <span>{t("Topik:", "Topic:")} {upcomingFriday.topic}</span>
              ) : null}
            </div>
          ) : null}
        </section>
      ) : null}

      <section className="panel ledger-filter-panel" aria-label={t("Pencarian dan filter transaksi", "Search and filter transactions")}>
        <div className="search-row">
          <div className="field search-field">
            <label htmlFor={`${prefix}-search`}>{t("Cari catatan", "Search entries")}</label>
            <input
              id={`${prefix}-search`}
              type="text"
              value={filter.q}
              placeholder={t("Cari keterangan, donatur, kategori...", "Search notes, donors, categories...")}
              onChange={(event) => {
                updateFilter({ q: event.currentTarget.value });
              }}
            />
          </div>
          {hasAnyFilter ? (
            <button
              type="button"
              className="button-secondary button-compact search-reset-btn"
              onClick={resetFilters}
            >
              Reset
            </button>
          ) : null}
        </div>

        <div className="ledger-filters-grid">
          <div className="field">
            <label htmlFor={`${prefix}-filter-fund`}>{t("Dana", "Fund")}</label>
            <select
              id={`${prefix}-filter-fund`}
              value={filter.fundId}
              onChange={(event) => {
                updateFilter({ fundId: event.currentTarget.value });
              }}
            >
              {filterFundOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor={`${prefix}-filter-account`}>{t("Akun", "Account")}</label>
            <select
              id={`${prefix}-filter-account`}
              value={filter.accountId}
              onChange={(event) => {
                updateFilter({ accountId: event.currentTarget.value });
              }}
            >
              {filterAccountOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="field ledger-filter-wide">
            <label htmlFor={`${prefix}-filter-category`}>{t("Kategori", "Category")}</label>
            <select
              id={`${prefix}-filter-category`}
              value={filter.categoryId}
              onChange={(event) => {
                updateFilter({ categoryId: event.currentTarget.value });
              }}
            >
              {filterCategoryOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      </section>

      {activeServerQuery?.offlineFallback === true ? (
        <StatusBanner
          tone="warning"
          message="Sinyal terputus. Pencarian hanya memeriksa catatan yang sudah dimuat."
        />
      ) : null}

      {activeServerQuery !== null && activeServerQuery.errorMessage !== null ? (
        <StatusBanner tone="danger" message={activeServerQuery.errorMessage} />
      ) : null}

      <section className="home-section" aria-label={t("Daftar transaksi kas", "Ledger entries")}>
        <div className="entries-header-row">
          <h2 className="section-label">{t("Riwayat Transaksi", "Transaction history")}</h2>
          <span className="muted tabular-nums">
            {isSearchingRemote
              ? t("Mencari...", "Searching...")
              : `${String(effectiveTotalEntries)} catatan`}
          </span>
        </div>

        {dayGroups.length === 0 ? (
          <div className="panel">
            {hasAnyFilter ? (
              <>
                <p className="muted">{t("Tidak ada catatan kas yang cocok dengan pencarian ini.", "No entries match your search.")}</p>
                <div className="actions">
                  <button
                    type="button"
                    className="button-secondary button-compact"
                    onClick={resetFilters}
                  > {t("Reset filter", "Reset filters")} </button>
                </div>
              </>
            ) : (
              <>
                <p className="muted">
                  {t("Belum ada catatan kas tersimpan pada masjid ini.", "This mosque has no entries yet.")}
                </p>
                {canWrite ? (
                  <div className="actions">
                    <button
                      type="button"
                      className="button-primary"
                      onClick={() => {
                        onQuickCreate('opening');
                      }}
                    > {t("Catat Saldo Awal", "Record opening balance")} </button>
                    <button
                      type="button"
                      className="button-secondary"
                      onClick={() => {
                        onQuickCreate('income');
                      }}
                    > {t("+ Masuk", "+ Income")} </button>
                  </div>
                ) : null}
              </>
            )}
          </div>
        ) : (
          <div className="day-groups">
            {dayGroups.map((group) => (
              <section
                key={group.date}
                className="day-group"
                aria-label={`Transaksi ${group.label}`}
              >
                <h3 className="day-heading">{group.label}</h3>
                <ol className="day-card">
                  {group.entries.map((entry) => {
                    const category =
                      entry.categoryId !== null ? categoryById.get(entry.categoryId) : undefined;
                    const categoryName =
                      entry.categoryId !== null
                        ? masterDisplayName(ledger.categories, entry.categoryId)
                        : '';
                    const reversalOrReplacementId = reversedTargets.get(entry.id) ?? null;
                    const isReversed = reversalOrReplacementId !== null;
                    const isCorrectable =
                      canWrite &&
                      !isReversed &&
                      (entry.kind === 'income' ||
                        entry.kind === 'expense' ||
                        entry.kind === 'transfer');
                    const isOpeningAdjustable = canWrite && entry.kind === 'opening';
                    const canShowReceipt =
                      onOpenReceipt !== undefined &&
                      entry.kind === 'income' &&
                      !isReversed;

                    const markerEntry =
                      reversalOrReplacementId !== null
                        ? allLoadedEntries.find((item) => item.id === reversalOrReplacementId)
                        : undefined;
                    const pairId =
                      markerEntry?.id ?? entry.reversalOf ?? entry.replacesId ?? null;
                    const pairLabel =
                      markerEntry !== undefined
                        ? markerEntry.kind === 'reversal'
                          ? t("Lihat pembalik", "View reversal")
                          : t("Lihat pengganti", "View replacement")
                        : entry.reversalOf !== null || entry.replacesId !== null
                          ? t("Lihat asal", "View original")
                          : null;
                    const pairLink =
                      pairId !== null &&
                      pairLabel !== null &&
                      allLoadedEntries.some((item) => item.id === pairId)
                        ? { id: pairId, label: pairLabel }
                        : null;

                    const primaryTitle =
                      entry.publicNote.trim() !== ''
                        ? entry.publicNote.trim()
                        : categoryName !== ''
                          ? categoryName
                          : ENTRY_KIND_LABEL[entry.kind];

                    const cellsLabel = entryCellsLabel(entry, ledger.funds, ledger.accounts);

                    return (
                      <li
                        key={entry.id}
                        id={`entry-${entry.id}`}
                        tabIndex={-1}
                        className={`entry-row${isReversed ? ' entry-row-reversed' : ''}`}
                      >
                        <EntryCircleIcon
                          entry={entry}
                          categoryIcon={category?.icon ?? 'tag'}
                          categoryColor={category?.color ?? 'slate'}
                        />

                        <div className="entry-row-body">
                          <div className="entry-row-top">
                            <div className="entry-row-title-wrap">
                              <span className="entry-row-title">{primaryTitle}</span>
                              <div className="entry-badges">
                                {entry.kind === 'opening' ? (
                                  <span className="entry-badge entry-badge-neutral">{t("Saldo awal", "Opening balance")}</span>
                                ) : null}
                                {entry.kind === 'transfer' ? (
                                  <span className="entry-badge entry-badge-neutral">{t("Pindah dana", "Transfer")}</span>
                                ) : null}
                                {entry.kind === 'adjustment' ? (
                                  <span className="entry-badge entry-badge-warning">{t("Penyesuaian awal", "Opening adjustment")}</span>
                                ) : null}
                                {entry.kind === 'reversal' ? (
                                  <span className="entry-badge entry-badge-danger">{t("Pembalik", "Reversal")}</span>
                                ) : null}
                                {isReversed ? (
                                  <span className="entry-badge entry-badge-danger">{t("Dikoreksi", "Corrected")}</span>
                                ) : null}
                                {entry.replacesId !== null ? (
                                  <span className="entry-badge entry-badge-primary">{t("Pengganti", "Replacement")}</span>
                                ) : null}
                              </div>
                            </div>
                            <EntryAmountDisplay entry={entry} isReversed={isReversed} />
                          </div>

                          <p className="entry-row-sub">
                            {[
                              entry.publicNote.trim() !== '' ? categoryName : '',
                              cellsLabel,
                              entry.donorName !== '' ? `Donatur: ${entry.donorName}` : '',
                            ]
                              .filter((part) => part !== '')
                              .join(' · ')}
                          </p>

                          {entry.privateNote !== '' ? (
                            <p className="entry-row-internal"> {t("Catatan internal:", "Private note:")} {entry.privateNote}
                            </p>
                          ) : null}

                          {entry.reason !== null && entry.reason !== '' ? (
                            <p className="entry-row-internal">{t("Alasan:", "Reason:")} {entry.reason}</p>
                          ) : null}

                          {isCorrectable || isOpeningAdjustable || canShowReceipt || pairLink !== null ? (
                            <div className="entry-row-actions">
                              {isCorrectable ? (
                                <button
                                  type="button"
                                  className="button-secondary button-compact"
                                  onClick={() => {
                                    setDialog({ type: 'correct', entry });
                                  }}
                                > {t("Koreksi", "Correct")} </button>
                              ) : null}
                              {isOpeningAdjustable ? (
                                <button
                                  type="button"
                                  className="button-secondary button-compact"
                                  onClick={() => {
                                    setDialog({ type: 'opening', entry });
                                  }}
                                > {t("Sesuaikan", "Adjust")} </button>
                              ) : null}
                              {canShowReceipt ? (
                                <button
                                  type="button"
                                  className="button-secondary button-compact"
                                  onClick={() => {
                                    onOpenReceipt(entry);
                                  }}
                                > {t("Kuitansi", "Receipt")} </button>
                              ) : null}
                              {pairLink !== null ? (
                                <button
                                  type="button"
                                  className="link-button"
                                  onClick={() => {
                                    focusPairEntry(pairLink.id);
                                  }}
                                >
                                  {pairLink.label}
                                </button>
                              ) : null}
                            </div>
                          ) : null}
                        </div>
                      </li>
                    );
                  })}
                </ol>
              </section>
            ))}
          </div>
        )}

        {loadMoreError !== null ? <StatusBanner tone="danger" message={loadMoreError} /> : null}

        {showLoadMoreButton ? (
          <div className="ledger-window">
            <p className="muted tabular-nums"> {t("Menampilkan", "Showing")} {String(shownEntries.length)} {t("dari", "of")} {String(effectiveTotalEntries)} {t("catatan.", "entries.")}
            </p>
            <button
              type="button"
              className="button-secondary"
              disabled={loadingMore}
              onClick={() => {
                void handleLoadMore();
              }}
            >
              {loadingMore ? t("Memuat...", "Loading...") : t("Tampilkan lebih banyak", "Show more")}
            </button>
          </div>
        ) : null}
      </section>

      {canWrite ? (
        <div className="bottom-dock" aria-label={t("Aksi cepat catat kas", "Quick entry")}>
          <div className="quick-actions">
            <button
              type="button"
              className="quick-btn quick-income"
              onClick={() => {
                onQuickCreate('income');
              }}
            >
              <ArrowDownLeftIcon />
              <span>{t("+ Masuk", "+ Income")}</span>
            </button>
            <button
              type="button"
              className="quick-btn quick-expense"
              onClick={() => {
                onQuickCreate('expense');
              }}
            >
              <ArrowUpRightIcon />
              <span>{'\u2212'} {t("Keluar", "Expenses")}</span>
            </button>
            <button
              type="button"
              className="quick-btn quick-transfer"
              onClick={() => {
                onQuickCreate('transfer');
              }}
            >
              <ArrowLeftRightIcon />
              <span>{'\u21C4'} {t("Pindah", "Transfer")}</span>
            </button>
          </div>
        </div>
      ) : null}

      {dialog?.type === 'correct' ? (
        <CorrectionDialog
          ledger={ledger}
          target={dialog.entry}
          onReloadLedger={onReloadLedger}
          onClose={() => {
            setDialog(null);
          }}
          onSaved={async (message) => {
            setDialog(null);
            setLocalBanner(message);
            await onReloadLedger();
          }}
        />
      ) : null}

      {dialog?.type === 'opening' ? (
        <OpeningAdjustmentDialog
          ledger={ledger}
          opening={dialog.entry}
          allEntries={referenceEntries}
          onReloadLedger={onReloadLedger}
          onClose={() => {
            setDialog(null);
          }}
          onSaved={async (message) => {
            setDialog(null);
            setLocalBanner(message);
            await onReloadLedger();
          }}
        />
      ) : null}
    </div>
  );
}
