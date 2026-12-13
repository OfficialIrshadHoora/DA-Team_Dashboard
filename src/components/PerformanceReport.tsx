import React, { useEffect, useMemo, useState } from 'react';
import { CalendarDays, Download, FileSpreadsheet, FileText } from 'lucide-react';
import {
  exportPerformanceCsv,
  exportPerformanceExcel,
  exportPerformancePdf,
} from '../services/reportExportService';
import {
  TaskItem,
  TaskPriority,
  TaskSource,
  TaskType,
  TeamMember,
} from '../types';
import {
  computePerformanceReport,
  computePeriodComparisons,
  computeTeamSummaryMetrics,
  formatDeadline,
  formatDurationCompact,
  getInitials,
  getManagementMemberIds,
  getOperationalMembers,
  getTaskDelayMs,
  getTaskStage,
  isOfficialTask,
  isTaskTatMissed,
  resolveHistoricalMemberName,
  ROLE_META,
  TASK_SOURCE_META,
  TASK_TYPE_META,
} from '../utils/taskHelpers';

interface PerformanceReportProps {
  members: TeamMember[];
  allMembers?: TeamMember[];
  tasks: TaskItem[];
  isAdmin: boolean;
  readOnly?: boolean;
  currentMemberId: string;
  onOpenImprovement: (task: TaskItem) => void;
  onSelectMemberTasks: (memberId: string) => void;
}

type DateRangePreset = 'all' | '7d' | '30d' | 'this_month' | 'custom';
type ReportStageFilter =
  | 'all'
  | 'allotted'
  | 'in_progress'
  | 'completed'
  | 'tat_breached';

export const PerformanceReport: React.FC<PerformanceReportProps> = ({
  members,
  allMembers,
  tasks,
  isAdmin,
  readOnly = false,
  currentMemberId,
  onOpenImprovement,
  onSelectMemberTasks,
}) => {
  const [dateRange, setDateRange] = useState<DateRangePreset>('all');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [memberFilter, setMemberFilter] = useState<string>('all');
  const [priorityFilter, setPriorityFilter] = useState<'all' | TaskPriority>('all');
  const [statusFilter, setStatusFilter] = useState<ReportStageFilter>('all');
  const [typeFilter, setTypeFilter] = useState<'all' | TaskType>('all');
  const [sourceFilter, setSourceFilter] = useState<'all' | TaskSource>('all');
  const [comparisonMode, setComparisonMode] = useState<'monthly' | 'daily'>('monthly');
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);

  const lookupMembers = allMembers && allMembers.length > 0 ? allMembers : members;
  const operationalMembers = useMemo(() => getOperationalMembers(members), [members]);
  const managementIds = useMemo(() => getManagementMemberIds(lookupMembers), [lookupMembers]);

  const filteredTasks = useMemo(() => {
    const startOfMonthMs = new Date(
      new Date(nowMs).getFullYear(),
      new Date(nowMs).getMonth(),
      1
    ).getTime();
    const customStartMs = customStart ? new Date(`${customStart}T00:00:00`).getTime() : 0;
    const customEndMs = customEnd ? new Date(`${customEnd}T23:59:59`).getTime() : 0;

    return tasks.filter((t) => {
      if (!isOfficialTask(t)) return false;
      if (managementIds.has(t.assigneeId)) return false;
      if (memberFilter !== 'all' && t.assigneeId !== memberFilter) return false;
      if (priorityFilter !== 'all' && t.priority !== priorityFilter) return false;
      if (typeFilter !== 'all' && t.taskType !== typeFilter) return false;
      if (sourceFilter !== 'all' && t.source !== sourceFilter) return false;

      if (statusFilter !== 'all' && getTaskStage(t, nowMs) !== statusFilter) {
        return false;
      }

      const refMs = t.tatDeadlineMs || t.createdAtMs;
      if (dateRange === '7d' && refMs < nowMs - 7 * 86400000) return false;
      if (dateRange === '30d' && refMs < nowMs - 30 * 86400000) return false;
      if (dateRange === 'this_month' && refMs < startOfMonthMs) return false;
      if (dateRange === 'custom') {
        if (customStartMs && refMs < customStartMs) return false;
        if (customEndMs && refMs > customEndMs) return false;
      }

      return true;
    });
  }, [
    tasks,
    managementIds,
    memberFilter,
    priorityFilter,
    typeFilter,
    sourceFilter,
    statusFilter,
    dateRange,
    customStart,
    customEnd,
    nowMs,
  ]);

  const scopedMembers = useMemo(
    () =>
      memberFilter === 'all'
        ? operationalMembers
        : operationalMembers.filter((m) => m.id === memberFilter),
    [operationalMembers, memberFilter]
  );

  const rows = useMemo(
    () => computePerformanceReport(scopedMembers, filteredTasks, nowMs),
    [scopedMembers, filteredTasks, nowMs]
  );

  const comparisons = useMemo(
    () => computePeriodComparisons(filteredTasks, nowMs),
    [filteredTasks, nowMs]
  );

  const summary = useMemo(
    () => computeTeamSummaryMetrics(filteredTasks, nowMs),
    [filteredTasks, nowMs]
  );

  const totalEvaluated =
    summary.withinTatCount + summary.beyondTatCount + summary.overdueCount;

  const delayedTasks = useMemo(
    () =>
      filteredTasks
        .filter((t) => isTaskTatMissed(t, nowMs))
        .sort((a, b) => getTaskDelayMs(b, nowMs) - getTaskDelayMs(a, nowMs)),
    [filteredTasks, nowMs]
  );

  const buildExportPayload = () => {
    const memberLabel =
      memberFilter === 'all'
        ? 'All Operational Resources'
        : operationalMembers.find((m) => m.id === memberFilter)?.name || 'Selected Member';
    const rangeLabel =
      dateRange === 'custom'
        ? `${customStart || '...'} to ${customEnd || '...'}`
        : dateRange === 'all'
          ? 'All Time'
          : dateRange === '7d'
            ? 'Last 7 Days'
            : dateRange === '30d'
              ? 'Last 30 Days'
              : 'This Month';

    return {
      rows,
      tasks: filteredTasks,
      monthly: comparisons.monthly,
      daily: comparisons.daily,
      summary: {
        totalTasks: summary.totalTasks,
        completedCount: summary.completedCount,
        inProgressCount: summary.inProgressCount,
        pendingCount: summary.allottedCount,
        overdueCount: summary.overdueCount,
        completionPct: summary.completionPct,
        withinTatCount: summary.withinTatCount,
        beyondTatCount: summary.beyondTatCount,
        onTimeRate: summary.onTimeRate,
        avgCompletionMs: summary.avgCompletionMs,
      },
      filterLabel: `${rangeLabel} · ${memberLabel} · Priority: ${priorityFilter} · Stage: ${statusFilter}`,
    };
  };

  const activePeriodRows =
    comparisonMode === 'monthly' ? comparisons.monthly : comparisons.daily;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
            Advanced Performance &amp; TAT Report
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Team-wide KPIs, individual productivity, average completion time, and date/month TAT comparisons.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => exportPerformanceCsv(buildExportPayload())}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-md transition-colors whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>CSV</span>
          </button>
          <button
            type="button"
            onClick={() => exportPerformanceExcel(buildExportPayload())}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-md transition-colors whitespace-nowrap cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            <span>Excel (.xlsx)</span>
          </button>
          <button
            type="button"
            onClick={() => exportPerformancePdf(buildExportPayload())}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-slate-950 bg-yellow-400 hover:bg-yellow-300 rounded-md transition-colors whitespace-nowrap cursor-pointer"
          >
            <FileText className="w-3.5 h-3.5" />
            <span>Download PDF</span>
          </button>
        </div>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 flex flex-wrap items-center gap-2.5 shadow-xs">
        <select
          value={dateRange}
          onChange={(e) => setDateRange(e.target.value as DateRangePreset)}
          aria-label="Filter report by date range"
          className="px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md text-slate-700 dark:text-slate-200 focus:border-yellow-500 focus:outline-none"
        >
          <option value="all">All Dates</option>
          <option value="7d">Last 7 Days</option>
          <option value="30d">Last 30 Days</option>
          <option value="this_month">This Month</option>
          <option value="custom">Custom Range</option>
        </select>

        {dateRange === 'custom' && (
          <div className="flex items-center gap-1.5 text-xs">
            <input
              type="date"
              value={customStart}
              onChange={(e) => setCustomStart(e.target.value)}
              aria-label="Start date"
              className="px-2 py-1 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded text-slate-700 dark:text-slate-200"
            />
            <span className="text-slate-400">to</span>
            <input
              type="date"
              value={customEnd}
              onChange={(e) => setCustomEnd(e.target.value)}
              aria-label="End date"
              className="px-2 py-1 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded text-slate-700 dark:text-slate-200"
            />
          </div>
        )}

        <select
          value={memberFilter}
          onChange={(e) => setMemberFilter(e.target.value)}
          aria-label="Filter report by team resource"
          className="px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md text-slate-700 dark:text-slate-200 focus:border-yellow-500 focus:outline-none"
        >
          <option value="all">All Operational Resources</option>
          {operationalMembers.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>

        <select
          value={priorityFilter}
          onChange={(e) =>
            setPriorityFilter(e.target.value as 'all' | TaskPriority)
          }
          aria-label="Filter report by priority"
          className="px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md text-slate-700 dark:text-slate-200 focus:border-yellow-500 focus:outline-none"
        >
          <option value="all">All Priorities</option>
          <option value="high">High Priority</option>
          <option value="medium">Medium Priority</option>
          <option value="low">Low Priority</option>
        </select>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as ReportStageFilter)}
          aria-label="Filter report by stage"
          className="px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md text-slate-700 dark:text-slate-200 focus:border-yellow-500 focus:outline-none"
        >
          <option value="all">All Stages</option>
          <option value="allotted">Approved / Allotted</option>
          <option value="in_progress">In Progress</option>
          <option value="completed">Completed</option>
          <option value="tat_breached">TAT Breached</option>
        </select>

        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value as 'all' | TaskType)}
          aria-label="Filter report by task type"
          className="px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md text-slate-700 dark:text-slate-200 focus:border-yellow-500 focus:outline-none"
        >
          <option value="all">All Task Types</option>
          <option value="regular">Ad-hoc Tasks</option>
          <option value="daily">Recurring Tasks</option>
          <option value="bigger">Projects</option>
        </select>

        <select
          value={sourceFilter}
          onChange={(e) => setSourceFilter(e.target.value as 'all' | TaskSource)}
          aria-label="Filter report by task source"
          className="px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md text-slate-700 dark:text-slate-200 focus:border-yellow-500 focus:outline-none"
        >
          <option value="all">All Sources</option>
          <option value="allotted">Allotted by Admin</option>
          <option value="direct_team">Direct from Other Team</option>
          <option value="self_initiative">Self Initiative</option>
        </select>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 divide-y md:divide-y-0 md:divide-x divide-slate-200 dark:divide-slate-800 shadow-xs">
        <div className="px-4 py-3">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Total Official Tasks
          </div>
          <div className="mt-1 font-display text-xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
            {summary.totalTasks}
          </div>
          <div className="text-[11px] text-slate-400 dark:text-slate-500 mt-0.5 tabular-nums">
            {summary.inProgressCount} in prog · {summary.allottedCount} allotted
          </div>
        </div>

        <div className="px-4 py-3">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Completed
          </div>
          <div className="mt-1 font-display text-xl font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
            {summary.completedCount}
          </div>
          <div className="text-[11px] text-slate-400 dark:text-slate-500 mt-0.5 tabular-nums">
            {summary.withinTatCount} within · {summary.beyondTatCount} past TAT
          </div>
        </div>

        <div className="px-4 py-3">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Completion %
          </div>
          <div className="mt-1 font-display text-xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
            {summary.completionPct !== null ? `${summary.completionPct}%` : '—'}
          </div>
          <div className="text-[11px] text-slate-400 dark:text-slate-500 mt-0.5">
            Share of filtered tasks
          </div>
        </div>

        <div className="px-4 py-3">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Team On-Time TAT
          </div>
          <div className="mt-1 font-display text-xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
            {summary.onTimeRate !== null ? `${summary.onTimeRate}%` : '—'}
          </div>
          <div className="text-[11px] text-slate-400 dark:text-slate-500 mt-0.5 tabular-nums">
            {summary.withinTatCount} of {totalEvaluated} evaluated
          </div>
        </div>

        <div className="px-4 py-3">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            TAT Breached
          </div>
          <div className="mt-1 font-display text-xl font-bold tabular-nums text-red-600 dark:text-red-400">
            {summary.overdueCount}
          </div>
          <div className="text-[11px] text-slate-400 dark:text-slate-500 mt-0.5">
            Open past deadline
          </div>
        </div>

        <div className="px-4 py-3">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Avg Completion Time
          </div>
          <div className="mt-1 font-display text-xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
            {summary.avgCompletionMs > 0 ? formatDurationCompact(summary.avgCompletionMs) : '—'}
          </div>
          <div className="text-[11px] text-slate-400 dark:text-slate-500 mt-0.5">
            Assignment to completion
          </div>
        </div>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xs">
        <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/90 flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Individual Employee Productivity &amp; Scorecard
          </h3>
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            Operational DA Resources only
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400 bg-white dark:bg-slate-900">
                <th className="py-2 px-4">Resource</th>
                <th className="py-2 px-2.5 text-right whitespace-nowrap">Total</th>
                <th className="py-2 px-2.5 text-right whitespace-nowrap">Done</th>
                <th className="py-2 px-2.5 text-right whitespace-nowrap">In Prog / Allotted</th>
                <th className="py-2 px-2.5 text-right whitespace-nowrap">TAT Breached</th>
                <th className="py-2 px-2.5 text-right whitespace-nowrap">Completion %</th>
                <th className="py-2 px-2.5 text-right whitespace-nowrap">Within / Past TAT</th>
                <th className="py-2 px-2.5 text-right whitespace-nowrap">On-Time TAT %</th>
                <th className="py-2 px-2.5 text-right whitespace-nowrap">Avg Completion</th>
                <th className="py-2 px-4 min-w-[230px]">Improvement Metric &amp; Focus</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
              {rows.length === 0 ? (
                <tr>
                  <td
                    colSpan={10}
                    className="py-10 px-4 text-center text-xs text-slate-500 dark:text-slate-400"
                  >
                    No active operational DA resources match the selected filter.
                  </td>
                </tr>
              ) : (
                rows.map((r) => {
                const rateColor =
                  r.onTimeRate === null
                    ? 'text-slate-400 dark:text-slate-500'
                    : r.onTimeRate >= 85
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : r.onTimeRate >= 65
                        ? 'text-amber-700 dark:text-amber-400'
                        : 'text-red-600 dark:text-red-400';

                const barColor =
                  r.onTimeRate === null
                    ? 'bg-slate-200 dark:bg-slate-800'
                    : r.onTimeRate >= 85
                      ? 'bg-emerald-500'
                      : r.onTimeRate >= 65
                        ? 'bg-amber-500'
                        : 'bg-red-500';

                return (
                  <tr
                    key={r.member.id}
                    className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="py-3 px-4 align-middle">
                      <button
                        type="button"
                        onClick={() => onSelectMemberTasks(r.member.id)}
                        className="flex items-center gap-2.5 text-left group cursor-pointer"
                      >
                        <span className="w-7 h-7 rounded bg-yellow-100 dark:bg-yellow-400/20 border border-yellow-300/70 dark:border-yellow-500/30 text-slate-900 dark:text-yellow-300 text-xs font-semibold flex items-center justify-center shrink-0">
                          {getInitials(r.member.name)}
                        </span>
                        <div>
                          <div className="font-medium text-slate-900 dark:text-slate-100 group-hover:underline">
                            {r.member.name}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400">
                            {ROLE_META[r.member.role]?.label || 'Resource'}
                          </div>
                        </div>
                      </button>
                    </td>
                    <td className="py-3 px-2.5 text-right tabular-nums font-medium text-slate-900 dark:text-slate-100">
                      {r.totalTasks}
                    </td>
                    <td className="py-3 px-2.5 text-right tabular-nums font-medium text-emerald-700 dark:text-emerald-400">
                      {r.completedCount}
                    </td>
                    <td className="py-3 px-2.5 text-right tabular-nums text-xs text-slate-600 dark:text-slate-400">
                      {r.inProgressCount} / {r.pendingCount}
                    </td>
                    <td
                      className={`py-3 px-2.5 text-right tabular-nums font-medium ${
                        r.activeOverdue > 0
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-slate-400 dark:text-slate-500'
                      }`}
                    >
                      {r.activeOverdue}
                    </td>
                    <td className="py-3 px-2.5 text-right tabular-nums text-slate-700 dark:text-slate-300 font-medium">
                      {r.completionRate !== null ? `${r.completionRate}%` : '—'}
                    </td>
                    <td className="py-3 px-2.5 text-right tabular-nums text-xs">
                      <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                        {r.completedOnTime}
                      </span>{' '}
                      <span className="text-slate-400">/</span>{' '}
                      <span
                        className={
                          r.completedLate > 0
                            ? 'text-amber-700 dark:text-amber-400 font-medium'
                            : 'text-slate-400'
                        }
                      >
                        {r.completedLate}
                      </span>
                    </td>
                    <td className="py-3 px-2.5 text-right tabular-nums">
                      <div className={`font-semibold ${rateColor}`}>
                        {r.onTimeRate !== null ? `${r.onTimeRate}%` : '—'}
                      </div>
                      {r.onTimeRate !== null && (
                        <div className="mt-1 ml-auto w-16 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div
                            className={`h-full rounded-full ${barColor}`}
                            style={{ width: `${Math.max(4, r.onTimeRate)}%` }}
                          />
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-2.5 text-right tabular-nums text-xs text-slate-600 dark:text-slate-400">
                      {r.avgCompletionMs > 0 ? formatDurationCompact(r.avgCompletionMs) : '—'}
                    </td>
                    <td className="py-3 px-4 align-middle text-xs">
                      <div className="font-medium text-slate-800 dark:text-slate-200">
                        {r.improvementFocus}
                      </div>
                      {r.topDelayReason !== 'None recorded' && (
                        <div className="text-slate-500 dark:text-slate-400 mt-0.5">
                          Top blocker: {r.topDelayReason}
                        </div>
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

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xs">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/90 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <CalendarDays className="w-4 h-4 text-slate-500 dark:text-slate-400" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Date-Wise &amp; Month-Wise Comparison
            </h3>
          </div>
          <div className="flex items-center gap-1 p-0.5 bg-slate-200/70 dark:bg-slate-800 rounded-md">
            <button
              type="button"
              onClick={() => setComparisonMode('monthly')}
              className={`px-2.5 py-1 text-xs font-medium rounded cursor-pointer ${
                comparisonMode === 'monthly'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 font-semibold shadow-xs'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              Month-wise
            </button>
            <button
              type="button"
              onClick={() => setComparisonMode('daily')}
              className={`px-2.5 py-1 text-xs font-medium rounded cursor-pointer ${
                comparisonMode === 'daily'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 font-semibold shadow-xs'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              Date-wise (Recent 14)
            </button>
          </div>
        </div>
        {activePeriodRows.length === 0 ? (
          <div className="px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
            No period comparison data available for the active filter.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 px-4">
                    {comparisonMode === 'monthly' ? 'Month' : 'Date'}
                  </th>
                  <th className="py-2.5 px-3 text-right">Total</th>
                  <th className="py-2.5 px-3 text-right">Completed</th>
                  <th className="py-2.5 px-3 text-right">Within TAT</th>
                  <th className="py-2.5 px-3 text-right">Beyond TAT</th>
                  <th className="py-2.5 px-3 text-right">Overdue</th>
                  <th className="py-2.5 px-3 text-right">Completion %</th>
                  <th className="py-2.5 px-4 text-right">Avg Completion Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {activePeriodRows.map((row) => (
                  <tr
                    key={row.key}
                    className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30"
                  >
                    <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-slate-100">
                      {row.label}
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums text-slate-700 dark:text-slate-300">
                      {row.totalTasks}
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums font-medium text-emerald-700 dark:text-emerald-400">
                      {row.completedCount}
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums text-emerald-700 dark:text-emerald-400">
                      {row.withinTatCount}
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums text-amber-700 dark:text-amber-400">
                      {row.beyondTatCount}
                    </td>
                    <td
                      className={`py-2.5 px-3 text-right tabular-nums font-medium ${
                        row.overdueCount > 0
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-slate-400'
                      }`}
                    >
                      {row.overdueCount}
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums font-medium text-slate-800 dark:text-slate-200">
                      {row.completionRate !== null ? `${row.completionRate}%` : '—'}
                    </td>
                    <td className="py-2.5 px-4 text-right tabular-nums text-slate-600 dark:text-slate-400">
                      {row.avgCompletionMs > 0
                        ? formatDurationCompact(row.avgCompletionMs)
                        : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xs">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/90 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              TAT Missed &amp; Improvement Action Log
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Every task not completed within its given TAT appears here with delay duration and improvement notes.
            </p>
          </div>
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400 tabular-nums">
            {delayedTasks.length} item(s)
          </span>
        </div>

        {delayedTasks.length === 0 ? (
          <div className="px-4 py-10 text-center text-sm text-slate-500 dark:text-slate-400">
            No TAT breaches recorded in this filter view.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {delayedTasks.map((task) => {
              const delayMs = getTaskDelayMs(task, nowMs);
              return (
                <div
                  key={task.id}
                  className="px-4 py-3.5 flex flex-wrap items-start justify-between gap-4"
                >
                  <div className="space-y-1 min-w-[260px] flex-1">
                    <div className="flex items-center gap-2 text-sm font-medium text-slate-900 dark:text-slate-100">
                      <span>{task.title}</span>
                      <span className="font-mono text-xs text-slate-400 dark:text-slate-500">
                        {task.taskCode}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-1.5">
                      <span className="font-medium text-slate-700 dark:text-slate-300">
                        {resolveHistoricalMemberName(
                          task.assigneeId,
                          task.assigneeName,
                          lookupMembers
                        )}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{TASK_TYPE_META[task.taskType].shortLabel}</span>
                      <span aria-hidden="true">·</span>
                      <span>{TASK_SOURCE_META[task.source].shortLabel}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">
                        TAT: {formatDeadline(task.tatDeadlineMs)}
                      </span>
                    </div>
                    {task.delayReason || task.improvementNote ? (
                      <div className="pt-1 text-xs text-slate-700 dark:text-slate-300">
                        <span className="font-medium text-slate-900 dark:text-slate-100">
                          {task.delayReason || 'Delay noted'}:
                        </span>{' '}
                        {task.improvementNote || 'No action note added yet'}
                      </div>
                    ) : (
                      <div className="pt-1 text-xs text-amber-700 dark:text-amber-400">
                        No delay reason or improvement note logged yet.
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <span className="text-xs font-semibold text-red-600 dark:text-red-400 tabular-nums">
                      +{formatDurationCompact(delayMs)} over TAT
                    </span>
                    {!readOnly && (isAdmin || task.assigneeId === currentMemberId) && (
                      <button
                        type="button"
                        onClick={() => onOpenImprovement(task)}
                        className="px-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-yellow-50 dark:hover:bg-slate-700 transition-colors cursor-pointer"
                      >
                        {task.delayReason ? 'Edit Note' : 'Log Improvement'}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
