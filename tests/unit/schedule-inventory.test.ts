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
import {
  mountPrintInventoryHandover,
} from '../../src/client/features/inventory/handover-print';
import {
  buildCreateInventoryPayload,
  buildUpdateInventoryPayload,
  emptyInventoryForm,
  formatInventoryDeltaQty,
  handoverCsvFileName,
  inventoryConditionBadgeClass,
  inventoryFormFromItem,
  inventoryLogActionLabel,
  isInventoryQueryFiltered,
  resolveInventoryExportSummary,
  resolveInventoryExportView,
  SOURCE_OPTIONS,
  validateInventoryForm,
} from '../../src/client/features/inventory/inventory-helpers';
import { PRINT_BODY_CLASS, PRINT_ROOT_ID } from '../../src/client/features/reports/print';
import type {
  InventoryItemDto,
  InventoryListResponseDto,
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
    expect(text).not.toContain('Dana:');
    expect(text).not.toContain('Akun:');
    expect(text).not.toContain('—');
  });

  test('formatCombinedFridayWaText includes sanitized fundLabel and accountLabel without newline injection or em-dash', () => {
    const text = formatCombinedFridayWaText({
      masjidName: 'Masjid Al-Ikhlas',
      period: { from: '2026-12-12', to: '2026-12-18' },
      summary: {
        openingBalance: 100_000,
        openingMovements: 0,
        adjustments: 0,
        income: 50_000,
        expense: 0,
        transferIn: 0,
        transferOut: 0,
        closingBalance: 150_000,
      },
      fundLabel: 'Dana Pembangunan\nSaldo akhir: Rp999',
      accountLabel: 'Rekening BSI\r\n\u2028Operasional',
      fridaySchedule: null,
      regularStudies: [],
      announcements: [],
    });

    const lines = text.split('\n');
    const summaryHeadingIdx = lines.indexOf('Ringkasan Kas Jumat:');
    expect(summaryHeadingIdx).toBeGreaterThan(-1);
    expect(lines[summaryHeadingIdx + 1]).toBe('Dana: Dana Pembangunan Saldo akhir: Rp999');
    expect(lines[summaryHeadingIdx + 2]).toBe('Akun: Rekening BSI Operasional');
    expect(lines.filter((line) => line.startsWith('Saldo akhir:'))).toEqual([
      'Saldo akhir: Rp150.000',
    ]);
    expect(text).not.toContain('—');

    const blankLabelText = formatCombinedFridayWaText({
      masjidName: 'Masjid Al-Ikhlas',
      period: { from: '2026-12-12', to: '2026-12-18' },
      summary: {
        openingBalance: 0,
        openingMovements: 0,
        adjustments: 0,
        income: 0,
        expense: 0,
        transferIn: 0,
        transferOut: 0,
        closingBalance: 0,
      },
      fundLabel: ' \n ',
      accountLabel: '',
      fridaySchedule: null,
      regularStudies: [],
      announcements: [],
    });
    expect(blankLabelText).not.toContain('Dana:');
    expect(blankLabelText).not.toContain('Akun:');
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

class FakePrintElement {
  readonly children: FakePrintElement[] = [];
  parent: FakePrintElement | null = null;
  id = '';
  className = '';
  readonly attributes = new Map<string, string>();
  private ownText = '';

  constructor(
    readonly tagName: string,
    readonly created: string[],
  ) {
    created.push(tagName);
  }

  get textContent(): string {
    return this.ownText + this.children.map((child) => child.textContent).join('');
  }

  set textContent(value: string) {
    for (const child of this.children) child.parent = null;
    this.children.length = 0;
    this.ownText = value;
  }

  set innerHTML(_value: string) {
    throw new Error('innerHTML must not be used');
  }

  setAttribute(name: string, value: string): void {
    if (name === 'style') {
      throw new Error('inline style attribute must not be used');
    }
    this.attributes.set(name, value);
  }

  append(...nodes: FakePrintElement[]): void {
    for (const node of nodes) {
      node.remove();
      node.parent = this;
      this.children.push(node);
    }
  }

  remove(): void {
    if (this.parent === null) return;
    const siblings = this.parent.children;
    siblings.splice(siblings.indexOf(this), 1);
    this.parent = null;
  }

  descendants(): FakePrintElement[] {
    return this.children.flatMap((child) => [child, ...child.descendants()]);
  }
}

class FakePrintClassList {
  readonly names = new Set<string>();
  add(name: string): void {
    this.names.add(name);
  }
  remove(name: string): void {
    this.names.delete(name);
  }
  contains(name: string): boolean {
    return this.names.has(name);
  }
}

class FakePrintDocument {
  readonly created: string[] = [];
  readonly body = Object.assign(new FakePrintElement('body', []), {
    classList: new FakePrintClassList(),
  });

  createElement(tag: string): FakePrintElement {
    return new FakePrintElement(tag, this.created);
  }

  getElementById(id: string): FakePrintElement | null {
    return this.body.descendants().find((element) => element.id === id) ?? null;
  }
}

describe('Wave 2 inventory UI helpers & safe A4 handover print DOM (Task 5)', () => {
  test('maps log action labels, condition badges, stock deltas, and CSV filenames cleanly', () => {
    expect(inventoryLogActionLabel('create')).toBe('Buat Baru');
    expect(inventoryLogActionLabel('adjust_qty')).toBe('Ubah Stok');
    expect(inventoryLogActionLabel('condition_change')).toBe('Ubah Kondisi');
    expect(inventoryLogActionLabel('update')).toBe('Pembaruan');

    expect(formatInventoryDeltaQty(3)).toBe('+3');
    expect(formatInventoryDeltaQty(-2)).toBe('-2');
    expect(formatInventoryDeltaQty(0)).toBe('0');

    expect(inventoryConditionBadgeClass('good')).toContain('entry-badge-primary');
    expect(inventoryConditionBadgeClass('needs_repair')).toContain('entry-badge-warning');
    expect(inventoryConditionBadgeClass('damaged')).toContain('entry-badge-danger');
    expect(inventoryConditionBadgeClass('disposed')).toContain('entry-badge-neutral');

    expect(handoverCsvFileName('Masjid Al-Ikhlas Bekasi!', '2026-12-18')).toBe(
      'serah-terima-inventaris-masjid-al-ikhlas-bekasi-2026-12-18.csv',
    );
  });

  test('validates inventory forms and builds minimal create/patch payloads without null string fields', () => {
    const invalidForm = {
      ...emptyInventoryForm(),
      code: ' ',
      name: '',
      quantity: '-1',
      unit: '',
      acquiredYear: '1899',
    };
    const invalid = validateInventoryForm(invalidForm);
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) {
      expect(invalid.fieldErrors.code).toBeTruthy();
      expect(invalid.fieldErrors.name).toBeTruthy();
      expect(invalid.fieldErrors.quantity).toBeTruthy();
      expect(invalid.fieldErrors.unit).toBeTruthy();
      expect(invalid.fieldErrors.acquiredYear).toBeTruthy();
    }

    const createValid = validateInventoryForm({
      ...emptyInventoryForm(),
      code: ' INV-001 ',
      name: ' Mikrofon Wireless ',
      quantity: '2',
      unit: 'unit',
      source: 'wakaf',
      condition: 'good',
    });
    expect(createValid.ok).toBe(true);
    if (!createValid.ok) return;
    expect(buildCreateInventoryPayload(createValid.parsed)).toEqual({
      code: 'INV-001',
      name: 'Mikrofon Wireless',
      quantity: 2,
      unit: 'unit',
      condition: 'good',
      source: 'wakaf',
    });

    const original: InventoryItemDto = {
      id: 'inv-1',
      masjidId: 'm-1',
      code: 'INV-001',
      name: 'Mikrofon Wireless',
      category: 'Audio',
      quantity: 2,
      unit: 'unit',
      location: '',
      condition: 'good',
      acquiredYear: 2024,
      source: 'wakaf',
      notes: '',
      updatedAt: '2026-12-18T00:00:00.000Z',
    };

    // Unchanged form yields empty patch
    const unchanged = validateInventoryForm(inventoryFormFromItem(original));
    expect(unchanged.ok).toBe(true);
    if (!unchanged.ok) return;
    expect(buildUpdateInventoryPayload(original, unchanged.parsed)).toEqual({});

    // Clearing acquiredYear sends null, clearing optional category sends '', unchanged empty location/notes/logNote omitted
    const edited = validateInventoryForm({
      ...inventoryFormFromItem(original),
      category: ' ',
      quantity: '3',
      condition: 'needs_repair',
      acquiredYear: '',
      logNote: 'Cek rutin mic',
    });
    expect(edited.ok).toBe(true);
    if (!edited.ok) return;
    const patch = buildUpdateInventoryPayload(original, edited.parsed);
    expect(patch).toEqual({
      category: '',
      quantity: 3,
      condition: 'needs_repair',
      acquiredYear: null,
      logNote: 'Cek rutin mic',
    });
    expect(patch.location).toBeUndefined();
    expect(patch.notes).toBeUndefined();
  });

  test('mountPrintInventoryHandover renders safe A4 handover DOM with 10 columns, summary, 3 signatures, and zero innerHTML/inline style', () => {
    const doc = new FakePrintDocument();
    const items: InventoryItemDto[] = [
      {
        id: 'inv-1',
        masjidId: 'm-1',
        code: 'INV-001',
        name: '<script>alert(1)</script> Sound System',
        category: 'Elektronik',
        quantity: 2,
        unit: 'set',
        location: 'Ruang Utama',
        condition: 'good',
        acquiredYear: 2024,
        source: 'wakaf',
        notes: 'Lengkap mic 2',
        updatedAt: '2026-12-18T00:00:00.000Z',
      },
      {
        id: 'inv-2',
        masjidId: 'm-1',
        code: 'INV-002',
        name: 'Karpet Masjid',
        category: '',
        quantity: 0,
        unit: 'gulung',
        location: '',
        condition: 'disposed',
        acquiredYear: null,
        source: 'beli',
        notes: '',
        updatedAt: '2026-12-18T00:00:00.000Z',
      },
    ];
    const summary = summarizeInventory(items);

    mountPrintInventoryHandover(
      {
        masjidName: 'Masjid Al-Ikhlas',
        masjidCity: 'Bekasi',
        items,
        summary,
        issuedAt: '2026-12-18T05:00:00.000Z',
      },
      doc as unknown as Document,
    );

    const root = doc.getElementById(PRINT_ROOT_ID);
    expect(root).not.toBeNull();
    expect(doc.body.classList.contains(PRINT_BODY_CLASS)).toBe(true);
    expect(doc.created).not.toContain('script');

    const text = root?.textContent ?? '';
    expect(text).toContain('Daftar Serah Terima Inventaris Masjid');
    expect(text).toContain('Masjid Al-Ikhlas - Bekasi');
    expect(text).toContain('Total Jenis Aktif');
    expect(text).toContain('Total Unit Aktif');
    expect(text).toContain('Baik');
    expect(text).toContain('Perlu Perbaikan');
    expect(text).toContain('Rusak');
    expect(text).toContain('Dihapuskan');
    expect(text).toContain('<script>alert(1)</script> Sound System');
    expect(text).toContain('2 set');
    expect(text).toContain('Wakaf');
    expect(text).toContain('Yang Menyerahkan');
    expect(text).toContain('Yang Menerima');
    expect(text).toContain('Mengetahui (Ketua DKM)');
    expect(text).not.toContain('\u2014');

    const headerCells = root
      ?.descendants()
      .filter((el) => el.tagName === 'th' && el.parent?.parent?.tagName === 'thead')
      .map((el) => el.textContent);
    expect(headerCells).toEqual([
      'No',
      'Kode',
      'Nama Aset',
      'Kategori',
      'Jumlah & Satuan',
      'Lokasi',
      'Kondisi',
      'Sumber',
      'Tahun',
      'Catatan',
    ]);

    // Also handles empty list cleanly
    mountPrintInventoryHandover(
      {
        masjidName: 'Masjid Kosong',
        masjidCity: '',
        items: [],
        summary: summarizeInventory([]),
        issuedAt: '2026-12-18T05:00:00.000Z',
      },
      doc as unknown as Document,
    );
    const emptyText = doc.getElementById(PRINT_ROOT_ID)?.textContent ?? '';
    expect(emptyText).toContain('Belum ada data aset inventaris');
    expect(emptyText).toContain('Yang Menyerahkan');
  });

  test('resolveInventoryExportView and resolveInventoryExportSummary guard exports while fetching/error and pair filtered items with item-derived summary', () => {
    expect(SOURCE_OPTIONS.length).toBe(3);
    expect(isInventoryQueryFiltered({})).toBe(false);
    expect(isInventoryQueryFiltered({ q: 'mic' })).toBe(true);
    expect(isInventoryQueryFiltered({ condition: 'good' })).toBe(true);
    expect(isInventoryQueryFiltered({ source: 'wakaf' })).toBe(true);

    const filteredItems: InventoryItemDto[] = [
      {
        id: 'inv-1',
        masjidId: 'm-1',
        code: 'INV-001',
        name: 'Sound System',
        category: 'Elektronik',
        quantity: 2,
        unit: 'unit',
        location: 'Ruang Utama',
        condition: 'good',
        acquiredYear: 2024,
        source: 'wakaf',
        notes: '',
        updatedAt: '2026-12-18T00:00:00.000Z',
      },
    ];
    const filteredResponse: InventoryListResponseDto = {
      items: filteredItems,
      // Server summary represents the full unfiltered masjid inventory
      summary: {
        totalTypes: 5,
        activeTypes: 4,
        totalActiveUnits: 12,
        byCondition: { good: 3, needs_repair: 1, damaged: 0, disposed: 1 },
        bySource: { wakaf: 2, beli: 2, hibah: 1 },
      },
    };

    // Initial load: disabled
    expect(
      resolveInventoryExportView({
        masjidId: 'm-1',
        activeState: null,
        lastReady: null,
      }),
    ).toEqual({
      readyData: null,
      wasFiltered: false,
      isFetching: false,
      exportDisabled: true,
    });

    // Stale filtered data retained while refetching new filter: must stay disabled & preserve wasFiltered=true
    const fetchingStale = resolveInventoryExportView({
      masjidId: 'm-1',
      activeState: null,
      lastReady: { masjidId: 'm-1', data: filteredResponse, wasFiltered: true },
    });
    expect(fetchingStale.readyData).toBe(filteredResponse);
    expect(fetchingStale.wasFiltered).toBe(true);
    expect(fetchingStale.isFetching).toBe(true);
    expect(fetchingStale.exportDisabled).toBe(true);

    // Error state with stale data: export must stay disabled
    const erroredWithStale = resolveInventoryExportView({
      masjidId: 'm-1',
      activeState: { key: 'k', status: 'error', errorMessage: 'Gagal memuat' },
      lastReady: { masjidId: 'm-1', data: filteredResponse, wasFiltered: true },
    });
    expect(erroredWithStale.readyData).toBe(filteredResponse);
    expect(erroredWithStale.isFetching).toBe(false);
    expect(erroredWithStale.exportDisabled).toBe(true);

    // Cross-masjid lastReady is ignored
    expect(
      resolveInventoryExportView({
        masjidId: 'm-2',
        activeState: null,
        lastReady: { masjidId: 'm-1', data: filteredResponse, wasFiltered: true },
      }),
    ).toEqual({
      readyData: null,
      wasFiltered: false,
      isFetching: false,
      exportDisabled: true,
    });

    // Settled filtered state enables export and computes summary strictly from filtered items
    const readyFiltered = resolveInventoryExportView({
      masjidId: 'm-1',
      activeState: {
        key: 'k',
        status: 'ready',
        data: filteredResponse,
        wasFiltered: true,
      },
      lastReady: { masjidId: 'm-1', data: filteredResponse, wasFiltered: true },
    });
    expect(readyFiltered.exportDisabled).toBe(false);
    expect(resolveInventoryExportSummary(filteredResponse, readyFiltered.wasFiltered)).toEqual({
      totalTypes: 1,
      activeTypes: 1,
      totalActiveUnits: 2,
      byCondition: { good: 1, needs_repair: 0, damaged: 0, disposed: 0 },
      bySource: { wakaf: 1, beli: 0, hibah: 0 },
    });

    // Unfiltered state trusts server summary directly
    expect(resolveInventoryExportSummary(filteredResponse, false)).toBe(filteredResponse.summary);
  });
});
