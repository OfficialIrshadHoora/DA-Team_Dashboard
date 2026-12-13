import React from 'react';
import { History, X } from 'lucide-react';
import { TaskAuditLog, TaskItem, TeamMember } from '../types';
import {
  formatTimestamp,
  resolveHistoricalMemberName,
  ROLE_META,
  TASK_STATUS_META,
} from '../utils/taskHelpers';

interface TaskAuditModalProps {
  task: TaskItem | null;
  logs: TaskAuditLog[];
  members?: TeamMember[];
  onClose: () => void;
}

const ACTION_LABELS: Record<TaskAuditLog['action'], string> = {
  created_direct: 'Direct Assignment / Creation',
  submitted_for_approval: 'Submitted for Admin Approval',
  approved: 'Approved & Assigned by Admin',
  rejected: 'Rejected by Admin',
  status_changed: 'Status Updated',
  task_completed: 'Task Completed',
  deadline_changed: 'Deadline / TAT Updated',
  reassigned: 'Reassigned by Admin',
  cancelled: 'Cancelled / Withdrawn',
  imported: 'Imported from Integration',
  member_added: 'Team Member Invited / Added',
  role_changed: 'Member Role Updated',
  member_removed: 'Team Member Removed',
};

export const TaskAuditModal: React.FC<TaskAuditModalProps> = ({
  task,
  logs,
  members = [],
  onClose,
}) => {
  if (!task) return null;

  const taskLogs = logs.filter((l) => l.taskId === task.id);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-[1px]">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-lg overflow-hidden shadow-xl max-h-[88vh] flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <History className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
            <div className="min-w-0">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                Assignment &amp; Approval Audit Trail
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {task.taskCode} · {task.title}
              </p>
            </div>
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

        <div className="p-5 space-y-4 overflow-y-auto text-sm">
          <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div>
              <div className="text-slate-400 dark:text-slate-500">Created / Requested By</div>
              <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                {resolveHistoricalMemberName(
                  task.requestedByMemberId,
                  task.requestedByName || task.allottedByName,
                  members
                )}{' '}
                <span className="font-normal text-slate-500 dark:text-slate-400">
                  ({ROLE_META[task.requestedByRole]?.label || 'Member'})
                </span>
              </div>
            </div>
            <div>
              <div className="text-slate-400 dark:text-slate-500">Intended Assignee</div>
              <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                {resolveHistoricalMemberName(
                  task.intendedAssigneeId || task.assigneeId,
                  task.intendedAssigneeName || task.assigneeName,
                  members
                )}
              </div>
            </div>
            <div>
              <div className="text-slate-400 dark:text-slate-500">Submitted At</div>
              <div className="font-medium text-slate-800 dark:text-slate-200 mt-0.5 tabular-nums">
                {formatTimestamp(task.submittedAtMs || task.createdAtMs)}
              </div>
            </div>
            <div>
              <div className="text-slate-400 dark:text-slate-500">Current Status</div>
              <div
                className={`font-semibold mt-0.5 ${
                  TASK_STATUS_META[task.status].textClass
                }`}
              >
                {TASK_STATUS_META[task.status].label}
              </div>
            </div>
            {task.reviewedByName && (
              <>
                <div>
                  <div className="text-slate-400 dark:text-slate-500">Reviewed By (Admin)</div>
                  <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                    {task.reviewedByName}
                  </div>
                </div>
                <div>
                  <div className="text-slate-400 dark:text-slate-500">Reviewed At</div>
                  <div className="font-medium text-slate-800 dark:text-slate-200 mt-0.5 tabular-nums">
                    {formatTimestamp(task.reviewedAtMs)}
                  </div>
                </div>
              </>
            )}
          </div>

          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500 mb-2">
              Chronological Event Log
            </h4>
            {taskLogs.length === 0 ? (
              <div className="p-4 text-center text-xs text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-800 rounded-lg">
                Initial creation record stored on task metadata ({formatTimestamp(task.createdAtMs)}).
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                {taskLogs.map((log) => (
                  <div key={log.id} className="p-3 space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        {ACTION_LABELS[log.action] || log.action}
                      </span>
                      <span className="text-slate-400 dark:text-slate-500 tabular-nums">
                        {formatTimestamp(log.timestampMs)}
                      </span>
                    </div>
                    <div className="text-xs text-slate-600 dark:text-slate-300">
                      {log.note}
                    </div>
                    <div className="text-[11px] text-slate-400 dark:text-slate-500">
                      Actor:{' '}
                      {resolveHistoricalMemberName(
                        log.actorMemberId,
                        log.actorName,
                        members
                      )}{' '}
                      ({ROLE_META[log.actorRole]?.label || log.actorRole})
                      {(log.intendedAssigneeId || log.intendedAssigneeName)
                        ? ` · Target: ${resolveHistoricalMemberName(
                            log.intendedAssigneeId,
                            log.intendedAssigneeName,
                            members
                          )}`
                        : ''}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
