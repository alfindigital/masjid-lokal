import { writeFile } from 'node:fs/promises';
import { cpus, release, totalmem, type } from 'node:os';
import { resolve } from 'node:path';
import type { Page } from '@playwright/test';
import type { Dataset } from '../../src/domain/model';
import { encodeBackup } from '../../src/features/backup/codec';
import { unwrap } from '../fixtures/book';
import { belowQuota, makeMaximumBook } from '../fixtures/maximum-book';
import { expect, test, totalBalance } from '../e2e/support/app';

// T10 NFR-02 real-browser measurement on Windows Chrome (system channel, headless) against
// the production PWA build (vite preview of dist). Not part of `npm run test:e2e`; run
// `npm run measure:browser` after `npm run build`. Writes docs/release/browser-measurements.json.
// Save timings are taken inside the page: from the click on "Simpan catatan" until the
// header total shows the new balance and the next animation frame ran (save + summary
// render). Restore/report timings are taken from Node with locator waits (Playwright
// overhead included). Headless Chrome on this desktop only; not Android, not a low-end PC.

const RUNS = 30;
/** 1 Oct 2027 10:00 WIB: the last fixture day (30 Sep 2027) is not a future date. */
const NOW = new Date('2027-10-01T03:00:00.000Z');

function stats(samples: number[]) {
  const sorted = [...samples].sort((a, b) => a - b);
  const at = (p: number) => sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] ?? NaN;
  const round = (n: number) => Math.round(n * 10) / 10;
  return { runs: samples.length, minMs: round(sorted[0] ?? NaN), medianMs: round(at(50)), p95Ms: round(at(95)), maxMs: round(sorted.at(-1) ?? NaN), samplesMs: samples.map(round) };
}

function rupiah(value: number): string {
  const digits = String(Math.abs(value)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${value < 0 ? '-' : ''}Rp${digits}`;
}

async function writeBackup(path: string, data: Dataset): Promise<void> {
  await writeFile(path, unwrap(encodeBackup(data, '0.0.0', '2027-10-01T00:00:00.000Z')));
}

/** Restores `path` from the empty-store screen; returns preview and commit durations (Node-side). */
async function restore(page: Page, path: string): Promise<{ previewMs: number; commitMs: number }> {
  const started = Date.now();
  await page.getByLabel('Pilih file cadangan (JSON)').setInputFiles(path);
  await page.getByRole('group', { name: 'Pratinjau pemulihan' }).waitFor({ state: 'visible', timeout: 60_000 });
  const previewMs = Date.now() - started;
  await page.getByRole('group', { name: 'Pratinjau pemulihan' }).getByRole('button', { name: /^(Ganti buku|Buka buku dari file)$/ }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Ketik nama buku untuk konfirmasi').fill('Masjid Contoh');
  const confirming = Date.now();
  await dialog.getByRole('button', { name: 'Ya, pulihkan' }).click();
  await page.getByRole('status').filter({ hasText: 'dipulihkan dari cadangan' }).waitFor({ state: 'visible', timeout: 60_000 });
  return { previewMs, commitMs: Date.now() - confirming };
}

/** Clicks "Simpan catatan" inside the page and resolves when the header total shows `expected`. */
function timedSave(page: Page, expected: string): Promise<number> {
  return page.evaluate((target) => new Promise<number>((done, failed) => {
    const button = Array.from(document.querySelectorAll('button')).find((item) => item.textContent.trim() === 'Simpan catatan');
    if (button === undefined) {
      failed(new Error('no save button'));
      return;
    }
    const shown = () => document.querySelector('[data-testid="total-balance"]')?.textContent === target;
    const start = performance.now();
    const observer = new MutationObserver(() => {
      if (!shown()) return;
      observer.disconnect();
      requestAnimationFrame(() => { done(performance.now() - start); });
    });
    observer.observe(document.body, { subtree: true, childList: true, characterData: true });
    button.click();
  }), expected);
}

/** Navigates to the summary if needed, clicks "Uang masuk" in the page and resolves when the date field exists (in-page timing). */
async function timedOpenIncomeForm(page: Page): Promise<number> {
  return page.evaluate(() => new Promise<number>((done, failed) => {
    const find = (text: string) => Array.from(document.querySelectorAll('a, button')).find((item) => item.textContent.trim() === text) as HTMLElement | undefined;
    const start = performance.now();
    const ready = () => document.querySelector('form.form input[type="date"]') !== null;
    const observer = new MutationObserver(() => {
      const quick = find('Uang masuk');
      if (quick !== undefined && !clicked) {
        clicked = true;
        quick.click();
        return;
      }
      if (!ready()) return;
      observer.disconnect();
      requestAnimationFrame(() => { done(performance.now() - start); });
    });
    let clicked = false;
    observer.observe(document.body, { subtree: true, childList: true });
    const quick = find('Uang masuk');
    if (quick !== undefined) {
      clicked = true;
      quick.click();
      return;
    }
    const summary = find('Ringkasan');
    if (summary === undefined) {
      observer.disconnect();
      failed(new Error('no Ringkasan link'));
      return;
    }
    summary.click();
  }));
}

test('NFR-02 real-browser save, restore and report timings on the maximum book (writes docs/release/browser-measurements.json)', async ({ browser, baseURL }, testInfo) => {
  const maximum = makeMaximumBook();
  const near = belowQuota(maximum, RUNS);
  const fullPath = testInfo.outputPath('maksimum.json');
  const nearPath = testInfo.outputPath('maksimum-minus-30.json');
  await writeBackup(fullPath, maximum);
  await writeBackup(nearPath, near);

  // 1. Restore the book with 9.970 regular transactions, then 30 intake saves up to 10.000.
  const intakeContext = await browser.newContext({ baseURL: baseURL ?? '' });
  const page = await intakeContext.newPage();
  await page.clock.setFixedTime(NOW);
  await page.goto('/');
  const nearRestore = await restore(page, nearPath);
  console.log(`restore near: ${JSON.stringify(nearRestore)}`);
  // Opening the summary (ledger) page: header, balances and the entry list (newest 100 rows since F5).
  const ledgerOpen: number[] = [];
  for (let n = 0; n < 3; n += 1) {
    await page.getByRole('link', { name: 'Laporan' }).click();
    await page.getByText('Saldo akhir').waitFor({ state: 'visible', timeout: 120_000 });
    const started = Date.now();
    await page.getByRole('link', { name: 'Ringkasan' }).click();
    await page.getByRole('list', { name: 'Daftar catatan' }).getByRole('listitem').last().waitFor({ state: 'visible', timeout: 120_000 });
    ledgerOpen.push(Date.now() - started);
    console.log(`ledger open ${String(n)}: ${String(ledgerOpen.at(-1))} ms`);
  }
  let total = Number((await totalBalance(page).innerText()).replace(/[^0-9-]/g, ''));
  const saves: number[] = [];
  const formOpen: number[] = [];
  for (let n = 0; n < RUNS; n += 1) {
    formOpen.push(await timedOpenIncomeForm(page));
    // Scoped to the form: role/label queries over the 10k-row ledger DOM are slow in Playwright itself.
    const form = page.locator('form.form');
    await form.getByLabel('Tanggal transaksi').fill('2027-09-30');
    await form.getByLabel('Nominal').fill('1.000');
    await form.getByLabel('Kategori').selectOption({ label: 'Donasi' });
    total += 1000;
    saves.push(await timedSave(page, rupiah(total)));
    console.log(`save ${String(n)}: form ${String(formOpen.at(-1))} ms, save ${String(Math.round(saves.at(-1) ?? 0))} ms`);
    await expect(page.locator('[role="status"]', { hasText: 'Catatan tersimpan' })).toBeVisible();
  }
  await expect(totalBalance(page)).toHaveText(rupiah(total));
  await intakeContext.close();

  // 2. Restore the full maximum book (10.000 regular + 100 corrections) and open a whole-year report.
  const fullContext = await browser.newContext({ baseURL: baseURL ?? '' });
  const full = await fullContext.newPage();
  await full.clock.setFixedTime(NOW);
  await full.goto('/');
  const fullRestore = await restore(full, fullPath);
  const reportStarted = Date.now();
  await full.getByRole('link', { name: 'Laporan' }).click();
  await full.getByText('Saldo akhir').waitFor({ state: 'visible', timeout: 60_000 });
  const reportOpenMs = Date.now() - reportStarted;
  await full.getByLabel('Dari tanggal').fill('2026-10-01');
  const yearStarted = Date.now();
  await full.getByLabel('Sampai tanggal').fill('2027-09-30');
  await expect(full.getByLabel('Sampai tanggal')).toHaveValue('2027-09-30');
  await full.getByRole('definition').last().waitFor({ state: 'visible' });
  const yearReportMs = Date.now() - yearStarted;
  await fullContext.close();

  const cpu = cpus();
  const result = {
    measuredAt: new Date().toISOString(),
    command: 'npm run measure:browser',
    browser: `Chrome ${browser.version()} (system channel, headless, Playwright 1.64.1)`,
    build: 'dist/ (PWA production build) served by vite preview on 127.0.0.1',
    environment: { os: `${type()} ${release()}`, cpu: cpu[0]?.model ?? 'unknown', logicalCores: cpu.length, memoryGiB: Math.round((totalmem() / 1024 ** 3) * 10) / 10, node: process.version },
    fixture: { near: '9.970 regular (+ corrections whose targets remain)', full: '10.000 regular + 100 corrections', fullEntries: maximum.entries.length, nearEntries: near.entries.length },
    ledgerPageOpen: { ...stats(ledgerOpen), method: 'Node-side: click Ringkasan from Laporan → last rendered entry of the list visible (9.970 regular; since F5 LedgerPage renders the newest 100 rows of the full filtered list)' },
    openIncomeForm: { ...stats(formOpen), method: 'in-page: (click Ringkasan if needed) → click "Uang masuk" → date field in DOM → next animation frame' },
    intakeSaveToRenderedTotal: { ...stats(saves), method: 'in-page: click "Simpan catatan" → header total shows new balance → next animation frame; 9.970→10.000 regular' },
    restore: {
      near: { ...nearRestore, method: 'Node-side: setInputFiles → preview visible; click "Ya, pulihkan" → restored notice visible' },
      full: fullRestore,
    },
    report: { openProposedWeekMs: reportOpenMs, wholeYearRangeMs: yearReportMs, method: 'Node-side locator waits, Playwright overhead included' },
    targets: { saveP95Ms: 500, summaryMs: 2000, restoreMs: 10_000 },
  };
  await writeFile(resolve('docs/release/browser-measurements.json'), `${JSON.stringify(result, null, 2)}\n`);
});
