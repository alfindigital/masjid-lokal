import { describe, expect, test } from 'vitest';
import { INDONESIAN_CITY_PRESETS } from '../../src/domain/prayer';
import type { PublicSeasonalAggregateDto, PublicTvDto, TvSettingsDto } from '../../src/shared/contracts';
import {
  addDaysToLocalDate,
  applyCityPreset,
  buildTvSlides,
  computeTvPrayerDisplay,
  extractLocalClock,
  findMatchingCityPresetId,
  formatCountdown,
  hasPublicSeasonalContent,
  previewPrayerTimesFromForm,
  resolveSlideIndex,
  resolveTvSettingsView,
  sanitizeTvSlideSeconds,
  tvSettingsToFormState,
  validateTvSettingsForm,
} from '../../src/client/features/tv/tv-helpers';

function makeSampleTvDto(overrides?: Partial<PublicTvDto>): PublicTvDto {
  return {
    masjid: {
      slug: 'masjid-al-ikhlas',
      name: 'Masjid Al-Ikhlas',
      city: 'Jakarta Selatan',
      address: 'Jl. Damai No. 1',
      timeZone: 'Asia/Jakarta',
      fridayWeekMode: 'sat_fri',
      logoDataUrl: null,
      qrisDataUrl: null,
      qrisLabel: '',
    },
    settings: {
      latitude: -6.2088,
      longitude: 106.8456,
      calcMethod: 'kemenag',
      offsetSubuh: 0,
      offsetDzuhur: 0,
      offsetAshar: 0,
      offsetMaghrib: 0,
      offsetIsya: 0,
      slideSeconds: 12,
      showCash: true,
      showSchedules: true,
      showTargets: true,
      showAnnouncements: true,
      showQris: true,
      theme: 'dark_emerald',
      updatedAt: '2026-12-18T00:00:00.000Z',
    },
    cash: {
      period: { from: '2026-12-12', to: '2026-12-18' },
      summary: {
        openingBalance: 1_000_000,
        openingMovements: 0,
        adjustments: 0,
        income: 500_000,
        expense: 100_000,
        transferIn: 0,
        transferOut: 0,
        closingBalance: 1_400_000,
      },
      fundBalances: [{ fundId: 'f1', fundName: 'Operasional', balance: 1_400_000 }],
      categoryBreakdown: {
        period: { from: '2026-12-12', to: '2026-12-18' },
        incomeTotal: 500_000,
        expenseTotal: 100_000,
        income: [],
        expense: [],
      },
      recentLines: [],
      issuedAt: '2026-12-18T05:00:00.000Z',
    },
    targets: [
      {
        id: 't1',
        title: 'Renovasi Tempat Wudhu',
        description: 'Perbaikan keran dan lantai',
        targetAmount: 10_000_000,
        collectedAmount: 4_500_000,
        remainingAmount: 5_500_000,
        percent: 45,
        startDate: '2026-12-01',
        endDate: null,
        status: 'active',
      },
    ],
    fridaySchedules: [
      {
        id: 'fs1',
        fridayDate: '2026-12-18',
        khatib: 'Ust. Ahmad',
        imam: 'Ust. Budi',
        muazin: 'Pak Hasan',
        bilal: '',
        topic: 'Amanah Harta',
      },
    ],
    regularStudies: [
      {
        id: 'st1',
        title: 'Kajian Subuh',
        dayOfWeek: 0,
        startTime: '05:30',
        speaker: 'Ust. Ali',
        location: 'Ruang Utama',
      },
    ],
    announcements: [
      {
        id: 'an1',
        title: 'Kerja Bakti',
        body: 'Hadir Ahad pukul 07.00 WIB.',
        startsAt: '2026-12-15',
        endsAt: '2026-12-20',
      },
    ],
    seasonal: null,
    generatedAt: '2026-12-18T05:00:00.000Z',
    ...overrides,
  };
}

describe('tv-helpers: local date, clock, and countdown formatting', () => {
  test('addDaysToLocalDate handles day, month, year, and leap-year rollovers', () => {
    expect(addDaysToLocalDate('2026-12-18', 1)).toBe('2026-12-19');
    expect(addDaysToLocalDate('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDaysToLocalDate('2024-02-28', 1)).toBe('2024-02-29');
    expect(addDaysToLocalDate('2024-02-29', 1)).toBe('2024-03-01');
    expect(addDaysToLocalDate('2026-02-28', 1)).toBe('2026-03-01');
  });

  test('extractLocalClock resolves WIB, WITA, and WIT dates, midnight rollover, and Indonesian labels', () => {
    // 2026-12-18T16:30:05Z = 23:30:05 WIB (18 Dec), 00:30:05 WITA (19 Dec), 01:30:05 WIT (19 Dec)
    const instant = new Date('2026-12-18T16:30:05.000Z');

    const wib = extractLocalClock(instant, 'Asia/Jakarta');
    expect(wib.date).toBe('2026-12-18');
    expect(wib.tomorrowDate).toBe('2026-12-19');
    expect(wib.hours).toBe(23);
    expect(wib.minutes).toBe(30);
    expect(wib.seconds).toBe(5);
    expect(wib.secondsSinceMidnight).toBe(23 * 3600 + 30 * 60 + 5);
    expect(wib.timeText).toBe('23:30:05');
    expect(wib.zoneShortLabel).toBe('WIB');
    expect(wib.dateLabel).toContain('2026');
    expect(wib.dateLabel).not.toContain('—');

    const wita = extractLocalClock(instant, 'Asia/Makassar');
    expect(wita.date).toBe('2026-12-19');
    expect(wita.tomorrowDate).toBe('2026-12-20');
    expect(wita.timeText).toBe('00:30:05');
    expect(wita.zoneShortLabel).toBe('WITA');

    const wit = extractLocalClock(instant, 'Asia/Jayapura');
    expect(wit.date).toBe('2026-12-19');
    expect(wit.timeText).toBe('01:30:05');
    expect(wit.zoneShortLabel).toBe('WIT');

    // Exact midnight in WIB: 2026-12-18T17:00:00Z = 2026-12-19 00:00:00 WIB
    const midnightWib = extractLocalClock(new Date('2026-12-18T17:00:00.000Z'), 'Asia/Jakarta');
    expect(midnightWib.date).toBe('2026-12-19');
    expect(midnightWib.hours).toBe(0);
    expect(midnightWib.minutes).toBe(0);
    expect(midnightWib.seconds).toBe(0);
    expect(midnightWib.secondsSinceMidnight).toBe(0);
    expect(midnightWib.timeText).toBe('00:00:00');
  });

  test('formatCountdown renders zero-padded HH:MM:SS and clamps negative or non-finite values', () => {
    expect(formatCountdown(0)).toBe('00:00:00');
    expect(formatCountdown(-15)).toBe('00:00:00');
    expect(formatCountdown(Number.NaN)).toBe('00:00:00');
    expect(formatCountdown(65)).toBe('00:01:05');
    expect(formatCountdown(3661)).toBe('01:01:01');
    expect(formatCountdown(43_200)).toBe('12:00:00');
  });
});

describe('tv-helpers: local prayer display, slides, and index resolution', () => {
  test('computeTvPrayerDisplay calculates 5 obligatory prayers locally, applies offsets, and wraps past Isya', () => {
    const tv = makeSampleTvDto({
      settings: {
        ...makeSampleTvDto().settings,
        offsetSubuh: 3,
        offsetMaghrib: -2,
      },
    });
    // 2026-12-18 10:00:00 WIB -> next prayer is Dzuhur
    const morningClock = extractLocalClock(new Date('2026-12-18T03:00:00.000Z'), 'Asia/Jakarta');
    const morningDisplay = computeTvPrayerDisplay(tv, morningClock);

    expect(morningDisplay.obligatory).toHaveLength(5);
    expect(morningDisplay.obligatory.map((item) => item.key)).toEqual([
      'subuh',
      'dzuhur',
      'ashar',
      'maghrib',
      'isya',
    ]);
    expect(morningDisplay.nextPrayer.key).toBe('dzuhur');
    expect(morningDisplay.nextPrayer.isTomorrow).toBe(false);
    expect(morningDisplay.obligatory.find((item) => item.key === 'dzuhur')?.isNext).toBe(true);
    expect(morningDisplay.obligatory.filter((item) => item.isNext)).toHaveLength(1);

    // Late night 23:30:00 WIB -> wraps to tomorrow Subuh
    const lateClock = extractLocalClock(new Date('2026-12-18T16:30:00.000Z'), 'Asia/Jakarta');
    const lateDisplay = computeTvPrayerDisplay(tv, lateClock);
    expect(lateDisplay.nextPrayer.key).toBe('subuh');
    expect(lateDisplay.nextPrayer.isTomorrow).toBe(true);
    expect(lateDisplay.obligatory.find((item) => item.key === 'subuh')?.isNext).toBe(true);
  });

  test('computeTvPrayerDisplay safely sanitizes corrupted cached coordinates and offsets', () => {
    const corruptedTv = makeSampleTvDto({
      settings: {
        ...makeSampleTvDto().settings,
        latitude: 999,
        longitude: Number.NaN,
        offsetSubuh: 999,
        offsetIsya: -999,
      },
    });
    const clock = extractLocalClock(new Date('2026-12-18T05:00:00.000Z'), 'Asia/Jakarta');
    const display = computeTvPrayerDisplay(corruptedTv, clock);
    expect(display.obligatory).toHaveLength(5);
    expect(display.nextPrayer.remainingSeconds).toBeGreaterThanOrEqual(0);
  });

  test('buildTvSlides includes only enabled and non-empty sections and falls back to welcome slide', () => {
    const fullTv = makeSampleTvDto();
    expect(buildTvSlides(fullTv).map((s) => s.kind)).toEqual([
      'cash',
      'schedules',
      'targets',
      'announcements',
    ]);

    const onlyStudies = makeSampleTvDto({
      cash: null,
      targets: [],
      fridaySchedules: [],
      announcements: [],
    });
    expect(buildTvSlides(onlyStudies).map((s) => s.kind)).toEqual(['schedules']);

    const disabledAll = makeSampleTvDto({
      settings: {
        ...fullTv.settings,
        showCash: false,
        showSchedules: false,
        showTargets: false,
        showAnnouncements: false,
      },
    });
    expect(buildTvSlides(disabledAll).map((s) => s.kind)).toEqual(['welcome']);

    const emptyAll = makeSampleTvDto({
      cash: null,
      targets: [],
      fridaySchedules: [],
      regularStudies: [],
      announcements: [],
    });
    expect(buildTvSlides(emptyAll).map((s) => s.kind)).toEqual(['welcome']);
  });

  test('resolveSlideIndex wraps safely across forward, backward, and shrunk slide lists', () => {
    expect(resolveSlideIndex(0, 0)).toBe(0);
    expect(resolveSlideIndex(0, 4)).toBe(0);
    expect(resolveSlideIndex(4, 4)).toBe(0);
    expect(resolveSlideIndex(-1, 4)).toBe(3);
    expect(resolveSlideIndex(5, 2)).toBe(1);
  });

  test('sanitizeTvSlideSeconds falls back to 12 for non-finite/non-numeric values and clamps to 5..120', () => {
    expect(sanitizeTvSlideSeconds(Number.NaN)).toBe(12);
    expect(sanitizeTvSlideSeconds(Number.POSITIVE_INFINITY)).toBe(12);
    expect(sanitizeTvSlideSeconds(Number.NEGATIVE_INFINITY)).toBe(12);
    expect(sanitizeTvSlideSeconds(undefined)).toBe(12);
    expect(sanitizeTvSlideSeconds(null)).toBe(12);
    expect(sanitizeTvSlideSeconds('15')).toBe(12);
    expect(sanitizeTvSlideSeconds(0)).toBe(5);
    expect(sanitizeTvSlideSeconds(-10)).toBe(5);
    expect(sanitizeTvSlideSeconds(3)).toBe(5);
    expect(sanitizeTvSlideSeconds(5)).toBe(5);
    expect(sanitizeTvSlideSeconds(12)).toBe(12);
    expect(sanitizeTvSlideSeconds(12.9)).toBe(12);
    expect(sanitizeTvSlideSeconds(120)).toBe(120);
    expect(sanitizeTvSlideSeconds(999)).toBe(120);
  });
});

describe('tv-helpers: TV settings form, city presets, validation, and snapshot preservation', () => {
  const sampleSettings: TvSettingsDto = {
    masjidId: 'm1',
    latitude: -6.2088,
    longitude: 106.8456,
    calcMethod: 'kemenag',
    offsetSubuh: 2,
    offsetDzuhur: 0,
    offsetAshar: -1,
    offsetMaghrib: 1,
    offsetIsya: 0,
    slideSeconds: 15,
    showCash: true,
    showSchedules: true,
    showTargets: false,
    showAnnouncements: true,
    showQris: true,
    theme: 'dark_emerald',
    updatedAt: '2026-12-18T00:00:00.000Z',
  };

  test('converts DTO to form state, applies Indonesian city presets, and matches active preset', () => {
    const form = tvSettingsToFormState(sampleSettings);
    expect(findMatchingCityPresetId(form.latitude, form.longitude)).toBe('jakarta');

    const jayapura = INDONESIAN_CITY_PRESETS.find((city) => city.id === 'jayapura');
    expect(jayapura).toBeDefined();
    if (jayapura === undefined) return;

    const updated = applyCityPreset(form, jayapura);
    expect(updated.latitude).toBe(String(jayapura.latitude));
    expect(updated.longitude).toBe(String(jayapura.longitude));
    expect(findMatchingCityPresetId(updated.latitude, updated.longitude)).toBe('jayapura');

    expect(findMatchingCityPresetId('-6.5000', '107.0000')).toBeNull();
    expect(findMatchingCityPresetId('invalid', '106.8456')).toBeNull();
  });

  test('validateTvSettingsForm returns full TvSettingsInput and accepts comma decimals and -0 normalization', () => {
    const form = {
      ...tvSettingsToFormState(sampleSettings),
      latitude: '-7,7956',
      longitude: '110,3695',
      offsetSubuh: '-0',
      offsetDzuhur: '+3',
      theme: 'high_contrast_light' as const,
    };

    const result = validateTvSettingsForm(form);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.input).toEqual({
      latitude: -7.7956,
      longitude: 110.3695,
      calcMethod: 'kemenag',
      offsetSubuh: 0,
      offsetDzuhur: 3,
      offsetAshar: -1,
      offsetMaghrib: 1,
      offsetIsya: 0,
      slideSeconds: 15,
      showCash: true,
      showSchedules: true,
      showTargets: false,
      showAnnouncements: true,
      showQris: true,
      theme: 'high_contrast_light',
    });
    expect(Object.is(result.input.offsetSubuh, 0)).toBe(true);
  });

  test('validateTvSettingsForm rejects out-of-range coordinates, offsets, slideSeconds, and bad text without em-dash', () => {
    const invalid = validateTvSettingsForm({
      ...tvSettingsToFormState(sampleSettings),
      latitude: '95',
      longitude: '-185',
      offsetSubuh: '61',
      offsetDzuhur: '-61',
      offsetAshar: '1.5',
      offsetMaghrib: 'abc',
      offsetIsya: '',
      slideSeconds: '4',
    });

    expect(invalid.ok).toBe(false);
    if (invalid.ok) return;

    expect(invalid.fieldErrors.latitude).toBeDefined();
    expect(invalid.fieldErrors.longitude).toBeDefined();
    expect(invalid.fieldErrors.offsetSubuh).toBeDefined();
    expect(invalid.fieldErrors.offsetDzuhur).toBeDefined();
    expect(invalid.fieldErrors.offsetAshar).toBeDefined();
    expect(invalid.fieldErrors.offsetMaghrib).toBeDefined();
    expect(invalid.fieldErrors.offsetIsya).toBeDefined();
    expect(invalid.fieldErrors.slideSeconds).toBeDefined();

    for (const msg of Object.values(invalid.fieldErrors)) {
      expect(msg).not.toContain('—');
    }

    const tooLongSlide = validateTvSettingsForm({
      ...tvSettingsToFormState(sampleSettings),
      slideSeconds: '121',
    });
    expect(tooLongSlide.ok).toBe(false);
    if (!tooLongSlide.ok) {
      expect(tooLongSlide.fieldErrors.slideSeconds).toBeDefined();
    }

    // Preview prayer schedule keeps rendering even if slideSeconds is temporarily blank
    const preview = previewPrayerTimesFromForm(
      { ...tvSettingsToFormState(sampleSettings), slideSeconds: '' },
      'Asia/Jakarta',
      '2026-12-18',
    );
    expect(preview).not.toBeNull();
    expect(preview?.date).toBe('2026-12-18');

    const badPreview = previewPrayerTimesFromForm(
      { ...tvSettingsToFormState(sampleSettings), latitude: '95' },
      'Asia/Jakarta',
      '2026-12-18',
    );
    expect(badPreview).toBeNull();
  });

  test('resolveTvSettingsView preserves last ready settings across refresh and resets across masjids', () => {
    const initial = resolveTvSettingsView({
      masjidId: 'm1',
      loadState: null,
      lastReady: null,
    });
    expect(initial.readySettings).toBeNull();
    expect(initial.isInitialLoading).toBe(true);

    const refreshing = resolveTvSettingsView({
      masjidId: 'm1',
      loadState: null,
      lastReady: { masjidId: 'm1', data: sampleSettings },
    });
    expect(refreshing.readySettings).toEqual(sampleSettings);
    expect(refreshing.isInitialLoading).toBe(false);
    expect(refreshing.isRefreshing).toBe(true);

    const transientError = resolveTvSettingsView({
      masjidId: 'm1',
      loadState: { masjidId: 'm1', status: 'error', errorMessage: 'Gangguan sinyal' },
      lastReady: { masjidId: 'm1', data: sampleSettings },
    });
    expect(transientError.readySettings).toEqual(sampleSettings);
    expect(transientError.errorMessage).toBe('Gangguan sinyal');

    const switchedMasjid = resolveTvSettingsView({
      masjidId: 'm2',
      loadState: null,
      lastReady: { masjidId: 'm1', data: sampleSettings },
    });
    expect(switchedMasjid.readySettings).toBeNull();
    expect(switchedMasjid.isInitialLoading).toBe(true);
  });

  test('hasPublicSeasonalContent returns true only when zakat or qurban aggregate is present', () => {
    expect(hasPublicSeasonalContent(null)).toBe(false);
    expect(hasPublicSeasonalContent(undefined)).toBe(false);
    expect(hasPublicSeasonalContent({ zakat: null, qurban: null })).toBe(false);

    const withZakat: PublicSeasonalAggregateDto = {
      zakat: {
        periodTitle: 'Ramadhan 1448H',
        year: 2027,
        status: 'open',
        summary: {
          collectedMoneyAmount: 1_000_000,
          collectedRiceGrams: 50_000,
          distributedMoneyAmount: 500_000,
          distributedRiceGrams: 25_000,
          plannedMoneyAmount: 0,
          plannedRiceGrams: 0,
          remainingMoneyAmount: 500_000,
          remainingRiceGrams: 25_000,
          isMoneyOverDistributed: false,
          isRiceOverDistributed: false,
          receiptCount: 10,
          totalSouls: 20,
          mustahikCount: 8,
          distributedCount: 4,
          plannedCount: 0,
        },
      },
      qurban: null,
    };
    expect(hasPublicSeasonalContent(withZakat)).toBe(true);
  });
});
