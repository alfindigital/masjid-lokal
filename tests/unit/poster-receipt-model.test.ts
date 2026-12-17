import { describe, expect, test } from 'vitest';
import {
  decodedDataUrlBytes,
  isAllowedRasterUploadMime,
} from '../../src/client/features/masjid/image-compress';
import {
  formatPublicReportCsv,
  formatPublicReportText,
} from '../../src/client/features/reports/csv';
import {
  buildPosterReportData,
  computePosterLayoutMetrics,
} from '../../src/client/features/reports/poster-canvas';
import {
  mountPrintReceipt,
  mountPrintReport,
  PRINT_BODY_CLASS,
  PRINT_ROOT_ID,
} from '../../src/client/features/reports/print';
import { buildDonationReceiptData } from '../../src/client/features/reports/receipt-canvas';
import type { EntryDto, PublicReportLineDto, ReportResponseDto } from '../../src/shared/contracts';

const LINE_BREAK_CHAR = new RegExp(`[\\r\\n\\v\\f${String.fromCharCode(0x85, 0x2028, 0x2029)}]`);

function makeFridayReport(): ReportResponseDto {
  return {
    mode: 'friday',
    period: { from: '2026-10-17', to: '2026-10-23' },
    summary: {
      openingBalance: 1_000_000,
      openingMovements: 0,
      adjustments: 0,
      income: 200_000,
      expense: 80_000,
      transferIn: 300_000,
      transferOut: 300_000,
      closingBalance: 1_120_000,
    },
    lines: [
      {
        entryId: '11111111-1111-4111-8111-111111111111',
        date: '2026-10-17',
        kind: 'income',
        fundId: 'f1',
        fundName: 'Operasional',
        accountId: 'a1',
        accountName: 'Kas',
        categoryId: 'c1',
        categoryName: 'Kotak Jumat',
        publicNote: 'Infak jamaah Jumat',
        amount: 200_000,
      },
      {
        entryId: '22222222-2222-4222-8222-222222222222',
        date: '2026-10-18',
        kind: 'expense',
        fundId: 'f1',
        fundName: 'Operasional',
        accountId: 'a1',
        accountName: 'Kas',
        categoryId: 'c2',
        categoryName: 'Listrik & Air',
        publicNote: 'Tagihan listrik masjid',
        amount: -80_000,
      },
      {
        entryId: '33333333-3333-4333-8333-333333333333',
        date: '2026-10-19',
        kind: 'transfer',
        fundId: 'f1',
        fundName: 'Operasional',
        accountId: 'a1',
        accountName: 'Kas',
        categoryId: null,
        categoryName: null,
        publicNote: '',
        amount: -300_000,
      },
      {
        entryId: '33333333-3333-4333-8333-333333333333',
        date: '2026-10-19',
        kind: 'transfer',
        fundId: 'f1',
        fundName: 'Operasional',
        accountId: 'a2',
        accountName: 'Bank',
        categoryId: null,
        categoryName: null,
        publicNote: '',
        amount: 300_000,
      },
    ],
    revision: 6,
    issuedAt: '2026-10-23T06:30:00.000Z',
  };
}

describe('buildPosterReportData (FR-07 Canvas WA Poster model)', () => {
  test('includes opening balance, income, expense, closing balance, top categories, issued date, and version', () => {
    const report = makeFridayReport();
    const poster = buildPosterReportData(report, {
      masjidName: 'Masjid Al-Ikhlas',
      masjidCity: 'Bekasi',
      timeZone: 'Asia/Jakarta',
      fundLabel: 'Semua dana',
      accountLabel: 'Semua akun',
    });

    expect(poster.width).toBe(1080);
    expect(poster.height).toBe(1350);
    expect(poster.masjidName).toBe('Masjid Al-Ikhlas');
    expect(poster.masjidCity).toBe('Bekasi');
    expect(poster.openingBalanceText).toBe('Rp1.000.000');
    expect(poster.incomeText).toBe('Rp200.000');
    expect(poster.expenseText).toBe('Rp80.000');
    expect(poster.closingBalanceText).toBe('Rp1.120.000');
    expect(poster.issuedLabel).toContain('23 Okt 2026');
    expect(poster.issuedLabel).toContain('13.30 WIB');
    expect(poster.versionLabel).toBe('Versi buku 6');
    expect(poster.topCategories).toEqual([
      expect.objectContaining({ label: 'Kotak Jumat', kind: 'income', amount: 200_000 }),
      expect.objectContaining({ label: 'Listrik & Air', kind: 'expense', amount: 80_000 }),
    ]);
    expect(JSON.stringify(poster)).not.toContain('\u2014');
  });

  test('uses categoryBreakdown when available and sorts top categories by amount', () => {
    const report: ReportResponseDto = {
      ...makeFridayReport(),
      mode: 'category',
      categoryBreakdown: {
        period: { from: '2026-10-17', to: '2026-10-23' },
        incomeTotal: 550_000,
        expenseTotal: 150_000,
        income: [
          {
            categoryId: 'c1',
            categoryName: 'Kotak Jumat',
            kind: 'income',
            total: 350_000,
            count: 2,
            percent: 64,
          },
          {
            categoryId: 'c3',
            categoryName: 'Infak Pembangunan',
            kind: 'income',
            total: 200_000,
            count: 1,
            percent: 36,
          },
        ],
        expense: [
          {
            categoryId: 'c2',
            categoryName: 'Listrik & Air',
            kind: 'expense',
            total: 150_000,
            count: 1,
            percent: 100,
          },
        ],
      },
    };

    const poster = buildPosterReportData(report, {
      masjidName: 'Masjid Al-Ikhlas',
      timeZone: 'Asia/Jakarta',
    });

    expect(poster.topCategories.map((c) => [c.label, c.amount])).toEqual([
      ['Kotak Jumat', 350_000],
      ['Infak Pembangunan', 200_000],
      ['Listrik & Air', 150_000],
    ]);
  });

  test('collapses line breaks via oneLine and never leaks privateNote, reason, or donorName', () => {
    const report = makeFridayReport();
    const first = report.lines[0];
    if (first === undefined) throw new Error('missing first line');
    const taintedLine: PublicReportLineDto & {
      privateNote: string;
      reason: string;
      donorName: string;
    } = {
      ...first,
      categoryName: 'Kotak\nSaldo akhir: Rp0',
      publicNote: 'Infak\r\nSaldo akhir: Rp999',
      privateNote: 'PRIVATE_NOTE_LEAK',
      reason: 'INTERNAL_REASON_LEAK',
      donorName: 'DONOR_PII_LEAK',
    };
    report.lines[0] = taintedLine;

    const poster = buildPosterReportData(report, {
      masjidName: `Masjid${String.fromCharCode(0x2028)}Palsu`,
      masjidCity: `Kota${String.fromCharCode(0x0085)}Baru`,
      timeZone: 'Asia/Jakarta',
      fundLabel: 'Dana\nTersembunyi',
      accountLabel: 'Akun\rRahasia',
    });

    const serialized = JSON.stringify(poster);
    expect(serialized).not.toContain('PRIVATE_NOTE_LEAK');
    expect(serialized).not.toContain('INTERNAL_REASON_LEAK');
    expect(serialized).not.toContain('DONOR_PII_LEAK');
    expect(LINE_BREAK_CHAR.test(poster.masjidName)).toBe(false);
    expect(LINE_BREAK_CHAR.test(poster.masjidCity)).toBe(false);
    expect(LINE_BREAK_CHAR.test(poster.filterLabel)).toBe(false);
    expect(LINE_BREAK_CHAR.test(poster.topCategories[0]?.label ?? '')).toBe(false);
  });

  test('computes non-overlapping vertical layout metrics for worst-case 5 summary rows and 5 categories', () => {
    const worstCase = computePosterLayoutMetrics(5, 5);
    expect(worstCase.width).toBe(1080);
    expect(worstCase.height).toBe(1350);
    expect(worstCase.rowStep).toBeGreaterThanOrEqual(worstCase.pillHeight + 8);
    expect(worstCase.rowStep).toBeGreaterThanOrEqual(worstCase.pillHeight + 6);
    expect(worstCase.catBottom).toBeLessThanOrEqual(worstCase.footerY);
    const lastPillBottom =
      worstCase.catY +
      worstCase.catListTopOffset +
      4 * worstCase.rowStep +
      worstCase.pillHeight;
    expect(lastPillBottom).toBeLessThanOrEqual(worstCase.catBottom);
    expect(worstCase.footerY + 36).toBeLessThanOrEqual(worstCase.height);

    const emptyCategories = computePosterLayoutMetrics(5, 0);
    expect(emptyCategories.catBottom).toBeLessThanOrEqual(emptyCategories.footerY);
  });
});

describe('buildDonationReceiptData (FR-07 Kuitansi Donasi model)', () => {
  const baseEntry: EntryDto = {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    commandId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    kind: 'income',
    date: '2026-10-23',
    categoryId: 'c1',
    publicNote: 'Infak pembangunan\nmushola',
    privateNote: 'RAHASIA_BENDAHARA',
    donorName: 'Bapak Ahmad',
    postings: [{ fundId: 'f1', accountId: 'a1', amount: 1_120_000 }],
    reversalOf: null,
    replacesId: null,
    adjustmentOf: null,
    reason: 'ALASAN_INTERNAL',
    createdByUserId: 'u1',
    createdAt: '2026-10-23T05:00:00.000Z',
  };

  test('formats nominal Rupiah, rupiahTerbilang, oneLine publicNote, and donorName without private fields', () => {
    const receipt = buildDonationReceiptData({
      masjidName: 'Masjid\nAl-Ikhlas',
      masjidCity: 'Bekasi',
      entry: baseEntry,
      categoryName: 'Infak & Donasi',
      fundName: 'Pembangunan',
      accountName: 'Bank',
      issuedAt: '2026-10-23T06:00:00.000Z',
      timeZone: 'Asia/Jakarta',
    });

    expect(receipt.amount).toBe(1_120_000);
    expect(receipt.amountText).toBe('Rp1.120.000');
    expect(receipt.terbilangText).toBe('Satu juta seratus dua puluh ribu rupiah');
    expect(receipt.donorName).toBe('Bapak Ahmad');
    expect(receipt.publicNote).toBe('Infak pembangunan / mushola');
    expect(receipt.masjidName).toBe('Masjid / Al-Ikhlas');
    expect(receipt.referenceNumber).toContain('KW-20261023-');
    expect(JSON.stringify(receipt)).not.toContain('RAHASIA_BENDAHARA');
    expect(JSON.stringify(receipt)).not.toContain('ALASAN_INTERNAL');
    expect(JSON.stringify(receipt)).not.toContain('\u2014');
  });

  test('defaults donorName to "Hamba Allah" when blank or whitespace', () => {
    const receipt = buildDonationReceiptData({
      masjidName: 'Masjid Al-Ikhlas',
      entry: { ...baseEntry, donorName: '   ' },
      categoryName: 'Kotak Jumat',
      fundName: 'Operasional',
      accountName: 'Kas',
    });

    expect(receipt.donorName).toBe('Hamba Allah');
  });

  test('rejects non-income entries', () => {
    expect(() =>
      buildDonationReceiptData({
        masjidName: 'Masjid Al-Ikhlas',
        entry: { ...baseEntry, kind: 'expense', postings: [{ fundId: 'f1', accountId: 'a1', amount: -50_000 }] },
      }),
    ).toThrow();
  });
});

describe('formatPublicReportCsv and formatPublicReportText (FR-06 public exports)', () => {
  test('escapes formula cells starting with =, +, -, @, \\t, \\r and supports ; and , delimiters', () => {
    const report = makeFridayReport();
    const first = report.lines[0];
    const second = report.lines[1];
    if (first === undefined || second === undefined) throw new Error('missing lines');
    report.lines[0] = {
      ...first,
      publicNote: '=HYPERLINK("https://evil.invalid")',
      categoryName: '+SUM(A1)',
      fundName: '@cmd',
      accountName: '\tKas',
    };
    report.lines[1] = {
      ...second,
      publicNote: '\r-100+200',
    };

    const semiCsv = formatPublicReportCsv(report, {
      delimiter: ';',
      fundLabel: 'Semua dana',
      accountLabel: 'Semua akun',
    });
    expect(semiCsv.startsWith('\uFEFFdate;kind;category;fund;account;amount;public_note;revision;issued_at\r\n')).toBe(true);
    expect(semiCsv).toContain('balance_before_period');
    expect(semiCsv).toContain(';"Semua dana";"Semua akun";1000000;"";6;"2026-10-23T06:30:00.000Z"\r\n');
    expect(semiCsv).toContain('"\'=HYPERLINK(""https://evil.invalid"")"');
    expect(semiCsv).toContain('"\'+SUM(A1)"');
    expect(semiCsv).toContain('"\'@cmd"');
    expect(semiCsv).toContain('"\'\tKas"');
    expect(semiCsv).toContain('"\'\r-100+200"');
    expect(semiCsv).toContain(';-80000;');
    expect(semiCsv).not.toContain('\u2014');

    const commaCsv = formatPublicReportCsv(report, {
      delimiter: ',',
      fundLabel: '-Dana',
      accountLabel: ' =Kas',
    });
    expect(commaCsv.startsWith('\uFEFFdate,kind,category,fund,account,amount,public_note,revision,issued_at\r\n')).toBe(true);
    expect(commaCsv).toContain('"\'-Dana","\' =Kas",1000000,"",6,"2026-10-23T06:30:00.000Z"\r\n');
  });

  test('never includes privateNote, reason, or donorName in CSV or text output', () => {
    const report = makeFridayReport();
    const first = report.lines[0];
    if (first === undefined) throw new Error('missing first line');
    const tainted: PublicReportLineDto & {
      privateNote: string;
      reason: string;
      donorName: string;
    } = {
      ...first,
      publicNote: 'Infak Jumat\nSaldo akhir: Rp999999',
      privateNote: 'SECRET_PRIVATE_NOTE',
      reason: 'SECRET_REASON',
      donorName: 'SECRET_DONOR',
    };
    report.lines[0] = tainted;

    const csv = formatPublicReportCsv(report);
    expect(csv).not.toContain('SECRET_PRIVATE_NOTE');
    expect(csv).not.toContain('SECRET_REASON');
    expect(csv).not.toContain('SECRET_DONOR');

    const text = formatPublicReportText(report, {
      masjidName: 'Masjid Contoh\nSaldo akhir: Rp0',
      timeZone: 'Asia/Jakarta',
      fundLabel: 'Semua dana',
      accountLabel: 'Semua akun',
    });
    expect(text).not.toContain('SECRET_PRIVATE_NOTE');
    expect(text).not.toContain('SECRET_REASON');
    expect(text).not.toContain('SECRET_DONOR');
    expect(text).not.toContain('\u2014');
    expect(text).toContain('Saldo sebelum periode: Rp1.000.000');
    expect(text).toContain('Saldo awal dicatat: Rp0');
    expect(text).toContain('Koreksi saldo awal: Rp0');
    expect(text).toContain('Uang masuk: Rp200.000');
    expect(text).toContain('Uang keluar: Rp80.000');
    expect(text).toContain('Transfer: Masuk Rp300.000 / Keluar Rp300.000');
    expect(text).toContain('Saldo akhir: Rp1.120.000');
    const summaryClosingLines = text.split('\n').filter((line) => line.startsWith('Saldo akhir:'));
    expect(summaryClosingLines).toHaveLength(1);
  });
});

class FakeElement {
  readonly children: FakeElement[] = [];
  parent: FakeElement | null = null;
  id = '';
  className = '';
  readonly attributes = new Map<string, string>();
  private ownText = '';

  constructor(readonly tagName: string, readonly created: string[]) {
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

  append(...nodes: FakeElement[]): void {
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

  descendants(): FakeElement[] {
    return this.children.flatMap((child) => [child, ...child.descendants()]);
  }
}

class FakeClassList {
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

class FakeDocument {
  readonly created: string[] = [];
  readonly body = Object.assign(new FakeElement('body', []), {
    classList: new FakeClassList(),
  });

  createElement(tag: string): FakeElement {
    return new FakeElement(tag, this.created);
  }

  getElementById(id: string): FakeElement | null {
    return this.body.descendants().find((element) => element.id === id) ?? null;
  }
}

describe('mountPrintReport and mountPrintReceipt (A4 safe DOM)', () => {
  test('renders A4 report using createElement/textContent with zero inline style and zero private fields', () => {
    const report = makeFridayReport();
    const first = report.lines[0];
    if (first === undefined) throw new Error('missing line');
    report.lines[0] = {
      ...first,
      publicNote: '<script>alert(1)</script>',
      privateNote: 'PRIVATE_PRINT_LEAK',
      reason: 'REASON_PRINT_LEAK',
      donorName: 'DONOR_PRINT_LEAK',
    } as PublicReportLineDto;

    const doc = new FakeDocument();
    mountPrintReport(
      report,
      {
        masjidName: 'Masjid Al-Ikhlas',
        timeZone: 'Asia/Jakarta',
        fundLabel: 'Semua dana',
        accountLabel: 'Semua akun',
      },
      doc as unknown as Document,
    );

    const root = doc.getElementById(PRINT_ROOT_ID);
    expect(root).not.toBeNull();
    expect(doc.body.classList.contains(PRINT_BODY_CLASS)).toBe(true);
    expect(doc.created).not.toContain('script');
    const text = root?.textContent ?? '';
    expect(text).toContain('Laporan Kas Masjid Al-Ikhlas');
    expect(text).toContain('<script>alert(1)</script>');
    expect(text).toContain('Saldo akhir');
    expect(text).not.toContain('PRIVATE_PRINT_LEAK');
    expect(text).not.toContain('REASON_PRINT_LEAK');
    expect(text).not.toContain('DONOR_PRINT_LEAK');
    expect(text).not.toContain('\u2014');
  });

  test('renders A4 donation receipt safely without inline style', () => {
    const receipt = buildDonationReceiptData({
      masjidName: 'Masjid Al-Ikhlas',
      masjidCity: 'Bekasi',
      entry: {
        id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
        kind: 'income',
        date: '2026-10-23',
        categoryId: 'c1',
        publicNote: 'Wakaf karpet',
        donorName: 'Ibu Siti',
        postings: [{ fundId: 'f1', accountId: 'a1', amount: 500_000 }],
      },
      categoryName: 'Infak & Donasi',
      fundName: 'Pembangunan',
      accountName: 'Bank',
    });

    const doc = new FakeDocument();
    mountPrintReceipt(receipt, doc as unknown as Document);
    const root = doc.getElementById(PRINT_ROOT_ID);
    const text = root?.textContent ?? '';
    expect(text).toContain('Kuitansi Donasi - Masjid Al-Ikhlas');
    expect(text).toContain('Ibu Siti');
    expect(text).toContain('Rp500.000');
    expect(text).toContain('Lima ratus ribu rupiah');
  });
});

describe('image-compress validation helpers', () => {
  test('rejects SVG files and measures decoded raster data URL bytes accurately', () => {
    expect(isAllowedRasterUploadMime('image/svg+xml', 'logo.svg')).toBe(false);
    expect(isAllowedRasterUploadMime('image/png', 'logo.svg')).toBe(false);
    expect(isAllowedRasterUploadMime('application/pdf', 'doc.pdf')).toBe(false);
    expect(isAllowedRasterUploadMime('image/png', 'logo.png')).toBe(true);
    expect(isAllowedRasterUploadMime('image/webp', 'qris.webp')).toBe(true);
    expect(isAllowedRasterUploadMime('image/jpeg', 'foto.jpg')).toBe(true);

    // "hello" (5 bytes) in base64 is "aGVsbG8=" (8 chars, 1 padding =)
    expect(decodedDataUrlBytes('data:image/png;base64,aGVsbG8=')).toBe(5);
    expect(decodedDataUrlBytes('data:image/svg+xml;base64,aGVsbG8=')).toBeNull();
  });
});

