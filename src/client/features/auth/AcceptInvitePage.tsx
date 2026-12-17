import { useEffect, useState } from 'react';
import type {
  InvitePreviewDto,
  MasjidMembershipSummaryDto,
  MeDto,
} from '../../../shared/contracts';
import { apiClient } from '../../api/client';
import { FormAlert } from '../../ui/fields';
import { formatDateTime, formatRoleLabel } from '../../ui/format';
import { BrandMark } from '../../ui/icons';
import { AuthForm } from './AuthPage';

interface AcceptInvitePageProps {
  token: string;
  currentUser: MeDto | null;
  authChecked: boolean;
  onAuthenticated: (me: MeDto) => void;
  onAccepted: (membership: MasjidMembershipSummaryDto) => Promise<void> | void;
  onLogout: () => Promise<void>;
  onGoHome: () => void;
}

type InviteLoadResult =
  | { token: string; kind: 'ready'; preview: InvitePreviewDto }
  | { token: string; kind: 'error'; message: string; retryable: boolean };

function inviteErrorMessage(code: string, fallback: string): { message: string; retryable: boolean } {
  switch (code) {
    case 'INVITE_USED':
      return { message: 'Tautan undangan ini sudah pernah digunakan.', retryable: false };
    case 'INVITE_EXPIRED':
      return {
        message: 'Tautan undangan ini sudah kedaluwarsa. Minta admin masjid membuat tautan baru.',
        retryable: false,
      };
    case 'INVITE_REVOKED':
      return { message: 'Tautan undangan ini telah dicabut oleh admin masjid.', retryable: false };
    case 'NOT_FOUND':
    case 'INVITE_NOT_FOUND':
      return {
        message: 'Undangan tidak ditemukan. Periksa kembali tautan undangan dari WhatsApp.',
        retryable: false,
      };
    case 'NETWORK_ERROR':
      return {
        message: 'Belum dapat terhubung ke server. Periksa sinyal lalu coba lagi.',
        retryable: true,
      };
    default:
      return { message: fallback, retryable: false };
  }
}

export function AcceptInvitePage({
  token,
  currentUser,
  authChecked,
  onAuthenticated,
  onAccepted,
  onLogout,
  onGoHome,
}: AcceptInvitePageProps) {
  const [loadResult, setLoadResult] = useState<InviteLoadResult | null>(null);
  const [reloadCount, setReloadCount] = useState(0);
  const [accepting, setAccepting] = useState(false);
  const [acceptError, setAcceptError] = useState<string | null>(null);
  const [alreadyMember, setAlreadyMember] = useState(false);

  useEffect(() => {
    let active = true;
    void apiClient.getInvitePreview(token).then((res) => {
      if (!active) return;
      if (!res.ok) {
        const mapped = inviteErrorMessage(res.error.code, res.error.message);
        setLoadResult({ token, kind: 'error', message: mapped.message, retryable: mapped.retryable });
        return;
      }
      setLoadResult({ token, kind: 'ready', preview: res.data });
    });
    return () => {
      active = false;
    };
  }, [token, reloadCount]);

  const activeResult = loadResult?.token === token ? loadResult : null;

  async function acceptCurrentInvite() {
    if (accepting) return;
    setAccepting(true);
    setAcceptError(null);
    setAlreadyMember(false);
    try {
      const res = await apiClient.acceptInvite(token);
      if (!res.ok) {
        if (res.error.code === 'CONFLICT') {
          setAlreadyMember(true);
          setAcceptError('Anda sudah terdaftar sebagai pengurus aktif di masjid ini.');
          return;
        }
        if (
          res.error.code === 'INVITE_USED' ||
          res.error.code === 'INVITE_EXPIRED' ||
          res.error.code === 'INVITE_REVOKED' ||
          res.error.code === 'NOT_FOUND'
        ) {
          const mapped = inviteErrorMessage(res.error.code, res.error.message);
          setLoadResult({ token, kind: 'error', message: mapped.message, retryable: false });
          return;
        }
        setAcceptError(res.error.message);
        return;
      }
      await onAccepted(res.data);
    } finally {
      setAccepting(false);
    }
  }

  async function handleAuthAndAccept(me: MeDto) {
    onAuthenticated(me);
    await acceptCurrentInvite();
  }

  return (
    <main className="shell">
      <header className="shell-head">
        <BrandMark />
        <h1>Undangan Pengurus Masjid</h1>
        <p className="shell-subtitle">
          Gabung mengelola pembukuan dan administrasi masjid bersama tim.
        </p>
      </header>

      {activeResult === null ? (
        <section className="panel" aria-live="polite">
          <p className="muted">Memuat informasi undangan...</p>
        </section>
      ) : null}

      {activeResult?.kind === 'error' ? (
        <section className="panel invite-card">
          <FormAlert message={activeResult.message} />
          <div className="actions">
            {activeResult.retryable ? (
              <button
                type="button"
                className="button-primary"
                onClick={() => {
                  setLoadResult(null);
                  setAcceptError(null);
                  setAlreadyMember(false);
                  setReloadCount((c) => c + 1);
                }}
              >
                Coba lagi
              </button>
            ) : null}
            <button type="button" className="button-secondary" onClick={onGoHome}>
              Kembali ke beranda
            </button>
          </div>
        </section>
      ) : null}

      {activeResult?.kind === 'ready' ? (
        <section className="panel invite-card">
          <div className="invite-summary">
            <p className="invite-masjid-name">{activeResult.preview.masjidName}</p>
            {activeResult.preview.masjidCity.length > 0 ? (
              <p className="muted">{activeResult.preview.masjidCity}</p>
            ) : null}
            <p>
              Peran:{' '}
              <span className="role-pill">{formatRoleLabel(activeResult.preview.role)}</span>
            </p>
            <p className="field-hint">
              Berlaku hingga {formatDateTime(activeResult.preview.expiresAt)}
            </p>
          </div>

          <FormAlert message={acceptError} />

          {!authChecked ? (
            <p className="muted">Memeriksa sesi masuk...</p>
          ) : currentUser !== null ? (
            <div className="form">
              <div className="account-strip">
                <div>
                  <strong>{currentUser.user.name}</strong>
                  <p className="muted">{currentUser.user.email}</p>
                </div>
                <button
                  type="button"
                  className="button-secondary button-compact"
                  disabled={accepting}
                  onClick={() => {
                    void onLogout();
                  }}
                >
                  Ganti akun
                </button>
              </div>

              {alreadyMember ? (
                <button type="button" className="button-primary" onClick={onGoHome}>
                  Buka aplikasi masjid
                </button>
              ) : (
                <button
                  type="button"
                  className="button-primary"
                  disabled={accepting}
                  onClick={() => {
                    void acceptCurrentInvite();
                  }}
                >
                  {accepting
                    ? 'Memproses undangan...'
                    : `Gabung sebagai ${formatRoleLabel(activeResult.preview.role)}`}
                </button>
              )}
            </div>
          ) : (
            <div className="form">
              <p className="muted">
                Masuk atau daftar akun terlebih dahulu untuk bergabung sebagai{' '}
                {formatRoleLabel(activeResult.preview.role)}.
              </p>
              <AuthForm
                submitLabelLogin="Masuk & gabung"
                submitLabelRegister="Daftar & gabung"
                onAuthenticated={handleAuthAndAccept}
              />
            </div>
          )}
        </section>
      ) : null}
    </main>
  );
}
