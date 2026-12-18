import { useState } from 'react';
import type { TimeZone } from '../../../domain/model';
import { canPerform, type Role } from '../../../shared/rbac';
import { StatusBanner } from '../../ui/StatusBanner';
import { QurbanSection } from './QurbanSection';
import { ZakatSection } from './ZakatSection';
import { SEASONAL_TABS, type SeasonalTab } from './seasonal-helpers';

interface SeasonalPageProps {
  masjidId: string;
  timeZone: TimeZone;
  role: Role;
  onBack: () => void;
}

export function SeasonalPage({ masjidId, timeZone, role, onBack }: SeasonalPageProps) {
  const [activeTab, setActiveTab] = useState<SeasonalTab>('zakat');
  const canWrite = canPerform(role, 'seasonal:write');

  return (
    <div className="data-stack">
      <section className="panel" aria-label="Pengelolaan Zakat dan Kurban">
        <div className="hub-page-head">
          <div>
            <h2>Zakat & Kurban</h2>
            <p className="muted">
              Pencatatan musiman terpisah dari saldo kas operasional masjid.
            </p>
          </div>
          <button type="button" className="button-secondary button-compact" onClick={onBack}>
            Kembali
          </button>
        </div>

        <div className="seasonal-privacy-note" role="note" aria-label="Catatan privasi musiman">
          <span className="entry-badge entry-badge-primary">
            Privasi Nol PII & Terpisah dari Kas Operasional
          </span>
          <p className="hub-row-sub">
            Nama muzaki, daftar mustahik (8 asnaf), peserta kurban, dan kelompok penerima tetap
            privat dan tidak pernah tampil di Halaman Publik maupun Layar TV. Jika publikasi
            musiman diaktifkan, hanya angka total agregat yang ditampilkan.
          </p>
        </div>

        <div className="seasonal-tabs" role="group" aria-label="Pilih modul Zakat atau Kurban">
          {SEASONAL_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              className={
                activeTab === tab.id ? 'seasonal-tab seasonal-tab-active' : 'seasonal-tab'
              }
              aria-pressed={activeTab === tab.id}
              onClick={() => {
                setActiveTab(tab.id);
              }}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </section>

      {!canWrite ? (
        <StatusBanner
          tone="info"
          message="Mode hanya-baca (Pengawas): hanya Ketua, Bendahara, atau Sekretaris yang dapat mengubah data Zakat dan Kurban."
        />
      ) : null}

      {activeTab === 'zakat' ? (
        <ZakatSection masjidId={masjidId} timeZone={timeZone} canWrite={canWrite} />
      ) : (
        <QurbanSection masjidId={masjidId} timeZone={timeZone} canWrite={canWrite} />
      )}
    </div>
  );
}
