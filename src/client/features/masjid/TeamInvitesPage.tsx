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
  { value: 'treasurer', label: 'Bendahara' },
  { value: 'secretary', label: 'Sekretaris' },
  { value: 'auditor', label: 'Pengawas' },
  { value: 'admin', label: 'Ketua / Admin' },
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
    return { label: 'Dicabut', badgeClass: 'entry-badge entry-badge-danger', active: false };
  }
  if (invite.usedAt !== null) {
    return { label: 'Sudah dipakai', badgeClass: 'entry-badge entry-badge-neutral', active: false };
  }
  const exp = Date.parse(invite.expiresAt);
  if (!Number.isFinite(exp) || exp <= Date.now()) {
    return { label: 'Kedaluwarsa', badgeClass: 'entry-badge entry-badge-warning', active: false };
  }
  return { label: 'Aktif', badgeClass: 'entry-badge entry-badge-primary', active: true };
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
        await onSelfMembershipChanged('Akses Anda pada masjid tersebut telah dicabut.');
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
      setStatusBanner('Tautan undangan telah dicabut.');
      setReloadTick((c) => c + 1);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="data-stack">
      <section className="panel" aria-label="Tim pengurus dan undangan WA">
        <div className="hub-page-head">
          <div>
            <h2>Tim Pengurus & Undangan WA</h2>
            <p className="muted">
              Bagikan tautan undangan berbatas waktu ke WhatsApp dan kelola peran pengurus.
            </p>
          </div>
          <button type="button" className="button-secondary button-compact" onClick={onBack}>
            Kembali
          </button>
        </div>
      </section>

      <StatusBanner tone="success" message={statusBanner} />
      <StatusBanner tone="danger" message={errorBanner} />

      <section className="panel" aria-label="Buat link undangan WA">
        <h3>Buat Tautan Undangan Baru</h3>
        <form className="form" onSubmit={(e) => void handleCreateInvite(e)}>
          <div className="field-row">
            <SelectField
              id={`${prefix}-inviteRole`}
              label="Peran undangan"
              value={inviteRole}
              options={ROLE_OPTIONS}
              onChange={(val) => {
                setInviteRole(val as Role);
              }}
              disabled={busy}
            />
            <SelectField
              id={`${prefix}-expiresInDays`}
              label="Masa berlaku"
              value={expiresInDays}
              options={EXPIRY_OPTIONS}
              onChange={setExpiresInDays}
              disabled={busy}
            />
          </div>
          <button type="submit" className="button-primary" disabled={busy}>
            {busy ? 'Membuat tautan...' : 'Buat Link Undangan WA'}
          </button>
        </form>

        {createdInvite !== null ? (
          <div className="invite-summary" role="region" aria-label="Link undangan baru">
            <p className="hub-row-title">
              Link Undangan ({formatRoleLabel(createdInvite.role)})
            </p>
            <p className="hub-row-sub">{fullInviteUrl(createdInvite.invitePath)}</p>
            <p className="field-hint">
              Berlaku hingga {formatDateTime(createdInvite.expiresAt, timeZone)} (1 kali pakai).
            </p>
            <div className="actions">
              <button
                type="button"
                className="button-secondary button-compact"
                onClick={() => {
                  void handleCopyText(
                    fullInviteUrl(createdInvite.invitePath),
                    'Link undangan disalin. Silakan tempel di WhatsApp.',
                  );
                }}
              >
                <CopyIcon />
                <span>Salin Link</span>
              </button>
            </div>
          </div>
        ) : null}
      </section>

      {activeState === null ? (
        <section className="panel" aria-live="polite">
          <p className="muted">Memuat daftar pengurus dan undangan...</p>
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
            >
              Coba lagi
            </button>
          </div>
        </section>
      ) : null}

      {activeState?.status === 'ready' ? (
        <>
          <section className="panel" aria-label="Daftar pengurus masjid">
            <h3>Daftar Pengurus ({String(members.length)})</h3>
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
                        {member.status === 'active' ? formatRoleLabel(member.role) : 'Dicabut'}
                      </span>
                    </div>

                    {member.status === 'active' ? (
                      <div className="team-member-controls">
                        <div className="field team-role-select">
                          <label htmlFor={`${prefix}-role-${member.id}`}>Ubah peran</label>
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
                        >
                          Cabut akses
                        </button>
                      </div>
                    ) : null}

                    {isOnlyActiveAdmin ? (
                      <p className="field-hint">
                        Minimal harus ada satu Ketua / Admin aktif pada masjid ini.
                      </p>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </section>

          <section className="panel" aria-label="Riwayat tautan undangan">
            <h3>Tautan Undangan ({String(invites.length)})</h3>
            {invites.length === 0 ? (
              <p className="muted">Belum ada undangan yang dibuat.</p>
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
                        <span className="hub-row-sub">
                          Berlaku s.d. {formatDateTime(invite.expiresAt, timeZone)}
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
                        >
                          Cabut
                        </button>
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
          title="Cabut Akses Pengurus?"
          confirmLabel="Cabut akses"
          destructive
          onConfirm={() => {
            void handleConfirmRevokeMember();
          }}
          onCancel={() => {
            setRevokeMemberTarget(null);
          }}
        >
          <p>
            Pengurus <strong>{revokeMemberTarget.name}</strong> ({revokeMemberTarget.email})
            tidak akan bisa membuka atau mencatat data masjid ini lagi.
          </p>
        </ConfirmDialog>
      ) : null}

      {revokeInviteTarget !== null ? (
        <ConfirmDialog
          title="Cabut Tautan Undangan?"
          confirmLabel="Cabut tautan"
          destructive
          onConfirm={() => {
            void handleConfirmRevokeInvite();
          }}
          onCancel={() => {
            setRevokeInviteTarget(null);
          }}
        >
          <p>
            Tautan undangan peran <strong>{formatRoleLabel(revokeInviteTarget.role)}</strong>{' '}
            akan dinonaktifkan dan tidak bisa digunakan lagi.
          </p>
        </ConfirmDialog>
      ) : null}

      {copyFallbackText !== null ? (
        <CopyFallbackModal
          title="Salin Tautan Undangan"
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
