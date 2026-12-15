import React, { useState } from 'react';
import { Check, Copy, Plus, UserPlus } from 'lucide-react';
import { TaskItem, TeamInvitation, TeamMember } from '../types';
import {
  computeStageCounts,
  formatDeadline,
  getInitials,
  isOperationalResourceMember,
  isSuperAdminEmail,
  PRIMARY_ADMIN_MEMBER_ID,
  ROLE_META,
  sortTasks,
} from '../utils/taskHelpers';
import { buildInviteUrl } from './TeamModal';

interface TeamOverviewProps {
  members: TeamMember[];
  invitations: TeamInvitation[];
  tasks: TaskItem[];
  isAdmin: boolean;
  onFilterMember: (memberId: string) => void;
  onManageTeam: () => void;
  onApproveClaimedInvitation?: (invite: TeamInvitation) => Promise<void>;
}

export const TeamOverview: React.FC<TeamOverviewProps> = ({
  members,
  invitations,
  tasks,
  isAdmin,
  onFilterMember,
  onManageTeam,
  onApproveClaimedInvitation,
}) => {
  const [copiedToken, setCopiedToken] = useState<string | null>(null);
  const [approvingToken, setApprovingToken] = useState<string | null>(null);
  const officialTasks = tasks.filter(
    (t) =>
      t.status !== 'pending_approval' &&
      t.status !== 'rejected' &&
      t.status !== 'cancelled' &&
      t.assigneeId.trim().length > 0
  );
  const openInvites = invitations.filter(
    (inv) =>
      inv.status === 'claimed' ||
      inv.status === 'pending' ||
      inv.status === 'sent'
  );

  const handleCopyInvite = async (token: string) => {
    try {
      await navigator.clipboard.writeText(buildInviteUrl(token));
      setCopiedToken(token);
      window.setTimeout(() => {
        setCopiedToken((cur) => (cur === token ? null : cur));
      }, 2000);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
            Hoora DA Team Directory
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            Active Hoora Data Analytics team directory, designations, and live task workload.
          </p>
        </div>
        {isAdmin && (
          <button
            type="button"
            onClick={onManageTeam}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm font-semibold text-slate-950 bg-yellow-400 hover:bg-yellow-300 rounded-md transition-colors whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Invite &amp; Manage Team</span>
          </button>
        )}
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/90 text-xs font-semibold text-slate-500 dark:text-slate-400">
                <th className="py-2.5 px-4">Member</th>
                <th className="py-2.5 px-3 whitespace-nowrap">Access</th>
                <th className="py-2.5 px-3 whitespace-nowrap">Account</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Total</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Allotted</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">In Progress</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Completed</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">TAT Breached</th>
                <th className="py-2.5 px-4 min-w-[200px]">Next Upcoming TAT</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
              {members.length === 0 ? (
                <tr>
                  <td
                    colSpan={9}
                    className="py-10 px-4 text-center text-sm text-slate-500 dark:text-slate-400"
                  >
                    No team members registered yet. Invite members via Team Access.
                  </td>
                </tr>
              ) : (
                members.map((member) => {
                  const isResource = isOperationalResourceMember(member);
                  const mine = isResource
                    ? officialTasks.filter((t) => t.assigneeId === member.id)
                    : [];
                  const stages = computeStageCounts(mine, Date.now());
                  const nextOpen = isResource
                    ? sortTasks(
                        mine.filter((t) => t.status !== 'completed'),
                        Date.now()
                      )[0]
                    : undefined;

                  return (
                    <tr
                      key={member.id}
                      className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="py-2.5 px-4 align-middle">
                        {isResource ? (
                          <button
                            type="button"
                            onClick={() => onFilterMember(member.id)}
                            className="flex items-center gap-2.5 text-left group cursor-pointer"
                          >
                            <span className="w-7 h-7 rounded bg-yellow-100 dark:bg-yellow-400/20 border border-yellow-300/70 dark:border-yellow-500/30 text-slate-900 dark:text-yellow-300 text-xs font-semibold flex items-center justify-center shrink-0">
                              {getInitials(member.name)}
                            </span>
                            <div>
                              <div className="font-medium text-slate-900 dark:text-slate-100 group-hover:underline">
                                {member.name}
                              </div>
                              <div className="text-xs text-slate-500 dark:text-slate-400">
                                {member.designation}
                                {isAdmin &&
                                member.id !== PRIMARY_ADMIN_MEMBER_ID &&
                                member.email &&
                                !isSuperAdminEmail(member.email)
                                  ? ` · ${member.email}`
                                  : ''}
                              </div>
                            </div>
                          </button>
                        ) : (
                          <div className="flex items-center gap-2.5 text-left">
                            <span className="w-7 h-7 rounded bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 text-xs font-semibold flex items-center justify-center shrink-0">
                              {getInitials(member.name)}
                            </span>
                            <div>
                              <div className="font-medium text-slate-900 dark:text-slate-100">
                                {member.name}
                              </div>
                              <div className="text-xs text-slate-500 dark:text-slate-400">
                                {member.designation}
                                {isAdmin &&
                                member.id !== PRIMARY_ADMIN_MEMBER_ID &&
                                member.email &&
                                !isSuperAdminEmail(member.email)
                                  ? ` · ${member.email}`
                                  : ''}
                              </div>
                            </div>
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-xs font-medium text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {member.id === PRIMARY_ADMIN_MEMBER_ID
                          ? 'Super Admin'
                          : member.role === 'admin'
                            ? 'Admin'
                            : 'Resource'}
                      </td>
                      <td className="py-2.5 px-3 text-xs whitespace-nowrap">
                        {member.linkedUid ? (
                          <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                            Active
                          </span>
                        ) : (
                          <span className="text-amber-700 dark:text-amber-400 font-medium">
                            Invited
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums font-medium text-slate-900 dark:text-slate-100">
                        {isResource ? stages.officialTotal : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums text-blue-700 dark:text-blue-400">
                        {isResource ? stages.allotted : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums font-medium text-amber-700 dark:text-amber-400">
                        {isResource ? stages.in_progress : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums font-medium text-emerald-700 dark:text-emerald-400">
                        {isResource ? stages.completed : '—'}
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right tabular-nums font-medium ${
                          isResource && stages.tat_breached > 0
                            ? 'text-red-600 dark:text-red-400'
                            : 'text-slate-400 dark:text-slate-500'
                        }`}
                      >
                        {isResource ? stages.tat_breached : '—'}
                      </td>
                      <td className="py-2.5 px-4 align-middle text-xs sm:text-sm text-slate-600 dark:text-slate-400">
                        {!isResource ? (
                          <span className="text-xs text-slate-400 dark:text-slate-500">
                            {member.id === PRIMARY_ADMIN_MEMBER_ID
                              ? 'Super Admin'
                              : !member.active
                                ? 'Awaiting activation'
                                : '—'}
                          </span>
                        ) : nextOpen ? (
                          <span className="truncate block max-w-[240px]">
                            {nextOpen.title}{' '}
                            <span className="text-xs text-slate-400 dark:text-slate-500 tabular-nums">
                              · {formatDeadline(nextOpen.tatDeadlineMs)}
                            </span>
                          </span>
                        ) : (
                          <span className="text-slate-400 dark:text-slate-500">
                            All clear
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {isAdmin && openInvites.length > 0 && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xs">
          <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/90 flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              <UserPlus className="w-3.5 h-3.5" />
              <span>Pending Invitations ({openInvites.length})</span>
            </div>
            <button
              type="button"
              onClick={onManageTeam}
              className="text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
            >
              Manage all
            </button>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {openInvites.map((inv) => {
              const isClaimed = inv.status === 'claimed';
              return (
                <div
                  key={inv.token}
                  className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div>
                    <span className="font-medium text-slate-900 dark:text-slate-100">
                      {inv.name}
                    </span>{' '}
                    <span className="text-slate-500 dark:text-slate-400">
                      {inv.email
                        ? !isSuperAdminEmail(inv.email)
                          ? `(${inv.email}) · `
                          : ''
                        : '(Approval link) · '}
                      {ROLE_META[inv.role]?.label} ·{' '}
                      <span className="capitalize">
                        {isClaimed ? 'Awaiting Approval' : inv.status}
                      </span>
                    </span>
                  </div>
                  {isClaimed && onApproveClaimedInvitation ? (
                    <button
                      type="button"
                      disabled={approvingToken === inv.token}
                      onClick={async () => {
                        setApprovingToken(inv.token);
                        try {
                          await onApproveClaimedInvitation(inv);
                        } finally {
                          setApprovingToken(null);
                        }
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 font-semibold bg-yellow-400 hover:bg-yellow-300 text-slate-950 rounded disabled:opacity-50 cursor-pointer"
                    >
                      <Check className="w-3 h-3" />
                      <span>
                        {approvingToken === inv.token ? 'Approving...' : 'Approve'}
                      </span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleCopyInvite(inv.token)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 rounded hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer"
                    >
                      {copiedToken === inv.token ? (
                        <Check className="w-3 h-3 text-emerald-600" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      <span>
                        {copiedToken === inv.token ? 'Copied' : 'Copy Invite Link'}
                      </span>
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
