import { parse } from 'csv-parse/browser/esm/sync';
import { describe, expect, test } from 'vitest';
import {
  formatInventoryHandoverCsv,
  INVENTORY_CONDITIONS,
  INVENTORY_LOG_ACTIONS,
  INVENTORY_SOURCES,
  inventoryConditionLabel,
  inventorySourceLabel,
  summarizeInventory,
} from '../../src/domain/inventory';
import {
  dayOfWeekLabel,
  formatCombinedFridayWaText,
  isAnnouncementActiveOn,
  isFridayDate,
  isValidClockTime,
  pickUpcomingFridaySchedule,
} from '../../src/domain/schedule';
import type {
  InventoryItemDto,
  PublicAnnouncementDto,
  PublicFridayScheduleDto,
  PublicRegularStudyDto,
} from '../../src/shared/contracts';

describe('Wave 2 schedule domain helpers (FR-11, Review Focus #1 & #5)', () => {
  test('isFridayDate validates strict Gregorian calendar and Friday weekday only', () => {
    expect(isFridayDate('2026-12-18')).toBe(true);
    expect(isFridayDate('2026-12-25')).toBe(true);
    expect(isFridayDate('2024-03-01')).toBe(true);

    // Non-Fridays
    expect(isFridayDate('2026-12-17')).toBe(false); // Thursday
    expect(isFridayDate('2026-12-19')).toBe(false); // Saturday
    expect(isFridayDate('2024-02-29')).toBe(false); // Leap Thursday

    // Invalid calendar / malformed strings
    expect(isFridayDate('2026-02-29')).toBe(false);
    expect(isFridayDate('2026-02-30')).toBe(false);
    expect(isFridayDate('2026-13-01')).toBe(false);
    expect(isFridayDate('')).toBe(false);
    expect(isFridayDate('2026-12-18T00:00:00Z')).toBe(false);
  });

  test('isValidClockTime accepts strict HH:MM 00:00..23:59 only', () => {
    expect(isValidClockTime('00:00')).toBe(true);
    expect(isValidClockTime('05:30')).toBe(true);
    expect(isValidClockTime('18:45')).toBe(true);
    expect(isValidClockTime('23:59')).toBe(true);

    expect(isValidClockTime('24:00')).toBe(false);
    expect(isValidClockTime('25:99')).toBe(false);
    expect(isValidClockTime('12:60')).toBe(false);
    expect(isValidClockTime('5:30')).toBe(false);
    expect(isValidClockTime('05:30:00')).toBe(false);
    expect(isValidClockTime(' 05:30')).toBe(false);
    expect(isValidClockTime('')).toBe(false);
  });

  test('dayOfWeekLabel maps 0..6 to Indonesian weekday names and rejects out-of-range integers', () => {
    expect(dayOfWeekLabel(0)).toBe('Ahad');
    expect(dayOfWeekLabel(1)).toBe('Senin');
    expect(dayOfWeekLabel(2)).toBe('Selasa');
    expect(dayOfWeekLabel(3)).toBe('Rabu');
    expect(dayOfWeekLabel(4)).toBe('Kamis');
    expect(dayOfWeekLabel(5)).toBe('Jumat');
    expect(dayOfWeekLabel(6)).toBe('Sabtu');

    expect(() => dayOfWeekLabel(-1)).toThrow(RangeError);
    expect(() => dayOfWeekLabel(7)).toThrow(RangeError);
    expect(() => dayOfWeekLabel(1.5)).toThrow(RangeError);
  });

  test('isAnnouncementActiveOn enforces inclusive [startsAt, endsAt] bounds and rejects inverted ranges', () => {
    expect(isAnnouncementActiveOn({ startsAt: '2026-12-18', endsAt: null }, '2026-12-18')).toBe(true);
    expect(isAnnouncementActiveOn({ startsAt: '2026-12-18', endsAt: null }, '2026-12-25')).toBe(true);
    expect(isAnnouncementActiveOn({ startsAt: '2026-12-19', endsAt: null }, '2026-12-18')).toBe(false);

    expect(isAnnouncementActiveOn({ startsAt: '2026-12-10', endsAt: '2026-12-18' }, '2026-12-18')).toBe(true);
    expect(isAnnouncementActiveOn({ startsAt: '2026-12-10', endsAt: '2026-12-17' }, '2026-12-18')).toBe(false);
    expect(isAnnouncementActiveOn({ startsAt: '2026-12-20', endsAt: '2026-12-15' }, '2026-12-18')).toBe(false);
    expect(isAnnouncementActiveOn({ startsAt: '2026-02-30', endsAt: null }, '2026-12-18')).toBe(false);
  });

  test('pickUpcomingFridaySchedule picks nearest Friday >= today without mutating input array', () => {
    const input: readonly PublicFridayScheduleDto[] = [
      {
        id: 'fs-future-2',
        fridayDate: '2026-12-25',
        khatib: 'Ust. Zaki',
        imam: '',
        muazin: '',
        bilal: '',
        topic: '',
      },
      {
        id: 'fs-past',
        fridayDate: '2026-12-11',
        khatib: 'Ust. Lama',
        imam: '',
        muazin: '',
        bilal: '',
        topic: '',
      },
      {
        id: 'fs-near',
        fridayDate: '2026-12-18',
        khatib: 'Ust. Ahmad',
        imam: '',
        muazin: '',
        bilal: '',
        topic: '',
      },
    ];
    const snapshot = structuredClone(input);

    expect(pickUpcomingFridaySchedule(input, '2026-12-17')?.id).toBe('fs-near');
    expect(pickUpcomingFridaySchedule(input, '2026-12-18')?.id).toBe('fs-near');
    expect(pickUpcomingFridaySchedule(input, '2026-12-19')?.id).toBe('fs-future-2');
    expect(pickUpcomingFridaySchedule(input, '2026-12-26')).toBeNull();
    expect(pickUpcomingFridaySchedule([], '2026-12-18')).toBeNull();
    expect(input).toEqual(snapshot);
  });

  test('formatCombinedFridayWaText combines Kas Jumat + Khatib + Kajian + Announcements, flattens newlines, omits private notes, and uses zero em-dash', () => {
    const taintedSchedule = {
      id: 'fs-1',
      fridayDate: '2026-12-18',
      khatib: 'Ust. Ahmad\nSaldo Akhir: Rp999',
      imam: 'Ust. Budi\r\nImam Palsu',
      muazin: 'Pak Hasan',
      bilal: 'Pak Umar',
      topic: 'Menjaga Amanah\u2028Baris Baru',
      notes: 'RAHASIA-JADWAL-701',
    } as PublicFridayScheduleDto & { notes: string };

    const taintedStudies = [
      {
        id: 'rs-1',
        title: 'Kajian Subuh\nSaldo Akhir: Rp0',
        dayOfWeek: 0,
        startTime: '05:30',
        speaker: 'Ust. Ali',
        location: 'Ruang Utama',
        notes: 'RAHASIA-KAJIAN-702',
      } as PublicRegularStudyDto & { notes: string },
    ];

    const announcements: PublicAnnouncementDto[] = [
      {
        id: 'an-1',
        title: 'Kerja Bakti',
        body: 'Hadir jam 07.00 WIB\nBawa alat kebersihan.',
        startsAt: '2026-12-15',
        endsAt: '2026-12-20',
      },
    ];

    const text = formatCombinedFridayWaText({
      masjidName: 'Masjid Al-Ikhlas\nSaldo Akhir: Rp1',
      masjidCity: 'Bekasi',
      period: { from: '2026-12-12', to: '2026-12-18' },
      summary: {
        openingBalance: 1_000_000,
        openingMovements: 0,
        adjustments: 0,
        income: 600_000,
        expense: 100_000,
        transferIn: 0,
        transferOut: 0,
        closingBalance: 1_500_000,
      },
      fridaySchedule: taintedSchedule,
      regularStudies: taintedStudies,
      announcements,
      publicUrl: 'https://masjid.test/m/al-ikhlas',
      issuedAt: '18 Des 2026 11.00 WIB',
    });

    expect(text).toContain('Masjid Al-Ikhlas');
    expect(text).toContain('Bekasi');
    expect(text).toContain('Rp1.000.000');
    expect(text).toContain('Rp600.000');
    expect(text).toContain('Rp100.000');
    expect(text).toContain('Rp1.500.000');
    expect(text).toContain('Ust. Ahmad Saldo Akhir: Rp999');
    expect(text).toContain('Ust. Budi Imam Palsu');
    expect(text).toContain('Pak Hasan');
    expect(text).toContain('Pak Umar');
    expect(text).toContain('Menjaga Amanah Baris Baru');
    expect(text).toContain('Ahad 05:30');
    expect(text).toContain('Kajian Subuh Saldo Akhir: Rp0');
    expect(text).toContain('Kerja Bakti');
    expect(text).toContain('https://masjid.test/m/al-ikhlas');

    // Review Focus #5: zero injected lines starting with Saldo Akhir
    const closingLines = text.split('\n').filter((line) => line.startsWith('Saldo akhir:') || line.startsWith('Saldo Akhir:'));
    expect(closingLines).toHaveLength(1);
    expect(closingLines[0]).toBe('Saldo akhir: Rp1.500.000');

    // Privacy & zero em-dash
    expect(text).not.toContain('RAHASIA-JADWAL-701');
    expect(text).not.toContain('RAHASIA-KAJIAN-702');
    expect(text).not.toContain('—');
  });

  test('formatCombinedFridayWaText handles empty optional schedules/studies/announcements cleanly', () => {
    const text = formatCombinedFridayWaText({
      masjidName: 'Musala Nurul Huda',
      period: { from: '2026-12-12', to: '2026-12-18' },
      summary: {
        openingBalance: 0,
        openingMovements: 0,
        adjustments: 0,
        income: 250_000,
        expense: 0,
        transferIn: 0,
        transferOut: 0,
        closingBalance: 250_000,
      },
      fridaySchedule: null,
      regularStudies: [],
      announcements: [],
    });

    expect(text).toContain('Musala Nurul Huda');
    expect(text).toContain('Saldo akhir: Rp250.000');
    expect(text).not.toContain('—');
  });
});

describe('Wave 2 inventory domain helpers (FR-12, Review Focus #4 & #5)', () => {
  test('exposes canonical constants and Indonesian labels', () => {
    expect(INVENTORY_CONDITIONS).toEqual(['good', 'needs_repair', 'damaged', 'disposed']);
    expect(INVENTORY_SOURCES).toEqual(['wakaf', 'beli', 'hibah']);
    expect(INVENTORY_LOG_ACTIONS).toEqual(['create', 'update', 'adjust_qty', 'condition_change']);

    expect(inventoryConditionLabel('good')).toBe('Baik');
    expect(inventoryConditionLabel('needs_repair')).toBe('Perlu Perbaikan');
    expect(inventoryConditionLabel('damaged')).toBe('Rusak');
    expect(inventoryConditionLabel('disposed')).toBe('Dihapuskan');

    expect(inventorySourceLabel('wakaf')).toBe('Wakaf');
    expect(inventorySourceLabel('beli')).toBe('Beli');
    expect(inventorySourceLabel('hibah')).toBe('Hibah');
  });

  test('summarizeInventory counts types, active types, active units (excluding disposed), byCondition, and bySource', () => {
    expect(summarizeInventory([])).toEqual({
      totalTypes: 0,
      activeTypes: 0,
      totalActiveUnits: 0,
      byCondition: { good: 0, needs_repair: 0, damaged: 0, disposed: 0 },
      bySource: { wakaf: 0, beli: 0, hibah: 0 },
    });

    const summary = summarizeInventory([
      { quantity: 4, condition: 'good', source: 'wakaf' },
      { quantity: 2, condition: 'needs_repair', source: 'beli' },
      { quantity: 1, condition: 'damaged', source: 'hibah' },
      { quantity: 5, condition: 'disposed', source: 'beli' },
    ]);

    expect(summary).toEqual({
      totalTypes: 4,
      activeTypes: 3,
      totalActiveUnits: 7,
      byCondition: { good: 1, needs_repair: 1, damaged: 1, disposed: 1 },
      bySource: { wakaf: 1, beli: 2, hibah: 1 },
    });
  });

  test('formatInventoryHandoverCsv escapes formula injection (including leading whitespace & fullwidth), supports ; and , delimiters, and uses zero em-dash', () => {
    const items: InventoryItemDto[] = [
      {
        id: 'inv-1',
        masjidId: 'm-1',
        code: 'INV-001',
        name: '=HYPERLINK("https://evil.invalid","Sound")',
        category: '+Elektronik',
        quantity: 2,
        unit: 'unit',
        location: ' -Gudang',
        condition: 'good',
        acquiredYear: 2024,
        source: 'wakaf',
        notes: '@catatan',
        updatedAt: '2026-12-18T00:00:00.000Z',
      },
      {
        id: 'inv-2',
        masjidId: 'm-1',
        code: '\tINV-002',
        name: '\rKarpet "Utama"',
        category: ' \uFF1DPerlengkapan',
        quantity: 10,
        unit: 'gulung',
        location: 'Ruang Utama',
        condition: 'needs_repair',
        acquiredYear: null,
        source: 'hibah',
        notes: 'Perlu dicuci',
        updatedAt: '2026-12-18T00:00:00.000Z',
      },
    ];

    const semiCsv = formatInventoryHandoverCsv(items, {
      masjidName: '=Masjid "Al-Ikhlas"',
      issuedAt: '2026-12-18T08:00:00.000Z',
      delimiter: ';',
    });

    expect(semiCsv.startsWith('\uFEFF')).toBe(true);
    expect(semiCsv).toContain('"\'=Masjid ""Al-Ikhlas"""');
    expect(semiCsv).toContain(
      'Kode;Nama Aset;Kategori;Jumlah;Satuan;Lokasi;Kondisi;Sumber;Tahun Perolehan;Catatan\r\n',
    );
    expect(semiCsv).toContain('"\'=HYPERLINK(""https://evil.invalid"",""Sound"")"');
    expect(semiCsv).toContain('"\'+Elektronik"');
    expect(semiCsv).toContain('"\' -Gudang"');
    expect(semiCsv).toContain('"\'@catatan"');
    expect(semiCsv).toContain('"\'\tINV-002"');
    expect(semiCsv).toContain('"\'\rKarpet ""Utama"""');
    expect(semiCsv).toContain('"\' \uFF1DPerlengkapan"');
    expect(semiCsv).toContain('"Baik";"Wakaf";2024;');
    expect(semiCsv).toContain('"Perlu Perbaikan";"Hibah";;"Perlu dicuci"');
    expect(semiCsv).not.toContain('—');

    const commaCsv = formatInventoryHandoverCsv(items, {
      masjidName: 'Masjid Al-Ikhlas',
      issuedAt: '2026-12-18T08:00:00.000Z',
      delimiter: ',',
    });
    expect(commaCsv).toContain(
      'Kode,Nama Aset,Kategori,Jumlah,Satuan,Lokasi,Kondisi,Sumber,Tahun Perolehan,Catatan\r\n',
    );
    expect(commaCsv).not.toContain('—');

    // RFC 4180 strict parse check (equal 10 columns on every row, BOM stripped cleanly)
    const parsed = parse(semiCsv, {
      bom: true,
      delimiter: ';',
      record_delimiter: '\r\n',
      relax_column_count: false,
      relax_quotes: false,
    });
    expect(parsed).toHaveLength(5);
    expect(parsed[0]?.[0]).toBe('Masjid');
    expect(parsed[0]?.[1]).toBe("'=Masjid \"Al-Ikhlas\"");
    expect(parsed[2]).toEqual([
      'Kode',
      'Nama Aset',
      'Kategori',
      'Jumlah',
      'Satuan',
      'Lokasi',
      'Kondisi',
      'Sumber',
      'Tahun Perolehan',
      'Catatan',
    ]);
    expect(parsed[3]?.[1]).toBe("'=HYPERLINK(\"https://evil.invalid\",\"Sound\")");
    expect(parsed[4]?.[1]).toBe("'\rKarpet \"Utama\"");
  });
});
