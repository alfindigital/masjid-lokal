import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  asnafLabel,
  defaultMaxSharesForSpecies,
  formatRiceGrams,
  parseKgToGrams,
  QURBAN_ANIMAL_STATUSES,
  QURBAN_PAYMENT_STATUSES,
  QURBAN_SPECIES,
  qurbanAnimalStatusLabel,
  qurbanPaymentStatusLabel,
  qurbanSpeciesLabel,
  summarizeQurbanPeriod,
  summarizeZakatPeriod,
  ZAKAT_ASNAF,
  ZAKAT_DISTRIBUTION_STATUSES,
  ZAKAT_KINDS,
  zakatDistributionStatusLabel,
  zakatKindLabel,
} from '../../src/domain/seasonal';
import {
  calculatePrayerTimes,
  findNextPrayer,
  INDONESIAN_CITY_PRESETS,
  timeZoneOffsetHours,
} from '../../src/domain/prayer';

describe('Wave 3 pure seasonal domain: Zakat & Kurban (FR-13, FR-14, Review Focus #2 & #3)', () => {
  test('exposes canonical 8 asnaf, zakat kinds, qurban species/statuses, and Indonesian labels with zero em-dash', () => {
    expect(ZAKAT_ASNAF).toEqual([
      'fakir',
      'miskin',
      'amil',
      'mualaf',
      'riqab',
      'gharimin',
      'fisabilillah',
      'ibnu_sabil',
    ]);
    expect(ZAKAT_ASNAF).toHaveLength(8);
    expect(ZAKAT_KINDS).toEqual(['fitrah', 'mal', 'fidyah', 'infak_zakat']);
    expect(ZAKAT_DISTRIBUTION_STATUSES).toEqual(['planned', 'distributed']);
    expect(QURBAN_SPECIES).toEqual(['cow', 'goat', 'sheep']);
    expect(QURBAN_ANIMAL_STATUSES).toEqual(['open', 'full', 'slaughtered', 'distributed']);
    expect(QURBAN_PAYMENT_STATUSES).toEqual(['unpaid', 'partial', 'paid']);

    const labels = [
      ...ZAKAT_ASNAF.map(asnafLabel),
      ...ZAKAT_KINDS.map(zakatKindLabel),
      ...ZAKAT_DISTRIBUTION_STATUSES.map(zakatDistributionStatusLabel),
      ...QURBAN_SPECIES.map(qurbanSpeciesLabel),
      ...QURBAN_ANIMAL_STATUSES.map(qurbanAnimalStatusLabel),
      ...QURBAN_PAYMENT_STATUSES.map(qurbanPaymentStatusLabel),
    ];
    for (const label of labels) {
      expect(label.trim().length).toBeGreaterThan(0);
      expect(label).not.toContain('\u2014');
    }

    expect(asnafLabel('fakir')).toBe('Fakir');
    expect(asnafLabel('ibnu_sabil')).toBe('Ibnu Sabil');
    expect(zakatKindLabel('fitrah')).toBe('Zakat Fitrah');
    expect(qurbanSpeciesLabel('cow')).toBe('Sapi');
    expect(qurbanSpeciesLabel('goat')).toBe('Kambing');
    expect(qurbanSpeciesLabel('sheep')).toBe('Domba');
  });

  test('parseKgToGrams converts decimal kg strings to exact integer grams without IEEE-754 float drift', () => {
    // 2.8 * 1000 in float is 2800.0000000000005; string splitting must yield exact integer 2800
    const twoPointEight = parseKgToGrams('2.8');
    expect(twoPointEight).toEqual({ ok: true, value: 2800 });
    if (twoPointEight.ok) {
      expect(Number.isInteger(twoPointEight.value)).toBe(true);
      expect(Object.is(twoPointEight.value, 2800)).toBe(true);
    }

    expect(parseKgToGrams('2,8')).toEqual({ ok: true, value: 2800 });
    expect(parseKgToGrams('2.50')).toEqual({ ok: true, value: 2500 });
    expect(parseKgToGrams('2,500')).toEqual({ ok: true, value: 2500 });
    expect(parseKgToGrams('3')).toEqual({ ok: true, value: 3000 });
    expect(parseKgToGrams('0')).toEqual({ ok: true, value: 0 });
    expect(parseKgToGrams('0.001')).toEqual({ ok: true, value: 1 });
    expect(parseKgToGrams(' 10.05 ')).toEqual({ ok: true, value: 10_050 });
    expect(parseKgToGrams('100000')).toEqual({ ok: true, value: 100_000_000 });

    // Invalid inputs
    for (const invalid of [
      '',
      '   ',
      '-1',
      '-2.8',
      '+2.5',
      'abc',
      '2.5 kg',
      '2.',
      '.5',
      '1.2.3',
      '1,2,3',
      '2.1234',
      '2.8e1',
      '100000.001',
      '100001',
    ]) {
      const res = parseKgToGrams(invalid);
      expect(res.ok, `expected "${invalid}" to fail`).toBe(false);
    }
  });

  test('formatRiceGrams formats integer grams into readable kg strings with zero em-dash', () => {
    expect(formatRiceGrams(2500)).toBe('2,5 kg');
    expect(formatRiceGrams(2800)).toBe('2,8 kg');
    expect(formatRiceGrams(1000)).toBe('1 kg');
    expect(formatRiceGrams(500)).toBe('0,5 kg');
    expect(formatRiceGrams(0)).toBe('0 kg');
    expect(formatRiceGrams(2005)).toBe('2,005 kg');
    expect(formatRiceGrams(2050)).toBe('2,05 kg');
    expect(formatRiceGrams(1_250_000)).toBe('1.250 kg');
    expect(formatRiceGrams(-500)).toBe('-0,5 kg');
  });

  test('defaultMaxSharesForSpecies enforces cow=7 and goat/sheep=1', () => {
    expect(defaultMaxSharesForSpecies('cow')).toBe(7);
    expect(defaultMaxSharesForSpecies('goat')).toBe(1);
    expect(defaultMaxSharesForSpecies('sheep')).toBe(1);
  });

  test('summarizeZakatPeriod separates distributed vs planned and flags over-distribution accurately', () => {
    expect(summarizeZakatPeriod([], [], 0)).toEqual({
      collectedMoneyAmount: 0,
      collectedRiceGrams: 0,
      distributedMoneyAmount: 0,
      distributedRiceGrams: 0,
      plannedMoneyAmount: 0,
      plannedRiceGrams: 0,
      remainingMoneyAmount: 0,
      remainingRiceGrams: 0,
      isMoneyOverDistributed: false,
      isRiceOverDistributed: false,
      receiptCount: 0,
      totalSouls: 0,
      mustahikCount: 0,
      distributedCount: 0,
      plannedCount: 0,
    });

    const summary = summarizeZakatPeriod(
      [
        { moneyAmount: 450_000, riceGrams: 0, soulCount: 10 },
        { moneyAmount: 0, riceGrams: 11_200, soulCount: 4 },
        { moneyAmount: 250_000, riceGrams: 2500, soulCount: 1 },
      ],
      [
        { moneyAmount: 300_000, riceGrams: 5000, status: 'distributed' },
        { moneyAmount: 100_000, riceGrams: 2500, status: 'distributed' },
        { moneyAmount: 200_000, riceGrams: 4000, status: 'planned' },
      ],
      12,
    );

    expect(summary).toEqual({
      collectedMoneyAmount: 700_000,
      collectedRiceGrams: 13_700,
      distributedMoneyAmount: 400_000,
      distributedRiceGrams: 7500,
      plannedMoneyAmount: 200_000,
      plannedRiceGrams: 4000,
      remainingMoneyAmount: 300_000,
      remainingRiceGrams: 6200,
      isMoneyOverDistributed: false,
      isRiceOverDistributed: false,
      receiptCount: 3,
      totalSouls: 15,
      mustahikCount: 12,
      distributedCount: 2,
      plannedCount: 1,
    });

    const over = summarizeZakatPeriod(
      [{ moneyAmount: 100_000, riceGrams: 5000, soulCount: 2 }],
      [
        { moneyAmount: 150_000, riceGrams: 5000, status: 'distributed' },
        { moneyAmount: 0, riceGrams: 1000, status: 'distributed' },
      ],
      3,
    );
    expect(over.remainingMoneyAmount).toBe(-50_000);
    expect(over.remainingRiceGrams).toBe(-1000);
    expect(over.isMoneyOverDistributed).toBe(true);
    expect(over.isRiceOverDistributed).toBe(true);
  });

  test('summarizeQurbanPeriod aggregates cow/goat/sheep counts, max shares, participants, payments, and meat packets', () => {
    expect(summarizeQurbanPeriod([], [], [])).toEqual({
      animalCount: 0,
      cowCount: 0,
      goatSheepCount: 0,
      totalSharesMax: 0,
      participantCount: 0,
      totalPaidAmount: 0,
      totalPackets: 0,
    });

    const summary = summarizeQurbanPeriod(
      [
        { species: 'cow', maxShares: 7 },
        { species: 'goat', maxShares: 1 },
        { species: 'sheep', maxShares: 1 },
      ],
      [
        { paidAmount: 3_000_000 },
        { paidAmount: 1_500_000 },
        { paidAmount: 2_800_000 },
      ],
      [{ packetCount: 60 }, { packetCount: 45 }],
    );

    expect(summary).toEqual({
      animalCount: 3,
      cowCount: 1,
      goatSheepCount: 2,
      totalSharesMax: 9,
      participantCount: 3,
      totalPaidAmount: 7_300_000,
      totalPackets: 105,
    });
  });
});

describe('Wave 3 pure prayer domain: Kemenag RI solar prayer times & countdown (FR-15, Review Focus #4)', () => {
  test('provides all 9 Indonesian city presets with accurate timezones and coordinates', () => {
    const names = INDONESIAN_CITY_PRESETS.map((city) => city.name);
    expect(names).toEqual([
      'Jakarta',
      'Bandung',
      'Surabaya',
      'Yogyakarta',
      'Semarang',
      'Medan',
      'Makassar',
      'Denpasar',
      'Jayapura',
    ]);
    expect(timeZoneOffsetHours('Asia/Jakarta')).toBe(7);
    expect(timeZoneOffsetHours('Asia/Makassar')).toBe(8);
    expect(timeZoneOffsetHours('Asia/Jayapura')).toBe(9);
  });

  test('computes strictly ordered prayer times in realistic Kemenag RI ranges for Jakarta, Makassar, and Jayapura', () => {
    const dates = ['2026-03-20', '2026-06-21', '2026-09-22', '2026-12-18'] as const;
    const cities = [
      { name: 'Jakarta', latitude: -6.2088, longitude: 106.8456, timeZone: 'Asia/Jakarta' as const },
      { name: 'Makassar', latitude: -5.1477, longitude: 119.4327, timeZone: 'Asia/Makassar' as const },
      { name: 'Jayapura', latitude: -2.5916, longitude: 140.669, timeZone: 'Asia/Jayapura' as const },
    ];

    for (const city of cities) {
      for (const date of dates) {
        const sched = calculatePrayerTimes({
          date,
          latitude: city.latitude,
          longitude: city.longitude,
          timeZone: city.timeZone,
        });

        expect(sched.date).toBe(date);
        expect(sched.timeZone).toBe(city.timeZone);
        expect(sched.subuh.minutes).toBeLessThan(sched.terbit.minutes);
        expect(sched.terbit.minutes).toBeLessThan(sched.dzuhur.minutes);
        expect(sched.dzuhur.minutes).toBeLessThan(sched.ashar.minutes);
        expect(sched.ashar.minutes).toBeLessThan(sched.maghrib.minutes);
        expect(sched.maghrib.minutes).toBeLessThan(sched.isya.minutes);

        // Sanity astronomical bounds across Indonesian archipelago
        expect(sched.subuh.minutes).toBeGreaterThanOrEqual(3 * 60 + 40);
        expect(sched.subuh.minutes).toBeLessThanOrEqual(5 * 60 + 30);
        expect(sched.dzuhur.minutes).toBeGreaterThanOrEqual(11 * 60 + 15);
        expect(sched.dzuhur.minutes).toBeLessThanOrEqual(12 * 60 + 35);
        expect(sched.maghrib.minutes).toBeGreaterThanOrEqual(17 * 60 + 15);
        expect(sched.maghrib.minutes).toBeLessThanOrEqual(18 * 60 + 45);
        expect(sched.isya.minutes).toBeGreaterThanOrEqual(18 * 60 + 30);
        expect(sched.isya.minutes).toBeLessThanOrEqual(20 * 60 + 10);

        for (const entry of [
          sched.subuh,
          sched.terbit,
          sched.dzuhur,
          sched.ashar,
          sched.maghrib,
          sched.isya,
        ]) {
          expect(entry.time).toMatch(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
          const [hh, mm] = entry.time.split(':').map(Number);
          expect(entry.minutes).toBe((hh ?? 0) * 60 + (mm ?? 0));
        }
      }
    }

    // Specific benchmark check for Jakarta on 2026-12-18 (WIB)
    const jktDec = calculatePrayerTimes({
      date: '2026-12-18',
      latitude: -6.2088,
      longitude: 106.8456,
      timeZone: 'Asia/Jakarta',
    });
    expect(jktDec.subuh.minutes).toBeGreaterThanOrEqual(3 * 60 + 55);
    expect(jktDec.subuh.minutes).toBeLessThanOrEqual(4 * 60 + 25);
    expect(jktDec.dzuhur.minutes).toBeGreaterThanOrEqual(11 * 60 + 40);
    expect(jktDec.dzuhur.minutes).toBeLessThanOrEqual(12 * 60 + 5);
    expect(jktDec.maghrib.minutes).toBeGreaterThanOrEqual(17 * 60 + 55);
    expect(jktDec.maghrib.minutes).toBeLessThanOrEqual(18 * 60 + 20);
  });

  test('applies integer minute offsets precisely per obligatory prayer without altering terbit', () => {
    const base = calculatePrayerTimes({
      date: '2026-12-18',
      latitude: -6.2088,
      longitude: 106.8456,
      timeZone: 'Asia/Jakarta',
    });
    const shifted = calculatePrayerTimes({
      date: '2026-12-18',
      latitude: -6.2088,
      longitude: 106.8456,
      timeZone: 'Asia/Jakarta',
      offsets: {
        subuh: 5,
        dzuhur: -3,
        ashar: 10,
        maghrib: 2,
        isya: -5,
      },
    });

    expect(shifted.subuh.minutes).toBe(base.subuh.minutes + 5);
    expect(shifted.terbit.minutes).toBe(base.terbit.minutes);
    expect(shifted.dzuhur.minutes).toBe(base.dzuhur.minutes - 3);
    expect(shifted.ashar.minutes).toBe(base.ashar.minutes + 10);
    expect(shifted.maghrib.minutes).toBe(base.maghrib.minutes + 2);
    expect(shifted.isya.minutes).toBe(base.isya.minutes - 5);
  });

  test('findNextPrayer skips Terbit and loops cleanly across midnight to tomorrow Subuh', () => {
    const today = calculatePrayerTimes({
      date: '2026-12-18',
      latitude: -6.2088,
      longitude: 106.8456,
      timeZone: 'Asia/Jakarta',
    });
    const tomorrow = calculatePrayerTimes({
      date: '2026-12-19',
      latitude: -6.2088,
      longitude: 106.8456,
      timeZone: 'Asia/Jakarta',
    });

    // Before Subuh (03:00:00) -> Subuh today
    expect(findNextPrayer(today, tomorrow, 3 * 3600)).toEqual({
      key: 'subuh',
      label: 'Subuh',
      time: today.subuh.time,
      remainingSeconds: today.subuh.minutes * 60 - 3 * 3600,
      isTomorrow: false,
    });

    // Between Subuh and Terbit -> MUST skip Terbit and select Dzuhur
    const afterSubuhSec = today.subuh.minutes * 60 + 600;
    expect(afterSubuhSec).toBeLessThan(today.terbit.minutes * 60);
    expect(findNextPrayer(today, tomorrow, afterSubuhSec)).toEqual({
      key: 'dzuhur',
      label: 'Dzuhur',
      time: today.dzuhur.time,
      remainingSeconds: today.dzuhur.minutes * 60 - afterSubuhSec,
      isTomorrow: false,
    });

    // At exact Dzuhur second -> moves to Ashar
    expect(findNextPrayer(today, tomorrow, today.dzuhur.minutes * 60).key).toBe('ashar');

    // After Isya at 23:59:59 -> loops across midnight to tomorrow's Subuh
    expect(findNextPrayer(today, tomorrow, 86_399)).toEqual({
      key: 'subuh',
      label: 'Subuh',
      time: tomorrow.subuh.time,
      remainingSeconds: 1 + tomorrow.subuh.minutes * 60,
      isTomorrow: true,
    });
  });

  test('rejects invalid dates, out-of-bounds coordinates, out-of-bounds offsets, and invalid seconds', () => {
    expect(() =>
      calculatePrayerTimes({
        date: '2026-02-30',
        latitude: -6.2088,
        longitude: 106.8456,
        timeZone: 'Asia/Jakarta',
      }),
    ).toThrow(RangeError);
    expect(() =>
      calculatePrayerTimes({
        date: '2026-12-18',
        latitude: 90.1,
        longitude: 106.8456,
        timeZone: 'Asia/Jakarta',
      }),
    ).toThrow(RangeError);
    expect(() =>
      calculatePrayerTimes({
        date: '2026-12-18',
        latitude: -6.2088,
        longitude: -180.1,
        timeZone: 'Asia/Jakarta',
      }),
    ).toThrow(RangeError);
    expect(() =>
      calculatePrayerTimes({
        date: '2026-12-18',
        latitude: -6.2088,
        longitude: 106.8456,
        timeZone: 'Asia/Jakarta',
        offsets: { subuh: 61 },
      }),
    ).toThrow(RangeError);

    const today = calculatePrayerTimes({
      date: '2026-12-18',
      latitude: -6.2088,
      longitude: 106.8456,
      timeZone: 'Asia/Jakarta',
    });
    const tomorrow = calculatePrayerTimes({
      date: '2026-12-19',
      latitude: -6.2088,
      longitude: 106.8456,
      timeZone: 'Asia/Jakarta',
    });
    expect(() => findNextPrayer(today, tomorrow, -1)).toThrow(RangeError);
    expect(() => findNextPrayer(today, tomorrow, 86_400)).toThrow(RangeError);
  });

  test('pure domain files seasonal.ts and prayer.ts have zero React/DOM/Node/Worker/fetch imports and zero em-dash', () => {
    for (const relPath of ['src/domain/seasonal.ts', 'src/domain/prayer.ts']) {
      const source = readFileSync(resolve(relPath), 'utf8');
      expect(source, `em-dash in ${relPath}`).not.toContain('\u2014');
      expect(source, `react import in ${relPath}`).not.toMatch(/from\s+['"]react/);
      expect(source, `node import in ${relPath}`).not.toMatch(/from\s+['"]node:/);
      expect(source, `worker import in ${relPath}`).not.toMatch(/worker/);
      expect(source, `client import in ${relPath}`).not.toMatch(/client/);
      expect(source, `DOM/fetch usage in ${relPath}`).not.toMatch(/\b(window|document|fetch|localStorage)\b/);
    }
  });
});
