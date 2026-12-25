import { t } from '../../ui/i18n';
import { useEffect, useId, useState, type SubmitEvent } from 'react';
import type { TimeZone } from '../../../domain/model';
import type { InviteDto, MemberDto } from '../../../shared/contracts';
import type { Role } from '../../../shared/rbac';
import { canPerform } from '../../../shared/rbac';
import { apiClient, type CreatedInviteDto } from '../../api/client';
import { ConfirmDialog } from '../../ui/ConfirmDialog';
import { StatusBanner } from '../../ui/StatusBanner';
import { writeClipboard } from '../../ui/clipboard';
import { SelectField, type SelectOption } from '../../ui/fields';
import { formatDateTime, formatRoleLabel } from '../../ui/format';
import { CopyIcon } from '../../ui/icons';
import { CopyFallbackModal } from '../reports/CopyFallbackModal';

interface TeamInvitesPageProps {
  masjidId: string;
  currentUserId: string;
  timeZone: TimeZone;
  onSelfMembershipChanged: (notice?: string) => Promise<void>;
  onBack: () => void;
}

type TeamLoadResult =
  | {
      key: string;
      status: 'ready';
      members: MemberDto[];
      invites: InviteDto[];
    }
  | {
      key: string;
      status: 'error';
      errorMessage: string;
    };

const ROLE_OPTIONS: readonly SelectOption[] = [
  { value: 'treasurer', label: t("Bendahara", "Treasurer") },
  { value: 'secretary', label: t("Sekretaris", "Secretary") },
  { value: 'auditor', label: t("Pengawas", "Supervisor") },
  { value: 'admin', label: t("Ketua / Admin", "Chair / Admin") },
];

const EXPIRY_OPTIONS: readonly SelectOption[] = [
  { value: '1', label: '1 hari' },
  { value: '3', label: '3 hari' },
  { value: '7', label: '7 hari (disarankan)' },
  { value: '14', label: '14 hari' },
  { value: '30', label: '30 hari' },
];

function inviteStatusInfo(invite: InviteDto): { label: string; badgeClass: string; active: boolean } {
  if (invite.revokedAt !== null) {
    return { label: t("Dicabut", "Revoked"), badgeClass: 'entry-badge entry-badge-danger', active: false };
  }
  if (invite.usedAt !== null) {
    return { label: t("Sudah dipakai", "Used"), badgeClass: 'entry-badge entry-badge-neutral', active: false };
  }
  const exp = Date.parse(invite.expiresAt);
  if (!Number.isFinite(exp) || exp <= Date.now()) {
    return { label: t("Kedaluwarsa", "Expired"), badgeClass: 'entry-badge entry-badge-warning', active: false };
  }
  return { label: t("Aktif", "Active"), badgeClass: 'entry-badge entry-badge-primary', active: true };
}

export function TeamInvitesPage({
  masjidId,
  currentUserId,
  timeZone,
  onSelfMembershipChanged,
  onBack,
}: TeamInvitesPageProps) {
  const prefix = useId();
  const [reloadTick, setReloadTick] = useState(0);
  const [loadState, setLoadState] = useState<TeamLoadResult | null>(null);

  const [inviteRole, setInviteRole] = useState<Role>('treasurer');
  const [expiresInDays, setExpiresInDays] = useState('7');
  const [createdInvite, setCreatedInvite] = useState<CreatedInviteDto | null>(null);
  const [busy, setBusy] = useState(false);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const [revokeMemberTarget, setRevokeMemberTarget] = useState<MemberDto | null>(null);
  const [revokeInviteTarget, setRevokeInviteTarget] = useState<InviteDto | null>(null);
  const [copyFallbackText, setCopyFallbackText] = useState<string | null>(null);

  const requestKey = `${masjidId}:${String(reloadTick)}`;

  useEffect(() => {
    let active = true;
    void Promise.all([
      apiClient.listMembers(masjidId),
      apiClient.listInvites(masjidId),
    ]).then(([membersRes, invitesRes]) => {
      if (!active) return;
      if (!membersRes.ok) {
        setLoadState({
          key: requestKey,
          status: 'error',
          errorMessage: membersRes.error.message,
        });
        return;
      }
      if (!invitesRes.ok) {
        setLoadState({
          key: requestKey,
          status: 'error',
          errorMessage: invitesRes.error.message,
        });
        return;
      }
      setLoadState({
        key: requestKey,
        status: 'ready',
        members: membersRes.data,
        invites: invitesRes.data,
      });
    });

    return () => {
      active = false;
    };
  }, [masjidId, requestKey]);

  const activeState = loadState?.key === requestKey ? loadState : null;
  const members = activeState?.status === 'ready' ? activeState.members : [];
  const invites = activeState?.status === 'ready' ? activeState.invites : [];

  const activeAdminCount = members.filter(
    (item) => item.status === 'active' && item.role === 'admin',
  ).length;

  function fullInviteUrl(path: string): string {
    return typeof window !== 'undefined' ? `${window.location.origin}${path}` : path;
  }

  async function handleCopyText(text: string, successMessage: string) {
    const copied = await writeClipboard(text);
    if (copied) {
      setStatusBanner(successMessage);
      return;
    }
    setCopyFallbackText(text);
  }

  async function handleCreateInvite(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setErrorBanner(null);
    setStatusBanner(null);
    try {
      const res = await apiClient.createInvite(masjidId, {
        role: inviteRole,
        expiresInDays: Number(expiresInDays),
      });
      if (!res.ok) {
        setErrorBanner(res.error.message);
        return;
      }
      setCreatedInvite(res.data);
      setStatusBanner(
        `Link undangan ${formatRoleLabel(res.data.role)} siap dibagikan ke WhatsApp.`,
      );
      setReloadTick((c) => c + 1);
    } finally {
      setBusy(false);
    }
  }

  async function handleChangeMemberRole(member: MemberDto, nextRole: Role) {
    if (busy || member.role === nextRole) return;
    setBusy(true);
    setErrorBanner(null);
    setStatusBanner(null);
    try {
      const res = await apiClient.updateMember(masjidId, member.id, { role: nextRole });
      if (!res.ok) {
        setErrorBanner(res.error.message);
        return;
      }
      if (
        member.userId === currentUserId &&
        (!canPerform(res.data.role, 'members:admin') || res.data.status !== 'active')
      ) {
        await onSelfMembershipChanged(
          `Peran Anda diubah menjadi ${formatRoleLabel(res.data.role)}.`,
        );
        return;
      }
      setStatusBanner(
        `Peran ${member.name} diubah menjadi ${formatRoleLabel(res.data.role)}.`,
      );
      setReloadTick((c) => c + 1);
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmRevokeMember() {
    if (revokeMemberTarget === null || busy) return;
    const target = revokeMemberTarget;
    setRevokeMemberTarget(null);
    setBusy(true);
    setErrorBanner(null);
    setStatusBanner(null);
    try {
      const res = await apiClient.revokeMember(masjidId, target.id);
      if (!res.ok) {
        setErrorBanner(res.error.message);
        return;
      }
      if (target.userId === currentUserId) {
        await onSelfMembershipChanged(t("Akses Anda pada masjid tersebut telah dicabut.", "Your access has been revoked."));
        return;
      }
      setStatusBanner(`Akses pengurus ${target.name} telah dicabut.`);
      setReloadTick((c) => c + 1);
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmRevokeInvite() {
    if (revokeInviteTarget === null || busy) return;
    const target = revokeInviteTarget;
    setRevokeInviteTarget(null);
    setBusy(true);
    setErrorBanner(null);
    setStatusBanner(null);
    try {
      const res = await apiClient.revokeInvite(masjidId, target.id);
      if (!res.ok) {
        setErrorBanner(res.error.message);
        return;
      }
      setStatusBanner(t("Tautan undangan telah dicabut.", "Invitation revoked."));
      setReloadTick((c) => c + 1);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="data-stack">
      <section className="panel" aria-label={t("Tim pengurus dan undangan WA", "Team and WhatsApp invitations")}>
        <div className="hub-page-head">
          <div>
            <h2>{t("Tim Pengurus & Undangan WA", "Team and WhatsApp invitations")}</h2>
            <p className="muted"> {t("Bagikan tautan undangan berbatas waktu ke WhatsApp dan kelola peran pengurus.", "Share a time-limited invitation via WhatsApp.")} </p>
          </div>
          <button type="button" className="button-secondary button-compact" onClick={onBack}> {t("Kembali", "Back")} </button>
        </div>
      </section>

      <StatusBanner tone="success" message={statusBanner} />
      <StatusBanner tone="danger" message={errorBanner} />

      <section className="panel" aria-label={t("Buat link undangan WA", "Create invitation")}>
        <h3>{t("Buat Tautan Undangan Baru", "New invitation")}</h3>
        <form className="form" onSubmit={(e) => void handleCreateInvite(e)}>
          <div className="field-row">
            <SelectField
              id={`${prefix}-inviteRole`}
              label={t("Peran undangan", "Role")}
              value={inviteRole}
              options={ROLE_OPTIONS}
              onChange={(val) => {
                setInviteRole(val as Role);
              }}
              disabled={busy}
            />
            <SelectField
              id={`${prefix}-expiresInDays`}
              label={t("Masa berlaku", "Validity")}
              value={expiresInDays}
              options={EXPIRY_OPTIONS}
              onChange={setExpiresInDays}
              disabled={busy}
            />
          </div>
          <button type="submit" className="button-primary" disabled={busy}>
            {busy ? t("Membuat tautan...", "Creating link...") : t("Buat Link Undangan WA", "Create WhatsApp invitation")}
          </button>
        </form>

        {createdInvite !== null ? (
          <div className="invite-summary" role="region" aria-label={t("Link undangan baru", "New invitation")}>
            <p className="hub-row-title"> {t("Link Undangan (", "Invitation link (")}{formatRoleLabel(createdInvite.role)})
            </p>
            <p className="hub-row-sub">{fullInviteUrl(createdInvite.invitePath)}</p>
            <p className="field-hint"> {t("Berlaku hingga", "Valid until")} {formatDateTime(createdInvite.expiresAt, timeZone)} {t("(1 kali pakai).", "(single use).")} </p>
            <div className="actions">
              <button
                type="button"
                className="button-secondary button-compact"
                onClick={() => {
                  void handleCopyText(
                    fullInviteUrl(createdInvite.invitePath),
                    t("Link undangan disalin. Silakan tempel di WhatsApp.", "Invitation copied. Paste it into WhatsApp."),
                  );
                }}
              >
                <CopyIcon />
                <span>{t("Salin Link", "Copy link")}</span>
              </button>
            </div>
          </div>
        ) : null}
      </section>

      {activeState === null ? (
        <section className="panel" aria-live="polite">
          <p className="muted">{t("Memuat daftar pengurus dan undangan...", "Loading team...")}</p>
        </section>
      ) : null}

      {activeState?.status === 'error' ? (
        <section className="panel">
          <StatusBanner tone="danger" message={activeState.errorMessage} />
          <div className="actions">
            <button
              type="button"
              className="button-secondary"
              onClick={() => {
                setLoadState(null);
                setReloadTick((c) => c + 1);
              }}
            > {t("Coba lagi", "Retry")} </button>
          </div>
        </section>
      ) : null}

      {activeState?.status === 'ready' ? (
        <>
          <section className="panel" aria-label={t("Daftar pengurus masjid", "Team members")}>
            <h3>{t("Daftar Pengurus (", "Members (")}{String(members.length)})</h3>
            <ul className="hub-list">
              {members.map((member) => {
                const isOnlyActiveAdmin =
                  member.status === 'active' &&
                  member.role === 'admin' &&
                  activeAdminCount <= 1;
                const isSelf = member.userId === currentUserId;
                return (
                  <li key={member.id} className="team-member-row">
                    <div className="hub-row">
                      <div className="hub-row-main">
                        <span className="hub-row-title">
                          {member.name} {isSelf ? '(Anda)' : ''}
                        </span>
                        <span className="hub-row-sub">{member.email}</span>
                      </div>
                      <span
                        className={
                          member.status === 'active'
                            ? 'entry-badge entry-badge-primary'
                            : 'entry-badge entry-badge-danger'
                        }
                      >
                        {member.status === 'active' ? formatRoleLabel(member.role) : t("Dicabut", "Revoked")}
                      </span>
                    </div>

                    {member.status === 'active' ? (
                      <div className="team-member-controls">
                        <div className="field team-role-select">
                          <label htmlFor={`${prefix}-role-${member.id}`}>{t("Ubah peran", "Change role")}</label>
                          <select
                            id={`${prefix}-role-${member.id}`}
                            value={member.role}
                            disabled={busy || isOnlyActiveAdmin}
                            onChange={(event) => {
                              void handleChangeMemberRole(
                                member,
                                event.currentTarget.value as Role,
                              );
                            }}
                          >
                            {ROLE_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </div>
                        <button
                          type="button"
                          className="button-secondary button-compact"
                          disabled={busy || isOnlyActiveAdmin}
                          onClick={() => {
                            setRevokeMemberTarget(member);
                          }}
                        > {t("Cabut akses", "Revoke access")} </button>
                      </div>
                    ) : null}

                    {isOnlyActiveAdmin ? (
                      <p className="field-hint"> {t("Minimal harus ada satu Ketua / Admin aktif pada masjid ini.", "Keep at least one active administrator.")} </p>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </section>

          <section className="panel" aria-label={t("Riwayat tautan undangan", "Invitation history")}>
            <h3>{t("Tautan Undangan (", "Invitations (")}{String(invites.length)})</h3>
            {invites.length === 0 ? (
              <p className="muted">{t("Belum ada undangan yang dibuat.", "No invitations yet.")}</p>
            ) : (
              <ul className="hub-list">
                {invites.map((invite) => {
                  const status = inviteStatusInfo(invite);
                  return (
                    <li key={invite.id} className="hub-row">
                      <div className="hub-row-main">
                        <div className="entry-badges">
                          <span className="entry-badge entry-badge-neutral">
                            {formatRoleLabel(invite.role)}
                          </span>
                          <span className={status.badgeClass}>{status.label}</span>
                        </div>
                        <span className="hub-row-sub"> {t("Berlaku s.d.", "Valid until")} {formatDateTime(invite.expiresAt, timeZone)}
                        </span>
                      </div>
                      {status.active ? (
                        <button
                          type="button"
                          className="button-secondary button-compact"
                          disabled={busy}
                          onClick={() => {
                            setRevokeInviteTarget(invite);
                          }}
                        > {t("Cabut", "Revoke")} </button>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </>
      ) : null}

      {revokeMemberTarget !== null ? (
        <ConfirmDialog
          title={t("Cabut Akses Pengurus?", "Revoke access?")}
          confirmLabel={t("Cabut akses", "Revoke access")}
          destructive
          onConfirm={() => {
            void handleConfirmRevokeMember();
          }}
          onCancel={() => {
            setRevokeMemberTarget(null);
          }}
        >
          <p> {t("Pengurus", "Team member")} <strong>{revokeMemberTarget.name}</strong> ({revokeMemberTarget.email}{t(") tidak akan bisa membuka atau mencatat data masjid ini lagi.", ") will lose access to mosque data.")} </p>
        </ConfirmDialog>
      ) : null}

      {revokeInviteTarget !== null ? (
        <ConfirmDialog
          title={t("Cabut Tautan Undangan?", "Revoke invitation?")}
          confirmLabel={t("Cabut tautan", "Revoke link")}
          destructive
          onConfirm={() => {
            void handleConfirmRevokeInvite();
          }}
          onCancel={() => {
            setRevokeInviteTarget(null);
          }}
        >
          <p> {t("Tautan undangan peran", "Invitation for")} <strong>{formatRoleLabel(revokeInviteTarget.role)}</strong>{' '} {t("akan dinonaktifkan dan tidak bisa digunakan lagi.", "will be disabled permanently.")} </p>
        </ConfirmDialog>
      ) : null}

      {copyFallbackText !== null ? (
        <CopyFallbackModal
          title={t("Salin Tautan Undangan", "Copy invitation")}
          description="Salin tautan undangan di bawah ini lalu kirim ke WhatsApp:"
          value={copyFallbackText}
          fieldLabel="Tautan undangan pengurus"
          onClose={() => {
            setCopyFallbackText(null);
          }}
        />
      ) : null}
    </div>
  );
}
