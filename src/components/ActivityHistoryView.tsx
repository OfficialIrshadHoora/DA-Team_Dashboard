import React, { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, History, RotateCcw, Search, Shield, Trash2 } from 'lucide-react';
import { AuditAction, TaskAuditLog, TeamMember } from '../types';
import {
  formatTimestamp,
  resolveHistoricalMemberName,
  ROLE_META,
} from '../utils/taskHelpers';

interface ActivityHistoryViewProps {
  logs: TaskAuditLog[];
  members?: TeamMember[];
  isAdmin?: boolean;
  onClearHistory?: () => Promise<void>;
  onResetWorkspace?: () => Promise<void>;
}

const PAGE_SIZE = 25;

const ACTION_LABELS: Record<AuditAction, string> = {
  created_direct: 'Task Created / Assigned',
  submitted_for_approval: 'Assignment Requested',
  approved: 'Approved by Admin',
  rejected: 'Rejected by Admin',
  status_changed: 'Status Changed',
  task_completed: 'Task Completed',
  deadline_changed: 'Deadline Changed',
  reassigned: 'Task Reassigned',
  cancelled: 'Cancelled / Withdrawn',
  imported: 'Imported from Integration',
  member_added: 'Member Invited / Added',
  role_changed: 'Access Updated',
  member_removed: 'Member Removed',
};

type CategoryFilter =
  | 'all'
  | 'tasks'
  | 'approvals'
  | 'status'
  | 'deadlines'
  | 'team';

export const ActivityHistoryView: React.FC<ActivityHistoryViewProps> = ({
  logs,
  members = [],
  isAdmin = false,
  onClearHistory,
  onResetWorkspace,
}) => {
  const [category, setCategory] = useState<CategoryFilter>('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [confirmMode, setConfirmMode] = useState<'none' | 'history' | 'fresh'>('none');
  const [busyAction, setBusyAction] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return logs.filter((l) => {
      if (category === 'tasks') {
        if (l.action !== 'created_direct' && l.action !== 'reassigned' && l.action !== 'imported') {
          return false;
        }
      } else if (category === 'approvals') {
        if (
          l.action !== 'submitted_for_approval' &&
          l.action !== 'approved' &&
          l.action !== 'rejected'
        ) {
          return false;
        }
      } else if (category === 'status') {
        if (
          l.action !== 'status_changed' &&
          l.action !== 'task_completed' &&
          l.action !== 'cancelled'
        ) {
          return false;
        }
      } else if (category === 'deadlines') {
        if (l.action !== 'deadline_changed') return false;
      } else if (category === 'team') {
        if (
          l.action !== 'member_added' &&
          l.action !== 'role_changed' &&
          l.action !== 'member_removed'
        ) {
          return false;
        }
      }

      if (!q) return true;
      const actorDisplay = resolveHistoricalMemberName(
        l.actorMemberId,
        l.actorName,
        members
      );
      const targetDisplay = l.intendedAssigneeName
        ? resolveHistoricalMemberName(
            l.intendedAssigneeId,
            l.intendedAssigneeName,
            members
          )
        : '';
      return (
        l.taskCode.toLowerCase().includes(q) ||
        l.taskTitle.toLowerCase().includes(q) ||
        actorDisplay.toLowerCase().includes(q) ||
        targetDisplay.toLowerCase().includes(q) ||
        l.note.toLowerCase().includes(q)
      );
    });
  }, [logs, members, category, search]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));

  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const startIndex = (page - 1) * PAGE_SIZE;
  const pageLogs = filtered.slice(startIndex, startIndex + PAGE_SIZE);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
            Activity History
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Admin-only log of task creations, assignments, approvals, status updates, deadlines, completions, and team access changes.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 mr-1">
            <Shield className="w-3.5 h-3.5" />
            <span>Admin Only</span>
          </div>
          {isAdmin && onClearHistory && logs.length > 0 && confirmMode === 'none' && (
            <button
              type="button"
              onClick={() => setConfirmMode('history')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-md hover:bg-red-100 dark:hover:bg-red-900/50 transition-colors cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear History</span>
            </button>
          )}
          {isAdmin && onResetWorkspace && confirmMode === 'none' && (
            <button
              type="button"
              onClick={() => setConfirmMode('fresh')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Start Fresh</span>
            </button>
          )}
        </div>
      </div>

      {confirmMode !== 'none' && (
        <div className="p-4 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5 text-xs text-red-900 dark:text-red-200 max-w-2xl">
            <div className="font-semibold text-sm">
              {confirmMode === 'history'
                ? `Clear all ${logs.length} activity history record(s)?`
                : 'Reset workspace for a fresh presentation?'}
            </div>
            <p className="text-red-800/90 dark:text-red-300/90">
              {confirmMode === 'history'
                ? 'This permanently removes all activity history logs while keeping active tasks and team members intact.'
                : 'This permanently clears all tasks, activity history logs, notifications, incoming requests, sync logs, and closed invitations while keeping your team members and TAT settings intact.'}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={busyAction}
              onClick={() => setConfirmMode('none')}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busyAction}
              onClick={async () => {
                setBusyAction(true);
                try {
                  if (confirmMode === 'history' && onClearHistory) {
                    await onClearHistory();
                  } else if (confirmMode === 'fresh' && onResetWorkspace) {
                    await onResetWorkspace();
                  }
                  setConfirmMode('none');
                } finally {
                  setBusyAction(false);
                }
              }}
              className="px-3.5 py-1.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-md transition-colors disabled:opacity-60 cursor-pointer"
            >
              {busyAction
                ? 'Clearing...'
                : confirmMode === 'history'
                  ? 'Confirm Clear History'
                  : 'Confirm Fresh Reset'}
            </button>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-800 rounded-lg">
          {(
            [
              ['all', 'All Events'],
              ['tasks', 'Tasks & Assignments'],
              ['approvals', 'Approvals'],
              ['status', 'Status & Completion'],
              ['deadlines', 'Deadlines'],
              ['team', 'Team & Roles'],
            ] as Array<[CategoryFilter, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setCategory(id);
                setPage(1);
              }}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                category === id
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs font-semibold'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search actor, task, or change..."
            className="pl-9 pr-3 py-1.5 text-sm bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-800 rounded-md w-60 focus:border-yellow-500 focus:outline-none"
          />
        </div>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xs">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/90 flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
            <History className="w-4 h-4 text-slate-500 dark:text-slate-400" />
            <span>Audit Records</span>
          </div>
          <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {filtered.length} record(s)
          </span>
        </div>

        {pageLogs.length === 0 ? (
          <div className="px-6 py-12 text-center text-sm text-slate-500 dark:text-slate-400">
            No audit records match the current filter.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {pageLogs.map((log) => (
              <div
                key={log.id}
                className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors"
              >
                <div className="space-y-0.5 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-mono text-slate-400 dark:text-slate-500 tabular-nums">
                      {log.taskCode}
                    </span>
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {ACTION_LABELS[log.action] || log.action}
                    </span>
                    <span className="text-slate-400">·</span>
                    <span className="text-slate-700 dark:text-slate-300 font-medium truncate">
                      {log.taskTitle}
                    </span>
                  </div>
                  <div className="text-xs text-slate-600 dark:text-slate-400">
                    {log.note}
                  </div>
                  <div className="text-[11px] text-slate-400 dark:text-slate-500 flex flex-wrap items-center gap-2">
                    <span>
                      User:{' '}
                      <strong className="text-slate-600 dark:text-slate-300">
                        {resolveHistoricalMemberName(
                          log.actorMemberId,
                          log.actorName,
                          members
                        )}
                      </strong>{' '}
                      ({ROLE_META[log.actorRole]?.label || log.actorRole})
                    </span>
                    {(log.intendedAssigneeId || log.intendedAssigneeName) && (
                      <span>
                        · Target:{' '}
                        {resolveHistoricalMemberName(
                          log.intendedAssigneeId,
                          log.intendedAssigneeName,
                          members
                        )}
                      </span>
                    )}
                    {(log.fromStatus || log.toStatus) && (
                      <span>
                        · Change: {log.fromStatus || '—'} → {log.toStatus || '—'}
                      </span>
                    )}
                  </div>
                </div>

                <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                  {formatTimestamp(log.timestampMs)}
                </div>
              </div>
            ))}
          </div>
        )}

        {totalPages > 1 && (
          <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
            <span className="tabular-nums">
              Showing {startIndex + 1}–{Math.min(startIndex + PAGE_SIZE, filtered.length)} of{' '}
              {filtered.length}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 px-2.5 py-1 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-45 cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>Prev</span>
              </button>
              <span className="px-2 font-medium text-slate-800 dark:text-slate-200 tabular-nums">
                Page {page} / {totalPages}
              </span>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="inline-flex items-center gap-1 px-2.5 py-1 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-45 cursor-pointer"
              >
                <span>Next</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
