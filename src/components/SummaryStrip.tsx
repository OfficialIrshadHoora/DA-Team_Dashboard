import React from 'react';
import { StageCounts, TaskStageKey } from '../utils/taskHelpers';

interface SummaryStripProps {
  counts: StageCounts;
  activeStage: TaskStageKey;
  onSelectStage: (stage: TaskStageKey) => void;
  showRejectedCancelled?: boolean;
}

export const SummaryStrip: React.FC<SummaryStripProps> = ({
  counts,
  activeStage,
  onSelectStage,
  showRejectedCancelled = false,
}) => {
  const includeClosed = showRejectedCancelled || counts.rejected_cancelled > 0;
  const includeNewUnassigned = counts.new_unassigned > 0 || activeStage === 'new_unassigned';

  const items: Array<{
    key: TaskStageKey;
    label: string;
    value: number;
    accent: string;
    dotClass: string;
  }> = [
    {
      key: 'all',
      label: 'All Tasks',
      value: counts.all,
      accent: 'text-slate-900 dark:text-slate-100',
      dotClass: 'bg-slate-400',
    },
    ...(includeNewUnassigned
      ? [
          {
            key: 'new_unassigned' as TaskStageKey,
            label: 'New / Unassigned',
            value: counts.new_unassigned,
            accent: 'text-indigo-700 dark:text-indigo-300',
            dotClass: 'bg-indigo-500',
          },
        ]
      : []),
    {
      key: 'pending_approval',
      label: 'Pending Approval',
      value: counts.pending_approval,
      accent: 'text-amber-700 dark:text-yellow-300',
      dotClass: 'bg-yellow-400',
    },
    {
      key: 'allotted',
      label: 'Approved / Allotted',
      value: counts.allotted,
      accent: 'text-blue-700 dark:text-blue-400',
      dotClass: 'bg-blue-500',
    },
    {
      key: 'in_progress',
      label: 'In Progress',
      value: counts.in_progress,
      accent: 'text-amber-700 dark:text-amber-400',
      dotClass: 'bg-amber-500',
    },
    {
      key: 'completed',
      label: 'Completed',
      value: counts.completed,
      accent: 'text-emerald-700 dark:text-emerald-400',
      dotClass: 'bg-emerald-500',
    },
    {
      key: 'tat_breached',
      label: 'TAT Breached',
      value: counts.tat_breached,
      accent: 'text-red-600 dark:text-red-400',
      dotClass: 'bg-red-500',
    },
    ...(includeClosed
      ? [
          {
            key: 'rejected_cancelled' as TaskStageKey,
            label: 'Rejected / Cancelled',
            value: counts.rejected_cancelled,
            accent: 'text-slate-500 dark:text-slate-400',
            dotClass: 'bg-slate-300 dark:bg-slate-600',
          },
        ]
      : []),
  ];

  const colClass =
    items.length >= 8
      ? 'lg:grid-cols-8'
      : items.length === 7
        ? 'lg:grid-cols-7'
        : 'lg:grid-cols-6';

  return (
    <div
      className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl grid grid-cols-2 sm:grid-cols-3 ${colClass} divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800 overflow-hidden shadow-xs transition-colors shrink-0`}
    >
      {items.map((item) => {
        const isActive = activeStage === item.key;
        return (
          <button
            key={item.key}
            type="button"
            onClick={() =>
              onSelectStage(item.key === 'all' ? 'all' : isActive ? 'all' : item.key)
            }
            className={`text-left px-3.5 py-2.5 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-yellow-500 ${
              isActive
                ? 'bg-yellow-50/90 dark:bg-yellow-400/10 ring-1 ring-inset ring-yellow-400/70'
                : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
            }`}
          >
            <div className="flex items-center gap-1.5 min-w-0">
              <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${item.dotClass}`} />
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
                {item.label}
              </span>
            </div>
            <div
              className={`mt-1 font-display text-xl font-bold tabular-nums leading-none ${item.accent}`}
            >
              {item.value}
            </div>
          </button>
        );
      })}
    </div>
  );
};
