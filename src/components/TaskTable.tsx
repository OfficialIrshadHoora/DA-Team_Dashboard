import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleDot,
  Clock,
  ExternalLink,
  FileText,
  History,
  Pencil,
  Trash2,
  UserPlus,
  X,
  XCircle,
} from 'lucide-react';
import { TaskItem, TaskStatus, TeamMember, WorkspaceSettings } from '../types';
import {
  DEFAULT_WORKSPACE_SETTINGS,
  EXTERNAL_SOURCE_META,
  formatDeadline,
  formatDurationCompact,
  formatTimestamp,
  getInitials,
  getTaskDelayMs,
  getTaskRemainingMs,
  isOfficialTask,
  isTaskApproachingDeadline,
  isTaskCompletedLate,
  isTaskEscalated,
  isTaskOverdue,
  isTaskTatMissed,
  isUnassignedIncomingTask,
  resolveHistoricalMemberName,
  TASK_PRIORITY_META,
  TASK_SOURCE_META,
  TASK_STATUS_META,
  TASK_TYPE_META,
} from '../utils/taskHelpers';

interface TaskTableProps {
  tasks: TaskItem[];
  members: TeamMember[];
  allMembers?: TeamMember[];
  settings?: WorkspaceSettings;
  isAdmin: boolean;
  readOnly?: boolean;
  currentMemberId: string;
  currentUserUid: string;
  onToggleComplete: (task: TaskItem) => void;
  onChangeStatus: (task: TaskItem, status: TaskStatus) => void;
  onUpdateNote: (taskId: string, note: string) => void;
  onEditTask: (task: TaskItem) => void;
  onDeleteTask: (taskId: string) => void;
  onOpenImprovement: (task: TaskItem) => void;
  onOpenAudit: (task: TaskItem) => void;
  onCreateTask: () => void;
  onAssignUnassignedTask?: (task: TaskItem, assigneeId: string) => Promise<void>;
  onSelfAssignTask?: (task: TaskItem) => Promise<void>;
  onOpenPublicRequest?: (task: TaskItem) => void;
  fillHeight?: boolean;
}

function getSafeHttpUrl(raw?: string): string | null {
  const val = (raw || '').trim();
  if (!val) return null;
  try {
    const parsed = new URL(val);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    // Ignore malformed URLs
  }
  return null;
}

const PAGE_SIZE = 25;

const StatusIcon: React.FC<{ task: TaskItem }> = ({ task }) => {
  if (isTaskOverdue(task)) {
    return <AlertCircle className="w-3.5 h-3.5 text-red-600 dark:text-red-400 shrink-0" />;
  }
  switch (task.status) {
    case 'completed':
      return <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />;
    case 'rejected':
    case 'cancelled':
      return <XCircle className="w-3.5 h-3.5 text-red-500 dark:text-red-400 shrink-0" />;
    case 'in_progress':
    case 'pending':
    case 'pending_approval':
      return <Clock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />;
    default:
      return <CircleDot className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />;
  }
};

export const TaskTable: React.FC<TaskTableProps> = ({
  tasks,
  members,
  allMembers,
  settings = DEFAULT_WORKSPACE_SETTINGS,
  isAdmin,
  readOnly = false,
  currentMemberId,
  currentUserUid,
  onToggleComplete,
  onChangeStatus,
  onUpdateNote,
  onEditTask,
  onDeleteTask,
  onOpenImprovement,
  onOpenAudit,
  onCreateTask,
  onAssignUnassignedTask,
  onSelfAssignTask,
  onOpenPublicRequest,
  fillHeight = false,
}) => {
  const memberPool = allMembers || members;
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [page, setPage] = useState(1);
  const [detailsTask, setDetailsTask] = useState<TaskItem | null>(null);
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);

  const totalPages = Math.max(1, Math.ceil(tasks.length / PAGE_SIZE));

  useEffect(() => {
    if (page > totalPages) {
      setPage(totalPages);
    }
  }, [page, totalPages]);

  const startIndex = (page - 1) * PAGE_SIZE;
  const pageTasks = tasks.slice(startIndex, startIndex + PAGE_SIZE);

  if (tasks.length === 0) {
    return (
      <div
        className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-6 py-12 text-center shadow-xs ${
          fillHeight ? 'flex-1 flex flex-col items-center justify-center' : ''
        }`}
      >
        <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
          No tasks match the current filter
        </p>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          {readOnly
            ? 'Adjust or clear active filters to view tasks across the team.'
            : isAdmin
              ? 'Allot a task to the team or adjust your filters.'
              : 'Add a self-task, submit an assignment request for Admin approval, or clear active filters.'}
        </p>
        {!readOnly && (
          <button
            type="button"
            onClick={onCreateTask}
            className="mt-4 inline-flex items-center px-4 py-2 text-sm font-semibold text-slate-950 bg-yellow-400 hover:bg-yellow-300 rounded-md transition-colors whitespace-nowrap cursor-pointer"
          >
            {isAdmin ? 'Allot New Task' : 'New Task / Request'}
          </button>
        )}
      </div>
    );
  }

  return (
    <div
      className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xs transition-colors ${
        fillHeight ? 'flex-1 min-h-0 flex flex-col' : ''
      }`}
    >
      <div className={fillHeight ? 'flex-1 min-h-0 overflow-auto' : 'overflow-x-auto'}>
        <table className="w-full text-left border-collapse">
          <thead
            className={
              fillHeight
                ? 'sticky top-0 z-10 bg-slate-50 dark:bg-slate-900 shadow-[0_1px_0_0_rgba(226,232,240,1)] dark:shadow-[0_1px_0_0_rgba(30,41,59,1)]'
                : ''
            }
          >
            <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/95 dark:bg-slate-900 text-xs font-semibold text-slate-500 dark:text-slate-400">
              <th className="py-2 pl-4 pr-2 w-10">Done</th>
              <th className="py-2 px-3 min-w-[270px]">Task, Type &amp; Priority</th>
              <th className="py-2 px-3 whitespace-nowrap">Resource</th>
              <th className="py-2 px-3 whitespace-nowrap">Status</th>
              <th className="py-2 px-3 whitespace-nowrap">TAT &amp; Deadline</th>
              <th className="py-2 px-3 min-w-[220px]">Update &amp; Improvement</th>
              <th className="py-2 pl-2 pr-4 text-right whitespace-nowrap">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-sm">
            {pageTasks.map((task) => {
              const isOfficial = isOfficialTask(task);
              const isCompleted = task.status === 'completed';
              const overdue = isTaskOverdue(task);
              const approaching = isTaskApproachingDeadline(
                task,
                settings.warningMinutesBeforeDeadline
              );
              const escalated = isTaskEscalated(task, settings);
              const completedLate = isTaskCompletedLate(task);
              const tatMissed = isTaskTatMissed(task);
              const delayMs = getTaskDelayMs(task);
              const remainingMs = getTaskRemainingMs(task);

              const isUnassigned = isUnassignedIncomingTask(task);
              const isPublicSheet = Boolean(task.isPublicSheetRecord);
              const canEditStatus =
                !readOnly &&
                (isOfficial || (isPublicSheet && isAdmin)) &&
                (isAdmin || task.assigneeId === currentMemberId);
              const canEditDetails =
                !readOnly &&
                ((isPublicSheet && (isAdmin || task.assigneeId === currentMemberId || isUnassigned)) ||
                  (!isPublicSheet &&
                    ((isAdmin && isUnassigned) ||
                      (isOfficial &&
                        (isAdmin ||
                          (task.assigneeId === currentMemberId &&
                            task.source !== 'allotted' &&
                            task.approvalStatus !== 'approved'))))));
              const canDelete =
                !readOnly &&
                (isAdmin ||
                  (!isPublicSheet &&
                    task.createdByUid === currentUserUid &&
                    task.source !== 'allotted' &&
                    task.status !== 'approved' &&
                    task.approvalStatus !== 'approved'));

              const statusMeta = TASK_STATUS_META[task.status];
              const priorityMeta = TASK_PRIORITY_META[task.priority];
              const isEditingNote = editingNoteId === task.id;

              return (
                <tr
                  key={task.id}
                  className={`transition-colors ${
                    overdue
                      ? 'bg-red-50/35 dark:bg-red-950/20 hover:bg-red-50/60 dark:hover:bg-red-950/30 border-l-2 border-l-red-500'
                      : task.priority === 'high' && !isCompleted
                        ? 'bg-amber-50/25 dark:bg-amber-950/10 hover:bg-slate-50/80 dark:hover:bg-slate-800/40 border-l-2 border-l-amber-500'
                        : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <td className="py-2.5 pl-4 pr-2 align-top">
                    <button
                      type="button"
                      disabled={!canEditStatus}
                      onClick={() => onToggleComplete(task)}
                      aria-label={`Toggle completion for ${task.title}`}
                      className={`mt-0.5 w-5 h-5 rounded border flex items-center justify-center transition-colors ${
                        isCompleted
                          ? 'bg-emerald-600 border-emerald-600 text-white'
                          : canEditStatus
                            ? 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:border-yellow-500 cursor-pointer'
                            : 'border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-800 cursor-not-allowed opacity-60'
                      }`}
                    >
                      {isCompleted && <Check className="w-3.5 h-3.5 stroke-[2.5]" />}
                    </button>
                  </td>

                  <td className="py-2.5 px-3 align-top">
                    <div
                      className={`font-medium leading-snug ${
                        isCompleted
                          ? 'line-through text-slate-400 dark:text-slate-500'
                          : 'text-slate-900 dark:text-slate-100'
                      }`}
                    >
                      {task.title}
                    </div>
                    {task.description && (
                      <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 line-clamp-1">
                        {task.description}
                      </div>
                    )}
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-mono text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                        {task.taskCode}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className={`font-semibold ${priorityMeta.textClass}`}>
                        {priorityMeta.label}
                      </span>
                      {escalated && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-semibold text-red-600 dark:text-red-400">
                            Escalated
                          </span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span
                        title={TASK_TYPE_META[task.taskType].hint}
                        className="font-medium text-slate-700 dark:text-slate-300 cursor-help underline decoration-dotted decoration-slate-300 dark:decoration-slate-600 underline-offset-2"
                      >
                        {TASK_TYPE_META[task.taskType].shortLabel}
                      </span>
                      <span aria-hidden="true">·</span>
                      {task.externalSource !== 'none' &&
                      EXTERNAL_SOURCE_META[task.externalSource]?.shortLabel ? (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-blue-50 dark:bg-blue-950/50 border border-blue-200/80 dark:border-blue-800/70 text-[11px] font-semibold text-blue-700 dark:text-blue-300">
                          <span>Source: {EXTERNAL_SOURCE_META[task.externalSource].shortLabel}</span>
                          {task.externalTicketId && (
                            <span className="font-mono text-[10px] opacity-80">
                              ({task.externalTicketId})
                            </span>
                          )}
                        </span>
                      ) : (
                        <span>{TASK_SOURCE_META[task.source].shortLabel}</span>
                      )}
                      {task.approvalStatus === 'approved' && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-blue-700 dark:text-blue-400 font-medium">
                            Approved
                          </span>
                        </>
                      )}
                    </div>
                    {(task.requesterName ||
                      task.requesterTeam ||
                      task.requesterEmail ||
                      task.requestCategory ||
                      task.submittedResponseSummary) && (
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                        {(task.requesterName || task.requesterTeam) && (
                          <span>
                            From:{' '}
                            <strong className="text-slate-700 dark:text-slate-300">
                              {task.requesterName || 'Requester'}
                            </strong>
                            {task.requesterTeam ? ` (${task.requesterTeam})` : ''}
                          </span>
                        )}
                        {task.requesterEmail && (
                          <span className="truncate max-w-[200px]" title={task.requesterEmail}>
                            {task.requesterEmail}
                          </span>
                        )}
                        {task.requestCategory && (
                          <span className="text-slate-600 dark:text-slate-300 font-medium">
                            {task.requestCategory}
                          </span>
                        )}
                        {task.submittedResponseSummary && (
                          <button
                            type="button"
                            onClick={() =>
                              isPublicSheet && onOpenPublicRequest
                                ? onOpenPublicRequest(task)
                                : setDetailsTask(task)
                            }
                            className="inline-flex items-center gap-1 font-medium text-slate-700 dark:text-yellow-300 hover:underline cursor-pointer"
                          >
                            <FileText className="w-3 h-3" />
                            <span>
                              {isPublicSheet ? 'View Request' : 'View Form Details'}
                            </span>
                          </button>
                        )}
                      </div>
                    )}
                    {isPublicSheet && (
                      <div className="mt-0.5 text-[10px] text-slate-400 dark:text-slate-500 tabular-nums">
                        Submitted: {formatTimestamp(task.submittedAtMs)}
                      </div>
                    )}
                  </td>

                  <td className="py-2.5 px-3 align-top whitespace-nowrap">
                    {isUnassigned ? (
                      <div className="space-y-1.5">
                        <div className="flex items-center gap-2">
                          <span className="w-6 h-6 rounded bg-amber-50 dark:bg-amber-950/40 border border-amber-300/70 dark:border-amber-700/50 text-amber-700 dark:text-amber-300 text-[11px] font-semibold flex items-center justify-center shrink-0">
                            ?
                          </span>
                          <span className="text-xs font-medium text-amber-700 dark:text-amber-300">
                            Unassigned
                          </span>
                        </div>
                        {!readOnly && isAdmin && onAssignUnassignedTask && members.length > 0 && (
                          <select
                            value=""
                            disabled={busyTaskId === task.id}
                            onChange={async (e) => {
                              const nextId = e.target.value;
                              if (!nextId) return;
                              setBusyTaskId(task.id);
                              try {
                                await onAssignUnassignedTask(task, nextId);
                              } finally {
                                setBusyTaskId(null);
                              }
                            }}
                            aria-label={`Assign ${task.title} to team member`}
                            className="px-2 py-1 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-800 dark:text-slate-200 focus:border-yellow-500 focus:outline-none cursor-pointer disabled:opacity-50"
                          >
                            <option value="">
                              {busyTaskId === task.id ? 'Assigning...' : 'Assign to...'}
                            </option>
                            {members.map((m) => (
                              <option key={m.id} value={m.id}>
                                {m.name}
                              </option>
                            ))}
                          </select>
                        )}
                        {!readOnly && !isAdmin && onSelfAssignTask && (
                          <button
                            type="button"
                            disabled={busyTaskId === task.id}
                            onClick={async () => {
                              setBusyTaskId(task.id);
                              try {
                                await onSelfAssignTask(task);
                              } finally {
                                setBusyTaskId(null);
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-slate-950 bg-yellow-400 hover:bg-yellow-300 rounded-md transition-colors disabled:opacity-50 cursor-pointer"
                          >
                            <UserPlus className="w-3 h-3" />
                            <span>{busyTaskId === task.id ? 'Claiming...' : 'Self-Assign'}</span>
                          </button>
                        )}
                      </div>
                    ) : (
                      (() => {
                        const targetId = task.assigneeId || task.intendedAssigneeId;
                        const targetStoredName =
                          task.assigneeName || task.intendedAssigneeName;
                        const displayResourceName = resolveHistoricalMemberName(
                          targetId,
                          targetStoredName,
                          memberPool
                        );
                        const isPendingOrUnassigned =
                          !task.assigneeId && Boolean(task.intendedAssigneeName);
                        return (
                          <div className="flex items-center gap-2">
                            <span className="w-6 h-6 rounded bg-yellow-100 dark:bg-yellow-400/20 border border-yellow-300/70 dark:border-yellow-500/30 text-slate-900 dark:text-yellow-300 text-[11px] font-semibold flex items-center justify-center shrink-0">
                              {getInitials(displayResourceName)}
                            </span>
                            <div className="min-w-0">
                              <span className="text-slate-800 dark:text-slate-200 font-medium">
                                {displayResourceName}
                              </span>
                              {isPendingOrUnassigned && (
                                <span className="ml-1 text-[11px] text-slate-400 dark:text-slate-500">
                                  (Intended)
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })()
                    )}
                  </td>

                  <td className="py-2.5 px-3 align-top whitespace-nowrap">
                    <div className="inline-flex items-center gap-1.5">
                      <StatusIcon task={task} />
                      {canEditStatus ? (
                        <select
                          value={task.status}
                          onChange={(e) =>
                            onChangeStatus(task, e.target.value as TaskStatus)
                          }
                          aria-label={`Change status for ${task.title}`}
                          className={`bg-transparent text-sm font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-yellow-500 rounded cursor-pointer dark:bg-slate-900 ${
                            overdue
                              ? 'text-red-600 dark:text-red-400'
                              : statusMeta.textClass
                          }`}
                        >
                          {task.status === 'new_unassigned' && (
                            <option value="new_unassigned" className="text-amber-700 dark:text-amber-300">
                              New / Unassigned
                            </option>
                          )}
                          {task.status === 'allotted' && (
                            <option value="allotted" className="text-slate-700 dark:text-slate-200">
                              Approved / Allotted
                            </option>
                          )}
                          {(task.status === 'approved' || task.approvalStatus === 'approved') && (
                            <option value="approved" className="text-blue-700 dark:text-blue-300">
                              Approved / Assigned
                            </option>
                          )}
                          <option value="in_progress" className="text-amber-700 dark:text-amber-300">
                            In Progress
                          </option>
                          <option value="pending" className="text-amber-800 dark:text-amber-200">
                            Pending
                          </option>
                          <option value="completed" className="text-emerald-700 dark:text-emerald-300">
                            Completed
                          </option>
                          {(isAdmin ||
                            (task.source !== 'allotted' &&
                              task.approvalStatus !== 'approved')) && (
                            <option value="cancelled" className="text-slate-500 dark:text-slate-400">
                              Cancelled
                            </option>
                          )}
                        </select>
                      ) : (
                        <span
                          className={`text-sm font-medium ${
                            overdue
                              ? 'text-red-600 dark:text-red-400'
                              : statusMeta.textClass
                          }`}
                        >
                          {statusMeta.label}
                        </span>
                      )}
                    </div>
                    {overdue && (
                      <div className="mt-0.5 text-[11px] font-medium text-red-600 dark:text-red-400 tabular-nums">
                        +{formatDurationCompact(delayMs)} overdue
                      </div>
                    )}
                    {completedLate && (
                      <div className="mt-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-400 tabular-nums">
                        Done +{formatDurationCompact(delayMs)} late
                      </div>
                    )}
                  </td>

                  <td className="py-2.5 px-3 align-top whitespace-nowrap tabular-nums">
                    <div className="text-sm font-medium text-slate-800 dark:text-slate-200">
                      {task.tatLabel}
                    </div>
                    <div
                      className={`text-xs ${
                        overdue
                          ? 'text-red-600 dark:text-red-400 font-medium'
                          : approaching
                            ? 'text-amber-700 dark:text-amber-400 font-medium'
                            : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {formatDeadline(task.tatDeadlineMs)}
                    </div>
                    {isOfficial && !isCompleted && !overdue && remainingMs > 0 && (
                      <div
                        className={`text-[11px] mt-0.5 ${
                          approaching
                            ? 'text-amber-700 dark:text-amber-400 font-semibold'
                            : 'text-slate-400 dark:text-slate-500'
                        }`}
                      >
                        {formatDurationCompact(remainingMs)} left
                      </div>
                    )}
                  </td>

                  <td className="py-2.5 px-3 align-top">
                    {isEditingNote ? (
                      <input
                        type="text"
                        autoFocus
                        value={noteDraft}
                        onChange={(e) => setNoteDraft(e.target.value)}
                        onBlur={() => {
                          onUpdateNote(task.id, noteDraft.trim());
                          setEditingNoteId(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            onUpdateNote(task.id, noteDraft.trim());
                            setEditingNoteId(null);
                          }
                          if (e.key === 'Escape') setEditingNoteId(null);
                        }}
                        placeholder="Add status update or note..."
                        className="w-full px-2 py-1 text-xs bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-yellow-500 rounded focus:outline-none"
                      />
                    ) : canEditStatus ? (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingNoteId(task.id);
                          setNoteDraft(task.updateNote);
                        }}
                        className="w-full text-left px-2 py-1 -mx-2 rounded hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors text-xs truncate max-w-[250px] cursor-pointer"
                        title={task.updateNote || 'Click to add update note'}
                      >
                        {task.updateNote ? (
                          <span className="text-slate-700 dark:text-slate-300">
                            {task.updateNote}
                          </span>
                        ) : (
                          <span className="text-slate-400 dark:text-slate-500">
                            Add progress note...
                          </span>
                        )}
                      </button>
                    ) : (
                      <span className="text-xs text-slate-600 dark:text-slate-400 block truncate max-w-[250px]">
                        {task.updateNote || '—'}
                      </span>
                    )}

                    {tatMissed && (
                      <div className="mt-1 flex items-center gap-2">
                        {canEditStatus ? (
                          <button
                            type="button"
                            onClick={() => onOpenImprovement(task)}
                            className="text-xs font-medium text-red-600 dark:text-red-400 hover:text-red-700 dark:hover:text-red-300 underline underline-offset-2 cursor-pointer"
                          >
                            {task.delayReason
                              ? `Improvement: ${task.delayReason}`
                              : 'Log delay reason & improvement'}
                          </button>
                        ) : (
                          task.delayReason && (
                            <span className="text-xs text-red-600 dark:text-red-400">
                              Reason: {task.delayReason}
                            </span>
                          )
                        )}
                      </div>
                    )}
                  </td>

                  <td className="py-2.5 pl-2 pr-4 align-top text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-0.5">
                      {isAdmin && !isPublicSheet && (
                        <button
                          type="button"
                          onClick={() => onOpenAudit(task)}
                          className="p-1.5 text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 rounded hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                          title="View assignment & approval audit trail"
                          aria-label={`Audit history for ${task.title}`}
                        >
                          <History className="w-4 h-4" />
                        </button>
                      )}
                      {canEditDetails && (
                        <button
                          type="button"
                          onClick={() =>
                            isPublicSheet && onOpenPublicRequest
                              ? onOpenPublicRequest(task)
                              : onEditTask(task)
                          }
                          className="p-1.5 text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 rounded hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                          aria-label={`Edit ${task.title}`}
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                      )}
                      {canDelete && (
                        <button
                          type="button"
                          onClick={() => onDeleteTask(task.id)}
                          className="p-1.5 text-slate-400 hover:text-red-600 dark:hover:text-red-400 rounded hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors cursor-pointer"
                          aria-label={`Delete ${task.title}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {totalPages > 1 && (
        <div className="shrink-0 px-4 py-2 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600 dark:text-slate-400">
          <span className="tabular-nums">
            Showing {startIndex + 1}–{Math.min(startIndex + PAGE_SIZE, tasks.length)} of{' '}
            {tasks.length} tasks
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
      {detailsTask && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-[1px]">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-lg overflow-hidden shadow-xl max-h-[88vh] flex flex-col">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <span className="font-mono font-semibold">{detailsTask.taskCode}</span>
                  {detailsTask.externalTicketId && (
                    <>
                      <span>·</span>
                      <span className="font-mono">{detailsTask.externalTicketId}</span>
                    </>
                  )}
                </div>
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {detailsTask.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setDetailsTask(null)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded cursor-pointer"
                aria-label="Close submission details"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs overflow-y-auto">
              <div className="grid grid-cols-2 gap-3 p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <div>
                  <div className="text-slate-500 dark:text-slate-400">Submitted By</div>
                  <div className="font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                    {detailsTask.requesterName || detailsTask.requestedByName || 'Requester'}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500 dark:text-slate-400">Requesting Team</div>
                  <div className="font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                    {detailsTask.requesterTeam || 'Hoora Team'}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500 dark:text-slate-400">Submitted On</div>
                  <div className="font-medium text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
                    {formatTimestamp(detailsTask.submittedAtMs || detailsTask.createdAtMs)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500 dark:text-slate-400">Source Channel</div>
                  <div className="font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                    {EXTERNAL_SOURCE_META[detailsTask.externalSource]?.label || 'External Form'}
                  </div>
                </div>
              </div>

              {detailsTask.description && (
                <div>
                  <div className="font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Description
                  </div>
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 whitespace-pre-wrap">
                    {detailsTask.description}
                  </div>
                </div>
              )}

              <div>
                <div className="font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Preserved Form Response Details
                </div>
                <pre className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-[11px] text-slate-700 dark:text-slate-300 whitespace-pre-wrap break-words">
                  {detailsTask.submittedResponseSummary}
                </pre>
              </div>
            </div>

            <div className="px-5 py-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
              {(() => {
                const safeUrl = getSafeHttpUrl(detailsTask.externalUrl);
                return safeUrl ? (
                  <a
                    href={safeUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-yellow-300 hover:underline"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Open Source Form</span>
                  </a>
                ) : (
                  <span />
                );
              })()}
              <button
                type="button"
                onClick={() => setDetailsTask(null)}
                className="px-4 py-1.5 text-xs font-semibold text-slate-950 bg-yellow-400 hover:bg-yellow-300 rounded-md cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
