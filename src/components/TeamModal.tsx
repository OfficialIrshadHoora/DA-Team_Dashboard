import React, { useState } from 'react';
import {
  Check,
  Copy,
  Mail,
  RefreshCw,
  Send,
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
  formatTimestamp,
  getEffectiveInvitationStatus,
  getInitials,
  ROLE_META,
  SELECTABLE_TEAM_ROLES,
} from '../utils/taskHelpers';

interface TeamModalProps {
  isOpen: boolean;
  members: TeamMember[];
  invitations: TeamInvitation[];
  isAdmin: boolean;
  onClose: () => void;
  onCreateAndSendInvitation: (input: {
    name: string;
    designation: string;
    email: string;
    role: SelectableTeamRole;
  }) => Promise<{
    invitation: TeamInvitation;
    inviteUrl: string;
    emailResult: { sent: boolean; configured: boolean; message: string };
  }>;
  onResendInvitation: (invite: TeamInvitation) => Promise<{
    sent: boolean;
    configured: boolean;
    message: string;
  }>;
  onRevokeInvitation: (invite: TeamInvitation) => Promise<void>;
  onUpdateRole: (
    member: TeamMember,
    role: SelectableTeamRole
  ) => Promise<void>;
  onRemoveMember: (memberId: string) => Promise<void>;
}

const INVITE_STATUS_STYLES: Record<string, string> = {
  pending: 'text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800',
  sent: 'text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/40 border-blue-200 dark:border-blue-800',
  accepted: 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800',
  expired: 'text-slate-600 dark:text-slate-400 bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700',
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
  onClose,
  onCreateAndSendInvitation,
  onResendInvitation,
  onRevokeInvitation,
  onUpdateRole,
  onRemoveMember,
}) => {
  const [name, setName] = useState('');
  const [designation, setDesignation] = useState('');
  const [role, setRole] = useState<SelectableTeamRole>('resource');
  const [email, setEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [lastCreatedBanner, setLastCreatedBanner] = useState<{
    inviteUrl: string;
    sent: boolean;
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
    if (!name.trim() || !email.trim()) return;
    setSubmitting(true);
    setLastCreatedBanner(null);
    try {
      const result = await onCreateAndSendInvitation({
        name: name.trim(),
        designation: designation.trim() || 'Data Analyst',
        email: email.trim().toLowerCase(),
        role,
      });
      setLastCreatedBanner({
        inviteUrl: result.inviteUrl,
        sent: result.emailResult.sent,
        message: result.emailResult.message,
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
              Invite members as Resource, Manager, or Director via single-use, email-verified links.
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
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                <input
                  type="email"
                  required
                  maxLength={200}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Enter work email address"
                  className="flex-1 px-3 py-2 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-md focus:border-yellow-500 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 font-semibold text-slate-950 bg-yellow-400 hover:bg-yellow-300 rounded-md transition-colors whitespace-nowrap disabled:opacity-60 cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{submitting ? 'Creating...' : 'Send Invitation'}</span>
                </button>
              </div>

              {lastCreatedBanner && (
                <div
                  className={`p-3 rounded-lg border text-xs space-y-2 ${
                    lastCreatedBanner.sent
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
                      : 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200'
                  }`}
                >
                  <div className="flex items-start gap-2">
                    <Mail className="w-4 h-4 shrink-0 mt-0.5" />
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
                  const status = getEffectiveInvitationStatus(inv);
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
                            {status}
                          </span>
                        </div>
                        <div className="text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          {inv.email} · {ROLE_META[inv.role]?.label} · Expires{' '}
                          {formatTimestamp(inv.expiresAtMs)}
                        </div>
                      </div>

                      {isOpenInvite && (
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
                                const res = await onResendInvitation(inv);
                                setLastCreatedBanner({
                                  inviteUrl,
                                  sent: res.sent,
                                  message: res.message,
                                });
                              } finally {
                                setBusyToken(null);
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded disabled:opacity-50 cursor-pointer"
                            title="Attempt email delivery"
                          >
                            <RefreshCw className="w-3 h-3" />
                            <span>Resend</span>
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
                const effectiveSelectRole: SelectableTeamRole =
                  m.role === 'manager' || m.role === 'director'
                    ? m.role
                    : 'resource';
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
                          {m.name}{' '}
                          <span className="text-xs font-normal text-slate-500 dark:text-slate-400">
                            · {ROLE_META[m.role]?.label || 'Resource'}
                          </span>
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                          {m.designation}
                          {m.email ? ` · ${m.email}` : ''}
                          {!m.linkedUid && m.role !== 'admin' ? ' · Awaiting activation' : ''}
                        </div>
                      </div>
                    </div>
                    {isAdmin && m.role !== 'admin' && (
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
