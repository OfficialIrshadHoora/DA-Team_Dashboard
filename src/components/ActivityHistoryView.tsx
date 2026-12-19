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
  isSuperAdmin?: boolean;
  onDeleteLogs?: (logIds: string[]) => Promise<void>;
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
  isSuperAdmin = false,
  onDeleteLogs,
  onClearHistory,
  onResetWorkspace,
}) => {
  const [category, setCategory] = useState<CategoryFilter>('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [confirmMode, setConfirmMode] = useState<
    'none' | 'single' | 'selected' | 'history' | 'fresh'
  >('none');
  const [pendingDeleteIds, setPendingDeleteIds] = useState<string[]>([]);
  const [busyAction, setBusyAction] = useState(false);

  const canDeleteHistory = Boolean(isAdmin && isSuperAdmin);

  useEffect(() => {
    const validIds = new Set(logs.map((l) => l.id));
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      const next = new Set<string>();
      prev.forEach((id) => {
        if (validIds.has(id)) next.add(id);
      });
      return next.size === prev.size ? prev : next;
    });
  }, [logs]);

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
  const pageLogIds = pageLogs.map((l) => l.id);
  const allPageSelected =
    pageLogIds.length > 0 && pageLogIds.every((id) => selectedIds.has(id));
  const somePageSelected = pageLogIds.some((id) => selectedIds.has(id));
  const singleTargetLog =
    confirmMode === 'single' && pendingDeleteIds.length === 1
      ? logs.find((l) => l.id === pendingDeleteIds[0]) || null
      : null;

  const toggleSelectOne = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectPage = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allPageSelected) {
        pageLogIds.forEach((id) => next.delete(id));
      } else {
        pageLogIds.forEach((id) => next.add(id));
      }
      return next;
    });
  };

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
            <span>{canDeleteHistory ? 'Super Admin Delete' : 'Admin View Only'}</span>
          </div>
          {canDeleteHistory &&
            onDeleteLogs &&
            selectedIds.size > 0 &&
            confirmMode === 'none' && (
              <button
                type="button"
                onClick={() => {
                  setPendingDeleteIds(Array.from(selectedIds));
                  setConfirmMode('selected');
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-md transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete Selected ({selectedIds.size})</span>
              </button>
            )}
          {canDeleteHistory && onClearHistory && logs.length > 0 && confirmMode === 'none' && (
            <button
              type="button"
              onClick={() => {
                setPendingDeleteIds([]);
                setConfirmMode('history');
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-md hover:bg-red-100 dark:hover:bg-red-900/50 transition-colors cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear All</span>
            </button>
          )}
          {canDeleteHistory && onResetWorkspace && confirmMode === 'none' && (
            <button
              type="button"
              onClick={() => {
                setPendingDeleteIds([]);
                setConfirmMode('fresh');
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Start Fresh</span>
            </button>
          )}
        </div>
      </div>

      {canDeleteHistory && confirmMode !== 'none' && (
        <div className="p-4 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5 text-xs text-red-900 dark:text-red-200 max-w-2xl">
            <div className="font-semibold text-sm">
              {confirmMode === 'single'
                ? `Delete activity record ${
                    singleTargetLog
                      ? `"${singleTargetLog.taskCode} · ${ACTION_LABELS[singleTargetLog.action] || singleTargetLog.action}"`
                      : ''
                  }?`
                : confirmMode === 'selected'
                  ? `Delete ${pendingDeleteIds.length} selected activity history record(s)?`
                  : confirmMode === 'history'
                    ? `Clear all ${logs.length} activity history record(s)?`
                    : 'Reset workspace for a fresh presentation?'}
            </div>
            <p className="text-red-800/90 dark:text-red-300/90">
              {confirmMode === 'single' || confirmMode === 'selected'
                ? 'Only the chosen record(s) will be permanently deleted. Other history records, active tasks, and team members remain intact.'
                : confirmMode === 'history'
                  ? 'This permanently removes all activity history logs while keeping active tasks and team members intact.'
                  : 'This permanently clears all tasks, activity history logs, notifications, incoming requests, sync logs, and closed invitations while keeping your team members and TAT settings intact.'}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={busyAction}
              onClick={() => {
                setConfirmMode('none');
                setPendingDeleteIds([]);
              }}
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
                  if (
                    (confirmMode === 'single' || confirmMode === 'selected') &&
                    onDeleteLogs &&
                    pendingDeleteIds.length > 0
                  ) {
                    await onDeleteLogs(pendingDeleteIds);
                    setSelectedIds((prev) => {
                      const next = new Set(prev);
                      pendingDeleteIds.forEach((id) => next.delete(id));
                      return next;
                    });
                  } else if (confirmMode === 'history' && onClearHistory) {
                    await onClearHistory();
                    setSelectedIds(new Set());
                  } else if (confirmMode === 'fresh' && onResetWorkspace) {
                    await onResetWorkspace();
                    setSelectedIds(new Set());
                  }
                  setPendingDeleteIds([]);
                  setConfirmMode('none');
                } finally {
                  setBusyAction(false);
                }
              }}
              className="px-3.5 py-1.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-md transition-colors disabled:opacity-60 cursor-pointer"
            >
              {busyAction
                ? 'Deleting...'
                : confirmMode === 'single'
                  ? 'Confirm Delete'
                  : confirmMode === 'selected'
                    ? `Delete ${pendingDeleteIds.length} Record(s)`
                    : confirmMode === 'history'
                      ? 'Confirm Clear All'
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
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/90 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3 text-sm font-semibold text-slate-900 dark:text-slate-100">
            {canDeleteHistory && onDeleteLogs && pageLogs.length > 0 && (
              <input
                type="checkbox"
                checked={allPageSelected}
                ref={(el) => {
                  if (el) el.indeterminate = !allPageSelected && somePageSelected;
                }}
                onChange={toggleSelectPage}
                aria-label="Select all records on this page"
                className="w-4 h-4 rounded border-slate-300 dark:border-slate-600 accent-yellow-500 cursor-pointer"
              />
            )}
            <div className="flex items-center gap-2">
              <History className="w-4 h-4 text-slate-500 dark:text-slate-400" />
              <span>Audit Records</span>
            </div>
          </div>
          <div className="flex items-center gap-3">
            {canDeleteHistory && selectedIds.size > 0 && (
              <div className="flex items-center gap-2 text-xs">
                <span className="font-medium text-amber-700 dark:text-yellow-400 tabular-nums">
                  {selectedIds.size} selected
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedIds(new Set())}
                  className="text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 underline cursor-pointer"
                >
                  Clear selection
                </button>
              </div>
            )}
            <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {filtered.length} record(s)
            </span>
          </div>
        </div>

        {pageLogs.length === 0 ? (
          <div className="px-6 py-12 text-center text-sm text-slate-500 dark:text-slate-400">
            No audit records match the current filter.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {pageLogs.map((log) => {
              const isSelected = selectedIds.has(log.id);
              return (
                <div
                  key={log.id}
                  className={`px-4 py-3 flex items-start sm:items-center justify-between gap-3 transition-colors ${
                    isSelected
                      ? 'bg-amber-50/60 dark:bg-yellow-500/10'
                      : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/30'
                  }`}
                >
                  {canDeleteHistory && onDeleteLogs && (
                    <div className="pt-0.5 sm:pt-0 shrink-0">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleSelectOne(log.id)}
                        aria-label={`Select record ${log.taskCode} ${ACTION_LABELS[log.action] || log.action}`}
                        className="w-4 h-4 rounded border-slate-300 dark:border-slate-600 accent-yellow-500 cursor-pointer"
                      />
                    </div>
                  )}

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

                  <div className="flex items-center gap-3 shrink-0">
                    <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {formatTimestamp(log.timestampMs)}
                    </span>
                    {canDeleteHistory && onDeleteLogs && (
                      <button
                        type="button"
                        onClick={() => {
                          setPendingDeleteIds([log.id]);
                          setConfirmMode('single');
                        }}
                        title="Delete this record"
                        aria-label={`Delete record ${log.taskCode}`}
                        className="p-1.5 text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-md transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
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
