import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { TaskItem } from '../types';
import { DELAY_REASONS, formatDurationCompact, getTaskDelayMs } from '../utils/taskHelpers';

interface ImprovementModalProps {
  isOpen: boolean;
  task: TaskItem | null;
  onClose: () => void;
  onSave: (delayReason: string, improvementNote: string) => Promise<void>;
}

export const ImprovementModal: React.FC<ImprovementModalProps> = ({
  isOpen,
  task,
  onClose,
  onSave,
}) => {
  const [reason, setReason] = useState(DELAY_REASONS[0]);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isOpen || !task) return;
    setReason(task.delayReason || DELAY_REASONS[0]);
    setNote(task.improvementNote || '');
  }, [isOpen, task]);

  if (!isOpen || !task) return null;

  const delayMs = getTaskDelayMs(task);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSave(reason, note.trim());
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-[1px]">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-md overflow-hidden shadow-xl">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              TAT Delay &amp; Improvement Metric
            </h3>
            <p className="text-xs text-red-600 dark:text-red-400 font-medium tabular-nums">
              {task.taskCode} · {formatDurationCompact(delayMs)} over TAT ({task.tatLabel})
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

        <form onSubmit={handleSubmit} className="p-5 space-y-4 text-sm">
          <div className="p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md">
            <div className="font-medium text-slate-900 dark:text-slate-100">
              {task.title}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Assigned to {task.assigneeName}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Primary Delay Reason
            </label>
            <select
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:border-yellow-500 focus:outline-none"
            >
              {DELAY_REASONS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Improvement Action (how to prevent this next time)
            </label>
            <textarea
              rows={3}
              required
              maxLength={500}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. Escalate external dependency 2h before TAT cutoff, or break 3-day task into daily checkpoints."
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
              disabled={saving}
              className="px-4 py-2 text-sm font-semibold text-slate-950 bg-yellow-400 hover:bg-yellow-300 rounded-md transition-colors disabled:opacity-60 cursor-pointer"
            >
              {saving ? 'Saving...' : 'Save Improvement Note'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
