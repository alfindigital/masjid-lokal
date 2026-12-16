import { describe, expect, test } from 'vitest';
import { proposeFridayPeriod } from '../../src/features/reports/period';
import type { Dataset } from '../../src/domain/model';
import {
  buildReport, csvFileName, isProposal, proposalLabel, reportPageState, selectionPeriod, syncReportPageState,
} from '../../src/features/reports/report-view';
import { BANK_ID, BUILDING_ID, CASH_ID, OPERATIONAL_ID, goldenBook, testUuid, unwrap } from '../fixtures/book';

// Report page view helpers (FLOW-02: the range is visible, editable and labelled).

const weekly = proposeFridayPeriod('2026-10-23', '2026-10-01');
const sinceStart = proposeFridayPeriod('2026-10-22', '2026-10-19');

describe('selectionPeriod', () => {
  test('empty fund/account selectors mean all, so no filter key is set', () => {
    expect(selectionPeriod({ from: '2026-10-17', to: '2026-10-23', fundId: '', accountId: '' })).toEqual({ from: '2026-10-17', to: '2026-10-23' });
  });

  test('chosen fund and account become filters', () => {
    expect(selectionPeriod({ from: '2026-10-17', to: '2026-10-23', fundId: OPERATIONAL_ID, accountId: BANK_ID }))
      .toEqual({ from: '2026-10-17', to: '2026-10-23', fundId: OPERATIONAL_ID, accountId: BANK_ID });
  });
});

describe('proposalLabel', () => {
  test('a regular week is labelled as the Friday proposal', () => {
    expect(proposalLabel({ ...weekly.period, fundId: '', accountId: '' }, weekly)).toBe('Usulan Laporan Jumat: Sabtu sampai Jumat.');
  });

  test('a since-start range gets the special label', () => {
    expect(proposalLabel({ ...sinceStart.period, fundId: '', accountId: '' }, sinceStart)).toContain('Periode khusus: sejak tanggal mulai buku');
  });

  test('an edited range is labelled as the operator’s own choice', () => {
    const selection = { from: '2026-10-01', to: '2026-10-23', fundId: '', accountId: '' };
    expect(isProposal(selection, weekly)).toBe(false);
    expect(proposalLabel(selection, weekly)).toBe('Rentang pilihan sendiri.');
  });

  test('a fund filter alone keeps the proposal label', () => {
    expect(isProposal({ ...weekly.period, fundId: OPERATIONAL_ID, accountId: '' }, weekly)).toBe(true);
  });
});

describe('buildReport cache and file name', () => {
  test('the same dataset and period reuse one model (NFR-02)', () => {
    const data = goldenBook();
    expect(buildReport(data, weekly.period)).toBe(buildReport(data, { ...weekly.period }));
    expect(buildReport(data, weekly.period)).not.toBe(buildReport(data, { ...weekly.period, accountId: BANK_ID }));
  });

  test('the CSV file name carries the period and the book version', () => {
    const data = goldenBook();
    expect(csvFileName(unwrap(buildReport(data, weekly.period)))).toBe(`laporan-kas-2026-10-17-sd-2026-10-23-dana-semua-akun-semua-versi-${String(data.revision)}.csv`);
  });

  test('a filtered CSV file name carries the filter (T05 fix 1)', () => {
    const data = goldenBook();
    const name = (fundId?: string, accountId?: string) => csvFileName(unwrap(buildReport(data, {
      ...weekly.period, ...(fundId === undefined ? {} : { fundId }), ...(accountId === undefined ? {} : { accountId }),
    })));
    expect(name(BUILDING_ID, CASH_ID)).toBe(`laporan-kas-2026-10-17-sd-2026-10-23-dana-pembangunan-akun-kas-versi-${String(data.revision)}.csv`);
    expect(new Set([name(), name(OPERATIONAL_ID), name(BUILDING_ID), name(undefined, BANK_ID), name(undefined, CASH_ID)]).size).toBe(5);
  });

  test('a master name without letters or digits still gives a distinct, safe slug', () => {
    const data = structuredClone(goldenBook()); // mutable copy: domain datasets are frozen (F2)
    const fund = data.funds.find((item) => item.id === BUILDING_ID);
    if (fund === undefined) throw new Error('missing fund');
    fund.name = '../ :*?';
    const file = csvFileName(unwrap(buildReport(data, { ...weekly.period, fundId: BUILDING_ID })));
    expect(file).toMatch(/^[a-z0-9.-]+$/);
    expect(file).not.toContain('..');
    expect(file).toContain('dana-');
    expect(file).not.toContain('dana-semua');
  });
});

/** Another book: different id, start date and masters (what a T06 restore can bring). */
function otherBook(): Dataset {
  const data = structuredClone(goldenBook());
  data.book = { ...data.book, id: testUuid(0x9001), startDate: '2026-10-19', name: 'Musala Lain' };
  data.funds = [{ id: testUuid(0x9002), name: 'Umum', archived: false }];
  data.accounts = [{ id: testUuid(0x9003), name: 'Kas Musala', archived: false }];
  return data;
}

describe('report page state across datasets (T05 fix 6)', () => {
  test('the initial state is the Friday proposal with no filter', () => {
    const state = reportPageState(goldenBook(), '2026-10-23');
    expect(state.proposal).toEqual(weekly);
    expect(state.selection).toEqual({ ...weekly.period, fundId: '', accountId: '' });
  });

  test('switching to another book resets the proposal and the filters', () => {
    const previous = { ...reportPageState(goldenBook(), '2026-10-23') };
    const chosen = { ...previous, selection: { from: '2026-10-01', to: '2026-10-23', fundId: BUILDING_ID, accountId: BANK_ID } };
    const next = syncReportPageState(chosen, otherBook(), () => '2026-10-22');
    expect(next.proposal).toEqual(sinceStart);
    expect(next.selection).toEqual({ ...sinceStart.period, fundId: '', accountId: '' });
  });

  test('a new revision of the same book keeps the operator’s selection', () => {
    const data = goldenBook();
    const state = { ...reportPageState(data, '2026-10-23'), selection: { from: '2026-10-01', to: '2026-10-23', fundId: BUILDING_ID, accountId: '' } };
    const newer = { ...structuredClone(data), revision: data.revision + 1 };
    expect(syncReportPageState(state, newer, () => { throw new Error('clock must not be read'); })).toBe(state);
  });

  test('a fund or account id missing from the dataset is reset to all', () => {
    const data = goldenBook();
    const state = { ...reportPageState(data, '2026-10-23'), selection: { from: '2026-10-01', to: '2026-10-23', fundId: testUuid(0xfff), accountId: testUuid(0xffe) } };
    const next = syncReportPageState(state, data, () => '2026-10-23');
    expect(next.selection).toEqual({ from: '2026-10-01', to: '2026-10-23', fundId: '', accountId: '' });
    expect(unwrap(buildReport(data, selectionPeriod(next.selection))).fundLabel).toBe('Semua dana');
  });
});
