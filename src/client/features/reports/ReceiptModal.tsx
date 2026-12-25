import { t } from '../../ui/i18n';
import { useEffect, useId, useMemo, useState } from 'react';
import type {
  AccountDto,
  CategoryDto,
  EntryDto,
  FundDto,
  MasjidDto,
} from '../../../shared/contracts';
import { Modal } from '../../ui/Modal';
import { StatusBanner } from '../../ui/StatusBanner';
import { TextField } from '../../ui/fields';
import { DownloadIcon, PrinterIcon } from '../../ui/icons';
import { downloadPngBlob } from './canvas-utils';
import { mountPrintReceipt, triggerPrintWithCleanup, unmountPrintReport } from './print';
import {
  buildDonationReceiptData,
  receiptFileName,
  renderDonationReceiptPng,
  type ReceiptData,
} from './receipt-canvas';

interface ReceiptModalProps {
  masjid: MasjidDto;
  entry: EntryDto;
  funds: readonly FundDto[];
  accounts: readonly AccountDto[];
  categories: readonly CategoryDto[];
  onClose: () => void;
}

export function ReceiptModal({
  masjid,
  entry,
  funds,
  accounts,
  categories,
  onClose,
}: ReceiptModalProps) {
  const donorFieldId = useId();
  const [donorInput, setDonorInput] = useState(entry.donorName);
  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [issuedAt] = useState(() => new Date().toISOString());

  useEffect(() => {
    return () => {
      unmountPrintReport();
    };
  }, []);

  const firstPosting = entry.postings[0];
  const categoryName =
    entry.categoryId !== null
      ? (categories.find((item) => item.id === entry.categoryId)?.name ?? '')
      : '';
  const fundName =
    firstPosting !== undefined
      ? (funds.find((item) => item.id === firstPosting.fundId)?.name ?? '')
      : '';
  const accountName =
    firstPosting !== undefined
      ? (accounts.find((item) => item.id === firstPosting.accountId)?.name ?? '')
      : '';

  const receiptResult = useMemo<
    { ok: true; data: ReceiptData } | { ok: false; message: string }
  >(() => {
    try {
      const data = buildDonationReceiptData({
        masjidName: masjid.name,
        masjidCity: masjid.city,
        entry,
        categoryName,
        fundName,
        accountName,
        donorNameOverride: donorInput,
        issuedAt,
        timeZone: masjid.timeZone,
      });
      return { ok: true, data };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : t("Kuitansi tidak dapat dibuat.", "Cannot create receipt."),
      };
    }
  }, [masjid.name, masjid.city, masjid.timeZone, entry, categoryName, fundName, accountName, donorInput, issuedAt]);

  async function handleDownloadPng() {
    if (!receiptResult.ok || busy) return;
    setBusy(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const blob = await renderDonationReceiptPng(receiptResult.data);
      const fileName = receiptFileName(receiptResult.data);
      downloadPngBlob(blob, fileName);
      setStatusMessage(`Unduhan dimulai: ${fileName}`);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : t("Gagal membuat gambar PNG kuitansi.", "Unable to generate receipt image."),
      );
    } finally {
      setBusy(false);
    }
  }

  function handlePrint() {
    if (!receiptResult.ok) return;
    setErrorMessage(null);
    mountPrintReceipt(receiptResult.data);
    triggerPrintWithCleanup();
  }

  return (
    <Modal title={t("Kuitansi Donasi", "Donation receipt")} onClose={onClose} initialFocusId={donorFieldId}>
      {!receiptResult.ok ? (
        <>
          <StatusBanner tone="danger" message={receiptResult.message} />
          <div className="actions">
            <button type="button" className="button-secondary" onClick={onClose}> {t("Tutup", "Close")} </button>
          </div>
        </>
      ) : (
        <div className="form">
          <StatusBanner tone="success" message={statusMessage} />
          <StatusBanner tone="danger" message={errorMessage} />

          <TextField
            id={donorFieldId}
            label={t("Nama donatur pada kuitansi (opsional)", "Donor name (optional)")}
            value={donorInput}
            onChange={setDonorInput}
            placeholder={t("Hamba Allah", "Anonymous")}
            hint={t("Kosongkan untuk menampilkan \"Hamba Allah\".", "Leave blank to show Anonymous.")}
            disabled={busy}
          />

          <section className="receipt-preview" aria-label={t("Pratinjau kuitansi donasi", "Receipt preview")}>
            <div className="receipt-preview-head">
              <div>
                <p className="receipt-eyebrow">{t("Kuitansi Donasi", "Donation receipt")}</p>
                <h3>{receiptResult.data.masjidName}</h3>
                {receiptResult.data.masjidCity !== '' ? (
                  <p className="muted">{receiptResult.data.masjidCity}</p>
                ) : null}
              </div>
              <div className="receipt-ref-block">
                <span className="receipt-ref-code">{receiptResult.data.referenceNumber}</span>
                <span className="muted">{receiptResult.data.dateLabel}</span>
              </div>
            </div>

            <dl className="receipt-dl">
              <div>
                <dt>{t("Diterima dari", "Received from")}</dt>
                <dd>{receiptResult.data.donorName}</dd>
              </div>
              <div>
                <dt>{t("Kategori / Dana", "Category / Fund")}</dt>
                <dd>
                  {receiptResult.data.categoryName} | {receiptResult.data.fundName} (
                  {receiptResult.data.accountName})
                </dd>
              </div>
              <div>
                <dt>{t("Keterangan", "Description")}</dt>
                <dd>{receiptResult.data.publicNote || '-'}</dd>
              </div>
            </dl>

            <div className="receipt-amount-box">
              <span className="receipt-amount-value tabular-nums">
                {receiptResult.data.amountText}
              </span>
              <span className="receipt-terbilang"> {t("Terbilang:", "In words:")} {receiptResult.data.terbilangText}
              </span>
            </div>
          </section>

          <div className="actions">
            <button
              type="button"
              className="button-primary"
              disabled={busy}
              onClick={() => {
                void handleDownloadPng();
              }}
            >
              <DownloadIcon />
              <span>{busy ? t("Menyiapkan PNG...", "Preparing PNG...") : t("Unduh PNG", "Download PNG")}</span>
            </button>
            <button
              type="button"
              className="button-secondary"
              disabled={busy}
              onClick={handlePrint}
            >
              <PrinterIcon />
              <span>{t("Cetak", "Print")}</span>
            </button>
            <button type="button" className="button-secondary" onClick={onClose}> {t("Tutup", "Close")} </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
