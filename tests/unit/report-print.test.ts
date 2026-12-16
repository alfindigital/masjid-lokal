import { describe, expect, test } from 'vitest';
import type { Dataset, Period } from '../../src/domain/model';
import { mountPrintReport, PRINT_BODY_CLASS, PRINT_ROOT_ID, unmountPrintReport } from '../../src/features/reports/print';
import { GOLDEN, adjustedOpeningBook, goldenBook } from '../fixtures/book';

// FR-06 / DESIGN_SPEC §5 print: the print DOM is built with createElement and
// textContent only (SECURITY: no raw HTML from user data). This fake document
// implements just that surface; any HTML-parsing API throws, so a renderer
// that used innerHTML/insertAdjacentHTML would fail here.

class FakeElement {
  readonly children: FakeElement[] = [];
  parent: FakeElement | null = null;
  id = '';
  className = '';
  readonly attributes = new Map<string, string>();
  private ownText = '';

  constructor(readonly tagName: string, created: string[]) {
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

  insertAdjacentHTML(): void {
    throw new Error('insertAdjacentHTML must not be used');
  }

  setAttribute(name: string, value: string): void {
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

class FakeDocument {
  readonly created: string[] = [];
  readonly body = Object.assign(new FakeElement('body', []), { classList: new FakeClassList() });

  createElement(tag: string): FakeElement {
    return new FakeElement(tag, this.created);
  }

  getElementById(id: string): FakeElement | null {
    return this.body.descendants().find((element) => element.id === id) ?? null;
  }

  createRange(): never {
    throw new Error('createRange/createContextualFragment must not be used');
  }
}

class FakeClassList {
  readonly names = new Set<string>();
  add(name: string): void { this.names.add(name); }
  remove(name: string): void { this.names.delete(name); }
  contains(name: string): boolean { return this.names.has(name); }
}

const OCTOBER: Period = { from: '2026-10-01', to: '2026-10-23' };

function mount(data: Dataset, period: Period = OCTOBER, issuedAt = '2026-10-24T03:15:00.000Z') {
  const doc = new FakeDocument();
  const result = mountPrintReport(data, period, { issuedAt }, doc as unknown as Document);
  return { doc, result, root: doc.getElementById(PRINT_ROOT_ID) };
}

describe('mountPrintReport (FR-06 print A4)', () => {
  test('mounts one report container with title, period, summary, lines and version', () => {
    const data = structuredClone(goldenBook()); // mutable copy: domain datasets are frozen (F2)
    const { doc, result, root } = mount(data);
    expect(result).toEqual({ ok: true, value: undefined });
    expect(root).not.toBeNull();
    expect(doc.body.children.filter((child) => child.id === PRINT_ROOT_ID)).toHaveLength(1);
    expect(doc.body.classList.contains(PRINT_BODY_CLASS)).toBe(true);
    const content = root?.textContent ?? '';
    expect(content).toContain('Laporan Kas Masjid Contoh');
    expect(content).toContain('1 Okt 2026 s.d. 23 Okt 2026');
    expect(content).toContain('Saldo sebelum periode');
    expect(content).toContain('Saldo awal yang dicatat');
    expect(content).toContain('Koreksi saldo awal');
    expect(content).toContain('Saldo akhirRp1.120.000');
    expect(content).toContain(`Versi buku ${String(data.revision)}`);
    expect(content).toContain('Diterbitkan 24 Okt 2026 10.15 WIB');
  });

  test('the line table has a header row group so browsers repeat it on every page', () => {
    const { root } = mount(goldenBook());
    const tags = root?.descendants().map((element) => element.tagName) ?? [];
    expect(tags).toContain('thead');
    const header = root?.descendants().find((element) => element.tagName === 'thead');
    expect(header?.textContent).toBe('TanggalJenisKategoriDana / AkunKeteranganMasukKeluar');
  });

  test('user text containing markup is rendered as text, never as elements', () => {
    const data = structuredClone(goldenBook()); // mutable copy: domain datasets are frozen (F2)
    const income = data.entries.find((entry) => entry.id === GOLDEN.income);
    if (income === undefined) throw new Error('missing income');
    income.publicNote = '<img src=x onerror="alert(1)">';
    data.book.name = '<script>alert(1)</script>';
    const { doc, root } = mount(data);
    expect(root?.textContent).toContain('<img src=x onerror="alert(1)">');
    expect(root?.textContent).toContain('<script>alert(1)</script>');
    expect(doc.created).not.toContain('img');
    expect(doc.created).not.toContain('script');
  });

  test('private notes and internal reasons are not printed', () => {
    const data = structuredClone(goldenBook()); // mutable copy: domain datasets are frozen (F2)
    for (const entry of data.entries) entry.privateNote = 'PRIVATE-NOTE';
    const golden = mount(data).root?.textContent ?? '';
    expect(golden).not.toContain('PRIVATE-NOTE');
    expect(golden).not.toContain('setor kas ke bank');
    expect(golden).not.toContain('salah ketik nominal');
    expect(mount(adjustedOpeningBook()).root?.textContent).not.toContain('Koreksi pencatatan awal');
  });

  test('mounting again replaces the previous report', () => {
    const doc = new FakeDocument();
    mountPrintReport(goldenBook(), OCTOBER, {}, doc as unknown as Document);
    mountPrintReport(goldenBook(), { from: '2026-10-17', to: '2026-10-23' }, {}, doc as unknown as Document);
    const roots = doc.body.children.filter((child) => child.id === PRINT_ROOT_ID);
    expect(roots).toHaveLength(1);
    expect(roots[0]?.textContent).toContain('17 Okt 2026 s.d. 23 Okt 2026');
  });

  test('an invalid period fails and leaves no stale report to print', () => {
    const doc = new FakeDocument();
    mountPrintReport(goldenBook(), OCTOBER, {}, doc as unknown as Document);
    const result = mountPrintReport(goldenBook(), { from: '2026-10-23', to: '2026-10-01' }, {}, doc as unknown as Document);
    expect(result).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    expect(doc.getElementById(PRINT_ROOT_ID)).toBeNull();
    expect(doc.body.classList.contains(PRINT_BODY_CLASS)).toBe(false);
  });

  test('unmountPrintReport removes the report and the print class', () => {
    const doc = new FakeDocument();
    mountPrintReport(goldenBook(), OCTOBER, {}, doc as unknown as Document);
    unmountPrintReport(doc as unknown as Document);
    expect(doc.getElementById(PRINT_ROOT_ID)).toBeNull();
    expect(doc.body.classList.contains(PRINT_BODY_CLASS)).toBe(false);
  });
});
