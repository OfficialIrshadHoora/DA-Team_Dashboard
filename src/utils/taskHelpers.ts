import {
  ExternalSource,
  InvitationStatus,
  PerformanceRow,
  SelectableTeamRole,
  TaskItem,
  TaskPriority,
  TaskSource,
  TaskStatus,
  TaskType,
  TeamInvitation,
  TeamMember,
  UserRole,
  WorkspaceSettings,
} from '../types';

export const REMOVED_LEGACY_MEMBER_IDS = new Set([
  'mem_kunal',
  'mem_jui',
  'mem_juie',
  'mem_monika',
  'mem_jyotindra',
]);

export const REMOVED_LEGACY_MEMBER_NAMES = new Set([
  'kunal',
  'jui',
  'juie',
  'monika',
  'jyotindra',
]);

export const PRIMARY_ADMIN_MEMBER_ID = 'mem_irshad';
export const SUPER_ADMIN_MEMBER_ID = PRIMARY_ADMIN_MEMBER_ID;
export const SUPER_ADMIN_OFFICIAL_EMAIL = 'md.irshad@hoora.me';
export const SUPER_ADMIN_AUTH_EMAILS = [
  'irshad.hoora@gmail.com',
  'md.irshad@hoora.me',
] as const;
export const SUPER_ADMIN_DESIGNATION = 'Lead Data Analyst';

export function isSuperAdminEmail(email?: string | null): boolean {
  const clean = (email || '').trim().toLowerCase();
  return (SUPER_ADMIN_AUTH_EMAILS as readonly string[]).includes(clean);
}

export function sanitizeDisplayEmail(email?: string | null): string | undefined {
  if (!email) return undefined;
  return isSuperAdminEmail(email) ? undefined : email;
}

export function isValidEmail(email?: string | null): boolean {
  const clean = (email || '').trim().toLowerCase();
  return (
    clean.length >= 3 &&
    clean.length <= 200 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)
  );
}

export function isOfficialHooraEmail(email?: string | null): boolean {
  const clean = (email || '').trim().toLowerCase();
  return /^[a-z0-9._%+-]+@hoora\.me$/.test(clean);
}

export function isSuperAdminMember(
  member?: Pick<TeamMember, 'id' | 'role'> | null
): boolean {
  return Boolean(
    member && member.id === SUPER_ADMIN_MEMBER_ID && member.role === 'admin'
  );
}

export const SELECTABLE_TEAM_ROLES: Array<{
  value: SelectableTeamRole;
  label: string;
  description: string;
}> = [
  {
    value: 'resource',
    label: 'Resource',
    description: 'Operational DA team member who executes and updates tasks.',
  },
  {
    value: 'admin',
    label: 'Admin',
    description: 'Full workspace access to allot tasks, approve requests, and manage the team.',
  },
];

export function isLegacyRemovedMember(member: {
  id?: string;
  name?: string;
  role?: UserRole;
  linkedUid?: string;
}): boolean {
  if (member.role === 'admin') return false;
  if (member.linkedUid && member.linkedUid.trim().length > 0) return false;
  if (member.id && REMOVED_LEGACY_MEMBER_IDS.has(member.id.toLowerCase())) {
    return true;
  }
  return false;
}

export function isReadOnlyRole(role?: UserRole | null): boolean {
  return role === 'manager' || role === 'director';
}

export function isNonOperationalRole(role?: UserRole | null, _memberId?: string): boolean {
  return role === 'manager' || role === 'director';
}

export function isOperationalResourceRole(role?: UserRole | null, _memberId?: string): boolean {
  return role === 'admin' || role === 'resource' || role === 'supervisor';
}

export function isOperationalResourceMember(member: TeamMember): boolean {
  return isOperationalResourceRole(member.role, member.id) && member.active !== false;
}

export function getOperationalMembers(members: TeamMember[]): TeamMember[] {
  return members.filter(isOperationalResourceMember);
}

export function getManagementMemberIds(members: TeamMember[]): Set<string> {
  return new Set(
    members.filter((m) => isReadOnlyRole(m.role)).map((m) => m.id)
  );
}

/**
 * Resolves a person's display name for historical tasks/audit logs without
 * leaking removed demo names or destroying historical records.
 */
export function resolveHistoricalMemberName(
  memberId: string,
  storedName: string,
  members: TeamMember[]
): string {
  const active = memberId ? members.find((m) => m.id === memberId) : undefined;
  if (active) return active.name;
  const cleanStored = (storedName || '').trim();
  if (!memberId && !cleanStored) return 'Unassigned';
  if (
    cleanStored === 'TAT Monitor' ||
    cleanStored === 'System' ||
    cleanStored === 'Admin'
  ) {
    return cleanStored;
  }
  return 'Former Member';
}

export function getEffectiveInvitationStatus(
  invite: Pick<TeamInvitation, 'status' | 'expiresAtMs'>,
  nowMs = Date.now()
): InvitationStatus {
  if (
    (invite.status === 'pending' || invite.status === 'sent') &&
    invite.expiresAtMs > 0 &&
    invite.expiresAtMs <= nowMs
  ) {
    return 'expired';
  }
  return invite.status;
}

export const ROLE_META: Record<UserRole, { label: string; shortLabel: string }> = {
  admin: { label: 'Admin', shortLabel: 'Admin' },
  director: { label: 'Resource', shortLabel: 'Resource' },
  manager: { label: 'Resource', shortLabel: 'Resource' },
  supervisor: { label: 'Resource', shortLabel: 'Resource' },
  resource: { label: 'Resource', shortLabel: 'Resource' },
};

export type TaskStageKey =
  | 'all'
  | 'new_unassigned'
  | 'pending_approval'
  | 'allotted'
  | 'in_progress'
  | 'completed'
  | 'tat_breached'
  | 'rejected_cancelled';

export type CanonicalTaskStage = Exclude<TaskStageKey, 'all'>;

export interface StageCounts {
  all: number;
  officialTotal: number;
  new_unassigned: number;
  pending_approval: number;
  allotted: number;
  in_progress: number;
  completed: number;
  tat_breached: number;
  rejected_cancelled: number;
}

export const TASK_TYPE_ORDER: TaskType[] = ['regular', 'daily', 'bigger'];

export const TASK_TYPE_META: Record<
  TaskType,
  { label: string; shortLabel: string; hint: string }
> = {
  regular: {
    label: 'Ad-hoc Tasks',
    shortLabel: 'Ad-hoc Tasks',
    hint: 'Immediate requests and unscheduled assignments.',
  },
  daily: {
    label: 'Recurring Tasks',
    shortLabel: 'Recurring Tasks',
    hint: 'Weekly, monthly and regularly scheduled work.',
  },
  bigger: {
    label: 'Projects',
    shortLabel: 'Projects',
    hint: 'Major, long-term initiatives and deliverables.',
  },
};

export const TASK_SOURCE_META: Record<
  TaskSource,
  { label: string; shortLabel: string }
> = {
  allotted: {
    label: 'Allotted by Admin',
    shortLabel: 'Admin Allotted',
  },
  direct_team: {
    label: 'Direct from Other Team',
    shortLabel: 'Direct Team',
  },
  self_initiative: {
    label: 'Self Initiative',
    shortLabel: 'Self Initiative',
  },
};

export const EXTERNAL_SOURCE_META: Record<
  ExternalSource,
  { label: string; shortLabel: string }
> = {
  none: { label: 'Manual Entry', shortLabel: '' },
  public_request_form: {
    label: 'Public Request Form',
    shortLabel: 'Public Request Form',
  },
  microsoft_forms: {
    label: 'Analytics & Data Request Form – Hoora (Microsoft Form)',
    shortLabel: 'Microsoft Form',
  },
  hoora_launchpad: {
    label: 'Hoora Launchpad Queue',
    shortLabel: 'Hoora Launchpad',
  },
  google_sheets: {
    label: 'Imported Record',
    shortLabel: 'Imported',
  },
};

export function normalizeTaskPriority(raw?: unknown): TaskPriority {
  const val = String(raw || '').trim().toLowerCase();
  if (val === 'high' || val === 'urgent' || val === 'critical' || val === 'blocker' || val === 'p0' || val === 'p1') {
    return 'high';
  }
  if (val === 'low' || val === 'p3') return 'low';
  return 'medium';
}

export const TASK_PRIORITY_ORDER: TaskPriority[] = ['high', 'medium', 'low'];

export const TASK_PRIORITY_META: Record<
  TaskPriority,
  { label: string; textClass: string; badgeClass: string; order: number }
> = {
  high: {
    label: 'High',
    textClass: 'text-red-600 dark:text-red-400',
    badgeClass: 'text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border-red-200 dark:border-red-900',
    order: 0,
  },
  medium: {
    label: 'Medium',
    textClass: 'text-amber-700 dark:text-amber-400',
    badgeClass: 'text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900',
    order: 1,
  },
  low: {
    label: 'Low',
    textClass: 'text-slate-500 dark:text-slate-400',
    badgeClass: 'text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700',
    order: 2,
  },
};

export const TASK_STATUS_META: Record<
  TaskStatus,
  { label: string; textClass: string; order: number }
> = {
  new_unassigned: {
    label: 'New / Unassigned',
    textClass: 'text-amber-700 dark:text-amber-300',
    order: 0,
  },
  pending_approval: {
    label: 'Pending Approval',
    textClass: 'text-amber-700 dark:text-amber-400',
    order: 0,
  },
  approved: {
    label: 'Approved / Assigned',
    textClass: 'text-blue-700 dark:text-blue-400',
    order: 2,
  },
  allotted: {
    label: 'Approved / Allotted',
    textClass: 'text-slate-700 dark:text-slate-300',
    order: 2,
  },
  in_progress: {
    label: 'In Progress',
    textClass: 'text-amber-700 dark:text-amber-400',
    order: 1,
  },
  pending: {
    label: 'Pending',
    textClass: 'text-amber-800 dark:text-amber-300',
    order: 1,
  },
  completed: {
    label: 'Completed',
    textClass: 'text-emerald-700 dark:text-emerald-400',
    order: 3,
  },
  rejected: {
    label: 'Rejected',
    textClass: 'text-red-600 dark:text-red-400',
    order: 4,
  },
  cancelled: {
    label: 'Cancelled',
    textClass: 'text-slate-500 dark:text-slate-400',
    order: 5,
  },
};

export const DELAY_REASONS = [
  'Dependency on another team',
  'Scope expanded mid-task',
  'Bandwidth / competing priorities',
  'Technical or portal blocker',
  'Needs better TAT estimation',
  'Other',
];

export const DEFAULT_WORKSPACE_SETTINGS: WorkspaceSettings = {
  workspaceId: 'hoora-tech',
  warningMinutesBeforeDeadline: 60,
  escalationHoursOverdue: 2,
  enableTatNotifications: true,
  enableEscalationAlerts: true,
  escalateHighPriorityOnly: true,
  updatedByName: 'System Default',
  updatedAtMs: 0,
};

/**
 * Returns true if a task counts as an active / official team task
 * (excludes unapproved pending_approval, rejected, and cancelled tasks).
 */
export function isOfficialTask(task: TaskItem): boolean {
  return (
    task.status !== 'new_unassigned' &&
    task.status !== 'pending_approval' &&
    task.status !== 'rejected' &&
    task.status !== 'cancelled' &&
    task.assigneeId.trim().length > 0
  );
}

export function isUnassignedIncomingTask(task: TaskItem): boolean {
  return (
    (task.status === 'new_unassigned' || task.status === 'pending') &&
    task.assigneeId.trim() === '' &&
    task.intendedAssigneeId.trim() === ''
  );
}

export function isAssignedOpenStatus(status: TaskStatus): boolean {
  return status === 'allotted' || status === 'approved';
}

export function isTaskOverdue(task: TaskItem, nowMs = Date.now()): boolean {
  if (!isOfficialTask(task)) return false;
  return task.status !== 'completed' && nowMs > task.tatDeadlineMs;
}

/**
 * Single source of truth for mutually exclusive task stages across
 * dashboard cards, filters, team overview, and performance reports.
 */
export function getTaskStage(
  task: TaskItem,
  nowMs = Date.now()
): CanonicalTaskStage {
  if (task.status === 'new_unassigned') return 'new_unassigned';
  if (task.status === 'pending_approval') return 'pending_approval';
  if (task.status === 'rejected' || task.status === 'cancelled') {
    return 'rejected_cancelled';
  }
  if (task.status === 'completed') return 'completed';
  if (isOfficialTask(task) && nowMs > task.tatDeadlineMs) return 'tat_breached';
  if (task.status === 'in_progress' || task.status === 'pending') {
    return 'in_progress';
  }
  return 'allotted';
}

export function computeStageCounts(
  tasks: TaskItem[],
  nowMs = Date.now()
): StageCounts {
  const counts: StageCounts = {
    all: tasks.length,
    officialTotal: 0,
    new_unassigned: 0,
    pending_approval: 0,
    allotted: 0,
    in_progress: 0,
    completed: 0,
    tat_breached: 0,
    rejected_cancelled: 0,
  };

  for (const t of tasks) {
    const stage = getTaskStage(t, nowMs);
    counts[stage] += 1;
    if (
      stage === 'allotted' ||
      stage === 'in_progress' ||
      stage === 'completed' ||
      stage === 'tat_breached'
    ) {
      counts.officialTotal += 1;
    }
  }

  return counts;
}

export function getTaskRemainingMs(task: TaskItem, nowMs = Date.now()): number {
  if (!isOfficialTask(task) || task.status === 'completed') return 0;
  return task.tatDeadlineMs - nowMs;
}

export function isTaskApproachingDeadline(
  task: TaskItem,
  warningMinutes = DEFAULT_WORKSPACE_SETTINGS.warningMinutesBeforeDeadline,
  nowMs = Date.now()
): boolean {
  if (!isOfficialTask(task) || task.status === 'completed') return false;
  const remaining = task.tatDeadlineMs - nowMs;
  return remaining > 0 && remaining <= warningMinutes * 60000;
}

export function isTaskEscalated(
  task: TaskItem,
  settings: WorkspaceSettings = DEFAULT_WORKSPACE_SETTINGS,
  nowMs = Date.now()
): boolean {
  if (!settings.enableEscalationAlerts) return false;
  if (!isTaskOverdue(task, nowMs)) return false;
  if (settings.escalateHighPriorityOnly && task.priority !== 'high') return false;
  const overdueMs = nowMs - task.tatDeadlineMs;
  return overdueMs >= settings.escalationHoursOverdue * 3600000;
}

export function isTaskCompletedLate(task: TaskItem): boolean {
  return (
    task.status === 'completed' &&
    task.completedAtMs > 0 &&
    task.completedAtMs > task.tatDeadlineMs
  );
}

export function isTaskTatMissed(task: TaskItem, nowMs = Date.now()): boolean {
  return isTaskOverdue(task, nowMs) || isTaskCompletedLate(task);
}

export function getTaskDelayMs(task: TaskItem, nowMs = Date.now()): number {
  if (task.status === 'completed') {
    return task.completedAtMs > task.tatDeadlineMs
      ? task.completedAtMs - task.tatDeadlineMs
      : 0;
  }
  if (!isOfficialTask(task)) return 0;
  return nowMs > task.tatDeadlineMs ? nowMs - task.tatDeadlineMs : 0;
}

export function getTaskCompletionDurationMs(task: TaskItem): number {
  if (task.status !== 'completed' || task.completedAtMs <= 0) return 0;
  const startMs = task.reviewedAtMs || task.submittedAtMs || task.createdAtMs;
  if (!startMs || task.completedAtMs <= startMs) return 0;
  return task.completedAtMs - startMs;
}

export function formatDurationCompact(ms: number): string {
  if (ms <= 0) return '0m';
  const totalMin = Math.max(1, Math.round(ms / 60000));
  const days = Math.floor(totalMin / 1440);
  const hours = Math.floor((totalMin % 1440) / 60);
  const mins = totalMin % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

export function formatDeadline(ms: number): string {
  if (!ms) return '—';
  const d = new Date(ms);
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();

  const timeStr = d.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  });
  if (sameDay) return `Today, ${timeStr}`;

  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  const isTomorrow =
    d.getFullYear() === tomorrow.getFullYear() &&
    d.getMonth() === tomorrow.getMonth() &&
    d.getDate() === tomorrow.getDate();
  if (isTomorrow) return `Tomorrow, ${timeStr}`;

  return (
    d.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
    }) + `, ${timeStr}`
  );
}

export function formatTimestamp(ms: number): string {
  if (!ms) return '—';
  return new Date(ms).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function toDatetimeLocalValue(ms: number): string {
  const safeMs = Number.isFinite(ms) && ms > 0 ? ms : Date.now() + 4 * 3600000;
  const d = new Date(safeMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length === 0 || !parts[0]) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function sortTasks(tasks: TaskItem[], nowMs = Date.now()): TaskItem[] {
  return [...tasks].sort((a, b) => {
    const aOver = isTaskOverdue(a, nowMs) ? 0 : 1;
    const bOver = isTaskOverdue(b, nowMs) ? 0 : 1;
    if (aOver !== bOver) return aOver - bOver;

    const orderDiff =
      TASK_STATUS_META[a.status].order - TASK_STATUS_META[b.status].order;
    if (orderDiff !== 0) return orderDiff;

    const priorityDiff =
      TASK_PRIORITY_META[a.priority].order - TASK_PRIORITY_META[b.priority].order;
    if (priorityDiff !== 0) return priorityDiff;

    return a.tatDeadlineMs - b.tatDeadlineMs;
  });
}

export function computeTeamSummaryMetrics(
  tasks: TaskItem[],
  nowMs = Date.now()
): {
  totalTasks: number;
  allottedCount: number;
  inProgressCount: number;
  completedCount: number;
  overdueCount: number;
  withinTatCount: number;
  beyondTatCount: number;
  onTimeRate: number | null;
  completionPct: number | null;
  avgCompletionMs: number;
} {
  const official = tasks.filter(isOfficialTask);
  const stages = computeStageCounts(official, nowMs);
  const completedTasks = official.filter((t) => t.status === 'completed');
  const withinTatCount = completedTasks.filter((t) => !isTaskCompletedLate(t)).length;
  const beyondTatCount = completedTasks.filter((t) => isTaskCompletedLate(t)).length;
  const evaluatedTotal = withinTatCount + beyondTatCount + stages.tat_breached;
  const onTimeRate =
    evaluatedTotal > 0 ? Math.round((withinTatCount / evaluatedTotal) * 100) : null;
  const completionPct =
    official.length > 0 ? Math.round((stages.completed / official.length) * 100) : null;

  const durations = completedTasks
    .map(getTaskCompletionDurationMs)
    .filter((d) => d > 0);
  const avgCompletionMs =
    durations.length > 0
      ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length)
      : 0;

  return {
    totalTasks: official.length,
    allottedCount: stages.allotted,
    inProgressCount: stages.in_progress,
    completedCount: stages.completed,
    overdueCount: stages.tat_breached,
    withinTatCount,
    beyondTatCount,
    onTimeRate,
    completionPct,
    avgCompletionMs,
  };
}

export function computePerformanceReport(
  members: TeamMember[],
  tasks: TaskItem[],
  nowMs = Date.now()
): PerformanceRow[] {
  const operationalMembers = getOperationalMembers(members);
  const officialTasks = tasks.filter(isOfficialTask);

  return operationalMembers.map((member) => {
    const mine = officialTasks.filter((t) => t.assigneeId === member.id);
    const stages = computeStageCounts(mine, nowMs);

    // Mutually exclusive active stages (never overlapping with TAT Breached or Completed)
    const inProgressCount = stages.in_progress;
    const pendingCount = stages.allotted;
    const allottedCount = mine.filter(
      (t) => t.source === 'allotted' || t.approvalStatus === 'approved'
    ).length;
    const selfOrDirectCount = mine.filter(
      (t) =>
        (t.source === 'direct_team' || t.source === 'self_initiative') &&
        t.approvalStatus !== 'approved'
    ).length;

    const completed = mine.filter((t) => t.status === 'completed');
    const completedCount = stages.completed;
    const completedOnTime = completed.filter((t) => !isTaskCompletedLate(t)).length;
    const completedLate = completed.filter((t) => isTaskCompletedLate(t)).length;
    const activeOverdue = stages.tat_breached;
    const activeOnTrack = stages.allotted + stages.in_progress;

    const completionRate =
      mine.length > 0 ? Math.round((completedCount / mine.length) * 100) : null;

    const evaluatedTotal = completedOnTime + completedLate + activeOverdue;
    const onTimeRate =
      evaluatedTotal > 0 ? Math.round((completedOnTime / evaluatedTotal) * 100) : null;

    const completionDurations = completed
      .map(getTaskCompletionDurationMs)
      .filter((d) => d > 0);
    const avgCompletionMs =
      completionDurations.length > 0
        ? Math.round(
            completionDurations.reduce((acc, v) => acc + v, 0) /
              completionDurations.length
          )
        : 0;

    const delayedTasks = mine.filter((t) => isTaskTatMissed(t, nowMs));
    const totalDelayMs = delayedTasks.reduce(
      (acc, t) => acc + getTaskDelayMs(t, nowMs),
      0
    );
    const avgDelayMs =
      delayedTasks.length > 0 ? Math.round(totalDelayMs / delayedTasks.length) : 0;

    const reasonCounts: Record<string, number> = {};
    delayedTasks.forEach((t) => {
      if (t.delayReason) {
        reasonCounts[t.delayReason] = (reasonCounts[t.delayReason] || 0) + 1;
      }
    });
    const topDelayReason =
      Object.entries(reasonCounts).sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'None recorded';

    let improvementFocus = 'On track';
    if (mine.length === 0) {
      improvementFocus = 'No tasks assigned yet';
    } else if (activeOverdue > 0) {
      const biggerDelayed = delayedTasks.filter((t) => t.taskType === 'bigger').length;
      if (biggerDelayed > 0) {
        improvementFocus = `Clear ${activeOverdue} overdue task(s); break Projects into daily milestones`;
      } else {
        improvementFocus = `Clear ${activeOverdue} overdue item(s) and log delay reason`;
      }
    } else if (onTimeRate !== null && onTimeRate < 80) {
      improvementFocus =
        topDelayReason !== 'None recorded'
          ? `Address recurring blocker: ${topDelayReason}`
          : 'Improve TAT estimation & mid-day status updates';
    } else if (completedOnTime > 0 && selfOrDirectCount > 0) {
      improvementFocus = 'Consistent TAT compliance & strong self-initiative';
    } else if (completedOnTime > 0) {
      improvementFocus = 'Meeting TAT targets consistently';
    }

    return {
      member,
      totalTasks: mine.length,
      inProgressCount,
      pendingCount,
      allottedCount,
      selfOrDirectCount,
      completedCount,
      completedOnTime,
      completedLate,
      activeOverdue,
      activeOnTrack,
      completionRate,
      onTimeRate,
      avgCompletionMs,
      avgDelayMs,
      topDelayReason,
      improvementFocus,
      byType: {
        daily: mine.filter((t) => t.taskType === 'daily').length,
        regular: mine.filter((t) => t.taskType === 'regular').length,
        bigger: mine.filter((t) => t.taskType === 'bigger').length,
      },
    };
  });
}

export interface PeriodComparisonRow {
  key: string;
  label: string;
  totalTasks: number;
  completedCount: number;
  withinTatCount: number;
  beyondTatCount: number;
  overdueCount: number;
  completionRate: number | null;
  avgCompletionMs: number;
}

export function computePeriodComparisons(
  tasks: TaskItem[],
  nowMs = Date.now()
): {
  monthly: PeriodComparisonRow[];
  daily: PeriodComparisonRow[];
} {
  const official = tasks.filter(isOfficialTask);

  const buildRows = (
    bucketFn: (t: TaskItem) => { key: string; label: string }
  ): PeriodComparisonRow[] => {
    const map = new Map<
      string,
      { label: string; items: TaskItem[] }
    >();

    official.forEach((t) => {
      const { key, label } = bucketFn(t);
      const entry = map.get(key) || { label, items: [] };
      entry.items.push(t);
      map.set(key, entry);
    });

    return Array.from(map.entries())
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([key, { label, items }]) => {
        const completed = items.filter((t) => t.status === 'completed');
        const withinTatCount = completed.filter((t) => !isTaskCompletedLate(t)).length;
        const beyondTatCount = completed.filter((t) => isTaskCompletedLate(t)).length;
        const overdueCount = items.filter((t) => isTaskOverdue(t, nowMs)).length;
        const durations = completed
          .map(getTaskCompletionDurationMs)
          .filter((d) => d > 0);
        const avgCompletionMs =
          durations.length > 0
            ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length)
            : 0;

        return {
          key,
          label,
          totalTasks: items.length,
          completedCount: completed.length,
          withinTatCount,
          beyondTatCount,
          overdueCount,
          completionRate:
            items.length > 0
              ? Math.round((completed.length / items.length) * 100)
              : null,
          avgCompletionMs,
        };
      });
  };

  const monthly = buildRows((t) => {
    const d = new Date(t.tatDeadlineMs || t.createdAtMs);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const label = d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
    return { key, label };
  }).slice(0, 12);

  const daily = buildRows((t) => {
    const d = new Date(t.tatDeadlineMs || t.createdAtMs);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
      d.getDate()
    ).padStart(2, '0')}`;
    const label = d.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
    return { key, label };
  }).slice(0, 14);

  return { monthly, daily };
}
