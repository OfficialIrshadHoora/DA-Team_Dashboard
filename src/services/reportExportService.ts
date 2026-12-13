import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { PerformanceRow, TaskItem } from '../types';
import {
  formatDeadline,
  formatDurationCompact,
  getTaskCompletionDurationMs,
  getTaskDelayMs,
  isTaskCompletedLate,
  isTaskOverdue,
  PeriodComparisonRow,
  ROLE_META,
  TASK_PRIORITY_META,
  TASK_SOURCE_META,
  TASK_STATUS_META,
  TASK_TYPE_META,
} from '../utils/taskHelpers';

export interface ReportExportPayload {
  rows: PerformanceRow[];
  tasks: TaskItem[];
  monthly: PeriodComparisonRow[];
  daily: PeriodComparisonRow[];
  summary: {
    totalTasks: number;
    completedCount: number;
    inProgressCount: number;
    pendingCount: number;
    overdueCount: number;
    completionPct: number | null;
    withinTatCount: number;
    beyondTatCount: number;
    onTimeRate: number | null;
    avgCompletionMs: number;
  };
  filterLabel: string;
}

function fileDateSuffix(): string {
  return new Date().toISOString().slice(0, 10);
}

export function exportPerformanceCsv(payload: ReportExportPayload): void {
  const { rows, summary, monthly, filterLabel } = payload;
  const escape = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;

  const lines: unknown[][] = [
    ['Hoora Technologies — DA Team Performance Report', `Generated: ${new Date().toLocaleString()}`],
    ['Filters Applied', filterLabel],
    [],
    ['Team Summary KPI', 'Value'],
    ['Total Official Tasks', summary.totalTasks],
    ['Completed Tasks', summary.completedCount],
    ['In Progress (Within TAT)', summary.inProgressCount],
    ['Approved / Allotted (Within TAT)', summary.pendingCount],
    ['TAT Breached (Overdue)', summary.overdueCount],
    ['Completion %', summary.completionPct !== null ? `${summary.completionPct}%` : 'N/A'],
    ['Completed Within TAT', summary.withinTatCount],
    ['Completed Beyond TAT', summary.beyondTatCount],
    ['On-Time TAT %', summary.onTimeRate !== null ? `${summary.onTimeRate}%` : 'N/A'],
    [
      'Average Completion Time',
      summary.avgCompletionMs > 0 ? formatDurationCompact(summary.avgCompletionMs) : 'N/A',
    ],
    [],
    [
      'Member',
      'Role',
      'Total Tasks',
      'Completed',
      'In Progress',
      'Approved / Allotted',
      'TAT Breached',
      'Completion %',
      'Within TAT',
      'Beyond TAT',
      'On-Time TAT %',
      'Avg Completion Time',
      'Avg Delay',
      'Top Delay Reason',
      'Improvement Focus',
    ],
    ...rows.map((r) => [
      r.member.name,
      ROLE_META[r.member.role]?.label || r.member.role,
      r.totalTasks,
      r.completedCount,
      r.inProgressCount,
      r.pendingCount,
      r.activeOverdue,
      r.completionRate !== null ? `${r.completionRate}%` : 'N/A',
      r.completedOnTime,
      r.completedLate,
      r.onTimeRate !== null ? `${r.onTimeRate}%` : 'N/A',
      r.avgCompletionMs > 0 ? formatDurationCompact(r.avgCompletionMs) : 'N/A',
      r.avgDelayMs > 0 ? formatDurationCompact(r.avgDelayMs) : '0m',
      r.topDelayReason,
      r.improvementFocus,
    ]),
    [],
    ['Month', 'Total Tasks', 'Completed', 'Within TAT', 'Beyond TAT', 'TAT Breached', 'Completion %', 'Avg Completion'],
    ...monthly.map((m) => [
      m.label,
      m.totalTasks,
      m.completedCount,
      m.withinTatCount,
      m.beyondTatCount,
      m.overdueCount,
      m.completionRate !== null ? `${m.completionRate}%` : 'N/A',
      m.avgCompletionMs > 0 ? formatDurationCompact(m.avgCompletionMs) : 'N/A',
    ]),
  ];

  const csv = lines.map((line) => line.map(escape).join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `hoora-da-performance-${fileDateSuffix()}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export function exportPerformanceExcel(payload: ReportExportPayload): void {
  const { rows, tasks, monthly, daily, summary, filterLabel } = payload;
  const wb = XLSX.utils.book_new();

  const summarySheet = XLSX.utils.aoa_to_sheet([
    ['Hoora Technologies — DA Team Performance Report'],
    ['Generated At', new Date().toLocaleString()],
    ['Filters', filterLabel],
    [],
    ['Metric', 'Value'],
    ['Total Official Tasks', summary.totalTasks],
    ['Completed Tasks', summary.completedCount],
    ['In Progress (Within TAT)', summary.inProgressCount],
    ['Approved / Allotted (Within TAT)', summary.pendingCount],
    ['TAT Breached (Overdue)', summary.overdueCount],
    ['Completion Percentage', summary.completionPct !== null ? `${summary.completionPct}%` : 'N/A'],
    ['Completed Within TAT', summary.withinTatCount],
    ['Completed Beyond TAT', summary.beyondTatCount],
    ['On-Time TAT %', summary.onTimeRate !== null ? `${summary.onTimeRate}%` : 'N/A'],
    [
      'Average Completion Time',
      summary.avgCompletionMs > 0 ? formatDurationCompact(summary.avgCompletionMs) : 'N/A',
    ],
  ]);
  XLSX.utils.book_append_sheet(wb, summarySheet, 'Team Summary');

  const scorecardRows = rows.map((r) => ({
    Member: r.member.name,
    Role: ROLE_META[r.member.role]?.label || r.member.role,
    'Total Tasks': r.totalTasks,
    Completed: r.completedCount,
    'In Progress': r.inProgressCount,
    'Approved / Allotted': r.pendingCount,
    'TAT Breached': r.activeOverdue,
    'Completion %': r.completionRate !== null ? `${r.completionRate}%` : 'N/A',
    'Within TAT': r.completedOnTime,
    'Beyond TAT': r.completedLate,
    'On-Time TAT %': r.onTimeRate !== null ? `${r.onTimeRate}%` : 'N/A',
    'Avg Completion Time': r.avgCompletionMs > 0 ? formatDurationCompact(r.avgCompletionMs) : 'N/A',
    'Avg Delay': r.avgDelayMs > 0 ? formatDurationCompact(r.avgDelayMs) : '0m',
    'Recurring Tasks': r.byType.daily,
    'Ad-hoc Tasks': r.byType.regular,
    Projects: r.byType.bigger,
    'Top Blocker': r.topDelayReason,
    'Improvement Focus': r.improvementFocus,
  }));
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(scorecardRows),
    'Employee Performance'
  );

  const comparisonRows = [
    ...monthly.map((m) => ({
      Granularity: 'Month',
      Period: m.label,
      'Total Tasks': m.totalTasks,
      Completed: m.completedCount,
      'Within TAT': m.withinTatCount,
      'Beyond TAT': m.beyondTatCount,
      Overdue: m.overdueCount,
      'Completion %': m.completionRate !== null ? `${m.completionRate}%` : 'N/A',
      'Avg Completion Time': m.avgCompletionMs > 0 ? formatDurationCompact(m.avgCompletionMs) : 'N/A',
    })),
    ...daily.map((d) => ({
      Granularity: 'Date',
      Period: d.label,
      'Total Tasks': d.totalTasks,
      Completed: d.completedCount,
      'Within TAT': d.withinTatCount,
      'Beyond TAT': d.beyondTatCount,
      Overdue: d.overdueCount,
      'Completion %': d.completionRate !== null ? `${d.completionRate}%` : 'N/A',
      'Avg Completion Time': d.avgCompletionMs > 0 ? formatDurationCompact(d.avgCompletionMs) : 'N/A',
    })),
  ];
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(comparisonRows),
    'Date & Month Comparison'
  );

  const taskDetailRows = tasks.map((t) => {
    const completionMs = getTaskCompletionDurationMs(t);
    const delayMs = getTaskDelayMs(t);
    return {
      'Task Code': t.taskCode,
      Title: t.title,
      Resource: t.assigneeName || t.intendedAssigneeName,
      Priority: TASK_PRIORITY_META[t.priority].label,
      Type: TASK_TYPE_META[t.taskType].shortLabel,
      Source: TASK_SOURCE_META[t.source].shortLabel,
      Status: TASK_STATUS_META[t.status].label,
      'TAT Label': t.tatLabel,
      'TAT Deadline': formatDeadline(t.tatDeadlineMs),
      'TAT Outcome':
        t.status === 'completed'
          ? isTaskCompletedLate(t)
            ? 'Beyond TAT'
            : 'Within TAT'
          : isTaskOverdue(t)
            ? 'Overdue'
            : 'Open',
      'Completion Time': completionMs > 0 ? formatDurationCompact(completionMs) : '—',
      'Delay Duration': delayMs > 0 ? formatDurationCompact(delayMs) : '0m',
      'Delay Reason': t.delayReason || '—',
    };
  });
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(taskDetailRows),
    'Task Breakdown'
  );

  XLSX.writeFile(wb, `hoora-da-performance-${fileDateSuffix()}.xlsx`);
}

export function exportPerformancePdf(payload: ReportExportPayload): void {
  const { rows, monthly, summary, filterLabel } = payload;
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });

  doc.setFontSize(16);
  doc.setTextColor(15, 23, 42);
  doc.text('Hoora Technologies — DA Team Performance Report', 40, 42);

  doc.setFontSize(9);
  doc.setTextColor(100, 116, 139);
  doc.text(`Generated: ${new Date().toLocaleString()}   |   Filters: ${filterLabel}`, 40, 60, {
    maxWidth: 760,
  });

  autoTable(doc, {
    startY: 78,
    head: [[
      'Official Tasks',
      'Completed',
      'In Progress',
      'Approved / Allotted',
      'TAT Breached',
      'Completion %',
      'Within TAT',
      'Beyond TAT',
      'On-Time TAT %',
      'Avg Completion',
    ]],
    body: [[
      String(summary.totalTasks),
      String(summary.completedCount),
      String(summary.inProgressCount),
      String(summary.pendingCount),
      String(summary.overdueCount),
      summary.completionPct !== null ? `${summary.completionPct}%` : '—',
      String(summary.withinTatCount),
      String(summary.beyondTatCount),
      summary.onTimeRate !== null ? `${summary.onTimeRate}%` : '—',
      summary.avgCompletionMs > 0 ? formatDurationCompact(summary.avgCompletionMs) : '—',
    ]],
    theme: 'grid',
    styles: { fontSize: 8.5, cellPadding: 5 },
    headStyles: { fillColor: [250, 204, 21], textColor: [15, 23, 42], fontStyle: 'bold' },
  });

  const afterKpiY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 130;

  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text('Individual Employee Productivity & TAT Compliance', 40, afterKpiY + 22);

  autoTable(doc, {
    startY: afterKpiY + 30,
    head: [[
      'Member',
      'Role',
      'Total',
      'Done',
      'In Prog',
      'Overdue',
      'Completion %',
      'Within TAT',
      'Beyond TAT',
      'On-Time %',
      'Avg Completion',
      'Improvement Focus',
    ]],
    body: rows.map((r) => [
      r.member.name,
      ROLE_META[r.member.role]?.shortLabel || r.member.role,
      String(r.totalTasks),
      String(r.completedCount),
      String(r.inProgressCount),
      String(r.activeOverdue),
      r.completionRate !== null ? `${r.completionRate}%` : '—',
      String(r.completedOnTime),
      String(r.completedLate),
      r.onTimeRate !== null ? `${r.onTimeRate}%` : '—',
      r.avgCompletionMs > 0 ? formatDurationCompact(r.avgCompletionMs) : '—',
      r.improvementFocus,
    ]),
    theme: 'striped',
    styles: { fontSize: 8, cellPadding: 4 },
    headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255] },
  });

  if (monthly.length > 0) {
    const afterTableY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 300;
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    doc.text('Month-Wise Performance Comparison', 40, afterTableY + 22);

    autoTable(doc, {
      startY: afterTableY + 30,
      head: [['Month', 'Total Tasks', 'Completed', 'Within TAT', 'Beyond TAT', 'Overdue', 'Completion %', 'Avg Completion']],
      body: monthly.map((m) => [
        m.label,
        String(m.totalTasks),
        String(m.completedCount),
        String(m.withinTatCount),
        String(m.beyondTatCount),
        String(m.overdueCount),
        m.completionRate !== null ? `${m.completionRate}%` : '—',
        m.avgCompletionMs > 0 ? formatDurationCompact(m.avgCompletionMs) : '—',
      ]),
      theme: 'grid',
      styles: { fontSize: 8, cellPadding: 4 },
      headStyles: { fillColor: [51, 65, 85], textColor: [255, 255, 255] },
    });
  }

  doc.save(`hoora-da-performance-${fileDateSuffix()}.pdf`);
}
