import React, { useState } from 'react';
import {
  Check,
  Copy,
  Link2,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import {
  SelectableTeamRole,
  TeamInvitation,
  TeamMember,
} from '../types';
import {
  getInitials,
  isSuperAdminEmail,
  isValidEmail,
  PRIMARY_ADMIN_MEMBER_ID,
  ROLE_META,
  SELECTABLE_TEAM_ROLES,
} from '../utils/taskHelpers';

interface TeamModalProps {
  isOpen: boolean;
  members: TeamMember[];
  invitations: TeamInvitation[];
  isAdmin: boolean;
  currentMemberId: string;
  currentUserUid: string;
  onClose: () => void;
  onCreateInvitation: (input: {
    name: string;
    designation: string;
    email: string;
    role: SelectableTeamRole;
  }) => Promise<{
    invitation: TeamInvitation;
    inviteUrl: string;
  }>;
  onRevokeInvitation: (invite: TeamInvitation) => Promise<void>;
  onApproveClaimedInvitation: (invite: TeamInvitation) => Promise<void>;
  onUpdateRole: (
    member: TeamMember,
    role: SelectableTeamRole
  ) => Promise<void>;
  onRemoveMember: (memberId: string) => Promise<void>;
}

const INVITE_STATUS_STYLES: Record<string, string> = {
  pending: 'text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800',
  sent: 'text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/40 border-blue-200 dark:border-blue-800',
  claimed: 'text-amber-800 dark:text-yellow-300 bg-yellow-50 dark:bg-yellow-400/15 border-yellow-300 dark:border-yellow-500/40',
  accepted: 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800',
  revoked: 'text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900',
};

export function buildInviteUrl(token: string): string {
  const origin =
    typeof window !== 'undefined' ? window.location.origin : '';
  return `${origin}/?invite=${encodeURIComponent(token)}`;
}

export const TeamModal: React.FC<TeamModalProps> = ({
  isOpen,
  members,
  invitations,
  isAdmin,
  currentMemberId,
  currentUserUid,
  onClose,
  onCreateInvitation,
  onRevokeInvitation,
  onApproveClaimedInvitation,
  onUpdateRole,
  onRemoveMember,
}) => {
  const [name, setName] = useState('');
  const [designation, setDesignation] = useState('');
  const [role, setRole] = useState<SelectableTeamRole>('resource');
  const [email, setEmail] = useState('');
  const [emailError, setEmailError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [lastCreatedBanner, setLastCreatedBanner] = useState<{
    inviteUrl: string;
    message: string;
  } | null>(null);
  const [copiedToken, setCopiedToken] = useState<string | null>(null);
  const [busyToken, setBusyToken] = useState<string | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleCopy = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedToken(key);
      window.setTimeout(() => {
        setCopiedToken((cur) => (cur === key ? null : cur));
      }, 2200);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim().toLowerCase();
    const cleanDesignation = designation.trim() || 'Data Analyst';
    if (!name.trim()) return;
    if (cleanEmail && !isValidEmail(cleanEmail)) {
      setEmailError('Enter a valid email address, or leave it blank for an approval link.');
      return;
    }
    if (cleanEmail && isSuperAdminEmail(cleanEmail)) {
      setEmailError('This email address is reserved for the Super Admin account.');
      return;
    }
    if (/super\s*admin/i.test(cleanDesignation)) {
      setEmailError('There can only be one Super Admin in the workspace.');
      return;
    }
    setEmailError(null);
    setSubmitting(true);
    setLastCreatedBanner(null);
    try {
      const result = await onCreateInvitation({
        name: name.trim(),
        designation: cleanDesignation,
        email: cleanEmail,
        role,
      });
      setLastCreatedBanner({
        inviteUrl: result.inviteUrl,
        message: result.invitation.email
          ? `Invite link ready for ${result.invitation.name} (${result.invitation.email}). Copy and share it directly.`
          : `Approval link ready for ${result.invitation.name}. Share it directly — once they sign in with Google to claim it, click Approve below.`,
      });
      setName('');
      setDesignation('');
      setRole('resource');
      setEmail('');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-[1px]">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-2xl overflow-hidden shadow-xl max-h-[90vh] flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0">
          <div>
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Team Access &amp; Invitations
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Invite members with Admin or Resource access via single-use, email-verified links.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded cursor-pointer"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5 text-sm overflow-y-auto">
          {isAdmin && (
            <form
              onSubmit={handleSubmit}
              className="space-y-3 pb-4 border-b border-slate-200 dark:border-slate-800"
            >
              <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Invite New Team Member
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <input
                  type="text"
                  required
                  maxLength={100}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Enter full name"
                  className="px-3 py-2 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-md focus:border-yellow-500 focus:outline-none"
                />
                <input
                  type="text"
                  maxLength={100}
                  value={designation}
                  onChange={(e) => setDesignation(e.target.value)}
                  placeholder="Designation (e.g. Data Analyst)"
                  className="px-3 py-2 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-md focus:border-yellow-500 focus:outline-none"
                />
                <select
                  value={role}
                  onChange={(e) =>
                    setRole(e.target.value as SelectableTeamRole)
                  }
                  aria-label="Member role"
                  className="px-3 py-2 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-md focus:border-yellow-500 focus:outline-none"
                >
                  {SELECTABLE_TEAM_ROLES.map((item) => (
                    <option key={item.value} value={item.value}>
                      {item.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                  <input
                    type="email"
                    maxLength={200}
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      if (emailError) setEmailError(null);
                    }}
                    placeholder="Google email (optional — leave blank for approval link)"
                    className={`flex-1 px-3 py-2 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border rounded-md focus:outline-none ${
                      emailError
                        ? 'border-red-500 focus:border-red-500'
                        : 'border-slate-300 dark:border-slate-700 focus:border-yellow-500'
                    }`}
                  />
                  <button
                    type="submit"
                    disabled={submitting}
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2 font-semibold text-slate-950 bg-yellow-400 hover:bg-yellow-300 rounded-md transition-colors whitespace-nowrap disabled:opacity-60 cursor-pointer"
                  >
                    <Link2 className="w-3.5 h-3.5" />
                    <span>{submitting ? 'Creating...' : 'Create Invite Link'}</span>
                  </button>
                </div>
                {emailError ? (
                  <p className="text-xs text-red-600 dark:text-red-400">{emailError}</p>
                ) : (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Enter a Google email for instant link access, or leave blank to create an approval link (employee signs in with Google, then you approve with 1 click).
                  </p>
                )}
              </div>

              {lastCreatedBanner && (
                <div className="p-3 rounded-lg border text-xs space-y-2 bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200">
                  <div className="flex items-start gap-2">
                    <Link2 className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{lastCreatedBanner.message}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      value={lastCreatedBanner.inviteUrl}
                      className="flex-1 px-2.5 py-1 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded text-slate-700 dark:text-slate-200"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopy(lastCreatedBanner.inviteUrl, 'banner')
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 font-semibold bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                    >
                      {copiedToken === 'banner' ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedToken === 'banner' ? 'Copied' : 'Copy Link'}</span>
                    </button>
                  </div>
                </div>
              )}
            </form>
          )}

          {isAdmin && invitations.length > 0 && (
            <div>
              <p className="text-xs font-semibold text-slate-600 dark:text-slate-400 mb-2">
                Invitations ({invitations.length})
              </p>
              <div className="max-h-48 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-md">
                {invitations.map((inv) => {
                  const status = inv.status === 'expired' ? 'pending' : inv.status;
                  const isClaimed = status === 'claimed';
                  const isOpenInvite = status === 'pending' || status === 'sent';
                  const inviteUrl = buildInviteUrl(inv.token);
                  const busy = busyToken === inv.token;
                  return (
                    <div
                      key={inv.token}
                      className="px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-slate-900 dark:text-slate-100 flex items-center gap-2">
                          <span className="truncate">{inv.name}</span>
                          <span
                            className={`px-1.5 py-0.5 text-[10px] font-semibold uppercase rounded border ${
                              INVITE_STATUS_STYLES[status] || ''
                            }`}
                          >
                            {isClaimed ? 'Awaiting Approval' : status}
                          </span>
                        </div>
                        <div className="text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          {inv.email
                            ? !isSuperAdminEmail(inv.email)
                              ? `${inv.email} · `
                              : ''
                            : 'Approval link · '}
                          {ROLE_META[inv.role]?.label}
                        </div>
                      </div>

                      {isClaimed ? (
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={async () => {
                              setBusyToken(inv.token);
                              try {
                                await onApproveClaimedInvitation(inv);
                              } finally {
                                setBusyToken(null);
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 font-semibold text-slate-950 bg-yellow-400 hover:bg-yellow-300 rounded disabled:opacity-50 cursor-pointer"
                            title="Approve workspace access for this Google account"
                          >
                            <Check className="w-3 h-3" />
                            <span>{busy ? 'Approving...' : 'Approve'}</span>
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={async () => {
                              setBusyToken(inv.token);
                              try {
                                await onRevokeInvitation(inv);
                              } finally {
                                setBusyToken(null);
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded disabled:opacity-50 cursor-pointer"
                            title="Decline and revoke invitation"
                          >
                            <XCircle className="w-3 h-3" />
                            <span>Decline</span>
                          </button>
                        </div>
                      ) : isOpenInvite && (
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => void handleCopy(inviteUrl, inv.token)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded cursor-pointer"
                            title="Copy unique invitation link"
                          >
                            {copiedToken === inv.token ? (
                              <Check className="w-3 h-3 text-emerald-600" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                            <span>
                              {copiedToken === inv.token ? 'Copied' : 'Copy Link'}
                            </span>
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={async () => {
                              setBusyToken(inv.token);
                              try {
                                await onRevokeInvitation(inv);
                              } finally {
                                setBusyToken(null);
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded disabled:opacity-50 cursor-pointer"
                            title="Revoke invitation"
                          >
                            <XCircle className="w-3 h-3" />
                            <span>Revoke</span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div>
            <p className="text-xs font-semibold text-slate-600 dark:text-slate-400 mb-2">
              Workspace Members ({members.length})
            </p>
            <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-md">
              {members.map((m) => {
                const confirming = confirmRemoveId === m.id;
                const removing = removingId === m.id;
                const isSuperAdmin = m.id === PRIMARY_ADMIN_MEMBER_ID;
                const isPrimaryOrSelf =
                  isSuperAdmin ||
                  m.id === currentMemberId ||
                  (Boolean(m.linkedUid) && m.linkedUid === currentUserUid);
                const effectiveSelectRole: SelectableTeamRole =
                  m.role === 'admin' ? 'admin' : 'resource';
                return (
                  <div
                    key={m.id}
                    className="px-3 py-2.5 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="w-7 h-7 rounded bg-yellow-100 dark:bg-yellow-400/20 border border-yellow-300/70 dark:border-yellow-500/30 text-slate-900 dark:text-yellow-300 text-xs font-semibold flex items-center justify-center shrink-0">
                        {getInitials(m.name)}
                      </span>
                      <div className="min-w-0">
                        <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                          {m.name}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                          {isSuperAdmin ? 'Super Admin' : m.designation}
                          {!isSuperAdmin && m.email && !isSuperAdminEmail(m.email)
                            ? ` · ${m.email}`
                            : ''}
                          {!m.linkedUid ? ' · Awaiting activation' : ''}
                        </div>
                      </div>
                    </div>
                    {isSuperAdmin ? (
                      <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 px-2 py-1 rounded bg-slate-100 dark:bg-slate-800 shrink-0">
                        Super Admin
                      </span>
                    ) : isAdmin && !isPrimaryOrSelf && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        {!confirming && (
                          <select
                            value={effectiveSelectRole}
                            onChange={(e) =>
                              onUpdateRole(
                                m,
                                e.target.value as SelectableTeamRole
                              )
                            }
                            aria-label={`Change role for ${m.name}`}
                            className="px-2 py-1 text-xs bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded focus:border-yellow-500 focus:outline-none"
                          >
                            {SELECTABLE_TEAM_ROLES.map((item) => (
                              <option key={item.value} value={item.value}>
                                {item.label}
                              </option>
                            ))}
                          </select>
                        )}
                        {confirming ? (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={removing}
                              onClick={async () => {
                                setRemovingId(m.id);
                                try {
                                  await onRemoveMember(m.id);
                                  setConfirmRemoveId(null);
                                } finally {
                                  setRemovingId(null);
                                }
                              }}
                              className="px-2.5 py-1 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded transition-colors disabled:opacity-60 cursor-pointer"
                            >
                              {removing ? 'Removing...' : 'Remove'}
                            </button>
                            <button
                              type="button"
                              disabled={removing}
                              onClick={() => setConfirmRemoveId(null)}
                              className="px-2 py-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white rounded hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmRemoveId(m.id)}
                            className="p-1.5 text-slate-400 hover:text-red-600 dark:hover:text-red-400 rounded hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors cursor-pointer"
                            aria-label={`Remove ${m.name}`}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 rounded-md hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors cursor-pointer"
            >
              Done
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
