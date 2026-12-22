export type UserRole = 'admin' | 'director' | 'manager' | 'supervisor' | 'resource';

export type SelectableTeamRole = 'admin' | 'resource';

export type TaskType = 'daily' | 'regular' | 'bigger';

export type TaskSource = 'allotted' | 'direct_team' | 'self_initiative';

export type TaskPriority = 'low' | 'medium' | 'high';

export type TaskStatus =
  | 'new_unassigned'
  | 'pending_approval'
  | 'approved'
  | 'allotted'
  | 'rejected'
  | 'in_progress'
  | 'pending'
  | 'completed'
  | 'cancelled';

export type ApprovalStatus =
  | 'not_required'
  | 'pending_approval'
  | 'approved'
  | 'rejected';

export type ExternalSource =
  | 'none'
  | 'public_request_form'
  | 'microsoft_forms'
  | 'hoora_launchpad'
  | 'google_sheets';

export type WorkspaceView =
  | 'tasks'
  | 'daily'
  | 'calendar'
  | 'approvals'
  | 'public_form'
  | 'reports'
  | 'activity'
  | 'team';

export type InvitationStatus =
  | 'pending'
  | 'sent'
  | 'claimed'
  | 'accepted'
  | 'expired'
  | 'revoked';

export interface TeamInvitation {
  token: string;
  workspaceId: string;
  memberId: string;
  name: string;
  email: string;
  designation: string;
  role: SelectableTeamRole;
  status: InvitationStatus;
  invitedByUid: string;
  invitedByName: string;
  expiresAtMs: number;
  sentAtMs: number;
  acceptedByUid: string;
  acceptedAtMs: number;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface TeamMember {
  id: string;
  workspaceId: string;
  name: string;
  role: UserRole;
  designation: string;
  linkedUid: string;
  active: boolean;
  email?: string; // loaded from PII-isolated memberContacts when permitted
}

export interface UserLink {
  uid: string;
  workspaceId: string;
  memberId: string;
  role: UserRole;
  displayName: string;
  inviteToken?: string;
}

export interface TaskItem {
  id: string;
  workspaceId: string;
  taskCode: string;
  title: string;
  description: string;
  taskType: TaskType;
  source: TaskSource;
  priority: TaskPriority;
  status: TaskStatus;
  approvalStatus: ApprovalStatus;
  assigneeId: string;
  assigneeName: string;
  intendedAssigneeId: string;
  intendedAssigneeName: string;
  allottedByName: string;
  createdByUid: string;
  requestedByUid: string;
  requestedByMemberId: string;
  requestedByName: string;
  requestedByRole: UserRole;
  submittedAtMs: number;
  reviewedByUid: string;
  reviewedByName: string;
  reviewedAtMs: number;
  rejectionReason: string;
  tatLabel: string;
  tatDeadlineMs: number;
  updateNote: string;
  delayReason: string;
  improvementNote: string;
  completedAtMs: number; // 0 when not completed
  externalSource: ExternalSource;
  externalTicketId: string;
  externalUrl: string;
  requesterName?: string;
  requesterEmail?: string;
  requesterTeam?: string;
  requestCategory?: string;
  submittedResponseSummary?: string;
  isPublicSheetRecord?: boolean;
  publicRequestData?: PublicRequestRecord;
  createdAtMs: number;
  updatedAtMs: number;
}

export type AuditAction =
  | 'created_direct'
  | 'submitted_for_approval'
  | 'approved'
  | 'rejected'
  | 'status_changed'
  | 'task_completed'
  | 'deadline_changed'
  | 'reassigned'
  | 'cancelled'
  | 'imported'
  | 'member_added'
  | 'role_changed'
  | 'member_removed';

export interface TaskAuditLog {
  id: string;
  workspaceId: string;
  taskId: string;
  taskCode: string;
  taskTitle: string;
  action: AuditAction;
  actorUid: string;
  actorMemberId: string;
  actorName: string;
  actorRole: UserRole;
  intendedAssigneeId: string;
  intendedAssigneeName: string;
  fromStatus: string;
  toStatus: string;
  note: string;
  timestampMs: number;
}

export type NotificationType =
  | 'approval_requested'
  | 'task_assigned'
  | 'request_approved'
  | 'request_rejected'
  | 'deadline_approaching'
  | 'task_overdue'
  | 'task_completed'
  | 'team_invitation'
  | 'priority_escalated';

export interface AppNotification {
  id: string;
  workspaceId: string;
  recipientMemberId: string;
  type: NotificationType;
  taskId: string;
  taskCode: string;
  title: string;
  message: string;
  actorName: string;
  read: boolean;
  createdAtMs: number;
}

export type IncomingRequestStatus = 'new' | 'converted' | 'dismissed';

export interface IncomingAnalyticsRequest {
  id: string;
  workspaceId: string;
  externalTicketId: string;
  sourceSystem: 'hoora_launchpad' | 'microsoft_forms' | 'google_sheets';
  title: string;
  description: string;
  requesterName: string;
  requesterTeam: string;
  priority: TaskPriority;
  ticketUrl: string;
  suggestedTaskType: TaskType;
  suggestedTatLabel: string;
  status: IncomingRequestStatus;
  convertedTaskId: string;
  createdByUid: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface WorkspaceSettings {
  workspaceId: string;
  warningMinutesBeforeDeadline: number;
  escalationHoursOverdue: number;
  enableTatNotifications: boolean;
  enableEscalationAlerts: boolean;
  escalateHighPriorityOnly: boolean;
  updatedByName: string;
  updatedAtMs: number;
}

export interface IntegrationSyncLog {
  id: string;
  workspaceId: string;
  sourceSystem: 'hoora_launchpad' | 'microsoft_forms' | 'google_sheets';
  direction: 'inbound_webhook' | 'forms_sync' | 'sheet_import' | 'sheet_export';
  status: 'success' | 'partial' | 'failed';
  processedCount: number;
  duplicateCount: number;
  errorMessage: string;
  payloadSnapshot: string;
  retryCount: number;
  actorUid: string;
  actorName: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface PerformanceRow {
  member: TeamMember;
  totalTasks: number;
  inProgressCount: number;
  pendingCount: number;
  allottedCount: number;
  selfOrDirectCount: number;
  completedCount: number;
  completedOnTime: number;
  completedLate: number;
  activeOverdue: number;
  activeOnTrack: number;
  completionRate: number | null;
  onTimeRate: number | null;
  avgCompletionMs: number;
  avgDelayMs: number;
  topDelayReason: string;
  improvementFocus: string;
  byType: {
    daily: number;
    regular: number;
    bigger: number;
  };
}

export type PublicFormFieldType =
  | 'short_text'
  | 'long_text'
  | 'email'
  | 'url'
  | 'dropdown'
  | 'multiple_choice'
  | 'date';

export interface PublicFormField {
  id: string;
  label: string;
  type: PublicFormFieldType;
  required: boolean;
  options?: string[];
  placeholder?: string;
  order: number;
  isDefault?: boolean;
  sheetColumnHeader?: string;
}

export interface ArchivedPublicFormField extends PublicFormField {
  removedAtMs: number;
}

export interface PublicFormConfig {
  version: number;
  updatedAtMs: number;
  updatedByName: string;
  fields: PublicFormField[];
  archivedFields: ArchivedPublicFormField[];
}

export interface PublicRequestComment {
  id: string;
  authorName: string;
  authorMemberId: string;
  authorRole: UserRole;
  text: string;
  createdAtMs: number;
}

export interface PublicRequestRecord {
  requestId: string;
  submittedAtMs: number;
  values: Record<string, string>;
  fieldLabels?: Record<string, string>;
  name: string;
  email: string;
  title: string;
  requestingTeam: string;
  requestCategory: string;
  primaryUseCase: string;
  relatedLink: string;
  description: string;
  source: 'Public Request Form';
  status: TaskStatus;
  priority: TaskPriority;
  assignedToId: string;
  assignedToName: string;
  assignmentDateMs: number;
  lastUpdatedMs: number;
  internalInstructions: string;
  internalComments: PublicRequestComment[];
  updateNote: string;
  delayReason: string;
  improvementNote: string;
  completedAtMs: number;
  tatLabel: string;
  tatDeadlineMs: number;
}

export interface RetentionCleanupSummary {
  runId: string;
  runAtMs: number;
  triggeredBy: 'cloud_function_schedule' | 'server_schedule';
  retentionDays: number;
  cutoffMs: number;
  deletedRequests: number;
  deletedComments: number;
  deletedIdempotencyKeys: number;
  deletedNotifications: number;
  deletedAuditLogs: number;
  deletedRetentionLogs: number;
  status: 'completed' | 'failed';
  durationMs: number;
  errorMessage?: string;
}

export interface RetentionStatusInfo {
  retentionDays: number;
  cutoffMs: number;
  activeCount: number;
  oldestSubmittedAtMs: number | null;
  lastRun: RetentionCleanupSummary | null;
}

export interface PublicRequestConnectionStatus {
  configured: boolean;
  spreadsheetId?: string;
  worksheetName?: string;
  source: 'firebase' | 'unconfigured';
  retentionDays?: number;
  retention?: RetentionStatusInfo;
  lastSyncedAtMs?: number;
  lastError?: string;
}
