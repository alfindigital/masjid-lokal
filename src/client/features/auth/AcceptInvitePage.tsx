import { t } from '../../ui/i18n';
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

interface InviteAcceptState {
  token: string;
  error: string | null;
  alreadyMember: boolean;
}

function inviteErrorMessage(code: string, fallback: string): { message: string; retryable: boolean } {
  switch (code) {
    case 'INVITE_USED':
      return { message: t("Tautan undangan ini sudah pernah digunakan.", "Invitation already used."), retryable: false };
    case 'INVITE_EXPIRED':
      return {
        message: t("Tautan undangan ini sudah kedaluwarsa. Minta admin masjid membuat tautan baru.", "Invitation expired. Ask the admin for a new link."),
        retryable: false,
      };
    case 'INVITE_REVOKED':
      return { message: t("Tautan undangan ini telah dicabut oleh admin masjid.", "Invitation revoked by admin."), retryable: false };
    case 'NOT_FOUND':
    case 'INVITE_NOT_FOUND':
      return {
        message: t("Undangan tidak ditemukan. Periksa kembali tautan undangan dari WhatsApp.", "Invitation not found. Check the WhatsApp link."),
        retryable: false,
      };
    case 'NETWORK_ERROR':
      return {
        message: t("Belum dapat terhubung ke server. Periksa sinyal lalu coba lagi.", "Check your connection and retry."),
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
  const [acceptingToken, setAcceptingToken] = useState<string | null>(null);
  const [acceptState, setAcceptState] = useState<InviteAcceptState | null>(null);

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
  const accepting = acceptingToken === token;
  const acceptError = acceptState?.token === token ? acceptState.error : null;
  const alreadyMember = acceptState?.token === token ? acceptState.alreadyMember : false;

  async function acceptCurrentInvite() {
    if (accepting) return;
    const requestToken = token;
    setAcceptingToken(requestToken);
    setAcceptState(null);
    try {
      const res = await apiClient.acceptInvite(requestToken);
      if (!res.ok) {
        if (res.error.code === 'CONFLICT') {
          setAcceptState({
            token: requestToken,
            error: t("Anda sudah terdaftar sebagai pengurus aktif di masjid ini.", "You already belong to this mosque."),
            alreadyMember: true,
          });
          return;
        }
        if (
          res.error.code === 'INVITE_USED' ||
          res.error.code === 'INVITE_EXPIRED' ||
          res.error.code === 'INVITE_REVOKED' ||
          res.error.code === 'NOT_FOUND'
        ) {
          const mapped = inviteErrorMessage(res.error.code, res.error.message);
          setLoadResult({
            token: requestToken,
            kind: 'error',
            message: mapped.message,
            retryable: false,
          });
          return;
        }
        setAcceptState({
          token: requestToken,
          error: res.error.message,
          alreadyMember: false,
        });
        return;
      }
      await onAccepted(res.data);
    } finally {
      setAcceptingToken((current) => (current === requestToken ? null : current));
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
        <h1>{t("Undangan Pengurus Masjid", "Mosque team invitation")}</h1>
        <p className="shell-subtitle"> {t("Gabung mengelola pembukuan dan administrasi masjid bersama tim.", "Manage records together with your team.")} </p>
      </header>

      {activeResult === null ? (
        <section className="panel" aria-live="polite">
          <p className="muted">{t("Memuat informasi undangan...", "Loading invitation...")}</p>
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
                  setAcceptState(null);
                  setReloadCount((c) => c + 1);
                }}
              > {t("Coba lagi", "Retry")} </button>
            ) : null}
            <button type="button" className="button-secondary" onClick={onGoHome}> {t("Kembali ke beranda", "Home")} </button>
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
            <p> {t("Peran:", "Role:")}{' '}
              <span className="role-pill">{formatRoleLabel(activeResult.preview.role)}</span>
            </p>
            <p className="field-hint"> {t("Berlaku hingga", "Valid until")} {formatDateTime(activeResult.preview.expiresAt)}
            </p>
          </div>

          <FormAlert message={acceptError} />

          {!authChecked ? (
            <p className="muted">{t("Memeriksa sesi masuk...", "Checking session...")}</p>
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
                    setAcceptState(null);
                    void onLogout();
                  }}
                > {t("Ganti akun", "Switch account")} </button>
              </div>

              {alreadyMember ? (
                <button type="button" className="button-primary" onClick={onGoHome}> {t("Buka aplikasi masjid", "Open workspace")} </button>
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
                    ? t("Memproses undangan...", "Processing invitation...")
                    : `Gabung sebagai ${formatRoleLabel(activeResult.preview.role)}`}
                </button>
              )}
            </div>
          ) : (
            <div className="form">
              <p className="muted"> {t("Masuk atau daftar akun terlebih dahulu untuk bergabung sebagai", "Sign in or register to join as")}{' '}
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
