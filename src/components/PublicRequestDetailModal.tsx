import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ExternalLink,
  FileSpreadsheet,
  Loader2,
  MessageSquare,
  Save,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import {
  PublicRequestRecord,
  TaskPriority,
  TaskStatus,
  TeamMember,
} from '../types';
import {
  getSafeHttpUrl,
  PUBLIC_REQUEST_SOURCE_LABEL,
} from '../utils/publicFormDefaults';
import { formatTimestamp, TASK_STATUS_META } from '../utils/taskHelpers';

interface PublicRequestDetailModalProps {
  record: PublicRequestRecord | null;
  members: TeamMember[];
  currentMember: TeamMember;
  isAdmin: boolean;
  readOnly: boolean;
  onClose: () => void;
  onSaveUpdate: (
    requestId: string,
    payload: {
      status?: string;
      priority?: string;
      assignedToId?: string;
      assignedToName?: string;
      assignmentDateMs?: number;
      internalInstructions?: string;
      updateNote?: string;
      tatLabel?: string;
      newCommentText?: string;
      expectedLastUpdatedMs?: number;
    }
  ) => Promise<void>;
  onDelete?: (requestId: string) => Promise<void>;
}

const CORE_FIELD_IDS = new Set([
  'fld_name',
  'fld_email',
  'fld_title',
  'fld_team',
  'fld_category',
  'fld_use_case',
  'fld_link',
  'fld_description',
]);

export const PublicRequestDetailModal: React.FC<PublicRequestDetailModalProps> = ({
  record,
  members,
  currentMember,
  isAdmin,
  readOnly,
  onClose,
  onSaveUpdate,
  onDelete,
}) => {
  const [assigneeId, setAssigneeId] = useState('');
  const [status, setStatus] = useState<TaskStatus>('new_unassigned');
  const [priority, setPriority] = useState<TaskPriority>('medium');
  const [tatLabel, setTatLabel] = useState('1 Day');
  const [updateNote, setUpdateNote] = useState('');
  const [internalInstructions, setInternalInstructions] = useState('');
  const [commentDraft, setCommentDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [postingComment, setPostingComment] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!record) return;
    setAssigneeId(record.assignedToId || '');
    setStatus(record.status || 'new_unassigned');
    setPriority(record.priority || 'medium');
    setTatLabel(record.tatLabel || (record.priority === 'high' ? '4 Hours' : '1 Day'));
    setUpdateNote(record.updateNote || '');
    setInternalInstructions(record.internalInstructions || '');
    setCommentDraft('');
    setConfirmingDelete(false);
    setDeleting(false);
    setErrorMsg(null);
  }, [record]);

  if (!record) return null;

  const safeLink = getSafeHttpUrl(record.relatedLink);
  const canEditStatus =
    !readOnly && (isAdmin || record.assignedToId === currentMember.id);
  const canSelfAssign = !readOnly && !isAdmin && !record.assignedToId;

  const extraFields = Object.entries(record.values || {}).filter(
    ([id, val]) => !CORE_FIELD_IDS.has(id) && String(val || '').trim().length > 0
  );

  const handleSave = async () => {
    setSaving(true);
    setErrorMsg(null);
    try {
      const selectedMember = members.find((m) => m.id === assigneeId);
      const nextStatus: TaskStatus =
        !record.assignedToId && assigneeId && status === 'new_unassigned'
          ? 'allotted'
          : status;
      await onSaveUpdate(record.requestId, {
        status: nextStatus,
        ...(isAdmin ? { priority, internalInstructions } : {}),
        ...(isAdmin
          ? {
              assignedToId: assigneeId,
              assignedToName: selectedMember?.name || '',
              assignmentDateMs: assigneeId
                ? record.assignmentDateMs || Date.now()
                : 0,
            }
          : {}),
        updateNote,
        tatLabel,
        expectedLastUpdatedMs: record.lastUpdatedMs,
      });
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save to Firebase.');
    } finally {
      setSaving(false);
    }
  };

  const handleAddComment = async () => {
    const clean = commentDraft.trim();
    if (!clean) return;
    setPostingComment(true);
    setErrorMsg(null);
    try {
      await onSaveUpdate(record.requestId, {
        newCommentText: clean,
        expectedLastUpdatedMs: record.lastUpdatedMs,
      });
      setCommentDraft('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to add comment.');
    } finally {
      setPostingComment(false);
    }
  };

  const handleSelfAssign = async () => {
    setSaving(true);
    setErrorMsg(null);
    try {
      await onSaveUpdate(record.requestId, {
        assignedToId: currentMember.id,
        assignedToName: currentMember.name,
        assignmentDateMs: Date.now(),
        status: 'allotted',
        expectedLastUpdatedMs: record.lastUpdatedMs,
      });
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to self-assign.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!onDelete) return;
    setDeleting(true);
    setErrorMsg(null);
    try {
      await onDelete(record.requestId);
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to delete public request from Firebase.'
      );
      setDeleting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-[1px]">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-mono font-semibold text-slate-700 dark:text-yellow-300">
                {record.requestId}
              </span>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 text-[11px] font-semibold text-blue-700 dark:text-blue-300">
                <FileSpreadsheet className="w-3 h-3" />
                <span>{PUBLIC_REQUEST_SOURCE_LABEL}</span>
              </span>
              <span className="text-slate-400 tabular-nums">
                {formatTimestamp(record.submittedAtMs)}
              </span>
            </div>
            <h2 className="mt-1 font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
              {record.title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close request details"
            className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-md cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5 text-xs">
          {/* Submitted Details */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            {record.name && (
              <div>
                <div className="text-slate-500 dark:text-slate-400">Name</div>
                <div className="font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                  {record.name}
                </div>
              </div>
            )}
            {record.email && (
              <div>
                <div className="text-slate-500 dark:text-slate-400">Email</div>
                <div className="font-medium text-slate-900 dark:text-slate-100 mt-0.5 break-all">
                  {record.email}
                </div>
              </div>
            )}
            <div>
              <div className="text-slate-500 dark:text-slate-400">Requesting Team</div>
              <div className="font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                {record.requestingTeam || '—'}
              </div>
            </div>
            <div>
              <div className="text-slate-500 dark:text-slate-400">Request Category</div>
              <div className="font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                {record.requestCategory || '—'}
              </div>
            </div>
          </div>

          <div className="space-y-3">
            <div>
              <div className="font-semibold text-slate-700 dark:text-slate-300 mb-1">
                What is the primary use case?
              </div>
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200 whitespace-pre-wrap leading-relaxed">
                {record.primaryUseCase || '—'}
              </div>
            </div>

            <div>
              <div className="font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Requirement Description
              </div>
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200 whitespace-pre-wrap leading-relaxed">
                {record.description || '—'}
              </div>
            </div>

            {safeLink && (
              <div>
                <div className="font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Related Link (If Applicable)
                </div>
                <a
                  href={safeLink}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 text-blue-700 dark:text-blue-400 hover:underline break-all"
                >
                  <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                  <span>{safeLink}</span>
                </a>
              </div>
            )}

            {extraFields.length > 0 && (
              <div className="space-y-2 pt-1">
                <div className="font-semibold text-slate-700 dark:text-slate-300">
                  Additional Submitted Fields
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {extraFields.map(([id, val]) => (
                    <div
                      key={id}
                      className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                    >
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {record.fieldLabels?.[id] || id}
                      </div>
                      <div className="font-medium text-slate-800 dark:text-slate-200 mt-0.5 whitespace-pre-wrap break-words">
                        {val}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Internal Tracking & Assignment (saved directly to Firebase) */}
          <div className="border-t border-slate-200 dark:border-slate-800 pt-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                Internal Assignment &amp; Tracking
              </h3>
              <span className="text-[11px] text-slate-400 tabular-nums">
                Last synced: {formatTimestamp(record.lastUpdatedMs)}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Assigned To
                </label>
                {isAdmin && !readOnly ? (
                  <select
                    value={assigneeId}
                    onChange={(e) => setAssigneeId(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md focus:border-yellow-500 focus:outline-none cursor-pointer"
                  >
                    <option value="">Unassigned</option>
                    {members.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} ({m.designation})
                        {m.id === currentMember.id ? ' — Self' : ''}
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className="px-2.5 py-1.5 rounded-md bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200 font-medium">
                    {record.assignedToName || 'Unassigned'}
                  </div>
                )}
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Status
                </label>
                {canEditStatus ? (
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as TaskStatus)}
                    className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md focus:border-yellow-500 focus:outline-none cursor-pointer"
                  >
                    <option value="new_unassigned">New / Unassigned</option>
                    <option value="allotted">Approved / Allotted</option>
                    <option value="in_progress">In Progress</option>
                    <option value="pending">Pending</option>
                    <option value="completed">Completed</option>
                    <option value="cancelled">Cancelled</option>
                  </select>
                ) : (
                  <div className="px-2.5 py-1.5 rounded-md bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-medium">
                    {TASK_STATUS_META[record.status]?.label || record.status}
                  </div>
                )}
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Priority
                </label>
                {isAdmin && !readOnly ? (
                  <select
                    value={priority}
                    onChange={(e) => setPriority(e.target.value as TaskPriority)}
                    className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md focus:border-yellow-500 focus:outline-none cursor-pointer"
                  >
                    <option value="high">High</option>
                    <option value="medium">Medium</option>
                    <option value="low">Low</option>
                  </select>
                ) : (
                  <div className="px-2.5 py-1.5 rounded-md bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-medium capitalize">
                    {record.priority}
                  </div>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  TAT Label
                </label>
                <input
                  type="text"
                  disabled={!canEditStatus}
                  value={tatLabel}
                  maxLength={60}
                  onChange={(e) => setTatLabel(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md disabled:opacity-60 focus:border-yellow-500 focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Progress Note
                </label>
                <input
                  type="text"
                  disabled={!canEditStatus}
                  value={updateNote}
                  maxLength={1000}
                  placeholder="Latest status update..."
                  onChange={(e) => setUpdateNote(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md disabled:opacity-60 focus:border-yellow-500 focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                Internal Instructions (Admin)
              </label>
              <textarea
                rows={2}
                disabled={!isAdmin || readOnly}
                value={internalInstructions}
                maxLength={3000}
                placeholder="Notes or guidance for the assigned analyst..."
                onChange={(e) => setInternalInstructions(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md disabled:opacity-60 focus:border-yellow-500 focus:outline-none"
              />
            </div>

            {/* Internal Comments */}
            <div className="space-y-2 pt-1">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                <MessageSquare className="w-3.5 h-3.5" />
                <span>Internal Comments ({record.internalComments?.length || 0})</span>
              </div>
              {record.internalComments && record.internalComments.length > 0 && (
                <div className="space-y-1.5 max-h-40 overflow-y-auto">
                  {record.internalComments.map((c) => (
                    <div
                      key={c.id}
                      className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                    >
                      <div className="flex items-center justify-between text-[11px] text-slate-500">
                        <span className="font-semibold text-slate-700 dark:text-slate-300">
                          {c.authorName}
                        </span>
                        <span className="tabular-nums">{formatTimestamp(c.createdAtMs)}</span>
                      </div>
                      <p className="mt-1 text-slate-800 dark:text-slate-200 whitespace-pre-wrap">
                        {c.text}
                      </p>
                    </div>
                  ))}
                </div>
              )}
              {!readOnly && (
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={commentDraft}
                    maxLength={1500}
                    placeholder="Add an internal comment..."
                    onChange={(e) => setCommentDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && commentDraft.trim()) {
                        e.preventDefault();
                        void handleAddComment();
                      }
                    }}
                    className="flex-1 px-3 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md focus:border-yellow-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={postingComment || !commentDraft.trim()}
                    onClick={handleAddComment}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 rounded-md disabled:opacity-50 cursor-pointer"
                  >
                    {postingComment ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                    <span>Post</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {errorMsg && (
            <div className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 shrink-0 bg-slate-50/60 dark:bg-slate-950/60">
          <div className="flex items-center gap-2 min-w-0">
            {isAdmin && !readOnly && onDelete ? (
              !confirmingDelete ? (
                <button
                  type="button"
                  disabled={saving || deleting}
                  onClick={() => setConfirmingDelete(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-600 dark:text-red-400 border border-red-200 dark:border-red-900/70 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-md cursor-pointer disabled:opacity-60"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete Request</span>
                </button>
              ) : (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-medium text-red-700 dark:text-red-300">
                    Delete permanently from Firebase?
                  </span>
                  <button
                    type="button"
                    disabled={deleting}
                    onClick={() => setConfirmingDelete(false)}
                    className="px-2.5 py-1 text-[11px] font-medium border border-slate-300 dark:border-slate-700 rounded text-slate-700 dark:text-slate-200 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={deleting}
                    onClick={() => void handleConfirmDelete()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-red-600 hover:bg-red-700 rounded cursor-pointer disabled:opacity-60"
                  >
                    {deleting && <Loader2 className="w-3 h-3 animate-spin" />}
                    <span>Confirm Delete</span>
                  </button>
                </div>
              )
            ) : (
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Changes save directly to Firebase by Request ID. Retained for 12 months from submission date.
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 text-xs font-medium border border-slate-300 dark:border-slate-700 rounded-md text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              Close
            </button>
            {canSelfAssign && (
              <button
                type="button"
                disabled={saving || deleting}
                onClick={handleSelfAssign}
                className="px-4 py-1.5 text-xs font-semibold text-slate-950 bg-yellow-400 hover:bg-yellow-300 rounded-md disabled:opacity-60 cursor-pointer"
              >
                Self-Assign &amp; Sync
              </button>
            )}
            {canEditStatus && (
              <button
                type="button"
                disabled={saving || deleting}
                onClick={handleSave}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-slate-950 bg-yellow-400 hover:bg-yellow-300 rounded-md disabled:opacity-60 cursor-pointer"
              >
                {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                <span>Save Changes</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
