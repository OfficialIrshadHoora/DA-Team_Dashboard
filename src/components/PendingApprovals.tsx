import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  History,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import { TaskItem, TaskPriority, TeamMember } from '../types';
import {
  formatDeadline,
  formatTimestamp,
  getInitials,
  getOperationalMembers,
  resolveHistoricalMemberName,
  ROLE_META,
  TASK_PRIORITY_META,
  TASK_STATUS_META,
  TASK_TYPE_META,
} from '../utils/taskHelpers';

interface PendingApprovalsProps {
  tasks: TaskItem[];
  members: TeamMember[];
  allMembers?: TeamMember[];
  isAdmin: boolean;
  canViewAll?: boolean;
  readOnly?: boolean;
  currentUserUid: string;
  onApprove: (
    task: TaskItem,
    override?: {
      assigneeId?: string;
      assigneeName?: string;
      priority?: TaskPriority;
    }
  ) => Promise<void>;
  onReject: (task: TaskItem, reason: string) => Promise<void>;
  onCancelPending: (task: TaskItem) => Promise<void>;
  onOpenAudit: (task: TaskItem) => void;
}

export const PendingApprovals: React.FC<PendingApprovalsProps> = ({
  tasks,
  members,
  allMembers,
  isAdmin,
  canViewAll = false,
  readOnly = false,
  currentUserUid,
  onApprove,
  onReject,
  onCancelPending,
  onOpenAudit,
}) => {
  const [rejectingTask, setRejectingTask] = useState<TaskItem | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [assigneeOverrides, setAssigneeOverrides] = useState<Record<string, string>>({});
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);

  const memberPool = allMembers || members;
  const hasWorkspaceVisibility = isAdmin || canViewAll;
  const operationalMembers = useMemo(() => getOperationalMembers(members), [members]);

  // Privacy & Workflow Guarantee:
  // Admin and Manager (read-only) see all approval requests; Supervisors/Resources only see requests they submitted
  // so intended assignees never see unapproved tasks before Admin review.
  const visibleApprovalTasks = useMemo(() => {
    return tasks
      .filter((t) => {
        const isApprovalWorkflowTask =
          t.status === 'pending_approval' ||
          t.approvalStatus === 'pending_approval' ||
          t.approvalStatus === 'approved' ||
          t.approvalStatus === 'rejected';
        if (!isApprovalWorkflowTask) return false;
        if (hasWorkspaceVisibility) return true;
        return t.requestedByUid === currentUserUid || t.createdByUid === currentUserUid;
      })
      .sort((a, b) => (b.submittedAtMs || b.createdAtMs) - (a.submittedAtMs || a.createdAtMs));
  }, [tasks, hasWorkspaceVisibility, currentUserUid]);

  const pendingList = visibleApprovalTasks.filter(
    (t) => t.status === 'pending_approval'
  );
  const historyList = visibleApprovalTasks.filter(
    (t) => t.status !== 'pending_approval'
  );

  const handleConfirmReject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectingTask) return;
    setBusyTaskId(rejectingTask.id);
    try {
      await onReject(rejectingTask, rejectionReason);
      setRejectingTask(null);
      setRejectionReason('');
    } finally {
      setBusyTaskId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
            {isAdmin
              ? 'Pending Task Assignment Approvals'
              : hasWorkspaceVisibility
                ? 'Task Assignment Approvals (View Only)'
                : 'My Assignment Requests'}
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {isAdmin
              ? 'No task assignment for another team member becomes active until approved here.'
              : hasWorkspaceVisibility
                ? 'Read-only visibility across all pending, approved, and rejected assignment requests.'
                : 'Track tasks you requested for team members. Assignees are notified only after Admin approval.'}
          </p>
        </div>
        <div className="text-xs font-semibold text-slate-600 dark:text-slate-300 tabular-nums">
          {pendingList.length} pending review
        </div>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xs">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/90 flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
            <ShieldCheck className="w-4 h-4 text-amber-600 dark:text-yellow-400" />
            <span>Awaiting Admin Review</span>
          </div>
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400 tabular-nums">
            {pendingList.length} request(s)
          </span>
        </div>

        {pendingList.length === 0 ? (
          <div className="px-6 py-12 text-center text-sm text-slate-500 dark:text-slate-400">
            {hasWorkspaceVisibility
              ? 'All assignment requests have been reviewed. No pending approvals right now.'
              : 'You have no assignment requests awaiting Admin approval.'}
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {pendingList.map((task) => {
              const fallbackOperationalId =
                operationalMembers.find((m) => m.id === task.intendedAssigneeId)?.id ||
                operationalMembers[0]?.id ||
                '';
              const selectedAssigneeId =
                assigneeOverrides[task.id] || fallbackOperationalId;
              const selectedAssignee = operationalMembers.find(
                (m) => m.id === selectedAssigneeId
              );
              const busy = busyTaskId === task.id;
              const priorityMeta = TASK_PRIORITY_META[task.priority];

              return (
                <div
                  key={task.id}
                  className="p-4 sm:px-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                >
                  <div className="space-y-1.5 flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs text-slate-400 dark:text-slate-500 tabular-nums">
                        {task.taskCode}
                      </span>
                      <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {task.title}
                      </span>
                      <span className={`text-xs font-semibold ${priorityMeta.textClass}`}>
                        · {priorityMeta.label}
                      </span>
                    </div>

                    {task.description && (
                      <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed max-w-3xl">
                        {task.description}
                      </p>
                    )}

                    <div className="pt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                      <span>
                        Requested by{' '}
                        <strong className="font-medium text-slate-800 dark:text-slate-200">
                          {resolveHistoricalMemberName(
                            task.requestedByMemberId,
                            task.requestedByName || task.allottedByName,
                            memberPool
                          )}
                        </strong>{' '}
                        ({ROLE_META[task.requestedByRole]?.label || 'Member'})
                      </span>
                      <span>
                        Intended Assignee:{' '}
                        <strong className="font-medium text-slate-900 dark:text-yellow-300">
                          {resolveHistoricalMemberName(
                            task.intendedAssigneeId,
                            task.intendedAssigneeName,
                            memberPool
                          )}
                        </strong>
                      </span>
                      <span>
                        Type:{' '}
                        <strong className="font-medium text-slate-700 dark:text-slate-300">
                          {TASK_TYPE_META[task.taskType].shortLabel}
                        </strong>
                      </span>
                      <span className="tabular-nums">
                        TAT: <strong className="font-medium text-slate-700 dark:text-slate-300">{task.tatLabel}</strong> ({formatDeadline(task.tatDeadlineMs)})
                      </span>
                      <span className="tabular-nums">
                        Submitted: {formatTimestamp(task.submittedAtMs || task.createdAtMs)}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => onOpenAudit(task)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        <History className="w-3.5 h-3.5" />
                        <span>Audit</span>
                      </button>
                    )}

                    {isAdmin && !readOnly ? (
                      <>
                        <select
                          value={selectedAssigneeId}
                          onChange={(e) =>
                            setAssigneeOverrides((prev) => ({
                              ...prev,
                              [task.id]: e.target.value,
                            }))
                          }
                          aria-label={`Confirm assignee for ${task.title}`}
                          className="px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-md focus:border-yellow-500 focus:outline-none"
                        >
                          {operationalMembers.map((m) => (
                            <option key={m.id} value={m.id}>
                              Assign: {m.name}
                            </option>
                          ))}
                        </select>

                        <button
                          type="button"
                          disabled={busy || !selectedAssigneeId}
                          onClick={async () => {
                            setBusyTaskId(task.id);
                            try {
                              await onApprove(task, {
                                assigneeId: selectedAssigneeId,
                                assigneeName:
                                  selectedAssignee?.name || task.intendedAssigneeName,
                              });
                            } finally {
                              setBusyTaskId(null);
                            }
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-500 rounded-md transition-colors disabled:opacity-60 cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>{busy ? 'Approving...' : 'Approve & Assign'}</span>
                        </button>

                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            setRejectingTask(task);
                            setRejectionReason('');
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 hover:bg-red-100 dark:hover:bg-red-900/50 border border-red-200 dark:border-red-900 rounded-md transition-colors disabled:opacity-60 cursor-pointer"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>Reject</span>
                        </button>
                      </>
                    ) : !readOnly ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                          setBusyTaskId(task.id);
                          try {
                            await onCancelPending(task);
                          } finally {
                            setBusyTaskId(null);
                          }
                        }}
                        className="px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md transition-colors cursor-pointer"
                      >
                        Withdraw Request
                      </button>
                    ) : (
                      <span className="text-xs font-medium text-amber-700 dark:text-amber-400 px-2">
                        Pending Admin Review
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xs">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/90 flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
            <Clock className="w-4 h-4 text-slate-500 dark:text-slate-400" />
            <span>Reviewed Approval Decisions</span>
          </div>
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400 tabular-nums">
            {historyList.length} item(s)
          </span>
        </div>

        {historyList.length === 0 ? (
          <div className="px-6 py-10 text-center text-sm text-slate-400 dark:text-slate-500">
            No approved or rejected assignment requests recorded yet.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {historyList.map((task) => {
              const isRejected =
                task.status === 'rejected' || task.approvalStatus === 'rejected';
              const statusMeta = TASK_STATUS_META[task.status];
              return (
                <div
                  key={task.id}
                  className="px-4 py-3.5 flex flex-wrap items-center justify-between gap-4 hover:bg-slate-50/60 dark:hover:bg-slate-800/30 transition-colors"
                >
                  <div className="space-y-1 min-w-[260px] flex-1">
                    <div className="flex items-center gap-2 text-sm font-medium text-slate-900 dark:text-slate-100">
                      <span className="font-mono text-xs text-slate-400 dark:text-slate-500 tabular-nums">
                        {task.taskCode}
                      </span>
                      <span>{task.title}</span>
                    </div>
                    {(() => {
                      const requesterDisplay = resolveHistoricalMemberName(
                        task.requestedByMemberId,
                        task.requestedByName || task.allottedByName,
                        memberPool
                      );
                      const intendedDisplay = resolveHistoricalMemberName(
                        task.intendedAssigneeId || task.assigneeId,
                        task.intendedAssigneeName || task.assigneeName,
                        memberPool
                      );
                      return (
                        <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span>
                            Requested by{' '}
                            <span className="text-slate-700 dark:text-slate-300 font-medium">
                              {requesterDisplay}
                            </span>
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>
                            Intended:{' '}
                            <span className="text-slate-700 dark:text-slate-300 font-medium">
                              {intendedDisplay}
                            </span>
                          </span>
                          {task.reviewedByName && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>
                                {isRejected ? 'Rejected' : 'Approved'} by{' '}
                                {resolveHistoricalMemberName('', task.reviewedByName, memberPool) === 'Former Member'
                                  ? task.reviewedByName
                                  : resolveHistoricalMemberName('', task.reviewedByName, memberPool)}{' '}
                                on {formatTimestamp(task.reviewedAtMs)}
                              </span>
                            </>
                          )}
                        </div>
                      );
                    })()}
                    {isRejected && task.rejectionReason && (
                      <div className="text-xs text-red-600 dark:text-red-400">
                        Rejection reason: {task.rejectionReason}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <div className="flex items-center gap-2">
                      <span className="w-6 h-6 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-[11px] font-semibold flex items-center justify-center">
                        {getInitials(
                          resolveHistoricalMemberName(
                            task.intendedAssigneeId || task.assigneeId,
                            task.intendedAssigneeName || task.assigneeName,
                            memberPool
                          )
                        )}
                      </span>
                      <span className={`text-xs font-semibold ${statusMeta.textClass}`}>
                        {statusMeta.label}
                      </span>
                    </div>
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => onOpenAudit(task)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        <History className="w-3.5 h-3.5" />
                        <span>History</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {rejectingTask && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-[1px]">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-md overflow-hidden shadow-xl">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                  Reject Assignment Request
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {rejectingTask.taskCode} · {rejectingTask.title}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRejectingTask(null)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded cursor-pointer"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleConfirmReject} className="p-5 space-y-4 text-sm">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Rejection Reason (optional)
                </label>
                <textarea
                  rows={3}
                  maxLength={500}
                  autoFocus
                  value={rejectionReason}
                  onChange={(e) => setRejectionReason(e.target.value)}
                  placeholder="e.g. Reassigning to another sprint, missing scope details, or bandwidth conflict."
                  className="w-full px-3 py-2 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-md focus:border-red-500 focus:outline-none"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setRejectingTask(null)}
                  className="px-4 py-2 text-sm font-medium text-slate-600 dark:text-slate-300 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busyTaskId === rejectingTask.id}
                  className="px-4 py-2 text-sm font-semibold text-white bg-red-600 hover:bg-red-700 rounded-md transition-colors disabled:opacity-60 cursor-pointer"
                >
                  {busyTaskId === rejectingTask.id ? 'Rejecting...' : 'Confirm Reject'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
