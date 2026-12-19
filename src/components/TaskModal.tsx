import React, { useEffect, useState } from 'react';
import { ShieldAlert, X } from 'lucide-react';
import {
  TaskItem,
  TaskPriority,
  TaskSource,
  TaskStatus,
  TaskType,
  TeamMember,
} from '../types';
import {
  getOperationalMembers,
  isOperationalResourceMember,
  isUnassignedIncomingTask,
  normalizeTaskPriority,
  TASK_TYPE_META,
  TASK_TYPE_ORDER,
  toDatetimeLocalValue,
} from '../utils/taskHelpers';
import { SmartComposeTextarea } from './SmartComposeTextarea';

interface TaskModalProps {
  isOpen: boolean;
  editingTask: TaskItem | null;
  prefillData?: {
    title: string;
    description: string;
    taskType: TaskType;
    priority: TaskPriority;
    tatLabel: string;
    externalTicketId?: string;
    externalUrl?: string;
    externalSource?: 'none' | 'microsoft_forms' | 'google_sheets' | 'hoora_launchpad';
  } | null;
  members: TeamMember[];
  isAdmin: boolean;
  currentMember: TeamMember;
  onClose: () => void;
  onSave: (data: {
    title: string;
    description: string;
    taskType: TaskType;
    source: TaskSource;
    priority: TaskPriority;
    status: TaskStatus;
    assigneeId: string;
    tatLabel: string;
    tatDeadlineMs: number;
    updateNote: string;
    externalTicketId?: string;
    externalUrl?: string;
    externalSource?: 'none' | 'microsoft_forms' | 'google_sheets' | 'hoora_launchpad';
  }) => Promise<void>;
}

const TAT_PRESETS: Array<{ key: string; label: string; hours: number }> = [
  { key: '2h', label: '2 Hours', hours: 2 },
  { key: '4h', label: '4 Hours', hours: 4 },
  { key: 'eod', label: 'Today EOD', hours: -1 },
  { key: '1d', label: '1 Day', hours: 24 },
  { key: '2d', label: '2 Days', hours: 48 },
  { key: '3d', label: '3 Days', hours: 72 },
  { key: 'custom', label: 'Custom', hours: 0 },
];

function resolvePresetFromTatLabel(tatLabel?: string): string {
  const clean = (tatLabel || '').trim().toLowerCase();
  if (!clean) return '4h';
  if (clean.includes('2 hour') || clean === '2h') return '2h';
  if (clean.includes('4 hour') || clean === '4h') return '4h';
  if (clean.includes('eod') || clean.includes('end of day')) return 'eod';
  if (clean.includes('3 day') || clean.includes('72')) return '3d';
  if (clean.includes('2 day') || clean.includes('48')) return '2d';
  if (clean.includes('1 day') || clean.includes('24')) return '1d';
  return '4h';
}

function computePresetDeadline(presetKey: string): number {
  const now = new Date();
  if (presetKey === 'eod') {
    const eod = new Date(now);
    eod.setHours(18, 30, 0, 0);
    if (eod.getTime() <= now.getTime()) {
      eod.setDate(eod.getDate() + 1);
    }
    return eod.getTime();
  }
  const found = TAT_PRESETS.find((p) => p.key === presetKey);
  const hours = found && found.hours > 0 ? found.hours : 4;
  return now.getTime() + hours * 3600000;
}

export const TaskModal: React.FC<TaskModalProps> = ({
  isOpen,
  editingTask,
  prefillData,
  members,
  isAdmin,
  currentMember,
  onClose,
  onSave,
}) => {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [taskType, setTaskType] = useState<TaskType>('regular');
  const [source, setSource] = useState<TaskSource>('allotted');
  const [priority, setPriority] = useState<TaskPriority>('medium');
  const [status, setStatus] = useState<TaskStatus>('allotted');
  const [assigneeId, setAssigneeId] = useState(currentMember.id);
  const [tatPreset, setTatPreset] = useState('4h');
  const [customDatetime, setCustomDatetime] = useState(
    toDatetimeLocalValue(Date.now() + 4 * 3600000)
  );
  const [updateNote, setUpdateNote] = useState('');
  const [externalSource, setExternalSource] = useState<
    'none' | 'microsoft_forms' | 'google_sheets' | 'hoora_launchpad'
  >('none');
  const [externalTicketId, setExternalTicketId] = useState('');
  const [saving, setSaving] = useState(false);

  const operationalMembers = getOperationalMembers(members);

  useEffect(() => {
    if (!isOpen) return;
    const eligibleMembers = getOperationalMembers(members);
    const defaultSelfOrFirst =
      !isAdmin && isOperationalResourceMember(currentMember)
        ? currentMember.id
        : eligibleMembers[0]?.id || '';

    if (editingTask) {
      setTitle(editingTask.title);
      setDescription(editingTask.description);
      setTaskType(editingTask.taskType);
      setSource(editingTask.source);
      setPriority(normalizeTaskPriority(editingTask.priority));
      setStatus(
        isAdmin && isUnassignedIncomingTask(editingTask)
          ? 'allotted'
          : editingTask.status
      );
      const rawAssignee = editingTask.assigneeId || editingTask.intendedAssigneeId;
      const validAssignee = eligibleMembers.some((m) => m.id === rawAssignee)
        ? rawAssignee
        : defaultSelfOrFirst;
      setAssigneeId(validAssignee);
      setTatPreset('custom');
      setCustomDatetime(toDatetimeLocalValue(editingTask.tatDeadlineMs));
      setUpdateNote(editingTask.updateNote);
      setExternalSource(editingTask.externalSource || 'none');
      setExternalTicketId(editingTask.externalTicketId || '');
    } else if (prefillData) {
      const mappedPreset = resolvePresetFromTatLabel(prefillData.tatLabel);
      setTitle(prefillData.title);
      setDescription(prefillData.description);
      setTaskType(prefillData.taskType);
      setSource(isAdmin ? 'allotted' : 'direct_team');
      setPriority(normalizeTaskPriority(prefillData.priority));
      setStatus(isAdmin ? 'allotted' : 'in_progress');
      setAssigneeId(defaultSelfOrFirst);
      setTatPreset(mappedPreset);
      setCustomDatetime(toDatetimeLocalValue(computePresetDeadline(mappedPreset)));
      setUpdateNote(
        prefillData.externalTicketId
          ? `Linked ticket: ${prefillData.externalTicketId}`
          : ''
      );
      setExternalSource(prefillData.externalSource || 'none');
      setExternalTicketId(prefillData.externalTicketId || '');
    } else {
      setTitle('');
      setDescription('');
      setTaskType('regular');
      setSource(isAdmin ? 'allotted' : 'self_initiative');
      setPriority('medium');
      setStatus(isAdmin ? 'allotted' : 'in_progress');
      setAssigneeId(defaultSelfOrFirst);
      setTatPreset('4h');
      setCustomDatetime(toDatetimeLocalValue(computePresetDeadline('4h')));
      setUpdateNote('');
      setExternalSource('none');
      setExternalTicketId('');
    }
  }, [isOpen, editingTask, prefillData, isAdmin, currentMember, members]);

  if (!isOpen) return null;

  const isAssigningToOther = assigneeId !== currentMember.id;
  const requiresApproval = !editingTask && !isAdmin && isAssigningToOther;

  const handlePresetClick = (key: string) => {
    setTatPreset(key);
    if (key !== 'custom') {
      setCustomDatetime(toDatetimeLocalValue(computePresetDeadline(key)));
    }
  };

  const handleTypeChange = (nextType: TaskType) => {
    setTaskType(nextType);
    if (!editingTask) {
      if (nextType === 'daily') handlePresetClick('eod');
      else if (nextType === 'regular') handlePresetClick('4h');
      else if (nextType === 'bigger') handlePresetClick('3d');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetAssigneeId =
      editingTask && !isAdmin ? editingTask.assigneeId : assigneeId;
    if (!title.trim() || !targetAssigneeId) return;
    setSaving(true);
    try {
      const parsedCustom = new Date(customDatetime).getTime();
      const unchangedEditDeadline =
        tatPreset === 'custom' &&
        Boolean(editingTask) &&
        editingTask!.tatDeadlineMs > 0 &&
        toDatetimeLocalValue(editingTask!.tatDeadlineMs) === customDatetime;

      const tatDeadlineMs = unchangedEditDeadline
        ? editingTask!.tatDeadlineMs
        : tatPreset === 'custom' && !Number.isNaN(parsedCustom) && parsedCustom > 0
          ? parsedCustom
          : computePresetDeadline(tatPreset);
      const tatLabel =
        tatPreset === 'custom'
          ? unchangedEditDeadline && editingTask?.tatLabel
            ? editingTask.tatLabel
            : 'Custom TAT'
          : TAT_PRESETS.find((p) => p.key === tatPreset)?.label || '4 Hours';

      const effectiveSource: TaskSource = isAdmin
        ? source
        : source === 'allotted'
          ? 'direct_team'
          : source;

      const trimmedTicket = externalTicketId.trim();
      const resolvedTicketId =
        externalSource === 'microsoft_forms'
          ? trimmedTicket
            ? trimmedTicket.toUpperCase().startsWith('MSF-')
              ? trimmedTicket
              : `MSF-${trimmedTicket}`
            : `MSF-${Date.now().toString(36).toUpperCase()}`
          : externalSource === 'hoora_launchpad'
            ? trimmedTicket || `LP-${Date.now().toString(36).toUpperCase()}`
            : trimmedTicket;

      await onSave({
        title: title.trim(),
        description: description.trim(),
        taskType,
        source: effectiveSource,
        priority: normalizeTaskPriority(priority),
        status: requiresApproval ? 'pending_approval' : status,
        assigneeId: editingTask && !isAdmin ? editingTask.assigneeId : assigneeId,
        tatLabel,
        tatDeadlineMs,
        updateNote: updateNote.trim(),
        externalTicketId: resolvedTicketId || undefined,
        externalUrl: prefillData?.externalUrl,
        externalSource,
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-[1px]">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-lg overflow-hidden shadow-xl max-h-[92vh] flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0">
          <div>
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              {editingTask
                ? 'Edit Task'
                : isAdmin
                  ? 'Allot Task to Team'
                  : requiresApproval
                    ? 'Request Task Assignment (Admin Approval)'
                    : 'New Task'}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {isAdmin
                ? 'Assign directly to an operational Resource with Priority and TAT.'
                : 'Self-tasks start immediately. Assigning to another Resource routes to Admin approval.'}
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

        <form onSubmit={handleSubmit} className="p-5 space-y-4 text-sm overflow-y-auto">
          {requiresApproval && (
            <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/80 flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200">
              <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div>
                <span className="font-semibold">Admin Approval Required:</span> This task stays in{' '}
                <span className="font-semibold">Pending Approval</span> and is hidden from the assignee until Admin approves it.
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Task Title
            </label>
            <input
              type="text"
              required
              autoFocus
              maxLength={200}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Monthly booking collection trend check"
              className="w-full px-3 py-2 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-md focus:border-yellow-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Details / Instructions (optional)
            </label>
            <SmartComposeTextarea
              value={description}
              onChange={setDescription}
              taskTitle={title}
              rows={3}
              maxLength={1000}
              enableVoiceEnglish
              placeholder="Start typing instructions or tap the mic to speak in any language (saved in English)..."
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {requiresApproval ? 'Intended Assignee' : 'Assign To'}
              </label>
              {editingTask && !isAdmin ? (
                <div className="px-3 py-2 border border-slate-200 dark:border-slate-800 rounded-md bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300">
                  {editingTask.assigneeName || currentMember.name}
                </div>
              ) : operationalMembers.length === 0 ? (
                <div className="px-3 py-2 border border-amber-200 dark:border-amber-800 rounded-md bg-amber-50 dark:bg-amber-950/30 text-xs text-amber-800 dark:text-amber-300">
                  Invite at least one Resource in Team first.
                </div>
              ) : (
                <select
                  value={assigneeId}
                  onChange={(e) => setAssigneeId(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:border-yellow-500 focus:outline-none"
                >
                  {operationalMembers.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} ({m.designation || 'Data Analyst'})
                      {m.id === currentMember.id ? ' — Self' : ''}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Priority
              </label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as TaskPriority)}
                className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:border-yellow-500 focus:outline-none"
              >
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Deadline / TAT
            </label>
            <div className="flex flex-wrap gap-1.5 mb-2">
              {TAT_PRESETS.map((preset) => (
                <button
                  key={preset.key}
                  type="button"
                  onClick={() => handlePresetClick(preset.key)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-colors cursor-pointer ${
                    tatPreset === preset.key
                      ? 'bg-yellow-400 border-yellow-500 text-slate-950 font-semibold'
                      : 'bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
            <input
              type="datetime-local"
              required
              value={customDatetime}
              onChange={(e) => {
                setTatPreset('custom');
                setCustomDatetime(e.target.value);
              }}
              className="w-full px-3 py-2 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-md tabular-nums focus:border-yellow-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Task Type
            </label>
            <div className="grid grid-cols-3 gap-2">
              {TASK_TYPE_ORDER.map((type) => {
                const active = taskType === type;
                const meta = TASK_TYPE_META[type];
                return (
                  <button
                    key={type}
                    type="button"
                    title={meta.hint}
                    onClick={() => handleTypeChange(type)}
                    className={`px-2.5 py-1.5 text-xs font-medium rounded-md border text-center transition-colors cursor-pointer ${
                      active
                        ? 'bg-yellow-400 border-yellow-500 text-slate-950 font-semibold'
                        : 'bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    {meta.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Task Source
              </label>
              <select
                value={source}
                disabled={Boolean(editingTask && !isAdmin)}
                onChange={(e) => setSource(e.target.value as TaskSource)}
                className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:border-yellow-500 focus:outline-none disabled:bg-slate-50 dark:disabled:bg-slate-800 disabled:text-slate-500"
              >
                {isAdmin && <option value="allotted">Allotted by Admin</option>}
                <option value="direct_team">Direct from Other Team</option>
                <option value="self_initiative">Self Initiative</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {requiresApproval ? 'Submission Status' : 'Status'}
              </label>
              {requiresApproval ? (
                <div className="px-3 py-2 border border-amber-200 dark:border-amber-800 rounded-md bg-amber-50/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 font-medium">
                  Pending Approval
                </div>
              ) : (
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value as TaskStatus)}
                  className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:border-yellow-500 focus:outline-none"
                >
                  {isAdmin && <option value="allotted">Approved / Allotted</option>}
                  <option value="in_progress">In Progress</option>
                  <option value="pending">Pending</option>
                  <option value="completed">Completed</option>
                </select>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Intake Origin Key (optional)
              </label>
              <select
                value={externalSource}
                disabled={Boolean(editingTask && !isAdmin)}
                onChange={(e) => {
                  const next = e.target.value as
                    | 'none'
                    | 'microsoft_forms'
                    | 'google_sheets'
                    | 'hoora_launchpad';
                  setExternalSource(next);
                  if (next !== 'none' && !editingTask && source === 'self_initiative') {
                    setSource('direct_team');
                  }
                }}
                className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:border-yellow-500 focus:outline-none disabled:bg-slate-50 dark:disabled:bg-slate-800 disabled:text-slate-500"
              >
                <option value="none">Internal / Standard</option>
                <option value="microsoft_forms">Microsoft Form</option>
                <option value="hoora_launchpad">Hoora Launchpad</option>
              </select>
            </div>

            {externalSource !== 'none' && (
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Form / Ticket ID (optional)
                </label>
                <input
                  type="text"
                  maxLength={64}
                  disabled={Boolean(editingTask && !isAdmin)}
                  value={externalTicketId}
                  onChange={(e) => setExternalTicketId(e.target.value)}
                  placeholder={
                    externalSource === 'microsoft_forms'
                      ? 'Auto or e.g. MSF-1042'
                      : 'e.g. LP-DA-401'
                  }
                  className="w-full px-3 py-2 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-md focus:border-yellow-500 focus:outline-none disabled:bg-slate-50 dark:disabled:bg-slate-800 disabled:text-slate-500"
                />
              </div>
            )}
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Update Note (optional)
            </label>
            <input
              type="text"
              maxLength={500}
              value={updateNote}
              onChange={(e) => setUpdateNote(e.target.value)}
              placeholder="Ticket reference or initial checkpoint"
              className="w-full px-3 py-2 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-md focus:border-yellow-500 focus:outline-none"
            />
          </div>

          <div className="pt-2 flex items-center justify-end gap-2 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={
                saving ||
                !title.trim() ||
                (editingTask && !isAdmin ? !editingTask.assigneeId : !assigneeId)
              }
              className="px-4 py-2 text-sm font-semibold text-slate-950 bg-yellow-400 hover:bg-yellow-300 rounded-md transition-colors disabled:opacity-60 cursor-pointer"
            >
              {saving
                ? 'Saving...'
                : editingTask
                  ? 'Save Changes'
                  : requiresApproval
                    ? 'Submit for Admin Approval'
                    : isAdmin
                      ? 'Allot Task'
                      : 'Add Task'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
